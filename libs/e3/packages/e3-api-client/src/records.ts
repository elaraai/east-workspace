/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Record mutation, history, and manual composite-record load client methods.
 *
 * Records are workspace-scoped:
 * - Mutations run server-side under optimistic concurrency (`workspaceRecordMutate`)
 * - History reads the commit chain (`workspaceRecordHistory`)
 * - Manual composite-record deliveries stream through the object upload protocol
 *   (`recordLoadUploadStream` / `recordLoadUpload`) and execute through the
 *   durable per-source FIFO queue (`workspaceRecordLoadStart`,
 *   `workspaceRecordLoadStatus`, `workspaceRecordLoadCancel`,
 *   `workspaceRecordLoadGet`, `workspaceRecordLoadList`, `workspaceRecordLoad`).
 */

import { encodeBeast2For, none } from '@elaraai/east';
import {
  BEAST2_CONTENT_TYPE,
  E3_RELEASE,
  TRANSFER_PROTOCOL_VERSION,
  transferPartCount,
  transferPartRange,
  type IntakeFile,
} from '@elaraai/e3-types';
import type { DatasetTransferSource } from './datasets.js';
import type {
  MutationsRequest,
  MutationsResult,
  MutationCallRequest,
  MutationResult,
  ObjectUploadDoneResponse,
  RecordHistoryResult,
  RecordLoadAnswer,
  RecordLoadJob,
  RecordLoadPage,
  RecordLoadRequest,
  RecordLoadState,
  RecordSignature,
} from './types.js';
import {
  MutationsRequestType,
  MutationsResultType,
  MutationCallRequestType,
  MutationResultType,
  ObjectUploadDoneResponseType,
  ObjectUploadInitResponseType,
  RecordHistoryResultType,
  RecordLoadAnswerType,
  RecordLoadJobType,
  RecordLoadPageType,
  RecordLoadRequestType,
  RecordSignatureType,
  TransferPartResponseType,
  TransferUploadRequestType,
} from './types.js';
import {
  ApiError,
  AuthError,
  decodeResponse,
  fetchWithAuth,
  fetchWithRetry,
  get,
  pollRequestOptions,
  post,
  sleep,
  verboseQuery,
  type RequestOptions,
} from './http.js';
import { computeHash } from './util.js';
import { uuidv7 } from './uuid.js';

const enc = encodeURIComponent;

/** Default long-poll wait ceiling (ms) when polling manual loads. */
export const LOAD_POLL_WAIT_MS = 20_000;

const PART_CONCURRENCY = 4;
const COMMIT_POLL_MIN_MS = 50;
const COMMIT_POLL_MAX_MS = 500;

function recordBase(repo: string, ws: string, record: string): string {
  return `/repos/${enc(repo)}/workspaces/${enc(ws)}/records/${enc(record)}`;
}

/** Describe a record's mutations, indexes, migrations, and sources. */
export async function workspaceRecordDescribe(
  url: string,
  repo: string,
  ws: string,
  record: string,
  options: RequestOptions,
): Promise<RecordSignature> {
  return get(url, recordBase(repo, ws, record), RecordSignatureType, options);
}

/**
 * Apply a mutation to a record synchronously, returning its terminal result.
 * It is sent once: what may be sent again goes by a page's line (`recordLine`).
 */
export async function workspaceRecordMutate(
  url: string,
  repo: string,
  ws: string,
  record: string,
  mutation: string,
  req: MutationCallRequest,
  options: RequestOptions,
): Promise<MutationResult> {
  const { saves: [outcome] } = await post(url, verboseQuery(`${recordBase(repo, ws, record)}/mutations`, options),
    { asks: [], close: false, from: none, saves: [{ mutation, args: req.args }], actor: req.actor, limits: req.limits }, MutationsRequestType, MutationsResultType, options);
  if (outcome === undefined || outcome.type === 'unknown' || outcome.type === 'not_saved') throw new Error('the server answered no outcome');
  return { outcome };
}

/** Apply several mutations of one record, one after another. It is sent once: who asks again is the caller. */
export async function workspaceRecordMutations(
  url: string, repo: string, ws: string, record: string, req: MutationsRequest, options: RequestOptions, request: { readonly keepalive?: boolean } = {},
): Promise<MutationsResult> {
  return post(url, verboseQuery(`${recordBase(repo, ws, record)}/mutations`, options), req, MutationsRequestType, MutationsResultType, options, request);
}

