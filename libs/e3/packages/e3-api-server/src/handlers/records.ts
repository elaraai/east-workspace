/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Handlers for record mutations and history.
 *
 * A mutation is the only write door into a record: it runs the mutation's pure
 * East program server-side under optimistic concurrency and appends an audited
 * commit.
 * History is a read of the commit chain. Both are workspace-scoped — a record's
 * state is live, so there is no package-scoped form.
 */

import { none, some, variant } from '@elaraai/east';
import { recordMutate, recordHistory, recordDescribe, recordCompact, DatasetNotFoundError } from '@elaraai/e3-core/portable';
import type { StorageBackend, TaskRunner, MutationOutcome } from '@elaraai/e3-core/portable';
import { sendSuccess, sendError } from '../beast2.js';
import { errorToVariant, sendRouteError } from '../errors.js';
import {
  MutationResultType,
  RecordHistoryResultType,
  RecordSignatureType,
  type MutationResult,
  type MutationCallRequest,
  type ExecuteLimits,
} from '../types.js';

// A mutation's output is stored as segments and never read whole, so of a
// call's limits it takes the time and how much of its stderr log a failure
// returns, and no result cap.
const DEFAULT_LIMITS = { timeoutMs: 60_000, maxLogBytes: 64 * 1024 };
const MAX_TIMEOUT_MS = 10 * 60_000;
const MAX_LOG_BYTES = 256 * 1024;

/** Wall-clock reserved (ms) below a caller's budget for a mutation or a
 *  compaction, for the final, non-preemptible commit write + response encode.
 *  Best-effort: a very large remote state write can still overrun, so the
 *  budget is a strong-but-not-hard bound on a typed terminal. Must stay below
 *  the smallest supported budget. */
const MUTATION_BUDGET_HEADROOM_MS = 2_000;

/** Reduce a caller's wall-clock budget for a mutation or a compaction by the
 *  commit/encode headroom, flooring at 1ms. Returns undefined when no budget is
 *  supplied (the default local behaviour — no gateway, so no cap). Pure;
 *  unit-tested directly. */
export function effectiveBudgetMs(budgetMs: number | undefined): number | undefined {
  if (budgetMs === undefined) return undefined;
  return Math.max(1, budgetMs - MUTATION_BUDGET_HEADROOM_MS);
}

/** Per-call mutation controls supplied by the server boundary (not the client
 *  body): a wall-clock budget, a request/deadline abort signal, and an
 *  idempotency key carried out-of-band (HTTP header). */
export interface MutationCallControls {
  /** Wall-clock budget for the whole call (e.g. a cloud gateway timeout). */
  budgetMs?: number;
  /** Request abort signal (e.g. client disconnect). */
  signal?: AbortSignal;
  /** Client idempotency key (the `Idempotency-Key` header). */
  idempotencyKey?: string;
  /** Pass `-v` to the reducer's runner (known runtimes only) — timing/perf to
   *  stderr. Runtime-only; never affects hashing or caching. */
  verbose?: boolean;
}

function resolveLimits(limits: { type: 'some'; value: ExecuteLimits } | { type: 'none'; value: null }) {
  const req = limits.type === 'some' ? limits.value : undefined;
  const timeoutMs = Math.min(req && req.timeoutMs.type === 'some' ? Number(req.timeoutMs.value) : DEFAULT_LIMITS.timeoutMs, MAX_TIMEOUT_MS);
  const maxLogBytes = Math.min(req && req.maxLogBytes.type === 'some' ? Number(req.maxLogBytes.value) : DEFAULT_LIMITS.maxLogBytes, MAX_LOG_BYTES);
  return { timeoutMs: Math.max(1, timeoutMs), maxLogBytes: Math.max(0, maxLogBytes) };
}

/**
 * The wire result of an e3-core mutation outcome, as the mutation and compact
 * routes answer it.
 *
 * @remarks
 * A host answers a record operation e3-core exports and no route serves —
 * `recordSystemCommit` for a rollback or a restore, say — with it, so a
 * client reads its answer as it reads a mutation's.
 *
 * @param outcome - What the operation came to
 * @returns The `MutationResultType` value
 */
export function mutationResultOf(outcome: MutationOutcome): MutationResult {
  switch (outcome.kind) {
    case 'committed':
      return { outcome: variant('committed', { commitHash: outcome.commitHash, stateHash: outcome.stateHash }) };
    case 'invalid':
      return { outcome: variant('invalid', { message: outcome.message }) };
    case 'failed':
      return { outcome: variant('failed', { exitCode: BigInt(outcome.exitCode), stderr: outcome.stderr }) };
    case 'timed_out':
      return { outcome: variant('timed_out', { ms: BigInt(outcome.ms), stderr: outcome.stderr }) };
    case 'conflict':
      return {
        outcome: variant('conflict', {
          attempts: BigInt(outcome.attempts),
          detail: outcome.detail !== undefined ? some(outcome.detail) : none,
        }),
      };
  }
}

