/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Stored changes applied to a record's collections by launches: every change
 * read, told apart and written by a runner, side by side.
 *
 * A Save's delta is applied by the launch that ran its program, beside it
 * (`record-launch.ts`). A load's changes are of any size, and may have been
 * worked out by many units, so they are applied once they are stored, by launches
 * of their own: one a collection they change, and, of a collection they change
 * much of, one a range of its keys. Each is a task whose output is its first
 * input changed (`executePatch`): the collection, or the range of it, changed as
 * a program says (`record-delta-programs.ts`). So a load taken up again finds what
 * its launches left. This process reads manifests: it picks the ranges by their
 * fences, and names what the launches wrote.
 *
 * The changes are one of two things:
 *
 * - a load's **delta**, which its program emitted, of every collection the load
 *   changes ({@link patchSource});
 * - **two versions** of a collection, where what became of the one is done to
 *   others that hold it, or hold it among more ({@link patchMoved}): the entries a
 *   source's rows gave an index before a load and after it; a summary's totals,
 *   where another write has changed them since a load read them.
 *
 * Portable: it reaches nothing of Node.
 *
 * @packageDocumentation
 */

import {
  StringType,
  compareFor,
  none,
  segmentKeyTypeOf,
  some,
  type EastTypeValue,
} from '@elaraai/east';
import type { RecordIndexObject } from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY } from './concurrency.js';
import { DatasetSegments } from './dataset-open.js';
import { ObjectNotFoundError } from './errors.js';
import type { TaskExecuteOptions, TaskResult, TaskRunner } from './execution/interfaces.js';
import { pieceSizes } from './execution/pieces.js';
import { ranTogether, runTogether, type WorkRan } from './execution/together.js';
import { inputsHash } from './executions.js';
import { computeHash } from './objects.js';
import {
  checkLeadingRefusals,
  compositeWritten,
  deltaEntries,
  type CompositeDeltaResult,
  type CompositeDeltaState,
} from './record-apply.js';
import { deltaRoute, entriesMoved, totalsMoved, type DeltaArm, type RangeProgram } from './record-delta-programs.js';
import { executePatch, patchTask } from './record-launch.js';
import { manifestCutElsewhere, storeCollection, storeSegments } from './store-collection.js';
import type { StorageBackend } from './storage/interfaces.js';

const compareNames = compareFor(StringType);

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

/** An execution that did not succeed, for no reason of the collection's: nothing
 *  of the changes stands. */
export interface LaunchEnded {
  readonly kind: 'ended';
  /** The collection it was of. */
  readonly target: string;
  readonly taskHash: string;
  readonly inputsHash: string;
  readonly execution: TaskResult;
}

/** A collection does not take its changes: an operation is not as the entry it
 *  lands on, or a total is one no summary holds. The launch it was of says which. */
interface ChangesRefused {
  readonly kind: 'refused';
}

/** What {@link patchSource} came to. */
export type SourcePatched =
  /** The delta is applied: the manifests it left. */
  | (WorkRan & { readonly kind: 'patched'; readonly result: CompositeDeltaResult })
  | ChangesRefused
  | LaunchEnded;

/** A collection the delta changes, as it is held. */
interface Collection {
  readonly arm: DeltaArm;
  /** The collection, as a launch of it that did not succeed is said to be of. */
  readonly target: string;
  /** Its manifest. */
  readonly base: string;
  /** Whether it is a summary's totals of every source, rather than one's. */
  readonly merged: boolean;
}

/** One collection to change. */
interface Change {
  /** The collection, as a launch of it that did not succeed is said to be of. */
  readonly target: string;
  readonly held: DatasetSegments;
  /** Says what the changes do to it, between two of its keys. */
  readonly program: RangeProgram;
  /** What the program reads after the collection, in order. */
  readonly reads: readonly ChangesRead[];
}

/** A stored collection the changes of another are read from, and the segments of
 *  it that may hold one, in order. */
export interface ChangesRead {
  readonly stored: DatasetSegments;
  readonly runs: readonly ChangesRun[];
}

