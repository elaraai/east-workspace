/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Field-indexed record bindings for Slice; all reads use the paged runtime. */
import {
    BlobType, BooleanType, East, Expr, StructType, VariantType, NullType, StringType,
    IntegerType, ArrayType, OptionType, FunctionType, DictType, SetType,
    isSubtype, isTypeEqual, none, printType, some, variant, type EastType, type ExprType,
} from "@elaraai/east";
import type { RecordDef, RecordIndexDef, SeriesItems, SeriesRecursive, SeriesRows, SeriesValues } from "@elaraai/e3";
// The browser-safe entry: the components' runtime imports this module (#99).
import { builtIndex, indexMaintenance } from "@elaraai/e3/browser";
import { TreePathType, type RecordNestedDecl } from "@elaraai/e3-types";
import { SeekQueryType, SeekRangeType } from "@elaraai/east-ui";
import {
    IndexedEntryType, IndexedSourceType, areaMarkerFields, intervalMarkerFields, tileMarkerFields, totalsMarkerFields, type IndexedSource,
} from "@elaraai/east-ui/internal";

/** Field and computed index declarations accepted by Slice. */
export type FieldIndexes<T extends EastType> = readonly RecordIndexDef<string, T, EastType, EastType, readonly string[] | undefined>[];
/** The SDK supplies key types; empty collection markers retain them in the handle.
 * RecordIndexDef does not preserve `multi` as a literal, so both marker types
 * are possible statically. The declared index chooses the exact runtime type. */
type ComputedMarker<T extends EastType> = ArrayType<T> | SetType<T>;
type ComputedFields<D> = D extends { name: infer Name extends string; keyType: infer K extends EastType }
    ? K extends StructType<infer F> ? { [N in keyof F]: ComputedMarker<F[N]> }
        : { [N in Name]: ComputedMarker<K> } : Record<never, never>;
/** The row fields an index is led by (#1432): a plain index's fields, a generated index's `on`, each Null; or a computed key's markers.
 *  An entries index's (#1522) is the Dict field it files, a Set marker of the Dict's key type: the rail picks its keys as a Set's elements. */
type DeclaredFields<D> = D extends { entries: { field: infer F extends string }; keyType: infer K extends EastType }
    ? { [N in F]: SetType<K> }
    : D extends { on: readonly (infer F extends string)[] }
        ? { [N in F]: NullType } : ComputedFields<D>;
/** What else an index is, its one case (#1432): `plain`, or a generated
 *  index's kind, a struct naming the kind's own parts by role — an interval's
 *  start and end (`from=…`, `to=…`, east-ui's `intervalMarkerFields`), whose
 *  names the rail reads its start from; an area index's box and its cell
 *  (`areaMarkerFields`); a series or a summary index's key, times and tile,
 *  a series index in time order's order, and one's whose entries carry a copy
 *  of each event (`tileMarkerFields`, #1039, #1710, #1725); an entries
 *  index's, `entries`, its field its one row field (#1522). Never a row field
 *  among the index's. */
type IndexKind<D> = D extends { interval: { from: infer From extends string; to: infer To extends string } }
    ? VariantType<{ interval: StructType<{ [N in `from=${From}` | `to=${To}`]: NullType }> }>
    : D extends { area: object } ? VariantType<{ area: StructType<Record<string, NullType>> }>
    : D extends { series: object } ? VariantType<{ series: StructType<Record<string, NullType>> }>
    : D extends { summary: object } ? VariantType<{ summary: StructType<Record<string, NullType>> }>
    : D extends { entries: object } ? VariantType<{ entries: NullType }>
    : VariantType<{ plain: NullType }>;
/**
 * How a computed index's key is made, stated beside its fields and its kind: `value`, the key is the one value its
 * function gives; or `struct`, a struct whose fields are the rail's. Nothing else declares it — e3 holds no list of a
 * computed key's fields — so the binding says it, and a reader never works it out from the shape of the key's type. An
 * index of any other declaration states none: one declared on its rows' fields is keyed by its one field's value
 * itself, whatever that value's type, or by a struct of several, as its listed fields say; a generated index by e3's
 * own struct, its fields beneath `on`, and an entries index by the Dict's own key, as their kinds say.
 */
type ComputedKeyOf<D> = D extends { entries: object } | { on: readonly string[] } ? unknown
    : D extends { name: string; keyType: infer K extends EastType }
        ? { key: K extends StructType ? VariantType<{ struct: NullType }> : VariantType<{ value: NullType }> }
        : unknown;
/** The projection a binding's entries carry (D29): the one every index carries,
 *  or Null where each carries the whole row, as an area or a series index does,
 *  or nothing. A summary index's totals are its own (#1039), as a series index's
 *  copies are, one declared with a `value` (#1725). */
type BindingProjection<V extends EastType, R extends EastType> =
    [V] extends [R] ? R
        : [Exclude<V, R>] extends [NullType] ? (R extends V ? NullType : V) : V;
/** A series index whose entries carry a copy of each event — what its `value` gives of the row (#1725) — as its type says it. */
type CopyIndex = { series: { carries: "value" } };
/**
 * The indexes whose entries carry the binding's projection: every one but a summary (#1039), a nested series index
 * (#1435) and a series index carrying a copy of each event (#1725), each of which carries its own.
 */
type ProjectedIndexes<I extends FieldIndexes<EastType>> = Exclude<I[number], { summary: object } | { nested: object } | CopyIndex>;
/** A series index's copy of each event, its type an empty Array of it in the index's metadata (#1725); nothing of any other index. */
type CopyOf<D> = D extends CopyIndex & { valueType: infer V extends EastType } ? { copy: ArrayType<V> } : unknown;
/**
 * Each listed series index whose entries are copies of its events, its value function by its name (#1725):
 * `(K, R) → V`, what the index holds of a row; none where the binding lists none.
 */
