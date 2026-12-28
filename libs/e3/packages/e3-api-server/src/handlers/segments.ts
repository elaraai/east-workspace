/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Decoded segments, kept (#1351): what every dataset route reads a collection
 * through.
 *
 * A collection is a manifest of segment objects, and a segment is the unit a
 * read fetches. It is not the unit a read decodes: a segment is walked once —
 * its keys checked, where each row starts noted, no value built (east's
 * `beast2SegmentRowsFor`) — and a search's bounds and a read's rows are then
 * decoded from its bytes, each when it is asked for. So a search of a
 * segment's keys, or a read of a few of its rows, costs the walk and those
 * rows, never every row the segment holds.
 *
 * The routes read the segments a request touches here, several at a time,
 * each once — a batch read starting none past its deadline — and each is kept
 * by its content hash, bounded by its weight: the
 * bytes it holds its rows in, which is a fraction of what the rows weigh
 * built. So a pan, a repeated window or a second search of the same segment
 * fetches and walks nothing. A segment two requests ask for at once is read
 * once, for both. A Set's segment, and one whose rows hold a function, cannot
 * be read from its bytes: it is decoded whole, kept at its decoded weight —
 * the measure every runtime's pager cache counts a segment by (east's
 * `decodedWeightFor`) — and read the same way.
 *
 * The segments every backend reads share one budget,
 * {@link DECODED_SEGMENTS_MAX_WEIGHT}, unless the host gives a backend a
 * budget of its own ({@link keepDecodedSegments}, the dataset routes'
 * `keptSegmentsBytes`): its segments are then kept apart, to that budget. A
 * host with memory to spare gives one that holds the segments its views'
 * reads land in, so a view read again walks none of them, and lets them go
 * when it is done with the backend ({@link releaseDecodedSegments}).
 *
 * A row is decoded frozen, and anew for each read, so no request can change
 * what a later one is served. An entry is keyed by the backend it was read
 * through and the repository it was read from as well as its hash, as the
 * routes' cache of opened datasets is, so two backends, or two repositories,
 * holding the same bytes never share one.
 *
 * @packageDocumentation
 */

import {
  compareFor, encodeBeast2For, fromEastTypeValue, openBeast2PagesFor, parseFor, printType, segmentKeyTypeOf, type EastTypeValue,
} from '@elaraai/east';
import { beast2SegmentRowsFor, type Beast2SegmentRows } from '@elaraai/east/internal';
import { eachAtMost, type DatasetSegments, type StorageBackend } from '@elaraai/e3-core/portable';

/** How many segment objects one request reads at once. */
export const SEGMENT_READ_CONCURRENCY = 8;

/** How many segments past the one it waits on a merge has read ahead of it
 *  ({@link SegmentsAhead}). */
export const SEGMENTS_READ_AHEAD = 64;

/** How many steps a read takes, each a row decoded or a fence compared, before
 *  it gives the event loop a turn ({@link Pace}). */
export const STEPS_PER_TURN = 16_384;

/**
 * The weight the kept segments may hold between them, in bytes, unless the
 * host gives a backend a budget of its own ({@link keepDecodedSegments}):
 * 64 MiB. The segment read last always stays, so one segment over the budget
 * is still kept, alone.
 */
export const DECODED_SEGMENTS_MAX_WEIGHT = 64 * 1024 * 1024;

/** One segment, read: its rows, each decoded when it is asked for. */
export interface DecodedSegment {
  /** How many elements (pairs, for a Dict) it holds. */
  readonly count: number;
  /**
   * A Set's element or a Dict's key at a row — what a search bisects.
   *
   * @param row - The row, from 0, within the segment
   * @returns The key, frozen
   * @throws {SegmentCorruptError} When the row's bytes do not decode
   */
  key(row: number): unknown;
  /**
   * The row as an element of its collection: an Array's item, a Set's element
   * or a Dict's `[key, value]` pair.
   *
   * @param row - The row, from 0, within the segment
   * @returns The element, its values frozen
   * @throws {SegmentCorruptError} When the row's bytes do not decode
   */
  element(row: number): unknown;
}

/** A segment's rows as east reads them, a row that does not decode answered
 *  as the segment's fault, as a segment that does not walk is. */
class Rows implements DecodedSegment {
  readonly count: number;

  constructor(private readonly rows: Beast2SegmentRows) {
    this.count = rows.count;
  }

