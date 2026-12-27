/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What every paged read of a dataset shares: the datasets opened for it, the
 * refusals it answers with, and the rows it reads — a span of a collection's
 * rows, the rows of a Dict by key — through the kept decoded segments
 * (`segments.ts`), each segment read once.
 *
 * @packageDocumentation
 */

import { SortedMap, SortedSet, isVariant, none, segmentKeyTypeOf, some, toEastTypeValue, type EastTypeValue, type option } from '@elaraai/east';
import { treePathToRefPath, type TreePath } from '@elaraai/e3-types';
import {
  DatasetSegments, recordIndexNames, resolveRecordIndex, workspaceGetDatasetStatus, type ResolvedRecordIndex, type StorageBackend,
} from '@elaraai/e3-core/portable';
import { locateAll, type KeyBound, type KeySearchTarget, type Located } from './key-search.js';
import {
  backendIdOf, comparators, DeadlinePassedError, eachSegment, onReleaseDecodedSegments, Pace, reached, readFence, rowsBefore, rowUnder,
  SegmentCorruptError, segmentForKey, segmentOfRow,
} from './segments.js';
import { openIndexForRead, VirtualCompositeIndex, type IndexReader, type RowPart, type RowSpan } from './virtual-index.js';

export { VirtualCompositeIndex, type IndexReader, type RowSpan } from './virtual-index.js';

/** Elements returned per page when the request names no limit. */
export const PAGE_DEFAULT_LIMIT = 1_000;

/** Hard cap on elements per page — and on the queries, keys or runs one batch
 *  read takes, and the entries it answers. */
export const PAGE_MAX_LIMIT = 10_000;

/** Default cap on a page's share of the source blob, in bytes. The
 *  effective limit shrinks so `limit × avgElementBytes` stays under the
 *  budget ({@link pageRows}), bounding page payloads even for very wide rows. Deployments with
 *  tighter response limits (e.g. Lambda proxy's 6 MB, base64-inflated) pass
 *  a smaller budget through the route options. */
export const PAGE_BYTE_BUDGET_DEFAULT = 4 * 1024 * 1024;

/**
 * How many rows an answer may hold: at most those asked, at most
 * {@link PAGE_MAX_LIMIT}, and no more than the byte budget takes by the rows'
 * average stored size — a joined row's being its entry's and its record row's
 * together — but always one. The one rule every paged read is held to, a plain
 * record's and a composite's alike.
 *
 * @param collections - The opened collections a row of the answer is read
 *   from: the dataset or index paged, and the primary a joined read fills its
 *   rows from
 * @param byteBudget - The budget, {@link PAGE_BYTE_BUDGET_DEFAULT} when the host gives none
 * @param asked - How many rows the request asks for; as many as a page takes when it names none
 * @returns The most rows the answer holds
 *
 * @example
 * ```ts
 * // A joined index page: each row's share of the budget is its entry's bytes and its record row's
 * const limit = pageRows([index, primary], limits.byteBudget, requestedLimit);
 * ```
 */
export function pageRows(
  collections: readonly { readonly bytes: number; readonly elementCount: number }[], byteBudget = PAGE_BYTE_BUDGET_DEFAULT, asked = PAGE_MAX_LIMIT,
): number {
  const perRow = collections.reduce((sum, { bytes, elementCount }) => sum + (elementCount > 0 ? bytes / elementCount : 0), 0);
  return Math.max(1, Math.min(asked, PAGE_MAX_LIMIT, Math.floor(byteBudget / Math.max(1, perRow))));
}

/** Opened datasets cached per repository and content hash. Page requests are
 *  hash-pinned immutable, so entries never invalidate — the LRU only bounds
 *  memory. An entry holds the segment geometry (counts, prefix sums, and the
 *  fences its manifest carries), which is O(segments), so the cache is bounded
 *  by RETAINED BYTES rather than entry count: 64 entries of a 500k-segment
 *  dataset would otherwise pin hundreds of MB. */
