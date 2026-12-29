/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A record's state, in the one shape every reader and writer of it holds: its
 * rows a source at a time, and each of its indexes a source at a time.
 *
 * A composite record's rows come from the sources it declares. A plain record
 * declares none, and is held as a record of one, {@link PLAIN_SOURCE}, whose
 * rows are all of its rows: so a build, a deploy, a restore and a commit are
 * written once, over the sources a state holds, however many those are.
 *
 * The two are stored apart, and only {@link readRecordState} and
 * {@link recordStateObject} know how. What else tells them apart is what is
 * stored of them: a composite's primary is its sources' manifests spliced
 * ({@link stateWith}, {@link rowsUnder}), it keeps its summaries' sources
 * merged beside them (`record-indexes.ts`), and a mutation's delta names a row
 * of it under its source (`execution/interfaces.ts`, `MutationTargets`).
 *
 * Strictly portable (zero Node built-ins).
 *
 * @packageDocumentation
 */

import { encodeBeast2For, none, some, type EastTypeValue } from '@elaraai/east';
import {
  COMPOSITE_RECORD_STATE_KIND, CompositeRecordStateType, RECORD_STATE_KIND, RecordStateType, type CompositeRecordIndexState,
} from '@elaraai/e3-types';
import { readRecordStateObject } from './dataset-open.js';
import type { CompositeDeltaResult } from './record-apply.js';
import { primarySplice, splicePrimaryManifest, splitFlatManifestBySource, type PrimarySplice } from './record-composite.js';
import type { StorageBackend } from './storage/interfaces.js';

const encodeRecordState = encodeBeast2For(RecordStateType);
const encodeCompositeRecordState = encodeBeast2For(CompositeRecordStateType);

/** The one source of a plain record, which declares none. No declared source
 *  has the name: a source's is an identifier. */
export const PLAIN_SOURCE = '';

/** What a record's state holds of one index: the index object it was built
 *  under, a manifest a source, and, for a composite record's summary, the
 *  manifest of its sources' totals `merged`. */
export type RecordIndexRefs = CompositeRecordIndexState;

/** What a record's state names. */
export interface RecordStateRefs {
  /** How the state is stored: `composite` for a record that declares sources. */
  readonly kind: 'plain' | 'composite';
  /** CollectionManifest hash of all the record's rows: the sources' own,
   *  spliced, or {@link PLAIN_SOURCE}'s. An unkeyed record's is its value's. */
  readonly primary: string;
  /** Source name -> CollectionManifest hash of its rows. */
  readonly sources: Map<string, string>;
  /** Index name -> what the state holds of it. */
  readonly indexes: Map<string, RecordIndexRefs>;
}

/**
 * A plain record's state.
 *
 * @param primary - CollectionManifest hash of its rows, or its value's hash
 * @param indexes - Index name -> the manifest it is held in, and the index
 *   object it was built under
 * @returns The state
 *
 * @example
 * ```ts
 * const bare = plainState(primary);
 * const hash = await writeRecordState(storage, repo, plainState(primary, [['by_owner', { manifest, index }]]));
 * ```
 */
export function plainState(primary: string, indexes: Iterable<readonly [string, { readonly manifest: string; readonly index: string }]> = []): RecordStateRefs {
  return {
    kind: 'plain',
    primary,
    sources: new Map([[PLAIN_SOURCE, primary]]),
    indexes: new Map([...indexes].map(([name, { manifest, index }]) => [name, { index, sources: new Map([[PLAIN_SOURCE, manifest]]), merged: none }])),
  };
}

/**
 * The names a record's state holds its rows under: the sources it declares, or
 * {@link PLAIN_SOURCE} for one that declares none.
 *
 * @param record - The record's declarations, or a deploy's of it
 * @returns The names
 */
export function sourceNames({ sources }: { readonly sources?: ReadonlyMap<string, unknown> }): string[] {
  return sources === undefined || sources.size === 0 ? [PLAIN_SOURCE] : [...sources.keys()];
}

/** Whether what is held a source at a time is held under just the names. */
export function heldUnder(held: ReadonlyMap<string, unknown> | ReadonlySet<string>, names: readonly string[]): boolean {
  return held.size === names.length && names.every((name) => held.has(name));
}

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
 * @returns the state, its maps the caller's own to change
 */
export async function readRecordState(storage: StorageBackend, repo: string, hash: string): Promise<RecordStateRefs> {
  const state = await readRecordStateObject(storage, repo, hash);
  if (state === null) return plainState(hash);
  if (state.kind === RECORD_STATE_KIND) return plainState(state.primary, state.indexes);
  return {
    kind: 'composite',
    primary: state.primary,
    sources: new Map(state.sources),
    indexes: new Map([...state.indexes].map(([name, entry]) => [name, { ...entry, sources: new Map(entry.sources) }])),
  };
}

/**
 * Write a record's state object and return what the ref should name.
 *
 * @remarks
 * A plain record with no index names its primary manifest directly — one object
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
 *  for a plain record with zero indexes (which names its primary manifest directly).
 *  @internal */
export function recordStateObject({ kind, primary, sources, indexes }: RecordStateRefs): Uint8Array | null {
  if (kind === 'composite') return encodeCompositeRecordState({ kind: COMPOSITE_RECORD_STATE_KIND, primary, sources, indexes });
  if (indexes.size === 0) return null;
  return encodeRecordState({
    kind: RECORD_STATE_KIND,
    primary,
    indexes: new Map([...indexes].map(([name, held]) => [name, { manifest: held.sources.get(PLAIN_SOURCE)!, index: held.index }])),
  });
}

