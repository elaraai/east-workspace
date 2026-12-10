/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Runtime driver for `Plan.series.tree` — parent-keyed flat-node deep trees
 * over paged records and composite records.
 *
 * Each open parent maintains its own {@link TreeLane} backed by the rows
 * record's `(parent, order)` index (or active Slice facet / hierarchy index),
 * reading ONLY the visible root page and the open parent lanes within viewport
 * + overscan (bounded concurrency {@link MAX_CONCURRENT_LANES}). Folded
 * subtrees perform zero descendant, event, or nested-series reads.
 *
 * Key invariants:
 * - **Authoritative totals (H4):** A lane's `total` is reconciled from its
 *   first scoped `seekAll` response; `childCount` on a node is strictly an
 *   unfiltered single-source hint (safe for cross-source `Telemetry` branches
 *   with `childCount: none` and for active Slice filters).
 * - **Virtualized `Expand all` (H5):** Expanding all levels never instantiates
 *   off-screen lanes; off-screen open containers render unloaded {@link PlanBand}
 *   placeholders until scrolled within viewport + overscan.
 * - **Pinned ancestors (H5):** Ancestor rows along open/jumped branches remain
 *   pinned in the assembled row stream so `indexRows` never drops a visible
 *   subtree's `depth` and sticky parent breadcrumbs stay intact.
 * - **1-RTT batched `jumpToPath` (H6):** Node-ID and Event-ID searches batch
 *   all missing ancestor lookups on `idIndex` and all lane position seeks on
 *   `parentIndex` into minimal RTT waves without scanning siblings.
 * - **Node ids of any type:** a node's id is of whatever type its `parent`
 *   field holds an Option of — a String, an Integer, a variant, a struct. It
 *   travels here as text, a String id as it is and any other as East prints
 *   it, which lanes and pins are keyed by; a seek names it as a literal of its
 *   type ({@link treeIdLiterals}).
 *
 * @packageDocumentation
 */

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
    ArrayType,
    BlobType,
    DictType,
    IntegerType,
    OptionType,
    SortedMap,
    StringType,
    compareFor,
    encodeBeast2For,
    equalFor,
    none,
    parseFor,
    printFor,
    some,
    toEastTypeValue,
    variant,
    type EastType,
    type StructType,
    type ValueTypeOf,
    type option,
} from "@elaraai/east";
import type { SeekQueryType } from "@elaraai/east-ui";
import { RecordSliceWhereType, type RecordSliceChoiceType } from "@elaraai/east-ui/internal";
import {
    PlanNestedShadingType,
    PlanTreeNodeOutputType,
    PlanTreeSeamType,
    optionOf,
} from "@elaraai/e3-ui/internal";
import { useSliceReactivity, useTrackedEvaluation } from "@elaraai/east-ui-components";
import { awaitTracked, type CarriedEntry } from "@elaraai/east-ui-components/internal";
import { indexedBindingOf, type IndexedBindingRead } from "../../platform/indexed-paged.js";
import { kindKeys } from "../../shared/schedule/kind-keys.js";
import { PLAN_GEOMETRY } from "../geometry.js";
import {
    toCanvasRows,
    type PlanBodyItem,
    type PlanRowValue,
    type PlanWireRow,
} from "../model.js";
import { standingFolds, type PlanStanding, type RowKey } from "../plan-state.js";
import type { PlanRowOrigin } from "../controller/paging.js";
import type { PlanTreeBodyEntry } from "./body.js";
import { placeTreeWireRows, type PlanEventLead, type PlanEventRows } from "./events.js";
import { landingKeysOf } from "./cells.js";
import { readResourceOf, type PlanLandingValue } from "./landings.js";
import type { PlanNestedLead } from "./nested.js";
import { movedNothing, type PlanNestedMoved } from "./nested-refill.js";
import type { PlanSourcePart } from "./sources.js";

/** Decoded `PlanTreeSeamType` carried on `PlanRootType.tree`. */
export type PlanTreeSeamValue = ValueTypeOf<typeof PlanTreeSeamType>;

/** Decoded `PlanTreeNodeOutputType` returned by `PlanTreeSeamType.render`. */
export type PlanTreeNodeOutputValue = ValueTypeOf<typeof PlanTreeNodeOutputType>;

/** One Slice `where` choice decoded from a record Slice. */
type Choice = ValueTypeOf<typeof RecordSliceChoiceType>;

/** One Slice `where` map decoded from a record Slice. */
type Where = ReadonlyMap<string, Choice>;

/** One decoded `SeekQueryType` value sent to `batches.seekAll`. */
type SeekQuery = ValueTypeOf<typeof SeekQueryType>;

/** One index run `[row, row + count)` returned by `seekAll`. */
interface IndexRun {
    readonly found: boolean;
    readonly row: bigint;
    readonly count: bigint;
}

/** One entry returned by `batches.runsAll`. */
interface IndexEntry {
    readonly ik: unknown;
    readonly key: unknown;
    readonly value: unknown;
    readonly row: option<unknown>;
}

/**
 * Sidecar metadata per resident tree row produced by `PlanTreeDriver` (`B7`),
 * feeding `PlanNestedReader` (`recordKey` for `lit.row`), `PlanEventsReader`,
 * `PlanBandCountsReader`, and `jumpToPath`.
 */
export interface TreeRowMeta {
    /** Exact record primary key text (e.g. `telemetry("r0001/ch0")` or `"assets"`). */
    readonly recordKey: string;
    /** Logical tree node id, as text: a String id as it is, any other as East prints it (decoupled from composite `Variant` keys). */
    readonly nodeId: string;
    /** Logical parent node id, as text likewise (`undefined` for root nodes). */
    readonly parentId: string | undefined;
    /** Logical ancestor `nodeId` chain from root down to this node (inclusive), each id as text. */
    readonly path: readonly string[];
    /** Integer depth level (`0` = root, `1` = group, …). */
    readonly level: number;
    /** Whether this node structurally has children that can open a `TreeLane`. */
    readonly hasChildren: boolean;
    /** Optional unfiltered single-source child count hint (`undefined` when unknown/cross-source). */
    readonly childCount: number | undefined;
}

/** One rendered tree node cached inside a lane window or `pinnedAncestors`. */
interface RenderedTreeNode {
    readonly meta: TreeRowMeta;
    /** Raw wire rows from `seam.render` (before pure-JS event overlay and canvas row conversion). */
    readonly wireRows: readonly PlanWireRow[];
    /** Entry `(series, printedPath, ancestorPathTexts)` tuples extracted once from `wireRows` for O(1) `PlanNestedMoved` matching. */
    readonly entryPaths: readonly { readonly series: string; readonly pathText: string; readonly ancestors: readonly string[] }[];
    /** The node's primary canvas row (first row emitted by `seam.render`, patched with tree parent). */
    readonly primaryRow: PlanRowValue;
    /** All canvas rows emitted for this node (including any extra event-draw rows). */
    readonly rows: readonly PlanRowValue[];
    /** Raw decoded record row object (used to extract `order` or evaluate secondary filters). */
    readonly rawRow: unknown;
    /** Raw record primary key value. */
    readonly rawKey: unknown;
}

/** Result of {@link PlanTreeDriver.jumpToPath}. */
export interface TreeJumpResult {
    /** Ancestor canvas row keys to unfold (outermost first, excluding target). */
    readonly ancestorRowKeys: readonly RowKey[];
    /** Target node's canvas row key (`undefined` if the target node does not exist). */
    readonly targetRowKey: RowKey | undefined;
    /** Number of RTT waves executed during this jump (telemetry). */
    readonly rttWaves: number;
}

/** Query specification for one tree lane (`root` or child of `parentId`). */
export interface TreeLaneQuery {
    /** Record index name to query via `seekAll` / `runsAll`. */
    readonly indexName: string;
    /** One or more exact / prefix / range seek queries against `indexName`. */
    readonly queries: readonly SeekQuery[];
    /** Additional `where` clauses not covered by `indexName`'s prefix (evaluated in-memory on fetched nodes). */
    readonly extraWhere: ReadonlyMap<string, Choice>;
    /** Stable cache key for this query under the current narrowing. */
    readonly queryKey: string;
}

/** Public snapshot exposed by {@link usePlanTree} to `canvas.tsx`. */
export interface PlanTreeSnapshot {
    /** Resident tree rows in DFS stream order (including `pinnedAncestors`), ready for `indexRows`. */
    readonly rows: readonly PlanRowValue[];
    /** Interleaved rows, mid-tree unloaded `PlanBand`s, and `PlanWindowFailure`s for `usePlanBody`. */
    readonly items: readonly PlanTreeBodyEntry[];
    /** Per-row tree sidecar metadata (`recordKey`, `nodeId`, `path`, `level`, `hasChildren`). */
    readonly meta: ReadonlyMap<RowKey, TreeRowMeta>;
    /** Resident row keys that structurally have children (drives disclosure carets & `reconcileModel.parents`). */
    readonly hasChildren: ReadonlySet<RowKey>;
    /** Authoritative lane totals (or unfiltered `childCount` hints) per container row key. */
    readonly childCounts: ReadonlyMap<RowKey, number>;
    /** Window origin map per resident row key (matching `usePlanCells` landing windows and `shownCellSpan`). */
    readonly origin: ReadonlyMap<RowKey, PlanRowOrigin>;
    /** Active Slice narrowing key (empty string when unfiltered). */
    readonly narrowing: string;
    /** Authoritative root lane count (`undefined` before the first root seek lands). */
    readonly rootTotal: number | undefined;
    /** Whether any viewport-demanded lane seek or window fetch is currently in flight. */
    readonly loading: boolean;
    /** Whether a new Slice filter is replacing the previously displayed tree rows. */
    readonly replacing: boolean;
    /** First error message if a tree read failed (`undefined` when healthy). */
    readonly error: string | undefined;
    /** Retries all failed reads on the tree's rows binding. */
    readonly retry: () => void;
    /** Maximum declared depth (from `hierarchy` + resident rows) for level steppers. */
    readonly maxDepth: number;
    /** Resolves a tree row to its record primary key text (for `PlanNestedReader`). */
    readonly recordKeyOf: (row: PlanRowValue) => string | undefined;
    /** Reports the currently visible item range so `PlanTreeEngine` fetches visible bands and evicts off-screen windows. */
    readonly reportViewport: (
        range: { readonly startIndex: number; readonly endIndex: number },
        items: readonly PlanBodyItem[],
        heights: readonly number[],
        viewportPx?: number,
        scrollTopPx?: number,
    ) => void;
    /** Jumps straight to a deep path (`ancestorIds`, root to target inclusive) in minimal RTT waves. */
    readonly jumpToPath: (ancestorIds: readonly string[], nextWhere?: Where) => Promise<TreeJumpResult>;
}

/** Instrumentation counters reported to {@link setPlanTreeProbe} for deterministic Tier 1 budget tests. */
export interface PlanTreeProbeEvent {
    readonly kind: "seek" | "runs" | "render" | "evict" | "jump";
    readonly indexName?: string;
    readonly count: number;
    readonly activeLanes?: number;
    readonly residentWindows?: number;
}

let planTreeProbe: ((event: PlanTreeProbeEvent) => void) | undefined;

/**
 * Installs (or clears) a test-only instrumentation probe on `PlanTreeEngine`.
 *
 * @param fn - Callback invoked on seeks, window fetches, renders, evictions, and jumps; `undefined` clears it
 */
export function setPlanTreeProbe(fn: ((event: PlanTreeProbeEvent) => void) | undefined): void {
    planTreeProbe = fn;
}

// ============================================================================
// Constants & East type printers
// ============================================================================

const ROOT_LANE_ID = "";
const MAX_CONCURRENT_LANES = 16;
const MAX_TREE_WINDOWS = 120;
const MAX_ESTIMATE_EXTRA_DEPTH = 5;
const MAX_ESTIMATE_ROWS_PER_ITEM = 10_000;
const VIEWPORT_OVERSCAN_PX = 250;
const VIEWPORT_MOVE_THRESHOLD_PX = 160;
const DEFAULT_VIEWPORT_PX = 700;

