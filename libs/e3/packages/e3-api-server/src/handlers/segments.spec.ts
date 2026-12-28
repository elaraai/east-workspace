/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The segments the API process keeps (`segments.ts`): a segment is kept as the
 * bytes its rows are in, and a search and a read decode the rows they answer
 * with; a row whose value does not decode is refused where it is read, as the
 * segment's fault, and a search past it answers; and a key is found, or
 * placed, by bisection. A read of many segments takes one at a time and holds no
 * more than are read at once, starting none past its deadline; one that needs
 * them in order has so many read ahead of it, until it lets each go; and the
 * rows under some keys are found reading each segment that can hold one once. The
 * segments of every backend given no budget are kept
 * together to 64 MiB, the least recently used let go first; a backend its host
 * gives a budget keeps its own apart, to that budget — those it kept before it
 * among them, and a lower one at once — until the host lets them go, and they
 * count among every segment the process keeps (#1837).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DictType, IntegerType, SetType, StringType, SortedMap, compareFor, encodeBeast2SegmentsFor, toEastTypeValue, type EastType,
} from '@elaraai/east';
import type { DatasetSegments } from '@elaraai/e3-core/portable';
import { InMemoryStorage, encodeInSegmentsOf, storeSegmentsOf } from '@elaraai/e3-core/test';
import { decodeCollectionManifest, encodeCollectionManifest } from '@elaraai/e3-types';
import { createDatasetRoutes } from '../routes/datasets.js';
import { cachedSegments, underKeys } from './dataset-reads.js';
import { getValuePage } from './datasets.js';
import {
  DECODED_SEGMENTS_MAX_WEIGHT, DeadlinePassedError, SEGMENTS_READ_AHEAD, SEGMENT_READ_CONCURRENCY, SegmentCorruptError, SegmentsAhead,
  comparators, decodedSegmentStats, decodedSegments, eachSegment, firstWhere, keepDecodedSegments, releaseDecodedSegments, rowUnder,
  type SegmentRef,
} from './segments.js';

const REPO = 'segments-kept';
const MiB = 1024 * 1024;

/** A storage holding `blob`'s segments under a manifest, and the manifest's hash. */
async function stored(blob: Uint8Array): Promise<{ storage: InMemoryStorage; hash: string }> {
  const storage = new InMemoryStorage();
  await storage.repos.create(REPO);
  return { storage, hash: await storeSegmentsOf(storage, REPO, blob) };
}

const HalvesType = DictType(IntegerType, IntegerType);

/** The first `n` even numbers, each holding its half: every odd number falls between two keys. */
function halvesOf(n: number): Map<bigint, bigint> {
  const halves = new Map<bigint, bigint>();
  for (let half = 0n; half < BigInt(n); half++) halves.set(2n * half, half);
  return halves;
}

