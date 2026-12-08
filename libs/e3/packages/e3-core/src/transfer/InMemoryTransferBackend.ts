/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * In-memory TransferBackend implementation.
 *
 * Stores transfer records in memory Maps. When `storage` and `getRepoPath`
 * are provided, `execute()` performs real background processing via the
 * shared handlers. Without them, falls back to mock behavior for tests.
 */

/* eslint-disable @typescript-eslint/require-await */
import { randomUUID } from 'node:crypto';
import { mkdir, stat, unlink } from 'node:fs/promises';
import { none, some, variant } from '@elaraai/east';
import { COMPOSITE_SOURCE_NAME, MAX_LOAD_BYTES, checkDatasetType, urlPathToTreePath, type IntakeFile } from '@elaraai/e3-types';
import { readDatasetFileType } from '@elaraai/e3';

import type { StorageBackend } from '../storage/index.js';
import type { TaskRunner } from '../execution/interfaces.js';
import { adoptProgressToIntakeFile, datasetAdoptObject, deliveryAdoptStored, type DatasetAdoptProgress } from '../dataset-adopt.js';
import { datasetAdoptFile, objectAdoptFile } from '../dataset-adopt-file.js';
import { DatasetTypeMismatchError, InvalidNameError, ObjectNotFoundError, checkHash, checkName } from '../errors.js';
import { touchReachable } from '../gc-graph.js';
import { resolveManualSourceDeliveryType } from '../record-load.js';
import { withRunningWork } from '../running-work.js';
import { packageStagingPath, transferStagingDir, transferStagingPath } from '../storage/local/localHelpers.js';
import type {
  TransferBackend,
  DatasetPartUpload,
  DatasetUploadStore,
  ObjectUploadStore,
  DatasetDownloadStore,
  FunctionCallDispatch,
  RecordLoadDispatch,
  PackageImportStore,
  PackageExportStore,
  RepoGcStore,
  SplitCallStore,
  WorkspaceDeployStore,
} from './interfaces.js';
import type {
  DatasetCommitStatus, DatasetUpload, ObjectUpload, ObjectUploadCommitStatus,
  PackageImport, PackageExport, RepoGcJob, SplitCallJob, WorkspaceDeployJob,
} from './types.js';
import { handleProcessDeploy, handleProcessGc, handleProcessSplitCall } from './process.js';
import { handleProcessExport, handleProcessImport } from './process-files.js';
import { InProcessFunctionCallDispatch } from './in-process-calls.js';
import { InProcessRecordLoadDispatch } from './in-process-loads.js';

/** The part size a dataset upload is planned with by default. */
export const DEFAULT_TRANSFER_PART_BYTES = 64 * 1024 * 1024;

/** How long a finished commit's status, and its upload, stay readable. */
const COMMIT_RESULT_TTL_MS = 10 * 60 * 1000;

/** How long a finished split call's record stays readable for its poll. */
const SPLIT_CALL_RESULT_TTL_MS = 10 * 60 * 1000;

// =============================================================================
// Dataset Upload
// =============================================================================

/** A commit asked for: how it stands, and its end. */
interface UploadCommit {
  status: DatasetCommitStatus;
  /** Settles as the commit finishes; never rejects. */
  settled: Promise<DatasetCommitStatus>;
}

/**
 * How an upload's commit takes the staged bytes in: as the file they are
 * staged in, or first as the object they hash to, as a store whose uploads
 * land in an object store takes them in.
 */
export type UploadCommitForm = 'file' | 'object';

/**
 * The local server's uploads: records in memory, each upload's parts staged
 * in one file in its repository, which the commit takes in by link or rename.
 */
class InMemoryDatasetUploadStore implements DatasetUploadStore {
  private readonly records = new Map<string, DatasetUpload>();
  private readonly partPlans = new Map<string, bigint>();
  private readonly commits = new Map<string, UploadCommit>();

  constructor(
    private readonly baseUrl: string,
    private readonly partBytes: bigint,
    private readonly storage?: StorageBackend,
    private readonly getRepoPath?: (repo: string) => string,
    private readonly getRunner?: (repoPath: string) => TaskRunner,
    private readonly commitAs: UploadCommitForm = 'file',
  ) {}

  async create(id: string, record: DatasetUpload): Promise<void> {
    this.records.set(id, record);
  }

