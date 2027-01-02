/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Workspace operations for e3 repositories.
 *
 * Workspaces are mutable working copies of packages. They allow:
 * - Deploying a package to create a working environment
 * - Modifying data (inputs/outputs)
 * - Exporting changes back to a new package version
 *
 * A workspace's record is a `WorkspaceRecordType`: `none` from its creation
 * until a package is deployed, then its state. No record means the workspace
 * does not exist. A local repository keeps it at `workspaces/<name>.beast2`,
 * and its dataset refs at `workspaces/<ws>/data/<path>.beast2`.
 *
 * A deploy's `file` sources are read on the machine that has them
 * (`workspace-files.ts`). An export writes its zip to a stream here, as every
 * backend does; one to a file on this machine, or to a Node stream, is the
 * root entry's.
 */

import { compareFor, decodeBeast2For, encodeBeast2For, variant, none, some, StringType, type EastTypeValue, type option } from '@elaraai/east';
import {
  E3_RELEASE, ExecutionStatusType, PackageObjectType, WorkspaceRecordType, decodeEnvironmentSpec, decodeFunctionObject,
  decodeMigrationObject, decodeMutationObject, decodePackageObject, decodeRecordIndexObject, decodeRecordObject, isCollectionRoot,
} from '@elaraai/e3-types';
import type {
  DatasetRef, DeployProgress, InputPlan, InputPolicy, IntakeFile, IntakeStep, LockStatus, PackageObject, RecordDeployState,
  RecordDeployStep, RecordIndexPlan, RecordObject, RecordPlan, SchemaPolicy, WorkspaceState,
} from '@elaraai/e3-types';
import type { DatasetAdoptProgress, DatasetTaken, ObjectAdoptResult } from './dataset-adopt.js';
import { OBJECT_CONCURRENCY, eachAtMost } from './concurrency.js';
import { keptObject } from './memo.js';
import { taskObjectRead } from './tasks.js';
import { ZIP_RELEASE_ENTRY, addPackageObjects, packageObjectRead, packageResolve, writePackageZip } from './packages.js';
import { zipSinkOf } from './zip.js';
import type { PackageZipCheckpoint } from './transfer/types.js';
import { inputVersionVector, leafRefPaths, refPathToKeypath, writeRefsFromPackage } from './dataset-refs.js';
import { DeployRefs, deployStopped } from './deploy-refs.js';
import {
  WorkspaceNotFoundError,
  WorkspaceNotDeployedError,
  WorkspaceConflictError,
  WorkspaceExistsError,
  WorkspaceLockError,
  RecordDeployRefusedError,
  InvalidNameError,
  checkName,
  isWorkspaceHeld,
  lockStateToHolderInfo,
} from './errors.js';
import type { BatchResult, StorageBackend, LockHandle } from './storage/interfaces.js';
import type { TaskRunner } from './execution/interfaces.js';
import { buildDeployIndexes, commitDeployIndexes, commitDeployRecords, recordLeafType } from './records.js';
import { refBegunHere } from './record-pages.js';
import {
  planRecordDeployments, recordDeployCommits, runRecordMigrations, type PriorDeployment, type RecordLoadPlan,
} from './record-deploy.js';
import { planInputDeployments, refsKeepingInputs, structureInputs } from './input-deploy.js';
import { restoreCachedOutputs, type OutputsKept } from './dataflow.js';
import { TASKS_LOCK, withRunningWork } from './running-work.js';

const compareWorkspaceName = compareFor(StringType);

/** Error reason to throw when an AbortSignal aborts a lock wait. */
function copyAbortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('aborted while waiting for workspace copy locks');
  error.name = 'AbortError';
  return error;
}

/** Abortable sleep for workspace copy contention backoff. */
function sleepCopyAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(copyAbortReason(signal));
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(copyAbortReason(signal!));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Options for {@link workspaceCopy}.
 */
export interface WorkspaceCopyOptions {
  /** Wait for contending locks instead of failing immediately (releasing held locks on contention before retrying). Default: false */
  wait?: boolean;
  /** Maximum milliseconds to wait when `wait` is true. Default: 30000 */
  timeout?: number;
  /** Optional cancellation signal while waiting for locks. */
  signal?: AbortSignal;
  /**
   * Allow copying a source workspace while a dataflow run is active in it.
   * When `false` (default), `workspaceCopy` acquires `${from}#dataflow` at L3
   * to guarantee snapshot consistency between inputs and task outputs.
   */
  allowActiveDataflow?: boolean;
}

/**
 * List workspace names.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @returns Array of workspace names
 */
export async function workspaceList(storage: StorageBackend, repo: string): Promise<string[]> {
  return storage.refs.workspaceList(repo);
}

/**
 * A workspace as a listing gives it: its name, and its state when a package
 * is deployed to it.
 */
export interface WorkspaceListed {
  /** The workspace's name */
  readonly name: string;
  /** Its deployed state, or `null` while nothing is deployed to it */
  readonly state: WorkspaceState | null;
}

/**
 * List the workspaces with their states, in one read of the store
 * (`RefStore.workspaceReadAll`): what a listing serves, where listing the
 * names and reading each one's record again cost a read per workspace.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @returns Each workspace, with its state when deployed
 */
export async function workspaceListStates(storage: StorageBackend, repo: string): Promise<WorkspaceListed[]> {
  const decode = decodeBeast2For(WorkspaceRecordType);
  return [...await storage.refs.workspaceReadAll(repo)].map(([name, data]) => {
    const record = decode(data);
    return { name, state: record.type === 'none' ? null : record.value };
  });
}

/**
 * Write the record of a workspace being made: only where there is none of its
 * name, in one step to every other writer.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Workspace name
 * @param record - Its record: `none` for one with no package deployed
 * @throws {WorkspaceExistsError} When there is a workspace of this name
 * @internal
 */
export async function writeNewWorkspace(storage: StorageBackend, repo: string, name: string, record: option<WorkspaceState>): Promise<void> {
  try {
    await storage.refs.workspaceWrite(repo, name, encodeBeast2For(WorkspaceRecordType)(record), null);
  } catch (err) {
    if (err instanceof WorkspaceConflictError) throw new WorkspaceExistsError(name);
    throw err;
  }
}

/**
 * Read workspace state.
 * Returns { exists: false } if workspace doesn't exist.
 * Returns { exists: true, deployed: false } if workspace exists but not deployed.
 * Returns { exists: true, deployed: true, state } if workspace is deployed.
 */
async function readState(
  storage: StorageBackend,
  repo: string,
  name: string
): Promise<
  | { exists: false }
  | { exists: true; deployed: false }
  | { exists: true; deployed: true; state: WorkspaceState }
> {
  const data = await storage.refs.workspaceRead(repo, name);

  if (data === null) {
    return { exists: false };
  }

  const record = decodeBeast2For(WorkspaceRecordType)(data);
  if (record.type === 'none') {
    return { exists: true, deployed: false };
  }
  return { exists: true, deployed: true, state: record.value };
}

/**
 * Read a deployed workspace's state from its record alone: the one read says
 * whether the workspace is there and whether anything is deployed to it, so a
 * caller telling the two apart lists nothing.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Workspace name
 * @returns The workspace's state
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 * @throws {WorkspaceNotDeployedError} If workspace exists but has no package deployed
 */
export async function readStateOrThrow(storage: StorageBackend, repo: string, name: string): Promise<WorkspaceState> {
  const result = await readState(storage, repo, name);
  if (!result.exists) {
    throw new WorkspaceNotFoundError(name);
  }
  if (!result.deployed) {
    throw new WorkspaceNotDeployedError(name);
  }
  return result.state;
}


/**
 * Create an empty workspace.
 *
 * Creates an undeployed workspace: its record is `none`.
 * Use workspaceDeploy to deploy a package.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Workspace name
 * @throws {WorkspaceExistsError} If workspace already exists
 */
export async function workspaceCreate(
  storage: StorageBackend,
  repo: string,
  name: string
): Promise<void> {
  await writeNewWorkspace(storage, repo, name, none);
}

/**
 * Options for workspace removal.
 */
export interface WorkspaceRemoveOptions {
  /**
   * External workspace lock to use. If provided, the caller is responsible
   * for releasing the lock after the operation. If not provided, workspaceRemove
   * will acquire and release a lock internally.
   */
  lock?: LockHandle;
  /**
   * Whether to sweep what the store's removal left for later
   * ({@link workspaceSweep}) before returning, a batch at a time until it is
   * done. A host that serves the removal from a request with a time limit
   * passes `false` and runs the sweep from a job of its own.
   *
   * @defaultValue true
   */
  sweep?: boolean;
}

/**
 * Remove a workspace.
 *
 * Objects remain until repoGc is run.
 *
 * Acquires a workspace lock to prevent removing a workspace while a dataflow
 * is running. Throws WorkspaceLockError if the workspace is currently locked.
 *
 * @remarks
 * The removal goes in two phases, as `RefStore.workspaceRemove` and
 * `RefStore.workspaceSweep` divide it. The store's removal takes the
 * workspace's record, so the workspace is gone at once and its name free for
 * another, with everything under its name a store takes in one bounded call.
 * A store whose removal of a long-lived workspace's runs and run states would
 * outlast a request leaves them for its sweep, keyed by a generation the
 * removal retired, which a workspace of the same name never shares; the sweep
 * runs here in bounded batches until it is done, unless `options.sweep` is
 * false, when the host runs it ({@link workspaceSweep}). A removal cut short
 * in its sweep is not retried as a removal: the workspace is already gone,
 * and the sweep takes up what is left.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Workspace name
 * @param options - Optional settings including external lock, and whether to
 *   sweep what the removal left
 * @throws {InvalidNameError} If `name` is no workspace's name, before the lock
 *   is taken
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 * @throws {WorkspaceLockError} If workspace is locked by another process
 */
