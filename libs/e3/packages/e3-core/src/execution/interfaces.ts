/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The task execution interface: what runs one task, however it runs it.
 *
 * The dataflow's orchestration lives in `dataflow/` (the step functions and
 * `LocalOrchestrator`); a `TaskRunner` is what those steps call to execute a
 * task — locally by spawning a runner, or remotely.
 */

import type { EastTypeValue } from '@elaraai/east';
import type { ExecutionStatus, PartitionProgress, ProgramRunnerValue, StopReason } from '@elaraai/e3-types';
import type { CompositeDeltaResult, CompositeDeltaState } from '../record-apply.js';
import type { StorageBackend } from '../storage/interfaces.js';

// =============================================================================
// Task Execution
// =============================================================================

/**
 * Options for task execution.
 */
export interface TaskExecuteOptions {
  /** Force execution even if cached */
  force?: boolean;
  /** Pass `-v` to the runner (known runtimes only) so it prints timing/perf
   *  to stderr. Runtime-only: never affects the task hash or caching. */
  verbose?: boolean;
  /** The task's name in the dataflow graph, for labelling remote work.
   *  Runtime-only: never hashed or part of the execution cache. Absent for
   *  executions outside a dataflow unless their caller supplies it. */
  taskName?: string;
  /** Set by a dataflow's loop on a split task its runner takes whole
   *  (`TaskRunner.takesWhole`), which the loop asked once for its launch: the
   *  runner runs it whole without asking again. Absent, a runner that can
   *  take one whole decides for itself. Runtime-only. */
  whole?: boolean;
  /** AbortSignal for cancellation. A dataflow run another process took up —
   *  its store refused a write as that process's — aborts it with a
   *  `DataflowSupersededError` as its reason: a runner whose executions that
   *  process attaches to may leave them running, and settle at once. */
  signal?: AbortSignal;
  /** Callback for stdout data */
  onStdout?: (data: string) => void;
  /** Callback for stderr data */
  onStderr?: (data: string) => void;
  /** The memory, in bytes, the execution is expected to need: for a unit of a
   *  split task, the largest peak a unit of its stage has reached in the run,
   *  or its stage's estimate where the run starts stages with one. A local
   *  runner reserves it from its budget; a remote one may size the unit's
   *  function by it. Absent while nothing has been measured or estimated. */
  expectedPeakBytes?: number;
  /** Whether {@link expectedPeakBytes} is a guess from what the unit holds
   *  of its rows decoded, which no run of its program measured: a local
   *  runner reserves it, and does not cap the unit by it. Runtime-only. */
  expectedPeakGuessed?: boolean;
  /** Live view of the split stage's expected peak memory for units queued or
   *  waiting to be claimed ({@link ExpectedPeakWatch}): lets a runner tighten
   *  a waiting unit's reservation as soon as an earlier unit of the stage
   *  settles and establishes a measured peak. Runtime-only. */
  expectedPeakWatch?: ExpectedPeakWatch;
  /** Called as each unit of a split task (a piece, or a merge of their
   *  outputs) starts, and as it succeeds. Runtime-only progress reporting. */
  onPartitionProgress?: (progress: PartitionProgress) => void;
  /** Called when the execution waits for room to run, with the memory in
   *  bytes it waits to reserve (0 when it waits for a core alone), and with
   *  `null` once it has room or stops waiting. A runner that holds no budget
   *  never calls it. Runtime-only. */
  onWaiting?: (needs: number | null) => void;
  /** Called when a unit of a split task was stopped — by the budget's guard,
   *  or its cgroup's cap — and runs again under the same execution. The
   *  dataflow's loop records it as an event of the run. Runtime-only. */
  onRequeued?: (requeue: UnitRequeue) => void;
  /** Variables every runner process of the execution gets in its environment,
   *  after the orchestrator's own: the secrets a platform function reads, say,
   *  which the caller holds for this execution alone. Runtime-only: never
   *  hashed, so the execution's identity does not depend on them, and never
   *  logged. A local runner refuses one that sets a variable e3 sets itself
   *  (`PATH`, `E3_RUNNER_SEARCH_DIRS`, `E3_FETCH_SEGMENTS`, which only a unit
   *  turns on). */
  extraEnv?: Readonly<Record<string, string>>;
  /** The execution of the split task a unit is part of ({@link SplitScope}),
   *  which the dataflow gives each unit of a split task it runs.
   *  Runtime-only: never hashed, never recorded. */
  splitScope?: SplitScope;
  /** The execution of the loop a step's task runs in, which the loop's
   *  driver gives each task of a step it runs: one scope for every step, as
   *  {@link splitScope} is one for every unit of a split task. Runtime-only:
   *  never hashed, never recorded. */
  loopScope?: SplitScope;
  /** The width of the run the execution is part of: the tasks and units its
   *  dataflow keeps in flight. A loop runs as one of them, and a task of its
   *  step whose work is split keeps that many units in flight, as the dataflow
   *  would for a split task of its own — so a step's fan-out is as wide as the
   *  run, wherever its units run. A local runner's budget still decides which
   *  of them spawn here. Absent, a runner keeps as many in flight as it would
   *  for a task run on its own. Runtime-only: never hashed. */
  width?: number;
}

