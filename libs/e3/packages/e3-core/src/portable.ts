/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * e3 Core, portable: the e3 that runs wherever JavaScript does.
 *
 * This entry (`@elaraai/e3-core/portable`) is e3's logic over the interfaces a
 * backend implements — a {@link StorageBackend}, a {@link TaskRunner}, an
 * {@link ExecutionStateStore}, a {@link TransferBackend} — with nothing of the
 * machine it runs on: no Node module, no `Buffer`, no `process`. Its modules
 * import only one another, `@elaraai/east` and `@elaraai/e3-types`, which
 * `seams.spec.ts` checks through every module it reaches.
 *
 * The root entry (`@elaraai/e3-core`) re-exports every one of these — the same
 * functions, classes and errors — and adds what needs this machine: local
 * storage, the local runner, the file state store, and the forms of a few
 * operations that read files or run tasks here, or hash natively. Where the
 * root has its own form of a name here, it is the one that does so:
 *
 * - `computeHash` is East's SHA-256; the root's is Node's own, which gives the
 *   same digest natively.
 * - `LocalOrchestrator` runs a run's tasks on the runner its start names, or
 *   its host's; the root's is a subclass whose host is this process.
 * - `probeExecutionCache` and `executeSplitTask` take the judgement of whether
 *   an execution recorded `running` can finish; the root's judge by this
 *   machine's processes when none is given.
 * - `storeCollection` takes a stored collection, chunks or elements; the
 *   root's also takes a file or a directory on this machine.
 * - `intakeDelivery` takes in a delivery the store holds; the root's also one
 *   that is a file on this machine.
 * - `workspaceDeploy` reads no `file` source; the root's reads them here.
 * - `openZip`, `packageImport`, `packageZipOpen` and `handleProcessImport`
 *   read a zip from a source read by ranges; the root's also read one that is
 *   a file on this machine. `packageExport`, `workspaceExport` and
 *   `handleProcessExport` write a zip to a WHATWG `WritableStream`; the
 *   root's write one to a file on this machine, or to a Node stream.
 *
 * @packageDocumentation
 */

// =============================================================================
// Storage and Execution Abstractions
// =============================================================================

export type {
  ObjectStore,
  RefStore,
  LockAcquireOptions,
  LockHandle,
  LockService,
  LockState,
  LockOperation,
  LogChunk,
  LogStore,
  RepoStore,
  RepoStatus,
  RepoStatusName,
  RepoMetadata,
  BatchResult,
  GcRootScanResult,
  GcObjectEntry,
  GcObjectScanResult,
  GcBackendSweepOptions,
  GcBackendSweepResult,
  DatasetRefStore,
  FunctionCallStore,
  FunctionCallEnd,
  FunctionCallListOptions,
  FunctionCallListPage,
  StoredFunctionCall,
  RecordLoadStore,
  RecordLoadEnd,
  RecordLoadSent,
  RecordLoadClaim,
  RecordLoadClaimOptions,
  RecordLoadListOptions,
  RecordLoadListPage,
  StoredRecordLoad,
  RepositoryUpgrade,
  StorageBackend,
} from './storage/interfaces.js';

// The transitions every function call store makes of a kept call, and the
// rules its reads and lists keep: each a pure function the store applies in
// one atomic step of its own (east-workspace#1554, #1619)
export {
  applyCallTransition,
  callEnded,
  callCancelAsked,
  callInputsPinned,
  callExpired,
  callListed,
} from './storage/function-call-transitions.js';

// Pure FIFO queue & state transitions shared by every RecordLoadStore backend
export {
  compareLoads,
  loadRead,
  loadIsTerminal,
  loadSucceeded,
  loadMatchesSource,
  loadExpired,
  loadLeaseExpired,
  loadOwnedBy,
  loadHandedOver,
  loadClaimed,
  loadHeartbeated,
  loadExecutionRecorded,
  loadFinished,
  loadCancelRequested,
  loadPage,
  loadPlaced,
  planFifoClaim,
} from './storage/record-load-transitions.js';

