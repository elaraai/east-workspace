/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Concurrency regression tests for LocalRefStore execution status.
 *
 * A single execution rewrites executions/<task>/<inputs>/<id>/status.beast2
 * several times over its lifetime (running → success/failed). The dataflow
 * orchestrator does this while a workspace-status poll concurrently reads the
 * same file via executionGet. A non-atomic overwrite truncates the file to 0
 * bytes mid-write, which the reader decodes as "Data too short for Beast2
 * format: 0 bytes" → ExecutionCorruptError → API "internal" — the macOS CI
 * flake in the "dataflowExecuteLaunch triggers execution (non-blocking)" suite.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { NullType, StringType, decodeBeast2For, encodeBeast2For, variant, some, none } from '@elaraai/east';
import { ExecutionOwnerType, LockStateType, type ExecutionOwner, type ExecutionStatus, type DataflowRun } from '@elaraai/e3-types';
import { acquireWorkspaceLock, inWriteTurn } from './LocalLockService.js';
import { LocalRefStore } from './LocalRefStore.js';
import { runsPath } from './localHelpers.js';
import { InvalidNameError } from '../../errors.js';
import { createTestRepo, removeTestRepo } from '../../test-helpers.js';

/** A process that adds one to the number a workspace's record holds, so many
 *  times, reading it again wherever another has written it since. */
const RECORD_WRITER = `
const { LocalRefStore } = await import(process.env.STORE_URL);
const store = new LocalRefStore();
for (let left = Number(process.env.WRITES); left > 0;) {
  const held = await store.workspaceRead(process.env.REPO, 'main');
  try {
    await store.workspaceWrite(process.env.REPO, 'main', new Uint8Array([held[0] + 1]), held);
    left--;
  } catch (err) {
    if (err.name !== 'WorkspaceConflictError') throw err;
  }
}
`;

describe('LocalRefStore execution status (concurrent read/write)', () => {
  let repo: string;
  beforeEach(() => { repo = createTestRepo(); });
  afterEach(() => { removeTestRepo(repo); });

  const taskHash = 'a'.repeat(64);
  const inputsHash = 'b'.repeat(64);
  const executionId = '0190a0b0-0000-7000-8000-000000000000';

  // Thousands of input hashes so the encoded status spans many write() chunks:
  // this is what turns a non-atomic overwrite into an observable truncation
  // window. A bare fs.writeFile makes the read-side throw reliably here.
  const bigInputs = Array.from({ length: 3000 }, (_, i) => i.toString(16).padStart(64, '0'));

  // variant() is constructed inline (not via a shared helper) so the East
  // diagnostics don't read these as authoring-time macros.
  const running: ExecutionStatus = variant('running', {
    executionId,
    inputHashes: bigInputs,
    startedAt: new Date(0),
    pid: 1234n,
    pidStartTime: 5678n,
    bootId: 'boot-id',
    unit: false,
  });
  const success: ExecutionStatus = variant('success', {
    executionId,
    inputHashes: bigInputs,
    outputHash: 'c'.repeat(64),
    startedAt: new Date(0),
    completedAt: new Date(1000),
    peakBytes: some(64n * 1024n ** 2n),
    plan: none,
    unit: false,
  });

  it('executionGet never tears while executionWrite overwrites status in place', async () => {
    const store = new LocalRefStore();
    await store.executionWrite(repo, taskHash, inputsHash, executionId, running); // seed

    let stop = false;
    const reader = (async () => {
      const errors: string[] = [];
      while (!stop) {
        // Read again at once: a read and a rename over the file take turns
        // (readReplacedFile), so even this reader never holds the file open
        // across the writer's rename, which Windows refuses (EPERM).
        try {
          const s = await store.executionGet(repo, taskHash, inputsHash, executionId);
          assert.ok(s !== null, 'the seeded status is always present');
        } catch (err) {
          errors.push((err as Error).message);
        }
      }
      return errors;
    })();

    try {
      for (let i = 0; i < 250; i++) {
        await store.executionWrite(repo, taskHash, inputsHash, executionId, i % 2 === 0 ? success : running);
      }
    } finally {
      stop = true; // always release the reader, even if a write throws, or it spins forever
    }

    const errors = await reader;
    assert.deepStrictEqual(errors, [], `executionGet must never observe a torn write; saw: ${errors.slice(0, 3).join(' | ')}`);
  });
});

