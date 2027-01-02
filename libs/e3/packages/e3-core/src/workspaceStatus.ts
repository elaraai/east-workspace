/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Workspace status - dry-run analysis of dataflow execution state.
 *
 * Provides a complete view of workspace state including:
 * - Lock status (who holds it, since when)
 * - Dataset status (unset, stale, up-to-date)
 * - Task status (up-to-date, ready, waiting, in-progress)
 *
 * This is read-only and does not require a lock.
 */

import { heardOf, pagesOf, type Heard } from './record-pages.js';
import { compareFor, decodeBeast2For, equalFor, printFor, StringType, variant } from '@elaraai/east';
import {
  LockStateType,
  WorkspaceRecordType,
  decodeRecordObject,
  pathToString,
  treePathToRefPath,
  type DatasetRef,
  type ExecutionStatus,
  type RecordObject,
  type RecordSourceLoad,
  type StopReason,
  type TaskObject,
  type TreePath,
  type Structure,
} from '@elaraai/e3-types';
import { inputsHash } from './executions.js';
import { OBJECT_CONCURRENCY, eachAtMost } from './concurrency.js';
import { taskInputRead } from './dataset-open.js';
import {
  WorkspaceNotFoundError,
  WorkspaceNotDeployedError,
  checkName,
  lockStateToHolderInfo,
  type LockHolderInfo,
} from './errors.js';
import type { TaskRunner } from './execution/interfaces.js';
import { computeHash } from './objects.js';
import { packageObjectRead } from './packages.js';
import { deliveryLoaded, feedDelivery, loadExecutionSlot } from './record-load-slots.js';
import { keptObject } from './memo.js';
import type { StorageBackend } from './storage/interfaces.js';
import { resolvePackageLoadTask, taskObjectRead, type WorkspaceLoadTask } from './tasks.js';

const compareString = compareFor(StringType);
const sameHash = equalFor(StringType);

// =============================================================================
// Types
// =============================================================================

/**
 * Status of a dataset in the workspace.
 */
export type DatasetStatus =
  | { type: 'unset' }           // No value assigned
  | { type: 'stale' }           // Value exists but is outdated (upstream task needs rerun)
  | { type: 'up-to-date' };     // Value is current

/**
 * Status of a task in the workspace.
 */
export type TaskStatus =
  | { type: 'up-to-date'; cached: boolean }  // Output matches cached execution
  | { type: 'ready' }                         // Can run immediately (all inputs ready)
  | { type: 'waiting'; reason: string }       // Waiting on upstream tasks or unset inputs
  | { type: 'in-progress'; pid?: number; startedAt?: Date }  // Currently executing
  | { type: 'failed'; exitCode: number; completedAt?: Date }  // Last execution failed (non-zero exit)
  | { type: 'error'; message: string; completedAt?: Date }    // Last execution had internal error
  | { type: 'stale-running'; pid?: number; startedAt?: Date };  // Marked running, but can no longer finish

/**
 * Information about a dataset in the status report.
 */
export interface DatasetStatusInfo {
  /** Dataset path (e.g., "inputs.sales_data") */
  path: string;
  /** Current status */
  status: DatasetStatus;
  /** Hash of current value (if set) */
  hash: string | null;
  /** True if this is a task output */
  isTaskOutput: boolean;
  /** Name of task that produces this (if any) */
  producedBy: string | null;
}

/**
 * Information about a task in the status report.
 */
export interface TaskStatusInfo {
  /** Task name */
  name: string;
  /** Task hash */
  hash: string;
  /** Current status */
  status: TaskStatus;
  /** Input dataset paths */
  inputs: string[];
  /** Output dataset path */
  output: string;
  /** Tasks this one depends on */
  dependsOn: string[];
  /** The highest peak resident memory, in bytes, a runner of the execution
   *  the status comes from reached — the one the output came from, or the
   *  failure — or `null` when it recorded none, or while it runs */
  peakBytes: number | null;
  /** Why the latest attempt over the task's current inputs stopped, when it
   *  was cancelled or interrupted and the task therefore reads `ready`;
   *  `null` otherwise */
  stopped: StopReason | null;
}

/**
 * What {@link workspaceStatus} answers for.
 */
export interface WorkspaceStatusOptions {
  /**
   * The datasets to answer for, such as those a UI binds. The answer then
   * holds those the workspace has, and the tasks that produce them, each with
   * the status the whole workspace's answer gives it, and its summary counts
   * them. A path that names no dataset of the workspace — one a redeploy
   * removed, or a tree — is left out. Every dataset and task when omitted.
   */
  paths?: readonly TreePath[];
}

/**
 * Complete workspace status report.
 */
