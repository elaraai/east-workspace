/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { variant } from '@elaraai/east';
import {
  COMPOSITE_SOURCE_NAME,
  encodeRecordLoadJob,
  type RecordLoadCancel,
  type RecordLoadExecutionRef,
  type RecordLoadJob,
} from '@elaraai/e3-types';
import type {
  LockService,
  RecordLoadClaim,
  RecordLoadClaimOptions,
  RecordLoadEnd,
  RecordLoadListOptions,
  RecordLoadListPage,
  RecordLoadSent,
  RecordLoadStore,
  StoredRecordLoad,
} from '../interfaces.js';
import {
  loadCancelRequested,
  loadExecutionRecorded,
  loadExpired,
  loadFinished,
  loadHeartbeated,
  loadMatchesSource,
  loadOwnedBy,
  loadPage,
  loadPlaced,
  loadRead,
  planFifoClaim,
} from '../record-load-transitions.js';
import {
  InvalidNameError,
  RecordLoadExistsError,
  checkHash,
  checkId,
  checkName,
  checkPageLimit,
  isExistsError,
  isNotFoundError,
} from '../../errors.js';
import { isUuidv7, uuidv7 } from '../../uuid.js';
import { atomicWriteFile, readReplacedFile, unlinkWithRetry } from './localHelpers.js';

const LOAD_EXTENSION = '.beast2';
const QUEUE_LOCK_TIMEOUT_MS = 30_000;

function checkRecordName(name: string): void {
  checkName('record', name);
}

function checkSourceName(name: string): void {
  if (!COMPOSITE_SOURCE_NAME.test(name)) {
    throw new InvalidNameError('source', name, 'is not a valid composite source identifier');
  }
}

function checkOwner(owner: string): void {
  if (owner.trim() === '') {
    throw new RangeError('record load worker owner must be a non-empty string');
  }
}

function checkClaimOptions(options: RecordLoadClaimOptions): void {
  checkOwner(options.owner);
  if (!Number.isFinite(options.leaseMs) || options.leaseMs <= 0) {
    throw new RangeError(`record load leaseMs must be a positive finite number, got ${options.leaseMs}`);
  }
}

function checkExecutionRef(execution: RecordLoadExecutionRef): void {
  checkHash('task hash', execution.taskHash);
  checkHash('inputs hash', execution.inputsHash);
  checkId('execution id', execution.executionId);
}

function checkEndRefs(end: RecordLoadEnd): void {
  if (end.execution !== undefined) checkExecutionRef(end.execution);
  if (end.state.type === 'committed') {
    checkHash('object hash', end.state.value.commitHash);
    checkHash('object hash', end.state.value.stateHash);
  } else if (end.state.type === 'noop') {
    if (end.state.value.commitHash.type === 'some') checkHash('object hash', end.state.value.commitHash.value);
    checkHash('object hash', end.state.value.stateHash);
  }
}

function loadsDir(repo: string, workspace: string): string {
  checkName('workspace', workspace);
  return path.join(repo, 'workspaces', workspace, 'loads');
}

function loadFile(repo: string, workspace: string, id: string): string {
  checkId('load id', id);
  return path.join(loadsDir(repo, workspace), `${id}${LOAD_EXTENSION}`);
}

/**
 * Local filesystem implementation of {@link RecordLoadStore}.
 *
 * Each load job is stored at `workspaces/<ws>/loads/<id>.beast2` so workspace
 * removal removes its loads automatically and `.partial` files are swept by
 * `sweepLocalRepository`.
 *
 * Queue transitions for a source are serialized across OS processes with an
 * L4 lock `${ws}~load~${record}~${source}` (strictly below L3 `${ws}#dataflow`
 * in the 4-level lock hierarchy) so local CLI `e3 load` and `e3-api-server`
 * share one strict FIFO queue without races. A load is given its place under
 * another, `${ws}~load`, taken inside its source's: two sources' loads are sent
 * at once, and a workspace's places are one sequence.
 */
export class LocalRecordLoadStore implements RecordLoadStore {
  constructor(
    private readonly locks: LockService,
    private readonly now: () => number = Date.now,
  ) {}