type CopiesOf<K extends EastType, R extends EastType, I extends FieldIndexes<EastType>> = OptionType<StructType<{
    [D in Extract<I[number], CopyIndex> as D["name"]]: FunctionType<[K, R], D["valueType"]>
}>>;
/** The indexes a rail reads: every one but a nested series index, which a binding carries in a part of its own (#1435). */
type RailIndexes<I extends FieldIndexes<EastType>> = readonly Exclude<I[number], { nested: object }>[];

/** An intersection's fields as one object type, as a struct's are written. */
type Flat<X> = { [F in keyof X]: X[F] };
/** A declaration's times, as a binding carries them (#1435): each role a struct whose one field is the item's field. */
type TimesMarker<T> =
    T extends { readonly from: infer A extends string; readonly to: infer B extends string }
        ? { from: StructType<{ [N in A]: NullType }>; to: StructType<{ [N in B]: NullType }> }
        : T extends { readonly at: infer A extends string } ? { at: StructType<{ [N in A]: NullType }> } : never;
/** One rollup a declaration names, as its fold and its aggregate: a count counts, whatever its rows fold to. */
type RollupOf<E> = E extends "count" ? { fold: "count"; aggregate: "count" }
    : E extends "sum" | "mean" | "min" | "max" ? { fold: E; aggregate: E }
    : E extends { readonly fold: infer F extends string; readonly aggregate: infer A extends string } ? { fold: F; aggregate: A } : never;
/** A declaration's rollups: one, or a list of them. */
type RollupsOf<U> = U extends readonly (infer E)[] ? RollupOf<E> : RollupOf<U>;
/** A declaration's rollups, as a binding carries them: each fold a struct of its aggregates — `{ sum: { sum }, last: { sum } }`. */
type RollupsMarker<U> = StructType<{
    [P in RollupsOf<U> as P["fold"]]: StructType<{ [A in Extract<RollupsOf<U>, { fold: P["fold"] }>["aggregate"]]: NullType }>
}>;

/**
 * How a binding carries one collection's declaration (#1434) in its type —
 * structure, every name a field's own:
 * `items({ from: "start", to: "end" })` → `{ items: { from: { start }, to: { end } } }`;
 * `items({ at: "at" }, { rollup: true })` → `{ items: { at: { at }, rollup } }`;
 * `values()` → `{ values }`;
 * `values({ rollup: { fold: "last", aggregate: "sum" } })` → `{ values: { rollup: { last: { sum } } } }`;
 * `rows({ … })` → `{ rows: <its collections' marker> }`; `recursive()` → `{ recursive }` — each leaf Null.
 *
 * @typeParam D - A builder's declaration, as written
 */
export type CollectionMarker<D> =
    D extends SeriesItems<infer T, infer O>
        ? StructType<{ items: StructType<Flat<TimesMarker<T> & (O extends { readonly rollup: true } ? { rollup: NullType } : unknown)>> }>
    : D extends SeriesValues<infer O>
        ? StructType<{ values: O extends { readonly rollup: infer U } ? StructType<{ rollup: RollupsMarker<U> }> : NullType }>
    : D extends SeriesRows<infer C> ? StructType<{ rows: NestedMarker<C> }>
    : D extends SeriesRecursive ? StructType<{ recursive: NullType }>
    : never;

/**
 * How a binding carries a nested series index's declaration: each collection
 * by its field ({@link CollectionMarker}).
 *
 * @typeParam C - The index's `collections`, as declared
 */
export type NestedMarker<C> = StructType<{ [F in keyof C & string]: CollectionMarker<C[F]> }>;

/** The listed nested series index's declaration, as its marker; `never` where none is listed. */
type NestedMarkerOf<I extends FieldIndexes<EastType>> =
    [Extract<I[number], { nested: object }>] extends [never] ? never
        : Extract<I[number], { nested: object }> extends { nested: { collections: infer C } } ? NestedMarker<C> : never;
/** The listed nested series index's name; `never` where none is listed. */
type NestedNameOf<I extends FieldIndexes<EastType>> = Extract<I[number], { nested: object }>["name"];
/** The listed nested series index's tile, as written; `never` where none is listed. */
type NestedTileOf<I extends FieldIndexes<EastType>> =
    Extract<I[number], { nested: object }> extends { nested: { tile: infer T extends string } } ? T : never;
/** The periods the listed nested series index keeps each node's totals at, as written; `never` where it keeps none, or none is listed. */
type NestedSummaryOf<I extends FieldIndexes<EastType>> =
    Extract<I[number], { nested: object }> extends { nested: { summary: readonly (infer U)[] } } ? (U extends string ? U : never) : never;
/** The periods the listed nested series index keeps the record's totals at — those it names, or a month, a quarter and a year; `never` where none is listed. */
type NestedTotalsOf<I extends FieldIndexes<EastType>> =
    Extract<I[number], { nested: object }> extends { nested: { totals: readonly (infer U)[] } } ? (U extends string ? U : never) : never;
/** Names as a binding's type carries them: a struct with a field for each — one name, one field; the empty struct for none. */
type OneOf<N extends string> = StructType<{ [K in N]: NullType }>;

/**
 * A binding's nested part (#1435): its collections' marker `C`, and the
 * index's name, its tile, and the periods it keeps each node's totals and the
 * record's totals at, each as structure — a struct whose fields are the names,
 * as a time's role names its field — so a Plan holds its series to them in the
 * editor and as it is built, through `$.let` and the Slice
 * ({@link NestedPartType}).
 *
 * @typeParam C - The collections' marker type
 * @typeParam Name - The nested series index's name
 * @typeParam Tile - Its tile
 * @typeParam Summary - The periods it keeps each node's totals at; `never` for none
 * @typeParam Totals - The periods it keeps the record's totals at
 */
