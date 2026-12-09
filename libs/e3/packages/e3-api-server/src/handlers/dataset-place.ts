/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Where a narrowing's rows sit in a record (#1349), from the narrowing's runs
 * of one of the record's indexes, as a record Slice resolves them:
 *
 * - `place`: how many of the runs' entries each record segment holds — read
 *   from the index's own segments, each entry's row placed in its record
 *   segment by the record's fences, which its manifest carries, so no record
 *   segment is read;
 * - `within`: which of some index entries the runs hold — each run a stretch
 *   of the index's rows, so an entry is in it when it falls between the run's
 *   first and last entries in the index's order, and only those boundary
 *   entries are read, at most two index segments a run.
 *
 * Neither evaluates anything over a row: the index holds what its maintained
 * key functions emitted, and both reads use only that. Each reads every segment
 * it touches once, through the decoded segments the API process keeps.
 *
 * @packageDocumentation
 */

import { encodeBeast2For, segmentKeyTypeOf, type EastTypeValue } from '@elaraai/east';
import {
  BEAST2_CONTENT_TYPE, DatasetPlaceAnswerType, DatasetWithinAnswerType, treePathToRefPath, type TreePath,
} from '@elaraai/e3-types';
import type { DatasetSegments, StorageBackend } from '@elaraai/e3-core/portable';
import { sendJsonError } from '../errors.js';
import { DATASET_BATCH_MAX, runsRefusal, type DatasetBatchLimits } from './dataset-batches.js';
import {
  PAGE_BYTE_BUDGET_DEFAULT, PAGE_MAX_LIMIT, cachedSegments, corruptRefusal, indexOf, keysOf, openIndexReader, pageError, readDataset,
  type IndexReader, type RowSpan,
} from './dataset-reads.js';
import { comparators, DeadlinePassedError, parsers, SegmentCorruptError, segmentForKey } from './segments.js';

const encodePlacement = encodeBeast2For(DatasetPlaceAnswerType);
const encodeWithin = encodeBeast2For(DatasetWithinAnswerType);

/** What a placement places, for {@link placeDatasetRuns}. */
export interface DatasetPlaceRequest {
  /** The index the runs are rows of. */
  index: string;
  /** The narrowing's runs of the index's rows, `[row, count]`: ascending,
   *  disjoint, each inside the index — at most {@link DATASET_BATCH_MAX}. */
  runs: readonly (readonly [number, number])[];
  /** The runs' first entry the placement places, counting through them as one
   *  sequence (0 when absent). */
  offset?: number;
  /** How many of the runs' entries it places at most; a page's bounds clamp it. */
  limit?: number;
  /** The record's content hash the runs are positions at: a stale one is
   *  refused with 409. */
  hash: string;
}

/** A record segment a placement's entries fall in. */
export interface DatasetPlacedSegment {
  /** The segment's number in the record's manifest. */
  segment: number;
  /** Its first row in the record's order. */
  offset: number;
  /** How many rows it holds. */
  count: number;
  /** How many of the placement's entries it holds. */
  rows: number;
}

/**
 * Place a window of a narrowing's runs in a record: how many of the window's
 * entries each record segment holds.
 *
 * @remarks
 * The window's entries are read from the index's own segments, with no join,
 * as a covering index page reads them, and each entry's row — its primary key,
 * `k` — is placed in the record segment that holds it by a bisect of the
 * record's fences, which come with its manifest: no record segment is read.
 *
 * The window is a page's at most: {@link PAGE_MAX_LIMIT} entries, and the page
 * byte budget by the index's average entry. Responds with beast2 of
 * `DatasetPlaceAnswerType` (e3-types), `{ segments: [{ segment, offset, count,
 * rows }], placed }`, the segments in
 * the record's order and only those that hold some of the window's entries,
 * `placed` how many entries it places: the caller asks again from `offset +
 * placed`. So `placed` is the window a page's bounds give, which a caller
 * sizes its next windows by, and a deadline never cuts it short: a window with
 * an index segment the deadline left unread is answered 503 `timed_out`, and
 * asked again whole (#1836). A record Slice's runs name each row once, so a
 * segment's rows over every window add up to the narrowing's rows in it. A
 * summary index is refused 400, naming it: its entries stand for many rows and
 * name none to place.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param workspace - Workspace name
 * @param treePath - The record's path
 * @param request - The index, its runs, the window and the pin
 * @param limits - The byte budget, and the deadline, past which the window
 *   is answered 503 `timed_out`, placed whole or not at all
 * @returns The placement, or a JSON refusal
 */
