/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Pure state transitions and FIFO ordering rules shared by every
 * {@link RecordLoadStore} backend (`LocalRecordLoadStore`,
 * `InMemoryRecordLoadStore`, `WebRecordLoadStore`, and cloud backends).
 *
 * Every store applies these inside its own atomic step (a cross-process L4
 * lock, an IndexedDB transaction, or a DynamoDB conditional/transactional
 * write) so strict per-`(workspace, record, source)` FIFO ordering, lease
 * fencing, cancellation, expiry, and filtering behave identically everywhere.
 *
 * @packageDocumentation
 */

import { DateTimeType, StringType, compareFor, equalFor, none, some, variant } from '@elaraai/east';
import type { RecordLoadCancel, RecordLoadExecutionRef, RecordLoadJob, RecordLoadState } from '@elaraai/e3-types';
import type { RecordLoadClaimOptions, RecordLoadEnd, RecordLoadListOptions } from './interfaces.js';

const compareString = compareFor(StringType);
const sameString = equalFor(StringType);
const compareDate = compareFor(DateTimeType);

/** Compare two load UUIDv7 ids in canonical ascending (FIFO) order. */
export function compareLoadIds(a: string, b: string): number {
  return compareString(a, b);
}

/** Whether a load state is terminal (no longer `queued` or `running`). */
export function loadIsTerminal(state: RecordLoadState): boolean {
  return state.type !== 'queued' && state.type !== 'running';
}

/** Whether a job belongs to the given `(record, source)` FIFO queue. */
export function loadMatchesSource(job: RecordLoadJob, record: string, source: string): boolean {
  return sameString(job.record, record) && sameString(job.source, source);
}

/** Whether a job's retention window has expired at `now` (epoch ms). */
export function loadExpired(job: RecordLoadJob, now: number): boolean {
  return job.expiresAt.getTime() <= now;
}

/** Whether a `running` job's worker lease has expired at `now`. */
export function loadLeaseExpired(job: RecordLoadJob, now: Date): boolean {
  if (job.state.type !== 'running') return false;
  if (job.leaseUntil.type === 'none') return true;
  return compareDate(job.leaseUntil.value, now) <= 0;
}

/** Whether a `running` job is currently owned by `owner`. */
export function loadOwnedBy(job: RecordLoadJob, owner: string): boolean {
  return job.state.type === 'running'
    && job.leaseOwner.type === 'some'
    && sameString(job.leaseOwner.value, owner);
}

/**
 * Mark an expired `running` load `lost` so a crashed worker never stalls the
 * per-source FIFO queue.
 */
export function loadMarkedLost(job: RecordLoadJob, now: Date, message: string): RecordLoadJob | undefined {
  if (!loadLeaseExpired(job, now)) return undefined;
  const expiresAt = new Date(now.getTime() + Number(job.keep.failed));
  return {
    ...job,
    state: variant('lost', { message }),
    endedAt: some(now),
    expiresAt,
    leaseOwner: none,
    leaseUntil: none,
  };
}

/**
 * Claim a `queued` FIFO head load for a worker with a bounded lease.
 */
export function loadClaimed(job: RecordLoadJob, options: RecordLoadClaimOptions): RecordLoadJob | undefined {
  if (job.state.type !== 'queued') return undefined;
  const leaseUntil = new Date(options.now.getTime() + options.leaseMs);
  return {
    ...job,
    state: variant('running', null),
    startedAt: some(options.now),
    leaseOwner: some(options.owner),
    leaseUntil: some(leaseUntil),
  };
}

/**
 * Extend the active lease of a `running` load owned by `owner`.
 * Returns `undefined` if the load ended or another owner holds it (fencing).
 */
export function loadHeartbeated(job: RecordLoadJob, owner: string, leaseUntil: Date): RecordLoadJob | undefined {
  if (!loadOwnedBy(job, owner)) return undefined;
  return {
    ...job,
    leaseUntil: some(leaseUntil),
  };
}

/**
 * Record the current execution ref `(taskHash, inputsHash, executionId)` on a
 * `running` load owned by `owner` so `executionFindCurrent` serves live and
 * failure logs without mutating the record ref.
 */
export function loadExecutionRecorded(
  job: RecordLoadJob,
  owner: string,
  execution: RecordLoadExecutionRef,
): RecordLoadJob | undefined {
  if (!loadOwnedBy(job, owner)) return undefined;
  return {
    ...job,
    execution: some(execution),
  };
}

/**
 * Transition a `running` load owned by `owner` to a terminal state.
 * First terminal state stands; a stale owner whose lease expired is fenced out.
 */
export function loadFinished(job: RecordLoadJob, owner: string, end: RecordLoadEnd): RecordLoadJob | undefined {
  if (!loadOwnedBy(job, owner)) return undefined;
  if (!loadIsTerminal(end.state)) {
    throw new RangeError(`record load finish state must be terminal, got '${end.state.type}'`);
  }
  return {
    ...job,
    state: end.state,
    endedAt: some(end.endedAt),
    expiresAt: end.expiresAt,
    leaseOwner: none,
    leaseUntil: none,
    ...(end.execution !== undefined ? { execution: some(end.execution) } : {}),
  };
}

/**
 * Request cancellation of a load:
 * - `queued`: immediately transitions to `cancelled` (unblocking FIFO right away)
 * - `running`: records first `cancel` request for the active worker to observe
 * - terminal: no-op (`undefined`)
 */
export function loadCancelRequested(job: RecordLoadJob, cancel: RecordLoadCancel): RecordLoadJob | undefined {
  if (job.state.type === 'queued') {
    const expiresAt = new Date(cancel.at.getTime() + Number(job.keep.succeeded));
    return {
      ...job,
      state: variant('cancelled', { by: cancel.by }),
      endedAt: some(cancel.at),
      expiresAt,
      cancel: some(cancel),
    };
  }
  if (job.state.type === 'running' && job.cancel.type === 'none') {
    return {
      ...job,
      cancel: some(cancel),
    };
  }
  return undefined;
}

/**
 * Whether a load matches `list()` filters (`record`, `source`, `state`).
 */
export function loadListed(
  job: RecordLoadJob,
  options: Pick<RecordLoadListOptions, 'record' | 'source' | 'state'>,
): boolean {
  if (options.record !== undefined && !sameString(job.record, options.record)) return false;
  if (options.source !== undefined && !sameString(job.source, options.source)) return false;
  if (options.state !== undefined && job.state.type !== options.state) return false;
  return true;
}

/**
 * Pure FIFO queue claim decision over all live jobs of a single
 * `(workspace, record, source)` queue, sorted ascending by UUIDv7 `id`.
 *
 * Returns:
 * - `lost`: any `running` jobs whose lease expired at `options.now` (to mark `lost`)
 * - `claim`: the oldest `queued` job if no unexpired `running` job blocks the queue, else `null`
 */
export function planFifoClaim(
  sourceJobsAsc: readonly RecordLoadJob[],
  options: RecordLoadClaimOptions,
): { lost: RecordLoadJob[]; claim: RecordLoadJob | null } {
  const lost: RecordLoadJob[] = [];
  for (const job of sourceJobsAsc) {
    if (job.state.type === 'running') {
      const marked = loadMarkedLost(job, options.now, 'worker lease expired before load finished');
      if (marked !== undefined) {
        lost.push(marked);
      } else {
        // An unexpired running job holds this source's FIFO slot.
        return { lost, claim: null };
      }
    }
  }
  const head = sourceJobsAsc.find((job) => job.state.type === 'queued');
  return {
    lost,
    claim: head !== undefined ? (loadClaimed(head, options) ?? null) : null,
  };
}