describe('a segment the API process keeps', () => {
  it('is kept as the bytes its rows are in and where each starts, whatever is read of it', async () => {
    const { storage, hash } = await stored(encodeInSegmentsOf(HalvesType, 97)(halvesOf(500)));
    const segments = await cachedSegments(storage, REPO, hash);
    const before = decodedSegmentStats();
    const first = (await decodedSegments(storage, REPO, segments, [0])).get(0)!;
    const kept = decodedSegmentStats();
    assert.equal(kept.decodes - before.decodes, 1);
    // 97 rows: their count, a byte; each key, a byte to 62 and two from 64; each value, a byte to 63 and two from 64;
    // and where each row starts and the last ends, four bytes each.
    assert.equal(kept.weight - before.weight, 1 + (32 + 65 * 2) + (64 + 33 * 2) + 4 * 98);

    assert.equal(first.count, 97);
    assert.deepEqual([first.key(0), first.key(96), first.element(50)], [0n, 192n, [100n, 50n]]);
    assert.ok(first.element(50) !== first.element(50), 'a row is decoded anew for each read');
    const again = (await decodedSegments(storage, REPO, segments, [0, 0])).get(0)!;
    const after = decodedSegmentStats();
    assert.ok(again === first, 'the kept segment serves the next read');
    assert.deepEqual([after.decodes - kept.decodes, after.weight - kept.weight, after.hits - kept.hits], [0, 0, 1], 'and the rows read of it weigh nothing more');
  });

  it('holds a Set\'s segment whole, its elements its keys', async () => {
    const Evens = SetType(IntegerType);
    const { storage, hash } = await stored(encodeInSegmentsOf(Evens, 40)(new Set(halvesOf(100).keys())));
    const segments = await cachedSegments(storage, REPO, hash);
    const second = (await decodedSegments(storage, REPO, segments, [1])).get(1)!;
    assert.deepEqual([second.count, second.key(0), second.element(39)], [40, 80n, 158n]);
  });

  it('finds a key\'s pair by bisection, or the row the key would take', async () => {
    const { storage, hash } = await stored(encodeInSegmentsOf(HalvesType, 97)(halvesOf(500)));
    const segments = await cachedSegments(storage, REPO, hash);
    const second = (await decodedSegments(storage, REPO, segments, [1])).get(1)!;
    const cmp = comparators(toEastTypeValue(IntegerType));
    assert.deepEqual(rowUnder(second, cmp, 200n), { at: 3, pair: [200n, 100n] });
    assert.deepEqual(rowUnder(second, cmp, 201n), { at: 4, pair: undefined }, 'between two keys');
    assert.deepEqual(rowUnder(second, cmp, -1n), { at: 0, pair: undefined }, 'before the first');
    assert.deepEqual(rowUnder(second, cmp, 1000n), { at: 97, pair: undefined }, 'past the last');
    assert.deepEqual([firstWhere(0, () => true), firstWhere(5, () => false), firstWhere(5, (row) => row >= 2)], [0, 5, 2]);
  });
});

describe('a row whose value does not decode', () => {
  const Nested = DictType(StringType, DictType(IntegerType, StringType));

  /** A stored collection of three rows, the second's own keys out of order: the segment walks, and that row does not decode. */
  async function withUnorderedRow(): Promise<{ storage: InMemoryStorage; hash: string; type: EastType }> {
    const order = compareFor(IntegerType);
    const rows = new SortedMap<string, SortedMap<bigint, string>>([
      ['a', new SortedMap([[1n, 'only']], order)],
      ['b', new SortedMap([[1n, 'early'], [2n, 'late']], order)],
      ['c', new SortedMap([], order)],
    ], compareFor(StringType));
    // Uncompressed, so the row's bytes can be found and changed.
    const { storage, hash } = await stored(encodeBeast2SegmentsFor(Nested, { codec: 'none' })([rows] as never));
    const manifest = decodeCollectionManifest(await storage.objects.read(REPO, hash));
    const bytes = new Uint8Array(await storage.objects.read(REPO, manifest.entries[0]!.hash));
    // Row b's value: its first key, 1 (the byte 2), then a length and `early`. Written as 3 (the byte 6), it is past the key after it.
    const early = bytes.findIndex((_, at) => new TextDecoder().decode(bytes.subarray(at, at + 5)) === 'early');
    assert.deepEqual([bytes[early - 2], bytes[early - 1]], [2, 5]);
    bytes[early - 2] = 6;
    const changed = await storage.objects.write(REPO, bytes);
    const repointed = await storage.objects.write(REPO, encodeCollectionManifest({ ...manifest, entries: [{ ...manifest.entries[0]!, hash: changed }] }));
    return { storage, hash: repointed, type: Nested };
  }

  it('is the segment\'s fault where it is read, and no other row\'s', async () => {
    const { storage, hash } = await withUnorderedRow();
    const segments = await cachedSegments(storage, REPO, hash);
    const segment = (await decodedSegments(storage, REPO, segments, [0])).get(0)!;
    assert.deepEqual([segment.count, segment.key(1)], [3, 'b'], 'the segment walks, and a search reads its keys');
    assert.deepEqual((segment.element(0) as [string, Map<bigint, string>])[0], 'a');
    assert.throws(() => segment.element(1), (err: unknown) => err instanceof SegmentCorruptError && /Dict keys are not strictly ascending/.test(err.message));
    assert.deepEqual((segment.element(2) as [string, Map<bigint, string>])[0], 'c');
  });

  it('refuses the window that holds it as not canonical, and answers one that does not', async () => {
    const { storage, hash, type } = await withUnorderedRow();
    const typeValue = toEastTypeValue(type);
    const without = await getValuePage(storage, REPO, hash, typeValue, { offset: 0, limit: 1 });
    assert.equal(without.status, 200, await without.clone().text());
    const refused = await getValuePage(storage, REPO, hash, typeValue, { offset: 0, limit: 3 });
    const body = await refused.json() as { error: { type: string; message: string } };
    assert.deepEqual([refused.status, body.error.type], [400, 'dataset_not_canonical']);
    assert.match(body.error.message, /Dict keys are not strictly ascending/);
    const whole = await getValuePage(storage, REPO, hash, typeValue, { segment: 0 });
    assert.deepEqual([whole.status, (await whole.json() as { error: { type: string } }).error.type], [400, 'dataset_not_segmented']);
  });
});

