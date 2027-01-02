/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * e3-types: Shared type definitions for e3 (East Execution Engine)
 *
 * This package defines the East types used for serializing e3 objects:
 * - Data references and tree structures
 * - Task definitions (command IR, input/output paths)
 * - Package objects
 * - Data structure and paths
 * - Workspace state
 * - Execution status
 *
 * Terminology:
 * - **Dataset**: A location holding a value (leaf node)
 * - **Tree**: A location containing other locations (branch node)
 * - **Structure**: The shape of the data tree
 * - **Task**: A computation with command IR and input/output paths
 * - **Path**: An address in the data tree
 */

// Data references and trees
export {
  DataRefType,
  type DataRef,
  unassignedRef,
  nullRef,
  DataTreeType,
} from './dataset.js';

// Per-dataset refs and version vectors (reactive dataflow)
export {
  VersionVectorType,
  type VersionVector,
  DatasetRefType,
  type DatasetRef,
} from './dataset-ref.js';

// Task definitions
export {
  TASK_OBJECT_KIND,
  TaskObjectType,
  type TaskObject,
  decodeTaskObject,
  TaskBodyType,
  type TaskBody,
  BeforeType,
  type Before,
  beforeObjects,
  LoopSourceType,
  type LoopSource,
  LoopStepTaskType,
  type LoopStepTask,
  LoopBodyType,
  type LoopBody,
  CollectBodyType,
  type CollectBody,
  TaskPartitionType,
  type TaskPartition,
  TaskSplitCaseType,
  type TaskSplitCase,
  TaskSplitType,
  type TaskSplit,
  TaskInputType,
  type TaskInput,
  TaskOutputKindType,
  type TaskOutputKind,
  outputPrograms,
  outputObjects,
  TaskOutputType,
  type TaskOutput,
  DataManifestType,
  type DataManifest,
  TaskRoleType,
  type TaskRole,
} from './task.js';

// What a loop's execution writes: each step's result, and the steps it ran
export {
  LOOP_STEP_KIND,
  LoopStepExecutionType,
  type LoopStepExecution,
  LoopStepType,
  type LoopStep,
  encodeLoopStep,
  decodeLoopStep,
  LOOP_ITEMS_KIND,
  LOOP_ITEMS_PER_OBJECT,
  LoopItemsType,
  type LoopItems,
  encodeLoopItems,
  decodeLoopItems,
  LOOP_STEPS_KIND,
  LOOP_STEPS_PER_OBJECT,
  LoopStepStartType,
  type LoopStepStart,
  LoopStepsType,
  type LoopSteps,
  encodeLoopSteps,
  decodeLoopSteps,
} from './loop.js';

// Execution environments
export {
  EnvironmentSpecType,
  type EnvironmentSpec,
  PythonEnvironmentType,
  type PythonEnvironment,
  NodeEnvironmentType,
  type NodeEnvironment,
  ImageEnvironmentType,
  type ImageEnvironment,
  ToolsEnvironmentType,
  type ToolsEnvironment,
  WorkspaceNodeEnvironmentType,
  type WorkspaceNodeEnvironment,
  WorkspacePythonEnvironmentType,
  type WorkspacePythonEnvironment,
  decodeEnvironmentSpec,
  environmentSpecObjectHashes,
} from './environment.js';

// Reading what a package is made of, whichever release exported it
export { readStored, readsAsStored } from './stored.js';

// Data structure and paths
export {
  StructureType,
  type Structure,
  PathSegmentType,
  type PathSegment,
  TreePathType,
  type TreePath,
  type ParsePathResult,
  type ParseDatasetPathResult,
  type ParsePackageRefResult,
  treePath,
  pathToString,
  treePathToRefPath,
  parsePath,
  parseKeypath,
  parseDatasetPath,
  parsePackageRef,
  urlPathToTreePath,
} from './structure.js';

// Runner wire types
export {
  RunnerType,
  type RunnerValue,
  ProgramRunnerType,
  type ProgramRunnerValue,
  STANDARD_PLATFORM_BY_RUNNER,
  withRunnerLifeline,
} from './runner.js';