// How a log store cuts a window of a log, as every one does: at the longest
// prefix of its bytes that holds whole characters
export { completeUtf8Length } from './storage/utf8.js';

export type {
  TaskExecuteOptions,
  TaskResult,
  TaskRunner,
  DefaultRunner,
  RunningExecution,
  ExecutionLiveness,
  ExpectedPeakWatch,
  MergeParts,
  SplitUnit,
  SplitScope,
  UnitRequeue,
  IntakeSource,
  IntakeSpec,
  IntakeOptions,
  IntakeResult,
  MutationTargets,
  MutationWritten,
  MutationApply,
  MutationSpec,
  MutationResult,
  DetachedArg,
  DetachedSpec,
  DetachedResult,
  DetachedRunOptions,
} from './execution/interfaces.js';

// =============================================================================
// Repository
// =============================================================================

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

// Object storage: an object's hash, by East's SHA-256, and the form every
// store checks one has
export { computeHash, isObjectHash } from './objects.js';

// =============================================================================
// Packages and Workspaces
// =============================================================================

// Package operations over the store, and a package's zip: its import from a
// zip read by ranges, a view of one, and its export to a stream
export {
  packageRemove,
  packageList,
  packageGetLatestVersion,
  comparePackageVersions,
  packageResolve,
  packageRead,
  packageObjectRead,
  packageImport,
  packageZipOpen,
  packageExport,
  packageZipCheckpointWithin,
  type PackageImportResult,
  type PackageImportOptions,
  type PackageZip,
  type PackageExportResult,
  type PackageExportOptions,
} from './packages.js';

// Zips read by ranges where they lie, and written to a stream an entry at a
// time
export {
  ZipWriter,
  ZipSourceError,
  openZip,
  iterateZipEntries,
  type ZipSource,
  type ZipEntry,
  type ZipReader,
  type ZipRecord,
  type ZipWritten,
} from './zip.js';

// Workspace operations. This entry's deploy reads no `file` source, and its
// export writes to a stream.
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
  workspaceDeploy,
  workspaceExport,
  type WorkspaceCopyOptions,
  type WorkspaceRemoveOptions,
  type WorkspaceListed,
  type WorkspaceDeployOptions,
  type DeploySourceProgress,
  type WorkspaceExportResult,
  type WorkspaceExportOptions,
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

// What a deploy decides for each record, index and input, and its policies for
// records and inputs: the wire types' values, which its callbacks and its job
// report alike
export type { SchemaPolicy, InputPolicy, RecordPlan, RecordIndexPlan, InputPlan } from '@elaraai/e3-types';
export { recordLoadPlanLine, type RecordLoadPlan } from './record-deploy.js';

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

// =============================================================================
// Records, Trees and Datasets
// =============================================================================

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

