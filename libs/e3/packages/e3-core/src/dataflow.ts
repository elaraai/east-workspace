/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Dataflow execution for e3 workspaces.
 *
 * Provides the shared graph-building utilities used by both local and cloud
 * execution paths, and the types of a dataflow's run. The high-level
 * `dataflowExecute` entry point, which runs the root entry's
 * `LocalOrchestrator` on this machine, is `execution/local-orchestrator.ts`'s.
 *
 * The reactive execution logic (input change detection, task invalidation,
 * version vector consistency) lives in `dataflow/steps.ts` and is orchestrated
 * by `dataflow/orchestrator/LocalOrchestrator.ts`.
 */

import { StringType, compareFor, decodeBeast2For, equalFor, none, some, variant } from '@elaraai/east';
import {
  WorkspaceRecordType,
  decodeRecordObject,
  pathToString,
  type DataflowGraph,
  type DataflowGraphTask,
  type DatasetRef,
  type RecordObject,
  type TaskObject,
  type TreePath,
  type VersionVector,
} from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from './concurrency.js';
import { taskInputRead } from './dataset-open.js';
import { checkVersionConsistency, inputVersionVector, keypathToRefPath, refPathToKeypath } from './dataset-refs.js';
import {
  executionGetOutput,
  inputsHash,
} from './executions.js';
import { packageObjectRead } from './packages.js';
import { recordSourceMode } from './record-load.js';
import { decodeFeedSlot, deliveryDue, feedDelivery, loadExecutionSlot, loadFeedSlot } from './record-load-slots.js';
import { keptObject } from './records.js';
import { taskObjectRead } from './tasks.js';
import type { TaskRunner } from './execution/interfaces.js';
import {
  workspaceGetDatasetHash,
  workspaceSetDatasetByHash,
} from './trees.js';
import {
  E3Error,
  WorkspaceNotFoundError,
  WorkspaceNotDeployedError,
  DataflowError,
  TaskNotFoundError,
} from './errors.js';
import type { StorageBackend, LockHandle } from './storage/interfaces.js';

// =============================================================================
// Path Parsing Helper
// =============================================================================

/**
 * Parse a keypath string (from pathToString) back to TreePath.
 *
 * The keypath format is: .field1.field2 (dot-separated field names)
 * Quoted identifiers use backticks: .field1.`complex/name`
 *
 * @param pathStr - The path string in keypath format
 * @returns TreePath array of path segments
 */
export function parsePathString(pathStr: string): TreePath {
  if (!pathStr.startsWith('.')) {
    throw new Error(`Invalid path string: expected '.' prefix, got '${pathStr}'`);
  }

  const segments: TreePath = [];
  let i = 1; // Skip the leading '.'

  while (i < pathStr.length) {
    let fieldName: string;

    if (pathStr[i] === '`') {
      // Quoted identifier: find closing backtick
      const endQuote = pathStr.indexOf('`', i + 1);
      if (endQuote === -1) {
        throw new Error(`Invalid path string: unclosed backtick at position ${i}`);
      }
      fieldName = pathStr.slice(i + 1, endQuote);
      i = endQuote + 1;
    } else {
      // Unquoted identifier: read until '.' or end
      let end = pathStr.indexOf('.', i);
      if (end === -1) end = pathStr.length;
      fieldName = pathStr.slice(i, end);
      i = end;
    }

    if (fieldName) {
      segments.push(variant('field', fieldName));
    }

    // Skip the '.' separator
    if (i < pathStr.length && pathStr[i] === '.') {
      i++;
    }
  }

  return segments;
}

// =============================================================================
// Types
// =============================================================================

/**
 * Information about a task in the dependency graph.
 */
interface TaskNode {
  /** Task name */
  name: string;
  /** Hash of the TaskObject in object store */
  hash: string;
  /** The decoded TaskObject */
  task: TaskObject;
  /** Input dataset paths */
  inputPaths: TreePath[];
  /** Output dataset path */
  outputPath: TreePath;
}

/**
 * Result of executing a single task in the dataflow.
 */
export interface TaskExecutionResult {
  /** Task name */
  name: string;
  /** Whether the task was cached */
  cached: boolean;
  /** Execution ID (UUIDv7) - present for executed or cached tasks */
  executionId?: string;
  /** Final state — `cancelled` when e3 stopped the task because the run was
   *  aborted */
  state: 'success' | 'failed' | 'error' | 'skipped' | 'cancelled';
  /** Error message if state is 'error' */
  error?: string;
  /** Exit code if state is 'failed' */
  exitCode?: number;
  /** Duration in milliseconds */
  duration: number;
}

/**
 * Result of a dataflow execution.
 */
export interface DataflowResult {
  /** Overall success - true if all tasks completed successfully */
  success: boolean;
  /** Dataflow run ID (UUIDv7) */
  runId: string;
  /** Number of tasks executed (not from cache) */
  executed: number;
  /** Number of tasks served from cache */
  cached: number;
  /** Number of tasks that failed */
  failed: number;
  /** Number of tasks skipped due to upstream failure */
  skipped: number;
  /** Number of tasks left waiting on an input they cannot read — an
   *  unassigned one, or an index its record's state does not hold — and of
   *  their dependents, which the run went on without: they run once it can be
   *  read */
  waiting: number;
  /** Number of tasks re-executed due to input changes */
  reexecuted: number;
  /** Per-task results: the tasks that ran, were served from the cache,
   *  failed or were skipped; a task left waiting is in none */
  tasks: TaskExecutionResult[];
  /** Total duration in milliseconds */
  duration: number;
}

/**
 * Options for dataflow execution.
 */
export interface DataflowOptions {
  /** The tasks the run re-executes even where the cache holds their results:
   *  `true` for every task — under a filter, the filter's task — the names of
   *  the tasks, or `false` for none (default) */
  force?: boolean | readonly string[];
  /** One task's exact name: the run runs it and its dependency closure */
  filter?: string;
  /** External workspace lock to use. */
  lock?: LockHandle;
  /** External shared tasks lock (`TASKS_LOCK`) acquired ahead of `lock`. */
  tasksLock?: LockHandle;
  /** AbortSignal for cancellation. */
  signal?: AbortSignal;
  /** Task runner for executing individual tasks. */
  runner?: TaskRunner;
  /** The tasks and units the run keeps in flight (default four); a runner
   *  that holds a budget decides which of them spawn. */
  width?: number;
  /** Callback when a task starts */
  onTaskStart?: (name: string) => void;
  /** Callback when a task completes */
  onTaskComplete?: (result: TaskExecutionResult) => void;
  /** Callback for task stdout */
  onStdout?: (taskName: string, data: string) => void;
  /** Callback for task stderr */
  onStderr?: (taskName: string, data: string) => void;
  /** Callback when an input dataset changes during execution (reactive dataflow) */
  onInputChanged?: (path: string, previousHash: string, newHash: string) => void;
  /** Callback when a task is invalidated due to input change */
  onTaskInvalidated?: (taskName: string, reason: string) => void;
  /** Callback when a task is deferred due to inconsistent input versions */
  onTaskDeferred?: (taskName: string, conflictPath: string) => void;
  /** Callback when a task is left waiting on an input it cannot read — an
   *  unassigned one, or an index its record's state does not hold — and for
   *  each of its dependents, naming the inputs each waits on */
  onTaskWaiting?: (taskName: string, inputs: string[]) => void;
}

