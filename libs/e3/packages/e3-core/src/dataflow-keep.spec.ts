/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The time a deploy's keep of its task outputs takes is bounded
 * (`KEEP_OUTPUTS_MS`): once it has passed, the keep decides no more levels of
 * the graph and writes what it decided. Its clock is given, so a case stops it
 * between any two levels; the levels decided are closed under their
 * dependencies, so what it writes is what a run would write, and a run after
 * it sets the rest. So does the deploy's own signal, which a host whose job
 * has a time limit aborts.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DateTimeType, East, IntegerType, StringType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, none, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import type { DatasetRef } from '@elaraai/e3-types';
import { InMemoryStateStore } from './dataflow/state-store/InMemoryStateStore.js';
import { KEEP_OUTPUTS_MS, dataflowPredict, restoreCachedOutputs, type OutputsKept } from './dataflow.js';
import { LocalOrchestrator } from './execution/local-orchestrator.js';
import type { TaskExecuteOptions, TaskResult } from './execution/interfaces.js';
import { MockTaskRunner } from './execution/MockTaskRunner.js';
import { inputsHash } from './executions.js';
import { packageImport } from './package-files.js';
import { packageRead } from './packages.js';
import { workspaceGetDatasetHash } from './trees.js';
import type { StorageBackend } from './storage/interfaces.js';
import { InMemoryStorage } from './storage/in-memory/InMemoryStorage.js';
import { createTempDir, removeTempDir } from './test-helpers.js';
import { uuidv7 } from './uuid.js';
import { workspaceCreate, workspaceGetState } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';

const encodeInteger = encodeBeast2For(IntegerType);
const decodeInteger = decodeBeast2For(IntegerType);

/** A runner over the store: each task outputs one more than the sum of its
 *  inputs, its execution recorded a success; it notes each task it ran. */
class StoreRunner extends MockTaskRunner {
  readonly executed: string[] = [];
  constructor(private readonly repo: string) {
    super();
  }
  override async execute(storage: StorageBackend, taskHash: string, inputHashes: string[], options?: TaskExecuteOptions): Promise<TaskResult> {
    this.executed.push(options?.taskName ?? taskHash);
    let sum = 1n;
    for (const hash of inputHashes) sum += decodeInteger(await storage.objects.read(this.repo, hash));
    const outputHash = await storage.objects.write(this.repo, encodeInteger(sum));
    const executionId = uuidv7();
    const at = new Date();
    await storage.refs.executionWrite(this.repo, taskHash, inputsHash(inputHashes), executionId, variant('success', {
      executionId, inputHashes, outputHash, startedAt: at, completedAt: at, peakBytes: none, plan: none, unit: false,
    }));
    return { state: 'success', cached: false, outputHash, executionId };
  }
}

const TASKS = ['beside', 'first', 'second', 'third'];

/** `a -> first -> second -> third`, and `beside` over `a`: three levels,
 *  deployed to `ws` and run there, every output then left unassigned, as a
 *  deploy's wipe leaves them. */
async function ranThenWiped(t: TestContext, chain?: readonly string[]): Promise<{ storage: StorageBackend; repo: string; runner: StoreRunner; ran: Map<string, DatasetRef | null> }> {
  const dir = createTempDir();
  t.after(() => removeTempDir(dir));
  const storage = new InMemoryStorage();
  await storage.repos.create('r');
  const repo = 'r';
  const add = East.function([IntegerType], IntegerType, ($, x) => x.add(1n));
  const a = e3.input('a', IntegerType, variant('value', 1n));
  const first = e3.task('first', [a], add);
  const second = e3.task('second', [first.output], add);
  const zip = join(dir, 'levels.zip');
  // Given a chain's names, the chain over `a` in place of the three levels
  const members = chain === undefined
    ? [first, second, e3.task('third', [second.output], add), e3.task('beside', [a], add)]
    : chain.reduce<ReturnType<typeof e3.task>[]>((tasks, name) => [...tasks, e3.task(name, [tasks.at(-1)?.output ?? a], add)], []);
  await e3.export(e3.package('levels', '1.0.0', a, ...members), zip);
  await packageImport(storage, repo, zip);
  await workspaceCreate(storage, repo, 'ws');
  await workspaceDeploy(storage, repo, 'ws', 'levels', '1.0.0');
  const runner = new StoreRunner(repo);
  const orchestrator = new LocalOrchestrator(new InMemoryStateStore());
  assert.equal((await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner }))).success, true);
  runner.executed.length = 0;
  const ran = await outputs(storage, repo, chain);
  for (const name of chain ?? TASKS) await storage.datasets.write(repo, 'ws', `tasks/${name}/output`, variant('unassigned', null));
  return { storage, repo, runner, ran };
}

