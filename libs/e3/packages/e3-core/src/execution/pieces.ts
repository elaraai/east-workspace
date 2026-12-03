/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The pieces of a task whose work is split over its inputs.
 *
 * A stream task marks each input its work may be split over with
 * `e3.partition`, and the one that weighs the most in the store is the primary
 * — the first listed of those that weigh the same — so the pieces do not
 * depend on the order the inputs are listed in. A piece is a run of
 * whole segments of the primary, closed by a rule over the primary's manifest
 * ({@link pieceBoundaries}) that looks only at the segments around a boundary,
 * so an insertion moves only the pieces around it. A boundary moves forward to
 * the end of the `by` group it falls in, so rows whose `by` fields are equal
 * stay in one piece: a group usually ends inside a segment, and the boundary
 * splits that segment there. Every other partitioned input is split at the
 * same keys, and the unmarked inputs reach every piece whole.
 *
 * Each piece of an input is stored through the door as the manifest the Writer
 * writes for its rows. Its whole segments are named as they stand, and a
 * segment a boundary splits is re-cut. So a piece copies no more than the
 * segments at its ends, and a piece whose rows did not change has the hash it
 * had, which is what a piece's unit is cached by.
 *
 * @packageDocumentation
 */

import {
  StructType,
  compareFor,
  decodeBeast2ElementsFor,
  encodeBeast2For,
  fromEastTypeValue,
  isTypeValueEqual,
  printType,
  segmentKeyTypeOf,
  toEastTypeValue,
  type EastTypeValue,
} from '@elaraai/east';
import {
  PIECE_SIZES,
  SEGMENT_WRITE_BATCH,
  encodeDatasetBlob,
  isCollectionRoot,
  pieceSizesFor,
  type PieceSizes,
  type TaskInput,
} from '@elaraai/e3-types';
import type { StorageBackend } from '../storage/interfaces.js';
import { DatasetSegments } from '../dataset-open.js';
import { storeCollection, type CollectionSource } from '../store-collection.js';

// The sizes the piece rule closes pieces at, the platform's, and the rule that
// sizes them by the input they cut: e3-types' own, which a caller planning a
// split call in a browser weighs a dataset by, and which the engine and this
// rule take from here.
export { PIECE_SIZES, pieceSizesFor, type PieceSizes };

/** Where this process reads the piece size a test sets: nowhere, until its
 *  host says ({@link readTestPieceBytesFrom}). */
let testPieceBytes: () => string | undefined = () => undefined;

/**
 * Sets where this process reads the piece size a test sets
 * (`E3_TEST_PIECE_BYTES`), which {@link pieceSizes} reads each time pieces are
 * planned.
 *
 * @remarks
 * A setting of the process a test runs e3 in, which a host reads from its
 * environment: the local runner reads `E3_TEST_PIECE_BYTES` from the Node
 * process's (`LocalTaskRunner.ts`), so the CLI and the server, and every test
 * of them, plan as they always have. A host that sets none plans with the
 * platform's sizes.
 *
 * @param read - Reads the setting: its text, or `undefined` when none is set
 * @internal
 */
export function readTestPieceBytesFrom(read: () => string | undefined): void {
  testPieceBytes = read;
}

/**
 * The piece sizes this process plans an input of `bytes` stored bytes with:
 * the platform's for that input ({@link pieceSizesFor}), or, when a test sets
 * `E3_TEST_PIECE_BYTES=n`, `n/4`, `n` and `4n` bytes whatever the input, so a
 * small input has many pieces.
 *
 * @param bytes - The stored bytes of the input the pieces are cut over;
 *   absent, the platform's largest sizes ({@link PIECE_SIZES}) are given
 * @returns The sizes
 * @throws {Error} When `E3_TEST_PIECE_BYTES` is set to anything but a whole
 *   number of bytes, at least 4.
 */
export function pieceSizes(bytes?: number): PieceSizes {
  const test = testPieceBytes();
  if (test === undefined || test === '') return bytes === undefined ? PIECE_SIZES : pieceSizesFor(bytes);
  const n = Number(test);
  if (!Number.isSafeInteger(n) || n < 4) {
    throw new Error(`E3_TEST_PIECE_BYTES is '${test}': it is a whole number of bytes, at least 4`);
  }
  return { min: Math.floor(n / 4), target: n, max: 4 * n };
}

