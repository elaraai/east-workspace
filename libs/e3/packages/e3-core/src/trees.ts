/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Low-level tree and dataset operations for e3 repositories.
 *
 * Trees are persistent data structures with structural sharing (like git trees).
 * Each tree node contains DataRefs pointing to either other trees or dataset values.
 *
 * Tree operations require a Structure parameter which describes the shape of the
 * tree node. This enables proper encoding/decoding with the correct StructType
 * and supports future tree types (array, variant, etc.).
 *
 * Workspace operations use per-dataset ref files (DatasetRef) instead of tree
 * traversal. This enables concurrent writes without serialization.
 *
 * Low-level tree read/write operations remain for computing root hashes and
 * for package operations.
 */

import {
  Beast2LimitError,
  decodeBeast2,
  decodeBeast2For,
  encodeBeast2For,
  printIdentifier,
  readBeast2LogicalBytes,
  readBeast2Type,
  StructType,
  variant,
  type EastType,
  type EastTypeValue,
} from '@elaraai/east';
import { DataRefType, WorkspaceRecordType, checkDatasetType, datasetAddress, encodeDatasetBlob, isCollectionRoot, manifestByteSize, manifestElementCount, treePathToRefPath, type DataRef, type DatasetRef, type Structure, type TreePath, type VersionVector } from '@elaraai/e3-types';
import { openDatasetObject, readDatasetWhole } from './dataset-open.js';
import { hashMemo, storageMemoKey } from './memo.js';
import { storeCollection } from './store-collection.js';
import { packageObjectRead, packageRead } from './packages.js';
import { wakeWorkspace, withRunningWork } from './running-work.js';
import {
  WorkspaceNotFoundError,
  WorkspaceNotDeployedError,
  WorkspaceLockError,
  DatasetNotFoundError,
  DatasetPathError,
  PayloadTooLargeError,
  DatasetRefConflictError,
  DatasetTypeMismatchError,
  checkName,
  lockStateToHolderInfo,
} from './errors.js';

// Bounded retries when a concurrent writer wins the per-path CAS. e3 set is a
// blind replace, so a conflict just means re-read the fresh revision and write
// again; a small cap is plenty since each loser re-attempts immediately.
const MAX_SET_DATASET_RETRIES = 5;
import type { StorageBackend, LockHandle } from './storage/interfaces.js';

/**
 * A tree object: mapping of field names to data references.
 *
 * This is a plain object (not a Map) because tree objects are encoded as
 * StructTypes with known field names derived from the Structure.
 */
export type TreeObject = Record<string, DataRef>;

/**
 * Build the EastType for a tree object based on its structure.
 *
 * For struct trees, creates a StructType with DataRefType for each field.
 * Future: will handle array, variant, and other tree types.
 *
 * @param structure - The structure describing this tree node
 * @returns The EastType for encoding/decoding the tree object
 */
function treeTypeFromStructure(structure: Structure): EastType {
  if (structure.type === 'struct') {
    // The fields in the structure's order, as a list: an object would list a
    // field named like an integer first, and StructType refuses one (#1574)
    return StructType([...structure.value.keys()].map((fieldName) => [fieldName, DataRefType] as const));
  } else if (structure.type === 'value') {
    throw new Error('Cannot create tree type for a value structure - this is a dataset, not a tree');
  } else {
    throw new Error(`Unsupported structure type: ${(structure as Structure).type}`);
  }
}

/**
 * Read and decode a tree object from the object store.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - Hash of the tree object
 * @param structure - The structure describing this tree node's shape
 * @returns The decoded tree object (field name -> DataRef)
 * @throws If object not found, structure is not a tree, or decoding fails
 */
export async function treeRead(
  storage: StorageBackend,
  repo: string,
  hash: string,
  structure: Structure
): Promise<TreeObject> {
  const treeType = treeTypeFromStructure(structure);
  const data = await storage.objects.read(repo, hash);
  const decoder = decodeBeast2For(treeType);
  return decoder(data) as TreeObject;
}

/**
 * Encode and write a tree object to the object store.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param fields - Object mapping field names to DataRefs
 * @param structure - The structure describing this tree node's shape
 * @returns Hash of the written tree object
 * @throws If structure is not a tree or encoding fails
 */
export async function treeWrite(
  storage: StorageBackend,
  repo: string,
  fields: TreeObject,
  structure: Structure
): Promise<string> {
  const treeType = treeTypeFromStructure(structure);
  const encoder = encodeBeast2For(treeType);
  const data = encoder(fields);
  return storage.objects.write(repo, data);
}

/**
 * Read and decode a dataset value from the object store.
 *
 * The .beast2 format includes type information in the header, so values
 * can be decoded without knowing the schema in advance. A collection stored
 * as a segment manifest is spliced back into one blob first, so the decoded
 * value is the same whichever layout it was written in.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - Hash of the dataset value
 * @returns The decoded value and its type
 * @throws If object not found or not a valid beast2 object
 */
export async function datasetRead(
  storage: StorageBackend,
  repo: string,
  hash: string
): Promise<{ type: EastType; value: unknown }> {
  const data = await readDatasetWhole(storage, repo, hash);
  const result = decodeBeast2(data);
  return { type: result.type as EastType, value: result.value };
}

/** Whether a dataset root type is a collection (Array/Set/Dict) — the kinds
 *  stored segmented + indexed so the paged read API can seek.
 *
 *  Re-exported from `@elaraai/e3-types`, which is where the rule now lives so
 *  that the package EXPORT path obeys it too (#584). */
export { isCollectionRoot };

