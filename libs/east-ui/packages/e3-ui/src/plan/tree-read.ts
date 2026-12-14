/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Parent-keyed flat-node deep tree (`Plan.series.tree`) — the IR seam between
 * `@elaraai/e3-ui`'s build and `@elaraai/e3-ui-components`'s `PlanTreeDriver`.
 *
 * Each node in the tree is stored as a top-level entry of a paged record (or
 * composite record with a `Variant` primary key), linked by a `parent` field
 * holding an Option of its parent's id and ordered among siblings by an `order`
 * field. A node's id is of any type a Dict is keyed by — a String, an Integer,
 * a variant, a struct — the type its `parent` field holds an Option of, and it
 * travels to the renderer as text: a String id as it is, any other as East
 * prints it ({@link keyText}). The renderer never scans
 * or inflates folded subtrees: it reads only the visible root page and the open
 * parent lanes in viewport + overscan, and calls {@link PlanTreeSeamType}'s
 * `render` to turn each fetched batch of `(recordKey, bytes)` entries into
 * {@link PlanTreeNodeOutputType} items carrying both tree metadata and rendered
 * `PlanRow`s (with nested series cells filled and shading applied).
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    BlobType,
    BooleanType,
    DictType,
    East,
    Expr,
    FunctionType,
    IntegerType,
    OptionType,
    SetType,
    StringType,
    StructType,
    isTypeEqual,
    none,
    printType,
    some,
    variant,
    type EastType,
    type ExprType,
} from "@elaraai/east";
import { CarriedEntryType } from "@elaraai/east-ui/internal";
import { keyText, optionOf } from "../schedule/window.js";
import { PlanNestedShadingType, type planNestedShaded } from "./nested-read.js";
import { PlanBlockType, PlanBlocksType, PlanRowIdType, PlanRowsCollectionType } from "./types.js";

// ============================================================================
// Wire types
// ============================================================================

/**
 * One ancestor level of a flat parent-keyed tree, linking a Slice filter field
 * to its tree depth and optional direct level index (`[field, level, order]`).
 *
 * @property field - Node field holding this ancestor's logical key (e.g. `"root"`, `"group"`, `"set"`, `"resource"`)
 * @property level - Tree depth of nodes representing this entity (`0` = root, `1` = group, …)
 * @property index - Optional record index name for direct narrowing (`index.on([field, levelField, orderField])`)
 */
export const PlanTreeHierarchyLevelType = StructType({
    field: StringType,
    level: IntegerType,
    index: OptionType(StringType),
});

/** Type representing {@link PlanTreeHierarchyLevelType}. */
export type PlanTreeHierarchyLevelType = typeof PlanTreeHierarchyLevelType;

/**
 * One top-down facet filter on a flat parent-keyed tree, backed by a
 * `(parent, facetField, order)` index on the rows record.
 *
 * @property field - Node field holding the facet value or `Set<String>` of facet values
 * @property index - Record index name ordered by `[parentField, field, orderField]`
 */
export const PlanTreeFacetType = StructType({
    field: StringType,
    index: StringType,
});

/** Type representing {@link PlanTreeFacetType}. */
export type PlanTreeFacetType = typeof PlanTreeFacetType;

/**
 * One rendered node returned by {@link PlanTreeSeamType}'s `render`: its record
 * primary key, logical tree identity and ancestry, disclosure flags, and the
 * `PlanRow`s rendered for it by the tree's member series (with logical row paths
 * and nested-series shading applied).
 *
 * @property recordKey - Exact record primary key text (for `nestedSeries` `lit.row` lookups and editing drafts)
 * @property nodeId - Logical tree node id, as text — a String id as it is, any other as East prints it (decoupled from
 *   the record's key; parent lanes key on this)
 * @property parentId - Logical parent node id, as text likewise (`none` for top-level roots)
 * @property path - Logical ancestor `nodeId` chain from root down to this node (inclusive), each id as text, for `jumpToPath` & pinned ancestors
 * @property level - Integer depth level (`0` for roots, `1` for direct children, …)
 * @property hasChildren - Whether this node can expand to open a child `TreeLane`
 * @property childCount - Optional unfiltered single-source child count hint (`none` when cross-source or unknown)
 * @property rows - The rendered `PlanRow`s for this node, with rewritten logical `id.path` and shading in place
 */
export const PlanTreeNodeOutputType = StructType({
    recordKey: StringType,
    nodeId: StringType,
    parentId: OptionType(StringType),
    path: ArrayType(StringType),
    level: IntegerType,
    hasChildren: BooleanType,
    childCount: OptionType(IntegerType),
    rows: PlanRowsCollectionType,
});