export interface WorkspaceStatusResult {
  /** Workspace name */
  workspace: string;
  /** Lock status - null if not locked */
  lock: LockHolderInfo | null;
  /** Status of all datasets */
  datasets: DatasetStatusInfo[];
  /** Where each record is that the answer was asked for by name, by its path: what a page that saves to it goes by */
  records: ReadonlyMap<string, Heard>;
  /** Status of all tasks */
  tasks: TaskStatusInfo[];
  /** Summary counts */
  summary: {
    datasets: {
      total: number;
      unset: number;
      stale: number;
      upToDate: number;
    };
    tasks: {
      total: number;
      upToDate: number;
      ready: number;
      waiting: number;
      inProgress: number;
      failed: number;
      error: number;
      staleRunning: number;
    };
  };
}

// =============================================================================
// Internal Types
// =============================================================================

/**
 * Information about a task in the dependency graph.
 */
interface TaskNode {
  name: string;
  hash: string;
  task: TaskObject | null;
  inputPaths: TreePath[];
  outputPath: TreePath;
  load?: {
    readonly record: string;
    readonly source: string;
    readonly spec: RecordSourceLoad;
    readonly loadTask: WorkspaceLoadTask;
  };
}

// =============================================================================
// Workspace State Reader
// =============================================================================

/**
 * Read workspace state.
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

// =============================================================================
// Main Function
// =============================================================================

/**
 * Get comprehensive status of a workspace.
 *
 * Performs a dry-run analysis of the workspace to determine:
 * - Whether the workspace is locked (and by whom)
 * - Status of each dataset (unset, stale, up-to-date)
 * - Status of each task (up-to-date, ready, waiting, in-progress)
 *
 * This is a read-only operation that does not modify workspace state
 * and does not require acquiring a lock.
 *
 * A task whose execution is recorded running is in progress while the runner
 * says the execution can still finish ({@link TaskRunner.executionAlive}), and
 * stale once it cannot: the runner that started it knows, wherever it runs.
 *
 * Asked for named datasets (`options.paths`), it answers those and the tasks
 * that produce them, and reads no other task's executions: a UI's poll costs
 * what it binds, not the workspace. It reads every task object either way,
 * since which task produces which dataset is in its task object — once per
 * object, and from memory after (`taskObjectRead`), as it reads the package
 * (`packageObjectRead`).
 *
 * What it reads is the workspace's and what runs in it, never its history,
 * and it reads each kind in one call of the store: the dataset refs — a whole
 * workspace's (`DatasetRefStore.readAll`), or the named datasets' and their
 * tasks' inputs and outputs (`DatasetRefStore.readMany`) — then the attempts
 * recorded running of every task it computes
 * (`RefStore.executionListRunningMany`), then the latest attempt over each
 * one's current inputs (`RefStore.executionGetLatestMany`). So a poll costs a
 * backend whose reads are requests a few requests, not one per task, and the
 * same on the day a workspace is deployed and a year on. A poll that asks
 * whether anything changed since its last asks {@link workspaceStatusRevision}
 * first.
 *
 * @param storage - Storage backend
 * @param runner - The runner the workspace's tasks run on
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param ws - Workspace name
 * @param options - The datasets to answer for; every one when omitted
 * @returns Complete status report
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 * @throws {WorkspaceNotDeployedError} If workspace has no package deployed
 */