  async enqueue(repo: string, job: RecordLoadSent): Promise<RecordLoadJob> {
    checkName('workspace', job.workspace);
    checkId('load id', job.id);
    checkRecordName(job.record);
    checkSourceName(job.source);
    checkHash('object hash', job.deliveryHash);
    if (job.state.type !== 'queued') {
      throw new RangeError(`record load enqueue requires state 'queued', got '${job.state.type}'`);
    }
    const dir = loadsDir(repo, job.workspace);
    const file = loadFile(repo, job.workspace, job.id);
    return this.withSourceLock(repo, job.workspace, job.record, job.source, () => this.withLock(repo, `${job.workspace}~load`, async () => {
      const placed = loadPlaced(job, await this.kept(dir));
      const bytes = encodeRecordLoadJob(placed);
      await fs.mkdir(dir, { recursive: true });
      // Exclusive file creation prevents silent cross-source overwrites if two
      // concurrent callers pick the same UUIDv7 for different `(record, source)`.
      const staged = path.join(dir, `.${job.id}.${uuidv7()}.partial`);
      await fs.writeFile(staged, bytes);
      try {
        try {
          await fs.link(staged, file);
          return placed;
        } catch (err) {
          if (!isExistsError(err)) throw err;
        }
        // File exists: fail closed if it is live; replace only if expired.
        const existing = await this.readFile(file);
        if (existing !== null && !loadExpired(existing, this.now())) {
          throw new RecordLoadExistsError(job.workspace, job.id);
        }
        await atomicWriteFile(file, bytes);
        return placed;
      } finally {
        await removeFile(staged);
      }
    }));
  }

  async get(repo: string, workspace: string, id: string): Promise<RecordLoadJob | null> {
    return this.readLive(loadFile(repo, workspace, id), this.now());
  }

  async claimNext(
    repo: string,
    workspace: string,
    record: string,
    source: string,
    options: RecordLoadClaimOptions,
  ): Promise<RecordLoadClaim | null> {
    checkName('workspace', workspace);
    checkRecordName(record);
    checkSourceName(source);
    checkClaimOptions(options);
    const dir = loadsDir(repo, workspace);
    const nowMs = options.now.getTime();
    return this.withSourceLock(repo, workspace, record, source, async () => {
      const queue = (await this.kept(dir)).filter((job) => !loadExpired(job, nowMs) && loadMatchesSource(job, record, source));
      const claim = planFifoClaim(queue, options);
      if (claim !== null) await atomicWriteFile(path.join(dir, `${claim.job.id}${LOAD_EXTENSION}`), encodeRecordLoadJob(claim.job));
      return claim;
    });
  }

  async heartbeat(
    repo: string,
    workspace: string,
    id: string,
    owner: string,
    leaseUntil: Date,
  ): Promise<RecordLoadJob | null> {
    checkOwner(owner);
    return this.transitionOwned(repo, workspace, id, owner, (job) => loadHeartbeated(job, owner, leaseUntil));
  }

  async recordExecution(
    repo: string,
    workspace: string,
    id: string,
    owner: string,
    execution: RecordLoadExecutionRef,
  ): Promise<RecordLoadJob | null> {
    checkOwner(owner);
    checkExecutionRef(execution);
    return this.transitionOwned(repo, workspace, id, owner, (job) => loadExecutionRecorded(job, owner, execution));
  }

  async finish(
    repo: string,
    workspace: string,
    id: string,
    owner: string,
    end: RecordLoadEnd,
  ): Promise<RecordLoadJob | null> {
    checkOwner(owner);
    checkEndRefs(end);
    const file = loadFile(repo, workspace, id);
    const peek = await this.readLive(file, this.now());
    if (peek === null) return null;
    return this.withSourceLock(repo, workspace, peek.record, peek.source, async () => {
      const live = await this.readLive(file, this.now());
      if (live === null) return null;
      const moved = loadFinished(live, owner, end);
      if (moved === undefined) return null;
      await atomicWriteFile(file, encodeRecordLoadJob(moved));
      return moved;
    });
  }

  async requestCancel(
    repo: string,
    workspace: string,
    id: string,
    cancel: RecordLoadCancel,
  ): Promise<RecordLoadJob | null> {
    const file = loadFile(repo, workspace, id);
    const peek = await this.readLive(file, this.now());
    if (peek === null) return null;
    return this.withSourceLock(repo, workspace, peek.record, peek.source, async () => {
      const live = await this.readLive(file, this.now());
      if (live === null) return null;
      const moved = loadCancelRequested(live, cancel);
      if (moved === undefined) return live;
      await atomicWriteFile(file, encodeRecordLoadJob(moved));
      return moved;
    });
  }

  async list(repo: string, workspace: string, options: RecordLoadListOptions): Promise<RecordLoadListPage> {
    checkPageLimit(options.limit);
    if (options.record !== undefined) checkRecordName(options.record);
    if (options.source !== undefined) checkSourceName(options.source);
    return loadPage(await this.kept(loadsDir(repo, workspace)), options, this.now());
  }