  key(row: number): unknown {
    steps++;
    try {
      return this.rows.key(row);
    } catch (err) {
      throw corrupt(err);
    }
  }

  element(row: number): unknown {
    steps++;
    try {
      return this.rows.element(row);
    } catch (err) {
      throw corrupt(err);
    }
  }
}

/** What a segment's bytes threw, as the segment's fault: the store gave the
 *  bytes its name holds, so that they do not read as this collection's
 *  segment is never the store's. */
function corrupt(err: unknown): SegmentCorruptError {
  return new SegmentCorruptError(err instanceof Error ? err.message : String(err));
}

/** A kept segment: its read, shared while it is in flight, and its weight
 *  once it has landed. */
interface Kept {
  readonly decoded: Promise<DecodedSegment>;
  /** The weight it counts for; 0 until it has landed. */
  weight: number;
  landed: boolean;
}

/** Segments kept to one budget. */
class KeptSegments {
  /** The segments, least recently used first: the Map's order is the recency
   *  list, and a hit moves its entry last. */
  readonly entries = new Map<string, Kept>();
  /** What the landed segments weigh between them. */
  weight = 0;

  constructor(
    /** The weight they may hold between them, in bytes. */
    public budget: number,
  ) {}

  /** Lets the least recently used landed segments go until the kept weight is
   *  within the budget, keeping `keep` — the one that just landed, or the one
   *  used last — whatever it weighs. */
  evict(keep: string | undefined): void {
    for (const [key, entry] of this.entries) {
      if (this.weight <= this.budget) return;
      if (!entry.landed || key === keep) continue;
      this.entries.delete(key);
      this.weight -= entry.weight;
    }
  }

  /** The landed segment used last, if any. */
  newest(): string | undefined {
    let newest: string | undefined;
    for (const [key, entry] of this.entries) if (entry.landed) newest = key;
    return newest;
  }
}

/** The segments of every backend whose host gave it no budget of its own. */
const shared = new KeptSegments(DECODED_SEGMENTS_MAX_WEIGHT);

/** The segments of each backend whose host gave it a budget of its own. */
const own = new WeakMap<StorageBackend, KeptSegments>();

/** The same, while each backend lives: with the shared, every segment the
 *  process keeps ({@link decodedSegmentStats}). */
const pools = new Set<WeakRef<KeptSegments>>();

/**
 * Keeps the segments read through a backend to a budget of its own: the
 * weight they may hold between them, in bytes, apart from the segments of
 * every other backend. What the dataset routes' `keptSegmentsBytes` gives;
 * a host that calls the handlers itself calls it once, with the backend it
 * passes them. A backend given none keeps its segments with every other such
 * backend's, to {@link DECODED_SEGMENTS_MAX_WEIGHT} between them.
 *
 * @remarks
 * The weight is what the segments hold their rows in — each one's bytes as
 * stored, inflated, and four bytes a row; a Set's, or one whose rows hold a
 * function, its decoded weight — which is near all the memory they take: a
 * process that keeps them holds about that much more. The segment used last
 * always stays, whatever it weighs. A backend that has read before its first
 * budget takes the segments it kept with every other backend's to its own; a
 * read of one still in flight is not kept. Given again, the backend keeps to
 * the budget given last at once: a lower one lets the least recently used go
 * now. The segments stay for as long as the backend lives, or until the host
 * lets them go ({@link releaseDecodedSegments}).
 *
 * @param storage - The backend
 * @param budget - The weight its segments may hold between them, in bytes
 * @throws {RangeError} When the budget is not a positive whole number of bytes
 *
 * @example
 * ```ts
 * // A host with memory to spare: a wide view's segments, read again, are not walked again
 * keepDecodedSegments(storage, 2 * 1024 ** 3);
 * ```
 */
export function keepDecodedSegments(storage: StorageBackend, budget: number): void {
  if (!(Number.isSafeInteger(budget) && budget > 0)) {
    throw new RangeError(`the kept segments' budget must be a positive whole number of bytes, got ${budget}`);
  }
  let kept = own.get(storage);
  if (kept === undefined) {
    kept = new KeptSegments(budget);
    // What the backend kept with every other's moves to its own budget, in the
    // order it was used. A read in flight lands in neither.
    const prefix = `${backendIdOf(storage)}\u0000`;
    for (const [key, entry] of shared.entries) {
      if (!key.startsWith(prefix)) continue;
      shared.entries.delete(key);
      if (!entry.landed) continue;
      shared.weight -= entry.weight;
      kept.entries.set(key, entry);
      kept.weight += entry.weight;
    }
    own.set(storage, kept);
    pools.add(new WeakRef(kept));
  } else {
    kept.budget = budget;
  }
  kept.evict(kept.newest());
}