/** Type representing {@link PlanTreeNodeOutputType}. */
export type PlanTreeNodeOutputType = typeof PlanTreeNodeOutputType;

/**
 * The seam between a `Plan.series.tree` build and `@elaraai/e3-ui-components`'s
 * `PlanTreeDriver`, carried on {@link PlanRootType}'s `tree` field.
 *
 * @property key - Key of the `Plan.series.tree` series
 * @property source - Binding id of the paged rows record (for `indexedBindingOf`, `recordSlicePage`, `recordSliceRows`, `recordSlicePosition`)
 * @property parentField - Field on the node row holding the parent's node id: an Option of the ids' type, which the
 *   renderer reads off the row's type to name an id in a seek of `parentIndex` and `idIndex`
 * @property orderField - Field on the node row ordering siblings within each parent lane
 * @property levelField - Field on the node row holding integer depth level
 * @property parentIndex - Name of the `(parent, order)` index on the rows record, declared on those fields
 * @property idIndex - Name of the index of the rows record a node is looked up by its id through: one keyed by the ids
 *   themselves, sought by an id whole, or one declared on several fields of the rows, led by the field holding it
 * @property lanePageSize - Window size (entries) per open parent lane
 * @property hierarchy - Hierarchy ancestor fields and direct level indexes
 * @property facets - Top-down facet filter indexes
 * @property render - `(entries, cells, drafted, shading) → Array<PlanTreeNodeOutput>` turning fetched `(recordKey, bytes)` entries into tree nodes and rendered rows
 * @property eventAncestors - Per event slot `(eventBytes) → Array<String>` resolving an event's beast2 bytes to its
 *   logical ancestor `nodeId` chain, each id as text, for 1-RTT `jumpToPath`
 */
export const PlanTreeSeamType = StructType({
    key: StringType,
    source: StringType,
    parentField: StringType,
    orderField: StringType,
    levelField: StringType,
    parentIndex: StringType,
    idIndex: StringType,
    lanePageSize: IntegerType,
    hierarchy: ArrayType(PlanTreeHierarchyLevelType),
    facets: ArrayType(PlanTreeFacetType),
    render: FunctionType(
        [ArrayType(CarriedEntryType), BlobType, DictType(StringType, BlobType), PlanNestedShadingType],
        ArrayType(PlanTreeNodeOutputType),
    ),
    eventAncestors: DictType(StringType, FunctionType([BlobType], ArrayType(StringType))),
});

/** Type representing {@link PlanTreeSeamType}. */
export type PlanTreeSeamType = typeof PlanTreeSeamType;

// ============================================================================
// Public configuration types
// ============================================================================

/**
 * One ancestor level of a flat parent-keyed tree (`Plan.series.tree`), linking
 * a Slice filter field to its tree depth and optional direct level index.
 *
 * @property field - Node field holding this ancestor's logical key (e.g. `"root"`, `"group"`, `"set"`, `"resource"`)
 * @property level - Tree depth of nodes representing this entity (`0` = root, `1` = group, …)
 * @property index - Optional record index name for direct narrowing (`index.on([field, levelField, orderField])`)
 */
export interface PlanTreeHierarchyLevelConfig {
    /** Node field holding this ancestor's logical key (e.g. `"root"`, `"group"`, `"set"`, `"resource"`): a node id, or an Option of one. */
    readonly field: string;
    /** Tree depth of nodes representing this entity (`0` = root, `1` = group, …). */
    readonly level: number;
    /** Optional record index name for direct narrowing (`index.on([field, levelField, orderField])`). */
    readonly index?: string;
}

/**
 * One top-down facet filter on a flat parent-keyed tree (`Plan.series.tree`),
 * backed by a `(parent, facetField, order)` index on the rows record.
 *
 * Note: when `field` is also exposed as a Slice rail filter chip, declare a
 * field-leading index (e.g. `index.on([field])`) on the record and bind it on
 * `Data.bindPaged` so the Slice rail enables and counts its filter chips while
 * `index` serves per-parent tree seeks.
 *
 * @property field - Node field holding the facet value or `Set<String>` of facet values (e.g. `"branches"`, `"worktypes"`)
 * @property index - Name of the record index ordered by `[parentField, field, orderField]` (e.g. `"by_parent_branch"`)
 */