// Function objects
export {
  FunctionInputType,
  type FunctionInput,
  inputLabel,
  FunctionObjectType,
  type FunctionObject,
  decodeFunctionObject,
} from './function.js';

// Kept function calls, as a repository's call store keeps them
export {
  FunctionCallCancelType,
  type FunctionCallCancel,
  FunctionCallKeepType,
  type FunctionCallKeep,
  FunctionCallDraftedType,
  type FunctionCallDrafted,
  FunctionCallJobType,
  type FunctionCallJob,
  encodeFunctionCallJob,
  decodeFunctionCallJob,
  functionCallRoots,
} from './function-call.js';

// How a call says which of its drafts ended it
export {
  functionDraftLabel,
  functionDraftEndLine,
  functionDraftEnded,
  functionDraftsLaidLine,
  functionDraftsOutlasted,
} from './function-draft.js';

// Record objects
export {
  MAX_COMPOSITE_SOURCES,
  COMPOSITE_SOURCE_NAME,
  RecordSourceLoadType,
  type RecordSourceLoad,
  RecordSourceKindType,
  type RecordSourceKind,
  RecordSourceObjectType,
  type RecordSourceObject,
  RecordCommitType,
  type RecordCommit,
  MutationObjectType,
  type MutationObject,
  RecordObjectType,
  type RecordObject,
  decodeRecordObject,
  RecordIndexObjectType,
  type RecordIndexObject,
  decodeRecordIndexObject,
  RecordIndexFormType,
  type RecordIndexForm,
  RecordSummaryTotalsType,
  type RecordSummaryTotals,
  RecordLevelType,
  type RecordLevel,
  RecordRollupType,
  type RecordRollup,
  RecordNestedRunType,
  type RecordNestedRun,
  RecordNestedPathType,
  type RecordNestedPath,
  NestedIdType,
  NestedPathType,
  NestedItemType,
  nestedIdCase,
  nestedPathCases,
  nestedPathValue,
  NestedEntryKeyType,
  NestedSpanKeyType,
  nestedSpanName,
  entriesRowsName,
  RecordNestedKeyTotalsType,
  type RecordNestedKeyTotals,
  RecordNestedTotalsType,
  type RecordNestedTotals,
  NestedEntryType,
  RecordNestedDeclType,
  type RecordNestedDecl,
  RecordSummaryOpType,
  type RecordSummaryOp,
  RECORD_STATE_KIND,
  RecordStateType,
  type RecordState,
  isRecordStateType,
  COMPOSITE_RECORD_STATE_KIND,
  CompositeRecordIndexStateType,
  type CompositeRecordIndexState,
  CompositeRecordStateType,
  type CompositeRecordState,
  isCompositeRecordStateType,
  indexCollectionType,
  indexWindowType,
  datasetRowsType,
  decodeRecordCommit,
  decodeMutationObject,
  MutationFormType,
  type MutationForm,
  MigrationObjectType,
  type MigrationObject,
  decodeMigrationObject,
  MigrationFormType,
  type MigrationForm,
  DELTA_CONFLICT,
  DELTA_EXTERNAL,
  patchOpsType,
  mutationDeltaType,
  editTypeOf,
  type DeltaTarget,
} from './record.js';

// Whether a record's value changed, as a write's program asks it
export { differs, whereChanged } from './record-changed.js';

// Pure stored-data and collection-key type validators
export {
  checkPureDataType,
  containsNever,
  isValidCollectionKeyType,
} from './pure-type.js';

// Package objects
export {
  PackageDataType,
  type PackageData,
  PackageObjectType,
  type PackageObject,
  DatasetSourceWireType,
  type DatasetSourceWire,
  decodePackageObject,
  // Package transfer types
  PackageTransferInitRequestType,
  type PackageTransferInitRequest,
  PackageTransferInitResponseType,
  type PackageTransferInitResponse,
  PackageJobResponseType,
  type PackageJobResponse,
  PackageImportResultType,
  type PackageImportResult,
  PackageExportResultType,
  type PackageExportResult,
  PackageImportProgressType,
  type PackageImportProgress,
  PackageImportStatusType,
  type PackageImportStatus,
  PackageExportProgressType,
  type PackageExportProgress,
  PackageExportStatusType,
  type PackageExportStatus,
} from './package.js';

