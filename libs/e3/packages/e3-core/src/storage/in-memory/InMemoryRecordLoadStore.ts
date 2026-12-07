/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import {
  COMPOSITE_SOURCE_NAME,
  decodeRecordLoadJob,
  encodeRecordLoadJob,
  type RecordLoadCancel,
  type RecordLoadExecutionRef,
  type RecordLoadJob,
} from '@elaraai/e3-types';
import type {
  RecordLoadClaimOptions,
  RecordLoadEnd,
  RecordLoadListOptions,
  RecordLoadListPage,
  RecordLoadStore,
  StoredRecordLoad,
} from '../interfaces.js';
import {
  compareLoadIds,
  loadCancelRequested,
  loadExecutionRecorded,
  loadExpired,
  loadFinished,
  loadHeartbeated,
  loadListed,
  loadMatchesSource,
  loadOwnedBy,
  planFifoClaim,
} from '../record-load-transitions.js';
import { InvalidNameError, RecordLoadExistsError, checkHash, checkId, checkName, checkPageLimit } from '../../errors.js';
import type { InMemoryRepositoryRecords } from './InMemoryRepoStore.js';

type HeldLoad = { readonly job: RecordLoadJob } | { readonly bytes: Uint8Array };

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

/**
 * In-memory implementation of {@link RecordLoadStore} for unit and compliance tests.
 */
/* eslint-disable @typescript-eslint/require-await */
export class InMemoryRecordLoadStore implements RecordLoadStore, InMemoryRepositoryRecords {
  private loads = new Map<string, HeldLoad>();

  constructor(private readonly now: () => number = Date.now) {}

  async enqueue(repo: string, job: RecordLoadJob): Promise<void> {
    checkName('workspace', job.workspace);
    checkId('load id', job.id);
    checkRecordName(job.record);
    checkSourceName(job.source);
    checkHash('object hash', job.deliveryHash);
    if (job.state.type !== 'queued') {
      throw new RangeError(`record load enqueue requires state 'queued', got '${job.state.type}'`);
    }
    const key = this.key(repo, job.workspace, job.id);
    if (this.live(key, this.now()) !== null) {
      throw new RecordLoadExistsError(job.workspace, job.id);
    }
    this.loads.set(key, { job });
  }

  async get(repo: string, workspace: string, id: string): Promise<RecordLoadJob | null> {
    return this.live(this.key(repo, workspace, id), this.now());
  }

  async claimNext(
    repo: string,
    workspace: string,
    record: string,
    source: string,
    options: RecordLoadClaimOptions,
  ): Promise<RecordLoadJob | null> {
    const prefix = this.prefix(repo, workspace);
    checkRecordName(record);
    checkSourceName(source);
    checkClaimOptions(options);
    const nowMs = options.now.getTime();
    const ids = [...this.loads.keys()]
      .filter((k) => k.startsWith(prefix))
      .map((k) => k.slice(prefix.length))
      .sort(compareLoadIds);
    const sourceJobs: RecordLoadJob[] = [];
    for (const id of ids) {
      const job = this.live(`${prefix}${id}`, nowMs);
      if (job !== null && loadMatchesSource(job, record, source)) {
        sourceJobs.push(job);
      }
    }
    const { lost, claim } = planFifoClaim(sourceJobs, options);
    for (const marked of lost) {
      this.loads.set(`${prefix}${marked.id}`, { job: marked });
    }
    if (claim === null) return null;
    this.loads.set(`${prefix}${claim.id}`, { job: claim });
    return claim;
  }

  async heartbeat(
    repo: string,
    workspace: string,
    id: string,
    owner: string,
    leaseUntil: Date,
  ): Promise<RecordLoadJob | null> {
    checkOwner(owner);
    const key = this.key(repo, workspace, id);
    const job = this.live(key, this.now());
    if (job === null || !loadOwnedBy(job, owner)) return null;
    const moved = loadHeartbeated(job, owner, leaseUntil);
    if (moved === undefined) return null;
    this.loads.set(key, { job: moved });
    return moved;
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
    const key = this.key(repo, workspace, id);
    const job = this.live(key, this.now());
    if (job === null || !loadOwnedBy(job, owner)) return null;
    const moved = loadExecutionRecorded(job, owner, execution);
    if (moved === undefined) return null;
    this.loads.set(key, { job: moved });
    return moved;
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
    const key = this.key(repo, workspace, id);
    const job = this.live(key, this.now());
    if (job === null) return null;
    const moved = loadFinished(job, owner, end);
    if (moved === undefined) return null;
    this.loads.set(key, { job: moved });
    return moved;
  }

