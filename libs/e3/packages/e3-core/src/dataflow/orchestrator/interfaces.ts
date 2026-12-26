/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Orchestrator interface for dataflow execution.
 *
 * Abstracts the execution loop, enabling:
 * - LocalOrchestrator: In-process async loop with mutex
 * - StepFunctionsOrchestrator: AWS Step Functions state machine (in e3-aws)
 */

import type { ExecutionOwner, LoopProgress, PartitionProgress, SplitProgress, StageUnit, UnitWait } from '@elaraai/e3-types';
import type { StorageBackend, LockHandle } from '../../storage/interfaces.js';
import type { TaskRunner, UnitRequeue } from '../../execution/interfaces.js';
import type { DataflowExecutionState, ExecutionEvent, FinalizeResult } from '../types.js';

/**
 * Handle to a running dataflow execution.
 */
export interface ExecutionHandle {
  /** The run's id, a UUIDv7: its execution state's, and its run record's */
  readonly id: string;
  /** Repository identifier */
  readonly repo: string;
  /** Workspace name */
  readonly workspace: string;
}

/**
 * Status of a dataflow execution (summary view).
 */
export interface ExecutionStatus {
  /** The run's id, a UUIDv7 */
  id: string;
  /** Current state */
  state: 'running' | 'completed' | 'failed' | 'cancelled';
  /** Tasks that have completed successfully */
  completed: string[];
  /** Tasks currently running */
  running: string[];
  /** Tasks waiting to run: those not yet launched, deferred, or left waiting
   *  on an unassigned input */
  pending: string[];
  /** Tasks that failed */
  failed: string[];
  /** Tasks skipped due to upstream failure */
  skipped: string[];
  /** Error message if state is 'failed' */
  error?: string;
  /** Start time */
  startedAt: Date;
  /** Completion time */
  completedAt?: Date;
  /** The tasks and units waiting for room in the runner's budget, as the
   *  runner reports them, while the run is in flight: nothing stores a wait,
   *  so a run read back from its state has none */
  waiting: UnitWait[];
  /** Each split task's progress through its stage, while the run is in
   *  flight; nothing stores it */
  splits: SplitProgress[];
  /** Each loop's progress through its steps, while the run is in flight;
   *  nothing stores it. Absent from an orchestrator that reports none. */
  loops?: LoopProgress[];
}

/**
 * What an orchestrator holds in memory of a run in flight, which nothing
 * stores: the tasks and units waiting for room in the runner's budget, each
 * split task's progress through its stage, and each loop's through its steps.
 */
export interface ExecutionProgress {
  /** The tasks and units waiting for room, as the runner reports them */
  waiting: UnitWait[];
  /** Each split task's progress through its stage */
  splits: SplitProgress[];
  /** Each loop's progress through its steps, as its runner last reported it.
   *  Absent from an orchestrator that reports none, whose poll then names no
   *  loop. */
  loops?: LoopProgress[];
}

/**
 * Options for starting a dataflow execution.
 */
