/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Storage abstraction layer for e3 repositories.
 *
 * This module provides interfaces that enable e3-core logic to work against
 * different storage backends:
 * - LocalStorage: Filesystem (default, for CLI and local dev)
 * - EfsBackend: AWS EFS (for Lambda/Fargate cloud deployment)
 * - S3DynamoBackend: S3 + DynamoDB (future optimization)
 */

// Interfaces
export {
  // Object store
  type ObjectStore,
  // Reference store
  type RefStore,
  // Locking
  type LockAcquireOptions,
  type LockHandle,
  type LockService,
  type LockState,
  type LockOperation,
  type LockHolderInfo,
  // Logging
  type LogChunk,
  type LogStore,
  // Repository lifecycle
  type RepoStore,
  type RepoStatus,
  type RepoStatusName,
  type RepoMetadata,
  type BatchResult,
  // GC primitives
  type GcRootScanResult,
  type GcObjectEntry,
  type GcObjectScanResult,
  type GcBackendSweepOptions,
  type GcBackendSweepResult,
  // Dataset refs
  type DatasetRefStore,
  // Kept function calls
  type FunctionCallStore,
  type FunctionCallEnd,
  type FunctionCallListOptions,
  type FunctionCallListPage,
  type StoredFunctionCall,
  // Manual composite record loads (durable per-source FIFO queue)
  type RecordLoadStore,
  type RecordLoadEnd,
  type RecordLoadSent,
  type RecordLoadClaim,
  type RecordLoadClaimOptions,
  type RecordLoadListOptions,
  type RecordLoadListPage,
  type StoredRecordLoad,
  // Repository upgrades
  type RepositoryUpgrade,
  // Combined backend
  type StorageBackend,
} from './interfaces.js';

// The transitions every function call store makes of a kept call, which each applies in its own atomic step
export {
  applyCallTransition,
  callEnded,
  callCancelAsked,
  callInputsPinned,
  callExpired,
  callListed,
} from './function-call-transitions.js';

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
} from './record-load-transitions.js';

// Local filesystem implementation
export {
  LocalStorage,
  LocalObjectStore,
  LocalRefStore,
  LocalLockService,
  LocalLogStore,
  LocalRepoStore,
  LocalDatasetRefStore,
  LocalFunctionCallStore,
  LocalRecordLoadStore,
} from './local/index.js';

// In-memory implementation (for testing)
export {
  InMemoryStorage,
  InMemoryRepoStore,
  InMemoryFunctionCallStore,
  InMemoryRecordLoadStore,
} from './in-memory/index.js';
