/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Manual composite-record load queue store over `WebStorage`'s records adapter
 * (IndexedDB or in-memory).
 *
 * Every mutation executes inside a single `records.transact` using the shared
 * pure FIFO transitions from `@elaraai/e3-core/portable`, guaranteeing strict
 * per-`(workspace, record, source)` FIFO ordering and lease fencing across tabs.
 *
 * @packageDocumentation
 */

import {
  COMPOSITE_SOURCE_NAME,
  decodeRecordLoadJob,
  encodeRecordLoadJob,
  type RecordLoadCancel,
  type RecordLoadExecutionRef,
  type RecordLoadJob,
} from '@elaraai/e3-types';
import {
  InvalidNameError,
  RecordLoadExistsError,
  checkHash,
  checkId,
  checkName,
  checkPageLimit,
  loadCancelRequested,
  loadExecutionRecorded,
  loadExpired,
  loadFinished,
  loadHeartbeated,
  loadListed,
  loadMatchesSource,
  loadOwnedBy,
  planFifoClaim,
  type RecordLoadClaimOptions,
  type RecordLoadEnd,
  type RecordLoadListOptions,
  type RecordLoadListPage,
  type RecordLoadStore,
  type StoredRecordLoad,
} from '@elaraai/e3-core/portable';
import type { RecordKey, RecordsAdapter, RecordsTransaction } from './adapters.js';
import { recordKeys } from './record-keys.js';

const LIST_PAGE = 100;
const SWEEP_PAGE = 500;

function decoded(data: Uint8Array): RecordLoadJob | null {
  try {
    return decodeRecordLoadJob(data);
  } catch {
    return null;
  }
}

function checkRecordName(record: string): void {
  checkName('record', record);
}

function checkSourceName(source: string): void {
  if (!COMPOSITE_SOURCE_NAME.test(source)) {
    throw new InvalidNameError('source', source, 'is not a valid composite source identifier');
  }
}

function checkOwner(owner: string): void {
  if (owner.length === 0) throw new RangeError('record load lease owner must be non-empty');
}

function checkExecutionRef(execution: RecordLoadExecutionRef): void {
  checkHash('task hash', execution.taskHash);
  checkHash('inputs hash', execution.inputsHash);
  checkId('execution id', execution.executionId);
}

function checkLoadEnd(end: RecordLoadEnd): void {
  if (end.execution !== undefined) checkExecutionRef(end.execution);
  if (end.state.type === 'committed') {
    checkHash('object hash', end.state.value.commitHash);
    checkHash('object hash', end.state.value.stateHash);
  } else if (end.state.type === 'noop') {
    if (end.state.value.commitHash.type === 'some') {
      checkHash('object hash', end.state.value.commitHash.value);
    }
    checkHash('object hash', end.state.value.stateHash);
  }
}

/**
 * Durable per-source FIFO manual load store kept at
 * `['repo', <repo>, 'load', <workspace>, <id>]`.
 */
export class WebRecordLoadStore implements RecordLoadStore {
  constructor(private readonly records: RecordsAdapter, private readonly now: () => number = Date.now) {}

  async enqueue(repo: string, job: RecordLoadJob): Promise<void> {
    checkRecordName(job.record);
    checkSourceName(job.source);
    checkHash('object hash', job.deliveryHash);
    if (job.state.type !== 'queued') {
      throw new RangeError(`record load ${job.id} must be enqueued in state 'queued', got '${job.state.type}'`);
    }
    const key = this.key(repo, job.workspace, job.id);
    await this.records.transact(async (tx) => {
      if ((await this.live(tx, key)) !== null) {
        throw new RecordLoadExistsError(job.workspace, job.id);
      }
      tx.put(key, encodeRecordLoadJob(job));
    });
  }

  async get(repo: string, workspace: string, id: string): Promise<RecordLoadJob | null> {
    const key = this.key(repo, workspace, id);
    const data = await this.records.get(key);
    if (data === null) return null;
    const job = decodeRecordLoadJob(data);
    return loadExpired(job, this.now()) ? null : job;
  }