const stringEqual = equalFor(StringType);
const compareString = compareFor(StringType);
const printPathText = printFor(ArrayType(StringType));
const printInt = printFor(IntegerType);
const printWhere = printFor(RecordSliceWhereType);

const EMPTY_CELLS = new Uint8Array(0);
const EMPTY_DRAFTS: ReadonlyMap<string, Uint8Array> = new SortedMap([], compareString);
const EMPTY_SHADING: ValueTypeOf<typeof PlanNestedShadingType> = new SortedMap([], compareString);
const EMPTY_WHERE: Where = new Map();
const EMPTY_ROWS: readonly PlanRowValue[] = [];
const EMPTY_ITEMS: readonly PlanTreeBodyEntry[] = [];
const EMPTY_META: ReadonlyMap<RowKey, TreeRowMeta> = new Map();
const EMPTY_SET: ReadonlySet<RowKey> = new Set();
const EMPTY_COUNTS: ReadonlyMap<RowKey, number> = new Map();
const EMPTY_ORIGIN: ReadonlyMap<RowKey, PlanRowOrigin> = new Map();

/** Prints a record primary key in `keyText` format (unquoted for `StringType`, East-printed otherwise). */
function keyTextPrinterOf(keyType: EastType): (key: unknown) => string {
    if (keyType.type === "String") return (key) => key as string;
    const print = printFor(keyType);
    return (key) => print(key as never);
}

/**
 * A tree's node ids as its index seeks name them (`Plan.series.tree`). A node's id is of the type its `parent` field
 * holds an Option of — a String, or any type a Dict is keyed by — and travels as text: a String id as it is, any other
 * as East prints it. A seek names a value as a literal of its field's type: a node's id on the id index, and an Option
 * of its parent's on the parent index. A text no id of the type prints as is no node's, and has no literal.
 */
export interface TreeIdLiterals {
    /** A root's parent, as the parent index files it: none. */
    readonly root: string;
    /** The parent the children of a node are filed under, from the node's id's text; `undefined` for a text no id prints as. */
    readonly parent: (id: string) => string | undefined;
    /** A node's own id, as the id index files it, from its text; `undefined` for a text no id prints as. */
    readonly id: (id: string) => string | undefined;
}

/** Each node row type's id literals, by the field holding a node's parent: made once a row type and field. */
const idLiteralsOf = new WeakMap<EastType, Map<string, TreeIdLiterals>>();

/**
 * How a tree's index seeks name its node ids ({@link TreeIdLiterals}), from the node row's type: the ids' type is what
 * the row's `parent` field holds an Option of, as the tree's build reads it. An id's text is read back at that type as
 * every keyed builder reads a key's ({@link kindKeys}), and its literals are East's print of the value.
 *
 * @param rowType - The node row's type, as the rows binding holds it
 * @param parentField - The field holding a node's parent's id (`PlanTreeSeamType.parentField`)
 * @returns The literals of a root's parent, of a node's children's parent and of a node's own id
 * @throws {Error} When the row holds no Option under `parentField`: the tree's build refuses one, so the binding read
 *   is another record's than the tree was built over
 */
export function treeIdLiterals(rowType: EastType, parentField: string): TreeIdLiterals {
    let byField = idLiteralsOf.get(rowType);
    if (byField === undefined) {
        byField = new Map();
        idLiteralsOf.set(rowType, byField);
    }
    const made = byField.get(parentField);
    if (made !== undefined) return made;
    const fields = rowType.type === "Struct" ? rowType.fields as Readonly<Record<string, EastType>> : undefined;
    const idType = fields !== undefined && Object.hasOwn(fields, parentField) ? optionOf(fields[parentField]!) : undefined;
    if (idType === undefined) {
        throw new Error(`Plan.series.tree: its rows hold no Option under "${parentField}", the field a node's parent's id is read from`);
    }
    const keys = kindKeys(toEastTypeValue(idType));
    const printId = printFor(idType);
    const printParent = printFor(OptionType(idType));
    const literals: TreeIdLiterals = {
        root: printParent(none),
        parent: (text) => {
            const id = keys.keyOf(text);
            return id === undefined ? undefined : printParent(some(id) as never);
        },
        id: (text) => {
            const id = keys.keyOf(text);
            return id === undefined ? undefined : printId(id as never);
        },
    };
    byField.set(parentField, literals);
    return literals;
}

/**
 * The row fields each listed plain index is declared on, in its key's order, by index name
 * (`IndexedBindingRead.indexFields`): how the tree names an index's key. No seek here reads the shape of a key's type.
 */
export type TreeIndexFields = Readonly<Record<string, readonly string[]>>;

/**
 * A seek of an index for the rows whose leading fields hold the values given, each a literal of its field's type.
 * An index declared on one field files each row under that field's value itself — a String, a variant, a struct,
 * whatever the field holds — so it is sought by the value whole; one declared on several files each under a struct of
 * them, sought field by field. Which it is, is the index's declaration: never the shape of its key's type.
 *
 * @param fields - The row fields the index is declared on, in its key's order
 * @param values - The literals of its leading fields, in that order: as many as are known, one at least
 * @returns The seek
 */
function makeExactQuery(fields: readonly string[], values: readonly string[]): SeekQuery {
    return fields.length > 1
        ? variant("fields", { values: [...values], prefix: none })
        : variant("key", values[0]!);
}

/**
 * The row fields an index the tree reads its nodes through is declared on.
 *
 * @param seam - The tree's seam
 * @param indexFields - The row fields each listed plain index is declared on, by index name
 * @param name - The index
 * @param role - Which of the tree's own indexes it is, as the refusal names it
 * @returns Its fields, in its key's order
 * @throws {Error} When the rows binding lists no index of the name declared on fields of the rows
 */
function treeIndexFields(seam: PlanTreeSeamValue, indexFields: TreeIndexFields, name: string): readonly string[] {
    const fields = Object.hasOwn(indexFields, name) ? indexFields[name] : undefined;
    if (fields === undefined) {
        throw new Error(`Plan.series.tree "${seam.key}": its parent index "${name}" is no index the rows binding lists over the rows' own fields — ` +
            "declare it on the record with index.on([…]) and list it in Data.bindPaged(record, { indexes })");
    }
    return fields;
}

/**
 * A seek of the tree's id index for a node, from its id's literal. The index files each node under its id, and is
 * sought by the id whole — declared on the one field holding a node's id, or its key computed by a function to be it,
 * as a record keyed by its nodes' ids declares — unless the binding lists it declared on several fields of the rows,
 * led by the field holding the id: then it is sought by that leading field. Which it is, is its declaration, as the
 * binding lists it; the tree's build holds its id index to one or the other (`checkPlanTree`).
 *
 * @param indexFields - The row fields each listed plain index is declared on, by index name
 * @param idIndex - The tree's id index (`PlanTreeSeamType.idIndex`)
 * @returns The seek of a node, from its id's literal
 */
export function treeIdQuery(indexFields: TreeIndexFields, idIndex: string): (literal: string) => SeekQuery {
    const fields = Object.hasOwn(indexFields, idIndex) ? indexFields[idIndex]! : undefined;
    return fields !== undefined && fields.length > 1
        ? (literal) => variant("fields", { values: [literal], prefix: none })
        : (literal) => variant("key", literal);
}

/** Builds a half-open range `SeekQueryType` value on an index. */
function makeRangeQuery(values: readonly string[], from: string, to: string): SeekQuery {
    return variant("range", { from: [...values, from], to: [...values, to] });
}

/**
 * Evaluates whether a decoded node row matches all `extraWhere` clauses that
 * were not enforced by the active index prefix (e.g. secondary facet or
 * ancestor hierarchy check when multiple Slice filters are combined).
 *
 * @param rowObj - Decoded node struct value
 * @param rowType - Node `StructType` from the binding
 * @param extraWhere - Residual `where` clauses to verify
 * @returns `true` if `rowObj` satisfies every clause in `extraWhere`
 */
export function matchesExtraWhere(
    rowObj: unknown,
    rowType: EastType,
    extraWhere: ReadonlyMap<string, Choice>,
): boolean {
    if (extraWhere.size === 0) return true;
    if (rowType.type !== "Struct" || rowObj === null || typeof rowObj !== "object") return true;
    const fields = rowType.fields as Readonly<Record<string, EastType>>;
    const rec = rowObj as Record<string, unknown>;
    for (const [field, choice] of extraWhere) {
        const ft = fields[field];
        if (ft === undefined || !Object.hasOwn(rec, field)) continue;
        const val = rec[field];
        if (ft.type === "Set") {
            const set = val as ReadonlySet<unknown>;
            const elemType = ft.key;
            if (choice.type === "values") {
                const parseElem = parseFor(elemType);
                const eqElem = equalFor(elemType);
                let matched = false;
                for (const lit of choice.value) {
                    const parsed = parseElem(lit);
                    if (!parsed.success) continue;
                    for (const member of set) {
                        if (eqElem(member as never, parsed.value as never)) {
                            matched = true;
                            break;
                        }
                    }
                    if (matched) break;
                }
                if (!matched) return false;
            }
            continue;
        }
        const printed = printFor(ft)(val as never);
        if (choice.type === "values") {
            if (!choice.value.some((lit) => stringEqual(lit, printed))) return false;
        } else if (choice.type === "prefix") {
            const text = typeof val === "string" ? val : printed;
            if (!text.startsWith(choice.value)) return false;
        } else if (choice.type === "range") {
            const parseField = parseFor(ft);
            const cmp = compareFor(ft);
            const fromP = parseField(choice.value.from);
            const toP = parseField(choice.value.to);
            if (fromP.success && cmp(val as never, fromP.value as never) < 0) return false;
            if (toP.success && cmp(val as never, toP.value as never) >= 0) return false;
        }
    }
    return true;
}

/**
 * Plans the single-index query for either the root lane (`parentId === undefined`)
 * or an open child lane (`parentId !== undefined`) under the active Slice `where`.
 *
 * Hierarchy narrowing picks the deepest selected hierarchy level's direct index
 * (`by_resource_level` → `by_set_level` → `by_group_level` → `by_root`) for the
 * root lane so filtered trees begin cleanly at the narrowed entity without mixing
 * descendants, while active facets (`branches`, `worktypes`) prune every open
 * child lane top-down via `(parent, facet, order)`.
 *
 * No seek reads the shape of an index's key: each index is named by the row fields it is declared on
 * ({@link TreeIndexFields}), so a field of any type — an id that is a struct among them — is sought as its index files it.
 *
 * @param seam - The decoded `PlanTreeSeamType`
 * @param indexFields - The row fields each listed plain index is declared on, by index name (`IndexedBindingRead.indexFields`)
 * @param where - Active Slice narrowing map
 * @param parentId - Logical parent node id, as text (`undefined` for the root lane)
 * @param ids - How a seek names the tree's node ids ({@link treeIdLiterals})
 * @returns The index, seek queries, residual in-memory filter, and stable cache key
 * @throws {Error} When `parentId` is a text no id of the tree's ids' type prints as: no node has it, so none is its
 *   child; and when the binding lists the tree's parent index over no fields of the rows
 */
