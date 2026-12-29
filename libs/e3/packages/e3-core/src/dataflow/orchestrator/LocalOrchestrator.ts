/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Local in-process dataflow orchestrator.
 *
 * Executes dataflow using an async loop with step functions.
 * This is the default orchestrator for CLI and local API server usage.
 *
 * Supports reactive execution: after each task completes, checks for
 * root input changes. If inputs changed, affected tasks are invalidated
 * and re-executed. Version vector consistency checks defer tasks whose
 * inputs have conflicting provenance (diamond dependency protection).
 *
 * It runs wherever its host does: a run's tasks go to the runner its start
 * names, or else to its host's ({@link LocalOrchestratorHost}), and a split
 * task's own execution is recorded under the owner its host names. The root
 * entry of `@elaraai/e3-core` exports it with this process as its host
 * (`execution/local-orchestrator.ts`): tasks run locally, owned by this
 * process.
 */

import { decodeBeast2For, encodeBeast2For, equalFor, IntegerType, lessFor, none, some, StringType, variant } from '@elaraai/east';
import type {
  DataflowRun, ExecutionOwner, LoopProgress, StageUnit, TaskExecutionRecord, Structure, TaskObject, UnitWait, VersionVector, WorkspaceState,
} from '@elaraai/e3-types';
import { WorkspaceRecordType, decodePackageObject, decodeTaskObject } from '@elaraai/e3-types';
import type { StorageBackend, LockHandle } from '../../storage/interfaces.js';
import { acquireRunningWork } from '../../running-work.js';
import type {
  ExpectedPeakWatch, MutationResult, MutationSpec, SplitScope, SplitUnit, TaskExecuteOptions, TaskResult, TaskRunner,
} from '../../execution/interfaces.js';
import type { ExecutionResult } from '../../execution/cache.js';
import { SplitTask, isSplitTask, type ThrownUnit } from '../../execution/engine.js';
import { WorkspaceConflictError, WorkspaceLockError, DataflowAbortedError, DataflowError, DataflowSupersededError, checkName } from '../../errors.js';
import { findAffectedTasks, type TaskExecutionResult } from '../../dataflow.js';
import { inputVersionVector, mergeVersionVectors } from '../../dataset-refs.js';
import {
  recordAdvanceLoadFeed,
  recordLoad,
  type RecordLoadOutcome,
} from '../../record-load.js';
import { inputsHash, resolveLoadExecutionById } from '../../executions.js';
import { workspaceFindLoadTask } from '../../tasks.js';
import { uuidv7 } from '../../uuid.js';
import type {
  DataflowOrchestrator,
  ExecutionHandle,
  ExecutionProgress,
  ExecutionStatus,
  OrchestratorStartOptions,
  ResumeOptions,
} from './interfaces.js';
import { stateToStatus } from './interfaces.js';
import type { ExecutionStateStore, ExecutionStatusDetails, StateUpdateOptions, StateWriteOutcome } from '../state-store/interfaces.js';
import { cloneExecutionState } from '../state-store/clone.js';
import type {
  DataflowExecutionState,
  DataflowLoad,
  ExecutionEvent,
  FinalizeResult,
  PrepareTaskResult,
  TaskState,
} from '../types.js';
import {
  ALIGN_BARRIER_THRESHOLD,
  stepInitialize,
  stepGetReady,
  stepPrepareTaskAtomic,
  stepTryForwardCache,
  stepEngageAlignBarrier,
  stepFlushAndClearAlignBarrier,
  stepHasUnbarredAncestorRoot,
  stepIsFedLoadHeldByBarrier,
  stepTaskStarted,
  stepTaskSplit,
  stepTaskMergeStarted,
  stepTaskMergeCompleted,
  stepUnitRequeued,
  stepTaskCompleted,
  stepTaskFailed,
  stepTasksSkipped,
  stepTasksWaiting,
  stepIsComplete,
  stepFinalize,
  stepCancel,
  stepYield,
  stepApplyTreeUpdate,
  stepDetectInputChanges,
  stepInvalidateTasks,
  stepCheckVersionConsistency,
  stepTaskResultStale,
  stepGetRunSet,
  stepTaskForced,
  waitingTasks,
  type PrepareTaskAtomicSnapshot,
} from '../steps.js';
import type { Mutable } from '../types.js';

const intLess = lessFor(IntegerType);
const sameHash = equalFor(StringType);

/** The tasks and units the loop keeps in flight unless its caller sets a
 *  width. */
const DEFAULT_LOOP_WIDTH = 4;

/** Refuses a width the loop could never launch under: it would report a run
 *  it cannot start as stuck. */
function checkWidth(width: number | undefined): void {
  if (width !== undefined && !(Number.isInteger(width) && width >= 1)) {
    throw new RangeError(`width must be a positive integer, got ${width}`);
  }
}

// =============================================================================
// Async Mutex for State Mutations
// =============================================================================

/**
 * Simple async mutex to serialize state mutations.
 *
 * When multiple tasks complete concurrently, their `.then()` callbacks
 * mutate shared DataflowExecutionState. Between `await` points
 * (stepApplyTreeUpdate, handleInputChanges), another callback can run
 * and corrupt counters/version vectors. This mutex ensures only one
 * state mutation runs at a time while task execution itself runs in parallel.
 */
class AsyncMutex {
  private queue: Array<() => void> = [];
  private locked = false;

  /**
   * Acquire the mutex, execute the callback, then release.
   * If the mutex is already held, waits until it's available.
   */
  async runExclusive<T>(fn: () => T): Promise<Awaited<T>> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.locked) {
        this.locked = true;
        resolve();
      } else {
        this.queue.push(resolve);
      }
    });
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) {
      next();
    } else {
      this.locked = false;
    }
  }
}

// =============================================================================
// The Run's Writer
// =============================================================================

/**
 * A write of a run's state: a snapshot of it as it stands, carrying the events
 * the run added since its last write, which the run's state then holds no
 * more. An event, once added, is never changed, so the write takes them over
 * rather than copy them, and carries none written before: the store keeps a
 * run's events apart from its state.
 *
 * @param state - The run's state, which the loop goes on changing
 * @returns The write
 */
function takeWrite(state: DataflowExecutionState): DataflowExecutionState {
  const events = state.events;
  (state as Mutable<DataflowExecutionState>).events = [];
  return { ...cloneExecutionState(state), events };
}

/**
 * A run's one writer of its state: every write of the run goes through it, and
 * reaches the store a write at a time, in the order the writes were made.
 *
 * @remarks
 * A write is a snapshot of the state as it stood when the write was made, so a
 * write waiting its turn carries that state, however the loop changes its own
 * meanwhile, and the events the run added since the write before it
 * ({@link takeWrite}), which the store appends to the run's. The store never
 * has two of the run's writes at once, which a store that moves a run's state
 * by compare-and-set would refuse as another process's.
 *
 * Once the store takes a write otherwise than applying it — `dropped`, the run
 * having ended, or `refused`, another process having moved it on — the writer
 * writes nothing more: every later write answers that outcome unwritten, and
 * `onStop` hears it once.
 */
class RunWriter {
  /** Settles once every write made so far has landed, or failed. */
  private tail: Promise<unknown> = Promise.resolve();
  /** The outcome that stopped the writer, once a write was not applied. */
  private stopped: 'dropped' | 'refused' | null = null;

  /**
   * @param store - The store the run's state is kept in
   * @param onStop - Hears the outcome that stopped the writer, once
   */
  constructor(
    private readonly store: ExecutionStateStore,
    private readonly onStop: (outcome: 'dropped' | 'refused') => void,
  ) {}

  /**
   * Writes the run's whole state, as it stands now.
   *
   * @param state - The run's state, which the loop may change as soon as this
   *   returns
   * @returns How the store took it
   */
  write(state: DataflowExecutionState, options?: StateUpdateOptions): Promise<StateWriteOutcome> {
    const snapshot = takeWrite(state);
    return this.enqueue(() => this.store.update(snapshot, options));
  }

  /**
   * Writes an already-cloned candidate state (e.g. a tentative terminal state
   * guarded by `expectedWake`) without mutating live state.
   */
  writeSnapshot(snapshot: DataflowExecutionState, options?: StateUpdateOptions): Promise<StateWriteOutcome> {
    return this.enqueue(() => this.store.update(snapshot, options));
  }

  /**
   * Sets the run's status, over the state the writes before this one left.
   *
   * @param repo - Repository identifier
   * @param workspace - Workspace name
   * @param id - The run's id
   * @param status - Its status
   * @param details - Its error and summary
   * @returns How the store took it
   */
  writeStatus(
    repo: string,
    workspace: string,
    id: string,
    status: 'running' | 'completed' | 'failed' | 'cancelled',
    details: ExecutionStatusDetails,
  ): Promise<StateWriteOutcome> {
    return this.enqueue(() => this.store.updateStatus(repo, workspace, id, status, details));
  }

  /** Applies a write once every write before it has settled. */
  private enqueue(apply: () => Promise<StateWriteOutcome>): Promise<StateWriteOutcome> {
    const written = this.tail.then(async (): Promise<StateWriteOutcome> => {
      if (this.stopped !== null) return this.stopped;
      const outcome = await apply();
      if (outcome === 'dropped' || outcome === 'refused') {
        this.stopped = outcome;
        this.onStop(outcome);
      }
      return outcome;
    });
    // A write that failed fails itself alone: the next one still goes.
    this.tail = written.catch(() => {});
    return written;
  }
}

/**
 * How a task's execution ended, as the loop completes it.
 */
interface TaskOutcome {
  state: 'success' | 'failed' | 'error';
  cached: boolean;
  outputHash?: string;
  executionId: string;
  exitCode?: number;
  error?: string;
  cancelled?: boolean;
  duration: number;
  peakBytes?: number;
  /** Where its time went, as the host that ran it says it (`TaskResult.timing`) */
  timing?: string;
  /** Why its runner could not run it where it runs (`TaskResult.handedBack`):
   *  no failure of the task's */
  handedBack?: string;
}

/** A split task's execution, as the loop completes it. */
/**
 * How long a result's work took, in whole ms: as the host that ran it
 * measured it (`TaskResult.durationMs`), or by the loop's own clock.
 */
function durationOf(result: { readonly durationMs?: number }, startTime: number): number {
  return result.durationMs === undefined ? Date.now() - startTime : Math.max(0, Math.round(result.durationMs));
}

function outcomeOf(result: ExecutionResult, startTime: number): TaskOutcome {
  return {
    state: result.state,
    cached: result.cached,
    outputHash: result.outputHash ?? undefined,
    executionId: result.executionId,
    exitCode: result.exitCode ?? undefined,
    error: result.error ?? undefined,
    cancelled: result.cancelled,
    duration: durationOf(result, startTime),
    ...(result.peakBytes !== undefined && { peakBytes: result.peakBytes }),
    ...(result.timing !== undefined && { timing: result.timing }),
    ...(result.handedBack !== undefined && { handedBack: result.handedBack }),
  };
}

/**
 * A task split into pieces while the loop runs its units beside every other
 * task's: the stage in progress, and where its units are.
 */
interface SplitRun {
  /** The task's stages. */
  readonly split: SplitTask;
  /** The task as it was prepared: its hash, inputs and output. */
  readonly prepared: PrepareTaskResult;
  /** The merged version vector the task was launched with. */
  readonly launchVV: VersionVector;
  /** When the task was launched. */
  readonly startTime: number;
  /** The stage's next unit to launch. */
  next: number;
  /** The stage's units in flight. */
  inFlight: number;
  /** Set once a unit of the stage failed or threw: the stage launches no
   *  more, and ends when its units in flight have settled. */
  stopped: boolean;
  /** Each unit's result, as it settles. */
  results: (ExecutionResult | undefined)[];
  /** The units whose runner threw. */
  thrown: ThrownUnit[];
  /** Distinct unit runs launched in this stage, by unit inputs hash: duplicate
   *  items in an Array passed to `e3.forEach` coalesce onto one run. */
  unitRuns: Map<string, Promise<ExecutionResult>>;
}

/**
 * Internal state for a running execution.
 */
interface RunningExecution {
  state: DataflowExecutionState;
  /** L1 shared tasks lock (`TASKS_LOCK`) held for the run's lifetime */
  tasksLock: LockHandle | null;
  externalTasksLock: boolean;
  /** L3 exclusive dataflow lock (`${workspace}#dataflow`) */
  lock: LockHandle;
  /** L2 shared workspace lock (allows concurrent set/mutate operations) */
  sharedLock: LockHandle | null;
  externalLock: boolean;
  options: OrchestratorStartOptions;
  aborted: boolean;
  /** The run's abort: fired by the caller's signal or by cancel(), and passed
   *  to every task execution, so a cancelled run stops its running tasks */
  abortController: AbortController;
  /** Set when a yield checkpoint has been taken — suppresses further persists */
  yielded: boolean;
  /** Set as the run's end is recorded — completed, failed or cancelled — or
   *  as the store stops taking its writes: nothing the run persists after it
   *  is written */
  ended: boolean;
  /** Set right before the loop's `finally` releases locks so late-resolving
   *  background promises (e.g. `SplitTask.open()` after yield) never write
   *  to storage unlocked. */
  locksReleased: boolean;
  /** The run's one writer of its state; `null` when the orchestrator keeps no
   *  state store */
  writer: RunWriter | null;
  /** Why the store stopped taking the run's writes — `dropped`, another
   *  process having ended the run, or `refused`, another having moved it on —
   *  or `null` while it takes them */
  stoppedBy: 'dropped' | 'refused' | null;
  /**
   * Yield result, resolved into completionPromise from the loop's `finally`
   * (after locks are released) so a caller awaiting wait() can resume()
   * immediately without racing the lock release.
   */
  yieldResult?: FinalizeResult;
  /** What is in flight, each counting against the loop's width: a task by
   *  its name, a split task's planning by its name, and each of its units by
   *  a key of its own */
  runningTasks: Map<string, Promise<void>>;
  /** Split tasks in progress, by name, in the order they started */
  splits: Map<string, SplitRun>;
  /** Each loop in flight, by name, and how far it is through its steps, as
   *  its runner last reported it. Kept only while the loop runs: nothing
   *  stores it. */
  loops: Map<string, LoopProgress>;
  /** The tasks and units waiting for room in the runner's budget, by the key
   *  each is tracked under in runningTasks. A wait matters only while it
   *  lasts, so nothing stores it. */
  waiting: Map<string, UnitWait>;
  /** The next key a split task's unit takes in runningTasks */
  unitSeq: number;
  /** Set once a task has failed: the loop launches no more tasks */
  hasFailure: boolean;
  /** The workspace's package structure, read once for the execution */
  structure: Structure | null;
  /** Mutex to serialize state mutations from concurrent task completions */
  mutex: AsyncMutex;
  /** Task execution records for DataflowRun */
  taskExecutions: Map<string, TaskExecutionRecord>;
  /** Cleanup function to remove abort listener on normal completion */
  abortCleanup?: () => void;
  completionPromise: Promise<FinalizeResult>;
  resolveCompletion: (result: FinalizeResult) => void;
  rejectCompletion: (error: Error) => void;
}

