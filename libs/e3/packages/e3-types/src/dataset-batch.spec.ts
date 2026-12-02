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
import {
  decodeBeast2For, encodeBeast2For, equalFor, none, readBeast2LogicalBytes, some, variant, type EastType, type ValueTypeOf,
} from '@elaraai/east';
import {
  DATASET_BATCH_BODY_MAX, DATASET_BATCH_MAX, DATASET_BATCH_REQUESTS, DatasetBatchBodyError, decodeDatasetBatchBody, DatasetFindKeysAnswerType,
  DatasetFindKeysRequestType, DatasetPlaceRequestType, DatasetPlaceAnswerType, DatasetRowsRequestType, DatasetRunsRequestType,
  DatasetWithinAnswerType, DatasetWithinRequestType, type DatasetBatch,
} from './dataset-batch.js';

/** Encodes a value, decodes it again, and holds the two equal as East decides. */
function roundTrips<T extends EastType>(type: T, value: ValueTypeOf<T>, what: string): void {
  const bytes = encodeBeast2For(type)(value);
  assert.ok(equalFor(type)(decodeBeast2For(type)(bytes), value), what);
}

/** The refusal a decode throws: which it is, and its words. */
function refusal(decode: () => unknown): { refusal: string; message: string } {
  try {
    decode();
  } catch (err) {
    assert.ok(err instanceof DatasetBatchBodyError, `expected a DatasetBatchBodyError, got ${String(err)}`);
    return { refusal: err.refusal, message: err.message };
  }
  assert.fail('the body was decoded');
}

/** A varint's bytes. */
function varint(n: number): number[] {
  const out: number[] = [];
  while (n >= 0x80) {
    out.push((n % 0x80) | 0x80);
    n = Math.floor(n / 0x80);
  }
  out.push(n);
  return out;
}

/**
 * A v5 body of a batch's request type whose one frame holds `logical` as
 * given: the header an encoding of the batch's `empty` value writes, then a
 * frame of the bytes, uncompressed — what a writer of its own makes.
 */
function crafted(batch: DatasetBatch, empty: unknown, logical: readonly number[]): Uint8Array {
  const plain = encodeBeast2For(DATASET_BATCH_REQUESTS[batch].type as EastType, { codec: 'none' })(empty as never);
  const n = readBeast2LogicalBytes(plain);
  const frame = [0, ...varint(n), ...varint(n)].length + n;
  assert.deepEqual([...plain.subarray(plain.length - frame, plain.length - n)], [0, ...varint(n), ...varint(n)], 'the encoding ends in its one frame');
  return Uint8Array.from([...plain.subarray(0, plain.length - frame), 0, ...varint(logical.length), ...varint(logical.length), ...logical]);
}

/** `n` runs, each of one row. */
const runsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ row: BigInt(i), count: 1n }));
/** `n` key literals. */
const keyLiterals = (n: number) => Array.from({ length: n }, (_, i) => `"p-${i}"`);
const searchesOf = (n: number) => Array.from({ length: n }, () => ({ key: some('"a"'), prefix: none, fields: none, from: none, to: none }));

/**
 * Each list a batch's body names whose refusal past {@link DATASET_BATCH_MAX}
 * the handler words, a body of it with `n` entries, and those words.
 */
const LISTS: readonly { batch: DatasetBatch; what: string; body: (n: number) => unknown; words: (n: number) => string }[] = [
  { batch: 'findKeys', what: 'key searches', body: (n) => ({ queries: searchesOf(n) }),
    words: (n) => `A batch of key searches takes at most 10000 queries; this one has ${n}` },
  { batch: 'rows', what: 'rows by key', body: (n) => variant('keys', keyLiterals(n)),
    words: (n) => `A read of rows by key takes at most 10000 keys; this one has ${n}` },
  { batch: 'rows', what: 'rows by runs', body: (n) => variant('keysOf', { path: [variant('field', 'records')], index: 'by_hall', hash: 'a'.repeat(64), runs: runsOf(n) }),
    words: (n) => `A read of rows by runs takes at most 10000 runs; this one has ${n}` },
  { batch: 'runs', what: 'runs', body: (n) => ({ runs: runsOf(n) }),
    words: (n) => `A read of runs takes at most 10000 runs; this one has ${n}` },
  { batch: 'place', what: 'a placement', body: (n) => ({ index: 'by_due', runs: runsOf(n), offset: none, limit: none }),
    words: (n) => `A placement takes at most 10000 runs; this one has ${n}` },
  { batch: 'within', what: 'a membership read\'s runs', body: (n) => ({ index: 'by_hall', runs: runsOf(n), keys: [] }),
    words: (n) => `A membership read takes at most 10000 runs; this one has ${n}` },
  { batch: 'within', what: 'a membership read\'s keys', body: (n) => ({ index: 'by_hall', runs: [], keys: keyLiterals(n) }),
    words: (n) => `A membership read takes at most 10000 keys; this one has ${n}` },
];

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

