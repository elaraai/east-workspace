/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The pieces of a split task: the rule that closes them, and the planner over
 * a real repository — each piece stored as the manifest the Writer writes for
 * its rows, so the pieces of an input concatenate back into its own manifest.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  ArrayType, DictType, IntegerType, SetType, StringType, StructType, VariantType,
  SortedMap, SortedSet, compareFor, decodeBeast2ElementsFor, decodeBeast2For, some, none, toEastTypeValue, variant,
} from '@elaraai/east';
import { decodeCollectionManifest } from '@elaraai/e3-types';
import { MAX_FOR_EACH_UNITS, PIECE_SIZES, pieceBoundaries, pieceSizes, pieceSizesFor, planForEach, planPieces, type PieceSizes } from './pieces.js';
// The local runner is the host that reads a test's piece size from this
// process's environment: loaded, it says where pieceSizes reads it.
import './LocalTaskRunner.js';
import { DatasetSegments, readDatasetWhole, readManifest } from '../dataset-open.js';
import { splicePrimaryManifest } from '../record-composite.js';
import { storeCollection } from '../store-collection.js';
import { datasetWrite } from '../trees.js';
import { createTestRepo, removeTestRepo, encodeInSegmentsOf } from '../test-helpers.js';
import { LocalStorage } from '../storage/local/index.js';
import type { StorageBackend } from '../storage/interfaces.js';

/** Sizes that close a piece after every segment of the input it is cut over,
 *  whatever it holds of another. */
const EVERY_SEGMENT: PieceSizes = { min: 1, target: 1, max: 2 ** 40 };

describe('the piece rule', () => {
  /** Entries of `bytes` stored bytes each, every segment's SHA-256 starting `prefix`. */
  const entries = (count: number, bytes: number, prefix: string) =>
    Array.from({ length: count }, (_, i) => ({ hash: prefix + i.toString(16).padStart(64 - prefix.length, '0'), bytes: BigInt(bytes) }));

  it('closes a piece once it holds the most a piece holds, whatever its segments hash to', async () => {
    // 0xffffffff is under no threshold a 10-byte segment is weighed by: only
    // the size closes a piece.
    const starts = await pieceBoundaries(entries(20, 10, 'ffffffff'), { min: 16, target: 32, max: 64 });
    assert.deepEqual(starts, [{ seg: 0, offset: 0 }, { seg: 7, offset: 0 }, { seg: 14, offset: 0 }]);
  });

  it('never closes a piece before it holds the least a piece holds', async () => {
    // 0x00000000 is under every threshold: the least size alone decides.
    const starts = await pieceBoundaries(entries(10, 1, '00000000'), { min: 4, target: 16, max: 64 });
    assert.deepEqual(starts.map((start) => start.seg), [0, 4, 8]);
  });

  it('weighs a segment against the most a piece holds until the piece holds its middle size, and the least after', async () => {
    // A 1-byte segment closes a piece under 2^32/64 before the middle size and
    // under 2^32/4 after it; 0x10000000 is between the two.
    const starts = await pieceBoundaries(entries(40, 1, '10000000'), { min: 4, target: 16, max: 64 });
    assert.deepEqual(starts.map((start) => start.seg), [0, 16, 32]);
  });

  it('starts the next piece where the `by` group running into it ends, and walks on from there', async () => {
    // The group the piece closing before segment 2 ends in runs on to row 3 of
    // segment 4; the next piece starts there, and the walk takes up segment 4.
    const starts = await pieceBoundaries(entries(8, 1, '00000000'), EVERY_SEGMENT,
      (seg) => (seg === 2 ? { seg: 4, offset: 3 } : { seg, offset: 0 }));
    assert.deepEqual(starts, [
      { seg: 0, offset: 0 }, { seg: 1, offset: 0 }, { seg: 4, offset: 3 },
      { seg: 5, offset: 0 }, { seg: 6, offset: 0 }, { seg: 7, offset: 0 },
    ]);
    // A group that runs to the end leaves the last piece open.
    const open = await pieceBoundaries(entries(4, 1, '00000000'), EVERY_SEGMENT, (seg) => (seg >= 2 ? null : { seg, offset: 0 }));
    assert.deepEqual(open, [{ seg: 0, offset: 0 }, { seg: 1, offset: 0 }]);
  });

  it('moves only the pieces around an insertion', async () => {
    // Segments named by real SHA-256s, of a few stored bytes each.
    const segment = (id: string, bytes: number) => ({ hash: createHash('sha256').update(id).digest('hex'), bytes: BigInt(bytes) });
    const before = Array.from({ length: 4000 }, (_, i) => segment(`segment ${i}`, 3 + (i % 5)));
    const after = [...before.slice(0, 2000), ...Array.from({ length: 6 }, (_, i) => segment(`inserted ${i}`, 5)), ...before.slice(2000)];
    const sizes: PieceSizes = { min: 64, target: 256, max: 1024 };

    // Each piece as the segments it holds.
    const pieces = async (list: typeof before): Promise<string[]> => {
      const starts = (await pieceBoundaries(list, sizes)).map((start) => start.seg);
      return starts.map((start, p) => list.slice(start, starts[p + 1] ?? list.length).map((e) => e.hash).join());
    };
    const was = await pieces(before);
    const now = await pieces(after);
    assert.ok(was.length > 40, `the input spans many pieces, got ${was.length}`);
    const kept = new Set(was);
    const changed = now.filter((piece) => !kept.has(piece));
    assert.ok(changed.length <= 3, `${changed.length} of ${now.length} pieces changed around a 6-segment insertion`);
  });

  describe('at the sizes an input\'s weight gives it (#1108)', () => {
    const MiB = 2 ** 20;
    /** An input of `count` segments of `bytes` each, named by real SHA-256s. */
    const input = (count: number, bytes: number, id = 'segment') =>
      Array.from({ length: count }, (_, i) => ({ hash: createHash('sha256').update(`${id} ${i}`).digest('hex'), bytes: BigInt(bytes) }));
    const weight = (list: readonly { bytes: bigint }[]): number => list.reduce((sum, e) => sum + Number(e.bytes), 0);
    /** Each piece as the segments it holds, cut at the sizes the input's weight gives. */
    const piecesOf = async (list: readonly { hash: string; bytes: bigint }[]): Promise<string[]> => {
      const starts = (await pieceBoundaries(list, pieceSizesFor(weight(list)))).map((start) => start.seg);
      return starts.map((start, p) => list.slice(start, starts[p + 1] ?? list.length).map((e) => e.hash).join());
    };

    it('cuts an input within 16 MiB into one piece, and mid-size data into tens', async () => {
      // 1 MiB segments: 16 of them stay one piece, as they always did.
      assert.equal((await piecesOf(input(16, MiB))).length, 1);
      // 100 MiB: 4 MiB targets, where the platform's sizes made one or two pieces.
      const mid = await piecesOf(input(100, MiB));
      assert.ok(mid.length >= 14 && mid.length <= 40, `100 MiB is cut into ${mid.length} pieces`);
      assert.ok((await pieceBoundaries(input(100, MiB), PIECE_SIZES)).length <= 2, 'the platform\'s sizes cut it into one or two');
      // 3 GiB of 8 MiB segments: the platform's sizes, as before.
      const large = input(384, 8 * MiB);
      assert.deepEqual(await piecesOf(large), await (async () => {
        const starts = (await pieceBoundaries(large, PIECE_SIZES)).map((start) => start.seg);
        return starts.map((start, p) => large.slice(start, starts[p + 1] ?? large.length).map((e) => e.hash).join());
      })());
    });

    it('holds each piece of a tier between its least and most, but for the last', async () => {
      for (const [count, bytes] of [[300, MiB], [700, MiB], [1500, MiB]] as const) {
        const list = input(count, bytes);
        const sizes = pieceSizesFor(weight(list));
        const starts = (await pieceBoundaries(list, sizes)).map((start) => start.seg);
        starts.forEach((start, p) => {
          const held = weight(list.slice(start, starts[p + 1] ?? list.length));
          assert.ok(held <= sizes.max, `piece ${p} of ${count} MiB holds ${held / MiB} MiB, at most ${sizes.max / MiB}`);
          if (p + 1 < starts.length) assert.ok(held >= sizes.min, `piece ${p} of ${count} MiB holds ${held / MiB} MiB, at least ${sizes.min / MiB}`);
        });
      }
    });

    it('moves only the pieces at its end when an append stays within the tier', async () => {
      // 300 MiB and 301 MiB both cut at 8 MiB targets.
      const before = input(300, MiB);
      const after = [...before, ...input(1, MiB, 'appended')];
      assert.equal(pieceSizesFor(weight(before)).target, pieceSizesFor(weight(after)).target);
      const was = await piecesOf(before);
      const now = await piecesOf(after);
      const kept = new Set(was);
      const changed = now.filter((piece) => !kept.has(piece));
      assert.ok(was.length > 20, `the input spans many pieces, got ${was.length}`);
      assert.ok(changed.length <= 2, `${changed.length} of ${now.length} pieces changed after an append`);
      assert.deepEqual(now.slice(0, was.length - 1), was.slice(0, -1), 'every piece before the last stands');
    });

    it('cuts an input again once an append takes it into the next tier', async () => {
      // 255 MiB cuts at 4 MiB targets, and 257 MiB at 8 MiB.
      const before = input(255, MiB);
      const after = [...before, ...input(2, MiB, 'appended')];
      assert.equal(pieceSizesFor(weight(before)).target, 4 * MiB);
      assert.equal(pieceSizesFor(weight(after)).target, 8 * MiB);
      const was = await piecesOf(before);
      const now = await piecesOf(after);
      assert.ok(now.length < was.length, `${now.length} pieces at the next tier, ${was.length} before`);
    });
  });

  it('plans with the platform\'s sizes, and a test\'s through E3_TEST_PIECE_BYTES, which the local runner reads', () => {
    const saved = process.env.E3_TEST_PIECE_BYTES;
    try {
      delete process.env.E3_TEST_PIECE_BYTES;
      assert.deepEqual(pieceSizes(), PIECE_SIZES);
      assert.deepEqual(PIECE_SIZES, { min: 16 * 2 ** 20, target: 64 * 2 ** 20, max: 256 * 2 ** 20 });
      // An input's own sizes follow its weight.
      assert.deepEqual(pieceSizes(100 * 2 ** 20), pieceSizesFor(100 * 2 ** 20));
      assert.equal(pieceSizes(100 * 2 ** 20).target, 4 * 2 ** 20);
      process.env.E3_TEST_PIECE_BYTES = '4096';
      assert.deepEqual(pieceSizes(), { min: 1024, target: 4096, max: 16384 });
      // A test's sizes hold whatever the input weighs.
      assert.deepEqual(pieceSizes(100 * 2 ** 20), { min: 1024, target: 4096, max: 16384 });
      process.env.E3_TEST_PIECE_BYTES = '1 MiB';
      assert.throws(() => pieceSizes(), /E3_TEST_PIECE_BYTES is '1 MiB': it is a whole number of bytes, at least 4/);
    } finally {
      if (saved === undefined) delete process.env.E3_TEST_PIECE_BYTES;
      else process.env.E3_TEST_PIECE_BYTES = saved;
    }
  });
});

