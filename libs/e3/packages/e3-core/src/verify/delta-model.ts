/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What applying a delta must come to, worked out on whole values: the model a
 * launch is held to ({@link modelApplied}).
 *
 * A launch applies a delta a segment at a time, in a runner's process, and
 * reads only the segments its changes land in. The model does none of that. It
 * reads the delta whole and each collection whole, changes the values with
 * East's own patch, or a summary's totals with its fold, and stores what comes
 * out through the door any value is stored by. So the manifests it answers are,
 * by definition, those of the record after the write, and where it refuses, the
 * refusal is the first in the order a launch answers in: the rows' before any
 * index's, the indexes by name, a source at a time, and the total of every
 * source last.
 *
 * It holds whole collections in memory, so it is a test's, and no write's.
 *
 * {@link modelPatched} is the same of one collection, for a task whose output is
 * its first input changed. {@link launchedDelta} applies a delta that is stored
 * as a launch does, with its units run in this process, for a test that has a
 * delta and no program.
 *
 * @packageDocumentation
 */

import {
  ConflictError,
  EastError,
  SortedMap,
  StringType,
  applyFor,
  compareFor,
  decodeBeast2For,
  decodeEastIR,
  fromEastTypeValue,
  isVariant,
  none,
  printFor,
  segmentKeyTypeOf,
  some,
  variant,
  type EastType,
  type EastTypeValue,
  type option,
} from '@elaraai/east';
import { DELTA_CONFLICT, DELTA_EXTERNAL, type RecordSummaryTotals } from '@elaraai/e3-types';
import { DatasetSegments, readDatasetWhole } from '../dataset-open.js';
import type { MutationApply, MutationTargets, MutationWritten } from '../execution/interfaces.js';
import { deltaEntries } from '../record-apply.js';
import { summaryFold } from '../record-fold.js';
import { INDEX_DISAGREES, relayDelta } from '../record-launch.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { datasetWrite } from '../trees.js';
import { InProcessUnitRunner } from './sim-runner.js';

const compareString = compareFor(StringType);

/** The largest and the smallest Integer. */
const INTEGER_MAX = (1n << 63n) - 1n;
const INTEGER_MIN = -(1n << 63n);

/** A summary's change of one total. */
type Fold = (key: unknown, held: option<RecordSummaryTotals>, change: RecordSummaryTotals) => option<RecordSummaryTotals>;

/** The changes made to one collection, by its own keys, in order. */
type Changes = [key: unknown, change: variant][];

/** One collection of the record, and the changes the delta makes to it. */
interface Part {
  /** The collection, as a refusal names it. */
  readonly target: string;
  /** The index it is held in, or `null` for the record's rows. */
  readonly index: string | null;
  /** The source whose rows it is of, or `null` for one every source's changes
   *  go to. */
  readonly source: string | null;
  /** The manifest it holds. */
  readonly base: string;
  /** Its changes, in the delta's order. */
  readonly changes: Changes;
}

/** Changes of a total that no Integer holds together. */
class SumError extends Error {}

/** The collections of a record a write may change, in the order a launch
 *  answers their refusals in. */
function partsOf(targets: MutationTargets): Part[] {
  const parts: Part[] = [];
  const add = (target: string, index: string | null, source: string | null, base: string): void => { parts.push({ target, index, source, base, changes: [] }); };
  switch (targets.kind) {
    case 'plain': {
      const primary = targets.targets.get('primary');
      if (primary !== undefined) add('primary', null, null, primary);
      for (const name of [...targets.targets.keys()].filter((each) => each !== 'primary').sort(compareString)) add(name, name, null, targets.targets.get(name)!);
      break;
    }
    case 'composite': {
      const { sources, indexes } = targets.state;
      const written = [...sources.keys()].filter((source) => targets.allowed.has(source)).sort(compareString);
      for (const source of written) add(`primary:${source}`, null, source, sources.get(source)!);
      for (const name of [...indexes.keys()].sort(compareString)) {
        const { sources: held, merged } = indexes.get(name)!;
        for (const source of written) add(name, name, source, held.get(source)!);
        if (merged.type === 'some') add(name, name, null, merged.value);
      }
      break;
    }
  }
  return parts;
}

/** The source a composite record's change is of: its row's case, or the name a
 *  summary's change gives. */
function sourceOf(target: string, key: unknown): string {
  if (target === 'primary') return (key as variant).type;
  const { k } = key as { readonly k: unknown };
  return isVariant(k) ? k.type : k as string;
}