  async requestCancel(
    repo: string,
    workspace: string,
    id: string,
    cancel: RecordLoadCancel,
  ): Promise<RecordLoadJob | null> {
    const key = this.key(repo, workspace, id);
    const job = this.live(key, this.now());
    if (job === null) return null;
    const moved = loadCancelRequested(job, cancel);
    if (moved === undefined) return job;
    this.loads.set(key, { job: moved });
    return moved;
  }

  async list(repo: string, workspace: string, options: RecordLoadListOptions): Promise<RecordLoadListPage> {
    checkPageLimit(options.limit);
    if (options.before !== undefined) checkId('load id', options.before);
    if (options.record !== undefined) checkRecordName(options.record);
    if (options.source !== undefined) checkSourceName(options.source);
    const prefix = this.prefix(repo, workspace);
    const nowMs = this.now();
    const ids = [...this.loads.keys()]
      .filter((k) => k.startsWith(prefix))
      .map((k) => k.slice(prefix.length))
      .filter((id) => options.before === undefined || compareLoadIds(id, options.before) < 0)
      .sort(compareLoadIds)
      .reverse();
    const loads: RecordLoadJob[] = [];
    for (const id of ids) {
      const job = this.live(`${prefix}${id}`, nowMs);
      if (job === null || !loadListed(job, options)) continue;
      if (loads.length >= options.limit) {
        return { loads, next: loads[loads.length - 1]!.id };
      }
      loads.push(job);
    }
    return { loads };
  }

  async readStored(repo: string): Promise<StoredRecordLoad[]> {
    const stored: StoredRecordLoad[] = [];
    for (const key of this.loads.keys()) {
      const [of, workspace, id] = key.split('\0');
      if (of !== repo || workspace === undefined || id === undefined) continue;
      stored.push({
        workspace,
        id,
        read: async () => {
          const held = this.loads.get(key);
          return held === undefined ? null : 'bytes' in held ? held.bytes : encodeRecordLoadJob(held.job);
        },
        replace: async (bytes) => {
          this.loads.set(key, { bytes });
        },
      });
    }
    return stored;
  }

  sweepExpired(repo: string, dryRun: boolean): number {
    let expired = 0;
    const nowMs = this.now();
    const repoPrefix = `${repo}\0`;
    for (const [key, held] of [...this.loads.entries()]) {
      if (!key.startsWith(repoPrefix)) continue;
      let job: RecordLoadJob;
      try {
        job = 'job' in held ? held.job : decodeRecordLoadJob(held.bytes);
      } catch {
        continue;
      }
      if (!loadExpired(job, nowMs)) continue;
      expired++;
      if (!dryRun) this.loads.delete(key);
    }
    return expired;
  }

  removeWorkspace(repo: string, workspace: string): void {
    const prefix = this.prefix(repo, workspace);
    for (const key of [...this.loads.keys()]) {
      if (key.startsWith(prefix)) this.loads.delete(key);
    }
  }

  drop(repo: string): number {
    let removed = 0;
    const prefix = `${repo}\0`;
    for (const key of [...this.loads.keys()]) {
      if (key.startsWith(prefix)) {
        this.loads.delete(key);
        removed++;
      }
    }
    return removed;
  }

  clear(): void {
    this.loads.clear();
  }

  private prefix(repo: string, workspace: string): string {
    checkName('workspace', workspace);
    return `${repo}\0${workspace}\0`;
  }

  private key(repo: string, workspace: string, id: string): string {
    checkName('workspace', workspace);
    checkId('load id', id);
    return `${repo}\0${workspace}\0${id}`;
  }

  /** Read-only: returns `null` for expired jobs without mutating the map. */
  private live(key: string, nowMs: number): RecordLoadJob | null {
    const held = this.loads.get(key);
    if (held === undefined) return null;
    const job = 'job' in held ? held.job : decodeRecordLoadJob(held.bytes);
    if (loadExpired(job, nowMs)) return null;
    return job;
  }
}
