/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A load's delta applied to its record by launches: every change of it read,
 * told apart and written by a runner, side by side.
 *
 * A Save's delta is applied by the launch that ran its program, beside it
 * (`record-launch.ts`). A load's is of any size, and may have been emitted by
 * many units, so it is applied once it is stored, by launches of its own: one a
 * collection it changes, and, of a collection it changes much of, one a range
 * of its keys. Each runs the delta's route to that collection
 * (`record-delta-programs.ts`), whose output a `patch` unit beside it takes as
 * its operations. This process reads manifests: it picks the ranges by their
 * fences, and names what the launches wrote.
 *
 * Portable: it reaches nothing of Node.
 *
 * @packageDocumentation
 */

import {
  StringType,
  compareFor,
  encodeBeast2For,
  none,
  segmentKeyTypeOf,
  some,
  variant,
  type EastTypeValue,
} from '@elaraai/east';
import { TASK_OBJECT_KIND, TaskObjectType, type RecordIndexObject, type TaskObject } from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY } from './concurrency.js';
import { DatasetSegments } from './dataset-open.js';
import type { CollectionTarget, TaskExecuteOptions, TaskResult, TaskRunner } from './execution/interfaces.js';
import { pieceSizes } from './execution/pieces.js';
import { runTogether } from './execution/together.js';
import { inputsHash } from './executions.js';
import { computeHash } from './objects.js';
import {
  DeltaCursor,
  checkLeadingRefusals,
  compositeWritten,
  deltaEntries,
  type CompositeDeltaResult,
  type CompositeDeltaState,
} from './record-apply.js';
import { deltaRoute, type DeltaArm } from './record-delta-programs.js';
import { appliedDelta, executeLaunch } from './record-launch.js';
import { storeCollection } from './store-collection.js';
import type { StorageBackend } from './storage/interfaces.js';

const compareNames = compareFor(StringType);
const encodeTask = encodeBeast2For(TaskObjectType);

/** The record's own rows, as a delta names them. */
const PRIMARY = 'primary';

/** What a load's delta is applied to. */
export interface SourceDelta {
  /** The record's collections, as the delta was made against them. */
  readonly state: CompositeDeltaState;
  /** The source loaded: the only one the delta may change. */
  readonly source: string;
  /** The delta's hash. */
  readonly delta: string;
}

/** What {@link patchSource} came to. */
export type SourcePatched =
  /** The delta is applied: the manifests it left. */
  | { readonly kind: 'patched'; readonly result: CompositeDeltaResult; readonly peakBytes?: number }
  /** A launch did not succeed, and nothing of the delta stands: which
   *  collection's it was, and its execution. */
  | {
    readonly kind: 'ended';
    readonly target: string;
    readonly taskHash: string;
    readonly inputsHash: string;
    readonly execution: TaskResult;
  };

/** A collection the delta changes, as it is held. */
interface Collection {
  readonly arm: DeltaArm;
  /** The collection, as a refusal names it. */
  readonly target: string;
  /** Its manifest. */
  readonly base: string;
  /** Whether it is a summary's totals of every source, rather than one's. */
  readonly merged: boolean;
}

/** One launch: a range of a collection's segments, and the run of the delta's
 *  that holds its changes. */
interface Launch {
  readonly collection: Collection;
  readonly held: DatasetSegments;
  /** The collection's segments it changes, `[from, to)`. */
  readonly from: number;
  readonly to: number;
  /** The delta's segments it reads, `[first, last)`. */
  readonly first: number;
  readonly last: number;
}

/** A segment of the delta that may hold a collection's changes: between which
 *  of the collection's keys, and how many. */
interface Changes {
  /** The delta's segment. */
  readonly segment: number;
  /** The first key, where the delta's fence says it; absent when the segment
   *  begins with another collection's changes. */
  readonly low?: { readonly key: unknown };
  /** The key they are all before; absent when the next segment does not say. */
  readonly high?: { readonly key: unknown };
  /** The most changes it holds. */
  readonly count: number;
}

/**
 * The segments of a delta that may hold a collection's changes, by its fences
 * alone: a run, whose first may hold another's before them.
 *
 * @param delta - The delta
 * @param arm - The collection's changes
 * @returns The segments, in order
 */