/**
 * One execution of a split task, as each of its units is run in it: what a
 * runner whose units run elsewhere may keep there between the task's stages.
 *
 * @remarks
 * A runner that runs a stage's units on another host may keep what they write
 * there, for the next stage's units, which read it, so it does not travel back
 * to be read; and may keep nothing once the task's execution has ended. This
 * says which execution a unit is of, whether a later unit of it reads what
 * this one writes, and when it has ended. It is the engine's, runtime-only:
 * nothing of it is hashed or recorded, and a runner that ignores it runs every
 * unit as before. The id is made afresh for each execution, of nothing the
 * task runs over: a task resumed after a yield is another execution, with an
 * id of its own.
 */
export interface SplitScope {
  /** The execution's id: random, one for each execution of a split task. */
  readonly id: string;
  /** Whether a later unit of the execution reads what this one writes: a
   *  piece of a task whose pieces may be merged, or a merge below the last
   *  level. The pieces of an array, whose outputs are concatenated here, and
   *  the last level of merges, feed none. */
  readonly feeds: boolean;
  /** Aborted once the execution has ended — succeeded, failed, cancelled,
   *  left mid-stage, or dropped by its driver — after which none of its units
   *  runs. */
  readonly ended: AbortSignal;
}

/**
 * Live view of a split stage's expected peak memory for units already queued
 * or waiting to be claimed.
 *
 * @remarks
 * A stage that starts with an estimate launches its first wave together, each
 * unit initially expecting the stage's estimate. Once any unit settles and
 * establishes a measured peak, the stage's expected peak updates (for example,
 * replacing an unmeasured `from=rows` guess with the measured peak). Runners
 * observe this watch so waiting units immediately tighten their reservation
 * instead of blocking on the stale initial guess.
 */
export interface ExpectedPeakWatch {
  /** The stage's current expected peak memory in bytes, or `undefined` while none is known. */
  current(): number | undefined;
  /** Whether {@link current} is still an unmeasured `from=rows` guess. */
  guessed(): boolean;
  /**
   * Registers a listener called whenever {@link current} or {@link guessed} changes.
   *
   * @param listener - Called synchronously when the stage's expected peak updates
   * @returns Unsubscribes the listener
   */
  subscribe(listener: () => void): () => void;
}

/** A unit stopped and run again (see {@link TaskExecuteOptions.onRequeued}). */
export interface UnitRequeue {
  /** Why its runner was stopped: past the budget, with the machine nearly out
   *  of memory, or by its cgroup's cap. */
  readonly reason: 'budget' | 'machine' | 'cap';
  /** The most its runner was measured using, in bytes: for a cap, the cap. */
  readonly peak: number;
  /** The memory, in bytes, it reserves when it runs again. */
  readonly reserves: number;
}

/**
 * Result of a single task execution.
 */
