/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * 3-stage `TaskRunner` load engine for composite record external sources.
 *
 * Executes either:
 * - **Small-delivery incremental fast path (`deltaIr`)** when `load.deltaIr` is
 *   present, `load.partition` is `none`, the delivery fits the small threshold
 *   (`<= 4,096` rows & `<= 4 MiB`), and — for `replace` (`source.loadDiff`)
 *   mode — `oldSource` also fits the small threshold (since `replace` `deltaIr`
 *   scans `oldSource` in RAM to detect deletions, whereas `patch` `deltaIr`
 *   reads `oldSource` lazily via `tryGet`).
 * - **Bounded-RAM 3-stage pipeline** otherwise:
 *   1. Stage 1 (`primaryIr`): builds the new per-source primary manifest over
 *      `[deliveryHash, oldSourceHash]` (passing a canonical empty manifest and
 *      `partition: none` on input 1 for `replace` mode; `cut_case` on input 1
 *      for partitioned `patch` mode).
 *      If `newSourcePrimary === baseSourcePrimary`, Stages 2 and 3 are skipped
 *      and only the `$load.<source>*` / `$pending` ref slots are updated!
 *   2. Stage 2 (per-source secondary indexes): builds every declared index over
 *      `[newSourcePrimary]` ONLY (never rebuilding sibling sources), in parallel.
 *   3. Stage 3 (summary merges): merges per-source summaries via
 *      {@link mergeSummaryManifests} for summary indexes (`form.type === 'summary'`).
 *   4. Stateless Commit CAS: re-reads latest ref, checks `assertRecordIndexesMatch`
 *      and `latest.sources.get(source) === baseSourcePrimary`, splices primary
 *      (`splicePrimaryManifest`), reconciles summary `merged` (`reconcileSummaryMerged`),
 *      calls `touchReachable`, stores `$composite_record` + `$load:<source>`
 *      commit, and conditionally swings the ref via `writeIf` carrying
 *      `$load.<source>[.commit|.feed|.asOf|.execution]` and clearing `$pending`.
 *
 * Strictly portable (zero Node built-ins).
 *
 * @packageDocumentation
 */

import {
  DateTimeType,
  StringType,
  compareFor,
  decodeEastIR,
  encodeBeast2For,
  isTypeValueStructurallyEqual,
  none,
  printFor,
  printTypeValueSummary,
  readBeast2Type,
  some,
  variant,
  type EastTypeValue,
} from '@elaraai/east';
import {
  COMPOSITE_SOURCE_NAME,
  MAX_LOAD_BYTES,
  RECORD_LOAD_STDERR_MAX_BYTES,
  TASK_OBJECT_KIND,
  TaskObjectType,
  checkDatasetType,
  decodeRecordIndexObject,
  isCollectionRoot,
  manifestByteSize,
  manifestElementCount,
  nameProblem,
  type CollectionManifest,
  type CompositeRecordIndexState,
  type PartitionProgress,
  type RecordIndexObject,
  type RecordLoadExecutionRef,
  type RecordLoadJob,
  type RecordLoadKeep,
  type RecordLoadState,
  type RecordLoadSummary,
  type RecordSourceLoad,
  type TaskObject,
} from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from './concurrency.js';
import { readManifest } from './dataset-open.js';
import {
  DatasetNotFoundError,
  DatasetRefConflictError,
  DatasetTypeMismatchError,
  InvalidNameError,
  ObjectCorruptError,
  ObjectNotFoundError,
  RecordLoadExistsError,
  checkHash,
  checkId,
  checkName,
} from './errors.js';
import type { SplitScope, TaskResult, TaskRunner, UnitRequeue } from './execution/interfaces.js';
import { inputsHash } from './executions.js';
import { touchReachable } from './gc-graph.js';
import { computeHash, isObjectHash } from './objects.js';
import { DeltaConflictError, ExternalSourceWriteError, SummaryIntegrityError, applyCompositeDelta } from './record-apply.js';
import {
  mergeSummaryManifests,
  reconcileSummaryMerged,
  splicePrimaryManifest,
  type SummaryMergeOptions,
} from './record-composite.js';
import {
  actorRefusal,
  assertRecordIndexesMatch,
  casBackoffMs,
  keptObject,
  nextVersions,
  noStateYet,
  readRecordState,
  resolveRecord,
  storeCommit,
  withSharedWorkspaceLock,
  type CompositeRecordStateRefs,
  type ResolvedRecord,
} from './records.js';
import { wakeWorkspace, withRunningWork } from './running-work.js';
import { manifestCutElsewhere, storeCollection } from './store-collection.js';
import type { LockHandle, StorageBackend } from './storage/interfaces.js';
import { uuidv7, uuidv7Timestamp } from './uuid.js';

const compareString = compareFor(StringType);
const encodeTaskObject = encodeBeast2For(TaskObjectType);
const printTime = printFor(DateTimeType);

/** Small-delivery fast-path limits for incremental `deltaIr` loads. */
export const SMALL_DELIVERY_MAX_ROWS = 4_096n;
export const SMALL_DELIVERY_MAX_BYTES = 4 * 1024 * 1024;

/** Default wall-clock retry budget for Commit CAS contention (30s). */
const DEFAULT_LOAD_RETRY_MS = 30_000;
/** Default stderr tail limit read from a failed execution log (64 KiB). */
const DEFAULT_LOAD_LOG_BYTES = 64 * 1024;

// =============================================================================
// Reserved `$load.*` and `$pending` Ref Slot Helpers (Portable)
// =============================================================================

/** Reserved ref slot naming external sources pending a load, comma-separated. */
export const LOAD_PENDING_SLOT = '$pending';

/** Reserved ref slot holding the last loaded delivery object hash for `source`. */
export function loadSourceSlot(source: string): string {
  return `$load.${source}`;
}

/** Reserved ref slot holding the commit hash of the last load commit for `source`. */
export function loadCommitSlot(source: string): string {
  return `$load.${source}.commit`;
}

/** Reserved ref slot holding the encoded feed version vector for `source`. */
export function loadFeedSlot(source: string): string {
  return `$load.${source}.feed`;
}

/** Reserved ref slot holding the wall-clock timestamp of the last load for `source`. */
export function loadAsOfSlot(source: string): string {
  return `$load.${source}.asOf`;
}

/** Reserved ref slot holding the execution ID of the last successful load for `source`. */
export function loadExecutionSlot(source: string): string {
  return `$load.${source}.execution`;
}

/** Reserved ref slot holding the monotonic UUIDv7 load ID of the last manual load commit for `source` (stale-owner fence). */
export function loadIdSlot(source: string): string {
  return `$load.${source}.loadId`;
}

/**
 * Encodes a feed version vector (`.keypath -> hash`) deterministically into a
 * compact, collision-free string for `$load.<source>.feed`.
 */
export function encodeFeedSlot(vv: ReadonlyMap<string, string>): string {
  const entries = [...vv.entries()]
    .filter(([k, v]) => k.startsWith('.') && v !== '')
    .sort(([a], [b]) => compareString(a, b));
  return entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

/**
 * Decodes a `$load.<source>.feed` ref slot back into its version vector map
 * (`.` keypaths only; ignores malformed or `$`-prefixed entries).
 */
export function decodeFeedSlot(slot: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (slot === undefined || slot === '') return out;
  for (const part of slot.split('&')) {
    const eq = part.indexOf('=');
    if (eq <= 0 || eq === part.length - 1) continue;
    try {
      const k = decodeURIComponent(part.slice(0, eq));
      const v = decodeURIComponent(part.slice(eq + 1));
      if (k.startsWith('.') && v !== '') out.set(k, v);
    } catch {
      // Ignore malformed percent-escape
    }
  }
  return out;
}

/** Parses the `$pending` ref slot into a set of pending source names. */
export function pendingSourcesOf(versions: ReadonlyMap<string, string> | undefined): Set<string> {
  const slot = versions?.get(LOAD_PENDING_SLOT);
  const out = new Set<string>();
  if (slot === undefined || slot === '') return out;
  for (const name of slot.split(',')) {
    if (name !== '') out.add(name);
  }
  return out;
}

/** Returns the updated `$pending` slot value after removing `source`, or
 *  `undefined` when no pending sources remain (dropping the slot). */
export function pendingWithout(versions: ReadonlyMap<string, string> | undefined, source: string): string | undefined {
  const remaining = pendingSourcesOf(versions);
  remaining.delete(source);
  if (remaining.size === 0) return undefined;
  return [...remaining].sort(compareString).join(',');
}

// =============================================================================
// Deterministic Load Task Objects & Mode Detection
// =============================================================================

/** Module-level decoder so `keptObject`'s WeakMap caches inferred load modes across calls. */
function decodeLoadMode(bytes: Uint8Array): 'replace' | 'patch' {
  const ir = decodeEastIR(bytes).ir;
  const sig = (ir as { value: { type: EastTypeValue } }).value.type;
  const inputs = (sig.value as { inputs: readonly EastTypeValue[] }).inputs;
  return inputs.length === 2 ? 'replace' : 'patch';
}

/**
 * Infers `'replace'` (`source.loadDiff`, 2-param body `(delivery, emit)`) vs
 * `'patch'` (`source.load`, 3-param body `(delivery, oldSource, emit)`) from
 * `load.bodyIr` without changing any wire type.
 */
export async function loadSourceMode(
  storage: StorageBackend,
  repo: string,
  load: Pick<RecordSourceLoad, 'bodyIr'>,
): Promise<'replace' | 'patch'> {
  return keptObject(storage, repo, load.bodyIr, decodeLoadMode);
}

/** Builds the deterministic Stage 2 index-build `TaskObject` for one index of a composite record. */
export function buildLoadIndexTaskObject(indexObj: RecordIndexObject): TaskObject {
  const summary = indexObj.form.type === 'summary';
  return {
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: indexObj.buildIr }),
    runner: indexObj.runner,
    inputs: [{ path: [], index: none, source: none, partition: some(variant('cut', { by: [] })) }],
    output: { path: [], kind: variant('dict', { merge: summary ? some(indexObj.form.value.mergeIr) : none }) },
    role: variant('data', null),
    environment: none,
  };
}

