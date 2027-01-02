/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A Plan's colourings that read more than the event's row (east-workspace#2172),
 * over a print works on e3 itself: one by an hour the page holds (`State.bind`),
 * one by the tone of the job's order, which another record holds, and one by
 * the job's own stock. Each over the jobs read the three ways a Plan reads a
 * kind: whole; a window at a time, over presses read whole; and a cell at a
 * time, over presses read a page at a time.
 *
 * - A move of what a colouring reads colours every event again with no gesture
 *   made, saved and unsaved, on the rows and in the Backlog, however the jobs
 *   are read, and after a fling back to rows left before it moved.
 * - An order in flight leaves the jobs drawn, and the footer says nothing of
 *   it; they take their colours once it lands. One that cannot be read is said
 *   on the footer in the jobs' noun, and Retry reads it again.
 * - What is placed is what it was: a colouring of the row alone places each
 *   block once, as it is brought, and a move of the page that no colouring
 *   reads places none. One that colours no event anew draws no row again, and
 *   one that colours a few draws theirs — theirs alone over presses read a
 *   page at a time.
 *
 * And one by the job's stock whose values the app does not name, read off an
 * index of the record: chosen from None, the stacked bars' legend is on the
 * colours' strip from then on, and there alone, while the index is read and
 * where it cannot be.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { ArrayType, DateTimeType, DictType, East, IntegerType, OptionType, StringType, StructType, encodeBeast2For, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, Slice, State, UIComponentType } from "@elaraai/east-ui/internal";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Color, Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import type { TreePath } from "@elaraai/e3-types";
import type { Example } from "../../e3-web-mount.test-utils.js";
import type { E3Request } from "../../e3-web.test-utils.js";
import { colorLegend, turnOn } from "../../shared/color/color-by.test-utils.js";
import { typeInInspector } from "../../shared/func/optimise-cases.test-utils.js";
import { PLAN_GEOMETRY } from "../geometry.js";
import { setBlockPlacedProbe } from "../root/events.js";
import { setBodyRowRenderProbe } from "../rows/BodyRow.js";
import { emulateWindowScroll, scrollStopped } from "../window-scroll.test-utils.js";
import { act, el, elementKey, planHarness, settle, slot } from "./harness.test-utils.js";

// ── The records ──────────────────────────────────────────────────────────────

const Press = StructType({ name: StringType, hall: StringType });
const pressKey = (n: number) => `P-${String(n).padStart(3, "0")}`;
const jobKey = (n: number) => `J-${String(n).padStart(3, "0")}`;
/** How many presses the works runs: three blocks of fifty, the last short. */
const PRESSES = 120;
export const readsPresses = e3.record("reads_presses", DictType(StringType, Press), {
    initial: new Map(Array.from({ length: PRESSES }, (_x, i) => [pressKey(i + 1), { name: `Press ${i + 1}`, hall: "Hall 1" }])),
});

const Job = StructType({ title: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType), press: OptionType(StringType), order: StringType, stock: StringType, note: StringType });
type JobValue = ValueTypeOf<typeof Job>;
/** A day and an hour of October 2026, in UTC: Monday is the 5th. */
const october = (day: number, hour = 0): Date => new Date(Date.UTC(2026, 9, day, hour));
/** The job on a press: from 08:00 on an odd press and 10:00 on an even one — but for the third, 14:00 — for its own order. */
const jobOn = (n: number): JobValue => {
    const day = 5 + (n % 5), from = n === 3 ? 14 : n % 2 === 1 ? 8 : 10;
    return { title: `Job ${n}`, start: some(october(day, from)), end: some(october(day, from + 4)), press: some(pressKey(n)), order: n % 2 === 1 ? "O-1" : "O-2", stock: n % 2 === 1 ? "Coated" : "Board", note: "" };
};
export const readsJobs = e3.record("reads_jobs", DictType(StringType, Job), {
    initial: new Map([
        ...Array.from({ length: PRESSES }, (_x, i): [string, JobValue] => [jobKey(i + 1), jobOn(i + 1)]),
        ["W-1", { title: "Waiting", start: none, end: none, press: none, order: "O-1", stock: "Coated", note: "" }],
    ]),
    indexes: (index) => ({
        reads_jobs_by_time: index.interval({ from: "start", to: "end" }),
        reads_jobs_by_press_week: index.flatSeries({ key: "press", from: "start", to: "end", tile: "week" }),
        reads_jobs_by_press_month: index.summary({ key: "press", from: "start", to: "end", tile: "month" }),
        reads_jobs_by_stock: index.on(["stock"]),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** What a job is printed for. */
const Order = StructType({ tone: StringType });
export const readsOrders = e3.record("reads_orders", DictType(StringType, Order), {
    initial: new Map([["O-1", { tone: "Rush" }], ["O-2", { tone: "Standard" }]]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = planHarness({ "plan/color-reads": { readsPresses, readsJobs, readsOrders } });

// ── The Plan ─────────────────────────────────────────────────────────────────

/** The hour the page holds, and a count no colouring reads. */
const HOUR_KEY = "plan-color-reads-hour", OTHER_KEY = "plan-color-reads-other";
/** How the jobs are read: whole; a window at a time over presses read whole; a cell at a time over presses read a page at a time. */
const READ = ["whole", "windows", "cells"] as const;
type HowRead = (typeof READ)[number];
/** What the jobs are coloured by: the page's hour, their order's tone, or their own stock. */
type By = "time" | "tone" | "stock";

/** The works' Plan over the fortnight of Monday 5 October 2026, its jobs read one way and coloured one way. */
const plan = (how: HowRead, by: By): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(readsJobs)), hour = $.let(State.bind([IntegerType], HOUR_KEY, 9n)), orders = $.let(Data.bindPaged(readsOrders));
        const indexes = how === "cells" ? ["reads_jobs_by_time", "reads_jobs_by_press_week", "reads_jobs_by_press_month"] as const : ["reads_jobs_by_time"] as const;
        const slice = how === "whole" ? undefined : $.let(Slice.bindRecords(`plan-color-reads-${how}`, { job: { source: Data.bindPaged(readsJobs, { indexes }), fields: { start: { label: "Dates" } }, range: "start" } }));
        const entries = how === "whole" ? undefined : $.let(Data.bindPaged(readsJobs));
        const colors = {
            // A job in the Backlog counts from 10:00.
            time: Color.category(Job, (job) => job.start.match({ none: () => 10n, some: (_$2, at) => at.getHour() }).less(hour.read()).ifElse(() => "Early", () => "Late"),
                { label: "Time", values: ["Early", "Late"] }),
            // An order in flight, or one the record does not hold, gives no tone.
            tone: Color.category(Job, (job) => orders.page(0n, 200n).match({
                none: () => East.value(none, OptionType(StringType)),
                some: (_$2, held) => held.tryGet(job.order).match({ none: () => East.value(none, OptionType(StringType)), some: (_$3, order) => East.value(some(order.tone), OptionType(StringType)) }),
            }), { label: "Tone", values: ["Rush", "Standard"] }),
            stock: Color.category(Job, "stock", { label: "Stock", values: ["Coated", "Board"] }),
        };
        return Plan({
            id: "color-reads", inspector: true, library: [Plan.library.backlog()], ...(slice === undefined ? {} : { slice: { slice } }),
            axis: Plan.axis({ window: { min: october(5), max: october(19) }, resolution: "day", resolutions: ["day", "week"], now: october(14, 9) }),
            data: how === "cells" ? $.let(Data.bindPaged(readsPresses)) : $.let(Data.bind(readsPresses)).read(),
            series: [Plan.series.resources(Press, { key: "presses", title: "Presses", icon: "print", label: (row) => row.name, sub: (row) => some(row.hall) })],
            events: { job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" },
                backlog: { duration: () => variant("hours", 4.0) }, fields: { note: Schedule.field.text({ label: "Note" }) },
                ...(entries === undefined ? {} : { entries }), color: { [by]: colors[by] },
            }) },
            initialColor: by,
        });
    }))),
});