export interface OrchestratorStartOptions {
  /**
   * The tasks the run re-executes even where the cache holds their results:
   * `true` for every task — under a filter, the filter's task — the names of
   * the tasks, or `false` for none (default). A named task is forced each time
   * the run launches it, and its dependents re-run when its output changes. A
   * start naming a task the graph does not have, or one the filter's run set
   * leaves out, is refused before anything runs.
   */
  force?: boolean | readonly string[];
  /** One task's exact name: the run runs it and its dependency closure */
  filter?: string;
  /**
   * Pass `-v` to each task's runner (known runtimes only) so it prints
   * timing/perf to stderr (captured into the task's logs). A runtime
   * collaborator like {@link signal}/callbacks — supplied fresh per run and
   * never persisted, so it has no effect on the task hash or caching.
   */
  verbose?: boolean;
  /** AbortSignal for cancellation */
  signal?: AbortSignal;
  /** External lock handle (if caller manages locking) */
  lock?: LockHandle;
  /** External shared tasks lock (`TASKS_LOCK`) acquired ahead of `lock` under the L1 -> L2 -> L3 hierarchy */
  tasksLock?: LockHandle;
  /** Task runner for executing individual tasks */
  runner?: TaskRunner;
  /**
   * The tasks and units the loop keeps in flight (default four): what is
   * ready, of which the runner decides what runs. A caller whose runner holds
   * a budget of cores sets it to them; a remote backend sets its own. A
   * runtime setting like {@link signal}: never persisted, and a positive
   * integer.
   */
  width?: number;
  /**
   * The owner a split task's own execution is recorded under while the loop
   * drives its stages, which run in this process whatever runs the units:
   * unless given, the owner the orchestrator's host names — this process, for
   * the root entry's `LocalOrchestrator`. `null` records none, whose execution
   * is never repaired as interrupted — what a host passes when no other process
   * can check its liveness, as a cloud function's. A runtime setting like
   * {@link signal}: never persisted.
   */
  owner?: ExecutionOwner | null;
  /**
   * How each stage of a split task starts (default `measure`): one unit alone,
   * and the rest once it has settled; or, with `estimate`, every unit at once,
   * each reserving an estimate (`ExecuteOptions.firstWave`). A host opts in
   * where its runner stops a unit that outgrows its share: the root entry's
   * `LocalOrchestrator` takes what the run's runner says
   * (`TaskRunner.firstWave`). A runtime setting like {@link signal}: never
   * persisted.
   */
  firstWave?: 'measure' | 'estimate';
  /** Callback when a task starts */
  onTaskStart?: (name: string) => void;
  /** Callback when a task completes */
  onTaskComplete?: (result: TaskCompletedCallback) => void;
  /** Called as each unit of a split task (a piece, or a merge of their
   *  outputs) starts, and as it succeeds. Callback-only progress: the
   *  execution state records a split task's stages, not each unit. */
  onPartitionProgress?: (taskName: string, progress: PartitionProgress) => void;
  /** Called when a unit of a split task was stopped — by the budget's guard,
   *  or its cgroup's cap — and runs again, as the loop records it in the
   *  run's events. */
  onUnitRequeued?: (taskName: string, unit: StageUnit, requeue: UnitRequeue) => void;
  /** Callback for task stdout */
  onStdout?: (taskName: string, data: string) => void;
  /** Callback for task stderr */
  onStderr?: (taskName: string, data: string) => void;
  /** Called when a root input dataset changes during execution */
  onInputChanged?: (path: string, previousHash: string, newHash: string) => void;
  /** Called when a task is invalidated for re-execution */
  onTaskInvalidated?: (taskName: string, reason: string) => void;
  /** Called when a task is deferred due to inconsistent input versions */
  onTaskDeferred?: (taskName: string, conflictPath: string) => void;
  /**
   * Called when a task is left waiting on an unassigned input — one nothing
   * has set, or a record whose first state is not yet committed — and once
   * for each of its dependents, which wait with it, naming the inputs each
   * waits on as keypaths. The run goes on without them: they run once the
   * input is assigned, in this run if that happens while it is in flight,
   * else in the next.
   */
  onTaskWaiting?: (taskName: string, inputs: string[]) => void;
  /**
   * Called when a task's runner hands it back (`TaskResult.handedBack`): it
   * could not run it where it runs, for a reason that is not the task's. The
   * task waits, with no failure, and its dependents wait with it, each told
   * of through {@link onTaskWaiting}; the run goes on without them.
   */
  onTaskHandedBack?: (taskName: string, reason: string) => void;
  /**
   * Polled by the execution loop (before each launch and each wait).
   * Return true to checkpoint: the loop stops launching, resets in-flight
   * tasks to pending, persists the state (still 'running'), releases locks,
   * and resolves wait() with `{ yielded: true }`. Continue the execution
   * later with resume(). Used by bounded-lifetime hosts (e.g. a Lambda
   * approaching its time limit); requires a state store to be useful.
   */
  shouldYield?: () => boolean;
}

/**
 * Options for resuming a yielded (or crashed) execution.
 *
 * Execution config (force, filter) comes from the persisted state and cannot
 * be changed, so a run that yields forces the same tasks once resumed; runtime
 * collaborators (runner, width, callbacks, signal, shouldYield) are provided
 * fresh by the resuming host. The run keeps its
 * one id, the execution state's, so its record continues across a yield.
 */
export type ResumeOptions = OrchestratorStartOptions;

/**
 * Callback data for task completion.
 */
export interface TaskCompletedCallback {
  /** Task name */
  name: string;
  /** Whether the task was cached */
  cached: boolean;
  /** Final state — `cancelled` when e3 stopped the task because the run was
   *  aborted; the task goes back to pending */
  state: 'success' | 'failed' | 'error' | 'skipped' | 'cancelled';
  /** Error message if state is 'error' */
  error?: string;
  /** Exit code if state is 'failed' */
  exitCode?: number;
  /** Duration in milliseconds */
  duration: number;
  /** The execution that settled it, when one did: the one it ran as, or the
   *  one the cache served it from */
  executionId?: string;
  /** Where its time went, as the host that ran it says it: a rack's phases
   *  (`TaskResult.timing`); absent for a task that ran here */
  timing?: string;
}

/**
 * Interface for dataflow orchestration.
 *
 * Orchestrators manage the execution loop, calling step functions in sequence
 * and handling concurrency, cancellation, and state persistence.
 */
