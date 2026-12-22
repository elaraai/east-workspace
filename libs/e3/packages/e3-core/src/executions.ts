/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Generic task execution APIs for e3 repositories.
 *
 * Provides storage-agnostic APIs for:
 * - Computing execution identity (inputsHash)
 * - Querying execution status and results
 * - Reading execution logs
 * - Evaluating command IR
 *
 * Note: Local process execution is in execution/LocalTaskRunner.ts
 */

import { StringType, compareFor, decodeEastIR } from '@elaraai/east';
import { pathToString, treePathToRefPath, type ExecutionStatus } from '@elaraai/e3-types';
import type { StorageBackend, LogChunk } from './storage/interfaces.js';
import { inputObject } from './dataset-open.js';
import { computeHash } from './objects.js';
import { deliveryLoaded, feedDelivery, loadExecutionSlot } from './record-load-slots.js';
import { isUuidv7, nextUuidv7 } from './uuid.js';

const compareString = compareFor(StringType);

// ============================================================================
// Execution Identity
// ============================================================================

/**
 * Compute the combined hash of input hashes.
 *
 * Used to create a unique identifier for an execution based on its inputs.
 * The order of inputs matters - different orderings produce different hashes.
 *
 * @param inputHashes - Array of input dataset hashes
 * @returns Combined SHA256 hash
 */
export function inputsHash(inputHashes: string[]): string {
  const data = inputHashes.join('\0');
  return computeHash(new TextEncoder().encode(data));
}

// ============================================================================
// Execution Status
// ============================================================================

/**
 * Get execution status for a specific execution.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param taskHash - Hash of the task object
 * @param inHash - Combined hash of input hashes
 * @param executionId - Execution ID (UUIDv7)
 * @returns ExecutionStatus or null if execution doesn't exist
 * @throws {ExecutionCorruptError} If status file exists but cannot be decoded
 */
export async function executionGet(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inHash: string,
  executionId: string
): Promise<ExecutionStatus | null> {
  return storage.refs.executionGet(repo, taskHash, inHash, executionId);
}

/**
 * Get the latest execution status (lexicographically greatest executionId).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param taskHash - Hash of the task object
 * @param inHash - Combined hash of input hashes
 * @returns ExecutionStatus or null if no executions exist
 */
export async function executionGetLatest(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inHash: string
): Promise<ExecutionStatus | null> {
  return storage.refs.executionGetLatest(repo, taskHash, inHash);
}

/**
 * Get the output of the latest successful execution, which its `success`
 * record holds, and that execution's id.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param taskHash - Hash of the task object
 * @param inHash - Combined hash of input hashes
 * @returns The output hash and the execution's id, or null if no successful
 *   execution exists
 */
export async function executionGetOutput(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inHash: string
): Promise<{ outputHash: string; executionId: string } | null> {
  const ids = await storage.refs.executionListIds(repo, taskHash, inHash);
  for (let i = ids.length - 1; i >= 0; i--) {
    const status = await storage.refs.executionGet(repo, taskHash, inHash, ids[i]!);
    if (status?.type === 'success') return { outputHash: status.value.outputHash, executionId: status.value.executionId };
  }
  return null;
}

/**
 * List all execution IDs for a (taskHash, inputsHash) pair.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param taskHash - Hash of the task object
 * @param inHash - Combined hash of input hashes
 * @returns Array of execution IDs (sorted lexicographically ascending)
 */
export async function executionListIds(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inHash: string
): Promise<string[]> {
  return storage.refs.executionListIds(repo, taskHash, inHash);
}

/**
 * List all input hashes that have executions for a given task.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param taskHash - Hash of the task object
 * @returns Array of input hashes
 */
export async function executionListForTask(
  storage: StorageBackend,
  repo: string,
  taskHash: string
): Promise<string[]> {
  return storage.refs.executionListForTask(repo, taskHash);
}

/**
 * List all executions in the repository.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @returns Array of { taskHash, inputsHash } objects
 */
export async function executionList(
  storage: StorageBackend,
  repo: string
): Promise<Array<{ taskHash: string; inputsHash: string }>> {
  return storage.refs.executionList(repo);
}

/**
 * Result of finding the current execution for a task
 */
export interface CurrentExecutionRef {
  /** Hash of the task object */
  taskHash: string;
  /** Combined hash of input hashes */
  inputsHash: string;
  /** Execution ID (UUIDv7) */
  executionId: string;
  /** True if this matches the current workspace input state */
  isCurrent: boolean;
  /** The execution's status, as its record says it now */
  status: ExecutionStatus;
}