export function planTreeLaneQuery(
    seam: PlanTreeSeamValue,
    indexFields: TreeIndexFields,
    where: Where,
    parentId: string | undefined,
    ids: TreeIdLiterals,
): TreeLaneQuery {
    const parentLit = parentId === undefined ? ids.root : ids.parent(parentId);
    if (parentLit === undefined) {
        throw new Error(`Plan.series.tree "${seam.key}": "${parentId}" is no id of its nodes — a node's id is of the type its \`${seam.parentField}\` field holds an Option of`);
    }

    // Find active facet choices (most specific matching facet last in `seam.facets` wins primary index).
    const activeFacets: { readonly field: string; readonly index: string; readonly fields: readonly string[]; readonly values: readonly string[] }[] = [];
    for (const facet of seam.facets) {
        const choice = where.get(facet.field);
        const fields = indexFields[facet.index];
        if (choice?.type === "values" && choice.value.length > 0 && fields !== undefined) {
            activeFacets.push({ field: facet.field, index: facet.index, fields, values: [...new Set(choice.value)] });
        }
    }
    const primaryFacet = activeFacets[activeFacets.length - 1];

    // Child lane: every child already lives under its narrowed ancestor; apply active facet top-down or plain `by_parent`.
    if (parentId !== undefined) {
        const extra = new Map<string, Choice>();
        for (const f of activeFacets) {
            if (f !== primaryFacet) extra.set(f.field, where.get(f.field)!);
        }
        if (primaryFacet !== undefined) {
            const queries = primaryFacet.values.map((lit) => makeExactQuery(primaryFacet.fields, [parentLit, lit]));
            return {
                indexName: primaryFacet.index,
                queries,
                extraWhere: extra,
                queryKey: `child:${parentId}|${primaryFacet.index}:${primaryFacet.values.join(",")}|ex:${extra.size}`,
            };
        }
        return {
            indexName: seam.parentIndex,
            queries: [makeExactQuery(treeIndexFields(seam, indexFields, seam.parentIndex), [parentLit])],
            extraWhere: extra,
            queryKey: `child:${parentId}|${seam.parentIndex}`,
        };
    }

    // Root lane (`parentId === undefined`): check deepest selected hierarchy level first.
    const sortedHierarchy = [...seam.hierarchy].sort((a, b) => Number(b.level - a.level));
    for (const h of sortedHierarchy) {
        const choice = where.get(h.field);
        if (choice?.type !== "values" || choice.value.length === 0) continue;
        const idxName = h.index.type === "some" ? h.index.value : undefined;
        const idxFields = idxName === undefined ? undefined : indexFields[idxName];
        if (idxName === undefined || idxFields === undefined) continue;
        const vals = [...new Set(choice.value)];
        let queries: SeekQuery[];
        if (idxFields.length >= 2 && stringEqual(idxFields[0]!, h.field) && stringEqual(idxFields[1]!, seam.parentField)) {
            queries = vals.map((v) => makeExactQuery(idxFields, [v, ids.root]));
        } else if (idxFields.length >= 2 && stringEqual(idxFields[0]!, h.field) && stringEqual(idxFields[1]!, seam.levelField)) {
            const levelLit = printInt(h.level);
            queries = vals.map((v) => makeExactQuery(idxFields, [v, levelLit]));
        } else {
            queries = vals.map((v) => makeExactQuery(idxFields, [v]));
        }
        const extra = new Map<string, Choice>();
        for (const [k, c] of where) {
            if (!stringEqual(k, h.field)) extra.set(k, c);
        }
        return {
            indexName: idxName,
            queries,
            extraWhere: extra,
            queryKey: `root:h:${idxName}:${vals.join(",")}|w:${printWhere(new SortedMap([...extra], compareString))}`,
        };
    }

    // Root lane with facet filter (no deeper hierarchy filter chosen).
    if (primaryFacet !== undefined) {
        const queries = primaryFacet.values.map((lit) => makeExactQuery(primaryFacet.fields, [ids.root, lit]));
        const extra = new Map<string, Choice>();
        for (const [k, c] of where) {
            if (!stringEqual(k, primaryFacet.field)) extra.set(k, c);
        }
        return {
            indexName: primaryFacet.index,
            queries,
            extraWhere: extra,
            queryKey: `root:f:${primaryFacet.index}:${primaryFacet.values.join(",")}|w:${printWhere(new SortedMap([...extra], compareString))}`,
        };
    }

    // Root lane with a non-hierarchy, non-facet scalar filter (e.g. `label` on `by_label`): an index led by the field.
    if (where.size > 0) {
        for (const [field, choice] of where) {
            for (const [idxName, idxFields] of Object.entries(indexFields)) {
                if (!stringEqual(idxFields[0] ?? "", field)) continue;
                let queries: SeekQuery[] | undefined;
                if (choice.type === "values" && choice.value.length > 0) {
                    queries = [...new Set(choice.value)].map((v) => makeExactQuery(idxFields, [v]));
                } else if (choice.type === "prefix") {
                    queries = [variant("prefix", choice.value)];
                } else if (choice.type === "range") {
                    queries = [makeRangeQuery([], choice.value.from, choice.value.to)];
                }
                if (queries !== undefined) {
                    const extra = new Map<string, Choice>();
                    for (const [k, c] of where) {
                        if (!stringEqual(k, field)) extra.set(k, c);
                    }
                    return {
                        indexName: idxName,
                        queries,
                        extraWhere: extra,
                        queryKey: `root:s:${idxName}:${printWhere(new SortedMap([...where], compareString))}`,
                    };
                }
            }
        }
    }

    // Default unfiltered root lane: `parent == none` on `parentIndex`.
    return {
        indexName: seam.parentIndex,
        queries: [makeExactQuery(treeIndexFields(seam, indexFields, seam.parentIndex), [ids.root])],
        extraWhere: new Map(where),
        queryKey: `root:all:${seam.parentIndex}`,
    };
}

/** Maps a logical window `[offset, offset + limit)` across one or more index runs. */
function sliceRuns(runs: readonly IndexRun[], offset: number, limit: number): IndexRun[] {
    const out: IndexRun[] = [];
    let skip = offset;
    let need = limit;
    for (const run of runs) {
        const count = Number(run.count);
        if (count <= 0) continue;
        if (skip >= count) {
            skip -= count;
            continue;
        }
        const take = Math.min(need, count - skip);
        if (take > 0) {
            out.push({ found: true, row: run.row + BigInt(skip), count: BigInt(take) });
            need -= take;
        }
        skip = 0;
        if (need <= 0) break;
    }
    return out;
}

/**
 * Normalizes an arbitrary list of index runs into strictly ascending, strictly disjoint
 * `[row, count]` intervals (as `e3-api-server`'s `runsAll` requires) and maps each original
 * run back to its exact `(offset, count)` slice in the returned flat entries array.
 *
 * @param runs - Unsorted or potentially overlapping index runs
 * @returns Strictly ascending, disjoint merged runs plus per-input entry slice offsets
 */
export function normalizeDisjointRuns(runs: readonly IndexRun[]): {
    readonly merged: readonly IndexRun[];
    readonly slices: readonly { readonly offset: number; readonly count: number }[];
} {
    if (runs.length === 0) return { merged: [], slices: [] };
    const indexed = runs.map((run, idx) => ({ idx, row: run.row, count: run.count, end: run.row + run.count }))
        .sort((a, b) => (a.row < b.row ? -1 : a.row > b.row ? 1 : b.end > a.end ? 1 : b.end < a.end ? -1 : 0));
    const merged: IndexRun[] = [];
    const mergedBaseOffset: number[] = [];
    let flatCursor = 0;
    const slices = new Array<{ readonly offset: number; readonly count: number }>(runs.length);
    for (const item of indexed) {
        if (item.count <= 0n) {
            slices[item.idx] = { offset: 0, count: 0 };
            continue;
        }
        const prev = merged[merged.length - 1];
        if (prev !== undefined && item.row <= prev.row + prev.count) {
            const prevEnd = prev.row + prev.count;
            const nextEnd = item.end > prevEnd ? item.end : prevEnd;
            const added = Number(nextEnd - prevEnd);
            merged[merged.length - 1] = { found: true, row: prev.row, count: nextEnd - prev.row };
            flatCursor += added;
            const baseOffset = mergedBaseOffset[merged.length - 1]!;
            slices[item.idx] = { offset: baseOffset + Number(item.row - prev.row), count: Number(item.count) };
        } else {
            const baseOffset = flatCursor;
            merged.push({ found: true, row: item.row, count: item.count });
            mergedBaseOffset.push(baseOffset);
            flatCursor += Number(item.count);
            slices[item.idx] = { offset: baseOffset, count: Number(item.count) };
        }
    }
    return { merged, slices };
}

/** Recursively estimates rows per item at `depth` when `standing` opens `depth` and deeper observed levels. */
function estimateRowsPerItemAtDepth(
    depth: number,
    standing: PlanStanding,
    countByDepth: ReadonlyMap<number, number>,
    extraDepth: number,
): number {
    if (extraDepth >= MAX_ESTIMATE_EXTRA_DEPTH) return 1;
    if (standingFolds(standing, depth) !== false) return 1;
    const childCount = countByDepth.get(depth + 1);
    if (childCount === undefined || childCount <= 0) return 1;
    const childRows = estimateRowsPerItemAtDepth(depth + 1, standing, countByDepth, extraDepth + 1);
    return Math.min(MAX_ESTIMATE_ROWS_PER_ITEM, 1 + childCount * childRows);
}

/**
 * Estimates the pixel height of an unloaded tree lane or window of `count` items at `laneDepth`
 * under the active `standing` fold policy.
 *
 * When `standing` does not expand `laneDepth` (manual click, `Fold all`, or `standing <= laneDepth`),
 * returns the exact flat height `count * defaultRowPx` (preserving zero-bounce single-node expand).
 * When `standing` expands `laneDepth`, multiplies recursively by observed median child counts at
 * deeper open levels so scrollbar thumb drags and viewport height stay stable across deep trees.
 *
 * @param laneDepth - Depth of items inside this lane (`0` = root, `1` = group, `2` = set, …)
 * @param count - Number of items in this unloaded lane or window
 * @param standing - Active standing fold policy (`undefined`, `true`, `false`, or open level count)
 * @param defaultRowPx - Row pitch in pixels (`32` default, `24` dense)
 * @param countByDepth - Observed median child count per child lane depth
 * @returns Estimated total pixel height (at least `count * defaultRowPx`)
 */
export function estimateUnloadedLanePx(
    laneDepth: number,
    count: number,
    standing: PlanStanding,
    defaultRowPx: number,
    countByDepth: ReadonlyMap<number, number>,
): number {
    if (count <= 0) return 0;
    const rowsPerItem = estimateRowsPerItemAtDepth(laneDepth, standing, countByDepth, 0);
    return count * rowsPerItem * defaultRowPx;
}

// ============================================================================
// Framework-free PlanTreeEngine
// ============================================================================

/** Extracts `(series, pathText, ancestors)` tuples once per `seam.render` node output for fast `PlanNestedMoved` matching. */
function entryPathsOf(wireRows: readonly PlanWireRow[]): readonly { readonly series: string; readonly pathText: string; readonly ancestors: readonly string[] }[] {
    const out: { readonly series: string; readonly pathText: string; readonly ancestors: readonly string[] }[] = [];
    for (const row of wireRows) {
        if (row.id.type !== "entry") continue;
        const path = row.id.value.path;
        const pathText = printPathText(path);
        const ancestors: string[] = [];
        for (let len = 1; len < path.length; len++) ancestors.push(printPathText(path.slice(0, len)));
        out.push({ series: row.id.value.series, pathText, ancestors });
    }
    return out;
}

/** Whether a cached node's wire rows are affected by a {@link PlanNestedMoved} delta. */
function nodeMatchesMoved(node: RenderedTreeNode, moved: PlanNestedMoved): boolean {
    for (const ep of node.entryPaths) {
        if (moved.series.has(ep.series)) return true;
        if (moved.at.has(ep.pathText) || moved.under.has(ep.pathText)) return true;
        if (moved.under.size > 0) {
            for (const anc of ep.ancestors) if (moved.under.has(anc)) return true;
        }
    }
    return false;
}

/** Cached raw entries and rendered nodes of one window within a `TreeLane`. */
interface CachedTreeWindow {
    /** Raw carried entries (`{ id: recordKey, entry: bytes }`) plus raw decoded `(key, row)`. */
    readonly carried: readonly CarriedEntry[];
    readonly rawEntries: readonly { readonly recordKey: string; readonly key: unknown; readonly row: unknown }[];
    /** Structural East render signature (`rev|drafts|hidden|pick`) requiring a full window `seam.render`. */
    eastKey: string;
    /** `PlanNestedLead.stamp` last reflected in `nodes`'s `wireRows` (`0` when rendered before any nested lead). */
    nestedStamp: number;
    /** Pure-JS event overlay & layout signature (`eventLead|hidden|defaultRowPx|parentRowKey`). */
    eventKey: string;
    /** Rendered nodes cached for this window. */
    nodes: readonly RenderedTreeNode[];
    /** Last access tick for LRU eviction. */
    lastUsed: number;
}

