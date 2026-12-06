/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Layer 2 formal verification: Deterministic Simulation Testing (DST) harness.
 *
 * Provides:
 * - {@link InProcessUnitRunner}: a portable `TaskRunner` that executes real
 *   East units (tasks, split tasks, merges, mutations, index builds, intakes)
 *   in-process through `@elaraai/east`'s `executeUnit` and `InMemoryUnitIO`,
 *   without spawning subprocesses or touching the host filesystem.
 * - {@link SimulatedClock}: deterministic monotonic clock for retention-window
 *   GC and timeout testing.
 * - {@link FaultInjectingStorage} and {@link FaultInjectingStateStore}: seeded
 *   fault-injection wrappers (`randomStream(seed)`) supporting transient I/O
 *   errors, ambiguous-write faults (commit succeeds on storage, then throws
 *   timeout to caller), deterministic async interleaving hooks, and hard cloud
 *   payload assertions (400 KiB DynamoDB item limit, 256 KiB Step Functions
 *   state limit).
 * - {@link SimulatedCluster}: multi-instance API mode, Step Functions Amnesia
 *   mode (wiping all in-process orchestrator state and reloading fresh from
 *   storage between every step), concurrent GC sweeps, and full referential
 *   integrity verification.
 *
 * @packageDocumentation
 */

import {
  EastTypeValueType,
  InMemoryUnitIO,
  IntegerType,
  encodeBeast2For,
  encodeBeast2SegmentsFor,
  equalFor,
  executeUnit,
  readBeast2Manifest,
  spliceBeast2,
  type Unit,
} from '@elaraai/east';
import { randomStream, type PlatformFunction } from '@elaraai/east/internal';
import {
  DataflowExecutionStateType,
  DataflowRunType,
  DatasetRefType,
  ExecutionStatusType,
  FunctionCallJobType,
  decodeCollectionManifest,
  decodePackageObject,
  decodeRecordObject,
  manifestByteSize,
  type DataflowRun,
  type DatasetRef,
  type ExecutionOwner,
  type ExecutionStatus,
  type FunctionCallJob,
  type TaskObject,
} from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from '../concurrency.js';
import { openDatasetObject, readRecordStateObject } from '../dataset-open.js';
import { LocalOrchestrator } from '../dataflow/orchestrator/LocalOrchestrator.js';
import type {
  ExecutionStateStore,
  ExecutionStatusDetails,
  StateWriteOutcome,
  StoredRunState,
  TaskStatusDetails,
} from '../dataflow/state-store/interfaces.js';
import { stateWithoutEvents } from '../dataflow/state-store/events.js';
import {
  stepApplyTreeUpdate,
  stepCheckVersionConsistency,
  stepDetectInputChanges,
  stepFinalize,
  stepGetReady,
  stepInitialize,
  stepInvalidateTasks,
  stepIsComplete,
  stepPrepareTask,
  stepTaskCompleted,
  stepTaskFailed,
  stepTaskResultStale,
  stepTaskStarted,
  stepTasksSkipped,
  stepTasksWaiting,
  stepYield,
} from '../dataflow/steps.js';
import type {
  DataflowExecutionState,
  ExecutionEvent,
  ExecutionStateSummary,
  FinalizeResult,
  Mutable,
  TaskState,
  TaskStatus,
} from '../dataflow/types.js';
import { deliveryPiece } from '../delivery-intake.js';
import { DeliveryRefusedError } from '../errors.js';
import { ExecutionAttempt, readTaskObject, toTaskResult } from '../execution/attempt.js';
import { probeExecutionCache, type ExecutionIds, type ExecutionResult } from '../execution/cache.js';
import { executeSplitTask, isSplitTask } from '../execution/engine.js';
import type {
  DetachedResult,
  DetachedRunOptions,
  DetachedSpec,
  ExecutionLiveness,
  IntakeOptions,
  IntakeResult,
  IntakeSpec,
  MergeParts,
  RunningExecution,
  SplitUnit,
  TaskExecuteOptions,
  TaskResult,
  TaskRunner,
} from '../execution/interfaces.js';
import {
  INTAKE_OUTPUT_FILE,
  INTAKE_TYPE_FILE,
  UNIT_OUTPUT_DIR,
  callUnitOf,
  emitsRuns,
  emittedCollectionType,
  intakeUnitOf,
  mergeUnitOf,
  outputMergeUnitOf,
  outputRunsOf,
  runUnitOf,
  unitOutputOf,
  type UnitForm,
} from '../execution/unit-forms.js';
import { inputsHash } from '../executions.js';
import { collectAllRoots, gcObjectReaders, markReachable, repoGc, type GcOptions, type GcResult } from '../gc.js';
import { storeCollection, storeDatasetBytes } from '../store-collection.js';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import type {
  DatasetRefStore,
  FunctionCallStore,
  LockService,
  LogStore,
  ObjectStore,
  RefStore,
  RepoStore,
  StorageBackend,
} from '../storage/interfaces.js';
import { uuidv7 } from '../uuid.js';
import { workspaceGetPackage } from '../workspaces.js';

/** Hard DynamoDB single-item size ceiling enforced in cloud simulation (400 KiB). */
export const MAX_DYNAMODB_ITEM_BYTES = 400 * 1024;

/** Hard AWS Step Functions state payload ceiling enforced in amnesia simulation (256 KiB). */
export const MAX_SFN_STATE_BYTES = 256 * 1024;

const encodeDatasetRef = encodeBeast2For(DatasetRefType);
const encodeExecutionStatus = encodeBeast2For(ExecutionStatusType);
const encodeDataflowRun = encodeBeast2For(DataflowRunType);
const encodeExecutionState = encodeBeast2For(DataflowExecutionStateType);
const encodeFunctionCallJob = encodeBeast2For(FunctionCallJobType);
const sameInteger = equalFor(IntegerType);

/** Error thrown when a simulated write exceeds a cloud service payload limit. */
export class CloudPayloadLimitError extends Error {
  /** Service limit violated (`'dynamodb'` or `'sfn'`). */
  readonly service: 'dynamodb' | 'sfn';
  /** Encoded byte length that exceeded the ceiling. */
  readonly bytes: number;
  /** Maximum permitted bytes. */
  readonly limit: number;
  /** Human-readable item description. */
  readonly item: string;

  constructor(service: 'dynamodb' | 'sfn', item: string, bytes: number, limit: number) {
    super(`Cloud payload limit exceeded (${service}): ${item} is ${bytes} bytes (limit ${limit})`);
    this.name = 'CloudPayloadLimitError';
    this.service = service;
    this.bytes = bytes;
    this.limit = limit;
    this.item = item;
  }
}

