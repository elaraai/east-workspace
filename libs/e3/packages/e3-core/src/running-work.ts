/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The repository's tasks lock, and what holds it.
 *
 * Work that writes objects before a ref names them, or reads what a sweep or
 * an upgrade would change under it, holds the lock shared, and what must find
 * the repository still while it decides — gc, and an upgrade — holds it
 * exclusive, with every workspace's dataflow lock. Both go through the lock
 * service, so they hold any backend's repository.
 */

import { StringType, compareFor, variant } from '@elaraai/east';
import { InvalidNameError, RepositoryBusyError } from './errors.js';
import type { LockAcquireOptions, LockHandle, StorageBackend } from './storage/interfaces.js';

const compareWorkspaceName = compareFor(StringType);

/**
 * The lock gc takes exclusive, and every write that stores objects before a
 * ref names them holds shared, so the two never overlap: an ad-hoc task run
 * (`e3 run`), which has no dataflow lock, a record write, a dataset write
 * through the store's door, a deploy, and a package import. Each writes
 * objects it has not yet rooted, which a concurrent sweep would delete. A
 * package's or a workspace's export holds it too, since what it reads may be
 * named by nothing by the time it reads it, and an upgrade must not rewrite
 * it meanwhile.
 */
export const TASKS_LOCK = '#tasks';

/**
 * Runs `fn` holding the tasks lock shared, so a sweep cannot run while it
 * does.
 *
 * @remarks
 * A write through the store's door stores objects before anything names them
 * — a delivery's segments, a delta, an index build's output — exactly as an
 * ad-hoc task run does, and the answer is the same one: gc takes this lock
 * exclusively, so the two never overlap and none of it needs rooting. Without
 * it a sweep landing mid-write deletes objects the ref it is about to write
 * names.
 *
 * When `held` is given — the caller already holds the tasks lock shared —
 * `fn` runs under it without acquiring a second shared hold, which prevents
 * re-entrant FIFO self-deadlock under a queued exclusive waiter.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param fn - the work, given the held tasks lock handle
 * @param held - an already-held shared tasks lock, if any
 * @returns what `fn` returns
 * @throws {Error} When a garbage collection or an upgrade holds the
 *   repository.
 */
export async function withRunningWork<T>(
  storage: StorageBackend,
  repo: string,
  fn: (tasksLock: LockHandle) => Promise<T>,
  held?: LockHandle,
): Promise<T> {
  if (held !== undefined) return fn(held);
  const lock = await acquireRunningWork(storage, repo);
  try {
    return await fn(lock);
  } finally {
    await lock.release();
  }
}

/**
 * Takes the tasks lock shared, as {@link withRunningWork} holds it: for work
 * that acquires L1 (`TASKS_LOCK`) ahead of workspace locks (L2) and dataflow
 * locks (L3) under the global 4-level lock hierarchy.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param signal - Optional cancellation signal
 * @returns The lock, which the caller releases
 * @throws {Error} When a garbage collection or an upgrade holds the
 *   repository.
 */
export async function acquireRunningWork(
  storage: StorageBackend,
  repo: string,
  signal?: AbortSignal,
): Promise<LockHandle> {
  const options: LockAcquireOptions = signal !== undefined ? { mode: 'shared', signal } : { mode: 'shared' };
  const lock = await storage.locks.acquire(repo, TASKS_LOCK, variant('dataflow', null), options);
  if (!lock) throw new Error('a garbage collection or an upgrade holds this repository — retry when it finishes');
  return lock;
}

/** How {@link withRepositoryHeld} takes the repository. */
export interface RepositoryHoldOptions {
  /** What holds the repository, which a refusal begins with. */
  doing: string;
  /** How long to wait for each lock, in milliseconds; unset, a lock held
   *  elsewhere refuses at once. */
  wait?: number;
  /** Optional cancellation signal while waiting for locks. */
  signal?: AbortSignal;
}

/**
 * Runs `fn` with the repository held still: the tasks lock exclusive (L1), so
 * no write that stores objects before a ref names them runs, and every
 * workspace's dataflow lock (L3) in canonical `compareFor(StringType)` order,
 * so no dataflow runs.
 *
 * @remarks
 * What gc decides from, and what an upgrade rewrites, must not change under
 * it. Locks are acquired in strict L1 -> sorted-L3 order and released in
 * reverse (LIFO) order once `fn` settles, whether or not it throws.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param options - What holds the repository, and how long to wait for it
 * @param fn - the work
 * @returns what `fn` returns
 * @throws {RepositoryBusyError} When a task is running in the repository, or
 *   a dataflow in one of its workspaces, beginning with `options.doing`.
 */