export async function workspaceStatus(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  ws: string,
  options: WorkspaceStatusOptions = {},
): Promise<WorkspaceStatusResult> {
  // Check lock status first
  const lockState = await storage.locks.getState(repo, ws);
  const lock = lockState ? lockStateToHolderInfo(lockState) : null;

  // Read workspace state
  const state = await readWorkspaceState(storage, repo, ws);

  // Read package object to get tasks and structure: once, from memory after
  const pkgObject = await packageObjectRead(storage, repo, state.packageHash);

  // Every task object, a few at a time, each from memory once read: which
  // task produces which dataset is in its task object, whatever the answer
  // is for.
  const packaged = [...pkgObject.tasks];
  const taskObjects: TaskObject[] = new Array<TaskObject>(packaged.length);
  await eachAtMost(packaged.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
    taskObjects[i] = await taskObjectRead(storage, repo, packaged[i]![1]);
  });

  // Build task nodes (regular package tasks + fed composite record loads).
  // Fed load nodes are NEVER registered in `outputToTask` so composite records
  // stay root inputs rather than a single task's output.
  const taskNodes = new Map<string, TaskNode>();
  const outputToTask = new Map<string, string>(); // output path -> regular task name
  const loadsByRecordPath = new Map<string, string[]>();
  packaged.forEach(([taskName, taskHash], i) => {
    const task = taskObjects[i]!;
    outputToTask.set(pathToString(task.output.path), taskName);
    taskNodes.set(taskName, {
      name: taskName,
      hash: taskHash,
      task,
      inputPaths: task.inputs.map((input) => input.path),
      outputPath: task.output.path,
    });
  });

  // Synthesize fed load nodes (`<record>.<source>`) for composite records in
  // canonical sorted order using memoized record/load-task decoders.
  const packagedRecords = [...pkgObject.records].sort(([a], [b]) => compareString(a, b));
  const recordObjects: RecordObject[] = new Array<RecordObject>(packagedRecords.length);
  await eachAtMost(packagedRecords.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
    recordObjects[i] = await keptObject(storage, repo, packagedRecords[i]![1], decodeRecordObject);
  });
  const pendingLoads: Array<{
    readonly recName: string;
    readonly srcName: string;
    readonly loadName: string;
    readonly spec: RecordSourceLoad;
    readonly recOutputPath: TreePath;
    readonly recOutputStr: string;
  }> = [];
  packagedRecords.forEach(([recName], i) => {
    const recObj = recordObjects[i]!;
    if (recObj.sources.size === 0) return;
    const recOutputPath: TreePath = [variant('field', 'records'), variant('field', recName)];
    const recOutputStr = pathToString(recOutputPath);
    const sources = [...recObj.sources].sort(([a], [b]) => compareString(a, b));
    for (const [srcName, src] of sources) {
      if (src.kind.type !== 'load') continue;
      if (src.kind.value.feed.type !== 'some') continue;
      pendingLoads.push({
        recName,
        srcName,
        loadName: `${recName}.${srcName}`,
        spec: src.kind.value,
        recOutputPath,
        recOutputStr,
      });
    }
  });
  const resolvedLoads: Array<WorkspaceLoadTask | null> = new Array<WorkspaceLoadTask | null>(pendingLoads.length);
  await eachAtMost(pendingLoads.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
    resolvedLoads[i] = await resolvePackageLoadTask(storage, repo, pkgObject, pendingLoads[i]!.loadName);
  });
  pendingLoads.forEach((item, i) => {
    const loadTask = resolvedLoads[i];
    if (loadTask === null || loadTask === undefined) return;
    if (item.spec.feed.type !== 'some') return;
    taskNodes.set(item.loadName, {
      name: item.loadName,
      hash: loadTask.stage1.taskHash,
      task: null,
      inputPaths: [item.spec.feed.value],
      outputPath: item.recOutputPath,
      load: { record: item.recName, source: item.srcName, spec: item.spec, loadTask },
    });
    const list = loadsByRecordPath.get(item.recOutputStr) ?? [];
    list.push(item.loadName);
    loadsByRecordPath.set(item.recOutputStr, list);
  });

  // The datasets answered for: every one the structure holds, or those of
  // them named.
  const structurePaths: TreePath[] = [];
  collectDatasetPaths(pkgObject.data.structure, [], structurePaths);
  const named = options.paths === undefined ? null : new Set(options.paths.map(pathToString));
  const datasetPaths = named === null ? structurePaths : structurePaths.filter((path) => named.has(pathToString(path)));

  // Determine task dependencies (deduplicated when a composite entry index expands to S per-source params)
  const taskDependsOn = new Map<string, string[]>();
  for (const [taskName, node] of taskNodes) {
    const seenDeps = new Set<string>();
    const deps: string[] = [];
    for (const inputPath of node.inputPaths) {
      const inputPathStr = pathToString(inputPath);
      const producerTask = outputToTask.get(inputPathStr);
      if (producerTask && !seenDeps.has(producerTask)) {
        seenDeps.add(producerTask);
        deps.push(producerTask);
      }
    }
    taskDependsOn.set(taskName, deps);
  }

  // Soft-ordering helper: check whether `candidate` is a transitive `dependsOn`
  // ancestor of `nodeName` so self-feeding records never create false cycles.
  const isDependsOnAncestor = (nodeName: string, candidate: string): boolean => {
    const visited = new Set<string>();
    const stack = [...(taskDependsOn.get(nodeName) ?? [])];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur === candidate) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      for (const dep of taskDependsOn.get(cur) ?? []) stack.push(dep);
    }
    return false;
  };
  const softLoadsOf = (taskName: string): string[] => {
    const node = taskNodes.get(taskName);
    if (!node || loadsByRecordPath.size === 0) return [];
    const selfOut = node.load !== undefined ? pathToString(node.outputPath) : null;
    const result: string[] = [];
    const seen = new Set<string>();
    for (const inp of node.inputPaths) {
      const inpStr = pathToString(inp);
      if (selfOut !== null && inpStr === selfOut) continue;
      for (const loadName of loadsByRecordPath.get(inpStr) ?? []) {
        if (loadName === taskName || seen.has(loadName)) continue;
        if (!isDependsOnAncestor(loadName, taskName)) {
          seen.add(loadName);
          result.push(loadName);
        }
      }
    }
    return result;
  };

  // The tasks answered for: every one, or those producing (or feeding) the
  // datasets answered for. Each one's status is computed, and so is each of
  // its direct upstream tasks' and non-ancestor fed loads', whose staleness
  // makes a ready one wait; no other task's executions are read.
  const producers = new Set<string>();
  for (const path of datasetPaths) {
    const pathStr = pathToString(path);
    const prod = outputToTask.get(pathStr);
    if (prod !== undefined) producers.add(prod);
    for (const loadName of loadsByRecordPath.get(pathStr) ?? []) producers.add(loadName);
  }
  const answered = [...taskNodes.keys()].filter((taskName) => named === null || producers.has(taskName));
  const computed = new Set(answered);
  for (const taskName of answered) {
    for (const depName of taskDependsOn.get(taskName) ?? []) computed.add(depName);
    for (const loadName of softLoadsOf(taskName)) computed.add(loadName);
  }

  // The refs read, each once, in one store call: the whole workspace's, or
  // those of the datasets answered for and of the inputs and outputs of the
  // tasks whose statuses are computed.
  const refs = named === null
    ? await storage.datasets.readAll(repo, ws)
    : await readRefs(storage, repo, ws, [
      ...datasetPaths,
      ...[...computed].flatMap((taskName) => [...taskNodes.get(taskName)!.inputPaths, taskNodes.get(taskName)!.outputPath]),
    ]);

  // Determine which tasks are stale (need to rerun)
  // A task is stale if:
  // 1. No cached execution for current inputs, OR
  // 2. Cached output doesn't match current workspace output, OR
  // 3. Any upstream task is stale
  const taskIsStale = new Map<string, boolean>();
  const taskStatus = new Map<string, TaskStatus>();
  const taskPeak = new Map<string, number | null>();
  const taskStopped = new Map<string, StopReason | null>();

  // First pass (regular tasks): each computed regular task's status, its
  // executions read in two calls of the store for all of them.
  const computedRegular = [...computed]
    .map((taskName) => taskNodes.get(taskName)!)
    .filter((node) => node.load === undefined);
  const computedLoads = [...computed]
    .map((taskName) => taskNodes.get(taskName)!)
    .filter((node) => node.load !== undefined);

  const running = computedRegular.length === 0
    ? []
    : await storage.refs.executionListRunningMany(repo, computedRegular.map((node) => node.hash));
  const inProgress = new Map<string, TaskStatus>();
  await eachAtMost(computedRegular.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
    const status = await checkInProgress(storage, runner, computedRegular[i]!.hash, running[i]!);
    if (status !== null) inProgress.set(computedRegular[i]!.name, status);
  });
  // Each one's current inputs, a few tasks at a time: an index input reads its
  // record's state, once per state and from memory after
  const found = new Array<string | TaskStatus>(computedRegular.length);
  await eachAtMost(computedRegular.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
    const node = computedRegular[i]!;
    found[i] = inProgress.get(node.name) ?? await inputsOf(storage, repo, refs, node, outputToTask);
  });
  const pending: Array<{ node: TaskNode; inHash: string }> = [];
  computedRegular.forEach((node, i) => {
    const current = found[i]!;
    if (typeof current === 'string') pending.push({ node, inHash: current });
    else {
      taskStatus.set(node.name, current);
      taskIsStale.set(node.name, true);
    }
  });
  const latest = pending.length === 0
    ? []
    : await storage.refs.executionGetLatestMany(repo, pending.map(({ node, inHash }) => ({ taskHash: node.hash, inputsHash: inHash })));
  pending.forEach(({ node }, i) => {
    const { status, peakBytes, stopped } = statusOfLatest(refs, node, latest[i]!);
    taskStatus.set(node.name, status);
    taskPeak.set(node.name, peakBytes ?? null);
    taskStopped.set(node.name, stopped ?? null);
    taskIsStale.set(node.name, status.type !== 'up-to-date');
  });

  // First pass (fed composite record load nodes): O(1)-call status check using
  // the already-read `refs` plus at most ONE `runStates.readLatest` (and at
  // most one batched `executionListRunningMany` when this workspace has an
  // active in-progress load) — zero history walks, zero cross-workspace leaks.
  if (computedLoads.length > 0) {
    const latestState = await storage.runStates(repo).readLatest(repo, ws);
    const activeRunningLoads = latestState?.status === 'running'
      ? computedLoads.filter((node) => latestState.tasks.get(node.name)?.status === 'in_progress')
      : [];
    const runningByTaskHash = new Map<string, Array<{ inputsHash: string; status: ExecutionStatus }>>();
    if (activeRunningLoads.length > 0) {
      const uniqueRunningHashes = [...new Set(activeRunningLoads.flatMap((n) => n.load!.loadTask.allTaskHashes))];
      const runningLists = await storage.refs.executionListRunningMany(repo, uniqueRunningHashes);
      uniqueRunningHashes.forEach((h, idx) => {
        runningByTaskHash.set(h, runningLists[idx]!);
      });
    }

    await eachAtMost(computedLoads, OBJECT_CONCURRENCY, async (node) => {
      const load = node.load!;
      const feedPath = node.inputPaths[0]!;
      const feedPathStr = pathToString(feedPath);
      const { refType: feedType, hash: feedHeld } = refOf(refs, feedPath);
      if (feedType === 'unassigned' || feedHeld === null) {
        const producerTask = outputToTask.get(feedPathStr);
        const waitStatus: TaskStatus = producerTask !== undefined
          ? { type: 'waiting', reason: `Waiting for task '${producerTask}'` }
          : { type: 'waiting', reason: `Input '${feedPathStr}' is not set` };
        taskStatus.set(node.name, waitStatus);
        taskPeak.set(node.name, null);
        taskStopped.set(node.name, null);
        taskIsStale.set(node.name, true);
        return;
      }

      const feedHash = await feedDelivery(storage, repo, feedPathStr, feedHeld);
      const recRef = refs.get(treePathToRefPath(node.outputPath));
      if (recRef === undefined || recRef.type !== 'value') {
        taskStatus.set(node.name, { type: 'waiting', reason: `Record '${pathToString(node.outputPath)}' is not set` });
        taskPeak.set(node.name, null);
        taskStopped.set(node.name, null);
        taskIsStale.set(node.name, true);
        return;
      }

      const stateTask = latestState?.tasks.get(node.name);
      const isWsInProgress = latestState?.status === 'running' && stateTask?.status === 'in_progress';
      let staleRunning: { pid: number; startedAt: Date } | null = null;
      if (isWsInProgress) {
        for (const th of load.loadTask.allTaskHashes) {
          const isPrimaryOrDelta = th === load.loadTask.stage1.taskHash || th === load.loadTask.delta?.taskHash;
          for (const item of runningByTaskHash.get(th) ?? []) {
            if (item.status.type !== 'running' || item.status.value.unit) continue;
            if (isPrimaryOrDelta && item.status.value.inputHashes[0] !== feedHash) continue;
            const alive = Object.is(
              await runner.executionAlive(storage, th, item.inputsHash, item.status.value),
              true,
            );
            if (alive) {
              taskStatus.set(node.name, {
                type: 'in-progress',
                pid: Number(item.status.value.pid),
                startedAt: item.status.value.startedAt,
              });
              taskPeak.set(node.name, null);
              taskStopped.set(node.name, null);
              taskIsStale.set(node.name, true);
              return;
            }
            if (staleRunning === null) {
              staleRunning = {
                pid: Number(item.status.value.pid),
                startedAt: item.status.value.startedAt,
              };
            }
          }
        }
      }

      if (deliveryLoaded(recRef.value.versions, load.source, feedHash)) {
        let peak: number | null = null;
        const recExecId = recRef.value.versions.get(loadExecutionSlot(load.source));
        const stateExec = stateTask?.execution;
        if (
          recExecId !== undefined
          && stateExec?.type === 'some'
          && stateExec.value.executionId === recExecId
        ) {
          for (const th of load.loadTask.allTaskHashes) {
            const st = await storage.refs.executionGet(repo, th, stateExec.value.inputsHash, stateExec.value.executionId);
            if (st !== null) {
              if (st.type === 'success' && st.value.peakBytes.type === 'some') {
                peak = Number(st.value.peakBytes.value);
              }
              break;
            }
          }
        }
        taskStatus.set(node.name, { type: 'up-to-date', cached: true });
        taskPeak.set(node.name, peak);
        taskStopped.set(node.name, null);
        taskIsStale.set(node.name, false);
        return;
      }

      // Inspect this workspace's latest run state for failures / stops across
      // Stage 1, delta, Stage 2 index builds, and Stage 3 summary merges.
      let stateStatus: { taskHash: string; status: ExecutionStatus } | null = null;
      const stateExec = stateTask?.execution;
      if (stateExec?.type === 'some' && stateExec.value.executionId !== '') {
        for (const th of load.loadTask.allTaskHashes) {
          const st = await storage.refs.executionGet(repo, th, stateExec.value.inputsHash, stateExec.value.executionId);
          if (st !== null) {
            stateStatus = { taskHash: th, status: st };
            break;
          }
        }
      }
      const producerTask = outputToTask.get(feedPathStr);
      const latestMatchesFeed = (() => {
        if (stateStatus !== null) {
          const isPrimaryOrDelta = stateStatus.taskHash === load.loadTask.stage1.taskHash
            || stateStatus.taskHash === load.loadTask.delta?.taskHash;
          if (isPrimaryOrDelta) {
            return stateStatus.status.value.inputHashes[0] === feedHash;
          }
        }
        if (latestState === null) return false;
        if (producerTask !== undefined) {
          const prodHash = latestState.tasks.get(producerTask)?.outputHash;
          return prodHash?.type === 'some' && sameHash(prodHash.value, feedHash);
        }
        const snapFeed = latestState.inputSnapshot.get(feedPathStr);
        return snapFeed !== undefined && sameHash(snapFeed, feedHash);
      })();

      if (latestMatchesFeed) {
        if (stateStatus?.status.type === 'failed') {
          taskStatus.set(node.name, {
            type: 'failed',
            exitCode: Number(stateStatus.status.value.exitCode),
            completedAt: stateStatus.status.value.completedAt,
          });
          taskPeak.set(
            node.name,
            stateStatus.status.value.peakBytes.type === 'some' ? Number(stateStatus.status.value.peakBytes.value) : null,
          );
          taskStopped.set(node.name, null);
          taskIsStale.set(node.name, true);
          return;
        }
        if (stateStatus?.status.type === 'error') {
          taskStatus.set(node.name, {
            type: 'error',
            message: stateStatus.status.value.message,
            completedAt: stateStatus.status.value.completedAt,
          });
          taskPeak.set(node.name, null);
          taskStopped.set(node.name, null);
          taskIsStale.set(node.name, true);
          return;
        }
        if (stateTask?.status === 'failed') {
          taskStatus.set(node.name, {
            type: 'failed',
            exitCode: stateTask.exitCode.type === 'some' ? Number(stateTask.exitCode.value) : 1,
            ...(stateTask.completedAt.type === 'some' && { completedAt: stateTask.completedAt.value }),
          });
          taskPeak.set(node.name, null);
          taskStopped.set(node.name, null);
          taskIsStale.set(node.name, true);
          return;
        }
        if (stateStatus?.status.type === 'cancelled' || stateStatus?.status.type === 'interrupted') {
          taskStatus.set(node.name, { type: 'ready' });
          taskPeak.set(node.name, null);
          taskStopped.set(node.name, stateStatus.status.value.reason);
          taskIsStale.set(node.name, true);
          return;
        }
      }
      if (staleRunning !== null) {
        taskStatus.set(node.name, {
          type: 'stale-running',
          pid: staleRunning.pid,
          startedAt: staleRunning.startedAt,
        });
        taskPeak.set(node.name, null);
        taskStopped.set(node.name, null);
        taskIsStale.set(node.name, true);
        return;
      }
      taskStatus.set(node.name, { type: 'ready' });
      taskPeak.set(node.name, null);
      taskStopped.set(node.name, null);
      taskIsStale.set(node.name, true);
    });
  }

  // Second pass: mark tasks as waiting if an upstream task or non-ancestor fed
  // load targeting a composite record they read is stale. A task that waits no
  // longer reads ready for its stopped attempt, so its reason goes.
  for (const taskName of answered) {
    const currentStatus = taskStatus.get(taskName)!;
    if (currentStatus.type === 'ready') {
      let waitingOn: string | null = null;
      for (const depName of taskDependsOn.get(taskName) ?? []) {
        if (taskIsStale.get(depName)) {
          waitingOn = depName;
          break;
        }
      }
      if (waitingOn === null) {
        for (const loadName of softLoadsOf(taskName)) {
          if (taskIsStale.get(loadName)) {
            waitingOn = loadName;
            break;
          }
        }
      }
      if (waitingOn !== null) {
        taskStatus.set(taskName, {
          type: 'waiting',
          reason: `Waiting for task '${waitingOn}'`,
        });
        taskStopped.set(taskName, null);
      }
    }
  }

  // Build dataset status, from the refs read
  const datasetStatusInfos = datasetPaths.map((datasetPath): DatasetStatusInfo => {
    const pathStr = pathToString(datasetPath);
    const { refType, hash } = refOf(refs, datasetPath);

    const producerTask = outputToTask.get(pathStr) ?? null;
    const isTaskOutput = producerTask !== null;
    const fedLoads = loadsByRecordPath.get(pathStr);
    const hasStaleFedLoad = fedLoads !== undefined && fedLoads.some((loadName) => taskIsStale.get(loadName));

    let status: DatasetStatus;
    if (refType === 'unassigned') {
      status = { type: 'unset' };
    } else if ((isTaskOutput && producerTask && taskIsStale.get(producerTask)) || hasStaleFedLoad) {
      status = { type: 'stale' };
    } else {
      status = { type: 'up-to-date' };
    }

    return {
      path: pathStr,
      status,
      hash,
      isTaskOutput,
      producedBy: producerTask,
    };
  });

  // Where each record is, of those the answer was asked for by name
  const records = new Map<string, Heard>();
  for (const path of named === null ? [] : datasetPaths) {
    const heard = recordHeard(refs, path);
    if (heard !== null) records.set(pathToString(path), heard);
  }

  // Build task status info
  const taskStatusInfos: TaskStatusInfo[] = [];
  for (const taskName of answered) {
    const node = taskNodes.get(taskName)!;
    taskStatusInfos.push({
      name: taskName,
      hash: node.hash,
      status: taskStatus.get(taskName)!,
      inputs: [...new Set(node.inputPaths.map(pathToString))],
      output: pathToString(node.outputPath),
      dependsOn: taskDependsOn.get(taskName) ?? [],
      peakBytes: taskPeak.get(taskName) ?? null,
      stopped: taskStopped.get(taskName) ?? null,
    });
  }

  // Compute summary
  const summary = {
    datasets: {
      total: datasetStatusInfos.length,
      unset: datasetStatusInfos.filter((d) => d.status.type === 'unset').length,
      stale: datasetStatusInfos.filter((d) => d.status.type === 'stale').length,
      upToDate: datasetStatusInfos.filter((d) => d.status.type === 'up-to-date').length,
    },
    tasks: {
      total: taskStatusInfos.length,
      upToDate: taskStatusInfos.filter((t) => t.status.type === 'up-to-date').length,
      ready: taskStatusInfos.filter((t) => t.status.type === 'ready').length,
      waiting: taskStatusInfos.filter((t) => t.status.type === 'waiting').length,
      inProgress: taskStatusInfos.filter((t) => t.status.type === 'in-progress').length,
      failed: taskStatusInfos.filter((t) => t.status.type === 'failed').length,
      error: taskStatusInfos.filter((t) => t.status.type === 'error').length,
      staleRunning: taskStatusInfos.filter((t) => t.status.type === 'stale-running').length,
    },
  };

  return {
    workspace: ws,
    lock,
    datasets: datasetStatusInfos,
    records,
    tasks: taskStatusInfos,
    summary,
  };
}

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Recursively collect all dataset paths from a structure.
 */
