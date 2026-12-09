/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

// Types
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
} from './types.js';

// Interfaces
export {
  type DatasetPartUpload,
  type DatasetUploadStore,
  type ObjectUploadStore,
  type DatasetDownloadStore,
  type PackageImportStore,
  type PackageExportStore,
  type WorkspaceDeployStore,
  type RepoGcStore,
  type SplitCallStore,
  type FunctionCallDispatch,
  type RecordLoadDispatch,
  type TransferBackend,
} from './interfaces.js';

// InMemory implementation
export {
  DEFAULT_TRANSFER_PART_BYTES,
  InMemoryTransferBackend,
  type InMemoryTransferBackendOptions,
  type UploadCommitForm,
} from './InMemoryTransferBackend.js';

// The calls of named functions, each run in the process that dispatches it
export {
  InProcessFunctionCallDispatch,
  type InProcessFunctionCallDispatchOptions,
} from './in-process-calls.js';

export {
  DEFAULT_LOAD_LEASE_MS,
  DEFAULT_LOAD_HEARTBEAT_MS,
  DEFAULT_LOAD_CANCEL_POLL_MS,
  InProcessRecordLoadDispatch,
  type InProcessRecordLoadDispatchOptions,
} from './in-process-loads.js';

// Shared processing handlers
export {
  handleProcessExport,
  handleProcessImport,
  type ProcessExportDeps,
  type ProcessExportInput,
  type ProcessImportDeps,
  type ProcessImportInput,
} from './process-files.js';
export {
  handleProcessDeploy,
  handleProcessGc,
  handleProcessSplitCall,
  type ProcessDeployDeps,
  type ProcessDeployInput,
  type ProcessGcDeps,
  type ProcessGcInput,
  type ProcessSplitCallDeps,
  type ProcessSplitCallInput,
} from './process.js';
