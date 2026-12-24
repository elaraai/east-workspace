/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Record object types for e3.
 *
 * An `e3.record` is a root dataset whose writes go through named, typed, pure
 * East **mutations** rather than blind replace. Each committed mutation appends
 * a content-addressed commit object, so a record's history is a git-style chain
 * — the audit trail of who changed what, when, superseding which state.
 *
 * The record's current state is an ordinary `value` dataset ref. Its `hash`
 * names the state or, once the record declares an index, a `$record` state
 * naming it, and every read path resolves it, so task inputs, `e3 get` and the
 * UI `Data.bind` read work on records unchanged. Only the write protocol
 * differs.
 */

import {
  ArrayType, BooleanType, DateTimeType, DictType, EastTypeType, FloatType, FunctionType, IntegerType, NullType,
  OptionType, PatchType, RecursiveType, SortedMap, StringType, StructType, VariantType,
  compareFor, decodeBeast2For, dictPatchOpsType, isTypeValueStructurallyEqual, setPatchOpsType, toEastTypeValue, variant,
  type EastType, type EastTypeValue, type PatchTypeOf, type ValueTypeOf,
} from '@elaraai/east';
import { RunnerType } from './runner.js';
import { TreePathType } from './structure.js';
import { TaskPartitionType } from './task.js';

/**
 * A single commit in a record's history.
 *
 * Commits are ordinary content-addressed objects; a typical one is a few
 * hundred bytes. The record ref's version-vector self-entry carries the commit
 * hash (not the state hash), so change detection is commit-granular and there
 * is no ABA even when a mutation reproduces an earlier state.
 */
export const RecordCommitType = StructType({
  /** Previous commit hash; none for the genesis commit. */
  parent: OptionType(StringType),
  /** Hash of the state blob this commit produced (== the ref's value.hash). */
  state: StringType,
  /** Mutation name; `$init` for genesis, `$compact` for snapshot rewrites. */
  mutation: StringType,
  /** Hash of the beast2-encoded args tuple; none when the mutation has no args. */
  args: OptionType(StringType),
  /** Caller identity (auth principal / `cli:<user>`); best-effort string. */
  actor: StringType,
  /** Commit wall-clock time. */
  at: DateTimeType,
  /** The mutation delta this commit applied: one sorted collection of the
   *  primary and index changes, addressed by key. History then shows WHAT
   *  changed without diffing two states, and an undo can be synthesised from
   *  it. No state depends on it — every state past and present reads
   *  identically if every delta were deleted — but it is a collection like any
   *  other, a manifest naming segment objects, so a collector walks it as a
   *  value rather than marking it as a leaf the way it marks `args`. */
  delta: OptionType(StringType),
});
export type RecordCommitType = typeof RecordCommitType;
export type RecordCommit = ValueTypeOf<typeof RecordCommitType>;

const decodeCurrentCommit = decodeBeast2For(RecordCommitType);

/**
 * Decode a `RecordCommit`.
 *
 * @remarks
 * Stored state, so it changes by hard cutover: a repository an older e3 wrote
 * is re-created rather than read, and this says so.
 *
 * @param data - the stored bytes
 * @returns the commit
 * @throws {Error} When the bytes are not a current commit — one an older e3
 *   wrote, whose repository is re-created.
 */
export function decodeRecordCommit(data: Uint8Array): RecordCommit {
  try {
    return decodeCurrentCommit(data);
  } catch (err) {
    throw new Error(
      `the record commit does not decode: an older e3 wrote this repository — re-create it: deploy again and import its data again ` +
      `(${err instanceof Error ? err.message : String(err)})`,
    );
  }
}

/**
 * How a mutation says what it changed.
 *
 * - `reduce` — `(State, …Args) => State`, the original surface. Its body and
 *   its diff see the whole state, so its RUNNER cost stays O(state); only its
 *   write, on a Dict or Set record, is O(touched).
 * - `edit` — `(State, …Args, Edit) => Null`, the lazy write: the body reads the
 *   state it is given, lazily, and writes through an `edit` capability, so the
 *   body reads only the entries it touches and the commit rewrites only the
 *   segments they live in. The state reaches the runner as its manifest, the
 *   segments linked, so nothing on the way reads it whole either.
 * - `patch` — no body; the argument is `PatchType(State)`. What an interactive
 *   edit from a view sends. On a record with no index the program a patch of
 *   per-key changes runs reads none of the state: the changes are the delta.
 *
 * @remarks
 * A variant, so a mutation object decodes only with one of these: a form this
 * e3 does not know is refused where the object is read, not run as another.
 */
export const MutationFormType = VariantType({
  edit: NullType,
  patch: NullType,
  reduce: NullType,
});
export type MutationFormType = typeof MutationFormType;

/** A {@link MutationFormType} by its name, as the SDK's definitions carry it. */
export type MutationForm = ValueTypeOf<typeof MutationFormType>['type'];

/**
 * A mutation: the write half of the function machinery (CQRS — `e3.function`
 * is the read/query half). A mutation is a pure East reducer
 * `(State, ...Args) => State` run where the data is, in a compare-and-swap
 * retry loop. Its output type IS the owning record's type, so — unlike a
 * {@link FunctionObjectType} — there is no separate `outputType` field.
 */
export const MutationObjectType = StructType({
  /** Hash of the encoded EastIR bundle (encodeEastIR), like a function's bodyIr. */
  bodyIr: StringType,
  /** The EXTRA positional parameter types after the state parameter. */
  argTypes: ArrayType(EastTypeType),
  /** Author-chosen runtime the mutation's unit runs on. */
  runner: RunnerType,
  /** Which write form this is — see {@link MutationFormType}. */
  form: MutationFormType,
  /** Hash of the generated program: the one thing that actually runs, whatever
   *  the form. An `edit`'s is a two-pass program ({@link TwoPassProgramType}),
   *  whose first function runs the body and whose second works out what its
   *  writes change; any other's, and an `edit`'s as an SDK exported it before
   *  there were two, is one function's IR bundle. For the `patch` form `bodyIr`
   *  names it too, there being no author body. */
  programIr: StringType,
});
export type MutationObjectType = typeof MutationObjectType;
export type MutationObject = ValueTypeOf<typeof MutationObjectType>;

const decodeCurrentMutation = decodeBeast2For(MutationObjectType);

