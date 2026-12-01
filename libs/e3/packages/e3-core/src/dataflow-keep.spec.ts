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
import { DateTimeType, East, IntegerType, compareFor, decodeBeast2For, encodeBeast2For, none, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import type { DatasetRef } from '@elaraai/e3-types';
import { InMemoryStateStore } from './dataflow/state-store/InMemoryStateStore.js';
import { KEEP_OUTPUTS_MS, restoreCachedOutputs, type OutputsKept } from './dataflow.js';
import { LocalOrchestrator } from './execution/local-orchestrator.js';
import type { TaskExecuteOptions, TaskResult } from './execution/interfaces.js';
import { MockTaskRunner } from './execution/MockTaskRunner.js';
import { inputsHash } from './executions.js';
import { packageImport } from './package-files.js';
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
async function ranThenWiped(t: TestContext): Promise<{ storage: StorageBackend; repo: string; runner: StoreRunner; ran: Map<string, DatasetRef | null> }> {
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
  await e3.export(e3.package('levels', '1.0.0', a, first, second, e3.task('third', [second.output], add), e3.task('beside', [a], add)), zip);
  await packageImport(storage, repo, zip);
  await workspaceCreate(storage, repo, 'ws');
  await workspaceDeploy(storage, repo, 'ws', 'levels', '1.0.0');
  const runner = new StoreRunner(repo);
  const orchestrator = new LocalOrchestrator(new InMemoryStateStore());
  assert.equal((await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner }))).success, true);
  runner.executed.length = 0;
  const ran = await outputs(storage, repo);
  for (const name of TASKS) await storage.datasets.write(repo, 'ws', `tasks/${name}/output`, variant('unassigned', null));
  return { storage, repo, runner, ran };
}

async function outputs(storage: StorageBackend, repo: string): Promise<Map<string, DatasetRef | null>> {
  return new Map(await Promise.all(TASKS.map(async (name) => [name, await storage.datasets.read(repo, 'ws', `tasks/${name}/output`)] as const)));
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
    // Read as it starts and before the first level: the time runs out
    // before the second
    const kept = await restoreCachedOutputs(storage, repo, 'ws', undefined, clockRunningOutAfter(2));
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
    // read as the keep starts, then before each level
    const host = new AbortController();
    let reads = 0;
    const kept = await restoreCachedOutputs(storage, repo, 'ws', host.signal, () => {
      if (++reads === 2) host.abort();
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
    const kept = await restoreCachedOutputs(storage, repo, 'ws', undefined, clockRunningOutAfter(1));
    assert.deepEqual(kept, { tasks: [], left: TASKS.length, stopped: `its ${KEEP_OUTPUTS_MS / 1000} s ran out` });
  });
});