/** A segment that may hold a collection's changes: between which of the
 *  collection's keys, and how many. */
export interface ChangesRun {
  readonly segment: number;
  /** The first key, where the segment's fence says it; absent when it begins with
   *  another collection's changes. */
  readonly low?: { readonly key: unknown };
  /** The key they are all before; absent when the next segment does not say. */
  readonly high?: { readonly key: unknown };
  /** The most changes it holds. */
  readonly count: number;
}

/** One launch: a range of a collection's segments, and the segments that hold its
 *  changes. */
interface Launch {
  readonly change: Change;
  /** The collection's segments it changes, `[from, to)`. */
  readonly from: number;
  readonly to: number;
  /** Of each of what its program reads, the segments `[first, last)`: none where
   *  it holds no change of the range. */
  readonly reads: readonly { readonly first: number; readonly last: number }[];
}

/**
 * The segments of a delta that may hold a collection's changes, by its fences
 * alone: a run, whose first may hold another's before them.
 *
 * @param delta - The delta
 * @param arm - The collection's changes
 * @returns The segments, in order
 */
function changesOf(delta: DatasetSegments, arm: DeltaArm): ChangesRun[] {
  // A delta's keys order by the collection's name first
  const fence = (i: number): { readonly type: string; readonly value: unknown } => delta.fenceSync(i) as never;
  // A summary's change names the source where the summary's own key holds Null
  const keyOf = (key: unknown): unknown => arm.holds === 'totals' ? { ik: (key as { readonly ik: unknown }).ik, k: null } : key;
  const found: ChangesRun[] = [];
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

/** Where the changes each segment holds land in a collection, and what they weigh
 *  there. */
interface Landing {
  /** Of each of what the changes are read from, the first and the last segment
   *  each of its runs may land in. */
  readonly spans: ReadonlyArray<ReadonlyArray<{ readonly first: number; readonly last: number }>>;
  /** The bytes of each of the collection's segments the changes are expected
   *  to have read and written again. */
  readonly weights: readonly number[];
}

/**
 * Where changes land in the collection they are of, by its fences and those of
 * what they are read from: nothing is read.
 *
 * @remarks
 * A run of changes lands between its first key's segment and its last's, one a
 * segment at least where there are as many changes as segments, and spread
 * evenly where there are fewer: so few changes far apart weigh the segments
 * they touch, not every one they lie among.
 *
 * @param change - The collection, and what its changes are read from
 * @returns Where they land
 */
function landingOf({ held, reads }: Change): Landing {
  const compare = compareFor(segmentKeyTypeOf(held.typeValue)! as never) as (a: unknown, b: unknown) => number;
  const count = held.segmentCount;
  /** The last segment that starts before a key, or `through` it at the key too: the
   *  first where none does. */
  const segmentOf = (key: unknown, through: boolean): number => {
    let low = 0;
    let high = count - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (compare(held.fenceSync(middle), key) < (through ? 1 : 0)) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  const touched = new Array<number>(count).fill(0);
  const spans = reads.map(({ runs }) => runs.map(({ low, high, count: rows }) => {
    const first = low === undefined ? 0 : segmentOf(low.key, true);
    // Of an empty collection, the place its first segment comes to
    const last = Math.max(first, high === undefined ? count - 1 : segmentOf(high.key, false));
    const each = Math.min(1, rows / (last - first + 1));
    for (let i = first; i <= Math.min(last, count - 1); i++) touched[i]! += each;
    return { first, last };
  }));
  return { spans, weights: touched.map((part, i) => Math.min(1, part) * held.segmentBytes(i)) };
}

/**
 * The launches a collection is changed by: one, or, where its changes weigh more
 * than one unit's work, one a range of its keys.
 *
 * @param change - The collection, and what its changes are read from
 * @param landing - Where they land
 * @param target - The bytes a launch reads and writes again
 * @returns The launches, in key order
 */
function launchesOf(change: Change, { spans, weights }: Landing, target: number): Launch[] {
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
    const to = starts[r + 1] ?? change.held.segmentCount;
    return {
      change, from, to,
      reads: change.reads.map(({ runs }, of) => {
        const own = runs.filter((_, i) => spans[of]![i]!.last >= from && spans[of]![i]!.first < Math.max(to, from + 1));
        return own.length === 0 ? { first: 0, last: 0 } : { first: own[0]!.segment, last: own.at(-1)!.segment + 1 };
      }),
    };
  });
}

