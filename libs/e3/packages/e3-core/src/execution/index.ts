/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Task execution for e3: the `TaskRunner` interface, the local runner, and
 * the process, scratch and budget mechanics beneath it.
 */

export {
  type TaskExecuteOptions,
  type TaskResult,
  type TaskRunner,
  type DefaultRunner,
  type RunningExecution,
  type ExecutionLiveness,
  type ExpectedPeakWatch,
  type MergeParts,
  type SplitUnit,
  type SplitScope,
  type UnitRequeue,
  type IntakeSource,
  type IntakeSpec,
  type IntakeOptions,
  type IntakeResult,
  type MutationTargets,
  type MutationWritten,
  type MutationApply,
  type MutationSpec,
  type MutationResult,
} from './interfaces.js';

// A local runner's intake of a delivered collection, on east-c
export { runIntake, type RunIntakeOptions } from './intake.js';

// Where a stock runner's program is on this machine, and why one did not start
export { runnerProgram, startFailure, type RunnerSearch } from './runner-program.js';

// TaskRunner implementations
export { LocalTaskRunner } from './LocalTaskRunner.js';
export { MockTaskRunner, type MockTaskCall, type MockTaskResult, type MockUnitCall } from './MockTaskRunner.js';

// An execution attempt's records, as every runner writes them
export {
  ExecutionAttempt,
  readTaskObject,
  toTaskResult,
  type AttemptRunner,
  type LogAppender,
} from './attempt.js';

// The units a task runs as, wherever they run, and where each one's output is
export {
  UNIT_FILE,
  UNIT_RESULT_FILE,
  UNIT_OUTPUT_DIR,
  UNIT_EMITTED_FILE,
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
} from './unit-forms.js';

// What runs a program whose author named no runner, where runners are
// processes on a machine: a local runner's, a container's and a rack's
export { LOCAL_DEFAULT_RUNNER, localRunnerOf } from './units.js';

// A program's IR bundle, read
export { decodeProgramIR, emittedCollectionType } from './programs.js';

// The patch that follows a program in its execution, a mutation's or that of a
// task whose output is its first input changed, and what the two leave stored:
// what every runner shares; and the patch run where the units' files are in
// memory
export { patchAfter, storeExecution, type ExecutionStored, type ProgramPatch, type ProgramPatched } from './program-patch.js';
export { applyInMemory, type MemoryPatchHost, type MemoryPatchRun, type MemoryPatched, type ProgramInMemory } from './patch-memory.js';

// How a host whose work ran elsewhere looks for an execution's output
export { touchOutput, type OutputOf } from './output-patch.js';

// The engine: a task split into pieces, as the stages its units run in, and
// the driver that runs a task on its own — whose judgement of what still runs
// is this machine's unless its caller gives its runner's
export {
  SplitTask,
  isForEachTask,
  isMergeUnitInputs,
  isSplitTask,
  stageUnits,
  type SplitStage,
  type ThrownUnit,
  type UnitExecutor,
} from './engine.js';
export { executeSplitTask, type SplitTaskDriver } from './LocalTaskRunner.js';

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
} from './loop.js';

// The pieces of a split task, per-item fan-out planning, where a host reads
// the piece size a test sets, and the merge fan-in of its sorted partials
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
} from './pieces.js';
export {
  MERGE_TREE_FANIN,
  mergeComponents,
  planMergeRanges,
  mergeTreeGroups,
  mergeTreeLevels,
  type MergeComponent,
} from './steps.js';

// Graph-free execution (functions / one-shot)
export { runDetached } from './runDetached.js';
export {
  type DetachedArg,
  type DetachedSpec,
  type DetachedResult,
  type DetachedRunOptions,
} from './interfaces.js';

// One-shot: a caller's IR run once under the grant the host's auth gives it,
// and the arguments, limits and result every graph-free call shares
export {
  oneShotExecute,
  oneShotPlatformUse,
  pinCallArguments,
  programRuntime,
  readProgram,
  resolveExecuteLimits,
  resolveJobLimits,
  detachedToExecuteResult,
  invalidExecuteResult,
  type OneShotGrant,
  type OneShotOptions,
  type ExecuteCeilings,
  type ResolvedLimits,
} from './oneShot.js';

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
} from './splitCall.js';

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
} from './functionCall.js';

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
} from './functionDrafts.js';

// A call no store keeps, run within the process that makes it: a local
// repository's (`e3 call -w`)
export { functionCallUnkept, type FunctionCallUnkeptOptions } from './functionCallUnkept.js';

// Persistence-free process helpers (shared by tracked + detached paths), and
// how every process e3 starts runs: its environment, user and group
export {
  marshalInputsToDir,
  stageInput,
  type MarshalInputsOptions,
  spawnAndCapture,
  LONGEST_TIMER_MS,
  type SpawnAndCaptureOptions,
  type SpawnAndCaptureResult,
  type ProcessSettings,
} from './processExec.js';

// A unit's segments placed as its runner reads them, where placing an object
// is a download
export { SegmentFetcher } from './segment-fetch.js';

// An execution environment: its local build, its install for a platform that
// is not this machine's (a rack's), and the reading of the files an
// environment names, which a remote builder does too; and an environment
// built ahead of the call that declares it — an image's, a rack guest's —
// with the link that has e3-core take it as built
export {
  materializeEnvironment, materializeEnvironmentFor, environmentFitsTier, hostEnvironmentPlatform, EnvironmentTargetRefused,
  decodeEnvironmentFile, nodeLockFilename,
  prebuiltEnvironment, linkPrebuiltEnvironment, PREBUILT_ENV_HASH_VAR, PREBUILT_ENV_DIR_VAR,
  type EnvironmentTarget, type EnvironmentTargetReason, type TargetEnvironment, type PrebuiltEnvironment,
} from './environment.js';

// Whether a python environment's lock explains what a failed `uv pip check`
// of it said, which every backend that builds an environment asks alike
export { lockExplainsCheck } from './environment-build.js';

// What a node workspace member's environment keeps once npm has installed its
// workspace whole, which every backend that builds an environment keeps alike
export { keepNodeMembers } from './environment-node-tier.js';

// Scratch directories of local executions
export { sweepScratchDirs } from './scratch.js';

// The budget of an e3 process: its cores and memory, and the guard that
// watches what its runners use
export {
  Budget,
  resolveBudget,
  defaultCores,
  defaultMemory,
  parseMemory,
  unitThreads,
  UNIT_MAX_THREADS,
  DOOR_FRAME_WORKERS,
  type BudgetCapacity,
  type BudgetOptions,
  type BudgetRequest,
  type BudgetSettings,
  type BudgetWaiter,
  type Grant,
  type GrantKind,
  type GuardStop,
  type WatchedRunner,
} from './budget.js';
export {
  defaultMemorySampler,
  type MachineMemory,
  type MeasuredRunner,
  type MemorySampler,
} from './memory.js';

// cgroup v2: the limits of the cgroups this process runs in, and a cgroup of
// its own for each unit where its cgroup is delegated to e3
export { cgroupCpuQuota, cgroupMemoryMax, unitCap } from './cgroups.js';