export interface TaskResult {
  /** Final state */
  state: 'success' | 'failed' | 'error';
  /** Whether the result was served from cache */
  cached: boolean;
  /** Execution ID (UUIDv7): the attempt that ran, or the one the cache served,
   *  which the run's record names */
  executionId: string;
  /** Output hash (if state is 'success') */
  outputHash?: string;
  /** Exit code (if state is 'failed') */
  exitCode?: number;
  /** What went wrong, when state is 'failed' or 'error': a failed runner's
   *  exit and the tail of its stderr, or why e3 could not run it */
  error?: string;
  /** True when e3 stopped the task because the run was aborted (state
   *  'error', message `cancelled: …`) — not the task's own failure */
  cancelled?: boolean;
  /** The highest peak resident memory, in bytes, a runner process of the
   *  execution reached, as its execution records it — for a result served
   *  from the cache too. Absent when no runner reported one. */
  peakBytes?: number;
  /** Where its time went, as the host that ran it says it: a rack's phases
   *  (`ExecutionResult.timing`). Runtime-only; absent for work that ran
   *  here. */
  timing?: string;
  /** How long the work took, in ms, as the host that ran it measured it: for
   *  work run before it was asked for, its own run's length, not the wait for
   *  its answer. The dataflow's loop records it, rounded to a whole number,
   *  as the work's duration; absent, the loop's own clock around the call
   *  stands. */
  durationMs?: number;
  /** Set when the runner could not run the work where it runs, for a reason
   *  that is not the work's own: the reason, for a log and a caller. `state`
   *  is `'error'`. It is no failure of the task's: the dataflow's loop leaves
   *  the task waiting, and its dependents with it. Runtime-only. */
  handedBack?: string;
}

/** An execution's record while it runs: the `running` case of its status. */
export type RunningExecution = Extract<ExecutionStatus, { type: 'running' }>['value'];

/**
 * Whether an execution recorded `running` can still finish, as the runner
 * that started it judges it: what {@link TaskRunner.executionAlive} answers.
 *
 * @remarks
 * What a driver or a runner hands the execution cache's probe, so that the
 * probe rewrites a `running` record as interrupted only when the execution's
 * own runner says it cannot finish. A unit running on another host is then
 * left running — its runner's compute says so — whatever the host that probes
 * can see of its processes.
 *
 * It answers `true` while the execution can finish; `false` once it cannot,
 * its runner and the process or tab that owned it being gone, which the
 * probe records `owner_gone`; or, once it cannot for a reason of the host's
 * own — e3-cloud's container stopped, say — that reason, which the probe
 * records as given. The probe writes the reason's message as the attempt's
 * last log line too, `e3: <message>`.
 */
export type ExecutionLiveness = (
  storage: StorageBackend,
  taskHash: string,
  inputsHash: string,
  running: RunningExecution,
) => Promise<boolean | StopReason>;

/** What a `merge` unit of a split task assembles: outputs its pieces wrote. */
export interface MergeParts {
  /** The parts' hashes, in piece order. */
  readonly parts: readonly string[];
  /** The hash of the key range the merge is limited to — `{from, to}` over
   *  the parts' key type, as `planMergeRanges` writes it — or `null` to
   *  merge them whole. */
  readonly range: string | null;
}

/**
 * One unit of a task split into pieces: a piece, which runs the task's program
 * over the piece's inputs, or a merge of what the pieces wrote.
 */
export interface SplitUnit {
  /** The unit's inputs as its execution records them — a piece's inputs, or a
   *  merge's `merge` tag, its range and its parts — which, with the task, are
   *  its identity in the execution cache. */
  readonly inputs: string[];
  /** What a merge unit merges, or `null` for a piece. */
  readonly merge: MergeParts | null;
  /** Whether the unit is the task's own execution: the one unit of a task
   *  whose input closes no piece, which runs under the task's own identity.
   *  Every other unit's execution record says it is a unit, and a task's
   *  history leaves it out. */
  readonly own: boolean;
}

/**
 * A delivery an intake reads: a file the runner opens, or an object in the
 * store, the delivery stored whole.
 */
export type IntakeSource =
  /** A file on a filesystem the runner reads: a local runner's own. */
  | { readonly file: string }
  /** An object in the store, by its hash. */
  | { readonly object: string };

/**
 * One intake: a delivered collection, or a run of its segments, taken in as
 * its declared type (see {@link TaskRunner.intake}).
 */
export interface IntakeSpec {
  /** The delivery. */
  readonly source: IntakeSource;
  /** The collection type the delivery's header must name: an Array, Set or
   *  Dict. */
  readonly type: EastTypeValue;
  /** The delivery's segments `[from, to)`, by its index: a piece of a large
   *  delivery. Absent, the whole delivery. */
  readonly segments?: { readonly from: number; readonly to: number };
}