/**
 * Describe a record's mutations (name + extra arg types) so dynamic callers
 * can encode arguments.
 */
export async function describeRecord(
  storage: StorageBackend,
  repoPath: string,
  workspace: string,
  record: string,
): Promise<Response> {
  try {
    const sig = await recordDescribe(storage, repoPath, workspace, record);
    if (!sig) {
      return sendError(RecordSignatureType, errorToVariant(new DatasetNotFoundError(workspace, record)));
    }
    return sendSuccess(RecordSignatureType, sig);
  } catch (err) {
    return sendError(RecordSignatureType, errorToVariant(err));
  }
}

/**
 * Apply a mutation to a record synchronously, returning the terminal
 * MutationResult.
 *
 * When `authoritative` is true (an authenticated request), the server-derived
 * `actor` is recorded and the client-supplied `req.actor` is ignored, so the
 * audit trail attributes the commit to the verified principal and cannot be
 * forged. Without auth (single-tenant local), `req.actor` is honoured.
 *
 * `controls` carries server-boundary concerns the client body does not: a
 * wall-clock `budgetMs` (so the CAS loop returns a typed terminal before a
 * gateway timeout), an abort `signal` (e.g. client disconnect), and an
 * `idempotencyKey` (the `Idempotency-Key` header) so a retried call after a
 * gateway timeout does not double-apply, while the record remembers the key: it
 * remembers its last 16 keyed requests.
 *
 * @param controls - Optional per-call budget / abort signal / idempotency key.
 */
export async function callMutationSync(
  storage: StorageBackend,
  repoPath: string,
  runner: TaskRunner,
  workspace: string,
  record: string,
  mutation: string,
  req: MutationCallRequest,
  actor: string,
  authoritative: boolean,
  controls: MutationCallControls = {},
): Promise<Response> {
  try {
    const effectiveActor = !authoritative && req.actor.type === 'some' ? req.actor.value : actor;
    const outcome = await recordMutate(
      storage, runner, repoPath, workspace, record, mutation,
      req.args,
      {
        actor: effectiveActor,
        limits: resolveLimits(req.limits),
        budgetMs: effectiveBudgetMs(controls.budgetMs),
        signal: controls.signal,
        idempotencyKey: controls.idempotencyKey,
        verbose: controls.verbose,
      },
    );
    return sendSuccess(MutationResultType, mutationResultOf(outcome));
  } catch (err) {
    return sendError(MutationResultType, errorToVariant(err));
  }
}

/**
 * Compact a record's history, returning the terminal MutationResult of the
 * `$compact` commit.
 *
 * @param budgetMs - The host's deadline for the call, such as its request
 *   timeout. The compaction's retries stop the commit/encode headroom under
 *   it, and it answers `conflict`; omitted, they run their own window.
 */
export async function compactRecord(
  storage: StorageBackend,
  repoPath: string,
  workspace: string,
  record: string,
  actor: string,
  budgetMs?: number,
): Promise<Response> {
  try {
    const outcome = await recordCompact(storage, repoPath, workspace, record, { actor, budgetMs: effectiveBudgetMs(budgetMs) });
    return sendSuccess(MutationResultType, mutationResultOf(outcome));
  } catch (err) {
    return sendError(MutationResultType, errorToVariant(err));
  }
}

/**
 * Return a record's commit history, newest first, each commit with a preview
 * of its arguments, so a history says what a commit set as well as which
 * mutation ran.
 */
export async function getRecordHistory(
  storage: StorageBackend,
  repoPath: string,
  workspace: string,
  record: string,
  limit: number | undefined,
  from: string | undefined,
): Promise<Response> {
  try {
    const entries = await recordHistory(storage, repoPath, workspace, record, { limit, from, args: true });
    const commits = entries.map((e) => ({
      hash: e.hash,
      parent: e.commit.parent,
      state: e.commit.state,
      mutation: e.commit.mutation,
      actor: e.commit.actor,
      at: e.commit.at,
      delta: e.commit.delta,
      args: e.args === undefined ? none : some(e.args),
    }));
    return sendSuccess(RecordHistoryResultType, { commits });
  } catch (err) {
    return sendRouteError(RecordHistoryResultType, err);
  }
}
