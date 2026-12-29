/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Task operations for e3 repositories.
 *
 * Tasks are computations with input/output dataset paths. They are stored
 * as TaskObjects in the object store and referenced by packages via their hash.
 *
 * This module provides APIs to:
 * - List tasks in packages and workspaces
 * - Get task details (runner, inputs, output paths)
 *
 * A listing of a workspace's tasks reads the workspace's record once and
 * decodes its package once, and every task object read here is read once
 * per object and then from memory ({@link taskObjectRead}): an object's hash
 * fixes what it decodes to.
 */

import { StringType, compareFor, decodeBeast2For } from '@elaraai/east';
import {
  COMPOSITE_SOURCE_NAME,
  WorkspaceRecordType,
  decodeRecordIndexObject,
  decodeRecordObject,
  decodeTaskObject,
  type PackageObject,
  type RecordObject,
  type RecordSourceLoad,
  type TaskObject,
} from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from './concurrency.js';
import { hashMemo, keptObject, storageMemoKey } from './memo.js';
import { packageObjectRead, packageRead } from './packages.js';
import { buildSummaryMergeTask } from './record-composite.js';
import { emittedTypeOf } from './record-delta-programs.js';
import { movedTaskHash, rowsTaskHash } from './record-diff.js';
import { indexBuildTaskHash } from './record-indexes.js';
import type { LoadMode } from './record-load-slots.js';
import {
  resolveLoadDeltaTask,
  resolveLoadStage1Task,
  type LoadDeltaTask,
} from './record-load.js';
import { patchTaskHashes } from './record-patch.js';
import {
  TaskNotFoundError,
  WorkspaceNotFoundError,
  WorkspaceNotDeployedError,
} from './errors.js';
import type { StorageBackend } from './storage/interfaces.js';

/** How many decoded task objects {@link taskObjectRead} keeps. */
const TASK_OBJECTS_KEPT = 4096;

/** What task objects decoded to, by repository and hash: a task is read on
 *  every list, status and log read of its workspace. */
const taskObjects = hashMemo<TaskObject>(TASK_OBJECTS_KEPT);

/**
 * Read and decode a task object by its hash: once per object of a
 * repository, since its hash fixes what it decodes to, and then from memory
 * ({@link hashMemo}) however many lists, statuses and log reads name it.
 *
 * @remarks
 * What it answers is shared by every reader, which reads it and never
 * changes it. A repository's objects are kept apart from another's
 * ({@link storageMemoKey}), so an object one repository holds is read from the
 * store when another first names it, and refused there when that one does
 * not hold it.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The task object's hash
 * @returns The task object
 * @throws {ObjectNotFoundError} When the store does not hold the object, and
 *   nothing has read it from the repository before
 */
export async function taskObjectRead(storage: StorageBackend, repo: string, hash: string): Promise<TaskObject> {
  const key = storageMemoKey(storage, repo, hash);
  const known = taskObjects.get(key);
  if (known !== undefined) return known;
  const task = decodeTaskObject(await storage.objects.read(repo, hash));
  taskObjects.set(key, task);
  return task;
}

/**
 * Forgets every task object {@link taskObjectRead} has decoded, so the next
 * read of each goes to the store: for a test that counts the reads a fresh
 * process makes.
 *
 * @internal
 */
export function taskObjectsForget(): void {
  taskObjects.clear();
  loadTasks.clear();
  recordStage23Hashes.clear();
}

// =============================================================================
// Package Task Operations
// =============================================================================

/**
 * List task names in a package.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Package name
 * @param version - Package version
 * @returns Array of task names
 * @throws If package not found
 */
export async function packageListTasks(
  storage: StorageBackend,
  repo: string,
  name: string,
  version: string
): Promise<string[]> {
  const pkg = await packageRead(storage, repo, name, version);
  return Array.from(pkg.tasks.keys());
}

/**
 * Get task details from a package.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Package name
 * @param version - Package version
 * @param taskName - Name of the task
 * @returns The TaskObject containing runner, inputs, and output
 * @throws {PackageNotFoundError} If package not found
 * @throws {TaskNotFoundError} If task not found in package
 */
export async function packageGetTask(
  storage: StorageBackend,
  repo: string,
  name: string,
  version: string,
  taskName: string
): Promise<TaskObject> {
  const pkg = await packageRead(storage, repo, name, version);
  const taskHash = pkg.tasks.get(taskName);

  if (!taskHash) {
    throw new TaskNotFoundError(taskName);
  }

  return taskObjectRead(storage, repo, taskHash);
}

