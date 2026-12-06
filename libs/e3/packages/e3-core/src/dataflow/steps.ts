/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Step functions for resumable dataflow execution.
 *
 * Each step function represents a single unit of work that can be:
 * - Called locally in a loop (LocalOrchestrator)
 * - Invoked as a Lambda handler (Step Functions orchestration)
 *
 * Step functions are designed to be:
 * - Small and focused (one step = one Lambda invocation)
 * - Deterministic where possible (pure functions marked as such)
 * - Idempotent for retries
 *
 * Reactive step functions (stepDetectInputChanges, stepInvalidateTasks,
 * stepCheckVersionConsistency, stepTaskResultStale) enable the reactive
 * fixpoint loop where input changes during execution trigger re-execution of
 * affected tasks.
 */

import { variant, some, none, equalFor, StringType } from '@elaraai/east';
import { E3_RELEASE, dataflowForce, pathToString, type StageUnit, type VersionVector, type Structure } from '@elaraai/e3-types';
import type { StorageBackend } from '../storage/interfaces.js';
import type { UnitRequeue } from '../execution/interfaces.js';
import { DataflowError, TaskNotFoundError } from '../errors.js';
import {
  dataflowGetGraph,
  dataflowGetReadyTasks,
  dataflowGetDependentsToSkip,
  dataflowGetDependencyClosure,
  dataflowResolveInputHashes,
  dataflowCheckCache,
  findAffectedTasks,
  parsePathString,
} from '../dataflow.js';
import { inputsHash } from '../executions.js';
import { taskObjectRead } from '../tasks.js';
import {
  workspaceGetDatasetHash,
  workspaceSetDatasetByHash,
} from '../trees.js';
import {
  checkVersionConsistency,
  mergeVersionVectors,
  inputVersionVector,
  keypathToRefPath,
  readInputRefSnapshot,
  snapshotInputVersions,
  detectInputChanges,
} from '../dataset-refs.js';
import type { DataflowGraph } from '../dataflow.js';
import type {
  AlignBarrierEntry,
  DataflowExecutionState,
  PinnedOutput,
  TaskState,
  InitializeResult,
  PrepareTaskResult,
  PrepareTaskWaiting,
  PrepareTaskAtomicResult,
  ForwardCacheResult,
  TaskCompletedResult,
  TaskFailedResult,
  TasksWaitingResult,
  FinalizeResult,
  TreeUpdateResult,
  ExecutionEvent,
  Mutable,
} from './types.js';

/** Consecutive alignment stalls (diamond VV deferrals or mid-wave invalidations)
 *  before the coordinated monotonic alignment barrier engages. */
export const ALIGN_BARRIER_THRESHOLD = 2n;

// =============================================================================
// Initialization
// =============================================================================

/**
 * Options for initializing a dataflow execution.
 */
export interface StepInitializeOptions {
  /** The tasks the run re-executes even where the cache holds their results:
   *  `true` for every task — under a filter, the filter's task — the names of
   *  the tasks, or `false` for none (default) */
  force?: boolean | readonly string[];
  /** One task's exact name: the run runs it and its dependency closure */
  filter?: string;
}

/**
 * Initialize a new dataflow execution.
 *
 * Builds the dependency graph, snapshots root input versions, initializes
 * version vectors, and creates the initial execution state.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param workspace - Workspace name
 * @param executionId - The run's id, a UUIDv7
 * @param options - Execution options
 * @returns Initial state and ready tasks
 *
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 * @throws {WorkspaceNotDeployedError} If workspace has no package deployed
 * @throws {TaskNotFoundError} If the filter, or a task the run forces, names
 *   a task that doesn't exist
 * @throws {DataflowError} If the run forces a task its filter's run set
 *   leaves out
 */
export async function stepInitialize(
  storage: StorageBackend,
  repo: string,
  workspace: string,
  executionId: string,
  options: StepInitializeOptions = {}
): Promise<InitializeResult> {
  const force = dataflowForce(options.force);
  const filter = options.filter ?? null;

  // Build the dependency graph, and refuse a start that names a task it does
  // not have, before anything runs.
  const graph = await dataflowGetGraph(storage, repo, workspace);
  checkDataflowStart(graph, options);

  // Compute task output paths (datasets produced by tasks)
  const taskOutputPathsSet = new Set<string>();
  for (const task of graph.tasks) {
    taskOutputPathsSet.add(task.output);
  }
  const taskOutputPaths = Array.from(taskOutputPathsSet);

  // Read package structure for input snapshot
  const structure = await getWorkspaceStructure(storage, repo, workspace);

  // Snapshot root input hashes
  const inputSnapshotMap = await snapshotInputVersions(
    storage, repo, workspace, structure, taskOutputPathsSet
  );

  // Initialize version vectors for root inputs
  const versionVectors = new Map<string, Map<string, string>>();
  for (const [keypath, hash] of inputSnapshotMap) {
    versionVectors.set(keypath, inputVersionVector(keypath, hash));
  }

  // Initialize task states
  const tasks = new Map<string, TaskState>();
  for (const task of graph.tasks) {
    tasks.set(task.name, {
      name: task.name,
      status: 'pending',
      cached: none,
      outputHash: none,
      error: none,
      exitCode: none,
      startedAt: none,
      completedAt: none,
      duration: none,
      plan: none,
      execution: none,
    } as TaskState);
  }

  // Create initial state
  const state = {
    release: E3_RELEASE,
    id: executionId,
    repo,
    workspace,
    startedAt: new Date(),
    force,
    filter: filter !== null ? some(filter) : none,
    graph: some(graph),
    graphHash: none,
    tasks,
    executed: 0n,
    cached: 0n,
    failed: 0n,
    skipped: 0n,
    status: 'running' as const,
    completedAt: none,
    error: none,
    versionVectors,
    inputSnapshot: inputSnapshotMap,
    taskOutputPaths,
    reexecuted: 0n,
    events: [] as ExecutionEvent[],
    eventSeq: 0n,
    alignBarrier: new Map(),
    pinnedOutputs: new Map(),
    alignStalls: 0n,
  } as DataflowExecutionState;

  // Find initially ready tasks
  const readyTasks = stepGetReady(state);

  // Update task states to 'ready' (cast to mutable)
  for (const taskName of readyTasks) {
    const taskState = tasks.get(taskName) as Mutable<TaskState>;
    if (taskState) {
      taskState.status = 'ready';
    }
  }

  return { state, readyTasks };
}

/**
 * Refuses a run's start that names a task its graph does not run: a filter
 * naming no task, a task the run forces that the graph lacks, or one its
 * filter's run set leaves out, which would never run. The checks
 * {@link stepInitialize} makes before anything runs, for a host that starts a
 * run in one process and initializes it in another, and refuses a start in the
 * first.
 *
 * @param graph - The workspace's dataflow graph (`dataflowGetGraph`)
 * @param options - The run's force and filter
 * @throws {TaskNotFoundError} When the filter, or a task the run forces, names
 *   a task the graph lacks
 * @throws {DataflowError} When the run forces a task its filter's run set
 *   leaves out
 */
export function checkDataflowStart(graph: DataflowGraph, options: StepInitializeOptions): void {
  const force = dataflowForce(options.force);
  const filter = options.filter ?? null;
  if (filter !== null && !graph.tasks.some(t => t.name === filter)) {
    throw new TaskNotFoundError(filter);
  }

  // Each task the run forces is named as a filter is. One its filter's run
  // set leaves out would never run, so the start is refused before anything
  // does, rather than run without it.
  if (force.type === 'tasks') {
    const unknown = force.value.find(name => !graph.tasks.some(t => t.name === name));
    if (unknown !== undefined) throw new TaskNotFoundError(unknown);
    if (filter !== null) {
      const runSet = dataflowGetDependencyClosure(graph, filter);
      const outside = force.value.filter(name => !runSet.has(name));
      if (outside.length > 0) {
        throw new DataflowError(
          `the run forces ${outside.map(name => `'${name}'`).join(', ')}, which the filter '${filter}' leaves out: ` +
          `a filtered run runs '${filter}' and the tasks it depends on, and no other`
        );
      }
    }
  }
}

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Get the graph from state, throwing if not available.
 *
 * For cloud execution, the graph may be stored separately and loaded
 * via graphHash. This helper ensures the graph is present before use.
 */
function getGraph(state: DataflowExecutionState): DataflowGraph {
  if (state.graph.type !== 'some') {
    throw new Error(
      'Execution state has no graph. For cloud execution, load the graph using graphHash before calling step functions.'
    );
  }
  return state.graph.value;
}

/**
 * Read workspace structure from storage.
 *
 * @internal
 */
async function getWorkspaceStructure(
  storage: StorageBackend,
  repo: string,
  workspace: string
): Promise<Structure> {
  const { decodeBeast2For } = await import('@elaraai/east');
  const { decodePackageObject, WorkspaceRecordType } = await import('@elaraai/e3-types');

  const wsData = await storage.refs.workspaceRead(repo, workspace);
  const record = wsData === null ? null : decodeBeast2For(WorkspaceRecordType)(wsData);
  if (record === null || record.type === 'none') {
    throw new Error(`Workspace '${workspace}' not found or not deployed`);
  }

  const pkgData = await storage.objects.read(repo, record.value.packageHash);
  const pkgObject = decodePackageObject(pkgData);

  return pkgObject.data.structure;
}

