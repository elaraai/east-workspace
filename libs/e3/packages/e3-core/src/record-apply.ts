/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Applying a mutation delta — the write path that costs what a write touched.
 *
 * A delta is one sorted collection of every target's changes addressed by key:
 * the record's own collection under `primary`, and one arm per secondary index.
 * Applying it never rebuilds a target, and holds neither a target nor all of
 * its changes: the delta is read in order, a segment at a time, and the
 * changes that fall in one segment of a target are applied to that segment
 * alone, which is then re-cut and let go. The rest of the manifest names the
 * objects it already named, which a content-addressed store stores once.
 *
 * A target's changes are applied by East's streaming patch, through the
 * store's door (`storePatchedCollection`): a segment's elements are walked
 * with the changes that land in it, in key order, and one no change names
 * passes on as the bytes it is stored in. What is the record's stays here:
 * the leading refusals, which target a change goes to, a composite record's
 * sources, a summary's totals, and the classes of error.
 *
 * The segments that come out are the segments a rebuild would write, byte for
 * byte. That is a property of the boundary rule rather than of this code:
 * segmentation is a pure function of the value, so the re-cut carries every
 * untouched segment over wherever the edited value still starts a segment at
 * it, and re-cuts only between the edits and the first such segment on each
 * side.
 *
 * A summary index's arm (#1039) carries what to add to each of its totals,
 * not a patch of them: a write's program reads the record, never the summary.
 * Its ops are added to the totals the summary holds, a key inserted when the
 * summary holds none and deleted when its count reaches zero, so the totals
 * kept are the ones a rebuild sums.
 *
 * @packageDocumentation
 */

import {
  ConflictError,
  EastError,
  compareFor,
  decodeBeast2For,
  fromEastTypeValue,
  isVariant,
  printFor,
  segmentKeyTypeOf,
  variant,
  type Beast2PatchFold,
  type EastTypeValue,
  type SortedMap,
  type option,
} from '@elaraai/east';
import {
  DELTA_CONFLICT,
  DELTA_EXTERNAL,
  type CompositeRecordIndexState,
  type RecordSummaryOp,
  type RecordSummaryTotals,
} from '@elaraai/e3-types';
import { readInOrder } from './concurrency.js';
import { DatasetSegments } from './dataset-open.js';
import { summaryFold } from './record-fold.js';
import { storePatchedCollection } from './store-collection.js';
import type { StorageBackend } from './storage/interfaces.js';

/** How many of a composite record's ops wait for the source they go to, at
 *  most, while the delta is read on. */
const OPS_AHEAD = 4096;

/** How many of a delta's own segments are read ahead of the one its entries
 *  are taken from. */
const DELTA_SEGMENTS_AHEAD = 4;

/** One entry of a delta: the target it changes, the key, and the op. */
export interface DeltaEntry {
  /** `primary`, an index name, or {@link DELTA_CONFLICT}. */
  target: string;
  /** The key in the target's own key type. */
  key: unknown;
  /** The op, in the target's patch op type. */
  op: unknown;
}

/** A delta could not be applied to the state it was handed: the message says
 *  which key, and why. */
export class DeltaConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeltaConflictError';
  }
}

/**
 * A summary index's write would leave a total it cannot hold (#1039): one no
 * rebuild could sum — a count below zero, milliseconds below zero or left
 * without a row, or a key the summary does not hold taken from — which a
 * rebuild (`e3 reindex`) answers; or one past the largest Integer, which a
 * rebuild sums too, and a finer tile answers. Never a stale write, so never
 * retried.
 */
export class SummaryIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SummaryIntegrityError';
  }
}

/** A mutation delta attempted to write to an external (load-only) source of a
 *  composite record: refused immediately as `invalid` (never retried as a conflict). */
export class ExternalSourceWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExternalSourceWriteError';
  }
}

/** A summary's totals for one key, decoded. */
type Totals = RecordSummaryTotals;

/** A delta's entries, read in order a segment at a time, with the next one in
 *  view.
 *  @internal */
export class DeltaCursor {
  private next: DeltaEntry | undefined;
  private ended = false;

  /**
   * @param entries - The entries, in the delta's canonical order
   */
  constructor(private readonly entries: AsyncIterator<DeltaEntry>) {}

  /** The next entry, not yet taken, or `undefined` at the end. */
  async peek(): Promise<DeltaEntry | undefined> {
    if (this.next === undefined && !this.ended) {
      const read = await this.entries.next();
      if (read.done === true) this.ended = true;
      else this.next = read.value;
    }
    return this.next;
  }

  /** Takes the entry in view. */
  take(): void {
    this.next = undefined;
  }
}

/**
 * One collection of a record a delta changes, as the delta's routing hands it
 * to what writes it.
 * @internal
 */
export interface DeltaTargetRun {
  /** The target, as a refusal names it, and as its ops in the cursor do. */
  readonly target: string;
  /** The collection it holds, opened. */
  readonly segments: DatasetSegments;
  /** Whether it is a composite summary's `merged`, whose ops are the net of
   *  its sources'. */
  readonly merged: boolean;
}

/**
 * Writes one target's ops, taken from a cursor as far as they run: what a
 * delta's routing ({@link routeDelta}, {@link routeCompositeDelta}) ends in.
 *
 * @remarks
 * The process writes a target's new manifest ({@link applyTarget}), and a
 * launch writes the ops to a file its runner patches the target from
 * (`record-launch.ts`), so `T` is what each answers: a manifest's hash, or the
 * job that will make one. `taken` settles once the target has taken its last
 * op from the cursor, which it does not touch again, or its write has failed.
 * @internal
 */
