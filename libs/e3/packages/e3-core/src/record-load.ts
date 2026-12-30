/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The load engine of a composite record's external sources, on a `TaskRunner`.
 *
 * A load is made one of two ways, and both leave the same manifests:
 * - **By its delta (`deltaIr`)**: a `source.load` (`patch`), whose program emits
 *   what the delivery changes, of the source's rows and of every index of them,
 *   and launches apply it (`record-patch.ts`). It costs what it changes, whatever
 *   the source holds, over a delivery of any size, a partitioned one in pieces
 *   whose changes come together in one delta.
 * - **By its rows, written anew**: a `source.loadDiff` (`replace`), which is given
 *   every row its source is to hold; and a `source.load` whose delivery is large
 *   beside its source ({@link rewritesSource}), or whose changes the record
 *   refused.
 *   1. Stage 1 (`primaryIr`): builds the new per-source primary manifest over
 *      `[deliveryHash, oldSourceHash]` (passing a canonical empty manifest and
 *      `partition: none` on input 1 for `replace` mode; `cut_case` on input 1
 *      for partitioned `patch` mode).
 *      If `newSourcePrimary === baseSourcePrimary`, Stages 2 and 3 are skipped
 *      and only the `$load.<source>*` / `$pending` ref slots are updated!
 *   2. Stage 2 (per-source secondary indexes), in parallel. A `source.loadDiff`'s
 *      are the ones held, changed by what its rows changed of them, and a
 *      summary's totals of every source beside its own (`record-diff.ts`): so it
 *      costs what it changes too, but for its rows. Where that would run an
 *      index's program over as many rows as there are, or a change does not fit,
 *      or a step of it fails, and for a `source.load`, an index is built over
 *      `[newSourcePrimary]`, which needs nothing the record holds. No sibling
 *      source's is read.
 *   3. Stage 3 (summary merges): merges per-source summaries via
 *      {@link mergeSummaryManifests} for each summary whose own part was built.
 *
 * Either way a runner reads and writes every row, and the commit is one:
 * it re-reads the latest ref, checks `assertStateDeclared` and that the source's
 * rows, and each part of an index the load changed, are those it began from,
 * splices the primary (`splicePrimaryManifest`), reconciles each summary's
 * `merged` (`reconcileSummaryMerged`), stores the `$composite_record` and the
 * `$load:<source>` commit, re-references what they add to the state the ref
 * names (`touchReachable`, its `held`), and conditionally swings the ref via
 * `writeIf`, carrying `$load.<source>[.commit|.feed|.asOf|.execution]` and
 * clearing `$pending`. A load made by its delta names it on its commit.
 *
 * Strictly portable (zero Node built-ins).
 *
 * @packageDocumentation
 */

import {
  DateTimeType,
  StringType,
  compareFor,
  decodeBeast2For,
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
  RecordCommitType,
  TASK_OBJECT_KIND,
  TaskObjectType,
  checkDatasetType,
  decodeRecordIndexObject,
  decodeRecordObject,
  isCollectionRoot,
  manifestElementCount,
  nameProblem,
  type CollectionManifest,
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
import { refPathToKeypath } from './dataset-refs.js';
import { readManifest } from './dataset-open.js';
import {
  DatasetNotFoundError,
  DatasetRefConflictError,
  DatasetTypeMismatchError,
  InvalidNameError,
  ObjectCorruptError,
  ObjectNotFoundError,
  RecordLoadExistsError,
  RecordLoadIdUsedError,
  RecordSourceNotFoundError,
  RecordSourceNotLoadedError,
  checkHash,
  checkId,
  checkName,
} from './errors.js';
import type { SplitScope, TaskExecuteOptions, TaskResult, TaskRunner, UnitRequeue } from './execution/interfaces.js';
import { ranTogether, runTogether, type SharedOptions, type WorkRan } from './execution/together.js';
import { inputsHash, resolveLoadExecutionById } from './executions.js';
import { touchReachable } from './gc-graph.js';
import { computeHash, isObjectHash } from './objects.js';
import { ExternalSourceWriteError } from './record-apply.js';
import { deltaMerge, emittedTypeOf } from './record-delta-programs.js';
import { indexMoved, rowsMoved } from './record-diff.js';
import {
  LOAD_PENDING_SLOT,
  deliveryDue,
  deliveryLoaded,
  encodeFeedSlot,
  loadAsOfSlot,
  loadCommitSlot,
  loadExecutionSlot,
  loadFeedSlot,
  loadIdSlot,
  loadSourceSlot,
  pendingWithout,
  type LoadMode,
} from './record-load-slots.js';
import {
  mergeSummaryManifests,
  reconcileSummaryMerged,
  splicePrimaryManifest,
  type SummaryMergeOutcome,
  type SummaryTotals,
} from './record-composite.js';
import { indexBuildTask } from './record-indexes.js';
import { executeWhole } from './record-launch.js';
import { patchSource, type LaunchEnded } from './record-patch.js';
import { assertStateDeclared, readRecordState, type RecordIndexRefs, type RecordStateRefs } from './record-state.js';
import { keptObject } from './memo.js';
import {
  actorRefusal,
  appliedMigrations,
  casBackoffMs,
  nextVersions,
  noStateYet,
  resolveRecord,
  storeCommit,
  withSharedWorkspaceLock,
  type ResolvedRecord,
} from './records.js';
import { wakeWorkspace, withRunningWork } from './running-work.js';
import { manifestCutElsewhere, storeCollection } from './store-collection.js';
import type { LockHandle, RecordLoadSent, StorageBackend } from './storage/interfaces.js';
import { loadSucceeded } from './storage/record-load-transitions.js';
import { uuidv7 } from './uuid.js';

const compareString = compareFor(StringType);
const encodeTaskObject = encodeBeast2For(TaskObjectType);
const decodeCommit = decodeBeast2For(RecordCommitType);
const printTime = printFor(DateTimeType);

/** The most rows a `source.load` is made by its changes over whatever its source
 *  holds ({@link rewritesSource}). */
export const SMALL_DELIVERY_MAX_ROWS = 4_096n;

/** A `source.load` delivered more than one row for every this many its source
 *  holds writes the source anew ({@link rewritesSource}): about where the two
 *  ways take as long as each other, a changed row costing several times what a
 *  row read and written does. */
const REWRITE_SHARE = 4;

/** Default wall-clock retry budget for Commit CAS contention (30s). */
const DEFAULT_LOAD_RETRY_MS = 30_000;
/** Default stderr tail limit read from a failed execution log (64 KiB). */
const DEFAULT_LOAD_LOG_BYTES = 64 * 1024;

// =============================================================================
// Deterministic Load Task Objects & Mode Detection
// =============================================================================

/** Module-level decoder so `keptObject`'s WeakMap caches inferred load modes across calls. */
function decodeLoadMode(bytes: Uint8Array): LoadMode {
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
): Promise<LoadMode> {
  return keptObject(storage, repo, load.bodyIr, decodeLoadMode);
}

/**
 * How a fed source of a record is loaded ({@link loadSourceMode}), from the
 * record's object: what a dataflow's load node names.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param record - The record object's hash
 * @param source - The source's name
 * @returns How the load writes its source
 * @throws {Error} When the record declares no load of that name
 */
export async function recordSourceMode(storage: StorageBackend, repo: string, record: string, source: string): Promise<LoadMode> {
  const declared = (await keptObject(storage, repo, record, decodeRecordObject)).sources.get(source);
  if (declared?.kind.type !== 'load') throw new Error(`the record object ${record} declares no load source '${source}'`);
  return loadSourceMode(storage, repo, declared.kind.value);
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
  mode: LoadMode,
): TaskObject {
  return {
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: load.primaryIr, before: load.primaryBefore }),
    runner: load.runner,
    inputs: loadTaskInputs(sourceName, load.partition, mode),
    output: { path: [], kind: variant('dict', { merge: none }) },
    role: variant('data', null),
    environment: none,
  };
}