// =============================================================================
// Workspace State Reader
// =============================================================================

/**
 * Read workspace state.
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 * @throws {WorkspaceNotDeployedError} If workspace has no package deployed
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
// Dependency Graph Building
// =============================================================================

const compareString = compareFor(StringType);
const sameHash = equalFor(StringType);

/**
 * Build the dependency graph for a workspace: from its package, its task
 * objects, and its composite records' fed external sources, reading no
 * dataset ref.
 */
async function buildDependencyGraph(
  storage: StorageBackend,
  repo: string,
  ws: string
): Promise<{
  taskNodes: Map<string, TaskNode>;
  loadNodes: DataflowGraphTask[];
  outputToTask: Map<string, string>;
  taskDependents: Map<string, Set<string>>;
}> {
  const state = await readWorkspaceState(storage, repo, ws);

  // The package decoded once, and each task/record object read once, from memory
  // after; a few at a time.
  const pkgObject = await packageObjectRead(storage, repo, state.packageHash);
  const packaged = [...pkgObject.tasks];
  const tasks: TaskObject[] = new Array<TaskObject>(packaged.length);
  await eachAtMost(packaged.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
    tasks[i] = await taskObjectRead(storage, repo, packaged[i]![1]);
  });

  const packagedRecords = [...pkgObject.records].sort(([a], [b]) => compareString(a, b));
  const records: RecordObject[] = new Array<RecordObject>(packagedRecords.length);
  await eachAtMost(packagedRecords.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
    records[i] = await keptObject(storage, repo, packagedRecords[i]![1], decodeRecordObject);
  });

  const taskNodes = new Map<string, TaskNode>();
  // Regular tasks ONLY — synthetic fed-load nodes are NEVER added to outputToTask,
  // so composite records stay root inputs and no task depends on a load node.
  const outputToTask = new Map<string, string>();

  packaged.forEach(([taskName, taskHash], i) => {
    const task = tasks[i]!;

    const outputPathStr = pathToString(task.output.path);
    outputToTask.set(outputPathStr, taskName);

    taskNodes.set(taskName, {
      name: taskName,
      hash: taskHash,
      task,
      inputPaths: task.inputs.map((input) => input.path),
      outputPath: task.output.path,
    });
  });

  // Synthesize fed external source load nodes (`<record>.<source>`).
  const loadNodes: DataflowGraphTask[] = [];
  packagedRecords.forEach(([recordName, recHash], i) => {
    const recObj = records[i]!;
    if (recObj.sources.size === 0) return;
    const recordOutputPath = refPathToKeypath(recObj.path);
    const sourceEntries = [...recObj.sources].sort(([a], [b]) => compareString(a, b));
    for (const [sourceName, sourceObj] of sourceEntries) {
      if (sourceObj.kind.type !== 'load') continue;
      const feed = sourceObj.kind.value.feed;
      if (feed.type !== 'some') continue;
      const feedPathStr = pathToString(feed.value);
      const producerTask = outputToTask.get(feedPathStr);
      loadNodes.push({
        name: `${recordName}.${sourceName}`,
        hash: recHash,
        inputs: [feedPathStr],
        output: recordOutputPath,
        dependsOn: producerTask !== undefined ? [producerTask] : [],
        load: some({ record: recordName, source: sourceName }),
      });
    }
  });

  const taskDependents = new Map<string, Set<string>>();
  for (const taskName of taskNodes.keys()) {
    taskDependents.set(taskName, new Set());
  }
  for (const loadNode of loadNodes) {
    taskDependents.set(loadNode.name, new Set());
  }

  for (const [taskName, node] of taskNodes) {
    for (const inputPath of node.inputPaths) {
      const producerTask = outputToTask.get(pathToString(inputPath));
      if (producerTask) taskDependents.get(producerTask)!.add(taskName);
    }
  }
  for (const loadNode of loadNodes) {
    for (const dep of loadNode.dependsOn) {
      taskDependents.get(dep)?.add(loadNode.name);
    }
  }

  return { taskNodes, loadNodes, outputToTask, taskDependents };
}

// =============================================================================
// Graph Queries (shared between local and cloud execution)
// =============================================================================

/**
 * Get the dependency graph for a workspace (for visualization/debugging).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @returns Graph information
 *
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 * @throws {WorkspaceNotDeployedError} If workspace has no package deployed
 * @throws {DataflowError} If graph building fails for other reasons
 */
export async function dataflowGetGraph(
  storage: StorageBackend,
  repo: string,
  ws: string
): Promise<DataflowGraph> {
  let taskNodes: Map<string, TaskNode>;
  let loadNodes: DataflowGraphTask[];
  let outputToTask: Map<string, string>;

  try {
    const graph = await buildDependencyGraph(storage, repo, ws);
    taskNodes = graph.taskNodes;
    loadNodes = graph.loadNodes;
    outputToTask = graph.outputToTask;
  } catch (err) {
    if (err instanceof E3Error) throw err;
    throw new DataflowError(`Failed to build dependency graph: ${err instanceof Error ? err.message : err}`);
  }

  const tasks: DataflowGraphTask[] = [];

  for (const [taskName, node] of taskNodes) {
    const dependsOnSet = new Set<string>();
    const uniqueInputs: string[] = [];
    const seenInputs = new Set<string>();

    for (const inputPath of node.inputPaths) {
      const inputPathStr = pathToString(inputPath);
      if (!seenInputs.has(inputPathStr)) {
        seenInputs.add(inputPathStr);
        uniqueInputs.push(inputPathStr);
      }
      const producerTask = outputToTask.get(inputPathStr);
      if (producerTask) {
        dependsOnSet.add(producerTask);
      }
    }

    tasks.push({
      name: taskName,
      hash: node.hash,
      inputs: uniqueInputs,
      output: pathToString(node.outputPath),
      dependsOn: [...dependsOnSet],
      load: none,
    });
  }

  for (const loadNode of loadNodes) {
    tasks.push(loadNode);
  }

  return { tasks };
}

// =============================================================================
// Graph Traversal Helpers (for distributed execution)
// =============================================================================

export type { DataflowGraph, DataflowGraphTask };