function collectDatasetPaths(
  structure: Structure,
  currentPath: TreePath,
  result: TreePath[]
): void {
  if (structure.type === 'value') {
    result.push(currentPath);
  } else if (structure.type === 'struct') {
    for (const [fieldName, childStructure] of structure.value) {
      const childPath: TreePath = [...currentPath, variant('field', fieldName)];
      collectDatasetPaths(childStructure, childPath, result);
    }
  }
}

/**
 * Reads the refs at `paths`, each once however often it is named, in one
 * call of the store.
 *
 * @returns Each ref there is, by its dataset path
 */
function readRefs(storage: StorageBackend, repo: string, ws: string, paths: readonly TreePath[]): Promise<Map<string, DatasetRef>> {
  return storage.datasets.readMany(repo, ws, [...new Set(paths.map(treePathToRefPath))]);
}

/**
 * A dataset's ref, as status reads it from the refs read: whether it is
 * assigned, and its value's hash. A dataset with no ref is unassigned.
 */
function refOf(refs: ReadonlyMap<string, DatasetRef>, path: TreePath): { refType: DatasetRef['type']; hash: string | null } {
  const ref = refs.get(treePathToRefPath(path));
  if (ref === undefined || ref.type === 'unassigned') return { refType: 'unassigned', hash: null };
  if (ref.type === 'null') return { refType: 'null', hash: null };
  return { refType: 'value', hash: ref.value.hash };
}

