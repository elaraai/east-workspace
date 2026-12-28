/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A composite record's entry index, read as one collection.
 *
 * A composite record keeps an entry index a source: a manifest of
 * `Dict<{ik, k}, P>` for each. An entry's `k` names its source, so no two
 * sources hold one key, and the index a reader sees is their merge, which is
 * stored nowhere. A record with entries in one source alone has nothing to
 * merge, and {@link openIndexForRead} gives that source's collection itself.
 *
 * A search needs no order between the sources: `locateAll` (`key-search.ts`)
 * searches each and adds up. Rows by their place do, and are read as a plain
 * collection's are, in three parts:
 *
 * 1. The segments the rows may lie in, found from the sources' fences, which
 *    reads nothing. In the order of their fences, the segments begun before
 *    one hold every row before it, and all of their rows but those of each
 *    source's last are before it: so a row's place says between which fences
 *    it lies, and in which segment of each source.
 * 2. Those segments, read some way ahead of the merge and each let go once its
 *    source is past it ({@link SegmentsAhead}), so a read of any number of rows
 *    holds a segment of each source and those next ahead.
 * 3. The merge over them, in the rows' order: each run is reached from where
 *    the one before it ended, by steps the rows to pass allow.
 *
 * What an answer may hold is its caller's to say, by a rule that is the same
 * for a plain record (`pageRows`, `dataset-reads.ts`).
 *
 * @packageDocumentation
 */

import { segmentKeyTypeOf, type EastTypeValue } from '@elaraai/east';
import {
  eachAtMost, type DatasetSegments, type ResolvedRecordIndex, type StorageBackend,
} from '@elaraai/e3-core/portable';
import {
  comparators, firstWhere, Pace, reached, readFence, rowsBefore, SEGMENT_READ_CONCURRENCY, segmentOfRow,
  SegmentCorruptError, SegmentsAhead, type DecodedSegment, type SegmentRef,
} from './segments.js';

/** A span of a collection's rows, `[from, to)`. */
export interface RowSpan {
  readonly from: number;
  readonly to: number;
}

/** An opened index collection: one stored collection, or the merge of a composite record's sources. */
export type IndexReader = DatasetSegments | VirtualCompositeIndex;

/** What a read takes of a row: its key, or its whole element. */
export type RowPart = (segment: DecodedSegment, row: number) => unknown;

/** How many rows a source the merge passes one at a time: with more to pass
 *  before the next row asked, it steps over several of a source's at once. */
const ROWS_PASSED_SINGLY = 8;

/**
 * Opens a resolved record index for reading: a single `DatasetSegments` for
 * plain indexes, composite summary indexes, and composite entry indexes with
 * at most one non-empty source; or a {@link VirtualCompositeIndex} when two or
 * more composite sources hold entries.
 *
 * @param resolved - Resolved index descriptor from `resolveRecordIndex`
 * @param openManifest - Manifest opener (typically `cachedSegments` bound to backend and repo)
 * @returns Opened single or virtual index reader
 */
export async function openIndexForRead(
  resolved: ResolvedRecordIndex,
  openManifest: (hash: string) => Promise<DatasetSegments>,
): Promise<IndexReader> {
  if (resolved.kind === 'single') {
    return openManifest(resolved.manifest);
  }
  const hashes = [...resolved.sources.values()];
  const opened: DatasetSegments[] = new Array(hashes.length);
  await eachAtMost(
    hashes.map((hash, idx) => ({ hash, idx })),
    SEGMENT_READ_CONCURRENCY,
    async ({ hash, idx }) => {
      opened[idx] = await openManifest(hash);
    },
  );
  const nonEmpty = opened.filter((seg) => seg.elementCount > 0);
  if (nonEmpty.length === 1) return nonEmpty[0]!;
  if (nonEmpty.length === 0) {
    if (opened.length > 0) return opened[0]!;
    throw new SegmentCorruptError('composite index declares no source manifests');
  }
  return new VirtualCompositeIndex(nonEmpty, resolved.collectionType);
}