export type DeltaTargetWriter<T> = (run: DeltaTargetRun, cursor: DeltaCursor) => { taken: Promise<void>; written: Promise<T> };

/** Writes each target in this process, through the store's door. */
const writtenHere = (storage: StorageBackend, repo: string): DeltaTargetWriter<string> =>
  ({ target, segments }, cursor) => applyTarget(storage, repo, target, segments, cursor);

/**
 * Apply a mutation delta to a record's targets.
 *
 * @remarks
 * Reads the delta in order. Its canonical order puts each target's ops in one
 * contiguous run, in that target's key order, so the ops of one target
 * segment arrive together: the apply holds one segment of the delta, one
 * segment of a target, and the changes that fall in it. A target the delta
 * does not name keeps the manifest hash it had.
 *
 * A delta whose program found the write stale opens with a
 * {@link DELTA_CONFLICT} entry, which sorts before every target, so it is
 * refused before anything is written.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param targets - target name -> the manifest hash it currently holds
 * @param deltaHash - the delta object's content hash
 * @returns target name -> its new manifest hash, for the targets that changed
 * @throws {DeltaConflictError} When the delta says the write is stale, or an op
 *   disagrees with the state it lands on — never a silent clobber.
 * @throws {Error} When the delta names a target the record does not have.
 */
export async function applyDelta(
  storage: StorageBackend,
  repo: string,
  targets: Map<string, string>,
  deltaHash: string,
): Promise<Map<string, string>> {
  return applyDeltaEntries(storage, repo, targets, deltaEntries(storage, repo, deltaHash));
}

/**
 * Apply a mutation delta given as its entries: how a caller that holds the
 * delta applies it, rather than reading back the object it stored.
 *
 * @remarks
 * As {@link applyDelta}, over the entries in the delta's canonical order:
 * each target's ops one contiguous run, in that target's key order.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param targets - target name -> the manifest hash it currently holds
 * @param entries - the delta's entries, in canonical order
 * @returns target name -> its new manifest hash, for the targets that changed
 * @throws {DeltaConflictError} As {@link applyDelta} does.
 * @throws {Error} When the delta names a target the record does not have.
 */
export async function applyDeltaEntries(
  storage: StorageBackend,
  repo: string,
  targets: Map<string, string>,
  entries: Iterable<DeltaEntry> | AsyncIterable<DeltaEntry>,
): Promise<Map<string, string>> {
  const cursor = new DeltaCursor(inOrder(entries));
  await checkLeadingRefusals(cursor);
  return routeDelta(storage, repo, targets, cursor, writtenHere(storage, repo));
}

/**
 * Hands each target a plain record's delta names its run of ops.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param targets - target name -> the manifest hash it currently holds
 * @param cursor - The delta, past its leading refusals
 *   ({@link checkLeadingRefusals})
 * @param write - Writes a target's ops
 * @returns target name -> what its write answers, for the targets the delta
 *   names, in its order
 * @throws {Error} When the delta names a target the record does not have; and
 *   what the first write to fail, in the delta's order, throws.
 * @internal
 */
export async function routeDelta<T>(
  storage: StorageBackend,
  repo: string,
  targets: ReadonlyMap<string, string>,
  cursor: DeltaCursor,
  write: DeltaTargetWriter<T>,
): Promise<Map<string, T>> {
  // Each target's write, in the delta's order. A target is written while the
  // next takes its ops: the cursor is a target's until it has taken its last
  // (#1573), and every write has ended before the apply returns or throws.
  // A target's manifest is opened as the delta reaches it — beside the write
  // of the one before — so one the delta does not name is never read.
  const writes: Array<{ target: string; written: Promise<T> }> = [];
  try {
    for (let entry = await cursor.peek(); entry !== undefined; entry = await cursor.peek()) {
      const hash = targets.get(entry.target);
      if (hash === undefined) {
        throw new Error(
          `the mutation delta names target '${entry.target}', which this record does not hold` +
          ` — it has ${[...targets.keys()].join(', ')}`);
      }
      const { taken, written } = write({ target: entry.target, segments: await DatasetSegments.open(storage, repo, hash), merged: false }, cursor);
      written.catch(() => { /* raised in the delta's order, below */ });
      writes.push({ target: entry.target, written });
      // A write that fails before its target has taken its ops stops the apply
      await Promise.race([taken, written]);
    }
  } finally {
    await Promise.allSettled(writes.map(({ written }) => written));
  }
  const answered = new Map<string, T>();
  for (const { target, written } of writes) answered.set(target, await written);
  return answered;
}

/**
 * Drains all leading `$`-prefixed control entries from a delta, which its
 * program writes in place of changes it refuses to make.
 *
 * @remarks
 * Done before any target is opened. `$conflict` sorts before `$external`, so
 * draining every control entry is what has an {@link ExternalSourceWriteError}
 * take precedence over a {@link DeltaConflictError}.
 *
 * @param cursor - The delta, at its first entry
 * @throws {ExternalSourceWriteError} When the delta writes an external source.
 * @throws {DeltaConflictError} When its program found the write stale.
 * @throws {Error} When it names a control entry there is none of.
 * @internal
 */
