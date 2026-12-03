/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * End-to-end filtering, Horizon totals fallback, and Search Records matrix on
 * real e3 mirroring `east-ui-e2e/plan-nested`:
 * - Nested rows (`Halls -> Lines -> Presses -> Landing -> Steps`) with
 *   `index.on` (`Hall`), `index.keys` (`Line`, `Press`), `index.nestedSeries`,
 *   and `#1830` `match` predicates pruning sibling lines and presses.
 * - Slice-backed events (`Schedule.events.kinds`) with `index.interval`
 *   (`State`, `Team`, `Capability`, `Work type`), `index.flatSeries`,
 *   `index.summary`, unfiltered `day`+`week` `index.totals`, and single-field
 *   filtered `week` `index.totals`.
 * - Verifies every filter facet visibly narrows rows or rendered event tiles,
 *   multi-value selection and single-index filter replacement work, Horizon
 *   density bars fall back cleanly from `day` to filtered `week` totals with
 *   exact per-week counts, and Search Records finds hidden events, names the
 *   hiding filter, clears it on pick, shifts the window, and selects the event.
 */

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import {
    DateTimeType, DictType, East, FloatType, NullType, OptionType, SetType, SortedMap, StringType, StructType, VariantType,
    compareFor, decodeBeast2For, encodeBeast2For, equalFor, none, printFor, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { EventStateType } from "@elaraai/east-ui";
import { Reactive, RecordSliceChoiceType, RecordSliceStateType, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import { boundFrame, frameScrolls } from "../../sheet/frame.test-utils.js";
import { act, horizonLaidOut, planHarness, settle, slot } from "./harness.test-utils.js";
import { spans, touched } from "./horizon.test-utils.js";

// ── Types mirroring `east-ui-e2e/plan-nested` ────────────────────────────────

const MatrixRowKind = VariantType({ machine: StringType, press: NullType, shared: NullType });
const MatrixOn = VariantType({ machine: StringType, press: StringType, shared: StringType });
const MatrixHallKey = VariantType({ finishing: NullType, hall: OptionType(StringType), shared: StringType });
const MatrixLineKey = VariantType({ kind: StringType, line: OptionType(StringType) });
const MatrixStep = VariantType({ work: StringType });
const MatrixStepRow = StructType({});
const MatrixLanding = StructType({ what: MatrixRowKind, steps: DictType(MatrixStep, MatrixStepRow) });
const MatrixPress = StructType({
    capacity: OptionType(FloatType),
    utilisation: DictType(DateTimeType, FloatType),
    landing: DictType(StringType, MatrixLanding),
});
const MatrixLine = StructType({
    name: OptionType(StringType),
    occupancy: DictType(DateTimeType, FloatType),
    rows: DictType(StringType, MatrixPress),
});
const MatrixHall = StructType({
    name: OptionType(StringType),
    occupancy: DictType(DateTimeType, FloatType),
    lines: DictType(MatrixLineKey, MatrixLine),
});
const MatrixRows = DictType(MatrixHallKey, MatrixHall);

const MatrixJobState = VariantType({ done: NullType, draft: NullType, planned: NullType, running: NullType });
const MatrixJobId = StructType({ order: StringType, on: MatrixOn });
const MatrixJob = StructType({
    on: MatrixOn,
    hall: MatrixHallKey,
    line: MatrixLineKey,
    holder: StringType,
    step: MatrixStep,
    state: MatrixJobState,
    worktype: OptionType(StringType),
    capability: OptionType(StringType),
    team: OptionType(StringType),
    start: DateTimeType,
    end: DateTimeType,
    lifecycle: EventStateType,
    title: StringType,
});
const MatrixJobs = DictType(MatrixJobId, MatrixJob);

const LineKeyType = StructType({ line: StringType });
const PressKeyType = StructType({ code: StringType });

const hallLines = East.function([MatrixHallKey, MatrixHall], SetType(LineKeyType), ($, _k, hall) => {
    const keys = $.let(new Set([]), SetType(LineKeyType));
    $.for(hall.lines, ($2, line) => {
        $2.match(line.name, { some: ($3, name) => { $3(keys.tryInsert({ line: name })); } });
    });
    return keys;
});

const hallPresses = East.function([MatrixHallKey, MatrixHall], SetType(PressKeyType), ($, _k, hall) => {
    const keys = $.let(new Set([]), SetType(PressKeyType));
    $.for(hall.lines, ($2, line) => {
        $2.for(line.rows, ($3, _press, code) => { $3(keys.tryInsert({ code })); });
    });
    return keys;
});

// ── Fixture dataset ──────────────────────────────────────────────────────────

const WIN_START = new Date("2026-11-16T00:00:00Z"); // Monday
const WIN_END = new Date("2026-11-30T00:00:00Z"); // Monday (+14d)
const W1_D1_START = new Date("2026-11-17T08:00:00Z");
const W1_D1_END = new Date("2026-11-17T16:00:00Z");
const W1_D2_START = new Date("2026-11-18T08:00:00Z");
const W1_D2_END = new Date("2026-11-18T16:00:00Z");
const W2_D1_START = new Date("2026-11-24T08:00:00Z");
const W2_D1_END = new Date("2026-11-24T16:00:00Z");
const W3_FAR_START = new Date("2026-12-09T08:00:00Z");
const W3_FAR_END = new Date("2026-12-09T16:00:00Z");

const FINISHING_KEY = variant("finishing", null);
const H1_KEY = variant("hall", some("H100"));
const H2_KEY = variant("hall", some("H101"));
const SHARED_KEY = variant("shared", "S1");

const L1A_KEY = variant("line", some("L001"));
const L1B_KEY = variant("line", some("L002"));
const L2A_KEY = variant("line", some("L010"));
const K1_KEY = variant("kind", "Kind 1");
const K2_KEY = variant("kind", "Kind 2");
const LS_KEY = variant("kind", "Store");

const makePress = (code: string, kind: "press" | "shared" | "machine", machineKind?: string): ValueTypeOf<typeof MatrixPress> => ({
    capacity: kind === "machine" ? none : some(12000),
    utilisation: new SortedMap([[WIN_START, 60]], compareFor(DateTimeType)),
    landing: new SortedMap([[code, {
        what: kind === "machine" ? variant("machine", machineKind!) : variant(kind, null),
        steps: new SortedMap([
            [variant("work", "Print"), {}],
            [variant("work", "Proof"), {}],
        ], compareFor(MatrixStep)),
    }]], compareFor(StringType)),
});

const matrixRows = e3.record("plan_matrix_rows", MatrixRows, {
    initial: new SortedMap<ValueTypeOf<typeof MatrixHallKey>, ValueTypeOf<typeof MatrixHall>>([
        [FINISHING_KEY, {
            name: none,
            occupancy: new SortedMap([], compareFor(DateTimeType)),
            lines: new SortedMap<ValueTypeOf<typeof MatrixLineKey>, ValueTypeOf<typeof MatrixLine>>([
                [K1_KEY, {
                    name: none,
                    occupancy: new SortedMap([], compareFor(DateTimeType)),
                    rows: new SortedMap([
                        ["M10001", makePress("M10001", "machine", "Kind 1")],
                        ["M10002", makePress("M10002", "machine", "Kind 1")],
                    ], compareFor(StringType)),
                }],
                [K2_KEY, {
                    name: none,
                    occupancy: new SortedMap([], compareFor(DateTimeType)),
                    rows: new SortedMap([
                        ["M10003", makePress("M10003", "machine", "Kind 2")],
                    ], compareFor(StringType)),
                }],
            ], compareFor(MatrixLineKey)),
        }],
        [H1_KEY, {
            name: some("H100"),
            occupancy: new SortedMap([[WIN_START, 50]], compareFor(DateTimeType)),
            lines: new SortedMap<ValueTypeOf<typeof MatrixLineKey>, ValueTypeOf<typeof MatrixLine>>([
                [L1A_KEY, {
                    name: some("L001"),
                    occupancy: new SortedMap([[WIN_START, 50]], compareFor(DateTimeType)),
                    rows: new SortedMap([
                        ["P101", makePress("P101", "press")],
                        ["P102", makePress("P102", "press")],
                    ], compareFor(StringType)),
                }],
                [L1B_KEY, {
                    name: some("L002"),
                    occupancy: new SortedMap([[WIN_START, 40]], compareFor(DateTimeType)),
                    rows: new SortedMap([
                        ["P103", makePress("P103", "press")],
                    ], compareFor(StringType)),
                }],
            ], compareFor(MatrixLineKey)),
        }],
        [H2_KEY, {
            name: some("H101"),
            occupancy: new SortedMap([[WIN_START, 70]], compareFor(DateTimeType)),
            lines: new SortedMap<ValueTypeOf<typeof MatrixLineKey>, ValueTypeOf<typeof MatrixLine>>([
                [L2A_KEY, {
                    name: some("L010"),
                    occupancy: new SortedMap([[WIN_START, 70]], compareFor(DateTimeType)),
                    rows: new SortedMap([
                        ["P201", makePress("P201", "press")],
                    ], compareFor(StringType)),
                }],
            ], compareFor(MatrixLineKey)),
        }],
        [SHARED_KEY, {
            name: none,
            occupancy: new SortedMap([[WIN_START, 20]], compareFor(DateTimeType)),
            lines: new SortedMap<ValueTypeOf<typeof MatrixLineKey>, ValueTypeOf<typeof MatrixLine>>([
                [LS_KEY, {
                    name: none,
                    occupancy: new SortedMap([[WIN_START, 20]], compareFor(DateTimeType)),
                    rows: new SortedMap([["S1", makePress("S1", "shared")]], compareFor(StringType)),
                }],
            ], compareFor(MatrixLineKey)),
        }],
    ], compareFor(MatrixHallKey)),
    indexes: (index) => ({
        plan_matrix_rows_by_name: index.on(["name"]),
        plan_matrix_rows_by_line: index.keys(hallLines),
        plan_matrix_rows_by_press: index.keys(hallPresses),
        plan_matrix_rows_in_time: index.nestedSeries({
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

type JobValue = ValueTypeOf<typeof MatrixJob>;
const JOBS_DATA: [ValueTypeOf<typeof MatrixJobId>, JobValue][] = [
    // In-window jobs on P101 (H100 -> L001 -> P101 -> Print / Proof)
    [{ order: "O-0001", on: variant("press", "P101") }, {
        on: variant("press", "P101"), hall: H1_KEY, line: L1A_KEY, holder: "P101", step: variant("work", "Print"),
        state: variant("done", null), worktype: some("Print"), capability: some("Press operator"), team: some("Day crew"),
        start: W1_D1_START, end: W1_D1_END, lifecycle: variant("actual", null), title: "Job Alpha Print",
    }],
    [{ order: "O-0002", on: variant("press", "P101") }, {
        on: variant("press", "P101"), hall: H1_KEY, line: L1A_KEY, holder: "P101", step: variant("work", "Proof"),
        state: variant("running", null), worktype: some("Proof"), capability: some("Checker"), team: some("Maintenance"),
        start: W1_D2_START, end: W1_D2_END, lifecycle: variant("in-progress", null), title: "Job Beta Proof",
    }],
    [{ order: "O-0003", on: variant("press", "P101") }, {
        on: variant("press", "P101"), hall: H1_KEY, line: L1A_KEY, holder: "P101", step: variant("work", "Print"),
        state: variant("planned", null), worktype: some("Print"), capability: none, team: some("Night crew"),
        start: W2_D1_START, end: W2_D1_END, lifecycle: variant("confirmed", null), title: "Job Gamma Planned",
    }],
    // In-window job on P201 (H101 -> L010 -> P201)
    [{ order: "O-0004", on: variant("press", "P201") }, {
        on: variant("press", "P201"), hall: H2_KEY, line: L2A_KEY, holder: "P201", step: variant("work", "Print"),
        state: variant("draft", null), worktype: some("Print"), capability: some("Press operator"), team: some("Maintenance"),
        start: W2_D1_START, end: W2_D1_END, lifecycle: variant("estimated", null), title: "Job Delta Draft",
    }],
    // Out-of-window job in December on M10002 (Finishing -> Kind 1 -> M10002) for Search Records + Horizon week 3
    [{ order: "O-0099", on: variant("machine", "M10002") }, {
        on: variant("machine", "M10002"), hall: FINISHING_KEY, line: K1_KEY, holder: "M10002", step: variant("work", "Proof"),
        state: variant("running", null), worktype: some("Proof"), capability: some("Finisher"), team: some("Dispatch"),
        start: W3_FAR_START, end: W3_FAR_END, lifecycle: variant("confirmed", null), title: "Job Omega Far",
    }],
];

const matrixJobs = e3.record("plan_matrix_jobs", MatrixJobs, {
    initial: new SortedMap<ValueTypeOf<typeof MatrixJobId>, JobValue>(JOBS_DATA, compareFor(MatrixJobId)),
    indexes: (index) => ({
        plan_matrix_jobs_by_time: index.interval({ from: "start", to: "end" }),
        plan_matrix_jobs_by_state: index.interval({ on: ["state"], from: "start", to: "end" }),
        plan_matrix_jobs_by_team: index.interval({ on: ["team"], from: "start", to: "end" }),
        plan_matrix_jobs_by_capability: index.interval({ on: ["capability"], from: "start", to: "end" }),
        plan_matrix_jobs_by_worktype: index.interval({ on: ["worktype"], from: "start", to: "end" }),
        plan_matrix_jobs_by_holder_week: index.flatSeries({
            on: ["hall", "line", "holder"], key: "on", from: "start", to: "end", tile: "week", order: "time",
        }),
        plan_matrix_jobs_by_step_week: index.summary({ on: ["step"], key: "on", from: "start", to: "end", tile: "week" }),
        plan_matrix_jobs_day_totals: index.totals({ from: "start", to: "end", tile: "day" }),
        plan_matrix_jobs_week_totals: index.totals({ from: "start", to: "end", tile: "week" }),
        plan_matrix_jobs_state_week_totals: index.totals({ on: ["state"], from: "start", to: "end", tile: "week" }),
        plan_matrix_jobs_team_week_totals: index.totals({ on: ["team"], from: "start", to: "end", tile: "week" }),
        plan_matrix_jobs_capability_week_totals: index.totals({ on: ["capability"], from: "start", to: "end", tile: "week" }),
        plan_matrix_jobs_worktype_week_totals: index.totals({ on: ["worktype"], from: "start", to: "end", tile: "week" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const SLICE_ID = "spec.plan.matrix";
const ROWS_KEY = `${SLICE_ID}.rows`;
const EVENTS_KEY = `${SLICE_ID}.event`;

const matrixPlan = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const events = $.let(Record.bind(matrixJobs));
        const entries = $.let(Data.bindPaged(matrixJobs));
        const slice = $.let(Slice.bindRecords(SLICE_ID, {
            rows: {
                source: Data.bindPaged(matrixRows, {
                    indexes: [
                        "plan_matrix_rows_by_name", "plan_matrix_rows_by_line",
                        "plan_matrix_rows_by_press", "plan_matrix_rows_in_time",
                    ],
                }),
                label: "Halls",
                fields: { name: { label: "Hall" }, line: { label: "Line" }, code: { label: "Press" } },
                search: ["name", "line", "code"],
            },
            event: {
                source: Data.bindPaged(matrixJobs, {
                    indexes: [
                        "plan_matrix_jobs_by_time", "plan_matrix_jobs_by_state", "plan_matrix_jobs_by_team",
                        "plan_matrix_jobs_by_capability", "plan_matrix_jobs_by_worktype",
                        "plan_matrix_jobs_by_holder_week", "plan_matrix_jobs_by_step_week",
                    ],
                    totals: [
                        "plan_matrix_jobs_day_totals", "plan_matrix_jobs_week_totals",
                        "plan_matrix_jobs_state_week_totals", "plan_matrix_jobs_team_week_totals",
                        "plan_matrix_jobs_capability_week_totals", "plan_matrix_jobs_worktype_week_totals",
                    ],
                }),
                label: "Jobs", range: "start",
                fields: {
                    start: { label: "Dates" }, state: { label: "State" }, team: { label: "Team" },
                    capability: { label: "Capability" }, worktype: { label: "Work type", hints: ["Print", "Proof"] },
                },
                search: ["team", "capability"],
            },
        }));
        const noKeys = $.const(new Set<string>(), SetType(StringType));
        const where = $.const(slice.sources.rows.read().where);
        const lines = $.const(where.tryGet("line").match({
            none: () => noKeys,
            some: (_$2, choice) => choice.match({
                values: (_$3, keys) => keys.toSet((_$4, key) => key.parse(StringType)), range: () => noKeys, prefix: () => noKeys,
            }),
        }));
        const presses = $.const(where.tryGet("code").match({
            none: () => noKeys,
            some: (_$2, choice) => choice.match({
                values: (_$3, keys) => keys.toSet((_$4, key) => key.parse(StringType)), range: () => noKeys, prefix: () => noKeys,
            }),
        }));
        const axis = $.let(Plan.axis({
            window: { min: WIN_START, max: WIN_END },
            resolution: "day", resolutions: ["day", "week", "month"],
        }));
        const share = { min: 0, max: 100 } as const;
        const tile = { draw: "buckets", title: "title", start: "start", end: "end", overlaps: "allow" } as const;
        return Plan({
            id: "matrix-plan",
            axis,
            slice: { slice },
            paging: { entries: 10 },
            series: [Plan.series.group(MatrixHall, {
                key: "halls", keyType: MatrixHallKey, title: "Halls",
                label: (hall, key) => key.match({
                    finishing: () => "Finishing",
                    hall: (_$2, id) => hall.name.match({ some: (_$3, n) => n, none: () => id.match({ some: (_$4, i) => i, none: () => "No hall" }) }),
                    shared: () => "Shared store",
                }),
                collapsed: false,
                summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
                children: Plan.children("lines", [Plan.series.group(MatrixLine, {
                    key: "lines", keyType: MatrixLineKey, title: "Lines",
                    label: (line, key) => key.match({
                        line: (_$2, id) => line.name.match({ some: (_$3, n) => n, none: () => id.match({ some: (_$4, i) => i, none: () => "Loose" }) }),
                        kind: (_$2, kind) => kind,
                    }),
                    collapsed: false,
                    match: (line, _key) => lines.size().equal(0n)
                        .or(() => line.name.match({ some: (_$2, name) => lines.has(name), none: () => false }))
                        .and(() => presses.size().equal(0n).or(() => line.rows.keys().isDisjointFrom(presses).not())),
                    summary: Plan.heatCells(Plan.values("occupancy", (o) => ({ value: some(o) })), share),
                    children: Plan.children("rows", [Plan.series.group(MatrixPress, {
                        key: "rows", title: "Presses", label: (_press, code) => code, collapsed: false,
                        match: (_press, code) => presses.size().equal(0n).or(() => presses.has(code)),
                        summary: Plan.heatCells(Plan.values("utilisation", (u) => ({ value: some(u) })), share),
                        children: Plan.children("landing", [Plan.series.kinds(MatrixLanding, "what", {
                            press: {
                                title: "Press", row: false,
                                children: Plan.children("steps", [Plan.series.resources(MatrixStepRow, {
                                    key: "press_steps", title: "Steps", keyType: MatrixStep,
                                    label: (_step, key) => key.match({ work: (_$2, w) => w }),
                                })]),
                            },
                            shared: {
                                title: "Shared store", row: false,
                                children: Plan.children("steps", [Plan.series.resources(MatrixStepRow, {
                                    key: "shared_steps", title: "Store steps", keyType: MatrixStep,
                                    label: (_step, key) => key.match({ work: (_$2, w) => w }),
                                })]),
                            },
                            machine: {
                                title: "Machines", row: false,
                                children: Plan.children("steps", [Plan.series.resources(MatrixStepRow, {
                                    key: "machine_steps", title: "Machine steps", keyType: MatrixStep,
                                    label: (_step, key) => key.match({ work: (_$2, w) => w }),
                                })]),
                            },
                        })]),
                    })]),
                })]),
            })],
            events: Schedule.events.kinds(events, "on", {
                press: { name: "Work", icon: "wrench", ...tile, resource: { field: "on", of: { press: "press" } }, child: { field: "step", of: "press_steps" } },
                shared: { name: "Store work", icon: "warehouse", ...tile, resource: { field: "on", of: { shared: "shared" } }, child: { field: "step", of: "shared_steps" } },
                machine: { name: "Machine work", icon: "truck", ...tile, resource: { field: "on", of: { machine: "machine" } }, child: { field: "step", of: "machine_steps" } },
            }, {
                state: "lifecycle", entries, source: "event",
                locked: () => true,
            }),
            style: { height: "fill" },
        });
    }))),
};

const h = planHarness({ "plan/matrix": { matrixRows, matrixJobs } });
const decodeState = decodeBeast2For(RecordSliceStateType);
const encodeState = encodeBeast2For(RecordSliceStateType);
const sameText = equalFor(StringType);
const strText = printFor(StringType);
const optStrText = printFor(OptionType(StringType));
const stateText = printFor(MatrixJobState);

/** Writes a slice part's `where` map directly while keeping any existing `start` range intact when `keepStart` is true. */
async function setWhere(storeKey: string, entries: [string, ValueTypeOf<RecordSliceChoiceType>][], keepStart = false) {
    await act(async () => {
        const cur = decodeState(getStore().read(storeKey)!);
        const next = new SortedMap(entries, compareFor(StringType));
        if (keepStart) {
            const start = cur.where.get("start");
            if (start !== undefined) next.set("start", start);
        }
        getStore().write(storeKey, encodeState({ ...cur, preset: none, where: next } as never));
    });
    await settle();
}

/** Visible row text labels in the Plan treegrid. */
const rowLabels = (c: HTMLElement): string[] => [...slot(c, "main")!.querySelectorAll<HTMLElement>("[role='treegrid'] [role='row']")]
    .map((el) => el.textContent ?? "");

/** Titles of every rendered event tile in the main Plan canvas, sorted. */
const renderedEvents = (c: HTMLElement): string[] => [...slot(c, "main")!.querySelectorAll<HTMLElement>("[data-event]")]
    .map((el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").split(",")[0]!.trim())
    .sort();

/** Counts carried by the rendered Horizon density bars. */
const horizonCounts = (c: HTMLElement): number[] =>
    [...c.querySelectorAll<HTMLElement>("[data-slot='horizon'] [data-brush-bars=''] > [data-brush-bar]")]
        .map((bar) => Number(bar.getAttribute("data-count")));

let restore: (() => void)[] = [];
beforeEach(() => { restore = [boundFrame(2400), frameScrolls()]; });
afterEach(() => { for (const undo of restore.reverse()) undo(); });

describe("nested Plan filtering, Horizon totals fallback, and Search Records matrix", () => {
    test("rows filters (Hall index.on, Line & Press index.keys + #1830 match) prune top-level halls and nested children cleanly", async () => {
        const { container: c } = await h.mount(matrixPlan);
        await settle();
        await waitFor(() => expect(renderedEvents(c)).toEqual(["Job Alpha Print", "Job Beta Proof", "Job Delta Draft", "Job Gamma Planned"]), { timeout: 60_000 });

        // 1. Hall exact filter (`index.on`): shows only H100 and its lines/presses.
        await setWhere(ROWS_KEY, [["name", variant("values", [optStrText(some("H100"))])]]);
        await waitFor(() => {
            const keys = rowLabels(c);
            expect(keys.some((k) => k.includes("H100"))).toBe(true);
            expect(keys.some((k) => k.includes("H101"))).toBe(false);
            expect(keys.some((k) => k.includes("Finishing") || k.includes("M10001"))).toBe(false);
        });

        // 2. Hall prefix filter (`index.on`): prefix "H10" matches both H100 and H101.
        await setWhere(ROWS_KEY, [["name", variant("prefix", "H10")]]);
        await waitFor(() => {
            const keys = rowLabels(c);
            expect(keys.some((k) => k.includes("H100"))).toBe(true);
            expect(keys.some((k) => k.includes("H101"))).toBe(true);
            expect(keys.some((k) => k.includes("M10001"))).toBe(false);
        });

        // 3. Line exact filter (`index.keys` + `#1830 match`): shows H100 + L001 (P101, P102), pruning sibling L002 (P103).
        await setWhere(ROWS_KEY, [["line", variant("values", [strText("L001")])]]);
        await waitFor(() => {
            const keys = rowLabels(c);
            expect(keys.some((k) => k.includes("L001"))).toBe(true);
            expect(keys.some((k) => k.includes("P101"))).toBe(true);
            expect(keys.some((k) => k.includes("P102"))).toBe(true);
            expect(keys.some((k) => k.includes("L002"))).toBe(false);
            expect(keys.some((k) => k.includes("P103"))).toBe(false);
            expect(keys.some((k) => k.includes("H101"))).toBe(false);
        });

        // 4. Press exact filter on a Finishing machine whose line has `name: none`: shows ONLY Finishing -> Kind 1 -> M10002.
        await setWhere(ROWS_KEY, [["code", variant("values", [strText("M10002")])]]);
        await waitFor(() => {
            const keys = rowLabels(c);
            expect(keys.some((k) => k.includes("M10002"))).toBe(true);
            expect(keys.some((k) => k.includes("M10001"))).toBe(false);
            expect(keys.some((k) => k.includes("M10003"))).toBe(false);
            expect(keys.some((k) => k.includes("Kind 1"))).toBe(true);
            expect(keys.some((k) => k.includes("Kind 2"))).toBe(false);
            expect(keys.some((k) => k.includes("H100"))).toBe(false);
        });

        // 5. Clear rows filter: restores all halls, lines, and presses.
        await setWhere(ROWS_KEY, []);
        await waitFor(() => {
            const keys = rowLabels(c);
            expect(keys.some((k) => k.includes("H100"))).toBe(true);
            expect(keys.some((k) => k.includes("H101"))).toBe(true);
            expect(keys.some((k) => k.includes("M10001"))).toBe(true);
            expect(keys.some((k) => k.includes("M10002"))).toBe(true);
        });
    }, 120_000);

    test("event filters (State, Team, Capability, Work type) narrow rendered tiles, support multi-value & replacement, and keep Horizon bars live via week totals fallback", async () => {
        horizonLaidOut()(3000);
        const { container: c } = await h.mount(matrixPlan);
        await settle();

        const winSpan = [WIN_START.getTime(), WIN_END.getTime()] as const;
        const allJobs = JOBS_DATA.map(([, job]) => job);

        // Unfiltered: all 4 in-window event tiles render, and Horizon draws day totals bars.
        await waitFor(() => expect(renderedEvents(c)).toEqual(["Job Alpha Print", "Job Beta Proof", "Job Delta Draft", "Job Gamma Planned"]), { timeout: 60_000 });
        await waitFor(() => expect(horizonCounts(c)).toEqual(touched(spans(allJobs, (j) => [j.start, j.end]), winSpan, "day")), { timeout: 30_000 });

        // Filter Team = Maintenance: only Job Beta Proof and Job Delta Draft remain; Horizon seamlessly falls back from day to team week totals!
        await setWhere(EVENTS_KEY, [["team", variant("values", [optStrText(some("Maintenance"))])]], true);
        const maintJobs = allJobs.filter((j) => j.team.type === "some" && sameText(j.team.value, "Maintenance"));
        await waitFor(() => expect(renderedEvents(c)).toEqual(["Job Beta Proof", "Job Delta Draft"]), { timeout: 30_000 });
        await waitFor(() => expect(horizonCounts(c)).toEqual(touched(spans(maintJobs, (j) => [j.start, j.end]), winSpan, "week")), { timeout: 30_000 });

        // Replace Team with multi-value State = [done, planned]: only Alpha & Gamma render, Horizon draws exact state week totals.
        await setWhere(EVENTS_KEY, [["state", variant("values", [stateText(variant("done", null)), stateText(variant("planned", null))])]], true);
        const doneOrPlanned = allJobs.filter((j) => j.state.type === "done" || j.state.type === "planned");
        await waitFor(() => expect(renderedEvents(c)).toEqual(["Job Alpha Print", "Job Gamma Planned"]), { timeout: 30_000 });
        await waitFor(() => expect(horizonCounts(c)).toEqual(touched(spans(doneOrPlanned, (j) => [j.start, j.end]), winSpan, "week")), { timeout: 30_000 });

        // Filter Capability = Unset (`none`): only Job Gamma Planned renders, Horizon draws exact capability week totals.
        await setWhere(EVENTS_KEY, [["capability", variant("values", [optStrText(none)])]], true);
        const unsetCap = allJobs.filter((j) => j.capability.type === "none");
        await waitFor(() => expect(renderedEvents(c)).toEqual(["Job Gamma Planned"]), { timeout: 30_000 });
        await waitFor(() => expect(horizonCounts(c)).toEqual(touched(spans(unsetCap, (j) => [j.start, j.end]), winSpan, "week")), { timeout: 30_000 });

        // Filter Work type = Proof: only Job Beta Proof renders in window; Horizon draws Proof week totals (Beta in W1 + Omega in W3).
        await setWhere(EVENTS_KEY, [["worktype", variant("values", [optStrText(some("Proof"))])]], true);
        const proofJobs = allJobs.filter((j) => j.worktype.type === "some" && sameText(j.worktype.value, "Proof"));
        await waitFor(() => expect(renderedEvents(c)).toEqual(["Job Beta Proof"]), { timeout: 30_000 });
        await waitFor(() => expect(horizonCounts(c)).toEqual(touched(spans(proofJobs, (j) => [j.start, j.end]), winSpan, "week")), { timeout: 30_000 });

        // Simultaneous rows (Hall = H100) + event (Team = Maintenance) filters: only H100's Maintenance job (Job Beta Proof)
        // renders on canvas, toolbar summary names both narrowings ("in these dates"), and Horizon keeps Maintenance week totals.
        await setWhere(ROWS_KEY, [["name", variant("values", [optStrText(some("H100"))])]]);
        await setWhere(EVENTS_KEY, [["team", variant("values", [optStrText(some("Maintenance"))])]], true);
        await waitFor(() => expect(renderedEvents(c)).toEqual(["Job Beta Proof"]), { timeout: 30_000 });
        await waitFor(() => expect(horizonCounts(c)).toEqual(touched(spans(maintJobs, (j) => [j.start, j.end]), winSpan, "week")), { timeout: 30_000 });
        await waitFor(() => {
            const summary = slot(c, "toolbar")!.querySelector("[data-toolbar-item='record-summary']")?.textContent ?? "";
            expect(summary).toContain("1 of 4");
            expect(summary).toContain("in these dates");
        }, { timeout: 30_000 });

        // Clear both filters: restores all 4 in-window tiles and day totals on the Horizon!
        await setWhere(ROWS_KEY, []);
        await setWhere(EVENTS_KEY, [], true);
        await waitFor(() => expect(renderedEvents(c)).toEqual(["Job Alpha Print", "Job Beta Proof", "Job Delta Draft", "Job Gamma Planned"]), { timeout: 30_000 });
        await waitFor(() => expect(horizonCounts(c)).toEqual(touched(spans(allJobs, (j) => [j.start, j.end]), winSpan, "day")), { timeout: 30_000 });
    }, 120_000);

    test("Search Records finds an event hidden by an active event filter in another week, names the hiding filter, clears it on pick, shifts window, and selects the event", async () => {
        horizonLaidOut()(3000);
        const { container: c } = await h.mount(matrixPlan);
        await settle();
        await waitFor(() => expect(renderedEvents(c)).toEqual(["Job Alpha Print", "Job Beta Proof", "Job Delta Draft", "Job Gamma Planned"]), { timeout: 60_000 });

        // Filter Team = Day crew, which hides O-0099 (Team = Dispatch, Dec 9 on M10002).
        await setWhere(EVENTS_KEY, [["team", variant("values", [optStrText(some("Day crew"))])]], true);
        await waitFor(() => expect(renderedEvents(c)).toEqual(["Job Alpha Print"]), { timeout: 30_000 });

        // Open Search Records and search for "O-0099".
        const toolbar = slot(c, "toolbar")!;
        const searchInput = toolbar.querySelector<HTMLInputElement>("[data-toolbar-item='seek'] [data-part='dataset-key-search'] input");
        expect(searchInput).not.toBeNull();
        await act(async () => {
            searchInput!.focus();
            fireEvent.input(searchInput!, { target: { value: "O-0099" } });
        });
        await settle();

        // Wait for the hidden match option naming the hiding filter ("Team").
        const optionText = await waitFor(() => {
            const list = document.getElementById(searchInput!.getAttribute("aria-controls") ?? "");
            const opts = list === null ? [] : [...list.querySelectorAll<HTMLElement>("[role='option']")].map((el) => el.textContent ?? "");
            const found = opts.find((text) => text.includes("O-0099"));
            expect(found).toBeDefined();
            return found!;
        }, { timeout: 30_000 });
        expect(optionText).toContain("Team");

        // Pick O-0099: clears the Team filter, shifts the window to Dec 9, renders and selects Job Omega Far.
        await act(async () => { fireEvent.keyDown(searchInput!, { key: "Enter" }); });
        await settle();

        await waitFor(() => expect(renderedEvents(c)).toContain("Job Omega Far"), { timeout: 30_000 });
        await waitFor(() => {
            const selected = slot(c, "main")!.querySelector("[data-event][data-selected], [data-plan-selected-event]");
            expect(selected?.getAttribute("aria-label") ?? selected?.textContent ?? "").toContain("Job Omega Far");
        }, { timeout: 30_000 });
        // Confirm Team filter was cleared and Horizon returned to unfiltered day bars over the full dataset.
        expect(decodeState(getStore().read(EVENTS_KEY)!).where.has("team")).toBe(false);
        const allJobs = JOBS_DATA.map(([, job]) => job);
        const winSpan = [WIN_START.getTime(), WIN_END.getTime()] as const;
        await waitFor(() => expect(horizonCounts(c)).toEqual(touched(spans(allJobs, (j) => [j.start, j.end]), winSpan, "day")), { timeout: 30_000 });
    }, 120_000);
});
