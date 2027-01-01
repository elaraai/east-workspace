/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { NullType, StringType, decodeBeast2For, encodeBeast2For } from '@elaraai/east';
import {
  ExecutionOwnerType, ExecutionStatusType, DataflowRunType, RepositoryRecordType, RepositoryUpgradeProgressType, decodeExecutionStatus,
} from '@elaraai/e3-types';
import type { ExecutionOwner, ExecutionStatus, DataflowRun, RepositoryRecord, RepositoryUpgradeProgress } from '@elaraai/e3-types';
import type { BatchResult, RefStore } from '../interfaces.js';
import {
  isNotFoundError, ExecutionCorruptError, checkHash, checkId, checkName, checkPageLimit, checkWorkspaceHeld,
} from '../../errors.js';
import { isUuidv7 } from '../../uuid.js';
import { isObjectHash } from '../../objects.js';
import { compareUnitKeys } from '../../upgrades/parts.js';
import { OBJECT_CONCURRENCY, eachAtMost } from '../../concurrency.js';
import {
  atomicWriteFile, executionPath, executionRevisionPath, moveRevision, readReplacedFile, readRevision, runOf, runningAttemptOf, runningPath,
  runsPath, workspaceRevisionPath,
} from './localHelpers.js';
import { inWriteTurn, removeStaleLocks } from './LocalLockService.js';

/** A record that names an object by its hash. */
const encodeHash = encodeBeast2For(StringType);
const decodeHash = decodeBeast2For(StringType);
const encodeOwner = encodeBeast2For(ExecutionOwnerType);
const decodeOwner = decodeBeast2For(ExecutionOwnerType);

/** An attempt's place in its task's index of running attempts: its name says
 *  which attempt, and it holds an East `null`. */
const RUNNING_PLACE = encodeBeast2For(NullType)(null);

/** A run's place in its task's index of runs: its name says which run, and it
 *  holds an East `null`. */
const RUN_PLACE = RUNNING_PLACE;

/** The repository record's file, at the repository's root. */
export const REPOSITORY_RECORD_FILE = 'repository.beast2';

/** The file of the store upgrade under way, beside the repository record:
 *  there only while a step is. */
export const REPOSITORY_UPGRADE_FILE = 'repository-upgrade.beast2';

/** Encodes a repository record as a local repository keeps it. */
export const encodeRepositoryRecord: (record: RepositoryRecord) => Uint8Array = encodeBeast2For(RepositoryRecordType);
const decodeRepositoryRecord = decodeBeast2For(RepositoryRecordType);
const encodeUpgradeProgress = encodeBeast2For(RepositoryUpgradeProgressType);
const decodeUpgradeProgress = decodeBeast2For(RepositoryUpgradeProgressType);

/**
 * Reads a record that names an object, or `null` when there is none or it is
 * not a hash: what it names becomes an object's path, so a torn or edited
 * record is none.
 */