export type NestedPart<C extends EastType, Name extends string, Tile extends string = never, Summary extends string = never, Totals extends string = never> =
    ReturnType<typeof NestedPartType<C, OneOf<Name>, OneOf<Tile>, OneOf<Summary>, OneOf<Totals>>>;
/**
 * Each named index's metadata, preserved in the source's East type (#1432): its row fields in order, and its kind — a
 * series index's copy of each event, where it carries one (#1725), and how a computed index's key is made
 * ({@link ComputedKeyOf}).
 */
type IndexFields<I extends FieldIndexes<EastType>> = StructType<{
    [D in I[number] as D["name"]]: StructType<{ fields: StructType<DeclaredFields<D>>; kind: IndexKind<D> } & CopyOf<D> & ComputedKeyOf<D>>
}>;
/** A common key space for a source that may read through any listed index. */
type IndexKeys<K extends EastType, I extends FieldIndexes<EastType>> = VariantType<{
    primary: K;
} & { [D in I[number] as D["name"]]: D["keyType"] }>;
/**
 * Each listed nested series and summary index's maintenance for one row, by
 * its name (e3's #1437): `(K, Option<R>, Option<R>, Option<RowPatch>) →
 * Dict<EntryKey, Op>`; none where the binding lists neither. The row's patch
 * and the ops are typed here as any East type, which the binding's runtime
 * type names exactly: only the page's runtime calls them, and East's patch
 * type of a large row is costly to compute in TypeScript.
 */
type MaintenanceOf<K extends EastType, R extends EastType, I extends FieldIndexes<EastType>> = OptionType<StructType<{
    [D in Extract<I[number], { nested: object } | { summary: object }> as D["name"]]: FunctionType<[K, OptionType<R>, OptionType<R>, EastType], EastType>
}>>;

/**
 * Bind a record with the field indexes its Slice may use, by their names.
 *
 * @typeParam N - The indexes' names, each one the record declares
 * @property indexes - Nonempty list of the names of this record's field or
 * computed indexes, as its declaration names them. A computed scalar uses its
 * index name as the field; Struct keys supply their own field names. A computed
 * `keys` index must have one logical field so exact membership includes each
 * primary row once. Types come from the index the record declares under each
 * name. The indexes carry one projection, or each the whole row or nothing
 * (D29): an area index (`index.area`) and a series index (`index.flatSeries`,
 * #1039) carry their rows, and are read without a join, beside indexes that
 * carry nothing, read with one; a series index declared with a `value`
 * carries a copy of each event, what the value gives of its row, in the row's
 * place, and is read without a join beside whatever the others carry (#1725):
 * a reader of its cells draws the copies, and the binding carries the value
 * function, which a page makes the copy of a drafted row with. A summary index (`index.summary`) carries its
 * totals, whatever the others carry, and is never joined: its entries name no
 * row. An entries index (`index.entries`, #1522) offers the Dict field it
 * files to the rail, its keys picked as a Set's elements are, and carries each
 * entry's own value; beside it the record's other indexes carry each row with
 * that field emptied, read without a join, and one with a value of its own is
 * bound apart.
 * @property totals - The record's totals a tile a horizon's bars read (#1732):
 * the names of the record's summaries with no key, `index.totals({ from, to,
 * tile })`, listed apart from the indexes rows are read through, as a source
 * names what plays that part — never inferred from `indexes`. Each is read
 * over the source's range, under its narrowing: a summary with a key, one
 * listed among `indexes`, and two at one tile over the same leading fields are
 * refused here, and totals over another field than the range, or led by a
 * field no read of the source chooses, where the Slice binds the source.
 * @property join - Include record rows (default true). False requires a covering
 * index without Set fields so the unfiltered view still has one entry per row.
 * An index that carries the whole row is read without a join either way.
 */
export interface BindPagedIndexesOptions<N extends readonly string[], X extends readonly string[] = readonly []> {
    /** The indexes' names, each one the record declares, in the rail's order. */
    indexes: N;
    /** The record's totals a tile, by the names of its summaries with no key (#1732). */
    totals?: X;
    /** Include each entry's record row; true unless explicitly disabled. */
    join?: boolean;
}

/**
 * A record's indexes as a binding takes them: their declarations, looked up
 * by name in the record's own.
 *
 * @typeParam T - Record state type.
 * @typeParam I - The declarations, retaining their literal names and fields.
 * @internal
 */
export interface IndexedBinding<T extends EastType, I extends FieldIndexes<T>, X extends FieldIndexes<T> = readonly []> {
    /** The declarations, in the rail's order. */
    indexes: I;
    /** The record's totals a tile, its summaries with no key, in their order (#1732). */
    totals?: X;
    /** Include each entry's record row; true unless explicitly disabled. */
    join?: boolean;
}

/**
 * The type of a field-indexed record binding.
 * @typeParam T - Dict record type.
 * @typeParam I - Supplied field-index declarations: one common projection, or
 *   each the whole row or nothing (D29), beside any summary index's totals.
 *   Beside a nested series index (#1435), the projection is the record's row,
 *   each collection it declares empty, and its declaration is carried in the
 *   binding's nested part, never among the rail's indexes. Beside an entries
 *   index (#1522), it is the record's row, each Dict field the record files
 *   entry by entry empty, and the entries index carries its own entries.
 * @typeParam X - The record's totals a tile it lists (#1732): described
 *   beside the rail's indexes as summaries, and searched by their own keys.
 */