// =============================================================================
// Workspace Task Operations
// =============================================================================

/**
 * Read workspace state from storage.
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 * @throws {WorkspaceNotDeployedError} If workspace exists but not deployed
 */
async function readWorkspaceState(storage: StorageBackend, repo: string, ws: string) {
  const data = await storage.refs.workspaceRead(repo, ws);

  if (data === null) {
    throw new WorkspaceNotFoundError(ws);
  }

  const record = decodeBeast2For(WorkspaceRecordType)(data);
  if (record.type === 'none') {
    throw new WorkspaceNotDeployedError(ws);
  }
  return record.value;
}

/**
 * Get the deployed package object for a workspace: its record read once,
 * and its package decoded once ({@link packageObjectRead}).
 */
async function getWorkspacePackageObject(storage: StorageBackend, repo: string, ws: string): Promise<PackageObject> {
  const state = await readWorkspaceState(storage, repo, ws);
  return packageObjectRead(storage, repo, state.packageHash);
}

/**
 * A task of a workspace: its name, the hash of its task object, and the task
 * object.
 */
export interface WorkspaceTask {
  /** The task's name */
  readonly name: string;
  /** The hash of its task object */
  readonly hash: string;
  /** Its task object: runner, inputs, output and role */
  readonly task: TaskObject;
}

/**
 * List task names in a workspace.
 *
 * Tasks are defined by the deployed package.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @returns Array of task names
 * @throws If workspace not found or not deployed
 */
export async function workspaceListTasks(
  storage: StorageBackend,
  repo: string,
  ws: string
): Promise<string[]> {
  const pkg = await getWorkspacePackageObject(storage, repo, ws);
  return Array.from(pkg.tasks.keys());
}

/**
 * List a workspace's tasks with their task objects: what a task list serves.
 *
 * @remarks
 * The workspace's record is read once and its package decoded once, and the
 * task objects are read a few at a time ({@link OBJECT_CONCURRENCY}), each
 * once per object and then from memory ({@link taskObjectRead}): a list of
 * two hundred tasks costs one read of the record and, the first time, one
 * read per task object, where it read the record once per task and decoded
 * the package as often.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @returns Each task, in the package's order
 * @throws {WorkspaceNotFoundError} If workspace not found
 * @throws {WorkspaceNotDeployedError} If workspace not deployed
 */
export async function workspaceListTaskObjects(
  storage: StorageBackend,
  repo: string,
  ws: string
): Promise<WorkspaceTask[]> {
  const pkg = await getWorkspacePackageObject(storage, repo, ws);
  const packaged = [...pkg.tasks];
  const tasks: WorkspaceTask[] = new Array<WorkspaceTask>(packaged.length);
  await eachAtMost(packaged.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
    const [name, hash] = packaged[i]!;
    tasks[i] = { name, hash, task: await taskObjectRead(storage, repo, hash) };
  });
  return tasks;
}

/**
 * A composite record external load task resolved by `<record>.<source>` name.
 * Holds the deterministic Stage 1 (`primaryIr`) task, the optional task that
 * emits the load's changes (`deltaIr`), and `allTaskHashes`: those, the
 * launches that apply its changes, the comparison of its rows with those held,
 * the Stage 2 index builds and the launches that apply what they moved, and the
 * Stage 3 summary merges, so workspace-scoped execution/log lookups find
 * whichever ran or failed.
 */
export interface WorkspaceLoadTask {
  readonly name: string;
  readonly recordName: string;
  readonly sourceName: string;
  readonly load: RecordSourceLoad;
  readonly stage1: { readonly taskHash: string; readonly mode: LoadMode; readonly task: TaskObject };
  readonly delta: LoadDeltaTask | null;
  readonly allTaskHashes: readonly string[];
}

const compareString = compareFor(StringType);
const loadTasks = hashMemo<WorkspaceLoadTask>(TASK_OBJECTS_KEPT);
const recordStage23Hashes = hashMemo<readonly string[]>(TASK_OBJECTS_KEPT);