/** Hooks notified when a host releases a backend's kept segments (e.g., to
 *  also drop `DatasetSegments` manifest cache entries retaining that backend). */
const releaseHooks: Array<(storage: StorageBackend) => void> = [];

/**
 * Registers a callback invoked when {@link releaseDecodedSegments} is called
 * for a storage backend.
 *
 * @param hook - Callback receiving the released backend
 */
export function onReleaseDecodedSegments(hook: (storage: StorageBackend) => void): void {
  releaseHooks.push(hook);
}

/**
 * Lets go of every segment a backend keeps to a budget of its own, as a host
 * does once it is done with the backend: a server, when it stops. The backend
 * keeps its budget, and the segments it reads from then on. One given none
 * has nothing of its own: its segments are kept with every other such
 * backend's, which their reads let go of in turn.
 *
 * @remarks
 * A backend's own segments are kept for as long as the backend lives, and the
 * routes' opened datasets hold the backend they were read through, so a
 * backend a host leaves behind keeps them until they are let go of here.
 *
 * @param storage - The backend
 *
 * @example
 * ```ts
 * keepDecodedSegments(storage, 2 * 1024 ** 3);
 * // … serve its reads; then, done with it:
 * releaseDecodedSegments(storage);
 * ```
 */
export function releaseDecodedSegments(storage: StorageBackend): void {
  const kept = own.get(storage);
  if (kept !== undefined) {
    kept.entries.clear();
    kept.weight = 0;
  }
  for (const hook of releaseHooks) hook(storage);
}

/** What the cache has done, for {@link decodedSegmentStats}. */
let decodes = 0;
let hits = 0;
/** The steps every read has taken: each a row decoded, or a fence compared. */
let steps = 0;

/** A backend's number in a cache key — lazily, and without keeping it alive. */
const backendIds = new WeakMap<object, number>();
let nextBackendId = 0;

/**
 * A storage backend's number, as the dataset routes' caches name it in their
 * keys: every cache entry names the backend it was read through.
 *
 * @param storage - The backend
 * @returns Its number, the same for as long as the backend lives
 */
export function backendIdOf(storage: StorageBackend): number {
  let id = backendIds.get(storage);
  if (id === undefined) {
    id = nextBackendId++;
    backendIds.set(storage, id);
  }
  return id;
}

/** Canonical type key per EastTypeValue object, built once so distinct commits
 *  with identical collection types share decoded segments while mistyped
 *  manifests never bypass wire-type validation. */
const typeKeyCache = new WeakMap<EastTypeValue, string>();

function typeKeyOf(typeValue: EastTypeValue): string {
  let key = typeKeyCache.get(typeValue);
  if (key === undefined) {
    key = printType(fromEastTypeValue(typeValue));
    typeKeyCache.set(typeValue, key);
  }
  return key;
}

/**
 * Reads segment `i`'s fence synchronously, wrapping any decode error as a
 * {@link SegmentCorruptError} so routes answer 400 `dataset_not_canonical`
 * instead of 500.
 *
 * @param segments - The opened collection
 * @param i - Zero-based segment index
 * @returns The decoded fence key
 * @throws {SegmentCorruptError} When the fence bytes do not decode
 */
export function readFence(segments: DatasetSegments, i: number): unknown {
  steps++;
  try {
    return segments.fenceSync(i);
  } catch (err) {
    throw corrupt(err);
  }
}

/**
 * Finds the owning segment of `key` synchronously, wrapping any fence decode
 * error as a {@link SegmentCorruptError}.
 *
 * @param segments - The opened Set or Dict collection
 * @param key - The key to locate
 * @returns The zero-based segment index
 * @throws {SegmentCorruptError} When a probed fence does not decode
 */
export function segmentForKey(segments: DatasetSegments, key: unknown): number {
  try {
    return segments.segmentForSync(key);
  } catch (err) {
    throw corrupt(err);
  }
}

/** Each collection type's reader of one segment object's rows, built once. */
const readers = new WeakMap<EastTypeValue, (bytes: Uint8Array) => Beast2SegmentRows>();