interface CachedSegments {
  segments: DatasetSegments;
  /** Approximate retained bytes (the geometry arrays, and a manifest's fences). */
  bytes: number;
}

const SEGMENTS_CACHE_MAX_ENTRIES = 64;
/** Cap on the cache's total retained bytes. The newest entry always stays
 *  (serving the request needs it regardless), so one giant index can still
 *  be held — but never alongside others. */
const SEGMENTS_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const segmentsCache = new Map<string, CachedSegments>();
const segmentsInFlight = new Map<string, Promise<DatasetSegments>>();
const releaseGenerations = new WeakMap<StorageBackend, number>();
let segmentsCacheBytes = 0;

/** Purges all manifest cache entries belonging to `storage` when the host
 *  releases that backend (`releaseDecodedSegments`). */
function purgeCachedSegments(storage: StorageBackend): void {
  releaseGenerations.set(storage, (releaseGenerations.get(storage) ?? 0) + 1);
  const prefix = `${backendIdOf(storage)}\u0000`;
  for (const [key, entry] of segmentsCache) {
    if (!key.startsWith(prefix)) continue;
    segmentsCacheBytes -= entry.bytes;
    segmentsCache.delete(key);
  }
}

onReleaseDecodedSegments(purgeCachedSegments);

/** Evicts oldest entries until the count and byte budgets hold, always
 *  keeping at least the newest entry. */
function evictSegments(): void {
  while (
    segmentsCache.size > 1 &&
    (segmentsCache.size > SEGMENTS_CACHE_MAX_ENTRIES || segmentsCacheBytes > SEGMENTS_CACHE_MAX_BYTES)
  ) {
    const oldest = segmentsCache.keys().next().value!;
    segmentsCacheBytes -= segmentsCache.get(oldest)!.bytes;
    segmentsCache.delete(oldest);
  }
}

/** Opens (or reuses) a stored collection, LRU-cached per backend, repository
 *  and content hash, deduplicated while in flight, and bounded by retained
 *  bytes.
 *
 *  All three key parts are load-bearing. An opened dataset holds the backend
 *  it reads segment objects through, and a manifest names objects that exist
 *  in the repository it was read from and nowhere else — so two backends, or
 *  two repositories, that happen to hold the same bytes under the same name
 *  must not share an entry. `size` is the object's, when the caller knows it;
 *  the opener reads it on a miss otherwise. */
export async function cachedSegments(
  storage: StorageBackend,
  repoPath: string,
  hash: string,
  size?: number,
): Promise<DatasetSegments> {
  const key = `${backendIdOf(storage)}\u0000${repoPath}\u0000${hash}`;
  const cached = segmentsCache.get(key);
  if (cached) {
    segmentsCache.delete(key);
    segmentsCache.set(key, cached); // refresh recency
    return cached.segments;
  }
  const inflight = segmentsInFlight.get(key);
  if (inflight !== undefined) return inflight;

  const gen = releaseGenerations.get(storage) ?? 0;
  const opening = (async (): Promise<DatasetSegments> => {
    const segments = await DatasetSegments.open(storage, repoPath, hash, size);
    if ((releaseGenerations.get(storage) ?? 0) === gen) {
      // counts + prefix sums at 8 bytes each, plus the manifest's stored fences.
      let bytes = 16 * segments.segmentCount;
      for (const entry of segments.manifest.entries) bytes += entry.fence.byteLength + 80;
      const prev = segmentsCache.get(key);
      if (prev !== undefined) {
        segmentsCacheBytes -= prev.bytes;
        segmentsCache.delete(key);
      }
      segmentsCache.set(key, { segments, bytes });
      segmentsCacheBytes += bytes;
      evictSegments();
    }
    return segments;
  })();

  segmentsInFlight.set(key, opening);
  try {
    return await opening;
  } finally {
    if (segmentsInFlight.get(key) === opening) segmentsInFlight.delete(key);
  }
}

/**
 * Current entry count and accounted bytes in the opened-manifest cache, for
 * observability and tests.
 *
 * @returns Cache entry count and total accounted bytes
 */