async function resolveRecordStage23TaskHashes(
  storage: StorageBackend,
  repo: string,
  recHash: string,
  recObj: RecordObject,
): Promise<readonly string[]> {
  const key = storageMemoKey(storage, repo, recHash);
  const cached = recordStage23Hashes.get(key);
  if (cached !== undefined) return cached;

  const hashes: string[] = [];
  const seen = new Set<string>();
  const add = (h: string): void => {
    if (!seen.has(h)) {
      seen.add(h);
      hashes.push(h);
    }
  };
  const indexEntries = [...recObj.indexes].sort(([a], [b]) => compareString(a, b));
  const sourceCount = recObj.sources.size;
  for (const [, idxHash] of indexEntries) {
    const indexObj = await keptObject(storage, repo, idxHash, decodeRecordIndexObject);
    const summary = indexObj.form.type === 'summary';
    add(indexBuildTaskHash(indexObj));
    add(movedTaskHash(await emittedTypeOf(storage, repo, indexObj.buildIr), summary));
    if (summary) {
      for (let k = 2; k <= sourceCount; k++) {
        add(buildSummaryMergeTask(indexObj, k).taskHash);
      }
    }
  }
  recordStage23Hashes.set(key, hashes);
  return hashes;
}

/**
 * Resolve a composite external load task (`<record>.<source>`) from an already-
 * decoded {@link PackageObject}, memoized per `(storage, repo, recHash, sourceName)`.
 *
 * @internal
 */
export async function resolvePackageLoadTask(
  storage: StorageBackend,
  repo: string,
  pkg: PackageObject,
  taskName: string,
): Promise<WorkspaceLoadTask | null> {
  const dot = taskName.lastIndexOf('.');
  if (dot <= 0 || dot === taskName.length - 1) return null;
  const recordName = taskName.slice(0, dot);
  const sourceName = taskName.slice(dot + 1);
  if (!COMPOSITE_SOURCE_NAME.test(sourceName)) return null;
  const recHash = pkg.records.get(recordName);
  if (recHash === undefined) return null;

  const memoKey = storageMemoKey(storage, repo, recHash, sourceName);
  const cached = loadTasks.get(memoKey);
  if (cached !== undefined) return cached;

  const recObj = await keptObject(storage, repo, recHash, decodeRecordObject);
  const src = recObj.sources.get(sourceName);
  if (src?.kind.type !== 'load') return null;
  const load = src.kind.value;
  const stage1 = await resolveLoadStage1Task(storage, repo, sourceName, load);
  const delta = await resolveLoadDeltaTask(storage, repo, sourceName, load);
  const stage23 = await resolveRecordStage23TaskHashes(storage, repo, recHash, recObj);
  const allSet = new Set<string>([stage1.taskHash]);
  if (delta !== null) {
    allSet.add(delta.taskHash);
    const indexes = await Promise.all([...recObj.indexes].map(async ([name, hash]) =>
      [name, await keptObject(storage, repo, hash, decodeRecordIndexObject)] as const));
    for (const h of patchTaskHashes(delta.deltaType, sourceName, indexes)) allSet.add(h);
  }
  if (stage1.mode === 'replace') allSet.add(rowsTaskHash(await emittedTypeOf(storage, repo, load.primaryIr)));
  for (const h of stage23) allSet.add(h);
  const resolved: WorkspaceLoadTask = {
    name: taskName,
    recordName,
    sourceName,
    load,
    stage1,
    delta,
    allTaskHashes: [...allSet],
  };
  loadTasks.set(memoKey, resolved);
  return resolved;
}

/**
 * Resolve `taskName` in a workspace to its task object hash(es) WITHOUT
 * reading the `TaskObject` for regular tasks (preserving zero-object-read
 * behavior for `listExecutions` and `namedExecution`).
 *
 * @internal
 */
export async function workspaceResolveTaskHashes(
  storage: StorageBackend,
  repo: string,
  ws: string,
  taskName: string,
  options?: { readonly includeLoadStages?: boolean },
): Promise<{ readonly kind: 'task'; readonly hashes: readonly [string] } | { readonly kind: 'load'; readonly hashes: readonly string[] }> {
  const pkg = await getWorkspacePackageObject(storage, repo, ws);
  const hash = pkg.tasks.get(taskName);
  if (hash !== undefined) {
    return { kind: 'task', hashes: [hash] };
  }
  const loadTask = await resolvePackageLoadTask(storage, repo, pkg, taskName);
  if (loadTask !== null) {
    const hashes = options?.includeLoadStages
      ? loadTask.allTaskHashes
      : [loadTask.stage1.taskHash, ...(loadTask.delta !== null ? [loadTask.delta.taskHash] : [])];
    return { kind: 'load', hashes };
  }
  throw new TaskNotFoundError(taskName);
}

