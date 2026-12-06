/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A dataset's reads in batches (#1351): several key searches of one
 * collection in one request (`findKeys`), the rows of several keys of a Dict
 * (the rows form) — or of the keys some runs of a record's index name (#1393)
 * — and the entries of several runs of a collection's rows (the runs form) —
 * each answered at one content hash, each reading every segment it touches
 * once, several at a time, through the decoded segments the API process keeps.
 *
 * A batch is a POST — its queries, keys or runs travel in the body — so no
 * cache between keeps its answer: a client's own caches serve a batch asked
 * again.
 *
 * A host whose requests have a time limit gives each batch a deadline
 * ({@link DatasetBatchLimits.deadline}, #1836), so it answers before the host
 * cuts it off, keeping what it walked.
 *
 * @packageDocumentation
 */

import {
  encodeBeast2For, fromEastTypeValue, isTypeValueEqual, none, printType, some, type EastTypeValue, type option,
} from '@elaraai/east';
import {
  BEAST2_CONTENT_TYPE, DATASET_BATCH_MAX, DatasetFindKeysAnswerType, datasetRowsType, treePathToRefPath, type TreePath,
} from '@elaraai/e3-types';
import { workspaceGetDatasetStatus, type DatasetSegments, type StorageBackend } from '@elaraai/e3-core/portable';
import { sendJsonError } from '../errors.js';
import {
  PAGE_BYTE_BUDGET_DEFAULT, PAGE_MAX_LIMIT, VirtualCompositeIndex, cachedSegments, collectionOf, corruptRefusal, elementsOf, indexOf,
  keysOf as readKeysOf, locateAllIn, openForRead, openIndexReader, openTarget, pageError, readDataset, reached, rowsByKey, searchTarget,
  type IndexReader, type RowSpan,
} from './dataset-reads.js';
import { compileKeySearch, keySearchMemo, type KeySearch, type KeySearchQuery, type Located } from './key-search.js';
import { comparators, decodedSegments, encoders, firstPassDeadline, parsers, readFence, rowUnder, segmentForKey } from './segments.js';

/** Cached BEAST2 encoder for `datasetRowsType(K, V)` keyed by the Dict's EastTypeValue object. */
const rowsEncoderCache = new WeakMap<EastTypeValue, (value: unknown) => Uint8Array>();

function rowsEncoderFor(dictTypeValue: EastTypeValue, keyType: EastTypeValue, rowType: EastTypeValue): (value: unknown) => Uint8Array {
  let encode = rowsEncoderCache.get(dictTypeValue);
  if (encode === undefined) {
    encode = encodeBeast2For(datasetRowsType(fromEastTypeValue(keyType), fromEastTypeValue(rowType))) as (value: unknown) => Uint8Array;
    rowsEncoderCache.set(dictTypeValue, encode);
  }
  return encode;
}

/**
 * The most queries, keys or runs one batch read takes — 10,000, a page's cap
 * ({@link PAGE_MAX_LIMIT}) — and the most bytes a batch read's beast2 body
 * holds, on the wire and once its frames are inflated: e3-types' own, declared
 * beside the request types and the decode (`decodeDatasetBatchBody`) that holds
 * a body to them, and named here for a host that takes the handlers' bounds
 * from this entry. The handlers hold a request handed to them as a value to the
 * first as well.
 */
export { DATASET_BATCH_BODY_MAX, DATASET_BATCH_MAX } from '@elaraai/e3-types';

/** Several key searches of one collection, for {@link findDatasetKeys}. */
export interface DatasetFindKeysRequest {
  /** The searches, each in exactly one form, answered in this order. */
  queries: readonly KeySearchQuery[];
  /** Search one of a record's indexes, every query alike; the record's own
   *  keys when absent. */
  index?: string;
  /** The content hash the searches are pinned to; a stale one is refused with
   *  409. The content the dataset holds now when absent. */
  hash?: string;
}

const encodeFindKeysAnswer = encodeBeast2For(DatasetFindKeysAnswerType);

/** One search's answer: as {@link findDatasetKey} answers it. */
export interface DatasetFindKeysResult {
  found: boolean;
  row: number;
  count: number;
}

/**
 * Answer several key searches of one collection in one request: each as
 * `findDatasetKey` answers it, in the order asked, at one content hash.
 *
 * @remarks
 * Every query's bounds are placed by a bisect of the manifest's fences, which
 * reads nothing; every segment a bound lands in is then read once for all of
 * them, several at a time, through the decoded segments the API process
 * keeps, and each bound's row is a binary search of its segment's keys. So a
 * window's searches decode its few segments, never a segment a search.
 *
 * Each distinct literal at each place of the key is parsed once for the whole
 * batch, so a window's searches, whose bounds share most of their texts, parse
 * each text once; a literal that does not parse is refused naming the first
 * query that holds it, as it is without the memo.
 *
 * Responds with beast2 of `DatasetFindKeysAnswerType` (e3-types): each query's
 * `{ found, row, count }`, in order. A batch of more than
 * {@link DATASET_BATCH_MAX} queries is refused, and so is any query a single
 * search would refuse, naming it by its place in the batch.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param workspace - Workspace name
 * @param treePath - The dataset's path
 * @param request - The queries, the index they search and the pin
 * @param limits - The deadline, past which the batch is answered 503
 *   `timed_out`, its searches answering all together or none
 * @returns The answers, or a JSON refusal
 */
export async function findDatasetKeys(
  storage: StorageBackend,
  repoPath: string,
  workspace: string,
  treePath: TreePath,
  request: DatasetFindKeysRequest,
  limits: DatasetBatchLimits = {},
): Promise<Response> {
  try {
    if (request.queries.length > DATASET_BATCH_MAX) {
      return pageError('bad_request', `A batch of key searches takes at most ${DATASET_BATCH_MAX} queries; this one has ${request.queries.length}`);
    }
    const dataset = await readDataset(storage, repoPath, workspace, treePath, request.hash, 'key search');
    if (dataset instanceof Response) return dataset;
    const target = await searchTarget(storage, repoPath, workspace, treePath, dataset, request.index);
    if (target instanceof Response) return target;

    // Each distinct literal at each place of the key is parsed once for the
    // whole batch: a window's searches share most of their bounds' texts.
    const memo = keySearchMemo();
    const searches: KeySearch[] = [];
    for (const [i, query] of request.queries.entries()) {
      const search = compileKeySearch(query, target, memo);
      if ('type' in search) return pageError(search.type, `query ${i}: ${search.message}`);
      searches.push(search);
    }

    const segments = await openTarget(storage, repoPath, target);
    if (segments instanceof Response) return segments;

    let located: Located[];
    try {
      located = await locateAllIn(storage, repoPath, segments, searches.flatMap((search) => search.bounds), limits.deadline);
    } catch (err) {
      return corruptRefusal(err, 'dataset_not_canonical');
    }
    const results: DatasetFindKeysResult[] = [];
    let at = 0;
    for (const search of searches) {
      results.push(search.answer(located.slice(at, at + search.bounds.length), segments.elementCount));
      at += search.bounds.length;
    }
    const body = encodeFindKeysAnswer(results.map(({ found, row, count }) => ({ found, row: BigInt(row), count: BigInt(count) })));
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': BEAST2_CONTENT_TYPE,
        'Cache-Control': 'no-store',
        'X-Content-SHA256': dataset.hash,
        'Content-Length': String(body.byteLength),
      },
    });
  } catch (err) {
    return sendJsonError(err);
  }
}

