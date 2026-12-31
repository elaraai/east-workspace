/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Local filesystem implementation of locking.
 *
 * Provides exclusive and shared locks on a resource — a workspace, a
 * workspace's dataflow, the repository's tasks, or one dataset's ref — using
 * pure Node.js primitives, no external commands (works on Linux, macOS,
 * Windows).
 *
 * Each resource's locks are files in `locks/<resource>/`, each holding a
 * beast2 {@link LockState}:
 * - Exclusive: `exclusive.beast2`, created atomically with its content;
 * - Shared: one `shared.<pid>.<token>.beast2` per holder;
 * - Progress: `progress.beast2`, what the exclusive holder last reported,
 *   stamped with its holder and acquisition, written whole by a rename — a
 *   file of its own, so a report never rewrites the lock — and read in its
 *   turn (`readReplacedFile`), so a poll in the reporting process never holds
 *   it open across a report's rename;
 * - Stale detection: the holder's process is gone (pid, start time and boot);
 *   an exclusive lock's file is then removed by one process at a time, whose
 *   turn is a lock's file too, `exclusive.beast2.stale`;
 * - Release: unlink the file, and the directory once it is empty.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { BlobType, DateTimeType, StructType, decodeBeast2For, encodeBeast2For, equalFor, none, variant } from '@elaraai/east';
import {
  LockHolderVariantType, LockProgressType, LockStateType,
  type LockHolderVariant, type LockOperation, type LockProgress, type LockState,
} from '@elaraai/e3-types';
import { WorkspaceLockError, checkName, lockStateToHolderInfo, type LockHolderInfo } from '../../errors.js';
import { getBootId, getPidStartTime, isProcessAlive } from '../../execution/processHelpers.js';
import { withKeyedLock } from '../../keyed-mutex.js';
import { atomicWriteFile, isTransientFsError, readReplacedFile, unlinkWithRetry as unlinkOrThrow } from './localHelpers.js';
import type { LockAcquireOptions, LockHandle, LockService } from '../interfaces.js';

/** Sleep helper for bounded filesystem-operation backoff. */
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Error reason to throw when an AbortSignal aborts a lock acquisition. */
function lockAbortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('aborted while waiting for the lock');
  error.name = 'AbortError';
  return error;
}

/** Sleep that rejects immediately when `signal` aborts, cleaning up both timer and listener. */
function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(lockAbortReason(signal));
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(lockAbortReason(signal!));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Errno codes meaning the volume genuinely cannot hardlink (as opposed to a
 *  transient Windows sharing violation). Only these demote to the O_EXCL
 *  fallback immediately; a transient EPERM/EACCES/EBUSY is retried first. */
const HARDLINK_UNSUPPORTED = new Set(['ENOSYS', 'EXDEV', 'EMLINK', 'EOPNOTSUPP']);
const LINK_MAX_ATTEMPTS = 25;
const UNLINK_MAX_ATTEMPTS = 10;

/** How often a lock file is written again when a release removed its
 *  resource's directory in between: the window is a few instructions wide. */
const DIRECTORY_GONE_ATTEMPTS = 5;

/** How often the making and the write wait out a directory a release is still
 *  removing, which Windows refuses until the removing call ends (one to three
 *  waits on GitHub's Windows runners); bounded as a rename's retries are. */
const DIRECTORY_REMOVING_ATTEMPTS = 25;

/** The exclusive lock's file in its resource's directory. */
const EXCLUSIVE = 'exclusive.beast2';

/** What the exclusive holder last reported of its progress, in its resource's
 *  directory. */
const PROGRESS = 'progress.beast2';

const encodeLockState = encodeBeast2For(LockStateType);
const decodeLockState = decodeBeast2For(LockStateType);

/** The holder a progress report is stamped with: the one that made it, and
 *  when it acquired the lock — a report a later holder finds is a crashed
 *  holder's, left behind. */
const HolderStampType = StructType({ holder: LockHolderVariantType, acquiredAt: DateTimeType });
const sameHolder = equalFor(HolderStampType);
const sameBytes = equalFor(BlobType);