/** A load program's inputs, `(delivery, oldSource)`, cut as `partition` says:
 *  a `replace` load's over the delivery alone. */
function loadTaskInputs(sourceName: string, partition: RecordSourceLoad['partition'], mode: LoadMode): TaskObject['inputs'] {
  const by = partition.type === 'some' ? partition.value.by : null;
  return [
    { path: [], index: none, source: none, partition: by === null ? none : some(variant('cut', { by })) },
    { path: [], index: none, source: none, partition: by === null || mode === 'replace' ? none : some(variant('cut_case', { by, case: sourceName })) },
  ];
}

/**
 * Builds the deterministic task that emits a load's changes (`deltaIr`), or
 * `null` when the source has no such program: a `source.loadDiff` has none.
 *
 * @remarks
 * One of a package an earlier release exported has, which made its small loads.
 * It is not run, and its task still names the executions those left.
 *
 * @param sourceName - The source
 * @param load - Its load
 * @param mode - How the load writes it: a `replace` finds the rows that are
 *   gone by reading every row held, so it is never cut
 * @param merge - The hash of the delta's merge (`deltaMerge`), which sums what
 *   the load's rows add to one total of a summary; `null` where the record has
 *   no summary
 * @returns The task
 */
export function buildLoadDeltaTaskObject(
  sourceName: string,
  load: RecordSourceLoad,
  mode: LoadMode,
  merge: string | null,
): TaskObject | null {
  if (load.deltaIr === '') return null;
  return {
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: load.deltaIr, before: load.deltaBefore }),
    runner: load.runner,
    inputs: loadTaskInputs(sourceName, mode === 'replace' ? none : load.partition, mode),
    output: { path: [], kind: variant('changes', { merge: merge === null ? none : some(merge) }) },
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
): Promise<{ readonly taskHash: string; readonly mode: LoadMode; readonly task: TaskObject }> {
  const mode = await loadSourceMode(storage, repo, load);
  const task = buildLoadStage1TaskObject(sourceName, load, mode);
  return { taskHash: computeHash(encodeTaskObject(task)), mode, task };
}

/** The task that emits a load's changes ({@link resolveLoadDeltaTask}). */
export interface LoadDeltaTask {
  readonly taskHash: string;
  readonly task: TaskObject;
  /** The type of the delta it emits. */
  readonly deltaType: EastTypeValue;
  /** The merge its output names, as IR to store beside it; `null` where it
   *  names none. */
  readonly merge: Uint8Array | null;
}

/** Computes the deterministic `deltaIr` `TaskObject` and its SHA-256 hash
 *  without writing to storage, or `null` when `deltaIr === ''`. */
export async function resolveLoadDeltaTask(
  storage: StorageBackend,
  repo: string,
  sourceName: string,
  load: RecordSourceLoad,
): Promise<LoadDeltaTask | null> {
  if (load.deltaIr === '') return null;
  const mode = await loadSourceMode(storage, repo, load);
  const deltaType = await emittedTypeOf(storage, repo, load.deltaIr);
  const merge = deltaMerge(deltaType);
  const task = buildLoadDeltaTaskObject(sourceName, load, mode, merge === null ? null : computeHash(merge))!;
  return { taskHash: computeHash(encodeTaskObject(task)), task, deltaType, merge };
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
  /** Bypass execution cache on Stage 1 / delta execution. A fed `source.load`
   *  is still given no delivery it holds. */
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
  /** How long, in ms, the commit is retried while other writers beat it, from the first that does (default 30s). */
  readonly maxRetryMs?: number;
  /** Optional hard wall-clock budget for the entire load call. */
  readonly budgetMs?: number;
  /** Optional hard cap on CAS attempts (primarily for tests). */
  readonly maxAttempts?: number;
  /** Max stderr bytes tailed from a failed execution log (default 64 KiB). */
  readonly maxLogBytes?: number;
  /** Runner callbacks forwarded to `TaskRunner.execute`. */
  readonly onStdout?: (data: string) => void;
  /** Told too, in words that begin `e3:`, of an index built over every row since a
   *  step failed that was to say what changed of it, with what that step said. */
  readonly onStderr?: (data: string) => void;
  readonly onPartitionProgress?: (progress: PartitionProgress) => void;
  readonly onWaiting?: (needs: number | null) => void;
  readonly onRequeued?: (requeue: UnitRequeue) => void;
  readonly splitScope?: SplitScope;
  readonly whole?: boolean;
  /** Called whenever a stage yields a `(taskHash, inputsHash, executionId)` tuple so manual load workers record live/failure logs. */
  readonly onExecution?: (ref: RecordLoadExecutionRef) => void | Promise<void>;
  /** The id of the queued manual load this runs, which the record names once
   *  the load lands: asked again under the id the record names, the load
   *  answers how it ended and gives its delivery to nothing. */
  readonly loadId?: string;
  /** When `true`, refuse fed sources (guards queued manual loads against a redeploy turning a manual source into a fed source). */
  readonly manual?: boolean;
  /** Whether the worker still holds the load, asked after the ref is read and
   *  right before it is written; `false` ends the load `{ kind: 'fenced' }`.
   *  With {@link recordLoadSettle}, which writes the ref once another worker
   *  holds the load, it keeps a load that worker reported lost from landing. */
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
): Promise<{ readonly type: EastTypeValue; readonly manifest: CollectionManifest | null } | null> {
  let manifest: CollectionManifest | null;
  try {
    manifest = await readManifest(storage, repo, hash);
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return null;
    throw err;
  }
  if (manifest !== null) return { type: manifest.type, manifest };
  let size: number;
  try {
    size = (await storage.objects.stat(repo, hash)).size;
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return null;
    throw err;
  }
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
      return { type: readBeast2Type(sample, { maxTypeSectionBytes: probe }), manifest: null };
    } catch (err) {
      if (length >= size) {
        throw new ObjectCorruptError(hash, err instanceof Error ? err.message : String(err));
      }
      lastErr = err;
    }
  }
  throw new ObjectCorruptError(hash, lastErr instanceof Error ? lastErr.message : String(lastErr));
}

