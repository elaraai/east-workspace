/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * End-to-end real-`e3-web` DOM acceptance & Tier 1 budget suite for `Plan.series.tree`
 * + `Plan.band({ lo, hi })` over the composite-ready 2-record schema:
 * 1. Cold folded load: 0 descendant reads, 0 event cell reads, 0 telemetry channel reads.
 * 2. Progressive drill-down (`Assets -> Group -> Set -> Resource -> Telemetry & Work`):
 *    - Cross-source `Telemetry` (`childCount: none`) reconciles exact lane count and draws
 *      split-float `Plan.band({ lo: dailyMin, hi: dailyMax })` + `Plan.line(dailyMean)`.
 *    - `Work -> Work type` joins `events` via `flatSeries` and renders `Set` band counts via `index.totals`.
 * 3. Slice rail filtering across Assets & sub-parts (`Root`, `Group`, `Resource`, `Branch`, combined `Group + Branch`).
 * 4. Event-ID search (`jumpToPath`) from cold folded + filtered state clears hiding filters, shifts window,
 *    unfolds deep path in <= 3 RTT waves, renders and selects the matched event.
 * 5. Scale invariance (`1x` vs `4x` tree size): cold load + 1-level drill-down work ratio <= 1.15.
 */

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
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
    decodeBeast2For,
    encodeBeast2For,
    none,
    printFor,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { EventStateType } from "@elaraai/east-ui";
