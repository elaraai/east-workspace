/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Lazy pager-backed collection values.
 *
 * {@link openBeast2LazyFor} opens an indexed v5 collection blob as an
 * ordinary East runtime value — a `SortedMap`, `SortedSet`, or array — whose
 * cheap operations are served from the blob's segment index without decoding
 * the whole collection:
 *
 * - `size` / `length` come from the index (O(1)),
 * - iteration streams one decoded segment at a time (O(segment) memory) —
 *   from the first key, or from a key (`entries(firstKey)`), which seeks
 *   the owning segment through the fences and streams from there,
 * - keyed lookups (`get` / `has`, Array index reads) decode one segment via
 *   the fence index,
 * - a key range of a Set or Dict (`range`) is a lazy value of its own, read
 *   through the same pager ({@link Beast2PagesView}): making it reads
 *   nothing, its size places its two ends, a keyed read tests its bounds
 *   first, and iterating it reads its segments, each once,
 *
 * and every other operation — mutation, set algebra — transparently
 * hydrates the container (the whole-decode that would have happened anyway)
 * and then behaves exactly like the eager value. Object identity is stable
 * across hydration, so host-side iteration locks and freezes keyed on the
 * value keep working.
 *
 * Compiled East code meets a lazy value where east-c meets a paged one: a
 * loop walks a Set or Dict as east-c's paged loop does ({@link loopWalk}), each
 * segment of an Array or a Dict decoded to the fields the loop's body reads
 * ({@link loopEntries}), and a container a lazy value goes into reads it whole
 * ({@link readLazyWhole}), so a corrupt input fails at the same node in every
 * runtime.
 *
 * This is what lets a task runner open a huge collection input lazily: a
 * body that only iterates it once, or reads a few keys, never pays the whole
 * decode — while a body that does anything else gets the eager value's exact
 * semantics. What a lazy value's reads came to — the segments they decoded,
 * and whether an operation read it whole — {@link beast2LazyStats} says, for a
 * runner's account of its inputs.
 */

import { type EastTypeValue } from "../../../type_of_type.js";
import type { EastType, ValueTypeOf } from "../../../types.js";
import { compareFor } from "../../../comparison.js";
import { LazyReadError } from "../../../error.js";
import { markFrozen } from "../../../frozen.js";
import { SortedMap } from "../../../containers/sortedmap.js";
import { SortedSet } from "../../../containers/sortedset.js";
import { builtinIterator } from "../../../containers/iterators.js";
import type { KeyTest } from "../../../containers/range.js";
import { asTypeValue } from "./type-section.js";
import { isSegmentedRoot } from "./codec.js";
import { Beast2Pages, type Beast2PagesOptions, type SegmentDecoder } from "./stream.js";
import { countPagedLoopSegment, type LoopProjector } from "./project.js";
import { type Beast2SyncRangeReader } from "./range.js";
import { type Beast2ManifestSource } from "./manifest.js";
import { Beast2PagesView, type KeyedPages } from "./view.js";

/** The canonical-order violation error, in the eager decoders' words —
 *  the same sentence on every runtime for the same blob. */
function orderError(kind: "Set" | "Dict"): LazyReadError {
  return new LazyReadError(`beast2 v5: ${kind === "Dict" ? "Dict keys" : "Set elements"} are not strictly ascending in East order — the wire must hold the canonical value (corrupt or pre-contract blob)`);
}

/** Makes one read from the pager, raising its failure — corrupt bytes, or a
 *  segment that could not be fetched — as a {@link LazyReadError}, which
 *  compiled East code raises at the operation that made the read. */
function served<R>(read: () => R): R {
  try {
    return read();
  } catch (err) {
    throw new LazyReadError((err as Error)?.message ?? String(err), { cause: err });
  }
}

/** Streams a Dict blob's entries segment by segment in canonical order,
 *  validating the cross-segment ascent the eager decoder enforces — from the
 *  first key, or from `from`, whose owning segment the pager seeks through
 *  its verified fences (every fence probed and checked to ascend, once per
 *  pager, exactly as a keyed read does) with the keys before it skipped.
 *  East values are never `undefined`, which here means no lower bound. */
function* lazyDictEntries<K, V>(pages: KeyedPages, cmp: (a: K, b: K) => number, from?: K): Generator<[K, V]> {
  let prev: K | undefined;
  let has = false;
  const start = from === undefined ? 0 : served(() => pages.segmentFor(from as never));
  for (let i = start; i < pages.segmentCount; i++) {
    const segment = served(() => pages.segment(i)) as Map<K, V>;
    for (const [k, v] of segment) {
      if (has && cmp(prev as K, k) >= 0) throw orderError("Dict");
      prev = k;
      has = true;
      if (from !== undefined && cmp(k, from) < 0) continue;
      yield [k, v];
    }
  }
}

/** Streams a Set blob's elements segment by segment in canonical order,
 *  validating the cross-segment ascent the eager decoder enforces — from the
 *  first element, or from `from`, exactly as {@link lazyDictEntries}. */
