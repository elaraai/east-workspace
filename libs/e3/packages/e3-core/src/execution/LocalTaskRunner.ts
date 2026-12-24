/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Local task execution for e3 repositories.
 *
 * This module handles all local process-specific execution:
 * - Creating temporary scratch directories for task I/O
 * - Spawning runner processes: a stock runner's `exec` of a task's unit
 *   (units.ts), or a custom command
 * - Capturing stdout/stderr and persisting to logs
 * - Process lifecycle management (signals, timeouts, cleanup)
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { unitSteps, variant, type UnitResult } from '@elaraai/east';
import type { TaskObject } from '@elaraai/e3-types';
import { ObjectCorruptError } from '../errors.js';
import { inputsHash, evaluateCommandIr } from '../executions.js';
import { uuidv7 } from '../uuid.js';
import type { StorageBackend } from '../storage/interfaces.js';
import type {
  DetachedResult, DetachedRunOptions, DetachedSpec, ExecutionLiveness, IntakeOptions, IntakeResult, IntakeSpec, MergeParts,
  MutationApply, MutationResult, MutationSpec, RunningExecution, SplitUnit, TaskRunner, TaskExecuteOptions, TaskResult, UnitRequeue,
} from './interfaces.js';
import { ExecutionAttempt, readTaskObject, toTaskResult } from './attempt.js';
import { probeExecutionCache as probeCache, type ExecuteOptions, type ExecutionIds, type ExecutionResult } from './cache.js';
import { runIntake } from './intake.js';
import { getBootId, getPidStartTime, isProcessAlive, processOwner } from './processHelpers.js';
import { checkProcessSettings, giveDirectory, marshalInputsToDir, pathOf, spawnAndCapture, type ProcessSettings, type SpawnAndCaptureResult } from './processExec.js';
import { SegmentFetcher } from './segment-fetch.js';
import { launchMutation, storedBeside, type MutationLaunch } from '../record-launch.js';
import { storeDatasetFile } from '../store-collection-file.js';
import { materializeEnvironment } from './environment.js';
import { runDetached } from './runDetached.js';
import { executionScratchDir } from './scratch.js';
import { unitThreads, type Budget, type Grant, type GrantKind } from './budget.js';
import { unitCap, unitCgroups } from './cgroups.js';
import {
  clearUnitOutput, readUnitResult, runnerCommand, runnerEnded, stageMergeUnit, stageRunUnit, storeUnitOutput, unitArgv,
  type StagedUnit, type StockRunner, type TaskUnit,
} from './units.js';
import { stepsSaid } from './unit-forms.js';
import { twoPassOf } from './programs.js';
import { MutationPatch } from './mutation-launch.js';
import { executeSplitTask as runSplitTask, isSplitTask, type SplitTaskDriver as SharedSplitTaskDriver, type UnitExecutor } from './engine.js';
import { executeCollectTask, executeLoopTask, isCollectTask, isLoopTask, type StepTaskExecutor } from './loop.js';
import { readTestPieceBytesFrom } from './pieces.js';

export type { ExecuteOptions, ExecutionIds, ExecutionResult } from './cache.js';

/**
 * One execution body after its cache probe missed: a plain task, or one
 * piece or merge of a split task. The split task's planning stays local.
 */
export interface TaskBodyRequest {
  /** The repository's storage backend. */
  storage: StorageBackend;
  /** The repository identifier, a local path for the local backend. */
  repo: string;
  /** The task object's hash. */
  taskHash: string;
  /** The decoded task object. */
  task: TaskObject;
  /** Inputs in execution-identity order; a merge's may include its tag. */
  inputHashes: string[];
  /** The local attempt's identity, also used by the fallback. */
  ids: ExecutionIds;
  /** Runtime options, including cancellation, budget and graph name. */
  options: ExecuteOptions;
  /** Whether this runs a whole task or a unit planned by the split engine. */
  role: 'task' | 'unit';
  /** The logical task's hash for a unit. */
  logicalTaskHash?: string;
  /** The whole unit, including merge parts/range and whether it is its
   *  task's own execution. Present exactly when role is `unit`. */
  unit?: SplitUnit;
}

/**
 * Executes one body in place of the local spawn.
 *
 * @param request - The body whose execution cache missed
 * @param local - Executes the standard local body, with the original
 *   identity, process settings, scratch staging, budget, records and logs.
 *   An optional identity starts a fresh local attempt after a remote one;
 *   its inputs hash must remain the request's.
 * @returns The execution's result
 * @remarks
 * A hook that does not call `local` takes no local budget grant and creates
 * no local scratch directory. It owns its execution records and log writes,
 * and returns the identity of the attempt it records. A local fallback
 * defaults to `request.ids`. After a remote attempt, the fallback must use a
 * fresh identity so the successful retry sorts after the failed remote attempt
 * in execution history. The hook is runtime-only and never hashed.
 *
 * A mutation's launch ({@link LocalTaskRunner.executeMutation}) never comes to
 * it: its delta is applied in the process that ran its program, to collections
 * this runner stores, and one run elsewhere would be left unapplied, as would
 * the launch that relayed it.
 *
 * A body says of itself whether it stops units (`stopsUnits`): the runner it
 * is given to reads it there, so no host has to say it for the body.
 * @example
 * ```ts
 * const body: TaskBodyExecutor = async (request, local) => {
 *   console.log(request.options.taskName, request.role);
 *   return local();
 * };
 * const runner = new LocalTaskRunner(repo, budget, { body });
 * ```
 */
export type TaskBodyExecutor = ((
  request: TaskBodyRequest,
  local: (ids?: ExecutionIds) => Promise<ExecutionResult>,
) => Promise<ExecutionResult>) & {
  /**
   * Whether the body stops a unit that outgrows what it was started
   * expecting, and has it run again expecting more, as the budget's guard
   * does a local one: a body that runs each unit under a cap of its own, or
   * under the budget's guard. A split task's stages then start every unit at
   * once, as they do with no body. Absent, it does not, and a stage measures
   * one unit first. Read as each stage starts.
   */
  readonly stopsUnits?: boolean;
  /**
   * Whether the body runs a split task whole, as one execution planned
   * wherever it runs, in place of this runner planning it and handing the
   * body each unit (`TaskRunner.takesWhole`). The body is then called once,
   * with `role: 'task'`, and its `local` fallback plans the task here, as one
   * this runner runs on its own, each unit going through the body as usual.
   * Asked of a split task after its cache probe missed. Absent, the runner
   * plans every split task.
   */
  readonly takesWhole?: (taskHash: string, options: { taskName?: string }) => boolean;
};

/**
 * One detached call — a function's, or a one-shot's — before anything of it
 * has run here.
 */
export interface DetachedCallRequest {
  /** The repository the call runs for: its runner's own. */
  readonly repo: string;
  /** The call: its program, its arguments, its runner and its limits. */
  readonly spec: DetachedSpec;
  /** Its options: the storage it stages from, its signal, its name. */
  readonly options: DetachedRunOptions;
  /** The runner's budget, which a run of the call here takes a core from;
   *  absent when the runner's spawns are not budgeted. */
  readonly budget?: Budget;
  /** How the runner's processes run: the environment they start from, and
   *  the user and group they run as ({@link ProcessSettings}). */
  readonly settings: ProcessSettings;
}