/**
 * A task's current inputs, from the refs read: the hash of them, when every
 * input is set; or else the status the task reads, waiting for the tasks
 * producing the unset ones, or for an external input to be set.
 *
 * An input that is an index of a record is the index's manifest, found in the
 * state the record's ref holds, as the dataflow keys the task's executions
 * (`taskInputRead`, which the run decides by too): a state is read once and
 * then from memory, so a status polled over an unchanged record reads nothing
 * more for it.
 */
async function inputsOf(
  storage: StorageBackend,
  repo: string,
  refs: ReadonlyMap<string, DatasetRef>,
  node: TaskNode,
  outputToTask: Map<string, string>,
): Promise<string | TaskStatus> {
  const currentInputHashes: string[] = [];
  let hasUnsetInputs = false;
  const waitingOnTasks: string[] = [];

  for (const [at, inputPath] of node.inputPaths.entries()) {
    const inputPathStr = pathToString(inputPath);
    const { refType, hash } = refOf(refs, inputPath);

    if (refType === 'unassigned' || hash === null) {
      hasUnsetInputs = true;

      // Check if this is produced by another task
      const producerTask = outputToTask.get(inputPathStr);
      if (producerTask) {
        waitingOnTasks.push(producerTask);
      } else {
        // External input that is unset
        return { type: 'waiting', reason: `Input '${inputPathStr}' is not set` };
      }
    } else {
      const index = node.task!.inputs[at]!.index;
      const source = node.task!.inputs[at]!.source;
      // A state that holds no such index or source: the task waits until a deploy has built it
      const read = await taskInputRead(
        storage,
        repo,
        inputPathStr,
        hash,
        index.type === 'some' ? index.value : null,
        source.type === 'some' ? source.value : null,
      );
      if ('waiting' in read) return { type: 'waiting', reason: read.waiting };
      currentInputHashes.push(read.object);
    }
  }

  // If any inputs are unset and produced by tasks, we're waiting
  if (hasUnsetInputs && waitingOnTasks.length > 0) {
    return { type: 'waiting', reason: `Waiting for task(s): ${waitingOnTasks.join(', ')}` };
  }

  // If any inputs are unset (external), we're waiting
  if (hasUnsetInputs) {
    return { type: 'waiting', reason: 'Some inputs are not set' };
  }

  return inputsHash(currentInputHashes);
}