/**
 * The rows of a Dict a read asks for, for {@link getDatasetRows}: by their
 * keys, or by the keys the entries of some runs of a record's index name.
 */
export type DatasetRowsRequest = DatasetRowsByKeys | DatasetRowsByRuns;

/** The keys of a Dict whose rows a read asks for. */
export interface DatasetRowsByKeys {
  /** `.east` literals of the keys, answered in this order. */
  keys: readonly string[];
  /** The content hash the read is pinned to; a stale one is refused with 409. */
  hash?: string;
}

/**
 * The runs of a record's index whose entries' keys a read asks a Dict's rows
 * of (#1393): the server reads the keys from the index, so none travels — a
 * Schematic's details, read for the runs its area index's cells are.
 */
export interface DatasetRowsByRuns {
  /** The record, its index and its runs. */
  keysOf: DatasetRowsKeysOf;
  /** The content hash the Dict is pinned to; a stale one is refused with 409 `dataset_hash_mismatch`. */
  hash?: string;
}

/** The runs of one of a record's indexes, as {@link DatasetRowsByRuns} names them. */
export interface DatasetRowsKeysOf {
  /** The record's path, in the Dict's workspace. */
  path: TreePath;
  /** The index the runs are rows of: one whose entries each name one of the record's keys, of the Dict's key type. */
  index: string;
  /** The runs, `[row, count]`: ascending, disjoint, each inside the index — at most {@link DATASET_BATCH_MAX}. */
  runs: readonly (readonly [number, number])[];
  /**
   * The record's content hash the runs are positions at. Required: a run means
   * nothing at another state, so a stale one is refused with 409
   * `runs_hash_mismatch`, naming the content the record holds now.
   */
  hash: string;
}