export async function workspaceRemove(
  storage: StorageBackend,
  repo: string,
  name: string,
  options: WorkspaceRemoveOptions = {}
): Promise<void> {
  // The name is checked as a workspace's before the lock is taken: a lock's
  // name may hold the `#` and `~` no workspace's may, so the lock store would
  // refuse a malformed one, if at all, as a lock's, and `main#dataflow` would
  // take the lock a run of main's dataflow holds.
  checkName('workspace', name);

  // Acquire lock if not provided externally
  const externalLock = options.lock;
  let lock: LockHandle | null = externalLock ?? null;
  if (!lock) {
    lock = await storage.locks.acquire(repo, name, variant('removal', null));
    if (!lock) {
      const state = await storage.locks.getState(repo, name);
      throw new WorkspaceLockError(name, state ? lockStateToHolderInfo(state) : undefined);
    }
  }
  try {
    // Check if workspace exists
    const existing = await storage.refs.workspaceRead(repo, name);
    if (existing === null) {
      throw new WorkspaceNotFoundError(name);
    }

    // The store's removal takes the record, and everything under the name it
    // takes at once: its dataset refs, its runs and their states, or what of
    // them it leaves for the sweep.
    await storage.refs.workspaceRemove(repo, name);
    if (options.sweep !== false) {
      for (let cursor: string | undefined; ;) {
        const batch = await workspaceSweep(storage, repo, cursor);
        if (batch.status === 'done') break;
        cursor = batch.cursor;
      }
    }
  } finally {
    // Only release the lock if we acquired it internally
    if (!externalLock) {
      await lock.release();
    }
  }
}

/**
 * Sweep what the removal of workspaces left for later, a bounded batch at a
 * time (`RefStore.workspaceSweep`): what a host whose requests have a time
 * limit runs from a job of its own, a batch per run, having removed the
 * workspace with `sweep: false` ({@link workspaceRemove}). Loop until the
 * batch answers `done`.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param cursor - Where the batch before stopped; none for the first
 * @returns Whether more batches remain, and where the next starts
 */
export async function workspaceSweep(storage: StorageBackend, repo: string, cursor?: string): Promise<BatchResult> {
  return storage.refs.workspaceSweep(repo, cursor);
}

/**
 * Copy a workspace within its repository: the target becomes the source as it
 * is now — its deployed package and every dataset ref, so each record's head
 * and indexes and each task's output with them, and nothing needs to run
 * again.
 *
 * @remarks
 * Within one repository every object is shared by its hash, so the copy reads
 * and writes refs only: its cost follows the number of datasets, never their
 * size. Nothing in the source changes, and a write to either workspace
 * afterwards leaves the other as it was.
 *
 * It holds the source shared, as a dataflow run or a dataset write does, so
 * the source's work goes on while it copies — a ref written meanwhile is
 * copied as it stood before the write or after it — and a deploy, a removal or
 * an export holding the source refuses the copy. It holds the target
 * exclusively, as a deploy does, so a copy onto a workspace a dataflow runs
 * in, or that a write, a deploy, a removal or an export holds, is refused. Both
 * locks name the copy (`workspace_copy`), so what either refuses, and what
 * reads them, sees a copy. And it holds the repository's running work
 * ({@link withRunningWork}): the refs it writes name objects the source may
 * stop naming as it goes on, which gc holding the repository still would
 * otherwise sweep before the target names them.
 *
 * A target that exists is replaced whole, as a removal would take it: its
 * refs, its dataflow's state and its runs go, and what the store's removal
 * leaves for its sweep is swept before the copy writes under the name
 * ({@link workspaceSweep}). So do the refs a copy cut short
 * left at a name no workspace has: a copy writes its record last, so a removal
 * finds no workspace there to remove. Its history starts at the copy, so it
 * names no run of its own, and its deployment's time is the source's.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param from - The workspace copied
 * @param to - The workspace it is copied to, made or replaced
 * @throws {InvalidNameError} When either name is no workspace's, or `to` is
 *   `from`, before a lock is taken
 * @throws {WorkspaceNotFoundError} When the source does not exist
 * @throws {WorkspaceLockError} When something holds the target — a dataflow
 *   runs in it, or a write, a deploy, a removal or an export holds it — or
 *   holds the source exclusively
 * @throws {WorkspaceConflictError} When another writer has made a workspace of
 *   the target's name since the copy removed what was there: the copy stopped
 *   part way, its refs written, and copying again finishes it
 * @throws {Error} When a garbage collection or an upgrade holds the repository
 */
export async function workspaceCopy(
  storage: StorageBackend,
  repo: string,
  from: string,
  to: string,
  options: WorkspaceCopyOptions = {},
): Promise<void> {
  // Checked before a lock is taken, as every lock's resource is: a lock's
  // name may hold the `#` and `~` no workspace's may.
  checkName('workspace', from);
  checkName('workspace', to);
  if (from === to) throw new InvalidNameError('workspace', to, 'is the workspace copied: a workspace cannot be copied onto itself');

  const signal = options.signal;
  if (signal?.aborted) throw copyAbortReason(signal);

  // Strict 4-level lock hierarchy:
  // L1: TASKS_LOCK (shared)
  // L2: [from (shared), to (exclusive)] in canonical compareFor(StringType) order
  // L3: from#dataflow (exclusive) unless allowActiveDataflow === true
  // Never hold L1 + min(ws) across a wait on max(ws) or L3: release and retry on contention.
  const firstIsSource = compareWorkspaceName(from, to) <= 0;
  const first = firstIsSource
    ? { ws: from, mode: 'shared' as const }
    : { ws: to, mode: 'exclusive' as const };
  const second = firstIsSource
    ? { ws: to, mode: 'exclusive' as const }
    : { ws: from, mode: 'shared' as const };

  const deadline = Date.now() + (options.wait === true ? (options.timeout ?? 30_000) : 0);
  const acquireOpts = signal !== undefined ? { signal } : {};

  let tasksLock: LockHandle | null = null;
  let firstLock: LockHandle | null = null;
  let secondLock: LockHandle | null = null;
  let sourceDataflowLock: LockHandle | null = null;

  const releaseAll = async (): Promise<void> => {
    const held = [sourceDataflowLock, secondLock, firstLock, tasksLock];
    sourceDataflowLock = null;
    secondLock = null;
    firstLock = null;
    tasksLock = null;
    for (const handle of held) {
      if (handle !== null) await handle.release().catch(() => {});
    }
  };

  for (;;) {
    if (signal?.aborted) throw copyAbortReason(signal);
    try {
      tasksLock = await storage.locks.acquire(repo, TASKS_LOCK, variant('dataflow', null), { mode: 'shared', ...acquireOpts });
      if (tasksLock === null) {
        if (options.wait === true && Date.now() < deadline) {
          await sleepCopyAbortable(Math.min(50 * (0.5 + Math.random()), Math.max(1, deadline - Date.now())), signal);
          continue;
        }
        throw new Error('a garbage collection or an upgrade holds this repository — retry when it finishes');
      }

      firstLock = await storage.locks.acquire(repo, first.ws, variant('workspace_copy', null), { mode: first.mode, ...acquireOpts });
      if (firstLock === null) {
        await releaseAll();
        if (options.wait === true && Date.now() < deadline) {
          await sleepCopyAbortable(Math.min(50 * (0.5 + Math.random()), Math.max(1, deadline - Date.now())), signal);
          continue;
        }
        const state = await storage.locks.getState(repo, first.ws);
        throw new WorkspaceLockError(first.ws, state ? lockStateToHolderInfo(state) : undefined);
      }

      secondLock = await storage.locks.acquire(repo, second.ws, variant('workspace_copy', null), { mode: second.mode, ...acquireOpts });
      if (secondLock === null) {
        await releaseAll();
        if (options.wait === true && Date.now() < deadline) {
          await sleepCopyAbortable(Math.min(50 * (0.5 + Math.random()), Math.max(1, deadline - Date.now())), signal);
          continue;
        }
        const state = await storage.locks.getState(repo, second.ws);
        throw new WorkspaceLockError(second.ws, state ? lockStateToHolderInfo(state) : undefined);
      }

      if (options.allowActiveDataflow !== true) {
        sourceDataflowLock = await storage.locks.acquire(repo, `${from}#dataflow`, variant('workspace_copy', null), acquireOpts);
        if (sourceDataflowLock === null) {
          await releaseAll();
          if (options.wait === true && Date.now() < deadline) {
            await sleepCopyAbortable(Math.min(50 * (0.5 + Math.random()), Math.max(1, deadline - Date.now())), signal);
            continue;
          }
          const state = await storage.locks.getState(repo, `${from}#dataflow`);
          throw new WorkspaceLockError(from, state ? lockStateToHolderInfo(state) : undefined);
        }
      }
      break;
    } catch (err) {
      await releaseAll();
      throw err;
    }
  }

  try {
    const record = await storage.refs.workspaceRead(repo, from);
    if (record === null) throw new WorkspaceNotFoundError(from);
    const deployed = decodeBeast2For(WorkspaceRecordType)(record);
    const refs = await storage.datasets.readAll(repo, from);

    // Every ref the target's name holds goes, a workspace's or those a
    // copy cut short left, and then a workspace's record, its runs with it.
    await storage.datasets.removeAll(repo, to);
    if (await storage.refs.workspaceRead(repo, to) !== null) {
      await storage.refs.workspaceRemove(repo, to);
      // What the store's removal left for its sweep — the runs of the
      // workspace replaced, say — goes now, as a removal's does: a copy
      // has no job to leave it to.
      for (let cursor: string | undefined; ;) {
        const batch = await storage.refs.workspaceSweep(repo, cursor);
        if (batch.status === 'done') break;
        cursor = batch.cursor;
      }
    }
    await eachAtMost([...refs], OBJECT_CONCURRENCY, ([path, ref]) => storage.datasets.write(repo, to, path, refBegunHere(path, ref)));
    // The record last, as a deploy writes it: a copy cut short leaves no
    // workspace that reads as whole. There is none of the name by now, unless
    // another writer has made one.
    try {
      await storage.refs.workspaceWrite(repo, to, encodeBeast2For(WorkspaceRecordType)(
        deployed.type === 'some' ? some({ ...deployed.value, currentRunId: none }) : none), null);
    } catch (err) {
      if (!(err instanceof WorkspaceConflictError)) throw err;
      throw new WorkspaceConflictError(
        to, `the copy of '${from}' to '${to}' stopped part way: another writer has made a workspace '${to}' meanwhile. Copy again.`, err,
      );
    }
  } finally {
    await releaseAll();
  }
}