function* lazySetKeys<K>(pages: KeyedPages, cmp: (a: K, b: K) => number, from?: K): Generator<K> {
  let prev: K | undefined;
  let has = false;
  const start = from === undefined ? 0 : served(() => pages.segmentFor(from as never));
  for (let i = start; i < pages.segmentCount; i++) {
    const segment = served(() => pages.segment(i)) as Set<K>;
    for (const k of segment) {
      if (has && cmp(prev as K, k) >= 0) throw orderError("Set");
      prev = k;
      has = true;
      if (from !== undefined && cmp(k, from) < 0) continue;
      yield k;
    }
  }
}

/** The least key of a Set or Dict still read from its pager: its first
 *  segment's fence, which decodes no segment. Every fence is verified to
 *  ascend, once per pager, as a keyed read verifies them, so a corrupt blob
 *  fails here rather than give a key that is not its least. `undefined` for an
 *  empty one. */
function leastKey<K>(pages: KeyedPages): K | undefined {
  if (pages.elementCount === 0) return undefined;
  return served(() => {
    const key = pages.fence(0);
    pages.segmentFor(key as never);
    return key as K;
  });
}

/** The greatest key of a Set or Dict still read from its pager: the last key
 *  of its last segment, the one segment it decodes, through the cache and
 *  checked as a keyed read checks the segment it lands in. `undefined` for an
 *  empty one. */
function greatestKey<K>(pages: KeyedPages): K | undefined {
  const n = pages.segmentCount;
  if (n === 0) return undefined;
  return served(() => pages.segmentKept(n - 1) as SortedMap<K, unknown> | SortedSet<K>).maxKey();
}

/** The key of a lazy value's method that reads it whole — one property
 *  lookup, cheap on the eager values a constructor is given far more
 *  often. */
const READ_WHOLE = Symbol("east.lazy.readWhole");

/** The key of a lazy value's method that says what reading it has come to
 *  ({@link beast2LazyStats}). */
const LAZY_STATS = Symbol("east.lazy.stats");

/**
 * Options accepted by {@link openBeast2LazyFor}: the decode options, the
 * decoded weight its pager's cache keeps (`cacheBytes`), and the gauge a whole
 * read of the value is weighed by.
 */
export type Beast2LazyOptions = Beast2PagesOptions & {
  /** The process's resident memory now, in bytes. It is read before and after
   *  an operation the pager cannot serve reads the value whole, so the value
   *  can say what that read added ({@link beast2LazyStats}). Core reads no
   *  process state of its own, so a runner passes it: east-node's reads
   *  `process.memoryUsage.rss()`. Without it, a whole read adds 0. */
  resident?: () => number;
};

/**
 * What reading a lazily opened collection has come to — the account a
 * runner's `-v` gives of each input it opened lazily, which east-c's pager
 * keeps for its runners too.
 */
export type Beast2LazyStats = {
  /** The segments the collection is stored in. */
  segments: number;
  /** The segment decodes its reads have made: above `segments` when its reads
   *  decoded a segment again — a scan repeated, which keeps no segment, or a
   *  read of one the pager's cache had let go. */
  segmentsDecoded: number;
  /** The segment fences its reads probed. */
  fencesProbed: number;
  /** Whether an operation the pager cannot serve has read it whole. */
  hydrated: boolean;
  /** What that whole read added to resident memory, in bytes, by the
   *  `resident` gauge the value was opened with: 0 without a gauge, and
   *  before the value is read whole. */
  hydratedBytes: number;
};

/** A lazy value's account of its reads: its pager's, and what reading it
 *  whole added — `undefined` until an operation the pager cannot serve has. A
 *  range's reads are its source's pager's, and counted there. */
function statsOf(read: KeyedPages, wholeBytes: number | undefined): Beast2LazyStats {
  const pages = read instanceof Beast2PagesView ? read.source : read as Beast2Pages;
  return {
    segments: pages.segmentCount,
    segmentsDecoded: pages.segmentsDecoded,
    fencesProbed: pages.fencesProbed,
    hydrated: wholeBytes !== undefined,
    hydratedBytes: wholeBytes ?? 0,
  };
}

/** What a whole read that began at `before` added to resident memory by
 *  `resident`: 0 without a gauge, and never below 0. */
function grownSince(resident: (() => number) | undefined, before: number): number {
  return resident === undefined ? 0 : Math.max(0, resident() - before);
}

/** Decodes segment `i` for a compiled loop, and counts it
 *  ({@link countPagedLoopSegment}): by `projection` when the loop has one and
 *  the pager can decode the segment to it — a range's end segment it cannot,
 *  and says so, so none is attempted — and by `whole` otherwise or when the
 *  projected decode fails, as east-c's paged loop retries one, so a
 *  back-reference that crosses the projection decodes whole, and a corrupt
 *  segment fails in the whole decode's words. */
function loopSegment(pages: KeyedPages, i: number, projection: SegmentDecoder | null, whole: () => unknown): unknown {
  if (projection !== null && pages.projects(i)) {
    try {
      const segment = pages.segmentProjected(i, projection);
      countPagedLoopSegment(true);
      return segment;
    } catch {
      // Decoded whole below, which raises a failure that is not the
      // projection's own.
    }
  }
  countPagedLoopSegment(false);
  return whole();
}

/** Streams a Set or Dict blob's elements — pairs, for a Dict — as east-c's
 *  paged loop walks them: every segment fence verified before the first
 *  element, and each segment checked against the next fence as it is read. A
 *  Dict's segments decode their values by `projection`, when one is given. */