/** Reads a stored collection whole. */
async function whole(storage: StorageBackend, repo: string, hash: string): Promise<{ typeValue: EastTypeValue; type: EastType; value: unknown }> {
  const { typeValue } = await DatasetSegments.open(storage, repo, hash);
  const type = fromEastTypeValue(typeValue);
  return { typeValue, type, value: decodeBeast2For(type)(await readDatasetWhole(storage, repo, hash)) };
}

/** A summary's totals once these changes are added to them, those of one key
 *  summed first and added exactly. `null` where they come to nothing. */
function totalled(typeValue: EastTypeValue, held: SortedMap<unknown, RecordSummaryTotals>, changes: Changes): SortedMap<unknown, RecordSummaryTotals> | null {
  const keyValue = segmentKeyTypeOf(typeValue)!;
  const compare = compareFor(keyValue) as (a: unknown, b: unknown) => -1 | 0 | 1;
  const net = new SortedMap<unknown, RecordSummaryTotals>(undefined, compare);
  for (const [key, change] of changes) {
    if (change.type !== 'add') throw new Error(`a summary's change is what to add to a total, not a '${change.type}'`);
    const { count, ms } = change.value as RecordSummaryTotals;
    const sum = net.get(key) ?? { count: 0n, ms: 0n };
    net.set(key, { count: sum.count + count, ms: sum.ms + ms });
  }
  const fold = decodeEastIR(summaryFold(keyValue)).compile([]) as Fold;
  const printKey = printFor(keyValue);
  const after = new SortedMap(held, compare);
  let changed = false;
  for (const [key, change] of net) {
    if (change.count === 0n && change.ms === 0n) continue;
    for (const [name, total] of [['count', change.count], ['ms', change.ms]] as const) {
      if (total < INTEGER_MIN || total > INTEGER_MAX) throw new SumError(`the ${name} of the changes under ${printKey(key)} come to ${total}, which no Integer holds`);
    }
    const before = held.get(key);
    const total = fold(key, before === undefined ? none : some(before), change);
    if (total.type === 'some') after.set(key, total.value);
    else after.delete(key);
    changed = true;
  }
  return changed ? after : null;
}

/** What a collection's changes come to: the manifest it then holds, the one it
 *  held where they come to nothing; or why it refuses them, and whether a
 *  summary's fold does. */
type Changed = { readonly manifest: string } | { readonly refused: string; readonly fold: boolean };

/** Makes changes to a stored collection, whole. */
async function changed(storage: StorageBackend, repo: string, base: string, changes: Changes): Promise<Changed> {
  if (changes.length === 0) return { manifest: base };
  const { typeValue, type, value } = await whole(storage, repo, base);
  let after: unknown;
  try {
    after = changes[0]![1].type === 'add'
      ? totalled(typeValue, value as SortedMap<unknown, RecordSummaryTotals>, changes)
      : (applyFor(typeValue) as (held: unknown, patch: unknown) => unknown)(value, variant('patch', new SortedMap(changes, compareFor(segmentKeyTypeOf(typeValue)!) as (a: unknown, b: unknown) => -1 | 0 | 1)));
  } catch (err) {
    if (err instanceof ConflictError) return { refused: err.message, fold: false };
    if (err instanceof EastError) return { refused: err.eastMessage, fold: true };
    if (err instanceof SumError) return { refused: err.message, fold: true };
    throw err;
  }
  return { manifest: after === null ? base : await datasetWrite(storage, repo, after, type) };
}

/** What the record holds after a write, from the manifests of the collections
 *  it changed. */
function writtenOf(targets: MutationTargets, manifests: ReadonlyMap<Part, string>): MutationWritten {
  switch (targets.kind) {
    case 'plain': return { kind: 'plain', targets: new Map([...manifests].map(([{ target }, manifest]) => [target, manifest])) };
    case 'composite': {
      const sources = new Map<string, string>();
      const indexes = new Map<string, { sources: Map<string, string>; merged?: string }>();
      for (const [{ index, source }, manifest] of manifests) {
        if (index === null) {
          sources.set(source!, manifest);
          continue;
        }
        let of = indexes.get(index);
        if (of === undefined) {
          const { merged } = targets.state.indexes.get(index)!;
          indexes.set(index, of = { sources: new Map(), ...(merged.type === 'some' && { merged: merged.value }) });
        }
        if (source === null) of.merged = manifest;
        else of.sources.set(source, manifest);
      }
      return { kind: 'composite', result: { sources, indexes } };
    }
  }
}

