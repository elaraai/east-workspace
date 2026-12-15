/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { none, some, variant } from '@elaraai/east';
import { atomicWriteFile } from '@elaraai/e3-core';
import type { CapacitySnapshot } from '../protocol/control.js';
import type { RackPlacementEvent } from '../protocol/placement.js';
import { decodePlacementRecord, type RackPlacementRecord } from '../protocol/placement-record.js';
import { E3_RACK_VERSION } from '../version.js';
import type { SnapshotRack } from './capacity.js';
import { PLACEMENT_REFRESH_MS, PLACEMENT_WRITE_GAP_MS, RackPlacementBoard, RackPlacementRecorder, type PlacementRecorderClock } from './placement-record.js';
import { RackTally } from './summary.js';

const GiB = 1024 ** 3;
const AT = new Date('2026-11-30T10:00:00.000Z');
const LATER = new Date('2026-11-30T10:00:30.000Z');
const owner = { pid: 4242n, pidStartTime: 1234n, bootId: 'boot' };
const meta = { runId: 'run-1', workspace: 'main', owner, final: false, at: AT };

/** A healthy rack of a snapshot: one that admits by its resources, or, given none, by its slots. */
function rack(label: string, overrides: Partial<SnapshotRack> = {}): SnapshotRack {
  return { rackId: label, label, tiers: ['node'], capacity: 4n, busy: 1n, healthy: true, bundledE3: some(E3_RACK_VERSION),
    pendingApproval: false, reported: true, features: ['resources'], target: none, problem: none,
    resources: some(allOfRackA), free: some(freeOfRackA), tierManifests: [], ...overrides };
}

/** All `rack()` has, and what of it is free. */
const allOfRackA = { cores: 16n, memoryBytes: BigInt(64 * GiB), gpus: 0n };
const freeOfRackA = { cores: 3n, memoryBytes: BigInt(6 * GiB), gpus: 0n };

/** A snapshot of the racks, the run's leases a rack holds now being `claimed`. */
function snapshot(racks: SnapshotRack[], claimed = 0n): CapacitySnapshot {
  return { racks, queued: 0n, mine: { pending: 0n, claimed } };
}

const task = (taskName: string) => ({ taskName, role: 'task' as const });
const unit = (taskName: string) => ({ taskName, role: 'unit' as const });
const needs = { kind: 'task' as const, cores: 4, memoryBytes: 8 * GiB, gpu: false };
const unitNeeds = { kind: 'unit' as const, cores: 1, memoryBytes: 3 * GiB, reserveBytes: 2 * GiB, gpu: false };

/** The tasks of the board's record, each by its name. */
function tasksOf(board: RackPlacementBoard): RackPlacementRecord['tasks'] {
  return board.record(meta, snapshot([])).tasks;
}