// =============================================================================
// Pure Step Functions
// =============================================================================

/**
 * Resolve the set of tasks a run is permitted to schedule.
 *
 * With no `--filter`, every task may run (returns null — "no restriction"). A
 * `--filter <task>` scopes the run to that task's dependency closure — the
 * target plus its transitive producers — so the target's (usually cached)
 * upstream can run and make it ready. Restricting to the bare target instead
 * would strand it `pending` on dependencies that never get scheduled.
 *
 * @param state - Current execution state
 * @returns Set of task names permitted to run, or null if unrestricted
 */
export function stepGetRunSet(state: DataflowExecutionState): Set<string> | null {
  const filterValue = state.filter.type === 'some' ? state.filter.value : null;
  if (filterValue === null) return null;
  return dataflowGetDependencyClosure(getGraph(state), filterValue);
}

/**
 * Decide whether a task's cache should be bypassed (force re-execution).
 *
 * A run forces none of its tasks, all of them, or the ones it names
 * (`DataflowForceType`). All of them, under `--filter <task>`, is the named
 * target only — the target's dependencies run from cache — so "re-run just
 * this task" does not re-execute the whole upstream tree. Named tasks are
 * forced wherever they sit in the graph, each time the run launches them, and
 * their dependents are not: they re-run when a forced task's output changes.
 * Keeping this scope in one place keeps the cache-bypass decision in
 * {@link stepPrepareTask} and the runner's force flag in agreement.
 *
 * @param state - Current execution state
 * @param taskName - Name of the task being prepared or executed
 * @returns True if the task must re-execute regardless of a cached result
 */
export function stepTaskForced(state: DataflowExecutionState, taskName: string): boolean {
  switch (state.force.type) {
    case 'none':
      return false;
    case 'all': {
      const filterValue = state.filter.type === 'some' ? state.filter.value : null;
      return filterValue === null || taskName === filterValue;
    }
    case 'tasks':
      return state.force.value.includes(taskName);
  }
}

/**
 * Get tasks that are ready to execute.
 *
 * A task is ready when:
 * 1. All tasks it depends on have completed (not just started)
 * 2. It passes the filter (if any)
 * 3. It is not already completed, in-progress, failed, skipped, or deferred
 *
 * This is a pure function - it only reads state.
 *
 * @param state - Current execution state
 * @returns Array of task names that are ready to execute
 */
export function stepGetReady(state: DataflowExecutionState): string[] {
  const completedTasks = new Set<string>();
  for (const [name, taskState] of state.tasks) {
    if (taskState.status === 'completed') {
      completedTasks.add(name);
    }
  }

  // Get ready tasks from graph
  const graphReady = dataflowGetReadyTasks(getGraph(state), completedTasks);

  // Restrict to the filter's dependency closure (null = no filter)
  const runSet = stepGetRunSet(state);

  return graphReady.filter(taskName => {
    const taskState = state.tasks.get(taskName);
    if (!taskState) return false;

    // Skip tasks that are already being processed or deferred
    if (
      taskState.status !== 'pending' &&
      taskState.status !== 'ready'
    ) {
      return false;
    }

    // Apply task filter (target + its transitive dependencies)
    if (runSet !== null && !runSet.has(taskName)) {
      return false;
    }

    return true;
  });
}

/**
 * Check if the execution is complete.
 *
 * An execution is complete when all tasks are in a terminal state
 * (completed, failed, skipped, or waiting on an unassigned input) or have
 * permanently unresolvable dependencies. Returns false if any non-terminal
 * tasks remain.
 *
 * This is a pure function - it only reads state.
 *
 * @param state - Current execution state
 * @returns True if execution is complete
 */
export function stepIsComplete(state: DataflowExecutionState): boolean {
  const runSet = stepGetRunSet(state);

  for (const taskState of state.tasks.values()) {
    if (
      taskState.status === 'pending' ||
      taskState.status === 'ready' ||
      taskState.status === 'in_progress' ||
      taskState.status === 'deferred'
    ) {
      if (taskState.status === 'in_progress') {
        return false;
      }

      if (taskState.status === 'deferred') {
        return false;
      }

      // pending or ready — check if it can ever become ready
      const task = getGraph(state).tasks.find(t => t.name === taskState.name);
      if (task) {
        const hasUnmetDeps = task.dependsOn.some(dep => {
          const depState = state.tasks.get(dep);
          return depState && (depState.status === 'failed' || depState.status === 'skipped' || depState.status === 'waiting');
        });
        if (!hasUnmetDeps) {
          if (runSet !== null && !runSet.has(taskState.name)) {
            continue; // Outside the filter's run set, doesn't affect completion
          }
          return false;
        }
      }
    }
  }

  return true;
}

// =============================================================================
// Reactive Step Functions
// =============================================================================

/**
 * Detect input changes since the last snapshot.
 *
 * Reads current root input dataset hashes from storage and compares
 * against the snapshot stored in state. For each change, updates the
 * input snapshot and version vectors, and emits input_changed events.
 *
 * @param storage - Storage backend
 * @param state - Execution state to mutate (inputSnapshot, versionVectors)
 * @returns Changes detected and events emitted
 */
export async function stepDetectInputChanges(
  storage: StorageBackend,
  state: DataflowExecutionState,
  cachedStructure?: Structure | null
): Promise<{
  changes: Array<{ path: string; previousHash: string | null; newHash: string }>;
  events: ExecutionEvent[];
}> {
  const structure = cachedStructure ?? await getWorkspaceStructure(storage, state.repo, state.workspace);
  const taskOutputPathsSet = new Set(state.taskOutputPaths);

  const allChanges = await detectInputChanges(
    storage, state.repo, state.workspace,
    state.inputSnapshot, structure, taskOutputPathsSet
  );
  // Barred roots stay pinned at their barrier snapshot until the barrier clears.
  const changes = state.alignBarrier.size === 0
    ? allChanges
    : allChanges.filter((c) => !state.alignBarrier.has(c.path));

  const events: ExecutionEvent[] = [];
  const mutableState = state as Mutable<DataflowExecutionState>;

  for (const change of changes) {
    // Update input snapshot
    state.inputSnapshot.set(change.path, change.newHash);

    // Update version vector for this input
    state.versionVectors.set(change.path, inputVersionVector(change.path, change.newHash));

    // Emit event
    mutableState.eventSeq = state.eventSeq + 1n;
    const event: ExecutionEvent = variant('input_changed', {
      seq: mutableState.eventSeq,
      timestamp: new Date(),
      path: change.path,
      previousHash: change.previousHash ?? '',
      newHash: change.newHash,
    });
    (mutableState.events as ExecutionEvent[]).push(event);
    events.push(event);
  }

  return { changes, events };
}

/**
 * Invalidate tasks affected by input changes.
 *
 * For each affected task that is not currently in_progress:
 * - completed: reset to pending, decrement executed/cached counter, emit task_invalidated
 * - deferred: reset to pending
 * - waiting: reset to pending — the input it waited on may be the one that
 *   changed, and the loop decides it again — unless a task it depends on still
 *   waits, which decides it again as that task completes (stepTaskCompleted)
 * - pending/ready: leave as-is (will pick up new inputs naturally)
 * - skipped: leave as-is (upstream failure still applies)
 * - failed: leave as-is (task already failed; orchestrator is winding down)
 *
 * @param state - Execution state to mutate
 * @param changes - Input changes from stepDetectInputChanges
 * @returns Invalidated task names and events
 */
export function stepInvalidateTasks(
  state: DataflowExecutionState,
  changes: Array<{ path: string }>
): {
  invalidated: string[];
  events: ExecutionEvent[];
} {
  const graph = getGraph(state);
  const affectedTaskNames = findAffectedTasks(graph, changes);

  const invalidated: string[] = [];
  const events: ExecutionEvent[] = [];
  const mutableState = state as Mutable<DataflowExecutionState>;

  for (const taskName of affectedTaskNames) {
    const taskState = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
    if (!taskState) continue;

    // Skip tasks that are currently running — they'll be checked when they finish
    if (taskState.status === 'in_progress') continue;
    // Leave failed — orchestrator is winding down
    if (taskState.status === 'failed') continue;
    // Skip tasks not affected (already in skipped terminal state from failure)
    if (taskState.status === 'skipped') continue;

    if (taskState.status === 'completed') {
      // Reset completed task for re-execution
      const wasCached = taskState.cached.type === 'some' && taskState.cached.value;

      taskState.status = 'pending';
      taskState.cached = none;
      taskState.outputHash = none;
      taskState.completedAt = none;
      taskState.duration = none;
      taskState.plan = none;
      taskState.execution = none;

      // Decrement counters
      if (wasCached) {
        mutableState.cached = state.cached - 1n;
      } else {
        mutableState.executed = state.executed - 1n;
      }

      invalidated.push(taskName);

      // Emit event
      mutableState.eventSeq = state.eventSeq + 1n;
      const event: ExecutionEvent = variant('task_invalidated', {
        seq: mutableState.eventSeq,
        timestamp: new Date(),
        task: taskName,
        reason: `input changed: ${changes.map(c => c.path).join(', ')}`,
      });
      (mutableState.events as ExecutionEvent[]).push(event);
      events.push(event);
    } else if (taskState.status === 'deferred') {
      // Un-defer — it will be re-evaluated for readiness
      // Don't add to invalidated — task was never executed
      taskState.status = 'pending';
      taskState.plan = none;
    } else if (taskState.status === 'waiting' && !waitsOnDependency(state, graph, taskName)) {
      // Stop waiting — the input it waited on may be the one that changed,
      // and the loop decides it again — unless a task it reads still waits,
      // which decides it again as that task completes
      taskState.status = 'pending';
      taskState.plan = none;
    } else if (taskState.status === 'pending' || taskState.status === 'ready') {
      // Clear any stale split plan from before the input moved so takenWhole
      // and SplitTask.open do not treat the old plan as current.
      taskState.plan = none;
    }
  }

  return { invalidated, events };
}