/** Compact a record's history (drops the prior chain), returning the result of
 *  the `$compact` commit. Elevated role when the server has auth configured. */
export async function workspaceRecordCompact(
  url: string,
  repo: string,
  ws: string,
  record: string,
  options: RequestOptions,
): Promise<MutationResult> {
  return post(url, `${recordBase(repo, ws, record)}/compact`, { args: [], actor: none, limits: none },
    MutationCallRequestType, MutationResultType, options);
}

/** Fetch a record's commit history (newest first); page with `from` (a commit
 *  hash to start the walk at) and bound with `limit`. */
export async function workspaceRecordHistory(
  url: string,
  repo: string,
  ws: string,
  record: string,
  limit: number | undefined,
  options: RequestOptions,
  from?: string,
): Promise<RecordHistoryResult> {
  const params = new URLSearchParams();
  if (from !== undefined) params.set('from', from);
  if (limit !== undefined) params.set('limit', String(limit));
  const query = params.toString();
  return get(url, `${recordBase(repo, ws, record)}/history${query ? `?${query}` : ''}`, RecordHistoryResultType, options);
}

// =============================================================================
// Manual Composite-Record Delivery Uploads & Durable FIFO Load Queue
// =============================================================================

/** Progress callbacks for {@link recordLoadUploadStream} / {@link recordLoadUpload}. */
export interface RecordLoadUploadOptions {
  /** Called with server intake progress while a collection delivery commits. */
  onCommitProgress?: (progress: IntakeFile) => void;
}

/** Stored object/manifest hash and byte size returned by a manual delivery upload. */
export interface RecordLoadUploadResult {
  readonly hash: string;
  readonly size: bigint;
}

/** Options for {@link workspaceRecordLoadStart}. */
export interface RecordLoadStartOptions {
  /** Wait up to this many ms in the submit request before returning non-terminal state. */
  waitMs?: number;
  /** Caller-supplied UUIDv7 load id for idempotent submit retries. */
  id?: string;
}

/** Options for {@link workspaceRecordLoadStatus}. */
export interface RecordLoadPollOptions {
  /** Long-poll wait in ms. */
  waitMs?: number;
}

/** Query parameters for {@link workspaceRecordLoadList}. */
export interface RecordLoadListQuery {
  source?: string;
  state?: RecordLoadState['type'];
  /** The `next` of the page before, as it was given. */
  before?: string;
  limit?: number;
}

/** Options for {@link workspaceRecordLoad}. */
export interface WorkspaceRecordLoadOptions {
  /** Caller-supplied UUIDv7 load id for idempotent submit retries. */
  id?: string;
  /** Long-poll wait per request in ms (default {@link LOAD_POLL_WAIT_MS}). */
  pollWaitMs?: number;
}

async function putObjectPartRange(
  uploadUrl: string,
  headers: Record<string, string>,
  source: DatasetTransferSource,
  start: number,
  end: number,
  options: RequestOptions,
  failure: string,
): Promise<void> {
  const res = await fetchWithRetry(uploadUrl, () => {
    const body = source.slice(start, end);
    const streaming = typeof (body as ReadableStream<Uint8Array>).getReader === 'function';
    return {
      method: 'PUT',
      headers: {
        'Content-Type': BEAST2_CONTENT_TYPE,
        'Accept': BEAST2_CONTENT_TYPE,
        ...headers,
        'Content-Length': String(end - start),
      },
      ...({ body, ...(streaming ? { duplex: 'half' } : {}) } as Record<string, unknown>),
    } as RequestInit;
  }, { idempotent: true, retry: options.retry, fetch: options.fetch, signal: options.signal });

  if (!res.ok) {
    throw new Error(`${failure}: ${res.status} ${res.statusText}`);
  }
}