/**
 * Resolve `taskName` in a workspace in a single workspace/package read,
 * distinguishing regular package tasks from composite external load tasks
 * (`<record>.<source>`).
 *
 * @internal
 */
export async function workspaceResolveTask(
  storage: StorageBackend,
  repo: string,
  ws: string,
  taskName: string,
): Promise<{ readonly kind: 'task'; readonly value: WorkspaceTask } | { readonly kind: 'load'; readonly value: WorkspaceLoadTask }> {
  const pkg = await getWorkspacePackageObject(storage, repo, ws);
  const hash = pkg.tasks.get(taskName);
  if (hash !== undefined) {
    return { kind: 'task', value: { name: taskName, hash, task: await taskObjectRead(storage, repo, hash) } };
  }
  const loadTask = await resolvePackageLoadTask(storage, repo, pkg, taskName);
  if (loadTask !== null) {
    return { kind: 'load', value: loadTask };
  }
  throw new TaskNotFoundError(taskName);
}

/**
 * Resolve a composite record external load task by its `<record>.<source>`
 * name in a workspace, or `null` when `taskName` is a regular task or not a
 * composite external load source.
 */
export async function workspaceFindLoadTask(
  storage: StorageBackend,
  repo: string,
  ws: string,
  taskName: string,
): Promise<WorkspaceLoadTask | null> {
  const pkg = await getWorkspacePackageObject(storage, repo, ws);
  if (pkg.tasks.has(taskName)) return null;
  return resolvePackageLoadTask(storage, repo, pkg, taskName);
}

/**
 * Find a task in a workspace: its hash and its task object, the workspace's
 * record read once and its package decoded once. Resolves both regular package
 * tasks and composite record external load tasks (`<record>.<source>`).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param taskName - Name of the task
 * @returns The task
 * @throws {WorkspaceNotFoundError} If workspace not found
 * @throws {WorkspaceNotDeployedError} If workspace not deployed
 * @throws {TaskNotFoundError} If task not found
 */
export async function workspaceFindTask(
  storage: StorageBackend,
  repo: string,
  ws: string,
  taskName: string
): Promise<WorkspaceTask> {
  const pkg = await getWorkspacePackageObject(storage, repo, ws);
  const hash = pkg.tasks.get(taskName);

  if (hash !== undefined) {
    return { name: taskName, hash, task: await taskObjectRead(storage, repo, hash) };
  }

  const loadTask = await resolvePackageLoadTask(storage, repo, pkg, taskName);
  if (loadTask !== null) {
    return { name: taskName, hash: loadTask.stage1.taskHash, task: loadTask.stage1.task };
  }

  throw new TaskNotFoundError(taskName);
}

/**
 * Get task hash from a workspace. Resolves both regular package tasks and
 * composite record external load tasks (`<record>.<source>`).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param taskName - Name of the task
 * @returns The hash of the TaskObject
 * @throws {WorkspaceNotFoundError} If workspace not found
 * @throws {WorkspaceNotDeployedError} If workspace not deployed
 * @throws {TaskNotFoundError} If task not found
 */
export async function workspaceGetTaskHash(
  storage: StorageBackend,
  repo: string,
  ws: string,
  taskName: string
): Promise<string> {
  const pkg = await getWorkspacePackageObject(storage, repo, ws);
  const taskHash = pkg.tasks.get(taskName);

  if (taskHash !== undefined) {
    return taskHash;
  }

  const loadTask = await resolvePackageLoadTask(storage, repo, pkg, taskName);
  if (loadTask !== null) {
    return loadTask.stage1.taskHash;
  }

  throw new TaskNotFoundError(taskName);
}

/**
 * Get task details from a workspace.
 *
 * Tasks are defined by the deployed package.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param taskName - Name of the task
 * @returns The TaskObject containing runner, inputs, and output
 * @throws If workspace not deployed or task not found
 */
export async function workspaceGetTask(
  storage: StorageBackend,
  repo: string,
  ws: string,
  taskName: string
): Promise<TaskObject> {
  return (await workspaceFindTask(storage, repo, ws, taskName)).task;
}
