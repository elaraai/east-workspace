/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The history gc keeps, end to end on real runners: what is left is what the
 * cache serves from. Which runs and executions a prune keeps, and what goes
 * with one it does not, is gc's contract, which every backend runs
 * (`contract/gc.ts`).
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ArrayType, DictType, East, IntegerType, SortedMap, compareFor, decodeBeast2For, equalFor, none, printFor, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { PackageObjectType, decodeLoopStep, decodeLoopSteps, decodeUnitPlan } from '@elaraai/e3-types';
import { repoGc } from './gc.js';
import { IDENTITIES_PER_PART, PRUNE_START, PruneAtType, pruneStep, type PruneAt, type PruneParts } from './history.js';
import { InMemoryStorage } from './storage/in-memory/InMemoryStorage.js';
import { LocalStorage } from './storage/local/index.js';
import { LocalOrchestrator, dataflowExecute } from './execution/local-orchestrator.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { inputsHash } from './executions.js';
import { readDatasetWhole } from './dataset-open.js';
import { packageImport } from './package-files.js';
import { workspaceSetDataset } from './trees.js';
import { workspaceCreate, workspaceGetPackage } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';
import { createTempDir, createTestRepo, handedBackResult, removeTempDir, removeTestRepo } from './test-helpers.js';
import type { StorageBackend } from './storage/interfaces.js';

describe('bounded history, end to end', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  let pieceBytes: string | undefined;

  beforeEach(() => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage();
    pieceBytes = process.env.E3_TEST_PIECE_BYTES;
    // Pieces of 16 to 256 stored bytes: a piece a segment.
    process.env.E3_TEST_PIECE_BYTES = '64';
  });

  afterEach(() => {
    if (pieceBytes === undefined) delete process.env.E3_TEST_PIECE_BYTES;
    else process.env.E3_TEST_PIECE_BYTES = pieceBytes;
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  it('keeps what the last run used and the current state is served from: a re-run is cached, and an append re-runs only the pieces it touched', async () => {
    const rows = e3.input('rows', DictType(IntegerType, IntegerType), variant('value', new SortedMap(
      Array.from({ length: 4000 }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType))));
    const total = e3.streamTask('total', {
      inputs: [e3.partition(rows)],
      output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
    }, ($, rows, emit) => {
      $.for(rows, ($, value) => {
        $(emit(value));
      });
    });
    const zip = join(tempDir, 'history.zip');
    await e3.export(e3.package('history', '1.0.0', rows, total), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'main');
    await workspaceDeploy(storage, repo, 'main', 'history', '1.0.0');
    const deployed = decodeBeast2For(PackageObjectType)(await storage.objects.read(repo, (await workspaceGetPackage(storage, repo, 'main')).hash));
    const totalHash = deployed.tasks.get('total')!;

    /** Every attempt the repository records. */
    const attempts = async (): Promise<{ taskHash: string; inputs: string; id: string }[]> =>
      (await Promise.all((await storage.refs.executionList(repo)).map(async ({ taskHash, inputsHash: inputs }) =>
        (await storage.refs.executionListIds(repo, taskHash, inputs)).map((id) => ({ taskHash, inputs, id }))))).flat();

    // Two runs, the second forced: each unit and the task run twice.
    const first = await dataflowExecute(storage, repo, 'main', {});
    const second = await dataflowExecute(storage, repo, 'main', { force: true });
    assert.ok(first.success && second.success);
    const recorded = (await attempts()).length;

    const gc = await repoGc(storage, repo, { keepRuns: 1, keepDays: 0 });
    assert.equal(gc.deletedRuns, 1);
    assert.deepEqual(await storage.refs.dataflowRunList(repo, 'main'), [second.runId]);
    const left = await attempts();
    assert.equal(gc.deletedExecutions, recorded / 2, 'the first run\'s attempts went, the task\'s and each unit\'s');
    assert.equal(left.length, recorded / 2, 'and the last run\'s are kept');

    const rerun = await dataflowExecute(storage, repo, 'main', {});
    assert.deepEqual([rerun.cached, rerun.executed], [1, 0], 'the re-run is served from the cache');

    // An append re-runs only the pieces it touched, and the merge after them.
    const kept = new Set(left.map(({ id }) => id));
    await workspaceSetDataset(storage, repo, 'main', [variant('field', 'inputs'), variant('field', 'rows')], new SortedMap(
      Array.from({ length: 4001 }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType)), DictType(IntegerType, IntegerType));
    const appended = await dataflowExecute(storage, repo, 'main', {});
    assert.equal(appended.executed, 1);
    const rowsRef = await storage.datasets.read(repo, 'main', 'inputs/rows');
    assert.ok(rowsRef?.type === 'value');
    const own = inputsHash([rowsRef.value.hash]);
    const ran = [];
    for (const attempt of (await attempts()).filter(({ id }) => !kept.has(id))) {
      const status = await storage.refs.executionGet(repo, attempt.taskHash, attempt.inputs, attempt.id);
      if (attempt.taskHash === totalHash && attempt.inputs !== own && status?.value.inputHashes[0] !== 'merge') ran.push(attempt);
    }
    const success = await storage.refs.executionGetLatest(repo, totalHash, own);
    assert.ok(success?.type === 'success' && success.value.plan.type === 'some');
    let plan = decodeUnitPlan(await storage.objects.read(repo, success.value.plan.value));
    while (plan.previous.type === 'some') plan = decodeUnitPlan(await storage.objects.read(repo, plan.previous.value));
    assert.ok(plan.stage.type === 'pieces' && plan.stage.value.length > 4, 'the input is cut into many pieces');
    assert.ok(ran.length >= 1 && ran.length <= 2, `the append re-ran ${ran.length} of ${plan.stage.value.length} pieces`);
  });
});