function* walkDisjoint<E>(pages: KeyedPages, projection: SegmentDecoder | null): Generator<E> {
  for (let i = 0; i < pages.segmentCount; i++) {
    yield* served(() => loopSegment(pages, i, projection, () => pages.segmentDisjoint(i))) as Iterable<E>;
  }
}

/**
 * A {@link SortedMap} served lazily from an indexed blob.
 *
 * Reads (`size`, `get`, `has`, iteration — whole, or from a key —, `minKey`,
 * `maxKey`) are answered from the pager; anything else hydrates first. Not
 * constructed directly — see {@link openBeast2LazyFor}.
 */
class LazySortedMap<K, V> extends SortedMap<K, V> {
  private hydrated = false;
  /** What reading the map whole added to resident memory, once an operation
   *  the pager cannot serve has; `undefined` until then. */
  private wholeBytes: number | undefined;
  /** The greatest key, once {@link maxKey} has read it from the last segment:
   *  the map cannot change unread, so the segment is decoded once. */
  private greatest: K | undefined;

  // A frozen lazy map cannot be Object.freeze'd — hydration writes through
  // its own internals — so the flag guards the mutators and the frozen
  // registry carries the brand (see openBeast2LazyFor).
  constructor(
    private readonly pages: KeyedPages,
    private readonly wire: EastTypeValue,
    private readonly cmp: (a: K, b: K) => number,
    private readonly frozen: boolean = false,
    private readonly resident?: () => number,
  ) {
    super(undefined, cmp);
  }

  /** Decodes every segment into the underlying B-tree once, weighing what that
   *  adds to resident memory. A read that fails leaves the map unread rather
   *  than half-filled, so the next access reads again. Every read goes to the
   *  whole map from here, so the segments the pager's cache kept go. */
  private hydrate(): void {
    if (this.hydrated) return;
    const before = this.resident?.() ?? 0;
    try {
      for (const [k, v] of lazyDictEntries<K, V>(this.pages, this.cmp)) {
        super.set(k, v);
      }
    } catch (err) {
      super.clear();
      throw err;
    }
    this.hydrated = true;
    this.wholeBytes = grownSince(this.resident, before);
    this.pages.clearCache();
  }

  /** What {@link readLazyWhole} runs. */
  [READ_WHOLE](): void {
    this.hydrate();
  }

  /** What {@link beast2LazyStats} reads. */
  [LAZY_STATS](): Beast2LazyStats {
    return statsOf(this.pages, this.wholeBytes);
  }

  /** The entries a compiled loop walks ({@link loopWalk}), each segment's
   *  values decoded by the projection `projector` gives for the map's type. */
  loopWalk(projector: LoopProjector | null): Iterable<[K, V]> {
    return this.hydrated ? super.entries() : walkDisjoint<[K, V]>(this.pages, projector?.(this.wire) ?? null);
  }

  override get size(): number {
    return this.hydrated ? super.size : this.pages.elementCount;
  }

  override get(key: K): V | undefined {
    if (this.hydrated) return super.get(key);
    return served(() => this.pages.get(key as never)) as V | undefined;
  }

  override has(key: K): boolean {
    return this.hydrated ? super.has(key) : this.get(key) !== undefined;
  }

  override set(key: K, value: V): this {
    // Refuse BEFORE hydrating — a doomed write must not pay a whole decode.
    if (this.frozen) {
      throw new TypeError("Cannot modify frozen SortedMap");
    }
    this.hydrate();
    return super.set(key, value);
  }

  override delete(key: K): boolean {
    if (this.frozen) {
      throw new TypeError("Cannot modify frozen SortedMap");
    }
    this.hydrate();
    return super.delete(key);
  }

  override clear(): void {
    // Skip decoding just to discard it — an empty tree plus the hydrated
    // flag IS the cleared state.
    if (this.frozen || Object.isFrozen(this)) {
      throw new TypeError("Cannot modify frozen SortedMap");
    }
    this.hydrated = true;
    super.clear();
    this.pages.clearCache();
  }

  override forEach(callbackfn: (value: V, key: K, map: Map<K, V>) => void, thisArg?: unknown): void {
    if (this.hydrated) {
      super.forEach(callbackfn, thisArg);
      return;
    }
    for (const [k, v] of lazyDictEntries<K, V>(this.pages, this.cmp)) {
      callbackfn.call(thisArg, v, k, this);
    }
  }

  override minKey(): K | undefined {
    return this.hydrated ? super.minKey() : leastKey<K>(this.pages);
  }

  override maxKey(): K | undefined {
    if (this.hydrated) return super.maxKey();
    if (this.greatest === undefined) this.greatest = greatestKey<K>(this.pages);
    return this.greatest;
  }

  override keys(firstKey?: K): MapIterator<K> {
    if (!this.hydrated) {
      const pages = this.pages;
      const cmp = this.cmp;
      return builtinIterator((function* () {
        for (const [k] of lazyDictEntries<K, V>(pages, cmp, firstKey)) yield k;
      })()) as MapIterator<K>;
    }
    return super.keys(firstKey);
  }

  override values(firstKey?: K): MapIterator<V> {
    if (!this.hydrated) {
      const pages = this.pages;
      const cmp = this.cmp;
      return builtinIterator((function* () {
        for (const [, v] of lazyDictEntries<K, V>(pages, cmp, firstKey)) yield v;
      })()) as MapIterator<V>;
    }
    return super.values(firstKey);
  }