export interface PlanTreeFacetConfig {
    /** Node field holding the facet value or `Set<String>` of facet values. */
    readonly field: string;
    /** Name of the record index ordered by `[parentField, field, orderField]`. */
    readonly index: string;
}

/**
 * Declares a logical resource → child landing relationship inside a flat
 * parent-keyed tree (`Plan.series.tree`) when event kinds land on a child
 * series beneath a resource series (`Schedule.events(..., { child })`).
 *
 * Each child series binds to the first `landingChildren` link that names it.
 * When one node id case (such as a `section` case) sits beneath multiple
 * resource series at different depths, declare one child member series per
 * resource (e.g. `case: "section"` with a `match` on its resource) and one
 * `landingChildren` link for each.
 *
 * @property resource - Key of the resource landing series inside the tree's members (e.g. `"resource"`)
 * @property child - Key of the child landing series inside the tree's members (e.g. `"work_type"`)
 * @property resourceDepth - Optional count of `rowPath` steps named by an event's ancestor leading fields plus the resource itself (`within.length + 1` when `within` is given, or `hierarchy.length` at least `1` otherwise); does not have to equal the raw node `path` length when branches differ and no ancestor-led totals are used, but must match the leading `on` fields of time-ordered `flatSeries`/`totals` indexes so folded-row band counts resolve cleanly
 * @property within - Keys of ancestor member series standing above the resource that aggregate event band counts via `index.totals` and hide this landing when toggled off (e.g. `["root", "group", "set"]`)
 */
export interface PlanTreeLandingChildConfig {
    /** Key of the resource landing series inside the tree's members (e.g. `"resource"`). */
    readonly resource: string;
    /** Key of the child landing series inside the tree's members (e.g. `"work_type"`). */
    readonly child: string;
    /**
     * Optional count of `rowPath` steps up to and including the resource that an event's ancestor-led indexes can name
     * (the number of leading `on` ancestor steps plus `1` for the resource itself). Omitted, defaults to
     * `within.length + 1` when `within` is given, or `hierarchy.length` (at least `1`) otherwise. A mismatch with the
     * leading fields of time-ordered `flatSeries` / `totals` indexes leaves folded-row band counts uncounted.
     */
    readonly resourceDepth?: number;
    /** Keys of ancestor member series standing above the resource that aggregate event band counts (e.g. `["root", "group", "set"]`). */
    readonly within?: readonly string[];
}

/** Default page size (entries) per open parent lane in `Plan.series.tree`. */
export const PLAN_TREE_LANE_PAGE_SIZE = 50;

// ============================================================================
// Internal metadata carried by treeSpec and validated by checkPlanTree
// ============================================================================

/**
 * Internal metadata attached to a `Plan.series.tree` spec so `root.ts` and
 * `plan.ts` can validate indexes and compile {@link PlanTreeSeamType}.
 *
 * @internal
 */
export interface PlanTreeSpecMeta {
    readonly key: string;
    readonly rowType: EastType;
    readonly keyType: EastType | undefined;
    /** The type of the tree's node ids: what its `parent` field holds an Option of — a String, or any type a Dict is keyed by. */
    readonly idType: EastType;
    /** The East type of each `rowPath` step when `step` is not declared (`idType` by default, or `rowPath`'s element type). */
    readonly rowStepType: EastType;
    /**
     * Per-case `rowPath` step types when `step` is declared on a variant `idType`: each case mapped to its projected
     * step's East type, or `false` when `step` skips that case. `undefined` when `step` is not declared.
     */
    readonly stepTypes: ReadonlyMap<string, EastType | false> | undefined;
    readonly parentField: string;
    readonly orderField: string;
    readonly levelField: string;
    readonly parentIndex: string;
    readonly idIndex: string;
    readonly lanePageSize: number;
    readonly hierarchy: readonly PlanTreeHierarchyLevelConfig[];
    readonly facets: readonly PlanTreeFacetConfig[];
    readonly landingChildren: readonly PlanTreeLandingChildConfig[];
    readonly eventAncestors: Readonly<Record<string, ExprType<EastType>>>;
    /** A node's id as text: a String id as it is, any other as East prints it. */
    readonly idOf: (row: ExprType<EastType>, key: ExprType<EastType>) => ExprType<StringType>;
    /** A node's parent's id as text, as {@link PlanTreeSpecMeta.idOf} gives an id: none for a root. */
    readonly parentOf: (row: ExprType<EastType>) => ExprType<OptionType<StringType>>;
    /** A node's ancestors' ids from its root down to itself, each as text. */
    readonly pathOf: (row: ExprType<EastType>, key: ExprType<EastType>) => ExprType<ArrayType<StringType>>;
    readonly rowPathOf: (row: ExprType<EastType>, key: ExprType<EastType>) => ExprType<ArrayType<StringType>>;
    readonly hasChildrenOf: (row: ExprType<EastType>, key: ExprType<EastType>) => ExprType<BooleanType>;
    readonly childCountOf: ((row: ExprType<EastType>, key: ExprType<EastType>) => ExprType<OptionType<IntegerType>>) | undefined;
    readonly memberEmitter: (collection: EastType, at: string) => ExprType<FunctionType<[EastType, ArrayType<StringType>, OptionType<PlanRowIdType>, SetType<StringType>], PlanRowsCollectionType>>;
}

