/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * e3 Core - Programmatic API for e3 repository operations
 *
 * This package provides the filesystem-based business logic for e3,
 * similar to libgit2 for git. It has no UI dependencies and can be
 * used programmatically.
 *
 * This root entry is the portable entry (`@elaraai/e3-core/portable`,
 * `portable.ts`) — the same functions, classes and errors — and what needs
 * this machine: local storage, the local runner, the file state store, and the
 * forms of a few operations that read files or run tasks here
 * (`LocalOrchestrator`, `probeExecutionCache`, `executeSplitTask`,
 * `storeCollection`, `intakeDelivery`, `workspaceDeploy`), or read a zip from
 * a file here, or write one to a file or a Node stream (`openZip`,
 * `packageImport`, `packageZipOpen`, `packageExport`, `workspaceExport`,
 * `handleProcessImport`, `handleProcessExport`); and `computeHash`, which is
 * Node's own SHA-256 here, the portable entry's digest natively.
 */

// =============================================================================
// Storage and Execution Abstractions
// =============================================================================
// These interfaces enable e3-core to work against different backends:
// - Local filesystem (default, CLI and local dev)
// - AWS EFS (Lambda/Fargate cloud deployment)
// - S3 + DynamoDB (future optimization)

export * from './storage/index.js';
export * from './execution/index.js';

// How a log store cuts a window of a log, as every one does: at the longest
// prefix of its bytes that holds whole characters
export { completeUtf8Length } from './storage/utf8.js';

// =============================================================================
// Repository Operations (filesystem-based)
// =============================================================================
// These functions use repoPath directly. Future versions will also accept
// a StorageBackend for backend-agnostic operation.

// Repository management (local filesystem)
export {
  repoInit,
  repoFind,
  repoGet,
  type InitRepositoryResult,
} from './storage/local/repository.js';

// The repository record, and the upgrades an open applies, or a host's job a
// part at a time: every backend's
export {
  repositoryOpen,
  repositoryUpgradeStep,
  newRepositoryRecord,
  type RepositoryOpenOptions,
  type RepositoryUpgradeStepOptions,
  type RepositoryUpgradeStepResult,
} from './repository-record.js';

// What holds a repository: running work shared, and gc or an upgrade exclusive
export {
  TASKS_LOCK,
  withRunningWork,
  withRepositoryHeld,
  type RepositoryHoldOptions,
} from './running-work.js';

// Moving many objects at once
export {
  OBJECT_CONCURRENCY,
  TOUCH_BATCH,
  eachAtMost,
  readInOrder,
} from './concurrency.js';

// Garbage collection: holding the repository still, or beside running work in
// steps; and the re-reference of what a caller roots without writing it
export {
  repoGc,
  repoGcStep,
  GcStepType,
  collectAllRoots,
  gcObjectReaders,
  markReachable,
  touchReachable,
  sweepBatch,
  type GcOptions,
  type GcRetention,
  type GcResult,
  type GcStep,
  type GcStepOptions,
  type GcStepResult,
  type MarkReachableOptions,
  type TouchReachableOptions,
  type SweepBatchResult,
} from './gc.js';

// The roots gc marks from, read through a backend's ref stores: what a
// `RepoStore` serves its gc root scans from
export { packageRoots, workspaceRoots, executionRoots, callRoots, loadRoots, runStateRoots } from './gc-roots.js';

// The history gc keeps: which runs and executions, and the deletion of the rest
export {
  pruneHistory,
  DEFAULT_KEEP_RUNS,
  DEFAULT_KEEP_DAYS,
  type HistoryOptions,
  type HistoryResult,
} from './history.js';

// Object storage: an object's hash, by Node's own SHA-256 — the portable
// entry's digest, natively — and the form every store checks one has
export { computeHash } from './objects-node.js';
export { isObjectHash } from './objects.js';

// Local object storage functions (for backwards compatibility)
export {
  objectWrite,
  objectWriteStream,
  objectRead,
  objectExists,
} from './storage/local/LocalObjectStore.js';