// Workspace state
export {
  WorkspaceStateType,
  type WorkspaceState,
  WorkspaceRecordType,
  type WorkspaceRecord,
} from './workspace.js';

// A workspace as it is, in one stream
export {
  WorkspaceBundleHeadType,
  type WorkspaceBundleHead,
  WorkspaceBundleEntryType,
  type WorkspaceBundleEntry,
  WorkspaceBundleType,
  type WorkspaceBundle,
} from './bundle.js';

// Part of a workspace, as a sync selects and describes it
export {
  SyncRecordUseType,
  type SyncRecordUse,
  SyncSelectionType,
  type SyncSelection,
  SyncDescriptionType,
  type SyncDescription,
} from './sync.js';

// Execution status
export {
  StopReasonType,
  type StopReason,
  ExecutionStatusType,
  type ExecutionStatus,
  decodeExecutionStatus,
  executionStatusRoots,
  ExecutionOwnerType,
  type ExecutionOwner,
} from './execution.js';

// Lock state
export {
  LockOperationType,
  type LockOperation,
  ProcessHolderType,
  type ProcessHolder,
  LambdaHolderType,
  type LambdaHolder,
  LockHolderVariantType,
  type LockHolderVariant,
  LockStateType,
  type LockState,
  LockProgressType,
  type LockProgress,
  LockStatusType,
  type LockStatus,
} from './lock.js';

// How far a file being taken into the store has got: a deploy's file source,
// or an upload's delivery as its commit takes it in
export {
  IntakeStepType,
  type IntakeStep,
  IntakeFileType,
  type IntakeFile,
} from './intake.js';

// The repository's own records
export {
  RepositoryRecordType,
  type RepositoryRecord,
  RepositoryUpgradeProgressType,
  type RepositoryUpgradeProgress,
  RepoStatusType,
  type RepoStatus,
  RepoMetadataType,
  type RepoMetadata,
} from './repository.js';

// The release of e3 this build is, which what it keeps and ships records
export { E3_RELEASE, compareReleases } from './release.js';

// The names e3 makes paths of, and the hashes and ids
export { type NamedKind, type HashKind, type IdKind, type IdentifierKind, nameProblem } from './names.js';

// Dataset transfer types
export {
  TRANSFER_PROTOCOL_VERSION,
  transferPartCount,
  transferPartRange,
  TransferUploadRequestType,
  type TransferUploadRequest,
  TransferUploadResponseType,
  type TransferUploadResponse,
  TransferPartResponseType,
  type TransferPartResponse,
  TransferDoneResponseType,
  type TransferDoneResponse,
  ObjectUploadInitResponseType,
  type ObjectUploadInitResponse,
  ObjectUploadDoneResponseType,
  type ObjectUploadDoneResponse,
} from './transfer.js';

// Dataset blob encoding — the ONE branch deciding segmentation, shared by the
// store's door (e3-core `storeCollection`) and the package export (e3 `export_`)
export {
  isCollectionRoot,
  encodeDatasetBlob,
  writeCollectionManifest,
  SEGMENT_WRITE_BATCH,
  type CollectionSegmentRef,
  type CollectionPiece,
  type SegmentSink,
} from './dataset-blob.js';

// The segment-object layout: a collection dataset is a manifest naming
// standalone segment objects, and the manifest is what the ref points at
export {
  COLLECTION_MANIFEST_KIND,
  CollectionManifestType,
  CollectionManifestEntryType,
  type CollectionManifest,
  type CollectionManifestEntry,
  isCollectionManifestType,
  isCollectionManifest,
  encodeCollectionManifest,
  decodeCollectionManifest,
  manifestElementCount,
  manifestByteSize,
} from './collection-manifest.js';

// The ONE declared-type-vs-wire-type check, shared by every door a value
// enters a dataset through (the export, the set, the adopt, the API)
export {
  checkDatasetType,
  datasetAddress,
  type DatasetTypeMismatch,
} from './dataset-type.js';

