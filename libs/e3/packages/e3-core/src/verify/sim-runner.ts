/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Portable Layer 2 DST building blocks (zero Node.js / filesystem imports):
 * - {@link SimulatedClock}: deterministic monotonic logical clock with seeded UUIDv7 generation
 * - {@link FaultInjectingStorage} & {@link FaultInjectingStateStore}: seeded fault injection
 *   (transient errors, partial batch writes, ambiguous-write timeouts, optimistic state
 *   refusals, interleaving hooks), isolated per-instance/per-step storage views (breaking
 *   module-level `hashMemo` cache sharing), BEAST2 round-trip verification on state reads,
 *   and hard AWS DynamoDB (400 KiB) + Step Functions (256 KiB Base64-JSON envelope) limits
 * - {@link InProcessUnitRunner}: portable, subprocess-free `TaskRunner` backed by
 *   `@elaraai/east`'s `executeUnit` + `InMemoryUnitIO`, a mutation's delta applied in its
 *   program's launch, and an output that is an input changed made in its own, as every
 *   runner does, with shared cluster session liveness,
 *   simulated clock timestamps, full post-running error cleanup, cancellation/timeout enforcement,
 *   and strict platform resolution
 * - {@link assertReferentialIntegrity}: exhaustive reachability & graph integrity verifier
 *   recording every missing `'node'`, `'value'`, and `'leaf'` edge across objects, packages,
 *   audit chains, multi-level manifests, run states, and dataflow runs
 *
 * @packageDocumentation
 */

import {
  EastTypeValueType,
  InMemoryUnitIO,
  IntegerType,
  decodeBeast2For,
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
  COMPOSITE_RECORD_STATE_KIND,
  DataflowExecutionStateType,
  DataflowRunType,
  DatasetRefType,
  ExecutionEventType,
  ExecutionOwnerType,
  ExecutionStatusType,
  RepositoryRecordType,
  WorkspaceRecordType,
  beforeObjects,
  decodeCollectionManifest,
  decodeDataflowExecutionState,
  decodePackageObject,
  decodeRecordObject,
  encodeFunctionCallJob,
  encodeRecordLoadJob,
  manifestByteSize,
  type DataflowRun,
  type DatasetRef,
  type ExecutionOwner,
  type ExecutionStatus,
  type FunctionCallJob,
  type RecordLoadJob,
  type RecordSourceLoad,
  type RepositoryRecord,
  type TaskObject,
} from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from '../concurrency.js';
import { openDatasetObject, readRecordStateObject } from '../dataset-open.js';
import type {
  ExecutionStateStore,
  ExecutionStatusDetails,
  StateUpdateOptions,
  StateWriteOutcome,
  StoredRunState,
  TaskStatusDetails,
} from '../dataflow/state-store/interfaces.js';
import { stateWithoutEvents } from '../dataflow/state-store/events.js';
import type {
  DataflowExecutionState,
  ExecutionEvent,
  ExecutionStateSummary,
  TaskStatus,
} from '../dataflow/types.js';
import { deliveryPiece } from '../delivery-intake.js';
import { DeliveryRefusedError, WorkspaceNotDeployedError } from '../errors.js';
import { ExecutionAttempt, readTaskObject, toTaskResult } from '../execution/attempt.js';
import { probeExecutionCache, type ExecutionIds, type ExecutionResult } from '../execution/cache.js';
import { executeSplitTask, isSplitTask } from '../execution/engine.js';
import type {
  DefaultRunner,
  DetachedResult,
  DetachedRunOptions,
  DetachedSpec,
  ExecutionLiveness,
  IntakeOptions,
  IntakeResult,
  IntakeSpec,
  MergeParts,
  MutationApply,
  MutationResult,
  MutationSpec,
  RunningExecution,
  SplitUnit,
  TaskExecuteOptions,
  TaskResult,
  TaskRunner,
} from '../execution/interfaces.js';
import { outputPatchOf } from '../execution/output-patch.js';
import { applyInMemory, type MemoryPatched } from '../execution/patch-memory.js';
import {
  INTAKE_OUTPUT_FILE,
  INTAKE_TYPE_FILE,
  UNIT_EMITTED_FILE,
  callUnitOf,
  intakeUnitOf,
  mergeUnitOf,
  runUnitOf,
  unitInputFile,
  unitLoadsOf,
  unitOutputOf,
  type PatchPlan,
  type UnitStage,
} from '../execution/unit-forms.js';
import { inputsHash } from '../executions.js';
import { collectAllRoots, gcObjectReaders, markReachable } from '../gc.js';
import { isObjectHash } from '../objects.js';
import { launchMutation, planLaunch, storedBeside, type MutationLaunch } from '../record-launch.js';
import { storeCollection, storeDatasetBytes } from '../store-collection.js';
import type {
  DatasetRefStore,
  FunctionCallEnd,
  FunctionCallStore,
  LockAcquireOptions,
  LockOperation,
  LockService,
  LogStore,
  ObjectStore,
  RecordLoadSent,
  RecordLoadStore,
  RefStore,
  RepoStore,
  StorageBackend,
} from '../storage/interfaces.js';
import { uuidv7 } from '../uuid.js';
import { workspaceGetPackage } from '../workspaces.js';

/** Hard DynamoDB single-item size ceiling enforced in cloud simulation (400 KiB). */
export const MAX_DYNAMODB_ITEM_BYTES = 400 * 1024;

/** Conservative DynamoDB key + attribute metadata overhead added to every encoded item check. */
export const DYNAMODB_ITEM_OVERHEAD_BYTES = 256;

/** Hard AWS Step Functions state payload ceiling enforced in amnesia simulation (256 KiB). */
export const MAX_SFN_STATE_BYTES = 256 * 1024;

/** Conservative AWS Step Functions JSON wrapper overhead around Base64-encoded binary state. */
export const SFN_ENVELOPE_OVERHEAD_BYTES = 256;

/**
 * Computes conservative UTF-8 AWS Step Functions handoff size when carrying a
 * binary BEAST2 payload Base64-encoded inside a JSON state object.
 *
 * @param rawBinaryBytes - Raw BEAST2 byte length
 * @returns Conservative UTF-8 JSON envelope byte length
 */
export function sfnEnvelopeBytes(rawBinaryBytes: number): number {
  return Math.ceil(rawBinaryBytes / 3) * 4 + SFN_ENVELOPE_OVERHEAD_BYTES;
}

const encodeDatasetRef = encodeBeast2For(DatasetRefType);
const encodeExecutionStatus = encodeBeast2For(ExecutionStatusType);
const encodeExecutionOwner = encodeBeast2For(ExecutionOwnerType);
const encodeDataflowRun = encodeBeast2For(DataflowRunType);
const encodeExecutionState = encodeBeast2For(DataflowExecutionStateType);
const encodeExecutionEvent = encodeBeast2For(ExecutionEventType);
const encodeRepositoryRecord = encodeBeast2For(RepositoryRecordType);
const decodeWorkspaceRecord = decodeBeast2For(WorkspaceRecordType);
const sameInteger = equalFor(IntegerType);
const UTF8_ENCODER = new TextEncoder();

/** Error thrown when a simulated write exceeds a cloud service payload limit. */
export class CloudPayloadLimitError extends Error {
  /** Service limit violated (`'dynamodb'` or `'sfn'`). */
  readonly service: 'dynamodb' | 'sfn';
  /** Encoded byte length (including cloud encoding/key overhead) that exceeded the ceiling. */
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

/** Error thrown for an injected transient backend failure (write did not land, or only partially landed for `writeMany`). */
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
  private idSeq = 0;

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

