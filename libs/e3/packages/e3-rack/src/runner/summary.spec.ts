/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { ranLocally, type RackPlacementEvent } from '../protocol/placement.js';
import { RackTally, describeRackSummary } from './summary.js';

const task = { taskName: 'train', role: 'task' as const };
const unit = { taskName: 'score', role: 'unit' as const };
const call = { taskName: 'fn:fit', role: 'call' as const };
const retry = { transfer: 'input' as const, attempt: 2, of: 5, cause: 'connection reset' };

it('counts a run\'s placements into its summary, each run of a session on its own', () => {
  const tally = new RackTally();
  const events: RackPlacementEvent[] = [
    { kind: 'placed', ...task, where: 'rack', rackLabel: 'rack-a', leaseId: 'a' },
    ...Array.from({ length: 3 }, (_, n): RackPlacementEvent => ({ kind: 'placed', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: `u${n}` })),
    { kind: 'placed', ...unit, where: 'rack', rackLabel: 'rack-b', leaseId: 'b' },
    { kind: 'placed', ...call, where: 'rack', rackLabel: 'rack-b', leaseId: 'c' },
    { kind: 'retried', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'u0', retry },
    { kind: 'retried', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'u0', retry: { ...retry, attempt: 3 } },
    // Two leases queued with no room for them, one of which a rack then claimed 38.4 s on.
    { kind: 'waiting', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'w0', needs: { kind: 'unit', cores: 1, memoryBytes: 1024, gpu: false }, free: { cores: 0, memoryBytes: 512, gpus: 0 } },
    { kind: 'waiting', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'w1', needs: { kind: 'unit', cores: 1, memoryBytes: 1024, gpu: false } },
    { kind: 'placed', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'w0', waitedMs: 38_400 },
    // A unit its rack stopped at its cap, which ran again, claimed by another
    // rack the second time: one unit, counted where it was first claimed;
    // and a whole task, which did not run again.
    { kind: 'outgrew', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'u1', capBytes: 1024, againBytes: 1536 },
    { kind: 'placed', ...unit, where: 'rack', rackLabel: 'rack-b', leaseId: 'u1-again', waitedMs: 1_000, again: true },
    { kind: 'outgrew', ...task, where: 'rack', rackLabel: 'rack-a', leaseId: 'a', capBytes: 4096 },
    // A rack's work this machine ran after all, each way it can come to that.
    { kind: 'placed', ...unit, where: 'local', reason: 'fallback:input-transfer-failed: connection reset', detail: { code: 'input-transfer-failed', attempts: 5, cause: 'connection reset' } },
    { kind: 'placed', ...task, where: 'local', reason: 'spill' },
    { kind: 'placed', ...task, where: 'local', reason: 'no-rack-for-tier:py' },
    { kind: 'placed', ...task, where: 'local', reason: 'fallback:rack-unavailable' },
    // Work that was never a rack's is not counted.
    { kind: 'placed', ...task, where: 'local', reason: 'not-selected' },
    { kind: 'placed', ...task, where: 'local', reason: 'hub-unreachable' },
  ];
  for (const event of events) tally.add(event);
  assert.deepEqual(events.map(ranLocally), [false, false, false, false, false, false, false, false, false, false, false, false, false, false, true, true, true, true, false, false]);
  const summary = tally.take();
  assert.deepEqual(summary, { placed: [{ rackLabel: 'rack-a', tasks: 1, units: 4, calls: 0 }, { rackLabel: 'rack-b', tasks: 0, units: 1, calls: 1 }],
    waited: 2, longestWaitMs: 38_400, ranAgain: 1, transfersRetried: 2, ranLocally: 4 });
  assert.equal(describeRackSummary(summary),
    'Rack summary: 1 task and 4 units on rack-a · 1 unit and 1 call on rack-b · 2 waited for capacity (longest 38 s) · 1 ran again · 2 transfers retried · 4 ran locally');
  // The next run of the same session starts from nothing.
  assert.deepEqual(tally.take(), { placed: [], waited: 0, longestWaitMs: 0, ranAgain: 0, transfersRetried: 0, ranLocally: 0 });
});

it('peeks at what was counted since the last take without taking it', () => {
  const tally = new RackTally();
  tally.add({ kind: 'placed', ...task, where: 'rack', rackLabel: 'rack-a', leaseId: 'a' });
  const counted = { placed: [{ rackLabel: 'rack-a', tasks: 1, units: 0, calls: 0 }], waited: 0, longestWaitMs: 0, ranAgain: 0, transfersRetried: 0, ranLocally: 0 };
  assert.deepEqual(tally.peek(), counted);
  assert.deepEqual(tally.peek(), counted, 'a peek leaves the count as it was');
  tally.add({ kind: 'placed', ...task, where: 'local', reason: 'spill' });
  assert.deepEqual(tally.take(), { ...counted, ranLocally: 1 });
  assert.deepEqual(tally.peek(), { placed: [], waited: 0, longestWaitMs: 0, ranAgain: 0, transfersRetried: 0, ranLocally: 0 });
});

it('says nothing of a run none of whose work went to a rack or came back from one', () => {
  const none = { placed: [], waited: 0, longestWaitMs: 0, ranAgain: 0, transfersRetried: 0, ranLocally: 0 };
  assert.equal(describeRackSummary(none), undefined);
  assert.equal(describeRackSummary({ ...none, ranLocally: 2 }), 'Rack summary: nothing ran on a rack · 0 waited for capacity · 0 ran again · 0 transfers retried · 2 ran locally');
  assert.equal(describeRackSummary({ ...none, placed: [{ rackLabel: 'rack-a', tasks: 2, units: 0, calls: 0 }], transfersRetried: 1 }),
    'Rack summary: 2 tasks on rack-a · 0 waited for capacity · 0 ran again · 1 transfer retried · 0 ran locally');
});