// A dataset's batch reads: each batch's request body, and the answers whose
// type the dataset's does not decide; the bound on a body, and the one decode
// of it the route and a host reading it ahead of the route share
export {
  DatasetRunType,
  type DatasetRun,
  DatasetKeySearchType,
  type DatasetKeySearchValue,
  DatasetFindKeysRequestType,
  type DatasetFindKeysRequestValue,
  DatasetKeyFoundType,
  type DatasetKeyFound,
  DatasetFindKeysAnswerType,
  type DatasetFindKeysAnswer,
  DatasetRowsKeysOfType,
  type DatasetRowsKeysOfValue,
  DatasetRowsRequestType,
  type DatasetRowsRequestValue,
  DatasetRunsRequestType,
  type DatasetRunsRequestValue,
  DatasetPlaceRequestType,
  type DatasetPlaceRequestValue,
  DatasetPlaceSegmentType,
  type DatasetPlaceSegment,
  DatasetPlaceAnswerType,
  type DatasetPlaceAnswer,
  DatasetWithinRequestType,
  type DatasetWithinRequestValue,
  DatasetWithinAnswerType,
  type DatasetWithinAnswer,
  DATASET_BATCH_BODY_MAX,
  DATASET_BATCH_MAX,
  DATASET_BATCH_REQUESTS,
  type DatasetBatch,
  type DatasetBatchRequestValue,
  DatasetBatchBodyError,
  decodeDatasetBatchBody,
} from './dataset-batch.js';

// Wire format constants
export { BEAST2_CONTENT_TYPE } from './constants.js';

// The BEAST2 request and answer envelopes over the standard Request and
// Response, which every host's routes answer with: a body read the host's way,
// once its content type says BEAST2, or read from a request
export { decodeBeast2Body, decodeBeast2Request, beast2Success, beast2Error, type Beast2AnswerOptions } from './beast2-http.js';