export {
  objectPath,
  objectAbbrev,
  transferStagingDir,
  transferStagingPath,
  packageStagingPath,
  atomicWriteFile,
  renameWithRetry,
  // A file atomicWriteFile replaces, read in its turn; an unlink Windows
  // refuses a moment, tried again; and the errors it refuses with
  readReplacedFile,
  unlinkWithRetry,
  isTransientFsError,
} from './storage/local/localHelpers.js';

// An environment's layers composed where they run, by any rack agent, over
// the tier they were built over
export {
  ENVIRONMENT_LAYER_ROOT, NODE_TIER_LINKS, composeEnvironmentOverTier, environmentLinkInside, unpackEnvironmentLayer, type NodeTierLink,
} from './environment-layer-unpack.js';

// A local repository's kept environment layers: an environment installed for
// a rack's platform, packed as the layers the rack composes it from
export {
  ENVIRONMENT_PACKAGE_LAYER_BYTES,
  buildEnvironmentLayers,
  packEnvironmentLayers,
  readEnvironmentManifest,
  environmentLayersDir,
  environmentLayerPath,
  sweepEnvironmentLayers,
  type EnvironmentLayer,
  type PackedEnvironment,
  type EnvironmentLayerBuild,
  type BuildEnvironmentLayersOptions,
} from './storage/local/environment-layers.js';

// Package operations: a zip read from a file on this machine or a source, and
// written to a file or a Node stream; and the store's
export {
  packageImport,
  packageZipOpen,
  packageExport,
} from './package-files.js';
export {
  packageZipCheckpointWithin,
  packageRemove,
  packageList,
  packageGetLatestVersion,
  comparePackageVersions,
  packageResolve,
  packageRead,
  packageObjectRead,
  type PackageImportResult,
  type PackageImportOptions,
  type PackageZip,
  type PackageExportResult,
  type PackageExportOptions,
} from './packages.js';

// Zips read by ranges where they lie — a file on this machine among them — and
// written to a stream an entry at a time
export { openZip } from './package-files.js';
export {
  ZipWriter,
  ZipSourceError,
  iterateZipEntries,
  type ZipSource,
  type ZipEntry,
  type ZipReader,
  type ZipRecord,
  type ZipWritten,
} from './zip.js';

// Workspace operations: a deploy that reads its `file` sources here, and an
// export to a zip on this machine, beside the store's
export { workspaceDeploy, workspaceExport } from './workspace-files.js';
export {
  workspaceList,
  workspaceListStates,
  workspaceCreate,
  workspaceCopy,
  workspaceRemove,
  workspaceSweep,
  workspaceGetState,
  readStateOrThrow,
  workspaceGetPackage,
  workspaceLockStatus,
  workspaceDeploymentReads,
  type WorkspaceExportResult,
  type WorkspaceExportOptions,
  type WorkspaceCopyOptions,
  type WorkspaceRemoveOptions,
  type WorkspaceListed,
  type WorkspaceDeployOptions,
  type DeploySourceProgress,
} from './workspaces.js';

// A workspace as it is, in one stream: written out, and made from
export {
  workspaceBundleExport,
  workspaceBundleImport,
  BUNDLE_PIECE_BYTES,
  type WorkspaceBundleExportOptions,
  type WorkspaceBundleExportResult,
  type WorkspaceBundleImportResult,
  type WorkspaceBundleSource,
} from './workspace-bundle.js';

// Part of a workspace, cut to a list of tasks and described for a replica
export { selectionCut, type SelectionCut } from './sync/selection.js';
export { syncDescribe, descriptionRoots, type SyncDescribeOptions } from './sync/describe.js';
export { replicaCreate, withReadThrough, originObjects, type OriginObjects } from './sync/replica.js';
export {
  replicaRunOpen,
  type ReplicaRun,
  type ReplicaRunAnswer,
  type ReplicaRunAsk,
  type ReplicaRunGrant,
  type ReplicaRunOptions,
  type ReplicaRunOrigin,
} from './sync/replica-run.js';

// What a deploy decides for each record, index and input, and its policies for
// records and inputs: the wire types' values, which its callbacks and its job
// report alike
export type { SchemaPolicy, InputPolicy, RecordPlan, RecordIndexPlan, InputPlan } from '@elaraai/e3-types';
export { recordLoadPlanLine, type RecordLoadPlan } from './record-deploy.js';