async function putObjectParts(
  url: string,
  transferPath: string,
  partBytes: number,
  source: DatasetTransferSource,
  options: RequestOptions,
): Promise<void> {
  const count = transferPartCount(source.size, partBytes);
  let next = 1;
  let failed = false;
  const sender = async (): Promise<void> => {
    for (let part = next++; part <= count && !failed; part = next++) {
      const { start, end } = transferPartRange(source.size, partBytes, part)!;
      try {
        const target = await get(url, `${transferPath}/parts/${part}`, TransferPartResponseType, options);
        await putObjectPartRange(
          target.url,
          Object.fromEntries(target.headers),
          source,
          start,
          end,
          options,
          `Delivery upload failed: part ${part} of ${count}`,
        );
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, count) }, sender));
}

const LOAD_POLL_MIN_MS = 250;
const LOAD_POLL_MAX_MS = 2_000;
const LOAD_CANCEL_RETRY_DELAYS_MS = [100, 200, 400, 800, 1_500, 2_000] as const;

function waitParam(ms: number | undefined): string | undefined {
  return ms === undefined ? undefined : String(Math.max(0, Math.trunc(ms)));
}

function sleepUntilSettled(ms: number, done: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    void done.then(finish, finish);
  });
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return promise;
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then((value) => {
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    }, (err: unknown) => {
      signal.removeEventListener('abort', onAbort);
      reject(err);
    });
  });
}

async function commitObjectUpload(
  commitUrl: string,
  method: 'POST' | 'GET',
  options: RequestOptions,
): Promise<ObjectUploadDoneResponse> {
  const effective = method === 'GET' ? pollRequestOptions(options) : options;
  const headers: Record<string, string> = {
    'Accept': BEAST2_CONTENT_TYPE,
    ...(effective.token ? { 'Authorization': `Bearer ${effective.token}` } : {}),
  };
  const res = await fetchWithRetry(commitUrl, {
    method,
    headers,
  }, {
    idempotent: true,
    retry: effective.retry,
    fetch: effective.fetch,
    signal: effective.signal,
  });
  if (res.status === 401) {
    throw new AuthError(await res.text());
  }
  return decodeResponse(res, ObjectUploadDoneResponseType);
}

/**
 * Stream a manual composite-record delivery to a remote repository's object
 * store without holding the whole delivery in memory.
 *
 * Dedup hits complete in a single init round-trip; otherwise parts upload with
 * bounded concurrency and commit server-side into canonical segments.
 */
export async function recordLoadUploadStream(
  url: string,
  repo: string,
  ws: string,
  record: string,
  sourceName: string,
  source: DatasetTransferSource,
  options: RequestOptions,
  transfer: RecordLoadUploadOptions = {},
): Promise<RecordLoadUploadResult> {
  const uploadPath = `${recordBase(repo, ws, record)}/sources/${enc(sourceName)}/upload`;
  const protocol = `protocol=${TRANSFER_PROTOCOL_VERSION}&release=${enc(E3_RELEASE)}`;

  const encodeInit = encodeBeast2For(TransferUploadRequestType);
  const initRes = await fetchWithAuth(`${url}/api${uploadPath}?${protocol}`, {
    method: 'POST',
    headers: {
      'Content-Type': BEAST2_CONTENT_TYPE,
      'Accept': BEAST2_CONTENT_TYPE,
    },
    body: encodeInit({ hash: source.hash, size: BigInt(source.size) }),
  }, options);

  const init = await decodeResponse(initRes, ObjectUploadInitResponseType);
  if (init.type === 'completed') {
    return { hash: init.value.hash, size: init.value.size };
  }

  const encodedUploadId = enc(init.value.id);
  await putObjectParts(url, `${uploadPath}/${encodedUploadId}`, Number(init.value.partBytes), source, options);

  let done = await commitObjectUpload(`${url}/api${uploadPath}/${encodedUploadId}?${protocol}`, 'POST', options);
  for (let wait = COMMIT_POLL_MIN_MS; done.type === 'processing'; wait = Math.min(wait * 2, COMMIT_POLL_MAX_MS)) {
    if (done.value.type === 'some') transfer.onCommitProgress?.(done.value.value);
    await sleep(wait, options.signal);
    done = await commitObjectUpload(`${url}/api${uploadPath}/${encodedUploadId}`, 'GET', options);
  }

  if (done.type === 'error') {
    throw new Error(`Delivery upload failed: ${done.value.message}`);
  }
  return { hash: done.value.hash, size: done.value.size };
}

