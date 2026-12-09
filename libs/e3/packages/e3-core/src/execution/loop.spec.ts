/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Loops (`e3.for`, `e3.while`) as the local runner runs them: a step per item
 * or while a condition holds, each step found in the cache by what it read;
 * what a failure, an abort and a force do; and the task that collects what
 * the steps added, assembled by its output kind.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  ArrayType, DictType, IntegerType, StringType,
  East, SortedMap, compareFor, decodeBeast2For, encodeBeast2For, equalFor, printFor, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import e3, { type LoopDef } from '@elaraai/e3';
import {
  LOOP_ITEMS_PER_OBJECT, LoopProgressType, RECORD_STATE_KIND, RecordStateType, decodeLoopItems, decodeLoopStep, decodeLoopSteps, decodeTaskObject,
  type PartitionProgress,
} from '@elaraai/e3-types';
import { LocalOrchestrator } from './local-orchestrator.js';
import type { ExecutionHandle } from '../dataflow/orchestrator/interfaces.js';
import { LocalTaskRunner, taskExecute, type ExecuteOptions, type ExecutionResult } from './LocalTaskRunner.js';
import { isSplitTask } from './engine.js';
import { MAX_LOOP_STEPS, executeCollectTask, executeLoopTask, isCollectTask, isLoopTask, isStepUnitInputs, type StepTaskExecutor } from './loop.js';
import { executionReadLog, inputsHash } from '../executions.js';
import { readDatasetWhole } from '../dataset-open.js';
import { repoGc } from '../gc.js';
import { pruneHistory, type HistoryResult } from '../history.js';
import { uuidv7 } from '../uuid.js';
import { datasetWrite, workspaceSetDataset } from '../trees.js';
import { packageRead } from '../packages.js';
import { packageImport } from '../package-files.js';
import { workspaceCreate } from '../workspaces.js';
import { workspaceDeploy } from '../workspace-files.js';
import { createTempDir, createTestRepo, handedBackResult, removeTempDir, removeTestRepo } from '../test-helpers.js';
import { LocalStorage } from '../storage/local/index.js';
import type { StorageBackend } from '../storage/interfaces.js';

const Integers = ArrayType(IntegerType);