/** Some sources by the next key of each, the least first: a binary heap. */
class LeastFirst {
  private readonly heap: number[] = [];
  private readonly keys: unknown[] = [];

  constructor(private readonly cmp: (a: unknown, b: unknown) => number) {}

  /** The source whose key is least, or none when no source is left. */
  get least(): number | undefined {
    return this.heap[0];
  }

  /** Takes every source out. */
  clear(): void {
    this.heap.length = 0;
  }

  /** Puts a source in, by its next key. */
  push(source: number, key: unknown): void {
    this.keys[source] = key;
    let i = this.heap.length;
    this.heap.push(source);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.cmp(key, this.keys[this.heap[parent]!]) >= 0) break;
      this.heap[i] = this.heap[parent]!;
      i = parent;
    }
    this.heap[i] = source;
  }

  /** Takes the least source out. */
  pop(): void {
    const last = this.heap.pop()!;
    if (this.heap.length > 0) this.settle(last);
  }

  /** Gives the least source its next key, which is past the one it had. */
  replace(key: unknown): void {
    const source = this.heap[0]!;
    this.keys[source] = key;
    this.settle(source);
  }

  /** Puts a source at the top, and down to where its key belongs. */
  private settle(source: number): void {
    const key = this.keys[source];
    const size = this.heap.length;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= size) break;
      if (child + 1 < size && this.cmp(this.keys[this.heap[child + 1]!], this.keys[this.heap[child]!]) < 0) child++;
      if (this.cmp(key, this.keys[this.heap[child]!]) <= 0) break;
      this.heap[i] = this.heap[child]!;
      i = child;
    }
    this.heap[i] = source;
  }
}

/** One source's rows, read forwards over the segments read ahead, one of them in hand. */
class SourceRows {
  /** The source's next row. */
  next = 0;
  /** The row {@link aim} aimed at last. */
  aimed = 0;
  /** The segment holding the next row: its place, its first row, the row after its last, and its rows, once {@link read}. */
  private index = 0;
  private base = 0;
  private end: number;
  private segment: DecodedSegment | undefined;

  /**
   * @param segments - The source
   * @param ahead - The segments read ahead, this source's among them
   * @param places - The place there of each of this source's, by its index
   */
  constructor(
    private readonly segments: DatasetSegments,
    private readonly ahead: SegmentsAhead,
    private readonly places: ReadonlyMap<number, number>,
  ) {
    this.end = segments.cumulative[0]!;
  }

  /** Whether every row of the source is passed. */
  get done(): boolean {
    return this.next >= this.segments.elementCount;
  }

  /** Passes the rows before one, and lets go of the segments that hold no other. */
  passTo(row: number): void {
    this.next = row;
    if (row < this.end) return;
    const { cumulative, segmentCount } = this.segments;
    const index = this.done ? segmentCount : segmentOfRow(cumulative, row);
    for (; this.index < index; this.index++) {
      const place = this.places.get(this.index);
      if (place !== undefined) this.ahead.letGo(place);
    }
    this.segment = undefined;
    this.base = rowsBefore(cumulative, index);
    this.end = this.done ? this.base : cumulative[index]!;
  }

  /**
   * Aims at the last of the next `rows` rows, or, where that row's segment is
   * not in hand, at that segment's first, whose key its fence is.
   *
   * @returns The key aimed at, or `undefined` when the next row's own segment
   *   is to be {@link read} first
   */
  aim(rows: number): unknown {
    const { cumulative, elementCount } = this.segments;
    const row = Math.min(this.next + rows, elementCount) - 1;
    if (row >= this.end) {
      const index = segmentOfRow(cumulative, row);
      this.aimed = rowsBefore(cumulative, index);
      return readFence(this.segments, index);
    }
    if (row > this.base && this.segment !== undefined) {
      this.aimed = row;
      return this.segment.key(row - this.base);
    }
    if (this.next > this.base) return undefined;
    this.aimed = this.base;
    return readFence(this.segments, this.index);
  }