export async function checkLeadingRefusals(cursor: DeltaCursor): Promise<void> {
  let externalMsg: string | undefined;
  let conflictMsg: string | undefined;
  for (let entry = await cursor.peek(); entry !== undefined && entry.target.startsWith('$'); entry = await cursor.peek()) {
    if (entry.target === DELTA_EXTERNAL) externalMsg ??= entry.key as string;
    else if (entry.target === DELTA_CONFLICT) conflictMsg ??= entry.key as string;
    else throw new Error(`the mutation delta names unknown control target '${entry.target}'`);
    cursor.take();
  }
  if (externalMsg !== undefined) throw new ExternalSourceWriteError(externalMsg);
  if (conflictMsg !== undefined) throw new DeltaConflictError(conflictMsg);
}

/** Bounded async queue feeding one per-source `applyTarget` consumer during
 *  streaming composite delta demuxing. Backpressures at `capacity` entries and
 *  wakes immediately on consumer failure so producers never deadlock. */
class BoundedAsyncQueue<T> implements AsyncIterable<T> {
  private readonly items: T[] = [];
  private closed = false;
  private failure: unknown;
  private hasFailure = false;
  private waitingPop: ((result: IteratorResult<T>) => void) | undefined;
  private waitingPopReject: ((err: unknown) => void) | undefined;
  private waitingPush: (() => void) | undefined;
  private waitingPushReject: ((err: unknown) => void) | undefined;

  constructor(private readonly capacity: number) {}

  async push(item: T): Promise<void> {
    if (this.hasFailure) throw this.failure;
    if (this.closed) return;
    if (this.waitingPop !== undefined) {
      const resolve = this.waitingPop;
      this.waitingPop = undefined;
      this.waitingPopReject = undefined;
      resolve({ value: item, done: false });
      return;
    }
    this.items.push(item);
    if (this.items.length >= this.capacity) {
      await new Promise<void>((resolve, reject) => {
        this.waitingPush = resolve;
        this.waitingPushReject = reject;
      });
    }
  }

  close(): void {
    this.closed = true;
    if (this.waitingPop !== undefined) {
      const resolve = this.waitingPop;
      this.waitingPop = undefined;
      this.waitingPopReject = undefined;
      resolve({ value: undefined as unknown as T, done: true });
    }
    if (this.waitingPush !== undefined) {
      const resolve = this.waitingPush;
      this.waitingPush = undefined;
      this.waitingPushReject = undefined;
      resolve();
    }
  }

  fail(err: unknown): void {
    if (this.hasFailure) return;
    this.hasFailure = true;
    this.failure = err;
    this.closed = true;
    this.items.length = 0;
    if (this.waitingPopReject !== undefined) {
      const reject = this.waitingPopReject;
      this.waitingPop = undefined;
      this.waitingPopReject = undefined;
      reject(err);
    }
    if (this.waitingPushReject !== undefined) {
      const reject = this.waitingPushReject;
      this.waitingPush = undefined;
      this.waitingPushReject = undefined;
      reject(err);
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: (): Promise<IteratorResult<T>> => {
        if (this.items.length > 0) {
          const value = this.items.shift()!;
          if (this.waitingPush !== undefined && this.items.length < this.capacity) {
            const resolve = this.waitingPush;
            this.waitingPush = undefined;
            this.waitingPushReject = undefined;
            resolve();
          }
          return Promise.resolve({ value, done: false });
        }
        if (this.hasFailure) return Promise.reject(this.failure);
        if (this.closed) return Promise.resolve({ value: undefined as unknown as T, done: true });
        return new Promise<IteratorResult<T>>((resolve, reject) => {
          this.waitingPop = resolve;
          this.waitingPopReject = reject;
        });
      },
    };
  }
}

/** Composite record state inputs accepted by {@link applyCompositeDelta}. */
export interface CompositeDeltaState {
  /** Source name -> per-source primary manifest hash. */
  readonly sources: ReadonlyMap<string, string>;
  /** Index name -> composite index state (`sources` + optional `merged`). */
  readonly indexes: ReadonlyMap<string, CompositeRecordIndexState>;
}

/** Touched manifest hashes returned by {@link applyCompositeDelta}. */
export interface CompositeDeltaResult {
  /** Source name -> updated per-source primary manifest hash (touched sources only). */
  readonly sources: Map<string, string>;
  /** Index name -> updated per-source manifests and (for summaries) updated `merged`. */
  readonly indexes: Map<string, { readonly sources: Map<string, string>; readonly merged?: string }>;
}

/**
 * Apply a composite mutation or single-source external load delta to a
 * composite record's per-source primary and index manifests (plus `merged`
 * for summary indexes).
 *
 * @remarks
 * Never opens or rewrites any untouched or external source's segments:
 * - `'primary'` ops are demuxed by `key.type` into `state.sources.get(s)`.
 * - Entry index ops (`merged.type === 'none'`) are demuxed by `key.k.type`
 *   into `state.indexes.get(idx).sources.get(s)`.
 * - Summary index ops (`merged.type === 'some'`) carry `{ ik, k: sourceName }`,
 *   updating each touched `sources.get(s)` under `{ ik, k: null }` AND folding
 *   the combined net delta across all touched sources into `merged` as one
 *   change a key (preventing cross-source intermediate overflow false
 *   positives and deleting from `merged` only when combined `count === 0n`).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param state - Composite record state (`sources` and `indexes`)
 * @param deltaHash - Content hash of the delta collection manifest
 * @param allowedSources - Source names permitted to be written by this delta
 * @returns Updated manifest hashes for every touched source and index
 * @throws {ExternalSourceWriteError} When the delta emits `$external` or names a disallowed source
 * @throws {DeltaConflictError} When the delta emits `$conflict` or an op disagrees with stored rows
 * @throws {SummaryIntegrityError} When a summary total violates bounds
 */