/** Server-side limits for the batch reads. */
export interface DatasetBatchLimits {
  /** The byte budget an answer's rows are clamped to (default
   *  {@link PAGE_BYTE_BUDGET_DEFAULT}). */
  byteBudget?: number;
  /**
   * When the read stops reading, on `Date.now()`'s clock (#1836): a host whose
   * requests have a time limit gives one under it. Past it no segment read
   * starts: a read of rows or of runs answers the entries the segments it read
   * reach, as a page's bounds cut it, and is asked again for the rest; a key
   * search, a membership read or a placement that needs a segment it left
   * unread, or a read that reached no entry, answers 503 `timed_out`, and is
   * asked again, whole or in parts — the paged runtime asks a batch of key
   * searches again in halves (#1838). Either makes progress: what a read walked
   * is kept with the decoded segments, answered or timed out, and a segment
   * kept is answered from whatever the time, since it costs no read. A read of
   * two collections — a joined read of runs, a read of rows
   * by runs — gives the first half the time it has left. Past the deadline the
   * read still lands the segment reads it started — at most eight
   * (`SEGMENT_READ_CONCURRENCY`), each one store read and one walk — and
   * answers from them. Unset, the read reads all it is asked, as it always has.
   */
  deadline?: number;
}

/**
 * Read the rows a Dict holds under several keys in one request: each key's
 * row, or its absence, and its position in the Dict's canonical order, in the
 * order asked, as beast2 of `datasetRowsType(K, V)`. The keys are the
 * request's own (`keys`), or those the entries of some runs of one of a
 * record's indexes name, in the runs' order (`keysOf`, #1393).
 *
 * @remarks
 * Each key is placed in the segment that can hold it by a bisect of the
 * manifest's fences, which reads nothing, and every such segment is read once,
 * several at a time, through the decoded segments the API process keeps, and
 * searched by bisection. A position is the same row space a page's element
 * windows address: a key the Dict holds is at its row's, and one it does not
 * at the one it would take — what a search by the key answers.
 *
 * Read by runs, the keys never travel: the runs' entries are read from the
 * index's segments, each touched once, as a read of the runs reads them, and
 * each entry's key is looked up as a key asked would be — so a reader that
 * holds a window of an index reads another record's rows for it by the runs it
 * already has. The runs are pinned to the record's content apart from the
 * Dict's: a stale one is refused 409 `runs_hash_mismatch`, naming the content
 * the record holds now (`X-Content-SHA256`), so a client knows which of the
 * two moved. The index's entries must name the record's keys — a summary's
 * name none — and the record's key type must be the Dict's, East deciding.
 *
 * The answer is held to the page byte budget, by the Dict's average row size —
 * and, read by runs, to a page's {@link PAGE_MAX_LIMIT} entries: past it, the
 * answer covers the keys it reached, in order, and says how many
 * (`X-Page-Count`, and of how many the runs hold, `X-Run-Entries`); the client
 * asks again for the rest. A deadline cuts it the same way, at the first key
 * whose segment it left unread (#1836); read by runs, the entries are given
 * half the time it has left and the rows the rest. A batch of more than
 * {@link DATASET_BATCH_MAX} keys or runs is refused, and so is a key that is
 * not a literal of the Dict's key type, naming it by its place, and runs that
 * are not ascending, disjoint and inside the index.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param workspace - Workspace name
 * @param treePath - The dataset's path: a Dict, or a record
 * @param request - The keys, or the runs that name them, and the pin
 * @param limits - The byte budget, and the deadline
 * @returns The rows, or a JSON refusal
 */