export async function withRepositoryHeld<T>(
  storage: StorageBackend,
  repo: string,
  options: RepositoryHoldOptions,
  fn: () => Promise<T>
): Promise<T> {
  const deadline = options.wait !== undefined ? Date.now() + options.wait : undefined;
  const acquireOptions = (): LockAcquireOptions => {
    const base: LockAcquireOptions = {
      ...(options.signal !== undefined && { signal: options.signal }),
    };
    if (deadline === undefined) return base;
    const remaining = Math.max(0, deadline - Date.now());
    return remaining > 0 ? { ...base, wait: true, timeout: remaining } : base;
  };
  const locks: LockHandle[] = [];
  let bodyError: unknown;
  let bodyFailed = false;
  try {
    const tasks = await storage.locks.acquire(repo, TASKS_LOCK, variant('dataflow', null), acquireOptions());
    if (tasks === null) {
      // Only attribute a busy workspace when TASKS_LOCK is held shared (not by
      // another exclusive gc/upgrade) and the holder of `${ws}#dataflow` is an
      // actual dataflow (not e.g. workspace_copy).
      let busyWorkspace: string | null = null;
      if ((await storage.locks.getState(repo, TASKS_LOCK)) === null) {
        const workspaces = [...(await storage.refs.workspaceList(repo))].sort(compareWorkspaceName);
        for (const ws of workspaces) {
          const dfState = await storage.locks.getState(repo, `${ws}#dataflow`);
          if (dfState !== null && dfState.operation.type === 'dataflow') {
            busyWorkspace = ws;
            break;
          }
        }
      }
      throw new RepositoryBusyError(options.doing, busyWorkspace);
    }
    locks.push(tasks);
    // Canonical sorted order across all workspaces obeys the global lock hierarchy.
    const workspaces = [...(await storage.refs.workspaceList(repo))].sort(compareWorkspaceName);
    for (const ws of workspaces) {
      const lock = await storage.locks.acquire(repo, `${ws}#dataflow`, variant('dataflow', null), acquireOptions());
      if (lock === null) {
        throw new RepositoryBusyError(options.doing, ws);
      }
      locks.push(lock);
    }
    return await fn();
  } catch (err) {
    bodyError = err;
    bodyFailed = true;
    throw err;
  } finally {
    // Release in strict reverse (LIFO) order: all L3 dataflow locks before L1 TASKS_LOCK.
    let releaseError: unknown;
    let hasReleaseError = false;
    for (let i = locks.length - 1; i >= 0; i--) {
      try {
        await locks[i]!.release();
      } catch (err) {
        if (!hasReleaseError) {
          releaseError = err;
          hasReleaseError = true;
        }
      }
    }
    if (hasReleaseError && !bodyFailed) {
      throw releaseError;
    }
    void bodyError;
  }
}

/** Maximum post-commit wake attempts across transient store/lock hiccups. */
const WAKE_MAX_ATTEMPTS = 3;

/**
 * Bump the workspace's durable wake generation after a live dataset or record
 * ref commit, retrying transient failures briefly before propagating.
 *
 * @remarks
 * Must be called strictly AFTER the ref write commits so a finalizing dataflow
 * either observes the new ref in its final scan or hits `'wake_changed'` on its
 * conditional terminal write. Retries absorb brief L4 `${ws}~state` lock
 * contention or transient cloud store errors; persistent failures propagate
 * (for keyed `recordMutate`, retrying with the same idempotency key re-invokes
 * this helper on replay).
 */
export async function wakeWorkspace(
  storage: StorageBackend,
  repo: string,
  workspace: string,
): Promise<void> {
  const states = storage.runStates(repo);
  for (let attempt = 1; ; attempt++) {
    try {
      await states.wake(repo, workspace);
      return;
    } catch (err) {
      if (err instanceof InvalidNameError || attempt >= WAKE_MAX_ATTEMPTS) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 20 * attempt));
    }
  }
}
