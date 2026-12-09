/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Layer 2 formal verification: Deterministic Simulation Testing (DST) cluster
 * combining {@link FaultInjectingStorage}, {@link SimulatedClock},
 * {@link InProcessUnitRunner}, Multi-Instance API Mode, Step Functions Amnesia
 * Mode, concurrent retention-window GC, and {@link assertReferentialIntegrity}.
 *
 * @packageDocumentation
 */

import {
  IntegerType,
  StringType,
  decodeBeast2For,
  encodeBeast2For,
  equalFor,
  lessFor,
  some,
  variant,
} from '@elaraai/east';
import { randomStream, type PlatformFunction } from '@elaraai/east/internal';
import {
  DataflowExecutionStateType,
  WorkspaceRecordType,
  decodeTaskObject,
  type DataflowRun,
  type TaskExecutionRecord,
} from '@elaraai/e3-types';
import { LocalOrchestrator } from '../dataflow/orchestrator/LocalOrchestrator.js';
import { cloneExecutionState } from '../dataflow/state-store/clone.js';
import { stateWithoutEvents } from '../dataflow/state-store/events.js';
import {
  ALIGN_BARRIER_THRESHOLD,
  stepApplyTreeUpdate,
  stepCancel,
  stepCheckVersionConsistency,
  stepDetectInputChanges,
  stepEngageAlignBarrier,
  stepFinalize,
  stepFlushAndClearAlignBarrier,
  stepGetReady,
  stepHasUnbarredAncestorRoot,
  stepInitialize,
  stepInvalidateTasks,
  stepIsComplete,
  stepPrepareTaskAtomic,
  stepTaskCompleted,
  stepTaskFailed,
  stepTaskMergeCompleted,
  stepTaskMergeStarted,
  stepTaskResultStale,
  stepTaskSplit,
  stepTaskStarted,
  stepTasksSkipped,
  stepTasksWaiting,
  stepTryForwardCache,
  stepYield,
  waitingTasks,
} from '../dataflow/steps.js';
import { findAffectedTasks } from '../dataflow.js';
import { inputVersionVector, mergeVersionVectors } from '../dataset-refs.js';
import { recordAdvanceLoadFeed, recordLoad } from '../record-load.js';
import type {
  DataflowExecutionState,
  FinalizeResult,
  Mutable,
  TaskState,
} from '../dataflow/types.js';
import { SplitTask, isSplitTask, type ThrownUnit } from '../execution/engine.js';
import { toTaskResult } from '../execution/attempt.js';
import type { ExecutionResult } from '../execution/cache.js';
import type { TaskResult } from '../execution/interfaces.js';
import { inputsHash, resolveLoadExecutionById } from '../executions.js';
import { workspaceFindLoadTask } from '../tasks.js';
import { repoGc, repoGcStep, type GcOptions, type GcResult, type GcStep, type GcStepOptions } from '../gc.js';
import { TASKS_LOCK } from '../running-work.js';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import type { LockHandle, StorageBackend } from '../storage/interfaces.js';
import {
  AmbiguousWriteError,
  CloudPayloadLimitError,
  FaultInjectingStorage,
  InProcessUnitRunner,
  MAX_SFN_STATE_BYTES,
  SimulatedClock,
  SimulatedTransientError,
  sfnEnvelopeBytes,
  type FaultPolicy,
} from './sim-runner.js';

export * from './sim-runner.js';

const encodeExecutionState = encodeBeast2For(DataflowExecutionStateType);
const decodeWorkspaceRecord = decodeBeast2For(WorkspaceRecordType);
const intLess = lessFor(IntegerType);

/** One independent simulated API/orchestrator instance sharing a cluster backend. */
export interface SimulatedInstance {
  /** Unique instance identifier. */
  readonly id: string;
  /** Isolated `StorageBackend` view with its own empty `hashMemo` cache identity. */
  readonly storage: StorageBackend;
  /** Independent `LocalOrchestrator` backed by the cluster's shared `ExecutionStateStore`. */
  readonly orchestrator: LocalOrchestrator;
  /** Independent `InProcessUnitRunner` sharing cluster session liveness & logical clock. */
  readonly runner: InProcessUnitRunner;
}

/** Options for {@link SimulatedCluster.runStepFunctionDataflow}. */
export interface StepFunctionAmnesiaOptions {
  /** Workspace to execute. */
  readonly workspace: string;
  /** Optional hook invoked once BETWEEN every stateless Step Functions step (monotonic `stepIndex`: 0, 1, 2, ...). */
  readonly betweenSteps?: (stepIndex: number, state: DataflowExecutionState) => Promise<void> | void;
  /** Optional hook invoked right AFTER `readWake` + final `stepDetectInputChanges` and immediately BEFORE conditional `store.update(candidate, { expectedWake })`. */
  readonly beforeFinalizeUpdate?: (candidate: DataflowExecutionState) => Promise<void> | void;
  /** Optional step index at which to inject a stateless Lambda crash and exercise `stepYield` crash recovery. */
  readonly simulateCrashAtStep?: number;
  /** Maximum step iterations before failing as non-terminating (default `250`). */
  readonly maxSteps?: number;
  /** Enforce AWS Step Functions 256 KiB Base64-JSON payload ceiling on every step handoff (default `true`). */
  readonly enforceSfnLimit?: boolean;
  /** Override SFN state payload limit in bytes (default {@link MAX_SFN_STATE_BYTES}). */
  readonly sfnLimitBytes?: number;
  /** Maximum retries on transient/ambiguous state store errors per step (default `8`). */
  readonly maxStateRetries?: number;
}