async function outputs(storage: StorageBackend, repo: string, names: readonly string[] = TASKS): Promise<Map<string, DatasetRef | null>> {
  return new Map(await Promise.all(names.map(async (name) => [name, await storage.datasets.read(repo, 'ws', `tasks/${name}/output`)] as const)));
}

/** A clock that reads 0 until it has been read `reads` times, then the
 *  keep's whole time. */
function clockRunningOutAfter(reads: number): () => number {
  let read = 0;
  return () => (read++ < reads ? 0 : KEEP_OUTPUTS_MS);
}

describe('the time a deploy\'s keep of its task outputs takes', () => {
  it('keeps every output while its time lasts', async (t) => {
    const { storage, repo, ran } = await ranThenWiped(t);
    const kept = await restoreCachedOutputs(storage, repo, 'ws', undefined, () => 0);
    assert.deepEqual(kept, { tasks: ['beside', 'first', 'second', 'third'], left: 0, stopped: null });
    assert.deepEqual(await outputs(storage, repo), ran);
  });

  it('decides no more levels once its time has passed, writes the levels it decided, and leaves the rest to a run', async (t) => {
    const { storage, repo, runner, ran } = await ranThenWiped(t);
    // Read as it starts, once the graph is read and before the first level:
    // the time runs out before the second
    const kept = await restoreCachedOutputs(storage, repo, 'ws', undefined, clockRunningOutAfter(3));
    assert.deepEqual(kept, { tasks: ['beside', 'first'], left: 2, stopped: `its ${KEEP_OUTPUTS_MS / 1000} s ran out` });
    const after = await outputs(storage, repo);
    for (const name of ['beside', 'first']) assert.deepEqual(after.get(name), ran.get(name), `${name} as the run left it`);
    for (const name of ['second', 'third']) assert.equal(after.get(name)?.type, 'unassigned', `${name} left for the next run`);

    const orchestrator = new LocalOrchestrator(new InMemoryStateStore());
    const next = await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner }));
    assert.equal(next.success, true);
    assert.deepEqual(runner.executed.sort(), ['second', 'third'], 'the run sets what the keep left, and only that');
    assert.deepEqual(await outputs(storage, repo), ran);
  });

  it('decides no more levels once its host\'s signal has aborted, and writes the levels it decided', async (t) => {
    const { storage, repo, ran } = await ranThenWiped(t);
    // The host's time runs out as the first level is decided: the clock is
    // read as the keep starts, once the graph is read, then before each level
    const host = new AbortController();
    let reads = 0;
    const kept = await restoreCachedOutputs(storage, repo, 'ws', host.signal, () => {
      if (++reads === 3) host.abort();
      return 0;
    });
    assert.deepEqual(kept, { tasks: ['beside', 'first'], left: 2, stopped: 'its host stopped it' });
    const after = await outputs(storage, repo);
    for (const name of ['beside', 'first']) assert.deepEqual(after.get(name), ran.get(name), `${name} as the run left it`);
    for (const name of ['second', 'third']) assert.equal(after.get(name)?.type, 'unassigned', `${name} left for the next run`);
  });

  it('a deploy whose signal has aborted keeps no outputs, and succeeds', async (t) => {
    const { storage, repo } = await ranThenWiped(t);
    const host = new AbortController();
    host.abort();
    const before = (await workspaceGetState(storage, repo, 'ws'))!.deployedAt;
    let kept: OutputsKept | null = null;
    await workspaceDeploy(storage, repo, 'ws', 'levels', '1.0.0', { keepSignal: host.signal, onOutputsKept: (outcome) => { kept = outcome; } });
    assert.deepEqual(kept, { tasks: [], left: TASKS.length, stopped: 'its host stopped it' });
    assert.ok(compareFor(DateTimeType)((await workspaceGetState(storage, repo, 'ws'))!.deployedAt, before) > 0, 'the deploy happened');
    for (const [name, ref] of await outputs(storage, repo)) assert.equal(ref?.type, 'unassigned', `${name} left for the next run`);
  });

  it('keeps nothing when its time has passed before the first level', async (t) => {
    const { storage, repo } = await ranThenWiped(t);
    const kept = await restoreCachedOutputs(storage, repo, 'ws', undefined, clockRunningOutAfter(2));
    assert.deepEqual(kept, { tasks: [], left: TASKS.length, stopped: `its ${KEEP_OUTPUTS_MS / 1000} s ran out` });
  });

  it('reads nothing at all when its host\'s signal has aborted before it begins', async (t) => {
    const { storage, repo } = await ranThenWiped(t);
    let calls = 0;
    for (const store of [storage.refs, storage.datasets, storage.objects] as unknown as Array<Record<string, unknown>>) {
      for (const key of new Set([...Object.getOwnPropertyNames(Object.getPrototypeOf(store)), ...Object.keys(store)])) {
        const method = store[key];
        if (key === 'constructor' || typeof method !== 'function') continue;
        store[key] = (...args: unknown[]) => { calls++; return (method as (...a: unknown[]) => unknown).apply(store, args); };
      }
    }
    const host = new AbortController();
    host.abort();
    const kept = await restoreCachedOutputs(storage, repo, 'ws', host.signal);
    assert.deepEqual(kept, { tasks: [], left: 0, stopped: 'its host stopped it' });
    assert.equal(calls, 0, 'not even the graph read');
  });

  it('reads nothing more once its time has passed during the graph read', async (t) => {
    const { storage, repo } = await ranThenWiped(t);
    const reads = { refs: 0, attempts: 0 };
    const readMany = storage.datasets.readMany.bind(storage.datasets);
    const latest = storage.refs.executionGetLatestMany.bind(storage.refs);
    storage.datasets.readMany = (...args) => { reads.refs++; return readMany(...args); };
    storage.refs.executionGetLatestMany = (...args) => { reads.attempts++; return latest(...args); };
    // Read as it starts; the time has passed by the time the graph is in
    const kept = await restoreCachedOutputs(storage, repo, 'ws', undefined, clockRunningOutAfter(1));
    assert.deepEqual(kept, { tasks: [], left: TASKS.length, stopped: `its ${KEEP_OUTPUTS_MS / 1000} s ran out` });
    assert.deepEqual(reads, { refs: 0, attempts: 0 }, 'no ref and no attempt read after the graph');
    for (const [name, ref] of await outputs(storage, repo)) assert.equal(ref?.type, 'unassigned', `${name} left for the next run`);
  });

  it('writes in the levels\' order, a batch at a time, and stops between batches: what it wrote is a prefix a run would write', async (t) => {
    const chain = Array.from({ length: 20 }, (_, i) => `c${String(i).padStart(2, '0')}`);
    const { storage, repo, runner, ran } = await ranThenWiped(t, chain);
    // Read as it starts, once the graph is read and before each of the
    // twenty levels: the time runs out after the first batch of sixteen
    // writes, before the second
    const kept = await restoreCachedOutputs(storage, repo, 'ws', undefined, clockRunningOutAfter(22));
    assert.deepEqual(kept, { tasks: chain.slice(0, 16), left: 4, stopped: `its ${KEEP_OUTPUTS_MS / 1000} s ran out` });
    const after = await outputs(storage, repo, chain);
    for (const name of chain.slice(0, 16)) assert.deepEqual(after.get(name), ran.get(name), `${name} as the run left it`);
    for (const name of chain.slice(16)) assert.equal(after.get(name)?.type, 'unassigned', `${name} left for the next run`);

    const orchestrator = new LocalOrchestrator(new InMemoryStateStore());
    assert.equal((await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner }))).success, true);
    assert.deepEqual(runner.executed, chain.slice(16), 'the run sets what the keep left, and only that');
    assert.deepEqual(await outputs(storage, repo, chain), ran);
  });
});