export async function placeDatasetRuns(
  storage: StorageBackend,
  repoPath: string,
  workspace: string,
  treePath: TreePath,
  request: DatasetPlaceRequest,
  limits: DatasetBatchLimits = {},
): Promise<Response> {
  try {
    if (request.runs.length > DATASET_BATCH_MAX) {
      return pageError('bad_request', `A placement takes at most ${DATASET_BATCH_MAX} runs; this one has ${request.runs.length}`);
    }
    const offset = request.offset ?? 0;
    const limit = request.limit ?? PAGE_MAX_LIMIT;
    if (!Number.isSafeInteger(offset) || offset < 0) return pageError('bad_request', `offset ${offset} is not a row at least 0`);
    if (!Number.isSafeInteger(limit) || limit < 0) return pageError('bad_request', `limit ${limit} is not a count at least 0`);
    const opened = await openIndexed(storage, repoPath, workspace, treePath, request.index, request.hash, 'a placement of runs',
      'to place in a record segment', true);
    if (opened instanceof Response) return opened;
    const { hash, index } = opened;
    const primary = opened.primary!;
    const refused = runsRefusal(request.runs, index.elementCount);
    if (refused !== undefined) return pageError('bad_request', refused);
    const entries = request.runs.reduce((sum, [, count]) => sum + count, 0);

    // A covering index page's bounds: the hard cap, and the byte budget by the
    // index's average entry.
    const byteBudget = limits.byteBudget ?? PAGE_BYTE_BUDGET_DEFAULT;
    const perEntry = index.elementCount > 0 ? index.bytes / index.elementCount : 1;
    const bound = Math.max(1, Math.min(PAGE_MAX_LIMIT, Math.floor(byteBudget / Math.max(1, perEntry))));
    const wanted = Math.max(0, Math.min(limit, bound, entries - offset));

    let segments: DatasetPlacedSegment[];
    let placed: number;
    try {
      if (wanted === 0) {
        segments = [];
        placed = 0;
      } else {
        const entryKeys = await keysOf(storage, repoPath, index, windowSpans(request.runs, offset, wanted),
          { deadline: limits.deadline, partialOnDeadline: false }) as { k: unknown }[];
        // A window is placed whole: a caller sizes its next windows by `placed`.
        if (entryKeys.length < wanted) {
          throw new DeadlinePassedError(`the deadline passed with ${wanted - entryKeys.length} of the window's ${wanted} entries unread`);
        }
        placed = entryKeys.length;
        if (placed > 0 && primary.segmentCount === 0) {
          throw new SegmentCorruptError('beast2 v5: record primary has no segments for non-empty index');
        }
        const held = new Map<number, number>();
        for (const entry of entryKeys) {
          const segment = segmentForKey(primary, entry.k);
          held.set(segment, (held.get(segment) ?? 0) + 1);
        }
        segments = [...held].sort((a, b) => a[0] - b[0]).map(([segment, rows]) => ({
          segment,
          offset: segment === 0 ? 0 : primary.cumulative[segment - 1]!,
          count: primary.counts[segment]!,
          rows,
        }));
      }
    } catch (err) {
      return corruptRefusal(err, 'dataset_not_canonical');
    }
    const body = encodePlacement({
      segments: segments.map((each) => ({
        segment: BigInt(each.segment), offset: BigInt(each.offset), count: BigInt(each.count), rows: BigInt(each.rows),
      })),
      placed: BigInt(placed),
    });
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': BEAST2_CONTENT_TYPE,
        'Cache-Control': 'no-store',
        'X-Content-SHA256': hash,
        'X-Total-Elements': String(primary.elementCount),
        'X-Run-Entries': String(entries),
        'Content-Length': String(body.byteLength),
      },
    });
  } catch (err) {
    return sendJsonError(err);
  }
}

