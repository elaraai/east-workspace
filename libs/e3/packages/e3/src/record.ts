/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Record dataset definitions for e3 packages.
 *
 * `e3.record` declares a root dataset written only through the typed, pure
 * East mutations its declaration names, never by blind replace: durable,
 * audited, compare-and-swap state that participates in reactive dataflow as a
 * root input. The current state reads exactly like a value dataset; only the
 * write protocol differs.
 */

import type { EastType, ValueTypeOf } from '@elaraai/east';
import { isValueOf, variant } from '@elaraai/east';
import type { DataTreeDef, RecordDef } from './types.js';
import type {
  IndexBuilder, IndexDraft, IndexesOf, MigrationBuilder, MigrationDraft, MutationBuilder, MutationDraft, MutationsOf,
} from './record-builders.js';
import { buildParts, checkDeclaration, type RecordBeingBuilt } from './record-parts.js';

/**
 * What `e3.record` takes beside its name and type: its initial state, and its
 * parts through the builders it hands each.
 *
 * @typeParam T - The record's state type
 * @typeParam I - Its indexes, as `indexes` returns them
 * @typeParam M - Its mutations, as `mutations` returns them
 */
export interface RecordConfig<T extends EastType, I extends object, M extends object> {
  /**
   * The initial state, the genesis commit, or a function that makes it — once,
   * when it is first read, as its package is exported: a large one is never
   * made where the declaration is only read, as a page binding the record
   * reads it. Omitted for a record whose first state is committed from outside.
   */
  readonly initial?: NoInfer<ValueTypeOf<T>> | (() => NoInfer<ValueTypeOf<T>>);
  /** Its indexes by name, from the `index` builder. */
  readonly indexes?: (index: IndexBuilder<T>) => I;
  /** Its mutations by name, from the `mutation` builder. */
  readonly mutations?: (mutation: MutationBuilder<T>) => M;
  /** Its migrations in order, each named, from the `migration` builder. */
  readonly migrations?: (migration: MigrationBuilder) => readonly MigrationDraft[];
}

/**
 * Singleton datatree definition for `.records`.
 *
 * All record datasets are children of this datatree.
 */
export const recordsTree: DataTreeDef = {
  kind: 'datatree',
  name: 'records',
  path: [variant('field', 'records')],
  deps: new Set(),
};

/**
 * Tells a record from any other dataset: one `e3.record` declared, written
 * only through its mutations.
 *
 * @param value - A package's item, or whatever a declaration was given
 * @returns Whether it is a record
 * @internal
 */
export function isRecord(value: unknown): value is RecordDef {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as { readonly kind?: unknown; readonly recordKind?: unknown };
  return item.kind === 'dataset' && item.recordKind === 'record';
}