// Tree and dataset operations: low-level, by hash, and high-level, by path
export {
  treeRead,
  treeWrite,
  datasetRead,
  datasetWrite,
  workspaceResolveDataset,
  packageListTree,
  workspaceListTree,
  workspaceGetDataset,
  workspaceGetDatasetHash,
  workspaceGetDatasetStatus,
  workspaceSetDataset,
  workspaceSetDatasetBytes,
  workspaceSetDatasetByHash,
  workspaceGetTree,
  type DatasetLeaf,
  type WorkspaceGetDatasetStatusOptions,
  type TreeObject,
  type DatasetStatusResult,
  type WorkspaceSetDatasetOptions,
  type WorkspaceGetTreeOptions,
  type TreeNode,
  type TreeBranchNode,
  type TreeLeafNode,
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
// stored collection, chunks or elements
export {
  storeCollection,
  storeDatasetBytes,
  type CollectionSource,
} from './store-collection.js';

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

// The patch that follows a program in its execution, a mutation's or that of a
// task whose output is its first input changed, and what the two leave stored:
// what every runner shares; and the patch run where the units' files are in
// memory
export { patchAfter, storeExecution, type ExecutionStored, type ProgramPatch, type ProgramPatched } from './execution/program-patch.js';
export {
  applyInMemory,
  type MemoryPatchHost,
  type MemoryPatchRun,
  type MemoryPatched,
  type ProgramInMemory,
} from './execution/patch-memory.js';

// How a host whose work ran elsewhere looks for an execution's output
export { touchOutput, type OutputOf } from './execution/output-patch.js';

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

// A delivery the store holds, or a value it holds as it is, taken into a
// workspace as a dataset value; and a delivery taken in as a stored value
// naming no dataset, for a record's first state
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

// A stored delivered collection taken in by intake units on the runners, in
// pieces, and a piece of one as the blob of its own an intake unit reads
export {
  intakeDelivery,
  deliveryPiece,
  type DeliveryIntake,
  type DeliveryIntakeOptions,
  type DeliveryIntakeProgress,
  type DeliveryPiece,
} from './delivery-intake.js';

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

// =============================================================================
// Tasks and Executions
// =============================================================================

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
  inputsHash,
  executionGet,
  executionGetLatest,
  executionGetOutput,
  executionListIds,
  executionListForTask,
  executionList,
  executionFindCurrent,
  type CurrentExecutionRef,
  executionReadLog,
  type LogReadOptions,
  evaluateCommandIr,
} from './executions.js';

// UUID utilities (for execution history)
export { uuidv7, uuidv7Timestamp, isUuidv7 } from './uuid.js';

// The execution cache every runner serves from, and what an execution is to
// every runner
export {
  probeExecutionCache,
  type ExecuteOptions,
  type ExecutionIds,
  type ExecutionResult,
} from './execution/cache.js';

// An execution attempt's records, as every runner writes them
export {
  ExecutionAttempt,
  readTaskObject,
  toTaskResult,
  type AttemptRunner,
  type LogAppender,
} from './execution/attempt.js';

// The units a task runs as, wherever they run, and where each one's output is
export {
  UNIT_FILE,
  UNIT_RESULT_FILE,
  UNIT_OUTPUT_DIR,
  INTAKE_TYPE_FILE,
  INTAKE_OUTPUT_FILE,
  runUnitOf,
  mergeUnitOf,
  callUnitOf,
  intakeUnitOf,
  unitInputFile,
  unitLoadsOf,
  unitOutputOf,
  unitWritesOf,
  type PatchJob,
  type PatchPlan,
  type PatchedCollection,
  type StockRunner,
  type UnitLoads,
  type UnitStage,
} from './execution/unit-forms.js';

// A program's IR bundle, read
export { decodeProgramIR, emittedCollectionType } from './execution/programs.js';

// The engine: a task split into pieces, as the stages its units run in, and
// the driver that runs a task on its own
export {
  SplitTask,
  isForEachTask,
  isMergeUnitInputs,
  isSplitTask,
  stageUnits,
  executeSplitTask,
  type SplitStage,
  type SplitTaskDriver,
  type ThrownUnit,
  type UnitExecutor,
} from './execution/engine.js';

// The loop driver: a task whose body is a loop, run a step at a time, and the
// task that collects what its steps added
export {
  MAX_LOOP_STEPS,
  executeCollectTask,
  executeLoopTask,
  isCollectTask,
  isLoopTask,
  isStepUnitInputs,
  type LoopDriver,
  type StepTaskExecutor,
  type StepTaskOptions,
} from './execution/loop.js';

// The pieces of a split task, per-item fan-out planning, the items of a
// collection each stored as an object of its own, and where a host reads the
// piece size a test sets
export {
  PIECE_SIZES,
  MAX_FOR_EACH_UNITS,
  pieceSizes,
  pieceBoundaries,
  planPieces,
  planForEach,
  collectionItems,
  readTestPieceBytesFrom,
  type PieceSizes,
  type SplitPoint,
  type PiecePlan,
  type ForEachPlan,
  type PlanForEachOptions,
  type CollectionItems,
  type CollectionItemsOptions,
} from './execution/pieces.js';

