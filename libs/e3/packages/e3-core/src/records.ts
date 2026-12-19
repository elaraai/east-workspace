/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Record mutation execution — the write half of the function machinery.
 *
 * A mutation runs its program — the delta program its declaration generates,
 * or an unkeyed record's reducer — as one unit through the task executor, in a
 * compare-and-swap retry loop: read state → run → write new state + commit
 * objects → conditional ref write; retry on conflict. A crash at any point
 * leaves only unreferenced objects (GC reclaims them) — never a torn record.
 * The program's purity is what makes re-running against fresher state safe,
 * and what lets a run over a state and arguments seen before be served from
 * the execution cache.
 */

import {
  Beast2LimitError, variant, some, none, isVariant, ArrayType, BlobType, DateTimeType, NullType, PatchType, SortedMap, SortedSet, StringType, compareFor,
  decodeBeast2, encodeBeast2For, decodeBeast2For, fromEastTypeValue, isTypeValueStructurallyEqual, parseFor, printFor,
  printTypeValueSummary, readBeast2LogicalBytes, readBeast2Type, toEastTypeValue, type EastType, type EastTypeValue,
} from '@elaraai/east';
import {
  COMPOSITE_RECORD_STATE_KIND,
  COMPOSITE_SOURCE_NAME,
  CompositeRecordStateType,
  MAX_COMPOSITE_SOURCES,
  RECORD_ARGS_READ_BYTES,
  RECORD_ARG_TEXT_BYTES,
  RECORD_ARG_TEXT_CHARS,
  RECORD_STATE_KIND,
  RecordCommitType,
  RecordStateType,
  TASK_OBJECT_KIND,
  TaskObjectType,
  decodeMigrationObject,
  decodeMutationObject,
  decodePackageObject,
  decodeRecordIndexObject,
  decodeRecordObject,
  encodeDatasetBlob,
  indexCollectionType,
  indexWindowType,
  isCollectionRoot,
  mutationDeltaType,
  type CompositeRecordIndexState,
  type DeltaTarget,
  type MutationObject,
  type PackageObject,
  type RecordArgPreview,
  type RecordCommit,
  type RecordCommitArgs,
  type RecordIndexObject,
  type RecordIndexPlan,
  type RecordSignature,
  type RecordSourceObject,
  type Structure,
} from '@elaraai/e3-types';
import {
  DeltaConflictError, ExternalSourceWriteError, SummaryIntegrityError,
  applyCompositeDeltaEntries, applyCompositeSummaryMergedDelta, applyDeltaEntries,
  type CompositeDeltaResult, type DeltaEntry,
} from './record-apply.js';
import { appliedDelta, type WrittenOf } from './record-launch.js';
import { mergeSummaryManifests, primarySplice, splicePrimaryManifest, splitFlatManifestBySource } from './record-composite.js';
import { readManifest, readRecordStateObject } from './dataset-open.js';
import { storedDatasetValue } from './dataset-adopt.js';
import { manifestCutElsewhere } from './store-collection.js';
import { OBJECT_CONCURRENCY, eachAtMost } from './concurrency.js';
import { hashMemo, storageMemoKey } from './memo.js';
import { computeHash, isObjectHash } from './objects.js';
import { inputsHash } from './executions.js';
import { workspaceGetPackage } from './workspaces.js';
import { refPathToKeypath } from './dataset-refs.js';
import { DatasetRefConflictError, RecordHistoryDepthError, WorkspaceLockError, checkName, lockStateToHolderInfo } from './errors.js';
import { touchReachable } from './gc-graph.js';
import { acquireRunningWork, wakeWorkspace } from './running-work.js';
import type { StorageBackend, LockHandle } from './storage/interfaces.js';
import type { MutationResult, MutationTargets, TaskExecuteOptions, TaskResult, TaskRunner } from './execution/interfaces.js';

/** Maximum UTF-8 byte length accepted for a commit's `actor` string so a
 *  caller cannot mint a {@link RecordCommit} exceeding {@link MAX_COMMIT_BYTES}. */
export const MAX_RECORD_ACTOR_BYTES = 1024;

/** Maximum wire and inflated (logical) bytes read for any `RecordCommit` object. */
const MAX_COMMIT_BYTES = 64 * 1024;

/** Maximum wire and inflated (logical) bytes accepted by `patchDelta`. */
const PATCH_DELTA_MAX_BYTES = 64 * 1024 * 1024;

/** Maximum type-section bytes accepted when decoding a client patch in `patchDelta`. */
const PATCH_DELTA_MAX_TYPE_SECTION_BYTES = 256 * 1024;

/** Maximum container entries accepted when decoding a client patch in `patchDelta`. */
const PATCH_DELTA_MAX_ENTRIES = 4_000_000;

/** Maximum expanded container entries across all back-referenced subtrees in a
 *  decoded client patch before `storeDelta` / `applyDeltaEntries` serialize it. */
const PATCH_DELTA_MAX_EXPANDED_ENTRIES = PATCH_DELTA_MAX_ENTRIES;

/** Maximum expanded scalar/struct/variant node visits in a decoded client patch. */
const PATCH_DELTA_MAX_EXPANDED_NODES = 32_000_000;

/** Maximum expanded payload bytes across all back-referenced subtrees in a
 *  decoded client patch (2× wire/logical cap so legitimate sharing such as
 *  draft + live page publish passes while aliasing amplification is refused
 *  before segment encoding). */
const PATCH_DELTA_MAX_EXPANDED_BYTES = 2 * PATCH_DELTA_MAX_BYTES;

/** Walks a decoded client patch without deduplicating aliased subtrees so
 *  back-reference amplification (which `Beast2ManifestWriter` expands per
 *  top-level entry) cannot exceed memory or storage budgets. */
function checkExpandedPatchBudget(root: unknown): string | null {
  const stack: unknown[] = [root];
  let entries = 0;
  let nodes = 0;
  let bytes = 0;

  const visitLeaf = (v: unknown): string | null => {
    if (++nodes > PATCH_DELTA_MAX_EXPANDED_NODES) {
      return `patch argument expands past ${PATCH_DELTA_MAX_EXPANDED_NODES} nodes`;
    }
    if (v === null || v === undefined) return null;
    const t = typeof v;
    if (t === 'string') {
      bytes += (v as string).length;
    } else if (t === 'boolean') {
      bytes += 1;
    } else if (v instanceof Uint8Array) {
      bytes += v.byteLength;
    } else {
      bytes += 8;
    }
    if (bytes > PATCH_DELTA_MAX_EXPANDED_BYTES) {
      return `patch argument expands past ${PATCH_DELTA_MAX_EXPANDED_BYTES} bytes`;
    }
    return null;
  };

  while (stack.length > 0) {
    const v = stack.pop();
    if (v === null || v === undefined || typeof v !== 'object' || v instanceof Uint8Array || v instanceof Date) {
      const refusal = visitLeaf(v);
      if (refusal !== null) return refusal;
      continue;
    }
    if (++nodes > PATCH_DELTA_MAX_EXPANDED_NODES) {
      return `patch argument expands past ${PATCH_DELTA_MAX_EXPANDED_NODES} nodes`;
    }
    if (Array.isArray(v)) {
      entries += v.length;
      if (entries > PATCH_DELTA_MAX_EXPANDED_ENTRIES) {
        return `patch argument expands past ${PATCH_DELTA_MAX_EXPANDED_ENTRIES} entries`;
      }
      for (let i = v.length - 1; i >= 0; i--) {
        const item = v[i];
        if (item === null || item === undefined || typeof item !== 'object' || item instanceof Uint8Array || item instanceof Date) {
          const refusal = visitLeaf(item);
          if (refusal !== null) return refusal;
        } else {
          stack.push(item);
        }
      }
      continue;
    }
    if (v instanceof SortedMap || v instanceof Map) {
      entries += v.size;
      if (entries > PATCH_DELTA_MAX_EXPANDED_ENTRIES) {
        return `patch argument expands past ${PATCH_DELTA_MAX_EXPANDED_ENTRIES} entries`;
      }
      for (const [mk, mv] of v) {
        if (mk === null || mk === undefined || typeof mk !== 'object' || mk instanceof Uint8Array || mk instanceof Date) {
          const refusal = visitLeaf(mk);
          if (refusal !== null) return refusal;
        } else {
          stack.push(mk);
        }
        if (mv === null || mv === undefined || typeof mv !== 'object' || mv instanceof Uint8Array || mv instanceof Date) {
          const refusal = visitLeaf(mv);
          if (refusal !== null) return refusal;
        } else {
          stack.push(mv);
        }
      }
      continue;
    }
    if (v instanceof SortedSet || v instanceof Set) {
      entries += v.size;
      if (entries > PATCH_DELTA_MAX_EXPANDED_ENTRIES) {
        return `patch argument expands past ${PATCH_DELTA_MAX_EXPANDED_ENTRIES} entries`;
      }
      for (const item of v) {
        if (item === null || item === undefined || typeof item !== 'object' || item instanceof Uint8Array || item instanceof Date) {
          const refusal = visitLeaf(item);
          if (refusal !== null) return refusal;
        } else {
          stack.push(item);
        }
      }
      continue;
    }
    for (const key in v as Record<string, unknown>) {
      if (Object.prototype.hasOwnProperty.call(v, key)) {
        const field = (v as Record<string, unknown>)[key];
        if (field === null || field === undefined || typeof field !== 'object' || field instanceof Uint8Array || field instanceof Date) {
          const refusal = visitLeaf(field);
          if (refusal !== null) return refusal;
        } else {
          stack.push(field);
        }
      }
    }
  }
  return null;
}

/** Maximum type-section bytes read when previewing a commit argument. */
const RECORD_ARG_PREVIEW_MAX_TYPE_BYTES = 64 * 1024;

/** Maximum entries decoded for one collection / across all collections when
 *  rendering a commit argument's 256-character preview text. */
const RECORD_ARG_PREVIEW_MAX_ENTRIES = 1_024;
const RECORD_ARG_PREVIEW_MAX_TOTAL_ENTRIES = 4_096;

const UTF8_ENCODER = new TextEncoder();

export function actorRefusal(actor: string): string | null {
  const bytes = UTF8_ENCODER.encode(actor).byteLength;
  if (bytes > MAX_RECORD_ACTOR_BYTES) {
    return `record commit actor is ${bytes} bytes, exceeding the ${MAX_RECORD_ACTOR_BYTES} byte limit`;
  }
  return null;
}

const encodeCommit = encodeBeast2For(RecordCommitType);
const decodeBoundedCommit = decodeBeast2For(RecordCommitType, {
  limits: { maxTypeSectionBytes: 4096, maxEntries: 256, maxTotalEntries: 256, backReferences: false },
});
const encodeRecordState = encodeBeast2For(RecordStateType);
const encodeCompositeRecordState = encodeBeast2For(CompositeRecordStateType);
const compareString = compareFor(StringType);
const LOAD_COMMIT_SLOT_RE = /^\$load\.[A-Za-z_][A-Za-z0-9_]*\.commit$/;
const encodeArgsTuple = encodeBeast2For(ArrayType(BlobType));
const decodeBoundedArgsTuple = decodeBeast2For(ArrayType(BlobType), {
  limits: { maxTypeSectionBytes: 4096, maxEntries: 256, maxTotalEntries: 256, backReferences: false },
});
const encodeTaskObject = encodeBeast2For(TaskObjectType);
const printTime = printFor(DateTimeType);
const parseTime = parseFor(DateTimeType);

/** Reads and decodes a `RecordCommit` object without buffering objects past
 *  {@link MAX_COMMIT_BYTES} on wire or after frame inflation. */
async function readBoundedCommit(storage: StorageBackend, repo: string, hash: string): Promise<RecordCommit | null> {
  try {
    const bytes = await storage.objects.readRange(repo, hash, 0, MAX_COMMIT_BYTES + 1);
    if (bytes.byteLength > MAX_COMMIT_BYTES) return null;
    if (readBeast2LogicalBytes(bytes, { maxTypeSectionBytes: 4096 }) > MAX_COMMIT_BYTES) return null;
    return decodeBoundedCommit(bytes);
  } catch {
    return null;
  }
}

/** How long a mutation's launch may take, and how much of its stderr a failure
 *  returns. Its program's output is stored as segments and never read whole,
 *  so it has no size cap. */
export interface RecordMutateLimits {
  /** The longest the launch may take, in ms: the program, and the apply of the
   *  delta it emits to the record and its indexes, which runs beside it
   *  (`TaskRunner.executeMutation`). An apply the launch leaves to this
   *  process begins once the program has ended, and the limit does not stop
   *  it. */
  timeoutMs: number;
  /** The most of the launch's stderr, in bytes, a failure returns: its tail. */
  maxLogBytes: number;
}

const DEFAULT_LIMITS: RecordMutateLimits = {
  timeoutMs: 60_000,
  maxLogBytes: 64 * 1024,
};

/** Wall-clock budget for the compare-and-swap retry loop. Because each conflict
 *  means another writer committed (real progress), a hot record converges; the
 *  loop is deadline-bounded rather than capped at a fixed attempt count (which a
 *  thundering herd would exhaust, dropping a write). */
const DEFAULT_MAX_RETRY_MS = 30_000;

/** Reserved version-vector slot holding the last committed idempotency key. The
 *  `$`-prefix keeps it out of the structural keypath space, so change detection
 *  (snapshotInputVersions) never reads it and dataflow staleness is unaffected. */
const IDEM_SLOT = '$idem';

/** Reserved slot beside {@link IDEM_SLOT} naming the commit its key answers,
 *  which stops being the head once a reindex commits; a retry returns it. */
const IDEM_COMMIT_SLOT = '$idem.commit';

/** Reserved slot naming the keyed requests the record remembers before the
 *  one {@link IDEM_SLOT} names: `head;key=commit,…`, newest first — the head
 *  commit the slot was written at, then each request's key, as its SHA-256,
 *  and the commit that answers it. See {@link rememberedRequests}. */
const IDEM_LOG_SLOT = '$idem.log';

/**
 * How many keyed requests a record remembers, its last among them.
 *
 * @remarks
 * A request repeated under one of their keys is answered with the commit that
 * answered it first, never applied again, whatever was written since — so a
 * client whose answer was lost may ask again after other writes have landed.
 * One the record has forgotten is a new request. The number bounds what a
 * record's ref carries: a digest and a commit for each request before the
 * last.
 */
export const RECORD_KEYS_REMEMBERED = 16;

/** A keyed request a record remembers before its last. */
interface RememberedRequest {
  /** The request's idempotency key, as its SHA-256: a client's key may be of
   *  any length, and a ref is read at every write. */
  key: string;
  /** The commit a repeat of the request is answered with. */
  commit: string;
}

/** A request's key as {@link IDEM_LOG_SLOT} names it. */
function keyDigest(key: string): string {
  return computeHash(new TextEncoder().encode(key));
}

/**
 * The keyed requests a record remembers before its last, newest first.
 *
 * @remarks
 * The slot is trusted only under the head it was written at. Every commit of
 * this e3 writes it again under its own head; an e3 from before records kept
 * it carries it as it stands, as it carries any reserved slot it does not
 * know, past commits of its own that cut the remembered commits from the
 * chain or drop the writes they made. Carried so, it names another head, and
 * the record remembers none of it: a request it named is a new request, as it
 * was before records remembered more than their last.
 *
 * @param versions - The record ref's version vector, when it has one
 * @param selfKeypath - The record's own keypath, which names its head
 * @returns The requests; none when the ref names none, or names them under
 *   another head. An entry this cannot read is left out
 */
function rememberedRequests(versions: ReadonlyMap<string, string> | undefined, selfKeypath: string): RememberedRequest[] {
  const slot = versions?.get(IDEM_LOG_SLOT);
  if (slot === undefined) return [];
  const head = slot.indexOf(';');
  if (head < 0 || slot.slice(0, head) !== versions!.get(selfKeypath)) return [];
  const requests: RememberedRequest[] = [];
  for (const entry of slot.slice(head + 1).split(',')) {
    const commit = entry.indexOf('=');
    if (commit <= 0 || commit === entry.length - 1) continue;
    requests.push({ key: entry.slice(0, commit), commit: entry.slice(commit + 1) });
  }
  return requests;
}

/**
 * The {@link IDEM_LOG_SLOT} naming these requests under a head.
 *
 * @param head - The commit the slot is written at
 * @param requests - The requests, newest first
 * @returns The slot, or `undefined` for none, which drops it
 */
function rememberedSlot(head: string, requests: readonly RememberedRequest[]): string | undefined {
  return requests.length === 0 ? undefined : `${head};${requests.map(({ key, commit }) => `${key}=${commit}`).join(',')}`;
}

/**
 * The requests a record remembers before its last once a mutation commits:
 * the one its ref named last, then those it remembered before that, as many
 * as leave the record {@link RECORD_KEYS_REMEMBERED} in all.
 *
 * @param versions - The vector on the ref being replaced
 * @param selfKeypath - The record's own keypath
 * @param keyed - Whether the mutation carries a key, which the ref then names
 *   as its last
 * @returns The requests, newest first
 */
function rememberedAfter(versions: ReadonlyMap<string, string>, selfKeypath: string, keyed: boolean): RememberedRequest[] {
  const before = rememberedRequests(versions, selfKeypath);
  const last = versions.get(IDEM_SLOT);
  const answered = versions.get(IDEM_COMMIT_SLOT);
  if (last !== undefined && answered !== undefined) {
    const key = keyDigest(last);
    // The newest of a key stands: a release that keeps no memory may have
    // applied again a request this one remembered
    const older = before.filter((request) => request.key !== key);
    before.length = 0;
    before.push({ key, commit: answered }, ...older);
  }
  return before.slice(0, RECORD_KEYS_REMEMBERED - (keyed ? 1 : 0));
}

/**
 * The requests a record remembers, each answered by one commit: what a commit
 * that cuts the remembered commits from the chain, or whose state holds their
 * writes in another type, leaves of them.
 *
 * @param commit - The commit that answers them all from here on
 * @param requests - The requests, newest first
 * @returns The same requests, each naming `commit`
 */
function answeredBy(commit: string, requests: readonly RememberedRequest[]): RememberedRequest[] {
  return requests.map(({ key }) => ({ key, commit }));
}

/** Reserved slot naming the migrations a record's state has had applied, in
 *  order, separated by commas, and absent when none has. Only a deploy writes
 *  it. A step is known by its name, an identifier, and never by its object's
 *  hash, which changes with the SDK that exported it. */
const SCHEMA_SLOT = '$schema';

/** Reserved slot beside {@link SCHEMA_SLOT} naming, for each migration a
 *  record has applied, when it was applied and the commit that applied it:
 *  `name=commit@time` entries in the chain's order, separated by commas, the
 *  time as East prints a DateTime and the commit empty once a compaction has
 *  cut it from the chain. Only a deploy writes it, and a compaction rewrites
 *  it, so a record's describe says when each step was applied without reading
 *  its history. A step applied before e3 kept the slot has no entry. */
const MIGRATIONS_SLOT = '$migrations';

/** When a record applied one migration, and the commit that did, as its
 *  ref's {@link MIGRATIONS_SLOT} names them. */
interface MigrationApplied {
  at: Date;
  /** Absent once a compaction has cut the commit from the chain. */
  commit?: string;
}

/**
 * The applications of migrations a record's ref names, by the step's name.
 *
 * @remarks
 * An entry this cannot read is left out, as a step the slot does not name is:
 * a describe then says the step is applied without saying when.
 *
 * @param versions - the record ref's version vector
 * @returns each step's application, in the slot's order
 */
function migrationsApplied(versions: ReadonlyMap<string, string>): Map<string, MigrationApplied> {
  const applied = new Map<string, MigrationApplied>();
  const slot = versions.get(MIGRATIONS_SLOT);
  if (slot === undefined || slot === '') return applied;
  for (const entry of slot.split(',')) {
    const name = entry.indexOf('=');
    const time = entry.lastIndexOf('@');
    if (name <= 0 || time < name) continue;
    const at = parseTime(entry.slice(time + 1));
    if (!at.success) continue;
    const commit = entry.slice(name + 1, time);
    applied.set(entry.slice(0, name), { at: at.value, ...(commit !== '' && { commit }) });
  }
  return applied;
}

/**
 * The {@link MIGRATIONS_SLOT} naming these applications.
 *
 * @param applied - each step's name and application, in the chain's order
 * @returns the slot, or `undefined` for none, which drops it
 */
function migrationsSlot(applied: Iterable<readonly [string, MigrationApplied]>): string | undefined {
  const entries = [...applied].map(([name, { at, commit }]) => `${name}=${commit ?? ''}@${printTime(at)}`);
  return entries.length === 0 ? undefined : entries.join(',');
}

/** A record's ref once it holds a state: the state object and the version
 *  vector. */
export interface RecordRef {
  /** The state object's hash. */
  hash: string;
  /** The version vector: the record's own keypath names its head commit, and
   *  `$` slots hold the commit protocol's bookkeeping. */
  versions: ReadonlyMap<string, string>;
}

/**
 * The migrations a record's state has had applied, in order.
 *
 * @param versions - the record ref's version vector
 * @returns the steps' names; none when the ref names none, as for every record
 *   deployed before a migration could be declared
 */
export function appliedMigrations(versions: ReadonlyMap<string, string>): string[] {
  const slot = versions.get(SCHEMA_SLOT);
  return slot === undefined || slot === '' ? [] : slot.split(',');
}