/** A row of an input, as a segment and a row within it (`offset` 0 is the
 *  segment's first row): where a piece starts. */
export interface SplitPoint {
  readonly seg: number;
  readonly offset: number;
}

/**
 * The piece rule: where the pieces of a manifest's segments start.
 *
 * @remarks
 * The segments are walked in order, with `b` the stored bytes of the open
 * piece, the segment in hand included. A segment closes the piece after it
 * when `b` reaches `max`, or when `b` is at least `min` and the first 32 bits
 * of the segment's SHA-256, the hash the store names it by, fall under
 * `2^32 × s / D`, where `s` is the segment's stored bytes and `D` is `max`
 * until the piece holds `target` and `min` after. With the platform's sizes
 * most pieces hold 64 to 100 MiB. Whether a segment closes a piece depends on
 * that segment and on `b` alone, so two walks over inputs that share a run of
 * segments close the same pieces in it from the first boundary they share.
 *
 * A piece closed before a segment ends where `groupEnd` says: at that segment,
 * or past the rest of the `by` group running into it. The walk goes on from
 * the segment the next piece starts in.
 *
 * @param entries - The primary's manifest entries, in order
 * @param sizes - The piece sizes
 * @param groupEnd - Where a piece closed before segment `seg` ends: its first
 *   row, for an input with no `by`; otherwise the first row past the `by`
 *   group of the row before it, or `null` when that group runs to the end
 * @returns The first row of each piece, in order, from segment 0's
 */
export async function pieceBoundaries(
  entries: readonly { readonly hash: string; readonly bytes: bigint }[],
  sizes: PieceSizes,
  groupEnd: (seg: number) => SplitPoint | null | Promise<SplitPoint | null> = (seg) => ({ seg, offset: 0 }),
): Promise<SplitPoint[]> {
  const starts: SplitPoint[] = [{ seg: 0, offset: 0 }];
  let held = 0;
  for (let i = 0; i + 1 < entries.length; i++) {
    const entry = entries[i]!;
    const bytes = Number(entry.bytes);
    held += bytes;
    const weight = held < sizes.target ? sizes.max : sizes.min;
    if (held < sizes.max && (held < sizes.min || parseInt(entry.hash.slice(0, 8), 16) >= 2 ** 32 * bytes / weight)) continue;
    const start = await groupEnd(i + 1);
    if (start === null) break;
    starts.push(start);
    held = 0;
    i = start.seg - 1;
  }
  return starts;
}

/** A partitioned input's keys as the tuple its pieces are cut by: its `by`
 *  fields, or the key itself, alone, when `by` is empty. */
interface Cut {
  /** The tuple's types. */
  readonly types: readonly EastTypeValue[];
  /** A key's tuple. */
  readonly project: (key: unknown) => unknown[];
}

/**
 * How a partitioned Set or Dict is cut: the fields its `by` names, read by
 * path. An entry is a leading key field, or, as the last entry, a path through
 * first fields such as `at.day`; the SDK checks as much when the task is
 * defined, so the tuples ascend with the keys.
 *
 * @param keyType - The input's key type
 * @param by - The fields, as `e3.partition` names them
 * @param where - The input, for an error
 * @returns The cut
 * @throws {Error} When `by` names a field the key does not have.
 */
function cutOf(keyType: EastTypeValue, by: readonly string[], where: string): Cut {
  if (by.length === 0) return { types: [keyType], project: (key) => [key] };
  const paths = by.map((entry) => entry.split('.'));
  const types = paths.map((path) => path.reduce((level: EastTypeValue, name) => {
    const field = level.type === 'Struct' ? level.value.find((f) => f.name === name) : undefined;
    if (field === undefined) throw new Error(`${where}: \`by\` names '${path.join('.')}', and its key has no such field`);
    return field.type as EastTypeValue;
  }, keyType));
  return {
    types,
    project: (key) => paths.map((path) => path.reduce((level, name) => (level as Record<string, unknown>)[name], key)),
  };
}