/**
 * Whether a `source.load` writes its source anew rather than by its changes:
 * its delivery holds more than {@link SMALL_DELIVERY_MAX_ROWS} rows, and more
 * than one for every {@link REWRITE_SHARE} the source holds.
 *
 * @remarks
 * By its changes, a load works out what each row it is delivered changes of
 * every index, and launches then write again the segments those rows and
 * entries lie in: for a share that large, nearly every one. Anew, the source
 * is read and written once, and its indexes are built from what was written.
 * Read from the two manifests, so it costs no row. A few rows are a moment's
 * work either way, and by their changes they are fewer launches. A delivery
 * that is no collection says nothing of how much it changes, and is taken by
 * its changes.
 */
async function rewritesSource(storage: StorageBackend, repo: string, delivery: CollectionManifest | null, source: string): Promise<boolean> {
  if (delivery === null || manifestElementCount(delivery) <= SMALL_DELIVERY_MAX_ROWS) return false;
  const held = await readManifest(storage, repo, source);
  return held !== null && manifestElementCount(delivery) * REWRITE_SHARE > manifestElementCount(held);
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

/** An index of the source, as a load made it. */
interface MadeIndex {
  /** The source's part of it. */
  readonly own: string;
  /** The part the record held that this one was made of, where it was changed and
   *  not built: another written in its place meanwhile is not to be written over. */
  readonly of?: string;
  /** A summary's totals of every source, once they are made. */
  totals?: SummaryTotals;
}

/** The path of a record's ref, whatever package is deployed. */
function recordRefPath(record: string): string {
  return `records/${record}`;
}

/** Whether a load has given `source` anything between two reads of its
 *  record's ref, though it left the same rows. */
function loadedSince(base: ReadonlyMap<string, string>, latest: ReadonlyMap<string, string>, source: string): boolean {
  return [loadSourceSlot(source), loadExecutionSlot(source)].some((slot) => base.get(slot) !== latest.get(slot));
}

/** How a manual load a record's ref names ended. */
type LandedLoad =
  | { readonly kind: 'committed'; readonly commitHash: string; readonly parentCommitHash: string | undefined; readonly stateHash: string }
  | { readonly kind: 'noop'; readonly commitHash: string | undefined; readonly stateHash: string };

/**
 * How the manual load `id` ended, as the record's ref says: `null` when the ref
 * names another load of the source, or none, and so no commit of this one's
 * landed since the last that did.
 *
 * @remarks
 * A load writes its id and the time with its commit, in the one write that
 * lands it. One that changed nothing writes them too, and leaves the commit
 * before it named, so the commit is this load's when it was made at that time.
 * A compaction since cuts the commit out of the history: the load is then a
 * no-op over the state the compaction kept.
 */
async function landedLoad(
  storage: StorageBackend,
  repo: string,
  ref: { readonly hash: string; readonly versions: ReadonlyMap<string, string> },
  { id, record, source }: Pick<RecordLoadJob, 'id' | 'record' | 'source'>,
): Promise<LandedLoad | null> {
  if (ref.versions.get(loadIdSlot(source)) !== id) return null;
  const head = ref.versions.get(refPathToKeypath(recordRefPath(record)));
  const named = ref.versions.get(loadCommitSlot(source));
  const commit = named === undefined ? undefined : await keptObject(storage, repo, named, decodeCommit);
  if (named === undefined || commit === undefined || printTime(commit.at) !== ref.versions.get(loadAsOfSlot(source))) {
    return { kind: 'noop', commitHash: head, stateHash: ref.hash };
  }
  return {
    kind: 'committed',
    commitHash: named,
    parentCommitHash: commit.parent.type === 'some' ? commit.parent.value : undefined,
    stateHash: commit.state,
  };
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
  base: ReadonlyMap<string, string>,
  deliveryHash: string,
  executionId: string,
  opts: RecordLoadOptions,
  beaten: (attempt: number) => Promise<RecordLoadOutcome | null>,
  hardDeadline: number | undefined,
  attempts: { readonly count: number },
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
    const curVersions = latest.ref.value.versions;
    if (latestState.sources.get(sourceName) !== baseSourcePrimary || loadedSince(base, curVersions, sourceName)) {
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
      const end = await beaten(cas + 1);
      if (end !== null) return { outcome: end };
    }
  }
}

// =============================================================================
// The Load
// =============================================================================

