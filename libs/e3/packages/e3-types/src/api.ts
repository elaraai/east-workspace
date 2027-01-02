/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * API wire types for e3.
 *
 * These East types define the request/response schemas used by the e3 REST API.
 * They are shared between e3-api-client and e3-api-server.
 *
 * Types that also serve as domain types (PackageImportResultType, DataflowGraphType,
 * DataflowGraphTaskType) are defined in their respective modules and re-exported here.
 *
 * Two types are prefixed with "Api" to avoid name conflicts with domain types
 * that have the same name but different structure:
 * - ApiExecutionStatusType (vs ExecutionStatusType in execution.ts — on-disk task status)
 * - ApiDataflowExecutionStateType (vs DataflowExecutionStateType in dataflow.ts — persistent state)
 */

import {
  VariantType,
  StructType,
  ArrayType,
  DictType,
  OptionType,
  StringType,
  IntegerType,
  FloatType,
  BooleanType,
  BlobType,
  NullType,
  DateTimeType,
  EastTypeType,
  type EastType,
  type ValueTypeOf,
} from '@elaraai/east';

import { StructureType, TreePathType } from './structure.js';
import { RecordLoadStateType } from './record-load.js';
import { StopReasonType } from './execution.js';
import { IntakeFileType } from './intake.js';
import { ProgramRunnerType, RunnerType } from './runner.js';
import { FunctionInputType } from './function.js';
import { TaskBodyType, TaskInputType, TaskOutputType, TaskPartitionType, TaskRoleType } from './task.js';
import { DataflowForceType, RequeueReasonType, StageUnitType } from './dataflow.js';

// =============================================================================
// Error Types
// =============================================================================

export const WorkspaceNotFoundErrorType = StructType({ workspace: StringType });
export const WorkspaceNotDeployedErrorType = StructType({ workspace: StringType });
export const WorkspaceExistsErrorType = StructType({ workspace: StringType });
export const LockHolderType = StructType({
  pid: IntegerType,
  acquiredAt: DateTimeType,
  bootId: OptionType(StringType),
  command: OptionType(StringType),
});
export const WorkspaceLockedErrorType = StructType({
  workspace: StringType,
  holder: VariantType({ unknown: NullType, known: LockHolderType }),
});
export const PackageNotFoundErrorType = StructType({
  packageName: StringType,
  version: OptionType(StringType),
});
export const PackageExistsErrorType = StructType({ packageName: StringType, version: StringType });
export const PackageInvalidErrorType = StructType({ reason: StringType });
/** A workspace bundle refused: it is not one, it is cut short, or it does not
 *  hold every object its workspace names. */
export const BundleInvalidErrorType = StructType({ reason: StringType });
export const DatasetNotFoundErrorType = StructType({ workspace: StringType, path: StringType });
export const TaskNotFoundErrorType = StructType({ task: StringType });
export const ExecutionNotFoundErrorType = StructType({ task: StringType });
export const ObjectNotFoundErrorType = StructType({ hash: StringType });
export const DataflowErrorType = StructType({ message: StringType });
export const PermissionDeniedErrorType = StructType({ path: StringType });
export const InternalErrorType = StructType({ message: StringType });
export const RepositoryNotFoundErrorType = StructType({ repo: StringType });
/** A write refused at the door because the bytes' wire type is not the type the
 *  dataset declares. `message` is the shared one-line rendering (declared type,
 *  given type, first differing field) so a remote `e3 dataset set` prints the
 *  line a local one does. */
export const DatasetTypeMismatchErrorType = StructType({
  workspace: StringType,
  path: StringType,
  message: StringType,
});
/** A name e3 would make a path of that cannot be one path segment: a
 *  repository's, a workspace's, or a package's name or version. */
export const InvalidNameErrorType = StructType({
  kind: StringType,
  name: StringType,
  message: StringType,
});

export const ErrorType = VariantType({
  repository_not_found: RepositoryNotFoundErrorType,
  workspace_not_found: WorkspaceNotFoundErrorType,
  workspace_not_deployed: WorkspaceNotDeployedErrorType,
  workspace_exists: WorkspaceExistsErrorType,
  workspace_locked: WorkspaceLockedErrorType,
  package_not_found: PackageNotFoundErrorType,
  package_exists: PackageExistsErrorType,
  package_invalid: PackageInvalidErrorType,
  bundle_invalid: BundleInvalidErrorType,
  dataset_not_found: DatasetNotFoundErrorType,
  task_not_found: TaskNotFoundErrorType,
  execution_not_found: ExecutionNotFoundErrorType,
  object_not_found: ObjectNotFoundErrorType,
  dataflow_error: DataflowErrorType,
  dataflow_aborted: NullType,
  permission_denied: PermissionDeniedErrorType,
  internal: InternalErrorType,
  dataset_type_mismatch: DatasetTypeMismatchErrorType,
  invalid_name: InvalidNameErrorType,
});

// =============================================================================
// Response Wrapper
// =============================================================================

export const ResponseType = <T extends EastType>(successType: T) => VariantType({
  success: successType,
  error: ErrorType,
});

// =============================================================================
// Repository Types
// =============================================================================

/**
 * Repository status information.
 *
 * @property path - Absolute path to the e3 repository directory
 * @property objectCount - Number of content-addressed objects stored
 * @property packageCount - Number of imported packages
 * @property workspaceCount - Number of workspaces
 */
export const RepositoryStatusType = StructType({
  path: StringType,
  objectCount: IntegerType,
  packageCount: IntegerType,
  workspaceCount: IntegerType,
});

/**
 * Garbage collection request options.
 *
 * @property dryRun - If true, report what would be deleted without deleting
 * @property minAge - Minimum age in milliseconds for objects to be considered for deletion
 * @property keepRuns - The runs of each workspace kept however old, the latest
 *   first; the server's default when `none`
 * @property keepDays - The days of runs and executions kept however many; the
 *   server's default when `none`
 */
export const GcRequestType = StructType({
  dryRun: BooleanType,
  minAge: OptionType(IntegerType),
  keepRuns: OptionType(IntegerType),
  keepDays: OptionType(IntegerType),
});

/**
 * Garbage collection result.
 *
 * @property deletedObjects - Number of unreferenced objects deleted
 * @property deletedPartials - Number of incomplete uploads deleted
 * @property retainedObjects - Number of objects still referenced
 * @property skippedYoung - Number of objects skipped due to minAge
 * @property bytesFreed - Total bytes freed by deletion
 * @property deletedRuns - Number of dataflow run records deleted
 * @property deletedExecutions - Number of execution attempts deleted, each with
 *   its owner record and logs
 */
export const GcResultType = StructType({
  deletedObjects: IntegerType,
  deletedPartials: IntegerType,
  retainedObjects: IntegerType,
  skippedYoung: IntegerType,
  bytesFreed: IntegerType,
  deletedRuns: IntegerType,
  deletedExecutions: IntegerType,
});

// =============================================================================
// Async Operation Types
// =============================================================================

/**
 * Status of an async operation.
 *
 * - `running`: Operation is in progress
 * - `succeeded`: Operation completed successfully
 * - `failed`: Operation failed with an error
 */
export const AsyncOperationStatusType = VariantType({
  running: NullType,
  succeeded: NullType,
  failed: NullType,
});

/**
 * Result of starting an async GC operation.
 *
 * @property executionId - Unique identifier for this GC execution (UUID locally, Step Function ARN in cloud)
 */
export const GcStartResultType = StructType({
  executionId: StringType,
});

/**
 * Status of an async GC operation.
 *
 * @property status - Current execution status
 * @property stats - GC statistics (available when succeeded)
 * @property error - Error message (available when failed)
 */
export const GcStatusResultType = StructType({
  status: AsyncOperationStatusType,
  stats: OptionType(GcResultType),
  error: OptionType(StringType),
});

/**
 * A repository's removal, as the route a server names while it runs answers
 * it.
 *
 * A server whose removal outlasts a request answers `DELETE /repos/:repo`
 * `202 Accepted`, with a `Location` naming that route and a `Retry-After`;
 * one that removes the repository within the request answers 200. The route
 * answers:
 *
 * - `removing`: the removal runs, and is asked of again after the answer's
 *   `Retry-After`
 * - `removed`: the repository is gone
 * - `failed`: the removal stopped, and why
 *
 * A route of a repository that is gone may answer `repository_not_found`
 * instead of `removed`.
 */
export const RepositoryRemovalType = VariantType({
  removing: NullType,
  removed: NullType,
  failed: StructType({ message: StringType }),
});

// =============================================================================
// Package Types
// =============================================================================

/**
 * Package list item (summary info).
 *
 * @property name - Package name
 * @property version - Semantic version string
 */
export const PackageListItemType = StructType({
  name: StringType,
  version: StringType,
});

/**
 * Basic package info.
 *
 * @property name - Package name
 * @property version - Semantic version string
 * @property hash - SHA256 content hash
 */
export const PackageInfoType = StructType({
  name: StringType,
  version: StringType,
  hash: StringType,
});

/**
 * Detailed package information including structure.
 *
 * @property name - Package name
 * @property version - Semantic version string
 * @property hash - SHA256 content hash
 * @property tasks - List of task names defined in the package
 * @property dataStructure - East structure type describing the package's data schema
 */
export const PackageDetailsType = StructType({
  name: StringType,
  version: StringType,
  hash: StringType,
  tasks: ArrayType(StringType),
  dataStructure: StructureType,
});

// =============================================================================
// Workspace Types
// =============================================================================

/**
 * Request to create a new workspace.
 *
 * @property name - Unique workspace name
 */
export const WorkspaceCreateRequestType = StructType({
  name: StringType,
});

/**
 * Request to copy a workspace within its repository.
 *
 * @property to - The workspace the copy makes, or replaces whole: it becomes
 *   the workspace copied as it is now
 */
export const WorkspaceCopyRequestType = StructType({
  to: StringType,
});

/**
 * Workspace summary information.
 *
 * @property name - Workspace name
 * @property deployed - Whether a package is deployed to this workspace
 * @property packageName - Name of deployed package (if deployed)
 * @property packageVersion - Version of deployed package (if deployed)
 */
export const WorkspaceInfoType = StructType({
  name: StringType,
  deployed: BooleanType,
  packageName: OptionType(StringType),
  packageVersion: OptionType(StringType),
});

/**
 * What a deploy does with a record it cannot keep as it is.
 *
 * - `migrate`: run the migrations the workspace has not applied, and refuse a
 *   record no migration carries to the package's type
 * - `fail`: run none, and refuse a record with migrations to run, for a
 *   workspace whose migrations go through their own change control
 * - `reset`: reset a record it can neither keep nor migrate to the package's
 *   initial value, under a `$reset` commit, so the reset is in its history
 */