describe('LocalRefStore dataflow run (concurrent read/write)', () => {
  let repo: string;
  beforeEach(() => { repo = createTestRepo(); });
  afterEach(() => { removeTestRepo(repo); });

  const workspace = 'main';
  const runId = '0190a0b0-1111-7000-8000-000000000000';

  // A large inputVersions map so the encoded run spans many write() chunks — the
  // same widening that makes a non-atomic overwrite tear a concurrent read.
  // dataflowRunGet decodes Beast2 with no corruption wrapper, so a torn read
  // would surface a raw "Data too short for Beast2 format" error here.
  const bigVersions = new Map<string, string>(
    Array.from({ length: 3000 }, (_, i) => [`inputs/p${i}`, i.toString(16).padStart(64, '0')] as const)
  );
  const summary = { total: 0n, completed: 0n, cached: 0n, failed: 0n, skipped: 0n, reexecuted: 0n };

  const runningRun: DataflowRun = {
    runId,
    workspaceName: workspace,
    packageRef: 'pkg@1.0.0',
    startedAt: new Date(0),
    completedAt: none,
    status: variant('running', {}),
    inputVersions: bigVersions,
    outputVersions: none,
    taskExecutions: new Map(),
    summary,
  };
  const completedRun: DataflowRun = {
    ...runningRun,
    completedAt: some(new Date(1000)),
    status: variant('completed', {}),
    outputVersions: some(bigVersions),
  };

  it('dataflowRunGet never tears while dataflowRunWrite overwrites the run in place', async () => {
    const store = new LocalRefStore();
    await store.dataflowRunWrite(repo, workspace, runningRun); // seed

    let stop = false;
    const reader = (async () => {
      const errors: string[] = [];
      while (!stop) {
        // Read again at once, in turns with the writer's rename, as above.
        try {
          const run = await store.dataflowRunGet(repo, workspace, runId);
          assert.ok(run !== null, 'the seeded run is always present');
        } catch (err) {
          errors.push((err as Error).message);
        }
      }
      return errors;
    })();

    try {
      for (let i = 0; i < 250; i++) {
        await store.dataflowRunWrite(repo, workspace, i % 2 === 0 ? completedRun : runningRun);
      }
    } finally {
      stop = true; // always release the reader, even if a write throws, or it spins forever
    }

    const errors = await reader;
    assert.deepStrictEqual(errors, [], `dataflowRunGet must never observe a torn write; saw: ${errors.slice(0, 3).join(' | ')}`);
  });
});

