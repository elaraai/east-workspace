/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The batch reads' bodies and answers: each a beast2 value of its type, which
 * decodes as it was encoded, and a body of another batch's type is refused.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeBeast2For, encodeBeast2For, equalFor, none, some, variant, type EastType, type ValueTypeOf } from '@elaraai/east';
import {
  DatasetFindKeysAnswerType, DatasetFindKeysRequestType, DatasetPlaceRequestType, DatasetPlaceAnswerType, DatasetRowsRequestType,
  DatasetRunsRequestType, DatasetWithinAnswerType, DatasetWithinRequestType,
} from './dataset-batch.js';

/** Encodes a value, decodes it again, and holds the two equal as East decides. */
function roundTrips<T extends EastType>(type: T, value: ValueTypeOf<T>, what: string): void {
  const bytes = encodeBeast2For(type)(value);
  assert.ok(equalFor(type)(decodeBeast2For(type)(bytes), value), what);
}

describe('the batch reads\' bodies and answers', () => {
  it('a body of each batch decodes as it was encoded', () => {
    roundTrips(DatasetFindKeysRequestType, {
      queries: [
        { key: some('"a"'), prefix: none, fields: none, from: none, to: none },
        { key: none, prefix: some('p'), fields: some(['"x"', '3']), from: none, to: none },
        { key: none, prefix: none, fields: none, from: some(['.step (key="lines", rest=.end)', '2026-05-10T00:00:00.000']), to: some(['.step (key="lines", rest=.end)']) },
        { key: none, prefix: none, fields: none, from: none, to: some([]) },
      ],
    }, 'key searches, each form');
    roundTrips(DatasetRowsRequestType, variant('keys', ['"p-1"', '"p-2"']), 'rows by key');
    roundTrips(DatasetRowsRequestType, variant('keysOf', {
      path: [variant('field', 'records'), variant('field', 'plans')], index: 'by_status', hash: 'a'.repeat(64),
      runs: [{ row: 0n, count: 10n }, { row: 100n, count: 1n }],
    }), 'rows by runs');
    roundTrips(DatasetRunsRequestType, { runs: [{ row: 5n, count: 2n }] }, 'runs');
    roundTrips(DatasetPlaceRequestType, { index: 'by_due', runs: [{ row: 0n, count: 400n }], offset: some(20n), limit: none }, 'a placement');
    roundTrips(DatasetWithinRequestType, { index: 'by_status', runs: [], keys: ['(ik=(status="late", week=1), k="p-000001")'] }, 'a membership read');
  });

  it('an answer of each batch that declares its own decodes as it was encoded', () => {
    roundTrips(DatasetFindKeysAnswerType, [{ found: true, row: 5200n, count: 400n }, { found: false, row: 43n, count: 0n }], 'key searches\' answers');
    roundTrips(DatasetPlaceAnswerType, { segments: [{ segment: 3n, offset: 3000n, count: 1000n, rows: 12n }], placed: 12n }, 'a placement\'s');
    roundTrips(DatasetWithinAnswerType, [true, false, true], 'a membership read\'s');
  });

  it('a body of one batch\'s type is refused as another\'s', () => {
    const runs = encodeBeast2For(DatasetRunsRequestType)({ runs: [] });
    assert.throws(() => decodeBeast2For(DatasetFindKeysRequestType)(runs));
    assert.throws(() => decodeBeast2For(DatasetWithinRequestType)(encodeBeast2For(DatasetPlaceRequestType)({ index: 'x', runs: [], offset: none, limit: none })));
  });

  it('a batch whose literals repeat travels in a fraction of its logical size', () => {
    // A window's searches: the leading bounds every search shares, the last differing.
    const lead = ['.step (key="lines", rest=.step (key="occupancy", rest=.end))', '.finishing', '.step (key=.lines .kind "Kind 1", rest=.end)', '.items', '.day'];
    const value = {
      queries: Array.from({ length: 4000 }, (_, i) => ({
        key: none, prefix: none, fields: none,
        from: some([...lead, `2026-05-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00.000`]),
        to: some([...lead, `2026-12-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00.000`]),
      })),
    };
    const deflated = encodeBeast2For(DatasetFindKeysRequestType)(value);
    const raw = encodeBeast2For(DatasetFindKeysRequestType, { codec: 'none' })(value);
    assert.ok(deflated.byteLength * 20 < raw.byteLength, `deflated ${deflated.byteLength} bytes of ${raw.byteLength}`);
  });
});