/**
 * A progress report as a resource's `progress.beast2` holds it: what the
 * exclusive holder last reported, stamped with that holder and when it
 * acquired the lock.
 */
export const LockProgressRecordType = StructType({ holder: LockHolderVariantType, acquiredAt: DateTimeType, progress: LockProgressType });
const encodeProgressRecord = encodeBeast2For(LockProgressRecordType);
const decodeProgressRecord = decodeBeast2For(LockProgressRecordType);

/**
 * Unlink a lock file, retrying transient Windows sharing violations.
 *
 * A lock that ultimately resists deletion is left for stale-detection to
 * reclaim: a lingering lock only keeps OTHER acquirers out (fail-safe for the
 * no-lost-update invariant), so the final failure is swallowed rather than
 * thrown — but the bounded retry clears the common transient case promptly so a
 * just-released lock doesn't stall the next acquirer to the 30s timeout.
 */
async function unlinkWithRetry(targetPath: string): Promise<void> {
  await unlinkOrThrow(targetPath, UNLINK_MAX_ATTEMPTS).catch(() => { /* gone already, or left as said above */ });
}

/** Removes a resource's directory once its last lock has gone; one still in
 *  use, or already gone, is left as it is. */
async function removeIfEmpty(dir: string): Promise<void> {
  try {
    await fs.rmdir(dir);
  } catch {
    // Not empty: another holder, or a lock being created.
  }
}

/**
 * Runs `write` into a resource's directory, making the directory first. A
 * release removes a directory once its last lock has gone, which can land
 * between the making and the write, or inside the making: a recursive `mkdir`
 * that finds the directory there checks it with a `stat`, and fails `ENOENT`
 * when the release lands between the two. Either way both are made again.
 *
 * macOS reports a file created in a directory a release has just removed as
 * `EINVAL`, not `ENOENT`: a probe of this lock service on GitHub's macOS
 * runners met it a few times in each two thousand shared acquires, two side
 * by side, and never on Linux or Windows. It is made again the same way.
 *
 * On Windows the directory is "delete pending" while the call removing it
 * runs: making it, or creating a file in it, fails `EPERM` rather than
 * `ENOENT` until that call ends. So a transient error of the making or of the
 * create is waited out, with backoff, and both are made again. Nothing else
 * can meet a removal: once `write` has created its file the directory is not
 * empty, so a rename after it keeps only its own retries.
 */
async function writeInto<T>(dir: string, write: () => Promise<T>): Promise<T> {
  for (let gone = 0, removing = 0; ; ) {
    try {
      await fs.mkdir(dir, { recursive: true });
      return await write();
    } catch (err) {
      const { code, syscall } = err as NodeJS.ErrnoException;
      const making = syscall === 'mkdir' || syscall === 'open';
      // The directory went while it was made or written into: POSIX says ENOENT, macOS EINVAL for the create.
      if ((code === 'ENOENT' || (code === 'EINVAL' && making)) && ++gone < DIRECTORY_GONE_ATTEMPTS) continue;
      if (!making || !isTransientFsError(err) || removing >= DIRECTORY_REMOVING_ATTEMPTS - 1) throw err;
      await sleep(Math.min(2 ** removing++, 100));
    }
  }
}

// =============================================================================
// Types
// =============================================================================

/**
 * Handle to a held lock.
 * Call release() when done to free the lock.
 */
export interface WorkspaceLockHandle {
  readonly resource: string;
  readonly workspace: string;
  readonly lockPath: string;
  release(): Promise<void>;
  /** Record how far the holder's operation has got; a shared holder's report
   *  is not kept. */
  report(progress: LockProgress): Promise<void>;
}

/**
 * Options for acquiring a lock.
 */
export interface AcquireLockOptions {
  /** If true, wait for the lock to become available. Default: false */
  wait?: boolean;
  /** Timeout in milliseconds when wait=true. Default: 30000 */
  timeout?: number;
  /** Lock mode. Default: 'exclusive' */
  mode?: 'shared' | 'exclusive';
  /** Optional cancellation signal. Aborting rejects with `signal.reason` (or `AbortError`). */
  signal?: AbortSignal;
}