/**
 * Decode a `MutationObject`.
 *
 * @remarks
 * A package-borne wire, so it changes by hard cutover: a package exported by
 * an older SDK is re-exported with the current one, and this says so.
 *
 * @param data - the stored bytes
 * @returns the mutation object
 * @throws {Error} When the bytes are not a current mutation object — a package
 *   exported by an older SDK, which is re-exported with the current one.
 */
export function decodeMutationObject(data: Uint8Array): MutationObject {
  try {
    return decodeCurrentMutation(data);
  } catch (err) {
    throw new Error(
      `the mutation object does not decode: the package was exported by an older e3 SDK — re-export it with the current one ` +
      `(${err instanceof Error ? err.message : String(err)})`,
    );
  }
}

/**
 * What a summary index holds for one of its keys (#1039): how many rows touch
 * the key's period, and the milliseconds of the period they cover between
 * them.
 *
 * @remarks
 * Both are Integers, so a total kept write by write is exactly the total a
 * rebuild sums: Integer addition is associative, where a Float sum depends on
 * the order of its additions. A key is held only while its count is positive,
 * so an emptied period leaves the summary as a rebuild would, and the count
 * is what tells e3 a period has emptied.
 *
 * @property count - How many rows touch the period
 * @property ms - The milliseconds of the period they cover, summed over them
 */
export const RecordSummaryTotalsType = StructType({
  count: IntegerType,
  ms: IntegerType,
});
export type RecordSummaryTotalsType = typeof RecordSummaryTotalsType;
export type RecordSummaryTotals = ValueTypeOf<typeof RecordSummaryTotalsType>;

/**
 * The level a series index files an event at (#1433): the finest, from the
 * index's tile up, whose shortest tile holds the event's length, or the year
 * for an event longer than a year. It names a level with the tiles' own
 * words, as east-ui's `RecordSliceTileType` does.
 *
 * @property day - Filed under the UTC day holding its start
 * @property week - Under the ISO week from Monday holding its start
 * @property month - Under the UTC month holding its start
 * @property quarter - Under the UTC quarter holding its start
 * @property year - Under the UTC year holding its start, or every year it touches
 */
export const RecordLevelType = VariantType({
  day: NullType, week: NullType, month: NullType, quarter: NullType, year: NullType,
});
export type RecordLevelType = typeof RecordLevelType;
export type RecordLevel = ValueTypeOf<typeof RecordLevelType>;

/**
 * A rollup, as a nested series index keeps it (#1434): how a node's own values
 * in a tile fold, and how a parent aggregates what its children draw.
 *
 * @property fold - Its own values in a tile, in key order: their sum, mean,
 *   least, greatest, the value at the latest instant, or how many
 * @property aggregate - What its children draw in a tile, in key order: their
 *   sum, mean, least or greatest; `count`, the leaf rows beneath that draw a
 *   value, a child drawing its own counting one
 */
export const RecordRollupType = StructType({
  fold: VariantType({ sum: NullType, mean: NullType, min: NullType, max: NullType, last: NullType, count: NullType }),
  aggregate: VariantType({ sum: NullType, mean: NullType, min: NullType, max: NullType, count: NullType }),
});
export type RecordRollupType = typeof RecordRollupType;
export type RecordRollup = ValueTypeOf<typeof RecordRollupType>;

/**
 * Which run of a node's entries a nested series index files an entry in
 * (#1434). Each run is contiguous in the key, so a read of one never reads
 * another.
 *
 * @property items - The node's own items or values, each at the level it is filed at
 * @property totals - The node's own totals, a tile at a time at each period the index keeps them at
 * @property subtotals - A parent's subtotals by one of the collection's rollups, at each level from the index's tile up
 * @property subtree - The items of the node's descendants, filed under it too (`items(…, { rollup: true })`)
 * @property subtreeTotals - Its descendants' items' totals, a tile at a time at each period the index keeps its totals at
 */
export const RecordNestedRunType = VariantType({
  items: NullType,
  totals: NullType,
  subtotals: RecordRollupType,
  subtree: NullType,
  subtreeTotals: NullType,
});
export type RecordNestedRunType = typeof RecordNestedRunType;
export type RecordNestedRun = ValueTypeOf<typeof RecordNestedRunType>;

/**
 * A collection's place in a nested series index's key (#1434): the field
 * names from a row down to it — `end` for none, else one `step` and the rest.
 * A key holds no Array, which East may change in place, so a place is this
 * list: it is immutable, and it sorts as an Array of its names would, a place
 * before every place it leads (`[] < ["a"] < ["a", "b"] < ["b"]`).
 *
 * @property end - No more names
 * @property step - One name, and the place after it
 */
export const RecordNestedPathType = RecursiveType((self) => VariantType({
  end: NullType,
  step: StructType({ key: StringType, rest: self }),
}));
export type RecordNestedPathType = typeof RecordNestedPathType;
export type RecordNestedPath = ValueTypeOf<typeof RecordNestedPathType>;

/**
 * The name a nested series index's key names a collection of child rows or of
 * items by, among its ids (#1540): its place's field names, joined — `members`,
 * `members.tasks`. A declared field's name holds no `.`, so no two places
 * share one.
 *
 * @param place - The collection's place: the field names from the row down to it, a recursive step adding none
 * @returns Its case of the index's ids
 */
export function nestedIdCase(place: readonly string[]): string {
  return place.join('.');
}

/**
 * The case each step of a path down to a collection names its child rows' keys under (#1540): at each of its place's
 * fields but the last, the place so far ({@link nestedIdCase}) — a tree's further steps under the last of them. What
 * a reader is given a node's path in, and what reads one back, both ask here.
 *
 * @param place - The collection's place: the field names from the row down to it
 * @returns Each step's case, from the row down; none for a collection of the row itself
 */
export function nestedPathCases(place: readonly string[]): string[] {
  return place.slice(0, -1).map((_, i) => nestedIdCase(place.slice(0, i + 1)));
}

/**
 * A path as a nested series index's key holds it (#1540): `step { key, rest }` from the first, `end` after the last —
 * a collection's place by its field names ({@link RecordNestedPathType}), or a node's path by its ids.
 *
 * @param keys - The path's steps, from the row down
 * @returns The path, as a key's value
 */
export function nestedPathValue(keys: readonly unknown[]): unknown {
  return keys.reduceRight<unknown>((rest, key) => variant('step', { key, rest }), variant('end', null));
}