/**
 * Each list as {@link crafted} lays it out: `n` entries declared and one given,
 * then the rest of the body, so a body of `n` 1 decodes and one of a million
 * holds a few bytes.
 */
const LAID_OUT: readonly { batch: DatasetBatch; what: string; logical: (n: number) => number[] }[] = [
  // A search by the whole key '"a"', naming none of the other forms.
  { batch: 'findKeys', what: 'key searches', logical: (n) => [0, ...varint(n), 1, 3, 0x22, 0x61, 0x22, 0, 0, 0, 0, 0] },
  { batch: 'rows', what: 'rows by key', logical: (n) => [0, 0, ...varint(n), 1, 0x61, 0] },
  // A path of one field, an index 'i', a hash 'h', and one run [1, 1].
  { batch: 'rows', what: 'rows by runs', logical: (n) => [1, 0, 1, 0, 1, 0x72, 0, 1, 0x69, 1, 0x68, 0, ...varint(n), 2, 2, 0] },
  { batch: 'runs', what: 'runs', logical: (n) => [0, ...varint(n), 2, 2, 0] },
  { batch: 'place', what: 'a placement', logical: (n) => [1, 0x69, 0, ...varint(n), 2, 2, 0, 0, 0] },
  { batch: 'within', what: 'a membership read\'s runs', logical: (n) => [1, 0x69, 0, ...varint(n), 2, 2, 0, 0, 0] },
  { batch: 'within', what: 'a membership read\'s keys', logical: (n) => [1, 0x69, 0, 0, 0, ...varint(n), 1, 0x61, 0] },
];

