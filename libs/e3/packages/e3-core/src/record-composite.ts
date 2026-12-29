/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Composite record manifest operations: zero-copy primary splicing,
 * per-source summary merging and reconciliation at commit time, each on a
 * `TaskRunner`, and boundary-only splitting of flat manifests by variant
 * source tag.
 *
 * Strictly portable (no Node built-ins) so every backend and browser runner
 * shares the exact same commit-door invariants.
 *
 * @packageDocumentation
 */

import {
  Beast2ElementWriter,
  East,
  FunctionType,
  NullType,
  SourceMap,
  StringType,
  compareFor,
  decodeBeast2ElementsFor,
  decodeBeast2FenceFor,
  encodeBeast2For,
  encodeEastIR,
  fromEastTypeValue,
  isTypeValueStructurallyEqual,
  isVariant,
  none,
  segmentKeyTypeOf,
  segmentRuleFor,
  some,
  variant,
  withLocationCapture,
  with_source_map,
  type EastTypeValue,
} from '@elaraai/east';
import {
  COLLECTION_MANIFEST_KIND,
  COMPOSITE_SOURCE_NAME,
  MAX_COMPOSITE_SOURCES,
  RecordSummaryTotalsType,
  TASK_OBJECT_KIND,
  TaskObjectType,
  encodeCollectionManifest,
  indexCollectionType,
  type CollectionManifest,
  type CollectionManifestEntry,
  type RecordIndexObject,
} from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from './concurrency.js';
import { DatasetSegments, readManifest } from './dataset-open.js';
import { inputsHash } from './executions.js';
import { computeHash, isObjectHash } from './objects.js';
import { patchMoved } from './record-patch.js';
import { storeCollection, type CollectionSource } from './store-collection.js';
import type { StorageBackend } from './storage/interfaces.js';
import type { SplitScope, TaskExecuteOptions, TaskResult, TaskRunner, UnitRequeue } from './execution/interfaces.js';
import type { PartitionProgress } from '@elaraai/e3-types';

const compareString = compareFor(StringType);
const encodeTaskObject = encodeBeast2For(TaskObjectType);

/**
 * A composite record's spliced primary manifest, named by its content's hash
 * and not stored: what {@link primarySplice} answers.
 *
 * @internal
 */
export interface PrimarySplice {
  /** The spliced primary `CollectionManifest`'s hash. */
  readonly hash: string;
  /** The objects that store it, each named by its content's hash: the
   *  manifest, after the canonical header it names where no source holds a
   *  segment. */
  readonly objects: ReadonlyArray<{ readonly bytes: Uint8Array; readonly hash: string }>;
}

/**
 * Zero-copy primary manifest splicing across a composite record's per-source
 * primary manifests (`< 1 ms`, zero segment reads), stored.
 *
 * @remarks
 * {@link primarySplice}, and its objects written: the header, where the splice
 * has one to store, before the manifest that names it. A caller that stores
 * the manifest with what names it (a record's Save, whose commit's batch takes
 * it) calls {@link primarySplice} itself.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param sourceManifests - Source name -> per-source primary `CollectionManifest` hash
 * @param expectedType - Optional expected primary `EastTypeValue`
 * @returns The spliced primary `CollectionManifest` object hash
 * @throws {Error} When any commit-door invariant is violated
 */
export async function splicePrimaryManifest(
  storage: StorageBackend,
  repo: string,
  sourceManifests: ReadonlyMap<string, string>,
  expectedType?: EastTypeValue,
): Promise<string> {
  const splice = await primarySplice(storage, repo, sourceManifests, expectedType);
  let stored = splice.hash;
  for (const object of splice.objects) stored = await storage.objects.write(repo, object.bytes);
  return stored;
}