export const SchemaPolicyType = VariantType({
  migrate: NullType,
  fail: NullType,
  reset: NullType,
});

/**
 * What a deploy does with an input someone set: one whose value in the
 * workspace is not the value the deployed package gave it.
 *
 * - `reset`: give it the new package's value, as every other input takes
 * - `keep-edited`: keep it while its type is the new package's; one whose type
 *   changed takes the new package's value, and the plan says it was reset
 *
 * An input the new package takes from a file takes its file under either. One
 * the deployed package took from a file takes the new package's value under
 * either, since a value set since cannot be told from the file's, and so does
 * one the new package declares as a dataset people do not set.
 */
export const InputPolicyType = VariantType({
  'keep-edited': NullType,
  reset: NullType,
});

/**
 * Request to deploy a package to a workspace.
 *
 * @property packageRef - Package reference in format "name" or "name@version"
 * @property schema - What the deploy does with a record it cannot keep as it is
 * @property inputs - What the deploy does with an input someone set
 * @property allowDropRecords - Whether a record the package no longer declares
 *   may be dropped, with its state and history
 * @property plan - Say what the deploy would do, and write nothing
 */
export const WorkspaceDeployRequestType = StructType({
  packageRef: StringType,
  schema: SchemaPolicyType,
  inputs: InputPolicyType,
  allowDropRecords: BooleanType,
  plan: BooleanType,
});

/**
 * What a deploy decided for one record.
 *
 * @property record - The record's dataset ref path
 * @property action - What the deploy does to it:
 *   - `mint`: the workspace does not hold it, so it is minted from the
 *     package's initial value
 *   - `keep`: kept as the workspace holds it; `deploy` when the package under
 *     it changed, which a `$deploy` commit records in its history
 *   - `migrate`: migrated by the steps the workspace has not applied, in order
 *   - `reset`: reset to the package's initial value under the `reset` policy,
 *     and why it could not be kept or migrated
 *   - `drop`: the package does not declare it, so it is dropped, with its
 *     state and history
 *   - `refused`: refused, and why, with the fix: the deploy writes nothing
 *   - `unassign`: sent back to unassigned under the `reset` policy, and why
 *     it could not be kept or migrated: the package declares no initial value
 *     for it, so its state and history are dropped, and its first state is
 *     committed again from outside
 *   - `unassigned`: the workspace does not hold it, and the package declares
 *     no initial value for it: nothing is written, and the record is
 *     unassigned until its first state is committed, its dependents waiting
 *     as they wait on an unset input
 *
 * `unassign` and `unassigned` are named to sort after every case before
 * them, so their tags are the last and a plan a server answered before them
 * reads as itself.
 */
export const RecordPlanType = StructType({
  record: StringType,
  action: VariantType({
    mint: NullType,
    keep: StructType({ deploy: BooleanType }),
    migrate: StructType({ steps: ArrayType(StringType) }),
    reset: StructType({ reason: StringType }),
    drop: NullType,
    refused: StructType({ reason: StringType }),
    unassign: StructType({ reason: StringType }),
    unassigned: NullType,
  }),
});

/**
 * What a deploy decided for one of a record's indexes.
 *
 * @property record - The record's dataset ref path
 * @property index - The index's name
 * @property action - `build` when the state names no index under the
 *   package's declaration, `drop` when it names one the package does not
 *   declare, and `keep` when the two agree and nothing runs
 */
export const RecordIndexPlanType = StructType({
  record: StringType,
  index: StringType,
  action: VariantType({
    build: NullType,
    drop: NullType,
    keep: NullType,
  }),
});

/**
 * What a deploy decided for one input: a dataset its package marks writable,
 * which people set.
 *
 * @property input - The input's dataset ref path
 * @property action - What the deploy does to it:
 *   - `package`: it takes the new package's value: the workspace holds the
 *     value the deployed package gave it, or does not hold the input
 *   - `keep`: kept as the workspace holds it: someone set it, and its type is
 *     the new package's (`keep-edited`)
 *   - `reset`: it takes the new package's value in place of one someone may
 *     have set, and why: its type changed; the deployed package took it from a
 *     file, so a value set since cannot be told from the file's; the new
 *     package no longer marks it as an input; or the deploy resets what people
 *     set (`reset`), when `policy` is true, which `keep-edited` would keep
 *   - `file`: it takes the file the new package names, as every deploy does:
 *     the deploy takes it in, or, when `taken` is false, reads no file
 *     (`resolveFileSources: false`, as a server deploying for a client does)
 *     and leaves it unassigned for the client to complete over the dataset
 *     transfer protocol
 *   - `drop`: the new package does not declare it, so it goes, with its value
 */
export const InputPlanType = StructType({
  input: StringType,
  action: VariantType({
    package: NullType,
    keep: NullType,
    reset: StructType({ reason: StringType, policy: BooleanType }),
    file: StructType({ path: StringType, taken: BooleanType }),
    drop: NullType,
  }),
});

/**
 * The step a deploy is at with one record.
 *
 * - `waiting`: its turn has not come, or it needs nothing but the deploy's
 *   commit
 * - `migrating`: running migration step `step` of the `steps` it owes, `name`
 * - `indexing`: building `index`, the `build`th of the `builds` it owes
 * - `done`: its migrations and index builds have run
 */
export const RecordDeployStepType = VariantType({
  waiting: NullType,
  migrating: StructType({ name: StringType, step: IntegerType, steps: IntegerType }),
  indexing: StructType({ index: StringType, build: IntegerType, builds: IntegerType }),
  done: NullType,
});

/**
 * One record a deploy is deploying.
 *
 * @property plan - What the deploy decided for it
 * @property indexes - The indexes the package declares for it
 * @property step - How far the deploy has got with it
 */
export const RecordDeployStateType = StructType({
  plan: RecordPlanType,
  indexes: ArrayType(StringType),
  step: RecordDeployStepType,
});

/**
 * How far a deploy has got, for a client to show while it runs.
 *
 * @property package - The package it deploys
 * @property startedAt - When it began taking its files in
 * @property files - Each file source it takes in, in the package's order
 * @property records - Each record it deploys, in the package's order, and
 *   each it drops
 */
export const DeployProgressType = StructType({
  package: StructType({ name: StringType, version: StringType }),
  startedAt: DateTimeType,
  files: ArrayType(IntakeFileType),
  records: ArrayType(RecordDeployStateType),
});

/**
 * What a deploy did, or under `plan` would do.
 *
 * @property records - What it decided for each record
 * @property indexes - What it decided for each index of the records it keeps
 * @property inputs - What it decided for each input, the package's first and
 *   then each it drops
 * @property warnings - What the deploy could not do, each a line for whoever
 *   deployed: the inputs it left unassigned, and why — a server never reads a
 *   `file` source, whose path is on the client's machine — and a keep of the
 *   task outputs it stopped short, how many tasks it left for the next run and
 *   why
 */
export const WorkspaceDeployResultType = StructType({
  records: ArrayType(RecordPlanType),
  indexes: ArrayType(RecordIndexPlanType),
  inputs: ArrayType(InputPlanType),
  warnings: ArrayType(StringType),
});

/**
 * A deploy job's progress: `pending` until it starts, then `deploying`, with
 * how far it has got once it has said.
 */
export const WorkspaceDeployProgressType = VariantType({
  pending: NullType,
  deploying: OptionType(DeployProgressType),
});

/**
 * A deploy job's status.
 *
 * - `processing`: still running, and how far it has got
 * - `completed`: what the deploy did
 * - `failed`: why it did not
 */
export const WorkspaceDeployStatusType = VariantType({
  processing: WorkspaceDeployProgressType,
  completed: WorkspaceDeployResultType,
  failed: StructType({ message: StringType }),
});

/**
 * Workspace export request body.
 *
 * @property name - Optional custom package name
 * @property version - Optional custom version
 */
export const WorkspaceExportRequestType = StructType({
  name: OptionType(StringType),
  version: OptionType(StringType),
});

// =============================================================================
// Workspace Status Types
// =============================================================================

/**
 * Dataset status variant.
 *
 * - `unset`: No value assigned to this dataset
 * - `stale`: Value exists but is outdated (upstream changed)
 * - `up-to-date`: Value is current
 */
export const DatasetStatusType = VariantType({
  unset: NullType,
  stale: NullType,
  'up-to-date': NullType,
});

/** Task completed successfully. @property cached - True if result was from cache */
export const TaskStatusUpToDateType = StructType({ cached: BooleanType });

/** Task waiting on dependencies. @property reason - Human-readable wait reason */
export const TaskStatusWaitingType = StructType({ reason: StringType });

/** Task currently executing. */
export const TaskStatusInProgressType = StructType({
  /** Process ID of the running task */
  pid: OptionType(IntegerType),
  /** When execution started */
  startedAt: OptionType(DateTimeType),
});

/** Task exited with non-zero code. */
export const TaskStatusFailedType = StructType({
  /** Process exit code */
  exitCode: IntegerType,
  /** When the task completed */
  completedAt: OptionType(DateTimeType),
});

/** Task encountered an internal error. */
export const TaskStatusErrorType = StructType({
  /** Error message */
  message: StringType,
  /** When the error occurred */
  completedAt: OptionType(DateTimeType),
});

/** Task was running but process is no longer alive. */
export const TaskStatusStaleRunningType = StructType({
  /** Last known process ID */
  pid: OptionType(IntegerType),
  /** When execution started */
  startedAt: OptionType(DateTimeType),
});

/**
 * Task execution status variant.
 *
 * - `up-to-date`: Task completed successfully (cached indicates if from cache)
 * - `ready`: Task is ready to run (all inputs available)
 * - `waiting`: Task waiting on upstream dependencies
 * - `in-progress`: Task currently executing
 * - `failed`: Task exited with non-zero exit code
 * - `error`: Internal error during task execution
 * - `stale-running`: Task was marked running but process died
 */
export const TaskStatusType = VariantType({
  'up-to-date': TaskStatusUpToDateType,
  ready: NullType,
  waiting: TaskStatusWaitingType,
  'in-progress': TaskStatusInProgressType,
  failed: TaskStatusFailedType,
  error: TaskStatusErrorType,
  'stale-running': TaskStatusStaleRunningType,
});

/**
 * Status information for a single dataset.
 *
 * @property path - Dataset path (e.g., ".inputs.config" or ".tasks.foo.output")
 * @property status - Current status (unset, stale, or up-to-date)
 * @property hash - SHA256 hash of current value (if set)
 * @property isTaskOutput - True if this dataset is produced by a task
 * @property producedBy - Name of task that produces this dataset (if isTaskOutput)
 */
export const DatasetStatusInfoType = StructType({
  path: StringType,
  status: DatasetStatusType,
  hash: OptionType(StringType),
  isTaskOutput: BooleanType,
  producedBy: OptionType(StringType),
});

