/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Routes for record mutations and history, mounted at
 * `/api/repos/:repo/workspaces/:ws/records`.
 *
 * Records hold live state, so — unlike functions — there is no package-scoped
 * form. A mutation is the only write door; history is a read of the chain.
 *
 * When auth is configured the committed `actor` is derived from the verified
 * identity (the client-supplied actor is ignored), so the audit trail cannot
 * be forged. Compaction is gated to an elevated role.
 *
 * A host whose requests have a time limit gives the routes its deadline, which
 * a mutation and a compaction answer under, and the page a history request
 * that names no limit is answered with.
 */

import { Hono } from 'hono';
import { variant } from '@elaraai/east';
import type { StorageBackend } from '@elaraai/e3-core/portable';
import { DEFAULT_BODY_MAX_BYTES, decodeBody, sendError, sendSuccess } from '../beast2.js';
import { errorToVariant, sendRouteError } from '../errors.js';
import type { Identity } from '../identity.js';
import { DATASET_BATCH_MAX } from '@elaraai/e3-types';
import { type MutationsRequest, MutationsRequestType, MutationsResultType, MutationResultType, RecordSignatureType } from '../types.js';
import { callMutationsSync, getRecordHistory, describeRecord, compactRecord } from '../handlers/records.js';
import type { GetRunner } from './functions.js';
import { badQuery, wholeQuery } from './query.js';

/** Roles allowed to compact a record's history (drops the prior chain). */
const COMPACT_ROLES = ['admin', 'owner'];

/** The audited actor + whether it is authoritative (auth-verified, so the
 *  client-supplied actor must be ignored). */
function resolveActor(identity: Identity | undefined): { actor: string; authoritative: boolean } {
  if (identity) return { actor: `auth:${identity.email ?? identity.sub}`, authoritative: true };
  return { actor: 'api', authoritative: false };
}

/** A page's name: eight random bytes, in hex. */
const PAGE = /^[0-9a-f]{16}$/;

/** What is wrong with how a request names pages and numbers, or null. */
function malformedPages({ asks, from }: MutationsRequest): string | null {
  const pages = from.type === 'some' ? [...asks, from.value] : asks;
  for (const { page, first } of pages) {
    if (!PAGE.test(page) || first < 1n) return 'a page is named by 16 hex digits, and numbers its Saves from 1';
  }
  let asked = 0n;
  for (const { first, last } of asks) {
    if (last < first) return 'a question names its first number, and its last';
    asked += last - first + 1n;
  }
  if (asked > BigInt(DATASET_BATCH_MAX)) return `a request asks about at most ${DATASET_BATCH_MAX} Saves`;
  return null;
}

/** Options for {@link createWorkspaceRecordRoutes}: the limits a host's
 *  requests have, which the local server, with none, leaves unset. */
export interface RecordRoutesOptions {
  /** A mutation's and a compaction's deadline, under the host's request
   *  timeout: each answers its typed outcome, `timed_out` or `conflict`, 2 s
   *  under it rather than outlasting it. Unset, neither has one but its own
   *  limits. */
  syncDeadlineMs?: number;
  /** The largest request body the host takes, in bytes, which a page's requests stay under. Unset, this server's own. */
  maxRequestBytes?: number;
  /** How many commits a history request may return at most (and the default
   *  when a request names no `limit`), the newest first; the client pages on
   *  from the last one's parent. Unset, no cap (the whole chain when omitted). */
  historyLimit?: number;
}

/**
 * Record routes, mounted at `/api/repos/:repo/workspaces/:ws/records`.
 *
 * @param storage - Storage backend
 * @param getRepoPath - A repository's identifier from its name
 * @param getRunner - Each repository's task runner, which a mutation's
 *   program runs on
 * @param options - The host's sync deadline, the largest request it takes, and
 *   its history page
 * @returns The routes
 * @throws {RangeError} When `syncDeadlineMs` is not a positive number of
 *   milliseconds, `maxRequestBytes` not a positive whole number of bytes, or
 *   `historyLimit` not a positive whole number of commits.
 */