/**
 * The ids a nested series index's key holds (#1540): a child row's key, on the
 * way from a row down to a node, and an item's id — each in its own type, under
 * the case of the collection it is a key of ({@link nestedIdCase}). An index of
 * values alone has no id, and its variant no case.
 *
 * @param ids - Each collection of child rows or of items, by its case, and its Dict's key type
 * @returns The ids' variant type
 */
export function NestedIdType(ids: Readonly<Record<string, EastType>>) {
  return VariantType(ids);
}

/**
 * The path in a nested series index's key (#1434, #1540): the child rows' keys
 * from a row down to a node, each an id of the index's ({@link NestedIdType}) —
 * `end` for the row itself, else one `step` and the rest. A key holds no
 * Array, so a path is this list, which sorts as an Array of its ids would: a
 * path before every path it leads.
 *
 * @param id - The index's ids
 * @returns The path's type
 */
export function NestedPathType<I extends EastType>(id: I) {
  return RecursiveType((self) => VariantType({
    end: NullType,
    step: StructType({ key: id, rest: self }),
  }));
}

/**
 * Which item a nested series index's entry is (#1434), given the path of its
 * index ({@link NestedPathType}).
 *
 * @param id - The index's ids
 * @param path - The index's path type, over those ids
 * @returns The item's variant type
 * @property id - An item, by its id
 * @property at - A value, by its instant
 * @property under - A descendant's item filed under an ancestor: the child rows' keys from the ancestor down to the
 *   node holding it, and its id
 * @property none - A total or a subtotal, of which a node has one a tile a run
 */
export function NestedItemType<I extends EastType, P extends EastType>(id: I, path: P) {
  return VariantType({
    id,
    at: DateTimeType,
    under: StructType({ path, id }),
    none: NullType,
  });
}

/**
 * The key a nested series index files an entry under (#1434): its
 * collection, its row, the node it is about, its run, its level and tile, and
 * the item — in that order, so a node's run at one level is one contiguous
 * range across tiles. A child row's key and an item's id are held in their own
 * types (#1540), never as text.
 *
 * @param rowKey - The record's key type
 * @param id - The index's ids ({@link NestedIdType})
 * @returns The entry key's struct type
 * @property collection - The collection's place: the field names from the row down to it, a recursive step adding none
 * @property row - The record row's key
 * @property path - The child rows' keys from the row down to the node the entry is about: `end` for the row itself
 * @property run - Which of the node's runs ({@link RecordNestedRunType})
 * @property level - The level the entry is filed at; a total's, the period it is kept at
 * @property tile - The start of the level's tile
 * @property item - Which item ({@link NestedItemType})
 */
export function NestedEntryKeyType<K extends EastType, I extends EastType>(rowKey: K, id: I) {
  const path = NestedPathType(id);
  return StructType({
    collection: RecordNestedPathType, row: rowKey, path,
    run: RecordNestedRunType, level: RecordLevelType, tile: DateTimeType, item: NestedItemType(id, path),
  });
}

/**
 * The key a nested series index's span keeps the record's totals under
 * (#1438): a collection's place, as an entry's key names it, a period the
 * index keeps them at, and a tile of the period its items or values touch.
 * Each holds how many of them touch the tile and the milliseconds of it its
 * items cover ({@link RecordSummaryTotalsType}), summed across the record's
 * rows as a summary index's totals are. An item counts once in each tile of a
 * period it touches, so a period's totals are read as they are kept, never
 * added up from a finer one. A collection's first and last tile held at a
 * period are its span across the rows, and its tiles' counts how much it
 * holds in each.
 *
 * @property collection - The collection's place: the field names from the row down to it, a recursive step adding none
 * @property level - The period the totals are kept at
 * @property tile - The start of a tile of the period its items or values touch
 */
export const NestedSpanKeyType = StructType({ collection: RecordNestedPathType, level: RecordLevelType, tile: DateTimeType });
export type NestedSpanKeyType = typeof NestedSpanKeyType;

/**
 * The name of the index a nested series index's span is kept in, beside it
 * (#1438): an index of its record's, built with it and never declared.
 *
 * @param index - The nested series index's name
 * @returns The span's
 */
export function nestedSpanName(index: string): string {
  return `${index}_span`;
}

/**
 * The name of the index an entries index's lean rows are kept in, beside it
 * (#1521): the record's rows by key, each with the Dict field the entries
 * index files emptied — an index of its record's, built with it and never
 * declared, as a nested series index's span is. A reader of the entries reads
 * the rows here, without the entries it reads apart.
 *
 * @param index - The entries index's name
 * @returns Its lean rows'
 */
export function entriesRowsName(index: string): string {
  return `${index}_rows`;
}

/**
 * Per-key numeric aggregates of a `Dict<DateTime, Dict<String, Float | Integer>>`
 * values collection in one summary tile (#1983).
 *
 * @property count - How many instants in the tile held this key
 * @property positive - How many instants in the tile held a strictly positive value (`> 0`) for this key
 * @property sum - Sum of present values for this key in the tile
 * @property min - Least present value for this key in the tile
 * @property max - Greatest present value for this key in the tile
 * @property last - Value of this key at the latest instant in the tile where it appeared
 * @property atLast - Whether this key was present at the tile's own latest instant
 */
export const RecordNestedKeyTotalsType = StructType({
  count: IntegerType,
  positive: IntegerType,
  sum: FloatType,
  min: FloatType,
  max: FloatType,
  last: FloatType,
  atLast: BooleanType,
});
export type RecordNestedKeyTotalsType = typeof RecordNestedKeyTotalsType;
export type RecordNestedKeyTotals = ValueTypeOf<typeof RecordNestedKeyTotalsType>;

/**
 * One collection's totals in one tile of a period the index keeps them at
 * (#1434), for one node, or for its descendants' items under `subtreeTotals`.
 *
 * @property count - How many items touch the tile
 * @property ms - The milliseconds of the tile they cover; an instant covers none
 * @property values - For a collection of Float or Integer values: their sum,
 *   the least, the greatest, and the value at the latest instant in the tile,
 *   as Floats, taken in key order; `none` for any other collection
 * @property byKey - For a collection of `Dict<String, Float | Integer>` values:
 *   each key's aggregates across the tile ({@link RecordNestedKeyTotalsType}),
 *   taken in key order; `none` for any other collection (#1983)
 */
export const RecordNestedTotalsType = StructType({
  count: IntegerType,
  ms: IntegerType,
  values: OptionType(StructType({ sum: FloatType, min: FloatType, max: FloatType, last: FloatType })),
  byKey: OptionType(DictType(StringType, RecordNestedKeyTotalsType)),
});
export type RecordNestedTotalsType = typeof RecordNestedTotalsType;
export type RecordNestedTotals = ValueTypeOf<typeof RecordNestedTotalsType>;