/**
 * Status information for a single task.
 *
 * @property name - Task name
 * @property hash - Task definition hash (changes when task code changes)
 * @property status - Current execution status
 * @property inputs - Dataset paths this task reads from
 * @property output - Dataset path this task writes to
 * @property dependsOn - Names of tasks that must complete before this one
 * @property peakBytes - The highest peak resident memory, in bytes, a runner
 *   of the execution the status comes from reached: the one the output came
 *   from, or the failure; `none` when it recorded none, or while it runs
 * @property stopped - Why the latest attempt over the task's current inputs
 *   stopped, when it was cancelled or interrupted and the task therefore reads
 *   `ready`; `none` otherwise
 */
export const TaskStatusInfoType = StructType({
  name: StringType,
  hash: StringType,
  status: TaskStatusType,
  inputs: ArrayType(StringType),
  output: StringType,
  dependsOn: ArrayType(StringType),
  peakBytes: OptionType(IntegerType),
  stopped: OptionType(StopReasonType),
});

/**
 * Summary counts for workspace status.
 */
export const WorkspaceStatusSummaryType = StructType({
  /** Dataset status counts */
  datasets: StructType({
    total: IntegerType,
    unset: IntegerType,
    stale: IntegerType,
    upToDate: IntegerType,
  }),
  /** Task status counts */
  tasks: StructType({
    total: IntegerType,
    upToDate: IntegerType,
    ready: IntegerType,
    waiting: IntegerType,
    inProgress: IntegerType,
    failed: IntegerType,
    error: IntegerType,
    staleRunning: IntegerType,
  }),
});

/** Where a record is: this beginning of it, by its name, and how many Saves of pages it has settled since. */
export const RecordHeardType = StructType({ begun: StringType, count: IntegerType });

/**
 * Complete workspace status including all datasets, tasks, and summary.
 *
 * @property workspace - Workspace name
 * @property lock - Information about current lock holder (if locked)
 * @property datasets - Status of all datasets in the workspace
 * @property records - Where each record is that the request names, by its path:
 *   what a page that saves to it goes by; empty for a request that names none
 * @property tasks - Status of all tasks in the workspace
 * @property summary - Aggregated counts by status
 */
export const WorkspaceStatusResultType = StructType({
  workspace: StringType,
  lock: OptionType(LockHolderType),
  datasets: ArrayType(DatasetStatusInfoType),
  records: DictType(StringType, RecordHeardType),
  tasks: ArrayType(TaskStatusInfoType),
  summary: WorkspaceStatusSummaryType,
});

// =============================================================================
// Task Types
// =============================================================================

/**
 * Task list item (summary info).
 *
 * @property name - Task name
 * @property hash - Task definition hash
 * @property role - What the task's output is for: data, or a ui with what it
 *   binds
 */
export const TaskListItemType = StructType({
  name: StringType,
  hash: StringType,
  role: TaskRoleType,
});

/**
 * Detailed task information: the task object's fields.
 *
 * @property name - Task name
 * @property hash - Task definition hash
 * @property body - What the task runs: an East program, a command, a loop's
 *   step, or the steps of the loop it collects
 * @property runner - The runner its author named; `default` when they named none
 * @property runtime - What it runs on here, by name: the runtime its runner
 *   names, `custom` for a command, or, where its author named none, the
 *   server's own
 * @property inputs - The datasets it reads, each with its partition
 * @property output - Where its output goes, and how it is made
 * @property role - What its output is for: data, or a ui with what it binds
 */
export const TaskDetailsType = StructType({
  name: StringType,
  hash: StringType,
  body: TaskBodyType,
  runner: ProgramRunnerType,
  runtime: StringType,
  inputs: ArrayType(TaskInputType),
  output: TaskOutputType,
  role: TaskRoleType,
});

// =============================================================================
// Execution Types
// =============================================================================

/**
 * Request to start dataflow execution. The run takes the server's budget of
 * cores and memory, which it shares with everything else the server runs.
 *
 * @property force - The tasks the run re-executes even where the cache holds
 *   their results: none, all, or the tasks named ({@link DataflowForceType}).
 *   A start naming a task the graph does not have, or one the filter's run set
 *   leaves out, is refused before anything runs.
 * @property filter - One task's exact name: the run runs that task and its
 *   dependency closure, and no other task
 */
export const DataflowRequestType = StructType({
  force: DataflowForceType,
  filter: OptionType(StringType),
});

/**
 * Result of starting dataflow execution (`POST /dataflow`).
 *
 * - `started`: a fresh run was started on this workspace (`runId`)
 * - `handed`: a healthy, non-filtered reactive run was already executing on
 *   this workspace; the server durably woke it (`wake`) before answering, so
 *   it will pick up every edit committed before this call returned. Follow the
 *   active run from `since` (`latest.lastSeq`) to observe work triggered here.
 */
export const DataflowStartResultType = VariantType({
  started: StructType({ runId: StringType }),
  handed: StructType({ runId: StringType, since: IntegerType }),
});

/**
 * Chunk of log data from task execution.
 *
 * @property data - Log content (UTF-8 text)
 * @property offset - Byte offset from start of log
 * @property size - Size of this chunk in bytes
 * @property totalSize - Total size of the log file
 * @property complete - True if this chunk reaches end of file
 */
export const LogChunkType = StructType({
  data: StringType,
  offset: IntegerType,
  size: IntegerType,
  totalSize: IntegerType,
  complete: BooleanType,
});

/**
 * Chunk of a task's log, as the logs route serves it: a {@link LogChunkType}'s
 * fields, and the execution it was read from. A client polling the log reads
 * on from its offset, starts over when the execution changes, and stops
 * reading once the execution has ended and its log is read.
 *
 * @property inputsHash - The execution's inputs hash, which a request names,
 *   with its id, to read on from the same execution
 * @property executionId - The execution's id
 * @property ended - True once the execution is recorded as anything but
 *   running: its log grows no more
 */
export const TaskLogChunkType = StructType({
  data: StringType,
  offset: IntegerType,
  size: IntegerType,
  totalSize: IntegerType,
  complete: BooleanType,
  inputsHash: StringType,
  executionId: StringType,
  ended: BooleanType,
});

/**
 * Result of executing a single task.
 *
 * @property name - Task name
 * @property cached - True if result was retrieved from cache
 * @property state - Execution outcome (success, failed, error, skipped)
 * @property duration - Execution time in seconds
 */
export const TaskExecutionResultType = StructType({
  name: StringType,
  cached: BooleanType,
  state: VariantType({
    success: NullType,
    failed: StructType({ exitCode: IntegerType }),
    error: StructType({ message: StringType }),
    skipped: NullType,
  }),
  duration: FloatType,
});

/**
 * Result of dataflow execution.
 *
 * @property success - True if all tasks completed successfully
 * @property executed - Number of tasks that were executed
 * @property cached - Number of tasks that used cached results
 * @property failed - Number of tasks that failed
 * @property skipped - Number of tasks that were skipped
 * @property waiting - Number of tasks left waiting on an unassigned input,
 *   and of their dependents, which the run went on without
 * @property tasks - Per-task execution results
 * @property duration - Total execution time in seconds
 */
export const DataflowResultType = StructType({
  success: BooleanType,
  executed: IntegerType,
  cached: IntegerType,
  failed: IntegerType,
  skipped: IntegerType,
  waiting: IntegerType,
  tasks: ArrayType(TaskExecutionResultType),
  duration: FloatType,
});

// =============================================================================
// Dataflow Execution State Types (for API polling)
// =============================================================================

/**
 * Dataflow event types for API polling.
 *
 * - `start`: Task started executing
 * - `complete`: Task executed and succeeded, with the highest peak memory its
 *   runners reached when they reported one
 * - `cached`: Task result retrieved from cache (no execution)
 * - `failed`: Task exited with non-zero code
 * - `error`: Internal error during task execution
 * - `input_unavailable`: Task couldn't run because inputs not available
 * - `requeued`: A unit of a split task was stopped — by the budget's guard, or
 *   its cgroup's cap — and runs again once the memory it reserves fits: the
 *   unit, why, the most it was measured using and what it reserves, in bytes
 */
export const DataflowEventType = VariantType({
  start: StructType({
    task: StringType,
    timestamp: DateTimeType,
  }),
  complete: StructType({
    task: StringType,
    timestamp: DateTimeType,
    duration: FloatType,
    peakBytes: OptionType(IntegerType),
  }),
  cached: StructType({
    task: StringType,
    timestamp: DateTimeType,
  }),
  failed: StructType({
    task: StringType,
    timestamp: DateTimeType,
    duration: FloatType,
    exitCode: IntegerType,
  }),
  error: StructType({
    task: StringType,
    timestamp: DateTimeType,
    message: StringType,
  }),
  input_unavailable: StructType({
    task: StringType,
    timestamp: DateTimeType,
    reason: StringType,
  }),
  requeued: StructType({
    task: StringType,
    timestamp: DateTimeType,
    unit: StageUnitType,
    reason: RequeueReasonType,
    peak: IntegerType,
    reserves: IntegerType,
  }),
});

/**
 * Execution status for API polling responses.
 *
 * - `running`: Execution is in progress
 * - `stopping`: Execution holds its workspace and is letting it go: it was
 *   asked to stop and its tasks have not all stopped yet, or it has ended —
 *   its summary given — and has not yet let the workspace go
 * - `completed`: Execution finished successfully
 * - `failed`: Execution finished with failures
 * - `aborted`: Execution was cancelled
 *
 * A run answered `completed`, `failed` or `aborted` has let its workspace go,
 * so a gc, a deploy or a run asked of next takes it.
 *
 * `stopping` is named to sort after every case before it, so its tag is the
 * last and a poll a server answered before it read as itself.
 *
 * Note: Named "Api*" to distinguish from the on-disk ExecutionStatusType
 * in execution.ts which tracks individual task execution states.
 */
export const ApiExecutionStatusType = VariantType({
  running: NullType,
  stopping: NullType,
  completed: NullType,
  failed: NullType,
  aborted: NullType,
});

/**
 * Summary of dataflow execution results.
 *
 * @property executed - Tasks that ran
 * @property cached - Tasks served from the execution cache
 * @property failed - Tasks that failed
 * @property skipped - Tasks skipped because a task they depend on failed
 * @property waiting - Tasks left waiting on an unassigned input — one nothing
 *   has set, or a record whose first state is not yet committed — and their
 *   dependents, which the run went on without: they run once the input is
 *   assigned
 * @property duration - Total execution time in milliseconds
 */
export const DataflowExecutionSummaryType = StructType({
  executed: IntegerType,
  cached: IntegerType,
  failed: IntegerType,
  skipped: IntegerType,
  waiting: IntegerType,
  duration: FloatType,
});