  /**
   * Generates a deterministic, valid RFC 9562 UUIDv7 stamped with the current
   * simulated epoch timestamp and monotonic counter + seeded PRNG bits.
   *
   * @param rand - Seeded PRNG stream returning values in `[0, 1)`
   * @returns Valid lowercase UUIDv7 string
   */
  nextUuidv7(rand: () => number): string {
    const seq = (++this.idSeq) & 0xfff;
    const ms = BigInt(this.currentMs);
    const bytes = new Uint8Array(16);
    bytes[0] = Number((ms >> 40n) & 0xffn);
    bytes[1] = Number((ms >> 32n) & 0xffn);
    bytes[2] = Number((ms >> 24n) & 0xffn);
    bytes[3] = Number((ms >> 16n) & 0xffn);
    bytes[4] = Number((ms >> 8n) & 0xffn);
    bytes[5] = Number(ms & 0xffn);
    bytes[6] = 0x70 | ((seq >> 8) & 0x0f);
    bytes[7] = seq & 0xff;
    bytes[8] = 0x80 | (Math.floor(rand() * 64) & 0x3f);
    for (let i = 9; i < 16; i++) {
      bytes[i] = Math.floor(rand() * 256) & 0xff;
    }
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
}

/** Fault injection knobs for {@link FaultInjectingStorage}. */
export interface FaultPolicy {
  /** Seed for deterministic fault selection via `@elaraai/east/internal`'s `randomStream`. */
  readonly seed?: number;
  /** Probability [0, 1] of throwing {@link SimulatedTransientError} BEFORE an object read/write/touch/stat. */
  readonly transientObjectErrorRate?: number;
  /** Probability [0, 1] of partial `objects.writeMany` (writes first half, then throws transient error). */
  readonly partialWriteManyRate?: number;
  /** Probability [0, 1] of throwing {@link SimulatedTransientError} BEFORE a dataset/ref/state read or write. */
  readonly transientRefErrorRate?: number;
  /** Probability [0, 1] of throwing {@link SimulatedTransientError} BEFORE a lock acquire. */
  readonly transientLockErrorRate?: number;
  /** Probability [0, 1] of throwing {@link SimulatedTransientError} BEFORE a GC repo scan/delete step. */
  readonly transientGcErrorRate?: number;
  /**
   * Probability [0, 1] of committing `datasets.writeIf` (and optionally `datasets.write`)
   * durably and THEN throwing {@link AmbiguousWriteError}.
   */
  readonly ambiguousDatasetWriteRate?: number;
  /**
   * Probability [0, 1] of committing `ExecutionStateStore.update` durably and THEN
   * throwing {@link AmbiguousWriteError}.
   */
  readonly ambiguousStateWriteRate?: number;
  /** Probability [0, 1] of `ExecutionStateStore.update` returning `'refused'` (simulating optimistic concurrency conflict). */
  readonly refuseStateUpdateRate?: number;
  /** Enforce DynamoDB 400 KiB item size cap on every metadata/ref/state/call/event write (default `true`). */
  readonly enforceDynamoDbLimit?: boolean;
  /** Override DynamoDB item limit in bytes (default {@link MAX_DYNAMODB_ITEM_BYTES}). */
  readonly dynamoDbLimitBytes?: number;
  /** Round-trip `ExecutionStateStore.read`/`readLatest` through BEAST2 encode+decode (default `true`). */
  readonly roundTripExecutionState?: boolean;
  /** Optional deterministic interleaving hook called before `datasets.writeIf`. */
  readonly beforeDatasetWriteIf?: (repo: string, ws: string, path: string, expectedRevision: string | null) => Promise<void> | void;
  /** Optional deterministic interleaving hook called after `datasets.writeIf` commits. */
  readonly afterDatasetWriteIf?: (repo: string, ws: string, path: string) => Promise<void> | void;
  /** Optional deterministic interleaving hook called before `objects.write` / `writeMany`. */
  readonly beforeObjectWrite?: (repo: string, count: number) => Promise<void> | void;
  /** Optional deterministic interleaving hook called before `objects.touch`. */
  readonly beforeObjectTouch?: (repo: string, hashes: readonly string[]) => Promise<void> | void;
  /** Optional deterministic interleaving hook called before `locks.acquire`. */
  readonly beforeLockAcquire?: (repo: string, resource: string, operation: LockOperation) => Promise<void> | void;
  /** Optional deterministic interleaving hook called before `ExecutionStateStore.update`. */
  readonly beforeStateUpdate?: (state: DataflowExecutionState) => Promise<void> | void;
}

/** Counters and payload high-water marks recorded by {@link FaultInjectingStorage}. */
export interface StorageFaultMetrics {
  objectReads: number;
  objectWrites: number;
  objectTouches: number;
  datasetReads: number;
  datasetWrites: number;
  datasetWriteIfs: number;
  stateUpdates: number;
  lockAcquires: number;
  gcOps: number;
  injectedTransientErrors: number;
  injectedAmbiguousWrites: number;
  injectedStateRefusals: number;
  injectedPartialBatches: number;
  maxDynamoDbItemBytes: number;
}

const EVENTS_PER_SEGMENT = 1000;

/**
 * ExecutionStateStore wrapper adding BEAST2 round-trip verification on reads,
 * deterministic fault injection, optimistic `'refused'` simulation, and
 * DynamoDB 400 KiB item-size assertions (including event segment items).
 */
export class FaultInjectingStateStore implements ExecutionStateStore {
  /** Tracks current event-segment byte accumulation per `repo/workspace/executionId`. */
  private readonly eventSegmentTracker = new Map<string, { count: number; bytes: number }>();

  constructor(
    private readonly inner: ExecutionStateStore,
    private readonly nextRand: () => number,
    private readonly getPolicy: () => FaultPolicy,
    private readonly metrics: StorageFaultMetrics,
    private readonly checkDynamoBytes: (item: string, rawBytes: number) => void,
  ) {}

  private maybeTransient(op: string): void {
    const rate = this.getPolicy().transientRefErrorRate ?? 0;
    if (rate > 0 && this.nextRand() < rate) {
      this.metrics.injectedTransientErrors++;
      throw new SimulatedTransientError(op);
    }
  }

  private roundTrip(state: DataflowExecutionState | null): DataflowExecutionState | null {
    if (state === null) return null;
    if (this.getPolicy().roundTripExecutionState === false) return state;
    return decodeDataflowExecutionState(encodeExecutionState(stateWithoutEvents(state)));
  }

  private trackEvents(repo: string, workspace: string, executionId: string, events: readonly ExecutionEvent[]): void {
    if (events.length === 0) return;
    const key = `${repo}/${workspace}/${executionId}`;
    let seg = this.eventSegmentTracker.get(key) ?? { count: 0, bytes: 0 };
    for (const ev of events) {
      if (seg.count >= EVENTS_PER_SEGMENT) {
        seg = { count: 0, bytes: 0 };
      }
      seg.count++;
      seg.bytes += encodeExecutionEvent(ev).byteLength;
      this.checkDynamoBytes(`run-events:${key}`, seg.bytes);
    }
    this.eventSegmentTracker.set(key, seg);
  }

  async create(state: DataflowExecutionState): Promise<void> {
    this.maybeTransient(`runStates.create(${state.workspace}/${state.id})`);
    const encoded = encodeExecutionState(stateWithoutEvents(state));
    this.checkDynamoBytes(`run-state:${state.workspace}/${state.id}`, encoded.byteLength);
    this.trackEvents(state.repo, state.workspace, state.id, state.events);
    await this.inner.create(state);
  }

  async read(repo: string, workspace: string, id: string): Promise<DataflowExecutionState | null> {
    this.maybeTransient(`runStates.read(${workspace}/${id})`);
    return this.roundTrip(await this.inner.read(repo, workspace, id));
  }

  async readLatest(repo: string, workspace: string): Promise<DataflowExecutionState | null> {
    this.maybeTransient(`runStates.readLatest(${workspace})`);
    return this.roundTrip(await this.inner.readLatest(repo, workspace));
  }

  async readLatestSummary(repo: string, workspace: string): Promise<ExecutionStateSummary | null> {
    this.maybeTransient(`runStates.readLatestSummary(${workspace})`);
    return this.inner.readLatestSummary(repo, workspace);
  }