/** A collection of so many segments of ten rows, its backend keeping none but the one read last; `started` hears each read of one as it starts, which waits on what it returns. */
async function segmentsOfTen(count: number, started: (i: number) => void | Promise<void>): Promise<{ storage: InMemoryStorage; segments: DatasetSegments }> {
  const { storage, hash } = await stored(encodeInSegmentsOf(HalvesType, 10)(halvesOf(10 * count)));
  keepDecodedSegments(storage, 1);
  const segments = await cachedSegments(storage, REPO, hash);
  assert.equal(segments.segmentCount, count);
  const places = new Map(segments.manifest.entries.map((entry, i) => [entry.hash, i]));
  const objects = storage.objects;
  const read = objects.read.bind(objects);
  objects.read = async (repo: string, object: string) => {
    const place = places.get(object);
    if (place !== undefined) await started(place);
    return read(repo, object);
  };
  return { storage, segments };
}

/** Every segment of a collection, in its order. */
const refsOf = (segments: DatasetSegments): SegmentRef[] => Array.from({ length: segments.segmentCount }, (_, index) => ({ segments, index }));

/** The next turn of the event loop. */
const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

describe('a read of many segments', () => {
  it('takes one at a time, and holds no more than are read at once', async () => {
    let started = 0;
    let taken = 0;
    let most = 0;
    const { storage, segments } = await segmentsOfTen(40, () => {
      started++;
      most = Math.max(most, started - taken);
    });
    const refs = refsOf(segments).reverse();
    const firsts: unknown[] = [];
    let taking = false;
    await eachSegment(storage, REPO, refs, undefined, async (segment, at) => {
      assert.ok(!taking, 'the one before it was taken');
      taking = true;
      await turn();
      firsts[at] = segment!.key(0);
      taking = false;
      taken++;
    });
    assert.deepEqual(firsts, refs.map(({ index }) => BigInt(20 * index)), 'each is given with its place');
    assert.deepEqual([started, most], [40, SEGMENT_READ_CONCURRENCY]);
  });

  it('starts none past its deadline, and gives one the backend keeps all the same', async (t) => {
    const started: number[] = [];
    const { storage, segments } = await segmentsOfTen(40, (i) => {
      started.push(i);
      t.mock.timers.tick(1);
    });
    keepDecodedSegments(storage, MiB);
    // A clock that each read moves on a millisecond as it starts: a deadline 5 ms off lets five of them start.
    t.mock.timers.enable({ apis: ['Date'], now: 0 });
    await decodedSegments(storage, REPO, segments, [30]);
    const refs = [7, 3, 9, 1, 2, 12, 30, 11].map((index) => ({ segments, index }));
    const firsts: unknown[] = [];
    await eachSegment(storage, REPO, refs, Date.now() + 5, (segment, at) => { firsts[at] = segment?.key(0); });
    assert.deepEqual(started, [30, 7, 3, 9, 1, 2], 'in the order named');
    assert.deepEqual(firsts, [140n, 60n, 180n, 20n, 40n, undefined, 600n, undefined]);
  });

  it('raises what the taking of one throws, or the store, and starts none after it', async () => {
    let started = 0;
    const taking = await segmentsOfTen(40, () => { started++; });
    await assert.rejects(
      eachSegment(taking.storage, REPO, refsOf(taking.segments), undefined, () => { throw new Error('not this one'); }),
      { message: 'not this one' },
    );
    assert.equal(started, SEGMENT_READ_CONCURRENCY, 'those started with it, and no other');

    started = 0;
    const reading = await segmentsOfTen(40, (i) => {
      started++;
      if (i === 3) throw new Error('the store is away');
    });
    await assert.rejects(eachSegment(reading.storage, REPO, refsOf(reading.segments), undefined, () => {}), { message: 'the store is away' });
    assert.ok(started <= 2 * SEGMENT_READ_CONCURRENCY, `${started} were started`);
  });
});