// Record mutations and history (the write half of the CQRS pair)
export {
  recordMutate,
  MUTATION_BUDGET_HEADROOM_MS,
  MAX_RECORD_ACTOR_BYTES,
  recordHistory,
  recordCommitArgs,
  recordDescribe,
  recordSenders,
  recordCompact,
  recordReindex,
  recordSystemCommit,
  resolveRecordIndex,
  recordIndexNames,
  appliedMigrations,
  resolveRecord,
  recordOfPackage,
  recordLeafType,
  recordHead,
  recordDraftMutation,
  recordLayDraft,
  encodeMutationArgs,
  decodeMutationArgs,
  withSharedWorkspaceLock,
  recordAsked,
  type RecordRef,
  type RecordDraftLaid,
  type RecordSystemCommitOptions,
  type RecordSystemCommitTarget,
  type ResolvedRecord,
  type ResolvedRecordIndex,
  type ResolvedRecordIndexBase,
  type MutationOutcome,
  type RecordMutateOptions,
  type RecordCompactOptions,
  type RecordReindexOptions,
  type RecordMutateLimits,
  type RecordHistoryEntry,
  type RecordSignature,
} from './records.js';

// 3-tier streaming record integrity verification
export {
  verifyRecord,
  DEFAULT_VERIFY_HISTORY_LIMIT,
  type VerifyTier,
  type VerifyRecordOptions,
  type VerifyIssue,
  type VerifyRecordReport,
} from './record-verify.js';

// Tree and dataset operations (low-level, by hash)
export {
  treeRead,
  treeWrite,
  datasetRead,
  datasetWrite,
  workspaceResolveDataset,
  type DatasetLeaf,
  type WorkspaceGetDatasetStatusOptions,
  type TreeObject,
} from './trees.js';

// The opener door: how every reader reaches a stored collection dataset,
// whether it is a segment manifest or a bare segmented blob
export {
  DatasetSegments,
  readManifest,
  openDatasetObject,
  readDatasetChunks,
  readDatasetWhole,
  inputObject,
  taskInputRead,
  sourceInputNotHeld,
  readRecordStateObject,
  recordIndexManifests,
  type AnyRecordState,
} from './dataset-open.js';

// The store's door: the one way a collection reaches the object store, from a
// stored collection, chunks, elements, or a file or a directory on this machine
export {
  storeCollection,
  storeDatasetFile,
  type CollectionSource,
} from './store-collection-file.js';
export { storeDatasetBytes } from './store-collection.js';

// A mutation's delta: what it changed, and how applying one is refused
export {
  summarizeDelta,
  DeltaConflictError,
  ExternalSourceWriteError,
  type CompositeDeltaState,
  type CompositeDeltaResult,
  type DeltaArmSummary,
} from './record-apply.js';

// A mutation's delta, applied in the launch that ran its program: what every
// runner that does it shares
export { launchMutation, type MutationLaunch } from './record-launch.js';

// Composite record manifest operations (splicing, summary merge & reconciliation, flat splitting)
export {
  splicePrimaryManifest,
  mergeSummaryManifests,
  reconcileSummaryMerged,
  splitFlatManifestBySource,
  type SummaryMergeOutcome,
  type SummaryReconciled,
  type SummaryTotals,
} from './record-composite.js';

export { PLAIN_SOURCE, plainState, readRecordState, writeRecordState, type RecordIndexRefs, type RecordStateRefs } from './record-state.js';

// Composite record external load engine: by a load's delta, or by its rows written anew
export {
  recordLoad,
  recordAdvanceLoadFeed,
  loadSourceMode,
  recordSourceMode,
  buildLoadStage1TaskObject,
  buildLoadDeltaTaskObject,
  resolveLoadStage1Task,
  resolveLoadDeltaTask,
  SMALL_DELIVERY_MAX_ROWS,
  DEFAULT_RECORD_LOAD_KEEP,
  resolveManualSourceDeliveryType,
  recordLoadSubmit,
  recordLoadLanded,
  recordLoadSettle,
  recordLoadToSummary,
  recordLoadOutcomeToState,
  type LoadDeltaTask,
  type RecordLoadOptions,
  type RecordLoadOutcome,
  type RecordLoadSubmitOptions,
} from './record-load.js';