export async function applyCompositeDelta(
  storage: StorageBackend,
  repo: string,
  state: CompositeDeltaState,
  deltaHash: string,
  allowedSources: ReadonlySet<string>,
): Promise<CompositeDeltaResult> {
  return applyCompositeDeltaEntries(storage, repo, state, deltaEntries(storage, repo, deltaHash), allowedSources);
}

/**
 * Apply a composite delta given as its entries ({@link applyCompositeDelta}).
 */
export async function applyCompositeDeltaEntries(
  storage: StorageBackend,
  repo: string,
  state: CompositeDeltaState,
  entries: Iterable<DeltaEntry> | AsyncIterable<DeltaEntry>,
  allowedSources: ReadonlySet<string>,
): Promise<CompositeDeltaResult> {
  const cursor = new DeltaCursor(inOrder(entries));
  await checkLeadingRefusals(cursor);
  return compositeWritten(state, await routeCompositeDelta(storage, repo, state, cursor, allowedSources, writtenHere(storage, repo)));
}

/** What each write a composite delta was routed to answered
 *  ({@link routeCompositeDelta}).
 *  @internal */
export interface CompositeDeltaRouted<T> {
  /** Source name -> what the write of its primary answers. */
  readonly sources: Map<string, T>;
  /** Index name -> what the write of each source's index answers and, for a
   *  summary whose net change is not nothing, its `merged`'s. */
  readonly indexes: Map<string, { readonly sources: Map<string, T>; readonly merged?: T }>;
}

/**
 * A composite delta's result, from the manifests its routed writes made: a
 * summary whose net change was nothing keeps the `merged` it holds.
 *
 * @param state - The state the delta was routed over
 * @param routed - The manifests
 * @returns The result
 * @internal
 */
export function compositeWritten(state: CompositeDeltaState, routed: CompositeDeltaRouted<string>): CompositeDeltaResult {
  const indexes: CompositeDeltaResult['indexes'] = new Map([...routed.indexes].map(([name, { sources, merged }]) => {
    const held = state.indexes.get(name)?.merged;
    const now = merged ?? (held?.type === 'some' ? held.value : undefined);
    return [name, { sources, ...(now !== undefined && { merged: now }) }];
  }));
  return { sources: routed.sources, indexes };
}

/**
 * Hands each collection of a composite record that a delta changes its ops, as
 * {@link applyCompositeDelta} says: a source's of the primary, a source's of an
 * entry index, a source's of a summary, and the net of them for the summary's
 * `merged`.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param state - Composite record state (`sources` and `indexes`)
 * @param cursor - The delta, past its leading refusals
 *   ({@link checkLeadingRefusals})
 * @param allowedSources - Source names permitted to be written by this delta
 * @param write - Writes a collection's ops
 * @returns What each write answers
 * @throws {ExternalSourceWriteError} When the delta names a disallowed source
 * @throws {SummaryIntegrityError} When a summary's op is no `add`
 * @throws {Error} When the delta names a target, or a source, the record does
 *   not hold; and what a write throws.
 * @internal
 */