/** Computes the deterministic Stage 2 index-build `TaskObject` hash without writing to storage. */
export function resolveLoadIndexTaskHash(indexObj: RecordIndexObject): string {
  return computeHash(encodeTaskObject(buildLoadIndexTaskObject(indexObj)));
}

/**
 * Builds the deterministic Stage 1 `TaskObject` for an external composite source.
 *
 * Parameter order matches `sourceLoadPrimaryProgram`:
 * - Input 0: `delivery` (`cut({ by })` when partitioned, else `none`)
 * - Input 1: `oldSource` (`cut_case({ by, case: sourceName })` for partitioned
 *   `'patch'` loads; ALWAYS `none` for `'replace'` loads, which ignore `_oldSource`
 *   and may receive `Array` or mismatched-key deliveries).
 */
export function buildLoadStage1TaskObject(
  sourceName: string,
  load: RecordSourceLoad,
  mode: 'replace' | 'patch',
): TaskObject {
  return {
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: load.primaryIr }),
    runner: load.runner,
    inputs: [
      {
        path: [],
        index: none,
        source: none,
        partition: load.partition.type === 'some'
          ? some(variant('cut', { by: load.partition.value.by }))
          : none,
      },
      {
        path: [],
        index: none,
        source: none,
        partition: mode === 'patch' && load.partition.type === 'some'
          ? some(variant('cut_case', { by: load.partition.value.by, case: sourceName }))
          : none,
      },
    ],
    output: { path: [], kind: variant('dict', { merge: none }) },
    role: variant('data', null),
    environment: none,
  };
}

/** Builds the deterministic small-delivery `deltaIr` `TaskObject`, or `null`
 *  when the source has no `deltaIr`. */
export function buildLoadDeltaTaskObject(load: RecordSourceLoad): TaskObject | null {
  if (load.deltaIr === '') return null;
  return {
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: load.deltaIr }),
    runner: load.runner,
    inputs: [
      { path: [], index: none, source: none, partition: none },
      { path: [], index: none, source: none, partition: none },
    ],
    output: { path: [], kind: variant('dict', { merge: none }) },
    role: variant('data', null),
    environment: none,
  };
}

/** Computes the deterministic Stage 1 `TaskObject` and its SHA-256 hash without
 *  writing to storage. */
export async function resolveLoadStage1Task(
  storage: StorageBackend,
  repo: string,
  sourceName: string,
  load: RecordSourceLoad,
): Promise<{ readonly taskHash: string; readonly mode: 'replace' | 'patch'; readonly task: TaskObject }> {
  const mode = await loadSourceMode(storage, repo, load);
  const task = buildLoadStage1TaskObject(sourceName, load, mode);
  return { taskHash: computeHash(encodeTaskObject(task)), mode, task };
}

/** Computes the deterministic `deltaIr` `TaskObject` and its SHA-256 hash
 *  without writing to storage, or `null` when `deltaIr === ''`. */
export function resolveLoadDeltaTask(
  load: RecordSourceLoad,
): { readonly taskHash: string; readonly task: TaskObject } | null {
  const task = buildLoadDeltaTaskObject(load);
  if (task === null) return null;
  return { taskHash: computeHash(encodeTaskObject(task)), task };
}

// =============================================================================
// Public Types
// =============================================================================

/** Options for {@link recordLoad}. */
export interface RecordLoadOptions {
  /** Caller identity recorded on the `$load:<source>` commit (e.g. `dataflow:<runId>`, `cli:<user>`). */
  readonly actor: string;
  /** Feed version vector recorded under `$load.<source>.feed` for fed sources. */
  readonly feedVV?: ReadonlyMap<string, string>;
  /** Dataflow node label (`<record>.<source>`) forwarded to `TaskRunner.execute`. */
  readonly taskName?: string;
  /** Bypass execution cache on Stage 1 / delta execution. */
  readonly force?: boolean;
  /** Cancellation signal. */
  readonly signal?: AbortSignal;
  /** Pass `-v` to runner processes. */
  readonly verbose?: boolean;
  /** Externally-held shared workspace lock (L2); acquired internally when omitted. */
  readonly lock?: LockHandle;
  /** Externally-held shared `TASKS_LOCK` (L1) acquired ahead of `lock`. */
  readonly tasksLock?: LockHandle;
  /** Whether to call `wakeWorkspace` on commit (default `true`; dataflow orchestrator passes `false`). */
  readonly wake?: boolean;
  /** Wall-clock budget for Commit CAS retries (default 30s). */
  readonly maxRetryMs?: number;
  /** Optional hard wall-clock budget for the entire load call. */
  readonly budgetMs?: number;
  /** Optional hard cap on CAS attempts (primarily for tests). */
  readonly maxAttempts?: number;
  /** Max stderr bytes tailed from a failed execution log (default 64 KiB). */
  readonly maxLogBytes?: number;
  /** Runner callbacks forwarded to `TaskRunner.execute`. */
  readonly onStdout?: (data: string) => void;
  readonly onStderr?: (data: string) => void;
  readonly onPartitionProgress?: (progress: PartitionProgress) => void;
  readonly onWaiting?: (needs: number | null) => void;
  readonly onRequeued?: (requeue: UnitRequeue) => void;
  readonly splitScope?: SplitScope;
  readonly whole?: boolean;
  /** Called whenever a stage yields a `(taskHash, inputsHash, executionId)` tuple so manual load workers record live/failure logs. */
  readonly onExecution?: (ref: RecordLoadExecutionRef) => void | Promise<void>;
  /** Monotonic UUIDv7 load id when executing a queued manual load (enforces record-level stale-owner fencing). */
  readonly loadId?: string;
  /** When `true`, refuse fed sources (guards queued manual loads against a redeploy turning a manual source into a fed source). */
  readonly manual?: boolean;
  /** Optional lease-validity fence invoked right before swinging the live dataset ref; returning `false` aborts commit with `{ kind: 'fenced' }`. */
  readonly beforeCommit?: () => Promise<boolean>;
}

/** Outcome of {@link recordLoad}. */
export type RecordLoadOutcome =
  | {
    readonly kind: 'committed';
    readonly commitHash: string;
    readonly parentCommitHash: string | undefined;
    readonly stateHash: string;
    readonly deliveryHash: string;
    readonly taskHash: string;
    readonly inputsHash: string;
    readonly executionId: string;
    readonly cached: boolean;
    readonly peakBytes?: number;
  }
  | {
    readonly kind: 'noop';
    readonly commitHash: string | undefined;
    readonly stateHash: string;
    readonly deliveryHash: string;
    readonly taskHash: string;
    readonly inputsHash: string;
    readonly executionId: string;
    readonly cached: boolean;
    readonly peakBytes?: number;
  }
  | {
    readonly kind: 'cancelled';
    readonly taskHash?: string;
    readonly inputsHash?: string;
    readonly executionId?: string;
  }
  | {
    readonly kind: 'fenced';
  }
  | {
    readonly kind: 'handed_back';
    readonly reason: string;
  }
  | {
    readonly kind: 'invalid';
    readonly message: string;
    readonly taskHash?: string;
    readonly inputsHash?: string;
    readonly executionId?: string;
  }
  | {
    readonly kind: 'failed';
    readonly exitCode: number;
    readonly stderr: string;
    readonly taskHash?: string;
    readonly inputsHash?: string;
    readonly executionId?: string;
  }
  | {
    readonly kind: 'conflict';
    readonly attempts: number;
    readonly detail?: string;
  };

// =============================================================================
// Helpers
// =============================================================================

const DELIVERY_HEADER_PROBES = [64 * 1024, 1024 * 1024, 16 * 1024 * 1024];

async function readDeliveryMeta(
  storage: StorageBackend,
  repo: string,
  hash: string,
): Promise<{ readonly type: EastTypeValue; readonly manifest: CollectionManifest | null; readonly small: boolean } | null> {
  let manifest: CollectionManifest | null;
  try {
    manifest = await readManifest(storage, repo, hash);
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return null;
    throw err;
  }
  if (manifest !== null) {
    const small = manifestElementCount(manifest) <= SMALL_DELIVERY_MAX_ROWS
      && manifestByteSize(manifest) <= SMALL_DELIVERY_MAX_BYTES;
    return { type: manifest.type, manifest, small };
  }
  let size: number;
  try {
    size = (await storage.objects.stat(repo, hash)).size;
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return null;
    throw err;
  }
  const small = size <= SMALL_DELIVERY_MAX_BYTES;
  let lastErr: unknown;
  for (const probe of DELIVERY_HEADER_PROBES) {
    const length = Math.min(size, probe);
    let sample: Uint8Array;
    try {
      sample = await storage.objects.readRange(repo, hash, 0, length);
    } catch (err) {
      if (err instanceof ObjectNotFoundError) return null;
      throw err;
    }
    try {
      const type = readBeast2Type(sample, { maxTypeSectionBytes: probe });
      return { type, manifest: null, small };
    } catch (err) {
      if (length >= size) {
        throw new ObjectCorruptError(hash, err instanceof Error ? err.message : String(err));
      }
      lastErr = err;
    }
  }
  throw new ObjectCorruptError(hash, lastErr instanceof Error ? lastErr.message : String(lastErr));
}