/**
 * Get the full state for a workspace.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Workspace name
 * @returns Workspace state, or null if workspace doesn't exist or is not deployed
 */
export async function workspaceGetState(
  storage: StorageBackend,
  repo: string,
  name: string
): Promise<WorkspaceState | null> {
  const result = await readState(storage, repo, name);
  if (!result.exists || !result.deployed) {
    return null;
  }
  return result.state;
}

/**
 * Get the deployed package for a workspace.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Workspace name
 * @returns Package name, version, and hash
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 * @throws {WorkspaceNotDeployedError} If workspace exists but has no package deployed
 */
export async function workspaceGetPackage(
  storage: StorageBackend,
  repo: string,
  name: string
): Promise<{ name: string; version: string; hash: string }> {
  const state = await readStateOrThrow(storage, repo, name);
  return {
    name: state.packageName,
    version: state.packageVersion,
    hash: state.packageHash,
  };
}

/**
 * What holds a workspace exclusively, and how far that operation says it has
 * got.
 *
 * @remarks
 * A workspace deployed for the first time is not deployed until its deploy
 * ends, so it has no status to read meanwhile; its lock says a deploy holds it,
 * and how far the deploy has got with its file sources and its records.
 *
 * The name is a workspace's, checked as one before the lock store is asked: a
 * lock's resource may hold `#` and `~`, which join the parts of lock names, so
 * `main#dataflow` — the lock a run of main's dataflow holds — would otherwise
 * be read as the lock of a workspace that cannot exist.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Workspace name
 * @returns The lock's state and what its holder last reported, or null when
 *   nothing holds the workspace exclusively
 * @throws {InvalidNameError} When the name is no workspace's: it holds `#` or
 *   `~`, or a character a file name cannot hold
 */
export async function workspaceLockStatus(
  storage: StorageBackend,
  repo: string,
  name: string,
): Promise<LockStatus | null> {
  checkName('workspace', name);
  const state = await storage.locks.getState(repo, name);
  if (state === null) return null;
  const progress = await storage.locks.getProgress(repo, name);
  return { state, progress: progress === null ? none : some(progress) };
}

/**
 * Checks that a deploy over a workspace could read what the workspace has
 * deployed: the package and its record objects, which a deploy reads to carry
 * the workspace's records forward ({@link workspaceDeploy}). What a platform
 * asks before it deploys, so that a workspace it cannot carry forward is found
 * before the deploy is started.
 *
 * @remarks
 * It is the deploy's own read of the deployment, asked for its verdict alone:
 * it resolves where a deploy would read the deployment, and rejects with the
 * error a deploy would give where it would not. A workspace that does not
 * exist, or has nothing deployed, has no deployment to read, so it resolves.
 * It says nothing of the package a deploy would deploy, nor of what the deploy
 * would decide for each record; a deploy's `plan` says that.
 *
 * It reads only — the workspace's record, the package it names, that package's
 * record objects and each record's ref — and writes nothing. It takes no lock:
 * not the workspace's, which a deploy holds exclusively, nor the repository's
 * running work, so it waits on nothing and holds up nothing. So its answer is
 * the deployment as it was read: a deploy that lands meanwhile changes what
 * the next deploy reads, and that deploy reads it again under its own lock.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Workspace name
 * @throws {InvalidNameError} When the name is no workspace's, as a deploy
 *   refuses it
 * @throws {Error} When the workspace's deployment does not read, so a deploy
 *   over it could not carry its records forward: the deploy's own error,
 *   naming the workspace and why
 *
 * @example
 * ```ts
 * import { workspaceDeploymentReads } from '@elaraai/e3-core';
 *
 * // Before a deploy is started: rejects as the deploy would
 * await workspaceDeploymentReads(storage, repo, 'production');
 * ```
 */
export async function workspaceDeploymentReads(
  storage: StorageBackend,
  repo: string,
  name: string,
): Promise<void> {
  checkName('workspace', name);
  const { deployment } = await readDeployment(storage, repo, name);
  if (deployment !== null) await DeployRefs.read(storage, repo, name, deployment.records.map(({ path }) => path));
}

/**
 * How far a deploy has got with one of its `file` sources.
 */
export interface DeploySourceProgress {
  /** The input's path in the workspace, as `inputs/<name>`. */
  readonly path: string;
  /** The delivery's file. */
  readonly file: string;
  /** `hash` while the file is read for its SHA-256, which says whether the
   *  store already knows it; `take-in` while intake units take it in; `done`
   *  once it is in. */
  readonly phase: 'hash' | 'take-in' | 'done';
  /** Bytes of the file the phase has covered: read for its hash, or covered by
   *  the pieces taken in; the file's size once `done`. */
  readonly bytes: number;
  /** The file's size. */
  readonly total: number;
  /** In `take-in`: the delivery's pieces, and how many have been taken in. */
  readonly pieces?: { readonly done: number; readonly total: number };
  /** Once `done`: how the file was taken in. */
  readonly taken?: DatasetTaken;
  /** Once `done`, when `taken`: the runners that took it in. */
  readonly runners?: readonly string[];
  /** Every `file` source the deploy takes in: how many, and their bytes
   *  together. */
  readonly sources: { readonly count: number; readonly bytes: number };
}

/**
 * Options for workspace deployment.
 */
