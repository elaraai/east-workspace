/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * e3-api-client: TypeScript client library for e3 API server
 *
 * Stateless functions for interacting with an e3 API server.
 * Uses BEAST2 serialization for request/response bodies.
 */

// Types
export {
  ApiTypes, TASK_EXECUTIONS_PAGE_DEFAULT, TASK_EXECUTIONS_PAGE_MAX, RECORD_ARG_TEXT_CHARS, RECORD_ARG_TEXT_BYTES, RECORD_ARGS_READ_BYTES,
  FUNCTION_CALLS_PAGE_DEFAULT, FUNCTION_CALLS_PAGE_MAX,
  RECORD_LOADS_PAGE_DEFAULT, RECORD_LOADS_PAGE_MAX, MAX_LOAD_BYTES,
} from './types.js';
export type {
  RepositoryStatus,
  GcRequest,
  GcResult,
  GcStartResult,
  GcStatusResult,
  AsyncOperationStatus,
  RepositoryRemoval,
  PackageListItem,
  PackageImportResult,
  WorkspaceInfo,
  SchemaPolicy,
  InputPolicy,
  RecordPlan,
  RecordIndexPlan,
  InputPlan,
  WorkspaceDeployResult,
  WorkspaceDeployProgress,
  WorkspaceDeployStatus,
  LockStatus,
  LockProgress,
  DeployProgress,
  RecordDeployState,
  RecordDeployStep,
  IntakeFile,
  IntakeStep,
  WorkspaceStatusResult,
  DatasetStatus,
  DatasetStatusInfo,
  TaskStatus,
  TaskStatusInfo,
  WorkspaceStatusSummary,
  TaskListItem,
  TaskDetails,
  DataflowGraph,
  DataflowGraphTask,
  LogChunk,
  TaskLogChunk,
  TaskExecutionResult,
  DataflowResult,
  DataflowStartResult,
  DataflowEvent,
  ExecutionStatus,
  DataflowExecutionSummary,
  DataflowBudget,
  UnitWait,
  SplitProgress,
  StageUnit,
  RequeueReason,
  DataflowExecutionState,
  ExecutionListItem,
  ExecutionHistoryStatus,
  TreeKind,
  ListEntry,
  DatasetStatusDetail,
  RunnerValue,
  ExecuteLimits,
  Diagnostic,
  ExecuteResult,
  CallArg,
  FunctionDraft,
  FunctionDraftConflict,
  FunctionDrafted,
  FunctionCallRequest,
  FunctionSignature,
  OneShotRequest,
  SplitCallArg,
  SplitCallRequest,
  SplitCallProgress,
  SplitCallStatus,
  SplitCallPlan,
  FunctionCallState,
  FunctionCallArg,
  FunctionCallDraft,
  FunctionCallSummary,
  FunctionCall,
  FunctionCallStatus,
  FunctionCallAnswer,
  FunctionCallPage,
  SplitCallReport,
  MutationsRequest,
  MutationsResult,
  RecordHeard,
  SaveOutcome,
  NotSaved,
  SaveEnd,
  MutationCallRequest,
  MutationResult,
  RecordMigrationApplied,
  RecordSignature,
  RecordCommitInfo,
  RecordArgPreview,
  RecordCommitArgs,
  RecordHistoryCommit,
  RecordHistoryResult,
  RecordLoadState,
  RecordLoadJob,
  RecordLoadRequest,
  RecordLoadSummary,
  RecordLoadAnswer,
  RecordLoadPage,
  ObjectUploadInitResponse,
  ObjectUploadDoneResponse,
} from './types.js';

// HTTP utilities and auth
export {
  ApiError, AuthError, DatasetHashMismatchError, RunsHashMismatchError, fetchWithAuth, fetchWithRetry, requestFetch, get, getConditional, post, put, del, putEmpty,
  parseErrorBody, requestAnswered, retryingRefusal, pollRequestOptions, NO_RETRY, RETRY_REFUSAL_MAX_MS,
} from './http.js';
export type { RequestOptions, RetryOptions, Response, Answered, Conditional } from './http.js';

// Repository
export type { RepositoryRecord } from '@elaraai/e3-types';
export {
  repoStatus,
  repoRecord,
  repoGc,
  repoGcStart,
  repoGcStatus,
  repoCreate,
  repoRemove,
  type RepoRemoveOptions,
} from './repository.js';

// Repos (multi-repo operations)
export { repoList } from './repos.js';

// Packages
export {
  packageList,
  packageGet,
  packageImport,
  packageExport,
  packageRemove,
  pollExport,
} from './packages.js';

// Workspaces
export {
  workspaceList,
  workspaceCreate,
  workspaceCopy,
  workspaceBundle,
  workspaceBundleImport,
  workspaceGet,
  workspaceStatus,
  workspaceStatusSince,
  workspaceLockStatus,
  workspaceRemove,
  workspaceDeploy,
  workspaceExport,
  type WorkspaceDeployOptions,
  type WorkspaceStatusQuery,
  type WorkspaceStatusAnswer,
} from './workspaces.js';