describe('a loop\'s history', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;

  beforeEach(() => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage();
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  const Batches = ArrayType(ArrayType(IntegerType));

  /**
   * Deploys, to workspace `main`, a loop that totals the squares of each
   * batch: its step's first task splits its work over the batch, a unit an
   * item.
   *
   * @returns The hash of the loop's task object
   */
  async function deployTotals(over: bigint[][]): Promise<string> {
    const batches = e3.input('batches', Batches, variant('value', over));
    const opening = e3.input('opening', IntegerType, variant('value', 0n));
    const totals = e3.for('totals', { over: batches, state: opening, output: e3.output.array(IntegerType) }, (step) => {
      const squared = e3.streamTask('squared', { inputs: [e3.forEach(step.item)], output: e3.output.array(IntegerType) },
        ($, value, emit) => { $(emit(value.multiply(value))); });
      const next = e3.task('next', [step.state, squared.output],
        East.function([IntegerType, ArrayType(IntegerType)], IntegerType, ($, held, squares) => held.add(squares.sum())));
      const line = e3.task('line', [next.output], East.function([IntegerType], ArrayType(IntegerType), ($, held) => [held]));
      return { state: next.output, output: line.output };
    });
    const zip = join(tempDir, 'loop-history.zip');
    await e3.export(e3.package('loop-history', '1.0.0', totals), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'main');
    await workspaceDeploy(storage, repo, 'main', 'loop-history', '1.0.0');
    const deployed = decodeBeast2For(PackageObjectType)(await storage.objects.read(repo, (await workspaceGetPackage(storage, repo, 'main')).hash));
    return deployed.tasks.get('totals')!;
  }

  /** A dataset of workspace `main`, decoded. */
  async function read<T>(path: string, decode: (bytes: Uint8Array) => T): Promise<T> {
    const ref = await storage.datasets.read(repo, 'main', path);
    assert.ok(ref?.type === 'value', path);
    return decode(await readDatasetWhole(storage, repo, ref.value.hash));
  }

  it('keeps the steps a kept loop ran, the executions of their tasks and a split step task\'s units: a longer collection then runs only its new step', async () => {
    const loopHash = await deployTotals([[1n, 2n], [3n], [4n, 5n]]);

    /** Every attempt the repository records, by its id. */
    const attempts = async (): Promise<Map<string, { taskHash: string; inputs: string }>> => new Map(
      (await Promise.all((await storage.refs.executionList(repo)).map(async ({ taskHash, inputsHash: inputs }) =>
        (await storage.refs.executionListIds(repo, taskHash, inputs)).map((id): [string, { taskHash: string; inputs: string }] => [id, { taskHash, inputs }])))).flat());

    // Two runs, the second forced: the loop, each step, each step task and
    // each of its units run twice.
    const first = await dataflowExecute(storage, repo, 'main', {});
    const second = await dataflowExecute(storage, repo, 'main', { force: true });
    assert.ok(first.success && second.success);
    const recorded = (await attempts()).size;

    const gc = await repoGc(storage, repo, { keepRuns: 1, keepDays: 0 });
    assert.equal(gc.deletedRuns, 1);
    const left = await attempts();
    assert.equal(gc.deletedExecutions, recorded / 2, 'the first run\'s attempts went: the loop\'s, each step\'s, each step task\'s and each unit\'s');
    assert.equal(left.size, recorded / 2, 'and the last run\'s are kept');

    // What the loop's success names is all there: its steps, what each left,
    // the executions of each step's tasks, and the units of the split one
    const own = (await storage.refs.executionListLatest(repo, loopHash)).find(({ status }) => status.type === 'success' && !status.value.unit);
    assert.ok(own?.status.type === 'success' && own.status.value.plan.type === 'some');
    const steps = decodeLoopSteps(await storage.objects.read(repo, own.status.value.plan.value));
    assert.equal(steps.steps.length, 3);
    for (const stepHash of steps.steps) {
      const unit = await storage.refs.executionGetLatest(repo, loopHash, stepHash);
      assert.ok(unit?.type === 'success', 'a step the loop ran is kept');
      const step = decodeLoopStep(await storage.objects.read(repo, unit.value.outputHash));
      await storage.objects.stat(repo, step.state);
      assert.equal(step.executions.length, 3);
      for (const ran of step.executions) {
        const status = await storage.refs.executionGet(repo, ran.task, ran.inputs, ran.execution);
        assert.ok(status?.type === 'success', 'an execution a step names is kept');
        await storage.objects.stat(repo, status.value.outputHash);
        if (status.value.plan.type !== 'some') continue;
        // The split step task: its items' units are kept, each with its output
        const plan = decodeUnitPlan(await storage.objects.read(repo, status.value.plan.value));
        assert.ok(plan.stage.type === 'pieces');
        for (const piece of plan.stage.value) {
          const item = await storage.refs.executionGetLatest(repo, ran.task, inputsHash(piece));
          assert.ok(item?.type === 'success', 'a unit of a split step task is kept');
        }
      }
    }

    const rerun = await dataflowExecute(storage, repo, 'main', {});
    assert.deepEqual([rerun.success, rerun.executed], [true, 0], 'the re-run is served from the cache');

    // A longer collection: the steps before the new one are found in the
    // cache, so only the new step's tasks run
    await workspaceSetDataset(storage, repo, 'main', [variant('field', 'inputs'), variant('field', 'batches')], [[1n, 2n], [3n], [4n, 5n], [6n]], Batches);
    const longer = await dataflowExecute(storage, repo, 'main', {});
    assert.equal(longer.success, true);
    assert.equal(await read('tasks/totals/output', decodeBeast2For(IntegerType)), 91n);
    assert.ok(equalFor(ArrayType(IntegerType))(await read('tasks/totals_output/output', decodeBeast2For(ArrayType(IntegerType))), [5n, 14n, 55n, 91n]));
    const ran = [...(await attempts())].filter(([id]) => !left.has(id));
    // The loop and its new step; the step's three tasks and the one item of
    // its batch; and the task that collects the steps
    assert.equal(ran.length, 7, `the longer collection ran ${ran.length} executions`);
  });

  it('keeps the units a split step task finished before it was handed back: the run that takes the loop up runs only what is left', async () => {
    const loopHash = await deployTotals([[1n, 2n, 3n], [4n]]);
    const orchestrator = new LocalOrchestrator();

    // The third unit of the first step's split task is handed back, and with
    // it the task and the loop: nothing failed, and two units are finished
    let units = 0;
    const handing = new LocalTaskRunner(repo, undefined, {
      body: (request, local) => (request.role === 'unit' && ++units === 3 ? Promise.resolve(handedBackResult(request.ids)) : local()),
    });
    await orchestrator.wait(await orchestrator.start(storage, repo, 'main', { runner: handing }));
    const [own] = await storage.refs.executionListLatest(repo, loopHash);
    assert.ok(own !== undefined && own.status.type === 'interrupted', 'the loop was handed back');
    const named = await storage.refs.executionPlanRead(repo, loopHash, own.inputsHash);
    assert.ok(named !== null, 'and the list of its steps stays named');
    // The step in flight had started its split task, whose stage stays named too
    const [squared] = decodeLoopSteps(await storage.objects.read(repo, named)).started;
    assert.ok(squared !== undefined);
    const stage = await storage.refs.executionPlanRead(repo, squared.task, squared.inputs);
    assert.ok(stage !== null);
    const plan = decodeUnitPlan(await storage.objects.read(repo, stage));
    assert.ok(plan.stage.type === 'pieces' && plan.stage.value.length === 3);
    const pieces = plan.stage.value;
    const finished = async (): Promise<number> => (await Promise.all(pieces.map((piece) =>
      storage.refs.executionGetLatest(repo, squared.task, inputsHash(piece))))).filter((unit) => unit?.type === 'success').length;
    assert.equal(await finished(), 2);

    // A gc that keeps nothing by age: the loop is kept for what its workspace
    // is served from, and through its list, the units its step's task finished
    await repoGc(storage, repo, { keepRuns: 1, keepDays: 0 });
    assert.equal(await finished(), 2, 'the units a split step task finished are kept while it can be taken up');

    // The run that takes it up runs the unit handed back, and the next step's one
    let ran = 0;
    const counting = new LocalTaskRunner(repo, undefined, {
      body: (request, local) => {
        if (request.role === 'unit') ran++;
        return local();
      },
    });
    const taken = await orchestrator.wait(await orchestrator.start(storage, repo, 'main', { runner: counting }));
    assert.equal(taken.success, true);
    assert.equal(ran, 2, `the run that took it up ran ${ran} units`);
    // 1 + 4 + 9, then + 16
    assert.equal(await read('tasks/totals/output', decodeBeast2For(IntegerType)), 30n);
    assert.ok(equalFor(ArrayType(IntegerType))(await read('tasks/totals_output/output', decodeBeast2For(ArrayType(IntegerType))), [14n, 30n]));
  });
});