/**
 * Encode and write a dataset value to the object store.
 *
 * Collection-rooted values go in as segment objects under a content-defined
 * boundary rule plus a manifest naming them, at every size — so the paged read
 * API decodes only the segments a window touches, and a write that changes one
 * row stores one new segment while the rest deduplicate by hash against what is
 * already there. Non-collection roots keep the whole-value encode.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param value - The value to encode
 * @param type - The East type for encoding (EastType or EastTypeValue)
 * @returns Hash of the written dataset object — the manifest, for a collection
 */
export async function datasetWrite(
  storage: StorageBackend,
  repo: string,
  value: unknown,
  type: EastType | EastTypeValue
): Promise<string> {
  const data = await encodeDatasetBlob(type, value, (objects) => storage.objects.writeMany(repo, objects));
  return storage.objects.write(repo, data);
}

// =============================================================================
// High-level Operations (by path) - Package operations using tree traversal
// =============================================================================

/**
 * A dataset leaf as the deployed package's structure describes it.
 */
export interface DatasetLeaf {
  /** The type the dataset declares — what every door checks a write against. */
  readonly type: EastTypeValue;
  /** Whether a set is allowed here (task outputs are not writable). */
  readonly writable: boolean;
  /** `.inputs.table` — how every message names this dataset. */
  readonly address: string;
  /** `inputs/table` — the per-dataset ref file's path. */
  readonly refPath: string;
}

/**
 * Resolve a tree path against a workspace's deployed structure to the dataset
 * leaf it names.
 *
 * @remarks
 * The one navigation every write door shares: it is what makes
 * {@link workspaceSetDataset} and `datasetAdoptFile` agree on the declared
 * type, the writable flag, and the spelling of the path in their errors.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param treePath - Path to the dataset
 * @returns The leaf's declared type, writability and addresses
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws {WorkspaceNotFoundError} If the workspace does not exist
 * @throws {WorkspaceNotDeployedError} If the workspace has no package deployed
 * @throws If the path is empty, invalid, or names a tree rather than a dataset
 */
export async function workspaceResolveDataset(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath
): Promise<DatasetLeaf> {
  if (treePath.length === 0) {
    throw new DatasetPathError(ws, '', 'Cannot address a dataset at root path - root is always a tree');
  }
  const { rootStructure } = await getWorkspaceStructure(storage, repo, ws);
  const fullPath = treePath.map(s => s.value).join('.');

  let currentStructure = rootStructure;
  for (let i = 0; i < treePath.length; i++) {
    const segment = treePath[i]!;
    if (currentStructure.type !== 'struct') {
      throw new DatasetNotFoundError(ws, fullPath);
    }
    const childStructure = currentStructure.value.get(segment.value);
    if (!childStructure) {
      throw new DatasetNotFoundError(ws, fullPath);
    }
    currentStructure = childStructure;
  }

  if (currentStructure.type !== 'value') {
    throw new DatasetPathError(ws, fullPath, `Path '${fullPath}' points to a tree, not a dataset`);
  }

  return {
    type: currentStructure.value.type as EastTypeValue,
    writable: currentStructure.value.writable,
    address: datasetAddress(treePath.map(s => s.value)),
    refPath: treePathToRefPath(treePath),
  };
}

/**
 * Options for setting a workspace dataset.
 */
export interface WorkspaceSetDatasetOptions {
  /**
   * External workspace lock to use. If provided, the caller is responsible
   * for releasing the lock after the operation. If not provided, workspaceSetDataset
   * will acquire and release a lock internally.
   */
  lock?: LockHandle;
  /**
   * External shared tasks lock (`TASKS_LOCK`) acquired ahead of `lock` under
   * the global L1 -> L2 lock hierarchy.
   */
  tasksLock?: LockHandle;
}

/**
 * Update a dataset at a path within a workspace.
 *
 * Writes the value to the object store and updates the per-dataset ref file.
 * Uses shared structure lock to allow concurrent writes.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param treePath - Path to the dataset
 * @param value - The new value to write
 * @param type - The East type for encoding the value (EastType or EastTypeValue)
 * @param options - Optional settings including external lock
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws {WorkspaceLockError} If workspace is locked by another process
 * @throws If workspace not deployed, path invalid, path points to a tree, or a
 *   garbage collection is running
 */
export async function workspaceSetDataset(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath,
  value: unknown,
  type: EastType | EastTypeValue,
  options: WorkspaceSetDatasetOptions = {}
): Promise<void> {
  await withDatasetWriteLock(storage, repo, ws, treePath, options.lock, async (leaf) => {
    // The type the caller encodes with must be the type the dataset declares.
    // Exact equality, not assignability: the runner decodes the object BY the
    // declared type and beast2 decoding is type-directed, so a merely
    // assignable blob still decodes wrong — and it would do so inside the
    // consuming task, naming neither this dataset nor the field that moved.
    // Checked before `datasetWrite`, so a refusal leaves the store untouched.
    const mismatch = checkDatasetType(`dataset '${leaf.address}'`, 'the value', leaf.type, type);
    if (mismatch) throw new DatasetTypeMismatchError(ws, leaf.address, mismatch);

    await setDatasetValueRef(storage, repo, ws, treePath, leaf, await datasetWrite(storage, repo, value, type));
  }, options.tasksLock);
}