  async update(state: DataflowExecutionState, options?: StateUpdateOptions): Promise<StateWriteOutcome> {
    this.metrics.stateUpdates++;
    const policy = this.getPolicy();
    this.maybeTransient(`runStates.update(${state.workspace}/${state.id})`);
    const encoded = encodeExecutionState(stateWithoutEvents(state));
    this.checkDynamoBytes(`run-state:${state.workspace}/${state.id}`, encoded.byteLength);
    this.trackEvents(state.repo, state.workspace, state.id, state.events);
    if (policy.beforeStateUpdate !== undefined) {
      await policy.beforeStateUpdate(state);
    }
    if ((policy.refuseStateUpdateRate ?? 0) > 0 && this.nextRand() < policy.refuseStateUpdateRate!) {
      this.metrics.injectedStateRefusals++;
      return 'refused';
    }
    const outcome = await this.inner.update(state, options);
    if (outcome === 'applied' && (policy.ambiguousStateWriteRate ?? 0) > 0 && this.nextRand() < policy.ambiguousStateWriteRate!) {
      this.metrics.injectedAmbiguousWrites++;
      throw new AmbiguousWriteError(`runStates.update(${state.workspace}/${state.id})`);
    }
    return outcome;
  }

  async wake(repo: string, workspace: string): Promise<bigint> {
    this.maybeTransient(`runStates.wake(${workspace})`);
    const gen = await this.inner.wake(repo, workspace);
    // Dedicated WAKE item (< 100 bytes on DynamoDB): still assert item limit.
    this.checkDynamoBytes(`wake:${workspace}`, encodeBeast2For(IntegerType)(gen).byteLength);
    return gen;
  }

  async readWake(repo: string, workspace: string): Promise<bigint> {
    this.maybeTransient(`runStates.readWake(${workspace})`);
    return this.inner.readWake(repo, workspace);
  }

  async updateTaskStatus(
    repo: string,
    workspace: string,
    executionId: string,
    task: string,
    status: TaskStatus,
    details?: TaskStatusDetails,
  ): Promise<StateWriteOutcome> {
    this.metrics.stateUpdates++;
    this.maybeTransient(`runStates.updateTaskStatus(${workspace}/${executionId}/${task})`);
    const outcome = await this.inner.updateTaskStatus(repo, workspace, executionId, task, status, details);
    if (outcome === 'applied') {
      const updated = await this.inner.read(repo, workspace, executionId);
      if (updated !== null) {
        this.checkDynamoBytes(`run-state:${workspace}/${executionId}`, encodeExecutionState(stateWithoutEvents(updated)).byteLength);
      }
    }
    return outcome;
  }

  async updateStatus(
    repo: string,
    workspace: string,
    executionId: string,
    status: 'running' | 'completed' | 'failed' | 'cancelled',
    details?: ExecutionStatusDetails,
  ): Promise<StateWriteOutcome> {
    this.metrics.stateUpdates++;
    this.maybeTransient(`runStates.updateStatus(${workspace}/${executionId})`);
    const outcome = await this.inner.updateStatus(repo, workspace, executionId, status, details);
    if (outcome === 'applied') {
      const updated = await this.inner.read(repo, workspace, executionId);
      if (updated !== null) {
        this.checkDynamoBytes(`run-state:${workspace}/${executionId}`, encodeExecutionState(stateWithoutEvents(updated)).byteLength);
      }
    }
    return outcome;
  }

