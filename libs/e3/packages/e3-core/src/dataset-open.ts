/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The opener door: how every reader reaches a stored collection dataset.
 *
 * A collection is stored as a {@link CollectionManifestType} naming standalone
 * segment objects. The paged window, the key search, the partition planner and
 * the whole download reach it through {@link DatasetSegments}: the segment
 * count, the per-segment element counts and fences, and segment `i` (or a run
 * of segments) as a standalone v5 blob any existing reader opens.
 *
 * A manifest answers all of that from one small object read: the fences are
 * stored decoded-ready, so a key bisect probes no frames at all, and a page
 * reads exactly the segment objects its window touches. A collection stored as
 * one blob is what an older e3 wrote, and is refused. Writing a collection is
 * the store's door's (`store-collection.ts`).
 *
 * A record's state names its rows and each of its indexes, and reading the
 * record reads its rows. An input that is an index of a record reads the
 * index's collection instead, which {@link inputObject} finds in the state:
 * the one place a task's or a call's index input becomes the object a runner
 * is handed.
 *
 * @packageDocumentation
 */

import {
  Beast2LimitError,
  decodeBeast2For,
  compareFor,
  decodeBeast2FenceFor,
  none,
  openBeast2PagesFor,
  readBeast2Extents,
  readBeast2LogicalBytes,
  readBeast2Type,
  segmentKeyTypeOf,
  some,
  spliceBeast2Segments,
  spliceBeast2Tail,
  type EastTypeValue,
} from '@elaraai/east';
import { beast2SegmentRowsFor } from '@elaraai/east/internal';
import {
  COLLECTION_MANIFEST_KIND,
  COMPOSITE_RECORD_STATE_KIND,
  CompositeRecordStateType,
  RECORD_STATE_KIND,
  RecordStateType,
  decodeCollectionManifest,
  isCollectionManifestType,
  isCompositeRecordStateType,
  isRecordStateType,
  manifestByteSize,
  type CollectionManifest,
  type CompositeRecordState,
  type RecordState,
} from '@elaraai/e3-types';
import { readInOrder } from './concurrency.js';
import { hashMemo, storageMemoKey } from './memo.js';
import type { StorageBackend } from './storage/interfaces.js';

/** The head read the manifest probe starts with — a manifest's own type
 *  section is a few hundred bytes, and every other object's fits far inside
 *  this too. */
const HEAD_PROBE_BYTES = 64 * 1024;

/**
 * A stored collection, addressed by segment.
 *
 * @remarks
 * Holds the manifest, never the data: the segments a caller does not ask for
 * are never read.
 */
export class DatasetSegments {
  /** The collection object this opened — the dataset's own hash, unless that
   *  named a record state, in which case its primary. */
  readonly hash: string;
  /** The dataset's root collection type. */
  readonly typeValue: EastTypeValue;
  /** Element (pair) count of each segment, in segment order. */
  readonly counts: readonly number[];
  /** Prefix sums of {@link counts} — the global row each segment ends before. */
  readonly cumulative: readonly number[];
  /** Total elements (pairs) across every segment. */
  readonly elementCount: number;
  /** Stored bytes of the value: every segment object plus the manifest that
   *  names them. The header object the manifest names is not counted — every
   *  segment carries those bytes already, and counting it would cost a stat
   *  per open. */
  readonly bytes: number;
  /** The manifest the dataset is stored as. */
  readonly manifest: CollectionManifest;

  private readonly keyType: EastTypeValue | null;
  private readonly fences = new Map<number, unknown>();
  private fenceDecoder: ((bytes: Uint8Array) => unknown) | undefined;
  private keyComparator: ((a: unknown, b: unknown) => number) | undefined;

  private constructor(
    private readonly storage: StorageBackend,
    private readonly repo: string,
    hash: string,
    manifest: CollectionManifest,
    bytes: number,
  ) {
    const counts = manifest.entries.map((e) => Number(e.count));
    this.hash = hash;
    this.typeValue = manifest.type;
    this.keyType = segmentKeyTypeOf(manifest.type);
    this.counts = counts;
    this.bytes = bytes;
    this.manifest = manifest;
    const cumulative: number[] = new Array(counts.length);
    let running = 0;
    for (let i = 0; i < counts.length; i++) {
      running += counts[i]!;
      cumulative[i] = running;
    }
    this.cumulative = cumulative;
    this.elementCount = running;
  }

