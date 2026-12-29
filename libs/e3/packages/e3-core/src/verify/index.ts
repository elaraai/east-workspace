/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Reusable 4-layer formal verification and consistency assurance harness for
 * `@elaraai/e3-core`:
 * - **Layer 1 (`model-check.ts`)**: exhaustive BFS safety + Tarjan SCC weak-fairness
 *   liveness model checker and reusable `e3` concurrency protocol models.
 * - **Layer 2 (`sim-runner.ts`, `sim-cluster.ts`)**: Deterministic Simulation Testing
 *   (DST) with portable `InProcessUnitRunner`, `SimulatedClock`, `FaultInjectingStorage`
 *   / `FaultInjectingStateStore`, Multi-Instance API & Step Functions Amnesia modes,
 *   cloud payload ceiling assertions, and exhaustive `assertReferentialIntegrity`.
 * - **Layer 3 (`record-oracle.ts`)**: multi-segment differential record & index
 *   oracle powered directly by `@elaraai/east` and `@elaraai/east/internal`.
 *
 * @packageDocumentation
 */

export {
  assertModelHolds,
  canonicalStateKey,
  compositeRecordCommitGcModel,
  deployBesideDeployModel,
  deployBesideMutationsModel,
  fedLoadDataflowModel,
  fnv1a128Hex,
  formatModelViolation,
  lockHierarchyModel,
  modelCheck,
  patchLaunchGcModel,
  reactiveDataflowModel,
  recordCommitGcModel,
  recordLoadQueueModel,
  type CompositeRecordCommitGcModelOptions,
  type DeployBesideDeployModelOptions,
  type DeployBesideMutationsModelOptions,
  type FedLoadDataflowModelOptions,
  type LockHierarchyModelOptions,
  type ModelCheckResult,
  type ModelInvariant,
  type ModelLiveness,
  type ModelSpec,
  type ModelStep,
  type ModelViolation,
  type PatchLaunchGcModelOptions,
  type ReactiveDataflowModelOptions,
  type RecordCommitGcModelOptions,
  type RecordLoadQueueModelOptions,
  type TraceStep,
} from './model-check.js';

export {
  AmbiguousWriteError,
  CloudPayloadLimitError,
  DYNAMODB_ITEM_OVERHEAD_BYTES,
  FaultInjectingStateStore,
  FaultInjectingStorage,
  InProcessUnitRunner,
  MAX_DYNAMODB_ITEM_BYTES,
  MAX_SFN_STATE_BYTES,
  ReferentialIntegrityError,
  SFN_ENVELOPE_OVERHEAD_BYTES,
  SimulatedClock,
  SimulatedTransientError,
  assertReferentialIntegrity,
  sfnEnvelopeBytes,
  type FaultPolicy,
  type InProcessUnitRunnerOptions,
  type StorageFaultMetrics,
} from './sim-runner.js';

export {
  SimulatedCluster,
  type SimulatedClusterOptions,
  type SimulatedInstance,
  type StepFunctionAmnesiaOptions,
  type StepFunctionAmnesiaResult,
} from './sim-cluster.js';

export {
  ADVERSARIAL_DATETIMES,
  ADVERSARIAL_FLOATS,
  ADVERSARIAL_INTEGERS,
  ADVERSARIAL_STRINGS,
  SCHEDULE_BOUNDARY_DATETIMES,
  adversarialValueFor,
  checkPureDataType,
  isValidCollectionKeyType,
  runRecordOracleFuzz,
  verifyCollectionManifest,
  verifyRecordInvariants,
  type AdversarialValueOptions,
  type IndexOracleCheck,
  type RecordOracleFuzzConfig,
  type RecordOracleFuzzReport,
  type RecordVerificationSnapshot,
  type VerifiedCollection,
} from './record-oracle.js';