export type IndexedPagedValue<T extends EastType, I extends FieldIndexes<T>, X extends FieldIndexes<T> = readonly []> =
    T extends DictType<infer K extends EastType, infer R extends EastType>
        ? IndexedSource<K, R,
            [Extract<I[number], { nested: object } | { entries: object }>] extends [never] ? BindingProjection<ProjectedIndexes<I>["valueType"], R> : R,
            IndexFields<readonly (RailIndexes<I>[number] | X[number])[]>, IndexKeys<K, readonly (I[number] | X[number])[]>,
            NestedPart<NestedMarkerOf<I>, NestedNameOf<I>, NestedTileOf<I>, NestedSummaryOf<I>, NestedTotalsOf<I>>,
            MaintenanceOf<K, R, I>, CopiesOf<K, R, I>>
        : never;

/**
 * A binding's nested part's type (#1434, #1435): its nested series index's
 * name and its tile, each a struct whose one field is it; the periods it
 * keeps each node's totals at (its `summary`) and the record's totals at (its
 * `totals`), each a struct with a field a period, finest first; and how each
 * collection the index files is declared, as structure ({@link NestedMarker});
 * none where the binding lists none, its parts then the empty struct, as its
 * `summary` is where the index keeps no node's totals.
 *
 * @typeParam C - The collections' marker type
 * @typeParam I - The index's name, as a struct of one field
 * @typeParam T - Its tile, as a struct of one field
 * @typeParam U - The periods it keeps each node's totals at, as a struct of a field each, or the empty struct
 * @typeParam X - The periods it keeps the record's totals at, as a struct of a field each
 * @param collections - The collections' marker type
 * @param index - The index's name
 * @param tile - Its tile
 * @param summary - The periods it keeps each node's totals at
 * @param totals - The periods it keeps the record's totals at
 * @returns The part's type
 */
export function NestedPartType<C extends EastType, I extends EastType, T extends EastType, U extends EastType, X extends EastType>(
    collections: C, index: I, tile: T, summary: U, totals: X,
) {
    return OptionType(StructType({ index, tile, summary, totals, collections }));
}

/**
 * New platform contract for indexed record bindings. The previously released
 * paged calls and their return types remain unchanged. `NestedValue` is what
 * the listed nested series index's entries carry, as its definition declares
 * it (#1435), or Null where none is listed: the runtime reads its cells by it,
 * and the handle's type never names it. `Maintenance` is each listed nested
 * series and summary index's maintenance for one row (#1437), which the
 * handle carries, as it does the listed nested series index's fill of a page
 * (#1438). `Copies` is each listed series index's value function whose
 * entries are copies of its events (#1725), which the handle carries too, the
 * last argument.
 * @internal
 */
export const bindIndexedPagedPlatformFn = East.genericPlatform(
    "data_bind_indexed", ["K", "R", "P", "Indexes", "IK", "N", "NestedValue", "Maintenance", "Copies"],
    [TreePathType, "Indexes", "N", BooleanType, FunctionType([StringType, "K", "R"], ArrayType(StringType)), StringType, "Maintenance",
        OptionType(FunctionType([DictType("K", "R"), BlobType], DictType("K", "R"))), "Copies"],
    IndexedSourceType("K", "R", "P", "Indexes", "IK", "N", "Maintenance", "Copies"), { optional: true },
);

const descriptor = [TreePathType, "Indexes", "N", BooleanType] as const;
const arguments_ = ["K", "R", "P", "Indexes", "IK", "N", "NestedValue"] as const;

/** Serializable primitives backing the indexed handle; all reuse paged reads. @internal */
export const DataIndexedPrimitives = {
    page: East.genericPlatform("data_indexed_page", arguments_, [...descriptor, StringType, IntegerType, IntegerType],
        OptionType(ArrayType(IndexedEntryType("K", "R", "P", "IK"))), { optional: true }),
    seek: East.genericPlatform("data_indexed_seek", arguments_, [...descriptor, StringType, SeekQueryType], OptionType(SeekRangeType), { optional: true }),
    total: East.genericPlatform("data_indexed_total", arguments_, [...descriptor, StringType], OptionType(IntegerType), { optional: true }),
    revision: East.genericPlatform("data_indexed_revision", arguments_, descriptor, OptionType(StringType), { optional: true }),
    refresh: East.genericPlatform("data_indexed_refresh", arguments_, [...descriptor, OptionType(StringType)], NullType, { optional: true }),
};

/**
 * Whether a series index's entries carry a copy of each event — what its `value` gives of the row (#1725) — in the
 * row's place.
 *
 * @param index - The index
 * @returns Whether it carries copies
 */
function carriesCopy(index: RecordIndexDef): boolean {
    return index.series?.carries === "value";
}

/**
 * The projection a binding's entries carry (D29): the one every listed index
 * carries; or, where they differ, Null, each index then carrying the whole row
 * — as an area or a series index does, read without a join — or nothing. A
 * summary index's totals are its own, and count for neither (#1039), as a
 * series index's copies of its events are, one declared with a `value`
 * (#1725).
 *
 * @param indexes - The listed indexes
 * @returns The binding's projection type
 * @throws {Error} When the indexes carry different projections and one carries
 *   neither the whole row, as an area or a series index does, nor nothing, naming it
 */
function bindingProjection(indexes: FieldIndexes<EastType>): EastType {
    const projected = indexes.filter(index => index.summary === undefined && !carriesCopy(index));
    if (projected.length === 0) return NullType;
    const first = projected[0]!.valueType;
    if (projected.every(index => isTypeEqual(index.valueType, first))) return first;
    for (const index of projected) {
        const carriesTheRow = index.area !== undefined || index.series !== undefined;
        if (!carriesTheRow && !isTypeEqual(index.valueType, NullType)) {
            throw new Error(
                `Data.bindPaged: '${index.name}' carries ${printType(index.valueType)} beside indexes that carry another projection — ` +
                `the indexes a binding lists carry one projection, or each the whole row, as an area or a series index does, or nothing`,
            );
        }
    }
    return NullType;
}