/**
 * Runs one detached call in place of the local spawn.
 *
 * @param request - The call
 * @param local - Runs the call here, as the runner does with no hook: its
 *   environment materialized, its scratch directory, its budget grant and the
 *   runner's process settings. A spec given in place of the request's runs
 *   instead: the same call with the time it has left, say.
 * @returns The call's outcome
 * @remarks
 * A hook that does not call `local` takes no local budget grant, materializes
 * no environment and creates no scratch directory. A detached call writes
 * nothing durable, and neither does its hook for it. The hook is runtime-only;
 * an intake unit never reaches it.
 * @example
 * ```ts
 * const detached: DetachedCallExecutor = async (request, local) => {
 *   console.log(request.options.functionName);
 *   return local();
 * };
 * const runner = new LocalTaskRunner(repo, budget, { detached });
 * ```
 */
export type DetachedCallExecutor = (
  request: DetachedCallRequest,
  local: (spec?: DetachedSpec) => Promise<DetachedResult>,
) => Promise<DetachedResult>;

/** Runtime configuration of a local runner and its optional executors. */
export interface LocalTaskRunnerOptions extends ProcessSettings {
  /** Replaces task and split-unit bodies after cache misses. Intake units
   *  still run locally. */
  body?: TaskBodyExecutor;
  /** Replaces a detached call — a function's, or a one-shot's — before
   *  anything of it runs here. Intake units still run locally. */
  detached?: DetachedCallExecutor;
}

declare module './cache.js' {
  /** The local runner's own options: the process's budget, and how the
   *  execution's processes run — the environment they start from, and the
   *  user and group they run as ({@link ProcessSettings}), every runner's and
   *  every environment install's. */
  interface ExecuteOptions extends ProcessSettings {
    /** The process's budget (see {@link Budget}): a runner spawns only while
     *  its execution holds a core, and a split task's units take cores like any
     *  execution; each unit is granted threads from it, and on Linux and macOS
     *  its guard watches what the runners use. A split task run on its own
     *  keeps as many units in flight as the budget has cores. Runtime-only, and
     *  never seen by a remote backend. Absent, spawns are not budgeted. */
    budget?: Budget;
    /** Replaces the standard body of a task or split unit after its cache
     *  probe missed. Runtime-only; no grant is held unless it calls local. */
    body?: TaskBodyExecutor;
    /** Whether any stock runtime may run the execution in place of the one
     *  its task names: a record's program, which another runs where its east-c
     *  cannot run (`TaskExecuteOptions.anyRuntime`, #1573). Runtime-only, and
     *  never hashed. */
    anyRuntime?: boolean;
    /** What stands in for an east-c, by where the runner the execution runs
     *  under searched for one it could not run ({@link runnerSearchKey}): a unit
     *  {@link anyRuntime} lets run anywhere runs on it at once from there, and
     *  the unit that finds one adds it. Kept by the runner, so a runner that
     *  searches elsewhere tries its east-c again. Runtime-only. */
    standIns?: Map<string, StandIn>;
    /** What the delta the task emits is applied to in the same launch
     *  ({@link LocalTaskRunner.executeMutation}), and who is told how that
     *  ended. Runtime-only, and never hashed. */
    mutation?: MutationLaunch;
  }
}

// A test sets the pieces' sizes in the environment of the process e3 runs in:
// read each time pieces are planned, as a test that sets it around a run
// expects.
readTestPieceBytesFrom(() => process.env.E3_TEST_PIECE_BYTES);

/** The pool width — the most units in flight at once — of a task run on its
 *  own without a budget. */
const DEFAULT_POOL_WIDTH = 4;

/**
 * How the local runner starts a split task's stages: every unit at once, each
 * reserving an estimate, under a budget whose guard runs — which stops a unit
 * that takes the runners past the budget, and runs it again reserving what it
 * reached — and otherwise one unit alone, to measure. A body that replaces the
 * local one runs units the guard may not watch, so it measures too, unless it
 * says it stops a unit that outgrows what it was started expecting itself
 * (`TaskBodyExecutor.stopsUnits`).
 *
 * @param options - The execution's options: its budget and its body
 * @returns The first wave
 */
function localFirstWave(options: Pick<ExecuteOptions, 'budget' | 'body'>): 'measure' | 'estimate' {
  return options.budget?.guarded === true && (options.body === undefined || options.body.stopsUnits === true) ? 'estimate' : 'measure';
}

/**
 * TaskRunner implementation for local process execution.
 *
 * Spawns runner processes locally to execute tasks.
 * Used by the local CLI and e3-api-server for task execution.
 */
export class LocalTaskRunner implements TaskRunner {
  /**
   * @param repo - The repository the runner runs tasks of
   * @param budget - The process's budget: every runner this spawns — a
   *   task's, a unit's, a function call's — takes a core from it, and each
   *   unit is granted threads from it. Absent, spawns are not budgeted.
   * @param settings - How every process the runner starts runs — task and
   *   unit runners, function calls, intake units and environment installs: the
   *   environment it starts from, and the user and group it runs as
   *   ({@link ProcessSettings}), and optionally the executors that replace
   *   task and split-unit bodies and detached calls. Absent, this process's
   *   own settings, and everything run here.
   * @throws {Error} When the settings name a user or group on Windows.
   * @throws {RangeError} When a user or group id is not a non-negative
   *   integer.
   */
  constructor(private readonly repo: string, private readonly budget?: Budget, private readonly settings: LocalTaskRunnerOptions = {}) {
    checkProcessSettings(settings);
  }

  /** The runners, by command, that could not run an intake unit at all, with
   *  why: not tried again by this runner. */
  private readonly intakeUnusable = new Map<string, string>();

  /** What stands in for an east-c this runner could not run for a unit any
   *  runtime may run, by where it searched (`ExecuteOptions.standIns`): that
   *  east-c is not tried again from there. */
  private readonly standIns = new Map<string, StandIn>();

  /** A local runner takes in whole any delivery its machine holds. */
  readonly wholeIntakeLimit = null;

  /**
   * How a dataflow whose units this runner runs starts a split task's stages:
   * `estimate` under a budget whose guard runs, with no body replacing the
   * local one or with one that says it stops units itself, and `measure` otherwise —
   * as a task this runner runs on its own starts them
   * (`ExecuteOptions.firstWave`).
   */
  get firstWave(): 'measure' | 'estimate' {
    return localFirstWave({ budget: this.budget, body: this.settings.body });
  }

  /**
   * Whether this runner runs a split task whole: when its body says it does
   * (`TaskBodyExecutor.takesWhole`), and never without one.
   */
  takesWhole(taskHash: string, options: { taskName?: string }): boolean {
    return this.settings.body?.takesWhole?.(taskHash, options) === true;
  }

  async execute(
    storage: StorageBackend,
    taskHash: string,
    inputHashes: string[],
    options?: TaskExecuteOptions
  ): Promise<TaskResult> {
    return toTaskResult(await taskExecute(storage, this.repo, taskHash, inputHashes, this.taskOptions(options)));
  }

  /**
   * Runs a record's program, and applies the delta it emits in the same
   * launch, as {@link taskExecuteMutation} does.
   *
   * @param storage - Storage backend
   * @param spec - The program, its inputs, and what its delta is applied to
   * @param options - Execution options, as {@link execute} takes them
   * @returns The program's execution, and how its delta was applied
   */
  async executeMutation(storage: StorageBackend, spec: MutationSpec, options?: TaskExecuteOptions): Promise<MutationResult> {
    return taskExecuteMutation(storage, this.repo, spec, this.taskOptions(options));
  }

  /** A whole task's execution options, with this runner's own. */
  private taskOptions(options: TaskExecuteOptions | undefined): ExecuteOptions {
    return {
      force: options?.force,
      ...(options?.whole !== undefined && { whole: options.whole }),
      verbose: options?.verbose,
      taskName: options?.taskName,
      signal: options?.signal,
      onStdout: options?.onStdout,
      onStderr: options?.onStderr,
      budget: this.budget,
      expectedPeakBytes: options?.expectedPeakBytes,
      expectedPeakGuessed: options?.expectedPeakGuessed,
      expectedPeakWatch: options?.expectedPeakWatch,
      onPartitionProgress: options?.onPartitionProgress,
      onWaiting: options?.onWaiting,
      onRequeued: options?.onRequeued,
      extraEnv: options?.extraEnv,
      anyRuntime: options?.anyRuntime,
      width: options?.width,
      standIns: this.standIns,
      ...this.settings,
    };
  }

