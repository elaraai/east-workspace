/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Plan series (#822) — the row recipes of a `data` + `series` canvas.
 *
 * A canvas is its `data` (keyed entries) plus a list of series. Each series
 * says which entries it takes (`match`), what kind of row each becomes, and
 * how to read that row's content from the entry; several series over one
 * source give each entry several rows. The top-level list IS the layout: each
 * series contributes its rows in declared order, as BLOCKS kept apart
 * (`PlanBlockType`, #823) — a data series one block of its entries' rows (an
 * ordered stream, `Array<PlanRow>`), which a paged canvas pages on its own; a
 * section its header's fixed block, then its members' blocks; hand-built rows
 * a fixed block.
 *
 * Hierarchy comes only from the data's own nesting. Every data series takes
 * `children`: a bare accessor returns more of THIS series' entries (to any
 * depth — a `RecursiveType` entry), and `Plan.children(of, [series…])` steps
 * down to a child collection of another type, laid out like a top-level list.
 * `Plan.series.section` puts a titled block over series, `Plan.series.views`
 * gives each entry one adjacent row per member series, and `Plan.series.rows`
 * places hand-built rows.
 *
 * Every row has a typed id — `{ series, path }`, the path the entry keys that
 * lead to it — and every series is a REAL EAST VALUE (the `DataBindHandleType`
 * pattern): its `derive` is a reified East function from the source to its
 * rows, so a series list can be bound and stored. Each
 * builder also records how to BUILD the series for any collection type, which
 * is what lets a step-down compile its child series for the child collection's
 * type, the root compile them for a source keyed by any type, and the root
 * refuse two series sharing a key.
 *
 * @packageDocumentation
 */

import {
    type BlockBuilder,
    type EastType,
    type ExpandOnce,
    type ExprType,
    type ImmutableType,
    type RecursiveExpr,
    type RecursiveType,
    type SubtypeExprOrValue,
    East,
    Expr,
    ArrayType,
    BlobType,
    BooleanType,
    DateTimeType,
    DictType,
    EastTypeType,
    FloatType,
    FunctionType,
    IntegerType,
    NullType,
    OptionType,
    RefType,
    SetType,
    StringType,
    StructType,
    VariantType,
    isImmutableType,
    isTypeEqual,
    isVariant,
    printFor,
    printTypeSummary,
    toEastTypeValue,
    variant,
    some,
    none,
} from "@elaraai/east";

import { IconType, StatusValueType, type StatusValueLiteral } from "@elaraai/east-ui";
import { TableAggregateType, TickFormatType, reifyAccessor, resolveTag, type TableAggregateLiteral } from "@elaraai/east-ui/internal";
import {
    PlanAggregateType,
    type PlanAggregateLiteral,
    PlanExpandType,
    PlanGroupSummaryType,
    PlanHeatCellsType,
    PlanLaneType,
    PlanBucketEventType,
    PlanCellMarkerType,
    PlanChipType,
    PlanEventMarkType,
    PlanRunType,
    PlanDecisionMarkType,
    PlanPortType,
    PlanRollupType,
    type PlanRollupLiteral,
    PlanRowIdType,
    PlanRowKindType,
    PlanRowType,
    PlanRowsCollectionType,
    PlanBlockType,
    PlanBlocksType,
    PlanGestureType,
    PlanDropType,
    PlanInstantType,
    type PlanBlocksValue,
    type PlanTableSeriesType,
    type PlanTableSplitType,
    type PlanTableSplitLiteral,
    type PlanTableEmphasisType,
    type PlanTableEmphasisLiteral,
    type PlanRowsValue,
    type PlanAxisKindLiteral,
    type PlanKinded,
    type PlanElementsInput,
    type PlanHeatCellsInput,
    type PlanTableCellsInput,
    PlanFoldType,
    type PlanFoldLiteral,
} from "./types.js";
import {
    PLAN_LOOKS,
    resolveIcon,
    resolveInstant,
    type PlanLookKind,
    type PlanIconInput,
    type PlanHeatScaleInput,
    type PlanRunLook,
    type PlanDecisionLook,
    type PlanPortLook,
    type PlanBucketEventLook,
    type PlanCellMarkerLook,
    type PlanChipLook,
    type PlanEventMarkLook,
} from "./builders.js";
import {
    PlanReadsBrand,
    PlanUseBrand,
    planReadOf,
    planUseOf,
    type PlanReadSpec,
    type PlanItemsReadSpec,
    type PlanCellKind,
    type PlanValuesEdit,
    type PlanValuesReadSpec,
    type PlanValuesUseSpec,
    type PlanItemsInput,
    type PlanValuesInput,
    type PlanValuesUse,
    type PlanSpanTimes,
    type PlanPointTimes,
    type PlanTreeField,
    type PlanChildField,
    type PlanCollectionItem,
} from "./reads.js";
import { planRow, planGutter, normalizeRows, REBASE_ROWS, type PlanRowsInput, type PlanGutterFields } from "./assemble.js";
import { caseValueOf, holdsCase, variantCasesIn } from "../utils/cases.js";
import {
    spanKind,
    bucketsKind,
    chartKind,
    heatKind,
    tableKind,
    cardsKind,
    eventsKind,
    groupKind,
    groupSummary,
    type PlanChartLayerInput,
    type PlanChartAxisInput,
    type PlanChartParts,
} from "./factories.js";
import { keyText, optionOf, typeText } from "../schedule/window.js";
import { PlanFoldsType, PlanRefillType, PlanWalkType } from "./nested-read.js";
import {
    PLAN_TREE_LANE_PAGE_SIZE,
    REWRITE_NODE_ROWS,
    type PlanTreeFacetConfig,
    type PlanTreeHierarchyLevelConfig,
    type PlanTreeLandingChildConfig,
    type PlanTreeSpecMeta,
} from "./tree-read.js";

// ============================================================================
// The series type — a constructor, instantiated per row type
// ============================================================================

/**
 * The item a move to another row carries between its two writes (#825) — its
 * bytes, from the source row's write, which takes it out of its list, to the
 * target row's, which puts it into its own; `none` while nothing is in
 * transit. The canvas threads ONE through every row a gesture writes, in
 * order, and an item still carried at the end is a move that landed nowhere.
 *
 * @internal
 */
export const PlanCarriedType = RefType(OptionType(BlobType));
export type PlanCarriedType = typeof PlanCarriedType;

/** The arms a series value takes — its kind, which the series library shows. */
export type PlanSeriesArm =
    | "span" | "buckets" | "chart" | "heat" | "table" | "cards" | "events"
    | "group" | "section" | "views" | "rows" | "resources" | "kinds" | "tree";

/**
 * The Plan series type CONSTRUCTOR — given the entry type (and the entries'
 * key type, `String` by default) it returns the concrete variant type of one
 * series value (the `DataBindHandleType` precedent: the entry type lives
 * structurally in each arm's `derive` signature, so a series built for one
 * entry type is a compile error against data of another).
 *
 * @remarks
 * Every arm carries the series' identity and `derive: Fn(Dict<K, R>) →
 * Array<PlanBlock>` — the blocks the series contributes (#823: a data series'
 * one block of its entries' rows, each followed by its subtree; a section's
 * header block, then its members'), reified once by its builder. The arm is
 * the series' kind, which is all the series library reads beyond the identity.
 *
 * It carries its writer too (#880), `write: Fn(R, K, RowId, Gesture,
 * Ref<Option<Blob>>) → Option<R>` — a gesture on one of its rows written into
 * the entry the row came from, through the fields the series declares
 * (`edit`), at whatever depth the row sits; `none` when no
 * series in its tree takes the gesture on that row. The `Ref` is the item a
 * move to another row carries (#825): the source row's write takes the item
 * out of its list into it, as bytes, and the target row's write puts it into
 * its own list — the two rows may be different series' and different
 * entries'. A series list may be an East value (a bound or stored list), so the
 * writer travels with the series rather than being rebuilt by the canvas.
 *
 * @param r - The entry type value
 * @param k - The entries' key type (default `StringType`)
 * @returns The concrete `VariantType` of a series over entries of `r` keyed by `k`
 */
const seriesShape = (r: EastType, k: EastType = StringType) => {
    const arm = StructType({
        key:      StringType,
        title:    StringType,
        subtitle: OptionType(StringType),
        icon:     OptionType(IconType),
        derive:   FunctionType([DictType(k, r)], PlanBlocksType),
        write:    FunctionType([r, k, PlanRowIdType, PlanGestureType, PlanCarriedType], OptionType(r)),
    });
    return VariantType({
        span: arm, buckets: arm, chart: arm, heat: arm, table: arm, cards: arm, events: arm,
        group: arm, section: arm, views: arm, rows: arm, resources: arm, kinds: arm, tree: arm,
    });
};

/** The one TS-face series shape (the entry type erased). */
type PlanSeriesShape = ReturnType<typeof seriesShape>;

/**
 * The Plan series type constructor — `Plan.Types.Series(RowType)` for a list
 * of series over `Dict<String, RowType>` entries, `Plan.Types.Series(RowType,
 * IntegerType)` over `Dict<Integer, RowType>`.
 */
export const PlanSeriesType: (r: EastType, k?: EastType) => PlanSeriesShape = seriesShape;

/**
 * One series value — the `BoundValue` alias pattern applied to
 * {@link PlanSeriesType}. The TS face is deliberately ERASED of the entry
 * type (the `PlanRowsValue` convention): `SubtypeExprOrValue` maps function
 * inputs invariantly, so an entry-typed face could never assign through
 * `$.const` / props; type safety lives in the builder CONFIGS (accessors
 * checked against `R`) and in the East runtime.
 *
 * What the face DOES carry is the phantom axis kind ({@link PlanKinded}): a
 * builder brands its series with the kind its elements' instants ride, and
 * the root refuses a series whose kind is not its axis's at compile time.
 * `never` (the default) is the erased brand.
 *
 * It carries what the series reads too (#1436, {@link PlanReadsBrand}): each
 * collection its named reads name, and how each is read — what a paged
 * source's index holds it to (#1435). `unknown` (the default) reads nothing
 * by name.
 *
 * @typeParam K - The axis kind(s) the series' instants ride
 * @typeParam U - What the series reads
 */
export type PlanSeriesValue<K extends PlanAxisKindLiteral = never, U = unknown> = PlanKinded<ExprType<PlanSeriesShape>, K> & { readonly [PlanReadsBrand]?: U };

/**
 * The `series` prop's input — a TS array of series values (the common case)
 * or an East expression of the series array (a `$.const`-bound list, a
 * stored list). The array form checks each series' kind against `K`
 * (the root's axis kind) and its keys at build time; an East expression is
 * kind-erased, and a repeated key there renders as row diagnostics.
 *
 * @typeParam K - The axis kind(s) the list must lie within (default: every kind)
 */
export type PlanSeriesInput<K extends PlanAxisKindLiteral = PlanAxisKindLiteral> =
    | PlanSeriesValue<K>[]
    | ExprType<ArrayType<PlanSeriesShape>>;

// ============================================================================
// Accessors — over one entry's value, its key, and the path above it
// ============================================================================

/**
 * An entry as an accessor receives it — the entry itself, or a recursive
 * entry's NODE: a `RecursiveType` entry arrives unwrapped, so an accessor reads
 * its fields directly (`(a) => a.name`, `(a) => a.children`) at every depth.
 *
 * @typeParam R - The entry type
 */
export type PlanEntryExpr<R extends EastType> =
    R extends RecursiveType<infer U> ? ExprType<ExpandOnce<U, R>> : ExprType<R>;

/**
 * An accessor over one data ENTRY — its value, its key, and the path above it.
 *
 * @remarks
 * The key is passed because the source is a keyed collection and a keyed
 * dataset does not repeat its key inside the value: `label: (_r, k) => k` is
 * the normal spelling. Its type is the collection's: the source's key type at
 * the top (`keyType`, `String` by default), a `Dict` child's key type, or an
 * `Array` child's `Integer` index. Single-parameter accessors keep working —
 * TS lets a callback ignore trailing arguments. A recursive entry arrives as
 * its node ({@link PlanEntryExpr}).
 *
 * After the key comes the path above the entry (#1831): the keys of the
 * entries its row is nested under, outermost first, each as text — a String
 * key as it is, any other as East prints it. At the top of the canvas it is
 * empty. Beneath a step-down (`Plan.children(field, …)`) it holds the parent's
 * key and every key above that — a hall's line is handed `[hall]`, the line's
 * press `[hall, line]` — and in a tree (`children: field`) the keys of the
 * entry's ancestors too. A `views`, a `section` and a `kinds` block add no
 * key, and a resource's own `series` are handed the resource's path; a
 * resource or a kinds case whose own row is not drawn (`row: false`) still
 * stands in the path of the rows beneath it. It is the row's id's path, the
 * entry's own key left off, so a draft's row and an edit's `create` are handed
 * the path the canvas's row is. `collapsed: (_line, _id, above) =>
 * above.get(0n).notEqual("north")` opens the lines of one hall alone.
 *
 * Only an accessor that declares a parameter for the path is handed it, and
 * one that declares none is called with exactly the arguments it was called
 * with before, so a series none of whose accessors declares one is built as
 * it was. An East function (`East.function`) declares its inputs; any other
 * function the parameters JavaScript counts, so `(...args)`, and a path
 * parameter after one with a default, are handed none. `Plan.children.of` is not this: it computes a step-down's
 * child rows from their parent, which puts the parent's data into them, but
 * those rows are read with their parent, never through the rows' nested series
 * index, so e3 keeps no rollup of them, and they are read only. The path leaves
 * the record's own child rows as they are and tells their accessors where they
 * sit: it names the entries above, and holds none of their fields.
 *
 * In a series that names one case of a variant field of its rows
 * (`case: [field, tag]`, #1541), every accessor is handed that case's value
 * after the row and its key, and the path after that: `(row, key, value, above)`.
 *
 * @typeParam R - The entry type
 * @typeParam T - The accessor's East result type
 * @typeParam KT - The entries' key type
 * @typeParam CV - The value of the case the series names; none for a series that names no case
 */
export type PlanAccessor<R extends EastType, T extends EastType, KT extends EastType = StringType, CV extends EastType = never> =
    [CV] extends [never]
        ? (row: PlanEntryExpr<R>, key: ExprType<KT>, above: ExprType<ArrayType<StringType>>) => SubtypeExprOrValue<T>
        : (row: PlanEntryExpr<R>, key: ExprType<KT>, value: ExprType<CV>, above: ExprType<ArrayType<StringType>>) => SubtypeExprOrValue<T>;

/**
 * An accessor returning a list of ELEMENTS (runs, tiles, chips, marks, …) —
 * a TS array of `Plan.run` / `event` / … results keeps their axis kind, which
 * the series collects into its own brand ({@link PlanElementsInput}); an
 * East-mapped list is kind-erased. It is handed the path above the entry
 * last, as every accessor is ({@link PlanAccessor}).
 *
 * @typeParam R - The entry type
 * @typeParam T - The element's East type
 * @typeParam K - The kind inferred from the returned elements
 * @typeParam KT - The entries' key type
 * @typeParam CV - The value of the case the series names (`case`), handed after the key; none for a series that names no case
 */
export type PlanElementsAccessor<
    R extends EastType, T extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType, CV extends EastType = never,
> = [CV] extends [never]
    ? (row: PlanEntryExpr<R>, key: ExprType<KT>, above: ExprType<ArrayType<StringType>>) => PlanElementsInput<T, K>
    : (row: PlanEntryExpr<R>, key: ExprType<KT>, value: ExprType<CV>, above: ExprType<ArrayType<StringType>>) => PlanElementsInput<T, K>;

/**
 * An accessor returning one kinded VALUE (a `Plan.heatCells` / `Plan.tableCells` result, a chart's layers), handed the
 * path above the entry last, as every accessor is ({@link PlanAccessor}).
 *
 * @typeParam R - The entry type
 * @typeParam V - What it returns
 * @typeParam KT - The entries' key type
 * @typeParam CV - The value of the case the series names (`case`), handed after the key; none for a series that names no case
 */
export type PlanKindedAccessor<R extends EastType, V, KT extends EastType = StringType, CV extends EastType = never> =
    [CV] extends [never]
        ? (row: PlanEntryExpr<R>, key: ExprType<KT>, above: ExprType<ArrayType<StringType>>) => V
        : (row: PlanEntryExpr<R>, key: ExprType<KT>, value: ExprType<CV>, above: ExprType<ArrayType<StringType>>) => V;

// ============================================================================
// Identity + children
// ============================================================================

/**
 * What identifies a SERIES — carried by every `Plan.series.*` config so a
 * series can be laid out, persisted and listed in the series library (#590).
 *
 * @remarks
 * `title`, not `label`: a series config already spends `label` on its per-ROW
 * gutter accessor. `key` is the SERIES' — unique across the whole series tree
 * of a canvas, since a row's id is its series key and its path.
 */
export interface PlanSeriesIdentity {
    /** Stable identity — unique across the canvas's whole series tree; what row ids, the library and persistence address. */
    key: string;
    /** The series' name, as a user reads it ("Press jobs"). */
    title: string;
    /** The series' muted role line ("one row per press"). */
    subtitle?: string;
    /** Card-icon override; omit ⇒ the icon this series' KIND declares. */
    icon?: PlanIconInput;
}

/** Marks a {@link PlanChildren} step-down. */
const PLAN_CHILDREN: unique symbol = Symbol("PlanChildren");

/**
 * A step down from an entry to its child rows (#822, #1436) —
 * `Plan.children(field, [series…])`: a `Dict` field of the entry holding rows
 * of another type, keyed by an id, laid out by `series` exactly like a
 * top-level list — blocks, `views`, or sections, nesting to any depth. A child
 * row's path segment is its key.
 *
 * @typeParam R - The parent entry type
 * @typeParam F - The field holding the child rows
 * @typeParam U - What the series over them read
 * @typeParam FO - The folds of the values their cells read, by collection — what a parent subtotals them by
 */
export interface PlanChildren<R extends EastType = EastType, F extends string = string, U = unknown, FO = unknown> {
    /** Discriminant. */
    readonly [PLAN_CHILDREN]: true;
    /** The field holding the child rows. */
    readonly field: F;
    /** The series over the child rows, in order. */
    readonly series: readonly PlanSeriesValue<PlanAxisKindLiteral>[];
    /** The parent entry type, the field, what its series read and the folds of their cells (phantom). */
    readonly [PlanUseBrand]?: { readonly makes: "children"; readonly row: R; readonly field: F; readonly rows: U; readonly folds: FO };
    /** What it reads (phantom): `{ [F]: { rows: U } }`. */
    readonly [PlanReadsBrand]?: { readonly [P in F]: { readonly rows: U } };
}

/**
 * A series' `children` (#1436):
 * - `field` — a `Dict` field of the entry holding more of THIS series'
 *   entries, keyed by an id: a tree, to any depth (a `RecursiveType` entry's
 *   own field);
 * - `Plan.children(field, [series…])` — a step down to child rows of another
 *   type;
 * - an array of step-downs — several child collections, in order.
 *
 * @typeParam R - The entry type
 */
export type PlanChildrenInput<R extends EastType> =
    | PlanTreeField<R>
    | PlanChildren<R, string, unknown, unknown>
    | readonly PlanChildren<R, string, unknown, unknown>[];

/** A step-down as the build machinery reads it: a field of the entry, a computed collection, or a flat tree marker (`Plan.children.tree()`). */
interface AnyStepDown {
    readonly [PLAN_CHILDREN]: true;
    readonly field?: string;
    readonly of?: (row: ExprType<EastType>, key: ExprType<EastType>) => Expr;
    readonly tree?: true;
    readonly series: readonly PlanSeriesValue<PlanAxisKindLiteral>[];
}

/**
 * Step down from an entry to its child rows (#822, #1436): a `Dict` field of
 * the entry, keyed by an id, its rows laid out by `series` like a top-level
 * list.
 *
 * @typeParam R - The parent entry type (inferred from where the step-down is used)
 * @typeParam F - The field holding the child rows
 * @typeParam S - The series over them, as written
 * @param field - A Dict field of the entry holding the child rows, keyed by an id
 * @param series - The series over the child rows
 * @returns The step-down, for a series' `children`
 */
export function createChildren<R extends EastType, F extends PlanChildField<R>, const S extends readonly PlanSeriesValue<PlanAxisKindLiteral, unknown>[]>(
    field: F,
    series: S,
): PlanChildren<R, F, PlanSeriesListReads<S>, PlanSeriesListFolds<S>> {
    if (typeof field !== "string") {
        throw new Error("Plan.children: name the field holding the child rows — a Dict of the row, keyed by an id: Plan.children(\"members\", [series…])");
    }
    return { [PLAN_CHILDREN]: true, field, series } as unknown as PlanChildren<R, F, PlanSeriesListReads<S>, PlanSeriesListFolds<S>>;
}

/**
 * Step down from an entry to child rows from a list (#1541, U12): the
 * collection `of` returns from the entry and its key — a `Dict` keyed by an
 * id — its rows laid out by `series` beneath each entry, as a field's are
 * ({@link createChildren}). The same kinds under every press is
 * `Plan.children.of(() => kinds.read(), [kindRows])`.
 *
 * @remarks
 * Its rows are read with their parent — `of` reads the entry and what the page
 * binds whole — never through the rows' nested series index, so e3 keeps no
 * rollup of them and a parent's `aggregate` doesn't count them. They are read
 * only: a series over them declares no `edit`. An event kind's `child` lands
 * on a resources series among them as on a field's. Child rows that are many,
 * or that change over time, belong in the record, as `index.nestedSeries.rows`.
 * A series over the record's own child rows that needs to know which parent
 * it is under reads the path above its entry (#1831, {@link PlanAccessor}),
 * not a copy of the rows made here.
 *
 * @typeParam R - The parent entry type (inferred from where the step-down is used)
 * @typeParam KT - The parent entries' key type
 * @param of - The child collection, from the parent entry and its key
 * @param series - The series over the child rows
 * @returns The step-down, for a series' `children`
 * @throws {Error} If `of` is no function, or a series over the rows declares `edit`, naming it
 */
export function createChildrenOf<R extends EastType, KT extends EastType = StringType>(
    of: (row: PlanEntryExpr<R>, key: ExprType<KT>) => unknown,
    series: readonly PlanSeriesValue<PlanAxisKindLiteral, unknown>[],
): PlanChildren<R, never, unknown, unknown> {
    if (typeof of !== "function") {
        throw new Error("Plan.children.of: give the function returning the child rows — a Dict keyed by an id, from the row and its key: " +
            "Plan.children.of(() => kinds.read(), [series…])");
    }
    const edits = (spec: PlanSeriesSpec): PlanSeriesSpec | undefined => (spec.edits === true ? spec : spec.nested.map(edits).find((e) => e !== undefined));
    for (const one of series) {
        const editable = edits(nestedSpec(one, "Plan.children.of"));
        if (editable !== undefined) {
            throw new Error(`Plan.children.of: ${nameOf(editable)} declares \`edit\`, and the rows of a list are read only — ` +
                "leave `edit` out, or keep the rows in the record and step down to their field: Plan.children(field, [series…])");
        }
    }
    return { [PLAN_CHILDREN]: true, of, series } as unknown as PlanChildren<R, never, unknown, unknown>;
}

/**
 * Declares that a container series inside {@link Plan.series.tree} (`Plan.series.group`,
 * `Plan.series.resources`, or a `Plan.series.kinds` case) receives its children lazily from
 * sibling rows in the enclosing parent-keyed flat-node tree rather than from a nested `Dict`
 * field on the entry.
 *
 * @remarks
 * Refused anywhere outside {@link Plan.series.tree}. Cannot be combined with inline `Plan.children`
 * step-downs or client-side `summaryAggregate` / `aggregate` / `rollup`.
 *
 * @typeParam R - The node entry type (inferred from the enclosing series)
 * @returns A tree-children marker accepted by `children`
 */
export function createChildrenTree<R extends EastType = EastType>(): PlanChildren<R, never, unknown, unknown> {
    return { [PLAN_CHILDREN]: true, tree: true, series: [] } as unknown as PlanChildren<R, never, unknown, unknown>;
}

function isStepDown(x: unknown): x is AnyStepDown {
    return typeof x === "object" && x !== null && (x as { [PLAN_CHILDREN]?: unknown })[PLAN_CHILDREN] === true;
}

function isTreeChildrenInput(children: unknown): boolean {
    if (isStepDown(children) && children.tree === true) return true;
    return Array.isArray(children) && children.some((step) => isStepDown(step) && step.tree === true);
}

// ============================================================================
// The reads brand — what a series reads (#1436)
// ============================================================================

/** No reads. */
type PlanNone = Record<never, never>;
/** A union's members, intersected — none for no members. */
type PlanIntersect<U> = [U] extends [never] ? PlanNone : (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never;
/** A type flattened one level. */
type PlanFlat<T> = { readonly [P in keyof T]: T[P] };

/**
 * A reads brand flattened one level, and `unknown` when it names nothing — the
 * brand of a series that reads no collection by name.
 *
 * @typeParam U - The brand
 */
export type PlanReadsNormal<U> = [keyof U] extends [never] ? unknown : PlanFlat<U>;

/** What a series value reads — none when it names nothing. */
type PlanReadsOfSeries<S> = S extends { readonly [PlanReadsBrand]?: infer U } ? (unknown extends U ? PlanNone : Exclude<U, undefined>) : PlanNone;
/** The folds of what a series value's cells read — none when it subtotals nothing. */
type PlanFoldsOfSeries<S> = S extends { readonly [PlanUseBrand]?: { readonly folds: infer F } } ? (unknown extends F ? PlanNone : F) : PlanNone;

/**
 * What a list of series reads, their brands intersected.
 *
 * @typeParam S - The series, as written
 */
export type PlanSeriesListReads<S extends readonly unknown[]> = PlanReadsNormal<PlanIntersect<PlanReadsOfSeries<S[number]>>>;

/**
 * The folds of the values a list of series' cells read, by collection — what a
 * parent of their rows subtotals each by.
 *
 * @typeParam S - The series, as written
 */
export type PlanSeriesListFolds<S extends readonly unknown[]> = PlanReadsNormal<PlanIntersect<PlanFoldsOfSeries<S[number]>>>;

/**
 * The folds a series' cells read their values by, carried beside its reads so
 * a parent of its rows knows what it subtotals them by (phantom, #1436).
 *
 * @typeParam F - `{ [collection]: fold }`
 */
export type PlanFoldsBrand<F> = { readonly [PlanUseBrand]?: { readonly folds: F } };

/** How a collection's values are subtotalled: by a fold and an aggregate. */
type PlanRollupOf<FO, A> = { readonly values: { readonly rollup: { readonly fold: FO; readonly aggregate: A } } };

/** Each values collection of `U`, subtotalled by `FO` and `A` — a tree's own collections (#1436). */
type PlanSubtotalled<U, FO, A> = unknown extends U ? unknown
    : { readonly [P in keyof U]: U[P] extends { readonly values: unknown } ? PlanRollupOf<FO, A> : U[P] };

/** Each values collection of `U` with a fold in `FOLDS`, subtotalled by it and `A` — a step-down's rows (#1436). */
type PlanSubtotalledBy<U, FOLDS, A> = unknown extends U ? unknown
    : { readonly [P in keyof U]: P extends keyof FOLDS ? PlanRollupOf<FOLDS[P], A> : U[P] };

/** Each items collection of `U`, rolled up into a span parent's bands (#1436). */
type PlanRolledUp<U> = unknown extends U ? unknown : { readonly [P in keyof U]: PlanFlat<U[P] & { readonly rollup: true }> };

/** The folds of a series' own values collections. */
type PlanFoldsOf<U, FO> = unknown extends U ? unknown : [FO] extends [undefined] ? unknown : { readonly [P in keyof U]: FO };

/**
 * A series' `children` as its config takes them (#1436) — a tree's field, one
 * step-down, or several — with what each reads captured for the series' brand:
 * the tree's field, one step-down's reads and the folds of its cells, several
 * step-downs' reads.
 *
 * @typeParam R - The entry type
 * @typeParam TF - A tree's field
 * @typeParam UC - One step-down's reads
 * @typeParam FC - The folds of its cells, by collection
 * @typeParam TC - Several step-downs' reads, in order
 */
export type PlanChildrenOf<R extends EastType, TF, UC, FC, TC extends readonly unknown[]> =
    | TF
    | (PlanChildren<R, string, unknown, unknown> & { readonly [PlanReadsBrand]?: UC } & PlanFoldsBrand<FC>)
    | { readonly [I in keyof TC]: PlanChildren<R, string, unknown, unknown> & { readonly [PlanReadsBrand]?: TC[I] } };

/** One step-down's rows, their values subtotalled by its folds and `A`. */
type PlanStepSubtotalled<UC, FC, A> = {
    readonly [P in keyof UC]: UC[P] extends { readonly rows: infer U } ? { readonly rows: PlanSubtotalledBy<U, FC, A> } : UC[P]
};

/**
 * What a series' `children` read (#1436): a tree's field, recursive; a
 * step-down's rows under its field — their values collections subtotalled by
 * `A`, with their own folds, when the parent subtotals its children; several
 * step-downs' rows, each under its field.
 *
 * @remarks
 * Several step-downs carry their reads but not their cells' folds, so a parent
 * subtotalling them brands their rows as read; its build records the subtotals
 * at runtime (#1435 holds both).
 *
 * @typeParam TF - A tree's field
 * @typeParam UC - One step-down's reads
 * @typeParam FC - The folds of its cells
 * @typeParam TC - Several step-downs' reads
 * @typeParam A - The parent's aggregate, or `never` when it subtotals nothing
 */
export type PlanChildrenReads<TF, UC, FC, TC extends readonly unknown[], A = never> =
    ([TF] extends [never] ? unknown : { readonly [P in TF & string]: { readonly recursive: true } })
    & (unknown extends UC ? unknown : [A] extends [never] ? UC : PlanStepSubtotalled<UC, FC, A>)
    & ([TC] extends [never] ? unknown : PlanIntersect<TC[number]>);

/** Whether a series declares `children`. */
type PlanHasChildren<TF, UC, TC> = [TF] extends [never] ? (unknown extends UC ? ([TC] extends [never] ? false : true) : true) : true;

/** The facts of a values consumer: its reads, fold and subtotal flag. */
type PlanUseFacts<E> = E extends { readonly [PlanUseBrand]?: infer F } ? Exclude<F, undefined> : never;
/** What a values consumer reads — none when it names nothing. */
type PlanUseReads<E> = E extends { readonly [PlanReadsBrand]?: infer U } ? (unknown extends U ? PlanNone : Exclude<U, undefined>) : PlanNone;
/** A table position's subtotal flag. */
type PlanFlagOf<E> = E extends unknown ? (PlanUseFacts<E> extends { readonly rollup: infer RO } ? RO : false) : never;
/** A table position's fold. */
type PlanFoldOfUse<E> = PlanUseFacts<E> extends { readonly fold: infer FO } ? FO : never;
/** Whether any of a table's positions is flagged to feed its parent's subtotal. */
type PlanAnyFlagged<S extends readonly unknown[]> = true extends PlanFlagOf<S[number]> ? true : false;
/** Whether a table position feeds its parent's subtotal: flagged, or every position when none is. */
type PlanAggregable<E, Flagged extends boolean> = Flagged extends true ? (PlanFlagOf<E> extends true ? true : false) : true;

/** What a table's positions read: each it subtotals, by its fold and the table's aggregate, when it subtotals its own entries (a tree). */
type PlanPositionsReads<S, Tree extends boolean, A> =
    [S] extends [never] ? unknown
    : S extends readonly unknown[]
        ? PlanReadsNormal<PlanIntersect<S[number] extends infer E
            ? E extends unknown
                ? (Tree extends true ? (PlanAggregable<E, PlanAnyFlagged<S>> extends true ? PlanSubtotalled<PlanUseReads<E>, PlanFoldOfUse<E>, A> : PlanUseReads<E>) : PlanUseReads<E>)
                : never
            : never>>
        : unknown;

/** The folds of a table's aggregable positions, by collection. */
type PlanPositionsFolds<S> =
    [S] extends [never] ? unknown
    : S extends readonly unknown[]
        ? PlanReadsNormal<PlanIntersect<S[number] extends infer E
            ? E extends unknown ? (PlanAggregable<E, PlanAnyFlagged<S>> extends true ? PlanFoldsOf<PlanUseReads<E>, PlanFoldOfUse<E>> : PlanNone) : never
            : never>>
        : unknown;

// ============================================================================
// Editing — what a gesture writes (#880, #825, #1436)
// ============================================================================

/**
 * The fields of an entry as its accessors read them — a struct's own, or a
 * recursive entry's node's.
 *
 * @typeParam R - The entry type
 */
export type PlanEntryFields<R extends EastType> =
    R extends RecursiveType<infer U>
        ? (ExpandOnce<U, R> extends StructType<infer F> ? F : never)
        : R extends StructType<infer F> ? F : never;

/**
 * The fields of an item — a struct item's own.
 *
 * @typeParam T - The item type
 */
export type PlanItemFields<T extends EastType> = T extends StructType<infer F> ? F : never;

/**
 * The East types an item's instant field may be (#825) — a move writes the
 * axis's instant into it on its own arm: a `DateTime` on a time axis, a
 * `Float` or an `Integer` (rounded) on a number axis, a `String` on an ordinal
 * one, or the {@link PlanInstantType} itself on any. An `Option` of a
 * `DateTime` is an instant field too (#1436): {@link PlanItemTimeField}.
 */
export type PlanItemInstantType = DateTimeType | FloatType | IntegerType | StringType | PlanInstantType;

/**
 * What the gestures on a series' rows write (#1436): the collection its
 * elements' read names (`runs`, `events`, `chips` or `marks`), over the times
 * named. `true`: moves and resizes write the item's named times, and a move to
 * another row takes the item there under its id. `{ create }`: those, and a
 * dropped card becomes the item `create` gives, under an id the Plan mints.
 *
 * @remarks
 * An item is found by its id, its key in the collection — an element's key is
 * its item's id — so a move keeps it. A move onto a row whose collection
 * already holds the id is refused, and so is a dropped card whose minted id the
 * collection holds.
 *
 * @typeParam R - The entry type
 * @typeParam KT - The entries' key type
 * @typeParam I - The collection's item type
 * @typeParam CV - The value of the case the series names (`case`); none for a series that names no case
 */
export type PlanItemsEdit<R extends EastType, KT extends EastType, I extends EastType, CV extends EastType = never> = true | {
    /** The item a dropped card becomes, from the drop (the card, the row, the bucket's instant, the minted id), the row and its
     *  key — and, in a series that names a `case`, the case's value after them — then the path above the entry, as the
     *  row's accessors are handed it (#1831, {@link PlanAccessor}). */
    create: [CV] extends [never]
        ? (drop: ExprType<PlanDropType>, row: PlanEntryExpr<R>, key: ExprType<KT>, above: ExprType<ArrayType<StringType>>) => SubtypeExprOrValue<I>
        : (drop: ExprType<PlanDropType>, row: PlanEntryExpr<R>, key: ExprType<KT>, value: ExprType<CV>, above: ExprType<ArrayType<StringType>>) => SubtypeExprOrValue<I>;
};

/**
 * A series' `edit`, typed by the collection its elements read (#1436) — none
 * when they are given as a function, which names no collection to write.
 *
 * @typeParam R - The entry type
 * @typeParam KT - The entries' key type
 * @typeParam F - The collection its elements' read names
 * @typeParam CV - The value of the case the series names (`case`); none for a series that names no case
 */
export type PlanEditOf<R extends EastType, KT extends EastType, F extends string, CV extends EastType = never> =
    string extends F ? never : PlanItemsEdit<R, KT, PlanCollectionItem<R, F>, CV>;

/** An edit declaration with its entry type erased — what the build machinery reads. */
type AnyEdit = true | {
    readonly create: (drop: ExprType<PlanDropType>, entry: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>) => unknown;
};

// ============================================================================
// Series configs
// ============================================================================

/**
 * What every data series reads per entry — membership, the gutter, the row
 * facts, and its nesting. Optional accessors return the fields' `Option`
 * types, so presence is a per-row data fact.
 *
 * @typeParam R - The entry type
 * @typeParam KT - The entries' key type
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 */
export interface PlanSeriesRowConfig<
    R extends EastType, KT extends EastType = StringType,
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
> extends PlanSeriesIdentity {
    /**
     * The East type of the entries' keys, as the accessors receive them —
     * `StringType` by default. Declare it when an accessor reads a key of
     * another type (a source keyed by `Integer`); a series whose accessors
     * ignore the key needs none, whatever the collection.
     */
    keyType?: KT;
    /** Membership — omitted ⇒ every entry belongs. Applies at every level the series walks. */
    match?: PlanAccessor<R, BooleanType, KT, PlanCaseValue<R, VF, VT, KT>>;
    /**
     * One case of a variant field of the rows (`[field, tag]`, #1541 U2), or — when `keyType` is a variant — one case of
     * the entries' key (`tag`). The series takes the entries holding `tag` — of them, those its `match` takes — and each
     * of its functions of the row is handed the case's value after the row and its key: `label: (row, key, value) => …`.
     * `Plan.series.kinds` maps every case of a row's variant field at once, each to a resources series.
     */
    case?: readonly [field: VF, tag: VT] | ([PlanKeyCaseTag<KT>] extends [never] ? never : VT);
    /**
     * Gutter label accessor. Left out only beneath a resource — in a resources series' or a kinds case's `series`
     * (#1541) — whose own row names it, each row then named by the series' title; anywhere else it is refused.
     */
    label?: PlanAccessor<R, StringType, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** Render labels as mono row ids. */
    id?: boolean;
    /** Two-line gutter layout (label over sub). */
    stacked?: boolean;
    /** Gutter sub-line accessor — returns the field's `Option`. */
    sub?: PlanAccessor<R, OptionType<StringType>, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** Gutter value-slot accessor — returns the field's `Option`. */
    value?: PlanAccessor<R, OptionType<StringType>, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** Per-row status-dot accessor — returns the field's `Option`. */
    status?: PlanAccessor<R, OptionType<StatusValueType>, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** Per-row expand-in-place accessor — returns the field's `Option`. */
    expand?: PlanAccessor<R, OptionType<PlanExpandType>, KT, PlanCaseValue<R, VF, VT, KT>>;
    /**
     * The entry's children (#1436) — `field`, a `Dict` field holding more of
     * this series' own entries (a tree, to any depth), or
     * `Plan.children(field, [series…])` step-downs to child rows of another
     * type ({@link PlanChildrenInput}).
     */
    children?: PlanChildrenOf<R, CT, CU, CF, CS>;
    /** Initial collapse of a row that has children — a constant, or per entry. */
    collapsed?: boolean | PlanAccessor<R, BooleanType, KT, PlanCaseValue<R, VF, VT, KT>>;
}

/**
 * Config for {@link Plan.series.span} — state-run rows; a parent shows its
 * own runs plus bands over its subtree's (each band sums its runs' quantities
 * unit by unit — a quantity carries its unit, #824).
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind its runs ride
 * @typeParam KT - The entries' key type
 * @typeParam FR - The collection its runs read
 * @typeParam UR - What its runs read
 * @typeParam UD - What its decisions read
 * @typeParam UP - What its ports read
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam RL - Its `rollup`, as written
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 */
export interface PlanSpanSeriesConfig<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    FR extends string = string, UR = unknown, UD = unknown, UP = unknown,
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never, RL extends PlanRollupLiteral = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
> extends PlanSeriesRowConfig<R, KT, CT, CU, CF, CS, VF, VT> {
    /** The row's runs — `Plan.items(field, { from, to }, draw)` over the things people drag, or a function of the row; the runs' axis kind brands the series. */
    runs: PlanElementsAccessor<R, PlanRunType, K, KT, PlanCaseValue<R, VF, VT, KT>> | PlanItemsInput<R, FR, PlanSpanTimes, PlanRunLook, K, UR>;
    /** The row's decision diamonds — `Plan.items(field, { at }, draw)`, or a function of the row. */
    decisions?: PlanElementsAccessor<R, PlanDecisionMarkType, K, KT, PlanCaseValue<R, VF, VT, KT>> | PlanItemsInput<R, string, PlanPointTimes, PlanDecisionLook, K, UD>;
    /** The row's ports — `Plan.values(field, draw)`, each at its key, or a function of the row. */
    ports?: PlanElementsAccessor<R, typeof PlanPortType, K, KT, PlanCaseValue<R, VF, VT, KT>> | PlanValuesInput<R, PlanPortLook, K, UP>;
    /** How a row with children rolls its subtree's runs into its bands (default `"union"`). A `views` member, which
     *  declares no `children`, declares it to roll up the children the views nest under its row (#1219). */
    rollup?: SubtypeExprOrValue<PlanRollupType> | RL;
    /** What a gesture on a row writes (#1436): `true` — runs moved and resized, by the collection and times its
     *  `runs` read names; `{ create }` — and a dropped card's item too. */
    edit?: PlanEditOf<R, KT, NoInfer<FR>, PlanCaseValue<R, VF, VT, KT>>;
}

/**
 * Config for {@link Plan.series.heat} — per-bucket cell rows; a parent shows
 * its own cells, or its children's per-bucket `aggregate`.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind its cells ride
 * @typeParam KT - The entries' key type
 * @typeParam UC - What its cells read
 * @typeParam FO - How a bucket folds them
 * @typeParam A - Its `aggregate`, as written
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 */
export interface PlanHeatSeriesConfig<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    UC = unknown, FO extends PlanFoldLiteral | undefined = undefined, A extends PlanAggregateLiteral = "mean",
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
> extends PlanSeriesRowConfig<R, KT, CT, CU, CF, CS, VF, VT> {
    /** The row's cells — `Plan.heatCells` / `weightCells` / `segmentCells` over `Plan.values(field, draw)`, or a function of
     *  the row; its kind brands the series. A parent may hold no cells, and then shows its children's aggregate on `scale`. */
    cells: PlanKindedAccessor<R, PlanHeatCellsInput<K>, KT, PlanCaseValue<R, VF, VT, KT>> | PlanValuesUse<"heat", R, K, UC, FO>;
    /** How a parent with no cells of its own derives them from its children (default `"mean"`). */
    aggregate?: SubtypeExprOrValue<PlanAggregateType> | A;
    /** The scale a parent's derived cells paint on (min / max / warn threshold, #824); omit ⇒ the extent
     *  they span. A row's own cells paint on their arm's scale. */
    scale?: PlanHeatScaleInput;
}

/**
 * Config for {@link Plan.series.table} — bucketed numerals; a parent shows its
 * own values, or per-position subtotals.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind its cells ride
 * @typeParam KT - The entries' key type
 * @typeParam UC - What its `cells` read
 * @typeParam S - Its `series` positions, as written
 * @typeParam FO - Its `cells`' fold, as written
 * @typeParam A - Its `aggregate`, as written
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 */
export interface PlanTableSeriesOfConfig<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    UC = unknown, S extends readonly unknown[] = never, FO extends PlanFoldLiteral = "sum", A extends TableAggregateLiteral = "sum",
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
> extends PlanSeriesRowConfig<R, KT, CT, CU, CF, CS, VF, VT> {
    /** The row's cells — `Plan.tableCells(Plan.values(field, draw))`, or a function of the row: sugar for one unstyled value
     *  series; its kind brands the series. A parent may hold none, and then shows its children's subtotal. */
    cells?: PlanKindedAccessor<R, PlanTableCellsInput<K>, KT, PlanCaseValue<R, VF, VT, KT>> | PlanValuesUse<"tableCells", R, K, UC>;
    /** How a bucket folds the `cells` at a coarser resolution than theirs (default `"sum"`, #824) — a
     *  `series` position declares its own (`Plan.tableSeries({ fold })`). */
    fold?: FO | SubtypeExprOrValue<PlanFoldType>;
    /** The row's positions — `Plan.tableSeries({ cells: Plan.tableCells(Plan.values(…)) })` each, or a function of the
     *  row returning `Plan.tableSeries` results; exclusive with `cells`. */
    series?: PlanElementsAccessor<R, PlanTableSeriesType, K, KT, PlanCaseValue<R, VF, VT, KT>> | (S & readonly PlanValuesUse<"tableSeries", R, K, unknown, PlanFoldLiteral | undefined, boolean>[]);
    /** Part layout when several value series render — `"horizontal"` (default) / `"vertical"`. */
    split?: SubtypeExprOrValue<PlanTableSplitType> | PlanTableSplitLiteral;
    /** Row emphasis — `"body"` (default) / `"header"` / `"footer"`. */
    emphasis?: SubtypeExprOrValue<PlanTableEmphasisType> | PlanTableEmphasisLiteral;
    /** How a parent with no values of its own subtotals its children (default `"sum"`). */
    aggregate?: SubtypeExprOrValue<TableAggregateType> | A;
    /** Numeral format for the rows' values and derived subtotals — a `Format.*` spec. */
    format?: SubtypeExprOrValue<TickFormatType>;
    /** `true` ⇒ a number typed into one of its `cells` is written as the value at the bucket's start, added where none
     *  is, deleted when cleared (#1436) — its cells a `Plan.values` read drawing each value as stored, `value: some(v)`.
     *  A `series` position declares its own (`Plan.tableSeries({ cells, edit: true })`). */
    edit?: PlanValuesEdit;
}

/**
 * Config for {@link Plan.series.buckets} — one bucket row per entry.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind its tiles ride
 * @typeParam KT - The entries' key type
 * @typeParam FE - The collection its tiles read
 * @typeParam UE - What its tiles read
 * @typeParam UM - What its markers read
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 */
export interface PlanBucketsSeriesConfig<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    FE extends string = string, UE = unknown, UM = unknown,
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
> extends PlanSeriesRowConfig<R, KT, CT, CU, CF, CS, VF, VT> {
    /** Per-row sub-slot lanes accessor; omitted ⇒ unbucketed rows. */
    lanes?: PlanAccessor<R, ArrayType<PlanLaneType>, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** The row's tiles — `Plan.items(field, { at }, draw)`, or a function of the row; the tiles' axis kind brands the series. */
    events: PlanElementsAccessor<R, PlanBucketEventType, K, KT, PlanCaseValue<R, VF, VT, KT>> | PlanItemsInput<R, FE, PlanPointTimes, PlanBucketEventLook, K, UE>;
    /** The row's cell markers — `Plan.values(field, draw)`, each at its key, or a function of the row. */
    markers?: PlanElementsAccessor<R, PlanCellMarkerType, K, KT, PlanCaseValue<R, VF, VT, KT>> | PlanValuesInput<R, PlanCellMarkerLook, K, UM>;
    /** What a gesture on a row writes (#1436): `true` — tiles moved, by the collection and the instant its `events` read
     *  names; `{ create }` — and a dropped card's item too. */
    edit?: PlanEditOf<R, KT, NoInfer<FE>, PlanCaseValue<R, VF, VT, KT>>;
}

/**
 * Config for {@link Plan.series.cards} — one cards row per entry.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind its chips ride
 * @typeParam KT - The entries' key type
 * @typeParam FC - The collection its chips read
 * @typeParam UC - What its chips read
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 */
export interface PlanCardsSeriesConfig<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    FC extends string = string, UC = unknown,
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
> extends PlanSeriesRowConfig<R, KT, CT, CU, CF, CS, VF, VT> {
    /** The row's chips — `Plan.items(field, { from, to }, draw)`, or a function of the row; the chips' axis kind brands the series. */
    chips: PlanElementsAccessor<R, PlanChipType, K, KT, PlanCaseValue<R, VF, VT, KT>> | PlanItemsInput<R, FC, PlanSpanTimes, PlanChipLook, K, UC>;
    /** What a gesture on a row writes (#1436): `true` — chips moved and resized, by the collection and times its `chips`
     *  read names; `{ create }` — and a dropped card's item too. */
    edit?: PlanEditOf<R, KT, NoInfer<FC>, PlanCaseValue<R, VF, VT, KT>>;
}

/**
 * Config for {@link Plan.series.events} — one event row per entry.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind its marks ride
 * @typeParam KT - The entries' key type
 * @typeParam FM - The collection its marks read
 * @typeParam UM - What its marks read
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 */
export interface PlanEventsSeriesConfig<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    FM extends string = string, UM = unknown,
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
> extends PlanSeriesRowConfig<R, KT, CT, CU, CF, CS, VF, VT> {
    /** The row's marks — `Plan.items(field, { at }, draw)`, or a function of the row; the marks' axis kind brands the series. */
    marks: PlanElementsAccessor<R, PlanEventMarkType, K, KT, PlanCaseValue<R, VF, VT, KT>> | PlanItemsInput<R, FM, PlanPointTimes, PlanEventMarkLook, K, UM>;
    /** What a gesture on a row writes (#1436): `true` — marks moved, by the collection and the instant its `marks` read
     *  names; `{ create }` — and a dropped card's item too. */
    edit?: PlanEditOf<R, KT, NoInfer<FM>, PlanCaseValue<R, VF, VT, KT>>;
}

/**
 * Config for {@link Plan.series.chart} — one chart row per entry, layers built
 * from the entry's own data.
 *
 * @typeParam R - The entry type
 * @typeParam KT - The entries' key type
 * @typeParam K - The axis kind its layers' values ride (none for Chart layers, whose x type their face hides)
 * @typeParam L - Its `layers`, as written
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 */
export interface PlanChartSeriesConfig<
    R extends EastType, KT extends EastType = StringType, K extends PlanAxisKindLiteral = never,
    L extends readonly unknown[] = never,
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
> extends PlanSeriesRowConfig<R, KT, CT, CU, CF, CS, VF, VT> {
    /** Per-row pinned accessor (`true` ⇒ above the virtualised body; `false` when omitted). */
    pinned?: PlanAccessor<R, BooleanType, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** The row's layers — `Plan.line` / `area` / `column` / `scatter` / `band` over `Plan.values(field, draw)` and
     *  `Chart.ref*` annotations, or a function of the row returning Chart layers (bare or `Plan.layer`-wrapped). */
    layers:
        | PlanKindedAccessor<R, PlanChartLayerInput | PlanChartLayerInput[], KT, PlanCaseValue<R, VF, VT, KT>>
        | (L & readonly (PlanChartLayerInput | PlanValuesUse<"layer", R, K, unknown, PlanFoldLiteral | undefined>)[]);
    /** The left y-axis declaration (shared by this series' rows). */
    left?: PlanChartAxisInput;
    /** The right y-axis declaration. */
    right?: PlanChartAxisInput;
    /** Height mode — `"spark"` (default) / `"expanded"` / `Plan.fixed(px)`. */
    height?: PlanChartParts["height"];
    /** Height the EXPANDED state opens to (CSS px). */
    expandedHeight?: SubtypeExprOrValue<StringType>;
    /** Spark ↔ expanded toggle (caret). */
    expandable?: SubtypeExprOrValue<BooleanType> | boolean;
    /** Whether its rows draw a gridline at each tick (default `true`, #1753). */
    grid?: SubtypeExprOrValue<BooleanType> | boolean;
    /** Whether a legend lists its rows' series (default `true`, #1753). */
    legend?: SubtypeExprOrValue<BooleanType> | boolean;
    /** Whether hovering a bucket reads its rows' values there (default `true`, #1753). */
    tooltip?: SubtypeExprOrValue<BooleanType> | boolean;
    /** Gutter legend chips (shared by this series' rows). */
    swatches?: PlanGutterFields["swatches"];
}

/**
 * Config for {@link Plan.series.group} — one group strip PER ENTRY, its
 * members the entry's children.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the summary cells ride
 * @typeParam KT - The entries' key type
 * @typeParam US - What its `summary` reads
 * @typeParam FO - How a bucket folds its summary cells
 * @typeParam A - Its `summaryAggregate`, as written
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 */
export interface PlanGroupSeriesConfig<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    US = unknown, FO extends PlanFoldLiteral | undefined = undefined, A extends PlanAggregateLiteral = never,
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
> extends PlanSeriesRowConfig<R, KT, CT, CU, CF, CS, VF, VT> {
    /** The strip's members — the entry's children (required: a group without members is a plain band). */
    children: PlanChildrenOf<R, CT, CU, CF, CS>;
    /** Explicit collapsed-strip cells per entry — `Plan.heatCells(Plan.values(field, draw))`, or a function of the row;
     *  exclusive with `summaryAggregate`. */
    summary?: PlanKindedAccessor<R, PlanHeatCellsInput<K>, KT, PlanCaseValue<R, VF, VT, KT>> | PlanValuesUse<"heat", R, K, US, FO>;
    /** DECLARED strip aggregation over the members' heat cells — `"mean"` / `"max"` / `"sum"`; exclusive with `summary`. */
    summaryAggregate?: SubtypeExprOrValue<PlanAggregateType> | A;
}

/**
 * Config for {@link Plan.series.section} — a fixed titled block over series:
 * one header row, the member series' rows beneath it.
 *
 * @property collapsed - Whether the section starts collapsed
 * @property meta - A constant gutter meta line on the header
 * @property value - A constant value slot on the header
 * @property status - A status dot on the header
 * @property summary - Explicit collapsed-strip cells (exclusive with `summaryAggregate`)
 * @property summaryAggregate - Strip aggregation over the members' heat cells
 */
export interface PlanSectionSeriesConfig<K extends PlanAxisKindLiteral = never> extends PlanSeriesIdentity {
    /** Whether the section starts collapsed. */
    collapsed?: boolean;
    /** A constant gutter meta line on the header (the member count is derived and printed besides). */
    meta?: string;
    /** A constant right-aligned value slot on the header (`"98%"`). */
    value?: string;
    /** A status dot on the header. */
    status?: StatusValueLiteral;
    /** Explicit collapsed-strip cells (`Plan.heatCells`). */
    summary?: PlanHeatCellsInput<K>;
    /** DECLARED strip aggregation over the members' heat cells — `"mean"` / `"max"` / `"sum"`. */
    summaryAggregate?: SubtypeExprOrValue<PlanAggregateType> | PlanAggregateLiteral;
}

/**
 * Config for {@link Plan.series.views} — each entry gets one row per member
 * series, adjacent and in declared order; the entry's children follow its
 * view rows, under the first of them.
 *
 * @typeParam R - The entry type
 * @typeParam KT - The entries' key type
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 */
export interface PlanViewsSeriesConfig<
    R extends EastType, KT extends EastType = StringType,
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
> extends PlanSeriesIdentity {
    /** The East type of the entries' keys, as the accessors receive them (default `StringType`). */
    keyType?: KT;
    /** Membership — omitted ⇒ every entry. A member series' own `match` then decides whether its row shows. */
    match?: PlanAccessor<R, BooleanType, KT, PlanCaseValue<R, VF, VT, KT>>;
    /**
     * One case of a variant field of the rows (`[field, tag]`, #1541 U2), or — when `keyType` is a variant — one case of
     * the entries' key (`tag`). The views take the entries holding `tag`, and their own `match` and `collapsed` are handed
     * the case's value after the row and its key. A member is built before the views are: one whose accessors read the
     * case's value names the `case` itself.
     */
    case?: readonly [field: VF, tag: VT] | ([PlanKeyCaseTag<KT>] extends [never] ? never : VT);
    /** The entry's children — under its first view row: a tree's field, or step-downs ({@link PlanChildrenInput}). */
    children?: PlanChildrenOf<R, CT, CU, CF, CS>;
    /** Initial collapse of the first view row, when the entry has children. */
    collapsed?: boolean | PlanAccessor<R, BooleanType, KT, PlanCaseValue<R, VF, VT, KT>>;
}

/**
 * Config for {@link Plan.series.resources} (#1541, U1) — one landing row per
 * entry: the row the Plan's event kinds land on, by the key their `resource`
 * field holds, with the entry's own `series` beneath it.
 *
 * @typeParam R - The entry type
 * @typeParam KT - The entries' key type
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @typeParam CU - One step-down's reads, as `children` gives it
 * @typeParam CF - The folds of its cells, by collection
 * @typeParam CS - Several step-downs' reads, in order
 * @typeParam KS - The axis kind its `summary` cells ride
 * @typeParam US - What its `summary` reads
 * @typeParam FO - How a bucket folds its summary cells
 * @typeParam A - Its `summaryAggregate`, as written
 */
export interface PlanResourcesSeriesConfig<
    R extends EastType, KT extends EastType = StringType, CT extends PlanTreeField<R> = never,
    VF extends PlanVariantField<R> = never, VT extends PlanCaseTag<R, VF, KT> = never,
    CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    KS extends PlanAxisKindLiteral = never, US = unknown, FO extends PlanFoldLiteral | undefined = undefined, A extends PlanAggregateLiteral = never,
> extends PlanSeriesIdentity {
    /** The East type of the entries' keys, as the accessors receive them (default `StringType`): what an event's `resource` field holds. */
    keyType?: KT;
    /** Membership — omitted ⇒ every entry. */
    match?: PlanAccessor<R, BooleanType, KT, PlanCaseValue<R, VF, VT, KT>>;
    /**
     * One case of a variant field of the rows (`[field, tag]`, #1541 U2), or — when `keyType` is a variant — one case of
     * the entries' key (`tag`). The series takes the entries holding `tag`, and each of its accessors is handed the case's
     * value after the row and its key.
     */
    case?: readonly [field: VF, tag: VT] | ([PlanKeyCaseTag<KT>] extends [never] ? never : VT);
    /** The resource's name, in the gutter. */
    label: PlanAccessor<R, StringType, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** Render labels as mono row ids. */
    id?: boolean;
    /** Two-line gutter layout (label over sub). */
    stacked?: boolean;
    /** The gutter's sub line — the field's `Option`. */
    sub?: PlanAccessor<R, OptionType<StringType>, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** The gutter's value slot — the field's `Option`. */
    value?: PlanAccessor<R, OptionType<StringType>, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** The gutter's status dot — the field's `Option`. */
    status?: PlanAccessor<R, OptionType<StatusValueType>, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** Expand in place — the field's `Option`. */
    expand?: PlanAccessor<R, OptionType<PlanExpandType>, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** The lanes a resource's tiles sit in, in order (AM, PM): every one drawn, empty or not, then any other its events name. */
    lanes?: PlanAccessor<R, ArrayType<PlanLaneType>, KT, PlanCaseValue<R, VF, VT, KT>>;
    /** The rows beneath each resource, over its own row: `Plan.series.heat`, `table`, `chart`, `span`, `buckets`, `cards` or `events`. */
    series?: readonly PlanSeriesValue<PlanAxisKindLiteral>[];
    /**
     * The rows beneath each resource, after its `series`: more of its own rows (a tree, to any depth), by the Dict
     * field of the row holding them, each a resource its kinds land on too; or child rows of another type (#1541, U2),
     * `Plan.children(field, [series…])` — a resources series among them is where an event kind's `child` lands.
     */
    children?: PlanChildrenOf<R, CT, CU, CF, CS>;
    /** How a resource with resources under it rolls their events into its bands (`"union"`, the default). */
    rollup?: SubtypeExprOrValue<PlanRollupType> | PlanRollupLiteral;
    /** Whether a resource with rows beneath it starts folded — a constant, or per entry. */
    collapsed?: boolean | PlanAccessor<R, BooleanType, KT, PlanCaseValue<R, VF, VT, KT>>;
    /**
     * The resource's own row's strip (#1827), as a group's `summary` is: its cells — `Plan.heatCells(Plan.values(field,
     * draw))`, or a function of the row — drawn on its row while it is folded; exclusive with `summaryAggregate`. Its row
     * is then a group's row — its band, its name, how many rows it holds, its strip — over the rows beneath it.
     *
     * @remarks
     * A row with a summary takes no event: every event kind whose `resource.of` names the series names a `child` too,
     * landing on the rows beneath each resource, and a kind's `child` names no series with one. Any other use is refused
     * as the Plan is built — how a row draws its events and a summary together is #1789's to settle.
     *
     * The row is a group's band, and does what a group's does. A click on it folds or opens it and selects nothing, so
     * neither the inspector nor a page reading the selection reaches the resource from its row. Its gutter draws its
     * name, its `value` and its `status`. So `sub`, `stacked`, `id`, `expand` and `lanes` are refused beside it, and so
     * is a tree (`children: field`), whose every row, a leaf's too, would be such a band. It needs rows beneath it,
     * `children` or `series`, as a group needs its members.
     *
     * A heat row in `series` is not this: it is a row of its own beneath the resource's, which folds away with the rows
     * beneath it.
     */
    summary?: PlanKindedAccessor<R, PlanHeatCellsInput<KS>, KT, PlanCaseValue<R, VF, VT, KT>> | PlanValuesUse<"heat", R, KS, US, FO>;
    /**
     * The strip of the resource's own row worked out from the heat cells of the rows beneath it (#1827), as a group's
     * `summaryAggregate` is — `"mean"` / `"max"` / `"sum"`; exclusive with `summary`, and taken where `summary` is.
     * Over rows read a page at a time it works out its strip from the heat rows of its `children` alone: the heat rows of
     * its own `series` are read only while drawn, and the strip is drawn folded, so beside them it is refused as the
     * Plan is built.
     */
    summaryAggregate?: SubtypeExprOrValue<PlanAggregateType> | A;
}

/**
 * What a resource's own row with a summary leaves out, as its types say it (#1827): it is a group's band, whose gutter
 * draws its name, its value and its status — no sub line, two-line layout, mono id or expand in place — and on which no
 * event lands, so it takes no lanes; the rows beneath it are child rows, never a tree of more resources. Either a
 * summary, or these.
 */
export type PlanSummaryRow =
    | { readonly summary?: undefined; readonly summaryAggregate?: undefined }
    | {
        readonly sub?: undefined;
        readonly stacked?: undefined;
        readonly id?: undefined;
        readonly expand?: undefined;
        readonly lanes?: undefined;
        /** Child rows, `Plan.children(field, [series…])`: never a tree's field. */
        readonly children?: object;
    };

/** Whether a variant's cases are exactly an Option's (`none: NullType` and `some`). */
type PlanIsOption<C> = keyof C extends "none" | "some"
    ? ("none" extends keyof C ? ("some" extends keyof C ? (C["none" & keyof C] extends NullType ? true : false) : false) : false)
    : false;

/**
 * A variant field of the entry, not an Option: what `Plan.series.kinds` and a
 * series' `case` map cases of (#1541, U2).
 *
 * @typeParam R - The entry type
 */
export type PlanVariantField<R extends EastType> = {
    [F in keyof PlanEntryFields<R> & string]: PlanEntryFields<R>[F] extends VariantType<infer C> ? (PlanIsOption<C> extends true ? never : F) : never
}[keyof PlanEntryFields<R> & string];

/**
 * The cases of a variant field of the entry, by name, each its value's type.
 *
 * @typeParam R - The entry type
 * @typeParam F - The variant field
 */
export type PlanVariantCases<R extends EastType, F extends string> =
    F extends keyof PlanEntryFields<R> ? (PlanEntryFields<R>[F] extends VariantType<infer C> ? C : never) : never;

/**
 * The cases of a variant key type, by name, each its value's type; `never` for
 * a key type that is no variant, an Option, or an uninferred `EastType`
 * (when `keyType` was omitted).
 *
 * @typeParam KT - The entries' key type
 */
export type PlanKeyVariantCases<KT extends EastType> =
    [NoInfer<KT>] extends [VariantType<infer C>] ? (PlanIsOption<C> extends true ? never : C) : never;

/**
 * The names of a variant key type's cases: what a series' `case: tag` takes
 * when `keyType` is a variant.
 *
 * @typeParam KT - The entries' key type
 */
export type PlanKeyCaseTag<KT extends EastType> =
    [PlanKeyVariantCases<KT>] extends [never] ? never : keyof PlanKeyVariantCases<KT> & string;

/**
 * The names of a variant's cases: of a variant field `F` of the entry
 * (`case: [field, tag]`, #1541 U2), or — when `F` is omitted — of a variant
 * `keyType` (`case: tag`).
 *
 * @typeParam R - The entry type
 * @typeParam F - The variant field (`never` for a variant key case)
 * @typeParam KT - The entries' key type
 */
export type PlanCaseTag<R extends EastType, F extends string, KT extends EastType = never> =
    [F] extends [never] ? PlanKeyCaseTag<KT> : [PlanVariantCases<R, F>] extends [never] ? never : keyof PlanVariantCases<R, F> & string;

/**
 * The value of the case a series' `case` names — `[field, tag]` on a variant
 * field of the rows (#1541, U2) or `tag` on a variant `keyType` — what each of
 * its functions of the row is handed after the row and its key, before the path
 * above the entry (#1831). `never` for a series that names no case, whose
 * functions take the row, its key and the path.
 *
 * @typeParam R - The entry type
 * @typeParam F - The variant field (`never` for a variant key case)
 * @typeParam T - The case
 * @typeParam KT - The entries' key type
 */
export type PlanCaseValue<R extends EastType, F extends string, T extends string, KT extends EastType = never> =
    [F] extends [never]
        ? ([T] extends [never] ? never : T extends keyof PlanKeyVariantCases<KT> ? PlanKeyVariantCases<KT>[T] & EastType : never)
        : T extends keyof PlanVariantCases<R, F> ? PlanVariantCases<R, F>[T] & EastType : never;

/** An accessor over an entry of a case: its row, its key, the case's value (#1541, U2), and the path above the entry (#1831, {@link PlanAccessor}). */
export type PlanCaseAccessor<R extends EastType, T extends EastType, KT extends EastType, V extends EastType> =
    (row: PlanEntryExpr<R>, key: ExprType<KT>, value: ExprType<V>, above: ExprType<ArrayType<StringType>>) => SubtypeExprOrValue<T>;

/**
 * One case of `Plan.series.kinds` (#1541, U2): a resources series over the
 * entries holding the case, each accessor handed the case's value after the
 * row and its key.
 *
 * @remarks
 * A case names its resources with `label`, unless its own row is not drawn
 * (`row: false`), which needs none.
 *
 * @typeParam R - The entry type
 * @typeParam KT - The entries' key type
 * @typeParam V - The case's value type
 */
export type PlanKindsCase<R extends EastType, KT extends EastType, V extends EastType> = PlanKindsCaseOptions<R, KT, V> & PlanSummaryRow & (
    | {
        /** The resource's name, in the gutter. */
        label: PlanCaseAccessor<R, StringType, KT, V>;
        row?: undefined;
    }
    | {
        /**
         * `false`: the case's own row is not drawn, and its `series` and `children` stand at its level (#1541, U2) — one
         * press's page, its rows at the root. No event kind lands on the row itself (one landing on a child row beneath
         * it names its `child`), and the row can't be selected, so a page that edits its fields draws it.
         */
        row: false;
        /** The resource's name: unread, its row not being drawn. */
        label?: PlanCaseAccessor<R, StringType, KT, V>;
        /** None: a summary draws on the case's own row, which is not drawn. */
        summary?: undefined;
        /** None: a summary draws on the case's own row, which is not drawn. */
        summaryAggregate?: undefined;
    }
);

/**
 * What every case of `Plan.series.kinds` takes, its own row drawn or not (#1541, U2).
 *
 * @typeParam R - The entry type
 * @typeParam KT - The entries' key type
 * @typeParam V - The case's value type
 */
export interface PlanKindsCaseOptions<R extends EastType, KT extends EastType, V extends EastType> {
    /** Its key, unique across the series tree: what an event kind's `resource.of` names. Omitted, the case's name. */
    key?: string;
    /** Its name, as the Series tab and a viewer read it ("Presses"). */
    title: string;
    /** Its muted role line. */
    subtitle?: string;
    /** Its icon. */
    icon?: PlanIconInput;
    /** The entries' key type, as the accessors receive them (default `StringType`): what an event's resource field holds. */
    keyType?: KT;
    /** Membership among the case's entries — omitted ⇒ every one of them. */
    match?: PlanCaseAccessor<R, BooleanType, KT, V>;
    /** Render labels as mono row ids. */
    id?: boolean;
    /** Two-line gutter layout. */
    stacked?: boolean;
    /** The gutter's sub line. */
    sub?: PlanCaseAccessor<R, OptionType<StringType>, KT, V>;
    /** The gutter's value slot. */
    value?: PlanCaseAccessor<R, OptionType<StringType>, KT, V>;
    /** The gutter's status dot. */
    status?: PlanCaseAccessor<R, OptionType<StatusValueType>, KT, V>;
    /** Expand in place. */
    expand?: PlanCaseAccessor<R, OptionType<PlanExpandType>, KT, V>;
    /** The lanes its tiles sit in, in order. */
    lanes?: PlanCaseAccessor<R, ArrayType<PlanLaneType>, KT, V>;
    /** The rows beneath each of its resources, over the resource's own row. */
    series?: readonly PlanSeriesValue<PlanAxisKindLiteral>[];
    /**
     * The child rows beneath each of its resources, after its `series` (#1541, U2): `Plan.children(field, [series…])`,
     * one or several — a resources series among them is where an event kind's `child` lands.
     */
    children?: PlanChildren<R, string, unknown, unknown> | readonly PlanChildren<R, string, unknown, unknown>[];
    /** How a resource with resources under it rolls their events into its bands. */
    rollup?: SubtypeExprOrValue<PlanRollupType> | PlanRollupLiteral;
    /** Whether a resource with rows beneath it starts folded — a constant, or per entry. */
    collapsed?: boolean | PlanCaseAccessor<R, BooleanType, KT, V>;
    /**
     * Its resources' own rows' strip (#1827), as a resources series' `summary` is: `Plan.heatCells(Plan.values(field,
     * draw))`, or a function of the row handed the case's value — each row then a group's row over the rows beneath it,
     * on which no event lands directly, and which a click folds and never selects; exclusive with `summaryAggregate`.
     * Refused beside what a group's row does not draw, as a resources series' is ({@link PlanResourcesSeriesConfig}).
     */
    summary?: PlanKindedAccessor<R, PlanHeatCellsInput<PlanAxisKindLiteral>, KT, V> | PlanValuesUse<"heat", R, PlanAxisKindLiteral, unknown, PlanFoldLiteral | undefined>;
    /** Its resources' own rows' strip worked out from the rows beneath each (#1827); exclusive with `summary`. */
    summaryAggregate?: SubtypeExprOrValue<PlanAggregateType> | PlanAggregateLiteral;
}

/**
 * `Plan.series.kinds`' cases (#1541, U2): one for every case of the field, a
 * case not drawn `false` — exhaustive, as an East `match` is, so a case the
 * variant gains fails to compile until it is listed.
 *
 * @typeParam R - The entry type
 * @typeParam KT - The entries' key type
 * @typeParam F - The variant field
 */
export type PlanKindsCases<R extends EastType, KT extends EastType, F extends string> = {
    readonly [T in keyof PlanVariantCases<R, F> & string]: PlanKindsCase<R, KT, PlanVariantCases<R, F>[T] & EastType> | false
};

// ============================================================================
// Build specs — how each series is built for a collection type
// ============================================================================

const PathType = ArrayType(StringType);
const IdOptType = OptionType(PlanRowIdType);

/**
 * The keys of the series a canvas leaves out (#1541, U3): what a viewer
 * switched off in the library's Series tab, or what the Plan's `hidden` names.
 * Every series' rows are made with it in hand — a series whose key it holds
 * makes none, its subtree's with them, and a `views` leaves out each member it
 * holds, the entry's children nesting under the first that is left.
 *
 * @internal
 */
export const PlanHiddenType = SetType(StringType);
/** Type representing {@link PlanHiddenType}. */
export type PlanHiddenType = typeof PlanHiddenType;

/** No series left out. */
const noneHidden = (): ExprType<PlanHiddenType> => East.value(new Set<string>(), PlanHiddenType);

/** A series' rows for entries of a collection, as one stream: `(collection, prefix path, parent id, hidden) → rows`. */
type EmitFn = ExprType<FunctionType<[EastType, ArrayType<StringType>, OptionType<PlanRowIdType>, PlanHiddenType], PlanRowsCollectionType>>;
/** A series' BLOCKS for entries of a collection (#823): `(collection, prefix path, parent id, hidden) → blocks`. */
type BlocksFn = ExprType<FunctionType<[EastType, ArrayType<StringType>, OptionType<PlanRowIdType>, PlanHiddenType], PlanBlocksType>>;
/** One entry's row: `(value, key, id, parent, hasChildren, collapsed) → row`. */
type EntryRowFn = ExprType<FunctionType<[EastType, EastType, PlanRowIdType, OptionType<PlanRowIdType>, BooleanType, BooleanType], PlanRowType>>;
/**
 * A test of one entry — its membership (`match`), its collapse (`collapsed`): `(value, key) → Boolean`, or, where its
 * accessor takes the path above the entry (#1831), `(value, key, above) → Boolean`, as {@link EntryTest} says.
 */
type TestFn = ExprType<FunctionType<[EastType, EastType], BooleanType>>;
/** A test of one entry, reified, and whether it takes the path above the entry (#1831). */
interface EntryTest {
    readonly fn: TestFn;
    readonly above: boolean;
}
/** An entry's children rows: `(value, key, id, path, hidden) → rows`. */
type ChildrenFn = ExprType<FunctionType<[EastType, EastType, PlanRowIdType, ArrayType<StringType>, PlanHiddenType], PlanRowsCollectionType>>;
/** An entry's step-downs' rows: `(value, key, parent, path, hidden) → rows` — nested under `parent`, or at the top under none. */
type StepsFn = ExprType<FunctionType<[EastType, EastType, OptionType<PlanRowIdType>, ArrayType<StringType>, PlanHiddenType], PlanRowsCollectionType>>;
/**
 * A series' writer for entries of a collection (#880): `(entry, key, path,
 * depth, series, gesture, carried) → the entry written`. `path[0 … depth)`
 * leads to the entry, and the row is the entry's own when `depth = |path|`,
 * else below it; `none` when no series here takes the gesture on that row.
 * The entry is a DETACHED value — a nested entry is written in place in its
 * collection, so only the entry itself is ever rebuilt. `carried` is the item
 * a move to another row carries between its writes (#825).
 */
type WriteFn = ExprType<FunctionType<[EastType, EastType, ArrayType<StringType>, IntegerType, StringType, PlanGestureType, PlanCarriedType], OptionType<EastType>>>;
/** An entry's own edit: `(entry, key, path, gesture, carried) → the entry written` — the row at `path` is this
 *  series' own — or `none` when its series declares no field for the gesture. */
type OwnEditFn = ExprType<FunctionType<[EastType, EastType, ArrayType<StringType>, PlanGestureType, PlanCarriedType], OptionType<EastType>>>;
/** A series' write at the top of a canvas — the series value's `write`: `(entry, key, row, gesture, carried) → the entry written`. */
type TopWriteFn = ExprType<FunctionType<[EastType, EastType, PlanRowIdType, PlanGestureType, PlanCarriedType], OptionType<EastType>>>;
/**
 * A series' rows for entries of a collection, made by one walk (#1847): `(collection, prefix path, parent id, hidden,
 * walk) → rows` — of this series and of the series beneath it, in the order its emitter makes them, each made by the
 * function its emitter makes it with: every row, as the emitter makes them; the rows a refill names, an entry at no
 * path the refill names passed by (#1438); or the rows that stand under the page's folds — {@link PlanWalkType} says
 * which.
 *
 * @internal
 */
export type WalkFn = ExprType<FunctionType<[EastType, ArrayType<StringType>, OptionType<PlanRowIdType>, PlanHiddenType, PlanWalkType], PlanRowsCollectionType>>;
/**
 * An entry's step-downs' rows by the walk: `(value, key, parent, path, hidden, walk, all) → rows` — {@link StepsFn}'s,
 * made by the walk given: every step's, or, `all` false, those of the steps beneath which a series that can pin a row
 * stands alone (#1847).
 */
type StepsWalkFn = ExprType<FunctionType<[EastType, EastType, OptionType<PlanRowIdType>, ArrayType<StringType>, PlanHiddenType, PlanWalkType, BooleanType], PlanRowsCollectionType>>;
/** A series' BLOCKS by its walk (#1847): `(collection, prefix path, parent id, hidden, walk) → blocks` — {@link BlocksFn}'s. */
type WalkBlocksFn = ExprType<FunctionType<[EastType, ArrayType<StringType>, OptionType<PlanRowIdType>, PlanHiddenType, PlanWalkType], PlanBlocksType>>;
/** The rows to make of one series, by their path's text: whether each has rows beneath it, as it was last made. */
const RefillRowsType = DictType(StringType, BooleanType);

/** One entry's row functions, built for one key type — what `views` calls per member. */
interface EntryParts {
    match: EntryTest | undefined;
    row: EntryRowFn;
}

/** Where a series' `case` draws from, recorded by `casedConfig` and `Plan.series.kinds`. */
interface PlanCaseSource {
    readonly kind: "key" | "field";
    readonly tag: string;
    readonly type: EastType;
}

/** Private carrier of {@link PlanCaseSource} from `casedConfig` / `createSeriesKinds` onto `PlanSeriesSpec`. */
const CASE_SOURCE = Symbol("PlanCaseSource");

/** Reads {@link PlanCaseSource} attached to a normalized series config, if any. */
function caseSourceOf(cfg: unknown): PlanCaseSource | undefined {
    return typeof cfg === "object" && cfg !== null ? (cfg as { readonly [CASE_SOURCE]?: PlanCaseSource })[CASE_SOURCE] : undefined;
}

/**
 * How a series is BUILT — recorded by its builder beside the East value, so a
 * parent can build it for its own collection type and the root can walk the
 * whole series tree.
 */
interface PlanSeriesSpec {
    /** The series key. */
    readonly key: string;
    /** The series title. */
    readonly title: string;
    /** The series' role line, as its builder was given it: what the Series tab lists it with (#1541). */
    readonly subtitle: string | undefined;
    /** Its icon, as its builder was given it; none, its kind's. */
    readonly icon: PlanIconInput | undefined;
    /** The series' kind. */
    readonly arm: PlanSeriesArm;
    /**
     * The key type its builder was given for its entries (`keyType`), where it was given one: a kinds block's is its
     * cases', and a section's its members', which draw the section's own entries. What a series built around others is
     * keyed by, so each of them is handed the key its accessors read.
     */
    readonly keyType: EastType | undefined;
    /** Which variant case (`case: tag` on a variant key, `case: [field, tag]`, or a `Plan.series.kinds` case) this series draws, if any. */
    readonly caseSource?: PlanCaseSource;
    /** The series nested inside this one — section / views members and step-down series — for the key walk. */
    readonly nested: readonly PlanSeriesSpec[];
    /** Whether the series declares `children`. */
    readonly nests: boolean;
    /** Whether the series uses `Plan.children.tree()` (flat parent-keyed children inside `Plan.series.tree`). */
    readonly treeChildren?: boolean;
    /** Metadata for a `Plan.series.tree` spec (`root.ts` builds `PlanTreeSeamType` from this). */
    readonly treeMeta?: PlanTreeSpecMeta;
    /** Whether a data series was given no `label`: allowed only beneath a resource, its rows named by its title (#1541). */
    readonly unlabelled?: boolean;
    /**
     * How many chart rows each of its entries makes, when every entry makes as many — a fact of its definition
     * (#1398): a chart series' entry one, a `views` entry one a chart member, a section's its members' together, `0`
     * where nothing in its tree is a chart. `undefined` where it varies by entry: a `match` — its own, or a chart
     * member's — on a series that makes one, children whose rows hold one (as many as the data's), or hand-built rows,
     * whose kinds the build does not see. What a block of its entries says (`PlanBlockType.charts`).
     */
    readonly charts: number | undefined;
    /** The named reads its own fields make (#1436) — its nested series' are theirs. */
    readonly reads: readonly PlanSeriesRead[];
    /** What a Plan holds to its rows' nested series index as it is built (#1435); none for hand-built rows. */
    readonly nest?: PlanSeriesNest;
    /** A `resources` series' or a `kinds` case's landing (#1541, U1): what the Plan places its event kinds' events by. */
    readonly landing?: PlanLanding;
    /** This series' rows for entries of `collection`, as ONE stream — what an
     *  entry's subtree holds when a step-down lays the series out below it. */
    emitter(collection: EastType, where: string): EmitFn;
    /** This series' BLOCKS for entries of `collection` — how it lays out at
     *  the top of the canvas, or inside a section there (#823). */
    blocks(collection: EastType, where: string): BlocksFn;
    /** A `views` member's single-entry row functions (data kinds only). */
    entryParts?(entry: EastType, key: EastType, where: string): EntryParts;
    /** A data series' children rows for entries keyed by `key` (`views` reuses it for its own children). */
    childrenFor?(key: EastType): ChildrenFn | undefined;
    /** A data series' step-downs' rows for entries keyed by `key`, under the row given, or none (a resources series reuses it). */
    stepsFor?(key: EastType): StepsFn | undefined;
    /** A data series' collapse for entries keyed by `key` (`views` reuses it for its first row). */
    collapsedFor?(key: EastType): EntryTest | undefined;
    /** This series' writer for entries of `collection` (#880) — `undefined` when nothing in its tree takes a gesture. */
    writer(collection: EastType, where: string): WriteFn | undefined;
    /** A data series' own edit for entries keyed by `key` (#880; `views` dispatches its members' by key) —
     *  `undefined` when it declares no `edit`. */
    ownFor?(key: EastType): OwnEditFn | undefined;
    /** Whether its own rows take gestures: a data series declaring `edit`, on its elements or its cells. */
    readonly edits?: boolean;
    /** Whether its rows can be pinned above the canvas (#1847): a chart series giving `pinned`. */
    readonly pins?: boolean;
    /**
     * Whether its walk makes the rows beneath each of its rows whole, where that row descends under the page's folds
     * (#1847): a row deriving from them ({@link derivesFrom}). What its walker reads, and what the seam says of the
     * series beneath it ({@link planSeriesDrawn}).
     */
    readonly derives?: boolean;
    /**
     * The series its walk makes beneath each of its rows, a group at a time (#1847): each step-down's series, and a
     * resource's own series together. What its walker walks them by, and what the seam says of each of them
     * ({@link planSeriesDrawn}). None where it makes none beneath its rows, or gives no walk.
     */
    readonly beneath?: readonly PlanWalkGroup[];
    /**
     * This series' rows for entries of `collection` by one walk (#1847): every row, the rows a refill names (#1438), or
     * the rows under the page's folds, of it and of the series beneath it, each made by the function its emitter makes
     * it with — `undefined` where it cannot make them a level at a time: a tree (its depth is its data's), or a series
     * beneath it that cannot. A series with no such member (a `views`, a `section`, hand-built rows) cannot.
     */
    walker?(collection: EastType, where: string): WalkFn | undefined;
    /** Its BLOCKS by its walk, laid out as `blocks` lays them out (#1847): `undefined` where it gives no walk. */
    walkBlocks?(collection: EastType, where: string): WalkBlocksFn | undefined;
    /** A data series' step-downs' rows by the walk for entries keyed by `key`, under the row given (a resources series
     *  reuses it) — `steps` none where it steps down nowhere, and `pins` whether a series that can pin stands beneath a
     *  step; `undefined` where a series beneath gives no walk. */
    walkStepsFor?(key: EastType): { readonly steps: StepsWalkFn | undefined; readonly pins: boolean } | undefined;
}

/**
 * What a series reads and how, as its build records it beside its spec
 * (#1435): what a Plan holds to its rows' nested series index as it is built,
 * whatever TypeScript could see.
 *
 * @internal
 */
export interface PlanSeriesNest {
    /** The entry type its accessors read; none for a section, which reads nothing of its own. */
    readonly rowType: EastType | undefined;
    /** Its entries' key type, as its accessors take it. */
    readonly keyType: EastType;
    /** Each of its config's functions of the row, by the field it is given as: what a Plan walks for a collection read in a function. */
    readonly accessors: readonly {
        readonly via: string;
        readonly fn: (node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>) => unknown;
    }[];
    /** A tree's field: more of its own entries, beneath each. */
    readonly tree: string | undefined;
    /** Each step-down: the field it steps down to, or the function of the row computing its rows, and its series. */
    readonly steps: readonly PlanSeriesNestStep<PlanSeriesSpec>[];
    /** The series over its own entries: a section's or a views' members. */
    readonly members: readonly PlanSeriesSpec[];
    /** The aggregate its row derives its children's numbers by: a heat's or a table's, a group's `summaryAggregate`. */
    readonly aggregate: string | undefined;
    /** Whether the aggregate subtotals its own values over a tree (a heat's, a table's), and not only a step-down's (a group's). */
    readonly subtotalsOwn: boolean;
    /** What its runs roll up into its bands by: a span's, with children or a `rollup` declared. */
    readonly rollup: string | undefined;
}

/**
 * One step-down of a series (#1435): the field it steps down to, or the
 * function of the row computing its rows, and its series.
 *
 * @typeParam S - What each series is given as
 * @internal
 */
export interface PlanSeriesNestStep<S> {
    /** The field of the row holding the child rows; none for computed ones. */
    readonly field: string | undefined;
    /** The function of the row computing them, where they are computed. */
    readonly of: ((node: ExprType<EastType>, key: ExprType<EastType>) => unknown) | undefined;
    /** Its series. */
    readonly series: readonly S[];
}

/**
 * The facts a Plan holds to its rows' nested series index (#1435), off the
 * spec a `Plan.series.*` builder recorded.
 *
 * @internal
 */
export interface PlanSeriesNestFacts {
    /** The series' key. */
    readonly key: string;
    /** Its kind. */
    readonly arm: PlanSeriesArm;
    /** The named reads its own fields make. */
    readonly reads: readonly PlanSeriesRead[];
    /** What it reads and how. */
    readonly nest: PlanSeriesNest | undefined;
}

/**
 * A series the Plan's event kinds land on (#1541, U1): a `Plan.series.resources`
 * series, or a case of `Plan.series.kinds`. Its rows are the resources: an
 * event kind whose `resource.of` names its key lands each event on the row
 * whose key its field holds.
 *
 * @internal
 * @property key - Its key: what `of` names
 * @property title - Its name: how the Plan names its rows to a viewer
 * @property icon - Its icon, as given; none, the resources' own
 * @property keyType - Its rows' key type: what an event's resource field holds
 * @property rowType - Its rows' type
 * @property lanes - Whether it declares its tiles' lanes
 * @property series - Its own series' keys: the rows beneath each of its resources
 */
export interface PlanLanding {
    readonly key: string;
    readonly title: string;
    readonly icon: PlanIconInput | undefined;
    readonly keyType: EastType;
    readonly rowType: EastType;
    readonly lanes: boolean;
    readonly series: readonly string[];
    /** Whether its own row is drawn: a case with `row: false` draws none, so nothing lands on it (U2). */
    readonly row: boolean;
    /** Whether its own row draws a summary, a group's row (#1827): no event lands on it directly. Left out, none. */
    readonly summary?: boolean;
}

/**
 * A landing where the series tree holds it (#1541, U3): with the series it is
 * nested in, any of which a viewer hiding hides its rows with it, and whether
 * its resources are the canvas's own entries.
 *
 * @internal
 * @property within - The keys of the series it is nested in, outermost first
 * @property top - Whether its resources are the canvas's own entries — it is at the top of the series list, a case of a
 *   kinds block there, which deals the entries out, or a member of a section there, which draws them — so one is found
 *   by its key among them; beneath another series' rows, each is no entry of theirs
 * @property depth - How many steps its rows' paths hold: one at the top, and one more beneath each series that nests its
 *   own beneath each of its rows — a kinds block and a section deal out or draw their own entries, and add none
 */
export interface PlanTreeLanding extends PlanLanding {
    readonly within: readonly string[];
    readonly top: boolean;
    readonly depth: number;
}

/** Every series value a builder made, with its build spec. */
const SPECS = new WeakMap<object, PlanSeriesSpec>();

/** A spec's facts for the nested checks (#1435). */
function nestFactsOf(spec: PlanSeriesSpec): PlanSeriesNestFacts {
    return { key: spec.key, arm: spec.arm, reads: spec.reads, nest: spec.nest };
}

/**
 * The facts a Plan holds to its rows' nested series index (#1435), of a
 * series value a `Plan.series.*` builder made, and of each series its spec
 * nests: `facts(spec)` for any of them.
 *
 * @param series - The series value
 * @returns Its facts; `undefined` for a value no builder made in place (a bound or stored one)
 * @internal
 */
export function planSeriesNestOf(series: unknown): PlanSeriesNestFacts | undefined {
    const spec = specOf(series);
    return spec === undefined ? undefined : nestFactsOf(spec);
}

/**
 * The facts of the series a spec nests (#1435), as {@link planSeriesNestOf} gives them.
 *
 * @param nest - A series' nest
 * @returns Its step-downs' series and its members, each with its facts
 * @internal
 */
export function planNestedSeriesFacts(nest: PlanSeriesNest): {
    readonly steps: readonly PlanSeriesNestStep<PlanSeriesNestFacts>[];
    readonly members: readonly PlanSeriesNestFacts[];
} {
    return {
        steps: nest.steps.map((step) => ({ field: step.field, of: step.of, series: step.series.map(nestFactsOf) })),
        members: nest.members.map(nestFactsOf),
    };
}

/** The spec of a series value a `Plan.series.*` builder made, if it was one. */
function specOf(s: unknown): PlanSeriesSpec | undefined {
    return typeof s === "object" && s !== null ? SPECS.get(s) : undefined;
}

/** A series value inside a composite series — it must come from a builder, since the parent builds it for its own entries. */
function nestedSpec(s: unknown, where: string): PlanSeriesSpec {
    const spec = specOf(s);
    if (spec === undefined) {
        throw new Error(
            `${where}: a nested series must be a \`Plan.series.*\` value written in place — the parent builds it ` +
            "for its own entries, so a series bound to a variable elsewhere cannot be nested here");
    }
    return spec;
}

/** A readable name for a series, in messages. */
function nameOf(spec: Pick<PlanSeriesSpec, "arm" | "title">): string {
    return `${spec.arm} "${spec.title}"`;
}

/** A collection type's entry and key types — a `Dict`'s value and key, an `Array`'s element and `Integer` index. */
function shapeOf(collection: EastType, where: string): { entry: EastType; key: EastType } {
    if (collection.type === "Dict") return { entry: collection.value, key: collection.key };
    if (collection.type === "Array") return { entry: collection.value, key: IntegerType };
    throw new Error(`${where}: entries come from a Dict (keyed) or an Array (by index) — got a ${collection.type}`);
}

/**
 * An entry as an accessor receives it: its node, where the rows nest more of
 * themselves — a recursive entry's fields are read off its node at every
 * depth — else the entry itself.
 *
 * @param rowType - The entry type
 * @returns The node of an entry value
 */
function entryNodeOf(rowType: EastType): (value: ExprType<EastType>) => ExprType<EastType> {
    const recursive = (rowType as { type: string }).type === "Recursive";
    return (value) => (recursive ? (value as unknown as RecursiveExpr<EastType>).unwrap() as ExprType<EastType> : value);
}

/** Refuse a collection whose entries are not the series' entry type. */
function assertEntry(entry: EastType, rowType: EastType, where: string): void {
    if (!isTypeEqual(entry, rowType)) {
        throw new Error(
            `${where}: the series is built over one entry type and applied to entries of another — ` +
            `pass the entries' own type as the series' first argument`);
    }
}


/**
 * A series' rows as ONE block (#823) — a data series' entries (`fixed: false`),
 * or rows no entry produces (`fixed: true`: hand-built rows), under the parent
 * the block nests in.
 *
 * A series the canvas leaves out (#1541, U3) makes no block: its key is in
 * `hidden`.
 *
 * @param collection - The collection type the rows are built for
 * @param key - The series' key
 * @param rows - The series' rows emitter for that collection
 * @param fixed - Whether no entry produces the rows
 * @param charts - How many chart rows each entry makes, when every entry makes as many (#1398) — a fixed block's none;
 *   or, where what is left out changes it (a `views` with a chart member), the count from what is hidden
 * @returns The block list's emitter
 */
function oneBlock(collection: EastType, key: string, rows: EmitFn, fixed: boolean, charts: BlockCharts): BlocksFn {
    const ChartsType = OptionType(IntegerType);
    return East.function([collection, PathType, IdOptType, PlanHiddenType], PlanBlocksType, ($, coll, prefix, parent, hidden) => {
        const out = $.let([], PlanBlocksType);
        $.if(hidden.has(key).not(), ($2) => {
            const each = $2.let(blockCharts(charts, fixed, hidden), ChartsType);
            $2(out.pushLast(East.value({ fixed, parent, charts: each, rows: rows(coll, prefix, parent, hidden) }, PlanBlockType)));
        });
        return out;
    }) as unknown as BlocksFn;
}

/**
 * A series' rows by its walk as ONE block (#1847), laid out as {@link oneBlock} lays out its emitter's: its entries'
 * rows under the parent the block nests in, a series the canvas leaves out making none.
 *
 * @param collection - The collection type the rows are built for
 * @param key - The series' key
 * @param rows - The series' walk for that collection
 * @param charts - How many chart rows each entry makes, as {@link oneBlock} takes it
 * @returns The block list's walk
 */
function walkBlock(collection: EastType, key: string, rows: WalkFn, charts: BlockCharts): WalkBlocksFn {
    const ChartsType = OptionType(IntegerType);
    return East.function([collection, PathType, IdOptType, PlanHiddenType, PlanWalkType], PlanBlocksType, ($, coll, prefix, parent, hidden, walk) => {
        const out = $.let([], PlanBlocksType);
        $.if(hidden.has(key).not(), ($2) => {
            const each = $2.let(blockCharts(charts, false, hidden), ChartsType);
            $2(out.pushLast(East.value({ fixed: false, parent, charts: each, rows: rows(coll, prefix, parent, hidden, walk) }, PlanBlockType)));
        });
        return out;
    }) as unknown as WalkBlocksFn;
}

/**
 * How many chart rows each entry of a block makes (#1398): a number when every entry makes as many, `undefined` where
 * it varies by entry, or — where what is left out changes it (a `views` with a chart member) — the count from what is
 * hidden.
 */
type BlockCharts = number | undefined | ((hidden: ExprType<PlanHiddenType>) => ExprType<OptionType<IntegerType>>);

/**
 * A block's `charts` (#1398): the count from what is hidden, or the fixed count — none for a fixed block, which no entry
 * makes, or where the count varies by entry.
 *
 * @param charts - How many chart rows each entry makes
 * @param fixed - Whether no entry produces the block's rows
 * @param hidden - What the canvas leaves out
 * @returns The block's `charts`
 */
function blockCharts(charts: BlockCharts, fixed: boolean, hidden: ExprType<PlanHiddenType>): ExprType<OptionType<IntegerType>> {
    return typeof charts === "function" ? charts(hidden) : East.value(fixed || charts === undefined ? none : some(BigInt(charts)), OptionType(IntegerType));
}

/**
 * The chart rows an entry makes across a list of series, when each makes a fixed number (#1398).
 *
 * @param specs - The series
 * @returns Their sum; `undefined` where one of them varies by entry
 */
function chartsOf(specs: readonly Pick<PlanSeriesSpec, "charts">[]): number | undefined {
    let sum = 0;
    for (const spec of specs) {
        if (spec.charts === undefined) return undefined;
        sum += spec.charts;
    }
    return sum;
}

/**
 * How many chart rows each entry of a series makes (#1398): its own rows' and those below them — where the rows
 * below hold any, as many as the data's children, which no definition fixes — and a `match` deciding by entry
 * whether it makes them.
 *
 * @param own - The chart rows its entry's own rows make: `undefined` where they vary by entry
 * @param below - The chart rows its children's rows hold for each child: `0` where they hold none, else how many
 *   (`undefined` where that varies)
 * @param matched - Whether a `match` decides which entries it takes
 * @returns The entry's chart rows; `undefined` where they vary by entry
 */
function entryCharts(own: number | undefined, below: number | undefined, matched: boolean): number | undefined {
    // Rows below an entry come one set a child, and the data decides how many children an entry has.
    if (own === undefined || below !== 0) return undefined;
    // A match makes an entry's rows or none — as many either way only when they hold no chart.
    return matched && own > 0 ? undefined : own;
}

/** A cache of built functions by East type. */
class ByType<T> {
    private readonly entries: { type: EastType; value: T }[] = [];
    get(type: EastType, build: () => T): T {
        const hit = this.entries.find((e) => isTypeEqual(e.type, type));
        if (hit !== undefined) return hit.value;
        const value = build();
        this.entries.push({ type, value });
        return value;
    }
}

/** Build `fn`, naming the series and the key type when its accessors do not build for it. */
function building<T>(where: string, keyType: EastType, fn: () => T): T {
    try {
        return fn();
    } catch (err) {
        const kt = (keyType as { type: string }).type;
        const reason = err instanceof Error ? err.message : String(err);
        throw new Error(
            `${where}: its accessors do not build for entries keyed by ${kt} (${reason}) — the key an accessor ` +
            `receives is the collection's: the source's key, a Dict child's key, or an Array child's Integer ` +
            "index. Declare the key type the accessors expect with `keyType`, or leave the key unread.");
    }
}

// ── The path above an entry (#1831) ──────────────────────────────────────────

/**
 * Whether a function of the row takes the path above its entry (#1831): it
 * declares a parameter past the ones it is always handed — the row and its
 * key, the case's value after them in a series that names a case, a dropped
 * card before them in `create`. An East function (`East.function`) declares
 * its inputs, which its type holds; any other function the parameters
 * JavaScript counts, those before a rest parameter or the first with a
 * default. One that declares none is called as it was ({@link callOfRow}), so
 * a series none of whose functions takes the path builds what it built before
 * the path was offered.
 *
 * @param fn - The function, as given; anything else takes nothing
 * @param handed - How many arguments it is handed before the path
 * @returns Whether it takes the path
 */
function takesPath(fn: unknown, handed: number): boolean {
    if (typeof fn !== "function") return false;
    // An East function is called through a wrapper that declares no parameter of its own: its type says what it takes.
    if (fn instanceof Expr) return (Expr.type(fn) as unknown as { inputs: readonly EastType[] }).inputs.length > handed;
    return fn.length > handed;
}

/**
 * Calls a function of the row as it declares (#1831): with the path above its
 * entry after the arguments it is always handed, where it takes the path —
 * and with those arguments alone where it does not, exactly as it was called
 * before the path was offered. An East function among them is called with as
 * many arguments as it has inputs.
 *
 * @typeParam T - What it returns
 * @param fn - The function, as given
 * @param handed - The arguments it is always handed: the row and its key, and the case's value or the drop where it is handed them
 * @param above - The path above the entry; none where no function beside it takes the path
 * @returns What it returns
 * @internal
 */
export function callOfRow<T>(fn: (...args: never[]) => T, handed: readonly unknown[], above: ExprType<ArrayType<StringType>> | undefined): T {
    const call = fn as unknown as (...args: unknown[]) => T;
    return above !== undefined && takesPath(fn, handed.length) ? call(...handed, above) : call(...handed);
}

/**
 * The functions of the row a series' row is made by (#1831): its gutter's, its
 * kind's and its elements' given as functions. Its `match` and `collapsed` are
 * tests of their own.
 */
const ROW_FUNCTIONS: readonly string[] = [
    "label", "sub", "value", "status", "expand", "lanes", "pinned",
    "runs", "decisions", "ports", "events", "markers", "chips", "marks", "cells", "series", "layers", "summary",
];

/**
 * Whether a function a series' row is made by takes the path above its entry
 * (#1831): the row's function then reads it once, off the row's own path.
 *
 * @param cfg - The series' config, as the build reads it
 * @returns Whether one of {@link ROW_FUNCTIONS} takes the path
 */
function rowTakesPath(cfg: object): boolean {
    return ROW_FUNCTIONS.some((name) => takesPath((cfg as Record<string, unknown>)[name], 2));
}

/**
 * The path above an entry, from its row's path (#1831): the keys of the
 * entries above it, its own key left off.
 *
 * @param path - The path of the entry's row
 * @returns The path above it
 */
function aboveIn(path: ExprType<ArrayType<StringType>>): ExprType<ArrayType<StringType>> {
    return path.slice(0n, path.size().subtract(1n));
}

/**
 * A test of an entry reified for entries keyed by `kt` (#1831):
 * `(value, key) → Boolean`, or, where `accessor` takes the path above the
 * entry, `(value, key, above) → Boolean`.
 *
 * @param rowType - The entry type
 * @param kt - The entries' key type
 * @param accessor - The accessor the test reads, as given: whether it takes the path decides the test's parameters
 * @param body - The test, from the entry as stored, its key and the path above it — none where the accessor takes none
 * @returns The test
 */
function entryTest(
    rowType: EastType, kt: EastType, accessor: unknown,
    body: (value: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>> | undefined) => SubtypeExprOrValue<BooleanType>,
): EntryTest {
    const above = takesPath(accessor, 2);
    const fn = above
        ? East.function([rowType, kt, PathType], BooleanType, (_$, value, key, path) => body(value, key, path))
        : East.function([rowType, kt], BooleanType, (_$, value, key) => body(value, key, undefined));
    return { fn: fn as unknown as TestFn, above };
}

/**
 * A test of an entry bound in a block, as its callers call it (#1831):
 * `(value, key, above)`, the path handed on only where the test takes it.
 *
 * @param bound - The test, bound in the block
 * @param above - Whether it takes the path
 * @returns The call
 */
function tested(bound: TestFn, above: boolean): (value: unknown, key: unknown, path: ExprType<ArrayType<StringType>>) => ExprType<BooleanType> {
    const call = bound as unknown as (...args: unknown[]) => ExprType<BooleanType>;
    return above ? (value, key, path) => call(value, key, path) : (value, key) => call(value, key);
}

// ── One walk (#1847) ──────────────────────────────────────────────────────────

/**
 * The walk that makes every row (#1847): what the canvas's rows are made by, and what a row derived from the rows
 * beneath it walks them by.
 *
 * @returns The walk
 */
function wholeWalk(): ExprType<PlanWalkType> {
    return East.value({ named: none, folds: none, depth: 0n, shows: true }, PlanWalkType);
}

/**
 * What a walk asks of a refill (#1847), read once before its loop.
 *
 * @property named - Whether it makes the rows a refill names
 * @property refill - The refill: one naming nothing where it makes every row, or the rows under the page's folds
 */
interface WalkNamed {
    readonly named: ExprType<BooleanType>;
    readonly refill: ExprType<PlanRefillType>;
}

/**
 * What a walk asks of a refill, read once in the block a walk's loop is in (#1847).
 *
 * @param $ - The block
 * @param walk - The walk
 * @returns Whether it names rows, and the refill
 */
function walkNamed<B extends EastType>($: BlockBuilder<B>, walk: ExprType<PlanWalkType>): WalkNamed {
    const named = $.let(walk.named.hasTag("some"), BooleanType);
    const refill = $.let(walk.named.match({
        some: (_$2, asked) => asked,
        none: () => East.value({ rows: new Map(), at: new Set<string>(), through: new Set<string>(), roots: new Set<string>() }, PlanRefillType),
    }), PlanRefillType);
    return { named, refill };
}

/**
 * What a walk asks of the page's folds (#1847), read once before the loop of a series with rows beneath its own.
 *
 * @property shown - Whether it makes the rows under the page's folds
 * @property folds - The folds: none folded, toggled or stepped through where it does not
 * @property toggles - Whether the viewer toggled any row: a row's id is printed only then
 * @property descends - Whether it descends beneath every row it makes, whatever the paths say: made whole, or under the
 *   folds where its rows show. A refill descends beneath the entries it steps through alone (#1438), and the page's folds
 *   beneath the paths they step through too
 * @property printing - Whether each entry's path is printed: a refill names rows by it, and the folds step through paths
 *   by it, where they hold any
 */
interface WalkFolds {
    readonly shown: ExprType<BooleanType>;
    readonly folds: ExprType<PlanFoldsType>;
    readonly toggles: ExprType<BooleanType>;
    readonly descends: ExprType<BooleanType>;
    readonly printing: ExprType<BooleanType>;
}

/**
 * What a walk asks of the page's folds, read once in the block a walk's loop is in (#1847).
 *
 * @param $ - The block
 * @param walk - The walk
 * @param named - Whether it names rows ({@link walkNamed})
 * @returns What the folds ask
 */
function walkFolds<B extends EastType>($: BlockBuilder<B>, walk: ExprType<PlanWalkType>, named: ExprType<BooleanType>): WalkFolds {
    const shown = $.let(walk.folds.hasTag("some"), BooleanType);
    const folds = $.let(walk.folds.match({
        some: (_$2, held) => held,
        none: () => East.value({ toggled: new Map(), standing: none, through: new Set<string>() }, PlanFoldsType),
    }), PlanFoldsType);
    const toggles = $.let(folds.toggled.size().greater(0n), BooleanType);
    const descends = $.let(named.not().and(() => shown.not().or(() => walk.shows)), BooleanType);
    const printing = $.let(named.or(() => folds.through.size().greater(0n)), BooleanType);
    return { shown, folds, toggles, descends, printing };
}

/**
 * An entry's path as a walk reads it (#1847): East's print of it, where the walk names rows or steps through paths by
 * it; else nothing, so a walk the page asked nothing of prints no path.
 *
 * @param $ - The block the entry is walked in
 * @param printing - Whether the walk reads paths
 * @param path - The entry's path
 * @returns Its text, or the empty string
 */
function pathText<B extends EastType>($: BlockBuilder<B>, printing: ExprType<BooleanType>, path: ExprType<ArrayType<StringType>>): ExprType<StringType> {
    return $.let(printing.ifElse(() => East.print(path), () => East.value("", StringType)), StringType);
}

/**
 * The walk handed beneath a row (#1847): under the page's folds, a level down, its rows showing where this row shows
 * and is open — its fold the viewer's toggle for it where the page holds any, else what Collapse all or Expand all left
 * standing by its depth, else what it declares; made whole or named, the walk itself.
 *
 * @param $ - The block the row is made in
 * @param walk - The walk the row is made by
 * @param asks - What the walk asks of the folds ({@link walkFolds})
 * @param id - The row's id: the viewer's toggle is by its print
 * @param fold - Whether the row declares itself folded
 * @returns The walk beneath it
 */
function walkBeneath<B extends EastType>(
    $: BlockBuilder<B>, walk: ExprType<PlanWalkType>, asks: WalkFolds, id: ExprType<PlanRowIdType>, fold: ExprType<BooleanType>,
): ExprType<PlanWalkType> {
    return $.let(asks.shown.ifElse(($2) => {
        const stands = $2.let(asks.folds.standing.match({ some: (_$3, levels) => walk.depth.greaterEqual(levels), none: () => fold }), BooleanType);
        const folded = $2.let(asks.toggles.ifElse(
            () => asks.folds.toggled.tryGet(East.print(id)).match({ some: (_$3, toggled) => toggled, none: () => stands }),
            () => stands), BooleanType);
        return East.value({ named: none, folds: walk.folds, depth: walk.depth.add(1n), shows: walk.shows.and(() => folded.not()) }, PlanWalkType);
    }, () => walk), PlanWalkType);
}

/**
 * Whether a series that can pin a row stands in a list of series, or beneath one of them (#1847): a pinned row draws
 * above the canvas whatever is folded over it, so a walk under the page's folds makes it wherever it stands.
 *
 * @param specs - The series
 * @returns Whether one of them, or one nested in one of them, can pin
 */
function pinsIn(specs: readonly PlanSeriesSpec[]): boolean {
    return specs.some((spec) => spec.pins === true || pinsIn(spec.nested));
}

/**
 * Series a walk makes together beneath a row of the series they nest in (#1847): a step-down's, or a resource's own
 * series. Under the page's folds they are made where that row descends, and — where a series that can pin a row stands
 * among them, or beneath one of them — wherever it stands.
 *
 * @property series - The series
 * @property pins - Whether the walk makes them beneath a row that does not descend ({@link pinsIn})
 */
interface PlanWalkGroup {
    readonly series: readonly PlanSeriesSpec[];
    readonly pins: boolean;
}

/**
 * Series a walk makes together beneath a row (#1847), with whether it makes them however that row is folded.
 *
 * @param series - The series
 * @returns The group
 */
function walkGroup(series: readonly PlanSeriesSpec[]): PlanWalkGroup {
    return { series, pins: pinsIn(series) };
}

/**
 * Whether a data series' row derives from the rows beneath it (#1847): a span's bands, a heat's or a table's aggregate
 * over its children, a group's `summaryAggregate` — given as a literal or in East. Its walk makes the rows beneath it
 * whole, where it descends, as the page reads them all.
 *
 * @param recipe - What its kind contributes to its row
 * @returns Whether it derives
 */
function derivesFrom(recipe: KindRecipe): boolean {
    return "rollup" in recipe || "aggregate" in recipe;
}

/**
 * Whether any direct drawn child of a landing series (crossing transparent `kinds` / `row: false` wrappers) derives
 * its own cells from rows beneath it (#1847): a `heat` / `table` / `group` with an aggregate or rollup, or a nested
 * `resources` / `kinds` case with `summaryAggregate`. When a `resources` / `kinds` row with `summaryAggregate` sits
 * above such a child, making the child alone without descending beneath it would leave the child's derived cells — and
 * therefore this row's collapsed summary strip — blank.
 *
 * @param specs - The series nested directly beneath the landing row
 * @returns Whether any direct drawn child derives from rows beneath it
 */
function childDerives(specs: readonly PlanSeriesSpec[]): boolean {
    for (const s of specs) {
        const draws = s.arm !== "kinds" && s.landing?.row !== false;
        if (!draws) {
            if (childDerives(s.nested)) return true;
            continue;
        }
        if (s.derives === true || s.nest?.aggregate !== undefined) return true;
    }
    return false;
}

// ── Writing a gesture back (#880) ─────────────────────────────────────────────

/**
 * How an accessor reaches the collection it returns, when a write can follow
 * it: a field of the entry (through a recursive entry's node), or the entry
 * itself.
 */
type ChildRef = { readonly kind: "field"; readonly field: string } | { readonly kind: "self" };

/**
 * How `accessor` reaches the child collection it returns, read off the
 * expression it builds (#880): a plain field of the entry (`r => r.children`,
 * `Plan.children(r => r.presses, …)`), or the entry itself (`g => g`). A write
 * follows either back into the entry. Anything else — a filtered or computed
 * collection — is a copy a write would be lost in, and is `undefined`.
 *
 * @param rowType - The entry type
 * @param keyType - The entries' key type
 * @param accessor - The accessor, over the entry (its node, when recursive) and key
 * @returns How it reaches its collection, or `undefined` when a write cannot follow it
 */
function childRefOf(
    rowType: EastType,
    keyType: EastType,
    accessor: (v: ExprType<EastType>, k: ExprType<EastType>) => Expr,
): ChildRef | undefined {
    const nodeOf = entryNodeOf(rowType);
    let found: ChildRef | undefined;
    East.function([rowType, keyType], undefined, (_$, v, k) => {
        const node = nodeOf(v);
        const out = accessor(node, k);
        const ast = Expr.ast(out) as unknown as { ast_type: string; field?: string; struct?: unknown };
        const param = Expr.ast(v as unknown as Expr) as unknown;
        const nodeAst = Expr.ast(node as unknown as Expr) as unknown;
        if (ast === param || ast === nodeAst) found = { kind: "self" };
        else if (ast.ast_type === "GetField" && ast.field !== undefined && (ast.struct === nodeAst || ast.struct === param)) {
            found = { kind: "field", field: ast.field };
        }
        return out;
    });
    return found;
}

/** Each key type's segment reader, built once. */
const segmentKeys = new ByType<ExprType<FunctionType<[StringType], EastType>>>();

/**
 * A path segment read back as its collection's key (#880) — the inverse of
 * {@link keyText}: a String key as it is, any other key its `.east` text
 * parsed (an `Array` child's segment is its Integer index).
 *
 * @param keyType - The collection's key type
 * @returns `(segment) → key`
 */
function segmentKeyOf(keyType: EastType): ExprType<FunctionType<[StringType], EastType>> {
    return segmentKeys.get(keyType, () => ((keyType as { type: string }).type === "String"
        ? East.function([StringType], StringType, (_$, s) => s)
        : East.function([StringType], keyType, (_$, s) => s.parse(keyType))) as unknown as ExprType<FunctionType<[StringType], EastType>>);
}

/**
 * A child collection's part of a write (#880) — whether it holds a key, its
 * entry at it, and that entry written back in place. A `Dict` by key; an
 * `Array` by index.
 */
function collectionOps(collection: EastType): {
    has: (coll: ExprType<EastType>, key: ExprType<EastType>) => ExprType<BooleanType>;
    get: (coll: ExprType<EastType>, key: ExprType<EastType>) => ExprType<EastType>;
    put: (coll: ExprType<EastType>, key: ExprType<EastType>, value: ExprType<EastType>) => ExprType<EastType>;
} {
    if ((collection as { type: string }).type === "Dict") {
        const dict = (c: ExprType<EastType>) => c as unknown as ExprType<DictType<EastType, EastType>>;
        return {
            has: (c, k) => dict(c).has(k),
            get: (c, k) => dict(c).get(k) as ExprType<EastType>,
            put: (c, k, v) => dict(c).update(k, v) as unknown as ExprType<EastType>,
        };
    }
    const array = (c: ExprType<EastType>) => c as unknown as ExprType<ArrayType<EastType>>;
    const index = (k: ExprType<EastType>) => k as unknown as ExprType<IntegerType>;
    return {
        has: (c, k) => index(k).greaterEqual(0n).and(() => index(k).less(array(c).size())),
        get: (c, k) => array(c).get(index(k)) as ExprType<EastType>,
        put: (c, k, v) => array(c).update(index(k), v) as unknown as ExprType<EastType>,
    };
}

/**
 * What a data series' kind contributes to its entry row — the kind, and any
 * row fact beyond the shared envelope.
 */
interface KindRecipe {
    arm: PlanSeriesArm;
    /** The row's kind, from the entry (a recursive entry's node), its key, whether it has child rows, the entry as stored,
     *  and the path above the entry, which its functions of the row are handed where they take it (#1831) — none where
     *  none of them takes it. */
    kind(
        node: ExprType<EastType>, key: ExprType<EastType>, hasChildren: ExprType<BooleanType>, value: ExprType<EastType>,
        above: ExprType<ArrayType<StringType>> | undefined,
    ): ExprType<PlanRowKindType>;
    /** The row's `pinned`, when the kind reads one (chart). */
    pinned?(value: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>> | undefined): SubtypeExprOrValue<BooleanType>;
    /** Gutter legend chips (chart). */
    swatches?: PlanGutterFields["swatches"];
    /** What a gesture writes (#880, #825, #1436) — the kinds holding things people drag: the declaration, and the
     *  element field whose read names the collection and its times. */
    edit?: EditRecipe | undefined;
    /** The named reads its fields make (#1436). */
    reads?: readonly PlanSeriesRead[];
    /** The table positions whose values take typed numbers (#1436). */
    values?: readonly ValuesEditRecipe[];
    /** The aggregate its row derives its children's numbers by (#1435): a heat's or a table's, a group's `summaryAggregate`; unknown for one given in East. */
    aggregate?: string | undefined;
    /** Whether the aggregate subtotals its own values over a tree (#1435): a heat's or a table's, not a group's. */
    subtotalsOwn?: boolean;
    /** What its runs roll up into its bands by (#1435): a span's, with children or a `rollup` declared; unknown for one given in East. */
    rollup?: string | undefined;
}

/** A table position whose values take typed numbers (#1436): where it sits, and the read naming its collection. */
interface ValuesEditRecipe {
    /** Its index among the row's table series — `0` for a row's `cells`. */
    readonly position: number;
    /** The values read its cells make. */
    readonly read: PlanValuesReadSpec;
}

/** A series' `edit`, beside the element field it writes through (#1436). */
interface EditRecipe {
    /** The declaration. */
    readonly edit: AnyEdit;
    /** The element field: `runs`, `events`, `chips` or `marks`. */
    readonly elements: "runs" | "events" | "chips" | "marks";
    /** The times its elements take, for the message. */
    readonly times: "{ from, to }" | "{ at }";
    /** The element field as given. */
    readonly input: unknown;
}

/** The item field types a move can write an instant into (#825, #1436). */
const INSTANT_FIELD_TYPES: readonly EastType[] = [DateTimeType, FloatType, IntegerType, StringType, PlanInstantType, OptionType(DateTimeType)];

/** Print an item type as the text rows of one item type share (#825) — East's own printer over its type value. */
const printType = printFor(EastTypeType);

/**
 * What a move writes on a series' rows (#825, #1436): the item's instant
 * fields, named by its elements' read.
 */
interface MoveFields {
    /** The item type. */
    item: StructType;
    /** The start field (a point element's one instant) and its type. */
    start: { name: string; type: EastType };
    /** The end field and its type — two-ended elements only. */
    end: { name: string; type: EastType } | undefined;
    /** The row facts: the item type's text, and whether its elements have two ends. */
    edits: { items: string; resize: boolean };
}

/**
 * What a move writes, from the read that names the collection (#1436) — its
 * times, checked against the item type by the read's build.
 *
 * @param read - The elements' read
 * @param item - The collection's item type
 * @returns The move's fields
 */
function moveFieldsOf(read: PlanItemsReadSpec, item: StructType): MoveFields {
    const field = (name: string) => ({ name, type: item.fields[name] as EastType });
    const times = read.times;
    const edits = { items: printType(toEastTypeValue(item)), resize: !("at" in times) };
    return "at" in times
        ? { item, start: field(times.at), end: undefined, edits }
        : { item, start: field(times.from), end: field(times.to), edits };
}

/** Each instant field type's converter, built once (#825). */
const instantConverters = new ByType<ExprType<FunctionType<[PlanInstantType], OptionType<EastType>>>>();

/**
 * The converter from an axis instant into an item field's type (#825): the
 * instant on the arm the field holds — a time instant's DateTime (an `Option`
 * of one takes it as `some`, #1436), a number instant's Float (an Integer field
 * takes it rounded, half away from zero), an ordinal instant's String, or the
 * instant itself — else `none`.
 *
 * @param fieldType - The field's type (one of {@link INSTANT_FIELD_TYPES})
 * @returns `(instant) → Option<field>`
 */
function instantInto(fieldType: EastType): ExprType<FunctionType<[PlanInstantType], OptionType<EastType>>> {
    return instantConverters.get(fieldType, () => {
        const out = OptionType(fieldType);
        const kind = (fieldType as { type: string }).type;
        const whole = isTypeEqual(fieldType, PlanInstantType);
        const optional = isTypeEqual(fieldType, OptionType(DateTimeType));
        return East.function([PlanInstantType], out, ($, t) => {
            const result = $.let(none, out);
            if (whole) {
                $.assign(result, some(t));
                return result;
            }
            $.match(t, {
                time: ($2, d) => {
                    if (kind === "DateTime") $2.assign(result, some(d));
                    // An Option of a DateTime holds the instant as `some` (#1436).
                    if (optional) $2.assign(result, some(some(d)));
                },
                number: ($2, n) => {
                    if (kind === "Float") {
                        $2.assign(result, some(n));
                    } else if (kind === "Integer") {
                        const rounded = $2.let(n.greaterEqual(0).ifElse(
                            () => n.add(0.5).subtract(n.add(0.5).remainder(1)),
                            () => n.subtract(0.5).subtract(n.subtract(0.5).remainder(1))), FloatType);
                        $2.assign(result, some(rounded.toInteger()));
                    }
                },
                ordinal: ($2, s) => {
                    if (kind === "String") $2.assign(result, some(s));
                },
            });
            return result;
        }) as unknown as ExprType<FunctionType<[PlanInstantType], OptionType<EastType>>>;
    });
}

// ── Named reads, built per row type (#1436) ─────────────────────────────────

/**
 * A named read a series makes, as its build spec records it (#1436): the
 * collection, how it is read, its key type, and the config field that reads
 * it — what the root, and a source's index (#1435), hold the series to.
 *
 * @internal
 * @property field - The collection's field
 * @property read - The read
 * @property key - The collection's key type
 * @property via - The config field that reads it (`runs`, `cells`, `series[1]`, `layers[0]`, `summary`, …)
 */
export interface PlanSeriesRead {
    readonly field: string;
    readonly read: PlanReadSpec;
    readonly key: EastType;
    readonly via: string;
    /** The fold its consumer folds a bucket's values by, where a consumer takes the read (#1435): what a parent subtotals them by. */
    readonly fold?: PlanFoldLiteral;
    /** What kind of cell each value completes to, where a consumer takes the read (#1983). */
    readonly cell?: PlanCellKind;
    /** Whether a table position is flagged to feed its parent's subtotal (#1435). */
    readonly flagged?: boolean;
}

/** An East type's name as a message reads it: `an Array`, `a Dict`. */
function anOf(type: EastType): string {
    const name = (type as { type: string }).type;
    return /^[AEIOU]/.test(name) ? `an ${name}` : `a ${name}`;
}

/** A row type's shape as a message reads it: its fields, `{ name, load }`, or East's summary of another type. */
function shapeName(type: EastType): string {
    const t = type as { type: string; fields?: Record<string, EastType>; node?: EastType };
    if (t.type === "Recursive" && t.node !== undefined) return shapeName(t.node);
    if (t.type === "Struct" && t.fields !== undefined) return `{ ${Object.keys(t.fields).join(", ")} }`;
    return printTypeSummary(type);
}

/** The fields of an entry type — a struct's own, or a recursive entry's node's. */
function entryFieldsOf(rowType: EastType): Record<string, EastType> | undefined {
    const t = rowType as { type: string; fields?: Record<string, EastType>; node?: { type: string; fields?: Record<string, EastType> } };
    if (t.type === "Struct") return t.fields;
    if (t.type === "Recursive" && t.node?.type === "Struct") return t.node.fields;
    return undefined;
}

/** A collection a read names, as it is built over: its Dict type, its key and what it holds. */
interface CollectionShape {
    readonly dict: EastType;
    readonly key: EastType;
    readonly item: EastType;
}

/** The key types a values collection may be keyed by: its instants. */
const VALUE_KEY_TYPES: readonly EastType[] = [DateTimeType, FloatType, IntegerType, StringType];

/**
 * The collection a read names, checked against the entry type (#1436).
 *
 * @param rowType - The entry type
 * @param read - The read
 * @param where - The series, for the messages
 * @returns The collection's shape
 * @throws {Error} In the refusals' words: no Dict field of the row, an items collection keyed by an instant or holding no
 *   struct, a time that is no instant field of its items, a values collection keyed by no instant
 */
function collectionOfRead(rowType: EastType, read: PlanReadSpec, where: string): CollectionShape {
    const what = read.kind === "items" ? "Plan.items" : "Plan.values";
    const fields = entryFieldsOf(rowType);
    const t = fields?.[read.field] as { type: string; key?: EastType; value?: EastType } | undefined;
    if (t === undefined) {
        throw new Error(`${where}: ${what} reads "${read.field}", which is no field of its rows — name a Dict field of the row`);
    }
    if (t.type !== "Dict") {
        throw new Error(
            `${what}: "${read.field}" is ${anOf(t as EastType)} — a collection a series reads by name is a Dict, keyed by an id, ` +
            "or by its instant for values");
    }
    const key = t.key!;
    const item = t.value!;
    const keyName = (key as { type: string }).type;
    if (read.kind === "values") {
        if (!VALUE_KEY_TYPES.some((k) => isTypeEqual(k, key))) {
            throw new Error(
                `Plan.values: "${read.field}" is keyed by ${keyName} — values are keyed by their instant: a DateTime, a Float, ` +
                "an Integer or a String");
        }
        return { dict: t as EastType, key, item };
    }
    // Things people drag are keyed by an id of any type but a DateTime (#1540, E1), as child rows are: a Dict keyed by
    // one is values over time.
    if (keyName === "DateTime") {
        throw new Error(
            `Plan.items: "${read.field}" is keyed by a DateTime — things people drag are keyed by an id, and a Dict keyed by a ` +
            `DateTime is values over time: read them with Plan.values("${read.field}", draw)`);
    }
    const struct = item as { type: string; fields?: Record<string, EastType> };
    if (struct.type !== "Struct" || struct.fields === undefined) {
        throw new Error(
            `Plan.items: "${read.field}" holds ${anOf(item)}, not an item — things people drag are structs, their times fields ` +
            `of them: read values with Plan.values("${read.field}", draw)`);
    }
    const names = "at" in read.times ? [read.times.at] : [read.times.from, read.times.to];
    if (names.length === 2 && names[0] === names[1]) {
        throw new Error(`Plan.items: "${read.field}" names "${names[0]}" as both its from and its to — a run's start and end are two fields of its items`);
    }
    for (const name of names) {
        const ft = struct.fields[name];
        if (ft === undefined) {
            throw new Error(`Plan.items: "${read.field}" names its times by "${name}", which is no field of its items — name a time field of the item`);
        }
        if (!INSTANT_FIELD_TYPES.some((k) => isTypeEqual(k, ft))) {
            throw new Error(
                `Plan.items: "${read.field}" names "${name}", ${anOf(ft)} field of its items, as a time — a time is a DateTime or an ` +
                "Option of one, a Float, an Integer, a String, or a Plan.Types.Instant");
        }
    }
    return { dict: t as EastType, key, item };
}

/** Each element's look type: its type without its key and its instants. */
const lookTypes = new Map<PlanLookKind, StructType>();

/** What `draw` gives for an element of `kind`, as an East struct: the element without its key and its instants. */
function lookTypeOf(kind: PlanLookKind): StructType {
    let type = lookTypes.get(kind);
    if (type === undefined) {
        const spec = PLAN_LOOKS[kind];
        const omit: readonly string[] = [...(spec.key !== undefined ? [spec.key] : []), ...spec.instants];
        type = StructType(Object.entries((spec.type as StructType).fields).filter(([f]) => !omit.includes(f)));
        lookTypes.set(kind, type);
    }
    return type;
}

/** What each element kind is called where a refusal names it. */
const ELEMENT_NAMES: Record<PlanLookKind, string> = {
    run: "runs", decision: "decisions", port: "ports", event: "events", marker: "markers", chip: "chips", mark: "marks",
    heat: "heat cells", weight: "weight cells", segment: "segment cells", bar: "bar cells", table: "table cells", point: "points", band: "band points",
};

/** Each read's builds, by what it completes and the entry type. */
const readBuilds = new WeakMap<PlanReadSpec, Map<PlanLookKind, ByType<ExprType<FunctionType<[EastType, EastType], EastType>>>>>();

/**
 * A read built for one entry type (#1436): `(collection, entry) → elements` —
 * each item an element at its times, keyed by its id, or each value one at its
 * instant, its look `draw`'s. The collection is an argument, so the same build
 * draws an inline row's own collection and one read a cell at a time.
 *
 * @param rowType - The entry type
 * @param read - The read
 * @param kind - What each item or value completes to
 * @param where - The series, for messages
 * @returns The built function
 * @throws {Error} When the read does not build for the entry type, in the refusals' words
 */
function buildRead(rowType: EastType, read: PlanReadSpec, kind: PlanLookKind, where: string): ExprType<FunctionType<[EastType, EastType], EastType>> {
    let byKind = readBuilds.get(read);
    if (byKind === undefined) {
        byKind = new Map();
        readBuilds.set(read, byKind);
    }
    let byType = byKind.get(kind);
    if (byType === undefined) {
        byType = new ByType();
        byKind.set(kind, byType);
    }
    return byType.get(rowType, () => {
        const shape = collectionOfRead(rowType, read, where);
        const spec = PLAN_LOOKS[kind];
        const elemType = spec.type as StructType;
        const lookType = lookTypeOf(kind);
        const recursive = (rowType as { type: string }).type === "Recursive";
        const what = read.kind === "items" ? `Plan.items("${read.field}", …)` : `Plan.values("${read.field}", …)`;
        // The look, reified once: `(item or value, id or instant, entry) → look`.
        const look = (() => {
            try {
                return East.function([shape.item, shape.key, rowType], lookType, ($, item, key, row) => {
                    const node = recursive ? $.let((row as unknown as RecursiveExpr<EastType>).unwrap() as ExprType<EastType>) : row;
                    const given = read.draw(item, key, node);
                    if (given === null || typeof given !== "object" || given instanceof Expr) {
                        throw new Error(`its draw gives the look of each of its ${ELEMENT_NAMES[kind]}, an object of their fields`);
                    }
                    return East.value(spec.look(given as never) as SubtypeExprOrValue<StructType>, lookType);
                });
            } catch (err) {
                const reason = err instanceof Error ? err.message : String(err);
                throw new Error(`${where}: ${what} does not build for its rows (${reason})`);
            }
        })();
        const fieldsOf = (l: ExprType<EastType>) => Object.fromEntries(
            Object.keys(lookType.fields).map((f) => [f, (l as unknown as Record<string, ExprType<EastType>>)[f]!]));
        const out = ArrayType(elemType);
        if (read.kind === "values") {
            const at = spec.instants[0]!;
            return East.function([shape.dict, rowType], out, ($, coll, row) => {
                const draw = $.const(look);
                return (coll as unknown as ExprType<DictType<EastType, EastType>>).toArray(($2, value, key) => {
                    const l = $2.let(draw(value as ExprType<EastType>, key as ExprType<EastType>, row));
                    return East.value({ [at]: resolveInstant(key as ExprType<EastType> as never, `${what} key`), ...fieldsOf(l) } as SubtypeExprOrValue<StructType>, elemType);
                });
            }) as unknown as ExprType<FunctionType<[EastType, EastType], EastType>>;
        }
        // Things people drag: each at its named times, keyed by its id. An item whose
        // start is an Option holding none is drawn nowhere; one whose end holds none is
        // an instant (#1434's filing).
        const item = shape.item as StructType;
        const times = read.times;
        const names = "at" in times ? [times.at] : [times.from, times.to];
        if (names.length !== spec.instants.length) {
            throw new Error(spec.instants.length === 2
                ? `${where}: its ${ELEMENT_NAMES[kind]} run from a start to an end — read them with Plan.items("${read.field}", { from, to }, draw)`
                : `${where}: its ${ELEMENT_NAMES[kind]} sit at an instant — read them with Plan.items("${read.field}", { at }, draw)`);
        }
        const optional = (name: string) => isTypeEqual(item.fields[name] as EastType, OptionType(DateTimeType));
        const instantOf = (v: ExprType<EastType>) => resolveInstant(v as never, `${what} times`);
        const keyField = spec.key!;
        // An element's key: its item's id as text — a String as it is, any other as East prints it.
        const idText = keyText(shape.key);
        return East.function([shape.dict, rowType], out, ($, coll, row) => {
            const draw = $.const(look);
            const result = $.let([], out);
            $.for(coll as unknown as ExprType<ArrayType<EastType>>, ($2, value, key) => {
                const fields = value as unknown as Record<string, ExprType<EastType>>;
                const id = $2.let(idText(key as ExprType<EastType>));
                const emit = ($3: typeof $2, instants: ExprType<PlanInstantType>[]) => {
                    const l = $3.let(draw(value, key as ExprType<EastType>, row));
                    $3(result.pushLast(East.value({
                        [keyField]: id,
                        ...Object.fromEntries(spec.instants.map((name, i) => [name, instants[i]!])),
                        ...fieldsOf(l),
                    } as SubtypeExprOrValue<StructType>, elemType)));
                };
                const withStart = ($3: typeof $2, start: ExprType<PlanInstantType>) => {
                    if (names.length === 1) {
                        emit($3, [start]);
                        return;
                    }
                    const to = names[1]!;
                    if (!optional(to)) {
                        emit($3, [start, instantOf(fields[to]!)]);
                        return;
                    }
                    const end = $3.let((fields[to] as unknown as ExprType<OptionType<DateTimeType>>).match({
                        some: (_$4, d) => East.value(variant("time", d), PlanInstantType),
                        none: () => start,
                    }), PlanInstantType);
                    emit($3, [start, end]);
                };
                const from = names[0]!;
                if (!optional(from)) {
                    withStart($2, $2.let(instantOf(fields[from]!), PlanInstantType));
                    return;
                }
                $2.match(fields[from] as unknown as ExprType<OptionType<DateTimeType>>, {
                    some: ($3, d) => withStart($3, $3.let(East.value(variant("time", d), PlanInstantType), PlanInstantType)),
                });
            });
            return result;
        }) as unknown as ExprType<FunctionType<[EastType, EastType], EastType>>;
    });
}

/** A config field resolved for its entry type (#1436): its value for one row, and the reads it makes. */
interface RowField {
    /** The field's value for one row — from the entry (its node), its key, the entry as stored, and the path above the
     *  entry, which a function of the row is handed where it takes it (#1831). */
    readonly at: (node: ExprType<EastType>, key: ExprType<EastType>, value: ExprType<EastType>, above: ExprType<ArrayType<StringType>> | undefined) => unknown;
    /** The named reads it makes. */
    readonly reads: readonly PlanSeriesRead[];
}

/** A collection field of the entry, for one row: the field read off its node. */
function collectionOn(node: ExprType<EastType>, field: string): ExprType<EastType> {
    return (node as unknown as Record<string, ExprType<EastType>>)[field]!;
}

/** The record of a read a series makes. */
function readRecord(rowType: EastType, read: PlanReadSpec, via: string, where: string): PlanSeriesRead {
    return { field: read.field, read, key: collectionOfRead(rowType, read, where).key, via };
}

/**
 * An element field of a series config, resolved for its entry type (#1436): a
 * function of the row as before, or a read — of items for the things people
 * drag (runs, decisions, tiles, chips, marks), of values for ports and
 * markers.
 *
 * @param rowType - The entry type
 * @param input - The field as given
 * @param kind - What each element is
 * @param where - The series, for messages
 * @param via - The field's name
 * @returns The field, or `undefined` when it is not given
 * @throws {Error} When a read of the other sort, or a consumer, is given
 */
function elementField(rowType: EastType, input: unknown, kind: PlanLookKind, where: string, via: string): RowField | undefined {
    if (input === undefined) return undefined;
    if (typeof input === "function") {
        const accessor = input as (node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>) => unknown;
        return { at: (node, key, _value, above) => callOfRow(accessor, [node, key], above), reads: [] };
    }
    const read = planReadOf(input);
    if (read === undefined) {
        throw new Error(`${where}: ${via} is a function of the row, or a read of its collection — ${
            PLAN_LOOKS[kind].key !== undefined ? "Plan.items(field, times, draw)" : "Plan.values(field, draw)"}`);
    }
    const keyed = PLAN_LOOKS[kind].key !== undefined;
    if (keyed && read.kind !== "items") {
        throw new Error(
            `${where}: its ${via} are things people drag, keyed by an id — read them with Plan.items(field, ${
                PLAN_LOOKS[kind].instants.length === 2 ? "{ from, to }" : "{ at }"}, draw)`);
    }
    if (!keyed && read.kind !== "values") {
        throw new Error(`${where}: its ${via} have no id of their own, so each is keyed by its instant — read them with Plan.values(field, draw)`);
    }
    const built = buildRead(rowType, read, kind, where);
    return { at: (node, _key, value) => built(collectionOn(node, read.field), value), reads: [readRecord(rowType, read, via, where)] };
}

/** What each consumer is, where a refusal names what a field takes. */
const CONSUMER_HINTS: Record<PlanValuesUseSpec["makes"], string> = {
    heat: "Plan.heatCells, Plan.weightCells, Plan.segmentCells or Plan.barCells over Plan.values(field, draw)",
    tableCells: "Plan.tableCells(Plan.values(field, draw))",
    tableSeries: "Plan.tableSeries({ cells: Plan.tableCells(Plan.values(field, draw)) })",
    layer: "Plan.line, Plan.area, Plan.column, Plan.scatter or Plan.band over Plan.values(field, draw)",
};

/**
 * A consumer of a values read, resolved for the entry type (#1436): the row's
 * values completed into its cells, and what the consumer makes of them.
 *
 * @param rowType - The entry type
 * @param use - The consumer
 * @param makes - What the field takes
 * @param where - The series, for messages
 * @param via - The field's name
 * @returns The field
 */
function useField(rowType: EastType, use: PlanValuesUseSpec, makes: PlanValuesUseSpec["makes"], where: string, via: string): RowField {
    if (use.makes !== makes) throw new Error(`${where}: ${via} takes ${CONSUMER_HINTS[makes]}`);
    const built = buildRead(rowType, use.read, use.cell, where);
    // The consumer's fold and flag beside the read (#1435): what a parent subtotals its values by.
    const read: PlanSeriesRead = { ...readRecord(rowType, use.read, via, where), ...(use.fold !== undefined ? { fold: use.fold } : {}), cell: use.cell, flagged: use.rollup };
    if (use.second !== undefined) {
        const secondBuilt = buildRead(rowType, use.second, use.cell, where);
        const secondRead: PlanSeriesRead = {
            ...readRecord(rowType, use.second, via, where),
            ...(use.secondFold !== undefined ? { fold: use.secondFold } : {}),
            cell: use.cell,
            flagged: use.rollup,
        };
        return {
            at: (node, _key, value) => use.wrap(
                built(collectionOn(node, use.read.field), value) as ExprType<EastType>,
                secondBuilt(collectionOn(node, use.second!.field), value) as ExprType<EastType>,
                node,
            ),
            reads: [read, secondRead],
        };
    }
    return {
        at: (node, _key, value) => use.wrap(built(collectionOn(node, use.read.field), value) as ExprType<EastType>, undefined, node),
        reads: [read],
    };
}

/**
 * A field whose value is one consumer's (cells, a group's summary) resolved
 * for the entry type (#1436): a function of the row as before, or a consumer
 * of a values read.
 *
 * @param rowType - The entry type
 * @param input - The field as given
 * @param makes - What it takes
 * @param where - The series, for messages
 * @param via - The field's name
 * @returns The field, or `undefined` when it is not given
 */
function consumerField(rowType: EastType, input: unknown, makes: PlanValuesUseSpec["makes"], where: string, via: string): RowField | undefined {
    if (input === undefined) return undefined;
    if (typeof input === "function") {
        const accessor = input as (node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>) => unknown;
        return { at: (node, key, _value, above) => callOfRow(accessor, [node, key], above), reads: [] };
    }
    const use = planUseOf(input);
    if (use !== undefined) return useField(rowType, use, makes, where, via);
    const read = planReadOf(input);
    throw new Error(read !== undefined
        ? `${where}: ${via} takes ${CONSUMER_HINTS[makes]} — give "${read.field}" to it, as ${via}: ${CONSUMER_HINTS[makes].split(" over ")[0]!.split(",")[0]}(Plan.values("${read.field}", draw))`
        : `${where}: ${via} is a function of the row, or ${CONSUMER_HINTS[makes]}`);
}

/**
 * A field whose value is a list (a table's positions, a chart's layers)
 * resolved for the entry type (#1436): a function of the row as before, or a
 * TS array whose consumers are built per row and whose other members pass as
 * they are.
 *
 * @param rowType - The entry type
 * @param input - The field as given
 * @param makes - What its consumers make
 * @param where - The series, for messages
 * @param via - The field's name
 * @returns The field, its value a TS array per row (each consumer's value in its place), or `undefined` when not given
 */
function listField(rowType: EastType, input: unknown, makes: PlanValuesUseSpec["makes"], where: string, via: string): RowField | undefined {
    if (input === undefined) return undefined;
    if (typeof input === "function") {
        const accessor = input as (node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>) => unknown;
        return { at: (node, key, _value, above) => callOfRow(accessor, [node, key], above), reads: [] };
    }
    if (!Array.isArray(input)) throw new Error(`${where}: ${via} is a function of the row, or a list of ${CONSUMER_HINTS[makes]}`);
    const members = input.map((member: unknown, i) => {
        const use = planUseOf(member);
        if (use !== undefined) return useField(rowType, use, makes, where, `${via}[${i}]`);
        const read = planReadOf(member);
        if (read !== undefined) throw new Error(`${where}: ${via}[${i}] takes ${CONSUMER_HINTS[makes]}, not the read "${read.field}" alone`);
        return { at: () => member, reads: [] } satisfies RowField;
    });
    return {
        at: (node, key, value, above) => members.map((m) => m.at(node, key, value, above)),
        reads: members.flatMap((m) => m.reads),
    };
}

/**
 * A table's positions whose values take typed numbers (#1436): its `cells`
 * when the series declares `edit: true`, and each `Plan.tableSeries` position
 * declaring its own — each drawing every value as it is stored.
 *
 * @param rowType - The entry type
 * @param cfg - The table's `cells`, `series` and `edit`, as given
 * @param where - The series, for messages
 * @returns The typed positions, in order
 * @throws {Error} In the refusals' words: `edit` beside cells given as a function, or over a draw giving another number than each value
 */
function tableEditsOf(rowType: EastType, cfg: { readonly cells?: unknown; readonly series?: unknown; readonly edit?: unknown }, where: string): ValuesEditRecipe[] {
    const out: ValuesEditRecipe[] = [];
    if (cfg.edit !== undefined) {
        if (cfg.edit !== true) throw new Error(`${where}: edit is true — its cells' values take typed numbers — or left out`);
        if (cfg.series !== undefined) {
            throw new Error(`${where}: edit is its cells' — with positions, each declares its own: Plan.tableSeries({ cells, edit: true })`);
        }
        const use = planUseOf(cfg.cells);
        if (use === undefined) {
            throw new Error(`${where}: edit writes the values its cells read — give cells as Plan.tableCells(Plan.values(field, draw))`);
        }
        out.push({ position: 0, read: use.read });
    }
    if (Array.isArray(cfg.series)) {
        cfg.series.forEach((member: unknown, position) => {
            const use = planUseOf(member);
            if (use?.edit === true) out.push({ position, read: use.read });
        });
    }
    for (const typed of out) refuseDrawnOtherwise(rowType, typed.read, where);
    return out;
}

/** The value types a typed number is stored as (#1436), and what drawing each as stored looks like. */
type TypedValueKind = "float" | "option" | "integer";

/**
 * Whether a values read's cells draw each value as it is stored (#1436,
 * #1435): a `Float`'s `some(v)` (or `v`), an `Option` of a `Float`'s `v`, an
 * `Integer`'s `some(v.toFloat())` (or `v.toFloat()`) — what a typed number is
 * written as, and what e3 keeps a parent's subtotals of. Read off the draw's
 * expression, as an accessor's field is (`childRefOf`).
 *
 * @param rowType - The entry type
 * @param read - The values read
 * @param where - The series, for messages
 * @returns Whether each value draws as it is stored
 * @internal
 */
export function drawsAsStored(rowType: EastType, read: PlanValuesReadSpec, where: string): boolean {
    const shape = collectionOfRead(rowType, read, where);
    const kind: TypedValueKind | undefined = isTypeEqual(shape.item, FloatType) ? "float"
        : isTypeEqual(shape.item, OptionType(FloatType)) ? "option"
        : isTypeEqual(shape.item, IntegerType) ? "integer" : undefined;
    let asStored = false;
    if (kind !== undefined) {
        const recursive = (rowType as { type: string }).type === "Recursive";
        East.function([shape.item, shape.key, rowType], NullType, ($, value, at, row) => {
            const node = recursive ? $.let((row as unknown as RecursiveExpr<EastType>).unwrap() as ExprType<EastType>) : row;
            const given = read.draw(value, at, node) as { value?: unknown } | null;
            const param = Expr.ast(value as unknown as Expr);
            const astOf = (x: unknown) => (x instanceof Expr ? Expr.ast(x) as unknown as { ast_type: string; builtin?: string; arguments?: unknown[] } : undefined);
            const isValue = (x: unknown) => astOf(x) === param;
            const isWidened = (x: unknown) => {
                const ast = astOf(x);
                return ast !== undefined && ast.ast_type === "Builtin" && ast.builtin === "IntegerToFloat" && ast.arguments?.[0] === param;
            };
            const drawn = given === null || typeof given !== "object" ? undefined : given.value;
            const wrapped = typeof drawn === "object" && drawn !== null && !(drawn instanceof Expr) && (drawn as { type?: unknown }).type === "some"
                ? (drawn as { value: unknown }).value : undefined;
            asStored = kind === "option" ? isValue(drawn)
                : kind === "float" ? isValue(drawn) || isValue(wrapped)
                : isWidened(drawn) || isWidened(wrapped);
            return null;
        });
    }
    return asStored;
}

/**
 * Refuse a typed position whose cells draw another number than each value
 * (#1436): a typed number is stored as the value, so each value must draw as
 * it is ({@link drawsAsStored}).
 *
 * @param rowType - The entry type
 * @param read - The position's values read
 * @param where - The series, for the message
 * @throws {Error} In the refusal's words
 */
function refuseDrawnOtherwise(rowType: EastType, read: PlanValuesReadSpec, where: string): void {
    if (!drawsAsStored(rowType, read, where)) {
        throw new Error(
            `${where}: edit writes a typed number as its readings, and its cells draw another number than each reading — ` +
            "draw value: some(v), and show it another way through format");
    }
}

/**
 * A tag given as a literal — its name, or a variant value's case — as the
 * build reads it (#1435); `undefined` for an East expression, known only as
 * the Plan is evaluated.
 *
 * @param given - The tag, as given
 * @param fallback - Its default, where it is not given
 * @returns Its name, or `undefined`
 */
function tagOf(given: unknown, fallback: string): string | undefined {
    if (given === undefined) return fallback;
    if (typeof given === "string") return given;
    return isVariant(given) ? given.type : undefined;
}

/** Erase a config's entry type for the untyped build machinery. */
type AnyRowConfig = Omit<PlanSeriesRowConfig<EastType, EastType>, "children"> & { children?: unknown };

/**
 * A series config's functions of the row (#1435), each by the field it is
 * given as — its accessors, its element fields and its consumers given as
 * functions, and a list's members that are — what a Plan walks for a
 * collection read in a function.
 *
 * @param cfg - The config, as given
 * @returns Its functions of the row
 */
function accessorsOf(cfg: object): PlanSeriesNest["accessors"] {
    type Accessor = PlanSeriesNest["accessors"][number]["fn"];
    const out: { via: string; fn: Accessor }[] = [];
    const addUse = (via: string, candidate: unknown) => {
        const use = planUseOf(candidate);
        if (use?.rowAccessors === undefined) return;
        for (const a of use.rowAccessors) out.push({ via: `${via}.${a.via}`, fn: ((node) => a.fn(node)) as Accessor });
    };
    for (const [via, value] of Object.entries(cfg)) {
        if (typeof value === "function") out.push({ via, fn: value as Accessor });
        else if (Array.isArray(value)) {
            value.forEach((member: unknown, i) => {
                if (typeof member === "function") out.push({ via: `${via}[${i}]`, fn: member as Accessor });
                else addUse(`${via}[${i}]`, member);
            });
        } else {
            addUse(via, value);
        }
    }
    return out;
}

/**
 * Refuse a tree's `children` field that is not a Dict of the row's own type,
 * keyed by an id (#1436).
 *
 * @param rowType - The entry type
 * @param field - The field `children` names
 * @param where - The series, for the message
 */
function checkTree(rowType: EastType, field: string, where: string): void {
    const t = entryFieldsOf(rowType)?.[field] as { type: string; key?: EastType; value?: EastType } | undefined;
    if (t === undefined) {
        throw new Error(
            `${where}: children names "${field}", which is no field of its rows — name the Dict field holding more of its ` +
            "rows, or step down to rows of another type with Plan.children(field, [series…])");
    }
    if (t.type !== "Dict") {
        throw new Error(`${where}: children names "${field}", ${anOf(t as EastType)} — a tree's children are a Dict of the row's own type, keyed by an id`);
    }
    if (!isTypeEqual(t.value!, rowType)) {
        throw new Error(`${where}: children "${field}" holds ${shapeName(t.value!)}, not ${shapeName(rowType)} — step down to it with Plan.children("${field}", [series…])`);
    }
    // Its rows are keyed by an id of any type but a DateTime (#1540, E1), as a step-down's are: a Dict keyed by one is
    // values over time.
    if ((t.key as { type: string }).type === "DateTime") {
        throw new Error(`${where}: children "${field}" is keyed by a DateTime — child rows are keyed by an id, and a Dict keyed by a DateTime is values over time: read it with Plan.values`);
    }
}

/**
 * Refuse a step-down's field that is not a Dict of child rows keyed by an id
 * (#1436).
 *
 * @param rowType - The parent entry type
 * @param field - The field `Plan.children` names
 * @param where - The series, for the message
 */
function checkStepField(rowType: EastType, field: string, where: string): void {
    const t = entryFieldsOf(rowType)?.[field] as { type: string; key?: EastType; value?: EastType } | undefined;
    if (t === undefined) {
        throw new Error(`${where}: Plan.children("${field}", …) steps down to "${field}", which is no field of its rows — name the Dict field holding the child rows`);
    }
    if (t.type !== "Dict") {
        throw new Error(`Plan.children: "${field}" is ${anOf(t as EastType)} — child rows are a Dict, keyed by an id`);
    }
    // Child rows are keyed by an id of any type but a DateTime (#1540, E1): a Dict keyed by one is values over time.
    if ((t.key as { type: string }).type === "DateTime") {
        throw new Error(`Plan.children: "${field}" is keyed by a DateTime — child rows are keyed by an id, and a Dict keyed by a DateTime is values over time: read it with Plan.values`);
    }
    const child = (t.value as { type: string }).type;
    if (child !== "Struct" && child !== "Recursive") {
        throw new Error(`Plan.children: "${field}" holds ${anOf(t.value!)}, not rows — child rows are structs`);
    }
}

/**
 * A series' `edit`, checked against the element field it writes through
 * (#1436): `true` or `{ create }`, beside a read of items.
 *
 * @param edit - The declaration as given
 * @param elements - The element field: `runs`, `events`, `chips` or `marks`
 * @param times - The times those elements take
 * @param input - The element field as given
 * @param where - The series, for the messages
 * @returns The recipe, or `undefined` when no `edit` is declared
 * @throws {Error} In the refusals' words
 */
function editRecipeOf(edit: unknown, elements: EditRecipe["elements"], times: EditRecipe["times"], input: unknown, where: string): EditRecipe | undefined {
    if (edit === undefined) return undefined;
    const create = typeof edit === "object" && edit !== null ? (edit as { create?: unknown }).create : undefined;
    if (edit !== true && (typeof create !== "function" || Object.keys(edit as object).some((k) => k !== "create"))) {
        throw new Error(
            `${where}: edit names nothing — its ${elements}' read names the collection and its times: give edit: true, or ` +
            "edit: { create } to take dropped cards too");
    }
    const read = planReadOf(input);
    if (read === undefined) {
        throw new Error(`${where}: edit moves the items its ${elements} name — give ${elements} as Plan.items(field, ${times}, draw)`);
    }
    if (read.kind !== "items") {
        throw new Error(
            `${where}: edit moves the items its ${elements} name, and they read values — what people move is keyed by an id: ` +
            `give ${elements} as Plan.items(field, ${times}, draw)`);
    }
    return { edit: edit as AnyEdit, elements, times, input };
}

/**
 * The build spec of a data series (span / buckets / chart / heat / table /
 * cards / events / group).
 *
 * @remarks
 * Per key type it builds ONE entry-row function (the entry's gutter, kind and
 * row facts through the one envelope) and the membership, collapse and
 * children functions, each reified once and CALLED in the block's loop. The
 * block walks the collection in order; each matched entry's row is followed by
 * its children's rows — a tree (`children: field`) walks the entry's subtree
 * with an explicit pre-order stack (its depth is data), a step-down calls its
 * child series' blocks on the child collection.
 *
 * The path above an entry (#1831) is handed to the functions of the row that
 * take it: the entry-row function reads it off the row's own id, a test is
 * handed it by its caller, and `create` reads it off the path its writer is
 * given. Where none takes it, nothing of it is built.
 */
function dataSpec(rowType: EastType, cfg: AnyRowConfig, recipe: KindRecipe): PlanSeriesSpec {
    const where = `Plan.series.${recipe.arm} "${cfg.key}"`;
    // A recursive entry reaches the accessors as its NODE (`PlanEntryExpr`),
    // so they read its fields directly at every depth.
    const recursive = (rowType as { type: string }).type === "Recursive";
    const nodeOf = entryNodeOf(rowType);
    /** An accessor over entries, applied to an entry value (its node, when recursive). */
    const onEntry = (accessor: (v: ExprType<EastType>, k: ExprType<EastType>) => Expr) =>
        (v: ExprType<EastType>, k: ExprType<EastType>): Expr => accessor(nodeOf(v), k);
    const children = cfg.children;
    // A tree (#1436): a field of the entry holding more of its entries — or, the
    // event kinds' own (#1194), an accessor computing them.
    const treeField = typeof children === "string" ? children : undefined;
    const tree: ((v: ExprType<EastType>, k: ExprType<EastType>) => Expr) | undefined = treeField !== undefined
        ? (v) => collectionOn(v, treeField) as unknown as Expr
        : typeof children === "function" ? children as (v: ExprType<EastType>, k: ExprType<EastType>) => Expr : undefined;
    if (treeField !== undefined) checkTree(rowType, treeField, where);
    const rawSteps: AnyStepDown[] = children === undefined || tree !== undefined
        ? [] : (Array.isArray(children) ? children as AnyStepDown[] : [children as AnyStepDown]);
    for (const step of rawSteps) {
        if (!isStepDown(step)) {
            throw new Error(`${where}: \`children\` is a field of the row holding more of its rows, or Plan.children(field, [series…]) step-downs`);
        }
        if (step.field !== undefined) checkStepField(rowType, step.field, where);
    }
    const treeChildren = rawSteps.some((step) => step.tree === true);
    if (treeChildren && rawSteps.length > 1) {
        throw new Error(`${where}: Plan.children.tree() marks flat parent-keyed children in an enclosing Plan.series.tree — do not combine it with inline Plan.children step-downs`);
    }
    const steps = rawSteps.filter((step) => step.tree !== true);
    /** A step-down's child collection, from the entry (its node). */
    const stepOf = (step: AnyStepDown) => (step.field !== undefined
        ? (v: ExprType<EastType>) => collectionOn(v, step.field!) as unknown as Expr
        : step.of!);
    const nested = steps.flatMap((s) => s.series.map((x) => nestedSpec(x, `${where} › children`)));
    // How many chart rows each entry makes (#1398): a chart series' own row, and below it a tree's walk of more of
    // this series' rows, or a step-down's series' over the child collection.
    const ownCharts = recipe.arm === "chart" ? 1 : 0;
    const charts = entryCharts(ownCharts,
        children === undefined ? 0 : tree !== undefined ? ownCharts : chartsOf(nested), cfg.match !== undefined);

    // The removed verdict, named (#1260) — a plain JS caller would otherwise
    // lose it silently.
    for (const removed of ["review", "approval"] as const) {
        if (removed in (cfg as object)) {
            throw new Error(`${where}: \`${removed}\` is removed (#1260) — a Plan approves and rejects nothing: its changes are drafts, saved through the Plan's \`record\``);
        }
    }
    // What a gesture writes (#880, #825, #1436) — through the collection its
    // elements' read names: a dropped card's item under its minted id, a moved
    // element's item re-timed under its id, or taken to another row.
    const edit = recipe.edit;
    const editRead = edit !== undefined ? planReadOf(edit.input) as PlanItemsReadSpec : undefined;
    const editShape = editRead !== undefined ? collectionOfRead(rowType, editRead, where) : undefined;
    // A gesture finds its item by its id as the element names it, and mints a new one's as text: what it moves are keyed
    // by a String. Any other id draws, read only.
    if (editShape !== undefined && !isTypeEqual(editShape.key, StringType)) {
        throw new Error(`${where}: edit moves "${editRead!.field}"'s items, which are keyed by ${(editShape.key as { type: string }).type} — a series moves items ` +
            "keyed by an id a String, which a drop mints: key them by a String, or draw them read only with no `edit`");
    }
    const itemType = editShape?.item;
    const move: MoveFields | undefined = editRead !== undefined ? moveFieldsOf(editRead, editShape!.item as StructType) : undefined;
    const create = edit !== undefined && edit.edit !== true ? edit.edit.create : undefined;
    // What a typed number writes (#1436): each typed position's collection, keyed by the bucket's start.
    const typedWrites = (recipe.values ?? []).map((typed) => {
        const shape = collectionOfRead(rowType, typed.read, where);
        return { position: typed.position, field: typed.read.field, key: shape.key, value: shape.item, keyAs: instantInto(shape.key) };
    });
    const edits = move !== undefined || typedWrites.length > 0
        ? {
            drop: create !== undefined,
            move: move !== undefined ? some(move.edits) : none,
            values: typedWrites.map((typed) => ({ position: BigInt(typed.position), whole: isTypeEqual(typed.value, IntegerType) })),
        }
        : undefined;
    // Whether a function of its row takes the path above the entry (#1831); its `create` is handed it after the drop,
    // the row and its key.
    const rowAbove = rowTakesPath(cfg);
    const createAbove = takesPath(create, 3);

    const rows = new ByType<EntryRowFn>();
    const matches = new ByType<EntryTest | undefined>();
    const collapses = new ByType<EntryTest | undefined>();
    const kids = new ByType<ChildrenFn | undefined>();
    const stepLists = new ByType<StepsFn | undefined>();
    const walks = new ByType<ExprType<FunctionType<[EastType, ArrayType<StringType>, PlanRowIdType], PlanRowsCollectionType>>>();
    const emitters = new ByType<EmitFn>();
    const blockLists = new ByType<BlocksFn>();

    const rowFor =(kt: EastType): EntryRowFn => rows.get(kt, () => building(where, kt, () => East.function(
        [rowType, kt, PlanRowIdType, IdOptType, BooleanType, BooleanType], PlanRowType,
        ($, value, key, id, parent, hasChildren, collapsed) => {
            // The node every accessor reads, unwrapped once.
            const entry = recursive ? $.let(nodeOf(value)) : value;
            // The path above the entry (#1831), where a function of its row takes it: its row's path, its key left off.
            const above = rowAbove ? $.let(aboveIn(id.unwrap("entry").path), PathType) : undefined;
            return planRow({
                id, parent,
                gutter: planGutter({
                    // Beneath a resource, a series given no label names each row by its title (#1541).
                    label: cfg.label !== undefined ? callOfRow(cfg.label, [entry, key], above) : cfg.title,
                    ...(cfg.id !== undefined ? { id: cfg.id } : {}),
                    ...(cfg.stacked !== undefined ? { stacked: cfg.stacked } : {}),
                    ...(cfg.sub !== undefined ? { sub: callOfRow(cfg.sub, [entry, key], above) } : {}),
                    ...(cfg.value !== undefined ? { value: callOfRow(cfg.value, [entry, key], above) } : {}),
                    ...(recipe.swatches !== undefined ? { swatches: recipe.swatches } : {}),
                }),
                kind:      recipe.kind(entry, key, hasChildren, value, above),
                collapsed,
                ...(recipe.pinned !== undefined ? { pinned: recipe.pinned(entry, key, above) } : {}),
                ...(cfg.status !== undefined ? { status: callOfRow(cfg.status, [entry, key], above) } : {}),
                ...(cfg.expand !== undefined ? { expand: callOfRow(cfg.expand, [entry, key], above) } : {}),
                ...(edits !== undefined ? { edits } : {}),
            });
        },
    ) as unknown as EntryRowFn));

    const matchFor = (kt: EastType): EntryTest | undefined => matches.get(kt, () => {
        const match = cfg.match;
        if (match === undefined) return undefined;
        return building(where, kt, () => entryTest(rowType, kt, match, (value, key, above) => callOfRow(match, [nodeOf(value), key], above)));
    });

    const collapsedFor = (kt: EastType): EntryTest | undefined => collapses.get(kt, () => {
        const collapsed = cfg.collapsed;
        if (collapsed === undefined) return undefined;
        return building(where, kt, () => entryTest(rowType, kt, collapsed, (value, key, above) =>
            typeof collapsed === "boolean"
                ? East.value(collapsed, BooleanType)
                : East.value(callOfRow(collapsed, [nodeOf(value), key], above), BooleanType)));
    });

    /** The tree's children, built for entries keyed by `kt` — the child collection's type is its output. */
    const childOf = (kt: EastType) => building(where, kt, () =>
        reifyAccessor([rowType, kt], onEntry(tree!))) as unknown as
        ExprType<FunctionType<[EastType, EastType], EastType>>;

    /** The subtree walk below one entry — every level's entries in pre-order, over the child collection type. */
    const walkFor = (cc: EastType): ExprType<FunctionType<[EastType, ArrayType<StringType>, PlanRowIdType], PlanRowsCollectionType>> =>
        walks.get(cc, () => {
            const at = `${where} › children`;
            const { entry, key: kc } = shapeOf(cc, at);
            assertEntry(entry, rowType, `${at} (a tree's children are more of this series' rows — step down to another type with Plan.children)`);
            const next = childOf(kc);
            const nextType = (Expr.type(next) as unknown as { output: EastType }).output;
            if (!isTypeEqual(nextType, cc)) {
                throw new Error(`${at}: a recursive series' children must be the same collection type at every level`);
            }
            const row = rowFor(kc);
            const match = matchFor(kc);
            const collapsed = collapsedFor(kc);
            const seg = keyText(kc);
            const Frame = StructType({ value: rowType, key: kc, path: PathType, parent: PlanRowIdType });
            const Frames = ArrayType(Frame);
            // A level's matched entries as frames, REVERSED — so the stack
            // pops the first of them first. `path` is their parent's: the path above them (#1831).
            const framesOf = East.function([cc, PathType, PlanRowIdType], Frames, ($, coll, path, parentId) => {
                const frames = $.let([], Frames);
                const member = match === undefined ? undefined : tested($.const(match.fn), match.above);
                $.for(coll as ExprType<ArrayType<EastType>>, ($2, value, key) => {
                    const add = ($3: typeof $2) => {
                        const segs = $3.let(East.value([seg(key as ExprType<EastType>)], PathType), PathType);
                        $3(frames.pushLast(East.value({ value, key, path: path.concat(segs), parent: parentId }, Frame)));
                    };
                    if (member === undefined) add($2);
                    else $2.if(member(value, key, path), add);
                });
                $(frames.reverseInPlace());
                return frames;
            });
            return East.function([cc, PathType, PlanRowIdType], PlanRowsCollectionType, ($, coll, path0, parent0) => {
                // Every function the loop calls, bound ONCE — a captured function
                // referenced in the loop would be re-inlined per use.
                const frames = $.const(framesOf);
                const childrenOf = $.const(next);
                const entryRow = $.const(row);
                const collapse = collapsed === undefined ? undefined : tested($.const(collapsed.fn), collapsed.above);
                const out = $.let([], PlanRowsCollectionType);
                const stack = $.let(frames(coll, path0, parent0), Frames);
                $.while(stack.size().greater(0n), ($2) => {
                    const f = $2.let(stack.popLast(), Frame);
                    const id = $2.let(East.value(variant("entry", { series: cfg.key, path: f.path }), PlanRowIdType), PlanRowIdType);
                    const below = $2.let(frames(childrenOf(f.value, f.key), f.path, id), Frames);
                    const parent = $2.let(East.value(some(f.parent), IdOptType), IdOptType);
                    const fold = $2.let(collapse === undefined
                        ? East.value(false, BooleanType)
                        : collapse(f.value, f.key, aboveIn(f.path)), BooleanType);
                    $2(out.pushLast(entryRow(f.value, f.key, id, parent, below.size().greater(0n), fold)));
                    $2(stack.append(below));
                });
                return out;
            });
        });

    const childrenFor = (kt: EastType): ChildrenFn | undefined => kids.get(kt, () => {
        if (children === undefined || treeChildren) return undefined;
        if (tree !== undefined) {
            const of = childOf(kt);
            const cc = (Expr.type(of) as unknown as { output: EastType }).output;
            const walk = walkFor(cc);
            // A tree's rows are this series' own at every depth: what is hidden leaves none of them out apart.
            return East.function([rowType, kt, PlanRowIdType, PathType, PlanHiddenType], PlanRowsCollectionType,
                (_$, value, key, id, path, _hidden) => walk(of(value, key), path, id)) as unknown as ChildrenFn;
        }
        const below = stepsFor(kt)!;
        return East.function([rowType, kt, PlanRowIdType, PathType, PlanHiddenType], PlanRowsCollectionType,
            (_$, value, key, id, path, hidden) => below(value, key, East.value(some(id), IdOptType), path, hidden)) as unknown as ChildrenFn;
    });

    /** Its step-downs' rows for entries keyed by `kt`, nested under the row given — or under none, at the top. */
    const stepsFor = (kt: EastType): StepsFn | undefined => stepLists.get(kt, () => {
        if (steps.length === 0) return undefined;
        const parts = steps.map((step, i) => {
            const at = `${where} › children[${i}]`;
            const of = building(at, kt, () => reifyAccessor([rowType, kt], onEntry(stepOf(step)))) as unknown as
                ExprType<FunctionType<[EastType, EastType], EastType>>;
            const cc = (Expr.type(of) as unknown as { output: EastType }).output;
            const blocks = step.series.map((s) => nestedSpec(s, at).emitter(cc, at));
            return { of, cc, blocks };
        });
        return East.function([rowType, kt, IdOptType, PathType, PlanHiddenType], PlanRowsCollectionType, ($, value, key, under, path, hidden) => {
            const out = $.let([], PlanRowsCollectionType);
            for (const part of parts) {
                const coll = $.let(part.of(value, key), part.cc);
                for (const block of part.blocks) $(out.append(block(coll, path, under, hidden)));
            }
            return out;
        }) as unknown as StepsFn;
    });

    // ── Writing a gesture back (#880, #1436) ──────────────────────────────
    // The entry a writer is handed is DETACHED (the series value's `write`
    // copies it), so a nested entry is written in place in its collection and
    // an item joins its collection in place, under its id.
    const owns = new ByType<OwnEditFn | undefined>();
    const writers = new ByType<WriteFn | undefined>();
    const entryAccess = (value: ExprType<EastType>) => nodeOf(value) as unknown as Record<string, ExprType<EastType>>;

    /** The item a dropped card becomes, for entries keyed by `kt`. */
    // `(drop, value, key) → item`, or, where `create` takes the path above the entry (#1831), `(drop, value, key, above)`.
    const createFor = (kt: EastType, make: NonNullable<typeof create>) => building(where, kt, () => (createAbove
        ? East.function(
            [PlanDropType, rowType, kt, PathType], itemType!,
            (_$, drop, value, key, above) => callOfRow(make, [drop, nodeOf(value), key], above) as SubtypeExprOrValue<EastType>)
        : East.function(
            [PlanDropType, rowType, kt], itemType!,
            (_$, drop, value, key) => callOfRow(make, [drop, nodeOf(value), key], undefined) as SubtypeExprOrValue<EastType>)
    ) as unknown as ExprType<FunctionType<[PlanDropType, EastType, EastType], EastType>>);

    /**
     * An item at a move's instants (#825, #1436) — the instant fields its read
     * names set from the axis's instants, each on its own arm, every other
     * field as it was; `none` when an instant rides an arm the field cannot
     * hold (a time instant into a Float field).
     */
    const placed = move === undefined ? undefined : (() => {
        const m = move;
        const startAs = instantInto(m.start.type);
        const endAs = m.end !== undefined ? instantInto(m.end.type) : undefined;
        return East.function([m.item, PlanInstantType, PlanInstantType], OptionType(m.item), ($, item, start, end) => {
            const result = $.let(none, OptionType(m.item));
            const asStart = $.const(startAs);
            const s = $.let(asStart(start), OptionType(m.start.type));
            const read = item as unknown as Record<string, ExprType<EastType>>;
            const rebuild = (fields: Record<string, ExprType<EastType>>) => East.value(
                Object.fromEntries(Object.keys(m.item.fields).map((f) => [f, fields[f] ?? read[f]!])) as unknown as SubtypeExprOrValue<EastType>,
                m.item,
            ) as ExprType<EastType>;
            $.match(s, {
                some: ($2, sv) => {
                    if (endAs === undefined || m.end === undefined) {
                        $2.assign(result, some(rebuild({ [m.start.name]: sv as ExprType<EastType> })));
                        return;
                    }
                    const endName = m.end.name;
                    const asEnd = $2.const(endAs);
                    const e = $2.let(asEnd(end), OptionType(m.end.type));
                    $2.match(e, {
                        some: ($3, ev) => {
                            $3.assign(result, some(rebuild({ [m.start.name]: sv as ExprType<EastType>, [endName]: ev as ExprType<EastType> })));
                        },
                    });
                },
            });
            return result;
        });
    })();

    /**
     * This series' own edit on one of its entries (#1436) — the row at `path`
     * is its own: a dropped card's item into the collection its elements'
     * read names, under the id the Plan minted; a moved element's item, found
     * by its id (the element's key), re-timed where it is, taken out of the
     * collection, or put into it under the same id. A collection already
     * holding the id refuses the item. A number typed into one of its table
     * positions sets that position's value at the bucket's start.
     */
    const ownFor = (kt: EastType): OwnEditFn | undefined => owns.get(kt, () => {
        const moves = editRead !== undefined && placed !== undefined && move !== undefined;
        if (!moves && typedWrites.length === 0) return undefined;
        const made = moves && create !== undefined ? createFor(kt, create) : undefined;
        const field = editRead?.field ?? "";
        const item = move?.item;
        type Items = ExprType<DictType<StringType, EastType>>;
        return East.function([rowType, kt, PathType, PlanGestureType, PlanCarriedType], OptionType(rowType),
            ($, value, key, path, gesture, carried) => {
                const make = made === undefined ? undefined : $.const(made);
                const place = moves ? $.const(placed!) : undefined;
                const result = $.let(none, OptionType(rowType));
                $.match(gesture, {
                    drop: ($2, drop) => {
                        if (make === undefined) return;
                        const coll = $2.let(entryAccess(value)[field]! as unknown as Items);
                        // The minted id, unless the collection already holds it. The row is this entry's own, so the
                        // path above it is the row's path, its key left off (#1831).
                        $2.if(coll.has(drop.id).not(), ($3) => {
                            const item = createAbove
                                ? (make as unknown as (...args: unknown[]) => ExprType<EastType>)(drop, value, key, aboveIn(path))
                                : make(drop, value, key);
                            $3(coll.insert(drop.id, item));
                            $3.assign(result, some(value));
                        });
                    },
                    move: ($2, mv) => {
                        if (place === undefined || item === undefined) return;
                        const here = $2.let(East.value(variant("entry", { series: cfg.key, path }), PlanRowIdType), PlanRowIdType);
                        const coll = $2.let(entryAccess(value)[field]! as unknown as Items);
                        $2.if(East.equal(here, mv.from).and(() => East.equal(here, mv.to)), ($3) => {
                            // Along its row, or resized: its times set where it is.
                            $3.if(coll.has(mv.key), ($4) => {
                                const moved = $4.let(place(coll.get(mv.key), mv.start, mv.end), OptionType(item));
                                $4.match(moved, {
                                    some: ($5, next) => {
                                        $5(coll.update(mv.key, next));
                                        $5.assign(result, some(value));
                                    },
                                });
                            });
                        }).else(($3) => {
                            // Its source: taken out of the collection, and carried.
                            $3.if(East.equal(here, mv.from), ($4) => {
                                $4.if(coll.has(mv.key), ($5) => {
                                    $5(carried.update(East.value(some(East.Blob.encodeBeast(coll.get(mv.key), "v2")), OptionType(BlobType))));
                                    $5(coll.delete(mv.key));
                                    $5.assign(result, some(value));
                                });
                            });
                            // Its target: the carried item put in under its id, at its new
                            // times — unless the collection already holds the id, when it
                            // is put nowhere and the move lands nowhere.
                            $3.if(East.equal(here, mv.to), ($4) => {
                                const held = $4.let(carried.get(), OptionType(BlobType));
                                $4.match(held, {
                                    some: ($5, bytes) => {
                                        $5.if(coll.has(mv.key).not(), ($6) => {
                                            const taken = $6.let(bytes.decodeBeast(item, "v2"), item);
                                            const moved = $6.let(place(taken, mv.start, mv.end), OptionType(item));
                                            $6.match(moved, {
                                                some: ($7, next) => {
                                                    $7(coll.insert(mv.key, next));
                                                    $7(carried.update(East.value(none, OptionType(BlobType))));
                                                    $7.assign(result, some(value));
                                                },
                                            });
                                        });
                                    },
                                });
                            });
                        });
                    },
                    // A number typed into a cell (#1436): its position's value at the bucket's start set, or added
                    // where the collection holds none; cleared, deleted. An Integer collection takes a whole number,
                    // and an instant on an arm its keys cannot hold writes nothing.
                    value: ($2, typed) => {
                        if (typedWrites.length === 0) return;
                        const here = $2.let(East.value(variant("entry", { series: cfg.key, path }), PlanRowIdType), PlanRowIdType);
                        $2.if(East.equal(here, typed.row), ($3) => {
                            for (const write of typedWrites) {
                                $3.if(typed.position.equal(BigInt(write.position)), ($4) => {
                                    const keyAs = $4.const(write.keyAs);
                                    const at = $4.let(keyAs(typed.at), OptionType(write.key));
                                    $4.match(at, {
                                        some: ($5, k) => {
                                            type Values = ExprType<DictType<EastType, EastType>>;
                                            const coll = $5.let(entryAccess(value)[write.field]! as unknown as Values);
                                            $5.match(typed.value, {
                                                some: ($6, n) => {
                                                    const put = ($7: typeof $6, stored: SubtypeExprOrValue<EastType>) => {
                                                        $7(coll.insertOrUpdate(k as ExprType<EastType>, stored));
                                                        $7.assign(result, some(value));
                                                    };
                                                    if (isTypeEqual(write.value, IntegerType)) {
                                                        $6.if(n.remainder(1).equal(0), ($7) => { put($7, n.toInteger()); });
                                                    } else if (isTypeEqual(write.value, OptionType(FloatType))) {
                                                        put($6, some(n));
                                                    } else {
                                                        put($6, n);
                                                    }
                                                },
                                                none: ($6) => {
                                                    $6.if(coll.has(k as ExprType<EastType>), ($7) => {
                                                        $7(coll.delete(k as ExprType<EastType>));
                                                        $7.assign(result, some(value));
                                                    });
                                                },
                                            });
                                        },
                                    });
                                });
                            }
                        });
                    },
                });
                return result;
            }) as unknown as OwnEditFn;
    });

    /** The tree's writer: the rows below an entry are this series' own. */
    const walkWriterFor = (kt: EastType): WriteFn | undefined => {
        const at = `${where} › children`;
        const of = childOf(kt);
        const cc = (Expr.type(of) as unknown as { output: EastType }).output;
        const { key: kc } = shapeOf(cc, at);
        const own = ownFor(kc);
        if (own === undefined) return undefined;
        const ref: ChildRef | undefined = treeField !== undefined ? { kind: "field", field: treeField } : childRefOf(rowType, kt, tree!);
        if (ref === undefined) {
            throw new Error(
                `${at}: this series takes gestures, and one on a child row is written back into its entry through ` +
                "`children` — which must read a field of the entry, not compute a collection");
        }
        const ops = collectionOps(cc);
        const collOf = (entry: ExprType<EastType>) => (ref.kind === "field" ? entryAccess(entry)[ref.field]! : nodeOf(entry));
        return East.function([rowType, kt, PathType, IntegerType, StringType, PlanGestureType, PlanCarriedType], OptionType(rowType),
            ($, value, _key, path, depth, series, gesture, carried) => {
                const result = $.let(none, OptionType(rowType));
                // The walk's rows are this series' own, at every depth.
                $.if(series.equal(cfg.key), ($2) => {
                    const write = $2.const(own);
                    const keyOf = $2.const(segmentKeyOf(kc));
                    const cur = $2.let(value, rowType);
                    const d = $2.let(depth, IntegerType);
                    const last = $2.let(path.size().subtract(1n), IntegerType);
                    // Down to the target's parent, then the target itself — a
                    // path through an entry the tree lacks writes nothing (#1219).
                    const found = $2.let(true, BooleanType);
                    $2.while(d.less(last).and(() => found), ($3) => {
                        const coll = $3.let(collOf(cur), cc);
                        const step = $3.let(keyOf(path.get(d)), kc);
                        $3.if(ops.has(coll, step), ($4) => {
                            $4.assign(cur, ops.get(coll, step));
                            $4.assign(d, d.add(1n));
                        }).else(($4) => { $4.assign(found, false); });
                    });
                    $2.if(found, ($3) => {
                        const coll = $3.let(collOf(cur), cc);
                        const k = $3.let(keyOf(path.get(last)), kc);
                        $3.if(ops.has(coll, k), ($4) => {
                            const written = $4.let(write(ops.get(coll, k), k, path, gesture, carried), OptionType(rowType));
                            $4.match(written, {
                                some: ($5, entry) => {
                                    $5(ops.put(coll, k, entry));
                                    $5.assign(result, some(value));
                                },
                            });
                        });
                    });
                });
                return result;
            }) as unknown as WriteFn;
    };

    /** The step-downs' writer: a row below an entry is one of a step-down's series', in that step's collection. */
    const stepsWriterFor = (kt: EastType): WriteFn | undefined => {
        const parts = steps.flatMap((step, i) => {
            const at = `${where} › children[${i}]`;
            const accessor = stepOf(step);
            const of = building(at, kt, () => reifyAccessor([rowType, kt], onEntry(accessor))) as unknown as
                ExprType<FunctionType<[EastType, EastType], EastType>>;
            const cc = (Expr.type(of) as unknown as { output: EastType }).output;
            const writes = step.series
                .map((s) => nestedSpec(s, at).writer(cc, at))
                .filter((w): w is WriteFn => w !== undefined);
            if (writes.length === 0) return [];
            const ref: ChildRef | undefined = step.field !== undefined ? { kind: "field", field: step.field } : childRefOf(rowType, kt, accessor);
            if (ref === undefined) {
                throw new Error(
                    `${at}: a series under this step-down takes gestures, and one on its rows is written back into ` +
                    "the entry through the step-down — which must read a field of the entry, or be the entry itself, not " +
                    "compute a collection");
            }
            const { entry: childType, key: kc } = shapeOf(cc, at);
            return [{ ref, cc, kc, childType, writes }];
        });
        if (parts.length === 0) return undefined;
        return East.function([rowType, kt, PathType, IntegerType, StringType, PlanGestureType, PlanCarriedType], OptionType(rowType),
            ($, value, _key, path, depth, series, gesture, carried) => {
                const result = $.let(none, OptionType(rowType));
                for (const part of parts) {
                    const ops = collectionOps(part.cc);
                    const keyOf = $.const(segmentKeyOf(part.kc));
                    const writes = part.writes.map((w) => $.const(w));
                    $.if(result.hasTag("none"), ($2) => {
                        const coll = $2.let(part.ref.kind === "field" ? entryAccess(value)[part.ref.field]! : nodeOf(value), part.cc);
                        const k = $2.let(keyOf(path.get(depth)), part.kc);
                        $2.if(ops.has(coll, k), ($3) => {
                            const child = $3.let(ops.get(coll, k), part.childType);
                            for (const write of writes) {
                                $3.if(result.hasTag("none"), ($4) => {
                                    const written = $4.let(write(child, k, path, depth.add(1n), series, gesture, carried), OptionType(part.childType));
                                    $4.match(written, {
                                        some: ($5, entry) => {
                                            $5(ops.put(coll, k, entry));
                                            $5.assign(result, some(value));
                                        },
                                    });
                                });
                            }
                        });
                    });
                }
                return result;
            }) as unknown as WriteFn;
    };

    /** This series' writer for entries keyed by `kt`: its own rows' edits, and the rows below them. */
    const writerFor = (kt: EastType): WriteFn | undefined => writers.get(kt, () => {
        const own = ownFor(kt);
        const below = children === undefined ? undefined
            : tree !== undefined ? walkWriterFor(kt) : stepsWriterFor(kt);
        if (own === undefined && below === undefined) return undefined;
        return East.function([rowType, kt, PathType, IntegerType, StringType, PlanGestureType, PlanCarriedType], OptionType(rowType),
            ($, value, key, path, depth, series, gesture, carried) => {
                const result = $.let(none, OptionType(rowType));
                $.if(depth.equal(path.size()), ($2) => {
                    if (own === undefined) return;
                    const write = $2.const(own);
                    $2.if(series.equal(cfg.key), ($3) => { $3.assign(result, write(value, key, path, gesture, carried)); });
                }).else(($2) => {
                    if (below === undefined) return;
                    const write = $2.const(below);
                    $2.assign(result, write(value, key, path, depth, series, gesture, carried));
                });
                return result;
            }) as unknown as WriteFn;
    });

    // ── One walk (#1847) ──────────────────────────────────────────────────
    // Beside the emitter, never through it: a Plan that is not over lean rows builds what it built before.
    const walkers = new ByType<WalkFn | undefined>();
    const stepWalks = new ByType<{ readonly steps: StepsWalkFn | undefined; readonly pins: boolean } | undefined>();
    // A row that derives from the rows beneath it reads its whole subtree on the page.
    const derives = derivesFrom(recipe);
    // Each step's series, the group the walk makes together beneath a row: what the walk and the seam both read.
    const groups = steps.map((step, i) => walkGroup(step.series.map((x) => nestedSpec(x, `${where} › children[${i}]`))));

    /**
     * Its step-downs' rows by the walk for entries keyed by `kt`, as {@link stepsFor} makes them: each step's series'
     * walk — every step's, or those of the steps beneath which a series that can pin a row stands alone.
     */
    const walkStepsFor = (kt: EastType): { readonly steps: StepsWalkFn | undefined; readonly pins: boolean } | undefined => stepWalks.get(kt, () => {
        if (steps.length === 0) return { steps: undefined, pins: false };
        const parts: { of: ExprType<FunctionType<[EastType, EastType], EastType>>; cc: EastType; walks: WalkFn[]; pins: boolean }[] = [];
        for (const [i, step] of steps.entries()) {
            const at = `${where} › children[${i}]`;
            const of = building(at, kt, () => reifyAccessor([rowType, kt], onEntry(stepOf(step)))) as unknown as
                ExprType<FunctionType<[EastType, EastType], EastType>>;
            const cc = (Expr.type(of) as unknown as { output: EastType }).output;
            const group = groups[i]!;
            const made = group.series.map((spec) => spec.walker?.(cc, at));
            if (made.some((fn) => fn === undefined)) return undefined;
            parts.push({ of, cc, walks: made as WalkFn[], pins: group.pins });
        }
        const pins = parts.some((part) => part.pins);
        return {
            pins,
            steps: East.function([rowType, kt, IdOptType, PathType, PlanHiddenType, PlanWalkType, BooleanType], PlanRowsCollectionType,
                ($, value, key, under, path, hidden, walk, all) => {
                    const out = $.let([], PlanRowsCollectionType);
                    for (const part of parts) {
                        const walkStep = ($2: typeof $) => {
                            const coll = $2.let(part.of(value, key), part.cc);
                            for (const made of part.walks) $2(out.append(made(coll, path, under, hidden, walk)));
                        };
                        // Where a step can pin a row, a step that cannot is walked only where every step is.
                        if (part.pins || !pins) walkStep($);
                        else $.if(all, walkStep);
                    }
                    return out;
                }) as unknown as StepsWalkFn,
        };
    });

    /**
     * Its rows by one walk, for entries of `collection`: the emitter's loop, each entry taken as the emitter takes it and
     * its row made by the same function. Made whole, every row and every row beneath it, as the emitter makes them.
     * Named (#1438), an entry at or above a row to make: its row where it is named — told whether it has rows beneath it
     * by the refill, not by making them — and its step-downs' rows beneath an entry the refill steps through. Under the
     * page's folds, every row, and beneath it its step-downs' rows, a level down, where it shows or the folds step
     * through its path — a row deriving from them their whole subtree — and, wherever it stands, the steps beneath which
     * a series that can pin a row stands. A tree walks its depth, which the walk does not: it gives none.
     */
    const walkerFor = (collection: EastType, at: string): WalkFn | undefined => walkers.get(collection, () => {
        if (tree !== undefined) return undefined;
        const { entry, key: kt } = shapeOf(collection, at);
        assertEntry(entry, rowType, where);
        const below = walkStepsFor(kt);
        if (below === undefined) return undefined;
        const row = rowFor(kt);
        const match = matchFor(kt);
        const collapsed = collapsedFor(kt);
        const seg = keyText(kt);
        return East.function([collection, PathType, IdOptType, PlanHiddenType, PlanWalkType], PlanRowsCollectionType,
            ($, coll, prefix, parent, hidden, walk) => {
                // Every function the loop calls, bound ONCE (see the emitter). Its tests are handed `prefix`, the path
                // above the entries, as the emitter's are (#1831).
                const entryRow = $.const(row);
                const member = match === undefined ? undefined : tested($.const(match.fn), match.above);
                const collapse = collapsed === undefined ? undefined : tested($.const(collapsed.fn), collapsed.above);
                const stepRows = below.steps === undefined ? undefined : $.const(below.steps);
                // What the walk asks, read once: of its refill, and — with rows beneath its own — of the page's folds.
                const { named, refill } = walkNamed($, walk);
                const mine = $.let(refill.rows.get(cfg.key, () => East.value(new Map(), RefillRowsType)), RefillRowsType);
                const asks = stepRows === undefined ? undefined : walkFolds($, walk, named);
                // Under the folds, a row deriving from the rows beneath it has them made whole, where it descends at all.
                const whole = asks === undefined || !derives ? undefined : $.let(asks.shown.ifElse(() => wholeWalk(), () => walk), PlanWalkType);
                const out = $.let([], PlanRowsCollectionType);
                // A series the canvas leaves out makes no row, and so none beneath one (#1541, U3).
                $.if(hidden.has(cfg.key).not(), ($1) => {
                    $1.for(coll as ExprType<ArrayType<EastType>>, ($2, value, key) => {
                        const segs = $2.let(East.value([seg(key as ExprType<EastType>)], PathType), PathType);
                        const path = $2.let(prefix.concat(segs), PathType);
                        const text = pathText($2, asks?.printing ?? named, path);
                        const down = $2.let(refill.through.has(text), BooleanType);
                        // Named, an entry at no path the refill names is passed by.
                        $2.if(named.not().or(() => down.or(() => refill.at.has(text))), ($3) => {
                            const emit = ($4: typeof $3) => {
                                const id = $4.let(East.value(variant("entry", { series: cfg.key, path }), PlanRowIdType), PlanRowIdType);
                                // What the refill holds of the row, where it names it: whether it has rows beneath it.
                                const said = $4.let(mine.tryGet(text), OptionType(BooleanType));
                                const made = $4.let(named.not().or(() => said.hasTag("some")), BooleanType);
                                const fold = $4.let(collapse === undefined
                                    ? East.value(false, BooleanType)
                                    : collapse(value, key, prefix), BooleanType);
                                if (stepRows === undefined || asks === undefined) {
                                    $4.if(made, ($5) => { $5(out.pushLast(entryRow(value, key, id, parent, false, fold))); });
                                    return;
                                }
                                // Beneath it, every step where the walk descends — made whole, beneath a row that shows, beneath
                                // a path the refill or the folds step through — and, under the folds, every step beneath which
                                // a series that can pin a row stands.
                                const descend = $4.let(down.or(() => asks.descends).or(() => asks.folds.through.has(text)), BooleanType);
                                const reach = below.pins ? $4.let(descend.or(() => asks.shown), BooleanType) : descend;
                                const beneath = whole ?? walkBeneath($4, walk, asks, id, fold);
                                // The children are made first: a row rolls up (span bands) only when it has child rows.
                                const sub = $4.let(reach.ifElse(
                                    () => stepRows(value, key, East.value(some(id), IdOptType), path, hidden, beneath, descend),
                                    () => East.value([], PlanRowsCollectionType)), PlanRowsCollectionType);
                                const has = $4.let(said.match({ some: (_$5, kids) => kids, none: () => sub.size().greater(0n) }), BooleanType);
                                $4.if(made, ($5) => { $5(out.pushLast(entryRow(value, key, id, parent, has, fold))); });
                                $4(out.append(sub));
                            };
                            if (member === undefined) emit($3);
                            else $3.if(member(value, key, prefix), emit);
                        });
                    });
                });
                return out;
            }) as unknown as WalkFn;
    });

    const dataCase = caseSourceOf(cfg);
    const spec: PlanSeriesSpec = {
        key: cfg.key,
        title: cfg.title,
        subtitle: cfg.subtitle,
        icon: cfg.icon,
        arm: recipe.arm,
        keyType: cfg.keyType,
        ...(dataCase !== undefined ? { caseSource: dataCase } : {}),
        nested,
        nests: children !== undefined && !treeChildren,
        ...(treeChildren ? { treeChildren: true } : {}),
        edits: edits !== undefined,
        pins: recipe.pinned !== undefined,
        derives,
        beneath: groups,
        unlabelled: cfg.label === undefined,
        charts,
        reads: recipe.reads ?? [],
        nest: {
            rowType,
            keyType: cfg.keyType ?? StringType,
            accessors: accessorsOf(cfg),
            tree: treeField,
            steps: steps.map((step, i) => ({
                field: step.field, of: step.of as PlanSeriesNestStep<PlanSeriesSpec>["of"],
                series: step.series.map((x) => nestedSpec(x, `${where} › children[${i}]`)),
            })),
            members: [],
            aggregate: recipe.aggregate,
            subtotalsOwn: recipe.subtotalsOwn === true,
            rollup: recipe.rollup,
        },
        emitter(collection, at) {
            return emitters.get(collection, () => {
                const { entry, key: kt } = shapeOf(collection, at);
                assertEntry(entry, rowType, where);
                const row = rowFor(kt);
                const match = matchFor(kt);
                const collapsed = collapsedFor(kt);
                const below = childrenFor(kt);
                const seg = keyText(kt);
                return East.function([collection, PathType, IdOptType, PlanHiddenType], PlanRowsCollectionType, ($, coll, prefix, parent, hidden) => {
                    // Every function the loop calls, bound ONCE (see the walk). Its tests are handed `prefix`, the path
                    // above the entries, where they take it (#1831).
                    const entryRow = $.const(row);
                    const member = match === undefined ? undefined : tested($.const(match.fn), match.above);
                    const collapse = collapsed === undefined ? undefined : tested($.const(collapsed.fn), collapsed.above);
                    const childRows = below === undefined ? undefined : $.const(below);
                    const out = $.let([], PlanRowsCollectionType);
                    // A series the canvas leaves out makes no row, and so none beneath one (#1541, U3).
                    $.if(hidden.has(cfg.key).not(), ($1) => {
                        $1.for(coll as ExprType<ArrayType<EastType>>, ($2, value, key) => {
                            const emit = ($3: typeof $2) => {
                                const segs = $3.let(East.value([seg(key as ExprType<EastType>)], PathType), PathType);
                                const path = $3.let(prefix.concat(segs), PathType);
                                const id = $3.let(East.value(variant("entry", { series: cfg.key, path }), PlanRowIdType), PlanRowIdType);
                                const fold = $3.let(collapse === undefined
                                    ? East.value(false, BooleanType)
                                    : collapse(value, key, prefix), BooleanType);
                                if (childRows === undefined) {
                                    $3(out.pushLast(entryRow(value, key, id, parent, false, fold)));
                                    return;
                                }
                                // The children are built first: a row rolls up
                                // (span bands) only when it has child rows.
                                const sub = $3.let(childRows(value, key, id, path, hidden), PlanRowsCollectionType);
                                $3(out.pushLast(entryRow(value, key, id, parent, sub.size().greater(0n), fold)));
                                $3(out.append(sub));
                            };
                            if (member === undefined) emit($2);
                            else $2.if(member(value, key, prefix), emit);
                        });
                    });
                    return out;
                }) as unknown as EmitFn;
            });
        },
        // One block of the entries' rows — what a paged canvas pages (#823).
        blocks(collection, at) {
            return blockLists.get(collection, () => oneBlock(collection, cfg.key, spec.emitter(collection, at), false, charts));
        },
        entryParts(entry, kt, at) {
            assertEntry(entry, rowType, at);
            return { match: matchFor(kt), row: rowFor(kt) };
        },
        childrenFor,
        stepsFor,
        collapsedFor,
        writer(collection, at) {
            const { entry, key: kt } = shapeOf(collection, at);
            assertEntry(entry, rowType, where);
            return writerFor(kt);
        },
        ownFor,
        walker: walkerFor,
        // One block of the entries' rows by the walk, as `blocks` lays it out.
        walkBlocks(collection, at) {
            const walk = walkerFor(collection, at);
            return walk === undefined ? undefined : walkBlock(collection, cfg.key, walk, charts);
        },
        walkStepsFor,
    };
    return spec;
}

/** The build spec of a `views` series. */
function viewsSpec(rowType: EastType, cfg: PlanViewsSeriesConfig<EastType, EastType>, members: PlanSeriesValue<PlanAxisKindLiteral>[]): PlanSeriesSpec {
    const where = `Plan.series.views "${cfg.key}"`;
    if (members.length === 0) throw new Error(`${where}: a views series lists at least one member series`);
    const memberSpecs = members.map((m, i) => {
        const spec = nestedSpec(m, `${where}[${i}]`);
        if (spec.entryParts === undefined || spec.arm === "group") {
            throw new Error(`${where}: member ${nameOf(spec)} is not a row series — a view is one row per entry (span, buckets, chart, heat, table, cards or events)`);
        }
        if (spec.nests) {
            throw new Error(`${where}: member ${nameOf(spec)} declares \`children\` — an entry's children belong to the views (they nest under its first view row); move \`children\` there`);
        }
        return spec;
    });
    // The views' own membership, collapse and children are a data series'
    // envelope without a row of its own — built by the same machinery. A
    // step-down's children are its own series' rows; a bare accessor's are more
    // of the views' entries, which the views walk themselves below (#1219), so
    // each child entry draws as its members' rows, never as the host's.
    const host = dataSpec(rowType, {
        key: cfg.key, title: cfg.title, label: () => "",
        ...(cfg.keyType !== undefined ? { keyType: cfg.keyType } : {}),
        ...(cfg.match !== undefined ? { match: cfg.match } : {}),
        ...(cfg.children !== undefined ? { children: cfg.children } : {}),
        ...(cfg.collapsed !== undefined ? { collapsed: cfg.collapsed } : {}),
    }, { arm: "views", kind: () => groupKind(East.value(variant("none", null), PlanGroupSummaryType)) });
    const emitters = new ByType<EmitFn>();
    const blockLists = new ByType<BlocksFn>();
    const writerLists = new ByType<WriteFn | undefined>();

    // ── A tree: more of the views' own entries (#1219, #1436) — a field of the
    // entry, or the event kinds' accessor computing them (#1194) ──
    const children = cfg.children as unknown;
    const treeField = typeof children === "string" ? children : undefined;
    const bare: ((v: ExprType<EastType>, k: ExprType<EastType>) => Expr) | undefined = treeField !== undefined
        ? (v) => collectionOn(v, treeField) as unknown as Expr
        : typeof children === "function" ? children as (v: ExprType<EastType>, k: ExprType<EastType>) => Expr : undefined;
    const nodeOf = entryNodeOf(rowType);
    const entryAccess = (value: ExprType<EastType>) => nodeOf(value) as unknown as Record<string, ExprType<EastType>>;
    const childOfs = new ByType<ExprType<FunctionType<[EastType, EastType], EastType>>>();
    /** The bare accessor, built for entries keyed by `kt` — the child collection's type is its output. */
    const childOf = (kt: EastType) => childOfs.get(kt, () => building(where, kt, () =>
        reifyAccessor([rowType, kt], (v: ExprType<EastType>, k: ExprType<EastType>) => bare!(nodeOf(v), k))) as unknown as
        ExprType<FunctionType<[EastType, EastType], EastType>>);
    const walks = new ByType<ExprType<FunctionType<[EastType, ArrayType<StringType>, PlanRowIdType, PlanHiddenType], PlanRowsCollectionType>>>();

    /**
     * The subtree below one entry, over the child collection type `cc`: every
     * level's matched entries in pre-order, each drawn as its members' rows —
     * adjacent, in declared order, those whose own `match` takes it and the
     * canvas does not leave out (#1541, U3) — with its children after all of
     * them, nested under the first that shows.
     */
    const walkFor = (cc: EastType): ExprType<FunctionType<[EastType, ArrayType<StringType>, PlanRowIdType, PlanHiddenType], PlanRowsCollectionType>> =>
        walks.get(cc, () => {
            const at = `${where} › children`;
            const { entry, key: kc } = shapeOf(cc, at);
            assertEntry(entry, rowType, `${at} (a tree's children are more of this series' rows — step down to another type with Plan.children)`);
            const next = childOf(kc);
            const nextType = (Expr.type(next) as unknown as { output: EastType }).output;
            if (!isTypeEqual(nextType, cc)) {
                throw new Error(`${at}: a recursive series' children must be the same collection type at every level`);
            }
            const parts = memberSpecs.map((m) => m.entryParts!(entry, kc, `${where} › ${nameOf(m)}`));
            const match = host.entryParts!(entry, kc, where).match;
            const collapsed = host.collapsedFor!(kc);
            const seg = keyText(kc);
            const Frame = StructType({ value: rowType, key: kc, path: PathType, parent: PlanRowIdType });
            const Frames = ArrayType(Frame);
            // A level's matched entries as frames, REVERSED — so the stack
            // pops the first of them first. `path` is their parent's: the path above them (#1831).
            const framesOf = East.function([cc, PathType, PlanRowIdType], Frames, ($, coll, path, parentId) => {
                const frames = $.let([], Frames);
                const member = match === undefined ? undefined : tested($.const(match.fn), match.above);
                $.for(coll as ExprType<ArrayType<EastType>>, ($2, value, key) => {
                    const add = ($3: typeof $2) => {
                        const segs = $3.let(East.value([seg(key as ExprType<EastType>)], PathType), PathType);
                        $3(frames.pushLast(East.value({ value, key, path: path.concat(segs), parent: parentId }, Frame)));
                    };
                    if (member === undefined) add($2);
                    else $2.if(member(value, key, path), add);
                });
                $(frames.reverseInPlace());
                return frames;
            });
            return East.function([cc, PathType, PlanRowIdType, PlanHiddenType], PlanRowsCollectionType, ($, coll, path0, parent0, hidden) => {
                // Every function the loop calls, bound ONCE (see the data walk).
                const frames = $.const(framesOf);
                const childrenOf = $.const(next);
                const rowsOf = parts.map((p) => $.const(p.row));
                const showsOf = parts.map((p) => (p.match === undefined ? undefined : tested($.const(p.match.fn), p.match.above)));
                const collapse = collapsed === undefined ? undefined : tested($.const(collapsed.fn), collapsed.above);
                // Whether the canvas leaves each member in, read once (#1541, U3).
                const ons = memberSpecs.map((m) => $.let(hidden.has(m.key).not(), BooleanType));
                const out = $.let([], PlanRowsCollectionType);
                const stack = $.let(frames(coll, path0, parent0), Frames);
                $.while(stack.size().greater(0n), ($2) => {
                    const f = $2.let(stack.popLast(), Frame);
                    const ids = memberSpecs.map((m) =>
                        $2.let(East.value(variant("entry", { series: m.key, path: f.path }), PlanRowIdType), PlanRowIdType));
                    const present = showsOf.map((shows, i) => (shows === undefined
                        ? ons[i]!
                        : $2.let(ons[i]!.and(() => shows(f.value, f.key, aboveIn(f.path))), BooleanType)));
                    // The first member whose row shows — the entry's children nest under it.
                    const first = $2.let(-1n, IntegerType);
                    for (let i = parts.length - 1; i >= 0; i--) {
                        $2.if(present[i]!, ($3) => { $3.assign(first, BigInt(i)); });
                    }
                    const firstId = $2.let(ids[0]!, PlanRowIdType);
                    for (let i = 1; i < ids.length; i++) {
                        $2.if(first.equal(BigInt(i)), ($3) => { $3.assign(firstId, ids[i]!); });
                    }
                    const below = $2.let(first.greaterEqual(0n).ifElse(
                        () => frames(childrenOf(f.value, f.key), f.path, firstId),
                        () => East.value([], Frames)), Frames);
                    const parent = $2.let(East.value(some(f.parent), IdOptType), IdOptType);
                    const fold = $2.let(collapse === undefined
                        ? East.value(false, BooleanType)
                        : collapse(f.value, f.key, aboveIn(f.path)), BooleanType);
                    const noFold = $2.let(East.value(false, BooleanType), BooleanType);
                    parts.forEach((_p, i) => {
                        const isFirst = $2.let(first.equal(BigInt(i)), BooleanType);
                        const hasChildren = $2.let(isFirst.and(() => below.size().greater(0n)), BooleanType);
                        const viewRow = rowsOf[i]!;
                        $2.if(present[i]!, ($3) => {
                            $3(out.pushLast(viewRow(f.value, f.key, ids[i]!, parent, hasChildren,
                                isFirst.ifElse(() => fold, () => noFold))));
                        });
                    });
                    $2(stack.append(below));
                });
                return out;
            });
        });

    /** The entry's children rows for entries keyed by `kt`: a step-down's through the host, a bare accessor's walked here. */
    const childrenFor = (kt: EastType): ChildrenFn | undefined => {
        if (bare === undefined) return host.childrenFor!(kt);
        const of = childOf(kt);
        const walk = walkFor((Expr.type(of) as unknown as { output: EastType }).output);
        return East.function([rowType, kt, PlanRowIdType, PathType, PlanHiddenType], PlanRowsCollectionType,
            (_$, value, key, id, path, hidden) => walk(of(value, key), path, id, hidden)) as unknown as ChildrenFn;
    };

    const walkWriters = new ByType<WriteFn | undefined>();
    /**
     * The writer below an entry, through a bare accessor: down the path to the
     * entry the row is one of, through the field `children` reads, and the
     * gesture written by the member whose row it was made on.
     */
    const walkWriterFor = (kt: EastType): WriteFn | undefined => walkWriters.get(kt, () => {
        const at = `${where} › children`;
        const of = childOf(kt);
        const cc = (Expr.type(of) as unknown as { output: EastType }).output;
        const { entry, key: kc } = shapeOf(cc, at);
        assertEntry(entry, rowType, at);
        const owns = memberSpecs.flatMap((m) => {
            const own = m.ownFor?.(kc);
            return own === undefined ? [] : [{ key: m.key, own }];
        });
        if (owns.length === 0) return undefined;
        const ref: ChildRef | undefined = treeField !== undefined ? { kind: "field", field: treeField } : childRefOf(rowType, kt, bare!);
        if (ref === undefined) {
            throw new Error(
                `${at}: a member takes gestures, and one on a child row is written back into its entry through ` +
                "`children` — which must read a field of the entry, not compute a collection");
        }
        const ops = collectionOps(cc);
        const collOf = (value: ExprType<EastType>) => (ref.kind === "field" ? entryAccess(value)[ref.field]! : nodeOf(value));
        return East.function([rowType, kt, PathType, IntegerType, StringType, PlanGestureType, PlanCarriedType], OptionType(rowType),
            ($, value, _key, path, depth, series, gesture, carried) => {
                const result = $.let(none, OptionType(rowType));
                const writes = owns.map((o) => ({ key: o.key, own: $.const(o.own) }));
                const keyOf = $.const(segmentKeyOf(kc));
                const cur = $.let(value, rowType);
                const d = $.let(depth, IntegerType);
                const last = $.let(path.size().subtract(1n), IntegerType);
                // Down to the target's parent, then the target itself — a path
                // through an entry the tree lacks writes nothing.
                const found = $.let(true, BooleanType);
                $.while(d.less(last).and(() => found), ($2) => {
                    const coll = $2.let(collOf(cur), cc);
                    const step = $2.let(keyOf(path.get(d)), kc);
                    $2.if(ops.has(coll, step), ($3) => {
                        $3.assign(cur, ops.get(coll, step));
                        $3.assign(d, d.add(1n));
                    }).else(($3) => { $3.assign(found, false); });
                });
                $.if(found, ($2) => {
                    const coll = $2.let(collOf(cur), cc);
                    const k = $2.let(keyOf(path.get(last)), kc);
                    $2.if(ops.has(coll, k), ($3) => {
                        const target = $3.let(ops.get(coll, k), rowType);
                        for (const w of writes) {
                            $3.if(result.hasTag("none").and(() => series.equal(w.key)), ($4) => {
                                const written = $4.let(w.own(target, k, path, gesture, carried), OptionType(rowType));
                                $4.match(written, {
                                    some: ($5, next) => {
                                        $5(ops.put(coll, k, next));
                                        $5.assign(result, some(value));
                                    },
                                });
                            });
                        }
                    });
                });
                return result;
            }) as unknown as WriteFn;
    });
    // How many chart rows each entry makes (#1398): a row a member — a chart member's own `match` deciding by entry
    // whether its row shows — and below them a tree's walk of more of the views' entries, each its members'
    // rows, or a step-down's series' over the child collection.
    const memberCharts = chartsOf(memberSpecs);
    const charts = entryCharts(memberCharts,
        cfg.children === undefined ? 0 : bare !== undefined ? memberCharts : chartsOf(host.nested), cfg.match !== undefined);
    // With a member left out (#1541, U3) an entry makes the chart rows of the members left in: the same for every
    // entry still, so a block says it of what is hidden. Where the count varies by entry it stays unsaid.
    const chartsShown = charts === undefined || charts === 0 ? charts
        : (hidden: ExprType<PlanHiddenType>): ExprType<OptionType<IntegerType>> => Expr.block(($) => {
            const count = $.let(0n, IntegerType);
            for (const m of memberSpecs) {
                if (m.charts === undefined || m.charts === 0) continue;
                $.if(hidden.has(m.key).not(), ($2) => { $2.assign(count, count.add(BigInt(m.charts!))); });
            }
            return East.value(some(count), OptionType(IntegerType));
        });
    const viewsCase = caseSourceOf(cfg);
    const spec: PlanSeriesSpec = {
        key: cfg.key,
        title: cfg.title,
        subtitle: cfg.subtitle,
        icon: cfg.icon,
        arm: "views",
        keyType: cfg.keyType,
        ...(viewsCase !== undefined ? { caseSource: viewsCase } : {}),
        nested: [...memberSpecs, ...host.nested],
        nests: cfg.children !== undefined,
        charts,
        reads: [],
        // Its members read its own entries; its children are the host envelope's (#1435).
        nest: { ...host.nest!, members: memberSpecs },
        emitter(collection, at) {
            return emitters.get(collection, () => {
                const { entry, key: kt } = shapeOf(collection, at);
                assertEntry(entry, rowType, where);
                const parts = memberSpecs.map((m) => m.entryParts!(entry, kt, `${where} › ${nameOf(m)}`));
                const hostParts = host.entryParts!(entry, kt, where);
                const hostKids = childrenFor(kt);
                const hostCollapse = host.collapsedFor!(kt);
                const seg = keyText(kt);
                return East.function([collection, PathType, IdOptType, PlanHiddenType], PlanRowsCollectionType, ($, coll, prefix, parent, hidden) => {
                    // Every function the loop calls, bound ONCE (see the data walk). Its tests are handed `prefix`, the
                    // path above the entries, where they take it (#1831).
                    const rowsOf = parts.map((p) => $.const(p.row));
                    const showsOf = parts.map((p) => (p.match === undefined ? undefined : tested($.const(p.match.fn), p.match.above)));
                    const member = hostParts.match === undefined ? undefined : tested($.const(hostParts.match.fn), hostParts.match.above);
                    const childRows = hostKids === undefined ? undefined : $.const(hostKids);
                    const collapse = hostCollapse === undefined ? undefined : tested($.const(hostCollapse.fn), hostCollapse.above);
                    // Whether the canvas leaves each member in, read once (#1541, U3).
                    const ons = memberSpecs.map((m) => $.let(hidden.has(m.key).not(), BooleanType));
                    const out = $.let([], PlanRowsCollectionType);
                    // The views left out make no row, and so none beneath one.
                    $.if(hidden.has(cfg.key).not(), ($1) => {
                        $1.for(coll as ExprType<ArrayType<EastType>>, ($2, value, key) => {
                            const emit = ($3: typeof $2) => {
                                const segs = $3.let(East.value([seg(key as ExprType<EastType>)], PathType), PathType);
                                const path = $3.let(prefix.concat(segs), PathType);
                                const ids = memberSpecs.map((m) =>
                                    $3.let(East.value(variant("entry", { series: m.key, path }), PlanRowIdType), PlanRowIdType));
                                const present = showsOf.map((shows, i) => (shows === undefined
                                    ? ons[i]!
                                    : $3.let(ons[i]!.and(() => shows(value, key, prefix)), BooleanType)));
                                // The first member whose row shows — the entry's
                                // children nest under it.
                                const first = $3.let(-1n, IntegerType);
                                for (let i = parts.length - 1; i >= 0; i--) {
                                    $3.if(present[i]!, ($4) => { $4.assign(first, BigInt(i)); });
                                }
                                let sub: ExprType<PlanRowsCollectionType> | undefined;
                                if (childRows !== undefined) {
                                    const firstId = $3.let(ids[0]!, PlanRowIdType);
                                    for (let i = 1; i < ids.length; i++) {
                                        $3.if(first.equal(BigInt(i)), ($4) => { $4.assign(firstId, ids[i]!); });
                                    }
                                    sub = $3.let(first.greaterEqual(0n).ifElse(
                                        () => childRows(value, key, firstId, path, hidden),
                                        () => East.value([], PlanRowsCollectionType)), PlanRowsCollectionType);
                                }
                                const fold = $3.let(collapse === undefined
                                    ? East.value(false, BooleanType)
                                    : collapse(value, key, prefix), BooleanType);
                                const noFold = $3.let(East.value(false, BooleanType), BooleanType);
                                parts.forEach((_p, i) => {
                                    const isFirst = $3.let(first.equal(BigInt(i)), BooleanType);
                                    const kids = sub;
                                    const hasChildren = $3.let(kids === undefined
                                        ? East.value(false, BooleanType)
                                        : isFirst.and(() => kids.size().greater(0n)), BooleanType);
                                    const viewRow = rowsOf[i]!;
                                    $3.if(present[i]!, ($4) => {
                                        $4(out.pushLast(viewRow(value, key, ids[i]!, parent, hasChildren,
                                            isFirst.ifElse(() => fold, () => noFold))));
                                    });
                                });
                                if (sub !== undefined) $3(out.append(sub));
                            };
                            if (member === undefined) emit($2);
                            else $2.if(member(value, key, prefix), emit);
                        });
                    });
                    return out;
                }) as unknown as EmitFn;
            });
        },
        // One block of the entries' view rows — what a paged canvas pages (#823).
        blocks(collection, at) {
            return blockLists.get(collection, () => oneBlock(collection, cfg.key, spec.emitter(collection, at), false, chartsShown));
        },
        // An entry's view rows are its members' own (each at the entry's path,
        // under its member's key), and the rows below them the views' (#880).
        writer(collection, at) {
            return writerLists.get(collection, () => {
                const { entry, key: kt } = shapeOf(collection, at);
                assertEntry(entry, rowType, where);
                const owns = memberSpecs.flatMap((m) => {
                    const own = m.ownFor?.(kt);
                    return own === undefined ? [] : [{ key: m.key, own }];
                });
                // Below an entry: a step-down's rows are written by its series
                // through the host; a bare accessor's are the members' own (#1219).
                const below = bare === undefined ? host.writer(collection, at) : walkWriterFor(kt);
                if (owns.length === 0 && below === undefined) return undefined;
                return East.function([rowType, kt, PathType, IntegerType, StringType, PlanGestureType, PlanCarriedType], OptionType(rowType),
                    ($, value, key, path, depth, series, gesture, carried) => {
                        const result = $.let(none, OptionType(rowType));
                        $.if(depth.equal(path.size()), ($2) => {
                            for (const o of owns) {
                                const write = $2.const(o.own);
                                $2.if(series.equal(o.key), ($3) => { $3.assign(result, write(value, key, path, gesture, carried)); });
                            }
                        }).else(($2) => {
                            if (below === undefined) return;
                            const write = $2.const(below);
                            $2.assign(result, write(value, key, path, depth, series, gesture, carried));
                        });
                        return result;
                    }) as unknown as WriteFn;
            });
        },
    };
    return spec;
}

/** The kinds of series a resource's `series` may be: a row over its own row (#1541, U1). */
const LANDING_MEMBER_ARMS: readonly PlanSeriesArm[] = ["span", "buckets", "chart", "heat", "table", "cards", "events"];

/** A `resources` series' config with its entry type erased: what the build machinery reads. */
type AnyLandingConfig = Omit<PlanResourcesSeriesConfig<EastType, EastType>, "children" | "series"> & {
    readonly children?: unknown;
    /** A kinds case's `row: false` (#1541, U2): its own row not drawn, its series and children at its level. */
    readonly row?: false;
};

/**
 * The build spec of a `resources` series (#1541, U1).
 *
 * @remarks
 * Each entry it takes is one LANDING ROW, at the entry's path under the
 * series' key: the row its event kinds land on. It holds no element of its
 * own — the Plan fills it with the events whose resource is the entry's key,
 * and adds a row beside it for each further way its kinds draw — so a Plan
 * with no event kinds draws it as the resource's empty row. Declaring `lanes`,
 * it is a row of tiles in those lanes, every one drawn, from the start.
 *
 * Its `series` follow it, each at the same path under its own key and nested
 * under it, so folding the row folds them; then, for a tree, the resources
 * under it, each a landing row with its series in turn, its bands rolling up
 * the events of those beneath it. A gesture on one of its series' rows is
 * written by that series, at any depth of the tree.
 *
 * Given a `summary` or a `summaryAggregate` (#1827), its row is a group's row
 * instead, its strip read as a group's is: a row no event lands on directly,
 * which the Plan holds its event kinds to as it is built.
 *
 * Step-downs (#1541, U2) follow its `series` instead of a tree: each one's
 * child rows, laid out by its own series under the landing row, as a `views`'
 * are — a resources series among them the rows an event kind's `child` lands
 * on. A gesture on one of their rows is written by the series that draws it,
 * into the entry.
 *
 * @param rowType - The entry type
 * @param cfg - Its accessors, lanes, and its tree or step-downs
 * @param members - Its series, each a row over the resource's own row
 * @returns The spec
 */
function landingSpec(rowType: EastType, cfg: AnyLandingConfig, members: readonly PlanSeriesValue<PlanAxisKindLiteral>[]): PlanSeriesSpec {
    const where = `Plan.series.resources "${cfg.key}"`;
    if (typeof cfg.label !== "function") throw new Error(`${where}: ${LANDING_LABEL}`);
    const memberSpecs = members.map((m, i) => {
        const spec = nestedSpec(m, `${where} › series[${i}]`);
        if (!LANDING_MEMBER_ARMS.includes(spec.arm)) {
            throw new Error(`${where}: series[${i}] is a ${nameOf(spec)} series — a resource's series are rows over its own row: ` +
                "a span, buckets, chart, heat, table, cards or events series");
        }
        return spec;
    });
    const recursive = (rowType as { type: string }).type === "Recursive";
    const nodeOf = entryNodeOf(rowType);
    // A tree: more of its own rows, by the field holding them. Anything else `children` holds is a step-down to child
    // rows of another type (#1541, U2): a data series' envelope with no row of its own lays them out and writes them
    // back, as a `views`' is — built by the same machinery.
    const tree = typeof cfg.children === "string" ? cfg.children : undefined;
    if (tree !== undefined) checkTree(rowType, tree, where);
    // `row: false` (#1541, U2): the entry's own row is not drawn, and its series and children stand at its level.
    const drawn = cfg.row !== false;
    // Its own row's strip (#1827), read as a group's is: the row is then a group's, on which no event lands directly — the
    // Plan holds its event kinds to that as it is built.
    const summarised = cfg.summary !== undefined || cfg.summaryAggregate !== undefined;
    if (cfg.summary !== undefined && cfg.summaryAggregate !== undefined) {
        throw new Error(
            `${where}: give \`summary\` (explicit strip cells) OR \`summaryAggregate\` (cells derived from the rows beneath it) — ` +
            "its row shows one or the other");
    }
    if (summarised && !drawn) {
        throw new Error(`${where}: a summary is drawn on the resource's own row, and its row is not drawn (row: false) — draw the row, or leave the summary out`);
    }
    if (summarised && cfg.lanes !== undefined) {
        throw new Error(`${where}: lanes are where events land on the resource's own row, and a row with a summary takes no event ` +
            "(#1789) — leave `lanes` out, or the summary");
    }
    // The row is a group's band: its gutter its name, its value and its status, and nothing else is drawn.
    for (const unread of ["sub", "stacked", "id", "expand"] as const) {
        if (summarised && cfg[unread] !== undefined) {
            throw new Error(`${where}: a row with a summary is a group's band, whose gutter draws its name, its value and its status — ` +
                `\`${unread}\` is not drawn there: leave \`${unread}\` out, or the summary`);
        }
    }
    // A tree's every row is a resource of the series, a leaf's too, its kinds landing on each: with a summary, each a band
    // that takes no event, and a leaf's folding nothing.
    if (summarised && tree !== undefined) {
        throw new Error(`${where}: a tree's rows are each a resource its kinds land on, and a row with a summary takes no event (#1789) — ` +
            "step down to the rows beneath with Plan.children(field, [series…]), or leave the summary out");
    }
    // A strip over nothing, as a group with no members: a band whose caret folds nothing.
    if (summarised && cfg.children === undefined && members.length === 0) {
        throw new Error(`${where}: a summary is drawn on the resource's row over the rows beneath it, and it has none — give it ` +
            "`children` (Plan.children(field, [series…])) or `series`, or leave the summary out");
    }
    const summary = consumerField(rowType, cfg.summary, "heat", where, "summary");
    const declared = summarised && summary === undefined ? groupSummary(undefined, cfg.summaryAggregate, where) : undefined;
    const host = cfg.children === undefined || tree !== undefined ? undefined : dataSpec(rowType, {
        key: cfg.key, title: cfg.title, label: () => "",
        ...(cfg.keyType !== undefined ? { keyType: cfg.keyType } : {}),
        children: cfg.children,
    }, { arm: "resources", kind: () => groupKind(East.value(variant("none", null), PlanGroupSummaryType)) });
    const rollup = resolveTag(cfg.rollup ?? "union", PlanRollupType);
    const RollupOpt = OptionType(PlanRollupType);

    const rows = new ByType<EntryRowFn>();
    const matches = new ByType<EntryTest | undefined>();
    const collapses = new ByType<EntryTest | undefined>();
    // Whether a function of its landing row takes the path above the entry (#1831).
    const rowAbove = rowTakesPath(cfg);
    const emitters = new ByType<EmitFn>();
    const blockLists = new ByType<BlocksFn>();
    const writerLists = new ByType<WriteFn | undefined>();
    const walks = new ByType<ExprType<FunctionType<[EastType, ArrayType<StringType>, PlanRowIdType, PlanHiddenType], PlanRowsCollectionType>>>();

    /** The landing row: `(value, key, id, parent, rolls, collapsed) → row` — `rolls`, whether resources of its tree sit under it. */
    const rowFor = (kt: EastType): EntryRowFn => rows.get(kt, () => building(where, kt, () => East.function(
        [rowType, kt, PlanRowIdType, IdOptType, BooleanType, BooleanType], PlanRowType,
        ($, value, key, id, parent, rolls, collapsed) => {
            const entry = recursive ? $.let(nodeOf(value)) : value;
            // The path above the entry (#1831), where a function of its row takes it: its row's path, its key left off.
            const above = rowAbove ? $.let(aboveIn(id.unwrap("entry").path), PathType) : undefined;
            const bands = $.let(rolls.ifElse(() => East.value(some(rollup), RollupOpt), () => East.value(none, RollupOpt)), RollupOpt);
            return planRow({
                id, parent,
                gutter: planGutter({
                    label: callOfRow(cfg.label, [entry, key], above),
                    ...(cfg.id !== undefined ? { id: cfg.id } : {}),
                    ...(cfg.stacked !== undefined ? { stacked: cfg.stacked } : {}),
                    ...(cfg.sub !== undefined ? { sub: callOfRow(cfg.sub, [entry, key], above) } : {}),
                    ...(cfg.value !== undefined ? { value: callOfRow(cfg.value, [entry, key], above) } : {}),
                }),
                // A group's row, where it declares a summary (#1827): its strip, the cells it gives — handed the path above
                // the entry where they take it, as a group's are (#1831) — or the aggregate it declares. Else its tiles'
                // lanes, where it declares them: every one drawn from the start. Otherwise the row of bars the Plan fills,
                // or leaves empty.
                kind: summarised
                    ? groupKind(declared ?? East.value(
                        variant("cells", East.value(summary!.at(entry, key, value, above) as SubtypeExprOrValue<PlanHeatCellsType>, PlanHeatCellsType)),
                        PlanGroupSummaryType))
                    : cfg.lanes !== undefined
                        ? bucketsKind({ lanes: callOfRow(cfg.lanes, [entry, key], above), events: [] })
                        : spanKind({ runs: [] }, bands),
                collapsed,
                ...(cfg.status !== undefined ? { status: callOfRow(cfg.status, [entry, key], above) } : {}),
                ...(cfg.expand !== undefined ? { expand: callOfRow(cfg.expand, [entry, key], above) } : {}),
            });
        },
    ) as unknown as EntryRowFn));
    const matchFor = (kt: EastType): EntryTest | undefined => matches.get(kt, () => {
        const match = cfg.match;
        if (match === undefined) return undefined;
        return building(where, kt, () => entryTest(rowType, kt, match, (value, key, above) => callOfRow(match, [nodeOf(value), key], above)));
    });
    const collapsedFor = (kt: EastType): EntryTest | undefined => collapses.get(kt, () => {
        const collapsed = cfg.collapsed;
        if (collapsed === undefined) return undefined;
        return building(where, kt, () => entryTest(rowType, kt, collapsed, (value, key, above) =>
            typeof collapsed === "boolean"
                ? East.value(collapsed, BooleanType)
                : East.value(callOfRow(collapsed, [nodeOf(value), key], above), BooleanType)));
    });
    /** Its series' rows for one entry, built for entries keyed by `kt`: each over a collection of that entry alone. */
    const membersFor = (kt: EastType): { readonly single: DictType<EastType, EastType>; readonly emits: readonly EmitFn[] } => {
        const single = DictType(kt, rowType);
        return { single, emits: memberSpecs.map((m) => m.emitter(single, `${where} › ${nameOf(m)}`)) };
    };
    /** The tree's children of an entry keyed by `kt`, reified once: the child collection's type is its output. */
    const childOf = (kt: EastType) => building(where, kt, () =>
        reifyAccessor([rowType, kt], (v: ExprType<EastType>) => collectionOn(nodeOf(v), tree!) as unknown as Expr)) as unknown as
        ExprType<FunctionType<[EastType, EastType], EastType>>;
    /** Whether an entry starts folded, its test handed the path above it where it takes it (#1831). */
    const collapseOf = (
        $: { let: (v: unknown, t: EastType) => unknown }, collapse: ReturnType<typeof tested> | undefined,
        value: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>,
    ) => $.let(collapse === undefined ? East.value(false, BooleanType) : collapse(value, key, above), BooleanType) as ExprType<BooleanType>;

    /**
     * The tree below one entry, over the child collection type `cc`: every level's matched entries in pre-order, each
     * its landing row, its series' rows nested under it, then the resources under it.
     */
    const walkFor = (cc: EastType) => walks.get(cc, () => {
        const at = `${where} › children`;
        const { entry, key: kc } = shapeOf(cc, at);
        assertEntry(entry, rowType, `${at} (a tree's children are more of this series' rows)`);
        const next = childOf(kc);
        const row = rowFor(kc);
        const match = matchFor(kc);
        const collapsed = collapsedFor(kc);
        const { single, emits } = membersFor(kc);
        const seg = keyText(kc);
        const Frame = StructType({ value: rowType, key: kc, prefix: PathType, path: PathType, parent: PlanRowIdType });
        const Frames = ArrayType(Frame);
        // A level's matched entries as frames, REVERSED, so the stack pops the first of them first.
        const framesOf = East.function([cc, PathType, PlanRowIdType], Frames, ($, coll, prefix, parentId) => {
            const frames = $.let([], Frames);
            const member = match === undefined ? undefined : tested($.const(match.fn), match.above);
            $.for(coll as ExprType<ArrayType<EastType>>, ($2, value, key) => {
                const add = ($3: typeof $2) => {
                    const segs = $3.let(East.value([seg(key as ExprType<EastType>)], PathType), PathType);
                    $3(frames.pushLast(East.value({ value, key, prefix, path: prefix.concat(segs), parent: parentId }, Frame)));
                };
                if (member === undefined) add($2);
                else $2.if(member(value, key, prefix), add);
            });
            $(frames.reverseInPlace());
            return frames;
        });
        return East.function([cc, PathType, PlanRowIdType, PlanHiddenType], PlanRowsCollectionType, ($, coll, path0, parent0, hidden) => {
            // Every function the loop calls, bound ONCE (see the data walk).
            const frames = $.const(framesOf);
            const childrenOf = $.const(next);
            const entryRow = $.const(row);
            const memberRows = emits.map((e) => $.const(e));
            const collapse = collapsed === undefined ? undefined : tested($.const(collapsed.fn), collapsed.above);
            const out = $.let([], PlanRowsCollectionType);
            const stack = $.let(frames(coll, path0, parent0), Frames);
            $.while(stack.size().greater(0n), ($2) => {
                const f = $2.let(stack.popLast(), Frame);
                const id = $2.let(East.value(variant("entry", { series: cfg.key, path: f.path }), PlanRowIdType), PlanRowIdType);
                const under = $2.let(East.value(some(id), IdOptType), IdOptType);
                const below = $2.let(frames(childrenOf(f.value, f.key), f.path, id), Frames);
                const parent = $2.let(East.value(some(f.parent), IdOptType), IdOptType);
                const one = $2.let(new Map(), single);
                $2(one.insert(f.key, f.value));
                const sub = $2.let([], PlanRowsCollectionType);
                for (const rowsOf of memberRows) $2(sub.append(rowsOf(one, f.prefix, under, hidden)));
                const fold = collapseOf($2 as never, collapse, f.value, f.key, f.prefix);
                $2(out.pushLast(entryRow(f.value, f.key, id, parent, below.size().greater(0n), fold)));
                $2(out.append(sub));
                $2(stack.append(below));
            });
            return out;
        });
    });

    // How many chart rows each entry makes (#1398): its series', the same for every entry, of those the canvas leaves in —
    // where it has no tree, whose depth is the data's.
    const memberCharts = chartsOf(memberSpecs);
    const charts = entryCharts(memberCharts, host !== undefined ? chartsOf(host.nested) : tree === undefined ? 0 : memberCharts, cfg.match !== undefined);
    const chartsShown = charts === undefined || charts === 0 ? charts
        : (hidden: ExprType<PlanHiddenType>): ExprType<OptionType<IntegerType>> => Expr.block(($) => {
            const count = $.let(0n, IntegerType);
            for (const m of memberSpecs) {
                if (m.charts === undefined || m.charts === 0) continue;
                $.if(hidden.has(m.key).not(), ($2) => { $2.assign(count, count.add(BigInt(m.charts!))); });
            }
            return East.value(some(count), OptionType(IntegerType));
        });

    // ── One walk (#1847), beside the emitter ──────────────────────────────
    const walkers = new ByType<WalkFn | undefined>();
    // Its own series, which the walk makes together beneath its row — however it is folded, where a series that can pin
    // a row stands among them, or beneath them.
    const own = walkGroup(memberSpecs);
    const allNested = host === undefined ? memberSpecs : [...memberSpecs, ...host.nested];
    // A resource / kinds row with `summaryAggregate` over direct non-deriving children (e.g. leaf heat rows or groups
    // with explicit `summary`) stays lean — one level beneath suffices when it shows — while one above a child that
    // itself derives (nested heat/table/group/resource aggregate) must walk whole so the child's derived cells populate
    // this row's summary strip (#1847).
    const derives = cfg.summaryAggregate !== undefined && childDerives(allNested);
    /**
     * Its rows by one walk, for entries of `collection`: the emitter's loop, each entry taken as the emitter takes it —
     * its landing row made by the same function, rolling nothing up as the emitter's rolls nothing with no tree. Made
     * whole, its row, its series' at its own path and its step-downs'. Named (#1438), its row where it is named, its
     * series asked for theirs, and its step-downs' beneath an entry the refill steps through. Under the page's folds, its
     * row, and beneath it — a level down — its series' and its step-downs' where it shows or the folds step through its
     * path, and wherever it stands those beneath which a series that can pin a row stands. Its row not drawn, what stands
     * beneath it stands at its level, under the walk as it came. A tree walks its depth, which the walk does not: it gives
     * none.
     */
    const walkerFor = (collection: EastType, at: string): WalkFn | undefined => walkers.get(collection, () => {
        if (tree !== undefined) return undefined;
        const { entry, key: kt } = shapeOf(collection, at);
        assertEntry(entry, rowType, where);
        const single = DictType(kt, rowType);
        const made = memberSpecs.map((m) => m.walker?.(single, `${where} › ${nameOf(m)}`));
        if (made.some((fn) => fn === undefined)) return undefined;
        const below = host === undefined ? { steps: undefined, pins: false } : host.walkStepsFor!(kt);
        if (below === undefined) return undefined;
        const row = rowFor(kt);
        const match = matchFor(kt);
        const collapsed = collapsedFor(kt);
        const seg = keyText(kt);
        return East.function([collection, PathType, IdOptType, PlanHiddenType, PlanWalkType], PlanRowsCollectionType,
            ($, coll, prefix, parent, hidden, walk) => {
                // Every function the loop calls, bound ONCE (see the emitter). Its tests are handed `prefix`, the path
                // above the entries, as the emitter's are (#1831).
                const entryRow = $.const(row);
                const member = match === undefined ? undefined : tested($.const(match.fn), match.above);
                const collapse = collapsed === undefined ? undefined : tested($.const(collapsed.fn), collapsed.above);
                const memberRows = (made as WalkFn[]).map((fn) => $.const(fn));
                const stepRows = below.steps === undefined ? undefined : $.const(below.steps);
                // What the walk asks, read once: of its refill, and — its row drawn, with rows beneath it — of the page's folds.
                const { named, refill } = walkNamed($, walk);
                const mine = drawn ? $.let(refill.rows.get(cfg.key, () => East.value(new Map(), RefillRowsType)), RefillRowsType) : undefined;
                const asks = drawn && (memberRows.length > 0 || stepRows !== undefined) ? walkFolds($, walk, named) : undefined;
                // Under the folds, a summaryAggregate row above deriving children walks its subtree whole when it shows.
                const whole = asks === undefined || !derives ? undefined : $.let(asks.shown.ifElse(() => wholeWalk(), () => walk), PlanWalkType);
                const out = $.let([], PlanRowsCollectionType);
                // A series the canvas leaves out makes no row, and so none beneath one (#1541, U3).
                $.if(hidden.has(cfg.key).not(), ($1) => {
                    $1.for(coll as ExprType<ArrayType<EastType>>, ($2, value, key) => {
                        const segs = $2.let(East.value([seg(key as ExprType<EastType>)], PathType), PathType);
                        const path = $2.let(prefix.concat(segs), PathType);
                        const text = pathText($2, asks?.printing ?? named, path);
                        const down = $2.let(refill.through.has(text), BooleanType);
                        // Named, an entry at no path the refill names is passed by.
                        $2.if(named.not().or(() => down.or(() => refill.at.has(text))), ($3) => {
                            const emit = ($4: typeof $3) => {
                                const id = $4.let(East.value(variant("entry", { series: cfg.key, path }), PlanRowIdType), PlanRowIdType);
                                // What stands beneath it nests under its row — or, its row not drawn, where it would have.
                                const under = drawn ? $4.let(East.value(some(id), IdOptType), IdOptType) : parent;
                                // Its row, where it is named or every row is made, and what stands beneath it: a level down,
                                // where the walk descends — made whole, beneath a row that shows, beneath a path the refill or
                                // the folds step through — its series asked by a refill wherever it stands, and under the
                                // folds every series and step beneath which a series that can pin a row stands.
                                const drawnRow = (mineRows: ExprType<typeof RefillRowsType>) => {
                                    const said = $4.let(mineRows.tryGet(text), OptionType(BooleanType));
                                    const fold = collapseOf($4 as never, collapse, value as ExprType<EastType>, key as ExprType<EastType>, prefix);
                                    $4.if(named.not().or(() => said.hasTag("some")), ($5) => {
                                        $5(out.pushLast(entryRow(value, key, id, parent, East.value(false, BooleanType), fold)));
                                    });
                                    if (asks === undefined) return undefined;
                                    const descend = $4.let(down.or(() => asks.descends).or(() => asks.folds.through.has(text)), BooleanType);
                                    const asked = named.or(() => descend);
                                    return {
                                        walk: whole ?? walkBeneath($4, walk, asks, id, fold),
                                        series: memberRows.length === 0 ? undefined : $4.let(own.pins ? asked.or(() => asks.shown) : asked, BooleanType),
                                        steps: below.pins ? $4.let(descend.or(() => asks.shown), BooleanType) : descend,
                                        all: descend,
                                    };
                                };
                                const beneath = mine === undefined ? undefined : drawnRow(mine);
                                // Its series stand at its own path, beneath it — its row not drawn, at its level, wherever it stands.
                                if (memberRows.length > 0) {
                                    const series = ($5: typeof $4) => {
                                        const one = $5.let(new Map(), single);
                                        $5(one.insert(key as ExprType<EastType>, value as ExprType<EastType>));
                                        for (const rowsOf of memberRows) $5(out.append(rowsOf(one, prefix, under, hidden, beneath?.walk ?? walk)));
                                    };
                                    if (beneath?.series === undefined) series($4);
                                    else $4.if(beneath.series, series);
                                }
                                // Its step-downs' child rows, after its series (#1541, U2) — its row not drawn, wherever the
                                // walk descends at all: made whole or under the folds, or beneath a path the refill steps through.
                                if (stepRows !== undefined) {
                                    const all = beneath?.all ?? $4.let(down.or(() => named.not()), BooleanType);
                                    $4.if(beneath?.steps ?? all, ($5) => {
                                        $5(out.append(stepRows(value, key, under, path, hidden, beneath?.walk ?? walk, all)));
                                    });
                                }
                            };
                            if (member === undefined) emit($3);
                            else $3.if(member(value, key, prefix), emit);
                        });
                    });
                });
                return out;
            }) as unknown as WalkFn;
    });

    const landingCase = caseSourceOf(cfg);
    const spec: PlanSeriesSpec = {
        key: cfg.key,
        title: cfg.title,
        subtitle: cfg.subtitle,
        icon: cfg.icon,
        arm: "resources",
        keyType: cfg.keyType,
        ...(landingCase !== undefined ? { caseSource: landingCase } : {}),
        nested: allNested,
        nests: cfg.children !== undefined && host?.treeChildren !== true,
        ...(host?.treeChildren === true ? { treeChildren: true } : {}),
        // Its walk makes its own series beneath its row, then its step-downs' — walking whole only when its
        // `summaryAggregate` depends on a child that itself derives from rows beneath it (#1847).
        derives,
        beneath: [own, ...(host?.beneath ?? [])],
        charts,
        // Its summary's read, as a group's (#1827).
        reads: summary?.reads ?? [],
        // Its series read its own entries; its tree's field is more of them, and its step-downs' are the envelope's (#1435).
        nest: {
            rowType,
            keyType: cfg.keyType ?? StringType,
            accessors: accessorsOf(cfg),
            tree,
            steps: host?.nest!.steps ?? [],
            members: memberSpecs,
            // Its strip derives the numbers of the rows beneath it by its summaryAggregate, as a group's does (#1827).
            aggregate: cfg.summaryAggregate !== undefined ? tagOf(cfg.summaryAggregate, "mean") : undefined,
            subtotalsOwn: false,
            rollup: tree !== undefined ? tagOf(cfg.rollup, "union") : undefined,
        },
        landing: {
            key: cfg.key, title: cfg.title, icon: cfg.icon, keyType: cfg.keyType ?? StringType, rowType, lanes: cfg.lanes !== undefined,
            series: memberSpecs.map((m) => m.key), row: drawn, summary: summarised,
        },
        emitter(collection, at) {
            return emitters.get(collection, () => {
                const { entry, key: kt } = shapeOf(collection, at);
                assertEntry(entry, rowType, where);
                const row = rowFor(kt);
                const match = matchFor(kt);
                const collapsed = collapsedFor(kt);
                const { single, emits } = membersFor(kt);
                const of = tree === undefined ? undefined : childOf(kt);
                const walk = of === undefined ? undefined : walkFor((Expr.type(of) as unknown as { output: EastType }).output);
                const steps = host?.stepsFor!(kt);
                const seg = keyText(kt);
                return East.function([collection, PathType, IdOptType, PlanHiddenType], PlanRowsCollectionType, ($, coll, prefix, parent, hidden) => {
                    // Every function the loop calls, bound ONCE (see the data walk). Its tests are handed `prefix`, the
                    // path above the entries, where they take it (#1831).
                    const entryRow = $.const(row);
                    const member = match === undefined ? undefined : tested($.const(match.fn), match.above);
                    const collapse = collapsed === undefined ? undefined : tested($.const(collapsed.fn), collapsed.above);
                    const memberRows = emits.map((e) => $.const(e));
                    const childrenOf = of === undefined ? undefined : $.const(of);
                    const walkBelow = walk === undefined ? undefined : $.const(walk);
                    const stepRows = steps === undefined ? undefined : $.const(steps);
                    const out = $.let([], PlanRowsCollectionType);
                    // A series the canvas leaves out makes no row, and so none beneath one (#1541, U3).
                    $.if(hidden.has(cfg.key).not(), ($1) => {
                        $1.for(coll as ExprType<ArrayType<EastType>>, ($2, value, key) => {
                            const emit = ($3: typeof $2) => {
                                const segs = $3.let(East.value([seg(key as ExprType<EastType>)], PathType), PathType);
                                const path = $3.let(prefix.concat(segs), PathType);
                                const id = $3.let(East.value(variant("entry", { series: cfg.key, path }), PlanRowIdType), PlanRowIdType);
                                // What stands beneath it nests under its row — or, its row not drawn, where it would have.
                                const under = drawn ? $3.let(East.value(some(id), IdOptType), IdOptType) : parent;
                                const one = $3.let(new Map(), single);
                                $3(one.insert(key as ExprType<EastType>, value as ExprType<EastType>));
                                const sub = $3.let([], PlanRowsCollectionType);
                                for (const rowsOf of memberRows) $3(sub.append(rowsOf(one, prefix, under, hidden)));
                                // Its step-downs' child rows, after its series (#1541, U2).
                                if (stepRows !== undefined) $3(sub.append(stepRows(value, key, under, path, hidden)));
                                const rolls = $3.let(false, BooleanType);
                                if (walkBelow !== undefined && childrenOf !== undefined) {
                                    const kids = $3.let(walkBelow(childrenOf(value, key), path, id, hidden), PlanRowsCollectionType);
                                    $3.assign(rolls, kids.size().greater(0n));
                                    $3(sub.append(kids));
                                }
                                if (drawn) {
                                    const fold = collapseOf($3 as never, collapse, value as ExprType<EastType>, key as ExprType<EastType>, prefix);
                                    $3(out.pushLast(entryRow(value, key, id, parent, rolls, fold)));
                                }
                                $3(out.append(sub));
                            };
                            if (member === undefined) emit($2);
                            else $2.if(member(value, key, prefix), emit);
                        });
                    });
                    return out;
                }) as unknown as EmitFn;
            });
        },
        // One block of its entries' rows — what a paged canvas pages (#823).
        blocks(collection, at) {
            return blockLists.get(collection, () => oneBlock(collection, cfg.key, spec.emitter(collection, at), false, chartsShown));
        },
        // A landing row takes no gesture of its own: its kinds' events are their records'. A gesture on one of its series'
        // rows is that series' to write — on the entry itself, or down its tree on the resource the row is under; one on a
        // step-down's row, that step's series', through the envelope.
        writer(collection, at) {
            return writerLists.get(collection, () => {
                const { entry, key: kt } = shapeOf(collection, at);
                assertEntry(entry, rowType, where);
                const members = memberSpecs.map((m) => m.writer(DictType(kt, rowType), `${where} › ${nameOf(m)}`)).filter((w): w is WriteFn => w !== undefined);
                const stepped = host?.writer(collection, at);
                const top = stepped === undefined ? members : [...members, stepped];
                const of = tree === undefined ? undefined : childOf(kt);
                const cc = of === undefined ? undefined : (Expr.type(of) as unknown as { output: EastType }).output;
                const kc = cc === undefined ? undefined : shapeOf(cc, where).key;
                const below = kc === undefined ? [] : memberSpecs.map((m) => m.writer(DictType(kc, rowType), `${where} › ${nameOf(m)}`)).filter((w): w is WriteFn => w !== undefined);
                if (top.length === 0 && below.length === 0) return undefined;
                const ops = cc === undefined ? undefined : collectionOps(cc);
                return East.function([rowType, kt, PathType, IntegerType, StringType, PlanGestureType, PlanCarriedType], OptionType(rowType),
                    ($, value, key, path, depth, series, gesture, carried) => {
                        const result = $.let(none, OptionType(rowType));
                        for (const w of top) {
                            const write = $.const(w);
                            $.if(result.hasTag("none"), ($2) => { $2.assign(result, write(value, key, path, depth, series, gesture, carried)); });
                        }
                        if (below.length === 0 || ops === undefined || cc === undefined || kc === undefined) return result;
                        // Down the tree, a resource at a time: at each, its series' rows and those beneath them. A path
                        // through a resource the tree lacks writes nothing.
                        const writes = below.map((w) => $.const(w));
                        const keyOf = $.const(segmentKeyOf(kc));
                        $.if(result.hasTag("none"), ($2) => {
                            const cur = $2.let(value, rowType);
                            const d = $2.let(depth, IntegerType);
                            const going = $2.let(true, BooleanType);
                            $2.while(going.and(() => d.less(path.size())), ($3) => {
                                const coll = $3.let(collectionOn(nodeOf(cur), tree!), cc);
                                const k = $3.let(keyOf(path.get(d)), kc);
                                $3.if(ops.has(coll, k), ($4) => {
                                    const child = $4.let(ops.get(coll, k), rowType);
                                    const nextDepth = $4.let(d.add(1n), IntegerType);
                                    for (const write of writes) {
                                        $4.if(result.hasTag("none"), ($5) => {
                                            const written = $5.let(write(child, k, path, nextDepth, series, gesture, carried), OptionType(rowType));
                                            $5.match(written, {
                                                some: ($6, next) => {
                                                    $6(ops.put(coll, k, next));
                                                    $6.assign(result, some(value));
                                                },
                                            });
                                        });
                                    }
                                    $4.assign(cur, child);
                                    $4.assign(d, nextDepth);
                                    $4.if(result.hasTag("some"), ($5) => { $5.assign(going, false); });
                                }).else(($4) => { $4.assign(going, false); });
                            });
                        });
                        return result;
                    }) as unknown as WriteFn;
            });
        },
        walker: walkerFor,
        // One block of its entries' rows by the walk, as `blocks` lays it out.
        walkBlocks(collection, at) {
            const walk = walkerFor(collection, at);
            return walk === undefined ? undefined : walkBlock(collection, cfg.key, walk, chartsShown);
        },
    };
    return spec;
}

/**
 * The build spec of a `kinds` block (#1541, U2): one pass over the entries, in
 * the source's order, each entry drawn by the case its variant field holds —
 * that case's landing row and its series — and an entry of a case drawn
 * `false` left out.
 *
 * @param field - The variant field
 * @param cases - Each case drawn: its name, and its resources series' spec
 * @returns The spec
 */
function kindsSpec(field: string, cases: readonly { readonly tag: string; readonly spec: PlanSeriesSpec }[]): PlanSeriesSpec {
    const caseSpecs = cases.map((c) => c.spec);
    const key = `kinds(${field}: ${caseSpecs.map((c) => c.key).join(", ")})`;
    const where = `Plan.series.kinds "${field}"`;
    const emitters = new ByType<EmitFn>();
    const blockLists = new ByType<BlocksFn>();
    const writerLists = new ByType<WriteFn | undefined>();
    const walkers = new ByType<WalkFn | undefined>();
    /**
     * Its rows by one walk, for entries of `collection` (#1847): the emitter's pass, each entry handed to its case's walk
     * alone, under the walk as it came — a kinds block draws no row of its own. Named (#1438), an entry at no path the
     * refill names stands at or beneath is passed by: its case's rows stand at its own path, as a kinds block adds no
     * segment.
     */
    const walkerFor = (collection: EastType, at: string): WalkFn | undefined => walkers.get(collection, () => {
        const { entry, key: kt } = shapeOf(collection, at);
        const single = DictType(kt, entry);
        const nodeOf = entryNodeOf(entry);
        const made = cases.map((c) => ({ tag: c.tag, rows: c.spec.walker?.(single, `${at} › ${where}`) }));
        if (made.some((m) => m.rows === undefined)) return undefined;
        const seg = keyText(kt);
        return East.function([collection, PathType, IdOptType, PlanHiddenType, PlanWalkType], PlanRowsCollectionType,
            ($, coll, prefix, parent, hidden, walk) => {
                const each = made.map((m) => ({ tag: m.tag, rows: $.const(m.rows!) }));
                const { named, refill } = walkNamed($, walk);
                const out = $.let([], PlanRowsCollectionType);
                $.for(coll as ExprType<ArrayType<EastType>>, ($2, value, k) => {
                    const text = $2.let(named.ifElse(
                        () => East.print(prefix.concat(East.value([seg(k as ExprType<EastType>)], PathType))),
                        () => East.value("", StringType)), StringType);
                    $2.if(named.not().or(() => refill.at.has(text).or(() => refill.through.has(text))), ($3) => {
                        const held = (nodeOf(value as ExprType<EastType>) as unknown as Record<string, ExprType<EastType>>)[field]!;
                        $3.match(held as never, Object.fromEntries(each.map(({ tag, rows }) => [tag, ($4: typeof $3) => {
                            const one = $4.let(new Map(), single);
                            $4(one.insert(k as ExprType<EastType>, value as ExprType<EastType>));
                            $4(out.append(rows(one, prefix, parent, hidden, walk)));
                        }])) as never);
                    });
                });
                return out;
            }) as unknown as WalkFn;
    });
    const spec: PlanSeriesSpec = {
        key,
        title: caseSpecs.map((c) => c.title).join(", "),
        subtitle: undefined,
        icon: undefined,
        arm: "kinds",
        // Its cases are given one key type, where any of them declares one.
        keyType: caseSpecs[0]?.keyType,
        nested: caseSpecs,
        nests: caseSpecs.some((c) => c.nests),
        // Each entry makes the rows of its case alone (#1398): as many chart rows for every entry only where no case makes one.
        charts: caseSpecs.every((c) => c.charts === 0) ? 0 : undefined,
        reads: [],
        // Its cases read its own entries (#1435).
        nest: {
            rowType: caseSpecs[0]?.nest?.rowType, keyType: caseSpecs[0]?.nest?.keyType ?? StringType, accessors: [], tree: undefined,
            steps: [], members: caseSpecs, aggregate: undefined, subtotalsOwn: false, rollup: undefined,
        },
        emitter(collection, at) {
            return emitters.get(collection, () => {
                const { entry, key: kt } = shapeOf(collection, at);
                const single = DictType(kt, entry);
                const nodeOf = entryNodeOf(entry);
                const emits = cases.map((c) => ({ tag: c.tag, rows: c.spec.emitter(single, `${at} › ${where}`) }));
                return East.function([collection, PathType, IdOptType, PlanHiddenType], PlanRowsCollectionType, ($, coll, prefix, parent, hidden) => {
                    const each = emits.map((e) => ({ tag: e.tag, rows: $.const(e.rows) }));
                    const out = $.let([], PlanRowsCollectionType);
                    // Each entry as one, handed to the case its field holds alone: one match an entry, where asking every
                    // case of every entry was a call and a collection a case, each but one to leave it. An entry of a case
                    // not drawn is no case's.
                    $.for(coll as ExprType<ArrayType<EastType>>, ($2, value, k) => {
                        const held = (nodeOf(value as ExprType<EastType>) as unknown as Record<string, ExprType<EastType>>)[field]!;
                        $2.match(held as never, Object.fromEntries(each.map(({ tag, rows }) => [tag, ($3: typeof $2) => {
                            const one = $3.let(new Map(), single);
                            $3(one.insert(k as ExprType<EastType>, value as ExprType<EastType>));
                            $3(out.append(rows(one, prefix, parent, hidden)));
                        }])) as never);
                    });
                    return out;
                }) as unknown as EmitFn;
            });
        },
        blocks(collection, at) {
            return blockLists.get(collection, () => oneBlock(collection, key, spec.emitter(collection, at), false, spec.charts));
        },
        // Its cases add no path segment: an entry's rows are its case's, which writes a gesture on them.
        writer(collection, at) {
            return writerLists.get(collection, () => {
                const writes = caseSpecs.map((c) => c.writer(collection, `${at} › ${where}`)).filter((w): w is WriteFn => w !== undefined);
                if (writes.length === 0) return undefined;
                const { entry, key: kt } = shapeOf(collection, at);
                return East.function([entry, kt, PathType, IntegerType, StringType, PlanGestureType, PlanCarriedType], OptionType(entry),
                    ($, value, k, path, depth, series, gesture, carried) => {
                        const result = $.let(none, OptionType(entry));
                        for (const w of writes) {
                            const write = $.const(w);
                            $.if(result.hasTag("none"), ($2) => { $2.assign(result, write(value, k, path, depth, series, gesture, carried)); });
                        }
                        return result;
                    }) as unknown as WriteFn;
            });
        },
        walker: walkerFor,
        // One block of its entries' rows by the walk, as `blocks` lays it out.
        walkBlocks(collection, at) {
            const walk = walkerFor(collection, at);
            return walk === undefined ? undefined : walkBlock(collection, key, walk, spec.charts);
        },
    };
    return spec;
}

/** The build spec of a `section`. */
function sectionSpec(cfg: PlanSectionSeriesConfig<PlanAxisKindLiteral>, members: PlanSeriesValue<PlanAxisKindLiteral>[]): PlanSeriesSpec {
    const where = `Plan.series.section "${cfg.key}"`;
    const memberSpecs = members.map((m, i) => nestedSpec(m, `${where}[${i}]`));
    // A section adds no path segment and draws its own entries by its members, so it is keyed as they are: by the key
    // type they declare, which those that declare one agree on, as a kinds block's cases do.
    const keyed = memberSpecs.filter((m) => m.keyType !== undefined);
    const keyType = keyed[0]?.keyType;
    if (keyType !== undefined && keyed.some((m) => !isTypeEqual(m.keyType!, keyType))) {
        throw new Error(`${where}: its members draw one collection's entries, keyed by one type — and they give keyType ` +
            keyed.map((m) => `${printTypeSummary(m.keyType!)} (${nameOf(m)})`).join(" and "));
    }
    const summary = groupSummary(
        cfg.summary as SubtypeExprOrValue<PlanHeatCellsType> | undefined, cfg.summaryAggregate, where);
    /** The header row — at `id`, nested under `parent`. */
    const header = (id: ExprType<PlanRowIdType>, parent: ExprType<OptionType<PlanRowIdType>>) => planRow({
        id, parent,
        gutter: planGutter({
            label: cfg.title,
            ...(cfg.meta !== undefined ? { meta: some(cfg.meta) } : {}),
            ...(cfg.value !== undefined ? { value: some(cfg.value) } : {}),
        }),
        kind:   groupKind(summary),
        collapsed: cfg.collapsed ?? false,
        ...(cfg.status !== undefined ? { status: some(resolveTag(cfg.status, StatusValueType)) } : {}),
    });
    const derives = cfg.summaryAggregate !== undefined && childDerives(memberSpecs);
    const memberGroups = memberSpecs.map((m) => walkGroup([m]));
    const foldDefault = East.value(cfg.collapsed ?? false, BooleanType);
    const emitters = new ByType<EmitFn>();
    const blockLists = new ByType<BlocksFn>();
    const writerLists = new ByType<WriteFn | undefined>();
    const walkers = new ByType<WalkFn | undefined>();
    const walkBlockLists = new ByType<WalkBlocksFn | undefined>();
    return {
        key: cfg.key,
        title: cfg.title,
        subtitle: cfg.subtitle,
        icon: cfg.icon,
        arm: "section",
        keyType,
        nested: memberSpecs,
        nests: false,
        derives,
        beneath: memberGroups,
        // Each entry makes its members' rows; the header is no entry's (#1398).
        charts: chartsOf(memberSpecs),
        reads: [],
        // Its members read the section's entries; it reads nothing of its own (#1435).
        nest: {
            rowType: undefined, keyType: keyType ?? StringType, accessors: [], tree: undefined, steps: [], members: memberSpecs,
            aggregate: undefined, subtotalsOwn: false, rollup: undefined,
        },
        emitter(collection, at) {
            return emitters.get(collection, () => {
                const blocks = memberSpecs.map((m) => m.emitter(collection, `${at} › ${where}`));
                return East.function([collection, PathType, IdOptType, PlanHiddenType], PlanRowsCollectionType, ($, coll, prefix, parent, hidden) => {
                    const out = $.let([], PlanRowsCollectionType);
                    // A section the canvas leaves out makes no header, and none of its members' rows (#1541, U3).
                    $.if(hidden.has(cfg.key).not(), ($2) => {
                        const id = $2.let(East.value(variant("section", { series: cfg.key, path: prefix }), PlanRowIdType), PlanRowIdType);
                        const under = $2.let(East.value(some(id), IdOptType), IdOptType);
                        $2(out.pushLast(header(id, parent)));
                        for (const block of blocks) $2(out.append(block(coll, prefix, under, hidden)));
                    });
                    return out;
                }) as unknown as EmitFn;
            });
        },
        // The header is a FIXED block — no entry produces it, so every window
        // serves it alike and the canvas draws it once — and each member lays
        // out as its own blocks under it, so the series in a section page on
        // their own (#823).
        blocks(collection, at) {
            return blockLists.get(collection, () => {
                const members = memberSpecs.map((m) => m.blocks(collection, `${at} › ${where}`));
                return East.function([collection, PathType, IdOptType, PlanHiddenType], PlanBlocksType, ($, coll, prefix, parent, hidden) => {
                    const out = $.let([], PlanBlocksType);
                    // A section the canvas leaves out makes no block: neither its header's nor its members' (#1541, U3).
                    $.if(hidden.has(cfg.key).not(), ($2) => {
                        const id = $2.let(East.value(variant("section", { series: cfg.key, path: prefix }), PlanRowIdType), PlanRowIdType);
                        const under = $2.let(East.value(some(id), IdOptType), IdOptType);
                        $2(out.pushLast(East.value({ fixed: true, parent, charts: none, rows: [header(id, parent)] }, PlanBlockType)));
                        for (const member of members) $2(out.append(member(coll, prefix, under, hidden)));
                    });
                    return out;
                }) as unknown as BlocksFn;
            });
        },
        // A section adds no path segment, so an entry's rows under it are its
        // members' own: the first member that takes the gesture writes it
        // (#880). The header is written by none.
        writer(collection, at) {
            return writerLists.get(collection, () => {
                const writes = memberSpecs
                    .map((m) => m.writer(collection, `${at} › ${where}`))
                    .filter((w): w is WriteFn => w !== undefined);
                if (writes.length === 0) return undefined;
                const { entry, key: kt } = shapeOf(collection, at);
                return East.function([entry, kt, PathType, IntegerType, StringType, PlanGestureType, PlanCarriedType], OptionType(entry),
                    ($, value, key, path, depth, series, gesture, carried) => {
                        const result = $.let(none, OptionType(entry));
                        for (const w of writes) {
                            const write = $.const(w);
                            $.if(result.hasTag("none"), ($2) => {
                                $2.assign(result, write(value, key, path, depth, series, gesture, carried));
                            });
                        }
                        return result;
                    }) as unknown as WriteFn;
            });
        },
        /**
         * Its rows by one walk, for entries of `collection` beneath a parent row: emits its header row unless the walk
         * names rows (refill, where a section header has no cells of its own), then walks each member under `some(id)`
         * where the walk descends (or where the member can pin a row), forwarding `walkBeneath` (or `wholeWalk()` when
         * `summaryAggregate` derives from its members).
         */
        walker(collection, at) {
            return walkers.get(collection, () => {
                const made = memberSpecs.map((m, i) => ({
                    walk: m.walker?.(collection, `${at} › ${where}`),
                    pins: memberGroups[i]!.pins,
                }));
                if (made.some((m) => m.walk === undefined)) return undefined;
                return East.function([collection, PathType, IdOptType, PlanHiddenType, PlanWalkType], PlanRowsCollectionType,
                    ($, coll, prefix, parent, hidden, walk) => {
                        const { named } = walkNamed($, walk);
                        const asks = walkFolds($, walk, named);
                        const whole = !derives ? undefined : $.let(asks.shown.ifElse(() => wholeWalk(), () => walk), PlanWalkType);
                        const out = $.let([], PlanRowsCollectionType);
                        // A section the canvas leaves out makes no header, and none of its members' rows (#1541, U3).
                        $.if(hidden.has(cfg.key).not(), ($2) => {
                            const id = $2.let(East.value(variant("section", { series: cfg.key, path: prefix }), PlanRowIdType), PlanRowIdType);
                            const under = $2.let(East.value(some(id), IdOptType), IdOptType);
                            // Named (refill), the header has no cells to refill; only its members' named rows are made.
                            $2.if(named.not(), ($3) => { $3(out.pushLast(header(id, parent))); });
                            const text = pathText($2, asks.printing, prefix);
                            const descend = $2.let(named.or(() => asks.descends).or(() => asks.folds.through.has(text)), BooleanType);
                            const beneath = whole ?? walkBeneath($2, walk, asks, id, foldDefault);
                            for (const part of made) {
                                const member = $2.const(part.walk!);
                                const reach = part.pins ? $2.let(descend.or(() => asks.shown), BooleanType) : descend;
                                $2.if(reach, ($3) => { $3(out.append(member(coll, prefix, under, hidden, beneath))); });
                            }
                        });
                        return out;
                    }) as unknown as WalkFn;
            });
        },
        /**
         * Its blocks by one walk, at the top (or nested inside another top-level section): emits its fixed header block
         * unless the walk names rows (refill), then forwards `walkBeneath` (or `wholeWalk()` when `summaryAggregate`
         * derives and this section descends) to each member's `walkBlocks`, so every member pages identically to an
         * unsectioned series while preserving fold depth and visibility.
         */
        walkBlocks(collection, at) {
            return walkBlockLists.get(collection, () => {
                const made = memberSpecs.map((m) => m.walkBlocks?.(collection, `${at} › ${where}`));
                if (made.some((fn) => fn === undefined)) return undefined;
                return East.function([collection, PathType, IdOptType, PlanHiddenType, PlanWalkType], PlanBlocksType,
                    ($, coll, prefix, parent, hidden, walk) => {
                        const { named } = walkNamed($, walk);
                        const asks = walkFolds($, walk, named);
                        const out = $.let([], PlanBlocksType);
                        // A section the canvas leaves out makes no block: neither its header's nor its members' (#1541, U3).
                        $.if(hidden.has(cfg.key).not(), ($2) => {
                            const id = $2.let(East.value(variant("section", { series: cfg.key, path: prefix }), PlanRowIdType), PlanRowIdType);
                            const under = $2.let(East.value(some(id), IdOptType), IdOptType);
                            // Named (refill), omit the fixed header block so refill returns only the named rows.
                            $2.if(named.not(), ($3) => {
                                $3(out.pushLast(East.value({ fixed: true, parent, charts: none, rows: [header(id, parent)] }, PlanBlockType)));
                            });
                            const text = pathText($2, asks.printing, prefix);
                            const descend = $2.let(named.or(() => asks.descends).or(() => asks.folds.through.has(text)), BooleanType);
                            const beneath = derives
                                ? $2.let(asks.shown.and(() => descend).ifElse(() => wholeWalk(), () => walkBeneath($2, walk, asks, id, foldDefault)), PlanWalkType)
                                : walkBeneath($2, walk, asks, id, foldDefault);
                            for (const memberFn of made) {
                                const member = $2.const(memberFn!);
                                $2(out.append(member(coll, prefix, under, hidden, beneath)));
                            }
                        });
                        return out;
                    }) as unknown as WalkBlocksFn;
            });
        },
    };
}

/** The build spec of a `rows` series — hand-built rows, named and placed. */
function rowsSpec(identity: PlanSeriesIdentity, rows: PlanRowsValue): PlanSeriesSpec {
    const emitters = new ByType<EmitFn>();
    const blockLists = new ByType<BlocksFn>();
    // Hand-built rows the canvas leaves out are none (#1541, U3).
    const emitter = (collection: EastType): EmitFn => emitters.get(collection, () =>
        East.function([collection, PathType, IdOptType, PlanHiddenType], PlanRowsCollectionType,
            (_$, _coll, prefix, parent, hidden) => hidden.has(identity.key).ifElse(
                () => East.value([], PlanRowsCollectionType),
                () => REBASE_ROWS(rows, identity.key, prefix, parent))) as unknown as EmitFn);
    return {
        key: identity.key,
        title: identity.title,
        subtitle: identity.subtitle,
        icon: identity.icon,
        arm: "rows",
        // Hand-built rows are no entry's: they read no key.
        keyType: undefined,
        nested: [],
        nests: false,
        // Its rows' kinds are an East value the build does not read (#1398): laid out below an entry, their chart rows are
        // not known.
        charts: undefined,
        reads: [],
        emitter,
        // A FIXED block: no entry produces hand-built rows, so every window
        // serves them alike and the canvas draws them once (#823).
        blocks(collection) {
            return blockLists.get(collection, () => oneBlock(collection, identity.key, emitter(collection), true, undefined));
        },
        // No entry produces them, so no gesture is written into one (#880).
        writer() {
            return undefined;
        },
    };
}

// ============================================================================
// Keys — unique across the whole series tree
// ============================================================================

/**
 * Refuse two series sharing a key anywhere in a series tree — a row's id is
 * its series key and its path, so a repeated key would give two rows one id —
 * and a data series given no `label` anywhere but beneath a resource (#1541):
 * a row of an entry is named by it, where a resource's own row names those
 * beneath it.
 *
 * @param specs - The series, in order
 * @param where - Who is asking, for the message
 * @param labels - Whose labels are checked: `"all"`, a list placed on the canvas; `"nested"`, a series being made,
 *   whose own place is not yet known
 * @throws {Error} Naming both series and where each sits, or the series with no label and where it sits
 */
function assertUniqueKeys(specs: readonly PlanSeriesSpec[], where: string, labels: "all" | "nested" = "nested"): void {
    const seen = new Map<string, string>();
    const walk = (list: readonly PlanSeriesSpec[], trail: string, beneath: PlanLanding | undefined, top: boolean) => {
        list.forEach((spec, i) => {
            const site = `${trail}[${i}] ${nameOf(spec)}`;
            const prior = seen.get(spec.key);
            if (prior !== undefined) {
                throw new Error(
                    `${where}: two series share the key "${spec.key}" — ${prior} and ${site}. A row's id is its ` +
                    "series key and its path, so every series key must be unique across the whole series tree.");
            }
            seen.set(spec.key, site);
            const placed = !top || labels === "all";
            if (spec.unlabelled === true && placed && !(beneath?.series.includes(spec.key) ?? false)) {
                throw new Error(`${where}: ${site} gives no \`label\` — each of its rows is an entry's, named by it: give \`label\`, or lay it ` +
                    "beneath a resource, in a resources series' or a kinds case's `series`, whose own row names it");
            }
            walk(spec.nested, `${site} ›`, spec.landing, false);
        });
    };
    walk(specs, "series", undefined, true);
}

// ============================================================================
// Series values — the East value, its spec beside it
// ============================================================================

/** Each spec's top-level writes, by collection type. */
const topWrites = new WeakMap<PlanSeriesSpec, ByType<TopWriteFn>>();

/**
 * A series' write at the top of a canvas over `collection` (#880) — what the
 * series value carries as `write`: a gesture on a row of one entry, written
 * into a DETACHED copy of the entry (a nested entry in place in its
 * collection); `none` when the row is not the entry's, or no series in the
 * tree takes the gesture on it. A move to another row carries its item
 * between its two writes in `carried` (#825).
 *
 * @param spec - The series' build spec
 * @param collection - The source's collection type
 * @param where - Who is asking, for messages
 * @returns `(entry, key, row, gesture, carried) → the entry written`
 */
function topWrite(spec: PlanSeriesSpec, collection: EastType, where: string): TopWriteFn {
    let cache = topWrites.get(spec);
    if (cache === undefined) {
        cache = new ByType<TopWriteFn>();
        topWrites.set(spec, cache);
    }
    return cache.get(collection, () => {
        const { entry: rowType, key: kt } = shapeOf(collection, where);
        const writer = spec.writer(collection, where);
        const seg = keyText(kt);
        return East.function([rowType, kt, PlanRowIdType, PlanGestureType, PlanCarriedType], OptionType(rowType), ($, entry, key, row, gesture, carried) => {
            const result = $.let(none, OptionType(rowType));
            if (writer === undefined) return result;
            const write = $.const(writer);
            $.match(row, {
                entry: ($2, id) => {
                    // A row's path starts with its entry's key.
                    const mine = $2.let(id.path.size().greater(0n).and(() => id.path.get(0n).equal(seg(key))), BooleanType);
                    $2.if(mine, ($3) => {
                        const detached = $3.let(East.Blob.encodeBeast(entry, "v2").decodeBeast(rowType, "v2"), rowType);
                        $3.assign(result, write(detached, key, id.path, 1n, id.series, gesture, carried));
                    });
                },
            });
            return result;
        }) as unknown as TopWriteFn;
    });
}

/** Pin a series value against the instantiated series type, recording its spec. */
function seriesValue(
    rowType: EastType,
    keyType: EastType | undefined,
    spec: PlanSeriesSpec,
    identity: PlanSeriesIdentity,
): PlanSeriesValue {
    assertUniqueKeys([spec], `Plan.series.${spec.arm} "${spec.key}"`);
    const kt = keyType ?? StringType;
    const source = DictType(kt, rowType);
    const where = `Plan.series.${spec.arm} "${spec.key}"`;
    const blocks = spec.blocks(source, where);
    // The value's own `derive` leaves nothing out: a canvas that does applies the series it was given as a list by
    // their specs, what is hidden in hand (`applySeries`).
    const derive = East.function([source], PlanBlocksType, ($, data) => {
        const top = $.let(East.value([], PathType), PathType);
        return blocks(data, top, East.value(none, IdOptType), noneHidden());
    });
    const value = East.value(
        variant(spec.arm, {
            key:      identity.key,
            title:    identity.title,
            subtitle: identity.subtitle !== undefined ? some(identity.subtitle) : none,
            icon:     identity.icon !== undefined ? some(resolveIcon(identity.icon)) : none,
            derive,
            write:    topWrite(spec, source, where),
        }) as unknown as SubtypeExprOrValue<PlanSeriesShape>,
        PlanSeriesType(rowType, kt),
    ) as PlanSeriesValue;
    SPECS.set(value, spec);
    return value;
}

/** Apply one series value to a source (the exhaustive-arm call) — its blocks. */
export function applySeriesValue(
    s: PlanSeriesValue<PlanAxisKindLiteral>,
    data: ExprType<EastType>,
): PlanBlocksValue {
    const d = data as ExprType<DictType<EastType, EastType>>;
    return s.match({
        span:    (_$, v) => v.derive(d),
        buckets: (_$, v) => v.derive(d),
        chart:   (_$, v) => v.derive(d),
        heat:    (_$, v) => v.derive(d),
        table:   (_$, v) => v.derive(d),
        cards:   (_$, v) => v.derive(d),
        events:  (_$, v) => v.derive(d),
        group:   (_$, v) => v.derive(d),
        section: (_$, v) => v.derive(d),
        views:   (_$, v) => v.derive(d),
        rows:    (_$, v) => v.derive(d),
        resources: (_$, v) => v.derive(d),
        kinds:   (_$, v) => v.derive(d),
        tree:    (_$, v) => v.derive(d),
    }) as PlanBlocksValue;
}

/**
 * One series value's key (the exhaustive-arm read): what a canvas leaves a
 * series out by where it was given no list to read its key off (#1541, U3).
 *
 * @param s - The series value
 * @returns Its key
 */
function seriesValueKey(s: PlanSeriesValue<PlanAxisKindLiteral>): ExprType<StringType> {
    return s.match({
        span:    (_$, v) => v.key,
        buckets: (_$, v) => v.key,
        chart:   (_$, v) => v.key,
        heat:    (_$, v) => v.key,
        table:   (_$, v) => v.key,
        cards:   (_$, v) => v.key,
        events:  (_$, v) => v.key,
        group:   (_$, v) => v.key,
        section: (_$, v) => v.key,
        views:   (_$, v) => v.key,
        rows:    (_$, v) => v.key,
        resources: (_$, v) => v.key,
        kinds:   (_$, v) => v.key,
        tree:    (_$, v) => v.key,
    }) as ExprType<StringType>;
}

/**
 * One line of the library's Series tab for `data`'s series (#1541, U3): a
 * series a viewer switches on and off by its key.
 *
 * @internal
 * @property key - The series' key: what the viewer's hidden set holds it by
 * @property title - Its name
 * @property subtitle - Its role line, when its builder was given one
 * @property icon - Its icon, when its builder was given one; none, its kind's
 * @property arm - Its kind
 */
export interface PlanPickable {
    readonly key: string;
    readonly title: string;
    readonly subtitle: string | undefined;
    readonly icon: PlanIconInput | undefined;
    readonly arm: PlanSeriesArm;
}

/**
 * What the Series tab lists of a series list (#1541, U3), in the order the
 * canvas draws them: every series of the tree by its key, each followed by
 * the series nested in it — save a `views` and a `kinds` block, which draw no
 * row of their own, so each member of a `views` and each case of a `kinds` is
 * a line alone. A series switched off takes what is nested in it with it,
 * whatever their own lines say.
 *
 * @param series - The `series` input
 * @returns The lines; `undefined` for an East expression of a list, or a list holding a series no `Plan.series.*`
 *   builder made in place, whose series are not known until it runs
 * @internal
 */
export function planPickables(series: unknown): readonly PlanPickable[] | undefined {
    if (!Array.isArray(series)) return undefined;
    const lines: PlanPickable[] = [];
    const walk = (spec: PlanSeriesSpec): void => {
        if (spec.arm !== "views" && spec.arm !== "kinds" && spec.arm !== "tree") {
            lines.push({ key: spec.key, title: spec.title, subtitle: spec.subtitle, icon: spec.icon, arm: spec.arm });
        }
        spec.nested.forEach(walk);
    };
    for (const one of series) {
        const spec = specOf(one);
        if (spec === undefined) return undefined;
        walk(spec);
    }
    return lines;
}

/**
 * Check a TS series list before it is applied — its keys unique across the
 * whole tree, and its values collections keyed by the axis's instants (#1436).
 * An East expression list is checked at render (a repeated id is a row
 * diagnostic), since its series are not known until it runs.
 *
 * @param series - The `series` input
 * @param where - Who is asking, for the message
 * @param axisKind - The axis's kind, when its declaration says it
 */
export function checkSeries(series: PlanSeriesInput, where: string, axisKind?: PlanAxisKindLiteral): void {
    if (!Array.isArray(series)) return;
    const specs = series.map((s) => specOf(s)).filter((s): s is PlanSeriesSpec => s !== undefined);
    assertUniqueKeys(specs, where, "all");
    // Check tree placement & `Plan.children.tree()` scoping across the whole series tree.
    let treeCount = 0;
    const walkTreeRules = (spec: PlanSeriesSpec, inTree: boolean, topLevel: boolean): void => {
        if (spec.arm === "tree") {
            if (!topLevel) {
                throw new Error(`${where}: Plan.series.tree "${spec.key}" must be declared at the top level of \`series\`, never nested inside another series`);
            }
            treeCount += 1;
            if (treeCount > 1) {
                throw new Error(`${where}: a Plan declares at most one Plan.series.tree (found "${spec.key}")`);
            }
        }
        if (spec.treeChildren === true && !inTree) {
            throw new Error(`${where}: ${nameOf(spec)} uses Plan.children.tree(), which is only valid inside Plan.series.tree`);
        }
        for (const child of spec.nested) walkTreeRules(child, inTree || spec.arm === "tree", false);
    };
    for (const s of specs) walkTreeRules(s, false, true);
    // A values collection is keyed by its instant (#1436): one keyed by String
    // rides only an ordinal axis.
    if (axisKind === undefined || axisKind === "ordinal") return;
    const walk = (spec: PlanSeriesSpec): void => {
        for (const use of spec.reads) {
            if (use.read.kind !== "values" || !isTypeEqual(use.key, StringType)) continue;
            throw new Error(
                `Plan.values: "${use.field}" is keyed by String, and the axis is ${axisKind} — values are keyed by their ` +
                `instant, ${axisKind === "time" ? "a DateTime" : "a Float or an Integer"} here: read things people drag ` +
                `with Plan.items("${use.field}", times, draw)`);
        }
        spec.nested.forEach(walk);
    };
    specs.forEach(walk);
}

/**
 * What a builder reads of a series it lays out READ ONLY (#1190) — a resource
 * kind's `measures`, a Plan's `rows`: what the series is, and whether it nests
 * or takes a gesture, both of which a read-only series may not.
 *
 * @internal
 * @property arm - The series' kind
 * @property key - Its key
 * @property title - Its title
 * @property nests - Whether it declares `children`
 * @property writes - Whether anything in its tree takes a gesture over the collection: an `edit`
 * @property charts - How many chart rows each of its entries makes, when every entry makes as many (#1398); `undefined` where that varies by entry
 */
export interface PlanSeriesFacts {
    readonly arm: PlanSeriesArm;
    readonly key: string;
    readonly title: string;
    readonly nests: boolean;
    readonly writes: boolean;
    readonly charts: number | undefined;
}

/**
 * Reads a series value's facts off the spec its builder recorded (#1190).
 *
 * @param series - The series value
 * @param collection - The collection type it is laid out over (`Dict<K, R>`)
 * @param where - Who is asking, for messages
 * @returns Its facts; `undefined` for a series value no `Plan.series.*` builder made in place (a bound or stored one)
 * @throws {Error} When the series is built over entries of another type than the collection's
 * @internal
 */
export function planSeriesFacts(series: unknown, collection: EastType, where: string): PlanSeriesFacts | undefined {
    const spec = specOf(series);
    if (spec === undefined) return undefined;
    return {
        arm: spec.arm, key: spec.key, title: spec.title, nests: spec.nests, writes: spec.writer(collection, where) !== undefined,
        charts: spec.charts,
    };
}

/**
 * The keys of a series list's whole tree, each series' and every series
 * nested in it, in order (#1192): what a Plan holds the keys it gives its own
 * rows apart from, since a row's id is its series' key and its path.
 *
 * @param series - The `series` input, or a list of series values
 * @returns The keys; `undefined` for an East expression list, or one holding a series no `Plan.series.*` builder
 *   made in place, whose keys are not known until it runs
 * @internal
 */
export function planSeriesKeys(series: unknown): readonly string[] | undefined {
    if (!Array.isArray(series)) return undefined;
    const keys: string[] = [];
    const walk = (spec: PlanSeriesSpec): void => {
        keys.push(spec.key);
        spec.nested.forEach(walk);
    };
    for (const one of series) {
        const spec = specOf(one);
        if (spec === undefined) return undefined;
        walk(spec);
    }
    return keys;
}

/**
 * Resolves the landing key East type for a landing series inside `Plan.series.tree`.
 *
 * - Without `step`, every `rowPath` step has `meta.rowStepType` (`idType` by default, or `rowPath`'s element type).
 * - With `step` on a variant `idType`:
 *   - If the landing series selects a case of `idType` (`case: tag` on a `keyType` matching `idType`,
 *     `case: [field, tag]` on a field matching `idType`, or `Plan.series.kinds` on that field), uses that case's step
 *     type (refusing a case skipped by `false`).
 *   - Otherwise, uses the single step type when every non-skipped case projects to the same type, or refuses naming the
 *     series and instructing to select its case via `case`.
 *
 * @param meta - The enclosing tree's metadata
 * @param cur - The landing member spec
 * @returns The East type of the landing's `rowPath` step
 * @throws {Error} When a landing series draws a skipped `step` case, or omits `case` under heterogeneous `step` types
 */
function resolveTreeLandingKeyType(meta: PlanTreeSpecMeta, cur: PlanSeriesSpec): EastType {
    const stepTypes = meta.stepTypes;
    if (stepTypes === undefined) return meta.rowStepType;
    const idCase = cur.caseSource !== undefined && isTypeEqual(cur.caseSource.type, meta.idType)
        ? cur.caseSource.tag
        : undefined;
    if (idCase !== undefined) {
        const resolved = stepTypes.get(idCase);
        if (resolved === false) {
            throw new Error(
                `Plan.series.tree "${meta.key}": landing series "${cur.key}" draws node id case "${idCase}", ` +
                `which \`step.${idCase}: false\` skips from rowPath — a landing series cannot draw a skipped step`,
            );
        }
        if (resolved !== undefined) return resolved;
    }
    const distinct: EastType[] = [];
    for (const t of stepTypes.values()) {
        if (t === false) continue;
        if (!distinct.some((seen) => isTypeEqual(seen, t))) distinct.push(t);
    }
    if (distinct.length === 1) return distinct[0]!;
    throw new Error(
        `Plan.series.tree "${meta.key}": landing series "${cur.key}" does not name which case of the node id variant it draws, ` +
        `and \`step\` projects cases to different types (${distinct.map((t) => printTypeSummary(t)).join(", ")}) — ` +
        "select its case with `case: \"<tag>\"` (when keyed by node id) or `case: [field, \"<tag>\"]`",
    );
}

/**
 * The series a list's event kinds may land on (#1541, U1): every `resources`
 * series and `kinds` case in its tree, in the tree's order — a kinds block's
 * cases in its variant's, whose entries the canvas draws in their source's
 * order, mixed — what an event kind's `resource.of` names; each with the
 * series it is nested in (U3).
 *
 * @param series - The `series` input
 * @returns The landings; `undefined` for an East expression list, or one holding a series no `Plan.series.*` builder
 *   made in place, whose series are not known until it runs
 * @internal
 */
export function planLandings(series: unknown): readonly PlanTreeLanding[] | undefined {
    if (!Array.isArray(series)) return undefined;
    const out: PlanTreeLanding[] = [];
    const walk = (spec: PlanSeriesSpec, within: readonly string[], top: boolean, depth: number): void => {
        if (spec.arm === "tree" && spec.treeMeta !== undefined) {
            const meta = spec.treeMeta;
            const childLinks = meta.landingChildren;
            const defaultDepth = meta.hierarchy.length > 0 ? meta.hierarchy.length : 1;
            const linkDepth = (link: PlanTreeLandingChildConfig): number =>
                link.resourceDepth ?? (link.within !== undefined ? link.within.length + 1 : defaultDepth);
            const collectTreeLandings = (cur: PlanSeriesSpec): void => {
                if (cur.landing !== undefined) {
                    const asChild = childLinks.find((link) => link.child === cur.key);
                    const asResource = childLinks.find((link) => link.resource === cur.key);
                    const effectiveDepth = asChild !== undefined
                        ? linkDepth(asChild) + 1
                        : asResource !== undefined
                            ? linkDepth(asResource)
                            : defaultDepth;
                    const effectiveWithin = asChild !== undefined
                        ? [...(asChild.within ?? []), asChild.resource]
                        : asResource !== undefined
                            ? [...(asResource.within ?? [])]
                            : [];
                    out.push({
                        ...cur.landing,
                        keyType: resolveTreeLandingKeyType(meta, cur),
                        within: effectiveWithin,
                        top: false,
                        depth: effectiveDepth,
                    });
                }
                for (const nested of cur.nested) collectTreeLandings(nested);
            };
            for (const nested of spec.nested) collectTreeLandings(nested);
            return;
        }
        if (spec.landing !== undefined) out.push({ ...spec.landing, within, top, depth });
        const below = [...within, spec.key];
        // A kinds block deals its entries out among its cases, and a section draws its entries by its members, each row
        // the entry itself: every other series nests its own beneath the entry's row, a step further down its path.
        const deals = spec.arm === "kinds" || spec.arm === "section";
        for (const nested of spec.nested) walk(nested, below, top && deals, deals ? depth : depth + 1);
    };
    for (const one of series) {
        const spec = specOf(one);
        if (spec === undefined) return undefined;
        walk(spec, [], true, 1);
    }
    return out;
}

/**
 * Apply the `series` input to the source — the canvas's BLOCKS (#823): every
 * series' blocks, in declared order.
 *
 * @remarks
 * A TS array is built for the source's own collection type (so a source keyed
 * by any type works with series whose accessors ignore the key); an East
 * expression maps at evaluation, so a `$.const`-bound or stored list works
 * identically, its series built for their declared key type.
 *
 * The blocks stay apart so a paged canvas can page each data series on its
 * own: applied to one window of a source, this is every block's share of that
 * window, from one read of it.
 *
 * @param series - The `series` input
 * @param data - The source collection (a whole `Dict`, or one paged window of it)
 * @param hidden - The keys of the series the canvas leaves out (#1541, U3), read where it is written: a series
 *   whose key it holds makes no block, a nested one no row, and a `views` leaves out each member it holds; left out,
 *   every series shows
 * @returns The blocks
 */
export function applySeries(series: PlanSeriesInput, data: ExprType<EastType>, hidden?: ExprType<PlanHiddenType>): PlanBlocksValue {
    const collection = Expr.type(data as unknown as Expr) as EastType;
    if (hidden === undefined) {
        if (Array.isArray(series)) {
            const lists = series.map((s) => {
                const spec = specOf(s);
                return spec !== undefined
                    ? spec.blocks(collection, `Plan.series.${spec.arm} "${spec.key}"`)(
                        data, East.value([], PathType), East.value(none, IdOptType), noneHidden()) as PlanBlocksValue
                    : applySeriesValue(s, data);
            });
            return lists.reduce<PlanBlocksValue>(
                (acc, list) => acc.concat(list) as PlanBlocksValue,
                East.value([], PlanBlocksType),
            );
        }
        return series.map((_$, s) => applySeriesValue(s as PlanSeriesValue, data)).flatMap((_$, list) => list) as PlanBlocksValue;
    }
    // What the canvas leaves out, read once: every series' rows are made with it in hand (#1541, U3).
    return Expr.block(($) => {
        const off = $.let(hidden, PlanHiddenType);
        if (!Array.isArray(series)) {
            // A list known only as it runs: each series whole, by its key.
            return series.filter((_$2, s) => off.has(seriesValueKey(s as PlanSeriesValue)).not())
                .map((_$2, s) => applySeriesValue(s as PlanSeriesValue, data)).flatMap((_$2, list) => list);
        }
        const out = $.let([], PlanBlocksType);
        for (const s of series) {
            const spec = specOf(s);
            if (spec !== undefined) {
                $(out.append(spec.blocks(collection, `Plan.series.${spec.arm} "${spec.key}"`)(
                    data, East.value([], PathType), East.value(none, IdOptType), off)));
            } else {
                // A series bound elsewhere: whole, by its key.
                $.if(off.has(seriesValueKey(s)).not(), ($2) => { $2(out.append(applySeriesValue(s, data))); });
            }
        }
        return out;
    }) as PlanBlocksValue;
}

/**
 * A canvas's series as ONE function over its source (#1541, U3): `(collection,
 * hidden) → blocks`, {@link applySeries} written out once. A canvas makes its
 * rows in several places — each window, each window with the drafts in place,
 * one drafted entry — and holds this in a variable they all call, where the
 * series written out at each would copy every series' code into each.
 *
 * @param series - The `series` input
 * @param collection - The source's collection type (`Dict<K, R>`): what every place it is called over holds
 * @returns The function
 * @internal
 */
export function seriesApplyFn(series: PlanSeriesInput, collection: EastType): ExprType<FunctionType<[EastType, PlanHiddenType], PlanBlocksType>> {
    return East.function([collection, PlanHiddenType], PlanBlocksType, (_$, data, hidden) => applySeries(series, data, hidden)) as unknown as
        ExprType<FunctionType<[EastType, PlanHiddenType], PlanBlocksType>>;
}

/**
 * A canvas's series as ONE walk over its source (#1847): `(collection, hidden,
 * walk) → blocks`, laid out as {@link seriesApplyFn} lays them out — each
 * series one block at the top with no parent, a series the canvas leaves out
 * making none — its rows as the walk asks: every row, each made by the
 * function its emitter makes it with, so the blocks are `seriesApplyFn`'s;
 * the rows a refill names, in the order the emitters make them (#1438); or
 * the rows that stand under the page's folds — each the row the emitter
 * makes with its id, save that a row none of whose own rows beneath were made
 * says it has none. What a canvas over rows read lean beside their nested
 * series index makes all its rows by, holding each series' row functions
 * once.
 *
 * @param series - The `series` input
 * @param collection - The source's collection type (`Dict<K, R>`)
 * @returns The function; `undefined` where a series cannot make its rows a level at a time — a list given as an East
 *   expression or holding a series bound elsewhere, or one holding, anywhere in its tree, a tree, a `views`
 *   or hand-built rows
 * @internal
 */
export function seriesWalkFn(series: PlanSeriesInput, collection: EastType):
    ExprType<FunctionType<[EastType, PlanHiddenType, PlanWalkType], PlanBlocksType>> | undefined {
    if (!Array.isArray(series)) return undefined;
    const parts: WalkBlocksFn[] = [];
    for (const s of series) {
        const spec = specOf(s);
        if (spec === undefined) return undefined;
        const blocks = spec.walkBlocks?.(collection, `Plan.series.${spec.arm} "${spec.key}"`);
        if (blocks === undefined) return undefined;
        parts.push(blocks);
    }
    return East.function([collection, PlanHiddenType, PlanWalkType], PlanBlocksType, ($, data, hidden, walk) => {
        const out = $.let([], PlanBlocksType);
        for (const blocks of parts) $(out.append(blocks(data, East.value([], PathType), East.value(none, IdOptType), hidden, walk)));
        return out;
    }) as unknown as ExprType<FunctionType<[EastType, PlanHiddenType, PlanWalkType], PlanBlocksType>>;
}

/**
 * Each series of a list's tree by its key, with the keys of the series it is
 * nested in, outermost first (#1847): a canvas leaves a series out where what
 * it hides holds its key or any of theirs.
 *
 * @param series - The `series` input
 * @returns The keys above each series; `undefined` for an East expression list, or one holding a series no
 *   `Plan.series.*` builder made in place, whose series are not known until it runs
 * @internal
 */
export function planSeriesWithin(series: unknown): ReadonlyMap<string, readonly string[]> | undefined {
    if (!Array.isArray(series)) return undefined;
    const within = new Map<string, readonly string[]>();
    const walk = (spec: PlanSeriesSpec, above: readonly string[]): void => {
        within.set(spec.key, above);
        for (const nested of spec.nested) walk(nested, [...above, spec.key]);
    };
    for (const one of series) {
        const spec = specOf(one);
        if (spec === undefined) return undefined;
        walk(spec, []);
    }
    return within;
}

/** Where a series' rows stand on the canvas, and how the walk makes them beneath the rows above ({@link planSeriesDrawn}). */
export interface PlanSeriesDrawn {
    /** How many drawn rows stand above its rows: a top series' rows' is 0. */
    readonly depth: number;
    /** The key of the series whose rows its rows nest under; `undefined` at the top. */
    readonly under: string | undefined;
    /**
     * Whether the walk makes its rows whole beneath a row of `under` that descends — and every row beneath them, whatever
     * is folded: that row derives from them. `false` at the top.
     */
    readonly whole: boolean;
    /**
     * Whether the walk makes its rows beneath a row of `under` that does not descend: a series that can pin a row stands
     * among the series made with them, or beneath one of them. `false` at the top, where every row is made.
     */
    readonly pins: boolean;
}

/** A drawn series' place beneath the row above it, as {@link planSeriesDrawn} hands it down. */
type PlanDrawnUnder = Omit<PlanSeriesDrawn, "depth">;

/**
 * Where each series of a list's tree draws its rows (#1847), by its key: how many drawn rows stand above them, the
 * series whose rows they nest under — the level a canvas whose rows are made a level at a time counts them at before it
 * holds them — and how the walk makes them beneath those rows. The walk's own rule ({@link seriesWalkFn}, each series'
 * walker): a series that draws a row makes it where the walk stands and walks the series it nests a level down, beneath
 * that row, a group at a time (`beneath`) — whole where that row derives from them (`derives`), and however it is folded
 * where a series that can pin a row stands among them; a `kinds` block, which deals its entries out among its cases, and
 * a case that draws no row of its own (`row: false`) walk the series they nest where they stand, under the row above
 * them, as they came. A series that draws no row is not listed. Read where the list makes its rows by one walk: no other
 * holds the series a walk cannot make (a tree, a `views`, hand-built rows).
 *
 * @param series - The `series` input
 * @returns Each series that draws a row, by its key; `undefined` for an East expression list, or one holding a series no
 *   `Plan.series.*` builder made in place, whose series are not known until it runs
 * @internal
 */
export function planSeriesDrawn(series: unknown): ReadonlyMap<string, PlanSeriesDrawn> | undefined {
    if (!Array.isArray(series)) return undefined;
    const drawn = new Map<string, PlanSeriesDrawn>();
    const top: PlanDrawnUnder = { under: undefined, whole: false, pins: false };
    const walk = (spec: PlanSeriesSpec, depth: number, above: PlanDrawnUnder): void => {
        const draws = spec.arm !== "kinds" && spec.landing?.row !== false;
        if (draws) drawn.set(spec.key, { depth, ...above });
        // Each series it nests, in the group its walk makes it in.
        const groupOf = new Map((spec.beneath ?? []).flatMap((group) => group.series.map((nested) => [nested, group] as const)));
        for (const nested of spec.nested) {
            walk(nested, draws ? depth + 1 : depth, !draws ? above
                : { under: spec.key, whole: spec.derives === true, pins: groupOf.get(nested)?.pins === true });
        }
    };
    for (const one of series) {
        const spec = specOf(one);
        if (spec === undefined) return undefined;
        walk(spec, 0, top);
    }
    return drawn;
}

/** One series value's `write` (the exhaustive-arm read). */
function seriesValueWrite(s: PlanSeriesValue<PlanAxisKindLiteral>): TopWriteFn {
    return s.match({
        span:    (_$, v) => v.write,
        buckets: (_$, v) => v.write,
        chart:   (_$, v) => v.write,
        heat:    (_$, v) => v.write,
        table:   (_$, v) => v.write,
        cards:   (_$, v) => v.write,
        events:  (_$, v) => v.write,
        group:   (_$, v) => v.write,
        section: (_$, v) => v.write,
        views:   (_$, v) => v.write,
        rows:    (_$, v) => v.write,
        resources: (_$, v) => v.write,
        kinds:   (_$, v) => v.write,
        tree:    (_$, v) => v.write,
    }) as unknown as TopWriteFn;
}

/**
 * The canvas's write (#880) — a gesture on a row of one entry, written into
 * the entry by whichever series in the list made the row: `(entry, key, row,
 * gesture, carried) → the entry written`, `none` when none takes it. A move
 * to another row carries its item between its two writes in `carried`
 * (#825).
 *
 * @remarks
 * The `applySeries` rule: a TS array is built for the source's own collection
 * type, and an East list (a `$.const` list) writes through each
 * series value's own `write`, built for its declared key type.
 *
 * @param series - The `series` input
 * @param collection - The source's collection type (`Dict<K, R>`)
 * @returns The write
 */
export function seriesWriteFn(series: PlanSeriesInput, collection: EastType): TopWriteFn {
    const { entry: rowType, key: kt } = shapeOf(collection, "Plan");
    const inputs = [rowType, kt, PlanRowIdType, PlanGestureType, PlanCarriedType] as const;
    if (Array.isArray(series)) {
        const built = series.map((s) => {
            const spec = specOf(s);
            return spec !== undefined ? topWrite(spec, collection, `Plan.series.${spec.arm} "${spec.key}"`) : undefined;
        });
        return East.function([...inputs], OptionType(rowType), ($, entry, key, row, gesture, carried) => {
            const result = $.let(none, OptionType(rowType));
            series.forEach((s, i) => {
                const own = built[i];
                const write = $.const(own !== undefined ? own : seriesValueWrite(s));
                $.if(result.hasTag("none"), ($2) => { $2.assign(result, write(entry, key, row, gesture, carried)); });
            });
            return result;
        }) as unknown as TopWriteFn;
    }
    return East.function([...inputs], OptionType(rowType), ($, entry, key, row, gesture, carried) => {
        const result = $.let(none, OptionType(rowType));
        $.for(series, ($2, s) => {
            $2.if(result.hasTag("none"), ($3) => {
                const write = $3.let(seriesValueWrite(s as PlanSeriesValue));
                $3.assign(result, write(entry, key, row, gesture, carried));
            });
        });
        return result;
    }) as unknown as TopWriteFn;
}

// ============================================================================
// Builders — Plan.series.*
// ============================================================================

/**
 * What a span series reads (#1436): its runs — rolled up into a parent's bands
 * when it rolls its children up — its decisions and ports, and its children's.
 *
 * @typeParam UR - What its runs read
 * @typeParam UD - What its decisions read
 * @typeParam UP - What its ports read
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam RL - Its `rollup`, as written
 */
export type PlanSpanReads<UR, UD, UP, CT, CU, CF, CS extends readonly unknown[], RL> = PlanReadsNormal<
    (PlanHasChildren<CT, CU, CS> extends true ? PlanRolledUp<UR> : [RL] extends [never] ? UR : PlanRolledUp<UR>)
    & UD & UP & PlanChildrenReads<CT, CU, CF, CS>>;

/**
 * What a heat series reads (#1436): its cells' collection — subtotalled by its
 * fold and the series' aggregate where a tree's parents derive theirs — and
 * its children's, a step-down's subtotalled by the aggregate with its own
 * folds.
 *
 * @typeParam UC - What its cells read
 * @typeParam FO - Their fold
 * @typeParam A - Its aggregate
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 */
export type PlanHeatReads<UC, FO, A, CT, CU, CF, CS extends readonly unknown[]> = PlanReadsNormal<
    ([CT] extends [never] ? UC : PlanSubtotalled<UC, FO, A>)
    & PlanChildrenReads<CT, CU, CF, CS, [CT] extends [never] ? A : never>>;

/**
 * What a table series reads (#1436): its cells' or its positions'
 * collections — each a tree's parents subtotal by its fold and the series'
 * aggregate — and its children's, a step-down's subtotalled by the aggregate
 * with its own folds.
 *
 * @typeParam UC - What its `cells` read
 * @typeParam S - Its positions, as written
 * @typeParam FO - Its `cells`' fold
 * @typeParam A - Its aggregate
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 */
export type PlanTableReads<UC, S, FO, A, CT, CU, CF, CS extends readonly unknown[]> = PlanReadsNormal<
    ([CT] extends [never] ? UC : PlanSubtotalled<UC, FO, A>)
    & PlanPositionsReads<S, [CT] extends [never] ? false : true, A>
    & PlanChildrenReads<CT, CU, CF, CS, [CT] extends [never] ? A : never>>;

/**
 * The cases of a variant field of the rows, by name (#1541, U2).
 *
 * @param rowType - The entry type
 * @param field - The field
 * @returns Its cases, or `undefined` where the rows have no such field or it holds no variant
 */
function variantCasesOf(rowType: EastType, field: string): Record<string, EastType> | undefined {
    return variantCasesIn(entryFieldsOf(rowType), field);
}

/** How a `case` reads whether an entry holds its tag and unwraps that tag's payload. */
interface CaseRead {
    readonly holds: (node: ExprType<EastType>, key: ExprType<EastType>) => ExprType<BooleanType>;
    readonly valueOf: (node: ExprType<EastType>, key: ExprType<EastType>) => ExprType<EastType>;
    readonly source: PlanCaseSource;
}

/** A function of the row as a series that names a case is given it: the row, its key, the case's value, and the path above
 *  the entry where it takes it (#1831). */
type CaseFn = (node: ExprType<EastType>, key: ExprType<EastType>, value: ExprType<EastType>, above?: ExprType<ArrayType<StringType>>) => unknown;

/**
 * A function of the row that names a case, as the build calls it (#1541 U2,
 * #1831): over the row and its key, the case's value handed after them — and
 * the path above the entry after that, its own third parameter, where it
 * takes it, so the build hands it on as it does any accessor's.
 *
 * @param fn - The function, as given
 * @param read - How to unwrap the case's value from `(row, key)`
 * @returns `(row, key)`, or `(row, key, above)` where `fn` takes the path
 */
function overCaseRead(fn: CaseFn, read: CaseRead): (node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>) => unknown {
    return takesPath(fn, 3)
        ? (node, key, above) => fn(node, key, read.valueOf(node, key), above)
        : (node, key) => fn(node, key, read.valueOf(node, key));
}

/**
 * A function of the row that names a variant field case, as the build calls it (#1541 U2, #1831).
 *
 * @param fn - The function, as given
 * @param field - The variant field
 * @param tag - The case
 * @returns `(row, key)`, or `(row, key, above)` where `fn` takes the path
 */
function overCase(fn: CaseFn, field: string, tag: string): (node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>) => unknown {
    return takesPath(fn, 3)
        ? (node, key, above) => fn(node, key, caseValueOf(node, field, tag), above)
        : (node, key) => fn(node, key, caseValueOf(node, field, tag));
}

/**
 * The membership of a case's entries: those holding the case, and of them
 * those the series' own `match` takes, by the case's value.
 *
 * @param read - How to test and unwrap the case from `(row, key)`
 * @param own - The series' own `match`, handed the case's value, where it gives one
 * @returns The membership, over the row and its key — and the path above the entry, where `own` takes it (#1831)
 */
function caseReadMatch(read: CaseRead, own: CaseFn | undefined): (node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>) => ExprType<BooleanType> {
    if (own === undefined) return (node, key) => read.holds(node, key);
    const of = overCaseRead(own, read);
    const holds = (node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>> | undefined) =>
        read.holds(node, key).and(() => East.value(callOfRow(of, [node, key], above) as SubtypeExprOrValue<BooleanType>, BooleanType));
    return takesPath(own, 3) ? (node, key, above) => holds(node, key, above) : (node, key) => holds(node, key, undefined);
}

/**
 * The membership of a variant field case's entries (#1541, U2).
 *
 * @param field - The variant field
 * @param tag - The case
 * @param own - The series' own `match`, handed the case's value, where it gives one
 * @returns The membership, over the row and its key — and the path above the entry, where `own` takes it (#1831)
 */
function caseMatch(field: string, tag: string, own: CaseFn | undefined): (node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>) => ExprType<BooleanType> {
    if (own === undefined) return (node) => holdsCase(node, field, tag);
    const of = overCase(own, field, tag);
    const holds = (node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>> | undefined) =>
        holdsCase(node, field, tag).and(() => East.value(callOfRow(of, [node, key], above) as SubtypeExprOrValue<BooleanType>, BooleanType));
    return takesPath(own, 3) ? (node, key, above) => holds(node, key, above) : (node, key) => holds(node, key, undefined);
}

/** The options of a series that are functions of the row: what a `case` hands its value to. */
const CASE_FUNCTIONS: readonly string[] = [...ROW_FUNCTIONS, "collapsed"];

/**
 * A series config that names one case of a variant field of its rows
 * (`case: [field, tag]`, #1541 U2) or one case of its variant `keyType`
 * (`case: tag`), as the build reads it: its entries those holding the case —
 * of them, those its own `match` takes — and each of its functions of the row
 * handed the case's value after the row and its key. A config that names no
 * case is returned as it is.
 *
 * @typeParam C - The config
 * @param rowType - The entry type
 * @param config - The config, as given
 * @param where - The series, for the messages
 * @returns The config the build reads, carrying {@link CASE_SOURCE}
 * @throws {Error} Naming the field or key and its cases: a `case` that is neither `[field, tag]` nor a variant key `tag`,
 *   a field that is no variant field of the rows, a `keyType` that is no variant, or a tag that is no case of it
 */
function casedConfig<C extends object>(rowType: EastType, config: C, where: string): C {
    const named = (config as { readonly case?: unknown }).case;
    if (named === undefined) return config;
    let read: CaseRead;
    if (typeof named === "string") {
        const kt = (config as { readonly keyType?: EastType }).keyType;
        if (kt === undefined) {
            throw new Error(
                `${where}: case "${named}" matches a variant key — pass \`keyType\` with the record's variant key type, ` +
                "or use `case: [field, tag]` for a variant field of its rows",
            );
        }
        if (kt.type !== "Variant" || optionOf(kt) !== undefined) {
            throw new Error(
                `${where}: case "${named}" matches a variant key, and \`keyType\` is ${printTypeSummary(kt)} — ` +
                "pass a non-Option VariantType `keyType`, or use `case: [field, tag]` for a variant field of its rows",
            );
        }
        const cases = kt.cases as Record<string, EastType>;
        if (!(named in cases)) {
            throw new Error(`${where}: "${named}" is no case of \`keyType\` (${Object.keys(cases).join(", ")})`);
        }
        read = {
            holds: (_node, key) => (key as unknown as { hasTag: (t: string) => ExprType<BooleanType> }).hasTag(named),
            valueOf: (_node, key) => (key as unknown as { unwrap: (t: string) => ExprType<EastType> }).unwrap(named),
            source: { kind: "key", tag: named, type: kt },
        };
    } else if (Array.isArray(named) && named.length === 2 && typeof named[0] === "string" && typeof named[1] === "string") {
        const [field, tag] = named as [string, string];
        const cases = variantCasesOf(rowType, field);
        if (cases === undefined) {
            throw new Error(`${where}: case names "${field}", which is no variant field of its rows — name the variant field, and the case of it the series draws`);
        }
        if (!(tag in cases)) throw new Error(`${where}: "${tag}" is no case of "${field}" (${Object.keys(cases).join(", ")})`);
        const fieldType = entryFieldsOf(rowType)![field]!;
        read = {
            holds: (node) => holdsCase(node, field, tag),
            valueOf: (node) => caseValueOf(node, field, tag),
            source: { kind: "field", tag, type: fieldType },
        };
    } else {
        throw new Error(`${where}: case is [field, tag] — a variant field of its rows, and the case of it the series draws — or a case tag when \`keyType\` is a variant`);
    }
    const { case: _case, match, edit, ...rest } = config as Record<string, unknown>;
    const out: Record<string | symbol, unknown> = {
        ...rest,
        match: caseReadMatch(read, match as CaseFn | undefined),
        [CASE_SOURCE]: read.source,
    };
    for (const name of CASE_FUNCTIONS) {
        const fn = rest[name];
        if (typeof fn === "function") out[name] = overCaseRead(fn as CaseFn, read);
    }
    if (edit !== undefined) {
        const create = typeof edit === "object" && edit !== null ? (edit as { create?: unknown }).create : undefined;
        // A dropped card's item, handed the case's value after the drop, the row and its key — and the path above the
        // entry after that, where it takes it (#1831).
        type Create = (d: ExprType<PlanDropType>, n: ExprType<EastType>, k: ExprType<EastType>, v: ExprType<EastType>, above?: ExprType<ArrayType<StringType>>) => unknown;
        const made = create as Create;
        out.edit = typeof create !== "function" ? edit : {
            ...(edit as object),
            create: takesPath(create, 4)
                ? (drop: ExprType<PlanDropType>, node: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>): unknown =>
                    made(drop, node, key, read.valueOf(node, key), above)
                : (drop: ExprType<PlanDropType>, node: ExprType<EastType>, key: ExprType<EastType>): unknown =>
                    made(drop, node, key, read.valueOf(node, key)),
        };
    }
    return out as C;
}

/**
 * A span series — one state-run row per entry; a row with children shows its
 * own runs plus bands over its subtree's runs (`rollup`) — each band sums its
 * runs' quantities unit by unit (#824).
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the runs imply (inferred from `runs`; `never` when erased)
 * @typeParam KT - The entries' key type (`keyType`; `String` by default)
 * @typeParam FR - The collection its runs read
 * @typeParam UR - What its runs read
 * @typeParam UD - What its decisions read
 * @typeParam UP - What its ports read
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam RL - Its `rollup`, as written
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @param rowType - The entry type (every builder takes it first — the `Slice.config` shape)
 * @param config - The reads, accessors and nesting ({@link PlanSpanSeriesConfig})
 * @returns A series value, branded with its kind and what it reads
 */
export function createSeriesSpan<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    FR extends string = string, UR = unknown, UD = unknown, UP = unknown,
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never, RL extends PlanRollupLiteral = never,
    const VF extends PlanVariantField<R> = never, const VT extends PlanCaseTag<R, VF, KT> = never,
>(rowType: R, config: PlanSpanSeriesConfig<R, K, KT, FR, UR, UD, UP, CT, CU, CF, CS, RL, VF, VT>): PlanSeriesValue<K, PlanSpanReads<UR, UD, UP, CT, CU, CF, CS, RL>> {
    const given = config as unknown as PlanSpanSeriesConfig<EastType, PlanAxisKindLiteral, EastType>;
    const where = `Plan.series.span "${given.key}"`;
    const cfg = casedConfig(rowType, given, where);
    const edit = editRecipeOf(cfg.edit, "runs", "{ from, to }", cfg.runs, where);
    // A row rolls up its children: its own (`children`), or — declared on a
    // views member — the ones the views nest under it (#1219). Flat tree children do not roll up client-side.
    const hasInlineChildren = cfg.children !== undefined && !isTreeChildrenInput(cfg.children);
    const rollup = hasInlineChildren || cfg.rollup !== undefined ? resolveTag(cfg.rollup ?? "union", PlanRollupType) : undefined;
    const runs = elementField(rowType, cfg.runs, "run", where, "runs");
    if (runs === undefined) throw new Error(`${where}: give its runs — Plan.items(field, { from, to }, draw), or a function of the row`);
    const decisions = elementField(rowType, cfg.decisions, "decision", where, "decisions");
    const ports = elementField(rowType, cfg.ports, "port", where, "ports");
    const spec = dataSpec(rowType, cfg as AnyRowConfig, {
        arm: "span",
        kind: (node, key, hasChildren, value, above) => spanKind({
            runs: runs.at(node, key, value, above) as PlanElementsInput<PlanRunType, PlanAxisKindLiteral>,
            ...(decisions !== undefined ? { decisions: decisions.at(node, key, value, above) as PlanElementsInput<PlanDecisionMarkType, PlanAxisKindLiteral> } : {}),
            ...(ports !== undefined ? { ports: ports.at(node, key, value, above) as PlanElementsInput<typeof PlanPortType, PlanAxisKindLiteral> } : {}),
        }, rollup === undefined
            ? East.value(none, OptionType(PlanRollupType))
            // A row rolls up only when it HAS child rows — a leaf's bands
            // would repeat its own runs.
            : hasChildren.ifElse(
                () => East.value(some(rollup), OptionType(PlanRollupType)),
                () => East.value(none, OptionType(PlanRollupType)))),
        edit,
        reads: [...runs.reads, ...(decisions?.reads ?? []), ...(ports?.reads ?? [])],
        // Its runs roll up into its bands where it has children or declares a rollup (#1435).
        ...(hasInlineChildren || cfg.rollup !== undefined ? { rollup: tagOf(cfg.rollup, "union") } : {}),
    });
    return seriesValue(rowType, cfg.keyType, spec, cfg) as PlanSeriesValue<K, PlanSpanReads<UR, UD, UP, CT, CU, CF, CS, RL>>;
}

/**
 * A heat series — one per-bucket cell row per entry; a row with children and
 * no cells of its own shows its children's per-bucket `aggregate`.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the cells imply (inferred from `cells`; `never` when erased)
 * @typeParam KT - The entries' key type
 * @typeParam UC - What its cells read
 * @typeParam FO - How a bucket folds them
 * @typeParam A - Its `aggregate`, as written
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @param rowType - The entry type
 * @param config - The reads, accessors and nesting ({@link PlanHeatSeriesConfig})
 * @returns A series value, branded with its kind, what it reads and the fold of its cells
 */
export function createSeriesHeat<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    UC = unknown, FO extends PlanFoldLiteral | undefined = undefined, A extends PlanAggregateLiteral = "mean",
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    const VF extends PlanVariantField<R> = never, const VT extends PlanCaseTag<R, VF, KT> = never,
>(rowType: R, config: PlanHeatSeriesConfig<R, K, KT, UC, FO, A, CT, CU, CF, CS, VF, VT>): PlanSeriesValue<K, PlanHeatReads<UC, FO, A, CT, CU, CF, CS>> & PlanFoldsBrand<PlanFoldsOf<UC, FO>> {
    const given = config as unknown as PlanHeatSeriesConfig<EastType, PlanAxisKindLiteral, EastType>;
    const where = `Plan.series.heat "${given.key}"`;
    const cfg = casedConfig(rowType, given, where);
    const hasInlineChildren = cfg.children !== undefined && !isTreeChildrenInput(cfg.children);
    const aggregate = hasInlineChildren
        ? East.value(some(resolveTag(cfg.aggregate ?? "mean", PlanAggregateType)), OptionType(PlanAggregateType))
        : East.value(none, OptionType(PlanAggregateType));
    const cells = consumerField(rowType, cfg.cells, "heat", where, "cells");
    const spec = dataSpec(rowType, cfg as AnyRowConfig, {
        arm: "heat",
        kind: (node, key, _hasChildren, value, above) => heatKind({
            ...(cells !== undefined ? { cells: cells.at(node, key, value, above) as PlanHeatCellsInput<PlanAxisKindLiteral> } : {}),
            ...(cfg.scale !== undefined ? { scale: cfg.scale } : {}),
        }, aggregate),
        reads: cells?.reads ?? [],
        // Its row derives its children's numbers by its aggregate: a tree's own values, or a step-down's (#1435).
        ...(hasInlineChildren ? { aggregate: tagOf(cfg.aggregate, "mean"), subtotalsOwn: true } : {}),
    });
    return seriesValue(rowType, cfg.keyType, spec, cfg) as PlanSeriesValue<K, PlanHeatReads<UC, FO, A, CT, CU, CF, CS>> & PlanFoldsBrand<PlanFoldsOf<UC, FO>>;
}

/**
 * A table series — one bucketed-numeral row per entry; a row with children and
 * no values of its own shows per-position subtotals (`aggregate`, `format`).
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the cells imply (inferred from `cells` / `series`; `never` when erased)
 * @typeParam KT - The entries' key type
 * @typeParam UC - What its `cells` read
 * @typeParam S - Its `series` positions, as written
 * @typeParam FO - Its `cells`' fold, as written
 * @typeParam A - Its `aggregate`, as written
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @param rowType - The entry type
 * @param config - The reads, accessors and nesting ({@link PlanTableSeriesOfConfig})
 * @returns A series value, branded with its kind, what it reads and the folds of its positions
 */
export function createSeriesTable<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    UC = unknown, S extends readonly unknown[] = never, FO extends PlanFoldLiteral = "sum", A extends TableAggregateLiteral = "sum",
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    const VF extends PlanVariantField<R> = never, const VT extends PlanCaseTag<R, VF, KT> = never,
>(
    rowType: R, config: PlanTableSeriesOfConfig<R, K, KT, UC, S, FO, A, CT, CU, CF, CS, VF, VT>,
): PlanSeriesValue<K, PlanTableReads<UC, S, FO, A, CT, CU, CF, CS>> & PlanFoldsBrand<PlanReadsNormal<PlanFoldsOf<UC, FO> & PlanPositionsFolds<S>>> {
    const given = config as unknown as PlanTableSeriesOfConfig<EastType, PlanAxisKindLiteral, EastType>;
    const where = `Plan.series.table "${given.key}"`;
    const cfg = casedConfig(rowType, given, where);
    if (cfg.cells !== undefined && cfg.series !== undefined) {
        throw new Error(`${where}: pass \`cells\` (one plain value series) OR \`series\` — not both`);
    }
    const hasInlineChildren = cfg.children !== undefined && !isTreeChildrenInput(cfg.children);
    const aggregate = hasInlineChildren
        ? East.value(some(resolveTag(cfg.aggregate ?? "sum", TableAggregateType)), OptionType(TableAggregateType))
        : East.value(none, OptionType(TableAggregateType));
    const cells = consumerField(rowType, cfg.cells, "tableCells", where, "cells");
    // Its cells fold as the row declares, `sum` unless it says (#1436): what a parent subtotals them by (#1435, #1438).
    const rowFold = tagOf(cfg.fold, "sum") as PlanFoldLiteral | undefined;
    const cellReads = (cells?.reads ?? []).map((read) => (read.fold !== undefined || rowFold === undefined ? read : { ...read, fold: rowFold }));
    const positions = listField(rowType, cfg.series, "tableSeries", where, "series");
    // The positions a typed number writes (#1436), each read checked as it built above.
    const values = tableEditsOf(rowType, cfg, where);
    const spec = dataSpec(rowType, cfg as AnyRowConfig, {
        arm: "table",
        kind: (node, key, _hasChildren, value, above) => tableKind({
            ...(cells !== undefined ? { cells: cells.at(node, key, value, above) as PlanTableCellsInput<PlanAxisKindLiteral> } : {}),
            ...(cfg.fold !== undefined ? { fold: cfg.fold } : {}),
            ...(positions !== undefined ? { series: positions.at(node, key, value, above) as PlanElementsInput<PlanTableSeriesType, PlanAxisKindLiteral> } : {}),
            ...(cfg.split !== undefined ? { split: cfg.split } : {}),
            ...(cfg.format !== undefined ? { format: cfg.format } : {}),
            ...(cfg.emphasis !== undefined ? { emphasis: cfg.emphasis } : {}),
        }, aggregate),
        reads: [...cellReads, ...(positions?.reads ?? [])],
        values,
        // Its row derives its children's numbers by its aggregate: a tree's own values, or a step-down's (#1435).
        ...(hasInlineChildren ? { aggregate: tagOf(cfg.aggregate, "sum"), subtotalsOwn: true } : {}),
    });
    return seriesValue(rowType, cfg.keyType, spec, cfg) as PlanSeriesValue<K, PlanTableReads<UC, S, FO, A, CT, CU, CF, CS>>
        & PlanFoldsBrand<PlanReadsNormal<PlanFoldsOf<UC, FO> & PlanPositionsFolds<S>>>;
}

/**
 * A bucket series — one bucket row (the Planner surface) per entry.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the tiles imply (inferred from `events` / `markers`; `never` when erased)
 * @typeParam KT - The entries' key type
 * @typeParam FE - The collection its tiles read
 * @typeParam UE - What its tiles read
 * @typeParam UM - What its markers read
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @param rowType - The entry type
 * @param config - The reads and accessors ({@link PlanBucketsSeriesConfig})
 * @returns A series value, branded with its kind and what it reads
 */
export function createSeriesBuckets<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    FE extends string = string, UE = unknown, UM = unknown, CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    const VF extends PlanVariantField<R> = never, const VT extends PlanCaseTag<R, VF, KT> = never,
>(rowType: R, config: PlanBucketsSeriesConfig<R, K, KT, FE, UE, UM, CT, CU, CF, CS, VF, VT>): PlanSeriesValue<K, PlanReadsNormal<UE & UM & PlanChildrenReads<CT, CU, CF, CS>>> {
    const given = config as unknown as PlanBucketsSeriesConfig<EastType, PlanAxisKindLiteral, EastType>;
    const where = `Plan.series.buckets "${given.key}"`;
    const cfg = casedConfig(rowType, given, where);
    const edit = editRecipeOf(cfg.edit, "events", "{ at }", cfg.events, where);
    const events = elementField(rowType, cfg.events, "event", where, "events");
    if (events === undefined) throw new Error(`${where}: give its events — Plan.items(field, { at }, draw), or a function of the row`);
    const markers = elementField(rowType, cfg.markers, "marker", where, "markers");
    const spec = dataSpec(rowType, cfg as AnyRowConfig, {
        arm: "buckets",
        kind: (node, key, _hasChildren, value, above) => bucketsKind({
            ...(cfg.lanes !== undefined ? { lanes: callOfRow(cfg.lanes, [node, key], above) } : {}),
            events: events.at(node, key, value, above) as PlanElementsInput<PlanBucketEventType, PlanAxisKindLiteral>,
            ...(markers !== undefined ? { markers: markers.at(node, key, value, above) as PlanElementsInput<typeof PlanCellMarkerType, PlanAxisKindLiteral> } : {}),
        }),
        edit,
        reads: [...events.reads, ...(markers?.reads ?? [])],
    });
    return seriesValue(rowType, cfg.keyType, spec, cfg) as PlanSeriesValue<K, PlanReadsNormal<UE & UM & PlanChildrenReads<CT, CU, CF, CS>>>;
}

/**
 * A cards series — one cards row (Roster chips) per entry.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the chips imply (inferred from `chips`; `never` when erased)
 * @typeParam KT - The entries' key type
 * @typeParam FC - The collection its chips read
 * @typeParam UC - What its chips read
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @param rowType - The entry type
 * @param config - The reads and accessors ({@link PlanCardsSeriesConfig})
 * @returns A series value, branded with its kind and what it reads
 */
export function createSeriesCards<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    FC extends string = string, UC = unknown, CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    const VF extends PlanVariantField<R> = never, const VT extends PlanCaseTag<R, VF, KT> = never,
>(rowType: R, config: PlanCardsSeriesConfig<R, K, KT, FC, UC, CT, CU, CF, CS, VF, VT>): PlanSeriesValue<K, PlanReadsNormal<UC & PlanChildrenReads<CT, CU, CF, CS>>> {
    const given = config as unknown as PlanCardsSeriesConfig<EastType, PlanAxisKindLiteral, EastType>;
    const where = `Plan.series.cards "${given.key}"`;
    const cfg = casedConfig(rowType, given, where);
    const edit = editRecipeOf(cfg.edit, "chips", "{ from, to }", cfg.chips, where);
    const chips = elementField(rowType, cfg.chips, "chip", where, "chips");
    if (chips === undefined) throw new Error(`${where}: give its chips — Plan.items(field, { from, to }, draw), or a function of the row`);
    const spec = dataSpec(rowType, cfg as AnyRowConfig, {
        arm: "cards",
        kind: (node, key, _hasChildren, value, above) => cardsKind(chips.at(node, key, value, above) as PlanElementsInput<PlanChipType, PlanAxisKindLiteral>),
        edit,
        reads: chips.reads,
    });
    return seriesValue(rowType, cfg.keyType, spec, cfg) as PlanSeriesValue<K, PlanReadsNormal<UC & PlanChildrenReads<CT, CU, CF, CS>>>;
}

/**
 * An events series — one instant-mark row per entry.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the marks imply (inferred from `marks`; `never` when erased)
 * @typeParam KT - The entries' key type
 * @typeParam FM - The collection its marks read
 * @typeParam UM - What its marks read
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @param rowType - The entry type
 * @param config - The reads and accessors ({@link PlanEventsSeriesConfig})
 * @returns A series value, branded with its kind and what it reads
 */
export function createSeriesEvents<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    FM extends string = string, UM = unknown, CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    const VF extends PlanVariantField<R> = never, const VT extends PlanCaseTag<R, VF, KT> = never,
>(rowType: R, config: PlanEventsSeriesConfig<R, K, KT, FM, UM, CT, CU, CF, CS, VF, VT>): PlanSeriesValue<K, PlanReadsNormal<UM & PlanChildrenReads<CT, CU, CF, CS>>> {
    const given = config as unknown as PlanEventsSeriesConfig<EastType, PlanAxisKindLiteral, EastType>;
    const where = `Plan.series.events "${given.key}"`;
    const cfg = casedConfig(rowType, given, where);
    const edit = editRecipeOf(cfg.edit, "marks", "{ at }", cfg.marks, where);
    const marks = elementField(rowType, cfg.marks, "mark", where, "marks");
    if (marks === undefined) throw new Error(`${where}: give its marks — Plan.items(field, { at }, draw), or a function of the row`);
    const spec = dataSpec(rowType, cfg as AnyRowConfig, {
        arm: "events",
        kind: (node, key, _hasChildren, value, above) => eventsKind(marks.at(node, key, value, above) as PlanElementsInput<PlanEventMarkType, PlanAxisKindLiteral>),
        edit,
        reads: marks.reads,
    });
    return seriesValue(rowType, cfg.keyType, spec, cfg) as PlanSeriesValue<K, PlanReadsNormal<UM & PlanChildrenReads<CT, CU, CF, CS>>>;
}

/**
 * A chart series — one chart row per entry, its layers over the entry's own
 * values (`Plan.line` … `Plan.band` over `Plan.values`), or built from the
 * entry by a function. Its layers over values brand it with the axis kind
 * their keys ride; a Chart layer's face hides its x type, so a series whose
 * layers are all Chart layers constrains no axis at compile time — the
 * render-time diagnostic holds it to the axis like any row.
 *
 * @typeParam R - The entry type
 * @typeParam KT - The entries' key type
 * @typeParam K - The axis kind its layers' values ride
 * @typeParam L - Its `layers`, as written
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @param rowType - The entry type
 * @param config - The layers, accessors and shared axes ({@link PlanChartSeriesConfig})
 * @returns A series value, branded with its kind and what it reads
 */
export function createSeriesChart<
    R extends EastType, KT extends EastType = StringType, K extends PlanAxisKindLiteral = never,
    L extends readonly unknown[] = never, CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    const VF extends PlanVariantField<R> = never, const VT extends PlanCaseTag<R, VF, KT> = never,
>(rowType: R, config: PlanChartSeriesConfig<R, KT, K, L, CT, CU, CF, CS, VF, VT>): PlanSeriesValue<K, PlanReadsNormal<([L] extends [never] ? unknown : PlanIntersect<PlanUseReads<L[number]>>) & PlanChildrenReads<CT, CU, CF, CS>>> {
    const given = config as unknown as PlanChartSeriesConfig<EastType, EastType>;
    const where = `Plan.series.chart "${given.key}"`;
    const cfg = casedConfig(rowType, given, where);
    const layers = listField(rowType, cfg.layers, "layer", where, "layers");
    if (layers === undefined) throw new Error(`${where}: give its layers — Plan.line(Plan.values(field, draw)) and the like, or a function of the row`);
    const spec = dataSpec(rowType, cfg as AnyRowConfig, {
        arm: "chart",
        kind: (node, key, _hasChildren, value, above) => chartKind({
            layers: layers.at(node, key, value, above) as PlanChartLayerInput | PlanChartLayerInput[],
            ...(cfg.left !== undefined ? { left: cfg.left } : {}),
            ...(cfg.right !== undefined ? { right: cfg.right } : {}),
            ...(cfg.height !== undefined ? { height: cfg.height } : {}),
            ...(cfg.expandedHeight !== undefined ? { expandedHeight: cfg.expandedHeight } : {}),
            ...(cfg.expandable !== undefined ? { expandable: cfg.expandable } : {}),
            ...(cfg.grid !== undefined ? { grid: cfg.grid } : {}),
            ...(cfg.legend !== undefined ? { legend: cfg.legend } : {}),
            ...(cfg.tooltip !== undefined ? { tooltip: cfg.tooltip } : {}),
        }),
        ...(cfg.pinned !== undefined
            ? { pinned: (value: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>> | undefined) => East.value(callOfRow(cfg.pinned!, [value, key], above), BooleanType) }
            : {}),
        ...(cfg.swatches !== undefined ? { swatches: cfg.swatches } : {}),
        reads: layers.reads,
    });
    return seriesValue(rowType, cfg.keyType, spec, cfg) as PlanSeriesValue<K, PlanReadsNormal<([L] extends [never] ? unknown : PlanIntersect<PlanUseReads<L[number]>>) & PlanChildrenReads<CT, CU, CF, CS>>>;
}

/**
 * A group series — one group strip PER ENTRY, its members the entry's
 * children (#822). Collapsed, a strip rests as its summary heat strip —
 * explicit `summary` cells, or the renderer-derived `summaryAggregate` — and
 * its member count is derived.
 *
 * @remarks
 * Hierarchy comes from the data's nesting: a group's members are a `Dict` of
 * the entry (`Plan.children(field, [series…])`), so a flat source is grouped
 * in the dataflow, or reshaped inline into entries that hold their members.
 * The `by` form and the static `group(R, chrome, children)` form are gone —
 * see `Plan.series.section` for a fixed titled block.
 *
 * @typeParam R - The entry type
 * @typeParam K - The axis kind the summary cells imply
 * @typeParam KT - The entries' key type
 * @typeParam US - What its `summary` reads
 * @typeParam FO - How a bucket folds its summary cells
 * @typeParam A - Its `summaryAggregate`, as written
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @param rowType - The entry type
 * @param config - The strip's accessors and its members ({@link PlanGroupSeriesConfig})
 * @returns A series value, branded with its kind and what it reads
 * @throws {Error} When called with the removed `by` or static forms
 */
export function createSeriesGroup<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    US = unknown, FO extends PlanFoldLiteral | undefined = undefined, A extends PlanAggregateLiteral = never,
    CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    const VF extends PlanVariantField<R> = never, const VT extends PlanCaseTag<R, VF, KT> = never,
>(rowType: R, config: PlanGroupSeriesConfig<R, K, KT, US, FO, A, CT, CU, CF, CS, VF, VT>): PlanSeriesValue<K, PlanReadsNormal<US & PlanChildrenReads<CT, CU, CF, CS, A>>> {
    // The removed forms, named — a plain JS caller would otherwise meet an
    // unhelpful "label is not a function".
    if (arguments.length > 2 || "by" in (config as object)) {
        throw new Error(
            "Plan.series.group: the `by` and static `group(R, chrome, children)` forms are removed (#822) — a group " +
            "strip is now one per ENTRY with its members nested in the entry (`children`); reshape a flat source " +
            "with `groupToDicts` first, and use `Plan.series.section(R, { key, title }, [series…])` for a fixed block");
    }
    const given = config as unknown as PlanGroupSeriesConfig<EastType, PlanAxisKindLiteral, EastType>;
    const where = `Plan.series.group "${given.key}"`;
    const cfg = casedConfig(rowType, given, where);
    if (cfg.children === undefined) {
        throw new Error(`${where}: a group strip needs its members — declare \`children\``);
    }
    if (cfg.summary !== undefined && cfg.summaryAggregate !== undefined) {
        throw new Error(
            `${where}: give \`summary\` (explicit strip cells) OR \`summaryAggregate\` (cells derived from the ` +
            "members) — a collapsed strip shows one or the other");
    }
    const summary = consumerField(rowType, cfg.summary, "heat", where, "summary");
    // The strip's ONE summary (#824): the per-entry cells, the declared
    // aggregate, or a plain band.
    const declared = summary === undefined ? groupSummary(undefined, cfg.summaryAggregate, where) : undefined;
    const spec = dataSpec(rowType, cfg as AnyRowConfig, {
        arm: "group",
        kind: (node, key, _hasChildren, value, above) => groupKind(declared ?? East.value(
            variant("cells", East.value(summary!.at(node, key, value, above) as SubtypeExprOrValue<PlanHeatCellsType>, PlanHeatCellsType)),
            PlanGroupSummaryType)),
        reads: summary?.reads ?? [],
        // Its strip derives its members' numbers by its summaryAggregate (#1435).
        ...(cfg.summaryAggregate !== undefined ? { aggregate: tagOf(cfg.summaryAggregate, "mean") } : {}),
    });
    return seriesValue(rowType, cfg.keyType, spec, cfg) as PlanSeriesValue<K, PlanReadsNormal<US & PlanChildrenReads<CT, CU, CF, CS, A>>>;
}

/**
 * A section — a fixed titled block over series: one header row, the member
 * series' rows beneath it (#822). A section adds no path segment: its header's
 * id is `section { series, path }` at its parent's path, and its members' rows
 * keep their own.
 *
 * @remarks
 * It draws its own entries by its members, so it is keyed as they are: by the
 * `keyType` they declare — a variant, a struct, an Integer — and takes none of
 * its own. Members that declare one agree on it; one that declares none reads
 * no key, or reads the others'.
 *
 * @typeParam R - The entry type (the members' — they share the section's entries)
 * @typeParam K - The union of the members' axis kinds (inferred; `never` when all are erased)
 * @typeParam S - The members, as written
 * @param rowType - The entry type
 * @param config - The header ({@link PlanSectionSeriesConfig})
 * @param members - The member series, in order
 * @returns A series value, branded with its members' kinds and what they read
 * @throws {Error} When its members declare different key types, naming each with its type
 */
export function createSeriesSection<R extends EastType, K extends PlanAxisKindLiteral = never, S extends readonly unknown[] = PlanSeriesValue<K>[]>(
    rowType: R,
    config: PlanSectionSeriesConfig<K>,
    members: S & PlanSeriesValue<K>[],
): PlanSeriesValue<K, PlanSeriesListReads<S>> {
    const cfg = config as PlanSectionSeriesConfig<PlanAxisKindLiteral>;
    const spec = sectionSpec(cfg, members);
    return seriesValue(rowType, spec.keyType, spec, cfg) as PlanSeriesValue<K, PlanSeriesListReads<S>>;
}

/**
 * A views series — each entry gets one row per member series, adjacent and in
 * declared order; the entry's children follow its view rows, nested under the
 * first of them (#822). How one entity is shown several ways: a press's jobs,
 * utilisation and sheets as three rows side by side.
 *
 * @remarks
 * A member series' own `match` decides whether its row shows for an entry; a
 * member may not declare `children` (the views own the entry's children). A
 * view row's id is its member series' key and the entry's path, and a seek on
 * the entry lands on its first view row.
 *
 * The views' `children` are a step-down's series, or — a tree's field — more
 * of the views' own entries, each drawn as its members' rows, to any depth,
 * the views' `match` and `collapsed` at every level (#1219). A span member that
 * declares `rollup` rolls up the children nested under its row.
 *
 * @typeParam R - The entry type
 * @typeParam K - The union of the members' axis kinds (inferred; `never` when all are erased)
 * @typeParam KT - The entries' key type
 * @typeParam S - The members, as written
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam CU - One step-down's reads
 * @typeParam CF - The folds of its cells
 * @typeParam CS - Several step-downs' reads
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @param rowType - The entry type
 * @param config - Membership, collapse and children ({@link PlanViewsSeriesConfig})
 * @param members - The member series — one row each per entry, in order
 * @returns A series value, branded with its members' kinds and what it reads
 */
export function createSeriesViews<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    S extends readonly unknown[] = PlanSeriesValue<K>[], CT extends PlanTreeField<R> = never, CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    const VF extends PlanVariantField<R> = never, const VT extends PlanCaseTag<R, VF, KT> = never,
>(
    rowType: R,
    config: PlanViewsSeriesConfig<R, KT, CT, CU, CF, CS, VF, VT>,
    members: S & PlanSeriesValue<K>[],
): PlanSeriesValue<K, PlanReadsNormal<PlanIntersect<PlanReadsOfSeries<S[number]>> & PlanChildrenReads<CT, CU, CF, CS>>> {
    const given = config as unknown as PlanViewsSeriesConfig<EastType, EastType>;
    const cfg = casedConfig(rowType, given, `Plan.series.views "${given.key}"`);
    const spec = viewsSpec(rowType, cfg, members);
    return seriesValue(rowType, cfg.keyType, spec, cfg) as PlanSeriesValue<K, PlanReadsNormal<PlanIntersect<PlanReadsOfSeries<S[number]>> & PlanChildrenReads<CT, CU, CF, CS>>>;
}

/** What a resources series, and a kinds case, is told of a `label` that is no function of the row. */
const LANDING_LABEL = "`label` is the resource's name in the gutter, a function of the row — label: (row) => row.name";

/**
 * A resources series (#1541, U1): the rows the Plan's event kinds land on —
 * the record's own rows, each a resource. One landing row per entry, labelled
 * by `label`; an event kind whose `resource.of` names this series' `key` lands
 * each of its events on the row whose key its field holds, and a row is drawn
 * for each further way the kinds landing there draw. The entry's `series`
 * follow, beneath it; `children` makes a tree of them, each a resource in
 * turn, its bands rolling up the events beneath it.
 *
 * @remarks
 * It is what `Schedule.resources` was on a Plan: a resource kind's `label`,
 * `sub` and `value` are the series', its `measures` the series' `series`, its
 * `parent` a tree (`children`), and its `group` a `Plan.series.group` whose
 * children are this series. Its rows are read as every other series' are —
 * whole, or a page at a time through the record's indexes — and edited the
 * same way: a gesture on one of its series' rows writes that row's entry,
 * through the Plan's `record`.
 *
 * Given a `summary` or a `summaryAggregate` (#1827), each resource's own row
 * is a group's row over the rows beneath it — its strip read as a group's is —
 * on which no event lands directly: every kind naming the series names a
 * `child` too, landing on the rows beneath. The page needs no group around the
 * resource to draw its strip.
 *
 * @typeParam R - The entry type
 * @typeParam K - The union of its series' axis kinds (inferred; `never` when all are erased)
 * @typeParam KT - The entries' key type: what an event's resource field holds
 * @typeParam S - Its series, as written
 * @typeParam CT - A tree's field, as `children` names it
 * @typeParam VF - The variant field of the rows its `case` names
 * @typeParam VT - The case of that field it draws
 * @typeParam CU - One step-down's reads, as `children` gives it
 * @typeParam CF - The folds of its cells, by collection
 * @typeParam CS - Several step-downs' reads, in order
 * @typeParam KS - The axis kind its `summary` cells ride
 * @typeParam US - What its `summary` reads
 * @typeParam FO - How a bucket folds its summary cells
 * @typeParam A - Its `summaryAggregate`, as written
 * @param rowType - The entry type
 * @param config - Its name, gutter, lanes, series, summary, and its tree or step-downs ({@link PlanResourcesSeriesConfig})
 * @returns A series value, branded with its series' and its summary's kinds and what they and its children read
 * @throws {Error} Naming the option: a series that is no row over the resource's own row, a `children` that is
 *   neither a Dict field of its rows holding more of them nor `Plan.children(field, [series…])` step-downs, and a
 *   `summary` beside a `summaryAggregate`, beside `lanes`, `sub`, `stacked`, `id`, `expand` or a tree, on a row not
 *   drawn, or over no rows beneath it
 */
export function createSeriesResources<
    R extends EastType, K extends PlanAxisKindLiteral = never, KT extends EastType = StringType,
    const S extends readonly unknown[] = never, CT extends PlanTreeField<R> = never,
    const VF extends PlanVariantField<R> = never, const VT extends PlanCaseTag<R, VF, KT> = never,
    CU = unknown, CF = unknown, CS extends readonly unknown[] = never,
    KS extends PlanAxisKindLiteral = never, US = unknown, FO extends PlanFoldLiteral | undefined = undefined, A extends PlanAggregateLiteral = never,
>(
    rowType: R,
    config: PlanResourcesSeriesConfig<R, KT, CT, VF, VT, CU, CF, CS, KS, US, FO, A> & { readonly series?: S & readonly PlanSeriesValue<K>[] } & PlanSummaryRow,
): PlanSeriesValue<K | KS, PlanReadsNormal<([S] extends [never] ? unknown : PlanIntersect<PlanReadsOfSeries<S[number]>>) & US & PlanChildrenReads<CT, CU, CF, CS, A>>> {
    const given = config as unknown as AnyLandingConfig & { readonly series?: readonly PlanSeriesValue<PlanAxisKindLiteral>[] };
    const cfg = casedConfig(rowType, given, `Plan.series.resources "${given.key}"`);
    const spec = landingSpec(rowType, cfg, cfg.series ?? []);
    return seriesValue(rowType, cfg.keyType, spec, cfg) as PlanSeriesValue<K | KS, PlanReadsNormal<([S] extends [never] ? unknown : PlanIntersect<PlanReadsOfSeries<S[number]>>) & US & PlanChildrenReads<CT, CU, CF, CS, A>>>;
}

/**
 * A kinds block (#1541, U2): each case of a variant field of the rows a
 * resources series, one block in the source's order — each entry drawn by the
 * case its field holds, the event kinds whose `resource.of` names that case
 * landing on it. A case not drawn says `false`, its entries left out; the
 * cases are exhaustive, so a case the variant gains fails to compile until it
 * is listed.
 *
 * @remarks
 * Each case's key is its name unless it gives `key`, unique across the series
 * tree as every series' is: `resource.of`, `hidden` and the Series tab name a
 * case by it. Every accessor of a case is handed the case's value after the
 * row and its key, and the path above the entry after that (#1831,
 * {@link PlanAccessor}): `(row, key, value, above)`. A case's `match` narrows
 * its entries further, by that value. A case's `summary` or `summaryAggregate`
 * draws its resources' own rows as a resources series' does (#1827): a group's
 * row each, on which no event lands directly.
 *
 * @typeParam R - The entry type
 * @typeParam F - The variant field
 * @typeParam KT - The entries' key type
 * @typeParam C - The cases, as written
 * @param rowType - The entry type
 * @param field - The variant field of the rows whose cases are the kinds
 * @param cases - A resources series' config per case ({@link PlanKindsCase}), or `false`
 * @returns A series value
 * @throws {Error} Naming the field or the case: no variant field of the rows, a case missing or one the variant lacks,
 *   no case drawn, cases of other key types, a case with no `label`, and what a resources series refuses
 */
export function createSeriesKinds<
    R extends EastType, F extends PlanVariantField<R>, KT extends EastType = StringType,
    const C extends PlanKindsCases<R, KT, F> = PlanKindsCases<R, KT, F>,
>(rowType: R, field: F, cases: C & { readonly [T in Exclude<keyof C, keyof PlanVariantCases<R, F>>]: never }): PlanSeriesValue {
    const where = `Plan.series.kinds "${field}"`;
    const variantCases = variantCasesOf(rowType, field);
    if (variantCases === undefined) {
        throw new Error(`${where}: "${field}" is no variant field of its rows — name the variant field whose cases are the kinds of row`);
    }
    const tags = Object.keys(variantCases);
    const given = cases as unknown as Readonly<Record<string, PlanKindsCase<EastType, EastType, EastType> | false>>;
    for (const name of Object.keys(given)) {
        if (!tags.includes(name)) throw new Error(`${where}: "${name}" is no case of "${field}" (${tags.join(", ")})`);
    }
    const missing = tags.filter((t) => given[t] === undefined);
    if (missing.length > 0) {
        throw new Error(`${where}: every case of "${field}" is listed — a resources series, or false for one not drawn — and ${missing.map((t) => `"${t}"`).join(", ")} ${missing.length === 1 ? "is" : "are"} not`);
    }
    const drawn = tags.filter((t) => given[t] !== false);
    if (drawn.length === 0) throw new Error(`${where}: every case of "${field}" says false — draw at least one`);
    const keyTypes = drawn.map((t) => (given[t] as PlanKindsCase<EastType, EastType, EastType>).keyType).filter((k): k is EastType => k !== undefined);
    const keyType = keyTypes[0];
    if (keyType !== undefined && keyTypes.some((k) => !isTypeEqual(k, keyType))) {
        throw new Error(`${where}: its cases read one collection's entries, keyed by one type — and they give keyType ${keyTypes.map((k) => printTypeSummary(k)).join(" and ")}`);
    }
    const built = drawn.map((tag) => {
        const c = given[tag] as PlanKindsCase<EastType, EastType, EastType>;
        if (c.row !== undefined && c.row !== false) {
            throw new Error(`${where}: case "${tag}": row is false — its own row not drawn, its series and children at its level — or left out`);
        }
        // A case names its resources — unless its own row is not drawn, which reads no name.
        if (c.row !== false && typeof c.label !== "function") throw new Error(`${where}: case "${tag}": ${LANDING_LABEL}`);
        type Acc<T extends EastType> = PlanCaseAccessor<EastType, T, EastType, EastType> | undefined;
        // A case's accessor over the row and its key: the case's value read off the row as the accessor receives it — its
        // node, where the rows nest more of themselves — and handed after them, then the path above the entry where it
        // takes it (#1831).
        const over = <T extends EastType>(fn: Acc<T>) => fn === undefined ? undefined
            : overCase(fn as CaseFn, field, tag) as (row: ExprType<EastType>, key: ExprType<EastType>, above: ExprType<ArrayType<StringType>>) => SubtypeExprOrValue<T>;
        const cfg: AnyLandingConfig = {
            key: c.key ?? tag,
            title: c.title,
            ...(c.subtitle !== undefined ? { subtitle: c.subtitle } : {}),
            ...(c.icon !== undefined ? { icon: c.icon } : {}),
            ...(keyType !== undefined ? { keyType } : {}),
            // The entries holding the case, and of them those its own `match` takes.
            match: caseMatch(field, tag, c.match as CaseFn | undefined),
            label: over(c.label) ?? (() => ""),
            ...(c.id !== undefined ? { id: c.id } : {}),
            ...(c.stacked !== undefined ? { stacked: c.stacked } : {}),
            ...(c.sub !== undefined ? { sub: over(c.sub)! } : {}),
            ...(c.value !== undefined ? { value: over(c.value)! } : {}),
            ...(c.status !== undefined ? { status: over(c.status)! } : {}),
            ...(c.expand !== undefined ? { expand: over(c.expand)! } : {}),
            ...(c.lanes !== undefined ? { lanes: over(c.lanes)! } : {}),
            ...(c.children !== undefined ? { children: c.children } : {}),
            ...(c.row === false ? { row: false as const } : {}),
            ...(c.rollup !== undefined ? { rollup: c.rollup } : {}),
            // Its own row's strip (#1827): a function of the row handed the case's value, or a read of the row's own values.
            ...(c.summary !== undefined ? { summary: typeof c.summary === "function" ? over(c.summary as never) : c.summary } : {}),
            ...(c.summaryAggregate !== undefined ? { summaryAggregate: c.summaryAggregate } : {}),
            ...(c.collapsed !== undefined ? { collapsed: typeof c.collapsed === "boolean" ? c.collapsed : over(c.collapsed)! } : {}),
            [CASE_SOURCE]: { kind: "field", tag, type: entryFieldsOf(rowType)![field]! },
        } as AnyLandingConfig;
        return { tag, spec: landingSpec(rowType, cfg, c.series ?? []) };
    });
    const spec = kindsSpec(field, built);
    return seriesValue(rowType, keyType, spec, { key: spec.key, title: spec.title });
}

/**
 * Hand-built rows riding beside the data-driven series (a pinned KPI chart, a
 * shutdown written out once) — the kind factories' streams, named by this
 * series and placed as its block.
 *
 * @remarks
 * A hand-built row's id is this series' key and the factory `key`s that lead to
 * it (`Plan.ref("works", "shutdown", "elec")`); keys must be unique among a
 * row's siblings, or two rows share an id and the renderer draws the second as
 * a diagnostic.
 *
 * @typeParam R - The entry type (pins the series against its siblings)
 * @typeParam K - The union of the rows' axis kinds (inferred from the kind-factory results; `never` when erased)
 * @param rowType - The entry type
 * @param identity - How the library lists this block ({@link PlanSeriesIdentity})
 * @param rows - The hand-built rows (kind-factory results)
 * @returns A series value, branded with the rows' kinds
 */
export function createSeriesRows<R extends EastType, K extends PlanAxisKindLiteral = never>(
    rowType: R,
    identity: PlanSeriesIdentity,
    rows: PlanRowsInput<K>,
): PlanSeriesValue<K> {
    const spec = rowsSpec(identity, normalizeRows(rows));
    return seriesValue(rowType, undefined, spec, identity) as PlanSeriesValue<K>;
}

// ============================================================================
// Parent-keyed flat-node tree (`Plan.series.tree`)
// ============================================================================

/** What an Option holds; `never` for a type that is no Option. */
type PlanOptionOf<T> = T extends VariantType<infer C>
    ? (PlanIsOption<C> extends true ? (C["some" & keyof C] extends EastType ? C["some" & keyof C] : never) : never)
    : never;

/**
 * An Option field of a tree's node row: what {@link Plan.series.tree}'s
 * `parent` names — a node's parent's id, `none` for a root. The type it holds
 * an Option of is the type of the tree's node ids ({@link PlanTreeIdType}).
 *
 * @typeParam R - The node entry type
 */
export type PlanTreeParentField<R extends EastType> = {
    [F in keyof PlanEntryFields<R> & string]: [PlanOptionOf<PlanEntryFields<R>[F]>] extends [never] ? never : F
}[keyof PlanEntryFields<R> & string];

/**
 * The type of a tree's node ids: what its `parent` field holds an Option of —
 * a String, or any type a Dict is keyed by (an Integer, a variant, a struct).
 *
 * @typeParam R - The node entry type
 * @typeParam P - The `parent` field
 */
export type PlanTreeIdType<R extends EastType, P extends string> =
    P extends keyof PlanEntryFields<R> ? PlanOptionOf<PlanEntryFields<R>[P]> : never;

/**
 * An expression or literal value of any immutable East type — what a
 * {@link Plan.series.tree} `step` projection returns for one case of a variant
 * node id.
 */
export type PlanTreeStepReturn = Expr<ImmutableType> | string | bigint | number | boolean | null | Date | Uint8Array;

/**
 * Per-case step projection for a {@link Plan.series.tree} whose node ids are a
 * variant (`I`): each case given either projects its payload to the step value
 * that rows of that case contribute to `rowPath` (any immutable East type —
 * what an event's `resource` or `child` field holds), or `false` to skip a
 * synthetic branch node from `rowPath`. Any case omitted steps by the node id
 * itself (`I`).
 *
 * @typeParam I - The tree's node id type (`parent` unwrapped)
 */
export type PlanTreeStepConfig<I extends EastType> =
    I extends VariantType<infer C>
        ? (PlanIsOption<C> extends true ? never : {
            readonly [K in keyof C]?: ((value: ExprType<C[K] & EastType>) => PlanTreeStepReturn) | false;
        })
        : never;

/**
 * Config for {@link Plan.series.tree} — a parent-keyed flat-node deep tree over
 * a paged record (or composite record), where each node is a top-level entry
 * linked to its parent by a `parent` field holding an Option of the parent's
 * id, and children are loaded lazily one open parent lane at a time.
 *
 * @remarks
 * A node's id is of any type a Dict is keyed by — a String, an Integer, a
 * variant, a struct: the type its `parent` field holds an Option of. `id`
 * gives a node's own, `path` its ancestors', each `hierarchy` field an
 * ancestor's and `eventAncestors` an event's, all of that one type. A record
 * keyed by its nodes' ids names each by its key, `id: (_node, key) => key`.
 *
 * By default, each node's `rowPath` holds its `path` steps (so event kinds land
 * by the node id type `I`). When node ids are a variant, `step` projects each
 * case's payload to the typed step value its rows land by (or `false` to skip a
 * synthetic branch node), with omitted cases stepping by `I` itself. Otherwise
 * `rowPath` may return an array of any immutable step type `RS`.
 *
 * Read a page at a time, the tree reads its nodes through indexes of their
 * record, each listed in `Data.bindPaged(record, { indexes })`. Its
 * `parentIndex`, and each index its `hierarchy` and `facets` name, is declared
 * on the rows' own fields (`index.on([…])`), which is how a lane is sought by
 * its leading fields. Its `idIndex` files each node under its id:
 * `index.on([field])` over the field holding it, or — for a record keyed by
 * its nodes' ids, whose rows hold no such field — an index whose key is the
 * id, `index.key(East.function([Key, Node], Key, (_$, key) => key))`.
 *
 * @typeParam R - The node entry type (a `StructType`)
 * @typeParam KT - The record's primary key type (`StringType` by default; pass a `VariantType` for composite records)
 * @typeParam I - The type of its node ids: what its `parent` field holds an Option of (`StringType` by default)
 * @typeParam RS - The element type of `rowPath` when supplied (`ImmutableType`, `StringType` by default)
 */
export interface PlanTreeSeriesConfig<
    R extends EastType,
    KT extends EastType = StringType,
    I extends EastType = StringType,
    RS extends ImmutableType = StringType,
> extends PlanSeriesIdentity {
    /** East type of the record's primary keys (`StringType` by default; pass a `VariantType` for composite keys). */
    readonly keyType?: KT;
    /** Logical node ID accessor (decoupled from composite `Variant` record keys): of the type `parent` holds an Option of. */
    readonly id: PlanAccessor<R, I, KT>;
    /** Field on `R` holding the parent node's ID, an Option of the node ids' type (`none` for top-level roots). */
    readonly parent: string;
    /** Field on `R` ordering siblings within each parent lane (scalar: `String`, `Integer`, or `Float`). */
    readonly order: string;
    /** Field on `R` holding the integer depth level (`0` for roots, `1` for children, …). */
    readonly level: string;
    /** Logical ancestor `nodeId` chain from root down to this node (inclusive), for `jumpToPath` and pinned ancestors. */
    readonly path: PlanAccessor<R, ArrayType<I>, KT>;
    /**
     * Optional canvas row `id.path` accessor returning an array of any immutable step type `RS` (defaults to `path` of
     * `I`, each step printed via `keyText`). Exclusive with `step`. Supply when an intermediate synthetic branch node
     * sits between a resource and its `landingChildren` rows, or when all landing steps share a single derived type `RS`.
     */
    readonly rowPath?: PlanAccessor<R, ArrayType<RS>, KT>;
    /**
     * Optional per-case step projection when the tree's node ids `I` are a variant (exclusive with `rowPath`). Each case
     * either projects its payload to the immutable step value its rows contribute to `rowPath` — which landing event
     * kinds' `resource` and `child` fields are checked against — or `false` to skip a synthetic branch node. Any omitted
     * case steps by the node id itself (`I`). Projected steps must remain unique among sibling rows under the same parent
     * so two cases do not collide in `rowPath`.
     */
    readonly step?: PlanTreeStepConfig<I>;
    /** Whether this node can expand to open a child `TreeLane`. */
    readonly hasChildren: PlanAccessor<R, BooleanType, KT>;
    /** Optional unfiltered single-source child count hint (`none` when cross-source or unknown). */
    readonly childCount?: PlanAccessor<R, OptionType<IntegerType>, KT>;
    /** Name of the `(parent, order)` index on the rows record, declared on those fields: `index.on([parent, order])` (defaults to `"by_parent"`). */
    readonly parentIndex?: string;
    /**
     * Name of the index of the rows record a node is looked up by its id through (defaults to `"by_id"`): one keyed by
     * the node ids themselves — `index.on([field])` over the field holding each node's id, or `index.key(…)` giving it,
     * as a record keyed by its nodes' ids declares — or one declared on several fields of the row, led by that field.
     */
    readonly idIndex?: string;
    /** Ancestor hierarchy fields driving deep-filter index selection and ancestor-spine pruning: each a node id, or an Option of one. */
    readonly hierarchy?: readonly PlanTreeHierarchyLevelConfig[];
    /** Top-down facet filters backed by `(parent, field, order)` indexes. */
    readonly facets?: readonly PlanTreeFacetConfig[];
    /** Logical resource → child landing relationships when event kinds use `child` over flat tree nodes. */
    readonly landingChildren?: readonly PlanTreeLandingChildConfig[];
    /**
     * Deterministic event-to-ancestor-nodeIds resolvers keyed by event slot (`Fn(EventRow) -> Array<Id>`, `Id` the node
     * ids' type: `Array<String>` over String ids), enabling 1-RTT batched ancestor fetch on Event-ID `jumpToPath`.
     */
    readonly eventAncestors?: Readonly<Record<string, ExprType<EastType>>>;
    /** Page window size (entries) per open parent lane (defaults to `50`). */
    readonly lanePageSize?: number;
}

/** Valid scalar types for a tree sibling sort field. */
const TREE_ORDER_TYPES = new Set(["String", "Integer", "Float"]);

/** Build spec of a `Plan.series.tree`. */
function treeSpec(
    rowType: EastType,
    cfg: PlanTreeSeriesConfig<EastType, EastType, EastType, ImmutableType>,
    members: readonly PlanSeriesValue<PlanAxisKindLiteral>[],
): PlanSeriesSpec {
    const where = `Plan.series.tree "${cfg.key}"`;
    if (members.length === 0) {
        throw new Error(`${where}: list at least one member series rendering tree nodes`);
    }
    const fields = entryFieldsOf(rowType);
    if (fields === undefined) {
        throw new Error(`${where}: row type must be a StructType (got ${printTypeSummary(rowType)})`);
    }
    // A node's id is of any type a Dict is keyed by: the type its `parent` field holds an Option of.
    const parentType = typeof cfg.parent === "string" && Object.hasOwn(fields, cfg.parent) ? fields[cfg.parent] : undefined;
    const idType = parentType === undefined ? undefined : optionOf(parentType);
    if (idType === undefined) {
        throw new Error(`${where}: \`parent\` field "${cfg.parent}" must be an Option of the node ids' type on the node row — ` +
            `OptionType(StringType), or an Option of any type a Dict is keyed by — and ` +
            (parentType === undefined ? "the row has no such field" : `it is ${typeText(parentType)}`));
    }
    if (!isImmutableType(idType)) {
        throw new Error(`${where}: \`parent\` field "${cfg.parent}" is ${typeText(parentType!)}, which no Dict is keyed by — a node's id is a ` +
            "String, or any other immutable type: an Integer, a variant, a struct");
    }
    const orderType = fields[cfg.order];
    if (orderType === undefined || !TREE_ORDER_TYPES.has((orderType as { type: string }).type)) {
        throw new Error(`${where}: \`order\` field "${cfg.order}" must be a scalar String, Integer, or Float field on the node row`);
    }
    const levelType = fields[cfg.level];
    if (levelType === undefined || !isTypeEqual(levelType, IntegerType)) {
        throw new Error(`${where}: \`level\` field "${cfg.level}" must be IntegerType on the node row`);
    }
    const hierarchy = cfg.hierarchy ?? [];
    for (const h of hierarchy) {
        // An ancestor's key: a node id, or an Option of one.
        const ft = fields[h.field];
        if (ft === undefined || (!isTypeEqual(ft, idType) && !isTypeEqual(ft, OptionType(idType)))) {
            throw new Error(isTypeEqual(idType, StringType)
                ? `${where}: hierarchy field "${h.field}" must be StringType or OptionType(StringType) on the node row`
                : `${where}: hierarchy field "${h.field}" must hold a node id on the node row — ${typeText(idType)}, the type its \`parent\` field ` +
                    `"${cfg.parent}" holds an Option of, or an Option of it`);
        }
        if (!Number.isInteger(h.level) || h.level < 0) {
            throw new Error(`${where}: hierarchy level for "${h.field}" must be a non-negative integer (got ${h.level})`);
        }
    }
    const facets = cfg.facets ?? [];
    for (const f of facets) {
        const ft = fields[f.field];
        if (ft === undefined || (!isTypeEqual(ft, StringType) && !isTypeEqual(ft, OptionType(StringType)) && !isTypeEqual(ft, SetType(StringType)))) {
            throw new Error(`${where}: facet field "${f.field}" must be StringType, OptionType(StringType), or SetType(StringType) on the node row`);
        }
        if (typeof f.index !== "string" || f.index.length === 0) {
            throw new Error(`${where}: facet "${f.field}" must name a non-empty record index`);
        }
    }
    const landingChildren = cfg.landingChildren ?? [];
    for (const link of landingChildren) {
        if (link.resourceDepth !== undefined && (!Number.isInteger(link.resourceDepth) || link.resourceDepth < 1)) {
            throw new Error(
                `${where}: landingChildren "${link.resource}" → "${link.child}" \`resourceDepth\` must be a positive integer (got ${link.resourceDepth})`,
            );
        }
    }
    if (cfg.step !== undefined && cfg.rowPath !== undefined) {
        throw new Error(`${where}: give \`step\` OR \`rowPath\`, not both — \`step\` projects each case of the node id variant into rowPath`);
    }
    const lanePageSize = cfg.lanePageSize ?? PLAN_TREE_LANE_PAGE_SIZE;
    if (!Number.isInteger(lanePageSize) || lanePageSize < 1) {
        throw new Error(`${where}: \`lanePageSize\` must be a positive integer (got ${lanePageSize})`);
    }
    const memberSpecs = members.map((m, i) => {
        const spec = nestedSpec(m, `${where}[${i}]`);
        if (spec.arm === "tree") {
            throw new Error(`${where}: nested Plan.series.tree "${spec.key}" is not allowed inside another Plan.series.tree`);
        }
        return spec;
    });
    const keyed = memberSpecs.filter((m) => m.keyType !== undefined);
    const keyType = cfg.keyType ?? keyed[0]?.keyType;
    if (keyType !== undefined && keyed.some((m) => !isTypeEqual(m.keyType!, keyType))) {
        throw new Error(`${where}: its members read one record's entries, keyed by one type — and they disagree on \`keyType\``);
    }

    const emptyAbove = East.value([], PathType);
    // A node's id travels as its text (`keyText`): a String id is its own — so a tree over String ids builds what it built
    // before ids were of any type — and any other is East's print of it, which the renderer reads back at the ids' type.
    const textIds = isTypeEqual(idType, StringType);
    const idText = keyText(idType);
    /** What an accessor gives, at the type the tree's ids make it: refused in the tree's words where it gives another. */
    const idsOf = <T extends EastType>(option: "id" | "path", given: unknown, type: T, holds: string): ExprType<T> => {
        try {
            return East.value(given as SubtypeExprOrValue<T>, type);
        } catch (err) {
            const reason = err instanceof Error ? err.message : String(err);
            throw new Error(`${where}: \`${option}\` must give ${holds} — ${typeText(idType)}, the type its \`parent\` field "${cfg.parent}" ` +
                `holds an Option of (${reason})`);
        }
    };
    const idOf = (row: ExprType<EastType>, key: ExprType<EastType>): ExprType<StringType> =>
        idText(idsOf("id", cfg.id(row, key, emptyAbove), idType, "a node's id"));
    const parentOf = (row: ExprType<EastType>): ExprType<OptionType<StringType>> => {
        const held = (row as unknown as Record<string, ExprType<OptionType<EastType>>>)[cfg.parent]!;
        if (textIds) return held as unknown as ExprType<OptionType<StringType>>;
        return held.match({
            none: () => East.value(none, OptionType(StringType)),
            some: (_$, id) => East.value(some(idText(id)), OptionType(StringType)),
        });
    };
    const pathOf = (row: ExprType<EastType>, key: ExprType<EastType>): ExprType<ArrayType<StringType>> => {
        const ids = idsOf("path", cfg.path(row, key, emptyAbove), ArrayType(idType), "a node's ancestors' ids, from its root down to its own");
        return textIds ? ids as unknown as ExprType<ArrayType<StringType>> : ids.map((_$, id) => idText(id));
    };

    // Resolve `step` or typed `rowPath` up front so step types are determined once before building any IR body.
    let rowStepType: EastType = idType;
    let stepTypes: Map<string, EastType | false> | undefined;
    let projectPath: ExprType<FunctionType<[ArrayType<EastType>], ArrayType<StringType>>> | undefined;
    let rowPathFn: ExprType<FunctionType<[EastType, EastType], ArrayType<StringType>>> | undefined;

    if (cfg.step !== undefined) {
        const idVariant = idType.type === "Variant" && optionOf(idType) === undefined
            ? (idType.cases as Readonly<Record<string, EastType>>)
            : undefined;
        if (idVariant === undefined) {
            throw new Error(
                `${where}: \`step\` projects cases of a variant node id — and this tree's node ids are ${typeText(idType)} ` +
                `(the type its \`parent\` field "${cfg.parent}" holds an Option of)`,
            );
        }
        const stepGiven = cfg.step as Readonly<Record<string, unknown>>;
        for (const tag of Object.keys(stepGiven)) {
            if (stepGiven[tag] === undefined) continue;
            if (!Object.hasOwn(idVariant, tag)) {
                throw new Error(`${where}: \`step\` names "${tag}", which is no case of the node id variant (${Object.keys(idVariant).join(", ")})`);
            }
            const rule = stepGiven[tag];
            if (rule !== false && typeof rule !== "function") {
                throw new Error(`${where}: \`step.${tag}\` must be a projection function \`(value) => expr\` or \`false\` to skip the node from rowPath`);
            }
        }
        const cases = Object.keys(idVariant);
        const types = new Map<string, EastType | false>();
        const stepFns = new Map<string, ExprType<FunctionType<[EastType], StringType>>>();
        let hasSkipped = false;
        let keptCount = 0;
        for (const tag of cases) {
            const rule = stepGiven[tag];
            if (rule === false) {
                types.set(tag, false);
                hasSkipped = true;
                continue;
            }
            keptCount += 1;
            if (typeof rule === "function") {
                const payloadType = idVariant[tag]!;
                let projectedType: EastType | undefined;
                const fn = East.function([payloadType], StringType, (_$, payload) => {
                    const expr = East.value((rule as (v: ExprType<EastType>) => unknown)(payload) as never);
                    const t = Expr.type(expr as unknown as Expr) as EastType;
                    if (!isImmutableType(t)) {
                        throw new Error(`${where}: \`step.${tag}\` must return an immutable East type (a String, Integer, variant, struct, …) — got ${typeText(t)}`);
                    }
                    projectedType = t;
                    return keyText(t)(expr as ExprType<EastType>);
                }) as unknown as ExprType<FunctionType<[EastType], StringType>>;
                types.set(tag, projectedType!);
                stepFns.set(tag, fn);
            } else {
                types.set(tag, idType);
            }
        }
        if (keptCount === 0) {
            throw new Error(`${where}: \`step\` skips every case of the node id variant — at least one case must contribute a step`);
        }
        stepTypes = types;
        projectPath = East.function([ArrayType(idType)], PathType, ($, ids) => {
            if (!hasSkipped) {
                return ids.map((_$2, id) => {
                    const handlers: Record<string, ($3: BlockBuilder<EastType>, payload: ExprType<EastType>) => ExprType<StringType>> = {};
                    for (const tag of cases) {
                        const fn = stepFns.get(tag);
                        handlers[tag] = fn !== undefined
                            ? (_$3, payload) => fn(payload)
                            : () => idText(id);
                    }
                    return (id as unknown as { match: (h: typeof handlers) => ExprType<StringType> }).match(handlers);
                });
            }
            const out = $.let([], PathType);
            $.for(ids, ($2, id) => {
                const handlers: Record<string, ($3: BlockBuilder<NullType>, payload: ExprType<EastType>) => void> = {};
                for (const tag of cases) {
                    if (types.get(tag) === false) {
                        handlers[tag] = () => {};
                    } else {
                        const fn = stepFns.get(tag);
                        handlers[tag] = fn !== undefined
                            ? ($3, payload) => { $3(out.pushLast(fn(payload))); }
                            : ($3) => { $3(out.pushLast(idText(id))); };
                    }
                }
                $2.match(id as never, handlers as never);
            });
            return out;
        }) as unknown as ExprType<FunctionType<[ArrayType<EastType>], ArrayType<StringType>>>;
    } else if (cfg.rowPath !== undefined) {
        const compiled = East.function([rowType, keyType ?? StringType], PathType, (_$, node, key) => {
            const raw = cfg.rowPath!(node, key, emptyAbove);
            if (Array.isArray(raw) && raw.length === 0) {
                rowStepType = StringType;
                return East.value([], PathType);
            }
            const expr = East.value(raw as never);
            const t = Expr.type(expr as unknown as Expr) as EastType;
            if (t.type !== "Array" || !isImmutableType(t.value as EastType)) {
                throw new Error(
                    `${where}: \`rowPath\` must return an Array of an immutable East type (Array<String>, Array<Integer>, Array<Variant>, …) — got ${typeText(t)}`,
                );
            }
            rowStepType = t.value as EastType;
            return isTypeEqual(rowStepType, StringType)
                ? expr as unknown as ExprType<ArrayType<StringType>>
                : (expr as unknown as ExprType<ArrayType<EastType>>).map((_$2, s) => keyText(rowStepType)(s));
        }) as unknown as ExprType<FunctionType<[EastType, EastType], ArrayType<StringType>>>;
        // Reuse the compiled function whenever `keyType` is known; when omitted, `data`'s primary key may differ from String.
        if (keyType !== undefined) rowPathFn = compiled;
    }

    const rowPathOf = (row: ExprType<EastType>, key: ExprType<EastType>): ExprType<ArrayType<StringType>> => {
        if (projectPath !== undefined) {
            const ids = idsOf("path", cfg.path(row, key, emptyAbove), ArrayType(idType), "a node's ancestors' ids, from its root down to its own");
            return projectPath(ids);
        }
        if (rowPathFn !== undefined) return rowPathFn(row, key);
        if (cfg.rowPath !== undefined) {
            const raw = cfg.rowPath(row, key, emptyAbove);
            if (Array.isArray(raw) && raw.length === 0) return East.value([], PathType);
            const expr = East.value(raw as never);
            return isTypeEqual(rowStepType, StringType)
                ? expr as unknown as ExprType<ArrayType<StringType>>
                : (expr as unknown as ExprType<ArrayType<EastType>>).map((_$, s) => keyText(rowStepType)(s));
        }
        return pathOf(row, key);
    };
    const hasChildrenOf = (row: ExprType<EastType>, key: ExprType<EastType>): ExprType<BooleanType> =>
        East.value(cfg.hasChildren(row, key, emptyAbove), BooleanType);
    const childCountOf = cfg.childCount === undefined
        ? undefined
        : (row: ExprType<EastType>, key: ExprType<EastType>): ExprType<OptionType<IntegerType>> =>
            East.value(cfg.childCount!(row, key, emptyAbove), OptionType(IntegerType));

    const memberEmitters = new ByType<EmitFn>();
    const memberEmitter = (collection: EastType, at: string): EmitFn => memberEmitters.get(collection, () => {
        const emits = memberSpecs.map((m) => m.emitter(collection, `${at} › ${where}`));
        return East.function([collection, PathType, IdOptType, PlanHiddenType], PlanRowsCollectionType, ($, coll, prefix, parent, hidden) => {
            const out = $.let([], PlanRowsCollectionType);
            for (const emit of emits) $(out.append(emit(coll, prefix, parent, hidden)));
            return out;
        }) as unknown as EmitFn;
    });

    const emitters = new ByType<EmitFn>();
    const blockLists = new ByType<BlocksFn>();
    const writerLists = new ByType<WriteFn | undefined>();

    const treeMeta: PlanTreeSpecMeta = {
        key: cfg.key,
        rowType,
        keyType,
        idType,
        rowStepType,
        stepTypes,
        parentField: cfg.parent,
        orderField: cfg.order,
        levelField: cfg.level,
        parentIndex: cfg.parentIndex ?? "by_parent",
        idIndex: cfg.idIndex ?? "by_id",
        lanePageSize,
        hierarchy,
        facets,
        landingChildren,
        eventAncestors: cfg.eventAncestors ?? {},
        idOf,
        parentOf,
        pathOf,
        rowPathOf,
        hasChildrenOf,
        childCountOf,
        memberEmitter,
    };

    if (stepTypes !== undefined) {
        const checkLandings = (cur: PlanSeriesSpec): void => {
            if (cur.landing !== undefined) resolveTreeLandingKeyType(treeMeta, cur);
            for (const nested of cur.nested) checkLandings(nested);
        };
        for (const m of memberSpecs) checkLandings(m);
    }

    const spec: PlanSeriesSpec = {
        key: cfg.key,
        title: cfg.title,
        subtitle: cfg.subtitle,
        icon: cfg.icon,
        arm: "tree",
        keyType,
        nested: memberSpecs,
        nests: false,
        charts: undefined,
        reads: [],
        treeMeta,
        nest: {
            rowType: undefined,
            keyType: keyType ?? StringType,
            accessors: [],
            tree: undefined,
            steps: [],
            members: memberSpecs,
            aggregate: undefined,
            subtotalsOwn: false,
            rollup: undefined,
        },
        emitter(collection, at) {
            return emitters.get(collection, () => {
                const { entry, key: kt } = shapeOf(collection, at);
                assertEntry(entry, rowType, where);
                const emitMembers = memberEmitter(collection, at);
                const seg = keyText(kt);
                // A tree given a `rowPath` draws no row by its `path`, which its jumps alone read, where its rows are paged:
                // read here all the same, so a `path` of another type than its ids is refused as the series is built, as
                // its `id` is.
                if (cfg.rowPath !== undefined) East.function([entry, kt], PathType, (_$, node, key) => pathOf(node, key));
                const metaFn = East.function([entry, kt], StructType({
                    nodeId: StringType,
                    parentId: OptionType(StringType),
                    rowPath: PathType,
                }), (_$, node, key) => East.value({
                    nodeId: idOf(node, key),
                    parentId: parentOf(node),
                    rowPath: rowPathOf(node, key),
                }, StructType({ nodeId: StringType, parentId: OptionType(StringType), rowPath: PathType })));
                // Inline / fallback emitter: rewrites each node's row paths and links child rows to their parent node's first row.
                return East.function([collection, PathType, IdOptType, PlanHiddenType], PlanRowsCollectionType, ($, coll, prefix, parent, hidden) => {
                    const runMembers = $.const(emitMembers);
                    const extract = $.const(metaFn);
                    const rewrite = $.const(REWRITE_NODE_ROWS);
                    const raw = $.let(runMembers(coll, prefix, parent, hidden), PlanRowsCollectionType);
                    const grouped = $.let(raw.groupToArrays((_$2, row) => row.id.match({
                        entry: (_$3, a) => a.path.size().greater(0n).ifElse(() => a.path.get(0n), () => East.value("", StringType)),
                        section: (_$3, a) => a.path.size().greater(0n).ifElse(() => a.path.get(0n), () => East.value("", StringType)),
                    })), DictType(StringType, PlanRowsCollectionType));
                    const firstRowByNodeId = $.let(new Map(), DictType(StringType, PlanRowIdType));
                    const nodeEntries = $.let([], ArrayType(StructType({
                        parentId: OptionType(StringType),
                        rows: PlanRowsCollectionType,
                    })));
                    $.for(coll as ExprType<ArrayType<EastType>>, ($2, value, key) => {
                        const rk = $2.let(seg(key as ExprType<EastType>), StringType);
                        const info = $2.let(extract(value as ExprType<EastType>, key as ExprType<EastType>));
                        const mine = $2.let(grouped.get(rk, () => East.value([], PlanRowsCollectionType)), PlanRowsCollectionType);
                        const rewritten = $2.let(rewrite(mine, rk, info.rowPath), PlanRowsCollectionType);
                        $2.if(rewritten.size().greater(0n), ($3) => {
                            $3(firstRowByNodeId.insert(info.nodeId, rewritten.get(0n).id));
                            $3(nodeEntries.pushLast({ parentId: info.parentId, rows: rewritten }));
                        });
                    });
                    const out = $.let([], PlanRowsCollectionType);
                    $.for(nodeEntries, ($2, item) => {
                        const resolvedParent = $2.let(item.parentId.match({
                            none: () => parent,
                            some: (_$3, pId) => firstRowByNodeId.tryGet(pId).match({
                                none: () => parent,
                                some: (_$4, pRowId) => East.value(some(pRowId), IdOptType),
                            }),
                        }), IdOptType);
                        $2.for(item.rows, ($3, row) => {
                            const linked = $3.let(row.parent.hasTag("none").ifElse(
                                () => East.withField(row, "parent", resolvedParent),
                                () => row,
                            ), PlanRowType);
                            $3(out.pushLast(linked));
                        });
                    });
                    return out;
                }) as unknown as EmitFn;
            });
        },
        blocks(collection, at) {
            return blockLists.get(collection, () => oneBlock(collection, cfg.key, spec.emitter(collection, at), false, undefined));
        },
        writer(collection, at) {
            return writerLists.get(collection, () => {
                const writes = memberSpecs
                    .map((m) => m.writer(collection, `${at} › ${where}`))
                    .filter((w): w is WriteFn => w !== undefined);
                if (writes.length === 0) return undefined;
                const { entry, key: kt } = shapeOf(collection, at);
                return East.function([entry, kt, PathType, IntegerType, StringType, PlanGestureType, PlanCarriedType], OptionType(entry),
                    ($, value, key, path, depth, series, gesture, carried) => {
                        const result = $.let(none, OptionType(entry));
                        for (const w of writes) {
                            const write = $.const(w);
                            $.if(result.hasTag("none"), ($2) => {
                                $2.assign(result, write(value, key, path, depth, series, gesture, carried));
                            });
                        }
                        return result;
                    }) as unknown as WriteFn;
            });
        },
    };
    return spec;
}

/**
 * Extracts the `Plan.series.tree` declaration and member rollup/aggregate facts from a `series` input, if present.
 *
 * @param series - The `series` input
 * @returns The tree spec metadata and flattened member facts, or `undefined` when no `Plan.series.tree` is declared
 * @internal
 */
export function planTreeOf(series: unknown): {
    readonly meta: PlanTreeSpecMeta;
    readonly memberFacts: readonly { readonly key: string; readonly derives?: boolean; readonly aggregate?: string; readonly rollup?: string }[];
} | undefined {
    if (!Array.isArray(series)) return undefined;
    for (const one of series) {
        const spec = specOf(one);
        if (spec?.arm === "tree" && spec.treeMeta !== undefined) {
            const memberFacts: { readonly key: string; readonly derives?: boolean; readonly aggregate?: string; readonly rollup?: string }[] = [];
            const collect = (cur: PlanSeriesSpec): void => {
                memberFacts.push({
                    key: cur.key,
                    ...(cur.derives !== undefined ? { derives: cur.derives } : {}),
                    ...(cur.nest?.aggregate !== undefined ? { aggregate: cur.nest.aggregate } : {}),
                    ...(cur.nest?.rollup !== undefined ? { rollup: cur.nest.rollup } : {}),
                });
                for (const child of cur.nested) collect(child);
            };
            for (const m of spec.nested) collect(m);
            return { meta: spec.treeMeta, memberFacts };
        }
    }
    return undefined;
}

/**
 * A parent-keyed flat-node deep tree (`Plan.series.tree`) — each node is a
 * top-level entry of a paged record (or composite record with a `Variant`
 * primary key), linked by `parent`, an Option of its parent's id, and ordered
 * by `order`.
 *
 * @remarks
 * A node's id is of any type a Dict is keyed by — a String, an Integer, a
 * variant, a struct — the type its `parent` field holds an Option of: `id`
 * gives a node's own, `path` its ancestors', and a `hierarchy` field and
 * `eventAncestors` ancestors' of that type. A row's path on the canvas holds
 * each id as text, a String id as it is and any other as East prints it,
 * unless `rowPath` gives its steps.
 *
 * Unlike nested-entry trees (`Plan.series.group` + `Plan.children`), every node
 * lives at depth 0 of the record so each entry stays tiny (hundreds of bytes for
 * structural nodes, tens of kilobytes for 5-year telemetry channels). The
 * renderer opens one paged `TreeLane` per expanded parent on demand, keeping
 * cold-load and scroll work strictly `O(visible rows)` regardless of total tree
 * depth or subtree size.
 *
 * Member series inside `members` reuse the full `Plan.series.*` vocabulary
 * (`group`, `resources`, `kinds`, `chart`, `heat`, `span`, `table`, …), with
 * container members declaring `children: Plan.children.tree()` to mark that
 * their children are loaded lazily from the enclosing tree.
 *
 * @typeParam R - The node entry type (a `StructType`)
 * @typeParam K - The union of the members' axis kinds
 * @typeParam KT - The record's primary key type (`StringType` by default)
 * @typeParam S - The members, as written
 * @typeParam P - The `parent` field: an Option field of the node row, what it holds the type of the tree's node ids
 * @typeParam RS - The element type of `rowPath` when supplied (`ImmutableType`, `StringType` by default)
 * @param rowType - The node entry type
 * @param config - Tree structure, indexes, hierarchy/facet metadata, and event ancestor resolvers ({@link PlanTreeSeriesConfig})
 * @param members - Member series rendering each node kind, in order
 * @returns A series value, branded with its members' kinds and what they read
 * @throws {Error} Naming the option: a `parent` that is no Option field of the node row, or an Option of a type no Dict
 *   is keyed by; an `id` or a `path` of another type than `parent` holds; both `step` and `rowPath`; a `step` on a
 *   non-variant node id, naming an unknown case, returning a mutable type, skipping every case, or leaving a landing
 *   series' step type ambiguous; a `rowPath` not returning an array of an immutable type; an `order`, a `level`, a
 *   `hierarchy` or a `facets` field of another type than it takes; no member, or a tree among them
 */
export function createSeriesTree<
    R extends EastType,
    K extends PlanAxisKindLiteral = never,
    KT extends EastType = StringType,
    S extends readonly unknown[] = PlanSeriesValue<K>[],
    P extends PlanTreeParentField<R> = PlanTreeParentField<R>,
    RS extends ImmutableType = StringType,
>(
    rowType: R,
    config: PlanTreeSeriesConfig<R, KT, PlanTreeIdType<R, P>, RS> & { readonly parent: P },
    members: S & PlanSeriesValue<K>[],
): PlanSeriesValue<K, PlanSeriesListReads<S>> {
    const cfg = config as unknown as PlanTreeSeriesConfig<EastType, EastType, EastType, ImmutableType>;
    const spec = treeSpec(rowType, cfg, members);
    return seriesValue(rowType, spec.keyType, spec, cfg) as PlanSeriesValue<K, PlanSeriesListReads<S>>;
}