/**
 * Options for {@link TaskRunner.intake}.
 */
export interface IntakeOptions {
  /** Aborting it stops the intake, and a runner waiting for room never
   *  starts. */
  signal?: AbortSignal;
}

/**
 * What an intake stored.
 */
export interface IntakeResult {
  /** The manifest the delivery's rows were stored as, through the store's
   *  door. */
  readonly hash: string;
  /** The runner that took it in, as its command is named: `east-c` for a
   *  local runner. */
  readonly runner: string;
  /** The runner's peak resident memory, in bytes, when it reported one. */
  readonly peakBytes?: number;
}

// =============================================================================
// Mutations
// =============================================================================

/**
 * The collections of a record a mutation's delta may change, each by the
 * manifest it holds: what the delta is applied to, as data, so a launch on
 * another machine is given it as it stands.
 */
export type MutationTargets =
  /** A plain record's: `primary`, and each index by its name; and the object
   *  each index was built under, which says whether it is a summary's. */
  | { readonly kind: 'plain'; readonly targets: ReadonlyMap<string, string>; readonly indexes: ReadonlyMap<string, string> }
  /** A composite record's: its state, and the sources the write may change. */
  | { readonly kind: 'composite'; readonly state: CompositeDeltaState; readonly allowed: ReadonlySet<string> };

/**
 * One collection of a record alone, whose program emits its operations rather
 * than a delta of the record's: the Dict a `patch` job takes, so nothing is
 * routed between the launch's two units, and nothing outside its runner reads
 * a change.
 */
export interface CollectionTarget {
  readonly kind: 'collection';
  /** The collection, as a refusal names it. */
  readonly target: string;
  /** The manifest it holds. */
  readonly base: string;
  /** Whether it is a summary's, whose operations are what each adds to a
   *  total. */
  readonly summary: boolean;
}

/** What a launch applies its program's output to ({@link MutationSpec}). */
export type LaunchTargets = MutationTargets | CollectionTarget;

/** The manifests a mutation's delta left, for the collections it changed. */
export type MutationWritten =
  | { readonly kind: 'plain'; readonly targets: Map<string, string> }
  | { readonly kind: 'composite'; readonly result: CompositeDeltaResult };

/** The manifest a {@link CollectionTarget}'s operations left: the one it held,
 *  where its program emitted none. */
export interface CollectionWritten {
  readonly kind: 'collection';
  readonly manifest: string;
}

/** What a launch left of what it was given ({@link LaunchTargets}). */
export type LaunchWritten = MutationWritten | CollectionWritten;

/**
 * How a launch applied the delta its program emitted.
 */
export type MutationApply =
  /** Every collection the delta names is stored as it leaves it. */
  | { readonly kind: 'applied'; readonly written: LaunchWritten }
  /** The delta is refused, and nothing of it is applied. `external`: it writes
   *  a source no mutation may, and is never retried. `conflict`: the write is
   *  stale, and may be made again over the record as it now stands.
   *  `integrity`: an index disagrees with its record's rows, or a summary cannot
   *  hold a total it comes to, and no retry answers it. `message` names the
   *  collection, and says why. */
  | { readonly kind: 'refused'; readonly refusal: 'external' | 'conflict' | 'integrity'; readonly message: string }
  /** The launch did not apply it, and `why`: the execution was served from the
   *  cache, say. Whoever asked has the delta, which is the execution's output,
   *  applied by a launch of its own (`executeLaunch`). */
  | { readonly kind: 'left'; readonly why: string };

/**
 * One mutation: a record's program, and what the delta it emits is applied to
 * (see {@link TaskRunner.executeMutation}).
 */
export interface MutationSpec {
  /** Hash of the program's TaskObject, whose output is the delta, or one
   *  collection's operations. */
  readonly taskHash: string;
  /** Hashes of the program's inputs. */
  readonly inputHashes: string[];
  /** What the delta is applied to. */
  readonly targets: LaunchTargets;
}

