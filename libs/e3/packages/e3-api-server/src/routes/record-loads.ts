/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Routes for manual composite-record delivery uploads and durable per-source
 * FIFO load queues, mounted at `/api/repos/:repo/workspaces/:ws/records`.
 *
 * Strictly portable (zero Node built-ins) and 100% BEAST2 wire-encoded:
 *
 * - `POST /:rec/sources/:src/upload?protocol=3&release=...` — init staged
 *   delivery upload (returns `completed` on dedup hit via `deliveryAdoptKnown`,
 *   else `upload_parts` with `{ id, partBytes }`)
 * - `GET /:rec/sources/:src/upload/:id/parts/:part` — get part upload URL/headers
 * - `POST /:rec/sources/:src/upload/:id?protocol=3&release=...` — commit staged
 *   delivery upload (waits up to `commitWaitMs`, returns `completed { hash, size }`,
 *   `processing`, `error`, or `dataset_type_mismatch`)
 * - `GET /:rec/sources/:src/upload/:id` — poll staged delivery upload commit
 * - `POST /:rec/sources/:src/loads[?wait=ms&id=<uuidv7>]` — submit & enqueue a
 *   manual load into `StorageBackend.loads` and kick `TransferBackend.recordLoads`
 * - `GET /:rec/loads[?source=&state=&before=&limit=]` — list manual loads newest-first
 * - `GET /:rec/loads/:id` — read a manual load job record
 * - `GET /:rec/loads/:id/status[?wait=ms]` — poll a manual load until terminal or wait elapses
 * - `POST /:rec/loads/:id/cancel` — cancel a queued or running manual load
 *
 * @packageDocumentation
 */

import { Hono, type Context } from 'hono';
import { none, some, variant } from '@elaraai/east';
import {
  COMPOSITE_SOURCE_NAME,
  E3_RELEASE,
  MAX_LOAD_BYTES,
  RECORD_LOADS_PAGE_DEFAULT,
  RECORD_LOADS_PAGE_MAX,
  TRANSFER_PROTOCOL_VERSION,
  transferPartCount,
  type RecordLoadKeep,
  type RecordLoadState,
} from '@elaraai/e3-types';
import {
  DatasetPathError,
  ExecutionNotFoundError,
  InvalidNameError,
  PayloadTooLargeError,
  PermissionDeniedError,
  WorkspaceNotFoundError,
  checkHash,
  checkId,
  checkName,
  deliveryAdoptKnown,
  loadIsTerminal,
  recordLoadSubmit,
  recordLoadToSummary,
  resolveManualSourceDeliveryType,
  type ObjectUpload,
  type ObjectUploadCommitStatus,
  type StorageBackend,
  type TransferBackend,
} from '@elaraai/e3-core/portable';
import { decodeBody, sendError, sendSuccess } from '../beast2.js';
import { sendRouteError } from '../errors.js';
import type { Identity } from '../identity.js';
import {
  ObjectUploadDoneResponseType,
  ObjectUploadInitResponseType,
  RecordLoadAnswerType,
  RecordLoadJobType,
  RecordLoadPageType,
  RecordLoadRequestType,
  RecordLoadStateType,
  TransferPartResponseType,
  TransferUploadRequestType,
} from '../types.js';
import { callerOfIdentity, type CallerOf } from './calls.js';
import { badQuery, wholeQuery } from './query.js';

/** Default wait window for `POST /:rec/sources/:src/loads` before returning non-terminal state. */
export const DEFAULT_LOAD_WINDOW_MS = 20_000;

/** Default long-poll wait ceiling for `GET /:rec/loads/:id/status?wait=ms`. */
export const DEFAULT_LOAD_POLL_WAIT_MS = 20_000;

const DEFAULT_COMMIT_WAIT_MS = 5_000;
const CANCEL_WAIT_MS = 2_000;
const POLL_FALLBACK_MS = 250;
const MAX_TIMER_MS = 2_147_483_647;
const PART_PARAM = /^[1-9]\d*$/;

