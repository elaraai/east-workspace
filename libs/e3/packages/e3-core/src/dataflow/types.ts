/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Resumable dataflow execution types.
 *
 * These types support both local and cloud execution by separating
 * execution state from orchestration. The state can be persisted to
 * a file (local) or DynamoDB (cloud) and resumed after interruption.
 *
 * Types are derived from EastType definitions in @elaraai/e3-types using
 * ValueTypeOf for proper branded variant/option support.
 */

import { type ValueTypeOf } from '@elaraai/east';
import {
  TaskStateType,
  DataflowLoadType,
  DataflowGraphTaskType,
  DataflowGraphType,
  ExecutionEventType,
  AlignBarrierEntryType,
  PinnedOutputType,
  DataflowExecutionStateType,
  ExecutionStateSummaryType,
} from '@elaraai/e3-types';

// Re-export EastType schemas for serialization
export {
  TaskStateType,
  DataflowLoadType,
  DataflowGraphTaskType,
  DataflowGraphType,
  ExecutionEventType,
  AlignBarrierEntryType,
  PinnedOutputType,
  DataflowExecutionStateType,
  ExecutionStateSummaryType,
  executionStateSummary,
} from '@elaraai/e3-types';

import type {
  VersionVector,
} from '@elaraai/e3-types';

// Re-export status type aliases
export type { DataflowExecutionStatus, TaskStatus } from '@elaraai/e3-types';

// =============================================================================
// Types derived from EastTypes via ValueTypeOf
// =============================================================================

/**
 * Task state information.
 */
export type TaskState = ValueTypeOf<typeof TaskStateType>;

/**
 * Composite record source targeted by a synthetic load node.
 */
export type DataflowLoad = ValueTypeOf<typeof DataflowLoadType>;

/**
 * Task in the dataflow graph.
 */
export type DataflowGraphTask = ValueTypeOf<typeof DataflowGraphTaskType>;

/**
 * Dataflow dependency graph.
 */
export type DataflowGraph = ValueTypeOf<typeof DataflowGraphType>;

/**
 * Execution event (discriminated union via VariantType).
 */
export type ExecutionEvent = ValueTypeOf<typeof ExecutionEventType>;

/**
 * Alignment barrier entry (root vvHash + snapshotted contentHash).
 */
export type AlignBarrierEntry = ValueTypeOf<typeof AlignBarrierEntryType>;

/**
 * Pinned task output (hash + version vector).
 */
export type PinnedOutput = ValueTypeOf<typeof PinnedOutputType>;

/**
 * Dataflow execution state.
 */
export type DataflowExecutionState = ValueTypeOf<typeof DataflowExecutionStateType>;

/**
 * A run's state but its graph, tasks, reactive tracking and events: what a
 * poll of the run serves but the events, with its last event's sequence
 * number.
 */
export type ExecutionStateSummary = ValueTypeOf<typeof ExecutionStateSummaryType>;

// =============================================================================
// Step Results (TypeScript-only, not persisted)
// =============================================================================

/**
 * Result of stepInitialize.
 */
export interface InitializeResult {
  /** The initialized execution state */
  state: DataflowExecutionState;
  /** Tasks that are immediately ready (no dependencies) */
  readyTasks: string[];
}

/**
 * Result of stepPrepareTask - information needed to execute a task.
 */
export interface PrepareTaskResult {
  /** The task is prepared: every input can be read */
  kind: 'prepared';
  /** Task name */
  task: string;
  /** Task object hash */
  taskHash: string;
  /** Input dataset hashes (in order) */
  inputHashes: string[];
  /** Output path string */
  outputPath: string;
  /** The execution the cache serves the task from — its output and its id —
   *  or `null` when the task must run */
  cached: { outputHash: string; executionId: string } | null;
}

/**
 * What stepPrepareTask answers for a task that cannot run yet: an input of it
 * cannot be read — one nothing has set, a record whose first state is not yet
 * committed, or an index its record's state does not hold
 * (`dataflowResolveInputHashes`) — so the task is left waiting
 * (stepTasksWaiting) and the run goes on without it.
 */
export interface PrepareTaskWaiting {
  /** The task waits */
  kind: 'waiting';
  /** Task name */
  task: string;
  /** The task's inputs it cannot read, as keypaths, in the task's input
   *  order: unassigned, or an index its record's state does not hold */
  unassigned: string[];
}

/**
 * Result of atomic input preparation ({@link stepPrepareTaskAtomic}):
 * pairs input hashes with the exact version vector read from the same refs,
 * or reports waiting / moved roots / version conflict.
 */
export type PrepareTaskAtomicResult =
  | (PrepareTaskResult & { readonly launchVV: VersionVector })
  | PrepareTaskWaiting
  | { readonly kind: 'root_moved'; readonly movedRoots: string[] }
  | { readonly kind: 'inconsistent'; readonly task: string; readonly conflictPath: string };

/**
 * Result of strictly forward-only diamond cache probe ({@link stepTryForwardCache}).
 */
export type ForwardCacheResult =
  | { readonly kind: 'miss' }
  | {
    readonly kind: 'hit';
    readonly producer: string;
    readonly taskHash: string;
    readonly outputPath: string;
    readonly outputHash: string;
    readonly inputsHash: string;
    readonly executionId: string;
    readonly outputVV: VersionVector;
  };

/**
 * Result of stepTasksWaiting.
 */
export interface TasksWaitingResult {
  /** Each task left waiting, the one with an input it cannot read first and
   *  its dependents after it, with the inputs each waits on: a dependent waits
   *  on the outputs of the waiting tasks it reads */
  waiting: Array<{ task: string; inputs: string[] }>;
}

/**
 * Result of a task execution (returned by TaskRunner).
 */
export interface TaskExecuteResult {
  /** Final state */
  state: 'success' | 'failed' | 'error';
  /** Whether the result was served from cache */
  cached: boolean;
  /** Output hash (if state is 'success') */
  outputHash?: string;
  /** Exit code (if state is 'failed') */
  exitCode?: number;
  /** Error message (if state is 'error') */
  error?: string;
}

/**
 * Result of stepTaskCompleted.
 */
export interface TaskCompletedResult {
  /** Tasks that became ready after this completion */
  newlyReady: string[];
  /** Downstream completed tasks invalidated because their version vector disagreed */
  invalidated?: string[];
}

/**
 * Result of stepTaskFailed.
 */
export interface TaskFailedResult {
  /** Tasks that should be skipped due to this failure */
  toSkip: string[];
}

/**
 * Result of stepFinalize.
 */
export interface FinalizeResult {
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
  /** Total duration in milliseconds */
  duration: number;
  /**
   * True if the execution yielded (checkpointed) rather than completed.
   * The persisted state remains 'running' and can be continued with
   * orchestrator.resume(). When set, `success` is false and the counters
   * reflect progress so far.
   */
  yielded?: boolean;
}

/**
 * Result of stepApplyTreeUpdate.
 */
export interface TreeUpdateResult {
  /** Placeholder — per-dataset ref writes don't produce a root hash */
  ok: true;
  /** True when the output was stored in `state.pinnedOutputs` instead of
   *  overwriting a newer workspace ref (monotonicity guard). */
  pinned?: boolean;
}

// =============================================================================
// Utility Types
// =============================================================================

/**
 * Type helper for mutable state (removes readonly).
 * Used by step functions and the orchestrator to mutate execution state.
 */
export type Mutable<T> = { -readonly [P in keyof T]: T[P] extends object ? Mutable<T[P]> : T[P] };