function readerFor(typeValue: EastTypeValue): (bytes: Uint8Array) => Beast2SegmentRows {
  let reader = readers.get(typeValue);
  if (reader === undefined) {
    const open = openBeast2PagesFor(typeValue, { frozen: true });
    const rowsOf = beast2SegmentRowsFor(typeValue);
    // A segment object holds its one segment.
    reader = (bytes) => rowsOf(open(bytes), 0);
    readers.set(typeValue, reader);
  }
  return reader;
}

/** Reads segment `i` of a collection through its backend, and walks it. */
async function decode(segments: DatasetSegments, i: number): Promise<{ segment: DecodedSegment; weight: number }> {
  const read = readerFor(segments.typeValue);
  const bytes = await segments.segment(i);
  let rows: Beast2SegmentRows;
  try {
    rows = read(bytes);
  } catch (err) {
    throw corrupt(err);
  }
  decodes++;
  return { segment: new Rows(rows), weight: rows.weight };
}

/**
 * Segment `i` of a collection, its rows to read: from the segments the backend
 * keeps, or read and walked once and kept.
 *
 * @remarks
 * This is the one place a read asks its deadline (#1836): what is done with a
 * segment in hand costs no read, and goes on whatever the time. A caller past
 * its deadline starts no read: it is given the segment only where the backend
 * keeps it landed, which costs none. One another request is still reading is
 * left to that request: waiting on it would take the caller as far past its
 * deadline as that read runs.
 *
 * @param storage - The backend the collection is read through
 * @param repo - The repository it is in
 * @param segments - The opened collection
 * @param i - The segment's index
 * @param deadline - When no read may start, or be waited on, on `Date.now()`'s clock, if any
 * @returns The segment's rows, or `undefined` when the deadline has passed and
 *   the backend does not keep it landed
 * @throws {SegmentCorruptError} When the segment does not hold what its manifest
 *   says of it: another element count, a first key that is not its fence, or
 *   a last key at or past the next segment's fence
 */
function decodedSegment(
  storage: StorageBackend, repo: string, segments: DatasetSegments, i: number, deadline: number | undefined,
): Promise<DecodedSegment> | undefined {
  const kept = own.get(storage) ?? shared;
  const key = `${backendIdOf(storage)}\u0000${repo}\u0000${typeKeyOf(segments.typeValue)}\u0000${segments.manifest.entries[i]!.hash}`;
  let entry = kept.entries.get(key);
  if (entry?.landed !== true && pastDeadline(deadline)) return undefined;
  if (entry !== undefined) {
    hits++;
    kept.entries.delete(key);
    kept.entries.set(key, entry); // the most recently used goes last
  } else {
    // The decode settles after this turn, by which time the entry is set.
    let fresh: Kept | undefined;
    const decoded = decode(segments, i).then(({ segment, weight }) => {
      if (fresh !== undefined && kept.entries.get(key) === fresh) {
        fresh.weight = weight;
        fresh.landed = true;
        kept.weight += weight;
        kept.evict(key);
      }
      return segment;
    }, (err: unknown) => {
      // A read that failed is not kept: the next asks the store again.
      if (fresh !== undefined && kept.entries.get(key) === fresh) kept.entries.delete(key);
      throw err;
    });
    fresh = { decoded, weight: 0, landed: false };
    kept.entries.set(key, fresh);
    entry = fresh;
  }
  return checked(entry.decoded, segments, i);
}

/** A segment's rows once read, checked against the manifest of the collection it is read as a segment of. */
async function checked(decoded: Promise<DecodedSegment>, segments: DatasetSegments, i: number): Promise<DecodedSegment> {
  const segment = await decoded;
  checkSegmentOrder(segments, i, segment);
  return segment;
}

/**
 * Some segments of a collection, their rows to read: each read once
 * ({@link eachSegment}), and all of them held until the answer they are for is
 * made. A read of any number of them holds fewer by {@link eachSegment} itself.
 *
 * @param storage - The backend the collection is read through
 * @param repo - The repository it is in
 * @param segments - The opened collection
 * @param indices - The segments, in any order, repeats and all
 * @returns Each segment's rows, by its index
 * @throws {SegmentCorruptError} When a segment does not hold what its manifest
 *   says of it
 */
export async function decodedSegments(
  storage: StorageBackend, repo: string, segments: DatasetSegments, indices: Iterable<number>,
): Promise<Map<number, DecodedSegment>> {
  const refs = [...new Set(indices)].map((index) => ({ segments, index }));
  const out = new Map<number, DecodedSegment>();
  await eachSegment(storage, repo, refs, undefined, (segment, at) => { out.set(refs[at]!.index, segment!); });
  return out;
}