// =============================================================================
// Lock File Paths
// =============================================================================

/**
 * The directory a resource's locks are kept in: `locks/<resource>/`.
 *
 * @throws {InvalidNameError} When the resource cannot be one path segment
 */
function lockDir(repoPath: string, resource: string): string {
  checkName('lock', resource);
  return path.join(repoPath, 'locks', resource);
}

/** Path to the exclusive lock file for a resource. */
export function workspaceLockPath(repoPath: string, resource: string): string {
  return path.join(lockDir(repoPath, resource), EXCLUSIVE);
}

/** Whether a file of a resource's directory is a shared holder's. */
function isSharedLock(name: string): boolean {
  return name.startsWith('shared.') && name.endsWith('.beast2');
}

// =============================================================================
// Lock File I/O
// =============================================================================

/** What a lock file's bytes say, or `null` where they do not read. */
function lockStateOf(bytes: Uint8Array): LockState | null {
  try {
    return decodeLockState(bytes);
  } catch {
    return null;
  }
}

async function readLockState(lockPath: string): Promise<LockState | null> {
  try {
    return lockStateOf(await fs.readFile(lockPath));
  } catch {
    return null;
  }
}

// =============================================================================
// Stale Lock Detection
// =============================================================================

/**
 * Defense-in-depth grace before a present-but-empty/undecodable lock file is
 * reclaimed as stale.
 *
 * Every lock file is created *atomically with its content* — an exclusive lock
 * by a hard link, a shared one by a rename — so a held lock is never observed
 * empty and this branch does not fire for them. The grace still guards the
 * O_EXCL+write *fallback* used on filesystems without hardlink support, whose
 * file is empty until its write lands. Reclaiming such a file mid-creation
 * would admit a second holder — a silent lost update under the record
 * compare-and-swap in `writeIf`. The grace covers a create→write window
 * generously while staying far below the 30s lock-wait timeout, so a genuinely
 * crashed-mid-create remnant is still reclaimed promptly. Exported so tests can
 * pin the boundary without sleeping.
 */
export const EMPTY_LOCK_GRACE_MS = 1_000;

/**
 * Whether a lock's holder is still alive: a process that still runs, or a
 * cloud function, which its lease bounds instead.
 *
 * @param holder - The holder a lock's state names
 * @returns Whether the holder still holds the lock
 */
export async function isLockHolderAlive(holder: LockHolderVariant): Promise<boolean> {
  if (holder.type === 'process') {
    return isProcessAlive(Number(holder.value.pid), Number(holder.value.startTime), holder.value.bootId);
  }
  return true;
}

/** What a lock's file holds where its holder has died with it, or `null`. A
 *  file that cannot be read is nobody's to call dead. */