/**
 * What a nested series index's entry carries (#1434): an item or a value as
 * its collection holds it, its variant nesting as the declaration nests
 * (`.item .members .load 0.82`); a node's totals in a tile; or a parent's
 * subtotal.
 *
 * @param places - The items' variant: `VariantType({ jobs: Job, members: VariantType({ load: FloatType }) })`
 * @returns The value's variant type
 */
export function NestedEntryType<P extends EastType>(places: P) {
  return VariantType({ item: places, totals: RecordNestedTotalsType, subtotal: FloatType });
}

/**
 * A nested series index's declaration, as its definition holds it (#1434):
 * each collection a row nests by its field — things people drag, with the
 * fields their times are read from and whether each is filed under its
 * ancestors too; values, with the rollups a parent's subtotals are kept by;
 * child rows, their own collections declared the same way; or more rows of
 * the row's own type. The field names are data, as an index's `on` is, and
 * the binding reads them (#1435).
 */
export const RecordNestedDeclType = RecursiveType((self) => DictType(StringType, VariantType({
  items: StructType({
    times: VariantType({ span: StructType({ from: StringType, to: StringType }), at: StringType }),
    rollup: BooleanType,
  }),
  values: StructType({ rollups: ArrayType(RecordRollupType) }),
  rows: self,
  recursive: NullType,
})));
export type RecordNestedDeclType = typeof RecordNestedDeclType;
export type RecordNestedDecl = ValueTypeOf<typeof RecordNestedDeclType>;

/**
 * Which collection an index builds (#1039).
 *
 * - `entries` — an entry per index key a row has, `Dict<{ik, k}, P>`: the
 *   index every constructor but the summary's declares.
 * - `summary` — one entry per index key, standing for every row that has it,
 *   `Dict<{ik, k: Null}, Totals>` ({@link RecordSummaryTotalsType}): the
 *   rows' totals per period, which a write changes by adding to them. Its
 *   build's pieces hold the same keys, so it names the merge that sums them,
 *   `mergeIr`, a `({ik, k}, Totals, Totals) -> Totals` IR bundle.
 *
 * @remarks
 * A variant, so an index object decodes only with one of these: a collection
 * this e3 does not know is refused where the object is read.
 */
export const RecordIndexFormType = VariantType({
  entries: NullType,
  summary: StructType({ mergeIr: StringType }),
});
export type RecordIndexFormType = typeof RecordIndexFormType;
export type RecordIndexForm = ValueTypeOf<typeof RecordIndexFormType>;

/**
 * A secondary index over a record: an East function of an entry, and the
 * collection it builds.
 *
 * An index is a second canonical collection whose sort order IS the query
 * order, stored as a segment manifest exactly like the primary and maintained
 * inside the same commit — so a view by an attribute of the row, or by a
 * related entity a row names many of, is a page rather than a scan.
 *
 * The functions are pure for the reason a reducer is: they run again on every
 * commit and in every bulk build, and a maintained index must equal a rebuilt
 * one to the byte.
 */
export const RecordIndexObjectType = StructType({
  /** Hash of the encoded EastIR bundle: `(K, V) -> IK`, or `-> Set<IK>` when
   *  {@link multi}; a summary's or a nested series index's `(K, V) ->
   *  Dict<IK, P>`, a row's entries with their values (#1039, #1434). */
  keyIr: StringType,
  /** Declared with `keys` (a Set return) rather than `key`: one entry per
   *  element, so a row that names five resources appears under five keys. */
  multi: BooleanType,
  /** Hash of the covering projection's IR bundle, `(K, V) -> P`; none when the
   *  index carries no value and `P` is Null. */
  valueIr: OptionType(StringType),
  /** `IK` — the index key an entry sorts under. */
  keyType: EastTypeType,
  /** `P` — the covering projection's type; Null when there is none. */
  valueType: EastTypeType,
  /** Hash of the generated build program's IR bundle: `(piece, emit) =>
   *  Null`, which emits the index entries of a piece of the primary, in any
   *  order. */
  buildIr: StringType,
  /** Author-chosen runtime the index's functions run on. */
  runner: RunnerType,
  /** Which collection it builds: an entry per key a row has, or a summary's
   *  totals per key ({@link RecordIndexFormType}). A summary's `keyIr` is
   *  `(K, V) -> Dict<IK, Totals>`, a row's contribution to each of its keys,
   *  and its `valueType` is {@link RecordSummaryTotalsType}. */
  form: RecordIndexFormType,
});
export type RecordIndexObjectType = typeof RecordIndexObjectType;
export type RecordIndexObject = ValueTypeOf<typeof RecordIndexObjectType>;

const decodeCurrentRecordIndex = decodeBeast2For(RecordIndexObjectType);

/**
 * Decode a `RecordIndexObject`.
 *
 * @remarks
 * A package-borne wire, so it changes by hard cutover: a package exported by
 * an older SDK is re-exported with the current one, and this says so. A
 * record's state names the index object each index was built under, so one an
 * older SDK exported is read until a deploy of the re-exported package
 * rebuilds the index under the current one.
 *
 * @param data - the stored bytes
 * @returns the index object
 * @throws {Error} When the bytes are not a current index object — a package
 *   exported by an older SDK, which is re-exported with the current one.
 */
export function decodeRecordIndexObject(data: Uint8Array): RecordIndexObject {
  try {
    return decodeCurrentRecordIndex(data);
  } catch (err) {
    throw new Error(
      `the index object does not decode: the package was exported by an older e3 SDK — re-export it with the current one ` +
      `(${err instanceof Error ? err.message : String(err)})`,
    );
  }
}

/**
 * How a migration says what it changes.
 *
 * - `value` — `(Old) => New`, the whole state: one unit, whose runner opens the
 *   state lazily, so it costs what the body reads.
 * - `rows` — a Dict's rows, `(K, V1) => V2` with the keys unchanged, or an
 *   Array's elements, `(T1) => T2` in order: a task split over the state, a
 *   piece at a time.
 * - `rekey` — a Dict's entries, `(K1, V1) => { key: K2, value: V2 }`, or a
 *   Set's elements, `(T1) => T2`: the same split task, whose pieces' outputs
 *   merge by key. Two rows landing on one key fail, naming it; two elements
 *   landing on one are one element.
 *
 * @remarks
 * A variant, so a migration object decodes only with one of these: a deploy
 * never runs a step of a form it does not know as another.
 */
