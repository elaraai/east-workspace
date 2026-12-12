/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 */

import { describe, expect, test } from "vitest";
import {
    IntegerType,
    OptionType,
    SetType,
    SortedMap,
    StringType,
    StructType,
    VariantType,
    compareFor,
    none,
    printFor,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import type { RecordSliceChoiceType } from "@elaraai/east-ui/internal";
import { bodyItemKey, type PlanBand, type PlanBodyItem, type PlanRowValue, type VisibleRow } from "../model.js";
import { groupEndsOf } from "./body.js";
import {
    estimateUnloadedLanePx,
    matchesExtraWhere,
    normalizeDisjointRuns,
    planTreeLaneQuery,
    treeIdLiterals,
    treeIdQuery,
    type PlanTreeSeamValue,
    type TreeIndexFields,
} from "./tree.js";

type Choice = ValueTypeOf<typeof RecordSliceChoiceType>;
const compareString = compareFor(StringType);
const printString = printFor(StringType);
const printOptString = printFor(OptionType(StringType));

const NODE_TYPE = StructType({
    id: StringType,
    parent: OptionType(StringType),
    order: StringType,
    level: IntegerType,
    label: StringType,
    root: StringType,
    group: OptionType(StringType),
    set: OptionType(StringType),
    resource: OptionType(StringType),
    branches: SetType(StringType),
    worktypes: SetType(StringType),
});

/** The row fields each index is declared on (`index.on([…])`), as the rows binding lists them. */
const INDEX_FIELDS: TreeIndexFields = {
    by_parent: ["parent", "order"],
    by_id: ["id"],
    by_root: ["root", "parent", "order"],
    by_parent_branch: ["parent", "branches", "order"],
    by_parent_worktype: ["parent", "worktypes", "order"],
    by_group_level: ["group", "level", "order"],
    by_set_level: ["set", "level", "order"],
    by_resource_level: ["resource", "level", "order"],
    by_label: ["label"],
};

const SEAM: PlanTreeSeamValue = {
    key: "nodes",
    source: "mock",
    parentField: "parent",
    orderField: "order",
    levelField: "level",
    parentIndex: "by_parent",
    idIndex: "by_id",
    lanePageSize: 50n,
    hierarchy: [
        { field: "root", level: 0n, index: some("by_root") },
        { field: "group", level: 1n, index: some("by_group_level") },
        { field: "set", level: 2n, index: some("by_set_level") },
        { field: "resource", level: 3n, index: some("by_resource_level") },
    ],
    facets: [
        { field: "branches", index: "by_parent_branch" },
        { field: "worktypes", index: "by_parent_worktype" },
    ],
    render: () => [],
    eventAncestors: new SortedMap([], compareString),
};

const mkWhere = (entries: [string, Choice][]): ReadonlyMap<string, Choice> => new SortedMap(entries, compareString);

/** How a seek names the String ids of `NODE_TYPE`'s tree. */
const IDS = treeIdLiterals(NODE_TYPE, SEAM.parentField);

/** A node named by a struct: its parent an Option of one. */
const ASSET_ID = StructType({ site: StringType, unit: IntegerType });
const ASSET_NODE = StructType({ id: ASSET_ID, parent: OptionType(ASSET_ID), order: IntegerType, level: IntegerType, label: StringType });
const ASSET_INDEX_FIELDS: TreeIndexFields = { by_parent: ["parent", "order"], by_id: ["id"] };
const ASSET_SEAM: PlanTreeSeamValue = { ...SEAM, hierarchy: [], facets: [] };
const printAsset = printFor(ASSET_ID);
const printOptAsset = printFor(OptionType(ASSET_ID));

/** A node named by a variant. */
const NODE_KEY = VariantType({ structure: StringType, telemetry: StringType });
const KEYED_NODE = StructType({ parent: OptionType(NODE_KEY), order: StringType, level: IntegerType });
const printNodeKey = printFor(NODE_KEY);
const printOptNodeKey = printFor(OptionType(NODE_KEY));

describe("treeIdLiterals (node ids of any type a Dict is keyed by)", () => {
    test("a String id's text is the id: a seek names it quoted, and its children's parent as an Option of it", () => {
        expect(IDS.root).toBe(printOptString(none));
        expect(IDS.id("g00")).toBe(printString("g00"));
        expect(IDS.parent("g00")).toBe(printOptString(some("g00")));
        // Any text is a String id's: one that reads like another type's is still itself.
        expect(IDS.id("(site=\"north\", unit=7)")).toBe(printString("(site=\"north\", unit=7)"));
    });

    test("a struct id's text is East's print of it, read back at the ids' type", () => {
        const ids = treeIdLiterals(ASSET_NODE, "parent");
        const pump = { site: "north", unit: 7n };
        const text = printAsset(pump);
        expect(ids.root).toBe(printOptAsset(none));
        expect(ids.id(text)).toBe(text);
        expect(ids.parent(text)).toBe(printOptAsset(some(pump)));
    });

    test("a variant id's text is East's print of it, read back at the ids' type", () => {
        const ids = treeIdLiterals(KEYED_NODE, "parent");
        const line = variant("structure", "line-1");
        const text = printNodeKey(line);
        expect(ids.id(text)).toBe(text);
        expect(ids.parent(text)).toBe(printOptNodeKey(some(line)));
    });

    test("a text no id of the type prints as is no node's: it has no literal", () => {
        const ids = treeIdLiterals(ASSET_NODE, "parent");
        expect(ids.id("north-7")).toBeUndefined();
        expect(ids.parent("north-7")).toBeUndefined();
    });

    test("a row holding no Option under the field is no row of a tree: refused, naming the field", () => {
        expect(() => treeIdLiterals(NODE_TYPE, "label")).toThrow(/its rows hold no Option under "label", the field a node's parent's id is read from/);
        expect(() => treeIdLiterals(NODE_TYPE, "missing")).toThrow(/its rows hold no Option under "missing"/);
    });
});

describe("planTreeLaneQuery over struct ids", () => {
    const ids = treeIdLiterals(ASSET_NODE, "parent");
    const plant = { site: "north", unit: 0n };

    test("the root lane seeks parent == none, and a child lane its parent's id at the ids' type", () => {
        const rootQ = planTreeLaneQuery(ASSET_SEAM, ASSET_INDEX_FIELDS, mkWhere([]), undefined, ids);
        expect(rootQ.indexName).toBe("by_parent");
        expect(rootQ.queries).toEqual([variant("fields", { values: [printOptAsset(none)], prefix: none })]);

        const childQ = planTreeLaneQuery(ASSET_SEAM, ASSET_INDEX_FIELDS, mkWhere([]), printAsset(plant), ids);
        expect(childQ.indexName).toBe("by_parent");
        expect(childQ.queries).toEqual([variant("fields", { values: [printOptAsset(some(plant))], prefix: none })]);
    });

    test("a parent whose text is no id of the tree's is refused, naming the field its ids are read from", () => {
        expect(() => planTreeLaneQuery(ASSET_SEAM, ASSET_INDEX_FIELDS, mkWhere([]), "north-0", ids))
            .toThrow(/"north-0" is no id of its nodes — a node's id is of the type its `parent` field holds an Option of/);
    });

    test("an index declared on one field is sought by that field's value whole, whatever its type — a struct's too", () => {
        // A node's `site` field holds its root's id, a struct: `index.on(["site"])` files each node under the struct itself.
        const seam: PlanTreeSeamValue = { ...ASSET_SEAM, hierarchy: [{ field: "site", level: 0n, index: some("by_site") }] };
        const one = { ...ASSET_INDEX_FIELDS, by_site: ["site"] };
        const rootQ = planTreeLaneQuery(seam, one, mkWhere([["site", variant("values", [printAsset(plant)])]]), undefined, ids);
        expect(rootQ.indexName).toBe("by_site");
        expect(rootQ.queries).toEqual([variant("key", printAsset(plant))]);
        // Declared on the ancestor's id and then the parent, `index.on(["site", "parent", "order"])`: sought by those two fields.
        const several = { ...ASSET_INDEX_FIELDS, by_site: ["site", "parent", "order"] };
        const ledQ = planTreeLaneQuery(seam, several, mkWhere([["site", variant("values", [printAsset(plant)])]]), undefined, ids);
        expect(ledQ.queries).toEqual([variant("fields", { values: [printAsset(plant), printOptAsset(none)], prefix: none })]);
    });

    test("a filter over a field is read through whichever index is declared led by it, whatever the index is called", () => {
        // No name is read: `assets_named` is declared on `label`, and a filter over `label` is sought through it.
        const named = { ...ASSET_INDEX_FIELDS, assets_named: ["label"] };
        const rootQ = planTreeLaneQuery(ASSET_SEAM, named, mkWhere([["label", variant("values", [printString("Pump 7")])]]), undefined, ids);
        expect(rootQ.indexName).toBe("assets_named");
        expect(rootQ.queries).toEqual([variant("key", printString("Pump 7"))]);
    });

    test("a tree whose parent index the binding lists over no fields of the rows is refused, naming the index", () => {
        expect(() => planTreeLaneQuery(ASSET_SEAM, { by_id: ["id"] }, mkWhere([]), undefined, ids))
            .toThrow(/its parent index "by_parent" is no index the rows binding lists over the rows' own fields/);
    });
});

describe("treeIdQuery (a node sought by its id through the tree's id index)", () => {
    const pump = printAsset({ site: "north", unit: 7n });

    test("an index filing each node under its id is sought by the id whole: declared on the id's field, or its key computed", () => {
        // `index.on(["id"])`: declared on the one field holding a node's id — a struct's, sought as the one value it is.
        expect(treeIdQuery({ by_id: ["id"] }, "by_id")(pump)).toEqual(variant("key", pump));
        // `index.key(…)` giving a node's id, as a record keyed by its nodes' ids declares: listed over no fields of the rows.
        expect(treeIdQuery({}, "by_id")(pump)).toEqual(variant("key", pump));
        // A String id likewise: quoted, whole.
        expect(treeIdQuery(INDEX_FIELDS, "by_id")(printString("g00"))).toEqual(variant("key", printString("g00")));
    });

    test("an index declared on several fields, led by the field holding the id, is sought by that leading field", () => {
        expect(treeIdQuery({ by_id: ["id", "order"] }, "by_id")(pump)).toEqual(variant("fields", { values: [pump], prefix: none }));
    });
});

describe("planTreeLaneQuery (Slice hierarchy & facet narrowing)", () => {
    test("unfiltered root queries by_parent with parent == none; child queries parent == some(id)", () => {
        const rootQ = planTreeLaneQuery(SEAM, INDEX_FIELDS, mkWhere([]), undefined, IDS);
        expect(rootQ.indexName).toBe("by_parent");
        expect(rootQ.queries).toEqual([variant("fields", { values: [printOptString(none)], prefix: none })]);
        expect(rootQ.extraWhere.size).toBe(0);

        const childQ = planTreeLaneQuery(SEAM, INDEX_FIELDS, mkWhere([]), "g00", IDS);
        expect(childQ.indexName).toBe("by_parent");
        expect(childQ.queries).toEqual([variant("fields", { values: [printOptString(some("g00"))], prefix: none })]);
    });

    test("deepest selected hierarchy field picks its direct level index without mixing descendants", () => {
        const rootOnly = planTreeLaneQuery(SEAM, INDEX_FIELDS, mkWhere([
            ["root", variant("values", [printString("assets")])],
        ]), undefined, IDS);
        expect(rootOnly.indexName).toBe("by_root");
        expect(rootOnly.queries).toEqual([variant("fields", { values: [printString("assets"), printOptString(none)], prefix: none })]);

        const groupLevel = planTreeLaneQuery(SEAM, INDEX_FIELDS, mkWhere([
            ["root", variant("values", [printString("assets")])],
            ["group", variant("values", [printOptString(some("g01"))])],
        ]), undefined, IDS);
        expect(groupLevel.indexName).toBe("by_group_level");
        expect(groupLevel.queries).toEqual([variant("fields", { values: [printOptString(some("g01")), "1"], prefix: none })]);
        expect(groupLevel.extraWhere.has("root")).toBe(true);

        const resLevel = planTreeLaneQuery(SEAM, INDEX_FIELDS, mkWhere([
            ["group", variant("values", [printOptString(some("g01"))])],
            ["resource", variant("values", [printOptString(some("r0005"))])],
        ]), undefined, IDS);
        expect(resLevel.indexName).toBe("by_resource_level");
        expect(resLevel.queries).toEqual([variant("fields", { values: [printOptString(some("r0005")), "3"], prefix: none })]);
    });

    test("active facet prunes every open child lane top-down via (parent, facet, order)", () => {
        const where = mkWhere([
            ["group", variant("values", [printOptString(some("g00"))])],
            ["branches", variant("values", [printString("telemetry")])],
        ]);
        // Root lane starts directly at Group 00 via by_group_level, keeping `branches` in extraWhere.
        const rootQ = planTreeLaneQuery(SEAM, INDEX_FIELDS, where, undefined, IDS);
        expect(rootQ.indexName).toBe("by_group_level");
        expect(rootQ.extraWhere.has("branches")).toBe(true);

        // Every open child lane beneath Group 00 uses by_parent_branch with `(some(parent), "telemetry")`.
        const childQ = planTreeLaneQuery(SEAM, INDEX_FIELDS, where, "r0001", IDS);
        expect(childQ.indexName).toBe("by_parent_branch");
        expect(childQ.queries).toEqual([
            variant("fields", { values: [printOptString(some("r0001")), printString("telemetry")], prefix: none }),
        ]);
    });

    test("facet alone prunes root lane via (none, facet) and prefers more specific worktypes over branches", () => {
        const where = mkWhere([
            ["branches", variant("values", [printString("work")])],
            ["worktypes", variant("values", [printString("inspect")])],
        ]);
        const rootQ = planTreeLaneQuery(SEAM, INDEX_FIELDS, where, undefined, IDS);
        expect(rootQ.indexName).toBe("by_parent_worktype");
        expect(rootQ.queries).toEqual([
            variant("fields", { values: [printOptString(none), printString("inspect")], prefix: none }),
        ]);
        expect(rootQ.extraWhere.has("branches")).toBe(true);
    });

    test("scalar non-hierarchy filter (label prefix) routes to by_label", () => {
        const where = mkWhere([["label", variant("prefix", "Temp")]]);
        const rootQ = planTreeLaneQuery(SEAM, INDEX_FIELDS, where, undefined, IDS);
        expect(rootQ.indexName).toBe("by_label");
        expect(rootQ.queries).toEqual([variant("prefix", "Temp")]);
    });
});

describe("matchesExtraWhere", () => {
    const sampleNode = {
        id: "g00",
        parent: some("assets"),
        order: "g00",
        level: 1n,
        label: "Group 00",
        root: "assets",
        group: some("g00"),
        set: none,
        resource: none,
        branches: new Set(["telemetry", "work"]),
        worktypes: new Set(["inspect"]),
    };

    test("verifies Set membership, Option<String> equality, and String equality accurately", () => {
        expect(matchesExtraWhere(sampleNode, NODE_TYPE, mkWhere([
            ["root", variant("values", [printString("assets")])],
            ["branches", variant("values", [printString("telemetry")])],
        ]))).toBe(true);

        expect(matchesExtraWhere(sampleNode, NODE_TYPE, mkWhere([
            ["root", variant("values", [printString("fleet")])],
        ]))).toBe(false);

        expect(matchesExtraWhere(sampleNode, NODE_TYPE, mkWhere([
            ["worktypes", variant("values", [printString("calibrate")])],
        ]))).toBe(false);
    });
});

describe("PlanBand.lane & groupEndsOf mid-tree semantics", () => {
    const rowItem = (key: string, depth: number, collapsed = false): PlanBodyItem => ({
        kind: "row",
        row: {
            row: { key } as unknown as PlanRowValue,
            depth,
            collapsed,
        } as VisibleRow,
    });

    test("bodyItemKey disambiguates multiple mid-tree bands by lane key", () => {
        const b1: PlanBand = { block: 0, lane: "assets#0", depth: 1, at: "tail", from: 0, to: 49, px: 1600 };
        const b2: PlanBand = { block: 0, lane: "g00#0", depth: 2, at: "tail", from: 0, to: 9, px: 320 };
        const flat: PlanBand = { block: 0, at: "tail", from: 0, to: 9, px: 320 };
        expect(bodyItemKey({ kind: "band", band: b1 })).toBe("b:0:assets#0:tail");
        expect(bodyItemKey({ kind: "band", band: b2 })).toBe("b:0:g00#0:tail");
        expect(bodyItemKey({ kind: "band", band: flat })).toBe("b:0:tail");
    });

    test("groupEndsOf keeps open ancestor groups open across a deeper mid-tree PlanBand (H5)", () => {
        const items: PlanBodyItem[] = [
            rowItem("assets", 0, false),
            rowItem("g00", 1, false),
            rowItem("s00", 2, false),
            // Unloaded tail band of `s00`'s resources at depth 3:
            { kind: "band", band: { block: 0, lane: "s00#50", depth: 3, parentKey: "s00", at: "tail", from: 50, to: 99, px: 1600 } },
            // Sibling group `g01` at depth 1 closes `g00`? Note `last` was cleared by the band, so `s00` does NOT draw a premature rule before its tail band,
            // while `g01` and its child `s01` properly close `g01` and `assets` at the end!
            rowItem("g01", 1, false),
            rowItem("s01", 2, true),
        ];
        const ends = groupEndsOf(items);
        // `s00` must NOT be marked as a closing end because its own unloaded tail band follows it.
        expect(ends.has("s00")).toBe(false);
        // `s01` closes `g01` (depth 1) AND `assets` (depth 0 — kept open across the depth-3 band!).
        expect(ends.has("s01")).toBe(true);
    });
});

describe("normalizeDisjointRuns (e3-api-server runsAll contract)", () => {
    test("sorts out-of-order tree lane runs ascending and coalesces overlapping/adjacent runs with exact slice offsets", () => {
        const input = [
            { found: true, row: 500n, count: 4n },
            { found: true, row: 100n, count: 5n },
            { found: true, row: 103n, count: 6n },
            { found: true, row: 500n, count: 4n },
            { found: true, row: 504n, count: 3n },
        ];
        const { merged, slices } = normalizeDisjointRuns(input);
        // Strictly ascending and strictly disjoint: [100..109) and [500..507)
        expect(merged).toEqual([
            { found: true, row: 100n, count: 9n },
            { found: true, row: 500n, count: 7n },
        ]);
        // Simulate e3-api-server returning flat rows `[100..108, 500..506]`
        const flat = [100, 101, 102, 103, 104, 105, 106, 107, 108, 500, 501, 502, 503, 504, 505, 506];
        const pick = (i: number) => flat.slice(slices[i]!.offset, slices[i]!.offset + slices[i]!.count);
        expect(pick(0)).toEqual([500, 501, 502, 503]);
        expect(pick(1)).toEqual([100, 101, 102, 103, 104]);
        expect(pick(2)).toEqual([103, 104, 105, 106, 107, 108]);
        expect(pick(3)).toEqual([500, 501, 502, 503]);
        expect(pick(4)).toEqual([504, 505, 506]);
    });
});

describe("estimateUnloadedLanePx (zero-bounce clicks & standing multi-level height)", () => {
    const counts = new Map<number, number>([
        [1, 50],
        [2, 4],
        [3, 20],
        [4, 2],
        [5, 4],
    ]);

    test("returns exact flat count * rowPx when standing does not open the lane depth (preserves 0px bounce)", () => {
        expect(estimateUnloadedLanePx(1, 50, undefined, 32, counts)).toBe(50 * 32);
        expect(estimateUnloadedLanePx(2, 4, true, 32, counts)).toBe(4 * 32);
        expect(estimateUnloadedLanePx(2, 4, 2, 32, counts)).toBe(4 * 32);
        expect(estimateUnloadedLanePx(3, 20, 3, 32, counts)).toBe(20 * 32);
    });

    test("expands recursively across open standing levels using observed median child counts", () => {
        // Standing level 3 (Resources): each Set at depth 2 opens 20 folded Resources -> 21 rows/Set.
        expect(estimateUnloadedLanePx(2, 4, 3, 32, counts)).toBe(4 * 21 * 32);
        // Standing level 3 for Groups at depth 1: each Group opens 4 Sets x 21 rows -> 85 rows/Group.
        expect(estimateUnloadedLanePx(1, 10, 3, 32, counts)).toBe(10 * 85 * 32);
        // Expand all (standing === false): Set -> 20 Resources -> 2 Branches -> 4 Leaves = 1 + 20 * (1 + 2 * (1 + 4)) = 221 rows/Set.
        expect(estimateUnloadedLanePx(2, 4, false, 32, counts)).toBe(4 * 221 * 32);
    });
});