/**
 * A server's budget of cores and memory, which every runner it spawns takes
 * from, and what its runners hold of it now.
 *
 * @property cores - Runner processes at once
 * @property memory - Bytes of memory the runners may hold between them
 * @property coresInUse - Runner processes holding the budget now
 * @property memoryInUse - Bytes the runners hold now, each at the larger of
 *   its reservation and what it was last measured using
 */
export const DataflowBudgetType = StructType({
  cores: IntegerType,
  memory: IntegerType,
  coresInUse: IntegerType,
  memoryInUse: IntegerType,
});

/**
 * A task, or a unit of a split task, waiting for room in the server's budget.
 *
 * @property task - The task
 * @property unit - The unit, for a split task's; `none` for a task run as one
 * @property needs - The memory, in bytes, it waits to reserve; 0 when it
 *   waits for a core alone
 * @property since - When it began waiting
 */
export const UnitWaitType = StructType({
  task: StringType,
  unit: OptionType(StageUnitType),
  needs: IntegerType,
  since: DateTimeType,
});

/**
 * A split task's progress through the stage it is in.
 *
 * @property task - The task
 * @property merge - The merge level, from 1, and the levels the merges take;
 *   `none` while its pieces run
 * @property done - The stage's units that have finished
 * @property units - The stage's units
 */
export const SplitProgressType = StructType({
  task: StringType,
  merge: OptionType(StructType({ level: IntegerType, levels: IntegerType })),
  done: IntegerType,
  units: IntegerType,
});

/**
 * A loop's progress through its steps (`e3.for`, `e3.while`).
 *
 * @property task - The loop's task
 * @property done - The steps that have ended, those the cache held among them
 * @property steps - The steps it may run: the items of the collection it runs
 *   over, or, for a loop with a condition, its bound, which it may end before
 */
export const LoopProgressType = StructType({
  task: StringType,
  done: IntegerType,
  steps: IntegerType,
});

/**
 * Dataflow execution state returned by API polling.
 *
 * A lightweight view of the execution state for client polling.
 *
 * Note: Named "Api*" to distinguish from the persistent
 * DataflowExecutionStateType in dataflow.ts which stores the full
 * execution state on disk.
 *
 * A poll names a cursor (`since`), the sequence number of the last event it
 * has, and is served the run's events past it, at most its `limit`, and never
 * more than {@link DATAFLOW_POLL_EVENTS_MAX}; the response's `nextSeq` is the
 * cursor of the poll after it. A poll that has every event reads no event of
 * the run, so a client polls on a timer for the whole run at the cost of what
 * is new.
 *
 * The response names the run (`runId`) and where its events end (`lastSeq`).
 * A cursor counts a run's own events, so a client that sees another run starts
 * from 0. A poll whose `nextSeq` is before `lastSeq` left events for the next,
 * which a client reads before it takes a run's end as its last word; and a
 * client opens a running run's feed near its tail from `lastSeq`, or follows
 * its progress with polls that ask for no events (`limit` 0).
 *
 * @property runId - The run's id, a UUIDv7
 * @property status - Current execution status
 * @property startedAt - When execution started
 * @property completedAt - When execution finished (if done)
 * @property summary - Execution summary (available when complete)
 * @property events - The run's task events past the poll's cursor, at most
 *   its limit, in the order they happened
 * @property nextSeq - The cursor past the events served, which the next poll
 *   passes as `since`: the poll's own when it served none
 * @property lastSeq - The sequence number of the run's last event when the
 *   poll read it, 0 while it has none: the cursor of a poll that has every
 *   event
 * @property budget - The server's budget now, where it has one: a server whose
 *   runners hold none, as a remote backend's, serves `none`
 * @property waiting - The tasks and units of the run waiting for room, while it
 *   runs; nothing stores them
 * @property splits - Each split task's progress, while the run runs; nothing
 *   stores it
 * @property loops - Each loop's progress through its steps, while the run
 *   runs; nothing stores it
 */
export const ApiDataflowExecutionStateType = StructType({
  runId: StringType,
  status: ApiExecutionStatusType,
  startedAt: DateTimeType,
  completedAt: OptionType(DateTimeType),
  summary: OptionType(DataflowExecutionSummaryType),
  events: ArrayType(DataflowEventType),
  nextSeq: IntegerType,
  lastSeq: IntegerType,
  budget: OptionType(DataflowBudgetType),
  waiting: ArrayType(UnitWaitType),
  splits: ArrayType(SplitProgressType),
  loops: ArrayType(LoopProgressType),
});

/**
 * The most events a poll of a run is served ({@link ApiDataflowExecutionStateType}):
 * a poll that names no `limit`, or a larger one, is served this many, so an
 * answer stays within what a host's response may hold however long the run. A
 * client reads on from the answer's `nextSeq`.
 */
export const DATAFLOW_POLL_EVENTS_MAX = 1_000;

// =============================================================================
// Task Execution History Types
// =============================================================================

/**
 * Execution status for history listing: `cancelled` when e3 stopped the
 * execution because the signal it ran under was aborted, `interrupted` when
 * it can no longer finish — its runner and its owner are gone, its host says
 * so, or its run yielded mid-stage. Each says why in its item's `reason`.
 */
export const ExecutionHistoryStatusType = VariantType({
  running: NullType,
  success: NullType,
  failed: NullType,
  error: NullType,
  cancelled: NullType,
  interrupted: NullType,
});

/**
 * A single execution in task history: a run of the task, never a split task's
 * unit. The history lists them the latest first, a page at a time.
 *
 * @property inputsHash - Hash of concatenated inputs (execution identifier)
 * @property executionId - The run's id, a UUIDv7: the next page is the runs
 *   before the last one's
 * @property inputHashes - Individual input object hashes
 * @property status - Execution outcome
 * @property startedAt - When execution started
 * @property completedAt - When execution finished (if done)
 * @property duration - Execution duration in milliseconds (if done)
 * @property exitCode - Process exit code (if failed)
 * @property peakBytes - The highest peak resident memory, in bytes, a runner
 *   of the execution reached, when it succeeded or failed and one reported it
 * @property reason - Why it stopped, when it was cancelled or interrupted
 */
export const ExecutionListItemType = StructType({
  inputsHash: StringType,
  executionId: StringType,
  inputHashes: ArrayType(StringType),
  status: ExecutionHistoryStatusType,
  startedAt: DateTimeType,
  completedAt: OptionType(DateTimeType),
  duration: OptionType(IntegerType),
  exitCode: OptionType(IntegerType),
  peakBytes: OptionType(IntegerType),
  reason: OptionType(StopReasonType),
});

/**
 * The runs a page of a task's history holds when its request names no
 * `limit`.
 */
export const TASK_EXECUTIONS_PAGE_DEFAULT = 100;

/**
 * The most runs a page of a task's history holds ({@link ExecutionListItemType}):
 * a request naming a larger `limit` is served this many, so a page stays
 * within what a host's response may hold. A client reads on with the last
 * run's id as `before`.
 */
export const TASK_EXECUTIONS_PAGE_MAX = 1_000;

// =============================================================================
// Dataset List Types (recursive)
// =============================================================================

/**
 * Tree branch kind variant.
 *
 * Currently only `struct` branches exist. Future: `dict`, `array`, `variant`.
 */
export const TreeKindType = VariantType({ struct: NullType });

/**
 * A list entry -- either a dataset leaf or a tree branch.
 *
 * Used by the `?list=true&status=true` endpoints to return both
 * tree structure entries and dataset leaves in a single flat list. A dataset's
 * `size` is what its value weighs in the store, as its status reports it: for
 * a collection, its segments and its manifest.
 */
export const ListEntryType = VariantType({
  dataset: StructType({
    path: StringType,
    type: EastTypeType,
    hash: OptionType(StringType),
    size: OptionType(IntegerType),
  }),
  tree: StructType({
    path: StringType,
    kind: TreeKindType,
  }),
});

// =============================================================================
// Dataset Status Detail Types (single dataset query)
// =============================================================================

/**
 * Detailed status of a single dataset.
 *
 * @property path - Dataset path (e.g., ".inputs.config")
 * @property type - East type of the dataset
 * @property refType - Ref type: "unassigned", "null", or "value"
 * @property hash - Object hash (None if unassigned/null)
 * @property size - Bytes the value weighs in the store: for a collection, its
 *   segments and its manifest (None if unassigned)
 */
export const DatasetStatusDetailType = StructType({
  path: StringType,
  type: EastTypeType,
  refType: StringType,
  hash: OptionType(StringType),
  size: OptionType(IntegerType),
  /** Segment and element counts of a stored collection, read from its
   *  manifest — so a re-pointed input is inspectable without decoding it.
   *  `none` for a non-collection or an unset dataset. */
  segments: OptionType(IntegerType),
  rows: OptionType(IntegerType),
});

// =============================================================================
// Function / one-shot execution types
// =============================================================================
// Shared by the named-function path AND one-shot execution. The result of a
// call is an in-memory, bounded value returned inline — never promoted to a
// durable artifact.

/**
 * Execution limits for a function/one-shot call.
 *
 * @property timeoutMs - Wall-clock limit; over it the call is killed and returns `timed_out`
 * @property maxResultBytes - Inline result cap; over it the call returns `too_large`
 * @property maxLogBytes - Per-stream stdout/stderr tail cap
 */
export const ExecuteLimitsType = StructType({
  timeoutMs:      OptionType(IntegerType),
  maxResultBytes: OptionType(IntegerType),
  maxLogBytes:    OptionType(IntegerType),
});

/**
 * A diagnostic attached to an `invalid` call outcome.
 */
export const DiagnosticType = StructType({
  message:  StringType,
  filename: OptionType(StringType),
  line:     OptionType(IntegerType),
  column:   OptionType(IntegerType),
});

/**
 * A draft of a record that no longer fits it: the record changed under the
 * edit, so the mutation's write disagrees with the state it was laid over. It
 * is what a Save of the same edit ends `conflict` with
 * ({@link MutationResultType}), named for a function's call by the draft it
 * was.
 *
 * @property record - The record the draft was of
 * @property mutation - The draft's mutation
 * @property place - The draft's place among the call's, from 1: which of
 *   several drafts of one mutation the record refused
 * @property of - How many drafts the call passed
 * @property message - The refusal's words, as a Save's conflict carries them
 *   in its `detail`
 */
export const FunctionDraftConflictType = StructType({
  record:   StringType,
  mutation: StringType,
  place:    IntegerType,
  of:       IntegerType,
  message:  StringType,
});

/**
 * A record a call read with drafts laid over it, as the call's result names
 * it.
 *
 * @property record - The record's name
 * @property commit - The commit the record stood at as the call started, which
 *   its drafts were laid over: a caller that holds another knows its edits
 *   were laid over newer saves
 */