/**
 * Update a dataset from beast2 bytes as they arrive — an upload's body.
 *
 * @remarks
 * The bytes' wire type is read from their head and checked against the type
 * the dataset declares, exactly as {@link workspaceSetDataset} checks a
 * value's, before anything is stored. A collection then goes into the store
 * through its door a segment of the upload at a time, so the value is never
 * held — whatever layout the client wrote it in, what is stored is the
 * canonical manifest. Any other value is decoded and written as
 * {@link workspaceSetDataset} writes it.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param treePath - Path to the dataset
 * @param chunks - The value's beast2 bytes, in order
 * @param options - Optional settings including external lock
 * @throws {DatasetTypeMismatchError} When the bytes hold another type than
 *   the dataset declares
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws {WorkspaceLockError} If workspace is locked by another process
 * @throws If workspace not deployed, path invalid, the dataset is not
 *   writable, the bytes are not a value the store takes, or a garbage
 *   collection is running
 */
export async function workspaceSetDatasetBytes(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath,
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  options: WorkspaceSetDatasetOptions = {}
): Promise<void> {
  await withDatasetWriteLock(storage, repo, ws, treePath, options.lock, async (leaf) => {
    const { typeValue, chunks: body, close } = await readHeadType(chunks);
    let hash: string;
    try {
      const mismatch = checkDatasetType(`dataset '${leaf.address}'`, 'the value', leaf.type, typeValue);
      if (mismatch) throw new DatasetTypeMismatchError(ws, leaf.address, mismatch);

      if (isCollectionRoot(leaf.type)) {
        hash = await storeCollection(storage, repo, leaf.type, [{ chunks: body }]);
      } else {
        const parts: Uint8Array[] = [];
        let totalBytes = 0;
        for await (const part of body) {
          totalBytes += part.byteLength;
          if (totalBytes > NON_COLLECTION_MAX_BYTES) {
            throw new PayloadTooLargeError(`Dataset payload exceeds the ${NON_COLLECTION_MAX_BYTES} byte limit for non-collection values`);
          }
          parts.push(part);
        }
        const raw = concatBytes(parts);
        const logicalBytes = readBeast2LogicalBytes(raw, { maxTypeSectionBytes: HEAD_TYPE_MAX_BYTES });
        if (logicalBytes > NON_COLLECTION_MAX_BYTES) {
          throw new PayloadTooLargeError(`Dataset payload inflates to ${logicalBytes} bytes, exceeding the ${NON_COLLECTION_MAX_BYTES} byte limit`);
        }
        const decoded = decodeBeast2For(leaf.type, {
          limits: {
            maxTypeSectionBytes: HEAD_TYPE_MAX_BYTES,
            maxEntries: NON_COLLECTION_MAX_ENTRIES,
            maxTotalEntries: NON_COLLECTION_MAX_ENTRIES,
            backReferences: true,
          },
        })(raw);
        hash = await datasetWrite(storage, repo, decoded, leaf.type);
      }
    } finally {
      await close();
    }
    await setDatasetValueRef(storage, repo, ws, treePath, leaf, hash);
  }, options.tasksLock);
}

/**
 * Runs a write to one writable dataset under the workspace's shared
 * `dataset_write` lock — the caller's, when it holds one — and the tasks lock.
 *
 * @remarks
 * Every door write goes through here. The workspace lock fences it out of a
 * deploy or a removal, and the tasks lock out of a sweep: a collection's
 * segments are stored before the ref that names them, which for a large
 * delivery is minutes, and a sweep in between would delete them.
 *
 * The workspace's name is checked before the lock is taken. The lock store
 * checks a lock's name, which may hold the `#` and `~` no workspace's may, and
 * a backend's stores may take any name, so a write to a workspace that cannot
 * exist would otherwise be refused, if at all, as something else.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param treePath - Path to the dataset
 * @param externalLock - A workspace lock the caller already holds
 * @param write - The write, given the dataset's leaf
 * @returns What `write` returns
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws {WorkspaceLockError} If workspace is locked by another process
 * @throws If the dataset is not writable, or a garbage collection is running
 * @internal
 */
export async function withDatasetWriteLock<T>(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath,
  externalLock: LockHandle | undefined,
  write: (leaf: DatasetLeaf) => Promise<T>,
  externalTasksLock?: LockHandle,
): Promise<T> {
  checkName('workspace', ws);
  if (treePath.length === 0) {
    throw new DatasetPathError(ws, '', 'Cannot set dataset at root path - root is always a tree');
  }
  // Strict global lock hierarchy: acquire L1 (TASKS_LOCK shared) strictly before L2 (ws shared),
  // and release L2 strictly before L1.
  return withRunningWork(storage, repo, async () => {
    let lock: LockHandle | null = externalLock ?? null;
    if (!lock) {
      lock = await storage.locks.acquire(repo, ws, variant('dataset_write', null), { mode: 'shared' });
      if (!lock) {
        const state = await storage.locks.getState(repo, ws);
        throw new WorkspaceLockError(ws, state ? lockStateToHolderInfo(state) : undefined);
      }
    }
    try {
      const leaf = await workspaceResolveDataset(storage, repo, ws, treePath);
      if (!leaf.writable) {
        const pathStr = treePath.map(s => s.value).join('.');
        throw new Error(`Dataset at '${pathStr}' is not writable`);
      }
      return await write(leaf);
    } finally {
      // Only release the lock if we acquired it internally (strictly before L1 release)
      if (!externalLock) {
        await lock.release();
      }
    }
  }, externalTasksLock);
}

/**
 * Points a dataset's ref at a value already in the store.
 *
 * @remarks
 * A root input references its own current value in its version vector. The
 * dataflow reconstructs this from the value hash, so populating it here is
 * additive — but it writes the self-entry the reactive spec tracks. The write
 * is conditional, so a concurrent set on the same path cannot silently drop
 * this one mid-write; the replace is blind, so on a revision conflict it
 * re-reads the current revision and tries again.
 */