/** What {@link launchChanges} came to. */
type ChangesLaunched =
  /** Every collection's manifest once changed, in the order they were given. */
  | (WorkRan & { readonly kind: 'changed'; readonly manifests: string[] })
  | ChangesRefused
  | LaunchEnded;

/**
 * Changes collections, by the launches their weight asks for.
 *
 * @remarks
 * Which launches there are is read from the manifests of the collections, and of
 * what their changes are read from. A launch is given the segments that hold its
 * changes, and changes a run of its collection's. Together they aim at the size a
 * split task's pieces have of what they change, so a few changes are one launch a
 * collection, and many are spread over as many as their weight asks for. What they
 * leave is what one launch over all of a collection's changes leaves, byte for
 * byte: a collection is the one the Writer writes for its value, however many
 * launches changed it.
 */
async function launchChanges(
  storage: StorageBackend, runner: Pick<TaskRunner, 'execute'>, repo: string, changes: readonly Change[], options: TaskExecuteOptions,
): Promise<ChangesLaunched> {
  const landings = changes.map(landingOf);
  const weight = landings.reduce((sum, { weights }) => weights.reduce((of, bytes) => of + bytes, sum), 0);
  const target = options.whole === true ? Infinity : pieceSizes(weight).target;
  const launches = changes.map((change, i) => launchesOf(change, landings[i]!, target));

  const manifests = new Map<Launch, string>();
  const ran: WorkRan[] = [];
  const runOf = storedRuns(storage, repo);
  const ended = await runTogether(launches.flat(), options.width ?? OBJECT_CONCURRENCY, options, async (launch, shared) => {
    const { change: { target, held, program }, from, to } = launch;
    const [base, ...reads] = await Promise.all([
      from === 0 && to === held.segmentCount ? held.hash
        : storeCollection(storage, repo, held.typeValue, [{ stored: held.hash, manifest: held.manifest, from, to }]),
      ...launch.change.reads.map(({ stored }, i) => runOf(stored, launch.reads[i]!)),
    ]);
    const bounds = program.encodeBounds({
      from: from === 0 ? none : some(held.fenceSync(from)),
      to: to === held.segmentCount ? none : some(held.fenceSync(to)),
    });
    const { taskHash, inputHashes, execution, refused } = await executePatch(storage, runner, repo, program, [base, ...reads, bounds], { ...options, ...shared });
    if (refused) return { kind: 'refused' as const };
    if (execution.state !== 'success' || execution.outputHash === undefined) {
      return { kind: 'ended' as const, target, taskHash, inputsHash: inputsHash(inputHashes), execution };
    }
    manifests.set(launch, execution.outputHash);
    ran.push(execution);
    return undefined;
  });
  if (ended !== undefined) return ended;

  // A collection changed over several ranges is what they left, one after another
  const written = await Promise.all(changes.map(async ({ held }, i) => {
    const parts = launches[i]!.map((launch) => manifests.get(launch)!);
    return parts.length === 1 ? parts[0]! : storeCollection(storage, repo, held.typeValue, parts.map((stored) => ({ stored })));
  }));
  return { kind: 'changed', manifests: written, ...ranTogether(ran) };
}

/**
 * Stores the runs of segments launches read, each once, however many read it: a
 * run is named by its segments, and none of them is read.
 *
 * @returns Gives the object a program reads as a run `[first, last)` of a
 *   collection's segments
 */
function storedRuns(storage: StorageBackend, repo: string): (stored: DatasetSegments, run: { readonly first: number; readonly last: number }) => Promise<string> {
  const runs = new Map<string, Promise<string>>();
  return ({ hash, manifest, segmentCount }, { first, last }) => {
    if (first === 0 && last === segmentCount) return Promise.resolve(hash);
    const at = `${hash}\n${first}-${last}`;
    let run = runs.get(at);
    if (run === undefined) {
      run = storeSegments(storage, repo, manifest, (i) => i >= first && i < last).then((stored) => stored.hash);
      // Taken by every launch that reads it, each raising its failure
      run.catch(() => {});
      runs.set(at, run);
    }
    return run;
  };
}