export interface WorkspaceDeployOptions {
  /**
   * What the deploy does with a record it cannot keep as it is: run the
   * migrations the workspace has not applied (`migrate`), refuse to run any
   * (`fail`), or reset it to the package's initial value (`reset`) — a record
   * declared with no initial value going back to unassigned, for its first
   * state to be committed again.
   *
   * @defaultValue 'migrate'
   */
  schema?: SchemaPolicy;
  /**
   * What the deploy does with an input someone set — one whose value in the
   * workspace is not the value the deployed package gave it: keep it while its
   * type is the new package's (`keep-edited`), or give it the new package's
   * value (`reset`). An input nobody set takes the new package's value under
   * either, and so does one whose type changed. An input the new package takes
   * from a file takes its file under either, and one the deployed package took
   * from a file takes the new package's value under either, since a value set
   * since cannot be told from the file's.
   *
   * @defaultValue 'keep-edited'
   */
  inputs?: InputPolicy;
  /**
   * Whether a record the package no longer declares may be dropped, with its
   * state and history. Without it the deploy is refused.
   *
   * @defaultValue false
   */
  allowDropRecords?: boolean;
  /**
   * Say what the deploy would do, through {@link onRecordPlan},
   * {@link onRecordLoad}, {@link onRecordIndex} and {@link onInputPlan}, and
   * write nothing. A plan with refusals reports them rather than throwing.
   *
   * @defaultValue false
   */
  plan?: boolean;
  /**
   * Called once per record the deploy touches, with what it decided: `mint`,
   * `keep`, `migrate`, `reset`, `drop`, `refused`; `unassign` for a record
   * declared with no initial value that the `reset` policy sends back to
   * unassigned; or `unassigned` for one the workspace does not hold, which is
   * left for its first state to be committed.
   *
   * @remarks
   * Called before the deploy writes anything, and before it refuses: a
   * migration over a large record is the part of a deploy that takes minutes,
   * and a refusal is the part an operator acts on.
   */
  onRecordPlan?: (plan: RecordPlan) => void;
  /**
   * Called once per load source of a composite record whose code the deploy
   * changes, with when the source takes its new code: a fed `source.loadDiff`
   * at the next run, which gives it its last delivery again, and any other with
   * its next delivery ({@link RecordLoadPlan}). Code that only moved in its
   * file is no change.
   *
   * @remarks
   * Called before the deploy writes anything, as {@link onRecordPlan} is: the
   * rows a `source.load` holds stay as its earlier code made them, which
   * whoever changed it to correct them needs to know.
   */
  onRecordLoad?: (plan: RecordLoadPlan) => void;
  /**
   * Called once per declared or dropped index of every record the deploy
   * touches, with what the deploy decided: `build`, `drop` or `keep`.
   *
   * @remarks
   * An index is derived, so a deploy reconciles it without asking — but which
   * indexes it is about to build is the one thing an operator wants to know
   * before a deploy over a large record takes minutes.
   */
  onRecordIndex?: (plan: RecordIndexPlan) => void;
  /**
   * Called once per input the deploy touches, with what it decided:
   * `package`, `keep`, `reset`, `file` or `drop`.
   *
   * @remarks
   * Called before the deploy writes anything, as {@link onRecordPlan} is: an
   * input someone set that the deploy resets is the part of a release that
   * loses what a person typed.
   */
  onInputPlan?: (plan: InputPlan) => void;
  /**
   * Called once the deploy has written everything, with what it kept of the
   * task outputs ({@link restoreCachedOutputs}, which a deploy runs whether or
   * not this is given): the tasks whose outputs it set, each one the
   * execution cache serves for its code and inputs as they are after the
   * deploy, in dependency order; how many tasks it left for the next run; and
   * why it stopped short, when it did — its time ran out, or the store failed
   * it. A deploy that stopped short of keeping every output has still
   * succeeded. Never called for a plan, which keeps nothing.
   */
  onOutputsKept?: (kept: OutputsKept) => void;
  /**
   * Aborted when the caller's time is nearly up, as a host whose deploy jobs
   * run on compute with a time limit aborts it: the deploy then decides no
   * more task outputs to keep, writes those it has decided, and succeeds. It
   * stops nothing else of the deploy.
   */
  keepSignal?: AbortSignal;
  /**
   * External workspace lock to use. If provided, the caller is responsible
   * for releasing the lock after the operation. If not provided, workspaceDeploy
   * will acquire and release a lock internally.
   */
  lock?: LockHandle;
  /**
   * External shared tasks lock (`TASKS_LOCK`) acquired ahead of `lock` under
   * the global L1 -> L2 lock hierarchy. If provided, workspaceDeploy reuses it
   * without re-acquiring `TASKS_LOCK`.
   */
  tasksLock?: LockHandle;
  /**
   * Whether this deploy reads the package's `file` sources and adopts them.
   *
   * @remarks
   * A `file` source names a path on the machine that EXPORTS the package. A
   * local deploy runs on that machine, so by default each delivery is opened,
   * its header checked against the declared type, and the file adopted by hash.
   *
   * A server deploying on behalf of a client must pass `false`. The path is the
   * client's, and a server that opened it would adopt whatever server-readable
   * file of the declared type sits there — another repository's object under
   * the same repositories directory, given its hash. With `false` no path is
   * opened: every `file` source is left unassigned with a warning through
   * {@link WorkspaceDeployOptions.sourceWarning}, and the client completes it
   * over the dataset transfer protocol, whose commit runs the same validation.
   *
   * @defaultValue true
   */
  resolveFileSources?: boolean;
  /**
   * Task runner for the migrations and index builds a deploy owes, and the
   * intake units that take its collection file sources in.
   *
   * @remarks
   * A record that declares an index needs that index built before anything can
   * read through it, and an index is built by running its program on the
   * runner its author chose. Deploy is where that debt falls due: a record
   * minted here has no index yet, and a record whose declaration changed has
   * one built under the wrong declaration. A migration runs on its author's
   * runner too. A collection delivery is taken in by intake units, in pieces,
   * on the runner.
   *
   * Omit it only where no package can declare an index, a migration or a
   * collection file source: a deploy that owes any of them without a runner is
   * refused before it writes anything.
   */
  runner?: TaskRunner;
  /**
   * The sink for warnings about `file` sources this deploy leaves unassigned.
   *
   * @remarks
   * With `resolveFileSources: false` it receives one warning per `file`
   * source. When sources are resolved it also turns an unreadable delivery into
   * a warning and an unassigned input; without a sink that delivery fails the
   * deploy, which is what a developer deploying locally wants. It never makes
   * this process read a path, and a type MISMATCH always fails, sink or not —
   * that is a broken package, not a missing file.
   */
  sourceWarning?: (message: string) => void;
  /**
   * How many `file` sources the deploy takes in at once.
   *
   * @remarks
   * Each delivery is hashed and taken in on its own, so a deploy of many takes
   * them in side by side, their pieces sharing the runner's room. A local
   * deploy takes as many as its budget has cores.
   *
   * @defaultValue 1
   */
  sourceConcurrency?: number;
  /**
   * Called as the deploy takes in each `file` source: as its file is hashed
   * and read, and once it is in.
   */
  onSourceProgress?: (progress: DeploySourceProgress) => void;
  /**
   * Called with how far the deploy has got — each file source's step and each
   * record's — as it reports it through its lock for a watcher to read: a
   * deploy job's status carries it for the client polling the job.
   *
   * @remarks
   * Called as the deploy starts, as each file source is in and each record's
   * step moves, and in between at most every half second. A call is awaited
   * before the next is made, and none is made once the deploy has returned; a
   * call that fails is dropped.
   */
  onDeployProgress?: (progress: DeployProgress) => void | Promise<void>;
}

/**
 * The files a deploy's `file` sources name, as the machine the deploy runs on
 * reads them: a delivery's header checked against its declared type, its size,
 * and its adoption.
 *
 * @internal
 */
export interface DeployFiles {
  /**
   * Reads a delivery's header and checks it holds the declared type.
   *
   * @param file - The delivery's path
   * @param subject - The input, as a refusal names it
   * @param type - The type the input declares
   * @returns `null` when the file reads as the declared type; otherwise why it
   *   does not read, which the deploy reports as a missing delivery
   * @throws The type mismatch, when the file holds another type: a broken
   *   package, which fails the deploy whatever its warning sink.
   */
  check(file: string, subject: string, type: EastTypeValue): { readonly err: unknown } | null;
  /**
   * The delivery's size in bytes.
   *
   * @param file - The delivery's path
   */
  size(file: string): Promise<number>;
  /**
   * Adopts the delivery into the object store, as the root entry's
   * `objectAdoptFile` does.
   *
   * @param storage - Storage backend
   * @param repo - Repository identifier
   * @param file - The delivery's path
   * @param options - The type it declares, the runner that takes a collection
   *   in, the signal that stops it, and a listener for how far it has got
   */
  adopt(
    storage: StorageBackend,
    repo: string,
    file: string,
    options: {
      declared: { subject: string; type: EastTypeValue };
      runner: TaskRunner | undefined;
      signal: AbortSignal;
      onProgress: (progress: DatasetAdoptProgress) => void;
    },
  ): Promise<ObjectAdoptResult>;
}

/** Why a deploy that reads no files leaves a `file` source: it names a file on
 *  a machine this e3 does not read. */
function readsNoFiles(subject: string, file: string): Error {
  return new Error(`${subject} is the file ${file}, and this e3 reads no files: deploy the package where the file lies, ` +
    'or complete the input over the dataset transfer protocol (resolveFileSources: false)');
}

/** The files of a deploy that reads none: each `file` source is one that does
 *  not read. */
const NO_FILES: DeployFiles = {
  check: (file, subject) => ({ err: readsNoFiles(subject, file) }),
  size: (file) => Promise.reject(readsNoFiles('a file source', file)),
  adopt: (_storage, _repo, file, { declared }) => Promise.reject(readsNoFiles(declared.subject, file)),
};

/**
 * Deploy a package to a workspace.
 *
 * Creates the workspace if it doesn't exist. Writes state file atomically
 * containing deployment info. Initializes per-dataset ref files from the
 * package's data/ directory: an input someone set keeps its value while its
 * type is the package's, and every other input takes the package's value, or
 * under `inputs: 'reset'` every input does.
 *
 * Each dataset's ref is written over the one the workspace holds, and the
 * workspace's record, which names the package, after them all. So a deploy
 * that stops part way — its process killed, or a write of the store's failed —
 * leaves each record and each input someone set what it held or what the
 * deploy gives it, and deploying the package again finishes it. Until then the
 * workspace still names the package before, over datasets some of which are
 * already the new one's, and a record the deploy had migrated takes no write
 * ({@link assertMigrationsDeclared}).
 *
 * It decides what each record and input is to hold from what the workspace
 * holds of it as the deploy starts, and writes each only while it is as it was
 * read. So a write that lands on one while the deploy is at work, as one can
 * where a lock is a lease its holder outlives, is never written over: the
 * deploy stops there ({@link WorkspaceConflictError}), and deploying again
 * finishes it over what the other writer wrote.
 *
 * That holds for each of them, and not for the workspace as a whole. A deploy
 * changes it a dataset at a time, and nothing says that one is part way
 * through: two that outlive their locks can each write some of its datasets,
 * and the one that ends first names its package over both (#2144).
 *
 * It keeps each task output the execution cache serves for the task's code
 * and inputs as they are after the deploy: the output a run would take from
 * the cache is set as that run would set it, executing nothing
 * ({@link restoreCachedOutputs}), and {@link WorkspaceDeployOptions.onOutputsKept}
 * hears which. A task whose code or inputs changed is left unset for the next
 * run, and so is every task below it. Keeping them stops once 30 s have
 * passed, or once {@link WorkspaceDeployOptions.keepSignal} aborts — past
 * that it adds at most the step in flight and one batch of sixteen writes
 * ({@link restoreCachedOutputs}) — and never fails the deploy. The deploy
 * holds the workspace exclusively until it has ended, so meanwhile a dataset
 * write, a record mutation or a run started on the workspace is refused at
 * once, not queued. A deploy that reads no file — a server's — keeps nothing
 * below a `file` source, which its client sends after the deploy.
 *
 * Acquires a workspace lock to prevent conflicts with running dataflows
 * or concurrent deploys. Throws WorkspaceLockError if the workspace is
 * currently locked by another process.
 *
 * A package's `file` source names a file on the machine that exported it,
 * which the root entry's `workspaceDeploy` reads. This entry reads no files:
 * each `file` source is one whose delivery does not read, which
 * {@link WorkspaceDeployOptions.sourceWarning} hears and the deploy leaves
 * unassigned, or which fails the deploy without a sink.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Workspace name
 * @param pkgName - Package name
 * @param pkgVersion - Package version
 * @param options - Optional settings including external lock
 * @throws {InvalidNameError} If `name` is no workspace's name, before the lock
 *   is taken
 * @throws {WorkspaceLockError} If workspace is locked by another process
 * @throws {WorkspaceConflictError} When another writer has changed a record, an
 *   input or the workspace since the deploy read it: the deploy stopped part
 *   way, and deploying again finishes it
 * @throws {RecordDeployRefusedError} When a record cannot be carried into the
 *   package: it changed type with no migration, its applied migrations are not
 *   the package's, the policy runs none, the package drops it, it turns a
 *   source people wrote rows of into a load, or the workspace's deployment
 *   declares it and the workspace has lost its state
 * @throws {Error} When a garbage collection is running in the repository, an
 *   object of the package does not read, since an SDK too old for this release
 *   exported it, the workspace's deployment does not read, or a migration or an
 *   index build fails
 */