/**
 * Splices a composite record's per-source primary manifests into its primary
 * manifest (`< 1 ms`, zero segment reads), and stores nothing: the manifest is
 * named by its content's hash, so what names it is encoded before either is
 * stored, and the two go to the store together.
 *
 * @remarks
 * Always-on Layer 4 commit-door assertions verify every source manifest before
 * encoding the spliced manifest:
 * - source count in `[1, MAX_COMPOSITE_SOURCES]` and every name valid;
 * - sources ordered strictly ascending by `compareFor(StringType)`;
 * - `level === 0n`, `rule === segmentRuleFor(type)`, canonical `header` hash
 *   identical across all sources, and structurally equal `Dict<Variant, Row>` type;
 * - every entry has `count >= 1n`, a valid 64-hex SHA-256 `hash`, and a decoded
 *   fence carrying `tag === source` strictly greater than the previous fence.
 *
 * Empty sources contribute zero entries; when all sources are empty the spliced
 * manifest holds `entries: []` under the canonical `header`, which is then one
 * of the objects to store.
 *
 * @param storage - Storage backend, which each source's manifest is read from
 * @param repo - Repository identifier
 * @param sourceManifests - Source name -> per-source primary `CollectionManifest` hash
 * @param expectedType - Optional expected primary `EastTypeValue`
 * @returns The spliced primary's hash, and the objects that store it
 * @throws {Error} When any commit-door invariant is violated
 * @internal
 */