/** Error thrown when an injected ambiguous write committed on storage before timing out to the caller. */
export class AmbiguousWriteError extends Error {
  /** Store operation whose write landed before the simulated timeout. */
  readonly operation: string;

  constructor(operation: string) {
    super(`Simulated ambiguous write timeout after durable commit on ${operation}`);
    this.name = 'AmbiguousWriteError';
    this.operation = operation;
  }
}

/** Error thrown for an injected transient backend failure (write did not land). */
export class SimulatedTransientError extends Error {
  /** Store operation that failed transiently. */
  readonly operation: string;

  constructor(operation: string) {
    super(`Simulated transient storage failure on ${operation}`);
    this.name = 'SimulatedTransientError';
    this.operation = operation;
  }
}

/** Error thrown when {@link assertReferentialIntegrity} finds dangling or corrupt references. */
export class ReferentialIntegrityError extends Error {
  /** Every missing or corrupt edge observed. */
  readonly findings: readonly string[];

  constructor(findings: readonly string[]) {
    super(`Referential integrity violation (${findings.length} finding(s)):\n  - ${findings.join('\n  - ')}`);
    this.name = 'ReferentialIntegrityError';
    this.findings = findings;
  }
}

/** Controllable monotonic logical clock for deterministic simulation tests. */
export class SimulatedClock {
  private currentMs: number;

  /**
   * @param initialMs - Starting epoch milliseconds (defaults to `1_767_225_600_000`, 2026-01-01T00:00:00Z)
   */
  constructor(initialMs: number = 1_767_225_600_000) {
    this.currentMs = initialMs;
  }

  /** Returns the current simulated epoch milliseconds. */
  now(): number {
    return this.currentMs;
  }

  /** Returns the current simulated instant as a Date. */
  date(): Date {
    return new Date(this.currentMs);
  }

  /** Advances the clock forward by `deltaMs` (must be >= 0). */
  advance(deltaMs: number): number {
    if (deltaMs < 0) throw new RangeError(`SimulatedClock.advance requires deltaMs >= 0, got ${deltaMs}`);
    this.currentMs += deltaMs;
    return this.currentMs;
  }
}

/** Fault injection knobs for {@link FaultInjectingStorage}. */
export interface FaultPolicy {
  /** Seed for deterministic fault selection via `@elaraai/east/internal`'s `randomStream`. */
  readonly seed?: number;
  /** Probability [0, 1] of throwing {@link SimulatedTransientError} BEFORE an object read/write. */
  readonly transientObjectErrorRate?: number;
  /** Probability [0, 1] of throwing {@link SimulatedTransientError} BEFORE a dataset ref write. */
  readonly transientRefErrorRate?: number;
  /**
   * Probability [0, 1] of committing `datasets.writeIf` durably and THEN throwing
   * {@link AmbiguousWriteError} (simulating gateway/network timeout after commit).
   */
  readonly ambiguousDatasetWriteRate?: number;
  /**
   * Probability [0, 1] of committing `ExecutionStateStore.update` durably and THEN
   * throwing {@link AmbiguousWriteError}.
   */
  readonly ambiguousStateWriteRate?: number;
  /** Enforce DynamoDB 400 KiB item size cap on every metadata/ref/state write (default `true`). */
  readonly enforceDynamoDbLimit?: boolean;
  /** Override DynamoDB item limit in bytes (default {@link MAX_DYNAMODB_ITEM_BYTES}). */
  readonly dynamoDbLimitBytes?: number;
  /** Optional deterministic interleaving hook called before `datasets.writeIf`. */
  readonly beforeDatasetWriteIf?: (repo: string, ws: string, path: string, expectedRevision: string | null) => Promise<void> | void;
  /** Optional deterministic interleaving hook called after `datasets.writeIf` commits. */
  readonly afterDatasetWriteIf?: (repo: string, ws: string, path: string) => Promise<void> | void;
  /** Optional deterministic interleaving hook called before `objects.write` / `writeMany`. */
  readonly beforeObjectWrite?: (repo: string, count: number) => Promise<void> | void;
  /** Optional deterministic interleaving hook called before `ExecutionStateStore.update`. */
  readonly beforeStateUpdate?: (state: DataflowExecutionState) => Promise<void> | void;
}

/** Counters and payload high-water marks recorded by {@link FaultInjectingStorage}. */
export interface StorageFaultMetrics {
  objectReads: number;
  objectWrites: number;
  datasetReads: number;
  datasetWrites: number;
  datasetWriteIfs: number;
  stateUpdates: number;
  injectedTransientErrors: number;
  injectedAmbiguousWrites: number;
  maxDynamoDbItemBytes: number;
}

/**
 * ExecutionStateStore wrapper adding deterministic fault injection and
 * DynamoDB 400 KiB item-size assertions.
 */
export class FaultInjectingStateStore implements ExecutionStateStore {
  constructor(
    private readonly inner: ExecutionStateStore,
    private readonly nextRand: () => number,
    private readonly getPolicy: () => FaultPolicy,
    private readonly metrics: StorageFaultMetrics,
    private readonly checkDynamoBytes: (item: string, bytes: number) => void,
  ) {}

  async create(state: DataflowExecutionState): Promise<void> {
    const encoded = encodeExecutionState(stateWithoutEvents(state));
    this.checkDynamoBytes(`run-state:${state.workspace}/${state.id}`, encoded.byteLength);
    await this.inner.create(state);
  }

  read(repo: string, workspace: string, id: string): Promise<DataflowExecutionState | null> {
    return this.inner.read(repo, workspace, id);
  }

  readLatest(repo: string, workspace: string): Promise<DataflowExecutionState | null> {
    return this.inner.readLatest(repo, workspace);
  }

  readLatestSummary(repo: string, workspace: string): Promise<ExecutionStateSummary | null> {
    return this.inner.readLatestSummary(repo, workspace);
  }

  async update(state: DataflowExecutionState): Promise<StateWriteOutcome> {
    this.metrics.stateUpdates++;
    const policy = this.getPolicy();
    const encoded = encodeExecutionState(stateWithoutEvents(state));
    this.checkDynamoBytes(`run-state:${state.workspace}/${state.id}`, encoded.byteLength);
    if (policy.beforeStateUpdate !== undefined) {
      await policy.beforeStateUpdate(state);
    }
    const outcome = await this.inner.update(state);
    if (outcome === 'applied' && (policy.ambiguousStateWriteRate ?? 0) > 0 && this.nextRand() < policy.ambiguousStateWriteRate!) {
      this.metrics.injectedAmbiguousWrites++;
      throw new AmbiguousWriteError(`runStates.update(${state.workspace}/${state.id})`);
    }
    return outcome;
  }