/**
 * Validate and assemble the indexed source. Query planning and read behavior
 * belong to the runtime, not this authoring adapter.
 * @param record - Owning Dict record.
 * @param options - Index declarations, the record's totals a tile (#1732), and whether to join record rows.
 * @returns A typed indexed source over this record.
 * @throws {Error} Naming the index and what to write, for what {@link BindPagedIndexesOptions} refuses
 * @internal
 */
export function bindDataIndexed<T extends EastType, const I extends FieldIndexes<T>, const X extends FieldIndexes<T> = readonly []>(
    record: RecordDef<T>, options: IndexedBinding<T, I, X>,
): IndexedPagedValue<T, I, X> {
    const type = record.type;
    if (type.type !== "Dict" || type.value.type !== "Struct") {
        throw new Error("Data.bindPaged with indexes requires a Dict record with Struct rows");
    }
    if (options.indexes.length === 0) throw new Error("Data.bindPaged: indexes must list at least one field index");
    const totals: FieldIndexes<EastType> = options.totals ?? [];
    for (const index of [...options.indexes, ...totals]) {
        if (index.record.name !== record.name || !isSubtype(index.record.type, type) || !isSubtype(type, index.record.type)) {
            throw new Error(`Data.bindPaged: index '${index.name}' belongs to a different record`);
        }
    }
    // The record's totals a tile (#1732): its summaries with no key, which a horizon reads and nothing reads rows through,
    // named apart in `totals` — never among the indexes rows are read through.
    for (const index of options.indexes) {
        if (index.summary !== undefined && index.summary.key === undefined) {
            throw new Error(`Data.bindPaged: '${index.name}' keeps the record's totals a ${index.summary.tile}, which nothing reads rows through — list it in totals`);
        }
    }
    for (const index of totals) {
        if (index.summary === undefined || index.summary.key !== undefined) {
            const is = index.summary === undefined ? "is no summary" : `is a summary by '${index.summary.key}'`;
            throw new Error(`Data.bindPaged: '${index.name}' is listed in totals, and ${is} — the record's totals a tile are a summary with no key: ` +
                "index.totals({ from, to, tile })");
        }
    }
    // Beside a record's nested series index, its other indexes carry each row without its collections (#1434, #1435);
    // beside its entries indexes, with the Dict fields they file emptied (#1521, #1522).
    const nested = listedNested(record, options);
    const entries = listedEntries(record, options);
    const rail = options.indexes.filter((index) => index.nested === undefined);
    const names = new Set<string>();
    // Each index's metadata, listed in the rail's order: every struct built here is a list of its fields, as an object
    // would list a field named like an integer first (#1574)
    const fields: (readonly [string, StructType])[] = [];
    const metadata: Record<string, { fields: Record<string, unknown>; kind: variant<string, unknown>; key?: variant<string, null>; copy?: readonly never[] }> = {};
    const keyTypes: Record<string, EastType> = { primary: type.key };
    const projection = nested === undefined && entries.length === 0 ? bindingProjection(options.indexes) : type.value;
    let singleEntryIndex = false;
    // The rail's indexes in their order, then the record's totals in theirs: each described as the binding's runtime reads it.
    for (const index of [...rail, ...totals]) {
        // An entries index is led by the Dict field it files, whatever its key's type (#1522).
        const computed = index.on === undefined && index.entries === undefined;
        if (computed && index.keyType.type === "Struct" && Object.keys(index.keyType.fields).length === 0) {
            throw new Error(`Data.bindPaged: computed index '${index.name}' needs at least one key field for Slice`);
        }
        if (computed && index.multi && index.keyType.type === "Struct" && Object.keys(index.keyType.fields).length !== 1) {
            throw new Error(`Data.bindPaged: computed keys index '${index.name}' needs one named field for Slice so exact membership cannot duplicate records; use { index } for an arbitrary compound fan-out`);
        }
        // A generated index may be led by no field: its key's `on` is then empty (#1432).
        const generated = index.interval !== undefined || index.area !== undefined || index.series !== undefined || index.summary !== undefined;
        if (!generated && index.entries === undefined && index.on?.length === 0) throw new Error(`Data.bindPaged: index '${index.name}' needs at least one field`);
        if (names.has(index.name)) throw new Error(`Data.bindPaged: repeated index '${index.name}'`);
        names.add(index.name);
        // An index's metadata (#1432): the row fields it is led by, and its
        // kind's one case — `plain`, or a generated index's, a struct naming
        // the kind's own parts by role: an interval's start and end, an area
        // index's box and its cell, a series or a summary index's key, times
        // and tile (#1039), a series index in time order's order (#1710), and
        // one's whose entries carry a copy of each event (#1725); an entries
        // index's `entries`, its field its Dict field (#1522); and the
        // record's totals, a summary's kind marked as theirs, naming no key
        // (#1732). Slice.bindRecord reads them back; e3's parts are never a
        // field's name. A series index's copy is carried beside them too, as an
        // empty Array of it, so the page's runtime reads its entries at the
        // copy's type.
        const tiling = index.series ?? index.summary;
        // A series index files by its key; a summary with none keeps the record's totals.
        const key = index.series?.key ?? index.summary?.key;
        const copy = carriesCopy(index);
        const [kind, parts]: [string, readonly string[] | undefined] = index.entries !== undefined ? ["entries", undefined] : index.interval !== undefined
            ? ["interval", intervalMarkerFields({ from: index.interval.from, to: index.interval.to })]
            : index.area !== undefined
                ? ["area", areaMarkerFields({ x: index.area.x, y: index.area.y,
                    ...(index.area.width !== undefined && index.area.height !== undefined && { width: index.area.width, height: index.area.height }),
                    centre: index.area.at === "centre", cell: index.area.cell })]
                : tiling !== undefined
                    ? (key === undefined
                        ? ["summary", totalsMarkerFields({ from: tiling.from, to: tiling.to, tile: tiling.tile })]
                        : [index.summary !== undefined ? "summary" : "series",
                            tileMarkerFields({ key, from: tiling.from, to: tiling.to, tile: tiling.tile, summary: index.summary !== undefined,
                                order: index.series?.order ?? "key", copy })])
                    : ["plain", undefined];
        const kindType = VariantType({ [kind]: parts === undefined ? NullType : StructType(parts.map(name => [name, NullType] as const)) });
        const kindValue = variant(kind, parts === undefined ? null : Object.fromEntries(parts.map(name => [name, null])));
        if (index.entries !== undefined) {
            // The Dict field it files, a Set marker of the Dict's key type: its keys are the rail's values, picked as a Set's elements are.
            const field = index.entries.field;
            fields.push([index.name, StructType({ fields: StructType([[field, SetType(index.keyType)]]), kind: kindType })]);
            metadata[index.name] = { fields: { [field]: new Set() }, kind: kindValue };
        } else if (computed) {
            // A computed key's fields, as its function gives them: a struct key supplies its own, each a field of the
            // rail; any other key is one value, the rail's field named as the index is. Which it is, is stated beside
            // them (`key`) — nothing else declares it, and no reader works it out from the key's type. An index declared
            // on its rows' fields states none: its listed fields say it, one field's value itself or a struct of several.
            const supplied = index.keyType.type === "Struct" ? Object.entries(index.keyType.fields as Record<string, EastType>) : undefined;
            const entries = supplied ?? [[index.name, index.keyType] as const];
            const made = supplied !== undefined ? "struct" : "value";
            fields.push([index.name, StructType({ fields: StructType(entries.map(([field, type]): readonly [string, EastType] =>
                [field, index.multi ? SetType(type) : ArrayType(type)])), kind: kindType, key: VariantType({ [made]: NullType }) })]);
            metadata[index.name] = {
                fields: Object.fromEntries(entries.map(([field]) => [field, index.multi ? new Set() : []])), kind: kindValue, key: variant(made, null),
            };
        } else {
            const led = StructType(index.on!.map(field => [field, NullType] as const));
            fields.push([index.name, StructType([["fields", led], ["kind", kindType], ...(copy ? [["copy", ArrayType(index.valueType)] as const] : [])])]);
            metadata[index.name] = { fields: Object.fromEntries(index.on!.map(field => [field, null])), kind: kindValue, ...(copy && { copy: [] }) };
        }
        keyTypes[index.name] = index.keyType;
        // The record's totals page no row: only an index rows are read through can hold each once.
        if (!totals.includes(index)) singleEntryIndex ||= !index.multi;
    }
    // Two of the record's totals at one tile over the same leading fields are one (#1732): each is a narrowing's of its fields.
    const totalsAt = new Map<string, string>();
    for (const index of totals) {
        const tile = index.summary!.tile;
        const at = [tile, ...[...(index.on ?? [])].sort()].join("\u0000");
        const was = totalsAt.get(at);
        if (was !== undefined) {
            throw new Error(`Data.bindPaged: '${was}' and '${index.name}' are each the record's totals a ${tile} over the same leading fields — list one`);
        }
        totalsAt.set(at, index.name);
    }
    if (nested !== undefined) keyTypes[nested.name] = nested.keyType;
    const joined = nested === undefined && options.join !== false;
    if (!joined && !singleEntryIndex) {
        if (nested !== undefined) {
            throw new Error(`Data.bindPaged: '${nested.name}' is listed, and no index listed beside it pages the rows of '${record.name}' — a page reads each ` +
                `row through an index carrying it without its collections: list one, index.on([field, …]) among the record's indexes`);
        }
        throw new Error("Data.bindPaged with join: false needs an index without Set fields for its unfiltered view; add a one-entry-per-row field index or use join: true");
    }
    const indexFields = StructType(fields);
    // The nested index's part (#1435): its declaration as structure, its tile, and the periods it keeps each node's
    // totals and the record's totals at, each finest first, as its definition lists them.
    const declared = nested?.nested;
    const marker = declared === undefined ? { type: StructType({}), value: {} } : nestedMarker(declared.declaration);
    const each = (names: readonly string[]) => markerStruct(names.map((name) => [name, LEAF] as const));
    const index = each(nested === undefined ? [] : [nested.name]);
    const tile = each(declared === undefined ? [] : [declared.tile]);
    const summary = each(declared?.summary ?? []);
    const kept = each(declared?.totals ?? []);
    const nestedType = NestedPartType(marker.type, index.type, tile.type, summary.type, kept.type);
    const nestedValue = declared === undefined ? none
        : some({ index: index.value, tile: tile.value, summary: summary.value, totals: kept.value, collections: marker.value });
    // Each listed nested series and summary index's maintenance for one row (#1437): e3's own, the function its commit
    // runs, so a page previews a drafted row's Save with it. A reader of the record's other indexes reads them as saved.
    const maintained = options.indexes
        .filter((index) => index.nested !== undefined || index.summary !== undefined)
        .map((index) => [index.name, indexMaintenance(record, builtIndex(record, index))] as const);
    const maintenanceType = OptionType(StructType(maintained.map(([name, maintain]): readonly [string, EastType] =>
        [name, Expr.type(maintain as unknown as Expr) as EastType])));
    // Each listed series index's value function whose entries are copies of its events (#1725): what the index holds of
    // a row, which a page makes of a drafted row to draw it as the index will hold it once saved. A copy index declares one.
    const copied = rail.filter(carriesCopy).map((index) => [index.name, index.valueFn as unknown as ExprType<FunctionType<[EastType, EastType], EastType>>] as const);
    const copiesType = OptionType(StructType(copied.map(([name, copy]): readonly [string, EastType] => [name, Expr.type(copy as unknown as Expr) as EastType])));
    // The listed nested series index's fill of a page (#1438): its lean rows filled with the entries read of it, by e3's own program.
    const fillType = OptionType(FunctionType([DictType(type.key, type.value), BlobType], DictType(type.key, type.value)));
    const rowPatchType = East.patchesFor(type.value).patchType;
    const keyFunctionsType = DictType(StringType, FunctionType([type.key, type.value], ArrayType(StringType)));
    // Built in a block of its own, which holds each index's maintenance once: a Save reads the keys a nested series or a
    // summary index files a row under through it, rather than through the index's own key function written out again.
    return Expr.block(($) => {
        const held = new Map(maintained.map(([name, maintain]) => [name, $.const(maintain)] as const));
        // Reuse the SDK's exact maintained-key functions. A Save checks individual
        // primary identities with indexed seeks; it never scans a narrowed run.
        const keyFunctions = new Map(options.indexes.map(index => {
            const maintain = held.get(index.name);
            const keys = East.function([type.key, type.value], ArrayType(StringType), ($2, key, row) => {
                if (maintain !== undefined) {
                    // A summary's maintenance moves a row's contributions (#1039), a nested series index's its entries (#1434):
                    // a row come gives an `add` or an `insert` under each key it files under.
                    const ops = $2.const(maintain(key, East.value(none, OptionType(type.value)), East.value(some(row), OptionType(type.value)),
                        East.value(none, OptionType(rowPatchType))) as unknown as ExprType<DictType<StructType<{ ik: EastType; k: EastType }>, EastType>>);
                    return ops.keys().toArray((_$3, entry) => East.print(entry.ik));
                }
                if (index.entries !== undefined) {
                    // An entries index files a row under each key of its Dict field (#1522): its key function is the row's entries.
                    const fn = $2.const(index.keyFn as ExprType<FunctionType<[typeof type.key, typeof type.value], DictType<EastType, EastType>>>);
                    return fn(key, row).keys().toArray((_$3, ik) => East.print(ik));
                }
                if (index.multi) {
                    const fn = $2.const(index.keyFn as ExprType<FunctionType<[typeof type.key, typeof type.value], SetType<EastType>>>);
                    return fn(key, row).toArray((_$3, ik) => East.print(ik));
                }
                const fn = $2.const(index.keyFn as ExprType<FunctionType<[typeof type.key, typeof type.value], EastType>>);
                return East.value([East.print(fn(key, row))], ArrayType(StringType));
            });
            return [index.name, keys] as const;
        }));
        const keys = $.const(keyFunctions, keyFunctionsType);
        const entryKeys = East.function([StringType, type.key, type.value], ArrayType(StringType), (_$2, name, key, row) => keys.get(name)(key, row));
        return bindIndexedPagedPlatformFn(
            [type.key, type.value, projection, indexFields, VariantType(keyTypes), nestedType, nested?.valueType ?? NullType, maintenanceType, copiesType],
            East.value(record.path, TreePathType), East.value(metadata, indexFields), East.value(nestedValue, nestedType), joined, entryKeys, record.name,
            East.value(held.size === 0 ? none : some(Object.fromEntries(held)), maintenanceType),
            East.value(nested === undefined ? none : some(nestedPageFill(type.key, type.value, nested)), fillType),
            East.value(copied.length === 0 ? none : some(Object.fromEntries(copied)), copiesType),
        );
    }) as unknown as IndexedPagedValue<T, I, X>;
}