  /**
   * Takes the next row's segment in hand, once it is read.
   *
   * @returns Its rows, or `undefined` when a deadline left it unread, or no span
   *   was to need it
   */
  async read(): Promise<DecodedSegment | undefined> {
    const place = this.places.get(this.index);
    if (this.segment === undefined && place !== undefined) this.segment = await this.ahead.segment(place);
    return this.segment;
  }

  /** What a read takes of the next row, once {@link aim} has aimed at it: `undefined` until its segment is {@link read}. */
  take(part: RowPart): unknown {
    return this.segment === undefined ? undefined : part(this.segment, this.next - this.base);
  }
}

/** Where some spans' rows may lie, by the sources' fences alone. */
interface Layout {
  /** Every segment they may lie in, in the order the spans need them. */
  readonly needed: readonly SegmentRef[];
  /** For each source, the place there of each of its segments, by its index. */
  readonly places: readonly ReadonlyMap<number, number>[];
  /** For each span, a row of each source that its first row is not before. */
  readonly starts: readonly (readonly number[])[];
}

/**
 * The merge of two or more sources' entry indexes, none of them empty, in the
 * canonical order of their keys.
 */
export class VirtualCompositeIndex {
  readonly sources: readonly DatasetSegments[];
  readonly typeValue: EastTypeValue;
  readonly keyType: EastTypeValue;
  readonly elementCount: number;
  readonly bytes: number;
  readonly segmentCount: number;
  private readonly cmp: (a: unknown, b: unknown) => number;

  constructor(sources: readonly DatasetSegments[], typeValue: EastTypeValue) {
    const keyType = segmentKeyTypeOf(typeValue);
    if (keyType === null) {
      throw new SegmentCorruptError(`VirtualCompositeIndex requires a Set or Dict collection type, got ${typeValue.type}`);
    }
    this.sources = sources;
    this.typeValue = typeValue;
    this.keyType = keyType;
    this.cmp = comparators(keyType);
    let elementCount = 0;
    let bytes = 0;
    let segmentCount = 0;
    for (const s of sources) {
      elementCount += s.elementCount;
      bytes += s.bytes;
      segmentCount += s.segmentCount;
    }
    this.elementCount = elementCount;
    this.bytes = bytes;
    this.segmentCount = segmentCount;
  }