export function cachedSegmentsStats(): { entries: number; bytes: number } {
  return { entries: segmentsCache.size, bytes: segmentsCacheBytes };
}

/**
 * Who may keep a hash-pinned answer, which never changes: `private`, the
 * caller's own cache alone (a browser's), or `public`, any cache between it
 * and the server as well (a CDN's). `private` unless a host says otherwise,
 * since an answer holds the rows of a workspace its caller was let read; a
 * host whose data any caller may read opts in to `public`.
 */
export type PinnedCache = 'private' | 'public';

/** The `Cache-Control` of a hash-pinned answer: kept for a year, never
 *  revalidated, by the caches {@link PinnedCache} lets keep it. */
export function pinnedCacheControl(cache: PinnedCache | undefined): string {
  return `${cache ?? 'private'}, max-age=31536000, immutable`;
}

/** The opener's refusal of a collection stored as one blob, which an older
 *  e3 wrote: answered as `dataset_not_indexed`, in the refusal's own words. */
export const BLOB_REFUSAL = /^the collection [0-9a-f]{64} is stored as one blob:/;

/** A refusal, answered as JSON: its type, its message and its status. */
export function pageError(type: string, message: string, status: 400 | 404 | 409 | 413 | 503 = 400, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: { type, message } }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

/**
 * Opens a resolved record index for reading: a single `DatasetSegments` for
 * plain indexes, composite summary indexes, and composite entry indexes with
 * at most one non-empty source; or a {@link VirtualCompositeIndex} when two or
 * more composite sources hold entries.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param resolved - Resolved index descriptor
 * @returns Opened single or virtual index reader
 */
export async function openIndexReader(
  storage: StorageBackend, repoPath: string, resolved: ResolvedRecordIndex,
): Promise<IndexReader> {
  return openIndexForRead(resolved, (hash) => cachedSegments(storage, repoPath, hash));
}

/**
 * Locates every monotone search bound across a single manifest or a virtual
 * composite index.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param target - Opened single or virtual collection
 * @param preds - Monotone predicates over canonical key order
 * @param deadline - Optional deadline on `Date.now()`'s clock
 * @returns Combined location for each predicate
 */
export async function locateAllIn(
  storage: StorageBackend, repo: string, target: IndexReader, preds: readonly KeyBound[], deadline?: number,
): Promise<Located[]> {
  return locateAll(storage, repo, target instanceof VirtualCompositeIndex ? target.sources : [target], preds, deadline);
}

/**
 * A stored collection opened for a read, or the refusal of one stored as one
 * blob, which an older e3 wrote: `dataset_not_indexed`, in the opener's own
 * words. Any other failure is a real one, and raised as it is.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param hash - The collection's hash, or a record state naming its primary
 * @param size - The object's size, when the caller knows it
 * @returns The opened collection, or the refusal
 */
export async function openForRead(storage: StorageBackend, repoPath: string, hash: string, size?: number): Promise<DatasetSegments | Response> {
  try {
    return await cachedSegments(storage, repoPath, hash, size);
  } catch (err) {
    // Only the opener's refusal of a blob-stored collection means "not
    // indexed". Anything else (storage I/O, a missing or corrupt object) is
    // a real failure and must surface as one.
    const message = err instanceof Error ? err.message : String(err);
    if (!BLOB_REFUSAL.test(message)) throw err;
    return pageError('dataset_not_indexed', message);
  }
}

/** A dataset a paged read reads: its status, and the collection type it holds. */
export interface ReadDataset {
  /** The content hash it holds now. */
  hash: string;
  /** Its stored size, when the status knows it. */
  size: number | undefined;
  /** Its type. */
  typeValue: EastTypeValue;
}

/**
 * The dataset a paged read names, or the refusal its status calls for: no
 * path, a dataset with no value yet, or a pin to content it no longer holds,
 * refused with 409 naming the content it holds now.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param workspace - Workspace name
 * @param treePath - The dataset's path
 * @param hash - The content hash the read is pinned to, if any
 * @param what - How the refusal of an empty path names the read
 * @returns The dataset, or the refusal
 */
