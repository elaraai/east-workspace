/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Portable {@link RecordLoadDispatch} that drains each `(repo, workspace,
 * record, source)` FIFO queue in-process (used by the local API server,
 * `e3-cli` local `e3 load`, and `e3-web`).
 *
 * Guarantees strict single-active-worker per source via
 * `StorageBackend.loads.claimNext`, periodic lease heartbeats and a lease check
 * right before each commit (`beforeCommit`), immediate in-process cancellation
 * (plus periodic store cancel polling for cross-process cancels), bounded
 * backoff retry when blocked by another host's lease or transient errors (zero
 * busy-spin), and a clean stop, which starts no load and waits for the one it
 * runs (`close()`). An error of the queue is retried, and raised to whoever
 * waits on it once a few tries in a row have failed.
 *
 * A load ends as its record says it did. One whose worker let its lease run out
 * is handed to the next worker, which reads what the record says of it and ends
 * it, and one whose run throws, or ends any other way than landing, is asked of
 * the record too, since a commit may land and its answer be lost.
 *
 * @packageDocumentation
 */

import { none, some, variant } from '@elaraai/east';
import type { RecordLoadJob, RecordLoadState } from '@elaraai/e3-types';
import { RepositoryBusyError, WorkspaceLockError } from '../errors.js';
import type { TaskRunner } from '../execution/interfaces.js';
import { recordLoad, recordLoadLanded, recordLoadOutcomeToState, recordLoadSettle, type RecordLoadOutcome } from '../record-load.js';
import type { RecordLoadClaim, RecordLoadEnd, StorageBackend } from '../storage/interfaces.js';
import { loadIsTerminal, loadSucceeded } from '../storage/record-load-transitions.js';
import { uuidv7 } from '../uuid.js';
import type { RecordLoadDispatch } from './interfaces.js';

/** Default lease duration for an in-process load worker (60s). */
export const DEFAULT_LOAD_LEASE_MS = 60_000;
/** Default lease heartbeat interval (15s). */
export const DEFAULT_LOAD_HEARTBEAT_MS = 15_000;
/** Default cancel poll interval for cross-process cancel detection (1s). */
export const DEFAULT_LOAD_CANCEL_POLL_MS = 1_000;

const MIN_BLOCKED_RETRY_MS = 250;
const MAX_BLOCKED_RETRY_MS = 2_000;
const ERROR_RETRY_BASE_MS = 500;
const ERROR_RETRY_MAX_MS = 5_000;
const LOCK_RETRY_WAIT_MS = 250;
const MAX_LOCK_RETRY_MS = 30_000;
const FINISH_RETRY_ATTEMPTS = 3;
const FINISH_RETRY_DELAY_MS = 100;
/** How many tries in a row to claim from a source's queue fail before those
 *  waiting on it are told why. */
const CLAIM_ERRORS_REPORTED = 3;
/** How many loads a page of a repository's queues holds. */
const QUEUES_PAGE = 200;
/** The longest wait between tries to read a repository's queues. */
const RESUME_RETRY_MAX_MS = 60_000;

export interface InProcessRecordLoadDispatchOptions {
  readonly storage: StorageBackend;
  readonly getRepoPath?: (repo: string) => string;
  readonly getRunner: (repoPath: string) => TaskRunner;
  readonly owner?: string;
  readonly leaseMs?: number;
  readonly heartbeatMs?: number;
  readonly cancelPollMs?: number;
  readonly now?: () => number;
  /** Optional stderr hook for local verbose invocations (`e3 load -v`). */
  readonly onStderr?: (chunk: string) => void;
  /** Optional single-job bound: stop draining this source once this job id reaches terminal state (for local CLI `e3 load`). */
  readonly stopAfterJobId?: string;
}

interface Waiter {
  /** The queue the load is in, by {@link sourceKey}. */
  readonly source: string;
  finish: (job: RecordLoadJob | null) => void;
  fail: (err: unknown) => void;
}

type DrainResult =
  | { readonly status: 'empty' }
  | { readonly status: 'blocked'; readonly retryAfterMs: number }
  /** The queue could not be read, for `cause`; or no runner could be had, and
   *  the load that needed it has ended saying so. */
  | { readonly status: 'error'; readonly cause?: unknown };