  async get(id: string): Promise<DatasetUpload | null> {
    return this.records.get(id) ?? null;
  }

  async delete(id: string): Promise<void> {
    this.records.delete(id);
    this.partPlans.delete(id);
    this.commits.delete(id);
  }

  async createParts(id: string, record: DatasetUpload): Promise<bigint> {
    // The parts are staged in the repository, so the commit takes the file
    // in by a same-device link or rename rather than a copy.
    if (this.getRepoPath !== undefined) {
      await mkdir(transferStagingDir(this.getRepoPath(record.repo)), { recursive: true });
    }
    this.partPlans.set(id, this.partBytes);
    return this.partBytes;
  }

  async getPartBytes(id: string): Promise<bigint | null> {
    return this.partPlans.get(id) ?? null;
  }

  async getPartUpload(id: string, _record: DatasetUpload, part: number): Promise<DatasetPartUpload> {
    // The server streams a part straight to its offset in the staged file, so
    // it needs no headers beyond the bytes' own length.
    return { url: `${this.baseUrl}/api/uploads/${id}/parts/${part}`, headers: {} };
  }

  async commit(id: string, record: DatasetUpload): Promise<DatasetCommitStatus> {
    let commit = this.commits.get(id);
    if (commit === undefined) {
      const started: UploadCommit = { status: variant('processing', none), settled: Promise.resolve(variant('processing', none)) };
      this.commits.set(id, started);
      // Until it has finished, a poll reads how far it has got.
      started.settled = this.verifyAndAdopt(id, record, (progress) => {
        if (started.status.type === 'processing') started.status = variant('processing', some(progress));
      }).then((status) => {
        started.status = status;
        // The answer stays readable for a while — a client whose response was
        // lost asks again — and then goes, with the upload.
        setTimeout(() => { void this.delete(id); }, COMMIT_RESULT_TTL_MS).unref();
        return status;
      });
      commit = started;
    }
    return commit.settled;
  }

  async getCommitStatus(id: string): Promise<DatasetCommitStatus | null> {
    return this.commits.get(id)?.status ?? null;
  }

  /**
   * Verifies the staged file and points the upload's dataset at it; never
   * rejects. The file is never held whole: its size comes from `stat`, its
   * digest from a streamed hash and its declared type from a read of its head.
   * A collection is then taken in by intake units on the repository's runner,
   * and any other value becomes an object by link or rename. How far it has
   * got goes to `onProgress` as it goes.
   *
   * Committed as an object, the staged bytes first become the object they hash
   * to, refused when that is not the upload's hash, and the object is then
   * adopted (`datasetAdoptObject`), its intake reporting as it goes: how a
   * store whose uploads land in an object store commits one.
   */
  private async verifyAndAdopt(id: string, record: DatasetUpload, onProgress: (progress: IntakeFile) => void): Promise<DatasetCommitStatus> {
    if (this.storage === undefined || this.getRepoPath === undefined) {
      return variant('failed', { message: 'this store takes in no upload: it was given no storage' });
    }
    let stagingPath: string | null = null;
    try {
      const repoPath = this.getRepoPath(record.repo);
      stagingPath = transferStagingPath(repoPath, id);
      const stats = await stat(stagingPath);
      if (BigInt(stats.size) !== record.size) {
        return variant('failed', { message: `size mismatch: expected ${record.size}, got ${stats.size}` });
      }
      const treePath = urlPathToTreePath(record.path);
      const runner = this.getRunner?.(repoPath);
      const report = (progress: DatasetAdoptProgress): void => onProgress(adoptProgressToIntakeFile(record.path, progress));
      if (this.commitAs === 'object') {
        await this.storage.objects.adoptFile(repoPath, stagingPath, record.hash);
        await datasetAdoptObject(this.storage, repoPath, record.workspace, treePath, record.hash, runner, { onProgress: report });
      } else {
        // The staged file is this store's own, and unlinked once the commit
        // ends: the store may take it itself, by a link
        await datasetAdoptFile(this.storage, repoPath, record.workspace, treePath, stagingPath, {
          expectHash: record.hash,
          runner,
          onProgress: report,
          link: true,
        });
      }
      return variant('completed', null);
    } catch (err) {
      if (err instanceof DatasetTypeMismatchError) {
        return variant('type_mismatch', { path: err.path, message: err.message });
      }
      return variant('failed', { message: err instanceof Error ? err.message : String(err) });
    } finally {
      if (stagingPath !== null) await unlink(stagingPath).catch(() => {});
    }
  }