/**
 * The status of a task from the latest attempt over its current inputs, and
 * the peak memory of the execution it comes from: the one its output came
 * from, or its failure; or, for a task that reads ready because its latest
 * attempt was cancelled or interrupted, why that attempt stopped. Its output
 * is read from the refs read.
 */
function statusOfLatest(
  refs: ReadonlyMap<string, DatasetRef>,
  node: TaskNode,
  execStatus: ExecutionStatus | null,
): { status: TaskStatus; peakBytes?: number; stopped?: StopReason } {
  if (execStatus === null) {
    // No execution attempted - task is ready to run
    return { status: { type: 'ready' } };
  }

  // Check the execution status type
  switch (execStatus.type) {
    case 'running': {
      // checkInProgress asked the runner, which says it can no longer finish
      return {
        status: {
          type: 'stale-running',
          pid: Number(execStatus.value.pid),
          startedAt: execStatus.value.startedAt,
        },
      };
    }

    case 'failed': {
      // Task ran but returned non-zero exit code
      return {
        status: {
          type: 'failed',
          exitCode: Number(execStatus.value.exitCode),
          completedAt: execStatus.value.completedAt,
        },
        ...(execStatus.value.peakBytes.type === 'some' && { peakBytes: Number(execStatus.value.peakBytes.value) }),
      };
    }

    case 'error': {
      // Internal error during execution
      return {
        status: {
          type: 'error',
          message: execStatus.value.message,
          completedAt: execStatus.value.completedAt,
        },
      };
    }

    case 'cancelled':
    case 'interrupted':
      // e3 stopped the execution, or it can no longer finish, before the task
      // finished: it neither succeeded nor failed, and can run again. Its
      // record says why.
      return { status: { type: 'ready' }, stopped: execStatus.value.reason };

    case 'success': {
      // Execution succeeded - check if workspace output matches
      const cachedOutputHash = execStatus.value.outputHash;
      const { refType, hash: wsOutputHash } = refOf(refs, node.outputPath);

      if (refType !== 'value' || wsOutputHash !== cachedOutputHash) {
        // Workspace output doesn't match - task needs to run
        // (This might happen if workspace was modified externally)
        return { status: { type: 'ready' } };
      }

      // Everything matches - task is up-to-date
      return {
        status: { type: 'up-to-date', cached: true },
        ...(execStatus.value.peakBytes.type === 'some' && { peakBytes: Number(execStatus.value.peakBytes.value) }),
      };
    }

    default:
      // Unknown status type - treat as ready
      return { status: { type: 'ready' } };
  }
}