  override entries(firstKey?: K): MapIterator<[K, V]> {
    if (!this.hydrated) {
      return builtinIterator(lazyDictEntries<K, V>(this.pages, this.cmp, firstKey)) as MapIterator<[K, V]>;
    }
    return super.entries(firstKey);
  }

  /** A range of a map still read from its pager is a lazy map of its own,
   *  read through the same pager: a new collection, not frozen whatever this
   *  one is, whose entries decode as this one's do. It holds what the pager
   *  holds, so reading this map whole afterwards, or changing it, changes no
   *  range taken before. A map already read whole gives the range of what it
   *  holds now. */
  override range(from?: KeyTest<K>, to?: KeyTest<K>): SortedMap<K, V> {
    if (this.hydrated) return super.range(from, to);
    const view = new Beast2PagesView(this.pages as Beast2Pages | Beast2PagesView, from as KeyTest<unknown> | undefined, to as KeyTest<unknown> | undefined);
    return new LazySortedMap<K, V>(view, this.wire, this.cmp, false, this.resident);
  }

  override [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }
}

/**
 * A {@link SortedSet} served lazily from an indexed blob.
 *
 * Reads (`size`, `has`, iteration — whole, or from an element —, `minKey`,
 * `maxKey`) are answered from the pager; anything else — including the
 * set-algebra methods, which walk the underlying B-tree directly — hydrates
 * first. Not constructed directly — see {@link openBeast2LazyFor}.
 */
class LazySortedSet<K> extends SortedSet<K> {
  private hydrated = false;
  /** What reading the set whole added to resident memory, once an operation
   *  the pager cannot serve has; `undefined` until then. */
  private wholeBytes: number | undefined;
  /** The greatest element, once {@link maxKey} has read it from the last
   *  segment: the set cannot change unread, so the segment is decoded once. */
  private greatest: K | undefined;

  // A frozen lazy set cannot be Object.freeze'd — hydration writes through
  // its own internals — so the flag guards the mutators and the frozen
  // registry carries the brand (see openBeast2LazyFor).
  constructor(
    private readonly pages: KeyedPages,
    private readonly cmp: (a: K, b: K) => number,
    private readonly frozen: boolean = false,
    private readonly resident?: () => number,
  ) {
    super(undefined, cmp);
  }

  /** Decodes every segment into the underlying B-tree once, weighing what that
   *  adds to resident memory. A read that fails leaves the set unread rather
   *  than half-filled, so the next access reads again. Every read goes to the
   *  whole set from here, so the segments the pager's cache kept go. */
  private hydrate(): void {
    if (this.hydrated) return;
    const before = this.resident?.() ?? 0;
    try {
      for (const k of lazySetKeys<K>(this.pages, this.cmp)) {
        super.add(k);
      }
    } catch (err) {
      super.clear();
      throw err;
    }
    this.hydrated = true;
    this.wholeBytes = grownSince(this.resident, before);
    this.pages.clearCache();
  }

  /** What {@link readLazyWhole} runs. */
  [READ_WHOLE](): void {
    this.hydrate();
  }

  /** What {@link beast2LazyStats} reads. */
  [LAZY_STATS](): Beast2LazyStats {
    return statsOf(this.pages, this.wholeBytes);
  }

  /** The elements a compiled loop walks ({@link loopWalk}): a Set's elements
   *  are its keys, and never project. */
  loopWalk(): Iterable<K> {
    return this.hydrated ? super.keys() : walkDisjoint<K>(this.pages, null);
  }

  override get size(): number {
    return this.hydrated ? super.size : this.pages.elementCount;
  }

  override has(key: K): boolean {
    if (this.hydrated) return super.has(key);
    return served(() => this.pages.get(key as never)) !== undefined;
  }

  override add(key: K): this {
    // Refuse BEFORE hydrating — a doomed write must not pay a whole decode.
    if (this.frozen) {
      throw new TypeError("Cannot modify frozen SortedSet");
    }
    this.hydrate();
    return super.add(key);
  }

  override delete(key: K): boolean {
    if (this.frozen) {
      throw new TypeError("Cannot modify frozen SortedSet");
    }
    this.hydrate();
    return super.delete(key);
  }

  override clear(): void {
    // Skip decoding just to discard it — an empty tree plus the hydrated
    // flag IS the cleared state.
    if (this.frozen || Object.isFrozen(this)) {
      throw new TypeError("Cannot modify frozen SortedSet");
    }
    this.hydrated = true;
    super.clear();
    this.pages.clearCache();
  }

  override forEach(callbackfn: (value: K, value2: K, set: Set<K>) => void, thisArg?: unknown): void {
    if (this.hydrated) {
      super.forEach(callbackfn, thisArg);
      return;
    }
    for (const k of lazySetKeys<K>(this.pages, this.cmp)) {
      callbackfn.call(thisArg, k, k, this);
    }
  }

  override union<U>(other: ReadonlySetLike<U>): SortedSet<K | U> {
    this.hydrate();
    return super.union(other);
  }

  override intersection<U>(other: ReadonlySetLike<U>): SortedSet<K & U> {
    this.hydrate();
    return super.intersection(other);
  }