// ── What it draws ────────────────────────────────────────────────────────────

const bar = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(el("data-run", "job", key));
const card = (c: HTMLElement, key: string) => slot(c, "start")!.querySelector<HTMLElement>(`[data-library-item=${JSON.stringify(elementKey("job", key))}]`);
/** An event's colour, as the page paints it, by its entry in the legend; `null` where it has none. */
const colorOf = (c: HTMLElement, node: HTMLElement | null): string | null => {
    const hue = node!.style.getPropertyValue("--item-hue");
    const entry = [...slot(c, "footer")!.querySelectorAll<HTMLElement>("[data-color-entry]")].find((one) => one.innerHTML.includes(hue));
    return hue === "" || node!.getAttribute("data-item-color") === "unset" ? null : entry!.textContent;
};
/** The colours of the jobs on the first three presses — the second unsaved, once edited — and of the one in the Backlog. */
const seen = (c: HTMLElement) => [...["J-001", "J-002", "J-003"].map((key) => colorOf(c, bar(c, key))), colorOf(c, card(c, "W-1"))];
const footer = (c: HTMLElement) => slot(c, "footer")!.textContent ?? "";
/** Moves a number the page holds. */
async function write(key: string, value: bigint): Promise<void> {
    await act(async () => { getStore().write(key, encodeBeast2For(IntegerType)(value)); });
    await settle();
}
/** Another planner gives an order another tone. */
async function retone(order: string, tone: string): Promise<void> {
    await h.commit(readsOrders, new Map(await h.read(readsOrders)).set(order, { tone }));
    await settle();
}
const ORDERS = (readsOrders.path as TreePath).map((step) => step.value).join(".");