/**
 * What a {@link LocalOrchestrator} takes from the host it runs in: the runner
 * a run's tasks go to when its start names none, and the owner a split task's
 * own execution is recorded under when its start names none.
 *
 * @remarks
 * The root entry of `@elaraai/e3-core` gives its `LocalOrchestrator` this
 * process as its host: tasks run on this machine (`taskExecute`,
 * `taskExecuteUnit`, `taskExecuteMutation`), and this process owns a split
 * task's execution. A host
 * with no processes of its own to run tasks in — a browser, say — gives
 * neither, and each run names its runner.
 */
export interface LocalOrchestratorHost {
  /** Runs a task, or one unit of a split task, when a run's start names no
   *  runner: on this host, reporting the execution as the execution cache
   *  records it. */
  readonly runner?: {
    /**
     * Executes a task.
     *
     * @param storage - Storage backend
     * @param repo - Repository identifier
     * @param taskHash - Hash of the task object
     * @param inputHashes - The task's input hashes
     * @param options - The run's options for the task
     * @returns The task's execution
     */
    execute(storage: StorageBackend, repo: string, taskHash: string, inputHashes: string[], options: TaskExecuteOptions): Promise<ExecutionResult>;
    /**
     * Executes one unit of a split task.
     *
     * @param storage - Storage backend
     * @param repo - Repository identifier
     * @param taskHash - Hash of the task object
     * @param unit - The unit
     * @param options - The run's options for the unit
     * @returns The unit's execution
     */
    executeUnit(storage: StorageBackend, repo: string, taskHash: string, unit: SplitUnit, options: TaskExecuteOptions): Promise<ExecutionResult>;
    /**
     * Runs a program and applies the delta it emits, as a fed load of a
     * composite record does (see `TaskRunner.executeMutation`).
     *
     * @param storage - Storage backend
     * @param repo - Repository identifier
     * @param spec - The program, its inputs, and what its delta is applied to
     * @param options - The run's options for the launch
     * @returns The program's execution, and how its delta was applied
     */
    executeMutation(storage: StorageBackend, repo: string, spec: MutationSpec, options: TaskExecuteOptions): Promise<MutationResult>;
  };
  /**
   * The owner a split task's own execution is recorded under when a run's
   * start names none (see {@link OrchestratorStartOptions.owner}). Absent, it
   * is recorded under none.
   */
  owner?(): Promise<ExecutionOwner | null>;
}

/**
 * Local orchestrator for in-process dataflow execution.
 *
 * @remarks
 * - Uses step functions for each operation
 * - Per-dataset ref writes are atomic and independent (no mutex needed)
 * - Supports AbortSignal for cancellation
 * - Persists state through the provided state store, as each run's one
 *   writer: a write at a time, in the order they were made, each a snapshot of
 *   the state when made. A cancel writes the run's end whole, as its last word.
 *   A run whose write the store drops, another process having ended it, stops
 *   what it runs; one whose write the store refuses, another process having
 *   moved it on, leaves what it launched to that process — its runners hear
 *   why they are stopped, a split task is left mid-stage and no completion is
 *   applied. Either launches and writes nothing more, and fails no task.
 * - Reactive: detects input changes after each task, invalidates and
 *   re-executes affected tasks until fixpoint
 * - Runs a run's tasks on the runner its start names, or else on its host's
 *   ({@link LocalOrchestratorHost})
 * - Checks the workspace's name before a start or a resume takes a lock: a
 *   name no workspace can have is refused as an `InvalidNameError` of a
 *   workspace, never as a lock's name, and `main#dataflow` never reads as
 *   locked while main's dataflow runs
 */
export class LocalOrchestrator implements DataflowOrchestrator {
  private executions = new Map<string, RunningExecution>();

  /**
   * Create a new LocalOrchestrator.
   *
   * @param stateStore - Optional state store for persistence.
   *   If not provided, state is only kept in memory.
   * @param host - The runner a run's tasks go to when its start names none,
   *   and the owner of a split task's own execution. Without a runner, every
   *   run's start must name one.
   */
  constructor(
    private readonly stateStore?: ExecutionStateStore,
    private readonly host: LocalOrchestratorHost = {},
  ) {}

  /**
   * Acquire the run's locks in strict L1 -> L2 -> L3 hierarchy order:
   * L1 `TASKS_LOCK` (shared) -> L2 `workspace` (shared) -> L3 `workspace#dataflow` (exclusive).
   * Releases acquired locks LIFO on any refusal or error.
   */
  private async acquireRunLocks(
    storage: StorageBackend,
    repo: string,
    workspace: string,
    options: OrchestratorStartOptions,
  ): Promise<{
    tasksLock: LockHandle;
    externalTasksLock: boolean;
    sharedLock: LockHandle;
    externalLock: boolean;
    dataflowLock: LockHandle;
  }> {
    const externalTasksLock = options.tasksLock !== undefined;
    const externalLock = options.lock !== undefined;
    let tasksLock: LockHandle | null = null;
    let sharedLock: LockHandle | null = null;
    let dataflowLock: LockHandle | null = null;

    try {
      // L1: TASKS_LOCK (shared) — acquired strictly before L2 unless caller passed one
      tasksLock = externalTasksLock
        ? options.tasksLock!
        : await acquireRunningWork(storage, repo);

      // L2: workspace (shared) — coexists with concurrent e3 set / recordMutate
      if (externalLock) {
        sharedLock = options.lock!;
      } else {
        sharedLock = await storage.locks.acquire(repo, workspace, variant('dataflow', null), { mode: 'shared' });
        if (!sharedLock) {
          throw new WorkspaceLockError(workspace);
        }
      }

      // L3: workspace#dataflow (exclusive) — prevents concurrent dataflow starts
      dataflowLock = await storage.locks.acquire(repo, `${workspace}#dataflow`, variant('dataflow', null));
      if (!dataflowLock) {
        throw new WorkspaceLockError(workspace);
      }

      return { tasksLock, externalTasksLock, sharedLock, externalLock, dataflowLock };
    } catch (err) {
      // Release acquired locks in reverse (LIFO) order
      try {
        try {
          if (dataflowLock !== null) await dataflowLock.release();
        } finally {
          if (!externalLock && sharedLock !== null) await sharedLock.release();
        }
      } finally {
        if (!externalTasksLock && tasksLock !== null) await tasksLock.release();
      }
      throw err;
    }
  }

  async start(
    storage: StorageBackend,
    repo: string,
    workspace: string,
    options: OrchestratorStartOptions = {}
  ): Promise<ExecutionHandle> {
    checkWidth(options.width);
    this.checkRunner(options);
    // The name is checked as a workspace's before a lock is taken: a lock's
    // name may hold the `#` and `~` no workspace's may, so `main#dataflow`
    // would otherwise take main's dataflow lock as its own workspace's.
    checkName('workspace', workspace);

    const { tasksLock, externalTasksLock, sharedLock, externalLock, dataflowLock } =
      await this.acquireRunLocks(storage, repo, workspace, options);

    try {
      // Holding `${workspace}#dataflow` exclusively proves no previous run is
      // still live. Mark any stale 'running' summary (from a prior crash or
      // abandoned yield) terminally failed BEFORE stepInitialize so no
      // concurrent POST /dataflow can falsely hand off to it during startup.
      if (this.stateStore) {
        const prior = await this.stateStore.readLatestSummary(repo, workspace);
        if (prior !== null && prior.status === 'running') {
          await this.stateStore.updateStatus(repo, workspace, prior.id, 'failed', {
            error: 'superseded after crash',
          });
        }
      }

      // The run's one id: its execution state's, and its run record's.
      const { state, readyTasks: _ } = await stepInitialize(
        storage,
        repo,
        workspace,
        uuidv7(),
        {
          force: options.force,
          filter: options.filter,
        }
      );

      // Persist initial state, and its events, which the run's state then
      // holds no more
      if (this.stateStore) {
        await this.stateStore.create(takeWrite(state));
      }

      return this.beginExecution(storage, repo, state, {
        tasksLock,
        externalTasksLock,
        dataflowLock,
        sharedLock,
        externalLock,
        options,
        taskExecutions: new Map(),
      });
    } catch (err) {
      // Release locks LIFO on initialization failure: L3 -> L2 -> L1
      try {
        try {
          await dataflowLock.release();
        } finally {
          if (!externalLock) await sharedLock.release();
        }
      } finally {
        if (!externalTasksLock) await tasksLock.release();
      }
      throw err;
    }
  }

  /**
   * Resume an execution that yielded (shouldYield checkpoint) or whose host
   * died mid-run. See DataflowOrchestrator.resume.
   */
  async resume(
    storage: StorageBackend,
    repo: string,
    workspace: string,
    executionId: string,
    options: ResumeOptions = {}
  ): Promise<ExecutionHandle> {
    if (!this.stateStore) {
      throw new DataflowError('Cannot resume: orchestrator has no state store');
    }
    checkWidth(options.width);
    this.checkRunner(options);
    // The name is checked before a lock is taken, as start() checks it.
    checkName('workspace', workspace);

    const { tasksLock, externalTasksLock, sharedLock, externalLock, dataflowLock } =
      await this.acquireRunLocks(storage, repo, workspace, options);

    try {
      const state = await this.stateStore.read(repo, workspace, executionId);
      if (!state) {
        throw new DataflowError(`Execution ${executionId} not found for workspace '${workspace}'`);
      }
      if (state.status !== 'running') {
        throw new DataflowError(
          `Cannot resume execution ${executionId}: status is '${state.status}', expected 'running'`
        );
      }

      // Crash recovery: tasks stranded in_progress by a dead host are reset
      // to pending (a clean yield already did this — then it's a no-op).
      // Work they actually finished is recovered via the execution cache.
      // The write is the resumed run's first: one the store does not take
      // leaves nothing to resume.
      stepYield(state);
      const resumed = await this.stateStore.update(takeWrite(state));
      if (resumed !== 'applied') {
        throw new DataflowError(
          `Cannot resume execution ${executionId}: ${resumed === 'dropped' ? 'it has ended' : 'another process has moved it on'}`
        );
      }

      // Re-seed DataflowRun task executions for already-completed tasks so
      // the final run record covers the whole execution, not just this
      // incarnation: each names the execution its task completed with. Output
      // VVs come from the persisted version vectors.
      const taskExecutions = new Map<string, TaskExecutionRecord>();
      const graph = state.graph.type === 'some' ? state.graph.value : null;
      if (graph) {
        for (const task of graph.tasks) {
          const ts = state.tasks.get(task.name);
          if (ts && ts.status === 'completed' && ts.execution.type === 'some') {
            let taskHash = task.hash;
            if (task.load.type === 'some') {
              const loadTask = await workspaceFindLoadTask(storage, repo, workspace, task.name);
              if (loadTask !== null) {
                let matchedHash: string | null = null;
                if (ts.execution.value.executionId !== '') {
                  for (const candHash of loadTask.allTaskHashes) {
                    const st = await storage.refs.executionGet(repo, candHash, ts.execution.value.inputsHash, ts.execution.value.executionId);
                    if (st !== null) {
                      matchedHash = candHash;
                      break;
                    }
                  }
                }
                taskHash = matchedHash ?? loadTask.stage1.taskHash;
              }
            }
            const outputVersions = task.load.type === 'some'
              ? new Map(state.loadFeeds.get(task.name) ?? [])
              : new Map(state.versionVectors.get(task.output) ?? []);
            taskExecutions.set(task.name, {
              executionId: ts.execution.value.executionId,
              taskHash,
              inputsHash: ts.execution.value.inputsHash,
              cached: ts.cached.type === 'some' ? ts.cached.value : false,
              outputVersions,
              executionCount: 1n,
            });
          }
        }
      }

      return this.beginExecution(storage, repo, state, {
        tasksLock,
        externalTasksLock,
        dataflowLock,
        sharedLock,
        externalLock,
        options,
        taskExecutions,
      });
    } catch (err) {
      try {
        try {
          await dataflowLock.release();
        } finally {
          if (!externalLock) await sharedLock.release();
        }
      } finally {
        if (!externalTasksLock) await tasksLock.release();
      }
      throw err;
    }
  }

  /**
   * Shared tail of start() and resume(): register the RunningExecution,
   * wire the abort listener, and kick off the loop (non-blocking).
   */
  private beginExecution(
    storage: StorageBackend,
    repo: string,
    state: DataflowExecutionState,
    init: {
      tasksLock: LockHandle | null;
      externalTasksLock: boolean;
      dataflowLock: LockHandle;
      sharedLock: LockHandle | null;
      externalLock: boolean;
      options: OrchestratorStartOptions;
      taskExecutions: Map<string, TaskExecutionRecord>;
    }
  ): ExecutionHandle {
    const { options } = init;
    const workspace = state.workspace;
    const executionId = state.id;

    // Create completion promise
    let resolveCompletion!: (result: FinalizeResult) => void;
    let rejectCompletion!: (error: Error) => void;
    const completionPromise = new Promise<FinalizeResult>((resolve, reject) => {
      resolveCompletion = resolve;
      rejectCompletion = reject;
    });
    // The run is this orchestrator's, and so is its end: how it ended is in
    // its state, which a poll reads, and a caller that starts a run and never
    // waits on it — a server's route — leaves no rejection unhandled. wait()
    // still rejects with the run's error.
    completionPromise.catch(() => {});

    // Create running execution state
    const execution: RunningExecution = {
      state,
      tasksLock: init.tasksLock,
      externalTasksLock: init.externalTasksLock,
      lock: init.dataflowLock,
      sharedLock: init.sharedLock,
      externalLock: init.externalLock,
      options,
      aborted: false,
      abortController: new AbortController(),
      yielded: false,
      ended: false,
      locksReleased: false,
      writer: null,
      stoppedBy: null,
      runningTasks: new Map(),
      splits: new Map(),
      loops: new Map(),
      waiting: new Map(),
      unitSeq: 0,
      hasFailure: false,
      structure: null,
      mutex: new AsyncMutex(),
      taskExecutions: init.taskExecutions,
      completionPromise,
      resolveCompletion,
      rejectCompletion,
    };

    // Every write of the run's state goes through its one writer.
    if (this.stateStore) {
      execution.writer = new RunWriter(this.stateStore, (outcome) => this.stopped(execution, outcome));
    }

    const key = this.executionKey(repo, workspace, executionId);
    this.executions.set(key, execution);

    // Listen for abort signal to persist cancellation immediately. The run's
    // own abort follows it.
    if (options.signal?.aborted) {
      execution.abortController.abort();
    } else if (options.signal) {
      const onAbort = () => {
        execution.aborted = true;
        execution.abortController.abort();
        void this.endCancelled(execution, 'Execution was cancelled').catch(() => { /* ignore errors during shutdown */ });
      };
      options.signal.addEventListener('abort', onAbort, { once: true });
      execution.abortCleanup = () => options.signal!.removeEventListener('abort', onAbort);
    }

    // Start the execution loop (non-blocking)
    this.runExecutionLoop(storage, repo, execution).catch(err => {
      rejectCompletion(err);
    });

    return { id: executionId, repo, workspace };
  }