/**
 * Check version vector consistency for a task's inputs.
 *
 * All input version vectors must agree on shared keys (same root input path
 * must have the same hash in every vector that contains it).
 *
 * @param state - Execution state
 * @param taskName - Task to check
 * @returns Consistency result with merged VV or conflict path
 */
export function stepCheckVersionConsistency(
  state: DataflowExecutionState,
  taskName: string
): { consistent: true; mergedVV: VersionVector } | { consistent: false; conflictPath: string } {
  const graph = getGraph(state);
  const task = graph.tasks.find(t => t.name === taskName);
  if (!task) {
    throw new Error(`Task '${taskName}' not found in graph`);
  }

  const inputVVs: VersionVector[] = [];
  for (const inputPath of task.inputs) {
    const vv = state.versionVectors.get(inputPath) ?? new Map();
    inputVVs.push(vv);
  }

  const result = checkVersionConsistency(inputVVs);
  if (result.consistent) {
    return { consistent: true, mergedVV: result.merged };
  }
  return { consistent: false, conflictPath: result.conflictPath };
}

/** Whether two of a version vector's hashes are the same. */
const sameHash = equalFor(StringType);

/**
 * Whether a task's result is stale: computed from inputs the run has moved
 * past since the task was given them, so the result is discarded and the task
 * runs again once its inputs are complete.
 *
 * @remarks
 * It is stale when a root input in the version vector the task was given has
 * changed since. That holds even where the task read the output of a task the
 * change invalidated, which has yet to run again: that output's version
 * vector still names the root input as it was, so the task's own inputs say
 * nothing has moved. It is stale too when its inputs' version vectors no
 * longer agree with each other, or with the one it was given.
 *
 * This is a pure function - it only reads state.
 *
 * @param state - Execution state
 * @param taskName - The task
 * @param givenVV - The merged version vector of the inputs the task was given:
 *   those it was launched with, or those its cached result was found for
 * @returns True when the result is stale
 */
export function stepTaskResultStale(
  state: DataflowExecutionState,
  taskName: string,
  givenVV: VersionVector
): boolean {
  const cleanGiven = mergeVersionVectors([givenVV]);
  // A root input the task was given has changed since
  for (const [path, hash] of cleanGiven) {
    const current = state.inputSnapshot.get(path);
    if (current !== undefined && !sameHash(current, hash)) return true;
  }
  // Its inputs' version vectors have moved, or no longer agree
  const check = stepCheckVersionConsistency(state, taskName);
  if (!check.consistent || check.mergedVV.size !== cleanGiven.size) return true;
  for (const [path, hash] of cleanGiven) {
    const current = check.mergedVV.get(path);
    if (current === undefined || !sameHash(current, hash)) return true;
  }
  return false;
}

/**
 * Build the effective dataset hash overlay from active `alignBarrier` roots
 * and `pinnedOutputs` task outputs.
 */
function effectiveInputOverlay(
  state: DataflowExecutionState,
): Map<string, string> | undefined {
  if (state.alignBarrier.size === 0 && state.pinnedOutputs.size === 0) {
    return undefined;
  }
  const overlay = new Map<string, string>();
  for (const [rootPath, entry] of state.alignBarrier) {
    overlay.set(rootPath, entry.contentHash);
  }
  for (const [outPath, pinned] of state.pinnedOutputs) {
    overlay.set(outPath, pinned.hash);
  }
  return overlay;
}

/**
 * Collect all root inputs in the transitive ancestor cone of `seedTasks`.
 */
function ancestorRootsOf(
  graph: DataflowGraph,
  taskOutputPathsSet: ReadonlySet<string>,
  seedTasks: readonly string[],
): Set<string> {
  const byName = new Map(graph.tasks.map((t) => [t.name, t]));
  const visited = new Set<string>();
  const queue = [...seedTasks];
  const roots = new Set<string>();

  while (queue.length > 0) {
    const name = queue.shift()!;
    if (visited.has(name)) continue;
    visited.add(name);
    const task = byName.get(name);
    if (!task) continue;
    for (const inp of task.inputs) {
      if (!taskOutputPathsSet.has(inp)) {
        roots.add(inp);
      }
    }
    for (const dep of task.dependsOn) {
      if (!visited.has(dep)) queue.push(dep);
    }
  }
  return roots;
}

/**
 * Reset a single `completed` task back to `pending`, keeping `executed + cached`
 * strictly equal to the count of `completed` tasks.
 */
function resetCompletedTask(
  state: DataflowExecutionState,
  taskName: string,
  reason: string,
): ExecutionEvent | null {
  const taskState = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
  if (!taskState || taskState.status !== 'completed') return null;

  const mutableState = state as Mutable<DataflowExecutionState>;
  const wasCached = taskState.cached.type === 'some' && taskState.cached.value;

  taskState.status = 'pending';
  taskState.cached = none;
  taskState.outputHash = none;
  taskState.completedAt = none;
  taskState.duration = none;
  taskState.plan = none;
  taskState.execution = none;

  if (wasCached) {
    mutableState.cached = state.cached - 1n;
  } else {
    mutableState.executed = state.executed - 1n;
  }
  mutableState.reexecuted = state.reexecuted + 1n;

  mutableState.eventSeq = state.eventSeq + 1n;
  const event: ExecutionEvent = variant('task_invalidated', {
    seq: mutableState.eventSeq,
    timestamp: new Date(),
    task: taskName,
    reason,
  });
  (mutableState.events as ExecutionEvent[]).push(event);
  return event;
}

/**
 * Return true if `taskName` has at least one ancestor root input not yet pinned
 * in `state.alignBarrier`. Used to allow monotonic multi-root barrier extension
 * while ignoring pre-barrier stragglers draining out of an already-barred cone.
 */
export function stepHasUnbarredAncestorRoot(
  state: DataflowExecutionState,
  taskName: string,
): boolean {
  const graph = getGraph(state);
  const roots = ancestorRootsOf(graph, new Set(state.taskOutputPaths), [taskName]);
  for (const r of roots) {
    if (!state.alignBarrier.has(r)) return true;
  }
  return false;
}

/**
 * Shallow snapshot of mutable reactive tracking state captured under the
 * orchestrator mutex before Phase 2 async ref reads so concurrent completions
 * cannot tear reads across a task's inputs.
 */
export interface PrepareTaskAtomicSnapshot {
  readonly alignBarrier: ReadonlyMap<string, AlignBarrierEntry>;
  readonly pinnedOutputs: ReadonlyMap<string, PinnedOutput>;
  readonly inputSnapshot: ReadonlyMap<string, string>;
  readonly versionVectors: ReadonlyMap<string, VersionVector>;
}

/**
 * Atomically read each distinct input dataset ref of `task` once, pairing its
 * object hash with its exact version vector from the same read.
 */