/** What {@link TaskRunner.executeMutation} answers. */
export interface MutationResult {
  /** The program's execution, as {@link TaskRunner.execute} answers it: its
   *  output is the delta, whether the delta was applied or refused. */
  readonly execution: TaskResult;
  /** How its delta was applied; `left` when the execution did not succeed. */
  readonly apply: MutationApply;
}

// =============================================================================
// Detached Execution
// =============================================================================

/**
 * An argument of a detached run: a value's beast2 bytes, or a stored dataset,
 * by the hash of the object its ref names.
 */
export type DetachedArg = Uint8Array | { readonly dataset: string };

/**
 * Specification of a detached run.
 */
export interface DetachedSpec {
  /** function: from FunctionObject; one-shot: from request */
  bodyIr: Uint8Array;
  /** Positional arguments, already validated for arity. A stored dataset is
   *  staged as a task input is — a collection as its manifest with the
   *  segments linked, which a stock runner opens lazily, or spliced into one
   *  file for a custom command — so a large one never passes through this
   *  process. */
  args: DetachedArg[];
  /** wire runner variant: a stock runner runs the call as a unit, a custom
   *  one its command, and `default`, a function's whose author named none, is
   *  whatever runs it by default ({@link TaskRunner.defaultRunner}) */
  runner: ProgramRunnerValue;
  /** execution limits (all required — the caller applies defaults/clamps) */
  limits: { timeoutMs: number; maxResultBytes: number; maxLogBytes: number };
  /** environment spec object hash (FunctionObject.environment); the runner
   *  materializes it and prepends its bin dir to the child PATH */
  environment?: string;
}

/**
 * Result of a detached run.
 *
 * - `success`: the value's beast2 bytes, under the size cap — the runner's
 *   output file, or a collection's segments spliced into one blob
 * - `failed`: the process exited non-zero (or failed to spawn)
 * - `too_large`: the output over `maxResultBytes` — its file's size, or a
 *   collection's segments' — and the value never loaded
 * - `timed_out`: the process group was killed at `timeoutMs`
 */
export type DetachedResult =
  | { kind: 'success';   value: Uint8Array; stdout: string; stderr: string; stdoutTruncated: boolean; stderrTruncated: boolean }
  | { kind: 'failed';    exitCode: number;  stdout: string; stderr: string; stdoutTruncated: boolean; stderrTruncated: boolean }
  | { kind: 'too_large'; bytes: number; limit: number; stdout: string; stderr: string; stdoutTruncated: boolean; stderrTruncated: boolean }
  | { kind: 'timed_out'; ms: number; stdout: string; stderr: string; stdoutTruncated: boolean; stderrTruncated: boolean };

/**
 * Options for a detached run ({@link TaskRunner.runDetached}).
 */
export interface DetachedRunOptions {
  /** AbortSignal for cancellation (kills the process group). */
  signal?: AbortSignal;
  /** Anchor directory for the runner-binary PATH walk (replaces the task
   *  path's "walk up from repo dir" — one-shot has no repo path). The
   *  process cwd is always searched as well. */
  runnerSearchDir?: string;
  /** Executable dirs prepended to the child PATH (a materialized
   *  environment's bin dir). */
  extraBins?: string[];
  /** Storage backend for materializing `spec.environment` and staging a
   *  stored dataset argument (local runner); required when the spec declares
   *  an environment or has a dataset argument. */
  storage?: StorageBackend;
  /** The repository a local runner runs the call for. The call runs in a
   *  scratch directory under its scratch root, as an execution does, so a
   *  dataset argument's segments are linked rather than copied; required,
   *  with `storage`, when the spec has a dataset argument. Without it the
   *  call runs in the OS temp directory. */
  repo?: string;
  /** Pass `-v` to a stock runner's `exec`, so it prints where the time went
   *  and its peak memory to stderr. */
  verbose?: boolean;
  /** Variables the runner gets in its environment, after this process's own:
   *  the secrets a platform function reads, say. Runtime-only: never logged.
   *  One that sets a variable e3 sets itself (`PATH`,
   *  `E3_RUNNER_SEARCH_DIRS`, `E3_FETCH_SEGMENTS`, which only a unit turns
   *  on) is refused. */
  extraEnv?: Readonly<Record<string, string>>;
  /** The function's name, for labelling work that runs elsewhere: a named
   *  function's own, or an IR file's without its extension. Runtime-only: no
   *  runner reads it, and a call without one runs as before. */
  functionName?: string;
}