/** Per-parent lazy lane state inside `PlanTreeEngine`. */
interface TreeLane {
    readonly laneId: string;
    parentRowKey: RowKey | undefined;
    depth: number;
    /** Optional unfiltered child-count hint from the parent node so Frame 1 reserves exact height during `seekAll`. */
    hintCount: number | undefined;
    query: TreeLaneQuery;
    runs: readonly IndexRun[] | undefined;
    total: number | undefined;
    readonly windows: Map<number, CachedTreeWindow>;
    /** Exact last measured pixel span (including open descendants) per window so eviction never shrinks `gridH`. */
    readonly windowSpanPx: Map<number, number>;
    readonly pinnedWindows: Set<number>;
    error: string | undefined;
}

/** Inputs passed on each evaluation pass of {@link PlanTreeEngine.read}. */
export interface PlanTreeReadInput {
    readonly seam: PlanTreeSeamValue;
    readonly where: Where;
    readonly narrowingKey: string;
    readonly collapsed: ReadonlySet<RowKey>;
    readonly standing: PlanStanding | undefined;
    readonly overrides: ReadonlyMap<RowKey, boolean>;
    readonly nestedLead: PlanNestedLead | undefined;
    readonly drafted: ReadonlyMap<string, Uint8Array>;
    readonly draftsVersion: number;
    readonly events: PlanEventRows | undefined;
    readonly eventLead: PlanEventLead | undefined;
    readonly hidden: readonly string[];
    readonly landings: readonly PlanLandingValue[];
    readonly defaultRowPx: number;
    readonly pickVersion: number;
}

/** Raw snapshot returned by {@link PlanTreeEngine.read} (before React callbacks are attached). */
type PlanTreeEngineOutput = Omit<PlanTreeSnapshot, "recordKeyOf" | "reportViewport" | "jumpToPath" | "retry">;

/** Checks whether two {@link PlanTreeEngineOutput} snapshots are structurally identical so unchanged re-reads preserve object identity. */
function sameTreeOutput(a: PlanTreeEngineOutput, b: PlanTreeEngineOutput): boolean {
    if (a.narrowing !== b.narrowing || a.loading !== b.loading || a.replacing !== b.replacing
        || a.error !== b.error || a.rootTotal !== b.rootTotal || a.maxDepth !== b.maxDepth) return false;
    if (a.rows.length !== b.rows.length || a.items.length !== b.items.length
        || a.hasChildren.size !== b.hasChildren.size || a.childCounts.size !== b.childCounts.size
        || a.origin.size !== b.origin.size || a.meta.size !== b.meta.size) return false;
    for (let i = 0; i < a.rows.length; i++) {
        if (a.rows[i] !== b.rows[i]) return false;
    }
    for (let i = 0; i < a.items.length; i++) {
        const ai = a.items[i]!;
        const bi = b.items[i]!;
        if (ai.kind !== bi.kind) return false;
        if (ai.kind === "row" && bi.kind === "row") {
            if (ai.row !== bi.row) return false;
        } else if (ai.kind === "band" && bi.kind === "band") {
            if (ai.band.lane !== bi.band.lane || ai.band.from !== bi.band.from || ai.band.to !== bi.band.to
                || ai.band.px !== bi.band.px || ai.band.at !== bi.band.at || ai.band.depth !== bi.band.depth
                || ai.band.parentKey !== bi.band.parentKey
                || ai.band.loading?.from !== bi.band.loading?.from
                || ai.band.loading?.to !== bi.band.loading?.to) return false;
        } else if (ai.kind === "failed" && bi.kind === "failed") {
            if (ai.failure.lane !== bi.failure.lane || ai.failure.error !== bi.failure.error
                || ai.failure.px !== bi.failure.px) return false;
        }
    }
    for (const k of a.hasChildren) if (!b.hasChildren.has(k)) return false;
    for (const [k, v] of a.childCounts) if (b.childCounts.get(k) !== v) return false;
    for (const [k, v] of a.origin) {
        const bv = b.origin.get(k);
        if (bv === undefined || bv.block !== v.block || bv.w !== v.w) return false;
    }
    for (const [k, v] of a.meta) if (b.meta.get(k) !== v) return false;
    return true;
}

/**
 * Framework-free state machine driving `Plan.series.tree` reads, caching,
 * viewport-bounded lane concurrency, LRU eviction, pinned ancestors, and
 * minimal-RTT `jumpToPath`.
 */
export class PlanTreeEngine {
    private revision: string | undefined;
    private narrowingKey = "";
    private readonly lanes = new Map<string, TreeLane>();
    private readonly latchedDepthCount = new Map<number, number>();
    private readonly pinnedAncestors = new Map<string, RenderedTreeNode>();
    private readonly pinnedNodeIds = new Set<string>();
    private readonly rowBytesCache = new WeakMap<object, Uint8Array>();
    private lastStanding: PlanStanding | undefined;
    private lastDefaultRowPx: number | undefined;
    private hasScrolled = false;
    private tick = 0;
    private viewTopPx = 0;
    private viewBottomPx = DEFAULT_VIEWPORT_PX;
    private lastReportedIdleBandsKey = "";
    private lastOutput: PlanTreeEngineOutput | undefined;
    private lastSettled: {
        rows: readonly PlanRowValue[];
        items: readonly PlanTreeBodyEntry[];
        meta: ReadonlyMap<RowKey, TreeRowMeta>;
        hasChildren: ReadonlySet<RowKey>;
        childCounts: ReadonlyMap<RowKey, number>;
        origin: ReadonlyMap<RowKey, PlanRowOrigin>;
        rootTotal: number | undefined;
        maxDepth: number;
    } | undefined;
    private lastBinding: IndexedBindingRead | undefined;
    private lastSeam: PlanTreeSeamValue | undefined;
    private lastRenderDeps: {
        cells: Uint8Array;
        shading: ValueTypeOf<typeof PlanNestedShadingType>;
        drafted: ReadonlyMap<string, Uint8Array>;
        events: PlanEventRows | undefined;
        eventLead: PlanEventLead | undefined;
        hidden: readonly string[];
        defaultRowPx: number;
    } | undefined;

    /** Updates the viewport pixel range from `VirtualRows`'s range report. Returns `true` when demand moved enough to re-read. */
    reportViewport(
        range: { readonly startIndex: number; readonly endIndex: number },
        items: readonly PlanBodyItem[],
        heights: readonly number[],
        viewportPx?: number,
        scrollTopPx?: number,
    ): boolean {
        const minSpan = viewportPx !== undefined && viewportPx > 0 ? viewportPx : DEFAULT_VIEWPORT_PX;
        let nextTop: number;
        let nextBottom: number;
        if (scrollTopPx !== undefined && viewportPx !== undefined && viewportPx > 0) {
            nextTop = Math.max(0, scrollTopPx - VIEWPORT_OVERSCAN_PX);
            nextBottom = scrollTopPx + minSpan + VIEWPORT_OVERSCAN_PX;
        } else {
            let top = 0;
            for (let i = 0; i < range.startIndex && i < heights.length; i++) top += heights[i] ?? 0;
            // Bound viewport span strictly to `minSpan` even when `range` contains a tall unloaded band
            // so opening a 160-node or 1,000-node container only demands O(viewport) windows.
            nextTop = Math.max(0, top - VIEWPORT_OVERSCAN_PX);
            nextBottom = top + minSpan + VIEWPORT_OVERSCAN_PX;
        }
        const moved = Math.abs(nextTop - this.viewTopPx) >= VIEWPORT_MOVE_THRESHOLD_PX
            || Math.abs(nextBottom - this.viewBottomPx) >= VIEWPORT_MOVE_THRESHOLD_PX;
        // Only wake for visible *idle* bands (not already in flight) and deduplicate repeated reports
        // for the same idle band set so `VirtualRows`'s layout effect never loops.
        let idleKey = "";
        for (let i = range.startIndex; i <= range.endIndex && i < items.length; i++) {
            const it = items[i];
            if (it?.kind === "band" && it.band.loading === undefined) {
                idleKey += `${it.band.lane ?? String(it.band.from)}:${it.band.from}-${it.band.to}|`;
            }
        }
        const newIdleBand = idleKey.length > 0 && idleKey !== this.lastReportedIdleBandsKey;
        if (!moved && !newIdleBand) return false;
        if ((scrollTopPx ?? nextTop) > 0) this.hasScrolled = true;
        this.viewTopPx = nextTop;
        this.viewBottomPx = nextBottom;
        this.lastReportedIdleBandsKey = idleKey;
        return true;
    }

    /** Retries failed reads on the underlying binding and clears cached lane errors. */
    retry(): void {
        for (const lane of this.lanes.values()) lane.error = undefined;
        this.lastReportedIdleBandsKey = "";
        this.lastBinding?.askAgain();
    }

    /** Clears all cached lanes and pinned ancestors (e.g. on record revision or narrowing change). */
    private resetLanes(keepPinned: boolean): void {
        this.lanes.clear();
        this.latchedDepthCount.clear();
        this.hasScrolled = false;
        this.lastReportedIdleBandsKey = "";
        if (!keepPinned) {
            this.pinnedAncestors.clear();
            this.pinnedNodeIds.clear();
        }
    }

    /**
     * Computes observed median child counts per depth from sought lanes and (when unfiltered)
     * resident `childCount` hints. Refines freely while at the top of the tree (`viewTopPx === 0`),
     * then freezes already-latched depths while scrolled so off-screen bands above the viewport
     * never shift height during scrolling.
     */
    private updateLatchedDepthCounts(hasActiveFilter: boolean): void {
        const samples = new Map<number, number[]>();
        const addSample = (depth: number, count: number): void => {
            if (count <= 0) return;
            const arr = samples.get(depth);
            if (arr !== undefined) arr.push(count);
            else samples.set(depth, [count]);
        };
        for (const lane of this.lanes.values()) {
            if (lane.total !== undefined && lane.total > 0) {
                addSample(lane.depth, lane.total);
            } else if (!hasActiveFilter && lane.hintCount !== undefined && lane.hintCount > 0) {
                addSample(lane.depth, lane.hintCount);
            }
            if (!hasActiveFilter) {
                for (const win of lane.windows.values()) {
                    for (const node of win.nodes) {
                        if (node.meta.hasChildren && node.meta.childCount !== undefined && node.meta.childCount > 0) {
                            addSample(lane.depth + 1, node.meta.childCount);
                        }
                    }
                }
            }
        }
        const canRefine = !this.hasScrolled && this.viewTopPx === 0;
        for (const [depth, vals] of samples) {
            if (!canRefine && this.latchedDepthCount.has(depth)) continue;
            vals.sort((a, b) => a - b);
            const mid = Math.floor(vals.length / 2);
            const median = vals.length % 2 === 1
                ? vals[mid]!
                : Math.round((vals[mid - 1]! + vals[mid]!) / 2);
            if (median > 0) this.latchedDepthCount.set(depth, median);
        }
    }

    /** Encodes a raw decoded row object to beast2 v2 bytes, memoized by object identity. */
    private encodeRow(binding: IndexedBindingRead, rowObj: unknown): Uint8Array {
        if (typeof rowObj === "object" && rowObj !== null) {
            const cached = this.rowBytesCache.get(rowObj);
            if (cached !== undefined) return cached;
        }
        const bytes = encodeBeast2For(binding.row)(rowObj as never);
        if (typeof rowObj === "object" && rowObj !== null) this.rowBytesCache.set(rowObj, bytes);
        return bytes;
    }