  updateTaskStatus(
    repo: string,
    workspace: string,
    executionId: string,
    task: string,
    status: TaskStatus,
    details?: TaskStatusDetails,
  ): Promise<StateWriteOutcome> {
    return this.inner.updateTaskStatus(repo, workspace, executionId, task, status, details);
  }

  updateStatus(
    repo: string,
    workspace: string,
    executionId: string,
    status: 'running' | 'completed' | 'failed' | 'cancelled',
    details?: ExecutionStatusDetails,
  ): Promise<StateWriteOutcome> {
    return this.inner.updateStatus(repo, workspace, executionId, status, details);
  }

  recordEvent(repo: string, workspace: string, executionId: string, event: ExecutionEvent): Promise<StateWriteOutcome> {
    return this.inner.recordEvent(repo, workspace, executionId, event);
  }

  getEventsSince(
    repo: string,
    workspace: string,
    executionId: string,
    sinceSeq: number,
    limit?: number,
    lastSeq?: number,
  ): Promise<ExecutionEvent[]> {
    return this.inner.getEventsSince(repo, workspace, executionId, sinceSeq, limit, lastSeq);
  }

  delete(repo: string, workspace: string, executionId: string): Promise<void> {
    return this.inner.delete(repo, workspace, executionId);
  }

  readStored(repo: string): Promise<StoredRunState[]> {
    return this.inner.readStored(repo);
  }
}

/**
 * StorageBackend decorator providing seeded fault injection, ambiguous-write
 * timeout simulation, interleaving hooks, and hard DynamoDB 400 KiB payload
 * ceiling checks while delegating to any inner {@link StorageBackend}.
 */
export class FaultInjectingStorage implements StorageBackend {
  readonly upgrades: StorageBackend['upgrades'];
  readonly objects: ObjectStore;
  readonly refs: RefStore;
  readonly locks: LockService;
  readonly logs: LogStore;
  readonly repos: RepoStore;
  readonly datasets: DatasetRefStore;
  readonly calls: FunctionCallStore;
  readonly metrics: StorageFaultMetrics;

  private readonly inner: StorageBackend;
  private readonly nextRand: () => number;
  private policy: FaultPolicy;
  private readonly stateStores = new Map<string, FaultInjectingStateStore>();