/**
 * What a runner runs a program on whose author named no runner
 * ({@link TaskRunner.defaultRunner}).
 */
export interface DefaultRunner {
  /** The runtime, by the name its command or its host has: `east-c`, say, or a
   *  browser's `east-web`. What a task's or a function's details name. */
  readonly runtime: string;
  /** The platform packages its units load: the runtime's standard library. */
  readonly platforms: readonly string[];
}

/**
 * Task execution abstraction.
 *
 * Implementations:
 * - LocalTaskRunner: Spawns east-node/east-py/julia processes locally
 * - LambdaTaskRunner: Dispatches to AWS Lambda
 * - FargateTaskRunner: Dispatches to AWS Fargate
 */
export interface TaskRunner {
  /**
   * Execute a task.
   *
   * @param storage - Storage backend
   * @param taskHash - Hash of the TaskObject
   * @param inputHashes - Hashes of input datasets
   * @param options - Execution options
   * @returns Task result
   */
  execute(
    storage: StorageBackend,
    taskHash: string,
    inputHashes: string[],
    options?: TaskExecuteOptions
  ): Promise<TaskResult>;

  /**
   * Execute one unit of a task split into pieces, which the caller planned: a
   * piece, or a merge of what the pieces wrote. Served from the execution
   * cache when the unit ran before, unless forced.
   *
   * @remarks
   * The unit's execution is recorded under the task and the unit's inputs, as
   * a task's is under its own. The dataflow runs a split task's units through
   * this, beside every other task's.
   *
   * @param storage - Storage backend
   * @param taskHash - Hash of the TaskObject
   * @param unit - The unit
   * @param options - Execution options
   * @returns The unit's result
   */
  executeUnit(
    storage: StorageBackend,
    taskHash: string,
    unit: SplitUnit,
    options?: TaskExecuteOptions
  ): Promise<TaskResult>;

  /**
   * Whether an execution recorded `running` can still finish, which the runner
   * that started it knows: a local runner by its runner process and the
   * orchestrator recorded as its owner, a remote one by its own compute. The
   * workspace status reports a task in progress while its execution can, and
   * stale once it cannot.
   *
   * @param storage - Storage backend
   * @param taskHash - Hash of the TaskObject
   * @param inputsHash - The execution's combined inputs hash
   * @param running - Its `running` record
   * @returns `true` while it can still finish; once it cannot, `false` when
   *   its runner and its owner are gone, or the runner's own reason, which the
   *   execution cache's probe records as the execution's (see
   *   {@link ExecutionLiveness})
   */
  executionAlive(
    storage: StorageBackend,
    taskHash: string,
    inputsHash: string,
    running: RunningExecution
  ): Promise<boolean | StopReason>;

  /**
   * Run a body IR detached from the dataflow graph (function / one-shot
   * call): marshal the args, run on the spec's runner, return the result
   * inline. Writes nothing durable — no output object, no execution record,
   * no logs.
   *
   * @param spec - Body IR, args, runner, and limits
   * @param options - Cancellation + runner search anchor
   */
  runDetached(spec: DetachedSpec, options?: DetachedRunOptions): Promise<DetachedResult>;

  /**
   * The largest delivery, in bytes, this runner takes in whole, by one intake
   * unit; `null` when it takes in any.
   *
   * @remarks
   * A delivery with an index is cut into pieces, runs of its segments, and one
   * that cannot be cut — it has no index, or its segments alias one another —
   * is taken in whole. A runner whose units run on compute of a bounded size,
   * such as a function with a small disk, cannot take a large one in, so an
   * intake refuses such a delivery above this before any unit runs, naming the
   * fix: write it again with a current Writer. A local runner takes in what its
   * machine holds, and states none.
   */
  readonly wholeIntakeLimit: number | null;

  /**
   * How the stages of a split task whose units this runner runs start
   * (`ExecuteOptions.firstWave`), which a caller that runs the units itself —
   * a `first` split call's job (`runFirstPieces`) — starts them by:
   * `estimate`, every unit at once, each expecting an estimate, where
   * something stops a unit that outgrows its share — a local runner under a
   * budget whose guard runs, a cloud runner whose functions stop it; or
   * `measure`, one unit alone and the rest once it has settled. A runner that
   * wraps another says what that one does.
   */
  readonly firstWave: 'measure' | 'estimate';