/** What a membership read asks, for {@link withinDatasetRuns}. */
export interface DatasetWithinRequest {
  /** The index the runs are rows of. */
  index: string;
  /** The narrowing's runs of the index's rows, `[row, count]`: ascending,
   *  disjoint, each inside the index — at most {@link DATASET_BATCH_MAX}. */
  runs: readonly (readonly [number, number])[];
  /** `.east` literals of index entries' keys, `(ik=…, k=…)` — each row's
   *  maintained index key beside its primary key — answered in this order: at
   *  most {@link DATASET_BATCH_MAX}. */
  keys: readonly string[];
  /** The record's content hash the runs are positions at: a stale one is
   *  refused with 409. */
  hash: string;
}

/**
 * Answer which of some index entries a narrowing's runs hold: for each entry
 * key, whether it lies in one of the runs.
 *
 * @remarks
 * Each run is a contiguous stretch of the index's rows, so an entry lies in it
 * when it falls between the run's first and last entries in the index's
 * order. Only those boundary entries are read — at most two index segments a
 * run — and every key is placed among them by the index entry key's
 * comparator: nothing else is decoded, and nothing is evaluated over a row. A
 * row is in the narrowing when any of its entries is.
 *
 * Responds with beast2 of `DatasetWithinAnswerType` (e3-types), whether each
 * key lies in one of the runs, one a key, in order. More than
 * {@link DATASET_BATCH_MAX} keys or runs, runs that are not ascending, disjoint
 * and inside the index, and a key that is not a literal of the index's entry
 * key type are refused, naming what is wrong — and so is a summary index, whose
 * entries stand for many rows and name none whose membership to answer.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param workspace - Workspace name
 * @param treePath - The record's path
 * @param request - The index, its runs, the entry keys and the pin
 * @param limits - The deadline, past which the read is answered 503
 *   `timed_out`, since every key's answer needs every run's bounds
 * @returns The answers, or a JSON refusal
 */
export async function withinDatasetRuns(
  storage: StorageBackend,
  repoPath: string,
  workspace: string,
  treePath: TreePath,
  request: DatasetWithinRequest,
  limits: DatasetBatchLimits = {},
): Promise<Response> {
  try {
    if (request.runs.length > DATASET_BATCH_MAX) {
      return pageError('bad_request', `A membership read takes at most ${DATASET_BATCH_MAX} runs; this one has ${request.runs.length}`);
    }
    if (request.keys.length > DATASET_BATCH_MAX) {
      return pageError('bad_request', `A membership read takes at most ${DATASET_BATCH_MAX} keys; this one has ${request.keys.length}`);
    }
    const opened = await openIndexed(storage, repoPath, workspace, treePath, request.index, request.hash, 'a membership read',
      'to answer whether a narrowing holds it', false);
    if (opened instanceof Response) return opened;
    const { hash, index, entryKeyType } = opened;
    const refused = runsRefusal(request.runs, index.elementCount);
    if (refused !== undefined) return pageError('bad_request', refused);
    const parse = parsers(entryKeyType);
    const keys: unknown[] = [];
    for (const [i, literal] of request.keys.entries()) {
      const parsed = parse(literal);
      if (!parsed.success) return pageError('key_parse_error', `key ${i}: ${parsed.error}`);
      keys.push(parsed.value);
    }

    let within: boolean[];
    try {
      if (keys.length === 0 || request.runs.length === 0) {
        within = keys.map(() => false);
      } else {
        // Each run's first and last entries, every segment they lie in read once (keys only, never covering projections).
        const spans: RowSpan[] = request.runs.flatMap(([row, count]) =>
          count === 1 ? [{ from: row, to: row + 1 }] : [{ from: row, to: row + 1 }, { from: row + count - 1, to: row + count }]);
        const bounds = await keysOf(storage, repoPath, index, spans, { deadline: limits.deadline, partialOnDeadline: false });
        if (bounds.length < spans.length) {
          throw new DeadlinePassedError(`the deadline passed with ${spans.length - bounds.length} of the runs' ${spans.length} bounds unread`);
        }
        const firsts: unknown[] = [];
        const lasts: unknown[] = [];
        let at = 0;
        for (const [, count] of request.runs) {
          firsts.push(bounds[at]);
          lasts.push(bounds[count === 1 ? at : at + 1]);
          at += count === 1 ? 1 : 2;
        }
        const cmp = comparators(entryKeyType);
        within = keys.map((key) => {
          // The last run starting at or before the key, then whether it reaches it.
          let lo = 0;
          let hi = firsts.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (cmp(firsts[mid], key) <= 0) lo = mid + 1;
            else hi = mid;
          }
          return lo > 0 && cmp(key, lasts[lo - 1]) <= 0;
        });
      }
    } catch (err) {
      return corruptRefusal(err, 'dataset_not_canonical');
    }
    const body = encodeWithin(within);
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': BEAST2_CONTENT_TYPE,
        'Cache-Control': 'no-store',
        'X-Content-SHA256': hash,
        'Content-Length': String(body.byteLength),
      },
    });
  } catch (err) {
    return sendJsonError(err);
  }
}