async function setDatasetValueRef(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath,
  leaf: DatasetLeaf,
  hash: string
): Promise<void> {
  const selfKeypath = treePath.map(s => '.' + printIdentifier(s.value)).join('');
  const datasetRef: DatasetRef = variant('value', {
    hash,
    versions: new Map([[selfKeypath, hash], ['$userSet', '1']]),
  });
  for (let attempt = 0; ; attempt++) {
    const existing = await storage.datasets.readVersioned(repo, ws, leaf.refPath);
    try {
      await storage.datasets.writeIf(repo, ws, leaf.refPath, datasetRef, existing?.revision ?? null);
      await wakeWorkspace(storage, repo, ws);
      return;
    } catch (err) {
      if (err instanceof DatasetRefConflictError && attempt < MAX_SET_DATASET_RETRIES) continue;
      throw err;
    }
  }
}

/** Bytes of a stream's head the wire type is read from, at most — a type
 *  section wider than 16 MiB is malformed, not merely large. */
const HEAD_TYPE_MAX_BYTES = 16 * 1024 * 1024;

/** Maximum wire and inflated (logical) bytes accepted for an inline
 *  non-collection dataset write: guards against unbounded buffering and
 *  deflate bombs. Collections stream segment-by-segment via `storeCollection`. */
const NON_COLLECTION_MAX_BYTES = 64 * 1024 * 1024;

/** Maximum total entries accepted across nested containers inside an inline
 *  non-collection dataset write (~440 MiB ceiling; back-references stay enabled
 *  since aliasing is legitimate in dataset values and stays linear). */
const NON_COLLECTION_MAX_ENTRIES = 4_000_000;

/** Geometric byte thresholds at which `readHeadType` probes `readBeast2Type`
 *  so many small chunks do not trigger quadratic O(N^2) concatenation copies. */
const HEAD_TYPE_PROBES = [
  4 * 1024,
  16 * 1024,
  64 * 1024,
  256 * 1024,
  1024 * 1024,
  4 * 1024 * 1024,
  HEAD_TYPE_MAX_BYTES,
] as const;

/** BEAST2 container magic prefix (`0x89 'E' 'a' 's' 't' 0x0D 0x0A`) followed by version 0x04 or 0x05. */
const BEAST2_MAGIC_PREFIX = [0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A] as const;

/** Whether `bytes` starts with valid BEAST2 v4 or v5 container magic. */
function hasBeast2Magic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  for (let i = 0; i < 7; i++) {
    if (bytes[i] !== BEAST2_MAGIC_PREFIX[i]) return false;
  }
  return bytes[7] === 0x04 || bytes[7] === 0x05;
}

/** The bytes of `parts`, one after another, in one new array. */
function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  let length = 0;
  for (const part of parts) length += part.length;
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/**
 * The wire type at the head of a stream of beast2 bytes, and the stream whole
 * again: the chunks read to find the type, then the rest as they arrive.
 */