describe('the prune in steps', () => {
  /** A UUIDv7 minted at `ms`, the `n`th of that moment. */
  const idAt = (ms: number, n: number): string => {
    const time = ms.toString(16).padStart(12, '0');
    return `${time.slice(0, 8)}-${time.slice(8)}-7000-8000-${n.toString(16).padStart(12, '0')}`;
  };

  it('decides a listing of several parts a batch a step, each batch within a part, every identity once', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    const now = Date.now();
    const old = now - 30 * 24 * 60 * 60 * 1000;
    const task = 'a'.repeat(64);
    // Two parts of the listing and one identity more, each with an attempt
    // from long ago, which goes
    const count = 2 * IDENTITIES_PER_PART + 1;
    for (let i = 0; i < count; i++) {
      const executionId = idAt(old, i);
      await storage.refs.executionWrite('repo', task, i.toString(16).padStart(64, '0'), executionId, variant('failed', {
        executionId, inputHashes: [], startedAt: new Date(old), completedAt: new Date(old), exitCode: 1n, peakBytes: none, unit: false,
      }));
    }
    const held = new Map<string, Uint8Array>();
    const parts: PruneParts = {
      write: (name, data) => {
        held.set(name, data);
        return Promise.resolve();
      },
      read: (name) => Promise.resolve(held.get(name) ?? null),
    };

    // Each step past its time once it has done a unit: a batch of 300
    const width = 300;
    const decides: PruneAt[] = [];
    let last: PruneAt = PRUNE_START;
    let deleted = 0;
    for (let at: PruneAt | null = PRUNE_START, steps = 0; at !== null; steps++) {
      assert.ok(steps < 100, 'the prune ends');
      const step = await pruneStep(storage, 'repo', parts, at, { keepRuns: 1, keepDays: 7, dryRun: false, concurrency: width }, now, 0);
      deleted += step.deletedExecutions;
      at = step.at;
      if (at !== null) last = at;
      if (at?.type === 'decide') decides.push(at);
    }

    // A batch ends where its part does, and the next part's begins at its
    // first identity
    const decide = (chunk: bigint, offset: bigint, decided: bigint): PruneAt =>
      variant('decide', { kept: 0n, listed: 3n, chunk, offset, decided });
    const expected = [
      decide(0n, 0n, 0n), decide(0n, 300n, 1n), decide(0n, 600n, 2n), decide(0n, 900n, 3n),
      decide(1n, 0n, 4n), decide(1n, 300n, 5n), decide(1n, 600n, 6n), decide(1n, 900n, 7n),
      decide(2n, 0n, 8n), decide(3n, 0n, 9n),
    ];
    const Decides = ArrayType(PruneAtType);
    assert.ok(equalFor(Decides)(decides, expected), `the steps stopped at ${printFor(Decides)(decides)}`);
    // The roots are gathered in a unit of their own, after the last batch of
    // deletes
    const gathering: PruneAt = variant('delete', { kept: 0n, decided: 9n, part: 9n, offset: 0n, rooted: 0n });
    assert.ok(equalFor(PruneAtType)(last, gathering), `the step before the last stopped at ${printFor(PruneAtType)(last)}`);
    assert.equal(deleted, count, 'every identity decided once, and its attempt deleted');
    assert.deepEqual(await storage.refs.executionList('repo'), []);
  });
});