export async function readDataset(
  storage: StorageBackend, repoPath: string, workspace: string, treePath: TreePath, hash: string | undefined, what: string,
): Promise<ReadDataset | Response> {
  if (treePath.length === 0) {
    return pageError('bad_request', `Path required for ${what}`);
  }
  const status = await workspaceGetDatasetStatus(storage, repoPath, workspace, treePath);
  if (status.refType === 'unassigned') {
    return pageError('dataset_unassigned', 'Dataset is unassigned (pending task output)', 404);
  }
  if (status.refType === 'null' || !status.hash) {
    return pageError('dataset_null', 'Dataset is null', 404);
  }
  // A hash-pinned read must never answer with different bytes — refuse stale
  // pins (the client refetches status for the current hash) so a hash-keyed
  // URL is a pure function of the response and caches stay sound.
  if (hash !== undefined && hash !== status.hash) {
    return pageError('dataset_hash_mismatch',
      `Dataset content is ${status.hash}, not ${hash} — refetch status and retry`,
      409, { 'X-Content-SHA256': status.hash });
  }
  const typeValue: EastTypeValue = isVariant(status.datasetType)
    ? status.datasetType
    : toEastTypeValue(status.datasetType as never);
  return { hash: status.hash, size: status.size ?? undefined, typeValue };
}

/**
 * The elements of a collection's rows in some spans, in order — an Array's
 * items, a Set's elements, a Dict's `[key, value]` pairs — every segment the
 * spans touch read once, several at a time, through the kept segments, and
 * the spans' rows alone decoded from them.
 *
 * @remarks
 * Given a deadline (#1836), no segment read starts past it, and the elements
 * are those of the spans' first rows the segments read reach, up to the first
 * row of a segment left unread: a batch answers them as a page's bounds cut
 * it, and is asked again for the rest.
 *
 * @param storage - The backend the collection is read through
 * @param repo - The repository it is in
 * @param segments - The opened collection
 * @param spans - The rows: ascending, disjoint, each span inside the collection
 * @param deadline - When no segment read may start, on `Date.now()`'s clock, if any
 * @returns The elements, span after span: all of them, or under a deadline the
 *   first so many, at least one
 * @throws {SegmentCorruptError} When a segment does not hold what its manifest
 *   says of it
 * @throws {DeadlinePassedError} When the deadline passed before the segment of
 *   the spans' first row was read
 */
export async function elementsOf(
  storage: StorageBackend, repo: string, segments: IndexReader, spans: readonly RowSpan[], deadline?: number,
): Promise<unknown[]> {
  return rowsIn(storage, repo, segments, spans, (segment, row) => segment.element(row), deadline);
}

/**
 * The keys (Set elements or Dict keys) of a collection's rows in some spans,
 * in order — reading each touched segment once and decoding only keys (never
 * Dict values or covering projections).
 *
 * @param storage - The backend the collection is read through
 * @param repo - The repository it is in
 * @param segments - The opened Set or Dict collection
 * @param spans - The rows: ascending, disjoint, each span inside the collection
 * @param deadline - When no segment read may start, on `Date.now()`'s clock, if any
 * @returns The keys, span after span: all of them, or under a deadline the
 *   first so many, at least one
 * @throws {SegmentCorruptError} When a segment does not hold what its manifest
 *   says of it
 * @throws {DeadlinePassedError} When the deadline passed before the segment of
 *   the spans' first row was read
 */
export async function keysOf(
  storage: StorageBackend, repo: string, segments: IndexReader, spans: readonly RowSpan[], deadline?: number,
): Promise<unknown[]> {
  return rowsIn(storage, repo, segments, spans, (segment, row) => segment.key(row), deadline);
}

/** Some spans' rows, each a part of its row: a composite index's from its
 *  merge, any other collection's where its manifest's counts place them. */