let boards = 0;
/** A Plan mounted, its choices and its drafts its own. */
async function open(how: HowRead, by: By): Promise<HTMLElement> {
    const { container } = await h.mount(plan(how, by), { storageKey: `plan-color-reads-${boards++}`, drag: true });
    await settle();
    await waitFor(() => expect(bar(container, "J-003")).not.toBeNull());
    return container;
}
/** The job on the second press edited, and not saved. */
async function edit(c: HTMLElement): Promise<void> {
    await typeInInspector(c, bar(c, "J-002"), "note", "Folded");
    expect(bar(c, "J-002")!.hasAttribute("data-draft")).toBe(true);
}

/** The blocks placed, the rows drawn again and what is asked of e3 while something is done. */
async function countedOver(does: () => Promise<void>): Promise<{ readonly placed: number; readonly rows: readonly string[]; readonly asked: number }> {
    const placed = vi.fn(), rows = new Set<string>();
    const requests = () => h.requests().filter((request) => request.kind !== "status").length;
    const before = requests();
    setBlockPlacedProbe(placed);
    setBodyRowRenderProbe((key) => { rows.add(key); });
    try { await does(); await settle(); } finally { setBlockPlacedProbe(undefined); setBodyRowRenderProbe(undefined); }
    return { placed: placed.mock.calls.length, rows: [...rows].map((key) => /P-\d+/.exec(key)?.[0] ?? key).sort(), asked: requests() - before };
}

afterEach(async () => {
    vi.restoreAllMocks();
    await write(HOUR_KEY, 9n);
    await write(OTHER_KEY, 0n);
});