describe('the third of its time a keep leaves for its writes', () => {
  it('stops deciding at two thirds of its time, and writes every output it decided in the third left', async (t) => {
    const chain = Array.from({ length: 40 }, (_, i) => `c${String(i).padStart(2, '0')}`);
    const { storage, repo, ran } = await ranThenWiped(t, chain);
    // 0 as it starts, once the graph is read and before each of the first
    // twenty levels; then 25 s, past its deciding but inside its 30 s
    let read = 0;
    const kept = await restoreCachedOutputs(storage, repo, 'ws', undefined, () => (read++ < 22 ? 0 : 25_000));
    assert.deepEqual(kept, { tasks: chain.slice(0, 20), left: 20, stopped: `its ${KEEP_OUTPUTS_MS / 1000} s ran out` });
    const after = await outputs(storage, repo, chain);
    for (const name of chain.slice(0, 20)) assert.deepEqual(after.get(name), ran.get(name), `${name} as the run left it`);
  });
});

describe('a prediction over an output ref that holds a value', () => {
  /** `first`'s identity over the workspace's `a`. */
  const firstOver = async (storage: StorageBackend, repo: string): Promise<{ taskHash: string; inputs: string[] }> => {
    const taskHash = (await packageRead(storage, repo, 'levels', '1.0.0')).tasks.get('first')!;
    return { taskHash, inputs: [(await workspaceGetDatasetHash(storage, repo, 'ws', [variant('field', 'inputs'), variant('field', 'a')])).hash!] };
  };
  /** Records an attempt at `first` that failed, after its success. */
  const failedSince = async (storage: StorageBackend, repo: string): Promise<void> => {
    const { taskHash, inputs } = await firstOver(storage, repo);
    const failed = uuidv7();
    await storage.refs.executionWrite(repo, taskHash, inputsHash(inputs), failed, variant('failed', {
      executionId: failed, inputHashes: inputs, startedAt: new Date(), completedAt: new Date(), exitCode: 1n, peakBytes: none, unit: false,
    }));
  };

  it('answers a task whose latest attempt failed when its output ref holds its latest success\'s output, as the run\'s own check does', async (t) => {
    const { storage, repo, ran } = await ranThenWiped(t);
    for (const [name, ref] of ran) await storage.datasets.write(repo, 'ws', `tasks/${name}/output`, ref!);
    await failedSince(storage, repo);
    const prediction = await dataflowPredict(storage, repo, 'ws');
    assert.ok(prediction.answered.has('first'), 'the output ref holds the latest success\'s output');
    const output = ran.get('first');
    assert.ok(output?.type === 'value');
    assert.ok(equalFor(StringType)(prediction.answered.get('first')!.outputHash, output.value.hash));
  });

  it('leaves it unanswered when its output ref holds another value', async (t) => {
    const { storage, repo, ran } = await ranThenWiped(t);
    for (const [name, ref] of ran) await storage.datasets.write(repo, 'ws', `tasks/${name}/output`, ref!);
    const other = await storage.objects.write(repo, encodeInteger(99n));
    await storage.datasets.write(repo, 'ws', 'tasks/first/output', variant('value', { hash: other, versions: new Map() }));
    await failedSince(storage, repo);
    assert.deepEqual((await dataflowPredict(storage, repo, 'ws')).unanswered.includes('first'), true);
  });

  it('restoreCachedOutputs refuses to restore a diamond join whose upstream outputs disagree on root version vector', async (t) => {
    const dir = createTempDir();
    t.after(() => removeTempDir(dir));
    const storage = new InMemoryStorage();
    await storage.repos.create('r');
    const repo = 'r';
    const x = e3.input('x', IntegerType, variant('value', 1n));
    const left = e3.task('left', [x], East.function([IntegerType], IntegerType, ($, v) => v.add(1n)));
    const right = e3.task('right', [x], East.function([IntegerType], IntegerType, ($, v) => v.add(2n)));
    const joinTask = e3.task('join', [left.output, right.output], East.function([IntegerType, IntegerType], IntegerType, ($, a, b) => a.add(b)));
    const zip = join(dir, 'diamond.zip');
    await e3.export(e3.package('diamond', '1.0.0', x, left, right, joinTask), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'ws');
    await workspaceDeploy(storage, repo, 'ws', 'diamond', '1.0.0');

    const runner = new StoreRunner(repo);
    const orchestrator = new LocalOrchestrator(new InMemoryStateStore());
    assert.equal((await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner }))).success, true);

    // Leave left holding a non-matching hash with a failed latest attempt so left
    // cannot be restored from cache; join must NOT be restored while left is missing.
    const otherHash = await storage.objects.write(repo, encodeInteger(99n));
    await storage.datasets.write(repo, 'ws', 'tasks/left/output', variant('value', { hash: otherHash, versions: new Map([['.inputs.x', otherHash]]) }));
    await storage.datasets.write(repo, 'ws', 'tasks/right/output', variant('unassigned', null));
    await storage.datasets.write(repo, 'ws', 'tasks/join/output', variant('unassigned', null));

    const pkgTasks = (await packageRead(storage, repo, 'diamond', '1.0.0')).tasks;
    const xRef = await storage.datasets.read(repo, 'ws', 'inputs/x');
    assert.ok(xRef?.type === 'value');
    const failId = uuidv7();
    await storage.refs.executionWrite(repo, pkgTasks.get('left')!, inputsHash([xRef.value.hash]), failId, variant('failed', {
      executionId: failId, inputHashes: [xRef.value.hash], startedAt: new Date(), completedAt: new Date(), exitCode: 1n, peakBytes: none, unit: false,
    }));

    const kept = await restoreCachedOutputs(storage, repo, 'ws', undefined, () => 0);
    assert.deepEqual(kept.tasks, ['right'], `only right should restore when left is unanswered: ${JSON.stringify(kept)}`);
    const joinRef = await storage.datasets.read(repo, 'ws', 'tasks/join/output');
    assert.equal(joinRef?.type, 'unassigned');
  });
});