/** One listed index, as an indexed binding's type carries it: its metadata (#1432) and its key's type. */
interface ListedIndexInfo {
    readonly name: string;
    /** Its key's parts, in order: the row fields it is declared on, or a computed key's own. */
    readonly fields: readonly string[];
    /** Whether it is a plain index: one of no other kind (an interval's, an area's, a series', a summary's, an entries'). */
    readonly plain: boolean;
    /**
     * Whether it is a plain index declared on fields of the rows (`index.on([…])`): its metadata marks each part a row's
     * field. The tree's driver seeks an index's leading fields by them (`IndexedBindingRead.indexFields`), so an index
     * of another kind, or one whose key a function computes, is sought by none.
     */
    readonly declared: boolean;
    /** Its key's type, off the entries the binding's pages serve; `undefined` where the binding's type names none. */
    readonly keyType: EastType | undefined;
}

/**
 * The indexes an indexed binding lists (`Data.bindPaged(record, { indexes })`), read off its East type: each one's
 * metadata, `{ fields, kind }` (#1432) — a row's field marked Null, a computed key's part with its type — and its
 * key's type, a case of the `ik` its pages' entries carry.
 *
 * @param sourceType - The binding's East type
 * @returns Its listed indexes, by name; `undefined` for a type that carries no index metadata
 */
export function listedIndexesOf(sourceType: EastType | undefined): ReadonlyMap<string, ListedIndexInfo> | undefined {
    if (sourceType?.type !== "Struct") return undefined;
    const fields = sourceType.fields as Readonly<Record<string, EastType>>;
    const rawIndexes = fields["indexes"];
    if (rawIndexes?.type !== "Struct") return undefined;
    // Each index's key type: the binding's pages serve `Array<{ ik: Variant<index → its key>, key, value, row }>`.
    const page = fields["page"];
    const served = page !== undefined && page.type === "Function" ? optionOf(page.output as EastType) : undefined;
    const entry = served !== undefined && served.type === "Array" ? served.value as EastType : undefined;
    const ik = entry !== undefined && entry.type === "Struct" ? (entry.fields as Readonly<Record<string, EastType>>)["ik"] : undefined;
    const keyTypes = ik !== undefined && ik.type === "Variant" ? ik.cases as Readonly<Record<string, EastType>> : undefined;
    const out = new Map<string, ListedIndexInfo>();
    for (const [name, meta] of Object.entries(rawIndexes.fields as Readonly<Record<string, EastType>>)) {
        if (meta.type !== "Struct") continue;
        const parts = meta.fields as Readonly<Record<string, EastType>>;
        const led = parts["fields"];
        const markers = led !== undefined && led.type === "Struct" ? led.fields as Readonly<Record<string, EastType>> : {};
        const kind = parts["kind"];
        const plain = kind !== undefined && kind.type === "Variant" && Object.hasOwn(kind.cases, "plain");
        const names = Object.keys(markers);
        out.set(name, {
            name,
            fields: names,
            plain,
            declared: plain && names.length > 0 && names.every((field) => markers[field]!.type === "Null"),
            keyType: keyTypes !== undefined && Object.hasOwn(keyTypes, name) ? keyTypes[name] : undefined,
        });
    }
    return out;
}

/**
 * Validates a `Plan.series.tree` declaration against the node row type and
 * (when bound through `Data.bindPaged(record, { indexes })`) the binding's
 * listed indexes.
 *
 * @param meta - The tree series' metadata
 * @param memberFacts - Summary of member series checks (rollup/aggregate flags)
 * @param bindingType - East type of the underlying paged record binding (`rowsBinding ?? data`), if any
 * @throws {Error} Naming the offending option, field, or missing index
 * @internal
 */