describe('segments read ahead of a read that needs them in order', () => {
  it('are read eight at a time, so many past the one waited on, and one let go before then is not read', async () => {
    const started: number[] = [];
    let flying = 0;
    let most = 0;
    const { storage, segments } = await segmentsOfTen(200, async (i) => {
      started.push(i);
      most = Math.max(most, ++flying);
      await turn();
      flying--;
    });
    const ahead = new SegmentsAhead(storage, REPO, refsOf(segments), undefined);
    /** The segments started once there is room for no more. */
    const settled = async (): Promise<number[]> => {
      for (let i = 0; i < 40; i++) await turn();
      return started;
    };
    const upTo = (last: number): number[] => Array.from({ length: last + 1 }, (_, i) => i);
    assert.deepEqual(await settled(), upTo(SEGMENTS_READ_AHEAD), 'before any is waited on, those ahead of the first');
    assert.equal((await ahead.segment(10))!.key(0), 200n);
    assert.deepEqual(await settled(), upTo(10 + SEGMENTS_READ_AHEAD));
    assert.equal((await ahead.segment(3))!.key(0), 60n, 'one before it is still held');
    assert.deepEqual(await settled(), upTo(10 + SEGMENTS_READ_AHEAD), 'and starts none');

    ahead.letGo(100);
    for (const place of refsOf(segments).keys()) {
      if (place !== 100) assert.equal((await ahead.segment(place))!.key(0), BigInt(20 * place));
      ahead.letGo(place);
    }
    await ahead.close();
    assert.deepEqual(started, upTo(199).filter((i) => i !== 100), 'each once, in order');
    assert.equal(most, SEGMENT_READ_CONCURRENCY);
  });

  it('are left unread past the deadline, but those the backend keeps', async (t) => {
    const started: number[] = [];
    const { storage, segments } = await segmentsOfTen(40, (i) => {
      started.push(i);
      t.mock.timers.tick(1);
    });
    keepDecodedSegments(storage, MiB);
    t.mock.timers.enable({ apis: ['Date'], now: 0 });
    await decodedSegments(storage, REPO, segments, [30]);
    const refs = [7, 3, 9, 1, 2, 12, 30, 11].map((index) => ({ segments, index }));
    const ahead = new SegmentsAhead(storage, REPO, refs, Date.now() + 5);
    const firsts: unknown[] = [];
    for (const place of refs.keys()) firsts.push((await ahead.segment(place))?.key(0));
    await ahead.close();
    assert.deepEqual(started, [30, 7, 3, 9, 1, 2], 'in the order named');
    assert.deepEqual(firsts, [140n, 60n, 180n, 20n, 40n, undefined, 600n, undefined]);
  });

  it('raise a read\'s fault where it is waited on, or one it kept from starting, and none starts after it', async () => {
    let started = 0;
    const { storage, segments } = await segmentsOfTen(40, async (i) => {
      started++;
      await turn();
      if (i === 5) throw new Error('the store is away');
    });
    const ahead = new SegmentsAhead(storage, REPO, refsOf(segments), undefined);
    for (const place of [0, 1, 2, 3, 4, 6, 7]) assert.equal((await ahead.segment(place))!.key(0), BigInt(20 * place), `segment ${place}, before it or beside it`);
    await assert.rejects(ahead.segment(5), { message: 'the store is away' });
    await assert.rejects(ahead.segment(39), { message: 'the store is away' });
    await ahead.close();
    assert.ok(started <= 2 * SEGMENT_READ_CONCURRENCY, `${started} were started`);
  });

  it('are read no more once closed, which waits on those in flight', async () => {
    const landed: number[] = [];
    let started = 0;
    const { storage, segments } = await segmentsOfTen(40, async (i) => {
      started++;
      await turn();
      landed.push(i);
      if (i === 5) throw new Error('the store is away');
    });
    const ahead = new SegmentsAhead(storage, REPO, refsOf(segments), undefined);
    await ahead.close();
    assert.deepEqual([started, landed.length], [SEGMENT_READ_CONCURRENCY, SEGMENT_READ_CONCURRENCY], 'a fault no one waits on is no one\'s');
    await turn();
    assert.equal(started, SEGMENT_READ_CONCURRENCY);
  });
});