async function isSmallManifest(storage: StorageBackend, repo: string, hash: string): Promise<boolean> {
  const manifest = await readManifest(storage, repo, hash);
  if (manifest === null) return false;
  return manifestElementCount(manifest) <= SMALL_DELIVERY_MAX_ROWS
    && manifestByteSize(manifest) <= SMALL_DELIVERY_MAX_BYTES;
}

async function readFailureStderr(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  inHash: string,
  executionId: string | undefined,
  fallbackError: string | undefined,
  maxLogBytes: number,
): Promise<string> {
  let stderr = '';
  if (executionId !== undefined) {
    try {
      const { totalSize } = await storage.logs.read(repo, taskHash, inHash, executionId, 'stderr', { offset: 0, limit: 0 });
      const offset = Math.max(0, totalSize - maxLogBytes);
      stderr = (await storage.logs.read(repo, taskHash, inHash, executionId, 'stderr', { offset, limit: totalSize - offset })).data;
    } catch {
      // Ignore missing log store entry; fall back to result.error
    }
  }
  return stderr === '' ? (fallbackError ?? '') : stderr;
}

function combinePeak(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

/** Builds a bounded AbortSignal clamped to `hardDeadline` if set, paired with
 *  the caller's `signal`. Returns a cleanup function to clear timers/listeners. */
function makeBoundedSignal(
  outer: AbortSignal | undefined,
  hardDeadline: number | undefined,
): { readonly signal: AbortSignal | undefined; readonly timedOut: () => boolean; readonly dispose: () => void } {
  if (hardDeadline === undefined) {
    return { signal: outer, timedOut: () => false, dispose: () => {} };
  }
  const ctrl = new AbortController();
  let didTimeout = false;
  const onOuter = (): void => { ctrl.abort(outer?.reason); };
  if (outer?.aborted) {
    ctrl.abort(outer.reason);
    return { signal: ctrl.signal, timedOut: () => false, dispose: () => {} };
  }
  const remaining = hardDeadline - Date.now();
  if (remaining <= 0) {
    didTimeout = true;
    ctrl.abort();
    return { signal: ctrl.signal, timedOut: () => true, dispose: () => {} };
  }
  outer?.addEventListener('abort', onOuter, { once: true });
  const timer = setTimeout(() => {
    didTimeout = true;
    ctrl.abort();
  }, remaining);
  return {
    signal: ctrl.signal,
    timedOut: () => didTimeout && !(outer?.aborted ?? false),
    dispose: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onOuter);
    },
  };
}

/** Sleeps `ms` clamped to remaining `hardDeadline`, waking immediately on `signal`. */
async function sleepBounded(
  ms: number,
  hardDeadline: number | undefined,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (signal?.aborted) return;
  const wait = hardDeadline === undefined ? ms : Math.min(ms, hardDeadline - Date.now());
  if (wait <= 0) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, wait);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Updates ONLY `$load.<source>*` and `$pending` ref slots on a content-identical
 *  no-op load, without creating a commit or advancing `selfKeypath`. */
async function commitNoopSlots(
  storage: StorageBackend,
  repo: string,
  ws: string,
  recordName: string,
  resolved: ResolvedRecord,
  sourceName: string,
  baseSourcePrimary: string,
  baseLoadDelivery: string | undefined,
  baseLoadExec: string | undefined,
  deliveryHash: string,
  executionId: string,
  opts: RecordLoadOptions,
  deadline: number,
  hardDeadline: number | undefined,
  attempts: { count: number },
): Promise<
  | { readonly ok: true; readonly commitHash: string | undefined; readonly stateHash: string }
  | { readonly retryOuter: true }
  | { readonly outcome: RecordLoadOutcome }
> {
  const encodedFeed = opts.feedVV !== undefined ? encodeFeedSlot(opts.feedVV) : undefined;
  const feedSlot = loadFeedSlot(sourceName);
  for (let cas = 0; ; cas++) {
    if (opts.signal?.aborted) return { outcome: { kind: 'cancelled' } };
    if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
      return { outcome: { kind: 'conflict', attempts: attempts.count } };
    }

    const latest = await storage.datasets.readVersioned(repo, ws, resolved.refPath);
    if (!latest || latest.ref.type !== 'value') return { outcome: noStateYet(recordName) };
    const latestState = await readRecordState(storage, repo, latest.ref.value.hash);
    if (latestState.kind !== 'composite') {
      return { outcome: { kind: 'invalid', message: `record '${recordName}' is not a composite record` } };
    }
    const curVersions = latest.ref.value.versions;
    if (opts.loadId !== undefined) {
      const existingLoadId = curVersions.get(loadIdSlot(sourceName));
      if (existingLoadId !== undefined && compareString(existingLoadId, opts.loadId) >= 0) {
        return { outcome: { kind: 'fenced' } };
      }
    }
    if (
      latestState.sources.get(sourceName) !== baseSourcePrimary
      || curVersions.get(loadSourceSlot(sourceName)) !== baseLoadDelivery
      || curVersions.get(loadExecutionSlot(sourceName)) !== baseLoadExec
    ) {
      return { retryOuter: true };
    }

    const headCommit = curVersions.get(resolved.selfKeypath);
    const nextPending = pendingWithout(curVersions, sourceName);
    const desiredFeed = encodedFeed !== undefined && encodedFeed !== '' ? encodedFeed : undefined;
    const needsWrite = curVersions.get(loadSourceSlot(sourceName)) !== deliveryHash
      || curVersions.get(feedSlot) !== desiredFeed
      || curVersions.get(LOAD_PENDING_SLOT) !== nextPending
      || curVersions.get(loadExecutionSlot(sourceName)) !== executionId
      || (opts.loadId !== undefined && curVersions.get(loadIdSlot(sourceName)) !== opts.loadId);

    if (!needsWrite) {
      if (opts.signal?.aborted) return { outcome: { kind: 'cancelled' } };
      if (opts.beforeCommit !== undefined && !(await opts.beforeCommit())) {
        return {
          outcome: opts.signal?.aborted
            ? { kind: 'cancelled' }
            : { kind: 'fenced' },
        };
      }
      return { ok: true, commitHash: headCommit, stateHash: latest.ref.value.hash };
    }

    if (opts.signal?.aborted) return { outcome: { kind: 'cancelled' } };
    if (opts.beforeCommit !== undefined && !(await opts.beforeCommit())) {
      return {
        outcome: opts.signal?.aborted
          ? { kind: 'cancelled' }
          : { kind: 'fenced' },
      };
    }

    const updated = new Map(curVersions);
    updated.set(loadSourceSlot(sourceName), deliveryHash);
    updated.set(loadAsOfSlot(sourceName), printTime(new Date()));
    updated.set(loadExecutionSlot(sourceName), executionId);
    if (opts.loadId !== undefined) updated.set(loadIdSlot(sourceName), opts.loadId);
    if (desiredFeed === undefined) updated.delete(feedSlot);
    else updated.set(feedSlot, desiredFeed);
    if (nextPending === undefined) updated.delete(LOAD_PENDING_SLOT);
    else updated.set(LOAD_PENDING_SLOT, nextPending);

    try {
      await storage.datasets.writeIf(
        repo,
        ws,
        resolved.refPath,
        variant('value', { hash: latest.ref.value.hash, versions: updated }),
        latest.revision,
      );
      if (opts.wake !== false) {
        await wakeWorkspace(storage, repo, ws);
      }
      return { ok: true, commitHash: headCommit, stateHash: latest.ref.value.hash };
    } catch (err) {
      if (!(err instanceof DatasetRefConflictError)) throw err;
      attempts.count++;
      if (opts.signal?.aborted) return { outcome: { kind: 'cancelled' } };
      const budgetSpent = hardDeadline !== undefined && Date.now() >= hardDeadline;
      if ((opts.maxAttempts !== undefined && attempts.count >= opts.maxAttempts) || Date.now() >= deadline || budgetSpent) {
        return { outcome: { kind: 'conflict', attempts: attempts.count } };
      }
      await sleepBounded(casBackoffMs(cas + 1), hardDeadline, opts.signal);
    }
  }
}

// =============================================================================
// Main 3-Stage Record Load Engine
// =============================================================================

/**
 * Loads an external source of a composite record from a stored delivery object
 * (`deliveryHash`) using the 3-stage `TaskRunner` pipeline (or small-delivery
 * `deltaIr` fast path) and stateless Commit CAS reconciliation.
 *
 * @param storage - Storage backend
 * @param runner - Task runner
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param recordName - Composite record name
 * @param sourceName - External load source name declared on `recordName`
 * @param deliveryHash - Stored SHA-256 object hash of the delivery payload
 * @param opts - Actor, optional feed VV, locks, signal, and runner callbacks
 * @returns Typed load outcome carrying execution identity for workspace-scoped logs
 */
