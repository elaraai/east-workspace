/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's delta: what it holds, how it is read, and how applying it is
 * refused.
 *
 * A delta is one sorted collection of every target's changes addressed by key:
 * the record's own collection under `primary`, and one arm per secondary index.
 * A runner applies it, in the launch that made it or in one of its own
 * (`record-launch.ts`): only the segments its changes land in are read and
 * written, and those that come out are the ones a rebuild would write, byte for
 * byte, since segmentation is a function of the value. This process applies
 * none. It reads a delta where a person asks what a commit changed
 * ({@link summarizeDelta}), and a load's first entries, where its program says
 * why it refused ({@link checkLeadingRefusals}).
 *
 * A summary index's arm (#1039) carries what to add to each of its totals,
 * not a patch of them: a write's program reads the record, never the summary.
 *
 * @packageDocumentation
 */

import { decodeBeast2For, isVariant, type SortedMap } from '@elaraai/east';
import { DELTA_CONFLICT, DELTA_EXTERNAL, type CompositeRecordIndexState } from '@elaraai/e3-types';
import { readInOrder } from './concurrency.js';
import { DatasetSegments } from './dataset-open.js';
import type { StorageBackend } from './storage/interfaces.js';

/** How many of a delta's own segments are read ahead of the one its entries
 *  are taken from. */
const DELTA_SEGMENTS_AHEAD = 4;

/** One entry of a delta: the target it changes, the key, and the op. */
export interface DeltaEntry {
  /** `primary`, an index name, or {@link DELTA_CONFLICT}. */
  target: string;
  /** The key in the target's own key type. */
  key: unknown;
  /** The op, in the target's patch op type. */
  op: unknown;
}

/** A delta could not be applied to the state it was handed: the message says
 *  which key, and why. */
export class DeltaConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeltaConflictError';
  }
}

/**
 * An index cannot take what a write changes of it, though the record's rows
 * take theirs. Never a stale write, so never retried.
 *
 * An index's entries disagree with their record: a change of one finds it gone,
 * or there already, or another. A summary's total would be one it cannot hold
 * (#1039): one no rebuild could sum — a count below zero, milliseconds below
 * zero or left without a row, or a key the summary does not hold taken from.
 * A rebuild (`e3 reindex`) answers each. A total past the largest Integer it
 * does not, since it sums the same, and a finer tile answers that.
 */
export class IndexIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndexIntegrityError';
  }
}

/** A mutation delta attempted to write to an external (load-only) source of a
 *  composite record: refused immediately as `invalid` (never retried as a conflict). */
export class ExternalSourceWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExternalSourceWriteError';
  }
}

/** The collections of a composite record a delta may change. */
export interface CompositeDeltaState {
  /** Source name -> per-source primary manifest hash. */
  readonly sources: ReadonlyMap<string, string>;
  /** Index name -> composite index state (`sources` + optional `merged`). */
  readonly indexes: ReadonlyMap<string, CompositeRecordIndexState>;
}

/** The manifests a delta left of a composite record. */
export interface CompositeDeltaResult {
  /** Source name -> updated per-source primary manifest hash (touched sources only). */
  readonly sources: Map<string, string>;
  /** Index name -> updated per-source manifests and (for summaries) updated `merged`. */
  readonly indexes: Map<string, { readonly sources: Map<string, string>; readonly merged?: string }>;
}

/**
 * A composite delta's result, from the manifests its launches wrote: a summary
 * whose net change was nothing keeps the `merged` it holds.
 *
 * @param state - The state the delta was applied to
 * @param written - The manifests
 * @returns The result
 * @internal
 */
export function compositeWritten(state: CompositeDeltaState, written: CompositeDeltaResult): CompositeDeltaResult {
  const indexes: CompositeDeltaResult['indexes'] = new Map([...written.indexes].map(([name, { sources, merged }]) => {
    const held = state.indexes.get(name)?.merged;
    const now = merged ?? (held?.type === 'some' ? held.value : undefined);
    return [name, { sources, ...(now !== undefined && { merged: now }) }];
  }));
  return { sources: written.sources, indexes };
}