// API wire types (shared between e3-api-client and e3-api-server)
export {
  // Error types
  WorkspaceNotFoundErrorType,
  WorkspaceNotDeployedErrorType,
  WorkspaceExistsErrorType,
  LockHolderType,
  WorkspaceLockedErrorType,
  PackageNotFoundErrorType,
  PackageExistsErrorType,
  PackageInvalidErrorType,
  BundleInvalidErrorType,
  DatasetNotFoundErrorType,
  TaskNotFoundErrorType,
  ExecutionNotFoundErrorType,
  ObjectNotFoundErrorType,
  DataflowErrorType,
  PermissionDeniedErrorType,
  InternalErrorType,
  RepositoryNotFoundErrorType,
  DatasetTypeMismatchErrorType,
  InvalidNameErrorType,
  ErrorType,
  ResponseType,
  // Repository
  RepositoryStatusType,
  GcRequestType,
  GcResultType,
  AsyncOperationStatusType,
  GcStartResultType,
  GcStatusResultType,
  RepositoryRemovalType,
  // Packages
  PackageListItemType,
  PackageInfoType,
  PackageDetailsType,
  // Workspaces
  WorkspaceCreateRequestType,
  WorkspaceCopyRequestType,
  WorkspaceInfoType,
  SchemaPolicyType,
  InputPolicyType,
  WorkspaceDeployRequestType,
  RecordPlanType,
  RecordIndexPlanType,
  InputPlanType,
  RecordDeployStepType,
  RecordDeployStateType,
  DeployProgressType,
  WorkspaceDeployResultType,
  WorkspaceDeployProgressType,
  WorkspaceDeployStatusType,
  WorkspaceExportRequestType,
  // Workspace Status
  DatasetStatusType,
  TaskStatusUpToDateType,
  TaskStatusWaitingType,
  TaskStatusInProgressType,
  TaskStatusFailedType,
  TaskStatusErrorType,
  TaskStatusStaleRunningType,
  TaskStatusType,
  DatasetStatusInfoType,
  TaskStatusInfoType,
  WorkspaceStatusSummaryType,
  WorkspaceStatusResultType,
  // Tasks
  TaskListItemType,
  TaskDetailsType,
  // Execution
  DataflowRequestType,
  DataflowStartResultType,
  LogChunkType,
  TaskLogChunkType,
  TaskExecutionResultType,
  DataflowResultType,
  // Dataflow API polling
  DataflowEventType,
  ApiExecutionStatusType,
  DataflowExecutionSummaryType,
  DataflowBudgetType,
  UnitWaitType,
  SplitProgressType,
  LoopProgressType,
  ApiDataflowExecutionStateType,
  DATAFLOW_POLL_EVENTS_MAX,
  // Task Execution History
  ExecutionHistoryStatusType,
  ExecutionListItemType,
  TASK_EXECUTIONS_PAGE_DEFAULT,
  TASK_EXECUTIONS_PAGE_MAX,
  // Dataset List
  TreeKindType,
  ListEntryType,
  // Dataset Status Detail
  DatasetStatusDetailType,
  // Function / one-shot execution
  ExecuteLimitsType,
  DiagnosticType,
  ExecuteResultType,
  InputReadType,
  CallArgType,
  FunctionDraftType,
  FunctionDraftConflictType,
  FunctionDraftedType,
  FunctionDraftFailureType,
  FunctionDraftEndType,
  FunctionCallRequestType,
  FunctionSignatureType,
  OneShotRequestType,
  // Split calls
  SplitCallArgType,
  SplitCallRequestType,
  SplitCallProgressType,
  SplitCallStatusType,
  SplitCallPlanType,
  // Function calls, kept for a lifetime
  FunctionCallStateType,
  FunctionCallArgType,
  FunctionCallDraftType,
  FunctionCallSummaryType,
  FunctionCallType,
  FunctionCallStatusType,
  FunctionCallAnswerType,
  FunctionCallPageType,
  FUNCTION_CALLS_PAGE_DEFAULT,
  FUNCTION_CALLS_PAGE_MAX,
  SplitCallReportType,
  RECORD_PAGE_WAIT_MS,
  MutationsRequestType,
  MutationsResultType,
  RecordHeardType,
  SaveOutcomeType,
  NotSavedType,
  SaveEndType,
  MutationCallRequestType,
  MutationResultType,
  RecordMigrationAppliedType,
  RecordSourceSignatureType,
  RecordSignatureType,
  RecordCommitInfoType,
  RecordArgPreviewType,
  RecordCommitArgsType,
  RecordHistoryCommitType,
  RecordHistoryResultType,
  RecordLoadRequestType,
  RecordLoadSummaryType,
  RecordLoadAnswerType,
  RecordLoadPageType,
  RECORD_ARG_TEXT_CHARS,
  RECORD_ARG_TEXT_BYTES,
  RECORD_ARGS_READ_BYTES,
  // Type aliases
  type Error,
  type RepositoryStatus,
  type GcRequest,
  type GcResult,
  type AsyncOperationStatus,
  type GcStartResult,
  type GcStatusResult,
  type RepositoryRemoval,
  type PackageListItem,
  type PackageInfo,
  type PackageDetails,
  type WorkspaceInfo,
  type WorkspaceCreateRequest,
  type WorkspaceCopyRequest,
  type WorkspaceDeployRequest,
  type SchemaPolicy,
  type InputPolicy,
  type RecordPlan,
  type RecordIndexPlan,
  type InputPlan,
  type RecordDeployStep,
  type RecordDeployState,
  type DeployProgress,
  type WorkspaceDeployResult,
  type WorkspaceDeployProgress,
  type WorkspaceDeployStatus,
  type DatasetStatus,
  type TaskStatus as ApiTaskStatus,
  type DatasetStatusInfo,
  type TaskStatusInfo,
  type WorkspaceStatusSummary,
  type WorkspaceStatusResult,
  type TaskListItem,
  type TaskDetails,
  type DataflowRequest,
  type DataflowStartResult,
  type LogChunk,
  type TaskLogChunk,
  type TaskExecutionResult,
  type DataflowResult,
  type DataflowEvent,
  type ApiExecutionStatus,
  type DataflowExecutionSummary,
  type DataflowBudget,
  type UnitWait,
  type SplitProgress,
  type LoopProgress,
  type ApiDataflowExecutionState,
  type ExecutionHistoryStatus,
  type ExecutionListItem,
  type TreeKind,
  type ListEntry,
  type DatasetStatusDetail,
  type ExecuteLimits,
  type Diagnostic,
  type ExecuteResult,
  type InputRead,
  type CallArg,
  type FunctionDraft,
  type FunctionDraftConflict,
  type FunctionDrafted,
  type FunctionDraftFailure,
  type FunctionDraftEnd,
  type FunctionCallRequest,
  type FunctionSignature,
  type OneShotRequest,
  type SplitCallArg,
  type SplitCallRequest,
  type SplitCallProgress,
  type SplitCallStatus,
  type SplitCallPlan,
  type FunctionCallState,
  type FunctionCallArg,
  type FunctionCallDraft,
  type FunctionCallSummary,
  type FunctionCall,
  type FunctionCallStatus,
  type FunctionCallAnswer,
  type FunctionCallPage,
  type SplitCallReport,
  type MutationsRequest,
  type MutationsResult,
  type RecordHeard,
  type SaveOutcome,
  type NotSaved,
  type SaveEnd,
  type MutationCallRequest,
  type MutationResult,
  type RecordMigrationApplied,
  type RecordSourceSignature,
  type RecordSignature,
  type RecordCommitInfo,
  type RecordArgPreview,
  type RecordCommitArgs,
  type RecordHistoryCommit,
  type RecordHistoryResult,
  type RecordLoadRequest,
  type RecordLoadSummary,
  type RecordLoadAnswer,
  type RecordLoadPage,
} from './api.js';