/** Reference to one segment of one opened collection, for a batched read across collections. */
export interface SegmentRef {
  readonly segments: DatasetSegments;
  readonly index: number;
}

/**
 * Reads segments of one or more collections through the kept segments,
 * {@link SEGMENT_READ_CONCURRENCY} at a time, and gives each to `take` as it
 * lands, one after another. A read that takes what it needs of each holds no
 * more of them than are read at once, however many it touches, beside those the
 * backend keeps.
 *
 * @remarks
 * The segments start in the order named, and land in any. Given a deadline
 * (#1836), no read starts once it has passed: a segment the backend already
 * keeps landed costs no read and is given whatever the time, and one left
 * unread is given as `undefined`. Every segment named before the first left
 * unread was started before it, and is given.
 *
 * A segment counts as in hand until what `take` returns settles, so one that
 * gives the event loop its turns ({@link Pace}) holds the next read off.
 *
 * @param storage - The backend the collections are read through
 * @param repo - The repository they are in
 * @param refs - The segments, no two the same, in priority order
 * @param deadline - When no read may start, on `Date.now()`'s clock, if any
 * @param take - Takes what the read needs of a segment, or hears that it was
 *   left unread, with its place in `refs`
 * @throws {SegmentCorruptError} When a segment does not hold what its manifest
 *   says of it
 * @throws What `take` throws: no segment starts after it
 *
 * @example
 * ```ts
 * // The first key of each segment, holding eight segments at most
 * const firsts: unknown[] = new Array(refs.length);
 * await eachSegment(storage, repo, refs, undefined, (segment, at) => { firsts[at] = segment!.key(0); });
 * ```
 */
export async function eachSegment(
  storage: StorageBackend,
  repo: string,
  refs: readonly SegmentRef[],
  deadline: number | undefined,
  take: (segment: DecodedSegment | undefined, at: number) => void | Promise<void>,
): Promise<void> {
  let before: Promise<unknown> = Promise.resolve();
  await eachAtMost([...refs.keys()], SEGMENT_READ_CONCURRENCY, async (at) => {
    const { segments, index } = refs[at]!;
    const segment = await decodedSegment(storage, repo, segments, index, deadline);
    // One is taken at a time: several that each worked between their own turns
    // would hold the event loop for all of theirs together.
    const taken = before.then(() => take(segment, at));
    before = taken.catch(() => { /* raised by the read it is of */ });
    await taken;
  });
}

/** What {@link SegmentsAhead} gives of a segment that was not read. */
const UNREAD: Promise<undefined> = Promise.resolve(undefined);

/**
 * Segments of one or more collections, read through the kept segments ahead of
 * a read that needs them in about the order named, as a merge does, each held
 * until it is let go: {@link SEGMENT_READ_CONCURRENCY} at a time, and none
 * named more than {@link SEGMENTS_READ_AHEAD} past the furthest waited on. So a
 * merge holds the segments it is at and those next ahead of it, however many it
 * goes over.
 *
 * @remarks
 * Given a deadline (#1836), segments are left unread as {@link eachSegment}
 * leaves them. No read starts once one has failed: the fault is raised when its
 * segment is waited on, or one that was never started for it.
 *
 * @example
 * ```ts
 * const ahead = new SegmentsAhead(storage, repo, refs, deadline);
 * try {
 *   for (const place of refs.keys()) {
 *     const segment = await ahead.segment(place);
 *     if (segment === undefined) break;     // the deadline left it unread
 *     firsts.push(segment.key(0));
 *     ahead.letGo(place);
 *   }
 * } finally {
 *   await ahead.close();
 * }
 * ```
 */
export class SegmentsAhead {
  /** The reads started, and those that are not to be, by their places. */
  private readonly reads: (Promise<DecodedSegment | undefined> | undefined)[] = [];
  /** The landing of each read in flight, which starts the next. */
  private readonly landings = new Set<Promise<void>>();
  /** The place to start next, and the furthest waited on. */
  private next = 0;
  private reached = 0;
  private failure: { readonly error: unknown } | undefined;