  override difference<U>(other: ReadonlySetLike<U>): SortedSet<K> {
    this.hydrate();
    return super.difference(other);
  }

  override symmetricDifference<U>(other: ReadonlySetLike<U>): SortedSet<K | U> {
    this.hydrate();
    return super.symmetricDifference(other);
  }

  /** A range of a set still read from its pager is a lazy set of its own,
   *  read through the same pager, as a lazy map's range is. */
  override range(from?: KeyTest<K>, to?: KeyTest<K>): SortedSet<K> {
    if (this.hydrated) return super.range(from, to);
    const view = new Beast2PagesView(this.pages as Beast2Pages | Beast2PagesView, from as KeyTest<unknown> | undefined, to as KeyTest<unknown> | undefined);
    return new LazySortedSet<K>(view, this.cmp, false, this.resident);
  }

  override isSubsetOf(other: ReadonlySetLike<unknown>): boolean {
    this.hydrate();
    return super.isSubsetOf(other);
  }

  override isSupersetOf(other: ReadonlySetLike<unknown>): boolean {
    this.hydrate();
    return super.isSupersetOf(other);
  }

  override isDisjointFrom(other: ReadonlySetLike<unknown>): boolean {
    this.hydrate();
    return super.isDisjointFrom(other);
  }

  override minKey(): K | undefined {
    return this.hydrated ? super.minKey() : leastKey<K>(this.pages);
  }

  override maxKey(): K | undefined {
    if (this.hydrated) return super.maxKey();
    if (this.greatest === undefined) this.greatest = greatestKey<K>(this.pages);
    return this.greatest;
  }

  override keys(firstKey?: K): SetIterator<K> {
    if (!this.hydrated) {
      return builtinIterator(lazySetKeys<K>(this.pages, this.cmp, firstKey)) as SetIterator<K>;
    }
    return super.keys(firstKey);
  }

  override values(firstKey?: K): SetIterator<K> {
    return this.keys(firstKey);
  }

  override entries(firstKey?: K): SetIterator<[K, K]> {
    if (!this.hydrated) {
      const pages = this.pages;
      const cmp = this.cmp;
      return builtinIterator((function* () {
        for (const k of lazySetKeys<K>(pages, cmp, firstKey)) yield [k, k] as [K, K];
      })()) as SetIterator<[K, K]>;
    }
    return super.entries(firstKey);
  }

  override [Symbol.iterator](): SetIterator<K> {
    return this.keys();
  }
}

/** Array method names that stream from the pager without hydrating. */
const LAZY_ARRAY_READS = new Set<PropertyKey>(["entries", "keys", "values", "forEach", Symbol.iterator]);

/** The key of a lazy Array's method that walks it for a compiled loop
 *  ({@link loopEntries}). */
const LOOP_ENTRIES = Symbol("east.lazy.loopEntries");

/** Builds a lazy Array value as a proxy over a real (initially empty)
 *  array: `length`, index reads and single-pass iteration are served from
 *  the pager, and a property no array has is absent; any other access
 *  hydrates the target array in place. The proxy IS the value, so identity-keyed host state (iteration locks,
 *  freezes) survives hydration. */