describe('the placement board', () => {
  it('puts a task a rack claims on that rack, since its claim', () => {
    const board = new RackPlacementBoard();
    board.add({ kind: 'placed', ...task('train'), where: 'rack', rackLabel: 'rack-a', leaseId: 'l1', needs }, AT);
    assert.deepEqual(tasksOf(board), [{ task: 'train', where: variant('rack', { rack: 'rack-a', since: AT }), units: none }]);
  });

  it('has a task whose lease waits queued, asking its cores and what it reserves, with what the rack has free; a claim of the lease puts it on the rack', () => {
    const board = new RackPlacementBoard();
    board.add({ kind: 'waiting', ...task('optimise'), where: 'rack', rackLabel: 'rack-a', leaseId: 'l2', needs: { ...needs, reserveBytes: 6 * GiB },
      free: { cores: 3, memoryBytes: 6 * GiB, gpus: 0 } }, AT);
    assert.deepEqual(tasksOf(board), [{ task: 'optimise', units: none, where: variant('queued', { rack: 'rack-a', cores: 4n, memory: BigInt(6 * GiB), gpu: false,
      free: some({ cores: 3n, memoryBytes: BigInt(6 * GiB), gpus: 0n }), since: AT }) }]);
    // A rack that admits by its slots says nothing free
    const slots = new RackPlacementBoard();
    slots.add({ kind: 'waiting', ...task('optimise'), where: 'rack', rackLabel: 'rack-b', leaseId: 'l2', needs }, AT);
    const [queued] = tasksOf(slots);
    assert(queued?.where.type === 'queued');
    assert.deepEqual([queued.where.value.memory, queued.where.value.free], [BigInt(8 * GiB), none], 'a lease that reserves nothing apart reserves its cap');
    board.add({ kind: 'placed', ...task('optimise'), where: 'rack', rackLabel: 'rack-a', leaseId: 'l2', needs, waitedMs: 30_000 }, LATER);
    assert.deepEqual(tasksOf(board), [{ task: 'optimise', where: variant('rack', { rack: 'rack-a', since: LATER }), units: none }]);
  });

  it('has a rack\'s task this machine runs after all fallen back, by its reason less `fallback:`; work never a rack\'s has no entry', () => {
    const board = new RackPlacementBoard();
    board.add({ kind: 'waiting', ...task('score'), where: 'rack', rackLabel: 'rack-a', leaseId: 'l3', needs }, AT);
    board.add({ kind: 'placed', ...task('score'), where: 'local', reason: 'fallback:input-transfer-failed: connection reset',
      detail: { code: 'input-transfer-failed', attempts: 5, cause: 'connection reset' }, leaseId: 'l3' }, LATER);
    board.add({ kind: 'placed', ...task('spilled'), where: 'local', reason: 'spill' }, LATER);
    board.add({ kind: 'placed', ...task('features'), where: 'local', reason: 'not-selected' }, LATER);
    // A task the board held whose work then runs here as no rack's has none either
    board.add({ kind: 'placed', ...task('report'), where: 'rack', rackLabel: 'rack-a', leaseId: 'l4' }, AT);
    board.add({ kind: 'placed', ...task('report'), where: 'local', reason: 'hub-unreachable' }, LATER);
    assert.deepEqual(tasksOf(board), [
      { task: 'score', where: variant('fell_back', { reason: 'input-transfer-failed: connection reset' }), units: none },
      { task: 'spilled', where: variant('fell_back', { reason: 'spill' }), units: none },
    ]);
  });

  it('counts a split task\'s units: on a rack once though leased again, waiting while their leases wait, and run here after a rack', () => {
    const board = new RackPlacementBoard();
    const wait = (leaseId: string): RackPlacementEvent => ({ kind: 'waiting', ...unit('forecast'), where: 'rack', rackLabel: 'rack-a', leaseId, needs: unitNeeds });
    const claim = (leaseId: string, again = false): RackPlacementEvent => ({ kind: 'placed', ...unit('forecast'), where: 'rack', rackLabel: 'rack-a', leaseId, ...(again && { again: true as const }) });
    // Waiting alone, the task waits
    board.add(wait('u1'), AT);
    board.add(wait('u2'), AT);
    let [entry] = tasksOf(board);
    assert.deepEqual([entry?.where.type, entry?.units], ['queued', some({ rack: 0n, queued: 2n, fellBack: 0n })]);
    // One claimed, and one leased again after its cap stopped it: one unit on the rack
    board.add(claim('u1'), LATER);
    board.add({ kind: 'outgrew', ...unit('forecast'), where: 'rack', rackLabel: 'rack-a', leaseId: 'u1', capBytes: 3 * GiB, againBytes: 4.5 * GiB }, LATER);
    board.add(claim('u1-again', true), LATER);
    // The other leaves its lease, and runs here after the rack
    board.add({ kind: 'placed', ...unit('forecast'), where: 'local', reason: 'fallback:not-claimed', leaseId: 'u2' }, LATER);
    // A spill queues no lease: it closes no wait, and is counted
    board.add({ kind: 'placed', ...unit('forecast'), where: 'local', reason: 'spill' }, LATER);
    board.add(wait('u3'), LATER);
    [entry] = tasksOf(board);
    assert.deepEqual(entry, { task: 'forecast', where: variant('rack', { rack: 'rack-a', since: LATER }), units: some({ rack: 1n, queued: 1n, fellBack: 2n }) });
    // A unit that leaves its lease as no rack's work closes its wait, and is not counted
    board.add({ kind: 'placed', ...unit('forecast'), where: 'local', reason: 'merges-local', leaseId: 'u3' }, LATER);
    assert.deepEqual(tasksOf(board)[0]?.units, some({ rack: 1n, queued: 0n, fellBack: 2n }));
    // Of units that only fell back, the task fell back
    const back = new RackPlacementBoard();
    back.add({ kind: 'placed', ...unit('scan'), where: 'local', reason: 'fetch-bound', fetch: { bytes: 1, fetchMs: 2, ranMs: 1, measured: true } }, AT);
    assert.deepEqual(tasksOf(back), [{ task: 'scan', where: variant('fell_back', { reason: 'fetch-bound' }), units: some({ rack: 0n, queued: 0n, fellBack: 1n }) }]);
    // Replaced leases close their original waits when the replacement is claimed or falls back locally
    const replaced = new RackPlacementBoard();
    replaced.add(wait('r1'), AT);
    replaced.add({ kind: 'placed', ...unit('forecast'), where: 'rack', rackLabel: 'rack-a', leaseId: 'r2', replacedLeaseIds: ['r1'] }, LATER);
    replaced.add(wait('r3'), AT);
    replaced.add({ kind: 'placed', ...unit('forecast'), where: 'local', reason: 'spill', replacedLeaseIds: ['r3'] }, LATER);
    assert.deepEqual(tasksOf(replaced)[0]?.units, some({ rack: 1n, queued: 0n, fellBack: 1n }));
  });

  it('changes no entry for a cap\'s stop, a host\'s stop or a transfer\'s retry, and none for a call', () => {
    const board = new RackPlacementBoard();
    board.add({ kind: 'placed', ...task('train'), where: 'rack', rackLabel: 'rack-a', leaseId: 'l1' }, AT);
    const before = tasksOf(board);
    board.add({ kind: 'outgrew', ...task('train'), where: 'rack', rackLabel: 'rack-a', leaseId: 'l1', capBytes: GiB }, LATER);
    board.add({ kind: 'stopped', ...task('train'), where: 'rack', rackLabel: 'rack-a', leaseId: 'l1', peakBytes: GiB, againBytes: GiB }, LATER);
    board.add({ kind: 'retried', ...task('train'), where: 'rack', rackLabel: 'rack-a', leaseId: 'l1', retry: { transfer: 'input', attempt: 2, of: 5, cause: 'reset' } }, LATER);
    board.add({ kind: 'placed', taskName: 'fn:score', role: 'call', where: 'rack', rackLabel: 'rack-a', leaseId: 'c1' }, LATER);
    assert.deepEqual(tasksOf(board), before);
  });

  it('lists only the compatible racks of the snapshot: one that admits by its resources by them, one that admits by its slots by its slots', () => {
    const board = new RackPlacementBoard();
    const record = board.record(meta, snapshot([
      rack('rack-a'),
      rack('rack-b', { resources: none, free: none, capacity: 2n, busy: 1n }),
      rack('rack-c', { healthy: false }),
      rack('rack-d', { pendingApproval: true }),
    ], 6n));
    assert.deepEqual(record.racks, [
      { label: 'rack-a', resources: some({ total: allOfRackA, free: freeOfRackA }), slots: { total: 4n, busy: 1n } },
      { label: 'rack-b', resources: none, slots: { total: 2n, busy: 1n } },
    ]);
    assert.equal(record.claimed, 6n, 'the run\'s leases a rack holds now');
    assert.deepEqual([record.runId, record.workspace, record.owner, record.final, record.at], ['run-1', 'main', owner, false, AT]);
  });

  it('sums the run up as the run\'s own tally does, from the same events', () => {
    const events: RackPlacementEvent[] = [
      { kind: 'placed', ...task('train'), where: 'rack', rackLabel: 'rack-a', leaseId: 'a' },
      { kind: 'waiting', ...unit('forecast'), where: 'rack', rackLabel: 'rack-a', leaseId: 'w', needs: unitNeeds },
      { kind: 'placed', ...unit('forecast'), where: 'rack', rackLabel: 'rack-a', leaseId: 'w', waitedMs: 38_400 },
      { kind: 'outgrew', ...unit('forecast'), where: 'rack', rackLabel: 'rack-a', leaseId: 'w', capBytes: GiB, againBytes: 1.5 * GiB },
      { kind: 'placed', ...unit('forecast'), where: 'rack', rackLabel: 'rack-b', leaseId: 'w2', again: true },
      { kind: 'retried', ...task('train'), where: 'rack', rackLabel: 'rack-a', leaseId: 'a', retry: { transfer: 'input', attempt: 2, of: 5, cause: 'reset' } },
      { kind: 'placed', ...task('score'), where: 'local', reason: 'spill' },
      { kind: 'placed', taskName: 'fn:fit', role: 'call', where: 'rack', rackLabel: 'rack-b', leaseId: 'c' },
    ];
    const board = new RackPlacementBoard();
    const tally = new RackTally();
    for (const event of events) { board.add(event, AT); tally.add(event); }
    const expected = tally.take();
    assert.deepEqual(board.record(meta, snapshot([])).summary, {
      placed: expected.placed.map((rack) => ({ rackLabel: rack.rackLabel, tasks: BigInt(rack.tasks), units: BigInt(rack.units), calls: BigInt(rack.calls) })),
      waited: BigInt(expected.waited), longestWaitMs: BigInt(expected.longestWaitMs), ranAgain: BigInt(expected.ranAgain),
      transfersRetried: BigInt(expected.transfersRetried), ranLocally: BigInt(expected.ranLocally),
    });
    assert.deepEqual(expected, { placed: [{ rackLabel: 'rack-a', tasks: 1, units: 1, calls: 0 }, { rackLabel: 'rack-b', tasks: 0, units: 0, calls: 1 }],
      waited: 1, longestWaitMs: 38_400, ranAgain: 1, transfersRetried: 1, ranLocally: 1 });
  });
});