export const FunctionDraftedType = StructType({
  record: StringType,
  commit: StringType,
});

/**
 * The draft whose mutation ended a call `failed` or `timed_out`, before its
 * function ran. A call whose timeout ended between two drafts' runs names the
 * draft that did not start.
 *
 * @property record - The record the draft was of
 * @property mutation - The draft's mutation
 * @property place - The draft's place among the call's, from 1
 * @property of - How many drafts the call passed
 * @property how - How its mutation ended: as a Save of it would have
 */
export const FunctionDraftFailureType = StructType({
  record:   StringType,
  mutation: StringType,
  place:    IntegerType,
  of:       IntegerType,
  how:      VariantType({ failed: NullType, timed_out: NullType }),
});

/**
 * How a call's drafts ended it before its function ran, as its result names
 * it (#1619, #1680's review).
 *
 * - `draft`: a draft's mutation ended it ({@link FunctionDraftFailureType})
 * - `laid`: its timeout ended once its drafts were all laid, before its
 *   function ran: `of` drafts, every one laid
 *
 * The first line of its stderr says the same, for people to read (`draft
 * jobs.patch (2 of 3) failed`, `drafts laid (3 of 3), and the call's timeout
 * ended before its function ran`). A caller learns what ended a call from this
 * alone, never from that line: a function's own stderr may begin the same way.
 */
export const FunctionDraftEndType = VariantType({
  draft: FunctionDraftFailureType,
  laid:  StructType({ of: IntegerType }),
});

/**
 * A dataset a call read, and the hash it was pinned at: one of a function's
 * inputs, or a dataset argument.
 *
 * @property path - The dataset's path: for an index of a record, the record's
 * @property index - The index of the record at `path` that was read, by its
 *   name on the record; `none` for the dataset itself, and for a dataset
 *   argument
 * @property hash - The hash the dataset at `path` was pinned at. For a record,
 *   the hash of its state, which names its rows and each of its indexes: so an
 *   index's entry names the state its entries were read at, and the entries of
 *   one record a call read name one hash
 */
export const InputReadType = StructType({
  path:  TreePathType,
  index: OptionType(StringType),
  hash:  StringType,
});

/**
 * The terminal result of a function/one-shot call.
 *
 * - `success`: beast2-encoded result value; decode with the function's `outputType`
 * - `failed`: process exited non-zero (see stderr)
 * - `invalid`: signature/IR error; nothing ran
 * - `too_large`: result over `maxResultBytes`; deploy a task and read it with `datasetGet`
 * - `timed_out`: exceeded `timeoutMs` / the server's sync deadline guard
 * - `conflict`: a draft the call passed no longer fits its record, and the
 *   function's body did not run ({@link FunctionDraftConflictType})
 *
 * A call a draft's mutation ended `failed` or `timed_out`, before the
 * function's body ran, names the draft in `draftEnd`
 * ({@link FunctionDraftEndType}), and says so in the first line of its
 * `stderr`: `draft jobs.patch (2 of 3) failed`, or `… timed out`, the
 * mutation's own stderr following it. A call whose timeout ended once its
 * drafts were all laid, before its body ran, names that in `draftEnd` instead,
 * and says so in its first line (`drafts laid (3 of 3), and the call's timeout
 * ended before its function ran`). `functionDraftEnded` and
 * `functionDraftsOutlasted` read `draftEnd`, never the line: a function's own
 * stderr may begin the same way. It is `none` for every other call.
 *
 * `inputs` names what the call read ({@link InputReadType}): each input the
 * function declares, then each dataset argument, with the hash its dataset was
 * pinned at, in parameter order, so an answer can be reproduced and a stale
 * one noticed. An input that is an index of a record names the record, the
 * index and the hash the record was pinned at, which is the hash its other
 * inputs of that record name: they are read at one state. An input of a record
 * the call drafted, the record or an index of it, names the drafted state's
 * hash: a state no commit names, which the record itself never stands at. A
 * dataset argument naming that record names the state the drafts were laid
 * over, the one the drafted record's commit names, so a function handed one
 * reads the record before and after the edit. It is empty for a call of a
 * function with no inputs and value arguments only, and for an `invalid`
 * result.
 *
 * `drafts` names each record the call drafted, once, in the order its drafts
 * first name them, with the commit it stood at
 * ({@link FunctionDraftedType}). It is empty for a call that passed no draft,
 * for an `invalid` result, and for a one-shot or a split call, which take
 * none.
 */
export const ExecuteResultType = StructType({
  outcome: VariantType({
    success:   StructType({ value: BlobType }),
    failed:    StructType({ exitCode: IntegerType }),
    invalid:   StructType({ diagnostics: ArrayType(DiagnosticType) }),
    too_large: StructType({ bytes: IntegerType, limit: IntegerType }),
    timed_out: StructType({ ms: IntegerType }),
    conflict:  FunctionDraftConflictType,
  }),
  stdout: StringType,
  stderr: StringType,
  stdoutTruncated: BooleanType,
  stderrTruncated: BooleanType,
  inputs: ArrayType(InputReadType),
  drafts: ArrayType(FunctionDraftedType),
  draftEnd: OptionType(FunctionDraftEndType),
});

/**
 * A call's argument: a beast2-encoded value, or a dataset of the workspace the
 * call runs in, resolved and pinned by its content hash at launch and named in
 * the result's `inputs`. A named function call and a one-shot take it alike.
 */
export const CallArgType = VariantType({
  value:   BlobType,
  dataset: TreePathType,
});

/**
 * A draft: a call of a record's mutation that is not committed. A function's
 * call passes a list of them, and reads the record with them laid over it, as
 * a Save of each would have left it; nothing is saved.
 *
 * It is not what the SDK exports as `MutationDraft`, which is a mutation's
 * declaration before `e3.record` builds it.
 *
 * @property record - The record's name, as the package declares it and as the
 *   function lists it in its `drafts`
 * @property mutation - The mutation's name on the record
 * @property args - The mutation's arguments, as a mutation call takes them
 *   ({@link MutationCallRequestType}): one beast2-encoded value per declared
 *   parameter, after the implicit current state
 */
export const FunctionDraftType = StructType({
  record:   StringType,
  mutation: StringType,
  args:     ArrayType(BlobType),
});

/**
 * Named function call. Positional args, one per argument the function takes
 * (its `argTypes`, never its inputs, which the server reads): a value, or a
 * dataset of the workspace ({@link CallArgType}). The package-scoped route has
 * no workspace to read a dataset from, and answers a dataset argument — or a
 * function with inputs — `invalid`; the workspace-scoped route pins it, as a
 * one-shot's is.
 *
 * `drafts` are the unsaved edits the call lays over the records it reads, in
 * order ({@link FunctionDraftType}): each of a record the function lists in
 * its `drafts`, else the call is `invalid`. A record's drafts run in the order
 * given, each over the state the one before it left. The package-scoped route
 * reads no workspace, and answers a call that passes any `invalid`.
 */
export const FunctionCallRequestType = StructType({
  args:   ArrayType(CallArgType),
  runner: OptionType(RunnerType),       // optional override; only the known runtimes
  limits: OptionType(ExecuteLimitsType),
  drafts: ArrayType(FunctionDraftType),
});

/**
 * A function signature, returned by `describe` so dynamic callers can encode
 * args.
 *
 * @property name - The function's name
 * @property inputs - What a call reads from the workspace it runs in, which
 *   the caller does not pass: each a dataset, or an index of a record
 *   (`FunctionInputType`); a function with any is called through a workspace
 * @property drafts - The records a call may pass drafts of, by name: each a
 *   record one of `inputs` reads; empty for a function that takes none
 * @property argTypes - The types of the arguments a caller passes
 * @property outputType - The result's type
 * @property runner - The runner its author named; `default` when they named none
 * @property runtime - What a call runs on here, by name, as
 *   {@link TaskDetailsType} says a task's
 */
export const FunctionSignatureType = StructType({
  name:       StringType,
  inputs:     ArrayType(FunctionInputType),
  drafts:     ArrayType(StringType),
  argTypes:   ArrayType(EastTypeType),
  outputType: EastTypeType,
  runner:     ProgramRunnerType,
  runtime:    StringType,
});

/**
 * One-shot execution request: run an anonymous function whose IR is supplied
 * at call time, optionally bound to existing workspace datasets. Run within
 * one request (`POST …/one-shot`), its result is returned inline and nothing
 * is kept. Started (`POST …/one-shot/calls`), it is a kept call as a named
 * function's is: filed, run outside the request, polled to its end, and kept
 * for its lifetime with no function named ({@link FunctionCallType}).
 *
 * SECURITY: one-shot evaluates a caller-supplied IR. One that is platform-free
 * — a stock runtime given no platform package, and a body that calls no
 * platform function — only computes over its arguments, and a caller who may
 * read the workspace may run it. Any other is code with the server's
 * authority, which only an elevated grant runs (e3-core `oneShotExecute`).
 */
export const OneShotRequestType = StructType({
  bodyIr: BlobType,                       // anonymous EastIR, not deployed
  args:   ArrayType(CallArgType),         // each arg: an inline value OR a live dataset, pinned at launch
  runner: RunnerType,
  limits: OptionType(ExecuteLimitsType),
});

/**
 * A split call's argument: a workspace dataset, pinned by its hash at launch;
 * a stored object by its hash, such as an earlier split call's output, which
 * chains a plan's stages; or a value.
 */
export const SplitCallArgType = VariantType({
  dataset: TreePathType,
  object:  StringType,
  value:   BlobType,
});

/**
 * A split call: a caller's program run over a dataset's pieces as a job, as e3
 * runs an index build, and the pieces' outputs assembled by an output kind.
 *
 * `bodyIr` is the program each piece runs, which emits into its trailing
 * parameter. At least one argument is partitioned, as a task input's
 * `e3.partition` is: the pieces are cut over the partitioned argument that
 * weighs the most, of those the program goes over, the others partitioned are
 * cut at the same keys, and one not partitioned reaches every piece whole.
 * `output` is how the pieces'
 * outputs combine, as a task's output kinds do, with its programs and its zero
 * inline. `then`, when given, runs once over the assembled output and then the
 * arguments not partitioned, in their order, and its value is the call's. The
 * partitioned arguments are the pieces' to read: `then` reads what the pieces
 * made. A `then` that takes any other count is `invalid`, and nothing runs. A
 * plan that needs a partitioned dataset again after the combine runs another
 * split call over it, given this call's output as an `object` argument.
 *
 * `first` (#1110) is an `array` whose call stops once it has its first `limit`
 * elements, at least 1: the body emits as an array's does, and the value is an
 * Array of the first `limit` elements in input order, or of every element when
 * there are fewer. Its pieces run in input order, a few at a time, and once the
 * pieces finished from the first hold `limit` elements no piece after them
 * starts. Its pieces are an `array` call's, so the two share them in the
 * cache. `then` is given the first `limit` elements as its output.
 *
 * SECURITY: a caller whose one-shot grant is `platform_free` may launch one
 * only when it is platform-free: a stock runtime given no platform package,
 * and none of `bodyIr`, `then`, `merge` or `combine` calling a platform
 * function (e3-core `splitCallPlatformUse`).
 */
