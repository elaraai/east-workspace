/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The manual composite-record load store's contract: what every backend's
 * durable per-`(workspace, record, source)` queue guarantees. What the queue and
 * the record guarantee together is `manualLoadTests`'.
 *
 * Covers:
 * - enqueue / get / duplicate-id refusal
 * - the place each load is given as it is sent, whatever its id says
 * - claims in the order of places, one at a time, and in parallel for sibling
 *   sources / sibling records
 * - a load whose worker let its lease run out handed to the next worker, which
 *   says how it ended, before the next queued one
 * - stale-owner fencing on `heartbeat`, `recordExecution`, and `finish`
 * - cancellation (`queued` -> immediate `cancelled` unblocking FIFO; `running` -> first request kept; terminal no-op)
 * - pagination, filtering (`record`, `source`, `state`), and invalid-limit `RangeError`
 * - expiry hiding from `get` / `list` / `claimNext` and GC root exclusion
 * - GC reachability rooting (`collectAllRoots` / `gcScanLoadRoots`)
 * - `readStored` raw read/replace and `workspaceRemove` cleanup
 * - malformed workspace/record/source/id/hash refusal (`InvalidNameError`)
 * - a stored load that does not read, which fails every read of the queue and
 *   names it, and is passed over by none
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
import type { RecordLoadEnd, RecordLoadListOptions, RecordLoadSent, StorageBackend } from '../storage/interfaces.js';
import { RecordLoadCorruptError, RecordLoadExistsError } from '../errors.js';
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