export async function recordLoad(
  storage: StorageBackend,
  runner: Pick<TaskRunner, 'execute'>,
  repo: string,
  ws: string,
  recordName: string,
  sourceName: string,
  deliveryHash: string,
  opts: RecordLoadOptions,
): Promise<RecordLoadOutcome> {
  const badActor = actorRefusal(opts.actor);
  if (badActor !== null) return { kind: 'invalid', message: badActor };
  if (!isObjectHash(deliveryHash)) {
    return { kind: 'invalid', message: `delivery hash '${deliveryHash}' is not a valid SHA-256 object hash` };
  }

  return withSharedWorkspaceLock(storage, repo, ws, opts.lock, async () => {
    const resolved = await resolveRecord(storage, repo, ws, recordName);
    if (!resolved) return { kind: 'invalid', message: `record '${recordName}' not found` };
    if (resolved.sources.size === 0) {
      return { kind: 'invalid', message: `record '${recordName}' is not a composite record` };
    }
    const sourceObj = resolved.sources.get(sourceName);
    if (sourceObj === undefined) {
      return { kind: 'invalid', message: `source '${sourceName}' not found on composite record '${recordName}'` };
    }
    if (sourceObj.kind.type !== 'load') {
      return { kind: 'invalid', message: `source '${sourceName}' on record '${recordName}' is a mutations source, not an external load source` };
    }
    const loadSpec = sourceObj.kind.value;
    if (opts.manual === true && loadSpec.feed.type === 'some') {
      return {
        kind: 'invalid',
        message: `source '${sourceName}' on record '${recordName}' is fed by the dataflow, not a manual load source`,
      };
    }

    // Validate delivery object exists and matches declared deliveryType before running any unit.
    let deliveryMeta: { readonly type: EastTypeValue; readonly manifest: CollectionManifest | null; readonly small: boolean } | null;
    try {
      deliveryMeta = await readDeliveryMeta(storage, repo, deliveryHash);
    } catch (err) {
      if (err instanceof ObjectCorruptError) {
        return { kind: 'invalid', message: `delivery object '${deliveryHash}' for '${recordName}.${sourceName}' is not a valid beast2 value: ${err.reason}` };
      }
      throw err;
    }
    if (deliveryMeta === null) {
      return { kind: 'invalid', message: `delivery object '${deliveryHash}' for '${recordName}.${sourceName}' is missing or not a valid beast2 value` };
    }
    if (!isTypeValueStructurallyEqual(deliveryMeta.type, loadSpec.deliveryType)) {
      return {
        kind: 'invalid',
        message: `delivery for '${recordName}.${sourceName}' holds ${printTypeValueSummary(deliveryMeta.type, 2, 8)}, ` +
          `expected ${printTypeValueSummary(loadSpec.deliveryType, 2, 8)}`,
      };
    }

    const mode = await loadSourceMode(storage, repo, loadSpec);
    const stage1TaskObj = buildLoadStage1TaskObject(sourceName, loadSpec, mode);
    const deltaTaskObj = buildLoadDeltaTaskObject(loadSpec);

    // Pre-decode declared index objects once in deterministic key order.
    const indexNames = [...resolved.indexes.keys()].sort(compareString);
    const indexObjs = new Map<string, RecordIndexObject>();
    await eachAtMost(indexNames, OBJECT_CONCURRENCY, async (idxName) => {
      const idxHash = resolved.indexes.get(idxName)!;
      indexObjs.set(idxName, await keptObject(storage, repo, idxHash, decodeRecordIndexObject));
    });

    const maxLogBytes = opts.maxLogBytes ?? DEFAULT_LOAD_LOG_BYTES;
    const deadline = Date.now() + (opts.maxRetryMs ?? DEFAULT_LOAD_RETRY_MS);
    const hardDeadline = opts.budgetMs !== undefined ? Date.now() + opts.budgetMs : undefined;
    let emptyPrimaryHash: string | undefined;
    let stage1TaskHash: string | undefined;
    let deltaTaskHash: string | undefined;

    const getEmptyPrimary = async (): Promise<string> => {
      emptyPrimaryHash ??= await storeCollection(storage, repo, resolved.type, []);
      return emptyPrimaryHash;
    };

    const attempts = { count: 0 };
    let forceRetry = false;

    for (let outerAttempt = 1; ; outerAttempt++) {
      if (opts.signal?.aborted) return { kind: 'cancelled' };
      if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
        return { kind: 'conflict', attempts: attempts.count };
      }

      const existing = await storage.datasets.readVersioned(repo, ws, resolved.refPath);
      if (!existing || existing.ref.type !== 'value') return noStateYet(recordName);

      if (opts.loadId !== undefined) {
        const existingLoadId = existing.ref.value.versions.get(loadIdSlot(sourceName));
        if (existingLoadId !== undefined && compareString(existingLoadId, opts.loadId) >= 0) {
          return { kind: 'fenced' };
        }
      }

      const baseState = await readRecordState(storage, repo, existing.ref.value.hash);
      if (baseState.kind !== 'composite') {
        throw new Error(`composite record '${recordName}' stored state is not a '$composite_record' envelope — redeploy`);
      }
      assertRecordIndexesMatch(recordName, resolved.indexes, baseState.indexes);
      const baseSourcePrimary = baseState.sources.get(sourceName);
      if (baseSourcePrimary === undefined) {
        throw new Error(`composite record '${recordName}' stored state is missing source '${sourceName}' — redeploy`);
      }
      const baseLoadDelivery = existing.ref.value.versions.get(loadSourceSlot(sourceName));
      const baseLoadExec = existing.ref.value.versions.get(loadExecutionSlot(sourceName));
      const effectiveForce = forceRetry ? true : opts.force;

      // Decide small-delivery incremental delta path vs bounded-RAM 3-stage pipeline.
      let tryDelta = deltaTaskObj !== null
        && loadSpec.partition.type === 'none'
        && deliveryMeta.small;
      if (tryDelta && mode === 'replace') {
        // `replace` deltaIr iterates ALL of oldSource in RAM to emit deletions;
        // gate it on oldSource also being small.
        tryDelta = await isSmallManifest(storage, repo, baseSourcePrimary);
      }

      let primaryTaskHash: string;
      let primaryInputsHash: string;
      let primaryExecutionId: string;
      let allCached = true;
      let peakBytes: number | undefined;

      let newSourcePrimary: string | undefined;
      let newSourceIndexes = new Map<string, string>();
      const baseSummarySources = new Map<string, Map<string, string>>();
      const candidateSummaryMerged = new Map<string, string>();
      let deltaHash: string | undefined;
      let ranThreeStage = false;

      if (tryDelta) {
        deltaTaskHash ??= await storage.objects.write(repo, encodeTaskObject(deltaTaskObj!));
        const deltaInputs = [deliveryHash, baseSourcePrimary];
        const deltaInHash = inputsHash(deltaInputs);
        const bounded = makeBoundedSignal(opts.signal, hardDeadline);
        let deltaRes: TaskResult;
        try {
          deltaRes = await runner.execute(storage, deltaTaskHash, deltaInputs, {
            ...(effectiveForce !== undefined && { force: effectiveForce }),
            ...(opts.verbose !== undefined && { verbose: opts.verbose }),
            ...(opts.taskName !== undefined && { taskName: opts.taskName }),
            ...(bounded.signal !== undefined && { signal: bounded.signal }),
            ...(opts.onStdout !== undefined && { onStdout: opts.onStdout }),
            ...(opts.onStderr !== undefined && { onStderr: opts.onStderr }),
            ...(opts.onWaiting !== undefined && { onWaiting: opts.onWaiting }),
            anyRuntime: true,
          });
        } finally {
          bounded.dispose();
        }
        if (deltaRes.handedBack !== undefined) return { kind: 'handed_back', reason: deltaRes.handedBack };
        if (deltaRes.executionId !== '' && opts.onExecution !== undefined) {
          await opts.onExecution({ taskHash: deltaTaskHash, inputsHash: deltaInHash, executionId: deltaRes.executionId });
        }
        if (deltaRes.cancelled) {
          if (bounded.timedOut()) return { kind: 'conflict', attempts: attempts.count };
          return { kind: 'cancelled', taskHash: deltaTaskHash, inputsHash: deltaInHash, executionId: deltaRes.executionId };
        }
        if (deltaRes.state !== 'success' || deltaRes.outputHash === undefined) {
          const stderr = await readFailureStderr(storage, repo, deltaTaskHash, deltaInHash, deltaRes.executionId, deltaRes.error, maxLogBytes);
          return {
            kind: 'failed',
            exitCode: deltaRes.exitCode ?? -1,
            stderr,
            taskHash: deltaTaskHash,
            inputsHash: deltaInHash,
            executionId: deltaRes.executionId,
          };
        }

        // Verify the emitted delta itself fits the small-delivery threshold
        // before running in-process `applyCompositeDelta` (a tiny control
        // delivery can emit a huge delta via `current.each`).
        if (!(await isSmallManifest(storage, repo, deltaRes.outputHash))) {
          ranThreeStage = true;
        } else {
          primaryTaskHash = deltaTaskHash;
          primaryInputsHash = deltaInHash;
          primaryExecutionId = deltaRes.executionId;
          allCached = deltaRes.cached;
          peakBytes = combinePeak(peakBytes, deltaRes.peakBytes);

          try {
            const applied = await applyCompositeDelta(storage, repo, baseState, deltaRes.outputHash, new Set([sourceName]));
            deltaHash = deltaRes.outputHash;
            newSourcePrimary = applied.sources.get(sourceName) ?? baseSourcePrimary;
            for (const idxName of indexNames) {
              const baseIdx = baseState.indexes.get(idxName)!;
              const idxDelta = applied.indexes.get(idxName);
              const updatedSourceIdx = idxDelta?.sources.get(sourceName) ?? baseIdx.sources.get(sourceName)!;
              newSourceIndexes.set(idxName, updatedSourceIdx);
              if (baseIdx.merged.type === 'some') {
                const candSources = new Map(baseIdx.sources);
                candSources.set(sourceName, updatedSourceIdx);
                baseSummarySources.set(idxName, candSources);
                candidateSummaryMerged.set(idxName, idxDelta?.merged ?? baseIdx.merged.value);
              }
            }
          } catch (err) {
            if (err instanceof ExternalSourceWriteError) {
              return { kind: 'invalid', message: err.message, taskHash: deltaTaskHash, inputsHash: deltaInHash, executionId: deltaRes.executionId };
            }
            if (err instanceof SummaryIntegrityError || err instanceof DeltaConflictError) {
              // Fall back to bounded-RAM 3-stage pipeline so exact Stage 3 merge eliminates
              // non-associative intermediate overflow false positives or delta conflicts.
              newSourcePrimary = undefined;
              newSourceIndexes = new Map();
              baseSummarySources.clear();
              candidateSummaryMerged.clear();
              deltaHash = undefined;
              ranThreeStage = true;
            } else {
              throw err;
            }
          }
        }
      } else {
        ranThreeStage = true;
      }

      if (ranThreeStage) {
        if (opts.signal?.aborted) return { kind: 'cancelled' };
        if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
          return { kind: 'conflict', attempts: attempts.count };
        }
        // ── Stage 1: Primary build for `sourceName` ─────────────────────────
        stage1TaskHash ??= await storage.objects.write(repo, encodeTaskObject(stage1TaskObj));
        const stage1OldInput = mode === 'replace' ? await getEmptyPrimary() : baseSourcePrimary;
        const stage1Inputs = [deliveryHash, stage1OldInput];
        const stage1InHash = inputsHash(stage1Inputs);
        const bounded1 = makeBoundedSignal(opts.signal, hardDeadline);
        let stage1Res: TaskResult;
        try {
          stage1Res = await runner.execute(storage, stage1TaskHash, stage1Inputs, {
            ...(effectiveForce !== undefined && { force: effectiveForce }),
            ...(opts.verbose !== undefined && { verbose: opts.verbose }),
            ...(opts.taskName !== undefined && { taskName: opts.taskName }),
            ...(bounded1.signal !== undefined && { signal: bounded1.signal }),
            ...(opts.onStdout !== undefined && { onStdout: opts.onStdout }),
            ...(opts.onStderr !== undefined && { onStderr: opts.onStderr }),
            ...(opts.onPartitionProgress !== undefined && { onPartitionProgress: opts.onPartitionProgress }),
            ...(opts.onWaiting !== undefined && { onWaiting: opts.onWaiting }),
            ...(opts.onRequeued !== undefined && { onRequeued: opts.onRequeued }),
            ...(opts.splitScope !== undefined && { splitScope: opts.splitScope }),
            ...(opts.whole !== undefined && { whole: opts.whole }),
            anyRuntime: true,
          });
        } finally {
          bounded1.dispose();
        }
        if (stage1Res.handedBack !== undefined) return { kind: 'handed_back', reason: stage1Res.handedBack };
        if (stage1Res.executionId !== '' && opts.onExecution !== undefined) {
          await opts.onExecution({ taskHash: stage1TaskHash, inputsHash: stage1InHash, executionId: stage1Res.executionId });
        }
        if (stage1Res.cancelled) {
          if (bounded1.timedOut()) return { kind: 'conflict', attempts: attempts.count };
          return { kind: 'cancelled', taskHash: stage1TaskHash, inputsHash: stage1InHash, executionId: stage1Res.executionId };
        }
        if (stage1Res.state !== 'success' || stage1Res.outputHash === undefined) {
          const stderr = await readFailureStderr(storage, repo, stage1TaskHash, stage1InHash, stage1Res.executionId, stage1Res.error, maxLogBytes);
          return {
            kind: 'failed',
            exitCode: stage1Res.exitCode ?? -1,
            stderr,
            taskHash: stage1TaskHash,
            inputsHash: stage1InHash,
            executionId: stage1Res.executionId,
          };
        }

        primaryTaskHash = stage1TaskHash;
        primaryInputsHash = stage1InHash;
        primaryExecutionId = stage1Res.executionId;
        allCached = stage1Res.cached;
        peakBytes = combinePeak(peakBytes, stage1Res.peakBytes);
        newSourcePrimary = stage1Res.outputHash;
      }

      // ── No-op shortcut: source primary manifest unchanged ─────────────────
      if (newSourcePrimary === baseSourcePrimary) {
        const noop = await commitNoopSlots(
          storage, repo, ws, recordName, resolved, sourceName,
          baseSourcePrimary, baseLoadDelivery, baseLoadExec,
          deliveryHash, primaryExecutionId!,
          opts, deadline, hardDeadline, attempts,
        );
        if ('retryOuter' in noop) {
          attempts.count++;
          if (opts.signal?.aborted) return { kind: 'cancelled' };
          const budgetSpent = hardDeadline !== undefined && Date.now() >= hardDeadline;
          if ((opts.maxAttempts !== undefined && attempts.count >= opts.maxAttempts) || Date.now() >= deadline || budgetSpent) {
            return { kind: 'conflict', attempts: attempts.count };
          }
          await sleepBounded(casBackoffMs(outerAttempt), hardDeadline, opts.signal);
          continue;
        }
        if ('outcome' in noop) return noop.outcome;
        return {
          kind: 'noop',
          commitHash: noop.commitHash,
          stateHash: noop.stateHash,
          deliveryHash,
          taskHash: primaryTaskHash!,
          inputsHash: primaryInputsHash!,
          executionId: primaryExecutionId!,
          cached: allCached,
          ...(peakBytes !== undefined && { peakBytes }),
        };
      }

      // ── Stage 2 (per-source secondary indexes) & Stage 3 (summary merge) ──
      if (ranThreeStage && indexNames.length > 0) {
        if (opts.signal?.aborted) return { kind: 'cancelled' };
        if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
          return { kind: 'conflict', attempts: attempts.count };
        }
        const stage2Abort = new AbortController();
        const onOuterStage2 = (): void => { stage2Abort.abort(opts.signal?.reason); };
        opts.signal?.addEventListener('abort', onOuterStage2, { once: true });
        const stage2Waiting = new Map<string, number>();
        const reportStage2Wait = (idxName: string, needs: number | null): void => {
          if (opts.onWaiting === undefined) return;
          if (needs === null) stage2Waiting.delete(idxName);
          else stage2Waiting.set(idxName, needs);
          if (stage2Waiting.size === 0) opts.onWaiting(null);
          else opts.onWaiting(Math.max(...stage2Waiting.values()));
        };
        let stage2Failure: RecordLoadOutcome | undefined;
        try {
          await eachAtMost(indexNames, OBJECT_CONCURRENCY, async (idxName) => {
            if (stage2Failure !== undefined || stage2Abort.signal.aborted) return;
            const indexObj = indexObjs.get(idxName)!;
            const indexTaskHash = await storage.objects.write(repo, encodeTaskObject(buildLoadIndexTaskObject(indexObj)));
            const bounded2 = makeBoundedSignal(stage2Abort.signal, hardDeadline);
            let res: TaskResult;
            try {
              res = await runner.execute(storage, indexTaskHash, [newSourcePrimary!], {
                ...(effectiveForce && { force: true }),
                ...(opts.verbose !== undefined && { verbose: opts.verbose }),
                ...(opts.taskName !== undefined && { taskName: opts.taskName }),
                ...(bounded2.signal !== undefined && { signal: bounded2.signal }),
                ...(opts.onPartitionProgress !== undefined && { onPartitionProgress: opts.onPartitionProgress }),
                ...(opts.onWaiting !== undefined && { onWaiting: (n) => reportStage2Wait(idxName, n) }),
                ...(opts.onRequeued !== undefined && { onRequeued: opts.onRequeued }),
                ...(opts.splitScope !== undefined && { splitScope: opts.splitScope }),
                ...(opts.whole !== undefined && { whole: opts.whole }),
                anyRuntime: true,
              });
            } finally {
              reportStage2Wait(idxName, null);
              bounded2.dispose();
            }
            if (res.handedBack !== undefined) {
              stage2Failure ??= { kind: 'handed_back', reason: res.handedBack };
              stage2Abort.abort();
              return;
            }
            if (res.cancelled) {
              if (stage2Failure === undefined) {
                stage2Failure = bounded2.timedOut()
                  ? { kind: 'conflict', attempts: attempts.count }
                  : { kind: 'cancelled', taskHash: indexTaskHash, inputsHash: inputsHash([newSourcePrimary!]), executionId: res.executionId };
                stage2Abort.abort();
              }
              return;
            }
            if (res.state !== 'success' || res.outputHash === undefined) {
              const idxInHash = inputsHash([newSourcePrimary!]);
              const stderr = await readFailureStderr(storage, repo, indexTaskHash, idxInHash, res.executionId, res.error, maxLogBytes);
              if (stage2Failure === undefined) {
                stage2Failure = {
                  kind: 'failed',
                  exitCode: res.exitCode ?? -1,
                  stderr: `building index '${idxName}' for '${recordName}.${sourceName}': ${stderr}`,
                  taskHash: indexTaskHash,
                  inputsHash: idxInHash,
                  executionId: res.executionId,
                };
                stage2Abort.abort();
              }
              return;
            }
            allCached = allCached && res.cached;
            peakBytes = combinePeak(peakBytes, res.peakBytes);
            newSourceIndexes.set(idxName, res.outputHash);
          });
        } finally {
          opts.signal?.removeEventListener('abort', onOuterStage2);
        }
        if (stage2Failure !== undefined) return stage2Failure;
        if (opts.signal?.aborted) return { kind: 'cancelled' };

        // Stage 3: materialize candidate summary `merged` over `baseState` + `newSourceIndexes`
        for (const idxName of indexNames) {
          if (opts.signal?.aborted) return { kind: 'cancelled' };
          if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
            return { kind: 'conflict', attempts: attempts.count };
          }
          const indexObj = indexObjs.get(idxName)!;
          if (indexObj.form.type !== 'summary') continue;
          const baseIdx = baseState.indexes.get(idxName)!;
          const candSources = new Map(baseIdx.sources);
          candSources.set(sourceName, newSourceIndexes.get(idxName)!);
          const bounded3 = makeBoundedSignal(opts.signal, hardDeadline);
          try {
            const mergeOpts: SummaryMergeOptions = {
              ...(bounded3.signal !== undefined && { signal: bounded3.signal }),
              ...(opts.verbose !== undefined && { verbose: opts.verbose }),
              ...(opts.taskName !== undefined && { taskName: opts.taskName }),
              ...(opts.onPartitionProgress !== undefined && { onPartitionProgress: opts.onPartitionProgress }),
              ...(opts.onWaiting !== undefined && { onWaiting: opts.onWaiting }),
              ...(opts.onRequeued !== undefined && { onRequeued: opts.onRequeued }),
              ...(opts.splitScope !== undefined && { splitScope: opts.splitScope }),
              ...(opts.whole !== undefined && { whole: opts.whole }),
            };
            const merged = await mergeSummaryManifests(storage, runner, repo, indexObj, candSources, mergeOpts);
            if ('handedBack' in merged) return { kind: 'handed_back', reason: merged.handedBack };
            if ('cancelled' in merged) {
              if (bounded3.timedOut()) return { kind: 'conflict', attempts: attempts.count };
              return {
                kind: 'cancelled',
                ...(merged.taskHash !== undefined && { taskHash: merged.taskHash }),
                ...(merged.inputsHash !== undefined && { inputsHash: merged.inputsHash }),
                ...(merged.executionId !== undefined && { executionId: merged.executionId }),
              };
            }
            if ('failure' in merged) {
              if (bounded3.timedOut()) return { kind: 'conflict', attempts: attempts.count };
              return merged.failure;
            }
            allCached = allCached && (merged.cached ?? false);
            peakBytes = combinePeak(peakBytes, merged.peakBytes);
            baseSummarySources.set(idxName, candSources);
            candidateSummaryMerged.set(idxName, merged.merged);
          } finally {
            bounded3.dispose();
          }
        }
      }

      // ── Stage 4: Stateless Commit CAS with Sibling Reconciliation ─────────
      let retryOuter = false;
      for (let casAttempt = 0; ; casAttempt++) {
        if (opts.signal?.aborted) return { kind: 'cancelled' };
        if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
          return { kind: 'conflict', attempts: attempts.count };
        }

        // After a multi-stage load, always re-read the live ref on casAttempt=0
        // so concurrent `own` commits during Stages 1-3 reconcile cleanly on the first write.
        const latest = (casAttempt === 0 && !ranThreeStage)
          ? existing
          : await storage.datasets.readVersioned(repo, ws, resolved.refPath);
        if (!latest || latest.ref.type !== 'value') return noStateYet(recordName);

        const latestState = (casAttempt === 0 && !ranThreeStage)
          ? baseState
          : await readRecordState(storage, repo, latest.ref.value.hash);
        if (latestState.kind !== 'composite') {
          throw new Error(`composite record '${recordName}' stored state is not a '$composite_record' envelope — redeploy`);
        }
        assertRecordIndexesMatch(recordName, resolved.indexes, latestState.indexes);

        // Record-level stale-owner fence: if a newer manual load already committed
        // for this source, refuse to retry or overwrite its state.
        if (opts.loadId !== undefined) {
          const existingLoadId = latest.ref.value.versions.get(loadIdSlot(sourceName));
          if (existingLoadId !== undefined && compareString(existingLoadId, opts.loadId) >= 0) {
            return { kind: 'fenced' };
          }
        }

        // If the SAME source moved concurrently (including ABA delivery/exec changes),
        // re-run from the outer loop so we never overwrite a newer load out of order.
        if (
          latestState.sources.get(sourceName) !== baseSourcePrimary
          || latest.ref.value.versions.get(loadSourceSlot(sourceName)) !== baseLoadDelivery
          || latest.ref.value.versions.get(loadExecutionSlot(sourceName)) !== baseLoadExec
        ) {
          retryOuter = true;
          break;
        }

        const nextSources = new Map(latestState.sources);
        nextSources.set(sourceName, newSourcePrimary!);
        const nextPrimary = await splicePrimaryManifest(storage, repo, nextSources, resolved.type);

        const nextIndexes = new Map<string, CompositeRecordIndexState>();
        const newlyReconciledMerged: string[] = [];
        for (const idxName of indexNames) {
          const latestIdx = latestState.indexes.get(idxName)!;
          const updatedSources = new Map(latestIdx.sources);
          updatedSources.set(sourceName, newSourceIndexes.get(idxName)!);
          if (latestIdx.merged.type === 'none') {
            nextIndexes.set(idxName, { index: latestIdx.index, sources: updatedSources, merged: none });
          } else {
            const indexObj = indexObjs.get(idxName)!;
            const boundedRec = makeBoundedSignal(opts.signal, hardDeadline);
            try {
              const mergeOpts: SummaryMergeOptions = {
                ...(boundedRec.signal !== undefined && { signal: boundedRec.signal }),
                ...(opts.verbose !== undefined && { verbose: opts.verbose }),
                ...(opts.taskName !== undefined && { taskName: opts.taskName }),
                ...(opts.onPartitionProgress !== undefined && { onPartitionProgress: opts.onPartitionProgress }),
                ...(opts.onWaiting !== undefined && { onWaiting: opts.onWaiting }),
                ...(opts.onRequeued !== undefined && { onRequeued: opts.onRequeued }),
                ...(opts.splitScope !== undefined && { splitScope: opts.splitScope }),
                ...(opts.whole !== undefined && { whole: opts.whole }),
              };
              const reconciled = await reconcileSummaryMerged(
                storage,
                runner,
                repo,
                idxName,
                indexObj,
                baseSummarySources.get(idxName)!,
                candidateSummaryMerged.get(idxName)!,
                updatedSources,
                sourceName,
                mergeOpts,
              );
              if ('handedBack' in reconciled) return { kind: 'handed_back', reason: reconciled.handedBack };
              if ('cancelled' in reconciled) {
                if (boundedRec.timedOut()) return { kind: 'conflict', attempts: attempts.count };
                return {
                  kind: 'cancelled',
                  ...(reconciled.taskHash !== undefined && { taskHash: reconciled.taskHash }),
                  ...(reconciled.inputsHash !== undefined && { inputsHash: reconciled.inputsHash }),
                  ...(reconciled.executionId !== undefined && { executionId: reconciled.executionId }),
                };
              }
              if ('failure' in reconciled) {
                if (boundedRec.timedOut()) return { kind: 'conflict', attempts: attempts.count };
                return reconciled.failure;
              }
              if (reconciled.cached !== undefined) allCached = allCached && reconciled.cached;
              peakBytes = combinePeak(peakBytes, reconciled.peakBytes);
              newlyReconciledMerged.push(reconciled.merged);
              nextIndexes.set(idxName, { index: latestIdx.index, sources: updatedSources, merged: some(reconciled.merged) });
            } finally {
              boundedRec.dispose();
            }
          }
        }

        const nextState: CompositeRecordStateRefs = {
          kind: 'composite',
          primary: nextPrimary,
          sources: nextSources,
          indexes: nextIndexes,
        };
        const now = new Date();
        const prevCommit = latest.ref.value.versions.get(resolved.selfKeypath);
        const { stateHash: newStateHash, commitHash } = await storeCommit(
          storage,
          repo,
          nextState,
          {
            parent: prevCommit !== undefined ? some(prevCommit) : none,
            mutation: `$load:${sourceName}`,
            actor: opts.actor,
            at: now,
            delta: deltaHash !== undefined ? some(deltaHash) : none,
          },
        );

        // Touch ONLY the newly produced/reconciled roots (never `commitHash`,
        // avoiding O(history) walks across sibling sources & prior commits),
        // and verify every object is intact before swinging the live ref!
        const newRoots = [
          newSourcePrimary!,
          ...newSourceIndexes.values(),
          nextPrimary,
          ...newlyReconciledMerged,
          ...(deltaHash !== undefined ? [deltaHash] : []),
        ];
        const intact = await touchReachable(storage, repo, newRoots);
        if (!intact) {
          forceRetry = true;
          retryOuter = true;
          break;
        }

        const encodedFeed = opts.feedVV !== undefined ? encodeFeedSlot(opts.feedVV) : '';
        const owned: Record<string, string | undefined> = {
          [loadSourceSlot(sourceName)]: deliveryHash,
          [loadCommitSlot(sourceName)]: commitHash,
          [loadAsOfSlot(sourceName)]: printTime(now),
          [loadExecutionSlot(sourceName)]: primaryExecutionId!,
          ...(opts.loadId !== undefined ? { [loadIdSlot(sourceName)]: opts.loadId } : {}),
          [loadFeedSlot(sourceName)]: encodedFeed !== '' ? encodedFeed : undefined,
          [LOAD_PENDING_SLOT]: pendingWithout(latest.ref.value.versions, sourceName),
        };
        const versions = nextVersions(latest.ref.value.versions, resolved.selfKeypath, commitHash, owned);

        // Final lease & abort fence immediately before swinging the live ref.
        if (opts.signal?.aborted) return { kind: 'cancelled' };
        if (opts.beforeCommit !== undefined && !(await opts.beforeCommit())) {
          return opts.signal?.aborted
            ? { kind: 'cancelled' }
            : { kind: 'fenced' };
        }

        try {
          await storage.datasets.writeIf(
            repo,
            ws,
            resolved.refPath,
            variant('value', { hash: newStateHash, versions }),
            latest.revision,
          );
          if (opts.wake !== false) {
            await wakeWorkspace(storage, repo, ws);
          }
          return {
            kind: 'committed',
            commitHash,
            parentCommitHash: prevCommit,
            stateHash: newStateHash,
            deliveryHash,
            taskHash: primaryTaskHash!,
            inputsHash: primaryInputsHash!,
            executionId: primaryExecutionId!,
            cached: allCached,
            ...(peakBytes !== undefined && { peakBytes }),
          };
        } catch (err) {
          if (!(err instanceof DatasetRefConflictError)) throw err;
          attempts.count++;
          if (opts.signal?.aborted) return { kind: 'cancelled' };
          const budgetSpent = hardDeadline !== undefined && Date.now() >= hardDeadline;
          if ((opts.maxAttempts !== undefined && attempts.count >= opts.maxAttempts) || Date.now() >= deadline || budgetSpent) {
            return { kind: 'conflict', attempts: attempts.count };
          }
          await sleepBounded(casBackoffMs(casAttempt + 1), hardDeadline, opts.signal);
        }
      }

      if (retryOuter) {
        attempts.count++;
        if (opts.signal?.aborted) return { kind: 'cancelled' };
        const budgetSpent = hardDeadline !== undefined && Date.now() >= hardDeadline;
        if ((opts.maxAttempts !== undefined && attempts.count >= opts.maxAttempts) || Date.now() >= deadline || budgetSpent) {
          return { kind: 'conflict', attempts: attempts.count };
        }
        await sleepBounded(casBackoffMs(outerAttempt), hardDeadline, opts.signal);
      }
    }
  }, opts.tasksLock);
}