  /**
   * The rows in some spans of the merge, in order, each a part of its row: the
   * segments they may lie in read once, several at a time, through the kept
   * segments, ahead of the merge over them, and each let go once its source is
   * past it.
   *
   * @remarks
   * As a plain collection's rows are read (`dataset-reads.ts`): given a
   * deadline, no segment read starts past it, and the rows are those the
   * segments read before it reach, up to the first that needs one left unread.
   * The merge itself goes on whatever the time, giving the event loop its turns
   * ({@link Pace}).
   *
   * @param storage - The backend the index is read through
   * @param repo - The repository it is in
   * @param spans - The rows: ascending, disjoint, each inside the merge
   * @param part - What to take of each row
   * @param deadline - When no segment read may start, on `Date.now()`'s clock, if any
   * @returns The parts, span after span: all of them, or under a deadline the
   *   first so many, at least one
   * @throws {SegmentCorruptError} When a segment does not hold what its manifest
   *   says of it
   * @throws {DeadlinePassedError} When the deadline passed before the segments
   *   of the spans' first row were read
   */
  async rowsIn(
    storage: StorageBackend, repo: string, spans: readonly RowSpan[], part: RowPart, deadline?: number,
  ): Promise<unknown[]> {
    const asked = spans.filter(({ from, to }) => to > from);
    if (asked.length === 0) return [];
    const pace = new Pace();
    const { needed, places, starts } = await this.layout(asked, pace);
    const ahead = new SegmentsAhead(storage, repo, needed, deadline);

    const sources = this.sources.map((segments, s) => new SourceRows(segments, ahead, places[s]!));
    const byKey = new LeastFirst(this.cmp);
    const out: unknown[] = [];
    // The rows passed, over every source; how many rows on each is aimed, none
    // when they are to be aimed again; and whether one has a segment to read
    // before it can be.
    let passed = 0;
    let step = 0;
    let unread = false;
    const aimAll = (rows: number): void => {
      step = rows;
      unread = false;
      byKey.clear();
      for (const [s, source] of sources.entries()) {
        if (source.done) continue;
        const key = source.aim(rows);
        if (key === undefined) unread = true;
        else byKey.push(s, key);
      }
    };
    /** Passes the source aimed at the least key up to that row, and aims it again. */
    const pass = (source: SourceRows): void => {
      passed += source.aimed + 1 - source.next;
      source.passTo(source.aimed + 1);
      if (source.done) return byKey.pop();
      const key = source.aim(step);
      if (key === undefined) unread = true;
      else byKey.replace(key);
    };
    /** The source aimed at the least key: none while one has a segment to read first. */
    const least = (): SourceRows | undefined => (unread || byKey.least === undefined ? undefined : sources[byKey.least]);
    /** The same, once those segments are read: none when one is left unread. */
    const leastRead = async (): Promise<SourceRows | undefined> => {
      for (const source of sources) {
        if (!source.done && source.aim(step) === undefined && await source.read() === undefined) return undefined;
      }
      aimAll(step);
      return least();
    };
    const short = (): unknown[] => {
      if (deadline !== undefined) return reached(out, 'row');
      throw new SegmentCorruptError('beast2 v5: a composite index\'s rows are not where its fences place them — its segments are not strictly ascending');
    };

    try {
      for (const [i, { from, to }] of asked.entries()) {
        for (const [s, source] of sources.entries()) {
          const start = starts[i]![s]!;
          if (start <= source.next) continue;
          passed += start - source.next;
          source.passTo(start);
          step = 0;
        }
        // Up to the span's first row. Aimed `step` rows on, each source has at
        // most `step - 1` rows before the least key aimed at, but the one it is
        // of, which has `step` to it: while there are that many to pass, all of
        // that one's are among them.
        while (passed < from) {
          const left = from - passed;
          const rows = left <= ROWS_PASSED_SINGLY * sources.length ? 1 : Math.floor(left / (2 * sources.length));
          if (rows !== step) aimAll(rows);
          while (from - passed > sources.length * (step - 1)) {
            const source = least() ?? await leastRead();
            if (source === undefined) return short();
            pass(source);
            if (pace.due()) await pace.turn();
          }
        }
        if (step !== 1) aimAll(1);
        while (passed < to) {
          const source = least() ?? await leastRead();
          if (source === undefined) return short();
          let row = source.take(part);
          if (row === undefined) {
            if (await source.read() === undefined) return short();
            row = source.take(part);
          }
          out.push(row);
          pass(source);
          if (pace.due()) await pace.turn();
        }
      }
      return out;
    } finally {
      await ahead.close();
    }
  }