export async function primarySplice(
  storage: StorageBackend,
  repo: string,
  sourceManifests: ReadonlyMap<string, string>,
  expectedType?: EastTypeValue,
): Promise<PrimarySplice> {
  if (sourceManifests.size === 0) {
    throw new Error('splicePrimaryManifest: composite record must declare at least one source');
  }
  if (sourceManifests.size > MAX_COMPOSITE_SOURCES) {
    throw new Error(
      `splicePrimaryManifest: composite record has ${sourceManifests.size} sources, exceeding the limit of ${MAX_COMPOSITE_SOURCES}`,
    );
  }
  const sourceNames = [...sourceManifests.keys()].sort(compareString);
  for (const name of sourceNames) {
    if (!COMPOSITE_SOURCE_NAME.test(name)) {
      throw new Error(`splicePrimaryManifest: invalid composite source name '${name}'`);
    }
  }

  const manifests = new Map<string, CollectionManifest>();
  await eachAtMost(sourceNames, OBJECT_CONCURRENCY, async (name) => {
    const hash = sourceManifests.get(name)!;
    if (!isObjectHash(hash)) {
      throw new Error(`splicePrimaryManifest: source '${name}' manifest hash '${hash}' is not a valid SHA-256 hash`);
    }
    const manifest = await readManifest(storage, repo, hash);
    if (manifest === null) {
      throw new Error(`splicePrimaryManifest: source '${name}' object ${hash} is not a collection manifest`);
    }
    manifests.set(name, manifest);
  });

  const firstManifest = manifests.get(sourceNames[0]!)!;
  const primaryType = firstManifest.type;
  if (expectedType !== undefined && !isTypeValueStructurallyEqual(primaryType, expectedType)) {
    throw new Error('splicePrimaryManifest: source manifest type does not match declared record type');
  }
  if (primaryType.type !== 'Dict') {
    throw new Error(`splicePrimaryManifest: composite primary must be a Dict, got ${primaryType.type}`);
  }
  const keyType = segmentKeyTypeOf(primaryType);
  if (keyType === null || keyType.type !== 'Variant') {
    throw new Error(`splicePrimaryManifest: composite primary key must be a Variant, got ${keyType?.type ?? 'none'}`);
  }
  const variantCases = new Set(keyType.value.map((c) => c.name));
  if (variantCases.size !== sourceNames.length) {
    throw new Error(
      `splicePrimaryManifest: primary Variant has ${variantCases.size} cases, but received ${sourceNames.length} sources`,
    );
  }
  for (const name of sourceNames) {
    if (!variantCases.has(name)) {
      throw new Error(`splicePrimaryManifest: primary Variant key has no case for source '${name}'`);
    }
  }

  const expectedRule = segmentRuleFor(primaryType);
  const canonicalHeader = new Beast2ElementWriter(primaryType, { segment: () => {} }).header;
  const expectedHeaderHash = computeHash(canonicalHeader);
  const decodeFence = decodeBeast2FenceFor(keyType);
  const keyCompare = compareFor(keyType as never) as (a: unknown, b: unknown) => number;

  const splicedEntries: CollectionManifestEntry[] = [];
  let prevFence: unknown;
  let hasPrev = false;

  for (const name of sourceNames) {
    const manifest = manifests.get(name)!;
    if (manifest.level !== 0n) {
      throw new Error(`splicePrimaryManifest: source '${name}' manifest level is ${manifest.level}, expected 0`);
    }
    if (!isTypeValueStructurallyEqual(manifest.type, primaryType)) {
      throw new Error(`splicePrimaryManifest: source '${name}' manifest type disagrees with source '${sourceNames[0]}'`);
    }
    if (manifest.rule !== expectedRule) {
      throw new Error(`splicePrimaryManifest: source '${name}' manifest rule is '${manifest.rule}', expected '${expectedRule}'`);
    }
    if (manifest.header !== expectedHeaderHash) {
      throw new Error(`splicePrimaryManifest: source '${name}' manifest header ${manifest.header} does not match canonical header ${expectedHeaderHash}`);
    }
    for (let i = 0; i < manifest.entries.length; i++) {
      const entry = manifest.entries[i]!;
      if (entry.count < 1n) {
        throw new Error(`splicePrimaryManifest: source '${name}' segment ${i} has non-positive count ${entry.count}`);
      }
      if (!isObjectHash(entry.hash)) {
        throw new Error(`splicePrimaryManifest: source '${name}' segment ${i} has invalid hash '${entry.hash}'`);
      }
      const fence = decodeFence(entry.fence);
      if (!isVariant(fence) || fence.type !== name) {
        throw new Error(
          `splicePrimaryManifest: source '${name}' segment ${i} fence has tag '${isVariant(fence) ? fence.type : typeof fence}', expected '${name}'`,
        );
      }
      if (hasPrev && keyCompare(prevFence, fence) >= 0) {
        throw new Error(`splicePrimaryManifest: non-ascending fence at source '${name}' segment ${i}`);
      }
      prevFence = fence;
      hasPrev = true;
      splicedEntries.push(entry);
    }
  }

  const splicedBytes = encodeCollectionManifest({
    kind: COLLECTION_MANIFEST_KIND,
    level: 0n,
    type: primaryType,
    rule: expectedRule,
    header: expectedHeaderHash,
    entries: splicedEntries,
  });
  const hash = computeHash(splicedBytes);
  return {
    hash,
    objects: [
      // The canonical header is stored with the manifest of an
      // empty-all-sources splice, which may be the first to name it
      ...(splicedEntries.length === 0 ? [{ bytes: canonicalHeader, hash: expectedHeaderHash }] : []),
      { bytes: splicedBytes, hash },
    ],
  };
}

/** Options forwarded to `TaskRunner.execute` during Stage 3 summary merges. */
export interface SummaryMergeOptions {
  readonly force?: boolean;
  readonly signal?: AbortSignal;
  readonly verbose?: boolean;
  readonly taskName?: string;
  readonly onPartitionProgress?: (progress: PartitionProgress) => void;
  readonly onWaiting?: (needs: number | null) => void;
  readonly onRequeued?: (requeue: UnitRequeue) => void;
  readonly splitScope?: SplitScope;
  readonly whole?: boolean;
}