  async executeUnit(
    storage: StorageBackend,
    taskHash: string,
    unit: SplitUnit,
    options?: TaskExecuteOptions
  ): Promise<TaskResult> {
    return toTaskResult(await taskExecuteUnit(storage, this.repo, taskHash, unit, {
      force: options?.force,
      verbose: options?.verbose,
      taskName: options?.taskName,
      signal: options?.signal,
      onStdout: options?.onStdout,
      onStderr: options?.onStderr,
      budget: this.budget,
      expectedPeakBytes: options?.expectedPeakBytes,
      expectedPeakGuessed: options?.expectedPeakGuessed,
      expectedPeakWatch: options?.expectedPeakWatch,
      onWaiting: options?.onWaiting,
      onRequeued: options?.onRequeued,
      extraEnv: options?.extraEnv,
      anyRuntime: options?.anyRuntime,
      splitScope: options?.splitScope,
      standIns: this.standIns,
      ...this.settings,
    }));
  }

  /**
   * Whether an execution recorded `running` can still finish: its runner
   * process is alive, or the orchestrator recorded as its owner is
   * ({@link runningCanFinish}).
   */
  async executionAlive(
    storage: StorageBackend,
    taskHash: string,
    inputsHash: string,
    running: RunningExecution
  ): Promise<boolean> {
    return (await runningCanFinish(storage, this.repo, taskHash, inputsHash, running)) === true;
  }

  /**
   * Runs a detached call: through the runner's `detached` executor when it has
   * one, which runs it here only if it calls `local`, and here otherwise.
   */
  async runDetached(spec: DetachedSpec, options: DetachedRunOptions = {}): Promise<DetachedResult> {
    const local = (call: DetachedSpec = spec) => this.runDetachedHere(call, options);
    const { detached: hook, env, uid, gid } = this.settings;
    if (hook === undefined) return local();
    const settings: ProcessSettings = { ...(env !== undefined && { env }), ...(uid !== undefined && { uid }), ...(gid !== undefined && { gid }) };
    // An executor that throws before it waits on anything rejects the call,
    // as every other failure of it does
    return await hook({ repo: this.repo, spec, options, settings, ...(this.budget !== undefined && { budget: this.budget }) }, local);
  }

  /** Runs a detached call here: its environment materialized, in a scratch
   *  directory of the repository's, under the runner's budget and settings. */
  private async runDetachedHere(spec: DetachedSpec, options?: DetachedRunOptions): Promise<DetachedResult> {
    let extraBins: string[] | undefined = options?.extraBins;
    if (spec.environment && !extraBins) {
      if (!options?.storage) {
        throw new Error('runDetached: spec declares an environment but options.storage was not provided');
      }
      extraBins = await materializeEnvironment(options.storage, this.repo, spec.environment, this.settings);
    }
    return runDetached(spec, {
      signal: options?.signal,
      verbose: options?.verbose,
      // Anchor the runner-binary PATH walk at the repo's parent (the
      // project dir), matching the tracked path's walk-up in spawnAndCapture.
      runnerSearchDir: options?.runnerSearchDir ?? path.dirname(this.repo),
      extraBins,
      // The call runs in the repository's scratch root, as an execution does,
      // and a dataset argument is staged from the repository.
      storage: options?.storage,
      repo: this.repo,
      extraEnv: options?.extraEnv,
    }, this.budget, this.settings);
  }

  /**
   * Takes a delivery in through an `intake` unit on east-c, or on east-node
   * when e3 finds no east-c, under the runner's budget and settings
   * ({@link runIntake}). An
   * east-c that cannot run the unit at all is not tried again by this runner.
   */
  async intake(storage: StorageBackend, spec: IntakeSpec, options?: IntakeOptions): Promise<IntakeResult> {
    return runIntake(storage, this.repo, spec, {
      signal: options?.signal,
      budget: this.budget,
      // Anchored at the project, as a task's runner is found.
      runnerSearchDir: path.dirname(this.repo),
      ...this.settings,
    }, this.intakeUnusable);
  }
}

/**
 * Execute a single task.
 *
 * This is the core execution primitive. It:
 * 1. Computes the execution identity from task + inputs
 * 2. Checks cache (unless force=true)
 * 3. Marshals inputs to a scratch directory
 * 4. Builds the runner's argv from the task's body
 * 5. Runs the runner
 * 6. Stores the output and updates status
 *
 * A task whose work is split over an input — an East body on a stock runner,
 * emitting its output, with an input `e3.partition` marks — runs through the
 * engine instead (engine.ts): a unit per piece, each through these steps, and
 * the units that assemble their outputs.
 *
 * A loop (`e3.for`, `e3.while`) runs through its driver instead (loop.ts): a
 * step at a time, each task of a step through this function, under the name
 * `<loop>.<task>`. The task that collects what a loop's steps added walks
 * those steps and assembles their parts through the engine.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param taskHash - Hash of the task object
 * @param inputHashes - Array of input dataset hashes
 * @param options - Execution options
 * @returns Execution result
 */
export async function taskExecute(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inputHashes: string[],
  options: ExecuteOptions = {}
): Promise<ExecutionResult> {
  const inHash = inputsHash(inputHashes);
  const startTime = Date.now();

  // Step 1: Check cache (unless force)
  if (!options.force) {
    const cached = await probeExecutionCache(storage, repo, taskHash, inHash, options.executionAlive);
    if (cached !== null) return cached;
  }

  // Step 2: Generate a new execution ID, and read the task object
  const ids = { inHash, executionId: uuidv7(), startTime };
  const task = await readTaskObject(storage, repo, taskHash, inputHashes, ids, false);
  if (!('body' in task)) return task;

  // A unit of a task the engine assembles — a piece, or a merge — runs as the
  // task's body does. Under a budget the pool is as wide as its cores, and the
  // budget, not the pool, bounds the runner processes. This process drives the
  // stages, so it owns the task's execution unless its caller names another
  // owner, and each unit is probed with the caller's judgement of what still
  // runs. Its stages start every unit at once, each reserving an estimate,
  // where the budget's guard stops a unit that outgrows its share.
  const unitBody: UnitExecutor = (unitInputs, unitIds, merge, expectedPeakBytes, own, guessed, scope, expectedPeakWatch) =>
    runBody({ storage, repo, taskHash, task, inputHashes: unitInputs, ids: unitIds,
      options: {
        ...options,
        expectedPeakBytes,
        expectedPeakGuessed: guessed === true,
        ...(scope !== undefined && { splitScope: scope }),
        ...(expectedPeakWatch !== undefined && { expectedPeakWatch }),
      },
      role: 'unit', logicalTaskHash: taskHash, unit: { inputs: unitInputs, merge, own } });
  const staged: ExecuteOptions = { ...options, firstWave: options.firstWave ?? localFirstWave(options) };
  // A task of a loop's step, and the task that collects a loop's steps, keep
  // as many units in flight as the run the loop is part of, when its caller
  // says how wide that is: the dataflow would for a split task of its own. A
  // split task the dataflow hands over whole keeps the pool it had.
  const ofLoop = options.loopScope !== undefined || isCollectTask(task);
  const driver = async (): Promise<SplitTaskDriver> => ({
    width: Math.max(1, (ofLoop ? options.width : undefined) ?? options.budget?.cores ?? DEFAULT_POOL_WIDTH),
    owner: options.owner === undefined ? await processOwner() : options.owner,
    ...(options.executionAlive !== undefined && { executionAlive: options.executionAlive }),
  });

  if (isLoopTask(task) || isCollectTask(task)) {
    // A step's task runs as any task this runner runs — its cache probe, its
    // body and, when its work is split, the engine — under the loop's options
    // but those that are the loop's own execution's alone
    const shared: ExecuteOptions = {
      ...options, mutation: undefined, whole: undefined, expectedPeakBytes: undefined, expectedPeakGuessed: undefined, expectedPeakWatch: undefined, onPartitionProgress: undefined, splitScope: undefined,
    };
    const run: StepTaskExecutor = (stepTask, stepInputs, step) => taskExecute(storage, repo, stepTask, stepInputs, { ...shared, ...step });
    const { width, owner, executionAlive = localLiveness(repo) } = await driver();
    if (isLoopTask(task)) return executeLoopTask(storage, repo, taskHash, task, inputHashes, ids, options, run, { owner, executionAlive });
    return executeCollectTask(storage, repo, taskHash, task, inputHashes, ids, staged, run, unitBody, { width, owner, executionAlive });
  }

  if (isSplitTask(task)) {
    const planHere = async (attempt: ExecutionIds): Promise<ExecutionResult> =>
      executeSplitTask(storage, repo, taskHash, task, inputHashes, attempt, staged, unitBody, await driver());
    // Whole as the loop decided it, asked once; else as the body says
    const body = options.body;
    const whole = options.whole ?? body?.takesWhole?.(taskHash, { taskName: options.taskName }) === true;
    if (!whole || body === undefined) return planHere(ids);
    // The body runs it whole: its fallback plans it here, as above
    return body({ storage, repo, taskHash, task, inputHashes, ids, options, role: 'task' }, (attempt = ids) => {
      if (attempt.inHash !== ids.inHash) return Promise.reject(new Error('A local fallback cannot change its inputs hash'));
      return planHere(attempt);
    });
  }
  return runBody({ storage, repo, taskHash, task, inputHashes, ids, options, role: 'task' });
}