export async function workspaceDeploy(
  storage: StorageBackend,
  repo: string,
  name: string,
  pkgName: string,
  pkgVersion: string,
  options: WorkspaceDeployOptions = {}
): Promise<void> {
  return workspaceDeployWith(storage, repo, name, pkgName, pkgVersion, options, NO_FILES);
}

/**
 * Deploy a package to a workspace, as {@link workspaceDeploy} does, reading
 * its `file` sources through `files`: what the root entry's `workspaceDeploy`
 * deploys through.
 *
 * @param files - How the files a `file` source names are read
 * @internal
 */
export async function workspaceDeployWith(
  storage: StorageBackend,
  repo: string,
  name: string,
  pkgName: string,
  pkgVersion: string,
  options: WorkspaceDeployOptions,
  files: DeployFiles,
): Promise<void> {
  // The name is checked as a workspace's before the lock is taken: a lock's
  // name may hold the `#` and `~` no workspace's may, so the lock store would
  // refuse a malformed one, if at all, as a lock's.
  checkName('workspace', name);

  // Strict L1 -> L2 hierarchy: acquire TASKS_LOCK (shared) BEFORE the exclusive
  // workspace lock for real deploys (plans write nothing and need no L1 hold).
  const runUnderLock = async (): Promise<void> => {
    const externalLock = options.lock;
    let lock: LockHandle | null = externalLock ?? null;
    if (!lock) {
      lock = await storage.locks.acquire(repo, name, variant('deployment', null));
      if (!lock) {
        const state = await storage.locks.getState(repo, name);
        throw new WorkspaceLockError(name, state ? lockStateToHolderInfo(state) : undefined);
      }
    }
    try {
      // The package its name and version name now, looked up once: the workspace
      // names the package whose values it is given, whatever is imported under
      // the version meanwhile
      const packageHash = await packageResolve(storage, repo, pkgName, pkgVersion);
      const pkg = await packageObjectRead(storage, repo, packageHash);
      await checkPackageReads(storage, repo, pkg);

      // What the workspace holds of everything this deploy decides. Each is
      // written over what was read here, and over nothing else.
      const { record, deployment, refs, undeclared } = await readDeployedOver(storage, repo, name, pkg);

      // Decide what happens to each record BEFORE any ref is written, so a
      // refused redeploy leaves the workspace as it was.
      const prior = deployment === null ? null : priorDeployment(deployment, refs);
      const deployments = await planRecordDeployments(
        storage, repo, pkg, packageHash, prior, options.schema ?? 'migrate', options.allowDropRecords ?? false,
      );
      for (const { plan, loadPlans } of deployments) {
        options.onRecordPlan?.(plan);
        for (const load of loadPlans ?? []) options.onRecordLoad?.(load);
      }
      const inputs = planInputDeployments(
        refs, pkg, prior?.package ?? null, options.inputs ?? 'keep-edited', options.resolveFileSources ?? true,
      );
      for (const input of inputs) options.onInputPlan?.(input.plan);
      const refusals = deployments.flatMap(({ plan }) =>
        plan.action.type === 'refused' ? [{ record: plan.record, reason: plan.action.value.reason }] : []);
      if (refusals.length > 0 && options.plan !== true) throw new RecordDeployRefusedError(refusals);

      // The state each record holds once the refs are written, which its
      // indexes are built over: the package's initial value for a record minted
      // or reset, the workspace's for one kept, and its last step's for one
      // migrated. A plan migrates nothing: a migrated record's state is not
      // stored yet (`null`), and names no index, so a plan says every index the
      // package declares is built, as the deploy will build them — whether or
      // not the package declares an initial value.
      const deploymentAt = new Map(deployments.map((deployment) => [deployment.path, deployment]));
      const stateOf = (migrated: ReadonlyMap<string, ReadonlyArray<{ state: string }>>) => (path: string): string | null | undefined => {
        const deployment = deploymentAt.get(path);
        if (deployment === undefined) return undefined;
        switch (deployment.plan.action.type) {
          case 'keep': return deployment.prior!.hash;
          case 'migrate': return migrated.get(path)?.at(-1)?.state ?? null;
          case 'mint': case 'reset': return deployment.initial;
          default: return undefined;
        }
      };
      if (options.plan === true) {
        await buildDeployIndexes(storage, repo, pkg, stateOf(new Map()), undefined, options.onRecordIndex, true);
        return;
      }

      // A path-initialised input whose delivery is missing or has drifted
      // follows the same rule as a record: every file source is validated here,
      // before any ref is written.
      const sourceFiles = validateDatasetSources(
        pkg, options.sourceWarning, options.resolveFileSources ?? true, files,
      );
      if (options.runner === undefined) {
        for (const [refPath, { declared }] of sourceFiles) {
          if (isCollectionRoot(declared.type)) {
            throw new Error(`input '${refPath.split('/').pop() ?? refPath}': a collection delivery is taken in by intake units, and the deploy was given no runner to run them`);
          }
        }
      }

      const deployLock = lock;
      // Adopt every validated delivery into the object store, still before any
      // ref is written. Objects are repo-wide and content-addressed, so this
      // is safe and idempotent whatever follows (an object no ref names is
      // gc's to collect), and it moves every step that can fail for an I/O
      // reason — the hash, a cross-device copy, ENOSPC, a delivery replaced
      // since it was validated — ahead of the first of them. Only the ref
      // writes come after.
      // They are taken in `sourceConcurrency` at a time. The first failure
      // stops the rest: none not yet started starts, and those in flight are
      // aborted — each waiting piece withdrawn, each running one stopped — so
      // a refusal is reported without waiting on the other files' intakes.
      const deliveries = [...sourceFiles];
      const stop = new AbortController();
      const hashes: string[] = new Array(deliveries.length);
      const sizes = await Promise.all(deliveries.map(([, { file }]) => files.size(file)));
      const sources = { count: deliveries.length, bytes: sizes.reduce((sum, size) => sum + size, 0) };
      // How far the deploy has got goes through its lock to whoever watches
      // the workspace, and to the caller.
      const reports = deployReports(async (progress) => {
        await Promise.all([deployLock.report(variant('deployment', progress)), options.onDeployProgress?.(progress)]);
      }, {
        package: { name: pkgName, version: pkgVersion },
        files: deliveries.map(([refPath], i) => ({ path: refPath, total: sizes[i]! })),
        records: deployments.map(({ plan, indexes }) => ({ plan, indexes })),
      });
      try {
        await eachAtMost(deliveries.map((_, i) => i), Math.max(1, options.sourceConcurrency ?? 1), async (i) => {
          const [refPath, { file, declared }] = deliveries[i]!;
          const hear = (progress: DeploySourceProgress): void => {
            options.onSourceProgress?.(progress);
            reports.file(progress);
          };
          const { hash, size, taken, runners } = await files.adopt(storage, repo, file, {
            declared,
            runner: options.runner,
            signal: stop.signal,
            onProgress: (progress) => hear({ path: refPath, file, sources, ...progress }),
          }).catch((err: unknown) => {
            stop.abort();
            throw err;
          });
          hashes[i] = hash;
          hear({
            path: refPath, file, sources, phase: 'done', bytes: size, total: size, taken,
            ...(runners !== undefined && { runners }),
          });
        });
        const adoptedSources = new Map(deliveries.map(([refPath], i) => [refPath, hashes[i]!]));

        // A migration and an index build both run user East, so they are the
        // steps likeliest to fail, and both run before any ref is written: a
        // deploy that fails at one leaves the workspace as it was. What they
        // write is named by nothing until the commits below. A record migrated
        // here has no index, and one minted here none either, so their indexes
        // are built over the state the record will hold, as a changed
        // declaration's are.
        const migrated = await runRecordMigrations(storage, repo, deployments, options.runner, (path, step) =>
          reports.record(path, variant('migrating', { name: step.name, step: BigInt(step.step), steps: BigInt(step.steps) })));
        const indexBuilds = await buildDeployIndexes(
          storage, repo, pkg, stateOf(migrated), options.runner, options.onRecordIndex, false, (path, build) =>
            reports.record(path, variant('indexing', { index: build.index, build: BigInt(build.build), builds: BigInt(build.builds) })),
        );
        reports.recordsDone();

        // Each ref is written over the one the workspace holds, straight to
        // what the deploy gives it, and none is removed first: a deploy that
        // stops at any write leaves every dataset what it held or what it was
        // to hold, for the next deploy to carry on from, and a reader, which
        // takes no lock, never finds one gone (#1998).
        //
        // The package's refs first, each input the deploy keeps holding the ref
        // the workspace held. A record's is written by its commit alone: the
        // package's would put its initial value over the record's state.
        const commits = recordDeployCommits(deployments, migrated);
        await writeRefsFromPackage(
          storage, repo, name, pkg.data.structure, refsKeepingInputs(pkg.data.refs, inputs), new Set(commits.map(({ path }) => path)), refs,
        );

        // Commit what was decided for each record: a minted one's `$init`, a
        // kept one's history with a `$deploy` commit when the package changed,
        // a migrated one's `$migrate` commit per step, a reset one's `$reset`,
        // and one reset with no initial value to reset to back to unassigned.
        // A record declared with an initial value is never unassigned, none is
        // silently reset, and its history says what each deploy did to it. One
        // declared without is unassigned, as the package's ref written above
        // leaves it, until its first state is committed as its `$init`.
        await commitDeployRecords(storage, repo, refs, commits);
        await commitDeployIndexes(storage, repo, refs, indexBuilds);

        try {
          await storage.refs.workspaceWrite(repo, name, encodeBeast2For(WorkspaceRecordType)(some({
            packageName: pkgName,
            packageVersion: pkgVersion,
            packageHash,
            deployedAt: new Date(),
            currentRunId: none,
          })), record);
        } catch (err) {
          if (!(err instanceof WorkspaceConflictError)) throw err;
          throw deployStopped(name, 'the workspace', err);
        }

        // The refs of datasets the package does not declare go once the
        // workspace names the package: until then it names one that does. Any
        // a stop here leaves, the next deploy removes.
        for (const path of undeclared) await refs.remove(path);

        // Point each path-initialised input at the value adopted above — a ref
        // write per input, over the unassigned one written before. The self
        // entry in the version vector names the value's hash, which is what
        // makes change detection exact for the input's consumers.
        //
        // The file IS the value, so a new delivery under the same path is a new
        // hash: its consumers re-run, and a task that splits its work over it
        // keeps the pieces that did not move.
        for (const [refPath, hash] of adoptedSources) {
          await refs.write(refPath, variant('value', { hash, versions: inputVersionVector(refPathToKeypath(refPath), hash) }));
        }

        // Each task output a run would take from the execution cache, now
        // that every input holds what it holds after the deploy, is set as
        // that run would set it, and nothing is executed: a reader of the
        // outputs finds what is still right at once. The rest wait for the
        // next run. The deploy has happened by now, so the keep never fails
        // it: one cut short by its time or by the store says so, and the next
        // run sets what it did not.
        // A host that stopped it before it began is told how many tasks are
        // left for the run, which the keep, reading no graph, cannot say
        const kept = options.keepSignal?.aborted === true
          ? { tasks: [], left: pkg.tasks.size, stopped: 'its host stopped it' }
          : await restoreCachedOutputs(storage, repo, name, options.keepSignal);
        options.onOutputsKept?.(kept);
      } finally {
        // Nothing is reported once the deploy has returned: a job's status is
        // its own from then on.
        await reports.settle();
      }
    } finally {
      // Only release the lock if we acquired it internally
      if (!externalLock) {
        await lock.release();
      }
    }
  };

  if (options.plan === true) {
    await runUnderLock();
  } else {
    await withRunningWork(storage, repo, runUnderLock, options.tasksLock);
  }
}

