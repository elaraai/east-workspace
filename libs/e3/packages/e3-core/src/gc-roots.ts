/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The roots gc marks from, read through a backend's ref stores: what each
 * package, deployed workspace, execution and kept call a repository records
 * names.
 *
 * A `RepoStore` serves its gc root scans from these, or from a scan of its own
 * that finds the same roots.
 */

import { StringType, compareFor, decodeBeast2For } from '@elaraai/east';
import {
  WorkspaceRecordType,
  decodeDataflowExecutionState,
  executionStatusRoots,
  functionCallRoots,
  recordLoadRoots,
  type DataflowExecutionState,
} from '@elaraai/e3-types';
import { refPathToKeypath } from './dataset-refs.js';
import type { ExecutionStateStore } from './dataflow/state-store/interfaces.js';
import type { DatasetRefStore, FunctionCallStore, RecordLoadStore, RefStore } from './storage/interfaces.js';

const compareRunId = compareFor(StringType);

/** The calls a scan of a workspace's kept calls reads at a time. */
const CALL_ROOTS_PAGE = 500;

/**
 * The package object each package ref names.
 *
 * @param refs - The backend's ref store
 * @param repo - Repository identifier
 * @returns The package objects' hashes
 */
export async function packageRoots(refs: RefStore, repo: string): Promise<string[]> {
  const roots: string[] = [];
  for (const { name, version } of await refs.packageList(repo)) {
    const hash = await refs.packageResolve(repo, name, version);
    if (hash !== null) roots.push(hash);
  }
  return roots;
}

/**
 * What each deployed workspace names: its package object, and the value and
 * the history of each of its datasets.
 *
 * @remarks
 * A workspace whose record or dataset refs cannot be read names roots that
 * cannot be known, and a sweep without them would delete its data: the scan
 * refuses instead, naming the workspace.
 *
 * @param refs - The backend's ref store
 * @param datasets - The backend's dataset ref store
 * @param repo - Repository identifier
 * @returns The roots' hashes
 * @throws {Error} When a workspace's record or one of its dataset refs cannot
 *   be read
 */