async function deadLock(lockPath: string): Promise<Uint8Array | null> {
  try {
    const bytes = await fs.readFile(lockPath);
    const state = lockStateOf(bytes);
    if (state !== null) return await isLockHolderAlive(state.holder) ? null : bytes;
    // Present-but-empty/undecodable. Only the O_EXCL fallback leaves a lock
    // file empty, until its write lands, so it is a crashed remnant only once
    // it has sat unfilled past the grace.
    return Date.now() - (await fs.stat(lockPath)).mtimeMs >= EMPTY_LOCK_GRACE_MS ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Removes an exclusive lock's file if its holder has died.
 *
 * @remarks
 * The next holder's file has the same name, so what was found dead may be
 * another's lock by the time it is removed. So one process at a time removes
 * it, in a turn, and only while the file is dead still and holds the bytes
 * that were found so: they name a process, when it began and when it took the
 * lock, and never come back once it has died. Where they name nobody, it is the
 * file's age that tells it from the next one.
 *
 * The turn is a file beside the lock's, made as an exclusive lock is, and
 * tried once: where another has it, that one is removing the dead lock. A turn
 * whose holder died is removed the same way before it is taken, in a turn of
 * its own. Nothing throws once the turn is taken, so what leaves one is a death
 * or a refused removal; or, on a volume without hard links, the write of its
 * own file that failed, and then it is dead once it is old enough.
 *
 * @param lockPath - The lock's file
 * @param operation - What the caller asks for the lock for
 * @throws What keeps the turn's file from being made
 */
async function removeIfDead(lockPath: string, operation: LockOperation): Promise<void> {
  const dead = await deadLock(lockPath);
  if (dead === null) return;
  const turn = `${lockPath}.stale`;
  await removeIfDead(turn, operation);
  if (!(await atomicCreateLockFile(turn, encodeLockState(await buildLockState(operation))))) return;
  const still = await deadLock(lockPath);
  if (still !== null && sameBytes(still, dead)) await unlinkWithRetry(lockPath);
  await unlinkWithRetry(turn);
}

/** Removes a shared lock's file if its holder has died: its name is that
 *  holder's alone, and nobody else's after it. */
async function removeDeadShared(file: string): Promise<void> {
  if (await deadLock(file) !== null) await unlinkWithRetry(file);
}

/** Return paths of all live shared lock files for a resource, cleaning the
 *  stale ones. */
async function liveSharedLocks(repoPath: string, resource: string): Promise<string[]> {
  const dir = lockDir(repoPath, resource);
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return [];
  }
  const shared = entries.filter(isSharedLock).map((name) => path.join(dir, name));
  await Promise.all(shared.map(removeDeadShared));
  const live: string[] = [];
  for (const file of shared) {
    try {
      await fs.access(file);
      live.push(file);
    } catch {
      // Cleaned as stale.
    }
  }
  return live;
}

/**
 * Removes the locks their holders left when they exited, of every resource
 * `owns` picks, and each resource's directory once it is empty. A lock a live
 * process holds is left for it to release, and one that cannot be removed is
 * left too.
 *
 * @param repoPath - Path to the e3 repository
 * @param owns - Whether a resource, by its name, is one to sweep
 */
export async function removeStaleLocks(repoPath: string, owns: (resource: string) => boolean): Promise<void> {
  let resources: string[];
  try {
    resources = await fs.readdir(path.join(repoPath, 'locks'));
  } catch {
    return; // No lock was ever taken
  }
  const removal = variant('removal', null);
  for (const resource of resources.filter(owns)) {
    try {
      // First a turn that a killed remover left, over a dead lock or alone.
      // Then the lock is taken, which removes what else the dead left of it,
      // and let go, which removes the report and the directory.
      const dir = lockDir(repoPath, resource);
      for (const file of await fs.readdir(dir)) {
        if (file.endsWith('.stale')) await removeIfDead(path.join(dir, file), removal);
      }
      await (await acquireWorkspaceLock(repoPath, resource, removal)).release();
    } catch {
      // Held by a live process, released meanwhile, or not to be removed.
    }
  }
}

// =============================================================================
// Lock Acquisition
// =============================================================================

async function buildLockState(operation: LockOperation): Promise<LockState> {
  const pid = process.pid;
  return {
    operation,
    holder: variant('process', {
      pid: BigInt(pid),
      bootId: await getBootId(),
      startTime: BigInt(await getPidStartTime(pid)),
      command: process.argv.join(' '),
    }),
    acquiredAt: new Date(),
    expiresAt: none,
  };
}

/**
 * Create `lockPath` already containing `data`, atomically, failing if it exists.
 *
 * `fs.open(path, 'wx')` claims the name atomically but leaves the file empty until
 * a second `write` lands — a window in which a concurrent acquirer can observe the
 * lock empty and reclaim it (see {@link EMPTY_LOCK_GRACE_MS}), admitting two
 * holders and a lost update under the record CAS. Writing the bytes to a private
 * `.partial` and hard-linking it into place removes the window entirely: the lock
 * name, the instant it exists, already holds the bytes. `link` fails with `EEXIST`
 * if the name is taken, giving the same mutual exclusion as O_EXCL.
 *
 * Falls back to O_EXCL+write on filesystems without hardlink support (rare — some
 * network/FAT mounts); there {@link EMPTY_LOCK_GRACE_MS} is the safety net.
 *
 * @returns true if we created the lock; false if another holder already has it.
 */
async function atomicCreateLockFile(lockPath: string, data: Uint8Array): Promise<boolean> {
  const tmp = `${lockPath}.${process.pid}.${randomBytes(6).toString('hex')}.partial`;
  try {
    await writeInto(path.dirname(lockPath), () => fs.writeFile(tmp, data));
    // Prefer the atomic create-with-content (hardlink). A transient Windows
    // EPERM/EACCES/EBUSY is RETRIED rather than demoted to the racy O_EXCL+write
    // path: demoting on transient contention was exactly how that fallback
    // stayed reachable on NTFS. Only a genuine "no hardlinks" code — or an
    // EPERM/EACCES that PERSISTS past the budget (a truly hardlink-less volume
    // that reports EPERM) — falls back, and it falls back rather than throwing,
    // so availability on such volumes is preserved.
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.link(tmp, lockPath);
        return true;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'EEXIST') return false; // another holder already has it
        if (code !== undefined && HARDLINK_UNSUPPORTED.has(code)) break; // no hardlinks → fallback
        if (isTransientFsError(err) && attempt < LINK_MAX_ATTEMPTS - 1) {
          await sleep(Math.min(2 ** attempt, 100)); // transient contention → retry
          continue;
        }
        break; // persistent EPERM/EACCES or unexpected error → fall back, don't throw
      }
    }
    // O_EXCL + write fallback. The brief empty window is covered by
    // EMPTY_LOCK_GRACE_MS in deadLock (and, on hardlink-less volumes, is the
    // only available create primitive).
    try {
      const fd = await fs.open(lockPath, 'wx');
      try { await fd.write(data); } finally { await fd.close(); }
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw err;
    }
  } finally {
    // The lock keeps the inode alive via its own hardlink; drop our temp name.
    await fs.unlink(tmp).catch(() => {});
  }
}