/** How often, at most, a deploy reports how far it has got, between the
 *  reports a file's end or a record's next step makes. */
const REPORT_MS = 500;

/**
 * Reports how far a deploy has got, for another process to read while it
 * runs: through the lock it holds, for a TUI watching the workspace, and to
 * its caller, for a deploy job's status.
 *
 * @remarks
 * Every file source and every record starts `waiting`. A record's step moves
 * as its migrations and index builds start, and a record whose work is over is
 * `done`. A report goes as the deploy starts, as each file is in and each
 * record's step moves, and in between at most every {@link REPORT_MS}. They go
 * one at a time, the latest replacing any not yet sent, so a slow store never
 * queues them. A report only shows the deploy, so one that fails is dropped
 * and the deploy carries on; once settled, nothing more is reported.
 *
 * @param report - Where each report goes
 * @param start - The package, each file source with its size, and each record
 *   with what the deploy decided for it and the indexes it declares
 * @returns What hears each file's progress and each record's step, marks the
 *   records done, and waits for the report in flight, and any held back, to
 *   land
 */
function deployReports(
  report: (progress: DeployProgress) => Promise<void>,
  start: {
    package: DeployProgress['package'];
    files: ReadonlyArray<{ path: string; total: number }>;
    records: ReadonlyArray<{ plan: RecordPlan; indexes: string[] }>;
  },
): {
  file(progress: DeploySourceProgress): void;
  record(path: string, step: RecordDeployStep): void;
  recordsDone(): void;
  settle(): Promise<void>;
} {
  const startedAt = new Date();
  const files = new Map<string, IntakeFile>(start.files.map(({ path, total }) =>
    [path, { path, step: variant('waiting', null), bytes: 0n, total: BigInt(total) }]));
  const records = new Map<string, RecordDeployState>(start.records.map(({ plan, indexes }) =>
    [plan.record, { plan, indexes, step: variant('waiting', null) }]));
  let active: string | null = null;
  let reportedAt = 0;
  let sending: Promise<void> | null = null;
  let heldBack = false;
  let settled = false;

  const send = (): void => {
    if (settled) return;
    if (sending !== null) {
      heldBack = true;
      return;
    }
    reportedAt = Date.now();
    sending = report({ package: start.package, startedAt, files: [...files.values()], records: [...records.values()] })
      .catch(() => {})
      .then(() => {
        sending = null;
        if (heldBack) {
          heldBack = false;
          send();
        }
      });
  };
  const moveTo = (path: string, step: RecordDeployStep): void => {
    const record = records.get(path);
    if (record !== undefined) records.set(path, { ...record, step });
  };

  send();
  return {
    file(progress) {
      const step: IntakeStep = progress.phase === 'hash' ? variant('hashing', null)
        : progress.phase === 'take-in' ? variant('taking_in', { pieces: BigInt(progress.pieces?.total ?? 0), done: BigInt(progress.pieces?.done ?? 0) })
        : progress.taken === 'known' ? variant('done', variant('known', null))
        : progress.taken === 'taken' ? variant('done', variant('taken', [...progress.runners ?? []]))
        : variant('done', variant('carried', null));
      files.set(progress.path, { path: progress.path, step, bytes: BigInt(progress.bytes), total: BigInt(progress.total) });
      if (progress.phase === 'done' || Date.now() - reportedAt >= REPORT_MS) send();
    },
    record(path, step) {
      // Migrations and index builds run a record at a time: the one before
      // has finished what it owed.
      if (active !== null && active !== path) moveTo(active, variant('done', null));
      active = path;
      moveTo(path, step);
      send();
    },
    recordsDone() {
      for (const path of records.keys()) moveTo(path, variant('done', null));
      active = null;
      send();
    },
    async settle() {
      while (sending !== null) await sending;
      settled = true;
    },
  };
}

/**
 * Check every unresolved source in a package and return the `file` ones to
 * adopt.
 *
 * @remarks
 * Called before any ref is written, as the records' plan is: a deploy that
 * cannot succeed must leave the workspace exactly as it found it. A path this
 * process cannot read is therefore a deploy error naming the input and the
 * path — never a silently unassigned input — unless the caller passes a `warn`
 * sink, which turns it into a warning and an unassigned input.
 *
 * With `resolve` false no path is opened at all. That is the server-side half
 * of a remote deploy: a `file` source names a path on the machine that exported
 * the package, so a server reading it would adopt a file that is not the
 * client's delivery — whatever it can read at that path. Every `file` source is
 * left unassigned with a warning, and the client completes it over the transfer
 * protocol afterwards.
 *
 * @param pkg - The package being deployed
 * @param warn - When given, an unassigned `file` source is reported through
 *   this; with `resolve` on, an unreadable one warns and is left unassigned
 *   rather than failing the deploy
 * @param resolve - Whether this process reads and validates the `file` sources;
 *   false leaves every one unassigned without touching its path
 * @param files - How this process reads the files the sources name
 * @returns refPath -> the absolute file path and the type it must hold, for
 *   the sources to adopt (always empty when `resolve` is false)
 * @throws {DatasetTypeMismatchError} When a delivery's type has drifted
 * @throws {Error} When a `file` source is unreadable (and no `warn` sink is
 *   given), or names a path that is not a dataset
 */