/**
 * Advances only the `$load.<source>.feed` slot on a composite record ref when
 * a content-identical fed delivery (`$load.<source> === deliveryHash` and
 * `source` not in `$pending`) arrives from a newer upstream feed version vector.
 *
 * Never creates a new commit, never re-runs the load transform (preventing
 * double-application on `patch` sources), and fails cleanly (`false`) if the
 * record's loaded delivery hash moved concurrently so the caller can fall back
 * to a full `recordLoad`.
 */
export async function recordAdvanceLoadFeed(
  storage: StorageBackend,
  repo: string,
  ws: string,
  recordName: string,
  sourceName: string,
  deliveryHash: string,
  feedVV: ReadonlyMap<string, string>,
  options?: {
    readonly lock?: LockHandle;
    readonly tasksLock?: LockHandle;
    readonly maxAttempts?: number;
    readonly maxRetryMs?: number;
  },
): Promise<boolean> {
  checkName('workspace', ws);
  const recProblem = nameProblem('package', recordName);
  if (recProblem !== null) {
    throw new Error(`invalid record name '${recordName}': ${recProblem}`);
  }
  if (!COMPOSITE_SOURCE_NAME.test(sourceName)) {
    throw new Error(`invalid composite source name '${sourceName}'`);
  }
  const refPath = `records/${recordName}`;
  const encodedFeed = encodeFeedSlot(feedVV);
  const desiredFeed = encodedFeed !== '' ? encodedFeed : undefined;
  const feedSlot = loadFeedSlot(sourceName);
  const srcSlot = loadSourceSlot(sourceName);
  const maxAttempts = options?.maxAttempts ?? 16;
  const deadline = Date.now() + (options?.maxRetryMs ?? DEFAULT_LOAD_RETRY_MS);

  const run = async (): Promise<boolean> => {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const latest = await storage.datasets.readVersioned(repo, ws, refPath);
      if (!latest || latest.ref.type !== 'value') return false;
      const curVersions = latest.ref.value.versions;
      if (curVersions.get(srcSlot) !== deliveryHash) return false;
      if (pendingSourcesOf(curVersions).has(sourceName)) return false;
      if (curVersions.get(feedSlot) === desiredFeed) return true;

      const updated = new Map(curVersions);
      if (desiredFeed === undefined) updated.delete(feedSlot);
      else updated.set(feedSlot, desiredFeed);
      try {
        await storage.datasets.writeIf(
          repo,
          ws,
          refPath,
          variant('value', { hash: latest.ref.value.hash, versions: updated }),
          latest.revision,
        );
        return true;
      } catch (err) {
        if (!(err instanceof DatasetRefConflictError)) throw err;
        if (Date.now() >= deadline) return false;
        await new Promise((resolve) => setTimeout(resolve, casBackoffMs(attempt + 1)));
      }
    }
    return false;
  };

  return withSharedWorkspaceLock(storage, repo, ws, options?.lock, run, options?.tasksLock);
}