/** Summary returned by {@link SimulatedCluster.runStepFunctionDataflow}. */
export interface StepFunctionAmnesiaResult {
  /** Finalize result produced by `stepFinalize` (or `null` when cancelled). */
  readonly finalized: FinalizeResult;
  /** Number of stateless amnesia step boundaries crossed. */
  readonly stepsExecuted: number;
  /** Maximum serialized Step Functions Base64-JSON handoff size observed (in bytes). */
  readonly maxSfnStateBytes: number;
  /** Execution ID of the completed run. */
  readonly executionId: string;
  /** Number of split-task unit executions driven across stateless reloads. */
  readonly splitUnitsExecuted: number;
  /** Number of times the coordinated alignment barrier engaged during the run. */
  readonly alignBarrierEngagements: number;
  /** Number of finalize retries caused by `'wake_changed'`. */
  readonly wakeRetries: number;
}

/** Options for {@link SimulatedCluster}. */
export interface SimulatedClusterOptions {
  /** Deterministic PRNG seed (default `0xe3_d570`). */
  readonly seed?: number;
  /** Repository name (default `'sim-repo'`). */
  readonly repo?: string;
  /** Initial logical clock epoch ms (defaults to `SimulatedClock` default). */
  readonly initialClockMs?: number;
  /** Optional simulated exclusive lock lease TTL in ms (driven by `cluster.clock`). */
  readonly lockTtlMs?: number;
  /** Optional custom underlying backend (defaults to fresh `InMemoryStorage` wired to `cluster.clock`). */
  readonly innerStorage?: StorageBackend;
  /** Fault injection policy applied to the shared backend. */
  readonly faultPolicy?: FaultPolicy;
  /** Platform packages passed to spawned `InProcessUnitRunner` instances. */
  readonly platforms?: Readonly<Record<string, readonly PlatformFunction[]>>;
}

/**
 * Deterministic Simulation Testing cluster combining a shared
 * {@link FaultInjectingStorage}, {@link SimulatedClock}, multi-instance API
 * workers (with isolated RAM caches and shared cluster session liveness),
 * Step Functions Amnesia dataflow driver (with real locks, split-task stepping,
 * and Base64-JSON SFN limits), and {@link SimulatedClock}-driven GC.
 */
export class SimulatedCluster {
  readonly repo: string;
  readonly clock: SimulatedClock;
  /** Unwrapped underlying storage backend (safe for fault-free invariant assertions). */
  readonly rawStorage: StorageBackend;
  readonly storage: FaultInjectingStorage;
  readonly rand: () => number;
  /** Live session IDs across all active cluster workers (used by `executionAlive`). */
  readonly aliveSessions = new Set<string>();
  private readonly platforms?: Readonly<Record<string, readonly PlatformFunction[]>>;
  private instanceSeq = 0;

  constructor(options: SimulatedClusterOptions = {}) {
    const seed = options.seed ?? 0xe3_d570;
    this.repo = options.repo ?? 'sim-repo';
    this.clock = new SimulatedClock(options.initialClockMs);
    this.rand = randomStream(seed);
    this.platforms = options.platforms;
    this.rawStorage = options.innerStorage ?? new InMemoryStorage({
      now: () => this.clock.now(),
      ...(options.lockTtlMs !== undefined && { lockTtlMs: options.lockTtlMs }),
    });
    this.storage = new FaultInjectingStorage(this.rawStorage, { seed, ...options.faultPolicy });
  }

  /** Generates a deterministic valid UUIDv7 stamped with the cluster's simulated clock. */
  nextId(): string {
    return this.clock.nextUuidv7(this.rand);
  }

  /** Initializes the simulated repository if it does not yet exist. */
  async init(): Promise<void> {
    if (!(await this.storage.repos.exists(this.repo))) {
      await this.storage.repos.create(this.repo);
    }
  }

  /**
   * Spawns a fresh, isolated server instance sharing the cluster's storage &
   * live-session registry, with its own empty `hashMemo` cache view,
   * `LocalOrchestrator`, and `InProcessUnitRunner`.
   */
  createInstance(): SimulatedInstance {
    const id = `api-${++this.instanceSeq}`;
    const runner = new InProcessUnitRunner({
      repo: this.repo,
      sessionId: id,
      aliveSessions: this.aliveSessions,
      now: () => this.clock.now(),
      nextId: () => this.nextId(),
      ...(this.platforms !== undefined && { platforms: this.platforms }),
    });
    const isolatedStorage = this.storage.createIsolatedView();
    const orchestrator = new LocalOrchestrator(isolatedStorage.runStates(this.repo));
    return { id, storage: isolatedStorage, orchestrator, runner };
  }