/**
 * Check if an execution is currently in progress for a task, among its
 * attempts recorded running, which the store listed
 * (`RefStore.executionListRunningMany`).
 *
 * Looks for a 'running' execution status the runner says can still finish:
 * whose judgement is `true`, where `false` and a host's reason both say it
 * cannot. Only the task's attempts recorded running are read, from the
 * store's index of them, whatever the task has run before.
 */
async function checkInProgress(
  storage: StorageBackend,
  runner: TaskRunner,
  taskHash: string,
  running: ReadonlyArray<{ inputsHash: string; status: ExecutionStatus }>,
): Promise<TaskStatus | null> {
  for (const { inputsHash: inHash, status } of running) {
    // A split task's units are recorded under its hash too; while they run,
    // the task's own execution is recorded running, from when it started.
    if (status.type === 'running' && !status.value.unit) {
      if (Object.is(await runner.executionAlive(storage, taskHash, inHash, status.value), true)) {
        return {
          type: 'in-progress',
          pid: Number(status.value.pid),
          startedAt: status.value.startedAt,
        };
      }
      // It can no longer finish: reported stale-running if it is the
      // execution of the current inputs
    }
  }

  return null;
}

// =============================================================================
// The status's change token
// =============================================================================

/** Prints a lock's state, for the token a status changes with. */
const printLockState = printFor(LockStateType);

