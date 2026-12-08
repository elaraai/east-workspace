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
import { locateAll as locateAllSingle, type KeyBound, type KeySearchTarget, type Located } from './key-search.js';
import {
  backendIdOf, comparators, DeadlinePassedError, decodedSegments, onReleaseDecodedSegments, readFence, rowUnder, SegmentCorruptError, segmentForKey,
} from './segments.js';
import {
  openIndexForRead, VirtualCompositeIndex, type IndexReader, type VirtualReadOptions,
} from './virtual-index.js';

export { VirtualCompositeIndex, type IndexReader, type VirtualReadOptions } from './virtual-index.js';

/** Elements returned per page when the request names no limit. */
export const PAGE_DEFAULT_LIMIT = 1_000;

/** Hard cap on elements per page — and on the queries, keys or runs one batch
 *  read takes, and the entries it answers. */
export const PAGE_MAX_LIMIT = 10_000;

/** Default cap on a page's share of the source blob, in bytes. The
 *  effective limit shrinks so `limit × avgElementBytes` stays under the
 *  budget, bounding page payloads even for very wide rows. Deployments with
 *  tighter response limits (e.g. Lambda proxy's 6 MB, base64-inflated) pass
 *  a smaller budget through the route options. */
export const PAGE_BYTE_BUDGET_DEFAULT = 4 * 1024 * 1024;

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
  if (target instanceof VirtualCompositeIndex) {
    return target.locateAll(storage, repo, preds, deadline);
  }
  return locateAllSingle(storage, repo, target, preds, deadline);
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

/** A span of a collection's rows, `[from, to)`. */
export interface RowSpan {
  from: number;
  to: number;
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
 * @param spans - The rows, each span inside the collection
 * @param deadline - When no segment read may start, on `Date.now()`'s clock, if any
 * @returns The elements, span after span: all of them, or under a deadline the
 *   first so many, at least one
 * @throws {SegmentCorruptError} When a segment does not hold what its manifest
 *   says of it
 * @throws {DeadlinePassedError} When the deadline passed before the segment of
 *   the spans' first row was read
 */
export async function elementsOf(
  storage: StorageBackend, repo: string, segments: IndexReader, spans: readonly RowSpan[], options?: number | VirtualReadOptions,
): Promise<unknown[]> {
  if (segments instanceof VirtualCompositeIndex) {
    const opts: VirtualReadOptions = typeof options === 'number'
      ? { deadline: options, partialOnDeadline: true }
      : { partialOnDeadline: true, ...options };
    return segments.elementsOf(storage, repo, spans, opts);
  }
  const deadline = typeof options === 'number' ? options : options?.deadline;
  const { cumulative } = segments;
  const touched: number[] = [];
  for (const { from, to } of spans) {
    if (to <= from) continue;
    for (let s = segmentOfRow(cumulative, from), last = segmentOfRow(cumulative, to - 1); s <= last; s++) touched.push(s);
  }
  const decoded = await decodedSegments(storage, repo, segments, touched, deadline);
  const out: unknown[] = [];
  for (const { from, to } of spans) {
    let row = from;
    while (row < to) {
      const s = segmentOfRow(cumulative, row);
      const base = s === 0 ? 0 : cumulative[s - 1]!;
      const end = Math.min(to, cumulative[s]!);
      const segment = decoded.get(s);
      if (segment === undefined) return reached(out, 'row');
      for (let i = row - base; i < end - base; i++) out.push(segment.element(i));
      row = end;
    }
  }
  return out;
}

/**
 * The keys (Set elements or Dict keys) of a collection's rows in some spans,
 * in order — reading each touched segment once and decoding only keys (never
 * Dict values or covering projections).
 *
 * @param storage - The backend the collection is read through
 * @param repo - The repository it is in
 * @param segments - The opened Set or Dict collection
 * @param spans - The rows, each span inside the collection
 * @param deadline - When no segment read may start, on `Date.now()`'s clock, if any
 * @returns The keys, span after span: all of them, or under a deadline the
 *   first so many, at least one
 * @throws {SegmentCorruptError} When a segment does not hold what its manifest
 *   says of it
 * @throws {DeadlinePassedError} When the deadline passed before the segment of
 *   the spans' first row was read
 */
export async function keysOf(
  storage: StorageBackend, repo: string, segments: IndexReader, spans: readonly RowSpan[],
  options?: number | Pick<VirtualReadOptions, 'deadline' | 'partialOnDeadline'>,
): Promise<unknown[]> {
  if (segments instanceof VirtualCompositeIndex) {
    const opts: VirtualReadOptions = typeof options === 'number'
      ? { deadline: options, partialOnDeadline: true }
      : { partialOnDeadline: true, ...options };
    return segments.keysOf(storage, repo, spans, opts);
  }
  const deadline = typeof options === 'number' ? options : options?.deadline;
  const { cumulative } = segments;
  const touched: number[] = [];
  for (const { from, to } of spans) {
    if (to <= from) continue;
    for (let s = segmentOfRow(cumulative, from), last = segmentOfRow(cumulative, to - 1); s <= last; s++) touched.push(s);
  }
  if (touched.length === 0) return [];
  const decoded = await decodedSegments(storage, repo, segments, touched, deadline);
  const out: unknown[] = [];
  for (const { from, to } of spans) {
    let row = from;
    while (row < to) {
      const s = segmentOfRow(cumulative, row);
      const base = s === 0 ? 0 : cumulative[s - 1]!;
      const end = Math.min(to, cumulative[s]!);
      const segment = decoded.get(s);
      if (segment === undefined) return reached(out, 'row');
      for (let i = row - base; i < end - base; i++) out.push(segment.key(i));
      row = end;
    }
  }
  return out;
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
 * The rows a Dict holds under some keys — each read from the segment its fence
 * places the key in, every such segment read once, several at a time, through
 * the kept segments, and searched by bisection.
 *
 * @remarks
 * Given a deadline (#1836), no segment read starts past it, and the rows are
 * those of the first keys the segments read reach, up to the first key whose
 * segment was left unread.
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
  if (keys.length === 0 || segments.segmentCount === 0) return keys.map(() => none);
  const cmp = comparators(segmentKeyTypeOf(segments.typeValue)!);
  const firstFence = readFence(segments, 0);
  const owners: number[] = new Array(keys.length);
  const needed: number[] = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    if (cmp(key, firstFence) < 0) {
      owners[i] = -1;
    } else {
      const owner = segmentForKey(segments, key);
      owners[i] = owner;
      needed.push(owner);
    }
  }
  const decoded = needed.length === 0 ? new Map() : await decodedSegments(storage, repo, segments, needed, deadline);
  const rows: option<unknown>[] = [];
  for (const [i, key] of keys.entries()) {
    const owner = owners[i]!;
    if (owner < 0) {
      rows.push(none);
      continue;
    }
    const segment = decoded.get(owner);
    if (segment === undefined) return reached(rows, 'key');
    const { pair } = rowUnder(segment, cmp, key);
    rows.push(pair === undefined ? none : some(pair[1]));
  }
  return rows;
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