/**
 * Find all tasks affected by input changes (transitive dependents).
 * An affected task is one whose output could change due to the input change.
 *
 * @param graph - The dependency graph
 * @param changes - Array of changed input paths
 * @returns Array of affected task names
 */
export function findAffectedTasks(
  graph: DataflowGraph,
  changes: Array<{ path: string }>,
): string[] {
  const changedPaths = new Set(changes.map(c => c.path));
  const affected = new Set<string>();
  const queue: string[] = [];

  // Build forward dep map: task name → tasks that depend on its output
  const taskToDependents = new Map<string, string[]>();
  for (const task of graph.tasks) {
    for (const dep of task.dependsOn) {
      if (!taskToDependents.has(dep)) taskToDependents.set(dep, []);
      taskToDependents.get(dep)!.push(task.name);
    }
  }

  // Seed: tasks that directly read a changed input
  for (const task of graph.tasks) {
    if (task.inputs.some(inp => changedPaths.has(inp))) {
      queue.push(task.name);
    }
  }

  // BFS through dependency graph
  while (queue.length > 0) {
    const name = queue.shift()!;
    if (affected.has(name)) continue;
    affected.add(name);
    for (const dep of taskToDependents.get(name) ?? []) {
      queue.push(dep);
    }
  }

  return Array.from(affected);
}

/**
 * Get tasks that are ready to execute given the set of completed tasks.
 *
 * A task is ready when all tasks it depends on have completed.
 *
 * @param graph - The dependency graph from dataflowGetGraph
 * @param completedTasks - Set of task names that have completed
 * @returns Array of task names that are ready to execute
 */
export function dataflowGetReadyTasks(
  graph: DataflowGraph,
  completedTasks: Set<string>
): string[] {
  const ready: string[] = [];

  for (const task of graph.tasks) {
    if (completedTasks.has(task.name)) {
      continue;
    }

    const allDepsCompleted = task.dependsOn.every(dep => completedTasks.has(dep));
    if (allDepsCompleted) {
      ready.push(task.name);
    }
  }

  return ready;
}

/**
 * Get the dependency closure of a task: the task itself plus every task it
 * transitively depends on (its upstream producers).
 *
 * A `--filter <task>` run is scoped to this closure so the target's upstream
 * can run — resolving from cache — and make the target ready. Without it the
 * filtered target would wait forever on dependencies the filter excluded from
 * scheduling.
 *
 * @param graph - The dependency graph from dataflowGetGraph
 * @param target - Name of the task whose closure to compute
 * @returns Set of task names: the target plus all transitive dependencies
 */
export function dataflowGetDependencyClosure(
  graph: DataflowGraph,
  target: string
): Set<string> {
  const byName = new Map(graph.tasks.map(task => [task.name, task]));
  const closure = new Set<string>();

  const addWithDeps = (seed: string): void => {
    const queue = [seed];
    while (queue.length > 0) {
      const name = queue.shift()!;
      if (closure.has(name)) continue;
      closure.add(name);
      for (const dep of byName.get(name)?.dependsOn ?? []) {
        queue.push(dep);
      }
    }
  };

  addWithDeps(target);

  // Include fed load nodes targeting any composite record read by a task in
  // `closure` whenever that load node's upstream feed (or any ancestor path of
  // its feed) is also in `closure` (so `--filter reconcile` pulls in
  // `orders.erp` instead of deadlocking on a diamond, while unrelated sibling
  // sources stay isolated).
  const loadTasks = graph.tasks.filter((t) => t.load.type === 'some');
  if (loadTasks.length > 0) {
    const loadsByOutput = new Map<string, DataflowGraphTask[]>();
    for (const lt of loadTasks) {
      const list = loadsByOutput.get(lt.output) ?? [];
      list.push(lt);
      loadsByOutput.set(lt.output, list);
    }
    const ancestorPathsOf = (seed: string): Set<string> => {
      const paths = new Set<string>();
      const visited = new Set<string>();
      const queue = [seed];
      while (queue.length > 0) {
        const name = queue.shift()!;
        if (visited.has(name)) continue;
        visited.add(name);
        const t = byName.get(name);
        if (!t) continue;
        for (const inp of t.inputs) {
          paths.add(inp);
          // Traverse chained composite records (`rec1.s1 -> rec1 -> rec2.s2`)
          // while skipping self-reference on the same output record.
          if (t.load.type === 'none' || inp !== t.output) {
            for (const upstreamLoad of loadsByOutput.get(inp) ?? []) {
              if (!visited.has(upstreamLoad.name)) queue.push(upstreamLoad.name);
            }
          }
        }
        if (t.load.type === 'none') paths.add(t.output);
        for (const dep of t.dependsOn) queue.push(dep);
      }
      return paths;
    };

    let changed = true;
    while (changed) {
      changed = false;
      const closureInputs = new Set<string>();
      const closurePaths = new Set<string>();
      for (const name of closure) {
        const t = byName.get(name);
        if (!t) continue;
        for (const inp of t.inputs) {
          closureInputs.add(inp);
          closurePaths.add(inp);
        }
        if (t.load.type === 'none') closurePaths.add(t.output);
      }
      for (const loadTask of loadTasks) {
        if (closure.has(loadTask.name)) continue;
        if (!closureInputs.has(loadTask.output)) continue;
        const loadPaths = ancestorPathsOf(loadTask.name);
        let sharesFeed = false;
        for (const p of loadPaths) {
          if (closurePaths.has(p)) {
            sharesFeed = true;
            break;
          }
        }
        if (sharesFeed) {
          addWithDeps(loadTask.name);
          changed = true;
        }
      }
    }
  }

  return closure;
}

/**
 * Check if a task execution is cached for the given inputs.
 *
 * @param storage - Storage backend
 * @param repo - Repository path
 * @param taskHash - Hash of the TaskObject
 * @param inputHashes - Array of input dataset hashes (in order)
 * @returns The output and the id of the execution the cache serves, or null
 *   if execution is needed
 */
export async function dataflowCheckCache(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inputHashes: string[]
): Promise<{ outputHash: string; executionId: string } | null> {
  const inHash = inputsHash(inputHashes);
  return executionGetOutput(storage, repo, taskHash, inHash);
}

/**
 * Find tasks that should be skipped when a task fails.
 *
 * Returns all tasks that transitively depend on the failed task,
 * excluding already completed or already skipped tasks.
 *
 * @param graph - The dependency graph from dataflowGetGraph
 * @param failedTask - Name of the task that failed
 * @param completedTasks - Set of task names already completed
 * @param skippedTasks - Set of task names already skipped
 * @returns Array of task names that should be skipped
 */