/** A list of migration steps' names as a refusal says it. */
export function namedSteps(names: readonly string[]): string {
  return names.length === 0 ? 'none' : names.map((name) => `'${name}'`).join(', ');
}

/**
 * The East type of the dataset leaf at a ref path, as a package's structure
 * declares it.
 *
 * @param structure - The package's data structure
 * @param refPath - The dataset's ref path, such as `records/orders`
 * @returns The leaf's type, or undefined when the path names no dataset
 */
export function recordLeafType(structure: Structure, refPath: string): EastTypeValue | undefined {
  let current: Structure = structure;
  for (const segment of refPath.split('/')) {
    if (current.type !== 'struct') return undefined;
    const next = current.value.get(segment);
    if (!next) return undefined;
    current = next;
  }
  return current.type === 'value' ? current.value.type : undefined;
}

/**
 * The outcome of a mutation attempt. Only `committed` writes anything durable;
 * every other outcome leaves the repo byte-identical (bar unreferenced objects
 * GC reclaims).
 */
export type MutationOutcome =
  /** New state + commit written, record ref swung to the new commit. */
  | { kind: 'committed'; commitHash: string; stateHash: string }
  /** Lookup/arity error — nothing ran. */
  | { kind: 'invalid'; message: string }
  /** The program failed (incl. a body's `$.error`), or the call was aborted. */
  | { kind: 'failed'; exitCode: number; stderr: string }
  /** The program exceeded its time budget. */
  | { kind: 'timed_out'; ms: number; stderr: string }
  /** The compare-and-swap lost the race `attempts` times, or a delta op
   *  disagreed with the state it landed on — `detail` names the key. */
  | { kind: 'conflict'; attempts: number; detail?: string };

export interface RecordMutateOptions {
  /** Caller identity recorded on the commit (auth principal / `cli:<user>`). */
  actor: string;
  /** How long each launch may take, its program and the apply beside it, and
   *  how much of its stderr a failure returns; record defaults apply when
   *  omitted. */
  limits?: RecordMutateLimits;
  /** Wall-clock budget for CAS retries (default 30s); on expiry returns conflict. */
  maxRetryMs?: number;
  /** Hard wall-clock budget for the WHOLE call (reducer runs included). When set,
   *  the loop returns a typed `conflict`/`timed_out` before this deadline rather
   *  than risking a caller's gateway timeout: each iteration is gated on the
   *  deadline and each reducer run's `timeoutMs` is clamped to the time
   *  remaining. Omit for the unbounded local behaviour. */
  budgetMs?: number;
  /** Optional client idempotency key. When a mutation the record remembers
   *  carried this same key — its last keyed one, or one of the
   *  {@link RECORD_KEYS_REMEMBERED} − 1 before it — the reducer is NOT re-run:
   *  that mutation's commit is returned, with the state the record holds as
   *  the retry is answered, whatever has been committed since. So a client
   *  retrying after a gateway timeout cannot double-apply, though other
   *  writes landed meanwhile, and reads the record at the state it is given.
   *  A compaction or a migration committed since answers in the mutation's
   *  place, with its own commit, whose state holds the write. */
  idempotencyKey?: string;
  /** Optional hard cap on CAS attempts (mainly for tests forcing a conflict). */
  maxAttempts?: number;
  /** Cancellation — aborts the program's run in flight (how is the runner's
   *  concern: a local runner kills the process group, a remote one cancels the
   *  invocation). */
  signal?: AbortSignal;
  /** Externally-held shared workspace lock; acquired internally when omitted. */
  lock?: LockHandle;
  /** Externally-held shared tasks lock (`TASKS_LOCK`) acquired ahead of `lock`. */
  tasksLock?: LockHandle;
  /** Pass `-v` to the program's runner (known runtimes only) so it prints
   *  timing/perf to stderr. Runtime-only; never affects hashing or caching. */
  verbose?: boolean;
}

/**
 * Run a record operation under a shared workspace lock (acquired internally
 * unless the caller already holds one), so mutations coexist with dataflow but
 * are fenced out by an exclusive deploy/remove — the §8 concurrency contract —
 * and the repository's tasks lock, shared, since a record write produces
 * objects before anything names them: a delta, the new segments, a build's
 * partials and the slices it carved, which only its commit roots.
 *
 * @remarks
 * The two are taken at once, and let go at once: each is shared, and neither
 * waits, so the one taken when the other is refused is let go before the
 * refusal (#1573). A store whose locks are round trips is waited on once for
 * both.
 *
 * A function's call through the workspace starts under it too (e3-core's
 * `functionCallStart`, `functionCallUnkept`): it reads the deployed package,
 * the records its drafts are laid over and every input it pins as one
 * workspace, which a deploy cannot change between the reads, as it cannot
 * under a Save.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param externalLock - A shared workspace lock the caller holds already;
 *   `undefined` takes one
 * @param fn - The work, run holding both locks
 * @returns What `fn` returns
 * @throws {InvalidNameError} When `ws` is no workspace's name, before the lock
 *   is taken
 * @throws {WorkspaceLockError} When a deploy or a removal holds the workspace
 * @throws {Error} When a garbage collection or an upgrade holds the
 *   repository
 *
 * @example
 * ```ts
 * // Read a record's head and a dataset as one workspace: no deploy lands
 * // between the two reads
 * const read = await withSharedWorkspaceLock(storage, repo, 'production', undefined, async () => {
 *   const head = await storage.datasets.readVersioned(repo, 'production', 'records/jobs');
 *   const rates = await storage.datasets.read(repo, 'production', 'inputs/rates');
 *   return { head, rates };
 * });
 * ```
 */
export async function withSharedWorkspaceLock<T>(
  storage: StorageBackend,
  repo: string,
  ws: string,
  externalLock: LockHandle | undefined,
  fn: (lock: LockHandle, tasksLock: LockHandle) => Promise<T>,
  externalTasksLock?: LockHandle,
): Promise<T> {
  // The name is checked as a workspace's before the lock is taken: a lock's
  // name may hold the `#` and `~` no workspace's may, so the lock store would
  // refuse a malformed one, if at all, as a lock's, and `main#dataflow` would
  // read as locked while main's dataflow runs.
  checkName('workspace', ws);
  // Strict 4-level lock hierarchy (Design §5.2): acquire L1 (`TASKS_LOCK`)
  // before L2 (`ws`), and release in LIFO order (L2 before L1).
  const ownTasks = externalTasksLock === undefined ? await acquireRunningWork(storage, repo) : null;
  const tasksLock = externalTasksLock ?? ownTasks!;
  let ownWorkspace: LockHandle | null = null;
  try {
    if (externalLock === undefined) {
      ownWorkspace = await storage.locks.acquire(repo, ws, variant('dataset_write', null), { mode: 'shared' });
      if (ownWorkspace === null) {
        const state = await storage.locks.getState(repo, ws);
        throw new WorkspaceLockError(ws, state ? lockStateToHolderInfo(state) : undefined);
      }
    }
    const wsLock = externalLock ?? ownWorkspace!;
    return await fn(wsLock, tasksLock);
  } finally {
    try {
      await ownWorkspace?.release();
    } finally {
      await ownTasks?.release();
    }
  }
}

/** Jittered exponential backoff (ms) before a compare-and-swap retry, so hot
 *  records don't lock-step their (expensive) reducer re-runs under contention.
 *  @internal */
export function casBackoffMs(attempt: number): number {
  return Math.min(2 ** attempt, 64) * (0.5 + Math.random());
}

/** Why a record that holds no state refuses a write, in a refusal's words: a
 *  record declared with no initial value is unassigned until its first state
 *  is committed. */
function noStateYetMessage(recordName: string): string {
  return `record '${recordName}' has no state yet: it is unassigned until its first state is committed`;
}

/** The outcome of a write to a record that holds no state
 *  ({@link noStateYetMessage}). @internal */
export function noStateYet(recordName: string): { kind: 'invalid'; message: string } {
  return { kind: 'invalid', message: noStateYetMessage(recordName) };
}

/**
 * A record of a workspace's deployed package, as {@link resolveRecord} finds it
 * by name.
 */
export interface ResolvedRecord {
  /** The record's dataset ref path, such as `records/orders`. */
  refPath: string;
  /** The record's own keypath, which its ref's version vector names its head
   *  commit under. */
  selfKeypath: string;
  /** The record's type, as the deployed package declares it. */
  type: EastTypeValue;
  /** Mutation name -> MutationObject hash, as the deployed package declares
   *  them. */
  mutations: Map<string, string>;
  /** Index name -> RecordIndexObject hash, as the deployed package declares
   *  them. What the state names is what was BUILT; deploy reconciles the two. */
  indexes: Map<string, string>;
  /** The migration chain the deployed package declares, in order: each
   *  step's name and MigrationObject hash. */
  migrations: ReadonlyArray<{ name: string; migration: string }>;
  /** Declared sources for a composite record (`name -> RecordSourceObject`);
   *  empty for a plain single-source record. */
  sources: Map<string, RecordSourceObject>;
}

/** A plain (single-source) record's state refs: primary manifest and per-index manifests. */
export interface PlainRecordStateRefs {
  /** Discriminant (`'plain'`, optional when constructing plain states for `writeRecordState`). */
  readonly kind?: 'plain';
  /** CollectionManifest hash of the primary. */
  primary: string;
  /** Index name -> `{ manifest, index }`. */
  indexes: Map<string, { manifest: string; index: string }>;
}

/** A composite record's state refs: spliced primary, per-source primaries, and per-source indexes. */
export interface CompositeRecordStateRefs {
  /** Always `'composite'`. */
  readonly kind: 'composite';
  /** CollectionManifest hash of the zero-copy spliced primary. */
  primary: string;
  /** Source name -> per-source primary CollectionManifest hash. */
  sources: Map<string, string>;
  /** Index name -> `{ index, sources, merged }`. */
  indexes: Map<string, CompositeRecordIndexState>;
}

/**
 * What a record's state names: either a plain record's primary + indexes, or a
 * composite record's spliced primary + per-source primaries + composite indexes.
 */
export type RecordStateRefs = PlainRecordStateRefs | CompositeRecordStateRefs;

/**
 * Resolve a record's state object.
 *
 * @remarks
 * The door every reader of a record's `value.hash` goes through. Handles all
 * three on-disk shapes: a plain manifest (plain record with 0 indexes), a
 * `$record` state (plain indexed record), and a `$composite_record` envelope
 * (composite record, always stored even with 0 indexes).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - the state object's hash (a record ref's `value.hash`)
 * @returns the resolved plain or composite state refs
 */
export async function readRecordState(storage: StorageBackend, repo: string, hash: string): Promise<RecordStateRefs> {
  const state = await readRecordStateObject(storage, repo, hash);
  if (state === null) return { kind: 'plain', primary: hash, indexes: new Map() };
  if (state.kind === COMPOSITE_RECORD_STATE_KIND) {
    return {
      kind: 'composite',
      primary: state.primary,
      sources: new Map(state.sources),
      indexes: new Map(
        [...state.indexes].map(([name, entry]) => [name, { ...entry, sources: new Map(entry.sources) }]),
      ),
    };
  }
  return { kind: 'plain', primary: state.primary, indexes: new Map(state.indexes) };
}

/**
 * The commit a keyed retry is answered with (OPS-3): the one a mutation
 * committed under the same idempotency key, while the record remembers it —
 * its last keyed mutation, or one of the {@link RECORD_KEYS_REMEMBERED} − 1
 * before it — or the commit that has answered for it since.
 *
 * @param versions - The record ref's version vector
 * @param selfKeypath - The record's own keypath
 * @param key - The mutation's idempotency key, when it has one
 * @returns The commit, or `undefined` when the ref answers no such key
 */
function keyedCommit(versions: ReadonlyMap<string, string>, selfKeypath: string, key: string | undefined): string | undefined {
  if (key === undefined) return undefined;
  if (versions.get(IDEM_SLOT) === key) return versions.get(IDEM_COMMIT_SLOT);
  const digest = keyDigest(key);
  return rememberedRequests(versions, selfKeypath).find((request) => request.key === digest)?.commit;
}

/**
 * Write a record's state object and return what the ref should name.
 *
 * @remarks
 * A record with no index names its primary manifest directly — one object
 * fewer, and the shape every record had before indexes existed. With indexes
 * it names one small `$record` object, so the primary and every index swing
 * together under one conditional ref write and can never be seen apart.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param state - the primary and the indexes to name
 * @returns the hash the record ref should carry
 */
export async function writeRecordState(storage: StorageBackend, repo: string, state: RecordStateRefs): Promise<string> {
  const bytes = recordStateObject(state);
  return bytes === null ? state.primary : storage.objects.write(repo, bytes);
}

/** The `$record` / `$composite_record` envelope bytes for `state`, or `null`
 *  for a plain record with zero indexes (which names its primary manifest directly). */
function recordStateObject(state: RecordStateRefs): Uint8Array | null {
  if (state.kind === 'composite') {
    return encodeCompositeRecordState({
      kind: COMPOSITE_RECORD_STATE_KIND,
      primary: state.primary,
      sources: state.sources,
      indexes: state.indexes,
    });
  }
  if (state.indexes.size === 0) return null;
  return encodeRecordState({
    kind: RECORD_STATE_KIND,
    primary: state.primary,
    indexes: state.indexes,
  });
}

/** The most of one kind of object {@link keptObject} keeps. */
const OBJECTS_KEPT = 64;

/** Objects a record write decodes by their hash, by the decoder that decodes
 *  them, then by the repository and the hash, the least recently used first. */
const keptObjects = new WeakMap<(bytes: Uint8Array) => unknown, Map<string, unknown>>();

/**
 * An object a record write reads by its hash — a package's, a record's, a
 * mutation's — decoded, and kept: its hash names its content, so it is the
 * same object every time, and a write in a process that has made one reads
 * none of them again (#1573). The {@link OBJECTS_KEPT} most recently used of
 * each kind are kept.
 *
 * @remarks
 * What it returns is every caller's: read it, and never change it. What is
 * handed on out of this module is a copy ({@link resolveRecord}).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The object's hash
 * @param decode - Its decoder
 * @returns The object, decoded
 */
/** @internal */
export async function keptObject<T>(storage: StorageBackend, repo: string, hash: string, decode: (bytes: Uint8Array) => T): Promise<T> {
  let kept = keptObjects.get(decode) as Map<string, T> | undefined;
  if (kept === undefined) {
    kept = new Map();
    keptObjects.set(decode, kept);
  }
  const key = storageMemoKey(storage, repo, hash);
  const held = kept.get(key);
  if (held !== undefined) {
    kept.delete(key);
    kept.set(key, held);
    return held;
  }
  const object = decode(await storage.objects.read(repo, hash));
  kept.set(key, object);
  if (kept.size > OBJECTS_KEPT) kept.delete(kept.keys().next().value!);
  return object;
}

/** An object's bytes, and the hash its content gives it before it is
 *  stored. */
interface NamedObject {
  bytes: Uint8Array;
  hash: string;
}

/** An object named by its content's hash. */
function named(bytes: Uint8Array): NamedObject {
  return { bytes, hash: computeHash(bytes) };
}

/**
 * Stores objects named before they were stored, in one batch, and checks each
 * was stored under the name its content gave it.
 *
 * @throws {Error} When the store names an object otherwise: what names it here
 *   would name nothing there.
 */
async function storeNamed(storage: StorageBackend, repo: string, objects: readonly NamedObject[]): Promise<void> {
  const stored = await storage.objects.writeMany(repo, objects.map((object) => object.bytes));
  for (const [i, hash] of stored.entries()) {
    if (hash !== objects[i]!.hash) {
      throw new Error(`the store named an object ${hash}, whose content's hash is ${objects[i]!.hash}`);
    }
  }
}

/**
 * Stores a commit with the state object it names and its arguments' tuple, and
 * answers both hashes.
 *
 * @remarks
 * Every object is named by its content's hash, so the commit is encoded from
 * the state's hash and the tuple's before either is stored, and the three go
 * to the store in one batch: a store whose writes are round trips is waited on
 * once, not three times. The manifests the state names are stored already,
 * but those given as `unstored`: a composite record's spliced primary, which
 * is named by its content as the state object is, and goes to the store in
 * the same batch, where a write of its own was a round trip more. The ref that
 * names the commit is written once this returns, and nothing reads an object
 * of the batch until it does, so a crash leaves only objects nothing names,
 * which gc reclaims. A record with no index writes no state object: its ref
 * names its primary manifest.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param state - The primary and the indexes the state names
 * @param commit - The commit, but for the state and the arguments it names
 * @param args - The arguments' tuple, when the commit has arguments
 * @param unstored - Objects the state names that are not stored yet
 * @returns The state's hash, which the ref names, and the commit's
 */
/** @internal */
export async function storeCommit(
  storage: StorageBackend,
  repo: string,
  state: RecordStateRefs,
  commit: Omit<RecordCommit, 'state' | 'args'>,
  args?: NamedObject,
  unstored: readonly NamedObject[] = [],
): Promise<{ stateHash: string; commitHash: string }> {
  const objects: NamedObject[] = [...unstored];
  const stateBytes = recordStateObject(state);
  let stateHash = state.primary;
  if (stateBytes !== null) {
    const stateObject = named(stateBytes);
    stateHash = stateObject.hash;
    objects.push(stateObject);
  }
  if (args !== undefined) objects.push(args);
  const commitObject = named(encodeCommit({ ...commit, state: stateHash, args: args === undefined ? none : some(args.hash) }));
  objects.push(commitObject);
  await storeNamed(storage, repo, objects);
  return { stateHash, commitHash: commitObject.hash };
}

/**
 * Resolve a record by name in a workspace's deployed package: its ref path,
 * its type and its declarations.
 *
 * @remarks
 * What every record operation resolves its record with, and what a host
 * resolves one with to label a backup by the record's type, or to check a
 * state it restores against it.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param recordName - The record's name, as the package declares it
 * @returns The record, or null when the deployed package declares no record
 *   of the name, or its path names no dataset. Its declarations are the
 *   caller's own to change; its type is the deployed package's, to read.
 * @throws {WorkspaceNotFoundError} When the workspace does not exist
 * @throws {WorkspaceNotDeployedError} When the workspace has no package deployed
 */
export async function resolveRecord(
  storage: StorageBackend,
  repo: string,
  ws: string,
  recordName: string,
): Promise<ResolvedRecord | null> {
  const { hash } = await workspaceGetPackage(storage, repo, ws);
  // Named by its hash, so kept once read (#1573)
  const pkg = await keptObject(storage, repo, hash, decodePackageObject);
  return recordOfPackage(storage, repo, pkg, recordName);
}

/**
 * Resolve a record by name in a package: its ref path, its type and its
 * declarations.
 *
 * @remarks
 * What {@link resolveRecord} finds in the package a workspace has deployed,
 * for a caller that holds the package already: a call's start resolves the
 * records its drafts name in the package it resolved its function in, so the
 * two are one package's whatever is deployed meanwhile.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param pkg - The package, decoded; read, and never changed
 * @param recordName - The record's name, as the package declares it
 * @returns The record, or null when the package declares no record of the
 *   name, or its path names no dataset. Its declarations are the caller's own
 *   to change; its type is the package's, to read.
 *
 * @example
 * ```ts
 * // The record a call's draft names, in the package its function was resolved in
 * const { pkg } = await workspaceFunctionResolve(storage, repo, 'production', 'jobs_on');
 * const record = await recordOfPackage(storage, repo, pkg, 'jobs');
 * if (record === null) throw new Error("record 'jobs' not found");
 * console.log(record.refPath, [...record.mutations.keys()]); // 'records/jobs', ['move', 'patch']
 * ```
 */
export async function recordOfPackage(
  storage: StorageBackend,
  repo: string,
  pkg: PackageObject,
  recordName: string,
): Promise<ResolvedRecord | null> {
  const recHash = pkg.records.get(recordName);
  if (!recHash) return null;
  // Named by its hash, so kept once read (#1573)
  const recObj = await keptObject(storage, repo, recHash, decodeRecordObject);
  const type = recordLeafType(pkg.data.structure, recObj.path);
  if (type === undefined) return null;
  // Copies of what is kept: a caller that changes its own changes nothing
  // the next resolves
  return {
    refPath: recObj.path,
    selfKeypath: refPathToKeypath(recObj.path),
    type,
    mutations: new Map(recObj.mutations),
    indexes: new Map(recObj.indexes),
    migrations: recObj.migrations.map((step) => ({ ...step })),
    sources: new Map(recObj.sources),
  };
}

/**
 * A record's mutation by its name, checked as every write of the record checks
 * it before anything runs: the record declares it, the write passes as many
 * arguments as it takes, and it is no whole-state write of a record with
 * indexes.
 *
 * @remarks
 * What a Save resolves its mutation with ({@link recordMutate}) and what a
 * call's start checks each of its drafts with ({@link recordDraftMutation}),
 * so the two refuse a write in the same words. The object it answers is the
 * kept one ({@link keptObject}): read, and never changed.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param record - The record's declarations, as {@link resolveRecord} finds them
 * @param recordName - The record's name, as a refusal names it
 * @param mutationName - The mutation's name
 * @param argCount - How many arguments the write passes
 * @returns The mutation's object and its hash, or why the record refuses the
 *   write (`invalid`)
 */