export async function routeCompositeDelta<T>(
  storage: StorageBackend,
  repo: string,
  state: CompositeDeltaState,
  cursor: DeltaCursor,
  allowedSources: ReadonlySet<string>,
  write: DeltaTargetWriter<T>,
): Promise<CompositeDeltaRouted<T>> {
  const updatedSources = new Map<string, T>();
  const updatedIndexes = new Map<string, { readonly sources: Map<string, T>; readonly merged?: T }>();

  const checkAllowed = (src: string): void => {
    if (!allowedSources.has(src)) {
      throw new ExternalSourceWriteError(`cannot mutate external source '${src}'`);
    }
    if (!state.sources.has(src)) {
      throw new Error(`the mutation delta names unknown source '${src}'`);
    }
  };

  for (let entry = await cursor.peek(); entry !== undefined; entry = await cursor.peek()) {
    const target = entry.target;
    if (target === 'primary') {
      // Variant keys order strictly by source tag first, so each source's
      // primary ops form one contiguous run.
      const primaryWrites: Array<{ source: string; written: Promise<T> }> = [];
      const queues = new Map<string, BoundedAsyncQueue<DeltaEntry>>();
      try {
        while (true) {
          const cur = await cursor.peek();
          if (cur === undefined || cur.target !== 'primary') break;
          if (!isVariant(cur.key)) {
            throw new Error(`composite primary delta key is not a Variant`);
          }
          const src = cur.key.type;
          checkAllowed(src);
          let queue = queues.get(src);
          if (queue === undefined) {
            const q = new BoundedAsyncQueue<DeltaEntry>(OPS_AHEAD);
            queues.set(src, q);
            const segs = await DatasetSegments.open(storage, repo, state.sources.get(src)!);
            const { written } = write({ target: `primary:${src}`, segments: segs, merged: false }, new DeltaCursor(q[Symbol.asyncIterator]()));
            written.catch((err: unknown) => { q.fail(err); });
            primaryWrites.push({ source: src, written });
            queue = q;
          }
          await queue.push({ target: `primary:${src}`, key: cur.key, op: cur.op });
          cursor.take();
        }
        for (const q of queues.values()) q.close();
        for (const w of primaryWrites) {
          updatedSources.set(w.source, await w.written);
        }
      } catch (err) {
        for (const q of queues.values()) q.fail(err);
        await Promise.allSettled(primaryWrites.map((w) => w.written));
        throw err;
      }
      continue;
    }

    const indexState = state.indexes.get(target);
    if (indexState === undefined) {
      throw new Error(
        `the mutation delta names target '${target}', which this record does not hold` +
        ` — it has primary${state.indexes.size > 0 ? `, ${[...state.indexes.keys()].join(', ')}` : ''}`,
      );
    }

    if (indexState.merged.type === 'none') {
      // Entry index: entries sorted by `(ik, k)` where `k = variant(src, id)`.
      // Demux into one bounded queue per touched source while preserving exact ascending order per source.
      const sourceWrites: Array<{ source: string; written: Promise<T> }> = [];
      const queues = new Map<string, BoundedAsyncQueue<DeltaEntry>>();
      try {
        while (true) {
          const cur = await cursor.peek();
          if (cur === undefined || cur.target !== target) break;
          const compositeKey = (cur.key as { readonly ik: unknown; readonly k: unknown }).k;
          if (!isVariant(compositeKey)) {
            throw new Error(`composite entry index '${target}' delta key.k is not a Variant`);
          }
          const src = compositeKey.type;
          checkAllowed(src);
          const sourceManifest = indexState.sources.get(src);
          if (sourceManifest === undefined) {
            throw new Error(`composite index '${target}' holds no manifest for source '${src}'`);
          }
          let queue = queues.get(src);
          if (queue === undefined) {
            const q = new BoundedAsyncQueue<DeltaEntry>(OPS_AHEAD);
            queues.set(src, q);
            const segs = await DatasetSegments.open(storage, repo, sourceManifest);
            const { written } = write({ target, segments: segs, merged: false }, new DeltaCursor(q[Symbol.asyncIterator]()));
            written.catch((err: unknown) => { q.fail(err); });
            sourceWrites.push({ source: src, written });
            queue = q;
          }
          await queue.push(cur);
          cursor.take();
        }
        for (const q of queues.values()) q.close();
        const writtenSources = new Map<string, T>();
        for (const w of sourceWrites) {
          writtenSources.set(w.source, await w.written);
        }
        updatedIndexes.set(target, { sources: writtenSources });
      } catch (err) {
        for (const q of queues.values()) q.fail(err);
        await Promise.allSettled(sourceWrites.map((w) => w.written));
        throw err;
      }
      continue;
    }

    // Summary index: entries carry `{ ik, k: sourceName }` sorted by `ik` then `sourceName`.
    // Stream each source's `{ ik, k: null }` op into `sources.get(src)` AND fold consecutive
    // sources sharing the same `ik` into one net `{ ik, k: null }` op for `merged`.
    const mergedSegs = await DatasetSegments.open(storage, repo, indexState.merged.value);
    const mergedKeyType = segmentKeyTypeOf(mergedSegs.typeValue);
    if (mergedKeyType === null || mergedKeyType.type !== 'Struct') {
      throw new Error(`composite summary index '${target}' has unexpected key type '${mergedKeyType?.type ?? 'none'}'`);
    }
    const ikField = mergedKeyType.value.find((f) => f.name === 'ik');
    if (ikField === undefined) {
      throw new Error(`composite summary index '${target}' key struct lacks 'ik' field`);
    }
    const ikCompare = compareFor(ikField.type as never) as (a: unknown, b: unknown) => number;

    const sourceWrites: Array<{ source: string; written: Promise<T> }> = [];
    const queues = new Map<string, BoundedAsyncQueue<DeltaEntry>>();
    // Lazy-spawn `mergedWrite` on first non-zero net tile so net-zero deltas never rewrite `merged`.
    let mergedQueue: BoundedAsyncQueue<DeltaEntry> | undefined;
    let mergedWrite: { written: Promise<T> } | undefined;

    let hasCurIk = false;
    let curIk: unknown;
    let netCount = 0n;
    let netMs = 0n;
    const flushNet = async (): Promise<void> => {
      if (!hasCurIk) return;
      if (netCount !== 0n || netMs !== 0n) {
        if (mergedQueue === undefined) {
          const q = new BoundedAsyncQueue<DeltaEntry>(OPS_AHEAD);
          const w = write({ target, segments: mergedSegs, merged: true }, new DeltaCursor(q[Symbol.asyncIterator]()));
          w.written.catch((err: unknown) => { q.fail(err); });
          mergedQueue = q;
          mergedWrite = w;
        }
        await mergedQueue.push({ target, key: { ik: curIk, k: null }, op: variant('add', { count: netCount, ms: netMs }) });
      }
      hasCurIk = false;
      netCount = 0n;
      netMs = 0n;
    };

    try {
      while (true) {
        const cur = await cursor.peek();
        if (cur === undefined || cur.target !== target) break;
        const entryKey = cur.key as { readonly ik: unknown; readonly k: unknown };
        const src = entryKey.k;
        if (typeof src !== 'string') {
          throw new Error(`composite summary index '${target}' delta key.k must be a source name string`);
        }
        checkAllowed(src);
        const sourceManifest = indexState.sources.get(src);
        if (sourceManifest === undefined) {
          throw new Error(`composite summary index '${target}' holds no manifest for source '${src}'`);
        }
        const op = cur.op as RecordSummaryOp;
        if (op.type !== 'add') {
          throw new SummaryIntegrityError(`${target}: summary delta carries unexpected op '${String((cur.op as { type?: unknown }).type)}'`);
        }
        let queue = queues.get(src);
        if (queue === undefined) {
          const q = new BoundedAsyncQueue<DeltaEntry>(OPS_AHEAD);
          queues.set(src, q);
          const segs = await DatasetSegments.open(storage, repo, sourceManifest);
          const { written } = write({ target, segments: segs, merged: false }, new DeltaCursor(q[Symbol.asyncIterator]()));
          written.catch((err: unknown) => { q.fail(err); });
          sourceWrites.push({ source: src, written });
          queue = q;
        }
        await queue.push({ target, key: { ik: entryKey.ik, k: null }, op });
        if (!hasCurIk) {
          hasCurIk = true;
          curIk = entryKey.ik;
          netCount = op.value.count;
          netMs = op.value.ms;
        } else if (ikCompare(curIk, entryKey.ik) === 0) {
          netCount += op.value.count;
          netMs += op.value.ms;
        } else {
          await flushNet();
          hasCurIk = true;
          curIk = entryKey.ik;
          netCount = op.value.count;
          netMs = op.value.ms;
        }
        cursor.take();
      }
      await flushNet();
      for (const q of queues.values()) q.close();
      mergedQueue?.close();

      const writtenSources = new Map<string, T>();
      for (const w of sourceWrites) {
        writtenSources.set(w.source, await w.written);
      }
      updatedIndexes.set(target, {
        sources: writtenSources,
        ...(mergedWrite !== undefined && { merged: await mergedWrite.written }),
      });
    } catch (err) {
      for (const q of queues.values()) q.fail(err);
      mergedQueue?.fail(err);
      await Promise.allSettled([
        ...sourceWrites.map((w) => w.written),
        ...(mergedWrite !== undefined ? [mergedWrite.written] : []),
      ]);
      throw err;
    }
  }

  return { sources: updatedSources, indexes: updatedIndexes };
}