export function dataflowGetDependentsToSkip(
  graph: DataflowGraph,
  failedTask: string,
  completedTasks: Set<string>,
  skippedTasks: Set<string>
): string[] {
  const dependents = new Map<string, string[]>();
  for (const task of graph.tasks) {
    dependents.set(task.name, []);
  }
  for (const task of graph.tasks) {
    for (const dep of task.dependsOn) {
      dependents.get(dep)?.push(task.name);
    }
  }

  const toSkip: string[] = [];
  const visited = new Set<string>();
  const queue = [failedTask];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const deps = dependents.get(current) ?? [];

    for (const dep of deps) {
      if (visited.has(dep)) continue;
      visited.add(dep);

      if (completedTasks.has(dep)) continue;

      if (skippedTasks.has(dep)) {
        queue.push(dep);
        continue;
      }

      toSkip.push(dep);
      queue.push(dep);
    }
  }

  return toSkip;
}

/**
 * Resolve input hashes for a task from current workspace state: the object
 * each input reads, which the task's execution is keyed by and its runner is
 * handed.
 *
 * @remarks
 * A dataset's object is the one its ref holds. An input that is an index of a
 * record ({@link TaskObject}'s `inputs`) reads the index's manifest, found in
 * the state the record's ref holds (`taskInputRead`): so a task that reads an
 * index is decided again whenever its record changes, and runs again when the
 * index it reads did, the execution cache serving it otherwise.
 *
 * Each dataset's ref is read once, however many of the task's inputs read it:
 * the inputs of one record — the record, and any of its indexes — are of one
 * state of it, so a body never meets an index entry for a row it reads
 * otherwise.
 *
 * A fed load of a composite record reads its feed, and is given what the feed
 * delivers (`feedDelivery`): a record's rows, where its ref holds its state.
 *
 * An input the task cannot read now is `null`, whichever way: a dataset with
 * no value, or an index its record's state does not hold. The run leaves such
 * a task waiting and goes on without it, the gc's history keeps no execution
 * over its inputs, and its status says why it waits.
 *
 * @param storage - Storage backend
 * @param repo - Repository path
 * @param ws - Workspace name
 * @param task - Task info from the graph
 * @param overlay - Values to read inputs by, in place of their refs: keypath
 *   to the dataset's object hash. What follows the value — an index read
 *   from a record's state — is read as it is for a ref's.
 * @returns Each input's object, in order; `null` for one the task cannot read
 *   now
 */
export async function dataflowResolveInputHashes(
  storage: StorageBackend,
  repo: string,
  ws: string,
  task: DataflowGraph['tasks'][0],
  overlay?: ReadonlyMap<string, string>,
): Promise<Array<string | null>> {
  return resolveInputs(storage, repo, task, async (inputPathStr) => {
    const given = overlay?.get(inputPathStr);
    if (given !== undefined) return given;
    const ref = await workspaceGetDatasetHash(storage, repo, ws, parsePathString(inputPathStr));
    return ref.refType === 'value' ? ref.hash : null;
  });
}

/**
 * The objects a task's inputs read ({@link dataflowResolveInputHashes}), each
 * dataset's value found by `valueOf`: asked once per dataset, however many of
 * the task's inputs read it.
 */
async function resolveInputs(
  storage: StorageBackend,
  repo: string,
  task: DataflowGraph['tasks'][0],
  valueOf: (inputPathStr: string) => Promise<string | null>,
): Promise<Array<string | null>> {
  if (task.load.type === 'some') {
    // Synthetic fed load node: `task.hash` is the RecordObject hash (not a TaskObject),
    // and `task.inputs` holds the feed dataset path directly.
    const hashes: Array<string | null> = [];
    for (const inputPathStr of task.inputs) {
      const held = await valueOf(inputPathStr);
      hashes.push(held === null ? null : await feedDelivery(storage, repo, inputPathStr, held));
    }
    return hashes;
  }

  const hashes: Array<string | null> = [];
  // Iterate `TaskObject.inputs` directly (not `task.inputs`, which deduplicates
  // dataset paths when a composite entry index expands into per-source params)
  // so every runner parameter receives its exact source/index manifest hash.
  const { inputs } = await taskObjectRead(storage, repo, task.hash);
  const held = new Map<string, string | null>();

  for (const declared of inputs) {
    const inputPathStr = pathToString(declared.path);
    let hash = held.get(inputPathStr);
    if (hash === undefined) {
      hash = await valueOf(inputPathStr);
      held.set(inputPathStr, hash);
    }
    if (hash === null) {
      hashes.push(null);
      continue;
    }
    const index = declared.index.type === 'some' ? declared.index.value : null;
    const source = declared.source.type === 'some' ? declared.source.value : null;
    // An index or source its record's state does not hold: the task waits, as its status says
    const read = await taskInputRead(storage, repo, inputPathStr, hash, index, source);
    hashes.push('object' in read ? read.object : null);
  }

  return hashes;
}

// =============================================================================
// Prediction
// =============================================================================

/**
 * What a run will take from its execution cache, worked out before it starts
 * ({@link dataflowPredict}).
 */
export interface DataflowPrediction {
  /** Tasks the cache answers, with the output and the execution it answers
   *  them with, in the graph's order */
  readonly answered: ReadonlyMap<string, { readonly outputHash: string; readonly executionId: string }>;
  /** Tasks the run will have to execute, in the graph's order */
  readonly unanswered: readonly string[];
  /** Tasks the run will leave waiting on an unassigned input, and their
   *  dependents, in the graph's order */
  readonly waiting: readonly string[];
}

/**
 * Predicts, before a run starts, which of its tasks the execution cache
 * answers, and with which output, and which it has to execute.
 *
 * @remarks
 * Visits the run's tasks (the whole graph, or a filter's dependency closure)
 * in dependency order, reading each task's inputs as the run will find them:
 * the output of each task above it that the cache answers, and the refs
 * otherwise. A task is decided as the run decides it:
 *
 * - **waiting** when an input is unassigned, or a task it depends on waits;
 * - **unanswered** when the run forces it, a task it depends on is
 *   unanswered, or the cache holds no success over its inputs. A fed load is
 *   decided by the rule its run is (`deliveryDue`): a forced `source.load` is
 *   answered when its source holds the delivery;
 * - **answered** when the cache holds one, and the run will take it: either
 *   the task's output ref holds that success's output already, which the
 *   loop serves from its own cache check, or the latest attempt over those
 *   inputs is that success, which the runner's own probe serves
 *   (`probeExecutionCache`). A success followed by an attempt that did not
 *   succeed, with the output ref holding something else, is executed again.
 *
 * One difference with the run is allowed, and only in one direction: a task
 * below an unanswered one is predicted unanswered, though if the task above
 * recomputes the output it had, the run answers it from the cache. A task
 * predicted answered is never executed by a run started with the same
 * options over the same workspace.
 *
 * Reads refs and records; writes nothing. It reads each kind in as few calls
 * of the store as it can, as a workspace's status does: the workspace's
 * record and its package's task objects (each once per process), the refs of
 * the run's tasks' outputs and of the inputs no task of the run makes, in one
 * call (`DatasetRefStore.readMany`), and the latest attempt of every task of
 * a dependency level that reaches the cache, in one call
 * (`RefStore.executionGetLatestMany`). A task whose latest attempt is a
 * success is answered by it, with nothing more read. One whose latest attempt
 * is not, and whose output ref holds a value, has its attempts read in one
 * call (`RefStore.executionListAttempts`) for its latest success, which
 * answers it when the ref holds that success's output: the store has no read
 * of an identity's latest success, so that call answers every attempt the
 * history keeps. A task that reads an index of a record reads the index's
 * manifest. Nothing else is read for a task waiting or below an unanswered
 * one.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param options - The run's force and filter, as a start is given them
 * @returns The prediction
 * @throws {TaskNotFoundError} When the filter, or a task forced, names no task
 * @throws {DataflowError} When the run forces a task its filter's run set
 *   leaves out
 */