/** Result of a Stage 3 summary merge or reconciliation. */
export type SummaryMergeOutcome =
  | { readonly merged: string; readonly cached?: boolean; readonly peakBytes?: number }
  | { readonly handedBack: string }
  | {
    readonly cancelled: true;
    readonly taskHash?: string;
    readonly inputsHash?: string;
    readonly executionId?: string;
  }
  | {
    readonly failure:
      | {
        readonly kind: 'failed';
        readonly exitCode: number;
        readonly stderr: string;
        readonly taskHash?: string;
        readonly inputsHash?: string;
        readonly executionId?: string;
      }
      | { readonly kind: 'invalid'; readonly message: string };
  };

/** Builds the deterministic Stage 3 summary-merge `TaskObject` bytes and IR
 *  bytes for merging `k >= 2` non-empty per-source summary manifests. */
export function buildSummaryMergeTask(
  indexObj: RecordIndexObject,
  k: number,
): { readonly programBytes: Uint8Array; readonly taskBytes: Uint8Array; readonly taskHash: string } {
  if (indexObj.form.type !== 'summary') {
    throw new Error(`buildSummaryMergeTask requires a summary index, got '${indexObj.form.type}'`);
  }
  const sumType = indexCollectionType(NullType, fromEastTypeValue(indexObj.keyType), RecordSummaryTotalsType);
  const sumKeyType = (sumType as { readonly key: ReturnType<typeof fromEastTypeValue> }).key;
  const emitType = FunctionType([sumKeyType, RecordSummaryTotalsType], NullType);
  const ir = with_source_map(new SourceMap(), () => withLocationCapture(false, () => {
    const program = East.function(
      [...Array.from({ length: k }, () => sumType), emitType],
      NullType,
      ($, ...params) => {
        const emit = params[k] as unknown as (key: unknown, totals: unknown) => unknown;
        for (let i = 0; i < k; i++) {
          $.for(params[i] as never, ($, totals, key) => {
            $(emit(key, totals) as never);
          });
        }
        return null;
      },
    );
    return program.toIR();
  }));
  const programBytes = encodeEastIR(ir);
  const programHash = computeHash(programBytes);
  const taskBytes = encodeTaskObject({
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: programHash, before: [] }),
    runner: indexObj.runner,
    inputs: Array.from({ length: k }, () => ({
      path: [],
      index: none,
      source: none,
      partition: some(variant('cut', { by: [] })),
    })),
    output: { path: [], kind: variant('dict', { merge: some(indexObj.form.value.mergeIr) }) },
    role: variant('data', null),
    environment: none,
  });
  return { programBytes, taskBytes, taskHash: computeHash(taskBytes) };
}

/**
 * Merges per-source summary index manifests into one materialized `merged`
 * `Dict<{ ik, k: Null }, RecordSummaryTotals>` manifest using `TaskRunner`
 * and the index's `mergeIr` (exact `INTEGER_MAX` overflow guard).
 *
 * @remarks
 * Fast-paths zero or one non-empty source manifest without invoking a runner.
 * For two or more non-empty sources, executes a standard co-partitioned
 * `TaskObject` (`output: dict(merge: some(mergeIr))`) so large summaries run
 * in parallel across pieces in `east-c`/rack/cloud and hit execution cache.
 *
 * @param storage - Storage backend
 * @param runner - Task runner
 * @param repo - Repository identifier
 * @param indexObj - Summary `RecordIndexObject` (`form.type === 'summary'`)
 * @param sourceManifests - Source name -> per-source summary manifest hash
 * @param opts - Optional cancellation, verbosity, and runner progress hooks
 * @returns Merged summary manifest hash, handed-back reason, or failure description
 */