    /** Materializes canvas rows from raw `seam.render` wire rows (pure-JS event overlay + uniform tree row height + parent patch). */
    private materializeRows(
        wireRows: readonly PlanWireRow[],
        parentRowKey: RowKey | undefined,
        events: PlanEventRows | undefined,
        eventLead: PlanEventLead | undefined,
        hidden: readonly string[],
        defaultRowPx: number,
    ): PlanRowValue[] {
        const placed = events !== undefined && eventLead !== undefined
            ? placeTreeWireRows(wireRows, events, eventLead, hidden)
            : wireRows;
        const uniformGroupHeight = some(`${defaultRowPx}px`);
        return toCanvasRows(placed, 0).map((row) => {
            // Attach the node's own top-level row(s) directly beneath its parent tree row, and keep
            // non-explicitly-sized group rows at `defaultRowPx` so collapsed/expanded groups, branches,
            // resources, charts, leaf work-types, and loading bands share a consistent zero-bounce pitch.
            const nextParent = row.parent.type === "none" && parentRowKey !== undefined ? some(parentRowKey) : row.parent;
            const nextHeight = row.kind.type === "group" && row.height.type === "none" ? uniformGroupHeight : row.height;
            if (Object.is(nextParent, row.parent) && Object.is(nextHeight, row.height)) return row;
            return { ...row, parent: nextParent, height: nextHeight };
        });
    }

    /** Renders a batch of `CarriedEntry`s through `seam.render`, joins events if present, normalizes uniform tree row height, and patches `parentRowKey`. */
    private renderNodes(
        seam: PlanTreeSeamValue,
        carried: readonly CarriedEntry[],
        rawEntries: readonly { readonly recordKey: string; readonly key: unknown; readonly row: unknown }[],
        parentRowKey: RowKey | undefined,
        cells: Uint8Array,
        shading: ValueTypeOf<typeof PlanNestedShadingType>,
        drafted: ReadonlyMap<string, Uint8Array>,
        events: PlanEventRows | undefined,
        eventLead: PlanEventLead | undefined,
        hidden: readonly string[],
        defaultRowPx: number,
    ): RenderedTreeNode[] {
        if (carried.length === 0) return [];
        const rawOutputs = seam.render([...carried], cells, drafted as ValueTypeOf<typeof DictType<StringType, BlobType>>, shading);
        planTreeProbe?.({ kind: "render", count: rawOutputs.length });
        const rawByRecordKey = new Map(rawEntries.map((e) => [e.recordKey, e] as const));
        const out: RenderedTreeNode[] = [];
        for (const nodeOut of rawOutputs) {
            const canvasRows = this.materializeRows(nodeOut.rows, parentRowKey, events, eventLead, hidden, defaultRowPx);
            if (canvasRows.length === 0) continue;
            const raw = rawByRecordKey.get(nodeOut.recordKey);
            const meta: TreeRowMeta = {
                recordKey: nodeOut.recordKey,
                nodeId: nodeOut.nodeId,
                parentId: nodeOut.parentId.type === "some" ? nodeOut.parentId.value : undefined,
                path: nodeOut.path,
                level: Number(nodeOut.level),
                hasChildren: nodeOut.hasChildren,
                childCount: nodeOut.childCount.type === "some" ? Number(nodeOut.childCount.value) : undefined,
            };
            out.push({
                meta,
                wireRows: nodeOut.rows,
                entryPaths: entryPathsOf(nodeOut.rows),
                primaryRow: canvasRows[0]!,
                rows: canvasRows,
                rawRow: raw?.row,
                rawKey: raw?.key,
            });
        }
        return out;
    }

    /** Resolves whether a resident container row is expanded under the current controller fold state. */
    private isRowExpanded(
        row: PlanRowValue,
        depth: number,
        input: Pick<PlanTreeReadInput, "collapsed" | "standing" | "overrides">,
    ): boolean {
        if (input.overrides.has(row.key)) return !input.overrides.get(row.key)!;
        if (input.standing === true) return false;
        if (input.standing === false) return true;
        if (typeof input.standing === "number") return !standingFolds(input.standing, depth);
        if (input.collapsed.has(row.key)) return false;
        return !row.collapsed;
    }

    /** Ensures a lane exists and keeps its query aligned with the active `where`. */
    private ensureLane(
        laneId: string,
        parentRowKey: RowKey | undefined,
        depth: number,
        seam: PlanTreeSeamValue,
        binding: IndexedBindingRead,
        where: Where,
        hintCount?: number,
    ): TreeLane {
        const parentId = laneId === ROOT_LANE_ID ? undefined : laneId;
        const query = planTreeLaneQuery(seam, binding.indexFields, where, parentId, treeIdLiterals(binding.row, seam.parentField));
        const existing = this.lanes.get(laneId);
        if (existing !== undefined && existing.query.queryKey === query.queryKey) {
            existing.parentRowKey = parentRowKey;
            existing.depth = depth;
            if (hintCount !== undefined) existing.hintCount = hintCount;
            return existing;
        }
        const lane: TreeLane = {
            laneId,
            parentRowKey,
            depth,
            hintCount,
            query,
            runs: undefined,
            total: undefined,
            windows: new Map(),
            windowSpanPx: new Map(),
            pinnedWindows: existing?.pinnedWindows ?? new Set(),
            error: undefined,
        };
        this.lanes.set(laneId, lane);
        return lane;
    }