  async wait(handle: ExecutionHandle): Promise<FinalizeResult> {
    const key = this.executionKey(handle.repo, handle.workspace, handle.id);
    const execution = this.executions.get(key);

    if (!execution) {
      throw new Error(`Execution ${handle.id} not found for workspace '${handle.workspace}'`);
    }

    return execution.completionPromise;
  }

  async getStatus(handle: ExecutionHandle): Promise<ExecutionStatus> {
    const key = this.executionKey(handle.repo, handle.workspace, handle.id);
    const execution = this.executions.get(key);

    if (!execution) {
      // Try to read from state store
      if (this.stateStore) {
        const state = await this.stateStore.read(handle.repo, handle.workspace, handle.id);
        if (state) {
          return stateToStatus(state);
        }
      }
      throw new Error(`Execution ${handle.id} not found for workspace '${handle.workspace}'`);
    }

    return { ...stateToStatus(execution.state), ...this.progressOf(execution) };
  }

  /** What this orchestrator holds of a run it runs; none for any other, of
   *  which it reads nothing. */
  getProgress(handle: ExecutionHandle): Promise<ExecutionProgress> {
    const execution = this.executions.get(this.executionKey(handle.repo, handle.workspace, handle.id));
    return Promise.resolve(execution === undefined ? { waiting: [], splits: [], loops: [] } : this.progressOf(execution));
  }

  /** A run's waits for room, its split tasks' progress and its loops', as the
   *  loop holds them. */
  private progressOf(execution: RunningExecution): ExecutionProgress {
    return {
      loops: [...execution.loops.values()],
      waiting: [...execution.waiting.values()],
      splits: [...execution.splits].map(([task, run]) => {
        const { merge, units } = run.split.stage;
        return {
          task,
          merge: merge === null ? none : some({ level: BigInt(merge.level), levels: BigInt(merge.levels) }),
          done: BigInt(run.results.filter((result) => result?.state === 'success').length),
          units: BigInt(units.length),
        };
      }),
    };
  }

  async cancel(handle: ExecutionHandle): Promise<void> {
    const key = this.executionKey(handle.repo, handle.workspace, handle.id);
    const execution = this.executions.get(key);

    if (!execution) {
      throw new Error(`Execution ${handle.id} not found for workspace '${handle.workspace}'`);
    }

    execution.aborted = true;
    // Stops the running tasks too.
    execution.abortController.abort();
    await this.endCancelled(execution, 'Execution was cancelled');
  }

  async getEvents(handle: ExecutionHandle, sinceSeq: number): Promise<ExecutionEvent[]> {
    if (!this.stateStore) {
      return [];
    }
    return this.stateStore.getEventsSince(handle.repo, handle.workspace, handle.id, sinceSeq);
  }