export async function mergeSummaryManifests(
  storage: StorageBackend,
  runner: Pick<TaskRunner, 'execute'>,
  repo: string,
  indexObj: RecordIndexObject,
  sourceManifests: ReadonlyMap<string, string>,
  opts: SummaryMergeOptions = {},
): Promise<SummaryMergeOutcome> {
  if (indexObj.form.type !== 'summary') {
    return { failure: { kind: 'invalid', message: `mergeSummaryManifests requires a summary index, got '${indexObj.form.type}'` } };
  }
  const sourceNames = [...sourceManifests.keys()].sort(compareString);
  if (sourceNames.length === 0) {
    return { failure: { kind: 'invalid', message: 'mergeSummaryManifests requires at least one source manifest' } };
  }

  const nonEmpty: string[] = [];
  let firstHash: string | undefined;
  for (const name of sourceNames) {
    const hash = sourceManifests.get(name)!;
    firstHash ??= hash;
    const manifest = await readManifest(storage, repo, hash);
    if (manifest === null) {
      return { failure: { kind: 'invalid', message: `summary source '${name}' object ${hash} is not a collection manifest` } };
    }
    if (manifest.entries.length > 0) nonEmpty.push(hash);
  }
  if (nonEmpty.length === 0) return { merged: firstHash!, cached: true };
  if (nonEmpty.length === 1) return { merged: nonEmpty[0]!, cached: true };

  const { programBytes, taskBytes } = buildSummaryMergeTask(indexObj, nonEmpty.length);
  await storage.objects.write(repo, programBytes);
  const taskHash = await storage.objects.write(repo, taskBytes);

  const result = await runner.execute(storage, taskHash, nonEmpty, {
    ...launchOptions(opts),
    ...(opts.onPartitionProgress !== undefined && { onPartitionProgress: opts.onPartitionProgress }),
    ...(opts.splitScope !== undefined && { splitScope: opts.splitScope }),
    ...(opts.whole !== undefined && { whole: opts.whole }),
  });
  const ended = await endOf(storage, repo, taskHash, inputsHash(nonEmpty), result);
  if (ended !== null) return ended;
  return {
    merged: result.outputHash!,
    cached: result.cached,
    ...(result.peakBytes !== undefined && { peakBytes: result.peakBytes }),
  };
}

/** What of a summary's options a launch of its own takes. */
function launchOptions(opts: SummaryMergeOptions): TaskExecuteOptions {
  return {
    ...(opts.force !== undefined && { force: opts.force }),
    ...(opts.signal !== undefined && { signal: opts.signal }),
    ...(opts.verbose !== undefined && { verbose: opts.verbose }),
    ...(opts.taskName !== undefined && { taskName: opts.taskName }),
    ...(opts.onWaiting !== undefined && { onWaiting: opts.onWaiting }),
    ...(opts.onRequeued !== undefined && { onRequeued: opts.onRequeued }),
  };
}

/** How many bytes of a failed launch's log its outcome says: the last. */
const FAILURE_LOG_BYTES = 64 * 1024;

/** How a launch over a summary's totals ended where it did not succeed: handed
 *  back, cancelled, or failed, with what its log says; `null` where it did. */
async function endOf(
  storage: StorageBackend, repo: string, taskHash: string, inHash: string, result: TaskResult,
): Promise<Exclude<SummaryMergeOutcome, { merged: string }> | null> {
  if (result.handedBack !== undefined) return { handedBack: result.handedBack };
  const at = { taskHash, inputsHash: inHash, executionId: result.executionId };
  if (result.cancelled) return { cancelled: true, ...at };
  if (result.state === 'failed') {
    let stderr = '';
    if (result.executionId !== '') {
      try {
        const { totalSize } = await storage.logs.read(repo, taskHash, at.inputsHash, result.executionId, 'stderr', { offset: 0, limit: 0 });
        const offset = Math.max(0, totalSize - FAILURE_LOG_BYTES);
        stderr = (await storage.logs.read(repo, taskHash, at.inputsHash, result.executionId, 'stderr', { offset, limit: totalSize - offset })).data;
      } catch {
        // Ignore missing log; fall back to result.error
      }
    }
    const detail = stderr !== '' ? stderr : (result.error ?? `exit code ${result.exitCode}`);
    return { failure: { kind: 'failed', exitCode: result.exitCode ?? -1, stderr: `merging summary index: ${detail}`, ...at } };
  }
  if (result.state !== 'success' || result.outputHash === undefined) {
    return { failure: { kind: 'invalid', message: `merging summary index: ${result.error ?? 'the merge wrote no output'}` } };
  }
  return null;
}