/**
 * A state with the manifests a write left laid over it.
 *
 * @param storage - Storage backend, which each source's manifest is read from
 * @param repo - Repository identifier
 * @param state - The state the write was made over
 * @param changes - The manifests of what it changed, a source at a time
 * @param type - The record's declared type, which a splice is checked by
 * @returns The state, and the objects it names that are not stored yet, each
 *   named by its content's hash: a composite record's spliced primary
 * @internal
 */
export async function stateWith(
  storage: StorageBackend, repo: string, state: RecordStateRefs, changes: CompositeDeltaResult, type?: EastTypeValue,
): Promise<{ readonly state: RecordStateRefs; readonly unstored?: PrimarySplice['objects'] }> {
  const { kind } = state;
  const sources = new Map([...state.sources, ...changes.sources]);
  const indexes = new Map([...state.indexes].map(([name, held]): [string, RecordIndexRefs] => {
    const change = changes.indexes.get(name);
    return [name, {
      index: held.index,
      sources: new Map([...held.sources, ...change?.sources ?? []]),
      merged: change?.merged === undefined ? held.merged : some(change.merged),
    }];
  }));
  if (changes.sources.size === 0) return { state: { kind, primary: state.primary, sources, indexes } };
  if (kind === 'plain') return { state: { kind, primary: sources.get(PLAIN_SOURCE)!, sources, indexes } };
  const { hash, objects } = await primarySplice(storage, repo, sources, type);
  return { state: { kind, primary: hash, sources, indexes }, unstored: objects };
}

/** A state's rows, without its indexes. */
export type RecordRows = Pick<RecordStateRefs, 'kind' | 'primary' | 'sources'>;

/**
 * A state's rows under the sources a record declares: as the state holds them
 * where it holds them so, and split by the source each row's key names, or
 * taken whole for a plain record, where it does not.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param rows - The state's rows
 * @param names - The record's {@link sourceNames}
 * @param type - The record's declared type
 * @returns The rows, whose manifests are stored
 * @throws {Error} When the rows' type is not the declared one, or a row is of
 *   no declared source
 */
export async function rowsUnder(
  storage: StorageBackend, repo: string, rows: RecordRows, names: readonly string[], type: EastTypeValue,
): Promise<RecordRows> {
  if (heldUnder(rows.sources, names)) return rows;
  if (names.includes(PLAIN_SOURCE)) return plainState(rows.primary);
  const sources = await splitFlatManifestBySource(storage, repo, type, rows.primary, names);
  return { kind: 'composite', primary: await splicePrimaryManifest(storage, repo, sources, type), sources };
}

/**
 * Verifies that a record's stored state holds the exact index set declared by
 * the deployed package (no missing indexes, no stale index definitions, and no
 * leftover dropped indexes), closing the window where a crashed deploy between
 * `commitDeployRecords` and `commitDeployIndexes` could otherwise commit
 * unindexed or drifted writes.
 *
 * @throws {Error} When it does not, naming the index
 * @internal
 */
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

/** A list of migration steps' names as a refusal says it. */
export function namedSteps(names: readonly string[]): string {
  return names.length === 0 ? 'none' : names.map((name) => `'${name}'`).join(', ');
}

/** What a write of a record is made for: the record as the package it was
 *  resolved in declares it. */
interface DeclaredRecord {
  readonly sources: ReadonlyMap<string, unknown>;
  readonly indexes: ReadonlyMap<string, string>;
  readonly migrations: readonly { readonly name: string }[];
}

/**
 * Verifies that the migrations a record's state has had applied are the ones
 * the package a write was made for declares, so that no program meets rows of
 * another package's making: a deploy that stops between two records leaves one
 * of them migrated in a workspace that names the package before, and one that
 * finishes while a write is under way leaves it written for a package the
 * workspace no longer has.
 *
 * @remarks
 * Their types may be the same, 8 hours a row of one and 8 minutes of the
 * other, so nothing else says so. Every first state, migration and reset
 * writes the whole chain, so a record at rest always matches.
 *
 * @param recordName - The record, as a refusal names it
 * @param record - Its declarations
 * @param applied - The migrations its ref names as applied, in order
 * @throws {Error} When they are not, naming both
 * @internal
 */
export function assertMigrationsDeclared(recordName: string, record: Pick<DeclaredRecord, 'migrations'>, applied: readonly string[]): void {
  const declared = record.migrations.map(({ name }) => name);
  if (applied.length === declared.length && applied.every((name, i) => declared[i] === name)) return;
  throw new Error(
    `record '${recordName}' has had migrations ${namedSteps(applied)} applied, and the package this write was made for declares ` +
    `${namedSteps(declared)}. The workspace was deployed since: send it again. If it is refused again, a deploy stopped part way: deploy again.`,
  );
}

/**
 * Verifies that a record's stored state is one the deployed package declares,
 * before a write is made over it: by the migrations it has had
 * ({@link assertMigrationsDeclared}), by its sources, and by its indexes
 * ({@link assertRecordIndexesMatch}).
 *
 * @param recordName - The record, as a refusal names it
 * @param record - Its declarations
 * @param state - The state it holds
 * @param applied - The migrations its ref names as applied, in order
 * @throws {Error} When it is not, naming the migrations, the sources or the
 *   index
 * @internal
 */
export function assertStateDeclared(recordName: string, record: DeclaredRecord, state: RecordStateRefs, applied: readonly string[]): void {
  assertMigrationsDeclared(recordName, record, applied);
  const names = sourceNames(record);
  if (!heldUnder(state.sources, names)) {
    const say = (of: Iterable<string>): string => [...of].map((name) => (name === PLAIN_SOURCE ? 'no sources' : `'${name}'`)).join(', ');
    throw new Error(`record '${recordName}' declares ${say(names)}, and its stored state holds ${say(state.sources.keys())} — redeploy`);
  }
  assertRecordIndexesMatch(recordName, record.indexes, state.indexes);
}
