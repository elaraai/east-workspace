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

import { decodeBeast2For, variant, some, none, equalFor, StringType } from '@elaraai/east';
import { E3_RELEASE, RecordCommitType, dataflowForce, pathToString, type StageUnit, type VersionVector, type Structure } from '@elaraai/e3-types';
import { touchReachable } from '../gc-graph.js';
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
import {
  decodeFeedSlot,
  encodeFeedSlot,
  loadExecutionSlot,
  loadFeedSlot,
  loadSourceSlot,
  pendingSourcesOf,
} from '../record-load.js';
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

  // Compute task output paths (datasets produced by regular tasks ONLY — Site #2:
  // exclude fed load nodes so composite records remain root inputs).
  const taskOutputPathsSet = new Set<string>();
  const loadTasks = graph.tasks.filter((task) => task.load.type === 'some');
  for (const task of graph.tasks) {
    if (task.load.type === 'none') {
      taskOutputPathsSet.add(task.output);
    }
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

  // Initialize effective per-(record, source) feed VVs from committed `$load.<source>.feed` slots.
  const loadFeeds = new Map<string, Map<string, string>>();
  if (loadTasks.length > 0) {
    const recRefPaths = [...new Set(loadTasks.map((t) => keypathToRefPath(t.output)))];
    const recRefs = await storage.datasets.readMany(repo, workspace, recRefPaths);
    for (const loadTask of loadTasks) {
      if (loadTask.load.type !== 'some') continue;
      const ref = recRefs.get(keypathToRefPath(loadTask.output));
      if (ref?.type === 'value') {
        const feedVV = decodeFeedSlot(ref.value.versions.get(loadFeedSlot(loadTask.load.value.source)));
        if (feedVV.size > 0) {
          loadFeeds.set(loadTask.name, feedVV);
        }
      }
    }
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
    loadFeeds,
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
/**
 * Check whether `candidate` is a transitive `dependsOn` ancestor of `nodeName`
 * in `graph` (used to avoid false soft-ordering cycles on self-feeding records).
 */
function isDependsOnAncestor(
  byName: ReadonlyMap<string, DataflowGraph['tasks'][0]>,
  nodeName: string,
  candidate: string,
): boolean {
  const visited = new Set<string>();
  const stack = [...(byName.get(nodeName)?.dependsOn ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === candidate) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const dep of byName.get(cur)?.dependsOn ?? []) stack.push(dep);
  }
  return false;
}

/**
 * Whether a task has a failed, skipped, or waiting dependency and therefore
 * cannot run in the current wave.
 */
function hasUnmetTerminalDep(
  state: DataflowExecutionState,
  task: DataflowGraph['tasks'][0],
): boolean {
  return task.dependsOn.some((dep) => {
    const depState = state.tasks.get(dep);
    return depState !== undefined && (
      depState.status === 'failed' ||
      depState.status === 'skipped' ||
      depState.status === 'waiting'
    );
  });
}

/** Whether a fed load node is held back by an active `alignBarrier` covering
 *  its target composite record or any root input in its ancestor cone. */
function isFedLoadHeldByBarrier(
  state: DataflowExecutionState,
  graph: DataflowGraph,
  taskOutputPathsSet: ReadonlySet<string>,
  loadTask: DataflowGraph['tasks'][0],
): boolean {
  if (state.alignBarrier.size === 0) return false;
  if (state.alignBarrier.has(loadTask.output)) return true;
  const roots = ancestorRootsOf(graph, taskOutputPathsSet, [loadTask.name]);
  for (const r of roots) {
    if (state.alignBarrier.has(r)) return true;
  }
  return false;
}

/** Pure check for whether fed load task `taskName` is currently held back by
 *  an active `alignBarrier`. Used under the orchestrator mutex before launching
 *  or serving a cached fed load to close the Phase-1-to-Phase-3 race. */
export function stepIsFedLoadHeldByBarrier(
  state: DataflowExecutionState,
  taskName: string,
): boolean {
  if (state.alignBarrier.size === 0) return false;
  const graph = getGraph(state);
  const task = graph.tasks.find((t) => t.name === taskName);
  if (!task || task.load.type !== 'some') return false;
  return isFedLoadHeldByBarrier(state, graph, new Set(state.taskOutputPaths), task);
}

export function stepGetReady(state: DataflowExecutionState): string[] {
  const graph = getGraph(state);
  const completedTasks = new Set<string>();
  for (const [name, taskState] of state.tasks) {
    if (taskState.status === 'completed') {
      completedTasks.add(name);
    }
  }

  // Get ready tasks from graph
  const graphReady = dataflowGetReadyTasks(graph, completedTasks);

  // Restrict to the filter's dependency closure (null = no filter)
  const runSet = stepGetRunSet(state);

  // Soft-ordering for active fed loads: while an in-scope fed load targeting
  // `.records.<rec>` is still pending/ready/in_progress/deferred (and not
  // blocked on an unmet terminal dep or held back by alignBarrier), hold back
  // tasks (including downstream fed loads on chained composites) reading
  // `.records.<rec>` so they launch once on the fresh record instead of racing.
  // Once the load settles (completed, waiting, failed, or skipped) or
  // `.records.<rec>` is pinned in alignBarrier, readers proceed immediately
  // (preserving source isolation and barrier liveness).
  const byName = new Map(graph.tasks.map((t) => [t.name, t]));
  const taskOutputPathsSet = new Set(state.taskOutputPaths);
  const loadHeldByBarrier = (loadTask: DataflowGraph['tasks'][0]): boolean =>
    isFedLoadHeldByBarrier(state, graph, taskOutputPathsSet, loadTask);
  const activeLoadsByRecord = new Map<string, string[]>();
  for (const task of graph.tasks) {
    if (task.load.type !== 'some') continue;
    if (runSet !== null && !runSet.has(task.name)) continue;
    if (loadHeldByBarrier(task)) continue;
    const ts = state.tasks.get(task.name);
    if (!ts) continue;
    if (
      ts.status !== 'pending' &&
      ts.status !== 'ready' &&
      ts.status !== 'in_progress' &&
      ts.status !== 'deferred'
    ) {
      continue;
    }
    if (hasUnmetTerminalDep(state, task)) continue;
    const list = activeLoadsByRecord.get(task.output) ?? [];
    list.push(task.name);
    activeLoadsByRecord.set(task.output, list);
  }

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

    const task = byName.get(taskName);
    if (task && task.load.type === 'some' && loadHeldByBarrier(task)) {
      // Fed loads are forward-only: never run on a barred root or race a
      // pinned composite record; they run forward once alignBarrier clears.
      return false;
    }
    if (task && activeLoadsByRecord.size > 0) {
      for (const inp of task.inputs) {
        if (task.load.type === 'some' && inp === task.output) continue;
        const activeLoads = activeLoadsByRecord.get(inp);
        if (activeLoads === undefined) continue;
        if (activeLoads.some((loadName) => loadName !== taskName && !isDependsOnAncestor(byName, loadName, taskName))) {
          return false;
        }
      }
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

  // Refresh `state.loadFeeds` from live record refs for any non-barred fed load
  // nodes (covers post-barrier catch-up and external no-op/manual loads).
  if (state.graph.type === 'some') {
    const nonBarredLoads = state.graph.value.tasks.filter(
      (t) => t.load.type === 'some' && !state.alignBarrier.has(t.output),
    );
    if (nonBarredLoads.length > 0) {
      const recRefPaths = [...new Set(nonBarredLoads.map((t) => keypathToRefPath(t.output)))];
      const recRefs = await storage.datasets.readMany(state.repo, state.workspace, recRefPaths);
      let loadFeedChanged = false;
      for (const loadTask of nonBarredLoads) {
        if (loadTask.load.type !== 'some') continue;
        const ref = recRefs.get(keypathToRefPath(loadTask.output));
        const liveFeedVV = ref?.type === 'value'
          ? decodeFeedSlot(ref.value.versions.get(loadFeedSlot(loadTask.load.value.source)))
          : new Map<string, string>();
        const prevFeedVV = state.loadFeeds.get(loadTask.name);
        if (encodeFeedSlot(liveFeedVV) !== encodeFeedSlot(prevFeedVV ?? new Map())) {
          if (liveFeedVV.size === 0) state.loadFeeds.delete(loadTask.name);
          else state.loadFeeds.set(loadTask.name, liveFeedVV);
          loadFeedChanged = true;
        }
      }
      if (loadFeedChanged) {
        for (const ts of state.tasks.values()) {
          if (ts.status === 'deferred') {
            (ts as Mutable<TaskState>).status = 'pending';
          }
        }
      }
    }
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

  // Wake any `waiting` fed load node whose target composite record ref was
  // seeded/changed mid-run (its target record is `task.output`, not in `inputs`).
  const changedPaths = new Set(changes.map((c) => c.path));
  for (const task of graph.tasks) {
    if (task.load.type !== 'some') continue;
    if (!changedPaths.has(task.output)) continue;
    const ts = state.tasks.get(task.name) as Mutable<TaskState> | undefined;
    if (ts?.status === 'waiting' && !waitsOnDependency(state, graph, task.name)) {
      ts.status = 'pending';
      ts.plan = none;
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
/**
 * Check shared-root consistency between `merged` (a regular task's merged input
 * version vector) and the recorded `loadFeeds` of any fed load node targeting a
 * composite record present in `merged`.
 *
 * Only roots that ALREADY appear in `merged` (i.e. roots shared with another
 * input of the task, such as `.inputs.erp_book` in `reconcile(orders, erp_book)`)
 * are checked, preserving source isolation across unrelated sibling sources.
 */
function checkLoadFeedConsistency(
  state: DataflowExecutionState,
  graph: DataflowGraph,
  loadFeeds: ReadonlyMap<string, VersionVector>,
  merged: VersionVector,
): string | null {
  if (loadFeeds.size === 0) return null;
  const runSet = stepGetRunSet(state);
  const activeLoadsByRecord = new Map<string, DataflowGraph['tasks'][0][]>();
  for (const loadTask of graph.tasks) {
    if (loadTask.load.type !== 'some') continue;
    if (runSet !== null && !runSet.has(loadTask.name)) continue;
    const loadState = state.tasks.get(loadTask.name);
    if (
      loadState !== undefined &&
      (loadState.status === 'waiting' || loadState.status === 'failed' || loadState.status === 'skipped')
    ) {
      // Source isolation: a load that cannot run in this dataflow does not
      // deadlock downstream readers of the composite record.
      continue;
    }
    const list = activeLoadsByRecord.get(loadTask.output) ?? [];
    list.push(loadTask);
    activeLoadsByRecord.set(loadTask.output, list);
  }
  if (activeLoadsByRecord.size === 0) return null;

  const taskOutputPathsSet = new Set(state.taskOutputPaths);
  const sharesAnyMergedRoot = (startRec: string): boolean => {
    const seenRecs = new Set<string>();
    const q = [startRec];
    while (q.length > 0) {
      const rec = q.shift()!;
      if (seenRecs.has(rec)) continue;
      seenRecs.add(rec);
      for (const lt of activeLoadsByRecord.get(rec) ?? []) {
        const roots = ancestorRootsOf(graph, taskOutputPathsSet, [lt.name]);
        for (const r of roots) {
          if (merged.has(r)) return true;
          if (activeLoadsByRecord.has(r) && !seenRecs.has(r)) q.push(r);
        }
        const fvv = loadFeeds.get(lt.name);
        if (fvv !== undefined) {
          for (const r of fvv.keys()) {
            if (merged.has(r)) return true;
            if (activeLoadsByRecord.has(r) && !seenRecs.has(r)) q.push(r);
          }
        }
      }
    }
    return false;
  };

  // BFS transitively across chained composite records (`rec1 -> rec2`).
  const visited = new Set<string>();
  const queue = [...merged.keys()].filter((p) => activeLoadsByRecord.has(p));
  while (queue.length > 0) {
    const recPath = queue.shift()!;
    if (visited.has(recPath)) continue;
    visited.add(recPath);
    for (const loadTask of activeLoadsByRecord.get(recPath) ?? []) {
      const feedVV = loadFeeds.get(loadTask.name);
      if (feedVV === undefined || feedVV.size === 0) continue;
      for (const [root, feedHash] of feedVV) {
        const other = merged.get(root);
        if (other !== undefined && !sameHash(other, feedHash)) {
          return root;
        }
        if (activeLoadsByRecord.has(root) && !visited.has(root)) {
          const currentRootCommit = state.alignBarrier.get(root)?.vvHash ?? state.inputSnapshot.get(root);
          if (currentRootCommit !== undefined && !sameHash(currentRootCommit, feedHash)) {
            // Upstream composite record moved past `feedHash`: its current
            // `loadFeeds` describes `currentRootCommit`, not `feedHash`. If its
            // transitive roots overlap `merged`, report a conflict on `root` so
            // the reader waits for `loadTask` to catch up.
            if (sharesAnyMergedRoot(root)) return root;
          } else {
            queue.push(root);
          }
        }
      }
    }
  }
  return null;
}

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
  if (!result.consistent) {
    return { consistent: false, conflictPath: result.conflictPath };
  }
  if (task.load.type === 'none') {
    const feedConflict = checkLoadFeedConsistency(state, graph, state.loadFeeds, result.merged);
    if (feedConflict !== null) {
      return { consistent: false, conflictPath: feedConflict };
    }
  }
  return { consistent: true, mergedVV: result.merged };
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
  const task = graph.tasks.find((t) => t.name === taskName);
  // Fed loads are forward-only and never trigger alignBarrier.
  if (task?.load.type === 'some') return false;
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
  readonly loadFeeds?: ReadonlyMap<string, VersionVector>;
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
  const isFedLoad = task.load.type === 'some';
  const datasetHashes = new Map<string, string>();
  const inputVVs: VersionVector[] = [];
  const unassigned = new Set<string>();
  const movedRoots: string[] = [];

  const readDataset = new Map<string, { hash: string; vv: VersionVector } | null>();
  for (const inputPath of task.inputs) {
    let entry = readDataset.get(inputPath);
    if (entry === undefined) {
      if (taskOutputPathsSet.has(inputPath)) {
        const pinned = isFedLoad ? undefined : snap.pinnedOutputs.get(inputPath);
        if (pinned !== undefined) {
          entry = { hash: pinned.hash, vv: pinned.versions };
        } else {
          const ref = await storage.datasets.read(state.repo, state.workspace, keypathToRefPath(inputPath));
          if (!ref || ref.type !== 'value') {
            const fallback = isFedLoad ? snap.pinnedOutputs.get(inputPath) : undefined;
            entry = fallback !== undefined ? { hash: fallback.hash, vv: fallback.versions } : null;
          } else {
            const refVV = mergeVersionVectors([ref.value.versions]);
            const vv = refVV.size > 0 ? refVV : (snap.versionVectors.get(inputPath) ?? new Map());
            entry = { hash: ref.value.hash, vv };
          }
        }
      } else {
        const barred = isFedLoad ? undefined : snap.alignBarrier.get(inputPath);
        if (barred !== undefined) {
          entry = { hash: barred.contentHash, vv: inputVersionVector(inputPath, barred.vvHash) };
        } else {
          const live = await readInputRefSnapshot(storage, state.repo, state.workspace, inputPath);
          if (live === null) {
            entry = null;
          } else {
            // Fed load nodes have a single forward-only feed input and never
            // bounce on `root_moved` (prevents cold-start starvation when a
            // root feed is continuously edited before the first load commits).
            if (!isFedLoad) {
              // Treat both unassigned -> assigned (`known === undefined`) and
              // changed hashes as a root move so `handleInputChanges` populates
              // `inputSnapshot` and `versionVectors` before launch.
              const known = snap.inputSnapshot.get(inputPath);
              if (known === undefined || !sameHash(known, live.vvHash)) {
                movedRoots.push(inputPath);
              }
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
 * Resolve a historical root hash named by a composite record's committed
 * `$load.<source>.feed` slot into an {@link AlignBarrierEntry}, verifying and
 * touching all reachable objects so concurrent retention-window GC cannot
 * sweep it before the barrier state is persisted.
 */
async function resolvePreferredFeedPin(
  storage: StorageBackend,
  repo: string,
  rootPath: string,
  vvHash: string,
): Promise<AlignBarrierEntry | null> {
  if (rootPath.startsWith('.records.')) {
    const raw = await storage.objects.read(repo, vvHash).catch(() => null);
    if (raw === null) return null;
    try {
      const commit = decodeBeast2For(RecordCommitType)(raw);
      const alive = await touchReachable(storage, repo, [vvHash, commit.state]);
      return alive ? { vvHash, contentHash: commit.state } : null;
    } catch {
      return null;
    }
  }
  const alive = await touchReachable(storage, repo, [vvHash]);
  return alive ? { vvHash, contentHash: vvHash } : null;
}

/**
 * Create or monotonically extend the coordinated alignment barrier covering all
 * root inputs in the transitive ancestor cone of `seedTasks` (and any explicit
 * `extraRoots`).
 *
 * @remarks
 * Roots already present in `state.alignBarrier` keep their existing pinned
 * `(vvHash, contentHash)` verbatim (monotonicity: overlapping or multi-root
 * diamonds share one barrier without ping-ponging). For composite records
 * targeted by fed load nodes, the record is snapshotted first and any shared
 * feed root is pinned to the record's already-committed `$load.<source>.feed`
 * hash (when still held in storage and non-conflicting), keeping fed loads
 * strictly forward-only. Fed load nodes are never invalidated by the barrier.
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
  const byName = new Map(graph.tasks.map((t) => [t.name, t]));
  const regularSeeds = seedTasks.filter((name) => byName.get(name)?.load.type === 'none');
  if (regularSeeds.length === 0 && extraRoots.length === 0) {
    return { pinnedRoots: [], invalidated: [], events: [] };
  }

  const taskOutputPathsSet = new Set(state.taskOutputPaths);
  const roots = ancestorRootsOf(graph, taskOutputPathsSet, regularSeeds);
  for (const r of extraRoots) {
    if (!taskOutputPathsSet.has(r)) roots.add(r);
  }

  // Group fed load nodes by target composite record path.
  const loadsByRecord = new Map<string, DataflowGraph['tasks'][0][]>();
  for (const t of graph.tasks) {
    if (t.load.type !== 'some') continue;
    const list = loadsByRecord.get(t.output) ?? [];
    list.push(t);
    loadsByRecord.set(t.output, list);
  }

  const compositeRoots: string[] = [];
  const plainRoots: string[] = [];
  for (const root of roots) {
    if (loadsByRecord.has(root)) compositeRoots.push(root);
    else plainRoots.push(root);
  }

  // Inspect unbarred composite record roots first to derive consistent
  // forward-only feed pins from their already-committed `$load.<src>.feed` slots.
  const runSet = stepGetRunSet(state);
  const activeLoad = (loadTask: DataflowGraph['tasks'][0]): boolean => {
    if (runSet !== null && !runSet.has(loadTask.name)) return false;
    const ts = state.tasks.get(loadTask.name);
    return ts === undefined || (ts.status !== 'waiting' && ts.status !== 'failed' && ts.status !== 'skipped');
  };

  interface CompositeCandidate {
    readonly root: string;
    readonly snap: AlignBarrierEntry;
    readonly feedSlots: Map<string, VersionVector>;
    readonly sharedDemands: Map<string, string>;
  }
  const compositeCandidates: CompositeCandidate[] = [];
  const preferredFeedPins = new Map<string, AlignBarrierEntry>();
  const unpinnableFeedRoots = new Set<string>();
  const demandCount = new Map<string, string | null>();
  const recordDemand = (feedRoot: string, feedHash: string): boolean => {
    const alreadyBarred = state.alignBarrier.get(feedRoot);
    if (alreadyBarred !== undefined) {
      if (!sameHash(alreadyBarred.vvHash, feedHash)) {
        unpinnableFeedRoots.add(feedRoot);
        return false;
      }
      return true;
    }
    const prev = demandCount.get(feedRoot);
    if (prev === undefined) {
      demandCount.set(feedRoot, feedHash);
      return true;
    }
    if (prev === null || !sameHash(prev, feedHash)) {
      demandCount.set(feedRoot, null);
      unpinnableFeedRoots.add(feedRoot);
      return false;
    }
    return true;
  };

  // First, honor EVERY already-barred composite record's frozen `state.loadFeeds`
  // so extending the barrier to a new shared feed root pins that feed strictly
  // to the barred composite's committed feed (never live, conflicting state).
  const barredDemands = new Map<string, string>();
  for (const barredRoot of state.alignBarrier.keys()) {
    const barredLoads = loadsByRecord.get(barredRoot);
    if (barredLoads === undefined) continue;
    for (const loadTask of barredLoads) {
      if (loadTask.load.type !== 'some' || !activeLoad(loadTask)) continue;
      const frozenFeedVV = state.loadFeeds.get(loadTask.name);
      if (frozenFeedVV === undefined || frozenFeedVV.size === 0) {
        const loadRoots = ancestorRootsOf(graph, taskOutputPathsSet, [loadTask.name]);
        for (const lr of loadRoots) {
          if (roots.has(lr) && !state.alignBarrier.has(lr)) unpinnableFeedRoots.add(lr);
        }
        continue;
      }
      for (const [feedRoot, feedHash] of frozenFeedVV) {
        if (!roots.has(feedRoot) && !state.alignBarrier.has(feedRoot)) continue;
        if (recordDemand(feedRoot, feedHash) && !state.alignBarrier.has(feedRoot)) {
          barredDemands.set(feedRoot, feedHash);
        }
      }
    }
  }
  for (const [feedRoot, feedHash] of barredDemands) {
    if (unpinnableFeedRoots.has(feedRoot) || demandCount.get(feedRoot) === null) {
      unpinnableFeedRoots.add(feedRoot);
      continue;
    }
    const resolved = await resolvePreferredFeedPin(storage, state.repo, feedRoot, feedHash);
    if (resolved !== null) preferredFeedPins.set(feedRoot, resolved);
    else unpinnableFeedRoots.add(feedRoot);
  }

  // Inspect unbarred composite record roots from a SINGLE atomic ref read each
  // (zero double-read TOCTOU) to derive consistent forward-only feed pins.
  for (const root of compositeRoots) {
    if (state.alignBarrier.has(root)) continue;
    const ref = await storage.datasets.read(state.repo, state.workspace, keypathToRefPath(root));
    if (!ref || ref.type !== 'value') continue;
    const snap: AlignBarrierEntry = {
      vvHash: ref.value.versions.get(root) ?? ref.value.hash,
      contentHash: ref.value.hash,
    };
    const pendingSources = pendingSourcesOf(ref.value.versions);
    const feedSlots = new Map<string, VersionVector>();
    const sharedDemands = new Map<string, string>();
    let contradiction = false;

    // Collect direct + transitive (chained composite) feed demands from active loads.
    const collectDemands = async (
      curRoot: string,
      curVersions: ReadonlyMap<string, string>,
      curPending: ReadonlySet<string>,
      isPrimaryRoot: boolean,
      visitedRecs: Set<string>,
    ): Promise<void> => {
      visitedRecs.add(curRoot);
      for (const loadTask of loadsByRecord.get(curRoot) ?? []) {
        if (loadTask.load.type !== 'some') continue;
        const source = loadTask.load.value.source;
        const committedFeedVV = decodeFeedSlot(curVersions.get(loadFeedSlot(source)));
        if (isPrimaryRoot && committedFeedVV.size > 0) {
          feedSlots.set(loadTask.name, committedFeedVV);
        }
        if (!activeLoad(loadTask)) continue;
        if (committedFeedVV.size === 0 || curPending.has(source)) {
          // Active fed load has not committed yet (or is `$pending` after redeploy):
          // refuse to pin this composite or its shared feed roots so readers never
          // run against unloaded/stale source data under the barrier.
          const loadRoots = ancestorRootsOf(graph, taskOutputPathsSet, [loadTask.name]);
          let touchesCone = false;
          for (const lr of loadRoots) {
            if (roots.has(lr) || state.alignBarrier.has(lr)) {
              touchesCone = true;
              unpinnableFeedRoots.add(lr);
            }
          }
          if (touchesCone) {
            contradiction = true;
            return;
          }
          continue;
        }
        for (const [feedRoot, feedHash] of committedFeedVV) {
          if (roots.has(feedRoot) || state.alignBarrier.has(feedRoot)) {
            const alreadyBarred = state.alignBarrier.get(feedRoot);
            if (alreadyBarred !== undefined && !sameHash(alreadyBarred.vvHash, feedHash)) {
              contradiction = true;
              unpinnableFeedRoots.add(feedRoot);
              return;
            }
            const priorDemand = sharedDemands.get(feedRoot);
            if (priorDemand !== undefined && !sameHash(priorDemand, feedHash)) {
              contradiction = true;
              unpinnableFeedRoots.add(feedRoot);
              return;
            }
            sharedDemands.set(feedRoot, feedHash);
          }
          // Walk upstream chained composite records when their live commit still
          // matches `feedHash`; if the upstream composite has already moved on
          // and shares an ancestor root with this barrier cone, refuse pinning.
          if (loadsByRecord.has(feedRoot) && !visitedRecs.has(feedRoot)) {
            const upRef = await storage.datasets.read(state.repo, state.workspace, keypathToRefPath(feedRoot));
            if (upRef?.type === 'value') {
              const upCommit = upRef.value.versions.get(feedRoot) ?? upRef.value.hash;
              if (sameHash(upCommit, feedHash)) {
                await collectDemands(feedRoot, upRef.value.versions, pendingSourcesOf(upRef.value.versions), false, visitedRecs);
                if (contradiction) return;
              } else {
                for (const upLoad of loadsByRecord.get(feedRoot) ?? []) {
                  if (!activeLoad(upLoad)) continue;
                  for (const lr of ancestorRootsOf(graph, taskOutputPathsSet, [upLoad.name])) {
                    if (roots.has(lr) || state.alignBarrier.has(lr)) {
                      contradiction = true;
                      unpinnableFeedRoots.add(lr);
                    }
                  }
                }
                if (contradiction) return;
              }
            }
          }
        }
      }
    };

    await collectDemands(root, ref.value.versions, pendingSources, true, new Set<string>());
    if (contradiction) {
      for (const feedRoot of sharedDemands.keys()) unpinnableFeedRoots.add(feedRoot);
    } else {
      compositeCandidates.push({ root, snap, feedSlots, sharedDemands });
    }
  }

  // Resolve and validate all shared feed demands across composite candidates
  // (and already-barred composites); only accept a candidate if every shared
  // feed root it demands exists in storage and agrees with every other
  // composite demanding (or representing) that root.
  for (const cand of compositeCandidates) {
    const requiredSelf = demandCount.get(cand.root);
    if (requiredSelf !== undefined && (requiredSelf === null || !sameHash(requiredSelf, cand.snap.vvHash))) {
      unpinnableFeedRoots.add(cand.root);
    }
    for (const [feedRoot, feedHash] of cand.sharedDemands) {
      recordDemand(feedRoot, feedHash);
    }
  }
  const resolvedByCand = new Map<string, Map<string, AlignBarrierEntry>>();
  let surviving = [...compositeCandidates];
  let pruned = true;
  while (pruned) {
    pruned = false;
    const survivingByRoot = new Map(surviving.map((c) => [c.root, c]));
    const nextSurviving: CompositeCandidate[] = [];
    for (const cand of surviving) {
      let ok = !unpinnableFeedRoots.has(cand.root);
      let resolvedForCand = resolvedByCand.get(cand.root);
      if (resolvedForCand === undefined) {
        resolvedForCand = new Map<string, AlignBarrierEntry>();
        resolvedByCand.set(cand.root, resolvedForCand);
      }
      for (const [feedRoot, feedHash] of cand.sharedDemands) {
        if (!ok) break;
        if (state.alignBarrier.has(feedRoot)) continue;
        if (unpinnableFeedRoots.has(feedRoot)) {
          ok = false;
          break;
        }
        const agreed = demandCount.get(feedRoot);
        if (agreed === null || agreed === undefined || !sameHash(agreed, feedHash)) {
          ok = false;
          break;
        }
        // If `feedRoot` is itself a composite record, verify it survives at the demanded commit.
        if (loadsByRecord.has(feedRoot)) {
          const targetCand = survivingByRoot.get(feedRoot);
          if (targetCand === undefined || !sameHash(targetCand.snap.vvHash, feedHash)) {
            ok = false;
            break;
          }
          continue;
        }
        let resolved = preferredFeedPins.get(feedRoot) ?? resolvedForCand.get(feedRoot);
        if (resolved === undefined) {
          resolved = (await resolvePreferredFeedPin(storage, state.repo, feedRoot, feedHash)) ?? undefined;
          if (resolved === undefined) {
            ok = false;
            break;
          }
        }
        resolvedForCand.set(feedRoot, resolved);
      }
      if (ok) {
        nextSurviving.push(cand);
      } else {
        pruned = true;
        unpinnableFeedRoots.add(cand.root);
        for (const feedRoot of cand.sharedDemands.keys()) unpinnableFeedRoots.add(feedRoot);
      }
    }
    surviving = nextSurviving;
  }
  const acceptedComposites = surviving;
  for (const cand of acceptedComposites) {
    const resolvedForCand = resolvedByCand.get(cand.root);
    if (resolvedForCand !== undefined) {
      for (const [feedRoot, entry] of resolvedForCand) {
        preferredFeedPins.set(feedRoot, entry);
      }
    }
  }

  const mutableState = state as Mutable<DataflowExecutionState>;
  const events: ExecutionEvent[] = [];
  const pinnedRoots: string[] = [];
  const changedPinnedRoots: string[] = [];

  const recordPin = (root: string, snap: AlignBarrierEntry): void => {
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
  };

  for (const cand of acceptedComposites) {
    recordPin(cand.root, cand.snap);
    for (const [loadName, committedFeedVV] of cand.feedSlots) {
      state.loadFeeds.set(loadName, committedFeedVV);
    }
  }

  for (const root of plainRoots) {
    if (state.alignBarrier.has(root) || unpinnableFeedRoots.has(root)) continue;
    const preferred = preferredFeedPins.get(root);
    const snap = preferred ?? await readInputRefSnapshot(storage, state.repo, state.workspace, root);
    if (snap === null) continue;
    recordPin(root, snap);
  }

  const invalidated: string[] = [];
  if (state.alignBarrier.size === 0) {
    return { pinnedRoots, invalidated, events };
  }

  // Reconcile every regular task in runSet that transitively depends on any
  // barred root. Fed load nodes are NEVER invalidated or barred here.
  const barredTasks = findAffectedTasks(
    graph,
    [...state.alignBarrier.keys()].map((path) => ({ path })),
  );
  const changedAffected = changedPinnedRoots.length === 0
    ? new Set<string>()
    : new Set(findAffectedTasks(graph, changedPinnedRoots.map((path) => ({ path }))));
  for (const name of barredTasks) {
    if (runSet !== null && !runSet.has(name)) continue;
    const task = byName.get(name);
    if (!task || task.load.type === 'some') continue;
    const ts = state.tasks.get(name) as Mutable<TaskState> | undefined;
    if (!ts) continue;
    if (ts.status === 'deferred') {
      ts.status = 'pending';
      ts.plan = none;
    } else if (ts.status === 'waiting' && changedAffected.has(name) && !waitsOnDependency(state, graph, name)) {
      ts.status = 'pending';
      ts.plan = none;
    } else if (ts.status === 'completed') {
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
 * Pure check for whether every regular task in `runSet` inside the active
 * barred cone has completed on the pinned barrier version (or reached terminal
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
    const task = byName.get(name);
    if (!task || task.load.type === 'some') continue;
    const ts = state.tasks.get(name);
    if (!ts) continue;
    if (ts.status === 'pending' || ts.status === 'ready') {
      // Match stepIsComplete: a pending/ready task whose dependency is terminal
      // waiting/failed/skipped can never run and does not hold the barrier open.
      const hasUnmetDeps = task.dependsOn.some((dep) => {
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
  if (!task || task.load.type === 'some') return { kind: 'miss' };

  const targetVV = state.alignBarrier.get(conflictPath)?.vvHash ?? state.inputSnapshot.get(conflictPath);
  if (targetVV === undefined) return { kind: 'miss' };

  // Site #1: exclude fed load nodes from outputToTask so composite records
  // stay root inputs and multiple fed loads on one record never collide.
  const outputToTask = new Map(graph.tasks.filter((t) => t.load.type === 'none').map((t) => [t.output, t]));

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

  const overlay = task.load.type === 'some'
    ? options?.overlay
    : (options?.overlay ?? effectiveInputOverlay(state));

  // Resolve input hashes (respecting alignBarrier & pinnedOutputs overlays
  // for regular tasks; fed load nodes resolve their single feed dataset).
  const inputHashes = await dataflowResolveInputHashes(
    storage,
    state.repo,
    state.workspace,
    task,
    overlay,
  );

  // Fed load node: never read a TaskObject or execution cache against the
  // record hash; check target record ref + `$load.<source>` / `$pending`.
  if (task.load.type === 'some') {
    const feedHash = inputHashes[0];
    if (feedHash === undefined || feedHash === null) {
      return { kind: 'waiting', task: taskName, unassigned: [...task.inputs] };
    }
    const recRef = await storage.datasets.read(state.repo, state.workspace, keypathToRefPath(task.output));
    if (!recRef || recRef.type !== 'value') {
      return { kind: 'waiting', task: taskName, unassigned: [task.output] };
    }
    const source = task.load.value.source;
    let cached: PrepareTaskResult['cached'] = null;
    if (!stepTaskForced(state, taskName)) {
      const loadedHash = recRef.value.versions.get(loadSourceSlot(source));
      const pending = pendingSourcesOf(recRef.value.versions);
      if (loadedHash !== undefined && sameHash(loadedHash, feedHash) && !pending.has(source)) {
        cached = {
          outputHash: recRef.value.hash,
          executionId: recRef.value.versions.get(loadExecutionSlot(source)) ?? '',
        };
      }
    }
    return {
      kind: 'prepared',
      task: taskName,
      taskHash: task.hash,
      inputHashes: [feedHash],
      outputPath: task.output,
      cached,
    };
  }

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
  if (task.load.type === 'none') {
    const feedConflict = checkLoadFeedConsistency(state, graph, snap.loadFeeds ?? state.loadFeeds, vvCheck.merged);
    if (feedConflict !== null) {
      return { kind: 'inconsistent', task: taskName, conflictPath: feedConflict };
    }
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
  // Site #3: exclude fed load nodes from producerOf so composite records stay
  // root inputs rather than appearing as a single task's output.
  const producerOf = new Map(graph.tasks.filter((task) => task.load.type === 'none').map((task) => [task.output, task.name] as const));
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
  loadCommitHash?: string,
  loadParentCommitHash?: string,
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
  // For fed load nodes (`task.load.type === 'some'`), NEVER overwrite the
  // composite record's root VV with `feedVV`: record `feedVV` in
  // `state.loadFeeds` and, when a new commit landed on an unbarred record,
  // advance the record's own root snapshot & VV to `loadCommitHash`.
  const graph = getGraph(state);
  const task = graph.tasks.find(t => t.name === taskName);
  const isFedLoad = task?.load.type === 'some';
  let recordedVV: VersionVector | undefined;
  let loadRecordAdvanced = false;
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
    if (isFedLoad) {
      if (!state.alignBarrier.has(task.output)) {
        state.loadFeeds.set(taskName, recordedVV);
        if (loadCommitHash !== undefined) {
          const prevCommit = state.inputSnapshot.get(task.output);
          const canAdvance = prevCommit === undefined
            || loadParentCommitHash === undefined
            || sameHash(prevCommit, loadParentCommitHash);
          if (canAdvance && (prevCommit === undefined || !sameHash(prevCommit, loadCommitHash))) {
            state.inputSnapshot.set(task.output, loadCommitHash);
            state.versionVectors.set(task.output, inputVersionVector(task.output, loadCommitHash));
            loadRecordAdvanced = true;
          }
        }
      }
    } else {
      state.versionVectors.set(task.output, recordedVV);
    }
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
  if (task && isFedLoad) {
    // Wake deferred/waiting downstream tasks (including downstream fed loads on
    // chained composites) reading `.records.<rec>` on both real commits and
    // content-identical no-ops that advance `loadFeeds`, and invalidate completed
    // readers whose recorded `.records.<rec>` hash disagrees with the new commit.
    const downstream = findAffectedTasks(graph, [{ path: task.output }]);
    const byName = new Map(graph.tasks.map((t) => [t.name, t]));
    for (const depName of downstream) {
      if (depName === taskName) continue;
      const depTask = byName.get(depName);
      if (!depTask) continue;
      const ts = state.tasks.get(depName) as Mutable<TaskState> | undefined;
      if (!ts) continue;
      if (ts.status === 'deferred') {
        ts.status = 'pending';
      } else if (ts.status === 'waiting' && !waitsOnDependency(state, graph, depName)) {
        ts.status = 'pending';
      } else if (ts.status === 'completed' && loadRecordAdvanced && loadCommitHash !== undefined) {
        const depVV = depTask.load.type === 'some'
          ? state.loadFeeds.get(depName)
          : state.versionVectors.get(depTask.output);
        const depHash = depVV?.get(task.output);
        if (depHash === undefined || !sameHash(depHash, loadCommitHash)) {
          const invEvent = resetCompletedTask(state, depName, `upstream '${taskName}' committed new record state`);
          if (invEvent !== null) {
            invalidated.push(depName);
            invalidationEvents.push(invEvent);
          }
        }
      }
    }
  } else if (task && recordedVV !== undefined && recordedVV.size > 0) {
    const downstream = findAffectedTasks(graph, [{ path: task.output }]);
    const byName = new Map(graph.tasks.map((t) => [t.name, t]));
    for (const depName of downstream) {
      const depTask = byName.get(depName);
      if (!depTask) continue;
      const ts = state.tasks.get(depName);
      if (ts?.status !== 'completed') continue;
      const depVV = depTask.load.type === 'some'
        ? state.loadFeeds.get(depName)
        : state.versionVectors.get(depTask.output);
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
 * @param execution - Optional execution identity (recorded on failure for workspace-scoped logs)
 * @returns Result with tasks to skip and event
 */
export function stepTaskFailed(
  state: DataflowExecutionState,
  taskName: string,
  error: string | undefined,
  exitCode: number | undefined,
  duration: number,
  execution?: { inputsHash: string; executionId: string },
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
  if (execution !== undefined) {
    taskState.execution = some(execution);
  }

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