/** Upload an in-memory BEAST2 delivery buffer for a manual composite-record source. */
export async function recordLoadUpload(
  url: string,
  repo: string,
  ws: string,
  record: string,
  sourceName: string,
  bytes: Uint8Array,
  options: RequestOptions,
  transfer: RecordLoadUploadOptions = {},
): Promise<RecordLoadUploadResult> {
  const hash = await computeHash(bytes);
  return recordLoadUploadStream(
    url,
    repo,
    ws,
    record,
    sourceName,
    { size: bytes.byteLength, hash, slice: (start, end) => bytes.subarray(start, end) },
    options,
    transfer,
  );
}

/**
 * Enqueue a manual composite-record load and optionally wait up to `waitMs`.
 *
 * @throws {ApiError} `record_source_not_found` when the record declares no such
 *   source; `record_source_not_loaded` when people write it or the dataflow
 *   feeds it; `record_load_id_used` when the workspace keeps another load under
 *   the id given
 */
export async function workspaceRecordLoadStart(
  url: string,
  repo: string,
  ws: string,
  record: string,
  sourceName: string,
  req: RecordLoadRequest,
  options: RequestOptions,
  startOptions: RecordLoadStartOptions = {},
): Promise<RecordLoadAnswer> {
  const params = new URLSearchParams();
  const wait = waitParam(startOptions.waitMs);
  if (wait !== undefined) params.set('wait', wait);
  if (startOptions.id !== undefined) params.set('id', startOptions.id);
  const query = params.toString();
  return post(
    url,
    `${recordBase(repo, ws, record)}/sources/${enc(sourceName)}/loads${query ? `?${query}` : ''}`,
    req,
    RecordLoadRequestType,
    RecordLoadAnswerType,
    options,
  );
}

/** Poll a manual composite-record load's status (with optional long-poll `waitMs`). */
export async function workspaceRecordLoadStatus(
  url: string,
  repo: string,
  ws: string,
  record: string,
  id: string,
  options: RequestOptions,
  pollOptions: RecordLoadPollOptions = {},
): Promise<RecordLoadAnswer> {
  const params = new URLSearchParams();
  const wait = waitParam(pollOptions.waitMs);
  if (wait !== undefined) params.set('wait', wait);
  const query = params.toString();
  return get(
    url,
    `${recordBase(repo, ws, record)}/loads/${enc(id)}/status${query ? `?${query}` : ''}`,
    RecordLoadAnswerType,
    pollRequestOptions(options),
  );
}

/** Cancel a queued or running manual composite-record load. */
export async function workspaceRecordLoadCancel(
  url: string,
  repo: string,
  ws: string,
  record: string,
  id: string,
  options: RequestOptions,
): Promise<RecordLoadAnswer> {
  const res = await fetchWithAuth(`${url}/api${recordBase(repo, ws, record)}/loads/${enc(id)}/cancel`, {
    method: 'POST',
    headers: { 'Accept': BEAST2_CONTENT_TYPE },
    keepalive: true,
  }, options);
  return decodeResponse(res, RecordLoadAnswerType);
}

/** Read a stored manual composite-record load job record. */
export async function workspaceRecordLoadGet(
  url: string,
  repo: string,
  ws: string,
  record: string,
  id: string,
  options: RequestOptions,
): Promise<RecordLoadJob> {
  return get(url, `${recordBase(repo, ws, record)}/loads/${enc(id)}`, RecordLoadJobType, options);
}

/** List manual composite-record load jobs for a record, the last sent first. */
export async function workspaceRecordLoadList(
  url: string,
  repo: string,
  ws: string,
  record: string,
  options: RequestOptions,
  query: RecordLoadListQuery = {},
): Promise<RecordLoadPage> {
  const params = new URLSearchParams();
  if (query.source !== undefined) params.set('source', query.source);
  if (query.state !== undefined) params.set('state', query.state);
  if (query.before !== undefined) params.set('before', query.before);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return get(url, `${recordBase(repo, ws, record)}/loads${qs ? `?${qs}` : ''}`, RecordLoadPageType, options);
}