/**
 * A summary's totals of every source as a write that changed one source made
 * them, and what they were made from: which says what has moved them since.
 */
export type SummaryTotals =
  /** Summed from each source's own, which are named: they move as those of the
   *  other sources do. */
  | { readonly kind: 'summed'; readonly merged: string; readonly sources: ReadonlyMap<string, string> }
  /** Those the record held, `over`, changed in place: they move as the record's
   *  do, whatever moves them, a repair of them among it. */
  | { readonly kind: 'changed'; readonly merged: string; readonly over: string };

/** What {@link reconcileSummaryMerged} came to: the totals, and what they are now
 *  made from, for the next try of a write that is beaten to its commit. */
export type SummaryReconciled =
  | (Extract<SummaryMergeOutcome, { merged: string }> & { readonly totals: SummaryTotals })
  | Exclude<SummaryMergeOutcome, { merged: string }>;

/**
 * Brings a summary's totals of every source up to what the record holds now, as a
 * write that changed one source commits beside others that changed theirs.
 *
 * @remarks
 * Where nothing moved them, they stand as they are, and nothing is read. Where
 * something did, what moved is worked out from the segments its two versions do
 * not share, and added to them ({@link patchMoved}). So it costs what moved,
 * whatever the record holds, and walks no commit chain, which a `$compact` may
 * have cut. A write that is beaten to its commit goes on from the totals this
 * answers, and pays at each try for what has moved since the last.
 *
 * Changes are added one after another, and a total may pass the largest Integer,
 * or below nothing, before another brings it back; or the totals changed may be
 * wrong. So a sum a summary refuses is made again whole, from each source's own,
 * by {@link mergeSummaryManifests}.
 *
 * @param storage - Storage backend
 * @param runner - Task runner
 * @param repo - Repository identifier
 * @param name - The summary, as a refusal names it
 * @param indexObj - Its `RecordIndexObject`
 * @param made - The totals the write made
 * @param latest - What the record is to hold: each source's own totals, the
 *   written source's among them; and the totals of every source it holds now
 * @param written - The source the write changed, whose change `made` holds
 * @param opts - Optional cancellation and verbosity
 * @returns The totals, or how a task ended otherwise
 *
 * @example
 * ```ts
 * const reconciled = await reconcileSummaryMerged(storage, runner, repo, 'by_month', indexObj, made, { sources, merged }, 'erp');
 * if ('merged' in reconciled) made = reconciled.totals;
 * ```
 */
export async function reconcileSummaryMerged(
  storage: StorageBackend,
  runner: Pick<TaskRunner, 'execute'>,
  repo: string,
  name: string,
  indexObj: RecordIndexObject,
  made: SummaryTotals,
  latest: { readonly sources: ReadonlyMap<string, string>; readonly merged: string },
  written: string,
  opts: SummaryMergeOptions = {},
): Promise<SummaryReconciled> {
  if (indexObj.form.type !== 'summary') {
    return { failure: { kind: 'invalid', message: `reconcileSummaryMerged requires a summary index, got '${indexObj.form.type}'` } };
  }
  const { sources } = latest;
  const summed = async (): Promise<SummaryReconciled> => {
    const outcome = await mergeSummaryManifests(storage, runner, repo, indexObj, sources, opts);
    return 'merged' in outcome ? { ...outcome, totals: { kind: 'summed', merged: outcome.merged, sources } } : outcome;
  };
  const moves = movesOf(made, latest, written);
  if (moves === null) return summed();

  let { merged } = made;
  let cached = true;
  let peakBytes: number | undefined;
  for (const { before, after } of moves) {
    // Where they are what moved and nothing more, they are what it is now
    if (merged === before) {
      merged = after;
      continue;
    }
    const patched = await patchMoved(storage, runner, repo, { target: name, summary: true, before, after, held: [merged] }, launchOptions(opts));
    if (patched.kind === 'refused') return summed();
    if (patched.kind === 'ended') return (await endOf(storage, repo, patched.taskHash, patched.inputsHash, patched.execution))!;
    merged = patched.manifests[0]!;
    cached &&= patched.cached;
    if (patched.peakBytes !== undefined) peakBytes = Math.max(peakBytes ?? 0, patched.peakBytes);
  }
  return {
    merged, cached, ...(peakBytes !== undefined && { peakBytes }),
    totals: made.kind === 'changed' ? { kind: 'changed', merged, over: latest.merged } : { kind: 'summed', merged, sources },
  };
}