export async function getDatasetRows(
  storage: StorageBackend,
  repoPath: string,
  workspace: string,
  treePath: TreePath,
  request: DatasetRowsRequest,
  limits: DatasetBatchLimits = {},
): Promise<Response> {
  try {
    if ('keysOf' in request) return await rowsOfRuns(storage, repoPath, workspace, treePath, request, limits);
    if (request.keys.length > DATASET_BATCH_MAX) {
      return pageError('bad_request', `A read of rows by key takes at most ${DATASET_BATCH_MAX} keys; this one has ${request.keys.length}`);
    }
    const dataset = await readDataset(storage, repoPath, workspace, treePath, request.hash, 'a read of rows by key');
    if (dataset instanceof Response) return dataset;
    if (dataset.typeValue.type !== 'Dict') {
      return pageError('dataset_not_searchable', `A read of rows by key addresses a Dict; this dataset holds ${dataset.typeValue.type}`);
    }
    const { key: keyType, value: rowType } = dataset.typeValue.value as { key: EastTypeValue; value: EastTypeValue };
    const parse = parsers(keyType);
    const keys: unknown[] = [];
    for (const [i, literal] of request.keys.entries()) {
      const parsed = parse(literal);
      if (!parsed.success) return pageError('key_parse_error', `key ${i}: ${parsed.error}`);
      keys.push(parsed.value);
    }

    const segments = await openForRead(storage, repoPath, dataset.hash, dataset.size);
    if (segments instanceof Response) return segments;

    // The rows' share of the budget, by the Dict's average row size.
    const byteBudget = limits.byteBudget ?? PAGE_BYTE_BUDGET_DEFAULT;
    const avgBytes = segments.elementCount > 0 ? segments.bytes / segments.elementCount : 1;
    const limit = Math.min(keys.length, Math.max(1, Math.floor(byteBudget / Math.max(1, avgBytes))));
    const asked = keys.slice(0, limit);

    let answers: { key: unknown; row: option<unknown>; position: bigint }[];
    try {
      answers = await rowsAt(storage, repoPath, segments, asked, keyType, limits.deadline);
    } catch (err) {
      return corruptRefusal(err, 'dataset_not_canonical');
    }

    const body = rowsEncoderFor(dataset.typeValue, keyType, rowType)(answers);
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': BEAST2_CONTENT_TYPE,
        'Cache-Control': 'no-store',
        'X-Content-SHA256': dataset.hash,
        'X-Total-Elements': String(segments.elementCount),
        'X-Page-Count': String(answers.length),
        'Content-Length': String(body.byteLength),
      },
    });
  } catch (err) {
    return sendJsonError(err);
  }
}