async function resolveMutation(
  storage: StorageBackend,
  repo: string,
  record: Pick<ResolvedRecord, 'mutations' | 'indexes'>,
  recordName: string,
  mutationName: string,
  argCount: number,
): Promise<{ hash: string; mutation: MutationObject } | { invalid: string }> {
  const hash = record.mutations.get(mutationName);
  if (!hash) return { invalid: `mutation '${mutationName}' not found on record '${recordName}'` };
  const mutation = await keptObject(storage, repo, hash, decodeMutationObject);
  if (argCount !== mutation.argTypes.length) {
    return { invalid: `mutation '${mutationName}' expects ${mutation.argTypes.length} argument(s), got ${argCount}` };
  }
  // A whole-state write rewrites the primary and no index. Only a Dict record
  // declares one, and every Dict record's mutation writes a delta, so one
  // that does not came from a package that mixes the two.
  if (mutation.programIr === '' && record.indexes.size > 0) {
    return { invalid: `mutation '${mutationName}' writes record '${recordName}' whole, and the record has indexes: re-export its package` };
  }
  return { hash, mutation };
}

/**
 * The task object a mutation's program runs as: the delta program, into a
 * `dict` output — or, for a record whose collection has no delta addressed by
 * key, the reducer, into the new state. Its inputs are the state and each
 * argument, unnamed, so it is the same object for every attempt.
 *
 * @param mutObj - The mutation
 * @param argCount - How many arguments the mutation takes
 * @returns The task object's bytes
 */
function programTask(mutObj: MutationObject, argCount: number): Uint8Array {
  const whole = mutObj.programIr === '';
  return encodeTaskObject({
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: whole ? mutObj.bodyIr : mutObj.programIr }),
    runner: mutObj.runner,
    inputs: Array.from({ length: 1 + argCount }, () => ({ path: [], index: none, source: none, partition: none })),
    output: { path: [], kind: whole ? variant('value', null) : variant('dict', { merge: none }) },
    role: variant('data', null),
    environment: none,
  });
}

/**
 * Stores the task object a mutation's program runs as and its arguments, in
 * one batch.
 *
 * @returns The task object's hash, then each argument's
 */
function storeProgram(storage: StorageBackend, repo: string, mutObj: MutationObject, args: Uint8Array[]): Promise<string[]> {
  return storage.objects.writeMany(repo, [programTask(mutObj, args.length), ...args]);
}

/**
 * Runs a record's program as one unit through the task executor, stopped at
 * the run's time limit.
 *
 * @remarks
 * The unit is an execution like a task's: recorded, logged, cancellable, and
 * served from the execution cache when it ran before over the same inputs.
 *
 * @param storage - Storage backend
 * @param runner - Task runner the unit runs on
 * @param repo - Repository identifier
 * @param taskHash - The program's task object
 * @param inputs - The unit's input hashes, in the program's parameter order
 * @param run - The time limit, cancellation and verbosity
 * @returns The unit's output hash, or the mutation's outcome when it did not
 *   succeed, with whether the stderr it returns is the tail of a longer log
 */
async function runUnit(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  taskHash: string,
  inputs: string[],
  run: RunContext,
): Promise<{ output: string } | UnitFailure> {
  const result = await withinLimit(run, (options) => runner.execute(storage, taskHash, inputs, options));
  return unitAnswer(storage, repo, taskHash, inputs, result, run);
}

/**
 * Runs a mutation's program and applies the delta it emits to the record's
 * collections, in one launch where the runner has one for it (#1990).
 *
 * @remarks
 * The program's execution is the one {@link runUnit} makes. A runner that
 * applies no delta, and a launch that left this one, leave it to this process,
 * which applies it once the program has answered, to the same bytes. The time
 * limit covers the launch, its apply with it, and not this process's apply.
 *
 * @param storage - Storage backend
 * @param runner - Task runner the launch is on
 * @param repo - Repository identifier
 * @param taskHash - The program's task object
 * @param inputs - The program's input hashes, in its parameter order
 * @param targets - What the delta is applied to
 * @param run - The time limit, cancellation and verbosity
 * @returns The delta's hash and the manifests it left, or the mutation's
 *   outcome when the program did not succeed
 * @throws As {@link appliedDelta} does: a delta the record refuses.
 */
async function runMutation<T extends MutationTargets>(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  taskHash: string,
  inputs: string[],
  targets: T,
  run: RunContext,
): Promise<{ delta: string; written: WrittenOf<T> } | UnitFailure> {
  const { execution, apply } = await withinLimit(run, async (options): Promise<MutationResult> => {
    if (runner.executeMutation !== undefined) {
      return runner.executeMutation(storage, { taskHash, inputHashes: inputs, targets }, options);
    }
    return {
      execution: await runner.execute(storage, taskHash, inputs, options),
      apply: { kind: 'left', why: 'the program ran where no launch applies what it emits' },
    };
  });
  const ran = await unitAnswer(storage, repo, taskHash, inputs, execution, run);
  if ('failure' in ran) return ran;
  return { delta: ran.output, written: await appliedDelta(storage, repo, targets, ran.output, apply) };
}

/**
 * Starts a launch of a record's program, and stops it at the run's time limit:
 * the execution is aborted once it passes, which the executor records
 * `cancelled` and the mutation reports as `timed_out`.
 *
 * @param run - The time limit, cancellation and verbosity
 * @param launch - The launch, given the options of its execution
 * @returns What the launch answers
 */