/**
 * Loads an external source of a composite record from a stored delivery object
 * (`deliveryHash`): by the delta its program emits, or by writing the source's
 * rows anew, as this module's description says, and commits it over whatever else
 * the record's writers have made of it meanwhile.
 *
 * @remarks
 * A fed source is given each delivery once ({@link deliveryDue}): asked for one
 * the source holds, whoever gave it, the load answers `noop`, having written
 * the feed's versions alone. A manual load is given what it is asked for: each
 * is a delivery of its own.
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

  return withSharedWorkspaceLock(storage, repo, ws, opts.lock, async (lock, tasksLock) => {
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
    let deliveryMeta: Awaited<ReturnType<typeof readDeliveryMeta>>;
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
    const deltaTask = await resolveLoadDeltaTask(storage, repo, sourceName, loadSpec);

    // Pre-decode declared index objects once in deterministic key order.
    const indexNames = [...resolved.indexes.keys()].sort(compareString);
    const indexObjs = new Map<string, RecordIndexObject>();
    await eachAtMost(indexNames, OBJECT_CONCURRENCY, async (idxName) => {
      const idxHash = resolved.indexes.get(idxName)!;
      indexObjs.set(idxName, await keptObject(storage, repo, idxHash, decodeRecordIndexObject));
    });

    const maxLogBytes = opts.maxLogBytes ?? DEFAULT_LOAD_LOG_BYTES;
    const hardDeadline = opts.budgetMs !== undefined ? Date.now() + opts.budgetMs : undefined;
    let emptyPrimaryHash: string | undefined;
    let stage1TaskHash: string | undefined;
    let deltaTaskStored = false;

    const getEmptyPrimary = async (): Promise<string> => {
      emptyPrimaryHash ??= await storeCollection(storage, repo, resolved.type, []);
      return emptyPrimaryHash;
    };

    const attempts = { count: 0 };
    let deadline: number | undefined;
    let forceRetry = false;
    /** Counts an attempt another writer beat, and waits before the next: how
     *  the load ends when there is none, or `null`. The time it may retry for
     *  counts from the first, whatever the build before it took. */
    const beaten = async (attempt: number): Promise<RecordLoadOutcome | null> => {
      attempts.count++;
      deadline ??= Date.now() + (opts.maxRetryMs ?? DEFAULT_LOAD_RETRY_MS);
      if (opts.signal?.aborted) return { kind: 'cancelled' };
      const budgetSpent = hardDeadline !== undefined && Date.now() >= hardDeadline;
      if ((opts.maxAttempts !== undefined && attempts.count >= opts.maxAttempts) || Date.now() >= deadline || budgetSpent) {
        return { kind: 'conflict', attempts: attempts.count };
      }
      await sleepBounded(casBackoffMs(attempt), hardDeadline, opts.signal);
      return null;
    };

    for (let outerAttempt = 1; ; outerAttempt++) {
      if (opts.signal?.aborted) return { kind: 'cancelled' };
      if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
        return { kind: 'conflict', attempts: attempts.count };
      }

      const existing = await storage.datasets.readVersioned(repo, ws, resolved.refPath);
      if (!existing || existing.ref.type !== 'value') return noStateYet(recordName);

      const held = existing.ref.value;
      /** The execution that gave the source what it holds. */
      const heldExecution = async (): Promise<{ taskHash: string; inputsHash: string; executionId: string; deliveryHash: string }> => {
        const executionId = held.versions.get(loadExecutionSlot(sourceName)) ?? '';
        const tasks = [computeHash(encodeTaskObject(stage1TaskObj)), ...(deltaTask !== null ? [deltaTask.taskHash] : [])];
        const gave = await resolveLoadExecutionById(storage, repo, tasks, executionId);
        return { taskHash: gave?.taskHash ?? tasks[0]!, inputsHash: gave?.inputsHash ?? inputsHash([deliveryHash]), executionId, deliveryHash };
      };

      // A manual load the record names has landed: an earlier worker's commit,
      // or this one's own, whose answer was lost. The workspace is woken again,
      // since the worker may have stopped before it was.
      const landed = opts.loadId === undefined ? null : await landedLoad(storage, repo, held, { id: opts.loadId, record: recordName, source: sourceName });
      if (landed !== null) {
        if (opts.wake !== false) await wakeWorkspace(storage, repo, ws);
        return { ...landed, ...await heldExecution(), cached: false };
      }

      // A fed source is given a delivery once. Another run may have given it
      // this one since the caller looked, or since this load read the ref it
      // lost: the feed's versions are then all there is to write.
      if (loadSpec.feed.type === 'some'
        && !await deliveryDue(held.versions, sourceName, deliveryHash, opts.force === true, () => Promise.resolve(mode))) {
        const advanced = opts.feedVV === undefined || await recordAdvanceLoadFeed(
          storage, repo, ws, recordName, sourceName, deliveryHash, opts.feedVV, { lock, tasksLock },
        );
        if (!advanced) {
          const end = await beaten(outerAttempt);
          if (end !== null) return end;
          continue;
        }
        return { kind: 'noop', commitHash: held.versions.get(resolved.selfKeypath), stateHash: held.hash, ...await heldExecution(), cached: true };
      }

      const baseState = await readRecordState(storage, repo, existing.ref.value.hash);
      assertStateDeclared(recordName, resolved, baseState, appliedMigrations(held.versions));
      const baseSourcePrimary = baseState.sources.get(sourceName)!;
      const effectiveForce = forceRetry ? true : opts.force;

      /** The execution of the load's own program, which the load is known by. */
      let program: { taskHash: string; inputsHash: string; executionId: string } | undefined;
      /** What each step of the load that succeeded cost. */
      const ran: WorkRan[] = [];

      /** What every execution of the load is given of its caller's. */
      const common = {
        ...(opts.verbose !== undefined && { verbose: opts.verbose }),
        ...(opts.taskName !== undefined && { taskName: opts.taskName }),
        ...(opts.onRequeued !== undefined && { onRequeued: opts.onRequeued }),
        ...(opts.whole !== undefined && { whole: opts.whole }),
      };
      /** A stage's options: a task of the load's, which may be split. */
      const stageOptions = (shared: SharedOptions): TaskExecuteOptions => ({
        ...common,
        ...shared,
        ...(effectiveForce !== undefined && { force: effectiveForce }),
        ...(opts.onPartitionProgress !== undefined && { onPartitionProgress: opts.onPartitionProgress }),
        ...(opts.splitScope !== undefined && { splitScope: opts.splitScope }),
      });
      /** Runs a stage under the load's cancellation and its budget. */
      const bounded = async <T>(stage: (shared: SharedOptions, timedOut: () => boolean) => Promise<T>): Promise<T> => {
        const { signal, timedOut, dispose } = makeBoundedSignal(opts.signal, hardDeadline);
        try {
          return await stage({ ...(signal !== undefined && { signal }), ...(opts.onWaiting !== undefined && { onWaiting: opts.onWaiting }) }, timedOut);
        } finally {
          dispose();
        }
      };
      /** How the load ends with an execution that did not succeed, `doing` said
       *  before its own words; `null` with one that did. */
      const endOf = async (
        result: TaskResult, taskHash: string, inHash: string, timedOut: () => boolean, doing = '',
      ): Promise<RecordLoadOutcome | null> => {
        if (result.handedBack !== undefined) return { kind: 'handed_back', reason: result.handedBack };
        const execution = { taskHash, inputsHash: inHash, executionId: result.executionId };
        if (result.cancelled) return timedOut() ? { kind: 'conflict', attempts: attempts.count } : { kind: 'cancelled', ...execution };
        if (result.state === 'success' && result.outputHash !== undefined) return null;
        const stderr = await readFailureStderr(storage, repo, taskHash, inHash, result.executionId, result.error, maxLogBytes);
        return { kind: 'failed', exitCode: result.exitCode ?? -1, stderr: `${doing}${stderr}`, ...execution };
      };
      /** How the load ends with a summary merge that gave no manifest. */
      const mergeEnd = (merged: Exclude<SummaryMergeOutcome, { merged: string }>, timedOut: () => boolean): RecordLoadOutcome => {
        if ('handedBack' in merged) return { kind: 'handed_back', reason: merged.handedBack };
        if (timedOut()) return { kind: 'conflict', attempts: attempts.count };
        if ('failure' in merged) return merged.failure;
        const { taskHash, inputsHash, executionId } = merged;
        return {
          kind: 'cancelled',
          ...(taskHash !== undefined && { taskHash }), ...(inputsHash !== undefined && { inputsHash }), ...(executionId !== undefined && { executionId }),
        };
      };
      /** Runs the load's own program: its output, or how the load ends. */
      const runProgram = (taskHash: string, inputs: string[]): Promise<{ output: string } | { end: RecordLoadOutcome }> => bounded(async (shared, timedOut) => {
        const inHash = inputsHash(inputs);
        const result = await executeWhole(storage, runner, repo, taskHash, inputs, [baseSourcePrimary], {
          ...stageOptions(shared),
          ...(opts.onStdout !== undefined && { onStdout: opts.onStdout }),
          ...(opts.onStderr !== undefined && { onStderr: opts.onStderr }),
        });
        const execution = { taskHash, inputsHash: inHash, executionId: result.executionId };
        if (result.handedBack === undefined && result.executionId !== '') await opts.onExecution?.(execution);
        const end = await endOf(result, taskHash, inHash, timedOut);
        if (end !== null) return { end };
        program = execution;
        ran.push(result);
        return { output: result.outputHash! };
      });

      let newSourcePrimary: string | undefined;
      /** The source's part of each index, once made, and each summary's totals. */
      const made = new Map<string, MadeIndex>();
      /** Takes an index as changes left it: what they left of the part held, and of
       *  a summary's totals held, each as it was where they left none. */
      const changedTo = (idxName: string, own: string | undefined, merged: string | undefined): void => {
        const held = baseState.indexes.get(idxName)!;
        const of = held.sources.get(sourceName)!;
        made.set(idxName, {
          own: own ?? of, of,
          ...(held.merged.type === 'some' && { totals: { kind: 'changed', merged: merged ?? held.merged.value, over: held.merged.value } }),
        });
      };
      let deltaHash: string | undefined;

      // ── By its delta ────────────────────────────────────────────────────
      if (mode === 'patch' && deltaTask !== null && !await rewritesSource(storage, repo, deliveryMeta.manifest, baseSourcePrimary)) {
        if (!deltaTaskStored) {
          await storage.objects.writeMany(repo, [...(deltaTask.merge !== null ? [deltaTask.merge] : []), encodeTaskObject(deltaTask.task)]);
          deltaTaskStored = true;
        }
        const emitted = await runProgram(deltaTask.taskHash, [deliveryHash, baseSourcePrimary]);
        if ('end' in emitted) return emitted.end;
        try {
          const patched = await bounded(async (shared, timedOut) => {
            const answer = await patchSource(storage, runner, repo, { state: baseState, source: sourceName, delta: emitted.output }, {
              ...common, ...shared, ...(effectiveForce !== undefined && { force: effectiveForce }),
            });
            if (answer.kind !== 'ended') return answer;
            const { target, taskHash, inputsHash: inHash, execution } = answer;
            // It did not succeed, so the load ends with it
            return { end: (await endOf(execution, taskHash, inHash, timedOut, `applying the changes to '${target}' of '${recordName}.${sourceName}': `))! };
          });
          if ('end' in patched) return patched.end;
          // Refused, the source is written anew instead, where a summary's merge adds
          // each source's totals exactly, in whatever order they pass an Integer's range
          if (patched.kind === 'patched') {
            ran.push(patched);
            deltaHash = emitted.output;
            const { sources, indexes } = patched.result;
            newSourcePrimary = sources.get(sourceName) ?? baseSourcePrimary;
            for (const idxName of indexNames) {
              const changed = indexes.get(idxName);
              changedTo(idxName, changed?.sources.get(sourceName), changed?.merged);
            }
          }
        } catch (err) {
          if (err instanceof ExternalSourceWriteError) return { kind: 'invalid', message: err.message, ...program! };
          throw err;
        }
      }

      // ── Anew, Stage 1: the source's rows ────────────────────────────────
      if (deltaHash === undefined) {
        if (opts.signal?.aborted) return { kind: 'cancelled' };
        if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
          return { kind: 'conflict', attempts: attempts.count };
        }
        stage1TaskHash ??= await storage.objects.write(repo, encodeTaskObject(stage1TaskObj));
        const built = await runProgram(stage1TaskHash, [deliveryHash, mode === 'replace' ? await getEmptyPrimary() : baseSourcePrimary]);
        if ('end' in built) return built.end;
        newSourcePrimary = built.output;
      }
      const { taskHash: primaryTaskHash, inputsHash: primaryInputsHash, executionId: primaryExecutionId } = program!;

      // ── No-op shortcut: source primary manifest unchanged ─────────────────
      if (newSourcePrimary === baseSourcePrimary) {
        const noop = await commitNoopSlots(
          storage, repo, ws, recordName, resolved, sourceName,
          baseSourcePrimary, held.versions,
          deliveryHash, primaryExecutionId,
          opts, beaten, hardDeadline, attempts,
        );
        if ('retryOuter' in noop) {
          const end = await beaten(outerAttempt);
          if (end !== null) return end;
          continue;
        }
        if ('outcome' in noop) return noop.outcome;
        return {
          kind: 'noop',
          commitHash: noop.commitHash,
          stateHash: noop.stateHash,
          deliveryHash,
          taskHash: primaryTaskHash,
          inputsHash: primaryInputsHash,
          executionId: primaryExecutionId,
          ...ranTogether(ran),
        };
      }

      // ── Anew, Stage 2 (the source's part of each index) & Stage 3 (summary merge) ──
      if (deltaHash === undefined && indexNames.length > 0) {
        if (opts.signal?.aborted) return { kind: 'cancelled' };
        if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
          return { kind: 'conflict', attempts: attempts.count };
        }
        /** Work over what the record holds of the source, which a build over every row
         *  needs none of: `null` where it failed, whatever was wrong, and the load says
         *  what. A stop is no failure. */
        const orBuilt = async <T extends { readonly kind: string }>(what: string, work: Promise<T | LaunchEnded | null>): Promise<T | LaunchEnded | null> => {
          let why: string;
          try {
            const answer = await work;
            if (answer?.kind !== 'ended') return answer;
            const { taskHash, inputsHash: inHash, execution } = answer as LaunchEnded;
            if (execution.cancelled === true || execution.handedBack !== undefined) return answer;
            why = await readFailureStderr(storage, repo, taskHash, inHash, execution.executionId, execution.error, maxLogBytes);
          } catch (err) {
            why = err instanceof Error ? err.message : String(err);
          }
          opts.onStderr?.(`e3: building ${what} of '${recordName}.${sourceName}' over every row, since working out what changed failed: ${why.trimEnd()}\n`);
          return null;
        };
        const stage2End = await bounded(async (all, timedOut) => {
          const stopped = async ({ taskHash, inputsHash: inHash, execution }: LaunchEnded): Promise<RecordLoadOutcome> =>
            (await endOf(execution, taskHash, inHash, timedOut))!;
          // A `source.loadDiff` whose rows are mostly as they were changes the indexes held
          const rows = mode === 'patch' ? null
            : await orBuilt('the indexes', rowsMoved(storage, runner, repo, { held: baseSourcePrimary, written: newSourcePrimary! }, stageOptions(all)));
          if (rows?.kind === 'ended') return stopped(rows);
          if (rows !== null) ran.push(rows);
          return runTogether(indexNames, OBJECT_CONCURRENCY, all, async (idxName, shared) => {
            const indexObj = indexObjs.get(idxName)!;
            if (rows !== null) {
              const { sources, merged } = baseState.indexes.get(idxName)!;
              const held = { own: sources.get(sourceName)!, ...(merged.type === 'some' && { merged: merged.value }) };
              const changed = await orBuilt(`index '${idxName}'`, indexMoved(storage, runner, repo, indexObj, held, rows, stageOptions(shared)));
              if (changed?.kind === 'ended') return stopped(changed);
              if (changed !== null) {
                ran.push(changed);
                changedTo(idxName, changed.own, changed.merged);
                return undefined;
              }
            }
            const indexTaskHash = await storage.objects.write(repo, encodeTaskObject(indexBuildTask(indexObj)));
            const inputs = [newSourcePrimary!];
            const res = await executeWhole(storage, runner, repo, indexTaskHash, inputs, [], stageOptions(shared));
            const end = await endOf(res, indexTaskHash, inputsHash(inputs), timedOut, `building index '${idxName}' for '${recordName}.${sourceName}': `);
            if (end !== null) return end;
            ran.push(res);
            made.set(idxName, { own: res.outputHash! });
            return undefined;
          });
        });
        if (stage2End !== undefined) return stage2End;
        if (opts.signal?.aborted) return { kind: 'cancelled' };

        // Stage 3: each summary whose own part was built is merged from every source's part, as `baseState` holds the others'
        for (const idxName of indexNames) {
          if (opts.signal?.aborted) return { kind: 'cancelled' };
          if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
            return { kind: 'conflict', attempts: attempts.count };
          }
          const indexObj = indexObjs.get(idxName)!;
          const index = made.get(idxName)!;
          if (indexObj.form.type !== 'summary' || index.totals !== undefined) continue;
          const sources = new Map(baseState.indexes.get(idxName)!.sources).set(sourceName, index.own);
          const mergedEnd = await bounded(async (shared, timedOut) => {
            const merged = await mergeSummaryManifests(storage, runner, repo, indexObj, sources, stageOptions(shared));
            if (!('merged' in merged)) return mergeEnd(merged, timedOut);
            ran.push(merged);
            index.totals = { kind: 'summed', merged: merged.merged, sources };
            return null;
          });
          if (mergedEnd !== null) return mergedEnd;
        }
      }

      // ── The commit: stateless CAS with sibling reconciliation ─────────────
      let retryOuter = false;
      for (let casAttempt = 0; ; casAttempt++) {
        if (opts.signal?.aborted) return { kind: 'cancelled' };
        if (hardDeadline !== undefined && Date.now() >= hardDeadline) {
          return { kind: 'conflict', attempts: attempts.count };
        }

        // Read again for the first write too: another source's commits made
        // while the load ran are then taken in by it, not by a second.
        const latest = await storage.datasets.readVersioned(repo, ws, resolved.refPath);
        if (!latest || latest.ref.type !== 'value') return noStateYet(recordName);

        const latestState = await readRecordState(storage, repo, latest.ref.value.hash);
        assertStateDeclared(recordName, resolved, latestState, appliedMigrations(latest.ref.value.versions));

        // If the SAME source moved concurrently (including ABA delivery/exec changes),
        // re-run from the outer loop so we never overwrite a newer load out of order,
        // nor give the source again a delivery of this one's that landed. So too where
        // its part of an index moved that this load changed: a reindex repaired it,
        // and what was made of the one before would be written over the repair.
        if (latestState.sources.get(sourceName) !== baseSourcePrimary || loadedSince(held.versions, latest.ref.value.versions, sourceName)
          || [...made].some(([idxName, { of }]) => of !== undefined && latestState.indexes.get(idxName)!.sources.get(sourceName) !== of)) {
          retryOuter = true;
          break;
        }

        const nextSources = new Map(latestState.sources);
        nextSources.set(sourceName, newSourcePrimary!);
        const nextPrimary = await splicePrimaryManifest(storage, repo, nextSources, resolved.type);

        // What another writer moved of each summary's totals meanwhile is taken in side
        // by side: whoever lands first has this load do it again, so the time it
        // takes is the time others have to land in
        const latestTotals = new Map(indexNames.flatMap((idxName) => {
          const { merged } = latestState.indexes.get(idxName)!;
          return merged.type === 'none' ? [] : [[idxName, merged.value] as const];
        }));
        const partsOf = (idxName: string): Map<string, string> => new Map(latestState.indexes.get(idxName)!.sources).set(sourceName, made.get(idxName)!.own);
        const reconcileEnd = await bounded((all, timedOut) => runTogether([...latestTotals], OBJECT_CONCURRENCY, all, async ([idxName, merged], shared) => {
          const index = made.get(idxName)!;
          const reconciled = await reconcileSummaryMerged(
            storage, runner, repo, indexObjs.get(idxName)!, index.totals!, { sources: partsOf(idxName), merged }, sourceName, stageOptions(shared),
          );
          if (!('merged' in reconciled)) return mergeEnd(reconciled, timedOut);
          ran.push(reconciled);
          // The next try, where another writer lands first, goes on from these
          index.totals = reconciled.totals;
          return undefined;
        }));
        if (reconcileEnd !== undefined) return reconcileEnd;
        const nextIndexes = new Map(indexNames.map((idxName): [string, RecordIndexRefs] => [idxName, {
          index: latestState.indexes.get(idxName)!.index,
          sources: partsOf(idxName),
          merged: latestTotals.has(idxName) ? some(made.get(idxName)!.totals!.merged) : none,
        }]));

        const nextState: RecordStateRefs = { kind: latestState.kind, primary: nextPrimary, sources: nextSources, indexes: nextIndexes };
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

        // Re-reference what this commit adds to the record, and check the store
        // holds it, before the ref names it: a stage's output may have come from
        // the execution cache, and been unreachable until now. What the ref
        // names as `latest` read it is rooted already, and the write below is
        // refused once the ref has moved, so it is passed over: a load costs
        // what it adds, never a request for each segment the record holds. Nor
        // is `commitHash` a root here, whose walk is the record's whole history.
        const newRoots = [
          newSourcePrimary!,
          ...[...made.values()].flatMap(({ own, totals }) => (totals === undefined ? [own] : [own, totals.merged])),
          nextPrimary,
          ...(deltaHash !== undefined ? [deltaHash] : []),
        ];
        const intact = await touchReachable(storage, repo, newRoots, { held: [latest.ref.value.hash] });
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
          [loadExecutionSlot(sourceName)]: primaryExecutionId,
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
            taskHash: primaryTaskHash,
            inputsHash: primaryInputsHash,
            executionId: primaryExecutionId,
            ...ranTogether(ran),
          };
        } catch (err) {
          if (!(err instanceof DatasetRefConflictError)) throw err;
          const end = await beaten(casAttempt + 1);
          if (end !== null) return end;
        }
      }

      if (retryOuter) {
        const end = await beaten(outerAttempt);
        if (end !== null) return end;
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
  const refPath = recordRefPath(recordName);
  const encodedFeed = encodeFeedSlot(feedVV);
  const desiredFeed = encodedFeed !== '' ? encodedFeed : undefined;
  const feedSlot = loadFeedSlot(sourceName);
  const maxAttempts = options?.maxAttempts ?? 16;
  const deadline = Date.now() + (options?.maxRetryMs ?? DEFAULT_LOAD_RETRY_MS);

  const run = async (): Promise<boolean> => {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const latest = await storage.datasets.readVersioned(repo, ws, refPath);
      if (!latest || latest.ref.type !== 'value') return false;
      const curVersions = latest.ref.value.versions;
      if (!deliveryLoaded(curVersions, sourceName, deliveryHash)) return false;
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
 *
 * @throws {DatasetNotFoundError} When the package declares no record of the name
 * @throws {RecordSourceNotFoundError} When the record declares no such source
 * @throws {RecordSourceNotLoadedError} When people write the source, or the
 *   dataflow feeds it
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
    throw new RecordSourceNotFoundError(recordName, sourceName);
  }
  if (src.kind.type !== 'load') {
    throw new RecordSourceNotLoadedError(recordName, sourceName, 'is a solution mutation source, not an external load source');
  }
  if (src.kind.value.feed.type === 'some') {
    throw new RecordSourceNotLoadedError(recordName, sourceName, `is fed by the dataflow — run 'e3 dataflow run' instead of manual 'e3 load'`);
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
  /** The UUIDv7 the load is asked of by, and sent again under (minted when
   *  omitted). It has no say in when the load runs. */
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
 * enqueues a manual composite-record load into `storage.loads`, which gives it
 * its place: a source's loads run in the order they were sent.
 *
 * Idempotent on `options.id`, which is all the id is for: sent again with the
 * same target and options, it answers the load the store keeps, at the place it
 * has.
 *
 * @throws {RecordLoadIdUsedError} When the workspace keeps another load under
 *   the id
 * @throws As {@link resolveManualSourceDeliveryType} does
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
      throw new RecordLoadIdUsedError(ws, id);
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

    const job: RecordLoadSent = {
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
      return await storage.loads.enqueue(repo, job);
    } catch (err) {
      if (err instanceof RecordLoadExistsError) {
        const raced = await storage.loads.get(repo, ws, id);
        if (raced !== null && sameSubmitParams(raced, recordName, sourceName, deliveryHash, options.actor, force, verbose)) {
          return raced;
        }
        throw new RecordLoadIdUsedError(ws, id);
      }
      throw err;
    }
  });
}