/** What the stacked bars are split by. */
const PAPERS = [{ key: "coated", label: "Coated", color: "accent.pink" }, { key: "board", label: "Board", color: "accent.teal" }] as const;
/** Whether the first row of the Plan's stacked bars has a legend, which the page may turn off: 1 while it has. */
const LEGEND_KEY = "plan-color-reads-legend";
/** A Plan of stacked bars over the presses, whose jobs a colouring may be chosen for: by their stock, its values read off the record's index. */
const withBars: Example = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(readsJobs)), entries = $.let(Data.bindPaged(readsJobs)), legend = $.let(State.bind([IntegerType], LEGEND_KEY, 1n));
        const slice = $.let(Slice.bindRecords("plan-color-reads-bars", {
            job: { source: Data.bindPaged(readsJobs, { indexes: ["reads_jobs_by_time", "reads_jobs_by_stock"] }), fields: { start: { label: "Dates" } }, range: "start" },
        }));
        const paper = $.const([{ at: Plan.at.time(october(6)), values: new Map([["coated", 40.0], ["board", 20.0]]), label: none }], ArrayType(Plan.Types.BarCell));
        return Plan({
            id: "color-reads-bars", slice: { slice },
            axis: Plan.axis({ window: { min: october(5), max: october(19) }, resolution: "day", now: october(14, 9) }),
            data: $.let(Data.bind(readsPresses)).read(),
            series: [Plan.series.resources(Press, { key: "presses", title: "Presses", icon: "print", label: (row) => row.name })],
            events: { job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" }, entries,
                color: { stock: Color.category(Job, "stock", { label: "Stock" }) },
            }) },
            rows: [
                Plan.heat({ key: "paper", label: "Paper", cells: Plan.barCells(paper, { stages: PAPERS, max: 100.0, legendTitle: "Paper in hand", legend: legend.read().equals(1n) }) }),
                Plan.heat({ key: "spare", label: "Spare paper", cells: Plan.barCells(paper, { stages: PAPERS, max: 100.0, legend: false }) }),
            ],
        });
    }))),
};

describe("the stacked bars' legend while the values of a colouring chosen from None are read", () => {
    const byStock = (request: E3Request) => request.query.get("index") === "reads_jobs_by_stock";
    /** How many stages are named at the canvas's foot, and on the colours' strip; and the first slice's colour. */
    const named = (c: HTMLElement) => [slot(c, "main")!.querySelectorAll("[data-plan-bar-stage]").length, colorLegend(c)?.querySelectorAll("[data-plan-bar-stage]").length ?? 0];
    const slice = (c: HTMLElement) => slot(c, "main")!.querySelector<HTMLElement>("[data-bar-stage]")!.style.getPropertyValue("--bar-slice-bg");
    const openBars = async () => {
        const { container: c } = await h.mount(withBars, { storageKey: `plan-color-reads-${boards++}`, drag: true });
        await settle();
        await waitFor(() => expect(bar(c, "J-003")).not.toBeNull());
        expect([named(c), slice(c)]).toEqual([[2, 0], expect.stringContaining("pink")]);
        return c;
    };

    test("is on the strip alone from the choice on, the bars in the app's colours until the values land", async () => {
        const c = await openBars();
        const reading = h.e3.hold(byStock);
        await turnOn(c, "stock");
        await settle();
        expect([named(c), slice(c), colorLegend(c)!.textContent]).toEqual([[0, 2], expect.stringContaining("pink"), "StockPaper in handCoatedBoard"]);
        await act(async () => { reading.release(); });
        await waitFor(() => expect(slice(c)).toContain("heat"));
        expect(named(c)).toEqual([0, 2]);
        await turnOn(c, undefined);
        expect([named(c), slice(c)]).toEqual([[2, 0], expect.stringContaining("pink")]);
    });

    test("a name held stays so as its legend goes to the strip and back, and is let go once no legend is left to list it", async () => {
        const c = await openBars();
        const dimmed = () => slot(c, "main")!.querySelectorAll("[data-bar-stage][data-dim]").length;
        const coated = () => c.querySelector<HTMLElement>('[data-plan-bar-stage="coated"]')!;
        await act(async () => { fireEvent.click(coated()); });
        expect([dimmed(), coated().getAttribute("aria-pressed")]).toEqual([2, "true"]);
        await turnOn(c, "stock");
        await waitFor(() => expect(slice(c)).toContain("heat"));
        expect([named(c), dimmed(), coated().getAttribute("aria-pressed")]).toEqual([[0, 2], 2, "true"]);
        await turnOn(c, undefined);
        expect([named(c), dimmed(), coated().getAttribute("aria-pressed")]).toEqual([[2, 0], 2, "true"]);
        await write(LEGEND_KEY, 0n);
        expect([named(c), dimmed()]).toEqual([[0, 0], 0]);
        await write(LEGEND_KEY, 1n);
        expect([named(c), dimmed()]).toEqual([[2, 0], 0]);
    });

    test("and where they cannot be read, still", async () => {
        const c = await openBars();
        const stop = h.e3.fail(byStock, { status: 500, type: "internal", message: "the store is down" });
        await turnOn(c, "stock");
        await waitFor(() => expect(colorLegend(c)!.querySelector("[data-failed]")).not.toBeNull(), { timeout: 10_000 });
        expect([named(c), slice(c)]).toEqual([[0, 2], expect.stringContaining("pink")]);
        stop();
    });
});

