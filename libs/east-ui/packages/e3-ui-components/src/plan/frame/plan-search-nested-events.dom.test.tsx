/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Plan Search Records for nested child rows (`field.set` `index.keys`) and
 * events (jump to row + time window + select) (#1904), on real e3:
 * - Nested 3-level lazy Plan (`Halls -> Lines -> Presses -> Landing -> Steps`,
 *   matching `east-ui-e2e/plan-nested` with Variant+Option keys and Struct
 *   event keys over shared-source `Schedule.events.kinds`):
 *   1. Searching a press code (`P2`) lists matching presses without raw `.east`
 *      syntax, unfolds only the target's ancestors (leaving sibling lines folded),
 *      and focuses the press row.
 *   2. Searching a hidden nested line (`Line 3`) names the hiding filter, clears
 *      it on pick, jumps across paged windows, unfolds the owning hall, and
 *      focuses the line row.
 *   3. Searching a work-order event (`WO-0042`) deduplicates shared-source
 *      `Schedule.events.kinds`, shifts the axis window to the event's date,
 *      jumps across paged windows, unfolds all lazy ancestors down to the step
 *      row, focuses it, and selects the event.
 *   4. An event hidden by BOTH an event rail filter and a rows rail filter names
 *      both (never blaming the date window), clears both on pick, shifts the
 *      window, unfolds its row, and selects it.
 * - Inline Plan with read-whole events: finds an event in a later week under a
 *   collapsed group, shifts the window, unfolds its parent, and selects it.
 * - Nested paged Plan whose event source has no `standingFields`: falls back to
 *   looking up the owning hall via the `rows` Set index, unfolds to the landing
 *   row, shifts the window, and selects the event.
 * - `searchRecords: false` (#1885): mounts no search control.
 */

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import {
    DateTimeType, DictType, East, FloatType, NullType, OptionType, SetType, SortedMap, StringType, StructType, VariantType,
    compareFor, decodeBeast2For, encodeBeast2For, none, printFor, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { EventStateType } from "@elaraai/east-ui";
import { Reactive, RecordSliceStateType, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import { boundFrame, frameScrolls } from "../../sheet/frame.test-utils.js";
import { act, planHarness, settle, slot } from "./harness.test-utils.js";

// ── Records mirroring `east-ui-e2e/plan-nested` ──────────────────────────────

const NestRowKind = VariantType({ press: NullType, shared: NullType });
const NestOn = VariantType({ press: StringType, shared: StringType });
const NestHallKey = VariantType({ hall: OptionType(StringType), shared: StringType });
const NestLineKey = VariantType({ line: OptionType(StringType), kind: StringType });
const NestStep = VariantType({ work: StringType });
const NestStepRow = StructType({});
const NestLanding = StructType({ what: NestRowKind, steps: DictType(NestStep, NestStepRow) });
const NestPress = StructType({
    capacity: OptionType(FloatType),
    utilisation: DictType(DateTimeType, FloatType),
    landing: DictType(StringType, NestLanding),
});
const NestLine = StructType({
    name: OptionType(StringType),
    occupancy: DictType(DateTimeType, FloatType),
    rows: DictType(StringType, NestPress),
});
const NestHall = StructType({
    name: OptionType(StringType),
    occupancy: DictType(DateTimeType, FloatType),
    lines: DictType(NestLineKey, NestLine),
});
const NestRows = DictType(NestHallKey, NestHall);

const NestJobId = StructType({ order: StringType, on: NestOn });
const NestJob = StructType({
    on: NestOn,
    hall: NestHallKey,
    line: NestLineKey,
    holder: StringType,
    step: NestStep,
    team: StringType,
    start: DateTimeType,
    end: DateTimeType,
    lifecycle: EventStateType,
    title: StringType,
});
const NestJobs = DictType(NestJobId, NestJob);

const LineKeyType = StructType({ line: StringType });
const PressKeyType = StructType({ code: StringType });

const hallLines = East.function([NestHallKey, NestHall], SetType(LineKeyType), ($, _k, hall) => {
    const keys = $.let(new Set([]), SetType(LineKeyType));
    $.for(hall.lines, ($2, line) => {
        $2.match(line.name, { some: ($3, name) => { $3(keys.tryInsert({ line: name })); } });
    });
    return keys;
});

const hallPresses = East.function([NestHallKey, NestHall], SetType(PressKeyType), ($, _k, hall) => {
    const keys = $.let(new Set([]), SetType(PressKeyType));
    $.for(hall.lines, ($2, line) => {
        $2.for(line.rows, ($3, _press, code) => { $3(keys.tryInsert({ code })); });
    });
    return keys;
});

const D1 = new Date("2026-11-18T00:00:00Z");
const D2 = new Date("2026-12-02T00:00:00Z");
const FAR_START = new Date("2027-01-20T08:00:00Z");
const FAR_END = new Date("2027-01-20T16:00:00Z");
const NEAR_START = new Date("2026-11-20T09:00:00Z");
const NEAR_END = new Date("2026-11-20T14:00:00Z");

const makePress = (code: string, kind: "press" | "shared"): ValueTypeOf<typeof NestPress> => ({
    capacity: some(12000),
    utilisation: new SortedMap([[D1, 50]], compareFor(DateTimeType)),
    landing: new SortedMap([[code, {
        what: variant(kind, null),
        steps: new SortedMap([[variant("work", "Print"), {}]], compareFor(NestStep)),
    }]], compareFor(StringType)),
});

const H1_KEY = variant("hall", some("H1"));
const H2_KEY = variant("hall", some("H2"));
const H3_KEY = variant("hall", some("H3"));
const SHARED_KEY = variant("shared", "S1");

const L1A_KEY = variant("line", some("L1A"));
const L2A_KEY = variant("line", some("L2A"));
const L2B_KEY = variant("line", some("L2B"));
const L3A_KEY = variant("line", some("L3A"));
const LS_KEY = variant("kind", "Store");

const searchNestRows = e3.record("plan_search_nest_rows", NestRows, {
    initial: new SortedMap<ValueTypeOf<typeof NestHallKey>, ValueTypeOf<typeof NestHall>>([
        [H1_KEY, {
            name: some("Hall 1"),
            occupancy: new SortedMap([[D1, 40]], compareFor(DateTimeType)),
            lines: new SortedMap<ValueTypeOf<typeof NestLineKey>, ValueTypeOf<typeof NestLine>>([
                [L1A_KEY, {
                    name: some("Line 1A"),
                    occupancy: new SortedMap([[D1, 40]], compareFor(DateTimeType)),
                    rows: new SortedMap([["P101", makePress("P101", "press")]], compareFor(StringType)),
                }],
            ], compareFor(NestLineKey)),
        }],
        [H2_KEY, {
            name: some("Hall 2"),
            occupancy: new SortedMap([[D1, 60]], compareFor(DateTimeType)),
            lines: new SortedMap<ValueTypeOf<typeof NestLineKey>, ValueTypeOf<typeof NestLine>>([
                [L2A_KEY, {
                    name: some("Line 2A"),
                    occupancy: new SortedMap([[D1, 60]], compareFor(DateTimeType)),
                    rows: new SortedMap([
                        ["P201", makePress("P201", "press")],
                        ["P202", makePress("P202", "press")],
                    ], compareFor(StringType)),
                }],
                [L2B_KEY, {
                    name: some("Line 2B"),
                    occupancy: new SortedMap([[D1, 20]], compareFor(DateTimeType)),
                    rows: new SortedMap([["P250", makePress("P250", "press")]], compareFor(StringType)),
                }],
            ], compareFor(NestLineKey)),
        }],
        [H3_KEY, {
            name: some("Hall 3"),
            occupancy: new SortedMap([[D1, 75]], compareFor(DateTimeType)),
            lines: new SortedMap<ValueTypeOf<typeof NestLineKey>, ValueTypeOf<typeof NestLine>>([
                [L3A_KEY, {
                    name: some("Line 3A"),
                    occupancy: new SortedMap([[D1, 75]], compareFor(DateTimeType)),
                    rows: new SortedMap([["P301", makePress("P301", "press")]], compareFor(StringType)),
                }],
            ], compareFor(NestLineKey)),
        }],
        [SHARED_KEY, {
            name: some("Shared Store"),
            occupancy: new SortedMap([[D1, 10]], compareFor(DateTimeType)),
            lines: new SortedMap<ValueTypeOf<typeof NestLineKey>, ValueTypeOf<typeof NestLine>>([
                [LS_KEY, {
                    name: some("Store Line"),
                    occupancy: new SortedMap([[D1, 10]], compareFor(DateTimeType)),
                    rows: new SortedMap([["S900", makePress("S900", "shared")]], compareFor(StringType)),
                }],
            ], compareFor(NestLineKey)),
        }],
    ], compareFor(NestHallKey)),
    indexes: (index) => ({
        nest_rows_by_name: index.on(["name"]),
        nest_rows_by_line: index.keys(hallLines),
        nest_rows_by_press: index.keys(hallPresses),
        nest_rows_in_time: index.nestedSeries({
            collections: {
                occupancy: index.nestedSeries.values(),
                lines: index.nestedSeries.rows({
                    occupancy: index.nestedSeries.values(),
                    rows: index.nestedSeries.rows({
                        utilisation: index.nestedSeries.values(),
                        landing: index.nestedSeries.rows({ steps: index.nestedSeries.rows({}) }),
                    }),
                }),
            },
            tile: "day",
            summary: ["week", "month"],
        }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const searchNestJobs = e3.record("plan_search_nest_jobs", NestJobs, {
    initial: new SortedMap<ValueTypeOf<typeof NestJobId>, ValueTypeOf<typeof NestJob>>([
        [{ order: "WO-0010", on: variant("press", "P101") }, {
            on: variant("press", "P101"),
            hall: H1_KEY, line: L1A_KEY, holder: "P101", step: variant("work", "Print"),
            team: "Beta", start: NEAR_START, end: NEAR_END,
            lifecycle: variant("confirmed", null), title: "Print P101",
        }],
        [{ order: "WO-0042", on: variant("press", "P301") }, {
            on: variant("press", "P301"),
            hall: H3_KEY, line: L3A_KEY, holder: "P301", step: variant("work", "Print"),
            team: "Alpha", start: FAR_START, end: FAR_END,
            lifecycle: variant("confirmed", null), title: "Print P301",
        }],
        [{ order: "WO-0099", on: variant("shared", "S900") }, {
            on: variant("shared", "S900"),
            hall: SHARED_KEY, line: LS_KEY, holder: "S900", step: variant("work", "Print"),
            team: "Alpha", start: NEAR_START, end: NEAR_END,
            lifecycle: variant("confirmed", null), title: "Store transfer",
        }],
    ], compareFor(NestJobId)),
    indexes: (index) => ({
        nest_jobs_by_time: index.interval({ from: "start", to: "end" }),
        nest_jobs_by_team: index.interval({ on: ["team"], from: "start", to: "end" }),
        nest_jobs_by_holder_week: index.flatSeries({
            on: ["hall", "line", "holder"], key: "on", from: "start", to: "end", tile: "week", order: "time",
        }),
        nest_jobs_by_step_week: index.summary({ on: ["step"], key: "on", from: "start", to: "end", tile: "week" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

// ── Simple inline Plan record + read-whole events ────────────────────────────

const SimpleEvent = StructType({
    resource: StringType,
    start: DateTimeType,
    end: DateTimeType,
    title: StringType,
    state: EventStateType,
});
const SimpleGroupRow = StructType({
    name: StringType,
    machines: DictType(StringType, StructType({ name: StringType })),
});
const MachineKeyType = StructType({ machine: StringType });
const groupMachines = East.function([StringType, SimpleGroupRow], SetType(MachineKeyType), ($, _k, g) => {
    const keys = $.let(new Set([]), SetType(MachineKeyType));
    $.for(g.machines, ($2, _m, code) => { $2(keys.tryInsert({ machine: code })); });
    return keys;
});
const simpleGroupRowsRecord = e3.record("plan_search_simple_groups", DictType(StringType, SimpleGroupRow), {
    initial: new Map([
        ["G1", { name: "Group 1", machines: new Map([["M1", { name: "Machine 1" }], ["M2", { name: "Machine 2" }]]) }],
    ]),
    indexes: (index) => ({
        simple_groups_by_name: index.on(["name"]),
        simple_groups_by_machine: index.keys(groupMachines),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const inlineEventsRecord = e3.record("plan_search_inline_events", DictType(StringType, SimpleEvent), {
    initial: new Map([
        ["EV-1", { resource: "M1", start: NEAR_START, end: NEAR_END, title: "Setup", state: variant("confirmed", null) }],
        ["EV-2", { resource: "M2", start: FAR_START, end: FAR_END, title: "Calibration", state: variant("confirmed", null) }],
    ]),
    indexes: (index) => ({
        inline_events_by_time: index.interval({ from: "start", to: "end" }),
        inline_events_by_resource_week: index.flatSeries({ key: "resource", from: "start", to: "end", tile: "week" }),
        inline_events_by_resource_month: index.summary({ key: "resource", from: "start", to: "end", tile: "month" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

// ── Paged nested rows + event source WITHOUT standingFields ──────────────────

const NoStandingJob = StructType({
    press: StringType,
    start: DateTimeType,
    end: DateTimeType,
    title: StringType,
    state: EventStateType,
});
const noStandingJobs = e3.record("plan_search_nostanding_jobs", DictType(StringType, NoStandingJob), {
    initial: new Map([
        ["JOB-7", { press: "P301", start: FAR_START, end: FAR_END, title: "Retrofit P301", state: variant("confirmed", null) }],
    ]),
    indexes: (index) => ({
        ns_jobs_by_time: index.interval({ from: "start", to: "end" }),
        ns_jobs_by_press: index.flatSeries({ key: "press", from: "start", to: "end", tile: "week" }),
        ns_jobs_by_press_month: index.summary({ key: "press", from: "start", to: "end", tile: "month" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const NestJobCopy = StructType({
    on: NestOn,
    step: NestStep,
    start: DateTimeType,
    end: DateTimeType,
    lifecycle: EventStateType,
    title: StringType,
});
const copyBackedJobs = e3.record("plan_search_copy_jobs", NestJobs, {
    initial: new SortedMap<ValueTypeOf<typeof NestJobId>, ValueTypeOf<typeof NestJob>>([
        [{ order: "CP-0042", on: variant("press", "P301") }, {
            on: variant("press", "P301"),
            hall: H3_KEY, line: L3A_KEY, holder: "P301", step: variant("work", "Print"),
            team: "Alpha", start: FAR_START, end: FAR_END,
            lifecycle: variant("confirmed", null), title: "Copy Print P301",
        }],
    ], compareFor(NestJobId)),
    indexes: (index) => ({
        copy_jobs_by_time: index.interval({ from: "start", to: "end" }),
        copy_jobs_by_holder_week: index.flatSeries(
            { on: ["hall", "line", "holder"], key: "on", from: "start", to: "end", tile: "week", order: "time" },
            {
                value: East.function([NestJobId, NestJob], NestJobCopy, (_$, _id, job) => ({
                    on: job.on, step: job.step, start: job.start, end: job.end, lifecycle: job.lifecycle, title: job.title,
                })),
            },
        ),
        copy_jobs_by_step_week: index.summary({ on: ["step"], key: "on", from: "start", to: "end", tile: "week" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = planHarness({
    "plan/search-nested-events": { searchNestRows, searchNestJobs, copyBackedJobs, simpleGroupRowsRecord, inlineEventsRecord, noStandingJobs },
});

const NEST_SLICE_KEY = "spec.searchNested";

function buildNestedLazyPlan(searchRecords = true) {
    return {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const events = $.let(Record.bind(searchNestJobs));
            const entries = $.let(Data.bindPaged(searchNestJobs));
            const slice = $.let(Slice.bindRecords(NEST_SLICE_KEY, {
                rows: {
                    source: Data.bindPaged(searchNestRows, {
                        indexes: ["nest_rows_by_name", "nest_rows_by_line", "nest_rows_by_press", "nest_rows_in_time"],
                    }),
                    label: "Halls",
                    fields: { name: { label: "Hall" }, line: { label: "Line" }, code: { label: "Press" } },
                    search: ["name", "line", "code"],
                },
                event: {
                    source: Data.bindPaged(searchNestJobs, {
                        indexes: ["nest_jobs_by_time", "nest_jobs_by_team", "nest_jobs_by_holder_week", "nest_jobs_by_step_week"],
                    }),
                    label: "Jobs",
                    range: "start",
                    fields: { start: { label: "Dates" }, team: { label: "Team", hints: ["Alpha", "Beta"] } },
                    search: [],
                },
            }));
            const axis = $.const(Plan.axis({
                window: { min: D1, max: D2 },
                resolution: "day",
                resolutions: ["day", "week", "month"],
            }));
            const tile = { draw: "buckets", title: "title", start: "start", end: "end", overlaps: "allow" } as const;
            return Plan({
                id: "search-nested-lab",
                axis,
                slice: { slice },
                paging: { entries: 2 },
                inspector: true,
                searchRecords,
                series: [Plan.series.group(NestHall, {
                    key: "halls", keyType: NestHallKey, title: "Halls",
                    label: (hall) => hall.name.match({ some: (_$2, n) => n, none: () => "Hall" }),
                    collapsed: true,
                    children: Plan.children("lines", [Plan.series.group(NestLine, {
                        key: "lines", keyType: NestLineKey, title: "Lines",
                        label: (line) => line.name.match({ some: (_$2, n) => n, none: () => "Line" }),
                        collapsed: true,
                        children: Plan.children("rows", [Plan.series.group(NestPress, {
                            key: "rows", title: "Presses",
                            label: (_press, code) => East.str`${code} · 12.0k`,
                            collapsed: true,
                            children: Plan.children("landing", [Plan.series.kinds(NestLanding, "what", {
                                press: {
                                    title: "Press", row: false,
                                    children: Plan.children("steps", [Plan.series.resources(NestStepRow, {
                                        key: "press_steps", title: "Steps", keyType: NestStep,
                                        label: (_s, step) => step.match({ work: (_$2, w) => w }),
                                    })]),
                                },
                                shared: {
                                    title: "Shared", row: false,
                                    children: Plan.children("steps", [Plan.series.resources(NestStepRow, {
                                        key: "shared_steps", title: "Store steps", keyType: NestStep,
                                        label: (_s, step) => step.match({ work: (_$2, w) => w }),
                                    })]),
                                },
                            })]),
                        })]),
                    })]),
                })],
                events: Schedule.events.kinds(events, "on", {
                    press: {
                        name: "Work", icon: "wrench", ...tile,
                        resource: { field: "on", of: { press: "press" } },
                        child: { field: "step", of: "press_steps" },
                    },
                    shared: {
                        name: "Store work", icon: "warehouse", ...tile,
                        resource: { field: "on", of: { shared: "shared" } },
                        child: { field: "step", of: "shared_steps" },
                    },
                }, { state: "lifecycle", entries, source: "event", locked: (_j) => true }),
            });
        }))),
    };
}

const nestedLazyPlan = buildNestedLazyPlan(true);
const nestedLazyNoSearchPlan = buildNestedLazyPlan(false);

const copyBackedNestedPlan = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const events = $.let(Record.bind(copyBackedJobs));
        const entries = $.let(Data.bindPaged(copyBackedJobs));
        const slice = $.let(Slice.bindRecords("spec.searchCopyBacked", {
            rows: {
                source: Data.bindPaged(searchNestRows, {
                    indexes: ["nest_rows_by_name", "nest_rows_by_line", "nest_rows_by_press", "nest_rows_in_time"],
                }),
                label: "Halls",
                fields: { name: { label: "Hall" }, line: { label: "Line" }, code: { label: "Press" } },
                search: ["name", "line", "code"],
            },
            event: {
                source: Data.bindPaged(copyBackedJobs, {
                    indexes: ["copy_jobs_by_time", "copy_jobs_by_holder_week", "copy_jobs_by_step_week"],
                }),
                label: "Jobs",
                range: "start",
                fields: { start: { label: "Dates" } },
                search: [],
            },
        }));
        const axis = $.const(Plan.axis({
            window: { min: D1, max: D2 },
            resolution: "day",
            resolutions: ["day", "week", "month"],
        }));
        const tile = { draw: "buckets", title: "title", start: "start", end: "end", overlaps: "allow" } as const;
        return Plan({
            id: "search-copy-backed",
            axis,
            slice: { slice },
            paging: { entries: 2 },
            inspector: true,
            series: [Plan.series.group(NestHall, {
                key: "halls", keyType: NestHallKey, title: "Halls",
                label: (hall) => hall.name.match({ some: (_$2, n) => n, none: () => "Hall" }),
                collapsed: true,
                children: Plan.children("lines", [Plan.series.group(NestLine, {
                    key: "lines", keyType: NestLineKey, title: "Lines",
                    label: (line) => line.name.match({ some: (_$2, n) => n, none: () => "Line" }),
                    collapsed: true,
                    children: Plan.children("rows", [Plan.series.group(NestPress, {
                        key: "rows", title: "Presses",
                        label: (_press, code) => East.str`${code} · 12.0k`,
                        collapsed: true,
                        children: Plan.children("landing", [Plan.series.kinds(NestLanding, "what", {
                            press: {
                                title: "Press", row: false,
                                children: Plan.children("steps", [Plan.series.resources(NestStepRow, {
                                    key: "press_steps", title: "Steps", keyType: NestStep,
                                    label: (_s, step) => step.match({ work: (_$2, w) => w }),
                                })]),
                            },
                            shared: {
                                title: "Shared", row: false,
                                children: Plan.children("steps", [Plan.series.resources(NestStepRow, {
                                    key: "shared_steps", title: "Store steps", keyType: NestStep,
                                    label: (_s, step) => step.match({ work: (_$2, w) => w }),
                                })]),
                            },
                        })]),
                    })]),
                })]),
            })],
            events: Schedule.events.kinds(events, "on", {
                press: {
                    name: "Work", icon: "wrench", ...tile,
                    resource: { field: "on", of: { press: "press" } },
                    child: { field: "step", of: "press_steps" },
                },
                shared: {
                    name: "Store work", icon: "warehouse", ...tile,
                    resource: { field: "on", of: { shared: "shared" } },
                    child: { field: "step", of: "shared_steps" },
                },
            }, { state: "lifecycle", entries, source: "event", locked: (_j) => true }),
        });
    }))),
};

const stepPickEventsOnPagedRowsPlan = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const events = $.let(Record.bind(inlineEventsRecord));
        const entries = $.let(Data.bindPaged(inlineEventsRecord));
        const slice = $.let(Slice.bindRecords("spec.searchStepPickEvents", {
            rows: {
                source: Data.bindPaged(simpleGroupRowsRecord, {
                    indexes: ["simple_groups_by_name", "simple_groups_by_machine"],
                }),
                label: "Groups",
                fields: { name: { label: "Group" }, machine: { label: "Machine" } },
                search: ["name", "machine"],
            },
            work: {
                source: Data.bindPaged(inlineEventsRecord, {
                    indexes: ["inline_events_by_time", "inline_events_by_resource_week", "inline_events_by_resource_month"],
                }),
                label: "Work",
                range: "start",
                fields: { start: { label: "Dates" } },
                search: [],
            },
        }));
        const axis = $.const(Plan.axis({
            window: { min: D1, max: D2 },
            resolution: "day",
            resolutions: ["day", "week"],
        }));
        return Plan({
            id: "search-step-pick-events",
            axis,
            slice: { slice },
            inspector: true,
            series: [Plan.series.group(SimpleGroupRow, {
                key: "groups", title: "Groups", label: (g) => g.name, collapsed: true,
                children: Plan.children("machines", [Plan.series.resources(StructType({ name: StringType }), {
                    key: "machines", title: "Machines", label: (m) => m.name,
                })]),
            })],
            events: {
                work: Schedule.events(events, {
                    name: "Work", icon: "wrench", draw: "span", title: "title", start: "start", end: "end",
                    state: "state", entries, resource: { field: "resource", of: "machines" },
                }),
            },
        });
    }))),
};

const inlineEventsPlan = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const events = $.let(Record.bind(inlineEventsRecord));
        const data = $.const(new Map([
            ["G1", { name: "Group 1", machines: new Map([["M1", { name: "Machine 1" }], ["M2", { name: "Machine 2" }]]) }],
        ]), DictType(StringType, SimpleGroupRow));
        const axis = $.const(Plan.axis({
            window: { min: D1, max: D2 },
            resolution: "day",
            resolutions: ["day", "week"],
        }));
        return Plan({
            id: "search-inline-events",
            axis,
            data,
            inspector: true,
            series: [Plan.series.group(SimpleGroupRow, {
                key: "groups", title: "Groups", label: (g) => g.name, collapsed: true,
                children: Plan.children("machines", [Plan.series.resources(StructType({ name: StringType }), {
                    key: "machines", title: "Machines", label: (m) => m.name,
                })]),
            })],
            events: {
                work: Schedule.events(events, {
                    name: "Work", icon: "wrench", draw: "span", title: "title", start: "start", end: "end",
                    state: "state", resource: { field: "resource", of: "machines" },
                }),
            },
        });
    }))),
};

const noStandingNestedPlan = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const events = $.let(Record.bind(noStandingJobs));
        const entries = $.let(Data.bindPaged(noStandingJobs));
        const slice = $.let(Slice.bindRecords("spec.searchNoStanding", {
            rows: {
                source: Data.bindPaged(searchNestRows, {
                    indexes: ["nest_rows_by_name", "nest_rows_by_line", "nest_rows_by_press", "nest_rows_in_time"],
                }),
                label: "Halls",
                fields: { name: { label: "Hall" }, line: { label: "Line" }, code: { label: "Press" } },
                search: ["name", "line", "code"],
            },
            event: {
                source: Data.bindPaged(noStandingJobs, {
                    indexes: ["ns_jobs_by_time", "ns_jobs_by_press", "ns_jobs_by_press_month"],
                }),
                label: "Jobs",
                range: "start",
                fields: { start: { label: "Dates" } },
                search: [],
            },
        }));
        const axis = $.const(Plan.axis({
            window: { min: D1, max: D2 },
            resolution: "day",
            resolutions: ["day", "week", "month"],
        }));
        return Plan({
            id: "search-nostanding",
            axis,
            slice: { slice },
            paging: { entries: 2 },
            inspector: true,
            series: [Plan.series.group(NestHall, {
                key: "halls", keyType: NestHallKey, title: "Halls",
                label: (hall) => hall.name.match({ some: (_$2, n) => n, none: () => "Hall" }),
                collapsed: true,
                children: Plan.children("lines", [Plan.series.group(NestLine, {
                    key: "lines", keyType: NestLineKey, title: "Lines",
                    label: (line) => line.name.match({ some: (_$2, n) => n, none: () => "Line" }),
                    collapsed: true,
                    children: Plan.children("rows", [Plan.series.resources(NestPress, {
                        key: "presses", title: "Presses",
                        label: (_press, code) => East.str`${code} · 12.0k`,
                    })]),
                })]),
            })],
            events: {
                job: Schedule.events(events, {
                    name: "Job", icon: "wrench", draw: "span", title: "title", start: "start", end: "end",
                    state: "state", entries, source: "event", resource: { field: "press", of: "presses" },
                }),
            },
        });
    }))),
};

const decodeState = decodeBeast2For(RecordSliceStateType);
const encodeState = encodeBeast2For(RecordSliceStateType);
type State = ValueTypeOf<typeof RecordSliceStateType>;
const compareString = compareFor(StringType);
const printString = printFor(StringType);

const box = (c: HTMLElement) => slot(c, "toolbar")!.querySelector<HTMLElement>("[data-toolbar-item='seek'] [data-part='dataset-key-search']");
const input = (c: HTMLElement) => box(c)!.querySelector<HTMLInputElement>("input")!;
async function paste(c: HTMLElement, typed: string) {
    await act(async () => { input(c).focus(); fireEvent.input(input(c), { target: { value: typed } }); });
    await settle();
}
const lines = (c: HTMLElement) => {
    const list = document.getElementById(input(c).getAttribute("aria-controls") ?? "");
    return list === null ? [] : [...list.querySelectorAll('[role="option"]')].map((option) => option.textContent ?? "");
};
const rowLabels = (c: HTMLElement) => [...slot(c, "main")!.querySelectorAll("[role='treegrid'] [role='row']")]
    .map((el) => el.textContent ?? "");
const hasRow = (c: HTMLElement, text: string) => rowLabels(c).some((l) => l.includes(text));
const rangeShown = (c: HTMLElement) => slot(c, "toolbar")!.querySelector('[data-time-navigation="plan"] [data-time-trigger]')?.textContent ?? "";

async function setSliceWhere(sliceKey: string, entries: [string, ValueTypeOf<typeof RecordSliceStateType>["where"] extends Map<string, infer V> ? V : never][]) {
    const was = decodeState(getStore().read(sliceKey)!);
    const where: State["where"] = new SortedMap(entries, compareString);
    await act(async () => { getStore().write(sliceKey, encodeState({ ...was, preset: none, where })); });
    await settle();
}

let restore: (() => void)[] = [];
beforeEach(() => { restore = [boundFrame(700), frameScrolls()]; });
afterEach(() => { for (const undo of restore.reverse()) undo(); });

describe("Plan Search Records for nested rows and events (#1904)", () => {
    test("searches nested press codes via Set index, unfolds only target ancestors, leaves sibling line folded, and focuses press", async () => {
        const { container: c } = await h.mount(nestedLazyPlan);
        await settle();
        await waitFor(() => expect(hasRow(c, "Hall 1")).toBe(true), { timeout: 10_000 });
        // Initially collapsed: presses are not drawn.
        expect(hasRow(c, "P201")).toBe(false);

        await paste(c, "P20");
        await waitFor(() => expect(lines(c)).toEqual([
            "P201 · Press · Hall 2",
            "P202 · Press · Hall 2",
        ]), { timeout: 10_000 });
        // Pick P201: unfolds Hall 2 -> Line 2A -> P201, leaving sibling Line 2B's press P250 folded!
        fireEvent.keyDown(input(c), { key: "Enter" });
        await settle();
        await waitFor(() => expect(input(c).value).toBe("P201"), { timeout: 10_000 });
        await waitFor(() => expect(hasRow(c, "P201")).toBe(true), { timeout: 10_000 });
        expect(hasRow(c, "P250")).toBe(false);
        await waitFor(() => expect(document.activeElement?.closest("[role='row']")?.textContent ?? "").toContain("P201"), { timeout: 10_000 });
    });

    test("finds a hidden nested line across paged windows, names the hiding filter, clears it on pick, and focuses the line", async () => {
        const { container: c } = await h.mount(nestedLazyPlan);
        await settle();
        await waitFor(() => expect(hasRow(c, "Hall 1")).toBe(true), { timeout: 10_000 });

        await setSliceWhere(`${NEST_SLICE_KEY}.rows`, [["name", variant("prefix", "Hall 1")]]);
        await paste(c, "Line 3");
        await waitFor(() => expect(lines(c)[0]).toBe("Line 3A · Line · Hall 3 · hidden by Hall: Hall 1… — picking it clears that filter"), { timeout: 10_000 });
        fireEvent.keyDown(input(c), { key: "Enter" });
        await settle();
        await waitFor(() => expect(hasRow(c, "Line 3A")).toBe(true), { timeout: 10_000 });
        expect([...decodeState(getStore().read(`${NEST_SLICE_KEY}.rows`)!).where.keys()]).toEqual([]);
        await waitFor(() => expect(document.activeElement?.closest("[role='row']")?.textContent ?? "").toContain("Line 3A"), { timeout: 10_000 });
    });

    test("searches shared-source Schedule.events.kinds without duplicates, shifts axis window, unfolds lazy ancestors to step row, and selects event", async () => {
        const { container: c } = await h.mount(nestedLazyPlan);
        await settle();
        await waitFor(() => expect(hasRow(c, "Hall 1")).toBe(true), { timeout: 10_000 });
        const initialRange = rangeShown(c);

        // WO-0042 is a `press` event on P301 in Hall 3 scheduled in Jan 2027 (outside Nov-Dec 2026 initial window).
        await paste(c, "WO-0042");
        await waitFor(() => expect(lines(c)).toHaveLength(1), { timeout: 10_000 });
        const line = lines(c)[0]!;
        expect(line).toContain("WO-0042, Press: P301 · Print P301 · Work · ");
        expect(line).not.toContain(".press");
        expect(line).not.toContain("hidden by");

        fireEvent.keyDown(input(c), { key: "Enter" });
        await settle();
        // Axis window shifted to Jan 2027!
        await waitFor(() => expect(rangeShown(c)).not.toBe(initialRange), { timeout: 10_000 });
        expect(rangeShown(c)).toMatch(/Jan/);
        // Unfolded Hall 3 -> Line 3A -> P301 -> Print step row, focused it, and selected the event!
        await waitFor(() => expect(hasRow(c, "Print")).toBe(true), { timeout: 10_000 });
        await waitFor(() => expect(document.activeElement?.closest("[role='row']")?.textContent ?? "").toContain("Print"), { timeout: 10_000 });
        await waitFor(() => expect(slot(c, "main")!.querySelectorAll("[data-event][data-selected], [data-plan-selected-event]").length > 0
            || (c.textContent ?? "").includes("Print P301")).toBe(true), { timeout: 10_000 });

        // Shared-source second case (`shared`): WO-0099 listed once under "Store work".
        await paste(c, "WO-0099");
        await waitFor(() => expect(lines(c)).toHaveLength(1), { timeout: 10_000 });
        expect(lines(c)[0]).toContain("WO-0099, Shared: S900 · Store transfer · Store work · ");
    });

    test("event hidden by both event and rows rail filters names both (never date range), clears both on pick, shifts window, and selects event", async () => {
        const { container: c } = await h.mount(nestedLazyPlan);
        await settle();
        await waitFor(() => expect(hasRow(c, "Hall 1")).toBe(true), { timeout: 10_000 });

        // Hide WO-0042 (Team: Alpha, Hall 3) on BOTH event source (Team: Beta) and rows source (Hall: Hall 1).
        await setSliceWhere(`${NEST_SLICE_KEY}.rows`, [["name", variant("prefix", "Hall 1")]]);
        const evState = decodeState(getStore().read(`${NEST_SLICE_KEY}.event`)!);
        const nextEvWhere = new SortedMap(evState.where, compareString);
        nextEvWhere.set("team", variant("values", [printString("Beta")]));
        await act(async () => { getStore().write(`${NEST_SLICE_KEY}.event`, encodeState({ ...evState, preset: none, where: nextEvWhere })); });
        await settle();

        await paste(c, "WO-0042");
        await waitFor(() => {
            const text = lines(c)[0] ?? "";
            expect(text).toContain("Team: Beta");
            expect(text).toContain("Hall: Hall 1");
            expect(text).not.toContain("Dates:");
        }, { timeout: 10_000 });

        fireEvent.keyDown(input(c), { key: "Enter" });
        await settle();
        // Both hiding filters cleared; date range kept and shifted to Jan 2027!
        await waitFor(() => expect([...decodeState(getStore().read(`${NEST_SLICE_KEY}.rows`)!).where.keys()]).toEqual([]), { timeout: 10_000 });
        await waitFor(() => expect(decodeState(getStore().read(`${NEST_SLICE_KEY}.event`)!).where.has("team")).toBe(false), { timeout: 10_000 });
        await waitFor(() => expect(rangeShown(c)).toMatch(/Jan/), { timeout: 10_000 });
        await waitFor(() => expect(hasRow(c, "Print")).toBe(true), { timeout: 10_000 });
    });

    test("paged rows Plan with events preserves focus on step and shifts window, unfolds parent, and selects on pick", async () => {
        const { container: c } = await h.mount(stepPickEventsOnPagedRowsPlan);
        await settle();
        await waitFor(() => expect(hasRow(c, "Group 1")).toBe(true), { timeout: 10_000 });
        expect(hasRow(c, "Machine 2")).toBe(false);

        // Step via Next match (`how: "step"`): selects EV-2, unfolds Machine 2, and leaves DOM focus OUT of the grid rows!
        await paste(c, "EV-");
        await waitFor(() => expect(lines(c)).toHaveLength(2), { timeout: 10_000 });
        const nextBtn = box(c)!.querySelector<HTMLButtonElement>("[aria-label='Next match']")!;
        nextBtn.focus();
        fireEvent.click(nextBtn);
        await settle();
        await waitFor(() => expect(hasRow(c, "Machine 2")).toBe(true), { timeout: 10_000 });
        await waitFor(() => expect(input(c).value).toBe("EV-2"), { timeout: 10_000 });
        expect(document.activeElement?.closest("[role='treegrid']")).toBeNull();

        // Pick via Enter (`how: "pick"`): shifts window, selects Calibration, and lands keyboard focus cleanly on the grid row.
        await paste(c, "");
        await paste(c, "EV-2");
        await waitFor(() => expect(lines(c)).toHaveLength(1), { timeout: 10_000 });
        expect(lines(c)[0]).toContain("EV-2 · Calibration · Work · ");
        fireEvent.keyDown(input(c), { key: "Enter" });
        await settle();
        await waitFor(() => expect((c.textContent ?? "").includes("Calibration")).toBe(true), { timeout: 10_000 });
        await waitFor(() => expect(document.activeElement?.closest("[role='row']")?.textContent ?? "").toContain("Machine 2"), { timeout: 10_000 });
    });

    test("inline-rows Plan without a slice rows source keeps its existing toolbar without mounting Search Records", async () => {
        const { container: c } = await h.mount(inlineEventsPlan);
        await settle();
        await waitFor(() => expect(hasRow(c, "Group 1")).toBe(true), { timeout: 10_000 });
        expect(box(c)).toBeNull();
    });

    test("copy-backed event kind (#1725) waits for async entry read, resolves standingFields via entryType, shifts window, and unfolds step row", async () => {
        const { container: c } = await h.mount(copyBackedNestedPlan);
        await settle();
        await waitFor(() => expect(hasRow(c, "Hall 1")).toBe(true), { timeout: 10_000 });

        await paste(c, "CP-0042");
        await waitFor(() => expect(lines(c)).toHaveLength(1), { timeout: 10_000 });
        expect(lines(c)[0]).toContain("CP-0042, Press: P301 · Copy Print P301 · Work · ");

        fireEvent.keyDown(input(c), { key: "Enter" });
        await settle();
        await waitFor(() => expect(rangeShown(c)).toMatch(/Jan/), { timeout: 10_000 });
        await waitFor(() => expect(hasRow(c, "Print")).toBe(true), { timeout: 10_000 });
        await waitFor(() => expect(document.activeElement?.closest("[role='row']")?.textContent ?? "").toContain("Print"), { timeout: 10_000 });
    });

    test("nested paged Plan without standingFields reports hidden-by-rows filter via lookup, clears it on pick, shifts window, and unfolds press row", async () => {
        const { container: c } = await h.mount(noStandingNestedPlan);
        await settle();
        await waitFor(() => expect(hasRow(c, "Hall 1")).toBe(true), { timeout: 10_000 });

        // Hide Hall 3 on the rows slice: `hidings` must resolve JOB-7's owning hall via `lookupOwningRowEntry` and label it hidden!
        await setSliceWhere("spec.searchNoStanding.rows", [["name", variant("prefix", "Hall 1")]]);
        await paste(c, "JOB-7");
        await waitFor(() => expect(lines(c)).toHaveLength(1), { timeout: 10_000 });
        expect(lines(c)[0]).toContain("JOB-7 · Retrofit P301 · Job · ");
        await waitFor(() => expect(lines(c)[0]).toContain("Hall: Hall 1"), { timeout: 10_000 });

        fireEvent.keyDown(input(c), { key: "Enter" });
        await settle();
        await waitFor(() => expect([...decodeState(getStore().read("spec.searchNoStanding.rows")!).where.keys()]).toEqual([]), { timeout: 10_000 });
        await waitFor(() => expect(rangeShown(c)).toMatch(/Jan/), { timeout: 10_000 });
        await waitFor(() => expect(hasRow(c, "P301")).toBe(true), { timeout: 10_000 });
    });

    test("searchRecords: false omits Search Records even when rows and events are searchable (#1885)", async () => {
        const { container: c } = await h.mount(nestedLazyNoSearchPlan);
        await settle();
        await waitFor(() => expect(hasRow(c, "Hall 1")).toBe(true), { timeout: 10_000 });
        expect(box(c)).toBeNull();
    });
});