export async function dataflowPredict(
  storage: StorageBackend,
  repo: string,
  ws: string,
  options: { readonly force?: boolean | readonly string[]; readonly filter?: string } = {},
): Promise<DataflowPrediction> {
  const { answered, unanswered, waiting } = await predictOver(storage, repo, ws, await dataflowGetGraph(storage, repo, ws), options);
  return { answered, unanswered, waiting };
}

/**
 * The refs a prediction over `tasks` reads, in one call: each task's output,
 * and each input no task among them makes.
 */
async function predictionRefs(
  storage: StorageBackend,
  repo: string,
  ws: string,
  tasks: DataflowGraph['tasks'],
): Promise<ReadonlyMap<string, DatasetRef>> {
  // Exclude fed load nodes from `made` (Site #4) so composite records stay root inputs.
  const made = new Set(tasks.filter((task) => task.load.type === 'none').map((task) => task.output));
  const paths = new Set<string>();
  for (const task of tasks) {
    paths.add(keypathToRefPath(task.output));
    for (const input of task.inputs) if (!made.has(input)) paths.add(keypathToRefPath(input));
  }
  return paths.size === 0 ? new Map() : storage.datasets.readMany(repo, ws, [...paths]);
}

/** The prediction of {@link dataflowPredict}, over the workspace's graph as
 *  the caller read it, and the refs {@link predictionRefs} reads unless the
 *  caller read them; with the levels it decided, in dependency order. Given
 *  `stop`, it asks it before each level, and decides no more levels once it
 *  answers true: the levels decided are closed under their dependencies, and
 *  the tasks left are `undecided`. */