async function withinLimit<T>(run: RunContext, launch: (options: TaskExecuteOptions) => Promise<T>): Promise<T> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), run.limits.timeoutMs);
  try {
    return await launch({
      signal: run.signal === undefined ? deadline.signal : AbortSignal.any([run.signal, deadline.signal]),
      ...(run.verbose !== undefined && { verbose: run.verbose }),
      // A record's program is pure: any runtime runs it alike (#1573)
      anyRuntime: true,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What a record's program came to, read from its execution. One that did not
 * succeed answers the tail of its stderr log, so a human debugging a
 * hand-written body sees its diagnostics.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param taskHash - The program's task object
 * @param inputs - The execution's input hashes
 * @param result - The execution
 * @param run - The limits and the cancellation it ran under
 * @returns The output's hash, or the mutation's outcome when it did not
 *   succeed, with whether the stderr it returns is the tail of a longer log
 */
async function unitAnswer(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inputs: string[],
  result: TaskResult,
  run: RunContext,
): Promise<{ output: string } | UnitFailure> {
  if (result.state === 'success' && result.outputHash !== undefined) return { output: result.outputHash };
  if (result.cancelled && run.signal?.aborted) return { failure: { kind: 'failed', exitCode: -1, stderr: 'aborted' } };
  let stderr = '';
  let stderrCut = false;
  if (result.executionId !== undefined) {
    const inHash = inputsHash(inputs);
    const { totalSize } = await storage.logs.read(repo, taskHash, inHash, result.executionId, 'stderr', { offset: 0, limit: 0 });
    const offset = Math.max(0, totalSize - run.limits.maxLogBytes);
    stderrCut = offset > 0;
    stderr = (await storage.logs.read(repo, taskHash, inHash, result.executionId, 'stderr', { offset, limit: totalSize - offset })).data;
  }
  if (stderr === '') stderr = result.error ?? '';
  if (result.cancelled) return { failure: { kind: 'timed_out', ms: run.limits.timeoutMs, stderr }, stderrCut };
  return { failure: { kind: 'failed', exitCode: result.exitCode ?? -1, stderr }, stderrCut };
}

/**
 * Apply a named mutation to a record under optimistic concurrency.
 *
 * Resolves the mutation, then loops: read the current state + revision, run the
 * reducer against it, write the new state and a commit object, and conditionally
 * swing the record ref. On a concurrent commit the conditional write conflicts
 * and the loop retries against fresher state. Two mutations on the same record
 * serialize; mutations on different records never contend.
 *
 * A write's objects go to the store in waves, the objects of each in one
 * batch: the run's task object and its arguments, the same for every attempt,
 * stored once beside the state's first read, once the record's ref shows the
 * call runs; the new state's segments, then each target's manifest; and the
 * state object, the arguments' tuple and the commit, with a composite record's
 * spliced primary among them ({@link storeCommit}). A wave is stored before
 * the next names it, and every one before the ref does. Nothing written is
 * read back: the launch that ran the program applies its delta from the files
 * it left there, and a patch's delta is applied from the entries in hand while
 * it is stored. Only a delta its launch left to this process is read from the
 * store.
 *
 * @throws {InvalidNameError} When `ws` is no workspace's name, before a lock
 *   is taken
 * @throws {WorkspaceLockError} When a deploy or a removal holds the workspace
 */
export async function recordMutate(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  ws: string,
  recordName: string,
  mutationName: string,
  args: Uint8Array[],
  opts: RecordMutateOptions,
): Promise<MutationOutcome> {
  const badActor = actorRefusal(opts.actor);
  if (badActor !== null) return { kind: 'invalid', message: badActor };
  return withSharedWorkspaceLock(storage, repo, ws, opts.lock, async () => {
    const resolved = await resolveRecord(storage, repo, ws, recordName);
    if (!resolved) return { kind: 'invalid', message: `record '${recordName}' not found` };

    const isComposite = resolved.sources.size > 0;
    const solutionSources = isComposite
      ? new Set([...resolved.sources].filter(([, src]) => src.kind.type === 'mutations').map(([name]) => name))
      : undefined;
    if (isComposite && solutionSources!.size === 0) {
      return { kind: 'invalid', message: `record '${recordName}' declares no solution sources writable by mutations` };
    }

    // The record's ref is read beside the mutation's object, which the first
    // attempt does not wait on to read it (#1573): only for a mutation the
    // record declares, as a write it refuses by name reads nothing
    const firstRef = resolved.mutations.has(mutationName) ? storage.datasets.readVersioned(repo, ws, resolved.refPath) : undefined;
    firstRef?.catch(() => { /* raised when the first attempt takes it */ });
    const checked = await resolveMutation(storage, repo, resolved, recordName, mutationName, args.length);
    if ('invalid' in checked) return { kind: 'invalid', message: checked.invalid };
    const mutObj = checked.mutation;
    const limits = opts.limits ?? DEFAULT_LIMITS;
    // The arguments as the commit records them, named once for every attempt
    const argsTuple = args.length > 0 ? named(encodeArgsTuple(args)) : undefined;
    // The program's task object and its arguments, the same for every attempt:
    // stored once, beside the state's first read, once the record's ref shows
    // the call runs (#1573) — never for a patch to a record that declares no
    // index, which is its own delta and runs none
    const ownDelta = mutObj.programIr !== '' && mutObj.form.type === 'patch' && resolved.indexes.size === 0 && args.length > 0;
    let program: Promise<string[]> | undefined;
    const deadline = Date.now() + (opts.maxRetryMs ?? DEFAULT_MAX_RETRY_MS);
    // Hard wall-clock cap for the whole call (OPS-1): when set, no reducer run
    // may overrun it and the loop returns a typed terminal before a caller's
    // gateway would cut the connection.
    const hardDeadline = opts.budgetMs !== undefined ? Date.now() + opts.budgetMs : undefined;

    try {
      for (let attempt = 1; ; attempt++) {
        if (opts.signal?.aborted) return { kind: 'failed', exitCode: -1, stderr: 'aborted' };
        // Stop before starting another reducer run once the budget is spent.
        if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
          return { kind: 'conflict', attempts: attempt - 1 };
        }

        const existing = attempt === 1 && firstRef !== undefined ? await firstRef : await storage.datasets.readVersioned(repo, ws, resolved.refPath);
        if (!existing || existing.ref.type !== 'value') return noStateYet(recordName);

        // Idempotent retry (OPS-3): if a mutation the record remembers already
        // committed under this key, return that commit, and the state the
        // record holds now, without re-running the reducer — or reading the
        // state it would run over. The state is the one to read the record at:
        // the commit's own is one the record has left once anything was
        // written since, which a read pinned to it is refused.
        const keyed = keyedCommit(existing.ref.value.versions, resolved.selfKeypath, opts.idempotencyKey);
        if (keyed !== undefined) {
          // Ensure a retry after a prior post-commit wake failure delivers wake.
          await wakeWorkspace(storage, repo, ws);
          return { kind: 'committed', commitHash: keyed, stateHash: existing.ref.value.hash };
        }
        // The call runs: its program is stored beside the state's read
        if (program === undefined && !ownDelta) {
          program = storeProgram(storage, repo, mutObj, args);
          program.catch(() => { /* raised when the run takes it */ });
        }
        const state = await readRecordState(storage, repo, existing.ref.value.hash);
        if (isComposite && state.kind !== 'composite') {
          throw new Error(`composite record '${recordName}' stored state is not a '$composite_record' envelope — redeploy`);
        }
        assertRecordIndexesMatch(recordName, resolved.indexes, state.indexes);

        // Clamp the program's time budget to what remains of the hard deadline,
        // so a single run cannot overrun it.
        const runLimits = hardDeadline !== undefined
          ? { ...limits, timeoutMs: Math.max(1, Math.min(limits.timeoutMs, hardDeadline - Date.now())) }
          : limits;
        // Objects written before the conditional ref swing are invisible until the
        // ref references them; a conflict simply orphans them for GC.
        const run: RunContext = {
          limits: runLimits,
          ...(opts.signal !== undefined && { signal: opts.signal }),
          ...(opts.verbose !== undefined && { verbose: opts.verbose }),
        };
        const write = mutObj.programIr === ''
          ? await writeWholeState(storage, runner, repo, mutObj, state, args, run, program)
          : await writeDelta(storage, runner, repo, mutObj, state, args, run, program, ownDelta, solutionSources, resolved.type);
        if ('failure' in write) return write.failure;
        if ('conflictDetail' in write) return { kind: 'conflict', attempts: attempt, detail: write.conflictDetail };

        let commitRefValue = existing.ref.value;
        let commitRevision = existing.revision;
        let commitState = write.state;
        let commitUnstored = write.unstored;
        // Sparse `mutation.patch()` on a composite record never reads external rows:
        // if an external source load landed mid-save (moving `latest.primary` while
        // leaving every touched solution source identical), rebase in < 2 ms without
        // re-running the mutation program.
        let sparsePatchChecked: boolean | undefined;
        for (;;) {
          const prevCommit = commitRefValue.versions.get(resolved.selfKeypath);
          const { stateHash: newStateHash, commitHash } = await storeCommit(storage, repo,
            commitState,
            {
              parent: prevCommit !== undefined ? some(prevCommit) : none,
              mutation: mutationName,
              actor: opts.actor,
              at: new Date(),
              delta: write.delta !== undefined ? some(write.delta) : none,
            },
            argsTuple, commitUnstored);

          // Self-vector carries the head commit; the idempotency slots (when keyed)
          // let the next retry short-circuit. Every mutation rewrites them — one
          // with no key drops them — and the request they named joins those the
          // record remembers before its last, the oldest of which it forgets, so
          // the map stays bounded; any other reserved slot rides along untouched.
          const versions = nextVersions(commitRefValue.versions, resolved.selfKeypath, commitHash, {
            [IDEM_SLOT]: opts.idempotencyKey,
            [IDEM_COMMIT_SLOT]: opts.idempotencyKey !== undefined ? commitHash : undefined,
          }, rememberedAfter(commitRefValue.versions, resolved.selfKeypath, opts.idempotencyKey !== undefined));

          try {
            await storage.datasets.writeIf(
              repo, ws, resolved.refPath,
              variant('value', { hash: newStateHash, versions }),
              commitRevision,
            );
            await wakeWorkspace(storage, repo, ws);
            return { kind: 'committed', commitHash, stateHash: newStateHash };
          } catch (err) {
            if (!(err instanceof DatasetRefConflictError)) throw err;
            if (opts.signal?.aborted) return { kind: 'failed', exitCode: -1, stderr: 'aborted' };
            const budgetSpent = hardDeadline !== undefined && Date.now() >= hardDeadline;
            if ((opts.maxAttempts !== undefined && attempt >= opts.maxAttempts) || Date.now() >= deadline || budgetSpent) {
              return { kind: 'conflict', attempts: attempt };
            }
            // Attempt zero-rerun rebase ONLY for sparse `mutation.patch()` on a composite record
            // when all touched solution sources are unchanged under the new head.
            if (
              mutObj.form.type === 'patch'
              && write.state.kind === 'composite'
              && write.baseState !== undefined
              && write.delta !== undefined
              && write.deltaResult !== undefined
            ) {
              sparsePatchChecked ??= isSparsePatchArg(resolved.type, args[0]);
              if (sparsePatchChecked) {
                const latest = await storage.datasets.readVersioned(repo, ws, resolved.refPath);
                if (latest && latest.ref.type === 'value') {
                  const latestKeyed = keyedCommit(latest.ref.value.versions, resolved.selfKeypath, opts.idempotencyKey);
                  if (latestKeyed !== undefined) {
                    await wakeWorkspace(storage, repo, ws);
                    return { kind: 'committed', commitHash: latestKeyed, stateHash: latest.ref.value.hash };
                  }
                  const latestState = await readRecordState(storage, repo, latest.ref.value.hash);
                  const rebased = latestState.kind === 'composite'
                    ? await tryRebaseCompositePatch(
                      storage, runner, repo, resolved, write.baseState, write.state, write.delta, write.deltaResult, latestState, run, hardDeadline,
                    )
                    : null;
                  if (rebased !== null) {
                    if ('failure' in rebased) return rebased.failure;
                    if (opts.signal?.aborted) return { kind: 'failed', exitCode: -1, stderr: 'aborted' };
                    if (Date.now() >= deadline || (hardDeadline !== undefined && Date.now() >= hardDeadline)) {
                      return { kind: 'conflict', attempts: attempt };
                    }
                    await new Promise((resolve) => setTimeout(resolve, casBackoffMs(attempt)));
                    if (opts.signal?.aborted) return { kind: 'failed', exitCode: -1, stderr: 'aborted' };
                    if (Date.now() >= deadline || (hardDeadline !== undefined && Date.now() >= hardDeadline)) {
                      return { kind: 'conflict', attempts: attempt };
                    }
                    attempt++;
                    commitRefValue = latest.ref.value;
                    commitRevision = latest.revision;
                    commitState = rebased.state;
                    commitUnstored = rebased.unstored;
                    continue;
                  }
                  if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
                    return { kind: 'conflict', attempts: attempt };
                  }
                }
              }
            }
            await new Promise((resolve) => setTimeout(resolve, casBackoffMs(attempt)));
            break;
          }
        }
      }
    } finally {
      // The program's objects are stored, or have failed, before it returns
      await program?.catch(() => undefined);
    }
  }, opts.tasksLock);
}

/**
 * The version vector a record's next commit carries.
 *
 * @remarks
 * A `$`-prefixed slot is reserved bookkeeping whose owner is whichever writer
 * set it — the last idempotency key and the commit it answers, and the
 * applied-schema frontier deploy keeps, with when each step was applied — so a
 * commit that does not own one **carries it forward verbatim**.
 * That is not automatic and it fails silently when it is missed: every commit
 * path builds its vector fresh, so a path that forgets erases the slot, and
 * the writer that set it reads the record afterwards as one that never had it.
 *
 * The self-entry is always rewritten to the new commit, which is what makes
 * change detection commit-granular rather than state-granular.
 *
 * The requests the record remembers before its last are every commit's to
 * say, since their slot is written under the head it stands at
 * ({@link rememberedRequests}): a commit that changes no row a retry could
 * apply twice carries them, which is the default; one that commits a mutation
 * gives them with the request the ref named last among them; one that cuts
 * their commits from the chain, or holds their writes in another type, gives
 * them answered by itself; and one that drops their writes gives none.
 *
 * @param previous - the vector on the ref being replaced
 * @param selfKeypath - the record's own keypath
 * @param commitHash - the commit this write appends
 * @param owned - reserved slots this writer owns: a value writes it, `undefined`
 *   drops it
 * @param remembered - the keyed requests the record remembers before its last
 *   once this commit is its head, newest first: those the ref being replaced
 *   remembers, unless given
 * @returns the vector to write
 */
/** @internal */
export function nextVersions(
  previous: ReadonlyMap<string, string> | undefined,
  selfKeypath: string,
  commitHash: string,
  owned: Record<string, string | undefined> = {},
  remembered: readonly RememberedRequest[] = rememberedRequests(previous, selfKeypath),
): Map<string, string> {
  const versions = new Map<string, string>();
  for (const [slot, value] of previous ?? []) {
    if (slot.startsWith('$') && slot !== IDEM_LOG_SLOT && !(slot in owned)) versions.set(slot, value);
  }
  versions.set(selfKeypath, commitHash);
  for (const [slot, value] of Object.entries(owned)) {
    if (value !== undefined) versions.set(slot, value);
  }
  const log = rememberedSlot(commitHash, remembered);
  if (log !== undefined) versions.set(IDEM_LOG_SLOT, log);
  return versions;
}

/** A program's run that did not succeed: the mutation's outcome, and whether
 *  the stderr it returns is the tail of a longer log, cut at the run's log
 *  limit. */
interface UnitFailure {
  failure: MutationOutcome;
  stderrCut?: boolean;
}

/** Checks whether a `mutation.patch()` argument is a sparse `'patch'` variant
 *  arm (which never inspects external rows) rather than `'replace'`. */
function isSparsePatchArg(recordType: EastTypeValue, arg: Uint8Array | undefined): boolean {
  if (arg === undefined || arg.byteLength > PATCH_DELTA_MAX_BYTES) return false;
  try {
    const logical = readBeast2LogicalBytes(arg, { maxTypeSectionBytes: PATCH_DELTA_MAX_TYPE_SECTION_BYTES });
    if (logical > PATCH_DELTA_MAX_BYTES) return false;
    const decoded = decodeBeast2For(PatchType(recordType), {
      limits: {
        maxTypeSectionBytes: PATCH_DELTA_MAX_TYPE_SECTION_BYTES,
        maxEntries: PATCH_DELTA_MAX_ENTRIES,
        maxTotalEntries: PATCH_DELTA_MAX_ENTRIES,
        backReferences: true,
      },
    })(arg);
    return isVariant(decoded) && decoded.type === 'patch';
  } catch {
    return false;
  }
}

/**
 * Attempts a zero-rerun CAS rebase for a sparse composite `mutation.patch()`
 * when a concurrent external load moved `latest.primary` without touching any
 * solution source modified by this patch.
 *
 * Returns `null` when any touched solution source or index declaration moved
 * (requiring a normal CAS retry).
 */
async function tryRebaseCompositePatch(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  resolved: ResolvedRecord,
  baseState: CompositeRecordStateRefs,
  computedState: CompositeRecordStateRefs,
  deltaHash: string,
  deltaResult: CompositeDeltaResult,
  latestState: CompositeRecordStateRefs,
  run: RunContext,
  hardDeadline?: number,
): Promise<{ readonly state: CompositeRecordStateRefs; readonly unstored?: readonly NamedObject[] } | UnitFailure | null> {
  // Index schemas must still match declared package.
  if (latestState.indexes.size !== resolved.indexes.size) return null;
  for (const [name, hash] of resolved.indexes) {
    if (latestState.indexes.get(name)?.index !== hash) return null;
  }
  // Every touched solution source must still be at `baseState`'s manifest.
  for (const src of deltaResult.sources.keys()) {
    if (latestState.sources.get(src) !== baseState.sources.get(src)) return null;
  }
  for (const [idxName, idxDelta] of deltaResult.indexes) {
    const baseIdx = baseState.indexes.get(idxName);
    const latestIdx = latestState.indexes.get(idxName);
    if (baseIdx === undefined || latestIdx === undefined) return null;
    for (const src of idxDelta.sources.keys()) {
      if (latestIdx.sources.get(src) !== baseIdx.sources.get(src)) return null;
    }
  }

  // Re-splice primary over `latestState.sources` with our touched solution
  // sources overlaid: named here, and stored with the commit that names it.
  const rebasedSources = new Map(latestState.sources);
  for (const [src, hash] of deltaResult.sources) rebasedSources.set(src, hash);
  const rebasedSplice = deltaResult.sources.size === 0
    ? null
    : await primarySplice(storage, repo, rebasedSources, resolved.type);
  const rebasedPrimary = rebasedSplice?.hash ?? latestState.primary;

  // Overlay per-source index manifests; for summary indexes whose `merged` moved
  // concurrently (e.g. external load landed), apply our small net summary delta
  // onto `latestState`'s `merged` (falling back to Stage 3 merge on overflow/underflow).
  const rebasedIndexes = new Map<string, CompositeRecordIndexState>(
    [...latestState.indexes].map(([name, entry]) => [name, { ...entry, sources: new Map(entry.sources) }]),
  );
  const movedSummaries = new Map<string, string>();
  for (const [idxName, idxDelta] of deltaResult.indexes) {
    const target = rebasedIndexes.get(idxName)!;
    for (const [src, hash] of idxDelta.sources) target.sources.set(src, hash);
    if (target.merged.type === 'some') {
      const baseMerged = baseState.indexes.get(idxName)!.merged;
      if (baseMerged.type === 'some' && baseMerged.value === target.merged.value) {
        // Sibling sources did not touch this summary's merged manifest: reuse directly.
        rebasedIndexes.set(idxName, { ...target, merged: computedState.indexes.get(idxName)!.merged });
      } else {
        movedSummaries.set(idxName, target.merged.value);
      }
    }
  }

  if (movedSummaries.size > 0) {
    let rebasedMerged: Map<string, string> | null = null;
    try {
      rebasedMerged = await applyCompositeSummaryMergedDelta(storage, repo, movedSummaries, deltaHash);
    } catch (err) {
      if (!(err instanceof SummaryIntegrityError)) throw err;
    }
    if (rebasedMerged !== null) {
      for (const [idxName, hash] of rebasedMerged) {
        const entry = rebasedIndexes.get(idxName)!;
        rebasedIndexes.set(idxName, { ...entry, merged: some(hash) });
      }
    } else {
      for (const idxName of movedSummaries.keys()) {
        const entry = rebasedIndexes.get(idxName)!;
        const indexObj = decodeRecordIndexObject(await storage.objects.read(repo, entry.index));
        let mergeSignal = run.signal;
        let deadlineCtrl: AbortController | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const onOuterAbort = (): void => { deadlineCtrl?.abort(); };
        if (hardDeadline !== undefined) {
          const remaining = hardDeadline - Date.now();
          if (remaining <= 0) return null;
          deadlineCtrl = new AbortController();
          if (run.signal?.aborted) return { failure: { kind: 'failed', exitCode: -1, stderr: 'aborted' } };
          run.signal?.addEventListener('abort', onOuterAbort, { once: true });
          timer = setTimeout(() => deadlineCtrl!.abort(), remaining);
          mergeSignal = deadlineCtrl.signal;
        }
        try {
          const merged = await mergeSummaryManifests(storage, runner, repo, indexObj, entry.sources, {
            ...(mergeSignal !== undefined && { signal: mergeSignal }),
            ...(run.verbose !== undefined && { verbose: run.verbose }),
          });
          if ('handedBack' in merged) {
            return { failure: { kind: 'failed', exitCode: -1, stderr: `summary merge handed back: ${merged.handedBack}` } };
          }
          if ('cancelled' in merged) {
            if (deadlineCtrl?.signal.aborted && !run.signal?.aborted) return null;
            return {
              failure: {
                kind: 'failed',
                exitCode: -1,
                stderr: 'aborted',
                ...(merged.taskHash !== undefined && { taskHash: merged.taskHash }),
                ...(merged.inputsHash !== undefined && { inputsHash: merged.inputsHash }),
                ...(merged.executionId !== undefined && { executionId: merged.executionId }),
              },
            };
          }
          if ('failure' in merged) {
            // If aborted solely because `hardDeadline` expired, let `recordMutate` return `conflict`.
            if (deadlineCtrl?.signal.aborted && !run.signal?.aborted) return null;
            return { failure: merged.failure };
          }
          rebasedIndexes.set(idxName, { ...entry, merged: some(merged.merged) });
        } finally {
          if (timer !== undefined) clearTimeout(timer);
          run.signal?.removeEventListener('abort', onOuterAbort);
        }
      }
    }
  }

  return {
    state: {
      kind: 'composite',
      primary: rebasedPrimary,
      sources: rebasedSources,
      indexes: rebasedIndexes,
    },
    ...(rebasedSplice !== null && { unstored: rebasedSplice.objects }),
  };
}

/** What a write produced: the next state refs, or why it did not. */
type MutationWrite =
  | {
    state: RecordStateRefs;
    delta?: string;
    baseState?: CompositeRecordStateRefs;
    deltaResult?: CompositeDeltaResult;
    /** Objects the state names that are not stored yet, each named by its
     *  content's hash: a composite record's spliced primary. Whoever takes the
     *  state stores them before anything names it: a Save in its commit's
     *  batch ({@link storeCommit}), a draft as it answers. */
    unstored?: readonly NamedObject[];
  }
  | UnitFailure
  /** A delta op disagreed with the state it landed on — the key is in the text. */
  | { conflictDetail: string };

/** How a program's run is bounded: the limits, and the caller's cancellation
 *  and verbosity. */
interface RunContext {
  limits: RecordMutateLimits;
  signal?: AbortSignal;
  verbose?: boolean;
}

/**
 * The whole-state protocol: run the reducer, take its result as the new
 * state.
 *
 * @remarks
 * What a record whose collection has no delta addressed by key does — a
 * struct, a scalar or an Array, where "what changed" is the whole value — its
 * mutation object naming no program. The reducer runs as a unit whose output
 * is the new state, taken into the store through its door. No such record has
 * an index: only a Dict record declares one, and every Dict record's mutation
 * writes a delta. It is O(state) per write, which is the cost the delta exists
 * to remove.
 *
 * `program` is the run's task object and arguments, stored, when the caller
 * stored them already ({@link storeProgram}).
 */
async function writeWholeState(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  mutObj: MutationObject,
  state: RecordStateRefs,
  args: Uint8Array[],
  run: RunContext,
  program: Promise<string[]> | undefined,
): Promise<MutationWrite> {
  if (state.kind === 'composite') {
    return { failure: { kind: 'invalid', message: 'composite records do not support whole-state mutations' } };
  }
  const [taskHash, ...argHashes] = await (program ?? storeProgram(storage, repo, mutObj, args));
  const ran = await runUnit(storage, runner, repo, taskHash!, [state.primary, ...argHashes], run);
  if ('failure' in ran) return ran;
  return { state: { kind: 'plain', primary: ran.output, indexes: state.indexes } };
}

/**
 * Verifies that a record's stored state holds the exact index set declared by
 * the deployed package (no missing indexes, no stale index definitions, and no
 * leftover dropped indexes), closing the window where a crashed deploy between
 * `commitDeployRecords` and `commitDeployIndexes` could otherwise commit
 * unindexed or drifted writes.
 */
/** @internal */
export function assertRecordIndexesMatch(
  recordName: string,
  declared: ReadonlyMap<string, string>,
  held: ReadonlyMap<string, { readonly index: string }>,
): void {
  for (const [name, indexHash] of declared) {
    const entry = held.get(name);
    if (entry === undefined) {
      throw new Error(
        `record '${recordName}' is missing deployed index '${name}' in its stored state — redeploy or run 'e3 reindex'`,
      );
    }
    if (entry.index !== indexHash) {
      throw new Error(
        `record '${recordName}' index '${name}' does not match the deployed package declaration — redeploy or run 'e3 reindex'`,
      );
    }
  }
  for (const name of held.keys()) {
    if (!declared.has(name)) {
      throw new Error(
        `record '${recordName}' stored state still carries dropped index '${name}' — redeploy or run 'e3 reindex'`,
      );
    }
  }
}

/**
 * The delta protocol: run the mutation's program and apply what it emits, in
 * one launch where the runner has one for it ({@link runMutation}). A patch of
 * a record with no index is its own delta: it runs no program, and is applied
 * here.
 */
async function writeDelta(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  mutObj: MutationObject,
  state: RecordStateRefs,
  args: Uint8Array[],
  run: RunContext,
  program: Promise<string[]> | undefined,
  ownDelta: boolean,
  solutionSources?: ReadonlySet<string>,
  declaredType?: EastTypeValue,
): Promise<MutationWrite> {
  if (state.kind === 'composite') {
    const allowed = solutionSources ?? new Set(state.sources.keys());
    const patch = ownDelta && state.indexes.size === 0 && args[0] !== undefined && solutionSources !== undefined
      ? await patchDelta(storage, repo, state.primary, args[0], solutionSources)
      : null;
    if (patch !== null && 'refused' in patch) {
      return { failure: { kind: 'invalid', message: patch.refused } };
    }
    let deltaHash: string;
    let deltaResult: CompositeDeltaResult;
    try {
      if (patch !== null) {
        [deltaResult, deltaHash] = await bothSettled(
          applyCompositeDeltaEntries(storage, repo, state, heldEntries(patch), allowed),
          storeDelta(storage, repo, patch),
        );
      } else {
        const [taskHash, ...argHashes] = await (program ?? storeProgram(storage, repo, mutObj, args));
        const ran = await runMutation(storage, runner, repo, taskHash!, [state.primary, ...argHashes], { kind: 'composite', state, allowed }, run);
        if ('failure' in ran) return ran;
        deltaHash = ran.delta;
        deltaResult = ran.written.result;
      }
    } catch (err) {
      if (err instanceof ExternalSourceWriteError) return { failure: { kind: 'invalid', message: err.message } };
      if (err instanceof DeltaConflictError) return { conflictDetail: err.message };
      if (err instanceof SummaryIntegrityError) return { failure: { kind: 'failed', exitCode: -1, stderr: err.message } };
      throw err;
    }

    const nextSources = new Map(state.sources);
    for (const [src, hash] of deltaResult.sources) nextSources.set(src, hash);
    // The spliced primary is named here and stored by whoever takes the state,
    // with what names it: a write of its own was a round trip more
    const splice = deltaResult.sources.size === 0
      ? null
      : await primarySplice(storage, repo, nextSources, declaredType);
    const nextPrimary = splice?.hash ?? state.primary;
    const nextIndexes = new Map<string, CompositeRecordIndexState>(
      [...state.indexes].map(([name, entry]) => [name, { ...entry, sources: new Map(entry.sources) }]),
    );
    for (const [idxName, idxDelta] of deltaResult.indexes) {
      const target = nextIndexes.get(idxName)!;
      for (const [src, hash] of idxDelta.sources) target.sources.set(src, hash);
      if (idxDelta.merged !== undefined) {
        nextIndexes.set(idxName, { ...target, merged: some(idxDelta.merged) });
      }
    }
    return {
      state: { kind: 'composite', primary: nextPrimary, sources: nextSources, indexes: nextIndexes },
      delta: deltaHash,
      baseState: state,
      deltaResult,
      ...(splice !== null && { unstored: splice.objects }),
    };
  }

  const targets = new Map<string, string>([['primary', state.primary]]);
  for (const [name, entry] of state.indexes) targets.set(name, entry.manifest);

  // Require BOTH the package declaration (ownDelta: resolved.indexes.size === 0)
  // AND the stored state to have zero indexes before bypassing the mutation
  // program, so a crashed deploy between commitDeployRecords and
  // commitDeployIndexes cannot commit unindexed patches.
  const patch = ownDelta && state.indexes.size === 0 && args[0] !== undefined
    ? await patchDelta(storage, repo, state.primary, args[0])
    : null;
  if (patch !== null && 'refused' in patch) {
    return { failure: { kind: 'invalid', message: patch.refused } };
  }

  // A program that found the write stale says so in the delta's first entry,
  // as the apply says so of an op that disagrees with the state: a caller
  // retries a conflict and gives up on a failure, so the two doors agree on
  // which a stale write is.
  let deltaHash: string;
  let written: Map<string, string>;
  try {
    if (patch !== null) {
      // The client's patch is the delta, held here: it is applied from the
      // entries in hand while it is stored, and never read back
      [written, deltaHash] = await bothSettled(
        applyDeltaEntries(storage, repo, targets, heldEntries(patch)),
        storeDelta(storage, repo, patch),
      );
    } else {
      const [taskHash, ...argHashes] = await (program ?? storeProgram(storage, repo, mutObj, args));
      const ran = await runMutation(storage, runner, repo, taskHash!, [state.primary, ...argHashes], { kind: 'plain', targets }, run);
      if ('failure' in ran) return ran;
      deltaHash = ran.delta;
      written = ran.written.targets;
    }
  } catch (err) {
    if (err instanceof ExternalSourceWriteError) return { failure: { kind: 'invalid', message: err.message } };
    if (err instanceof DeltaConflictError) return { conflictDetail: err.message };
    // A summary that disagrees with its record (#1039) is no stale write, so no
    // retry answers it: the write fails, saying which total and how to rebuild it.
    if (err instanceof SummaryIntegrityError) return { failure: { kind: 'failed', exitCode: -1, stderr: err.message } };
    throw err;
  }

  const indexes = new Map(state.indexes);
  for (const [name, manifest] of written) {
    if (name === 'primary') continue;
    indexes.set(name, { manifest, index: state.indexes.get(name)!.index });
  }
  return {
    state: { kind: 'plain', primary: written.get('primary') ?? state.primary, indexes },
    delta: deltaHash,
  };
}

/** A delta held in memory: its type and its entries, keyed as the delta
 *  object keys them, and the `primary` ops it is made of, in key order. */
interface HeldDelta {
  type: EastType;
  entries: SortedMap<unknown, unknown>;
  ops: SortedMap<unknown, unknown>;
}

/** A held delta's entries, as the apply takes them. */
function* heldEntries(delta: HeldDelta): Generator<DeltaEntry> {
  for (const [key, op] of delta.ops) yield { target: 'primary', key, op };
}

/** Stores a held delta, which the commit names: its segments in batches, then
 *  its manifest. */
async function storeDelta(storage: StorageBackend, repo: string, delta: HeldDelta): Promise<string> {
  return storage.objects.write(repo,
    await encodeDatasetBlob(delta.type, delta.entries, (objects) => storage.objects.writeMany(repo, objects)));
}

/**
 * Two calls' results, once both have settled, so neither runs on after its
 * caller returns.
 *
 * @throws The first call's failure, else the second's.
 */
async function bothSettled<A, B>(first: Promise<A>, second: Promise<B>): Promise<[A, B]> {
  const [a, b] = await Promise.allSettled([first, second]);
  if (a.status === 'rejected') throw a.reason;
  if (b.status === 'rejected') throw b.reason;
  return [a.value, b.value];
}

/**
 * The delta a client's patch already is, held — or `null` when the patch is
 * not one this can read without running the program.
 *
 * @remarks
 * A `patch` arm of `PatchType(State)` IS the delta's `primary` arm: the same
 * keys, the same ops, the same conflict semantics. Only a `replace` arm needs
 * the program, which checks its `before` against the state before turning it
 * into per-key ops.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param primary - CollectionManifest hash of the record's own collection
 * @param patchBytes - the client's encoded `PatchType(State)`
 * @returns the delta, or `null`
 */
async function patchDelta(
  storage: StorageBackend,
  repo: string,
  primary: string,
  patchBytes: Uint8Array,
  solutionSources?: ReadonlySet<string>,
): Promise<HeldDelta | { refused: string } | null> {
  if (patchBytes.byteLength > PATCH_DELTA_MAX_BYTES) {
    return { refused: `patch argument is ${patchBytes.byteLength} bytes, exceeding the ${PATCH_DELTA_MAX_BYTES} byte limit` };
  }
  try {
    const logical = readBeast2LogicalBytes(patchBytes, { maxTypeSectionBytes: PATCH_DELTA_MAX_TYPE_SECTION_BYTES });
    if (logical > PATCH_DELTA_MAX_BYTES) {
      return { refused: `patch argument inflates to ${logical} bytes, exceeding the ${PATCH_DELTA_MAX_BYTES} byte limit` };
    }
  } catch (err) {
    if (err instanceof Beast2LimitError) return { refused: err.message };
    return null;
  }
  const manifest = await readManifest(storage, repo, primary);
  if (manifest === null) return null;
  // The state's own type, not the package's: a patch applies to what is
  // stored, and a manifest carries the type it was written under.
  const primaryType = fromEastTypeValue(manifest.type);
  if (primaryType.type !== 'Dict' && primaryType.type !== 'Set') return null;
  const keyType: EastType = primaryType.key;
  let patch: unknown;
  try {
    patch = decodeBeast2For(PatchType(manifest.type), {
      limits: {
        maxTypeSectionBytes: PATCH_DELTA_MAX_TYPE_SECTION_BYTES,
        maxEntries: PATCH_DELTA_MAX_ENTRIES,
        maxTotalEntries: PATCH_DELTA_MAX_ENTRIES,
        backReferences: true,
      },
    })(patchBytes);
  } catch (err) {
    if (err instanceof Beast2LimitError) return { refused: err.message };
    return null; // not a patch of this state — let the program refuse it by name
  }
  if (!isVariant(patch) || patch.type !== 'patch') return null;
  // The `patch` arm: each touched key's op.
  const patched: SortedMap<unknown, unknown> = patch.value;
  // Allow legitimate client container sharing (e.g. publishing a page whose
  // draft and live fields share the same value), while refusing back-reference
  // DAGs whose un-aliased tree expansion exceeds our entry, node, or byte cap.
  const expansionRefusal = checkExpandedPatchBudget(patched);
  if (expansionRefusal !== null) return { refused: expansionRefusal };

  if (solutionSources !== undefined) {
    for (const [key] of patched) {
      if (!isVariant(key)) return { refused: 'composite record patch key is not a Variant' };
      if (!solutionSources.has(key.type)) {
        return { refused: `cannot mutate external source '${key.type}'` };
      }
    }
  }

  const deltaTargets: DeltaTarget[] = [{ name: 'primary', keyType, collectionType: primaryType }];
  const deltaType = mutationDeltaType(deltaTargets, solutionSources !== undefined ? { externalRefusal: true } : undefined);
  const entries = new SortedMap<unknown, unknown>(undefined, compareFor(toEastTypeValue(deltaType.key)));
  // One target's ops, in the order its keys take in the delta
  const ops = new SortedMap<unknown, unknown>(undefined, compareFor(toEastTypeValue(keyType)));
  for (const [key, op] of patched) {
    entries.set(variant('primary', key), variant('primary', op));
    ops.set(key, op);
  }
  return { type: deltaType, entries, ops };
}

/**
 * A mutation call's arguments as the one object a commit names them by: the
 * tuple a kept call names a draft's arguments by too, so a draft's are stored
 * as a Save of it would record them.
 *
 * @param args - The arguments, each as beast2
 * @returns The tuple's bytes
 *
 * @example
 * ```ts
 * const tuple = encodeMutationArgs([encodeBeast2For(StringType)('j2'), encodeBeast2For(StringType)('P1')]);
 * const hash = await storage.objects.write(repo, tuple);
 * ```
 */
export function encodeMutationArgs(args: readonly Uint8Array[]): Uint8Array {
  return encodeArgsTuple([...args]);
}

/**
 * A mutation call's arguments, read back from the one object a commit, or a
 * kept call's draft, names them by ({@link encodeMutationArgs}).
 *
 * @param tuple - The tuple's bytes
 * @returns The arguments, each as beast2, in order
 * @throws {Error} When the bytes are no tuple of arguments
 *
 * @example
 * ```ts
 * const args = decodeMutationArgs(await storage.objects.read(repo, draft.args.value));
 * ```
 */
export function decodeMutationArgs(tuple: Uint8Array): Uint8Array[] {
  return decodeBoundedArgsTuple(tuple);
}

/**
 * The state a record holds and the commit it stands at, by one read of its
 * ref: what a call's drafts of the record are laid over, and the commit the
 * call's result names.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param recordName - The record's name, as a refusal names it
 * @param record - The record, as {@link resolveRecord} finds it
 * @returns The state's hash and its head commit's, or why no draft is laid
 *   over the record (`invalid`): it holds no state yet, as a Save of it is
 *   refused, or its ref names no commit
 *
 * @example
 * ```ts
 * const record = await resolveRecord(storage, repo, 'production', 'jobs');
 * const head = await recordHead(storage, repo, 'production', 'jobs', record!);
 * if ('invalid' in head) throw new Error(head.invalid);
 * // head.state is laid over; head.commit is what the call's result names
 * ```
 */
export async function recordHead(
  storage: StorageBackend,
  repo: string,
  ws: string,
  recordName: string,
  record: Pick<ResolvedRecord, 'refPath' | 'selfKeypath'>,
): Promise<{ state: string; commit: string } | { invalid: string }> {
  const existing = await storage.datasets.readVersioned(repo, ws, record.refPath);
  if (!existing || existing.ref.type !== 'value') return { invalid: noStateYetMessage(recordName) };
  const commit = existing.ref.value.versions.get(record.selfKeypath);
  if (commit === undefined) {
    return { invalid: `record '${recordName}' names no commit its state stands at: no write of the record's own stored it` };
  }
  return { state: existing.ref.value.hash, commit };
}

/**
 * Checks a draft of a record before anything runs: as a Save of the record
 * checks its mutation ({@link resolveMutation}), and by its arguments' types
 * beside, each of which must be the type the mutation declares.
 *
 * @remarks
 * A Save hands its arguments to the mutation's program, whose runner refuses
 * one of another type as it reads it, and the Save fails. A draft is checked
 * here instead, by each argument's beast2 header, so a call whose draft could
 * never be laid is refused as it starts, and nothing runs. The type must be
 * the declared one exactly, by structure, as a dataset written through any
 * door must be its declared type's.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param record - The record's declarations, as {@link resolveRecord} finds them
 * @param recordName - The record's name, as a refusal names it
 * @param mutationName - The mutation's name
 * @param args - The draft's arguments, each as beast2
 * @returns The hash of the mutation's object, or why the draft is refused
 *   (`invalid`)
 *
 * @example
 * ```ts
 * const record = await resolveRecord(storage, repo, 'production', 'jobs');
 * const checked = await recordDraftMutation(storage, repo, record!, 'jobs', 'move', [jobId, pressId]);
 * if ('invalid' in checked) throw new Error(checked.invalid); // e.g. an unknown mutation, or an argument of another type
 * ```
 */
export async function recordDraftMutation(
  storage: StorageBackend,
  repo: string,
  record: Pick<ResolvedRecord, 'mutations' | 'indexes'> & { readonly sources?: ResolvedRecord['sources'] },
  recordName: string,
  mutationName: string,
  args: readonly Uint8Array[],
): Promise<{ mutation: string } | { invalid: string }> {
  if (record.sources !== undefined && record.sources.size > 0) {
    const hasWritable = [...record.sources.values()].some((src) => src.kind.type === 'mutations');
    if (!hasWritable) {
      return { invalid: `record '${recordName}' declares no solution sources writable by mutations` };
    }
  }
  const checked = await resolveMutation(storage, repo, record, recordName, mutationName, args.length);
  if ('invalid' in checked) return checked;
  for (const [i, arg] of args.entries()) {
    const declared = checked.mutation.argTypes[i]!;
    if (arg.byteLength > PATCH_DELTA_MAX_BYTES) {
      return { invalid: `argument ${i + 1} of mutation '${mutationName}' is ${arg.byteLength} bytes, exceeding the ${PATCH_DELTA_MAX_BYTES} byte limit` };
    }
    let held: EastTypeValue;
    try {
      const logical = readBeast2LogicalBytes(arg, { maxTypeSectionBytes: PATCH_DELTA_MAX_TYPE_SECTION_BYTES });
      if (logical > PATCH_DELTA_MAX_BYTES) {
        return { invalid: `argument ${i + 1} of mutation '${mutationName}' inflates to ${logical} bytes, exceeding the ${PATCH_DELTA_MAX_BYTES} byte limit` };
      }
      held = readBeast2Type(arg, { maxTypeSectionBytes: PATCH_DELTA_MAX_TYPE_SECTION_BYTES });
    } catch (err) {
      return { invalid: `argument ${i + 1} of mutation '${mutationName}' is not beast2: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (!isTypeValueStructurallyEqual(held, declared)) {
      return {
        invalid: `argument ${i + 1} of mutation '${mutationName}' holds ${printTypeValueSummary(held, 2, 8)}, ` +
          `and the mutation takes ${printTypeValueSummary(declared, 2, 8)}`,
      };
    }
  }
  return { mutation: checked.hash };
}

/**
 * How laying a draft over a record's state came out ({@link recordLayDraft}).
 */
export type RecordDraftLaid =
  /** The state the draft leaves: the record's primary and every index. */
  | { kind: 'laid'; state: RecordStateRefs }
  /** The draft is invalid against the record (for example, attempting to mutate
   *  an external source of a composite record). */
  | { kind: 'invalid'; message: string }
  /** The mutation's program failed. `stderrTruncated` says whether `stderr`
   *  is the tail of a longer log, cut at the run's log limit. */
  | { kind: 'failed'; exitCode: number; stderr: string; stderrTruncated: boolean }
  /** The mutation's program was still running when its time ended. */
  | { kind: 'timed_out'; stderr: string; stderrTruncated: boolean }
  /** A write disagreed with the state it was laid over: `detail` is the
   *  refusal's words, as a Save's conflict carries them. */
  | { kind: 'conflict'; detail: string }
  /** The caller's signal stopped the laying. */
  | { kind: 'aborted' };

/**
 * Lays one draft over a record's state: a Save's first half, and none of its
 * second.
 *
 * @remarks
 * The mutation's write runs over the state exactly as a Save runs it
 * ({@link recordMutate}): a whole-state write runs the reducer, a delta write
 * runs the mutation's program and applies what it emits to the primary and to
 * every index, and a patch of a record with no index runs no program at all.
 * So the state it answers is the one the Save would have left, every index
 * holding the draft. No commit is stored, no ref is read and none is moved:
 * the objects written are named by nothing until the caller names them, so the
 * caller holds the repository's running work until it does
 * (`withRunningWork`). The record, its history and what reads it stay as they
 * were for every reader. The program's run is an execution as a Save's is:
 * recorded, logged, and served from the execution cache when it ran before
 * over the same state and arguments, its output kept as long as the
 * repository's execution history keeps it.
 *
 * A draft races no other write, since it moves nothing, so it is never run
 * again: the one conflict it can meet is a write that disagrees with the state
 * it is laid over.
 *
 * @param storage - Storage backend
 * @param runner - Task runner the mutation's program runs on
 * @param repo - Repository identifier
 * @param state - The state the draft is laid over: the record's, or the one
 *   the draft before it left
 * @param draft - The hash of the mutation's object, as
 *   {@link recordDraftMutation} checked it, and its arguments, each as beast2
 * @param run - How long the program may run and how much of a failure's
 *   stderr is returned, with the caller's cancellation and verbosity
 * @returns The state the draft leaves, or how the draft ended otherwise
 * @throws {Error} When an object the draft names cannot be read
 *
 * @example
 * ```ts
 * const state = await readRecordState(storage, repo, head.state);
 * const laid = await recordLayDraft(storage, runner, repo, state, { mutation: checked.mutation, args: [jobId, pressId] },
 *   { timeoutMs: 60_000, maxLogBytes: 64 * 1024 });
 * if (laid.kind === 'laid') await writeRecordState(storage, repo, laid.state); // still named by nothing
 * ```
 */
export async function recordLayDraft(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  state: RecordStateRefs,
  draft: { readonly mutation: string; readonly args: readonly Uint8Array[] },
  run: {
    timeoutMs: number;
    maxLogBytes: number;
    signal?: AbortSignal;
    verbose?: boolean;
    /** Declared index table of the record, when known, to verify `state.indexes` matches before applying. */
    declaredIndexes?: ReadonlyMap<string, string>;
    /** Declared solution source names for a composite record, when known. When
     *  omitted on a composite record, the 0-index `ownDelta` shortcut is skipped
     *  so the compiled mutation program always enforces external-source refusal. */
    solutionSources?: ReadonlySet<string>;
    /** Declared record type, when known, checked by composite primary splicing. */
    declaredType?: EastTypeValue;
  },
): Promise<RecordDraftLaid> {
  if (run.signal?.aborted) return { kind: 'aborted' };
  if (run.declaredIndexes !== undefined) {
    assertRecordIndexesMatch('draft', run.declaredIndexes, state.indexes);
  }
  const mutObj = await keptObject(storage, repo, draft.mutation, decodeMutationObject);
  const args = [...draft.args];
  const context: RunContext = {
    limits: { timeoutMs: run.timeoutMs, maxLogBytes: run.maxLogBytes },
    ...(run.signal !== undefined && { signal: run.signal }),
    ...(run.verbose !== undefined && { verbose: run.verbose }),
  };
  const ownDelta = mutObj.form.type === 'patch'
    && (run.declaredIndexes !== undefined ? run.declaredIndexes.size === 0 : state.indexes.size === 0)
    && (state.kind !== 'composite' || run.solutionSources !== undefined);
  const write = mutObj.programIr === ''
    ? await writeWholeState(storage, runner, repo, mutObj, state, args, context, undefined)
    : await writeDelta(storage, runner, repo, mutObj, state, args, context, undefined, ownDelta, run.solutionSources, run.declaredType);
  if ('failure' in write) {
    // A run its caller stopped is no failure of the mutation's
    if (run.signal?.aborted) return { kind: 'aborted' };
    const { failure } = write;
    const stderrTruncated = write.stderrCut === true;
    if (failure.kind === 'timed_out') return { kind: 'timed_out', stderr: failure.stderr, stderrTruncated };
    if (failure.kind === 'failed') return { kind: 'failed', exitCode: failure.exitCode, stderr: failure.stderr, stderrTruncated };
    if (failure.kind === 'invalid') return { kind: 'invalid', message: failure.message };
    // A write's run fails, is refused, or runs out of time, and ends no other way
    throw new Error(`a draft's write ended ${failure.kind}, which no write's run does`);
  }
  if ('conflictDetail' in write) return { kind: 'conflict', detail: write.conflictDetail };
  // A draft stores no commit, so what its state names is stored here
  if (write.unstored !== undefined) await storeNamed(storage, repo, write.unstored);
  return { kind: 'laid', state: write.state };
}

/**
 * Build every index of a record over one primary state.
 *
 * @remarks
 * Each index builds as a task split over the primary. Its task object is
 * written from the index object: the build program as the body, on the runner
 * its author chose, over the primary, partitioned with no `by`, into a `dict`
 * output. It runs as any task does, so a build over a primary it has built
 * before is served from the execution cache, and a larger one runs as the
 * engine's pieces and the merges where their outputs overlap. An ordinary
 * index's entry is emitted by one piece, since its `k` is one piece's, so its
 * output takes no merge; a summary's is emitted by every piece holding a row
 * of its key (#1039), and its output names the merge its index object carries,
 * which sums them. e3-core never evaluates the index functions: it runs a
 * program and takes what it emits into the store.
 *
 * @param storage - Storage backend
 * @param runner - Task runner the builds run on
 * @param repo - Repository identifier
 * @param indexes - Index name -> RecordIndexObject hash, from the record object
 * @param primary - CollectionManifest hash of the primary to build over
 * @param opts - Cancellation and verbosity, and what is told of each build as
 *   it starts: the index, and its place among the builds, from 1
 * @returns The built indexes, or the first build's failure
 */
async function buildRecordIndexes(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  indexes: Map<string, string>,
  primary: string,
  opts: { signal?: AbortSignal; verbose?: boolean; onBuild?: (index: string, build: number, builds: number) => void },
): Promise<{ built: Map<string, { manifest: string; index: string }> } | { failure: MutationOutcome }> {
  const built = new Map<string, { manifest: string; index: string }>();
  for (const [name, indexHash] of indexes) {
    opts.onBuild?.(name, built.size + 1, indexes.size);
    const indexObj: RecordIndexObject = decodeRecordIndexObject(await storage.objects.read(repo, indexHash));
    const taskHash = await storage.objects.write(repo, encodeTaskObject({
      kind: TASK_OBJECT_KIND,
      body: variant('east', { program: indexObj.buildIr }),
      runner: indexObj.runner,
      inputs: [{ path: [], index: none, source: none, partition: some(variant('cut', { by: [] })) }],
      // A summary's pieces hold the same keys, and its merge sums them (#1039).
      output: { path: [], kind: variant('dict', { merge: indexObj.form.type === 'summary' ? some(indexObj.form.value.mergeIr) : none }) },
      role: variant('data', null),
      environment: none,
    }));
    const result = await runner.execute(storage, taskHash, [primary], {
      ...(opts.signal !== undefined && { signal: opts.signal }),
      ...(opts.verbose !== undefined && { verbose: opts.verbose }),
      // An index's program is pure: any runtime runs it alike (#1573)
      anyRuntime: true,
    });
    if (result.cancelled) return { failure: { kind: 'failed', exitCode: -1, stderr: 'aborted' } };
    if (result.state === 'failed') {
      return { failure: { kind: 'failed', exitCode: result.exitCode ?? -1, stderr: `building index '${name}': ${result.error ?? `exit code ${result.exitCode}`}` } };
    }
    if (result.state !== 'success' || result.outputHash === undefined) {
      return { failure: { kind: 'invalid', message: `building index '${name}': ${result.error ?? 'the build wrote no output'}` } };
    }
    built.set(name, { manifest: result.outputHash, index: indexHash });
  }
  return { built };
}

/**
 * Builds composite secondary indexes per source over `sources` in parallel,
 * classifying each index strictly by `indexObj.form.type === 'summary'`:
 * - Entry indexes (9 kinds): per-source `sources[s]` manifests, `merged: none`.
 * - Summary indexes (3 kinds: `summary`, `totals`, `_span`): per-source
 *   `sources[s]` manifests plus Stage 3 materialized `merged: some(hash)`.
 */
async function buildCompositeRecordIndexes(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  indexes: ReadonlyMap<string, string>,
  sources: ReadonlyMap<string, string>,
  opts: { signal?: AbortSignal; verbose?: boolean; onBuild?: (index: string, build: number, builds: number) => void },
): Promise<{ built: Map<string, CompositeRecordIndexState> } | { failure: MutationOutcome }> {
  const built = new Map<string, CompositeRecordIndexState>();
  const sourceNames = [...sources.keys()].sort(compareString);
  for (const [name, indexHash] of indexes) {
    opts.onBuild?.(name, built.size + 1, indexes.size);
    const indexObj: RecordIndexObject = decodeRecordIndexObject(await storage.objects.read(repo, indexHash));
    const summary = indexObj.form.type === 'summary';
    const taskHash = await storage.objects.write(repo, encodeTaskObject({
      kind: TASK_OBJECT_KIND,
      body: variant('east', { program: indexObj.buildIr }),
      runner: indexObj.runner,
      inputs: [{ path: [], index: none, source: none, partition: some(variant('cut', { by: [] })) }],
      output: { path: [], kind: variant('dict', { merge: summary ? some(indexObj.form.value.mergeIr) : none }) },
      role: variant('data', null),
      environment: none,
    }));

    const sourceManifests = new Map<string, string>();
    let firstFailure: MutationOutcome | undefined;
    await eachAtMost(sourceNames, OBJECT_CONCURRENCY, async (srcName) => {
      if (firstFailure !== undefined) return;
      const result = await runner.execute(storage, taskHash, [sources.get(srcName)!], {
        ...(opts.signal !== undefined && { signal: opts.signal }),
        ...(opts.verbose !== undefined && { verbose: opts.verbose }),
        anyRuntime: true,
      });
      if (result.cancelled) {
        firstFailure ??= { kind: 'failed', exitCode: -1, stderr: 'aborted' };
        return;
      }
      if (result.state === 'failed') {
        firstFailure ??= {
          kind: 'failed',
          exitCode: result.exitCode ?? -1,
          stderr: `building index '${name}' for source '${srcName}': ${result.error ?? `exit code ${result.exitCode}`}`,
        };
        return;
      }
      if (result.state !== 'success' || result.outputHash === undefined) {
        firstFailure ??= {
          kind: 'invalid',
          message: `building index '${name}' for source '${srcName}': ${result.error ?? 'the build wrote no output'}`,
        };
        return;
      }
      sourceManifests.set(srcName, result.outputHash);
    });
    if (firstFailure !== undefined) return { failure: firstFailure };

    let merged: CompositeRecordIndexState['merged'] = none;
    if (summary) {
      const mergedOutcome = await mergeSummaryManifests(storage, runner, repo, indexObj, sourceManifests, {
        ...(opts.signal !== undefined && { signal: opts.signal }),
        ...(opts.verbose !== undefined && { verbose: opts.verbose }),
      });
      if ('handedBack' in mergedOutcome) {
        return { failure: { kind: 'failed', exitCode: -1, stderr: `summary merge handed back: ${mergedOutcome.handedBack}` } };
      }
      if ('cancelled' in mergedOutcome) {
        return {
          failure: {
            kind: 'failed',
            exitCode: -1,
            stderr: 'aborted',
            ...(mergedOutcome.taskHash !== undefined && { taskHash: mergedOutcome.taskHash }),
            ...(mergedOutcome.inputsHash !== undefined && { inputsHash: mergedOutcome.inputsHash }),
            ...(mergedOutcome.executionId !== undefined && { executionId: mergedOutcome.executionId }),
          },
        };
      }
      if ('failure' in mergedOutcome) return { failure: mergedOutcome.failure };
      merged = some(mergedOutcome.merged);
    }
    built.set(name, { index: indexHash, sources: sourceManifests, merged });
  }
  return { built };
}

/** Whether two source name maps carry the exact same set of source keys. */
function sameSourceKeys(a: ReadonlyMap<string, unknown>, b: ReadonlyMap<string, unknown>): boolean {
  if (a.size !== b.size) return false;
  for (const key of a.keys()) if (!b.has(key)) return false;
  return true;
}

/**
 * What {@link recordReindex} rebuilds, and how it retries.
 *
 * @remarks
 * Of a mutation's options, a reindex takes the ones it honours. It runs no
 * mutation program, so it takes no `limits` and no `budgetMs`: its builds run
 * until they finish or `signal` stops them. It writes no keyed commit, so it
 * takes no `idempotencyKey`, and carries the keys the record remembers
 * forward.
 */
export interface RecordReindexOptions {
  /** Caller identity recorded on the `$reindex` commit. */
  actor: string;
  /** The one index to rebuild; every index the record declares when omitted. */
  index?: string;
  /** Wall-clock budget for CAS retries (default 30s); on expiry returns conflict. */
  maxRetryMs?: number;
  /** Hard cap on CAS attempts (mainly for tests forcing a conflict). */
  maxAttempts?: number;
  /** Cancellation — aborts the index build in flight. */
  signal?: AbortSignal;
  /** Externally-held shared workspace lock; acquired internally when omitted. */
  lock?: LockHandle;
  /** Externally-held shared tasks lock (`TASKS_LOCK`) acquired ahead of `lock`. */
  tasksLock?: LockHandle;
  /** Pass `-v` to each build's runner (known runtimes only) so it prints
   *  timing/perf to stderr. Runtime-only; never affects hashing or caching. */
  verbose?: boolean;
}

/**
 * Rebuild a record's indexes from its primary and commit the result.
 *
 * @remarks
 * An index is derived state, so this is always available and never loses
 * anything: it is the operator's exit when an index function turns out to be
 * wrong (fix the function, redeploy, and the deploy plan rebuilds), and it is
 * what deploy itself runs when a declaration changes. The rebuild appends a
 * `$reindex` commit, so the audit chain records that it happened — the state's
 * primary is untouched, and only the index manifests move.
 *
 * At every commit a maintained index equals the one this writes, byte for
 * byte: content-defined segment boundaries make that a property of the value
 * rather than of the edit history.
 *
 * @param storage - Storage backend
 * @param runner - Task runner for the build programs
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param recordName - The record to reindex
 * @param opts - The actor, one index by name (default: all), and the
 *   retries, cancellation and lock
 * @returns `committed` / `invalid` / a program failure / `conflict`
 * @throws {InvalidNameError} When `ws` is no workspace's name, before a lock
 *   is taken
 * @throws {WorkspaceLockError} When a deploy or a removal holds the workspace
 */
export async function recordReindex(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  ws: string,
  recordName: string,
  opts: RecordReindexOptions,
): Promise<MutationOutcome> {
  const badActor = actorRefusal(opts.actor);
  if (badActor !== null) return { kind: 'invalid', message: badActor };
  return withSharedWorkspaceLock(storage, repo, ws, opts.lock, async () => {
    const resolved = await resolveRecord(storage, repo, ws, recordName);
    if (!resolved) return { kind: 'invalid', message: `record '${recordName}' not found` };
    if (opts.index !== undefined && !resolved.indexes.has(opts.index)) {
      const declared = [...resolved.indexes.keys()];
      return {
        kind: 'invalid',
        message: `record '${recordName}' declares no index '${opts.index}'`
          + (declared.length > 0 ? ` — it has ${declared.join(', ')}` : ''),
      };
    }
    const wanted = opts.index === undefined
      ? resolved.indexes
      : new Map([[opts.index, resolved.indexes.get(opts.index)!]]);

    const deadline = Date.now() + (opts.maxRetryMs ?? DEFAULT_MAX_RETRY_MS);
    for (let attempt = 1; ; attempt++) {
      const existing = await storage.datasets.readVersioned(repo, ws, resolved.refPath);
      if (!existing || existing.ref.type !== 'value') return noStateYet(recordName);
      const state = await readRecordState(storage, repo, existing.ref.value.hash);
      let nextState: RecordStateRefs;
      if (state.kind === 'composite') {
        const outcome = await buildCompositeRecordIndexes(storage, runner, repo, wanted, state.sources, {
          ...(opts.signal !== undefined && { signal: opts.signal }),
          ...(opts.verbose !== undefined && { verbose: opts.verbose }),
        });
        if ('failure' in outcome) return outcome.failure;
        const indexes = opts.index === undefined ? outcome.built : new Map([...state.indexes, ...outcome.built]);
        nextState = { kind: 'composite', primary: state.primary, sources: state.sources, indexes };
      } else {
        const outcome = await buildRecordIndexes(storage, runner, repo, wanted, state.primary, {
          ...(opts.signal !== undefined && { signal: opts.signal }),
          ...(opts.verbose !== undefined && { verbose: opts.verbose }),
        });
        if ('failure' in outcome) return outcome.failure;
        // Rebuilding one index leaves the others where they are; rebuilding all
        // of them replaces the table, so an index the package has dropped goes
        // with it.
        const indexes = opts.index === undefined ? outcome.built : new Map([...state.indexes, ...outcome.built]);
        nextState = { kind: 'plain', primary: state.primary, indexes };
      }
      const prevCommit = existing.ref.value.versions.get(resolved.selfKeypath);
      const { stateHash, commitHash } = await storeCommit(storage, repo, nextState, {
        parent: prevCommit !== undefined ? some(prevCommit) : none,
        mutation: opts.index === undefined ? '$reindex' : `$reindex:${opts.index}`,
        actor: opts.actor,
        at: new Date(),
        delta: none,
      });

      try {
        // A reindex changes no row a retry could apply twice, so it carries
        // the last idempotency key and the commit that key answers, and the
        // requests remembered before it.
        await storage.datasets.writeIf(
          repo, ws, resolved.refPath,
          variant('value', {
            hash: stateHash,
            versions: nextVersions(existing.ref.value.versions, resolved.selfKeypath, commitHash),
          }),
          existing.revision,
        );
        await wakeWorkspace(storage, repo, ws);
        return { kind: 'committed', commitHash, stateHash };
      } catch (err) {
        if (!(err instanceof DatasetRefConflictError)) throw err;
        if ((opts.maxAttempts !== undefined && attempt >= opts.maxAttempts) || Date.now() >= deadline) {
          return { kind: 'conflict', attempts: attempt };
        }
        await new Promise((resolve) => setTimeout(resolve, casBackoffMs(attempt)));
      }
    }
  }, opts.tasksLock);
}

/**
 * What a deploy built for one record's indexes before it wrote anything, for
 * {@link commitDeployIndexes} to commit once the new refs are in place.
 */
export type DeployIndexBuild =
  | {
    /** The record's dataset ref path. */
    path: string;
    /** The state the indexes were built over: the one the deploy writes. */
    state: string;
    /** CollectionManifest hash of the record's primary. */
    primary: string;
    /** Index name -> the manifest it is held in and the index object it was
     *  built under: the table the record's new state names. */
    indexes: Map<string, { manifest: string; index: string }>;
  }
  | {
    /** The record's dataset ref path. */
    path: string;
    /** The state the indexes were built over: the one the deploy writes. */
    state: string;
    /** Composite record state refs to commit (`$composite_record`). */
    composite: CompositeRecordStateRefs;
  };

/**
 * Build the indexes a deploy owes, before it writes anything.
 */
export async function buildDeployIndexes(
  storage: StorageBackend,
  repo: string,
  pkg: { records: Map<string, string>; data?: { structure: Structure } },
  stateOf: (path: string) => string | null | undefined,
  runner?: TaskRunner,
  onPlan?: (plan: RecordIndexPlan) => void,
  planOnly = false,
  onBuild?: (path: string, build: { index: string; build: number; builds: number }) => void,
): Promise<DeployIndexBuild[]> {
  const builds: DeployIndexBuild[] = [];
  for (const recHash of pkg.records.values()) {
    const recObj = decodeRecordObject(await storage.objects.read(repo, recHash));
    if (recObj.sources.size > MAX_COMPOSITE_SOURCES) {
      throw new Error(`record '${recObj.path}' declares ${recObj.sources.size} sources, exceeding the limit of ${MAX_COMPOSITE_SOURCES}`);
    }
    for (const srcName of recObj.sources.keys()) {
      if (!COMPOSITE_SOURCE_NAME.test(srcName)) {
        throw new Error(`record '${recObj.path}' declares invalid composite source name '${srcName}'`);
      }
    }
    const stateHash = stateOf(recObj.path);
    if (stateHash === undefined) continue;
    const isComposite = recObj.sources.size > 0;
    // A state not stored yet — the one a plan's migrations would leave — names
    // no index: every index the package declares is built over it, as the
    // deploy will build them, and none is dropped
    const state = stateHash === null ? null : await readRecordState(storage, repo, stateHash);
    const held: ReadonlyMap<string, { readonly index: string }> = state?.indexes ?? new Map();
    const compositeSourcesAligned = !isComposite
      || (state !== null && state.kind === 'composite' && sameSourceKeys(state.sources, recObj.sources));
    const stateKindOk = state === null || (isComposite ? state.kind === 'composite' : state.kind === 'plain');

    const build = new Map<string, string>();
    for (const [name, indexHash] of recObj.indexes) {
      const heldEntry = held.get(name);
      const indexSourcesOk = !isComposite || state === null || state.kind !== 'composite'
        || (state.indexes.get(name) !== undefined && sameSourceKeys(state.indexes.get(name)!.sources, recObj.sources));
      if (heldEntry?.index !== indexHash || !stateKindOk || !compositeSourcesAligned || !indexSourcesOk) {
        build.set(name, indexHash);
      }
    }
    const dropped = [...held.keys()].filter((name) => !recObj.indexes.has(name));
    if (onPlan !== undefined) {
      for (const name of recObj.indexes.keys()) {
        onPlan({ record: recObj.path, index: name, action: build.has(name) ? variant('build', null) : variant('keep', null) });
      }
      for (const name of dropped) onPlan({ record: recObj.path, index: name, action: variant('drop', null) });
    }
    const needsCompositeRewrap = isComposite && state !== null && !compositeSourcesAligned;
    const needsPlainUnwrap = !isComposite && state !== null && state.kind === 'composite';
    if (planOnly || (build.size === 0 && dropped.length === 0 && !needsCompositeRewrap && !needsPlainUnwrap)) continue;

    if (stateHash === null || state === null) {
      throw new Error(`deploying record '${recObj.path}' must build ${[...build.keys()].join(', ')} over a state the deploy has not stored`);
    }
    if (build.size > 0 && runner === undefined) {
      throw new Error(
        `deploying record '${recObj.path}' must build ${[...build.keys()].join(', ')}, ` +
        `but this deploy was given no task runner — an index read would answer from nothing.`,
      );
    }

    if (isComposite) {
      let sources: Map<string, string>;
      let primary: string;
      if (state.kind === 'composite' && sameSourceKeys(state.sources, recObj.sources)) {
        sources = new Map(state.sources);
        primary = state.primary;
      } else {
        const primaryType = pkg.data !== undefined
          ? recordLeafType(pkg.data.structure, recObj.path)
          : (await readManifest(storage, repo, state.primary))?.type;
        if (primaryType === undefined) {
          throw new Error(`deploying composite record '${recObj.path}' could not determine its primary type`);
        }
        sources = await splitFlatManifestBySource(storage, repo, primaryType, state.primary, [...recObj.sources.keys()]);
        primary = await splicePrimaryManifest(storage, repo, sources, primaryType);
      }
      const outcome = build.size === 0
        ? { built: new Map<string, CompositeRecordIndexState>() }
        : await buildCompositeRecordIndexes(storage, runner!, repo, build, sources, {
          ...(onBuild !== undefined && { onBuild: (index: string, n: number, of: number) => onBuild(recObj.path, { index, build: n, builds: of }) }),
        });
      if ('failure' in outcome) {
        const failure = outcome.failure;
        const detail = failure.kind === 'failed' ? failure.stderr : failure.kind === 'invalid' ? failure.message : failure.kind;
        throw new Error(`building the indexes of record '${recObj.path}' failed: ${detail}`);
      }
      const indexes = new Map<string, CompositeRecordIndexState>();
      for (const name of recObj.indexes.keys()) {
        const next = outcome.built.get(name) ?? (state.kind === 'composite' ? state.indexes.get(name)! : undefined);
        if (next === undefined) {
          throw new Error(`deploying composite record '${recObj.path}' is missing built index '${name}'`);
        }
        indexes.set(name, next);
      }
      builds.push({
        path: recObj.path,
        state: stateHash,
        composite: { kind: 'composite', primary, sources, indexes },
      });
    } else {
      const outcome = build.size === 0
        ? { built: new Map<string, { manifest: string; index: string }>() }
        : await buildRecordIndexes(storage, runner!, repo, build, state.primary, {
          ...(onBuild !== undefined && { onBuild: (index: string, n: number, of: number) => onBuild(recObj.path, { index, build: n, builds: of }) }),
        });
      if ('failure' in outcome) {
        const failure = outcome.failure;
        const detail = failure.kind === 'failed' ? failure.stderr : failure.kind === 'invalid' ? failure.message : failure.kind;
        throw new Error(`building the indexes of record '${recObj.path}' failed: ${detail}`);
      }

      // Kept indexes carry over; dropped ones simply are not in the package.
      const indexes = new Map<string, { manifest: string; index: string }>();
      for (const name of recObj.indexes.keys()) {
        const next = outcome.built.get(name) ?? (state.kind === 'plain' ? state.indexes.get(name)! : undefined);
        if (next === undefined) {
          throw new Error(`deploying plain record '${recObj.path}' is missing built index '${name}'`);
        }
        indexes.set(name, next);
      }
      builds.push({ path: recObj.path, state: stateHash, primary: state.primary, indexes });
    }
  }
  return builds;
}

/**
 * Commit a deploy's index builds: one `$reindex` commit per record, on the ref
 * the deploy has just written.
 */
export async function commitDeployIndexes(
  storage: StorageBackend,
  repo: string,
  ws: string,
  builds: readonly DeployIndexBuild[],
): Promise<void> {
  const at = new Date();
  for (const build of builds) {
    const { path, state } = build;
    const existing = await storage.datasets.read(repo, ws, path);
    if (!existing || existing.type !== 'value' || existing.value.hash !== state) {
      throw new Error(`record '${path}' does not hold the state its indexes were built over (${state})`);
    }
    const selfKeypath = refPathToKeypath(path);
    const prevCommit = existing.value.versions.get(selfKeypath);
    const stateRefs: RecordStateRefs = 'composite' in build
      ? build.composite
      : { kind: 'plain', primary: build.primary, indexes: build.indexes };
    const { stateHash, commitHash } = await storeCommit(storage, repo, stateRefs, {
      parent: prevCommit !== undefined ? some(prevCommit) : none,
      mutation: '$reindex',
      actor: 'system:deploy',
      at,
      delta: none,
    });
    // A reindex, like the one recordReindex commits: the idempotency slots
    // ride along.
    await storage.datasets.write(repo, ws, path,
      variant('value', {
        hash: stateHash,
        versions: nextVersions(existing.value.versions, selfKeypath, commitHash),
      }));
  }
}

/**
 * What a deploy commits to one record once its refs are written.
 */
export type DeployRecordCommit =
  /** Minted from the package's initial value: a `$init` root commit, and the
   *  whole chain counted applied, since the value is at the package's type. */
  | { kind: 'mint'; path: string; state: string; applied: readonly string[] }
  /** Kept as the workspace holds it: its ref restored, and a `$deploy` commit
   *  when the package under it changed, so its history says so. */
  | {
    kind: 'keep';
    path: string;
    prior: RecordRef;
    deployed: boolean;
    pendingLoadSources?: readonly string[];
    removedLoadSources?: readonly string[];
  }
  /** Migrated: a `$migrate:<name>` commit per step over that step's state,
   *  chained onto the ref's head, and the whole chain counted applied. */
  | {
    kind: 'migrate';
    path: string;
    prior: RecordRef;
    steps: readonly { name: string; state: string }[];
    applied: readonly string[];
    pendingLoadSources?: readonly string[];
    removedLoadSources?: readonly string[];
  }
  /** Reset to the package's initial value: a `$reset` root commit, and the
   *  whole chain counted applied. */
  | { kind: 'reset'; path: string; prior: RecordRef; state: string; applied: readonly string[] }
  /** Sent back to unassigned under the `reset` policy, for a record declared
   *  with no initial value: its ref unassigned and its chain dropped, as a
   *  `$reset` drops it, for its first state to be committed again. */
  | { kind: 'unassign'; path: string; prior: RecordRef };

/**
 * Commit what a deploy decided for each record, on the refs it has just
 * written.
 *
 * @remarks
 * What each commit does to the reserved slots is the commit protocol's, and it
 * decides whether a keyed retry is answered or applied again:
 * - `$init` writes `$schema`, and `$migrations` naming itself as the commit
 *   that applied every step, and there is no key to answer;
 * - `$deploy` carries every slot, since it changes no row;
 * - `$migrate` points `$idem.commit` at itself, and every request the record
 *   remembers before its last, since its state holds the keyed writes in the
 *   type the record now has, and the last one writes `$schema`, and
 *   `$migrations` naming each step's own commit beside the steps applied
 *   before;
 * - `$reset` drops the idempotency slots, and the requests remembered before
 *   them, since the keyed writes went with the state, and writes `$schema`,
 *   and `$migrations` naming itself as the commit that applied every step;
 * - an `unassign` writes no commit: the ref goes back to unassigned, and the
 *   chain and every slot go with it, as a `$reset` drops them, for the
 *   record's first state to be committed again.
 *
 * Deploy holds the workspace lock exclusively, so every ref write here is
 * uncontended, and the tasks lock, since a migration's states are named by
 * nothing until these commits.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param commits - what the deploy decided, one entry per record it keeps
 */
/** Clears all `$load.<src>*` and `$pending` ref slots on a composite record
 *  when `$rollback` or `$restore` resets state so fed loads re-sync cleanly. */
function clearCompositeLoadSlots(versions: Map<string, string>): void {
  for (const key of [...versions.keys()]) {
    if (key === '$pending' || key.startsWith('$load.')) {
      versions.delete(key);
    }
  }
}

/** Updates `$pending` and drops `$load.<removed>*` slots on composite keep/migrate
 *  deploys when an external load source's transform changed or a source was removed. */
function applyDeployLoadSlots(
  versions: Map<string, string>,
  pendingLoadSources: readonly string[] | undefined,
  removedLoadSources: readonly string[] | undefined,
): void {
  if (removedLoadSources !== undefined && removedLoadSources.length > 0) {
    const removed = new Set(removedLoadSources);
    for (const key of [...versions.keys()]) {
      if (!key.startsWith('$load.')) continue;
      const rest = key.slice('$load.'.length);
      const dot = rest.indexOf('.');
      const src = dot === -1 ? rest : rest.slice(0, dot);
      if (removed.has(src)) versions.delete(key);
    }
  }
  const existingPending = new Set(
    (versions.get('$pending') ?? '').split(',').filter((s) => s !== ''),
  );
  if (removedLoadSources !== undefined) {
    for (const r of removedLoadSources) existingPending.delete(r);
  }
  if (pendingLoadSources !== undefined) {
    for (const p of pendingLoadSources) existingPending.add(p);
  }
  if (existingPending.size === 0) versions.delete('$pending');
  else versions.set('$pending', [...existingPending].sort(compareString).join(','));
}

export async function commitDeployRecords(
  storage: StorageBackend,
  repo: string,
  ws: string,
  commits: readonly DeployRecordCommit[],
): Promise<void> {
  const at = new Date();
  const system = (parent: string | undefined, state: string, mutation: string): Promise<string> =>
    storage.objects.write(repo, encodeCommit({
      parent: parent !== undefined ? some(parent) : none,
      state,
      mutation,
      args: none,
      actor: 'system:deploy',
      at,
      delta: none,
    }));
  for (const commit of commits) {
    const selfKeypath = refPathToKeypath(commit.path);
    const schema = commit.kind === 'keep' || commit.kind === 'unassign' || commit.applied.length === 0 ? undefined : commit.applied.join(',');
    switch (commit.kind) {
      case 'mint': {
        const head = await system(undefined, commit.state, '$init');
        await storage.datasets.write(repo, ws, commit.path, variant('value', {
          hash: commit.state,
          versions: nextVersions(undefined, selfKeypath, head, {
            [SCHEMA_SLOT]: schema,
            [MIGRATIONS_SLOT]: migrationsSlot(commit.applied.map((name) => [name, { at, commit: head }] as const)),
          }),
        }));
        break;
      }
      case 'keep': {
        const versions = commit.deployed
          ? nextVersions(commit.prior.versions, selfKeypath,
            await system(commit.prior.versions.get(selfKeypath), commit.prior.hash, '$deploy'))
          : new Map(commit.prior.versions);
        applyDeployLoadSlots(versions, commit.pendingLoadSources, commit.removedLoadSources);
        await storage.datasets.write(repo, ws, commit.path, variant('value', { hash: commit.prior.hash, versions }));
        break;
      }
      case 'migrate': {
        // The steps applied before keep the applications the ref names; a
        // step applied before e3 kept them has none to keep
        const applied = migrationsApplied(commit.prior.versions);
        let head = commit.prior.versions.get(selfKeypath);
        for (const step of commit.steps) {
          head = await system(head, step.state, `$migrate:${step.name}`);
          applied.set(step.name, { at, commit: head });
        }
        const versions = nextVersions(commit.prior.versions, selfKeypath, head!, {
          [SCHEMA_SLOT]: schema,
          [MIGRATIONS_SLOT]: migrationsSlot(commit.applied.flatMap((name) => {
            const known = applied.get(name);
            return known === undefined ? [] : [[name, known] as const];
          })),
          ...(commit.prior.versions.has(IDEM_SLOT) && { [IDEM_COMMIT_SLOT]: head }),
        }, answeredBy(head!, rememberedRequests(commit.prior.versions, selfKeypath)));
        applyDeployLoadSlots(versions, commit.pendingLoadSources, commit.removedLoadSources);
        await storage.datasets.write(repo, ws, commit.path, variant('value', {
          hash: commit.steps[commit.steps.length - 1]!.state,
          versions,
        }));
        break;
      }
      case 'reset': {
        const head = await system(undefined, commit.state, '$reset');
        await storage.datasets.write(repo, ws, commit.path, variant('value', {
          hash: commit.state,
          versions: nextVersions(undefined, selfKeypath, head, {
            [SCHEMA_SLOT]: schema,
            [MIGRATIONS_SLOT]: migrationsSlot(commit.applied.map((name) => [name, { at, commit: head }] as const)),
          }, []),
        }));
        break;
      }
      case 'unassign': {
        await storage.datasets.write(repo, ws, commit.path, variant('unassigned', null));
        break;
      }
    }
  }
}

/** Common type and primary metadata carried by every resolved record index. */
export interface ResolvedRecordIndexBase {
  /** The index collection's type, `Dict<{ik, k}, P>` — what a page of it
   *  decodes as. */
  collectionType: EastTypeValue;
  /** CollectionManifest hash of the primary, for a joined read. */
  primary: string;
  /** The primary's type, `Dict<K, V>`. */
  primaryType: EastTypeValue;
  /** The window a read answers with, `Array<{ik, key, value, row}>`. */
  windowType: EastTypeValue;
  /** Whether it is a summary (#1039): its `k` Null, its value the totals, and
   *  no row to join — a joined read of it is refused. */
  summary: boolean;
}

/**
 * What a read through a record's index needs: either a single manifest (plain
 * record index or composite summary `merged`) or per-source manifests (composite
 * entry index, virtually merged on read).
 */
export type ResolvedRecordIndex =
  | (ResolvedRecordIndexBase & {
    readonly kind: 'single';
    /** CollectionManifest hash of the index collection. */
    manifest: string;
  })
  | (ResolvedRecordIndexBase & {
    readonly kind: 'composite';
    /** Per-source `Dict<{ik, k}, P>` CollectionManifest hashes keyed by source name. */
    sources: ReadonlyMap<string, string>;
    /** Per-source primary `Dict<K, V>` CollectionManifest hashes keyed by source name. */
    primarySources: ReadonlyMap<string, string>;
  });

/** Bounded LRU memo of resolved record indexes, keyed by backend, repo, state
 *  hash, and index name. Content-addressed states are immutable, so entries
 *  never go stale; memoizing returns stable EastTypeValue references (avoiding
 *  re-downloading multi-MB primary manifests and letting server WeakMap codec
 *  caches hit). */
const RESOLVED_INDEXES_KEPT = 1024;
const resolvedIndexes = hashMemo<ResolvedRecordIndex | null>(RESOLVED_INDEXES_KEPT);
const resolvedIndexesInFlight = new Map<string, Promise<ResolvedRecordIndex | null>>();

/** Bounded LRU memo of primary collection manifest types by (backend, repo,
 *  primaryHash) so resolving multiple indexes of one cold record state reads
 *  the primary manifest at most once. */
const PRIMARY_MANIFEST_TYPES_KEPT = 512;
const primaryManifestTypes = hashMemo<EastTypeValue | null>(PRIMARY_MANIFEST_TYPES_KEPT);
const primaryManifestTypesInFlight = new Map<string, Promise<EastTypeValue | null>>();

async function cachedPrimaryManifestType(
  storage: StorageBackend,
  repo: string,
  primaryHash: string,
): Promise<EastTypeValue | null> {
  const key = storageMemoKey(storage, repo, primaryHash);
  const cached = primaryManifestTypes.get(key);
  if (cached !== undefined) return cached;
  const inflight = primaryManifestTypesInFlight.get(key);
  if (inflight !== undefined) return inflight;
  const loading = (async (): Promise<EastTypeValue | null> => {
    const primaryManifest = await readManifest(storage, repo, primaryHash);
    const type = primaryManifest === null ? null : primaryManifest.type as EastTypeValue;
    primaryManifestTypes.set(key, type);
    return type;
  })();
  primaryManifestTypesInFlight.set(key, loading);
  try {
    return await loading;
  } finally {
    if (primaryManifestTypesInFlight.get(key) === loading) primaryManifestTypesInFlight.delete(key);
  }
}

/**
 * Resolve one of a record's indexes for reading.
 *
 * @remarks
 * The types come from the state itself rather than from the package: a
 * manifest carries the collection type it describes, so a page read at an
 * older commit decodes under the type that state was written with — which is
 * the same reason a blob carries its own type section. Results are LRU-memoized
 * per `(storage, repo, stateHash, indexName)` with in-flight deduplication.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param refPath - the record's dataset ref path, e.g. `records/plans`
 * @param stateHash - the record ref's `value.hash`
 * @param indexName - the index to read through
 * @returns the resolved index, or `null` when the state names no such index
 */
export async function resolveRecordIndex(
  storage: StorageBackend,
  repo: string,
  ws: string,
  refPath: string,
  stateHash: string,
  indexName: string,
): Promise<ResolvedRecordIndex | null> {
  void ws;
  void refPath;
  const key = storageMemoKey(storage, repo, stateHash, indexName);
  const cached = resolvedIndexes.get(key);
  if (cached !== undefined) return cached;
  const inflight = resolvedIndexesInFlight.get(key);
  if (inflight !== undefined) return inflight;

  const loading = (async (): Promise<ResolvedRecordIndex | null> => {
    const state = await readRecordState(storage, repo, stateHash);
    const entry = state.indexes.get(indexName);
    if (entry === undefined) return null;

    const [indexBytes, primaryTypeValue] = await Promise.all([
      storage.objects.read(repo, entry.index),
      cachedPrimaryManifestType(storage, repo, state.primary),
    ]);
    if (primaryTypeValue === null) return null;
    const indexObj: RecordIndexObject = decodeRecordIndexObject(indexBytes);
    // The manifest carries the collection's type as a homoiconic VALUE; the type
    // constructors below build from EastTypes, so it is read back into one. A
    // state written under an older declaration therefore decodes under the type
    // it was written with, which is the same reason a blob carries its own type
    // section.
    const primaryType = fromEastTypeValue(primaryTypeValue);
    if (primaryType.type !== 'Dict') return null;
    const indexKeyType = fromEastTypeValue(indexObj.keyType);
    const projectionType = fromEastTypeValue(indexObj.valueType);
    // A summary's entry stands for every row of its key, so its `k` is Null
    // (#1039): it names no row a read could join.
    const summary = indexObj.form.type === 'summary';
    const k = summary ? NullType : primaryType.key;
    const base: ResolvedRecordIndexBase = {
      collectionType: toEastTypeValue(indexCollectionType(k, indexKeyType, projectionType)),
      primary: state.primary,
      primaryType: primaryTypeValue,
      windowType: toEastTypeValue(indexWindowType(k, indexKeyType, projectionType, primaryType.value)),
      summary,
    };

    let resolved: ResolvedRecordIndex;
    if (state.kind === 'composite') {
      const compEntry = entry as CompositeRecordIndexState;
      if (compEntry.merged.type === 'some') {
        resolved = { kind: 'single', manifest: compEntry.merged.value, ...base };
      } else {
        resolved = {
          kind: 'composite',
          sources: new Map(compEntry.sources),
          primarySources: new Map(state.sources),
          ...base,
        };
      }
    } else {
      resolved = { kind: 'single', manifest: (entry as { manifest: string; index: string }).manifest, ...base };
    }
    resolvedIndexes.set(key, resolved);
    return resolved;
  })();

  resolvedIndexesInFlight.set(key, loading);
  try {
    return await loading;
  } finally {
    if (resolvedIndexesInFlight.get(key) === loading) resolvedIndexesInFlight.delete(key);
  }
}

/**
 * The indexes a record's state names, by name.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param stateHash - the record ref's `value.hash`
 * @returns the index names, in declaration order
 */
export async function recordIndexNames(storage: StorageBackend, repo: string, stateHash: string): Promise<string[]> {
  return [...(await readRecordState(storage, repo, stateHash)).indexes.keys()];
}

/** A record's surface, as {@link recordDescribe} answers it: e3-types'
 *  `RecordSignature`, the value the describe route carries. */
export type { RecordSignature } from '@elaraai/e3-types';

/**
 * Describe a record: its mutations, so a dynamic caller can encode arguments;
 * its indexes, so it can read through them; and its migration chain, so a
 * console can show the record whole without reading its history.
 *
 * @remarks
 * Each mutation gives its name, write form and EXTRA arg types: the form says
 * what the arguments MEAN, a `patch` mutation's one argument being a
 * `PatchType(State)` rather than a value of the record's own type. Each index
 * gives its name, key and projection types, which a read through it decodes
 * its window by, whether it is multi, and whether the record's state holds it
 * built under its declaration. Each migration gives its name, form and types,
 * and, for a step the record has applied, when it was applied and by which
 * commit, as the ref's reserved slots name them.
 *
 * The declarations are the deployed package's. What the record holds is read
 * from its ref and its state object, and nothing of its history.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param recordName - The record's name, as the package declares it
 * @returns The record's surface, or null when the workspace has no such record
 */
export async function recordDescribe(
  storage: StorageBackend,
  repo: string,
  ws: string,
  recordName: string,
): Promise<RecordSignature | null> {
  const resolved = await resolveRecord(storage, repo, ws, recordName);
  if (!resolved) return null;
  const ref = await storage.datasets.read(repo, ws, resolved.refPath);
  const held = ref !== null && ref.type === 'value' ? ref.value : undefined;
  const state = held === undefined ? undefined : await readRecordState(storage, repo, held.hash);

  const mutations: RecordSignature['mutations'] = [];
  for (const [name, mutHash] of resolved.mutations) {
    const mutObj = decodeMutationObject(await storage.objects.read(repo, mutHash));
    mutations.push({ name, form: mutObj.form.type, argTypes: mutObj.argTypes });
  }
  const indexes: RecordSignature['indexes'] = [];
  for (const [name, indexHash] of resolved.indexes) {
    const indexObj: RecordIndexObject = decodeRecordIndexObject(await storage.objects.read(repo, indexHash));
    indexes.push({
      name,
      keyType: indexObj.keyType,
      valueType: indexObj.valueType,
      multi: indexObj.multi,
      summary: indexObj.form.type === 'summary',
      built: state?.indexes.get(name)?.index === indexHash,
    });
  }
  const applied = new Set(held === undefined ? [] : appliedMigrations(held.versions));
  const times = held === undefined ? new Map<string, MigrationApplied>() : migrationsApplied(held.versions);
  const migrations: RecordSignature['migrations'] = [];
  for (const { name, migration } of resolved.migrations) {
    const step = decodeMigrationObject(await storage.objects.read(repo, migration));
    const when = times.get(name);
    migrations.push({
      name,
      form: step.form.type,
      from: step.from,
      to: step.to,
      applied: applied.has(name)
        ? some({
          at: when === undefined ? none : some(when.at),
          commit: when?.commit === undefined ? none : some(when.commit),
        })
        : none,
    });
  }
  const sources: RecordSignature['sources'] = [...resolved.sources.entries()]
    .sort(([a], [b]) => compareString(a, b))
    .map(([name, src]) => ({
      name,
      keyType: src.keyType,
      external: src.kind.type === 'load',
      feed: src.kind.type === 'load' ? src.kind.value.feed : none,
      deliveryType: src.kind.type === 'load' ? some(src.kind.value.deliveryType) : none,
    }));
  return { name: recordName, mutations, indexes, migrations, sources };
}

/** What {@link recordCompact} commits as, and how it retries. */
export interface RecordCompactOptions {
  /** Caller identity recorded on the `$compact` commit. */
  actor: string;
  /** Wall-clock budget for CAS retries (default 30s); on expiry returns conflict. */
  maxRetryMs?: number;
  /** Hard wall-clock budget for the whole call, such as a host's request
   *  deadline. A compaction runs no program, so the budget bounds its retries:
   *  they stop once it is spent, as once `maxRetryMs` is, and the call returns
   *  `conflict`. Omit for the retry window alone. */
  budgetMs?: number;
  /** Hard cap on CAS attempts (mainly for tests forcing a conflict). */
  maxAttempts?: number;
  /** Externally-held shared workspace lock; acquired internally when omitted. */
  lock?: LockHandle;
  /** Externally-held shared tasks lock (`TASKS_LOCK`) acquired ahead of `lock`. */
  tasksLock?: LockHandle;
}

/**
 * Compact a record's history: write a fresh `$compact` root commit
 * (`parent: none`) over the current state and swing the ref to it. The prior
 * commit chain becomes unreachable and is reclaimed by GC; the state itself is
 * unchanged. The ref still says when each migration was applied, and names no
 * commit that applied one, since the chain no longer holds it.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param recordName - The record to compact
 * @param opts - The actor, and the retries' window, budget and cap
 * @returns `committed` / `invalid`, or `conflict` once the retries stop, like
 *   a mutation
 * @throws {InvalidNameError} When `ws` is no workspace's name, before a lock
 *   is taken
 * @throws {WorkspaceLockError} When a deploy or a removal holds the workspace
 */
export async function recordCompact(
  storage: StorageBackend,
  repo: string,
  ws: string,
  recordName: string,
  opts: RecordCompactOptions,
): Promise<MutationOutcome> {
  const badActor = actorRefusal(opts.actor);
  if (badActor !== null) return { kind: 'invalid', message: badActor };
  return withSharedWorkspaceLock(storage, repo, ws, opts.lock, async () => {
    const resolved = await resolveRecord(storage, repo, ws, recordName);
    if (!resolved) return { kind: 'invalid', message: `record '${recordName}' not found` };

    // A compaction runs no program, so its budget bounds the retries alone:
    // they stop at whichever of the two ends first.
    const deadline = Date.now() + Math.min(opts.maxRetryMs ?? DEFAULT_MAX_RETRY_MS, opts.budgetMs ?? Infinity);
    for (let attempt = 1; ; attempt++) {
      const existing = await storage.datasets.readVersioned(repo, ws, resolved.refPath);
      if (!existing || existing.ref.type !== 'value') return noStateYet(recordName);
      const stateHash = existing.ref.value.hash;
      const commit: RecordCommit = {
        parent: none,
        state: stateHash,
        mutation: '$compact',
        args: none,
        actor: opts.actor,
        at: new Date(),
        delta: none,
      };
      const commitHash = await storage.objects.write(repo, encodeCommit(commit));
      try {
        // A compaction cuts the keyed commit out of the chain, and its state
        // holds the keyed write, so it answers the key: a retry arriving after
        // it is answered, not applied again. So with every keyed commit the
        // record remembers before its last.
        const owned: Record<string, string | undefined> = existing.ref.value.versions.has(IDEM_SLOT)
          ? { [IDEM_COMMIT_SLOT]: commitHash }
          : {};
        // It cuts the commits that applied the migrations out of it too, so
        // the slot naming them keeps when each step was applied, and no commit
        if (existing.ref.value.versions.has(MIGRATIONS_SLOT)) {
          owned[MIGRATIONS_SLOT] = migrationsSlot(
            [...migrationsApplied(existing.ref.value.versions)].map(([name, { at }]) => [name, { at }] as const));
        }
        // Clear any `$load.<source>.commit` slots so cutting the commit chain
        // never leaves dangling commit hashes on the record ref.
        for (const slot of existing.ref.value.versions.keys()) {
          if (LOAD_COMMIT_SLOT_RE.test(slot)) owned[slot] = undefined;
        }
        await storage.datasets.writeIf(
          repo, ws, resolved.refPath,
          variant('value', {
            hash: stateHash,
            versions: nextVersions(existing.ref.value.versions, resolved.selfKeypath, commitHash, owned,
              answeredBy(commitHash, rememberedRequests(existing.ref.value.versions, resolved.selfKeypath))),
          }),
          existing.revision,
        );
        await wakeWorkspace(storage, repo, ws);
        return { kind: 'committed', commitHash, stateHash };
      } catch (err) {
        if (!(err instanceof DatasetRefConflictError)) throw err;
        if ((opts.maxAttempts !== undefined && attempt >= opts.maxAttempts) || Date.now() >= deadline) {
          return { kind: 'conflict', attempts: attempt };
        }
        await new Promise((resolve) => setTimeout(resolve, casBackoffMs(attempt)));
      }
    }
  }, opts.tasksLock);
}

/** A system commit's name: `$` and an identifier. The names deploy's
 *  `$migrate:<name>` and a one-index `$reindex:<name>` take hold a colon. */
const SYSTEM_COMMIT_NAME = /^\$[A-Za-z_][A-Za-z0-9_]*$/;

/** The names e3's own commits take, whose meaning the commit protocol fixes. */
const OWN_COMMIT_NAMES: readonly string[] = ['$init', '$deploy', '$reset', '$reindex', '$compact'];

/** The name of a record's first commit: a deploy's mint, or a system commit
 *  of a state to a record that holds none. */
const GENESIS_COMMIT = '$init';

/**
 * What a system commit points a record at.
 *
 * - `{ commit }`: a commit in the record's history, whose state the record
 *   goes back to: a rollback.
 * - `{ state, applied }`: a state from outside the record's history, such as a
 *   backup's, and the migrations it had had applied when it was taken: a
 *   restore; or a record's first state, committed as its `$init`, with
 *   `applied` the record's whole declared chain.
 */
export type RecordSystemCommitTarget =
  | { commit: string }
  | { state: string; applied: readonly string[] };

/** What {@link recordSystemCommit} commits, and how it retries. */
export interface RecordSystemCommitOptions {
  /** The commit's name: `$` and an identifier, such as `$rollback` or
   *  `$restore`, and none of the names e3's own commits take — but `$init`,
   *  on a record that holds no state: its first state, committed. */
  name: string;
  /** What the record is pointed at. */
  target: RecordSystemCommitTarget;
  /** Caller identity recorded on the commit. */
  actor: string;
  /** Recorded as the commit's arguments, as a mutation's are: what a reader of
   *  the history needs to know of the commit, such as a backup's id. */
  args?: Uint8Array[];
  /** The record's head the caller saw. When the record has moved on from it,
   *  the commit is refused rather than made over a write the caller never
   *  saw. */
  expectedHead?: string;
  /** Wall-clock budget for CAS retries (default 30s); on expiry returns conflict. */
  maxRetryMs?: number;
  /** Hard cap on CAS attempts (mainly for tests forcing a conflict). */
  maxAttempts?: number;
  /** Cancellation, for an index build the commit runs. */
  signal?: AbortSignal;
  /** Externally-held shared workspace lock; acquired internally when omitted. */
  lock?: LockHandle;
  /** Externally-held shared tasks lock (`TASKS_LOCK`) acquired ahead of `lock`. */
  tasksLock?: LockHandle;
}

/**
 * Commit a state to a record as a named system commit: a rollback to a commit
 * of its history, or a restore of a state from outside it.
 *
 * @remarks
 * The door for a commit made on an operator's behalf, such as e3-cloud's
 * `$rollback` and `$restore`, so that what the commit does to the reserved
 * slots is the commit protocol's, as every other commit's is. It carries every
 * one: `$schema`, since the state it commits is at the migrations the record
 * has applied, and the idempotency key and the requests remembered before it,
 * whose commits stay in the chain under this one, so a keyed retry after a
 * rollback is answered by the write the operator rolled back rather than
 * applied again.
 *
 * Migrations run forward only. A rollback past a `$migrate` or `$reset` commit
 * is refused: the state it would go back to is not at the migrations the
 * record has applied, and a `rekey`, or a `rows` step, can keep the record's
 * type, so the type alone cannot say so. So is a rollback to a commit the
 * chain no longer reaches, which a compaction cut from it, since what that
 * commit had applied is unknown. A restore names the migrations its state had
 * applied, which must be the record's. Either is refused a state whose type is
 * not the record's, read by its structure: a restored state may come from
 * another build, which can give a recursive type that differs inside the id
 * the record's type gives its own. And either is refused a collection the
 * store holds whole, or a manifest an older e3 cut, as the dataset door
 * refuses them (`datasetSetStored`): a record's collection is the manifest of
 * its segments, which its mutations rewrite a segment at a time.
 *
 * The state's indexes are reconciled with the package's declarations as a
 * deploy reconciles them: one built under another declaration, or none, is
 * built over the state's primary, and one the package does not declare is
 * dropped.
 *
 * A record declared with no initial value holds no state until its first is
 * committed, and this is the door that commits it: named `$init`, as a
 * deploy's mint is, with a `{ state, applied }` target whose `applied` is the
 * record's whole declared chain, since a first state is at the package's type.
 * It writes the ref as a mint writes it — `$schema` and `$migrations` naming
 * this commit as the one that applied every step, and no idempotency slot —
 * and is refused on a record that holds a state already, whose later states
 * are system commits of other names over its head. Every other name is
 * refused on a record that holds no state.
 *
 * @param storage - Storage backend
 * @param runner - Task runner for the index builds the commit owes
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param recordName - The record to commit to
 * @param opts - The commit's name, target, actor and arguments, and its retries
 * @returns `committed`; `invalid`, naming why nothing was written; an index
 *   build's failure; or `conflict`
 * @throws {InvalidNameError} When `ws` is no workspace's name, before a lock
 *   is taken
 * @throws {WorkspaceLockError} When a deploy or a removal holds the workspace
 */
export async function recordSystemCommit(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  ws: string,
  recordName: string,
  opts: RecordSystemCommitOptions,
): Promise<MutationOutcome> {
  const badActor = actorRefusal(opts.actor);
  if (badActor !== null) return { kind: 'invalid', message: badActor };
  const genesis = opts.name === GENESIS_COMMIT;
  if (!SYSTEM_COMMIT_NAME.test(opts.name) || (!genesis && OWN_COMMIT_NAMES.includes(opts.name))) {
    return {
      kind: 'invalid',
      message: `a system commit is named '$' and an identifier, such as '$rollback', and not ${OWN_COMMIT_NAMES.join(', ')}, ` +
        `which e3's own commits are named — but '${GENESIS_COMMIT}', which commits a record's first state: not '${opts.name}'`,
    };
  }
  return withSharedWorkspaceLock(storage, repo, ws, opts.lock, async () => {
    const resolved = await resolveRecord(storage, repo, ws, recordName);
    if (!resolved) return { kind: 'invalid', message: `record '${recordName}' not found` };
    // The arguments as the commit records them, named once for every attempt
    const argsTuple = opts.args !== undefined && opts.args.length > 0 ? named(encodeArgsTuple(opts.args)) : undefined;
    // A first state is at the package's type, so the whole chain counts as
    // applied, as a mint counts it
    const chain = resolved.migrations.map((step) => step.name);

    // Cache reconciled indexes for a fixed target state across CAS retries so
    // contending commits never re-run expensive index builds for the same state.
    let reconciled: { state: string; refs: RecordStateRefs } | undefined;
    const isComposite = resolved.sources.size > 0;

    const deadline = Date.now() + (opts.maxRetryMs ?? DEFAULT_MAX_RETRY_MS);
    for (let attempt = 1; ; attempt++) {
      const existing = await storage.datasets.readVersioned(repo, ws, resolved.refPath);
      const current = existing !== null && existing.ref.type === 'value' ? existing.ref.value : null;
      const head = current?.versions.get(resolved.selfKeypath);
      if (genesis && current !== null) {
        return {
          kind: 'invalid',
          message: `record '${recordName}' has a state already${head !== undefined ? `, its head ${head}` : ''}: ` +
            `a later state is a system commit of another name over it, such as '$restore'`,
        };
      }
      if (!genesis && current === null) return noStateYet(recordName);
      if (opts.expectedHead !== undefined && head !== opts.expectedHead) {
        return { kind: 'invalid', message: `record '${recordName}' has moved on from the head expected, ${opts.expectedHead}: read its history again` };
      }
      const target = current === null
        ? await genesisState(storage, repo, recordName, chain, opts.target)
        : await systemCommitState(storage, repo, recordName, head, current.versions, opts.target);
      if ('refusal' in target) return { kind: 'invalid', message: target.refusal };

      if (reconciled?.state !== target.state) {
        const state = await readRecordState(storage, repo, target.state);
        const refusal = await stateRefusal(storage, repo, recordName, target.state, state.primary, resolved.type);
        if (refusal !== null) return { kind: 'invalid', message: refusal };

        if (isComposite) {
          let sources: Map<string, string>;
          let primary: string;
          if (state.kind === 'composite') {
            if (!sameSourceKeys(state.sources, resolved.sources)) {
              const heldNames = [...state.sources.keys()].sort(compareString).join(', ');
              const declaredNames = [...resolved.sources.keys()].sort(compareString).join(', ');
              return {
                kind: 'invalid',
                message: `record '${recordName}' declares sources (${declaredNames}), and the target state holds (${heldNames})`,
              };
            }
            let expectedPrimary: string;
            try {
              expectedPrimary = await splicePrimaryManifest(storage, repo, state.sources, resolved.type);
            } catch (err) {
              return {
                kind: 'invalid',
                message: `record '${recordName}' target composite state failed source validation: ${err instanceof Error ? err.message : String(err)}`,
              };
            }
            if (expectedPrimary !== state.primary) {
              return {
                kind: 'invalid',
                message: `record '${recordName}' target composite state primary ${state.primary} does not match spliced sources ${expectedPrimary}`,
              };
            }
            sources = new Map(state.sources);
            primary = state.primary;
          } else {
            // Plain flat Dict<Variant, Row> manifest restored or initialized into a composite record:
            // split by variant source tag and splice into canonical `$composite_record`.
            sources = await splitFlatManifestBySource(storage, repo, resolved.type, state.primary, [...resolved.sources.keys()]);
            primary = await splicePrimaryManifest(storage, repo, sources, resolved.type);
          }
          const build = new Map<string, string>();
          for (const [name, indexHash] of resolved.indexes) {
            const heldIdx = state.kind === 'composite' ? state.indexes.get(name) : undefined;
            let mergedShapeOk = false;
            if (heldIdx !== undefined && heldIdx.index === indexHash && sameSourceKeys(heldIdx.sources, resolved.sources)) {
              const indexObj = await keptObject(storage, repo, indexHash, decodeRecordIndexObject);
              mergedShapeOk = heldIdx.merged.type === (indexObj.form.type === 'summary' ? 'some' : 'none');
            }
            if (!mergedShapeOk) {
              build.set(name, indexHash);
            }
          }
          const outcome = build.size === 0
            ? { built: new Map<string, CompositeRecordIndexState>() }
            : await buildCompositeRecordIndexes(storage, runner, repo, build, sources, {
              ...(opts.signal !== undefined && { signal: opts.signal }),
            });
          if ('failure' in outcome) return outcome.failure;
          const indexes = new Map<string, CompositeRecordIndexState>();
          for (const name of resolved.indexes.keys()) {
            indexes.set(name, outcome.built.get(name) ?? (state.kind === 'composite' ? state.indexes.get(name)! : undefined)!);
          }
          reconciled = { state: target.state, refs: { kind: 'composite', primary, sources, indexes } };
        } else {
          if (state.kind === 'composite') {
            return { kind: 'invalid', message: `cannot commit a composite state to plain record '${recordName}'` };
          }
          const build = new Map<string, string>();
          for (const [name, indexHash] of resolved.indexes) {
            if (state.indexes.get(name)?.index !== indexHash) build.set(name, indexHash);
          }
          const outcome = build.size === 0
            ? { built: new Map<string, { manifest: string; index: string }>() }
            : await buildRecordIndexes(storage, runner, repo, build, state.primary, {
              ...(opts.signal !== undefined && { signal: opts.signal }),
            });
          if ('failure' in outcome) return outcome.failure;
          const indexes = new Map<string, { manifest: string; index: string }>();
          for (const name of resolved.indexes.keys()) indexes.set(name, outcome.built.get(name) ?? state.indexes.get(name)!);
          reconciled = { state: target.state, refs: { kind: 'plain', primary: state.primary, indexes } };
        }
      }
      const at = new Date();
      const { stateHash, commitHash } = await storeCommit(storage, repo, reconciled.refs, {
        parent: head !== undefined ? some(head) : none,
        mutation: opts.name,
        actor: opts.actor,
        at,
        delta: none,
      }, argsTuple);
      // A first state writes the ref as a deploy's mint writes it: the chain
      // applied by this commit, and no idempotency slot, since no write came
      // before it. A later commit carries every slot forward — EXCEPT for
      // composite records, where `$rollback`/`$restore` clears external
      // `$load.<src>*` and `$pending` slots so fed loads re-sync cleanly
      // instead of treating a rolled-back state as still up-to-date.
      let versions: Map<string, string>;
      if (current === null) {
        versions = nextVersions(undefined, resolved.selfKeypath, commitHash, {
          [SCHEMA_SLOT]: chain.length === 0 ? undefined : chain.join(','),
          [MIGRATIONS_SLOT]: migrationsSlot(chain.map((name) => [name, { at, commit: commitHash }] as const)),
        });
      } else {
        versions = nextVersions(current.versions, resolved.selfKeypath, commitHash);
        if (isComposite) {
          clearCompositeLoadSlots(versions);
        }
      }
      try {
        await storage.datasets.writeIf(
          repo, ws, resolved.refPath,
          variant('value', { hash: stateHash, versions }),
          existing?.revision ?? null,
        );
        await wakeWorkspace(storage, repo, ws);
        return { kind: 'committed', commitHash, stateHash };
      } catch (err) {
        if (!(err instanceof DatasetRefConflictError)) throw err;
        if ((opts.maxAttempts !== undefined && attempt >= opts.maxAttempts) || Date.now() >= deadline) {
          return { kind: 'conflict', attempts: attempt };
        }
        await new Promise((resolve) => setTimeout(resolve, casBackoffMs(attempt)));
      }
    }
  }, opts.tasksLock);
}

/**
 * The state a record's first commit names, or why it is refused.
 *
 * @remarks
 * A record that holds no state has no history to roll back to, so the target
 * names a state, as a restore's does. The state had had the record's whole
 * declared chain applied, since a first state is at the package's type, as a
 * mint's is. And the store holds it whole: it comes from outside the record's
 * history, so it is re-referenced with everything it names
 * (`touchReachable`) before the commit roots it, as a restore's is.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param recordName - The record, as a refusal names it
 * @param chain - The migration chain the record declares, by name
 * @param target - What the commit points the record at
 * @returns The state to commit, or the refusal
 */
async function genesisState(
  storage: StorageBackend,
  repo: string,
  recordName: string,
  chain: readonly string[],
  target: RecordSystemCommitTarget,
): Promise<{ state: string } | { refusal: string }> {
  if (!('state' in target)) {
    return { refusal: `record '${recordName}' has no history to roll back to: its first state names a state, as a restore does` };
  }
  if (target.applied.length !== chain.length || target.applied.some((name, i) => chain[i] !== name)) {
    return {
      refusal: `record '${recordName}' declares migrations ${namedSteps(chain)}, and the state to commit had had ${namedSteps(target.applied)}: ` +
        `a first state is at the package's type, with the whole chain applied`,
    };
  }
  if (!await touchReachable(storage, repo, [target.state])) {
    return { refusal: `the state ${target.state} is not in the repository, whole` };
  }
  return { state: target.state };
}

/**
 * The state a system commit's target names, or why it is refused.
 *
 * @remarks
 * A rollback walks the chain back from the head to its commit, and is refused
 * past a `$migrate` or `$reset` commit, or when the chain ends before it. A
 * restore is refused unless its state had had the migrations the record has
 * applied, and the store holds it whole. Its state comes from outside the
 * record's history, and may have been unreachable for as long, so it is
 * re-referenced with everything it names (`touchReachable`) before the commit
 * roots it: gc beside running work leaves it meanwhile.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param recordName - The record, as a refusal names it
 * @param head - The record's head commit
 * @param versions - The record ref's version vector
 * @param target - What the commit points the record at
 * @returns The state to commit, or the refusal
 */
async function systemCommitState(
  storage: StorageBackend,
  repo: string,
  recordName: string,
  head: string | undefined,
  versions: ReadonlyMap<string, string>,
  target: RecordSystemCommitTarget,
): Promise<{ state: string } | { refusal: string }> {
  if ('state' in target) {
    const applied = appliedMigrations(versions);
    if (target.applied.length !== applied.length || target.applied.some((name, i) => applied[i] !== name)) {
      return {
        refusal: `record '${recordName}' has had migrations ${namedSteps(applied)} applied, and the state to restore had had ` +
          `${namedSteps(target.applied)}: migrations run forward only, so a record is restored only to a state at the migrations it has applied`,
      };
    }
    if (!await touchReachable(storage, repo, [target.state])) {
      return { refusal: `the state ${target.state} is not in the repository, whole` };
    }
    return { state: target.state };
  }
  const seen = new Set<string>();
  let at = head;
  while (at !== undefined && !seen.has(at)) {
    seen.add(at);
    const commit = await readBoundedCommit(storage, repo, at);
    if (commit === null) break;
    if (at === target.commit) return { state: commit.state };
    if (commit.mutation === '$reset' || commit.mutation.startsWith('$migrate:')) {
      return {
        refusal: `rolling record '${recordName}' back to ${target.commit} goes past its '${commit.mutation}' commit: ` +
          `migrations run forward only, so a record rolls back no further than its last migration or reset`,
      };
    }
    at = commit.parent.type === 'some' ? commit.parent.value : undefined;
  }
  return {
    refusal: `commit ${target.commit} is not in record '${recordName}''s history: ` +
      `a compaction has cut it from the chain, or it is another record's`,
  };
}

/**
 * Why a state a system commit names cannot be the record's, or `null` when it
 * can.
 *
 * @remarks
 * The state's primary is read as the dataset door reads a stored value
 * ({@link storedDatasetValue}): its type from its manifest, or from the head
 * of any other object, never the object whole, and it must be the record's
 * declared type, by its structure. A record's collection is stored as the
 * manifest of its segments, as every write through the door stores one, and
 * each mutation rewrites the segments it touches: a collection the store
 * holds whole — a delivery not yet taken in — or a manifest an older e3 cut
 * is refused, as the door refuses it (`datasetSetStored`).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param recordName - The record, as a refusal names it
 * @param stateHash - The state the commit names, as a refusal names it
 * @param primary - The state's primary: the manifest, for a collection
 * @param declared - The record's declared type
 * @returns The refusal, or `null`
 */
async function stateRefusal(
  storage: StorageBackend,
  repo: string,
  recordName: string,
  stateHash: string,
  primary: string,
  declared: EastTypeValue,
): Promise<string | null> {
  const stored = await storedDatasetValue(storage, repo, primary);
  if (stored === null) return `the state ${stateHash} is not in the repository, whole`;
  if (!isTypeValueStructurallyEqual(stored.type, declared)) {
    return `record '${recordName}' is declared as ${printTypeValueSummary(declared, 2, 8)}, ` +
      `and the state ${stateHash} holds ${printTypeValueSummary(stored.type, 2, 8)}`;
  }
  if (!isCollectionRoot(declared)) return null;
  if (stored.manifest === null) {
    return `the state ${stateHash} holds record '${recordName}' whole, not as the manifest of its segments: ` +
      'take it in first (deliveryAdoptStored), which splits it';
  }
  const cut = manifestCutElsewhere(stored.manifest);
  if (cut === null) return null;
  return `the state ${stateHash} is a manifest cut ${cut}: an older e3 wrote it — re-create it: deploy again and import its data again`;
}

/**
 * A preview of a record commit's arguments, as its history shows them.
 *
 * @remarks
 * The arguments are one object, a beast2 `Array<Blob>` of the encoded
 * arguments, which is read only when it is at most
 * {@link RECORD_ARGS_READ_BYTES}: over it, the preview names the object and its
 * size, and no argument, so a page of history reads at most that much of each
 * commit's arguments. Each argument read gives its own type, from its
 * encoding, and its size, and one at most {@link RECORD_ARG_TEXT_BYTES} its
 * value printed as East text, cut at {@link RECORD_ARG_TEXT_CHARS} characters.
 *
 * A mutation's arguments are East values, since its program read them. A
 * system commit records its caller's as they were given, so arguments that are
 * not East values are previewed as an object too large to read is: by the
 * object and its size, and no argument.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The arguments' object, as the commit names it
 * @returns The preview
 */
export async function recordCommitArgs(storage: StorageBackend, repo: string, hash: string): Promise<RecordCommitArgs> {
  const { size } = await storage.objects.stat(repo, hash);
  const bytes = BigInt(size);
  if (size > RECORD_ARGS_READ_BYTES) return { hash, bytes, values: [] };
  const object = await storage.objects.read(repo, hash);
  let args: { arg: Uint8Array; type: EastTypeValue }[];
  try {
    if (readBeast2LogicalBytes(object, { maxTypeSectionBytes: 4096 }) > RECORD_ARGS_READ_BYTES) {
      return { hash, bytes, values: [] };
    }
    args = decodeBoundedArgsTuple(object).map((arg) => ({
      arg,
      type: readBeast2Type(arg, { maxTypeSectionBytes: RECORD_ARG_PREVIEW_MAX_TYPE_BYTES }),
    }));
  } catch {
    return { hash, bytes, values: [] };
  }
  return { hash, bytes, values: args.map(({ arg, type }) => argPreview(arg, type)) };
}

/** One argument's preview: its type, read from its encoding, and its size,
 *  and its text when it is small enough to print. */
function argPreview(arg: Uint8Array, type: EastTypeValue): RecordArgPreview {
  const bytes = BigInt(arg.length);
  if (arg.length > RECORD_ARG_TEXT_BYTES) return { type, bytes, text: '', truncated: true };
  let text: string;
  try {
    // Reject deflate bombs and oversized nested containers before decoding or printing.
    if (readBeast2LogicalBytes(arg, { maxTypeSectionBytes: RECORD_ARG_PREVIEW_MAX_TYPE_BYTES }) > RECORD_ARG_TEXT_BYTES) {
      return { type, bytes, text: '', truncated: true };
    }
    const decoded = decodeBeast2(arg, {
      limits: {
        maxTypeSectionBytes: RECORD_ARG_PREVIEW_MAX_TYPE_BYTES,
        maxEntries: RECORD_ARG_PREVIEW_MAX_ENTRIES,
        maxTotalEntries: RECORD_ARG_PREVIEW_MAX_TOTAL_ENTRIES,
        backReferences: false,
      },
    });
    text = printFor(decoded.type)(decoded.value);
  } catch {
    // An argument that exceeds preview bounds or does not print (e.g., a
    // platform function this server does not have) is previewed by type and size.
    return { type, bytes, text: '', truncated: true };
  }
  const cut = firstCodePoints(text, RECORD_ARG_TEXT_CHARS);
  return { type, bytes, text: cut, truncated: cut.length < text.length };
}

/** `text`'s first `count` characters, counting a surrogate pair as one, so a
 *  cut never splits a character. */
function firstCodePoints(text: string, count: number): string {
  let end = 0;
  for (let n = 0; n < count && end < text.length; n++) end += text.codePointAt(end)! > 0xffff ? 2 : 1;
  return text.slice(0, end);
}

/** A commit in a record's history, with its content hash. */
export interface RecordHistoryEntry {
  hash: string;
  commit: RecordCommit;
  /** A preview of the commit's arguments, when the walk was asked for them
   *  and the commit has any. */
  args?: RecordCommitArgs;
}

/** Bounded LRU memo of decoded immutable RecordCommit objects by (backend, repo,
 *  hash), keeping paginated history reads fast without unbounded memory growth. */
const RECORD_COMMITS_KEPT = 2048;
const recordCommits = hashMemo<RecordCommit>(RECORD_COMMITS_KEPT);

/** Lightweight hash-only parent link LRU (`hash -> parentHash | null`) sized
 *  strictly above {@link MAX_HISTORY_CURSOR_VERIFY_STEPS} so long cursor
 *  ownership walks never thrash the commit cache or re-read storage. */
const COMMIT_PARENTS_KEPT = 65_536;
const commitParents = hashMemo<string | null>(COMMIT_PARENTS_KEPT);

/** Maximum commits walked from head when verifying a caller-supplied `from`
 *  cursor (strictly below {@link COMMIT_PARENTS_KEPT} to prevent LRU thrashing). */
const MAX_HISTORY_CURSOR_VERIFY_STEPS = 50_000;

async function readCommitCached(storage: StorageBackend, repo: string, hash: string): Promise<RecordCommit | null> {
  if (!isObjectHash(hash)) return null;
  const key = storageMemoKey(storage, repo, hash);
  const cached = recordCommits.get(key);
  if (cached !== undefined) return cached;
  const commit = await readBoundedCommit(storage, repo, hash);
  if (commit === null) return null;
  recordCommits.set(key, commit);
  commitParents.set(key, commit.parent.type === 'some' ? commit.parent.value : null);
  return commit;
}

/** Reads a commit's parent link (`string | null`) from the lightweight parent
 *  LRU, falling back to `readCommitCached` on a miss; returns `undefined` when
 *  `hash` is missing or does not decode as a `RecordCommit`. */
async function readCommitParentCached(storage: StorageBackend, repo: string, hash: string): Promise<string | null | undefined> {
  if (!isObjectHash(hash)) return undefined;
  const key = storageMemoKey(storage, repo, hash);
  const cachedParent = commitParents.get(key);
  if (cachedParent !== undefined) return cachedParent;
  const commit = await readCommitCached(storage, repo, hash);
  if (commit === null) return undefined;
  return commit.parent.type === 'some' ? commit.parent.value : null;
}

/**
 * Walk a record's commit chain newest-first.
 *
 * @param opts.limit - Maximum commits to return (default: the whole chain)
 * @param opts.from - Commit hash to start the walk at (a cursor for paging);
 *   defaults to the record's head commit. Verified reachable from this record's
 *   current head commit so a caller cannot read commits belonging to another
 *   workspace or record. A missing/undecodable/foreign cursor (or a corrupt
 *   link mid-walk) terminates the walk rather than throwing.
 * @param opts.args - Preview each commit's arguments
 *   ({@link recordCommitArgs}), reading at most {@link OBJECT_CONCURRENCY} of
 *   them at once
 * @param opts.maxVerifySteps - Optional override for the cursor ownership walk
 *   step limit (defaults to {@link MAX_HISTORY_CURSOR_VERIFY_STEPS})
 * @throws {RecordHistoryDepthError} When `opts.from` could not be verified
 *   within the step limit because the record's commit chain extends deeper
 */
export async function recordHistory(
  storage: StorageBackend,
  repo: string,
  ws: string,
  recordName: string,
  opts: { limit?: number; from?: string; args?: boolean; maxVerifySteps?: number } = {},
): Promise<RecordHistoryEntry[]> {
  const resolved = await resolveRecord(storage, repo, ws, recordName);
  if (!resolved) return [];

  const ref = await storage.datasets.read(repo, ws, resolved.refPath);
  if (!ref || ref.type !== 'value') return [];

  const head = ref.value.versions.get(resolved.selfKeypath);
  if (head === undefined) return [];

  let next: string | undefined = head;
  if (opts.from !== undefined) {
    if (!isObjectHash(opts.from)) return [];
    if (opts.from !== head) {
      // Verify `opts.from` lies on this record's own commit chain from `head`,
      // preventing cross-workspace / cross-record commit & argument leaks without
      // pre-reading or caching unverified foreign commits.
      const rawMax = opts.maxVerifySteps;
      const maxSteps = rawMax !== undefined && Number.isFinite(rawMax)
        ? Math.max(1, Math.min(Math.trunc(rawMax), MAX_HISTORY_CURSOR_VERIFY_STEPS))
        : MAX_HISTORY_CURSOR_VERIFY_STEPS;
      let cursor: string | null = head;
      const walked = new Set<string>();
      let owned = false;
      let hitCap = false;
      for (let hops = 0; cursor !== null; hops++) {
        if (cursor === opts.from) {
          owned = true;
          break;
        }
        if (walked.has(cursor)) break;
        walked.add(cursor);
        const parent = await readCommitParentCached(storage, repo, cursor);
        if (parent === undefined || parent === null) break;
        if (hops >= maxSteps) {
          // The chain genuinely continues past `maxSteps` hops — do not mistake
          // a deeper history for end-of-chain or missing cursor.
          hitCap = true;
          break;
        }
        cursor = parent;
      }
      if (!owned) {
        if (hitCap) throw new RecordHistoryDepthError(recordName, maxSteps);
        return [];
      }
    }
    next = opts.from;
  }

  const entries: RecordHistoryEntry[] = [];
  const seen = new Set<string>();
  const limit = opts.limit ?? Infinity;
  while (next !== undefined && entries.length < limit) {
    // Bound the walk by distinct objects so a corrupted/cyclic parent can't hang.
    if (seen.has(next)) break;
    seen.add(next);
    const commit = await readCommitCached(storage, repo, next);
    if (commit === null) break; // missing object or non-commit cursor — end the walk gracefully
    entries.push({ hash: next, commit });
    next = commit.parent.type === 'some' ? commit.parent.value : undefined;
  }
  if (opts.args === true) {
    await eachAtMost(entries, OBJECT_CONCURRENCY, async (entry) => {
      if (entry.commit.args.type === 'some') entry.args = await recordCommitArgs(storage, repo, entry.commit.args.value);
    });
  }
  return entries;
}