export const MigrationFormType = VariantType({
  rekey: NullType,
  rows: NullType,
  value: NullType,
});
export type MigrationFormType = typeof MigrationFormType;

/** A {@link MigrationFormType} by its name, as the SDK's definitions carry it. */
export type MigrationForm = ValueTypeOf<typeof MigrationFormType>['type'];

/**
 * A migration: one step of a record's declared chain, which a deploy runs over
 * a workspace's state that has not applied it.
 *
 * @remarks
 * A step changes the record's type, or keeps the type and changes its values.
 * The chain is the record object's `migrations`, in order, and a workspace's
 * record ref names the steps it has applied by name, never by this object's
 * hash: the hash covers the step's IR, which carries source locations and
 * changes with the SDK that exported it, so an unchanged step would read as
 * edited.
 */
export const MigrationObjectType = StructType({
  /** Which form this is — see {@link MigrationFormType}. */
  form: MigrationFormType,
  /** The record's type before the step. */
  from: EastTypeType,
  /** The record's type after it. */
  to: EastTypeType,
  /** Hash of the author's function's IR bundle, which a `value` step runs. */
  bodyIr: StringType,
  /** Hash of the generated program's IR bundle, `(piece, emit) => Null`,
   *  which a `rows` or `rekey` step runs over each piece of the state; empty
   *  for a `value` step. */
  programIr: StringType,
  /** Author-chosen runtime the step runs on. */
  runner: RunnerType,
});
export type MigrationObjectType = typeof MigrationObjectType;
export type MigrationObject = ValueTypeOf<typeof MigrationObjectType>;

const decodeCurrentMigration = decodeBeast2For(MigrationObjectType);

/**
 * Decode a `MigrationObject`.
 *
 * @remarks
 * A package-borne wire, so it changes by hard cutover: a package exported by
 * an older SDK is re-exported with the current one, and this says so.
 *
 * @param data - the stored bytes
 * @returns the migration object
 * @throws {Error} When the bytes are not a current migration object — a
 *   package exported by an older SDK, which is re-exported with the current
 *   one.
 */
export function decodeMigrationObject(data: Uint8Array): MigrationObject {
  try {
    return decodeCurrentMigration(data);
  } catch (err) {
    throw new Error(
      `the migration object does not decode: the package was exported by an older e3 SDK — re-export it with the current one ` +
      `(${err instanceof Error ? err.message : String(err)})`,
    );
  }
}

/**
 * Hard cap on sources per composite record.
 *
 * Strictly below half of `e3-api-server`'s 64-entry manifest cache so no
 * single composite index read can thrash the server's manifest cache.
 */
export const MAX_COMPOSITE_SOURCES = 16;

/** Source name identifier pattern (never contains `.`, so `<record>.<source>`
 *  splits uniquely at `lastIndexOf('.')`). */
export const COMPOSITE_SOURCE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * How an external source of a composite record loads its rows.
 *
 * @property deliveryType - The East type of the delivery payload (or fed dataset)
 * @property feed - Dataset path of the upstream dataflow producer (`some(path)`)
 *   for fed sources, or `none` for manual `e3 load` sources
 * @property bodyIr - Hash of the author's pure load function IR bundle
 * @property primaryIr - Hash of the program that writes the source anew, over a
 *   piece of the delivery and of the rows the source holds, emitting
 *   `(variant(source, id), row)` into the per-source primary manifest: a
 *   `source.load`'s is a two-pass program ({@link TwoPassProgramType}), a
 *   `source.loadDiff`'s one function's IR bundle
 * @property deltaIr - Hash of the program that makes a load by its changes, over
 *   the same, emitting a mutation's delta ({@link mutationDeltaType}): a
 *   two-pass program, or one function's IR bundle as an SDK exported it before
 *   there were two; or empty string when unused
 * @property partition - Optional `cut` partition specification of both
 *   programs
 * @property runner - Author-chosen runtime the load runs on
 */
export const RecordSourceLoadType = StructType({
  deliveryType: EastTypeType,
  feed: OptionType(TreePathType),
  bodyIr: StringType,
  primaryIr: StringType,
  deltaIr: StringType,
  partition: OptionType(TaskPartitionType),
  runner: RunnerType,
});
export type RecordSourceLoadType = typeof RecordSourceLoadType;
export type RecordSourceLoad = ValueTypeOf<typeof RecordSourceLoadType>;

/**
 * Ownership kind of one source within a composite record:
 * - `mutations` — internal solution source writable by the record's mutations
 * - `load` — external source writable only by its declared load
 */
export const RecordSourceKindType = VariantType({
  mutations: NullType,
  load: RecordSourceLoadType,
});
export type RecordSourceKindType = typeof RecordSourceKindType;
export type RecordSourceKind = ValueTypeOf<typeof RecordSourceKindType>;

/**
 * One source declared on a composite record: its per-source key type `K_s`
 * (wrapped under `variant(sourceName, id)` in the composite primary key) and
 * its ownership kind (`mutations` or `load`).
 */
export const RecordSourceObjectType = StructType({
  keyType: EastTypeType,
  kind: RecordSourceKindType,
});
export type RecordSourceObjectType = typeof RecordSourceObjectType;
export type RecordSourceObject = ValueTypeOf<typeof RecordSourceObjectType>;

/**
 * Record object stored in the object store, referenced by name from
 * `PackageObject.records`. Carries the record's dataset path, its mutations,
 * its secondary indexes, its migration chain, and (for composite records) its
 * declared sources.
 */
export const RecordObjectType = StructType({
  /** refPath of the record's dataset, e.g. `records/orders`. */
  path: StringType,
  /** Mutations by name -> MutationObject hash. */
  mutations: DictType(StringType, StringType),
  /** Secondary indexes by name -> RecordIndexObject hash. */
  indexes: DictType(StringType, StringType),
  /** The declared migration chain, in order: each step's name, an identifier
   *  unique on the record, and its MigrationObject hash. Empty when the
   *  record declares none. */
  migrations: ArrayType(StructType({ name: StringType, migration: StringType })),
  /** Declared sources for a composite record (`name -> RecordSourceObject`);
   *  empty for a plain single-source record. */
  sources: DictType(StringType, RecordSourceObjectType),
});
export type RecordObjectType = typeof RecordObjectType;
export type RecordObject = ValueTypeOf<typeof RecordObjectType>;