function changesOf(delta: DatasetSegments, arm: DeltaArm): Changes[] {
  // A delta's keys order by the collection's name first
  const fence = (i: number): { readonly type: string; readonly value: unknown } => delta.fenceSync(i) as never;
  // A summary's change names the source where the summary's own key holds Null
  const keyOf = (key: unknown): unknown => arm.holds === 'totals' ? { ik: (key as { readonly ik: unknown }).ik, k: null } : key;
  const found: Changes[] = [];
  for (let i = 0; i < delta.segmentCount; i++) {
    const own = fence(i);
    const next = i + 1 < delta.segmentCount ? fence(i + 1) : undefined;
    if (compareNames(own.type, arm.name) > 0) break;
    if (next !== undefined && compareNames(next.type, arm.name) < 0) continue;
    found.push({
      segment: i,
      count: delta.counts[i]!,
      ...(own.type === arm.name && { low: { key: keyOf(own.value) } }),
      ...(next?.type === arm.name && { high: { key: keyOf(next.value) } }),
    });
  }
  return found;
}

/** Where the changes of each delta segment land in a collection, and what they
 *  weigh there. */
interface Landing {
  /** The first and the last segment a run of changes may land in. */
  readonly spans: ReadonlyArray<{ readonly first: number; readonly last: number }>;
  /** The bytes of each of the collection's segments the changes are expected
   *  to have read and written again. */
  readonly weights: readonly number[];
}

/**
 * Where a delta's changes land in the collection they are of, by the fences of
 * both: nothing is read.
 *
 * @remarks
 * A run of changes lands between its first key's segment and its last's, one a
 * segment at least where there are as many changes as segments, and spread
 * evenly where there are fewer: so few changes far apart weigh the segments
 * they touch, not every one they lie among.
 *
 * @param held - The collection
 * @param changes - The changes
 * @returns Where they land
 */