/**
 * In-process per-source FIFO drainer for manual composite-record loads.
 */
export class InProcessRecordLoadDispatch implements RecordLoadDispatch {
  private readonly owner: string;
  private readonly leaseMs: number;
  private readonly heartbeatMs: number;
  private readonly cancelPollMs: number;
  private readonly now: () => number;

  /** Active drain loop promise per `(repo, ws, record, source)`. */
  private readonly drains = new Map<string, Promise<void>>();
  /** Deduplicated backoff retry timers per `(repo, ws, record, source)`. */
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Consecutive claim error count per source (drives exponential backoff). */
  private readonly errorStreaks = new Map<string, number>();
  /** Sources flagged dirty while a drain was already active. */
  private readonly dirtySources = new Set<string>();
  /** Active AbortController per currently executing `(repo, ws, id)`. */
  private readonly activeCancels = new Map<string, AbortController>();
  /** Jobs explicitly cancelled locally so transient `loads.get` faults preserve `cancelled`. */
  private readonly localCancelled = new Set<string>();
  /** Waiters keyed by `(repo, ws, id)` resolved as soon as `id` ends. */
  private readonly waiters = new Map<string, Set<Waiter>>();
  /** The repositories whose queues this has gone on with, by name. */
  private readonly resumed = new Set<string>();
  private closed = false;
  /** Aborted by a {@link close} that cuts short what runs. */
  private stopping = new AbortController();

  constructor(private readonly options: InProcessRecordLoadDispatchOptions) {
    this.owner = options.owner ?? `worker:${uuidv7()}`;
    this.leaseMs = options.leaseMs ?? DEFAULT_LOAD_LEASE_MS;
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_LOAD_HEARTBEAT_MS;
    this.cancelPollMs = options.cancelPollMs ?? DEFAULT_LOAD_CANCEL_POLL_MS;
    this.now = options.now ?? Date.now;
  }

  execute(
    repo: string,
    workspace: string,
    record: string,
    source: string,
    id: string,
    options: { waitMs: number; signal?: AbortSignal },
  ): Promise<RecordLoadJob | null> {
    if (!this.closed) {
      this.ensureDrain(repo, workspace, record, source);
    }
    return this.wait(repo, workspace, id, options);
  }

  async wait(
    repo: string,
    workspace: string,
    id: string,
    options: { waitMs: number; signal?: AbortSignal },
  ): Promise<RecordLoadJob | null> {
    const repoPath = this.options.getRepoPath?.(repo) ?? repo;
    const current = await this.options.storage.loads.get(repoPath, workspace, id);
    if (current === null || loadIsTerminal(current.state)) return current;
    if (options.waitMs <= 0 || options.signal?.aborted || this.closed) return current;

    // Make sure a drain loop is running if this process can drain the queue.
    this.ensureDrain(repo, workspace, current.record, current.source);

    const key = jobKey(repo, workspace, id);
    const settled = await new Promise<RecordLoadJob | null>((resolve, reject) => {
      let doneCalled = false;
      let set = this.waiters.get(key);
      if (set === undefined) {
        set = new Set();
        this.waiters.set(key, set);
      }
      const ownedSet = set;
      const onAbort = (): void => done(null);
      const timer = setTimeout(() => done(null), options.waitMs);

      const settle = (answer: () => void): void => {
        if (doneCalled) return;
        doneCalled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        ownedSet.delete(waiter);
        if (ownedSet.size === 0 && this.waiters.get(key) === ownedSet) {
          this.waiters.delete(key);
        }
        answer();
      };
      const done = (value: RecordLoadJob | null): void => settle(() => resolve(value));

      const waiter: Waiter = {
        source: sourceKey(repo, workspace, current.record, current.source),
        finish: done,
        fail: (err) => settle(() => reject(err instanceof Error ? err : new Error(String(err)))),
      };
      ownedSet.add(waiter);
      options.signal?.addEventListener('abort', onAbort, { once: true });

      // Poll once after registering waiter to avoid missing a terminal write
      // that raced right before waiter registration.
      void this.options.storage.loads.get(repoPath, workspace, id).then((check) => {
        if (check === null || loadIsTerminal(check.state)) done(check);
      }, () => {});
    });
    if (settled !== null) return settled;
    if (options.signal?.aborted || this.closed) return null;
    return this.options.storage.loads.get(repoPath, workspace, id);
  }