const decodeCurrentRecord = decodeBeast2For(RecordObjectType);

/**
 * Decode a `RecordObject`.
 *
 * @remarks
 * A package-borne wire, so it changes by hard cutover: a package exported by
 * an older SDK is re-exported with the current one, and this says so.
 *
 * @param data - the stored bytes
 * @returns the record object
 * @throws {Error} When the bytes are not a current record object — a package
 *   exported by an older SDK, which is re-exported with the current one.
 */
export function decodeRecordObject(data: Uint8Array): RecordObject {
  try {
    return decodeCurrentRecord(data);
  } catch (err) {
    throw new Error(
      `the record object does not decode: the package was exported by an older e3 SDK — re-export it with the current one ` +
      `(${err instanceof Error ? err.message : String(err)})`,
    );
  }
}

/**
 * A record object as an SDK exported it before composite records gave it
 * `sources` (#1465): e3 1.0.123 and earlier. The current
 * {@link RecordObjectType} without its last field, frozen.
 *
 * @remarks
 * Only {@link decodeDeployedRecordObject} reads it, where a deploy reads the
 * package a workspace has deployed to carry its records forward. Everything
 * else reads a record object with {@link decodeRecordObject}, which refuses
 * this form, naming the re-export.
 */
export const RecordObjectBeforeSourcesType = StructType({
  /** refPath of the record's dataset, e.g. `records/orders`. */
  path: StringType,
  /** Mutations by name -> MutationObject hash. */
  mutations: DictType(StringType, StringType),
  /** Secondary indexes by name -> RecordIndexObject hash. */
  indexes: DictType(StringType, StringType),
  /** The declared migration chain, in order: each step's name and its
   *  MigrationObject hash. */
  migrations: ArrayType(StructType({ name: StringType, migration: StringType })),
});
export type RecordObjectBeforeSourcesType = typeof RecordObjectBeforeSourcesType;
export type RecordObjectBeforeSources = ValueTypeOf<typeof RecordObjectBeforeSourcesType>;

const decodeRecordBeforeSources = decodeBeast2For(RecordObjectBeforeSourcesType);
const compareSourceName = compareFor(StringType);

/**
 * Decode a `RecordObject` of the package a workspace has deployed, as a deploy
 * over the workspace reads it to carry the workspace's records forward: the
 * current form, or the form before `sources`
 * ({@link RecordObjectBeforeSourcesType}), lifted into the current one.
 *
 * @remarks
 * A record object is a package-borne wire, so it changes by hard cutover, and
 * {@link decodeRecordObject} refuses an earlier form: a package is re-exported
 * before anything runs from it. The package a workspace has deployed is the
 * exception. It is not re-exported, since the workspace holds it, and the
 * deploy of a re-exported package over the workspace is what replaces it; that
 * deploy reads it once, to carry its records' states and histories forward.
 * So there, and only there, the form an SDK before composite records exported
 * is read too. Such a record is a plain one, and a plain record's `sources` is
 * empty, so the lift is exact.
 *
 * @param data - the stored bytes
 * @returns the record object, in the current form
 * @throws {Error} When the bytes are neither a current record object nor one
 *   of the form before `sources`.
 *
 * @example
 * ```ts
 * const recordObject = decodeDeployedRecordObject(await storage.objects.read(repo, hash));
 * recordObject.sources.size; // 0 for a record an SDK before sources exported
 * ```
 */
export function decodeDeployedRecordObject(data: Uint8Array): RecordObject {
  try {
    return decodeCurrentRecord(data);
  } catch (current) {
    let earlier: RecordObjectBeforeSources;
    try {
      earlier = decodeRecordBeforeSources(data);
    } catch {
      throw new Error(
        `the record object does not decode, as the current form or as the form before sources (e3 1.0.123 and earlier): ` +
        `the package was exported by an e3 SDK this release does not read ` +
        `(${current instanceof Error ? current.message : String(current)})`,
      );
    }
    return { ...earlier, sources: new SortedMap<string, RecordSourceObject>(undefined, compareSourceName) };
  }
}

/** The `kind` tag a record's state object carries once the record has an
 *  index: what tells a reader that the ref names a table of manifests rather
 *  than one of them. */
export const RECORD_STATE_KIND = '$record';

/**
 * A record's state when it has secondary indexes: one small object naming the
 * primary's manifest and every index's.
 *
 * @remarks
 * One state object, one commit, one conditional ref write — so the primary and
 * every index are consistent at every commit, history carries them, reading at
 * an older commit resolves them, compaction keeps them by copying one hash,
 * and the collector walks them. A record with no index keeps the plain
 * manifest, so this is additive: the door that resolves a record's state
 * accepts either.
 */
export const RecordStateType = StructType({
  /** Always {@link RECORD_STATE_KIND}. */
  kind: StringType,
  /** CollectionManifest hash of the primary. */
  primary: StringType,
  /** Index name -> the manifest it is held in and the index object it was
   *  built under. Deploy compares the second against the package's to decide
   *  whether an index is built, dropped or kept. */
  indexes: DictType(StringType, StructType({
    /** CollectionManifest hash of the index collection. */
    manifest: StringType,
    /** RecordIndexObject hash the index was built under. */
    index: StringType,
  })),
});
export type RecordStateType = typeof RecordStateType;
export type RecordState = ValueTypeOf<typeof RecordStateType>;

/** The record state's field names, in wire order — read from the type itself
 *  so the recognizer and the type cannot drift. */
const RECORD_STATE_TYPE_VALUE = toEastTypeValue(RecordStateType);

/**
 * Whether a decoded object is a record's `$record` state.
 *
 * @remarks
 * Matched on exact structural East type equality against {@link RecordStateType}
 * plus the tag, so an arbitrary user struct whose fields happen to share names
 * with `$record` is never misread as a state table.
 *
 * @param typeValue - the object's decoded root type
 * @param value - the decoded value, when the tag is to be checked too
 * @returns whether the object is a record state
 */
export function isRecordStateType(typeValue: EastTypeValue, value?: unknown): boolean {
  if (!isTypeValueStructurallyEqual(typeValue, RECORD_STATE_TYPE_VALUE)) return false;
  return value === undefined || (value as RecordState | null)?.kind === RECORD_STATE_KIND;
}

/** The `kind` tag a composite record's state envelope always carries (even
 *  with zero secondary indexes), keeping per-source primary and index
 *  manifests independent across commits. */