// Manual composite-record load jobs (RecordLoadStore)
export {
  MAX_LOAD_BYTES,
  RECORD_LOADS_PAGE_DEFAULT,
  RECORD_LOADS_PAGE_MAX,
  RECORD_LOAD_STDERR_MAX_BYTES,
  RecordLoadCancelType,
  type RecordLoadCancel,
  RecordLoadKeepType,
  type RecordLoadKeep,
  RecordLoadExecutionRefType,
  type RecordLoadExecutionRef,
  RecordLoadStateType,
  type RecordLoadState,
  RecordLoadJobType,
  type RecordLoadJob,
  encodeRecordLoadJob,
  decodeRecordLoadJob,
  recordLoadRoots,
} from './record-load.js';

// Dataflow execution state
export {
  type DataflowExecutionStatus,
  type TaskStatus,
  TaskStateType,
  type TaskState,
  DataflowLoadType,
  type DataflowLoad,
  DataflowGraphTaskType,
  type DataflowGraphTask,
  DataflowGraphType,
  type DataflowGraph,
  StageUnitType,
  type StageUnit,
  RequeueReasonType,
  type RequeueReason,
  ExecutionEventType,
  type ExecutionEvent,
  type PartitionProgress,
  DataflowForceType,
  type DataflowForce,
  dataflowForce,
  dataflowForceOption,
  AlignBarrierEntryType,
  type AlignBarrierEntry,
  PinnedOutputType,
  type PinnedOutput,
  DataflowExecutionStateType,
  type DataflowExecutionState,
  decodeDataflowExecutionState,
  ExecutionStateSummaryType,
  type ExecutionStateSummary,
  executionStateSummary,
  waitingTaskCount,
  lastEventSeq,
  // Dataflow run history
  DataflowRunStatusType,
  type DataflowRunStatus,
  TaskExecutionRecordType,
  type TaskExecutionRecord,
  DataflowRunSummaryType,
  type DataflowRunSummary,
  DataflowRunType,
  type DataflowRun,
} from './dataflow.js';

// The sizes e3 cuts a split task's input into pieces at, which a caller
// planning a split call weighs a dataset against
export { PIECE_SIZES, pieceSizesFor, type PieceSizes } from './pieces.js';

// A split task's unit graph, a stage at a time
export {
  UNIT_PLAN_KIND,
  UnitPlanGroupType,
  type UnitPlanGroup,
  UnitPlanStageType,
  type UnitPlanStage,
  UnitPlanType,
  type UnitPlan,
  encodeUnitPlan,
  decodeUnitPlan,
} from './unit-plan.js';