/** Timers a test advances, each due timer fired in turn with the promises it starts settled. */
function fakeClock(): PlacementRecorderClock & { advance(ms: number): Promise<void> } {
  let now = 1_000_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); };
  return {
    now: () => now,
    setTimeout(fn, ms) { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout(handle) { timers.delete(handle as number); },
    async advance(ms) {
      const target = now + ms;
      await settle();
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        await settle();
      }
      now = target;
    },
  };
}

describe('the placement recorder', () => {
  const dirs: string[] = [];
  afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

  /** A recorder over a board, on a fake clock, whose writes are kept decoded rather than written. */
  function recorderOf(options: { write?: (bytes: Uint8Array) => Promise<void>; racks?: SnapshotRack[] } = {}) {
    const clock = fakeClock();
    const board = new RackPlacementBoard();
    const written: Array<{ at: number; record: RackPlacementRecord }> = [];
    const logged: string[] = [];
    const recorder = new RackPlacementRecorder({ repoPath: '/repo', workspace: 'main', board, capacity: () => snapshot(options.racks ?? [rack('rack-a')], 1n),
      clock, owner: () => Promise.resolve(owner), log: (line) => { logged.push(line); },
      write: async (_file, bytes) => {
        await options.write?.(bytes);
        written.push({ at: clock.now(), record: decodePlacementRecord(bytes)! });
      } });
    const place = (n: number) => board.add({ kind: 'placed', ...unit('forecast'), where: 'rack', rackLabel: 'rack-a', leaseId: `u${n}` }, new Date(clock.now()));
    return { clock, board, recorder, written, logged, place };
  }

  it('writes nothing before the run\'s id is known, and the placements made before it in its first write', async () => {
    const { clock, recorder, written, place } = recorderOf();
    assert.equal(recorder.file, join('/repo', 'rack', 'placement', 'main.beast2'));
    place(1); recorder.changed();
    await clock.advance(10_000);
    place(2); recorder.changed();
    await clock.advance(10_000);
    assert.equal(written.length, 0, 'nothing before start');
    recorder.start('run-1');
    await clock.advance(0);
    assert.equal(written.length, 1);
    assert.deepEqual([written[0]!.record.runId, written[0]!.record.final, written[0]!.record.tasks[0]?.units], ['run-1', false, some({ rack: 2n, queued: 0n, fellBack: 0n })]);
    await recorder.close();
  });

  it('writes at most every half second however many placements, the changes between two writes in one', async () => {
    const { clock, recorder, written, place } = recorderOf();
    const start = clock.now();
    recorder.start('run-1');
    for (let n = 0; n < 1_000; n++) {
      await clock.advance(1);
      place(n);
      recorder.changed();
    }
    const within = written.filter((write) => write.at <= start + 1_000);
    assert.ok(within.length <= 3, `${within.length} writes in a second`);
    assert.deepEqual(within.map((write) => write.at - start), [0, PLACEMENT_WRITE_GAP_MS, 2 * PLACEMENT_WRITE_GAP_MS]);
    // The last write holds every placement made before it
    await clock.advance(PLACEMENT_WRITE_GAP_MS);
    assert.deepEqual(written.at(-1)?.record.tasks[0]?.units, some({ rack: 1_000n, queued: 0n, fellBack: 0n }));
    await recorder.close();
  });

  it('writes every five seconds while nothing changes, so the racks\' capacity follows the session', async () => {
    const { clock, recorder, written } = recorderOf();
    const start = clock.now();
    recorder.start('run-1');
    await clock.advance(20_000);
    assert.deepEqual(written.map((write) => write.at - start), [0, 1, 2, 3, 4].map((n) => n * PLACEMENT_REFRESH_MS));
    assert.deepEqual(written[0]!.record.racks, [{ label: 'rack-a', resources: some({ total: allOfRackA, free: freeOfRackA }), slots: { total: 4n, busy: 1n } }]);
    await recorder.close();
  });

  it('closes by waiting for the write under way, then writing once, final, and nothing after', async () => {
    let release: (() => void) | undefined;
    let held = 0;
    const { clock, recorder, written, place } = recorderOf({ write: () => held++ === 1 ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve() });
    recorder.start('run-1');
    await clock.advance(0);
    place(1); recorder.changed();
    await clock.advance(PLACEMENT_WRITE_GAP_MS);
    assert(release !== undefined, 'the second write is under way');
    let closed = false;
    const closing = recorder.close().then(() => { closed = true; });
    await clock.advance(0);
    assert.equal(closed, false, 'close waits for the write under way');
    assert.equal(written.length, 1);
    release();
    await closing;
    assert.deepEqual(written.map((write) => write.record.final), [false, false, true]);
    await clock.advance(60_000);
    place(2); recorder.changed(); recorder.start('run-2');
    await clock.advance(60_000);
    assert.equal(written.length, 3, 'nothing after close');
    await recorder.close();
    assert.equal(written.length, 3, 'a second close writes nothing');
  });

  it('tells a write that fails once, never fails the run, and tries the next', async () => {
    let failures = 2;
    const { clock, recorder, written, logged, place } = recorderOf({ write: () => failures-- > 0 ? Promise.reject(new Error('disk full')) : Promise.resolve() });
    recorder.start('run-1');
    await clock.advance(0);
    place(1); recorder.changed();
    await clock.advance(PLACEMENT_WRITE_GAP_MS);
    assert.equal(written.length, 0);
    assert.deepEqual(logged, [`Rack placement record not written (${join('/repo', 'rack', 'placement', 'main.beast2')}): disk full`], 'told once for two failures');
    place(2); recorder.changed();
    await clock.advance(PLACEMENT_WRITE_GAP_MS);
    assert.equal(written.length, 1, 'the next write is tried, and lands');
    await recorder.close();
    assert.equal(logged.length, 1);
  });

  it('writes a file that decodes as the run\'s record, final once it closes, first removing what a killed writer of the same record left staged', async () => {
    const repoPath = await mkdtemp(join(tmpdir(), 'e3-placement-'));
    dirs.push(repoPath);
    const dir = join(repoPath, 'rack', 'placement');
    // A writer of main's record killed between its write and its rename, and another workspace's stage and record
    await atomicWriteFile(join(dir, 'main.beast2.k1ll3d00.partial'), 'cut short');
    await atomicWriteFile(join(dir, 'other.beast2.0th3r000.partial'), 'another workspace\'s');
    await atomicWriteFile(join(dir, 'other.beast2'), 'another workspace\'s record');
    const board = new RackPlacementBoard();
    const recorder = new RackPlacementRecorder({ repoPath, workspace: 'main', board, capacity: () => snapshot([rack('rack-a')], 1n) });
    board.add({ kind: 'placed', ...task('train'), where: 'rack', rackLabel: 'rack-a', leaseId: 'l1' }, AT);
    recorder.start('run-1');
    await recorder.close();
    const record = decodePlacementRecord(await readFile(join(dir, 'main.beast2')));
    assert(record !== null);
    assert.deepEqual([record.runId, record.workspace, record.final, record.tasks], ['run-1', 'main', true, [{ task: 'train', where: variant('rack', { rack: 'rack-a', since: AT }), units: none }]]);
    assert.equal(record.owner.pid, BigInt(process.pid), 'this process runs the run');
    assert.deepEqual((await readdir(dir)).sort(), ['main.beast2', 'other.beast2', 'other.beast2.0th3r000.partial'], 'its own record\'s stage removed, nothing else');
  });
});
