/** @jsxImportSource @elaraai/e3-ui */
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The `plan-deep-tree` e2e lab package: a full-scale 6-level asset hierarchy
 * (`Assets` / `Utilities` / `Fleet` -> `Group` -> `Set` -> `Resource` ->
 * `Telemetry` / `Work` -> `Channel` / `Work type`) backed by 2 composite-ready
 * records (`deep_nodes` + `deep_events`), featuring:
 * - `Plan.series.tree` + `Plan.children.tree()` lazy per-parent lanes,
 * - split scalar-float `Plan.band({ lo: dailyMin, hi: dailyMax })` + `Plan.line(dailyMean)`
 *   riding numeric `nestedSeries.values()` with exact `week`/`month` summary tiles,
 * - Slice rail filters across Assets & sub-parts (`Root`, `Group`, `Set`, `Resource`,
 *   `Branch`, `Work type`, `Name`) and Work (`Dates`, `State`, `Category`, `Work type`),
 * - direct Event-ID and Node-ID search with 1-RTT `eventAncestors` `jumpToPath`.
 *
 * @packageDocumentation
 */

import { ArrayType, East, StringType, some } from "@elaraai/east";
import { Box, Format, Reactive, Slice, UIComponentType, VStack } from "@elaraai/east-ui";
import { Data, Plan, Record, Schedule, ui } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";
import {
    DEEP_BRANCHES,
    DEEP_NOW,
    DEEP_ROOTS,
    DEEP_WORK_TYPES,
    DeepEvent,
    DeepEvents,
    DeepNode,
    DeepNodeKey,
    DeepNodes,
} from "./types.ts";