  clear(): void {
    this.records.clear();
    this.partPlans.clear();
    this.commits.clear();
  }
}

// =============================================================================
// Object Upload (Manual Composite-Record Deliveries)
// =============================================================================

interface ObjectUploadCommit {
  status: ObjectUploadCommitStatus;
  settled: Promise<ObjectUploadCommitStatus>;
}

/**
 * In-memory / local-file implementation of {@link ObjectUploadStore}: stages
 * delivery parts under the repository's transfer staging directory, verifies
 * size (`0n <= size <= MAX_LOAD_BYTES`) and SHA-256 hash, takes in collections
 * into canonical segments under `withRunningWork`, touches reachable objects
 * (`touchReachable`), and returns the stored object/manifest hash.
 */
/** How long an abandoned uncommitted object upload is kept in memory before cleanup. */
const UNCOMMITTED_UPLOAD_TTL_MS = 60 * 60 * 1000;

class InMemoryObjectUploadStore implements ObjectUploadStore {
  private readonly records = new Map<string, ObjectUpload>();
  private readonly partPlans = new Map<string, bigint>();
  private readonly commits = new Map<string, ObjectUploadCommit>();
  private readonly abandonTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly baseUrl: string,
    private readonly partBytes: bigint,
    private readonly storage?: StorageBackend,
    private readonly getRepoPath?: (repo: string) => string,
    private readonly getRunner?: (repoPath: string) => TaskRunner,
    private readonly commitAs: UploadCommitForm = 'file',
  ) {}

  async create(id: string, record: ObjectUpload): Promise<void> {
    checkName('upload id', id);
    checkName('workspace', record.workspace);
    checkName('record', record.record);
    if (!COMPOSITE_SOURCE_NAME.test(record.source)) {
      throw new InvalidNameError('source', record.source, 'is not a valid composite source identifier');
    }
    checkHash('object hash', record.hash);
    if (record.size < 0n || record.size > MAX_LOAD_BYTES) {
      throw new RangeError(`upload size ${record.size} is outside [0, ${MAX_LOAD_BYTES}]`);
    }
    this.records.set(id, record);
    this.armAbandonTimer(id);
  }

  async get(id: string): Promise<ObjectUpload | null> {
    checkName('upload id', id);
    return this.records.get(id) ?? null;
  }

  async delete(id: string): Promise<void> {
    checkName('upload id', id);
    const existing = this.records.get(id);
    const activeCommit = this.commits.get(id);
    const timer = this.abandonTimers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.abandonTimers.delete(id);
    }
    this.records.delete(id);
    this.partPlans.delete(id);
    this.commits.delete(id);
    // Unlink any orphaned staged file if no commit is still reading it.
    if (existing !== undefined && this.getRepoPath !== undefined && activeCommit?.status.type !== 'processing') {
      await unlink(transferStagingPath(this.getRepoPath(existing.repo), id)).catch(() => {});
    }
  }

  async createParts(id: string, record: ObjectUpload): Promise<bigint> {
    checkName('upload id', id);
    if (record.size < 0n || record.size > MAX_LOAD_BYTES) {
      throw new RangeError(`upload size ${record.size} is outside [0, ${MAX_LOAD_BYTES}]`);
    }
    if (this.getRepoPath !== undefined) {
      await mkdir(transferStagingDir(this.getRepoPath(record.repo)), { recursive: true });
    }
    this.partPlans.set(id, this.partBytes);
    this.armAbandonTimer(id);
    return this.partBytes;
  }

  async getPartBytes(id: string): Promise<bigint | null> {
    checkName('upload id', id);
    return this.partPlans.get(id) ?? null;
  }

  async getPartUpload(id: string, record: ObjectUpload, part: number): Promise<DatasetPartUpload> {
    checkName('upload id', id);
    if (this.commits.has(id)) {
      throw new Error(`upload '${id}' has already started committing`);
    }
    const planBytes = this.partPlans.get(id) ?? this.partBytes;
    const totalParts = record.size === 0n ? 1n : (record.size + planBytes - 1n) / planBytes;
    if (!Number.isSafeInteger(part) || part < 1 || BigInt(part) > totalParts) {
      throw new RangeError(`upload part ${part} is outside [1, ${totalParts}]`);
    }
    this.armAbandonTimer(id);
    return { url: `${this.baseUrl}/api/uploads/${id}/parts/${part}`, headers: {} };
  }

  async commit(id: string, record: ObjectUpload): Promise<ObjectUploadCommitStatus> {
    checkName('upload id', id);
    let commit = this.commits.get(id);
    if (commit === undefined) {
      const abandon = this.abandonTimers.get(id);
      if (abandon !== undefined) {
        clearTimeout(abandon);
        this.abandonTimers.delete(id);
      }
      const started: ObjectUploadCommit = {
        status: variant('processing', none),
        settled: Promise.resolve(variant('processing', none)),
      };
      this.commits.set(id, started);
      started.settled = this.verifyAndAdopt(id, record, (progress) => {
        if (started.status.type === 'processing') started.status = variant('processing', some(progress));
      }).then((status) => {
        started.status = status;
        setTimeout(() => { void this.delete(id); }, COMMIT_RESULT_TTL_MS).unref();
        return status;
      });
      commit = started;
    }
    return commit.settled;
  }

  async getCommitStatus(id: string): Promise<ObjectUploadCommitStatus | null> {
    checkName('upload id', id);
    return this.commits.get(id)?.status ?? null;
  }

  private armAbandonTimer(id: string): void {
    const prev = this.abandonTimers.get(id);
    if (prev !== undefined) clearTimeout(prev);
    const timer = setTimeout(() => {
      this.abandonTimers.delete(id);
      if (!this.commits.has(id)) void this.delete(id);
    }, UNCOMMITTED_UPLOAD_TTL_MS);
    timer.unref();
    this.abandonTimers.set(id, timer);
  }

  private async verifyAndAdopt(
    id: string,
    record: ObjectUpload,
    onProgress: (progress: IntakeFile) => void,
  ): Promise<ObjectUploadCommitStatus> {
    if (this.storage === undefined || this.getRepoPath === undefined) {
      return variant('failed', { message: 'this store takes in no upload: it was given no storage' });
    }
    if (record.size < 0n || record.size > MAX_LOAD_BYTES) {
      return variant('failed', { message: `upload size ${record.size} exceeds limit ${MAX_LOAD_BYTES}` });
    }
    const storage = this.storage;
    const repoPath = this.getRepoPath(record.repo);
    let stagingPath: string | null = null;
    try {
      stagingPath = transferStagingPath(repoPath, id);
      const stats = await stat(stagingPath);
      if (BigInt(stats.size) !== record.size) {
        return variant('failed', { message: `size mismatch: expected ${record.size}, got ${stats.size}` });
      }
      const runner = this.getRunner?.(repoPath);
      const subjectPath = `.records.${record.record}.${record.source}`;
      const report = (progress: DatasetAdoptProgress): void => onProgress(adoptProgressToIntakeFile(subjectPath, progress));

      const adopted = await withRunningWork(storage, repoPath, async (tasksLock) => {
        const { deliveryType, address } = await resolveManualSourceDeliveryType(
          storage, repoPath, record.workspace, record.record, record.source,
        );
        let result: { hash: string; size: number };
        if (this.commitAs === 'object') {
          // Validate BEAST2 header & declared deliveryType BEFORE writing to
          // `storage.objects` so wrong-type payloads never pollute the store.
          const fileType = await readDatasetFileType(stagingPath!);
          const mismatch = checkDatasetType(`dataset '${address}'`, `file ${id}`, deliveryType, fileType);
          if (mismatch !== null) {
            throw new DatasetTypeMismatchError(record.workspace, address, mismatch);
          }
          await storage.objects.adoptFile(repoPath, stagingPath!, record.hash);
          result = await deliveryAdoptStored(
            storage,
            repoPath,
            record.workspace,
            { address, type: deliveryType },
            record.hash,
            { runner, onProgress: report, tasksLock },
          );
        } else {
          result = await objectAdoptFile(storage, repoPath, stagingPath!, {
            expectHash: record.hash,
            declared: { subject: `manual load '${address}'`, type: deliveryType },
            runner,
            onProgress: report,
            link: true,
          });
        }
        if (!(await touchReachable(storage, repoPath, [result.hash]))) {
          throw new ObjectNotFoundError(result.hash);
        }
        return result;
      });
      return variant('completed', { hash: adopted.hash, size: BigInt(adopted.size) });
    } catch (err) {
      if (err instanceof DatasetTypeMismatchError) {
        return variant('type_mismatch', { path: err.path, message: err.message });
      }
      if (err instanceof Error && err.name === 'DatasetFileTypeMismatchError') {
        return variant('type_mismatch', { path: `.records.${record.record}.${record.source}`, message: err.message });
      }
      return variant('failed', { message: err instanceof Error ? err.message : String(err) });
    } finally {
      if (stagingPath !== null) await unlink(stagingPath).catch(() => {});
    }
  }

  clear(): void {
    for (const timer of this.abandonTimers.values()) clearTimeout(timer);
    this.abandonTimers.clear();
    this.records.clear();
    this.partPlans.clear();
    this.commits.clear();
  }
}