describe('the rows under some keys', () => {
  it('are found in the keys\' order, held or not, each segment that can hold one read once', async () => {
    const halves = halvesOf(500);
    const { storage, hash } = await stored(encodeInSegmentsOf(HalvesType, 97)(halves));
    const segments = await cachedSegments(storage, REPO, hash);
    const before = decodedSegmentStats().decodes;
    // Of segments 4, 0, none (below the first key), 4, 5, 5 (past the last key), 2 and 0
    const keys = [800n, 3n, -1n, 801n, 998n, 999n, 400n, 3n];
    const answers = await underKeys(storage, REPO, segments, keys, undefined, (key, row, pair) => ({ key, row, pair }));
    assert.deepEqual(answers, keys.map((key) => ({
      key,
      row: [...halves.keys()].filter((held) => held < key).length,
      pair: halves.has(key) ? [key, halves.get(key)] : undefined,
    })));
    assert.equal(decodedSegmentStats().decodes - before, 4);
  });

  it('are the first keys\' alone, up to the first whose segment a deadline leaves unread', async () => {
    const { storage, hash } = await stored(encodeInSegmentsOf(HalvesType, 97)(halvesOf(500)));
    const segments = await cachedSegments(storage, REPO, hash);
    await decodedSegments(storage, REPO, segments, [0]);
    const past = (keys: bigint[]): Promise<unknown[]> => underKeys(storage, REPO, segments, keys, Date.now() - 1, (key) => key);
    assert.deepEqual(await past([2n, 5n, 400n, 6n]), [2n, 5n], 'not the key after it, though its segment is kept');
    assert.deepEqual(await past([-1n, 400n]), [-1n], 'a key below the first needs no segment');
    await assert.rejects(past([400n, 2n]), DeadlinePassedError);
  });
});

/** Reads segment `i` of a collection through the kept segments: 1 when it was walked, 0 when it was kept. */
async function walked(storage: InMemoryStorage, segments: DatasetSegments, i: number): Promise<number> {
  const before = decodedSegmentStats().decodes;
  await decodedSegments(storage, REPO, segments, [i]);
  return decodedSegmentStats().decodes - before;
}

/** The segments every backend given no budget keeps between them, as one such backend sees them. */
function sharedStats(): { segments: number; weight: number; budget: number } {
  const { segments, weight, budget } = decodedSegmentStats(new InMemoryStorage());
  return { segments, weight, budget };
}

