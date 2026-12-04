/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { Hono, type Context } from 'hono';
import {
  BEAST2_CONTENT_TYPE, DATASET_BATCH_REQUESTS, DatasetBatchBodyError, E3_RELEASE, decodeDatasetBatchBody, urlPathToTreePath,
  type DatasetBatch, type DatasetBatchRequestValue, type DatasetKeySearchValue, type DatasetRowsRequestValue, type DatasetRun, type TreePath,
} from '@elaraai/e3-types';
import type { StorageBackend, TransferBackend } from '@elaraai/e3-core/portable';
import {
  listDatasets,
  listDatasetsRecursive,
  listDatasetsRecursivePaths,
  listDatasetsWithStatus,
  findDatasetKey,
  getDataset,
  getDatasetPage,
  getDatasetStatus,
  setDataset,
  type PinnedCache,
} from '../handlers/datasets.js';
import {
  DATASET_BATCH_BODY_MAX, findDatasetKeys, getDatasetRows, getDatasetRuns, type DatasetRowsKeysOf,
} from '../handlers/dataset-batches.js';
import { placeDatasetRuns, withinDatasetRuns } from '../handlers/dataset-place.js';
import type { KeySearchQuery } from '../handlers/key-search.js';
import { pageError } from '../handlers/dataset-reads.js';
import { keepDecodedSegments } from '../handlers/segments.js';
import { batchReadsNamed, datasetPathOf } from './dataset-path.js';
import { badQuery } from './query.js';

/** Options for {@link createDatasetRoutes}. */
export interface DatasetRouteOptions {
  /** Byte budget clamping each page's share of the source blob. Defaults to
   *  4 MiB; deployments with tighter response limits (e.g. Lambda proxy's
   *  6 MB, base64-inflated) pass a smaller budget. */
  pageByteBudget?: number;
  /** Who may keep a hash-pinned page or key search, which never changes:
   *  `private`, the caller's own cache alone (the default), or `public`, any
   *  cache between it and the server as well, for a host whose data any
   *  caller may read. */
  cache?: PinnedCache;
  /** The weight of walked segments the routes' backend keeps between
   *  requests, in bytes ({@link keepDecodedSegments}): about the memory they
   *  take. Unset, the backend's segments share 64 MiB with every other
   *  backend's given none (`DECODED_SEGMENTS_MAX_WEIGHT`). A host with memory
   *  to spare gives one that holds the segments its views' reads land in, so a
   *  view read again walks none of them. */
  keptSegmentsBytes?: number;
  /**
   * How long a batch read (`findKeys`, `rows`, `runs`, `place`, `within`) reads
   * before it answers, in milliseconds from its request's start (#1836): a host
   * whose requests have a time limit gives one under it. Past it a read of
   * rows or of runs answers what it has read, as a page's bounds cut it, and a
   * key search, a membership read or a placement that needs a segment it left
   * unread, or a read that reached nothing, answers 503 `timed_out`; each lands
   * first the segment reads it started, so the host leaves it a store read's
   * time and a page's encoding beside. Unset, as on this server and in e3-web,
   * whose requests have no time limit, a batch reads all it is asked. See
   * `DatasetBatchLimits.deadline`.
   */
  batchDeadlineMs?: number;
}

/** Parses a dataset URL path into a `TreePath`, answering 400 instead of 500
 *  when percent-encoding in the path is malformed. */
function parseDatasetTreePath(c: Context): TreePath | Response {
  try {
    return urlPathToTreePath(datasetPathOf(c));
  } catch (err) {
    if (err instanceof URIError) return pageError('bad_request', 'Malformed percent-encoding in dataset path');
    throw err;
  }
}

/** Parses an integer query param; `undefined` when absent, `NaN` when
 *  malformed (the handler rejects NaN with a 400). */
function intParam(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  return Number(value);
}