  /**
   * Opens a stored collection for segment-addressed reads.
   *
   * @param storage - Storage backend
   * @param repo - Repository identifier
   * @param hash - The dataset object's content hash: a manifest, or a record
   *   state naming one
   * @param size - The object's byte size, when the caller already has it
   * @returns The opened dataset
   * @throws {Error} When the object is not a manifest: a collection stored as
   *   one blob, which an older e3 wrote.
   */
  static async open(storage: StorageBackend, repo: string, hash: string, size?: number): Promise<DatasetSegments> {
    const opened = await openDatasetObject(storage, repo, hash, size);
    if (opened.manifest === null) {
      throw new Error(`the collection ${opened.hash} is stored as one blob: ` +
        'an older e3 wrote this repository — re-create it: deploy again and import its data again');
    }
    // What the dataset costs in the store: every segment object plus the
    // manifest naming them. A page reports this as the value's total, and a
    // status call reports the same number — the manifest object alone would
    // say a 10 MiB dataset is 12 KiB. A manifest the head read held whole is
    // its size already, so no store call asks it (#1573).
    const manifestBytes = (opened.hash === hash ? size : undefined) ?? opened.size;
    return DatasetSegments.of(storage, repo, { hash: opened.hash, manifest: opened.manifest, ...(manifestBytes !== undefined && { size: manifestBytes }) });
  }

  /**
   * The segment-addressed reads of a collection already opened
   * ({@link openDatasetObject}): its manifest is the one that open decoded,
   * and is not read again.
   *
   * @param storage - Storage backend
   * @param repo - Repository identifier
   * @param opened - The collection object's hash and manifest, and its byte
   *   size when the open learned it
   * @returns The opened dataset
   * @example
   * const opened = await openDatasetObject(storage, repo, hash);
   * if (opened.manifest !== null) await DatasetSegments.of(storage, repo, { ...opened, manifest: opened.manifest });
   */
  static async of(storage: StorageBackend, repo: string, opened: { hash: string; manifest: CollectionManifest; size?: number }): Promise<DatasetSegments> {
    const manifestBytes = opened.size ?? (await storage.objects.stat(repo, opened.hash)).size;
    return new DatasetSegments(storage, repo, opened.hash, opened.manifest, manifestByteSize(opened.manifest) + manifestBytes);
  }

  /** Number of segments. */
  get segmentCount(): number {
    return this.counts.length;
  }

  /** The canonical header bytes every segment is written under. */
  async head(): Promise<Uint8Array> {
    return this.storage.objects.read(this.repo, this.manifest.header);
  }

  /**
   * Segment `i`'s first key (Dict) or element (Set), decoded synchronously from
   * the manifest's stored fence bytes and memoized so each probed fence decodes
   * at most once using a cached decoder.
   *
   * @param i - zero-based segment index
   * @returns the decoded fence, or `undefined` for an Array root
   * @throws {Error} When `i` is out of range or the fence bytes do not decode
   */
  fenceSync(i: number): unknown {
    if (!Number.isInteger(i) || i < 0 || i >= this.counts.length) {
      throw new Error(`beast2 v5: segment ${i} out of range (${this.counts.length} segments)`);
    }
    if (!this.fences.has(i)) {
      if (this.keyType === null) {
        this.fences.set(i, undefined);
      } else {
        this.fenceDecoder ??= decodeBeast2FenceFor(this.keyType);
        this.fences.set(i, this.fenceDecoder(this.manifest.entries[i]!.fence));
      }
    }
    return this.fences.get(i);
  }

