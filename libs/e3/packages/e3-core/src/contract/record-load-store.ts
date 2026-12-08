/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The manual composite-record load store's contract: what every backend's
 * durable per-`(workspace, record, source)` FIFO queue guarantees.
 *
 * Covers:
 * - enqueue / get / duplicate-id refusal
 * - strict per-source FIFO claim ordering (oldest queued head first, blocked while head runs)
 * - independent parallel claims for sibling sources / sibling records
 * - worker lease expiry (`lost`) unblocking the next queued head
 * - stale-owner fencing on `heartbeat`, `recordExecution`, and `finish`
 * - cancellation (`queued` -> immediate `cancelled` unblocking FIFO; `running` -> first request kept; terminal no-op)
 * - pagination, filtering (`record`, `source`, `state`), and invalid-limit `RangeError`
 * - expiry hiding from `get` / `list` / `claimNext` and GC root exclusion
 * - GC reachability rooting (`collectAllRoots` / `gcScanLoadRoots`)
 * - `readStored` raw read/replace and `workspaceRemove` cleanup
 * - malformed workspace/record/source/id/hash refusal (`InvalidNameError`)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { equalFor, none, some, variant } from '@elaraai/east';
import {
  RecordLoadJobType,
  decodeRecordLoadJob,
  encodeRecordLoadJob,
  type RecordLoadJob,
  type RecordLoadState,
} from '@elaraai/e3-types';
import { collectAllRoots } from '../gc.js';
import type { RecordLoadEnd, RecordLoadListOptions, StorageBackend } from '../storage/interfaces.js';
import { RecordLoadExistsError } from '../errors.js';
import { uuidv7 } from '../uuid.js';
import { workspaceCreate } from '../workspaces.js';
import { MALFORMED_HASHES, MALFORMED_IDS, MALFORMED_NAMES, hashRefusal, idRefusal, nameRefusal } from './malformed.js';
import type { BackendSetup } from './setup.js';

const WS = 'loads-ws';
const HOUR_MS = 60 * 60 * 1000;
const jobEqual = equalFor(RecordLoadJobType);

interface QueuedSpec {
  id?: string;
  record?: string;
  source?: string;
  deliveryHash?: string;
  expiresAt?: Date;
}

function queued(workspace: string, spec: QueuedSpec = {}): RecordLoadJob {
  const now = Date.now();
  return {
    id: spec.id ?? uuidv7(),
    workspace,
    record: spec.record ?? 'orders',
    source: spec.source ?? 'erp',
    deliveryHash: spec.deliveryHash ?? 'a'.repeat(64),
    deliveryBytes: some(128n),
    actor: 'ada@example.com',
    force: false,
    verbose: false,
    state: variant('queued', null),
    execution: none,
    queuedAt: new Date(now),
    startedAt: none,
    endedAt: none,
    expiresAt: spec.expiresAt ?? new Date(now + HOUR_MS),
    leaseOwner: none,
    leaseUntil: none,
    cancel: none,
    keep: { succeeded: BigInt(HOUR_MS), failed: BigInt(7 * 24 * HOUR_MS) },
  };
}

function ending(state: RecordLoadState, keepMs: number = HOUR_MS): RecordLoadEnd {
  const now = Date.now();
  return {
    state,
    endedAt: new Date(now),
    expiresAt: new Date(now + keepMs),
  };
}

async function listAll(
  storage: StorageBackend,
  repo: string,
  workspace: string,
  options: Omit<RecordLoadListOptions, 'before'>,
): Promise<string[]> {
  const found: string[] = [];
  let before: string | undefined;
  for (let pages = 1; ; pages++) {
    const page = await storage.loads.list(repo, workspace, { ...options, ...(before !== undefined && { before }) });
    assert.ok(page.loads.length <= options.limit, `a page holds at most ${options.limit} loads`);
    found.push(...page.loads.map((job) => job.id));
    if (page.next === undefined) return found;
    assert.ok(pages < 100, 'pagination terminates');
    before = page.next;
  }
}