// =============================================================================
// Dataset Download
// =============================================================================

class InMemoryDatasetDownloadStore implements DatasetDownloadStore {
  private readonly records = new Map<string, { repo: string; hash: string }>();

  constructor(private readonly baseUrl: string) {}

  async getDownloadUrl(repo: string, hash: string): Promise<string> {
    const id = randomUUID();
    this.records.set(id, { repo, hash });
    return `${this.baseUrl}/api/downloads/${id}`;
  }

  async get(id: string): Promise<{ repo: string; hash: string } | null> {
    return this.records.get(id) ?? null;
  }

  async delete(id: string): Promise<void> {
    this.records.delete(id);
  }

  clear(): void {
    this.records.clear();
  }
}

// =============================================================================
// Package Import
// =============================================================================

class InMemoryPackageImportStore implements PackageImportStore {
  private readonly records = new Map<string, PackageImport>();
  private readonly executing = new Set<string>();

  constructor(
    private readonly baseUrl: string,
    private readonly storage?: StorageBackend,
    private readonly getRepoPath?: (repo: string) => string,
  ) {}

  async create(id: string, record: PackageImport): Promise<void> {
    this.records.set(id, record);
  }

  async get(id: string): Promise<PackageImport | null> {
    return this.records.get(id) ?? null;
  }