/**
 * Enqueue a manual composite-record load and wait (long-polling) until it
 * reaches a terminal state. If `options.signal` aborts while running, sends a
 * best-effort cancel before rethrowing the abort error (and keeps retrying on
 * `execution_not_found` while the mutating start request is still in flight so
 * an early abort cannot leave an uncancelled load behind).
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param ws - Workspace name
 * @param record - Composite record name
 * @param sourceName - Manual external source name
 * @param req - Load request (delivery hash, actor, force, verbose)
 * @param options - Request options including auth token and optional `signal`
 * @param loadOptions - Optional pre-minted UUIDv7 `id` and `pollWaitMs`
 * @returns The load's terminal answer
 * @throws {ApiError} As {@link workspaceRecordLoadStart} does
 */
export async function workspaceRecordLoad(
  url: string,
  repo: string,
  ws: string,
  record: string,
  sourceName: string,
  req: RecordLoadRequest,
  options: RequestOptions,
  loadOptions: WorkspaceRecordLoadOptions = {},
): Promise<RecordLoadAnswer> {
  const { signal } = options;
  signal?.throwIfAborted();
  // Pre-mint the load's id so an abort during the initial start window
  // can cancel the load immediately by ID instead of letting it run uncancelled.
  const id = loadOptions.id ?? uuidv7();
  const pollWaitMs = loadOptions.pollWaitMs ?? LOAD_POLL_WAIT_MS;
  const unabortable: RequestOptions = { ...options, signal: undefined };
  const cancelOnce = async (targetId: string): Promise<'accepted' | 'not_found' | 'failed'> => {
    try {
      await workspaceRecordLoadCancel(url, repo, ws, record, targetId, unabortable);
      return 'accepted';
    } catch (err) {
      if (err instanceof ApiError && err.code === 'execution_not_found') {
        return 'not_found';
      }
      return 'failed';
    }
  };

  // Keep the mutating start POST unabortable (matching keptCall): once sent, the
  // server may still enqueue the load after a local fetch abort, so letting
  // `starting` settle lets us observe the real job and guarantee cancellation.
  const starting = workspaceRecordLoadStart(url, repo, ws, record, sourceName, req, unabortable, {
    waitMs: pollWaitMs,
    id,
  });
  let startSettled = false;
  const startDone = starting.then(
    () => { startSettled = true; },
    () => { startSettled = true; },
  );

  let answer: RecordLoadAnswer;
  try {
    answer = await untilAborted(starting, signal);
  } catch (err) {
    if (signal?.aborted) {
      let cancelAccepted = false;
      const first = await cancelOnce(id);
      if (first === 'accepted') {
        cancelAccepted = true;
      } else if (first === 'not_found' && !startSettled) {
        // The abort raced ahead of the in-flight start POST creating the job on
        // the server. Retry briefly in the background while `starting` is still
        // unsettled so the load is cancelled promptly instead of waiting out the
        // start wait window (during which a short load could commit).
        void (async () => {
          for (const delay of LOAD_CANCEL_RETRY_DELAYS_MS) {
            await sleepUntilSettled(delay, startDone);
            if (startSettled) return;
            const retry = await cancelOnce(id);
            if (retry === 'accepted') {
              cancelAccepted = true;
              return;
            }
            if (retry !== 'not_found') return;
          }
        })();
      }
      void starting.then((started) => {
        if (
          (started.state.type === 'queued' || started.state.type === 'running')
          && (!cancelAccepted || started.id !== id)
        ) {
          return cancelOnce(started.id).then(() => undefined);
        }
        return undefined;
      }, () => undefined);
    }
    throw err;
  }

  for (
    let gap = LOAD_POLL_MIN_MS;
    answer.state.type === 'queued' || answer.state.type === 'running';
    gap = Math.min(gap * 2, LOAD_POLL_MAX_MS)
  ) {
    const asked = Date.now();
    try {
      answer = await untilAborted(
        workspaceRecordLoadStatus(url, repo, ws, record, answer.id, options, { waitMs: pollWaitMs }),
        signal,
      );
      if (answer.state.type === 'queued' || answer.state.type === 'running') {
        const remainingGap = gap - (Date.now() - asked);
        if (remainingGap > 0) await sleep(remainingGap, signal);
      }
    } catch (err) {
      if (signal?.aborted) {
        await cancelOnce(answer.id);
      }
      throw err;
    }
  }
  return answer;
}