    /**
     * Executes one tracked read pass of the tree:
     * 1. Checks revision / narrowing invalidations.
     * 2. Walks resident tree structure in DFS order to determine viewport-demanded
     *    lane seeks and window fetches (bounded by `MAX_CONCURRENT_LANES`).
     * 3. Batches all pending `seekAll` and `runsAll` calls per index.
     * 4. Re-renders only windows whose entries, nested cells, shading, drafts, or
     *    events moved, assembles `rows`, `items`, `meta`, `hasChildren`, `childCounts`,
     *    and `origin`, and evicts far-off LRU windows beyond `MAX_TREE_WINDOWS`.
     */
    read(input: PlanTreeReadInput): Omit<PlanTreeSnapshot, "recordKeyOf" | "reportViewport" | "jumpToPath" | "retry"> {
        const { seam, where, narrowingKey, defaultRowPx } = input;
        const binding = indexedBindingOf(seam.source);
        this.lastBinding = binding;
        this.lastSeam = seam;

        if (binding === undefined) {
            return {
                rows: EMPTY_ROWS, items: EMPTY_ITEMS, meta: EMPTY_META, hasChildren: EMPTY_SET,
                childCounts: EMPTY_COUNTS, origin: EMPTY_ORIGIN, narrowing: narrowingKey,
                rootTotal: undefined, loading: false, replacing: false,
                error: `Plan.series.tree "${seam.key}": rows source "${seam.source}" is not bound in this runtime`,
                maxDepth: seam.hierarchy.length,
            };
        }

        const revOpt = binding.handle.revision();
        const rev = revOpt.type === "some" ? revOpt.value : undefined;
        const narrowingChanged = !stringEqual(narrowingKey, this.narrowingKey);
        const revChanged = rev !== undefined && this.revision !== undefined && !stringEqual(rev, this.revision);
        if (narrowingChanged) {
            this.narrowingKey = narrowingKey;
            this.resetLanes(false);
        } else if (revChanged) {
            this.revision = rev;
            this.resetLanes(false);
        } else if (rev !== undefined && this.revision === undefined) {
            this.revision = rev;
        }
        if (input.standing !== this.lastStanding || defaultRowPx !== this.lastDefaultRowPx) {
            this.lastStanding = input.standing;
            this.lastDefaultRowPx = defaultRowPx;
            for (const lane of this.lanes.values()) lane.windowSpanPx.clear();
        }

        const cells = input.nestedLead?.cells ?? EMPTY_CELLS;
        const shading = input.nestedLead?.shading ?? EMPTY_SHADING;
        const drafted = input.drafted;
        const events = input.events;
        const eventLead = input.eventLead;
        const hidden = input.hidden;
        this.lastRenderDeps = { cells, shading, drafted, events, eventLead, hidden, defaultRowPx };

        const pageSize = Math.max(1, Number(seam.lanePageSize));
        const hasActiveFilter = where.size > 0;
        const printKey = keyTextPrinterOf(binding.key);
        const hiddenKey = hidden.join(",");
        const eastSig = `${rev ?? ""}|${input.draftsVersion}|${hiddenKey}|${input.pickVersion}`;
        const currentNestedStamp = input.nestedLead?.stamp ?? 0;
        const baseEventSig = `${eventLead?.version ?? 0}|${eventLead?.period ?? ""}|${hiddenKey}|${defaultRowPx}`;

        const rootLane = this.ensureLane(ROOT_LANE_ID, undefined, 0, seam, binding, where);

        // Two-pass convergence within a single tracked read:
        // Pass 1 discovers needed seeks & window fetches and invokes `seekAll` / `runsAll` (synchronous hits resolve immediately).
        // Pass 2 re-walks if any synchronous cache hits populated new lanes/windows so the snapshot reflects them in one render.
        let loading = false;
        let firstError: string | undefined;
        const activeLanes = new Set<string>([ROOT_LANE_ID]);
        const keptWindows = new Set<string>();

        const unloadedWindowPx = (lane: TreeLane, w: number, winCount: number): number =>
            lane.windowSpanPx.get(w)
            ?? estimateUnloadedLanePx(lane.depth, winCount, input.standing, defaultRowPx, this.latchedDepthCount);

        for (let pass = 0; pass < 2; pass++) {
            this.updateLatchedDepthCounts(hasActiveFilter);
            loading = false;
            activeLanes.clear();
            activeLanes.add(ROOT_LANE_ID);
            keptWindows.clear();
            const needSeek: TreeLane[] = [];
            const needRuns: { readonly lane: TreeLane; readonly w: number; readonly runs: readonly IndexRun[] }[] = [];
            let concurrentBudget = MAX_CONCURRENT_LANES;
            let yPx = 0;

            const demandLane = (lane: TreeLane): boolean => {
                activeLanes.add(lane.laneId);
                if (lane.runs === undefined) {
                    const isRootOrPinned = lane.laneId === ROOT_LANE_ID || lane.pinnedWindows.size > 0;
                    const laneEstPx = estimateUnloadedLanePx(
                        lane.depth, lane.hintCount ?? 1, input.standing, defaultRowPx, this.latchedDepthCount,
                    );
                    const inView = yPx + laneEstPx >= this.viewTopPx && yPx <= this.viewBottomPx;
                    if (isRootOrPinned || (inView && concurrentBudget > 0)) {
                        if (!isRootOrPinned) concurrentBudget -= 1;
                        needSeek.push(lane);
                        loading = true;
                    }
                    yPx += laneEstPx;
                    return inView;
                }
                const total = lane.total ?? 0;
                if (total === 0) return false;
                const numWindows = Math.ceil(total / pageSize);
                let laneIntersectsView = false;
                for (let w = 0; w < numWindows; w++) {
                    const winCount = Math.min(pageSize, total - w * pageSize);
                    const cached = lane.windows.get(w);
                    if (cached !== undefined) {
                        const windowEventKey = `${baseEventSig}|p:${lane.parentRowKey ?? ""}`;
                        // Structural changes (drafts, hidden series, revision) always require a full East render.
                        if (cached.eastKey !== eastSig) {
                            cached.nodes = this.renderNodes(
                                seam, cached.carried, cached.rawEntries, lane.parentRowKey,
                                cells, shading, drafted, events, eventLead, hidden, defaultRowPx,
                            );
                            cached.eastKey = eastSig;
                            cached.nestedStamp = currentNestedStamp;
                            cached.eventKey = windowEventKey;
                        }
                        // Walk resident nodes first to compute exact viewport intersection BEFORE doing any
                        // nested refill or event overlay work — off-screen windows pay 0 ms CPU!
                        const winStartY = yPx;
                        let ownIntersectsView = false;
                        let childIntersectsView = false;
                        for (let ni = 0; ni < cached.nodes.length; ni++) {
                            const node = cached.nodes[ni]!;
                            const nodeTop = yPx;
                            const nodeBottom = yPx + node.rows.length * defaultRowPx;
                            yPx = nodeBottom;
                            if (nodeBottom >= this.viewTopPx && nodeTop <= this.viewBottomPx) {
                                ownIntersectsView = true;
                            }
                            if (!node.meta.hasChildren) continue;
                            if (!this.isRowExpanded(node.primaryRow, lane.depth, input)) continue;
                            const hintCount = (!hasActiveFilter && node.meta.childCount !== undefined && node.meta.childCount > 0)
                                ? node.meta.childCount : undefined;
                            const isPinnedChild = this.pinnedNodeIds.has(node.meta.nodeId);
                            const childExists = this.lanes.has(node.meta.nodeId);
                            const childEstPx = estimateUnloadedLanePx(
                                lane.depth + 1, hintCount ?? 1, input.standing, defaultRowPx, this.latchedDepthCount,
                            );
                            const childInView = yPx + childEstPx >= this.viewTopPx && yPx <= this.viewBottomPx;
                            if (childExists || isPinnedChild || (childInView && concurrentBudget > 0)) {
                                const childLane = this.ensureLane(node.meta.nodeId, node.primaryRow.key, lane.depth + 1, seam, binding, where, hintCount);
                                if (demandLane(childLane)) childIntersectsView = true;
                            } else {
                                yPx += childEstPx;
                            }
                        }
                        lane.windowSpanPx.set(w, yPx - winStartY);
                        if (ownIntersectsView || childIntersectsView) {
                            laneIntersectsView = true;
                            cached.lastUsed = ++this.tick;
                            keptWindows.add(`${lane.laneId}\0${w}`);
                        }
                        if (ownIntersectsView) {
                            // Incremental nested refill: only re-run East `seam.render` on the dirty nodes
                            // whose nested cells/shading actually moved since `cached.nestedStamp`.
                            if (cached.nestedStamp !== currentNestedStamp) {
                                const moved = cached.nestedStamp > 0 && input.nestedLead !== undefined
                                    ? input.nestedLead.since(cached.nestedStamp)
                                    : undefined;
                                if (moved !== undefined && movedNothing(moved)) {
                                    cached.nestedStamp = currentNestedStamp;
                                } else {
                                    const dirtySet = new Set<number>();
                                    if (moved !== undefined) {
                                        for (let ni = 0; ni < cached.nodes.length; ni++) {
                                            if (nodeMatchesMoved(cached.nodes[ni]!, moved)) dirtySet.add(ni);
                                        }
                                    } else {
                                        for (let ni = 0; ni < cached.carried.length; ni++) dirtySet.add(ni);
                                    }
                                    if (dirtySet.size > 0 && dirtySet.size < cached.carried.length && cached.nodes.length === cached.carried.length) {
                                        const dirtyIndices = [...dirtySet];
                                        const dirtyCarried = dirtyIndices.map((i) => cached.carried[i]!);
                                        const dirtyRaw = dirtyIndices.map((i) => cached.rawEntries[i]!);
                                        const refilled = this.renderNodes(
                                            seam, dirtyCarried, dirtyRaw, lane.parentRowKey,
                                            cells, shading, drafted, events, eventLead, hidden, defaultRowPx,
                                        );
                                        const byRk = new Map(refilled.map((n) => [n.meta.recordKey, n] as const));
                                        cached.nodes = cached.nodes.map((existing, i) => (
                                            dirtySet.has(i) ? (byRk.get(existing.meta.recordKey) ?? existing) : existing
                                        ));
                                    } else if (dirtySet.size > 0) {
                                        cached.nodes = this.renderNodes(
                                            seam, cached.carried, cached.rawEntries, lane.parentRowKey,
                                            cells, shading, drafted, events, eventLead, hidden, defaultRowPx,
                                        );
                                        cached.eventKey = windowEventKey;
                                    }
                                    cached.nestedStamp = currentNestedStamp;
                                }
                            }
                            // Pure-JS event overlay / density refresh: ZERO East `seam.render` calls!
                            if (cached.eventKey !== windowEventKey) {
                                cached.nodes = cached.nodes.map((node) => {
                                    const canvasRows = this.materializeRows(node.wireRows, lane.parentRowKey, events, eventLead, hidden, defaultRowPx);
                                    if (canvasRows.length === 0) return node;
                                    return { ...node, primaryRow: canvasRows[0]!, rows: canvasRows };
                                });
                                cached.eventKey = windowEventKey;
                            }
                        }
                    } else {
                        const winTop = yPx;
                        const winBottom = yPx + unloadedWindowPx(lane, w, winCount);
                        yPx = winBottom;
                        const intersects = winBottom >= this.viewTopPx && winTop <= this.viewBottomPx;
                        if (intersects) laneIntersectsView = true;
                        const pinned = lane.pinnedWindows.has(w);
                        if (pinned || (intersects && (lane.laneId === ROOT_LANE_ID || concurrentBudget > 0))) {
                            if (!pinned && lane.laneId !== ROOT_LANE_ID) concurrentBudget -= 1;
                            const sliced = sliceRuns(lane.runs, w * pageSize, winCount);
                            if (sliced.length > 0) {
                                needRuns.push({ lane, w, runs: sliced });
                                keptWindows.add(`${lane.laneId}\0${w}`);
                                loading = true;
                            }
                        }
                    }
                }
                return laneIntersectsView;
            };

            demandLane(rootLane);

            let progressed = false;

            // Batch all pending `seekAll` calls by indexName.
            if (needSeek.length > 0) {
                const byIndex = new Map<string, TreeLane[]>();
                for (const lane of needSeek) {
                    const list = byIndex.get(lane.query.indexName);
                    if (list !== undefined) list.push(lane);
                    else byIndex.set(lane.query.indexName, [lane]);
                }
                for (const [indexName, batchLanes] of byIndex) {
                    const allQueries: SeekQuery[] = [];
                    const spans: { readonly lane: TreeLane; readonly start: number; readonly count: number }[] = [];
                    for (const lane of batchLanes) {
                        spans.push({ lane, start: allQueries.length, count: lane.query.queries.length });
                        for (const q of lane.query.queries) allQueries.push(q);
                    }
                    try {
                        const ans = binding.batches.seekAll(indexName, allQueries);
                        if (ans.type === "some") {
                            planTreeProbe?.({ kind: "seek", indexName, count: allQueries.length, activeLanes: this.lanes.size });
                            for (const sp of spans) {
                                const runs: IndexRun[] = [];
                                let total = 0;
                                for (let i = 0; i < sp.count; i++) {
                                    const r = ans.value[sp.start + i];
                                    if (r !== undefined && r.found && r.count > 0n) {
                                        runs.push({ found: true, row: r.row, count: r.count });
                                        total += Number(r.count);
                                    }
                                }
                                sp.lane.runs = runs;
                                sp.lane.total = total;
                                sp.lane.error = undefined;
                                progressed = true;
                            }
                        }
                    } catch (err) {
                        const msg = err instanceof Error ? err.message : String(err);
                        firstError ??= msg;
                        for (const lane of batchLanes) lane.error = msg;
                    }
                }
            }

            // Batch all pending `runsAll` calls by indexName.
            if (needRuns.length > 0) {
                const byIndex = new Map<string, typeof needRuns>();
                for (const req of needRuns) {
                    const list = byIndex.get(req.lane.query.indexName);
                    if (list !== undefined) list.push(req);
                    else byIndex.set(req.lane.query.indexName, [req]);
                }
                for (const [indexName, batchReqs] of byIndex) {
                    const flatRuns: IndexRun[] = [];
                    const reqRunRanges: { readonly req: (typeof needRuns)[number]; readonly fromIdx: number; readonly toIdx: number }[] = [];
                    for (const req of batchReqs) {
                        const fromIdx = flatRuns.length;
                        for (const r of req.runs) flatRuns.push(r);
                        reqRunRanges.push({ req, fromIdx, toIdx: flatRuns.length });
                    }
                    // `e3-api-server` requires `runsAll` intervals to be strictly ascending and disjoint;
                    // tree lanes in DFS order (e.g. mixed depths or sibling roots) are not row-ordered.
                    const { merged, slices } = normalizeDisjointRuns(flatRuns);
                    try {
                        const ans = binding.batches.runsAll(indexName, [...merged]);
                        if (ans.type === "some") {
                            planTreeProbe?.({ kind: "runs", indexName, count: merged.length, activeLanes: this.lanes.size });
                            const entries = ans.value as readonly IndexEntry[];
                            for (const sp of reqRunRanges) {
                                const seenKeys = new Set<string>();
                                const carried: CarriedEntry[] = [];
                                const rawEntries: { readonly recordKey: string; readonly key: unknown; readonly row: unknown }[] = [];
                                for (let rIdx = sp.fromIdx; rIdx < sp.toIdx; rIdx++) {
                                    const sl = slices[rIdx]!;
                                    for (let j = 0; j < sl.count; j++) {
                                        const entry = entries[sl.offset + j];
                                        if (entry === undefined || entry.row.type !== "some") continue;
                                        const rk = printKey(entry.key);
                                        if (seenKeys.has(rk)) continue;
                                        seenKeys.add(rk);
                                        if (!matchesExtraWhere(entry.row.value, binding.row, sp.req.lane.query.extraWhere)) continue;
                                        const bytes = this.encodeRow(binding, entry.row.value);
                                        carried.push({ id: rk, entry: bytes });
                                        rawEntries.push({ recordKey: rk, key: entry.key, row: entry.row.value });
                                    }
                                }
                                const windowEventKey = `${baseEventSig}|p:${sp.req.lane.parentRowKey ?? ""}`;
                                const nodes = this.renderNodes(
                                    seam, carried, rawEntries, sp.req.lane.parentRowKey,
                                    cells, shading, drafted, events, eventLead, hidden, defaultRowPx,
                                );
                                sp.req.lane.windows.set(sp.req.w, {
                                    carried, rawEntries, eastKey: eastSig, nestedStamp: currentNestedStamp,
                                    eventKey: windowEventKey, nodes, lastUsed: ++this.tick,
                                });
                                sp.req.lane.error = undefined;
                                progressed = true;
                            }
                        }
                    } catch (err) {
                        const msg = err instanceof Error ? err.message : String(err);
                        firstError ??= msg;
                        for (const req of batchReqs) req.lane.error = msg;
                    }
                }
            }

            if (!progressed) break;
            this.lastReportedIdleBandsKey = "";
        }

        // Evict least-recently-used windows beyond MAX_TREE_WINDOWS (never evicting viewport-demanded or root window 0).
        this.evictExcessWindows(keptWindows);

        // If a new Slice filter is replacing old rows and the root lane hasn't landed its first response yet,
        // retain the last settled tree rows so the canvas stays stable (`replacing: true`).
        if (rootLane.runs === undefined && this.lastSettled !== undefined && firstError === undefined) {
            const candidate: PlanTreeEngineOutput = {
                ...this.lastSettled,
                narrowing: narrowingKey,
                loading: true,
                replacing: true,
                error: undefined,
            };
            if (this.lastOutput !== undefined && sameTreeOutput(this.lastOutput, candidate)) return this.lastOutput;
            this.lastOutput = candidate;
            return candidate;
        }

        // Assemble final DFS rows, interleaved body entries, meta, hasChildren, childCounts, and origin.
        let assembledRows: PlanRowValue[] = [];
        const assembledItems: PlanTreeBodyEntry[] = [];
        const meta = new Map<RowKey, TreeRowMeta>();
        const hasChildren = new Set<RowKey>();
        const childCounts = new Map<RowKey, number>();
        const emittedRowKeys = new Set<RowKey>();
        let maxDepth = seam.hierarchy.length;

        const emitNode = (node: RenderedTreeNode, laneDepth: number): void => {
            if (laneDepth > maxDepth) maxDepth = laneDepth;
            for (const row of node.rows) {
                if (!emittedRowKeys.has(row.key)) {
                    emittedRowKeys.add(row.key);
                    assembledRows.push(row);
                    assembledItems.push({ kind: "row", row });
                    meta.set(row.key, node.meta);
                }
            }
            if (node.meta.hasChildren) {
                hasChildren.add(node.primaryRow.key);
                const childLane = this.lanes.get(node.meta.nodeId);
                if (childLane?.total !== undefined) {
                    childCounts.set(node.primaryRow.key, childLane.total);
                } else if (!hasActiveFilter && node.meta.childCount !== undefined) {
                    childCounts.set(node.primaryRow.key, node.meta.childCount);
                }
            }
        };

        const assembleLane = (lane: TreeLane): void => {
            if (lane.error !== undefined) {
                firstError ??= lane.error;
                assembledItems.push({
                    kind: "failed",
                    failure: {
                        block: 0,
                        lane: lane.laneId,
                        depth: lane.depth,
                        parentKey: lane.parentRowKey,
                        w: 0,
                        from: 0,
                        to: 0,
                        px: Math.max(PLAN_GEOMETRY.default.failedBandMin, defaultRowPx),
                        error: lane.error,
                    },
                });
                return;
            }
            if (lane.runs === undefined) {
                const est = lane.hintCount ?? 1;
                assembledItems.push({
                    kind: "band",
                    band: {
                        block: 0,
                        lane: `${lane.laneId}#0`,
                        depth: lane.depth,
                        parentKey: lane.parentRowKey,
                        at: "tail",
                        from: 0,
                        to: est - 1,
                        px: estimateUnloadedLanePx(lane.depth, est, input.standing, defaultRowPx, this.latchedDepthCount),
                        loading: { from: 0, to: est - 1 },
                    },
                });
                return;
            }
            const total = lane.total ?? 0;
            if (total === 0) return;
            const numWindows = Math.ceil(total / pageSize);
            let gapFrom: number | undefined;
            let gapTo = -1;
            let gapPx = 0;
            let gapLoadingFrom: number | undefined;
            let gapLoadingTo = -1;

            const flushGap = (at: "head" | "tail"): void => {
                if (gapFrom === undefined) return;
                assembledItems.push({
                    kind: "band",
                    band: {
                        block: 0,
                        lane: `${lane.laneId}#${gapFrom}`,
                        depth: lane.depth,
                        parentKey: lane.parentRowKey,
                        at,
                        from: gapFrom,
                        to: gapTo,
                        px: gapPx,
                        ...(gapLoadingFrom !== undefined ? { loading: { from: gapLoadingFrom, to: gapLoadingTo } } : {}),
                    },
                });
                gapFrom = undefined;
                gapTo = -1;
                gapPx = 0;
                gapLoadingFrom = undefined;
                gapLoadingTo = -1;
            };

            let sawResident = false;
            for (let w = 0; w < numWindows; w++) {
                const winStart = w * pageSize;
                const windowEnd = Math.min(total - 1, winStart + pageSize - 1);
                const winCount = windowEnd - winStart + 1;
                const cached = lane.windows.get(w);
                if (cached === undefined) {
                    if (gapFrom === undefined) gapFrom = winStart;
                    gapTo = windowEnd;
                    gapPx += unloadedWindowPx(lane, w, winCount);
                    if (keptWindows.has(`${lane.laneId}\0${w}`)) {
                        if (gapLoadingFrom === undefined) gapLoadingFrom = winStart;
                        gapLoadingTo = windowEnd;
                    }
                    continue;
                }
                flushGap(sawResident ? "tail" : "head");
                sawResident = true;
                for (const node of cached.nodes) {
                    emitNode(node, lane.depth);
                    if (!node.meta.hasChildren) continue;
                    if (!this.isRowExpanded(node.primaryRow, lane.depth, input)) continue;
                    const childLane = this.lanes.get(node.meta.nodeId);
                    if (childLane !== undefined) {
                        assembleLane(childLane);
                    } else {
                        const est = (!hasActiveFilter && node.meta.childCount !== undefined && node.meta.childCount > 0)
                            ? node.meta.childCount : 1;
                        assembledItems.push({
                            kind: "band",
                            band: {
                                block: 0,
                                lane: `${node.meta.nodeId}#0`,
                                depth: lane.depth + 1,
                                parentKey: node.primaryRow.key,
                                at: "tail",
                                from: 0,
                                to: est - 1,
                                px: estimateUnloadedLanePx(lane.depth + 1, est, input.standing, defaultRowPx, this.latchedDepthCount),
                            },
                        });
                    }
                }
            }
            flushGap("tail");
        };

        assembleLane(rootLane);

        // Merge any `pinnedAncestors` whose owning lane window was evicted so `indexRows` always resolves
        // `index.depth` and sticky parent breadcrumbs stay unbroken (H5). Prepend in ascending level order
        // so every parent precedes its children in the stream.
        if (this.pinnedAncestors.size > 0) {
            const missingPinned: RenderedTreeNode[] = [];
            for (const pinned of this.pinnedAncestors.values()) {
                if (!emittedRowKeys.has(pinned.primaryRow.key)) {
                    missingPinned.push(pinned);
                }
            }
            missingPinned.sort((a, b) => a.meta.level - b.meta.level);
            const prefixRows: PlanRowValue[] = [];
            for (const pinned of missingPinned) {
                for (const row of pinned.rows) {
                    if (!emittedRowKeys.has(row.key)) {
                        emittedRowKeys.add(row.key);
                        prefixRows.push(row);
                        meta.set(row.key, pinned.meta);
                    }
                }
                if (pinned.meta.hasChildren) hasChildren.add(pinned.primaryRow.key);
            }
            if (prefixRows.length > 0) assembledRows = [...prefixRows, ...assembledRows];
        }

        // Build `origin` map aligning landing rows with `usePlanCells`'s virtual `treePaged` windows,
        // and marking non-landing resident rows as `{ block: 0, w: 0 }` so `shownCellSpan` returns `{ runs: [] }` when folded.
        const origin = buildTreeOrigin(assembledRows, input.landings, pageSize);

        const result = {
            rows: assembledRows,
            items: assembledItems,
            meta,
            hasChildren,
            childCounts,
            origin,
            rootTotal: rootLane.total,
            maxDepth,
        };
        if (rootLane.runs !== undefined) {
            this.lastSettled = result;
        }
        const nextOutput: PlanTreeEngineOutput = {
            ...result,
            narrowing: narrowingKey,
            loading,
            replacing: false,
            error: firstError,
        };
        if (this.lastOutput !== undefined && sameTreeOutput(this.lastOutput, nextOutput)) {
            return this.lastOutput;
        }
        this.lastOutput = nextOutput;
        return nextOutput;
    }