// What a composite record's ref says each of its load sources was last given,
// and whether a run gives a source a delivery
export {
  LOAD_PENDING_SLOT,
  loadSourceSlot,
  loadCommitSlot,
  loadFeedSlot,
  loadAsOfSlot,
  loadExecutionSlot,
  loadIdSlot,
  encodeFeedSlot,
  decodeFeedSlot,
  pendingSourcesOf,
  pendingWithout,
  loadSlotOf,
  feedDelivery,
  deliveryLoaded,
  deliveryDue,
  type LoadMode,
  type LoadSlotField,
} from './record-load-slots.js';

// Composite records repository upgrade gate
export { COMPOSITE_RECORDS_GATE, compositeRecordsGate } from './upgrades/composite-records-gate.js';
export { DATAFLOW_GRAPH_LOADS, dataflowGraphLoads } from './upgrades/dataflow-graph-loads.js';
export { COMPOSITE_LOAD_DELIVERIES, compositeLoadDeliveries } from './upgrades/composite-load-deliveries.js';
export { RECORD_LOAD_PLACES, recordLoadPlaces } from './upgrades/record-load-places.js';
export { TWO_PASS_PROGRAMS_GATE, twoPassProgramsGate } from './upgrades/two-pass-programs-gate.js';

// Taking an existing file into a workspace as a dataset value (#765), a
// delivery the store holds, or a value it holds as it is
export {
  datasetAdoptFile,
  objectAdoptFile,
  type DatasetAdoptOptions,
} from './dataset-adopt-file.js';
// And a stored value written out to a file, a segment or a range at a time
export { writeOutputFile, type WriteOutputFileOptions } from './storage/local/output-file.js';
export {
  installedFilesDigest, leftToTier, nodeTierHolds, pythonMinor, pythonSatisfies, readDistributionMetadata, readTierManifest, recordedSiteFiles,
  registryTarball, tierHolds, tierManifestDigest,
  type InstalledDistribution, type NodeTier, type PythonTier, type RecordedFile, type TierDistribution, type TierManifest, type TierPackage,
} from './tier-manifest.js';
export {
  datasetAdoptObject,
  datasetAdoptKnown,
  datasetSetStored,
  deliveryAdoptStored,
  deliveryAdoptKnown,
  adoptProgressToIntakeFile,
  type DatasetAdoptObjectOptions,
  type DatasetAdoptProgress,
  type DatasetAdoptResult,
  type DatasetTaken,
  type DeliveryAdoptStoredOptions,
  type ObjectAdoptResult,
} from './dataset-adopt.js';

// A delivered collection taken in by intake units on the runners, in pieces:
// one the store holds, or a file on this machine; and a piece of one the store
// holds, as the blob of its own an intake unit reads
export { intakeDelivery } from './delivery-intake-file.js';
export {
  deliveryPiece,
  type DeliveryIntake,
  type DeliveryIntakeOptions,
  type DeliveryIntakeProgress,
  type DeliveryPiece,
} from './delivery-intake.js';

// Tree and dataset operations (high-level, by path)
export {
  packageListTree,
  workspaceListTree,
  workspaceGetDataset,
  workspaceGetDatasetHash,
  workspaceGetDatasetStatus,
  workspaceSetDataset,
  workspaceSetDatasetBytes,
  workspaceSetDatasetByHash,
  workspaceGetTree,
  type DatasetStatusResult,
  type WorkspaceSetDatasetOptions,
  type WorkspaceGetTreeOptions,
  type TreeNode,
  type TreeBranchNode,
  type TreeLeafNode,
} from './trees.js';

// Task operations
export {
  packageListTasks,
  packageGetTask,
  workspaceListTasks,
  workspaceListTaskObjects,
  workspaceFindTask,
  workspaceFindLoadTask,
  workspaceResolveTask,
  workspaceResolveTaskHashes,
  workspaceGetTask,
  workspaceGetTaskHash,
  taskObjectRead,
  type WorkspaceTask,
  type WorkspaceLoadTask,
} from './tasks.js';

