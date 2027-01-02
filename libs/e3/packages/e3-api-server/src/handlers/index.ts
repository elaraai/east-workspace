/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

export {
  listRepositories,
  createRepository,
  removeRepository,
  getStatus,
  getRecord,
  startGc,
  getGcStatus,
} from './repository.js';

export {
  listPackages,
  getPackage,
  deletePackage,
} from './packages.js';

export {
  listWorkspaces,
  createWorkspace,
  copyWorkspace,
  getWorkspace,
  getWorkspaceStatus,
  deleteWorkspace,
  startWorkspaceDeploy,
  getWorkspaceDeployStatus,
} from './workspaces.js';

export {
  listDatasets,
  listDatasetsRecursive,
  listDatasetsRecursivePaths,
  listDatasetsWithStatus,
  getDataset,
  getDatasetStatus,
  setDataset,
  getDatasetPage,
  getValuePage,
  findDatasetKey,
  type DatasetFindQuery,
  type DatasetPageWindow,
  type DatasetPageLimits,
  type PinnedCache,
} from './datasets.js';

export {
  findDatasetKeys,
  getDatasetRows,
  getDatasetRuns,
  DATASET_BATCH_MAX,
  DATASET_BATCH_BODY_MAX,
  type DatasetFindKeysRequest,
  type DatasetFindKeysResult,
  type DatasetRowsRequest,
  type DatasetRowsByKeys,
  type DatasetRowsByRuns,
  type DatasetRowsKeysOf,
  type DatasetRunsRequest,
  type DatasetBatchLimits,
} from './dataset-batches.js';

export {
  placeDatasetRuns,
  withinDatasetRuns,
  type DatasetPlaceRequest,
  type DatasetPlacedSegment,
  type DatasetWithinRequest,
} from './dataset-place.js';

export { type KeySearchQuery } from './key-search.js';

export { decodedSegmentStats, keepDecodedSegments, releaseDecodedSegments, DECODED_SEGMENTS_MAX_WEIGHT } from './segments.js';

export {
  listTasks,
  getTask,
} from './tasks.js';

export {
  startDataflow,
  getDataflowStatus,
  getDataflowGraph,
  getTaskLogs,
} from './dataflow.js';

export {
  listPackageFunctions,
  listFunctionsOf,
  describePackageFunction,
  describeFunctionOf,
  callFunctionSync,
  startSplitCall,
  getSplitCallStatus,
  cancelSplitCall,
  type StartSplitCallOptions,
} from './functions.js';

export {
  startFunctionCall,
  startOneShotCall,
  callFunctionInWorkspace,
  getFunctionCallStatus,
  cancelFunctionCall,
  listFunctionCalls,
  getFunctionCall,
  type CallAdmit,
  type DraftAdmit,
  type FunctionCallFilingOptions,
  type FunctionDraftsOptions,
  type StartOneShotCallOptions,
  type StartFunctionCallOptions,
  type CallFunctionInWorkspaceOptions,
  type FunctionCallStatusOptions,
  type CancelFunctionCallOptions,
  type FunctionCallListQuery,
} from './calls.js';

export {
  describeRecord,
  callMutationsSync,
  compactRecord,
  getRecordHistory,
  mutationResultOf,
} from './records.js';
