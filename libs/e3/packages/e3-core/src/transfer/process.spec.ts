/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A deploy job run over several calls, as compute with a time limit runs a
 * long one: the job a call its caller stopped leaves behind, and the workspace
 * lock the caller holds from the first call to the last, and the keep of the
 * task outputs a call whose time is up does not make. And a gc job: the
 * status a poll reads, whatever gc did.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { DictType, East, IntegerType, StringType, StructType, encodeBeast2For, none, some, variant } from '@elaraai/east';
import e3, { type PackageDef } from '@elaraai/e3';
import { packageImport } from '../package-files.js';
import { workspaceCreate, workspaceGetState } from '../workspaces.js';
import { acquireRunningWork } from '../running-work.js';
import { packageRead } from '../packages.js';
import { workspaceGetDatasetHash } from '../trees.js';
import { inputsHash } from '../executions.js';
import { uuidv7 } from '../uuid.js';
import { createTestRepo, removeTestRepo, createTempDir, removeTempDir } from '../test-helpers.js';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import { LocalStorage } from '../storage/local/index.js';
import type { StorageBackend } from '../storage/index.js';
import type { TaskRunner } from '../execution/interfaces.js';
import { LocalTaskRunner } from '../execution/LocalTaskRunner.js';
import { InMemoryTransferBackend } from './InMemoryTransferBackend.js';
import { handleProcessDeploy, handleProcessGc } from './process.js';

const PlanType = StructType({ owner: StringType });

/** A package whose deploy owes an index build, so it calls the runner. */
function indexed(): PackageDef<Record<string, unknown>> {
  const plans = e3.record('plans', DictType(StringType, PlanType), {
    initial: new Map(),
    indexes: (index) => ({
      by_owner: index.key(East.function([StringType, PlanType], StringType, ($, _id, plan) => plan.owner)),
    }),
  });
  return e3.package('planning', '1.0.0', plans);
}

/** A package whose deploy runs nothing. */
function plain(): PackageDef<Record<string, unknown>> {
  return e3.package('notes', '1.0.0', e3.input('note', StringType, variant('value', 'hello')));
}

/** A package with a task over its input, whose output a deploy may keep. */
function echoing(): PackageDef<Record<string, unknown>> {
  const note = e3.input('note', StringType, variant('value', 'hello'));
  return e3.package('echoing', '1.0.0', note, e3.task('echo', [note], East.function([StringType], StringType, ($, x) => x)));
}

/** A package with a fed `source.load`, which adds `plus` to each quantity. */
function loading(version: string, plus: bigint): PackageDef<Record<string, unknown>> {
  const Row = StructType({ qty: IntegerType });
  const feed = e3.input('feed', DictType(StringType, Row), variant('value', new Map([['a', { qty: 5n }]])));
  const orders = e3.recordComposite('orders', Row, {
    sources: (source) => ({
      erp: source.load(StringType, feed, ($, rows, _current, emit) => {
        $.for(rows, ($, row, key) => { $(emit.set(key, { qty: row.qty.add(plus) })); });
      }),
      own: source.mutations(StringType),
    }),
    initial: { own: new Map() },
  });
  return e3.package('loading', version, feed, orders);
}