function lazyArray(pages: Beast2Pages, wire: EastTypeValue, frozen: boolean = false, resident?: () => number): unknown[] {
  const target: unknown[] = [];
  let hydrated = false;
  // What reading the array whole added to resident memory, once an operation
  // the pager cannot serve has.
  let wholeBytes: number | undefined;
  // A read that fails leaves the array unread rather than half-filled, so
  // the next access reads again. Every read goes to the whole array from
  // there, so the segments the pager's cache kept go.
  const hydrate = (): void => {
    if (hydrated) return;
    const before = resident?.() ?? 0;
    try {
      for (let i = 0; i < pages.segmentCount; i++) {
        // Element-by-element append — a spread (`push(...segment)`) passes the
        // segment as arguments and overflows the engine's argument limit on
        // ~100k+-element segments.
        for (const item of served(() => pages.segment(i)) as unknown[]) target.push(item);
      }
    } catch (err) {
      target.length = 0;
      throw err;
    }
    hydrated = true;
    wholeBytes = grownSince(resident, before);
    pages.clearCache();
  };
  const stats = (): Beast2LazyStats => statsOf(pages, wholeBytes);
  function* elements(): Generator<unknown> {
    for (let i = 0; i < pages.segmentCount; i++) {
      yield* served(() => pages.segment(i)) as unknown[];
    }
  }
  // A compiled loop's walk: each segment decoded by the projection the loop
  // gives for the array's type, and counted.
  function* loopWalk(projector: LoopProjector | null): Generator<[number, unknown]> {
    const projection = projector?.(wire) ?? null;
    let index = 0;
    for (let i = 0; i < pages.segmentCount; i++) {
      for (const v of served(() => loopSegment(pages, i, projection, () => pages.segment(i))) as unknown[]) {
        yield [index++, v];
      }
    }
  }
  const lazyReads: Record<PropertyKey, unknown> = {
    [Symbol.iterator]: function* () { yield* elements(); },
    entries: function* () {
      let i = 0;
      for (const v of elements()) yield [i++, v] as [number, unknown];
    },
    keys: function* () {
      for (let i = 0; i < pages.elementCount; i++) yield i;
    },
    values: function* () { yield* elements(); },
    forEach: (callbackfn: (value: unknown, index: number, array: unknown[]) => void, thisArg?: unknown) => {
      let i = 0;
      for (const v of elements()) callbackfn.call(thisArg, v, i++, proxy);
    },
  };
  const proxy: unknown[] = new Proxy(target, {
    get(t, prop, receiver) {
      if (prop === READ_WHOLE) return hydrate;
      if (prop === LAZY_STATS) return stats;
      if (prop === LOOP_ENTRIES) return hydrated ? undefined : loopWalk;
      if (!hydrated) {
        if (prop === "length") return pages.elementCount;
        if (LAZY_ARRAY_READS.has(prop)) return lazyReads[prop];
        if (typeof prop === "string") {
          // Only canonical index strings are element reads — `""`, `"01"`,
          // `" 2"` or `"1e2"` are ordinary (absent) properties on an eager
          // array, and must stay so here.
          const row = Number(prop);
          if (Number.isInteger(row) && row >= 0 && String(row) === prop) {
            return row < pages.elementCount ? served(() => pages.element(row)) : undefined;
          }
        }
        // Reading the array whole gives it its elements and nothing else, so a
        // property no array has is absent whatever it holds. `then` is one: an
        // `await` asks any object for it, as a compiled async function does of
        // the collection it loops over, and must not read the input whole.
        if (!Reflect.has(t, prop)) return undefined;
        hydrate();
      }
      return Reflect.get(t, prop, receiver);
    },
    set(t, prop, value, receiver) {
      // A frozen lazy array refuses BEFORE hydrating — a doomed write must
      // not pay a whole decode. (Object.freeze cannot brand the proxy: its
      // target must stay writable for hydration.)
      if (frozen) {
        throw new TypeError("Cannot modify frozen Array");
      }
      hydrate();
      return Reflect.set(t, prop, value, receiver);
    },
    has(t, prop) {
      hydrate();
      return Reflect.has(t, prop);
    },
    ownKeys(t) {
      hydrate();
      return Reflect.ownKeys(t);
    },
    getOwnPropertyDescriptor(t, prop) {
      hydrate();
      return Reflect.getOwnPropertyDescriptor(t, prop);
    },
    defineProperty(t, prop, attributes) {
      if (frozen) {
        throw new TypeError("Cannot modify frozen Array");
      }
      hydrate();
      return Reflect.defineProperty(t, prop, attributes);
    },
    deleteProperty(t, prop) {
      if (frozen) {
        throw new TypeError("Cannot modify frozen Array");
      }
      hydrate();
      return Reflect.deleteProperty(t, prop);
    },
  });
  return proxy;
}

/**
 * What a compiled loop over a Set or Dict walks: a Set's elements, a Dict's
 * entries. A lazy one not yet read whole is walked as east-c's paged loop
 * walks one — every segment fence verified before the first element, each
 * segment checked against the next fence as it is read — so over a blob whose
 * fences descend the loop fails before its first iteration, and over segments
 * that overlap before the elements of the first that overlaps the next, where
 * east-c's fails and in its words. A Dict's segments decode their values to
 * the projection `projector` gives for its type — what the loop's body reads
 * of each — and each segment is counted (`beast2PagedLoopStats`).
 * Anything else is walked as it iterates.
 *
 * @param collection - the Set or Dict the loop walks
 * @param projector - the loop's projector, or `null` for a Set's loop
 * @returns what the loop walks
 * @internal
 */
export function loopWalk<E>(collection: Iterable<E>, projector: LoopProjector | null = null): Iterable<E> {
  if (collection instanceof LazySortedMap) return collection.loopWalk(projector) as Iterable<E>;
  if (collection instanceof LazySortedSet) return collection.loopWalk() as Iterable<E>;
  return collection;
}

/**
 * What a compiled loop over an Array walks: its entries. A lazy one not yet
 * read whole is walked a segment at a time, as east-c's paged loop walks one,
 * each segment decoded to the projection `projector` gives for its type — what
 * the loop's body reads of each element — or whole, and counted
 * (`beast2PagedLoopStats`). Anything else is walked as it iterates.
 *
 * @param array - the Array the loop walks
 * @param projector - the loop's projector
 * @returns the entries the loop walks
 * @internal
 */
export function loopEntries(array: unknown[], projector: LoopProjector): Iterable<[number, unknown]> {
  const walk = (array as { [LOOP_ENTRIES]?: (projector: LoopProjector) => Iterable<[number, unknown]> })[LOOP_ENTRIES];
  return walk === undefined ? array.entries() : walk(projector);
}

/**
 * Reads a lazy collection value whole, if `value` is one not yet read: from
 * then on it holds its elements, as the eager value does, and keeps its
 * identity. A read that fails throws a {@link LazyReadError} and leaves the
 * value unread. Any other value is left as it is.
 *
 * East-c reads a lazy value whole the moment it goes into a container — a
 * struct, an array, a variant or a ref, or a dict literal as a value — so a
 * corrupt input fails at that constructor. The compiled constructors read the
 * values they are given through this, to fail at the same node.
 *
 * @param value - an East value
 * @internal
 */
export function readLazyWhole(value: unknown): void {
  if (typeof value === "object" && value !== null) {
    (value as { [READ_WHOLE]?: () => void })[READ_WHOLE]?.();
  }
}