/** A Dict's rows under the keys the entries of some runs of a record's index name: {@link getDatasetRows}'s runs form. */
async function rowsOfRuns(
  storage: StorageBackend,
  repoPath: string,
  workspace: string,
  treePath: TreePath,
  request: DatasetRowsByRuns,
  limits: DatasetBatchLimits,
): Promise<Response> {
  const { keysOf } = request;
  if (keysOf.runs.length > DATASET_BATCH_MAX) {
    return pageError('bad_request', `A read of rows by runs takes at most ${DATASET_BATCH_MAX} runs; this one has ${keysOf.runs.length}`);
  }
  if (keysOf.path.length === 0) {
    return pageError('bad_request', 'A read of rows by runs names the record its runs are of: keysOf\'s path is empty');
  }
  const dataset = await readDataset(storage, repoPath, workspace, treePath, request.hash, 'a read of rows by key');
  if (dataset instanceof Response) return dataset;
  if (dataset.typeValue.type !== 'Dict') {
    return pageError('dataset_not_searchable', `A read of rows by key addresses a Dict; this dataset holds ${dataset.typeValue.type}`);
  }
  const { key: keyType, value: rowType } = dataset.typeValue.value as { key: EastTypeValue; value: EastTypeValue };

  // The record the runs are positions in, pinned apart from the Dict: refused in its own words, so a client knows which moved.
  const refPath = treePathToRefPath(keysOf.path);
  const status = await workspaceGetDatasetStatus(storage, repoPath, workspace, keysOf.path);
  const held = status.refType === 'unassigned' || status.refType === 'null' ? null : status.hash ?? null;
  if (held !== keysOf.hash) {
    return pageError('runs_hash_mismatch',
      `Dataset '${refPath}' content is ${held ?? 'no value'}, not ${keysOf.hash}: the runs are positions at content it no longer holds — refetch its status and read its runs again`,
      409, held === null ? undefined : { 'X-Content-SHA256': held });
  }
  const resolved = await indexOf(storage, repoPath, workspace, keysOf.path, keysOf.hash, keysOf.index);
  if (resolved instanceof Response) return resolved;
  if (resolved.summary) {
    return pageError('bad_request',
      `index '${keysOf.index}' of '${refPath}' is a summary: each entry stands for every row of its key and names none to read the rows of`);
  }
  const recordKeyType = (resolved.primaryType.value as { key: EastTypeValue }).key;
  if (!isTypeValueEqual(recordKeyType, keyType)) {
    return pageError('bad_request',
      `index '${keysOf.index}' of '${refPath}' names keys of ${printType(fromEastTypeValue(recordKeyType))}, and this Dict's keys are ${printType(fromEastTypeValue(keyType))}`);
  }
  let index: IndexReader;
  try {
    index = await openIndexReader(storage, repoPath, resolved);
  } catch (err) {
    return corruptRefusal(err, 'dataset_not_canonical');
  }
  const refused = runsRefusal(keysOf.runs, index.elementCount);
  if (refused !== undefined) return pageError('bad_request', refused);
  const entries = keysOf.runs.reduce((sum, [, count]) => sum + count, 0);

  const segments = await openForRead(storage, repoPath, dataset.hash, dataset.size);
  if (segments instanceof Response) return segments;

  // A page's bounds: its entries, and the rows' share of the budget by the Dict's average row size.
  const byteBudget = limits.byteBudget ?? PAGE_BYTE_BUDGET_DEFAULT;
  const avgBytes = segments.elementCount > 0 ? segments.bytes / segments.elementCount : 1;
  const limit = Math.max(1, Math.min(PAGE_MAX_LIMIT, Math.floor(byteBudget / Math.max(1, avgBytes))));
  const spans: RowSpan[] = [];
  let room = limit;
  for (const [row, count] of keysOf.runs) {
    if (room === 0) break;
    const taken = Math.min(count, room);
    spans.push({ from: row, to: row + taken });
    room -= taken;
  }

  let answers: { key: unknown; row: option<unknown>; position: bigint }[];
  try {
    // The entries take half the time left, so the rows they name have the rest; keys alone are decoded from the index.
    const entryKeys = await readKeysOf(storage, repoPath, index, spans, firstPassDeadline(limits.deadline)) as { ik: unknown; k: unknown }[];
    answers = await rowsAt(storage, repoPath, segments, entryKeys.map((entry) => entry.k), keyType, limits.deadline);
  } catch (err) {
    return corruptRefusal(err, 'dataset_not_canonical');
  }

  const body = rowsEncoderFor(dataset.typeValue, keyType, rowType)(answers);
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': BEAST2_CONTENT_TYPE,
      'Cache-Control': 'no-store',
      'X-Content-SHA256': dataset.hash,
      'X-Total-Elements': String(segments.elementCount),
      'X-Page-Count': String(answers.length),
      'X-Run-Entries': String(entries),
      'Content-Length': String(body.byteLength),
    },
  });
}

/** Each key's row, or its absence, and its position, from the segments that
 *  can hold the keys, each read once: under a deadline, those of the first keys
 *  the segments read reach, at least one, else a `DeadlinePassedError`. */
async function rowsAt(
  storage: StorageBackend, repoPath: string, segments: DatasetSegments, keys: readonly unknown[], keyType: EastTypeValue,
  deadline: number | undefined,
): Promise<{ key: unknown; row: option<unknown>; position: bigint }[]> {
  if (keys.length === 0) return [];
  if (segments.segmentCount === 0) return keys.map((key) => ({ key, row: none, position: 0n }));
  const cmp = comparators(keyType);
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
  const decoded = needed.length === 0 ? new Map() : await decodedSegments(storage, repoPath, segments, needed, deadline);
  const answers: { key: unknown; row: option<unknown>; position: bigint }[] = [];
  for (const [i, key] of keys.entries()) {
    const owner = owners[i]!;
    if (owner < 0) {
      answers.push({ key, row: none, position: 0n });
      continue;
    }
    const segment = decoded.get(owner);
    if (segment === undefined) return reached(answers, 'key');
    const base = owner === 0 ? 0 : segments.cumulative[owner - 1]!;
    // A key past the segment's last sits where the next segment begins.
    const { at, pair } = rowUnder(segment, cmp, key);
    answers.push(pair === undefined
      ? { key, row: none, position: BigInt(base + at) }
      : { key: pair[0], row: some(pair[1]), position: BigInt(base + at) });
  }
  return answers;
}