function queued(workspace: string, spec: QueuedSpec = {}): RecordLoadSent {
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
  let before: bigint | undefined;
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
      const kept = await storage.loads.enqueue(repo, job);
      assert.ok(jobEqual(kept, { ...job, place: kept.place }), 'kept as it was sent, at a place');
      const read = await storage.loads.get(repo, WS, job.id);
      assert.ok(read !== null && jobEqual(read, kept), 'read back as kept');
      await assert.rejects(storage.loads.enqueue(repo, job), /keeps a load/);
    });

    it('reads no load it does not keep, nor one of another workspace', async (t) => {
      const { storage, repo } = await setup(t);
      const job = queued(WS);
      await storage.loads.enqueue(repo, job);
      assert.equal(await storage.loads.get(repo, WS, uuidv7()), null);
      assert.equal(await storage.loads.get(repo, 'other-ws', job.id), null);
    });

    it('gives each load a place above every other the workspace keeps, as it takes them, whatever their ids say', async (t) => {
      const { storage, repo } = await setup(t);
      const ids = Array.from({ length: 5 }, () => uuidv7()).reverse();
      const kept: RecordLoadJob[] = [];
      for (const [i, id] of ids.entries()) {
        kept.push(await storage.loads.enqueue(repo, queued(WS, { id, source: i % 2 === 0 ? 'erp' : 'wms' })));
      }
      for (const [i, { place }] of kept.entries()) assert.ok(i === 0 ? place > 0n : place > kept[i - 1]!.place, `${place} is above the one before`);
      assert.deepEqual(await listAll(storage, repo, WS, { limit: 2 }), [...ids].reverse(), 'the last sent is listed first');

      // Loads sent at once each have a place of their own
      const together = await Promise.all(Array.from({ length: 8 }, (_, i) =>
        storage.loads.enqueue(repo, queued(WS, { source: i % 2 === 0 ? 'erp' : 'wms' }))));
      const places = [...kept, ...together].map(({ place }) => place);
      assert.equal(new Set(places).size, places.length);
      const last = places.reduce((a, b) => (a > b ? a : b));

      // One ends, and one is past its retention though nothing has removed it
      const now = new Date();
      const claim = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w', now, leaseMs: 30_000 });
      assert.equal(claim?.job.id, ids[0]);
      const ended = await storage.loads.finish(repo, WS, ids[0]!, 'w', ending(variant('cancelled', { by: none })));
      assert.equal(ended?.place, kept[0]!.place, 'a load keeps its place to its end');
      const expired = await storage.loads.enqueue(repo, queued(WS, { expiresAt: new Date(Date.now() - 1) }));
      assert.ok(expired.place > last);
      const next = await storage.loads.enqueue(repo, queued(WS));
      assert.ok(next.place > last, `${next.place} is above every load it keeps`);
    });

    it('claims in the order loads were sent, a source at a time, and isolates sibling sources', async (t) => {
      const { storage, repo } = await setup(t);
      const t0 = new Date(Date.now());
      // The second sent has the older id
      const [older, newer] = [uuidv7(), uuidv7()];
      const a1 = queued(WS, { id: newer, record: 'orders', source: 'erp', deliveryHash: '1'.repeat(64) });
      const a2 = queued(WS, { id: older, record: 'orders', source: 'erp', deliveryHash: '2'.repeat(64) });
      const b1 = queued(WS, { record: 'orders', source: 'wms', deliveryHash: '3'.repeat(64) });
      await storage.loads.enqueue(repo, a1);
      await storage.loads.enqueue(repo, a2);
      await storage.loads.enqueue(repo, b1);

      // Claiming `erp` yields `a1`, the first sent, and blocks a second concurrent claim for `erp`.
      const claimed1 = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w1', now: t0, leaseMs: 30_000 });
      assert.equal(claimed1?.job.id, a1.id);
      assert.equal(claimed1?.left, false);
      assert.equal(claimed1?.job.state.type, 'running');
      assert.equal(claimed1?.job.leaseOwner.type === 'some' && claimed1.job.leaseOwner.value, 'w1');

      const blocked = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w2', now: t0, leaseMs: 30_000 });
      assert.equal(blocked, null, 'second worker cannot claim while head lease is active');

      // Sibling source `wms` claims independently in parallel.
      const sibling = await storage.loads.claimNext(repo, WS, 'orders', 'wms', { owner: 'w2', now: t0, leaseMs: 30_000 });
      assert.equal(sibling?.job.id, b1.id, 'sibling source claims independently');

      // Finishing `a1` unblocks `a2`.
      const commitState = variant('committed', { commitHash: 'c'.repeat(64), stateHash: 'd'.repeat(64), cached: false });
      const finished1 = await storage.loads.finish(repo, WS, a1.id, 'w1', ending(commitState));
      assert.equal(finished1?.state.type, 'committed');

      const claimed2 = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w2', now: t0, leaseMs: 30_000 });
      assert.equal(claimed2?.job.id, a2.id, 'second queued load claimed after head commits');
    });

    it('hands a load whose worker let its lease run out to the next worker, which ends it before the next load runs, and refuses the worker before', async (t) => {
      const { storage, repo } = await setup(t);
      const t0 = new Date(Date.now());
      const j1 = queued(WS, { deliveryHash: '1'.repeat(64) });
      const j2 = queued(WS, { deliveryHash: '2'.repeat(64) });
      await storage.loads.enqueue(repo, j1);
      await storage.loads.enqueue(repo, j2);

      const claimed1 = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'dead-worker', now: t0, leaseMs: 1_000 });
      assert.equal(claimed1?.job.id, j1.id);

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

      // Until it runs out, no one else has the load
      const during = new Date(t0.getTime() + 4_999);
      assert.equal(await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'live-worker', now: during, leaseMs: 30_000 }), null);

      // Once it has, the next worker is given j1, still running and as it was,
      // and the store says nothing of how it ended.
      const tAfter = new Date(t0.getTime() + 6_000);
      const handed = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'live-worker', now: tAfter, leaseMs: 30_000 });
      assert.equal(handed?.left, true, 'handed over, not to be run');
      assert.ok(jobEqual(handed!.job, {
        ...withExec, leaseOwner: some('live-worker'), leaseUntil: some(new Date(tAfter.getTime() + 30_000)),
      }), 'the load as the worker before it left it');
      const stored = await storage.loads.get(repo, WS, j1.id);
      assert.ok(stored !== null && jobEqual(stored, handed!.job));

      // The worker before, waking up late, has no more say in it.
      const landed = ending(variant('committed', { commitHash: 'c'.repeat(64), stateHash: 'd'.repeat(64), cached: false }));
      assert.equal(await storage.loads.heartbeat(repo, WS, j1.id, 'dead-worker', new Date(tAfter.getTime() + 60_000)), null);
      assert.equal(await storage.loads.recordExecution(repo, WS, j1.id, 'dead-worker', execRef), null);
      assert.equal(await storage.loads.finish(repo, WS, j1.id, 'dead-worker', landed), null, 'the worker before cannot end it');

      // The source waits for the worker that has it, whose lease runs out in
      // turn, and j2 runs once one has ended it.
      const claim = (owner: string, now: Date) => storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner, now, leaseMs: 30_000 });
      assert.equal(await claim('third-worker', tAfter), null, 'one worker at a time has it');
      const later = new Date(tAfter.getTime() + 30_000);
      const again = await claim('third-worker', later);
      assert.ok(again?.left === true && again.job.id === j1.id, 'handed over again');
      assert.equal(await storage.loads.finish(repo, WS, j1.id, 'live-worker', landed), null);
      assert.equal((await storage.loads.finish(repo, WS, j1.id, 'third-worker', landed))?.state.type, 'committed');
      const claimed2 = await claim('third-worker', later);
      assert.ok(claimed2?.left === false && claimed2.job.id === j2.id, 'the next load runs once it has ended');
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
      assert.equal(claimed?.job.id, j2.id, 'queued cancellation unblocks next load immediately');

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

    it('lists the last sent first with pagination and record/source/state filters', async (t) => {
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
      assert.equal(claimed?.job.id, live.id);
      await storage.loads.finish(repo, WS, live.id, 'w1', ending(variant('committed', { commitHash: '4'.repeat(64), stateHash: '5'.repeat(64), cached: false })));

      const claimed2 = await storage.loads.claimNext(repo, WS, 'orders', 'erp', { owner: 'w1', now: new Date(), leaseMs: 30_000 });
      assert.equal(claimed2?.job.id, done.id, 'expired load skipped by claimNext');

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

    it('fails every read that meets a stored load it cannot decode, naming it, and removes it for no reason of its own', async (t) => {
      const { storage, repo } = await setup(t);
      await workspaceCreate(storage, repo, WS);
      await workspaceCreate(storage, repo, 'other-ws');
      const broken = queued(WS, { source: 'wms' });
      const behind = queued(WS, { deliveryHash: '1'.repeat(64) });
      const elsewhere = queued('other-ws');
      for (const job of [broken, behind, elsewhere]) await storage.loads.enqueue(repo, job);
      const bytes = new TextEncoder().encode('not a load');
      const stored = async () => {
        const found = (await storage.loads.readStored(repo)).find(({ id }) => id === broken.id);
        assert.ok(found !== undefined, 'the store holds it still');
        return found;
      };
      await (await stored()).replace(bytes);

      const named = (err: unknown): boolean => err instanceof RecordLoadCorruptError && err.workspace === WS && err.id === broken.id
        && err.message.includes(broken.id) && err.message.includes(WS);
      const claim = (workspace: string) => storage.loads.claimNext(repo, workspace, 'orders', 'erp', { owner: 'w', now: new Date(), leaseMs: 30_000 });
      await assert.rejects(storage.loads.get(repo, WS, broken.id), named);
      await assert.rejects(claim(WS), named, 'a claim runs no load past it, though it is another source\'s: only its bytes say whose it is');
      await assert.rejects(storage.loads.list(repo, WS, { limit: 10 }), named);
      await assert.rejects(storage.loads.enqueue(repo, queued(WS)), named);
      await assert.rejects(collectAllRoots(storage.repos, repo), named, 'gc sweeps nothing while it cannot tell what the load names');
      await storage.repos.gcSweepBackend(repo, new Set(), { minAge: 0, dryRun: false, held: true });
      const kept = await (await stored()).read();
      assert.deepEqual(kept === null ? null : Uint8Array.from(kept), bytes);

      // It holds up its own workspace alone, and its load reads by its id
      assert.equal((await storage.loads.get(repo, WS, behind.id))?.state.type, 'queued');
      assert.equal((await claim('other-ws'))?.job.id, elsewhere.id);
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