  /**
   * @param storage - The backend the collections are read through
   * @param repo - The repository they are in
   * @param refs - The segments, no two the same, in about the order they are needed
   * @param deadline - When no read may start, on `Date.now()`'s clock, if any
   */
  constructor(
    private readonly storage: StorageBackend,
    private readonly repo: string,
    private readonly refs: readonly SegmentRef[],
    private readonly deadline: number | undefined,
  ) {
    this.start();
  }

  /**
   * Waits on a segment.
   *
   * @param place - Its place in the segments named, not one let go
   * @returns Its rows, or `undefined` when the deadline left it unread
   * @throws {SegmentCorruptError} When it, or one before it, does not hold what
   *   its manifest says of it
   */
  async segment(place: number): Promise<DecodedSegment | undefined> {
    this.reached = Math.max(this.reached, place);
    this.start();
    for (;;) {
      const read = this.reads[place];
      if (read !== undefined) return read;
      if (this.failure !== undefined) throw this.failure.error;
      await Promise.race(this.landings);
    }
  }

  /**
   * Lets a segment go, one the read is past or never comes to: if it is not
   * read yet, it is not read.
   *
   * @param place - Its place in the segments named
   */
  letGo(place: number): void {
    this.reads[place] = UNREAD;
  }

  /**
   * Starts no more reads, as a read does once it is answered.
   *
   * @returns Once those in flight have settled, whatever came of them
   */
  async close(): Promise<void> {
    this.next = this.refs.length;
    await Promise.all(this.landings);
  }

  /** Starts the reads there is room for. */
  private start(): void {
    const last = Math.min(this.refs.length - 1, this.reached + SEGMENTS_READ_AHEAD);
    for (; this.next <= last && this.landings.size < SEGMENT_READ_CONCURRENCY && this.failure === undefined; this.next++) {
      if (this.reads[this.next] !== undefined) continue;
      const { segments, index } = this.refs[this.next]!;
      const read = decodedSegment(this.storage, this.repo, segments, index, this.deadline);
      this.reads[this.next] = read ?? UNREAD;
      if (read === undefined) continue;
      const landing = read.then(() => {}, (error: unknown) => { this.failure ??= { error }; }).then(() => {
        this.landings.delete(landing);
        this.start();
      });
      this.landings.add(landing);
    }
  }
}

/**
 * A read's pace: how it gives the event loop a turn every
 * {@link STEPS_PER_TURN} steps, so that a long batch over segments in hand,
 * which waits on no store, holds no other request up.
 *
 * @remarks
 * A step is a row decoded ({@link DecodedSegment}) or a fence compared
 * ({@link readFence}), and each counts itself: a read only asks, as it goes,
 * whether a turn is due.
 *
 * @example
 * ```ts
 * const pace = new Pace();
 * for (const row of rows) {
 *   out.push(segment.element(row));
 *   if (pace.due()) await pace.turn();
 * }
 * ```
 */
export class Pace {
  /** Where the count of steps stood at the read's last turn. */
  private since = steps;

  /**
   * Whether the event loop is due a turn.
   *
   * @returns Whether {@link STEPS_PER_TURN} steps were taken since its last
   */
  due(): boolean {
    return steps - this.since >= STEPS_PER_TURN;
  }

  /**
   * Gives the event loop a turn, by a message to itself, which waits on no
   * clock as a timer does: a timer's least wait is a millisecond in Node and
   * four in a browser, hundreds of times over in the longest batches.
   *
   * @returns Once what was waiting on the event loop has had its turn
   */
  async turn(): Promise<void> {
    await new Promise<void>((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.addEventListener('message', () => {
        port1.close();
        resolve();
      });
      port1.start();
      port2.postMessage(null);
    });
    this.since = steps;
  }
}

/**
 * Whether a batch read's deadline has passed (#1836).
 *
 * @param deadline - The deadline, on `Date.now()`'s clock; none when undefined
 * @returns Whether it is given and passed
 */
export function pastDeadline(deadline: number | undefined): boolean {
  return deadline !== undefined && Date.now() >= deadline;
}

/**
 * The deadline of the first of a batch read's two passes (#1836): half the time
 * the read has left. A joined read of runs, and a read of rows by runs, read an
 * index's entries and then the rows those name, so the entries are given half
 * the time and the rows the rest: given it all, the entries could take it all,
 * and the rows, which the answer is, would get none however often it is asked.
 *
 * @param deadline - The read's deadline, on `Date.now()`'s clock; none when undefined
 * @returns When its first pass stops starting reads: none when it has no
 *   deadline, and the deadline itself once that has passed
 */