/**
 * O(1) lookup of an exact composite load execution by its UUIDv7 across
 * candidate task hashes (Stage 1, delta, Stage 2 index builds, Stage 3 summary
 * merges), using `before: nextUuidv7(executionId), limit: 1` so busy repos with
 * unbounded newer runs still resolve in one index probe per candidate hash.
 *
 * @internal
 */
export async function resolveLoadExecutionById(
  storage: StorageBackend,
  repo: string,
  candidateHashes: readonly string[],
  executionId: string,
): Promise<{
  readonly taskHash: string;
  readonly inputsHash: string;
  readonly executionId: string;
  readonly status: ExecutionStatus;
} | null> {
  if (!isUuidv7(executionId)) return null;
  const before = nextUuidv7(executionId);
  for (const th of candidateHashes) {
    const runs = await storage.refs.executionListRuns(
      repo,
      th,
      before !== null ? { before, limit: 1 } : { limit: 1 },
    );
    const match = runs[0];
    if (match !== undefined && match.executionId === executionId) {
      return {
        taskHash: th,
        inputsHash: match.inputsHash,
        executionId: match.executionId,
        status: match.status,
      };
    }
  }
  return null;
}

/**
 * Find the execution reference for a task in a workspace.
 *
 * This looks up the task's current input hashes from the workspace state, and
 * reads the latest attempt over them. When an input is unassigned, or no
 * attempt is recorded over them, it falls back to the task's latest run, never
 * a unit of it (`RefStore.executionListRuns`). Neither reads the task's
 * history, so it costs the same however long the task has run. It reads the
 * workspace's record once, the task object from memory once it has been read
 * (`taskObjectRead`), and the task's input refs in one call
 * (`DatasetRefStore.readMany`): a UI polls a task's log every second or so.
 * An input that is an index of a record is the index's manifest, found in the
 * record's state, which is read once and then from memory (`inputObject`), as
 * the dataflow keys the task's executions.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param ws - Workspace name
 * @param taskName - Task name
 * @returns Execution reference or null if no executions exist
 */