/**
 * Defines a record — a root dataset written only through mutations — declared
 * whole: its type, its initial value, its indexes, its mutations and its
 * migrations, in one call, never changed after.
 *
 * Creates a dataset at `.records.${name}` with `writable: false` (so raw
 * `e3 set` / `Data.write` is rejected). With an initial value, deploy writes
 * it as the genesis commit (`$init`). Without one the record is **unassigned**
 * until its first state is committed from outside — a host's file intake, or
 * `e3 seed` — which is then its `$init`: the deploy writes no commit for it,
 * its dependents wait as they wait on an unset input — a run leaves them
 * waiting, and goes on without them — and a mutation on it is refused until
 * it holds a state. So a record whose first state is data that arrives after
 * the deploy never runs its dependents on an empty value first.
 *
 * Its parts are declared through the builders it hands each: `indexes` gets
 * `index` and returns them by name, `mutations` gets `mutation` and returns
 * them by name, and `migrations` gets `migration` and returns its steps in
 * order, each named. Each is built and checked here, every refusal naming the
 * record and the part, and the record's type carries each by its name — so a
 * binding names them, and TypeScript holds each name to the record. The parts
 * are frozen: nothing adds to a record once declared.
 *
 * @typeParam Name - Record name (literal type)
 * @typeParam T - The East type of the record state
 * @typeParam I - Its indexes, as `indexes` returns them
 * @typeParam M - Its mutations, as `mutations` returns them
 * @param name - Record name (used as path segment in the tree)
 * @param type - East type of the record state
 * @param config - `initial`, the genesis state, omitted for a record whose first
 *   state is committed from outside; `indexes`, `mutations` and `migrations`
 * @returns A RecordDef, usable anywhere a dataset is, its parts by name
 * @throws {Error} For a declaration that is not an object of `initial`,
 *   `indexes`, `mutations` and `migrations` — an initial value passed in its
 *   place is refused, naming `{ initial: value }` — and naming the record and
 *   the part: a part's name that is not an identifier, or `primary` for an
 *   index; a second nested series index; an entries index beside a nested
 *   series index, or two over one field; an index named as the span or the
 *   lean rows another keeps beside it; a part not made by its builder; two
 *   migrations of one name, or a migration that does not take the record as the
 *   step before it leaves it, or a last step that leaves it as other than its
 *   type; or anything a part's builder refuses
 *
 * @example
 * ```ts
 * import { DictType, StringType } from '@elaraai/east';
 *
 * const orders = e3.record('orders', DictType(StringType, OrderType), {
 *   initial: new Map(),
 *   indexes: (index) => ({
 *     orders_by_status: index.on(['status']),
 *   }),
 *   mutations: (mutation) => ({
 *     place_order: mutation.reduce(placeOrder),
 *     patch: mutation.patch(),
 *   }),
 * });
 * // Unassigned until its first state is committed: `e3 seed` from a beast2
 * // file, or a host's file intake
 * const customers = e3.record('customers', DictType(StringType, CustomerType));
 * ```
 */
export function record<
  Name extends string,
  T extends EastType,
  I extends Readonly<Record<string, IndexDraft>> = Record<never, never>,
  M extends Readonly<Record<string, MutationDraft>> = Record<never, never>,
>(
  name: Name,
  type: T,
  config?: RecordConfig<T, I, M>,
): RecordDef<T, [variant<'field', 'records'>, variant<'field', Name>], IndexesOf<I, T>, MutationsOf<M, T>>;
export function record(name: string, type: EastType, declared?: unknown): RecordDef {
  const where = `e3.record '${name}'`;
  const config = declared === undefined ? {} : declarationOf(where, type, declared);
  const { initial } = config;
  // A function makes the state; a record whose state is a function holds it as given.
  const made = typeof initial === 'function' && type.type !== 'Function' && type.type !== 'AsyncFunction';
  const rec: RecordBeingBuilt = {
    kind: 'dataset',
    recordKind: 'record',
    name,
    path: [variant('field', 'records'), variant('field', name)],
    type,
    ...(initial !== undefined && !made && { default: initial }),
    writable: false,
    mutations: {},
    indexes: {},
    migrations: [],
    deps: new Set([...recordsTree.deps, recordsTree]),
  };
  if (made) {
    let state: { readonly value: unknown } | undefined;
    Object.defineProperty(rec, 'default', { enumerable: true, get: () => (state ??= { value: (initial as () => unknown)() }).value });
  }
  buildParts(where, rec, config);
  return rec;
}

/** What `e3.record` takes beside its name and type: its initial value, and its parts through its builders. */
const CONFIG_KEYS: readonly string[] = ['initial', 'indexes', 'mutations', 'migrations'];

/**
 * `e3.record`'s declaration, checked: a plain object of its initial value and
 * its parts' builders' functions, and nothing else.
 *
 * @param where - The record, as a refusal names it
 * @param type - Its state type
 * @param declared - What was given
 * @returns The declaration
 * @throws {Error} For anything else, naming `{ initial: value }` where it is a value of the record's type
 */
function declarationOf(where: string, type: EastType, declared: unknown): RecordConfig<EastType, object, object> {
  checkDeclaration(where, declared, CONFIG_KEYS, [], isValueOf(declared, type) ? ' — its initial value is declared as { initial: value }' : '');
  return declared as RecordConfig<EastType, object, object>;
}