  async cancel(repo: string, workspace: string, id: string): Promise<void> {
    const key = jobKey(repo, workspace, id);
    this.localCancelled.add(key);
    this.activeCancels.get(key)?.abort();
    const repoPath = this.options.getRepoPath?.(repo) ?? repo;
    const latest = await this.options.storage.loads.get(repoPath, workspace, id).catch(() => null);
    if (latest !== null && loadIsTerminal(latest.state)) {
      this.notifyWaiters(key, latest);
    }
  }

  resume(repo: string): void {
    if (this.closed || this.resumed.has(repo)) return;
    this.resumed.add(repo);
    void this.resumeQueues(repo);
  }

  async close(options: { abort?: boolean } = {}): Promise<void> {
    this.closed = true;
    for (const timer of this.retryTimers.values()) clearTimeout(timer);
    this.retryTimers.clear();
    this.dirtySources.clear();
    if (options.abort === true) {
      this.stopping.abort();
      for (const ctrl of this.activeCancels.values()) ctrl.abort();
    }
    for (const set of [...this.waiters.values()]) {
      for (const waiter of [...set]) waiter.finish(null);
    }
    this.waiters.clear();
    await Promise.all(this.drains.values());
  }

  open(): void {
    if (!this.closed) return;
    this.closed = false;
    this.stopping = new AbortController();
    this.resumed.clear();
  }

  /** Drains every source of a repository that holds a load that has not ended,
   *  reading the queues of a workspace again, less and less often, while they
   *  do not read: one's fault holds up no other's. */
  private async resumeQueues(repo: string): Promise<void> {
    const { loads, refs } = this.options.storage;
    const repoPath = this.options.getRepoPath?.(repo) ?? repo;
    let left: readonly string[] | null = null;
    for (let delay = ERROR_RETRY_BASE_MS; !this.closed; delay = Math.min(RESUME_RETRY_MAX_MS, delay * 2)) {
      const failed: string[] = [];
      try {
        left ??= await refs.workspaceList(repoPath);
        for (const workspace of left) {
          try {
            for (const state of ['running', 'queued'] as const) {
              let before: bigint | undefined;
              do {
                const page = await loads.list(repoPath, workspace, { state, limit: QUEUES_PAGE, ...(before !== undefined && { before }) });
                for (const { record, source } of page.loads) this.ensureDrain(repo, workspace, record, source);
                before = page.next;
              } while (before !== undefined);
            }
          } catch {
            failed.push(workspace);
          }
        }
        if (failed.length === 0) return;
        left = failed;
      } catch {
        // The workspaces could not be listed: asked again
      }
      await sleepInterruptible(delay, this.stopping.signal);
    }
  }