    /** Evicts least-recently-used windows above `MAX_TREE_WINDOWS`, sparing viewport-demanded windows and root window 0. */
    private evictExcessWindows(kept: ReadonlySet<string>): void {
        const candidates: { readonly lane: TreeLane; readonly w: number; readonly lastUsed: number }[] = [];
        let total = 0;
        for (const lane of this.lanes.values()) {
            for (const [w, win] of lane.windows) {
                total += 1;
                if (lane.laneId === ROOT_LANE_ID && w === 0) continue;
                if (kept.has(`${lane.laneId}\0${w}`)) continue;
                if (lane.pinnedWindows.has(w)) continue;
                candidates.push({ lane, w, lastUsed: win.lastUsed });
            }
        }
        if (total <= MAX_TREE_WINDOWS) return;
        // Evict deepest leaf windows first (then oldest LRU) so shallow structural spine windows
        // (roots, groups) stay resident while memory stays bounded even on deep standing trees.
        candidates.sort((a, b) => (b.lane.depth - a.lane.depth) || (a.lastUsed - b.lastUsed));
        let evicted = 0;
        for (const c of candidates) {
            if (total <= MAX_TREE_WINDOWS) break;
            c.lane.windows.delete(c.w);
            total -= 1;
            evicted += 1;
        }
        if (evicted > 0) {
            planTreeProbe?.({ kind: "evict", count: evicted, activeLanes: this.lanes.size, residentWindows: total });
        }
    }

    /**
     * Jumps directly to a deep node path (`ancestorIds`, outermost root down to target inclusive)
     * in minimal RTT waves (H6):
     * 1. Batched `by_id` lookup for all missing ancestors + target (1 seek + 1 runs wave).
     * 2. Batched `by_parent` lane + child-order position seek across all parent lanes in parallel (1 seek wave).
     * 3. Pins each ancestor lane's exact target window and caches the ancestor spine in `pinnedAncestors`.
     *
     * @param ancestorIds - Logical `nodeId` chain from root to target (inclusive)
     * @returns Ancestor row keys to expand, target row key, and RTT wave count
     */
    async jumpToPath(ancestorIds: readonly string[], nextWhere?: Where): Promise<TreeJumpResult> {
        const binding = this.lastBinding;
        const seam = this.lastSeam;
        if (binding === undefined || seam === undefined || ancestorIds.length === 0) {
            return { ancestorRowKeys: [], targetRowKey: undefined, rttWaves: 0 };
        }
        const effectiveWhere = nextWhere ?? EMPTY_WHERE;
        const nextNarrowing = effectiveWhere.size === 0 ? "" : printWhere(new SortedMap([...effectiveWhere], compareString));
        // Align engine narrowing with post-clear `where` BEFORE pinning jump lanes so the next render
        // after filter clearing does not wipe out the pinned windows we are preparing.
        if (!stringEqual(nextNarrowing, this.narrowingKey)) {
            this.narrowingKey = nextNarrowing;
            this.resetLanes(false);
        }
        const pageSize = Math.max(1, Number(seam.lanePageSize));
        const printKey = keyTextPrinterOf(binding.key);
        const deps = this.lastRenderDeps;
        const cells = deps?.cells ?? EMPTY_CELLS;
        const shading = deps?.shading ?? EMPTY_SHADING;
        const drafted = deps?.drafted ?? EMPTY_DRAFTS;
        const events = deps?.events;
        const eventLead = deps?.eventLead;
        const hidden = deps?.hidden ?? [];
        const defaultRowPx = deps?.defaultRowPx ?? PLAN_GEOMETRY.default.row;
        let rttWaves = 0;

        // Clear stale pins from previous jumps before applying the new target path.
        for (const lane of this.lanes.values()) lane.pinnedWindows.clear();
        this.pinnedAncestors.clear();
        this.pinnedNodeIds.clear();

        // Collect already-resident nodes by nodeId.
        const nodeById = new Map<string, RenderedTreeNode>();
        for (const lane of this.lanes.values()) {
            for (const win of lane.windows.values()) {
                for (const node of win.nodes) {
                    if (ancestorIds.includes(node.meta.nodeId)) nodeById.set(node.meta.nodeId, node);
                }
            }
        }

        // Wave 1: Batched `idIndex` seek + runs for any missing ancestors/target. A text no id of the tree's ids' type
        // prints as is no node's: it is sought nowhere, and the path ends before it.
        const ids = treeIdLiterals(binding.row, seam.parentField);
        const missing = ancestorIds.flatMap((id) => {
            const literal = nodeById.has(id) ? undefined : ids.id(id);
            return literal === undefined ? [] : [literal];
        });
        if (missing.length > 0) {
            const idQuery = treeIdQuery(binding.indexFields, seam.idIndex);
            const idQueries = missing.map((literal) => idQuery(literal));
            const ranges = await awaitTracked(() => binding.batches.seekAll(seam.idIndex, idQueries));
            rttWaves += 1;
            const foundRuns: IndexRun[] = [];
            for (const r of ranges) {
                if (r.found && r.count > 0n) foundRuns.push({ found: true, row: r.row, count: 1n });
            }
            if (foundRuns.length > 0) {
                const { merged } = normalizeDisjointRuns(foundRuns);
                const entries = await awaitTracked(() => binding.batches.runsAll(seam.idIndex, [...merged]) as option<readonly IndexEntry[]>);
                rttWaves += 1;
                const carried: CarriedEntry[] = [];
                const rawEntries: { readonly recordKey: string; readonly key: unknown; readonly row: unknown }[] = [];
                for (const entry of entries) {
                    if (entry.row.type !== "some") continue;
                    const rk = printKey(entry.key);
                    carried.push({ id: rk, entry: this.encodeRow(binding, entry.row.value) });
                    rawEntries.push({ recordKey: rk, key: entry.key, row: entry.row.value });
                }
                const rendered = this.renderNodes(
                    seam, carried, rawEntries, undefined, cells, shading, drafted, events, eventLead, hidden, defaultRowPx,
                );
                for (const node of rendered) nodeById.set(node.meta.nodeId, node);
            }
        }

        // Link parent RowKeys down the ancestor chain and record `pinnedAncestors`.
        const ancestorRowKeys: RowKey[] = [];
        let targetRowKey: RowKey | undefined;
        let prevRowKey: RowKey | undefined;
        const resolvedNodes: RenderedTreeNode[] = [];
        for (let i = 0; i < ancestorIds.length; i++) {
            const id = ancestorIds[i]!;
            const found = nodeById.get(id);
            if (found === undefined) break;
            const patchedPrimary = prevRowKey !== undefined && found.primaryRow.parent.type === "none"
                ? { ...found.primaryRow, parent: some(prevRowKey) }
                : found.primaryRow;
            const patchedRows = found.rows.map((r, idx) => (idx === 0 ? patchedPrimary : r));
            const linked: RenderedTreeNode = { ...found, primaryRow: patchedPrimary, rows: patchedRows };
            resolvedNodes.push(linked);
            this.pinnedAncestors.set(id, linked);
            this.pinnedNodeIds.add(id);
            if (i < ancestorIds.length - 1) {
                ancestorRowKeys.push(patchedPrimary.key);
            } else {
                targetRowKey = patchedPrimary.key;
            }
            prevRowKey = patchedPrimary.key;
        }

        if (resolvedNodes.length === 0) {
            planTreeProbe?.({ kind: "jump", count: 0 });
            return { ancestorRowKeys: [], targetRowKey: undefined, rttWaves };
        }

        // Wave 2: Single batched `seekAll` on `parentIndex` to resolve lane bounds AND exact child positions for every step.
        const parentFields = treeIndexFields(seam, binding.indexFields, seam.parentIndex);
        const rowFields = binding.row.type === "Struct" ? (binding.row as StructType).fields as Readonly<Record<string, EastType>> : undefined;
        const orderType = rowFields?.[seam.orderField];
        const printOrder = orderType !== undefined ? printFor(orderType) : undefined;

        const seekQueries: SeekQuery[] = [];
        const stepMeta: {
            readonly lane: TreeLane;
            readonly laneQueryIdx: number;
            readonly childQueryIdx: number;
        }[] = [];

        for (let i = 0; i < resolvedNodes.length; i++) {
            const childNode = resolvedNodes[i]!;
            const parentNode = i === 0 ? undefined : resolvedNodes[i - 1];
            const laneId = parentNode === undefined ? ROOT_LANE_ID : parentNode.meta.nodeId;
            const parentRowKey = parentNode?.primaryRow.key;
            // Jump operates against the post-clear narrowing (`effectiveWhere`, preserving #1621 page scope).
            const lane = this.ensureLane(laneId, parentRowKey, i, seam, binding, effectiveWhere);
            const parentLit = parentNode === undefined ? ids.root : ids.parent(parentNode.meta.nodeId);
            const rawRec = childNode.rawRow as Record<string, unknown> | undefined;
            const orderVal = rawRec !== undefined ? rawRec[seam.orderField] : undefined;
            if (parentLit === undefined || orderVal === undefined || printOrder === undefined) {
                lane.pinnedWindows.add(0);
                continue;
            }
            const orderLit = printOrder(orderVal as never);
            const laneQueryIdx = seekQueries.length;
            seekQueries.push(makeExactQuery(parentFields, [parentLit]));
            const childQueryIdx = seekQueries.length;
            seekQueries.push(makeExactQuery(parentFields, [parentLit, orderLit]));
            stepMeta.push({ lane, laneQueryIdx, childQueryIdx });
        }

        if (seekQueries.length > 0) {
            const ranges = await awaitTracked(() => binding.batches.seekAll(seam.parentIndex, seekQueries));
            rttWaves += 1;
            for (const step of stepMeta) {
                const laneRange = ranges[step.laneQueryIdx];
                const childRange = ranges[step.childQueryIdx];
                if (laneRange !== undefined && laneRange.found && laneRange.count > 0n) {
                    step.lane.runs = [{ found: true, row: laneRange.row, count: laneRange.count }];
                    step.lane.total = Number(laneRange.count);
                    if (childRange !== undefined && childRange.found) {
                        const relStart = Math.max(0, Number(childRange.row - laneRange.row));
                        const relEnd = Math.max(relStart, Number(childRange.row + (childRange.count > 0n ? childRange.count - 1n : 0n) - laneRange.row));
                        const wStart = Math.floor(relStart / pageSize);
                        const wEnd = Math.min(wStart + 1, Math.floor(relEnd / pageSize));
                        for (let w = wStart; w <= wEnd; w++) step.lane.pinnedWindows.add(w);
                    } else {
                        step.lane.pinnedWindows.add(0);
                    }
                }
            }
        }

        planTreeProbe?.({ kind: "jump", count: rttWaves, activeLanes: this.lanes.size });
        return { ancestorRowKeys, targetRowKey, rttWaves };
    }
}