describe('LocalRefStore execution sidecars (#770)', () => {
  let repo: string;
  beforeEach(() => { repo = createTestRepo(); });
  afterEach(() => { removeTestRepo(repo); });

  const taskHash = 'a'.repeat(64);
  const inputsHash = 'b'.repeat(64);
  const executionId = '0190a0b0-2222-7000-8000-000000000000';

  it('round-trips the owner as a beast2 record beside the execution status', async () => {
    const store = new LocalRefStore();
    assert.strictEqual(await store.executionOwnerRead(repo, taskHash, inputsHash, executionId), null);

    const owner: ExecutionOwner = { pid: 4242n, pidStartTime: 987654n, bootId: 'boot-1' };
    await store.executionOwnerWrite(repo, taskHash, inputsHash, executionId, owner);
    assert.deepStrictEqual(await store.executionOwnerRead(repo, taskHash, inputsHash, executionId), owner);
    const data = await fs.readFile(join(repo, 'executions', taskHash, inputsHash, executionId, 'owner.beast2'));
    assert.deepStrictEqual(decodeBeast2For(ExecutionOwnerType)(data), owner);
  });

  it('treats an owner record that does not decode as unrecorded', async () => {
    const store = new LocalRefStore();
    const dir = join(repo, 'executions', taskHash, inputsHash, executionId);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(join(dir, 'owner.beast2'), encodeBeast2For(StringType)('4242'));
    assert.strictEqual(await store.executionOwnerRead(repo, taskHash, inputsHash, executionId), null);
    await fs.writeFile(join(dir, 'owner.beast2'), 'not beast2');
    assert.strictEqual(await store.executionOwnerRead(repo, taskHash, inputsHash, executionId), null);
  });

  it('points the inputs directory at a plan object without disturbing the execution listings', async () => {
    const store = new LocalRefStore();
    assert.strictEqual(await store.executionPlanRead(repo, taskHash, inputsHash), null);

    const running: ExecutionStatus = variant('running', {
      executionId,
      inputHashes: [],
      startedAt: new Date(0),
      pid: 1234n,
      pidStartTime: 5678n,
      bootId: 'boot-id',
      unit: false,
    });
    await store.executionWrite(repo, taskHash, inputsHash, executionId, running);
    await store.executionOwnerWrite(repo, taskHash, inputsHash, executionId, { pid: 1n, pidStartTime: 2n, bootId: 'boot-id' });
    await store.executionPlanWrite(repo, taskHash, inputsHash, 'c'.repeat(64));

    assert.strictEqual(await store.executionPlanRead(repo, taskHash, inputsHash), 'c'.repeat(64));
    const plan = join(repo, 'executions', taskHash, inputsHash, 'plan.beast2');
    assert.strictEqual(decodeBeast2For(StringType)(await fs.readFile(plan)), 'c'.repeat(64));
    // Neither sidecar reads as an execution.
    assert.deepStrictEqual(await store.executionListIds(repo, taskHash, inputsHash), [executionId]);
    assert.deepStrictEqual(await store.executionListForTask(repo, taskHash), [inputsHash]);
    assert.strictEqual((await store.executionGetLatest(repo, taskHash, inputsHash))?.type, 'running');

    // A later plan replaces the pointer, and a clear removes it.
    await store.executionPlanWrite(repo, taskHash, inputsHash, 'd'.repeat(64));
    assert.strictEqual(await store.executionPlanRead(repo, taskHash, inputsHash), 'd'.repeat(64));
    await store.executionPlanWrite(repo, taskHash, inputsHash, null);
    assert.strictEqual(await store.executionPlanRead(repo, taskHash, inputsHash), null);
    await assert.rejects(fs.access(plan), { code: 'ENOENT' });
  });

  it('deletes an attempt\'s status and owner, and each directory the deletion leaves empty', async () => {
    const store = new LocalRefStore();
    const later = '0190a0b0-2223-7000-8000-000000000000';
    const running: ExecutionStatus = variant('running', {
      executionId,
      inputHashes: [],
      startedAt: new Date(0),
      pid: 1234n,
      pidStartTime: 5678n,
      bootId: 'boot-id',
      unit: false,
    });
    for (const attempt of [executionId, later]) {
      await store.executionWrite(repo, taskHash, inputsHash, attempt, running);
      await store.executionOwnerWrite(repo, taskHash, inputsHash, attempt, { pid: 1n, pidStartTime: 2n, bootId: 'boot-id' });
    }
    await store.executionPlanWrite(repo, taskHash, inputsHash, 'c'.repeat(64));

    await store.executionDelete(repo, taskHash, inputsHash, executionId);
    assert.strictEqual(await store.executionGet(repo, taskHash, inputsHash, executionId), null);
    assert.strictEqual(await store.executionOwnerRead(repo, taskHash, inputsHash, executionId), null);
    await assert.rejects(fs.access(join(repo, 'executions', taskHash, inputsHash, executionId)), { code: 'ENOENT' });
    assert.deepStrictEqual(await store.executionListIds(repo, taskHash, inputsHash), [later]);

    // The plan pointer keeps the inputs' directory until it goes too; then the
    // last attempt's deletion leaves nothing of the task.
    await store.executionDelete(repo, taskHash, inputsHash, later);
    assert.strictEqual(await store.executionPlanRead(repo, taskHash, inputsHash), 'c'.repeat(64));
    await store.executionWrite(repo, taskHash, inputsHash, later, running);
    await store.executionPlanWrite(repo, taskHash, inputsHash, null);
    await store.executionDelete(repo, taskHash, inputsHash, later);
    await assert.rejects(fs.access(join(repo, 'executions', taskHash)), { code: 'ENOENT' });
    assert.deepStrictEqual(await store.executionList(repo), []);
  });

  it('reads a plan record that names no object as none', async () => {
    const store = new LocalRefStore();
    const dir = join(repo, 'executions', taskHash, inputsHash);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(join(dir, 'plan.beast2'), encodeBeast2For(StringType)('../../elsewhere'));
    assert.strictEqual(await store.executionPlanRead(repo, taskHash, inputsHash), null);
  });
});

