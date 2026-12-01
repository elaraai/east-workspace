/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The batch reads' bodies and answers: each a beast2 value of its type, which
 * decodes as it was encoded, and a body of another batch's type is refused.
 * The one decode of a body the route and a host share refuses a body past the
 * cap once inflated, and one that is no beast2 of its batch's type, each in
 * its own words.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeBeast2For, encodeBeast2For, equalFor, none, some, variant, type EastType, type ValueTypeOf } from '@elaraai/east';
import {
  DATASET_BATCH_BODY_MAX, DatasetBatchBodyError, decodeDatasetBatchBody, DatasetFindKeysAnswerType, DatasetFindKeysRequestType, DatasetPlaceRequestType, DatasetPlaceAnswerType, DatasetRowsRequestType,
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

  it('the shared decode answers a body of its batch\'s type, and refuses one past the cap once inflated or no beast2 of the type, saying which', () => {
    const keysOf = variant('keysOf', {
      path: [variant('field', 'records'), variant('field', 'plans')], index: 'by_status', hash: 'a'.repeat(64), runs: [{ row: 0n, count: 10n }],
    });
    const decoded = decodeDatasetBatchBody('rows', encodeBeast2For(DatasetRowsRequestType)(keysOf));
    assert.ok(equalFor(DatasetRowsRequestType)(decoded, keysOf), 'a host reads the record a keysOf names as the route does');

    /** The refusal a decode throws: which it is, and its words. */
    const refusal = (decode: () => unknown): { refusal: string; message: string } => {
      try {
        decode();
      } catch (err) {
        assert.ok(err instanceof DatasetBatchBodyError, `expected a DatasetBatchBodyError, got ${String(err)}`);
        return { refusal: err.refusal, message: err.message };
      }
      assert.fail('the body was decoded');
    };
    // One letter repeated: small on the wire, past the cap once inflated.
    const bomb = encodeBeast2For(DatasetRowsRequestType)(variant('keys', ['x'.repeat(DATASET_BATCH_BODY_MAX)]));
    assert.ok(bomb.byteLength < DATASET_BATCH_BODY_MAX / 16);
    const large = refusal(() => decodeDatasetBatchBody('rows', bomb));
    assert.equal(large.refusal, 'payload_too_large');
    assert.match(large.message, /^A batch read's body inflates to \d+ bytes, past the 16777216 a batch's body holds at most: split it into smaller batches$/);
    assert.equal(refusal(() => decodeDatasetBatchBody('rows', encodeBeast2For(DatasetRowsRequestType)(keysOf), 10)).refusal, 'payload_too_large',
      'a cap of the caller\'s own');

    for (const [what, bytes] of [
      ['JSON', new TextEncoder().encode('{"keys":[]}')],
      ['another batch\'s body', encodeBeast2For(DatasetRunsRequestType)({ runs: [] })],
      ['bytes after the body that are no frame', new Uint8Array([...encodeBeast2For(DatasetRowsRequestType)(keysOf), 0x07])],
    ] as const) {
      const refused = refusal(() => decodeDatasetBatchBody('rows', bytes));
      assert.equal(refused.refusal, 'not_beast2', what);
      assert.match(refused.message, /^The body is not beast2 of DatasetRowsRequestType: /, what);
    }
  });
});