/**
 * Runs a record's program, and applies the delta it emits in the same launch:
 * a `patch` after it in its unit, so one process does both.
 *
 * @remarks
 * The delta is left as it is stored where the execution is served from the
 * cache. The options' body never runs the launch elsewhere
 * ({@link TaskBodyExecutor}).
 *
 * The execution's log says where the launch's time went, a step at a time;
 * and, of one that failed once its program had run, what it ran over, by
 * hash.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param spec - The program, its inputs, and what its delta is applied to
 * @param options - Execution options
 * @returns The program's execution, and how its delta was applied
 */
export async function taskExecuteMutation(
  storage: StorageBackend,
  repo: string,
  spec: MutationSpec,
  options: ExecuteOptions = {}
): Promise<MutationResult> {
  return launchMutation(spec, async (mutation) =>
    toTaskResult(await taskExecute(storage, repo, spec.taskHash, spec.inputHashes, { ...options, mutation })));
}

/**
 * Execute one unit of a task split into pieces, which the caller planned: a
 * piece, run as the task's program over the piece's inputs, or a merge of what
 * the pieces wrote. Served from the execution cache when the unit ran before,
 * unless `options.force`.
 *
 * The dataflow runs a split task's units through this, beside every other
 * task's; `taskExecute` runs a task on its own through the engine instead.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param taskHash - Hash of the task object
 * @param unit - The unit
 * @param options - Execution options
 * @returns The unit's execution result
 */
export async function taskExecuteUnit(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  unit: SplitUnit,
  options: ExecuteOptions = {}
): Promise<ExecutionResult> {
  const inHash = inputsHash(unit.inputs);
  if (!options.force) {
    const cached = await probeExecutionCache(storage, repo, taskHash, inHash, options.executionAlive);
    if (cached !== null) return cached;
  }
  const ids = { inHash, executionId: uuidv7(), startTime: Date.now() };
  const task = await readTaskObject(storage, repo, taskHash, unit.inputs, ids, !unit.own);
  if (!('body' in task)) return task;
  return runBody({ storage, repo, taskHash, task, inputHashes: unit.inputs, ids, options,
    role: 'unit', logicalTaskHash: taskHash, unit });
}

/** Calls the replacement only after a cache miss, before any local resource
 *  is acquired. Its fallback preserves every parameter of the local body. A
 *  mutation's launch is never handed to it ({@link TaskBodyExecutor}). */
function runBody(request: TaskBodyRequest): Promise<ExecutionResult> {
  const { storage, repo, taskHash, task, inputHashes, ids, options, unit } = request;
  const local = (attempt = ids) => {
    if (attempt.inHash !== ids.inHash) return Promise.reject(new Error('A local fallback cannot change its inputs hash'));
    return taskExecuteBody(storage, repo, taskHash, task, inputHashes, attempt, options,
      unit?.merge ?? null, request.role, unit === undefined ? false : !unit.own);
  };
  const launch = request.role === 'task' && options.mutation !== undefined;
  return options.body === undefined || launch ? local() : options.body(request, local);
}

/**
 * Probes the execution cache, which every runner serves a task or a unit from:
 * the latest attempt, when that attempt succeeded, with the peak its record
 * holds. A success followed by an attempt that failed or was cancelled is not
 * served, so the task runs again.
 *
 * A latest record still `running` that cannot finish is first rewritten as
 * `interrupted`, so it no longer reads as live. Whether it can finish is the
 * judgement of the runner that started it, which `alive` gives: a backend
 * whose executions run on other hosts passes its own, and one still running
 * there is left as it is. Absent, the probe judges as the local runner does,
 * on this host ({@link localLiveness}): it cannot once its runner and its
 * recorded owner have both exited, and one with no owner recorded is left
 * alone.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param taskHash - Hash of the task object
 * @param inHash - Combined inputs hash
 * @param alive - Whether an execution recorded `running` can still finish, as
 *   the runner that started it judges it (`TaskRunner.executionAlive`);
 *   absent, the local runner's judgement on this host
 * @returns The cached result, or `null` when the latest attempt is not a
 *   `success`
 */
export async function probeExecutionCache(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inHash: string,
  alive?: ExecutionLiveness,
): Promise<ExecutionResult | null> {
  return probeCache(storage, repo, taskHash, inHash, alive ?? localLiveness(repo));
}

/**
 * How a driver runs a split task on its own ({@link executeSplitTask}): as the
 * engine's, with its liveness optional.
 */
export interface SplitTaskDriver {
  /** The most units in flight at once, a positive integer. */
  readonly width: SharedSplitTaskDriver['width'];
  /** The owner the task's own execution is recorded under while its stages
   *  run, or `null` for none (see `SplitTask.open`). */
  readonly owner: SharedSplitTaskDriver['owner'];
  /**
   * Whether a unit recorded `running` can still finish, as the runner that
   * started it judges it — its `TaskRunner.executionAlive` — for each unit's
   * probe of the execution cache. A driver whose units run on other hosts
   * passes its runner's, so a unit still running elsewhere is left as it is and
   * handed to the executor, which attaches to it rather than running it again.
   * Absent, each probe judges as the local runner does, on this host.
   */
  readonly executionAlive?: ExecutionLiveness;
}