/**
 * A token that changes whenever {@link workspaceStatus}'s answer for the
 * workspace can have changed: the workspace's revision
 * (`RefStore.workspaceRevision`), which every write of its record, its
 * dataset refs and the repository's execution records moves, and the state
 * of its lock, which the status answers beside them.
 *
 * @remarks
 * A poll holds the token its last answer came with, and asks whether anything
 * changed since: the same token means the same answer, for a read of the
 * token and of the lock where the status reads the workspace. A server
 * answers such a poll `304 Not Modified` on the status routes. The token is
 * read before the status is computed, so a write that lands meanwhile moves
 * it past the answer. What changes with no write — an execution recorded
 * running whose runner can no longer finish, which the status reads
 * `stale-running` — is answered once a write lands, or a poll asks without
 * its token: a poll that must see it sooner asks so now and then.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param ws - Workspace name
 * @returns The token, a SHA-256 in lowercase hex
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 */
export async function workspaceStatusRevision(storage: StorageBackend, repo: string, ws: string): Promise<string> {
  checkName('workspace', ws);
  const revision = await storage.refs.workspaceRevision(repo, ws);
  if (revision === null) throw new WorkspaceNotFoundError(ws);
  const lockState = await storage.locks.getState(repo, ws);
  return computeHash(new TextEncoder().encode(`${revision}\n${lockState === null ? '' : printLockState(lockState)}`));
}

/** Where a record is; null for a dataset that is no record, or holds nothing. */
function recordHeard(refs: ReadonlyMap<string, DatasetRef>, path: TreePath): Heard | null {
  const refPath = treePathToRefPath(path);
  const ref = refs.get(refPath);
  if (!refPath.startsWith('records/') || ref?.type !== 'value') return null;
  return heardOf(pagesOf(ref.value.versions));
}