// Execution operations
export {
  // Identity
  inputsHash,
  // Status
  executionGet,
  executionGetLatest,
  executionGetOutput,
  executionListIds,
  executionListForTask,
  executionList,
  // Find current execution for a task in workspace
  executionFindCurrent,
  type CurrentExecutionRef,
  // Logs
  executionReadLog,
  type LogReadOptions,
  // Note: LogChunk is exported from './storage/index.js' (aligned interface)
  // Command IR evaluation
  evaluateCommandIr,
} from './executions.js';

// UUID utilities (for execution history)
export { uuidv7, uuidv7Timestamp, isUuidv7 } from './uuid.js';

// Local process execution (in execution/ directory), and the execution cache
// every runner serves from
export {
  taskExecute,
  taskExecuteUnit,
  taskExecuteMutation,
  probeExecutionCache,
  type ExecuteOptions,
  type ExecutionIds,
  type ExecutionResult,
  type TaskBodyRequest,
  type TaskBodyExecutor,
  type DetachedCallRequest,
  type DetachedCallExecutor,
  type LocalTaskRunnerOptions,
} from './execution/LocalTaskRunner.js';

// Process identification helpers (local execution support)
export {
  getBootId,
  getPidStartTime,
  isProcessAlive,
  processOwner,
} from './execution/processHelpers.js';

// Dataflow execution: a workspace's dataflow run on this machine
export {
  dataflowExecute,
  dataflowStart,
  LocalOrchestrator,
} from './execution/local-orchestrator.js';
export {
  dataflowGetGraph,
  dataflowGetReadyTasks,
  dataflowCheckCache,
  dataflowGetDependentsToSkip,
  dataflowResolveInputHashes,
  dataflowPredict,
  type DataflowPrediction,
  type OutputsKept,
  findAffectedTasks,
  parsePathString,
  type DataflowGraph,
  type DataflowOptions,
  type DataflowResult,
  type TaskExecutionResult,
} from './dataflow.js';

// Resumable dataflow execution
export {
  // Types (re-exported from e3-types)
  type AlignBarrierEntry,
  type PinnedOutput,
  type DataflowExecutionState,
  type DataflowExecutionStatus,
  type ExecutionStateSummary,
  type TaskState,
  type TaskStatus as DataflowTaskStatus,
  type ExecutionEvent,
  type DataflowLoad,
  type DataflowGraph as DataflowGraphType,
  type DataflowGraphTask as DataflowGraphTaskType,
  // Result types (TypeScript-only)
  type InitializeResult,
  type PrepareTaskResult,
  type PrepareTaskWaiting,
  type PrepareTaskAtomicResult,
  type ForwardCacheResult,
  type TaskExecuteResult,
  type TaskCompletedResult,
  type TaskFailedResult,
  type TasksWaitingResult,
  type FinalizeResult,
  // Step functions, and the refusals a start makes before anything runs
  ALIGN_BARRIER_THRESHOLD,
  checkDataflowStart,
  stepInitialize,
  stepGetReady,
  stepPrepareTask,
  stepPrepareTaskAtomic,
  stepTryForwardCache,
  stepEngageAlignBarrier,
  stepAlignBarrierSatisfied,
  stepClearAlignBarrierIfSatisfied,
  stepFlushAndClearAlignBarrier,
  stepHasUnbarredAncestorRoot,
  stepIsWorkspaceRegression,
  stepTaskStarted,
  stepTaskSplit,
  stepTaskMergeStarted,
  stepTaskMergeCompleted,
  stepUnitRequeued,
  stepTaskCompleted,
  stepTaskFailed,
  stepTasksSkipped,
  stepTasksWaiting,
  waitingTasks,
  stepIsComplete,
  stepFinalize,
  stepCancel,
  stepYield,
  stepApplyTreeUpdate,
  stepDetectInputChanges,
  stepInvalidateTasks,
  stepCheckVersionConsistency,
  stepTaskResultStale,
  type StepInitializeOptions,
  type PrepareTaskAtomicSnapshot,
  // State store
  type ExecutionStateStore,
  type StateWriteOutcome,
  type StateUpdateOptions,
  type StoredRunState,
  type TaskStatusDetails,
  type ExecutionStatusDetails,
  InMemoryStateStore,
  FileStateStore,
  // Orchestrator
  type DataflowOrchestrator,
  type ExecutionHandle,
  type ExecutionProgress,
  type ExecutionStatus as OrchestratorExecutionStatus,
  type OrchestratorStartOptions,
  type ResumeOptions,
  type TaskCompletedCallback,
  type LocalOrchestratorHost,
  stateToStatus,
  // API compatibility layer
  type ApiExecutionStatus,
  type ApiExecutionSummary,
  type ApiExecutionState,
  coreEventToApiEvent,
  coreStatusToApiStatus,
  summaryToApiStatus,
  coreStateToApiState,
} from './dataflow/index.js';