/**
 * The nested series index a binding lists (#1435), where its record has one.
 * Beside it, each of the record's other indexes carries the row without its
 * collections (e3's `builtIndex`), but one with a value of its own, which
 * carries its own and may be bound apart. Refused, in its words: an index
 * carrying the lean row listed without it, and beside it `join: true` or an
 * index carrying a value of its own.
 *
 * @param record - The record bound
 * @param options - The binding's indexes and join
 * @returns The nested series index listed; `undefined` where none is, the record declaring none, or every index listed carrying its own
 * @throws {Error} Naming the index, the record and what to write
 */
function listedNested(record: RecordDef<EastType>, options: { readonly indexes: FieldIndexes<EastType>; readonly join?: boolean }): RecordIndexDef | undefined {
    const declared = Object.values(record.indexes).find((index) => index.nested !== undefined);
    if (declared === undefined) return undefined;
    // e3 builds an index as declared where it carries its own — a value of its own, a summary's totals, the nested
    // index's entries — and otherwise to carry the lean row.
    const lean = (index: RecordIndexDef) => builtIndex(record, index) !== index;
    const nestedListed = options.indexes.filter((index) => index.nested !== undefined);
    if (nestedListed.length > 1) throw new Error(`Data.bindPaged: repeated index '${nestedListed[1]!.name}'`);
    const listed = nestedListed[0];
    if (listed === undefined) {
        const carrying = options.indexes.find(lean);
        if (carrying === undefined) return undefined;
        throw new Error(`Data.bindPaged: record '${record.name}' has a nested series index, '${declared.name}', and '${carrying.name}' carries ` +
            `each row without the collections it declares — list '${declared.name}' beside it`);
    }
    if (options.join === true) {
        throw new Error(`Data.bindPaged: '${listed.name}' is listed, so the other indexes carry each row without its collections and a page joins ` +
            "none — leave join out: a join would read each row whole");
    }
    const valued = options.indexes.find((index) => index.nested === undefined && index.summary === undefined && !lean(index));
    if (valued !== undefined) {
        throw new Error(`Data.bindPaged: '${valued.name}' carries a value of its own beside '${listed.name}', whose record's other indexes carry each ` +
            "row without its collections — leave its value out, or bind it apart");
    }
    return listed;
}