async function readTaskInputsAtomic(
  storage: StorageBackend,
  state: DataflowExecutionState,
  task: DataflowGraph['tasks'][0],
  snap: PrepareTaskAtomicSnapshot,
): Promise<{
  datasetHashes: Map<string, string>;
  inputVVs: VersionVector[];
  unassigned: Set<string>;
  movedRoots: string[];
}> {
  const taskOutputPathsSet = new Set(state.taskOutputPaths);
  const datasetHashes = new Map<string, string>();
  const inputVVs: VersionVector[] = [];
  const unassigned = new Set<string>();
  const movedRoots: string[] = [];

  const readDataset = new Map<string, { hash: string; vv: VersionVector } | null>();
  for (const inputPath of task.inputs) {
    let entry = readDataset.get(inputPath);
    if (entry === undefined) {
      if (taskOutputPathsSet.has(inputPath)) {
        const pinned = snap.pinnedOutputs.get(inputPath);
        if (pinned !== undefined) {
          entry = { hash: pinned.hash, vv: pinned.versions };
        } else {
          const ref = await storage.datasets.read(state.repo, state.workspace, keypathToRefPath(inputPath));
          if (!ref || ref.type !== 'value') {
            entry = null;
          } else {
            const refVV = mergeVersionVectors([ref.value.versions]);
            const vv = refVV.size > 0 ? refVV : (snap.versionVectors.get(inputPath) ?? new Map());
            entry = { hash: ref.value.hash, vv };
          }
        }
      } else {
        const barred = snap.alignBarrier.get(inputPath);
        if (barred !== undefined) {
          entry = { hash: barred.contentHash, vv: inputVersionVector(inputPath, barred.vvHash) };
        } else {
          const live = await readInputRefSnapshot(storage, state.repo, state.workspace, inputPath);
          if (live === null) {
            entry = null;
          } else {
            // Treat both unassigned -> assigned (`known === undefined`) and
            // changed hashes as a root move so `handleInputChanges` populates
            // `inputSnapshot` and `versionVectors` before launch.
            const known = snap.inputSnapshot.get(inputPath);
            if (known === undefined || !sameHash(known, live.vvHash)) {
              movedRoots.push(inputPath);
            }
            entry = { hash: live.contentHash, vv: inputVersionVector(inputPath, live.vvHash) };
          }
        }
      }
      readDataset.set(inputPath, entry);
    }

    if (entry === null) {
      unassigned.add(inputPath);
    } else {
      datasetHashes.set(inputPath, entry.hash);
      inputVVs.push(entry.vv);
    }
  }

  return { datasetHashes, inputVVs, unassigned, movedRoots };
}

/**
 * Create or monotonically extend the coordinated alignment barrier covering all
 * root inputs in the transitive ancestor cone of `seedTasks` (and any explicit
 * `extraRoots`).
 *
 * @remarks
 * Roots already present in `state.alignBarrier` keep their existing pinned
 * `(vvHash, contentHash)` verbatim (monotonicity: overlapping or multi-root
 * diamonds share one barrier without ping-ponging). Any newly pinned root is
 * snapshotted directly from storage once; completed tasks in the barred cone
 * whose recorded VV disagrees with the pinned barrier are invalidated back to
 * `pending`, deferred tasks in the cone are reset to `pending`, and tasks
 * waiting on a newly assigned root are woken back to `pending`.
 */
export async function stepEngageAlignBarrier(
  storage: StorageBackend,
  state: DataflowExecutionState,
  seedTasks: readonly string[],
  extraRoots: readonly string[] = [],
): Promise<{
  pinnedRoots: string[];
  invalidated: string[];
  events: ExecutionEvent[];
}> {
  const graph = getGraph(state);
  const taskOutputPathsSet = new Set(state.taskOutputPaths);
  const roots = ancestorRootsOf(graph, taskOutputPathsSet, seedTasks);
  for (const r of extraRoots) {
    if (!taskOutputPathsSet.has(r)) roots.add(r);
  }

  const mutableState = state as Mutable<DataflowExecutionState>;
  const events: ExecutionEvent[] = [];
  const pinnedRoots: string[] = [];
  const changedPinnedRoots: string[] = [];
  for (const root of roots) {
    if (state.alignBarrier.has(root)) continue;
    const snap = await readInputRefSnapshot(storage, state.repo, state.workspace, root);
    if (snap === null) continue;
    const prev = state.inputSnapshot.get(root);
    state.alignBarrier.set(root, snap);
    state.inputSnapshot.set(root, snap.vvHash);
    state.versionVectors.set(root, inputVersionVector(root, snap.vvHash));
    pinnedRoots.push(root);
    if (prev === undefined || !sameHash(prev, snap.vvHash)) {
      changedPinnedRoots.push(root);
      mutableState.eventSeq = state.eventSeq + 1n;
      const evt: ExecutionEvent = variant('input_changed', {
        seq: mutableState.eventSeq,
        timestamp: new Date(),
        path: root,
        previousHash: prev ?? '',
        newHash: snap.vvHash,
      });
      (mutableState.events as ExecutionEvent[]).push(evt);
      events.push(evt);
    }
  }

  const invalidated: string[] = [];
  if (state.alignBarrier.size === 0) {
    return { pinnedRoots, invalidated, events };
  }

  // Reconcile every task in runSet that transitively depends on any barred root.
  const runSet = stepGetRunSet(state);
  const barredTasks = findAffectedTasks(
    graph,
    [...state.alignBarrier.keys()].map((path) => ({ path })),
  );
  const changedAffected = changedPinnedRoots.length === 0
    ? new Set<string>()
    : new Set(findAffectedTasks(graph, changedPinnedRoots.map((path) => ({ path }))));
  const byName = new Map(graph.tasks.map((t) => [t.name, t]));
  for (const name of barredTasks) {
    if (runSet !== null && !runSet.has(name)) continue;
    const ts = state.tasks.get(name) as Mutable<TaskState> | undefined;
    if (!ts) continue;
    if (ts.status === 'deferred') {
      ts.status = 'pending';
      ts.plan = none;
    } else if (ts.status === 'waiting' && changedAffected.has(name) && !waitsOnDependency(state, graph, name)) {
      ts.status = 'pending';
      ts.plan = none;
    } else if (ts.status === 'completed') {
      const task = byName.get(name)!;
      const outVV = state.versionVectors.get(task.output);
      const taskRoots = ancestorRootsOf(graph, taskOutputPathsSet, [name]);
      let stale = false;
      for (const r of taskRoots) {
        const entry = state.alignBarrier.get(r);
        if (entry === undefined) continue;
        const got = outVV?.get(r);
        if (got === undefined || !sameHash(got, entry.vvHash)) {
          stale = true;
          break;
        }
      }
      if (stale) {
        const evt = resetCompletedTask(state, name, 'alignment barrier engaged');
        if (evt !== null) {
          invalidated.push(name);
          events.push(evt);
        }
      }
    }
  }

  return { pinnedRoots, invalidated, events };
}

/**
 * Pure check for whether every task in `runSet` inside the active barred cone
 * has completed on the pinned barrier version (or reached terminal
 * waiting/failed/skipped, or is permanently blocked on an unmet dependency).
 */
export function stepAlignBarrierSatisfied(state: DataflowExecutionState): boolean {
  if (state.alignBarrier.size === 0) return false;
  const graph = getGraph(state);
  const taskOutputPathsSet = new Set(state.taskOutputPaths);
  const runSet = stepGetRunSet(state);
  const barredTasks = findAffectedTasks(
    graph,
    [...state.alignBarrier.keys()].map((path) => ({ path })),
  );
  const byName = new Map(graph.tasks.map((t) => [t.name, t]));

  for (const name of barredTasks) {
    if (runSet !== null && !runSet.has(name)) continue;
    const ts = state.tasks.get(name);
    if (!ts) continue;
    if (ts.status === 'pending' || ts.status === 'ready') {
      // Match stepIsComplete: a pending/ready task whose dependency is terminal
      // waiting/failed/skipped can never run and does not hold the barrier open.
      const task = byName.get(name);
      const hasUnmetDeps = task !== undefined && task.dependsOn.some((dep) => {
        const depState = state.tasks.get(dep);
        return depState !== undefined && (
          depState.status === 'failed' ||
          depState.status === 'skipped' ||
          depState.status === 'waiting'
        );
      });
      if (hasUnmetDeps) continue;
      return false;
    }
    if (ts.status !== 'completed' && ts.status !== 'waiting' && ts.status !== 'failed' && ts.status !== 'skipped') {
      return false;
    }
    if (ts.status === 'completed') {
      const task = byName.get(name)!;
      const outVV = state.versionVectors.get(task.output);
      const taskRoots = ancestorRootsOf(graph, taskOutputPathsSet, [name]);
      for (const r of taskRoots) {
        const entry = state.alignBarrier.get(r);
        if (entry === undefined) continue;
        const got = outVV?.get(r);
        if (got === undefined || !sameHash(got, entry.vvHash)) {
          return false;
        }
      }
    }
  }

  return true;
}

/**
 * Clear `alignBarrier` (and `pinnedOutputs`, resetting `alignStalls` to 0)
 * once every task in `runSet` inside the barred cone has completed on the
 * pinned barrier version (or reached terminal waiting/failed/skipped).
 *
 * Callers running against storage should prefer {@link stepFlushAndClearAlignBarrier}
 * so any outputs held in `pinnedOutputs` are safely flushed back to workspace
 * refs if live roots reverted (ABA) before the barrier clears.
 *
 * @returns `true` if the barrier was active and has now been cleared
 */
export function stepClearAlignBarrierIfSatisfied(state: DataflowExecutionState): boolean {
  if (!stepAlignBarrierSatisfied(state)) return false;
  state.alignBarrier.clear();
  state.pinnedOutputs.clear();
  (state as Mutable<DataflowExecutionState>).alignStalls = 0n;
  return true;
}