/**
 * Applies a load's delta to its record's collections: its source's rows, its
 * source's part of each index, and each summary's merged totals.
 *
 * @remarks
 * What it leaves is what one launch over the whole delta leaves, byte for byte.
 * A collection the delta does not name is not opened.
 *
 * @param storage - Storage backend
 * @param runner - Task runner
 * @param repo - Repository identifier
 * @param load - The delta, the source it is of, and the record's collections
 * @param options - Each launch's options: its cancellation, whether it is run
 *   again where the cache would serve it, and whom to tell what
 * @returns The manifests it left; or that a collection refuses its changes, or the
 *   launch that did not succeed
 * @throws {ExternalSourceWriteError} When the delta's program refused its write
 * @throws {DeltaConflictError} When the delta's program found its write stale,
 *   which no load's does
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
  runner: Pick<TaskRunner, 'execute'>,
  repo: string,
  { state, source, delta: deltaHash }: SourceDelta,
  options: TaskExecuteOptions = {},
): Promise<SourcePatched> {
  const delta = await DatasetSegments.open(storage, repo, deltaHash);
  // A refusal of the program's own sorts before every change
  if (delta.segmentCount > 0 && (delta.fenceSync(0) as { readonly type: string }).type.startsWith('$')) {
    await checkLeadingRefusals(deltaEntries(storage, repo, deltaHash));
  }

  const collections = collectionsOf(state, source, delta.typeValue);
  // A summary's totals of one source alone are its merged ones too: changed once
  const distinct = new Map(collections.map((collection) => [placeOf(collection), collection]));
  const planned = (await Promise.all([...distinct].map(async ([place, { arm, target, base }]) => {
    const runs = changesOf(delta, arm);
    if (runs.length === 0) return [];
    const held = await DatasetSegments.open(storage, repo, base);
    return [{ place, change: { target, held, program: deltaRoute(delta.typeValue, arm), reads: [{ stored: delta, runs }] } }];
  }))).flat();
  const launched = await launchChanges(storage, runner, repo, planned.map(({ change }) => change), options);
  if (launched.kind !== 'changed') return launched;

  const written = new Map(planned.map(({ place }, i) => [place, launched.manifests[i]!]));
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
  return { ...ranTogether([launched]), kind: 'patched', result: compositeWritten(state, { sources, indexes }) };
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
 * What work over something a record holds comes to; or `null` where it cannot be
 * done, since a step of it failed, or the store has lost an object of what the
 * record holds.
 *
 * @remarks
 * For work whose caller has all it takes to go without: a `source.loadDiff` is
 * given every row its source is to hold, and a summary's totals are the sum of
 * its sources'. So a record that has lost an object of an index is mended by the
 * next load of its source. An execution that failed is recorded, as any is. One
 * that was stopped, or handed back by where it ran, says nothing of the kind, and
 * ends the work.
 *
 * @param work - The work
 * @returns What it came to, or `null`; or the execution that was stopped
 */
export async function whereItCan<T extends { readonly kind: string }>(work: () => Promise<T | LaunchEnded | null>): Promise<T | LaunchEnded | null> {
  try {
    const answer = await work();
    if (answer?.kind !== 'ended') return answer;
    const { cancelled, handedBack } = (answer as LaunchEnded).execution;
    return cancelled === true || handedBack !== undefined ? answer : null;
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return null;
    throw err;
  }
}

/** What became of one collection, to be done to others. */
export interface CollectionMoved {
  /** Whether they are a summary's totals, which what moved is added to, or an
   *  index's entries, which come, change and go. */
  readonly summary: boolean;
  /** The one that moved, as it was and as it is: their manifests. */
  readonly before: string;
  readonly after: string;
  /** The manifests of those it is done to. */
  readonly held: readonly string[];
}