  /**
   * Segment `i`'s first key (Dict) or element (Set).
   *
   * @remarks
   * Read from the manifest, which stores every fence, and memoized so a bisect
   * decodes each fence it probes once.
   *
   * @param i - zero-based segment index
   * @returns the decoded fence, or `undefined` for an Array root
   */
  fence(i: number): Promise<unknown> {
    try {
      return Promise.resolve(this.fenceSync(i));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * Segment `i`'s last key (Dict) or element (Set).
   *
   * @remarks
   * The one bound a manifest does not store: a segment's keys end before the
   * next segment's fence, and the last segment has no next. Costs a read of the
   * segment, whose rows are gone over for their keys with no Dict value built,
   * so a segment of any length answers it.
   *
   * @param i - zero-based segment index
   * @returns the decoded key
   * @throws {Error} When the root is an Array, which has no key order, or `i`
   *   is out of range.
   */
  async lastKey(i: number): Promise<unknown> {
    if (segmentKeyTypeOf(this.typeValue) === null) {
      throw new Error('beast2 v5: a last key addresses Set and Dict roots; this holds Array');
    }
    const pages = openBeast2PagesFor(this.typeValue)(await this.segment(i));
    return beast2SegmentRowsFor(this.typeValue)(pages, 0).key(this.counts[i]! - 1);
  }

  /**
   * Segment `i`'s stored size in bytes: its object's, as the manifest names it.
   *
   * @param i - zero-based segment index
   * @returns the size
   * @throws {Error} When `i` is out of range.
   */
  segmentBytes(i: number): number {
    if (i < 0 || i >= this.counts.length) {
      throw new Error(`beast2 v5: segment ${i} out of range (${this.counts.length} segments)`);
    }
    return Number(this.manifest.entries[i]!.bytes);
  }

  /**
   * Synchronous counterpart to {@link segmentFor}: returns the greatest segment
   * whose fence is at most `key` (or 0 when `key` precedes them all or the
   * collection is empty), compiling the comparator once and decoding only the
   * O(log S) fences probed during bisection.
   *
   * @param key - the Dict key or Set element to seek to
   * @returns the zero-based segment index
   * @throws {Error} When the root is an Array, which has no key order, or a
   *   probed fence does not decode
   */
  segmentForSync(key: unknown): number {
    if (this.keyType === null) {
      throw new Error('beast2 v5: a keyed seek addresses Set and Dict roots; this holds Array');
    }
    const n = this.counts.length;
    if (n === 0) return 0;
    this.keyComparator ??= compareFor(this.keyType as never) as (a: unknown, b: unknown) => number;
    const cmp = this.keyComparator;
    if (cmp(key, this.fenceSync(0)) < 0) return 0;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cmp(this.fenceSync(mid), key) <= 0) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /**
   * The segment a canonical-order scan from `key` starts in: the greatest
   * segment whose fence is at most `key`, or 0 when `key` precedes them all.
   *
   * @remarks
   * Segments are disjoint ascending ranges, so this is the only segment that
   * can hold `key` and the first that can hold anything at or above it. Over a
   * manifest the bisect reads nothing at all — every fence came with it — which
   * is what makes a keyed read of a million-entry record one segment read.
   *
   * @param key - the Dict key or Set element to seek to
   * @returns the zero-based segment index
   * @throws {Error} When the root is an Array, which has no key order.
   */
  segmentFor(key: unknown): Promise<number> {
    try {
      return Promise.resolve(this.segmentForSync(key));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * Segment `i` as a standalone v5 blob.
   *
   * @param i - zero-based segment index
   * @returns the segment's bytes
   * @throws {Error} When `i` is out of range.
   */
  async segment(i: number): Promise<Uint8Array> {
    if (i < 0 || i >= this.counts.length) {
      throw new Error(`beast2 v5: segment ${i} out of range (${this.counts.length} segments)`);
    }
    return this.span(i, i + 1);
  }

  /**
   * Segments `[from, to)` as one standalone v5 blob — the window a page or a
   * partition slice decodes.
   *
   * @param from - zero-based index of the first segment
   * @param to - zero-based index after the last segment
   * @returns a standalone v5 blob holding exactly those segments
   * @throws {Error} When the segment range is invalid.
   */
  async span(from: number, to: number): Promise<Uint8Array> {
    const n = this.counts.length;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > n) {
      throw new Error(`beast2 v5: segment range [${from}, ${to}) invalid (${n} segments)`);
    }
    // Segment objects are standalone blobs sharing one header, so a run of
    // them splices by concatenating their frame bytes under that header —
    // no value is decoded, and one segment is returned as it is stored.
    const { storage, repo, manifest } = this;
    if (to - from === 1) return storage.objects.read(repo, manifest.entries[from]!.hash);
    const head = await this.head();
    const parts: Uint8Array[] = [];
    const segments: { offset: number; count: number }[] = [];
    let pos = head.length;
    for (let i = from; i < to; i++) {
      const bytes = await storage.objects.read(repo, manifest.entries[i]!.hash);
      const extents = readBeast2Extents(bytes);
      for (let s = 0; s < extents.offsets.length; s++) {
        segments.push({ offset: extents.offsets[s]! - extents.prefixEnd + pos, count: extents.counts[s]! });
      }
      const frames = bytes.subarray(extents.prefixEnd, extents.segmentsEnd);
      parts.push(frames);
      pos += frames.length;
    }
    const tail = spliceBeast2Tail(segments, pos);
    const out = new Uint8Array(pos + tail.length);
    out.set(head, 0);
    let at = head.length;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    out.set(tail, at);
    return out;
  }

  /**
   * The whole value as one blob, streamed chunk by chunk
   * ({@link spliceBeast2Segments}, as a client downloading the segments
   * splices them).
   *
   * @remarks
   * What a download, an export, or a runner without a manifest-aware opener
   * gets. Peak memory is the segments read, never the value: by default one,
   * read only when the consumer asks for it, so a response streamed to a
   * client holds one segment at a time.
   *
   * @param options - `readAhead`, how many segments may be read at once ahead
   *   of the consumer: a remote store answers each read after a round trip,
   *   which a splice written to a file need not wait on one at a time
   * @returns the spliced blob's bytes, in order
   */
  async *splice(options: { readAhead?: number } = {}): AsyncIterable<Uint8Array> {
    const { storage, repo, manifest } = this;
    yield* spliceBeast2Segments(await this.head(), readInOrder(manifest.entries.length, options.readAhead ?? 1,
      (i) => storage.objects.read(repo, manifest.entries[i]!.hash)));
  }
}

/**
 * The manifest an object holds, or `null` when it is not one.
 *
 * @remarks
 * Costs one head read: an object's root type is in its type section, and a
 * manifest is recognized by that type's exact field set. Nothing else is read
 * for an object that turns out to be a plain value.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - the object's content hash
 * @param size - the object's byte size, when the caller already has it
 * @returns the decoded manifest, or `null`
 */
export async function readManifest(
  storage: StorageBackend,
  repo: string,
  hash: string,
  size?: number,
): Promise<CollectionManifest | null> {
  return (await openDatasetObject(storage, repo, hash, size)).manifest;
}

/** Either stored record state envelope: `$record` (plain indexed record) or
 *  `$composite_record` (composite record, always stored even with 0 indexes). */
export type AnyRecordState =
  | (RecordState & { readonly kind: typeof RECORD_STATE_KIND })
  | (CompositeRecordState & { readonly kind: typeof COMPOSITE_RECORD_STATE_KIND });

/** Maximum wire & inflated logical byte size for a record state envelope (`$record` / `$composite_record`). */
const MAX_RECORD_STATE_BYTES = 1_048_576;

/** Strict BEAST2 decode limits for record state envelopes (matching
 *  `decodeBoundedCommit`, with `maxTotalEntries` wide enough for up to
 *  `MAX_COMPOSITE_SOURCES` sources across declared indexes). */
const RECORD_STATE_DECODE_LIMITS = {
  maxTypeSectionBytes: 4096,
  maxEntries: 256,
  maxTotalEntries: 4096,
  backReferences: true,
} as const;

const decodeRecordState = decodeBeast2For(RecordStateType, { limits: RECORD_STATE_DECODE_LIMITS });
const decodeCompositeRecordState = decodeBeast2For(CompositeRecordStateType, { limits: RECORD_STATE_DECODE_LIMITS });

/** Bounded LRU memo of decoded immutable record state objects (or `null` for
 *  non-state hashes) keyed by `(backend, repo, hash)`, avoiding duplicate
 *  storage reads when resolving record indexes or listing available names. */
const RECORD_STATES_KEPT = 1024;
const recordStateCache = hashMemo<AnyRecordState | null>(RECORD_STATES_KEPT);

/** Defensive deep clone of mutable fields on a cached record state. */
function cloneRecordState(state: AnyRecordState): AnyRecordState {
  if (state.kind === COMPOSITE_RECORD_STATE_KIND) {
    return {
      ...state,
      sources: new Map(state.sources),
      indexes: new Map(
        [...state.indexes].map(([name, entry]) => [
          name,
          {
            index: entry.index,
            sources: new Map(entry.sources),
            merged: entry.merged.type === 'some' ? some(entry.merged.value) : none,
          },
        ]),
      ),
    };
  }
  return {
    ...state,
    indexes: new Map([...state.indexes].map(([name, entry]) => [name, { ...entry }])),
  };
}

/** What one head read of an object found. */
interface ObjectHead {
  /** The bytes read: the object's first {@link HEAD_PROBE_BYTES}, or all of it. */
  readonly head: Uint8Array;
  /** Whether the head is the whole object, so nothing is read twice. */
  readonly whole: boolean;
  /** The object's root type, from its type section; `null` when that section
   *  is wider than the probe, which no manifest's or state's is: both carry one
   *  small struct type. */
  readonly type: EastTypeValue | null;
  /** The object's byte size, when it is known without asking the store: given,
   *  or read whole by the probe. */
  readonly size?: number;
}

/** Reads an object's head: its type section, and the whole of a small object. */
async function readHead(storage: StorageBackend, repo: string, hash: string, size?: number): Promise<ObjectHead> {
  const length = size === undefined ? HEAD_PROBE_BYTES : Math.min(size, HEAD_PROBE_BYTES);
  const head = await storage.objects.readRange(repo, hash, 0, length);
  // The head is the whole object when the object ended inside the probe
  const whole = head.length < HEAD_PROBE_BYTES || (size !== undefined && head.length >= size);
  const known = size ?? (whole ? head.length : undefined);
  let type: EastTypeValue | null;
  try {
    type = readBeast2Type(head, { maxTypeSectionBytes: HEAD_PROBE_BYTES });
  } catch {
    type = null;
  }
  return { head, whole, type, ...(known !== undefined && { size: known }) };
}

/** Reads a bounded state envelope object, returning `null` if it exceeds wire or logical byte caps. */
async function readBoundedStateBytes(
  storage: StorageBackend,
  repo: string,
  hash: string,
  probed: ObjectHead,
): Promise<Uint8Array | null> {
  if (probed.size !== undefined && probed.size > MAX_RECORD_STATE_BYTES) return null;
  const bytes = probed.whole
    ? probed.head
    : await storage.objects.readRange(repo, hash, 0, MAX_RECORD_STATE_BYTES + 1);
  if (bytes.byteLength > MAX_RECORD_STATE_BYTES) return null;
  try {
    const logical = readBeast2LogicalBytes(bytes, { maxTypeSectionBytes: RECORD_STATE_DECODE_LIMITS.maxTypeSectionBytes });
    if (logical > MAX_RECORD_STATE_BYTES) return null;
  } catch {
    return null;
  }
  return bytes;
}

/** The record state an object is (`$record` or `$composite_record`), from its
 *  head, or `null` when it is none. */
async function stateOf(storage: StorageBackend, repo: string, hash: string, probed: ObjectHead): Promise<AnyRecordState | null> {
  if (probed.type === null) return null;
  if (isRecordStateType(probed.type)) {
    const bytes = await readBoundedStateBytes(storage, repo, hash, probed);
    if (bytes === null) return null;
    try {
      const state = decodeRecordState(bytes);
      // A struct of this shape carrying another tag is a user value, not a state.
      return state.kind === RECORD_STATE_KIND
        ? (state as RecordState & { readonly kind: typeof RECORD_STATE_KIND })
        : null;
    } catch (err) {
      if (err instanceof Beast2LimitError) return null;
      throw err;
    }
  }
  if (isCompositeRecordStateType(probed.type)) {
    const bytes = await readBoundedStateBytes(storage, repo, hash, probed);
    if (bytes === null) return null;
    try {
      const state = decodeCompositeRecordState(bytes);
      return state.kind === COMPOSITE_RECORD_STATE_KIND
        ? (state as CompositeRecordState & { readonly kind: typeof COMPOSITE_RECORD_STATE_KIND })
        : null;
    } catch (err) {
      if (err instanceof Beast2LimitError) return null;
      throw err;
    }
  }
  return null;
}

/**
 * The record state an object is (`$record` or `$composite_record`), or `null`
 * when it is none.
 *
 * @remarks
 * A plain record that declares an index stores a `$record` state naming its
 * rows' manifest and each index's; one that declares none stores its rows'
 * manifest as its state, which is no record state here. A composite record
 * always stores a `$composite_record` state naming its spliced primary, each
 * source's primary manifest, and each index's per-source manifests (plus
 * `merged` for summary indexes). One head read tells them apart, and reads a
 * state — a small object — whole. All mutable `Map` fields are defensively
 * cloned before returning so callers cannot mutate cached entries.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - A dataset object's hash: a record ref's `value.hash`
 * @returns The state, or `null` for an object that is no record state
 *
 * @example
 * ```ts
 * const state = await readRecordStateObject(storage, repo, ref.value.hash);
 * const rows = state === null ? ref.value.hash : state.primary;
 * ```
 */
export async function readRecordStateObject(storage: StorageBackend, repo: string, hash: string): Promise<AnyRecordState | null> {
  const key = storageMemoKey(storage, repo, hash);
  const cached = recordStateCache.get(key);
  if (cached !== undefined) {
    return cached === null ? null : cloneRecordState(cached);
  }
  const state = await stateOf(storage, repo, hash, await readHead(storage, repo, hash));
  recordStateCache.set(key, state);
  return state === null ? null : cloneRecordState(state);
}

/**
 * The collection object a dataset hash names, and its manifest when it has one.
 *
 * @remarks
 * One head read answers both questions an opener has, and the second is the
 * one every reader would otherwise have to ask itself: a record that declares a
 * secondary index stores a `$record` state (and a composite record always
 * stores a `$composite_record` state) naming the primary's manifest and each
 * index's, and **reading the record means reading the primary**. Resolving
 * that here is what keeps `e3 get`, a page, a key search, a task input and a
 * download on one path — an indexed or composite record reads exactly like an
 * unindexed one, which is the whole claim indexes and sources are additive on.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - the dataset object's content hash
 * @param size - the object's byte size, when the caller already has it
 * @returns the collection object's hash and its manifest, or `null` for a
 *   dataset that is not stored as one; and its byte size, when it is known
 *   without asking the store — given, or read whole by the probe
 */
export async function openDatasetObject(
  storage: StorageBackend,
  repo: string,
  hash: string,
  size?: number,
): Promise<{ hash: string; manifest: CollectionManifest | null; size?: number }> {
  const probed = await readHead(storage, repo, hash, size);
  const known = probed.size === undefined ? {} : { size: probed.size };
  // A record state (`$record` or `$composite_record`) is read as its primary rows.
  const state = await stateOf(storage, repo, hash, probed);
  if (state !== null && state.primary !== hash) return openDatasetObject(storage, repo, state.primary);
  // Every object but a manifest is a leaf here
  if (probed.type === null || !isCollectionManifestType(probed.type)) return { hash, manifest: null, ...known };
  const manifest = decodeCollectionManifest(probed.whole ? probed.head : await storage.objects.read(repo, hash));
  return { hash, manifest: manifest.kind === COLLECTION_MANIFEST_KIND ? manifest : null, ...known };
}

/** How many record states' index tables {@link recordIndexManifests} keeps. */
const INDEX_TABLES_KEPT = 1024;

/** The manifest of each index a record's state names, by repository and the
 *  state's hash; `null` for an object that is no record state. A status is
 *  computed over a workspace's records every second or so. */
const indexTables = hashMemo<ReadonlyMap<string, string> | null>(INDEX_TABLES_KEPT);

/**
 * The manifest of each single-manifest index a record's state names, by the
 * index's name.
 *
 * @remarks
 * For a plain `$record` state, maps every declared index to its manifest hash.
 * For a `$composite_record` state, maps every summary index (which stores a
 * materialized `merged` manifest) to its `merged` hash; per-source entry
 * indexes are resolved through {@link inputObject} with a `source` name.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - A dataset object's hash: a record ref's `value.hash`
 * @returns Each single-manifest index's manifest hash by its name; `null` for
 *   an object that is no record state
 */
export async function recordIndexManifests(storage: StorageBackend, repo: string, hash: string): Promise<ReadonlyMap<string, string> | null> {
  const key = storageMemoKey(storage, repo, hash);
  const known = indexTables.get(key);
  if (known !== undefined) return known;
  const state = await readRecordStateObject(storage, repo, hash);
  let manifests: Map<string, string> | null = null;
  if (state !== null) {
    manifests = new Map();
    if (state.kind === COMPOSITE_RECORD_STATE_KIND) {
      for (const [name, entry] of state.indexes) {
        if (entry.merged.type === 'some') manifests.set(name, entry.merged.value);
      }
    } else {
      for (const [name, { manifest }] of state.indexes) {
        manifests.set(name, manifest);
      }
    }
  }
  indexTables.set(key, manifests);
  return manifests;
}

/**
 * The object an input reads, given the hash its dataset holds: that hash, or,
 * for an index and/or composite source of a record, the manifest the record's
 * state names for it.
 *
 * @remarks
 * A runner is handed an index (or one source's slice of a composite record or
 * composite entry index) as it is handed a record's rows: a collection's
 * manifest. This is where the manifest is found, behind the storage interface
 * every backend implements, so no runner tells an index or source slice from
 * any other collection: a task's execution is keyed by the objects it reads,
 * and a call's inputs are staged by them.
 *
 * - `(index: null, source: null)` -> `hash` (the dataset itself; `openDatasetObject` unwraps `$record` / `$composite_record` to `primary`)
 * - `(index: null, source: s)` -> `composite.sources.get(s)`
 * - `(index: idx, source: null)` -> `plain.indexes.get(idx).manifest` or `composite.indexes.get(idx).merged`
 * - `(index: idx, source: s)` -> `composite.indexes.get(idx).sources.get(s)`
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The hash the input's dataset holds: for a record, its state's
 * @param index - The index of the record the input reads, by name; `null` for
 *   the dataset itself
 * @param source - The composite source name the input reads; `null` for the
 *   whole dataset or a single-manifest index
 * @returns The object's hash; `null` when the dataset's state names no such
 *   index or source
 */
export async function inputObject(
  storage: StorageBackend,
  repo: string,
  hash: string,
  index: string | null,
  source: string | null = null,
): Promise<string | null> {
  if (index === null && source === null) return hash;
  if (source === null) {
    return (await recordIndexManifests(storage, repo, hash))?.get(index!) ?? null;
  }
  const state = await readRecordStateObject(storage, repo, hash);
  if (state === null || state.kind !== COMPOSITE_RECORD_STATE_KIND) return null;
  if (index === null) return state.sources.get(source) ?? null;
  return state.indexes.get(index)?.sources.get(source) ?? null;
}

/**
 * Why a record's state holds no index an input reads, as a refusal says it.
 *
 * @param path - The record's keypath, as a status names it: `.records.jobs`
 * @param index - The index's name
 * @returns The words
 */
export function indexNotHeld(path: string, index: string): string {
  return `the record ${path} holds no index '${index}' at the state it stands at: ` +
    `deploy the package that declares the index again, which builds it`;
}

/**
 * Why a record's state holds no index or composite source an input reads, as a
 * refusal says it.
 *
 * @param path - The record's keypath, as a status names it: `.records.jobs`
 * @param index - The index's name, or `null` for a source primary read
 * @param source - The composite source name, or `null` for a whole-index read
 * @returns The words
 */
export function sourceInputNotHeld(path: string, index: string | null, source: string | null): string {
  if (index !== null && source === null) return indexNotHeld(path, index);
  if (index !== null && source !== null) {
    return `the record ${path} holds no index '${index}' for source '${source}' at the state it stands at: ` +
      `deploy the package that declares the index again, which builds it`;
  }
  return `the record ${path} holds no source '${source}' at the state it stands at: ` +
    `deploy the package that declares the source again`;
}

/**
 * What a task reads of one of its inputs, given the hash its dataset holds:
 * the object it is handed ({@link inputObject}), or why it waits — its
 * record's state holds no such index or composite source — in the words its
 * status gives.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param path - The input's keypath, as a status names it: `.records.jobs`
 * @param hash - The hash the input's dataset holds: for a record, its state's
 * @param index - The index of the record the input reads, by name; `null` for
 *   the dataset itself
 * @param source - The composite source name the input reads; `null` when none
 * @returns The object the task is handed, or why it waits for the input
 *
 * @example
 * ```ts
 * const read = await taskInputRead(storage, repo, '.records.jobs', state, 'jobs_by_press');
 * if ('waiting' in read) console.log(read.waiting); // Input '.records.jobs': the record .records.jobs holds no index …
 * ```
 */
export async function taskInputRead(
  storage: StorageBackend,
  repo: string,
  path: string,
  hash: string,
  index: string | null,
  source: string | null = null,
): Promise<{ readonly object: string } | { readonly waiting: string }> {
  const object = await inputObject(storage, repo, hash, index, source);
  return object === null ? { waiting: `Input '${path}': ${sourceInputNotHeld(path, index, source)}` } : { object };
}

/** How much of an object that is the value itself is read at once. */
const CHUNK_BYTES = 8 * 1024 * 1024;

/**
 * The whole value of a stored dataset as its bytes come, which joined are one
 * beast2 blob of its type: a collection a segment at a time, in the order its
 * manifest names them, and any other value as the object it is, a range at a
 * time, so no value is held whole however large it is.
 *
 * @remarks
 * What a task's output becomes for a caller who asked for it as a file (`e3
 * run -o`): the value itself, which every runner and decoder reads, where a
 * collection's manifest names segments the file would not have beside it.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The dataset object's content hash: the manifest, for a
 *   collection
 * @param readAhead - How many of a collection's segments are read ahead of
 *   the one being taken
 * @returns The value's beast2 bytes, in order
 * @throws {ObjectNotFoundError} When an object the value is made of is
 *   missing, as its bytes are reached
 * @example
 * for await (const chunk of readDatasetChunks(storage, repo, result.outputHash)) file.write(chunk);
 */
export async function* readDatasetChunks(storage: StorageBackend, repo: string, hash: string, readAhead = 4): AsyncGenerator<Uint8Array, void, void> {
  const opened = await openDatasetObject(storage, repo, hash);
  const { manifest } = opened;
  if (manifest !== null) {
    yield* (await DatasetSegments.of(storage, repo, { ...opened, manifest })).splice({ readAhead });
    return;
  }
  const size = opened.size ?? (await storage.objects.stat(repo, opened.hash)).size;
  for (let at = 0; at < size; at += CHUNK_BYTES) {
    yield await storage.objects.readRange(repo, opened.hash, at, Math.min(CHUNK_BYTES, size - at));
  }
}

/**
 * The whole value of a stored dataset as one blob.
 *
 * @remarks
 * The materialisation a download or a runner without a manifest-aware opener
 * needs. A dataset that is not a manifest is returned as it is stored, with no
 * copy.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - the dataset object's content hash
 * @returns the value's beast2 bytes
 */
export async function readDatasetWhole(storage: StorageBackend, repo: string, hash: string): Promise<Uint8Array> {
  const opened = await openDatasetObject(storage, repo, hash);
  const { manifest } = opened;
  if (manifest === null) return storage.objects.read(repo, opened.hash);
  const segments = await DatasetSegments.of(storage, repo, { ...opened, manifest });
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of segments.splice()) {
    chunks.push(chunk);
    total += chunk.length;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