/** The pieces of a task, and the input they were cut over. */
export interface PiecePlan {
  /** Each piece's input hashes, in piece order: an unmarked input as it is,
   *  and each partitioned input's piece of it. A single piece's are the
   *  task's input hashes themselves. */
  readonly pieces: string[][];
  /** The input the pieces were cut over, by its position in the task's
   *  inputs: the partitioned input that weighs the most. */
  readonly primary: number;
  /** What the primary weighs in the store, in bytes: its segments and its
   *  manifest. */
  readonly primaryBytes: number;
  /** The sizes the pieces were cut at: those the primary's weight gives, or
   *  the ones the caller fixed. A merge range aims for their target. */
  readonly sizes: PieceSizes;
  /** Each partitioned input as the planning opened it, by its position in the
   *  task's inputs: a caller that reads one again — a first run's estimate —
   *  takes it from here rather than decode its manifest again. */
  readonly opened: ReadonlyMap<number, DatasetSegments>;
}

/**
 * Plans the pieces of a task whose work is split over its inputs, and stores
 * each piece's inputs.
 *
 * @remarks
 * The primary is the partitioned input that weighs the most in the store, the
 * first listed of those that weigh the same, and every other partitioned input
 * is cut at the keys its pieces start at. So the pieces do not depend on the
 * order the inputs are listed in, and a small input listed first no longer
 * carries a large one whole into its few pieces. The primary's pieces are runs
 * of the segments its manifest names, at the sizes its weight gives
 * ({@link pieceSizes}) unless the caller fixes them. Nothing is decoded but a
 * segment where a `by` group or another input's split has to be found, and
 * each partitioned input's manifest, once, whatever the number of pieces: each
 * piece is stored from the manifest already decoded.
 *
 * Planning checks its signal between pieces: once it has aborted, no further
 * piece is stored, and the plan throws.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param inputs - The task's inputs, as its task object lists them
 * @param inputHashes - The input hashes, in the same order
 * @param sizes - The piece sizes, or the rule that gives them from the
 *   primary's stored bytes ({@link pieceSizes} by default)
 * @param options - `signal`, which stops the planning between pieces
 * @returns The pieces, the input they were cut over, and the sizes they were
 *   cut at
 * @throws {Error} When no input is partitioned, a partitioned input is not a
 *   stored collection, co-partitioned inputs are not all Sets or Dicts cut by
 *   fields of the same types, or a read fails.
 * @throws The signal's reason, once it has aborted.
 */