  async claimNext(
    repo: string,
    workspace: string,
    record: string,
    source: string,
    options: RecordLoadClaimOptions,
  ): Promise<RecordLoadJob | null> {
    checkRecordName(record);
    checkSourceName(source);
    checkOwner(options.owner);
    if (!Number.isSafeInteger(options.leaseMs) || options.leaseMs <= 0) {
      throw new RangeError(`record load leaseMs must be a positive integer, got ${options.leaseMs}`);
    }
    const nowMs = options.now.getTime();
    const prefix = this.prefix(repo, workspace);
    return this.records.transact(async (tx) => {
      const entries = await tx.scan(prefix);
      const sourceJobsAsc: RecordLoadJob[] = [];
      for (const { key, value } of entries) {
        const job = decoded(value);
        if (job === null) continue;
        if (loadExpired(job, nowMs)) {
          tx.delete(key);
          continue;
        }
        if (loadMatchesSource(job, record, source)) {
          sourceJobsAsc.push(job);
        }
      }
      const plan = planFifoClaim(sourceJobsAsc, options);
      for (const lost of plan.lost) {
        tx.put(recordKeys.load(repo, workspace, lost.id), encodeRecordLoadJob(lost));
      }
      if (plan.claim !== null) {
        tx.put(recordKeys.load(repo, workspace, plan.claim.id), encodeRecordLoadJob(plan.claim));
      }
      return plan.claim;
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
    return this.transitionOwned(this.key(repo, workspace, id), owner, (job) => loadHeartbeated(job, owner, leaseUntil));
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
    return this.transitionOwned(this.key(repo, workspace, id), owner, (job) => loadExecutionRecorded(job, owner, execution));
  }

  async finish(
    repo: string,
    workspace: string,
    id: string,
    owner: string,
    end: RecordLoadEnd,
  ): Promise<RecordLoadJob | null> {
    checkOwner(owner);
    checkLoadEnd(end);
    return this.transitionOwned(this.key(repo, workspace, id), owner, (job) => loadFinished(job, owner, end));
  }

  async requestCancel(
    repo: string,
    workspace: string,
    id: string,
    cancel: RecordLoadCancel,
  ): Promise<RecordLoadJob | null> {
    const key = this.key(repo, workspace, id);
    return this.records.transact(async (tx) => {
      const live = await this.live(tx, key);
      if (live === null) return null;
      const moved = loadCancelRequested(live, cancel);
      if (moved === undefined) return live;
      tx.put(key, encodeRecordLoadJob(moved));
      return moved;
    });
  }

  async list(repo: string, workspace: string, options: RecordLoadListOptions): Promise<RecordLoadListPage> {
    checkPageLimit(options.limit);
    if (options.before !== undefined) checkId('load id', options.before);
    if (options.record !== undefined) checkRecordName(options.record);
    if (options.source !== undefined) checkSourceName(options.source);
    const prefix = this.prefix(repo, workspace);
    const loads: RecordLoadJob[] = [];
    let hasMore = false;
    let before: RecordKey | undefined = options.before === undefined ? undefined : [...prefix, options.before];
    const nowMs = this.now();
    scanning: for (;;) {
      const entries = await this.records.scan(prefix, { reverse: true, limit: LIST_PAGE, ...(before !== undefined && { before }) });
      for (const { value } of entries) {
        const job = decoded(value);
        if (job === null) continue;
        if (loadExpired(job, nowMs)) continue;
        if (!loadListed(job, options)) continue;
        if (loads.length < options.limit) {
          loads.push(job);
        } else {
          hasMore = true;
          break scanning;
        }
      }
      if (entries.length < LIST_PAGE) break;
      before = entries[entries.length - 1]!.key;
    }
    const next = hasMore && loads.length > 0 ? loads[loads.length - 1]!.id : undefined;
    return next === undefined ? { loads } : { loads, next };
  }

  async readStored(repo: string): Promise<StoredRecordLoad[]> {
    const prefix = recordKeys.kind(repo, 'load');
    const stored: StoredRecordLoad[] = [];
    let after: RecordKey | undefined;
    for (;;) {
      const entries = await this.records.scan(prefix, { limit: SWEEP_PAGE, ...(after !== undefined && { after }) });
      for (const { key } of entries) {
        stored.push({
          workspace: key[3]!,
          id: key[4]!,
          read: () => this.records.get(key),
          replace: (bytes) => this.records.transact((tx) => {
            tx.put(key, bytes);
            return Promise.resolve();
          }),
        });
      }
      if (entries.length < SWEEP_PAGE) return stored;
      after = entries[entries.length - 1]!.key;
    }
  }

  async sweepExpired(repo: string, dryRun: boolean): Promise<number> {
    const prefix = recordKeys.kind(repo, 'load');
    let count = 0;
    let after: RecordKey | undefined;
    for (;;) {
      const entries = await this.records.scan(prefix, { limit: SWEEP_PAGE, ...(after !== undefined && { after }) });
      const expired = entries.filter(({ value }) => {
        const job = decoded(value);
        return job !== null && loadExpired(job, this.now());
      }).map(({ key }) => key);
      count += expired.length;
      if (!dryRun && expired.length > 0) await this.forget(expired);
      if (entries.length < SWEEP_PAGE) return count;
      after = entries[entries.length - 1]!.key;
    }
  }

  private transitionOwned(
    key: RecordKey,
    owner: string,
    next: (job: RecordLoadJob) => RecordLoadJob | undefined,
  ): Promise<RecordLoadJob | null> {
    return this.records.transact(async (tx) => {
      const live = await this.live(tx, key);
      if (live === null || !loadOwnedBy(live, owner)) return null;
      const moved = next(live);
      if (moved === undefined) return null;
      tx.put(key, encodeRecordLoadJob(moved));
      return moved;
    });
  }

  private prefix(repo: string, workspace: string): RecordKey {
    checkName('workspace', workspace);
    return [...recordKeys.kind(repo, 'load'), workspace];
  }

  private key(repo: string, workspace: string, id: string): RecordKey {
    checkName('workspace', workspace);
    checkId('load id', id);
    return recordKeys.load(repo, workspace, id);
  }

  private async live(tx: RecordsTransaction, key: RecordKey): Promise<RecordLoadJob | null> {
    const data = await tx.get(key);
    if (data === null) return null;
    const job = decodeRecordLoadJob(data);
    if (!loadExpired(job, this.now())) return job;
    tx.delete(key);
    return null;
  }

  private async forget(keys: readonly RecordKey[]): Promise<void> {
    await this.records.transact(async (tx) => {
      for (const key of keys) {
        const data = await tx.get(key);
        const job = data === null ? null : decoded(data);
        if (job !== null && loadExpired(job, this.now())) tx.delete(key);
      }
    });
  }
}
