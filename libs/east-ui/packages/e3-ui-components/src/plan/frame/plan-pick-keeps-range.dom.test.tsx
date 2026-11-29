/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Picking a group row in `<Plan>`'s Search Records keeps the period and the
 * range (#1812): four halls paged two to a window (`paging: { entries: 2 }`),
 * each holding bays, crews and seventy presses in key order — matching the
 * steps-10m lab's layout — over Week columns across Feb 23 – Jun 21, 2026.
 * Hall 12's bottom fifty presses (block 1.1) hold more steps than a view may
 * draw (> 10,000), while Hall 10's and Hall 13's top machines (blocks 0.0 and
 * 1.2) hold few.
 *
 * - Scrolling a search pick to the top of the viewport (`align: "start"`)
 *   places Hall 13 at the top, showing its own bays and crews — never Hall 12's
 *   dense presses above it — so the columns stay on Week and keep the exact
 *   range Feb 23 – Jun 21 instead of falling back to Month.
 */

import { describe, test, expect, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import {
    DateTimeType, DictType, East, StringType, StructType, decodeBeast2For, printFor, type ValueTypeOf,
} from "@elaraai/east";
import { Reactive, RecordSliceStateType, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { boundFrame, frameScrolls } from "../../sheet/frame.test-utils.js";
import { scrollStopped } from "../window-scroll.test-utils.js";
import { act, planHarness, settle, slot } from "./harness.test-utils.js";

const Machine = StructType({ name: StringType });
const Hall = StructType({ name: StringType, machines: DictType(StringType, Machine) });
const Halls = DictType(StringType, Hall);

const Step = StructType({ hall: StringType, on: StringType, start: DateTimeType, end: DateTimeType, title: StringType });
const Steps = DictType(StringType, Step);

const FIRST = new Date("2026-02-23T00:00:00Z");
const LAST = new Date("2026-06-21T00:00:00Z");
const DAY = 86_400_000;
const HOUR = 3_600_000;

const pad = (n: number, width: number) => String(n).padStart(width, "0");

/** Four halls (H10–H13), each with 10 bays, 20 crews and 70 presses — 100 machines per hall in key order (B, C, P). */
function buildHalls(): ValueTypeOf<typeof Halls> {
    const out = new Map<string, ValueTypeOf<typeof Hall>>();
    for (let h = 10; h <= 13; h++) {
        const machines = new Map<string, ValueTypeOf<typeof Machine>>();
        for (let b = 1; b <= 10; b++) machines.set(`B-${h}${pad(b, 2)}`, { name: `Bay ${h}-${pad(b, 2)}` });
        for (let c = 1; c <= 20; c++) machines.set(`C-${h}${pad(c, 2)}`, { name: `Crew ${h}-${pad(c, 2)}` });
        for (let p = 1; p <= 70; p++) machines.set(`P-${h}${pad(p, 2)}`, { name: `Press ${h}-${pad(p, 2)}` });
        out.set(`H${h}`, { name: `Hall ${h}`, machines });
    }
    return out;
}

/**
 * Steps across the window: Hall 12's bottom 50 presses (block 1.1) hold 205 steps each (10,250 > SCHEDULE_EVENT_CAP),
 * while Hall 10's and Hall 13's top bays/crews/presses (blocks 0.0 and 1.2) hold few.
 */
function buildSteps(): ValueTypeOf<typeof Steps> {
    const out = new Map<string, ValueTypeOf<typeof Step>>();
    let n = 0;
    const add = (hall: string, on: string, dayOffset: number, hourOffset: number) => {
        const start = new Date(FIRST.getTime() + dayOffset * DAY + hourOffset * HOUR);
        out.set(`S${pad(n++, 6)}`, { hall, on, start, end: new Date(start.getTime() + HOUR), title: `Step ${n}` });
    };
    // Light workload in Hall 10 and Hall 13 (blocks 0.0 and 1.2).
    for (const h of [10, 13]) {
        const hall = `H${h}`;
        for (let b = 1; b <= 10; b++) add(hall, `B-${h}${pad(b, 2)}`, b, 8);
        for (let c = 1; c <= 20; c++) add(hall, `C-${h}${pad(c, 2)}`, c, 9);
        for (let p = 1; p <= 20; p++) add(hall, `P-${h}${pad(p, 2)}`, p, 10);
    }
    // Dense workload in Hall 12's bottom 50 presses (block 1.1: indices 50..99 of window 1) — exceeds 10,000 in Week view.
    for (let p = 21; p <= 70; p++) {
        const on = `P-12${pad(p, 2)}`;
        for (let k = 0; k < 205; k++) add("H12", on, k % 112, (k % 8) + 6);
    }
    return out;
}

export const pickRangeHalls = e3.record("pick_range_halls", Halls, {
    initial: buildHalls(),
    indexes: (index) => ({ pick_range_halls_by_name: index.on(["name"]) }),
});

export const pickRangeSteps = e3.record("pick_range_steps", Steps, {
    initial: buildSteps(),
    indexes: (index) => ({
        pick_range_steps_by_time: index.interval({ from: "start", to: "end" }),
        pick_range_steps_by_hall_week: index.flatSeries({ on: ["hall"], key: "on", from: "start", to: "end", tile: "week", order: "time" }),
        pick_range_steps_by_machine_month: index.summary({ key: "on", from: "start", to: "end", tile: "month" }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = planHarness({ "plan/pick-keeps-range": { pickRangeHalls, pickRangeSteps } });

const SLICE_KEY = "plan.pick.keeps.range";

const pickRangePlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const record = $.let(Record.bind(pickRangeSteps, ["patch"]));
    const entries = $.let(Data.bindPaged(pickRangeSteps));
    const slice = $.let(Slice.bindRecords(SLICE_KEY, {
        rows: {
            source: Data.bindPaged(pickRangeHalls, { indexes: ["pick_range_halls_by_name"] }),
            label: "Halls",
            fields: { name: { label: "Hall" } },
            search: ["name"],
        },
        step: {
            source: Data.bindPaged(pickRangeSteps, {
                indexes: ["pick_range_steps_by_time", "pick_range_steps_by_hall_week", "pick_range_steps_by_machine_month"],
            }),
            label: "Steps",
            fields: { start: { label: "Dates" } },
            range: "start",
        },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: LAST }, resolution: "week", resolutions: ["day", "week", "month", "quarter"] }),
        slice: { slice },
        paging: { entries: 2 },
        series: [Plan.series.group(Hall, {
            key: "halls", title: "Halls", label: (hall) => hall.name,
            children: Plan.children("machines", [Plan.series.resources(Machine, {
                key: "machines", title: "Machines", icon: "print", label: (m) => m.name,
            })]),
        })],
        events: {
            step: Schedule.events(record, {
                name: "Step", icon: "print", title: "title", start: "start", end: "end",
                resource: { field: "on", of: "machines" },
                overlaps: "allow", locked: () => true, entries,
            }),
        },
        style: { height: "700px" },
    });
}))) };

const decodeState = decodeBeast2For(RecordSliceStateType);
const printState = printFor(RecordSliceStateType);

/** The period the columns take, as the toolbar's segment shows it pressed. */
const periodShown = (c: HTMLElement) => slot(c, "toolbar")!.querySelector('[data-toolbar-item="resolution"] [aria-checked="true"]')?.textContent ?? null;
/** The date range shown on the toolbar's navigator trigger. */
const rangeShown = (c: HTMLElement) => slot(c, "toolbar")!.querySelector('[data-time-navigation="plan"] [data-time-trigger]')?.textContent ?? null;
/** The step slice's stored state in the UI store. */
const stepState = () => {
    const raw = getStore().read(`${SLICE_KEY}.step`);
    return raw === undefined ? undefined : printState(decodeState(raw));
};
const searchInput = (c: HTMLElement) => slot(c, "toolbar")!.querySelector<HTMLInputElement>("[data-toolbar-item='seek'] [data-part='dataset-key-search'] input")!;
const searchLines = (c: HTMLElement) => {
    const list = document.getElementById(searchInput(c).getAttribute("aria-controls") ?? "");
    return list === null ? [] : [...list.querySelectorAll('[role="option"]')].map((option) => option.textContent ?? "");
};
async function typeIn(c: HTMLElement, typed: string) {
    await act(async () => { searchInput(c).focus(); fireEvent.input(searchInput(c), { target: { value: typed } }); });
    await settle();
}
/** Mounted row keys inside the main canvas, in document order. */
const mountedRows = (c: HTMLElement) => [...slot(c, "main")!.querySelectorAll<HTMLElement>("[data-plan-row]")].map((row) => row.getAttribute("data-plan-row") ?? "");

let restore: (() => void)[] = [];
let errors: MockInstance<typeof console.error>;

beforeEach(() => {
    restore = [boundFrame(700), frameScrolls()];
    errors = vi.spyOn(console, "error");
});

afterEach(() => {
    const failed = errors.mock.calls.map((call) => call.map(String).join(" "))
        .filter((line) => line.startsWith("[Plan]") || line.startsWith("Data.bindPaged"));
    errors.mockRestore();
    for (const undo of restore.reverse()) undo();
    expect(failed).toEqual([]);
});

describe("Search Records pick keeps the period and the range (#1812)", () => {
    test("picking H13 in Week view over Feb 23 – Jun 21 places Hall 13 at the top and keeps Week and the exact range instead of falling back to Month", async () => {
        const { container: c } = await h.mount(pickRangePlan);
        await waitFor(() => expect(mountedRows(c).some((key) => key.includes("B-1001"))).toBe(true), { timeout: 20_000 });
        await scrollStopped();
        await settle();

        // Opening at Hall 10: Week columns over Feb 23 – Jun 21, with bars drawn.
        expect(periodShown(c)).toBe("WEEK");
        const initialRange = rangeShown(c);
        const initialStepState = stepState();
        expect(initialRange).toBeTruthy();

        // Search H13 and pick it: Hall 13 lands at the top, Hall 12's dense presses stay above the viewport,
        // and the period and range stay unchanged.
        await typeIn(c, "H13");
        await waitFor(() => expect(searchLines(c)).toEqual(["Hall 13 · H13"]), { timeout: 10_000 });
        fireEvent.keyDown(searchInput(c), { key: "Enter" });
        await waitFor(() => expect(mountedRows(c).some((key) => key.includes("B-1301"))).toBe(true), { timeout: 20_000 });
        await scrollStopped();
        await settle();

        expect(periodShown(c)).toBe("WEEK");
        expect(rangeShown(c)).toBe(initialRange);
        expect(stepState()).toBe(initialStepState);
        // Hall 13's own bay row draws at Week, never shaded from the month summary.
        await waitFor(() => expect(slot(c, "main")!.querySelectorAll("[data-plan-row] [data-run]").length).toBeGreaterThan(0), { timeout: 20_000 });
        expect(periodShown(c)).toBe("WEEK");
    });
});