export function checkPlanTree(
    meta: PlanTreeSpecMeta,
    memberFacts: readonly { readonly key: string; readonly derives?: boolean; readonly aggregate?: string; readonly rollup?: string }[],
    bindingType: EastType | undefined,
): void {
    const where = `Plan.series.tree "${meta.key}"`;
    // L2: refuse client-side summaryAggregate, child aggregate, and span child rollup inside Plan.series.tree.
    for (const m of memberFacts) {
        if (m.derives === true || m.aggregate !== undefined) {
            throw new Error(
                `${where}: member series "${m.key}" declares client-side child aggregation (\`summaryAggregate\` or \`aggregate\`), ` +
                "which cannot run over a lazy parent-keyed tree — supply pre-computed values via `summary: Plan.heatCells(Plan.values(...))` or event `index.totals`",
            );
        }
        if (m.rollup !== undefined) {
            throw new Error(
                `${where}: member series "${m.key}" declares client-side child span \`rollup\`, ` +
                "which cannot run over a lazy parent-keyed tree — omit `rollup` and supply pre-computed parent summaries instead",
            );
        }
    }
    // Validate `eventAncestors` functions are `Fn(EventRow) -> Array<Id>`: an Array of the tree's node ids, a String's or any other's.
    const ancestors = isTypeEqual(meta.idType, StringType)
        ? "`Fn(EventRow) -> Array<String>`"
        : `\`Fn(EventRow) -> Array<Id>\`, \`Id\` the tree's node ids' type ${printType(meta.idType)}, which its \`parent\` field "${meta.parentField}" holds an Option of,`;
    for (const [slot, fn] of Object.entries(meta.eventAncestors)) {
        const t = Expr.type(fn as unknown as Expr) as EastType;
        if (t.type !== "Function" || t.inputs.length !== 1 || !isTypeEqual(t.output as EastType, ArrayType(meta.idType))) {
            throw new Error(
                `${where}: \`eventAncestors.${slot}\` must be an East function ${ancestors} returning the logical ancestor nodeId chain, got ${printType(t)}`,
            );
        }
    }
    // Validate required indexes when the binding carries index metadata (`Data.bindPaged(record, { indexes })`).
    const indexes = listedIndexesOf(bindingType);
    if (indexes === undefined) return;
    const parentIdx = indexes.get(meta.parentIndex);
    if (parentIdx === undefined) {
        throw new Error(
            `${where}: requires parent index "${meta.parentIndex}" (\`index.on(["${meta.parentField}", "${meta.orderField}"])\`) in \`Data.bindPaged(record, { indexes })\``,
        );
    }
    // A lane is sought by the row fields its index is declared on, in its key's order: an index of another kind, or one
    // whose key a function computes, is declared on none, and the tree's driver has no fields to seek it by.
    const undeclared = (index: ListedIndexInfo): string =>
        `is ${index.plain ? "keyed by what a function computes" : "no plain index"}, and a lane is sought by the row fields its index is declared on`;
    if (!parentIdx.declared) {
        throw new Error(
            `${where}: parent index "${meta.parentIndex}" ${undeclared(parentIdx)} — declare it \`index.on(["${meta.parentField}", "${meta.orderField}"])\``,
        );
    }
    if (parentIdx.fields[0] !== meta.parentField || (parentIdx.fields.length > 1 && parentIdx.fields[1] !== meta.orderField)) {
        throw new Error(
            `${where}: parent index "${meta.parentIndex}" is ordered by [${parentIdx.fields.join(", ")}] — expected leading fields ["${meta.parentField}", "${meta.orderField}"]`,
        );
    }
    const idIdx = indexes.get(meta.idIndex);
    if (idIdx === undefined) {
        throw new Error(
            `${where}: requires id lookup index "${meta.idIndex}" (\`index.on(["id"])\`) in \`Data.bindPaged(record, { indexes })\``,
        );
    }
    // A node is looked up by its id, sought as a value of the ids' type, so the index is held to that type as it is
    // declared. Declared on fields of the rows, its leading field holds a node's id: on that one field it files each
    // node under its id, sought whole; on several, sought by the leading one. Its key computed by a function — as a
    // record keyed by its nodes' ids declares, whose rows hold no id — the function gives a node's id, sought whole.
    const rowFields = meta.rowType.type === "Struct" ? meta.rowType.fields as Readonly<Record<string, EastType>> : undefined;
    const idField = idIdx.declared ? idIdx.fields[0] : undefined;
    const idFieldType = idField !== undefined && rowFields !== undefined && Object.hasOwn(rowFields, idField) ? rowFields[idField] : undefined;
    const ledById = idFieldType !== undefined && isTypeEqual(idFieldType, meta.idType);
    const keyedById = idIdx.plain && !idIdx.declared && idIdx.keyType !== undefined && isTypeEqual(idIdx.keyType, meta.idType);
    if (!keyedById && !ledById) {
        const ids = `the tree's node ids are ${printType(meta.idType)}, the type its \`parent\` field "${meta.parentField}" holds an Option of`;
        throw new Error(idField !== undefined && idFieldType !== undefined
            ? `${where}: id lookup index "${meta.idIndex}" is led by "${idField}", of type ${printType(idFieldType)}, and ${ids} — index the field holding each node's own id`
            : `${where}: id lookup index "${meta.idIndex}" is ${idIdx.plain ? `keyed by ${idIdx.keyType === undefined ? "what a function computes" : printType(idIdx.keyType)}` : "no plain index"}, and ${ids} — ` +
                "file each node under its id: `index.on([field])` over the field holding it, or `index.key(…)` giving it");
    }
    for (const h of meta.hierarchy) {
        if (h.index === undefined) continue;
        const hIdx = indexes.get(h.index);
        if (hIdx === undefined) {
            throw new Error(
                `${where}: hierarchy level "${h.field}" names index "${h.index}", which is not listed in \`Data.bindPaged(record, { indexes })\``,
            );
        }
        if (!hIdx.declared) {
            throw new Error(
                `${where}: hierarchy index "${h.index}" ${undeclared(hIdx)} — declare it \`index.on(["${h.field}", "${meta.levelField}", "${meta.orderField}"])\``,
            );
        }
        if (hIdx.fields[0] !== h.field) {
            throw new Error(
                `${where}: hierarchy index "${h.index}" is ordered by [${hIdx.fields.join(", ")}] — expected it led by "${h.field}", the field its level narrows by`,
            );
        }
    }
    for (const f of meta.facets) {
        const fIdx = indexes.get(f.index);
        if (fIdx === undefined) {
            throw new Error(
                `${where}: facet "${f.field}" names index "${f.index}", which is not listed in \`Data.bindPaged(record, { indexes })\``,
            );
        }
        if (!fIdx.declared) {
            throw new Error(
                `${where}: facet index "${f.index}" ${undeclared(fIdx)} — declare it \`index.on(["${meta.parentField}", "${f.field}", "${meta.orderField}"])\``,
            );
        }
        if (fIdx.fields[0] !== meta.parentField || fIdx.fields[1] !== f.field) {
            throw new Error(
                `${where}: facet index "${f.index}" is ordered by [${fIdx.fields.join(", ")}] — expected leading fields ["${meta.parentField}", "${f.field}"]`,
            );
        }
    }
}

