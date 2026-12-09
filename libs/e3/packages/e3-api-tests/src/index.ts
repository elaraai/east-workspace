/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * e3 API Compliance Tests
 *
 * Shared test suites for verifying e3 API implementations.
 * Works with both local (e3-api-server) and cloud (e3-aws) deployments.
 *
 * @example
 * ```typescript
 * import { describe } from 'node:test';
 * import { createServer } from '@elaraai/e3-api-server';
 * import { allTests, createTestContext, type TestSetup, type TestContext } from '@elaraai/e3-api-tests';
 *
 * const setup: TestSetup<TestContext> = async (t) => {
 *   const ctx = await createTestContext({
 *     baseUrl: 'http://localhost:3000',
 *     getToken: async () => 'test-token',
 *     getReaderToken: async (repo) => readerTokenFor(repo),
 *     cleanup: true,
 *   });
 *   t.after(() => ctx.cleanup());
 *   return ctx;
 * };
 *
 * describe('API compliance', { concurrency: true }, () => {
 *   allTests(setup, () => ({ E3_CREDENTIALS_PATH: '/path/to/creds' }));
 * });
 * ```
 */

// Setup type
export { type TestSetup } from './setup.js';

// Context and configuration
export { createTestContext, type TestConfig, type TestContext } from './context.js';
export { templateWorkspace, type TemplateCopy } from './template.js';

// Fixture creation utilities
export {
  createPackageZip,
  createFunctionPackageZip,
  createDraftsPackageZip,
  createIndexInputsPackageZip,
  DraftJobsType,
  createMultiInputPackageZip,
  createStringPackageZip,
  createTablePackageZip,
  createDiamondPackageZip,
  createParallelMixedPackageZip,
  createFailingDiamondPackageZip,
  createWideParallelPackageZip,
  createSlowDiamondPackageZip,
} from './fixtures.js';

// The loops the loop suites run, for a harness that runs them elsewhere
export {
  ShiftType, ShiftsType, LineType, LinesType, MadeType, madeOf, planLoop, halvingLoop, type PlanLoopParts, type HalvingLoopParts,
} from './loop-fixtures.js';

// CLI utilities
export {
  runE3Command,
  spawnE3Command,
  removeWorkspaceAfter,
  getE3CliPath,
  waitFor,
  writeCliCredentials,
  type CliResult,
  type RunE3Options,
  type RunningCliProcess,
} from './cli.js';

// Diagnostic assertions
export { assertDataflowSucceeded, describeDataflowResult } from './assertions.js';

// Test suites
export { repositoryTests } from './suites/repository.js';
export { packageTests } from './suites/packages.js';
export { workspaceTests } from './suites/workspaces.js';
export { datasetTests } from './suites/datasets.js';
export { datasetPageTests } from './suites/dataset-pages.js';
export { datasetBatchTests } from './suites/dataset-batches.js';
export { datasetTransferTests } from './suites/dataset-transfer.js';
export { dataflowTests } from './suites/dataflow.js';
export { functionTests } from './suites/functions.js';
export { callTests } from './suites/calls.js';
export { functionDraftTests } from './suites/function-drafts.js';
export { indexInputTests } from './suites/index-inputs.js';
export { loopTests } from './suites/loops.js';
export { recordTests } from './suites/records.js';
export { recordLoadTests } from './suites/record-loads.js';
export { keyedRecordTests } from './suites/records-keyed.js';
export { areaRecordTests } from './suites/records-area.js';
export { placeRecordTests } from './suites/records-place.js';
export { seriesRecordTests } from './suites/records-series.js';
export { recordDeployTests } from './suites/record-deploy.js';
export { inputDeployTests } from './suites/input-deploy.js';
export { platformTests } from './suites/platform.js';
export { cliTests } from './suites/cli.js';
export { transferTests } from './suites/transfer.js';
export { packageTransferTests } from './suites/package-transfer.js';
// Not one of apiTestSuites: a host that mounts the bundle routes registers it
export { workspaceBundleTests } from './suites/bundles.js';
// Not one of apiTestSuites: a host whose batch reads have a deadline, over a
// store it can make answer slowly, registers it
export { datasetBatchDeadlineTests, type BatchDeadlineHost } from './suites/dataset-batch-deadline.js';