export async function planPieces(
  storage: StorageBackend,
  repo: string,
  inputs: readonly TaskInput[],
  inputHashes: readonly string[],
  sizes: PieceSizes | ((bytes: number) => PieceSizes) = pieceSizes,
  options: { readonly signal?: AbortSignal } = {},
): Promise<PiecePlan> {
  if (inputs.length !== inputHashes.length) {
    throw new Error(`the task reads ${inputs.length} inputs, and ${inputHashes.length} were given`);
  }
  if (inputs.some((input) => input.partition.type === 'some' && input.partition.value.type === 'each')) {
    throw new Error('an e3.forEach input is planned per item (planForEach), not cut into pieces');
  }
  const marked = inputs.flatMap((input, index) => input.partition.type === 'some' && input.partition.value.type === 'cut'
    ? [{ index, by: input.partition.value.value.by }]
    : []);
  if (marked.length === 0) throw new Error('no input is partitioned');

  // Every partitioned input's manifest says what it weighs, so each is opened —
  // all at once — before the primary is chosen. Of those that cannot be, the
  // first listed is named, whichever read fails first.
  const opened = await Promise.allSettled(marked.map(({ index }) => DatasetSegments.open(storage, repo, inputHashes[index]!)));
  const partitioned = marked.map(({ index, by }, i) => {
    const open = opened[i]!;
    if (open.status === 'rejected') {
      const err: unknown = open.reason;
      throw new Error(`partitioned input ${index + 1} is not a stored collection: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { index, by, input: open.value };
  });
  const first = partitioned.reduce((heaviest, next) => (next.input.bytes > heaviest.input.bytes ? next : heaviest));
  const segments = first.input;
  const cutAt = typeof sizes === 'function' ? sizes(segments.bytes) : sizes;
  const plan = (pieces: string[][]): PiecePlan => ({
    pieces, primary: first.index, primaryBytes: segments.bytes, sizes: cutAt,
    opened: new Map(partitioned.map(({ index, input }) => [index, input])),
  });
  const typeValue = segments.typeValue;
  const primary = segments.hash;
  const count = segments.segmentCount;
  const keyType = segmentKeyTypeOf(typeValue);
  if (keyType === null && (first.by.length > 0 || marked.length > 1)) {
    throw new Error(`partitioned input ${first.index + 1} is an Array, cut by position: it has no key for \`by\` to name or for other inputs to be cut at`);
  }
  const cut = keyType === null ? null : cutOf(keyType, first.by, `partitioned input ${first.index + 1}`);
  const compares = cut?.types.map((type) => compareFor(type) as (a: unknown, b: unknown) => number) ?? [];
  const compare = (a: unknown[], b: unknown[]): number => {
    for (let i = 0; i < compares.length; i++) {
      const c = compares[i]!(a[i], b[i]);
      if (c !== 0) return c;
    }
    return 0;
  };

  // Where a piece closed before segment `seg` ends, under a `by`: past the
  // group of the row before `seg`. Equal fences settle a segment without a
  // read, since every row between them is in their group.
  const groupEnd = cut === null || first.by.length === 0 ? undefined : async (seg: number): Promise<SplitPoint | null> => {
    const at = cut.project(await segments.fence(seg));
    const group = compare(cut.project(await segments.fence(seg - 1)), at) === 0 ? at : cut.project(await segments.lastKey(seg - 1));
    if (compare(group, at) !== 0) return { seg, offset: 0 };
    let s = seg;
    while (s + 1 < count && compare(cut.project(await segments.fence(s + 1)), group) === 0) s++;
    let offset = 0;
    for await (const row of decodeBeast2ElementsFor(typeValue)([await segments.segment(s)])) {
      if (compare(cut.project(typeValue.type === 'Dict' ? (row as [unknown, unknown])[0] : row), group) !== 0) return { seg: s, offset };
      offset++;
    }
    return s + 1 < count ? { seg: s + 1, offset: 0 } : null;
  };
  const starts = await pieceBoundaries(segments.manifest.entries, cutAt, groupEnd);
  if (starts.length === 1) return plan([[...inputHashes]]);
  const end: SplitPoint = { seg: count, offset: 0 };

  // Every other partitioned input splits where the primary's pieces start: at
  // its first row whose tuple reaches that of the piece's first row.
  const others: { index: number; input: DatasetSegments; starts: SplitPoint[] }[] = [];
  if (marked.length > 1) {
    const bounds: unknown[][] = [];
    for (const start of starts.slice(1)) {
      options.signal?.throwIfAborted();
      let key: unknown = await segments.fence(start.seg);
      if (start.offset > 0) {
        let row = 0;
        for await (const element of decodeBeast2ElementsFor(typeValue)([await segments.segment(start.seg)])) {
          if (row++ === start.offset) {
            key = typeValue.type === 'Dict' ? (element as [unknown, unknown])[0] : element;
            break;
          }
        }
      }
      bounds.push(cut!.project(key));
    }
    for (const { index, by, input } of partitioned) {
      if (index === first.index) continue;
      const inputKey = segmentKeyTypeOf(input.typeValue);
      if (inputKey === null) {
        throw new Error(`partitioned input ${index + 1} is an Array, cut by position, and inputs partitioned together are cut at the same keys`);
      }
      const inputCut = cutOf(inputKey, by, `partitioned input ${index + 1}`);
      if (inputCut.types.length !== cut!.types.length || inputCut.types.some((type, i) => !isTypeValueEqual(type, cut!.types[i]!))) {
        throw new Error(
          `partitioned input ${index + 1} is cut by (${inputCut.types.map((type) => printType(fromEastTypeValue(type))).join(', ')}) and partitioned input ${first.index + 1} by ` +
          `(${cut!.types.map((type) => printType(fromEastTypeValue(type))).join(', ')}): inputs partitioned together are cut by fields of the same types`
        );
      }
      const inputCount = input.segmentCount;
      const inputStarts: SplitPoint[] = [{ seg: 0, offset: 0 }];
      // The bounds ascend, so the search walks the input's fences once, and
      // reads a segment only when a bound falls inside it.
      let seg = 0;
      for (const bound of bounds) {
        if (inputCount === 0) {
          inputStarts.push({ seg: 0, offset: 0 });
          continue;
        }
        while (seg + 1 < inputCount && compare(inputCut.project(await input.fence(seg + 1)), bound) < 0) seg++;
        if (compare(inputCut.project(await input.fence(seg)), bound) >= 0) {
          inputStarts.push({ seg, offset: 0 });
          continue;
        }
        let offset = 0;
        let found = false;
        for await (const row of decodeBeast2ElementsFor(input.typeValue)([await input.segment(seg)])) {
          if (compare(inputCut.project(input.typeValue.type === 'Dict' ? (row as [unknown, unknown])[0] : row), bound) >= 0) {
            found = true;
            break;
          }
          offset++;
        }
        if (found) {
          inputStarts.push({ seg, offset });
        } else {
          inputStarts.push({ seg: seg + 1, offset: 0 });
          if (seg + 1 < inputCount) seg++;
        }
      }
      others.push({ index, input, starts: inputStarts });
    }
  }

  /** Rows `[start, end)` of segment `seg` of an input. */
  async function* rows(input: DatasetSegments, seg: number, start: number, stop: number): AsyncGenerator<unknown> {
    let row = 0;
    for await (const element of decodeBeast2ElementsFor(input.typeValue)([await input.segment(seg)])) {
      if (row >= stop) return;
      if (row >= start) yield element;
      row++;
    }
  }
  /** The rows of an input from `from` up to `to`: its whole segments by
   *  reference, from its manifest as decoded here, and the rows of a segment
   *  either end splits. */
  const sources = (input: DatasetSegments, hash: string, from: SplitPoint, to: SplitPoint): CollectionSource[] => {
    const list: CollectionSource[] = [];
    if (from.seg === to.seg) {
      if (from.offset < to.offset) list.push({ elements: rows(input, from.seg, from.offset, to.offset) });
      return list;
    }
    let whole = from.seg;
    if (from.offset > 0) {
      list.push({ elements: rows(input, from.seg, from.offset, Infinity) });
      whole++;
    }
    if (to.seg > whole) list.push({ stored: hash, from: whole, to: to.seg, manifest: input.manifest });
    if (to.offset > 0) list.push({ elements: rows(input, to.seg, 0, to.offset) });
    return list;
  };

  const pieces: string[][] = [];
  for (let p = 0; p < starts.length; p++) {
    options.signal?.throwIfAborted();
    const piece = [...inputHashes];
    piece[first.index] = await storeCollection(storage, repo, typeValue, sources(segments, primary, starts[p]!, starts[p + 1] ?? end));
    for (const other of others) {
      const to = other.starts[p + 1] ?? { seg: other.input.segmentCount, offset: 0 };
      piece[other.index] = await storeCollection(storage, repo, other.input.typeValue, sources(other.input, inputHashes[other.index]!, other.starts[p]!, to));
    }
    pieces.push(piece);
  }
  return plan(pieces);
}

/**
 * The most items an `e3.forEach` stream task may fan out over: protects against
 * accidental per-row fan-out on large tables that belong on `e3.partition`.
 */
export const MAX_FOR_EACH_UNITS = 1_000;

/** Max buffered encoded bytes before flushing a non-collection item write batch. */
const FOR_EACH_WRITE_BATCH_BYTES = 8 * 1024 * 1024;

/** The planned per-item units of an `e3.forEach` stream task. */
export interface ForEachPlan {
  /** Each item's input hashes, in order (Array index order; Set/Dict East key
   *  order): an unmarked input as it is, and the marked input's unwrapped
   *  element (`T` / `K`) or entry (`{ key: K, value: V }`). Empty when the
   *  collection is empty. */
  readonly items: string[][];
  /** Position of the `e3.forEach` input in the task's inputs. */
  readonly input: number;
  /** What the marked collection weighs in the store, in bytes: its segments
   *  and its manifest. */
  readonly inputBytes: number;
  /** The marked collection as the planning opened it. */
  readonly opened: DatasetSegments;
}

/** Options for {@link planForEach}. */
export interface PlanForEachOptions {
  /** Stops the planning between items once aborted. */
  readonly signal?: AbortSignal;
  /** The most items allowed (default {@link MAX_FOR_EACH_UNITS}). */
  readonly maxUnits?: number;
}

/**
 * Plans the per-item units of an `e3.forEach` stream task, storing each
 * unwrapped element (`Array<T>` → `T`, `Set<K>` → `K`) or entry
 * (`Dict<K, V>` → `{ key: K, value: V }`) in the object store.
 *
 * @remarks
 * Items whose unwrapped type is itself a collection (e.g. `Array<Array<Row>>`)
 * are written through {@link encodeDatasetBlob} as segmented manifests so large
 * inner collections stay bounded in memory. Non-collection items are encoded
 * and written in bounded batches via `writeMany`.
 *
 * Planning checks its signal between items: once it has aborted, no further
 * item is stored, and the plan throws.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param inputs - The task's inputs, as its task object lists them
 * @param inputHashes - The input hashes, in the same order
 * @param options - Optional abort signal and unit cap
 * @returns The planned per-item unit input lists and input metadata
 * @throws {Error} When no input is marked `each`, more than one is marked
 *   `each`, `each` is combined with `cut`, the marked input is not a stored
 *   collection, or its element count exceeds the cap.
 * @throws The signal's reason, once it has aborted.
 */
export async function planForEach(
  storage: StorageBackend,
  repo: string,
  inputs: readonly TaskInput[],
  inputHashes: readonly string[],
  options: PlanForEachOptions = {},
): Promise<ForEachPlan> {
  if (inputs.length !== inputHashes.length) {
    throw new Error(`the task reads ${inputs.length} inputs, and ${inputHashes.length} were given`);
  }
  const eachIndices = inputs.flatMap((input, index) => input.partition.type === 'some' && input.partition.value.type === 'each' ? [index] : []);
  if (eachIndices.length === 0) throw new Error('no input is marked with e3.forEach');
  if (eachIndices.length > 1) {
    throw new Error(`at most one input may be marked with e3.forEach, got ${eachIndices.length}`);
  }
  if (inputs.some((input) => input.partition.type === 'some' && input.partition.value.type === 'cut')) {
    throw new Error('cannot combine e3.forEach with e3.partition');
  }
  const index = eachIndices[0]!;
  let opened: DatasetSegments;
  try {
    opened = await DatasetSegments.open(storage, repo, inputHashes[index]!);
  } catch (err) {
    throw new Error(`forEach input ${index + 1} is not a stored collection: ${err instanceof Error ? err.message : String(err)}`);
  }
  const maxUnits = options.maxUnits ?? MAX_FOR_EACH_UNITS;
  if (opened.elementCount > maxUnits) {
    throw new Error(
      `forEach input ${index + 1} has ${opened.elementCount} items, exceeding the limit of ${maxUnits} — use e3.partition for large collections`
    );
  }
  const typeValue = opened.typeValue;
  let itemType: EastTypeValue;
  if (typeValue.type === 'Array' || typeValue.type === 'Set') {
    itemType = typeValue.value as EastTypeValue;
  } else if (typeValue.type === 'Dict') {
    const dict = typeValue.value as { key: EastTypeValue; value: EastTypeValue };
    itemType = toEastTypeValue(StructType({ key: fromEastTypeValue(dict.key), value: fromEastTypeValue(dict.value) }));
  } else {
    throw new Error(`forEach input ${index + 1} must be a collection (Array, Set or Dict), got ${typeValue.type}`);
  }

  const encodePlain = isCollectionRoot(itemType) ? null : encodeBeast2For(itemType);
  const decode = decodeBeast2ElementsFor(typeValue);
  const itemHashes: string[] = [];
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  const flushPending = async (): Promise<void> => {
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    pendingBytes = 0;
    const hashes = await storage.objects.writeMany(repo, batch);
    for (const hash of hashes) itemHashes.push(hash);
  };

  for (let seg = 0; seg < opened.segmentCount; seg++) {
    options.signal?.throwIfAborted();
    for await (const element of decode([await opened.segment(seg)])) {
      options.signal?.throwIfAborted();
      const item = typeValue.type === 'Dict'
        ? { key: (element as [unknown, unknown])[0], value: (element as [unknown, unknown])[1] }
        : element;
      if (encodePlain !== null) {
        const bytes = encodePlain(item);
        pending.push(bytes);
        pendingBytes += bytes.byteLength;
        if (pending.length >= SEGMENT_WRITE_BATCH || pendingBytes >= FOR_EACH_WRITE_BATCH_BYTES) {
          await flushPending();
        }
      } else {
        const blob = await encodeDatasetBlob(itemType, item, (objects) => storage.objects.writeMany(repo, objects));
        itemHashes.push(await storage.objects.write(repo, blob));
      }
    }
  }
  await flushPending();

  const items = itemHashes.map((hash) => {
    const unit = [...inputHashes];
    unit[index] = hash;
    return unit;
  });
  return { items, input: index, inputBytes: opened.bytes, opened };
}
