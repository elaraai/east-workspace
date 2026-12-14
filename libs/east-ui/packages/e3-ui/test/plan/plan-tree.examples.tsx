/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

/**
 * Parent-keyed flat-node deep tree Plan (`Plan.series.tree` + `Plan.children.tree()`)
 * with split scalar-float `Plan.band({ lo, hi })` + `Plan.line`, Slice rail
 * narrowing across Assets and sub-parts, and direct Event-ID search via
 * `eventAncestors` over two composite-ready records (`plan_tree_nodes` and
 * `plan_tree_events`).
 *
 * @packageDocumentation
 */

import {
    ArrayType,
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
    example,
    none,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { Box, EventStateType, Reactive, Slice, UIComponentType } from "@elaraai/east-ui";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** Monday 6 July 2026, where the example tree's two-week window begins. */
const TREE_START = new Date("2026-07-06T00:00:00Z");
const TREE_END = new Date("2026-07-20T00:00:00Z");
const DAY_MS = 86_400_000;

/** Composite-ready primary key partitioning structure, telemetry channels, and user-owned nodes. */
export const PlanTreeNodeKey = VariantType({
    structure: StringType,
    telemetry: StringType,
    own: StringType,
});

/** Structural kind of one flat node in the example tree. */
export const PlanTreeNodeKind = VariantType({
    root: NullType,
    group: NullType,
    set: NullType,
    resource: NullType,
    branch: NullType,
    channel: NullType,
    work_type: NullType,
});

/** One flat parent-keyed tree node in `plan_tree_nodes`. */
export const PlanTreeNode = StructType({
    id: StringType,
    parent: OptionType(StringType),
    order: StringType,
    level: IntegerType,
    path: ArrayType(StringType),
    rowPath: ArrayType(StringType),
    kind: PlanTreeNodeKind,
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

/** The flat nodes dictionary type. */
export const PlanTreeNodes = DictType(PlanTreeNodeKey, PlanTreeNode);

/** One scheduled work event landing on a resource's work-type leaf row. */
export const PlanTreeEvent = StructType({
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

/** The work events dictionary type, keyed by Event ID. */
export const PlanTreeEvents = DictType(StringType, PlanTreeEvent);

type TreeNodeKeyVal = ValueTypeOf<typeof PlanTreeNodeKey>;
type TreeNodeVal = ValueTypeOf<typeof PlanTreeNode>;
type TreeEventVal = ValueTypeOf<typeof PlanTreeEvent>;

const compareDate = compareFor(DateTimeType);
const compareNodeKey = compareFor(PlanTreeNodeKey);
const compareString = compareFor(StringType);

/** Builds a compact 14-day scalar-float series for the example records. */
function makeDailySeries(base: number, offset: number): Map<Date, number> {
    const entries: [Date, number][] = [];
    for (let d = 0; d < 14; d++) {
        entries.push([new Date(TREE_START.getTime() + d * DAY_MS), base + ((offset + d) % 5) * 2]);
    }
    return new SortedMap(entries, compareDate);
}

/** Builds a small 2-group 6-level tree fixture for the showcase example. */
function initialTreeData(): { nodes: Map<TreeNodeKeyVal, TreeNodeVal>; events: Map<string, TreeEventVal> } {
    const emptyDates = (): Map<Date, number> => new SortedMap([], compareDate);
    const nodes = new SortedMap<TreeNodeKeyVal, TreeNodeVal>([], compareNodeKey);
    const events = new SortedMap<string, TreeEventVal>([], compareString);

    nodes.set(variant("structure", "assets"), {
        id: "assets", parent: none, order: "00-assets", level: 0n,
        path: ["assets"], rowPath: ["assets"], kind: variant("root", null), label: "Assets",
        hasChildren: true, childCount: some(2n),
        root: "assets", group: none, set: none, resource: none,
        branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect", "service"]),
        occupancy: makeDailySeries(52, 0), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
    });
    nodes.set(variant("structure", "utilities"), {
        id: "utilities", parent: none, order: "01-utilities", level: 0n,
        path: ["utilities"], rowPath: ["utilities"], kind: variant("root", null), label: "Utilities",
        hasChildren: false, childCount: some(0n),
        root: "utilities", group: none, set: none, resource: none,
        branches: new Set(["telemetry"]), worktypes: new Set(),
        occupancy: makeDailySeries(30, 2), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
    });

    for (let g = 0; g < 2; g++) {
        const gId = `g0${g}`;
        const sId = `${gId}-s00`;
        const rId = `r0${g}00`;
        const telId = `${rId}/telemetry`;
        const chId = `${rId}/temp`;
        const workId = `${rId}/work`;

        nodes.set(variant("structure", gId), {
            id: gId, parent: some("assets"), order: gId, level: 1n,
            path: ["assets", gId], rowPath: ["assets", gId], kind: variant("group", null), label: `Group 0${g}`,
            hasChildren: true, childCount: some(1n),
            root: "assets", group: some(gId), set: none, resource: none,
            branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect", "service"]),
            occupancy: makeDailySeries(45 + g * 10, g), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
        });
        nodes.set(variant("structure", sId), {
            id: sId, parent: some(gId), order: sId, level: 2n,
            path: ["assets", gId, sId], rowPath: ["assets", gId, sId], kind: variant("set", null), label: `Set 0${g}.00`,
            hasChildren: true, childCount: some(1n),
            root: "assets", group: some(gId), set: some(sId), resource: none,
            branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect", "service"]),
            occupancy: emptyDates(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
        });
        nodes.set(variant("structure", rId), {
            id: rId, parent: some(sId), order: rId, level: 3n,
            path: ["assets", gId, sId, rId], rowPath: ["assets", gId, sId, rId], kind: variant("resource", null), label: `Resource ${rId}`,
            hasChildren: true, childCount: some(2n),
            root: "assets", group: some(gId), set: some(sId), resource: some(rId),
            branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect", "service"]),
            occupancy: makeDailySeries(58 + g * 8, g + 1), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
        });
        nodes.set(variant("structure", telId), {
            id: telId, parent: some(rId), order: "0-telemetry", level: 4n,
            path: ["assets", gId, sId, rId, telId], rowPath: ["assets", gId, sId, rId, telId],
            kind: variant("branch", null), label: "Telemetry",
            hasChildren: true, childCount: none,
            root: "assets", group: some(gId), set: some(sId), resource: some(rId),
            branches: new Set(["telemetry"]), worktypes: new Set(),
            occupancy: emptyDates(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
        });
        nodes.set(variant("telemetry", chId), {
            id: chId, parent: some(telId), order: "00-temp", level: 5n,
            path: ["assets", gId, sId, rId, telId, chId], rowPath: ["assets", gId, sId, rId, telId, chId],
            kind: variant("channel", null), label: "Temperature",
            hasChildren: false, childCount: none,
            root: "assets", group: some(gId), set: some(sId), resource: some(rId),
            branches: new Set(["telemetry"]), worktypes: new Set(),
            occupancy: emptyDates(),
            dailyMin: makeDailySeries(14, g),
            dailyMean: makeDailySeries(20, g),
            dailyMax: makeDailySeries(26, g),
        });
        nodes.set(variant("structure", workId), {
            id: workId, parent: some(rId), order: "1-work", level: 4n,
            path: ["assets", gId, sId, rId, workId], rowPath: ["assets", gId, sId, rId, workId],
            kind: variant("branch", null), label: "Work",
            hasChildren: true, childCount: some(2n),
            root: "assets", group: some(gId), set: some(sId), resource: some(rId),
            branches: new Set(["work"]), worktypes: new Set(["inspect", "service"]),
            occupancy: emptyDates(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
        });
        for (const wt of ["inspect", "service"] as const) {
            const wtId = `${rId}/wt-${wt}`;
            nodes.set(variant("structure", wtId), {
                id: wtId, parent: some(workId), order: wt, level: 5n,
                path: ["assets", gId, sId, rId, workId, wtId], rowPath: ["assets", gId, sId, rId, wt],
                kind: variant("work_type", null), label: wt === "inspect" ? "Inspect" : "Service",
                hasChildren: false, childCount: some(0n),
                root: "assets", group: some(gId), set: some(sId), resource: some(rId),
                branches: new Set(["work"]), worktypes: new Set([wt]),
                occupancy: emptyDates(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
            });
        }
        events.set(`EV-00${g + 1}`, {
            title: `Inspect ${rId}`,
            start: some(new Date(TREE_START.getTime() + (2 + g * 3) * DAY_MS)),
            end: some(new Date(TREE_START.getTime() + (4 + g * 3) * DAY_MS)),
            state: variant("confirmed", null),
            root: "assets", group: gId, set: sId, resource: some(rId), worktype: some("inspect"),
        });
    }
    return { nodes, events };
}

/** Flat parent-keyed deep-tree nodes record for `planDeepTree`. */
export const planTreeNodes = e3.record("plan_tree_nodes", PlanTreeNodes, {
    initial: () => initialTreeData().nodes,
    indexes: (index) => ({
        by_parent: index.on(["parent", "order"]),
        by_id: index.on(["id"]),
        by_root: index.on(["root", "parent", "order"]),
        by_branch: index.on(["branches"]),
        by_worktype: index.on(["worktypes"]),
        by_parent_branch: index.on(["parent", "branches", "order"]),
        by_parent_worktype: index.on(["parent", "worktypes", "order"]),
        by_group_level: index.on(["group", "level", "order"]),
        by_set_level: index.on(["set", "level", "order"]),
        by_resource_level: index.on(["resource", "level", "order"]),
        by_label: index.on(["label"]),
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

/** Scheduled work events record for `planDeepTree`. */
export const planTreeEvents = e3.record("plan_tree_events", PlanTreeEvents, {
    initial: () => initialTreeData().events,
    indexes: (index) => ({
        by_time: index.interval({ from: "start", to: "end" }),
        by_res_week: index.flatSeries({ on: ["root", "group", "set"], key: "resource", from: "start", to: "end", tile: "week", order: "time" }),
        by_res_month: index.summary({ on: ["root", "group", "set"], key: "resource", from: "start", to: "end", tile: "month" }),
        by_wt_week: index.summary({ on: ["worktype"], key: "resource", from: "start", to: "end", tile: "week" }),
        by_wt_month: index.summary({ on: ["worktype"], key: "resource", from: "start", to: "end", tile: "month" }),
        totals_week: index.totals({ from: "start", to: "end", tile: "week" }),
        totals_root_week: index.totals({ on: ["root"], from: "start", to: "end", tile: "week" }),
        totals_group_week: index.totals({ on: ["root", "group"], from: "start", to: "end", tile: "week" }),
        totals_set_week: index.totals({ on: ["root", "group", "set"], from: "start", to: "end", tile: "week" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/**
 * Deep flat-node hierarchy Plan (`Plan.series.tree` + `Plan.children.tree()`):
 * - Lazily pages each expanded parent through its `(parent, order)` index,
 * - Draws split scalar-float `Plan.band({ lo, hi })` + `Plan.line` telemetry
 *   channels using numeric `index.nestedSeries.values()`,
 * - Narrows the gutter tree by Assets & sub-parts through the Slice rail, and
 * - Supports direct Event-ID search via `eventAncestors`.
 */
export const planDeepTree = example({
    keywords: [
        "Plan", "Plan.series.tree", "Plan.children.tree", "Plan.band", "lo", "hi", "deep tree",
        "flat node", "parent-keyed", "composite record", "Slice.bindRecords", "eventAncestors",
        "jumpToPath", "telemetry", "hierarchy", "facets",
    ],
    description: "A 6-level parent-keyed deep tree Plan using Plan.series.tree and Plan.children.tree() over two composite-ready records, with split-float Plan.band({ lo, hi }) + Plan.line telemetry charts, Slice rail filters across Assets and sub-parts, and direct Event-ID search via eventAncestors",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            const evRec = $.let(Record.bind(planTreeEvents));
            const evEntries = $.let(Data.bindPaged(planTreeEvents));
            const slice = $.let(Slice.bindRecords("ex.planDeepTree", {
                rows: {
                    source: Data.bindPaged(planTreeNodes, {
                        indexes: [
                            "by_parent", "by_id", "by_root",
                            "by_branch", "by_worktype",
                            "by_parent_branch", "by_parent_worktype",
                            "by_group_level", "by_set_level", "by_resource_level",
                            "by_label", "in_time",
                        ],
                    }),
                    label: "Assets",
                    fields: {
                        root: { label: "Root", hints: ["assets", "utilities"] },
                        group: { label: "Group", hints: ["g00", "g01"] },
                        set: { label: "Set" },
                        resource: { label: "Resource" },
                        branches: { label: "Branch", hints: ["telemetry", "work"] },
                        worktypes: { label: "Work type", hints: ["inspect", "service"] },
                        label: { label: "Name" },
                    },
                    search: ["label", "set", "resource"],
                },
                work: {
                    source: Data.bindPaged(planTreeEvents, {
                        indexes: ["by_time", "by_res_week", "by_res_month", "by_wt_week", "by_wt_month"],
                        totals: ["totals_week", "totals_root_week", "totals_group_week", "totals_set_week"],
                    }),
                    label: "Work",
                    range: "start",
                    fields: { start: { label: "Dates" } },
                    search: [],
                },
            }));
            const axis = $.const(Plan.axis({
                window: { min: TREE_START, max: TREE_END },
                resolution: "day",
                resolutions: ["day", "week", "month"],
            }));
            return (
                <Box height="560px">
                    <Plan
                        id="ex-plan-deep-tree"
                        axis={axis}
                        slice={{ slice }}
                        inspector
                        series={[
                            Plan.series.tree(PlanTreeNode, {
                                key: "nodes",
                                title: "Assets",
                                keyType: PlanTreeNodeKey,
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
                                    { field: "set", level: 2, index: "by_set_level" },
                                    { field: "resource", level: 3, index: "by_resource_level" },
                                ],
                                facets: [
                                    { field: "branches", index: "by_parent_branch" },
                                    { field: "worktypes", index: "by_parent_worktype" },
                                ],
                                landingChildren: [
                                    { resource: "resource", child: "work_type", resourceDepth: 4, within: ["root", "group", "set"] },
                                ],
                                eventAncestors: {
                                    work: East.function([PlanTreeEvent], ArrayType(StringType), (_$2, ev) => [
                                        ev.root,
                                        ev.group,
                                        ev.set,
                                        ev.resource.unwrap("some"),
                                        ev.resource.unwrap("some").concat("/work"),
                                        ev.resource.unwrap("some").concat("/wt-").concat(ev.worktype.unwrap("some")),
                                    ]),
                                },
                            }, [
                                Plan.series.group(PlanTreeNode, {
                                    key: "root", title: "Roots", keyType: PlanTreeNodeKey, case: ["kind", "root"],
                                    label: (n) => n.label,
                                    summary: Plan.heatCells(Plan.values("occupancy", (v) => ({ value: some(v) }))),
                                    children: Plan.children.tree(),
                                    collapsed: true,
                                }),
                                Plan.series.group(PlanTreeNode, {
                                    key: "group", title: "Groups", keyType: PlanTreeNodeKey, case: ["kind", "group"],
                                    label: (n) => n.label,
                                    summary: Plan.heatCells(Plan.values("occupancy", (v) => ({ value: some(v) }))),
                                    children: Plan.children.tree(),
                                    collapsed: true,
                                }),
                                Plan.series.group(PlanTreeNode, {
                                    key: "set", title: "Sets", keyType: PlanTreeNodeKey, case: ["kind", "set"],
                                    label: (n) => n.label,
                                    children: Plan.children.tree(),
                                    collapsed: true,
                                }),
                                Plan.series.resources(PlanTreeNode, {
                                    key: "resource", title: "Resources", keyType: PlanTreeNodeKey, case: ["kind", "resource"],
                                    label: (n) => n.label,
                                    summary: Plan.heatCells(Plan.values("occupancy", (v) => ({ value: some(v) }))),
                                    children: Plan.children.tree(),
                                    collapsed: true,
                                }),
                                Plan.series.group(PlanTreeNode, {
                                    key: "branch", title: "Branches", keyType: PlanTreeNodeKey, case: ["kind", "branch"],
                                    label: (n) => n.label,
                                    children: Plan.children.tree(),
                                    collapsed: true,
                                }),
                                Plan.series.chart(PlanTreeNode, {
                                    key: "channel", title: "Channels", keyType: PlanTreeNodeKey, case: ["kind", "channel"],
                                    label: (n) => n.label,
                                    layers: [
                                        Plan.band({
                                            lo: Plan.values("dailyMin", (v) => ({ y: v })),
                                            hi: Plan.values("dailyMax", (v) => ({ y: v })),
                                        }, { label: "Range", color: "teal.solid", fillOpacity: 0.25 }),
                                        Plan.line(Plan.values("dailyMean", (v) => ({ y: v })), { label: "Mean", color: "teal.solid" }),
                                    ],
                                }),
                                Plan.series.resources(PlanTreeNode, {
                                    key: "work_type", title: "Work types", keyType: PlanTreeNodeKey, case: ["kind", "work_type"],
                                    label: (n) => n.label,
                                }),
                            ]),
                        ]}
                        events={{
                            work: Schedule.events(evRec, {
                                name: "Work", icon: "wrench", draw: "span",
                                title: "title", start: "start", end: "end", state: "state",
                                entries: evEntries, source: "work",
                                resource: { field: "resource", of: "resource" },
                                child: { field: "worktype", of: "work_type" },
                            }),
                        }}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// Typed-key deep tree with variant NodeId, `step`, and variant key `case` (#1979)
// ============================================================================

/** Typed resource reference carried on events: each case names a resource branch. */
export const PlanTypedResource = VariantType({
    unit: StringType,
    machine: StringType,
    item: StringType,
});

/** Typed child section key: a variant (never printed to a String field on rows or events). */
export const PlanTypedSection = VariantType({
    prep: NullType,
    run: OptionType(StringType),
});

/** Composite variant node id serving as both record primary key and parent-link id. */
export const PlanTypedNodeId = VariantType({
    top: StringType,
    group: OptionType(StringType),
    unit: StringType,
    work: StringType,
    machine: StringType,
    section: StructType({ on: PlanTypedResource, section: PlanTypedSection }),
    item: StringType,
});

/** Flat node row keyed directly by `PlanTypedNodeId` — no String `rowPath` or `row` field needed. */
export const PlanTypedNode = StructType({
    parent: OptionType(PlanTypedNodeId),
    order: StringType,
    level: IntegerType,
    path: ArrayType(PlanTypedNodeId),
    label: StringType,
    hasChildren: BooleanType,
    childCount: OptionType(IntegerType),
});

/** Scheduled event row landing through typed `on`, `section`, and ancestor `topNode` variants. */
export const PlanTypedEvent = StructType({
    title: StringType,
    start: OptionType(DateTimeType),
    end: OptionType(DateTimeType),
    state: EventStateType,
    topNode: PlanTypedNodeId,
    on: PlanTypedResource,
    section: OptionType(PlanTypedSection),
});

type TypedNodeIdVal = ValueTypeOf<typeof PlanTypedNodeId>;
type TypedNodeVal = ValueTypeOf<typeof PlanTypedNode>;
type TypedEventVal = ValueTypeOf<typeof PlanTypedEvent>;

function initialTypedTreeData(): { nodes: Map<TypedNodeIdVal, TypedNodeVal>; events: Map<string, TypedEventVal> } {
    const nodes = new SortedMap<TypedNodeIdVal, TypedNodeVal>([], compareFor(PlanTypedNodeId));
    const events = new SortedMap<string, TypedEventVal>([], compareString);

    const topUnits: TypedNodeIdVal = variant("top", "units");
    const grpA: TypedNodeIdVal = variant("group", some("A"));
    const unit1: TypedNodeIdVal = variant("unit", "U-1");
    const work1: TypedNodeIdVal = variant("work", "U-1");
    const secPrep: ValueTypeOf<typeof PlanTypedSection> = variant("prep", null);
    const secRun: ValueTypeOf<typeof PlanTypedSection> = variant("run", some("day"));
    const unitPrepId: TypedNodeIdVal = variant("section", { on: variant("unit", "U-1"), section: secPrep });
    const unitRunId: TypedNodeIdVal = variant("section", { on: variant("unit", "U-1"), section: secRun });
    const topMachines: TypedNodeIdVal = variant("top", "machines");
    const machine1: TypedNodeIdVal = variant("machine", "M-1");
    const machPrepId: TypedNodeIdVal = variant("section", { on: variant("machine", "M-1"), section: secPrep });
    const topItems: TypedNodeIdVal = variant("top", "items");
    const item1: TypedNodeIdVal = variant("item", "I-1");

    // Branch 1 (depth 3 resource + skipped synthetic branch): top -> group -> unit -> (work) -> section
    nodes.set(topUnits, { parent: none, order: "0-units", level: 0n, path: [topUnits], label: "Units", hasChildren: true, childCount: some(1n) });
    nodes.set(grpA, { parent: some(topUnits), order: "A", level: 1n, path: [topUnits, grpA], label: "Group A", hasChildren: true, childCount: some(1n) });
    nodes.set(unit1, { parent: some(grpA), order: "U-1", level: 2n, path: [topUnits, grpA, unit1], label: "Unit 1", hasChildren: true, childCount: some(1n) });
    nodes.set(work1, { parent: some(unit1), order: "work", level: 3n, path: [topUnits, grpA, unit1, work1], label: "Work", hasChildren: true, childCount: some(2n) });
    nodes.set(unitPrepId, { parent: some(work1), order: "0-prep", level: 4n, path: [topUnits, grpA, unit1, work1, unitPrepId], label: "Prep", hasChildren: false, childCount: some(0n) });
    nodes.set(unitRunId, { parent: some(work1), order: "1-run", level: 4n, path: [topUnits, grpA, unit1, work1, unitRunId], label: "Day run", hasChildren: false, childCount: some(0n) });
    // Branch 2 (depth 2 resource sharing the same `section` id case): top -> machine -> section
    nodes.set(topMachines, { parent: none, order: "1-machines", level: 0n, path: [topMachines], label: "Machines", hasChildren: true, childCount: some(1n) });
    nodes.set(machine1, { parent: some(topMachines), order: "M-1", level: 1n, path: [topMachines, machine1], label: "Machine 1", hasChildren: true, childCount: some(1n) });
    nodes.set(machPrepId, { parent: some(machine1), order: "0-prep", level: 2n, path: [topMachines, machine1, machPrepId], label: "Prep", hasChildren: false, childCount: some(0n) });
    // Branch 3 (depth 2 resource with direct landing, no child rows): top -> item
    nodes.set(topItems, { parent: none, order: "2-items", level: 0n, path: [topItems], label: "Items", hasChildren: true, childCount: some(1n) });
    nodes.set(item1, { parent: some(topItems), order: "I-1", level: 1n, path: [topItems, item1], label: "Item 1", hasChildren: false, childCount: some(0n) });

    events.set("TE-1", {
        title: "Prep U-1",
        start: some(new Date(TREE_START.getTime() + DAY_MS)),
        end: some(new Date(TREE_START.getTime() + 3 * DAY_MS)),
        state: variant("confirmed", null),
        topNode: topUnits,
        on: variant("unit", "U-1"),
        section: some(secPrep),
    });
    events.set("TE-2", {
        title: "Prep M-1",
        start: some(new Date(TREE_START.getTime() + 2 * DAY_MS)),
        end: some(new Date(TREE_START.getTime() + 4 * DAY_MS)),
        state: variant("confirmed", null),
        topNode: topMachines,
        on: variant("machine", "M-1"),
        section: some(secPrep),
    });
    events.set("TE-3", {
        title: "Direct I-1",
        start: some(new Date(TREE_START.getTime() + 2 * DAY_MS)),
        end: some(new Date(TREE_START.getTime() + 4 * DAY_MS)),
        state: variant("confirmed", null),
        topNode: topItems,
        on: variant("item", "I-1"),
        section: none,
    });
    return { nodes, events };
}

/** Variant-keyed flat tree nodes record for `planTypedTree`. */
export const planTypedTreeNodes = e3.record("plan_typed_tree_nodes", DictType(PlanTypedNodeId, PlanTypedNode), {
    initial: () => initialTypedTreeData().nodes,
    indexes: (index) => ({
        by_parent: index.on(["parent", "order"]),
        by_id: index.key(East.function([PlanTypedNodeId, PlanTypedNode], PlanTypedNodeId, (_$, key) => key)),
        by_label: index.on(["label"]),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** Typed-key scheduled events record for `planTypedTree`. */
export const planTypedTreeEvents = e3.record("plan_typed_tree_events", DictType(StringType, PlanTypedEvent), {
    initial: () => initialTypedTreeData().events,
    indexes: (index) => ({
        by_time: index.interval({ from: "start", to: "end" }),
        by_top_on_week: index.flatSeries({ on: ["topNode"], key: "on", from: "start", to: "end", tile: "week", order: "time" }),
        by_on_week: index.flatSeries({ key: "on", from: "start", to: "end", tile: "week", order: "time" }),
        by_on_month: index.summary({ key: "on", from: "start", to: "end", tile: "month" }),
        totals_by_top_week: index.totals({ on: ["topNode"], from: "start", to: "end", tile: "week" }),
        totals_week: index.totals({ from: "start", to: "end", tile: "week" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/**
 * Typed-key `Plan.series.tree` using `step` projections over a variant `NodeId`,
 * single-tag variant key `case` matching on member series, synthetic branch
 * skipping (`work: false`), a shared child id case (`section`) beneath two
 * resources at different depths (`unit` and `machine`), ancestor-led `within`
 * totals, and `Schedule.events.kinds` landing events by typed `resource` and
 * `child` variants (#1979).
 */
export const planTypedTree = example({
    keywords: [
        "Plan", "Plan.series.tree", "step", "case", "typed keys", "Variant",
        "Schedule.events.kinds", "landingChildren", "within", "eventAncestors",
    ],
    description: "A variant-keyed Plan.series.tree using per-case step projections (including synthetic branch skipping), variant key case matching across branches at different depths sharing a child id case, and Schedule.events.kinds landing events by typed resource and child variants",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{($) => {
            const evRec = $.let(Record.bind(planTypedTreeEvents));
            const evEntries = $.let(Data.bindPaged(planTypedTreeEvents));
            const slice = $.let(Slice.bindRecords("ex.planTypedTree", {
                rows: {
                    source: Data.bindPaged(planTypedTreeNodes, { indexes: ["by_parent", "by_id", "by_label"] }),
                    label: "Assets",
                    fields: { label: { label: "Name" } },
                    search: ["label"],
                },
                events: {
                    source: Data.bindPaged(planTypedTreeEvents, {
                        indexes: ["by_time", "by_top_on_week", "by_on_week", "by_on_month"],
                        totals: ["totals_by_top_week", "totals_week"],
                    }),
                    label: "Work",
                    range: "start",
                    fields: { start: { label: "Dates" } },
                    search: [],
                },
            }));
            const axis = $.const(Plan.axis({
                window: { min: TREE_START, max: TREE_END },
                resolution: "day",
                resolutions: ["day", "week"],
            }));
            const kinds = Schedule.events.kinds(evRec, "on", {
                unit: {
                    name: "Unit work", icon: "wrench", draw: "span",
                    title: "title", start: "start", end: "end",
                    resource: { field: "on", of: { unit: "unit" } },
                    child: { field: "section", of: "unit_section" },
                },
                machine: {
                    name: "Machine work", icon: "gear", draw: "span",
                    title: "title", start: "start", end: "end",
                    resource: { field: "on", of: { machine: "machine" } },
                    child: { field: "section", of: "machine_section" },
                },
                item: {
                    name: "Item work", icon: "box", draw: "span",
                    title: "title", start: "start", end: "end",
                    resource: { field: "on", of: { item: "item" } },
                },
            }, { state: "state", entries: evEntries, source: "events" });
            return (
                <Box height="480px">
                    <Plan
                        id="ex-plan-typed-tree"
                        axis={axis}
                        slice={{ slice }}
                        inspector
                        series={[
                            Plan.series.tree(PlanTypedNode, {
                                key: "typed_nodes",
                                title: "Assets",
                                keyType: PlanTypedNodeId,
                                id: (_n, key) => key,
                                parent: "parent",
                                order: "order",
                                level: "level",
                                path: (n) => n.path,
                                step: {
                                    unit: (code) => code,
                                    machine: (code) => code,
                                    item: (code) => code,
                                    section: (s) => s.section,
                                    work: false,
                                },
                                hasChildren: (n) => n.hasChildren,
                                childCount: (n) => n.childCount,
                                landingChildren: [
                                    { resource: "unit", child: "unit_section", within: ["top", "group"] },
                                    { resource: "machine", child: "machine_section", within: ["top"] },
                                ],
                                eventAncestors: {
                                    unit: East.function([PlanTypedEvent], ArrayType(PlanTypedNodeId), (_$2, ev) => [
                                        East.value(variant("top", "units"), PlanTypedNodeId),
                                        East.value(variant("group", some("A")), PlanTypedNodeId),
                                        East.value(variant("unit", ev.on.unwrap("unit")), PlanTypedNodeId),
                                        East.value(variant("work", ev.on.unwrap("unit")), PlanTypedNodeId),
                                        East.value(variant("section", { on: ev.on, section: ev.section.unwrap("some") }), PlanTypedNodeId),
                                    ]),
                                    machine: East.function([PlanTypedEvent], ArrayType(PlanTypedNodeId), (_$2, ev) => [
                                        East.value(variant("top", "machines"), PlanTypedNodeId),
                                        East.value(variant("machine", ev.on.unwrap("machine")), PlanTypedNodeId),
                                        East.value(variant("section", { on: ev.on, section: ev.section.unwrap("some") }), PlanTypedNodeId),
                                    ]),
                                    item: East.function([PlanTypedEvent], ArrayType(PlanTypedNodeId), (_$2, ev) => [
                                        East.value(variant("top", "items"), PlanTypedNodeId),
                                        East.value(variant("item", ev.on.unwrap("item")), PlanTypedNodeId),
                                    ]),
                                },
                            }, [
                                Plan.series.group(PlanTypedNode, {
                                    key: "top", title: "Top", keyType: PlanTypedNodeId, case: "top",
                                    label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                                }),
                                Plan.series.group(PlanTypedNode, {
                                    key: "group", title: "Groups", keyType: PlanTypedNodeId, case: "group",
                                    label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                                }),
                                Plan.series.resources(PlanTypedNode, {
                                    key: "unit", title: "Units", keyType: PlanTypedNodeId, case: "unit",
                                    label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                                }),
                                Plan.series.group(PlanTypedNode, {
                                    key: "work", title: "Work", keyType: PlanTypedNodeId, case: "work",
                                    label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                                }),
                                Plan.series.resources(PlanTypedNode, {
                                    key: "unit_section", title: "Unit sections", keyType: PlanTypedNodeId,
                                    case: "section", match: (_n, _k, s) => s.on.hasTag("unit"),
                                    label: (n) => n.label,
                                }),
                                Plan.series.resources(PlanTypedNode, {
                                    key: "machine", title: "Machines", keyType: PlanTypedNodeId, case: "machine",
                                    label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                                }),
                                Plan.series.resources(PlanTypedNode, {
                                    key: "machine_section", title: "Machine sections", keyType: PlanTypedNodeId,
                                    case: "section", match: (_n, _k, s) => s.on.hasTag("machine"),
                                    label: (n) => n.label,
                                }),
                                Plan.series.resources(PlanTypedNode, {
                                    key: "item", title: "Items", keyType: PlanTypedNodeId, case: "item",
                                    label: (n) => n.label,
                                }),
                            ]),
                        ]}
                        events={kinds}
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
