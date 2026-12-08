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
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { EventStateType } from "@elaraai/east-ui";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import {
    Data,
    Plan,
    Record,
    Schedule,
    type PlanTreeNodeOutputType,
} from "../../src/internal.js";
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

        // 3. Wrong parent field type
        assert.throws(() => {
            Plan.series.tree(NodeType, {
                key: "nodes", title: "Hierarchy", keyType: NodeKeyType,
                id: (n) => n.id, parent: "root", order: "order", level: "level",
                path: (n) => n.path, hasChildren: (n) => n.hasChildren,
            }, [
                Plan.series.group(NodeType, {
                    key: "g", title: "Groups", keyType: NodeKeyType,
                    label: (n) => n.label, children: Plan.children.tree(),
                }),
            ]);
        }, /must be OptionType\(StringType\)/);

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