// =============================================================================
// Manual Composite-Record Load Queue Helpers (Portable)
// =============================================================================

/** Default retention windows for manual composite-record load jobs (24h succeeded, 7d failed). */
export const DEFAULT_RECORD_LOAD_KEEP: RecordLoadKeep = {
  succeeded: BigInt(24 * 60 * 60 * 1000),
  failed:    BigInt(7 * 24 * 60 * 60 * 1000),
};

/** Default active queue window while a load is `queued` / `running` (7 days + keep.failed). */
const QUEUED_LOAD_TTL_PADDING_MS = 7 * 24 * 60 * 60 * 1000;
/** Max allowed retention window on a load job (10 years) so `Date` arithmetic cannot overflow. */
const MAX_RECORD_LOAD_KEEP_MS = BigInt(10 * 365 * 24 * 60 * 60 * 1000);
/** Maximum allowed clock skew for caller-supplied UUIDv7 load IDs (60s) to prevent FIFO jumping or list pinning. */
export const LOAD_ID_CLOCK_SKEW_MS = 60_000;

/** Truncates UTF-8 text to at most `maxBytes` bytes without splitting a multi-byte code point. */
function truncateUtf8(text: string, maxBytes: number): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return new TextDecoder().decode(bytes.subarray(0, end));
}