  /**
   * What this runner runs a task or a function on whose author named no runner
   * (`ProgramRunnerType`'s `default`): its own runtime, with that runtime's
   * standard library, each collection input opened lazily.
   *
   * @remarks
   * A package says nothing of where it will run, so what a program runs on by
   * default is for each runner to say. It resolves `default` as it starts the
   * program, and nothing past it sees one. A runner that wraps another says
   * what that one does.
   */
  readonly defaultRunner: DefaultRunner;

  /**
   * Whether this runner runs a split task as one execution of its own,
   * planned wherever it runs, in place of the dataflow's loop planning it and
   * handing over its units: the loop then calls {@link execute} for it, with
   * `whole` set, plans nothing and records no plan. Asked of a split task
   * only, after its cache probe missed, once for each launch, and never of
   * one a stage of which was begun here, which the loop takes up again.
   * Answered from what the runner already knows: the loop waits on it before
   * it launches anything else. `false`, or throwing, the loop plans it. A
   * runner that wraps another says what that one does.
   *
   * @param taskHash - Hash of the TaskObject
   * @param options - The task's name in the dataflow graph
   * @returns Whether the runner takes the task whole
   */
  takesWhole(taskHash: string, options: { taskName?: string }): boolean | Promise<boolean>;

  /**
   * Take a delivered collection in, or a run of its segments, through an
   * `intake` unit, and store what it wrote through the store's door.
   *
   * @remarks
   * The runner walks each row of the delivery by its type and hands the
   * Writer's own bytes on as they stand, writing any other row again, so what
   * it stores is the manifest the Writer writes for those rows. Writes the
   * segments and the manifest, and nothing else: no execution record, no log,
   * no ref. Nothing names what it stored until its caller does, so the caller
   * holds off a sweep until then.
   *
   * A run of segments checks only its own rows: a caller that assembles a
   * delivery's pieces checks that a Set's or a Dict's keys ascend where they
   * meet.
   *
   * Where placing an object is a download (`ObjectStore.placement`), a run of
   * the segments of a delivery the store holds is staged as what the unit
   * reads of it — its header, the run and its index — so the unit downloads
   * its piece, not the delivery (`runIntake` stages it so). A refusal names the
   * run's segments as the delivery numbers them.
   *
   * @param storage - Storage backend
   * @param spec - The delivery, its declared type, and the run of its segments
   * @param options - Cancellation
   * @returns The stored manifest, and the runner that took it in
   * @throws {DeliveryRefusedError} When the runner refuses the delivery: not a
   *   beast2 collection of the declared type, a malformed or oversized segment,
   *   a row that does not decode, or keys that do not ascend.
   * @throws {Error} When the runner is not there or does not start, saying
   *   why, or fails without saying why the delivery is refused.
   */
  intake(storage: StorageBackend, spec: IntakeSpec, options?: IntakeOptions): Promise<IntakeResult>;

  /**
   * Run a record's program and apply the delta it emits to the record's
   * collections, in one launch.
   *
   * @remarks
   * The program is run as {@link execute} runs it, the same execution recorded,
   * logged, and served from the cache. Its delta is then applied where it
   * lies, by a `patch` after it, and stored with the manifests it leaves. The
   * execution is recorded a success once there is an answer, applied or
   * refused, since the delta is the program's output either way; a patch that
   * fails fails it. A time limit the caller keeps with `signal` covers the
   * launch, its apply with it.
   *
   * An execution the cache served starts no launch, so its delta is `left`. A
   * runner is asked to apply every other, and forced ones always: nothing else
   * applies a record's delta, so no caller of this has another way to
   * (`record-launch.ts` is the one door to it).
   *
   * @param storage - Storage backend
   * @param spec - The program, its inputs, and what its delta is applied to
   * @param options - Execution options, as `execute` takes them
   * @returns The program's execution, and how its delta was applied
   */
  executeMutation(storage: StorageBackend, spec: MutationSpec, options?: TaskExecuteOptions): Promise<MutationResult>;
}