/** A record's index opened for a read of where its rows sit. */
interface Indexed {
  /** The record's content hash. */
  hash: string;
  /** The index's collection, `Dict<{ik, k}, P>`. */
  index: IndexReader;
  /** The record's own collection, its primary — opened only when needed (placement). */
  primary: DatasetSegments | undefined;
  /** The index's entry key type, `{ik, k}`. */
  entryKeyType: EastTypeValue;
}

/**
 * The record, the index and (when requested) its primary a read names, opened;
 * or the refusal of a pin, a path or an index — a summary's among them (#1039):
 * its entries stand for every row of their key and name none, so neither read
 * has a row to place or to answer of, and it is refused 400 as a joined read
 * of one is.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param workspace - Workspace name
 * @param treePath - The record's path
 * @param name - The index
 * @param hash - The record's content hash the read is pinned to
 * @param what - How the refusal of an empty path names the read
 * @param unnamed - What the read needs of the row an entry names, as a summary's refusal says it
 * @param needPrimary - Whether to open the record's primary collection (false for `within`)
 * @returns The opened index, or the refusal
 */
async function openIndexed(
  storage: StorageBackend, repoPath: string, workspace: string, treePath: TreePath, name: string, hash: string, what: string,
  unnamed: string, needPrimary: boolean,
): Promise<Indexed | Response> {
  const dataset = await readDataset(storage, repoPath, workspace, treePath, hash, what);
  if (dataset instanceof Response) return dataset;
  const resolved = await indexOf(storage, repoPath, workspace, treePath, dataset.hash, name);
  if (resolved instanceof Response) return resolved;
  if (resolved.summary) {
    const refPath = treePathToRefPath(treePath);
    return pageError('bad_request', `index '${name}' of '${refPath}' is a summary: each entry stands for every row of its key and names none ${unnamed}`);
  }
  let index: IndexReader;
  let primary: DatasetSegments | undefined;
  try {
    [index, primary] = needPrimary
      ? await Promise.all([
        openIndexReader(storage, repoPath, resolved),
        cachedSegments(storage, repoPath, resolved.primary),
      ])
      : [await openIndexReader(storage, repoPath, resolved), undefined];
  } catch (err) {
    return corruptRefusal(err, 'dataset_not_canonical');
  }
  const entryKeyType = segmentKeyTypeOf(resolved.collectionType)!;
  return { hash: dataset.hash, index, primary, entryKeyType };
}

/**
 * A window of runs as spans of their rows: the runs' entries `[offset,
 * offset + count)`, counting through them as one sequence.
 */
function windowSpans(runs: readonly (readonly [number, number])[], offset: number, count: number): RowSpan[] {
  const spans: RowSpan[] = [];
  let skip = offset;
  let remaining = count;
  for (const [row, length] of runs) {
    if (remaining === 0) break;
    if (skip >= length) { skip -= length; continue; }
    const taken = Math.min(length - skip, remaining);
    spans.push({ from: row + skip, to: row + skip + taken });
    remaining -= taken;
    skip = 0;
  }
  return spans;
}