function validateDatasetSources(
  pkg: PackageObject,
  warn: ((message: string) => void) | undefined,
  resolve: boolean,
  files: DeployFiles,
): Map<string, { file: string; declared: { subject: string; type: EastTypeValue } }> {
  const sources = new Map<string, { file: string; declared: { subject: string; type: EastTypeValue } }>();
  for (const [refPath, source] of pkg.sources) {
    const inputName = refPath.split('/').pop() ?? refPath;
    const type = recordLeafType(pkg.data.structure, refPath);
    if (!type) {
      throw new Error(`input '${inputName}': the package declares a source for '${refPath}', which is not a dataset`);
    }
    if (!resolve) {
      warn?.(
        `input '${inputName}' is left unassigned: a file source (${source.value.path}) is resolved by the ` +
        `deploying client, not by this server`
      );
      continue;
    }
    const declared = { subject: `input '${inputName}'`, type };
    const unreadable = files.check(source.value.path, declared.subject, declared.type);
    if (unreadable === null) {
      sources.set(refPath, { file: source.value.path, declared });
      continue;
    }
    if (!warn) throw unreadable.err;
    warn(
      `input '${inputName}' is left unassigned: ${unreadable.err instanceof Error ? unreadable.err.message : String(unreadable.err)}`
    );
  }
  return sources;
}

/**
 * Reads every object that says what a package's tasks, functions and records
 * are, so that a deploy of a package an SDK too old for this release exported
 * is refused before it changes anything.
 *
 * @remarks
 * What a run or a write would read first anyway, through the memory they read
 * it from. The programs, and the values, are not read.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param pkg - The package
 * @throws {Error} When one does not read, saying so.
 */
async function checkPackageReads(storage: StorageBackend, repo: string, pkg: PackageObject): Promise<void> {
  const environments = new Set<string>();
  const readAll = (hashes: Iterable<string>, read: (hash: string) => Promise<void>): Promise<void> =>
    eachAtMost([...new Set(hashes)], OBJECT_CONCURRENCY, read);

  // A loop's step is tasks of its own, and so is what its condition runs
  const tasks = new Set(pkg.tasks.values());
  for (let unread = [...tasks]; unread.length > 0;) {
    const named: string[] = [];
    await readAll(unread, async (hash) => {
      const { body, environment } = await taskObjectRead(storage, repo, hash);
      if (environment.type === 'some') environments.add(environment.value);
      if (body.type === 'collect') named.push(body.value.loop);
      if (body.type !== 'loop') return;
      named.push(...body.value.tasks.map(({ task }) => task));
      if (body.value.condition.type === 'some') named.push(body.value.condition.value.task);
    });
    unread = named.filter((hash) => !tasks.has(hash));
    for (const hash of unread) tasks.add(hash);
  }

  await readAll(pkg.functions.values(), async (hash) => {
    const { environment } = decodeFunctionObject(await storage.objects.read(repo, hash));
    if (environment.type === 'some') environments.add(environment.value);
  });
  await readAll(environments, async (hash) => { decodeEnvironmentSpec(await storage.objects.read(repo, hash), hash); });

  const records: RecordObject[] = [];
  await readAll(pkg.records.values(), async (hash) => { records.push(await keptObject(storage, repo, hash, decodeRecordObject)); });
  await readAll(records.flatMap(({ mutations }) => [...mutations.values()]), async (hash) => {
    await keptObject(storage, repo, hash, decodeMutationObject);
  });
  await readAll(records.flatMap(({ indexes }) => [...indexes.values()]), async (hash) => {
    await keptObject(storage, repo, hash, decodeRecordIndexObject);
  });
  await readAll(records.flatMap(({ migrations }) => migrations.map(({ migration }) => migration)), async (hash) => {
    decodeMigrationObject(await storage.objects.read(repo, hash));
  });
}

/**
 * The refs a deploy decides for a package it deploys, or finds deployed: its
 * inputs, which people set, and its records, which mutations and loads write.
 * The rest of a package's datasets are its tasks' outputs.
 *
 * @param pkg - The package
 * @param records - Its records' declarations
 * @returns The refs' paths
 */
function decidedRefPaths(pkg: PackageObject, records: readonly RecordObject[]): string[] {
  return [...structureInputs(pkg.data.structure).keys(), ...pkg.sources.keys(), ...records.map(({ path }) => path)];
}

/** What a workspace holds, as a deploy over it decides from it. */
interface DeployedOver {
  /** The workspace's own record, or null for no workspace. */
  readonly record: Uint8Array | null;
  /** The package it names, or null where it names none. */
  readonly deployment: Deployment | null;
  /** The refs of the inputs and records of that package and of the one being
   *  deployed, and of what the one being deployed does not declare. */
  readonly refs: DeployRefs;
  /** The refs the package being deployed does not declare. */
  readonly undeclared: readonly string[];
}

/**
 * Reads what a workspace holds, with no deploy finished between the package it
 * names and its refs.
 *
 * @remarks
 * A deploy decides from both: the refs say what each dataset holds, and the
 * workspace's record which package declared it. Were another deploy to finish
 * between the two reads, the record would name the package before beside the
 * other's refs, at the revisions they have come to since, and one that deploy
 * added would be given its first state again, over whatever has been saved in
 * it. So the record is read again once the refs have been, and where it has
 * moved, both are read once more.
 *
 * After that, a writer that changes a ref moves its revision, and one that
 * changes the record its bytes, and the deploy writes over neither. A deploy
 * that is part way through its writes has changed refs and not yet the record,
 * and is not noticed (#2144).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param pkg - The package being deployed
 * @returns What the workspace holds
 * @throws {Error} When the workspace's deployment does not read
 *   ({@link readDeployment})
 */
async function readDeployedOver(storage: StorageBackend, repo: string, ws: string, pkg: PackageObject): Promise<DeployedOver> {
  const records = await Promise.all([...pkg.records.values()].map((hash) => keptObject(storage, repo, hash, decodeRecordObject)));
  const declared = new Set(leafRefPaths(pkg.data.structure));
  for (;;) {
    const { record, deployment } = await readDeployment(storage, repo, ws);
    const undeclared = (await storage.datasets.list(repo, ws)).filter((path) => !declared.has(path));
    const refs = await DeployRefs.read(storage, repo, ws, [
      ...decidedRefPaths(pkg, records),
      ...deployment === null ? [] : decidedRefPaths(deployment.package, deployment.records),
      ...undeclared,
    ]);
    if (isWorkspaceHeld(await storage.refs.workspaceRead(repo, ws), record)) return { record, deployment, refs, undeclared };
  }
}

/** The package a workspace has deployed. */
interface Deployment {
  readonly packageHash: string;
  readonly package: PackageObject;
  /** The package's records' declarations. */
  readonly records: readonly RecordObject[];
}

/**
 * Reads the package a workspace has deployed, and its records' declarations.
 *
 * @remarks
 * The deployed package is what the workspace holds, and an SDK older than this
 * release may have exported it: its objects read as any package's do, so the
 * records of a workspace an earlier release deployed are carried forward.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @returns The workspace's own record as the store holds it, which a deploy
 *   writes over, or null for no workspace; and the deployment it names, or
 *   null when it names none
 * @throws {Error} When the deployed package or one of its record objects does
 *   not read, so its records cannot be carried forward. A deploy used to take
 *   such a workspace as never deployed, and reset every record silently.
 */
async function readDeployment(
  storage: StorageBackend,
  repo: string,
  ws: string,
): Promise<{ readonly record: Uint8Array | null; readonly deployment: Deployment | null }> {
  const record = await storage.refs.workspaceRead(repo, ws);
  if (record === null) return { record, deployment: null }; // no workspace yet
  const state = decodeBeast2For(WorkspaceRecordType)(record);
  if (state.type === 'none') return { record, deployment: null }; // not previously deployed

  const { packageHash } = state.value;
  try {
    const pkg = decodePackageObject(await storage.objects.read(repo, packageHash));
    const records: RecordObject[] = [];
    for (const recHash of pkg.records.values()) {
      records.push(decodeRecordObject(await storage.objects.read(repo, recHash)));
    }
    return { record, deployment: { packageHash, package: pkg, records } };
  } catch (err) {
    throw new Error(
      `workspace '${ws}' has a deployment that does not read, so its records cannot be carried ` +
      `forward (${err instanceof Error ? err.message : String(err)}) — remove the workspace and deploy again`,
    );
  }
}

/**
 * The workspace's deployment as a deploy over it finds it: the package it has
 * deployed, whose inputs the deploy compares the workspace's with, and each of
 * that package's records with the ref the workspace holds and the type the
 * package declares, or among those it has no ref for.
 *
 * @param deployment - The package the workspace has deployed
 * @param refs - The workspace's refs, as the deploy read them
 * @returns The deployment
 */
function priorDeployment({ packageHash, package: priorPkg, records: recordObjects }: Deployment, refs: DeployRefs): PriorDeployment {
  const records: PriorDeployment['records'] = new Map();
  const missing = new Set<string>();
  for (const recObj of recordObjects) {
    const ref = refs.at(recObj.path);
    const type = recordLeafType(priorPkg.data.structure, recObj.path);
    if (type === undefined) continue;
    if (ref === null) {
      missing.add(recObj.path);
    } else if (ref.type === 'value') {
      records.set(recObj.path, {
        ref: ref.value,
        type,
        chain: recObj.migrations.map((step) => step.name),
        ...(recObj.sources.size > 0 && {
          sources: new Set(recObj.sources.keys()),
          sourceObjects: new Map(recObj.sources),
        }),
      });
    }
  }
  return { packageHash, package: priorPkg, records, missing };
}