export const SplitCallRequestType = StructType({
  bodyIr: BlobType,
  args:   ArrayType(StructType({
    arg:       SplitCallArgType,
    partition: OptionType(TaskPartitionType),
  })),
  output: VariantType({
    array: NullType,
    dict:  StructType({ merge: OptionType(BlobType) }),
    first: StructType({ limit: IntegerType }),
    fold:  StructType({ combine: BlobType, zero: BlobType }),
    set:   NullType,
  }),
  then:   OptionType(BlobType),
  runner: RunnerType,
  limits: OptionType(ExecuteLimitsType),
});

/**
 * How far a split call's job has got: the stage its units are in — the pieces
 * (`partition`), a merge of a set's or a dict's outputs, or a fold's partials
 * combined — and how many of the stage's units have finished.
 */
export const SplitCallProgressType = StructType({
  phase: VariantType({ combine: NullType, merge: NullType, partition: NullType }),
  done:  IntegerType,
  units: IntegerType,
});

/**
 * What a split call's pieces would be, which an explain's job plans and runs
 * nothing for: the piece count, the argument they are cut over, by its
 * position, and what that argument weighs in the store, in bytes.
 */
export const SplitCallPlanType = StructType({
  pieces: IntegerType,
  over:   IntegerType,
  bytes:  IntegerType,
});

/**
 * How a finished split call ran: how many pieces its input was cut into; the
 * units this job ran, pieces and merges, and those the execution cache served
 * it; and the highest peak resident memory a unit reached, in bytes, as the
 * task's execution records it — for a call the cache served too. A call the
 * cache served whole consulted no unit: it ran 0, and was served 0. `then`'s
 * run is no unit.
 */
export const SplitCallReportType = StructType({
  pieces:    IntegerType,
  ran:       IntegerType,
  cached:    IntegerType,
  peakBytes: OptionType(IntegerType),
});

/**
 * A split call's status, as its poll answers it.
 *
 * - `processing`: the job runs, and how far it has got once it has said
 * - `completed`: the call's result, and the assembled output's hash once the
 *   pieces ran — what a caller reads through the object route when the result
 *   is `too_large`, or passes on as the next call's `object` argument; and how
 *   it ran ({@link SplitCallReportType}), `none` for a call found wrong, which
 *   ran nothing. An explain found wrong ends here too, `invalid`
 * - `planned`: an explain's answer, the pieces the call's run would cut, which
 *   its job planned and ran no unit for; a run plans them again, and finds the
 *   pieces it stored
 * - `failed`: why e3 could not run it
 * - `cancelled`: the call was cancelled before it ended, and its units
 *   stopped; the units that finished are cached, so a relaunch is served them
 */
export const SplitCallStatusType = VariantType({
  processing: OptionType(SplitCallProgressType),
  completed:  StructType({ result: ExecuteResultType, output: OptionType(StringType), report: OptionType(SplitCallReportType) }),
  planned:    SplitCallPlanType,
  failed:     StructType({ message: StringType }),
  cancelled:  NullType,
});

// =============================================================================
// Function calls: started, polled, cancelled, and kept for a lifetime
// =============================================================================
// A call of a named function through a workspace is filed, run on compute
// that outlives the request, and kept once it ends: its arguments, the
// versions of the inputs it read, its value and its log tails, until the
// lifetime its end gives it (east-workspace#1554). A one-shot started as a
// call is kept the same way, naming no function: its program is its caller's.
// A kept call names its values by hash, so it stays small whatever the call
// weighs.

/**
 * A kept call's state.
 *
 * - `running`: it has not ended
 * - `succeeded`: it returned, and `value` is the object its value was stored as
 * - `failed`: its runner exited non-zero (see its stderr), or a draft's
 *   mutation failed before its body ran, which its `draftEnd` names
 * - `invalid`: it was refused before it ran: a wrong arity, a runner the
 *   caller may not name, an input with no value, a draft the function does not
 *   take or one its record's mutation does not
 * - `too_large`: its value was over its `maxResultBytes`, and was not kept
 * - `timed_out`: it ran past its timeout, and was stopped, its body or a
 *   draft's mutation before it
 * - `cancelled`: it was asked to stop, by `by` (`none` without an identity),
 *   and was stopped
 * - `lost`: e3 could not run it, or lost it: its host stopped before it ended
 * - `conflict`: a draft it passed no longer fits its record, and its
 *   function's body did not run ({@link FunctionDraftConflictType})
 */
export const FunctionCallStateType = VariantType({
  cancelled: StructType({ by: OptionType(StringType) }),
  conflict:  FunctionDraftConflictType,
  failed:    StructType({ exitCode: IntegerType }),
  invalid:   StructType({ diagnostics: ArrayType(DiagnosticType) }),
  lost:      StructType({ message: StringType }),
  running:   NullType,
  succeeded: StructType({ value: StringType }),
  timed_out: StructType({ ms: IntegerType }),
  too_large: StructType({ bytes: IntegerType, limit: IntegerType }),
});

/**
 * A kept call's argument: a value, by the object it was stored as through the
 * store's door; or a dataset of the workspace, by its path and the hash it was
 * pinned at.
 */
export const FunctionCallArgType = VariantType({
  dataset: StructType({ path: TreePathType, hash: StringType }),
  value:   StringType,
});

/**
 * A kept call's draft: the draft its caller passed ({@link FunctionDraftType}),
 * its arguments held by their object as the call's own are. The commit each
 * drafted record stood at is a record's, not a draft's: the call's result
 * names it once for each record ({@link FunctionDraftedType}).
 *
 * @property record - The record's name
 * @property mutation - The mutation's name on the record
 * @property args - The object the arguments' tuple was stored as, an Array of
 *   Blobs, as a record's commit holds its mutation's; `none` for a mutation
 *   that takes none
 */
export const FunctionCallDraftType = StructType({
  record:   StringType,
  mutation: StringType,
  args:     OptionType(StringType),
});

/**
 * A kept call, as a workspace's list of calls shows it.
 *
 * @property id - The call's id, a UUIDv7, so ids order as the calls started
 * @property function - The function's name in the deployed package; `none`
 *   for a one-shot call, whose program its caller sent
 * @property caller - Who made the call, as the host's auth names them; `none`
 *   for a server without auth
 * @property startedAt - When it was filed
 * @property endedAt - When it ended; `none` while it runs
 * @property state - How it stands, or how it ended
 */
export const FunctionCallSummaryType = StructType({
  id:        StringType,
  function:  OptionType(StringType),
  caller:    OptionType(StringType),
  startedAt: DateTimeType,
  endedAt:   OptionType(DateTimeType),
  state:     FunctionCallStateType,
});

/**
 * A kept call, whole: a {@link FunctionCallSummaryType}'s fields, and what the
 * call ran, took, read and wrote.
 *
 * @property package - The package it ran from, as deployed when it started;
 *   `none` for a one-shot call, which runs no package's function
 * @property args - Its arguments, in order: values by their objects, datasets
 *   by the hashes they were pinned at
 * @property inputs - The function's own inputs ({@link InputReadType}), each
 *   by its path — with the index's name, for an index of a record — and the
 *   hash its dataset was pinned at, in the order the function declares them.
 *   An input of a record the call drafts, the record or an index of it, names
 *   the state the record held as the call started, and, once its drafts are
 *   laid, the drafted state
 * @property drafts - The drafts it passed, in order; none for a call that
 *   passed none, and for one refused as it started, which keeps no argument
 *   either. Its result names the commit each drafted record stood at
 * @property draftEnd - How its drafts ended it before its function ran
 *   ({@link FunctionDraftEndType}); `none` while it runs, and for a call they
 *   did not end
 * @property limits - The limits it ran under
 * @property expiresAt - When it is forgotten: its lifetime's end, which its
 *   end sets. A running call's is past its deadline by a grace and then a
 *   failure's lifetime, so one whose host stopped is still kept when a read
 *   past the grace records it `lost`
 * @property stdout - The tail of its stdout
 * @property stderr - The tail of its stderr
 * @property stdoutTruncated - Whether `stdout` holds less than all of it
 * @property stderrTruncated - Whether `stderr` holds less than all of it
 */
export const FunctionCallType = StructType({
  id:              StringType,
  function:        OptionType(StringType),
  caller:          OptionType(StringType),
  startedAt:       DateTimeType,
  endedAt:         OptionType(DateTimeType),
  state:           FunctionCallStateType,
  package:         OptionType(StructType({ name: StringType, version: StringType })),
  args:            ArrayType(FunctionCallArgType),
  inputs:          ArrayType(InputReadType),
  drafts:          ArrayType(FunctionCallDraftType),
  draftEnd:        OptionType(FunctionDraftEndType),
  limits:          StructType({ timeoutMs: IntegerType, maxResultBytes: IntegerType, maxLogBytes: IntegerType }),
  expiresAt:       DateTimeType,
  stdout:          StringType,
  stderr:          StringType,
  stdoutTruncated: BooleanType,
  stderrTruncated: BooleanType,
});

/**
 * A call's status, as its caller polls it.
 *
 * - `running`: it has not ended; poll again
 * - `completed`: its result, as a sync call answers it, its value inline up to
 *   its `maxResultBytes`
 * - `cancelled`: it was asked to stop, by `by`, and was stopped
 * - `lost`: e3 could not run it, or lost it, and why
 */
export const FunctionCallStatusType = VariantType({
  cancelled: StructType({ by: OptionType(StringType) }),
  completed: ExecuteResultType,
  lost:      StructType({ message: StringType }),
  running:   NullType,
});

/**
 * What a call's start answers: its id, and how it stood when the start
 * stopped waiting for it, which is `completed` for a call that ended within
 * the wait.
 */
export const FunctionCallAnswerType = StructType({
  id:     StringType,
  status: FunctionCallStatusType,
});

/**
 * A page of a workspace's kept calls, newest first.
 *
 * @property calls - The calls on the page
 * @property next - The cursor of the next page, which a request passes as
 *   `before`; `none` on the last page
 */
export const FunctionCallPageType = StructType({
  calls: ArrayType(FunctionCallSummaryType),
  next:  OptionType(StringType),
});