/** What a landed load's job ends as. */
function landedState(landed: LandedLoad): RecordLoadState {
  return landed.kind === 'committed'
    ? variant('committed', { commitHash: landed.commitHash, stateHash: landed.stateHash, cached: false })
    : variant('noop', { commitHash: landed.commitHash === undefined ? none : some(landed.commitHash), stateHash: landed.stateHash, cached: false });
}

/**
 * How a queued load ended, as its record says it did: `null` when the record
 * does not name it, and so holds nothing of it.
 *
 * @remarks
 * What a worker asks before it ends a load of its own any other way than
 * `committed` or `noop`: a commit may land and its answer be lost.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param job - The load
 * @returns The state the load ends in, or `null`
 */
export async function recordLoadLanded(
  storage: StorageBackend,
  repo: string,
  job: Pick<RecordLoadJob, 'id' | 'workspace' | 'record' | 'source'>,
): Promise<RecordLoadState | null> {
  const ref = await storage.datasets.read(repo, job.workspace, recordRefPath(job.record));
  const landed = ref?.type === 'value' ? await landedLoad(storage, repo, ref.value, job) : null;
  return landed === null ? null : landedState(landed);
}

/**
 * How a load ends whose worker cannot say: the one before the worker that
 * holds it now, which let its lease run out
 * ({@link RecordLoadStore.claimNext}'s `left`), or this one, whose run threw.
 *
 * @remarks
 * The record says: the load is `committed`, or the `noop` it was, when the
 * record names it, and `lost` when it does not. A load is `lost` for good. Its
 * ref is written again as it is before this says so, and a commit is
 * conditional on the ref it read, so one of the load's still on its way is
 * refused, and its worker finds it no longer holds the load
 * ({@link RecordLoadOptions.beforeCommit}). The caller must hold the load.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param job - The load, held by the caller
 * @param message - Why the load is `lost`, when it is
 * @returns The state to end the load in (`RecordLoadStore.finish`)
 * @throws {WorkspaceLockError} When a deploy or a removal holds the workspace
 * @throws {DatasetRefConflictError} When other writers of the record's ref beat
 *   this one for half a minute
 *
 * @example
 * ```ts
 * const claim = await storage.loads.claimNext(repo, 'main', 'orders', 'erp', { owner, now: new Date(), leaseMs: 60_000 });
 * if (claim?.left) {
 *   const state = await recordLoadSettle(storage, repo, claim.job, 'its worker stopped answering');
 *   await storage.loads.finish(repo, 'main', claim.job.id, owner, { state, endedAt: new Date(), expiresAt });
 * }
 * ```
 */