/**
 * What applying a stored delta to the collections of a record must come to.
 *
 * @param storage - Storage backend, which the values after the write are stored
 *   in
 * @param repo - Repository identifier
 * @param targets - What the delta is applied to, as a launch is given it
 * @param delta - The delta's hash
 * @returns The manifests of what it changed, or the refusal
 * @throws {Error} When no launch applies it: it changes a collection or a source
 *   there is none of, or a summary by an operation that adds nothing.
 *
 * @example
 * ```ts
 * const { apply } = await runner.executeMutation(storage, { taskHash, inputHashes: [delta], targets });
 * assert.deepEqual(apply, await modelApplied(storage, repo, targets, delta));
 * ```
 */
export async function modelApplied(storage: StorageBackend, repo: string, targets: MutationTargets, delta: string): Promise<MutationApply> {
  const parts = partsOf(targets);
  const refusals = new Map<string, string>();
  for await (const { target, key, op } of deltaEntries(storage, repo, delta)) {
    if (target.startsWith('$')) {
      if (!refusals.has(target)) refusals.set(target, key as string);
      continue;
    }
    const change = op as variant;
    const source = targets.kind === 'composite' ? sourceOf(target, key) : null;
    const of = parts.find((part) => (part.index ?? 'primary') === target && part.source === source);
    if (of === undefined) throw new Error(`the write may change no '${target}'${source === null ? '' : ` of source '${source}'`}, and the delta does`);
    const summed = source !== null && change.type === 'add';
    const at = summed ? { ...(key as object), k: null } : key;
    of.changes.push([at, change]);
    if (summed) parts.find((part) => part.index === target && part.source === null)?.changes.push([at, change]);
  }
  for (const [name, refusal] of [[DELTA_EXTERNAL, 'external'], [DELTA_CONFLICT, 'conflict']] as const) {
    const message = refusals.get(name);
    if (message !== undefined) return { kind: 'refused', refusal, message };
  }

  const manifests = new Map<Part, string>();
  for (const part of parts) {
    const made = await changed(storage, repo, part.base, part.changes);
    if ('manifest' in made) {
      if (made.manifest !== part.base) manifests.set(part, made.manifest);
      continue;
    }
    const message = `${part.target}: ${made.refused}`;
    if (made.fold) return { kind: 'refused', refusal: 'integrity', message };
    return part.index === null ? { kind: 'refused', refusal: 'conflict', message } : { kind: 'refused', refusal: 'integrity', message: `${message}: ${INDEX_DISAGREES}` };
  }
  return { kind: 'applied', written: writtenOf(targets, manifests) };
}

/**
 * What a task whose output is its first input changed must leave, for the
 * operations its program emits.
 *
 * @param storage - Storage backend, which the collection after them is stored in
 * @param repo - Repository identifier
 * @param base - The collection's manifest
 * @param operations - What the program emits, stored: each key's operation, or,
 *   of a summary, what to add to its total
 * @param summary - Whether it is a summary's totals
 * @returns The manifest the task's output must be, or why the collection refuses
 *   the operations
 *
 * @example
 * ```ts
 * const { execution } = await executePatch(storage, runner, repo, program, [base, operations]);
 * assert.deepEqual({ manifest: execution.outputHash }, await modelPatched(storage, repo, base, operations, false));
 * ```
 */
export async function modelPatched(
  storage: StorageBackend, repo: string, base: string, operations: string, summary: boolean,
): Promise<{ readonly manifest: string } | { readonly refused: string }> {
  const { value } = await whole(storage, repo, operations);
  const made = await changed(storage, repo, base, [...value as SortedMap<unknown, unknown>].map(([key, op]) => [key, summary ? variant('add', op) : op as variant]));
  return 'manifest' in made ? made : { refused: made.refused };
}

/**
 * Applies a stored delta as a launch does, by a program that relays it, with
 * the launch's units run in this process.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param targets - What the delta is applied to
 * @param delta - The delta's hash
 * @returns What the launch answers
 * @throws {Error} When the launch fails, in its execution's words.
 *
 * @example
 * ```ts
 * const { targets: written } = appliedDelta(targets, await launchedDelta(storage, repo, targets, delta));
 * ```
 */
export async function launchedDelta(storage: StorageBackend, repo: string, targets: MutationTargets, delta: string): Promise<MutationApply> {
  const { execution, apply } = await relayDelta(storage, new InProcessUnitRunner({ repo }), repo, delta, targets);
  if (execution.state !== 'success') throw new Error(execution.error);
  return apply;
}