export async function executionFindCurrent(
  storage: StorageBackend,
  repo: string,
  ws: string,
  taskName: string
): Promise<CurrentExecutionRef | null> {
  // Import here to avoid circular dependency
  const { workspaceResolveTask } = await import('./tasks.js');

  const resolvedTask = await workspaceResolveTask(storage, repo, ws, taskName);

  // Composite record external load task (`<record>.<source>`): strictly
  // workspace-scoped lookup across live state, DataflowRun history, this
  // workspace's record ref `$load.<source>.execution`, and live running
  // attempts matching this workspace's feed — NEVER falling back to repo-wide
  // `executionListRuns` (zero cross-workspace leakage).
  if (resolvedTask.kind === 'load') {
    const loadTask = resolvedTask.value;
    const candidateHashes = loadTask.allTaskHashes;

    const recRefPath = `records/${loadTask.recordName}`;
    const feedRefPath = loadTask.load.feed.type === 'some'
      ? treePathToRefPath(loadTask.load.feed.value)
      : null;
    const refPaths = feedRefPath !== null && feedRefPath !== recRefPath
      ? [recRefPath, feedRefPath]
      : [recRefPath];
    const refMap = await storage.datasets.readMany(repo, ws, refPaths);
    const recRef = refMap.get(recRefPath) ?? null;
    const feedRef = feedRefPath !== null ? (refMap.get(feedRefPath) ?? null) : null;
    const feedHash = feedRef?.type === 'value' && loadTask.load.feed.type === 'some'
      ? await feedDelivery(storage, repo, pathToString(loadTask.load.feed.value), feedRef.value.hash)
      : null;
    const given = recRef?.type === 'value' ? recRef.value.versions : new Map<string, string>();
    const recExecId = given.get(loadExecutionSlot(loadTask.sourceName)) ?? null;

    let best: CurrentExecutionRef | null = null;
    const consider = (cand: CurrentExecutionRef): void => {
      if (best === null || compareString(cand.executionId, best.executionId) > 0) {
        best = cand;
      }
    };
    const isCurrentExec = (execId: string, status: ExecutionStatus): boolean => {
      if (status.type === 'running') return true;
      if (feedHash !== null) {
        return deliveryLoaded(given, loadTask.sourceName, feedHash) && recExecId === execId;
      }
      return recExecId !== null && recExecId === execId;
    };

    const latestState = await storage.runStates(repo).readLatest(repo, ws);
    // Query running manual load separately so queueing newer loads behind it
    // never hides the active runner's live logs; scan recent loads for the
    // latest recorded execution ref so queued/cancelled newer loads never hide
    // a prior failure's logs either.
    const [runningManualPage, recentManualPage] = await Promise.all([
      storage.loads.list(repo, ws, {
        record: loadTask.recordName,
        source: loadTask.sourceName,
        state: 'running',
        limit: 1,
      }),
      storage.loads.list(repo, ws, {
        record: loadTask.recordName,
        source: loadTask.sourceName,
        limit: 20,
      }),
    ]);
    const runningManual = runningManualPage.loads[0];
    const latestManualWithExec = recentManualPage.loads.find(
      (j) => j.execution.type === 'some' && j.execution.value.executionId !== '',
    );

    // 1. Live running attempt — strictly gated on THIS workspace having an
    //    active `in_progress` fed load OR a `running` manual load for `taskName`
    //    (zero cross-workspace leakage of live or crashed runs from sibling workspaces).
    const wsLoadRunning = latestState?.status === 'running'
      && latestState.tasks.get(taskName)?.status === 'in_progress';
    const manualRunning = runningManual !== undefined;
    if (wsLoadRunning || manualRunning) {
      const expectedDeliveryHash = manualRunning ? runningManual.deliveryHash : feedHash;
      const runningLists = await storage.refs.executionListRunningMany(repo, candidateHashes);
      for (const [idx, list] of runningLists.entries()) {
        const th = candidateHashes[idx]!;
        const isPrimaryOrDelta = th === loadTask.stage1.taskHash || th === loadTask.delta?.taskHash;
        for (const item of list) {
          if (item.status.type !== 'running' || item.status.value.unit) continue;
          if (isPrimaryOrDelta && expectedDeliveryHash !== null && item.status.value.inputHashes[0] !== expectedDeliveryHash) continue;
          consider({
            taskHash: th,
            inputsHash: item.inputsHash,
            executionId: item.status.value.executionId,
            isCurrent: true,
            status: item.status,
          });
        }
      }
    }

    // 2. Latest DataflowExecutionState for this workspace (captures live, completed,
    //    and failed fed loads across Stage 1, delta, Stage 2, and Stage 3).
    const stateExec = latestState?.tasks.get(taskName)?.execution;
    if (stateExec?.type === 'some' && stateExec.value.executionId !== '') {
      for (const th of candidateHashes) {
        const status = await storage.refs.executionGet(repo, th, stateExec.value.inputsHash, stateExec.value.executionId);
        if (status !== null) {
          consider({
            taskHash: th,
            inputsHash: stateExec.value.inputsHash,
            executionId: stateExec.value.executionId,
            isCurrent: isCurrentExec(stateExec.value.executionId, status),
            status,
          });
          break;
        }
      }
    }

    // 2b. Latest manual RecordLoadStore job with an execution ref for this workspace & source
    //     (captures running, completed, and failed manual loads without mutating the record ref).
    if (latestManualWithExec?.execution.type === 'some') {
      const execRef = latestManualWithExec.execution.value;
      const status = await storage.refs.executionGet(repo, execRef.taskHash, execRef.inputsHash, execRef.executionId);
      if (status !== null) {
        consider({
          taskHash: execRef.taskHash,
          inputsHash: execRef.inputsHash,
          executionId: execRef.executionId,
          isCurrent: isCurrentExec(execRef.executionId, status),
          status,
        });
      }
    }

    // 3. Recent DataflowRun records for this workspace (only needed when latestState
    //    did not already yield an execution, e.g. latest run was filtered elsewhere).
    if (best === null) {
      const runIds = await storage.refs.dataflowRunList(repo, ws);
      for (let i = runIds.length - 1, checked = 0; i >= 0 && checked < 20; i--, checked++) {
        const run = await storage.refs.dataflowRunGet(repo, ws, runIds[i]!);
        const rec = run?.taskExecutions.get(taskName);
        if (!rec || rec.executionId === '') continue;
        const status = await storage.refs.executionGet(repo, rec.taskHash, rec.inputsHash, rec.executionId);
        if (status !== null) {
          consider({
            taskHash: rec.taskHash,
            inputsHash: rec.inputsHash,
            executionId: rec.executionId,
            isCurrent: isCurrentExec(rec.executionId, status),
            status,
          });
          break;
        }
      }
    }

    // 4. This workspace's own committed `$load.<source>.execution` UUIDv7 via O(1)
    //    exact lookup (covers direct/manual loads even in busy repositories).
    if (recExecId !== null && recExecId !== '' && (best === null || compareString(recExecId, (best as CurrentExecutionRef).executionId) > 0)) {
      const match = await resolveLoadExecutionById(storage, repo, candidateHashes, recExecId);
      if (match !== null) {
        consider({
          taskHash: match.taskHash,
          inputsHash: match.inputsHash,
          executionId: match.executionId,
          isCurrent: isCurrentExec(match.executionId, match.status),
          status: match.status,
        });
      }
    }

    return best;
  }

  const { hash: taskHash, task } = resolvedTask.value;

  // The current input hashes from the workspace: the inputs' refs, in one
  // read, as the store keys them (`inputs/sales` for `.inputs.sales`)
  const refPaths = task.inputs.map(({ path }) => treePathToRefPath(path));
  const refs = await storage.datasets.readMany(repo, ws, [...new Set(refPaths)]);
  const currentInputHashes: string[] = [];
  let allInputsAssigned = true;

  for (const [at, refPath] of refPaths.entries()) {
    const ref = refs.get(refPath);
    // The object the input reads: its dataset's, or, for an index/source of a
    // record, the manifest at the record's state. A state that holds no such
    // index or source has no execution over it.
    const index = task.inputs[at]!.index;
    const source = task.inputs[at]!.source;
    const object = ref === undefined || ref.type !== 'value' ? null
      : await inputObject(
        storage,
        repo,
        ref.value.hash,
        index.type === 'some' ? index.value : null,
        source.type === 'some' ? source.value : null,
      );
    if (object === null) {
      allInputsAssigned = false;
      break;
    }
    currentInputHashes.push(object);
  }

  if (allInputsAssigned) {
    const inHash = inputsHash(currentInputHashes);
    const status = await storage.refs.executionGetLatest(repo, taskHash, inHash);
    if (status !== null) return { taskHash, inputsHash: inHash, executionId: status.value.executionId, isCurrent: true, status };
  }

  // The task's latest run: a split task's units are recorded under its hash
  // too, and are not its runs
  const [latest] = await storage.refs.executionListRuns(repo, taskHash, { limit: 1 });
  if (latest === undefined) return null;
  return { taskHash, inputsHash: latest.inputsHash, executionId: latest.executionId, isCurrent: false, status: latest.status };
}