/**
 * Builds the `PlanRowOrigin` map for resident tree rows so `shownCellSpan` and
 * `usePlanCells`'s `treePaged` adapter align 1-to-1 on landing resource windows,
 * while non-landing rows map to `{ block: 0, w: 0 }` (ensuring folded views
 * report `{ runs: [] }` and issue zero event queries).
 */
function buildTreeOrigin(
    rows: readonly PlanRowValue[],
    landings: readonly PlanLandingValue[],
    pageSize: number,
): ReadonlyMap<RowKey, PlanRowOrigin> {
    const origin = new Map<RowKey, PlanRowOrigin>();
    if (rows.length === 0) return origin;
    const keys = landings.length === 0
        ? []
        : landingKeysOf([{ fixed: false, parent: none, charts: none, rows: rows as unknown as PlanWireRow[] }], landings);
    const keyIndex = new Map<string, number>();
    keys.forEach((k, i) => {
        const id = `${k.slot}\0${k.key}`;
        if (!keyIndex.has(id)) keyIndex.set(id, i);
    });
    const page = Math.max(1, pageSize);
    for (const row of rows) {
        let w = 0;
        if (row.id.type === "entry" && landings.length > 0) {
            const landing = landings.find((l) => stringEqual(l.key, row.id.value.series));
            const read = landing === undefined ? undefined : readResourceOf(landing, row.id.value.path);
            if (read !== undefined) {
                const idx = keyIndex.get(`${read.slot}\0${read.key}`);
                if (idx !== undefined) w = Math.floor(idx / page);
            }
        }
        origin.set(row.key, { block: 0, w });
    }
    return origin;
}

// ============================================================================
// React hook: `usePlanTree`
// ============================================================================

/** Props accepted by {@link usePlanTree}. */
export interface UsePlanTreeArgs {
    /** Decoded `PlanTreeSeamType` when the Plan uses `Plan.series.tree`; `undefined` otherwise. */
    readonly seam: PlanTreeSeamValue | undefined;
    /** Optional `rows` Slice part (provides live `where` filters). */
    readonly rowsPart: PlanSourcePart | undefined;
    /** Current collapsed row keys from the controller view. */
    readonly collapsed: ReadonlySet<RowKey>;
    /** Current standing fold policy (`Collapse all` / `Expand all` / `levels`). */
    readonly standing: PlanStanding | undefined;
    /** Explicit per-row fold overrides. */
    readonly overrides: ReadonlyMap<RowKey, boolean>;
    /** Latest nested-series read (`dailyMin`/`dailyMean`/`dailyMax`/`occupancy`). */
    readonly nestedLead: PlanNestedLead | undefined;
    /** Current editing drafts (`recordKey -> bytes`). */
    readonly drafted: ReadonlyMap<string, Uint8Array>;
    /** Monotonic editing drafts version. */
    readonly draftsVersion: number;
    /** Plan's event seam and landings (`undefined` when no event kinds). */
    readonly events: PlanEventRows | undefined;
    /** Latest event read (`undefined` when no event kinds). */
    readonly eventLead: PlanEventLead | undefined;
    /** Series/event ids hidden in the Series tab. */
    readonly hidden: readonly string[];
    /** Event landing declarations. */
    readonly landings: readonly PlanLandingValue[];
    /** Default row pitch in px (for unloaded band estimates). */
    readonly defaultRowPx: number;
    /** Series pick version (invalidates rendered rows when Series tab toggles). */
    readonly pickVersion: number;
}

/**
 * React hook driving {@link PlanTreeEngine} for `Plan.series.tree` inside `usePlanCanvas`.
 * Returns `undefined` when `seam` is `undefined` (zero overhead for non-tree Plans).
 *
 * @param args - Tree seam, Slice part, fold state, nested/event leads, drafts, and layout pitch
 * @returns Live {@link PlanTreeSnapshot} or `undefined` for non-tree Plans
 */
export function usePlanTree(args: UsePlanTreeArgs): PlanTreeSnapshot | undefined {
    const {
        seam, rowsPart, collapsed, standing, overrides, nestedLead, drafted, draftsVersion,
        events, eventLead, hidden, landings, defaultRowPx, pickVersion,
    } = args;
    const [engine] = useState(() => new PlanTreeEngine());
    const [viewportTick, setViewportTick] = useState(0);
    // Subscribe to the rows Slice so rail filter changes immediately re-evaluate the tree.
    const sliceVersion = useSliceReactivity(rowsPart?.key);
    const where: Where = useMemo(
        () => (rowsPart !== undefined ? rowsPart.read().where : EMPTY_WHERE),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `sliceVersion` notifies when `rowsPart.read()` changes
        [rowsPart, sliceVersion],
    );
    const narrowingKey = useMemo(
        () => (where.size === 0 ? "" : printWhere(new SortedMap([...where], compareString))),
        [where],
    );

    const read = useCallback(() => {
        if (seam === undefined) return undefined;
        return engine.read({
            seam, where, narrowingKey, collapsed, standing, overrides, nestedLead,
            drafted, draftsVersion, events, eventLead, hidden, landings, defaultRowPx, pickVersion,
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `viewportTick` triggers re-reads when scrolling onto unloaded bands
    }, [engine, seam, where, narrowingKey, collapsed, standing, overrides, nestedLead,
        drafted, draftsVersion, events, eventLead, hidden, landings, defaultRowPx, pickVersion, viewportTick]);

    const { result } = useTrackedEvaluation(read);
    const resultOk = result.ok;
    const snap = result.ok ? result.value : undefined;
    const resultErr = result.ok ? undefined : result.error;

    const metaRef = useRef<ReadonlyMap<RowKey, TreeRowMeta>>(EMPTY_META);
    const currentMeta = snap?.meta ?? EMPTY_META;
    useLayoutEffect(() => { metaRef.current = currentMeta; }, [currentMeta]);

    const recordKeyOf = useCallback((row: PlanRowValue): string | undefined => metaRef.current.get(row.key)?.recordKey, []);
    const reportViewport = useCallback((
        range: { readonly startIndex: number; readonly endIndex: number },
        items: readonly PlanBodyItem[],
        heights: readonly number[],
        viewportPx?: number,
        scrollTopPx?: number,
    ) => {
        if (engine.reportViewport(range, items, heights, viewportPx, scrollTopPx)) {
            setViewportTick((t) => t + 1);
        }
    }, [engine]);
    const retry = useCallback(() => {
        engine.retry();
        setViewportTick((t) => t + 1);
    }, [engine]);
    const jumpToPath = useCallback(async (ancestorIds: readonly string[], nextWhere?: Where): Promise<TreeJumpResult> => {
        const res = await engine.jumpToPath(ancestorIds, nextWhere);
        setViewportTick((t) => t + 1);
        return res;
    }, [engine]);

    return useMemo((): PlanTreeSnapshot | undefined => {
        if (seam === undefined) return undefined;
        if (!resultOk) {
            const msg = resultErr instanceof Error ? resultErr.message : String(resultErr);
            return {
                rows: EMPTY_ROWS, items: EMPTY_ITEMS, meta: EMPTY_META, hasChildren: EMPTY_SET,
                childCounts: EMPTY_COUNTS, origin: EMPTY_ORIGIN, narrowing: narrowingKey,
                rootTotal: undefined, loading: false, replacing: false, error: msg,
                retry, maxDepth: seam.hierarchy.length, recordKeyOf, reportViewport, jumpToPath,
            };
        }
        return {
            ...snap!,
            retry,
            recordKeyOf,
            reportViewport,
            jumpToPath,
        };
    }, [seam, resultOk, snap, resultErr, narrowingKey, retry, recordKeyOf, reportViewport, jumpToPath]);
}