  async recordEvent(repo: string, workspace: string, executionId: string, event: ExecutionEvent): Promise<StateWriteOutcome> {
    this.maybeTransient(`runStates.recordEvent(${workspace}/${executionId})`);
    this.trackEvents(repo, workspace, executionId, [event]);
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

  async delete(repo: string, workspace: string, executionId: string): Promise<void> {
    this.maybeTransient(`runStates.delete(${workspace}/${executionId})`);
    this.eventSegmentTracker.delete(`${repo}/${workspace}/${executionId}`);
    return this.inner.delete(repo, workspace, executionId);
  }

  readStored(repo: string): Promise<StoredRunState[]> {
    return this.inner.readStored(repo);
  }
}

/**
 * StorageBackend decorator providing seeded fault injection, ambiguous-write
 * timeout simulation, partial batch writes, interleaving hooks, hard DynamoDB
 * 400 KiB payload ceiling checks across all metadata/ref/call/state/event/gc
 * stores, and isolated per-instance/per-step views that prevent module-level
 * `hashMemo` cache sharing.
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
  readonly loads: StorageBackend['loads'];
  readonly metrics: StorageFaultMetrics;

  private readonly inner: StorageBackend;
  private nextRand: () => number;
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
    this.logs = inner.logs;
    this.metrics = {
      objectReads: 0,
      objectWrites: 0,
      objectTouches: 0,
      datasetReads: 0,
      datasetWrites: 0,
      datasetWriteIfs: 0,
      stateUpdates: 0,
      lockAcquires: 0,
      gcOps: 0,
      injectedTransientErrors: 0,
      injectedAmbiguousWrites: 0,
      injectedStateRefusals: 0,
      injectedPartialBatches: 0,
      maxDynamoDbItemBytes: 0,
    };

    const drawRand = (): number => this.nextRand();

    const checkDynamoBytes = (item: string, rawBytes: number): void => {
      const totalBytes = rawBytes + DYNAMODB_ITEM_OVERHEAD_BYTES;
      if (totalBytes > this.metrics.maxDynamoDbItemBytes) {
        this.metrics.maxDynamoDbItemBytes = totalBytes;
      }
      if (this.policy.enforceDynamoDbLimit !== false) {
        const limit = this.policy.dynamoDbLimitBytes ?? MAX_DYNAMODB_ITEM_BYTES;
        if (totalBytes > limit) {
          throw new CloudPayloadLimitError('dynamodb', item, totalBytes, limit);
        }
      }
    };

    const maybeTransientObject = (op: string): void => {
      const rate = this.policy.transientObjectErrorRate ?? 0;
      if (rate > 0 && drawRand() < rate) {
        this.metrics.injectedTransientErrors++;
        throw new SimulatedTransientError(op);
      }
    };

    const maybeTransientRef = (op: string): void => {
      const rate = this.policy.transientRefErrorRate ?? 0;
      if (rate > 0 && drawRand() < rate) {
        this.metrics.injectedTransientErrors++;
        throw new SimulatedTransientError(op);
      }
    };

    const maybeTransientLock = (op: string): void => {
      const rate = this.policy.transientLockErrorRate ?? 0;
      if (rate > 0 && drawRand() < rate) {
        this.metrics.injectedTransientErrors++;
        throw new SimulatedTransientError(op);
      }
    };

    const maybeTransientGc = (op: string): void => {
      const rate = this.policy.transientGcErrorRate ?? 0;
      if (rate > 0 && drawRand() < rate) {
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
        if (prop === 'exists') {
          return async (repo: string, hash: string) => {
            maybeTransientObject(`objects.exists(${hash.slice(0, 8)})`);
            return target.exists(repo, hash);
          };
        }
        if (prop === 'stat') {
          return async (repo: string, hash: string) => {
            maybeTransientObject(`objects.stat(${hash.slice(0, 8)})`);
            return target.stat(repo, hash);
          };
        }
        if (prop === 'list') {
          return async (repo: string) => {
            maybeTransientObject('objects.list');
            return target.list(repo);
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
        if (prop === 'writeStream') {
          return async (repo: string, stream: AsyncIterable<Uint8Array>) => {
            this.metrics.objectWrites++;
            maybeTransientObject('objects.writeStream');
            if (this.policy.beforeObjectWrite !== undefined) await this.policy.beforeObjectWrite(repo, 1);
            return target.writeStream(repo, stream);
          };
        }
        if (prop === 'writeMany') {
          return async (repo: string, objects: readonly Uint8Array[]) => {
            this.metrics.objectWrites += objects.length;
            maybeTransientObject(`objects.writeMany(${objects.length})`);
            if (this.policy.beforeObjectWrite !== undefined) await this.policy.beforeObjectWrite(repo, objects.length);
            const partialRate = this.policy.partialWriteManyRate ?? 0;
            if (objects.length >= 2 && partialRate > 0 && drawRand() < partialRate) {
              const split = Math.max(1, Math.floor(objects.length / 2));
              await target.writeMany(repo, objects.slice(0, split));
              this.metrics.injectedPartialBatches++;
              this.metrics.injectedTransientErrors++;
              throw new SimulatedTransientError(`objects.writeMany(partial ${split}/${objects.length})`);
            }
            return target.writeMany(repo, objects);
          };
        }
        if (prop === 'touch') {
          return async (repo: string, hashes: readonly string[]) => {
            this.metrics.objectTouches += hashes.length;
            maybeTransientObject(`objects.touch(${hashes.length})`);
            if (this.policy.beforeObjectTouch !== undefined) await this.policy.beforeObjectTouch(repo, hashes);
            return target.touch(repo, hashes);
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    this.datasets = new Proxy(inner.datasets, {
      get: (target, prop, receiver) => {
        if (prop === 'read' || prop === 'readVersioned' || prop === 'readAll' || prop === 'readMany' || prop === 'list') {
          const fn = Reflect.get(target, prop, receiver) as (...args: unknown[]) => unknown;
          return (...args: unknown[]) => {
            this.metrics.datasetReads++;
            try {
              maybeTransientRef(`datasets.${String(prop)}`);
            } catch (err) {
              return Promise.reject(err instanceof Error ? err : new Error(String(err)));
            }
            return fn.apply(target, args);
          };
        }
        if (prop === 'write') {
          return async (repo: string, ws: string, path: string, ref: DatasetRef) => {
            this.metrics.datasetWrites++;
            checkDynamoBytes(`dataset-ref:${ws}/${path}`, encodeDatasetRef(ref).byteLength);
            maybeTransientRef(`datasets.write(${ws}/${path})`);
            await target.write(repo, ws, path, ref);
            const ambigRate = this.policy.ambiguousDatasetWriteRate ?? 0;
            if (ambigRate > 0 && drawRand() < ambigRate) {
              this.metrics.injectedAmbiguousWrites++;
              throw new AmbiguousWriteError(`datasets.write(${ws}/${path})`);
            }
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
            if (ambigRate > 0 && drawRand() < ambigRate) {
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
          return async (repo: string, name: string, state: Uint8Array, held: Uint8Array | null) => {
            maybeTransientRef(`refs.workspaceWrite(${name})`);
            checkDynamoBytes(`workspace:${name}`, state.byteLength);
            return target.workspaceWrite(repo, name, state, held);
          };
        }
        if (prop === 'packageWrite') {
          return async (repo: string, name: string, version: string, hash: string) => {
            maybeTransientRef(`refs.packageWrite(${name}@${version})`);
            checkDynamoBytes(`package:${name}@${version}`, UTF8_ENCODER.encode(hash).byteLength);
            return target.packageWrite(repo, name, version, hash);
          };
        }
        if (prop === 'repositoryWrite') {
          return async (repo: string, record: RepositoryRecord) => {
            maybeTransientRef('refs.repositoryWrite');
            checkDynamoBytes(`repository:${repo}`, encodeRepositoryRecord(record).byteLength);
            return target.repositoryWrite(repo, record);
          };
        }
        if (prop === 'executionWrite') {
          return async (repo: string, taskHash: string, inHash: string, executionId: string, status: ExecutionStatus) => {
            maybeTransientRef(`refs.executionWrite(${executionId})`);
            checkDynamoBytes(`execution:${taskHash.slice(0, 8)}/${executionId}`, encodeExecutionStatus(status).byteLength);
            return target.executionWrite(repo, taskHash, inHash, executionId, status);
          };
        }
        if (prop === 'executionOwnerWrite') {
          return async (repo: string, taskHash: string, inHash: string, executionId: string, owner: ExecutionOwner) => {
            maybeTransientRef(`refs.executionOwnerWrite(${executionId})`);
            checkDynamoBytes(`execution-owner:${executionId}`, encodeExecutionOwner(owner).byteLength);
            return target.executionOwnerWrite(repo, taskHash, inHash, executionId, owner);
          };
        }
        if (prop === 'executionPlanWrite') {
          return async (repo: string, taskHash: string, inHash: string, planHash: string) => {
            maybeTransientRef('refs.executionPlanWrite');
            checkDynamoBytes(`execution-plan:${taskHash.slice(0, 8)}`, UTF8_ENCODER.encode(planHash).byteLength);
            return target.executionPlanWrite(repo, taskHash, inHash, planHash);
          };
        }
        if (prop === 'dataflowRunWrite') {
          return async (repo: string, workspace: string, run: DataflowRun) => {
            maybeTransientRef(`refs.dataflowRunWrite(${run.runId})`);
            checkDynamoBytes(`dataflow-run:${workspace}/${run.runId}`, encodeDataflowRun(run).byteLength);
            return target.dataflowRunWrite(repo, workspace, run);
          };
        }
        if (prop === 'adoptionWrite') {
          return async (repo: string, sourceHash: string, manifestHash: string) => {
            maybeTransientRef('refs.adoptionWrite');
            checkDynamoBytes(`adoption:${sourceHash.slice(0, 8)}`, UTF8_ENCODER.encode(manifestHash).byteLength);
            return target.adoptionWrite(repo, sourceHash, manifestHash);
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
            maybeTransientRef(`calls.create(${job.call.id})`);
            checkDynamoBytes(`function-call:${job.call.id}`, encodeFunctionCallJob(job).byteLength);
            return target.create(repo, job);
          };
        }
        if (prop === 'end') {
          return async (repo: string, workspace: string, id: string, end: FunctionCallEnd) => {
            maybeTransientRef(`calls.end(${id})`);
            const updated = await target.end(repo, workspace, id, end);
            if (updated !== null) {
              checkDynamoBytes(`function-call:${id}`, encodeFunctionCallJob(updated).byteLength);
            }
            return updated;
          };
        }
        if (prop === 'pinInputs') {
          return async (repo: string, workspace: string, id: string, inputs: FunctionCallJob['call']['inputs']) => {
            maybeTransientRef(`calls.pinInputs(${id})`);
            const updated = await target.pinInputs(repo, workspace, id, inputs);
            if (updated !== null) {
              checkDynamoBytes(`function-call:${id}`, encodeFunctionCallJob(updated).byteLength);
            }
            return updated;
          };
        }
        if (prop === 'requestCancel') {
          return async (repo: string, workspace: string, id: string, cancel: Parameters<FunctionCallStore['requestCancel']>[3]) => {
            maybeTransientRef(`calls.requestCancel(${id})`);
            const updated = await target.requestCancel(repo, workspace, id, cancel);
            if (updated !== null) {
              checkDynamoBytes(`function-call:${id}`, encodeFunctionCallJob(updated).byteLength);
            }
            return updated;
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    this.loads = new Proxy(inner.loads, {
      get: (target, prop, receiver) => {
        if (prop === 'enqueue') {
          return async (repo: string, job: RecordLoadSent) => {
            checkDynamoBytes(`record-load:${job.id}`, encodeRecordLoadJob({ ...job, place: 0n }).byteLength);
            return target.enqueue(repo, job);
          };
        }
        if (prop === 'claimNext') {
          return async (...args: Parameters<RecordLoadStore['claimNext']>) => {
            const claim = await target.claimNext(...args);
            if (claim !== null) checkDynamoBytes(`record-load:${claim.job.id}`, encodeRecordLoadJob(claim.job).byteLength);
            return claim;
          };
        }
        if (prop === 'heartbeat' || prop === 'recordExecution' || prop === 'finish' || prop === 'requestCancel') {
          const fn = Reflect.get(target, prop, receiver) as (...args: unknown[]) => Promise<RecordLoadJob | null>;
          return async (...args: unknown[]) => {
            const updated = await fn.apply(target, args);
            if (updated !== null) {
              checkDynamoBytes(`record-load:${updated.id}`, encodeRecordLoadJob(updated).byteLength);
            }
            return updated;
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    this.locks = new Proxy(inner.locks, {
      get: (target, prop, receiver) => {
        if (prop === 'acquire') {
          return async (
            repo: string,
            resource: string,
            operation: LockOperation,
            options?: LockAcquireOptions,
          ) => {
            this.metrics.lockAcquires++;
            maybeTransientLock(`locks.acquire(${resource})`);
            if (this.policy.beforeLockAcquire !== undefined) {
              await this.policy.beforeLockAcquire(repo, resource, operation);
            }
            return target.acquire(repo, resource, operation, options);
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    this.repos = new Proxy(inner.repos, {
      get: (target, prop, receiver) => {
        if (prop === 'gcRunWrite') {
          return async (repo: string, run: string, part: string, data: Uint8Array) => {
            this.metrics.gcOps++;
            maybeTransientGc(`repos.gcRunWrite(${part})`);
            checkDynamoBytes(`gc-run:${run}/${part}`, data.byteLength);
            return target.gcRunWrite(repo, run, part, data);
          };
        }
        if (
          prop === 'gcScanObjects'
          || prop === 'gcDeleteObjects'
          || prop === 'gcNoteUnreachable'
          || prop === 'gcClearUnreachable'
          || prop === 'gcDeleteUnreachable'
        ) {
          const fn = Reflect.get(target, prop, receiver) as (...args: unknown[]) => unknown;
          return (...args: unknown[]) => {
            this.metrics.gcOps++;
            try {
              maybeTransientGc(`repos.${String(prop)}`);
            } catch (err) {
              return Promise.reject(err instanceof Error ? err : new Error(String(err)));
            }
            return fn.apply(target, args);
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
  }

  /** Returns the underlying unwrapped `StorageBackend` (for fault-free invariant audits). */
  unwrap(): StorageBackend {
    return this.inner instanceof FaultInjectingStorage ? this.inner.unwrap() : this.inner;
  }

