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
import {
  withSharedWorkspaceLock, recordAsked, recordMutate, recordHistory, recordDescribe, recordCompact, DatasetNotFoundError, MUTATION_BUDGET_HEADROOM_MS,
} from '@elaraai/e3-core/portable';
import type { StorageBackend, TaskRunner, MutationOutcome } from '@elaraai/e3-core/portable';
import { RECORD_PAGE_WAIT_MS } from '@elaraai/e3-types';
import { sendSuccess, sendError } from '../beast2.js';
import { errorToVariant, sendRouteError } from '../errors.js';
import {
  MutationResultType,
  MutationsResultType,
  type MutationsRequest,
  type MutationsResult,
  type RecordHeard,
  type SaveOutcome,
  RecordHistoryResultType,
  RecordSignatureType,
  type MutationResult,
  type ExecuteLimits,
} from '../types.js';

// A mutation's output is stored as segments and never read whole, so of a
// call's limits it takes the time and how much of its stderr log a failure
// returns, and no result cap.
const DEFAULT_LIMITS = { timeoutMs: 60_000, maxLogBytes: 64 * 1024 };
const MAX_TIMEOUT_MS = 10 * 60_000;
const MAX_LOG_BYTES = 256 * 1024;

/** Reduce a caller's wall-clock budget for a mutation or a compaction by the
 *  commit/encode headroom, flooring at 1ms. Returns undefined when no budget is
 *  supplied (the default local behaviour — no gateway, so no cap). Pure;
 *  unit-tested directly. */
export function effectiveBudgetMs(budgetMs: number | undefined): number | undefined {
  if (budgetMs === undefined) return undefined;
  return Math.max(1, budgetMs - MUTATION_BUDGET_HEADROOM_MS);
}

/** Per-call mutation controls supplied by the server boundary, not the client
 *  body. */
export interface MutationCallControls {
  /** Wall-clock budget for the whole call (e.g. a cloud gateway timeout). */
  budgetMs?: number;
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
    default: throw new Error(`'${outcome.kind}' is an outcome of a page's Save alone`);
  }
}

/** What a Save came to, as the answer to a page's request says it. */
function saveOutcomeOf(outcome: MutationOutcome): SaveOutcome {
  if (outcome.kind === 'unknown' || outcome.kind === 'not_saved') return variant(outcome.kind, null);
  return mutationResultOf(outcome).outcome;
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
 * Say what became of a page's earlier Saves, and apply several mutations of one record, one after another, each as its own
 * commit with its own outcome.
 *
 * One that is refused applied nothing, and the next is run all the same, as if each had come alone. One to whom others were
 * first at every try is left out with those after it: the record has not taken them, and the page sends them again. The
 * request is answered within the time that its page waits: after the first, none is begun that could not have its whole
 * time, and one that the request's time cuts is left out too. A request is carried out also where its connection is gone:
 * its page may have been loaded again, or left. What fails ends it, and is said beside the outcomes before it.
 *
 * With auth (`authoritative`) a commit names the verified identity as its `actor`; without, the one the request gives.
 *
 * @param requestBytes - The largest request this server takes, which a page's stay under
 */
export async function callMutationsSync(
  storage: StorageBackend,
  repoPath: string,
  runner: TaskRunner,
  workspace: string,
  record: string,
  req: MutationsRequest,
  actor: string,
  authoritative: boolean,
  requestBytes: number,
  controls: MutationCallControls = {},
): Promise<Response> {
  const from = req.from.type === 'some' ? req.from.value : undefined;
  const limits = resolveLimits(req.limits);

  const began = Date.now();
  const budgetMs = from === undefined ? controls.budgetMs : Math.min(controls.budgetMs ?? Infinity, RECORD_PAGE_WAIT_MS);
  const until = began + (effectiveBudgetMs(budgetMs) ?? Infinity);
  // From here on a mutation could not have its whole time
  const noneBegins = Math.min(until, began + RECORD_PAGE_WAIT_MS - limits.timeoutMs);

  let heard: RecordHeard | undefined;
  let asks: SaveOutcome[][] = [];
  const saves: SaveOutcome[] = [];
  const answer = (error: MutationsResult['error']): Response => sendSuccess(MutationsResultType, {
    heard: { begun: heard!.begun, count: heard!.count },
    requestBytes: BigInt(requestBytes),
    asks,
    saves,
    error,
  });

  try {
    await withSharedWorkspaceLock(storage, repoPath, workspace, undefined, async (lock, tasksLock) => {
      if (req.asks.length > 0 || req.saves.length === 0) {
        const now = await recordAsked(storage, repoPath, workspace, record, req.asks, req.close, until, lock, tasksLock);
        heard = now.heard;
        asks = now.said.map((outcomes) => outcomes.map(saveOutcomeOf));
      }
      for (const [i, { mutation, args }] of req.saves.entries()) {
        const number = (from?.first ?? 0n) + BigInt(i);
        const begins = i === 0 || Date.now() < noneBegins;
        const outcome = !begins ? undefined : await recordMutate(storage, runner, repoPath, workspace, record, mutation, args, {
          actor: !authoritative && req.actor.type === 'some' ? req.actor.value : actor,
          limits,
          lock,
          tasksLock,
          budgetMs: until === Infinity ? undefined : Math.max(1, until - Date.now()),
          verbose: controls.verbose,
          ...(from !== undefined && { from: { ...from, last: number, mayBeCut: i > 0 } }),
        });
        if (outcome === undefined || outcome.kind === 'cut') {
          // Left out, with those after it: that the record has not taken them is looked at last, since a copy of the
          // request may have been before it
          if (from === undefined) return;
          const left = { ...from, first: number, last: from.first + BigInt(req.saves.length - 1) };
          const now = await recordAsked(storage, repoPath, workspace, record, [left], false, until, lock, tasksLock);
          heard = now.heard;
          saves.push(...now.said[0]!.map(saveOutcomeOf));
          return;
        }
        heard = outcome.heard ?? heard ?? from?.since ?? { begun: '', count: 0n };
        saves.push(saveOutcomeOf(outcome));
      }
    });
    return answer(none);
  } catch (err) {
    if (heard === undefined) return sendRouteError(MutationsResultType, err);
    return answer(some(errorToVariant(err)));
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