/** The calls a page of a workspace's calls holds when its request names no `limit`. */
export const FUNCTION_CALLS_PAGE_DEFAULT = 50;

/**
 * The most calls a page holds ({@link FunctionCallPageType}): a request naming
 * a larger `limit` is served this many, so a page stays within what a host's
 * response may hold.
 */
export const FUNCTION_CALLS_PAGE_MAX = 200;

/**
 * A record mutation call. Positional args (after the implicit current state),
 * one beast2-encoded value per declared parameter.
 *
 * Of the limits, `timeoutMs` bounds each run of the mutation's program, and
 * `maxLogBytes` is the most of the launch's stderr log, in bytes, a failure
 * returns: its tail. An error of the launch's own, which comes before it, is
 * returned whole. `maxResultBytes` does not apply: a mutation's output is
 * stored as segments and never read whole.
 */
export const MutationCallRequestType = StructType({
  args:   ArrayType(BlobType),
  actor:  OptionType(StringType),       // caller identity; the server may override from auth
  limits: OptionType(ExecuteLimitsType),
});

/** How long a page waits for the answer to a request with its Saves, and sends one again while others are first, in ms: the time of one Save, which may run for 60 s and may be written for 30. */
export const RECORD_PAGE_WAIT_MS = 90_000;

/** Saves of one record, in the order they were made, and in front of them the question what became of earlier ones. */
export const MutationsRequestType = StructType({
  /** What became of these? By their page, their numbers, and what it had heard before it first sent them. */
  asks:   ArrayType(StructType({ page: StringType, since: RecordHeardType, first: IntegerType, last: IntegerType })),
  /** Whether what is asked about and is not in yet never will be. */
  close:  BooleanType,
  /** The page these Saves are numbered by, and the first's number; none for a caller that sends each once and asks about none. */
  from:   OptionType(StructType({ page: StringType, since: RecordHeardType, first: IntegerType })),
  saves:  ArrayType(StructType({ mutation: StringType, args: ArrayType(BlobType) })),
  actor:  OptionType(StringType),
  limits: OptionType(ExecuteLimitsType),
});

/**
 * The terminal result of a mutation call. Only `committed` wrote anything.
 *
 * - `committed`: it is in, and the hashes name a commit and a state that hold
 *   it: its own, or, where the page had to ask what became of it, the newest
 *   the record has, which may be somebody else's
 * - `invalid`: record/mutation lookup or arity error; nothing ran
 * - `failed`: the mutation's program failed (incl. a body's `$.error`; see stderr)
 * - `timed_out`: the program exceeded its time budget
 * - `conflict`: the compare-and-swap lost the race `attempts` times, or the
 *   write disagreed with the state it landed on — then `detail` names the key,
 *   and resubmitting the same write cannot help
 */
export const MutationResultType = StructType({
  outcome: VariantType({
    committed: StructType({ commitHash: StringType, stateHash: StringType }),
    invalid:   StructType({ message: StringType }),
    failed:    StructType({ exitCode: IntegerType, stderr: StringType }),
    timed_out: StructType({ ms: IntegerType, stderr: StringType }),
    conflict:  StructType({ attempts: IntegerType, detail: OptionType(StringType) }),
  }),
});

/** What became of one Save, as the record says it. Only `committed` is in; of `unknown` the record has forgotten too much to say. */
export const SaveOutcomeType = VariantType({
  ...MutationResultType.fields.outcome.cases,
  not_saved: NullType,
  unknown:   NullType,
});

/**
 * Why a Save is not in that nobody refused, as far as the page was told.
 *
 * - `no_connection`: the server was not reached, or did not answer
 * - `no_reason`: the page before this one sent it, and the record says only that it is not in: it may have refused it
 * - `others_first`: others wrote first at every try
 * - `page_left`: the page was left before it could be sent
 * - `server_failed`: an error stopped it
 * - `signed_out`: nobody is signed in
 */
export const NotSavedType = VariantType({
  no_connection: NullType,
  no_reason:     NullType,
  others_first:  NullType,
  page_left:     NullType,
  server_failed: NullType,
  signed_out:    NullType,
});

/** What became of a Save, as its caller is told. `not_saved`: it is not in, and never will be. `unknown`: whether it is in can't be known any more. */
export const SaveEndType = VariantType({
  ...MutationResultType.fields.outcome.cases,
  not_saved: NotSavedType,
  unknown:   NullType,
});

/** What became of the first of each, in order. What is left out is not in yet, unless `error` ended it. `requestBytes`: the largest request this server takes. A request with neither asks for that, and for `heard`. */
export const MutationsResultType = StructType({
  heard: RecordHeardType,
  requestBytes: IntegerType,
  asks: ArrayType(ArrayType(SaveOutcomeType)),
  saves: ArrayType(SaveOutcomeType),
  error: OptionType(ErrorType),
});

/**
 * When a record applied one step of its migration chain.
 *
 * @property at - When the step was applied: the time of the deploy that
 *   applied it; `none` for a step a record applied before e3 kept the time
 * @property commit - The commit that applied it: its `$migrate:<name>` commit,
 *   or the `$init` or `$reset` commit that counted the chain applied; `none`
 *   once a compaction has cut it from the chain, or for a step a record applied
 *   before e3 kept it
 */
export const RecordMigrationAppliedType = StructType({
  at:     OptionType(DateTimeType),
  commit: OptionType(StringType),
});

/**
 * One source of a composite record, surfaced by `recordDescribe`.
 *
 * @property name - Source name (matching its case in the composite `Variant` key)
 * @property keyType - The per-source key type `K_s`
 * @property external - `true` for external load sources, `false` for solution mutation sources
 * @property feed - Upstream dataflow dataset path for fed load sources; `none` for manual loads or solution sources
 */
export const RecordSourceSignatureType = StructType({
  name:         StringType,
  keyType:      EastTypeType,
  external:     BooleanType,
  feed:         OptionType(TreePathType),
  deliveryType: OptionType(EastTypeType),
});

/**
 * A record's callable surface, returned by `describe` so dynamic callers can
 * encode mutation arguments and read through its indexes, and a console can
 * show the record whole without reading its history. The mutation `argTypes`
 * are the EXTRA parameters after the implicit current state.
 */
export const RecordSignatureType = StructType({
  name: StringType,
  mutations: ArrayType(StructType({
    name:     StringType,
    argTypes: ArrayType(EastTypeType),
    /** The write form — `reduce`, `edit` or `patch` — which says what the
     *  arguments MEAN: a `patch` mutation's one argument is a
     *  `PatchType(State)`, not a value of the record's own type. */
    form:     StringType,
  })),
  /** The indexes the record declares. A page read through one is decoded by
   *  `indexWindowType(K, keyType, valueType, V)` over the record's
   *  `Dict<K, V>` — a summary's by `indexWindowType(Null, keyType, valueType,
   *  V)`, its entries naming no row — and a key search through one takes a
   *  `keyType` key. */
  indexes: ArrayType(StructType({
    name:      StringType,
    /** The index key's type. */
    keyType:   EastTypeType,
    /** The covering projection's type: `Null` when the index projects
     *  nothing, and a read joins the rows instead; a summary's totals,
     *  `{ count, ms }`. */
    valueType: EastTypeType,
    /** Whether a row may hold several index keys. */
    multi:     BooleanType,
    /** Whether it is a summary (#1039): each entry stands for every row of
     *  its key, its `k` Null and its value the totals, so a read through it
     *  is never joined. */
    summary:   BooleanType,
    /** Whether the record's head state holds the index, built under the
     *  declaration the deployed package carries. A deploy, a reindex and a
     *  system commit build what the state lacks; a read through an index the
     *  state holds no build of answers `index_not_found`. */
    built:     BooleanType,
  })),
  /** The migration chain the record declares, in order. A deployed record
   *  has applied every step, since a deploy migrates it or is refused. */
  migrations: ArrayType(StructType({
    name:    StringType,
    /** The step's form — `value`, `rows` or `rekey` — which says what it
     *  runs over: the whole state, its rows, or its rows under new keys. */
    form:    StringType,
    /** The record's type before the step. */
    from:    EastTypeType,
    /** The record's type after it. */
    to:      EastTypeType,
    /** When the record applied the step, and the commit that did; `none`
     *  when it has not applied it. */
    applied: OptionType(RecordMigrationAppliedType),
  })),
  /** Declared sources for a composite record (canonical ascending order by
   *  name); empty for a plain single-source record. */
  sources: ArrayType(RecordSourceSignatureType),
});

/** One commit in a record's history (its hash plus the commit fields). */
export const RecordCommitInfoType = StructType({
  hash:     StringType,
  parent:   OptionType(StringType),
  state:    StringType,
  mutation: StringType,
  actor:    StringType,
  at:       DateTimeType,
  /** The delta this commit applied, when it wrote one — so history shows WHAT
   *  changed without diffing two states. */
  delta:    OptionType(StringType),
});

/**
 * One argument of a record's commit, as the history previews it.
 *
 * @property type - The argument's own East type, as its encoding carries it
 * @property bytes - Its encoded size
 * @property text - Its value printed as East text, cut at
 *   {@link RECORD_ARG_TEXT_CHARS} characters; empty for an argument over
 *   {@link RECORD_ARG_TEXT_BYTES}, which is not printed, and for one that
 *   cannot be
 * @property truncated - Whether `text` holds less than the whole value
 */
export const RecordArgPreviewType = StructType({
  type:      EastTypeType,
  bytes:     IntegerType,
  text:      StringType,
  truncated: BooleanType,
});

/**
 * A record commit's arguments, as the history previews them.
 *
 * @property hash - The arguments' object, which the objects route serves
 *   whole: a beast2 `Array<Blob>` of the encoded arguments, in order
 * @property bytes - The object's size
 * @property values - Each argument's preview, in order; empty when the object
 *   is over {@link RECORD_ARGS_READ_BYTES}, which the history does not read,
 *   or holds arguments that are not East values, as a system commit may
 *   record its caller's
 */
export const RecordCommitArgsType = StructType({
  hash:   StringType,
  bytes:  IntegerType,
  values: ArrayType(RecordArgPreviewType),
});

/**
 * One commit in a record's history, as the history route answers it: a
 * {@link RecordCommitInfoType}'s fields, and a preview of its arguments, so a
 * history says what a commit set as well as which mutation ran.
 * `RecordCommitInfoType` stays without them: e3-ui's record binding and the
 * pages built on it carry it in their East types.
 */
export const RecordHistoryCommitType = StructType({
  hash:     StringType,
  parent:   OptionType(StringType),
  state:    StringType,
  mutation: StringType,
  actor:    StringType,
  at:       DateTimeType,
  /** The delta this commit applied, when it wrote one. */
  delta:    OptionType(StringType),
  /** The commit's arguments, previewed; `none` for a commit with none. */
  args:     OptionType(RecordCommitArgsType),
});