  /**
   * Main execution loop with reactive fixpoint.
   *
   * After each task completes, checks for input changes and invalidates
   * affected tasks. Uses version vector consistency checks to defer tasks
   * whose inputs have conflicting provenance. Execution continues until
   * fixpoint (no more ready, running, or deferred tasks).
   */
  private async runExecutionLoop(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution
  ): Promise<void> {
    const { state, options } = execution;

    // Resolved into completionPromise from the `finally`, AFTER locks are
    // released — never inline on the success path. A bounded-lifetime host
    // (e.g. a cloud orchestrator Lambda) returns as soon as `wait()` resolves,
    // and its environment then freezes; resolving before the (awaited) lock
    // release in the finally lets the host return — and freeze — with the
    // release still in flight, leaking the workspace lock. The yield path
    // already resolves from the finally for the same reason.
    let completionResult: FinalizeResult | undefined;

    // The workspace's deployed state, which the run's record names: read
    // first, and kept for however the run ends.
    let wsState: WorkspaceState | null = null;

    try {
      // Read workspace state for DataflowRun recording
      const wsData = await storage.refs.workspaceRead(repo, state.workspace);
      const wsRecord = wsData === null ? null : decodeBeast2For(WorkspaceRecordType)(wsData);
      wsState = wsRecord?.type === 'some' ? wsRecord.value : null;

      // Cache structure for the entire execution (immutable during execution)
      const structure = wsState ? await this.readStructure(storage, repo, wsState.packageHash) : null;
      execution.structure = structure;

      // Write initial DataflowRun record
      if (wsState) {
        const initialRun: DataflowRun = {
          runId: state.id,
          workspaceName: state.workspace,
          packageRef: `${wsState.packageName}@${wsState.packageVersion}`,
          startedAt: state.startedAt,
          completedAt: none,
          status: variant('running', {}),
          inputVersions: new Map(state.inputSnapshot),
          outputVersions: none,
          taskExecutions: new Map(),
          summary: {
            total: BigInt(state.tasks.size),
            completed: 0n,
            cached: 0n,
            failed: 0n,
            skipped: 0n,
            reexecuted: 0n,
          },
        };
        await storage.refs.dataflowRunWrite(repo, state.workspace, initialRun);
      }

      // Check for the run's abort (the caller's signal or cancel())
      const checkAborted = () => {
        if (execution.abortController.signal.aborted && !execution.aborted) {
          execution.aborted = true;
        }
        return execution.aborted;
      };

      // Finalize result captured inside the wake-guarded finalize path
      let finalizedResult: FinalizeResult | undefined;

      const isDepsCompleted = (name: string): boolean => {
        const g = state.graph.type === 'some' ? state.graph.value : null;
        const t = g?.tasks.find((each) => each.name === name);
        return t !== undefined && t.dependsOn.every((dep) => state.tasks.get(dep)?.status === 'completed');
      };

      const notifyBarrierEvents = (events: readonly ExecutionEvent[]): void => {
        for (const evt of events) {
          if (evt.type === 'task_invalidated') {
            options.onTaskInvalidated?.(evt.value.task, evt.value.reason);
          } else if (evt.type === 'input_changed') {
            options.onInputChanged?.(evt.value.path, evt.value.previousHash, evt.value.newHash);
          }
        }
      };

      // Adopt a forward root feed hash read during Phase 2 for a fed load node
      // into `state.inputSnapshot` if `state.inputSnapshot` has not moved since
      // Phase 1, preventing cold-start `root_moved` starvation under continuous edits.
      const adoptFedRootIfMoved = (
        feedPath: string | undefined,
        launchedVV: VersionVector,
        p1Snap: PrepareTaskAtomicSnapshot | undefined,
      ): void => {
        if (feedPath === undefined || p1Snap === undefined) return;
        if (state.taskOutputPaths.includes(feedPath) || state.alignBarrier.has(feedPath)) return;
        const launchedHash = launchedVV.get(feedPath);
        if (launchedHash === undefined) return;
        const p1Hash = p1Snap.inputSnapshot.get(feedPath);
        const curHash = state.inputSnapshot.get(feedPath);
        if (curHash !== p1Hash) return;
        if (curHash !== undefined && sameHash(curHash, launchedHash)) return;
        const mutableState = state as Mutable<DataflowExecutionState>;
        state.inputSnapshot.set(feedPath, launchedHash);
        state.versionVectors.set(feedPath, inputVersionVector(feedPath, launchedHash));
        mutableState.eventSeq = state.eventSeq + 1n;
        const chgEvt: ExecutionEvent = variant('input_changed', {
          seq: mutableState.eventSeq,
          timestamp: new Date(),
          path: feedPath,
          previousHash: curHash ?? '',
          newHash: launchedHash,
        });
        (mutableState.events as ExecutionEvent[]).push(chgEvt);
        options.onInputChanged?.(feedPath, curHash ?? '', launchedHash);
        const { invalidated, events: invEvts } = stepInvalidateTasks(state, [{ path: feedPath }]);
        mutableState.reexecuted = state.reexecuted + BigInt(invalidated.length);
        notifyBarrierEvents(invEvts);
      };

      while (true) {
        // Check if we're done (no in-flight tasks/units and all tasks terminal)
        if (execution.runningTasks.size === 0 && stepIsComplete(state)) {
          if (!execution.hasFailure && !checkAborted()) {
            let shouldContinue = false;
            await execution.mutex.runExclusive(async () => {
              if (execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;

              // Because stepIsComplete(state) holds, every task in runSet is
              // terminal or permanently blocked on unmet deps: flush any
              // pinned outputs (recovering ABA reverts) and force-clear any
              // remaining alignment barrier BEFORE the final input scan so
              // barred root edits can never be hidden from finalization.
              if (state.alignBarrier.size > 0 || state.pinnedOutputs.size > 0) {
                await stepFlushAndClearAlignBarrier(storage, state, { force: true });
                if (execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;
                await this.handleInputChanges(storage, state, options, structure);
                if (execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;
                if (!stepIsComplete(state)) {
                  await this.persistState(execution, state);
                  shouldContinue = true;
                  return;
                }
              }

              // Read durable wake counter BEFORE the final input scan so any edit
              // or POST /dataflow handed-start arriving after the scan bumps wakeGen.
              const guardWake = this.stateStore !== undefined && state.filter.type === 'none';
              const expectedWake = guardWake
                ? await this.stateStore!.readWake(repo, state.workspace)
                : undefined;
              if (execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;

              // Final scan catches crash-before-wake edits committed without wake().
              await this.handleInputChanges(storage, state, options, structure);
              if (execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;
              if (!stepIsComplete(state)) {
                await this.persistState(execution, state);
                shouldContinue = true;
                return;
              }

              // Flush pending live events before cloning the candidate terminal state
              // so live state stays 'running' with clean events on 'wake_changed'.
              if (execution.writer !== null && state.events.length > 0) {
                await execution.writer.write(state);
                if (execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;
              }

              const candidate = cloneExecutionState(state);
              const { result } = stepFinalize(candidate);

              if (execution.writer !== null) {
                const outcome = await execution.writer.writeSnapshot(
                  candidate,
                  expectedWake !== undefined ? { expectedWake } : undefined,
                );
                if (outcome === 'wake_changed') {
                  // A concurrent edit or handed-start woke this run: keep live state
                  // 'running', discard the candidate, re-scan, and continue the loop.
                  if (execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;
                  await this.handleInputChanges(storage, state, options, structure);
                  if (!stepIsComplete(state)) {
                    await this.persistState(execution, state);
                  }
                  shouldContinue = true;
                  return;
                }
              }

              if (execution.stoppedBy === null) {
                const mutableState = state as Mutable<DataflowExecutionState>;
                mutableState.status = candidate.status;
                mutableState.completedAt = candidate.completedAt;
                mutableState.eventSeq = candidate.eventSeq;
                state.alignBarrier.clear();
                state.pinnedOutputs.clear();
                mutableState.alignStalls = 0n;
                execution.ended = true;
                finalizedResult = result;
              }
            });
            if (shouldContinue) continue;
          }
          break;
        }

        // Get ready tasks
        const readyTasks = stepGetReady(state);

        // Track whether any task was completed synchronously (via cache hit)
        // or state changed synchronously (barrier/waiting/invalidation) in this iteration.
        let hadSyncCompletion = false;

        // The loop keeps `width` tasks and units in flight; the runner
        // decides which of them spawn.
        const width = options.width ?? DEFAULT_LOOP_WIDTH;

        // The units of split tasks in progress launch first, in the order the
        // tasks started, each counting against the width as a task does. A
        // stage's first unit launches alone, to measure the stage's peak, and
        // the rest once it has settled — unless the stage started with an
        // estimate (`firstWave`), when all may launch. A split task in progress finishes, as
        // a running task does, even once another task has failed; nothing
        // starts once the run is aborted.
        for (const [taskName, run] of execution.splits) {
          while (
            !checkAborted() &&
            execution.runningTasks.size < width &&
            !run.stopped &&
            run.next < run.split.stage.units.length &&
            (run.inFlight === 0 || !run.split.measuring)
          ) {
            this.launchUnit(storage, repo, execution, taskName, run);
          }
        }

        // Launch tasks up to the width if no failure and not aborted
        while (
          !execution.hasFailure &&
          !checkAborted() &&
          readyTasks.length > 0 &&
          execution.runningTasks.size < width
        ) {
          const taskName = readyTasks.shift()!;

          // Phase 1 (under mutex): check eligibility and VV consistency, attempting
          // strictly forward-only cache resolution before deferring or engaging alignBarrier.
          let canPrepare = false;
          let phase1Snapshot: PrepareTaskAtomicSnapshot | undefined;
          await execution.mutex.runExclusive(async () => {
            if (execution.hasFailure || checkAborted() || execution.yielded || execution.ended || execution.stoppedBy !== null) {
              return;
            }
            const taskState = state.tasks.get(taskName);
            if (
              !taskState ||
              (taskState.status !== 'pending' && taskState.status !== 'ready') ||
              !isDepsCompleted(taskName) ||
              execution.runningTasks.has(taskName) ||
              execution.splits.has(taskName)
            ) {
              return;
            }

            const graphTask = state.graph.type === 'some'
              ? state.graph.value.tasks.find((each) => each.name === taskName)
              : undefined;
            const maxForwardProbes = graphTask?.inputs.length ?? 0;

            let vvCheck = stepCheckVersionConsistency(state, taskName);
            for (let probe = 0; !vvCheck.consistent && probe < maxForwardProbes; probe++) {
              // Strictly forward-only diamond cache probe (§5.1.2): advance lagging
              // upstream from latest cache hit without ever computing backwards.
              const forward = await stepTryForwardCache(storage, state, taskName, vvCheck.conflictPath);
              if (execution.hasFailure || checkAborted() || execution.yielded || execution.ended || execution.stoppedBy !== null) {
                return;
              }
              if (forward.kind !== 'hit') break;
              hadSyncCompletion = true;
              await stepApplyTreeUpdate(
                storage, repo, state.workspace,
                forward.outputPath, forward.outputHash, forward.outputVV,
                { state },
              );
              const { invalidationEvents } = stepTaskCompleted(
                state,
                forward.producer,
                forward.outputHash,
                true,
                0,
                { inputsHash: forward.inputsHash, executionId: forward.executionId },
                undefined,
                forward.outputVV,
              );
              const existingPrev = execution.taskExecutions.get(forward.producer);
              execution.taskExecutions.set(forward.producer, {
                executionId: forward.executionId,
                taskHash: forward.taskHash,
                inputsHash: forward.inputsHash,
                cached: true,
                outputVersions: new Map(forward.outputVV),
                executionCount: (existingPrev?.executionCount ?? 0n) + 1n,
              });
              options.onTaskComplete?.({
                name: forward.producer,
                cached: true,
                state: 'success',
                duration: 0,
                executionId: forward.executionId,
              });
              notifyBarrierEvents(invalidationEvents);
              await stepFlushAndClearAlignBarrier(storage, state);
              await this.persistState(execution, state);
              if (execution.hasFailure || checkAborted() || execution.yielded || execution.ended || execution.stoppedBy !== null) {
                return;
              }
              if ((taskState.status !== 'pending' && taskState.status !== 'ready') || !isDepsCompleted(taskName)) {
                return;
              }
              vvCheck = stepCheckVersionConsistency(state, taskName);
            }

            if (!vvCheck.consistent) {
              await this.deferAndMaybeEngageBarrier(storage, execution, taskName, vvCheck.conflictPath);
              hadSyncCompletion = true;
              return;
            }

            phase1Snapshot = {
              alignBarrier: new Map(state.alignBarrier),
              pinnedOutputs: new Map(state.pinnedOutputs),
              inputSnapshot: new Map(state.inputSnapshot),
              versionVectors: new Map(state.versionVectors),
              loadFeeds: new Map(state.loadFeeds),
            };
            canPrepare = true;
          });

          if (!canPrepare) continue;

          const graphTaskDef = state.graph.type === 'some'
            ? state.graph.value.tasks.find((each) => each.name === taskName)
            : undefined;
          const loadSpec = graphTaskDef?.load.type === 'some' ? graphTaskDef.load.value : null;

          // Phase 2 (outside mutex): atomic ref snapshot + index resolution + cache check
          // using the frozen Phase 1 snapshot so concurrent completions cannot tear reads.
          const prepared = await stepPrepareTaskAtomic(storage, state, taskName, {
            snapshot: phase1Snapshot,
          });

          if (prepared.kind === 'root_moved') {
            hadSyncCompletion = true;
            await execution.mutex.runExclusive(async () => {
              if (execution.hasFailure || execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;
              await this.handleInputChanges(storage, state, options, structure);
              await this.persistState(execution, state);
            });
            continue;
          }

          if (prepared.kind === 'inconsistent') {
            hadSyncCompletion = true;
            await execution.mutex.runExclusive(async () => {
              if (execution.hasFailure || execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;
              await this.handleInputChanges(storage, state, options, structure);
              const ts = state.tasks.get(taskName);
              if (!ts || (ts.status !== 'pending' && ts.status !== 'ready') || !isDepsCompleted(taskName)) {
                await this.persistState(execution, state);
                return;
              }
              const recheck = stepCheckVersionConsistency(state, taskName);
              const conflict = recheck.consistent ? prepared.conflictPath : recheck.conflictPath;
              await this.deferAndMaybeEngageBarrier(storage, execution, taskName, conflict);
            });
            continue;
          }

          // An input of it is unassigned: the task waits for it, and its
          // dependents with it, and the run goes on without them. Their
          // statuses may have ended the run: the top of the loop checks.
          if (prepared.kind === 'waiting') {
            hadSyncCompletion = true;
            await execution.mutex.runExclusive(async () => {
              if (execution.hasFailure || execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;
              const ts = state.tasks.get(taskName);
              if (!ts || (ts.status !== 'pending' && ts.status !== 'ready') || !isDepsCompleted(taskName)) return;
              const { waiting } = stepTasksWaiting(state, taskName, prepared.unassigned);
              if (await stepFlushAndClearAlignBarrier(storage, state)) {
                await this.handleInputChanges(storage, state, options, structure);
              }
              await this.persistState(execution, state);
              for (const each of waiting) options.onTaskWaiting?.(each.task, each.inputs);
            });
            continue;
          }

          // Check cache
          const cached = prepared.cached;
          if (cached !== null) {
            hadSyncCompletion = true;
            let served = { inputsHash: inputsHash(prepared.inputHashes), executionId: cached.executionId };
            let cachedLoadTaskHash = prepared.taskHash;
            let resolvedCachedLoad = false;
            if (loadSpec !== null) {
              const loadTask = await workspaceFindLoadTask(storage, repo, state.workspace, taskName);
              if (loadTask !== null) {
                cachedLoadTaskHash = loadTask.stage1.taskHash;
                if (cached.executionId !== '') {
                  const found = await resolveLoadExecutionById(storage, repo, loadTask.allTaskHashes, cached.executionId);
                  if (found !== null) {
                    cachedLoadTaskHash = found.taskHash;
                    served = { inputsHash: found.inputsHash, executionId: found.executionId };
                    resolvedCachedLoad = true;
                  }
                }
              }
            }
            await execution.mutex.runExclusive(async () => {
              if (execution.hasFailure || execution.stoppedBy !== null || execution.yielded || execution.ended || checkAborted()) return;
              const ts = state.tasks.get(taskName);
              if (
                !ts ||
                (ts.status !== 'pending' && ts.status !== 'ready') ||
                !isDepsCompleted(taskName) ||
                execution.runningTasks.has(taskName) ||
                execution.splits.has(taskName)
              ) {
                return;
              }
              // Re-check alignBarrier for fed loads under mutex to close Phase-1-to-Phase-2 race.
              if (loadSpec !== null && stepIsFedLoadHeldByBarrier(state, taskName)) {
                (ts as Mutable<TaskState>).status = 'pending';
                return;
              }
              if (loadSpec !== null) {
                adoptFedRootIfMoved(graphTaskDef?.inputs[0], prepared.launchVV, phase1Snapshot);
              }
              // An input may have moved while the cache was read: the cached
              // result is then stale, and the task waits for its inputs again
              if (stepTaskResultStale(state, taskName, prepared.launchVV)) {
                (ts as Mutable<TaskState>).status = 'pending';
                return;
              }

              if (loadSpec !== null) {
                // Content-identical fed delivery: never overwrite the composite
                // record ref via stepApplyTreeUpdate; only advance `$load.<src>.feed`
                // if the upstream feed VV moved since the delivery was loaded.
                const feedHash = prepared.inputHashes[0];
                if (feedHash !== undefined) {
                  const advanced = await recordAdvanceLoadFeed(
                    storage,
                    repo,
                    state.workspace,
                    loadSpec.record,
                    loadSpec.source,
                    feedHash,
                    prepared.launchVV,
                    { lock: execution.sharedLock ?? undefined, tasksLock: execution.tasksLock ?? undefined },
                  );
                  if (!advanced) {
                    (ts as Mutable<TaskState>).status = 'pending';
                    return;
                  }
                }
              } else {
                // Write ref with merged VV (monotonicity guard) and update state
                await stepApplyTreeUpdate(
                  storage, repo, state.workspace,
                  prepared.outputPath, cached.outputHash, prepared.launchVV,
                  { state },
                );
              }

              const { invalidationEvents } = stepTaskCompleted(
                state,
                taskName,
                cached.outputHash,
                true,
                0,
                served,
                undefined,
                prepared.launchVV,
              );

              // Track task execution for DataflowRun (for cached fed loads, only
              // record when we resolved the true Stage 1 / delta execution so
              // DataflowRun never stores a fabricated 1-element inputsHash).
              if (loadSpec === null || resolvedCachedLoad) {
                const existingCached = execution.taskExecutions.get(taskName);
                execution.taskExecutions.set(taskName, {
                  ...served,
                  taskHash: cachedLoadTaskHash,
                  cached: true,
                  outputVersions: new Map(prepared.launchVV),
                  executionCount: (existingCached?.executionCount ?? 0n) + 1n,
                });
              }

              // Notify callbacks
              options.onTaskComplete?.({
                name: taskName,
                cached: true,
                state: 'success',
                duration: 0,
                executionId: cached.executionId,
              });
              notifyBarrierEvents(invalidationEvents);

              await stepFlushAndClearAlignBarrier(storage, state);

              // Detect input changes after cached result
              await this.handleInputChanges(storage, state, options, structure);

              // Update state store
              await this.persistState(execution, state);
            });
            continue;
          }

          // Phase 2b (outside mutex): classify split task before marking started
          // so Phase 3 marks started + synchronously starts the runner in one step.
          // Fed load nodes use `recordLoad` directly (prepared.taskHash is a
          // RecordObject hash, never a TaskObject).
          const splitTaskObj = loadSpec !== null ? null : await this.readSplitTask(storage, repo, prepared.taskHash);
          const whole = splitTaskObj !== null && await this.takenWhole(storage, repo, execution, taskName, prepared);

          // Phase 3 (under mutex): re-validate staleness/eligibility, mark started,
          // and persist; then launch synchronously right after so sibling ready
          // tasks enter the next iteration before a fast mock completion settles.
          let launched = false;
          await execution.mutex.runExclusive(async () => {
            if (execution.hasFailure || checkAborted() || execution.yielded || execution.ended || execution.stoppedBy !== null) {
              return;
            }
            const ts = state.tasks.get(taskName);
            if (
              !ts ||
              (ts.status !== 'pending' && ts.status !== 'ready') ||
              !isDepsCompleted(taskName) ||
              execution.runningTasks.has(taskName) ||
              execution.splits.has(taskName)
            ) {
              return;
            }
            if (loadSpec !== null && stepIsFedLoadHeldByBarrier(state, taskName)) {
              (ts as Mutable<TaskState>).status = 'pending';
              return;
            }
            if (loadSpec !== null) {
              adoptFedRootIfMoved(graphTaskDef?.inputs[0], prepared.launchVV, phase1Snapshot);
            }
            if (stepTaskResultStale(state, taskName, prepared.launchVV)) {
              (ts as Mutable<TaskState>).status = 'pending';
              hadSyncCompletion = true;
              return;
            }
            stepTaskStarted(state, taskName);
            await this.persistState(execution, state);
            if (execution.hasFailure || checkAborted() || execution.yielded || execution.ended || execution.stoppedBy !== null) {
              return;
            }
            launched = true;
          });
          if (launched && !execution.hasFailure && !checkAborted() && !execution.yielded && !execution.ended && execution.stoppedBy === null) {
            options.onTaskStart?.(taskName);
            if (loadSpec !== null) {
              this.launchFedLoad(storage, repo, execution, taskName, loadSpec, prepared, prepared.launchVV);
            } else if (splitTaskObj !== null && !whole) {
              this.launchSplit(storage, repo, execution, taskName, prepared, prepared.launchVV, splitTaskObj);
            } else {
              this.launchTask(storage, repo, execution, taskName, prepared, prepared.launchVV, whole);
            }
          }
        }

        // Yield checkpoint: stop here rather than waiting on running tasks —
        // anything they finish is recovered from the execution cache on
        // resume. Skipped on failure/abort: the loop is about to finalize
        // those terminally anyway.
        if (!execution.hasFailure && !checkAborted() && options.shouldYield?.()) {
          await this.checkpointYield(execution);
          // A checkpoint the store did not take is no yield: the run was
          // ended, or moved on, elsewhere.
          if (execution.stoppedBy !== null) await this.endStopped(storage, repo, execution, wsState);
          if (execution.yieldResult !== undefined) return;
          // A concurrent abort/cancel raced ahead of checkpointYield: break to
          // flow through the normal abort path so wait() rejects cleanly.
          break;
        }

        // Wait for at least one task to complete if we can't launch more
        if (execution.runningTasks.size > 0) {
          await Promise.race(execution.runningTasks.values());
        } else if (hadSyncCompletion) {
          // A cached task completed synchronously, which may have made new
          // downstream tasks ready. Continue to re-check at the top of the loop.
          continue;
        } else if (checkAborted() || execution.hasFailure) {
          break;
        } else if (stepGetReady(state).length > 0) {
          continue;
        } else {
          // Idle recovery when nothing is running or ready:
          // 1. If alignBarrier is active and satisfied, flush & clear it first.
          // 2. If deferred tasks remain in runSet, scan inputs and engage alignBarrier.
          // 3. If alignBarrier is still holding tasks with nothing runnable (e.g.
          //    a circular wait between a deferred task and a barred fed load),
          //    force-clear the barrier, un-defer, and re-scan.
          let recovered = false;
          await execution.mutex.runExclusive(async () => {
            if (execution.hasFailure || checkAborted() || execution.yielded || execution.ended || execution.stoppedBy !== null) return;
            if (state.alignBarrier.size > 0 || state.pinnedOutputs.size > 0) {
              const cleared = await stepFlushAndClearAlignBarrier(storage, state);
              if (cleared) {
                await this.handleInputChanges(storage, state, options, structure);
                await this.persistState(execution, state);
                if (stepGetReady(state).length > 0 || stepIsComplete(state)) {
                  recovered = true;
                  return;
                }
              }
            }
            const activeRunSet = stepGetRunSet(state);
            const deferred = [...state.tasks.entries()]
              .filter(([name, ts]) => ts.status === 'deferred' && (activeRunSet === null || activeRunSet.has(name)))
              .map(([name]) => name);
            if (deferred.length > 0) {
              await this.handleInputChanges(storage, state, options, structure);
              if (stepGetReady(state).length > 0) {
                await this.persistState(execution, state);
                recovered = true;
                return;
              }
              const stillDeferred = [...state.tasks.entries()]
                .filter(([name, ts]) => ts.status === 'deferred' && (activeRunSet === null || activeRunSet.has(name)))
                .map(([name]) => name);
              if (stillDeferred.length > 0) {
                const { events: barrierEvts } = await stepEngageAlignBarrier(storage, state, stillDeferred);
                notifyBarrierEvents(barrierEvts);
                await this.persistState(execution, state);
                if (stepGetReady(state).length > 0) {
                  recovered = true;
                  return;
                }
              }
            }
            if (state.alignBarrier.size > 0 || state.pinnedOutputs.size > 0) {
              await stepFlushAndClearAlignBarrier(storage, state, { force: true });
              for (const [name, ts] of state.tasks) {
                if (ts.status === 'deferred' && (activeRunSet === null || activeRunSet.has(name))) {
                  (ts as Mutable<TaskState>).status = 'pending';
                }
              }
              await this.handleInputChanges(storage, state, options, structure);
              await this.persistState(execution, state);
              if (stepGetReady(state).length > 0 || stepIsComplete(state)) {
                recovered = true;
              }
            }
          });
          if (recovered) continue;
          break;
        }
      }

      // A split task the run was aborted before its units could start — its
      // pieces just planned, or its next stage — ends cancelled, as its
      // units in flight would have; unless another process took the run up,
      // which takes the task up too.
      if (checkAborted() && execution.stoppedBy !== 'refused') {
        await this.cancelSplits(storage, repo, execution);
      }

      // Wait for any remaining tasks
      if (execution.runningTasks.size > 0) {
        await Promise.all(execution.runningTasks.values());
      }

      // Check for stuck state: non-terminal tasks remain but none are ready or running.
      // When a filter is active, only its run set (the target and the
      // dependency closure needed to produce it) is relevant — tasks outside it
      // are expected to remain pending.
      const runSet = stepGetRunSet(state);
      const stuckTasks = [...state.tasks.entries()]
        .filter(([name, ts]) => {
          if (ts.status !== 'pending' && ts.status !== 'ready' && ts.status !== 'deferred') {
            return false;
          }
          // Tasks outside the filter's run set staying pending is expected
          if (runSet !== null && !runSet.has(name)) {
            return false;
          }
          return true;
        })
        .map(([name, ts]) => `${name} (${ts.status})`)
        .join(', ');
      if (stuckTasks.length > 0 && !checkAborted() && !execution.hasFailure) {
        throw new DataflowError(`Dataflow stuck: ${stuckTasks}`);
      }

      // Check for abort one final time (never override a durably committed
      // wake-guarded completion, avoiding state-store vs DataflowRun split-brain).
      if (finalizedResult === undefined && checkAborted()) {
        // A run whose writes the store stopped taking was ended, or moved
        // on, elsewhere; any other is cancelled, unless its cancel recorded
        // its end already.
        if (execution.stoppedBy !== null) await this.endStopped(storage, repo, execution, wsState);
        await this.endCancelled(execution, 'Execution was aborted');
        if (execution.stoppedBy !== null) await this.endStopped(storage, repo, execution, wsState);

        // Write cancelled DataflowRun record
        if (wsState) {
          await storage.refs.dataflowRunWrite(repo, state.workspace, this.endedRun(state, wsState, execution, variant('cancelled', {})));
        }

        // Build partial results for abort error
        const partialResults = this.buildPartialResults(state);
        throw new DataflowAbortedError(partialResults);
      }

      // Finalize (if not already finalized through the wake-guarded path above)
      let result: FinalizeResult;
      if (finalizedResult !== undefined) {
        result = finalizedResult;
      } else {
        const finalized = stepFinalize(state);
        result = finalized.result;
        execution.ended = true;
        await execution.writer?.write(state);
      }
      // An end the store did not take is another process's: the run was
      // ended, or moved on, there.
      if (execution.stoppedBy !== null) await this.endStopped(storage, repo, execution, wsState);

      // Write final DataflowRun record
      if (wsState) {
        let finalStatus: DataflowRun['status'];
        if (!result.success) {
          // Find the failed task for the error record
          const failedTaskEntry = [...state.tasks.entries()]
            .find(([, ts]) => ts.status === 'failed');
          const failedTaskName = failedTaskEntry?.[0] ?? 'unknown';
          const failedError = failedTaskEntry?.[1].error.type === 'some'
            ? failedTaskEntry[1].error.value
            : 'Task failed';
          finalStatus = variant('failed', {
            failedTask: failedTaskName,
            error: failedError,
          });
        } else {
          finalStatus = variant('completed', {});
        }

        await storage.refs.dataflowRunWrite(repo, state.workspace, this.endedRun(state, wsState, execution, finalStatus));

        if (result.success) await this.nameCurrentRun(storage, repo, state.workspace, state.id);
      }

      // Defer resolution to the finally (after lock release) — see the
      // completionResult declaration above.
      completionResult = result;
    } catch (err) {
      // A run that was cancelled has recorded its end already, as has one
      // another process ended or moved on, and ends here by rejecting: its
      // abort is what wait() answers.
      if (err instanceof DataflowAbortedError || err instanceof DataflowSupersededError) throw err;

      // An unexpected error escaped the execution loop (e.g. a store refused
      // a read the loop made). The success-path finalization above is skipped,
      // so without this the run's persisted status stays 'running' forever —
      // any client polling it (e.g. a remote `dataflow run` over the API) then
      // hangs until timeout instead of seeing the failure. Persist a terminal
      // 'failed' status so pollers observe the error promptly.
      //
      // What the loop launched is stopped and settled first, as a cancel
      // stops it, while the run still holds its locks: a completion landing
      // after the terminal record would write the run's state back to
      // 'running', and its task's output ref with the locks let go.
      await this.stopLaunched(storage, repo, execution);
      execution.ended = true;
      const failMsg = err instanceof Error ? err.message : String(err);
      await execution.writer
        ?.writeStatus(repo, state.workspace, state.id, 'failed', { error: failMsg })
        .catch(() => { /* best effort — don't mask the original error */ });
      // And so does its record, which would otherwise read 'running' for good
      // — unless the store stopped taking the run's writes, another process
      // having ended it, or moved it on.
      if (wsState !== null && execution.stoppedBy === null) {
        const failedTask = [...state.tasks.entries()].find(([, ts]) => ts.status === 'failed')?.[0] ?? 'unknown';
        await storage.refs
          .dataflowRunWrite(repo, state.workspace, this.endedRun(state, wsState, execution, variant('failed', { failedTask, error: failMsg })))
          .catch(() => { /* best effort — don't mask the original error */ });
      }
      throw err;
    } finally {
      // Remove abort listener to avoid leaking execution object
      execution.abortCleanup?.();
      execution.locksReleased = true;

      // Release locks: L2 (sharedLock) goes first (if we acquired it), then L1
      // (tasksLock), and L3 (dataflowLock / `#dataflow`) goes strictly last so
      // `endedRunHolds` (#1286) covers BOTH L2 and L1 and an immediate post-run
      // `POST /gc` never races a still-held `TASKS_LOCK`.
      try {
        try {
          if (!execution.externalLock && execution.sharedLock) {
            await execution.sharedLock.release();
          }
        } finally {
          if (!execution.externalTasksLock && execution.tasksLock) {
            await execution.tasksLock.release();
          }
        }
      } finally {
        await execution.lock.release();
      }

      // Clean up execution state
      const key = this.executionKey(repo, state.workspace, state.id);
      this.executions.delete(key);

      // Resolve completion (terminal or yield) only after locks are released,
      // so a caller doing `await wait()` then an exclusive op (resume, or a
      // workspace export/deploy) can't race the lock release. The error path
      // rejects via the rethrow below, which also propagates after this finally.
      if (execution.yieldResult) {
        execution.resolveCompletion(execution.yieldResult);
      } else if (completionResult) {
        execution.resolveCompletion(completionResult);
      }
    }
  }

  /**
   * Names a run that succeeded as the workspace's current one, in the record
   * as it stands: where another writer changes the record between the read and
   * the write, a deploy that names another package say, the run is written into
   * what that writer left. A workspace that is gone, or that nothing is
   * deployed to, names none.
   */
  private async nameCurrentRun(storage: StorageBackend, repo: string, workspace: string, runId: string): Promise<void> {
    for (;;) {
      const held = await storage.refs.workspaceRead(repo, workspace);
      const record = held === null ? none : decodeBeast2For(WorkspaceRecordType)(held);
      if (record.type === 'none') return;
      const named = encodeBeast2For(WorkspaceRecordType)(some({ ...record.value, currentRunId: some(runId) }));
      try {
        await storage.refs.workspaceWrite(repo, workspace, named, held);
        return;
      } catch (err) {
        // Refused only where another writer's change landed: read what it left
        if (!(err instanceof WorkspaceConflictError)) throw err;
      }
    }
  }

  /**
   * Ends every split task in progress cancelled, as its units in flight
   * would have: one the run stopped before its units could start — its pieces
   * just planned, or its next stage.
   */
  private async cancelSplits(storage: StorageBackend, repo: string, execution: RunningExecution): Promise<void> {
    for (const [taskName, run] of [...execution.splits]) {
      const cancelled = await run.split.cancel();
      await this.completeTask(storage, repo, execution, taskName, run.prepared, run.launchVV, outcomeOf(cancelled, run.startTime));
      execution.splits.delete(taskName);
    }
  }

  /**
   * Stops what the loop launched, as a cancel does, and waits for it to
   * settle: the run's abort reaches every task and unit in flight, each one's
   * completion lands, and a split task left between stages ends cancelled.
   * Nothing the loop launched still runs, or completes, once this returns.
   *
   * @remarks
   * For a loop that threw: its own error is the run's, so what fails here
   * fails quietly. Each in-flight task and unit already turns its own failure
   * into the task's.
   */
  private async stopLaunched(storage: StorageBackend, repo: string, execution: RunningExecution): Promise<void> {
    execution.abortController.abort();
    await Promise.allSettled(execution.runningTasks.values());
    await this.cancelSplits(storage, repo, execution).catch(() => { /* the loop's error is the run's */ });
  }

  /**
   * Records the run's end as cancelled, once: its tasks in progress back to
   * pending — the run's abort stops them — and the run cancelled, written whole
   * as the run's last word, since nothing written after it is taken. Under the
   * mutex, so no completion is half applied in what is written.
   */
  private async endCancelled(execution: RunningExecution, reason: string): Promise<void> {
    await execution.mutex.runExclusive(async () => {
      if (execution.ended) return;
      execution.ended = true;
      stepYield(execution.state);
      stepCancel(execution.state, reason);
      await execution.writer?.write(execution.state);
    });
  }

  /**
   * Stops a run whose writes the store no longer takes — another process ended
   * it, or moved it on: nothing more of its state is written, and nothing more
   * is launched. The run's abort reaches what runs: as a cancel stops it, for a
   * run another process ended; and, for one another process took up, with a
   * {@link DataflowSupersededError} as its reason, so a runner whose executions
   * that process attaches to may leave them running. The loop then ends it
   * ({@link endStopped}).
   */
  private stopped(execution: RunningExecution, outcome: 'dropped' | 'refused'): void {
    execution.stoppedBy ??= outcome;
    execution.ended = true;
    execution.aborted = true;
    if (outcome === 'refused') execution.abortController.abort(new DataflowSupersededError(execution.state.id));
    else execution.abortController.abort();
  }

  /**
   * Ends a run whose writes the store no longer takes, once what the loop
   * launched has settled, failing no task for it.
   *
   * @remarks
   * A run another process cancelled has what the loop launched stopped as a
   * cancel stops it, and its record ended as its state was, while the record
   * still reads running. A run another process moved on is that process's,
   * and so is what this loop launched: a split task is left mid-stage, its plan
   * rooted, for that process to take up, no completion is applied, and nothing
   * more is written, its record included.
   *
   * @throws {DataflowSupersededError} When another process moved the run on
   * @throws {DataflowAbortedError} When another process ended it
   */
  private async endStopped(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    wsState: WorkspaceState | null
  ): Promise<never> {
    const { state } = execution;
    if (execution.stoppedBy === 'refused') {
      await Promise.allSettled(execution.runningTasks.values());
      for (const [taskName, run] of [...execution.splits]) {
        await run.split.suspend('superseded').catch(() => { /* the task is the other process's to end */ });
        execution.splits.delete(taskName);
      }
      throw new DataflowSupersededError(state.id);
    }
    await this.stopLaunched(storage, repo, execution);
    if (wsState !== null) {
      await this.recordCancelledElsewhere(storage, repo, execution, wsState).catch(() => { /* its end is its state's */ });
    }
    throw new DataflowAbortedError(this.buildPartialResults(state));
  }

  /**
   * Ends the record of a run another process cancelled, as its state says,
   * unless the record has ended already: a run another process completed or
   * failed has its record from that process.
   */
  private async recordCancelledElsewhere(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    wsState: WorkspaceState
  ): Promise<void> {
    const { state } = execution;
    const stored = await this.stateStore?.read(repo, state.workspace, state.id);
    if (stored?.status !== 'cancelled') return;
    const record = await storage.refs.dataflowRunGet(repo, state.workspace, state.id);
    if (record !== null && record.status.type !== 'running') return;
    await storage.refs.dataflowRunWrite(repo, state.workspace, this.endedRun(state, wsState, execution, variant('cancelled', {})));
  }

  /**
   * Take a yield checkpoint: reset in-flight tasks to pending, persist the
   * still-'running' state, and stage the yielded FinalizeResult (resolved
   * from the loop's finally, after locks are released).
   *
   * Runs under the mutex so completion handlers already queued ahead of it
   * land their results first (and ARE included in the checkpoint); handlers
   * settling after it only mutate memory — persistState is suppressed by
   * the yielded flag, keeping the checkpoint as the last persisted word.
   */
  private async checkpointYield(execution: RunningExecution): Promise<void> {
    const { state } = execution;
    let didYield = false;
    await execution.mutex.runExclusive(async () => {
      if (execution.ended || execution.aborted || execution.stoppedBy !== null) return;
      execution.yielded = true;
      didYield = true;
      // A split task in progress is left mid-stage: its state keeps naming
      // the stage's plan, which a resumed run takes up again.
      for (const [taskName, run] of [...execution.splits]) {
        await run.split.suspend();
        execution.splits.delete(taskName);
      }
      stepYield(state);
      await execution.writer?.write(state);
    });
    // A checkpoint the store did not take (or one preempted by cancel/abort)
    // yields nothing: the loop ends the run as cancelled/superseded instead.
    if (!didYield || execution.stoppedBy !== null || execution.ended || execution.aborted) return;
    execution.yieldResult = {
      success: false,
      runId: state.id,
      executed: Number(state.executed),
      cached: Number(state.cached),
      failed: Number(state.failed),
      skipped: Number(state.skipped),
      waiting: waitingTasks(state).length,
      reexecuted: Number(state.reexecuted),
      duration: Date.now() - state.startedAt.getTime(),
      yielded: true,
    };
  }

  /**
   * Defer a task whose inputs have conflicting version vectors, incrementing
   * `alignStalls` and engaging/extending `alignBarrier` once the threshold is
   * reached. Must be called under `execution.mutex`.
   */
  private async deferAndMaybeEngageBarrier(
    storage: StorageBackend,
    execution: RunningExecution,
    taskName: string,
    conflictPath: string,
  ): Promise<void> {
    const { state, options } = execution;
    const ts = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
    if (ts) ts.status = 'deferred';

    const mutableState = state as Mutable<DataflowExecutionState>;
    mutableState.eventSeq = state.eventSeq + 1n;
    const deferEvent: ExecutionEvent = variant('task_deferred', {
      seq: mutableState.eventSeq,
      timestamp: new Date(),
      task: taskName,
      conflictPath,
    });
    (mutableState.events as ExecutionEvent[]).push(deferEvent);
    mutableState.alignStalls = state.alignStalls + 1n;

    options.onTaskDeferred?.(taskName, conflictPath);

    if (!intLess(state.alignStalls, ALIGN_BARRIER_THRESHOLD)) {
      const { events } = await stepEngageAlignBarrier(storage, state, [taskName], [conflictPath]);
      for (const evt of events) {
        if (evt.type === 'task_invalidated') {
          options.onTaskInvalidated?.(evt.value.task, evt.value.reason);
        } else if (evt.type === 'input_changed') {
          options.onInputChanged?.(evt.value.path, evt.value.previousHash, evt.value.newHash);
        }
      }
    }
    await this.persistState(execution, state);
  }

  /**
   * Detect input changes and invalidate affected tasks.
   *
   * Called after each task completion to implement the reactive loop.
   */
  private async handleInputChanges(
    storage: StorageBackend,
    state: DataflowExecutionState,
    options: OrchestratorStartOptions,
    structure: Structure | null
  ): Promise<void> {
    const { changes, events: changeEvents } = await stepDetectInputChanges(storage, state, structure);

    // Notify via callbacks
    for (const evt of changeEvents) {
      if (evt.type === 'input_changed') {
        options.onInputChanged?.(evt.value.path, evt.value.previousHash, evt.value.newHash);
      }
    }

    if (changes.length > 0) {
      const mutableState = state as Mutable<DataflowExecutionState>;
      const runSet = stepGetRunSet(state);
      const graph = state.graph.type === 'some' ? state.graph.value : null;
      // Expand affected paths through any invalidated fed load node's target
      // composite record so continuous feed edits also count toward alignStalls
      // for unconverged regular readers soft-ordered behind that fed load.
      const affectedDirect = graph === null ? [] : findAffectedTasks(graph, changes);
      const affectedLoadTargets = graph === null
        ? []
        : affectedDirect
            .map((name) => graph.tasks.find((t) => t.name === name))
            .filter((t) => t !== undefined && t.load.type === 'some')
            .map((t) => ({ path: t!.output }));
      const affectedExpanded = graph === null || affectedLoadTargets.length === 0
        ? affectedDirect
        : [...new Set([...affectedDirect, ...findAffectedTasks(graph, affectedLoadTargets)])];
      const affectedInRunSet = graph === null
        ? []
        : affectedExpanded.filter((name) => {
            if (runSet !== null && !runSet.has(name)) return false;
            return graph.tasks.find((t) => t.name === name)?.load.type === 'none';
          });
      const hadUnconverged = affectedInRunSet.some((name) => {
        const st = state.tasks.get(name)?.status;
        return st !== 'completed' && st !== 'failed' && st !== 'skipped' && st !== 'waiting';
      });

      const { invalidated, events: invEvents } = stepInvalidateTasks(state, changes);

      // Track re-executions (tasks that were completed and are now invalidated)
      mutableState.reexecuted = state.reexecuted + BigInt(invalidated.length);

      for (const evt of invEvents) {
        if (evt.type === 'task_invalidated') {
          options.onTaskInvalidated?.(evt.value.task, evt.value.reason);
        }
      }

      // Mid-wave invalidation while affected tasks in runSet had not converged
      // counts toward alignStalls so continuous edits on any unbarred root
      // monotonically extend alignBarrier instead of starving a slow task or diamond.
      if (affectedInRunSet.length > 0 && hadUnconverged) {
        mutableState.alignStalls = state.alignStalls + 1n;
        if (!intLess(mutableState.alignStalls, ALIGN_BARRIER_THRESHOLD)) {
          const { events: barrierEvts } = await stepEngageAlignBarrier(
            storage,
            state,
            affectedInRunSet,
            changes.map((c) => c.path),
          );
          for (const evt of barrierEvts) {
            if (evt.type === 'task_invalidated') {
              options.onTaskInvalidated?.(evt.value.task, evt.value.reason);
            } else if (evt.type === 'input_changed') {
              options.onInputChanged?.(evt.value.path, evt.value.previousHash, evt.value.newHash);
            }
          }
        }
      }
    }
  }

  /**
   * Completes a task the loop launched, under the mutex: its output applied
   * and its dependents made ready; or back to pending, when its inputs changed
   * while it ran or the run was aborted; or failed, its dependents skipped.
   */
  private async completeTask(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    taskName: string,
    prepared: PrepareTaskResult,
    launchMergedVV: VersionVector,
    result: TaskOutcome
  ): Promise<void> {
    const { state, options } = execution;
    await execution.mutex.runExclusive(async () => {
      // Never touch state or workspace once yielded or superseded by another process.
      if (execution.stoppedBy === 'refused' || execution.yielded) return;

      if (result.cancelled) {
        // e3 stopped the task because the run was aborted — not the
        // task's failure. It goes back to pending (unless cancel already ended
        // the run), and onTaskComplete still reports the task as cancelled.
        if (!execution.ended) {
          const ts = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
          if (ts) {
            ts.status = 'pending';
            ts.plan = none;
          }
        }

        options.onTaskComplete?.({
          name: taskName,
          cached: false,
          state: 'cancelled',
          duration: result.duration,
        });
        await this.persistState(execution, state);
        return;
      }

      // Never write refs or mutate state once the run has ended, been dropped,
      // or been aborted.
      if (execution.stoppedBy !== null || execution.ended || execution.aborted) return;

      // Handle task completion
      if (result.state === 'success') {
        // A result computed from inputs the run has since moved past is
        // stale: handleInputChanges may have changed a root input while this
        // task was in_progress, or invalidated a task whose output it read
        if (stepTaskResultStale(state, taskName, launchMergedVV)) {
          // Every finished result still lands if it does not regress the
          // workspace (§5.1.1), while the task resets to pending to catch up.
          if (result.outputHash) {
            await stepApplyTreeUpdate(
              storage, repo, state.workspace,
              prepared.outputPath, result.outputHash, launchMergedVV,
              { state, pinOnRegression: false },
            );
          }

          const ts = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
          if (ts) {
            const g = state.graph.type === 'some' ? state.graph.value : null;
            const taskDef = g?.tasks.find((each) => each.name === taskName);
            const hasWaitingDep = taskDef !== undefined && taskDef.dependsOn.some((dep) => state.tasks.get(dep)?.status === 'waiting');
            ts.status = hasWaitingDep ? 'waiting' : 'pending';
            ts.plan = none;
          }

          const mutableState = state as Mutable<DataflowExecutionState>;
          mutableState.eventSeq = state.eventSeq + 1n;
          const invalidEvent: ExecutionEvent = variant('task_invalidated', {
            seq: mutableState.eventSeq,
            timestamp: new Date(),
            task: taskName,
            reason: 'inputs changed during execution',
          });
          (mutableState.events as ExecutionEvent[]).push(invalidEvent);
          mutableState.reexecuted = state.reexecuted + 1n;

          options.onTaskInvalidated?.(taskName, 'inputs changed during execution');

          // Count stale completion as an alignment stall when this task still has
          // an unbarred ancestor root (allows monotonic multi-root extension while
          // letting pre-barrier stragglers drain without re-triggering stalls).
          if (stepHasUnbarredAncestorRoot(state, taskName)) {
            mutableState.alignStalls = state.alignStalls + 1n;
            if (!intLess(mutableState.alignStalls, ALIGN_BARRIER_THRESHOLD)) {
              const { events: barrierEvts } = await stepEngageAlignBarrier(storage, state, [taskName]);
              for (const evt of barrierEvts) {
                if (evt.type === 'task_invalidated') {
                  options.onTaskInvalidated?.(evt.value.task, evt.value.reason);
                } else if (evt.type === 'input_changed') {
                  options.onInputChanged?.(evt.value.path, evt.value.previousHash, evt.value.newHash);
                }
              }
            }
          }
        } else {
          // Use launch-time VV for the output — it reflects what the task
          // actually consumed, not what state.versionVectors says now.
          const mergedVV = launchMergedVV;

          if (result.outputHash) {
            // Write output ref with merged VV (monotonicity guard)
            await stepApplyTreeUpdate(
              storage, repo, state.workspace,
              prepared.outputPath, result.outputHash, mergedVV,
              { state },
            );
          }

          const completed = { inputsHash: inputsHash(prepared.inputHashes), executionId: result.executionId };
          const { invalidationEvents } = stepTaskCompleted(
            state,
            taskName,
            result.outputHash ?? '',
            result.cached,
            result.duration,
            completed,
            result.peakBytes,
            mergedVV,
          );

          // Track task execution for DataflowRun
          const existing = execution.taskExecutions.get(taskName);
          execution.taskExecutions.set(taskName, {
            ...completed,
            taskHash: prepared.taskHash,
            cached: result.cached,
            outputVersions: new Map(mergedVV),
            executionCount: (existing?.executionCount ?? 0n) + 1n,
          });

          options.onTaskComplete?.({
            name: taskName,
            cached: result.cached,
            state: 'success',
            duration: result.duration,
            executionId: result.executionId,
            ...(result.timing !== undefined && { timing: result.timing }),
          });
          for (const evt of invalidationEvents) {
            if (evt.type === 'task_invalidated') {
              options.onTaskInvalidated?.(evt.value.task, evt.value.reason);
            }
          }

          await stepFlushAndClearAlignBarrier(storage, state);
        }

        // Detect input changes after task completion
        await this.handleInputChanges(storage, state, options, execution.structure);
      } else if (result.handedBack !== undefined) {
        // Its runner could not run it where it runs, for a reason that is not
        // the task's: no failure. It waits, and its dependents with it, and
        // the run goes on without them, as it does for a task waiting on an
        // unassigned input.
        const ts = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
        if (ts) ts.plan = none;
        const { waiting } = stepTasksWaiting(state, taskName, []);
        if (await stepFlushAndClearAlignBarrier(storage, state)) {
          await this.handleInputChanges(storage, state, options, execution.structure);
        }
        options.onTaskHandedBack?.(taskName, result.handedBack);
        for (const each of waiting) if (each.task !== taskName) options.onTaskWaiting?.(each.task, each.inputs);
      } else {
        execution.hasFailure = true;

        const failedExec = result.executionId !== ''
          ? { inputsHash: inputsHash(prepared.inputHashes), executionId: result.executionId }
          : undefined;
        const { result: failedResult } = stepTaskFailed(
          state,
          taskName,
          result.error,
          result.exitCode,
          result.duration,
          failedExec,
        );
        if (failedExec !== undefined) {
          const existingFailed = execution.taskExecutions.get(taskName);
          execution.taskExecutions.set(taskName, {
            ...failedExec,
            taskHash: prepared.taskHash,
            cached: false,
            outputVersions: new Map(launchMergedVV),
            executionCount: (existingFailed?.executionCount ?? 0n) + 1n,
          });
        }

        options.onTaskComplete?.({
          name: taskName,
          cached: false,
          state: result.state === 'failed' ? 'failed' : 'error',
          error: result.error,
          exitCode: result.exitCode,
          duration: result.duration,
          executionId: result.executionId,
          ...(result.timing !== undefined && { timing: result.timing }),
        });

        // Skip dependents (events added by step function)
        const skipEvents = stepTasksSkipped(state, failedResult.toSkip, taskName);
        for (const skipEvent of skipEvents) {
          if (skipEvent.type === 'task_skipped') {
            options.onTaskComplete?.({
              name: skipEvent.value.task,
              cached: false,
              state: 'skipped',
              duration: 0,
            });
          }
        }
      }

      // Update state store
      await this.persistState(execution, state);
    });
  }

  /**
   * Fails a task whose completion threw — writing its output ref, re-reading
   * inputs, persisting state, or advancing its stages. Left alone, it would
   * stay in whatever status it had when the throw happened — `in_progress` if
   * it failed before stepTaskCompleted — while the loop no longer tracks it,
   * and the dataflow would report a spurious "Dataflow stuck". The rejection
   * is otherwise swallowed (a settled Promise.race keeps a handler on it), so
   * it never surfaces. Mark the task failed with the real error instead.
   */
  private async failTask(execution: RunningExecution, taskName: string, err: unknown): Promise<void> {
    const { state, options } = execution;
    const msg = err instanceof Error ? err.message : String(err);
    let recorded = false;
    let skipEvents: ExecutionEvent[] = [];
    await execution.mutex.runExclusive(async () => {
      if (execution.stoppedBy !== null || execution.yielded || execution.ended || execution.aborted) return;
      execution.hasFailure = true;
      recorded = true;
      try {
        const { result: failedResult } = stepTaskFailed(state, taskName, msg, undefined, 0);
        skipEvents = stepTasksSkipped(state, failedResult.toSkip, taskName);
        await this.persistState(execution, state);
      } catch {
        // best-effort — the original error above is what matters
      }
    });
    if (recorded) {
      options.onTaskComplete?.({
        name: taskName,
        cached: false,
        state: 'error',
        error: msg,
        duration: 0,
      });
      for (const skipEvent of skipEvents) {
        if (skipEvent.type === 'task_skipped') {
          options.onTaskComplete?.({
            name: skipEvent.value.task,
            cached: false,
            state: 'skipped',
            duration: 0,
          });
        }
      }
    }
  }

  /** Launches a task that runs as one execution, tracked under its name. */
  /**
   * Whether a split task's runner takes it whole (`TaskRunner.takesWhole`),
   * asked once for its launch. Never one a stage of which was begun here, which
   * the loop takes up again: a resumed run's, or one a run before left rooted.
   * A runner that cannot say, or throws, does not.
   */
  private async takenWhole(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    taskName: string,
    prepared: PrepareTaskResult,
  ): Promise<boolean> {
    const runner = execution.options.runner;
    if (runner?.takesWhole === undefined) return false;
    if (execution.state.tasks.get(taskName)?.plan.type === 'some') return false;
    const begun = await storage.refs.executionPlanRead(repo, prepared.taskHash, inputsHash(prepared.inputHashes)).catch(() => null);
    if (begun !== null) return false;
    try {
      return await runner.takesWhole(prepared.taskHash, { taskName });
    } catch {
      return false;
    }
  }

  private launchTask(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    taskName: string,
    prepared: PrepareTaskResult,
    launchMergedVV: VersionVector,
    whole = false,
  ): void {
    const taskPromise = this.executeTask(storage, repo, execution, taskName, prepared, whole)
      .then((result) => this.completeTask(storage, repo, execution, taskName, prepared, launchMergedVV, result))
      .catch((err) => this.failTask(execution, taskName, err))
      .finally(() => {
        if (execution.runningTasks.get(taskName) === taskPromise) {
          execution.runningTasks.delete(taskName);
          execution.waiting.delete(taskName);
        }
      });
    execution.runningTasks.set(taskName, taskPromise);
  }

  /** The runner a fed load's launches go to: `options.runner`, or the host's as one. */
  private loadTaskRunner(repo: string, options: OrchestratorStartOptions): Pick<TaskRunner, 'execute' | 'executeMutation'> {
    if (options.runner) return options.runner;
    const host = this.hostRunner();
    const toResult = (res: ExecutionResult): TaskResult => ({
      state: res.state,
      cached: res.cached,
      outputHash: res.outputHash ?? undefined,
      executionId: res.executionId,
      exitCode: res.exitCode ?? undefined,
      error: res.error ?? undefined,
      cancelled: res.cancelled,
      ...(res.peakBytes !== undefined && { peakBytes: res.peakBytes }),
      ...(res.durationMs !== undefined && { durationMs: res.durationMs }),
      ...(res.timing !== undefined && { timing: res.timing }),
      ...(res.handedBack !== undefined && { handedBack: res.handedBack }),
    });
    return {
      execute: async (s, taskHash, inputHashes, execOpts) =>
        toResult(await host.execute(s, repo, taskHash, inputHashes, execOpts ?? {})),
      executeMutation: (s, spec, execOpts) => host.executeMutation(s, repo, spec, execOpts ?? {}),
    };
  }

  /** Launches a fed composite record load node via `recordLoad` (forward-only, `wake: false`). */
  private launchFedLoad(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    taskName: string,
    loadSpec: DataflowLoad,
    prepared: PrepareTaskResult,
    launchMergedVV: VersionVector,
  ): void {
    const { state, options } = execution;
    const startTime = Date.now();
    const deliveryHash = prepared.inputHashes[0]!;
    const runner = this.loadTaskRunner(repo, options);
    const loadPromise = recordLoad(
      storage,
      runner,
      repo,
      state.workspace,
      loadSpec.record,
      loadSpec.source,
      deliveryHash,
      {
        actor: `dataflow:${state.id}`,
        feedVV: launchMergedVV,
        taskName,
        force: stepTaskForced(state, taskName),
        signal: execution.abortController.signal,
        verbose: options.verbose,
        lock: execution.sharedLock ?? undefined,
        tasksLock: execution.tasksLock ?? undefined,
        wake: false,
        onStdout: options.onStdout ? (data) => options.onStdout!(taskName, data) : undefined,
        onStderr: options.onStderr ? (data) => options.onStderr!(taskName, data) : undefined,
        onPartitionProgress: options.onPartitionProgress
          ? (progress) => options.onPartitionProgress!(taskName, progress)
          : undefined,
        onWaiting: (needs) => {
          if (needs === null) execution.waiting.delete(taskName);
          else execution.waiting.set(taskName, { task: taskName, unit: none, needs: BigInt(needs), since: new Date() });
        },
        onRequeued: (requeue) => {
          if (execution.stoppedBy !== null || execution.yielded || execution.ended || execution.aborted) return;
          const unit: StageUnit = { merge: none, index: 0n, units: 1n };
          options.onUnitRequeued?.(taskName, unit, requeue);
          void execution.mutex.runExclusive(async () => {
            if (execution.stoppedBy !== null || execution.yielded || execution.ended || execution.aborted) return;
            stepUnitRequeued(execution.state, taskName, unit, requeue);
            await this.persistState(execution, execution.state);
          }).catch(() => {});
        },
      },
    )
      .then((outcome) => this.completeFedLoad(storage, execution, taskName, prepared, launchMergedVV, outcome, Date.now() - startTime))
      .catch((err) => this.failTask(execution, taskName, err))
      .finally(() => {
        if (execution.runningTasks.get(taskName) === loadPromise) {
          execution.runningTasks.delete(taskName);
          execution.waiting.delete(taskName);
        }
      });
    execution.runningTasks.set(taskName, loadPromise);
  }

  /** Completes a fed composite record load node under the orchestrator mutex. */
  private async completeFedLoad(
    storage: StorageBackend,
    execution: RunningExecution,
    taskName: string,
    prepared: PrepareTaskResult,
    launchMergedVV: VersionVector,
    outcome: RecordLoadOutcome,
    duration: number,
  ): Promise<void> {
    const { state, options } = execution;
    await execution.mutex.runExclusive(async () => {
      if (execution.stoppedBy === 'refused' || execution.yielded) return;

      if (outcome.kind === 'cancelled') {
        if (!execution.ended) {
          const ts = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
          if (ts) {
            ts.status = 'pending';
            ts.plan = none;
          }
        }
        options.onTaskComplete?.({
          name: taskName,
          cached: false,
          state: 'cancelled',
          duration,
        });
        await this.persistState(execution, state);
        return;
      }

      if (execution.stoppedBy !== null || execution.ended || execution.aborted) return;

      if (outcome.kind === 'committed' || outcome.kind === 'noop') {
        const loadCommitHash = outcome.kind === 'committed' ? outcome.commitHash : undefined;
        const loadParentCommitHash = outcome.kind === 'committed' ? outcome.parentCommitHash : undefined;
        const stale = stepTaskResultStale(state, taskName, launchMergedVV);

        if (stale) {
          // Forward-only: the commit (or no-op slot bump) has already landed in
          // storage. Update unbarred snapshot/loadFeeds so downstream readers
          // see the new commit, then reset the load node to pending to catch up
          // (never bumping alignStalls — fed loads never trigger alignBarrier).
          if (!state.alignBarrier.has(prepared.outputPath)) {
            state.loadFeeds.set(taskName, mergeVersionVectors([launchMergedVV]));
            if (loadCommitHash !== undefined) {
              const prev = state.inputSnapshot.get(prepared.outputPath);
              const canAdvance = prev === undefined
                || loadParentCommitHash === undefined
                || sameHash(prev, loadParentCommitHash);
              if (canAdvance && (prev === undefined || !sameHash(prev, loadCommitHash))) {
                state.inputSnapshot.set(prepared.outputPath, loadCommitHash);
                state.versionVectors.set(prepared.outputPath, inputVersionVector(prepared.outputPath, loadCommitHash));
                const { invalidated, events: invEvts } = stepInvalidateTasks(state, [{ path: prepared.outputPath }]);
                (state as Mutable<DataflowExecutionState>).reexecuted = state.reexecuted + BigInt(invalidated.length);
                for (const evt of invEvts) {
                  if (evt.type === 'task_invalidated') {
                    options.onTaskInvalidated?.(evt.value.task, evt.value.reason);
                  }
                }
              }
            }
          }

          const ts = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
          if (ts) {
            const g = state.graph.type === 'some' ? state.graph.value : null;
            const taskDef = g?.tasks.find((each) => each.name === taskName);
            const hasWaitingDep = taskDef !== undefined && taskDef.dependsOn.some((dep) => state.tasks.get(dep)?.status === 'waiting');
            ts.status = hasWaitingDep ? 'waiting' : 'pending';
            ts.plan = none;
          }

          const mutableState = state as Mutable<DataflowExecutionState>;
          mutableState.eventSeq = state.eventSeq + 1n;
          const invalidEvent: ExecutionEvent = variant('task_invalidated', {
            seq: mutableState.eventSeq,
            timestamp: new Date(),
            task: taskName,
            reason: 'inputs changed during execution',
          });
          (mutableState.events as ExecutionEvent[]).push(invalidEvent);
          mutableState.reexecuted = state.reexecuted + 1n;
          options.onTaskInvalidated?.(taskName, 'inputs changed during execution');
        } else {
          const completed = { inputsHash: outcome.inputsHash, executionId: outcome.executionId };
          const { invalidationEvents } = stepTaskCompleted(
            state,
            taskName,
            outcome.stateHash,
            outcome.cached,
            duration,
            completed,
            outcome.peakBytes,
            launchMergedVV,
            loadCommitHash,
            loadParentCommitHash,
          );

          const existing = execution.taskExecutions.get(taskName);
          execution.taskExecutions.set(taskName, {
            ...completed,
            taskHash: outcome.taskHash,
            cached: outcome.cached,
            outputVersions: new Map(launchMergedVV),
            executionCount: (existing?.executionCount ?? 0n) + 1n,
          });

          options.onTaskComplete?.({
            name: taskName,
            cached: outcome.cached,
            state: 'success',
            duration,
            executionId: outcome.executionId,
          });
          for (const evt of invalidationEvents) {
            if (evt.type === 'task_invalidated') {
              options.onTaskInvalidated?.(evt.value.task, evt.value.reason);
            }
          }

          await stepFlushAndClearAlignBarrier(storage, state);
        }

        await this.handleInputChanges(storage, state, options, execution.structure);
      } else if (outcome.kind === 'handed_back') {
        const ts = state.tasks.get(taskName) as Mutable<TaskState> | undefined;
        if (ts) ts.plan = none;
        const { waiting } = stepTasksWaiting(state, taskName, []);
        if (await stepFlushAndClearAlignBarrier(storage, state)) {
          await this.handleInputChanges(storage, state, options, execution.structure);
        }
        options.onTaskHandedBack?.(taskName, outcome.reason);
        for (const each of waiting) if (each.task !== taskName) options.onTaskWaiting?.(each.task, each.inputs);
      } else {
        // Failed, invalid, or CAS conflict — record workspace-scoped execution
        // identity in state & DataflowRun without mutating the record DatasetRef.
        execution.hasFailure = true;
        const errorMsg = outcome.kind === 'failed'
          ? (outcome.stderr || `load failed (exit ${outcome.exitCode})`)
          : outcome.kind === 'invalid'
            ? outcome.message
            : outcome.kind === 'fenced'
              ? 'load fenced out by newer owner'
              : `load CAS conflict after ${outcome.attempts} attempts`;
        const exitCode = outcome.kind === 'failed' ? outcome.exitCode : undefined;
        const hasExecIdentity = (outcome.kind === 'failed' || outcome.kind === 'invalid')
          && outcome.inputsHash !== undefined
          && outcome.executionId !== undefined;
        const failedExec = hasExecIdentity
          ? { inputsHash: outcome.inputsHash!, executionId: outcome.executionId! }
          : undefined;

        const { result: failedResult } = stepTaskFailed(
          state,
          taskName,
          errorMsg,
          exitCode,
          duration,
          failedExec,
        );

        if ((outcome.kind === 'failed' || outcome.kind === 'invalid') && failedExec !== undefined && outcome.taskHash !== undefined) {
          const existingFailed = execution.taskExecutions.get(taskName);
          execution.taskExecutions.set(taskName, {
            ...failedExec,
            taskHash: outcome.taskHash,
            cached: false,
            outputVersions: new Map(launchMergedVV),
            executionCount: (existingFailed?.executionCount ?? 0n) + 1n,
          });
        }

        options.onTaskComplete?.({
          name: taskName,
          cached: false,
          state: 'failed',
          error: errorMsg,
          exitCode,
          duration,
          ...((outcome.kind === 'failed' || outcome.kind === 'invalid') && outcome.executionId !== undefined && { executionId: outcome.executionId }),
        });

        const skipEvents = stepTasksSkipped(state, failedResult.toSkip, taskName);
        for (const skipEvent of skipEvents) {
          if (skipEvent.type === 'task_skipped') {
            options.onTaskComplete?.({
              name: skipEvent.value.task,
              cached: false,
              state: 'skipped',
              duration: 0,
            });
          }
        }
      }

      await this.persistState(execution, state);
    });
  }

  private launchSplit(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    taskName: string,
    prepared: PrepareTaskResult,
    launchMergedVV: VersionVector,
    task: TaskObject,
  ): void {
    const { state, options } = execution;
    const startTime = Date.now();
    let opened: SplitTask | undefined;
    const planned = (async () => {
      const taskState = state.tasks.get(taskName);
      const split = await SplitTask.open(
        storage,
        repo,
        prepared.taskHash,
        task,
        prepared.inputHashes,
        { inHash: inputsHash(prepared.inputHashes), executionId: uuidv7(), startTime },
        {
          signal: execution.abortController.signal,
          onPartitionProgress: options.onPartitionProgress
            ? (progress) => options.onPartitionProgress!(taskName, progress)
            : undefined,
          firstWave: options.firstWave,
        },
        taskState?.plan.type === 'some' ? taskState.plan.value : null,
        options.owner === undefined ? await this.hostOwner() : options.owner
      );
      if (!(split instanceof SplitTask)) {
        await this.completeTask(storage, repo, execution, taskName, prepared, launchMergedVV, outcomeOf(split, startTime));
        return;
      }
      opened = split;
      if (execution.yielded || execution.stoppedBy === 'refused') {
        if (execution.locksReleased) {
          split.endScope();
        } else {
          await split.suspend(execution.yielded ? 'yielded' : 'superseded');
        }
        return;
      }
      if (execution.aborted || execution.ended || execution.stoppedBy !== null) {
        if (execution.locksReleased) {
          split.endScope();
        } else {
          await split.cancel();
        }
        return;
      }
      execution.splits.set(taskName, {
        split, prepared, launchVV: launchMergedVV, startTime, next: 0, inFlight: 0, stopped: false, results: [], thrown: [], unitRuns: new Map(),
      });
      const { plan, units } = split.stage;
      if (plan !== null && !split.resumed) {
        await execution.mutex.runExclusive(async () => {
          if (execution.yielded || execution.aborted || execution.ended || execution.stoppedBy !== null) return;
          stepTaskSplit(state, taskName, plan, units.length);
          await this.persistState(execution, state);
        });
      }
    })()
      .catch(async (err) => {
        execution.splits.delete(taskName);
        opened?.endScope();
        await this.failTask(execution, taskName, err);
      })
      .finally(() => {
        if (execution.runningTasks.get(taskName) === planned) {
          execution.runningTasks.delete(taskName);
        }
      });
    execution.runningTasks.set(taskName, planned);
  }

  /**
   * Launches the next unit of a split task's stage, expecting to need the
   * largest peak a unit of the stage has reached, in the task's execution
   * (`SplitTask.scope`). The unit that ends the stage — the last in flight,
   * once no more will start — advances the task.
   */
  private launchUnit(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    taskName: string,
    run: SplitRun
  ): void {
    const index = run.next++;
    const { merge, units } = run.split.stage;
    const unit = units[index]!;
    // The unit's place in the task, which its wait and its requeue name.
    const place: StageUnit = {
      merge: merge === null ? none : some({ level: BigInt(merge.level), levels: BigInt(merge.levels) }),
      index: BigInt(index),
      units: BigInt(units.length),
    };
    const expectedPeakBytes = run.split.stagePeak;
    const guessed = run.split.stagePeakGuessed;
    const scope = run.split.scope;
    const expectedPeakWatch = run.split.stageEstimate;
    const key = `${taskName}\u0000${execution.unitSeq++}`;
    const unitHash = inputsHash(unit.inputs);
    const existing = run.unitRuns.get(unitHash);
    const runPromise = existing ?? (() => {
      const started = this.executeUnit(storage, repo, execution, taskName, run.prepared.taskHash, unit, expectedPeakBytes, guessed, key, place, scope, expectedPeakWatch);
      started.catch(() => {});
      run.unitRuns.set(unitHash, started);
      return started;
    })();
    run.inFlight++;
    run.split.unitStarted(index);
    const launched = (async () => {
      try {
        const settled = await runPromise;
        const result = existing !== undefined && settled.state === 'success'
          ? { ...settled, cached: true, duration: 0 }
          : settled;
        run.results[index] = result;
        run.split.unitSettled(index, result);
        // A unit e3 stopped because the run was aborted is not a failure.
        if ((result.state !== 'success' || result.outputHash === null) && !result.cancelled) run.stopped = true;
      } catch (error) {
        run.thrown.push({ index, error });
        run.stopped = true;
      }
      run.inFlight--;
      const more = !run.stopped && !execution.abortController.signal.aborted && run.next < run.split.stage.units.length;
      // After a yield the task was left mid-stage, for a resumed run; and so
      // it is for a run another process took up.
      if (run.inFlight > 0 || more || execution.yielded || execution.stoppedBy === 'refused') return;
      await this.advanceSplit(storage, repo, execution, taskName, run);
    })()
      .catch(async (err) => {
        execution.splits.delete(taskName);
        // Advancing it threw: no unit of it runs again, and its scope ends
        run.split.endScope();
        await this.failTask(execution, taskName, err);
      })
      .finally(() => {
        execution.waiting.delete(key);
        if (execution.runningTasks.get(key) === launched) {
          execution.runningTasks.delete(key);
        }
      });
    execution.runningTasks.set(key, launched);
  }

  /**
   * Advances a split task whose stage has ended: the next stage's units join
   * the loop's, or the task completes as any task does.
   */
  private async advanceSplit(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    taskName: string,
    run: SplitRun
  ): Promise<void> {
    const { state } = execution;
    if (execution.stoppedBy !== null || execution.yielded || execution.ended) return;
    const ended = run.split.stage.merge;
    const result = await run.split.advance(run.results, run.thrown);
    if (result !== null) execution.splits.delete(taskName);
    if (execution.stoppedBy !== null || execution.yielded || execution.ended) return;
    if (result === null) {
      const { plan, units, merge } = run.split.stage;
      run.next = 0;
      run.inFlight = 0;
      run.stopped = false;
      run.results = [];
      run.thrown = [];
      run.unitRuns = new Map();
      await execution.mutex.runExclusive(async () => {
        if (execution.stoppedBy !== null || execution.yielded || execution.ended || execution.aborted) return;
        if (ended !== null) stepTaskMergeCompleted(state, taskName, ended.level, ended.levels);
        stepTaskMergeStarted(state, taskName, plan!, merge!.level, merge!.levels, units.length);
        await this.persistState(execution, state);
      });
      return;
    }
    if (ended !== null && result.state === 'success') {
      await execution.mutex.runExclusive(() => {
        if (execution.stoppedBy !== null || execution.yielded || execution.ended || execution.aborted) return;
        stepTaskMergeCompleted(state, taskName, ended.level, ended.levels);
      });
    }
    // A stage whose units were handed back, none failing of its own, ends the
    // task handed back (`SplitTask.advance`)
    await this.completeTask(storage, repo, execution, taskName, run.prepared, run.launchVV, outcomeOf(result, run.startTime));
    execution.splits.delete(taskName);
  }

  /**
   * The task object of a task whose work is split over its inputs; `null` for
   * any other task, and for one whose object does not read, which its runner
   * then reports.
   */
  private async readSplitTask(storage: StorageBackend, repo: string, taskHash: string): Promise<TaskObject | null> {
    try {
      const task = decodeTaskObject(await storage.objects.read(repo, taskHash));
      return isSplitTask(task) ? task : null;
    } catch {
      return null;
    }
  }

  /**
   * Refuses a run that names no runner when the host gives none: nothing
   * would run its tasks. Checked before the run takes a lock.
   *
   * @throws {DataflowError} When neither the run nor the host names a runner.
   */
  private checkRunner(options: OrchestratorStartOptions): void {
    if (options.runner === undefined && this.host.runner === undefined) {
      throw new DataflowError(
        'this LocalOrchestrator has no runner of its own: a run names the runner its tasks run on (options.runner), ' +
        'or the orchestrator is the root entry\'s, which runs them on this machine'
      );
    }
  }

  /** The host's runner, which runs a task or a unit when the run names no
   *  runner: every run that names none has one ({@link checkRunner}). */
  private hostRunner(): NonNullable<LocalOrchestratorHost['runner']> {
    const runner = this.host.runner;
    if (runner === undefined) throw new DataflowError('this LocalOrchestrator has no runner of its own, and the run named none');
    return runner;
  }

  /** The owner a split task's own execution is recorded under when the run
   *  names none: the host's, or none. */
  private hostOwner(): Promise<ExecutionOwner | null> {
    return this.host.owner === undefined ? Promise.resolve(null) : this.host.owner();
  }

  /**
   * Execute one unit of a split task, through the run's runner or the host's:
   * its wait for room is kept, under the key it is tracked by, while it lasts,
   * a requeue is recorded as an event of the run, naming its place, and the
   * runner is told the task's execution it runs in (`splitScope`).
   */
  private async executeUnit(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    taskName: string,
    taskHash: string,
    unit: SplitUnit,
    expectedPeakBytes: number | undefined,
    guessed: boolean,
    key: string,
    place: StageUnit,
    scope: SplitScope | undefined,
    expectedPeakWatch?: ExpectedPeakWatch,
  ): Promise<ExecutionResult> {
    const { options } = execution;
    const execOptions: TaskExecuteOptions = {
      taskName,
      ...(scope !== undefined && { splitScope: scope }),
      // Scoped as the task's own cache bypass is: under a filter, only the
      // target's units re-run.
      force: stepTaskForced(execution.state, taskName),
      verbose: options.verbose,
      signal: execution.abortController.signal,
      onStdout: options.onStdout ? (data) => options.onStdout!(taskName, data) : undefined,
      onStderr: options.onStderr ? (data) => options.onStderr!(taskName, data) : undefined,
      expectedPeakBytes,
      expectedPeakGuessed: guessed,
      ...(expectedPeakWatch !== undefined && { expectedPeakWatch }),
      onWaiting: (needs) => {
        if (needs === null) execution.waiting.delete(key);
        else execution.waiting.set(key, { task: taskName, unit: some(place), needs: BigInt(needs), since: new Date() });
      },
      onRequeued: (requeue) => {
        if (execution.yielded || execution.ended || execution.stoppedBy !== null) return;
        options.onUnitRequeued?.(taskName, place, requeue);
        void execution.mutex.runExclusive(async () => {
          if (execution.yielded || execution.ended || execution.stoppedBy !== null) return;
          stepUnitRequeued(execution.state, taskName, place, requeue);
          await this.persistState(execution, execution.state);
        }).catch(() => {
          // The event is in the state already, which the run's next write
          // persists.
        });
      },
    };
    if (!options.runner) {
      return this.hostRunner().executeUnit(storage, repo, taskHash, unit, execOptions);
    }
    const startTime = Date.now();
    const result = await options.runner.executeUnit(storage, taskHash, unit, execOptions);
    return {
      inputsHash: inputsHash(unit.inputs),
      executionId: result.executionId,
      cached: result.cached,
      state: result.state,
      outputHash: result.outputHash ?? null,
      exitCode: result.exitCode ?? null,
      duration: durationOf(result, startTime),
      error: result.error ?? null,
      cancelled: result.cancelled ?? false,
      ...(result.peakBytes !== undefined && { peakBytes: result.peakBytes }),
      ...(result.timing !== undefined && { timing: result.timing }),
      ...(result.handedBack !== undefined && { handedBack: result.handedBack }),
    };
  }

  /**
   * Execute a single task.
   */
  private async executeTask(
    storage: StorageBackend,
    repo: string,
    execution: RunningExecution,
    taskName: string,
    prepared: { taskHash: string; inputHashes: string[] },
    whole = false,
  ): Promise<TaskOutcome> {
    const { options } = execution;
    const startTime = Date.now();

    const execOptions: TaskExecuteOptions = {
      taskName,
      // How wide the run is: a loop is one task of it, and a step's fan-out
      // is as wide as the run
      width: options.width ?? DEFAULT_LOOP_WIDTH,
      // A split task its runner takes whole, which the loop asked it once
      ...(whole && { whole: true }),
      // Scoped like the cache bypass in stepPrepareTask: a filtered run forces
      // only the target, so a launched dependency still honours its own cache.
      force: stepTaskForced(execution.state, taskName),
      verbose: options.verbose,
      signal: execution.abortController.signal,
      onStdout: options.onStdout ? (data) => options.onStdout!(taskName, data) : undefined,
      onStderr: options.onStderr ? (data) => options.onStderr!(taskName, data) : undefined,
      // Unit progress goes to the caller's callback only. The state records
      // a split task's stages, not each unit: a per-unit state rewrite would
      // make persistence O(units²) under the orchestrator mutex. A loop's
      // place among its steps is kept in memory while it runs, for a poll.
      onPartitionProgress: (progress) => {
        if (progress.phase === 'step') {
          execution.loops.set(taskName, { task: taskName, done: BigInt(progress.completed), steps: BigInt(progress.total) });
        }
        options.onPartitionProgress?.(taskName, progress);
      },
      // A wait for room is kept, under the task's name, while it lasts.
      onWaiting: (needs) => {
        if (needs === null) execution.waiting.delete(taskName);
        else execution.waiting.set(taskName, { task: taskName, unit: none, needs: BigInt(needs), since: new Date() });
      },
    };

    try {
      // Use provided runner if available, otherwise the host's
      if (options.runner) {
        const result = await options.runner.execute(storage, prepared.taskHash, prepared.inputHashes, execOptions);
        return {
          state: result.state,
          cached: result.cached,
          outputHash: result.outputHash,
          executionId: result.executionId,
          exitCode: result.exitCode,
          error: result.error,
          cancelled: result.cancelled,
          duration: durationOf(result, startTime),
          ...(result.peakBytes !== undefined && { peakBytes: result.peakBytes }),
          ...(result.timing !== undefined && { timing: result.timing }),
          ...(result.handedBack !== undefined && { handedBack: result.handedBack }),
        };
      } else {
        const result = await this.hostRunner().execute(storage, repo, prepared.taskHash, prepared.inputHashes, execOptions);
        return {
          state: result.state,
          cached: result.cached,
          outputHash: result.outputHash ?? undefined,
          executionId: result.executionId,
          exitCode: result.exitCode ?? undefined,
          error: result.error ?? undefined,
          cancelled: result.cancelled,
          duration: durationOf(result, startTime),
          ...(result.peakBytes !== undefined && { peakBytes: result.peakBytes }),
          ...(result.timing !== undefined && { timing: result.timing }),
          ...(result.handedBack !== undefined && { handedBack: result.handedBack }),
        };
      }
    } finally {
      // A loop that has ended, however it ended, is at no step
      execution.loops.delete(taskName);
    }
  }

  /**
   * Build partial results for abort error.
   */
  private buildPartialResults(state: DataflowExecutionState): TaskExecutionResult[] {
    const results: TaskExecutionResult[] = [];

    for (const [name, taskState] of state.tasks) {
      if (taskState.status === 'completed' || taskState.status === 'failed' || taskState.status === 'skipped') {
        // Extract values from Option types
        const cached = taskState.cached.type === 'some' ? taskState.cached.value : false;
        const error = taskState.error.type === 'some' ? taskState.error.value : undefined;
        const exitCode = taskState.exitCode.type === 'some' ? Number(taskState.exitCode.value) : undefined;
        const duration = taskState.duration.type === 'some' ? Number(taskState.duration.value) : 0;

        results.push({
          name,
          cached,
          state: taskState.status === 'completed' ? 'success' : taskState.status,
          error,
          exitCode,
          duration,
        });
      }
    }

    return results;
  }

  /**
   * The record of a run that has ended, as it ended: when, the inputs it
   * started from and the outputs it left, the execution each task used, and
   * its summary.
   */
  private endedRun(
    state: DataflowExecutionState,
    wsState: WorkspaceState,
    execution: RunningExecution,
    status: DataflowRun['status'],
  ): DataflowRun {
    return {
      runId: state.id,
      workspaceName: state.workspace,
      packageRef: `${wsState.packageName}@${wsState.packageVersion}`,
      startedAt: state.startedAt,
      completedAt: some(new Date()),
      status,
      inputVersions: new Map(state.inputSnapshot),
      outputVersions: some(this.buildOutputVersions(state)),
      taskExecutions: new Map(execution.taskExecutions),
      summary: {
        total: BigInt(state.tasks.size),
        completed: state.executed + state.cached,
        cached: state.cached,
        failed: state.failed,
        skipped: state.skipped,
        reexecuted: state.reexecuted,
      },
    };
  }

  /**
   * Build output versions map from completed task states.
   */
  private buildOutputVersions(state: DataflowExecutionState): Map<string, string> {
    const outputVersions = new Map<string, string>();
    const graph = state.graph.type === 'some' ? state.graph.value : null;
    if (graph) {
      for (const task of graph.tasks) {
        if (task.load.type === 'some') continue;
        const ts = state.tasks.get(task.name);
        if (ts && ts.outputHash.type === 'some') {
          outputVersions.set(task.output, ts.outputHash.value);
        }
      }
    }
    return outputVersions;
  }

  /**
   * Read workspace structure from storage.
   */
  private async readStructure(
    storage: StorageBackend,
    repo: string,
    packageHash: string
  ): Promise<Structure> {
    const pkgData = await storage.objects.read(repo, packageHash);
    const pkgObject = decodePackageObject(pkgData);
    return pkgObject.data.structure;
  }

  /**
   * Persist state through the run's writer, skipping the write once the run's
   * end is recorded or the store has stopped taking its writes, once the run
   * is aborted — its cancel writes its end — and after a yield checkpoint.
   */
  private async persistState(
    execution: RunningExecution,
    state: DataflowExecutionState
  ): Promise<void> {
    if (execution.writer === null) return;
    // The run's end is the last word, however it ended.
    if (execution.ended) return;
    if (execution.aborted) return;
    // After a yield checkpoint the checkpoint write is the last word —
    // late-settling completion handlers must not overwrite it.
    if (execution.yielded) return;
    await execution.writer.write(state);
  }

  /**
   * Generate unique key for an execution.
   */
  private executionKey(repo: string, workspace: string, id: string): string {
    return `${repo}::${workspace}:${id}`;
  }
}