/**
 * Flush any `pinnedOutputs` whose root versions still match live workspace
 * roots (e.g. root ABA revert while the barrier was held) back to workspace
 * refs via `stepApplyTreeUpdate(..., { state, pinOnRegression: false })`, then
 * clear `alignBarrier`, `pinnedOutputs`, and reset `alignStalls` to 0.
 *
 * @returns `true` if an active barrier or pinned output set was cleared
 */
export async function stepFlushAndClearAlignBarrier(
  storage: StorageBackend,
  state: DataflowExecutionState,
  options?: { readonly force?: boolean },
): Promise<boolean> {
  if (state.alignBarrier.size === 0 && state.pinnedOutputs.size === 0) return false;
  if (!options?.force && !stepAlignBarrierSatisfied(state)) return false;

  const pinned = [...state.pinnedOutputs.entries()];
  for (const [outPath, entry] of pinned) {
    await stepApplyTreeUpdate(
      storage,
      state.repo,
      state.workspace,
      outPath,
      entry.hash,
      entry.versions,
      { state, pinOnRegression: false },
    );
  }

  state.alignBarrier.clear();
  state.pinnedOutputs.clear();
  (state as Mutable<DataflowExecutionState>).alignStalls = 0n;
  return true;
}

/**
 * Strictly forward-only diamond cache probe (§5.1.2): when a join task's inputs
 * disagree on `conflictPath`, check if a lagging direct upstream producer
 * already has a valid latest `success` execution at the target (forward) root
 * version (`executionGetLatest`, never `executionGetOutput`).
 *
 * Reads each of the producer's inputs once atomically so the returned
 * `outputVV` and cache-lookup `inputsHash` always come from the exact same ref
 * snapshot (zero VV-vs-hash TOCTOU). Never probes backwards to an older version.
 */
export async function stepTryForwardCache(
  storage: StorageBackend,
  state: DataflowExecutionState,
  taskName: string,
  conflictPath: string,
): Promise<ForwardCacheResult> {
  const graph = getGraph(state);
  const task = graph.tasks.find((t) => t.name === taskName);
  if (!task) return { kind: 'miss' };

  const targetVV = state.alignBarrier.get(conflictPath)?.vvHash ?? state.inputSnapshot.get(conflictPath);
  if (targetVV === undefined) return { kind: 'miss' };

  const outputToTask = new Map(graph.tasks.map((t) => [t.output, t]));

  for (const inputPath of task.inputs) {
    const producer = outputToTask.get(inputPath);
    if (!producer) continue;

    const currentProdVV = state.versionVectors.get(producer.output)?.get(conflictPath);
    if (currentProdVV !== undefined && sameHash(currentProdVV, targetVV)) continue;

    const prodState = state.tasks.get(producer.name);
    if (!prodState) continue;
    if (prodState.status === 'in_progress' || prodState.status === 'failed' || prodState.status === 'skipped') continue;
    if (stepTaskForced(state, producer.name)) continue;
    if (!producer.dependsOn.every((dep) => state.tasks.get(dep)?.status === 'completed')) continue;

    const prodCheck = stepCheckVersionConsistency(state, producer.name);
    if (!prodCheck.consistent) continue;
    const expectedConflictHash = prodCheck.mergedVV.get(conflictPath);
    if (expectedConflictHash === undefined || !sameHash(expectedConflictHash, targetVV)) continue;

    // Atomically read each of the producer's inputs once so hashes and VV
    // cannot tear under concurrent writers holding the shared workspace lock.
    const atomic = await readTaskInputsAtomic(storage, state, producer, state);
    if (atomic.movedRoots.length > 0 || atomic.unassigned.size > 0) continue;

    const atomicCheck = checkVersionConsistency(atomic.inputVVs);
    if (!atomicCheck.consistent) continue;
    const atomicConflict = atomicCheck.merged.get(conflictPath);
    if (atomicConflict === undefined || !sameHash(atomicConflict, targetVV)) continue;
    if (atomicCheck.merged.size !== prodCheck.mergedVV.size) continue;
    let vvMatches = true;
    for (const [k, v] of prodCheck.mergedVV) {
      const got = atomicCheck.merged.get(k);
      if (got === undefined || !sameHash(got, v)) {
        vvMatches = false;
        break;
      }
    }
    if (!vvMatches) continue;

    const resolved = await dataflowResolveInputHashes(
      storage,
      state.repo,
      state.workspace,
      producer,
      atomic.datasetHashes,
    );
    if (resolved.some((h) => h === null)) continue;

    const validHashes = resolved as string[];
    const inHash = inputsHash(validHashes);
    const latest = await storage.refs.executionGetLatest(state.repo, producer.hash, inHash);
    if (latest?.type !== 'success') continue;

    return {
      kind: 'hit',
      producer: producer.name,
      taskHash: producer.hash,
      outputPath: producer.output,
      outputHash: latest.value.outputHash,
      inputsHash: inHash,
      executionId: latest.value.executionId,
      outputVV: atomicCheck.merged,
    };
  }

  return { kind: 'miss' };
}

/**
 * Pure check for whether writing `outputVV` to a workspace ref whose current
 * version vector is `wsVV` would regress the workspace behind a live root
 * version in `liveRoots`.
 */
export function stepIsWorkspaceRegression(
  wsVV: VersionVector,
  outputVV: VersionVector,
  liveRoots: ReadonlyMap<string, string>,
): boolean {
  for (const [root, outHash] of outputVV) {
    if (!root.startsWith('.')) continue;
    const wsHash = wsVV.get(root);
    const liveHash = liveRoots.get(root);
    if (liveHash !== undefined && wsHash !== undefined && sameHash(wsHash, liveHash) && !sameHash(outHash, liveHash)) {
      return true;
    }
  }
  return false;
}

// =============================================================================
// Async Step Functions (I/O operations)
// =============================================================================

/**
 * Prepare a task for execution by resolving inputs and checking cache.
 *
 * This async operation:
 * 1. Resolves input hashes from current workspace state
 * 2. Checks if there's a valid cached execution
 *
 * A task an input of which is unassigned — one nothing has set, or a record
 * whose first state is not yet committed — cannot run: the answer names the
 * inputs, and the loop leaves the task waiting ({@link stepTasksWaiting})
 * rather than fail the run.
 *
 * @param storage - Storage backend
 * @param state - Current execution state
 * @param taskName - Name of the task to prepare
 * @returns Preparation result with input hashes and cache status, or the
 *   inputs the task waits on
 */
export async function stepPrepareTask(
  storage: StorageBackend,
  state: DataflowExecutionState,
  taskName: string,
  options?: {
    readonly overlay?: ReadonlyMap<string, string>;
    readonly pinnedOutputs?: ReadonlyMap<string, PinnedOutput>;
  },
): Promise<PrepareTaskResult | PrepareTaskWaiting> {
  const graph = getGraph(state);
  const task = graph.tasks.find(t => t.name === taskName);
  if (!task) {
    throw new Error(`Task '${taskName}' not found in graph`);
  }

  const overlay = options?.overlay ?? effectiveInputOverlay(state);

  // Resolve input hashes (respecting alignBarrier & pinnedOutputs overlays)
  const inputHashes = await dataflowResolveInputHashes(
    storage,
    state.repo,
    state.workspace,
    task,
    overlay,
  );

  // An unassigned input: the task waits for it. Resolve missing paths from
  // `TaskObject.inputs[i]` (not deduplicated `task.inputs[i]`) because a
  // composite entry index expands to S per-source runner parameters.
  const validInputHashes: string[] = [];
  const missingIndices: number[] = [];
  for (const [i, hash] of inputHashes.entries()) {
    if (hash === null) missingIndices.push(i);
    else validInputHashes.push(hash);
  }
  if (missingIndices.length > 0) {
    const taskObj = await taskObjectRead(storage, state.repo, task.hash);
    const seen = new Set<string>();
    const unassigned: string[] = [];
    for (const i of missingIndices) {
      const declared = taskObj.inputs[i];
      const pathStr = declared !== undefined ? pathToString(declared.path) : task.inputs[i];
      if (pathStr !== undefined && !seen.has(pathStr)) {
        seen.add(pathStr);
        unassigned.push(pathStr);
      }
    }
    return { kind: 'waiting', task: taskName, unassigned };
  }

  // Check cache unless the run forces this task: every task, the filter's
  // target, or the ones it names (stepTaskForced).
  let cached: PrepareTaskResult['cached'] = null;
  if (!stepTaskForced(state, taskName)) {
    cached = await dataflowCheckCache(
      storage,
      state.repo,
      task.hash,
      validInputHashes
    );

    // Also verify the workspace (or pinned) output matches the cached output
    if (cached !== null) {
      const pinned = (options?.pinnedOutputs ?? state.pinnedOutputs).get(task.output);
      if (pinned !== undefined && sameHash(pinned.hash, cached.outputHash)) {
        // Pinned output matches cached output under active barrier
      } else {
        const outputPath = parsePathString(task.output);
        const { refType, hash: wsOutputHash } = await workspaceGetDatasetHash(
          storage,
          state.repo,
          state.workspace,
          outputPath
        );
        if (refType !== 'value' || wsOutputHash === null || !sameHash(wsOutputHash, cached.outputHash)) {
          // Workspace output doesn't match cached output, need to re-execute
          cached = null;
        }
      }
    }
  }

  return {
    kind: 'prepared',
    task: taskName,
    taskHash: task.hash,
    inputHashes: validInputHashes,
    outputPath: task.output,
    cached,
  };
}