async function readHash(file: string): Promise<string | null> {
  let data: Buffer;
  try {
    data = await readReplacedFile(file);
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
  try {
    const hash = decodeHash(data);
    return isObjectHash(hash) ? hash : null;
  } catch {
    return null;
  }
}

/** Removes a file, if it is there. */
async function unlinkIfPresent(file: string): Promise<void> {
  try {
    await fs.unlink(file);
  } catch (err) {
    if (!isNotFoundError(err)) throw err;
  }
}

/**
 * Local filesystem implementation of RefStore.
 *
 * The `repo` parameter is the path to the e3 repository directory. Every
 * record is an East value in beast2:
 * - `repository.beast2`: the repository record;
 * - `repository-upgrade.beast2`: the store upgrade under way, and where its
 *   last part stopped, while one is;
 * - `packages/<name>/<version>.beast2`: a package object's hash;
 * - `workspaces/<ws>.beast2`: a workspace's record, which the caller encodes;
 * - `workspaces/<ws>/revision.beast2`: the workspace's revision token, and
 *   `executions/revision.beast2` the repository's execution revision token,
 *   each a String written anew by the writes that move it;
 * - `executions/<task>/<inputs>/<id>/status.beast2` and `owner.beast2`: an
 *   execution attempt and the orchestrator that launched it;
 * - `executions/<task>/<inputs>/plan.beast2`: the `$plan` a split task's
 *   execution is in;
 * - `running/<task>/<inputs>.<id>.beast2`: an attempt's place in its task's
 *   index of the attempts recorded running, an East `null`;
 * - `runs/<task>/<id>.<inputs>.beast2`: a run's place in its task's index of
 *   its runs — its own attempts, never a split task's units — an East `null`;
 * - `adoptions/<ab>/<rest>.beast2`: the manifest a delivery became;
 * - `dataflows/<ws>/<runId>.beast2`: a run's record.
 *
 * Each record is replaced whole, staged and renamed over
 * (`atomicWriteFile`), and read in its file's turn (`readReplacedFile`), so
 * a poll in the process writing a record never holds it open across the
 * rename, which Windows refuses.
 */
export class LocalRefStore implements RefStore {
  // -------------------------------------------------------------------------
  // Repository Record
  // -------------------------------------------------------------------------

  async repositoryRead(repo: string): Promise<RepositoryRecord | null> {
    let data: Buffer;
    try {
      data = await readReplacedFile(path.join(repo, REPOSITORY_RECORD_FILE));
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
    // One that does not decode is not a record this e3 reads: an older e3
    // wrote the repository.
    try {
      return decodeRepositoryRecord(data);
    } catch {
      return null;
    }
  }

  async repositoryWrite(repo: string, record: RepositoryRecord): Promise<void> {
    await atomicWriteFile(path.join(repo, REPOSITORY_RECORD_FILE), encodeRepositoryRecord(record));
  }

  async repositoryUpgradeRead(repo: string): Promise<RepositoryUpgradeProgress | null> {
    let data: Buffer;
    try {
      data = await readReplacedFile(path.join(repo, REPOSITORY_UPGRADE_FILE));
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
    // One that does not decode says nowhere a step stopped, so the step under
    // way starts again, which a step's idempotence makes safe.
    try {
      return decodeUpgradeProgress(data);
    } catch {
      return null;
    }
  }

  async repositoryUpgradeWrite(repo: string, progress: RepositoryUpgradeProgress | null): Promise<void> {
    const file = path.join(repo, REPOSITORY_UPGRADE_FILE);
    if (progress === null) await unlinkIfPresent(file);
    else await atomicWriteFile(file, encodeUpgradeProgress(progress));
  }

  // -------------------------------------------------------------------------
  // Package References
  // -------------------------------------------------------------------------

  /** Path to a package ref: packages/<name>/<version>.beast2 */
  private packagePath(repo: string, name: string, version: string): string {
    checkName('package', name);
    checkName('package version', version);
    return path.join(repo, 'packages', name, `${version}.beast2`);
  }

  async packageList(repo: string): Promise<{ name: string; version: string }[]> {
    const packagesDir = path.join(repo, 'packages');
    const packages: { name: string; version: string }[] = [];

    try {
      const names = await fs.readdir(packagesDir);
      for (const name of names) {
        const nameDir = path.join(packagesDir, name);
        const stat = await fs.stat(nameDir);
        if (stat.isDirectory()) {
          const versions = await fs.readdir(nameDir);
          for (const version of versions) {
            // In-flight or crash-orphaned staging files end in `.partial`.
            if (!version.endsWith('.beast2')) continue;
            packages.push({ name, version: version.slice(0, -'.beast2'.length) });
          }
        }
      }
    } catch (err) {
      // Only suppress ENOENT - directory may not exist yet
      if (!isNotFoundError(err)) {
        throw err;
      }
    }

    return packages;
  }

  /** Lists the package's directory, `packages/<name>`: a `.beast2` file per
   *  version. */
  async packageVersions(repo: string, name: string): Promise<string[]> {
    checkName('package', name);
    let entries: string[];
    try {
      entries = await fs.readdir(path.join(repo, 'packages', name));
    } catch (err) {
      if (isNotFoundError(err)) return [];
      throw err;
    }
    // In-flight or crash-orphaned staging files end in `.partial`.
    return entries.filter((entry) => entry.endsWith('.beast2')).map((entry) => entry.slice(0, -'.beast2'.length));
  }

  async packageResolve(repo: string, name: string, version: string): Promise<string | null> {
    return readHash(this.packagePath(repo, name, version));
  }

  async packageWrite(repo: string, name: string, version: string, hash: string): Promise<void> {
    await atomicWriteFile(this.packagePath(repo, name, version), encodeHash(hash));
  }

  async packageRemove(repo: string, name: string, version: string): Promise<void> {
    await unlinkIfPresent(this.packagePath(repo, name, version));

    // Try to remove the package name directory if empty
    const packageDir = path.join(repo, 'packages', name);
    try {
      await fs.rmdir(packageDir);
    } catch {
      // Directory not empty, that's fine
    }
  }

  // -------------------------------------------------------------------------
  // Workspace State
  // -------------------------------------------------------------------------

  /** Path to a workspace's state: workspaces/<ws>.beast2 */
  private workspacePath(repo: string, name: string): string {
    checkName('workspace', name);
    return path.join(repo, 'workspaces', `${name}.beast2`);
  }

  async workspaceList(repo: string): Promise<string[]> {
    const workspacesDir = path.join(repo, 'workspaces');
    const names: string[] = [];

    try {
      const entries = await fs.readdir(workspacesDir);
      for (const entry of entries) {
        if (entry.endsWith('.beast2')) {
          names.push(entry.slice(0, -7)); // Remove .beast2 extension
        }
      }
    } catch (err) {
      // Only suppress ENOENT - directory may not exist yet
      if (!isNotFoundError(err)) {
        throw err;
      }
    }

    return names;
  }

  /** Lists the workspaces and reads each one's record, a few at a time, in
   *  the order the listing names them: one removed between the two is left
   *  out. */
  async workspaceReadAll(repo: string): Promise<Map<string, Uint8Array>> {
    const names = await this.workspaceList(repo);
    const read: Array<Uint8Array | null> = new Array<Uint8Array | null>(names.length);
    await eachAtMost(names.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
      read[i] = await this.readWorkspaceRecord(repo, names[i]!);
    });
    const records = new Map<string, Uint8Array>();
    names.forEach((name, i) => {
      const record = read[i];
      if (record !== null && record !== undefined) records.set(name, record);
    });
    return records;
  }

  /** A workspace's record as stored, or `null` when there is none: what
   *  `workspaceRead`, `workspaceReadAll` and `workspaceRevision` read by. */
  private async readWorkspaceRecord(repo: string, name: string): Promise<Uint8Array | null> {
    try {
      return await readReplacedFile(this.workspacePath(repo, name));
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
  }

  async workspaceRead(repo: string, name: string): Promise<Uint8Array | null> {
    return this.readWorkspaceRecord(repo, name);
  }

  /** Changes a workspace's record in its turn, which no other write or removal
   *  of it shares: a lock of its own, beside whichever the caller holds on the
   *  workspace. A workspace's name holds no `~`, so the resource is no
   *  workspace's. */
  private inRecordTurn(repo: string, name: string, change: (file: string) => Promise<void>): Promise<void> {
    const file = this.workspacePath(repo, name);
    return inWriteTurn(repo, `${name}~record`, () => change(file));
  }

  async workspaceWrite(repo: string, name: string, state: Uint8Array, held: Uint8Array | null): Promise<void> {
    await this.inRecordTurn(repo, name, async (file) => {
      checkWorkspaceHeld(name, await this.readWorkspaceRecord(repo, name), held);
      // Atomic stage-and-rename: a concurrent reader sees the old or new complete
      // state, never a 0-byte truncation window.
      await atomicWriteFile(file, state);
    });
    await moveRevision(workspaceRevisionPath(repo, name));
  }

  /**
   * Removes a workspace: its state, and with it everything kept under its
   * name — its dataset refs and its dataflow execution state in
   * `workspaces/<ws>/`, its run records in `dataflows/<ws>/`, and the locks
   * its dataflows and dataset writes left when they exited — so none of it
   * passes to a workspace of the same name. A lock a live process holds is
   * left for it to release.
   */
  async workspaceRemove(repo: string, name: string): Promise<void> {
    await this.inRecordTurn(repo, name, unlinkIfPresent);
    await fs.rm(path.join(repo, 'workspaces', name), { recursive: true, force: true });
    await fs.rm(this.dataflowDir(repo, name), { recursive: true, force: true });
    // A workspace's name holds neither `#` nor `~`, which join the parts of
    // the locks named after it, so only its own begin this way. The one by its
    // own name is the caller's, and stays: what goes is a turn beside it, left
    // by a process that was killed as it removed a dead one.
    await removeStaleLocks(repo, (resource) => resource === name || resource.startsWith(`${name}#`) || resource.startsWith(`${name}~`));
  }

  /** A removal takes everything under the workspace's name at once — its
   *  directory, and its runs' — so there is nothing to sweep. */
  workspaceSweep(_repo: string, _cursor?: string): Promise<BatchResult> {
    return Promise.resolve({ status: 'done', deleted: 0 });
  }

  /**
   * The workspace's token beside the repository's execution token: a
   * workspace from before tokens were kept, which nothing has written since,
   * has an empty one, as does a repository no execution has been written in.
   */
  async workspaceRevision(repo: string, name: string): Promise<string | null> {
    const own = await readRevision(workspaceRevisionPath(repo, name));
    if (own === null && (await this.readWorkspaceRecord(repo, name)) === null) return null;
    const executions = await readRevision(executionRevisionPath(repo));
    return `${own ?? ''}:${executions ?? ''}`;
  }

  // -------------------------------------------------------------------------
  // Execution Cache (with execution history)
  // -------------------------------------------------------------------------

  async executionGet(repo: string, taskHash: string, inputsHash: string, executionId: string): Promise<ExecutionStatus | null> {
    const data = await this.executionReadBytes(repo, taskHash, inputsHash, executionId);
    if (data === null) {
      return null;
    }

    try {
      return decodeExecutionStatus(data);
    } catch (err) {
      throw new ExecutionCorruptError(
        taskHash,
        inputsHash,
        err instanceof Error ? err : new Error(String(err))
      );
    }
  }

  /** Reads the attempt's `status.beast2` as it is. */
  async executionReadBytes(repo: string, taskHash: string, inputsHash: string, executionId: string): Promise<Uint8Array | null> {
    try {
      return await readReplacedFile(path.join(executionPath(repo, taskHash, inputsHash, executionId), 'status.beast2'));
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  /**
   * Writes an attempt's `status.beast2`, and keeps its place in its task's
   * index of running attempts: put there before a `running` status is
   * written, and taken away once any other is, so the index holds every
   * attempt recorded running, whatever a crash between the two writes leaves.
   * A run — an attempt that is no unit's — is put in its task's index of runs
   * before its status is written, so a crash between the two leaves at most a
   * place no record backs; and its write moves the repository's execution
   * token, where a unit's leaves it, since a workspace's status answers
   * nothing of a unit.
   */
  async executionWrite(repo: string, taskHash: string, inputsHash: string, executionId: string, status: ExecutionStatus): Promise<void> {
    const execDir = executionPath(repo, taskHash, inputsHash, executionId);
    const place = runningPath(repo, taskHash, inputsHash, executionId);
    if (status.type === 'running') await atomicWriteFile(place, RUNNING_PLACE);
    if (!status.value.unit) await atomicWriteFile(runsPath(repo, taskHash, executionId, inputsHash), RUN_PLACE);

    // A single execution rewrites status.beast2 several times over its lifetime
    // (running → success/failed). A bare overwrite truncates the file to 0 bytes
    // mid-write, which a concurrent reader (e.g. a workspace-status poll calling
    // executionGet) decodes as "Data too short for Beast2 format". Stage-and-
    // rename makes each update atomic, so a reader only ever sees a complete
    // status object.
    const encoder = encodeBeast2For(ExecutionStatusType);
    await atomicWriteFile(path.join(execDir, 'status.beast2'), encoder(status));

    if (status.type !== 'running') await unlinkIfPresent(place);
    if (!status.value.unit) await moveRevision(executionRevisionPath(repo));
  }

  /**
   * Deletes an attempt's status and owner, and then its places in the index of
   * running attempts and its task's index of runs, and each directory it
   * leaves empty: the attempt's, its inputs', and its task's.
   */
  async executionDelete(repo: string, taskHash: string, inputsHash: string, executionId: string): Promise<void> {
    const execDir = executionPath(repo, taskHash, inputsHash, executionId);
    await unlinkIfPresent(path.join(execDir, 'status.beast2'));
    await unlinkIfPresent(path.join(execDir, 'owner.beast2'));
    await unlinkIfPresent(runningPath(repo, taskHash, inputsHash, executionId));
    await unlinkIfPresent(runsPath(repo, taskHash, executionId, inputsHash));
    await moveRevision(executionRevisionPath(repo));
    for (const dir of [execDir, executionPath(repo, taskHash, inputsHash), path.join(repo, 'executions', taskHash)]) {
      try {
        await fs.rmdir(dir);
      } catch {
        return; // Not empty: an attempt, a log or a plan pointer is left in it
      }
    }
  }

  async executionListIds(repo: string, taskHash: string, inputsHash: string): Promise<string[]> {
    const inputDir = executionPath(repo, taskHash, inputsHash);

    try {
      const entries = await fs.readdir(inputDir);
      // An attempt's directory is named by its UUIDv7, so the latest sorts last.
      return entries.filter(isUuidv7).sort();
    } catch (err) {
      if (isNotFoundError(err)) {
        return [];
      }
      throw err;
    }
  }

  /** Lists the attempts' directories, and reads each one's status file. */
  async executionListAttempts(repo: string, taskHash: string, inputsHash: string): Promise<Array<{ executionId: string; status: ExecutionStatus | null }>> {
    const ids = await this.executionListIds(repo, taskHash, inputsHash);
    const attempts = await Promise.all(ids.map(async (executionId) => {
      const data = await this.executionReadBytes(repo, taskHash, inputsHash, executionId);
      if (data === null) return null; // deleted meanwhile
      let status: ExecutionStatus | null;
      try {
        status = decodeExecutionStatus(data);
      } catch {
        status = null;
      }
      return { executionId, status };
    }));
    return attempts.filter((attempt): attempt is { executionId: string; status: ExecutionStatus | null } => attempt !== null);
  }

  /** The latest attempt over the inputs, or `null` when there is none: what
   *  `executionGetLatest` and every listing that reads the latest read by. */
  private async latestAttempt(repo: string, taskHash: string, inputsHash: string): Promise<ExecutionStatus | null> {
    const ids = await this.executionListIds(repo, taskHash, inputsHash);
    if (ids.length === 0) {
      return null;
    }
    // Get the lexicographically greatest (latest) execution
    const latestId = ids[ids.length - 1]!;
    return this.executionGet(repo, taskHash, inputsHash, latestId);
  }

  async executionGetLatest(repo: string, taskHash: string, inputsHash: string): Promise<ExecutionStatus | null> {
    return this.latestAttempt(repo, taskHash, inputsHash);
  }

  /** Each execution's latest attempt, read side by side: a local directory
   *  read is cheap, and the one-call contract is for a store elsewhere. */
  async executionGetLatestMany(
    repo: string,
    executions: readonly { taskHash: string; inputsHash: string }[],
  ): Promise<Array<ExecutionStatus | null>> {
    // Every name checked before anything is read, so a batch naming one not
    // of its form reads nothing.
    for (const { taskHash, inputsHash } of executions) executionPath(repo, taskHash, inputsHash);
    const latest: Array<ExecutionStatus | null> = new Array<ExecutionStatus | null>(executions.length);
    await eachAtMost(executions.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
      const { taskHash, inputsHash } = executions[i]!;
      latest[i] = await this.latestAttempt(repo, taskHash, inputsHash);
    });
    return latest;
  }

  async executionList(repo: string): Promise<{ taskHash: string; inputsHash: string }[]> {
    const executionsDir = path.join(repo, 'executions');
    const result: { taskHash: string; inputsHash: string }[] = [];

    try {
      const taskDirs = await fs.readdir(executionsDir);

      for (const taskHash of taskDirs) {
        if (!isObjectHash(taskHash)) continue;

        const taskDir = path.join(executionsDir, taskHash);
        const stat = await fs.stat(taskDir);
        if (!stat.isDirectory()) continue;

        const inputsDirs = await fs.readdir(taskDir);
        for (const inputsHash of inputsDirs) {
          if (isObjectHash(inputsHash)) {
            result.push({ taskHash, inputsHash });
          }
        }
      }
    } catch (err) {
      if (!isNotFoundError(err)) {
        throw err;
      }
    }

    return result;
  }

  async executionListForTask(repo: string, taskHash: string): Promise<string[]> {
    checkHash('task hash', taskHash);
    const taskDir = path.join(repo, 'executions', taskHash);

    try {
      const entries = await fs.readdir(taskDir);
      return entries.filter(isObjectHash);
    } catch (err) {
      if (!isNotFoundError(err)) {
        throw err;
      }
      return [];
    }
  }

  async executionListLatest(repo: string, taskHash: string): Promise<Array<{ inputsHash: string; status: ExecutionStatus }>> {
    // Local FS: compose from per-inputsHash lookups, in parallel — directory
    // reads are cheap here; the single-round-trip contract matters for
    // remote backends.
    const inputsHashes = await this.executionListForTask(repo, taskHash);
    const entries = await Promise.all(
      inputsHashes.map(async (inputsHash) => {
        const status = await this.latestAttempt(repo, taskHash, inputsHash);
        return status ? { inputsHash, status } : null;
      })
    );
    return entries.filter((e): e is { inputsHash: string; status: ExecutionStatus } => e !== null);
  }

  /**
   * Lists the task's index of running attempts, `running/<taskHash>`, and
   * reads the latest attempt of each inputs it names, keeping those recorded
   * running.
   */
  async executionListRunning(repo: string, taskHash: string): Promise<Array<{ inputsHash: string; status: ExecutionStatus }>> {
    return this.runningOf(repo, taskHash);
  }

  /** The task's attempts recorded running: what `executionListRunning` and
   *  `executionListRunningMany` read by. */
  private async runningOf(repo: string, taskHash: string): Promise<Array<{ inputsHash: string; status: ExecutionStatus }>> {
    let names: string[];
    try {
      names = await fs.readdir(runningPath(repo, taskHash));
    } catch (err) {
      if (isNotFoundError(err)) return [];
      throw err;
    }
    const inputs = new Set<string>();
    for (const name of names) {
      const attempt = runningAttemptOf(name);
      if (attempt !== null) inputs.add(attempt.inputsHash);
    }
    const listed = await Promise.all([...inputs].map(async (inputsHash): Promise<{ inputsHash: string; status: ExecutionStatus } | null> => {
      const status = await this.latestAttempt(repo, taskHash, inputsHash);
      return status?.type === 'running' ? { inputsHash, status } : null;
    }));
    return listed.filter((entry): entry is { inputsHash: string; status: ExecutionStatus } => entry !== null);
  }

  /** Each task's attempts recorded running, read side by side. */
  async executionListRunningMany(repo: string, taskHashes: readonly string[]): Promise<Array<Array<{ inputsHash: string; status: ExecutionStatus }>>> {
    for (const taskHash of taskHashes) checkHash('task hash', taskHash);
    const running: Array<Array<{ inputsHash: string; status: ExecutionStatus }>> = new Array(taskHashes.length);
    await eachAtMost(taskHashes.map((_, i) => i), OBJECT_CONCURRENCY, async (i) => {
      running[i] = await this.runningOf(repo, taskHashes[i]!);
    });
    return running;
  }

  /**
   * Lists the task's index of runs, `runs/<taskHash>`, the latest first, and
   * reads the record of each run on the page, passing over a place no record
   * backs, and reading on past it until the page is full or the index ends.
   */
  async executionListRuns(
    repo: string,
    taskHash: string,
    { before, limit }: { before?: string; limit: number },
  ): Promise<Array<{ inputsHash: string; executionId: string; status: ExecutionStatus }>> {
    if (before !== undefined) checkId('execution id', before);
    checkPageLimit(limit);
    let names: string[];
    try {
      names = await fs.readdir(runsPath(repo, taskHash));
    } catch (err) {
      if (isNotFoundError(err)) return [];
      throw err;
    }
    const places = names
      .map(runOf)
      .filter((place): place is { executionId: string; inputsHash: string } =>
        place !== null && (before === undefined || compareUnitKeys(place.executionId, before) < 0))
      .sort((a, b) => compareUnitKeys(b.executionId, a.executionId));
    const runs: Array<{ inputsHash: string; executionId: string; status: ExecutionStatus }> = [];
    for (let at = 0; at < places.length && runs.length < limit;) {
      const batch = places.slice(at, at + limit - runs.length);
      const read = await Promise.all(batch.map(async ({ executionId, inputsHash }) => {
        const status = await this.executionGet(repo, taskHash, inputsHash, executionId);
        return status === null ? null : { inputsHash, executionId, status };
      }));
      for (const run of read) if (run !== null) runs.push(run);
      at += batch.length;
    }
    return runs;
  }

  /**
   * Writes the owner record: executions/<taskHash>/<inputsHash>/<executionId>/owner.beast2
   */
  async executionOwnerWrite(repo: string, taskHash: string, inputsHash: string, executionId: string, owner: ExecutionOwner): Promise<void> {
    await atomicWriteFile(path.join(executionPath(repo, taskHash, inputsHash, executionId), 'owner.beast2'), encodeOwner(owner));
  }

  async executionOwnerRead(repo: string, taskHash: string, inputsHash: string, executionId: string): Promise<ExecutionOwner | null> {
    let data: Buffer;
    try {
      data = await readReplacedFile(path.join(executionPath(repo, taskHash, inputsHash, executionId), 'owner.beast2'));
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }
    // The owner is advisory: one that does not decode is treated as
    // unrecorded, so the stale-`running` repair — which needs a recorded, dead
    // owner — leaves the execution alone.
    try {
      return decodeOwner(data);
    } catch {
      return null;
    }
  }

  /**
   * Writes the plan pointer: executions/<taskHash>/<inputsHash>/plan.beast2,
   * the `$plan`'s hash, or removes it to clear it.
   */
  async executionPlanWrite(repo: string, taskHash: string, inputsHash: string, planHash: string | null): Promise<void> {
    const file = path.join(executionPath(repo, taskHash, inputsHash), 'plan.beast2');
    if (planHash === null) await unlinkIfPresent(file);
    else await atomicWriteFile(file, encodeHash(planHash));
  }

  async executionPlanRead(repo: string, taskHash: string, inputsHash: string): Promise<string | null> {
    return readHash(path.join(executionPath(repo, taskHash, inputsHash), 'plan.beast2'));
  }

  // -------------------------------------------------------------------------
  // Adoption Memo
  // -------------------------------------------------------------------------

  /**
   * Path to an adoption memo entry: adoptions/<hash[0..2]>/<hash[2..]>.beast2,
   * or null for a name that is not a SHA-256 in lowercase hex — a client names
   * the hash a transfer init asks after, so nothing else is joined into a path.
   */
  private adoptionPath(repo: string, sourceHash: string): string | null {
    if (!isObjectHash(sourceHash)) return null;
    return path.join(repo, 'adoptions', sourceHash.slice(0, 2), `${sourceHash.slice(2)}.beast2`);
  }

  async adoptionWrite(repo: string, sourceHash: string, manifestHash: string): Promise<void> {
    checkHash('object hash', sourceHash);
    await atomicWriteFile(this.adoptionPath(repo, sourceHash)!, encodeHash(manifestHash));
  }

  async adoptionRead(repo: string, sourceHash: string): Promise<string | null> {
    const entry = this.adoptionPath(repo, sourceHash);
    return entry === null ? null : readHash(entry);
  }

  async adoptionList(repo: string): Promise<Array<{ sourceHash: string; manifestHash: string | null }>> {
    const root = path.join(repo, 'adoptions');
    const listed: Array<{ sourceHash: string; manifestHash: string | null }> = [];
    let prefixes: string[];
    try {
      prefixes = await fs.readdir(root);
    } catch (err) {
      if (isNotFoundError(err)) return listed;
      throw err;
    }
    for (const prefix of prefixes) {
      let names: string[];
      try {
        names = await fs.readdir(path.join(root, prefix));
      } catch (err) {
        if (isNotFoundError(err) || (err as NodeJS.ErrnoException).code === 'ENOTDIR') continue;
        throw err;
      }
      for (const name of names) {
        // In-flight or crash-orphaned staging files end in `.partial`.
        if (!name.endsWith('.beast2')) continue;
        const sourceHash = `${prefix}${name.slice(0, -'.beast2'.length)}`;
        if (!isObjectHash(sourceHash)) continue;
        listed.push({ sourceHash, manifestHash: await readHash(path.join(root, prefix, name)) });
      }
    }
    return listed;
  }

  /** Removes an entry. Its directory is left, even once empty: removing it
   *  could race another entry's write into it. */
  async adoptionDelete(repo: string, sourceHash: string): Promise<void> {
    const entry = this.adoptionPath(repo, sourceHash);
    if (entry !== null) await unlinkIfPresent(entry);
  }

  // -------------------------------------------------------------------------
  // Dataflow Run History
  // -------------------------------------------------------------------------

  private dataflowDir(repo: string, workspace: string): string {
    checkName('workspace', workspace);
    return path.join(repo, 'dataflows', workspace);
  }

  /** A run's record, named by its id, a UUIDv7 — which a package being
   *  imported names, so nothing else becomes a path. */
  private dataflowRunPath(repo: string, workspace: string, runId: string): string {
    checkId('run id', runId);
    return path.join(this.dataflowDir(repo, workspace), `${runId}.beast2`);
  }

  async dataflowRunGet(repo: string, workspace: string, runId: string): Promise<DataflowRun | null> {
    const runPath = this.dataflowRunPath(repo, workspace, runId);

    let data: Buffer;
    try {
      data = await readReplacedFile(runPath);
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }

    const decoder = decodeBeast2For(DataflowRunType);
    return decoder(data);
  }

  async dataflowRunWrite(repo: string, workspace: string, run: DataflowRun): Promise<void> {
    // A run record is rewritten in place as the run progresses (initial →
    // cancelled/final); stage-and-rename so a concurrent dataflowRunGet never
    // observes a 0-byte truncation window.
    const encoder = encodeBeast2For(DataflowRunType);
    const runPath = this.dataflowRunPath(repo, workspace, run.runId);
    await atomicWriteFile(runPath, encoder(run));
  }

  async dataflowRunList(repo: string, workspace: string): Promise<string[]> {
    const dir = this.dataflowDir(repo, workspace);

    try {
      const entries = await fs.readdir(dir);
      // Filter for .beast2 files, extract runId, and sort
      return entries
        .filter((e) => e.endsWith('.beast2'))
        .map((e) => e.slice(0, -7))  // Remove .beast2
        .filter(isUuidv7)
        .sort();
    } catch (err) {
      if (isNotFoundError(err)) {
        return [];
      }
      throw err;
    }
  }

  async dataflowRunGetLatest(repo: string, workspace: string): Promise<DataflowRun | null> {
    const ids = await this.dataflowRunList(repo, workspace);
    if (ids.length === 0) {
      return null;
    }
    const latestId = ids[ids.length - 1]!;
    return this.dataflowRunGet(repo, workspace, latestId);
  }

  async dataflowRunDelete(repo: string, workspace: string, runId: string): Promise<void> {
    await unlinkIfPresent(this.dataflowRunPath(repo, workspace, runId));
  }
}