export function createWorkspaceRecordRoutes(
  storage: StorageBackend,
  getRepoPath: (repo: string) => string,
  getRunner: GetRunner,
  options: RecordRoutesOptions = {},
) {
  // A limit no request could meet would refuse every one of them, or answer
  // each with nothing, so a host is told when it mounts the routes.
  if (options.syncDeadlineMs !== undefined && !(options.syncDeadlineMs > 0)) {
    throw new RangeError(`syncDeadlineMs must be a positive number of milliseconds, got ${options.syncDeadlineMs}`);
  }
  if (options.maxRequestBytes !== undefined && !(Number.isSafeInteger(options.maxRequestBytes) && options.maxRequestBytes >= 1)) {
    throw new RangeError(`maxRequestBytes must be a positive whole number of bytes, got ${options.maxRequestBytes}`);
  }
  if (options.historyLimit !== undefined && !(Number.isSafeInteger(options.historyLimit) && options.historyLimit >= 1)) {
    throw new RangeError(`historyLimit must be a positive whole number of commits, got ${options.historyLimit}`);
  }
  const app = new Hono<{ Variables: { identity?: Identity } }>();

  // GET /:rec — describe the record's mutations (for encoding arguments)
  app.get('/:rec', async (c) => {
    const repoPath = getRepoPath(c.req.param('repo')!);
    try {
      return await describeRecord(storage, repoPath, c.req.param('ws')!, c.req.param('rec')!);
    } catch (err) {
      return sendError(RecordSignatureType, errorToVariant(err));
    }
  });

  // GET /:rec/history?from=<hash>&limit=N — commit chain, newest first
  app.get('/:rec/history', async (c) => {
    const repoPath = getRepoPath(c.req.param('repo')!);
    // A limit of 0, or a malformed one, is refused rather than read as none:
    // an absent limit asks for the host's page, or the whole chain.
    const window = wholeQuery(c, { limit: 1 });
    if (window instanceof Response) return window;
    const from = c.req.query('from') || undefined;
    const limit = options.historyLimit === undefined
      ? window.limit
      : Math.min(window.limit ?? options.historyLimit, options.historyLimit);
    return getRecordHistory(storage, repoPath, c.req.param('ws')!, c.req.param('rec')!, limit, from);
  });

  // POST /:rec/mutations — apply several, one after another
  app.post('/:rec/mutations', async (c) => {
    const repoPath = getRepoPath(c.req.param('repo')!);
    try {
      const req = await decodeBody(c, MutationsRequestType);
      const malformed = malformedPages(req);
      if (malformed !== null) return badQuery(malformed);
      const { actor, authoritative } = resolveActor(c.get('identity'));
      return await callMutationsSync(
        storage, repoPath, getRunner(repoPath),
        c.req.param('ws')!, c.req.param('rec')!, req, actor, authoritative,
        options.maxRequestBytes ?? DEFAULT_BODY_MAX_BYTES,
        { verbose: c.req.query('verbose') === '1', budgetMs: options.syncDeadlineMs },
      );
    } catch (err) {
      return sendRouteError(MutationsResultType, err);
    }
  });

  // POST /:rec/mutations/:mut — where a page of an earlier release sends a Save. What it sent before may be in, so
  // nothing is said of that
  app.post('/:rec/mutations/:mut', () => {
    const message = 'This page is out of date. Load it again, then save.';
    return sendSuccess(MutationResultType, { outcome: variant('invalid', { message }) });
  });

  // POST /:rec/compact — drop the prior commit chain (elevated role when auth is on)
  app.post('/:rec/compact', async (c) => {
    const repoPath = getRepoPath(c.req.param('repo')!);
    const identity = c.get('identity');
    if (identity && !(identity.roles ?? []).some((r) => COMPACT_ROLES.includes(r))) {
      return sendError(MutationResultType, variant('permission_denied', { path: 'compact' }));
    }
    try {
      return await compactRecord(storage, repoPath, c.req.param('ws')!, c.req.param('rec')!, resolveActor(identity).actor, options.syncDeadlineMs);
    } catch (err) {
      return sendRouteError(MutationResultType, err);
    }
  });

  return app;
}