describe('loop execution', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  let packages = 0;

  beforeEach(() => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage();
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  /** Exports a loop in a package of its own, imports it, and returns the
   *  hashes of its task and of the task that collects its steps. */
  async function deploy(loop: LoopDef): Promise<{ loop: string; collect: string | undefined }> {
    const name = `loop-${packages++}`;
    const zip = join(tempDir, `${name}.zip`);
    await e3.export(e3.package(name, '1.0.0', loop), zip);
    await packageImport(storage, repo, zip);
    const { tasks } = await packageRead(storage, repo, name, '1.0.0');
    return { loop: tasks.get(loop.name)!, collect: tasks.get(`${loop.name}_output`) };
  }

  /** Stores a value as a dataset, and returns its hash. */
  const stored = (type: EastType, value: unknown): Promise<string> => datasetWrite(storage, repo, value, type);

  /** Runs a deployed task over `inputs`, the values of its inputs in order. */
  async function run(taskHash: string, inputs: [EastType, unknown][], options: ExecuteOptions = {}): Promise<ExecutionResult> {
    const inputHashes: string[] = [];
    for (const [type, value] of inputs) inputHashes.push(await stored(type, value));
    return taskExecute(storage, repo, taskHash, inputHashes, options);
  }

  /** All non-blank lines of a run's stdout log. */
  async function logLines(taskHash: string, result: ExecutionResult): Promise<string[]> {
    const log = await executionReadLog(storage, repo, taskHash, result.inputsHash, result.executionId, 'stdout');
    return log.data.split('\n').filter((line) => line !== '');
  }

  /** How each step of a run ended, in order, as its log says it. */
  async function stepStates(taskHash: string, result: ExecutionResult): Promise<string[]> {
    return (await logLines(taskHash, result)).flatMap((line) => {
      const step = /^step \d+\/\S+ (\w+) /.exec(line);
      return step === null ? [] : [step[1]!];
    });
  }

  /** Asserts a run succeeded with the exact dataset the value is stored as. */
  async function assertOutput(result: ExecutionResult, type: EastType, value: unknown): Promise<void> {
    assert.equal(result.state, 'success', result.error ?? '');
    assert.equal(result.outputHash, await stored(type, value), 'the output is the dataset its value is stored as');
  }

  /** A runner's judgement that every execution recorded running still runs. */
  const alive = (): Promise<boolean> => Promise.resolve(true);

  /** An execution's identity over inputs, as a runner mints one. */
  const identity = (hashes: string[]) => ({ inHash: inputsHash(hashes), executionId: uuidv7(), startTime: Date.now() });

  /** A step's two tasks that read its item, and a third that reads them both. */
  function splitLoop() {
    const deliveries = e3.input('deliveries', Integers);
    const opening = e3.input('opening', IntegerType);
    return e3.for('split', { over: deliveries, state: opening }, (step) => {
      const double = e3.task('double', [step.item], East.function([IntegerType], IntegerType, ($, item) => item.multiply(2n)));
      const square = e3.task('square', [step.item], East.function([IntegerType], IntegerType, ($, item) => item.multiply(item)));
      const next = e3.task('next', [step.state, double.output, square.output],
        East.function([IntegerType, IntegerType, IntegerType], IntegerType, ($, held, a, b) => held.add(a).add(b)));
      return { state: next.output };
    });
  }

  /** A plant's stock through its deliveries: each step adds its delivery. */
  function stockLoop() {
    const deliveries = e3.input('deliveries', Integers);
    const opening = e3.input('opening', IntegerType);
    return e3.for('stock', { over: deliveries, state: opening }, (step) => {
      const received = e3.task('received', [step.state, step.item],
        East.function([IntegerType, IntegerType], IntegerType, ($, held, delivery) => held.add(delivery)));
      return { state: received.output };
    });
  }

  /** The stock after each delivery, collected in step order. */
  function ledgerLoop() {
    const deliveries = e3.input('deliveries', Integers);
    const opening = e3.input('opening', IntegerType);
    return e3.for('ledger', { over: deliveries, state: opening, output: e3.output.array(IntegerType) }, (step) => {
      const received = e3.task('received', [step.state, step.item],
        East.function([IntegerType, IntegerType], IntegerType, ($, held, delivery) => held.add(delivery)));
      const line = e3.task('line', [received.output], East.function([IntegerType], Integers, ($, held) => [held]));
      return { state: received.output, output: line.output };
    });
  }

  it('runs a step per item, in order, each from the state the step before it left', async () => {
    const { loop } = await deploy(stockLoop());
    const task = decodeTaskObject(await storage.objects.read(repo, loop));
    assert.equal(isLoopTask(task), true);
    assert.equal(isSplitTask(task), false);

    const result = await run(loop, [[IntegerType, 100n], [Integers, [5n, 7n, 11n]]]);
    await assertOutput(result, IntegerType, 123n);
    assert.equal(result.cached, false);

    const lines = await logLines(loop, result);
    assert.equal(lines[0], 'loop steps=3 over=.inputs.deliveries');
    assert.deepEqual(lines.filter((line) => line.startsWith('task ')).map((line) => /^task (\S+) (\S+) (\S+) /.exec(line)!.slice(1)),
      [['1/3', 'received', 'completed'], ['2/3', 'received', 'completed'], ['3/3', 'received', 'completed']]);
    assert.deepEqual(await stepStates(loop, result), ['completed', 'completed', 'completed']);

    // Its success names the steps it ran, each a unit of the loop's task whose
    // output is what the step left and the executions of its tasks
    const own = await storage.refs.executionGetLatest(repo, loop, result.inputsHash);
    assert.ok(own?.type === 'success' && own.value.plan.type === 'some' && !own.value.unit);
    const steps = decodeLoopSteps(await storage.objects.read(repo, own.value.plan.value));
    assert.deepEqual([steps.task, steps.inputs, steps.from, steps.previous.type], [loop, result.inputsHash, 0n, 'none']);
    assert.equal(steps.steps.length, 3);
    const states: bigint[] = [];
    for (const stepHash of steps.steps) {
      const unit = await storage.refs.executionGetLatest(repo, loop, stepHash);
      assert.ok(unit?.type === 'success' && unit.value.unit);
      assert.equal(isStepUnitInputs(unit.value.inputHashes), true);
      const step = decodeLoopStep(await storage.objects.read(repo, unit.value.outputHash));
      assert.equal(step.part.type, 'none');
      assert.equal(step.executions.length, 1);
      const ran = await storage.refs.executionGetLatest(repo, step.executions[0]!.task, step.executions[0]!.inputs);
      assert.ok(ran?.type === 'success' && ran.value.executionId === step.executions[0]!.execution && ran.value.outputHash === step.state);
      states.push(decodeBeast2For(IntegerType)(await readDatasetWhole(storage, repo, step.state)));
    }
    assert.deepEqual(states, [105n, 112n, 123n]);
    // Its record names the list from now on: its plan pointer is let go
    assert.equal(await storage.refs.executionPlanRead(repo, loop, result.inputsHash), null);

    // The same loop over the same inputs is one cache hit
    const again = await run(loop, [[IntegerType, 100n], [Integers, [5n, 7n, 11n]]]);
    assert.deepEqual([again.cached, again.outputHash, again.executionId], [true, result.outputHash, result.executionId]);
  });

  it('runs no step over an empty collection: the state is the state given, and the collected output empty', async () => {
    const { loop, collect } = await deploy(ledgerLoop());
    const result = await run(loop, [[IntegerType, 100n], [Integers, []]]);
    await assertOutput(result, IntegerType, 100n);
    assert.deepEqual(await logLines(loop, result), ['loop steps=0 over=.inputs.deliveries']);
    const own = await storage.refs.executionGetLatest(repo, loop, result.inputsHash);
    assert.ok(own?.type === 'success' && own.value.plan.type === 'none');

    const collected = await run(collect!, [[IntegerType, 100n], [Integers, []], [IntegerType, 100n]]);
    await assertOutput(collected, Integers, []);
  });

  it('finds a step by what it read: a longer collection runs only the new steps, and the same step twice is one execution', async () => {
    const { loop } = await deploy(stockLoop());
    const first = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n, 3n]]]);
    await assertOutput(first, IntegerType, 6n);

    const longer = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n, 3n, 4n]]]);
    await assertOutput(longer, IntegerType, 10n);
    assert.deepEqual(await stepStates(loop, longer), ['cached', 'cached', 'cached', 'completed']);

    // A shorter one runs none
    const shorter = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n]]]);
    await assertOutput(shorter, IntegerType, 3n);
    assert.deepEqual(await stepStates(loop, shorter), ['cached', 'cached']);
  });

  it('runs again from a changed item, and stops running again once a step leaves the state it left before', async () => {
    const deliveries = e3.input('deliveries', Integers);
    const opening = e3.input('opening', IntegerType);
    // The most seen so far: a later, smaller item leaves the state as it was
    const { loop } = await deploy(e3.for('peak', { over: deliveries, state: opening }, (step) => {
      const most = e3.task('most', [step.state, step.item],
        East.function([IntegerType, IntegerType], IntegerType, ($, held, next) => East.greater(next, held).ifElse(() => next, () => held)));
      return { state: most.output };
    }));
    await assertOutput(await run(loop, [[IntegerType, 0n], [Integers, [9n, 1n, 2n, 3n]]]), IntegerType, 9n);

    // The second item changes: its step runs, leaves 9 as before, and the
    // steps after it are found by the state they ran from
    const changed = await run(loop, [[IntegerType, 0n], [Integers, [9n, 4n, 2n, 3n]]]);
    await assertOutput(changed, IntegerType, 9n);
    assert.deepEqual(await stepStates(loop, changed), ['cached', 'completed', 'cached', 'cached']);

    // A change that moves the state runs every step after it
    const moved = await run(loop, [[IntegerType, 10n], [Integers, [9n, 4n, 2n, 3n]]]);
    await assertOutput(moved, IntegerType, 10n);
    assert.deepEqual(await stepStates(loop, moved), ['completed', 'completed', 'completed', 'completed']);
  });

  it('gives a step its index, and a task that reads it is a step of its own at every index', async () => {
    const rounds = e3.input('rounds', Integers);
    const opening = e3.input('opening', IntegerType);
    const { loop } = await deploy(e3.for('weighted', { over: rounds, state: opening }, (step) => {
      const next = e3.task('next', [step.state, step.item, step.index],
        East.function([IntegerType, IntegerType, IntegerType], IntegerType, ($, held, item, at) => held.add(item.multiply(at))));
      return { state: next.output };
    }));
    // 0 + 7·0 + 7·1 + 7·2
    await assertOutput(await run(loop, [[IntegerType, 0n], [Integers, [7n, 7n, 7n]]]), IntegerType, 21n);
  });

  it('reads a loop input a step task reads from outside the step, and runs again when it changes', async () => {
    const deliveries = e3.input('deliveries', Integers);
    const opening = e3.input('opening', IntegerType);
    const factor = e3.input('factor', IntegerType);
    const { loop } = await deploy(e3.for('scaled', { over: deliveries, state: opening }, (step) => {
      const received = e3.task('received', [step.state, step.item, factor],
        East.function([IntegerType, IntegerType, IntegerType], IntegerType, ($, held, delivery, by) => held.add(delivery.multiply(by))));
      return { state: received.output };
    }));
    const inputs = (by: bigint): [EastType, unknown][] => [[IntegerType, 0n], [Integers, [1n, 2n]], [IntegerType, by]];
    await assertOutput(await run(loop, inputs(10n)), IntegerType, 30n);
    const doubled = await run(loop, inputs(20n));
    await assertOutput(doubled, IntegerType, 60n);
    assert.deepEqual(await stepStates(loop, doubled), ['completed', 'completed']);
  });

  it('runs the tasks of a step that read each other in order, and those that do not at once', async () => {
    const { loop } = await deploy(splitLoop());
    const result = await run(loop, [[IntegerType, 0n], [Integers, [3n, 4n]]]);
    // (6 + 9) + (8 + 16)
    await assertOutput(result, IntegerType, 39n);
    const tasks = (await logLines(loop, result)).filter((line) => line.startsWith('task 1/2 ')).map((line) => line.split(' ')[2]);
    assert.deepEqual([...tasks].sort(), ['double', 'next', 'square']);
    assert.equal(tasks[2], 'next', 'the task that reads the other two ends after them');
  });

  it('fails the loop when a step task fails, naming the step and the task, and takes it up at that step', async () => {
    const deliveries = e3.input('deliveries', Integers);
    const opening = e3.input('opening', IntegerType);
    const { loop } = await deploy(e3.for('checked', { over: deliveries, state: opening }, (step) => {
      const received = e3.task('received', [step.state, step.item],
        East.function([IntegerType, IntegerType], IntegerType, ($, held, delivery) => {
          $.if(East.less(delivery, 0n), ($) => $.error(East.str`a delivery of ${delivery}`));
          return held.add(delivery);
        }));
      return { state: received.output };
    }));
    const failed = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n, -3n, 4n]]]);
    assert.equal(failed.state, 'failed');
    assert.match(failed.error ?? '', /^Step 3, task 'received' failed \(exit code \d+\)/);
    assert.match(failed.error ?? '', /a delivery of -3/);
    assert.deepEqual(await stepStates(loop, failed), ['completed', 'completed', 'failed']);
    const record = await storage.refs.executionGetLatest(repo, loop, failed.inputsHash);
    assert.equal(record?.type, 'failed');

    // The same inputs are not served from the cache, and fail again at step 3
    const again = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n, -3n, 4n]]]);
    assert.equal(again.state, 'failed');
    assert.deepEqual(await stepStates(loop, again), ['cached', 'cached', 'failed']);

    // With the delivery put right, the steps before it are taken from the cache
    const fixed = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n, 3n, 4n]]]);
    await assertOutput(fixed, IntegerType, 10n);
    assert.deepEqual(await stepStates(loop, fixed), ['cached', 'cached', 'completed', 'completed']);
  });

  it('records an aborted loop cancelled, and takes it up from the cache', async () => {
    const { loop } = await deploy(stockLoop());
    const abort = new AbortController();
    const seen: PartitionProgress[] = [];
    const cancelled = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n, 3n]]], {
      signal: abort.signal,
      // Abort once the first step has ended: the second never starts
      onPartitionProgress: (progress) => {
        seen.push(progress);
        if (progress.state === 'completed') abort.abort();
      },
    });
    assert.deepEqual([cancelled.state, cancelled.cancelled], ['error', true]);
    assert.deepEqual(seen.map(({ phase, index, total, state }) => [phase, index, total, state]), [['step', 0, 3, 'started'], ['step', 0, 3, 'completed']]);
    const record = await storage.refs.executionGetLatest(repo, loop, cancelled.inputsHash);
    assert.ok(record?.type === 'cancelled' && record.value.reason.kind.type === 'aborted');

    const resumed = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n, 3n]]]);
    await assertOutput(resumed, IntegerType, 6n);
    assert.deepEqual(await stepStates(loop, resumed), ['cached', 'completed', 'completed']);
  });

  it('hands the loop back when a step task\'s runner hands the task back, and takes it up from the cache', async () => {
    const { loop } = await deploy(stockLoop());
    const inputs: [EastType, unknown][] = [[IntegerType, 0n], [Integers, [1n, 2n, 3n]]];
    let ran = 0;
    // The runner runs the first step's task, and hands the second back
    const handed = await run(loop, inputs, { body: (request, local) => (ran++ === 0 ? local() : Promise.resolve(handedBackResult(request.ids))) });
    assert.deepEqual([handed.state, handed.handedBack, handed.cancelled], ['error', 'no rack could take it', false]);
    // A run takes it up again: the list of its steps stays named
    const kept = await storage.refs.executionPlanRead(repo, loop, handed.inputsHash);
    assert.ok(kept !== null);
    const left = decodeLoopSteps(await storage.objects.read(repo, kept));
    assert.deepEqual([left.steps.length, left.items.type], [2, 'some'], 'with the items its steps have yet to read');
    assert.deepEqual(await stepStates(loop, handed), ['completed', 'interrupted']);
    const record = await storage.refs.executionGetLatest(repo, loop, handed.inputsHash);
    assert.ok(record?.type === 'interrupted' && record.value.reason.kind.type === 'host' && record.value.reason.kind.value === 'handed_back');
    assert.equal(record.value.reason.message, "interrupted: task 'received' of step 2 was handed back (no rack could take it), and a run takes the loop up again");

    const resumed = await run(loop, inputs);
    await assertOutput(resumed, IntegerType, 6n);
    assert.deepEqual(await stepStates(loop, resumed), ['cached', 'completed', 'completed']);
    assert.equal(await storage.refs.executionPlanRead(repo, loop, resumed.inputsHash), null);
  });

  it('fails the loop by the step task that failed, though a task beside it was handed back, and hands it back when every one that did not finish was', async () => {
    const { loop } = await deploy(splitLoop());
    const inputs: [EastType, unknown][] = [[IntegerType, 0n], [Integers, [3n, 4n]]];
    type Body = NonNullable<ExecuteOptions['body']>;
    const handBack: Body = (request) => Promise.resolve(handedBackResult(request.ids));
    const fail: Body = (request) => Promise.resolve({
      ...handedBackResult(request.ids), state: 'failed', exitCode: 3, error: 'a part out of tolerance', handedBack: undefined,
    });
    const named = (bodies: Record<string, Body>): Body => (request, local) => (bodies[request.options.taskName ?? ''] ?? ((_request, run) => run()))(request, local);

    // The first of the step's tasks is handed back, and the one beside it fails: the failure is the loop's
    const failed = await run(loop, inputs, { body: named({ 'split.double': handBack, 'split.square': fail }) });
    assert.deepEqual([failed.state, failed.handedBack, failed.exitCode], ['failed', undefined, 3]);
    assert.equal(failed.error, "Step 1, task 'square' failed (exit code 3): a part out of tolerance");
    assert.deepEqual(await stepStates(loop, failed), ['failed']);
    assert.equal((await storage.refs.executionGetLatest(repo, loop, failed.inputsHash))?.type, 'failed');
    assert.equal(await storage.refs.executionPlanRead(repo, loop, failed.inputsHash), null, 'a loop that failed keeps no list named');

    // Both handed back: nothing failed, and a run takes the loop up again
    const handed = await run(loop, inputs, { body: named({ 'split.double': handBack, 'split.square': handBack }) });
    assert.deepEqual([handed.state, handed.handedBack], ['error', 'no rack could take it']);
    assert.deepEqual(await stepStates(loop, handed), ['interrupted']);
    assert.equal((await storage.refs.executionGetLatest(repo, loop, handed.inputsHash))?.type, 'interrupted');
    assert.notEqual(await storage.refs.executionPlanRead(repo, loop, handed.inputsHash), null);

    // (6 + 9) + (8 + 16)
    await assertOutput(await run(loop, inputs), IntegerType, 39n);
  });

  it('lists each step, and each task of it, before it runs, in a list its plan pointer names while the loop runs', async () => {
    const { loop } = await deploy(ledgerLoop());
    const inputHashes = [await stored(IntegerType, 100n), await stored(Integers, [5n, 7n, 11n])];
    const own = inputsHash(inputHashes);
    // What the list holds as each step task's body is about to run
    const seen: { steps: number; started: boolean; names: string[] }[] = [];
    const result = await taskExecute(storage, repo, loop, inputHashes, {
      body: async (request, local) => {
        const pointer = await storage.refs.executionPlanRead(repo, loop, own);
        assert.ok(pointer !== null, 'the loop\'s plan pointer names its list while it runs');
        const list = decodeLoopSteps(await storage.objects.read(repo, pointer));
        assert.deepEqual([list.task, list.inputs, list.items.type], [loop, own, 'some']);
        seen.push({
          steps: list.steps.length,
          started: list.started.some((start) => start.task === request.taskHash && start.inputs === request.ids.inHash),
          names: [request.options.taskName ?? ''],
        });
        return local();
      },
    });
    await assertOutput(result, IntegerType, 123n);
    assert.deepEqual(seen.map(({ steps, names }) => [steps, ...names]),
      [[1, 'ledger.received'], [1, 'ledger.line'], [2, 'ledger.received'], [2, 'ledger.line'], [3, 'ledger.received'], [3, 'ledger.line']]);
    assert.ok(seen.every(({ started }) => started), 'each task is listed before it runs');

    // What its success names is the steps alone: every one, and nothing a step in flight needs
    const record = await storage.refs.executionGetLatest(repo, loop, own);
    assert.ok(record?.type === 'success' && record.value.plan.type === 'some');
    const list = decodeLoopSteps(await storage.objects.read(repo, record.value.plan.value));
    assert.deepEqual([list.steps.length, list.started.length, list.items.type, list.index.type, list.previous.type], [3, 0, 'none', 'none', 'none']);
    assert.equal(await storage.refs.executionPlanRead(repo, loop, own), null);
  });

  it('keeps the items a loop has yet to run a step over, and the index its step in flight reads, through a gc beside it that keeps nothing by age', async () => {
    const deliveries = e3.input('deliveries', Integers);
    const opening = e3.input('opening', IntegerType);
    const { loop } = await deploy(e3.for('paced', { over: deliveries, state: opening }, (step) => {
      // Reads neither the step's item nor its index: the task after it does
      const counted = e3.task('counted', [step.state], East.function([IntegerType], IntegerType, ($, held) => held.add(1n)));
      const received = e3.task('received', [counted.output, step.item, step.index],
        East.function([IntegerType, IntegerType, IntegerType], IntegerType, ($, held, delivery, at) => held.add(delivery.multiply(at.add(1n)))));
      return { state: received.output };
    }));
    const inputHashes = [await stored(IntegerType, 0n), await stored(Integers, [5n, 7n, 11n])];
    const own = inputsHash(inputHashes);
    // gc beside running work, its window and its age gate as short as they go:
    // a first run notes what nothing names, and a run past the window takes it
    const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));
    const gc = async (): Promise<void> => {
      await pause();
      await repoGc(storage, repo, { retention: { windowMs: 1 }, minAge: 0, keepRuns: 0, keepDays: 0 });
    };
    let after: { stray: boolean; items: boolean[]; index: boolean } | undefined;
    const result = await taskExecute(storage, repo, loop, inputHashes, {
      body: async (request, local) => {
        // As the first step's first task is about to run
        if (after === undefined && request.options.taskName === 'paced.counted') {
          const pointer = await storage.refs.executionPlanRead(repo, loop, own);
          assert.ok(pointer !== null);
          const list = decodeLoopSteps(await storage.objects.read(repo, pointer));
          assert.ok(list.items.type === 'some' && list.index.type === 'some');
          const { items } = decodeLoopItems(await storage.objects.read(repo, list.items.value));
          // An object nothing names, which the same gc takes
          const stray = await storage.objects.write(repo, encodeBeast2For(StringType)('nothing names this'));
          await gc();
          await gc();
          after = {
            stray: await storage.objects.exists(repo, stray),
            items: await Promise.all(items.map((item) => storage.objects.exists(repo, item))),
            index: await storage.objects.exists(repo, list.index.value),
          };
        }
        return local();
      },
    });
    assert.deepEqual(after, { stray: false, items: [true, true, true], index: true }, 'gc took what nothing names, and no item or index of the loop in flight');
    // Each step after it read its item and its index:
    // (0 + 1) + 5·1 = 6, (6 + 1) + 7·2 = 21, (21 + 1) + 11·3 = 55
    await assertOutput(result, IntegerType, 55n);
    assert.deepEqual(await stepStates(loop, result), ['completed', 'completed', 'completed']);
  });

  it('names the items of a long collection as a chain of bounded lists, in step order, before its first step runs', async () => {
    const { loop } = await deploy(stockLoop());
    const count = LOOP_ITEMS_PER_OBJECT + 904;
    const inputHashes = [await stored(IntegerType, 0n), await stored(Integers, Array.from({ length: count }, (_, at) => BigInt(at)))];
    const own = inputsHash(inputHashes);
    // Each list of the chain, first to last, as the first step's task finds it
    const named: string[][] = [];
    const handing: StepTaskExecutor = async (_taskHash, given) => {
      const pointer = await storage.refs.executionPlanRead(repo, loop, own);
      assert.ok(pointer !== null);
      const list = decodeLoopSteps(await storage.objects.read(repo, pointer));
      for (let next = list.items.type === 'some' ? list.items.value : null; next !== null;) {
        const items = decodeLoopItems(await storage.objects.read(repo, next));
        named.unshift(items.items);
        next = items.previous.type === 'some' ? items.previous.value : null;
      }
      return handedBackResult({ inHash: inputsHash(given), executionId: uuidv7() });
    };
    const result = await executeLoopTask(storage, repo, loop, decodeTaskObject(await storage.objects.read(repo, loop)), inputHashes, identity(inputHashes), {},
      handing, { owner: null, executionAlive: alive });
    assert.equal(result.handedBack, 'no rack could take it');
    assert.deepEqual(named.map((items) => items.length), [LOOP_ITEMS_PER_OBJECT, count - LOOP_ITEMS_PER_OBJECT]);
    const values: bigint[] = [];
    for (const item of named.flat()) values.push(decodeBeast2For(IntegerType)(await storage.objects.read(repo, item)));
    assert.deepEqual(values, Array.from({ length: count }, (_, at) => BigInt(at)));
  });

  it('finds the first step of a loop whose first state is a record by its rows: the record under another index is the same step', async () => {
    const Counts = DictType(StringType, IntegerType);
    const Parts = ArrayType(StringType);
    const parts = e3.input('parts', Parts);
    const counts = e3.input('counts', Counts);
    const { loop } = await deploy(e3.for('counted', { over: parts, state: counts }, (step) => {
      const added = e3.task('added', [step.state, step.item], East.function([Counts, StringType], Counts, ($, held, part) => {
        const next = $.let(held.copy());
        $(next.insertOrUpdate(part, 1n, ($, existing, _one, _part) => existing.add(1n)));
        return next;
      }));
      return { state: added.output };
    }));
    const rows = await stored(Counts, new SortedMap([['bolt', 2n]], compareFor(StringType)));
    // A record's state: its rows, and each index it holds
    const state = (indexes: [string, { manifest: string; index: string }][]): Promise<string> => storage.objects.write(repo, encodeBeast2For(RecordStateType)({
      kind: RECORD_STATE_KIND, primary: rows, indexes: new SortedMap(indexes, compareFor(StringType)),
    }));
    const bare = await state([]);
    const indexed = await state([['by_count', { manifest: 'a'.repeat(64), index: 'b'.repeat(64) }]]);
    const over = await stored(Parts, ['bolt', 'nut']);

    const first = await taskExecute(storage, repo, loop, [bare, over]);
    await assertOutput(first, Counts, new SortedMap([['bolt', 3n], ['nut', 1n]], compareFor(StringType)));
    assert.deepEqual(await stepStates(loop, first), ['completed', 'completed']);

    // The same rows under an index more: another loop, and the same steps
    const again = await taskExecute(storage, repo, loop, [indexed, over]);
    assert.notEqual(again.inputsHash, first.inputsHash);
    assert.equal(again.outputHash, first.outputHash);
    assert.deepEqual(await stepStates(loop, again), ['cached', 'cached']);

    // No step: the state it leaves is the record's rows
    const none = await taskExecute(storage, repo, loop, [indexed, await stored(Parts, [])]);
    assert.deepEqual([none.state, none.outputHash], ['success', rows]);
  });

  it('keeps a running loop\'s finished steps, and the executions of their tasks, through a gc that keeps nothing by age', async () => {
    const { loop } = await deploy(stockLoop());
    const inputs: [EastType, unknown][] = [[IntegerType, 0n], [Integers, [1n, 2n, 3n]]];
    let bodies = 0;
    let pruned: HistoryResult | undefined;
    const result = await run(loop, inputs, {
      body: async (_request, local) => {
        // As the third step's task is about to run: a prune whose window is
        // empty, an hour from now, so no attempt is kept for being recent
        if (++bodies === 3) pruned = await pruneHistory(storage, repo, { keepRuns: 0, keepDays: 0, dryRun: false }, Date.now() + 3_600_000);
        return local();
      },
    });
    await assertOutput(result, IntegerType, 6n);
    assert.deepEqual([pruned?.deletedRuns, pruned?.deletedExecutions], [0, 0], 'the prune deleted nothing of the loop in flight');

    // Every step it ran is still found by what it read, with the execution of its task
    const record = await storage.refs.executionGetLatest(repo, loop, result.inputsHash);
    assert.ok(record?.type === 'success' && record.value.plan.type === 'some');
    for (const stepHash of decodeLoopSteps(await storage.objects.read(repo, record.value.plan.value)).steps) {
      const unit = await storage.refs.executionGetLatest(repo, loop, stepHash);
      assert.ok(unit?.type === 'success', 'a step that finished before the prune is kept');
      const [ran] = decodeLoopStep(await storage.objects.read(repo, unit.value.outputHash)).executions;
      assert.equal((await storage.refs.executionGet(repo, ran!.task, ran!.inputs, ran!.execution))?.type, 'success');
    }
    const longer = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n, 3n, 4n]]]);
    assert.deepEqual(await stepStates(loop, longer), ['cached', 'cached', 'cached', 'completed']);
  });

  it('refuses a loop of more steps than the limit, as it starts, naming the number', async () => {
    const { loop } = await deploy(stockLoop());
    const over = await run(loop, [[IntegerType, 0n], [Integers, Array.from({ length: MAX_LOOP_STEPS + 1 }, () => 1n)]]);
    assert.equal(over.state, 'error');
    assert.equal(over.error, 'Failed to read the loop\'s steps: the collection the loop runs over has 100001 items, exceeding the limit of 100000 — ' +
      'run its items in fewer, longer steps, or split the work over them with e3.forEach');
    assert.deepEqual(await stepStates(loop, over), [], 'no step ran');
  });

  it('lists a long loop\'s steps as a chain of bounded lists, which the task that collects them reads in step order', async () => {
    const { loop, collect } = await deploy(ledgerLoop());
    const steps = 300;
    const inputHashes = [await stored(IntegerType, 0n), await stored(Integers, Array.from({ length: steps }, (_, at) => BigInt(at + 1)))];
    const integer = async (hash: string): Promise<bigint> => decodeBeast2For(IntegerType)(await readDatasetWhole(storage, repo, hash));
    // The step's two tasks, answered in this process: `received` adds, `line` wraps
    let ran = 0;
    const answer: StepTaskExecutor = async (_taskHash, given, at) => {
      ran++;
      const outputHash = at.taskName === 'ledger.received'
        ? await stored(IntegerType, await integer(given[0]!) + await integer(given[1]!))
        : await stored(Integers, [await integer(given[0]!)]);
      return { inputsHash: inputsHash(given), executionId: uuidv7(), cached: false, state: 'success', outputHash, exitCode: 0, duration: 0, error: null, cancelled: false };
    };
    const loopTask = decodeTaskObject(await storage.objects.read(repo, loop));
    const result = await executeLoopTask(storage, repo, loop, loopTask, inputHashes, identity(inputHashes), {}, answer, { owner: null, executionAlive: alive });
    await assertOutput(result, IntegerType, BigInt(steps * (steps + 1) / 2));
    assert.equal(ran, 2 * steps);

    // 300 steps: lists of 128, 128 and 44, each naming the one before it
    const record = await storage.refs.executionGetLatest(repo, loop, result.inputsHash);
    assert.ok(record?.type === 'success' && record.value.plan.type === 'some');
    const chain: [bigint, number][] = [];
    for (let next: string | null = record.value.plan.value; next !== null;) {
      const list = decodeLoopSteps(await storage.objects.read(repo, next));
      chain.push([list.from, list.steps.length]);
      next = list.previous.type === 'some' ? list.previous.value : null;
    }
    assert.deepEqual(chain, [[256n, 44], [128n, 128], [0n, 128]]);

    // The task that collects them reads that chain, and runs nothing
    const collectInputs = [...inputHashes, result.outputHash!];
    const collected = await executeCollectTask(storage, repo, collect!, decodeTaskObject(await storage.objects.read(repo, collect!)), collectInputs,
      identity(collectInputs), {}, () => Promise.reject(new Error('no step runs again')), () => Promise.reject(new Error('an array is concatenated, by no unit')),
      { width: 1, owner: null, executionAlive: alive });
    let total = 0n;
    await assertOutput(collected, Integers, Array.from({ length: steps }, (_, at) => (total += BigInt(at + 1))));

    // One more item: the 300 steps are found in the cache, and are on the
    // list — every object of it written — before the new step's tasks start
    const longer = [inputHashes[0]!, await stored(Integers, Array.from({ length: steps + 1 }, (_, at) => BigInt(at + 1)))];
    const own = inputsHash(longer);
    const listed: number[] = [];
    ran = 0;
    const watching: StepTaskExecutor = async (stepTask, given, at) => {
      let count = 0;
      for (let next = await storage.refs.executionPlanRead(repo, loop, own); next !== null;) {
        const list = decodeLoopSteps(await storage.objects.read(repo, next));
        count += list.steps.length;
        next = list.previous.type === 'some' ? list.previous.value : null;
      }
      listed.push(count);
      return answer(stepTask, given, at);
    };
    const found = { cached: 0, ran: 0 };
    const again = await executeLoopTask(storage, repo, loop, loopTask, longer, identity(longer), {
      onPartitionProgress: (progress) => {
        if (progress.phase === 'step' && progress.state === 'completed') found[progress.cached ? 'cached' : 'ran']++;
      },
    }, watching, { owner: null, executionAlive: alive });
    await assertOutput(again, IntegerType, BigInt((steps + 1) * (steps + 2) / 2));
    assert.deepEqual([ran, listed], [2, [steps + 1, steps + 1]], 'the new step alone ran, with every step before it listed');
    assert.deepEqual(found, { cached: steps, ran: 1 });
  });

  it('runs every step and every task of it again when forced', async () => {
    const { loop } = await deploy(stockLoop());
    const first = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n]]]);
    const forced = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n]]], { force: true });
    await assertOutput(forced, IntegerType, 3n);
    assert.notEqual(forced.executionId, first.executionId);
    assert.deepEqual(await stepStates(loop, forced), ['completed', 'completed']);
    assert.ok((await logLines(loop, forced)).filter((line) => line.startsWith('task ')).every((line) => / completed task=/.test(line)));
  });

  it('refuses a collection it cannot read as one, as an error of the loop', async () => {
    const { loop } = await deploy(stockLoop());
    // An Integer where the collection belongs
    const result = await run(loop, [[IntegerType, 0n], [IntegerType, 5n]]);
    assert.equal(result.state, 'error');
    assert.match(result.error ?? '', /^Failed to read the loop's steps: the collection the loop runs over is not a stored collection: /);
  });

  describe('a loop with a condition', () => {
    /** Halves the state while it is above a floor, for at most `max` steps. */
    function halvingLoop() {
      const start = e3.input('start', IntegerType);
      const most = e3.input('most', IntegerType);
      return e3.while('halving', {
        state: start,
        condition: ($, value, _round) => East.greater(value, 10n),
        max: most,
        output: e3.output.array(IntegerType),
      }, (step) => {
        const halved = e3.task('halved', [step.state], East.function([IntegerType], IntegerType, ($, value) => value.divide(2n)));
        const line = e3.task('line', [halved.output, step.index],
          East.function([IntegerType, IntegerType], Integers, ($, value, round) => [value.add(round.multiply(1000n))]));
        return { state: halved.output, output: line.output };
      });
    }

    it('runs steps while the condition holds, checks it before the first, and ends at its bound', async () => {
      const { loop, collect } = await deploy(halvingLoop());
      const inputs = (start: bigint, most: bigint): [EastType, unknown][] => [[IntegerType, start], [IntegerType, most]];

      // 100 → 50 → 25 → 12 → 6: the condition is false before the fifth step
      const ended = await run(loop, inputs(100n, 20n));
      await assertOutput(ended, IntegerType, 6n);
      const lines = await logLines(loop, ended);
      assert.equal(lines[0], 'loop steps<=20');
      assert.equal(lines.at(-1), 'loop ended at step 4: condition false');
      assert.deepEqual(await stepStates(loop, ended), ['completed', 'completed', 'completed', 'completed']);

      // What its steps added, in step order: each state, and its round
      const collected = await run(collect!, [...inputs(100n, 20n), [IntegerType, 6n]]);
      await assertOutput(collected, Integers, [50n, 1025n, 2012n, 3006n]);

      // False at once: no step, and the state is the state given
      const none = await run(loop, inputs(7n, 20n));
      await assertOutput(none, IntegerType, 7n);
      assert.deepEqual((await logLines(loop, none)).map((line) => line.split(' task=')[0]),
        ['loop steps<=20', 'task 1/<=20 $condition completed', 'loop ended at step 0: condition false']);
      assert.equal((await storage.refs.executionGetLatest(repo, loop, none.inputsHash))?.type, 'success');
      assert.equal(await storage.refs.executionPlanRead(repo, loop, none.inputsHash), null, 'a loop of no step lists none');

      // The bound reached while the condition still holds is a success too
      const bounded = await run(loop, inputs(100n, 2n));
      await assertOutput(bounded, IntegerType, 25n);
      assert.equal((await logLines(loop, bounded)).at(-1), 'loop ended at step 2: max reached');
      assert.deepEqual(await stepStates(loop, bounded), ['cached', 'cached']);

      // A bound of none runs none
      await assertOutput(await run(loop, inputs(100n, 0n)), IntegerType, 100n);
    });

    it('refuses a negative bound, and one above the limit', async () => {
      const { loop } = await deploy(halvingLoop());
      const result = await run(loop, [[IntegerType, 100n], [IntegerType, -1n]]);
      assert.equal(result.state, 'error');
      assert.equal(result.error, "Failed to read the loop's steps: the most steps the loop runs is -1, which is no number of steps");
      const over = await run(loop, [[IntegerType, 100n], [IntegerType, BigInt(MAX_LOOP_STEPS) + 1n]]);
      assert.equal(over.error, "Failed to read the loop's steps: the most steps the loop runs is 100001, exceeding the limit of 100000 — bound it at fewer, longer steps");
    });

    it('checks its condition only where a step is new: a step the cache holds ran with it true', async () => {
      const { loop } = await deploy(halvingLoop());
      const launched: string[] = [];
      const body: ExecuteOptions['body'] = (request, local) => {
        launched.push(request.options.taskName ?? '');
        return local();
      };
      // 100 → 50 → 25 → 12 → 6: four steps, each after its condition, and the check that ends it
      await assertOutput(await run(loop, [[IntegerType, 100n], [IntegerType, 20n]], { body }), IntegerType, 6n);
      assert.equal(launched.filter((name) => name === 'halving.$condition').length, 5);
      // A step's record names its condition's execution first, then its tasks'
      const first = (await storage.refs.executionListLatest(repo, loop)).find(({ status }) => status.type === 'success' && status.value.unit);
      assert.ok(first?.status.type === 'success');
      const step = decodeLoopStep(await storage.objects.read(repo, first.status.value.outputHash));
      const declared = decodeTaskObject(await storage.objects.read(repo, loop)).body;
      assert.ok(declared.type === 'loop' && declared.value.condition.type === 'some');
      assert.deepEqual(step.executions.map(({ task }) => task), [declared.value.condition.value.task, ...declared.value.tasks.map(({ task }) => task)]);

      // Under another bound it is another loop: each step is found in the
      // cache, and its condition is not run for it
      launched.length = 0;
      const again = await run(loop, [[IntegerType, 100n], [IntegerType, 30n]], { body });
      await assertOutput(again, IntegerType, 6n);
      assert.deepEqual(await stepStates(loop, again), ['cached', 'cached', 'cached', 'cached']);
      assert.deepEqual(launched, [], 'no condition and no step task ran again');
    });
  });

  describe('the task that collects a loop\'s steps', () => {
    it('concatenates an array\'s parts in step order, each step found in the cache', async () => {
      const { loop, collect } = await deploy(ledgerLoop());
      const task = decodeTaskObject(await storage.objects.read(repo, collect!));
      assert.equal(isCollectTask(task), true);
      assert.equal(isSplitTask(task), false);

      const inputs: [EastType, unknown][] = [[IntegerType, 100n], [Integers, [5n, 7n, 11n]]];
      const ran = await run(loop, inputs);
      await assertOutput(ran, IntegerType, 123n);
      const collected = await run(collect!, [...inputs, [IntegerType, 123n]]);
      await assertOutput(collected, Integers, [105n, 112n, 123n]);
      // It ran no step: every one was the loop's, in the cache
      assert.deepEqual(await logLines(collect!, collected), ['plan parts=3']);
    });

    it('runs a step the cache does not hold, as the loop would, and says so: recorded running while it walks, the steps listed under its own plan pointer', async () => {
      const { loop, collect } = await deploy(ledgerLoop());
      const inputHashes = [await stored(IntegerType, 100n), await stored(Integers, [5n, 7n]), await stored(IntegerType, 112n)];
      const own = inputsHash(inputHashes);
      // What its record and its plan pointer say as each step task's body is about to run
      const walking: { status: string | undefined; task: string; inputs: string; steps: number; items: string }[] = [];
      // The loop never ran: the collect task walks its steps itself
      const collected = await taskExecute(storage, repo, collect!, inputHashes, {
        body: async (_request, local) => {
          const pointer = await storage.refs.executionPlanRead(repo, collect!, own);
          assert.ok(pointer !== null, 'its plan pointer names the list of the steps it walks');
          const list = decodeLoopSteps(await storage.objects.read(repo, pointer));
          walking.push({
            status: (await storage.refs.executionGetLatest(repo, collect!, own))?.type,
            task: list.task, inputs: list.inputs, steps: list.steps.length, items: list.items.type,
          });
          return local();
        },
      });
      await assertOutput(collected, Integers, [105n, 112n]);
      const lines = await logLines(collect!, collected);
      assert.deepEqual(lines.filter((line) => line.startsWith('step ')).map((line) => line.split(' ').slice(0, 3).join(' ')),
        ['step 1/2 completed', 'step 2/2 completed']);
      // The steps are the loop's, over the loop's inputs: each step's two tasks ran under a list that names it
      const steps = { status: 'running', task: loop, inputs: inputsHash(inputHashes.slice(0, 2)), items: 'some' };
      assert.deepEqual(walking, [1, 1, 2, 2].map((listed) => ({ ...steps, steps: listed })));
      // Its parts assembled, its plan pointer names nothing
      assert.equal(await storage.refs.executionPlanRead(repo, collect!, own), null);
      assert.equal((await storage.refs.executionGetLatest(repo, collect!, own))?.type, 'success');
    });

    it('refuses to collect when its walk ends in another state than the loop left', async () => {
      const { collect } = await deploy(ledgerLoop());
      const collected = await run(collect!, [[IntegerType, 100n], [Integers, [5n, 7n]], [IntegerType, 999n]]);
      assert.equal(collected.state, 'error');
      assert.match(collected.error ?? '', /^the loop's steps, walked again, leave the state [0-9a-f]{64}, and the loop left [0-9a-f]{64}: a task of its step is no function of its inputs/);
    });

    it('merges a dict\'s parts by key with its merge function, through merge units of its own', async () => {
      const orders = e3.input('orders', ArrayType(StringType));
      const opening = e3.input('opening', IntegerType);
      const loop = e3.for('counts', {
        over: orders,
        state: opening,
        output: e3.output.dict(StringType, IntegerType, { merge: ($, _part, a, b) => a.add(b) }),
      }, (step) => {
        const seen = e3.task('seen', [step.state], East.function([IntegerType], IntegerType, ($, count) => count.add(1n)));
        const tally = e3.task('tally', [step.item, seen.output],
          East.function([StringType, IntegerType], DictType(StringType, IntegerType), ($, part, _count) => new Map([[part, 1n]])));
        return { state: seen.output, output: tally.output };
      });
      const hashes = await deploy(loop);
      const inputs: [EastType, unknown][] = [[IntegerType, 0n], [ArrayType(StringType), ['bolt', 'nut', 'bolt', 'washer', 'bolt']]];
      await assertOutput(await run(hashes.loop, inputs), IntegerType, 5n);
      const collected = await run(hashes.collect!, [...inputs, [IntegerType, 5n]]);
      await assertOutput(collected, DictType(StringType, IntegerType),
        new SortedMap([['bolt', 3n], ['nut', 1n], ['washer', 1n]], compareFor(StringType)));
      const lines = await logLines(hashes.collect!, collected);
      assert.equal(lines[0], 'plan parts=5');
      assert.ok(lines.some((line) => /^merge level 1\/1 unit 1\/\d+ completed task=/.test(line)), lines.join('\n'));

      // Collected again, it is one cache hit; forced, it assembles again and runs no step
      assert.equal((await run(hashes.collect!, [...inputs, [IntegerType, 5n]])).cached, true);
      const forced = await run(hashes.collect!, [...inputs, [IntegerType, 5n]], { force: true });
      await assertOutput(forced, DictType(StringType, IntegerType),
        new SortedMap([['bolt', 3n], ['nut', 1n], ['washer', 1n]], compareFor(StringType)));
      assert.ok((await logLines(hashes.collect!, forced)).every((line) => !line.startsWith('step ')));
    });

    it('folds a fold\'s parts in step order, from its zero', async () => {
      const words = e3.input('words', ArrayType(StringType));
      const opening = e3.input('opening', IntegerType);
      const loop = e3.for('sentence', {
        over: words,
        state: opening,
        output: e3.output.fold(StringType, { zero: '', combine: ($, a, b) => East.str`${a}${b}` }),
      }, (step) => {
        const seen = e3.task('seen', [step.state], East.function([IntegerType], IntegerType, ($, count) => count.add(1n)));
        const word = e3.task('word', [step.item, seen.output], East.function([StringType, IntegerType], StringType, ($, text, _count) => East.str`${text} `));
        return { state: seen.output, output: word.output };
      });
      const hashes = await deploy(loop);
      const inputs: [EastType, unknown][] = [[IntegerType, 0n], [ArrayType(StringType), ['cut', 'weld', 'paint']]];
      await assertOutput(await run(hashes.loop, inputs), IntegerType, 3n);
      await assertOutput(await run(hashes.collect!, [...inputs, [IntegerType, 3n]]), StringType, 'cut weld paint ');
      // No step: the fold's zero
      await assertOutput(await run(hashes.collect!, [[IntegerType, 0n], [ArrayType(StringType), []], [IntegerType, 0n]]), StringType, '');
    });
  });

  it('runs a step task whose work is split on the engine, and reports its units by the task\'s name', async () => {
    const batches = e3.input('batches', ArrayType(Integers));
    const opening = e3.input('opening', IntegerType);
    const { loop } = await deploy(e3.for('batched', { over: batches, state: opening }, (step) => {
      // Each item of the step's batch is a unit of its own
      const scored = e3.streamTask('scored', { inputs: [e3.forEach(step.item)], output: e3.output.array(IntegerType) },
        ($, value, emit) => { $(emit(value.multiply(value))); });
      const next = e3.task('next', [step.state, scored.output], East.function([IntegerType, Integers], IntegerType, ($, held, scores) => held.add(scores.sum())));
      return { state: next.output };
    }));
    const seen: PartitionProgress[] = [];
    const result = await run(loop, [[IntegerType, 0n], [ArrayType(Integers), [[1n, 2n, 3n], [4n]]]], { onPartitionProgress: (progress) => seen.push(progress) });
    // (1 + 4 + 9) + 16
    await assertOutput(result, IntegerType, 30n);
    const completed = seen.filter((progress) => progress.state === 'completed').map(({ phase, task, index, total }) => [phase, task, index, total]);
    assert.deepEqual(completed.filter(([phase]) => phase === 'step'), [['step', undefined, 0, 2], ['step', undefined, 1, 2]]);
    const units = completed.filter(([phase]) => phase === 'partition');
    assert.deepEqual(units.map(([, task, , total]) => [task, total]), [['scored', 3], ['scored', 3], ['scored', 3], ['scored', 1]]);
  });

  it('keeps as many units of a step\'s split task in flight as the run is wide, and as its pool is when the run does not say', async () => {
    const batches = e3.input('batches', ArrayType(Integers));
    const opening = e3.input('opening', IntegerType);
    const { loop } = await deploy(e3.for('wide', { over: batches, state: opening }, (step) => {
      const scored = e3.streamTask('scored', { inputs: [e3.forEach(step.item)], output: e3.output.array(IntegerType) },
        ($, value, emit) => { $(emit(value.add(1n))); });
      const next = e3.task('next', [step.state, scored.output], East.function([IntegerType, Integers], IntegerType, ($, held, scores) => held.add(scores.sum())));
      return { state: next.output };
    }));
    /** The most units in flight at once in a run of the loop over one batch of
     *  `items` items, each unit held until the run has had time to start the
     *  rest of its stage. */
    const widest = async (items: bigint, width: number | undefined): Promise<number> => {
      let flying = 0;
      let most = 0;
      const batch = Array.from({ length: Number(items) }, (_, at) => BigInt(at) + items * 1000n);
      const result = await run(loop, [[IntegerType, 0n], [ArrayType(Integers), [batch]]], {
        ...(width !== undefined && { width }),
        // A stage's first unit runs alone, to measure it: the rest then start together
        body: async (request, local) => {
          if (request.role !== 'unit') return local();
          flying++;
          most = Math.max(most, flying);
          try {
            await new Promise((resolve) => setTimeout(resolve, 150));
            return await local();
          } finally {
            flying--;
          }
        },
      });
      assert.equal(result.state, 'success', result.error ?? '');
      return most;
    };
    assert.equal(await widest(9n, 7), 7, 'as wide as the run');
    // A batch of other items, so none of its units is the first run's
    assert.equal(await widest(8n, undefined), 4, 'the pool of a task run on its own');
  });

  it('names each step task after its loop where a body runs it, and gives it the loop\'s scope', async () => {
    const { loop } = await deploy(stockLoop());
    const ran: { name: string | undefined; role: string; scope: string | undefined; feeds: boolean | undefined }[] = [];
    const result = await run(loop, [[IntegerType, 0n], [Integers, [1n, 2n]]], {
      body: (request, local) => {
        const scope = request.options.loopScope;
        ran.push({ name: request.options.taskName, role: request.role, scope: scope?.id, feeds: scope?.feeds });
        return local();
      },
    });
    await assertOutput(result, IntegerType, 3n);
    assert.deepEqual(ran.map(({ name, role, feeds }) => [name, role, feeds]), [['stock.received', 'task', true], ['stock.received', 'task', true]]);
    assert.ok(ran[0]!.scope !== undefined && ran[0]!.scope === ran[1]!.scope, 'one scope for every step of the loop\'s execution');
  });

  it('runs through LocalOrchestrator with the task that collects its steps and a task outside the step, and re-runs what a change reaches', async () => {
    const deliveries = e3.input('deliveries', Integers, variant('value', [5n, 7n]));
    const opening = e3.input('opening', IntegerType, variant('value', 100n));
    const rate = e3.input('rate', IntegerType, variant('value', 2n));
    let outside = 0;
    const ledger = e3.for('ledger', { over: deliveries, state: opening, output: e3.output.array(IntegerType) }, (step) => {
      // Reads nothing of the step: an ordinary task of the package, run once
      const doubled = e3.task('doubled', [rate], East.function([IntegerType], IntegerType, ($, by) => by.multiply(2n)));
      outside++;
      const received = e3.task('received', [step.state, step.item, doubled.output],
        East.function([IntegerType, IntegerType, IntegerType], IntegerType, ($, held, delivery, by) => held.add(delivery.multiply(by))));
      const line = e3.task('line', [received.output], East.function([IntegerType], Integers, ($, held) => [held]));
      return { state: received.output, output: line.output };
    });
    assert.equal(outside, 1, 'the body is called once, where the loop is declared');
    const total = e3.task('total', [ledger.output!, ledger.state],
      East.function([Integers, IntegerType], IntegerType, ($, lines, last) => lines.sum().add(last)));

    const zip = join(tempDir, 'orch-loop.zip');
    await e3.export(e3.package('orch-loop', '1.0.0', total), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'ws');
    await workspaceDeploy(storage, repo, 'ws', 'orch-loop', '1.0.0');

    const names: string[] = [];
    // What the orchestrator says of the run's loops as each step's first task is about to run
    const LoopsType = ArrayType(LoopProgressType);
    const reported: ValueTypeOf<typeof LoopsType>[] = [];
    let handle: ExecutionHandle | undefined;
    const orchestrator = new LocalOrchestrator();
    const runner = new LocalTaskRunner(repo, undefined, {
      body: async (request, local) => {
        const name = request.options.taskName ?? '';
        names.push(name);
        if (name === 'ledger.received' && handle !== undefined) reported.push((await orchestrator.getProgress(handle)).loops ?? []);
        return local();
      },
    });
    const read = async (path: string, type: EastType): Promise<unknown> => {
      const ref = await storage.datasets.read(repo, 'ws', path);
      assert.ok(ref?.type === 'value', path);
      return decodeBeast2For(type)(await readDatasetWhole(storage, repo, ref.value.hash));
    };
    handle = await orchestrator.start(storage, repo, 'ws', { runner });
    const run1 = await orchestrator.wait(handle);
    assert.equal(run1.success, true);
    // A poll of the run names the loop while it runs, and how many of its steps have ended
    const expected: ValueTypeOf<typeof LoopsType>[] = [[{ task: 'ledger', done: 0n, steps: 2n }], [{ task: 'ledger', done: 1n, steps: 2n }]];
    assert.ok(equalFor(ArrayType(LoopsType))(reported, expected), printFor(ArrayType(LoopsType))(reported));
    assert.deepEqual((await orchestrator.getProgress(handle)).loops, [], 'and none once it has ended');
    handle = undefined;
    // 100 + 5·4 = 120, then + 7·4 = 148
    assert.equal(await read('tasks/ledger/output', IntegerType), 148n);
    assert.deepEqual(await read('tasks/ledger_output/output', Integers), [120n, 148n]);
    assert.equal(await read('tasks/total/output', IntegerType), 416n);
    assert.deepEqual([...names].sort(), ['doubled', 'ledger.line', 'ledger.line', 'ledger.received', 'ledger.received', 'total']);

    // A longer collection: the loop runs its one new step, and what reads it follows
    await workspaceSetDataset(storage, repo, 'ws', [variant('field', 'inputs'), variant('field', 'deliveries')], [5n, 7n, 1n], Integers);
    names.length = 0;
    const run2 = await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner }));
    assert.equal(run2.success, true);
    assert.equal(await read('tasks/ledger/output', IntegerType), 152n);
    assert.deepEqual(await read('tasks/ledger_output/output', Integers), [120n, 148n, 152n]);
    assert.deepEqual([...names].sort(), ['ledger.line', 'ledger.received', 'total']);

    // Nothing changed: every task is one cache hit
    const run3 = await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner }));
    assert.equal(run3.success, true);
    assert.equal(run3.executed, 0);
  });
});