  /**
   * Executes a workspace dataflow in **Step Functions Amnesia Mode**:
   * - Holds real L1 (`TASKS_LOCK` shared) -> L2 (`ws` shared) -> L3 (`ws#dataflow` exclusive)
   *   locks (releasing L2 before L3 before L1 in `finally`).
   * - Between every step boundary, discards ALL in-process state, swaps in a
   *   fresh isolated `StorageBackend` view (wiping all 11 module-level `hashMemo`
   *   caches!), reloads state through BEAST2 encode+decode, and spawns a fresh runner.
   * - Enforces conservative Base64-in-JSON 256 KiB Step Functions payload limits.
   * - Drives both normal tasks and split tasks (`SplitTask.open` + per-unit
   *   `executeUnit` + `advance`) across stateless reloads.
   * - Never calls `stepYield` unconditionally on `waiting` or `deferred` tasks;
   *   only yields on explicit crash/recovery or `handedBack` outcomes.
   *
   * @param options - Workspace, inter-step chaos hook, crash injection, and payload limits
   * @returns Completion summary with step count, split unit count, and max SFN payload bytes
   */
  async runStepFunctionDataflow(options: StepFunctionAmnesiaOptions): Promise<StepFunctionAmnesiaResult> {
    const maxSteps = options.maxSteps ?? 250;
    const enforceSfn = options.enforceSfnLimit !== false;
    const sfnLimit = options.sfnLimitBytes ?? MAX_SFN_STATE_BYTES;
    const maxRetries = options.maxStateRetries ?? 8;
    const executionId = this.nextId();
    let maxSfnStateBytes = 0;
    let splitUnitsExecuted = 0;
    let alignBarrierEngagements = 0;
    let wakeRetries = 0;

    // Acquire real locks in strict 4-level order: L1 TASKS(shared) -> L2 ws(shared) -> L3 ws#dataflow(excl)
    const tasksLock: LockHandle | null = await this.storage.locks.acquire(
      this.repo,
      TASKS_LOCK,
      variant('dataflow', null),
      { mode: 'shared', wait: true },
    );
    if (tasksLock === null) throw new Error('Step Functions Amnesia: could not acquire TASKS_LOCK (shared)');
    let wsSharedLock: LockHandle | null = null;
    let dfLock: LockHandle | null = null;

    try {
      wsSharedLock = await this.storage.locks.acquire(
        this.repo,
        options.workspace,
        variant('dataflow', null),
        { mode: 'shared', wait: true },
      );
      if (wsSharedLock === null) throw new Error(`Step Functions Amnesia: workspace '${options.workspace}' locked`);
      dfLock = await this.storage.locks.acquire(
        this.repo,
        `${options.workspace}#dataflow`,
        variant('dataflow', null),
        { mode: 'exclusive', wait: true },
      );
      if (dfLock === null) throw new Error(`Step Functions Amnesia: dataflow '${options.workspace}#dataflow' locked`);

      const assertSfnPayload = (label: string, state: DataflowExecutionState): void => {
        const rawBytes = encodeExecutionState(stateWithoutEvents(state)).byteLength;
        const wireBytes = sfnEnvelopeBytes(rawBytes);
        if (wireBytes > maxSfnStateBytes) maxSfnStateBytes = wireBytes;
        if (enforceSfn && wireBytes > sfnLimit) {
          throw new CloudPayloadLimitError('sfn', `${label} (${options.workspace}/${executionId})`, wireBytes, sfnLimit);
        }
      };

      const withRetry = async <T>(op: () => Promise<T>): Promise<T> => {
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          try {
            return await op();
          } catch (err) {
            if (err instanceof SimulatedTransientError && attempt < maxRetries) continue;
            throw err;
          }
        }
        throw new Error('Step Functions Amnesia: retry budget exhausted');
      };

      const persistState = async (
        stepStorage: StorageBackend,
        label: string,
        state: DataflowExecutionState,
      ): Promise<void> => {
        assertSfnPayload(label, state);
        const store = stepStorage.runStates(this.repo);
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          try {
            const outcome = await store.update(state);
            if (outcome === 'applied') return;
            throw new Error(`Step Functions Amnesia: stateStore.update(${label}) returned '${outcome}'`);
          } catch (err) {
            if (err instanceof AmbiguousWriteError) {
              // Commit already landed durably on storage before simulated timeout: verify on reload!
              const check = await withRetry(() => store.read(this.repo, options.workspace, executionId));
              if (check !== null) return;
              continue;
            }
            if (err instanceof SimulatedTransientError && attempt < maxRetries) continue;
            throw err;
          }
        }
        throw new Error(`Step Functions Amnesia: persistState(${label}) exhausted retries`);
      };

      const reload = async (stepStorage: StorageBackend): Promise<DataflowExecutionState> => {
        const fresh = await withRetry(() => stepStorage.runStates(this.repo).read(this.repo, options.workspace, executionId));
        if (fresh === null) throw new Error(`Amnesia reload failed: execution ${executionId} disappeared`);
        assertSfnPayload('reload', fresh);
        return fresh;
      };

      const taskExecutions = new Map<string, TaskExecutionRecord>();
      let pkgRef = '';
      const wsBytes = await withRetry(() => this.storage.refs.workspaceRead(this.repo, options.workspace));
      if (wsBytes !== null) {
        const rec = decodeWorkspaceRecord(wsBytes);
        if (rec.type === 'some') pkgRef = `${rec.value.packageName}@${rec.value.packageVersion}`;
      }

      const initStorage = this.storage.createIsolatedView();
      const initResult = await withRetry(() => stepInitialize(initStorage, this.repo, options.workspace, executionId));
      assertSfnPayload('initialize', initResult.state);
      await withRetry(() => initStorage.runStates(this.repo).create(initResult.state));

      let stepsExecuted = 0;
      let crashInjected = false;
      let needCrashRecovery = false;