/** A lock taken: its file, and the state it holds — `null` for a shared one,
 *  whose reports are not kept. */
interface Held {
  lockPath: string;
  state: LockState | null;
}

/** Try once to acquire an exclusive lock. Returns what was taken, or null. */
async function tryExclusiveOnce(repoPath: string, resource: string, operation: LockOperation): Promise<Held | null> {
  const lockPath = workspaceLockPath(repoPath, resource);

  await removeIfDead(lockPath, operation);

  // Fail if any live shared locks exist
  if ((await liveSharedLocks(repoPath, resource)).length > 0) return null;

  // Atomic create-with-content — false (not us) if another holder beat us to it.
  const state = await buildLockState(operation);
  if (!(await atomicCreateLockFile(lockPath, encodeLockState(state)))) return null;

  // A shared acquirer may have written its file after the check above and
  // looked for ours before it existed, and so holds the lock. Each side
  // checks for the other only after its own file exists, so at most one of
  // them finds nothing, and one that finds the other backs out.
  if ((await liveSharedLocks(repoPath, resource)).length > 0) {
    await unlinkWithRetry(lockPath);
    return null;
  }
  return { lockPath, state };
}

/** Try once to acquire a shared lock. Returns what was taken, or null. */
async function trySharedOnce(repoPath: string, resource: string, operation: LockOperation): Promise<Held | null> {
  // A share is given beside a dead lock too, which is removed all the same: on
  // Windows its holder's pid can be used again, and from then on the lock would
  // seem held, and refuse every share.
  await removeIfDead(workspaceLockPath(repoPath, resource), operation);

  // Fail if a live exclusive lock exists
  if (await getWorkspaceLockState(repoPath, resource) !== null) return null;

  // Create our shared lock file, whole the moment it exists
  const sharedPath = path.join(lockDir(repoPath, resource), `shared.${process.pid}.${randomBytes(4).toString('hex')}.beast2`);
  const data = encodeLockState(await buildLockState(operation));
  await writeInto(path.dirname(sharedPath), () => atomicWriteFile(sharedPath, data));

  // Re-check that no exclusive lock appeared between our check and our write
  if (await getWorkspaceLockState(repoPath, resource) !== null) {
    try { await fs.unlink(sharedPath); } catch {}
    return null;
  }

  return { lockPath: sharedPath, state: null };
}