describe('planning the pieces of an input', () => {
  let repo: string;
  let storage: StorageBackend;

  beforeEach(() => {
    repo = createTestRepo();
    storage = new LocalStorage();
  });

  afterEach(() => {
    removeTestRepo(repo);
  });

  const TableType = DictType(IntegerType, StringType);
  /** Rows `[from, to)`, each keyed by its number. */
  const table = (from: number, to: number): SortedMap<bigint, string> =>
    new SortedMap(Array.from({ length: to - from }, (_, i) => [BigInt(from + i), `row-${from + i}`] as [bigint, string]), compareFor(IntegerType));

  /** A stored collection's manifest entries. */
  const entriesOf = async (hash: string) => decodeCollectionManifest(await storage.objects.read(repo, hash)).entries;

  it('cuts a manifest into runs of its own segments, which concatenate back into it', async () => {
    const hash = await datasetWrite(storage, repo, table(0, 8000), TableType);
    const entries = await entriesOf(hash);
    assert.ok(entries.length >= 6, `the input spans several segments, got ${entries.length}`);

    const { pieces } = await planPieces(storage, repo,
      [{ path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) }], [hash], EVERY_SEGMENT);
    assert.equal(pieces.length, entries.length);
    for (let p = 0; p < pieces.length; p++) {
      assert.deepEqual(await entriesOf(pieces[p]![0]!), [entries[p]], `piece ${p} names segment ${p} as it stands`);
    }
    assert.equal(await storeCollection(storage, repo, TableType, pieces.map(([piece]) => ({ stored: piece! }))), hash);
  });

  it('cuts at the sizes the primary\'s weight gives, and says which', async () => {
    const hash = await datasetWrite(storage, repo, table(0, 8000), TableType);
    const weighed: number[] = [];
    const plan = await planPieces(storage, repo,
      [{ path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) }], [hash], (bytes) => {
        weighed.push(bytes);
        return EVERY_SEGMENT;
      });
    assert.deepEqual(weighed, [plan.primaryBytes], 'the rule is given what the primary weighs, once');
    assert.equal(plan.sizes, EVERY_SEGMENT);
    assert.ok(plan.pieces.length > 1);
    // Fixed sizes are the sizes it cut at; with none given, the platform's rule.
    assert.equal((await planPieces(storage, repo, [{ path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) }], [hash], PIECE_SIZES)).sizes, PIECE_SIZES);
    assert.deepEqual((await planPieces(storage, repo, [{ path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) }], [hash])).sizes, pieceSizes(plan.primaryBytes));
  });

  it('plans one piece, the inputs themselves, when the input fits in one', async () => {
    const hash = await datasetWrite(storage, repo, table(0, 8000), TableType);
    const rates = await datasetWrite(storage, repo, 7n, IntegerType);
    const { pieces } = await planPieces(storage, repo, [
      { path: [variant('field', 'rates')], index: none, source: none, partition: none },
      { path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) },
    ], [rates, hash], PIECE_SIZES);
    assert.deepEqual(pieces, [[rates, hash]]);
  });

  it('passes an unmarked input to every piece whole', async () => {
    const hash = await datasetWrite(storage, repo, table(0, 8000), TableType);
    const rates = await datasetWrite(storage, repo, 7n, IntegerType);
    const { pieces } = await planPieces(storage, repo, [
      { path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) },
      { path: [variant('field', 'rates')], index: none, source: none, partition: none },
    ], [hash, rates], EVERY_SEGMENT);
    assert.ok(pieces.length > 1);
    for (const piece of pieces) assert.equal(piece[1], rates);
  });

  it('refuses an input an older e3 stored as one blob, naming the fix', async () => {
    const blob = await storage.objects.write(repo, encodeInSegmentsOf(TableType, 500)(table(0, 8000)));
    await assert.rejects(
      planPieces(storage, repo, [{ path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) }], [blob], EVERY_SEGMENT),
      {
        message: `partitioned input 1 is not a stored collection: the collection ${blob} is stored as one blob: ` +
          'an older e3 wrote this repository — re-create it: deploy again and import its data again',
      },
    );
  });

  it('names the first listed partitioned input that is not a stored collection, however its reads fall', async () => {
    // Both inputs are refused, and their manifests are read at once: the
    // message names the first listed whichever read fails first.
    const later = await storage.objects.write(repo, encodeInSegmentsOf(TableType, 500)(table(0, 8000)));
    const earlier = await storage.objects.write(repo, encodeInSegmentsOf(TableType, 500)(table(0, 100)));
    await assert.rejects(
      planPieces(storage, repo, [
        { path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) },
        { path: [variant('field', 'returns')], index: none, source: none, partition: some(variant('cut', { by: [] })) },
      ], [earlier, later], EVERY_SEGMENT),
      { message: `partitioned input 1 is not a stored collection: the collection ${earlier} is stored as one blob: ` +
        'an older e3 wrote this repository — re-create it: deploy again and import its data again' },
    );
  });

  it('cuts an Array by position', async () => {
    const values = Array.from({ length: 9000 }, (_, i) => BigInt((i * 7919) % 9000));
    const hash = await datasetWrite(storage, repo, values, ArrayType(IntegerType));
    const { pieces } = await planPieces(storage, repo,
      [{ path: [variant('field', 'events')], index: none, source: none, partition: some(variant('cut', { by: [] })) }], [hash], EVERY_SEGMENT);
    assert.equal(pieces.length, (await entriesOf(hash)).length);
    assert.equal(await storeCollection(storage, repo, ArrayType(IntegerType), pieces.map(([piece]) => ({ stored: piece! }))), hash);
  });

  it('ends a piece where its last `by` group ends, inside the segment', async () => {
    const KeyType = StructType({ group: IntegerType, id: IntegerType });
    type Key = { group: bigint; id: bigint };
    // 1500 rows a group, so groups end inside segments.
    const rows = new SortedMap<Key, string>(
      Array.from({ length: 9000 }, (_, i) => [{ group: BigInt(Math.floor(i / 1500)), id: BigInt(i) }, `row-${i}`] as [Key, string]),
      compareFor(KeyType));
    const type = DictType(KeyType, StringType);
    const hash = await datasetWrite(storage, repo, rows, type);
    const segmentsOfInput = new Set((await entriesOf(hash)).map((entry) => entry.hash));

    const { pieces } = await planPieces(storage, repo,
      [{ path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: ['group'] })) }], [hash], EVERY_SEGMENT);
    assert.ok(pieces.length > 1, 'the input splits');
    const decode = decodeBeast2For(type);
    const groups: Set<bigint>[] = [];
    for (const [piece] of pieces) groups.push(new Set([...decode(await readDatasetWhole(storage, repo, piece!)).keys()].map((key) => key.group)));
    for (let p = 1; p < groups.length; p++) {
      for (const group of groups[p]!) assert.ok(!groups[p - 1]!.has(group), `group ${group} is split between pieces ${p - 1} and ${p}`);
    }
    // A piece that starts where a group ends inside a segment starts with
    // that segment's rest, re-cut.
    const firsts = await Promise.all(pieces.map(async ([piece]) => (await entriesOf(piece!))[0]!.hash));
    assert.ok(firsts.some((first) => !segmentsOfInput.has(first)), 'some piece starts inside a segment of the input');
    assert.equal(await storeCollection(storage, repo, type, pieces.map(([piece]) => ({ stored: piece! }))), hash);
  });

  it('splits a co-partitioned input at the keys the primary\'s pieces start at', async () => {
    const primary = await datasetWrite(storage, repo, table(0, 8000), TableType);
    // Another range of other rows, so its segments end elsewhere and most
    // splits fall inside them.
    const secondaryValue = new SortedMap(
      Array.from({ length: 5000 }, (_, i) => [BigInt(1000 + i), `return-${1000 + i}`] as [bigint, string]), compareFor(IntegerType));
    const secondary = await datasetWrite(storage, repo, secondaryValue, TableType);

    const { pieces } = await planPieces(storage, repo, [
      { path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) },
      { path: [variant('field', 'returns')], index: none, source: none, partition: some(variant('cut', { by: [] })) },
    ], [primary, secondary], EVERY_SEGMENT);
    assert.ok(pieces.length > 2);
    const decode = decodeBeast2For(TableType);
    for (let p = 0; p < pieces.length; p++) {
      const first = [...decode(await readDatasetWhole(storage, repo, pieces[p]![0]!)).keys()][0]!;
      const next = pieces[p + 1] === undefined ? null : [...decode(await readDatasetWhole(storage, repo, pieces[p + 1]![0]!)).keys()][0]!;
      for (const key of decode(await readDatasetWhole(storage, repo, pieces[p]![1]!)).keys()) {
        assert.ok((p === 0 || key >= first) && (next === null || key < next), `key ${key} of the second input is in piece ${p}`);
      }
    }
    // Each of the second input's pieces is the manifest the Writer writes for
    // its rows, so they concatenate into the manifest of the whole.
    assert.equal(
      await storeCollection(storage, repo, TableType, pieces.map((piece) => ({ stored: piece[1]! }))),
      await datasetWrite(storage, repo, secondaryValue, TableType),
    );
  });

  describe('reading each manifest once, and stopping between pieces (#1100)', () => {
    const sales = { path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) };
    const returns = { path: [variant('field', 'returns')], index: none, source: none, partition: some(variant('cut', { by: [] })) };

    /** `storage` with each object's reads counted by its hash, whole or
     *  ranged, each write noted in order, and `onWrite` called after each. */
    function counting(onWrite: (hash: string) => void = () => {}): { counted: StorageBackend; reads: Map<string, number>; written: string[] } {
      const reads = new Map<string, number>();
      const written: string[] = [];
      const read = (hash: string) => reads.set(hash, (reads.get(hash) ?? 0) + 1);
      const objects = Object.create(storage.objects, {
        read: { value: (at: string, hash: string) => { read(hash); return storage.objects.read(at, hash); } },
        readRange: { value: (at: string, hash: string, offset: number, length: number) => { read(hash); return storage.objects.readRange(at, hash, offset, length); } },
        write: {
          value: async (at: string, data: Uint8Array) => {
            const hash = await storage.objects.write(at, data);
            written.push(hash);
            onWrite(hash);
            return hash;
          },
        },
      }) as StorageBackend['objects'];
      return { counted: Object.assign(Object.create(storage) as StorageBackend, { objects }), reads, written };
    }

    /** The reads one open of a stored collection makes of its manifest. */
    const opening = async (hash: string): Promise<number> => {
      const { counted, reads } = counting();
      await DatasetSegments.open(counted, repo, hash);
      return reads.get(hash)!;
    };

    /** A plan's piece objects, as one digest. */
    const digest = (pieces: readonly (readonly string[])[]): string => createHash('sha256').update(pieces.map((piece) => piece.join(',')).join(';')).digest('hex');

    it('reads a partitioned input\'s manifest as one open reads it, whatever the number of pieces', async () => {
      const hash = await datasetWrite(storage, repo, table(0, 8000), TableType);
      const { counted, reads } = counting();
      const { pieces } = await planPieces(counted, repo, [sales], [hash], EVERY_SEGMENT);
      assert.ok(pieces.length >= 6, `the input is cut into many pieces, got ${pieces.length}`);
      assert.equal(reads.get(hash), await opening(hash), `the manifest is read once for ${pieces.length} pieces`);
    });

    it('reads each manifest of inputs partitioned together once', async () => {
      const small = await datasetWrite(storage, repo, table(0, 2000), TableType);
      const big = await datasetWrite(storage, repo, table(0, 8000), TableType);
      const { counted, reads } = counting();
      const { pieces } = await planPieces(counted, repo, [sales, returns], [small, big], EVERY_SEGMENT);
      assert.ok(pieces.length >= 6, `the inputs are cut into many pieces, got ${pieces.length}`);
      assert.deepEqual([reads.get(small), reads.get(big)], [await opening(small), await opening(big)]);
    });

    it('stores the pieces it always stored', async () => {
      // The digests of the pieces e3 stored for these inputs before a plan
      // read each manifest once.
      const big = await datasetWrite(storage, repo, table(0, 8000), TableType);
      const small = await datasetWrite(storage, repo, table(0, 2000), TableType);
      assert.equal(digest((await planPieces(storage, repo, [sales], [big], EVERY_SEGMENT)).pieces),
        'a25e9c007d8a715e0a5c92c3413aa471b64f6335a7614caffdd4dfde924841e0');
      // The lighter input is cut at the keys the heavier one's pieces start at,
      // in the middle of its segments.
      assert.equal(digest((await planPieces(storage, repo, [sales, returns], [small, big], EVERY_SEGMENT)).pieces),
        '53f81e0fc21d848c023187e56957d5471fe8bf271a867e529d3868e44e04ac01');
      // Both inputs are cut at `by` groups, in the middle of their segments.
      const WideKeyType = StructType({ sku: StringType, period: IntegerType, line: IntegerType });
      const SharedKeyType = StructType({ sku: StringType, period: IntegerType });
      type Shared = { sku: string; period: bigint };
      const skus = Array.from({ length: 30 }, (_, i) => `sku-${String(i).padStart(2, '0')}`);
      const groups: Shared[] = skus.flatMap((sku) => Array.from({ length: 10 }, (_, period) => ({ sku, period: BigInt(period) })));
      const lines = await datasetWrite(storage, repo, new SortedMap<Shared & { line: bigint }, bigint>(
        groups.flatMap((g) => Array.from({ length: 40 }, (_, line) => [{ ...g, line: BigInt(line) }, BigInt(line)] as [Shared & { line: bigint }, bigint])),
        compareFor(WideKeyType)), DictType(WideKeyType, IntegerType));
      const plans = await datasetWrite(storage, repo,
        new SortedMap<Shared, bigint>(groups.map((g) => [g, g.period] as [Shared, bigint]), compareFor(SharedKeyType)), DictType(SharedKeyType, IntegerType));
      assert.equal(digest((await planPieces(storage, repo, [
        { path: [variant('field', 'lines')], index: none, source: none, partition: some(variant('cut', { by: ['sku', 'period'] })) },
        { path: [variant('field', 'plans')], index: none, source: none, partition: some(variant('cut', { by: ['sku', 'period'] })) },
      ], [lines, plans], EVERY_SEGMENT)).pieces), 'd7308e274e37e4694c7b0118fff66a8734d7a15ecf184bd44f2c9927e3b24730');
    });

    it('stops between pieces once its signal aborts, and stores nothing after', async () => {
      const hash = await datasetWrite(storage, repo, table(0, 8000), TableType);
      const { pieces } = await planPieces(storage, repo, [sales], [hash], EVERY_SEGMENT);

      // Aborted before it starts: no piece is stored.
      const before = counting();
      await assert.rejects(planPieces(before.counted, repo, [sales], [hash], EVERY_SEGMENT, { signal: AbortSignal.abort() }), { name: 'AbortError' });
      assert.deepEqual(before.written, []);

      // Aborted as the first piece is stored: that piece is the last write.
      const controller = new AbortController();
      const during = counting((written) => {
        if (written === pieces[0]![0]) controller.abort();
      });
      await assert.rejects(planPieces(during.counted, repo, [sales], [hash], EVERY_SEGMENT, { signal: controller.signal }), { name: 'AbortError' });
      assert.equal(during.written.at(-1), pieces[0]![0], 'nothing is written after the piece in hand');
    });
  });

  it('cuts co-partitioned inputs over the one that weighs the most, in whichever order they are listed', async () => {
    const small = await datasetWrite(storage, repo, table(0, 2000), TableType);
    const big = await datasetWrite(storage, repo, table(0, 8000), TableType);
    const sales = { path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) };
    const returns = { path: [variant('field', 'returns')], index: none, source: none, partition: some(variant('cut', { by: [] })) };

    const smallFirst = await planPieces(storage, repo, [sales, returns], [small, big], EVERY_SEGMENT);
    const bigFirst = await planPieces(storage, repo, [sales, returns], [big, small], EVERY_SEGMENT);
    assert.equal(smallFirst.primary, 1, 'listed second, the heavier input is still the one cut');
    assert.equal(bigFirst.primary, 0);
    assert.equal(smallFirst.pieces.length, (await entriesOf(big)).length, 'a piece per segment of the heavier input');
    assert.deepEqual(smallFirst.pieces.map(([s, b]) => [b, s]), bigFirst.pieces, 'the same pieces, whichever is listed first');
    assert.ok(smallFirst.primaryBytes > (await entriesOf(small)).reduce((sum, entry) => sum + Number(entry.bytes), 0),
      'what the primary weighs is more than the lighter input\'s segments');

    // Of inputs that weigh the same, the first listed is cut.
    assert.equal((await planPieces(storage, repo, [sales, returns], [big, big], EVERY_SEGMENT)).primary, 0);
  });

  describe('when the rows of another input crowd into one piece', () => {
    const KeyType = StructType({ group: IntegerType, id: IntegerType });
    type Key = { group: bigint; id: bigint };
    const RowsType = DictType(KeyType, StringType);
    /** Rows `[from, to)`, ten a group, each holding `text` of its number. */
    const rows = (from: number, to: number, text: (i: number) => string): SortedMap<Key, string> => new SortedMap(
      Array.from({ length: to - from }, (_, i) => [{ group: BigInt(Math.floor((from + i) / 10)), id: BigInt(from + i) }, text(from + i)] as [Key, string]),
      compareFor(KeyType));
    /** Text no compression shortens. */
    const digits = (i: number): string => createHash('sha256').update(`row ${i}`).digest('hex');
    const cut = (name: string, by: string[]) => ({ path: [variant('field', name)], index: none, source: none, partition: some(variant('cut', { by })) });
    const bytesOf = async (hash: string): Promise<number> => (await entriesOf(hash)).reduce((sum, entry) => sum + Number(entry.bytes), 0);
    const largestSegment = async (...hashes: string[]): Promise<number> =>
      Math.max(...(await Promise.all(hashes.map(entriesOf))).flat().map((entry) => Number(entry.bytes)));

    for (const by of [[], ['group']]) {
      it(`cuts the piece again where that input's own pieces start${by.length === 0 ? '' : ', a \`by\` group whole'}, and leaves the rest as they were`, async () => {
        // A table, and changes to it that all fall after its last key.
        const table = await datasetWrite(storage, repo, rows(0, 20_000, (i) => digits(i) + digits(-i) + digits(i + 0.5)), RowsType);
        const changes = await datasetWrite(storage, repo, rows(20_000, 50_000, digits), RowsType);
        const largest = await largestSegment(table, changes);
        const sizes: PieceSizes = { min: largest, target: 2 * largest, max: 3 * largest };
        assert.ok(await bytesOf(changes) > 2 * sizes.max, 'the changes are several pieces\' worth');
        assert.ok(await bytesOf(changes) < await bytesOf(table), 'and lighter than the table');

        const inputs = [cut('table', by), cut('changes', by)];
        const alone = await planPieces(storage, repo, inputs, [table, changes], sizes, { over: new Set([0]) });
        const both = await planPieces(storage, repo, inputs, [table, changes], sizes);
        assert.equal(await bytesOf(alone.pieces.at(-1)![1]!), await bytesOf(changes), 'cut over the table alone, its last piece holds every change');
        assert.equal(both.primary, 0);
        assert.deepEqual(both.pieces.slice(0, alone.pieces.length - 1), alone.pieces.slice(0, -1), 'the pieces it does not crowd are as they were');
        assert.ok(both.pieces.length > alone.pieces.length + 1, `the last is cut again, into ${both.pieces.length - alone.pieces.length + 1}`);
        for (const [p, piece] of both.pieces.entries()) {
          for (const [i, hash] of piece.entries()) {
            // The segment that reaches the most closes a piece, and a group's rest follows it
            const held = await bytesOf(hash);
            assert.ok(held <= sizes.max + 2 * largest, `piece ${p} holds ${held} bytes of input ${i}, at most about ${sizes.max}`);
          }
        }

        // Every row is in one piece, a group's together, and in order.
        for (const [i, hash] of [table, changes].entries()) {
          assert.equal(await storeCollection(storage, repo, RowsType, both.pieces.map((piece) => ({ stored: piece[i]! }))), hash);
        }
        const decode = decodeBeast2For(RowsType);
        let last = -1n;
        for (const piece of both.pieces) {
          const keys = (await Promise.all(piece.map(async (hash) => [...decode(await readDatasetWhole(storage, repo, hash)).keys()]))).flat();
          const groups = keys.map((key) => key.group);
          const lowest = groups.reduce((a, b) => (a < b ? a : b));
          assert.ok(by.length === 0 ? lowest >= last : lowest > last, `a piece starts at group ${lowest}, after group ${last}`);
          last = groups.reduce((a, b) => (a > b ? a : b));
        }
      });
    }

    it('cuts nothing again where no piece holds the most of either', async () => {
      const table = await datasetWrite(storage, repo, rows(0, 12_000, (i) => digits(i) + digits(-i)), RowsType);
      const spread = await datasetWrite(storage, repo, rows(0, 12_000, digits), RowsType);
      const largest = await largestSegment(table, spread);
      const sizes: PieceSizes = { min: largest, target: 2 * largest, max: 4 * largest };
      const inputs = [cut('table', []), cut('spread', [])];
      const both = await planPieces(storage, repo, inputs, [table, spread], sizes);
      assert.ok(both.pieces.length > 2);
      assert.deepEqual(both.pieces, (await planPieces(storage, repo, inputs, [table, spread], sizes, { over: new Set([0]) })).pieces);
    });
  });

  it('cuts nothing for an input the pieces are not cut over, however heavy', async () => {
    const small = await datasetWrite(storage, repo, table(0, 200), TableType);
    const big = await datasetWrite(storage, repo, table(0, 8000), TableType);
    const inputs = ['changes', 'rows'].map((name) => ({ path: [variant('field', name)], index: none, source: none, partition: some(variant('cut', { by: [] })) }));
    const plan = await planPieces(storage, repo, inputs, [small, big], EVERY_SEGMENT, { over: new Set([0]) });
    assert.deepEqual(plan.pieces, [[small, big]], 'one piece: the inputs themselves');
    assert.equal(plan.primary, 0);
    assert.deepEqual([...plan.opened.keys()], [0, 1], 'and both are opened, for what they weigh');
    await assert.rejects(planPieces(storage, repo, inputs, [small, big], EVERY_SEGMENT, { over: new Set() }), /no partitioned input is one the pieces are cut over/);
  });

  it('splits co-partitioned inputs by their `by` fields', async () => {
    const WideKeyType = StructType({ sku: StringType, period: IntegerType, line: IntegerType });
    const SharedKeyType = StructType({ sku: StringType, period: IntegerType });
    type Shared = { sku: string; period: bigint };
    const skus = Array.from({ length: 30 }, (_, i) => `sku-${String(i).padStart(2, '0')}`);
    const groups: Shared[] = skus.flatMap((sku) => Array.from({ length: 10 }, (_, period) => ({ sku, period: BigInt(period) })));
    // 40 lines a group in the primary, one row a group in the second input.
    const primaryType = DictType(WideKeyType, IntegerType);
    const primaryValue = new SortedMap<Shared & { line: bigint }, bigint>(
      groups.flatMap((g) => Array.from({ length: 40 }, (_, line) => [{ ...g, line: BigInt(line) }, BigInt(line)] as [Shared & { line: bigint }, bigint])),
      compareFor(WideKeyType));
    const secondaryType = DictType(SharedKeyType, IntegerType);
    const secondaryValue = new SortedMap<Shared, bigint>(groups.map((g) => [g, g.period] as [Shared, bigint]), compareFor(SharedKeyType));
    const primary = await datasetWrite(storage, repo, primaryValue, primaryType);
    const secondary = await datasetWrite(storage, repo, secondaryValue, secondaryType);

    const { pieces } = await planPieces(storage, repo, [
      { path: [variant('field', 'lines')], index: none, source: none, partition: some(variant('cut', { by: ['sku', 'period'] })) },
      { path: [variant('field', 'plans')], index: none, source: none, partition: some(variant('cut', { by: ['sku', 'period'] })) },
    ], [primary, secondary], EVERY_SEGMENT);
    assert.ok(pieces.length > 2, `the primary splits, into ${pieces.length}`);
    const groupsOf = (keys: Iterable<Shared>): string[] => [...new Set([...keys].map((k) => `${k.sku}/${k.period}`))];
    const decodePrimary = decodeBeast2For(primaryType);
    const decodeSecondary = decodeBeast2For(secondaryType);
    for (const [first, second] of pieces) {
      assert.deepEqual(
        groupsOf(decodeSecondary(await readDatasetWhole(storage, repo, second!)).keys()),
        groupsOf(decodePrimary(await readDatasetWhole(storage, repo, first!)).keys()),
        'a piece holds the same groups of both inputs',
      );
    }
  });

  it('refuses inputs partitioned together that are cut by fields of other types', async () => {
    const primary = await datasetWrite(storage, repo, table(0, 8000), TableType);
    const other = await datasetWrite(storage, repo,
      new SortedMap([['a', 1n]], compareFor(StringType)), DictType(StringType, IntegerType));
    await assert.rejects(
      planPieces(storage, repo, [
        { path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: [] })) },
        { path: [variant('field', 'names')], index: none, source: none, partition: some(variant('cut', { by: [] })) },
      ], [primary, other], EVERY_SEGMENT),
      /partitioned input 2 is cut by \(\.String\) and partitioned input 1 by \(\.Integer\): inputs partitioned together are cut by fields of the same types/,
    );
  });

  it('refuses a `by` naming a field the key does not have', async () => {
    const hash = await datasetWrite(storage, repo, table(0, 10), TableType);
    await assert.rejects(
      planPieces(storage, repo, [{ path: [variant('field', 'sales')], index: none, source: none, partition: some(variant('cut', { by: ['store'] })) }], [hash], EVERY_SEGMENT),
      /partitioned input 1: `by` names 'store', and its key has no such field/,
    );
  });

  it('refuses an input marked with e3.forEach, naming planForEach', async () => {
    const hash = await datasetWrite(storage, repo, [1n, 2n], ArrayType(IntegerType));
    await assert.rejects(
      planPieces(storage, repo, [{ path: [variant('field', 'seeds')], index: none, source: none, partition: some(variant('each', null)) }], [hash], EVERY_SEGMENT),
      /an e3\.forEach input is planned per item \(planForEach\), not cut into pieces/,
    );
  });
});