/** What has moved a summary's totals since a write made them, a collection's two
 *  versions each; or `null` where that cannot be told, and they are to be summed
 *  again: where the sources are others, or the written one's own is not the one
 *  they were made with. */
function movesOf(
  made: SummaryTotals, latest: { readonly sources: ReadonlyMap<string, string>; readonly merged: string }, written: string,
): { readonly before: string; readonly after: string }[] | null {
  if (made.kind === 'changed') return made.over === latest.merged ? [] : [{ before: made.over, after: latest.merged }];
  if (made.sources.size !== latest.sources.size) return null;
  const moves: { readonly before: string; readonly after: string }[] = [];
  for (const [source, after] of latest.sources) {
    const before = made.sources.get(source);
    if (before === undefined) return null;
    if (before === after) continue;
    if (source === written) return null;
    moves.push({ before, after });
  }
  return moves;
}

/**
 * Splits a flat `Dict<Variant<sources>, Row>` collection manifest into
 * per-source canonical primary manifests (one per declared source).
 *
 * @remarks
 * Because variant keys order strictly by source tag first, all rows of any
 * source form a single contiguous span in the flat manifest: interior segments
 * whose fence and next segment's fence carry the same source tag are carried
 * over zero-copy by reference without being read, and at most `S` boundary
 * segments (where a segment spans two source tags) are decoded.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param primaryType - Declared composite primary type (`Dict<Variant, Row>`)
 * @param flatManifestHash - Flat collection manifest hash to split
 * @param sourceNames - Declared composite source names
 * @returns Map of source name -> canonical per-source primary manifest hash
 */