/** Flat parent-keyed tree nodes record (composite-ready `Variant` key; seeded from `generate.ts`). */
const nodes = e3.record("deep_nodes", DeepNodes, {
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
                composition: index.nestedSeries.values(),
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

/** Scheduled work events record (~600,000 events over 5 years; seeded from `generate.ts`). */
const events = e3.record("deep_events", DeepEvents, {
    indexes: (index) => ({
        by_time: index.interval({ from: "start", to: "end" }),
        by_state: index.interval({ on: ["state"], from: "start", to: "end" }),
        by_category: index.interval({ on: ["category"], from: "start", to: "end" }),
        by_worktype: index.interval({ on: ["worktype"], from: "start", to: "end" }),
        by_res_week: index.flatSeries({
            on: ["root", "group", "set"], key: "resource", from: "start", to: "end", tile: "week", order: "time",
        }),
        by_state_res_week: index.flatSeries({
            on: ["state", "root", "group", "set"], key: "resource", from: "start", to: "end", tile: "week", order: "time",
        }),
        by_cat_res_week: index.flatSeries({
            on: ["category", "root", "group", "set"], key: "resource", from: "start", to: "end", tile: "week", order: "time",
        }),
        by_wt_res_week: index.flatSeries({
            on: ["worktype", "root", "group", "set"], key: "resource", from: "start", to: "end", tile: "week", order: "time",
        }),
        by_res_month: index.summary({ on: ["root", "group", "set"], key: "resource", from: "start", to: "end", tile: "month" }),
        by_wt_week: index.summary({ on: ["worktype"], key: "resource", from: "start", to: "end", tile: "week" }),
        by_wt_month: index.summary({ on: ["worktype"], key: "resource", from: "start", to: "end", tile: "month" }),
        totals_day: index.totals({ from: "start", to: "end", tile: "day" }),
        totals_week: index.totals({ from: "start", to: "end", tile: "week" }),
        totals_root_week: index.totals({ on: ["root"], from: "start", to: "end", tile: "week" }),
        totals_group_week: index.totals({ on: ["root", "group"], from: "start", to: "end", tile: "week" }),
        totals_set_week: index.totals({ on: ["root", "group", "set"], from: "start", to: "end", tile: "week" }),
        totals_state_week: index.totals({ on: ["state"], from: "start", to: "end", tile: "week" }),
        totals_cat_week: index.totals({ on: ["category"], from: "start", to: "end", tile: "week" }),
        totals_wt_week: index.totals({ on: ["worktype"], from: "start", to: "end", tile: "week" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** The deployed `plan_deep_tree` UI task. */
const planDeepTree = ui("plan_deep_tree", [], East.function([], UIComponentType, (_$) => (
    <Reactive>{($) => {
        const workRec = $.let(Record.bind(events));
        const workEntries = $.let(Data.bindPaged(events));
        const slice = $.let(Slice.bindRecords("lab.deepTree", {
            rows: {
                source: Data.bindPaged(nodes, {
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
                    root: { label: "Root", hints: [...DEEP_ROOTS] },
                    group: { label: "Group" },
                    set: { label: "Set" },
                    resource: { label: "Resource" },
                    branches: { label: "Branch", hints: [...DEEP_BRANCHES] },
                    worktypes: { label: "Work type", hints: [...DEEP_WORK_TYPES] },
                    label: { label: "Name" },
                },
                search: ["label", "group", "set", "resource"],
            },
            work: {
                source: Data.bindPaged(events, {
                    indexes: [
                        "by_time", "by_state", "by_category", "by_worktype",
                        "by_res_week", "by_state_res_week", "by_cat_res_week", "by_wt_res_week",
                        "by_res_month", "by_wt_week", "by_wt_month",
                    ],
                    totals: [
                        "totals_day", "totals_week",
                        "totals_root_week", "totals_group_week", "totals_set_week",
                        "totals_state_week", "totals_cat_week", "totals_wt_week",
                    ],
                }),
                label: "Work",
                range: "start",
                fields: {
                    start: { label: "Dates" },
                    state: { label: "State" },
                    category: { label: "Category" },
                    worktype: { label: "Work type", hints: [...DEEP_WORK_TYPES] },
                },
                search: [],
            },
        }));

        const axis = $.let(Plan.axis({
            window: { min: new Date("2026-07-06T00:00:00Z"), max: new Date("2026-07-20T00:00:00Z") },
            resolution: "day",
            resolutions: ["day", "week", "month"],
            now: DEEP_NOW,
        }));
        const share = { min: 0, max: 100, warnAt: 90, format: Format.Number({ maximumFractionDigits: 0n }) } as const;
        const workloadStages = [
            { key: "preventive", label: "Preventive", color: "brand.solid" },
            { key: "corrective", label: "Corrective", color: "accent.orange" },
            { key: "inspection", label: "Inspection", color: "accent.blue" },
            { key: "upgrade", label: "Upgrade", color: "accent.purple" },
        ] as const;
        const workloadBarStyle = {
            stages: workloadStages,
            outline: true,
            fold: "mean",
            format: Format.Number({ maximumFractionDigits: 1n }),
            legendTitle: "Workload by category",
        } as const;

        return (
            <VStack width="100%" height="calc(100vh - 48px)" align="stretch" gap="0">
                <Box fill width="100%">
                    <Plan
                        id="deep-tree-lab"
                        axis={axis}
                        slice={{ slice }}
                        vocabulary={{ rows: { one: "node", other: "nodes" }, groups: { one: "group", other: "groups" } }}
                        series={[
                            Plan.series.tree(DeepNode, {
                                key: "nodes",
                                title: "Assets",
                                keyType: DeepNodeKey,
                                id: (n) => n.id,
                                parent: "parent",
                                order: "order",
                                level: "level",
                                path: (n) => n.path,
                                rowPath: (n) => n.rowPath,
                                hasChildren: (n) => n.hasChildren,
                                childCount: (n) => n.childCount,
                                lanePageSize: 50,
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
                                    work: East.function([DeepEvent], ArrayType(StringType), (_$2, ev) => [
                                        ev.root,
                                        ev.group,
                                        ev.set,
                                        ev.resource.unwrap("some"),
                                        ev.resource.unwrap("some").concat("/work"),
                                        ev.resource.unwrap("some").concat("/wt-").concat(ev.worktype.unwrap("some")),
                                    ]),
                                },
                            }, [
                                Plan.series.group(DeepNode, {
                                    key: "root", title: "Roots", keyType: DeepNodeKey, case: ["kind", "root"],
                                    label: (n) => n.label,
                                    summary: Plan.barCells(Plan.values("composition", (values) => ({ values })), {
                                        ...workloadBarStyle, max: (n) => n.capacity, warnAt: (n) => n.capacity.multiply(0.9),
                                    }),
                                    children: Plan.children.tree(),
                                    collapsed: true,
                                }),
                                Plan.series.group(DeepNode, {
                                    key: "group", title: "Groups", keyType: DeepNodeKey, case: ["kind", "group"],
                                    label: (n) => n.label,
                                    summary: Plan.barCells(Plan.values("composition", (values) => ({ values })), {
                                        ...workloadBarStyle, max: (n) => n.capacity, warnAt: (n) => n.capacity.multiply(0.9),
                                    }),
                                    children: Plan.children.tree(),
                                    collapsed: true,
                                }),
                                Plan.series.group(DeepNode, {
                                    key: "set", title: "Sets", keyType: DeepNodeKey, case: ["kind", "set"],
                                    label: (n) => n.label,
                                    summary: Plan.barCells(Plan.values("composition", (values) => ({ values })), {
                                        ...workloadBarStyle, max: (n) => n.capacity, warnAt: (n) => n.capacity.multiply(0.9),
                                    }),
                                    children: Plan.children.tree(),
                                    collapsed: true,
                                }),
                                Plan.series.resources(DeepNode, {
                                    key: "resource", title: "Resources", keyType: DeepNodeKey, case: ["kind", "resource"],
                                    label: (n) => n.label,
                                    summary: Plan.heatCells(Plan.values("occupancy", (v) => ({ value: some(v) })), share),
                                    children: Plan.children.tree(),
                                    collapsed: true,
                                }),
                                Plan.series.group(DeepNode, {
                                    key: "branch", title: "Branches", keyType: DeepNodeKey, case: ["kind", "branch"],
                                    label: (n) => n.label,
                                    children: Plan.children.tree(),
                                    collapsed: true,
                                }),
                                Plan.series.chart(DeepNode, {
                                    key: "channel", title: "Channels", keyType: DeepNodeKey, case: ["kind", "channel"],
                                    label: (n) => n.label,
                                    layers: [
                                        Plan.band({
                                            lo: Plan.values("dailyMin", (v) => ({ y: v })),
                                            hi: Plan.values("dailyMax", (v) => ({ y: v })),
                                        }, { label: "Range", color: "teal.solid", fillOpacity: 0.25 }),
                                        Plan.line(Plan.values("dailyMean", (v) => ({ y: v })), { label: "Mean", color: "teal.solid" }),
                                    ],
                                }),
                                Plan.series.resources(DeepNode, {
                                    key: "work_type", title: "Work types", keyType: DeepNodeKey, case: ["kind", "work_type"],
                                    label: (n) => n.label,
                                }),
                            ]),
                        ]}
                        events={{
                            work: Schedule.events(workRec, {
                                name: "Work", icon: "wrench", draw: "span",
                                title: "title", start: "start", end: "end", state: "lifecycle",
                                entries: workEntries, source: "work",
                                resource: { field: "resource", of: "resource" },
                                child: { field: "worktype", of: "work_type" },
                                overlaps: "allow",
                                locked: () => true,
                                fields: {
                                    crew: Schedule.field.text({ label: "Crew" }),
                                    notes: Schedule.field.text({ label: "Notes" }),
                                },
                            }),
                        }}
                        inspector
                        style={{ height: "fill", gutterWidth: "360px" }}
                    />
                </Box>
            </VStack>
        );
    }}</Reactive>
)));

export default e3.package("plan_deep_tree_lab", "1.0.0", planDeepTree, nodes, events);