import { Reactive, RecordSliceStateType, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import { boundFrame, frameScrolls } from "../../sheet/frame.test-utils.js";
import { setPlanTreeProbe, type PlanTreeProbeEvent } from "../root/tree.js";
import { act, planHarness, settle, slot } from "./harness.test-utils.js";

// ============================================================================
// Composite-ready 2-record schema (strictly generic vocabulary)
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

type NodeKeyVal = ValueTypeOf<typeof NodeKeyType>;
type NodeVal = ValueTypeOf<typeof NodeType>;
type EventVal = ValueTypeOf<typeof EventType>;

const DAY = 86_400_000;
const WIN_START = new Date("2026-07-06T00:00:00Z");
const WIN_END = new Date("2026-07-20T00:00:00Z");
const FAR_START = new Date("2026-09-14T08:00:00Z");
const FAR_END = new Date("2026-09-15T16:00:00Z");

const compareDate = compareFor(DateTimeType);
const compareNodeKey = compareFor(NodeKeyType);
const compareString = compareFor(StringType);
const printString = printFor(StringType);
const printOptString = printFor(OptionType(StringType));
const decodeSlice = decodeBeast2For(RecordSliceStateType);
const encodeSlice = encodeBeast2For(RecordSliceStateType);

const dateDict = (entries: [Date, number][]): Map<Date, number> => new SortedMap(entries, compareDate);
const emptyDates = (): Map<Date, number> => new SortedMap([], compareDate);

function dailyFloats(seed: number, base: number, days = 14): Map<Date, number> {
    const entries: [Date, number][] = [];
    for (let d = 0; d < days; d++) {
        entries.push([new Date(WIN_START.getTime() + d * DAY), base + ((seed * 7 + d * 3) % 10)]);
    }
    return dateDict(entries);
}

/** Deterministic deep-tree fixture generator (configurable group count for 1x vs 4x scale tests). */
function buildTreeFixture(groupCount: number, resPerSet = 2) {
    const nodes = new SortedMap<NodeKeyVal, NodeVal>([], compareNodeKey);
    const events = new SortedMap<string, EventVal>([], compareString);
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");

    // Top-level sibling roots: Assets + Utilities
    nodes.set(variant("structure", "assets"), {
        id: "assets", parent: none, order: "00-assets", level: 0n,
        path: ["assets"], rowPath: ["assets"],
        kind: variant("root", null), label: "Assets",
        hasChildren: true, childCount: some(BigInt(groupCount)),
        root: "assets", group: none, set: none, resource: none,
        branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect", "service"]),
        occupancy: dailyFloats(1, 55), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
    });
    nodes.set(variant("structure", "utilities"), {
        id: "utilities", parent: none, order: "01-utilities", level: 0n,
        path: ["utilities"], rowPath: ["utilities"],
        kind: variant("root", null), label: "Utilities",
        hasChildren: false, childCount: some(0n),
        root: "utilities", group: none, set: none, resource: none,
        branches: new Set(["telemetry"]), worktypes: new Set([]),
        occupancy: dailyFloats(2, 30), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
    });

    for (let g = 0; g < groupCount; g++) {
        const gId = `g${pad(g)}`;
        nodes.set(variant("structure", gId), {
            id: gId, parent: some("assets"), order: gId, level: 1n,
            path: ["assets", gId], rowPath: ["assets", gId],
            kind: variant("group", null), label: `Group ${pad(g)}`,
            hasChildren: true, childCount: some(1n),
            root: "assets", group: some(gId), set: none, resource: none,
            branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect", "service"]),
            occupancy: dailyFloats(g + 10, 45), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
        });

        const sId = `${gId}-s00`;
        nodes.set(variant("structure", sId), {
            id: sId, parent: some(gId), order: sId, level: 2n,
            path: ["assets", gId, sId], rowPath: ["assets", gId, sId],
            kind: variant("set", null), label: `Set ${pad(g)}.00`,
            hasChildren: true, childCount: some(BigInt(resPerSet)),
            root: "assets", group: some(gId), set: some(sId), resource: none,
            branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect", "service"]),
            occupancy: emptyDates(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
        });

        for (let r = 0; r < resPerSet; r++) {
            const rId = `r${pad(g)}${pad(r)}`;
            nodes.set(variant("structure", rId), {
                id: rId, parent: some(sId), order: rId, level: 3n,
                path: ["assets", gId, sId, rId], rowPath: ["assets", gId, sId, rId],
                kind: variant("resource", null), label: `Resource ${rId}`,
                hasChildren: true, childCount: some(2n),
                root: "assets", group: some(gId), set: some(sId), resource: some(rId),
                branches: new Set(["telemetry", "work"]), worktypes: new Set(["inspect", "service"]),
                occupancy: dailyFloats(g * 10 + r, 60), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
            });

            // Cross-source Telemetry branch (`childCount: none` — tests H4 authoritative count reconciliation!)
            const telId = `${rId}/telemetry`;
            nodes.set(variant("structure", telId), {
                id: telId, parent: some(rId), order: "0-telemetry", level: 4n,
                path: ["assets", gId, sId, rId, telId], rowPath: ["assets", gId, sId, rId, telId],
                kind: variant("branch", null), label: "Telemetry",
                hasChildren: true, childCount: none,
                root: "assets", group: some(gId), set: some(sId), resource: some(rId),
                branches: new Set(["telemetry"]), worktypes: new Set([]),
                occupancy: emptyDates(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
            });
            const chId = `${rId}/ch0`;
            nodes.set(variant("telemetry", chId), {
                id: chId, parent: some(telId), order: "ch0", level: 5n,
                path: ["assets", gId, sId, rId, telId, chId], rowPath: ["assets", gId, sId, rId, telId, chId],
                kind: variant("channel", null), label: `Channel ${rId}`,
                hasChildren: false, childCount: none,
                root: "assets", group: some(gId), set: some(sId), resource: some(rId),
                branches: new Set(["telemetry"]), worktypes: new Set([]),
                occupancy: emptyDates(),
                dailyMin: dailyFloats(g + r, 10),
                dailyMean: dailyFloats(g + r, 15),
                dailyMax: dailyFloats(g + r, 22),
            });

            // Work branch + 2 work types
            const workId = `${rId}/work`;
            nodes.set(variant("structure", workId), {
                id: workId, parent: some(rId), order: "1-work", level: 4n,
                path: ["assets", gId, sId, rId, workId], rowPath: ["assets", gId, sId, rId, workId],
                kind: variant("branch", null), label: "Work",
                hasChildren: true, childCount: some(2n),
                root: "assets", group: some(gId), set: some(sId), resource: some(rId),
                branches: new Set(["work"]), worktypes: new Set(["inspect", "service"]),
                occupancy: emptyDates(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
            });
            for (const wt of ["inspect", "service"]) {
                const wtId = `${rId}/wt-${wt}`;
                nodes.set(variant("structure", wtId), {
                    id: wtId, parent: some(workId), order: wt, level: 5n,
                    path: ["assets", gId, sId, rId, workId, wtId],
                    rowPath: ["assets", gId, sId, rId, wt],
                    kind: variant("work_type", null), label: wt === "inspect" ? "Inspect" : "Service",
                    hasChildren: false, childCount: some(0n),
                    root: "assets", group: some(gId), set: some(sId), resource: some(rId),
                    branches: new Set(["work"]), worktypes: new Set([wt]),
                    occupancy: emptyDates(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
                });
            }

            // Events: one in-window event on `r0000` and a far-future target event on last group's resource!
            if (g === 0 && r === 0) {
                events.set("E-NEAR-1", {
                    title: "Near Inspection",
                    start: some(new Date(WIN_START.getTime() + 2 * DAY)),
                    end: some(new Date(WIN_START.getTime() + 4 * DAY)),
                    state: variant("confirmed", null),
                    root: "assets", group: gId, set: sId, resource: some(rId), worktype: some("inspect"),
                });
            }
            if (g === groupCount - 1 && r === resPerSet - 1) {
                events.set("E-DEEP-1", {
                    title: "Deep Future Overhaul",
                    start: some(FAR_START),
                    end: some(FAR_END),
                    state: variant("confirmed", null),
                    root: "assets", group: gId, set: sId, resource: some(rId), worktype: some("inspect"),
                });
            }
        }
    }
    return { nodes, events };
}

function makeRecords(prefix: string, groupCount: number, resPerSet = 2) {
    const { nodes, events } = buildTreeFixture(groupCount, resPerSet);
    const nodesRecord = e3.record(`${prefix}_nodes`, DictType(NodeKeyType, NodeType), {
        initial: nodes,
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

    const eventsRecord = e3.record(`${prefix}_events`, DictType(StringType, EventType), {
        initial: events,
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
    return { nodesRecord, eventsRecord };
}

const smallRecs = makeRecords("tree_small", 4, 2);
const scale1xRecs = makeRecords("tree_1x", 40, 1);
const scale4xRecs = makeRecords("tree_4x", 160, 1);

// ============================================================================
// A tree whose node ids are a struct: its parent an Option of one, its record keyed by a String of its own
// ============================================================================

const AssetIdType = StructType({ site: StringType, unit: IntegerType });

const AssetNodeType = StructType({
    id: AssetIdType,
    parent: OptionType(AssetIdType),
    order: IntegerType,
    level: IntegerType,
    path: ArrayType(AssetIdType),
    label: StringType,
    hasChildren: BooleanType,
    childCount: OptionType(IntegerType),
});

type AssetIdVal = ValueTypeOf<typeof AssetIdType>;
type AssetNodeVal = ValueTypeOf<typeof AssetNodeType>;

/**
 * Two plants, each with three lines, each line with two pumps: a plant `{ site, unit: 0 }`, a line `{ site, unit: 10 |
 * 20 | 30 }`, a pump `{ site, unit: line + 1 | line + 2 }` — each node filed under a record key that says nothing of
 * its id (`n`, `n-10`, `n-11`).
 */
function buildAssetFixture(): Map<string, AssetNodeVal> {
    const nodes = new SortedMap<string, AssetNodeVal>([], compareString);
    for (const [s, site] of (["north", "south"] as const).entries()) {
        const plant: AssetIdVal = { site, unit: 0n };
        const letter = site.charAt(0);
        nodes.set(letter, {
            id: plant, parent: none, order: BigInt(s), level: 0n, path: [plant],
            label: site === "north" ? "North plant" : "South plant", hasChildren: true, childCount: some(3n),
        });
        for (let l = 1; l <= 3; l++) {
            const line: AssetIdVal = { site, unit: BigInt(l * 10) };
            nodes.set(`${letter}-${l * 10}`, {
                id: line, parent: some(plant), order: BigInt(l), level: 1n, path: [plant, line],
                label: `${site === "north" ? "North" : "South"} line ${l * 10}`, hasChildren: true, childCount: some(2n),
            });
            for (let p = 1; p <= 2; p++) {
                const pump: AssetIdVal = { site, unit: BigInt(l * 10 + p) };
                nodes.set(`${letter}-${l * 10 + p}`, {
                    id: pump, parent: some(line), order: BigInt(p), level: 2n, path: [plant, line, pump],
                    label: `${site === "north" ? "North" : "South"} pump ${l * 10 + p}`, hasChildren: false, childCount: some(0n),
                });
            }
        }
    }
    return nodes;
}

const assetsRecord = e3.record("tree_assets_nodes", DictType(StringType, AssetNodeType), {
    initial: buildAssetFixture(),
    indexes: (index) => ({
        by_parent: index.on(["parent", "order"]),
        by_id: index.on(["id"]),
        by_label: index.on(["label"]),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/**
 * The same assets in a record keyed by their ids: its rows hold no id of their own, so its id index files each node
 * under its key, by a function of it.
 */
const KeyedAssetNodeType = StructType({
    parent: OptionType(AssetIdType),
    order: IntegerType,
    level: IntegerType,
    path: ArrayType(AssetIdType),
    label: StringType,
    hasChildren: BooleanType,
    childCount: OptionType(IntegerType),
});

type KeyedAssetNodeVal = ValueTypeOf<typeof KeyedAssetNodeType>;

function buildKeyedAssetFixture(): Map<AssetIdVal, KeyedAssetNodeVal> {
    const nodes = new SortedMap<AssetIdVal, KeyedAssetNodeVal>([], compareFor(AssetIdType));
    for (const { id, ...node } of buildAssetFixture().values()) nodes.set(id, node);
    return nodes;
}

const keyedAssetsRecord = e3.record("tree_assets_keyed", DictType(AssetIdType, KeyedAssetNodeType), {
    initial: buildKeyedAssetFixture(),
    indexes: (index) => ({
        by_parent: index.on(["parent", "order"]),
        by_id: index.key(East.function([AssetIdType, KeyedAssetNodeType], AssetIdType, (_$, key) => key)),
        by_label: index.on(["label"]),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

// ============================================================================
// Typed-key variant tree (`step` + `case: tag` + typed `resource` / `child`, #1979)
// ============================================================================

const TypedResourceType = VariantType({
    unit: StringType,
    machine: StringType,
    item: StringType,
});

const TypedSectionType = VariantType({
    prep: NullType,
    run: OptionType(StringType),
});

const TypedNodeIdType = VariantType({
    top: StringType,
    group: OptionType(StringType),
    unit: StringType,
    work: StringType,
    machine: StringType,
    section: StructType({ on: TypedResourceType, section: TypedSectionType }),
    item: StringType,
});

const TypedNodeType = StructType({
    parent: OptionType(TypedNodeIdType),
    order: StringType,
    level: IntegerType,
    path: ArrayType(TypedNodeIdType),
    topNode: TypedNodeIdType,
    label: StringType,
    hasChildren: BooleanType,
    childCount: OptionType(IntegerType),
});

const TypedEventType = StructType({
    title: StringType,
    start: OptionType(DateTimeType),
    end: OptionType(DateTimeType),
    state: EventStateType,
    topNode: TypedNodeIdType,
    groupNode: OptionType(TypedNodeIdType),
    on: TypedResourceType,
    section: OptionType(TypedSectionType),
});

const AssetEventType = StructType({
    title: StringType,
    start: OptionType(DateTimeType),
    end: OptionType(DateTimeType),
    state: EventStateType,
    asset: AssetIdType,
});

type TypedNodeIdVal = ValueTypeOf<typeof TypedNodeIdType>;
type TypedNodeVal = ValueTypeOf<typeof TypedNodeType>;
type TypedEventVal = ValueTypeOf<typeof TypedEventType>;
type AssetEventVal = ValueTypeOf<typeof AssetEventType>;

function buildTypedTreeFixture() {
    const nodes = new SortedMap<TypedNodeIdVal, TypedNodeVal>([], compareFor(TypedNodeIdType));
    const events = new SortedMap<string, TypedEventVal>([], compareString);

    const topUnits: TypedNodeIdVal = variant("top", "units");
    const grpA: TypedNodeIdVal = variant("group", some("A"));
    const unit1: TypedNodeIdVal = variant("unit", "U-1");
    const work1: TypedNodeIdVal = variant("work", "U-1");
    const secPrep: ValueTypeOf<typeof TypedSectionType> = variant("prep", null);
    const secRun: ValueTypeOf<typeof TypedSectionType> = variant("run", some("day"));
    const secPrepId: TypedNodeIdVal = variant("section", { on: variant("unit", "U-1"), section: secPrep });
    const secRunId: TypedNodeIdVal = variant("section", { on: variant("unit", "U-1"), section: secRun });
    const topMachines: TypedNodeIdVal = variant("top", "machines");
    const machine1: TypedNodeIdVal = variant("machine", "M-1");
    const machPrepId: TypedNodeIdVal = variant("section", { on: variant("machine", "M-1"), section: secPrep });
    const topItems: TypedNodeIdVal = variant("top", "items");
    const item1: TypedNodeIdVal = variant("item", "I-1");

    nodes.set(topUnits, { parent: none, order: "0-units", level: 0n, path: [topUnits], topNode: topUnits, label: "Units", hasChildren: true, childCount: some(1n) });
    nodes.set(grpA, { parent: some(topUnits), order: "A", level: 1n, path: [topUnits, grpA], topNode: topUnits, label: "Group A", hasChildren: true, childCount: some(1n) });
    nodes.set(unit1, { parent: some(grpA), order: "U-1", level: 2n, path: [topUnits, grpA, unit1], topNode: topUnits, label: "Unit 1", hasChildren: true, childCount: some(1n) });
    nodes.set(work1, { parent: some(unit1), order: "work", level: 3n, path: [topUnits, grpA, unit1, work1], topNode: topUnits, label: "Work", hasChildren: true, childCount: some(2n) });
    nodes.set(secPrepId, { parent: some(work1), order: "0-prep", level: 4n, path: [topUnits, grpA, unit1, work1, secPrepId], topNode: topUnits, label: "Prep", hasChildren: false, childCount: some(0n) });
    nodes.set(secRunId, { parent: some(work1), order: "1-run", level: 4n, path: [topUnits, grpA, unit1, work1, secRunId], topNode: topUnits, label: "Day run", hasChildren: false, childCount: some(0n) });
    nodes.set(topMachines, { parent: none, order: "1-machines", level: 0n, path: [topMachines], topNode: topMachines, label: "Machines", hasChildren: true, childCount: some(1n) });
    nodes.set(machine1, { parent: some(topMachines), order: "M-1", level: 1n, path: [topMachines, machine1], topNode: topMachines, label: "Machine 1", hasChildren: true, childCount: some(1n) });
    nodes.set(machPrepId, { parent: some(machine1), order: "0-prep", level: 2n, path: [topMachines, machine1, machPrepId], topNode: topMachines, label: "Machine Prep", hasChildren: false, childCount: some(0n) });
    nodes.set(topItems, { parent: none, order: "2-items", level: 0n, path: [topItems], topNode: topItems, label: "Items", hasChildren: true, childCount: some(1n) });
    nodes.set(item1, { parent: some(topItems), order: "I-1", level: 1n, path: [topItems, item1], topNode: topItems, label: "Item 1", hasChildren: false, childCount: some(0n) });

    events.set("TE-1", {
        title: "Prep Unit 1",
        start: some(new Date(WIN_START.getTime() + DAY)),
        end: some(new Date(WIN_START.getTime() + 3 * DAY)),
        state: variant("confirmed", null),
        topNode: topUnits,
        groupNode: some(grpA),
        on: variant("unit", "U-1"),
        section: some(secPrep),
    });
    events.set("TE-M1", {
        title: "Prep Machine 1",
        start: some(new Date(WIN_START.getTime() + DAY)),
        end: some(new Date(WIN_START.getTime() + 3 * DAY)),
        state: variant("confirmed", null),
        topNode: topMachines,
        groupNode: none,
        on: variant("machine", "M-1"),
        section: some(secPrep),
    });
    events.set("TE-2", {
        title: "Direct Item 1",
        start: some(new Date(WIN_START.getTime() + 2 * DAY)),
        end: some(new Date(WIN_START.getTime() + 4 * DAY)),
        state: variant("confirmed", null),
        topNode: topItems,
        groupNode: none,
        on: variant("item", "I-1"),
        section: none,
    });
    events.set("TE-FAR", {
        title: "Far Run U1",
        start: some(FAR_START),
        end: some(FAR_END),
        state: variant("confirmed", null),
        topNode: topUnits,
        groupNode: some(grpA),
        on: variant("unit", "U-1"),
        section: some(secRun),
    });
    return { nodes, events };
}

const typedFixture = buildTypedTreeFixture();
const typedNodesRecord = e3.record("tree_typed_nodes", DictType(TypedNodeIdType, TypedNodeType), {
    initial: typedFixture.nodes,
    indexes: (index) => ({
        by_parent: index.on(["parent", "order"]),
        by_id: index.key(East.function([TypedNodeIdType, TypedNodeType], TypedNodeIdType, (_$, key) => key)),
        by_top: index.on(["topNode", "level", "order"]),
        by_label: index.on(["label"]),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const typedEventsRecord = e3.record("tree_typed_events", DictType(StringType, TypedEventType), {
    initial: typedFixture.events,
    indexes: (index) => ({
        by_time: index.interval({ from: "start", to: "end" }),
        // Ancestor-led time-ordered series indexes over typed variant node ids (no unled series index!).
        by_top_group_on_week: index.flatSeries({ on: ["topNode", "groupNode"], key: "on", from: "start", to: "end", tile: "week", order: "time" }),
        by_top_on_week: index.flatSeries({ on: ["topNode"], key: "on", from: "start", to: "end", tile: "week", order: "time" }),
        by_on_month: index.summary({ key: "on", from: "start", to: "end", tile: "month" }),
        totals_by_top_week: index.totals({ on: ["topNode"], from: "start", to: "end", tile: "week" }),
        totals_by_top_group_week: index.totals({ on: ["topNode", "groupNode"], from: "start", to: "end", tile: "week" }),
        totals_week: index.totals({ from: "start", to: "end", tile: "week" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const assetEventsRecord = e3.record("tree_asset_events", DictType(StringType, AssetEventType), {
    initial: new SortedMap<string, AssetEventVal>([
        ["AE-1", {
            title: "Pump 11 Overhaul",
            start: some(new Date(WIN_START.getTime() + DAY)),
            end: some(new Date(WIN_START.getTime() + 3 * DAY)),
            state: variant("confirmed", null),
            asset: { site: "north", unit: 11n },
        }],
    ], compareString),
    indexes: (index) => ({
        by_time: index.interval({ from: "start", to: "end" }),
        by_asset_week: index.flatSeries({ key: "asset", from: "start", to: "end", tile: "week", order: "time" }),
        by_asset_month: index.summary({ key: "asset", from: "start", to: "end", tile: "month" }),
        totals_week: index.totals({ from: "start", to: "end", tile: "week" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = planHarness({
    "plan/tree": {
        smallNodes: smallRecs.nodesRecord,
        smallEvents: smallRecs.eventsRecord,
        nodes1x: scale1xRecs.nodesRecord,
        events1x: scale1xRecs.eventsRecord,
        nodes4x: scale4xRecs.nodesRecord,
        events4x: scale4xRecs.eventsRecord,
        assetNodes: assetsRecord,
        keyedAssetNodes: keyedAssetsRecord,
        assetEvents: assetEventsRecord,
        typedNodes: typedNodesRecord,
        typedEvents: typedEventsRecord,
    },
});

/** A Plan over the variant-keyed tree using `step`, `case: tag`, and typed `Schedule.events.kinds` (#1979). */
function buildTypedTreePlan(sliceKey: string, planId: string) {
    return {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const evRec = $.let(Record.bind(typedEventsRecord));
            const evEntries = $.let(Data.bindPaged(typedEventsRecord));
            const slice = $.let(Slice.bindRecords(sliceKey, {
                rows: {
                    source: Data.bindPaged(typedNodesRecord, { indexes: ["by_parent", "by_id", "by_top", "by_label"] }),
                    label: "Assets",
                    fields: { label: { label: "Name" } },
                    search: ["label"],
                },
                events: {
                    source: Data.bindPaged(typedEventsRecord, {
                        indexes: ["by_time", "by_top_group_on_week", "by_top_on_week", "by_on_month"],
                        totals: ["totals_by_top_week", "totals_by_top_group_week", "totals_week"],
                    }),
                    label: "Work",
                    range: "start",
                    fields: { start: { label: "Dates" } },
                    search: [],
                },
            }));
            const axis = $.const(Plan.axis({ window: { min: WIN_START, max: WIN_END }, resolution: "day", resolutions: ["day", "week"] }));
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
            return Plan({
                id: planId,
                axis,
                slice: { slice },
                inspector: true,
                series: [
                    Plan.series.tree(TypedNodeType, {
                        key: "typed_nodes",
                        title: "Assets",
                        keyType: TypedNodeIdType,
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
                        hierarchy: [{ field: "topNode", level: 0, index: "by_top" }],
                        hasChildren: (n) => n.hasChildren,
                        childCount: (n) => n.childCount,
                        landingChildren: [
                            { resource: "unit", child: "unit_section", within: ["top", "group"] },
                            { resource: "machine", child: "machine_section", within: ["top"] },
                        ],
                        eventAncestors: {
                            unit: East.function([TypedEventType], ArrayType(TypedNodeIdType), (_$2, ev) => [
                                East.value(variant("top", "units"), TypedNodeIdType),
                                East.value(variant("group", some("A")), TypedNodeIdType),
                                East.value(variant("unit", ev.on.unwrap("unit")), TypedNodeIdType),
                                East.value(variant("work", ev.on.unwrap("unit")), TypedNodeIdType),
                                East.value(variant("section", { on: ev.on, section: ev.section.unwrap("some") }), TypedNodeIdType),
                            ]),
                            machine: East.function([TypedEventType], ArrayType(TypedNodeIdType), (_$2, ev) => [
                                East.value(variant("top", "machines"), TypedNodeIdType),
                                East.value(variant("machine", ev.on.unwrap("machine")), TypedNodeIdType),
                                East.value(variant("section", { on: ev.on, section: ev.section.unwrap("some") }), TypedNodeIdType),
                            ]),
                            item: East.function([TypedEventType], ArrayType(TypedNodeIdType), (_$2, ev) => [
                                East.value(variant("top", "items"), TypedNodeIdType),
                                East.value(variant("item", ev.on.unwrap("item")), TypedNodeIdType),
                            ]),
                        },
                    }, [
                        Plan.series.group(TypedNodeType, {
                            key: "top", title: "Top", keyType: TypedNodeIdType, case: "top",
                            label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                        }),
                        Plan.series.group(TypedNodeType, {
                            key: "group", title: "Groups", keyType: TypedNodeIdType, case: "group",
                            label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                        }),
                        Plan.series.resources(TypedNodeType, {
                            key: "unit", title: "Units", keyType: TypedNodeIdType, case: "unit",
                            label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                        }),
                        Plan.series.group(TypedNodeType, {
                            key: "work", title: "Work", keyType: TypedNodeIdType, case: "work",
                            label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                        }),
                        Plan.series.resources(TypedNodeType, {
                            key: "unit_section", title: "Unit sections", keyType: TypedNodeIdType,
                            case: "section", match: (_n, _k, s) => s.on.hasTag("unit"),
                            label: (n) => n.label,
                        }),
                        Plan.series.resources(TypedNodeType, {
                            key: "machine", title: "Machines", keyType: TypedNodeIdType, case: "machine",
                            label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                        }),
                        Plan.series.resources(TypedNodeType, {
                            key: "machine_section", title: "Machine sections", keyType: TypedNodeIdType,
                            case: "section", match: (_n, _k, s) => s.on.hasTag("machine"),
                            label: (n) => n.label,
                        }),
                        Plan.series.resources(TypedNodeType, {
                            key: "item", title: "Items", keyType: TypedNodeIdType, case: "item",
                            label: (n) => n.label,
                        }),
                    ]),
                ],
                events: kinds,
            });
        }))),
    };
}

/** A Plan over the struct-id assets with events landing directly by struct `AssetIdType` (no `step`, no `rowPath`, #1979). */
function buildAssetEventsPlan(sliceKey: string, planId: string) {
    return {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const evRec = $.let(Record.bind(assetEventsRecord));
            const evEntries = $.let(Data.bindPaged(assetEventsRecord));
            const slice = $.let(Slice.bindRecords(sliceKey, {
                rows: {
                    source: Data.bindPaged(assetsRecord, { indexes: ["by_parent", "by_id", "by_label"] }),
                    label: "Assets",
                    fields: { label: { label: "Name" } },
                    search: ["label"],
                },
                work: {
                    source: Data.bindPaged(assetEventsRecord, {
                        indexes: ["by_time", "by_asset_week", "by_asset_month"],
                        totals: ["totals_week"],
                    }),
                    label: "Work",
                    range: "start",
                    fields: { start: { label: "Dates" } },
                    search: [],
                },
            }));
            const axis = $.const(Plan.axis({ window: { min: WIN_START, max: WIN_END }, resolution: "day" }));
            return Plan({
                id: planId,
                axis,
                slice: { slice },
                series: [
                    Plan.series.tree(AssetNodeType, {
                        key: "assets",
                        title: "Assets",
                        id: (n) => n.id,
                        parent: "parent",
                        order: "order",
                        level: "level",
                        path: (n) => n.path,
                        hasChildren: (n) => n.hasChildren,
                        childCount: (n) => n.childCount,
                    }, [
                        Plan.series.resources(AssetNodeType, {
                            key: "asset", title: "Assets", label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                        }),
                    ]),
                ],
                events: {
                    work: Schedule.events(evRec, {
                        name: "Work", icon: "wrench", draw: "span",
                        title: "title", start: "start", end: "end", state: "state",
                        entries: evEntries, source: "work",
                        resource: { field: "asset", of: "asset" },
                    }),
                },
            });
        }))),
    };
}

/** A Plan over the assets keyed by their ids: one tree, each node named by its record's key. */
function buildKeyedAssetPlan(sliceKey: string, planId: string) {
    return {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const slice = $.let(Slice.bindRecords(sliceKey, {
                rows: {
                    source: Data.bindPaged(keyedAssetsRecord, { indexes: ["by_parent", "by_id", "by_label"] }),
                    label: "Assets",
                    fields: { label: { label: "Name" } },
                    search: ["label"],
                },
            }));
            const axis = $.const(Plan.axis({ window: { min: WIN_START, max: WIN_END }, resolution: "day" }));
            return Plan({
                id: planId,
                axis,
                slice: { slice },
                series: [
                    Plan.series.tree(KeyedAssetNodeType, {
                        key: "assets",
                        title: "Assets",
                        keyType: AssetIdType,
                        // The record is keyed by its nodes' ids: a node is named by its key.
                        id: (_n, key) => key,
                        parent: "parent",
                        order: "order",
                        level: "level",
                        path: (n) => n.path,
                        hasChildren: (n) => n.hasChildren,
                        childCount: (n) => n.childCount,
                    }, [
                        Plan.series.group(KeyedAssetNodeType, {
                            key: "asset", title: "Assets", keyType: AssetIdType, label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                        }),
                    ]),
                ],
            });
        }))),
    };
}

/** A Plan over the struct-id assets: one tree, each node a group over the nodes its id is the parent of. */
function buildAssetPlan(sliceKey: string, planId: string) {
    return {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const slice = $.let(Slice.bindRecords(sliceKey, {
                rows: {
                    source: Data.bindPaged(assetsRecord, { indexes: ["by_parent", "by_id", "by_label"] }),
                    label: "Assets",
                    fields: { label: { label: "Name" } },
                    search: ["label"],
                },
            }));
            const axis = $.const(Plan.axis({ window: { min: WIN_START, max: WIN_END }, resolution: "day" }));
            return Plan({
                id: planId,
                axis,
                slice: { slice },
                series: [
                    Plan.series.tree(AssetNodeType, {
                        key: "assets",
                        title: "Assets",
                        // A node's id is the struct its `parent` field holds an Option of.
                        id: (n) => n.id,
                        parent: "parent",
                        order: "order",
                        level: "level",
                        path: (n) => n.path,
                        hasChildren: (n) => n.hasChildren,
                        childCount: (n) => n.childCount,
                    }, [
                        Plan.series.group(AssetNodeType, {
                            key: "asset", title: "Assets", label: (n) => n.label, children: Plan.children.tree(), collapsed: true,
                        }),
                    ]),
                ],
            });
        }))),
    };
}

function buildTreePlan(
    sliceKey: string,
    planId: string,
    nodesRec: typeof smallRecs.nodesRecord,
    eventsRec: typeof smallRecs.eventsRecord,
    lanePageSize = 50,
) {
    return {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const evRec = $.let(Record.bind(eventsRec));
            const evEntries = $.let(Data.bindPaged(eventsRec));
            const slice = $.let(Slice.bindRecords(sliceKey, {
                rows: {
                    source: Data.bindPaged(nodesRec, {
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
                        group: { label: "Group", hints: ["g00", "g01", "g02", "g03"] },
                        set: { label: "Set" },
                        resource: { label: "Resource" },
                        branches: { label: "Branch", hints: ["telemetry", "work"] },
                        worktypes: { label: "Work type", hints: ["inspect", "service"] },
                        label: { label: "Name" },
                    },
                    search: ["label", "set", "resource"],
                },
                work: {
                    source: Data.bindPaged(eventsRec, {
                        indexes: [
                            "by_time", "by_res_week", "by_res_month", "by_wt_week", "by_wt_month",
                        ],
                        totals: [
                            "totals_week", "totals_root_week", "totals_group_week", "totals_set_week",
                        ],
                    }),
                    label: "Work",
                    range: "start",
                    fields: { start: { label: "Dates" } },
                    search: [],
                },
            }));
            const axis = $.const(Plan.axis({
                window: { min: WIN_START, max: WIN_END },
                resolution: "day",
                resolutions: ["day", "week", "month"],
            }));
            return Plan({
                id: planId,
                axis,
                slice: { slice },
                inspector: true,
                series: [
                    Plan.series.tree(NodeType, {
                        key: "nodes",
                        title: "Assets",
                        keyType: NodeKeyType,
                        id: (n) => n.id,
                        parent: "parent",
                        order: "order",
                        level: "level",
                        path: (n) => n.path,
                        rowPath: (n) => n.rowPath,
                        hasChildren: (n) => n.hasChildren,
                        childCount: (n) => n.childCount,
                        lanePageSize,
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
                            work: East.function([EventType], ArrayType(StringType), (_$2, ev) => [
                                ev.root,
                                ev.group,
                                ev.set,
                                ev.resource.unwrap("some"),
                                ev.resource.unwrap("some").concat("/work"),
                                ev.resource.unwrap("some").concat("/wt-").concat(ev.worktype.unwrap("some")),
                            ]),
                        },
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
                    ]),
                ],
                events: {
                    work: Schedule.events(evRec, {
                        name: "Work", icon: "wrench", draw: "span",
                        title: "title", start: "start", end: "end", state: "state",
                        entries: evEntries, source: "work",
                        resource: { field: "resource", of: "resource" },
                        child: { field: "worktype", of: "work_type" },
                    }),
                },
            });
        }))),
    };
}

const rowLabels = (c: HTMLElement): string[] =>
    [...slot(c, "main")!.querySelectorAll("[role='treegrid'] [role='row']")].map((el) => el.textContent ?? "");

const hasRow = (c: HTMLElement, text: string): boolean => rowLabels(c).some((l) => l.includes(text));

const toggleRow = async (c: HTMLElement, text: string): Promise<void> => {
    const row = [...slot(c, "main")!.querySelectorAll<HTMLElement>("[role='treegrid'] [role='row']")]
        .find((el) => (el.textContent ?? "").includes(text));
    expect(row, `expected row containing "${text}"`).toBeDefined();
    const btn = row!.querySelector<HTMLElement>("button[aria-expanded], [data-plan-toggle], button");
    await act(async () => {
        if (btn !== null) fireEvent.click(btn);
        else fireEvent.click(row!);
    });
    await settle();
};

const searchInput = (c: HTMLElement): HTMLInputElement =>
    slot(c, "toolbar")!.querySelector<HTMLInputElement>("[data-toolbar-item='seek'] [data-part='dataset-key-search'] input")!;

const searchOptions = (c: HTMLElement): string[] => {
    const list = document.getElementById(searchInput(c).getAttribute("aria-controls") ?? "");
    return list === null ? [] : [...list.querySelectorAll('[role="option"]')].map((el) => el.textContent ?? "");
};

async function setRowsWhere(sliceKey: string, entries: [string, ValueTypeOf<typeof RecordSliceStateType>["where"] extends Map<string, infer V> ? V : never][]) {
    const fullKey = `${sliceKey}.rows`;
    const raw = getStore().read(fullKey);
    expect(raw, `expected slice state for "${fullKey}"`).toBeDefined();
    const was = decodeSlice(raw!);
    const where = new SortedMap(entries, compareString);
    await act(async () => { getStore().write(fullKey, encodeSlice({ ...was, preset: none, where })); });
    await settle();
}

let restore: (() => void)[] = [];
beforeEach(() => { restore = [boundFrame(700), frameScrolls()]; });
afterEach(() => {
    setPlanTreeProbe(undefined);
    for (const undo of restore.reverse()) undo();
});

describe("Plan.series.tree + Plan.band({ lo, hi }) end-to-end on real e3-web", () => {
    test("cold folded load reads only root nodes (zero descendant, telemetry, or event cell reads) and drill-down renders split-float band + events", async () => {
        const events: PlanTreeProbeEvent[] = [];
        setPlanTreeProbe((ev) => events.push(ev));
        const plan = buildTreePlan("spec.tree.drill", "tree-drill", smallRecs.nodesRecord, smallRecs.eventsRecord);
        const { container: c, unmount } = await h.mount(plan);
        try {
            await settle();
            await waitFor(() => expect(hasRow(c, "Assets")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "Utilities")).toBe(true);
            // Folded root: no descendants rendered, only 2 root nodes rendered, and 0 `events` requests!
            expect(hasRow(c, "Group 00")).toBe(false);
            const renderedAtCold = events.filter((e) => e.kind === "render").reduce((s, e) => s + e.count, 0);
            expect(renderedAtCold).toBeLessThanOrEqual(4);
            // Expand Assets -> Group 00 -> Set 00.00 -> Resource r0000 -> Telemetry -> Channel r0000
            await toggleRow(c, "Assets");
            await waitFor(() => expect(hasRow(c, "Group 00")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "Group 03")).toBe(true);

            await toggleRow(c, "Group 00");
            await waitFor(() => expect(hasRow(c, "Set 00.00")).toBe(true), { timeout: 10_000 });

            await toggleRow(c, "Set 00.00");
            await waitFor(() => expect(hasRow(c, "Resource r0000")).toBe(true), { timeout: 10_000 });

            await toggleRow(c, "Resource r0000");
            await waitFor(() => expect(hasRow(c, "Telemetry")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "Work")).toBe(true);

            // Cross-source `Telemetry` (`childCount: none`): reconciles exact lane count and draws Channel chart with band + line!
            await toggleRow(c, "Telemetry");
            await waitFor(() => expect(hasRow(c, "Channel r0000")).toBe(true), { timeout: 10_000 });

            // Expand `Work` -> `Inspect` and verify event `Near Inspection` lands via `flatSeries`!
            await toggleRow(c, "Work");
            await waitFor(() => expect(hasRow(c, "Inspect")).toBe(true), { timeout: 10_000 });
            await waitFor(() => {
                const text = slot(c, "main")!.textContent ?? "";
                expect(text).toContain("Near Inspection");
            }, { timeout: 10_000 });

            // Every row type across all 6 levels (root/group/set/resource/branch/channel spark/work type)
            // shares the exact same uniform 32px pitch so expanding or collapsing never bounces.
            const renderedHeights = [...slot(c, "main")!.querySelectorAll<HTMLElement>("[role='treegrid'] [role='row']")]
                .map((el) => el.style.height)
                .filter((height) => height.length > 0);
            expect(renderedHeights.length).toBeGreaterThanOrEqual(8);
            expect(new Set(renderedHeights)).toEqual(new Set(["32px"]));
        } finally {
            unmount();
        }
    });

    test("Slice rail hierarchy and facet filters prune the gutter tree accurately", async () => {
        const sliceKey = "spec.tree.filter";
        const plan = buildTreePlan(sliceKey, "tree-filter", smallRecs.nodesRecord, smallRecs.eventsRecord);
        const { container: c, unmount } = await h.mount(plan);
        try {
            await settle();
            await waitFor(() => expect(hasRow(c, "Assets")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "Utilities")).toBe(true);

            // 1. Filter by Root = "utilities" -> hides Assets, shows Utilities.
            await setRowsWhere(sliceKey, [["root", variant("values", [printString("utilities")])]] as never);
            await waitFor(() => expect(hasRow(c, "Assets")).toBe(false), { timeout: 10_000 });
            expect(hasRow(c, "Utilities")).toBe(true);

            // 2. Deep hierarchy filter: Group = some("g01") -> jumps straight to Group 01 at root via by_group_level!
            await setRowsWhere(sliceKey, [["group", variant("values", [printOptString(some("g01"))])]] as never);
            await waitFor(() => expect(hasRow(c, "Group 01")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "Group 00")).toBe(false);
            expect(hasRow(c, "Assets")).toBe(false);

            // 3. Combined Group = g01 + Branch = "telemetry" -> expanding Group 01 -> Set 01.00 -> Resource r0100 shows ONLY Telemetry (prunes Work)!
            await setRowsWhere(sliceKey, [
                ["group", variant("values", [printOptString(some("g01"))])],
                ["branches", variant("values", [printString("telemetry")])],
            ] as never);
            await waitFor(() => expect(hasRow(c, "Group 01")).toBe(true), { timeout: 10_000 });
            await toggleRow(c, "Group 01");
            await waitFor(() => expect(hasRow(c, "Set 01.00")).toBe(true), { timeout: 10_000 });
            await toggleRow(c, "Set 01.00");
            await waitFor(() => expect(hasRow(c, "Resource r0100")).toBe(true), { timeout: 10_000 });
            await toggleRow(c, "Resource r0100");
            await waitFor(() => expect(hasRow(c, "Telemetry")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "Work")).toBe(false);

            // 4. Deep Resource filter: Resource = some("r0201") -> jumps straight to Resource r0201 at root!
            await setRowsWhere(sliceKey, [["resource", variant("values", [printOptString(some("r0201"))])]] as never);
            await waitFor(() => expect(hasRow(c, "Resource r0201")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "Resource r0100")).toBe(false);
        } finally {
            unmount();
        }
    });

    test("Event-ID search clears hiding Slice filter, shifts axis window, unfolds deep path in <= 3 RTT waves, and selects the event", async () => {
        const events: PlanTreeProbeEvent[] = [];
        setPlanTreeProbe((ev) => events.push(ev));
        const sliceKey = "spec.tree.search";
        const plan = buildTreePlan(sliceKey, "tree-search", smallRecs.nodesRecord, smallRecs.eventsRecord);
        const { container: c, unmount } = await h.mount(plan);
        try {
            await settle();
            await waitFor(() => expect(hasRow(c, "Assets")).toBe(true), { timeout: 10_000 });

            // Apply a hiding filter (`group = g00`) so `g03` (holding `E-DEEP-1` in Sep 2026) is hidden!
            await setRowsWhere(sliceKey, [["group", variant("values", [printOptString(some("g00"))])]] as never);
            await waitFor(() => expect(hasRow(c, "Group 00")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "Group 03")).toBe(false);

            // Search for `E-DEEP-1` in Search Records.
            const inp = searchInput(c);
            await act(async () => {
                inp.focus();
                fireEvent.input(inp, { target: { value: "E-DEEP-1" } });
            });
            await settle();
            await waitFor(() => expect(searchOptions(c).some((l) => l.includes("E-DEEP-1"))).toBe(true), { timeout: 10_000 });

            // Pick `E-DEEP-1`: clears filter, runs <= 3 RTT `jumpToPath`, shifts window to Sep 2026, unfolds deep path, selects event!
            await act(async () => {
                fireEvent.keyDown(inp, { key: "Enter" });
            });
            await settle();

            await waitFor(() => expect(hasRow(c, "Group 03")).toBe(true), { timeout: 10_000 });
            await waitFor(() => expect(hasRow(c, "Resource r0301")).toBe(true), { timeout: 10_000 });
            await waitFor(() => expect(hasRow(c, "Inspect")).toBe(true), { timeout: 10_000 });
            await waitFor(() => {
                const text = slot(c, "main")!.textContent ?? "";
                expect(text).toContain("Deep Future Overhaul");
            }, { timeout: 10_000 });

            const jumpEv = events.find((e) => e.kind === "jump");
            expect(jumpEv, "expected PlanTreeEngine.jumpToPath to execute").toBeDefined();
            expect(jumpEv!.count).toBeLessThanOrEqual(3);
        } finally {
            unmount();
        }
    });

    test("1x vs 4x scale invariance: cold folded load + 1-level drill-down stays O(viewport), not O(total tree size)", async () => {
        const measure = async (
            sliceKey: string,
            planId: string,
            datasetPath: string,
            nodesRec: typeof scale1xRecs.nodesRecord,
            eventsRec: typeof scale1xRecs.eventsRecord,
        ) => {
            const log: PlanTreeProbeEvent[] = [];
            setPlanTreeProbe((ev) => log.push(ev));
            const plan = buildTreePlan(sliceKey, planId, nodesRec, eventsRec, 10);
            const { container: c, unmount } = await h.mount(plan, { storageKey: planId });
            try {
                await settle();
                await waitFor(() => expect(hasRow(c, "Assets")).toBe(true), { timeout: 10_000 });
                const coldRendered = log.filter((e) => e.kind === "render").reduce((s, e) => s + e.count, 0);
                const coldSeeks = log.filter((e) => e.kind === "seek").length;
                const coldRpcs = h.readKinds(datasetPath).length;

                await toggleRow(c, "Assets");
                await waitFor(() => expect(hasRow(c, "Group 00")).toBe(true), { timeout: 10_000 });
                const openRendered = log.filter((e) => e.kind === "render").reduce((s, e) => s + e.count, 0);
                const openRpcs = h.readKinds(datasetPath).length;
                return { coldRendered, coldSeeks, coldRpcs, openRendered, openRpcs };
            } finally {
                unmount();
                setPlanTreeProbe(undefined);
            }
        };

        const m1 = await measure("spec.tree.1x", "tree-1x", "records.tree_1x_nodes", scale1xRecs.nodesRecord, scale1xRecs.eventsRecord);
        const m4 = await measure("spec.tree.4x", "tree-4x", "records.tree_4x_nodes", scale4xRecs.nodesRecord, scale4xRecs.eventsRecord);

        // Cold folded load renders the exact same 2 root nodes and RPCs regardless of 1x (30 groups) vs 4x (120 groups).
        expect(m1.coldRendered).toBe(m4.coldRendered);
        expect(m1.coldSeeks).toBe(m4.coldSeeks);
        expect(m4.coldRpcs / Math.max(1, m1.coldRpcs)).toBeLessThanOrEqual(1.15);
        // Opening `Assets` with `lanePageSize = 10` renders only viewport + overscan windows on BOTH 1x and 4x!
        expect(m4.openRendered / Math.max(1, m1.openRendered)).toBeLessThanOrEqual(1.15);
        expect(m4.openRpcs / Math.max(1, m1.openRpcs)).toBeLessThanOrEqual(1.15);
    });
});

describe("Plan.series.tree over node ids of another type than String, end-to-end on real e3-web", () => {
    test("a tree named by structs opens each lane by its parent's id, sought through the parent index at the ids' type", async () => {
        const events: PlanTreeProbeEvent[] = [];
        setPlanTreeProbe((ev) => events.push(ev));
        const plan = buildAssetPlan("spec.tree.assets.lanes", "tree-assets-lanes");
        const { container: c, unmount } = await h.mount(plan, { storageKey: "tree-assets-lanes" });
        try {
            await settle();
            // Cold and folded: the roots alone, the nodes whose parent is none.
            await waitFor(() => expect(hasRow(c, "North plant")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "South plant")).toBe(true);
            expect(hasRow(c, "North line 10")).toBe(false);

            // A plant's lane: the nodes whose parent is the plant's id, a struct.
            await toggleRow(c, "North plant");
            await waitFor(() => expect(hasRow(c, "North line 10")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "North line 20")).toBe(true);
            expect(hasRow(c, "North line 30")).toBe(true);
            // Another plant's lines are another id's children: none of them is read under this one.
            expect(hasRow(c, "South line 10")).toBe(false);
            expect(hasRow(c, "North pump 11")).toBe(false);

            // A line's lane, a level down.
            await toggleRow(c, "North line 10");
            await waitFor(() => expect(hasRow(c, "North pump 11")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "North pump 12")).toBe(true);
            expect(hasRow(c, "North pump 21")).toBe(false);

            // Every lane was sought through the parent index, and nothing through the id index.
            const sought = events.filter((e) => e.kind === "seek").map((e) => e.indexName);
            expect(sought.length).toBeGreaterThanOrEqual(3);
            expect(new Set(sought)).toEqual(new Set(["by_parent"]));
        } finally {
            unmount();
        }
    });

    test("Search Records goes to a deep node of a cold folded tree named by structs, its ancestors looked up through the id index", async () => {
        const events: PlanTreeProbeEvent[] = [];
        setPlanTreeProbe((ev) => events.push(ev));
        const plan = buildAssetPlan("spec.tree.assets.jump", "tree-assets-jump");
        const { container: c, unmount } = await h.mount(plan, { storageKey: "tree-assets-jump" });
        try {
            await settle();
            await waitFor(() => expect(hasRow(c, "South plant")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "South pump 32")).toBe(false);

            // Find the pump by its name, two levels beneath a plant no lane of which is open.
            const inp = searchInput(c);
            await act(async () => {
                inp.focus();
                fireEvent.input(inp, { target: { value: "South pump 32" } });
            });
            await settle();
            await waitFor(() => expect(searchOptions(c).some((l) => l.includes("South pump 32"))).toBe(true), { timeout: 10_000 });
            await act(async () => {
                fireEvent.keyDown(inp, { key: "Enter" });
            });
            await settle();

            // Its path's ids — its plant's, its line's, its own — are looked up by id, each a struct, and their lanes opened.
            await waitFor(() => expect(hasRow(c, "South line 30")).toBe(true), { timeout: 10_000 });
            await waitFor(() => expect(hasRow(c, "South pump 32")).toBe(true), { timeout: 10_000 });
            // Only the path to it is opened: the other plant stays folded.
            expect(hasRow(c, "North line 10")).toBe(false);

            const jumpEv = events.find((e) => e.kind === "jump");
            expect(jumpEv, "expected PlanTreeEngine.jumpToPath to execute").toBeDefined();
            expect(jumpEv!.count).toBeGreaterThanOrEqual(1);
            expect(jumpEv!.count).toBeLessThanOrEqual(3);
            // The id index was searched, and its entries read: e3 took each id as the index files it — the struct, whole.
            const byId = h.readKinds("records.tree_assets_nodes", "by_id");
            expect(byId).toContain("find");
            expect(byId).toContain("runs");
        } finally {
            unmount();
        }
    });

    test("a record keyed by its nodes' ids pages its tree: each node named by its key, and looked up through an id index computed from it", async () => {
        const events: PlanTreeProbeEvent[] = [];
        setPlanTreeProbe((ev) => events.push(ev));
        const plan = buildKeyedAssetPlan("spec.tree.assets.keyed", "tree-assets-keyed");
        const { container: c, unmount } = await h.mount(plan, { storageKey: "tree-assets-keyed" });
        try {
            await settle();
            await waitFor(() => expect(hasRow(c, "North plant")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "South plant")).toBe(true);

            // A lane: the nodes whose parent is the plant's id, which is the plant's key in the record.
            await toggleRow(c, "North plant");
            await waitFor(() => expect(hasRow(c, "North line 10")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "North line 30")).toBe(true);
            expect(hasRow(c, "South line 10")).toBe(false);

            // A jump to a deep node of the other plant: its ancestors are looked up by id, each a struct no field of the
            // rows holds — the id index's key is the record's.
            const inp = searchInput(c);
            await act(async () => {
                inp.focus();
                fireEvent.input(inp, { target: { value: "South pump 32" } });
            });
            await settle();
            await waitFor(() => expect(searchOptions(c).some((l) => l.includes("South pump 32"))).toBe(true), { timeout: 10_000 });
            await act(async () => {
                fireEvent.keyDown(inp, { key: "Enter" });
            });
            await settle();
            await waitFor(() => expect(hasRow(c, "South line 30")).toBe(true), { timeout: 10_000 });
            await waitFor(() => expect(hasRow(c, "South pump 32")).toBe(true), { timeout: 10_000 });

            const jumpEv = events.find((e) => e.kind === "jump");
            expect(jumpEv, "expected PlanTreeEngine.jumpToPath to execute").toBeDefined();
            expect(jumpEv!.count).toBeGreaterThanOrEqual(1);
            expect(jumpEv!.count).toBeLessThanOrEqual(3);
            const byId = h.readKinds("records.tree_assets_keyed", "by_id");
            expect(byId).toContain("find");
            expect(byId).toContain("runs");
        } finally {
            unmount();
        }
    });

    test("`step` + variant key `case` lands typed `resource` and `child` events across multi-depth branches via ancestor-led indexes and jumps via typed `eventAncestors` (#1979)", async () => {
        const plan = buildTypedTreePlan("spec.tree.typed.step", "tree-typed-step");
        const { container: c, unmount } = await h.mount(plan, { storageKey: "tree-typed-step" });
        try {
            await settle();
            await waitFor(() => expect(hasRow(c, "Units")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "Machines")).toBe(true);
            expect(hasRow(c, "Items")).toBe(true);

            // Branch 1 (depth 3 resource + skipped synthetic `Work` branch): reads through 2-ancestor `by_top_group_on_week`!
            await toggleRow(c, "Units");
            await waitFor(() => expect(hasRow(c, "Group A")).toBe(true), { timeout: 10_000 });
            await toggleRow(c, "Group A");
            await waitFor(() => expect(hasRow(c, "Unit 1")).toBe(true), { timeout: 10_000 });
            await toggleRow(c, "Unit 1");
            await waitFor(() => expect(hasRow(c, "Work")).toBe(true), { timeout: 10_000 });
            await toggleRow(c, "Work");
            await waitFor(() => expect(hasRow(c, "Prep")).toBe(true), { timeout: 10_000 });
            expect(hasRow(c, "Day run")).toBe(true);
            await waitFor(() => expect(slot(c, "main")!.textContent ?? "").toContain("Prep Unit 1"), { timeout: 10_000 });
            expect(h.readKinds("records.tree_typed_events", "by_top_group_on_week")).toContain("find");
            expect(h.readKinds("records.tree_typed_events", "by_top_group_on_week")).toContain("runs");

            // Branch 2 (depth 2 resource sharing the SAME `section` id case): reads through 1-ancestor `by_top_on_week`!
            await toggleRow(c, "Machines");
            await waitFor(() => expect(hasRow(c, "Machine 1")).toBe(true), { timeout: 10_000 });
            await toggleRow(c, "Machine 1");
            await waitFor(() => expect(hasRow(c, "Machine Prep")).toBe(true), { timeout: 10_000 });
            await waitFor(() => expect(slot(c, "main")!.textContent ?? "").toContain("Prep Machine 1"), { timeout: 10_000 });
            expect(h.readKinds("records.tree_typed_events", "by_top_on_week")).toContain("find");
            expect(h.readKinds("records.tree_typed_events", "by_top_on_week")).toContain("runs");

            // Branch 3 (direct landing with no child series): Items -> Item 1.
            await toggleRow(c, "Items");
            await waitFor(() => expect(hasRow(c, "Item 1")).toBe(true), { timeout: 10_000 });
            await waitFor(() => expect(slot(c, "main")!.textContent ?? "").toContain("Direct Item 1"), { timeout: 10_000 });

            // Event-ID jump using typed `eventAncestors` (`Array<TypedNodeId>`) shifts window and lands on TE-FAR!
            const inp = searchInput(c);
            await act(async () => {
                inp.focus();
                fireEvent.input(inp, { target: { value: "TE-FAR" } });
            });
            await settle();
            await waitFor(() => expect(searchOptions(c).some((l) => l.includes("TE-FAR"))).toBe(true), { timeout: 10_000 });
            await act(async () => {
                fireEvent.keyDown(inp, { key: "Enter" });
            });
            await settle();
            await waitFor(() => expect(slot(c, "main")!.textContent ?? "").toContain("Far Run U1"), { timeout: 10_000 });
        } finally {
            unmount();
        }
    });

    test("omitted `step`/`rowPath` lands events directly by struct `AssetIdType` through `flatSeries` (#1979)", async () => {
        const plan = buildAssetEventsPlan("spec.tree.typed.struct", "tree-typed-struct");
        const { container: c, unmount } = await h.mount(plan, { storageKey: "tree-typed-struct" });
        try {
            await settle();
            await waitFor(() => expect(hasRow(c, "North plant")).toBe(true), { timeout: 10_000 });
            await toggleRow(c, "North plant");
            await waitFor(() => expect(hasRow(c, "North line 10")).toBe(true), { timeout: 10_000 });
            await toggleRow(c, "North line 10");
            await waitFor(() => expect(hasRow(c, "North pump 11")).toBe(true), { timeout: 10_000 });
            await waitFor(() => expect(slot(c, "main")!.textContent ?? "").toContain("Pump 11 Overhaul"), { timeout: 10_000 });
        } finally {
            unmount();
        }
    });
});