/**
 * Re-applies only the summary index arms of a composite delta (folded across
 * touched sources into net `{ ik, k: null }` ops) directly onto fresh `merged`
 * manifests. Used during fast CAS rebase of a sparse `mutation.patch()` when a
 * concurrent external source load landed mid-save.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param mergedTargets - Summary index name -> latest `merged` manifest hash
 * @param deltaHash - Content hash of the already-computed composite delta
 * @returns Summary index name -> rebased `merged` manifest hash
 */
export async function applyCompositeSummaryMergedDelta(
  storage: StorageBackend,
  repo: string,
  mergedTargets: ReadonlyMap<string, string>,
  deltaHash: string,
): Promise<Map<string, string>> {
  if (mergedTargets.size === 0) return new Map();
  const cursor = new DeltaCursor(deltaEntries(storage, repo, deltaHash));
  await checkLeadingRefusals(cursor);

  const results = new Map<string, string>();
  for (let entry = await cursor.peek(); entry !== undefined; entry = await cursor.peek()) {
    const target = entry.target;
    const latestMerged = mergedTargets.get(target);
    if (latestMerged === undefined) {
      // Skip non-summary targets (primary, entry indexes, untouched summaries).
      while (true) {
        const cur = await cursor.peek();
        if (cur === undefined || cur.target !== target) break;
        cursor.take();
      }
      continue;
    }
    const mergedSegs = await DatasetSegments.open(storage, repo, latestMerged);
    const mergedKeyType = segmentKeyTypeOf(mergedSegs.typeValue);
    if (mergedKeyType === null || mergedKeyType.type !== 'Struct') {
      throw new Error(`composite summary index '${target}' has unexpected key type`);
    }
    const ikField = mergedKeyType.value.find((f) => f.name === 'ik');
    if (ikField === undefined) {
      throw new Error(`composite summary index '${target}' key struct lacks 'ik' field`);
    }
    const ikCompare = compareFor(ikField.type as never) as (a: unknown, b: unknown) => number;
    let mergedQueue: BoundedAsyncQueue<DeltaEntry> | undefined;
    let mergedWrite: { written: Promise<string> } | undefined;
    let hasCurIk = false;
    let curIk: unknown;
    let netCount = 0n;
    let netMs = 0n;
    const flushNet = async (): Promise<void> => {
      if (!hasCurIk) return;
      if (netCount !== 0n || netMs !== 0n) {
        if (mergedQueue === undefined) {
          const q = new BoundedAsyncQueue<DeltaEntry>(OPS_AHEAD);
          const w = applyTarget(storage, repo, target, mergedSegs, new DeltaCursor(q[Symbol.asyncIterator]()));
          w.written.catch((err: unknown) => { q.fail(err); });
          mergedQueue = q;
          mergedWrite = w;
        }
        await mergedQueue.push({ target, key: { ik: curIk, k: null }, op: variant('add', { count: netCount, ms: netMs }) });
      }
      hasCurIk = false;
      netCount = 0n;
      netMs = 0n;
    };
    try {
      while (true) {
        const cur = await cursor.peek();
        if (cur === undefined || cur.target !== target) break;
        const entryKey = cur.key as { readonly ik: unknown; readonly k: unknown };
        const op = cur.op as RecordSummaryOp;
        if (op.type !== 'add') {
          throw new SummaryIntegrityError(`${target}: summary delta carries unexpected op '${String((cur.op as { type?: unknown }).type)}'`);
        }
        if (!hasCurIk) {
          hasCurIk = true;
          curIk = entryKey.ik;
          netCount = op.value.count;
          netMs = op.value.ms;
        } else if (ikCompare(curIk, entryKey.ik) === 0) {
          netCount += op.value.count;
          netMs += op.value.ms;
        } else {
          await flushNet();
          hasCurIk = true;
          curIk = entryKey.ik;
          netCount = op.value.count;
          netMs = op.value.ms;
        }
        cursor.take();
      }
      await flushNet();
      mergedQueue?.close();
      const written = mergedWrite !== undefined ? await mergedWrite.written : latestMerged;
      results.set(target, written);
    } catch (err) {
      mergedQueue?.fail(err);
      if (mergedWrite !== undefined) await Promise.allSettled([mergedWrite.written]);
      throw err;
    }
  }
  return results;
}

