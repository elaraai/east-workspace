/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Plan>` counting every event kind it does not read by its cells before one
 * of its events is read (#1039), over the windows example's records on e3
 * itself: thirty presses read whole, the canvas's rows, and the jobs on them a
 * kind over rows read whole — narrowed through the rail's interval index, or
 * read whole.
 * Another planner books 10,001 proofs on the Monday, which put the range the
 * canvas reads past the 10,000 events a Plan draws. What each request asked
 * is read from the harness's request log; another planner's write is a real
 * commit.
 *
 * - Past the cap no event of the range is read: the interval index serves its
 *   count, the rail's bounds and the backlog — never a page of the window —
 *   and no event draws. With a summary listed, where its tile divides the
 *   canvas's bucket each press's share of each bucket booked shades from it,
 *   two requests; where it divides none, the columns take the finest coarser
 *   period it divides by themselves, the range as it is, and shade from it
 *   there — nothing said (#1799). With none listed, the rows are hatched and
 *   one plain line says there are too many to show at once.
 * - A pan that leaves the proofs behind brings the range within the cap: its
 *   events are read and draw, and the line goes.
 * - Past the cap over the range the canvas reads, though the window in view
 *   holds few, the footer counts the window's events through the rail, and
 *   reads none of them.
 * - A press's row in the inspector counts none of a kind past the cap: it says
 *   the kind is not counted, never 0, and reads none of its events; within the
 *   cap it counts them over the window. With nothing selected, a kind past the
 *   cap counted exactly is counted, but not its hours: the pane says so, in one
 *   line with the kinds it counts none of, and counts the hours of the kinds
 *   read alone — none where no kind's are.
 * - A kind hidden in the Series tab is in no figure — the footer's, the pane's
 *   or a row's — within the cap or past it, and nothing says so.
 * - A kind held whole is counted in memory, and draws the same: past the cap
 *   its rows hatched and the line; within it, its events.
 * - A kind read through its day index is counted by the days its events run
 *   on, the search its read asks first: past the cap no page of the index is
 *   read, and its events are not counted — the line, the footer and the
 *   inspector say so, never a number; within it, its days are read.
 */

import { describe, test, expect, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { East, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-windows";
import { PrintPress, type PrintJob } from "@elaraai/e3-ui/examples/plan/plan-events";
import type { TreePath } from "@elaraai/e3-types";
import type { E3Request } from "../../e3-web.test-utils.js";
import { act, el, entry, planHarness, rowAt, settle, slot } from "./harness.test-utils.js";
import { system } from "@elaraai/east-ui-components";
import { keptName } from "@elaraai/east-ui-components/internal";

const h = planHarness({ "plan/plan-windows": ex });

type Job = ValueTypeOf<typeof PrintJob>;

const FIRST = new Date("2026-10-05T00:00:00Z");
const TWO_WEEKS = new Date("2026-10-19T00:00:00Z");
const NOW = new Date("2026-10-14T09:00:00Z");
const MINUTE = 60_000;

/** How many presses the works runs here: thirty, read whole — every row the canvas draws mounts. */
const PRESSES = 30;

// ── The records, and what the Plan asks e3 of them ───────────────────────────

/** A dataset's path as e3's requests name it: its fields, joined by dots. */
const pathText = (path: TreePath) => path.map((step) => step.value).join(".");
/** The jobs' record, as e3's requests name it. */
const JOBS = pathText(ex.planWindowJobs.path as TreePath);
/** The jobs' interval index and their summary, and their day index. */
const BY_TIME = ex.planWindowJobs.indexes.plan_window_jobs_by_time;
const SUMMARY = ex.planWindowJobs.indexes.plan_window_jobs_by_press_month;
const BY_DAY = ex.planWindowJobs.indexes.plan_window_jobs_by_day;

/** Whether a request reads the jobs through one of their indexes. */
const through = (index: { readonly name: string }) => (request: E3Request) =>
    request.dataset === JOBS && (request.query.get("index") ?? undefined) === index.name;

/** What one of the jobs' indexes was asked: each request's kind — a batch of searches as `find`, its size after it. */
const askedOf = (index: { readonly name: string }) => h.requests().filter(through(index))
    .map((request) => (request.kind === "find" ? `find ${request.searches.length}` : request.kind));

/**
 * The pages read of the jobs through their interval index, each its offset
 * and limit, but the rail's range bounds — an entry each: the backlog's, and
 * a window's events.
 */
const intervalPages = () => h.requests("page", JOBS).filter(through(BY_TIME))
    .map((request) => [request.query.get("offset"), request.query.get("limit")]).filter(([, limit]) => limit !== "1");

/** The backlog's one page, its four jobs: what is read of the jobs through the interval index while the window is past the cap. */
const BACKLOG_PAGE = [["0", "4"]];

/** The runs of the jobs' interval index read: a window's events, its runs' entries read in one request. */
const windowRuns = () => h.requests("runs", JOBS).filter(through(BY_TIME));

/** Every row index asked by each `runs` request matching `of` since `from`: decoded from the request's `{ runs }`. */
const rowsAsked = (from: number, of: (request: E3Request) => boolean): number[][] => h.requests().slice(from).filter(of).map((request) => {
    const runs = (JSON.parse(new TextDecoder().decode(request.body)) as { runs: number[][] }).runs;
    return runs.flatMap(([row, count]) => Array.from({ length: count! }, (_x, i) => row! + i));
});

/** The rows asked of e3 more than once across the `runs` requests matching `of` since `from`. */
const rowsAskedAgain = (from: number, of: (request: E3Request) => boolean): number[] => {
    const seen = new Set<number>();
    const again: number[] = [];
    for (const rows of rowsAsked(from, of)) {
        for (const row of rows) {
            if (seen.has(row)) again.push(row);
            else seen.add(row);
        }
    }
    return again;
};

/** Whether any event of a window was read through the interval index: a run of it, or a page beyond the backlog's. */
const windowRead = () => windowRuns().length > 0 || intervalPages().length > BACKLOG_PAGE.length;

/** The searches of the jobs' day index — each a range of days, its answer their entries — and its pages. */
const daySearches = () => h.requests().filter((request) => request.kind === "find" && through(BY_DAY)(request));
const dayPages = () => h.requests("page", JOBS).filter(through(BY_DAY));

/** The jobs as e3 holds them now, read as another planner would. */
const readJobs = async () => (await h.read(ex.planWindowJobs)) as ReadonlyMap<string, Job>;

/** The works cut to thirty presses — the count written, its task run again — before a Plan mounts. */
async function thirtyPresses() {
    await h.write(ex.planWindowPressCount, BigInt(PRESSES));
    await h.run();
}

/** Monday 19 October: the day after the fortnight in view, among the two the canvas lays out beyond it. */
const BEYOND = new Date("2026-10-19T00:00:00Z");

/**
 * Another planner's 10,001 proofs, booked before the Plan mounts: each a
 * minute long, the presses taking them in turn from a day's midnight — all of
 * them that day, before six.
 *
 * @param day - The day: Monday 5 October unless given
 * @returns The jobs as they were before them
 */
async function bookProofs(day = FIRST): Promise<ReadonlyMap<string, Job>> {
    const before = await readJobs();
    const jobs = new Map(before);
    const proof = jobs.get("W-0001")!;
    for (let i = 0; i < 10_001; i++) {
        const start = new Date(day.getTime() + Math.floor(i / PRESSES) * MINUTE);
        jobs.set(`X-${String(i).padStart(5, "0")}`, {
            ...proof, title: `Proof ${i}`, press: some(`P-${1001 + (i % PRESSES)}`), start: some(start), end: some(new Date(start.getTime() + MINUTE)),
        });
    }
    await h.patch(ex.planWindowJobs, jobs);
    return before;
}

/**
 * The presses' checks, booked by another planner before the Plan mounts — a
 * kind of their own, read whole: one of Press 1003 on Monday 12 October,
 * two hours long, or, `many`, 10,001 a minute each on the Monday, the presses
 * taking them in turn as they take the proofs.
 *
 * @param many - Whether to book 10,001 of them, past the cap
 */
async function bookChecks(many = false): Promise<void> {
    const proof = (await readJobs()).get("W-0004")!;
    const checks = new Map<string, Job>();
    if (!many) {
        checks.set("C-1", { ...proof, title: "Plate check", start: some(new Date("2026-10-12T06:00:00Z")), end: some(new Date("2026-10-12T08:00:00Z")) });
    } else {
        for (let i = 0; i < 10_001; i++) {
            const start = new Date(FIRST.getTime() + Math.floor(i / PRESSES) * MINUTE);
            checks.set(`C-${String(i).padStart(5, "0")}`, {
                ...proof, title: `Check ${i}`, press: some(`P-${1001 + (i % PRESSES)}`), start: some(start), end: some(new Date(start.getTime() + MINUTE)),
            });
        }
    }
    await h.patch(ex.planWindowRuns, checks);
}

/** What is logged as an error: the Plan's and the paged runtime's say what failed to read. */
let errors: MockInstance<typeof console.error>;

beforeEach(async () => {
    errors = vi.spyOn(console, "error");
    await thirtyPresses();
});
afterEach(() => {
    // Nothing failed to read, not even for a moment: no window, no search, no count.
    const failed = errors.mock.calls.map((call) => call.map(String).join(" "))
        .filter((line) => line.startsWith("[Plan]") || line.startsWith("Data.bindPaged"));
    errors.mockRestore();
    expect(failed).toEqual([]);
});

// ── The Plans ────────────────────────────────────────────────────────────────

/**
 * The jobs on the presses read whole, unbounded — jsdom lays nothing out, so a
 * bounded canvas would mount no row — narrowed through the rail's `job`
 * source over their interval index and their summary, each press's busy share
 * by month.
 */
const summaryPlanOf = (
    sliceKey: string,
    max = TWO_WEEKS,
    resolution: "day" | "week" | "month" | "quarter" = "day",
) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const jobEntries = $.const(Data.bindPaged(ex.planWindowJobs));
    const slice = $.const(Slice.bindRecords(sliceKey, {
        job: { source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time", "plan_window_jobs_by_press_month"] }), fields: { start: { label: "Dates" } }, range: "start" },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max }, resolution, resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        slice: { slice },
        // The presses are the canvas's rows, read whole (#1541).
        data: presses.read(),
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state",
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                entries: jobEntries,
            }),
        },
    });
}))) });

const summaryPlan = summaryPlanOf("plan.cap.summary.dom");

/** The summary Plan opening directly on quarters (20 quarters from `FIRST`), so pressing months narrows its summary runs. */
const quarterSummaryPlan = summaryPlanOf("plan.cap.summary.quarter.dom", new Date("2031-10-01T00:00:00Z"), "quarter");

/** The same, the `job` source over the jobs' interval index alone: no summary to shade them. */
const intervalPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const jobEntries = $.const(Data.bindPaged(ex.planWindowJobs));
    const slice = $.const(Slice.bindRecords("plan.cap.interval.dom", {
        job: { source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        slice: { slice },
        // The presses are the canvas's rows, read whole (#1541).
        data: presses.read(),
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state",
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                entries: jobEntries,
            }),
        },
    });
}))) };

/** The interval Plan with its inspector: a press's row shows its events in the window. */
const inspectedPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const jobEntries = $.const(Data.bindPaged(ex.planWindowJobs));
    const slice = $.const(Slice.bindRecords("plan.cap.inspected.dom", {
        job: { source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        slice: { slice },
        // The presses are the canvas's rows, read whole (#1541).
        data: presses.read(),
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state",
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                entries: jobEntries,
            }),
        },
        inspector: true,
    });
}))) };

/**
 * The inspected Plan, the presses' checks beside the jobs — read whole, a
 * kind of their own on the presses, which keeps a press's row on the canvas
 * while the jobs are hidden — and its library the Series tab, where a viewer
 * hides a kind.
 */
const checkedPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const jobEntries = $.const(Data.bindPaged(ex.planWindowJobs));
    const checks = $.const(Record.bind(ex.planWindowRuns, ["patch"]));
    const slice = $.const(Slice.bindRecords("plan.cap.checked.dom", {
        job: { source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
    }));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        slice: { slice },
        // The presses are the canvas's rows, read whole (#1541).
        data: presses.read(),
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
                resource: { field: "press", of: "presses" },
            }),
        },
        library: [Plan.library.series()],
        inspector: true,
    });
}))) };

/**
 * The jobs read through their day index, with no rail — their backlog through
 * its index, one job by its key through their own entries — and the inspector
 * beside the canvas.
 */
const dayPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const days = $.const(Data.bindPaged(ex.planWindowJobs, { index: "plan_window_jobs_by_day", join: true }));
    const backlog = $.const(Data.bindPaged(ex.planWindowJobs, { index: "plan_window_jobs_unscheduled", join: true }));
    const entries = $.const(Data.bindPaged(ex.planWindowJobs));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        // The presses are the canvas's rows, read whole (#1541).
        data: presses.read(),
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state",
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                window: days, backlogWindow: backlog, entries,
            }),
        },
        inspector: true,
    });
}))) };

/** The day index's Plan, the presses' checks beside the jobs, read whole. */
const dayCheckedPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const days = $.const(Data.bindPaged(ex.planWindowJobs, { index: "plan_window_jobs_by_day", join: true }));
    const backlog = $.const(Data.bindPaged(ex.planWindowJobs, { index: "plan_window_jobs_unscheduled", join: true }));
    const entries = $.const(Data.bindPaged(ex.planWindowJobs));
    const checks = $.const(Record.bind(ex.planWindowRuns, ["patch"]));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        // The presses are the canvas's rows, read whole (#1541).
        data: presses.read(),
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state",
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                window: days, backlogWindow: backlog, entries,
            }),
            check: Schedule.events(checks, {
                name: "Press check", icon: "screwdriver-wrench", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" },
            }),
        },
        inspector: true,
    });
}))) };

/** The jobs read whole: no rail, the record bound alone. */
const wholePlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    return Plan({
        axis: Plan.axis({ window: { min: FIRST, max: TWO_WEEKS }, resolution: "day", resolutions: ["day", "week", "month", "quarter"], now: NOW }),
        // The presses are the canvas's rows, read whole (#1541).
        data: presses.read(),
        series: [Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name, sub: (p) => some(p.hall) })],
        events: {
            job: Schedule.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" }, state: "state",
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
            }),
        },
    });
}))) };

// ── What the canvas draws ────────────────────────────────────────────────────

/** A press's row: its own, which its jobs draw on. */
const pressRow = (key: string) => entry("presses", key);
/** A press's row, drawn. */
const rowOf = (c: HTMLElement, press: string) => c.querySelector<HTMLElement>(rowAt(pressRow(press)))!;
/** A job's bar on a press's row. */
const bar = (c: HTMLElement, key: string, press: string) => c.querySelector<HTMLElement>(`${rowAt(pressRow(press))} ${el("data-run", "job", key)}`);
/** Every event the canvas draws, on any row. */
const eventsDrawn = (c: HTMLElement) => slot(c, "main")!.querySelectorAll("[data-plan-row] [data-run]");
/** An element's name. */
const named = (node: HTMLElement | null) => node?.getAttribute("aria-label") ?? null;
/** The one line over what no period shows (#1799); `null` with none. */
const notice = (c: HTMLElement) => slot(c, "banners")?.querySelector<HTMLElement>('[data-plan-banner="over"]') ?? null;
/** What it says of the jobs. */
const TOO_MANY_JOBS = "Too many print jobs to show at once: pick a shorter range or narrow the filters.";
/** The period the columns take, as the toolbar's segment shows it pressed. */
const periodShown = (c: HTMLElement) => slot(c, "toolbar")!.querySelector('[data-toolbar-item="resolution"] [aria-checked="true"]')?.textContent ?? null;
/** The footer's count of the events in the window. */
const counted = (c: HTMLElement) => slot(c, "footer")!.querySelector('[data-plan-count="events"]')?.textContent ?? null;
/** The inspector pane. */
const pane = (c: HTMLElement) => slot(c, "end")!;
/** One of the inspector's facts, by its name: its value's words; `null` where it shows none. */
const fact = (c: HTMLElement, name: string) => pane(c).querySelector(`[data-fact=${JSON.stringify(name)}]`)?.textContent ?? null;
/** The inspector's line naming the kinds it counts none of; `null` with none. */
const notCounted = (c: HTMLElement) => pane(c).querySelector("[data-inspector-not-counted]")?.textContent ?? null;
/** How many lines the inspector says what it does not count in: one at most. */
const notCountedLines = (c: HTMLElement) => pane(c).querySelectorAll("[data-inspector-not-counted]").length;
/** One of the counts the inspector shows with nothing selected, by its name: its value's words; `null` where it shows none. */
const stat = (c: HTMLElement, name: string) => pane(c).querySelector(`[data-count=${JSON.stringify(name)}]`)?.firstElementChild?.textContent ?? null;
/** The CSS rules emotion emitted for an element's classes in jsdom. */
const rulesOf = (node: HTMLElement) => {
    const names = [...node.classList];
    return [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
        .filter((text) => names.some((name) => text.includes(`.${name}`)))
        .join(" ");
};
/** Selects a press's row by its head, as a planner does: the inspector shows the row. */
async function selectPress(c: HTMLElement, press: string) {
    fireEvent.click(c.querySelector(`${rowAt(pressRow(press))} [role="rowheader"]`)!);
    await settle();
    expect(pane(c).querySelector('[data-plan-inspector="row"]')).not.toBeNull();
}

/** Pans the canvas a day on, `times` over, from Press 1001's row. */
async function panOn(c: HTMLElement, times: number) {
    for (let i = 0; i < times; i++) {
        await act(async () => { fireEvent.keyDown(rowOf(c, "P-1001"), { key: "]" }); });
        await settle();
    }
}

/** Zooms the canvas to a resolution through the toolbar's segment, as a planner does. */
async function zoomTo(c: HTMLElement, resolution: "day" | "week" | "month" | "quarter") {
    const seg = slot(c, "toolbar")!.querySelector<HTMLElement>("[data-plan-seg='resolution']")!;
    const option = [...seg.querySelectorAll<HTMLElement>("[role='radio']")][["day", "week", "month", "quarter"].indexOf(resolution)]!;
    await act(async () => {
        fireEvent.mouseDown(option, { button: 0 });
        fireEvent.click(option);
    });
    await settle();
}

// ============================================================================
// Past the cap, through the rail (#1039)
// ============================================================================

describe("a kind counted past the cap, through its source of the rail (#1039)", () => {
    test("no event of the range is read or drawn; with a summary whose tile divides no day, the columns take months by themselves — the fortnight as it is, nothing said — and each press's share booked shades from the summary (#1799)", async () => {
        await bookProofs();
        const { container: c } = await h.mount(summaryPlan);
        await settle();
        // Saturday 3 to Wednesday 21 October: the proofs and the thirteen jobs of the fortnight, counted — never read. The
        // fortnight gives days, which a month's summary shades none of: the columns are months, and no banner says a thing.
        await waitFor(() => expect(askedOf(SUMMARY).map((asked) => asked.split(" ")[0])).toEqual(["find", "runs"]), { timeout: 10_000 });
        await settle();
        expect(periodShown(c)).toBe("MONTH");
        expect(notice(c)).toBeNull();
        expect(slot(c, "banners")?.querySelector("[data-plan-banner]") ?? null).toBeNull();
        // Press 1001 in October: its 334 proofs a minute each, the brochure run's eight hours, the night catalogue's eight
        // and the ticket books' two — 23.6 of October's 744 hours.
        const october = [...rowOf(c, "P-1001").querySelectorAll<HTMLElement>("[data-cell]")].find((cell) => named(cell)?.startsWith("Oct"));
        expect(named(october ?? null)).toMatch(/\b3% booked/);
        expect(rowOf(c, "P-1001").querySelectorAll("[data-nodata]")).toHaveLength(0);
        expect(eventsDrawn(c)).toHaveLength(0);
        // The interval index served the count, the rail's bounds and the backlog — never a page of the window, nor a run of
        // it — and nothing read the record whole.
        expect(intervalPages()).toEqual(BACKLOG_PAGE);
        expect(windowRuns()).toEqual([]);
        expect(h.requests("read", JOBS)).toEqual([]);
        expect(windowRead()).toBe(false);
        // The footer counts them exactly, from the source, as the rail does.
        expect(counted(c)).toBe("10,014 events");
        // Days pressed are tried again, and as few show nothing: the columns are months again, with nothing said.
        await zoomTo(c, "day");
        await settle();
        expect(periodShown(c)).toBe("MONTH");
        expect(notice(c)).toBeNull();
        expect(eventsDrawn(c)).toHaveLength(0);
    });

    /**
     * 10,001 proofs in October 2026 (past the cap), plus a 72-hour October 2028 job on every second press: outside a
     * month's read range and inside a quarter's, so quarters widen half the presses' summary runs while leaving the
     * other half's unchanged (#1808).
     */
    async function bookProofsAndLater() {
        await bookProofs();
        const withLater = new Map(await readJobs());
        const sample = withLater.get("W-0001")!;
        const laterStart = new Date("2028-10-10T08:00:00Z");
        const laterEnd = new Date("2028-10-13T08:00:00Z");
        for (let i = 0; i < PRESSES; i += 2) {
            withLater.set(`L-${String(i).padStart(3, "0")}`, {
                ...sample, title: `Later ${i}`, press: some(`P-${1001 + i}`), start: some(laterStart), end: some(laterEnd),
            });
        }
        await h.patch(ex.planWindowJobs, withLater);
    }

    test("quarters pressed while months' summary read is on its way gives none of it up and asks e3 for no row twice (#1808)", async () => {
        await bookProofsAndLater();
        const summaryRuns = (request: E3Request) => request.kind === "runs" && through(SUMMARY)(request);
        const summaryFinds = (request: E3Request) => request.kind === "find" && through(SUMMARY)(request);
        const timeFinds = (request: E3Request) => request.kind === "find" && through(BY_TIME)(request);
        const givenUp = (from: number) => h.requests().slice(from).filter((request) => summaryRuns(request) && request.signal.aborted);
        const cellLabels = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-plan-row] [data-cell]")].map((cell) => named(cell));

        // Months' summary read on its way → press quarters while the new interval count and summary searches are held.
        const from = h.requests().length;
        const monthEntries = h.e3.hold(summaryRuns);
        const widened = await h.mount(summaryPlan, { storageKey: "plan-cap-1808-widen" });
        await monthEntries.holding;
        await settle();
        const quarterCount = h.e3.hold(timeFinds);
        const quarterFind = h.e3.hold(summaryFinds);
        await zoomTo(widened.container, "quarter");
        await quarterCount.holding;
        await settle();
        expect(givenUp(from)).toEqual([]);
        expect(monthEntries.held).toBe(1);
        await act(async () => { quarterCount.release(); });
        await quarterFind.holding;
        await settle();
        expect(givenUp(from)).toEqual([]);
        expect(monthEntries.held).toBe(1);
        await act(async () => { quarterFind.release(); });
        await settle();
        expect(givenUp(from)).toEqual([]);
        await act(async () => { monthEntries.release(); });
        await settle();
        await waitFor(() => expect(cellLabels(widened.container).some((label) => label?.includes("Q4 2028"))).toBe(true), { timeout: 10_000 });
        await settle();
        expect(givenUp(from)).toEqual([]);
        const widenedAsked = rowsAsked(from, summaryRuns);
        expect(widenedAsked).toHaveLength(2);
        expect(widenedAsked[0]!.length).toBe(PRESSES);
        expect(widenedAsked[1]!.length).toBe(PRESSES / 2);
        expect(rowsAskedAgain(from, summaryRuns)).toEqual([]);
        const drawnAtQuarter = cellLabels(widened.container);
        // Even press P-1001 keeps its 72-hour October 2028 job in Q4 2028 (3% of the quarter); odd press P-1002 has none there.
        const p1001Q42028 = [...rowOf(widened.container, "P-1001").querySelectorAll<HTMLElement>("[data-cell]")].find((cell) => named(cell)?.includes("Q4 2028"));
        const p1002Q42028 = [...rowOf(widened.container, "P-1002").querySelectorAll<HTMLElement>("[data-cell]")].find((cell) => named(cell)?.includes("Q4 2028"));
        expect(named(p1001Q42028 ?? null)).toMatch(/\b3% booked/);
        expect(named(p1002Q42028 ?? null)).toMatch(/\b0% booked/);
        widened.unmount();

        // A fresh mount (its own Slice key) with nothing held renders the exact same quarter shading.
        const fresh = await h.mount(summaryPlanOf("plan.cap.summary.fresh.dom"), { storageKey: "plan-cap-1808-fresh" });
        await waitFor(() => expect(periodShown(fresh.container)).toBe("MONTH"), { timeout: 10_000 });
        await settle();
        await zoomTo(fresh.container, "quarter");
        await waitFor(() => expect(cellLabels(fresh.container)).toEqual(drawnAtQuarter), { timeout: 10_000 });
        fresh.unmount();
    });

    test("months pressed while quarters' summary read is on its way gives none of it up and reads its rows wholly through it (#1808)", async () => {
        await bookProofsAndLater();
        const summaryRuns = (request: E3Request) => request.kind === "runs" && through(SUMMARY)(request);
        const summaryFinds = (request: E3Request) => request.kind === "find" && through(SUMMARY)(request);
        const timeFinds = (request: E3Request) => request.kind === "find" && through(BY_TIME)(request);
        const givenUp = (from: number) => h.requests().slice(from).filter((request) => summaryRuns(request) && request.signal.aborted);

        // Quarters' summary read on its way → press months: months' rows are all inside quarters' read, so e3 is asked
        // for nothing more and quarters' read is never given up.
        const from = h.requests().length;
        const quarterEntries = h.e3.hold(summaryRuns);
        const narrowed = await h.mount(quarterSummaryPlan, { storageKey: "plan-cap-1808-narrow" });
        await quarterEntries.holding;
        await settle();
        const monthCount = h.e3.hold(timeFinds);
        const monthFind = h.e3.hold(summaryFinds);
        await zoomTo(narrowed.container, "month");
        await monthCount.holding;
        await settle();
        expect(givenUp(from)).toEqual([]);
        expect(quarterEntries.held).toBe(1);
        await act(async () => { monthCount.release(); });
        await monthFind.holding;
        await settle();
        expect(givenUp(from)).toEqual([]);
        expect(quarterEntries.held).toBe(1);
        await act(async () => { monthFind.release(); });
        await settle();
        expect(givenUp(from)).toEqual([]);
        await act(async () => { quarterEntries.release(); });
        await settle();
        await waitFor(() => {
            const oct = [...rowOf(narrowed.container, "P-1001").querySelectorAll<HTMLElement>("[data-cell]")].find((cell) => named(cell)?.startsWith("Oct"));
            expect(named(oct ?? null)).toMatch(/\b3% booked/);
        }, { timeout: 10_000 });
        expect(givenUp(from)).toEqual([]);
        expect(rowsAsked(from, summaryRuns)).toHaveLength(1);
        expect(rowsAskedAgain(from, summaryRuns)).toEqual([]);
        narrowed.unmount();
    });

    test("with no summary, the rows are hatched and one plain line says there are too many to show; a pan that leaves the proofs behind reads the events of the range and draws them", async () => {
        await bookProofs();
        const { container: c } = await h.mount(intervalPlan);
        await settle();
        expect(notice(c)?.textContent).toBe(TOO_MANY_JOBS);
        // No period shows them: the columns keep the fortnight's days.
        expect(periodShown(c)).toBe("DAY");
        expect(eventsDrawn(c)).toHaveLength(0);
        expect(rowOf(c, "P-1001").querySelectorAll("[data-nodata]").length).toBeGreaterThan(0);
        expect(intervalPages()).toEqual(BACKLOG_PAGE);
        expect(windowRead()).toBe(false);
        // A day on, Sunday 4 to Thursday 22: the proofs still in the range, counted again — still nothing read.
        await panOn(c, 1);
        expect(notice(c)).not.toBeNull();
        expect(eventsDrawn(c)).toHaveLength(0);
        expect(windowRead()).toBe(false);
        // Two days more, Tuesday 6 to Saturday 24: the proofs behind it, the range within the cap — its events read, and drawn.
        await panOn(c, 2);
        await waitFor(() => expect(bar(c, "W-0004", "P-1003")).not.toBeNull(), { timeout: 10_000 });
        expect(notice(c)).toBeNull();
        expect(rowOf(c, "P-1001").querySelectorAll("[data-nodata]")).toHaveLength(0);
        expect(windowRead()).toBe(true);
        expect(h.requests("read", JOBS)).toEqual([]);
    });

    test("past the cap over the range the canvas reads, though the window in view holds few: the footer counts the window's events, and reads none of them", async () => {
        // The proofs on Monday 19 October: past the fortnight in view, in the days the canvas lays out beyond it.
        await bookProofs(BEYOND);
        const { container: c } = await h.mount(intervalPlan);
        await settle();
        expect(notice(c)?.textContent).toBe(TOO_MANY_JOBS);
        // The fortnight's thirteen, counted through the rail as it counts them — and no event of it read for the count.
        expect(counted(c)).toBe("13 events");
        expect(intervalPages()).toEqual(BACKLOG_PAGE);
        expect(windowRead()).toBe(false);
        expect(eventsDrawn(c)).toHaveLength(0);
    });

    test("a press's row in the inspector counts none of its events and says they are not counted — never 0 — reading none of them; within the cap it counts them over the window", async () => {
        const before = await bookProofs();
        const { container: c } = await h.mount(inspectedPlan);
        await settle();
        // Press 1003, whose course handbooks run in the fortnight: the row's facts.
        fireEvent.click(c.querySelector(`${rowAt(pressRow("P-1003"))} [role="rowheader"]`)!);
        await settle();
        expect(pane(c).querySelector('[data-plan-inspector="row"]')).not.toBeNull();
        // No count of 0: the jobs not counted, and why — padded with the inspector's section padding (#1818).
        expect(fact(c, "events")).toBeNull();
        expect(fact(c, "hours")).toBeNull();
        expect(notCounted(c)).toBe("Print jobs not counted: too many in view");
        const inspectorRecipe = system.getSlotRecipe("planInspector") as { base: Record<string, Record<string, unknown>> };
        expect(inspectorRecipe.base.notice).toMatchObject({ padding: "{spacing.4}", paddingY: "{spacing.3}", borderBottomWidth: "1px" });
        const rowNoticeRules = rulesOf(pane(c).querySelector<HTMLElement>("[data-inspector-not-counted]")!);
        expect(rowNoticeRules).toMatch(/padding:\s*var\(--chakra-spacing-4\)/);
        expect(rowNoticeRules).toMatch(/border-bottom-width:\s*1px/);
        // None of its events is read for the row: no page of the window, nor a run of it.
        expect(intervalPages()).toEqual(BACKLOG_PAGE);
        expect(windowRead()).toBe(false);
        // Another planner takes the proofs away: the jobs within the cap, read over the window, the row counting them.
        await h.patch(ex.planWindowJobs, new Map(before));
        await waitFor(() => expect(fact(c, "events")).toBe("1"), { timeout: 10_000 });
        // The course handbooks, from Wednesday 7 October 06:00 to Friday 9 October 18:00.
        expect(fact(c, "hours")).toBe("60");
        expect(notCounted(c)).toBeNull();
        expect(windowRead()).toBe(true);
    });

    test("nothing selected, past the cap: the window's events counted, the jobs' hours not — said so, in one line — beside the checks' hours; within the cap the jobs' hours are counted as before", async () => {
        const before = await bookProofs();
        await bookChecks();
        const { container: c } = await h.mount(checkedPlan);
        await settle();
        // The proofs, the fortnight's thirteen jobs and the check, counted — the jobs exactly, through the rail.
        expect(stat(c, "events")).toBe("10,015");
        // The hours of the kinds read: the check's two. The jobs' are not counted, and the pane says so — never as none.
        expect(stat(c, "hours")).toBe("2");
        expect(notCounted(c)).toBe("Print job hours not counted: too many in view");
        expect(notCountedLines(c)).toBe(1);
        // The "hours not counted" notice carries the inspector's padded notice slot, not the unpadded hint (#1818).
        const noticeEl = pane(c).querySelector<HTMLElement>("[data-inspector-not-counted]")!;
        const hintEl = pane(c).querySelector<HTMLElement>("li")!;
        expect(noticeEl.className).not.toBe(hintEl.className);
        expect(rulesOf(noticeEl)).toMatch(/padding:\s*var\(--chakra-spacing-4\)/);
        expect(rulesOf(noticeEl)).toMatch(/border-bottom-width:\s*1px/);
        expect(windowRead()).toBe(false);
        // Another planner takes the proofs away: the jobs within the cap, read over the window, their hours counted — the
        // thirteen jobs' 169 and the check's two.
        await h.patch(ex.planWindowJobs, new Map(before));
        await waitFor(() => expect(stat(c, "events")).toBe("14"), { timeout: 10_000 });
        expect(stat(c, "hours")).toBe("171");
        expect(notCounted(c)).toBeNull();
    });

    test("hidden in the Series tab, a kind is in no figure, within the cap or past it: the footer, the pane and a press's row count the checks alone, and nothing says the jobs are not counted", async () => {
        await bookChecks();
        // The viewer hides the jobs in the Series tab, kept as it keeps them.
        localStorage.setItem(keptName("plan.series"), JSON.stringify(["events.job"]));
        const { container: c } = await h.mount(checkedPlan);
        await settle();
        // Within the cap: the jobs are no part of what the canvas shows — the check alone is counted, nothing said of them.
        const checkAlone = () => {
            expect(counted(c)).toBe("1 event");
            expect(notCounted(c)).toBeNull();
        };
        checkAlone();
        expect(stat(c, "events")).toBe("1");
        expect(stat(c, "hours")).toBe("2");
        // Press 1003's row, the course handbooks on it hidden: the check's figures alone.
        await selectPress(c, "P-1003");
        const rowOfCheck = () => {
            expect(fact(c, "events")).toBe("1");
            expect(fact(c, "hours")).toBe("2");
            expect(notCounted(c)).toBeNull();
        };
        rowOfCheck();
        // Another planner books the proofs: the jobs past the cap, counted first again — still in no figure, nothing said.
        const asked = askedOf(BY_TIME).length;
        await bookProofs();
        await waitFor(() => expect(askedOf(BY_TIME).length).toBeGreaterThan(asked), { timeout: 10_000 });
        await settle();
        rowOfCheck();
        checkAlone();
    });
});

// ============================================================================
// Past the cap, held whole (#1039)
// ============================================================================

describe("a kind held whole, counted in memory (#1039)", () => {
    test("draws the same past the cap: its rows hatched and the line, no event drawn; within it — the proofs taken away — its events", async () => {
        const before = await bookProofs();
        const { container: c } = await h.mount(wholePlan);
        await settle();
        expect(notice(c)?.textContent).toBe(TOO_MANY_JOBS);
        expect(eventsDrawn(c)).toHaveLength(0);
        expect(rowOf(c, "P-1001").querySelectorAll("[data-nodata]").length).toBeGreaterThan(0);
        expect(counted(c)).toBe("10,014 events");
        // Another planner takes the proofs away — a Plan with no rail holds a window no key moves: the fortnight's thirteen
        // jobs, within the cap, draw.
        await h.patch(ex.planWindowJobs, new Map(before));
        await waitFor(() => expect(bar(c, "W-0004", "P-1003")).not.toBeNull(), { timeout: 10_000 });
        expect(notice(c)).toBeNull();
        expect(rowOf(c, "P-1001").querySelectorAll("[data-nodata]")).toHaveLength(0);
        expect(counted(c)).toBe("13 events");
    });
});

// ============================================================================
// Past the cap, through its day index (#1039)
// ============================================================================

describe("a kind read through its day index, counted by the days its events run on (#1039)", () => {
    test("past the cap no page of its day index is read: its rows hatched, and its events not counted — the line, the footer and the inspector say so, never a number; within it, its days are read and its events counted", async () => {
        const before = await bookProofs();
        const { container: c } = await h.mount(dayPlan);
        await settle();
        // Saturday 3 to Wednesday 21 October: the proofs a day each, and the fortnight's jobs a day for each they run on —
        // 10,018 entries, past the cap, and no number of its events: the line says too many, and counts none.
        expect(notice(c)?.textContent).toBe(TOO_MANY_JOBS);
        expect(eventsDrawn(c)).toHaveLength(0);
        expect(rowOf(c, "P-1001").querySelectorAll("[data-nodata]").length).toBeGreaterThan(0);
        expect(counted(c)).toBe("print jobs not counted");
        // Nothing selected: no count of the events nor of their hours, and the inspector says why, in one line.
        expect(stat(c, "events")).toBeNull();
        expect(stat(c, "hours")).toBeNull();
        expect(notCounted(c)).toBe("Print jobs not counted: too many in view");
        expect(notCountedLines(c)).toBe(1);
        // The day index sought over the days the canvas reads — the search its read asks first, bounded at the range's
        // end, whose answer is their count — and no page of it read.
        expect(daySearches().length).toBeGreaterThan(0);
        expect(daySearches().every((request) => request.query.getAll("to").length === 1)).toBe(true);
        expect(dayPages()).toEqual([]);
        expect(h.requests("read", JOBS)).toEqual([]);
        // Another planner takes the proofs away: the days within the cap, read, the fortnight's jobs drawn and counted.
        await h.patch(ex.planWindowJobs, new Map(before));
        await waitFor(() => expect(bar(c, "W-0004", "P-1003")).not.toBeNull(), { timeout: 10_000 });
        expect(notice(c)).toBeNull();
        expect(counted(c)).toBe("13 events");
        expect(notCounted(c)).toBeNull();
        expect(dayPages().length).toBeGreaterThan(0);
    });

    test("beside a kind past the cap in memory, the pane says in one line what it does not count: the jobs, and the checks' hours — the checks' events counted, and no hours at all", async () => {
        await bookProofs();
        await bookChecks(true);
        const { container: c } = await h.mount(dayCheckedPlan);
        await settle();
        // The checks counted in memory, exactly; the jobs not — the footer names them.
        expect(stat(c, "events")).toBe("10,001");
        expect(counted(c)).toBe("10,001 events, print jobs not counted");
        // No kind's hours read: no hours, never 0 — and one line for both.
        expect(stat(c, "hours")).toBeNull();
        expect(notCounted(c)).toBe("Print jobs and Press check hours not counted: too many in view");
        expect(notCountedLines(c)).toBe(1);
    });
});