  async updateStatus(id: string, status: PackageImport['status']): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`Package import ${id} not found`);
    this.records.set(id, { ...record, status });
  }

  async delete(id: string): Promise<void> {
    this.records.delete(id);
  }

  async getUploadUrl(id: string, _repo: string): Promise<string> {
    return `${this.baseUrl}/api/uploads/${id}`;
  }

  async execute(id: string, repo: string): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`Package import ${id} not found`);

    if (this.executing.has(id)) return;
    this.executing.add(id);

    if (!this.storage || !this.getRepoPath) {
      // Mock fallback for tests that don't provide storage
      await this.updateStatus(id, variant('completed', {
        name: 'mock',
        version: '0.0.0',
        packageHash: 'mock',
        objectCount: 0n,
      }));
      this.executing.delete(id);
      return;
    }

    // The zip the upload staged, in the repository.
    const repoPath = this.getRepoPath(repo);
    const zipPath = packageStagingPath(repoPath, id);
    await mkdir(transferStagingDir(repoPath), { recursive: true });
    void handleProcessImport(
      { storage: this.storage, importStore: this },
      { id, repo: repoPath, zip: zipPath },
    ).catch(() => {
      // Error already recorded in job status by handleProcessImport
    }).finally(() => {
      this.executing.delete(id);
    });
  }

  clear(): void {
    this.records.clear();
  }
}

// =============================================================================
// Package Export
// =============================================================================

class InMemoryPackageExportStore implements PackageExportStore {
  private readonly records = new Map<string, PackageExport>();
  private readonly executing = new Set<string>();

  constructor(
    private readonly baseUrl: string,
    private readonly storage?: StorageBackend,
    private readonly getRepoPath?: (repo: string) => string,
  ) {}

  async create(id: string, record: PackageExport): Promise<void> {
    this.records.set(id, record);
  }

  async get(id: string): Promise<PackageExport | null> {
    return this.records.get(id) ?? null;
  }