/**
 * Dataset routes, mounted at `/api/repos/:repo/workspaces/:ws/datasets`.
 *
 * @example
 * ```ts
 * // Mounted after the transfer routes, at the same prefix; the backend keeps 2 GiB of walked segments
 * app.route('/api/repos/:repo/workspaces/:ws/datasets', createDatasetRoutes(storage, getRepoPath, transferBackend, {
 *   keptSegmentsBytes: 2 * 1024 ** 3,
 * }));
 * // … and lets them go once the host is done with the backend: releaseDecodedSegments(storage)
 * ```
 *
 * @param storage - Storage backend
 * @param getRepoPath - A repository's identifier from its name
 * @param transferBackend - Where a large value's download is staged
 * @param options - The host's page budget, who may keep a pinned answer, the
 *   weight of walked segments its backend keeps, and the batch reads' deadline
 * @returns The routes
 * @throws {RangeError} When `keptSegmentsBytes` is not a positive whole number
 *   of bytes, or `batchDeadlineMs` not a positive, finite number of
 *   milliseconds
 */
export function createDatasetRoutes(
  storage: StorageBackend,
  getRepoPath: (repo: string) => string,
  transferBackend?: TransferBackend,
  options?: DatasetRouteOptions,
) {
  if (options?.keptSegmentsBytes !== undefined) keepDecodedSegments(storage, options.keptSegmentsBytes);
  // A deadline no read could meet would refuse every batch, so a host is told
  // when it mounts the routes.
  const batchDeadlineMs = options?.batchDeadlineMs;
  if (batchDeadlineMs !== undefined && !(typeof batchDeadlineMs === 'number' && Number.isFinite(batchDeadlineMs) && batchDeadlineMs > 0)) {
    throw new RangeError(`batchDeadlineMs must be a positive number of milliseconds, got ${batchDeadlineMs}`);
  }
  const app = new Hono();

  // GET /api/repos/:repo/workspaces/:ws/datasets - List root fields
  app.get('/', async (c) => {
    const repo = c.req.param('repo')!;
    const repoPath = getRepoPath(repo);
    const ws = c.req.param('ws')!;

    const list = c.req.query('list') === 'true';
    const recursive = c.req.query('recursive') === 'true';
    const status = c.req.query('status') === 'true';

    if (recursive && !list) {
      return badQuery('recursive requires list=true');
    }

    if (list && recursive && status) return listDatasetsRecursive(storage, repoPath, ws, []);
    if (list && recursive)           return listDatasetsRecursivePaths(storage, repoPath, ws, []);
    if (list && status)              return listDatasetsWithStatus(storage, repoPath, ws, []);

    return listDatasets(storage, repoPath, ws, []);
  });

  // GET /api/repos/:repo/workspaces/:ws/datasets/* - Orthogonal query params
  app.get('/*', async (c) => {
    const repo = c.req.param('repo')!;
    const repoPath = getRepoPath(repo);
    const ws = c.req.param('ws')!;
    const treePath = parseDatasetTreePath(c);
    if (treePath instanceof Response) return treePath;

    const list = c.req.query('list') === 'true';
    const recursive = c.req.query('recursive') === 'true';
    const status = c.req.query('status') === 'true';
    const page = c.req.query('page') === 'true';
    const find = c.req.query('find') === 'true';

    if (recursive && !list) {
      return badQuery('recursive requires list=true');
    }

    if (list && recursive && status) return listDatasetsRecursive(storage, repoPath, ws, treePath);
    if (list && recursive)           return listDatasetsRecursivePaths(storage, repoPath, ws, treePath);
    if (list && status)              return listDatasetsWithStatus(storage, repoPath, ws, treePath);
    if (list)                        return listDatasets(storage, repoPath, ws, treePath);
    if (status)                      return getDatasetStatus(storage, repoPath, ws, treePath);
    if (find) {
      // A key search answers beast2 alone: a request that takes none — the
      // JSON an earlier client asks for — is told so, never answered bytes it
      // would misread.
      const accept = c.req.header('Accept');
      if (!acceptsBeast2(accept)) {
        return wireRefusal(406, 'beast2_not_accepted',
          `A key search answers beast2 (Content-Type: ${BEAST2_CONTENT_TYPE}) of DatasetKeyFoundType in @elaraai/e3-types, `
          + `and this server (e3 ${E3_RELEASE}) answers no other; this request accepts ${accept}. `
          + 'A client of an earlier release asks for JSON: reload the page, or update @elaraai/e3-api-client to this release');
      }
      const hash = c.req.query('hash');
      const key = c.req.query('key');
      const prefix = c.req.query('prefix');
      const fields = c.req.queries('field');
      // `from` / `to` repeat, as `field` does: each is one `.east` literal of
      // a leading prefix of the flattened key.
      const from = c.req.queries('from');
      const to = c.req.queries('to');
      const index = c.req.query('index');
      return findDatasetKey(storage, repoPath, ws, treePath, {
        ...(key !== undefined && { key }),
        ...(prefix !== undefined && { prefix }),
        ...(fields !== undefined && fields.length > 0 && { fields }),
        ...(from !== undefined && from.length > 0 && { from }),
        ...(to !== undefined && to.length > 0 && { to }),
        ...(index !== undefined && index !== '' && { index }),
        ...(hash !== undefined && hash !== '' && { hash }),
      }, { ...(options?.cache !== undefined && { cache: options.cache }) });
    }
    if (page) {
      const hash = c.req.query('hash');
      const window = {
        ...(intParam(c.req.query('offset')) !== undefined && { offset: intParam(c.req.query('offset'))! }),
        ...(intParam(c.req.query('limit')) !== undefined && { limit: intParam(c.req.query('limit'))! }),
        ...(intParam(c.req.query('segment')) !== undefined && { segment: intParam(c.req.query('segment'))! }),
        ...(c.req.query('index') !== undefined && c.req.query('index') !== '' && { index: c.req.query('index')! }),
        ...(c.req.query('join') === 'true' && { join: true }),
        ...(hash !== undefined && hash !== '' && { hash }),
      };
      return getDatasetPage(storage, repoPath, ws, treePath, window, {
        ...(options?.pageByteBudget !== undefined && { byteBudget: options.pageByteBudget }),
        ...(options?.cache !== undefined && { cache: options.cache }),
      });
    }

    // `segments=true`: a collection held as a segment manifest is answered
    // with its manifest's hash, for a client that downloads the segments.
    return getDataset(storage, repoPath, ws, treePath, repo, c.req.url, transferBackend, c.req.query('segments') === 'true');
  });

  // POST /api/repos/:repo/workspaces/:ws/datasets/* - A dataset's reads in
  // batches, their queries, keys or runs in a beast2 body of the batch's
  // request type (e3-types' `dataset-batch`): several key searches
  // (`findKeys=true`), the rows of several keys — or of the keys some runs of a
  // record's index name (`rows=true`) — the entries of several runs
  // (`runs=true`), and where a narrowing's runs of an index sit in its record
  // (`place=true`) and which entries they hold (`within=true`). Any other POST
  // is no route of these. The transfer routes, mounted first, pass on every
  // POST that names a batch, whatever its path ends in (`batchReadsNamed`). A
  // body that is not beast2 — a JSON body an earlier client sends among them —
  // is refused 415 unread, and one past DATASET_BATCH_BODY_MAX, on the wire or
  // once inflated, 413, never read or inflated whole.
  app.post('/*', async (c, next) => {
    const findKeys = c.req.query('findKeys') === 'true';
    const rows = c.req.query('rows') === 'true';
    const place = c.req.query('place') === 'true';
    const within = c.req.query('within') === 'true';
    const asked = batchReadsNamed(c);
    if (asked !== 1) {
      if (asked === 0) return next();
      return pageError('bad_request', 'Ask for one batch: findKeys=true, rows=true, runs=true, place=true or within=true');
    }
    // Counted from here, before the body is read: the host's limit counts it too.
    const deadline = batchDeadlineMs === undefined ? undefined : Date.now() + batchDeadlineMs;
    const repoPath = getRepoPath(c.req.param('repo')!);
    const ws = c.req.param('ws')!;
    const treePath = parseDatasetTreePath(c);
    if (treePath instanceof Response) return treePath;
    const hash = nonEmpty(c.req.query('hash'));
    const limits = {
      ...(options?.pageByteBudget !== undefined && { byteBudget: options.pageByteBudget }),
      ...(deadline !== undefined && { deadline }),
    };
    if (findKeys) {
      const read = await batchBody(c, DATASET_BATCH_BODY_MAX, 'findKeys');
      if (read instanceof Response) return read;
      const index = nonEmpty(c.req.query('index'));
      return findDatasetKeys(storage, repoPath, ws, treePath, {
        queries: read.body.queries.map(queryOf),
        ...(index !== undefined && { index }),
        ...(hash !== undefined && { hash }),
      }, limits);
    }
    if (rows) {
      const read = await batchBody(c, DATASET_BATCH_BODY_MAX, 'rows');
      if (read instanceof Response) return read;
      const asked = rowsOf(read.body);
      if ('refusal' in asked) return pageError('bad_request', asked.refusal);
      return getDatasetRows(storage, repoPath, ws, treePath, { ...asked, ...(hash !== undefined && { hash }) }, limits);
    }
    if (place) {
      const read = await batchBody(c, DATASET_BATCH_BODY_MAX, 'place');
      if (read instanceof Response) return read;
      const refused = indexedRefusal('A placement', hash, read.body.index);
      if (refused !== undefined) return refused;
      const { index, offset, limit } = read.body;
      return placeDatasetRuns(storage, repoPath, ws, treePath, {
        index,
        runs: runsOf(read.body.runs),
        ...(offset.type === 'some' && { offset: Number(offset.value) }),
        ...(limit.type === 'some' && { limit: Number(limit.value) }),
        hash: hash!,
      }, limits);
    }
    if (within) {
      const read = await batchBody(c, DATASET_BATCH_BODY_MAX, 'within');
      if (read instanceof Response) return read;
      const refused = indexedRefusal('A membership read', hash, read.body.index);
      if (refused !== undefined) return refused;
      return withinDatasetRuns(storage, repoPath, ws, treePath, {
        index: read.body.index, runs: runsOf(read.body.runs), keys: read.body.keys, hash: hash!,
      }, limits);
    }
    const read = await batchBody(c, DATASET_BATCH_BODY_MAX, 'runs');
    if (read instanceof Response) return read;
    if (hash === undefined) return pageError('bad_request', 'A read of runs names the content hash its runs are positions at: hash=<state>');
    const index = nonEmpty(c.req.query('index'));
    return getDatasetRuns(storage, repoPath, ws, treePath, {
      runs: runsOf(read.body.runs),
      hash,
      ...(index !== undefined && { index }),
      ...(c.req.query('join') === 'true' && { join: true }),
    }, limits);
  });

  // PUT /api/repos/:repo/workspaces/:ws/datasets/* - Set dataset value
  app.put('/*', async (c) => {
    const repo = c.req.param('repo')!;
    const repoPath = getRepoPath(repo);
    const ws = c.req.param('ws')!;
    const treePath = parseDatasetTreePath(c);
    if (treePath instanceof Response) return treePath;

    // Body is raw BEAST2, read as it arrives.
    return setDataset(storage, repoPath, ws, treePath, bodyChunks(c.req.raw.body));
  });

  return app;
}