/**
 * Registers the manual composite-record load store's contract suite over a backend.
 */
export function recordLoadStoreTests(setup: BackendSetup): void {
  describe('the record load store', () => {
    it('enqueues a load and reads it back as queued, and refuses a duplicate id', async (t) => {
      const { storage, repo } = await setup(t);
      const job = queued(WS);
      await storage.loads.enqueue(repo, job);
      const read = await storage.loads.get(repo, WS, job.id);
      assert.ok(read !== null && jobEqual(read, job), 'read back as enqueued');
      await assert.rejects(storage.loads.enqueue(repo, job), /keeps a load/);
    });

    it('reads no load it does not keep, nor one of another workspace', async (t) => {
      const { storage, repo } = await setup(t);
      const job = queued(WS);
      await storage.loads.enqueue(repo, job);
      assert.equal(await storage.loads.get(repo, WS, uuidv7()), null);
      assert.equal(await storage.loads.get(repo, 'other-ws', job.id), null);
    });

    it('claims strictly in per-source FIFO order and isolates sibling sources', async (t) => {
      const { storage, repo } = await setup(t);
      const t0 = new Date(Date.now());
      const a1 = queued(WS, { record: 'orders', source: 'erp', deliveryHash: '1'.repeat(64) });
      const a2 = queued(WS, { record: 'orders', source: 'erp', deliveryHash: '2'.repeat(64) });
      const b1 = queued(WS, { record: 'orders', source: 'wms', deliveryHash: '3'.repeat(64) });
      await storage.loads.enqueue(repo, a1);
      await storage.loads.enqueue(repo, a2);
      await storage.loads.enqueue(repo, b1);

      // Claiming `erp` yields `a1` (oldest) and blocks a second concurrent claim for `erp`.
      const claimed1 = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w1', now: t0, leaseMs: 30_000 });
      assert.equal(claimed1?.id, a1.id);
      assert.equal(claimed1?.state.type, 'running');
      assert.equal(claimed1?.leaseOwner.type === 'some' && claimed1.leaseOwner.value, 'w1');

      const blocked = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w2', now: t0, leaseMs: 30_000 });
      assert.equal(blocked, null, 'second worker cannot claim while head lease is active');

      // Sibling source `wms` claims independently in parallel.
      const sibling = await storage.loads.claimNext(repo, WS, 'orders', 'wms', { owner: 'w2', now: t0, leaseMs: 30_000 });
      assert.equal(sibling?.id, b1.id, 'sibling source claims independently');

      // Finishing `a1` unblocks `a2`.
      const commitState = variant('committed', { commitHash: 'c'.repeat(64), stateHash: 'd'.repeat(64), cached: false });
      const finished1 = await storage.loads.finish(repo, WS, a1.id, 'w1', ending(commitState));
      assert.equal(finished1?.state.type, 'committed');

      const claimed2 = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w2', now: t0, leaseMs: 30_000 });
      assert.equal(claimed2?.id, a2.id, 'second queued load claimed after head commits');
    });

    it('marks an expired running lease lost so a crashed worker never stalls FIFO, and fences the stale owner', async (t) => {
      const { storage, repo } = await setup(t);
      const t0 = new Date(Date.now());
      const j1 = queued(WS, { deliveryHash: '1'.repeat(64) });
      const j2 = queued(WS, { deliveryHash: '2'.repeat(64) });
      await storage.loads.enqueue(repo, j1);
      await storage.loads.enqueue(repo, j2);

      const claimed1 = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'dead-worker', now: t0, leaseMs: 1_000 });
      assert.equal(claimed1?.id, j1.id);

      // Heartbeat & recordExecution work while owned.
      const execRef = { taskHash: 'a'.repeat(64), inputsHash: 'b'.repeat(64), executionId: uuidv7() };
      const hb = await storage.loads.heartbeat(repo, WS, j1.id, 'dead-worker', new Date(t0.getTime() + 5_000));
      assert.ok(hb !== null && hb.leaseUntil.type === 'some' && hb.leaseUntil.value.getTime() === t0.getTime() + 5_000);
      const withExec = await storage.loads.recordExecution(repo, WS, j1.id, 'dead-worker', execRef);
      assert.ok(withExec !== null && withExec.execution.type === 'some' && withExec.execution.value.executionId === execRef.executionId);

      // Wrong owner is fenced out immediately.
      assert.equal(await storage.loads.heartbeat(repo, WS, j1.id, 'wrong-owner', new Date(t0.getTime() + 9_000)), null);
      assert.equal(await storage.loads.recordExecution(repo, WS, j1.id, 'wrong-owner', execRef), null);
      assert.equal(await storage.loads.finish(repo, WS, j1.id, 'wrong-owner', ending(variant('failed', { exitCode: 1n, stderr: 'x' }))), null);

      // After lease expiry, next claimNext marks j1 `lost` and claims j2.
      const tAfter = new Date(t0.getTime() + 6_000);
      const claimed2 = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'live-worker', now: tAfter, leaseMs: 30_000 });
      assert.equal(claimed2?.id, j2.id, 'tail load claimed after head lease expires');

      const lostJob = await storage.loads.get(repo, WS, j1.id);
      assert.equal(lostJob?.state.type, 'lost');

      // Stale dead worker waking up late is fenced out of finish/heartbeat/recordExecution.
      assert.equal(
        await storage.loads.finish(repo, WS, j1.id, 'dead-worker', ending(variant('committed', { commitHash: 'c'.repeat(64), stateHash: 'd'.repeat(64), cached: false }))),
        null,
        'stale owner cannot overwrite lost state',
      );
      assert.equal((await storage.loads.get(repo, WS, j1.id))?.state.type, 'lost');
    });

    it('cancels a queued load immediately (unblocking FIFO), flags a running load once, and ignores terminal loads', async (t) => {
      const { storage, repo } = await setup(t);
      const t0 = new Date(Date.now());
      const j1 = queued(WS, { deliveryHash: '1'.repeat(64) });
      const j2 = queued(WS, { deliveryHash: '2'.repeat(64) });
      await storage.loads.enqueue(repo, j1);
      await storage.loads.enqueue(repo, j2);

      // Cancel queued head -> immediate terminal `cancelled`, unblocking j2.
      const c1 = await storage.loads.requestCancel(repo, WS, j1.id, { by: some('grace@example.com'), at: t0 });
      assert.equal(c1?.state.type, 'cancelled');
      assert.equal(c1?.cancel.type, 'some');

      const claimed = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w1', now: t0, leaseMs: 30_000 });
      assert.equal(claimed?.id, j2.id, 'queued cancellation unblocks next load immediately');

      // Cancel running job -> stays `running`, records first cancel request once.
      const c2 = await storage.loads.requestCancel(repo, WS, j2.id, { by: some('ada@example.com'), at: t0 });
      assert.equal(c2?.state.type, 'running');
      assert.ok(c2?.cancel.type === 'some' && c2.cancel.value.by.type === 'some' && c2.cancel.value.by.value === 'ada@example.com');

      const c2Again = await storage.loads.requestCancel(repo, WS, j2.id, { by: none, at: new Date(t0.getTime() + 1_000) });
      assert.ok(c2Again?.cancel.type === 'some' && c2Again.cancel.value.by.type === 'some' && c2Again.cancel.value.by.value === 'ada@example.com');

      // Terminal job ignores late cancel.
      await storage.loads.finish(repo, WS, j2.id, 'w1', ending(variant('cancelled', { by: some('ada@example.com') })));
      const late = await storage.loads.requestCancel(repo, WS, j1.id, { by: none, at: new Date() });
      assert.equal(late?.state.type, 'cancelled');
      assert.equal(await storage.loads.requestCancel(repo, WS, uuidv7(), { by: none, at: new Date() }), null);
    });

    it('lists loads newest-first with pagination and record/source/state filters', async (t) => {
      const { storage, repo } = await setup(t);
      const jobs = [
        queued(WS, { record: 'orders', source: 'erp' }),
        queued(WS, { record: 'orders', source: 'wms' }),
        queued(WS, { record: 'stock', source: 'erp' }),
        queued(WS, { record: 'orders', source: 'erp' }),
      ];
      for (const job of jobs) await storage.loads.enqueue(repo, job);
      await storage.loads.enqueue(repo, queued('other-ws'));

      await storage.loads.requestCancel(repo, WS, jobs[1]!.id, { by: none, at: new Date() });
      const newestFirst = jobs.map((j) => j.id).reverse();

      assert.deepEqual(await listAll(storage, repo, WS, { limit: 10 }), newestFirst);
      assert.deepEqual(await listAll(storage, repo, WS, { limit: 2 }), newestFirst);
      assert.deepEqual(await listAll(storage, repo, WS, { limit: 10, record: 'orders' }), [jobs[3]!.id, jobs[1]!.id, jobs[0]!.id]);
      assert.deepEqual(await listAll(storage, repo, WS, { limit: 10, record: 'orders', source: 'erp' }), [jobs[3]!.id, jobs[0]!.id]);
      assert.deepEqual(await listAll(storage, repo, WS, { limit: 10, state: 'cancelled' }), [jobs[1]!.id]);
      assert.deepEqual(await listAll(storage, repo, 'empty-ws', { limit: 10 }), []);
      await assert.rejects(storage.loads.list(repo, WS, { limit: 0 }), RangeError);
    });

    it('hides expired loads from reads/lists/claims and roots only non-expired delivery hashes for GC', async (t) => {
      const { storage, repo } = await setup(t);
      await workspaceCreate(storage, repo, WS);
      const liveHash = '1'.repeat(64);
      const expiredHash = '2'.repeat(64);
      const committedHash = '3'.repeat(64);

      const live = queued(WS, { deliveryHash: liveHash });
      const expired = queued(WS, { deliveryHash: expiredHash, expiresAt: new Date(Date.now() - 1) });
      const done = queued(WS, { deliveryHash: committedHash });
      await storage.loads.enqueue(repo, live);
      await storage.loads.enqueue(repo, expired);
      await storage.loads.enqueue(repo, done);

      assert.equal(await storage.loads.get(repo, WS, expired.id), null, 'expired load hidden from get');
      const claimed = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w1', now: new Date(), leaseMs: 30_000 });
      assert.equal(claimed?.id, live.id);
      await storage.loads.finish(repo, WS, live.id, 'w1', ending(variant('committed', { commitHash: '4'.repeat(64), stateHash: '5'.repeat(64), cached: false })));

      const claimed2 = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w1', now: new Date(), leaseMs: 30_000 });
      assert.equal(claimed2?.id, done.id, 'expired load skipped by claimNext');

      const roots = await collectAllRoots(storage.repos, repo);
      assert.ok(roots.has(liveHash), 'kept load roots its delivery hash');
      assert.ok(roots.has(committedHash), 'running load roots its delivery hash');
      assert.equal(roots.has(expiredHash), false, 'expired load roots nothing');
    });

    it('reads and replaces stored bytes via readStored and cleans up on workspaceRemove', async (t) => {
      const { storage, repo } = await setup(t);
      await workspaceCreate(storage, repo, WS);
      const job = queued(WS);
      const other = queued('kept-ws');
      await storage.loads.enqueue(repo, job);
      await storage.loads.enqueue(repo, other);

      const stored = await storage.loads.readStored(repo);
      const mine = stored.find((s) => s.workspace === WS && s.id === job.id);
      assert.ok(mine !== undefined);
      const raw = await mine.read();
      assert.ok(raw !== null);
      const decoded = decodeRecordLoadJob(raw);
      assert.equal(decoded.id, job.id);
      await mine.replace(encodeRecordLoadJob({ ...decoded, verbose: true }));
      const reread = await storage.loads.get(repo, WS, job.id);
      assert.equal(reread?.verbose, true);

      await storage.refs.workspaceRemove(repo, WS);
      await workspaceCreate(storage, repo, WS);
      assert.equal(await storage.loads.get(repo, WS, job.id), null);
      assert.deepEqual(await listAll(storage, repo, WS, { limit: 10 }), []);
      assert.equal((await listAll(storage, repo, 'kept-ws', { limit: 10 })).length, 1);
    });

    it('refuses malformed workspace names and load ids before reading or writing', async (t) => {
      const { storage, repo } = await setup(t);
      for (const ws of MALFORMED_NAMES.workspace) {
        const refused = nameRefusal('workspace', ws);
        await assert.rejects(storage.loads.enqueue(repo, queued(ws)), refused);
        await assert.rejects(storage.loads.get(repo, ws, uuidv7()), refused);
        await assert.rejects(storage.loads.claimNext(repo, ws, 'orders', 'erp', { owner: 'w', now: new Date(), leaseMs: 1_000 }), refused);
        await assert.rejects(storage.loads.requestCancel(repo, ws, uuidv7(), { by: none, at: new Date() }), refused);
        await assert.rejects(storage.loads.list(repo, ws, { limit: 1 }), refused);
      }
      for (const id of MALFORMED_IDS) {
        const refused = idRefusal('load id', id);
        await assert.rejects(storage.loads.enqueue(repo, queued(WS, { id })), refused);
        await assert.rejects(storage.loads.get(repo, WS, id), refused);
        await assert.rejects(storage.loads.heartbeat(repo, WS, id, 'w', new Date()), refused);
        await assert.rejects(storage.loads.finish(repo, WS, id, 'w', ending(variant('failed', { exitCode: 1n, stderr: '' }))), refused);
        await assert.rejects(storage.loads.requestCancel(repo, WS, id, { by: none, at: new Date() }), refused);
        await assert.rejects(storage.loads.list(repo, WS, { limit: 1, before: id }), refused);
      }
      for (const rec of MALFORMED_NAMES.record) {
        const refused = nameRefusal('record', rec);
        await assert.rejects(storage.loads.enqueue(repo, queued(WS, { record: rec })), refused);
        await assert.rejects(storage.loads.claimNext(repo, WS, rec, 'erp', { owner: 'w', now: new Date(), leaseMs: 1_000 }), refused);
        await assert.rejects(storage.loads.list(repo, WS, { limit: 1, record: rec }), refused);
      }
      for (const src of MALFORMED_NAMES.source) {
        await assert.rejects(storage.loads.enqueue(repo, queued(WS, { source: src })), { name: 'InvalidNameError', kind: 'source' });
        await assert.rejects(storage.loads.claimNext(repo, WS, 'orders', src, { owner: 'w', now: new Date(), leaseMs: 1_000 }), { name: 'InvalidNameError', kind: 'source' });
        await assert.rejects(storage.loads.list(repo, WS, { limit: 1, source: src }), { name: 'InvalidNameError', kind: 'source' });
      }
      for (const h of MALFORMED_HASHES) {
        await assert.rejects(storage.loads.enqueue(repo, queued(WS, { deliveryHash: h })), hashRefusal('object hash', h));
        const validJob = queued(WS);
        await storage.loads.enqueue(repo, validJob);
        await assert.rejects(
          storage.loads.recordExecution(repo, WS, validJob.id, 'w', { taskHash: h, inputsHash: 'b'.repeat(64), executionId: uuidv7() }),
          hashRefusal('task hash', h),
        );
        await assert.rejects(
          storage.loads.finish(repo, WS, validJob.id, 'w', ending(variant('committed', { commitHash: h, stateHash: 'b'.repeat(64), cached: false }))),
          hashRefusal('object hash', h),
        );
      }
      // Duplicate id across different sources is refused with RecordLoadExistsError
      const sharedId = uuidv7();
      await storage.loads.enqueue(repo, queued(WS, { id: sharedId, record: 'orders', source: 'erp' }));
      await assert.rejects(
        storage.loads.enqueue(repo, queued(WS, { id: sharedId, record: 'orders', source: 'wms' })),
        RecordLoadExistsError,
      );
    });
  });
}
