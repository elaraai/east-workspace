/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Package operations for e3 repositories.
 *
 * Manages packages in the content-addressed object store: reading, listing,
 * resolving and removing them, walking the objects a package consists of, and
 * a package's zip, which every backend reads and writes here: its import from
 * a zip read by ranges, a view of one without importing it, and its export to
 * a stream. A zip given as a file on this machine, or written to a Node
 * stream, is the root entry's (`package-files.ts`).
 */

import { StringType, decodeBeast2For, encodeBeast2For, readBeast2Type } from '@elaraai/east';
import {
  COMPOSITE_RECORD_STATE_KIND,
  COMPOSITE_SOURCE_NAME,
  CompositeRecordStateType,
  E3_RELEASE,
  MAX_COMPOSITE_SOURCES,
  compareReleases,
  decodeEnvironmentSpec,
  environmentSpecObjectHashes,
  decodeFunctionObject,
  decodeMigrationObject,
  decodeMutationObject,
  decodePackageObject,
  decodeRecordIndexObject,
  decodeRecordObject,
  decodeTaskObject,
  isCompositeRecordStateType,
} from '@elaraai/e3-types';
import type { PackageObject } from '@elaraai/e3-types';
import { ExportStoppedError, PackageInvalidError, PackageNotFoundError } from './errors.js';
import { OBJECT_CONCURRENCY, TOUCH_BATCH, eachAtMost } from './concurrency.js';
import { readManifest, readRecordStateObject } from './dataset-open.js';
import { programObjects } from './execution/programs.js';
import { hashMemo, storageMemoKey } from './memo.js';
import { computeHash } from './objects.js';
import { withRunningWork } from './running-work.js';
import type { StorageBackend } from './storage/interfaces.js';
import type { PackageZipCheckpoint } from './transfer/types.js';
import { decodeExecutionStatusCarried } from './upgrades/execution-stop-reasons.js';
import {
  ZipSourceError, ZipWriter, openZip, zipSinkOf, zipSourceOf, type ZipEntry, type ZipReader, type ZipSource, type ZipWritten,
} from './zip.js';

/**
 * Result of importing a package
 */
export interface PackageImportResult {
  name: string;
  version: string;
  packageHash: string;
  objectCount: number;
}

/**
 * Options for package import
 */
export interface PackageImportOptions {
  /** Called after each object is written, or found in the store already. Can
   *  be used for progress reporting. */
  onProgress?: (progress: { objectsProcessed: number }) => Promise<void>;
  /**
   * Aborting it stops the import between entries, with an `AbortError`. What
   * it wrote stays, named by nothing until the package ref, which is written
   * last; an import of the zip again reads only the objects the store does not
   * hold. So compute with a time limit takes a large zip in over several
   * calls.
   */
  signal?: AbortSignal;
}

/**
 * The entry a package zip names the release of e3 that exported it in: a
 * String, first in the zip.
 */
export const ZIP_RELEASE_ENTRY = 'release.beast2';

/** The most bytes of objects an export reads ahead of the one it writes. */
const EXPORT_READ_AHEAD_BYTES = 64 * 1024 * 1024;

/** The largest object an import reads beside others; a larger one is read on
 *  its own, so an import holds at most {@link OBJECT_CONCURRENCY} of these. */
const IMPORT_BESIDE_BYTES = 8 * 1024 * 1024;

/** A run's logs, as an import files them. */
const LOG_TEXT = new TextDecoder();

/**
 * A package zip opened where it is: its package ref, and its objects, each
 * read from the zip when it is asked for.
 */
export interface PackageZip {
  /** The package's name, as the zip's package ref names it. */
  readonly name: string;
  /** The package's version, as the zip's package ref names it. */
  readonly version: string;
  /** The package object's hash, which the package ref holds. */
  readonly packageHash: string;
  /** How many objects the zip holds. */
  readonly objectCount: number;
  /**
   * A storage backend that reads as `storage` would once the package was
   * imported, and writes nothing.
   *
   * @remarks
   * The zip's package ref and objects are read from the zip, each object
   * checked against the hash that names it, and everything else from
   * `storage`. Every write is refused, and so is a garbage collection, so
   * whatever reads through it, such as a deploy's plan, leaves the repository
   * as it was. Its locks are `storage`'s own, so a plan through it takes the
   * workspace's lock as any plan does.
   *
   * @param storage - The repository's storage backend
   * @returns The backend to read through
   */
  view(storage: StorageBackend): StorageBackend;
  /** Closes the zip. Nothing reads from it, or through a view of it, after. */
  close(): void;
}

/**
 * Remove a package ref from the repository.
 *
 * Objects remain until gc is run.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Package name
 * @param version - Package version
 * @throws {PackageNotFoundError} If package doesn't exist
 */
export async function packageRemove(
  storage: StorageBackend,
  repo: string,
  name: string,
  version: string
): Promise<void> {
  // Check if package exists first (storage.refs.packageRemove is idempotent)
  const hash = await storage.refs.packageResolve(repo, name, version);
  if (hash === null) {
    throw new PackageNotFoundError(name, version);
  }

  await storage.refs.packageRemove(repo, name, version);
}

/**
 * List all installed packages.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @returns Array of (name, version) pairs
 */
export async function packageList(
  storage: StorageBackend,
  repo: string
): Promise<Array<{ name: string; version: string }>> {
  return storage.refs.packageList(repo);
}

/** Whether a version is a release, as `compareReleases` reads one. */
function isRelease(version: string): boolean {
  try {
    compareReleases(version, version);
    return true;
  } catch {
    return false;
  }
}

/**
 * Orders package versions: as releases, where both are
 * (`compareReleases`), so `1.10.0` sorts after `1.9.0` and a prerelease
 * before its release; a release after a version that is none — a workspace's
 * export names one `1.0.0-m2k9x`, which is a prerelease, and a package may
 * name any one path segment — and two that are none as strings.
 *
 * @param a - A version
 * @param b - Another
 * @returns Negative when `a` comes first, positive when `b` does, 0 when they
 *   are one version
 */