  async updateStatus(id: string, status: PackageExport['status']): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`Package export ${id} not found`);
    this.records.set(id, { ...record, status });
  }

  async delete(id: string): Promise<void> {
    this.records.delete(id);
  }

  async getDownloadUrl(id: string, _repo: string): Promise<string> {
    return `${this.baseUrl}/api/downloads/${id}`;
  }

  async execute(id: string, repo: string): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`Package export ${id} not found`);

    if (this.executing.has(id)) return;
    this.executing.add(id);

    if (!this.storage || !this.getRepoPath) {
      // Mock fallback for tests that don't provide storage
      await this.updateStatus(id, variant('completed', { size: 0n }));
      this.executing.delete(id);
      return;
    }

    // Staged in the repository until the download takes it, or gc sweeps it.
    const repoPath = this.getRepoPath(repo);
    const zipPath = packageStagingPath(repoPath, id);
    await mkdir(transferStagingDir(repoPath), { recursive: true });
    void handleProcessExport(
      { storage: this.storage, exportStore: this },
      { id, repo: repoPath, zip: zipPath },
    ).catch(() => {
      // Error already recorded in job status by handleProcessExport
    }).finally(() => {
      this.executing.delete(id);
    });
  }

  clear(): void {
    this.records.clear();
  }
}

// =============================================================================
// Workspace Deploy
// =============================================================================

class InMemoryWorkspaceDeployStore implements WorkspaceDeployStore {
  private readonly records = new Map<string, WorkspaceDeployJob>();
  private readonly executing = new Set<string>();

  constructor(
    private readonly storage?: StorageBackend,
    private readonly getRepoPath?: (repo: string) => string,
    private readonly getRunner?: (repoPath: string) => TaskRunner,
  ) {}

  async create(id: string, record: WorkspaceDeployJob): Promise<void> {
    this.records.set(id, record);
  }

  async get(id: string): Promise<WorkspaceDeployJob | null> {
    return this.records.get(id) ?? null;
  }

  async updateStatus(id: string, status: WorkspaceDeployJob['status']): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`Workspace deploy ${id} not found`);
    this.records.set(id, { ...record, status });
  }

  async delete(id: string): Promise<void> {
    this.records.delete(id);
  }

  async execute(id: string, repo: string): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`Workspace deploy ${id} not found`);

    if (this.executing.has(id)) return;
    this.executing.add(id);

    if (!this.storage || !this.getRepoPath) {
      // Mock fallback for tests that don't provide storage
      await this.updateStatus(id, variant('completed', { records: [], indexes: [], inputs: [], warnings: [] }));
      this.executing.delete(id);
      return;
    }

    // The deploy runs in this process, on the runner every record operation
    // of the server runs on, and outlives the request that started it.
    const repoPath = this.getRepoPath(repo);
    const runner = this.getRunner?.(repoPath);
    void handleProcessDeploy(
      { storage: this.storage, deployStore: this, ...(runner !== undefined && { runner }) },
      { id, repo: repoPath },
    ).catch(() => {
      // Error already recorded in job status by handleProcessDeploy
    }).finally(() => {
      this.executing.delete(id);
    });
  }

  clear(): void {
    this.records.clear();
  }
}

// =============================================================================
// Repository GC
// =============================================================================

class InMemoryRepoGcStore implements RepoGcStore {
  private readonly records = new Map<string, RepoGcJob>();
  private readonly executing = new Set<string>();

  constructor(
    private readonly storage?: StorageBackend,
    private readonly getRepoPath?: (repo: string) => string,
    private readonly getRunner?: (repoPath: string) => TaskRunner,
  ) {}

  async create(id: string, record: RepoGcJob): Promise<void> {
    this.records.set(id, record);
  }

  async get(id: string): Promise<RepoGcJob | null> {
    return this.records.get(id) ?? null;
  }

  async updateStatus(id: string, status: RepoGcJob['status']): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`gc job ${id} not found`);
    this.records.set(id, { ...record, status });
  }

  async delete(id: string): Promise<void> {
    this.records.delete(id);
  }

  async execute(id: string, repo: string): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`gc job ${id} not found`);

    if (this.executing.has(id)) return;
    this.executing.add(id);

    if (!this.storage || !this.getRepoPath) {
      // Mock fallback for tests that don't provide storage
      await this.updateStatus(id, {
        status: variant('succeeded', null),
        stats: some({
          deletedObjects: 0n, deletedPartials: 0n, retainedObjects: 0n, skippedYoung: 0n, bytesFreed: 0n,
          deletedRuns: 0n, deletedExecutions: 0n,
        }),
        error: none,
      });
      this.executing.delete(id);
      return;
    }

    // gc runs in this process, and outlives the request that started it. Its
    // history prune takes the runner's judgement of what still runs.
    const repoPath = this.getRepoPath(repo);
    const runner = this.getRunner?.(repoPath);
    void handleProcessGc(
      { storage: this.storage, gcStore: this, ...(runner !== undefined && { runner }) },
      { id, repo: repoPath },
    ).catch(() => {
      // Error already recorded in job status by handleProcessGc
    }).finally(() => {
      this.executing.delete(id);
    });
  }

  clear(): void {
    this.records.clear();
  }
}

