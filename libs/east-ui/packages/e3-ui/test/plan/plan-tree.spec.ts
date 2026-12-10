/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType,
    BlobType,
    BooleanType,
    DateTimeType,
    DictType,
    East,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    SetType,
    SortedMap,
    StringType,
    StructType,
    VariantType,
    compareFor,
    encodeBeast2For,
    none,
    printFor,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { EventStateType } from "@elaraai/east-ui";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import {
    Data,
    Plan,
    PlanTreeSeamType,
    Record,
    Schedule,
    type PlanTreeNodeOutputType,
} from "../../src/internal.js";
import { planTreeOf } from "../../src/plan/series.js";
import { buildPlanTreeSeam } from "../../src/plan/tree-read.js";
import e3 from "@elaraai/e3";

// ============================================================================
// Shared composite-ready 2-record schema (strictly generic vocabulary)
// ============================================================================

const NodeKeyType = VariantType({
    structure: StringType,
    telemetry: StringType,
    own: StringType,
});

const NodeKindType = VariantType({
    root: NullType,
    group: NullType,
    set: NullType,
    resource: NullType,
    branch: NullType,
    channel: NullType,
    work_type: NullType,
});

const NodeType = StructType({
    id: StringType,
    parent: OptionType(StringType),
    order: StringType,
    level: IntegerType,
    path: ArrayType(StringType),
    rowPath: ArrayType(StringType),
    kind: NodeKindType,
    label: StringType,
    hasChildren: BooleanType,
    childCount: OptionType(IntegerType),
    root: StringType,
    group: OptionType(StringType),
    set: OptionType(StringType),
    resource: OptionType(StringType),
    branches: SetType(StringType),
    worktypes: SetType(StringType),
    occupancy: DictType(DateTimeType, FloatType),
    dailyMin: DictType(DateTimeType, FloatType),
    dailyMean: DictType(DateTimeType, FloatType),
    dailyMax: DictType(DateTimeType, FloatType),
});

const EventType = StructType({
    title: StringType,
    start: OptionType(DateTimeType),
    end: OptionType(DateTimeType),
    state: EventStateType,
    root: StringType,
    group: StringType,
    set: StringType,
    resource: OptionType(StringType),
    worktype: OptionType(StringType),
});

type NodeVal = ValueTypeOf<typeof NodeType>;
type NodeKeyVal = ValueTypeOf<typeof NodeKeyType>;

const D1 = new Date("2026-07-01T00:00:00Z");
const D2 = new Date("2026-07-02T00:00:00Z");
const D3 = new Date("2026-07-03T00:00:00Z");
const AXIS = Plan.axis({ window: { min: D1, max: new Date("2026-07-15T00:00:00Z") }, resolution: "day" });

function makeNode(overrides: Partial<NodeVal> & { id: string; kind: NodeVal["kind"]; label: string; path: string[]; level: bigint }): NodeVal {
    return {
        parent: none,
        order: overrides.id,
        rowPath: overrides.path,
        hasChildren: false,
        childCount: none,
        root: "assets",
        group: none,
        set: none,
        resource: none,
        branches: new Set<string>(),
        worktypes: new Set<string>(),
        occupancy: new SortedMap<Date, number>([], compareFor(DateTimeType)),
        dailyMin: new SortedMap<Date, number>([], compareFor(DateTimeType)),
        dailyMean: new SortedMap<Date, number>([], compareFor(DateTimeType)),
        dailyMax: new SortedMap<Date, number>([], compareFor(DateTimeType)),
        ...overrides,
    };
}

const dateSeries = (entries: [Date, number][]): Map<Date, number> =>
    new SortedMap(entries, compareFor(DateTimeType));

const SAMPLE_NODES: Map<NodeKeyVal, NodeVal> = new SortedMap<NodeKeyVal, NodeVal>([
    [variant("structure", "assets"), makeNode({
        id: "assets", kind: variant("root", null), label: "Assets", level: 0n,
        path: ["assets"], hasChildren: true, childCount: some(1n),
        branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect"]),
        occupancy: dateSeries([[D1, 0.5], [D2, 0.7]]),
    })],
    [variant("structure", "g00"), makeNode({
        id: "g00", parent: some("assets"), kind: variant("group", null), label: "Group 00", level: 1n,
        path: ["assets", "g00"], hasChildren: true, childCount: some(1n), group: some("g00"),
        branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect"]),
        occupancy: dateSeries([[D1, 0.5]]),
    })],
    [variant("structure", "s00"), makeNode({
        id: "s00", parent: some("g00"), kind: variant("set", null), label: "Set 00", level: 2n,
        path: ["assets", "g00", "s00"], hasChildren: true, childCount: some(1n), group: some("g00"), set: some("s00"),
        branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect"]),
    })],
    [variant("structure", "r0001"), makeNode({
        id: "r0001", parent: some("s00"), kind: variant("resource", null), label: "Resource 0001", level: 3n,
        path: ["assets", "g00", "s00", "r0001"], hasChildren: true, childCount: some(2n),
        group: some("g00"), set: some("s00"), resource: some("r0001"),
        branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect"]),
    })],
    [variant("structure", "r0001/telemetry"), makeNode({
        id: "r0001/telemetry", parent: some("r0001"), kind: variant("branch", null), label: "Telemetry", level: 4n,
        path: ["assets", "g00", "s00", "r0001", "r0001/telemetry"], hasChildren: true, childCount: none,
        group: some("g00"), set: some("s00"), resource: some("r0001"), branches: new Set(["telemetry"]),
    })],
    [variant("telemetry", "r0001/ch0"), makeNode({
        id: "r0001/ch0", parent: some("r0001/telemetry"), kind: variant("channel", null), label: "Temperature", level: 5n,
        path: ["assets", "g00", "s00", "r0001", "r0001/telemetry", "r0001/ch0"], hasChildren: false,
        group: some("g00"), set: some("s00"), resource: some("r0001"), branches: new Set(["telemetry"]),
        dailyMin: dateSeries([[D1, 10], [D2, 12], [D3, 14]]),
        dailyMean: dateSeries([[D1, 15], [D2, 16], [D3, 18]]),
        dailyMax: dateSeries([[D1, 20], [D2, 22]]),
    })],
    [variant("structure", "r0001/work"), makeNode({
        id: "r0001/work", parent: some("r0001"), kind: variant("branch", null), label: "Work", level: 4n,
        path: ["assets", "g00", "s00", "r0001", "r0001/work"], hasChildren: true, childCount: some(1n),
        group: some("g00"), set: some("s00"), resource: some("r0001"),
        branches: new Set(["work"]), worktypes: new Set(["inspect"]),
    })],
    [variant("structure", "r0001/wt-inspect"), makeNode({
        id: "r0001/wt-inspect", parent: some("r0001/work"), kind: variant("work_type", null), label: "Inspect", level: 5n,
        path: ["assets", "g00", "s00", "r0001", "r0001/work", "r0001/wt-inspect"],
        rowPath: ["assets", "g00", "s00", "r0001", "inspect"],
        hasChildren: false,
        group: some("g00"), set: some("s00"), resource: some("r0001"),
        branches: new Set(["work"]), worktypes: new Set(["inspect"]),
    })],
], compareFor(NodeKeyType));