/**
 * The entries indexes a binding lists (#1522), where its record files any of
 * its Dict fields entry by entry (#1521). Beside them, each of the record's
 * other indexes that carries nothing or the row carries the lean row instead,
 * every field the record files so emptied (e3's `builtIndex`), and is read
 * without a join; each entries index carries its own entries. Refused, in its
 * words: an index carrying the lean row listed without an entries index of
 * the record, and beside one an index carrying a value of its own.
 *
 * @param record - The record bound
 * @param options - The binding's indexes
 * @returns The entries indexes listed; none where the record files no Dict field so, or the binding lists none of its indexes that carry the lean row
 * @throws {Error} Naming the index, the record and what to write
 */
function listedEntries(record: RecordDef<EastType>, options: { readonly indexes: FieldIndexes<EastType> }): readonly RecordIndexDef[] {
    const declared = Object.values(record.indexes).filter((index) => index.entries !== undefined);
    if (declared.length === 0) return [];
    // e3 builds an index as declared where it carries its own — a value of its own, a summary's totals, its entries — and
    // otherwise to carry the lean row.
    const lean = (index: RecordIndexDef) => builtIndex(record, index) !== index;
    const listed = options.indexes.filter((index) => index.entries !== undefined);
    if (listed.length === 0) {
        const carrying = options.indexes.find(lean);
        if (carrying === undefined) return [];
        throw new Error(`Data.bindPaged: record '${record.name}' files ${declared.map((index) => `'${index.entries!.field}'`).join(", ")} entry by entry, ` +
            `and '${carrying.name}' carries each row with ${declared.length === 1 ? "that field" : "those fields"} emptied — list '${declared[0]!.name}' beside it`);
    }
    const valued = options.indexes.find((index) => index.entries === undefined && index.summary === undefined && !lean(index));
    if (valued !== undefined) {
        throw new Error(`Data.bindPaged: '${valued.name}' carries a value of its own beside '${listed[0]!.name}', whose record's other indexes carry ` +
            "each row with its entries emptied — leave its value out, or bind it apart");
    }
    return listed;
}