/** Actions gated by {@link LoadAccess}. */
export type LoadAction = 'submit' | 'read' | 'cancel';

/** Target addressed by a manual record load or delivery upload request. */
export interface LoadTarget {
  readonly repo: string;
  readonly workspace: string;
  readonly record: string;
  readonly source?: string;
  readonly loadId?: string;
}

/**
 * Host authorization hook deciding whether the caller of `c` may submit, read,
 * or cancel manual loads for `target`.
 */
export type LoadAccess = (c: Context, target: LoadTarget, action: LoadAction) => boolean | Promise<boolean>;

/** Permits every caller that reaches the route (used when server auth is off). */
export const allowEveryLoad: LoadAccess = () => true;

/** Default roles permitted to submit/upload/cancel manual loads when auth is enabled. */
const DEFAULT_LOAD_WRITE_ROLES = ['admin', 'owner'];

/**
 * Role-based {@link LoadAccess} policy: requires an authenticated identity;
 * allows `read` for any authenticated caller and requires an elevated role
 * (`admin`/`owner` by default) for `submit` and `cancel`. Fails closed if
 * `identity` is absent on any action.
 */
export function loadAccessByRoles(writeRoles: readonly string[] = DEFAULT_LOAD_WRITE_ROLES): LoadAccess {
  return (c, _target, action) => {
    const identity = (c as Context<{ Variables: { identity?: Identity } }>).get('identity');
    if (identity === undefined) return false;
    if (action === 'read') return true;
    return (identity.roles ?? []).some((role) => writeRoles.includes(role));
  };
}

/** Options for {@link createWorkspaceRecordLoadRoutes}. */
export interface RecordLoadRoutesOptions {
  /** Authorization policy (required; pass {@link allowEveryLoad} when auth is disabled). */
  access: LoadAccess;
  /** How long an upload commit waits before returning `processing` (default 5000 ms). */
  commitWaitMs?: number;
  /** Maximum wait window on `POST /:rec/sources/:src/loads?wait=ms` (default 20000 ms). */
  windowMs?: number;
  /** Maximum long-poll wait on `GET /:rec/loads/:id/status?wait=ms` (default 20000 ms). */
  pollWaitMs?: number;
  /** Retention window applied to finished loads. */
  keep?: RecordLoadKeep;
  /** Who submits or cancels a load (default {@link callerOfIdentity}). */
  callerOf?: CallerOf;
}

function checkWaitOption(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_TIMER_MS) {
    throw new RangeError(`record load route option '${name}' must be a whole number of milliseconds in [0, ${MAX_TIMER_MS}], got ${value}`);
  }
  return value;
}