/**
 * A request body's chunks, as they arrive. A reader that stops early — a
 * refused upload — cancels the body, so the connection is not left holding it.
 */
async function* bodyChunks(body: ReadableStream<Uint8Array> | null): AsyncGenerator<Uint8Array> {
  if (body === null) return;
  const reader = body.getReader();
  let done = false;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        done = true;
        return;
      }
      yield next.value;
    }
  } finally {
    if (!done) await reader.cancel().catch(() => { /* the body may already be errored */ });
    reader.releaseLock();
  }
}

/**
 * The refusal of a request in a form this server no longer reads or answers —
 * a JSON body, or an `Accept` that takes no beast2 — which a client of an
 * earlier release makes: an error body as every refusal of these routes is,
 * so that client reads it as it reads any refusal, and is told what to do.
 *
 * @param status - 415 for a body, 406 for an answer
 * @param type - The error's type
 * @param message - What the server reads or answers, and what to do
 * @returns The refusal
 */
function wireRefusal(status: 406 | 415, type: string, message: string): Response {
  return new Response(JSON.stringify({ error: { type, message } }), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** RFC 9110 §12.4.2 quality value: `0`..`1` with at most 3 fractional digits. */
const RFC9110_QVALUE = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

/** Splits a header list on `sep` outside RFC 9110 double-quoted strings. */
function splitOutsideQuotes(header: string, sep: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < header.length; i++) {
    const ch = header[i]!;
    if (escaped) {
      escaped = false;
    } else if (quoted && ch === '\\') {
      escaped = true;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if (!quoted && ch === sep) {
      parts.push(header.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(header.slice(start));
  return parts;
}

/**
 * Whether a request's `Accept` takes beast2 per RFC 9110 §12.5.1 specificity:
 * none given, or the most specific matching media range (`application/beast2`
 * > `application/*` > `*\/*`) carries a valid RFC 9110 quality weight > 0.
 */
function acceptsBeast2(accept: string | undefined): boolean {
  if (accept === undefined || accept.trim() === '') return true;
  let bestSpecificity = 0;
  let bestQ = 0;
  for (const range of splitOutsideQuotes(accept, ',')) {
    const segments = splitOutsideQuotes(range, ';').map((part) => part.trim());
    const type = (segments[0] ?? '').toLowerCase();
    const specificity = type === BEAST2_CONTENT_TYPE ? 3 : type === 'application/*' ? 2 : type === '*/*' ? 1 : 0;
    if (specificity === 0) continue;
    let q = 1;
    let malformed = false;
    for (let i = 1; i < segments.length; i++) {
      const seg = segments[i]!;
      const eq = seg.indexOf('=');
      if (eq < 0) continue;
      const name = seg.slice(0, eq).trim().toLowerCase();
      if (name !== 'q') continue;
      const rawQ = seg.slice(eq + 1).trim();
      if (!RFC9110_QVALUE.test(rawQ)) {
        malformed = true;
        break;
      }
      q = Number(rawQ);
      break;
    }
    if (malformed) continue;
    if (specificity > bestSpecificity || (specificity === bestSpecificity && q > bestQ)) {
      bestSpecificity = specificity;
      bestQ = q;
    }
  }
  return bestSpecificity > 0 && bestQ > 0;
}

/** The media type a request names, without its parameters. */
function mediaType(contentType: string | null): string | null {
  return contentType === null ? null : contentType.split(';')[0]!.trim().toLowerCase();
}

/**
 * A batch read's body, decoded as beast2 of its batch's request type; or its
 * refusal:
 *
 * - 415 `batch_body_not_beast2` for a body whose `Content-Type` is not
 *   beast2's — a JSON body, which a client of an earlier release sends — never
 *   read, saying what the server reads and what to do;
 * - 413 `payload_too_large` for one past `cap` bytes on the wire — as soon as
 *   its `Content-Length` says so, or as its bytes pass the cap, the rest never
 *   read and the body cancelled — or whose frames declare more than `cap`
 *   bytes once inflated, read from their headers before any is inflated;
 * - 400 `bad_request` for one that is not beast2 of the type.
 *
 * The bytes read are decoded by e3-types' `decodeDatasetBatchBody`, the one
 * decode a host that reads a batch's body ahead of the route calls too, so
 * both read the same value under the same bounds.
 *
 * @param c - The route's Hono context
 * @param cap - The most bytes its body may hold, on the wire and inflated
 * @param batch - The batch, by its query flag
 * @returns The decoded body, or the refusal
 */
async function batchBody<B extends DatasetBatch>(c: Context, cap: number, batch: B): Promise<{ body: DatasetBatchRequestValue<B> } | Response> {
  const request = c.req.raw;
  const contentType = request.headers.get('Content-Type');
  if (mediaType(contentType) !== BEAST2_CONTENT_TYPE) {
    if (!request.bodyUsed) await request.body?.cancel().catch(() => { /* the body may already be errored */ });
    return wireRefusal(415, 'batch_body_not_beast2',
      `A batch read's body is beast2 (Content-Type: ${BEAST2_CONTENT_TYPE}) of its request type, ${DATASET_BATCH_REQUESTS[batch].name} in @elaraai/e3-types, `
      + `and this server (e3 ${E3_RELEASE}) reads no other; this one is ${contentType ?? 'of no content type'}. `
      + 'A client of an earlier release sends JSON: reload the page, or update @elaraai/e3-api-client to this release');
  }
  const declared = request.headers.get('Content-Length');
  if (declared !== null && Number(declared) > cap) {
    if (!request.bodyUsed) await request.body?.cancel().catch(() => { /* the body may already be errored */ });
    return pageError('payload_too_large',
      `A batch read's body is ${declared} bytes, past the ${cap} a batch's body holds at most: split it into smaller batches`, 413);
  }
  let whole: Uint8Array;
  if (request.bodyUsed) {
    // A middleware ahead of the route read the body through Hono (`c.req.arrayBuffer()`): reuse Hono's cached copy.
    whole = new Uint8Array(await c.req.arrayBuffer());
    if (whole.byteLength > cap) {
      return pageError('payload_too_large',
        `A batch read's body is past the ${cap} bytes a batch's body holds at most: split it into smaller batches`, 413);
    }
  } else {
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for await (const chunk of bodyChunks(request.body)) {
      bytes += chunk.byteLength;
      if (bytes > cap) {
        return pageError('payload_too_large',
          `A batch read's body is past the ${cap} bytes a batch's body holds at most: split it into smaller batches`, 413);
      }
      chunks.push(chunk);
    }
    whole = new Uint8Array(bytes);
    let at = 0;
    for (const chunk of chunks) {
      whole.set(chunk, at);
      at += chunk.byteLength;
    }
  }
  try {
    return { body: decodeDatasetBatchBody(batch, whole, cap) };
  } catch (err) {
    if (!(err instanceof DatasetBatchBodyError)) throw err;
    return err.refusal === 'payload_too_large' ? pageError('payload_too_large', err.message, 413) : pageError('bad_request', err.message);
  }
}

/** A query parameter, or `undefined` when it is absent or empty. */
function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

/**
 * The refusal of a placement or a membership read that names no content hash
 * its runs are positions at, or no index they are rows of; `undefined` when it
 * names both.
 */
function indexedRefusal(what: string, hash: string | undefined, index: string): Response | undefined {
  if (hash === undefined) return pageError('bad_request', `${what} names the content hash its runs are positions at: hash=<state>`);
  if (index === '') return pageError('bad_request', `${what} names the index its runs are rows of: its body's index is empty`);
  return undefined;
}

/** Why a batch's body is not of its form. */
interface Refusal {
  refusal: string;
}

/** A key search as the handler takes it: the forms the search names, each absent when it names none. */
function queryOf(search: DatasetKeySearchValue): KeySearchQuery {
  return {
    ...(search.key.type === 'some' && { key: search.key.value }),
    ...(search.prefix.type === 'some' && { prefix: search.prefix.value }),
    ...(search.fields.type === 'some' && { fields: search.fields.value }),
    ...(search.from.type === 'some' && { from: search.from.value }),
    ...(search.to.type === 'some' && { to: search.to.value }),
  };
}

/**
 * What a `rows` body asks the rows of: its keys, or the keys some runs of a
 * record's index name, the record's path a dataset's path (#1393), its index
 * and its content hash each named.
 */
function rowsOf(body: DatasetRowsRequestValue): { keys: string[] } | { keysOf: DatasetRowsKeysOf } | Refusal {
  if (body.type === 'keys') return { keys: body.value };
  const of = body.value;
  if (of.index === '' || of.hash === '') {
    return { refusal: 'A read of rows by runs names the index its runs are rows of and the record\'s content hash they are positions at: keysOf\'s index and hash are each a name' };
  }
  return { keysOf: { path: of.path, index: of.index, hash: of.hash, runs: runsOf(of.runs) } };
}

/**
 * The runs a body holds, `[row, count]`: each a number the handler checks is
 * a whole row and count, so one past what a number holds exactly is refused
 * there, naming it.
 */
function runsOf(runs: readonly DatasetRun[]): [number, number][] {
  return runs.map((run) => [Number(run.row), Number(run.count)]);
}