function landingOf(held: DatasetSegments, changes: readonly Changes[]): Landing {
  const compare = compareFor(segmentKeyTypeOf(held.typeValue)! as never) as (a: unknown, b: unknown) => number;
  const count = held.segmentCount;
  /** The segment a key lands in: the last that starts at or before it, or the first. */
  const segmentOf = (key: unknown): number => {
    let low = 0;
    let high = count - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (compare(held.fenceSync(middle), key) <= 0) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  const touched = new Array<number>(count).fill(0);
  const spans = changes.map(({ low, high, count: rows }) => {
    const first = low === undefined ? 0 : segmentOf(low.key);
    // Of an empty collection, the place its first segment comes to
    const last = Math.max(first, high === undefined ? count - 1 : segmentOf(high.key));
    const each = Math.min(1, rows / (last - first + 1));
    for (let i = first; i <= Math.min(last, count - 1); i++) touched[i]! += each;
    return { first, last };
  });
  return { spans, weights: touched.map((part, i) => Math.min(1, part) * held.segmentBytes(i)) };
}

/**
 * The launches a collection's changes are applied by: one, or, where they weigh
 * more than one unit's work, one a range of its keys.
 *
 * @param collection - The collection
 * @param held - It, opened
 * @param changes - Its changes
 * @param landing - Where they land
 * @param target - The bytes a launch reads and writes again
 * @returns The launches, in key order
 */
function launchesOf(collection: Collection, held: DatasetSegments, changes: readonly Changes[], { spans, weights }: Landing, target: number): Launch[] {
  const starts = [0];
  let weight = 0;
  for (let i = 0; i < weights.length; i++) {
    if (weight >= target && weights[i]! > 0) {
      starts.push(i);
      weight = 0;
    }
    weight += weights[i]!;
  }
  return starts.map((from, r): Launch => {
    const to = starts[r + 1] ?? held.segmentCount;
    const own = changes.filter((_, i) => spans[i]!.last >= from && spans[i]!.first < Math.max(to, from + 1));
    return { collection, held, from, to, first: own[0]!.segment, last: own.at(-1)!.segment + 1 };
  });
}

/**
 * Applies a load's delta to its record's collections: its source's rows, its
 * source's part of each index, and each summary's merged totals.
 *
 * @remarks
 * What it leaves is what `applyCompositeDelta` leaves of the same delta, byte
 * for byte: a collection is the one the Writer writes for its value, however
 * many launches changed it. A collection the delta does not name is not opened.
 *
 * Which launches there are is read from the manifests of the delta and of each
 * collection. A launch is given the run of the delta's segments that holds its
 * changes, and changes a run of the collection's segments. Together they aim at
 * the size a split task's pieces have of what they change, so a few changes are
 * one launch a collection, and many are spread over as many as their weight
 * asks for.
 *
 * Where a runner's launch applies nothing, this process applies the operations
 * the launch stored, as a Save's are.
 *
 * @param storage - Storage backend
 * @param runner - Task runner
 * @param repo - Repository identifier
 * @param load - The delta, the source it is of, and the record's collections
 * @param options - Each launch's options: its cancellation, and whom to tell
 *   what
 * @returns The manifests it left, or the launch that did not succeed
 * @throws {DeltaConflictError} When a change disagrees with the row it lands on
 * @throws {ExternalSourceWriteError} When the delta's program refused its write
 * @throws {SummaryIntegrityError} When a change leaves a total no summary holds
 * @throws {Error} When the delta names a collection the record does not hold
 *
 * @example
 * ```ts
 * const patched = await patchSource(storage, runner, repo, { state, source: 'erp', delta }, { signal });
 * if (patched.kind === 'patched') patched.result.sources.get('erp'); // the source's new rows
 * ```
 */
export async function patchSource(
  storage: StorageBackend,
  runner: Pick<TaskRunner, 'execute' | 'executeMutation'>,
  repo: string,
  { state, source, delta: deltaHash }: SourceDelta,
  options: TaskExecuteOptions = {},
): Promise<SourcePatched> {
  const delta = await DatasetSegments.open(storage, repo, deltaHash);
  // A refusal of the program's own sorts before every change
  if (delta.segmentCount > 0 && (delta.fenceSync(0) as { readonly type: string }).type.startsWith('$')) {
    await checkLeadingRefusals(new DeltaCursor(deltaEntries(storage, repo, deltaHash)));
  }

  const collections = collectionsOf(state, source, delta.typeValue);
  // A summary's totals of one source alone are its merged ones too: changed once
  const distinct = [...new Map(collections.map((collection) => [placeOf(collection), collection])).values()];
  const planned = (await Promise.all(distinct.map(async (collection) => {
    const changes = changesOf(delta, collection.arm);
    if (changes.length === 0) return [];
    const held = await DatasetSegments.open(storage, repo, collection.base);
    return [{ collection, held, changes, landing: landingOf(held, changes) }];
  }))).flat();
  const weight = planned.reduce((sum, { landing }) => landing.weights.reduce((of, bytes) => of + bytes, sum), 0);
  const target = options.whole === true ? Infinity : pieceSizes(weight).target;
  const changed = planned.map(({ collection, held, changes, landing }) => ({
    collection, held, launches: launchesOf(collection, held, changes, landing, target),
  }));

  const manifests = new Map<Launch, string>();
  let peakBytes: number | undefined;
  const changesFor = deltaRuns(storage, repo, delta);
  const all = changed.flatMap(({ launches }) => launches);
  const ended = await runTogether(all, options.width ?? OBJECT_CONCURRENCY, options, async (launch, shared) => {
    const ran = await runLaunch(storage, runner, repo, launch, delta.typeValue, await changesFor(launch), { ...options, ...shared });
    if (ran.kind === 'ended') return ran;
    manifests.set(launch, ran.manifest);
    if (ran.peakBytes !== undefined) peakBytes = Math.max(peakBytes ?? 0, ran.peakBytes);
    return undefined;
  });
  if (ended !== undefined) return ended;

  // A collection changed over several ranges is what they left, one after another
  const written = new Map(await Promise.all(changed.map(async ({ collection, held, launches }): Promise<[string, string]> => {
    const parts = launches.map((launch) => manifests.get(launch)!);
    return [placeOf(collection), parts.length === 1 ? parts[0]! : await storeCollection(storage, repo, held.typeValue, parts.map((stored) => ({ stored })))];
  })));
  const sources = new Map<string, string>();
  const indexes = new Map<string, { sources: Map<string, string>; merged?: string }>();
  for (const collection of collections) {
    const manifest = written.get(placeOf(collection));
    if (manifest === undefined) continue;
    const { arm: { name }, merged } = collection;
    if (name === PRIMARY) {
      sources.set(source, manifest);
      continue;
    }
    const index = indexes.get(name) ?? { sources: new Map<string, string>() };
    indexes.set(name, index);
    if (merged) index.merged = manifest;
    else index.sources.set(source, manifest);
  }
  return { kind: 'patched', result: compositeWritten(state, { sources, indexes }), ...(peakBytes !== undefined && { peakBytes }) };
}

/** Where a collection is written: by the arm of the delta it takes and the
 *  manifest it holds, which is all its new one is made of. */
function placeOf({ arm, base }: Collection): string {
  return `${arm.name}\n${base}`;
}

/** The collections a load of a source may change. */
function collectionsOf(state: CompositeDeltaState, source: string, deltaType: EastTypeValue): Collection[] {
  const rows = state.sources.get(source);
  if (rows === undefined) throw new Error(`the load is of source '${source}', which this record does not hold`);
  const collections: Collection[] = [{ arm: { name: PRIMARY, holds: 'rows', source }, target: `${PRIMARY}:${source}`, base: rows, merged: false }];
  for (const [name, index] of state.indexes) {
    const own = index.sources.get(source);
    if (own === undefined) throw new Error(`composite index '${name}' holds no manifest for source '${source}'`);
    const arm: DeltaArm = { name, holds: index.merged.type === 'some' ? 'totals' : 'entries', source };
    collections.push({ arm, target: name, base: own, merged: false });
    if (index.merged.type === 'some') collections.push({ arm, target: name, base: index.merged.value, merged: true });
  }
  const held = new Set(collections.map(({ arm }) => arm.name));
  const names = segmentKeyTypeOf(deltaType);
  if (names?.type !== 'Variant') throw new Error('the load\'s delta is not keyed by what it changes');
  for (const { name } of names.value) {
    if (!name.startsWith('$') && !held.has(name)) {
      throw new Error(`the load's delta names target '${name}', which this record does not hold — it has ${[...held].join(', ')}`);
    }
  }
  return collections;
}

/**
 * Stores the runs of a delta's segments its launches read, each once: a run is
 * named by its segments, and none of them is read.
 *
 * @returns Gives a launch the object its program reads as the delta
 */
function deltaRuns(storage: StorageBackend, repo: string, delta: DatasetSegments): (launch: Launch) => Promise<string> {
  const runs = new Map<string, Promise<string>>();
  return ({ first, last }) => {
    if (first === 0 && last === delta.segmentCount) return Promise.resolve(delta.hash);
    const at = `${first}-${last}`;
    let run = runs.get(at);
    if (run === undefined) {
      run = storeCollection(storage, repo, delta.typeValue, [{ stored: delta.hash, manifest: delta.manifest, from: first, to: last }]);
      // Taken by every launch that reads it, each raising its failure
      run.catch(() => {});
      runs.set(at, run);
    }
    return run;
  };
}

/**
 * Runs one launch: the delta's route to a collection, and a patch of the range
 * of it the launch is of.
 *
 * @returns The range's manifest once changed, or the execution that did not
 *   succeed
 */
async function runLaunch(
  storage: StorageBackend,
  runner: Pick<TaskRunner, 'execute' | 'executeMutation'>,
  repo: string,
  { collection, held, from, to }: Launch,
  deltaType: EastTypeValue,
  changes: string,
  options: TaskExecuteOptions,
): Promise<{ readonly kind: 'written'; readonly manifest: string; readonly peakBytes?: number } | Extract<SourcePatched, { kind: 'ended' }>> {
  const { arm, target } = collection;
  const whole = from === 0 && to === held.segmentCount;
  const base = whole ? held.hash
    : await storeCollection(storage, repo, held.typeValue, [{ stored: held.hash, manifest: held.manifest, from, to }]);
  const route = deltaRoute(deltaType, arm);
  const [, taskHash, bounds] = await storage.objects.writeMany(repo, [
    route.ir,
    encodeTask(routeTask(computeHash(route.ir))),
    route.encodeBounds({
      base,
      from: from === 0 ? none : some(held.fenceSync(from)),
      to: to === held.segmentCount ? none : some(held.fenceSync(to)),
    }),
  ]);
  const inputHashes = [changes, bounds!];
  const targets: CollectionTarget = { kind: 'collection', target, base, summary: arm.holds === 'totals' };
  const { execution, apply } = await executeLaunch(storage, runner, { taskHash: taskHash!, inputHashes, targets }, {
    ...options,
    // A launch the cache answers applies nothing
    force: true,
    anyRuntime: true,
  });
  if (execution.state !== 'success' || execution.outputHash === undefined) {
    return { kind: 'ended', target, taskHash: taskHash!, inputsHash: inputsHash(inputHashes), execution };
  }
  const { manifest } = await appliedDelta(storage, repo, targets, execution.outputHash, apply);
  return { kind: 'written', manifest, ...(execution.peakBytes !== undefined && { peakBytes: execution.peakBytes }) };
}

/**
 * The tasks a source's loads are applied by, one a collection: how a caller
 * that knows a load by its record finds the executions of its launches.
 *
 * @param deltaType - The type of the delta the source's load emits
 * @param source - The source
 * @param indexes - The record's indexes, by name, as they are declared
 * @returns The tasks' hashes
 */
export function patchTaskHashes(deltaType: EastTypeValue, source: string, indexes: Iterable<readonly [name: string, index: RecordIndexObject]>): string[] {
  const arms: DeltaArm[] = [
    { name: PRIMARY, holds: 'rows', source },
    ...[...indexes].map(([name, { form }]): DeltaArm => ({ name, holds: form.type === 'summary' ? 'totals' : 'entries', source })),
  ];
  return arms.map((arm) => computeHash(encodeTask(routeTask(computeHash(deltaRoute(deltaType, arm).ir)))));
}

/** The task a route runs as: East and nothing else, on east-c. */
function routeTask(program: string): TaskObject {
  const input = { path: [], index: none, source: none, partition: none };
  return {
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program }),
    runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
    inputs: [input, input],
    output: { path: [], kind: variant('dict', { merge: none }) },
    role: variant('data', null),
    environment: none,
  };
}