function resolveSubmitActor(
  c: Context<{ Variables: { identity?: Identity } }>,
  requested: { type: 'some'; value: string } | { type: 'none'; value: null },
  customCallerOf: CallerOf | undefined,
): string {
  if (customCallerOf !== undefined) {
    const caller = customCallerOf(c);
    if (caller !== null) return caller;
  }
  const identity = c.get('identity');
  if (identity !== undefined) return `auth:${identity.email ?? identity.sub}`;
  return requested.type === 'some' ? requested.value : 'api';
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function protocolProblem(c: Context): string | null {
  const named = c.req.query('protocol');
  if (named === String(TRANSFER_PROTOCOL_VERSION)) return null;
  const release = c.req.query('release');
  const newer = named !== undefined && Number(named) > TRANSFER_PROTOCOL_VERSION;
  return `this server, e3 ${E3_RELEASE}, speaks transfer protocol ${TRANSFER_PROTOCOL_VERSION}, and the request, `
    + `${release === undefined ? 'which names no release' : `from e3 ${release}`}, ${named === undefined ? 'names no protocol' : `speaks ${named}`}: `
    + (newer ? 'a newer e3 sent it — upgrade the server' : 'an older e3 sent it — upgrade it');
}

function resolveUrl(c: Context, url: string): string {
  return url.startsWith('/') ? `${new URL(c.req.url).origin}${url}` : url;
}

async function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  // Prevent an unhandled rejection if the timeout wins before `promise` rejects.
  void promise.catch(() => undefined);
  if (ms <= 0) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function sendObjectCommitStatus(transfer: ObjectUpload, status: ObjectUploadCommitStatus): Response {
  switch (status.type) {
    case 'processing':
      return sendSuccess(ObjectUploadDoneResponseType, variant('processing', status.value));
    case 'completed':
      return sendSuccess(ObjectUploadDoneResponseType, variant('completed', status.value));
    case 'failed':
      return sendSuccess(ObjectUploadDoneResponseType, variant('error', { message: status.value.message }));
    case 'type_mismatch':
      return sendError(ObjectUploadDoneResponseType, variant('dataset_type_mismatch', {
        workspace: transfer.workspace,
        path: status.value.path,
        message: status.value.message,
      }));
  }
}

function checkRecordAndSource(ws: string, rec: string, src?: string): void {
  checkName('workspace', ws);
  checkName('record', rec);
  if (src !== undefined && !COMPOSITE_SOURCE_NAME.test(src)) {
    throw new InvalidNameError('source', src, 'is not a valid composite source identifier');
  }
}

/**
 * Manual composite-record delivery upload and FIFO load queue routes,
 * mounted at `/api/repos/:repo/workspaces/:ws/records`.
 */
export function createWorkspaceRecordLoadRoutes(
  storage: StorageBackend,
  getRepoPath: (repo: string) => string,
  transferBackend: TransferBackend,
  options: RecordLoadRoutesOptions,
) {
  const app = new Hono<{ Variables: { identity?: Identity } }>();
  const access = options.access;
  const commitWaitMs = checkWaitOption('commitWaitMs', options.commitWaitMs ?? DEFAULT_COMMIT_WAIT_MS);
  const windowMs = checkWaitOption('windowMs', options.windowMs ?? DEFAULT_LOAD_WINDOW_MS);
  const pollWaitMs = checkWaitOption('pollWaitMs', options.pollWaitMs ?? DEFAULT_LOAD_POLL_WAIT_MS);
  const callerOf = options.callerOf ?? callerOfIdentity;
  const uploads = transferBackend.objectUpload;

  const states: ReadonlySet<string> = new Set(Object.keys(RecordLoadStateType.cases));
  const isState = (tag: string): tag is RecordLoadState['type'] => states.has(tag);

  async function requireAccess(c: Context, target: LoadTarget, action: LoadAction, pathLabel: string): Promise<void> {
    if (!(await access(c, target, action))) {
      throw new PermissionDeniedError(pathLabel);
    }
  }

  async function uploadAt(repo: string, ws: string, rec: string, src: string, id: string): Promise<ObjectUpload | null> {
    checkName('upload id', id);
    const transfer = await uploads.get(id);
    if (!transfer) return null;
    if (transfer.repo !== repo || transfer.workspace !== ws || transfer.record !== rec || transfer.source !== src) {
      return null;
    }
    return transfer;
  }

  async function waitForLoad(
    repo: string,
    repoPath: string,
    ws: string,
    rec: string,
    id: string,
    maxWaitMs: number,
    signal?: AbortSignal,
    initialJob?: Awaited<ReturnType<StorageBackend['loads']['get']>>,
  ) {
    let current = initialJob ?? (await storage.loads.get(repoPath, ws, id));
    if (current === null || current.record !== rec) throw new ExecutionNotFoundError(id);
    if (loadIsTerminal(current.state) || maxWaitMs <= 0 || signal?.aborted) return current;
    const until = Date.now() + maxWaitMs;
    for (;;) {
      if (signal?.aborted) return current;
      const left = until - Date.now();
      if (left <= 0) return current;
      const started = Date.now();
      const heard = await transferBackend.recordLoads.wait(repo, ws, id, {
        waitMs: left,
        ...(signal !== undefined ? { signal } : {}),
      });
      if (heard !== null && heard.record === rec) {
        current = heard;
        if (loadIsTerminal(current.state)) return current;
      }
      if (signal?.aborted) return current;
      const fresh = await storage.loads.get(repoPath, ws, id);
      if (fresh === null || fresh.record !== rec) throw new ExecutionNotFoundError(id);
      current = fresh;
      if (loadIsTerminal(current.state)) return current;
      const remaining = until - Date.now();
      if (remaining <= 0) return current;
      if (Date.now() - started < POLL_FALLBACK_MS) {
        await sleepAbortable(Math.min(remaining, POLL_FALLBACK_MS), signal);
      }
    }
  }

  // =========================================================================
  // Delivery Object Upload Transfer Routes
  // =========================================================================

  // POST /:rec/sources/:src/upload — Init delivery upload (or dedup hit)
  app.post('/:rec/sources/:src/upload', async (c) => {
    const repo = c.req.param('repo')!;
    const ws = c.req.param('ws')!;
    const rec = c.req.param('rec')!;
    const src = c.req.param('src')!;
    const problem = protocolProblem(c);
    if (problem !== null) {
      return sendError(ObjectUploadInitResponseType, variant('internal', { message: problem }));
    }
    try {
      await requireAccess(c, { repo, workspace: ws, record: rec, source: src }, 'submit', `records/${rec}/sources/${src}/upload`);
      checkRecordAndSource(ws, rec, src);
      const { hash, size } = await decodeBody(c, TransferUploadRequestType);
      checkHash('object hash', hash);
      if (size < 0n) {
        throw new DatasetPathError(ws, `records/${rec}/${src}`, `upload size must be non-negative, got ${size}`);
      }
      if (size > MAX_LOAD_BYTES) {
        throw new PayloadTooLargeError(`delivery size ${size} exceeds maximum ${MAX_LOAD_BYTES} bytes`);
      }

      const repoPath = getRepoPath(repo);
      const { deliveryType, address } = await resolveManualSourceDeliveryType(storage, repoPath, ws, rec, src);

      const known = await deliveryAdoptKnown(storage, repoPath, ws, { address, type: deliveryType }, hash);
      if (known !== null) {
        return sendSuccess(ObjectUploadInitResponseType, variant('completed', {
          hash: known.hash,
          size: BigInt(known.size),
        }));
      }

      const transferId = globalThis.crypto.randomUUID();
      const transfer: ObjectUpload = { repo, workspace: ws, record: rec, source: src, hash, size };
      await uploads.create(transferId, transfer);
      const partBytes = await uploads.createParts(transferId, transfer);
      return sendSuccess(ObjectUploadInitResponseType, variant('upload_parts', { id: transferId, partBytes }));
    } catch (err) {
      return sendRouteError(ObjectUploadInitResponseType, err);
    }
  });

  // GET /:rec/sources/:src/upload/:id/parts/:part — Get part upload URL
  app.get('/:rec/sources/:src/upload/:id/parts/:part', async (c) => {
    const repo = c.req.param('repo')!;
    const ws = c.req.param('ws')!;
    const rec = c.req.param('rec')!;
    const src = c.req.param('src')!;
    const id = c.req.param('id')!;
    const partParam = c.req.param('part')!;
    try {
      await requireAccess(c, { repo, workspace: ws, record: rec, source: src }, 'submit', `records/${rec}/sources/${src}/upload`);
      checkRecordAndSource(ws, rec, src);
      const transfer = await uploadAt(repo, ws, rec, src, id);
      if (!transfer) {
        return sendError(TransferPartResponseType, variant('internal', { message: 'transfer not found' }));
      }
      if ((await uploads.getCommitStatus(id)) !== null) {
        return sendError(TransferPartResponseType, variant('internal', { message: 'the upload is committed: it takes no more parts' }));
      }
      const partBytes = await uploads.getPartBytes(id);
      if (partBytes === null) {
        return sendError(TransferPartResponseType, variant('internal', { message: 'transfer was not planned as parts' }));
      }
      const count = transferPartCount(transfer.size, partBytes);
      const part = PART_PARAM.test(partParam) ? Number(partParam) : NaN;
      if (!Number.isSafeInteger(part) || part < 1 || part > count) {
        return sendError(TransferPartResponseType, variant('internal', {
          message: `no part ${partParam}: the upload has ${count} part${count === 1 ? '' : 's'}`,
        }));
      }
      const target = await uploads.getPartUpload(id, transfer, part);
      return sendSuccess(TransferPartResponseType, {
        url: resolveUrl(c, target.url),
        headers: new Map(Object.entries(target.headers)),
      });
    } catch (err) {
      return sendRouteError(TransferPartResponseType, err);
    }
  });

  // POST /:rec/sources/:src/upload/:id — Commit staged delivery upload
  app.post('/:rec/sources/:src/upload/:id', async (c) => {
    const repo = c.req.param('repo')!;
    const ws = c.req.param('ws')!;
    const rec = c.req.param('rec')!;
    const src = c.req.param('src')!;
    const id = c.req.param('id')!;
    const problem = protocolProblem(c);
    if (problem !== null) {
      return sendError(ObjectUploadDoneResponseType, variant('internal', { message: problem }));
    }
    try {
      await requireAccess(c, { repo, workspace: ws, record: rec, source: src }, 'submit', `records/${rec}/sources/${src}/upload`);
      checkRecordAndSource(ws, rec, src);
      const transfer = await uploadAt(repo, ws, rec, src, id);
      if (!transfer) {
        return sendError(ObjectUploadDoneResponseType, variant('internal', { message: 'transfer not found' }));
      }
      let status = await uploads.getCommitStatus(id);
      if (status === null || status.type === 'processing') {
        status = await within(uploads.commit(id, transfer), commitWaitMs);
      }
      status ??= await uploads.getCommitStatus(id);
      return sendObjectCommitStatus(transfer, status ?? variant('processing', none));
    } catch (err) {
      return sendRouteError(ObjectUploadDoneResponseType, err);
    }
  });

  // GET /:rec/sources/:src/upload/:id — Poll staged delivery upload commit
  app.get('/:rec/sources/:src/upload/:id', async (c) => {
    const repo = c.req.param('repo')!;
    const ws = c.req.param('ws')!;
    const rec = c.req.param('rec')!;
    const src = c.req.param('src')!;
    const id = c.req.param('id')!;
    try {
      await requireAccess(c, { repo, workspace: ws, record: rec, source: src }, 'submit', `records/${rec}/sources/${src}/upload`);
      checkRecordAndSource(ws, rec, src);
      const transfer = await uploadAt(repo, ws, rec, src, id);
      if (!transfer) {
        return sendError(ObjectUploadDoneResponseType, variant('internal', { message: 'transfer not found' }));
      }
      const status = await uploads.getCommitStatus(id);
      if (status === null) {
        return sendError(ObjectUploadDoneResponseType, variant('internal', { message: 'transfer not committed' }));
      }
      return sendObjectCommitStatus(transfer, status);
    } catch (err) {
      return sendRouteError(ObjectUploadDoneResponseType, err);
    }
  });

  // =========================================================================
  // Durable Manual Load Queue Routes
  // =========================================================================

  // POST /:rec/sources/:src/loads — Enqueue & kick FIFO drain for a manual load
  app.post('/:rec/sources/:src/loads', async (c) => {
    const repo = c.req.param('repo')!;
    const ws = c.req.param('ws')!;
    const rec = c.req.param('rec')!;
    const src = c.req.param('src')!;
    try {
      await requireAccess(c, { repo, workspace: ws, record: rec, source: src }, 'submit', `records/${rec}/sources/${src}/loads`);
      const query = wholeQuery(c, { wait: 0 });
      if (query instanceof Response) return query;
      const queryId = c.req.query('id') || undefined;
      if (queryId !== undefined) checkId('load id', queryId);

      const req = await decodeBody(c, RecordLoadRequestType);
      const actor = resolveSubmitActor(c, req.actor, options.callerOf);

      const repoPath = getRepoPath(repo);
      const job = await recordLoadSubmit(storage, repoPath, ws, rec, src, req.deliveryHash, {
        actor,
        ...(queryId !== undefined ? { id: queryId } : {}),
        force: req.force,
        verbose: req.verbose,
        ...(options.keep !== undefined ? { keep: options.keep } : {}),
      });

      const waitMs = Math.min(query.wait ?? 0, windowMs);
      let heard = null;
      try {
        heard = await transferBackend.recordLoads.execute(repo, ws, rec, src, job.id, {
          waitMs,
          signal: c.req.raw.signal,
        });
      } catch {
        // The load is durably queued in `storage.loads`; return its current state
        // so the caller can poll/recover instead of losing track of the job ID.
      }
      const latest = heard ?? (await storage.loads.get(repoPath, ws, job.id)) ?? job;
      return sendSuccess(RecordLoadAnswerType, { id: latest.id, state: latest.state });
    } catch (err) {
      return sendRouteError(RecordLoadAnswerType, err);
    }
  });

  // GET /:rec/loads — List manual loads for a record newest-first
  app.get('/:rec/loads', async (c) => {
    const repo = c.req.param('repo')!;
    const ws = c.req.param('ws')!;
    const rec = c.req.param('rec')!;
    try {
      const source = c.req.query('source') || undefined;
      await requireAccess(
        c,
        { repo, workspace: ws, record: rec, ...(source !== undefined ? { source } : {}) },
        'read',
        source !== undefined ? `records/${rec}/sources/${source}/loads` : `records/${rec}/loads`,
      );
      const window = wholeQuery(c, { limit: 1 });
      if (window instanceof Response) return window;
      const state = c.req.query('state') ?? '';
      if (state !== '' && !isState(state)) {
        return badQuery(`state must be one of ${[...states].join(', ')}, got '${state}'`);
      }
      const before = c.req.query('before') || undefined;
      checkRecordAndSource(ws, rec, source);
      if (before !== undefined) checkId('load id', before);

      const repoPath = getRepoPath(repo);
      if (await storage.refs.workspaceRead(repoPath, ws) === null) {
        throw new WorkspaceNotFoundError(ws);
      }
      const limit = Math.min(window.limit ?? RECORD_LOADS_PAGE_DEFAULT, RECORD_LOADS_PAGE_MAX);
      const page = await storage.loads.list(repoPath, ws, {
        record: rec,
        ...(source !== undefined ? { source } : {}),
        ...(isState(state) ? { state } : {}),
        ...(before !== undefined ? { before } : {}),
        limit,
      });
      return sendSuccess(RecordLoadPageType, {
        loads: page.loads.map(recordLoadToSummary),
        next: page.next !== undefined ? some(page.next) : none,
      });
    } catch (err) {
      return sendRouteError(RecordLoadPageType, err);
    }
  });

  // GET /:rec/loads/:id — Read a stored load job
  app.get('/:rec/loads/:id', async (c) => {
    const repo = c.req.param('repo')!;
    const ws = c.req.param('ws')!;
    const rec = c.req.param('rec')!;
    const id = c.req.param('id')!;
    try {
      await requireAccess(c, { repo, workspace: ws, record: rec, loadId: id }, 'read', `records/${rec}/loads/${id}`);
      checkRecordAndSource(ws, rec);
      checkId('load id', id);
      const job = await storage.loads.get(getRepoPath(repo), ws, id);
      if (job === null || job.record !== rec) throw new ExecutionNotFoundError(id);
      await requireAccess(c, { repo, workspace: ws, record: rec, source: job.source, loadId: id }, 'read', `records/${rec}/sources/${job.source}/loads/${id}`);
      return sendSuccess(RecordLoadJobType, job);
    } catch (err) {
      return sendRouteError(RecordLoadJobType, err);
    }
  });

  // GET /:rec/loads/:id/status[?wait=ms] — Long-poll manual load status
  app.get('/:rec/loads/:id/status', async (c) => {
    const repo = c.req.param('repo')!;
    const ws = c.req.param('ws')!;
    const rec = c.req.param('rec')!;
    const id = c.req.param('id')!;
    try {
      await requireAccess(c, { repo, workspace: ws, record: rec, loadId: id }, 'read', `records/${rec}/loads/${id}/status`);
      const query = wholeQuery(c, { wait: 0 });
      if (query instanceof Response) return query;
      checkRecordAndSource(ws, rec);
      checkId('load id', id);
      const repoPath = getRepoPath(repo);
      const initial = await storage.loads.get(repoPath, ws, id);
      if (initial === null || initial.record !== rec) throw new ExecutionNotFoundError(id);
      await requireAccess(c, { repo, workspace: ws, record: rec, source: initial.source, loadId: id }, 'read', `records/${rec}/sources/${initial.source}/loads/${id}/status`);
      const waitMs = Math.min(query.wait ?? 0, pollWaitMs);
      const job = await waitForLoad(repo, repoPath, ws, rec, id, waitMs, c.req.raw.signal, initial);
      return sendSuccess(RecordLoadAnswerType, { id: job.id, state: job.state });
    } catch (err) {
      return sendRouteError(RecordLoadAnswerType, err);
    }
  });

  // POST /:rec/loads/:id/cancel — Cancel a queued or running manual load
  app.post('/:rec/loads/:id/cancel', async (c) => {
    const repo = c.req.param('repo')!;
    const ws = c.req.param('ws')!;
    const rec = c.req.param('rec')!;
    const id = c.req.param('id')!;
    try {
      await requireAccess(c, { repo, workspace: ws, record: rec, loadId: id }, 'cancel', `records/${rec}/loads/${id}/cancel`);
      checkRecordAndSource(ws, rec);
      checkId('load id', id);
      const repoPath = getRepoPath(repo);
      const existing = await storage.loads.get(repoPath, ws, id);
      if (existing === null || existing.record !== rec) throw new ExecutionNotFoundError(id);
      await requireAccess(c, { repo, workspace: ws, record: rec, source: existing.source, loadId: id }, 'cancel', `records/${rec}/sources/${existing.source}/loads/${id}/cancel`);
      if (loadIsTerminal(existing.state)) {
        return sendSuccess(RecordLoadAnswerType, { id: existing.id, state: existing.state });
      }
      const by = callerOf(c);
      const asked = await storage.loads.requestCancel(repoPath, ws, id, {
        by: by === null ? none : some(by),
        at: new Date(),
      });
      if (asked === null) throw new ExecutionNotFoundError(id);
      await transferBackend.recordLoads.cancel(repo, ws, id);
      if (loadIsTerminal(asked.state)) {
        return sendSuccess(RecordLoadAnswerType, { id: asked.id, state: asked.state });
      }
      const settled = await waitForLoad(repo, repoPath, ws, rec, id, Math.min(CANCEL_WAIT_MS, pollWaitMs), c.req.raw.signal, asked);
      return sendSuccess(RecordLoadAnswerType, { id: settled.id, state: settled.state });
    } catch (err) {
      return sendRouteError(RecordLoadAnswerType, err);
    }
  });

  return app;
}