/**
 * Result of exporting a workspace
 */
export interface WorkspaceExportResult {
  packageHash: string;
  objectCount: number;
  name: string;
  version: string;
  /** The zip's size in bytes. */
  bytes: number;
}

/**
 * Options for workspace export
 */
export interface WorkspaceExportOptions {
  /** Called after each object is added, or found in the zip already. Can be
   *  used for progress reporting. */
  onProgress?: (progress: { objectsProcessed: number }) => Promise<void>;
  /** External workspace lock. If not provided, an exclusive lock will be acquired internally. */
  lock?: LockHandle;
  /** External shared tasks lock (`TASKS_LOCK`) acquired ahead of `lock` under the L1 -> L2 lock hierarchy. */
  tasksLock?: LockHandle;
  /**
   * Aborting it stops the export once the entry it is writing is written: it
   * throws an `ExportStoppedError` holding the checkpoint it resumes from. A
   * stream is left open, holding the zip so far; a file destination of the
   * root entry's keeps it at `<path>.partial`.
   */
  signal?: AbortSignal;
  /**
   * The checkpoint a stopped export of the workspace handed over: the export
   * writes the entries after it, to a destination that holds the zip's bytes
   * up to it. The export names the version the one it resumes named, and is
   * refused when the workspace changed since.
   */
  resume?: PackageZipCheckpoint;
}

/** A run's logs, as an export carries them. */
const LOG_BYTES = new TextEncoder();

/**
 * Export a workspace as a package, to a stream.
 *
 * 1. Read workspace state
 * 2. Read deployed package structure using stored packageHash
 * 3. Create new PackageObject with current structure
 * 4. Collect all referenced objects from dataset refs
 * 5. Write the release exporting it, the objects, the package ref and the
 *    executions the current run used to the .zip — not the run's record,
 *    which names this repository's workspace
 *
 * The zip is written an entry at a time to the stream, which is closed once
 * the zip is whole, as a package's export writes it (`packageExport`), reading
 * its segments ahead of the entry it writes, and an export stopped at its
 * signal is resumed from its checkpoint. A file on this machine, or a Node
 * stream, is written to by the root entry's `workspaceExport`.
 *
 * It writes a package object that nothing in the repository names, and reads
 * what the workspace named as it started, which a write may leave unnamed
 * since: so it holds the repository's running work ({@link withRunningWork}),
 * as a package's export does, and gc holding the repository still sweeps none
 * of it, and an upgrade waits for it.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Workspace name
 * @param destination - The stream the zip's bytes go to
 * @param outputName - Package name (default: deployed package name)
 * @param version - Package version (default: <pkgVersion>-<short hash>)
 * @param options - Progress, the workspace lock, and the signal that stops the
 *   export and the checkpoint it resumes from
 * @returns Export result with package info and the zip's size
 * @throws {InvalidNameError} If `name` is no workspace's name, before a lock is
 *   taken
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 * @throws {WorkspaceNotDeployedError} If workspace exists but has no package deployed
 * @throws {ExportStoppedError} When `options.signal` stopped the export.
 * @throws {TypeError} When the destination is no `WritableStream`: a path or a
 *   Node stream, which the root entry writes to.
 * @throws {Error} When `options.resume` is given without the version, or is a
 *   checkpoint of the workspace as it was before it changed; when the stream
 *   fails a write; and when a garbage collection or an upgrade holds the
 *   repository.
 */
export async function workspaceExport(
  storage: StorageBackend,
  repo: string,
  name: string,
  destination: WritableStream<Uint8Array>,
  outputName?: string,
  version?: string,
  options?: WorkspaceExportOptions,
): Promise<WorkspaceExportResult> {
  // Checked before the repository's running work is held, and the workspace's
  // lock taken: a lock's name may hold the `#` and `~` no workspace's may.
  checkName('workspace', name);
  const sink = zipSinkOf(destination, 'export');
  return withRunningWork(storage, repo, () => exportWorkspace(storage, repo, name, sink, outputName, version, options), options?.tasksLock);
}

/** The export of {@link workspaceExport}, holding the repository's running
 *  work. */
async function exportWorkspace(
  storage: StorageBackend,
  repo: string,
  name: string,
  destination: WritableStream<Uint8Array>,
  outputName: string | undefined,
  version: string | undefined,
  options: WorkspaceExportOptions | undefined,
): Promise<WorkspaceExportResult> {
  if (options?.resume !== undefined && version === undefined) {
    throw new Error('a resumed export of a workspace names the version the export it resumes named');
  }

  // Acquire workspace lock for snapshot consistency
  const externalLock = options?.lock;
  let lock: LockHandle | null = externalLock ?? null;
  if (!lock) {
    lock = await storage.locks.acquire(repo, name, variant('export', null));
    if (!lock) {
      const state = await storage.locks.getState(repo, name);
      throw new WorkspaceLockError(name, state ? lockStateToHolderInfo(state) : undefined);
    }
  }
  try {

  // Get workspace state
  const state = await readStateOrThrow(storage, repo, name);

  // Read the deployed package object using the stored hash
  const deployedPkgObject = decodePackageObject(await storage.objects.read(repo, state.packageHash));

  // Determine output name and version
  const finalName = outputName ?? state.packageName;
  // For version, use a short identifier from the workspace name + timestamp
  const finalVersion = version ?? `${state.packageVersion}-${Date.now().toString(36)}`;

  // Read all workspace refs for the package
  const refList = await storage.datasets.list(repo, name);
  const workspaceRefs = new Map<string, DatasetRef>();
  for (const refPath of refList) {
    const ref = await storage.datasets.read(repo, name, refPath);
    if (ref) {
      if (ref.type === 'value' && ref.value.versions.has('$userSet')) {
        const stripped = new Map(ref.value.versions);
        stripped.delete('$userSet');
        workspaceRefs.set(refPath, variant('value', { hash: ref.value.hash, versions: stripped }));
      } else {
        workspaceRefs.set(refPath, ref);
      }
    }
  }

  // Create new PackageObject with inline refs (functions and records carry
  // through unchanged — the record dataset state lives in the refs)
  const newPkgObject: PackageObject = {
    tasks: deployedPkgObject.tasks,
    data: {
      structure: deployedPkgObject.data.structure,
      refs: workspaceRefs,
    },
    functions: deployedPkgObject.functions,
    records: deployedPkgObject.records,
    // No sources: a workspace export carries the workspace's RESOLVED refs
    // (`value { hash }` plus the object bytes), so a path-initialised input
    // travels as an ordinary object and the exported package is self-contained
    // on a machine that has never seen the delivery.
    sources: new Map(),
  };

  // Encode and store the new package object
  const encoder = encodeBeast2For(PackageObjectType);
  const pkgData = encoder(newPkgObject);
  const packageHash = await storage.objects.write(repo, pkgData);

  const { objectCount, bytes } = await writePackageZip(destination, packageHash, options ?? {}, async (zip) => {
    // The release exporting it, first, so an import meets it before anything
    await zip.add(ZIP_RELEASE_ENTRY, encodeBeast2For(StringType)(E3_RELEASE));
    const objectCount = await addPackageObjects(zip, storage, repo, packageHash, newPkgObject, options?.onProgress);

    // The package ref, as a repository keeps one
    await zip.add(`packages/${finalName}/${finalVersion}.beast2`, encodeBeast2For(StringType)(packageHash));

    // Include the executions and logs of the current run. The run's own record
    // stays here: it names this repository's workspace, and a run's history
    // belongs to the repository the run ran in. The executions travel so the
    // importing repository's cache serves the outputs they made.
    if (state.currentRunId.type === 'some') {
      const currentRunId = state.currentRunId.value;
      const dataflowRun = await storage.refs.dataflowRunGet(repo, name, currentRunId);
      if (dataflowRun) {
        // Include the execution each task used, which the run's record names
        // whole: its inputs may have changed in the workspace since.
        const statusEncoder = encodeBeast2For(ExecutionStatusType);
        for (const { taskHash, inputsHash: inHash, executionId } of dataflowRun.taskExecutions.values()) {
          // Read and add execution status
          const execStatus = await storage.refs.executionGet(repo, taskHash, inHash, executionId);
          if (execStatus) {
            await zip.add(`executions/${taskHash}/${inHash}/${executionId}/status.beast2`, statusEncoder(execStatus));
          }

          // Read and add logs (stdout/stderr)
          for (const stream of ['stdout', 'stderr'] as const) {
            let log: string;
            try {
              log = (await storage.logs.read(repo, taskHash, inHash, executionId, stream, { limit: 100 * 1024 * 1024 })).data;
            } catch {
              // Skip if log not available
              continue;
            }
            if (log.length > 0) {
              await zip.add(`executions/${taskHash}/${inHash}/${executionId}/${stream}.txt`, LOG_BYTES.encode(log));
            }
          }
        }
      }
    }
    return { objectCount };
  });

  return {
    packageHash,
    objectCount,
    name: finalName,
    version: finalVersion,
    bytes,
  };

  } finally {
    if (!externalLock) {
      await lock.release();
    }
  }
}