describe('a batch\'s body is held to its batch\'s limits as it is decoded', () => {
  it('every batch holds each list of its body to the batch maximum, 10,000', () => {
    for (const batch of Object.keys(DATASET_BATCH_REQUESTS) as DatasetBatch[]) {
      assert.equal(DATASET_BATCH_REQUESTS[batch].limits.maxEntries, DATASET_BATCH_MAX, batch);
    }
    assert.equal(DATASET_BATCH_MAX, 10_000);
  });

  it('a list of the batch maximum is read, and one of an entry more is refused as the handler refuses it, in both containers', () => {
    for (const { batch, what, body, words } of LISTS) {
      const type = DATASET_BATCH_REQUESTS[batch].type as EastType;
      for (const version of [4, 5] as const) {
        const most = encodeBeast2For(type, { version })(body(DATASET_BATCH_MAX) as never);
        assert.ok(equalFor(type)(decodeDatasetBatchBody(batch, most), body(DATASET_BATCH_MAX) as never), `${what}, v${version}: the most is read`);
        const refused = refusal(() => decodeDatasetBatchBody(batch, encodeBeast2For(type, { version })(body(DATASET_BATCH_MAX + 1) as never)));
        assert.deepEqual(refused, { refusal: 'too_many', message: words(DATASET_BATCH_MAX + 1) }, `${what}, v${version}`);
      }
    }
  });

  it('a list declaring a million entries is refused as its count is read: the body holds one, so none was built', () => {
    for (const { batch, what, logical } of LAID_OUT) {
      const empty = LISTS.find((l) => l.batch === batch && l.what === what)!;
      // Laid out with one entry declared, the body decodes: the layout is the type's.
      const one = decodeDatasetBatchBody(batch, crafted(batch, empty.body(0), logical(1)));
      assert.ok(one !== undefined, what);
      const million = crafted(batch, empty.body(0), logical(1_000_000));
      assert.ok(million.byteLength < 400, `${what}: ${million.byteLength} bytes`);
      assert.deepEqual(refusal(() => decodeDatasetBatchBody(batch, million)), { refusal: 'too_many', message: empty.words(1_000_000) }, what);
    }
  });

  it('a list the handler counts in no words of its own — a search\'s literals, a keysOf path — is refused past the maximum too', () => {
    // A search whose `from` declares a million literals, holding one.
    const from = crafted('findKeys', { queries: [] }, [0, 1, 0, 0, 0, 1, 0, ...varint(1_000_000), 0]);
    assert.deepEqual(refusal(() => decodeDatasetBatchBody('findKeys', from)), {
      refusal: 'too_many', message: 'The body of a batch of key searches holds a list of 1000000 entries, past the 10000 any list of it holds at most',
    });
    // A keysOf path declaring a million segments, holding one.
    const path = crafted('rows', variant('keys', []), [1, 0, ...varint(1_000_000), 0, 1, 0x72]);
    assert.deepEqual(refusal(() => decodeDatasetBatchBody('rows', path)), {
      refusal: 'too_many', message: 'The body of a read of rows holds a list of 1000000 entries, past the 10000 any list of it holds at most',
    });
  });

  it('a batch of key searches is held to a search and 32 literals for each, in all', () => {
    const searches = (leaves: number) => ({
      queries: Array.from({ length: DATASET_BATCH_MAX }, () => ({
        key: none, prefix: none, fields: none, from: some(new Array<string>(leaves).fill('')), to: some(new Array<string>(leaves).fill('')),
      })),
    });
    const most = decodeDatasetBatchBody('findKeys', encodeBeast2For(DatasetFindKeysRequestType)(searches(16)));
    assert.equal(most.queries.length, DATASET_BATCH_MAX);
    const refused = refusal(() => decodeDatasetBatchBody('findKeys', encodeBeast2For(DatasetFindKeysRequestType)(searches(17))));
    assert.equal(refused.refusal, 'too_many');
    assert.match(refused.message, /^The body of a batch of key searches holds at least \d+ entries in all, past the 330000 it holds at most: split it into smaller batches$/);
  });

  it('a type section past 1 KiB is refused as its length is read, before it is parsed, in both containers', () => {
    for (const batch of Object.keys(DATASET_BATCH_REQUESTS) as DatasetBatch[]) {
      const empty = LISTS.find((l) => l.batch === batch)!.body(0);
      for (const version of [4, 5] as const) {
        const magic = [...encodeBeast2For(DATASET_BATCH_REQUESTS[batch].type as EastType, { version })(empty as never).subarray(0, 8)];
        // A section of 1,025 bytes, all of them there, of no type: past the bound it is never parsed.
        const section = [...varint(1025), ...new Array<number>(1025).fill(0)];
        const bytes = Uint8Array.from(version === 5 ? [...magic, 0, ...section] : [...magic, ...section]);
        const refused = refusal(() => decodeDatasetBatchBody(batch, bytes));
        assert.equal(refused.refusal, 'not_beast2', `${batch}, v${version}`);
        assert.match(refused.message, /: beast2: the type section holds 1025 bytes, past the 1024 this decode reads$/, `${batch}, v${version}`);
      }
    }
  });

  it('a body naming one of its lists twice is refused, in both containers: no back-reference is read', () => {
    // A read of runs and a placement hold one list each, so they have none to name again.
    const shared: string[] = [];
    const twice: readonly { batch: DatasetBatch; what: string; body: unknown }[] = [
      { batch: 'findKeys', what: 'two searches\' fields', body: { queries: [0, 1].map(() => ({ key: none, prefix: none, fields: some(shared), from: none, to: none })) } },
      { batch: 'rows', what: 'a keysOf path as its runs', body: variant('keysOf', { path: shared, index: 'i', hash: 'h', runs: shared }) },
      { batch: 'within', what: 'the runs as the keys', body: { index: 'i', runs: shared, keys: shared } },
    ];
    for (const { batch, what, body } of twice) {
      for (const version of [4, 5] as const) {
        const bytes = encodeBeast2For(DATASET_BATCH_REQUESTS[batch].type as EastType, { version })(body as never);
        const refused = refusal(() => decodeDatasetBatchBody(batch, bytes));
        assert.equal(refused.refusal, 'not_beast2', `${what}, v${version}`);
        assert.match(refused.message, /: beast2: the value names its container \d+ again, and this decode reads no back-reference$/, `${what}, v${version}`);
      }
    }
  });
});