function sameSubmitParams(
  existing: RecordLoadJob,
  recordName: string,
  sourceName: string,
  deliveryHash: string,
  actor: string,
  force: boolean,
  verbose: boolean,
): boolean {
  return existing.record === recordName
    && existing.source === sourceName
    && existing.deliveryHash === deliveryHash
    && existing.actor === actor
    && existing.force === force
    && existing.verbose === verbose;
}

/**
 * Resolves a manual external source on a deployed composite record and returns
 * its declared delivery type, refusing solution sources and fed sources.
 */
export async function resolveManualSourceDeliveryType(
  storage: StorageBackend,
  repo: string,
  ws: string,
  recordName: string,
  sourceName: string,
): Promise<{ readonly deliveryType: EastTypeValue; readonly address: string }> {
  checkName('workspace', ws);
  checkName('record', recordName);
  if (!COMPOSITE_SOURCE_NAME.test(sourceName)) {
    throw new InvalidNameError('source', sourceName, 'is not a valid composite source identifier');
  }
  const resolved = await resolveRecord(storage, repo, ws, recordName);
  if (resolved === null) {
    throw new DatasetNotFoundError(ws, `records.${recordName}`);
  }
  const src = resolved.sources.get(sourceName);
  if (src === undefined) {
    throw new Error(`record '${recordName}' does not declare source '${sourceName}'`);
  }
  if (src.kind.type !== 'load') {
    throw new Error(`source '${sourceName}' of record '${recordName}' is a solution mutation source, not an external load source`);
  }
  if (src.kind.value.feed.type === 'some') {
    throw new Error(`source '${sourceName}' of record '${recordName}' is fed by the dataflow — run 'e3 dataflow run' instead of manual 'e3 load'`);
  }
  return {
    deliveryType: src.kind.value.deliveryType,
    address: `.records.${recordName}.${sourceName}`,
  };
}

/** Options for {@link recordLoadSubmit}. */
export interface RecordLoadSubmitOptions {
  /** Caller identity recorded on the `$load:<source>` commit (subject to `actorRefusal`). */
  readonly actor: string;
  /** Optional caller-supplied UUIDv7 load id (minted when omitted). */
  readonly id?: string;
  /** Optional delivery size in bytes (informational). */
  readonly deliveryBytes?: bigint;
  /** Bypass Stage 1 execution cache. */
  readonly force?: boolean;
  /** Verbose runner output. */
  readonly verbose?: boolean;
  /** Retention window applied when the load finishes (default {@link DEFAULT_RECORD_LOAD_KEEP}). */
  readonly keep?: RecordLoadKeep;
  /** Clock override (default `Date.now`). */
  readonly now?: () => number;
}