describe('the segments of every backend given no budget', () => {
  it('are kept together to 64 MiB, the least recently used let go first', async () => {
    // Segments of one row each, a string of 5 MiB: twelve fit in 64 MiB, and a thirteenth lets the least recently
    // used go. Stored uncompressed, which takes no time to write; a segment weighs the same either way.
    const Wide = DictType(IntegerType, StringType);
    const batches: Map<bigint, string>[] = [];
    for (let i = 0n; i < 16n; i++) batches.push(new Map([[i, '.'.repeat(5 * MiB)]]));
    const { storage, hash } = await stored(encodeBeast2SegmentsFor(Wide, { codec: 'none' })(batches as never));
    batches.length = 0;
    const segments = await cachedSegments(storage, REPO, hash);

    const before = decodedSegmentStats();
    assert.equal(await walked(storage, segments, 0), 1);
    const weight = decodedSegmentStats().weight - before.weight;
    assert.ok(12 * weight <= DECODED_SEGMENTS_MAX_WEIGHT && 13 * weight > DECODED_SEGMENTS_MAX_WEIGHT, `a segment weighs ${weight}`);

    // What a budget of twelve such segments keeps, the most recently used last: each read is walked or kept as it says.
    const lru = [0];
    for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 13, 0, 2, 15, 3, 14, 1, 4]) {
      const at = lru.indexOf(i);
      if (at >= 0) lru.splice(at, 1);
      lru.push(i);
      if (lru.length > 12) lru.shift();
      assert.equal(await walked(storage, segments, i), at >= 0 ? 0 : 1, `segment ${i} is ${at >= 0 ? 'kept' : 'walked'}`);
    }
    assert.deepEqual(sharedStats(), { budget: DECODED_SEGMENTS_MAX_WEIGHT, segments: 12, weight: 12 * weight }, 'twelve kept, and nothing else');
    for (const i of lru) assert.equal(await walked(storage, segments, i), 0, `segment ${i} is kept`);

    // Another backend given none keeps its segments among these.
    const other = await stored(encodeInSegmentsOf(HalvesType, 97)(halvesOf(97)));
    assert.equal(await walked(other.storage, await cachedSegments(other.storage, REPO, other.hash), 0), 1);
    const shared = decodedSegmentStats(other.storage);
    assert.deepEqual([shared.budget, shared.segments, shared.weight], [DECODED_SEGMENTS_MAX_WEIGHT, 13, 12 * weight + 685]);
  });
});