/**
 * Reads what reading a lazily opened collection has come to: the segment
 * decodes and fence probes its reads made, and whether an operation the pager
 * cannot serve read it whole, with what that added to resident memory.
 *
 * A runner's `-v` gives this account of each input it opened lazily, as
 * east-c's runners give theirs from east-c's pager: reads that decode segments
 * again, or an operation that read the input whole anyway, say that decoding
 * it whole before the program runs would serve the program better.
 *
 * @param value - an East value
 * @returns the account, or `undefined` when `value` is not a collection
 *   {@link openBeast2LazyFor} opened
 *
 * @example
 * ```ts
 * const open = openBeast2LazyFor(TableType, { frozen: true, resident: () => process.memoryUsage.rss() });
 * const table = open(blob);
 * table.get(42n);
 * beast2LazyStats(table);  // { segments: 4, segmentsDecoded: 1, fencesProbed: 4, hydrated: false, hydratedBytes: 0 }
 * beast2LazyStats(new Map());  // undefined
 * ```
 */
export function beast2LazyStats(value: unknown): Beast2LazyStats | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  return (value as { [LAZY_STATS]?: () => Beast2LazyStats })[LAZY_STATS]?.();
}

/**
 * Builds a curried lazy opener: `open(source)` returns an ordinary collection
 * value — a `SortedMap`, `SortedSet`, or array — backed by the blob's
 * segment index instead of a whole decode.
 *
 * `source` is the whole blob, or a {@link Beast2SyncRangeReader} over it — a
 * file descriptor with positioned reads, say — in which case the open reads
 * only the blob's tail and head, and each served read fetches exactly the
 * segment frames it decodes, so the wire bytes never sit on the heap whole.
 *
 * Size, single-pass iteration (from the first key, or from a key), and
 * keyed reads are served lazily with O(segment) decoded memory; every other
 * operation transparently hydrates
 * the value (equivalent to the whole decode) and proceeds with eager
 * semantics, so the lazy value is observationally identical to
 * `decodeBeast2For(type)(data)`.
 *
 * With `options.frozen`, the value is a frozen East value: each pager-served
 * segment decodes frozen as it materializes, mutation throws instead of
 * hydrating, and the collection compares as a value type under `Is` — see
 * {@link isBeast2LazySafe} for the wider shapes a frozen open admits.
 *
 * A read the value serves that fails — corrupt bytes, or a segment the source
 * cannot give — throws a {@link LazyReadError}, which compiled East code
 * raises at the operation that made the read. A hydration that fails leaves
 * the value unread, so the next access reads the blob again.
 *
 * What the value's reads came to — its segment decodes and fence probes, and
 * whether it was read whole, weighed by `options.resident` — is
 * {@link beast2LazyStats}'s to say.
 *
 * @param type - the collection type (Array/Set/Dict)
 * @param options - decode options (platform functions for decoded functions,
 *   frozen), the decoded weight the pager's cache keeps of the segments keyed
 *   and index reads decode (`cacheBytes`, 256 MiB by default), and the gauge a
 *   whole read of the value is weighed by
 * @returns a function opening a blob as a lazy collection value, which throws
 *   a `TypeError` when `cacheBytes` is negative or not a number
 * @throws {TypeError} When `type` is not an Array, Set or Dict type.
 */
export function openBeast2LazyFor<T extends EastType>(type: T | EastTypeValue, options?: Beast2LazyOptions): (source: Uint8Array | Beast2SyncRangeReader | Beast2ManifestSource) => ValueTypeOf<T> {
  const typeValue = asTypeValue(type);
  if (!isSegmentedRoot(typeValue)) {
    throw new TypeError(`beast2 v5 lazy values hold Array, Set or Dict roots, not ${typeValue.type}`);
  }
  const frozen = options?.frozen ?? false;
  const resident = options?.resident;
  return (source: Uint8Array | Beast2SyncRangeReader | Beast2ManifestSource) => {
    // The pages carry the decode options, so every segment (and fence) the
    // lazy value serves is decoded frozen at construction.
    const pages = new Beast2Pages(source, typeValue, options);
    let value: unknown;
    if (typeValue.type === "Array") {
      value = lazyArray(pages, typeValue, frozen, resident);
    } else if (typeValue.type === "Set") {
      const cmp = compareFor((typeValue as any).value) as (a: unknown, b: unknown) => number;
      value = new LazySortedSet(pages, cmp, frozen, resident);
    } else {
      const cmp = compareFor((typeValue as any).value.key) as (a: unknown, b: unknown) => number;
      value = new LazySortedMap(pages, typeValue, cmp, frozen, resident);
    }
    // Lazy values cannot be Object.freeze'd (hydration writes through their
    // own internals), so the registry carries the frozen brand.
    if (frozen) markFrozen(value);
    return value as ValueTypeOf<T>;
  };
}

/** Whether every value of `type` is value-semantic under the lazy contract:
 *  no East-mutable container (Array/Set/Dict/Ref) and no identity-compared
 *  or state-carrying kind (Vector/Matrix, whose `is()` is object identity;
 *  functions, whose captured environment can hold mutable state).
 *  Structs/variants/scalars compare by value and have no in-place mutation
 *  builtins, so a fresh pager-served decode of them is unobservable. */
