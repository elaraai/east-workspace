/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Plan>` reading its events a cell at a time (#1039), over the windows
 * example's records on e3 itself (`planWindows`): the 2,000 presses paged, and
 * the jobs on them read through their series index — a cell is the jobs of a
 * block of fifty presses over one level's run of tiles, a range a press
 * (#1433) — and, zoomed out past what the Plan
 * draws, shaded from their summary index. What each request asked is read
 * from the harness's request log; another planner's write is a real commit.
 * What it draws is held to a Plan over the presses read whole, whose jobs —
 * the events of a kind over rows read whole — are read over the window:
 * whole, or through their interval index alone.
 *
 * - The cells of the rows in view are read in two requests: every cell's
 *   searches in one, which counts its entries before one is read, then the
 *   entries of the cells it does not hold in one more. The bars are those a
 *   Plan reading the jobs whole draws, and the interval index serves the
 *   rail's count, its range's bounds and the backlog — never a window of jobs.
 *   No search asks for the jobs on no press: over paged rows a Plan draws no
 *   Unassigned row (#1541), so it reads none of them (#1710).
 * - A pan within the tiles held reads nothing, and one into a new week reads
 *   that week alone, a range a press; a zoom reads only the tiles it does not
 *   hold, at each level whose run it grows; a scroll into presses further
 *   down reads their blocks' cells and the next block's, the way it went
 *   (#1797); back up to the presses it left it reads nothing, their cells
 *   kept — the most recently wanted, while they fit: past that the least
 *   recently wanted are read again, taken from the read that brought them
 *   while the paging holds it, e3 asked nothing.
 * - A Save reads the cells in view again at the revision it committed.
 * - A link's end the cells do not hold is read by its key, so the link finds
 *   its row; a backlog job a draft schedules draws where it is dropped.
 * - Past the budget, with no summary that shades the day, the columns take
 *   the month by themselves, the range as it is, and nothing is said (#1799):
 *   each press's share of each month booked draws, from the summary.
 * - A press selected while no read holds its cells — before its first read
 *   lands, or scrolled out of the blocks read — shows its figures in the
 *   inspector as placeholders, never 0, until one does.
 * - A kind hidden in the Series tab, read by its cells, is in no figure — the
 *   footer's, the pane's, a row's — none of its cells is read, and nothing
 *   says so. The presses hidden there take their rows off the paged canvas,
 *   though the events' new revision reads its window again (#1712).
 * - A series and a summary index led by a field the rail chooses read its
 *   cells exactly: the field is asked of no event, and past the budget the
 *   summary it leads shades (#1432).
 */

import { describe, test, expect, beforeEach, afterEach, onTestFinished, vi, type MockInstance } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { East, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { layOut } from "@elaraai/east-ui-components/testing";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-windows";
import { PrintPress, type PrintJob } from "@elaraai/e3-ui/examples/plan/plan-events";
import type { TreePath } from "@elaraai/e3-types";
import type { E3Request } from "../../e3-web.test-utils.js";
import { setPagedRuntimeProbe } from "../../platform/paged-runtime.js";
import { PLAN_GEOMETRY } from "../geometry.js";
import { rowKeyOf } from "../model.js";
import { carry } from "../plan-move.test-utils.js";
import { emulateWindowScroll } from "../window-scroll.test-utils.js";
import { act, el, elementKey, entry, planHarness, ribbonWidth, rowAt, settle, slot, tabs, toggleSeries } from "./harness.test-utils.js";
import { evaluatesAgain } from "../../e3-web-mount.test-utils.js";
import { editedThroughReload, redrawnThroughReload, savedThroughReload } from "../../shared/save-held.test-utils.js";
import { keptName } from "@elaraai/east-ui-components/internal";

const h = planHarness({ "plan/plan-windows": ex });
evaluatesAgain();

type Job = ValueTypeOf<typeof PrintJob>;

const FIRST = new Date("2026-10-05T00:00:00Z");
const TWO_WEEKS = new Date("2026-10-19T00:00:00Z");
const NOW = new Date("2026-10-14T09:00:00Z");
const HOUR = 3_600_000;

// ── The records, and what the Plan asks e3 of them ───────────────────────────

/** A dataset's path as e3's requests name it: its fields, joined by dots. */
const pathText = (path: TreePath) => path.map((step) => step.value).join(".");
/** The jobs' record, as e3's requests name it. */
const JOBS = pathText(ex.planWindowJobs.path as TreePath);
/** The jobs' series index, their summary and their interval index. */
const SERIES = ex.planWindowJobs.indexes.plan_window_jobs_by_press_week;
const SUMMARY = ex.planWindowJobs.indexes.plan_window_jobs_by_press_month;
const BY_TIME = ex.planWindowJobs.indexes.plan_window_jobs_by_time;

/** An index of a record, as a request names it: its name, and its record's path. */
type RecordIndex = { readonly name: string; readonly record: { readonly path: unknown } };

/** Whether a request reads a record through one of its indexes. */
const through = (index: RecordIndex) => (request: E3Request) =>
    request.dataset === pathText(index.record.path as TreePath) && (request.query.get("index") ?? undefined) === index.name;

/**
 * What one of a record's indexes was asked, from its `since`-th request on:
 * each request's kind — a batch of searches as `find`, its size after it.
 */
const askedOf = (index: RecordIndex, since = 0) => h.requests().filter(through(index)).slice(since)
    .map((request) => (request.kind === "find" ? `find ${request.searches.length}` : request.kind));

/** How many of a level's cells' searches the canvas asks for each block of fifty presses: a range a press, and none for the jobs on no press. */
const BLOCK = 50;
/** The levels a week series index files at, a run each (#1433): the week, the month, the quarter and the year. */
const LEVELS = 4;

/** The jobs as e3 holds them now, read as another planner would. */
const readJobs = async () => (await h.read(ex.planWindowJobs)) as ReadonlyMap<string, Job>;

/** What is logged as an error: the Plan's and the paged runtime's say what failed to read. */
let errors: MockInstance<typeof console.error>;

beforeEach(() => {
    errors = vi.spyOn(console, "error");
});
afterEach(() => {
    // Nothing failed to read, not even for a moment: no window, no search, no cell.
    const failed = errors.mock.calls.map((call) => call.map(String).join(" "))
        .filter((line) => line.startsWith("[Plan]") || line.startsWith("Data.bindPaged"));
    errors.mockRestore();
    expect(failed).toEqual([]);
});

// ── The Plans ────────────────────────────────────────────────────────────────

/**
 * The windows example's Plan (`planWindows`), unbounded — jsdom lays nothing
 * out, so a bounded canvas would mount no row: its jobs read a cell at a time
 * through the series index its `job` source lists beside the interval index,
 * and shaded from their summary zoomed out.
 */
const seriesPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const pressPages = $.const(Data.bindPaged(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const jobEntries = $.const(Data.bindPaged(ex.planWindowJobs));
    const slice = $.const(Slice.bindRecords("plan.series.dom", {
        job: {
            source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time", "plan_window_jobs_by_press_week", "plan_window_jobs_by_press_month"] }),
            fields: { start: { label: "Dates" } }, range: "start",
        },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        inspector: true, slice: { slice },
        // The presses are the canvas's rows, paged (#1541).
        data: pressPages,
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state", quantity: { field: "sheets", unit: "sheets" },
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                entries: jobEntries,
            }),
        },
        library: [Plan.library.backlog()],
    });
}))) };

/**
 * The series Plan over the jobs whose series and summary indexes the stock
 * leads (`planStockJobs`), the coated stock chosen (#1432): its cells and its
 * totals hold the coated jobs alone.
 */
const stockPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const pressPages = $.const(Data.bindPaged(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planStockJobs, ["patch"]));
    const jobEntries = $.const(Data.bindPaged(ex.planStockJobs));
    const slice = $.const(Slice.bindRecords("plan.series.stock.dom", {
        job: {
            source: Data.bindPaged(ex.planStockJobs, { indexes: ["plan_stock_jobs_by_stock_time", "plan_stock_jobs_by_stock_press_week", "plan_stock_jobs_by_stock_press_month"] }),
            fields: { start: { label: "Dates" }, stock: { label: "Stock" } }, range: "start", initial: { stock: ["coated"] },
        },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        inspector: true, slice: { slice },
        // The presses are the canvas's rows, paged (#1541).
        data: pressPages,
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state", quantity: { field: "sheets", unit: "sheets" },
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                entries: jobEntries,
            }),
        },
        library: [Plan.library.backlog()],
    });
}))) };

/**
 * The same Plan over the presses read whole, its jobs read whole: no rail, each
 * record bound alone — what the series Plan draws the same as, over the rows it
 * mounts. Over paged rows events are read by their cells alone, so the presses
 * here are read whole.
 */
const wholePlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        inspector: true,
        // The presses are the canvas's rows, read whole (#1541).
        data: presses.read(),
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state", quantity: { field: "sheets", unit: "sheets" },
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
            }),
        },
        library: [Plan.library.backlog()],
    });
}))) };

/**
 * A Plan over the presses read whole, unbounded: its jobs read a window at a
 * time through the interval index alone — counted first, then every job
 * overlapping the range the canvas reads, as a whole read holds them — its
 * window moved by a pan through its rail as the series Plan's is.
 */
const windowsPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const jobEntries = $.const(Data.bindPaged(ex.planWindowJobs));
    const slice = $.const(Slice.bindRecords("plan.series.windows.dom", {
        job: { source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        inspector: true, slice: { slice },
        // The presses are the canvas's rows, read whole (#1541).
        data: presses.read(),
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state", quantity: { field: "sheets", unit: "sheets" },
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                entries: jobEntries,
            }),
        },
        library: [Plan.library.backlog()],
    });
}))) };

/**
 * The series Plan with the presses' checks beside the jobs — a kind of their
 * own on the paged presses, read a cell at a time through their own source —
 * and its library the Series tab, where a viewer hides a kind.
 */
const checkedPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const pressPages = $.const(Data.bindPaged(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const jobEntries = $.const(Data.bindPaged(ex.planWindowJobs));
    const checks = $.const(Record.bind(ex.planBenchJobs, ["patch"]));
    const checkEntries = $.const(Data.bindPaged(ex.planBenchJobs));
    const slice = $.const(Slice.bindRecords("plan.series.checked.dom", {
        job: {
            source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time", "plan_window_jobs_by_press_week", "plan_window_jobs_by_press_month"] }),
            fields: { start: { label: "Dates" } }, range: "start",
        },
        check: {
            source: Data.bindPaged(ex.planBenchJobs, { indexes: ["plan_bench_jobs_by_time", "plan_bench_jobs_by_press_week", "plan_bench_jobs_by_press_month"] }),
            fields: { start: { label: "Dates" } }, range: "start",
        },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        inspector: true, slice: { slice },
        // The presses are the canvas's rows, paged (#1541).
        data: pressPages,
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state",
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                entries: jobEntries,
            }),
            check: Schedule.events(checks, {
                name: "Press check", icon: "screwdriver-wrench", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, entries: checkEntries,
            }),
        },
        library: [Plan.library.series()],
    });
}))) };

/** The series Plan with a link from the brochure run on Press 1001 to the magazine run on Press 1460, which no cell in view holds. */
const linkedPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const pressPages = $.const(Data.bindPaged(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const jobEntries = $.const(Data.bindPaged(ex.planWindowJobs));
    const slice = $.const(Slice.bindRecords("plan.series.linked.dom", {
        job: {
            source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time", "plan_window_jobs_by_press_week", "plan_window_jobs_by_press_month"] }),
            fields: { start: { label: "Dates" } }, range: "start",
        },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", now: NOW }),
        slice: { slice },
        // The presses are the canvas's rows, paged (#1541).
        data: pressPages,
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state",
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                entries: jobEntries,
            }),
        },
        links: [Plan.link({ key: "proof", from: Plan.eventRef("job", "W-0001"), to: Plan.eventRef("job", "W-0013") })],
    });
}))) };

// ── What the canvas draws ────────────────────────────────────────────────────

/** A press's row: its own, which its jobs draw on. */
const pressRow = (key: string) => entry("presses", key);
/** A job's bar on a press's row. */
const bar = (c: HTMLElement, key: string, press: string) => c.querySelector<HTMLElement>(`${rowAt(pressRow(press))} ${el("data-run", "job", key)}`);
/** An element's name — its title, its times, its state. */
const named = (node: HTMLElement | null) => node?.getAttribute("aria-label") ?? null;

/**
 * Every bar the canvas draws, as the canvas lays it: its row, its event,
 * where it starts and how wide it is, and its name — in order.
 */
function drawn(c: HTMLElement): string[] {
    return [...slot(c, "main")!.querySelectorAll<HTMLElement>("[data-plan-row] [data-run]")].map((node) => {
        const style = getComputedStyle(node);
        const row = node.closest("[data-plan-row]")!.getAttribute("data-plan-row");
        return `${row} ${node.getAttribute("data-run")} ${node.getAttribute("data-plan-frac")} ${style.left} ${style.width} ${named(node)}`;
    }).sort();
}

/** What a Plan reading the jobs whole draws, mounted beside. */
async function drawnWhole(): Promise<string[]> {
    const { container } = await h.mount(wholePlan, { storageKey: "whole" });
    await settle();
    return drawn(container);
}

/**
 * What a Plan over the presses read whole, reading its jobs a window at a time
 * through their interval index, draws, mounted beside, after the same gestures:
 * a pan moves its window through its rail as the series Plan's moves, and a
 * Plan with none holds the axis's.
 */
async function drawnByWindow(gestures: (c: HTMLElement) => Promise<void>): Promise<string[]> {
    const { container } = await h.mount(windowsPlan, { storageKey: "windows" });
    await settle();
    await gestures(container);
    return drawn(container);
}

/** The footer's count of the events in the window. */
const counted = (c: HTMLElement) => slot(c, "footer")!.querySelector('[data-plan-count="events"]')?.textContent ?? null;
/** The period the columns take, as the toolbar's segment shows it pressed. */
const periodShown = (c: HTMLElement) => slot(c, "toolbar")!.querySelector('[data-toolbar-item="resolution"] [aria-checked="true"]')?.textContent ?? null;
/** Any banner the frame draws: none, while the columns show what the rows hold. */
const anyBanner = (c: HTMLElement) => slot(c, "banners")?.querySelector("[data-plan-banner]") ?? null;
/** The footer's count of the changes waiting on Save. */
const pending = (c: HTMLElement) => slot(c, "footer")!.querySelector('[data-plan-count="pending"]')?.textContent ?? null;
/** The inspector's gesture button. */
const action = (c: HTMLElement, name: string) => slot(c, "end")!.querySelector<HTMLButtonElement>(`[data-inspector-action=${JSON.stringify(name)}]`)!;
/** The history item's Save, by the shared messages' words. */
const save = (c: HTMLElement) => within(slot(c, "toolbar")!).getByRole("button", { name: editingMessages.apply() }) as HTMLButtonElement;

/** Pans the canvas a day: `]` on, `[` back. */
async function pan(c: HTMLElement, key: "[" | "]", times = 1) {
    for (let i = 0; i < times; i++) {
        await act(async () => { fireEvent.keyDown(c.querySelector(rowAt(pressRow("P-1001")))!, { key }); });
        await settle();
    }
}

/** Zooms the canvas to a resolution through the toolbar's segment, as a planner does. */
async function zoomTo(c: HTMLElement, resolution: "day" | "week" | "month" | "quarter") {
    const seg = slot(c, "toolbar")!.querySelector<HTMLElement>("[data-plan-seg='resolution']")!;
    await press([...seg.querySelectorAll<HTMLElement>("[role='radio']")][["day", "week", "month", "quarter"].indexOf(resolution)]!);
}

/** Selects a job's bar; Shift adds it. */
async function select(node: Element, add = false) {
    fireEvent.click(node, { shiftKey: add });
    await settle();
}

/** Clicks a control, as a pointer does, and lets what it starts settle. */
async function press(node: Element) {
    await act(async () => {
        fireEvent.mouseDown(node, { button: 0 });
        fireEvent.click(node);
    });
    await settle();
}

/** A press's row height, at the default density: a two-line gutter, its hall the second line. */
const ROW_PX = PLAN_GEOMETRY.default.rowStacked;

/** The inspector pane. */
const pane = (c: HTMLElement) => slot(c, "end")!;
/** One of a row's facts in the inspector, by its name: its value's words; `null` where it shows none. */
const fact = (c: HTMLElement, name: string) => pane(c).querySelector(`[data-fact=${JSON.stringify(name)}]`)?.textContent ?? null;
/** A row's fact drawn as a placeholder while its cells are on their way; `null` where it is drawn otherwise, or not at all. */
const placeholder = (c: HTMLElement, name: string) => pane(c).querySelector(`[data-inspector-window] [data-fact=${JSON.stringify(name)}] [data-shape]`);
/** One of the counts the inspector shows with nothing selected, by its name: its value's words; `null` where it shows none. */
const stat = (c: HTMLElement, name: string) => pane(c).querySelector(`[data-count=${JSON.stringify(name)}]`)?.firstElementChild?.textContent ?? null;
/** The inspector's line naming what it does not count; `null` with none. */
const notCounted = (c: HTMLElement) => pane(c).querySelector("[data-inspector-not-counted]")?.textContent ?? null;

/** Selects a press's row by its head, as a planner does: the inspector shows the row. */
async function selectPress(c: HTMLElement, press: string) {
    fireEvent.click(c.querySelector(`${rowAt(pressRow(press))} [role="rowheader"]`)!);
    await settle();
    expect(pane(c).querySelector('[data-plan-inspector="row"]')).not.toBeNull();
}

// ============================================================================
// The cells in view, two requests (#1039)
// ============================================================================

describe("the jobs read a cell at a time (#1039)", () => {
    test("opens on the cells of the presses in view — their searches in one request, their entries in one more — drawing what a Plan reading the jobs whole draws, and never a window of jobs", async () => {
        const { container } = await h.mount(seriesPlan);
        await settle();
        // A run of each level over the canvas's range, Saturday 3 to Wednesday 21 October — a range a press — by the first
        // fifty presses (#1433), and none by no press, whose jobs no row draws (#1710).
        expect(askedOf(SERIES)).toEqual([`find ${LEVELS * BLOCK}`, "runs"]);
        expect(askedOf(SUMMARY)).toEqual([]);
        // The window's events counted exactly, from the source, as the rail counts them.
        expect(counted(container)).toBe("13 events");
        // The interval index serves the rail's count, its range's bounds — an entry each — and the backlog's four jobs; it
        // reads no window of jobs, and nothing reads the record whole.
        const pages = h.requests("page", JOBS).filter(through(BY_TIME)).map((request) => [request.query.get("offset"), request.query.get("limit")]);
        expect(pages.filter(([, limit]) => limit !== "1")).toEqual([["0", "4"]]);
        expect(h.requests("runs", JOBS).filter(through(BY_TIME))).toEqual([]);
        expect(h.requests("read", JOBS)).toEqual([]);
        const series = drawn(container);
        expect(series.length).toBeGreaterThan(0);
        expect(series).toEqual(await drawnWhole());
    });

    test("a pan within the tiles it holds reads nothing; one into a new week reads that week alone, a range a press, and draws every job the window holds", async () => {
        const { container } = await h.mount(seriesPlan);
        await settle();
        const opened = askedOf(SERIES).length;
        // A day on: Sunday 4 to Thursday 22 October moves no level's run.
        await pan(container, "]");
        expect(askedOf(SERIES, opened)).toEqual([]);
        // Six days more: the range runs into the week of 26 October, which no run holds — a run ends at the tile holding
        // the range's last instant (#1797) — so that week alone is read, a range a press: counted, then its one job on
        // these presses, the wall calendars on Press 1002. No other level's run grows.
        await pan(container, "]", 6);
        await waitFor(() => expect(named(bar(container, "W-0015", "P-1002"))).toMatch(/^Wall calendars, Oct 26, 2026/));
        expect(askedOf(SERIES, opened)).toEqual([`find ${BLOCK}`, "runs"]);
        expect(drawn(container)).toEqual(await drawnByWindow((c) => pan(c, "]", 7)));
    });

    test("a zoom to the week reads only the tiles it does not hold, a range a press over each part of a run it grows, and draws every job the window holds", async () => {
        const { container } = await h.mount(seriesPlan);
        await settle();
        const opened = askedOf(SERIES).length;
        // The week pressed is its preset from the fortnight's start (#1740) — whole weeks to where the jobs' dates end,
        // 2 November — and the canvas lays out two weeks either side of it, from 21 September to 16 November: the week's
        // run grows a week back and on to the range's end, the month's a month back and on, and the quarter's a quarter
        // back — five parts not held, a range a press over each, counted (#1433). One holds a job on these presses, the
        // week's on from 26 October, which no run held before (#1797): the wall calendars on Press 1002, read in one
        // request more.
        await zoomTo(container, "week");
        await waitFor(() => expect(bar(container, "W-0015", "P-1002")).not.toBeNull());
        expect(askedOf(SERIES, opened)).toEqual([`find ${5 * BLOCK}`, "runs"]);
        expect(drawn(container)).toEqual(await drawnByWindow((c) => zoomTo(c, "week")));
    });

    test("a scroll into presses further down reads their blocks' cells and the next block's — their searches in two requests of 300, more than one request asks (#1838), their entries in one more; back up to the presses it left, nothing is read — their cells are kept (#1797)", async () => {
        const restore = emulateWindowScroll();
        try {
            const { container } = await h.mount(seriesPlan);
            await settle();
            const opened = askedOf(SERIES).length;
            // Down to Press 1141: the two blocks its rows meet, of the presses from 1101 to 1200 — which hold the seed
            // catalogue on Press 1150 and the tour brochure on Press 1200 — and the next one down, to Press 1250, the way
            // the view went (#1797): none of the block above them. Their 600 searches are more than one request asks, so
            // two near-equal ones (#1838).
            act(() => { window.scrollTo({ top: 140 * ROW_PX }); });
            await waitFor(() => expect(bar(container, "W-0007", "P-1150")).not.toBeNull(), { timeout: 10_000 });
            await settle();
            expect(askedOf(SERIES, opened)).toEqual([`find ${LEVELS * 3 * BLOCK / 2}`, `find ${LEVELS * 3 * BLOCK / 2}`, "runs"]);
            const series = drawn(container);
            expect(series.some((line) => line.includes("Seed catalogue"))).toBe(true);
            const { container: windows } = await h.mount(windowsPlan, { storageKey: "windows" });
            await waitFor(() => expect(bar(windows, "W-0007", "P-1150")).not.toBeNull(), { timeout: 10_000 });
            await settle();
            expect(series).toEqual(drawn(windows));
            // Back to the top: the first block's cells, wanted no more below, were kept — neither its counts nor its
            // entries are read again, and its jobs draw as they did.
            const below = askedOf(SERIES).length;
            act(() => { window.scrollTo({ top: 0 }); });
            await waitFor(() => expect(bar(container, "W-0001", "P-1001")).not.toBeNull(), { timeout: 10_000 });
            await settle();
            expect(askedOf(SERIES, below)).toEqual([]);
            expect(named(bar(container, "W-0003", "P-1002"))).toMatch(/^Museum guide, Oct 6, 2026, 06:00/);
        } finally {
            restore();
        }
    });

    test("what a view has left is kept while it fits: past that the least recently wanted — a block's week of jobs — is read again, taken from the read that brought it, and what was left after it is not (#1797)", async () => {
        // The runs each read of runs takes from the landed reads that hold them, which e3 is not asked for (#1797).
        let taken = 0;
        setPagedRuntimeProbe({ took: (runs) => { taken += runs; } });
        onTestFinished(() => setPagedRuntimeProbe(undefined));
        // Another planner books 5,100 hour-long proofs on twenty presses of the first block, from Press 1031, and as many on
        // twenty of the third, from Press 1101: either block's jobs are fewer than the Plan draws, and the two together
        // more than a reader keeps of what its view has left. None of those presses is among the rows the views below show.
        // And an annual report, ten days on Press 1001 from the fortnight's start: longer than a week, so the series index
        // files it at the month — a cell of its own, beside the first block's week of jobs.
        const jobs = new Map(await readJobs());
        const proof = jobs.get("W-0001")!;
        for (const [n, first] of [1031, 1101].entries()) {
            for (let i = 0; i < 5_100; i++) {
                const start = new Date(FIRST.getTime() + Math.floor(i / 20) * HOUR);
                jobs.set(`X-${n}-${String(i).padStart(4, "0")}`, {
                    ...proof, title: `Proof ${i}`, press: some(`P-${first + (i % 20)}`), start: some(start), end: some(new Date(start.getTime() + HOUR)),
                });
            }
        }
        jobs.set("L-0001", { ...proof, title: "Annual report", press: some("P-1001"), start: some(FIRST), end: some(new Date(FIRST.getTime() + 240 * HOUR)) });
        await h.patch(ex.planWindowJobs, jobs);
        const restore = emulateWindowScroll();
        try {
            const { container } = await h.mount(seriesPlan);
            await settle();
            expect(bar(container, "W-0001", "P-1001")).not.toBeNull();
            expect(named(bar(container, "L-0001", "P-1001"))).toMatch(/^Annual report, Oct 5, 2026/);
            // Down to Press 1141, the third and fourth blocks and the next one down read: the first block's jobs are kept.
            act(() => { window.scrollTo({ top: 140 * ROW_PX }); });
            await waitFor(() => expect(bar(container, "W-0007", "P-1150")).not.toBeNull(), { timeout: 20_000 });
            await settle();
            // On down to Press 1541, whose blocks — the presses from 1501 to 1650 — hold no job, so are counted and no
            // more: the blocks left at Press 1141 are the most recently wanted, and with theirs kept the first block's week
            // of jobs fits no more — it is let go.
            const far = askedOf(SERIES).length;
            act(() => { window.scrollTo({ top: 540 * ROW_PX }); });
            await waitFor(() => expect(askedOf(SERIES, far).length).toBeGreaterThan(0), { timeout: 20_000 });
            await settle();
            expect(askedOf(SERIES, far).every((asked) => asked.startsWith("find "))).toBe(true);
            // Back up to Press 1141: its two blocks' cells were kept, and are read no more — the block before them, the next
            // the way the view now goes and never read, is counted, and holds no job.
            const back = askedOf(SERIES).length;
            const takenBack = taken;
            act(() => { window.scrollTo({ top: 140 * ROW_PX }); });
            await waitFor(() => expect(bar(container, "W-0007", "P-1150")).not.toBeNull(), { timeout: 20_000 });
            await settle();
            expect(askedOf(SERIES, back)).toEqual([`find ${LEVELS * BLOCK}`]);
            expect(taken).toBe(takenBack);
            // Back to the top: the first block's week of jobs, let go, is read again — its counts are held, and its runs
            // the read the Plan opened on holds whole, the week's beside the month's, which the paging still holds: they
            // are taken from it, and e3 is asked nothing (#1797). The month's cell, as long left and small enough to keep,
            // was kept, and the report it holds draws beside the week's jobs.
            const top = askedOf(SERIES).length;
            const takenTop = taken;
            act(() => { window.scrollTo({ top: 0 }); });
            await waitFor(() => expect(bar(container, "W-0001", "P-1001")).not.toBeNull(), { timeout: 20_000 });
            await settle();
            expect(askedOf(SERIES, top)).toEqual([]);
            expect(taken).toBeGreaterThan(takenTop);
            expect(named(bar(container, "L-0001", "P-1001"))).toMatch(/^Annual report, Oct 5, 2026/);
        } finally {
            restore();
        }
    });

    test("a Save reads the cells in view again at the revision it committed, and draws what a Plan reading the jobs whole draws then", async () => {
        const { container: c } = await h.mount(seriesPlan);
        await settle();
        await select(bar(c, "W-0001", "P-1001")!);
        await select(bar(c, "W-0003", "P-1002")!, true);
        await press(action(c, "shift:1day"));
        expect(pending(c)).toBe("2 pending");
        expect(named(bar(c, "W-0003", "P-1002"))).toMatch(/^Museum guide, Oct 7, 2026, 06:00 – Oct 7, 2026, 12:00/);
        const before = askedOf(SERIES).length;
        await press(save(c));
        await waitFor(() => expect(pending(c)).toBe("0 pending"));
        await settle();
        expect(askedOf(SERIES, before)).toEqual([`find ${LEVELS * BLOCK}`, "runs"]);
        expect(named(bar(c, "W-0003", "P-1002"))).toMatch(/^Museum guide, Oct 7, 2026, 06:00 – Oct 7, 2026, 12:00/);
        expect((await readJobs()).get("W-0003")!.start).toEqual(some(new Date("2026-10-07T06:00:00Z")));
        expect(drawn(c)).toEqual(await drawnWhole());
    });
});

// ============================================================================
// A Save: what it landed, as it left it, while the jobs' cells are read again
// ============================================================================

describe("a Save of the jobs read a cell at a time: what it landed, as it left it, while their cells are read again", () => {
    /** Saves through the history's Save with the jobs' cells held: its commit confirmed and its drafts gone, the cells not read again yet. */
    async function saveHeld(c: HTMLElement) {
        const held = h.e3.hold(through(SERIES));
        await act(async () => { fireEvent.click(save(c)); });
        await held.holding;
        await settle();
        await waitFor(() => expect(pending(c)).toBe("0 pending"));
        return held;
    }
    /** Lets the held reads go, and waits for them to land. */
    async function release(held: { release(): void }) {
        await act(async () => { held.release(); });
        await settle();
    }
    /** The museum guide's bar, on Press 1002. */
    const guide = (c: HTMLElement) => bar(c, "W-0003", "P-1002");

    test("a job a Save moved draws where the Save left it while the cells are read again — never back where it stood, nor as a draft — and so once read", async () => {
        const { container: c } = await h.mount(seriesPlan);
        await settle();
        // The brochure run on Press 1001 and the museum guide, from Tuesday 6 October 06:00 on Press 1002, a day on.
        await select(bar(c, "W-0001", "P-1001")!);
        await select(guide(c)!, true);
        await press(action(c, "shift:1day"));
        expect(pending(c)).toBe("2 pending");
        expect(named(guide(c))).toMatch(/^Museum guide, Oct 7, 2026, 06:00 – Oct 7, 2026, 12:00/);
        expect(guide(c)!.hasAttribute("data-draft")).toBe(true);
        // Saved, the cells' read again held: the guide where the Save left it, in no draft's look.
        const held = await saveHeld(c);
        expect((await readJobs()).get("W-0003")!.start).toEqual(some(new Date("2026-10-07T06:00:00Z")));
        expect(named(guide(c))).toMatch(/^Museum guide, Oct 7, 2026, 06:00 – Oct 7, 2026, 12:00/);
        expect(guide(c)!.hasAttribute("data-draft")).toBe(false);
        await release(held);
        expect(named(guide(c))).toMatch(/^Museum guide, Oct 7, 2026, 06:00 – Oct 7, 2026, 12:00/);
        expect(guide(c)!.hasAttribute("data-draft")).toBe(false);
        expect(drawn(c)).toEqual(await drawnWhole());
    });

    test("the check every builder runs: a job a Save moved draws where the Save left it at every change of the page, from the press of Save until the cells are read again", async () => {
        const { container: c } = await h.mount(seriesPlan);
        await settle();
        await select(bar(c, "W-0001", "P-1001")!);
        await select(guide(c)!, true);
        await press(action(c, "shift:1day"));
        expect(pending(c)).toBe("2 pending");
        await savedThroughReload({
            e3: h.e3,
            container: c,
            reads: through(SERIES),
            // When the guide's bar says it starts.
            look: () => named(guide(c))?.split(" – ")[0] ?? null,
            save: () => { fireEvent.click(save(c)); },
            unsaved: () => pending(c) !== "0 pending",
        });
    });

    test.each([
        ["a Save never stops the editing: other jobs moved while the cells are read again after a Save are taken at once — from their bars as they stand — stay where they were put as the reads land, and the next Save writes them", editedThroughReload],
        ["the page evaluated again while the cells are read again after a Save moves no job's bar, and takes none off the canvas: other jobs moved meanwhile are taken at once, stay where they were put as the page is evaluated again and the reads land, and the next Save writes them", redrawnThroughReload],
    ])("%s", async (_name, check) => {
        const { container: c } = await h.mount(seriesPlan);
        await settle();
        await select(bar(c, "W-0001", "P-1001")!);
        await select(guide(c)!, true);
        await press(action(c, "shift:1day"));
        expect(pending(c)).toBe("2 pending");
        // The night catalogue, on Press 1001, and the course handbooks, on Press 1003, which the Save does not hold: each
        // one's original is the canvas's own row of it.
        const night = () => bar(c, "W-0002", "P-1001");
        const handbooks = () => bar(c, "W-0004", "P-1003");
        expect([night() !== null, handbooks() !== null], "both of their bars are drawn").toEqual([true, true]);
        await check({
            e3: h.e3,
            container: c,
            reads: through(SERIES),
            // When each of the bars says it starts.
            look: () => [guide(c), night(), handbooks()].map((node) => named(node)?.split(" – ")[0] ?? null),
            save: () => { fireEvent.click(save(c)); },
            unsaved: () => pending(c) !== "0 pending",
            // Picked, then — their Details drawn from the rows their bars were drawn from — shifted a day.
            again: [
                () => select(night()!),
                () => select(handbooks()!, true),
                () => press(action(c, "shift:1day")),
            ],
        });
        const jobs = await readJobs();
        expect([jobs.get("W-0002")!.start, jobs.get("W-0004")!.start]).toEqual([some(new Date("2026-10-06T22:00:00Z")), some(new Date("2026-10-08T06:00:00Z"))]);
    });

    test("Details shows a job's field as Save wrote it while the cells are read again, never its old value, nor marked a change", async () => {
        const { container: c } = await h.mount(seriesPlan);
        await settle();
        await select(guide(c)!);
        const field = () => pane(c).querySelector<HTMLElement>("[data-inspector-fields='form'] [data-field='customer']")!;
        const input = () => within(field()).getByRole("textbox") as HTMLInputElement;
        const shows = () => [input().value, field().hasAttribute("data-dirty")];
        expect(shows()).toEqual(["Driftwood Museum", false]);
        const user = userEvent.setup();
        await user.clear(input());
        await user.type(input(), "Harbour Arts{Enter}");
        await settle();
        expect(shows()).toEqual(["Harbour Arts", true]);
        // Saved, the cells' read again held: the customer as typed, no change of the stored row.
        const held = await saveHeld(c);
        expect((await readJobs()).get("W-0003")!.customer).toBe("Harbour Arts");
        expect(shows()).toEqual(["Harbour Arts", false]);
        await release(held);
        expect(shows()).toEqual(["Harbour Arts", false]);
    });
});

// ============================================================================
// What the cells do not hold: a link's ends, and the drafts (#1039)
// ============================================================================

describe("what the cells do not hold (#1039)", () => {
    test("a link's end the cells do not hold is read by its key, in one read, so the link finds its row", async () => {
        const restore = ribbonWidth();
        onTestFinished(restore);
        const { container: c } = await h.mount(linkedPlan);
        await settle();
        // The magazine run on Press 1460 is in no cell the canvas reads: its row, read by its key.
        expect(h.requests("rows", JOBS)).toHaveLength(1);
        const control = c.querySelector(`${rowAt(pressRow("P-1001"))} [data-plan-control="links"]`);
        expect(control).not.toBeNull();
        fireEvent.click(control!);
        await settle();
        const ends = [...c.querySelectorAll("[data-link]")].map((path) => [
            path.getAttribute("data-link-key"),
            path.getAttribute("data-link-from"), path.getAttribute("data-link-from-run"),
            path.getAttribute("data-link-to"), path.getAttribute("data-link-to-run"),
        ]);
        expect(ends).toEqual([[
            "proof", rowKeyOf(pressRow("P-1001")), elementKey("job", "W-0001"), rowKeyOf(pressRow("P-1460")), elementKey("job", "W-0013"),
        ]]);
    });

    test("a backlog job a draft schedules on a press draws where it is dropped, though no cell holds it", async () => {
        const { container: c } = await h.mount(seriesPlan, { drag: true });
        await settle();
        const pane = slot(c, "start")!;
        fireEvent.click([...pane.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent?.startsWith("Backlog "))!);
        await settle();
        expect(tabs(pane)).toEqual(["Backlog 4"]);
        // The presses' plots, stacked 40px apart across the fortnight, a day 100px wide from x 200.
        const rects = new Map<Element, { left: number; top: number; width: number; height: number }>();
        ["P-1001", "P-1002", "P-1003"].forEach((p, i) => {
            rects.set(c.querySelector(`${rowAt(pressRow(p))} [data-plan-plot]`)!, { left: 200, top: 40 * i, width: 1400, height: 32 });
        });
        layOut(rects);
        const card = pane.querySelector<HTMLElement>(`[role="tabpanel"]:not([hidden]) [data-library-item=${JSON.stringify(elementKey("job", "W-0017"))}]`)!;
        // The order forms onto Press 1003's Friday, 9 October.
        const letGo = await carry(card, { x: 20, y: 900 }, { x: 200 + 4.5 * 100, y: 80 + 16 });
        await letGo();
        await settle();
        expect(named(bar(c, "W-0017", "P-1003"))).toMatch(/^Order forms, Oct 9, 2026/);
        expect(tabs(pane)).toEqual(["Backlog 3"]);
        expect(pending(c)).toBe("1 pending");
    });
});

// ============================================================================
// The cells on their way (#1398, CL2)
// ============================================================================

describe("the cells on their way (#1398, CL2)", () => {
    test("while the cells of the rows in view are on their way, each press's row draws one skeleton bar across its plot under what it holds and is busy, the footer's line says the jobs are read and main is busy — never an empty row, nor a washed one (#1764); landed, the bars draw and nothing waits", async () => {
        // The cells' jobs held on the wire: their counts land, their entries do not.
        const entries = h.e3.hold((request) => through(SERIES)(request) && request.kind === "runs");
        const { container: c } = await h.mount(seriesPlan);
        await entries.holding;
        await settle();
        const plot = (press: string) => c.querySelector<HTMLElement>(`${rowAt(pressRow(press))} [data-plan-plot]`);
        // Each press's row holds its place, one skeleton bar across its plot and busy, no job's bar drawn and nothing
        // washed: nothing says it is empty.
        await waitFor(() => expect(plot("P-1001")?.querySelector("[data-loading-bar]")).not.toBeNull());
        expect(plot("P-1001")!.querySelectorAll("[data-loading-bar]")).toHaveLength(1);
        expect(plot("P-1001")!.querySelector("[data-loading-wash]")).toBeNull();
        expect(plot("P-1001")!.getAttribute("aria-busy")).toBe("true");
        expect(plot("P-1001")!.querySelectorAll("[data-run]")).toHaveLength(0);
        // On the Plan's one reveal clock: shown once the wait has passed its delay.
        await waitFor(() => expect(plot("P-1001")!.querySelector("[data-loading-bar]")!.hasAttribute("data-unrevealed")).toBe(false));
        // The footer's line says what is read, in the jobs' words; main is busy.
        const line = slot(c, "footer")!.querySelector<HTMLElement>("[data-footer-line]")!;
        await waitFor(() => expect(line.querySelector("[data-line-text]")?.textContent).toBe("Loading print job events…"));
        expect(slot(c, "main")!.getAttribute("aria-busy")).toBe("true");
        // Landed: the jobs' bars draw, no row holds its skeleton bar or is busy, and nothing waits.
        await act(async () => { entries.release(); });
        await settle();
        await waitFor(() => expect(bar(c, "W-0001", "P-1001")).not.toBeNull());
        expect(plot("P-1001")!.querySelector("[data-loading-bar]")).toBeNull();
        expect(plot("P-1001")!.hasAttribute("aria-busy")).toBe(false);
        await waitFor(() => expect(line.hasAttribute("data-idle")).toBe(true));
        expect(slot(c, "main")!.getAttribute("aria-busy")).not.toBe("true");
    });

    test("read again over the range it was read over — another planner's commit — each press's row stands as it was, its bars drawn and no skeleton bar, while main is busy; over a range it was not — a pan into a new week — the rows read again there draw their skeleton bar until their cells land", async () => {
        const { container: c } = await h.mount(seriesPlan);
        await settle();
        const plot = (press: string) => c.querySelector<HTMLElement>(`${rowAt(pressRow(press))} [data-plan-plot]`);
        expect(bar(c, "W-0001", "P-1001")).not.toBeNull();
        // Another planner retitles a job: the cells in view are read again at the revision it committed, their entries held.
        const entries = h.e3.hold((request) => through(SERIES)(request) && request.kind === "runs");
        const jobs = new Map(await readJobs());
        jobs.set("W-0002", { ...jobs.get("W-0002")!, title: "Retitled" });
        await h.patch(ex.planWindowJobs, jobs);
        await entries.holding;
        await settle();
        // Retained, never unread: the bars stand in, no row holds a skeleton bar or is busy of its own, and main is busy.
        expect(bar(c, "W-0001", "P-1001")).not.toBeNull();
        expect(plot("P-1001")!.querySelector("[data-loading-bar]")).toBeNull();
        expect(plot("P-1001")!.hasAttribute("aria-busy")).toBe(false);
        expect(slot(c, "main")!.getAttribute("aria-busy")).toBe("true");
        await act(async () => { entries.release(); });
        await settle();
        await waitFor(() => expect(slot(c, "main")!.getAttribute("aria-busy")).not.toBe("true"));
        // A pan into the week of 26 October, its cells' counts held: the rows read again there draw their skeleton bar and are busy.
        const counts = h.e3.hold((request) => through(SERIES)(request) && request.kind === "find");
        await pan(c, "]", 7);
        await counts.holding;
        await settle();
        expect(plot("P-1001")!.querySelector("[data-loading-bar]")).not.toBeNull();
        expect(plot("P-1001")!.getAttribute("aria-busy")).toBe("true");
        // Counted, and the week's one job on these presses read — the wall calendars, on Press 1002: it draws, and no row
        // holds its skeleton bar.
        await act(async () => { counts.release(); });
        await settle();
        await waitFor(() => expect(plot("P-1001")!.querySelector("[data-loading-bar]")).toBeNull());
        expect(plot("P-1001")!.hasAttribute("aria-busy")).toBe(false);
        await waitFor(() => expect(bar(c, "W-0015", "P-1002")).not.toBeNull());
    });

    test("a press selected before its first cells land shows its figures as placeholders in the inspector, never 0; landed, its figures", async () => {
        const entries = h.e3.hold((request) => through(SERIES)(request) && request.kind === "runs");
        const { container: c } = await h.mount(seriesPlan);
        await entries.holding;
        await settle();
        // Press 1003, whose course handbooks run in the fortnight: none of its cells landed yet.
        await selectPress(c, "P-1003");
        expect(placeholder(c, "events")).not.toBeNull();
        expect(placeholder(c, "hours")).not.toBeNull();
        expect(fact(c, "events")).toBe("");
        expect(fact(c, "hours")).toBe("");
        // Landed: the course handbooks, from Wednesday 7 October 06:00 to Friday 9 October 18:00.
        await act(async () => { entries.release(); });
        await settle();
        await waitFor(() => expect(fact(c, "events")).toBe("1"));
        expect(fact(c, "hours")).toBe("60");
        expect(placeholder(c, "events")).toBeNull();
    });

    test("a press selected, then scrolled out of the blocks read — its cells none of the read's — shows its figures as placeholders, never 0; scrolled back, its figures again", async () => {
        const restore = emulateWindowScroll();
        try {
            const { container: c } = await h.mount(seriesPlan);
            await settle();
            await selectPress(c, "P-1003");
            expect(fact(c, "events")).toBe("1");
            expect(fact(c, "hours")).toBe("60");
            // Down to Press 1141: the blocks of the presses from 1101 to 1250 read, the first block's cells none of the
            // read's — kept, for a view going back, and no figure's (#1797).
            act(() => { window.scrollTo({ top: 140 * ROW_PX }); });
            await waitFor(() => expect(bar(c, "W-0007", "P-1150")).not.toBeNull(), { timeout: 10_000 });
            await settle();
            expect(placeholder(c, "events")).not.toBeNull();
            expect(placeholder(c, "hours")).not.toBeNull();
            expect(fact(c, "events")).toBe("");
            expect(fact(c, "hours")).toBe("");
            // Back to the top: the first block's cells are the read's again, and the press's figures with them.
            act(() => { window.scrollTo({ top: 0 }); });
            await waitFor(() => expect(fact(c, "events")).toBe("1"), { timeout: 10_000 });
            expect(fact(c, "hours")).toBe("60");
            expect(placeholder(c, "events")).toBeNull();
        } finally {
            restore();
        }
    });
});

// ============================================================================
// A kind hidden in the Series tab (#1039)
// ============================================================================

describe("a kind hidden in the Series tab (#1039)", () => {
    test("read by its cells, it is in no figure: the footer, the pane and a press's row count the checks alone, none of its cells is read, and nothing says the jobs are not counted", async () => {
        // A check of Press 1003 on Monday 12 October, two hours: the shown kind's one event.
        const proof = (await readJobs()).get("W-0004")!;
        await h.patch(ex.planBenchJobs, new Map([["C-1", {
            ...proof, title: "Plate check", start: some(new Date("2026-10-12T06:00:00Z")), end: some(new Date("2026-10-12T08:00:00Z")),
        }]]));
        // The viewer hides the jobs in the Series tab, kept as it keeps them.
        localStorage.setItem(keptName("plan.series"), JSON.stringify(["events.job"]));
        const { container: c } = await h.mount(checkedPlan);
        await settle();
        // The check alone, counted through its own source; its hours over the rows drawn.
        expect(counted(c)).toBe("1 event");
        expect(stat(c, "events")).toBe("1");
        expect(stat(c, "hoursInView")).toBe("2");
        expect(notCounted(c)).toBeNull();
        // Press 1003's row, the course handbooks on it hidden: the check's figures alone.
        await selectPress(c, "P-1003");
        expect(fact(c, "events")).toBe("1");
        expect(fact(c, "hours")).toBe("2");
        expect(notCounted(c)).toBeNull();
        // Hidden, the jobs draw nothing: none of their cells is read.
        expect(askedOf(SERIES)).toEqual([]);
    });

    test("the presses switched off take every press's row off the paged canvas, though new events read its window again; switched on, they draw again with their bars (#1712)", async () => {
        const { container: c } = await h.mount(checkedPlan);
        await settle();
        expect(bar(c, "W-0001", "P-1001")).not.toBeNull();
        await toggleSeries(c, "Presses");
        await waitFor(() => expect(c.querySelector(rowAt(pressRow("P-1001")))).toBeNull());
        expect(slot(c, "main")!.querySelectorAll("[data-plan-row]")).toHaveLength(0);
        await toggleSeries(c, "Presses");
        await waitFor(() => expect(bar(c, "W-0001", "P-1001")).not.toBeNull(), { timeout: 10_000 });
    });
});

// ============================================================================
// Past the budget (#1039)
// ============================================================================

describe("past the budget (#1039)", () => {
    test("with no summary that shades the day, the columns take the month by themselves — the fortnight as it is, nothing said — and each press's share booked shades from the summary (#1799)", async () => {
        // Another planner books 10,001 hour-long proofs on the first fifty presses over the fortnight, each press's an hour
        // apart: more than the Plan draws.
        const jobs = new Map(await readJobs());
        const proof = jobs.get("W-0001")!;
        for (let i = 0; i < 10_001; i++) {
            const start = new Date(FIRST.getTime() + Math.floor(i / BLOCK) * HOUR);
            jobs.set(`X-${String(i).padStart(5, "0")}`, {
                ...proof, title: `Proof ${i}`, press: some(`P-${1001 + (i % BLOCK)}`), start: some(start), end: some(new Date(start.getTime() + HOUR)),
            });
        }
        await h.patch(ex.planWindowJobs, jobs);
        const { container: c } = await h.mount(seriesPlan);
        await settle();
        // Counted past the budget at the fortnight's days, which a month's summary shades none of: no entry of a cell read,
        // and the columns take the month — the summary's cells, two requests, and no banner.
        await waitFor(() => expect(askedOf(SUMMARY).map((asked) => asked.split(" ")[0])).toEqual(["find", "runs"]), { timeout: 10_000 });
        await settle();
        expect(askedOf(SERIES)).toEqual([`find ${LEVELS * BLOCK}`]);
        expect(periodShown(c)).toBe("MONTH");
        expect(anyBanner(c)).toBeNull();
        // Press 1001 in October: 201 proofs, the brochure run's eight hours, the night catalogue's eight and the ticket
        // books' two — 219 of October's 744 hours.
        const press1001 = () => c.querySelector(rowAt(pressRow("P-1001")))!;
        const october = [...press1001().querySelectorAll<HTMLElement>("[data-cell]")].find((cell) => named(cell)?.startsWith("Oct"));
        expect(named(october ?? null)).toMatch(/29% booked/);
        expect(press1001().querySelectorAll("[data-run]")).toHaveLength(0);
        expect(press1001().querySelectorAll("[data-nodata]")).toHaveLength(0);
    });
});

// ============================================================================
// Led by a field (#1432)
// ============================================================================

describe("a series and a summary index led by a field (#1432)", () => {
    const BY_STOCK = ex.planStockJobs.indexes.plan_stock_jobs_by_stock_press_week;
    const BY_STOCK_TOTALS = ex.planStockJobs.indexes.plan_stock_jobs_by_stock_press_month;
    const STOCK_JOBS = pathText(ex.planStockJobs.path as TreePath);
    const withins = () => h.requests().filter((request) => request.dataset === STOCK_JOBS && request.kind === "within");

    test("the stock chosen, its cells are read through the series it leads and it is asked of no event; past the budget the columns take the month by themselves, and the summary it leads shades", async () => {
        const { container: c } = await h.mount(stockPlan);
        await settle();
        // The coated jobs' cells, through the index the stock leads: their searches, then their entries — nothing asked of them after.
        expect(askedOf(BY_STOCK).map((asked) => asked.split(" ")[0])).toEqual(["find", "runs"]);
        expect(withins()).toEqual([]);
        expect(bar(c, "W-0001", "P-1001")).not.toBeNull();
        expect(bar(c, "W-0004", "P-1003")).toBeNull();

        // Another planner books 10,001 coated hour-long proofs on the first fifty presses: more than the Plan draws.
        const jobs = new Map((await h.read(ex.planStockJobs)) as ReadonlyMap<string, Job>);
        const proof = jobs.get("W-0001")!;
        for (let i = 0; i < 10_001; i++) {
            const start = new Date(FIRST.getTime() + Math.floor(i / BLOCK) * HOUR);
            jobs.set(`X-${String(i).padStart(5, "0")}`, {
                ...proof, title: `Proof ${i}`, press: some(`P-${1001 + (i % BLOCK)}`), start: some(start), end: some(new Date(start.getTime() + HOUR)),
            });
        }
        await h.patch(ex.planStockJobs, jobs);
        await settle();
        // At the month the columns take, the coated jobs' totals, from the summary the stock leads: each press's share of
        // each month booked — and nothing said.
        await waitFor(() => expect(askedOf(BY_STOCK_TOTALS).map((asked) => asked.split(" ")[0])).toEqual(["find", "runs"]), { timeout: 10_000 });
        await settle();
        expect(periodShown(c)).toBe("MONTH");
        expect(anyBanner(c)).toBeNull();
        const october = [...c.querySelector(rowAt(pressRow("P-1001")))!.querySelectorAll<HTMLElement>("[data-cell]")]
            .find((cell) => named(cell)?.startsWith("Oct"));
        expect(named(october ?? null)).toMatch(/% booked/);
        expect(withins()).toEqual([]);
    });
});