// The merge fan-in of a split task's sorted partials
export {
  MERGE_TREE_FANIN,
  mergeComponents,
  planMergeRanges,
  mergeTreeGroups,
  mergeTreeLevels,
  type MergeComponent,
} from './execution/steps.js';

// One-shot: a caller's IR run once under the grant the host's auth gives it,
// and the arguments, limits and result every graph-free call shares
export {
  oneShotExecute,
  oneShotPlatformUse,
  pinCallArguments,
  programRuntime,
  resolveExecuteLimits,
  resolveJobLimits,
  detachedToExecuteResult,
  invalidExecuteResult,
  type OneShotGrant,
  type OneShotOptions,
  type ExecuteCeilings,
  type ResolvedLimits,
} from './execution/oneShot.js';

// Split calls: a caller's program run over a dataset's pieces as a job, under
// one-shot's grant
export {
  splitCallPlatformUse,
  splitCallPlatformFree,
  splitCallPrepare,
  splitCallReference,
  splitCallExplain,
  splitCallRun,
  splitCallResult,
  splitCallInvalid,
  SplitCallOutcomeType,
  type SplitCallOutcome,
  type SplitCallTask,
  type SplitCallOptions,
  type SplitCallRunOptions,
} from './execution/splitCall.js';

// Calls of named functions through a workspace, and one-shots started as
// calls, filed, run where a backend runs them, and kept for a lifetime
// (east-workspace#1554)
export {
  functionCallStart,
  oneShotCallStart,
  functionCallRun,
  functionCallRead,
  functionCallStatus,
  functionCallResult,
  functionCallSummary,
  functionCallInputs,
  functionCallDrafted,
  functionCallLost,
  functionRunnerRefusal,
  handleProcessFunctionCall,
  workspaceFunctionResolve,
  DEFAULT_FUNCTION_CALL_LIFETIMES,
  FUNCTION_CALL_GRACE_MS,
  type FunctionCallLifetimes,
  type FunctionCallStartOptions,
  type OneShotCallStartOptions,
  type FunctionCallRunOptions,
  type FunctionCallRun,
  type ProcessFunctionCallDeps,
  type WorkspaceFunction,
} from './execution/functionCall.js';

// A call's drafts: unsaved edits checked and named as the call starts, and
// laid over the records its function reads as it runs (east-workspace#1619)
export {
  checkCallDrafts,
  storeCallDrafts,
  keptCallDrafts,
  keptCallArgs,
  layCallDrafts,
  layAndStage,
  stageCall,
  callRead,
  callDraftsEnd,
  callDraftsRead,
  draftedInputs,
  NO_CALL_DRAFTS,
  type CallDrafts,
  type CallDraftsEnd,
  type CallDraftsLaid,
  type CallStaged,
  type DraftedCall,
  type LayAndStageOptions,
  type LayCallDraftsOptions,
  type StagedCallArg,
} from './execution/functionDrafts.js';

// A call no store keeps, run within the process that makes it: a local
// repository's (`e3 call -w`)
export { functionCallUnkept, type FunctionCallUnkeptOptions } from './execution/functionCallUnkept.js';

// =============================================================================
// Dataflow
// =============================================================================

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

// Resumable dataflow execution: its types (re-exported from e3-types) and
// results
export type {
  AlignBarrierEntry,
  PinnedOutput,
  DataflowExecutionState,
  DataflowExecutionStatus,
  ExecutionStateSummary,
  TaskState,
  TaskStatus as DataflowTaskStatus,
  ExecutionEvent,
  DataflowLoad,
  DataflowGraph as DataflowGraphType,
  DataflowGraphTask as DataflowGraphTaskType,
  InitializeResult,
  PrepareTaskResult,
  PrepareTaskWaiting,
  PrepareTaskAtomicResult,
  ForwardCacheResult,
  TaskExecuteResult,
  TaskCompletedResult,
  TaskFailedResult,
  TasksWaitingResult,
  FinalizeResult,
} from './dataflow/types.js';

