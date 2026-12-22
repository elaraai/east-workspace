/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a composite record's ref says each of its load sources was last given,
 * and the one rule that reads it: whether a run gives a source a delivery.
 *
 * A `source.load` may add a delivery to what its source holds, so one given
 * twice is counted twice. The ref names the delivery each source was last
 * given, in slots reserved beside its head commit, and a source is given a
 * delivery its ref does not name ({@link deliveryDue}). So whatever moves the
 * record without a delivery — a deploy, a rollback, a restore, a reindex, an
 * import — carries the slots, and a rolled-back delivery stays back until the
 * next.
 *
 * The slots of a source named `erp`:
 *
 * - `$load.erp` — the delivery's object: a dataset's value, or a record's rows
 *   ({@link feedDelivery});
 * - `$load.erp.commit` — the commit that gave it;
 * - `$load.erp.execution` — the execution that computed it;
 * - `$load.erp.asOf` — when;
 * - `$load.erp.feed` — the versions of the feed it came from;
 * - `$load.erp.loadId` — the manual load that gave it.
 *
 * And `$pending`, the sources to give their last delivery again: each
 * `source.loadDiff` whose code a deploy changed, since its rows are what its
 * code makes of its last delivery. Never a `source.load`.
 *
 * Strictly portable (zero Node built-ins).
 *
 * @packageDocumentation
 */

import { StringType, compareFor, equalFor } from '@elaraai/east';
import { readRecordStateObject } from './dataset-open.js';
import type { StorageBackend } from './storage/interfaces.js';

const compareString = compareFor(StringType);
const sameHash = equalFor(StringType);

// =============================================================================
// The slots
// =============================================================================

/** Reserved ref slot naming the sources to give their last delivery again,
 *  comma-separated. */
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

/** Reserved ref slot holding the id of the last manual load of `source` that landed, written in the write that landed it: how
 *  anyone tells a load that landed from one that did not. */
export function loadIdSlot(source: string): string {
  return `$load.${source}.loadId`;
}

/** What a slot of a load source says of it: the `delivery` it was last given,
 *  or one of the facts kept beside it. */
export type LoadSlotField = 'delivery' | 'commit' | 'feed' | 'asOf' | 'execution' | 'loadId';

const LOAD_SLOT = /^\$load\.([A-Za-z_][A-Za-z0-9_]*)(?:\.(commit|feed|asOf|execution|loadId))?$/;

/**
 * The source a ref slot is about, and what it says of it.
 *
 * @param slot - A ref slot's name
 * @returns The source and the field, or `null` for a slot of no load source
 *
 * @example
 * ```ts
 * loadSlotOf('$load.erp'); // { source: 'erp', field: 'delivery' }
 * loadSlotOf('$load.erp.feed'); // { source: 'erp', field: 'feed' }
 * loadSlotOf('$pending'); // null
 * ```
 */