  /**
   * Where some spans' rows may lie, by the sources' fences, which reads
   * nothing.
   *
   * @remarks
   * Take the segments of every source in the order of their fences. Every row
   * before a fence is in a segment before it, so a row with at least as many
   * rows before it as those segments hold is not before the fence; and every
   * row of those segments is before the fence but the ones of each source's
   * last, so a row with fewer rows before it than the others hold is before
   * the fence. Between two such fences a row lies in the last segment of a
   * source begun by the first, or in one begun since.
   *
   * @param spans - The rows: ascending, disjoint, none empty
   * @param pace - The read's pace
   * @returns The segments, and where each span's merge may start
   */
  private async layout(spans: readonly RowSpan[], pace: Pace): Promise<Layout> {
    const { sources } = this;
    const countBefore = (begun: readonly number[]): number =>
      sources.reduce((sum, { cumulative }, s) => sum + rowsBefore(cumulative, begun[s]!), 0);
    // The rows of each source before its last segment begun, summed
    const surelyBefore = (begun: readonly number[]): number =>
      sources.reduce((sum, { cumulative }, s) => sum + (begun[s]! === 0 ? 0 : rowsBefore(cumulative, begun[s]! - 1)), 0);
    const first = this.begun((begun, s) => countBefore(begun) - sources[s]!.counts[begun[s]! - 1]! <= spans[0]!.from);
    const last = this.begun((begun) => surelyBefore(begun) < spans[spans.length - 1]!.to);

    // The segments begun after the first span's first row may be, up to the
    // last span's end, in the order of their fences
    const later: { readonly source: number; readonly index: number }[] = [];
    const byFence = new LeastFirst(this.cmp);
    const next = [...first];
    for (const [s, segments] of sources.entries()) if (next[s]! < last[s]!) byFence.push(s, readFence(segments, next[s]!));
    for (let source = byFence.least; source !== undefined; source = byFence.least) {
      later.push({ source, index: next[source]!++ });
      if (next[source]! < last[source]!) byFence.replace(readFence(sources[source]!, next[source]!));
      else byFence.pop();
      if (pace.due()) await pace.turn();
    }

    const needed: SegmentRef[] = [];
    const places = sources.map(() => new Map<number, number>());
    const named = sources.map(() => -1);
    const need = (source: number, index: number): void => {
      if (index <= named[source]!) return;
      named[source] = index;
      places[source]!.set(index, needed.length);
      needed.push({ segments: sources[source]!, index });
    };
    // Each source's last segment begun by the span's first row, and the rows
    // of every segment begun; and how far on the span's end is
    const current = first.map((begun) => begun - 1);
    let held = countBefore(first);
    let begins = 0;
    let before = surelyBefore(first);
    let ends = 0;
    const starts: number[][] = [];
    let start: number[] | undefined;
    for (const { from, to } of spans) {
      for (; begins < later.length && held <= from; begins++) {
        const { source, index } = later[begins]!;
        current[source] = index;
        held += sources[source]!.counts[index]!;
        start = undefined;
      }
      start ??= current.map((index, s) => (index < 0 ? 0 : rowsBefore(sources[s]!.cumulative, index)));
      starts.push(start);
      for (const [s, index] of current.entries()) if (index >= 0) need(s, index);
      for (; ends < later.length; ends++) {
        const { source, index } = later[ends]!;
        const sure = index === 0 ? 0 : sources[source]!.counts[index - 1]!;
        if (before + sure >= to) break;
        before += sure;
        if (ends >= begins) need(source, index);
      }
    }
    return { needed, places, starts };
  }

  /**
   * How many of each source's segments are begun by the last fence, in the
   * order of the fences, that a condition holds at: a bisect of the fences,
   * which reads nothing.
   *
   * @param holds - The condition, true, then false, over the fences in order:
   *   of how many of each source's segments are begun by the fence, its own
   *   among them, and which source it is of
   * @returns Each source's count: none when it holds at no fence
   */
  private begun(holds: (begun: readonly number[], source: number) => boolean): number[] {
    let lo = this.sources.map(() => 0);
    let hi = this.sources.map(({ segmentCount }) => segmentCount);
    for (;;) {
      // The source with the most fences yet to place
      let source = 0;
      for (let s = 1; s < lo.length; s++) if (hi[s]! - lo[s]! > hi[source]! - lo[source]!) source = s;
      const open = hi[source]! - lo[source]!;
      if (open === 0) return lo;
      const asked = lo[source]! + (open >> 1);
      const fence = readFence(this.sources[source]!, asked);
      const begun = this.sources.map((segments, s) => (s === source ? asked + 1
        : lo[s]! + firstWhere(hi[s]! - lo[s]!, (i) => this.cmp(readFence(segments, lo[s]! + i), fence) > 0)));
      if (holds(begun, source)) {
        lo = begun;
      } else {
        begun[source] = asked;
        hi = begun;
      }
    }
  }
}