async function rowsIn(
  storage: StorageBackend, repo: string, segments: IndexReader, spans: readonly RowSpan[], part: RowPart, deadline: number | undefined,
): Promise<unknown[]> {
  if (segments instanceof VirtualCompositeIndex) return segments.rowsIn(storage, repo, spans, part, deadline);
  const { cumulative } = segments;
  // What is taken of each segment, and where in the answer it goes: known from
  // the manifest's counts, so a segment is let go once its rows are taken. The
  // spans ascend, so each segment's runs lie together.
  const touched: { segments: DatasetSegments; index: number; runs: { from: number; to: number; at: number }[] }[] = [];
  let size = 0;
  for (const { from, to } of spans) {
    for (let row = from; row < to;) {
      const index = segmentOfRow(cumulative, row);
      const base = rowsBefore(cumulative, index);
      const end = Math.min(to, cumulative[index]!);
      const run = { from: row - base, to: end - base, at: size };
      const last = touched[touched.length - 1];
      if (last?.index === index) last.runs.push(run);
      else touched.push({ segments, index, runs: [run] });
      size += end - row;
      row = end;
    }
  }
  const pace = new Pace();
  const out: unknown[] = new Array(size);
  // How far the answer reaches: up to the first segment left unread
  let reach = size;
  await eachSegment(storage, repo, touched, deadline, async (segment, at) => {
    const { runs } = touched[at]!;
    if (segment === undefined) {
      reach = Math.min(reach, runs[0]!.at);
      return;
    }
    if (runs[0]!.at >= reach) return;
    for (const run of runs) {
      for (let i = run.from; i < run.to; i++) out[run.at + i - run.from] = part(segment, i);
      if (pace.due()) await pace.turn();
    }
  });
  if (reach === size) return out;
  out.length = reach;
  return reached(out, 'row');
}

/**
 * A collection's elements as a value of the collection's own type: the items
 * as an array, the elements as a `SortedSet` or the pairs as a `SortedMap`,
 * under the key type's comparator.
 *
 * @param typeValue - The collection's type: an Array, a Set or a Dict
 * @param elements - Its elements, in canonical order
 * @returns The value
 */
export function collectionOf(typeValue: EastTypeValue, elements: readonly unknown[]): unknown {
  const keyType = segmentKeyTypeOf(typeValue);
  if (keyType === null) return [...elements];
  const cmp = comparators(keyType);
  if (typeValue.type === 'Set') return new SortedSet<unknown>(elements, cmp);
  return new SortedMap<unknown, unknown>(elements as [unknown, unknown][], cmp);
}

/**
 * What a Dict holds under some keys, each made into an answer — read from the
 * segment its fence places the key in, every such segment read once, several at
 * a time, through the kept segments, searched by bisection for its keys, and
 * let go.
 *
 * @remarks
 * Given a deadline (#1836), no segment read starts past it, and the answers are
 * those of the first keys the segments read reach, up to the first key whose
 * segment was left unread.
 *
 * @typeParam T - What each key is answered with
 * @param storage - The backend the Dict is read through
 * @param repo - The repository it is in
 * @param segments - The opened Dict
 * @param keys - The keys, in any order
 * @param deadline - When no segment read may start, on `Date.now()`'s clock, if any
 * @param answer - Makes a key's answer, of the key, the row it is at or would
 *   take in the Dict's order, and the `[key, value]` pair held under it, if any
 * @returns Each key's answer, in the keys' order: every key's, or under a
 *   deadline the first so many, at least one
 * @throws {SegmentCorruptError} When a segment does not hold what its manifest
 *   says of it
 * @throws {DeadlinePassedError} When the deadline passed before the first key's
 *   segment was read
 *
 * @example
 * ```ts
 * // The position of each key, whether or not the Dict holds it
 * const positions = await underKeys(storage, repo, segments, keys, undefined, (_key, row) => row);
 * ```
 */