/**
 * Atomically prepare a task: reads each input dataset ref once (respecting
 * `alignBarrier` and `pinnedOutputs`) so the resolved `inputHashes` and
 * `launchVV` are guaranteed to come from the exact same ref snapshot.
 *
 * If a non-barred root input has moved ahead of `state.inputSnapshot` (or
 * transitioned from unassigned to assigned), reports `{ kind: 'root_moved', movedRoots }`
 * so the orchestrator runs `stepDetectInputChanges` + `stepInvalidateTasks`
 * before launching.
 */
export async function stepPrepareTaskAtomic(
  storage: StorageBackend,
  state: DataflowExecutionState,
  taskName: string,
  options?: { readonly snapshot?: PrepareTaskAtomicSnapshot },
): Promise<PrepareTaskAtomicResult> {
  const graph = getGraph(state);
  const task = graph.tasks.find((t) => t.name === taskName);
  if (!task) {
    throw new Error(`Task '${taskName}' not found in graph`);
  }

  const snap = options?.snapshot ?? state;
  const { datasetHashes, inputVVs, unassigned, movedRoots } = await readTaskInputsAtomic(
    storage,
    state,
    task,
    snap,
  );

  if (movedRoots.length > 0) {
    return { kind: 'root_moved', movedRoots };
  }
  if (unassigned.size > 0) {
    return { kind: 'waiting', task: taskName, unassigned: task.inputs.filter((p) => unassigned.has(p)) };
  }

  const vvCheck = checkVersionConsistency(inputVVs);
  if (!vvCheck.consistent) {
    return { kind: 'inconsistent', task: taskName, conflictPath: vvCheck.conflictPath };
  }

  const prepared = await stepPrepareTask(storage, state, taskName, {
    overlay: datasetHashes,
    pinnedOutputs: snap.pinnedOutputs,
  });
  if (prepared.kind === 'waiting') {
    return prepared;
  }
  return { ...prepared, launchVV: vvCheck.merged };
}

// =============================================================================
// State Mutation Step Functions
// =============================================================================

/**
 * The tasks a run's state holds `waiting`: those left waiting on an
 * unassigned input, and their dependents, in the state's order.
 *
 * This is a pure function - it only reads state.
 *
 * @param state - Execution state
 * @returns Their names
 */
export function waitingTasks(state: DataflowExecutionState): string[] {
  const waiting: string[] = [];
  for (const [name, taskState] of state.tasks) {
    if (taskState.status === 'waiting') waiting.push(name);
  }
  return waiting;
}

/** Whether a task depends on a task left waiting: it cannot run until that
 *  task has, however its own inputs stand, so it keeps waiting. */
function waitsOnDependency(state: DataflowExecutionState, graph: DataflowGraph, taskName: string): boolean {
  const task = graph.tasks.find((each) => each.name === taskName);
  return task !== undefined && task.dependsOn.some((dep) => state.tasks.get(dep)?.status === 'waiting');
}

/**
 * Leave a task waiting on an unassigned input, and its dependents with it.
 *
 * Mutates the execution state: the task's status is `waiting`, and so is
 * every task downstream of it that has not run — within the filter's run set,
 * when the run has one, as a failure's skips are — since none can have its
 * inputs while this one waits. The run goes on without them and ends
 * completed once the rest has run: a waiting task counts against no outcome,
 * and is no failure. It goes back to pending once the input is assigned
 * while the run is in flight ({@link stepInvalidateTasks}), as a task it
 * waited on completes ({@link stepTaskCompleted}), or as a run that yielded
 * resumes ({@link stepYield}), and the loop decides it again.
 *
 * No event records it: a run's events are a stored form, which a new event
 * would change. The state's task statuses say which tasks wait
 * ({@link waitingTasks}), and a store derives the summary's count from them.
 *
 * @param state - Execution state to mutate
 * @param taskName - The task whose input is unassigned
 * @param unassigned - The task's inputs that are unassigned, as keypaths
 * @returns Each task left waiting, the named one first, with the inputs it
 *   waits on
 */
export function stepTasksWaiting(
  state: DataflowExecutionState,
  taskName: string,
  unassigned: readonly string[],
): TasksWaitingResult {
  const taskState = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
  if (!taskState) {
    throw new Error(`Task '${taskName}' not found in state`);
  }
  const graph = getGraph(state);
  taskState.status = 'waiting';
  const waiting: TasksWaitingResult['waiting'] = [{ task: taskName, inputs: [...unassigned] }];

  // Its dependents that have not run wait with it, as a failure's are
  // skipped: those in the filter's run set, and none already settled
  const runSet = stepGetRunSet(state);
  const completed = new Set<string>();
  const settled = new Set<string>();
  for (const [name, ts] of state.tasks) {
    if (ts.status === 'completed') completed.add(name);
    else if (ts.status === 'skipped' || ts.status === 'waiting') settled.add(name);
  }
  const dependents = dataflowGetDependentsToSkip(graph, taskName, completed, settled).filter((name) => {
    const ts = state.tasks.get(name);
    if (!ts || (ts.status !== 'pending' && ts.status !== 'ready' && ts.status !== 'deferred')) return false;
    return runSet === null || runSet.has(name);
  });
  const producerOf = new Map(graph.tasks.map((task) => [task.output, task.name] as const));
  const nowWaiting = new Set([taskName, ...dependents]);
  for (const name of dependents) {
    (state.tasks.get(name) as Mutable<TaskState>).status = 'waiting';
    const task = graph.tasks.find((each) => each.name === name)!;
    waiting.push({
      task: name,
      inputs: task.inputs.filter((input) => {
        const producer = producerOf.get(input);
        return producer !== undefined && nowWaiting.has(producer);
      }),
    });
  }
  return { waiting };
}

/**
 * Mark a task as started (in-progress).
 *
 * Mutates the execution state to record that a task has begun execution.
 *
 * @param state - Execution state to mutate
 * @param taskName - Name of the task
 * @returns Event to record
 */
export function stepTaskStarted(
  state: DataflowExecutionState,
  taskName: string
): ExecutionEvent {
  const taskState = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
  if (!taskState) {
    throw new Error(`Task '${taskName}' not found in state`);
  }

  const now = new Date();
  taskState.status = 'in_progress';
  taskState.startedAt = some(now);

  const mutableState = state as Mutable<DataflowExecutionState>;
  mutableState.eventSeq = state.eventSeq + 1n;
  const event: ExecutionEvent = variant('task_started', {
    seq: mutableState.eventSeq,
    timestamp: now,
    task: taskName,
  });
  (mutableState.events as ExecutionEvent[]).push(event);
  return event;
}

/**
 * Record that a task was split into pieces: its units start as the pieces,
 * and the task's state names their `$plan`, so a resumed run takes the stage
 * up where it stopped.
 *
 * @param state - Execution state to mutate
 * @param taskName - Name of the task
 * @param plan - Hash of the pieces' `$plan` object
 * @param pieces - The number of pieces
 * @returns Event to record
 */
export function stepTaskSplit(
  state: DataflowExecutionState,
  taskName: string,
  plan: string,
  pieces: number
): ExecutionEvent {
  const taskState = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
  if (!taskState) {
    throw new Error(`Task '${taskName}' not found in state`);
  }
  taskState.plan = some(plan);

  const mutableState = state as Mutable<DataflowExecutionState>;
  mutableState.eventSeq = state.eventSeq + 1n;
  const event: ExecutionEvent = variant('task_split', {
    seq: mutableState.eventSeq,
    timestamp: new Date(),
    task: taskName,
    pieces: BigInt(pieces),
  });
  (mutableState.events as ExecutionEvent[]).push(event);
  return event;
}

/**
 * Record that a level of the merges assembling a split task's pieces started:
 * the task's state names the level's `$plan`.
 *
 * @param state - Execution state to mutate
 * @param taskName - Name of the task
 * @param plan - Hash of the level's `$plan` object
 * @param level - The level, from 1
 * @param levels - The number of levels the merges take
 * @param units - The merge units of the level
 * @returns Event to record
 */
export function stepTaskMergeStarted(
  state: DataflowExecutionState,
  taskName: string,
  plan: string,
  level: number,
  levels: number,
  units: number
): ExecutionEvent {
  const taskState = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
  if (!taskState) {
    throw new Error(`Task '${taskName}' not found in state`);
  }
  taskState.plan = some(plan);

  const mutableState = state as Mutable<DataflowExecutionState>;
  mutableState.eventSeq = state.eventSeq + 1n;
  const event: ExecutionEvent = variant('task_merge_started', {
    seq: mutableState.eventSeq,
    timestamp: new Date(),
    task: taskName,
    level: BigInt(level),
    levels: BigInt(levels),
    units: BigInt(units),
  });
  (mutableState.events as ExecutionEvent[]).push(event);
  return event;
}