const POLL_INTERVAL_MS = 100;

/**
 * Acquire an exclusive or shared lock on a resource.
 *
 * Uses an atomic create-with-content (exclusive) or a per-holder file (shared),
 * in the resource's directory. Works on Linux, macOS, and Windows without
 * external commands.
 *
 * @throws {WorkspaceLockError} If the lock cannot be acquired
 * @throws {InvalidNameError} If the resource cannot be one path segment
 */
export async function acquireWorkspaceLock(
  repoPath: string,
  resource: string,
  operation: LockOperation,
  options: AcquireLockOptions = {}
): Promise<WorkspaceLockHandle> {
  // Validate the resource name first so malformed names always throw InvalidNameError.
  checkName('lock', resource);
  const signal = options.signal;
  if (signal?.aborted) throw lockAbortReason(signal);

  const isShared = options.mode === 'shared';
  const deadline = Date.now() + (options.wait ? (options.timeout ?? 30000) : 0);

  const tryOnce = isShared
    ? () => trySharedOnce(repoPath, resource, operation)
    : () => tryExclusiveOnce(repoPath, resource, operation);

  let taken = await tryOnce();
  if (taken !== null && signal?.aborted) {
    await unlinkWithRetry(taken.lockPath);
    await removeIfEmpty(path.dirname(taken.lockPath));
    throw lockAbortReason(signal);
  }

  while (taken === null && Date.now() < deadline) {
    if (signal?.aborted) throw lockAbortReason(signal);
    // Jitter the poll so a herd of losers released together don't re-stampede
    // the create in lock-step (which on Windows maximises sharing-violation churn).
    const delay = Math.min(POLL_INTERVAL_MS * (0.5 + Math.random()), Math.max(1, deadline - Date.now()));
    await sleepAbortable(delay, signal);
    taken = await tryOnce();
    if (taken !== null && signal?.aborted) {
      await unlinkWithRetry(taken.lockPath);
      await removeIfEmpty(path.dirname(taken.lockPath));
      throw lockAbortReason(signal);
    }
  }

  if (taken === null) {
    if (signal?.aborted) throw lockAbortReason(signal);
    const existingState = await getWorkspaceLockState(repoPath, resource);
    const holderInfo = existingState ? lockStateToHolderInfo(existingState) : undefined;
    throw new WorkspaceLockError(resource, holderInfo);
  }

  const { lockPath: held, state } = taken;
  const progressPath = path.join(path.dirname(held), PROGRESS);
  let released = false;
  // Reports land in order, one at a time, and the release waits for the last.
  let reporting: Promise<void> = Promise.resolve();
  return {
    resource,
    workspace: resource,
    lockPath: held,
    report(progress: LockProgress): Promise<void> {
      if (released || state === null) return Promise.resolve();
      const record = encodeProgressRecord({ holder: state.holder, acquiredAt: state.acquiredAt, progress });
      reporting = reporting.catch(() => {}).then(() => atomicWriteFile(progressPath, record));
      return reporting;
    },
    async release() {
      if (released) return;
      released = true;
      await reporting.catch(() => {});
      if (state !== null) await unlinkWithRetry(progressPath);
      await unlinkWithRetry(held);
      await removeIfEmpty(path.dirname(held));
    },
  };
}

/** Upper bound on how long a conditional write waits for its turn. What it does
 *  in it (read, compare, atomic rename) is microseconds, so a turn comes
 *  almost at once; the bound only matters if a holder crashed in one, whose
 *  lock the process-liveness check reclaims. */