export async function underKeys<T>(
  storage: StorageBackend, repo: string, segments: DatasetSegments, keys: readonly unknown[], deadline: number | undefined,
  answer: (key: unknown, row: number, pair: readonly [unknown, unknown] | undefined) => T,
): Promise<T[]> {
  const cmp = comparators(segmentKeyTypeOf(segments.typeValue)!);
  const out: T[] = new Array(keys.length);
  // The keys each segment can hold, by their places, in the order first named
  const owned = new Map<number, number[]>();
  const empty = segments.segmentCount === 0;
  const firstFence = empty ? undefined : readFence(segments, 0);
  for (const [i, key] of keys.entries()) {
    if (empty || cmp(key, firstFence) < 0) {
      out[i] = answer(key, 0, undefined);
      continue;
    }
    const owner = segmentForKey(segments, key);
    const places = owned.get(owner);
    if (places === undefined) owned.set(owner, [i]);
    else places.push(i);
  }
  const needed = [...owned].map(([index, places]) => ({ segments, index, places }));
  const pace = new Pace();
  // How far the answers reach: up to the first key whose segment was left unread
  let reach = keys.length;
  await eachSegment(storage, repo, needed, deadline, async (segment, at) => {
    const { index, places } = needed[at]!;
    if (segment === undefined) {
      reach = Math.min(reach, places[0]!);
      return;
    }
    const base = rowsBefore(segments.cumulative, index);
    for (const i of places) {
      if (i >= reach) return;
      // A key past the segment's last sits where the next segment begins.
      const { at: row, pair } = rowUnder(segment, cmp, keys[i]);
      out[i] = answer(keys[i], base + row, pair);
      if (pace.due()) await pace.turn();
    }
  });
  if (reach === keys.length) return out;
  out.length = reach;
  return reached(out, 'key');
}

/**
 * The rows a Dict holds under some keys ({@link underKeys}).
 *
 * @param storage - The backend the Dict is read through
 * @param repo - The repository it is in
 * @param segments - The opened Dict
 * @param keys - The keys, in any order
 * @param deadline - When no segment read may start, on `Date.now()`'s clock, if any
 * @returns Each key's row, or none, in the keys' order: every key's, or under a
 *   deadline the first so many, at least one
 * @throws {SegmentCorruptError} When a segment does not hold what its manifest
 *   says of it
 * @throws {DeadlinePassedError} When the deadline passed before the first key's
 *   segment was read
 */
export async function rowsByKey(
  storage: StorageBackend, repo: string, segments: DatasetSegments, keys: readonly unknown[], deadline?: number,
): Promise<option<unknown>[]> {
  return underKeys(storage, repo, segments, keys, deadline, (_key, _row, pair): option<unknown> => (pair === undefined ? none : some(pair[1])));
}

/**
 * A corrupt segment, answered as the refusal of the read that met it: a window
 * or a search over a collection that is not canonical (`dataset_not_canonical`),
 * or one writer segment that does not decode alone (`dataset_not_segmented`).
 * A batch read whose deadline passed before it read what its answer needs
 * (#1836) is answered 503 `timed_out`, which a client asks again. Any other
 * failure — a store's — is raised as it is.
 *
 * @param err - What a read threw
 * @param type - The refusal's type
 * @returns The refusal
 * @throws The failure, when it is neither a segment's nor a deadline's
 */
export function corruptRefusal(err: unknown, type: 'dataset_not_canonical' | 'dataset_not_segmented'): Response {
  if (err instanceof SegmentCorruptError) return pageError(type, err.message);
  if (err instanceof DeadlinePassedError) {
    return pageError('timed_out',
      `${err.message}: ask again — what it read is kept where this server keeps decoded segments, so the read goes on from there`, 503);
  }
  throw err;
}

/**
 * One of a record's indexes, resolved at its state for a read, or the refusal
 * of a name the state does not hold, naming the indexes it does — or of a
 * joined read of a summary (#1039), whose entries stand for many rows and name
 * none.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param workspace - Workspace name
 * @param treePath - The record's path
 * @param stateHash - The record's state
 * @param name - The index
 * @param join - Whether the read fills each entry's row from the record
 * @returns The resolved index, or the 404 refusal, or the 400 refusal of a joined summary
 */