describe('LocalRefStore index of runs', () => {
  let repo: string;
  beforeEach(() => { repo = createTestRepo(); });
  afterEach(() => { removeTestRepo(repo); });

  const taskHash = 'a'.repeat(64);
  const inputsHash = 'b'.repeat(64);

  it('passes over a run\'s place a crash left without its record, and a staging file, and still fills the page', async () => {
    const store = new LocalRefStore();
    const ids = ['0190a0b0-5555-7000-8000-000000000001', '0190a0b0-5555-7000-8000-000000000002', '0190a0b0-5555-7000-8000-000000000003'];
    for (const executionId of ids) {
      await store.executionWrite(repo, taskHash, inputsHash, executionId, variant('failed', {
        executionId, inputHashes: [], startedAt: new Date(0), completedAt: new Date(1000), exitCode: 1n, peakBytes: none, unit: false,
      }));
    }
    // The latest run's place, written before a crash wrote its record; and a
    // write's staging file beside it
    const crashed = '0190a0b0-5555-7000-8000-000000000004';
    await fs.writeFile(runsPath(repo, taskHash, crashed, inputsHash), encodeBeast2For(NullType)(null));
    await fs.writeFile(`${runsPath(repo, taskHash, ids[0], inputsHash)}.abc12345.partial`, encodeBeast2For(NullType)(null));

    const listed = async (page: { before?: string; limit: number }) => (await store.executionListRuns(repo, taskHash, page)).map(({ executionId }) => executionId);
    assert.deepStrictEqual(await listed({ limit: 2 }), [ids[2], ids[1]], 'the page holds its limit of the runs recorded');
    assert.deepStrictEqual(await listed({ before: ids[1], limit: 2 }), [ids[0]]);
  });
});