describe('a deploy job run over several calls', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  let deployStore: InMemoryTransferBackend['workspaceDeploy'];
  const ws = 'main';

  beforeEach(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    deployStore = new InMemoryTransferBackend({}).workspaceDeploy;
    await workspaceCreate(storage, repo, ws);
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  /** Imports `pkg`, and creates job `id`, which deploys it to the workspace. */
  async function job(id: string, pkg: PackageDef<Record<string, unknown>>, plan = false): Promise<void> {
    const zip = join(tempDir, `${pkg.name}-${pkg.version}.zip`);
    await e3.export(pkg, zip);
    await packageImport(storage, repo, zip);
    await jobOf(id, pkg, plan);
  }

  /** Creates job `id`, which deploys `pkg`, already imported, to the workspace. */
  async function jobOf(id: string, pkg: PackageDef<Record<string, unknown>>, plan = false): Promise<void> {
    await deployStore.create(id, {
      repo,
      workspace: ws,
      packageName: pkg.name,
      packageVersion: pkg.version,
      schema: variant('migrate', null),
      inputs: variant('reset', null),
      allowDropRecords: false,
      plan,
      status: variant('processing', variant('pending', null)),
      createdAt: new Date(),
    });
  }

  it('leaves the job processing, and rethrows, when a call its caller stopped throws', async () => {
    await job('stopped', indexed());
    const controller = new AbortController();
    // The caller stops the call while the deploy waits on the build, and the
    // runner, no longer waiting, throws.
    const runner = {
      execute: () => {
        controller.abort();
        return Promise.reject(new Error('the call stopped waiting for its units'));
      },
    } as unknown as TaskRunner;

    await assert.rejects(
      handleProcessDeploy({ storage, deployStore, runner, signal: controller.signal }, { id: 'stopped', repo }),
      /the call stopped waiting for its units/,
    );
    assert.equal((await deployStore.get('stopped'))!.status.type, 'processing', 'a call handed over is not a failure');
    assert.equal(await workspaceGetState(storage, repo, ws), null, 'nothing was written, so the next call deploys from the top');
  });

  it('records the job failed when the deploy throws and its signal has not aborted', async () => {
    await job('failed', indexed());
    const runner = { execute: () => Promise.reject(new Error('the build program failed')) } as unknown as TaskRunner;

    await assert.rejects(
      handleProcessDeploy({ storage, deployStore, runner, signal: new AbortController().signal }, { id: 'failed', repo }),
      /the build program failed/,
    );
    const { status } = (await deployStore.get('failed'))!;
    assert.equal(status.type, 'failed');
    if (status.type === 'failed') assert.match(status.value.message, /the build program failed/);
  });

  /** `echo`'s execution over the note the workspace holds, as a run records it. */
  async function echoRan(): Promise<string> {
    const note = (await workspaceGetDatasetHash(storage, repo, ws, [variant('field', 'inputs'), variant('field', 'note')])).hash!;
    const output = await storage.objects.write(repo, encodeBeast2For(StringType)('hello'));
    const taskHash = (await packageRead(storage, repo, 'echoing', '1.0.0')).tasks.get('echo')!;
    const executionId = uuidv7();
    await storage.refs.executionWrite(repo, taskHash, inputsHash([note]), executionId, variant('success', {
      executionId, inputHashes: [note], outputHash: output, startedAt: new Date(), completedAt: new Date(), peakBytes: none, plan: none, unit: false,
    }));
    return output;
  }

  it('keeps the task outputs the cache serves, and says nothing of them', async () => {
    await job('first', echoing());
    await handleProcessDeploy({ storage, deployStore }, { id: 'first', repo });
    const output = await echoRan();
    await jobOf('again', echoing());

    await handleProcessDeploy({ storage, deployStore, signal: new AbortController().signal }, { id: 'again', repo });
    const { status } = (await deployStore.get('again'))!;
    assert.ok(status.type === 'completed');
    assert.deepEqual(status.value.warnings, []);
    const kept = await storage.datasets.read(repo, ws, 'tasks/echo/output');
    assert.ok(kept?.type === 'value');
    assert.equal(kept.value.hash, output, 'the output the execution made');
  });

  it('completes a job whose signal aborted before its keep, keeping no output, and warns of it', async () => {
    await job('first', echoing());
    await handleProcessDeploy({ storage, deployStore }, { id: 'first', repo });
    await echoRan();
    await jobOf('stopped', echoing());
    const controller = new AbortController();
    controller.abort();

    // The call's time is up: the deploy happens, and keeps nothing
    await handleProcessDeploy({ storage, deployStore, signal: controller.signal }, { id: 'stopped', repo });
    const { status } = (await deployStore.get('stopped'))!;
    assert.ok(status.type === 'completed', 'the job completes inside the call');
    assert.deepEqual(status.value.warnings, ['kept 0 task outputs and no more (its host stopped it); 1 task left for the next run']);
    assert.equal((await storage.datasets.read(repo, ws, 'tasks/echo/output'))?.type, 'unassigned');
  });

  it('warns, in its plan and as it deploys, of a load whose code it changes, with when the source takes it', async () => {
    const warned = async (id: string) => {
      await handleProcessDeploy({ storage, deployStore }, { id, repo });
      const { status } = (await deployStore.get(id))!;
      assert.ok(status.type === 'completed');
      return status.value.warnings;
    };
    await job('first', loading('1.0.0', 0n));
    assert.deepEqual(await warned('first'), []);
    const says = ['change load records/orders.erp: its new code takes effect with its next delivery, and the rows it holds stay as they are'];
    await job('planned', loading('2.0.0', 1n), true);
    assert.deepEqual(await warned('planned'), says);
    await jobOf('changed', loading('2.0.0', 1n));
    assert.deepEqual(await warned('changed'), says);
    await jobOf('again', loading('2.0.0', 1n));
    assert.deepEqual(await warned('again'), []);
  });

  it('deploys under the workspace lock its caller holds, and leaves it held', async () => {
    await job('locked', plain());
    const tasksLock = await acquireRunningWork(storage, repo);
    let lock = null;
    try {
      lock = await storage.locks.acquire(repo, ws, variant('deployment', null));
      assert.ok(lock);
      // The caller holds L1 (TASKS_LOCK shared) then L2 (workspace exclusive):
      // a deploy that took a lock of its own would be refused it.
      await handleProcessDeploy({ storage, deployStore, tasksLock, lock }, { id: 'locked', repo });
      assert.equal((await deployStore.get('locked'))!.status.type, 'completed');
      assert.equal((await workspaceGetState(storage, repo, ws))?.packageName, 'notes');
      assert.equal(await storage.locks.acquire(repo, ws, variant('deployment', null)), null,
        'the caller still holds the workspace');
    } finally {
      try {
        if (lock !== null) await lock.release();
      } finally {
        await tasksLock.release();
      }
    }
  });
});