export function firstPassDeadline(deadline: number | undefined): number | undefined {
  if (deadline === undefined) return undefined;
  const now = Date.now();
  return deadline <= now ? deadline : now + (deadline - now) / 2;
}

/**
 * A batch read whose deadline passed before it read what its answer needs
 * (#1836): a search's every bound, a membership read's every run, a
 * placement's whole window, or the first row of any other. A route answers it
 * 503 `timed_out`. What the read did walk is kept with the decoded segments,
 * so the same read asked again reads only the rest.
 */
export class DeadlinePassedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeadlinePassedError';
  }
}

/**
 * What a read reached before its deadline left a segment unread: its answers so
 * far, which a batch answers as a page's bounds cut it, if there is any.
 *
 * @param answers - The answers so far, in order
 * @param noun - What each answers: a row, a key
 * @returns The answers, when there is one
 * @throws {DeadlinePassedError} When there is none
 */
export function reached<T>(answers: T[], noun: string): T[] {
  if (answers.length > 0) return answers;
  throw new DeadlinePassedError(`the deadline passed before the segment of the first ${noun} asked was read`);
}

/**
 * A segment whose bytes do not decode as its collection's segment, or that
 * does not hold what the collection's manifest says of it: the wire must hold
 * the canonical value, split into disjoint ascending ranges, so such a segment
 * is corrupt, or was written before that contract. A route answers it as the
 * refusal of the read it was making: `dataset_not_canonical` for a window or a
 * search, `dataset_not_segmented` for one writer segment.
 */
export class SegmentCorruptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SegmentCorruptError';
  }
}

/**
 * Checks a segment against its manifest: its element count, and, for a Set or
 * a Dict, that its first key is its fence and its last key falls before the
 * next segment's fence — the checks a pager's window makes across the segments
 * it reads, made for each segment a route reads. A kept segment is checked
 * for each collection it is read as a segment of: it is kept by its content,
 * and what a manifest says of it is the manifest's.
 *
 * @param segments - The opened collection
 * @param i - The segment's index
 * @param segment - Its rows
 * @throws {SegmentCorruptError} When it does not hold what the manifest says
 */
function checkSegmentOrder(segments: DatasetSegments, i: number, segment: DecodedSegment): void {
  if (segment.count !== segments.counts[i]) {
    throw new SegmentCorruptError(`beast2 v5: segment ${i} holds ${segment.count} elements, and its manifest says ${segments.counts[i]}`);
  }
  const keyType = segmentKeyTypeOf(segments.typeValue);
  if (keyType === null || segment.count === 0) return;
  const cmp = comparators(keyType);
  const noun = segments.typeValue.type === 'Dict' ? 'key' : 'element';
  if (cmp(segment.key(0), readFence(segments, i)) !== 0) {
    throw new SegmentCorruptError(`beast2 v5: segment ${i}'s first ${noun} is not its fence — the wire must hold the canonical value (corrupt or pre-contract blob)`);
  }
  if (i + 1 < segments.segmentCount && cmp(segment.key(segment.count - 1), readFence(segments, i + 1)) >= 0) {
    throw new SegmentCorruptError(`beast2 v5: segments ${i} and ${i + 1} are not disjoint ascending ${noun} ranges — the wire must hold the canonical value (corrupt or pre-contract blob)`);
  }
}

/** Each key type's comparator, built once. */
const comparatorCache = new WeakMap<EastTypeValue, (a: unknown, b: unknown) => number>();

/**
 * A key type's East comparator, built once per type object.
 *
 * @param keyType - The key type
 * @returns Its comparator
 */
export function comparators(keyType: EastTypeValue): (a: unknown, b: unknown) => number {
  let cmp = comparatorCache.get(keyType);
  if (cmp === undefined) {
    cmp = compareFor(keyType as never) as (a: unknown, b: unknown) => number;
    comparatorCache.set(keyType, cmp);
  }
  return cmp;
}

/** Each type's BEAST2 encoder, built once per EastTypeValue object. */
const encoderCache = new WeakMap<EastTypeValue, (value: unknown) => Uint8Array>();

/**
 * A type's BEAST2 encoder, built once per type object.
 *
 * @param typeValue - The East type value
 * @returns Its BEAST2 encoder
 */
export function encoders(typeValue: EastTypeValue): (value: unknown) => Uint8Array {
  let encode = encoderCache.get(typeValue);
  if (encode === undefined) {
    encode = encodeBeast2For(typeValue as never) as (value: unknown) => Uint8Array;
    encoderCache.set(typeValue, encode);
  }
  return encode;
}

