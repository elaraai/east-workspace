/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { encodeBeast2For, none, some, variant } from '@elaraai/east';
import { DEFAULT_RACK_POLICY, RackPolicyType } from '../routing/policy.js';
import { PLACEMENT_RECORD_DIR, decodePlacementRecord, encodePlacementRecord, placementRecordFile, type RackPlacementRecord } from './placement-record.js';

const at = new Date('2026-11-30T10:00:00.000Z');

/** A record of a run with a task on a rack, one queued, a split task's units and one fallen back. */
const record: RackPlacementRecord = {
  runId: 'run-1', workspace: 'main', owner: { pid: 4242n, pidStartTime: 1234n, bootId: 'boot' }, final: false, at,
  racks: [
    { label: 'rack-a', resources: some({ total: { cores: 16n, memoryBytes: 64n * 1024n ** 3n, gpus: 0n }, free: { cores: 3n, memoryBytes: 6n * 1024n ** 3n, gpus: 0n } }),
      slots: { total: 4n, busy: 2n } },
    { label: 'rack-b', resources: none, slots: { total: 2n, busy: 1n } },
  ],
  claimed: 6n,
  tasks: [
    { task: 'train', where: variant('rack', { rack: 'rack-a', since: at }), units: none },
    { task: 'optimise', where: variant('queued', { rack: 'rack-a', cores: 4n, memory: 8n * 1024n ** 3n, gpu: false,
      free: some({ cores: 3n, memoryBytes: 6n * 1024n ** 3n, gpus: 0n }), since: at }), units: none },
    { task: 'forecast', where: variant('rack', { rack: 'rack-a', since: at }), units: some({ rack: 5n, queued: 1n, fellBack: 0n }) },
    { task: 'score', where: variant('fell_back', { reason: 'input-transfer-failed: connection reset' }), units: none },
  ],
  summary: { placed: [{ rackLabel: 'rack-a', tasks: 1n, units: 5n, calls: 0n }], waited: 2n, longestWaitMs: 38_400n, ranAgain: 0n, transfersRetried: 0n, ranLocally: 1n },
};

it('names a workspace\'s record file under the repository\'s rack directory', () => {
  assert.deepEqual([...PLACEMENT_RECORD_DIR, placementRecordFile('main')], ['rack', 'placement', 'main.beast2']);
});

it('decodes the record it encodes', () => {
  assert.deepEqual(decodePlacementRecord(encodePlacementRecord(record)), record);
  assert.deepEqual(decodePlacementRecord(encodePlacementRecord({ ...record, final: true, tasks: [], racks: [] })), { ...record, final: true, tasks: [], racks: [] });
});

it('answers null, and never throws, for the bytes of any other type and for bytes that are no beast2', () => {
  assert.equal(decodePlacementRecord(encodeBeast2For(RackPolicyType)(DEFAULT_RACK_POLICY)), null, 'the rack policy\'s file');
  assert.equal(decodePlacementRecord(new TextEncoder().encode('not a record')), null);
  assert.equal(decodePlacementRecord(new Uint8Array()), null, 'an empty file');
  // A record cut short, as a write a reader raced would leave it were it not renamed whole
  const bytes = encodePlacementRecord(record);
  assert.equal(decodePlacementRecord(bytes.subarray(0, bytes.length >> 1)), null);
});