export async function splitFlatManifestBySource(
  storage: StorageBackend,
  repo: string,
  primaryType: EastTypeValue,
  flatManifestHash: string,
  sourceNames: readonly string[],
): Promise<Map<string, string>> {
  const sortedNames = [...sourceNames].sort(compareString);
  if (sortedNames.length === 0) {
    throw new Error('splitFlatManifestBySource: composite record must declare at least one source');
  }
  if (primaryType.type !== 'Dict') {
    throw new Error(`splitFlatManifestBySource: composite primary must be a Dict, got ${primaryType.type}`);
  }
  const keyType = segmentKeyTypeOf(primaryType);
  if (keyType === null || keyType.type !== 'Variant') {
    throw new Error(`splitFlatManifestBySource: composite primary key must be a Variant, got ${keyType?.type ?? 'none'}`);
  }
  const variantCases = new Set(keyType.value.map((c) => c.name));
  const declaredSet = new Set(sortedNames);
  if (variantCases.size !== declaredSet.size || sortedNames.some((n) => !variantCases.has(n))) {
    throw new Error('splitFlatManifestBySource: sourceNames must match the primary Variant cases exactly');
  }
  const segments = await DatasetSegments.open(storage, repo, flatManifestHash);
  if (!isTypeValueStructurallyEqual(segments.typeValue, primaryType)) {
    throw new Error('splitFlatManifestBySource: flat manifest type does not match declared composite primary type');
  }

  const n = segments.segmentCount;
  if (n === 0) {
    const emptyHash = await storeCollection(storage, repo, primaryType, []);
    return new Map(sortedNames.map((name) => [name, emptyHash]));
  }

  const tagAt = (i: number): string => (segments.fenceSync(i) as { readonly type: string }).type;
  const decodeElements = decodeBeast2ElementsFor(segments.typeValue);
  const decodedBoundary = new Map<number, Array<[unknown, unknown]>>();
  const readBoundaryRows = async (seg: number): Promise<Array<[unknown, unknown]>> => {
    let rows = decodedBoundary.get(seg);
    if (rows === undefined) {
      rows = [];
      for await (const el of decodeElements([await segments.segment(seg)])) {
        const pair = el as [unknown, unknown];
        const key = pair[0];
        if (!isVariant(key) || !declaredSet.has(key.type)) {
          throw new Error(
            `splitFlatManifestBySource: encountered row with undeclared source tag '${isVariant(key) ? key.type : typeof key}'`,
          );
        }
        rows.push(pair);
      }
      decodedBoundary.set(seg, rows);
    }
    return rows;
  };

  // Precompute segment start tags once (0 segment reads — all from manifest fences).
  const tags: string[] = new Array<string>(n);
  for (let i = 0; i < n; i++) {
    const tag = tagAt(i);
    if (!declaredSet.has(tag)) {
      throw new Error(`splitFlatManifestBySource: segment ${i} fence carries undeclared source tag '${tag}'`);
    }
    tags[i] = tag;
  }

  const result = new Map<string, string>();
  let cachedEmpty: string | undefined;
  const emptyManifest = async (): Promise<string> => {
    cachedEmpty ??= await storeCollection(storage, repo, primaryType, []);
    return cachedEmpty;
  };

  for (const name of sortedNames) {
    // 1. At most one leading boundary segment: the greatest seg j with tags[j] < name.
    let leadSeg = -1;
    for (let i = 0; i < n; i++) {
      if (compareString(tags[i]!, name) < 0) leadSeg = i;
      else break;
    }
    // 2. Contiguous range of segments whose start tag === name: [firstOwn, lastOwn].
    let firstOwn = -1;
    let lastOwn = -1;
    for (let i = leadSeg + 1; i < n; i++) {
      const c = compareString(tags[i]!, name);
      if (c === 0) {
        if (firstOwn === -1) firstOwn = i;
        lastOwn = i;
      } else if (c > 0) {
        break;
      }
    }

    const colSources: CollectionSource[] = [];
    if (leadSeg !== -1) {
      const leadRows = (await readBoundaryRows(leadSeg)).filter(([k]) => (k as { type: string }).type === name);
      if (leadRows.length > 0) colSources.push({ elements: leadRows });
    }
    if (firstOwn !== -1) {
      // Every segment i in [firstOwn, lastOwn) has tags[i] === name AND tags[i + 1] === name,
      // so every row inside it is guaranteed to have tag === name (zero reads!).
      if (lastOwn > firstOwn) {
        colSources.push({
          stored: segments.hash,
          from: firstOwn,
          to: lastOwn,
          manifest: segments.manifest,
          omitEndNextFence: true,
        });
      }
      // lastOwn starts with `name` and may spill into later sources (unless it is the
      // final segment and `name` is the last source in sorted order).
      const isFinalPure = lastOwn === n - 1 && name === sortedNames[sortedNames.length - 1];
      if (isFinalPure) {
        colSources.push({
          stored: segments.hash,
          from: lastOwn,
          to: lastOwn + 1,
          manifest: segments.manifest,
        });
      } else {
        const tailRows = (await readBoundaryRows(lastOwn)).filter(([k]) => (k as { type: string }).type === name);
        if (tailRows.length > 0) colSources.push({ elements: tailRows });
      }
    }

    if (colSources.length === 0) {
      result.set(name, await emptyManifest());
    } else {
      result.set(name, await storeCollection(storage, repo, primaryType, colSources));
    }
  }

  return result;
}