/** Each type's East literal parser, built once per EastTypeValue object. */
const parserCache = new WeakMap<EastTypeValue, (literal: string) => { success: true; value: unknown } | { success: false; error: string }>();

/**
 * A type's East literal parser, built once per type object.
 *
 * @param typeValue - The East type value
 * @returns Its East literal parser
 */
export function parsers(
  typeValue: EastTypeValue,
): (literal: string) => { success: true; value: unknown } | { success: false; error: string } {
  let parse = parserCache.get(typeValue);
  if (parse === undefined) {
    parse = parseFor(typeValue as never) as (literal: string) => { success: true; value: unknown } | { success: false; error: string };
    parserCache.set(typeValue, parse);
  }
  return parse;
}

/**
 * The segment holding row `row` of a collection: the first whose prefix sum
 * passes it.
 *
 * @param cumulative - The collection's prefix sums of its segments' counts
 * @param row - A row inside the collection
 * @returns The segment's index
 */
export function segmentOfRow(cumulative: readonly number[], row: number): number {
  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid]! <= row) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The rows of a collection before one of its segments.
 *
 * @param cumulative - The collection's prefix sums of its segments' counts
 * @param segment - The segment's index, or their count for every row
 * @returns The segment's first row
 */
export function rowsBefore(cumulative: readonly number[], segment: number): number {
  return segment === 0 ? 0 : cumulative[segment - 1]!;
}

/**
 * The first of some rows, in order, that a predicate holds at, where it is
 * false, then true, over them: a binary search, which asks of some ten rows of
 * a thousand.
 *
 * @param count - How many rows there are
 * @param pred - The monotone predicate, of a row from 0
 * @returns The first row it holds at, or `count` when it holds at none
 */
export function firstWhere(count: number, pred: (row: number) => boolean): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pred(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Where a key falls in a Dict's segment, and the pair the segment holds under
 * it: found by bisection of its keys, the one value decoded when the key is
 * there.
 *
 * @param segment - The segment that can hold the key
 * @param cmp - The key type's comparator
 * @param key - The key
 * @returns The row the key is at, or would take — the segment's count when it
 *   is past its last — and the `[key, value]` pair held under it, if any
 * @throws {SegmentCorruptError} When a row's bytes do not decode
 */
export function rowUnder(
  segment: DecodedSegment, cmp: (a: unknown, b: unknown) => number, key: unknown,
): { at: number; pair: readonly [unknown, unknown] | undefined } {
  const at = firstWhere(segment.count, (row) => cmp(segment.key(row), key) >= 0);
  const held = at < segment.count && cmp(segment.key(at), key) === 0;
  return { at, pair: held ? segment.element(at) as [unknown, unknown] : undefined };
}

/**
 * Says what the kept segments have done, and what they hold now: a backend's,
 * or every one the process keeps.
 *
 * @param storage - The backend whose kept segments to describe: those it keeps
 *   to a budget of its own, or, for one given none, those every such backend
 *   shares. Unnamed, every segment the process keeps, against every budget —
 *   the shared one and each a backend that lives was given
 * @returns The segments read and walked (`decodes`), the reads the kept
 *   segments served (`hits`) and the steps every read has taken (`steps`: each
 *   a row decoded, or a segment's fence compared), each through every backend;
 *   and the segments kept, their weight and their budget
 *
 * @example
 * ```ts
 * const { segments, weight, budget } = decodedSegmentStats(storage);
 * console.log(`${segments} segments kept, ${weight} of ${budget} bytes`);
 * ```
 */
export function decodedSegmentStats(
  storage?: StorageBackend,
): { decodes: number; hits: number; steps: number; segments: number; weight: number; budget: number } {
  if (storage !== undefined) {
    const kept = own.get(storage) ?? shared;
    return { decodes, hits, steps, segments: kept.entries.size, weight: kept.weight, budget: kept.budget };
  }
  let segments = shared.entries.size;
  let weight = shared.weight;
  let budget = shared.budget;
  for (const pool of pools) {
    const kept = pool.deref();
    if (kept === undefined) {
      pools.delete(pool);
      continue;
    }
    segments += kept.entries.size;
    weight += kept.weight;
    budget += kept.budget;
  }
  return { decodes, hits, steps, segments, weight, budget };
}