// Step functions, and the refusals a start makes before anything runs
export {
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
} from './dataflow/steps.js';

// State store
export type {
  ExecutionStateStore,
  StateWriteOutcome,
  StateUpdateOptions,
  StoredRunState,
  TaskStatusDetails,
  ExecutionStatusDetails,
} from './dataflow/state-store/interfaces.js';
export { InMemoryStateStore } from './dataflow/state-store/InMemoryStateStore.js';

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

// Orchestrator
export {
  stateToStatus,
  type DataflowOrchestrator,
  type ExecutionHandle,
  type ExecutionProgress,
  type ExecutionStatus as OrchestratorExecutionStatus,
  type OrchestratorStartOptions,
  type ResumeOptions,
  type TaskCompletedCallback,
} from './dataflow/orchestrator/interfaces.js';
export { LocalOrchestrator, type LocalOrchestratorHost } from './dataflow/orchestrator/LocalOrchestrator.js';

// API compatibility layer
export {
  coreEventToApiEvent,
  coreStatusToApiStatus,
  summaryToApiStatus,
  coreStateToApiState,
  type ApiExecutionStatus,
  type ApiExecutionSummary,
  type ApiExecutionState,
} from './dataflow/api-compat.js';

// =============================================================================
// Errors
// =============================================================================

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

// =============================================================================
// Transfer
// =============================================================================

// The records a transfer backend keeps, and the stores it is made of
export {
  DatasetUploadType,
  type DatasetUpload,
  DatasetCommitStatusType,
  type DatasetCommitStatus,
  ObjectUploadType,
  type ObjectUpload,
  ObjectUploadCommitStatusType,
  type ObjectUploadCommitStatus,
  PackageImportType,
  PackageImportProgressType,
  PackageImportStatusType,
  type PackageImport,
  PackageExportType,
  PackageExportProgressType,
  PackageExportStatusType,
  type PackageExport,
  PackageZipCheckpointType,
  type PackageZipCheckpoint,
  WorkspaceDeployJobType,
  type WorkspaceDeployJob,
  RepoGcJobType,
  type RepoGcJob,
  SplitCallJobStatusType,
  SplitCallJobType,
  type SplitCallJob,
} from './transfer/types.js';

export type {
  DatasetPartUpload,
  DatasetUploadStore,
  ObjectUploadStore,
  DatasetDownloadStore,
  PackageImportStore,
  PackageExportStore,
  WorkspaceDeployStore,
  RepoGcStore,
  SplitCallStore,
  FunctionCallDispatch,
  RecordLoadDispatch,
  TransferBackend,
} from './transfer/interfaces.js';

// The calls of named functions, each run in the process that dispatches it:
// the local server's, or a page's worker
export {
  InProcessFunctionCallDispatch,
  type InProcessFunctionCallDispatchOptions,
} from './transfer/in-process-calls.js';

export {
  DEFAULT_LOAD_LEASE_MS,
  DEFAULT_LOAD_HEARTBEAT_MS,
  DEFAULT_LOAD_CANCEL_POLL_MS,
  InProcessRecordLoadDispatch,
  type InProcessRecordLoadDispatchOptions,
} from './transfer/in-process-loads.js';

// The jobs: an import, whose zip is read by ranges where it lies, an export,
// written to a stream, a deploy, gc, and a split call
export {
  handleProcessImport,
  handleProcessExport,
  handleProcessDeploy,
  handleProcessGc,
  handleProcessSplitCall,
  type ProcessImportDeps,
  type ProcessImportInput,
  type ProcessExportDeps,
  type ProcessExportInput,
  type ProcessDeployDeps,
  type ProcessDeployInput,
  type ProcessGcDeps,
  type ProcessGcInput,
  type ProcessSplitCallDeps,
  type ProcessSplitCallInput,
} from './transfer/process.js';

// A dataset's ref as a host puts it back from a backup: a record's is begun
// anew, so that no Save on its way from before is taken
export { refBegunHere, type Asked, type Heard } from './record-pages.js';
