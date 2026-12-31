/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The contract suites every storage backend runs, and those every runner does:
 * each registers its cases over a backend, or a runner, its caller sets up.
 * e3-core runs them over its local and in-memory backends and its runners;
 * another implementation runs them over its own.
 */

export type { BackendContext, BackendDamage, BackendSetup } from './setup.js';
export { objectStoreTests } from './object-store.js';
export { refStoreTests } from './ref-store.js';
export { datasetRefStoreTests } from './dataset-ref-store.js';
export { lockServiceTests } from './lock-service.js';
export { logStoreTests } from './log-store.js';
export { functionCallStoreTests } from './function-call-store.js';
export { recordLoadStoreTests } from './record-load-store.js';
export { manualLoadTests } from './manual-loads.js';
export { recordSenderTests } from './record-senders.js';
export {
  objectUploadStoreTests,
  OBJECT_UPLOAD_ROWS_TYPE,
  OBJECT_UPLOAD_META_TYPE,
  type ObjectUploadStoreContext,
  type ObjectUploadStoreSetup,
} from './object-upload-store.js';
export { repoStoreTests, type RepositoriesContext, type RepositoriesSetup } from './repo-store.js';
export {
  executionStateStoreTests, type ExecutionStateStoreContext, type ExecutionStateStoreSetup,
} from './execution-state-store.js';
export { dataflowTests } from './dataflow.js';
export { executionCacheTests } from './execution-cache.js';
export { gcTests } from './gc.js';
export { repositoryRecordTests } from './repository-record.js';
export { workspaceStatusTests } from './workspace-status.js';
export { workspaceDeployTests } from './workspace-deploy.js';
export { workspaceCopyTests } from './workspace-copy.js';
export { workspaceBundleTests } from './workspace-bundle.js';
export { defaultRunnerTests, type RunnerContext, type RunnerSetup } from './default-runner.js';
export { outputPatchTests, outputPatchStoreTests } from './output-patch.js';