/**
 * Refuses a delta that opens with a refusal: the `$`-prefixed entries its
 * program writes in place of changes it refuses to make, which sort before
 * every change.
 *
 * @remarks
 * `$conflict` sorts before `$external`, so every refusal is read before one is
 * thrown: an {@link ExternalSourceWriteError} takes precedence over a
 * {@link DeltaConflictError}, and the first of each is the one said. No change
 * is read.
 *
 * @param entries - The delta's entries, in its canonical order
 * @throws {ExternalSourceWriteError} When the delta writes an external source.
 * @throws {DeltaConflictError} When its program found the write stale.
 * @throws {Error} When it names a control entry there is none of.
 * @internal
 */
export async function checkLeadingRefusals(entries: AsyncIterable<DeltaEntry>): Promise<void> {
  let external: string | undefined;
  let conflict: string | undefined;
  for await (const { target, key } of entries) {
    if (!target.startsWith('$')) break;
    if (target === DELTA_EXTERNAL) external ??= key as string;
    else if (target === DELTA_CONFLICT) conflict ??= key as string;
    else throw new Error(`the mutation delta names unknown control target '${target}'`);
  }
  if (external !== undefined) throw new ExternalSourceWriteError(external);
  if (conflict !== undefined) throw new DeltaConflictError(conflict);
}

/**
 * Reads a delta's entries in order, a segment at a time.
 *
 * @remarks
 * A delta's key is `variant(target, key)` and variant values order by case
 * NAME, so every target's ops are one contiguous ascending run, in the order
 * the target's own segments are laid out.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param deltaHash - The delta object's content hash
 * @returns The entries
 * @throws {Error} When an entry is no target's.
 * @internal
 */
export async function* deltaEntries(
  storage: StorageBackend,
  repo: string,
  deltaHash: string,
): AsyncGenerator<DeltaEntry> {
  const delta = await DatasetSegments.open(storage, repo, deltaHash);
  const decode = decodeBeast2For(delta.typeValue);
  // Its segments are read a few ahead of the one taken from (#1573)
  for await (const bytes of readInOrder(delta.segmentCount, DELTA_SEGMENTS_AHEAD, (i) => delta.segment(i))) {
    const entries: SortedMap<unknown, unknown> = decode(bytes);
    for (const [key, op] of entries) {
      // Each entry is a target's: its key and its op are variants of the target's name.
      if (!isVariant(key) || !isVariant(op)) throw new Error(`delta ${deltaHash} holds an entry that is no target's`);
      yield { target: key.type, key: key.value, op: op.value };
    }
  }
}

/** What one target's arm of a delta did, by op. */
export interface DeltaArmSummary {
  /** `primary`, or an index name. */
  target: string;
  insert: number;
  update: number;
  delete: number;
  /** Changes added to a summary's totals (#1039). */
  add: number;
}

/**
 * What a delta changed, per target — what `e3 history --delta` prints.
 *
 * @remarks
 * Reads the delta a segment at a time, so it costs one pass over an object
 * that is O(what the mutation touched) rather than a diff of two states.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param deltaHash - the delta object's content hash
 * @returns one summary per target the delta names, in canonical order
 */
export async function summarizeDelta(
  storage: StorageBackend,
  repo: string,
  deltaHash: string,
): Promise<DeltaArmSummary[]> {
  const summaries: DeltaArmSummary[] = [];
  for await (const entry of deltaEntries(storage, repo, deltaHash)) {
    let summary = summaries.at(-1);
    if (summary === undefined || summary.target !== entry.target) {
      summary = { target: entry.target, insert: 0, update: 0, delete: 0, add: 0 };
      summaries.push(summary);
    }
    const tag = (entry.op as { type: string }).type;
    if (tag === 'insert' || tag === 'update' || tag === 'delete' || tag === 'add') summary[tag]++;
  }
  return summaries;
}