// A run's events, as every state store keeps them apart from its state
export {
  EVENT_SEGMENT_EVENTS,
  eventSegment,
  decodeEventSegment,
  segmentBefore,
  planEventAppend,
  eventsSince,
  stateWithoutEvents,
  compareEventSeqs,
  type EventSegment,
  type EventAppend,
} from './dataflow/state-store/events.js';

// Workspace locking (in storage/local/)
export {
  acquireWorkspaceLock,
  getWorkspaceLockState,
  getWorkspaceLockHolder,
  isLockHolderAlive,
  workspaceLockPath,
  type WorkspaceLockHandle,
  type AcquireLockOptions,
} from './storage/local/LocalLockService.js';

// Workspace status
export {
  workspaceStatus,
  workspaceStatusRevision,
  type DatasetStatus,
  type TaskStatus,
  type DatasetStatusInfo,
  type TaskStatusInfo,
  type WorkspaceStatusOptions,
  type WorkspaceStatusResult,
} from './workspaceStatus.js';

// Dataset refs (reactive dataflow)
export {
  checkVersionConsistency,
  mergeVersionVectors,
  inputVersionVector,
  keypathToRefPath,
  refPathToKeypath,
  readInputRefSnapshot,
  snapshotInputVersions,
  detectInputChanges,
  computeRootHash,
  writeRefsFromTree,
} from './dataset-refs.js';

// Errors
export {
  // Base
  E3Error,
  // Repository
  RepoNotFoundError,
  RepoAlreadyExistsError,
  RepoStatusConflictError,
  RepoLayoutError,
  RepositoryBusyError,
  RepositoryUpgradePendingError,
  // Names, hashes and ids
  InvalidNameError,
  checkName,
  checkHash,
  checkId,
  checkPageLimit,
  // Workspace
  checkWorkspaceHeld,
  WorkspaceNotFoundError,
  WorkspaceNotDeployedError,
  WorkspaceExistsError,
  WorkspaceConflictError,
  WorkspaceLockError,
  RecordDeployRefusedError,
  lockStateToHolderInfo,
  type LockHolderInfo,
  // Package
  PackageNotFoundError,
  PackageInvalidError,
  PackageExistsError,
  WorkspaceBundleInvalidError,
  SyncSelectionError,
  SyncObjectError,
  SyncReleaseError,
  ExportStoppedError,
  // Dataset
  DatasetNotFoundError,
  DatasetPathError,
  PayloadTooLargeError,
  RecordHistoryDepthError,
  RecordSenderError,
  DatasetRefConflictError,
  DatasetTypeMismatchError,
  DeliveryRefusedError,
  // Task
  TaskNotFoundError,
  // Object
  ObjectNotFoundError,
  ObjectCorruptError,
  GcReadError,
  // Execution
  ExecutionCorruptError,
  ExecutionNotFoundError,
  // Dataflow
  DataflowError,
  DataflowAbortedError,
  DataflowSupersededError,
  // Generic
  PermissionDeniedError,
  RecordLoadExistsError,
  RecordLoadIdUsedError,
  RecordLoadCorruptError,
  RecordSourceNotFoundError,
  RecordSourceNotLoadedError,
  // Helpers
  isNotFoundError,
  isPermissionError,
  isExistsError,
  wrapError,
} from './errors.js';

// Transfer backend
export * from './transfer/index.js';

// A dataset's ref as a host puts it back from a backup: a record's is begun
// anew, so that no Save on its way from before is taken
export { refBegunHere, type Asked, type Heard } from './record-pages.js';