import type { TestContext } from './context.js';
import type { TestSetup } from './setup.js';
import { repositoryTests } from './suites/repository.js';
import { packageTests } from './suites/packages.js';
import { workspaceTests } from './suites/workspaces.js';
import { datasetTests } from './suites/datasets.js';
import { datasetPageTests } from './suites/dataset-pages.js';
import { datasetBatchTests } from './suites/dataset-batches.js';
import { datasetTransferTests } from './suites/dataset-transfer.js';
import { dataflowTests } from './suites/dataflow.js';
import { functionTests } from './suites/functions.js';
import { callTests } from './suites/calls.js';
import { functionDraftTests } from './suites/function-drafts.js';
import { indexInputTests } from './suites/index-inputs.js';
import { loopTests } from './suites/loops.js';
import { recordTests } from './suites/records.js';
import { recordLoadTests } from './suites/record-loads.js';
import { keyedRecordTests } from './suites/records-keyed.js';
import { areaRecordTests } from './suites/records-area.js';
import { placeRecordTests } from './suites/records-place.js';
import { seriesRecordTests } from './suites/records-series.js';
import { recordDeployTests } from './suites/record-deploy.js';
import { inputDeployTests } from './suites/input-deploy.js';
import { platformTests } from './suites/platform.js';
import { cliTests } from './suites/cli.js';
import { transferTests } from './suites/transfer.js';
import { packageTransferTests } from './suites/package-transfer.js';

/**
 * Every API test suite (excluding CLI tests), by name, in the order
 * {@link allApiTests} registers them.
 *
 * @remarks
 * For a harness that runs the suites in parts — a test file each, to keep
 * each file's time well inside its limit — and checks that its parts name
 * every suite here once, so a suite added here is run there too.
 */
export const apiTestSuites: Readonly<Record<string, (setup: TestSetup<TestContext>) => void>> = {
  repository: repositoryTests,
  packages: packageTests,
  workspaces: workspaceTests,
  datasets: datasetTests,
  datasetPages: datasetPageTests,
  datasetBatches: datasetBatchTests,
  datasetTransfer: datasetTransferTests,
  dataflow: dataflowTests,
  functions: functionTests,
  calls: callTests,
  functionDrafts: functionDraftTests,
  indexInputs: indexInputTests,
  loops: loopTests,
  records: recordTests,
  recordLoads: recordLoadTests,
  keyedRecords: keyedRecordTests,
  areaRecords: areaRecordTests,
  placeRecords: placeRecordTests,
  seriesRecords: seriesRecordTests,
  recordDeploy: recordDeployTests,
  inputDeploy: inputDeployTests,
  packageTransfer: packageTransferTests,
  platform: platformTests,
};

/**
 * Register all API test suites (excluding CLI tests): every suite of
 * {@link apiTestSuites}, in order.
 *
 * CLI tests require additional credentials setup and are registered separately.
 *
 * @param setup - Factory that creates a fresh test context per test
 */
export function allApiTests(setup: TestSetup<TestContext>): void {
  for (const register of Object.values(apiTestSuites)) register(setup);
}

/**
 * Register all test suites including CLI tests.
 *
 * @param setup - Factory that creates a fresh test context per test
 * @param getCredentialsEnv - Function that returns env vars for CLI auth
 */
export function allTests(
  setup: TestSetup<TestContext>,
  getCredentialsEnv: () => Record<string, string>
): void {
  allApiTests(setup);
  cliTests(setup, getCredentialsEnv);
  transferTests(setup, getCredentialsEnv);
}