/**
 * Why a batch's runs are not runs of a collection's rows, or `undefined` when
 * they are: each `[row, count]` a row at least 0 and a count at least 1,
 * ascending and disjoint, and each inside the collection.
 *
 * @param runs - The runs, as a batch names them
 * @param total - The collection's row count
 * @returns The refusal's words, naming the run by its place, or `undefined`
 */
export function runsRefusal(runs: readonly (readonly [number, number])[], total: number): string | undefined {
  let end = 0;
  for (const [i, [row, count]] of runs.entries()) {
    if (!Number.isSafeInteger(row) || !Number.isSafeInteger(count) || row < 0 || count < 1) {
      return `run ${i} is [${row}, ${count}]: a run is a row at least 0 and a count at least 1`;
    }
    if (row < end) return `run ${i} starts at row ${row}, before the run before it ends (${end}): runs are ascending and disjoint`;
    if (row + count > total) return `run ${i} ends at row ${row + count}, past the collection's ${total} rows`;
    end = row + count;
  }
  return undefined;
}

/** Several runs of a collection's rows, for {@link getDatasetRuns}. */
export interface DatasetRunsRequest {
  /** The runs, `[row, count]`: ascending, disjoint, each inside the
   *  collection, as a narrowing's resolved runs are. */
  runs: readonly (readonly [number, number])[];
  /** The content hash the runs are positions at. Required: a run means
   *  nothing at another state, so a stale one is refused with 409. */
  hash: string;
  /** The runs are rows of one of a record's indexes, read as an index page
   *  reads them; the dataset's own rows when absent. */
  index?: string;
  /** With {@link index}: fill each entry's `row` from the primary. */
  join?: boolean;
}

/**
 * Read the entries of several runs of a collection's rows in one request, in
 * order, as one window: of an index, the window an index page answers
 * (`Array<{ik, key, value, row}>`); of the dataset itself, a value of its own
 * type holding exactly the runs' rows.
 *
 * @remarks
 * The runs' rows are placed in their segments by the manifest's counts, which
 * reads nothing, and every segment they touch is read once, several at a time,
 * through the decoded segments the API process keeps; a joined read places
 * each row's key in its primary segment by the primary's fences, and reads
 * each such segment once.
 *
 * The answer is held to a page's bounds — {@link PAGE_MAX_LIMIT} entries, and
 * the page byte budget by the average entry (and, joined, row) size: past
 * them, it holds the entries it completed, in order, and says how many
 * (`X-Page-Count`) of how many the runs hold (`X-Run-Entries`). The client asks
 * again for the rest, the runs it named less the entries it has. A deadline
 * cuts it the same way, at the first entry whose segment — or, joined, whose
 * row's — it left unread (#1836); joined, the entries are given half the time
 * it has left and the rows the rest. Runs that are not ascending, disjoint and
 * inside the collection are refused, as are more than
 * {@link DATASET_BATCH_MAX} of them.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param workspace - Workspace name
 * @param treePath - The dataset's path
 * @param request - The runs, the pin, and the index read through
 * @param limits - The byte budget, and the deadline
 * @returns The window, or a JSON refusal
 */