/** A delta's entries as the cursor takes them, held or read. */
async function* inOrder(entries: Iterable<DeltaEntry> | AsyncIterable<DeltaEntry>): AsyncGenerator<DeltaEntry> {
  yield* entries;
}

/**
 * Reads a delta's entries in order, a segment at a time.
 *
 * @remarks
 * A delta's key is `variant(target, key)` and variant values order by case
 * NAME, so every target's ops are one contiguous ascending run, in the order
 * the target's own segments are laid out.
 *
 * @internal
 */
export async function* deltaEntries(
  storage: StorageBackend,
  repo: string,
  deltaHash: string,
): AsyncGenerator<DeltaEntry> {
  const delta = await DatasetSegments.open(storage, repo, deltaHash);
  yield* readDelta(`delta ${deltaHash}`, delta.typeValue, delta.segmentCount, (i) => delta.segment(i));
}

/**
 * A delta's entries, in order, from the segments that hold it: the store's, or
 * the files the program that emitted it left beside the launch.
 *
 * @param name - The delta, as a refusal names it
 * @param type - Its collection type
 * @param count - How many segments it has
 * @param segment - Reads one
 * @returns The entries
 * @throws {Error} When an entry is no target's.
 * @internal
 */
export async function* readDelta(
  name: string,
  type: EastTypeValue,
  count: number,
  segment: (i: number) => Promise<Uint8Array>,
): AsyncGenerator<DeltaEntry> {
  const decode = decodeBeast2For(type);
  // Its segments are read a few ahead of the one taken from (#1573)
  for await (const bytes of readInOrder(count, DELTA_SEGMENTS_AHEAD, segment)) {
    const entries: SortedMap<unknown, unknown> = decode(bytes);
    for (const [key, op] of entries) {
      // Each entry is a target's: its key and its op are variants of the target's name.
      if (!isVariant(key) || !isVariant(op)) throw new Error(`${name} holds an entry that is no target's`);
      yield { target: key.type, key: key.value, op: op.value };
    }
  }
}

/** What one target's arm of a delta did, by op. */
export interface DeltaArmSummary {
  /** `primary`, or an index name. */
  target: string;
  insert: number;
  update: number;
  delete: number;
  /** Changes added to a summary's totals (#1039). */
  add: number;
}

/**
 * What a delta changed, per target — what `e3 history --delta` prints.
 *
 * @remarks
 * Reads the delta the way the apply does, so it costs one pass over an object
 * that is O(what the mutation touched) rather than a diff of two states.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param deltaHash - the delta object's content hash
 * @returns one summary per target the delta names, in canonical order
 */
export async function summarizeDelta(
  storage: StorageBackend,
  repo: string,
  deltaHash: string,
): Promise<DeltaArmSummary[]> {
  const summaries: DeltaArmSummary[] = [];
  for await (const entry of deltaEntries(storage, repo, deltaHash)) {
    let summary = summaries.at(-1);
    if (summary === undefined || summary.target !== entry.target) {
      summary = { target: entry.target, insert: 0, update: 0, delete: 0, add: 0 };
      summaries.push(summary);
    }
    const tag = (entry.op as { type: string }).type;
    if (tag === 'insert' || tag === 'update' || tag === 'delete' || tag === 'add') summary[tag]++;
  }
  return summaries;
}

/**
 * Apply one target's ops, taken from the cursor as far as they run, to the
 * segments they fall in, and write the target's new manifest.
 *
 * @remarks
 * The target's ops are East's patch operations for its collection, in key
 * order, and the store's door applies them (`storePatchedCollection`): each
 * segment they land in is read once and walked with them, and every other
 * segment is named again unread. A summary's arm is a fold's changes
 * ({@link totalsFold}). A target an older e3 wrote — one blob, or a manifest
 * cut under an earlier rule — is refused, by the opener or the door.
 *
 * Once the target has taken its last op it touches the cursor no more, and
 * says so, so the next target's ops are taken while its segments are written.
 * `written` fails with a {@link DeltaConflictError} when the target refuses an
 * op, in `applyFor`'s words, the target's name before them; and with a
 * {@link SummaryIntegrityError} when a change leaves a total the summary
 * cannot hold.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param target - The target, as the delta names it
 * @param segments - The manifest it holds, opened
 * @param cursor - The delta, at the target's first op
 * @returns `taken`, settled once the target has taken its last op from the
 *   cursor, or its write has failed; and `written`, the new manifest object's
 *   hash
 */