      for (;;) {
        if (stepsExecuted >= maxSteps) {
          throw new Error(`Step Functions Amnesia run exceeded maxSteps=${maxSteps} without converging`);
        }

        // Fresh stateless Lambda invocation: brand-new isolated storage view (zero RAM hashMemo cache!)
        const stepStorage = this.storage.createIsolatedView();
        let state = await reload(stepStorage);
        const currentStepIndex = stepsExecuted++;

        if (options.betweenSteps !== undefined) {
          await options.betweenSteps(currentStepIndex, state);
          state = await reload(stepStorage);
        }

        // Only run `stepYield` when recovering from an actual crash / yielded execution!
        if (needCrashRecovery) {
          needCrashRecovery = false;
          stepYield(state);
          await persistState(stepStorage, 'crash-yield-recover', state);
          continue;
        }

        // Check for reactive root input edits made by concurrent writers
        const detected = await withRetry(() => stepDetectInputChanges(stepStorage, state));
        if (detected.changes.length > 0) {
          const graph = state.graph.type === 'some' ? state.graph.value : null;
          const affectedDirect = graph === null ? [] : findAffectedTasks(graph, detected.changes);
          const affectedLoadTargets = graph === null
            ? []
            : affectedDirect
                .map((name) => graph.tasks.find((t) => t.name === name))
                .filter((t) => t !== undefined && t.load.type === 'some')
                .map((t) => ({ path: t!.output }));
          const affectedExpanded = graph === null || affectedLoadTargets.length === 0
            ? affectedDirect
            : [...new Set([...affectedDirect, ...findAffectedTasks(graph, affectedLoadTargets)])];
          const affected = graph === null
            ? []
            : affectedExpanded.filter(
                (name) => graph.tasks.find((t) => t.name === name)?.load.type === 'none',
              );
          const hadUnconverged = affected.some((name) => {
            const st = state.tasks.get(name)?.status;
            return st !== 'completed' && st !== 'failed' && st !== 'skipped' && st !== 'waiting';
          });
          const inv = stepInvalidateTasks(state, detected.changes);
          (state as Mutable<DataflowExecutionState>).reexecuted = state.reexecuted + BigInt(inv.invalidated.length);
          if (affected.length > 0 && hadUnconverged) {
            (state as Mutable<DataflowExecutionState>).alignStalls = state.alignStalls + 1n;
            if (!intLess(state.alignStalls, ALIGN_BARRIER_THRESHOLD)) {
              await withRetry(() => stepEngageAlignBarrier(stepStorage, state, affected, detected.changes.map((c) => c.path)));
              alignBarrierEngagements++;
            }
          }
          await persistState(stepStorage, 'invalidate', state);
          continue;
        }

        if (stepIsComplete(state)) {
          if (state.alignBarrier.size > 0 || state.pinnedOutputs.size > 0) {
            await withRetry(() => stepFlushAndClearAlignBarrier(stepStorage, state, { force: true }));
            await persistState(stepStorage, 'clear-barrier', state);
            continue;
          }
          const expectedWake = state.filter.type === 'none' && state.failed === 0n
            ? await withRetry(() => stepStorage.runStates(this.repo).readWake(this.repo, options.workspace))
            : undefined;
          const finalScan = await withRetry(() => stepDetectInputChanges(stepStorage, state));
          if (finalScan.changes.length > 0) {
            const inv = stepInvalidateTasks(state, finalScan.changes);
            (state as Mutable<DataflowExecutionState>).reexecuted = state.reexecuted + BigInt(inv.invalidated.length);
            await persistState(stepStorage, 'final-scan-invalidate', state);
            continue;
          }
          const candidate = cloneExecutionState(state);
          const { result: finalized } = stepFinalize(candidate);
          assertSfnPayload('finalize', candidate);
          if (options.beforeFinalizeUpdate !== undefined) {
            await options.beforeFinalizeUpdate(candidate);
          }
          const store = stepStorage.runStates(this.repo);
          const outcome = await withRetry(async () => {
            try {
              return await store.update(candidate, expectedWake !== undefined ? { expectedWake } : undefined);
            } catch (err) {
              if (err instanceof AmbiguousWriteError) {
                const check = await withRetry(() => store.read(this.repo, options.workspace, executionId));
                if (check !== null && check.status === candidate.status) return 'applied' as const;
                throw new SimulatedTransientError('ambiguous-finalize');
              }
              throw err;
            }
          });
          if (outcome === 'wake_changed') {
            wakeRetries++;
            continue;
          }
          if (outcome !== 'applied') {
            throw new Error(`Step Functions Amnesia: stateStore.update(finalize) returned '${outcome}'`);
          }
          const outputVersions = new Map<string, string>();
          if (candidate.graph.type === 'some') {
            for (const task of candidate.graph.value.tasks) {
              if (task.load.type === 'some') continue;
              const ts = candidate.tasks.get(task.name);
              if (ts && ts.outputHash.type === 'some') {
                outputVersions.set(task.output, ts.outputHash.value);
              }
            }
          }
          const runRecord: DataflowRun = {
            runId: executionId,
            workspaceName: options.workspace,
            packageRef: pkgRef,
            startedAt: candidate.startedAt,
            completedAt: some(this.clock.date()),
            status: finalized.success
              ? variant('completed', {})
              : variant('failed', { failedTask: '', error: 'Dataflow failed' }),
            inputVersions: new Map(candidate.inputSnapshot),
            outputVersions: some(outputVersions),
            taskExecutions,
            summary: {
              total: BigInt(candidate.tasks.size),
              completed: candidate.executed + candidate.cached,
              cached: candidate.cached,
              failed: candidate.failed,
              skipped: candidate.skipped,
              reexecuted: candidate.reexecuted,
            },
          };
          await withRetry(() => stepStorage.refs.dataflowRunWrite(this.repo, options.workspace, runRecord));
          return { finalized, stepsExecuted, maxSfnStateBytes, executionId, splitUnitsExecuted, alignBarrierEngagements, wakeRetries };
        }

        const ready = stepGetReady(state);
        if (ready.length === 0) {
          if (state.alignBarrier.size > 0 || state.pinnedOutputs.size > 0) {
            const cleared = await withRetry(() => stepFlushAndClearAlignBarrier(stepStorage, state));
            if (cleared) {
              await persistState(stepStorage, 'clear-barrier-idle', state);
              continue;
            }
          }
          // Check if only deferred tasks remain while no task is running — engage barrier / un-defer
          const deferred = [...state.tasks.values()].filter((t) => t.status === 'deferred').map((t) => t.name);
          if (deferred.length > 0) {
            await withRetry(() => stepEngageAlignBarrier(stepStorage, state, deferred));
            alignBarrierEngagements++;
            for (const name of deferred) {
              const ts = state.tasks.get(name) as Mutable<TaskState> | undefined;
              if (ts?.status === 'deferred') ts.status = 'pending';
            }
            await persistState(stepStorage, 'undefer-barrier', state);
            continue;
          }
          if (state.alignBarrier.size > 0 || state.pinnedOutputs.size > 0) {
            await withRetry(() => stepFlushAndClearAlignBarrier(stepStorage, state, { force: true }));
            await persistState(stepStorage, 'force-clear-barrier-idle', state);
            continue;
          }
          throw new Error(`Step Functions Amnesia stalled: no ready tasks and run not complete at step ${currentStepIndex}`);
        }

        // Pick a single ready task deterministically from our seeded PRNG
        const chosen = ready[Math.floor(this.rand() * ready.length)]!;
        const graphTask = state.graph.type === 'some'
          ? state.graph.value.tasks.find((each) => each.name === chosen)
          : undefined;
        const maxForwardProbes = graphTask?.inputs.length ?? 0;

        // Run VV consistency check + forward-cache probe loop BEFORE preparing
        // input hashes so prepared hashes reflect any forward-cached producer.
        let vvCheck = stepCheckVersionConsistency(state, chosen);
        let didForward = false;
        for (let probe = 0; !vvCheck.consistent && probe < maxForwardProbes; probe++) {
          const conflictPath = vvCheck.conflictPath;
          const forward = await withRetry(() => stepTryForwardCache(stepStorage, state, chosen, conflictPath));
          if (forward.kind !== 'hit') break;
          didForward = true;
          await withRetry(() => stepApplyTreeUpdate(stepStorage, this.repo, options.workspace, forward.outputPath, forward.outputHash, forward.outputVV, { state }));
          stepTaskCompleted(state, forward.producer, forward.outputHash, true, 0, { inputsHash: forward.inputsHash, executionId: forward.executionId }, undefined, forward.outputVV);
          const prevRec = taskExecutions.get(forward.producer);
          taskExecutions.set(forward.producer, {
            executionId: forward.executionId,
            taskHash: forward.taskHash,
            inputsHash: forward.inputsHash,
            cached: true,
            outputVersions: new Map(forward.outputVV),
            executionCount: (prevRec?.executionCount ?? 0n) + 1n,
          });
          await withRetry(() => stepFlushAndClearAlignBarrier(stepStorage, state));
          vvCheck = stepCheckVersionConsistency(state, chosen);
        }
        if (!vvCheck.consistent) {
          const conflictPath = vvCheck.conflictPath;
          (state.tasks.get(chosen) as Mutable<TaskState>).status = 'deferred';
          (state as Mutable<DataflowExecutionState>).alignStalls = state.alignStalls + 1n;
          if (!intLess(state.alignStalls, ALIGN_BARRIER_THRESHOLD)) {
            await withRetry(() => stepEngageAlignBarrier(stepStorage, state, [chosen], [conflictPath]));
            alignBarrierEngagements++;
          }
          await persistState(stepStorage, 'vv-deferred', state);
          continue;
        }
        if (didForward) {
          await persistState(stepStorage, 'forward-cache-hit', state);
        }

        const prep = await withRetry(() => stepPrepareTaskAtomic(stepStorage, state, chosen));
        if (prep.kind === 'root_moved') {
          continue;
        }
        if (prep.kind === 'inconsistent') {
          const moved = await withRetry(() => stepDetectInputChanges(stepStorage, state));
          if (moved.changes.length > 0) {
            const inv = stepInvalidateTasks(state, moved.changes);
            (state as Mutable<DataflowExecutionState>).reexecuted = state.reexecuted + BigInt(inv.invalidated.length);
            await persistState(stepStorage, 'prep-inconsistent-invalidate', state);
            continue;
          }
          (state.tasks.get(chosen) as Mutable<TaskState>).status = 'deferred';
          (state as Mutable<DataflowExecutionState>).alignStalls = state.alignStalls + 1n;
          if (!intLess(state.alignStalls, ALIGN_BARRIER_THRESHOLD)) {
            await withRetry(() => stepEngageAlignBarrier(stepStorage, state, [chosen], [prep.conflictPath]));
            alignBarrierEngagements++;
          }
          await persistState(stepStorage, 'prep-inconsistent-deferred', state);
          continue;
        }
        if (prep.kind === 'waiting') {
          stepTasksWaiting(state, prep.task, prep.unassigned);
          await withRetry(() => stepFlushAndClearAlignBarrier(stepStorage, state));
          await persistState(stepStorage, 'waiting', state);
          continue;
        }

        stepTaskStarted(state, chosen);
        await persistState(stepStorage, 'started', state);

        // Simulate mid-step Lambda crash if requested
        if (options.simulateCrashAtStep !== undefined && !crashInjected && currentStepIndex === options.simulateCrashAtStep) {
          crashInjected = true;
          needCrashRecovery = true;
          continue;
        }

        const launchVV = new Map(prep.launchVV);

        // Fed composite record load node: dispatch through `recordLoad`
        // (or lightweight `$load.<src>.feed` advance on content-identical cache hit).
        if (graphTask?.load.type === 'some') {
          const loadSpec = graphTask.load.value;
          const deliveryHash = prep.inputHashes[0]!;
          if (prep.cached !== null) {
            let served = { inputsHash: inputsHash(prep.inputHashes), executionId: prep.cached.executionId };
            let resolvedTaskHash: string | null = null;
            if (prep.cached.executionId !== '') {
              const loadTask = await withRetry(() => workspaceFindLoadTask(stepStorage, this.repo, options.workspace, chosen));
              if (loadTask !== null) {
                const found = await withRetry(() => resolveLoadExecutionById(stepStorage, this.repo, loadTask.allTaskHashes, prep.cached!.executionId));
                if (found !== null) {
                  served = { inputsHash: found.inputsHash, executionId: found.executionId };
                  resolvedTaskHash = found.taskHash;
                }
              }
            }
            const advanced = await withRetry(() => recordAdvanceLoadFeed(
              stepStorage,
              this.repo,
              options.workspace,
              loadSpec.record,
              loadSpec.source,
              deliveryHash,
              launchVV,
              { lock: wsSharedLock ?? undefined, tasksLock },
            ));
            const commitStorage = this.storage.createIsolatedView();
            state = await reload(commitStorage);
            if (!advanced) {
              (state.tasks.get(chosen) as Mutable<TaskState>).status = 'pending';
              await persistState(commitStorage, 'load-cache-retry', state);
              continue;
            }
            stepTaskCompleted(state, chosen, prep.cached.outputHash, true, 0, served, undefined, launchVV, undefined, undefined);
            if (resolvedTaskHash !== null) {
              const prevRec = taskExecutions.get(chosen);
              taskExecutions.set(chosen, {
                ...served,
                taskHash: resolvedTaskHash,
                cached: true,
                outputVersions: launchVV,
                executionCount: (prevRec?.executionCount ?? 0n) + 1n,
              });
            }
            await withRetry(() => stepFlushAndClearAlignBarrier(commitStorage, state));
            await persistState(commitStorage, 'post-load-cached', state);
            continue;
          }

          const runner = new InProcessUnitRunner({
            repo: this.repo,
            sessionId: `sfn-step-${currentStepIndex}`,
            aliveSessions: this.aliveSessions,
            now: () => this.clock.now(),
            nextId: () => this.nextId(),
            ...(this.platforms !== undefined && { platforms: this.platforms }),
          });
          let loadOutcome;
          try {
            loadOutcome = await withRetry(() => recordLoad(
              stepStorage,
              runner,
              this.repo,
              options.workspace,
              loadSpec.record,
              loadSpec.source,
              deliveryHash,
              {
                actor: `dataflow:${executionId}`,
                feedVV: launchVV,
                taskName: chosen,
                lock: wsSharedLock ?? undefined,
                tasksLock,
                wake: false,
              },
            ));
          } finally {
            runner.kill();
          }

          const commitStorage = this.storage.createIsolatedView();
          state = await reload(commitStorage);
          const sameHash = equalFor(StringType);

          if (loadOutcome.kind === 'handed_back' || loadOutcome.kind === 'cancelled') {
            stepYield(state);
            await persistState(commitStorage, loadOutcome.kind === 'cancelled' ? 'load-cancelled' : 'load-handed-back', state);
            continue;
          }
          if (loadOutcome.kind === 'committed' || loadOutcome.kind === 'noop') {
            const loadCommitHash = loadOutcome.kind === 'committed' ? loadOutcome.commitHash : undefined;
            const loadParentCommitHash = loadOutcome.kind === 'committed' ? loadOutcome.parentCommitHash : undefined;
            const latestChanges = await withRetry(() => stepDetectInputChanges(commitStorage, state));
            if (latestChanges.changes.length > 0) {
              const inv = stepInvalidateTasks(state, latestChanges.changes);
              (state as Mutable<DataflowExecutionState>).reexecuted = state.reexecuted + BigInt(inv.invalidated.length);
            }
            if (stepTaskResultStale(state, chosen, launchVV)) {
              if (!state.alignBarrier.has(prep.outputPath)) {
                state.loadFeeds.set(chosen, mergeVersionVectors([launchVV]));
                if (loadCommitHash !== undefined) {
                  const prev = state.inputSnapshot.get(prep.outputPath);
                  const canAdvance = prev === undefined
                    || loadParentCommitHash === undefined
                    || sameHash(prev, loadParentCommitHash);
                  if (canAdvance && (prev === undefined || !sameHash(prev, loadCommitHash))) {
                    state.inputSnapshot.set(prep.outputPath, loadCommitHash);
                    state.versionVectors.set(prep.outputPath, inputVersionVector(prep.outputPath, loadCommitHash));
                    const inv = stepInvalidateTasks(state, [{ path: prep.outputPath }]);
                    (state as Mutable<DataflowExecutionState>).reexecuted = state.reexecuted + BigInt(inv.invalidated.length);
                  }
                }
              }
              (state.tasks.get(chosen) as Mutable<TaskState>).status = 'pending';
              (state as Mutable<DataflowExecutionState>).reexecuted = state.reexecuted + 1n;
              await persistState(commitStorage, 'load-stale-requeue', state);
              continue;
            }
            const completed = { inputsHash: loadOutcome.inputsHash, executionId: loadOutcome.executionId };
            stepTaskCompleted(
              state,
              chosen,
              loadOutcome.stateHash,
              loadOutcome.cached,
              1,
              completed,
              loadOutcome.peakBytes,
              launchVV,
              loadCommitHash,
              loadParentCommitHash,
            );
            await withRetry(() => stepFlushAndClearAlignBarrier(commitStorage, state));
            const prevRec = taskExecutions.get(chosen);
            taskExecutions.set(chosen, {
              ...completed,
              taskHash: loadOutcome.taskHash,
              cached: loadOutcome.cached,
              outputVersions: launchVV,
              executionCount: (prevRec?.executionCount ?? 0n) + 1n,
            });
          } else {
            const errMsg = loadOutcome.kind === 'failed'
              ? loadOutcome.stderr
              : loadOutcome.kind === 'invalid'
                ? loadOutcome.message
                : loadOutcome.kind === 'fenced'
                  ? 'load fenced out by newer owner'
                  : `CAS conflict after ${loadOutcome.attempts} attempts`;
            const failedExec = (loadOutcome.kind === 'failed' || loadOutcome.kind === 'invalid')
              && loadOutcome.inputsHash !== undefined
              && loadOutcome.executionId !== undefined
              ? { inputsHash: loadOutcome.inputsHash, executionId: loadOutcome.executionId }
              : undefined;
            const { result: failed } = stepTaskFailed(
              state,
              chosen,
              errMsg,
              loadOutcome.kind === 'failed' ? loadOutcome.exitCode : 1,
              1,
              failedExec,
            );
            if ((loadOutcome.kind === 'failed' || loadOutcome.kind === 'invalid') && failedExec !== undefined && loadOutcome.taskHash !== undefined) {
              const prevRec = taskExecutions.get(chosen);
              taskExecutions.set(chosen, {
                ...failedExec,
                taskHash: loadOutcome.taskHash,
                cached: false,
                outputVersions: launchVV,
                executionCount: (prevRec?.executionCount ?? 0n) + 1n,
              });
            }
            if (failed.toSkip.length > 0) {
              stepTasksSkipped(state, failed.toSkip, chosen);
            }
          }
          await persistState(commitStorage, 'post-load', state);
          continue;
        }

        // Execute either as a multi-step SplitTask across stateless reloads OR as a single unit!
        let taskResult: TaskResult;
        const taskObj = decodeTaskObject(await withRetry(() => stepStorage.objects.read(this.repo, prep.taskHash)));
        if (isSplitTask(taskObj)) {
          taskResult = await this.runSplitTaskAmnesia(
            options.workspace,
            executionId,
            chosen,
            prep.taskHash,
            taskObj,
            prep.inputHashes,
            currentStepIndex,
            persistState,
            reload,
            withRetry,
            () => { splitUnitsExecuted++; },
          );
        } else {
          const runner = new InProcessUnitRunner({
            repo: this.repo,
            sessionId: `sfn-step-${currentStepIndex}`,
            aliveSessions: this.aliveSessions,
            now: () => this.clock.now(),
            nextId: () => this.nextId(),
            ...(this.platforms !== undefined && { platforms: this.platforms }),
          });
          try {
            taskResult = await runner.execute(stepStorage, prep.taskHash, prep.inputHashes);
          } finally {
            runner.kill();
          }
        }

        // Fresh Lambda invocation to commit task completion (brand-new isolated storage view!)
        const commitStorage = this.storage.createIsolatedView();
        state = await reload(commitStorage);

        if (taskResult.handedBack !== undefined) {
          stepYield(state);
          await persistState(commitStorage, 'handed-back', state);
          continue;
        }
        if (taskResult.cancelled === true) {
          stepCancel(state, taskResult.error ?? 'Task cancelled');
          await persistState(commitStorage, 'cancelled', state);
          const finalized: FinalizeResult = {
            success: false,
            runId: state.id,
            executed: Number(state.executed),
            cached: Number(state.cached),
            failed: Number(state.failed),
            skipped: Number(state.skipped),
            waiting: waitingTasks(state).length,
            reexecuted: Number(state.reexecuted),
            duration: Math.max(0, this.clock.now() - state.startedAt.getTime()),
          };
          return { finalized, stepsExecuted, maxSfnStateBytes, executionId, splitUnitsExecuted, alignBarrierEngagements, wakeRetries };
        }

        if (taskResult.state === 'success' && taskResult.outputHash !== undefined) {
          const latestChanges = await withRetry(() => stepDetectInputChanges(commitStorage, state));
          if (latestChanges.changes.length > 0) {
            const inv = stepInvalidateTasks(state, latestChanges.changes);
            (state as Mutable<DataflowExecutionState>).reexecuted = state.reexecuted + BigInt(inv.invalidated.length);
          }
          if (stepTaskResultStale(state, chosen, launchVV)) {
            await withRetry(() => stepApplyTreeUpdate(commitStorage, this.repo, options.workspace, prep.outputPath, taskResult.outputHash!, launchVV, { state, pinOnRegression: false }));
            const g = state.graph.type === 'some' ? state.graph.value : null;
            const taskDef = g?.tasks.find((each) => each.name === chosen);
            const hasWaitingDep = taskDef !== undefined && taskDef.dependsOn.some((dep) => state.tasks.get(dep)?.status === 'waiting');
            (state.tasks.get(chosen) as Mutable<TaskState>).status = hasWaitingDep ? 'waiting' : 'pending';
            (state as Mutable<DataflowExecutionState>).reexecuted = state.reexecuted + 1n;
            if (stepHasUnbarredAncestorRoot(state, chosen)) {
              (state as Mutable<DataflowExecutionState>).alignStalls = state.alignStalls + 1n;
              if (!intLess(state.alignStalls, ALIGN_BARRIER_THRESHOLD)) {
                await withRetry(() => stepEngageAlignBarrier(commitStorage, state, [chosen]));
                alignBarrierEngagements++;
              }
            }
            await persistState(commitStorage, 'stale-requeue', state);
            continue;
          }
          const inHash = inputsHash(prep.inputHashes);
          await withRetry(() => stepApplyTreeUpdate(commitStorage, this.repo, options.workspace, prep.outputPath, taskResult.outputHash!, launchVV, { state }));
          stepTaskCompleted(
            state,
            chosen,
            taskResult.outputHash,
            taskResult.cached,
            1,
            { inputsHash: inHash, executionId: taskResult.executionId },
            undefined,
            launchVV,
          );
          await withRetry(() => stepFlushAndClearAlignBarrier(commitStorage, state));
          const prevRec = taskExecutions.get(chosen);
          taskExecutions.set(chosen, {
            executionId: taskResult.executionId,
            taskHash: prep.taskHash,
            inputsHash: inHash,
            cached: taskResult.cached,
            outputVersions: launchVV,
            executionCount: (prevRec?.executionCount ?? 0n) + 1n,
          });
        } else {
          const { result: failed } = stepTaskFailed(
            state,
            chosen,
            taskResult.error ?? 'task failed',
            taskResult.exitCode ?? 1,
            1,
          );
          if (failed.toSkip.length > 0) {
            stepTasksSkipped(state, failed.toSkip, chosen);
          }
        }

        await persistState(commitStorage, 'post-task', state);
      }
    } finally {
      // Release in LocalOrchestrator contract order: L2 ws(shared) BEFORE L1 TASKS BEFORE L3 ws#dataflow
      if (wsSharedLock !== null) await wsSharedLock.release();
      await tasksLock.release();
      if (dfLock !== null) await dfLock.release();
    }
  }

  /** Drives a split task stage-by-stage across stateless amnesia storage views & fresh runners. */
  private async runSplitTaskAmnesia(
    workspace: string,
    _executionId: string,
    taskName: string,
    taskHash: string,
    taskObj: ReturnType<typeof decodeTaskObject>,
    inputHashes: string[],
    stepIndex: number,
    persistState: (stepStorage: StorageBackend, label: string, state: DataflowExecutionState) => Promise<void>,
    reload: (stepStorage: StorageBackend) => Promise<DataflowExecutionState>,
    withRetry: <T>(op: () => Promise<T>) => Promise<T>,
    onUnit: () => void,
  ): Promise<TaskResult> {
    const planStorage = this.storage.createIsolatedView();
    const state = await reload(planStorage);
    const existingPlan = state.tasks.get(taskName)?.plan;
    const owner = { pid: 0n, pidStartTime: 0n, bootId: `sfn-split-${stepIndex}` };
    this.aliveSessions.add(owner.bootId);
    try {
      const opened = await SplitTask.open(
        planStorage,
        this.repo,
        taskHash,
        taskObj,
        inputHashes,
        { inHash: inputsHash(inputHashes), executionId: this.nextId(), startTime: this.clock.now() },
        {},
        existingPlan?.type === 'some' ? existingPlan.value : null,
        owner,
      );
      if (!(opened instanceof SplitTask)) {
        return toTaskResult(opened);
      }
      if (opened.stage.plan !== null && !opened.resumed) {
        stepTaskSplit(state, taskName, opened.stage.plan, opened.stage.units.length);
        await persistState(planStorage, 'split-stage', state);
      }

      for (let stageIdx = 0; ; stageIdx++) {
        const { units, merge } = opened.stage;
        const results: Array<ExecutionResult | undefined> = [];
        const thrown: ThrownUnit[] = [];
        for (let u = 0; u < units.length; u++) {
          // Each unit runs in a completely fresh isolated storage view & fresh runner!
          const unitStorage = this.storage.createIsolatedView();
          const unitRunner = new InProcessUnitRunner({
            repo: this.repo,
            sessionId: `sfn-split-${stepIndex}-${stageIdx}-${u}`,
            aliveSessions: this.aliveSessions,
            now: () => this.clock.now(),
            nextId: () => this.nextId(),
            ...(this.platforms !== undefined && { platforms: this.platforms }),
          });
          try {
            const res = await withRetry(() => unitRunner.executeUnit(unitStorage, taskHash, units[u]!));
            results.push({
              state: res.state,
              cached: res.cached,
              executionId: res.executionId,
              outputHash: res.outputHash ?? null,
              exitCode: res.exitCode ?? null,
              error: res.error ?? null,
              inputsHash: inputsHash(units[u]!.inputs),
              duration: 1,
              cancelled: res.cancelled ?? false,
              ...(res.peakBytes !== undefined ? { peakBytes: res.peakBytes } : {}),
              ...(res.handedBack !== undefined ? { handedBack: res.handedBack } : {}),
            });
            onUnit();
          } catch (err) {
            results.push(undefined);
            thrown.push({ index: u, error: err });
          } finally {
            unitRunner.kill();
          }
        }
        const endedMerge = merge;
        const done = await opened.advance(results, thrown);
        const advStorage = this.storage.createIsolatedView();
        const advState = await reload(advStorage);
        if (done === null) {
          if (endedMerge !== null) {
            stepTaskMergeCompleted(advState, taskName, endedMerge.level, endedMerge.levels);
          }
          if (opened.stage.merge !== null && opened.stage.plan !== null) {
            stepTaskMergeStarted(
              advState,
              taskName,
              opened.stage.plan,
              opened.stage.merge.level,
              opened.stage.merge.levels,
              opened.stage.units.length,
            );
          }
          await persistState(advStorage, `split-merge-${stageIdx}`, advState);
          continue;
        }
        if (endedMerge !== null && done.state === 'success') {
          stepTaskMergeCompleted(advState, taskName, endedMerge.level, endedMerge.levels);
          await persistState(advStorage, `split-merge-done-${stageIdx}`, advState);
        }
        return toTaskResult(done);
      }
    } finally {
      this.aliveSessions.delete(owner.bootId);
    }
  }

  /**
   * Runs garbage collection against the cluster storage.
   *
   * @remarks
   * When `options.retention` is set, drives {@link repoGcStep} directly with
   * `now: this.clock.now()` so retention windows advance strictly according to
   * {@link SimulatedClock} while concurrent dataflows or mutations hold locks!
   */
  async runGc(options: GcOptions = {}): Promise<GcResult> {
    if (options.retention !== undefined) {
      const stepOptions: GcStepOptions = {
        windowMs: options.retention.windowMs,
        now: this.clock.now(),
        ...(options.minAge !== undefined ? { minAge: options.minAge } : { minAge: 0 }),
        ...(options.dryRun !== undefined && { dryRun: options.dryRun }),
        ...(options.keepRuns !== undefined && { keepRuns: options.keepRuns }),
        ...(options.keepDays !== undefined && { keepDays: options.keepDays }),
        ...(options.executionAlive !== undefined && { executionAlive: options.executionAlive }),
      };
      let step: GcStep | null = null;
      for (;;) {
        const next = await repoGcStep(this.storage, this.repo, step, stepOptions);
        if (next.step === null) return next.result;
        step = next.step;
      }
    }
    return repoGc(this.storage, this.repo, { minAge: 0, ...options });
  }
}