describe('LocalRefStore records and names', () => {
  let repo: string;
  beforeEach(() => { repo = createTestRepo(); });
  afterEach(() => { removeTestRepo(repo); });

  it('keeps a package ref as a beast2 String of its object\'s hash', async () => {
    const store = new LocalRefStore();
    await store.packageWrite(repo, 'pkg', '1.0.0', 'a'.repeat(64));
    const data = await fs.readFile(join(repo, 'packages', 'pkg', '1.0.0.beast2'));
    assert.strictEqual(decodeBeast2For(StringType)(data), 'a'.repeat(64));
    assert.strictEqual(await store.packageResolve(repo, 'pkg', '1.0.0'), 'a'.repeat(64));
  });

  it('keeps an adoption memo entry as a beast2 String under the delivery\'s hash', async () => {
    const store = new LocalRefStore();
    const source = 'e'.repeat(64);
    await store.adoptionWrite(repo, source, 'f'.repeat(64));
    const data = await fs.readFile(join(repo, 'adoptions', 'ee', `${'e'.repeat(62)}.beast2`));
    assert.strictEqual(decodeBeast2For(StringType)(data), 'f'.repeat(64));
    assert.strictEqual(await store.adoptionRead(repo, source), 'f'.repeat(64));
  });

  it('lists the adoption memo without its staging files, an entry that does not read naming no manifest', async () => {
    const store = new LocalRefStore();
    await store.adoptionWrite(repo, 'e'.repeat(64), 'f'.repeat(64));
    await fs.writeFile(join(repo, 'adoptions', 'ee', `${'e'.repeat(62)}.beast2.abc12345.partial`), encodeBeast2For(StringType)('a'.repeat(64)));
    await fs.mkdir(join(repo, 'adoptions', 'dd'), { recursive: true });
    await fs.writeFile(join(repo, 'adoptions', 'dd', `${'d'.repeat(62)}.beast2`), 'not beast2');

    const listed = (await store.adoptionList(repo)).sort((a, b) => a.sourceHash.localeCompare(b.sourceHash));
    assert.deepStrictEqual(listed, [
      { sourceHash: 'd'.repeat(64), manifestHash: null },
      { sourceHash: 'e'.repeat(64), manifestHash: 'f'.repeat(64) },
    ]);
    // A name that is no SHA-256 names no entry, here or outside.
    await store.adoptionDelete(repo, '../delivery');
    await store.adoptionDelete(repo, 'd'.repeat(64));
    assert.deepStrictEqual((await store.adoptionList(repo)).map((entry) => entry.sourceHash), ['e'.repeat(64)]);
  });

  it('refuses a package, a version or a workspace whose name is no one path segment', async () => {
    const store = new LocalRefStore();
    await assert.rejects(store.packageWrite(repo, '../pkg', '1.0.0', 'a'.repeat(64)), InvalidNameError);
    await assert.rejects(store.packageWrite(repo, 'pkg', '..', 'a'.repeat(64)), InvalidNameError);
    await assert.rejects(store.packageResolve(repo, 'pkg', '1/0'), InvalidNameError);
    await assert.rejects(store.workspaceWrite(repo, 'a/b', new Uint8Array(), null), InvalidNameError);
    await assert.rejects(store.workspaceRead(repo, 'ws#dataflow'), InvalidNameError);
    await assert.rejects(store.dataflowRunList(repo, '..'), InvalidNameError);
  });

  it('refuses a hash or an id that is not of the form e3 writes, before it becomes a path', async () => {
    // An imported package names an execution's hashes, an attempt's id and a
    // run's id, and a client names a delivery's hash.
    const store = new LocalRefStore();
    const [task, inputs, attempt] = ['a'.repeat(64), 'b'.repeat(64), '0190a0b0-4444-7000-8000-000000000000'];
    const refused = (kind: string, value: string) => ({ name: 'InvalidNameError', kind, value });
    await assert.rejects(store.executionGet(repo, '../../elsewhere', inputs, attempt), refused('task hash', '../../elsewhere'));
    await assert.rejects(store.executionListForTask(repo, 'A'.repeat(64)), refused('task hash', 'A'.repeat(64)));
    await assert.rejects(store.executionListIds(repo, task, '..'), refused('inputs hash', '..'));
    await assert.rejects(store.executionOwnerWrite(repo, task, inputs, '../attempt', { pid: 1n, pidStartTime: 1n, bootId: 'boot-id' }), refused('execution id', '../attempt'));
    await assert.rejects(store.dataflowRunGet(repo, 'main', '../run'), refused('run id', '../run'));
    await assert.rejects(store.dataflowRunWrite(repo, 'main', {
      runId: '../../escape', workspaceName: 'main', packageRef: 'pkg@1.0.0', startedAt: new Date(0), completedAt: none,
      status: variant('running', {}), inputVersions: new Map(), outputVersions: none, taskExecutions: new Map(),
      summary: { total: 0n, completed: 0n, cached: 0n, failed: 0n, skipped: 0n, reexecuted: 0n },
    }), refused('run id', '../../escape'));
    await assert.rejects(store.adoptionWrite(repo, '../delivery', 'f'.repeat(64)), refused('object hash', '../delivery'));
    await assert.rejects(fs.access(join(repo, '..', 'escape.beast2')), { code: 'ENOENT' });
  });

  it('removes a workspace\'s state, its execution state and its run records with it', async () => {
    const store = new LocalRefStore();
    await store.workspaceWrite(repo, 'main', new Uint8Array([1]), null);
    await fs.mkdir(join(repo, 'workspaces', 'main', 'data'), { recursive: true });
    await fs.writeFile(join(repo, 'workspaces', 'main', 'execution.beast2'), new Uint8Array([1]));
    await fs.mkdir(join(repo, 'dataflows', 'main'), { recursive: true });
    await fs.writeFile(join(repo, 'dataflows', 'main', '0190a0b0-3333-7000-8000-000000000000.beast2'), new Uint8Array([1]));

    await store.workspaceRemove(repo, 'main');
    assert.deepStrictEqual(await store.workspaceList(repo), []);
    await assert.rejects(fs.access(join(repo, 'workspaces', 'main')), { code: 'ENOENT' });
    await assert.rejects(fs.access(join(repo, 'dataflows', 'main')), { code: 'ENOENT' });
  });

  it('removes what the dead left of a workspace\'s locks with it, and leaves what is held', async () => {
    const store = new LocalRefStore();
    await store.workspaceWrite(repo, 'main', new Uint8Array([1]), null);
    const dead = encodeBeast2For(LockStateType)({
      operation: variant('dataflow', null),
      holder: variant('process', { pid: 99999999n, bootId: 'fake-boot-id', startTime: 0n, command: 'fake command' }),
      acquiredAt: new Date(0),
      expiresAt: none,
    });
    // A lock's file, the turn to remove it, and the turn to remove that one,
    // each as a killed process leaves it, over the one before or alone; and a
    // share's file
    const left = {
      'main': ['exclusive.beast2.stale'],
      'main#dataflow': ['exclusive.beast2', 'exclusive.beast2.stale', 'progress.beast2'],
      'main~a': ['exclusive.beast2.stale'],
      'main~b': ['exclusive.beast2.stale.stale'],
      'main~c': ['shared.99999999.0badc0de.beast2'],
      'main~held': ['exclusive.beast2.stale'],
      'mainland': ['exclusive.beast2'],
    };
    for (const [resource, files] of Object.entries(left)) {
      await fs.mkdir(join(repo, 'locks', resource), { recursive: true });
      for (const file of files) await fs.writeFile(join(repo, 'locks', resource, file), dead);
    }
    // The workspace's own lock, as whoever removes one holds it, and a write's
    const own = await acquireWorkspaceLock(repo, 'main', variant('removal', null));
    const held = await acquireWorkspaceLock(repo, 'main~held', variant('dataset_write', null));

    await store.workspaceRemove(repo, 'main');
    const files = (await fs.readdir(join(repo, 'locks'), { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
    assert.deepStrictEqual(files.map((entry) => join(entry.parentPath, entry.name)).sort(),
      ['main', 'mainland', 'main~held'].map((resource) => join(repo, 'locks', resource, 'exclusive.beast2')));

    await held.release();
    await own.release();
    assert.deepStrictEqual(await fs.readdir(join(repo, 'locks')), ['mainland'], 'another workspace\'s is not its own');
  });

  it('removes a workspace\'s record in the record\'s turn, never between another writer\'s comparison and its write', async () => {
    const store = new LocalRefStore();
    const record = new Uint8Array([1]);
    await store.workspaceWrite(repo, 'main', record, null);
    const removed = await inWriteTurn(repo, 'main~record', async () => {
      const removal = store.workspaceRemove(repo, 'main');
      // Long enough for a removal that takes no turn to have taken the record
      await Promise.race([removal, setTimeout(50)]);
      assert.deepStrictEqual(new Uint8Array((await store.workspaceRead(repo, 'main'))!), record, 'it waits for the turn');
      return { removal };
    });
    await removed.removal;
    assert.strictEqual(await store.workspaceRead(repo, 'main'), null);
  });

  it('lets no process write a workspace\'s record over another\'s', async () => {
    const store = new LocalRefStore();
    await store.workspaceWrite(repo, 'main', new Uint8Array([0]), null);
    const writes = 15;
    const run = (): Promise<{ code: number | null; stderr: string }> => new Promise((resolve) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', RECORD_WRITER], {
        env: { ...process.env, REPO: repo, WRITES: String(writes), STORE_URL: new URL('./LocalRefStore.js', import.meta.url).href },
      });
      let stderr = '';
      child.stderr.on('data', (data) => { stderr += String(data); });
      child.on('close', (code) => resolve({ code, stderr }));
    });
    for (const { code, stderr } of await Promise.all([run(), run()])) assert.strictEqual(code, 0, stderr);
    assert.deepStrictEqual(new Uint8Array((await store.workspaceRead(repo, 'main'))!), new Uint8Array([2 * writes]), 'every write of both is counted');
  });
});

describe('LocalRefStore packageList', () => {
  let repo: string;
  beforeEach(() => { repo = createTestRepo(); });
  afterEach(() => { removeTestRepo(repo); });

  it('ignores atomic-write .partial staging siblings (no phantom versions)', async () => {
    const store = new LocalRefStore();
    await store.packageWrite(repo, 'pkg', '1.0.0', 'a'.repeat(64));

    // Simulate a crash-orphaned staging file left next to the version ref.
    const nameDir = join(repo, 'packages', 'pkg');
    await fs.writeFile(join(nameDir, '1.0.0.beast2.abc12345.partial'), encodeBeast2For(StringType)('b'.repeat(64)));

    const pkgs = await store.packageList(repo);
    assert.deepStrictEqual(pkgs, [{ name: 'pkg', version: '1.0.0' }], 'the .partial sibling must not surface as a phantom version');
  });
});