  async readStored(repo: string): Promise<StoredRecordLoad[]> {
    const stored: StoredRecordLoad[] = [];
    for (const workspace of await dirEntries(path.join(repo, 'workspaces'))) {
      const dir = path.join(repo, 'workspaces', workspace, 'loads');
      for (const id of await loadIds(dir)) {
        const file = path.join(dir, `${id}${LOAD_EXTENSION}`);
        stored.push({
          workspace,
          id,
          read: async () => {
            try {
              return await readReplacedFile(file);
            } catch (err) {
              if (isNotFoundError(err)) return null;
              throw err;
            }
          },
          replace: async (bytes) => {
            await atomicWriteFile(file, bytes);
          },
        });
      }
    }
    return stored;
  }

  /** Remove every expired manual load file across all workspaces of a repository. */
  async sweepExpired(repo: string, dryRun: boolean): Promise<number> {
    let expired = 0;
    const nowMs = this.now();
    for (const workspace of await dirEntries(path.join(repo, 'workspaces'))) {
      const dir = path.join(repo, 'workspaces', workspace, 'loads');
      for (const id of await loadIds(dir)) {
        const file = path.join(dir, `${id}${LOAD_EXTENSION}`);
        let job: RecordLoadJob | null;
        try {
          job = await this.readFile(file);
        } catch {
          continue;
        }
        if (job === null || !loadExpired(job, nowMs)) continue;
        if (dryRun) {
          expired++;
          continue;
        }
        // Re-check under the source lock before unlinking so a concurrent
        // `finish` / `requestCancel` extending `expiresAt` is never deleted.
        await this.withSourceLock(repo, workspace, job.record, job.source, async () => {
          const fresh = await this.readFile(file);
          if (fresh !== null && loadExpired(fresh, this.now())) {
            expired++;
            await removeFile(file);
          }
        });
      }
    }
    return expired;
  }

  private async transitionOwned(
    repo: string,
    workspace: string,
    id: string,
    owner: string,
    next: (job: RecordLoadJob) => RecordLoadJob | undefined,
  ): Promise<RecordLoadJob | null> {
    const file = loadFile(repo, workspace, id);
    const peek = await this.readLive(file, this.now());
    if (peek === null) return null;
    return this.withSourceLock(repo, workspace, peek.record, peek.source, async () => {
      const live = await this.readLive(file, this.now());
      if (live === null || !loadOwnedBy(live, owner)) return null;
      const moved = next(live);
      if (moved === undefined) return null;
      await atomicWriteFile(file, encodeRecordLoadJob(moved));
      return moved;
    });
  }

  private withSourceLock<T>(repo: string, workspace: string, record: string, source: string, fn: () => Promise<T>): Promise<T> {
    return this.withLock(repo, `${workspace}~load~${record}~${source}`, fn);
  }

  private async withLock<T>(repo: string, resource: string, fn: () => Promise<T>): Promise<T> {
    const handle = await this.locks.acquire(repo, resource, variant('dataset_write', null), {
      mode: 'exclusive',
      wait: true,
      timeout: QUEUE_LOCK_TIMEOUT_MS,
    });
    if (handle === null) {
      throw new Error(`timed out acquiring the load queue lock '${resource}'`);
    }
    try {
      return await fn();
    } finally {
      await handle.release();
    }
  }

  /**
   * Every load a workspace keeps, those past their retention among them. One
   * whose file does not read fails the read, whatever reads the queue
   * ({@link loadRead}).
   */
  private async kept(dir: string): Promise<RecordLoadJob[]> {
    const jobs: RecordLoadJob[] = [];
    for (const id of await loadIds(dir)) {
      const job = await this.readFile(path.join(dir, `${id}${LOAD_EXTENSION}`));
      if (job !== null) jobs.push(job);
    }
    return jobs;
  }

  private async readFile(file: string): Promise<RecordLoadJob | null> {
    let bytes: Buffer;
    try {
      bytes = await readReplacedFile(file);
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
    const workspace = path.basename(path.dirname(path.dirname(file)));
    return loadRead(workspace, path.basename(file, LOAD_EXTENSION), bytes, file);
  }

  /** Strictly read-only: returns `null` for expired jobs without unlinking on disk. */
  private async readLive(file: string, nowMs: number): Promise<RecordLoadJob | null> {
    const job = await this.readFile(file);
    if (job === null || loadExpired(job, nowMs)) return null;
    return job;
  }
}

async function dirEntries(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch (err) {
    if (isNotFoundError(err) || (err as NodeJS.ErrnoException).code === 'ENOTDIR') return [];
    throw err;
  }
}

async function loadIds(dir: string): Promise<string[]> {
  const names = await dirEntries(dir);
  return names
    .filter((name) => name.endsWith(LOAD_EXTENSION))
    .map((name) => name.slice(0, -LOAD_EXTENSION.length))
    .filter(isUuidv7);
}

async function removeFile(file: string): Promise<void> {
  try {
    await unlinkWithRetry(file);
  } catch (err) {
    if (!isNotFoundError(err)) throw err;
  }
}