// ============================================================================
// Seam compiler
// ============================================================================

const PathType = ArrayType(StringType);
const IdOptType = OptionType(PlanRowIdType);
const DraftsType = DictType(StringType, BlobType);

/** Rewrites a row id's path by replacing leading `[recordKey]` with `rowPath` (preserving any trailing segments). */
const REWRITE_ROW_ID = East.function([PlanRowIdType, StringType, PathType], PlanRowIdType, ($, id, recordKey, rowPath) =>
    id.match({
        entry: ($2, at) => at.path.size().greater(0n).and(() => at.path.get(0n).equal(recordKey)).ifElse(
            () => East.value(variant("entry", {
                series: at.series,
                path: rowPath.concat(at.path.slice(1n, at.path.size())),
            }), PlanRowIdType),
            () => id,
        ),
        section: ($2, at) => at.path.size().greater(0n).and(() => at.path.get(0n).equal(recordKey)).ifElse(
            () => East.value(variant("section", {
                series: at.series,
                path: rowPath.concat(at.path.slice(1n, at.path.size())),
            }), PlanRowIdType),
            () => id,
        ),
    }),
);

/** Rewrites every row emitted for one tree node so its `id.path` and intra-node `parent` use `rowPath`. */
const REWRITE_NODE_ROWS = East.function([PlanRowsCollectionType, StringType, PathType], PlanRowsCollectionType, ($, rows, recordKey, rowPath) => {
    const rewriteId = $.const(REWRITE_ROW_ID);
    return rows.map(($2, row) => {
        const nextId = $2.let(rewriteId(row.id, recordKey, rowPath), PlanRowIdType);
        const nextParent = $2.let(row.parent.match({
            none: () => East.value(none, IdOptType),
            some: (_$3, p) => East.value(some(rewriteId(p, recordKey, rowPath)), IdOptType),
        }), IdOptType);
        return East.withField(East.withField(row, "id", nextId), "parent", nextParent);
    });
});