/**
 * Executes a task whose work is split over its inputs on its own, as the
 * engine's `executeSplitTask` does, with each unit's probe judging as the
 * local runner does, on this host, unless the driver gives its runner's
 * judgement.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param taskHash - Hash of the task object
 * @param task - The task, which `isSplitTask`
 * @param inputHashes - The task's input hashes
 * @param ids - The task's execution identity
 * @param options - Execution options: the run's signal, progress callback and
 *   `force`
 * @param execute - Runs one unit on a cache miss
 * @param driver - The pool's width, the owner of the task's execution, and
 *   the judgement of whether a unit recorded running can still finish
 * @param parts - The parts to assemble, in order, in place of pieces planned
 *   over the task's inputs (`SplitTask.open`); absent for a task that plans
 *   its pieces
 * @returns The task's execution result
 * @throws {RangeError} When the width is not a positive integer.
 * @throws The error of the lowest-index unit whose executor or cache probe
 *   threw, once the task's execution is recorded `error`.
 */
export async function executeSplitTask(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  task: TaskObject,
  inputHashes: string[],
  ids: ExecutionIds,
  options: ExecuteOptions,
  execute: UnitExecutor,
  driver: SplitTaskDriver,
  parts?: readonly string[],
): Promise<ExecutionResult> {
  return runSplitTask(storage, repo, taskHash, task, inputHashes, ids, options, execute, {
    ...driver,
    executionAlive: driver.executionAlive ?? localLiveness(repo),
  }, parts);
}

/**
 * The local runner's judgement of whether an execution recorded `running` can
 * still finish, as the execution cache's probe asks it on this host: not once
 * its runner and its recorded owner have both exited ({@link runningCanFinish}),
 * and a record with no owner is left alone, since nothing says whether it can.
 *
 * @param repo - Repository identifier
 * @returns The judgement
 */
function localLiveness(repo: string): ExecutionLiveness {
  return async (storage, taskHash, inHash, running) => (await runningCanFinish(storage, repo, taskHash, inHash, running)) !== false;
}

/**
 * Whether an execution recorded `running` can still finish.
 *
 * @remarks
 * It can while its runner process is alive, or while the orchestrator recorded
 * as its owner is: an owner outlives its runner between the runner's exit and
 * the record's write, where it hashes the output. It cannot once both have
 * exited, since nothing will ever write its outcome. With the runner gone and
 * no owner recorded, nothing says which.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param taskHash - Hash of the task object
 * @param inHash - Combined inputs hash
 * @param running - The execution's `running` record
 * @returns `true` when it can, `false` when it cannot, and `null` when its
 *   runner has exited and no owner is recorded
 */
async function runningCanFinish(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inHash: string,
  running: RunningExecution
): Promise<boolean | null> {
  if (await isProcessAlive(Number(running.pid), Number(running.pidStartTime), running.bootId)) return true;
  const owner = await storage.refs.executionOwnerRead(repo, taskHash, inHash, running.executionId);
  if (owner === null) return null;
  return isProcessAlive(Number(owner.pid), Number(owner.pidStartTime), owner.bootId);
}

/** Where a unit's runner is searched for, as {@link runCommand} searches: from
 *  the repository's parent and this process's working directory, along the
 *  `PATH` the runner starts from — as one key. */
function runnerSearchKey(repo: string, options: ExecuteOptions): string {
  return [path.dirname(repo), process.cwd(), pathOf(options.env ?? process.env) ?? ''].join('\n');
}

/** What may run a unit in place of an east-c that cannot. */
type StandIn = 'east_node' | 'east_py';

/**
 * Whether a unit may run on another runner where its own cannot run: its caller
 * lets any runtime run it — a record's program (#1573) — and its runner is
 * east-c naming no platform, so its program calls none and every runtime runs
 * it alike, and its task names no environment, whose own bins are where it
 * would find its runner.
 */
function mayStandIn(runner: StockRunner, task: TaskObject, options: ExecuteOptions): boolean {
  return options.anyRuntime === true && runner.type === 'east_c' && runner.value.platforms.length === 0 && task.environment.type === 'none';
}

/** A runner standing in for a unit's own, reading its inputs as that one was to. */
function standingIn(name: StandIn, runner: StockRunner): StockRunner {
  return variant(name, { platforms: [], decode: runner.value.decode });
}

/** The runner a unit runs on here: what stands in for an east-c its runner
 *  could not run from where it searches ({@link ExecuteOptions.standIns}), else
 *  its own. */
function unitRunnerHere(runner: StockRunner, task: TaskObject, repo: string, options: ExecuteOptions): StockRunner {
  const name = mayStandIn(runner, task, options) ? options.standIns?.get(runnerSearchKey(repo, options)) : undefined;
  return name === undefined ? runner : standingIn(name, runner);
}

/** One attempt at an execution's runners: its hold on the budget, the cgroup
 *  they run in and the cap on it, and the memory the attempt reserves. */
interface Attempt {
  grant: Grant | null;
  cgroup: string | null;
  cap: number | null;
  reservation: number;
}

/** How a runner's process ended. */
type RunnerEnd = Pick<SpawnAndCaptureResult, 'exitCode' | 'signal' | 'stoppedByE3' | 'timedOut' | 'error'>;

/** An attempt the guard, or its cgroup's cap, stopped: the memory the next
 *  attempt reserves, and why — for the execution's log, and as its caller's
 *  `onRequeued` hears it. */
interface Requeue {
  requeue: number;
  cause: string;
  reason: UnitRequeue['reason'];
  peak: number;
}

/** The standard execution body: scratch dir, input marshalling, the runner's
 *  argv, spawn, and the output through the store's door. The engine runs each
 *  unit of a split task through it.
 *
 *  What the argv is depends on the body. A command body — a custom task's —
 *  is its command IR, evaluated over the staged paths. An East body on a stock
 *  runner is a unit its `exec` runs. An East body on the `custom` runtime is its
 *  command given `run`'s arguments: `-i` for each input, `-o` and the program's
 *  file.
 *
 *  Given `merge`, the execution is a merge unit of a split task instead: the
 *  parts and the range are staged, and `inputHashes` are only the identity its
 *  record carries.
 *
 *  `kind` says what the execution is to the budget's guard: a split task's
 *  piece or merge (`unit`), which it stops past the budget, and which then
 *  runs again once the most it reached fits, or anything else (`task`).
 *  `isUnit` is what the execution's record says: every unit but the one a
 *  task whose input closes no piece runs as its own execution.
 *
 *  A unit any runtime may run (`anyRuntime`: a record's mutation or index,
 *  #1573) whose runner is east-c naming no platform runs on east-node where
 *  its east-c cannot run, as an intake does: an east-c that is not found,
 *  whose launcher finds no native binary, or that crashes records no result
 *  for the unit, so the unit runs again on east-node in the same attempt, its
 *  log saying why, and every later such unit its runner searches for a runner
 *  from the same place runs on east-node at once. Where no east-node starts
 *  either, as in a project whose one runner is east-py, it runs on east-py in
 *  the same way. An attempt e3 stopped, or its cap killed, is no east-c that
 *  could not run; neither is a run that recorded its failure.
 *
 *  Given a `mutation` (#1990), the unit's output is a delta, and a `patch` after
 *  the program applies it to the record, in the same process
 *  (`mutation-launch.ts`). The execution is recorded a success once there is an
 *  answer, applied or refused, and its option is then told it.
 *  @internal */