async function predictOver(
  storage: StorageBackend,
  repo: string,
  ws: string,
  graph: DataflowGraph,
  options: { readonly force?: boolean | readonly string[]; readonly filter?: string },
  read?: ReadonlyMap<string, DatasetRef>,
  stop?: () => boolean,
): Promise<DataflowPrediction & { readonly levels: readonly (readonly string[])[]; readonly undecided: readonly string[] }> {
  const filter = options.filter ?? null;
  if (filter !== null && !graph.tasks.some((task) => task.name === filter)) throw new TaskNotFoundError(filter);
  const runSet = filter === null ? null : dataflowGetDependencyClosure(graph, filter);
  const named = Array.isArray(options.force) ? options.force : null;
  for (const name of named ?? []) {
    if (!graph.tasks.some((task) => task.name === name)) throw new TaskNotFoundError(name);
    if (runSet !== null && !runSet.has(name)) {
      throw new DataflowError(`the run forces '${name}', which the filter '${filter}' leaves out: a filtered run runs '${filter}' and the tasks it depends on, and no other`);
    }
  }
  // As a run forces: every task, or the filter's target alone under a
  // filter; or the tasks named
  const forced = (name: string): boolean => named !== null ? named.includes(name)
    : options.force === true && (filter === null || name === filter);

  const tasks = graph.tasks.filter((task) => runSet === null || runSet.has(task.name));
  const refs = read ?? await predictionRefs(storage, repo, ws, tasks);
  /** The object a dataset's ref holds, or null when it holds none. */
  const held = (keypath: string): string | null => {
    const ref = refs.get(keypathToRefPath(keypath));
    return ref?.type === 'value' ? ref.value.hash : null;
  };
  const byName = new Map(tasks.map((task) => [task.name, task]));
  const outputOf = new Map(tasks.map((task) => [task.name, task.output]));
  const loadsForRecord = new Map<string, string[]>();
  for (const task of tasks) {
    if (task.load.type !== 'some') continue;
    const list = loadsForRecord.get(task.output) ?? [];
    list.push(task.name);
    loadsForRecord.set(task.output, list);
  }
  // Transitive `dependsOn` ancestors per task, used to avoid false cycles when
  // ordering regular readers after fed load nodes targeting the same record.
  const ancestorsOf = new Map<string, Set<string>>();
  const getAncestors = (name: string): Set<string> => {
    let set = ancestorsOf.get(name);
    if (set !== undefined) return set;
    set = new Set<string>();
    const stack = [...(byName.get(name)?.dependsOn ?? [])];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (set.has(cur) || !byName.has(cur)) continue;
      set.add(cur);
      for (const dep of byName.get(cur)!.dependsOn) stack.push(dep);
    }
    ancestorsOf.set(name, set);
    return set;
  };
  const softLoadsBefore = (task: DataflowGraphTask): string[] => {
    const before: string[] = [];
    for (const inp of task.inputs) {
      if (task.load.type === 'some' && inp === task.output) continue;
      const loaders = loadsForRecord.get(inp);
      if (loaders === undefined) continue;
      for (const loader of loaders) {
        if (loader !== task.name && !getAncestors(loader).has(task.name)) before.push(loader);
      }
    }
    return before;
  };

  const decided = new Map<string, 'answered' | 'unanswered' | 'waiting'>();
  const answered = new Map<string, { outputHash: string; executionId: string }>();
  // Each decided regular task's output as the run will find it: an answered
  // task's output, and for an unanswered one a stand-in, as the run makes it.
  // Fed load nodes NEVER write into `overlay` so composite records stay root refs.
  const overlay = new Map<string, string>();
  const MADE_IN_THE_RUN = '0'.repeat(64);

  type Decision =
    | { decision: 'answered' | 'unanswered' | 'waiting'; loadAnswered?: { outputHash: string; executionId: string } }
    | { inHash: string };
  /** A task's decision as far as its inputs take it, or the inputs hash the
   *  cache is asked about. */
  const beforeTheCache = async (name: string): Promise<Decision> => {
    const task = byName.get(name)!;
    const above = task.dependsOn.filter((dep) => byName.has(dep)).map((dep) => decided.get(dep)!);
    if (above.includes('waiting')) return { decision: 'waiting' };

    if (task.load.type === 'some') {
      const { source } = task.load.value;
      const [delivery = null] = await resolveInputs(storage, repo, task, (input) => Promise.resolve(overlay.get(input) ?? held(input)));
      if (delivery === null) return { decision: 'waiting' };
      const recRef = refs.get(keypathToRefPath(task.output));
      if (!recRef || recRef.type !== 'value') return { decision: 'waiting' };
      if (above.includes('unanswered') || softLoadsBefore(task).some((loader) => decided.get(loader) === 'unanswered')) {
        return { decision: 'unanswered' };
      }
      const { hash: outputHash, versions } = recRef.value;
      if (await deliveryDue(versions, source, delivery, forced(name), () => recordSourceMode(storage, repo, task.hash, source))) {
        return { decision: 'unanswered' };
      }
      return { decision: 'answered', loadAnswered: { outputHash, executionId: versions.get(loadExecutionSlot(source)) ?? '' } };
    }

    // An input no task of the run makes, unassigned: the task waits
    const inputs = await resolveInputs(storage, repo, task, (input) => Promise.resolve(overlay.get(input) ?? held(input)));
    if (inputs.some((hash) => hash === null)) return { decision: 'waiting' };
    // A regular task reading a composite record whose fed load is unanswered
    // must be predicted unanswered (its input record may advance when the load runs).
    if (softLoadsBefore(task).some((loader) => decided.get(loader) === 'unanswered')) {
      return { decision: 'unanswered' };
    }
    if (above.includes('unanswered') || forced(name)) return { decision: 'unanswered' };
    return { inHash: inputsHash(inputs as string[]) };
  };

  // Dependency order: a level at a time, each task once every task of the run
  // it depends on (and any fed load targeting a composite record it reads) is decided.
  let left = tasks.map((task) => task.name);
  const levels: string[][] = [];
  while (left.length > 0) {
    if (stop?.() === true) break;
    const ready = left.filter((name) => {
      const task = byName.get(name)!;
      if (!task.dependsOn.every((dep) => !byName.has(dep) || decided.has(dep))) return false;
      return softLoadsBefore(task).every((loader) => decided.has(loader));
    });
    if (ready.length === 0) throw new DataflowError(`the graph has a cycle among ${left.map((name) => `'${name}'`).join(', ')}`);
    const decisions = new Map<string, Decision>();
    await eachAtMost(ready, OBJECT_CONCURRENCY, async (name) => { decisions.set(name, await beforeTheCache(name)); });

    // The latest attempt of each task that reaches the cache, in one call
    const asked = ready.filter((name) => 'inHash' in decisions.get(name)!);
    const latest = asked.length === 0 ? [] : await storage.refs.executionGetLatestMany(repo,
      asked.map((name) => ({ taskHash: byName.get(name)!.hash, inputsHash: (decisions.get(name) as { inHash: string }).inHash })));
    const served = new Map<string, { outputHash: string; executionId: string } | null>();
    await eachAtMost(asked.map((name, at) => ({ name, at })), OBJECT_CONCURRENCY, async ({ name, at }) => {
      // The runner's probe serves the latest attempt when it is a success,
      // and the loop's own check serves it too when the output ref holds it
      const last = latest[at] ?? null;
      if (last?.type === 'success') {
        served.set(name, { outputHash: last.value.outputHash, executionId: last.value.executionId });
        return;
      }
      // Otherwise only the loop's own check serves it: the output ref holds
      // the latest success's output
      const output = held(byName.get(name)!.output);
      if (output === null) {
        served.set(name, null);
        return;
      }
      const attempts = await storage.refs.executionListAttempts(repo, byName.get(name)!.hash, (decisions.get(name) as { inHash: string }).inHash);
      const success = attempts.map(({ status }) => status).reverse().find((status) => status?.type === 'success');
      served.set(name, success?.type === 'success' && success.value.outputHash === output
        ? { outputHash: success.value.outputHash, executionId: success.value.executionId } : null);
    });

    for (const name of ready) {
      const task = byName.get(name)!;
      const before = decisions.get(name)!;
      const cached = 'inHash' in before ? served.get(name) ?? null : (before.loadAnswered ?? null);
      const decision = 'decision' in before ? before.decision : cached === null ? 'unanswered' : 'answered';
      decided.set(name, decision);
      if (cached !== null) {
        answered.set(name, cached);
        if (task.load.type === 'none') overlay.set(outputOf.get(name)!, cached.outputHash);
      } else if (decision === 'unanswered') {
        if (task.load.type === 'none') overlay.set(outputOf.get(name)!, MADE_IN_THE_RUN);
      }
    }
    levels.push(ready);
    const done = new Set(ready);
    left = left.filter((name) => !done.has(name));
  }

  const inOrder = (kind: 'answered' | 'unanswered' | 'waiting'): string[] => tasks.map((task) => task.name).filter((name) => decided.get(name) === kind);
  return {
    answered: new Map(inOrder('answered').map((name) => [name, answered.get(name)!])),
    unanswered: inOrder('unanswered'),
    waiting: inOrder('waiting'),
    levels,
    undecided: left,
  };
}

// =============================================================================
// Outputs the cache serves
// =============================================================================

/**
 * How long {@link restoreCachedOutputs} goes on, in ms: 30 s. It is asked
 * after the graph read, before each level and between batches of writes.
 *
 * @remarks
 * Each dependency level costs a call of the store, one after another, so a
 * deep graph on a store whose calls cross a network costs its depth in round
 * trips: it decides for two thirds of it, about 2,000 levels at 10 ms a call.
 * What is not decided in time is
 * left for the next run, which decides it as it would have anyway, so the
 * bound costs nothing but how early an output is set. It keeps what a deploy
 * adds well inside the time a host gives a deploy job, and is long enough for
 * every graph but the deepest to be kept whole.
 */
export const KEEP_OUTPUTS_MS = 30_000;

/**
 * How long {@link restoreCachedOutputs} goes on deciding levels, in ms: two
 * thirds of {@link KEEP_OUTPUTS_MS}, so that what it decided has the last
 * third to be written in, a batch of sixteen writes being a round trip as a
 * level's read is.
 */
const KEEP_DECIDING_MS = (KEEP_OUTPUTS_MS * 2) / 3;

/** What {@link restoreCachedOutputs} kept. */
export interface OutputsKept {
  /** The tasks whose outputs it set, in dependency order: a level at a time,
   *  each level in the graph's order. */
  readonly tasks: readonly string[];
  /** How many tasks it left for the next run to decide, which it would have
   *  decided had it gone on: those of the levels after its time ran out
   *  ({@link KEEP_OUTPUTS_MS}), those it would have kept had a write not
   *  failed, and every task of the graph when a read failed (none when it
   *  read no graph: the graph itself did not read, or its host had stopped it
   *  before it began). */
  readonly left: number;
  /** Why it stopped short — its time ran out, its host stopped it, or what
   *  failed — or `null` when it decided every task and wrote every output it
   *  kept. */
  readonly stopped: string | null;
}