export function comparePackageVersions(a: string, b: string): number {
  const [aRelease, bRelease] = [isRelease(a), isRelease(b)];
  if (aRelease && bRelease) return compareReleases(a, b);
  if (aRelease !== bRelease) return aRelease ? 1 : -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Get the latest version of a package: the greatest of its versions
 * ({@link comparePackageVersions}), read from the package's versions alone
 * (`RefStore.packageVersions`), not from every version of every package.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Package name
 * @returns Latest version string, or undefined if package not found
 */
export async function packageGetLatestVersion(
  storage: StorageBackend,
  repo: string,
  name: string
): Promise<string | undefined> {
  const versions = await storage.refs.packageVersions(repo, name);
  let latest: string | undefined;
  for (const version of versions) {
    if (latest === undefined || comparePackageVersions(version, latest) > 0) latest = version;
  }
  return latest;
}

/** How many decoded package objects {@link packageObjectRead} keeps. */
const PACKAGE_OBJECTS_KEPT = 64;

/** What package objects decoded to, by repository and hash: a package
 *  deployed to a workspace is read on every list, status and task read of
 *  it. */
const packageObjects = hashMemo<PackageObject>(PACKAGE_OBJECTS_KEPT);

/**
 * Read and decode a package object by its hash, which a workspace's record
 * names: once per object of a repository, since its hash fixes what it
 * decodes to, and then from memory ({@link hashMemo}) however many
 * workspaces, lists, statuses and task reads name it.
 *
 * @remarks
 * What it answers is shared by every reader, which reads it and never
 * changes it. A repository's objects are kept apart from another's
 * ({@link storageMemoKey}), so an object one repository holds is read from the
 * store when another first names it, and refused there when that one does
 * not hold it.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The package object's hash
 * @returns The package object
 * @throws {ObjectNotFoundError} When the store does not hold the object, and
 *   nothing has read it from the repository before
 * @throws {Error} When the object does not decode as a package
 */
export async function packageObjectRead(storage: StorageBackend, repo: string, hash: string): Promise<PackageObject> {
  const key = storageMemoKey(storage, repo, hash);
  const known = packageObjects.get(key);
  if (known !== undefined) return known;
  const data = await storage.objects.read(repo, hash);
  let pkg: PackageObject;
  try {
    pkg = decodePackageObject(data);
  } catch (err) {
    throw new Error(`Failed to decode package object ${hash} (size: ${data.byteLength} bytes): ${err instanceof Error ? err.message : String(err)}`);
  }
  packageObjects.set(key, pkg);
  return pkg;
}

/**
 * Resolve a package to its PackageObject hash.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Package name
 * @param version - Package version
 * @returns PackageObject hash
 * @throws {PackageNotFoundError} If package doesn't exist
 */
export async function packageResolve(
  storage: StorageBackend,
  repo: string,
  name: string,
  version: string
): Promise<string> {
  const hash = await storage.refs.packageResolve(repo, name, version);
  if (hash === null) {
    throw new PackageNotFoundError(name, version);
  }
  return hash;
}

/**
 * Read and parse a PackageObject.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Package name
 * @param version - Package version
 * @returns Parsed PackageObject
 * @throws {PackageNotFoundError} If package doesn't exist
 * @throws {Error} When the package's object does not decode
 */
export async function packageRead(
  storage: StorageBackend,
  repo: string,
  name: string,
  version: string
): Promise<PackageObject> {
  const hash = await packageResolve(storage, repo, name, version);
  return packageObjectRead(storage, repo, hash);
}

// =============================================================================
// Import
// =============================================================================

/**
 * Import a package from a zip read by ranges where it lies.
 *
 * Writes the zip's objects to the store and its package ref,
 * `packages/<name>/<version>.beast2`, to the repository, with the executions a
 * workspace's export carries, so the cache serves the outputs they made. A
 * run's record in the zip is not filed: it belongs to the repository the run
 * ran in.
 *
 * @remarks
 * The zip's directory is read before anything is written, so a zip a newer
 * release of e3 exported is refused with nothing of it imported. A zip an
 * older release exported is read as it is, object by object, whether its
 * entries are stored or deflated, as the SDK's `e3.export` writes them; each
 * entry's bytes are checked against the CRC-32 the zip names them by.
 *
 * The zip is read where it lies, through its source — an upload staged in an
 * object store, say; a zip that is a file on this machine is imported by the
 * root entry's `packageImport`. Its objects go first. Those the store holds
 * already — ones another package shares, or ones an import of this zip stopped
 * part way wrote — are not read but re-referenced (`ObjectStore.touch`), as a
 * write of each would be, a batch at a time; the rest are read and written
 * {@link OBJECT_CONCURRENCY} at a time, each object larger than 8 MiB on its
 * own, and the name the store's write gives each is checked against the hash
 * its entry names it by, so an object is hashed once, by its store. The
 * executions come next: each one's logs written whole and flushed
 * (`LogStore.flush`) before its status, so a reader that finds the status
 * reads the whole log, and an import stopped between the two writes the logs
 * again whole. A status an earlier release exported is carried into the
 * current form, as a repository's upgrades carry a stored one
 * ({@link decodeExecutionStatusCarried}). The package ref is written last,
 * once all it names is in.
 *
 * Nothing names what an import writes, or finds, until its package ref does,
 * so it holds the repository's running work ({@link withRunningWork}): gc
 * holding the repository still never sweeps them meanwhile, and an upgrade
 * waits for it. gc beside running work leaves them for its window. An import
 * stopped part way re-references every object again when it runs again,
 * since a gc between the two may have swept what the first wrote.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param zip - The zip's source
 * @param options - Progress, and a signal that stops the import between
 *   entries
 * @returns Import result with package name, version, and stats
 * @throws {PackageInvalidError} When the zip does not read — it is cut short,
 *   its directory does not read or names bytes past its end, an entry's bytes
 *   are not those its CRC-32 names — or holds no package ref, an object that
 *   is not the bytes its entry names, or an older e3 exported it in a form no
 *   longer read, or a newer release exported it
 * @throws {TypeError} When the zip is a path, which the root entry imports.
 * @throws {Error} An `AbortError`, when `options.signal` stopped the import; a
 *   read of the zip's source that failed, as the source raised it; and when a
 *   garbage collection or an upgrade holds the repository.
 */
export async function packageImport(
  storage: StorageBackend,
  repo: string,
  zip: ZipSource,
  options?: PackageImportOptions,
): Promise<PackageImportResult> {
  const source = zipSourceOf(zip, 'import');
  return packageImportFrom(storage, repo, () => openZip(source), options);
}

/**
 * Import a package from the zip `open` opens, as {@link packageImport} does:
 * what the root entry imports a zip on this machine through.
 *
 * @param open - Opens the zip, once the import holds the repository's running
 *   work
 * @internal
 */
export async function packageImportFrom(
  storage: StorageBackend,
  repo: string,
  open: () => Promise<ZipReader>,
  options?: PackageImportOptions,
): Promise<PackageImportResult> {
  return withRunningWork(storage, repo, () => importZip(storage, repo, open, options));
}

/** The import of {@link packageImportFrom}, holding the repository's running
 *  work. */
async function importZip(
  storage: StorageBackend,
  repo: string,
  open: () => Promise<ZipReader>,
  options: PackageImportOptions | undefined,
): Promise<PackageImportResult> {
  const zipfile = await readingZip(open);

  let ref: { name: string; version: string; hash: string } | undefined;
  let objectCount = 0;

  // The execution being assembled, written once the entries move on to another
  let currentExecDir: string | null = null;
  let currentExecFiles = new Map<string, Uint8Array>();

  const writeExecution = async () => {
    if (currentExecDir === null) return;
    const [taskHash, inputsHash, executionId] = currentExecDir.split('/') as [string, string, string];
    const files = currentExecFiles;
    currentExecDir = null;
    currentExecFiles = new Map();

    // An execution the repository records already is left as it is
    if (await storage.refs.executionGet(repo, taskHash, inputsHash, executionId) !== null) return;

    // Its status, in the current form whichever form it was exported in, is
    // written last, once its logs are written whole and flushed: a reader that
    // finds the status reads the whole log. An import stopped between the two
    // left logs and no status, and the logs are written again whole.
    const statusData = files.get('status.beast2');
    const status = statusData === undefined ? null : decodeExecutionStatusCarried(statusData);
    await storage.logs.remove(repo, taskHash, inputsHash, executionId);
    for (const stream of ['stdout', 'stderr'] as const) {
      const logData = files.get(`${stream}.txt`);
      if (logData !== undefined && logData.length > 0) {
        await storage.logs.append(repo, taskHash, inputsHash, executionId, stream, LOG_TEXT.decode(logData));
      }
    }
    await storage.logs.flush(repo, taskHash, inputsHash, executionId);
    if (status !== null) await storage.refs.executionWrite(repo, taskHash, inputsHash, executionId, status);
  };

  try {
    const entries = await zipEntries(zipfile);
    await checkZipRelease(entries.find(({ fileName }) => fileName === ZIP_RELEASE_ENTRY));

    // The objects, objects/<ab>/<cdef...>.beast2, first. Those the store holds
    // are not read again, but re-referenced a batch at a time, as a write of
    // each would be; the rest are read and written side by side.
    const objects = entries.filter(({ fileName }) => fileName.startsWith('objects/') && !fileName.endsWith('/'));
    const named = objects.flatMap(({ fileName }) => {
      const hash = objectHashOf(fileName);
      return hash === null ? [] : [hash];
    });
    const held = new Set<string>();
    for (let from = 0; from < named.length; from += TOUCH_BATCH) {
      if (options?.signal?.aborted) throw importStopped();
      const batch = named.slice(from, from + TOUCH_BATCH);
      const found = await storage.objects.touch(repo, batch);
      batch.forEach((hash, i) => {
        if (found[i] === true) held.add(hash);
      });
      objectCount += found.filter((isHeld) => isHeld).length;
      if (options?.onProgress) await options.onProgress({ objectsProcessed: objectCount });
    }
    const objectsByHash = new Map<string, ZipEntry>();
    for (const entry of objects) {
      const hash = objectHashOf(entry.fileName);
      if (hash !== null) objectsByHash.set(hash, entry);
    }
    const metaBytes = new Map<string, Uint8Array>();
    const captureMeta = (hash: string | null, data: Uint8Array): void => {
      if (hash === null || data.byteLength > MAX_IMPORT_META_BYTES) return;
      try {
        const type = readBeast2Type(data, { maxTypeSectionBytes: 4096 });
        if (type.type !== 'Struct') return;
        const fields = type.value;
        // Retain only PackageObject, RecordObject (with sources), and $composite_record
        // bytes already read from the zip so validation needs zero storage read-backs.
        const isPkg = fields.some((f) => f.name === 'records') && fields.some((f) => f.name === 'data');
        const isRecWithSources = fields.some((f) => f.name === 'sources') && fields.some((f) => f.name === 'mutations');
        if (isPkg || isRecWithSources || isCompositeRecordStateType(type)) {
          metaBytes.set(hash, data);
        }
      } catch {
        // Non-BEAST2 or large-type-section objects are never package/record metadata.
      }
    };
    const importObject = async ({ fileName, getData }: ZipEntry): Promise<void> => {
      if (options?.signal?.aborted) throw importStopped();
      const hash = objectHashOf(fileName);
      // The store's write names the object by its hash, the one time it is
      // hashed, and that name is checked against its entry's.
      const data = await getData();
      const written = await storage.objects.write(repo, data);
      if (hash !== null && written !== hash) throw new PackageInvalidError(`its object ${hash} holds the bytes of another`);
      captureMeta(written, data);
      objectCount++;
      if (options?.onProgress) {
        await options.onProgress({ objectsProcessed: objectCount });
      }
    };
    const unheld = objects.filter(({ fileName }) => {
      const hash = objectHashOf(fileName);
      return hash === null || !held.has(hash);
    });
    await eachAtMost(unheld.filter(({ size }) => size <= IMPORT_BESIDE_BYTES), OBJECT_CONCURRENCY, importObject);
    for (const entry of unheld.filter(({ size }) => size > IMPORT_BESIDE_BYTES)) await importObject(entry);

    for (const { fileName, getData } of entries) {
      if (options?.signal?.aborted) throw importStopped();

      // Skip directory entries, and the objects, which are in
      if (fileName.endsWith('/') || fileName.startsWith('objects/')) {
        continue;
      }

      // The package ref, packages/<name>/<version>.beast2, as a repository
      // keeps one: written once everything else is in.
      if (fileName.startsWith('packages/')) {
        const named = packageRefOf(fileName);
        if (named !== null) ref = { ...named, hash: decodeBeast2For(StringType)(await getData()) };
        continue;
      }

      // A run's record, dataflows/<workspace>/<runId>.beast2, which an export
      // no longer writes. It names a workspace of the repository the run ran
      // in: filed here under that name, it joined the history of a workspace
      // that is another, or of none, which gc never prunes.
      if (fileName.startsWith('dataflows/')) {
        continue;
      }

      // Handle executions: executions/<taskHash>/<inputsHash>/<executionId>/<file>
      if (fileName.startsWith('executions/')) {
        const parts = fileName.split('/');
        if (parts.length >= 5) {
          const taskHash = parts[1]!;
          const inputsHash = parts[2]!;
          const executionId = parts[3]!;
          const file = parts.slice(4).join('/');

          const execDir = `${taskHash}/${inputsHash}/${executionId}`;

          // The previous execution is whole once the entries move on
          if (currentExecDir !== null && currentExecDir !== execDir) {
            await writeExecution();
          }
          currentExecDir = execDir;
          currentExecFiles.set(file, await getData());
        }
        continue;
      }

      // Unknown entry type - ignore for forward compatibility
    }

    if (ref !== undefined) {
      await validateImportedPackageCompositeRecords(ref.hash, metaBytes, objectsByHash);
    }
  } finally {
    // Close the zip file
    zipfile.close();
  }

  // The last execution
  await writeExecution();

  if (ref === undefined) {
    throw new PackageInvalidError('missing package ref');
  }
  await storage.refs.packageWrite(repo, ref.name, ref.version, ref.hash);

  return {
    name: ref.name,
    version: ref.version,
    packageHash: ref.hash,
    objectCount,
  };
}

const MAX_IMPORT_META_BYTES = 1_048_576;
const decodeImportedCompositeState = decodeBeast2For(CompositeRecordStateType, {
  limits: { maxTypeSectionBytes: 4096, maxEntries: 256, maxTotalEntries: 4096, backReferences: true },
});

/**
 * Enforces composite record structural limits (`MAX_COMPOSITE_SOURCES`,
 * `COMPOSITE_SOURCE_NAME`, and `$composite_record` initial-state alignment)
 * strictly from bytes carried in the zip (zero `storage.objects.read` calls)
 * before registering an imported package ref.
 */
async function validateImportedPackageCompositeRecords(
  packageHash: string,
  metaBytes: ReadonlyMap<string, Uint8Array>,
  objectsByHash: ReadonlyMap<string, ZipEntry>,
): Promise<void> {
  const readFromZip = async (hash: string): Promise<Uint8Array | null> => {
    const cached = metaBytes.get(hash);
    if (cached !== undefined) return cached;
    const entry = objectsByHash.get(hash);
    if (entry === undefined) return null;
    return entry.getData();
  };
  const pkgBytes = await readFromZip(packageHash);
  if (pkgBytes === null) return;
  let pkg: PackageObject;
  try {
    pkg = decodePackageObject(pkgBytes);
  } catch (err) {
    throw new PackageInvalidError(`cannot decode imported package object ${packageHash}: ${err instanceof Error ? err.message : String(err)}`);
  }
  for (const [recName, recHash] of pkg.records) {
    const recBytes = await readFromZip(recHash);
    if (recBytes === null) continue;
    // Older-SDK packages exported before composite records lack the `sources` field;
    // leave them for deploy to refuse with its standard older-SDK diagnostic so
    // legacy zip import tests remain compatible.
    let recType;
    try {
      recType = readBeast2Type(recBytes);
    } catch (err) {
      throw new PackageInvalidError(`cannot decode record '${recName}' (${recHash}): ${err instanceof Error ? err.message : String(err)}`);
    }
    if (recType.type === 'Struct' && !recType.value.some((f) => f.name === 'sources')) continue;
    let recObj;
    try {
      recObj = decodeRecordObject(recBytes);
    } catch (err) {
      throw new PackageInvalidError(`cannot decode record '${recName}' (${recHash}): ${err instanceof Error ? err.message : String(err)}`);
    }
    if (recObj.sources.size === 0) continue;
    if (recObj.sources.size > MAX_COMPOSITE_SOURCES) {
      throw new PackageInvalidError(
        `composite record '${recName}' declares ${recObj.sources.size} sources (maximum ${MAX_COMPOSITE_SOURCES})`,
      );
    }
    for (const srcName of recObj.sources.keys()) {
      if (!COMPOSITE_SOURCE_NAME.test(srcName)) {
        throw new PackageInvalidError(`composite record '${recName}' declares invalid source name '${srcName}'`);
      }
    }
    const initRef = pkg.data.refs.get(recObj.path);
    if (initRef?.type === 'value') {
      const stateBytes = await readFromZip(initRef.value.hash);
      if (stateBytes !== null && stateBytes.byteLength <= MAX_IMPORT_META_BYTES) {
        let stateType;
        try {
          stateType = readBeast2Type(stateBytes, { maxTypeSectionBytes: 4096 });
        } catch {
          stateType = null;
        }
        if (stateType !== null && isCompositeRecordStateType(stateType)) {
          let state;
          try {
            state = decodeImportedCompositeState(stateBytes);
          } catch (err) {
            throw new PackageInvalidError(
              `composite record '${recName}' initial $composite_record state failed to decode: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
          if (state.kind === COMPOSITE_RECORD_STATE_KIND) {
            if (state.sources.size !== recObj.sources.size || [...recObj.sources.keys()].some((s) => !state.sources.has(s))) {
              throw new PackageInvalidError(
                `composite record '${recName}' initial $composite_record sources do not match declared sources`,
              );
            }
          }
        }
      }
    }
  }
}

/** The error an import stopped at its signal throws. */
function importStopped(): Error {
  const error = new Error('the import stopped at its signal: import the zip again to take in the rest');
  error.name = 'AbortError';
  return error;
}

/**
 * Runs a read of a package zip, telling the zip's faults from its source's.
 *
 * @remarks
 * A read of the zip's source that failed — a store's throttle, say, read by
 * ranges ({@link ZipSourceError}) — or the opening of a file on this machine
 * is raised as the failure it is, so a caller that runs an import in rounds
 * retries it. Any other failure to read the zip is the zip's own — it is cut
 * short, its directory names bytes past its end, an entry's bytes are damaged
 * — and no retry mends it: a {@link PackageInvalidError}.
 *
 * @throws {PackageInvalidError} When the zip does not read.
 */
async function readingZip<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof ZipSourceError) throw err.cause;
    if (err instanceof PackageInvalidError || (err instanceof Error && typeof (err as { code?: unknown }).code === 'string')) throw err;
    throw new PackageInvalidError(`the zip does not read: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** An open zip's entries, in its directory's order, each read as
 *  {@link readingZip} reads. */
async function zipEntries(zipfile: ZipReader): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  await readingZip(async () => {
    for await (const entry of zipfile.entries()) {
      entries.push({ fileName: entry.fileName, size: entry.size, getData: () => readingZip(entry.getData) });
    }
  });
  return entries;
}

// =============================================================================
// A zip's view
// =============================================================================

/**
 * Open a package zip read by ranges where it is, to read the package without
 * importing it.
 *
 * @remarks
 * Reads the zip's directory and its package ref, and no object: a view reads
 * an object when it is asked for one, so a caller holds no more of the zip
 * than it reads. A deploy's plan reads the package object, its record,
 * migration and index objects, and its initial values. A view places none of
 * the zip's objects in a file (`materialize`): the root entry's
 * `packageZipOpen`, which opens a zip on this machine too, does. Each object a
 * view reads is checked against the hash its entry names it by: East's
 * SHA-256 here, and Node's own, the same digest, through the root entry.
 *
 * @param zip - The zip's source
 * @returns The zip, open; the caller closes it
 * @throws {PackageInvalidError} When the zip does not read, holds no package
 *   ref, or an older e3 exported it in a form no longer read, or a newer
 *   release exported it, as {@link packageImport} refuses it
 * @throws {TypeError} When the zip is a path, which the root entry opens.
 * @throws {Error} A read of the zip's source that failed, as the source
 *   raised it.
 */
export async function packageZipOpen(zip: ZipSource): Promise<PackageZip> {
  const source = zipSourceOf(zip, 'open');
  return packageZipOpenFrom(() => openZip(source));
}

/**
 * Open the package zip `open` opens, as {@link packageZipOpen} does: what the
 * root entry opens a zip on this machine through.
 *
 * @param open - Opens the zip
 * @param place - Writes an object of the zip to a file on this machine, which
 *   a view's `materialize` asks for; without it, a view places none
 * @param hashOf - The hash a view checks each object it reads by: the portable
 *   {@link computeHash} unless given — the root entry gives Node's own, the
 *   same digest natively
 * @internal
 */
export async function packageZipOpenFrom(
  open: () => Promise<ZipReader>,
  place?: (destPath: string, data: Uint8Array) => Promise<void>,
  hashOf: (data: Uint8Array) => string = computeHash,
): Promise<PackageZip> {
  const zipfile = await readingZip(open);
  const entries = new Map<string, ZipEntry>();
  let ref: { name: string; version: string; hash: string } | undefined;
  try {
    for (const entry of await zipEntries(zipfile)) {
      if (entry.fileName === ZIP_RELEASE_ENTRY) {
        await checkZipRelease(entry);
        continue;
      }
      const named = packageRefOf(entry.fileName);
      if (named !== null) {
        ref = { ...named, hash: decodeBeast2For(StringType)(await entry.getData()) };
        continue;
      }
      const object = objectHashOf(entry.fileName);
      if (object !== null) entries.set(object, entry);
    }
    if (ref === undefined) throw new PackageInvalidError('missing package ref');
  } catch (err) {
    zipfile.close();
    throw err;
  }
  const { name, version, hash: packageHash } = ref;

  // An object the zip holds, checked against the hash that names it; null for
  // one it does not.
  const readObject = async (hash: string): Promise<Uint8Array | null> => {
    const entry = entries.get(hash);
    if (entry === undefined) return null;
    const data = await entry.getData();
    if (hashOf(data) !== hash) throw new PackageInvalidError(`its object ${hash} holds the bytes of another`);
    return data;
  };

  const view = (storage: StorageBackend): StorageBackend => {
    const refuse = (what: string) => (): Promise<never> =>
      Promise.reject(new Error(`a view of a package zip writes nothing, and was asked to ${what}`));
    const { objects, refs, logs, repos, datasets, calls } = storage;
    return {
      upgrades: storage.upgrades,
      objects: {
        write: refuse('write an object'),
        writeMany: refuse('write objects'),
        writeStream: refuse('write an object'),
        touch: refuse('re-reference an object'),
        adoptFile: refuse('adopt a file'),
        read: async (repo, hash) => (await readObject(hash)) ?? objects.read(repo, hash),
        readRange: async (repo, hash, offset, length) => {
          const data = await readObject(hash);
          return data === null ? objects.readRange(repo, hash, offset, length) : data.subarray(offset, offset + length);
        },
        materialize: async (repo, hash, destPath, options) => {
          const data = await readObject(hash);
          if (data === null) return objects.materialize(repo, hash, destPath, options);
          if (place === undefined) {
            throw new Error(`a view of a package zip places its object ${hash} in a file only as the root entry of @elaraai/e3-core opens the zip`);
          }
          await place(destPath, data);
        },
        placement: objects.placement,
        exists: async (repo, hash) => entries.has(hash) || objects.exists(repo, hash),
        stat: async (repo, hash) => {
          const entry = entries.get(hash);
          return entry === undefined ? objects.stat(repo, hash) : { size: entry.size };
        },
        list: async (repo) => [...new Set([...await objects.list(repo), ...entries.keys()])],
        count: async (repo) => new Set([...await objects.list(repo), ...entries.keys()]).size,
      },
      refs: {
        repositoryRead: refs.repositoryRead.bind(refs),
        repositoryWrite: refuse('write the repository record'),
        repositoryUpgradeRead: refs.repositoryUpgradeRead.bind(refs),
        repositoryUpgradeWrite: refuse('record an upgrade\'s progress'),
        packageList: async (repo) => [
          ...(await refs.packageList(repo)).filter((p) => p.name !== name || p.version !== version),
          { name, version },
        ],
        packageVersions: async (repo, pkgName) => {
          const held = await refs.packageVersions(repo, pkgName);
          return pkgName === name && !held.includes(version) ? [...held, version] : held;
        },
        packageResolve: async (repo, pkgName, pkgVersion) =>
          pkgName === name && pkgVersion === version ? packageHash : refs.packageResolve(repo, pkgName, pkgVersion),
        packageWrite: refuse('write a package ref'),
        packageRemove: refuse('remove a package ref'),
        workspaceList: refs.workspaceList.bind(refs),
        workspaceReadAll: refs.workspaceReadAll.bind(refs),
        workspaceRead: refs.workspaceRead.bind(refs),
        workspaceWrite: refuse('write a workspace'),
        workspaceRemove: refuse('remove a workspace'),
        workspaceSweep: refuse('sweep a removed workspace'),
        workspaceRevision: refs.workspaceRevision.bind(refs),
        executionGet: refs.executionGet.bind(refs),
        executionReadBytes: refs.executionReadBytes.bind(refs),
        executionWrite: refuse('write an execution'),
        executionDelete: refuse('delete an execution'),
        executionListIds: refs.executionListIds.bind(refs),
        executionListAttempts: refs.executionListAttempts.bind(refs),
        executionGetLatest: refs.executionGetLatest.bind(refs),
        executionGetLatestMany: refs.executionGetLatestMany.bind(refs),
        executionList: refs.executionList.bind(refs),
        executionListForTask: refs.executionListForTask.bind(refs),
        executionListLatest: refs.executionListLatest.bind(refs),
        executionListRunning: refs.executionListRunning.bind(refs),
        executionListRunningMany: refs.executionListRunningMany.bind(refs),
        executionListRuns: refs.executionListRuns.bind(refs),
        executionOwnerWrite: refuse('write an execution\'s owner'),
        executionOwnerRead: refs.executionOwnerRead.bind(refs),
        executionPlanWrite: refuse('write an execution\'s plan'),
        executionPlanRead: refs.executionPlanRead.bind(refs),
        adoptionWrite: refuse('write an adoption'),
        adoptionRead: refs.adoptionRead.bind(refs),
        adoptionList: refs.adoptionList.bind(refs),
        adoptionDelete: refuse('forget an adoption'),
        dataflowRunGet: refs.dataflowRunGet.bind(refs),
        dataflowRunWrite: refuse('write a run'),
        dataflowRunList: refs.dataflowRunList.bind(refs),
        dataflowRunGetLatest: refs.dataflowRunGetLatest.bind(refs),
        dataflowRunDelete: refuse('delete a run'),
      },
      locks: storage.locks,
      logs: {
        append: refuse('append to a log'),
        read: logs.read.bind(logs),
        flush: refuse('flush a log'),
        remove: refuse('remove a log'),
      },
      repos: {
        list: repos.list.bind(repos),
        exists: repos.exists.bind(repos),
        getMetadata: repos.getMetadata.bind(repos),
        create: refuse('create a repository'),
        setStatus: refuse('set a repository\'s status'),
        remove: refuse('remove a repository'),
        deleteRefsBatch: refuse('delete refs'),
        deleteObjectsBatch: refuse('delete objects'),
        gcScanPackageRoots: refuse('collect garbage'),
        gcScanWorkspaceRoots: refuse('collect garbage'),
        gcScanExecutionRoots: refuse('collect garbage'),
        gcScanCallRoots: refuse('collect garbage'),
        gcScanRunStateRoots: refuse('collect garbage'),
        gcScanLoadRoots: refuse('collect garbage'),
        gcScanObjects: refuse('collect garbage'),
        gcDeleteObjects: refuse('collect garbage'),
        gcNoteUnreachable: refuse('collect garbage'),
        gcClearUnreachable: refuse('collect garbage'),
        gcDeleteUnreachable: refuse('collect garbage'),
        gcRunWrite: refuse('collect garbage'),
        gcRunRead: refuse('collect garbage'),
        gcRunDelete: refuse('collect garbage'),
        gcSweepBackend: refuse('collect garbage'),
      },
      datasets: {
        read: datasets.read.bind(datasets),
        write: refuse('write a dataset ref'),
        readVersioned: datasets.readVersioned.bind(datasets),
        writeIf: refuse('write a dataset ref'),
        list: datasets.list.bind(datasets),
        readAll: datasets.readAll.bind(datasets),
        readMany: datasets.readMany.bind(datasets),
        remove: refuse('remove a dataset ref'),
        removeAll: refuse('remove a workspace\'s dataset refs'),
      },
      calls: {
        create: refuse('file a call'),
        get: calls.get.bind(calls),
        end: refuse('record a call\'s end'),
        requestCancel: refuse('cancel a call'),
        pinInputs: refuse('pin a call\'s inputs'),
        list: calls.list.bind(calls),
        readStored: async (of) => (await calls.readStored(of))
          .map(({ workspace, id, read }) => ({ workspace, id, read, replace: refuse('replace a call') })),
      },
      loads: {
        enqueue: refuse('enqueue a record load'),
        get: storage.loads.get.bind(storage.loads),
        claimNext: refuse('claim a record load'),
        heartbeat: refuse('heartbeat a record load'),
        recordExecution: refuse('record a load execution'),
        finish: refuse('finish a record load'),
        requestCancel: refuse('cancel a record load'),
        list: storage.loads.list.bind(storage.loads),
        readStored: async (of) => (await storage.loads.readStored(of))
          .map(({ workspace, id, read }) => ({ workspace, id, read, replace: refuse('replace a record load') })),
      },
      runStates: (repo) => {
        const states = storage.runStates(repo);
        return {
          create: refuse('start a run'),
          read: states.read.bind(states),
          readLatest: states.readLatest.bind(states),
          readLatestSummary: states.readLatestSummary.bind(states),
          update: refuse('write a run\'s state'),
          wake: refuse('wake a workspace'),
          readWake: states.readWake.bind(states),
          updateTaskStatus: refuse('write a run\'s state'),
          updateStatus: refuse('write a run\'s state'),
          recordEvent: refuse('write a run\'s state'),
          getEventsSince: states.getEventsSince.bind(states),
          delete: refuse('delete a run\'s state'),
          readStored: async (of) => (await states.readStored(of))
            .map(({ workspace, bytes }) => ({
              workspace, bytes, replace: refuse('replace a run\'s state'), writeEvents: refuse('write a run\'s events'),
            })),
        };
      },
      validateRepository: storage.validateRepository.bind(storage),
    };
  };

  return { name, version, packageHash, objectCount: entries.size, view, close: () => zipfile.close() };
}

// =============================================================================
// Export
// =============================================================================

/**
 * Result of exporting a package
 */
export interface PackageExportResult {
  packageHash: string;
  objectCount: number;
  /** The zip's size in bytes. */
  bytes: number;
}

/**
 * Options for package export
 */
export interface PackageExportOptions {
  /** Called after each object is added, or found in the zip already. Can be
   *  used for progress reporting. */
  onProgress?: (progress: { objectsProcessed: number }) => Promise<void>;
  /**
   * Aborting it stops the export once the entry it is writing is written: it
   * throws an `ExportStoppedError` holding the checkpoint it resumes from. A
   * stream is left open, holding the zip so far; a file destination of the
   * root entry's keeps it at `<path>.partial`.
   */
  signal?: AbortSignal;
  /**
   * The checkpoint a stopped export handed over: the export writes the
   * entries after it, to a destination that holds the zip's bytes up to it — a
   * file's `<path>.partial`, cut back to them — and the zip is the one an
   * export never stopped writes.
   */
  resume?: PackageZipCheckpoint;
}

/** The most bytes of an object {@link latin1Text} turns into characters at a
 *  time: under what one call's arguments hold. */
const LATIN1_CHUNK_BYTES = 8192;

/** An object's bytes as Latin-1 text: a character per byte, the character's
 *  code the byte's value. */
function latin1Text(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += LATIN1_CHUNK_BYTES) {
    text += String.fromCharCode(...bytes.subarray(at, at + LATIN1_CHUNK_BYTES));
  }
  return text;
}

/**
 * Visits every object a package consists of, each once.
 *
 * @remarks
 * The package object, then what it names: each task with its program — of a
 * two-pass one, its functions too — or command, the functions and value its
 * output folds with, and its
 * environment — a loop's with each task of its step, as a task of its own;
 * each function with its IR and environment; each record with its
 * mutations, index declarations and migrations; and the stored value of each
 * dataset ref.
 * A value is more than the object its ref names. A collection held as a
 * segment manifest is the manifest, its
 * header and every segment, and an indexed record's ref names a `$record`
 * state over the primary's manifest and one per index, each index built under
 * a declaration of its own. An export that stopped at the named object would
 * import a dataset whose segments are absent, or a record that cannot be
 * read, mutated or redeployed, so a package export and a workspace export
 * both walk this.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param packageHash - the package object's hash
 * @param pkg - the package object
 * @param visit - called once per object, in walk order, with its size in bytes
 *   when the walk knows it: a segment's, which its manifest records
 */
export async function walkPackageObjects(
  storage: StorageBackend,
  repo: string,
  packageHash: string,
  pkg: PackageObject,
  visit: (hash: string, bytes?: number) => Promise<void>,
): Promise<void> {
  const seen = new Set<string>();
  const add = async (hash: string, bytes?: number): Promise<void> => {
    if (seen.has(hash)) return;
    seen.add(hash);
    await visit(hash, bytes);
  };

  // An IR may name objects by hash: any 64-hex run in it that the store
  // holds is taken to be one, and walked in turn.
  const addNamedIn = async (hash: string): Promise<void> => {
    const text = latin1Text(await storage.objects.read(repo, hash));
    for (const [candidate] of text.matchAll(/[a-f0-9]{64}/g)) {
      if (seen.has(candidate) || !(await storage.objects.exists(repo, candidate))) continue;
      await add(candidate);
      await addNamedIn(candidate);
    }
  };

  // A task's program, a mutation's or a load's: the one object it is, or, of a
  // two-pass program, its functions and the first's merge with it.
  const addProgram = async (programHash: string): Promise<string[]> => {
    const objects = await programObjects(storage, repo, programHash);
    for (const hash of objects) await add(hash);
    return objects;
  };

  // An environment spec, and every blob it names: manifest, lockfile, sdists.
  // One an older SDK exported is refused, and its package exported again.
  const addEnvironment = async (envHash: string): Promise<void> => {
    await add(envHash);
    const spec = decodeEnvironmentSpec(await storage.objects.read(repo, envHash), envHash);
    for (const blobHash of environmentSpecObjectHashes(spec)) await add(blobHash);
  };

  // An index declaration, and every IR bundle it names: the key function, the
  // covering projection and the build program. A record object names one per
  // declared index and a record STATE names the one each index was actually
  // built under — the same object only until a declaration changes, and both
  // have to travel.
  const addRecordIndex = async (indexHash: string): Promise<void> => {
    await add(indexHash);
    const index = decodeRecordIndexObject(await storage.objects.read(repo, indexHash));
    await add(index.keyIr);
    await add(index.buildIr);
    if (index.valueIr.type === 'some') await add(index.valueIr.value);
    if (index.form.type === 'summary') await add(index.form.value.mergeIr);
  };

  // A task object, and what it names: its program or its command, the
  // functions and value its output folds with, and its environment. A loop
  // names its step's tasks, and its condition's, each a task object of its
  // own that travels as any task does; what collects a loop's steps names the
  // loop's.
  const addTask = async (taskHash: string): Promise<void> => {
    if (seen.has(taskHash)) return;
    await add(taskHash);
    const task = decodeTaskObject(await storage.objects.read(repo, taskHash));
    const body = task.body;
    switch (body.type) {
      case 'east':
        for (const hash of await addProgram(body.value.program)) await addNamedIn(hash);
        break;
      case 'command':
        await add(body.value.commandIr);
        await addNamedIn(body.value.commandIr);
        break;
      case 'loop':
        for (const step of body.value.tasks) await addTask(step.task);
        if (body.value.condition.type === 'some') await addTask(body.value.condition.value.task);
        break;
      case 'collect':
        await addTask(body.value.loop);
        break;
    }
    const kind = task.output.kind;
    if (kind.type === 'dict' && kind.value.merge.type === 'some') await add(kind.value.merge.value);
    if (kind.type === 'fold') {
      await add(kind.value.zero);
      await add(kind.value.combine);
    }
    if (task.environment.type === 'some') await addEnvironment(task.environment.value);
  };

  await add(packageHash);

  for (const taskHash of pkg.tasks.values()) await addTask(taskHash);

  for (const fnHash of pkg.functions.values()) {
    await add(fnHash);
    const fn = decodeFunctionObject(await storage.objects.read(repo, fnHash));
    await add(fn.bodyIr);
    await addNamedIn(fn.bodyIr);
    if (fn.environment.type === 'some') await addEnvironment(fn.environment.value);
  }

  // A record travels as its state — a ref below — plus the programs that
  // write and rebuild it.
  const recordPaths = new Set<string>();
  for (const recHash of pkg.records.values()) {
    await add(recHash);
    const record = decodeRecordObject(await storage.objects.read(repo, recHash));
    recordPaths.add(record.path);
    for (const mutationHash of record.mutations.values()) {
      await add(mutationHash);
      const mutation = decodeMutationObject(await storage.objects.read(repo, mutationHash));
      await add(mutation.bodyIr);
      // A mutation deployed before the delta existed names no program.
      if (mutation.programIr !== '') await addProgram(mutation.programIr);
    }
    for (const indexHash of record.indexes.values()) await addRecordIndex(indexHash);
    // A deploy of the import runs the steps a workspace has not applied: a
    // value step its function, a step split over the state its program.
    for (const step of record.migrations) {
      await add(step.migration);
      const migration = decodeMigrationObject(await storage.objects.read(repo, step.migration));
      await add(migration.bodyIr);
      if (migration.programIr !== '') await add(migration.programIr);
    }
    for (const source of record.sources.values()) {
      if (source.kind.type === 'load') {
        await add(source.kind.value.bodyIr);
        await addProgram(source.kind.value.primaryIr);
        if (source.kind.value.deltaIr !== '') await addProgram(source.kind.value.deltaIr);
      }
    }
  }

  const addManifest = async (manifestHash: string): Promise<void> => {
    await add(manifestHash);
    const manifest = await readManifest(storage, repo, manifestHash);
    if (manifest !== null) {
      await add(manifest.header);
      for (const entry of manifest.entries) await add(entry.hash, Number(entry.bytes));
    }
  };

  for (const [refPath, ref] of pkg.data.refs) {
    if (ref.type !== 'value') continue;
    await add(ref.value.hash);
    const state = recordPaths.has(refPath) ? await readRecordStateObject(storage, repo, ref.value.hash) : null;
    if (state === null) {
      await addManifest(ref.value.hash);
    } else if (state.kind === COMPOSITE_RECORD_STATE_KIND) {
      await addManifest(state.primary);
      for (const sourceHash of state.sources.values()) await addManifest(sourceHash);
      for (const index of state.indexes.values()) {
        for (const sourceIndexHash of index.sources.values()) await addManifest(sourceIndexHash);
        if (index.merged.type === 'some') await addManifest(index.merged.value);
        await addRecordIndex(index.index);
      }
    } else {
      await addManifest(state.primary);
      for (const index of state.indexes.values()) {
        await addManifest(index.manifest);
        await addRecordIndex(index.index);
      }
    }
  }
}

/**
 * Adds every object a package consists of ({@link walkPackageObjects}) to a
 * zip, in walk order, reading ahead of the one it writes.
 *
 * @remarks
 * An object whose size the walk knows — a segment, by its manifest — is read
 * ahead, {@link OBJECT_CONCURRENCY} at most and 64 MiB between them, so an
 * export from a store elsewhere waits on a request per few objects rather
 * than one each. Any other object, which may be a large value, is read when
 * it is next. One the zip holds already, which the export being resumed
 * wrote, is not read.
 *
 * @param zip - The zip being written
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param packageHash - The package object's hash
 * @param pkg - The package object
 * @param onProgress - Told as each object is added, or found in the zip
 * @returns How many objects the package consists of
 * @throws {ExportStoppedError} When the export's signal has aborted.
 * @internal
 */
export async function addPackageObjects(
  zip: PackageZipWriter,
  storage: StorageBackend,
  repo: string,
  packageHash: string,
  pkg: PackageObject,
  onProgress?: (progress: { objectsProcessed: number }) => Promise<void>,
): Promise<number> {
  const objects: { hash: string; bytes: number | null }[] = [];
  await walkPackageObjects(storage, repo, packageHash, pkg, (hash, bytes) => {
    objects.push({ hash, bytes: bytes ?? null });
    return Promise.resolve();
  });
  const unwritten = objects.filter(({ hash }) => !zip.has(objectEntryName(hash)));
  let added = objects.length - unwritten.length;
  if (added > 0 && onProgress) await onProgress({ objectsProcessed: added });
  const report = async (): Promise<void> => {
    added++;
    if (onProgress) await onProgress({ objectsProcessed: added });
  };
  const reads = new Map<number, Promise<Uint8Array>>();
  let next = 0;
  let ahead = 0;
  for (let i = 0; i < unwritten.length; i++) {
    // Read ahead the objects of known size that fit, and this one whatever it is
    while (next < unwritten.length && reads.size < OBJECT_CONCURRENCY) {
      const { hash, bytes } = unwritten[next]!;
      if (next > i && (bytes === null || ahead + bytes > EXPORT_READ_AHEAD_BYTES)) break;
      const reading = storage.objects.read(repo, hash);
      reading.catch(() => { /* heard by its turn, or dropped with the export */ });
      reads.set(next, reading);
      ahead += bytes ?? 0;
      next++;
    }
    const { hash, bytes } = unwritten[i]!;
    const data = await reads.get(i)!;
    reads.delete(i);
    ahead -= bytes ?? 0;
    await zip.add(objectEntryName(hash), data);
    await report();
  }
  return objects.length;
}

/** A package zip being written, entry by entry. @internal */
export interface PackageZipWriter {
  /**
   * Adds an entry, unless the zip holds it already — the export being resumed
   * wrote it — reading its bytes only when it is written.
   *
   * @param name - The entry's name
   * @param data - Its bytes, or how to read them
   * @throws {ExportStoppedError} When the export's signal has aborted.
   */
  add(name: string, data: Uint8Array | (() => Promise<Uint8Array>)): Promise<void>;
  /**
   * Whether the zip holds an entry of this name: the export being resumed
   * wrote it.
   *
   * @param name - The entry's name
   * @returns Whether it does
   */
  has(name: string): boolean;
}

/**
 * The name a package zip holds an object under:
 * `objects/<ab>/<cdef...>.beast2`, as a repository keeps it.
 *
 * @param hash - The object's hash
 * @returns The entry's name
 * @internal
 */
export function objectEntryName(hash: string): string {
  return `objects/${hash.slice(0, 2)}/${hash.slice(2)}.beast2`;
}

/**
 * Export a package to a stream.
 *
 * Collects the package object and every object it consists of
 * (`walkPackageObjects`).
 *
 * @remarks
 * The zip is written an entry at a time to the stream — a multipart upload, a
 * file a browser keeps — which is closed once the zip is whole; a file on this
 * machine, or a Node stream, is written to by the root entry's
 * `packageExport`. Its segments are read ahead of the entry it writes
 * ({@link addPackageObjects}). An export stopped at `options.signal` throws an
 * {@link ExportStoppedError}, whose checkpoint an export given it as
 * `options.resume` goes on from, and leaves the stream open, holding the bytes
 * the checkpoint counts.
 *
 * It holds the repository's running work ({@link withRunningWork}) while it
 * reads, as an import does: gc holding the repository still never sweeps what
 * it reads — a package removed meanwhile — and an upgrade waits for it rather
 * than rewrite the store under it. An export resumed in another call holds it
 * in that call, and refuses a checkpoint another release wrote, so an export
 * that straddles an upgraded release starts again.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - Package name
 * @param version - Package version
 * @param destination - The stream the zip's bytes go to
 * @param options - Progress, and the signal that stops the export and the
 *   checkpoint it resumes from
 * @returns Export result with package hash, object count and the zip's size
 * @throws {ExportStoppedError} When `options.signal` stopped the export.
 * @throws {TypeError} When the destination is no `WritableStream`: a path or a
 *   Node stream, which the root entry writes to.
 * @throws {Error} When `options.resume` is a checkpoint of another package, or
 *   another release wrote it; when the stream fails a write; and when a
 *   garbage collection or an upgrade holds the repository.
 */
export async function packageExport(
  storage: StorageBackend,
  repo: string,
  name: string,
  version: string,
  destination: WritableStream<Uint8Array>,
  options: PackageExportOptions = {},
): Promise<PackageExportResult> {
  const sink = zipSinkOf(destination, 'export');
  return withRunningWork(storage, repo, async () => {
    const packageHash = await packageResolve(storage, repo, name, version);
    const packageObject = decodePackageObject(await storage.objects.read(repo, packageHash));

    return writePackageZip(sink, packageHash, options, async (zip) => {
      // The release exporting it, first, so an import meets it before anything
      await zip.add(ZIP_RELEASE_ENTRY, encodeBeast2For(StringType)(E3_RELEASE));
      const objectCount = await addPackageObjects(zip, storage, repo, packageHash, packageObject, options.onProgress);

      // The package ref, as a repository keeps one
      await zip.add(`packages/${name}/${version}.beast2`, encodeBeast2For(StringType)(packageHash));
      return { packageHash, objectCount };
    });
  });
}

/**
 * Writes a package zip to a stream, whose entries `write` adds, and closes the
 * stream once the zip is whole.
 *
 * @remarks
 * An export stopped at its signal ends between entries, with an
 * {@link ExportStoppedError}, and leaves the stream open, holding the bytes
 * the checkpoint counts. Given that checkpoint, an export goes on: the entries
 * the checkpoint names are not written again, to a stream that holds their
 * bytes, so the zip is the one an export never stopped writes. A stream that
 * fails a write is left as it is.
 *
 * @param sink - The stream the zip's bytes go to
 * @param packageHash - The package the zip carries, which a checkpoint names
 * @param options - The signal that stops the export, and the checkpoint it
 *   resumes from
 * @param write - Adds the zip's entries, in order, and returns what the export
 *   reports
 * @returns What `write` returned, and the zip's size in bytes
 * @throws {ExportStoppedError} When the signal stopped the export.
 * @throws {Error} When the checkpoint is of another package, or another
 *   release wrote it.
 * @internal
 */
export async function writePackageZip<T>(
  sink: WritableStream<Uint8Array>,
  packageHash: string,
  options: { signal?: AbortSignal; resume?: PackageZipCheckpoint },
  write: (zip: PackageZipWriter) => Promise<T>,
): Promise<T & { bytes: number }> {
  const resume = options.resume;
  if (resume !== undefined && resume.release !== E3_RELEASE) {
    throw new Error(`the export's checkpoint was written by e3 ${resume.release}, and this e3 is ${E3_RELEASE} — export it again from the start`);
  }
  if (resume !== undefined && resume.packageHash !== packageHash) {
    throw new Error(`the export's checkpoint is of package ${resume.packageHash}, and the package is now ${packageHash}: it changed since the export started — export it again from the start`);
  }
  const zip = new ZipWriter(sink, resume === undefined ? undefined : zipWrittenOf(resume));
  const result = await write({
    add: async (name, data) => {
      if (zip.has(name)) return;
      if (options.signal?.aborted) throw new ExportStoppedError(checkpointOf(zip.progress, packageHash));
      await zip.add(name, typeof data === 'function' ? await data() : data);
    },
    has: (name) => zip.has(name),
  });
  const bytes = await zip.finish();
  // The zip is whole: the stream ends.
  await sink.close();
  return { ...result, bytes };
}

/**
 * Where an export resumes when its destination holds only the zip's first
 * `bytes`: a stopped export's checkpoint names every entry it wrote, and a
 * multipart upload keeps only its whole parts.
 *
 * @param checkpoint - The checkpoint the stopped export handed over
 * @param bytes - How many of the zip's bytes the destination holds: no more
 *   than the checkpoint counts
 * @returns The checkpoint of the entries that end within those bytes; and how
 *   many of the bytes held an export resumed from it writes again — from the
 *   start of the first entry it writes — which the destination drops
 * @throws {Error} When `bytes` is more than the checkpoint counts.
 */
export function packageZipCheckpointWithin(
  checkpoint: PackageZipCheckpoint,
  bytes: number,
): { checkpoint: PackageZipCheckpoint; rewritten: number } {
  const written = zipWrittenOf(checkpoint);
  if (bytes > written.bytes) {
    throw new Error(`the destination holds ${bytes} bytes of a zip whose checkpoint counts ${written.bytes}`);
  }
  // An entry ends where the next begins, and the last where the zip so far ends.
  const entries = written.entries;
  const first = entries.findIndex((_, i) => (i + 1 < entries.length ? entries[i + 1]!.offset : written.bytes) > bytes);
  if (first === -1) return { checkpoint, rewritten: 0 };
  const start = entries[first]!.offset;
  return {
    checkpoint: checkpointOf({ bytes: start, entries: entries.slice(0, first) }, checkpoint.packageHash),
    rewritten: bytes - start,
  };
}

/** A checkpoint, as a {@link ZipWriter} goes on from it. */
function zipWrittenOf(checkpoint: PackageZipCheckpoint): ZipWritten {
  return {
    bytes: Number(checkpoint.bytes),
    entries: checkpoint.entries.map((entry) => ({
      name: entry.name,
      crc32: Number(entry.crc32),
      size: Number(entry.size),
      offset: Number(entry.offset),
    })),
  };
}

/** Where a {@link ZipWriter} has got to, as a checkpoint of this release's
 *  export of `packageHash`. */
function checkpointOf(written: ZipWritten, packageHash: string): PackageZipCheckpoint {
  return {
    release: E3_RELEASE,
    packageHash,
    bytes: BigInt(written.bytes),
    entries: written.entries.map((entry) => ({
      name: entry.name,
      crc32: BigInt(entry.crc32),
      size: BigInt(entry.size),
      offset: BigInt(entry.offset),
    })),
  };
}

// =============================================================================
// A zip's entries
// =============================================================================

/** The hash an object entry's name names, or null when the entry is none. */
function objectHashOf(fileName: string): string | null {
  const object = /^objects\/([0-9a-f]{2})\/([0-9a-f]{62})\.beast2$/.exec(fileName);
  return object === null ? null : `${object[1]}${object[2]}`;
}

/**
 * Refuses a zip a newer release of e3 exported, by the release its
 * {@link ZIP_RELEASE_ENTRY} names. A zip without one was exported before zips
 * named their release, and is read as an older release's is.
 *
 * @param entry - The zip's release entry, if it has one
 * @throws {PackageInvalidError} When a newer release exported the zip, or the
 *   entry names what is no release
 */
async function checkZipRelease(entry: ZipEntry | undefined): Promise<void> {
  if (entry === undefined) return;
  const release = decodeBeast2For(StringType)(await entry.getData());
  let order: number;
  try {
    order = compareReleases(release, E3_RELEASE);
  } catch (err) {
    throw new PackageInvalidError(err instanceof Error ? err.message : String(err));
  }
  if (order > 0) {
    throw new PackageInvalidError(`e3 ${release} exported it, and this e3 is ${E3_RELEASE} — import it with e3 ${release} or a newer one`);
  }
}

/**
 * The package a zip entry is the ref of: `packages/<name>/<version>.beast2`,
 * as a repository keeps one.
 *
 * @param fileName - The entry's name
 * @returns The package's name and version, or null when the entry is no ref
 * @throws {PackageInvalidError} When the entry is a ref as an older e3 wrote
 *   it, as text without the extension
 */
function packageRefOf(fileName: string): { name: string; version: string } | null {
  const parts = fileName.split('/');
  if (parts[0] !== 'packages' || parts.length !== 3) return null;
  if (!parts[2]!.endsWith('.beast2')) {
    throw new PackageInvalidError('an older e3 exported it — export it again with the current one');
  }
  return { name: parts[1]!, version: parts[2]!.slice(0, -'.beast2'.length) };
}