describe.each(READ)("what a colouring reads beside the row moves, the jobs read %s", (how) => {
    test("the page's hour: every job takes its colour again, saved and unsaved, on the rows and in the Backlog", async () => {
        const c = await open(how, "time");
        await edit(c);
        expect(seen(c)).toEqual(["Early", "Late", "Late", "Late"]);
        await write(HOUR_KEY, 11n);
        expect(seen(c)).toEqual(["Early", "Early", "Late", "Early"]);
        await write(HOUR_KEY, 8n);
        expect(seen(c)).toEqual(["Late", "Late", "Late", "Late"]);
    });

    test("another record: a tone another planner gives an order is on its jobs, saved and unsaved", async () => {
        const c = await open(how, "tone");
        await edit(c);
        expect(seen(c)).toEqual(["Rush", "Standard", "Rush", "Rush"]);
        await retone("O-2", "Rush");
        await waitFor(() => expect(seen(c)).toEqual(["Rush", "Rush", "Rush", "Rush"]));
        await retone("O-1", "Standard");
        await waitFor(() => expect(seen(c)).toEqual(["Standard", "Rush", "Standard", "Standard"]));
    });

    test("another record on its way: the jobs are drawn and the footer says no failure; they take their colours once it lands", async () => {
        const reading = h.e3.hold((request) => request.dataset === ORDERS && request.kind !== "status");
        const c = await open(how, "tone");
        expect([seen(c), footer(c).includes("Couldn't read")]).toEqual([[null, null, null, null], false]);
        await act(async () => { reading.release(); });
        await settle();
        await waitFor(() => expect(seen(c)).toEqual(["Rush", "Standard", "Rush", "Rush"]));
        expect(footer(c)).not.toContain("Couldn't read");
    });

    test("another record that cannot be read: the footer says the jobs could not be, with Retry, which reads it again", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const stop = h.e3.fail((request) => request.dataset === ORDERS && request.kind !== "status", { status: 500, type: "internal", message: "the store is down" });
        const { container: c } = await h.mount(plan(how, "tone"), { storageKey: `plan-color-reads-${boards++}`, drag: true });
        await settle();
        await waitFor(() => expect(footer(c)).toContain("Couldn't read print job events"), { timeout: 10_000 });
        stop();
        // Past the gap a read alone waits before it asks again what failed.
        const now = Date.now.bind(Date);
        vi.spyOn(Date, "now").mockImplementation(() => now() + 3_000);
        await act(async () => { fireEvent.click(within(slot(c, "footer")!).getByRole("button", { name: /Retry/ })); });
        await settle();
        await waitFor(() => expect(bar(c, "J-003")).not.toBeNull(), { timeout: 10_000 });
        await waitFor(() => expect(seen(c)).toEqual(["Rush", "Standard", "Rush", "Rush"]));
        expect(footer(c)).not.toContain("Couldn't read");
    });
});