/**
 * Sets the output of each task the execution cache serves, as a run started
 * now would set it, executing nothing: what a deploy keeps of the outputs its
 * wipe took.
 *
 * @remarks
 * The tasks are those {@link dataflowPredict} answers: each task whose code
 * and inputs, as the workspace holds them now, match its latest successful
 * execution, which a run would take from the cache. A task whose code or
 * inputs changed is left unset for the next run, and so is every task below
 * it.
 *
 * It decides the levels of the graph first, then writes every output it keeps
 * in the levels' order, a batch of OBJECT_CONCURRENCY at a time, each batch
 * once the one before it has landed. Each is written with its inputs' merged
 * version vector, as a run's cache hit writes it (`stepApplyTreeUpdate`, which
 * writes through `workspaceSetDatasetByHash`, as this does): a root input's
 * vector names the input itself, at the hash a run's snapshot takes for it
 * (its version vector's own entry — a record's commit — or its hash), and a
 * task output's is the merge of its own task's inputs'. Every vector comes
 * from the one read of the refs, so what each output is written with, and the
 * order the outputs are written in, do not depend on the timing; how many
 * levels are decided, and how many batches written, before the bound stops
 * it do.
 *
 * Its time is bounded: it stops once {@link KEEP_OUTPUTS_MS} has passed, or
 * once `signal` has aborted — a host whose job has a time limit aborts it as
 * that time nears its end. It decides levels for two thirds of that time,
 * leaving the last third for the writes, and asks after reading the graph,
 * before each level and between batches of writes, so past the bound it adds
 * at most the step in flight — the graph read, which in a fresh process reads
 * every task object sixteen at a time and is not cut short, or one level's
 * read — and one batch of writes: the first, of the outputs it decided first,
 * which it writes whatever the bound. What it has written when it stops is a prefix of the levels'
 * order, so each output written sits on outputs written before it, each one a
 * run would take; the rest is left for the next run. A write that fails stops
 * the batches after it, and each output of its batch written over one left
 * unwritten goes back to the ref the deploy wrote, so the same holds. Unless
 * that write back fails too: then that output, and every output of the batch
 * below it, stays set over the one left unwritten until the next run, which
 * executes the unwritten task, or takes it from its cache, and derives each
 * output below it again, as a run does. A read that
 * fails leaves every output unset. Whatever stops it, it answers what it
 * kept, how many tasks it left, and why it stopped, and never throws: what it
 * keeps only sets early what the next run sets anyway.
 *
 * It reads and writes through the storage backend alone, and the workspace's
 * refs must not move while it does: the caller holds the workspace
 * exclusively, as a deploy does. What it costs, in calls of the store:
 *
 * - once: the workspace's record, the package and its task objects (each
 *   once per process), and every ref it reads — each task's output and each
 *   input no task makes — in one call (`DatasetRefStore.readMany`), from
 *   which each root input's version vector is taken too;
 * - per dependency level: one read of the latest attempt of every task in
 *   it that reaches the cache (`RefStore.executionGetLatestMany`), the
 *   levels one after another;
 * - per task kept: its share of its level's read, and one ref write, the
 *   writes sixteen at a time, in the levels' order;
 * - per task not kept: its share of its level's read when it reaches the
 *   cache, and nothing when it waits or sits below one not kept. A task whose
 *   latest attempt is not a success, and whose output ref holds a value —
 *   none after a deploy's wipe, unless the package carries its outputs, as one
 *   a workspace's export made does — has its attempts read in one call
 *   (`RefStore.executionListAttempts`), every attempt the history keeps, the
 *   store having no read of an identity's latest success alone;
 * - a task that reads an index of a record: the index's manifest.
 *
 * Those are the reads a run started at once would make to take the same
 * outputs from its cache, which it then makes no more.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param signal - Aborted when its caller's time is nearly up: it decides no
 *   more levels once it has
 * @param now - The clock its time is measured by, in ms
 * @returns What it kept
 * @internal
 */