function isLazySafeElement(type: EastTypeValue): boolean {
  switch (type.type) {
    case "Never":
    case "Null":
    case "Boolean":
    case "Integer":
    case "Float":
    case "String":
    case "DateTime":
    case "Blob":
      return true;
    case "Struct":
    case "Variant":
      return (type.value as { name: string; type: EastTypeValue }[]).every((f) => isLazySafeElement(f.type));
    case "Recursive":
      // A wrapper's content is checked once; a back-reference re-enters a
      // level already on the checked path, so it adds nothing new.
      return type.value.type === "wrapper" ? isLazySafeElement((type.value.value as { inner: EastTypeValue }).inner) : true;
    default:
      // Array/Set/Dict/Ref (mutation through a read-out element would be
      // dropped), Vector/Matrix (`is()` observes decode identity),
      // Function/AsyncFunction (captured mutable state) — eager only.
      return false;
  }
}

/** The frozen-open variant of {@link isLazySafeElement}: frozen values
 *  cannot be mutated and frozen collections (incl. Vector/Matrix) compare
 *  as value types under `Is`, so fresh per-segment decodes are unobservable
 *  for every shape except `Ref` (the explicit identity cell — identity
 *  across fresh decodes cannot be kept without pinning) and functions
 *  (a decoded closure re-creates any mutable state it captured, and its
 *  captures stay mutable even in a frozen decode). */
function isLazySafeElementFrozen(type: EastTypeValue): boolean {
  switch (type.type) {
    case "Ref":
    case "Function":
    case "AsyncFunction":
      return false;
    case "Array":
    case "Set":
      return isLazySafeElementFrozen((type as any).value as EastTypeValue);
    case "Dict": {
      const dict = (type as any).value as { key: EastTypeValue; value: EastTypeValue };
      return isLazySafeElementFrozen(dict.key) && isLazySafeElementFrozen(dict.value);
    }
    case "Struct":
    case "Variant":
      return (type.value as { name: string; type: EastTypeValue }[]).every((f) => isLazySafeElementFrozen(f.type));
    case "Recursive":
      return type.value.type === "wrapper" ? isLazySafeElementFrozen((type.value.value as { inner: EastTypeValue }).inner) : true;
    default:
      // Scalars, Blob, Vector, Matrix — all value types when frozen.
      return true;
  }
}

/** Options accepted by {@link isBeast2LazySafe}. */
export type Beast2LazySafeOptions = {
  /** Judge the shape for a frozen open ({@link openBeast2LazyFor} with
   *  `frozen`): only `Ref`- and function-bearing element shapes force the
   *  eager decode, since frozen values cannot be mutated and frozen
   *  collections compare as value types. Defaults to `false`. */
  frozen?: boolean;
};

/**
 * Decides whether a collection type may be opened lazily
 * ({@link openBeast2LazyFor}) with eager-equivalent semantics.
 *
 * A lazy value serves element reads as fresh decodes from the blob, and
 * East's runtime is reference-semantic for nested containers — so an element
 * shape that East can mutate in place (transitively containing an Array, Set,
 * Dict or Ref) must be decoded eagerly, or writes through a read-out element
 * would be silently dropped. Vector/Matrix and function elements are also
 * excluded: `is()` compares them by object identity, which fresh decodes
 * (and hydration) would change, and a decoded closure re-creates any mutable
 * state it captured. Scalar, struct and variant element shapes are safe —
 * they compare by value and have no in-place mutation builtins.
 *
 * For a **frozen** open (`options.frozen`) the gate collapses: a frozen value
 * cannot be mutated and frozen collections (including Vector/Matrix) compare
 * as value types under `Is`, so fresh per-segment decodes are unobservable
 * for every practical shape. Only `Ref`- and function-bearing element shapes
 * still force the eager (frozen) decode.
 *
 * Runners consult this before opening an input lazily; an unsafe shape falls
 * back to the eager whole decode (always correct, just not O(segment)).
 *
 * @param type - the candidate input type
 * @param options - gate options (`frozen` for frozen opens)
 * @returns `true` when the type is an Array, Set or Dict whose element (and
 *   key) shapes make lazy opening observationally equivalent to the eager
 *   decode; `false` otherwise, including for non-collection roots
 *
 * @example
 * ```ts
 * isBeast2LazySafe(DictType(IntegerType, StructType({ id: IntegerType })));  // true
 * isBeast2LazySafe(DictType(IntegerType, StructType({ xs: ArrayType(IntegerType) })));  // false — nested mutation
 * isBeast2LazySafe(DictType(IntegerType, StructType({ xs: ArrayType(IntegerType) })), { frozen: true });  // true — frozen values cannot be mutated
 * isBeast2LazySafe(StringType);  // false — not a collection root
 * ```
 */
export function isBeast2LazySafe(type: EastType | EastTypeValue, options?: Beast2LazySafeOptions): boolean {
  const typeValue = asTypeValue(type);
  if (!isSegmentedRoot(typeValue)) return false;
  const safeElement = options?.frozen ? isLazySafeElementFrozen : isLazySafeElement;
  if (typeValue.type === "Dict") {
    const dict = (typeValue as any).value as { key: EastTypeValue; value: EastTypeValue };
    return safeElement(dict.key) && safeElement(dict.value);
  }
  return safeElement((typeValue as any).value as EastTypeValue);
}