export async function getDatasetRuns(
  storage: StorageBackend,
  repoPath: string,
  workspace: string,
  treePath: TreePath,
  request: DatasetRunsRequest,
  limits: DatasetBatchLimits = {},
): Promise<Response> {
  try {
    if (request.runs.length > DATASET_BATCH_MAX) {
      return pageError('bad_request', `A read of runs takes at most ${DATASET_BATCH_MAX} runs; this one has ${request.runs.length}`);
    }
    if (request.join === true && request.index === undefined) {
      return pageError('bad_request', 'join fills an index entry\'s row from the record: name the index the runs are rows of');
    }
    const dataset = await readDataset(storage, repoPath, workspace, treePath, request.hash, 'a read of runs');
    if (dataset instanceof Response) return dataset;
    const kind = dataset.typeValue.type;
    if (kind !== 'Array' && kind !== 'Set' && kind !== 'Dict') {
      return pageError('dataset_not_pageable', `Paged reads address Array, Set or Dict datasets; this dataset holds ${kind}`);
    }

    const resolved = request.index === undefined ? undefined
      : await indexOf(storage, repoPath, workspace, treePath, dataset.hash, request.index, request.join === true);
    if (resolved instanceof Response) return resolved;
    let collection: IndexReader | Response;
    let primary: DatasetSegments | null;
    try {
      [collection, primary] = resolved === undefined
        ? [await openForRead(storage, repoPath, dataset.hash, dataset.size), null]
        : request.join === true
          ? await Promise.all([
            openIndexReader(storage, repoPath, resolved),
            cachedSegments(storage, repoPath, resolved.primary),
          ])
          : [await openIndexReader(storage, repoPath, resolved), null];
    } catch (err) {
      return corruptRefusal(err, 'dataset_not_canonical');
    }
    if (collection instanceof Response) return collection;

    const total = collection.elementCount;
    const refused = runsRefusal(request.runs, total);
    if (refused !== undefined) return pageError('bad_request', refused);
    const entries = request.runs.reduce((sum, [, count]) => sum + count, 0);

    // A page's bounds: the entries' share of the budget by their average
    // size, and a joined read's by the record's rows' too.
    const byteBudget = limits.byteBudget ?? PAGE_BYTE_BUDGET_DEFAULT;
    const perEntry = (primary !== null && primary.elementCount > 0 ? primary.bytes / primary.elementCount : 0)
      + (total > 0 ? collection.bytes / total : 1);
    const limit = Math.max(1, Math.min(PAGE_MAX_LIMIT, Math.floor(byteBudget / Math.max(1, perEntry))));
    const spans: RowSpan[] = [];
    let room = limit;
    for (const [row, count] of request.runs) {
      if (room === 0) break;
      const taken = Math.min(count, room);
      spans.push({ from: row, to: row + taken });
      room -= taken;
    }

    let windowValue: unknown;
    let answered: number;
    let windowType: EastTypeValue;
    try {
      // A joined read's entries take half the time left, so the rows they name have the rest.
      const readDeadline = primary === null ? limits.deadline : firstPassDeadline(limits.deadline);
      const elements = await elementsOf(storage, repoPath, collection, spans,
        collection instanceof VirtualCompositeIndex
          ? { deadline: readDeadline, byteBudget, partialOnDeadline: true }
          : readDeadline);
      answered = elements.length;
      if (resolved === undefined) {
        windowValue = collectionOf(dataset.typeValue, elements);
        windowType = dataset.typeValue;
      } else {
        const pairs = elements as [{ ik: unknown; k: unknown }, unknown][];
        const rows = primary !== null
          ? await rowsByKey(storage, repoPath, primary, pairs.map(([entry]) => entry.k), limits.deadline)
          : pairs.map((): option<unknown> => none);
        // Under a deadline the record's rows may reach fewer of the entries than the index's segments did.
        answered = rows.length;
        windowValue = pairs.slice(0, answered).map(([entry, value], i) => ({ ik: entry.ik, key: entry.k, value, row: rows[i]! }));
        windowType = resolved.windowType;
      }
    } catch (err) {
      return corruptRefusal(err, 'dataset_not_canonical');
    }

    const body = encoders(windowType)(windowValue);
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': BEAST2_CONTENT_TYPE,
        'Cache-Control': 'no-store',
        'X-Content-SHA256': dataset.hash,
        'X-Total-Elements': String(total),
        'X-Page-Count': String(answered),
        'X-Run-Entries': String(entries),
        ...(request.index !== undefined && { 'X-Window-Index': request.index }),
        ...(request.join === true && { 'X-Window-Joined': 'true' }),
        'Content-Length': String(body.byteLength),
      },
    });
  } catch (err) {
    return sendJsonError(err);
  }
}