/**
 * Record that a level of the merges assembling a split task's pieces
 * finished: every unit of it succeeded.
 *
 * @param state - Execution state to mutate
 * @param taskName - Name of the task
 * @param level - The level, from 1
 * @param levels - The number of levels the merges take
 * @returns Event to record
 */
export function stepTaskMergeCompleted(
  state: DataflowExecutionState,
  taskName: string,
  level: number,
  levels: number
): ExecutionEvent {
  if (!state.tasks.has(taskName)) {
    throw new Error(`Task '${taskName}' not found in state`);
  }
  const mutableState = state as Mutable<DataflowExecutionState>;
  mutableState.eventSeq = state.eventSeq + 1n;
  const event: ExecutionEvent = variant('task_merge_completed', {
    seq: mutableState.eventSeq,
    timestamp: new Date(),
    task: taskName,
    level: BigInt(level),
    levels: BigInt(levels),
  });
  (mutableState.events as ExecutionEvent[]).push(event);
  return event;
}

/**
 * Record that a unit of a split task was stopped — by the budget's guard, or
 * its cgroup's cap — and requeued: it runs again, under the same execution,
 * once the memory it reserves fits.
 *
 * @param state - Execution state to mutate
 * @param taskName - Name of the task
 * @param unit - The unit, by its place in the task
 * @param requeue - Why its runner was stopped, the most it was measured using,
 *   and what it reserves when it runs again
 * @returns Event to record
 */
export function stepUnitRequeued(
  state: DataflowExecutionState,
  taskName: string,
  unit: StageUnit,
  requeue: UnitRequeue
): ExecutionEvent {
  if (!state.tasks.has(taskName)) {
    throw new Error(`Task '${taskName}' not found in state`);
  }
  const mutableState = state as Mutable<DataflowExecutionState>;
  mutableState.eventSeq = state.eventSeq + 1n;
  const event: ExecutionEvent = variant('unit_requeued', {
    seq: mutableState.eventSeq,
    timestamp: new Date(),
    task: taskName,
    unit,
    reason: variant(requeue.reason, null),
    peak: BigInt(requeue.peak),
    reserves: BigInt(requeue.reserves),
  });
  (mutableState.events as ExecutionEvent[]).push(event);
  return event;
}

/**
 * Mark a task as completed successfully.
 *
 * Mutates the execution state, computes the merged version vector for the
 * task's output, and returns the newly ready tasks. A dependent the loop
 * deferred, its inputs' versions disagreeing, goes back to pending: one of
 * its inputs is produced anew, which may resolve the disagreement, and a
 * deferral is decided again as the task next launches. So does a dependent
 * left waiting with this task ({@link stepTasksWaiting}), unless another task
 * it reads still waits.
 *
 * @param state - Execution state to mutate
 * @param taskName - Name of the task
 * @param outputHash - Hash of the output dataset
 * @param cached - Whether the result was from cache
 * @param duration - Execution duration in milliseconds
 * @param execution - The execution the task completed with, which ran or
 *   which the cache served: its inputs hash and its id
 * @param peakBytes - The highest peak resident memory, in bytes, a runner of
 *   the execution reached, when one reported it
 * @returns Result with newly ready tasks and event
 */
export function stepTaskCompleted(
  state: DataflowExecutionState,
  taskName: string,
  outputHash: string,
  cached: boolean,
  duration: number,
  execution: { inputsHash: string; executionId: string },
  peakBytes?: number,
  outputVV?: VersionVector,
): { result: TaskCompletedResult; event: ExecutionEvent; invalidationEvents: ExecutionEvent[] } {
  const taskState = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
  if (!taskState) {
    throw new Error(`Task '${taskName}' not found in state`);
  }

  const now = new Date();
  const mutableState = state as Mutable<DataflowExecutionState>;

  // If advancing a previously-completed task (e.g. forward cache hit), keep
  // executed + cached strictly equal to count(status === 'completed').
  if (taskState.status === 'completed') {
    const wasCached = taskState.cached.type === 'some' && taskState.cached.value;
    if (wasCached) mutableState.cached = state.cached - 1n;
    else mutableState.executed = state.executed - 1n;
  }

  taskState.status = 'completed';
  taskState.cached = some(cached);
  taskState.outputHash = some(outputHash);
  taskState.completedAt = some(now);
  taskState.duration = some(BigInt(duration));
  taskState.plan = none;
  taskState.execution = some(execution);

  // Update counters
  if (cached) {
    mutableState.cached = state.cached + 1n;
  } else {
    mutableState.executed = state.executed + 1n;
  }

  // Store explicit launchVV when given (never recomputing from live state);
  // fall back to merging current input VVs for legacy callers.
  const graph = getGraph(state);
  const task = graph.tasks.find(t => t.name === taskName);
  let recordedVV: VersionVector | undefined;
  if (task) {
    if (outputVV !== undefined) {
      recordedVV = mergeVersionVectors([outputVV]);
    } else {
      const inputVVs: VersionVector[] = [];
      for (const inputPath of task.inputs) {
        const vv = state.versionVectors.get(inputPath) ?? new Map();
        inputVVs.push(vv);
      }
      recordedVV = mergeVersionVectors(inputVVs);
    }
    state.versionVectors.set(task.output, recordedVV);
  }

  // Emit task_completed BEFORE any downstream task_invalidated events so event
  // sequence order reflects cause before effect.
  mutableState.eventSeq = state.eventSeq + 1n;
  const event: ExecutionEvent = variant('task_completed', {
    seq: mutableState.eventSeq,
    timestamp: now,
    task: taskName,
    cached,
    outputHash,
    duration: BigInt(duration),
    peakBytes: peakBytes === undefined ? none : some(BigInt(peakBytes)),
  });
  (mutableState.events as ExecutionEvent[]).push(event);

  // Its deferred dependents are decided again, its unblocked waiting ones too,
  // and any completed transitive dependent whose recorded output VV disagrees
  // with this task's new recordedVV is invalidated back to pending (§5.1.1).
  for (const dependent of graph.tasks) {
    if (!dependent.dependsOn.includes(taskName)) continue;
    const ts = state.tasks.get(dependent.name) as Mutable<TaskState> | undefined;
    if (ts?.status === 'deferred') ts.status = 'pending';
    else if (ts?.status === 'waiting' && !waitsOnDependency(state, graph, dependent.name)) ts.status = 'pending';
  }
  const invalidated: string[] = [];
  const invalidationEvents: ExecutionEvent[] = [];
  if (task && recordedVV !== undefined && recordedVV.size > 0) {
    const downstream = findAffectedTasks(graph, [{ path: task.output }]);
    const byName = new Map(graph.tasks.map((t) => [t.name, t]));
    for (const depName of downstream) {
      const ts = state.tasks.get(depName);
      if (ts?.status !== 'completed') continue;
      const depTask = byName.get(depName)!;
      const depVV = state.versionVectors.get(depTask.output);
      let disagrees = depVV === undefined;
      if (!disagrees && depVV !== undefined) {
        for (const [root, hash] of recordedVV) {
          const depHash = depVV.get(root);
          if (depHash === undefined || !sameHash(depHash, hash)) {
            disagrees = true;
            break;
          }
        }
      }
      if (disagrees) {
        const invEvent = resetCompletedTask(state, depName, `upstream '${taskName}' version vector updated`);
        if (invEvent !== null) {
          invalidated.push(depName);
          invalidationEvents.push(invEvent);
        }
      }
    }
  }

  // Find newly ready tasks
  const newlyReady = stepGetReady(state);
  for (const name of newlyReady) {
    const ts = state.tasks.get(name) as Mutable<TaskState> | undefined;
    if (ts && ts.status === 'pending') {
      ts.status = 'ready';
    }
  }

  return { result: { newlyReady, invalidated }, event, invalidationEvents };
}

/**
 * Mark a task as failed.
 *
 * Mutates the execution state and returns tasks that should be skipped.
 *
 * @param state - Execution state to mutate
 * @param taskName - Name of the failed task
 * @param error - Error message (optional)
 * @param exitCode - Exit code if process failed (optional)
 * @param duration - Execution duration in milliseconds
 * @returns Result with tasks to skip and event
 */