async function readHeadType(
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>
): Promise<{ typeValue: EastTypeValue; chunks: AsyncIterable<Uint8Array>; close: () => Promise<void> }> {
  const iterator: AsyncIterator<Uint8Array> | Iterator<Uint8Array> = Symbol.asyncIterator in chunks
    ? (chunks as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
    : (chunks as Iterable<Uint8Array>)[Symbol.iterator]();
  const head: Uint8Array[] = [];
  let length = 0;
  let ended = false;
  let closed = false;
  let magicChecked = false;
  let probedOnce = false;
  let probeIdx = 0;
  let typeValue: EastTypeValue | undefined;

  const close = async (): Promise<void> => {
    if (closed || ended) return;
    closed = true;
    await iterator.return?.();
  };

  while (typeValue === undefined) {
    const next = await iterator.next();
    if (next.done === true) ended = true;
    else if (next.value.length === 0) continue;
    else {
      head.push(next.value);
      length += next.value.length;
    }

    // Fail fast once 8 bytes are available if the stream does not begin with
    // valid BEAST2 v4/v5 magic — avoids buffering up to 16 MiB of garbage.
    if (!magicChecked && (ended || length >= 8)) {
      magicChecked = true;
      const prefix = concatBytes(head);
      if (!hasBeast2Magic(prefix)) {
        await close();
        throw new Error(
          prefix.byteLength < 8
            ? `Data too short for Beast2 format: ${prefix.byteLength} bytes`
            : 'beast2: not a beast2 container (invalid magic header)',
        );
      }
      probedOnce = true;
      while (probeIdx < HEAD_TYPE_PROBES.length && length >= HEAD_TYPE_PROBES[probeIdx]!) probeIdx++;
      try {
        typeValue = readBeast2Type(prefix, { maxTypeSectionBytes: HEAD_TYPE_MAX_BYTES });
        break;
      } catch (err) {
        if (err instanceof Beast2LimitError || ended || length >= HEAD_TYPE_MAX_BYTES) {
          await close();
          throw err;
        }
        continue;
      }
    }

    if (!probedOnce) continue;

    const nextThreshold = probeIdx < HEAD_TYPE_PROBES.length ? HEAD_TYPE_PROBES[probeIdx]! : HEAD_TYPE_MAX_BYTES;
    if (!ended && length < nextThreshold) continue;
    while (probeIdx < HEAD_TYPE_PROBES.length && length >= HEAD_TYPE_PROBES[probeIdx]!) probeIdx++;

    try {
      typeValue = readBeast2Type(concatBytes(head), { maxTypeSectionBytes: HEAD_TYPE_MAX_BYTES });
    } catch (err) {
      // A limit refusal is final; a short head fails like a malformed one, so
      // read on to the next geometric threshold until the type section fits.
      if (err instanceof Beast2LimitError || ended || length >= HEAD_TYPE_MAX_BYTES) {
        await close();
        throw err;
      }
    }
  }
  async function* whole(): AsyncGenerator<Uint8Array> {
    try {
      yield* head;
      while (!ended) {
        const next = await iterator.next();
        if (next.done === true) ended = true;
        else yield next.value;
      }
    } finally {
      await close();
    }
  }
  return { typeValue, chunks: whole(), close };
}

// =============================================================================
// Workspace Helper Functions
// =============================================================================

/**
 * Read a deployed workspace's state.
 *
 * The name is checked here rather than left to the ref store, so every read
 * that resolves a path refuses a workspace that cannot exist alike, whichever
 * backend answers.
 *
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws {WorkspaceNotFoundError} If workspace doesn't exist
 * @throws {WorkspaceNotDeployedError} If workspace exists but not deployed
 */
async function readWorkspaceState(storage: StorageBackend, repo: string, ws: string) {
  checkName('workspace', ws);
  const data = await storage.refs.workspaceRead(repo, ws);
  if (data === null) {
    throw new WorkspaceNotFoundError(ws);
  }
  const record = decodeBeast2For(WorkspaceRecordType)(data);
  if (record.type === 'none') {
    throw new WorkspaceNotDeployedError(ws);
  }
  return record.value;
}

/**
 * Get root structure for a workspace.
 * Reads the deployed package object to get the structure: once per package,
 * and then from memory ({@link packageObjectRead}).
 */
async function getWorkspaceStructure(
  storage: StorageBackend,
  repo: string,
  ws: string
): Promise<{ rootStructure: Structure }> {
  const wsState = await readWorkspaceState(storage, repo, ws);
  const pkgObject = await packageObjectRead(storage, repo, wsState.packageHash);
  return {
    rootStructure: pkgObject.data.structure,
  };
}

// =============================================================================
// Workspace High-level Operations (by path) - Using per-dataset refs
// =============================================================================

/**
 * List field names at a tree path within a workspace's data tree.
 *
 * Uses the structure to determine available fields (no tree traversal needed).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param treePath - Path to the tree node
 * @returns Array of field names at the path
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws If workspace not deployed, path invalid, or path points to a dataset
 */
export async function workspaceListTree(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath
): Promise<string[]> {
  const { rootStructure } = await getWorkspaceStructure(storage, repo, ws);
  const fullPath = treePath.map(s => s.value).join('.');

  // Navigate structure to find the target node
  let currentStructure = rootStructure;
  for (let i = 0; i < treePath.length; i++) {
    const segment = treePath[i]!;
    if (currentStructure.type !== 'struct') {
      const pathStr = treePath.slice(0, i).map(s => s.value).join('.');
      throw new DatasetPathError(ws, pathStr, `Path '${pathStr}' points to a dataset, not a tree`);
    }

    const childStructure = currentStructure.value.get(segment.value);
    if (!childStructure) {
      throw new DatasetNotFoundError(ws, fullPath);
    }
    currentStructure = childStructure;
  }

  if (currentStructure.type !== 'struct') {
    throw new DatasetPathError(ws, fullPath, `Path '${fullPath}' points to a dataset, not a tree`);
  }

  return Array.from(currentStructure.value.keys());
}

/**
 * Read and decode a dataset value at a path within a workspace's data tree.
 *
 * Reads the per-dataset ref file to get the value hash, then decodes the value.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param treePath - Path to the dataset
 * @returns The decoded dataset value
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws If workspace not deployed, path invalid, or path points to a tree
 */
export async function workspaceGetDataset(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath
): Promise<unknown> {
  if (treePath.length === 0) {
    throw new DatasetPathError(ws, '', 'Cannot get dataset at root path - root is always a tree');
  }

  // Validate path against structure
  const leaf = await workspaceResolveDataset(storage, repo, ws, treePath);

  // Read the ref file
  const ref = await storage.datasets.read(repo, ws, leaf.refPath);

  if (!ref || ref.type === 'unassigned') {
    throw new Error(`Dataset at path is unassigned (pending task output)`);
  }

  if (ref.type === 'null') {
    return null;
  }

  // Read and return the dataset value
  const result = await datasetRead(storage, repo, ref.value.hash);
  return result.value;
}

/**
 * Get the hash of a dataset at a path within a workspace's data tree.
 *
 * Reads the per-dataset ref file directly. No tree traversal needed.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param treePath - Path to the dataset
 * @returns Object with ref type and hash (null for unassigned/null refs)
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws If workspace not deployed, path invalid, or path points to a tree
 */
export async function workspaceGetDatasetHash(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath
): Promise<{ refType: DataRef['type']; hash: string | null }> {
  // Checked here, as `readWorkspaceState` checks it for the reads that
  // resolve a path: this one reads the ref alone.
  checkName('workspace', ws);
  if (treePath.length === 0) {
    throw new DatasetPathError(ws, '', 'Cannot get dataset at root path - root is always a tree');
  }

  // Read the ref file directly using the path
  const refPath = treePathToRefPath(treePath);
  const ref = await storage.datasets.read(repo, ws, refPath);

  if (!ref || ref.type === 'unassigned') {
    return { refType: 'unassigned', hash: null };
  }

  if (ref.type === 'null') {
    return { refType: 'null', hash: null };
  }

  return { refType: 'value', hash: ref.value.hash };
}

/**
 * Set a dataset at a path within a workspace using a pre-computed hash.
 *
 * Writes a DatasetRef file directly. No tree path-copy needed.
 *
 * IMPORTANT: This function does NOT acquire a workspace lock. The caller must
 * hold a lock on the workspace before calling this function. This
 * is typically used by dataflowExecute which holds the lock for the entire
 * execution.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param treePath - Path to the dataset
 * @param valueHash - Hash of the dataset value already in the object store
 * @throws If workspace not deployed, path invalid, or path points to a tree
 */
export async function workspaceSetDatasetByHash(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath,
  valueHash: string,
  versions: VersionVector
): Promise<void> {
  if (treePath.length === 0) {
    throw new DatasetPathError(ws, '', 'Cannot set dataset at root path - root is always a tree');
  }

  // Write the DatasetRef directly
  const refPath = treePathToRefPath(treePath);
  const datasetRef: DatasetRef = variant('value', { hash: valueHash, versions });
  await storage.datasets.write(repo, ws, refPath, datasetRef);
}

/**
 * Result of querying a single dataset's status.
 */
export interface DatasetStatusResult {
  /** Ref type: 'unassigned' | 'null' | 'value' */
  refType: DataRef['type'];
  /** Object hash (null for unassigned/null refs) */
  hash: string | null;
  /** East type of the dataset */
  datasetType: EastTypeValue;
  /** Size in bytes (null for unassigned) */
  size: number | null;
  /** Segment count of a stored collection, read from its manifest — `null`
   *  for a non-collection or an unassigned/null ref. Costs one small read,
   *  never the value. */
  segments?: number | null;
  /** Element count (pairs for a Dict) of a stored collection, from the same
   *  manifest — so a re-pointed input is inspectable without decoding it. */
  rows?: number | null;
  /** Bytes the VALUE occupies in the store. For a collection held as a
   *  segment manifest that is the segments plus the manifest, which `size` —
   *  the dataset object's own bytes — is not: a manifest is a few dozen bytes
   *  per segment whatever the value weighs. The header object the manifest
   *  names is not counted; every segment carries those bytes already. `null`
   *  when the geometry was not asked for or could not be read. */
  storedBytes?: number | null;
}

/** Options for {@link workspaceGetDatasetStatus}. */
export interface WorkspaceGetDatasetStatusOptions {
  /**
   * Also read a stored collection's segment and element counts from its
   * manifest.
   *
   * @remarks
   * Off by default, and deliberately: one small read is nothing next to
   * decoding the value, but this call sits in front of the paged-read and
   * key-search endpoints, which are held to reading exactly the segments they
   * decode. The geometry is for the places that DISPLAY a dataset.
   */
  geometry?: boolean;
}

/**
 * Get the status of a single dataset at a path within a workspace.
 *
 * Returns the ref type, hash, East type, and size without downloading the value.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param treePath - Path to the dataset
 * @param options - Whether to also read the stored collection's geometry
 * @returns Dataset status including ref type, hash, type, and size
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws If workspace not deployed, path invalid, or path points to a tree
 */
export async function workspaceGetDatasetStatus(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath,
  options: WorkspaceGetDatasetStatusOptions = {}
): Promise<DatasetStatusResult> {
  if (treePath.length === 0) {
    throw new DatasetPathError(ws, '', 'Cannot get dataset status at root path - root is always a tree');
  }

  const leaf = await workspaceResolveDataset(storage, repo, ws, treePath);
  const datasetType = leaf.type;

  // Read the ref file
  const ref = await storage.datasets.read(repo, ws, leaf.refPath);

  if (!ref || ref.type === 'unassigned') {
    return { refType: 'unassigned', hash: null, datasetType, size: null, segments: null, rows: null, storedBytes: null };
  }

  if (ref.type === 'null') {
    return { refType: 'null', hash: null, datasetType, size: 0, segments: null, rows: null, storedBytes: null };
  }

  // value ref - get size from object store
  const { size } = await storage.objects.stat(repo, ref.value.hash);
  const geometry = options.geometry
    ? await datasetGeometry(storage, repo, ref.value.hash, datasetType, size)
    : { segments: null, rows: null, storedBytes: null };
  return { refType: 'value', hash: ref.value.hash, datasetType, size, ...geometry };
}

/**
 * Segment and element counts of a stored collection.
 *
 * One small object read: the manifest carries both, and the value is never
 * read. A non-collection root, or a collection not stored as a manifest,
 * reports `null` rather than failing a status call — the geometry is a
 * convenience on top of the hash and the size.
 */
async function datasetGeometry(
  storage: StorageBackend,
  repo: string,
  hash: string,
  datasetType: EastTypeValue,
  size: number
): Promise<{ segments: number | null; rows: number | null; storedBytes: number | null }> {
  if (!isCollectionRoot(datasetType)) return { segments: null, rows: null, storedBytes: null };
  try {
    // A record that declares an index names a `$record` state, and the
    // collection hangs off that — so the geometry belongs to the object the
    // opener resolves to, never to the object the ref happened to point at.
    const opened = await openDatasetObject(storage, repo, hash, size);
    if (opened.manifest === null) return { segments: null, rows: null, storedBytes: null };
    const collectionSize = opened.hash === hash ? size : (await storage.objects.stat(repo, opened.hash)).size;
    return {
      segments: opened.manifest.entries.length,
      rows: manifestElementCount(opened.manifest),
      storedBytes: manifestByteSize(opened.manifest) + collectionSize,
    };
  } catch {
    return { segments: null, rows: null, storedBytes: null };
  }
}

/** Stored bytes of the collections the listings have weighed, keyed by storage
 *  backend, repository, and dataset object hash: an object's content fixes what
 *  its value weighs, so an entry never goes stale, and distinct backends or
 *  repositories never share entries. Least recently used entry goes first past
 *  {@link STORED_SIZES_KEPT}. */
const STORED_SIZES_KEPT = 4096;
const storedSizes = hashMemo<number>(STORED_SIZES_KEPT);

/**
 * What a dataset's value weighs in the store: for a collection, its segments
 * and its manifest, as {@link datasetGeometry} counts them; for any other
 * value, or a collection whose manifest cannot be read, its object's bytes.
 */
async function storedSize(
  storage: StorageBackend,
  repo: string,
  hash: string,
  datasetType: EastTypeValue | undefined
): Promise<number> {
  const collection = datasetType !== undefined && isCollectionRoot(datasetType);
  const key = collection ? storageMemoKey(storage, repo, hash) : '';
  const known = collection ? storedSizes.get(key) : undefined;
  if (known !== undefined) return known;
  const { size } = await storage.objects.stat(repo, hash);
  if (!collection) return size;
  const { storedBytes } = await datasetGeometry(storage, repo, hash, datasetType, size);
  if (storedBytes === null) return size;
  storedSizes.set(key, storedBytes);
  return storedBytes;
}

// =============================================================================
// Tree Traversal
// =============================================================================

/**
 * A tree branch node (contains children).
 */
export interface TreeBranchNode {
  /** Field name */
  name: string;
  /** Discriminator */
  kind: 'tree';
  /** Child nodes */
  children: TreeNode[];
}

/**
 * A dataset leaf node (contains a value).
 */
export interface TreeLeafNode {
  /** Field name */
  name: string;
  /** Discriminator */
  kind: 'dataset';
  /** East type value (only present if includeTypes option was true) */
  datasetType?: EastTypeValue;
  /** Object hash (only present if includeStatus option was true and ref is 'value') */
  hash?: string;
  /** Ref type: 'unassigned' | 'null' | 'value' (only present if includeStatus option was true) */
  refType?: string;
  /** Bytes the value weighs in the store, as {@link workspaceGetDatasetStatus}'s
   *  `storedBytes` counts them: for a collection, its segments and its
   *  manifest (only present if includeStatus option was true and ref is 'null'
   *  or 'value') */
  size?: number;
}

/**
 * A node in the tree structure for display purposes.
 */
export type TreeNode = TreeBranchNode | TreeLeafNode;

/**
 * Options for workspaceGetTree.
 */
export interface WorkspaceGetTreeOptions {
  /** Maximum depth to recurse (undefined = unlimited) */
  maxDepth?: number;
  /** Include East types for dataset nodes */
  includeTypes?: boolean;
  /** Include hash, refType, and size for dataset nodes */
  includeStatus?: boolean;
}

/**
 * Check if a structure represents a task: a task's subtree holds its output
 * dataset and nothing else.
 */
function isTaskStructure(structure: Structure): boolean {
  if (structure.type !== 'struct') return false;
  const fields = structure.value;
  return fields.size === 1 && fields.get('output')?.type === 'value';
}

/**
 * Get the output type from a task structure (from structure, not value).
 */
function getTaskOutputTypeFromStructure(structure: Structure): EastTypeValue | undefined {
  if (structure.type !== 'struct') return undefined;
  const outputStructure = structure.value.get('output');
  if (outputStructure?.type === 'value') {
    return outputStructure.value.type as EastTypeValue;
  }
  return undefined;
}

/**
 * Get the full tree structure at a path within a workspace.
 *
 * Recursively walks the structure and ref files to build a hierarchical
 * structure suitable for display. Tasks are shown as leaves with their output type.
 * With `includeStatus`, the refs of the leaves the listing reaches are read
 * in one call (`DatasetRefStore.readMany`), not one per leaf nor the whole
 * workspace's; each stored collection's size is read from its manifest, once
 * per object.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param treePath - Path to start from (empty for root)
 * @param options - Optional settings for depth limit and type inclusion
 * @returns Array of tree nodes at the path
 * @throws {InvalidNameError} If `ws` is no workspace's name, before any store
 *   is asked
 * @throws If workspace not deployed or path invalid
 */
export async function workspaceGetTree(
  storage: StorageBackend,
  repo: string,
  ws: string,
  treePath: TreePath,
  options: WorkspaceGetTreeOptions = {}
): Promise<TreeNode[]> {
  const { rootStructure } = await getWorkspaceStructure(storage, repo, ws);
  const { maxDepth, includeTypes, includeStatus } = options;

  // Navigate to the target structure
  const fullPath = treePath.map(s => s.value).join('.');
  let targetStructure = rootStructure;
  let pathPrefix = '';
  for (let i = 0; i < treePath.length; i++) {
    const segment = treePath[i]!;
    if (targetStructure.type !== 'struct') {
      const pathStr = treePath.slice(0, i).map(s => s.value).join('.');
      throw new DatasetPathError(ws, pathStr, `Path '${pathStr}' points to a dataset, not a tree`);
    }
    const child = targetStructure.value.get(segment.value);
    if (!child) throw new DatasetNotFoundError(ws, fullPath);
    pathPrefix = pathPrefix ? `${pathPrefix}/${segment.value}` : segment.value;
    targetStructure = child;
  }

  if (targetStructure.type !== 'struct') {
    throw new DatasetPathError(ws, fullPath, `Path '${fullPath}' points to a dataset, not a tree`);
  }

  // The refs of the leaves the listing reaches, in one call, when their
  // statuses are asked for: not the whole workspace's, which a listing of one
  // subtree would read for nothing
  let refs: ReadonlyMap<string, DatasetRef> | undefined;
  if (includeStatus) {
    const paths = leafRefPaths(targetStructure, pathPrefix, 0, maxDepth);
    refs = paths.length === 0 ? new Map() : await storage.datasets.readMany(repo, ws, paths);
  }
  return walkStructure(storage, repo, targetStructure, pathPrefix, 0, maxDepth, includeTypes, refs);
}

/**
 * The ref paths of the leaves a listing reaches, as {@link walkStructure}
 * reaches them: each dataset's, each task's output's, and those of each
 * subtree within `maxDepth`.
 */
function leafRefPaths(structure: Structure, pathPrefix: string, currentDepth: number, maxDepth: number | undefined): string[] {
  if (structure.type !== 'struct') return [];
  const paths: string[] = [];
  for (const [fieldName, childStructure] of structure.value) {
    const childPath = pathPrefix ? `${pathPrefix}/${fieldName}` : fieldName;
    if (childStructure.type === 'value') paths.push(childPath);
    else if (isTaskStructure(childStructure)) paths.push(`${childPath}/output`);
    else if (maxDepth === undefined || currentDepth < maxDepth) paths.push(...leafRefPaths(childStructure, childPath, currentDepth + 1, maxDepth));
  }
  return paths;
}

/**
 * Recursively walk structure and build TreeNode array, each leaf's status
 * from the refs read, when they were.
 */
async function walkStructure(
  storage: StorageBackend,
  repo: string,
  structure: Structure,
  pathPrefix: string,
  currentDepth: number,
  maxDepth: number | undefined,
  includeTypes: boolean | undefined,
  refs: ReadonlyMap<string, DatasetRef> | undefined
): Promise<TreeNode[]> {
  if (structure.type !== 'struct') {
    throw new Error('Expected struct structure for tree walk');
  }

  const entries = Array.from(structure.value.entries());

  const nodes = await Promise.all(entries.map(async ([fieldName, childStructure]): Promise<TreeNode> => {
    const childPath = pathPrefix ? `${pathPrefix}/${fieldName}` : fieldName;

    if (childStructure.type === 'value') {
      // Dataset (leaf node)
      const node: TreeLeafNode = {
        name: fieldName,
        kind: 'dataset',
        datasetType: includeTypes ? childStructure.value.type as EastTypeValue : undefined,
      };

      if (refs !== undefined) {
        const ref = refs.get(childPath);
        if (!ref || ref.type === 'unassigned') {
          node.refType = 'unassigned';
        } else if (ref.type === 'null') {
          node.refType = 'null';
          node.size = 0;
        } else {
          node.refType = 'value';
          node.hash = ref.value.hash;
          node.size = await storedSize(storage, repo, ref.value.hash, childStructure.value.type as EastTypeValue);
        }
      }

      return node;
    }

    // childStructure.type === 'struct'

    // Task subtree — show as leaf with output type
    if (isTaskStructure(childStructure)) {
      const node: TreeLeafNode = {
        name: fieldName,
        kind: 'dataset',
        datasetType: includeTypes ? getTaskOutputTypeFromStructure(childStructure) : undefined,
      };

      if (refs !== undefined) {
        // The task's output ref
        const outputRef = refs.get(`${childPath}/output`);
        if (!outputRef || outputRef.type === 'unassigned') {
          node.refType = 'unassigned';
        } else if (outputRef.type === 'null') {
          node.refType = 'null';
          node.size = 0;
        } else {
          node.refType = 'value';
          node.hash = outputRef.value.hash;
          node.size = await storedSize(storage, repo, outputRef.value.hash, getTaskOutputTypeFromStructure(childStructure));
        }
      }

      return node;
    }

    // Regular subtree
    let children: TreeNode[] = [];
    if (maxDepth === undefined || currentDepth < maxDepth) {
      children = await walkStructure(
        storage,
        repo,
        childStructure,
        childPath,
        currentDepth + 1,
        maxDepth,
        includeTypes,
        refs
      );
    }

    return { name: fieldName, kind: 'tree', children } as TreeBranchNode;
  }));

  // Sort alphabetically for consistent output
  nodes.sort((a, b) => a.name.localeCompare(b.name));

  return nodes;
}

// =============================================================================
// Package Operations (still use tree traversal for compatibility)
// =============================================================================

/**
 * List field names at a tree path within a package's data tree.
 *
 * Note: In the new format, packages store per-dataset refs in data/ dir
 * rather than tree objects. This function uses the structure directly.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Package name
 * @param version - Package version
 * @param path - Path to the tree node
 * @returns Array of field names at the path
 * @throws If package not found, path invalid, or path points to a dataset
 */
export async function packageListTree(
  storage: StorageBackend,
  repo: string,
  name: string,
  version: string,
  path: TreePath
): Promise<string[]> {
  const pkg = await packageRead(storage, repo, name, version);
  const rootStructure = pkg.data.structure;

  let currentStructure = rootStructure;
  for (let i = 0; i < path.length; i++) {
    const segment = path[i]!;
    if (currentStructure.type !== 'struct') throw new Error('Path points to a dataset, not a tree');
    const child = currentStructure.value.get(segment.value);
    if (!child) throw new Error(`Field '${segment.value}' not found`);
    currentStructure = child;
  }

  if (currentStructure.type !== 'struct') {
    throw new Error('Path points to a dataset, not a tree');
  }

  return Array.from(currentStructure.value.keys());
}