/**
 * Validates, pins reachability (`touchReachable` under `withRunningWork`), and
 * enqueues a manual composite-record load into `storage.loads` in strict
 * per-`(workspace, record, source)` FIFO order.
 *
 * Idempotent on duplicate `options.id`: if the same `id` already exists in
 * `(ws, record, source)` with identical target and options, returns the existing job.
 */
export async function recordLoadSubmit(
  storage: StorageBackend,
  repo: string,
  ws: string,
  recordName: string,
  sourceName: string,
  deliveryHash: string,
  options: RecordLoadSubmitOptions,
): Promise<RecordLoadJob> {
  checkName('workspace', ws);
  checkName('record', recordName);
  if (!COMPOSITE_SOURCE_NAME.test(sourceName)) {
    throw new InvalidNameError('source', sourceName, 'is not a valid composite source identifier');
  }
  checkHash('object hash', deliveryHash);
  const nowMs = (options.now ?? Date.now)();
  const id = options.id ?? uuidv7();
  checkId('load id', id);
  const badActor = actorRefusal(options.actor);
  if (badActor !== null) {
    throw new Error(badActor);
  }
  if (options.deliveryBytes !== undefined && (options.deliveryBytes < 0n || options.deliveryBytes > MAX_LOAD_BYTES)) {
    throw new RangeError(`deliveryBytes ${options.deliveryBytes} is outside [0, ${MAX_LOAD_BYTES}]`);
  }
  const keep = options.keep ?? DEFAULT_RECORD_LOAD_KEEP;
  if (
    keep.succeeded < 0n || keep.succeeded > MAX_RECORD_LOAD_KEEP_MS
    || keep.failed < 0n || keep.failed > MAX_RECORD_LOAD_KEEP_MS
  ) {
    throw new RangeError(`record load keep window must be within [0, ${MAX_RECORD_LOAD_KEEP_MS}] ms`);
  }
  const force = options.force === true;
  const verbose = options.verbose === true;

  return withRunningWork(storage, repo, async () => {
    const existing = await storage.loads.get(repo, ws, id);
    if (existing !== null) {
      if (sameSubmitParams(existing, recordName, sourceName, deliveryHash, options.actor, force, verbose)) {
        return existing;
      }
      throw new Error(`workspace '${ws}' keeps a load ${id} for a different target already`);
    }

    // Guard caller-supplied UUIDv7 ids against clock-skew attacks (FIFO queue-jumping / list-pinning).
    if (options.id !== undefined) {
      const idMs = uuidv7Timestamp(id).getTime();
      if (Math.abs(idMs - nowMs) > LOAD_ID_CLOCK_SKEW_MS) {
        throw new InvalidNameError('load id', id, `timestamp deviates from server clock by more than ${LOAD_ID_CLOCK_SKEW_MS} ms`);
      }
    }

    const { deliveryType, address } = await resolveManualSourceDeliveryType(storage, repo, ws, recordName, sourceName);
    const meta = await readDeliveryMeta(storage, repo, deliveryHash);
    if (meta === null) {
      throw new ObjectNotFoundError(deliveryHash);
    }
    const mismatch = checkDatasetType(address, `object ${deliveryHash.slice(0, 8)}…`, deliveryType, meta.type);
    if (mismatch !== null) {
      throw new DatasetTypeMismatchError(ws, address, mismatch);
    }
    if (meta.manifest !== null) {
      const cutErr = manifestCutElsewhere(meta.manifest);
      if (cutErr !== null) {
        throw new Error(`delivery object '${deliveryHash}' for '${address}': ${cutErr}`);
      }
    } else if (isCollectionRoot(deliveryType)) {
      throw new Error(`delivery object '${deliveryHash}' for '${address}' holds a collection whole rather than as a segmented manifest — upload through the transfer route or objectAdoptFile`);
    }

    // Clear any GC unreachable notes on the delivery and all of its segments
    // BEFORE enqueueing, while holding `withRunningWork` so GC cannot sweep
    // them before `gcScanLoadRoots` observes the enqueued record.
    const intact = await touchReachable(storage, repo, [deliveryHash]);
    if (!intact) {
      throw new ObjectNotFoundError(deliveryHash);
    }

    const queuedAt = new Date(nowMs);
    const expiresAt = new Date(nowMs + Number(keep.failed) + QUEUED_LOAD_TTL_PADDING_MS);

    const job: RecordLoadJob = {
      id,
      workspace: ws,
      record: recordName,
      source: sourceName,
      deliveryHash,
      deliveryBytes: options.deliveryBytes !== undefined ? some(options.deliveryBytes) : none,
      actor: options.actor,
      force,
      verbose,
      state: variant('queued', null),
      execution: none,
      queuedAt,
      startedAt: none,
      endedAt: none,
      expiresAt,
      leaseOwner: none,
      leaseUntil: none,
      cancel: none,
      keep,
    };
    try {
      await storage.loads.enqueue(repo, job);
      return job;
    } catch (err) {
      if (err instanceof RecordLoadExistsError) {
        const raced = await storage.loads.get(repo, ws, id);
        if (raced !== null && sameSubmitParams(raced, recordName, sourceName, deliveryHash, options.actor, force, verbose)) {
          return raced;
        }
        throw new Error(`workspace '${ws}' keeps a load ${id} for a different target already`);
      }
      throw err;
    }
  });
}

/** Projects a stored {@link RecordLoadJob} to its API {@link RecordLoadSummary}. */
export function recordLoadToSummary(job: RecordLoadJob): RecordLoadSummary {
  return {
    id: job.id,
    workspace: job.workspace,
    record: job.record,
    source: job.source,
    deliveryHash: job.deliveryHash,
    actor: job.actor,
    state: job.state,
    queuedAt: job.queuedAt,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
  };
}

/** Converts a {@link RecordLoadOutcome} into a terminal {@link RecordLoadState}
 *  with bounded inline stderr so persisted load jobs stay well below DynamoDB's 400 KiB limit. */
export function recordLoadOutcomeToState(
  outcome: RecordLoadOutcome,
  cancelledBy?: RecordLoadJob['cancel'],
): { readonly state: RecordLoadState; readonly succeeded: boolean; readonly execution?: RecordLoadExecutionRef } {
  switch (outcome.kind) {
    case 'committed':
      return {
        state: variant('committed', {
          commitHash: outcome.commitHash,
          stateHash: outcome.stateHash,
          cached: outcome.cached,
        }),
        succeeded: true,
        execution: { taskHash: outcome.taskHash, inputsHash: outcome.inputsHash, executionId: outcome.executionId },
      };
    case 'noop':
      return {
        state: variant('noop', {
          commitHash: outcome.commitHash !== undefined ? some(outcome.commitHash) : none,
          stateHash: outcome.stateHash,
          cached: outcome.cached,
        }),
        succeeded: true,
        execution: { taskHash: outcome.taskHash, inputsHash: outcome.inputsHash, executionId: outcome.executionId },
      };
    case 'invalid':
      return {
        state: variant('invalid', { message: truncateUtf8(outcome.message, RECORD_LOAD_STDERR_MAX_BYTES) }),
        succeeded: false,
        ...(outcome.taskHash !== undefined && outcome.inputsHash !== undefined && outcome.executionId !== undefined
          ? { execution: { taskHash: outcome.taskHash, inputsHash: outcome.inputsHash, executionId: outcome.executionId } }
          : {}),
      };
    case 'conflict':
      return {
        state: variant('conflict', {
          attempts: BigInt(outcome.attempts),
          detail: outcome.detail !== undefined ? some(truncateUtf8(outcome.detail, RECORD_LOAD_STDERR_MAX_BYTES)) : none,
        }),
        succeeded: false,
      };
    case 'handed_back':
      return {
        state: variant('lost', { message: truncateUtf8(`handed back: ${outcome.reason}`, RECORD_LOAD_STDERR_MAX_BYTES) }),
        succeeded: false,
      };
    case 'fenced':
      return {
        state: variant('lost', { message: 'worker lease expired or superseded before commit' }),
        succeeded: false,
      };
    case 'cancelled': {
      const execution = outcome.taskHash !== undefined && outcome.inputsHash !== undefined && outcome.executionId !== undefined
        ? { taskHash: outcome.taskHash, inputsHash: outcome.inputsHash, executionId: outcome.executionId }
        : undefined;
      if (cancelledBy !== undefined && cancelledBy.type === 'some') {
        return {
          state: variant('cancelled', { by: cancelledBy.value.by }),
          succeeded: true,
          ...(execution !== undefined ? { execution } : {}),
        };
      }
      return {
        state: variant('lost', { message: 'worker stopped before load completed' }),
        succeeded: false,
        ...(execution !== undefined ? { execution } : {}),
      };
    }
    case 'failed': {
      return {
        state: variant('failed', {
          exitCode: BigInt(outcome.exitCode),
          stderr: truncateUtf8(outcome.stderr, RECORD_LOAD_STDERR_MAX_BYTES),
        }),
        succeeded: false,
        ...(outcome.taskHash !== undefined && outcome.inputsHash !== undefined && outcome.executionId !== undefined
          ? { execution: { taskHash: outcome.taskHash, inputsHash: outcome.inputsHash, executionId: outcome.executionId } }
          : {}),
      };
    }
  }
}