// ============================================================================
// Log Reading
// ============================================================================

/**
 * Options for reading execution logs
 */
export interface LogReadOptions {
  /** Byte offset to start reading from (default: 0) */
  offset?: number;
  /** Maximum bytes to read (default: 64KB) */
  limit?: number;
}

/**
 * Read execution logs with pagination support.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param taskHash - Hash of the task object
 * @param inHash - Combined hash of input hashes
 * @param executionId - Execution ID (UUIDv7)
 * @param stream - Which log stream to read ('stdout' or 'stderr')
 * @param options - Pagination options
 * @returns Log chunk with data and metadata
 */
export async function executionReadLog(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inHash: string,
  executionId: string,
  stream: 'stdout' | 'stderr',
  options: LogReadOptions = {}
): Promise<LogChunk> {
  return storage.logs.read(repo, taskHash, inHash, executionId, stream, options);
}

// ============================================================================
// Command IR Evaluation
// ============================================================================

/**
 * Evaluate command IR to get exec args — the body of a custom task or of a
 * record step's unit.
 *
 * The IR is an East function: (inputs: Array<String>, output: String) -> Array<String>
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier (for local storage, the path to e3 repository directory)
 * @param commandIrHash - Hash of the IR object
 * @param inputPaths - Paths to staged input files
 * @param outputPath - Path where output should be written
 * @returns Array of strings to exec
 */
export async function evaluateCommandIr(
  storage: StorageBackend,
  repo: string,
  commandIrHash: string,
  inputPaths: string[],
  outputPath: string
): Promise<string[]> {
  const irData = await storage.objects.read(repo, commandIrHash);

  try {
    // Decode as an EastIR bundle so the source map travels with the IR and
    // loc_ids resolve to source locations if compile() throws.
    const eastIr = decodeEastIR<[string[], string], string[]>(irData);
    const compiledFn = eastIr.compile([]);

    // Execute the compiled function with inputPaths and outputPath
    const result = compiledFn(inputPaths, outputPath);

    // Validate result is an array of strings
    if (!Array.isArray(result)) {
      throw new Error(`Command IR returned ${typeof result}, expected array`);
    }
    for (const item of result) {
      if (typeof item !== 'string') {
        throw new Error(`Command IR returned array containing ${typeof item}, expected strings`);
      }
    }

    return result;
  } catch (err) {
    throw new Error(`Failed to evaluate command IR: ${err}`);
  }
}