export interface DataflowOrchestrator {
  /**
   * Start a dataflow execution.
   *
   * Acquires the workspace lock (if not provided) and begins execution.
   * Returns immediately with a handle that can be used to monitor progress.
   *
   * @param storage - Storage backend
   * @param repo - Repository identifier
   * @param workspace - Workspace name
   * @param options - Execution options
   * @returns Execution handle
   *
   * @throws {WorkspaceNotFoundError} If workspace doesn't exist
   * @throws {WorkspaceNotDeployedError} If workspace has no package deployed
   * @throws {WorkspaceLockError} If workspace is locked by another process
   * @throws {RangeError} If `options.width` is not a positive integer
   */
  start(
    storage: StorageBackend,
    repo: string,
    workspace: string,
    options?: OrchestratorStartOptions
  ): Promise<ExecutionHandle>;

  /**
   * Resume an execution that yielded (see OrchestratorStartOptions.shouldYield)
   * or whose host died mid-run. Reads the persisted state, resets any tasks
   * stranded in_progress back to pending (their finished work is recovered
   * via the execution cache), re-acquires locks, and continues the loop.
   *
   * Optional: only orchestrators with a state store can support it.
   *
   * @param storage - Storage backend
   * @param repo - Repository identifier
   * @param workspace - Workspace name
   * @param executionId - The run's id, which its persisted execution carries
   * @param options - Runtime options (runner, callbacks)
   * @returns Execution handle (same id as the original execution)
   *
   * @throws {DataflowError} If there is no state store, the execution is
   *   unknown, or its status is not 'running'
   * @throws {WorkspaceLockError} If workspace is locked by another process
   * @throws {RangeError} If `options.width` is not a positive integer
   */
  resume?(
    storage: StorageBackend,
    repo: string,
    workspace: string,
    executionId: string,
    options?: ResumeOptions
  ): Promise<ExecutionHandle>;

  /**
   * Wait for a dataflow execution to complete.
   *
   * Blocks until the execution completes (success, failure, or cancellation).
   *
   * @param handle - Execution handle from start()
   * @returns Final result
   */
  wait(handle: ExecutionHandle): Promise<FinalizeResult>;

  /**
   * Get the current status of a dataflow execution.
   *
   * @param handle - Execution handle from start()
   * @returns Current status
   */
  getStatus(handle: ExecutionHandle): Promise<ExecutionStatus>;

  /**
   * Get what the orchestrator holds in memory of a run it runs: its waits
   * for room, its split tasks' progress and its loops'.
   *
   * @remarks
   * A poll of the run serves them beside the run's state, which the poll reads
   * from the state store. Nothing stores them, so a run the orchestrator does
   * not hold — one another process or another instance runs, or one that has
   * ended — has none, and the orchestrator reads nothing to say so.
   *
   * @param handle - The run's handle
   * @returns Its waits, its split tasks' progress and its loops', or none of
   *   any for a run the orchestrator does not hold
   */
  getProgress(handle: ExecutionHandle): Promise<ExecutionProgress>;

  /**
   * Cancel a running dataflow execution.
   *
   * Running tasks will be terminated, and the execution ends `cancelled`. An
   * orchestrator whose run stops where it runs answers once the run has
   * ended, as a local one does. One whose run's tasks run in other processes
   * or machines may answer once the cancel is recorded: the run's summary then
   * says a cancel is requested (`cancelRequested`), so its poll answers it
   * `stopping`, until it has stopped.
   *
   * @param handle - Execution handle from start()
   */
  cancel(handle: ExecutionHandle): Promise<void>;

  /**
   * Get events for a dataflow execution since a given sequence number.
   *
   * Used for polling/watching execution progress.
   *
   * @param handle - Execution handle from start()
   * @param sinceSeq - Only return events with seq > sinceSeq
   * @returns Array of events in sequence order
   */
  getEvents(handle: ExecutionHandle, sinceSeq: number): Promise<ExecutionEvent[]>;
}

/**
 * Convert execution state to status summary.
 */
export function stateToStatus(state: DataflowExecutionState): ExecutionStatus {
  const completed: string[] = [];
  const running: string[] = [];
  const pending: string[] = [];
  const failed: string[] = [];
  const skipped: string[] = [];

  for (const [name, taskState] of state.tasks) {
    switch (taskState.status) {
      case 'completed':
        completed.push(name);
        break;
      case 'in_progress':
        running.push(name);
        break;
      case 'pending':
      case 'ready':
      case 'deferred':
      case 'waiting':
        pending.push(name);
        break;
      case 'failed':
        failed.push(name);
        break;
      case 'skipped':
        skipped.push(name);
        break;
    }
  }

  // Get error value (handle Option type)
  const errorValue = state.error.type === 'some' ? state.error.value : undefined;

  // Get completedAt value (handle Option type)
  const completedAtValue = state.completedAt.type === 'some' ? state.completedAt.value : undefined;

  return {
    id: state.id,
    state: state.status as 'running' | 'completed' | 'failed' | 'cancelled',
    completed,
    running,
    pending,
    failed,
    skipped,
    error: errorValue,
    startedAt: state.startedAt,
    completedAt: completedAtValue,
    waiting: [],
    splits: [],
  };
}