/** A page of a record's commit history, newest first. */
export const RecordHistoryResultType = StructType({
  commits: ArrayType(RecordHistoryCommitType),
});

/** The characters of an argument's East text a history preview keeps. */
export const RECORD_ARG_TEXT_CHARS = 256;

/** The encoded size, in bytes, past which a history preview prints no text
 *  of an argument, only its type and size. */
export const RECORD_ARG_TEXT_BYTES = 64 * 1024;

/** The size, in bytes, past which a history reads no commit's arguments'
 *  object, and previews none of them: a page reads at most this much of
 *  arguments per commit, however large a patch is. */
export const RECORD_ARGS_READ_BYTES = 1024 * 1024;

// =============================================================================
// Value type aliases
// =============================================================================

export type Error = ValueTypeOf<typeof ErrorType>;
export type RepositoryStatus = ValueTypeOf<typeof RepositoryStatusType>;
export type GcRequest = ValueTypeOf<typeof GcRequestType>;
export type GcResult = ValueTypeOf<typeof GcResultType>;
export type AsyncOperationStatus = ValueTypeOf<typeof AsyncOperationStatusType>;
export type GcStartResult = ValueTypeOf<typeof GcStartResultType>;
export type GcStatusResult = ValueTypeOf<typeof GcStatusResultType>;
export type RepositoryRemoval = ValueTypeOf<typeof RepositoryRemovalType>;
export type PackageListItem = ValueTypeOf<typeof PackageListItemType>;
export type PackageInfo = ValueTypeOf<typeof PackageInfoType>;
export type PackageDetails = ValueTypeOf<typeof PackageDetailsType>;
export type WorkspaceInfo = ValueTypeOf<typeof WorkspaceInfoType>;
export type WorkspaceCreateRequest = ValueTypeOf<typeof WorkspaceCreateRequestType>;
export type WorkspaceCopyRequest = ValueTypeOf<typeof WorkspaceCopyRequestType>;
export type WorkspaceDeployRequest = ValueTypeOf<typeof WorkspaceDeployRequestType>;
/** A {@link SchemaPolicyType} by its name, as a deploy's options take it. */
export type SchemaPolicy = ValueTypeOf<typeof SchemaPolicyType>['type'];
/** An {@link InputPolicyType} by its name, as a deploy's options take it. */
export type InputPolicy = ValueTypeOf<typeof InputPolicyType>['type'];
export type RecordPlan = ValueTypeOf<typeof RecordPlanType>;
export type RecordIndexPlan = ValueTypeOf<typeof RecordIndexPlanType>;
export type InputPlan = ValueTypeOf<typeof InputPlanType>;
export type RecordDeployStep = ValueTypeOf<typeof RecordDeployStepType>;
export type RecordDeployState = ValueTypeOf<typeof RecordDeployStateType>;
export type DeployProgress = ValueTypeOf<typeof DeployProgressType>;
export type WorkspaceDeployResult = ValueTypeOf<typeof WorkspaceDeployResultType>;
export type WorkspaceDeployProgress = ValueTypeOf<typeof WorkspaceDeployProgressType>;
export type WorkspaceDeployStatus = ValueTypeOf<typeof WorkspaceDeployStatusType>;
export type DatasetStatus = ValueTypeOf<typeof DatasetStatusType>;
export type TaskStatus = ValueTypeOf<typeof TaskStatusType>;
export type DatasetStatusInfo = ValueTypeOf<typeof DatasetStatusInfoType>;
export type TaskStatusInfo = ValueTypeOf<typeof TaskStatusInfoType>;
export type WorkspaceStatusSummary = ValueTypeOf<typeof WorkspaceStatusSummaryType>;
export type WorkspaceStatusResult = ValueTypeOf<typeof WorkspaceStatusResultType>;
export type TaskListItem = ValueTypeOf<typeof TaskListItemType>;
export type TaskDetails = ValueTypeOf<typeof TaskDetailsType>;
export type DataflowRequest = ValueTypeOf<typeof DataflowRequestType>;
export type DataflowStartResult = ValueTypeOf<typeof DataflowStartResultType>;
export type LogChunk = ValueTypeOf<typeof LogChunkType>;
export type TaskLogChunk = ValueTypeOf<typeof TaskLogChunkType>;
export type TaskExecutionResult = ValueTypeOf<typeof TaskExecutionResultType>;
export type DataflowResult = ValueTypeOf<typeof DataflowResultType>;
export type DataflowEvent = ValueTypeOf<typeof DataflowEventType>;
export type ApiExecutionStatus = ValueTypeOf<typeof ApiExecutionStatusType>;
export type DataflowExecutionSummary = ValueTypeOf<typeof DataflowExecutionSummaryType>;
export type DataflowBudget = ValueTypeOf<typeof DataflowBudgetType>;
export type UnitWait = ValueTypeOf<typeof UnitWaitType>;
export type SplitProgress = ValueTypeOf<typeof SplitProgressType>;
export type LoopProgress = ValueTypeOf<typeof LoopProgressType>;
export type ApiDataflowExecutionState = ValueTypeOf<typeof ApiDataflowExecutionStateType>;
export type ExecutionHistoryStatus = ValueTypeOf<typeof ExecutionHistoryStatusType>;
export type ExecutionListItem = ValueTypeOf<typeof ExecutionListItemType>;
export type TreeKind = ValueTypeOf<typeof TreeKindType>;
export type ListEntry = ValueTypeOf<typeof ListEntryType>;
export type DatasetStatusDetail = ValueTypeOf<typeof DatasetStatusDetailType>;
export type ExecuteLimits = ValueTypeOf<typeof ExecuteLimitsType>;
export type Diagnostic = ValueTypeOf<typeof DiagnosticType>;
export type ExecuteResult = ValueTypeOf<typeof ExecuteResultType>;
export type InputRead = ValueTypeOf<typeof InputReadType>;
export type CallArg = ValueTypeOf<typeof CallArgType>;
export type FunctionDraft = ValueTypeOf<typeof FunctionDraftType>;
export type FunctionDraftConflict = ValueTypeOf<typeof FunctionDraftConflictType>;
export type FunctionDrafted = ValueTypeOf<typeof FunctionDraftedType>;
export type FunctionDraftFailure = ValueTypeOf<typeof FunctionDraftFailureType>;
export type FunctionDraftEnd = ValueTypeOf<typeof FunctionDraftEndType>;
export type FunctionCallRequest = ValueTypeOf<typeof FunctionCallRequestType>;
export type FunctionSignature = ValueTypeOf<typeof FunctionSignatureType>;
export type OneShotRequest = ValueTypeOf<typeof OneShotRequestType>;
export type SplitCallArg = ValueTypeOf<typeof SplitCallArgType>;
export type SplitCallRequest = ValueTypeOf<typeof SplitCallRequestType>;
export type SplitCallProgress = ValueTypeOf<typeof SplitCallProgressType>;
export type SplitCallStatus = ValueTypeOf<typeof SplitCallStatusType>;
export type SplitCallPlan = ValueTypeOf<typeof SplitCallPlanType>;
export type FunctionCallState = ValueTypeOf<typeof FunctionCallStateType>;
export type FunctionCallArg = ValueTypeOf<typeof FunctionCallArgType>;
export type FunctionCallDraft = ValueTypeOf<typeof FunctionCallDraftType>;
export type FunctionCallSummary = ValueTypeOf<typeof FunctionCallSummaryType>;
export type FunctionCall = ValueTypeOf<typeof FunctionCallType>;
export type FunctionCallStatus = ValueTypeOf<typeof FunctionCallStatusType>;
export type FunctionCallAnswer = ValueTypeOf<typeof FunctionCallAnswerType>;
export type FunctionCallPage = ValueTypeOf<typeof FunctionCallPageType>;
export type SplitCallReport = ValueTypeOf<typeof SplitCallReportType>;
export type MutationsRequest = ValueTypeOf<typeof MutationsRequestType>;
export type MutationsResult = ValueTypeOf<typeof MutationsResultType>;
export type RecordHeard = ValueTypeOf<typeof RecordHeardType>;
export type SaveOutcome = ValueTypeOf<typeof SaveOutcomeType>;
export type NotSaved = ValueTypeOf<typeof NotSavedType>;
export type SaveEnd = ValueTypeOf<typeof SaveEndType>;
export type MutationCallRequest = ValueTypeOf<typeof MutationCallRequestType>;
export type MutationResult = ValueTypeOf<typeof MutationResultType>;
export type RecordMigrationApplied = ValueTypeOf<typeof RecordMigrationAppliedType>;
export type RecordSourceSignature = ValueTypeOf<typeof RecordSourceSignatureType>;
export type RecordSignature = ValueTypeOf<typeof RecordSignatureType>;
export type RecordCommitInfo = ValueTypeOf<typeof RecordCommitInfoType>;
export type RecordArgPreview = ValueTypeOf<typeof RecordArgPreviewType>;
export type RecordCommitArgs = ValueTypeOf<typeof RecordCommitArgsType>;
export type RecordHistoryCommit = ValueTypeOf<typeof RecordHistoryCommitType>;
/** Request body for enqueueing a manual composite-record load. */
export const RecordLoadRequestType = StructType({
  deliveryHash: StringType,
  actor:        OptionType(StringType),
  force:        BooleanType,
  verbose:      BooleanType,
});

/** Summary of a manual composite-record load job for listing/polling. */
export const RecordLoadSummaryType = StructType({
  id:           StringType,
  workspace:    StringType,
  record:       StringType,
  source:       StringType,
  deliveryHash: StringType,
  actor:        StringType,
  state:        RecordLoadStateType,
  queuedAt:     DateTimeType,
  startedAt:    OptionType(DateTimeType),
  endedAt:      OptionType(DateTimeType),
});

/** Answer returned when submitting, polling, or cancelling a manual load. */
export const RecordLoadAnswerType = StructType({
  id:    StringType,
  state: RecordLoadStateType,
});

/** A page of a workspace's manual record load jobs, the last sent first.
 *  `next` is what the request for the page after gives as `before`, and says
 *  nothing else: absent on the last page. */
export const RecordLoadPageType = StructType({
  loads: ArrayType(RecordLoadSummaryType),
  next:  OptionType(StringType),
});

export type RecordHistoryResult = ValueTypeOf<typeof RecordHistoryResultType>;
export type RecordLoadRequest = ValueTypeOf<typeof RecordLoadRequestType>;
export type RecordLoadSummary = ValueTypeOf<typeof RecordLoadSummaryType>;
export type RecordLoadAnswer = ValueTypeOf<typeof RecordLoadAnswerType>;
export type RecordLoadPage = ValueTypeOf<typeof RecordLoadPageType>;