describe("what is placed again", () => {
    test.each(["windows", "cells"] as const)("the jobs read %s: a colouring of the row alone places each block once — a move of the page, and of an hour no colouring of the board's reads, place none", async (how) => {
        let c!: HTMLElement;
        const opened = await countedOver(async () => { c = await open(how, "stock"); });
        expect(opened.placed).toBe(1);
        expect(await countedOver(async () => { await write(HOUR_KEY, 11n); await write(OTHER_KEY, 1n); })).toEqual({ placed: 0, rows: [], asked: 0 });
        expect(seen(c)).toEqual(["Coated", "Board", "Coated", "Coated"]);
    });

    test.each(["windows", "cells"] as const)("the jobs read %s, coloured by the page's hour: what the page moves beside it places none; an hour that colours no job anew draws no row again; one that colours one draws its row alone", async (how) => {
        const c = await open(how, "time");
        expect((await countedOver(() => write(OTHER_KEY, 1n)))).toEqual({ placed: 0, rows: [], asked: 0 });
        await write(HOUR_KEY, 11n);
        const same = await countedOver(() => write(HOUR_KEY, 12n));
        expect([same.placed > 0, same.rows, same.asked]).toEqual([true, [], 0]);
        const one = await countedOver(() => write(HOUR_KEY, 15n));
        expect(seen(c)).toEqual(["Early", "Early", "Early", "Early"]);
        // Over presses read whole an event that moves draws every row again, as one deleted does.
        await act(async () => { fireEvent.click(bar(c, "J-002")!); });
        await settle();
        const deleted = await countedOver(async () => { await act(async () => { fireEvent.keyDown(bar(c, "J-002")!, { key: "Delete" }); }); });
        expect(bar(c, "J-002")).toBeNull();
        expect([one.placed > 0, one.asked, one.rows]).toEqual([true, 0, how === "cells" ? ["P-003"] : deleted.rows]);
        expect(deleted.rows.length).toBe(how === "cells" ? 1 : PRESSES);
    });
});

/** Scrolls the page to a press's row, and lets what the stop asks settle. */
async function scrollTo(n: number): Promise<void> {
    act(() => { window.scrollTo({ top: (n - 1) * PLAN_GEOMETRY.default.rowStacked }); });
    await scrollStopped();
    await settle();
}

describe("a fling to rows further down, and back to the rows left", () => {
    let restore: () => void;
    beforeEach(() => { restore = emulateWindowScroll(); });
    afterEach(() => { restore(); });

    test("their jobs, kept while they were out of view, have the colours the page moved to meanwhile", async () => {
        const c = await open("cells", "time");
        expect(seen(c).slice(0, 3)).toEqual(["Early", "Late", "Late"]);
        await scrollTo(106);
        await waitFor(() => expect(bar(c, "J-110")).not.toBeNull(), { timeout: 10_000 });
        expect([bar(c, "J-002"), colorOf(c, bar(c, "J-110"))]).toEqual([null, "Late"]);
        await write(HOUR_KEY, 11n);
        expect(colorOf(c, bar(c, "J-110"))).toBe("Early");
        await scrollTo(1);
        await waitFor(() => expect(bar(c, "J-002")).not.toBeNull(), { timeout: 10_000 });
        expect(seen(c).slice(0, 3)).toEqual(["Early", "Early", "Late"]);
    });

    test("coloured by the row alone, each block is placed once, as it is brought: none on the way back, and an edit's own block alone", async () => {
        const c = await open("cells", "stock");
        const down = await countedOver(async () => {
            await scrollTo(106);
            await waitFor(() => expect(bar(c, "J-110")).not.toBeNull(), { timeout: 10_000 });
        });
        expect(down.placed).toBe(1);
        const back = await countedOver(async () => {
            await scrollTo(1);
            await waitFor(() => expect(bar(c, "J-002")).not.toBeNull(), { timeout: 10_000 });
        });
        expect(back.placed).toBe(0);
        expect((await countedOver(() => edit(c))).placed).toBe(1);
        expect(seen(c)).toEqual(["Coated", "Board", "Coated", "Coated"]);
    });
});
