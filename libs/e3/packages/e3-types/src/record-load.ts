/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Durable manual composite-record load jobs, as a repository's load store
 * (`RecordLoadStore`) keeps them (east-workspace#1465).
 *
 * Manual `e3 load` deliveries for an external composite source run one at a
 * time, in the order they were sent: the store gives each its `place` as it
 * takes it. A leased worker drains a source's, and each is retained after
 * termination until `expiresAt` so callers can poll status, inspect load
 * history, and read logs via `execution` without mutating the record's
 * `DatasetRef`.
 *
 * It is stored state (`WIRE_MIGRATION.md`): a change to its type ships a
 * repository upgrade step.
 */

import {
  BooleanType,
  DateTimeType,
  IntegerType,
  NullType,
  OptionType,
  StringType,
  StructType,
  VariantType,
  decodeBeast2For,
  encodeBeast2For,
  type ValueTypeOf,
} from '@elaraai/east';

/** Maximum staged manual-load delivery size in bytes (10 GiB). */
export const MAX_LOAD_BYTES = 10n * 1024n * 1024n * 1024n;

/** Default page size for listing a workspace's manual record loads. */
export const RECORD_LOADS_PAGE_DEFAULT = 50;

/** Maximum page size for listing a workspace's manual record loads. */
export const RECORD_LOADS_PAGE_MAX = 200;

/** Maximum UTF-8 bytes of stderr persisted inline inside a `RecordLoadJob` (keeps records far under DynamoDB's 400 KiB limit). */
export const RECORD_LOAD_STDERR_MAX_BYTES = 16 * 1024;

/**
 * A request to cancel a queued or running manual record load: who asked, and when.
 *
 * @property by - Who asked, as the host's auth names them; `none` without an identity
 * @property at - When they asked
 */
export const RecordLoadCancelType = StructType({
  by: OptionType(StringType),
  at: DateTimeType,
});
export type RecordLoadCancelType = typeof RecordLoadCancelType;
export type RecordLoadCancel = ValueTypeOf<typeof RecordLoadCancelType>;

/**
 * How long a manual record load is retained once it reaches a terminal state,
 * in milliseconds.
 *
 * @property succeeded - Retention for `committed`, `noop`, and `cancelled` loads
 * @property failed - Retention for `invalid`, `failed`, `conflict`, and `lost` loads
 */
export const RecordLoadKeepType = StructType({
  succeeded: IntegerType,
  failed:    IntegerType,
});
export type RecordLoadKeepType = typeof RecordLoadKeepType;
export type RecordLoadKeep = ValueTypeOf<typeof RecordLoadKeepType>;

/**
 * Execution reference recorded while a manual load runs and when it finishes
 * or fails, enabling `executionFindCurrent` / `e3 task logs` without mutating
 * the record's `DatasetRef`.
 */
export const RecordLoadExecutionRefType = StructType({
  taskHash:    StringType,
  inputsHash:  StringType,
  executionId: StringType,
});
export type RecordLoadExecutionRefType = typeof RecordLoadExecutionRefType;
export type RecordLoadExecutionRef = ValueTypeOf<typeof RecordLoadExecutionRefType>;

/**
 * Lifecycle state of a manual composite-record load job.
 */
export const RecordLoadStateType = VariantType({
  queued:    NullType,
  running:   NullType,
  committed: StructType({
    commitHash: StringType,
    stateHash:  StringType,
    cached:     BooleanType,
  }),
  noop: StructType({
    commitHash: OptionType(StringType),
    stateHash:  StringType,
    cached:     BooleanType,
  }),
  invalid: StructType({
    message: StringType,
  }),
  failed: StructType({
    exitCode: IntegerType,
    stderr:   StringType,
  }),
  conflict: StructType({
    attempts: IntegerType,
    detail:   OptionType(StringType),
  }),
  cancelled: StructType({
    by: OptionType(StringType),
  }),
  lost: StructType({
    message: StringType,
  }),
});
export type RecordLoadStateType = typeof RecordLoadStateType;
export type RecordLoadState = ValueTypeOf<typeof RecordLoadStateType>;

/**
 * A manual composite-record load job, as `RecordLoadStore` keeps it.
 *
 * @property id - The UUIDv7 the load is asked of by, which its caller may
 *   choose: it says nothing of when the load was sent
 * @property place - The load's place among its workspace's, which the store
 *   gives it as it takes it: above every other the workspace still keeps. A
 *   source's loads run in the order of their places
 * @property workspace - Workspace holding the target composite record
 * @property record - Target composite record name
 * @property source - Target external source name
 * @property deliveryHash - Content-addressed object/manifest hash of the delivery
 * @property deliveryBytes - Optional size of the delivery in bytes
 * @property actor - Authoritative or CLI actor recorded on the resulting commit
 * @property force - Whether Stage 1 execution cache is bypassed
 * @property verbose - Whether the runner emits verbose diagnostics
 * @property state - Current lifecycle state
 * @property execution - Latest stage execution ref (for live & failure logs)
 * @property queuedAt - When the load was enqueued
 * @property startedAt - When a worker first claimed the load
 * @property endedAt - When the load reached a terminal state
 * @property expiresAt - When the load record expires and stops rooting GC
 * @property leaseOwner - Identifier of the worker holding the active lease
 * @property leaseUntil - Expiry timestamp of the active worker lease
 * @property cancel - First cancellation request recorded while running/queued
 * @property keep - Retention durations applied when ending
 */
export const RecordLoadJobType = StructType({
  id:            StringType,
  place:         IntegerType,
  workspace:     StringType,
  record:        StringType,
  source:        StringType,
  deliveryHash:  StringType,
  deliveryBytes: OptionType(IntegerType),
  actor:         StringType,
  force:         BooleanType,
  verbose:       BooleanType,
  state:         RecordLoadStateType,
  execution:     OptionType(RecordLoadExecutionRefType),
  queuedAt:      DateTimeType,
  startedAt:     OptionType(DateTimeType),
  endedAt:       OptionType(DateTimeType),
  expiresAt:     DateTimeType,
  leaseOwner:    OptionType(StringType),
  leaseUntil:    OptionType(DateTimeType),
  cancel:        OptionType(RecordLoadCancelType),
  keep:          RecordLoadKeepType,
});
export type RecordLoadJobType = typeof RecordLoadJobType;
export type RecordLoadJob = ValueTypeOf<typeof RecordLoadJobType>;

const encodeJob = encodeBeast2For(RecordLoadJobType);
const decodeJob = decodeBeast2For(RecordLoadJobType);

/**
 * Encode a manual record load job as `RecordLoadStore` keeps it, in BEAST2.
 *
 * @param job - The load job
 * @returns Encoded bytes
 */
export function encodeRecordLoadJob(job: RecordLoadJob): Uint8Array {
  return encodeJob(job);
}

/**
 * Decode a manual record load job from its store bytes.
 *
 * @param bytes - Bytes written by {@link encodeRecordLoadJob}
 * @returns The decoded load job
 */
export function decodeRecordLoadJob(bytes: Uint8Array): RecordLoadJob {
  return decodeJob(bytes);
}

/**
 * Object hashes rooted by an unexpired manual record load job so GC never
 * sweeps queued, running, or recently completed deliveries and their committed
 * record states.
 *
 * @param job - The load job
 * @returns Root hashes (at least `deliveryHash`)
 */
export function recordLoadRoots(job: RecordLoadJob): string[] {
  const roots: string[] = [job.deliveryHash];
  if (job.execution.type === 'some') {
    roots.push(job.execution.value.taskHash);
  }
  if (job.state.type === 'committed') {
    roots.push(job.state.value.commitHash, job.state.value.stateHash);
  } else if (job.state.type === 'noop') {
    if (job.state.value.commitHash.type === 'some') roots.push(job.state.value.commitHash.value);
    roots.push(job.state.value.stateHash);
  }
  return roots;
}