describe('a gc job', () => {
  let storage: InMemoryStorage;
  let gcStore: InMemoryTransferBackend['repoGc'];

  beforeEach(async () => {
    storage = new InMemoryStorage();
    await storage.repos.create('repo');
    gcStore = new InMemoryTransferBackend({}).repoGc;
  });

  it('records what gc did, having swept as it was asked', async () => {
    const orphan = await storage.objects.write('repo', new Uint8Array([1, 2, 3]));
    await gcStore.create('swept', {
      repo: 'repo',
      request: { dryRun: false, minAge: some(0n), keepRuns: none, keepDays: none },
      status: { status: variant('running', null), stats: none, error: none },
      createdAt: new Date(),
    });

    await handleProcessGc({ storage, gcStore }, { id: 'swept', repo: 'repo' });

    const { status } = (await gcStore.get('swept'))!;
    assert.equal(status.status.type, 'succeeded');
    assert.equal(status.stats.type === 'some' ? status.stats.value.deletedObjects : null, 1n);
    assert.equal(await storage.objects.exists('repo', orphan), false);
  });

  it('records the job failed, with why, and rethrows', async () => {
    await gcStore.create('refused', {
      repo: 'repo',
      request: { dryRun: true, minAge: none, keepRuns: some(-1n), keepDays: none },
      status: { status: variant('running', null), stats: none, error: none },
      createdAt: new Date(),
    });

    await assert.rejects(handleProcessGc({ storage, gcStore }, { id: 'refused', repo: 'repo' }), RangeError);

    const { status } = (await gcStore.get('refused'))!;
    assert.equal(status.status.type, 'failed');
    assert.equal(status.error.type === 'some' ? status.error.value : null, 'gc: keepRuns must be a whole number of zero or more, got -1');
  });

  describe('an attempt recorded running that cannot finish', () => {
    // Recorded long ago by a runner that never had a pid, with no owner: the
    // local runner says it cannot finish
    const [task, inputs] = ['a'.repeat(64), 'b'.repeat(64)];
    const old = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const time = old.toString(16).padStart(12, '0');
    const executionId = `${time.slice(0, 8)}-${time.slice(8)}-7000-8000-000000000001`;
    const request = { dryRun: false, minAge: some(0n), keepRuns: none, keepDays: none };
    const running = { status: variant('running', null), stats: none, error: none };

    beforeEach(async () => {
      await storage.refs.executionWrite('repo', task, inputs, executionId, variant('running', {
        executionId, inputHashes: [], startedAt: new Date(old), pid: -1n, pidStartTime: -1n, bootId: 'boot-id', unit: false,
      }));
    });

    /** What a job deleted of the history, once it has ended. */
    async function deleted(store: InMemoryTransferBackend['repoGc'], id: string): Promise<bigint | null> {
      const { status } = (await store.get(id))!;
      return status.stats.type === 'some' ? status.stats.value.deletedExecutions : null;
    }

    it('is kept by a job given no runner, and recorded interrupted and pruned on the judgement of the runner it is given', async () => {
      await gcStore.create('unjudged', { repo: 'repo', request, status: running, createdAt: new Date() });
      await handleProcessGc({ storage, gcStore }, { id: 'unjudged', repo: 'repo' });
      assert.equal(await deleted(gcStore, 'unjudged'), 0n);
      assert.deepEqual(await storage.refs.executionListIds('repo', task, inputs), [executionId]);

      await gcStore.create('judged', { repo: 'repo', request, status: running, createdAt: new Date() });
      await handleProcessGc({ storage, gcStore, runner: new LocalTaskRunner('repo') }, { id: 'judged', repo: 'repo' });
      assert.equal(await deleted(gcStore, 'judged'), 1n);
      assert.deepEqual(await storage.refs.executionListIds('repo', task, inputs), []);
    });

    it('is pruned by a job its backend runs, on the runner the backend gives the repository', async () => {
      const transfer = new InMemoryTransferBackend({ storage, getRepoPath: (repo) => repo, getRunner: (repoPath) => new LocalTaskRunner(repoPath) });
      await transfer.repoGc.create('ran', { repo: 'repo', request, status: running, createdAt: new Date() });
      await transfer.repoGc.execute('ran', 'repo');
      // The backend runs the job in the background, as a poll finds it
      while ((await transfer.repoGc.get('ran'))!.status.status.type === 'running') await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(await deleted(transfer.repoGc, 'ran'), 1n);
      assert.deepEqual(await storage.refs.executionListIds('repo', task, inputs), []);
    });
  });
});