// =============================================================================
// Split Call
// =============================================================================

/**
 * The local server's split calls: records in memory, each job run in this
 * process on the repository's runner, and its record forgotten a while after
 * it finishes.
 */
class InMemorySplitCallStore implements SplitCallStore {
  private readonly records = new Map<string, SplitCallJob>();
  private readonly executing = new Set<string>();

  constructor(
    private readonly storage?: StorageBackend,
    private readonly getRepoPath?: (repo: string) => string,
    private readonly getRunner?: (repoPath: string) => TaskRunner,
    private readonly width?: number,
  ) {}

  async create(id: string, record: SplitCallJob): Promise<void> {
    this.records.set(id, record);
    // A job filed already finished — a launch that found the request wrong —
    // is forgotten as one that ran is.
    if (record.status.type !== 'processing') this.forget(id);
  }

  async get(id: string): Promise<SplitCallJob | null> {
    return this.records.get(id) ?? null;
  }

  async updateStatus(id: string, status: SplitCallJob['status']): Promise<boolean> {
    const record = this.records.get(id);
    if (!record) throw new Error(`Split call ${id} not found`);
    // Checked and written with nothing awaited between: one step.
    if (record.status.type !== 'processing') return false;
    this.records.set(id, { ...record, status });
    return true;
  }

  async delete(id: string): Promise<void> {
    this.records.delete(id);
  }

  async execute(id: string, repo: string): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`Split call ${id} not found`);
    if (record.status.type !== 'processing' || this.executing.has(id)) return;
    this.executing.add(id);

    const repoPath = this.storage !== undefined && this.getRepoPath !== undefined ? this.getRepoPath(repo) : undefined;
    const runner = repoPath === undefined ? undefined : this.getRunner?.(repoPath);
    if (this.storage === undefined || repoPath === undefined || runner === undefined) {
      await this.updateStatus(id, variant('failed', { message: 'this backend runs no split call: it was given no storage or runner' }));
      this.executing.delete(id);
      this.forget(id);
      return;
    }

    // The job runs in this process, on the runner every task of the server
    // runs on, and outlives the request that launched it.
    void handleProcessSplitCall(
      { storage: this.storage, splitCallStore: this, runner, ...(this.width !== undefined && { width: this.width }) },
      { id, repo: repoPath },
    ).catch(() => {
      // Error already recorded in job status by handleProcessSplitCall
    }).finally(() => {
      this.executing.delete(id);
      this.forget(id);
    });
  }

  /** Forgets a finished job once its poll has had a while to read it. */
  private forget(id: string): void {
    setTimeout(() => { this.records.delete(id); }, SPLIT_CALL_RESULT_TTL_MS).unref();
  }

  clear(): void {
    this.records.clear();
  }
}

// =============================================================================
// Function Calls
// =============================================================================

/**
 * The function calls of a backend given no storage or runner: it runs none, so
 * a call dispatched to it is recorded lost, saying why.
 */
const NO_FUNCTION_CALLS: FunctionCallDispatch = {
  execute: async () => {
    throw new Error('this backend runs no function call: it was given no storage or runner');
  },
  wait: async () => null,
  cancel: async () => {},
};

const NO_RECORD_LOADS: RecordLoadDispatch = {
  execute: async () => {
    throw new Error('this backend runs no record load: it was given no storage or runner');
  },
  wait: async () => null,
  cancel: async () => {},
};

// =============================================================================
// Transfer Backend
// =============================================================================