const WRITE_TURN_TIMEOUT_MS = 30_000;

/**
 * Runs a read, compare and write of one record in the record's turn: no other
 * conditional write of it, by this process or another, runs meanwhile.
 *
 * @remarks
 * The lock is what holds other processes off. This process's own writers wait
 * for each other first, by a key in memory, so many of them at once never
 * stampede the lock. A read takes neither, so none waits for a writer's turn.
 *
 * @param repoPath - Path to the e3 repository
 * @param resource - The lock's name, one for the record: no workspace's own,
 *   so whichever lock the caller holds on the workspace is another
 * @param write - Reads, compares and writes
 * @returns What `write` returns
 * @throws {WorkspaceLockError} When the turn does not come in time
 */
export async function inWriteTurn<T>(repoPath: string, resource: string, write: () => Promise<T>): Promise<T> {
  return withKeyedLock(`w\0${repoPath}\0${resource}`, async () => {
    const lock = await acquireWorkspaceLock(repoPath, resource, variant('dataset_write', null), {
      mode: 'exclusive', wait: true, timeout: WRITE_TURN_TIMEOUT_MS,
    });
    try {
      return await write();
    } finally {
      await lock.release();
    }
  });
}

// =============================================================================
// Status Queries
// =============================================================================

/**
 * The state of a resource's exclusive lock, or `null` when none is held or its
 * holder has died. A look removes nothing: a dead lock's file stays until
 * somebody asks for the lock.
 */
export async function getWorkspaceLockState(
  repoPath: string,
  resource: string
): Promise<LockState | null> {
  const state = await readLockState(workspaceLockPath(repoPath, resource));
  return state !== null && await isLockHolderAlive(state.holder) ? state : null;
}

/** The holder of a resource's exclusive lock, or `null` when none is held. */
export async function getWorkspaceLockHolder(
  repoPath: string,
  resource: string
): Promise<LockHolderInfo | null> {
  const state = await getWorkspaceLockState(repoPath, resource);
  return state ? lockStateToHolderInfo(state) : null;
}

// =============================================================================
// LockService Interface Implementation
// =============================================================================

export class LocalLockService implements LockService {
  /**
   * Acquires a lock on a resource.
   *
   * @remarks
   * `null` means another holder has the resource in a mode this one cannot
   * share, as {@link LockService.acquire} says. Anything else that keeps the
   * lock from being taken — a filesystem error, a name no path can hold — is
   * thrown as it is, never reported as a lock held elsewhere, which would name
   * the wrong cause: a holder that does not exist.
   */
  async acquire(
    repo: string,
    resource: string,
    operation: LockOperation,
    options?: LockAcquireOptions
  ): Promise<LockHandle | null> {
    try {
      const handle = await acquireWorkspaceLock(repo, resource, operation, {
        wait: options?.wait ?? false,
        timeout: options?.timeout,
        mode: options?.mode ?? 'exclusive',
        signal: options?.signal,
      });
      return { resource, release: () => handle.release(), report: (progress) => handle.report(progress) };
    } catch (err) {
      if (err instanceof WorkspaceLockError) return null;
      throw err;
    }
  }

  getState(repo: string, resource: string): Promise<LockState | null> {
    return getWorkspaceLockState(repo, resource);
  }

  async getProgress(repo: string, resource: string): Promise<LockProgress | null> {
    const state = await getWorkspaceLockState(repo, resource);
    if (state === null) return null;
    let record: ReturnType<typeof decodeProgressRecord>;
    try {
      record = decodeProgressRecord(await readReplacedFile(path.join(lockDir(repo, resource), PROGRESS)));
    } catch {
      return null;
    }
    return sameHolder({ holder: record.holder, acquiredAt: record.acquiredAt }, { holder: state.holder, acquiredAt: state.acquiredAt })
      ? record.progress
      : null;
  }

  isHolderAlive(holder: LockHolderVariant): Promise<boolean> {
    return isLockHolderAlive(holder);
  }
}