  /**
   * Creates a fresh `StorageBackend` view sharing the same underlying stores,
   * fault policy, and metrics, but with a **distinct `repos` proxy identity**.
   *
   * @remarks
   * Because `e3-core`'s module-level `hashMemo` caches key on `storage.repos`
   * (`storageIdOf(storage)`), giving each API instance or stateless Step
   * Functions invocation its own isolated view guarantees zero cross-instance
   * or cross-step RAM cache leakage!
   */
  createIsolatedView(): StorageBackend {
    const freshRepos = new Proxy(this.repos, {
      get: (target, prop, receiver) => {
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    return {
      upgrades: this.upgrades,
      objects: this.objects,
      refs: this.refs,
      locks: this.locks,
      logs: this.logs,
      repos: freshRepos,
      datasets: this.datasets,
      calls: this.calls,
      loads: this.loads,
      runStates: (repo: string) => this.runStates(repo),
      validateRepository: (repo: string) => this.validateRepository(repo),
    };
  }

  /**
   * Replaces the active fault policy dynamically. When `next.seed` is supplied,
   * deterministically reseeds the fault PRNG stream to `next.seed`.
   */
  setPolicy(next: FaultPolicy): void {
    this.policy = next;
    if (next.seed !== undefined) {
      this.nextRand = randomStream(next.seed);
    }
  }

  runStates(repo: string): ExecutionStateStore {
    let wrapped = this.stateStores.get(repo);
    if (wrapped === undefined) {
      wrapped = new FaultInjectingStateStore(
        this.inner.runStates(repo),
        () => this.nextRand(),
        () => this.policy,
        this.metrics,
        (item, rawBytes) => {
          const totalBytes = rawBytes + DYNAMODB_ITEM_OVERHEAD_BYTES;
          if (totalBytes > this.metrics.maxDynamoDbItemBytes) this.metrics.maxDynamoDbItemBytes = totalBytes;
          if (this.policy.enforceDynamoDbLimit !== false) {
            const limit = this.policy.dynamoDbLimitBytes ?? MAX_DYNAMODB_ITEM_BYTES;
            if (totalBytes > limit) throw new CloudPayloadLimitError('dynamodb', item, totalBytes, limit);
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

/** What the runner below calls itself: the runtime it runs on by default, and what took a delivery in. */
const SIM_RUNTIME = 'sim-in-process';

/** Options for {@link InProcessUnitRunner}. */
export interface InProcessUnitRunnerOptions {
  /** Repository identifier. */
  readonly repo: string;
  /** Optional platform function packages served to units by package name. */
  readonly platforms?: Readonly<Record<string, readonly PlatformFunction[]>>;
  /** Session / boot identifier stamped on execution owner records. */
  readonly sessionId?: string;
  /**
   * Shared set of currently alive cluster session IDs. When provided,
   * `executionAlive` recognizes live executions owned by sibling API instances
   * instead of falsely interrupting them as `owner_gone`.
   */
  readonly aliveSessions?: Set<string>;
  /** Clock returning current epoch milliseconds (defaults to `Date.now`). */
  readonly now?: () => number;
  /** Execution ID generator (defaults to `uuidv7`). */
  readonly nextId?: () => string;
  /** Maximum concurrent units inside `executeSplitTask` (default `4`). */
  readonly width?: number;
  /** Optional hook invoked before each unit executes (e.g. for deterministic scheduling / fault injection). */
  readonly beforeUnit?: (taskHash: string, inputHashes: readonly string[]) => Promise<void> | void;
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
 */
export class InProcessUnitRunner implements TaskRunner {
  readonly wholeIntakeLimit: number = 256 * 1024 * 1024;
  /** Nothing stops a unit here that outgrows its share. */
  readonly firstWave = 'measure';
  /** What names no runner runs here, with every platform package the runner was given. */
  readonly defaultRunner: DefaultRunner;
  private readonly repo: string;
  private readonly platforms: Readonly<Record<string, readonly PlatformFunction[]>>;
  private readonly owner: ExecutionOwner;
  private readonly aliveSessions: Set<string>;
  private readonly now: () => number;
  private readonly nextId: () => string;
  private readonly width: number;
  private readonly beforeUnit?: (taskHash: string, inputHashes: readonly string[]) => Promise<void> | void;
  private readonly liveness: ExecutionLiveness;
  /** Number of non-cached units executed so far. */
  executedUnits = 0;

  constructor(options: InProcessUnitRunnerOptions) {
    this.repo = options.repo;
    this.platforms = options.platforms ?? {};
    this.defaultRunner = { runtime: SIM_RUNTIME, platforms: Object.keys(this.platforms) };
    this.now = options.now ?? Date.now;
    this.nextId = options.nextId ?? uuidv7;
    const sessionId = options.sessionId ?? `sim-${this.nextId()}`;
    this.owner = { pid: 0n, pidStartTime: 0n, bootId: sessionId };
    this.aliveSessions = options.aliveSessions ?? new Set<string>();
    this.aliveSessions.add(sessionId);
    this.width = options.width ?? 4;
    this.beforeUnit = options.beforeUnit;
    this.liveness = (storage, taskHash, inHash, running) => this.executionAlive(storage, taskHash, inHash, running);
  }

  /** Returns this runner's session owner identity. */
  getOwner(): ExecutionOwner {
    return this.owner;
  }

  /** Marks this runner session dead so cluster cache probes treat its running records as interrupted (`owner_gone`). */
  kill(): void {
    this.aliveSessions.delete(this.owner.bootId);
  }

  execute(storage: StorageBackend, taskHash: string, inputHashes: string[], options: TaskExecuteOptions = {}): Promise<TaskResult> {
    return this.run(storage, taskHash, inputHashes, options, null);
  }

  /** Runs a record's program, and applies the delta it emits with a second
   *  unit over the files it left, in memory ({@link applyInMemory}). */
  executeMutation(storage: StorageBackend, spec: MutationSpec, options: TaskExecuteOptions = {}): Promise<MutationResult> {
    return launchMutation(spec, (launch) => this.run(storage, spec.taskHash, spec.inputHashes, options, launch));
  }

  /** Runs a whole task as one execution; `mutation`, what the delta it emits
   *  is applied to in the same launch, `null` for a task that is no
   *  mutation's. */
  private async run(
    storage: StorageBackend,
    taskHash: string,
    inputHashes: string[],
    options: TaskExecuteOptions,
    mutation: MutationLaunch | null,
  ): Promise<TaskResult> {
    const inHash = inputsHash(inputHashes);
    const startTime = this.now();
    if (options.force !== true) {
      const cached = await probeExecutionCache(storage, this.repo, taskHash, inHash, this.liveness);
      if (cached !== null) return toTaskResult(cached);
    }
    const ids: ExecutionIds = { inHash, executionId: this.nextId(), startTime };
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
          this.runUnit(storage, taskHash, task, unitInputs, unitIds, options, merge, !own, null),
        { width: this.width, owner: this.owner, executionAlive: this.liveness },
      ));
    }
    return toTaskResult(await this.runUnit(storage, taskHash, task, inputHashes, ids, options, null, false, mutation));
  }

  async executeUnit(storage: StorageBackend, taskHash: string, unit: SplitUnit, options: TaskExecuteOptions = {}): Promise<TaskResult> {
    const inHash = inputsHash(unit.inputs);
    if (options.force !== true) {
      const cached = await probeExecutionCache(storage, this.repo, taskHash, inHash, this.liveness);
      if (cached !== null) return toTaskResult(cached);
    }
    const ids: ExecutionIds = { inHash, executionId: this.nextId(), startTime: this.now() };
    const task = await readTaskObject(storage, this.repo, taskHash, unit.inputs, ids, !unit.own);
    if (!('body' in task)) return toTaskResult(task);
    return toTaskResult(await this.runUnit(storage, taskHash, task, unit.inputs, ids, options, unit.merge, !unit.own, null));
  }

  async executionAlive(storage: StorageBackend, taskHash: string, inHash: string, running: RunningExecution): Promise<boolean> {
    const owner = await storage.refs.executionOwnerRead(this.repo, taskHash, inHash, running.executionId);
    if (owner === null || !sameInteger(owner.pid, 0n)) return false;
    return this.aliveSessions.has(owner.bootId);
  }

  /** The dataflow's loop plans every split task. */
  takesWhole(): boolean {
    return false;
  }

  async runDetached(spec: DetachedSpec, options: DetachedRunOptions = {}): Promise<DetachedResult> {
    if (spec.runner.type === 'custom') {
      return { kind: 'failed', exitCode: -1, stdout: '', stderr: 'InProcessUnitRunner does not run custom commands', stdoutTruncated: false, stderrTruncated: false };
    }
    if (options.signal?.aborted) {
      return { kind: 'failed', exitCode: -1, stdout: '', stderr: 'cancelled: aborted', stdoutTruncated: false, stderrTruncated: false };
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
    const unit = callUnitOf(unitLoadsOf(spec.runner, this.defaultRunner), 'program.beast2', inputs, 'output.beast2', 1, false);
    const io = new InMemoryUnitIO([...files.entries()]);

    const runPromise = executeUnit(unit, io, { platforms: (name) => this.resolvePlatforms(name) });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      const raced = await Promise.race([
        runPromise.then((res) => ({ tag: 'done' as const, res })),
        ...(spec.limits.timeoutMs > 0
          ? [new Promise<{ tag: 'timed_out' }>((resolve) => {
            timer = setTimeout(() => resolve({ tag: 'timed_out' }), spec.limits.timeoutMs);
          })]
          : []),
        ...(options.signal !== undefined
          ? [new Promise<{ tag: 'cancelled' }>((resolve) => {
            if (options.signal!.aborted) {
              resolve({ tag: 'cancelled' });
            } else {
              onAbort = () => resolve({ tag: 'cancelled' });
              options.signal!.addEventListener('abort', onAbort, { once: true });
            }
          })]
          : []),
      ]);
      if (raced.tag === 'timed_out') {
        return { kind: 'timed_out', ms: spec.limits.timeoutMs, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false };
      }
      if (raced.tag === 'cancelled') {
        return { kind: 'failed', exitCode: -1, stdout: '', stderr: 'cancelled: aborted', stdoutTruncated: false, stderrTruncated: false };
      }
      const result = raced.res;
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
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (onAbort !== undefined && options.signal !== undefined) {
        options.signal.removeEventListener('abort', onAbort);
      }
    }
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
      throw new DeliveryRefusedError(SIM_RUNTIME, piece === null ? msg : piece.inDelivery(msg), msg);
    }
    return { hash: await storeUnitWritten(storage, this.repo, io.files, INTAKE_OUTPUT_FILE), runner: SIM_RUNTIME };
  }

  private resolvePlatforms(name: string): readonly PlatformFunction[] {
    if (!Object.hasOwn(this.platforms, name)) {
      throw new Error(`InProcessUnitRunner: platform package '${name}' is not registered`);
    }
    return this.platforms[name]!;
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
    mutation: MutationLaunch | null,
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
    const stage: UnitStage = async (name, hash) => {
      const bytes = await storage.objects.read(this.repo, hash);
      files.set(name, bytes);
    };

    const loads = unitLoadsOf(task.runner, this.defaultRunner);
    /** What makes the output of the first input, where the task's is that input changed. */
    const change = merge === null ? await outputPatchOf(storage, this.repo, task, inputHashes) : null;
    let unit: Unit;
    if (merge === null) {
      const inputs = await this.stageDatasets(storage, inputHashes, files, new Set(change?.jobs.map(({ job }) => job.base)));
      // The input a patch changes is staged without its segments, and opens only where they may be asked for
      unit = await runUnitOf(task, loads, inputs, 1, change !== null, stage);
    } else {
      const parts = await this.stageDatasets(storage, [...(merge.range === null ? [] : [merge.range]), ...merge.parts], files);
      unit = merge.range === null
        ? await mergeUnitOf(task, loads, parts, null, 1, false, stage)
        : await mergeUnitOf(task, loads, parts.slice(1), parts[0]!, 1, false, stage);
    }

    if (options.signal?.aborted) {
      return attempt.recordStopped('cancelled', 'cancelled: aborted after staging');
    }

    const startedAt = new Date(this.now());
    await attempt.recordOwner(this.owner, startedAt);

    /** A unit failed: its message is the end of the execution's stderr, as a runner's is, and its
     *  exit code the one a runner's process ends with. */
    const recordFailed = async (msg: string, exitCode = 1): Promise<ExecutionResult> => {
      const stderrLine = `Error: ${msg}\n`;
      options.onStderr?.(stderrLine);
      const stderrLog = attempt.log('stderr');
      void stderrLog.push(stderrLine);
      await stderrLog.idle();
      return attempt.recordFailed(exitCode, `Exit code: ${exitCode}\nstderr:\nError: ${msg}`);
    };

    // Every failure from `recordRunning` on MUST settle the execution record (never leaving a zombie 'running' entry!):
    // its own write may land and report that it failed
    try {
      await attempt.recordRunning(this.owner, startedAt);
      this.executedUnits++;
      const io = new InMemoryUnitIO([...files.entries()]);
      const unitResult = await executeUnit(unit, io, { platforms: (name) => this.resolvePlatforms(name) });
      if (options.signal?.aborted) {
        return await attempt.recordStopped('cancelled', 'cancelled: aborted during unit execution');
      }

      if (unitResult.outcome.type === 'failed') return await recordFailed(unitResult.outcome.value.message);

      /** Applies what the program emitted, in a unit of its own. */
      const patch = <T>(plan: () => Promise<PatchPlan<T>>): Promise<MemoryPatched<T, 'aborted'>> => applyInMemory<T, 'aborted'>(storage, this.repo, { unit, files: io.files }, plan, {
        run: async (patchUnit, patchFiles) => {
          const patchIo = new InMemoryUnitIO(patchFiles);
          const { outcome } = await executeUnit(patchUnit, patchIo, { platforms: (name) => this.resolvePlatforms(name) });
          return options.signal?.aborted ? { ended: 'aborted' } : { outcome, files: patchIo.files };
        },
        note: (line) => attempt.note(line),
      });
      /** The execution's end, where its patch came to nothing it can store. */
      const unpatched = (patched: Exclude<MemoryPatched<never, 'aborted'>, { store: unknown }>): Promise<ExecutionResult> => {
        if ('ended' in patched) return attempt.recordStopped('cancelled', 'cancelled: aborted during the patch unit');
        return 'failed' in patched ? recordFailed(patched.failed, patched.exitCode) : attempt.recordError(patched.unrun);
      };

      let storeOutput = (): Promise<string> => storeUnitWritten(storage, this.repo, io.files, unitOutputOf(unit));
      let launched: { readonly store: () => Promise<MutationApply> } | null = null;
      if (change !== null) {
        const patched = await patch(() => Promise.resolve(change));
        if (!('store' in patched)) return await unpatched(patched);
        storeOutput = patched.store;
      } else if (mutation !== null) {
        const patched = await patch(() => planLaunch(storage, this.repo, mutation.targets, UNIT_EMITTED_FILE));
        if (!('store' in patched)) return await unpatched(patched);
        launched = patched;
      }

      const { outputHash, applied } = await storedBeside(storeOutput(), launched);
      const succeeded = await attempt.recordSuccess(outputHash);
      if (applied !== undefined) mutation!.answered(ids.executionId, applied);
      return succeeded;
    } catch (err) {
      if (options.signal?.aborted) {
        return attempt.recordStopped('cancelled', 'cancelled: aborted on error');
      }
      return attempt.recordError(err instanceof Error ? err.message : String(err));
    }
  }

  /** Stages datasets as a unit's inputs, each whole but those a patch changes, whose segments the
   *  patch's own unit is given. */
  private async stageDatasets(
    storage: StorageBackend, hashes: readonly string[], files: Map<string, Uint8Array>, patched: ReadonlySet<string> = new Set(),
  ): Promise<string[]> {
    const names: string[] = [];
    for (const [i, hash] of hashes.entries()) {
      const at = unitInputFile(i);
      if (patched.has(at)) files.set(at, await storage.objects.read(this.repo, hash));
      else await this.stageDataset(storage, hash, at, files);
      names.push(at);
    }
    return names;
  }

  private async stageDataset(storage: StorageBackend, dataset: string, at: string, files: Map<string, Uint8Array>): Promise<void> {
    const { hash, manifest } = await openDatasetObject(storage, this.repo, dataset);
    // Read the dataset/manifest object once and stage any referenced segment blobs.
    const bytes = await storage.objects.read(this.repo, hash);
    files.set(at, bytes);
    if (manifest === null) return;
    const segments = [...new Set(manifest.entries.map((entry) => entry.hash))];
    await eachAtMost(segments, OBJECT_CONCURRENCY, async (seg) => {
      files.set(`${at}.segments/${seg}.beast2`, await storage.objects.read(this.repo, seg));
    });
  }
}

// =============================================================================
// Exhaustive Referential Integrity Verifier
// =============================================================================

/**
 * Walks every GC root, `'node'`/`'value'`/`'leaf'` object edge, non-deployed
 * package, workspace ref, record state object (including index defs + multi-level
 * manifests), run state, and dataflow run in `repo`, asserting zero missing or
 * corrupt object references.
 *
 * @remarks
 * Automatically unwraps {@link FaultInjectingStorage} so active fault injection
 * policies never produce false positives during invariant checks.
 *
 * @param storage - Storage backend to inspect
 * @param repo - Repository identifier
 * @throws {ReferentialIntegrityError} When any reachable object, node, manifest, or segment is missing/corrupt
 */
export async function assertReferentialIntegrity(storage: StorageBackend, repo: string): Promise<void> {
  const raw = storage instanceof FaultInjectingStorage ? storage.unwrap() : storage;
  const findings: string[] = [];
  const recordedMissing = new Set<string>();

  const checkHashExists = async (hash: string, context: string): Promise<boolean> => {
    if (!isObjectHash(hash)) {
      findings.push(`${context}: invalid object hash '${hash}'`);
      return false;
    }
    if (!(await raw.objects.exists(repo, hash))) {
      findings.push(`${context}: missing object ${hash}`);
      return false;
    }
    return true;
  };

  /** Checks a load's programs, and the functions that run before each. */
  const checkLoadPrograms = async (load: RecordSourceLoad, context: string): Promise<void> => {
    await checkHashExists(load.bodyIr, `${context} bodyIr`);
    await checkHashExists(load.primaryIr, `${context} primaryIr`);
    // A `source.loadDiff` names none
    if (load.deltaIr !== '') await checkHashExists(load.deltaIr, `${context} deltaIr`);
    for (const hash of beforeObjects(load.primaryBefore)) await checkHashExists(hash, `${context} primaryBefore`);
    for (const hash of beforeObjects(load.deltaBefore)) await checkHashExists(hash, `${context} deltaBefore`);
  };

  // 1. Walk full GC reachability graph, recording EVERY missing 'node', 'value', or 'leaf' edge!
  const roots = await collectAllRoots(raw.repos, repo);
  for (const root of roots) {
    await checkHashExists(root, 'GC root');
  }
  try {
    const { readObject, readHead } = gcObjectReaders(raw, repo);
    const wrappedReadHead = async (hash: string, length: number): Promise<Uint8Array | null> => {
      if (!isObjectHash(hash)) {
        if (!recordedMissing.has(hash)) {
          recordedMissing.add(hash);
          findings.push(`GC graph walk referenced invalid object hash '${hash}'`);
        }
        return null;
      }
      const head = await readHead(hash, length);
      if (head === null && !recordedMissing.has(hash)) {
        recordedMissing.add(hash);
        findings.push(`GC graph walk encountered missing referenced object ${hash}`);
      }
      return head;
    };
    const wrappedReadObject = async (hash: string): Promise<Uint8Array | null> => {
      if (!isObjectHash(hash)) {
        if (!recordedMissing.has(hash)) {
          recordedMissing.add(hash);
          findings.push(`GC graph walk referenced invalid object hash '${hash}'`);
        }
        return null;
      }
      const bytes = await readObject(hash);
      if (bytes === null && !recordedMissing.has(hash)) {
        recordedMissing.add(hash);
        findings.push(`GC graph walk encountered missing referenced object ${hash}`);
      }
      return bytes;
    };
    const reachable = await markReachable(wrappedReadObject, roots, { readHead: wrappedReadHead });
    for (const hash of reachable) {
      if (!recordedMissing.has(hash)) {
        await checkHashExists(hash, 'reachable object');
      }
    }
  } catch (err) {
    findings.push(`markReachable failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Recursive multi-level CollectionManifest verifier (decodes each manifest once)
  const verifiedManifests = new Set<string>();
  const verifyManifestTree = async (mHash: string, context: string): Promise<void> => {
    if (verifiedManifests.has(mHash)) return;
    verifiedManifests.add(mHash);
    if (!(await checkHashExists(mHash, context))) return;
    const bytes = await raw.objects.read(repo, mHash);
    if (readBeast2Manifest(bytes) === null) return;
    try {
      const decoded = decodeCollectionManifest(bytes);
      await checkHashExists(decoded.header, `${context} manifest ${mHash} header`);
      for (const entry of decoded.entries) {
        if (decoded.level > 0n) {
          await verifyManifestTree(entry.hash, `${context} child-manifest(L${decoded.level - 1n})`);
        } else {
          await checkHashExists(entry.hash, `${context} manifest ${mHash} segment`);
        }
      }
    } catch (err) {
      findings.push(`${context}: corrupt CollectionManifest ${mHash}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // 2. Verify all stored packages (including undeployed packages)
  for (const pkgRef of await raw.refs.packageList(repo)) {
    const pkgHash = await raw.refs.packageResolve(repo, pkgRef.name, pkgRef.version);
    if (pkgHash === null) continue;
    if (!(await checkHashExists(pkgHash, `package '${pkgRef.name}@${pkgRef.version}'`))) continue;
    try {
      const pkg = decodePackageObject(await raw.objects.read(repo, pkgHash));
      for (const [taskName, taskHash] of pkg.tasks) {
        await checkHashExists(taskHash, `package '${pkgRef.name}@${pkgRef.version}' task '${taskName}'`);
      }
      for (const [fnName, fnHash] of pkg.functions) {
        await checkHashExists(fnHash, `package '${pkgRef.name}@${pkgRef.version}' function '${fnName}'`);
      }
      for (const [recName, recHash] of pkg.records) {
        if (!(await checkHashExists(recHash, `package '${pkgRef.name}@${pkgRef.version}' record '${recName}'`))) continue;
        const recObj = decodeRecordObject(await raw.objects.read(repo, recHash));
        for (const [idxName, idxHash] of recObj.indexes) {
          await checkHashExists(idxHash, `record '${recName}' index '${idxName}'`);
        }
        for (const [mutName, mutHash] of recObj.mutations) {
          await checkHashExists(mutHash, `record '${recName}' mutation '${mutName}'`);
        }
        for (const [srcName, srcSpec] of recObj.sources) {
          if (srcSpec.kind.type === 'load') await checkLoadPrograms(srcSpec.kind.value, `record '${recName}' source '${srcName}'`);
        }
        for (const mig of recObj.migrations) {
          await checkHashExists(mig.migration, `record '${recName}' migration '${mig.name}'`);
        }
      }
    } catch (err) {
      findings.push(`package '${pkgRef.name}@${pkgRef.version}' decode failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3. Verify every workspace's dataset refs, record states (including index defs!), runs & deployed package
  const workspaces = await raw.refs.workspaceList(repo);
  for (const ws of workspaces) {
    const refs = await raw.datasets.readAll(repo, ws);
    for (const [path, ref] of refs) {
      if (ref.type !== 'value') continue;
      if (!(await checkHashExists(ref.value.hash, `workspace '${ws}' dataset '${path}'`))) continue;
      const recState = await readRecordStateObject(raw, repo, ref.value.hash);
      if (recState !== null) {
        await verifyManifestTree(recState.primary, `workspace '${ws}' record '${path}' primary`);
        if (recState.kind === COMPOSITE_RECORD_STATE_KIND) {
          for (const [srcName, srcHash] of recState.sources) {
            await verifyManifestTree(srcHash, `workspace '${ws}' record '${path}' source '${srcName}'`);
          }
          for (const [idxName, entry] of recState.indexes) {
            await checkHashExists(entry.index, `workspace '${ws}' record '${path}' index def '${idxName}'`);
            for (const [srcName, srcIdxHash] of entry.sources) {
              await verifyManifestTree(srcIdxHash, `workspace '${ws}' record '${path}' index '${idxName}' source '${srcName}'`);
            }
            if (entry.merged.type === 'some') {
              await verifyManifestTree(entry.merged.value, `workspace '${ws}' record '${path}' index '${idxName}' merged`);
            }
          }
        } else {
          for (const [idxName, entry] of recState.indexes) {
            await checkHashExists(entry.index, `workspace '${ws}' record '${path}' index def '${idxName}'`);
            await verifyManifestTree(entry.manifest, `workspace '${ws}' record '${path}' index '${idxName}'`);
          }
        }
      } else {
        await verifyManifestTree(ref.value.hash, `workspace '${ws}' dataset '${path}'`);
      }
    }

    // Verify deployed package & currentRunId (only skip when genuinely undeployed!)
    const wsBytes = await raw.refs.workspaceRead(repo, ws);
    if (wsBytes !== null) {
      try {
        const wsRec = decodeWorkspaceRecord(wsBytes);
        if (wsRec.type === 'some' && wsRec.value.currentRunId.type === 'some') {
          const runId = wsRec.value.currentRunId.value;
          const run = await raw.refs.dataflowRunGet(repo, ws, runId);
          if (run === null) {
            findings.push(`workspace '${ws}' currentRunId '${runId}' missing DataflowRun record`);
          }
        }
      } catch (err) {
        findings.push(`workspace '${ws}' record decode failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    try {
      const { hash: pkgHash } = await workspaceGetPackage(raw, repo, ws);
      if (await checkHashExists(pkgHash, `workspace '${ws}' deployed package`)) {
        const pkg = decodePackageObject(await raw.objects.read(repo, pkgHash));
        for (const [recName, recHash] of pkg.records) {
          if (!(await checkHashExists(recHash, `workspace '${ws}' record '${recName}'`))) continue;
          const recObj = decodeRecordObject(await raw.objects.read(repo, recHash));
          for (const [idxName, idxHash] of recObj.indexes) {
            await checkHashExists(idxHash, `workspace '${ws}' record '${recName}' index '${idxName}'`);
          }
          for (const [srcName, srcSpec] of recObj.sources) {
            if (srcSpec.kind.type === 'load') await checkLoadPrograms(srcSpec.kind.value, `workspace '${ws}' record '${recName}' source '${srcName}'`);
          }
        }
      }
    } catch (err) {
      if (!(err instanceof WorkspaceNotDeployedError)) {
        findings.push(`workspace '${ws}' deployed package verification failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Verify stored DataflowRuns for this workspace
    const runIds = await raw.refs.dataflowRunList(repo, ws);
    for (const runId of runIds) {
      const run = await raw.refs.dataflowRunGet(repo, ws, runId);
      if (run === null) {
        findings.push(`workspace '${ws}' listed DataflowRun '${runId}' could not be read`);
        continue;
      }
      for (const [taskName, rec] of run.taskExecutions) {
        await checkHashExists(rec.taskHash, `DataflowRun '${ws}/${runId}' task '${taskName}' taskHash`);
      }
    }
  }

  // 4. Verify all persisted ExecutionStateStore runs
  for (const stored of await raw.runStates(repo).readStored(repo)) {
    try {
      const state = decodeDataflowExecutionState(stored.bytes);
      if (state.graphHash.type === 'some') {
        await checkHashExists(state.graphHash.value, `runState '${stored.workspace}/${state.id}' graphHash`);
      }
      for (const [taskName, ts] of state.tasks) {
        if (ts.plan.type === 'some') {
          await checkHashExists(ts.plan.value, `runState '${stored.workspace}/${state.id}' task '${taskName}' plan`);
        }
        if (ts.outputHash.type === 'some') {
          await checkHashExists(ts.outputHash.value, `runState '${stored.workspace}/${state.id}' task '${taskName}' outputHash`);
        }
      }
      if (state.status === 'running') {
        for (const [rootPath, entry] of state.alignBarrier) {
          await checkHashExists(entry.contentHash, `runState '${stored.workspace}/${state.id}' alignBarrier '${rootPath}' contentHash`);
        }
        for (const [outPath, pinned] of state.pinnedOutputs) {
          await checkHashExists(pinned.hash, `runState '${stored.workspace}/${state.id}' pinnedOutputs '${outPath}' hash`);
        }
      }
    } catch (err) {
      findings.push(`runState '${stored.workspace}' decode failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (findings.length > 0) {
    throw new ReferentialIntegrityError(findings);
  }
}