/**
 * A nested series index's fill of a page (#1438): `(Dict<K, R>, Blob) → Dict<K,
 * R>`, the Blob a beast2 Array of the index's entries, `{ ik, value }`; each
 * lean row filled with the items read of it, by e3's own program
 * (`nested.fill`).
 *
 * @param keyType - The record's key type
 * @param rowType - The record's row type
 * @param index - Its nested series index
 * @returns The fill
 */
function nestedPageFill(keyType: EastType, rowType: EastType, index: RecordIndexDef) {
    const entry = StructType({ ik: index.keyType, value: index.valueType });
    const rows = DictType(keyType, rowType);
    const fillRow = index.nested!.fill as unknown as ExprType<FunctionType<[EastType, EastType, ArrayType<typeof entry>], EastType>>;
    return East.function([rows, BlobType], rows, ($, page, items) => {
        const fill = $.const(fillRow);
        const read = $.let(items.decodeBeast(ArrayType(entry), "v2"));
        const byRow = $.let(read.groupToArrays((_$, filed) => East.field(East.field(filed, "ik"), "row", keyType)));
        return page.map((_$, row, key) => fill(key, row, byRow.get(key, () => East.value([], ArrayType(entry)))));
    });
}

/** A declaration's marker as data (#1435): its East type, and its value. */
interface Marker {
    readonly type: EastType;
    readonly value: Readonly<Record<string, unknown>> | null;
}

/** A marker of no value: a leaf of the structure. */
const LEAF: Marker = { type: NullType, value: null };

/** A struct of markers, each by its name. */
function markerStruct(parts: readonly (readonly [string, Marker])[]): Marker {
    return { type: StructType(parts.map(([name, part]) => [name, part.type] as const)), value: Object.fromEntries(parts.map(([name, part]) => [name, part.value])) };
}

/**
 * A nested series index's collections as a binding carries them
 * ({@link NestedMarker}), from the declaration the definition holds: each
 * collection by its field, what it holds, its times and its rollups as
 * structure.
 *
 * @param declaration - The definition's declaration (e3-types' `RecordNestedDeclType`)
 * @returns The marker's type and value
 */
function nestedMarker(declaration: RecordNestedDecl): Marker {
    return markerStruct([...declaration].map(([field, declared]) => [field, collectionMarker(declared)] as const));
}

/** One collection's declaration as a binding carries it ({@link CollectionMarker}). */
function collectionMarker(declared: RecordNestedDecl extends ReadonlyMap<string, infer D> ? D : never): Marker {
    const named = (field: string) => markerStruct([[field, LEAF]]);
    switch (declared.type) {
        case "items": {
            const { times, rollup } = declared.value;
            const parts: (readonly [string, Marker])[] = times.type === "span"
                ? [["from", named(times.value.from)], ["to", named(times.value.to)]]
                : [["at", named(times.value)]];
            if (rollup) parts.push(["rollup", LEAF]);
            return markerStruct([["items", markerStruct(parts)]]);
        }
        case "values": {
            // Each fold a struct of its aggregates, in the order declared.
            const folds = new Map<string, string[]>();
            for (const { fold, aggregate } of declared.value.rollups) folds.set(fold.type, [...(folds.get(fold.type) ?? []), aggregate.type]);
            return markerStruct([["values", folds.size === 0 ? LEAF : markerStruct([["rollup",
                markerStruct([...folds].map(([fold, aggregates]) => [fold, markerStruct(aggregates.map((aggregate) => [aggregate, LEAF] as const))] as const))]])]]);
        }
        case "rows":
            return markerStruct([["rows", nestedMarker(declared.value)]]);
        case "recursive":
            return markerStruct([["recursive", LEAF]]);
    }
}