/** Collections once what became of another is done to them: the manifest each now
 *  has, in the order they were given. */
export interface MovedPatched extends WorkRan {
  readonly kind: 'patched';
  readonly manifests: readonly string[];
}

/**
 * Does to collections what became of another between two versions of it.
 *
 * @remarks
 * Only the segments the two versions do not share are read of them, and of the
 * others the segments what moved lands in. So it costs what moved, whatever any
 * of them holds, and runs nothing where nothing did.
 *
 * @param storage - Storage backend
 * @param runner - Task runner
 * @param repo - Repository identifier
 * @param moved - The two versions, and the collections
 * @param options - Each launch's options
 * @returns The manifests the collections now have; or `null` where they are to be
 *   made anew: one of them does not hold what moved, or lies in segments an older
 *   release cut, or it cannot be done ({@link whereItCan}); or the launch that was
 *   stopped
 *
 * @example
 * ```ts
 * const patched = await patchMoved(storage, runner, repo, { summary: true, before, after, held: [totals] });
 * if (patched?.kind === 'patched') patched.manifests[0]; // the totals, with what moved added
 * ```
 */
export function patchMoved(
  storage: StorageBackend,
  runner: Pick<TaskRunner, 'execute'>,
  repo: string,
  { summary, before, after, held }: CollectionMoved,
  options: TaskExecuteOptions = {},
): Promise<MovedPatched | LaunchEnded | null> {
  return whereItCan(async () => {
    const distinct = [...new Set(held)];
    const collections = await Promise.all(distinct.map((hash) => DatasetSegments.open(storage, repo, hash)));
    // Asked where nothing moved too: what an older release cut is not to be kept
    if (collections.some(({ manifest }) => manifestCutElsewhere(manifest) !== null)) return null;
    if (before === after) return { kind: 'patched', manifests: held, cached: true };
    const [was, is] = await Promise.all([DatasetSegments.open(storage, repo, before), DatasetSegments.open(storage, repo, after)]);
    const reads = await Promise.all([unshared(storage, repo, was, is), unshared(storage, repo, is, was)]);
    const program = summary ? totalsMoved(was.typeValue) : entriesMoved(was.typeValue);
    const target = summary ? "a summary's totals" : "an index's entries";
    const launched = await launchChanges(storage, runner, repo, collections.map((collection) => ({ target, held: collection, program, reads })), options);
    if (launched.kind === 'refused') return null;
    if (launched.kind === 'ended') return launched;
    const now = new Map(distinct.map((hash, i) => [hash, launched.manifests[i]!]));
    return { ...launched, kind: 'patched', manifests: held.map((hash) => now.get(hash)!) };
  });
}

/**
 * The segments of a collection another version of it does not hold, as a
 * collection of its own: all of it that says what became of it. No segment is
 * read.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param version - The collection
 * @param other - The other version
 * @returns The segments, or the collection itself where the two share none; and
 *   between which keys each lies, which the segment after it said, theirs or not
 */
export async function unshared(storage: StorageBackend, repo: string, version: DatasetSegments, other: DatasetSegments): Promise<ChangesRead> {
  const held = new Set(other.manifest.entries.map(({ hash }) => hash));
  const own = version.manifest.entries.flatMap(({ hash }, i) => (held.has(hash) ? [] : [i]));
  const runs = own.map((i, segment): ChangesRun => ({
    segment, count: version.counts[i]!, low: { key: version.fenceSync(i) }, ...(i + 1 < version.segmentCount && { high: { key: version.fenceSync(i + 1) } }),
  }));
  if (own.length === version.segmentCount) return { stored: version, runs };
  const kept = new Set(own);
  return { stored: await DatasetSegments.of(storage, repo, await storeSegments(storage, repo, version.manifest, (i) => kept.has(i))), runs };
}

/**
 * The tasks a source's loads are applied by where they are made by their delta,
 * one a collection: how a caller that knows a load by its record finds the
 * executions of its launches.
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
  return arms.map((arm) => computeHash(patchTask(deltaRoute(deltaType, arm))));
}