// Datasets
export {
  datasetList,
  datasetListAt,
  datasetListRecursive,
  datasetListRecursivePaths,
  datasetListWithStatus,
  datasetGet,
  datasetGetStream,
  datasetGetPage,
  datasetGetStatus,
  datasetFindKey,
  datasetFindKeys,
  datasetGetRows,
  datasetGetRuns,
  datasetPlace,
  datasetWithin,
  DATASET_BATCH_MAX,
  datasetSet,
  datasetSetStream,
  objectGet,
  collectionGetStream,
  collectionOpen,
  type RemoteCollection,
  type CollectionPage,
  parsePage,
  type DatasetTransferSource,
  type DatasetTransferOptions,
  type DatasetPage,
  type DatasetPageWindow,
  type DatasetFindQuery,
  type DatasetFindResult,
  type DatasetKeySearch,
  type DatasetFindKeysQuery,
  type DatasetFindKeysResult,
  type DatasetRowsQuery,
  type DatasetRowsByKeys,
  type DatasetRowsByRuns,
  type DatasetRowsKeysOf,
  type DatasetRows,
  type DatasetRunsQuery,
  type DatasetRuns,
  type DatasetPlaceQuery,
  type DatasetPlacedSegment,
  type DatasetPlacement,
  type DatasetWithinQuery,
  type DatasetWithin,
} from './datasets.js';

// Tasks
export { taskList, taskGet, taskExecutionList } from './tasks.js';

// Functions / one-shot, and the calls a workspace keeps
export {
  functionList,
  functionDescribe,
  functionCall,
  workspaceFunctionList,
  workspaceFunctionDescribe,
  workspaceFunctionCall,
  workspaceFunctionCallSync,
  workspaceFunctionStart,
  workspaceFunctionCallStatus,
  workspaceFunctionCallCancel,
  workspaceCallList,
  workspaceCallGet,
  CALL_POLL_WAIT_MS,
  type WorkspaceFunctionCallOptions,
  type FunctionCallStartOptions,
  type FunctionCallPollOptions,
  type FunctionCallListQuery,
  oneShotExecute,
  oneShotCall,
  oneShotStart,
  splitCallLaunch,
  splitCallStatus,
  splitCallCancel,
  splitCallExplain,
  splitCall,
  type SplitCallOptions,
  type SplitCallAnswer,
} from './functions.js';

// Which of a call's drafts ended it, or whether its drafts outlasted its
// timeout, read from its result's `draftEnd`, never its stderr
export { functionDraftEnded, functionDraftsOutlasted, type FunctionDraftEnd, type FunctionDraftFailure } from '@elaraai/e3-types';

// Records (describe + mutations + history + compaction + manual composite loads)
export {
  workspaceRecordDescribe,
  workspaceRecordMutations,
  workspaceRecordMutate,
  workspaceRecordCompact,
  workspaceRecordHistory,
  LOAD_POLL_WAIT_MS,
  recordLoadUploadStream,
  recordLoadUpload,
  workspaceRecordLoadStart,
  workspaceRecordLoadStatus,
  workspaceRecordLoadCancel,
  workspaceRecordLoadGet,
  workspaceRecordLoadList,
  workspaceRecordLoad,
  type RecordLoadUploadOptions,
  type RecordLoadUploadResult,
  type RecordLoadStartOptions,
  type RecordLoadPollOptions,
  type RecordLoadListQuery,
  type WorkspaceRecordLoadOptions,
} from './records.js';

// Executions
export {
  dataflowExecute,
  dataflowExecuteLaunch,
  dataflowExecutePoll,
  dataflowEventsRemain,
  dataflowBudget,
  dataflowGraph,
  dataflowCancel,
  taskLogs,
  type DataflowOptions,
  type DataflowPollOptions,
  type DataflowCancelOptions,
  type LogOptions,
  type ExecutionStateOptions,
} from './executions.js';

// Platform functions
export {
  Platform,
  platformImplementation,
  type PlatformImplementationOptions,
  LogOptionsType,
  platform_repo_status,
  platform_repo_gc,
  platform_package_list,
  platform_package_get,
  platform_package_import,
  platform_package_export,
  platform_package_remove,
  platform_workspace_list,
  platform_workspace_create,
  platform_workspace_get,
  platform_workspace_status,
  platform_workspace_remove,
  platform_workspace_deploy,
  platform_workspace_export,
  platform_dataset_list,
  platform_dataset_list_at,
  platform_dataset_get,
  platform_dataset_set,
  platform_task_list,
  platform_task_get,
  platform_dataflow_start,
  platform_dataflow_execute,
  platform_dataflow_graph,
  platform_task_logs,
  platform_function_call,
  platform_one_shot_execute,
} from './platform.js';

// A page's Saves of one record: its line, which makes each once and in the order they were made
export {
  notSent, recordLine, workspaceRecordLine, type LineWord, type NotInEnd, type RecordLine, type RecordLineHost, type RecordSave,
} from './record-saves.js';