export async function restoreCachedOutputs(
  storage: StorageBackend,
  repo: string,
  ws: string,
  signal?: AbortSignal,
  now: () => number = () => Date.now(),
): Promise<OutputsKept> {
  const started = now();
  const messageOf = (err: unknown): string => err instanceof Error ? err.message : String(err);
  /** Whether its time has passed, or its host has stopped it. */
  const halted = (): boolean => signal?.aborted === true || now() - started >= KEEP_OUTPUTS_MS;
  /** Whether its time for deciding has passed, or its host has stopped it. */
  const doneDeciding = (): boolean => signal?.aborted === true || now() - started >= KEEP_DECIDING_MS;
  /** Why it stopped short, once {@link halted}. */
  const haltedBy = (): string => signal?.aborted === true ? 'its host stopped it' : `its ${KEEP_OUTPUTS_MS / 1000} s ran out`;
  // A host that has stopped it already is spared even the graph's read
  if (signal?.aborted === true) return { tasks: [], left: 0, stopped: haltedBy() };
  let graph: DataflowGraph;
  try {
    graph = await dataflowGetGraph(storage, repo, ws);
  } catch (err) {
    return { tasks: [], left: 0, stopped: messageOf(err) };
  }
  const regularTaskCount = graph.tasks.filter((task) => task.load.type === 'none').length;
  // The graph read is not cut short — in a fresh process it reads every task
  // object — so the bound is asked once it is in
  if (doneDeciding()) return { tasks: [], left: regularTaskCount, stopped: haltedBy() };
  let refs: ReadonlyMap<string, DatasetRef>;
  let prediction: Awaited<ReturnType<typeof predictOver>>;
  try {
    refs = await predictionRefs(storage, repo, ws, graph.tasks);
    prediction = await predictOver(storage, repo, ws, graph, {}, refs, doneDeciding);
  } catch (err) {
    return { tasks: [], left: regularTaskCount, stopped: messageOf(err) };
  }
  const { answered, levels, undecided } = prediction;
  const stopped = undecided.length === 0 ? null : haltedBy();

  const byName = new Map(graph.tasks.map((task) => [task.name, task]));
  // Exclude fed load nodes from `made` (Site #5) so composite records stay root inputs.
  const made = new Set(graph.tasks.filter((task) => task.load.type === 'none').map((task) => task.output));
  const fedLoadsByRecord = new Map<string, string[]>();
  for (const task of graph.tasks) {
    if (task.load.type !== 'some') continue;
    const list = fedLoadsByRecord.get(task.output) ?? [];
    list.push(task.load.value.source);
    fedLoadsByRecord.set(task.output, list);
  }
  /** Each dataset's version vector as a run takes it: a root input's names
   *  the input at the hash the run's snapshot takes for it
   *  (`snapshotInputVersions`), and a task output's is the one worked out for
   *  it here. An answered task's inputs are all assigned, and each task above
   *  it answered, so each has one. */
  const versions = new Map<string, VersionVector>();
  const vectorOf = (keypath: string): VersionVector => {
    if (made.has(keypath)) return versions.get(keypath)!;
    const ref = refs.get(keypathToRefPath(keypath))!;
    if (ref.type !== 'value') throw new Error(`the input ${keypath} of a task the cache answers holds no value`);
    return inputVersionVector(keypath, ref.value.versions.get(keypath) ?? ref.value.hash);
  };

  // Every task an answered task depends on is answered, as the prediction
  // decides, and in a level before it, so the vectors are worked out in the
  // levels' order
  const writes: Array<{ name: string; output: string; hash: string; merged: VersionVector }> = [];
  let skipped = 0;
  try {
    for (const level of levels) {
      for (const name of level) {
        const cached = answered.get(name);
        if (cached === undefined) continue;
        const task = byName.get(name)!;
        // Never overwrite a composite record ref with a cached task output.
        if (task.load.type === 'some') continue;
        // Skip if an upstream produced input was not restored (e.g. VV conflict)
        if (task.inputs.some((input) => made.has(input) && !versions.has(input))) {
          skipped++;
          continue;
        }
        const checked = checkVersionConsistency(task.inputs.map(vectorOf));
        if (!checked.consistent) {
          skipped++;
          continue;
        }
        // Also verify shared-root consistency transitively against any committed
        // `$load.<src>.feed` slots on composite records in `checked.merged`
        // (including chained composite records `rec1 -> rec2`).
        let feedConflict = false;
        const visitedRecords = new Set<string>();
        const recordQueue = [...checked.merged.keys()].filter((p) => fedLoadsByRecord.has(p));
        while (recordQueue.length > 0 && !feedConflict) {
          const recordKeypath = recordQueue.shift()!;
          if (visitedRecords.has(recordKeypath)) continue;
          visitedRecords.add(recordKeypath);
          const sources = fedLoadsByRecord.get(recordKeypath);
          if (sources === undefined) continue;
          const recRef = refs.get(keypathToRefPath(recordKeypath));
          if (!recRef || recRef.type !== 'value') continue;
          for (const src of sources) {
            const feedVV = decodeFeedSlot(recRef.value.versions.get(loadFeedSlot(src)));
            for (const [root, feedHash] of feedVV) {
              const other = checked.merged.get(root);
              if (other !== undefined && !sameHash(other, feedHash)) {
                feedConflict = true;
                break;
              }
              if (fedLoadsByRecord.has(root) && !visitedRecords.has(root)) {
                const upstreamRef = refs.get(keypathToRefPath(root));
                const liveCommit = upstreamRef?.type === 'value'
                  ? (upstreamRef.value.versions.get(root) ?? upstreamRef.value.hash)
                  : undefined;
                if (liveCommit !== undefined && !sameHash(liveCommit, feedHash)) {
                  // Upstream composite moved past the commit recorded in this
                  // record's feed slot: check if any transitive root overlaps `checked.merged`.
                  const upSeen = new Set<string>();
                  const upQueue = [root];
                  while (upQueue.length > 0 && !feedConflict) {
                    const upRec = upQueue.shift()!;
                    if (upSeen.has(upRec)) continue;
                    upSeen.add(upRec);
                    const upRef = refs.get(keypathToRefPath(upRec));
                    if (!upRef || upRef.type !== 'value') continue;
                    for (const upSrc of fedLoadsByRecord.get(upRec) ?? []) {
                      const upFeed = decodeFeedSlot(upRef.value.versions.get(loadFeedSlot(upSrc)));
                      for (const upRoot of upFeed.keys()) {
                        if (checked.merged.has(upRoot)) {
                          feedConflict = true;
                          break;
                        }
                        if (fedLoadsByRecord.has(upRoot) && !upSeen.has(upRoot)) upQueue.push(upRoot);
                      }
                      if (feedConflict) break;
                    }
                  }
                  if (feedConflict) break;
                } else {
                  recordQueue.push(root);
                }
              }
            }
            if (feedConflict) break;
          }
        }
        if (feedConflict) {
          skipped++;
          continue;
        }
        const merged = checked.merged;
        versions.set(task.output, merged);
        writes.push({ name, output: task.output, hash: cached.outputHash, merged });
      }
    }
  } catch (err) {
    return { tasks: [], left: regularTaskCount, stopped: messageOf(err) };
  }

  // The writes go in the levels' order, a batch of OBJECT_CONCURRENCY at a
  // time, each batch once the one before it has landed, and the bound is
  // asked between batches: what is written when the keep stops is a prefix of
  // that order, so every output written sits on outputs written before it.
  // The first batch goes whatever the bound, so a keep whose time ran out as
  // it decided writes the outputs it decided first
  const written = new Set<string>();
  const undecidedRegular = undecided.filter((name) => byName.get(name)?.load.type === 'none').length;
  const outcome = (why: string | null): OutputsKept => ({
    tasks: writes.filter(({ name }) => written.has(name)).map(({ name }) => name),
    left: undecidedRegular + skipped + writes.length - written.size,
    stopped: why,
  });
  for (let at = 0; at < writes.length; at += OBJECT_CONCURRENCY) {
    if (at > 0 && halted()) return outcome(haltedBy());
    const batch = writes.slice(at, at + OBJECT_CONCURRENCY);
    const landed = await Promise.allSettled(batch.map(({ output, hash, merged }) =>
      workspaceSetDatasetByHash(storage, repo, ws, parsePathString(output), hash, merged)));
    landed.forEach((result, i) => { if (result.status === 'fulfilled') written.add(batch[i]!.name); });
    const failed = landed.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failed === undefined) continue;
    // A write of the batch failed: each output of the batch written over one
    // left unwritten goes back to the ref the deploy wrote, in the levels'
    // order, so what stays written sits on outputs written before it. One
    // whose own write back fails stays as written, and so does each output of
    // the batch below it: the next run derives them again.
    const unwritten = new Set(writes.filter(({ name }) => !written.has(name)).map(({ name }) => name));
    for (const { name, output } of batch) {
      if (!written.has(name) || !byName.get(name)!.dependsOn.some((dep) => unwritten.has(dep))) continue;
      const path = keypathToRefPath(output);
      try {
        await storage.datasets.write(repo, ws, path, refs.get(path) ?? variant('unassigned', null));
        written.delete(name);
        unwritten.add(name);
      } catch {
        // It stays as written: the next run derives it again
      }
    }
    return outcome(messageOf(failed.reason));
  }
  return outcome(stopped);
}