export async function indexOf(
  storage: StorageBackend, repoPath: string, workspace: string, treePath: TreePath, stateHash: string, name: string,
  join = false,
): Promise<ResolvedRecordIndex | Response> {
  const refPath = treePathToRefPath(treePath);
  const resolved = await resolveRecordIndex(storage, repoPath, workspace, refPath, stateHash, name);
  if (resolved !== null && join && resolved.summary) {
    return pageError('bad_request',
      `index '${name}' of '${refPath}' is a summary: each entry stands for every row of its key and names none to join — read it without join`);
  }
  if (resolved !== null) return resolved;
  const declared = await recordIndexNames(storage, repoPath, stateHash);
  return pageError('index_not_found',
    `Dataset '${refPath}' has no index '${name}'`
    + (declared.length > 0 ? ` — it has ${declared.join(', ')}` : ' — it declares none'), 404);
}

/** The collection a key search searches: the dataset's own, or an index's. */
export interface SearchTarget extends KeySearchTarget {
  /** The collection's object: the dataset's content, or a single index's manifest. */
  hash: string;
  /** Its stored size, when the dataset's status knows it. */
  size: number | undefined;
  /** Resolved record index when searching an index (covers both single and composite indexes). */
  resolvedIndex?: ResolvedRecordIndex;
}

/**
 * The collection a key search of a dataset searches, or the refusal of one it
 * cannot: an index the state does not hold, or a collection with no key order.
 *
 * @remarks
 * An index selector searches the index's own collection, whose rows the answer
 * is in — the same row space an index page serves — and its forms address the
 * index key, which the collection sorts by first.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param workspace - Workspace name
 * @param treePath - The dataset's path
 * @param dataset - The dataset, as its status reads
 * @param index - The index searched, if any
 * @returns The collection, or the refusal
 */
export async function searchTarget(
  storage: StorageBackend, repoPath: string, workspace: string, treePath: TreePath, dataset: ReadDataset, index: string | undefined,
): Promise<SearchTarget | Response> {
  let typeValue = dataset.typeValue;
  let hash = dataset.hash;
  let size = dataset.size;
  let resolvedIndex: ResolvedRecordIndex | undefined;
  if (index !== undefined) {
    const resolved = await indexOf(storage, repoPath, workspace, treePath, dataset.hash, index);
    if (resolved instanceof Response) return resolved;
    typeValue = resolved.collectionType;
    hash = resolved.kind === 'single' ? resolved.manifest : '';
    size = undefined;
    resolvedIndex = resolved;
  }
  const kind = typeValue.type;
  if (kind !== 'Set' && kind !== 'Dict') {
    return pageError('dataset_not_searchable', `Key search addresses Set or Dict datasets; this dataset holds ${kind}`);
  }
  const keyType: EastTypeValue = kind === 'Dict'
    ? (typeValue.value as { key: EastTypeValue; value: EastTypeValue }).key
    : typeValue.value as EastTypeValue;
  return {
    keyType,
    indexed: index !== undefined,
    keysNoun: index !== undefined ? `the keys of index '${index}'` : "this dataset's keys",
    hash,
    size,
    ...(resolvedIndex !== undefined && { resolvedIndex }),
  };
}

/**
 * Opens the collection a key search searches, or refuses one stored as one
 * blob, which an older e3 wrote.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param target - The collection
 * @returns The opened collection, or the refusal
 */
export async function openTarget(storage: StorageBackend, repoPath: string, target: SearchTarget): Promise<IndexReader | Response> {
  if (target.resolvedIndex !== undefined) {
    try {
      return await openIndexReader(storage, repoPath, target.resolvedIndex);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (BLOB_REFUSAL.test(message)) return pageError('dataset_not_indexed', message);
      return corruptRefusal(err, 'dataset_not_canonical');
    }
  }
  return openForRead(storage, repoPath, target.hash, target.size);
}