describe('the segments of a backend its host gives a budget', () => {
  it('are kept apart from every other backend\'s, to the budget given last, the one read last always', async () => {
    const { storage, hash } = await stored(encodeInSegmentsOf(HalvesType, 97)(halvesOf(500)));
    const segments = await cachedSegments(storage, REPO, hash);
    const shared = sharedStats();

    // A budget no segment fits in keeps the one read last, alone: segment 0 weighs 685 bytes.
    keepDecodedSegments(storage, 1);
    const reads: number[] = [];
    for (const i of [0, 1, 1, 0]) reads.push(await walked(storage, segments, i));
    assert.deepEqual(reads, [1, 1, 0, 1]);
    const alone = decodedSegmentStats(storage);
    assert.deepEqual([alone.budget, alone.segments, alone.weight], [1, 1, 685]);

    // Given again, one that holds them all: every segment walked is kept, and read again is walked no more.
    keepDecodedSegments(storage, MiB);
    for (let i = 0; i < segments.segmentCount; i++) await walked(storage, segments, i);
    for (let i = 0; i < segments.segmentCount; i++) assert.equal(await walked(storage, segments, i), 0, `segment ${i} is kept`);
    const all = decodedSegmentStats(storage);
    assert.deepEqual([all.budget, all.segments], [MiB, segments.segmentCount]);

    // None of them is among the segments of the backends given none.
    assert.deepEqual(sharedStats(), { budget: DECODED_SEGMENTS_MAX_WEIGHT, segments: shared.segments, weight: shared.weight });
  });

  it('count among every segment the process keeps, against every budget', async () => {
    const { storage, hash } = await stored(encodeInSegmentsOf(HalvesType, 97)(halvesOf(500)));
    const segments = await cachedSegments(storage, REPO, hash);
    const before = decodedSegmentStats();
    keepDecodedSegments(storage, MiB);
    assert.equal(await walked(storage, segments, 0), 1);
    const after = decodedSegmentStats();
    assert.deepEqual([after.segments, after.weight, after.budget], [before.segments + 1, before.weight + 685, before.budget + MiB]);
    assert.deepEqual([decodedSegmentStats(storage).segments, decodedSegmentStats(storage).weight], [1, 685], 'and the backend names its own');
  });

  it('are those it kept with every other backend\'s before it was given one, a read then in flight kept by neither', async () => {
    const { storage, hash } = await stored(encodeInSegmentsOf(HalvesType, 97)(halvesOf(500)));
    const segments = await cachedSegments(storage, REPO, hash);
    const before = sharedStats();
    for (const i of [0, 1, 2]) assert.equal(await walked(storage, segments, i), 1);
    const read = sharedStats();
    assert.equal(read.segments, before.segments + 3);

    // Segment 3 is in flight as the budget is given.
    const inFlight = decodedSegments(storage, REPO, segments, [3]);
    keepDecodedSegments(storage, MiB);
    await inFlight;
    assert.deepEqual(sharedStats(), before, 'the backends given none keep none of them');
    const kept = decodedSegmentStats(storage);
    assert.deepEqual([kept.budget, kept.segments, kept.weight], [MiB, 3, read.weight - before.weight]);
    for (const i of [0, 1, 2]) assert.equal(await walked(storage, segments, i), 0, `segment ${i} is kept`);
    assert.equal(await walked(storage, segments, 3), 1, 'the read in flight was not kept');
  });

  it('keep to a lower budget at once, the one used last staying', async () => {
    const { storage, hash } = await stored(encodeInSegmentsOf(HalvesType, 97)(halvesOf(500)));
    const segments = await cachedSegments(storage, REPO, hash);
    keepDecodedSegments(storage, MiB);
    for (let i = 0; i < segments.segmentCount; i++) await walked(storage, segments, i);
    assert.equal(await walked(storage, segments, 2), 0);
    keepDecodedSegments(storage, 1);
    const lowered = decodedSegmentStats(storage);
    assert.deepEqual([lowered.budget, lowered.segments], [1, 1]);
    assert.equal(await walked(storage, segments, 2), 0, 'the segment used last stays');
    assert.equal(await walked(storage, segments, 0), 1, 'and no other');
  });

  it('are let go of when the host is done with the backend, which keeps its budget', async () => {
    const { storage, hash } = await stored(encodeInSegmentsOf(HalvesType, 97)(halvesOf(500)));
    const segments = await cachedSegments(storage, REPO, hash);
    keepDecodedSegments(storage, MiB);
    for (let i = 0; i < segments.segmentCount; i++) await walked(storage, segments, i);
    releaseDecodedSegments(storage);
    const released = decodedSegmentStats(storage);
    assert.deepEqual([released.budget, released.segments, released.weight], [MiB, 0, 0]);
    assert.equal(await walked(storage, segments, 0), 1, 'a segment read again is walked again');
    assert.equal(await walked(storage, segments, 0), 0, 'and kept again');

    // A backend given none has nothing of its own to let go of: its segments stay with every other's.
    const other = await stored(encodeInSegmentsOf(HalvesType, 97)(halvesOf(97)));
    const otherSegments = await cachedSegments(other.storage, REPO, other.hash);
    assert.equal(await walked(other.storage, otherSegments, 0), 1);
    const shared = sharedStats();
    releaseDecodedSegments(other.storage);
    assert.deepEqual(sharedStats(), shared);
    assert.equal(await walked(other.storage, otherSegments, 0), 0);
  });

  it('is what the dataset routes give the backend they read through, and one that is no positive whole number of bytes is refused as they are made', () => {
    const storage = new InMemoryStorage();
    createDatasetRoutes(storage, () => REPO, undefined, { keptSegmentsBytes: 3 * MiB });
    assert.equal(decodedSegmentStats(storage).budget, 3 * MiB);
    createDatasetRoutes(storage, () => REPO);
    assert.equal(decodedSegmentStats(storage).budget, 3 * MiB, 'routes that give none leave the backend its budget');
    assert.equal(decodedSegmentStats(new InMemoryStorage()).budget, DECODED_SEGMENTS_MAX_WEIGHT, 'a backend given none keeps to the shared budget');
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => createDatasetRoutes(new InMemoryStorage(), () => REPO, undefined, { keptSegmentsBytes: bad }),
        { name: 'RangeError', message: `the kept segments' budget must be a positive whole number of bytes, got ${bad}` });
    }
  });
});