export const COMPOSITE_RECORD_STATE_KIND = '$composite_record';

/**
 * Per-index state inside a `$composite_record` envelope.
 *
 * @property index - `RecordIndexObject` hash this index was built under
 * @property sources - Per-source standard `Dict<{ ik, k }, P>` CollectionManifest
 *   hashes keyed by source name (`k = CompositeKeyType` for entry indexes;
 *   `k = NullType` for summary indexes)
 * @property merged - Present (`some(hash)`) ONLY for summary indexes
 *   (`summary`, `totals`, `_span`): materialized globally-merged
 *   `Dict<{ ik, k: Null }, RecordSummaryTotalsType>` manifest. `none` for all
 *   9 entry index kinds (virtually merged on read).
 */
export const CompositeRecordIndexStateType = StructType({
  index: StringType,
  sources: DictType(StringType, StringType),
  merged: OptionType(StringType),
});
export type CompositeRecordIndexStateType = typeof CompositeRecordIndexStateType;
export type CompositeRecordIndexState = ValueTypeOf<typeof CompositeRecordIndexStateType>;

/**
 * A composite record's state envelope (`$composite_record`): always stored
 * (even when the record declares zero indexes) so per-source primary manifests
 * survive every commit, rollback, compaction, and GC pass independently.
 */
export const CompositeRecordStateType = StructType({
  /** Always {@link COMPOSITE_RECORD_STATE_KIND}. */
  kind: StringType,
  /** Zero-copy spliced CollectionManifest hash of `Dict<CompositeKeyType, RowType>`. */
  primary: StringType,
  /** Per-source primary CollectionManifest hashes (`Dict<CompositeKeyType, RowType>`,
   *  holding only rows whose variant tag equals the source name). */
  sources: DictType(StringType, StringType),
  /** Index name -> per-source manifests and optional materialized summary merge. */
  indexes: DictType(StringType, CompositeRecordIndexStateType),
});
export type CompositeRecordStateType = typeof CompositeRecordStateType;
export type CompositeRecordState = ValueTypeOf<typeof CompositeRecordStateType>;

const COMPOSITE_RECORD_STATE_TYPE_VALUE = toEastTypeValue(CompositeRecordStateType);

/**
 * Whether a decoded object is a composite record's `$composite_record` state.
 *
 * @remarks
 * Matched on exact structural East type equality against
 * {@link CompositeRecordStateType} plus the tag, so an arbitrary user struct
 * sharing field names with `$composite_record` is never misread as a composite
 * state envelope.
 *
 * @param typeValue - the object's decoded root type
 * @param value - the decoded value, when the tag is to be checked too
 * @returns whether the object is a composite record state
 */
export function isCompositeRecordStateType(typeValue: EastTypeValue, value?: unknown): boolean {
  if (!isTypeValueStructurallyEqual(typeValue, COMPOSITE_RECORD_STATE_TYPE_VALUE)) return false;
  return value === undefined || (value as CompositeRecordState | null)?.kind === COMPOSITE_RECORD_STATE_KIND;
}

/**
 * The collection an index is held in: `Dict<{ik, k}, P>`.
 *
 * @remarks
 * `ik` first, so every entry with one index key is a contiguous run — ordered
 * by primary key inside it — and a RANGE of index keys is one contiguous run
 * too. `k` makes the entry unique and gives the run its inner order. A
 * summary's entry stands for every row of its key, so its `k` is Null and its
 * value its totals: `indexCollectionType(NullType, IK, RecordSummaryTotalsType)`.
 *
 * @param keyType - the record's primary key type, `K`
 * @param indexKeyType - the index key the function computes, `IK`
 * @param valueType - the covering projection's type, `P`
 * @returns the index collection's East type
 */
export function indexCollectionType(keyType: EastType, indexKeyType: EastType, valueType: EastType): EastType {
  return DictType(StructType({ ik: indexKeyType, k: keyType }), valueType);
}

/**
 * The op type of one target's changes: what one touched key carries.
 *
 * @remarks
 * Exactly the op type of that target's own `PatchType`, which is what makes
 * applying a delta's run for one target literally
 * `applyFor(targetType)(segment, variant('patch', ops))` — `ConflictError` and
 * all — rather than a second apply implementation that could disagree with the
 * first.
 *
 * @param collectionType - the target's collection type (a Dict or a Set)
 * @returns the op variant for one key of it
 * @throws {Error} When the type is not a Dict or a Set — the kinds whose
 *   patches are sparse and addressed by key.
 */
export function patchOpsType(collectionType: EastType): EastType {
  if (collectionType.type === 'Dict') return dictPatchOpsType(collectionType.value);
  if (collectionType.type === 'Set') return setPatchOpsType(collectionType.key);
  throw new Error(
    `a mutation delta addresses Dict and Set targets by key; this one holds ${collectionType.type}`,
  );
}

/**
 * The op a summary index's arm of a mutation delta carries for one of its keys
 * (#1039): `add`, the change to the key's totals — what the write's rows took
 * away from it and gave it, summed.
 *
 * @remarks
 * A write's program reads the record, never its indexes, so it cannot say
 * what a summary's total becomes; it says what changed, and the apply adds it
 * to the total the summary holds. Its parts may be negative. A key the summary
 * does not hold is inserted with it, and a total whose count it brings to zero
 * is deleted (see `e3-core`'s `record-apply.ts`).
 *
 * @property add - The change to the key's totals
 */
export const RecordSummaryOpType = VariantType({ add: RecordSummaryTotalsType });
export type RecordSummaryOpType = typeof RecordSummaryOpType;
export type RecordSummaryOp = ValueTypeOf<typeof RecordSummaryOpType>;

/** One target of a mutation delta: its name, its key and its op type. */
export interface DeltaTarget {
  /** `primary`, or an index name. */
  name: string;
  /** The key the target is addressed by — `K` for the primary, `{ik, k}` for
   *  an index, `{ik, k: Null}` for a summary. */
  keyType: EastType;
  /** The target's own collection type, whose patch ops the arm carries. */
  collectionType: EastType;
  /** Whether the target is a summary index, whose arm carries
   *  {@link RecordSummaryOpType}'s `add` rather than its collection's patch ops. */
  summary?: boolean;
}