  /**
   * @param inner - Underlying storage backend (e.g. `InMemoryStorage` or `LocalStorage`)
   * @param policy - Seeded fault-injection & payload-limit configuration
   */
  constructor(inner: StorageBackend, policy: FaultPolicy = {}) {
    this.inner = inner;
    this.policy = policy;
    this.nextRand = randomStream(policy.seed ?? 0x51a7_d571);
    this.upgrades = inner.upgrades;
    this.locks = inner.locks;
    this.logs = inner.logs;
    this.repos = inner.repos;
    this.metrics = {
      objectReads: 0,
      objectWrites: 0,
      datasetReads: 0,
      datasetWrites: 0,
      datasetWriteIfs: 0,
      stateUpdates: 0,
      injectedTransientErrors: 0,
      injectedAmbiguousWrites: 0,
      maxDynamoDbItemBytes: 0,
    };

    const checkDynamoBytes = (item: string, bytes: number): void => {
      if (bytes > this.metrics.maxDynamoDbItemBytes) {
        this.metrics.maxDynamoDbItemBytes = bytes;
      }
      if (this.policy.enforceDynamoDbLimit !== false) {
        const limit = this.policy.dynamoDbLimitBytes ?? MAX_DYNAMODB_ITEM_BYTES;
        if (bytes > limit) {
          throw new CloudPayloadLimitError('dynamodb', item, bytes, limit);
        }
      }
    };

    const maybeTransientObject = (op: string): void => {
      const rate = this.policy.transientObjectErrorRate ?? 0;
      if (rate > 0 && this.nextRand() < rate) {
        this.metrics.injectedTransientErrors++;
        throw new SimulatedTransientError(op);
      }
    };

    const maybeTransientRef = (op: string): void => {
      const rate = this.policy.transientRefErrorRate ?? 0;
      if (rate > 0 && this.nextRand() < rate) {
        this.metrics.injectedTransientErrors++;
        throw new SimulatedTransientError(op);
      }
    };

    this.objects = new Proxy(inner.objects, {
      get: (target, prop, receiver) => {
        if (prop === 'read') {
          return async (repo: string, hash: string) => {
            this.metrics.objectReads++;
            maybeTransientObject(`objects.read(${hash.slice(0, 8)})`);
            return target.read(repo, hash);
          };
        }
        if (prop === 'readRange') {
          return async (repo: string, hash: string, offset: number, length: number) => {
            this.metrics.objectReads++;
            maybeTransientObject(`objects.readRange(${hash.slice(0, 8)})`);
            return target.readRange(repo, hash, offset, length);
          };
        }
        if (prop === 'write') {
          return async (repo: string, data: Uint8Array) => {
            this.metrics.objectWrites++;
            maybeTransientObject('objects.write');
            if (this.policy.beforeObjectWrite !== undefined) await this.policy.beforeObjectWrite(repo, 1);
            return target.write(repo, data);
          };
        }
        if (prop === 'writeMany') {
          return async (repo: string, objects: readonly Uint8Array[]) => {
            this.metrics.objectWrites += objects.length;
            maybeTransientObject(`objects.writeMany(${objects.length})`);
            if (this.policy.beforeObjectWrite !== undefined) await this.policy.beforeObjectWrite(repo, objects.length);
            return target.writeMany(repo, objects);
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    this.datasets = new Proxy(inner.datasets, {
      get: (target, prop, receiver) => {
        if (prop === 'read' || prop === 'readVersioned' || prop === 'readAll' || prop === 'readMany') {
          const fn = Reflect.get(target, prop, receiver) as (...args: unknown[]) => unknown;
          return (...args: unknown[]) => {
            this.metrics.datasetReads++;
            return fn.apply(target, args);
          };
        }
        if (prop === 'write') {
          return async (repo: string, ws: string, path: string, ref: DatasetRef) => {
            this.metrics.datasetWrites++;
            checkDynamoBytes(`dataset-ref:${ws}/${path}`, encodeDatasetRef(ref).byteLength);
            maybeTransientRef(`datasets.write(${ws}/${path})`);
            return target.write(repo, ws, path, ref);
          };
        }
        if (prop === 'writeIf') {
          return async (repo: string, ws: string, path: string, ref: DatasetRef, expectedRevision: string | null) => {
            this.metrics.datasetWriteIfs++;
            checkDynamoBytes(`dataset-ref:${ws}/${path}`, encodeDatasetRef(ref).byteLength);
            maybeTransientRef(`datasets.writeIf(${ws}/${path})`);
            if (this.policy.beforeDatasetWriteIf !== undefined) {
              await this.policy.beforeDatasetWriteIf(repo, ws, path, expectedRevision);
            }
            const res = await target.writeIf(repo, ws, path, ref, expectedRevision);
            if (this.policy.afterDatasetWriteIf !== undefined) {
              await this.policy.afterDatasetWriteIf(repo, ws, path);
            }
            const ambigRate = this.policy.ambiguousDatasetWriteRate ?? 0;
            if (ambigRate > 0 && this.nextRand() < ambigRate) {
              this.metrics.injectedAmbiguousWrites++;
              throw new AmbiguousWriteError(`datasets.writeIf(${ws}/${path})`);
            }
            return res;
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    this.refs = new Proxy(inner.refs, {
      get: (target, prop, receiver) => {
        if (prop === 'workspaceWrite') {
          return async (repo: string, name: string, state: Uint8Array) => {
            checkDynamoBytes(`workspace:${name}`, state.byteLength);
            return target.workspaceWrite(repo, name, state);
          };
        }
        if (prop === 'executionWrite') {
          return async (repo: string, taskHash: string, inHash: string, executionId: string, status: ExecutionStatus) => {
            checkDynamoBytes(`execution:${taskHash.slice(0, 8)}/${executionId}`, encodeExecutionStatus(status).byteLength);
            return target.executionWrite(repo, taskHash, inHash, executionId, status);
          };
        }
        if (prop === 'dataflowRunWrite') {
          return async (repo: string, workspace: string, run: DataflowRun) => {
            checkDynamoBytes(`dataflow-run:${workspace}/${run.runId}`, encodeDataflowRun(run).byteLength);
            return target.dataflowRunWrite(repo, workspace, run);
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    this.calls = new Proxy(inner.calls, {
      get: (target, prop, receiver) => {
        if (prop === 'create') {
          return async (repo: string, job: FunctionCallJob) => {
            checkDynamoBytes(`function-call:${job.call.id}`, encodeFunctionCallJob(job).byteLength);
            return target.create(repo, job);
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
  }

  /** Replaces the active fault policy dynamically (e.g. toggling chaos on/off between phases). */
  setPolicy(next: FaultPolicy): void {
    this.policy = next;
  }

  runStates(repo: string): ExecutionStateStore {
    let wrapped = this.stateStores.get(repo);
    if (wrapped === undefined) {
      wrapped = new FaultInjectingStateStore(
        this.inner.runStates(repo),
        this.nextRand,
        () => this.policy,
        this.metrics,
        (item, bytes) => {
          if (bytes > this.metrics.maxDynamoDbItemBytes) this.metrics.maxDynamoDbItemBytes = bytes;
          if (this.policy.enforceDynamoDbLimit !== false) {
            const limit = this.policy.dynamoDbLimitBytes ?? MAX_DYNAMODB_ITEM_BYTES;
            if (bytes > limit) throw new CloudPayloadLimitError('dynamodb', item, bytes, limit);
          }
        },
      );
      this.stateStores.set(repo, wrapped);
    }
    return wrapped;
  }

  validateRepository(repo: string): Promise<void> {
    return this.inner.validateRepository(repo);
  }
}

// =============================================================================
// In-Process East Unit Runner (Zero Subprocess, 100% Portable)
// =============================================================================

/** Options for {@link InProcessUnitRunner}. */
export interface InProcessUnitRunnerOptions {
  /** Repository identifier. */
  readonly repo: string;
  /** Optional platform function packages served to units by package name. */
  readonly platforms?: Readonly<Record<string, readonly PlatformFunction[]>>;
  /** Session / boot identifier stamped on execution owner records. */
  readonly sessionId?: string;
  /** Maximum concurrent units inside `executeSplitTask` (default `4`). */
  readonly width?: number;
  /** Optional hook invoked before each unit executes (e.g. for deterministic scheduling / fault injection). */
  readonly beforeUnit?: (taskHash: string, inputHashes: readonly string[]) => Promise<void> | void;
}

function namesInDir(files: ReadonlyMap<string, Uint8Array>, dir: string): string[] {
  const names = new Set<string>();
  const prefix = `${dir}/`;
  for (const path of files.keys()) {
    if (path.startsWith(prefix)) {
      names.add(path.slice(prefix.length).split('/')[0]!);
    }
  }
  return [...names];
}

function segmentFileOf(files: ReadonlyMap<string, Uint8Array>, manifest: string, hash: string): Uint8Array {
  const seg = files.get(`${manifest}.segments/${hash}.beast2`);
  if (seg === undefined) throw new Error(`InProcessUnitRunner: missing segment ${hash} of ${manifest}`);
  return seg;
}

async function storeUnitWritten(
  storage: StorageBackend,
  repo: string,
  files: ReadonlyMap<string, Uint8Array>,
  file: string,
): Promise<string> {
  const bytes = files.get(file);
  if (bytes === undefined) throw new Error(`InProcessUnitRunner: unit wrote no ${file}`);
  const manifest = readBeast2Manifest(bytes);
  if (manifest === null) return storeDatasetBytes(storage, repo, bytes);
  const segHashes = [...new Set(manifest.entries.map((entry) => entry.hash))];
  await eachAtMost(segHashes, OBJECT_CONCURRENCY, async (hash) => {
    const stored = await storage.objects.write(repo, segmentFileOf(files, file, hash));
    if (stored !== hash) throw new Error(`InProcessUnitRunner: segment ${hash} stored as ${stored}`);
  });
  const manifestHash = await storage.objects.write(repo, bytes);
  return storeCollection(storage, repo, manifest.type, [{ stored: manifestHash }]);
}

async function collectBytes(source: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of source) {
    chunks.push(chunk);
    total += chunk.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Portable, subprocess-free {@link TaskRunner} executing pure East units
 * directly in memory via `@elaraai/east`'s `executeUnit` and `InMemoryUnitIO`.
 *
 * @remarks
 * Runs the exact same compiled IR as `east-node` for record mutations, index
 * builds, split tasks, merges, and intakes, enabling thousands of verified
 * multi-segment operations in seconds without spawning child processes.
 */
export class InProcessUnitRunner implements TaskRunner {
  readonly wholeIntakeLimit: number = 256 * 1024 * 1024;
  private readonly repo: string;
  private readonly platforms: Readonly<Record<string, readonly PlatformFunction[]>>;
  private readonly owner: ExecutionOwner;
  private readonly width: number;
  private readonly beforeUnit?: (taskHash: string, inputHashes: readonly string[]) => Promise<void> | void;
  private readonly liveness: ExecutionLiveness;
  private alive = true;
  /** Number of non-cached units executed so far. */
  executedUnits = 0;

  constructor(options: InProcessUnitRunnerOptions) {
    this.repo = options.repo;
    this.platforms = options.platforms ?? {};
    this.owner = { pid: 0n, pidStartTime: 0n, bootId: options.sessionId ?? `sim-${uuidv7()}` };
    this.width = options.width ?? 4;
    this.beforeUnit = options.beforeUnit;
    this.liveness = (storage, taskHash, inHash, running) => this.executionAlive(storage, taskHash, inHash, running);
  }

  /** Marks this runner instance dead so cache probes treat its running records as interrupted. */
  kill(): void {
    this.alive = false;
  }

  async execute(storage: StorageBackend, taskHash: string, inputHashes: string[], options: TaskExecuteOptions = {}): Promise<TaskResult> {
    const inHash = inputsHash(inputHashes);
    const startTime = Date.now();
    if (options.force !== true) {
      const cached = await probeExecutionCache(storage, this.repo, taskHash, inHash, this.liveness);
      if (cached !== null) return toTaskResult(cached);
    }
    const ids: ExecutionIds = { inHash, executionId: uuidv7(), startTime };
    const task = await readTaskObject(storage, this.repo, taskHash, inputHashes, ids, false);
    if (!('body' in task)) return toTaskResult(task);
    if (isSplitTask(task)) {
      return toTaskResult(await executeSplitTask(
        storage,
        this.repo,
        taskHash,
        task,
        inputHashes,
        ids,
        {
          ...(options.force !== undefined && { force: options.force }),
          ...(options.signal !== undefined && { signal: options.signal }),
          ...(options.onPartitionProgress !== undefined && { onPartitionProgress: options.onPartitionProgress }),
        },
        (unitInputs, unitIds, merge, _expectedPeakBytes, own) =>
          this.runUnit(storage, taskHash, task, unitInputs, unitIds, options, merge, !own),
        { width: this.width, owner: this.owner, executionAlive: this.liveness },
      ));
    }
    return toTaskResult(await this.runUnit(storage, taskHash, task, inputHashes, ids, options, null, false));
  }

  async executeUnit(storage: StorageBackend, taskHash: string, unit: SplitUnit, options: TaskExecuteOptions = {}): Promise<TaskResult> {
    const inHash = inputsHash(unit.inputs);
    if (options.force !== true) {
      const cached = await probeExecutionCache(storage, this.repo, taskHash, inHash, this.liveness);
      if (cached !== null) return toTaskResult(cached);
    }
    const ids: ExecutionIds = { inHash, executionId: uuidv7(), startTime: Date.now() };
    const task = await readTaskObject(storage, this.repo, taskHash, unit.inputs, ids, !unit.own);
    if (!('body' in task)) return toTaskResult(task);
    return toTaskResult(await this.runUnit(storage, taskHash, task, unit.inputs, ids, options, unit.merge, !unit.own));
  }

  async executionAlive(storage: StorageBackend, taskHash: string, inHash: string, running: RunningExecution): Promise<boolean> {
    const owner = await storage.refs.executionOwnerRead(this.repo, taskHash, inHash, running.executionId);
    if (owner === null || !sameInteger(owner.pid, 0n)) return false;
    return this.alive && owner.bootId === this.owner.bootId;
  }

  async runDetached(spec: DetachedSpec, options: DetachedRunOptions = {}): Promise<DetachedResult> {
    if (spec.runner.type === 'custom') {
      return { kind: 'failed', exitCode: -1, stdout: '', stderr: 'InProcessUnitRunner does not run custom commands', stdoutTruncated: false, stderrTruncated: false };
    }
    const files = new Map<string, Uint8Array>([['program.beast2', spec.bodyIr.slice()]]);
    const inputs: string[] = [];
    for (const [i, arg] of spec.args.entries()) {
      const at = `input-${i}.beast2`;
      if (arg instanceof Uint8Array) {
        files.set(at, arg.slice());
      } else if (options.storage === undefined) {
        throw new Error(`InProcessUnitRunner.runDetached: dataset argument ${i + 1} requires options.storage`);
      } else {
        await this.stageDataset(options.storage, arg.dataset, at, files);
      }
      inputs.push(at);
    }
    const unit = callUnitOf(spec.runner, 'program.beast2', inputs, 'output.beast2', 1, false);
    const io = new InMemoryUnitIO([...files.entries()]);
    const result = await executeUnit(unit, io, { platforms: (name) => this.resolvePlatforms(name) });
    if (result.outcome.type === 'failed') {
      return {
        kind: 'failed',
        exitCode: 1,
        stdout: '',
        stderr: result.outcome.value.message,
        stdoutTruncated: false,
        stderrTruncated: false,
      };
    }
    const written = io.files.get('output.beast2');
    if (written === undefined) {
      return { kind: 'failed', exitCode: 0, stdout: '', stderr: 'Unit wrote no output file', stdoutTruncated: false, stderrTruncated: false };
    }
    const limit = spec.limits.maxResultBytes;
    if (written.byteLength > limit) {
      return { kind: 'too_large', bytes: written.byteLength, limit, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false };
    }
    const manifest = readBeast2Manifest(written);
    if (manifest === null) {
      return { kind: 'success', value: written, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false };
    }
    const totalBytes = manifestByteSize(manifest);
    if (totalBytes > limit) {
      return { kind: 'too_large', bytes: totalBytes, limit, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false };
    }
    const value = manifest.entries.length === 0
      ? encodeBeast2SegmentsFor(manifest.type)([])
      : spliceBeast2(manifest.entries.map((entry) => segmentFileOf(io.files, 'output.beast2', entry.hash)));
    return { kind: 'success', value, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false };
  }

  async intake(storage: StorageBackend, spec: IntakeSpec, options: IntakeOptions = {}): Promise<IntakeResult> {
    if (!('object' in spec.source)) {
      throw new Error('InProcessUnitRunner.intake only accepts object sources');
    }
    if (options.signal?.aborted) {
      const err = new Error('intake: aborted');
      err.name = 'AbortError';
      throw err;
    }
    const files = new Map<string, Uint8Array>([[INTAKE_TYPE_FILE, encodeBeast2For(EastTypeValueType)(spec.type)]]);
    let segments = spec.segments ?? null;
    const piece = segments === null ? null : await deliveryPiece(storage, this.repo, spec.source.object, segments);
    if (piece === null) {
      files.set('delivery.beast2', await storage.objects.read(this.repo, spec.source.object));
    } else {
      files.set('delivery.beast2', await collectBytes(piece.bytes));
      segments = piece.segments;
    }
    const io = new InMemoryUnitIO([...files.entries()]);
    const result = await executeUnit(intakeUnitOf('delivery.beast2', segments, 1), io, {
      platforms: (name) => this.resolvePlatforms(name),
    });
    if (result.outcome.type === 'failed') {
      const msg = result.outcome.value.message;
      throw new DeliveryRefusedError('sim-in-process', piece === null ? msg : piece.inDelivery(msg), msg);
    }
    return { hash: await storeUnitWritten(storage, this.repo, io.files, INTAKE_OUTPUT_FILE), runner: 'sim-in-process' };
  }

  private resolvePlatforms(name: string): readonly PlatformFunction[] {
    return this.platforms[name] ?? [];
  }

  private async runUnit(
    storage: StorageBackend,
    taskHash: string,
    task: TaskObject,
    inputHashes: string[],
    ids: ExecutionIds,
    options: TaskExecuteOptions,
    merge: MergeParts | null,
    isUnit: boolean,
  ): Promise<ExecutionResult> {
    const attempt = new ExecutionAttempt(storage, this.repo, taskHash, inputHashes, ids, isUnit);
    if (task.body.type === 'command' || task.runner.type === 'custom') {
      return attempt.recordError('InProcessUnitRunner does not execute custom/command tasks');
    }
    if (options.signal?.aborted) {
      return attempt.recordStopped('cancelled', 'cancelled: aborted before unit start');
    }
    if (this.beforeUnit !== undefined) {
      await this.beforeUnit(taskHash, inputHashes);
    }
    if (options.signal?.aborted) {
      return attempt.recordStopped('cancelled', 'cancelled: aborted during unit hook');
    }

    const files = new Map<string, Uint8Array>();
    const staged = new Map<string, string>();
    const stage = async (name: string, hash: string): Promise<void> => {
      staged.set(name, hash);
      files.set(name, await storage.objects.read(this.repo, hash));
    };

    let form: UnitForm;
    if (merge === null) {
      form = await runUnitOf(task, await this.stageDatasets(storage, inputHashes, files), 1, false, stage);
    } else {
      const parts = await this.stageDatasets(storage, [...(merge.range === null ? [] : [merge.range]), ...merge.parts], files);
      form = merge.range === null
        ? await mergeUnitOf(task, parts, null, 1, false, stage)
        : await mergeUnitOf(task, parts.slice(1), parts[0]!, 1, false, stage);
    }

    const startedAt = new Date();
    await attempt.recordOwner(this.owner, startedAt);
    await attempt.recordRunning(this.owner, startedAt);

    this.executedUnits++;
    const io = new InMemoryUnitIO([...files.entries()]);
    let unitResult = await executeUnit(form.unit, io, { platforms: (name) => this.resolvePlatforms(name) });
    let runs: string[] = [];
    let outputFiles: ReadonlyMap<string, Uint8Array> = io.files;

    if (unitResult.outcome.type === 'ok' && emitsRuns(form.unit)) {
      runs = outputRunsOf(namesInDir(io.files, UNIT_OUTPUT_DIR));
      const merging = outputMergeUnitOf(form.unit, runs);
      if (merging !== null) {
        const mergeEntries: Array<[string, Uint8Array]> = [...io.files.entries()]
          .filter(([path]) => path.startsWith(`${UNIT_OUTPUT_DIR}/`));
        const outKind = form.unit.work.type === 'run' ? form.unit.work.value.output : null;
        if (outKind?.type === 'dict' && outKind.value.merge.type === 'some') {
          const name = outKind.value.merge.value;
          mergeEntries.push([name, await storage.objects.read(this.repo, staged.get(name)!)]);
        }
        const mergeIo = new InMemoryUnitIO(mergeEntries);
        unitResult = await executeUnit(merging, mergeIo, { platforms: (name) => this.resolvePlatforms(name) });
        const combined = new Map<string, Uint8Array>(io.files);
        for (const [k, v] of mergeIo.files) combined.set(k, v);
        outputFiles = combined;
      }
    }

    if (unitResult.outcome.type === 'failed') {
      const msg = unitResult.outcome.value.message;
      const stderrLog = attempt.log('stderr');
      void stderrLog.push(`Error: ${msg}\n`);
      await stderrLog.idle();
      return attempt.recordFailed(1, `Exit code: 1\nstderr:\nError: ${msg}`);
    }

    const outputHash = await this.storeUnitOutput(storage, form.unit, runs, outputFiles, staged);
    return attempt.recordSuccess(outputHash);
  }

  private async storeUnitOutput(
    storage: StorageBackend,
    unit: Unit,
    runs: readonly string[],
    files: ReadonlyMap<string, Uint8Array>,
    staged: ReadonlyMap<string, string>,
  ): Promise<string> {
    const place = unitOutputOf(unit, runs);
    if ('file' in place) return storeUnitWritten(storage, this.repo, files, place.file);
    const program = staged.get(place.program);
    if (program === undefined) throw new Error(`InProcessUnitRunner: program ${place.program} not staged`);
    return storeCollection(storage, this.repo, emittedCollectionType(await storage.objects.read(this.repo, program), place.empty), []);
  }

  private async stageDatasets(storage: StorageBackend, hashes: readonly string[], files: Map<string, Uint8Array>): Promise<string[]> {
    const names: string[] = [];
    for (const [i, hash] of hashes.entries()) {
      const at = `input-${i}.beast2`;
      await this.stageDataset(storage, hash, at, files);
      names.push(at);
    }
    return names;
  }

  private async stageDataset(storage: StorageBackend, dataset: string, at: string, files: Map<string, Uint8Array>): Promise<void> {
    const { hash, manifest } = await openDatasetObject(storage, this.repo, dataset);
    files.set(at, await storage.objects.read(this.repo, hash));
    if (manifest === null) return;
    const segments = [...new Set(manifest.entries.map((entry) => entry.hash))];
    await eachAtMost(segments, OBJECT_CONCURRENCY, async (seg) => {
      files.set(`${at}.segments/${seg}.beast2`, await storage.objects.read(this.repo, seg));
    });
  }
}

// =============================================================================
// Simulated Cluster: Multi-Instance API & Step Functions Amnesia Mode
// =============================================================================

/** One independent simulated API/orchestrator instance sharing a cluster backend. */
export interface SimulatedInstance {
  /** Unique instance identifier. */
  readonly id: string;
  /** Independent `LocalOrchestrator` backed by the cluster's shared `ExecutionStateStore`. */
  readonly orchestrator: LocalOrchestrator;
  /** Independent `InProcessUnitRunner` with its own owner identity. */
  readonly runner: InProcessUnitRunner;
}

/** Options for {@link SimulatedCluster.runStepFunctionDataflow}. */
export interface StepFunctionAmnesiaOptions {
  /** Workspace to execute. */
  readonly workspace: string;
  /** Optional hook invoked BETWEEN every stateless Step Functions step (e.g. inject user edits or GC!). */
  readonly betweenSteps?: (stepIndex: number, state: DataflowExecutionState) => Promise<void> | void;
  /** Maximum step iterations before failing as non-terminating (default `200`). */
  readonly maxSteps?: number;
  /** Enforce AWS Step Functions 256 KiB payload ceiling on every step handoff (default `true`). */
  readonly enforceSfnLimit?: boolean;
  /** Override SFN state payload limit in bytes (default {@link MAX_SFN_STATE_BYTES}). */
  readonly sfnLimitBytes?: number;
}

/** Summary returned by {@link SimulatedCluster.runStepFunctionDataflow}. */
export interface StepFunctionAmnesiaResult {
  /** Finalize result produced by `stepFinalize`. */
  readonly finalized: FinalizeResult;
  /** Number of stateless amnesia step boundaries crossed. */
  readonly stepsExecuted: number;
  /** Maximum serialized Step Functions handoff size observed (in bytes). */
  readonly maxSfnStateBytes: number;
  /** Execution ID of the completed run. */
  readonly executionId: string;
}

/** Options for {@link SimulatedCluster}. */
export interface SimulatedClusterOptions {
  /** Deterministic PRNG seed (default `0xe3_d570`). */
  readonly seed?: number;
  /** Repository name (default `'sim-repo'`). */
  readonly repo?: string;
  /** Optional custom underlying backend (defaults to fresh `InMemoryStorage`). */
  readonly innerStorage?: StorageBackend;
  /** Fault injection policy applied to the shared backend. */
  readonly faultPolicy?: FaultPolicy;
  /** Platform packages passed to spawned `InProcessUnitRunner` instances. */
  readonly platforms?: Readonly<Record<string, readonly PlatformFunction[]>>;
}

/**
 * Deterministic Simulation Testing cluster combining a shared
 * {@link FaultInjectingStorage}, {@link SimulatedClock}, multi-instance API
 * workers, Step Functions Amnesia dataflow driver, and referential integrity
 * verifier.
 */
export class SimulatedCluster {
  readonly repo: string;
  readonly clock: SimulatedClock;
  readonly storage: FaultInjectingStorage;
  readonly rand: () => number;
  private readonly platforms?: Readonly<Record<string, readonly PlatformFunction[]>>;
  private instanceSeq = 0;

  constructor(options: SimulatedClusterOptions = {}) {
    const seed = options.seed ?? 0xe3_d570;
    this.repo = options.repo ?? 'sim-repo';
    this.clock = new SimulatedClock();
    this.rand = randomStream(seed);
    this.platforms = options.platforms;
    const inner = options.innerStorage ?? new InMemoryStorage();
    this.storage = new FaultInjectingStorage(inner, { seed, ...options.faultPolicy });
  }

  /** Initializes the simulated repository if it does not yet exist. */
  async init(): Promise<void> {
    if (!(await this.storage.repos.exists(this.repo))) {
      await this.storage.repos.create(this.repo);
    }
  }

  /**
   * Spawns a fresh, completely isolated server instance sharing only the
   * cluster's {@link storage} (Multi-Instance API Mode).
   */
  createInstance(): SimulatedInstance {
    const id = `api-${++this.instanceSeq}`;
    const runner = new InProcessUnitRunner({
      repo: this.repo,
      sessionId: id,
      ...(this.platforms !== undefined && { platforms: this.platforms }),
    });
    const orchestrator = new LocalOrchestrator(this.storage.runStates(this.repo));
    return { id, orchestrator, runner };
  }

  /**
   * Executes a workspace dataflow in **Step Functions Amnesia Mode**:
   * between every step transition, all in-process state is discarded and
   * reloaded fresh from `ExecutionStateStore.read()`, verifying that:
   * - every step handoff stays within the 256 KiB Step Functions payload limit,
   * - no step relies on unpersisted in-memory orchestrator state,
   * - reactive input changes & concurrent GC sweeps between steps converge cleanly.
   *
   * @param options - Workspace, inter-step chaos hook, and payload limit settings
   * @returns Completion summary with step count and max observed SFN payload bytes
   */
  async runStepFunctionDataflow(options: StepFunctionAmnesiaOptions): Promise<StepFunctionAmnesiaResult> {
    const stateStore = this.storage.runStates(this.repo);
    const maxSteps = options.maxSteps ?? 200;
    const enforceSfn = options.enforceSfnLimit !== false;
    const sfnLimit = options.sfnLimitBytes ?? MAX_SFN_STATE_BYTES;
    const executionId = uuidv7();
    let maxSfnStateBytes = 0;

    const assertSfnPayload = (label: string, state: DataflowExecutionState): void => {
      const bytes = encodeExecutionState(stateWithoutEvents(state)).byteLength;
      if (bytes > maxSfnStateBytes) maxSfnStateBytes = bytes;
      if (enforceSfn && bytes > sfnLimit) {
        throw new CloudPayloadLimitError('sfn', `${label} (${options.workspace}/${executionId})`, bytes, sfnLimit);
      }
    };

    const reload = async (): Promise<DataflowExecutionState> => {
      const fresh = await stateStore.read(this.repo, options.workspace, executionId);
      if (fresh === null) throw new Error(`Amnesia reload failed: execution ${executionId} disappeared`);
      assertSfnPayload('reload', fresh);
      return fresh;
    };

    const initResult = await stepInitialize(this.storage, this.repo, options.workspace, executionId);
    assertSfnPayload('initialize', initResult.state);
    await stateStore.create(initResult.state);

    let stepsExecuted = 0;
    for (;;) {
      if (stepsExecuted >= maxSteps) {
        throw new Error(`Step Functions Amnesia run exceeded maxSteps=${maxSteps} without converging`);
      }
      // Fresh stateless Lambda invocation: reload everything from storage, fresh runner!
      let state = await reload();
      if (options.betweenSteps !== undefined) {
        await options.betweenSteps(stepsExecuted, state);
        state = await reload();
      }
      stepsExecuted++;

      // Check for reactive root input edits made by concurrent writers
      const detected = await stepDetectInputChanges(this.storage, state);
      if (detected.changes.length > 0) {
        stepInvalidateTasks(state, detected.changes);
        assertSfnPayload('invalidate', state);
        await stateStore.update(state);
        continue;
      }

      if (stepIsComplete(state)) {
        const { result: finalized } = stepFinalize(state);
        assertSfnPayload('finalize', state);
        await stateStore.update(state);
        return { finalized, stepsExecuted, maxSfnStateBytes, executionId };
      }

      // Recover any stranded in-progress/deferred tasks (simulating Lambda crash/yield)
      stepYield(state);

      const ready = stepGetReady(state);
      if (ready.length === 0) {
        throw new Error(`Step Functions Amnesia stalled: no ready tasks and run not complete at step ${stepsExecuted}`);
      }

      // Pick a single ready task deterministically from our seeded PRNG
      const chosen = ready[Math.floor(this.rand() * ready.length)]!;
      const prep = await stepPrepareTask(this.storage, state, chosen);
      if (prep.kind === 'waiting') {
        stepTasksWaiting(state, prep.task, prep.unassigned);
        assertSfnPayload('waiting', state);
        await stateStore.update(state);
        continue;
      }

      const vvCheck = stepCheckVersionConsistency(state, chosen);
      if (!vvCheck.consistent) {
        (state.tasks.get(chosen) as Mutable<TaskState>).status = 'deferred';
        assertSfnPayload('vv-deferred', state);
        await stateStore.update(state);
        continue;
      }

      stepTaskStarted(state, chosen);
      assertSfnPayload('started', state);
      await stateStore.update(state);

      // Fresh runner per task invocation (zero cross-step memory)
      const runner = new InProcessUnitRunner({
        repo: this.repo,
        sessionId: `sfn-step-${stepsExecuted}`,
        ...(this.platforms !== undefined && { platforms: this.platforms }),
      });
      const launchVV = new Map(vvCheck.mergedVV);
      const taskResult = await runner.execute(this.storage, prep.taskHash, prep.inputHashes);

      // Reload fresh state before committing task completion (another step/edit may have landed!)
      state = await reload();
      if (options.betweenSteps !== undefined) {
        await options.betweenSteps(stepsExecuted, state);
        state = await reload();
      }

      if (taskResult.state === 'success' && taskResult.outputHash !== undefined) {
        const latestChanges = await stepDetectInputChanges(this.storage, state);
        if (latestChanges.changes.length > 0) {
          stepInvalidateTasks(state, latestChanges.changes);
        }
        if (stepTaskResultStale(state, chosen, launchVV)) {
          // Discard stale result forward-only and re-queue
          stepYield(state);
          assertSfnPayload('stale-discard', state);
          await stateStore.update(state);
          continue;
        }
        stepTaskCompleted(
          state,
          chosen,
          taskResult.outputHash,
          taskResult.cached,
          1,
          { inputsHash: inputsHash(prep.inputHashes), executionId: taskResult.executionId },
        );
        await stepApplyTreeUpdate(this.storage, this.repo, options.workspace, prep.outputPath, taskResult.outputHash, launchVV);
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

      assertSfnPayload('post-task', state);
      await stateStore.update(state);
    }
  }

  /** Runs a full repository GC sweep against the cluster storage. */
  async runGc(options: GcOptions = {}): Promise<GcResult> {
    return repoGc(this.storage, this.repo, { minAge: 0, ...options });
  }
}

/**
 * Walks every root, workspace ref, record state object, collection manifest,
 * and segment in `repo` and asserts zero missing or corrupt object references.
 *
 * @param storage - Storage backend to inspect
 * @param repo - Repository identifier
 * @throws {ReferentialIntegrityError} When any reachable object, manifest, or segment is missing/corrupt
 */
export async function assertReferentialIntegrity(storage: StorageBackend, repo: string): Promise<void> {
  const findings: string[] = [];

  // 1. Walk full GC reachability graph (packages, workspaces, executions, calls, commit chains, manifests)
  const roots = await collectAllRoots(storage.repos, repo);
  for (const root of roots) {
    if (!(await storage.objects.exists(repo, root))) {
      findings.push(`missing GC root object ${root}`);
    }
  }
  try {
    const { readObject, readHead } = gcObjectReaders(storage, repo);
    const reachable = await markReachable(readObject, roots, { readHead });
    for (const hash of reachable) {
      if (!(await storage.objects.exists(repo, hash))) {
        findings.push(`missing reachable object ${hash}`);
      }
    }
  } catch (err) {
    findings.push(`markReachable failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Independently verify every workspace's dataset refs, record states, manifests & segments
  const workspaces = await storage.refs.workspaceList(repo);
  for (const ws of workspaces) {
    const refs = await storage.datasets.readAll(repo, ws);
    for (const [path, ref] of refs) {
      if (ref.type !== 'value') continue;
      if (!(await storage.objects.exists(repo, ref.value.hash))) {
        findings.push(`workspace '${ws}' dataset '${path}' points to missing object ${ref.value.hash}`);
        continue;
      }
      // If it's a record state object or collection manifest, verify every referenced manifest & segment exists
      const recState = await readRecordStateObject(storage, repo, ref.value.hash);
      const manifestHashes = recState !== null
        ? [recState.primary, ...[...recState.indexes.values()].map((e) => e.manifest)]
        : [ref.value.hash];
      for (const mHash of manifestHashes) {
        if (!(await storage.objects.exists(repo, mHash))) {
          findings.push(`workspace '${ws}' dataset '${path}' references missing manifest ${mHash}`);
          continue;
        }
        const bytes = await storage.objects.read(repo, mHash);
        const rawManifest = readBeast2Manifest(bytes);
        if (rawManifest !== null) {
          const decoded = decodeCollectionManifest(bytes);
          if (!(await storage.objects.exists(repo, decoded.header))) {
            findings.push(`manifest ${mHash} in '${ws}/${path}' references missing header ${decoded.header}`);
          }
          for (const entry of decoded.entries) {
            if (!(await storage.objects.exists(repo, entry.hash))) {
              findings.push(`manifest ${mHash} in '${ws}/${path}' references missing segment ${entry.hash}`);
            }
          }
        }
      }
    }

    // Verify deployed package record objects are intact
    try {
      const { hash: pkgHash } = await workspaceGetPackage(storage, repo, ws);
      const pkg = decodePackageObject(await storage.objects.read(repo, pkgHash));
      for (const [recName, recHash] of pkg.records) {
        if (!(await storage.objects.exists(repo, recHash))) {
          findings.push(`workspace '${ws}' package record '${recName}' missing object ${recHash}`);
          continue;
        }
        const recObj = decodeRecordObject(await storage.objects.read(repo, recHash));
        for (const [idxName, idxHash] of recObj.indexes) {
          if (!(await storage.objects.exists(repo, idxHash))) {
            findings.push(`workspace '${ws}' record '${recName}' index '${idxName}' missing object ${idxHash}`);
          }
        }
      }
    } catch {
      // Undeployed workspace has no package yet
    }
  }

  if (findings.length > 0) {
    throw new ReferentialIntegrityError(findings);
  }
}