export async function recordLoadSettle(
  storage: StorageBackend,
  repo: string,
  job: Pick<RecordLoadJob, 'id' | 'workspace' | 'record' | 'source'>,
  message: string,
): Promise<RecordLoadState> {
  const lost: RecordLoadState = variant('lost', { message: truncateUtf8(message, RECORD_LOAD_STDERR_MAX_BYTES) });
  const refPath = recordRefPath(job.record);
  return withSharedWorkspaceLock(storage, repo, job.workspace, undefined, async () => {
    const deadline = Date.now() + DEFAULT_LOAD_RETRY_MS;
    for (let attempt = 1; ; attempt++) {
      const held = await storage.datasets.readVersioned(repo, job.workspace, refPath);
      if (held?.ref.type !== 'value') return lost;
      const landed = await landedLoad(storage, repo, held.ref.value, job);
      if (landed !== null) {
        await wakeWorkspace(storage, repo, job.workspace);
        return landedState(landed);
      }
      try {
        await storage.datasets.writeIf(repo, job.workspace, refPath, held.ref, held.revision);
        return lost;
      } catch (err) {
        if (!(err instanceof DatasetRefConflictError) || Date.now() >= deadline) throw err;
        await new Promise((resolve) => setTimeout(resolve, casBackoffMs(attempt)));
      }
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
  const end = outcomeEnd(outcome, cancelledBy);
  return { ...end, succeeded: loadSucceeded(end.state) };
}

function outcomeEnd(
  outcome: RecordLoadOutcome,
  cancelledBy: RecordLoadJob['cancel'] | undefined,
): { readonly state: RecordLoadState; readonly execution?: RecordLoadExecutionRef } {
  switch (outcome.kind) {
    case 'committed':
      return {
        state: variant('committed', {
          commitHash: outcome.commitHash,
          stateHash: outcome.stateHash,
          cached: outcome.cached,
        }),
        execution: { taskHash: outcome.taskHash, inputsHash: outcome.inputsHash, executionId: outcome.executionId },
      };
    case 'noop':
      return {
        state: variant('noop', {
          commitHash: outcome.commitHash !== undefined ? some(outcome.commitHash) : none,
          stateHash: outcome.stateHash,
          cached: outcome.cached,
        }),
        execution: { taskHash: outcome.taskHash, inputsHash: outcome.inputsHash, executionId: outcome.executionId },
      };
    case 'invalid':
      return {
        state: variant('invalid', { message: truncateUtf8(outcome.message, RECORD_LOAD_STDERR_MAX_BYTES) }),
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
      };
    case 'handed_back':
      return {
        state: variant('lost', { message: truncateUtf8(`handed back: ${outcome.reason}`, RECORD_LOAD_STDERR_MAX_BYTES) }),
      };
    case 'fenced':
      return {
        state: variant('lost', { message: 'worker lease expired or superseded before commit' }),
      };
    case 'cancelled': {
      const execution = outcome.taskHash !== undefined && outcome.inputsHash !== undefined && outcome.executionId !== undefined
        ? { taskHash: outcome.taskHash, inputsHash: outcome.inputsHash, executionId: outcome.executionId }
        : undefined;
      if (cancelledBy !== undefined && cancelledBy.type === 'some') {
        return {
          state: variant('cancelled', { by: cancelledBy.value.by }),
          ...(execution !== undefined ? { execution } : {}),
        };
      }
      return {
        state: variant('lost', { message: 'worker stopped before load completed' }),
        ...(execution !== undefined ? { execution } : {}),
      };
    }
    case 'failed': {
      return {
        state: variant('failed', {
          exitCode: BigInt(outcome.exitCode),
          stderr: truncateUtf8(outcome.stderr, RECORD_LOAD_STDERR_MAX_BYTES),
        }),
        ...(outcome.taskHash !== undefined && outcome.inputsHash !== undefined && outcome.executionId !== undefined
          ? { execution: { taskHash: outcome.taskHash, inputsHash: outcome.inputsHash, executionId: outcome.executionId } }
          : {}),
      };
    }
  }
}