/**
 * The case of a mutation delta that says the write went stale: its key says
 * what went stale, in words, and its op is Null.
 *
 * @remarks
 * A write reaches the record two ways — the program emits a delta and the
 * engine applies it, or the engine applies the client's patch directly — and
 * both meet the same situation: an op that disagrees with the state it lands
 * on. The apply reports it as a conflict, which a caller retries. A program
 * that meets it — a patch whose `before` the record no longer holds, an
 * update of a row that no longer matches, a delete of a key the record does
 * not hold — emits one of these rather than failing, which a caller would not
 * retry. The name sorts before every target's, since index names are
 * identifiers, so a stale delta says so in its first entry.
 */
export const DELTA_CONFLICT = '$conflict';

/**
 * The case of a composite record's mutation delta that says a mutation
 * attempted to write an external source: its key names the refused message
 * (including the source name), and its op is Null.
 *
 * Checked strictly before {@link DELTA_CONFLICT} so an invalid write to an
 * external source always returns `invalid` rather than a retryable `conflict`.
 */
export const DELTA_EXTERNAL = '$external';

/**
 * The type of a mutation delta: every target's changes in ONE sorted
 * collection.
 *
 * @remarks
 * One variant case per target — `primary` plus one per declared index, which
 * is why `primary` is a reserved index name — and {@link DELTA_CONFLICT} (plus
 * {@link DELTA_EXTERNAL} for composite records), which sort before every
 * identifier target. Canonical order puts every target's ops in one contiguous
 * run, in that target's own key order, so the apply takes the delta one target
 * at a time, a segment at a time, and a delta is a pageable collection like any
 * other.
 *
 * Derived on demand and never stored as a type: a delta blob is
 * self-describing, and deriving it means it cannot drift from the record's
 * declarations.
 *
 * @param targets - the primary and each index, in canonical case order
 * @param options - pass `{ externalRefusal: true }` for composite records
 * @returns `Dict<DeltaKey, DeltaOp>`
 */
export function mutationDeltaType(
  targets: readonly DeltaTarget[],
  options?: { readonly externalRefusal?: boolean },
): DictType<VariantType<Record<string, EastType>>, VariantType<Record<string, EastType>>> {
  const keys: Record<string, EastType> = { [DELTA_CONFLICT]: StringType };
  const ops: Record<string, EastType> = { [DELTA_CONFLICT]: NullType };
  if (options?.externalRefusal === true) {
    keys[DELTA_EXTERNAL] = StringType;
    ops[DELTA_EXTERNAL] = NullType;
  }
  for (const target of targets) {
    keys[target.name] = target.keyType;
    ops[target.name] = target.summary === true ? RecordSummaryOpType : patchOpsType(target.collectionType);
  }
  return DictType(VariantType(keys), VariantType(ops));
}

/**
 * The `edit` capability an edit-form mutation writes through.
 *
 * @remarks
 * An edit body reads the state it is given — lazily, the frozen pager-backed
 * value every runner already serves — and writes through these three
 * functions; it never returns a state, so its commit rewrites only the
 * segments the entries it touched live in.
 *
 * Repeated edits of one key fold: `set` after anything is that `set`; `update`
 * after `set` applies to the set value; `update` after `update` composes;
 * `delete` after anything is `delete`. A `set` of the value the state already
 * holds is no change, and a `delete` or `update` of a key the state does not
 * hold is a conflict naming the key, as an apply's would be.
 *
 * The Dict overload carries the struct's shape into TypeScript, so a body that
 * declares `editTypeOf(record.type)` as its last parameter gets `edit.set`,
 * `edit.delete` and `edit.update` typed against the record's own key and row.
 *
 * @param recordType - the record's state type, a Dict
 * @returns the struct of edit functions
 * @throws {Error} When the record's root is not a Dict.
 */
export function editTypeOf<K extends EastType, V extends EastType>(recordType: DictType<K, V>): StructType<{
  set: FunctionType<[K, V], NullType>;
  delete: FunctionType<[K], NullType>;
  update: FunctionType<[K, PatchTypeOf<V>], NullType>;
}>;
export function editTypeOf(recordType: EastType): EastType;
export function editTypeOf(recordType: EastType): EastType {
  if (recordType.type !== 'Dict') {
    throw new Error(`an edit mutation writes a Dict record; this one holds ${recordType.type}`);
  }
  const keyType: EastType = recordType.key;
  const valueType: EastType = recordType.value;
  return StructType({
    set: FunctionType([keyType, valueType], NullType),
    delete: FunctionType([keyType], NullType),
    update: FunctionType([keyType, PatchType(valueType)], NullType),
  });
}

/**
 * One window of an index read: an ORDERED array, never a dict.
 *
 * @remarks
 * A Dict value re-sorts by its own key, which would throw away the index order
 * the page was asked for — so the wire type of an index window is positional,
 * in index order, carrying every key the client may need. Whatever renders an
 * index-ordered view consumes this shape; it is a contract the data layer sets
 * and the UI meets, not the reverse.
 *
 * @param keyType - the record's primary key type, `K`
 * @param indexKeyType - the index key, `IK`
 * @param valueType - the covering projection's type, `P`
 * @param rowType - the record's row type, `V`
 * @returns the window's East type
 */
export function indexWindowType(keyType: EastType, indexKeyType: EastType, valueType: EastType, rowType: EastType): EastType {
  return ArrayType(StructType({
    /** The index key. */
    ik: indexKeyType,
    /** The primary key, so a client can address the row it came from. */
    key: keyType,
    /** The covering projection; Null when the index carries none. */
    value: valueType,
    /** The primary row — `some(...)` when the read asked for a join. */
    row: OptionType(rowType),
  }));
}

/**
 * What a read of a Dict's rows by key answers (#1351): one entry per key
 * asked, in the order asked — an ORDERED array, as an index window is.
 *
 * @remarks
 * Each entry says whether the Dict holds the key — its row, or none — and
 * where the key sits in the Dict's canonical order: the row's position, the
 * same row space a page's element windows address, or, for a key it does not
 * hold, the position the key would take. So a client holds each row at its
 * position, and answers a later search by the key, and a one-row page there,
 * from what it holds.
 *
 * @param keyType - The Dict's key type, `K`
 * @param rowType - Its value type, `V`
 * @returns The answer's East type
 */
export function datasetRowsType(keyType: EastType, rowType: EastType): EastType {
  return ArrayType(StructType({
    /** The key asked: the stored key when the Dict holds it. */
    key: keyType,
    /** The row the Dict holds under it, or none. */
    row: OptionType(rowType),
    /** Its position in the Dict's canonical order: the row's, or the one the
     *  key would take. */
    position: IntegerType,
  }));
}