export function loadSlotOf(slot: string): { readonly source: string; readonly field: LoadSlotField } | null {
  const match = LOAD_SLOT.exec(slot);
  return match === null ? null : { source: match[1]!, field: (match[2] as LoadSlotField | undefined) ?? 'delivery' };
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

/** The `$pending` slot naming these sources, or `undefined` for none, which
 *  drops the slot. */
function pendingSlot(sources: ReadonlySet<string>): string | undefined {
  return sources.size === 0 ? undefined : [...sources].sort(compareString).join(',');
}

/** Returns the updated `$pending` slot value after removing `source`, or
 *  `undefined` when no pending sources remain (dropping the slot). */
export function pendingWithout(versions: ReadonlyMap<string, string> | undefined, source: string): string | undefined {
  const remaining = pendingSourcesOf(versions);
  remaining.delete(source);
  return pendingSlot(remaining);
}

// =============================================================================
// Whether a source is given a delivery
// =============================================================================

/** How a load writes its source: `replace` for a `source.loadDiff`, whose rows
 *  are its last delivery's, and `patch` for a `source.load`, which changes the
 *  rows it holds. */
export type LoadMode = 'replace' | 'patch';

/**
 * What a feed delivers, given the object its dataset holds: that object, or,
 * for a record, its rows.
 *
 * @remarks
 * A record's ref holds its state, which names its rows and each of its
 * indexes, so a state is another object once the record gains an index though
 * no row changed. What a load is given is the rows, so they name the
 * delivery.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param feed - The feed's keypath, such as `.inputs.orders` or `.records.book`
 * @param held - The object the feed's ref holds
 * @returns The delivery's object
 *
 * @example
 * ```ts
 * const delivery = await feedDelivery(storage, repo, '.records.book', bookRef.value.hash);
 * if (!deliveryLoaded(ordersRef.value.versions, 'erp', delivery)) console.log('a run gives erp the book');
 * ```
 */
export async function feedDelivery(storage: StorageBackend, repo: string, feed: string, held: string): Promise<string> {
  // Only a record's ref holds a state: no other feed is read to find out
  if (!feed.startsWith('.records.')) return held;
  return (await readRecordStateObject(storage, repo, held))?.primary ?? held;
}

/**
 * Whether a source holds a delivery: it is the last its ref says it was given,
 * and no deploy has marked it to be given again.
 *
 * @param versions - The record ref's version vector
 * @param source - The source's name
 * @param delivery - The delivery's object ({@link feedDelivery})
 * @returns Whether the source needs nothing for that delivery
 */
export function deliveryLoaded(versions: ReadonlyMap<string, string>, source: string, delivery: string): boolean {
  const last = versions.get(loadSourceSlot(source));
  return last !== undefined && sameHash(last, delivery) && !pendingSourcesOf(versions).has(source);
}

/**
 * Whether a run gives a fed source a delivery: when the source does not hold
 * it, or when the run forces a `source.loadDiff`, whose rows come out the
 * same however often it is given one.
 *
 * @remarks
 * The one rule a run, its prediction and the load itself decide by. A forced
 * `source.load` is given a delivery it does not hold, computed afresh, and
 * never one it holds, which it may add to its rows again.
 *
 * @param versions - The record ref's version vector
 * @param source - The source's name
 * @param delivery - The delivery's object ({@link feedDelivery})
 * @param forced - Whether the run forces the load
 * @param mode - How the load writes its source, asked only when that decides
 * @returns Whether the source is given the delivery
 */
export async function deliveryDue(
  versions: ReadonlyMap<string, string>,
  source: string,
  delivery: string,
  forced: boolean,
  mode: () => Promise<LoadMode>,
): Promise<boolean> {
  if (!deliveryLoaded(versions, source, delivery)) return true;
  return forced && await mode() === 'replace';
}

// =============================================================================
// What moves a record without a delivery
// =============================================================================

/** What a deploy does to the load slots of a record it keeps or migrates. */
export interface DeployedLoads {
  /** Each `source.loadDiff` whose code the deploy changed: given its last
   *  delivery again. */
  readonly again: readonly string[];
  /** Each `source.load` the package declares: given no delivery again, though
   *  an earlier package had one pending as a `source.loadDiff`. */
  readonly once: readonly string[];
  /** Each source the package declares no load for any more: its slots go. */
  readonly gone: readonly string[];
}

/**
 * Applies what a deploy does to a record's load slots, in place.
 *
 * @param versions - The version vector the deploy writes; changed
 * @param loads - What the deploy does to each source
 */
export function applyDeployedLoads(versions: Map<string, string>, loads: DeployedLoads): void {
  const gone = new Set(loads.gone);
  for (const slot of [...versions.keys()]) {
    const of = loadSlotOf(slot);
    if (of !== null && gone.has(of.source)) versions.delete(slot);
  }
  const pending = pendingSourcesOf(versions);
  for (const source of [...loads.gone, ...loads.once]) pending.delete(source);
  for (const source of loads.again) pending.add(source);
  const slot = pendingSlot(pending);
  if (slot === undefined) versions.delete(LOAD_PENDING_SLOT);
  else versions.set(LOAD_PENDING_SLOT, slot);
}

/** The facts of a load that name what its own workspace's history and queue
 *  hold, which an export leaves behind. */
const LOCAL_FIELDS: ReadonlySet<LoadSlotField> = new Set(['commit', 'loadId']);

/**
 * The load slots a record's first state brings with it: what its sources had
 * been given when a workspace's export took it.
 *
 * @remarks
 * A package a workspace's export made carries each record at the state the
 * workspace held, its loaded rows with it, so what they were loaded from comes
 * too. The commit and the manual load that gave them stay behind, with the
 * history and the queue they are of. A package built from code carries none.
 *
 * @param versions - The version vector the package holds for the record
 * @returns The slots, by name
 */
export function importedLoadSlots(versions: ReadonlyMap<string, string>): Record<string, string> {
  const slots: Record<string, string> = {};
  for (const [slot, value] of versions) {
    const of = loadSlotOf(slot);
    if (slot === LOAD_PENDING_SLOT || (of !== null && !LOCAL_FIELDS.has(of.field))) slots[slot] = value;
  }
  return slots;
}