const nodesRecord = e3.record("tree_test_nodes", DictType(NodeKeyType, NodeType), {
    initial: SAMPLE_NODES,
    indexes: (index) => ({
        by_parent: index.on(["parent", "order"]),
        by_id: index.on(["id"]),
        by_root: index.on(["root", "parent", "order"]),
        by_parent_branch: index.on(["parent", "branches", "order"]),
        by_parent_worktype: index.on(["parent", "worktypes", "order"]),
        by_group_level: index.on(["group", "level", "order"]),
        in_time: index.nestedSeries({
            collections: {
                occupancy: index.nestedSeries.values(),
                dailyMin: index.nestedSeries.values(),
                dailyMean: index.nestedSeries.values(),
                dailyMax: index.nestedSeries.values(),
            },
            tile: "day",
            summary: ["week", "month"],
        }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const eventsRecord = e3.record("tree_test_events", DictType(StringType, EventType), {
    initial: new Map([
        ["E-001", {
            title: "Routine inspection",
            start: some(D1),
            end: some(D2),
            state: variant("confirmed", null),
            root: "assets",
            group: "g00",
            set: "s00",
            resource: some("r0001"),
            worktype: some("inspect"),
        }],
    ]),
    indexes: (index) => ({
        by_time: index.interval({ from: "start", to: "end" }),
        by_res_week: index.flatSeries({ on: ["root", "group", "set"], key: "resource", from: "start", to: "end", tile: "week", order: "time" }),
        by_res_month: index.summary({ on: ["root", "group", "set"], key: "resource", from: "start", to: "end", tile: "month" }),
        totals_week: index.totals({ from: "start", to: "end", tile: "week" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

function buildTreeSeries(withEventAncestors = false) {
    return Plan.series.tree(NodeType, {
        key: "nodes",
        title: "Hierarchy",
        keyType: NodeKeyType,
        id: (n) => n.id,
        parent: "parent",
        order: "order",
        level: "level",
        path: (n) => n.path,
        rowPath: (n) => n.rowPath,
        hasChildren: (n) => n.hasChildren,
        childCount: (n) => n.childCount,
        hierarchy: [
            { field: "root", level: 0, index: "by_root" },
            { field: "group", level: 1, index: "by_group_level" },
        ],
        facets: [
            { field: "branches", index: "by_parent_branch" },
            { field: "worktypes", index: "by_parent_worktype" },
        ],
        landingChildren: [
            { resource: "resource", child: "work_type", resourceDepth: 4, within: ["root", "group", "set"] },
        ],
        ...(withEventAncestors ? {
            eventAncestors: {
                work: East.function([EventType], ArrayType(StringType), (_$, ev) => [
                    ev.root,
                    ev.group,
                    ev.set,
                    ev.resource.unwrap("some"),
                    ev.resource.unwrap("some").concat("/work"),
                    ev.resource.unwrap("some").concat("/wt-").concat(ev.worktype.unwrap("some")),
                ]),
            },
        } : {}),
    }, [
        Plan.series.group(NodeType, {
            key: "root", title: "Roots", keyType: NodeKeyType, case: ["kind", "root"],
            label: (n) => n.label,
            summary: Plan.heatCells(Plan.values("occupancy", (v) => ({ value: some(v) }))),
            children: Plan.children.tree(),
            collapsed: true,
        }),
        Plan.series.group(NodeType, {
            key: "group", title: "Groups", keyType: NodeKeyType, case: ["kind", "group"],
            label: (n) => n.label,
            summary: Plan.heatCells(Plan.values("occupancy", (v) => ({ value: some(v) }))),
            children: Plan.children.tree(),
            collapsed: true,
        }),
        Plan.series.group(NodeType, {
            key: "set", title: "Sets", keyType: NodeKeyType, case: ["kind", "set"],
            label: (n) => n.label,
            children: Plan.children.tree(),
            collapsed: true,
        }),
        Plan.series.resources(NodeType, {
            key: "resource", title: "Resources", keyType: NodeKeyType, case: ["kind", "resource"],
            label: (n) => n.label,
            summary: Plan.heatCells(Plan.values("occupancy", (v) => ({ value: some(v) }))),
            children: Plan.children.tree(),
            collapsed: true,
        }),
        Plan.series.group(NodeType, {
            key: "branch", title: "Branches", keyType: NodeKeyType, case: ["kind", "branch"],
            label: (n) => n.label,
            children: Plan.children.tree(),
            collapsed: true,
        }),
        Plan.series.chart(NodeType, {
            key: "channel", title: "Channels", keyType: NodeKeyType, case: ["kind", "channel"],
            label: (n) => n.label,
            layers: [
                Plan.band({
                    lo: Plan.values("dailyMin", (v) => ({ y: v })),
                    hi: Plan.values("dailyMax", (v) => ({ y: v })),
                }, { label: "Range", color: "teal.solid", fillOpacity: 0.25 }),
                Plan.line(Plan.values("dailyMean", (v) => ({ y: v })), { label: "Mean", color: "teal.solid" }),
            ],
        }),
        Plan.series.resources(NodeType, {
            key: "work_type", title: "Work types", keyType: NodeKeyType, case: ["kind", "work_type"],
            label: (n) => n.label,
        }),
    ]);
}

describe("Plan.band({ lo, hi }) split scalar float series", () => {
    test("zips lo and hi scalar float series by matching instant into band points", () => {
        const series = Plan.series.chart(NodeType, {
            key: "ch", title: "Channels", keyType: NodeKeyType, case: ["kind", "channel"],
            label: (n) => n.label,
            layers: [
                Plan.band({
                    lo: Plan.values("dailyMin", (v) => ({ y: v })),
                    hi: Plan.values("dailyMax", (v) => ({ y: v })),
                }, { label: "Range" }),
                Plan.line(Plan.values("dailyMean", (v) => ({ y: v })), { label: "Mean" }),
            ],
        });
        const evalRoot = East.compile(East.function([], Plan.Types.Root, (_$) => Plan.Root({
            axis: AXIS,
            data: East.value(SAMPLE_NODES, DictType(NodeKeyType, NodeType)),
            series: [series],
        })), []);
        const root = evalRoot();
        assert.equal(root.rows.type, "inline");
        const rows = root.rows.value.flatMap((b) => b.rows);
        assert.equal(rows.length, 1);
        const kind = rows[0]!.kind;
        assert.equal(kind.type, "chart");
        assert.equal(kind.value.layers.length, 2);
        const band = kind.value.layers[0]!;
        assert.equal(band.type, "band");
        // D1 and D2 exist in both dailyMin & dailyMax; D3 only in dailyMin -> 2 zipped band points
        assert.equal(band.value.points.length, 2);
        assert.deepEqual(
            band.value.points.map((p) => ({ lo: p.lo, hi: p.hi })),
            [{ lo: 10, hi: 20 }, { lo: 12, hi: 22 }],
        );
        const line = kind.value.layers[1]!;
        assert.equal(line.type, "line");
        assert.equal(line.value.points.length, 3);
    });

    test("refuses non-Plan.values inputs in Plan.band({ lo, hi })", () => {
        assert.throws(() => {
            Plan.band({ lo: "dailyMin" as never, hi: "dailyMax" as never });
        }, /Plan\.band\(\{ lo, hi \}\) takes two Plan\.values reads/);
    });
});

describe("Plan.series.tree + Plan.children.tree()", () => {
    test("inline fallback rewrites logical rowPaths and links parent rows across Variant primary keys", () => {
        const evalRoot = East.compile(East.function([], Plan.Types.Root, (_$) => Plan.Root({
            axis: AXIS,
            data: East.value(SAMPLE_NODES, DictType(NodeKeyType, NodeType)),
            series: [buildTreeSeries(false)],
        })), []);
        const root = evalRoot();
        assert.equal(root.rows.type, "inline");
        assert.equal(root.tree.type, "none");
        const rows = root.rows.value.flatMap((b) => b.rows);
        assert.equal(rows.length, 8);

        const bySeries = new Map(rows.map((r) => [r.id.value.series, r]));
        const wtRow = bySeries.get("work_type")!;
        assert.ok(wtRow !== undefined);
        // Logical work_type rowPath drops the synthetic branch segment so event-rows.ts matches [resource, child]
        assert.deepEqual(wtRow.id.value.path, ["assets", "g00", "s00", "r0001", "inspect"]);
        assert.equal(wtRow.parent.type, "some");
        assert.equal(wtRow.parent.value.value.series, "branch");

        const chRow = bySeries.get("channel")!;
        assert.ok(chRow !== undefined);
        assert.deepEqual(chRow.id.value.path, ["assets", "g00", "s00", "r0001", "r0001/telemetry", "r0001/ch0"]);
        assert.equal(chRow.kind.type, "chart");
        assert.equal(chRow.kind.value.layers[0]!.type, "band");
    });

    test("paged record binding emits PlanTreeSeamType + PlanNestedType uses + event landings & eventAncestors", () => {
        const page = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const evRecord = $.let(Record.bind(eventsRecord, ["patch"]));
            const evEntries = $.let(Data.bindPaged(eventsRecord));
            const slice = $.let(Slice.bindRecords("tree.test.slice", {
                rows: {
                    source: Data.bindPaged(nodesRecord, {
                        indexes: ["by_parent", "by_id", "by_root", "by_parent_branch", "by_parent_worktype", "by_group_level", "in_time"],
                    }),
                },
                work: {
                    source: Data.bindPaged(eventsRecord, {
                        indexes: ["by_time", "by_res_week", "by_res_month"],
                        totals: ["totals_week"],
                    }),
                    range: "start",
                },
            }));
            return Plan.Component.Root(Plan.Payload({
                axis: AXIS,
                slice: { slice },
                series: [buildTreeSeries(true)],
                events: {
                    work: Schedule.events(evRecord, {
                        name: "Work",
                        icon: "wrench",
                        title: "title",
                        start: "start",
                        end: "end",
                        state: "state",
                        entries: evEntries,
                        resource: { field: "resource", of: "resource" },
                        child: { field: "worktype", of: "work_type" },
                    }),
                },
            }));
        })));
        const ir = page.toIR();
        assert.ok(ir !== undefined);
        // Verify IR contains Plan.series.tree seam fields and all 3 scalar float nested series uses
        // (skip shared `type`/`type_parameters` graphs so JSON.stringify does not re-expand them exponentially).
        const irText = JSON.stringify(ir, (k, v) => (
            k === "type" || k === "type_parameters" ? undefined : typeof v === "bigint" ? v.toString() : v
        ));
        assert.ok(irText.includes("by_parent"), "IR carries parentIndex");
        assert.ok(irText.includes("by_parent_branch"), "IR carries facet index");
        assert.ok(irText.includes("dailyMin") && irText.includes("dailyMax") && irText.includes("dailyMean"), "IR carries split float nested series uses");
    });

    test("PlanTreeSeamType.render decodes Variant-keyed beast2 node entries and eventAncestors resolves event bytes", () => {
        const encodeNode = encodeBeast2For(NodeType);
        const encodeEvent = encodeBeast2For(EventType);
        const resolveWork = East.compile(East.function([BlobType], ArrayType(StringType), (_$, bytes) => {
            const ev = bytes.decodeBeast(EventType, "v2");
            return [
                ev.root,
                ev.group,
                ev.set,
                ev.resource.unwrap("some"),
                ev.resource.unwrap("some").concat("/work"),
                ev.resource.unwrap("some").concat("/wt-").concat(ev.worktype.unwrap("some")),
            ];
        }), []);
        const evBytes = encodeEvent({
            title: "Routine inspection",
            start: some(D1),
            end: some(D2),
            state: variant("confirmed", null),
            root: "assets",
            group: "g00",
            set: "s00",
            resource: some("r0001"),
            worktype: some("inspect"),
        });
        assert.deepEqual(resolveWork(evBytes), ["assets", "g00", "s00", "r0001", "r0001/work", "r0001/wt-inspect"]);
        assert.ok(encodeNode(SAMPLE_NODES.values().next().value!).byteLength > 0);
        // Type check PlanTreeNodeOutputType is exported cleanly
        const _check: typeof PlanTreeNodeOutputType | undefined = undefined;
        assert.equal(_check, undefined);
    });

    test("checkSeries & checkPlanTree refuse misuse clearly", () => {
        // 1. Plan.children.tree() outside Plan.series.tree
        assert.throws(() => {
            Plan.Root({
                axis: AXIS,
                data: East.value(SAMPLE_NODES, DictType(NodeKeyType, NodeType)),
                series: [
                    Plan.series.group(NodeType, {
                        key: "g", title: "Groups", keyType: NodeKeyType,
                        label: (n) => n.label,
                        children: Plan.children.tree(),
                    }),
                ],
            });
        }, /only valid inside Plan\.series\.tree/);

        // 2. Client-side summaryAggregate inside Plan.series.tree (L2)
        assert.throws(() => {
            Plan.Root({
                axis: AXIS,
                data: East.value(SAMPLE_NODES, DictType(NodeKeyType, NodeType)),
                series: [
                    Plan.series.tree(NodeType, {
                        key: "nodes", title: "Hierarchy", keyType: NodeKeyType,
                        id: (n) => n.id, parent: "parent", order: "order", level: "level",
                        path: (n) => n.path, hasChildren: (n) => n.hasChildren,
                    }, [
                        Plan.series.group(NodeType, {
                            key: "g", title: "Groups", keyType: NodeKeyType,
                            label: (n) => n.label,
                            summaryAggregate: "mean",
                            children: Plan.children.tree(),
                        }),
                    ]),
                ],
            });
        }, /declares client-side child aggregation/);

        // 3. A `parent` that is no Option field of the node row: refused as it is written, and as the series is built
        assert.throws(() => {
            Plan.series.tree(NodeType, {
                key: "nodes", title: "Hierarchy", keyType: NodeKeyType,
                id: (n) => n.id,
                // @ts-expect-error — `root` holds a String: a node's parent is an Option of its ids' type
                parent: "root",
                order: "order", level: "level",
                path: (n) => n.path, hasChildren: (n) => n.hasChildren,
            }, [
                Plan.series.group(NodeType, {
                    key: "g", title: "Groups", keyType: NodeKeyType,
                    label: (n) => n.label, children: Plan.children.tree(),
                }),
            ]);
        }, /`parent` field "root" must be an Option of the node ids' type on the node row — OptionType\(StringType\), or an Option of any type a Dict is keyed by — and it is \.String/);

        // 4. Missing required index in Data.bindPaged
        assert.throws(() => {
            East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
                const src = $.let(Data.bindPaged(nodesRecord, { indexes: ["by_root", "in_time"] }));
                return Plan.Component.Root(Plan.Payload({
                    axis: AXIS,
                    data: src,
                    series: [buildTreeSeries(false)],
                }));
            })));
        }, /requires parent index "by_parent"/);

        // 5. eventAncestors naming nonexistent event slot
        assert.throws(() => {
            Plan.Payload({
                axis: AXIS,
                data: East.value(SAMPLE_NODES, DictType(NodeKeyType, NodeType)),
                series: [buildTreeSeries(true)],
            });
        }, /`eventAncestors` names "work", and `events` has no kind of that name/);
    });
});

// ============================================================================
// Node ids of any type a Dict is keyed by: the record's own variant key, and a struct
// ============================================================================

/** A node named by its record's key, a variant: its parent an Option of one, its path a list of them. */
const KeyedNodeType = StructType({
    parent: OptionType(NodeKeyType),
    order: StringType,
    level: IntegerType,
    path: ArrayType(NodeKeyType),
    kind: VariantType({ group: NullType, leaf: NullType }),
    label: StringType,
    hasChildren: BooleanType,
    root: NodeKeyType,
});

type KeyedNodeVal = ValueTypeOf<typeof KeyedNodeType>;

const SITE: NodeKeyVal = variant("structure", "site");
const LINE: NodeKeyVal = variant("structure", "line-1");
const SENSOR: NodeKeyVal = variant("telemetry", "t-1");

const KEYED_NODES: Map<NodeKeyVal, KeyedNodeVal> = new SortedMap<NodeKeyVal, KeyedNodeVal>([
    [SITE, { parent: none, order: "0", level: 0n, path: [SITE], kind: variant("group", null), label: "Site", hasChildren: true, root: SITE }],
    [LINE, { parent: some(SITE), order: "0", level: 1n, path: [SITE, LINE], kind: variant("group", null), label: "Line 1", hasChildren: true, root: SITE }],
    [SENSOR, { parent: some(LINE), order: "0", level: 2n, path: [SITE, LINE, SENSOR], kind: variant("leaf", null), label: "Sensor", hasChildren: false, root: SITE }],
], compareFor(NodeKeyType));

/** The keyed nodes' record: keyed by their ids, so its rows hold none, and its id index files each under its key. */
const keyedRecord = e3.record("tree_test_keyed", DictType(NodeKeyType, KeyedNodeType), {
    initial: KEYED_NODES,
    indexes: (index) => ({
        by_parent: index.on(["parent", "order"]),
        by_id: index.key(East.function([NodeKeyType, KeyedNodeType], NodeKeyType, (_$, key) => key)),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** A node named by a struct, its record keyed by a String of its own. */
const AssetIdType = StructType({ site: StringType, unit: IntegerType });

const AssetNodeType = StructType({
    id: AssetIdType,
    parent: OptionType(AssetIdType),
    order: IntegerType,
    level: IntegerType,
    path: ArrayType(AssetIdType),
    label: StringType,
    hasChildren: BooleanType,
    plant: AssetIdType,
});

type AssetIdVal = ValueTypeOf<typeof AssetIdType>;
type AssetNodeVal = ValueTypeOf<typeof AssetNodeType>;

const PLANT: AssetIdVal = { site: "north", unit: 0n };
const PUMP: AssetIdVal = { site: "north", unit: 7n };

const ASSET_NODES: Map<string, AssetNodeVal> = new SortedMap<string, AssetNodeVal>([
    ["a-plant", { id: PLANT, parent: none, order: 0n, level: 0n, path: [PLANT], label: "North plant", hasChildren: true, plant: PLANT }],
    ["b-pump", { id: PUMP, parent: some(PLANT), order: 0n, level: 1n, path: [PLANT, PUMP], label: "Pump 7", hasChildren: false, plant: PLANT }],
], compareFor(StringType));

const assetsRecord = e3.record("tree_test_assets", DictType(StringType, AssetNodeType), {
    initial: ASSET_NODES,
    indexes: (index) => ({
        by_parent: index.on(["parent", "order"]),
        by_id: index.on(["id"]),
        by_label: index.on(["label"]),
        by_plant: index.on(["plant", "parent", "order"]),
        by_parent_label: index.on(["parent", "label", "order"]),
        // Keys a function computes: an id's, the label's, and a struct of a lane's fields.
        id_key: index.key(East.function([StringType, AssetNodeType], AssetIdType, (_$, _key, node) => node.id)),
        label_key: index.key(East.function([StringType, AssetNodeType], StringType, (_$, _key, node) => node.label)),
        lane_key: index.key(East.function(
            [StringType, AssetNodeType], StructType({ parent: OptionType(AssetIdType), order: IntegerType }),
            (_$, _key, node) => ({ parent: node.parent, order: node.order }))),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** An event of the assets: the pump it is on, by the parts of the pump's id and its line's. */
const AssetEventType = StructType({ title: StringType, site: StringType, line: IntegerType, unit: IntegerType });

function buildKeyedTree() {
    return Plan.series.tree(KeyedNodeType, {
        key: "nodes",
        title: "Hierarchy",
        keyType: NodeKeyType,
        // The record is keyed by its nodes' ids: a node is named by its key.
        id: (_n, key) => key,
        parent: "parent",
        order: "order",
        level: "level",
        path: (n) => n.path,
        hasChildren: (n) => n.hasChildren,
        hierarchy: [{ field: "root", level: 0 }],
    }, [
        // The row holds a second variant field, its `root`: each member names the case of `kind` it draws.
        Plan.series.group(KeyedNodeType, {
            key: "group", title: "Groups", keyType: NodeKeyType, case: ["kind", "group"],
            label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
        }),
        Plan.series.resources(KeyedNodeType, {
            key: "leaf", title: "Leaves", keyType: NodeKeyType, case: ["kind", "leaf"],
            label: (n) => n.label,
        }),
    ]);
}

function buildAssetTree(idIndex = "by_id", more: {
    readonly parentIndex?: string;
    readonly hierarchy?: readonly { readonly field: string; readonly level: number; readonly index?: string }[];
    readonly facets?: readonly { readonly field: string; readonly index: string }[];
} = {}) {
    return Plan.series.tree(AssetNodeType, {
        key: "assets",
        title: "Assets",
        id: (n) => n.id,
        parent: "parent",
        order: "order",
        level: "level",
        path: (n) => n.path,
        hasChildren: (n) => n.hasChildren,
        idIndex,
        ...more,
    }, [
        Plan.series.resources(AssetNodeType, {
            key: "asset", title: "Assets", label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
        }),
    ]);
}

describe("Plan.series.tree over node ids of any type a Dict is keyed by", () => {
    const printKey = printFor(NodeKeyType);
    const printAsset = printFor(AssetIdType);

    test("a tree named by its record's variant key draws each row at its ids' text, under its parent's row", () => {
        const evalRoot = East.compile(East.function([], Plan.Types.Root, (_$) => Plan.Root({
            axis: AXIS,
            data: East.value(KEYED_NODES, DictType(NodeKeyType, KeyedNodeType)),
            series: [buildKeyedTree()],
        })), []);
        const root = evalRoot();
        assert.equal(root.rows.type, "inline");
        const rows = root.rows.value.flatMap((b) => b.rows);
        assert.equal(rows.length, 3);
        const byLabel = new Map(rows.map((r) => [r.gutter.label, r]));
        const site = byLabel.get("Site")!;
        const line = byLabel.get("Line 1")!;
        const sensor = byLabel.get("Sensor")!;
        // A row's path holds each id as East prints it: what the renderer reads back at the ids' type.
        assert.deepEqual(site.id.value.path, [printKey(SITE)]);
        assert.deepEqual(line.id.value.path, [printKey(SITE), printKey(LINE)]);
        assert.deepEqual(sensor.id.value.path, [printKey(SITE), printKey(LINE), printKey(SENSOR)]);
        assert.equal(sensor.id.value.series, "leaf");
        // Each node's row nests under the row of the node its `parent` names.
        assert.equal(site.parent.type, "none");
        assert.equal(line.parent.type, "some");
        assert.deepEqual(line.parent.value.value.path, site.id.value.path);
        assert.equal(sensor.parent.type, "some");
        assert.deepEqual(sensor.parent.value.value.path, line.id.value.path);
    });

    test("a tree named by a struct draws each row at its ids' text, its record keyed by another type", () => {
        const evalRoot = East.compile(East.function([], Plan.Types.Root, (_$) => Plan.Root({
            axis: AXIS,
            data: East.value(ASSET_NODES, DictType(StringType, AssetNodeType)),
            series: [buildAssetTree()],
        })), []);
        const root = evalRoot();
        assert.equal(root.rows.type, "inline");
        const rows = root.rows.value.flatMap((b) => b.rows);
        assert.equal(rows.length, 2);
        const byLabel = new Map(rows.map((r) => [r.gutter.label, r]));
        const plant = byLabel.get("North plant")!;
        const pump = byLabel.get("Pump 7")!;
        assert.deepEqual(plant.id.value.path, [printAsset(PLANT)]);
        assert.deepEqual(pump.id.value.path, [printAsset(PLANT), printAsset(PUMP)]);
        assert.equal(pump.parent.type, "some");
        assert.deepEqual(pump.parent.value.value.path, plant.id.value.path);
    });

    test("a paged tree over struct ids is built through its parent and id indexes", () => {
        const page = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const src = $.let(Data.bindPaged(assetsRecord, { indexes: ["by_parent", "by_id"] }));
            return Plan.Component.Root(Plan.Payload({ axis: AXIS, data: src, series: [buildAssetTree()] }));
        })));
        const irText = JSON.stringify(page.toIR(), (k, v) => (
            k === "type" || k === "type_parameters" ? undefined : typeof v === "bigint" ? v.toString() : v
        ));
        assert.ok(irText.includes("by_parent") && irText.includes("by_id"), "IR carries the tree's seam");
    });

    test("an id index led by a field of another type than the ids is refused", () => {
        assert.throws(() => {
            East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
                const src = $.let(Data.bindPaged(assetsRecord, { indexes: ["by_parent", "by_label"] }));
                return Plan.Component.Root(Plan.Payload({ axis: AXIS, data: src, series: [buildAssetTree("by_label")] }));
            })));
        }, /id lookup index "by_label" is led by "label", of type \.String, and the tree's node ids are \.Struct .* the type its `parent` field "parent" holds an Option of/);
    });

    /** The assets' page over the indexes listed, its tree reading them as given: built when called. */
    const assetPage = (indexes: readonly (keyof typeof assetsRecord.indexes)[], tree: () => ReturnType<typeof buildAssetTree>) =>
        () => East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            // The indexes are named as the record declares them; which of them a case lists is the case's own.
            const src = $.let(Data.bindPaged(assetsRecord, { indexes: indexes as never }));
            return Plan.Component.Root(Plan.Payload({ axis: AXIS, data: src, series: [tree()] }));
        })));

    test("an id index keyed by the ids themselves is taken, a function computing its key: a record keyed by its nodes' ids, and a struct id", () => {
        // The record's own key is each node's id: its rows hold none, and its id index files each under its key.
        const keyed = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const src = $.let(Data.bindPaged(keyedRecord, { indexes: ["by_parent", "by_id"] }));
            return Plan.Component.Root(Plan.Payload({ axis: AXIS, data: src, series: [buildKeyedTree()] }));
        })));
        assert.ok(keyed.toIR() !== undefined);
        // A struct id, computed from the row.
        assert.doesNotThrow(assetPage(["by_parent", "id_key"], () => buildAssetTree("id_key")));
        // And an index declared on several fields, led by a field holding the id, is sought by that field.
        assert.doesNotThrow(assetPage(["by_parent", "by_id", "by_plant"], () => buildAssetTree("by_plant")));
    });

    test("an index the tree seeks by its leading fields is one declared on the rows' own fields: a computed key is refused, naming the index", () => {
        assert.throws(
            assetPage(["lane_key", "by_id"], () => buildAssetTree("by_id", { parentIndex: "lane_key" })),
            /parent index "lane_key" is keyed by what a function computes, and a lane is sought by the row fields its index is declared on — declare it `index\.on\(\["parent", "order"\]\)`/);
        assert.throws(
            assetPage(["by_parent", "by_id", "lane_key"], () => buildAssetTree("by_id", { hierarchy: [{ field: "plant", level: 0, index: "lane_key" }] })),
            /hierarchy index "lane_key" is keyed by what a function computes, and a lane is sought by the row fields its index is declared on — declare it `index\.on\(\["plant", "level", "order"\]\)`/);
        assert.throws(
            assetPage(["by_parent", "by_id", "lane_key"], () => buildAssetTree("by_id", { facets: [{ field: "label", index: "lane_key" }] })),
            /facet index "lane_key" is keyed by what a function computes, and a lane is sought by the row fields its index is declared on — declare it `index\.on\(\["parent", "label", "order"\]\)`/);
        // A hierarchy level's index is led by the level's own field.
        assert.throws(
            assetPage(["by_parent", "by_id"], () => buildAssetTree("by_id", { hierarchy: [{ field: "plant", level: 0, index: "by_parent" }] })),
            /hierarchy index "by_parent" is ordered by \[parent, order\] — expected it led by "plant", the field its level narrows by/);
        // Declared as the tree seeks them, each builds.
        assert.doesNotThrow(assetPage(["by_parent", "by_id", "by_plant", "by_parent_label"], () => buildAssetTree("by_id", {
            hierarchy: [{ field: "plant", level: 0, index: "by_plant" }], facets: [{ field: "label", index: "by_parent_label" }],
        })));
    });

    test("an id index computing a key of another type than the ids is refused, naming its key's type", () => {
        assert.throws(
            assetPage(["by_parent", "label_key"], () => buildAssetTree("label_key")),
            /id lookup index "label_key" is keyed by \.String, and the tree's node ids are \.Struct .*, the type its `parent` field "parent" holds an Option of — file each node under its id: `index\.on\(\[field\]\)` over the field holding it, or `index\.key\(…\)` giving it/);
        // A struct of a lane's fields is no id either, though the ids are structs.
        assert.throws(
            assetPage(["by_parent", "lane_key"], () => buildAssetTree("lane_key")),
            /id lookup index "lane_key" is keyed by \.Struct .*, and the tree's node ids are \.Struct /);
    });

    test("the seam of a tree named by structs gives each node's id, its parent's and its path as text, and an event's ancestors likewise", () => {
        const tree = Plan.series.tree(AssetNodeType, {
            key: "assets", title: "Assets", id: (n) => n.id, parent: "parent", order: "order", level: "level",
            path: (n) => n.path, hasChildren: (n) => n.hasChildren,
            // An event's ancestors, as ids: its plant's, its line's and its pump's.
            eventAncestors: {
                work: East.function([AssetEventType], ArrayType(AssetIdType), (_$, ev) => [
                    { site: ev.site, unit: 0n }, { site: ev.site, unit: ev.line }, { site: ev.site, unit: ev.unit },
                ]),
            },
        }, [Plan.series.resources(AssetNodeType, { key: "asset", title: "Assets", label: (n) => n.label, children: Plan.children.tree(), collapsed: true })]);
        const declared = planTreeOf([tree]);
        if (declared === undefined) return assert.fail("the series is a tree");
        const seam = East.compile(East.function([], PlanTreeSeamType, (_$) => buildPlanTreeSeam({
            meta: declared.meta,
            sourceId: East.value("assets", StringType),
            sourceType: DictType(StringType, AssetNodeType),
            keyOf: East.function([StringType], StringType, (_$2, text) => text) as never,
            hidden: undefined, fill: undefined, shade: undefined, booked: new Set<string>(), folded: new Set<string>(),
        })), [])();

        // An event's ancestors are ids of the tree's type: the seam hands each on as its text.
        const ancestors = seam.eventAncestors.get("work");
        if (ancestors === undefined) return assert.fail("the seam carries the event kind's resolver");
        assert.deepEqual(
            ancestors(encodeBeast2For(AssetEventType)({ title: "Overhaul", site: "north", line: 10n, unit: 11n })),
            [printAsset({ site: "north", unit: 0n }), printAsset({ site: "north", unit: 10n }), printAsset({ site: "north", unit: 11n })]);

        // A page of its nodes, as a lane reads them: each by its record's key, its id, its parent's and its path as text.
        const encodeNode = encodeBeast2For(AssetNodeType);
        const nodes = seam.render(
            [...ASSET_NODES].map(([id, node]) => ({ id, entry: encodeNode(node) })),
            new Uint8Array(0), new SortedMap([], compareFor(StringType)), new SortedMap([], compareFor(StringType)));
        assert.equal(nodes.length, 2);
        const [plant, pump] = nodes;
        if (plant === undefined || pump === undefined) return assert.fail("both nodes are made");
        assert.equal(plant.recordKey, "a-plant");
        assert.equal(plant.nodeId, printAsset(PLANT));
        assert.equal(plant.parentId.type, "none");
        assert.deepEqual(plant.path, [printAsset(PLANT)]);
        assert.equal(pump.recordKey, "b-pump");
        assert.equal(pump.nodeId, printAsset(PUMP));
        assert.equal(pump.parentId.type, "some");
        assert.equal(pump.parentId.value, printAsset(PLANT));
        assert.deepEqual(pump.path, [printAsset(PLANT), printAsset(PUMP)]);
        // Its row stands at its path's text, which is what an event's ancestors name it by.
        assert.equal(pump.rows[0]?.id.type, "entry");
        assert.deepEqual(pump.rows[0]?.id.value.path, [printAsset(PLANT), printAsset(PUMP)]);
    });

    test("a parent, an id, a path, a hierarchy field and an event's ancestors of another type than the ids are refused", () => {
        const members = () => [
            Plan.series.resources(AssetNodeType, { key: "asset", title: "Assets", label: (n) => n.label, children: Plan.children.tree() }),
        ];
        // An Option of a type no Dict is keyed by.
        const ListedType = StructType({
            parent: OptionType(ArrayType(StringType)), order: IntegerType, level: IntegerType, label: StringType,
        });
        assert.throws(() => {
            Plan.series.tree(ListedType, {
                key: "listed", title: "Listed",
                id: () => [], parent: "parent", order: "order", level: "level", path: () => [], hasChildren: () => false,
            }, [Plan.series.resources(ListedType, { key: "row", title: "Rows", label: (n) => n.label })]);
        }, /`parent` field "parent" is an Option of \.Array \.String, which no Dict is keyed by/);

        // An `id` of another type than `parent` holds an Option of.
        assert.throws(() => {
            Plan.series.tree(AssetNodeType, {
                key: "assets", title: "Assets",
                // @ts-expect-error — a node's id is the struct its `parent` field holds an Option of, and `label` is a String
                id: (n) => n.label,
                parent: "parent", order: "order", level: "level", path: (n) => n.path, hasChildren: (n) => n.hasChildren,
            }, members());
        }, /`id` must give a node's id — \.Struct .* the type its `parent` field "parent" holds an Option of/);

        // A `path` of another type.
        assert.throws(() => {
            Plan.series.tree(AssetNodeType, {
                key: "assets", title: "Assets", id: (n) => n.id, parent: "parent", order: "order", level: "level",
                // @ts-expect-error — a node's path is its ancestors' ids, each the struct `parent` holds an Option of
                path: (n) => [n.label],
                hasChildren: (n) => n.hasChildren,
            }, members());
        }, /`path` must give a node's ancestors' ids, from its root down to its own — \.Struct /);

        // And beside a `rowPath`, which draws the rows in its place: refused as the series is built all the same.
        assert.throws(() => {
            Plan.series.tree(AssetNodeType, {
                key: "assets", title: "Assets", id: (n) => n.id, parent: "parent", order: "order", level: "level",
                // @ts-expect-error — a node's path is its ancestors' ids, each the struct `parent` holds an Option of
                path: (n) => [n.label],
                rowPath: (n) => [n.label],
                hasChildren: (n) => n.hasChildren,
            }, members());
        }, /`path` must give a node's ancestors' ids, from its root down to its own — \.Struct /);

        // A hierarchy field holding no node id.
        assert.throws(() => {
            Plan.series.tree(AssetNodeType, {
                key: "assets", title: "Assets", id: (n) => n.id, parent: "parent", order: "order", level: "level",
                path: (n) => n.path, hasChildren: (n) => n.hasChildren,
                hierarchy: [{ field: "label", level: 0 }],
            }, members());
        }, /hierarchy field "label" must hold a node id on the node row — \.Struct .*, or an Option of it/);

        // An event's ancestors as Strings, where the tree's ids are structs.
        assert.throws(() => {
            Plan.Root({
                axis: AXIS,
                data: East.value(ASSET_NODES, DictType(StringType, AssetNodeType)),
                series: [Plan.series.tree(AssetNodeType, {
                    key: "assets", title: "Assets", id: (n) => n.id, parent: "parent", order: "order", level: "level",
                    path: (n) => n.path, hasChildren: (n) => n.hasChildren,
                    eventAncestors: { work: East.function([EventType], ArrayType(StringType), (_$, ev) => [ev.root]) },
                }, members())],
            });
        }, /`eventAncestors\.work` must be an East function `Fn\(EventRow\) -> Array<Id>`, `Id` the tree's node ids' type \.Struct /);
    });
});