function applyTarget(
  storage: StorageBackend,
  repo: string,
  target: string,
  segments: DatasetSegments,
  cursor: DeltaCursor,
): { taken: Promise<void>; written: Promise<string> } {
  let release!: () => void;
  const taken = new Promise<void>((resolve) => { release = resolve; });
  const written = writeTarget(storage, repo, target, segments, cursor, release);
  // A write that fails before its last op is taken releases the cursor too
  written.then(release, release);
  return { taken, written };
}

/** The write of {@link applyTarget}: `release` is called once the target's
 *  last op is taken, and the cursor is not touched again. */
async function writeTarget(
  storage: StorageBackend,
  repo: string,
  target: string,
  segments: DatasetSegments,
  cursor: DeltaCursor,
  release: () => void,
): Promise<string> {
  const keyType = segmentKeyTypeOf(segments.typeValue);
  if (keyType === null) {
    throw new Error(`a mutation delta addresses Set and Dict targets by key; '${target}' holds Array`);
  }
  // A summary's arm adds to its totals (#1039): told by its first op, as every
  // op of one target is the same kind.
  const first = await cursor.peek();
  const summary = first !== undefined && first.target === target && (first.op as { type: string }).type === 'add';

  /** The target's ops as far as they run. Once the run ends the cursor is
   *  released, and not touched again. */
  async function* ops(): AsyncGenerator<readonly [unknown, unknown]> {
    for (let entry = await cursor.peek(); entry !== undefined && entry.target === target; entry = await cursor.peek()) {
      cursor.take();
      yield [entry.key, entry.op];
    }
    release();
  }

  try {
    return await storePatchedCollection(storage, repo, { stored: segments.hash, manifest: segments.manifest }, ops(),
      summary ? { fold: totalsFold(target, keyType) } : {});
  } catch (err) {
    // An op that disagrees with the target is the stale-write conflict,
    // reported against the target
    if (err instanceof ConflictError) throw new DeltaConflictError(`${target}: ${err.message}`);
    throw err;
  }
}

/**
 * Applies one collection's operations to it in this process, given as the Dict
 * a patch job takes them as: what a program that emits a collection's
 * operations left, where its launch did not apply them.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param to - The collection, as a refusal names it, the manifest it holds,
 *   and whether it is a summary's, whose operations are what each adds to a
 *   total
 * @param operations - The operations' object
 * @returns The collection's new manifest
 * @throws {DeltaConflictError} When an operation disagrees with the row it
 *   lands on.
 * @throws {SummaryIntegrityError} When a change leaves a total the summary
 *   cannot hold.
 * @internal
 */
export async function applyOperations(
  storage: StorageBackend,
  repo: string,
  to: { readonly target: string; readonly base: string; readonly summary: boolean },
  operations: string,
): Promise<string> {
  const { target, summary } = to;
  const ops = await DatasetSegments.open(storage, repo, operations);
  if (ops.segmentCount === 0) return to.base;
  const segments = await DatasetSegments.open(storage, repo, to.base);
  /** The operations, as a delta's entries. */
  async function* entries(): AsyncGenerator<DeltaEntry> {
    const decode = decodeBeast2For(ops.typeValue);
    for await (const bytes of readInOrder(ops.segmentCount, DELTA_SEGMENTS_AHEAD, (i) => ops.segment(i))) {
      for (const [key, op] of decode(bytes) as SortedMap<unknown, unknown>) yield { target, key, op: summary ? variant('add', op) : op };
    }
  }
  return applyTarget(storage, repo, target, segments, new DeltaCursor(entries())).written;
}

/**
 * What an op of a summary's arm adds to the total under its key.
 *
 * @param target - The summary's name, for the refusal
 * @param key - The key
 * @param op - The op: an `add` and what it adds
 * @param printKey - Prints a key, for the refusal
 * @returns What it adds
 * @throws {SummaryIntegrityError} When the op is not an `add`: every op of the
 *   arm is one, as its first op said, so this is a delta no program writes
 * @internal
 */
export function addedBy(target: string, key: unknown, op: unknown, printKey: (key: unknown) => string): Totals {
  const change = op as RecordSummaryOp;
  if (change.type !== 'add') {
    throw new SummaryIntegrityError(`${target}: a summary's arm carries '${String((op as { type: unknown }).type)}' under ${printKey(key)}, where every op adds to a total`);
  }
  return change.value;
}

/**
 * A summary's arm as a fold of the patch: each change added to the total its
 * key holds by the summary's East fold ({@link summaryFold}), a refusal naming
 * the summary before the fold's words.
 *
 * @param target - The summary's name, for the refusal
 * @param keyType - The summary's key type
 * @returns The fold
 */
function totalsFold(target: string, keyType: EastTypeValue): Beast2PatchFold {
  const { fold } = summaryFold(keyType);
  const printKey = printFor(fromEastTypeValue(keyType));
  return (key, held, op) => {
    const change = addedBy(target, key, op, printKey);
    try {
      return fold(key, held as option<Totals>, change);
    } catch (err) {
      if (err instanceof EastError) throw new SummaryIntegrityError(`${target}: ${err.eastMessage}`);
      throw err;
    }
  };
}