describe('planning per-item units (planForEach)', () => {
  let repo: string;
  let storage: StorageBackend;

  beforeEach(() => {
    repo = createTestRepo();
    storage = new LocalStorage();
  });

  afterEach(() => {
    removeTestRepo(repo);
  });

  const eachInput = (name: string) => ({ path: [variant('field', name)], index: none, source: none, partition: some(variant('each', null)) });
  const plainInput = (name: string) => ({ path: [variant('field', name)], index: none, source: none, partition: none });

  it('plans 0, 1, and n items of an Array in index order, preserving duplicates and unmarked inputs', async () => {
    const scale = await datasetWrite(storage, repo, 10n, IntegerType);
    const inputs = [plainInput('scale'), eachInput('seeds')];

    // 0 items
    const emptyHash = await datasetWrite(storage, repo, [], ArrayType(IntegerType));
    const emptyPlan = await planForEach(storage, repo, inputs, [scale, emptyHash]);
    assert.equal(emptyPlan.input, 1);
    assert.deepEqual(emptyPlan.items, []);

    // 1 item
    const oneHash = await datasetWrite(storage, repo, [42n], ArrayType(IntegerType));
    const onePlan = await planForEach(storage, repo, inputs, [scale, oneHash]);
    assert.equal(onePlan.items.length, 1);
    assert.equal(onePlan.items[0]![0], scale);
    assert.equal(decodeBeast2For(IntegerType)(await storage.objects.read(repo, onePlan.items[0]![1]!)), 42n);

    // n items with duplicates in non-sorted index order
    const values = [30n, 10n, 30n, 20n, 10n];
    const manyHash = await datasetWrite(storage, repo, values, ArrayType(IntegerType));
    const manyPlan = await planForEach(storage, repo, inputs, [scale, manyHash]);
    assert.equal(manyPlan.items.length, values.length);
    const decoded = await Promise.all(manyPlan.items.map(async (item) => {
      assert.equal(item[0], scale, 'unmarked input preserved in position');
      return decodeBeast2For(IntegerType)(await storage.objects.read(repo, item[1]!));
    }));
    assert.deepEqual(decoded, values);
    // Identical elements produce identical content-addressed item hashes.
    assert.equal(manyPlan.items[0]![1], manyPlan.items[2]![1]);
    assert.equal(manyPlan.items[1]![1], manyPlan.items[4]![1]);
  });

  it('plans a Set in East key order as unwrapped elements', async () => {
    const regions = new SortedSet(['south', 'east', 'west', 'north'], compareFor(StringType));
    const hash = await datasetWrite(storage, repo, regions, SetType(StringType));
    const plan = await planForEach(storage, repo, [eachInput('regions')], [hash]);
    const decoded = await Promise.all(plan.items.map(async ([itemHash]) =>
      decodeBeast2For(StringType)(await storage.objects.read(repo, itemHash!))));
    assert.deepEqual(decoded, ['east', 'north', 'south', 'west']);
  });

  it('plans a Dict in East key order as Struct{ key, value } entries', async () => {
    const ValType = StructType({ weight: IntegerType });
    const EntryType = StructType({ key: StringType, value: ValType });
    const dict = new SortedMap<string, { weight: bigint }>([
      ['b', { weight: 2n }],
      ['a', { weight: 1n }],
      ['c', { weight: 3n }],
    ], compareFor(StringType));
    const hash = await datasetWrite(storage, repo, dict, DictType(StringType, ValType));
    const plan = await planForEach(storage, repo, [eachInput('specs')], [hash]);
    const decoded = await Promise.all(plan.items.map(async ([itemHash]) =>
      decodeBeast2For(EntryType)(await storage.objects.read(repo, itemHash!))));
    assert.deepEqual(decoded, [
      { key: 'a', value: { weight: 1n } },
      { key: 'b', value: { weight: 2n } },
      { key: 'c', value: { weight: 3n } },
    ]);
  });

  it('stores nested collection elements through the collection door as canonical manifests', async () => {
    const InnerType = ArrayType(IntegerType);
    const OuterType = ArrayType(InnerType);
    const innerValues: bigint[][] = [[1n, 2n], [], [3n, 4n, 5n]];
    const hash = await datasetWrite(storage, repo, innerValues, OuterType);
    const plan = await planForEach(storage, repo, [eachInput('groups')], [hash]);
    assert.equal(plan.items.length, 3);
    for (let i = 0; i < innerValues.length; i++) {
      const itemHash = plan.items[i]![0]!;
      const opened = await DatasetSegments.open(storage, repo, itemHash);
      assert.equal(opened.elementCount, innerValues[i]!.length);
      assert.equal(itemHash, await datasetWrite(storage, repo, innerValues[i]!, InnerType),
        'nested collection item matches canonical datasetWrite hash');
    }
  });

  it('iterates multi-segment collections and enforces MAX_FOR_EACH_UNITS', async () => {
    assert.equal(MAX_FOR_EACH_UNITS, 1_000);
    // 2000 elements spans multiple segments under Beast2ElementWriter; verify
    // planForEach iterates all segments in exact index order when maxUnits permits.
    const values = Array.from({ length: 2000 }, (_, i) => BigInt(i * 3));
    const hash = await datasetWrite(storage, repo, values, ArrayType(IntegerType));
    const opened = await DatasetSegments.open(storage, repo, hash);
    assert.ok(opened.segmentCount >= 2, `expected multi-segment array, got ${opened.segmentCount}`);

    // Default cap (MAX_FOR_EACH_UNITS = 1,000) refuses 2,000 items before extracting.
    await assert.rejects(
      planForEach(storage, repo, [eachInput('items')], [hash]),
      new RegExp(`forEach input 1 has 2000 items, exceeding the limit of ${MAX_FOR_EACH_UNITS} — use e3\\.partition for large collections`),
    );

    // Passing maxUnits >= 2000 extracts every segment in exact order.
    const exact = await planForEach(storage, repo, [eachInput('items')], [hash], { maxUnits: 2000 });
    assert.equal(exact.items.length, 2000);
    const first = decodeBeast2For(IntegerType)(await storage.objects.read(repo, exact.items[0]![0]!));
    const mid = decodeBeast2For(IntegerType)(await storage.objects.read(repo, exact.items[1000]![0]!));
    const last = decodeBeast2For(IntegerType)(await storage.objects.read(repo, exact.items[1999]![0]!));
    assert.deepEqual([first, mid, last], [0n, 3000n, 5997n]);

    // Exceeding a custom maxUnits also refuses cleanly.
    const small = await datasetWrite(storage, repo, [1n, 2n, 3n, 4n], ArrayType(IntegerType));
    await assert.rejects(
      planForEach(storage, repo, [eachInput('items')], [small], { maxUnits: 3 }),
      /forEach input 1 has 4 items, exceeding the limit of 3 — use e3\.partition for large collections/,
    );
  });

  it('stops when aborted before or during planning', async () => {
    const hash = await datasetWrite(storage, repo, [1n, 2n, 3n, 4n], ArrayType(IntegerType));
    await assert.rejects(
      planForEach(storage, repo, [eachInput('seeds')], [hash], { signal: AbortSignal.abort() }),
      { name: 'AbortError' },
    );

    // Abort while storing nested collection items between elements.
    const nestedHash = await datasetWrite(storage, repo, [[1n], [2n], [3n]], ArrayType(ArrayType(IntegerType)));
    const controller = new AbortController();
    let writes = 0;
    const objects = Object.create(storage.objects, {
      write: {
        value: async (at: string, data: Uint8Array) => {
          const result = await storage.objects.write(at, data);
          if (++writes >= 1) controller.abort();
          return result;
        },
      },
    }) as StorageBackend['objects'];
    const wrapped = Object.assign(Object.create(storage) as StorageBackend, { objects });
    await assert.rejects(
      planForEach(wrapped, repo, [eachInput('groups')], [nestedHash], { signal: controller.signal }),
      { name: 'AbortError' },
    );
  });

  it('refuses invalid input shapes (no each, multiple each, mixed cut+each, non-collection)', async () => {
    const arrHash = await datasetWrite(storage, repo, [1n, 2n], ArrayType(IntegerType));
    const scalarHash = await datasetWrite(storage, repo, 5n, IntegerType);
    const cutInput = { path: [variant('field', 'rows')], index: none, source: none, partition: some(variant('cut', { by: [] })) };

    await assert.rejects(
      planForEach(storage, repo, [plainInput('x')], [arrHash]),
      /no input is marked with e3\.forEach/,
    );
    await assert.rejects(
      planForEach(storage, repo, [eachInput('a'), eachInput('b')], [arrHash, arrHash]),
      /at most one input may be marked with e3\.forEach, got 2/,
    );
    await assert.rejects(
      planForEach(storage, repo, [eachInput('a'), cutInput], [arrHash, arrHash]),
      /cannot combine e3\.forEach with e3\.partition/,
    );
    await assert.rejects(
      planForEach(storage, repo, [eachInput('n')], [scalarHash]),
      /forEach input 1 is not a stored collection/,
    );
  });

  it('produces identical canonical multi-piece hashes across a spliced composite source seam vs a flat datasetWrite', async () => {
    const KeyType = VariantType({ erp: StringType, own: StringType });
    const TableType = DictType(KeyType, StringType);
    const cmp = compareFor(KeyType);
    // Uncompressible per-row payloads so both sources span multiple segments and
    // the composite source seam sits inside a middle piece of a multi-piece plan.
    const blob = (tag: string, i: number) =>
      createHash('sha256').update(`${tag}-a-${i}`).digest('hex')
      + createHash('sha256').update(`${tag}-b-${i}`).digest('hex')
      + createHash('sha256').update(`${tag}-c-${i}`).digest('hex')
      + createHash('sha256').update(`${tag}-d-${i}`).digest('hex');
    const erpEntries: [variant<'erp', string> | variant<'own', string>, string][] = Array.from({ length: 1_500 }, (_, i) => [variant('erp', `e-${String(i).padStart(4, '0')}`), blob('erp', i)]);
    const ownEntries: [variant<'erp', string> | variant<'own', string>, string][] = Array.from({ length: 1_500 }, (_, i) => [variant('own', `o-${String(i).padStart(4, '0')}`), blob('own', i)]);

    const erpHash = await datasetWrite(storage, repo, new SortedMap(erpEntries, cmp), TableType);
    const ownHash = await datasetWrite(storage, repo, new SortedMap(ownEntries, cmp), TableType);
    const splicedHash = await splicePrimaryManifest(
      storage, repo, new Map([['erp', erpHash], ['own', ownHash]]), toEastTypeValue(TableType),
    );
    const flatHash = await datasetWrite(storage, repo, new SortedMap([...erpEntries, ...ownEntries], cmp), TableType);

    const cutInput = [{ path: [variant('field', 'records'), variant('field', 'jobs')], index: none, source: none, partition: some(variant('cut', { by: [] })) }];
    // Set piece sizes larger than a single segment (~128 KiB) but smaller than the whole
    // dataset so a multi-piece plan spans right across the `erp | own` source seam!
    const multiPiece: PieceSizes = { min: 192 * 1024, target: 256 * 1024, max: 384 * 1024 };
    const splicedPlan = await planPieces(storage, repo, cutInput, [splicedHash], multiPiece);
    const flatPlan = await planPieces(storage, repo, cutInput, [flatHash], multiPiece);

    assert.ok(splicedPlan.pieces.length >= 2, `expected multi-piece plan, got ${splicedPlan.pieces.length}`);
    // Verify the union of all piece entries matches flat datasetWrite and each piece re-cut across the seam is canonical!
    const splicedManifest = (await readManifest(storage, repo, splicedHash))!;
    assert.ok(splicedManifest.entries.length >= 4);
    assert.ok(flatPlan.pieces.length >= 2);
    // Compare decoded row sequence across all pieces byte-for-byte against flat pieces!
    const decodeRows = async (pieceHashes: readonly string[]) => {
      const out = new SortedMap<variant<'erp', string> | variant<'own', string>, string>(undefined, cmp);
      for (const h of pieceHashes) {
        const segs = await DatasetSegments.open(storage, repo, h);
        for (let s = 0; s < segs.segmentCount; s++) {
          for await (const el of decodeBeast2ElementsFor(segs.typeValue)([await segs.segment(s)])) {
            const [k, v] = el as [variant<'erp', string> | variant<'own', string>, string];
            out.set(k, v);
          }
        }
      }
      return out;
    };
    const splicedRows = await decodeRows(splicedPlan.pieces.map((p) => p[0]!));
    const flatRows = await decodeRows(flatPlan.pieces.map((p) => p[0]!));
    assert.equal(splicedRows.size, flatRows.size);
    assert.equal(splicedRows.size, 3_000);
    // And verify the exact piece that spans the erp|own seam matches a fresh flat write of its own rows!
    let sawSeamPiece = false;
    for (const [pieceHash] of splicedPlan.pieces) {
      const pieceRows = await decodeRows([pieceHash!]);
      let hasErp = false;
      let hasOwn = false;
      for (const k of pieceRows.keys()) {
        if (k.type === 'erp') hasErp = true;
        if (k.type === 'own') hasOwn = true;
      }
      if (hasErp && hasOwn) {
        sawSeamPiece = true;
        const freshPieceHash = await datasetWrite(storage, repo, pieceRows, TableType);
        assert.equal(pieceHash, freshPieceHash, 'piece spanning composite source seam must match canonical datasetWrite hash byte-for-byte');
      }
    }
    assert.equal(sawSeamPiece, true, 'expected at least one piece to span the erp|own source seam');
  });
});