export async function taskExecuteBody(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  task: TaskObject,
  inputHashes: string[],
  ids: ExecutionIds,
  options: ExecuteOptions = {},
  merge: MergeParts | null = null,
  kind: GrantKind = 'task',
  isUnit: boolean = kind === 'unit',
): Promise<ExecutionResult> {
  const { inHash, executionId } = ids;
  // What spawns: a stock runner's `exec`, for an East body on a stock runtime,
  // and for a merge of what a loop's steps added, whose task runs no program
  // of its own; otherwise the author's own command.
  const stock = task.runner.type !== 'custom' && (task.body.type === 'east' || (merge !== null && task.body.type === 'collect'));
  // What the delta it emits is applied to in this launch: a mutation's program
  // is a whole task, never a unit of one, and runs on a stock runner.
  const mutation = stock && kind === 'task' && merge === null ? options.mutation : undefined;
  // The attempt's records, as every runner writes them.
  const attempt = new ExecutionAttempt(storage, repo, taskHash, inputHashes, ids, isUnit);

  /** Records an error e3 met before the runner ran. */
  const errorResult = (message: string, exitCode: number | null = null): Promise<ExecutionResult> =>
    attempt.recordError(message, exitCode);

  // Step 4: Create scratch directory inside the repository (or under
  // E3_SCRATCH_DIR), named after the execution attempt and this process — its
  // pid and start time — so no two attempts share one, in this process or
  // across processes, and a directory this process leaves behind if it dies is
  // swept once it is gone (execution/scratch.ts).
  const scratchDir = await executionScratchDir(repo, taskHash, inHash, executionId);
  await fs.mkdir(scratchDir, { recursive: true });

  // Where placing an object is a download, a stock runner's collections are
  // staged without their segments: it asks for each as it reads it, and the
  // fetcher places it, so the unit downloads what it reads.
  const fetcher = stock && storage.objects.placement === 'download' ? new SegmentFetcher(storage, repo, true) : null;
  let patching: MutationPatch | null = null;
  try {
    // The runner writes its output here, as the user it runs as.
    await giveDirectory(scratchDir, options);

    // Step 5: Marshal inputs to scratch dir. A stock runner only ever READS
    // its inputs, so they may share the object's storage, and it opens a
    // collection staged as its manifest, the segments linked beside it. A
    // command is arbitrary and could move or truncate the path, which through
    // a hard link would rewrite the object itself — so it gets copies, and a
    // collection spliced into one file.
    const staged = merge === null ? inputHashes : [...(merge.range === null ? [] : [merge.range]), ...merge.parts];
    // The collections a mutation may change are staged beside them, and what its
    // program is looked at meanwhile: a process that has not run it would else
    // wait for the store once more, to learn whether it is two functions. None
    // runs on past another's failure, into a directory being removed.
    const marshalling = marshalInputsToDir(storage, repo, scratchDir, staged, {
      link: stock,
      manifests: stock,
      ...(fetcher !== null && { fetcher, owner: options }),
    });
    const patchStaging = mutation === undefined ? Promise.resolve(null) : MutationPatch.stage(storage, repo, scratchDir, mutation.targets, options);
    // Staging the unit asks again, and says what is wrong with one that does not read
    const looking = mutation === undefined || task.body.type !== 'east' ? undefined : twoPassOf(storage, repo, task.body.value.program);
    await Promise.allSettled([marshalling, patchStaging, looking]);
    const patch = patching = await patchStaging;
    const inputPaths = await marshalling;
    const fetching = fetcher !== null && fetcher.size > 0;
    if (fetching) fetcher.start();

    // Step 6: What the runner runs, by the body: a unit, on the runner it runs
    // on — its own, or what stands in for an east-c that could not run it
    // (#1573) — whose argv is built at each spawn; or a command's argv.
    const outputPath = path.join(scratchDir, 'output.beast2');
    let toRun: { unit: TaskUnit; runner: StockRunner } | null = null;
    let args: string[] = [];
    if (merge !== null) {
      const unit = merge.range === null
        ? await stageMergeUnit(storage, repo, scratchDir, task, inputPaths, null, unitThreads(options.budget), fetching)
        : await stageMergeUnit(storage, repo, scratchDir, task, inputPaths.slice(1), inputPaths[0]!, unitThreads(options.budget), fetching);
      toRun = { unit, runner: unitRunnerHere(unit.runner, task, repo, options) };
    } else if (task.body.type === 'command') {
      // The e3 SDK's `customTask` wraps the user command in `["bash", "-c",
      // "<cmd-with-paths-interpolated>"]`. Bash treats `\` as an escape
      // character (e.g. `\U`, `\f`, `\b`), so a Windows backslash path mangles
      // the command string. Normalize separators here — bash + MSYS coreutils
      // (cp, sleep, …) accept `C:/path` form, node's `fs` is happy with either
      // separator on Windows, and runners using these paths as plain strings
      // (east-py, etc.) are unaffected. No-op on POSIX (`path.sep === '/'`).
      const toForwardSlash = (p: string) => p.split(path.sep).join('/');
      try {
        args = await evaluateCommandIr(storage, repo, task.body.value.commandIr, inputPaths.map(toForwardSlash), toForwardSlash(outputPath));
      } catch (err) {
        return await errorResult(`Failed to evaluate command IR: ${err}`);
      }
      if (args.length === 0) {
        return await errorResult('Command IR produced empty command');
      }
    } else if (task.body.type !== 'east') {
      // A loop, and what collects its steps, run no program of their own: the
      // loop's driver runs its step's tasks, and the engine the merges
      return await errorResult(`a ${task.body.type} task runs no program of its own, and was given to a runner as one`);
    } else if (task.runner.type === 'custom') {
      if (task.output.kind.type !== 'value') {
        return await errorResult(`the custom runtime runs a program that returns its output, and this task's output is ${task.output.kind.type}, which is emitted`);
      }
      const program = path.join(scratchDir, 'program.beast2');
      await storage.objects.materialize(repo, task.body.value.program, program, { link: false });
      args = [...task.runner.value.command, ...inputPaths.flatMap((input) => ['-i', input]), '-o', outputPath, program];
    } else {
      let unit: TaskUnit;
      try {
        unit = await stageRunUnit(storage, repo, scratchDir, task, inputPaths, unitThreads(options.budget), fetching, patch?.jobs);
      } catch (err) {
        if (err instanceof ObjectCorruptError) return await errorResult(`Failed to read the task's program: ${err.message}`);
        throw err;
      }
      toRun = { unit, runner: unitRunnerHere(unit.runner, task, repo, options) };
    }

    // Step 6.5: Materialize the task's declared execution environment (warm
    // cache hit after first use); its bin dir is prepended to the child PATH.
    let envBins: string[] = [];
    if (task.environment.type === 'some') {
      try {
        envBins = await materializeEnvironment(storage, repo, task.environment.value, options);
      } catch (err) {
        return await errorResult(`Failed to materialize environment: ${err instanceof Error ? err.message : err}`);
      }
    }

    /** The highest peak a unit's runner reported. */
    let peakBytes: number | undefined;

    /** A mutation's answer, once its launch has one: what stores the
     *  collections it changed, or why the record refuses it. */
    let apply: (() => Promise<MutationApply>) | null = null;
    /** What a mutation's log says of its launch: where its time went. */
    let launchSaid: string | null = null;

    /** Records an execution e3 stopped (`cancelled`, or an `error` naming
     *  the cause) or a signal ended (`failed`, exit code -1), appending
     *  `e3: <cause>` to its stderr log. Returned awaited: a promise returned
     *  unawaited from inside the `try` gets no handler until the `finally`
     *  has removed the scratch directory, so a record that cannot be written
     *  would be an unhandled rejection — which ends the process — rather than
     *  this execution's failure. */
    const stoppedResult = (outcome: 'cancelled' | 'error' | 'failed', cause: string): Promise<ExecutionResult> =>
      attempt.recordStopped(outcome, cause, peakBytes);

    // Step 7: Get boot ID for crash detection
    const bootId = await getBootId();

    // Under a budget, each attempt's runners run in a cgroup of their own
    // where e3's cgroup is delegated to it.
    const cgroups = options.budget === undefined ? null : await unitCgroups();
    const mib = (bytes: number): string => `${Math.round(bytes / 1024 ** 2)} MiB`;

    /** Runs one of an attempt's runners under what the attempt holds, and
     *  resolves with how its process ended and what it recorded for its unit,
     *  `null` for nothing that reads. */
    const runUnder = async (argv: string[], spawned: StagedUnit | null, held: Attempt): Promise<{ result: RunnerEnd; recorded: UnitResult | null }> => {
      const { grant, cgroup } = held;
      const result = await runCommand(attempt, cgroup === null ? argv : cgroups!.enter(cgroup, argv),
        bootId, scratchDir, options, envBins, stock,
        (pid, stop) => grant?.watch({ pid, stop, ...(cgroup !== null && { cgroup }) }));
      grant?.unwatch();
      const recorded = spawned === null ? null : await readUnitResult(spawned);
      if (recorded !== null) peakBytes = Math.max(peakBytes ?? 0, Number(recorded.peakBytes));
      return { result, recorded };
    };

    /** What a runner that was stopped comes to: the execution's record, or
     *  what to run again with when the guard or the attempt's cap stopped it;
     *  `null` when none of them, nor its time limit, did. The record names the
     *  cause, and so does the last line of the execution's stderr log. */
    const stoppedRunner = async (result: RunnerEnd, held: Attempt): Promise<ExecutionResult | Requeue | null> => {
      const { grant, cgroup, cap, reservation } = held;
      if (result.stoppedByE3 && options.signal?.aborted) {
        return await stoppedResult('cancelled', 'cancelled: e3 stopped the runner because the run was aborted');
      }
      // An engine unit the guard stopped runs again once the most it reached
      // fits. A user task, or a unit running alone, is stopped only when the
      // machine is nearly out of memory, which running it again would not
      // change.
      const stop = grant?.stopped ?? null;
      if (stop !== null) {
        if (kind === 'unit' && !(stop.reason === 'machine' && grant!.alone)) {
          const again = Math.max(reservation, stop.peak);
          const why = stop.reason === 'budget' ? `past the budget of ${mib(options.budget!.memory)}` : 'with the machine nearly out of memory';
          return {
            requeue: again,
            cause: `the guard stopped the runner at ${mib(stop.peak)}, ${why}: it runs again once ${mib(again)} fit`,
            reason: stop.reason,
            peak: stop.peak,
          };
        }
        return await stoppedResult('failed', `the guard stopped the runner at ${mib(stop.peak)}, with the machine nearly out of memory`);
      }
      if (cap !== null && await cgroups!.capKilled(cgroup!)) {
        return {
          requeue: cap,
          cause: `the runner outgrew its cap of ${mib(cap)}: it runs again under a cap of ${mib(unitCap(cap))}`,
          reason: 'cap',
          peak: cap,
        };
      }
      if (result.timedOut) {
        return await stoppedResult('error', `timed out: e3 stopped the runner after ${options.timeout} ms`);
      }
      return null;
    };

    /** Whether a runner's process never started: none was found, say. */
    const unstarted = (result: RunnerEnd): boolean => result.exitCode === null && result.signal === null;

    /** What a runner that could not run its unit said of it, beside how it
     *  ended: why it did not start, when it did not. */
    const unrunSaid = (runner: StockRunner, result: RunnerEnd): string =>
      `${runnerCommand(runner)} ${runnerEnded(result)}${unstarted(result) && result.error !== null ? ` (${result.error})` : ''}`;

    /** Spawns one attempt's runner, and resolves with the execution's record
     *  when it did not end well — `null` when it did, and what to run again
     *  with when the guard or the attempt's cap stopped it. A unit ends well
     *  only when its runner recorded an `ok` result, or a mutation's when it
     *  recorded why the record refuses the write: its program ran, and its delta
     *  is the execution's output either way. The result is the last thing a
     *  runner writes, so one that a signal ended after it had done its work. */
    const spawnRunner = async (argv: string[], spawned: StagedUnit | null, held: Attempt): Promise<ExecutionResult | Requeue | null> => {
      const { result, recorded } = await runUnder(argv, spawned, held);
      if (patch !== null && toRun !== null && recorded !== null) launchSaid = stepsSaid(toRun.unit.unit, recorded.steps);
      const done = recorded?.outcome.type === 'ok';
      if (result.exitCode !== 0) {
        const stopped = await stoppedRunner(result, held);
        if (stopped !== null) return stopped;
      } else if (spawned !== null && !done) {
        return await errorResult('the runner exited 0 without recording an ok result for its unit', 0);
      }
      if (result.exitCode === 0 || (done && result.signal !== null)) {
        if (patch !== null && done) apply = () => patch.store(recorded.steps);
        return null;
      }
      const refused = recorded === null ? null : patch?.refused(recorded.outcome) ?? null;
      if (refused !== null) {
        apply = () => Promise.resolve(refused);
        return null;
      }
      // An east-c that could not run the unit at all — none found, a launcher
      // with no native binary, a crash — recorded no result for it, and e3
      // stopped nothing: a unit any runtime may run runs on east-node, in the
      // same attempt, and so does every later one its runner runs from here, as
      // an intake falls back (#1573). Its log says why, after what east-c said.
      // Where no east-node starts in its place, it goes on to east-py; one that
      // did start has had its try
      if (toRun !== null && recorded === null && !result.stoppedByE3 && mayStandIn(toRun.unit.runner, task, options)) {
        const tried = toRun.runner;
        const next: StandIn | null = tried.type === 'east_c' ? 'east_node' : tried.type === 'east_node' && unstarted(result) ? 'east_py' : null;
        if (next !== null) {
          options.standIns?.set(runnerSearchKey(repo, options), next);
          toRun.runner = standingIn(next, toRun.unit.runner);
          await attempt.note(`${unrunSaid(tried, result)} without recording a result for the unit, so it runs on ${runnerCommand(toRun.runner)}`);
          // What a crash wrote goes first: a runner writes its output only where
          // nothing is.
          await clearUnitOutput(toRun.unit);
          return spawnRunner(unitArgv(toRun.runner, toRun.unit, options.verbose), toRun.unit, held);
        }
        // None of them is here: the log has named the others
        if (unstarted(result)) await attempt.note(unrunSaid(tried, result));
      }
      // What a mutation's launch ran over, where its patch was what failed or
      // nothing says what did: its objects are in the store, so its log has all
      // it takes to run it again. A program that failed says why itself, to
      // whoever made the write, and nothing follows its words
      if (patch !== null && toRun !== null && (recorded === null || recorded.steps.length === unitSteps(toRun.unit.unit.work).length)) {
        await attempt.note(`${launchSaid === null ? '' : `${launchSaid}; `}it ran task ${taskHash} over ${inputHashes.join(', ')}; ${patch.said()}`);
      }
      if (result.exitCode === null && result.signal !== null) {
        return await stoppedResult('failed', `runner killed by ${result.signal}`);
      }
      return await attempt.recordFailed(result.exitCode, result.error, peakBytes);
    };

    // Step 7.5: the process's budget. The runner spawns only once this
    // execution holds a core and the memory it expects to need, beside every
    // other runner the process spawns, and holds them until its last runner
    // process has exited. An execution the run aborts while it waits never
    // spawns: it is recorded cancelled, with no `running` record ever written.
    //
    // Step 8: Execute the command. An attempt the guard or its cap stopped is run
    // again from a clean directory, under the same execution, holding what it
    // reached.
    const watch = options.expectedPeakWatch;
    let reservation = (watch !== undefined ? watch.current() : options.expectedPeakBytes) ?? 0;
    // A guess from what the unit holds of its rows until an attempt is
    // requeued reserving what it reached, or another unit of the stage settles.
    let guessed = watch !== undefined ? watch.guessed() : options.expectedPeakGuessed === true;
    for (let attempts = 1; ; attempts++) {
      let grant: Grant | null = null;
      if (options.budget !== undefined) {
        let waited = false;
        let unwatchPeak: (() => void) | undefined;
        try {
          grant = await options.budget.acquire({
            memory: reservation,
            kind,
            signal: options.signal,
            onWaiting: () => {
              waited = true;
              options.onWaiting?.(reservation);
            },
            ...(attempts === 1 && watch !== undefined && {
              onQueued: (waiter) => {
                const sync = (): void => {
                  const next = watch.current() ?? 0;
                  const nextGuessed = watch.guessed();
                  if (next === reservation && nextGuessed === guessed) return;
                  if (!waiter.updateMemory(next)) return;
                  reservation = next;
                  guessed = nextGuessed;
                  if (waited) options.onWaiting?.(reservation);
                };
                unwatchPeak = watch.subscribe(sync);
                sync();
              },
            }),
          });
        } catch (err) {
          if (options.signal?.aborted) {
            return await stoppedResult('cancelled', 'cancelled: e3 did not start the runner because the run was aborted');
          }
          throw err;
        } finally {
          unwatchPeak?.();
          if (waited) options.onWaiting?.(null);
        }
      }
      let cgroup: string | null = null;
      let ended: ExecutionResult | Requeue | null;
      try {
        // A unit its stage has measured, or estimated from a peak the task
        // reached, is capped a margin above what it reserves; a unit measured
        // by nothing yet — none, or a guess from what it holds of its rows —
        // and a user task, are not.
        const cap = kind === 'unit' && reservation > 0 && !guessed ? unitCap(reservation) : null;
        if (cgroups !== null) {
          cgroup = await cgroups.create(`unit-${executionId.replaceAll('-', '')}-${attempts}`, cap).catch(() => null);
        }
        const held: Attempt = { grant, cgroup, cap: cgroup === null ? null : cap, reservation };
        // A unit runs on the runner it has come to: what stands in for its
        // east-c, once that could not run
        ended = await spawnRunner(toRun === null ? args : unitArgv(toRun.runner, toRun.unit, options.verbose), toRun?.unit ?? null, held);
      } finally {
        grant?.release();
        if (cgroup !== null) await cgroups!.remove(cgroup);
      }
      if (ended === null) break;
      if (!('requeue' in ended)) return ended;
      await attempt.note(ended.cause);
      options.onRequeued?.({ reason: ended.reason, peak: ended.peak, reserves: ended.requeue });
      if (toRun !== null) {
        await clearUnitOutput(toRun.unit);
      } else {
        await fs.rm(outputPath, { recursive: true, force: true });
      }
      reservation = ended.requeue;
      guessed = false;
      peakBytes = undefined;
    }

    // Step 9: take the output into the store through its door: a collection a
    // stock runner wrote is stored as the runner cut it, a segment at a time,
    // and one a custom command wrote is read and written again; any other
    // value is linked in as it stands — copied, when a runner run as another
    // user wrote it, so no object is that user's file. A multi-gigabyte
    // output never lands on this process's heap. Done before the scratch
    // cleanup in the `finally` below.
    // Its log is flushed while the output is stored: its runners have exited,
    // and a store that holds appends is waited on once for both (#1573). What
    // a mutation's patch wrote is stored beside its delta, and neither runs on
    // past the other's failure, into a directory being removed.
    const flushed = launchSaid === null ? attempt.flushLog() : attempt.note(launchSaid).then(() => attempt.flushLog());
    const storing = toRun !== null
      ? storeUnitOutput(storage, repo, toRun.unit)
      : storeDatasetFile(storage, repo, outputPath, { canonical: stock });
    let stored: Awaited<ReturnType<typeof storedBeside>>;
    try {
      stored = await storedBeside(storing, apply === null ? null : { store: apply });
    } catch (err) {
      return await attempt.recordError(`Failed to read output: ${err}`, 0, flushed);
    }
    const succeeded = await attempt.recordSuccess(stored.outputHash, peakBytes, flushed);
    if (stored.applied !== undefined) mutation!.answered(executionId, stored.applied);
    return succeeded;
  } finally {
    // Nothing more is asked for once the runners have exited.
    await Promise.all([fetcher?.stop(), patching?.stop()]);
    // Cleanup scratch directory
    try {
      await fs.rm(scratchDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * Run a command and capture output.
 *
 * Composes the persistence-free `spawnAndCapture` (processExec.ts) with the
 * tracked path's storage writes, the attempt's (`attempt.ts`): its log's
 * appends for both streams, and its owner and its `running` status (with pid)
 * once the child has spawned.
 *
 * Each stream's appends run one at a time and the chunks that queue behind one
 * are coalesced; a chunk counts as pending until its append settles, so a
 * runner that writes faster than the log is appended blocks on its pipe.
 *
 * `onRunner` is given the runner's pid and the stop an abort makes as soon as
 * it has spawned, for the budget's guard to watch it by.
 */
async function runCommand(
  attempt: ExecutionAttempt,
  args: string[],
  bootId: string,
  scratchDir: string,
  options: ExecuteOptions,
  extraBins: string[] = [],
  stdinLifeline = false,
  onRunner?: (pid: number, stop: () => void) => void,
): Promise<RunnerEnd> {
  const stdoutLog = attempt.log('stdout');
  const stderrLog = attempt.log('stderr');

  let result: Awaited<ReturnType<typeof spawnAndCapture>>;
  try {
    result = await spawnAndCapture(args, scratchDir, {
      timeoutMs: options.timeout,
      signal: options.signal,
      stdinLifeline,
      // Runners (`east-node`, `east-c`) are typically installed as project
      // devDeps and exposed on `node_modules/.bin`. Walk up from BOTH the
      // repo and process.cwd() — the nearest .bin often lacks the runner
      // (it's hoisted to the workspace root).
      extraBins,
      searchDirs: [path.dirname(attempt.repo), process.cwd()],
      env: options.env,
      uid: options.uid,
      gid: options.gid,
      extraEnv: options.extraEnv,
      // Tee stdout - use storage.logs.append for log persistence
      onStdout: (str) => {
        const appended = stdoutLog.push(str);
        if (options.onStdout) {
          options.onStdout(str);
        }
        return appended;
      },
      // Tee stderr — persist to storage.logs; spawnAndCapture keeps the
      // in-memory tail that the error message includes on non-zero exit.
      onStderr: (str) => {
        const appended = stderrLog.push(str);
        if (options.onStderr) {
          options.onStderr(str);
        }
        return appended;
      },
      // Write running status with actual child PID
      onSpawned: async (pid, stop) => {
        if (pid !== null) onRunner?.(pid, stop);
        const startedAt = new Date();
        // The owner sidecar first: this process, which alone writes the
        // outcome, unless the caller names another owner or none. The local
        // judgement never repairs a `running` record with no owner, so every
        // one has its owner before it is written, and a process killed between
        // the two leaves no `running` record at all. One whose owner cannot be
        // recorded is recorded `error` before the spawn fails.
        const owner = options.owner === undefined ? await processOwner() : options.owner;
        await attempt.recordOwner(owner, startedAt);
        const pidStartTime = await getPidStartTime(pid ?? -1);
        await attempt.recordRunning({ pid: BigInt(pid ?? -1), pidStartTime: BigInt(pidStartTime ?? -1), bootId }, startedAt);
      },
    });
  } finally {
    // Every chunk the runner wrote is in its log before this returns — or
    // throws, when the spawn fails after the runner has written.
    await Promise.all([stdoutLog.idle(), stderrLog.idle()]);
  }

  return {
    exitCode: result.exitCode,
    signal: result.signal,
    stoppedByE3: result.stoppedByE3,
    timedOut: result.timedOut,
    error: result.error,
  };
}