export interface InMemoryTransferBackendOptions {
  baseUrl?: string;
  storage?: StorageBackend;
  getRepoPath?: (repo: string) => string;
  /**
   * The runner, for a repository's path, that a deploy job runs its
   * migrations and index builds on, an upload's commit its intake units, and a
   * split call its units, and whose judgement of what still runs gc's history
   * prune takes. Without one, a deploy that owes either is refused before it
   * writes anything, a commit of a collection the store does not know fails, a
   * split call fails, and gc keeps every execution recorded running.
   */
  getRunner?: (repoPath: string) => TaskRunner;
  /**
   * The part size dataset uploads are planned with (default
   * {@link DEFAULT_TRANSFER_PART_BYTES}). An upload no larger is one part.
   */
  partBytes?: number;
  /**
   * How an upload's commit takes the staged bytes in (default `file`): `object`
   * commits as a store whose uploads land in an object store does, adopting the
   * object the bytes hash to — what a test of that path runs.
   */
  commitAs?: UploadCommitForm;
  /**
   * How many units a `first` split call's job keeps running at once (#1110),
   * 4 by default: a server passes its budget's cores.
   */
  splitCallWidth?: number;
  /**
   * How often a running function call reads its record for a request to
   * cancel it, in ms (default a second). A request made through this backend's
   * dispatch stops the call at once whatever this is.
   */
  functionCallWatchMs?: number;
}

export class InMemoryTransferBackend implements TransferBackend {
  readonly datasetUpload: InMemoryDatasetUploadStore;
  readonly objectUpload: InMemoryObjectUploadStore;
  readonly datasetDownload: InMemoryDatasetDownloadStore;
  readonly packageImport: InMemoryPackageImportStore;
  readonly packageExport: InMemoryPackageExportStore;
  readonly workspaceDeploy: InMemoryWorkspaceDeployStore;
  readonly repoGc: InMemoryRepoGcStore;
  readonly splitCall: InMemorySplitCallStore;
  readonly functionCalls: FunctionCallDispatch;
  readonly recordLoads: RecordLoadDispatch;

  constructor(options: InMemoryTransferBackendOptions) {
    const baseUrl = options.baseUrl ?? '';
    const partBytes = options.partBytes ?? DEFAULT_TRANSFER_PART_BYTES;
    if (!Number.isSafeInteger(partBytes) || partBytes < 1) {
      throw new Error(`partBytes must be a positive integer, got ${partBytes}`);
    }
    this.datasetUpload = new InMemoryDatasetUploadStore(baseUrl, BigInt(partBytes), options.storage, options.getRepoPath, options.getRunner, options.commitAs);
    this.objectUpload = new InMemoryObjectUploadStore(baseUrl, BigInt(partBytes), options.storage, options.getRepoPath, options.getRunner, options.commitAs);
    this.datasetDownload = new InMemoryDatasetDownloadStore(baseUrl);
    this.packageImport = new InMemoryPackageImportStore(baseUrl, options.storage, options.getRepoPath);
    this.packageExport = new InMemoryPackageExportStore(baseUrl, options.storage, options.getRepoPath);
    this.workspaceDeploy = new InMemoryWorkspaceDeployStore(options.storage, options.getRepoPath, options.getRunner);
    this.repoGc = new InMemoryRepoGcStore(options.storage, options.getRepoPath, options.getRunner);
    this.splitCall = new InMemorySplitCallStore(options.storage, options.getRepoPath, options.getRunner, options.splitCallWidth);
    // A call runs in this process, on the runner every task of the server runs
    // on, and outlives the request that filed it
    const { storage, getRepoPath, getRunner, functionCallWatchMs } = options;
    this.functionCalls = storage === undefined || getRepoPath === undefined || getRunner === undefined
      ? NO_FUNCTION_CALLS
      : new InProcessFunctionCallDispatch({ storage, getRepoPath, getRunner, ...(functionCallWatchMs !== undefined && { watchMs: functionCallWatchMs }) });
    this.recordLoads = storage === undefined || getRepoPath === undefined || getRunner === undefined
      ? NO_RECORD_LOADS
      : new InProcessRecordLoadDispatch({
        storage,
        getRepoPath,
        getRunner,
        ...(functionCallWatchMs !== undefined && { cancelPollMs: functionCallWatchMs }),
      });
  }

  clear(): void {
    this.datasetUpload.clear();
    this.objectUpload.clear();
    this.datasetDownload.clear();
    this.packageImport.clear();
    this.packageExport.clear();
    this.workspaceDeploy.clear();
    this.repoGc.clear();
    this.splitCall.clear();
  }
}