/**
 * Compiles {@link PlanTreeSeamType} for a paged `Plan.series.tree` canvas.
 *
 * @internal
 */
export function buildPlanTreeSeam(args: {
    readonly meta: PlanTreeSpecMeta;
    readonly sourceId: ExprType<StringType>;
    readonly sourceType: DictType<EastType, EastType>;
    readonly keyOf: ExprType<FunctionType<[StringType], EastType>>;
    readonly hidden: ExprType<SetType<StringType>> | undefined;
    readonly fill: ExprType<EastType> | undefined;
    readonly shade: typeof planNestedShaded | undefined;
    readonly booked: ReadonlySet<string>;
    readonly folded: ReadonlySet<string>;
}): ExprType<PlanTreeSeamType> {
    const { meta, sourceId, sourceType, keyOf, hidden, fill, shade, booked, folded } = args;
    const entryType = sourceType.value;
    const keyType = sourceType.key;
    const emit = meta.memberEmitter(sourceType, `Plan.series.tree "${meta.key}"`);
    const fillFn = fill as unknown as ExprType<FunctionType<[DictType<EastType, EastType>, BlobType], DictType<EastType, EastType>>> | undefined;

    const nodeMetaType = StructType({
        nodeId: StringType,
        parentId: OptionType(StringType),
        path: PathType,
        rowPath: PathType,
        level: IntegerType,
        hasChildren: BooleanType,
        childCount: OptionType(IntegerType),
    });
    const nodeMetaFn = East.function(
        [entryType, keyType],
        nodeMetaType,
        (_$, node, key) => {
            const fields = node as unknown as Record<string, ExprType<EastType>>;
            return East.value({
                nodeId: meta.idOf(node, key),
                parentId: meta.parentOf(node),
                path: meta.pathOf(node, key),
                rowPath: meta.rowPathOf(node, key),
                level: fields[meta.levelField]! as ExprType<IntegerType>,
                hasChildren: meta.hasChildrenOf(node, key),
                childCount: meta.childCountOf !== undefined
                    ? meta.childCountOf(node, key)
                    : East.value(none, OptionType(IntegerType)),
            } as never, nodeMetaType);
        },
    );
    const pendingMetaType = StructType({
        recordKey: StringType,
        meta: nodeMetaType,
    });

    const render = East.function(
        [ArrayType(CarriedEntryType), BlobType, DraftsType, PlanNestedShadingType],
        ArrayType(PlanTreeNodeOutputType),
        ($, entries, cells, drafted, shading) => {
            const parse = $.const(keyOf);
            const emitRows = $.const(emit);
            const extractMeta = $.const(nodeMetaFn);
            const rewriteRows = $.const(REWRITE_NODE_ROWS);
            const fillPage = fillFn === undefined ? undefined : $.const(fillFn);
            const bars = shade === undefined ? undefined : $.const(new Set(booked), SetType(StringType));
            const valued = shade === undefined ? undefined : $.const(new Set(folded), SetType(StringType));
            const off = $.let(hidden ?? East.value(new Set<string>(), SetType(StringType)), SetType(StringType));
            const held = $.let(new Map(), sourceType);
            $.for(entries, ($2, item) => {
                const raw = $2.let(drafted.tryGet(item.id).match({
                    some: (_$3, b) => b,
                    none: () => item.entry,
                }), BlobType);
                $2(held.insert(parse(item.id), raw.decodeBeast(entryType, "v2")));
            });
            const filled = fillPage === undefined
                ? held
                : $.let(cells.size().greater(0n).ifElse(() => fillPage(held, cells), () => held), sourceType);
            const rawRows = $.let(emitRows(filled, East.value([], PathType), East.value(none, IdOptType), off), PlanRowsCollectionType);
            const grouped = $.let(rawRows.groupToArrays((_$2, row) => row.id.match({
                entry: (_$3, at) => at.path.size().greater(0n).ifElse(() => at.path.get(0n), () => East.value("", StringType)),
                section: (_$3, at) => at.path.size().greater(0n).ifElse(() => at.path.get(0n), () => East.value("", StringType)),
            })), DictType(StringType, PlanRowsCollectionType));
            const out = $.let([], ArrayType(PlanTreeNodeOutputType));
            if (shade === undefined) {
                $.for(entries, ($2, item) => {
                    const k = $2.let(parse(item.id), keyType);
                    $2.match(filled.tryGet(k), {
                        some: ($3, node) => {
                            const info = $3.let(extractMeta(node, k));
                            const mine = $3.let(grouped.get(item.id, () => East.value([], PlanRowsCollectionType)), PlanRowsCollectionType);
                            const rewritten = $3.let(rewriteRows(mine, item.id, info.rowPath), PlanRowsCollectionType);
                            $3(out.pushLast(East.value({
                                recordKey: item.id,
                                nodeId: info.nodeId,
                                parentId: info.parentId,
                                path: info.path,
                                level: info.level,
                                hasChildren: info.hasChildren,
                                childCount: info.childCount,
                                rows: rewritten,
                            }, PlanTreeNodeOutputType)));
                        },
                    });
                });
                return out;
            }
            const metas = $.let([], ArrayType(pendingMetaType));
            const blocks = $.let([], PlanBlocksType);
            $.for(entries, ($2, item) => {
                const k = $2.let(parse(item.id), keyType);
                $2.match(filled.tryGet(k), {
                    some: ($3, node) => {
                        const info = $3.let(extractMeta(node, k));
                        const mine = $3.let(grouped.get(item.id, () => East.value([], PlanRowsCollectionType)), PlanRowsCollectionType);
                        const rewritten = $3.let(rewriteRows(mine, item.id, info.rowPath), PlanRowsCollectionType);
                        $3(metas.pushLast(East.value({ recordKey: item.id, meta: info }, pendingMetaType)));
                        $3(blocks.pushLast(East.value({ fixed: false, parent: none, charts: none, rows: rewritten }, PlanBlockType)));
                    },
                });
            });
            // Shade ONCE across the entire batch so `shadingTop` is computed once instead of per node (`O(N + M)` vs `O(N * M)`).
            const shaded = $.let(shade(blocks, shading, bars!, valued!), PlanBlocksType);
            const idx = $.let(0n, IntegerType);
            $.for(metas, ($2, entry) => {
                const i = $2.let(idx, IntegerType);
                $2.assign(idx, i.add(1n));
                $2(out.pushLast(East.value({
                    recordKey: entry.recordKey,
                    nodeId: entry.meta.nodeId,
                    parentId: entry.meta.parentId,
                    path: entry.meta.path,
                    level: entry.meta.level,
                    hasChildren: entry.meta.hasChildren,
                    childCount: entry.meta.childCount,
                    rows: shaded.get(i).rows,
                }, PlanTreeNodeOutputType)));
            });
            return out;
        },
    );

    // An event's ancestors are node ids, of the tree's ids' type (`checkPlanTree`): each travels as its text, and a
    // String id is its own (`keyText`).
    const textIds = isTypeEqual(meta.idType, StringType);
    const idText = keyText(meta.idType);
    const eventAncestors = new Map<string, ExprType<FunctionType<[BlobType], ArrayType<StringType>>>>();
    for (const [slot, fn] of Object.entries(meta.eventAncestors)) {
        const fnType = Expr.type(fn as unknown as Expr) as FunctionType<[EastType], ArrayType<EastType>>;
        const evType = fnType.inputs[0]!;
        const typedFn = fn as unknown as ExprType<FunctionType<[EastType], ArrayType<EastType>>>;
        eventAncestors.set(slot, East.function([BlobType], ArrayType(StringType), ($, bytes) => {
            const resolve = $.const(typedFn);
            if (textIds) return resolve(bytes.decodeBeast(evType, "v2")) as unknown as ExprType<ArrayType<StringType>>;
            return resolve(bytes.decodeBeast(evType, "v2")).map((_$2, id) => idText(id));
        }));
    }

    return East.value({
        key: meta.key,
        source: sourceId,
        parentField: meta.parentField,
        orderField: meta.orderField,
        levelField: meta.levelField,
        parentIndex: meta.parentIndex,
        idIndex: meta.idIndex,
        lanePageSize: BigInt(meta.lanePageSize),
        hierarchy: meta.hierarchy.map((h) => ({
            field: h.field,
            level: BigInt(h.level),
            index: h.index !== undefined ? some(h.index) : none,
        })),
        facets: meta.facets.map((f) => ({ field: f.field, index: f.index })),
        render,
        eventAncestors,
    } as never, PlanTreeSeamType) as ExprType<PlanTreeSeamType>;
}

/** Suppress unused import warning on `idOf` if future callers omit it. */
export { REWRITE_NODE_ROWS, REWRITE_ROW_ID };