  private ensureDrain(repo: string, workspace: string, record: string, source: string): void {
    if (this.closed) return;
    const sKey = sourceKey(repo, workspace, record, source);
    if (this.drains.has(sKey)) {
      this.dirtySources.add(sKey);
      return;
    }
    const existingTimer = this.retryTimers.get(sKey);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      this.retryTimers.delete(sKey);
    }
    const retryAfterError = (cause: unknown): void => {
      const streak = (this.errorStreaks.get(sKey) ?? 0) + 1;
      this.errorStreaks.set(sKey, streak);
      if (cause !== undefined && streak >= CLAIM_ERRORS_REPORTED) this.failWaiters(sKey, cause);
      const delay = Math.min(ERROR_RETRY_MAX_MS, ERROR_RETRY_BASE_MS * Math.pow(2, Math.min(streak - 1, 4)));
      this.scheduleRetry(sKey, repo, workspace, record, source, delay);
    };
    const loop = this.drainSource(repo, workspace, record, source)
      .then((result) => {
        this.drains.delete(sKey);
        if (this.closed) return;
        const wasDirty = this.dirtySources.delete(sKey);
        if (result.status === 'empty') {
          this.errorStreaks.delete(sKey);
          if (wasDirty) this.ensureDrain(repo, workspace, record, source);
          return;
        }
        if (result.status === 'blocked') {
          this.errorStreaks.delete(sKey);
          this.scheduleRetry(sKey, repo, workspace, record, source, result.retryAfterMs);
          return;
        }
        retryAfterError(result.cause);
      })
      .catch((err: unknown) => {
        this.drains.delete(sKey);
        if (!this.closed) retryAfterError(err);
      });
    this.drains.set(sKey, loop);
  }

  /** Raises to everyone waiting on a load of a queue why it does not read. */
  private failWaiters(sKey: string, err: unknown): void {
    for (const set of [...this.waiters.values()]) {
      for (const waiter of [...set]) if (waiter.source === sKey) waiter.fail(err);
    }
  }

  private scheduleRetry(
    sKey: string,
    repo: string,
    workspace: string,
    record: string,
    source: string,
    delayMs: number,
  ): void {
    if (this.closed || this.retryTimers.has(sKey) || this.drains.has(sKey)) return;
    const timer = setTimeout(() => {
      this.retryTimers.delete(sKey);
      if (!this.closed) this.ensureDrain(repo, workspace, record, source);
    }, delayMs);
    (timer as unknown as { unref?: () => void }).unref?.();
    this.retryTimers.set(sKey, timer);
  }

  private async drainSource(repo: string, workspace: string, record: string, source: string): Promise<DrainResult> {
    const { storage, getRunner, stopAfterJobId } = this.options;
    const repoPath = this.options.getRepoPath?.(repo) ?? repo;
    for (;;) {
      if (this.closed) return { status: 'empty' };
      let claim: RecordLoadClaim | null;
      try {
        claim = await storage.loads.claimNext(repoPath, workspace, record, source, {
          owner: this.owner,
          now: new Date(this.now()),
          leaseMs: this.leaseMs,
        });
      } catch (cause) {
        return { status: 'error', cause };
      }
      if (claim === null) {
        return this.classifyIdle(repoPath, workspace, record, source);
      }
      const { job } = claim;
      this.errorStreaks.delete(sourceKey(repo, workspace, record, source));
      if (claim.left) {
        const settled = await this.settle(repoPath, job, 'its worker stopped answering before the load finished');
        if (settled !== null) this.notifyWaiters(jobKey(repo, workspace, job.id), settled);
        if (stopAfterJobId !== undefined && job.id === stopAfterJobId) return { status: 'empty' };
        continue;
      }
      let runner: TaskRunner;
      try {
        runner = getRunner(repoPath);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const failed = await this.finishAs(repoPath, job, variant('lost', { message }));
        if (failed !== null) this.notifyWaiters(jobKey(repo, workspace, job.id), failed);
        return { status: 'error' };
      }
      const finished = await this.runClaimedJob(repo, repoPath, job, runner);
      if (finished !== null) {
        this.notifyWaiters(jobKey(repo, workspace, job.id), finished);
      }
      if (stopAfterJobId !== undefined && job.id === stopAfterJobId) {
        return { status: 'empty' };
      }
    }
  }

  /**
   * Distinguish a source with no load left to run from one whose load another
   * worker holds, so we schedule bounded backoff instead of spinning at 0ms.
   * The load is looked at again though none is queued behind it: its worker may
   * have stopped, and then this one is to say how it ended.
   */
  private async classifyIdle(repoPath: string, workspace: string, record: string, source: string): Promise<DrainResult> {
    try {
      const [queued, running] = await Promise.all([
        this.options.storage.loads.list(repoPath, workspace, { record, source, state: 'queued', limit: 1 }),
        this.options.storage.loads.list(repoPath, workspace, { record, source, state: 'running', limit: 1 }),
      ]);
      const active = running.loads[0];
      if (queued.loads.length === 0 && active === undefined) return { status: 'empty' };
      if (active !== undefined && active.leaseUntil.type === 'some') {
        const remaining = active.leaseUntil.value.getTime() - this.now();
        const retryAfterMs = Math.max(MIN_BLOCKED_RETRY_MS, Math.min(MAX_BLOCKED_RETRY_MS, remaining > 0 ? remaining : MIN_BLOCKED_RETRY_MS));
        return { status: 'blocked', retryAfterMs };
      }
      return { status: 'blocked', retryAfterMs: MIN_BLOCKED_RETRY_MS };
    } catch (cause) {
      return { status: 'error', cause };
    }
  }

  private async runClaimedJob(
    repo: string,
    repoPath: string,
    job: RecordLoadJob,
    runner: TaskRunner,
  ): Promise<RecordLoadJob | null> {
    const { storage } = this.options;
    const jKey = jobKey(repo, job.workspace, job.id);
    const ctrl = new AbortController();
    this.activeCancels.set(jKey, ctrl);

    // If a cancel was already recorded before our worker started running, honor it immediately.
    if (job.cancel.type === 'some' || this.localCancelled.has(jKey)) {
      this.localCancelled.add(jKey);
      ctrl.abort();
    }

    const heartbeatTimer = setInterval(() => {
      const leaseUntil = new Date(this.now() + this.leaseMs);
      void storage.loads.heartbeat(repoPath, job.workspace, job.id, this.owner, leaseUntil).then((updated) => {
        if (updated === null) ctrl.abort();
      }, () => {});
    }, this.heartbeatMs);
    (heartbeatTimer as unknown as { unref?: () => void }).unref?.();

    const cancelTimer = setInterval(() => {
      void storage.loads.get(repoPath, job.workspace, job.id).then((live) => {
        if (live === null || live.cancel.type === 'some' || loadIsTerminal(live.state)) {
          if (live?.cancel.type === 'some') this.localCancelled.add(jKey);
          ctrl.abort();
        }
      }, () => {});
    }, this.cancelPollMs);
    (cancelTimer as unknown as { unref?: () => void }).unref?.();

    let outcome: RecordLoadOutcome;
    try {
      outcome = await this.executeWithLockRetry(repo, repoPath, job, runner, ctrl);
    } catch (err) {
      clearInterval(heartbeatTimer);
      clearInterval(cancelTimer);
      this.activeCancels.delete(jKey);
      this.localCancelled.delete(jKey);
      return this.settle(repoPath, job, err instanceof Error ? err.message : String(err));
    }

    clearInterval(heartbeatTimer);
    clearInterval(cancelTimer);
    this.activeCancels.delete(jKey);

    try {
      // Another worker holds the load now, and says how it ended
      if (outcome.kind === 'fenced') return null;

      const latest = await storage.loads.get(repoPath, job.workspace, job.id).catch(() => null);
      const cancelInfo = latest?.cancel.type === 'some'
        ? latest.cancel
        : job.cancel.type === 'some'
          ? job.cancel
          : this.localCancelled.has(jKey)
            ? some({ by: job.actor.length > 0 ? some(job.actor) : none, at: new Date(this.now()) })
            : job.cancel;
      const { state, execution } = recordLoadOutcomeToState(outcome, cancelInfo);
      const landed = outcome.kind === 'committed' || outcome.kind === 'noop' ? null : await recordLoadLanded(storage, repoPath, job);
      return await this.finishAs(repoPath, job, landed ?? state, execution);
    } catch {
      // The record could not be asked: the lease runs out, and the worker that
      // takes the load over asks it
      return null;
    } finally {
      this.localCancelled.delete(jKey);
    }
  }

  /**
   * Executes `recordLoad` with bounded retry on transient L1/L2 lock contention
   * (e.g. a concurrent `workspaceDeploy` or stop-the-world `repoGc`) so a queued
   * load is not permanently marked `lost` simply because a deploy ran at the
   * moment it was claimed.
   */
  private executeWithLockRetry(
    repo: string,
    repoPath: string,
    job: RecordLoadJob,
    runner: TaskRunner,
    ctrl: AbortController,
  ): Promise<RecordLoadOutcome> {
    const { storage, onStderr } = this.options;
    const { signal } = ctrl;
    const jKey = jobKey(repo, job.workspace, job.id);
    return this.withLockRetry(signal, () => recordLoad(
      storage,
      runner,
      repoPath,
      job.workspace,
      job.record,
      job.source,
      job.deliveryHash,
      {
        actor: job.actor,
        taskName: `${job.record}.${job.source}`,
        loadId: job.id,
        manual: true,
        force: job.force,
        verbose: job.verbose,
        signal,
        ...(onStderr !== undefined ? { onStderr } : {}),
        beforeCommit: async () => {
          const leaseUntil = new Date(this.now() + this.leaseMs);
          const renewed = await storage.loads.heartbeat(repoPath, job.workspace, job.id, this.owner, leaseUntil);
          if (renewed === null) return false;
          if (renewed.cancel.type === 'some') {
            this.localCancelled.add(jKey);
            ctrl.abort();
            return false;
          }
          return true;
        },
        onExecution: async (ref) => {
          await storage.loads.recordExecution(repoPath, job.workspace, job.id, this.owner, ref).catch(() => null);
        },
      },
    ));
  }

  /** Runs `work` again while a deploy or a collection holds what it locks, for
   *  {@link MAX_LOCK_RETRY_MS} at most, or until `signal` aborts. */
  private async withLockRetry<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const lockDeadline = this.now() + MAX_LOCK_RETRY_MS;
    for (;;) {
      try {
        return await work();
      } catch (err) {
        const transientLock = err instanceof WorkspaceLockError || err instanceof RepositoryBusyError;
        if (!transientLock || signal.aborted || this.now() >= lockDeadline) {
          throw err;
        }
        await sleepInterruptible(LOCK_RETRY_WAIT_MS, signal);
      }
    }
  }

  /**
   * Ends a load whose worker cannot say how it ended as the record says it did
   * (`recordLoadSettle`). `null` when the record cannot be asked, or another
   * worker holds the load by now: it stays `running`, and the worker its lease
   * next runs out on settles it.
   */
  private async settle(repoPath: string, job: RecordLoadJob, message: string): Promise<RecordLoadJob | null> {
    try {
      const state = await this.withLockRetry(this.stopping.signal, () => recordLoadSettle(this.options.storage, repoPath, job, message));
      return await this.finishAs(repoPath, job, state);
    } catch {
      return null;
    }
  }

  /** Ends a load this worker holds in `state`, kept for as long as the job says
   *  one that ended so is. */
  private finishAs(
    repoPath: string,
    job: RecordLoadJob,
    state: RecordLoadState,
    execution?: RecordLoadEnd['execution'],
  ): Promise<RecordLoadJob | null> {
    const endedAt = new Date(this.now());
    return this.finishWithRetry(repoPath, job.workspace, job.id, {
      state,
      endedAt,
      expiresAt: new Date(endedAt.getTime() + Number(loadSucceeded(state) ? job.keep.succeeded : job.keep.failed)),
      ...(execution !== undefined ? { execution } : {}),
    });
  }

  private async finishWithRetry(
    repoPath: string,
    workspace: string,
    id: string,
    end: RecordLoadEnd,
  ): Promise<RecordLoadJob | null> {
    for (let attempt = 1; attempt <= FINISH_RETRY_ATTEMPTS; attempt++) {
      try {
        return await this.options.storage.loads.finish(repoPath, workspace, id, this.owner, end);
      } catch {
        if (attempt === FINISH_RETRY_ATTEMPTS) return null;
        await new Promise((resolve) => setTimeout(resolve, FINISH_RETRY_DELAY_MS * attempt));
      }
    }
    return null;
  }

  private notifyWaiters(key: string, job: RecordLoadJob): void {
    const set = this.waiters.get(key);
    if (set === undefined) return;
    this.waiters.delete(key);
    for (const waiter of [...set]) waiter.finish(job);
  }
}

function sleepInterruptible(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    (timer as unknown as { unref?: () => void }).unref?.();
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function sourceKey(repo: string, workspace: string, record: string, source: string): string {
  return `${repo}\0${workspace}\0${record}\0${source}`;
}

function jobKey(repo: string, workspace: string, id: string): string {
  return `${repo}\0${workspace}\0${id}`;
}