export async function workspaceRoots(refs: RefStore, datasets: DatasetRefStore, repo: string): Promise<string[]> {
  const roots: string[] = [];
  const decoder = decodeBeast2For(WorkspaceRecordType);
  for (const name of await refs.workspaceList(repo)) {
    try {
      const data = await refs.workspaceRead(repo, name);
      if (data === null) continue;
      const record = decoder(data);
      if (record.type === 'none') continue; // not deployed
      roots.push(record.value.packageHash);
      for (const refPath of await datasets.list(repo, name)) {
        const ref = await datasets.read(repo, name, refPath);
        if (ref === null || ref.type !== 'value') continue;
        roots.push(ref.value.hash);
        // Root the version-vector SELF-entry only — a record's head-commit
        // hash (its history root). For plain values the self-entry equals
        // the state hash already rooted above (harmless dupe); a derived
        // dataset has no self-entry, so its inputs' hashes are not rooted
        // here (they stay alive via those inputs' own refs).
        const selfEntry = ref.value.versions.get(refPathToKeypath(refPath));
        if (selfEntry !== undefined) roots.push(selfEntry);
      }
    } catch (err) {
      throw new Error(`gc sweeps nothing while it cannot read what workspace '${name}' names: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return roots;
}

/**
 * What each execution the repository records names: each attempt's roots, and
 * the plan a split task's execution that can resume is in.
 *
 * @param refs - The backend's ref store
 * @param repo - Repository identifier
 * @returns The roots' hashes
 */
export async function executionRoots(refs: RefStore, repo: string): Promise<string[]> {
  const roots: string[] = [];
  for (const { taskHash, inputsHash } of await refs.executionList(repo)) {
    // The plan of a split task's execution that can resume: the `$plan` of
    // the stage it is in. It is the only reference to the pieces it cut and
    // the key ranges it planned, and it lives in a record no other scan
    // reads — unrooted, the sweep takes the plan and everything it records,
    // and a resumed run plans again from scratch. gc walks the plan itself,
    // by its kind tag.
    const planHash = await refs.executionPlanRead(repo, taskHash, inputsHash);
    if (planHash !== null) roots.push(planHash);
    for (const executionId of await refs.executionListIds(repo, taskHash, inputsHash)) {
      const status = await refs.executionGet(repo, taskHash, inputsHash, executionId);
      if (status !== null) roots.push(...executionStatusRoots(status));
    }
  }
  return roots;
}

/**
 * What each call the repository keeps names, while it is kept: its value
 * arguments, the versions of the inputs and the dataset arguments it read, and
 * its value (east-workspace#1554). An expired call is not read, and roots
 * nothing.
 *
 * @param refs - The backend's ref store, whose workspaces the calls are kept
 *   under
 * @param calls - The backend's call store
 * @param repo - Repository identifier
 * @returns The roots' hashes
 */
export async function callRoots(refs: RefStore, calls: FunctionCallStore, repo: string): Promise<string[]> {
  const roots: string[] = [];
  for (const workspace of await refs.workspaceList(repo)) {
    let before: string | undefined;
    do {
      const page = await calls.list(repo, workspace, { limit: CALL_ROOTS_PAGE, ...(before !== undefined && { before }) });
      for (const job of page.calls) roots.push(...functionCallRoots(job));
      before = page.next;
    } while (before !== undefined);
  }
  return roots;
}

/**
 * Object hashes rooted by unexpired manual composite-record load jobs across
 * every workspace (`deliveryHash`, plus committed state/commit hashes).
 *
 * @param refs - Ref store listing the repository's workspaces
 * @param loads - The repository's manual load store
 * @param repo - Repository identifier
 * @returns Root hashes
 */
export async function loadRoots(refs: RefStore, loads: RecordLoadStore, repo: string): Promise<string[]> {
  const roots: string[] = [];
  for (const workspace of await refs.workspaceList(repo)) {
    let before: string | undefined;
    do {
      const page = await loads.list(repo, workspace, { limit: CALL_ROOTS_PAGE, ...(before !== undefined && { before }) });
      for (const job of page.loads) roots.push(...recordLoadRoots(job));
      before = page.next;
    } while (before !== undefined);
  }
  return roots;
}

/**
 * What each active (`running`) dataflow execution state names: its stored
 * graph object (`graphHash`), any split-task `$plan` or completed task output,
 * and every object hash pinned in `alignBarrier` or `pinnedOutputs`.
 *
 * @remarks
 * Protects hashes referenced by an active run's coordinated alignment barrier
 * or pinned non-regressing outputs from being swept by retention-window GC or
 * `$compact` while barred tasks are still reading them.
 *
 * @param states - The repository's execution state store
 * @param repo - Repository identifier
 * @returns The root object hashes
 */
export async function runStateRoots(states: ExecutionStateStore, repo: string): Promise<string[]> {
  // Select only each workspace's latest run (highest UUIDv7 id) so superseded
  // crashed 'running' runs on multi-run stores never pin objects forever, and
  // fail closed on unreadable run states consistent with workspaceRoots.
  const latestByWorkspace = new Map<string, DataflowExecutionState>();
  for (const stored of await states.readStored(repo)) {
    let state: DataflowExecutionState;
    try {
      state = decodeDataflowExecutionState(stored.bytes);
    } catch (err) {
      throw new Error(
        `gc sweeps nothing while it cannot read run state for workspace '${stored.workspace}': ${err instanceof Error ? err.message : String(err)}`
      );
    }
    const prev = latestByWorkspace.get(stored.workspace);
    if (prev === undefined || compareRunId(prev.id, state.id) < 0) {
      latestByWorkspace.set(stored.workspace, state);
    }
  }

  const roots: string[] = [];
  for (const state of latestByWorkspace.values()) {
    if (state.status !== 'running') continue;
    if (state.graphHash.type === 'some' && state.graphHash.value.length > 0) roots.push(state.graphHash.value);
    for (const task of state.tasks.values()) {
      if (task.plan.type === 'some' && task.plan.value.length > 0) roots.push(task.plan.value);
      if (task.outputHash.type === 'some' && task.outputHash.value.length > 0) roots.push(task.outputHash.value);
    }
    for (const entry of state.alignBarrier.values()) {
      if (entry.contentHash.length > 0) roots.push(entry.contentHash);
    }
    for (const pinned of state.pinnedOutputs.values()) {
      if (pinned.hash.length > 0) roots.push(pinned.hash);
    }
  }
  return roots;
}
