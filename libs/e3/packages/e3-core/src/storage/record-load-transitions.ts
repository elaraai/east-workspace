/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Pure state transitions and ordering rules shared by every
 * {@link RecordLoadStore} backend (`LocalRecordLoadStore`,
 * `InMemoryRecordLoadStore`, `WebRecordLoadStore`, and cloud backends).
 *
 * Every store applies these inside its own atomic step (a cross-process L4
 * lock, an IndexedDB transaction, or a DynamoDB conditional/transactional
 * write) so the order loads run in, lease fencing, cancellation, expiry, and
 * listing behave identically everywhere.
 *
 * @packageDocumentation
 */

import { DateTimeType, IntegerType, StringType, compareFor, equalFor, none, some, variant } from '@elaraai/east';
import { decodeRecordLoadJob, type RecordLoadCancel, type RecordLoadExecutionRef, type RecordLoadJob, type RecordLoadState } from '@elaraai/e3-types';
import { RecordLoadCorruptError } from '../errors.js';
import type {
  RecordLoadClaim, RecordLoadClaimOptions, RecordLoadEnd, RecordLoadListOptions, RecordLoadListPage, RecordLoadSent,
} from './interfaces.js';

const compareInteger = compareFor(IntegerType);
const sameString = equalFor(StringType);
const compareDate = compareFor(DateTimeType);

/**
 * A load from the bytes a store keeps it in: how every store reads one.
 *
 * @param workspace - The workspace that keeps the load
 * @param id - The load's id
 * @param bytes - The stored bytes
 * @param at - Where the store keeps it, when that is somewhere a person can go
 * @returns The load
 * @throws {RecordLoadCorruptError} When the bytes are no load, naming it. A
 *   store passes over none: it fails what it was asked
 */
export function loadRead(workspace: string, id: string, bytes: Uint8Array, at?: string): RecordLoadJob {
  try {
    return decodeRecordLoadJob(bytes);
  } catch (err) {
    throw new RecordLoadCorruptError(workspace, id, err instanceof Error ? err : new Error(String(err)), at);
  }
}

/** Compares two loads of a workspace in the order they were sent. */
export function compareLoads(a: RecordLoadJob, b: RecordLoadJob): number {
  return compareInteger(a.place, b.place);
}

/**
 * A load as a store keeps it: given the place after every other its workspace
 * keeps.
 *
 * @param job - The load, as it was sent
 * @param kept - Every load the workspace keeps, in any order, those past their
 *   retention that the store has not removed among them
 * @returns The load, with its place
 */
export function loadPlaced(job: RecordLoadSent, kept: Iterable<RecordLoadJob>): RecordLoadJob {
  let last = 0n;
  for (const { place } of kept) if (compareInteger(place, last) > 0) last = place;
  return { ...job, place: last + 1n };
}

/** Whether a load state is terminal (no longer `queued` or `running`). */
export function loadIsTerminal(state: RecordLoadState): boolean {
  return state.type !== 'queued' && state.type !== 'running';
}

/** Whether a load that ended in `state` did what it was asked: it is kept for
 *  the job's `keep.succeeded`, and any other for its `keep.failed`. */
export function loadSucceeded(state: RecordLoadState): boolean {
  return state.type === 'committed' || state.type === 'noop' || state.type === 'cancelled';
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

/** A load leased to a worker from `options.now`. */
function loadLeased(job: RecordLoadJob, options: RecordLoadClaimOptions): RecordLoadJob {
  return {
    ...job,
    leaseOwner: some(options.owner),
    leaseUntil: some(new Date(options.now.getTime() + options.leaseMs)),
  };
}

/**
 * Hands a `running` load whose lease has run out to another worker, which ends
 * it: `undefined` while its worker still holds it. The worker before is refused
 * from then on ({@link loadOwnedBy}).
 */
export function loadHandedOver(job: RecordLoadJob, options: RecordLoadClaimOptions): RecordLoadJob | undefined {
  return loadLeaseExpired(job, options.now) ? loadLeased(job, options) : undefined;
}

/**
 * Claim a `queued` load for a worker with a bounded lease.
 */
export function loadClaimed(job: RecordLoadJob, options: RecordLoadClaimOptions): RecordLoadJob | undefined {
  if (job.state.type !== 'queued') return undefined;
  return { ...loadLeased(job, options), state: variant('running', null), startedAt: some(options.now) };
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

/** Whether a load matches `list()` filters (`record`, `source`, `state`). */
function loadListed(job: RecordLoadJob, options: Pick<RecordLoadListOptions, 'record' | 'source' | 'state'>): boolean {
  if (options.record !== undefined && !sameString(job.record, options.record)) return false;
  if (options.source !== undefined && !sameString(job.source, options.source)) return false;
  if (options.state !== undefined && job.state.type !== options.state) return false;
  return true;
}

/**
 * A page of a workspace's loads, the last sent first: those it asks for, of
 * those whose retention has not ended.
 *
 * @param kept - Every load the workspace keeps, in any order
 * @param options - What the page is of, and how many it holds at most
 * @param now - The time, in epoch milliseconds
 * @returns The page, and the place the next goes on from when more follow
 */
export function loadPage(kept: Iterable<RecordLoadJob>, options: RecordLoadListOptions, now: number): RecordLoadListPage {
  const { before, limit } = options;
  const listed = [...kept]
    .filter((job) => (before === undefined || compareInteger(job.place, before) < 0) && !loadExpired(job, now) && loadListed(job, options))
    .sort((a, b) => compareLoads(b, a));
  const loads = listed.slice(0, limit);
  return listed.length > limit ? { loads, next: loads[loads.length - 1]!.place } : { loads };
}

/**
 * What a worker is given of the queue of one `(workspace, record, source)`
 * ({@link RecordLoadStore.claimNext}).
 *
 * @param kept - The queue's loads whose retention has not ended, in any order
 * @param options - The worker, and its lease
 * @returns The claim, whose job the store writes; or `null` when a worker holds
 *   the running load, or none is queued
 */
export function planFifoClaim(kept: readonly RecordLoadJob[], options: RecordLoadClaimOptions): RecordLoadClaim | null {
  const jobs = [...kept].sort(compareLoads);
  const running = jobs.find((job) => job.state.type === 'running');
  if (running !== undefined) {
    const job = loadHandedOver(running, options);
    return job === undefined ? null : { job, left: true };
  }
  const head = jobs.find((job) => job.state.type === 'queued');
  const job = head === undefined ? undefined : loadClaimed(head, options);
  return job === undefined ? null : { job, left: false };
}