export function stepTaskFailed(
  state: DataflowExecutionState,
  taskName: string,
  error: string | undefined,
  exitCode: number | undefined,
  duration: number
): { result: TaskFailedResult; event: ExecutionEvent } {
  const taskState = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
  if (!taskState) {
    throw new Error(`Task '${taskName}' not found in state`);
  }

  const now = new Date();
  const mutableState = state as Mutable<DataflowExecutionState>;

  taskState.status = 'failed';
  taskState.error = error !== undefined ? some(error) : none;
  taskState.exitCode = exitCode !== undefined ? some(BigInt(exitCode)) : none;
  taskState.completedAt = some(now);
  taskState.duration = some(BigInt(duration));
  taskState.plan = none;

  // Update counters
  mutableState.failed = state.failed + 1n;

  // Restrict skips to the filter's run set (null = no filter)
  const runSet = stepGetRunSet(state);

  // Find tasks to skip (transitive dependents)
  const completedSet = new Set<string>();
  const skippedSet = new Set<string>();
  for (const [name, ts] of state.tasks) {
    if (ts.status === 'completed') completedSet.add(name);
    if (ts.status === 'skipped') skippedSet.add(name);
  }

  const toSkip = dataflowGetDependentsToSkip(
    getGraph(state),
    taskName,
    completedSet,
    skippedSet
  ).filter(name => {
    // Also exclude in-progress tasks and apply filter
    const ts = state.tasks.get(name);
    if (!ts || ts.status === 'in_progress') return false;
    if (runSet !== null && !runSet.has(name)) return false;
    return true;
  });

  mutableState.eventSeq = state.eventSeq + 1n;
  const event: ExecutionEvent = variant('task_failed', {
    seq: mutableState.eventSeq,
    timestamp: now,
    task: taskName,
    error: error !== undefined ? some(error) : none,
    exitCode: exitCode !== undefined ? some(BigInt(exitCode)) : none,
    duration: BigInt(duration),
  });
  (mutableState.events as ExecutionEvent[]).push(event);

  return { result: { toSkip }, event };
}

/**
 * Mark tasks as skipped due to upstream failure.
 *
 * @param state - Execution state to mutate
 * @param taskNames - Names of tasks to skip
 * @param cause - Name of the task that caused the skip
 * @returns Array of events to record
 */
export function stepTasksSkipped(
  state: DataflowExecutionState,
  taskNames: string[],
  cause: string
): ExecutionEvent[] {
  const events: ExecutionEvent[] = [];
  const now = new Date();
  const mutableState = state as Mutable<DataflowExecutionState>;

  for (const taskName of taskNames) {
    const taskState = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
    if (!taskState) continue;

    taskState.status = 'skipped';
    taskState.completedAt = some(now);
    taskState.duration = some(0n);

    mutableState.skipped = mutableState.skipped + 1n;

    mutableState.eventSeq = mutableState.eventSeq + 1n;
    const event: ExecutionEvent = variant('task_skipped', {
      seq: mutableState.eventSeq,
      timestamp: now,
      task: taskName,
      cause,
    });
    (mutableState.events as ExecutionEvent[]).push(event);
    events.push(event);
  }

  return events;
}

/**
 * Finalize the execution and return the result.
 *
 * Mutates the execution state to mark it as completed or failed.
 *
 * @param state - Execution state to mutate, whose id is its run's
 * @returns Final result
 */
export function stepFinalize(state: DataflowExecutionState): {
  result: FinalizeResult;
  event: ExecutionEvent;
} {
  const now = new Date();
  const startTime = state.startedAt.getTime();
  const duration = Date.now() - startTime;
  const mutableState = state as Mutable<DataflowExecutionState>;

  // Determine success
  const success = state.failed === 0n;

  // Update state and release any active barrier/pinned state
  mutableState.status = success ? 'completed' : 'failed';
  mutableState.completedAt = some(now);
  state.alignBarrier.clear();
  state.pinnedOutputs.clear();
  mutableState.alignStalls = 0n;

  mutableState.eventSeq = state.eventSeq + 1n;
  const event: ExecutionEvent = variant('execution_completed', {
    seq: mutableState.eventSeq,
    timestamp: now,
    success,
    executed: state.executed,
    cached: state.cached,
    failed: state.failed,
    skipped: state.skipped,
    duration: BigInt(duration),
  });
  (mutableState.events as ExecutionEvent[]).push(event);

  const result: FinalizeResult = {
    success,
    runId: state.id,
    executed: Number(state.executed),
    cached: Number(state.cached),
    failed: Number(state.failed),
    skipped: Number(state.skipped),
    waiting: waitingTasks(state).length,
    reexecuted: Number(state.reexecuted),
    duration,
  };

  return { result, event };
}

/**
 * Cancel the execution.
 *
 * @param state - Execution state to mutate
 * @param reason - Reason for cancellation
 * @returns Event to record
 */
export function stepCancel(
  state: DataflowExecutionState,
  reason?: string
): ExecutionEvent {
  const now = new Date();
  const mutableState = state as Mutable<DataflowExecutionState>;

  mutableState.status = 'cancelled';
  mutableState.completedAt = some(now);
  mutableState.error = some(reason ?? 'Execution was cancelled');

  mutableState.eventSeq = state.eventSeq + 1n;
  const event: ExecutionEvent = variant('execution_cancelled', {
    seq: mutableState.eventSeq,
    timestamp: now,
    reason: reason !== undefined ? some(reason) : none,
  });
  (mutableState.events as ExecutionEvent[]).push(event);
  return event;
}

/**
 * Prepare the execution state for a yield checkpoint (or crash recovery).
 *
 * Resets all `in_progress` tasks to `pending` so the persisted state is
 * resumable: a resumed loop re-launches them via stepGetReady, and tasks
 * that actually finished in the meantime are served from the execution
 * cache. `deferred` tasks are also reset — deferral is a launch-time
 * decision and the version-vector conflict may have resolved since; the
 * consistency check at re-launch re-defers if it genuinely persists. So are
 * `waiting` tasks: the input one waits on may have been assigned since, and
 * a resumed loop decides each again, leaving it waiting if it still is.
 * The execution status stays 'running' — yield is a pause, not a
 * terminal state. A split task keeps its `plan`: a resumed loop takes its
 * stage up again, and finds the units that finished in the execution cache.
 *
 * @param state - Execution state to mutate
 * @returns Names of tasks that were reset to pending
 */
export function stepYield(state: DataflowExecutionState): { reset: string[] } {
  const reset: string[] = [];
  for (const [name, taskState] of state.tasks) {
    if (taskState.status === 'in_progress' || taskState.status === 'deferred' || taskState.status === 'waiting') {
      (taskState as Mutable<TaskState>).status = 'pending';
      reset.push(name);
    }
  }
  return { reset };
}

// =============================================================================
// Tree Update Step Function
// =============================================================================

/**
 * Apply a task's output to the workspace tree with version vector.
 *
 * Writes the output ref file with the merged version vector from the task's
 * inputs. Per-dataset ref writes are atomic and independent, so no
 * serialization is needed for concurrent writes to different paths.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param workspace - Workspace name
 * @param outputPathStr - Output path as a keypath string (e.g., ".results.data")
 * @param outputHash - Hash of the output dataset to write
 * @param versions - Merged version vector for provenance tracking
 * @returns Result indicating success
 */
export async function stepApplyTreeUpdate(
  storage: StorageBackend,
  repo: string,
  workspace: string,
  outputPathStr: string,
  outputHash: string,
  versions: VersionVector,
  options?: { readonly state?: DataflowExecutionState; readonly pinOnRegression?: boolean },
): Promise<TreeUpdateResult> {
  const cleanVersions = mergeVersionVectors([versions]);

  // Monotonic workspace-write guard (§5.1.1): never overwrite a workspace ref
  // that already reflects a newer live root version with an older/barred output.
  // Keep the non-regressing output in state.pinnedOutputs for barred consumers.
  if (options?.state !== undefined) {
    const state = options.state;
    const existing = await storage.datasets.read(repo, workspace, keypathToRefPath(outputPathStr));
    if (existing?.type === 'value') {
      const wsVV = mergeVersionVectors([existing.value.versions]);
      const liveRoots = new Map<string, string>();
      let barredMismatch = false;
      for (const [root, outHash] of cleanVersions) {
        const wsHash = wsVV.get(root);
        if (wsHash === undefined || sameHash(wsHash, outHash)) continue;
        // Read live root unconditionally on conflict (zero extra I/O on the common
        // non-conflicting path) so stale state.inputSnapshot cannot mask a regression.
        const liveSnap = await readInputRefSnapshot(storage, repo, workspace, root);
        if (liveSnap !== null) {
          liveRoots.set(root, liveSnap.vvHash);
          // Under an active barrier, if the live root has moved past the barred
          // output (`outHash !== liveSnap.vvHash`), do not clobber a differing
          // workspace ref (protects against 3-version regression v2 -> v1 while live is v3).
          if (state.alignBarrier.has(root) && !sameHash(outHash, liveSnap.vvHash)) {
            barredMismatch = true;
          }
        }
      }
      if (barredMismatch || stepIsWorkspaceRegression(wsVV, cleanVersions, liveRoots)) {
        if (options.pinOnRegression !== false) {
          state.pinnedOutputs.set(outputPathStr, { hash: outputHash, versions: cleanVersions });
        }
        return { ok: true, pinned: options.pinOnRegression !== false };
      }
    }
    if (options.pinOnRegression !== false) {
      state.pinnedOutputs.delete(outputPathStr);
    }
  }

  const outputPath = parsePathString(outputPathStr);

  // Write the output ref with version vector
  await workspaceSetDatasetByHash(
    storage,
    repo,
    workspace,
    outputPath,
    outputHash,
    cleanVersions
  );

  return { ok: true, pinned: false };
}
