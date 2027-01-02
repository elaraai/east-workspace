/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The Calendar counting every event kind before one of its events is read
 * (#1424), over the windows example's records on e3 itself: thirty presses read
 * whole, and the print jobs on them — narrowed through the rail's interval
 * index, beside their summary or alone, or read whole. Another planner books
 * 10,001 proofs on Monday 5 October, which put every window holding that day
 * past the 10,000 events a Calendar draws. What each request asked is read
 * from the harness's request log; another planner's write is a real commit.
 *
 * - Past the cap no event of the window is read: the interval index serves its
 *   count and the backlog — never a page or a run of the window — and no event
 *   draws. On the timeline at Week the summary, a month at a time, shades no
 *   week: each press's row is hatched, and the banner says how many events
 *   there are and that the timeline at Month shows where they fall. At Month,
 *   each press's share of each month booked shades its row, read from the
 *   summary in two requests.
 * - With no summary, the rows are hatched and the banner says to narrow the
 *   filters or choose a shorter period; a day that leaves the proofs behind is
 *   within the cap, and its events are read and drawn.
 * - A kind held whole is counted in memory, and draws the same.
 * - No figure counts a kind past the cap as none: a press's booked hours say
 *   they are not counted, as do a day's count and the toolbar's.
 * - Search Records finds an event past the cap by its key, and a pick of it
 *   goes to it and draws it where it is, read by its key alone — selected and
 *   given the keyboard there — the window still unread (#1398).
 * - Past the cap an event Search Records draws alone wears no colour of Colour
 *   by, and the colours' legend says to zoom in, once every kind they are of is
 *   past it (#2172).
 */
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { East, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Calendar, Color, Data, Record } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-windows";
import { PrintJob } from "@elaraai/e3-ui/examples/plan/plan-events";
import type { TreePath } from "@elaraai/e3-types";
import { act, e3Harness, settle, slot } from "../e3-web-mount.test-utils.js";
import type { E3Request } from "../e3-web.test-utils.js";
import { colorEntries, colorLegend } from "../shared/color/color-by.test-utils.js";
import { eventKey, resourceKey } from "./model.js";
import "./index.js";

const h = e3Harness({ "plan/plan-windows": ex }, { main: "data-calendar-main" });

type Job = ValueTypeOf<typeof PrintJob>;

/** Monday 5 October 2026: the day the proofs are booked on, and the day the Calendar opens on. */
const MONDAY = new Date("2026-10-05T00:00:00Z");
const NOW = new Date("2026-10-14T09:00:00Z");
const MINUTE = 60_000;
/** How many presses the works runs here: thirty, read whole. */
const PRESSES = 30;

// ── The records, and what the Calendar asks e3 of them ───────────────────────

/** A dataset's path as e3's requests name it: its fields, joined by dots. */
const pathText = (path: TreePath) => path.map((step) => step.value).join(".");
/** The jobs' record, as e3's requests name it. */
const JOBS = pathText(ex.planWindowJobs.path as TreePath);
/** The jobs' interval index and their summary, each press's busy share by month. */
const BY_TIME = ex.planWindowJobs.indexes.plan_window_jobs_by_time;
const SUMMARY = ex.planWindowJobs.indexes.plan_window_jobs_by_press_month;

/** Whether a request reads the jobs through one of their indexes. */
const through = (index: { readonly name: string }) => (request: E3Request) =>
    request.dataset === JOBS && (request.query.get("index") ?? undefined) === index.name;
/** What one of the jobs' indexes was asked: each request's kind. */
const askedOf = (index: { readonly name: string }) => h.requests().filter(through(index)).map((request) => request.kind);
/** The pages read of the jobs through their interval index, each its offset and limit, but the rail's range bounds. */
const intervalPages = () => h.requests("page", JOBS).filter(through(BY_TIME))
    .map((request) => [request.query.get("offset"), request.query.get("limit")]).filter(([, limit]) => limit !== "1");
/** The backlog's one page, its four jobs: what is read of the jobs through the interval index while the window is past the cap. */
const BACKLOG_PAGE = [["0", "4"]];
/** Whether any event of a window was read through the interval index: a run of it, or a page beyond the backlog's. */
const windowRead = () => h.requests("runs", JOBS).filter(through(BY_TIME)).length > 0 || intervalPages().length > BACKLOG_PAGE.length;

/** The jobs as e3 holds them now, read as another planner would. */
const readJobs = async () => (await h.read(ex.planWindowJobs)) as ReadonlyMap<string, Job>;

/** The works cut to thirty presses — the count written, its task run again — before a Calendar mounts. */
async function thirtyPresses() {
    await h.write(ex.planWindowPressCount, BigInt(PRESSES));
    await h.run();
}

/**
 * Another planner's 10,001 proofs, booked before the Calendar mounts: each a
 * minute long, the presses taking them in turn from Monday's midnight — all of
 * them that day, before six.
 *
 * @returns The jobs as they were before them
 */
async function bookProofs(): Promise<ReadonlyMap<string, Job>> {
    const before = await readJobs();
    const jobs = new Map(before);
    const proof = jobs.get("W-0001")!;
    for (let i = 0; i < 10_001; i++) {
        const start = new Date(MONDAY.getTime() + Math.floor(i / PRESSES) * MINUTE);
        jobs.set(`X-${String(i).padStart(5, "0")}`, {
            ...proof, title: `Proof ${i}`, press: some(`P-${1001 + (i % PRESSES)}`), start: some(start), end: some(new Date(start.getTime() + MINUTE)),
        });
    }
    await h.patch(ex.planWindowJobs, jobs);
    return before;
}

/** What is logged as an error: the Calendar and the paged runtime say what failed to read. */
let errors: MockInstance<typeof console.error>;

beforeEach(async () => {
    errors = vi.spyOn(console, "error");
    await thirtyPresses();
});
afterEach(() => {
    // Nothing failed to read, not even for a moment.
    const failed = errors.mock.calls.map((call) => call.map(String).join(" "))
        .filter((line) => line.startsWith("[Calendar]") || line.startsWith("Data.bindPaged"));
    errors.mockRestore();
    expect(failed).toEqual([]);
});

// ── The Calendars ────────────────────────────────────────────────────────────

/** The jobs on the presses read whole, narrowed through the rail's `job` source over their interval index and their summary, on the timeline at Week. */
const summaryCalendar = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const entries = $.const(Data.bindPaged(ex.planWindowJobs));
    const slice = $.const(Slice.bindRecords("calendar.cap.summary.dom", {
        job: { source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time", "plan_window_jobs_by_press_month"] }), fields: { start: { label: "Dates" } }, range: "start" },
    }));
    return Calendar({
        slice: { slice },
        resources: { presses: Calendar.resources(presses.read(), { name: "Presses", icon: "print", label: (p) => p.name }) },
        events: {
            job: Calendar.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" },
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                entries,
            }),
        },
        library: [Calendar.library.backlog()],
        view: { layout: "timeline", period: "week", date: MONDAY }, now: NOW,
    });
}))) };

/** The same, the `job` source over the jobs' interval index alone: no summary to shade them. */
const intervalCalendar = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const entries = $.const(Data.bindPaged(ex.planWindowJobs));
    const slice = $.const(Slice.bindRecords("calendar.cap.interval.dom", {
        job: { source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
    }));
    return Calendar({
        slice: { slice },
        resources: { presses: Calendar.resources(presses.read(), { name: "Presses", icon: "print", label: (p) => p.name }) },
        events: {
            job: Calendar.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" },
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                entries,
            }),
        },
        view: { layout: "timeline", period: "week", date: MONDAY }, now: NOW,
    });
}))) };

/** The jobs read whole: no rail, the record bound alone. */
const wholeCalendar = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    return Calendar({
        resources: { presses: Calendar.resources(presses.read(), { name: "Presses", icon: "print", label: (p) => p.name }) },
        events: {
            job: Calendar.events(jobs, {
                name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                resource: { field: "press", of: "presses" },
                backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
            }),
        },
        view: { layout: "timeline", period: "week", date: MONDAY }, now: NOW,
    });
}))) };

/**
 * The jobs on Monday, narrowed through the rail and coloured by their stock; with `both`, beside them a second kind under the same
 * colouring, over the stock jobs, a record of the same jobs that no proof is booked in.
 */
const colorCapCalendar = (both: boolean) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.const(Data.bind(ex.planWindowPresses));
    const jobs = $.const(Record.bind(ex.planWindowJobs, ["patch"]));
    const stocked = $.const(Record.bind(ex.planStockJobs, ["patch"]));
    const entries = $.const(Data.bindPaged(ex.planWindowJobs));
    const slice = $.const(Slice.bindRecords("calendar.cap.color.dom", {
        job: { source: Data.bindPaged(ex.planWindowJobs, { indexes: ["plan_window_jobs_by_time"] }), fields: { start: { label: "Dates" } }, range: "start" },
    }));
    const stock = { stock: Color.category(PrintJob, "stock", { label: "Stock" }) };
    const kind = { icon: "file-lines", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" } } as const;
    return Calendar({
        slice: { slice },
        resources: { presses: Calendar.resources(presses.read(), { name: "Presses", icon: "print", label: (p) => p.name }) },
        events: {
            job: Calendar.events(jobs, { ...kind, name: "Print job", entries, color: stock }),
            ...(both ? { stocked: Calendar.events(stocked, { ...kind, name: "Stock job", color: stock }) } : {}),
        },
        initialColor: "stock", view: { period: "day", date: MONDAY }, now: NOW,
    });
}))) });

// ── What the Calendar draws ──────────────────────────────────────────────────

/** A press's timeline row. */
const pressRow = (c: HTMLElement, press: string) => c.querySelector<HTMLElement>(`[data-calendar-resource-row=${JSON.stringify(resourceKey({ kind: "presses", key: press }))}]`);
/** Every event the Calendar draws. */
const eventsDrawn = (c: HTMLElement) => slot(c, "main").querySelectorAll("[data-calendar-event]");
/** A job's event, where it draws. */
const jobEvent = (c: HTMLElement, key: string) => c.querySelector(`[data-calendar-event=${JSON.stringify(eventKey({ kind: "job", key }))}]`);
/** The jobs' notice: the banner saying how many events there are, and what shows them; `null` with none. */
const notice = (c: HTMLElement) => slot(c, "banners")?.querySelector<HTMLElement>('[data-calendar-banner="cells"][data-calendar-kind="job"]') ?? null;
/** The hatch on a press's row: the periods no summary shades. */
const hatched = (row: HTMLElement | null) => row?.querySelectorAll("[data-calendar-shade][data-nodata]").length ?? 0;
/** The bars on a press's row: each period's share booked, by its words. */
const bars = (row: HTMLElement | null) => [...row?.querySelectorAll<HTMLElement>("[data-calendar-shade]:not([data-nodata])") ?? []].map((bar) => bar.getAttribute("aria-label"));
/** The window a timeline shows, as its rows' plots carry it. */
function windowOf(c: HTMLElement): { from: Date; to: Date } {
    const cell = c.querySelector<HTMLElement>("[data-calendar-timeline] [data-calendar-cell]")!;
    return { from: new Date(Number(cell.dataset["calendarFrom"])), to: new Date(Number(cell.dataset["calendarTo"])) };
}
/** Presses a toolbar control, as a planner does, and settles. */
async function press(c: HTMLElement, role: "radio" | "button", name: string) {
    await act(async () => { fireEvent.click(within(slot(c, "toolbar")).getByRole(role, { name })); });
    await settle();
}

// ============================================================================
// Past the cap, through the rail (#1424)
// ============================================================================

describe("a kind counted past the cap, through its source of the rail (#1424)", () => {
    test("no event of the window is read or drawn: at Week the rows are hatched and the banner names the events and the period that shades them; at Month, each press's share of each month booked, from the summary in two requests", async () => {
        await bookProofs();
        const { container: c } = await h.mount(summaryCalendar, { storageKey: "cap-summary" });
        await settle();
        // The timeline's window at Week, the week of Monday 5 October it shows (ruled 9 Nov 2026): the proofs, and the six
        // jobs that week — the brochure run, the night catalogue, the museum guide, the course handbooks, the timetables and
        // the gift boxes — counted, never read.
        expect(windowOf(c)).toEqual({ from: MONDAY, to: new Date("2026-10-12T00:00:00Z") });
        expect(notice(c)?.textContent).toContain("10,007 print job events in view");
        expect(notice(c)?.textContent).toContain("open the timeline at Month to see where they fall");
        expect(eventsDrawn(c)).toHaveLength(0);
        expect(hatched(pressRow(c, "P-1001"))).toBeGreaterThan(0);
        expect(hatched(pressRow(c, "P-1010"))).toBeGreaterThan(0);
        // The interval index served the count and the backlog — never a page of the window, nor a run of it — and nothing
        // read the record whole; the summary, which shades no week, was asked nothing.
        expect(intervalPages()).toEqual(BACKLOG_PAGE);
        expect(windowRead()).toBe(false);
        expect(h.requests("read", JOBS)).toEqual([]);
        expect(askedOf(SUMMARY)).toEqual([]);
        // No figure counts the jobs as none: a press's booked hours say so — alone, these presses having no meta: no
        // separator stands before nothing.
        expect(pressRow(c, "P-1001")!.querySelector("[data-calendar-booked]")?.textContent).toBe("hours not counted");
        // At Month: the summary's cells, two requests, and each press's share of each month booked.
        await press(c, "radio", "Month");
        await waitFor(() => expect(askedOf(SUMMARY)).toEqual(["find", "runs"]), { timeout: 10_000 });
        await settle();
        expect(notice(c)).toBeNull();
        // Press 1001 in October: its 334 proofs a minute each, the brochure run's eight hours, the night catalogue's eight
        // and the ticket books' two — 23.6 of October's 744 hours.
        expect(bars(pressRow(c, "P-1001"))).toContain("3% booked");
        expect(hatched(pressRow(c, "P-1001"))).toBe(0);
        expect(eventsDrawn(c)).toHaveLength(0);
        expect(windowRead()).toBe(false);
    });

    test("a time grid has no resource to shade: the banner says so, and each day's count names the jobs it does not count — never 0", async () => {
        await bookProofs();
        const { container: c } = await h.mount(summaryCalendar, { storageKey: "cap-grid" });
        await settle();
        await press(c, "radio", "Calendar");
        expect(notice(c)?.textContent).toContain("print job events in view");
        expect(eventsDrawn(c)).toHaveLength(0);
        const days = [...slot(c, "main").querySelectorAll("[data-calendar-day-count]")].map((day) => day.textContent);
        expect(days.length).toBe(7);
        expect(new Set(days)).toEqual(new Set(["print jobs not counted"]));
        expect(windowRead()).toBe(false);
    });

    test("with no summary, the rows are hatched and the banner says to narrow the filters or choose a shorter period; a day the proofs leave behind is read and drawn", async () => {
        await bookProofs();
        const { container: c } = await h.mount(intervalCalendar, { storageKey: "cap-interval" });
        await settle();
        expect(notice(c)?.textContent).toContain("Too many to draw here: narrow the filters, or choose a shorter period.");
        expect(eventsDrawn(c)).toHaveLength(0);
        expect(hatched(pressRow(c, "P-1001"))).toBeGreaterThan(0);
        expect(windowRead()).toBe(false);
        // The time grid at Day, on Monday: the proofs still in it, counted — still nothing read.
        await press(c, "radio", "Calendar");
        await press(c, "radio", "Day");
        expect(notice(c)).not.toBeNull();
        expect(eventsDrawn(c)).toHaveLength(0);
        expect(windowRead()).toBe(false);
        // A day on, Tuesday: the proofs behind it, the window within the cap — its events read, and drawn.
        await press(c, "button", "Next day");
        await waitFor(() => expect(jobEvent(c, "W-0003")).not.toBeNull(), { timeout: 10_000 });
        expect(jobEvent(c, "W-0002")).not.toBeNull();
        expect(notice(c)).toBeNull();
        expect(windowRead()).toBe(true);
        expect(h.requests("read", JOBS)).toEqual([]);
        // Its count: the night catalogue carried in from Monday, and the museum guide.
        expect(slot(c, "main").querySelector("[data-calendar-day-count]")?.textContent).toBe("2 events");
    });
});

// ============================================================================
// Past the cap, held whole (#1424)
// ============================================================================

describe("a kind held whole, counted in memory (#1424)", () => {
    test("draws the same past the cap: its rows hatched, the banner, no event drawn, and the toolbar's count names the jobs it does not count; the proofs taken away, its events", async () => {
        const before = await bookProofs();
        const { container: c } = await h.mount(wholeCalendar, { storageKey: "cap-whole" });
        await settle();
        expect(notice(c)?.textContent).toContain("print job events in view");
        expect(notice(c)?.textContent).toContain("Too many to draw here: narrow the filters, or choose a shorter period.");
        expect(eventsDrawn(c)).toHaveLength(0);
        expect(hatched(pressRow(c, "P-1001"))).toBeGreaterThan(0);
        expect(slot(c, "toolbar").querySelector("[data-calendar-count]")?.textContent).toBe("print jobs not counted");
        // Another planner takes the proofs away: the window within the cap, its events drawn.
        await h.patch(ex.planWindowJobs, new Map(before));
        await waitFor(() => expect(jobEvent(c, "W-0004")).not.toBeNull(), { timeout: 10_000 });
        expect(notice(c)).toBeNull();
        expect(hatched(pressRow(c, "P-1001"))).toBe(0);
        expect(slot(c, "toolbar").querySelector("[data-calendar-count]")?.textContent).toMatch(/^\d+ events$/);
    });
});

// ============================================================================
// Search Records past the cap (#1398)
// ============================================================================

/** Search Records' box, in the toolbar's row. */
const searchBox = (c: HTMLElement) => slot(c, "toolbar").querySelector<HTMLElement>("[data-toolbar-item='seek'] [data-part='dataset-key-search']")!;
/** The box's list — the listbox its input controls — its lines as they read. */
const lines = (c: HTMLElement) => {
    const list = document.getElementById(searchBox(c).querySelector("input")!.getAttribute("aria-controls") ?? "");
    return list === null ? [] : [...list.querySelectorAll('[role="option"]')].map((option) => option.textContent ?? "");
};
/**
 * A query put in the box at once, as a paste is: one input event, with no keystrokes of user-event's, whose own `change`
 * as the box loses the focus — to the event a pick hands the keyboard to, inside React's commit — would open an `act`
 * inside the commit.
 */
async function pasteIntoSearch(c: HTMLElement, typed: string) {
    const input = searchBox(c).querySelector<HTMLInputElement>("input")!;
    await act(async () => { input.focus(); fireEvent.input(input, { target: { value: typed } }); });
    await settle();
}

describe("Search Records past the cap (#1398)", () => {
    test("a pick of an event of a kind past the cap goes to it and draws it where it is — read by its key, the window still unread — selected and given the keyboard there", async () => {
        await bookProofs();
        const { container: c } = await h.mount(summaryCalendar, { storageKey: "cap-find" });
        await settle();
        // The time grid at Day, on Monday: the proofs in it, past the cap — none drawn.
        await press(c, "radio", "Calendar");
        await press(c, "radio", "Day");
        expect(notice(c)).not.toBeNull();
        expect(eventsDrawn(c)).toHaveLength(0);
        // The sixth proof, found by its key: Monday at midnight, on Press 1006.
        await pasteIntoSearch(c, "X-00005");
        await waitFor(() => expect(lines(c)).toEqual(["X-00005 · Proof 5 · Print job · Mon, Oct 5, 2026 00:00"]), { timeout: 10_000 });
        await act(async () => { fireEvent.keyDown(searchBox(c).querySelector("input")!, { key: "Enter" }); });
        await settle();
        // Drawn where it is, alone, selected, and the keyboard on it.
        await waitFor(() => expect(jobEvent(c, "X-00005")?.getAttribute("aria-pressed")).toBe("true"), { timeout: 10_000 });
        await waitFor(() => expect(document.activeElement).toBe(jobEvent(c, "X-00005")));
        expect(eventsDrawn(c)).toHaveLength(1);
        // Still past the cap: the banner says so, and nothing of the window was read — the proof by its key alone.
        expect(notice(c)).not.toBeNull();
        expect(windowRead()).toBe(false);
        expect(h.requests("read", JOBS)).toEqual([]);
    });
});

// ============================================================================
// Colour by past the cap (#2172)
// ============================================================================

describe("Colour by past the cap (#2172)", () => {
    test("with the one kind it is of past the cap, the legend says to zoom in, and an event Search Records draws alone wears no colour; a day the proofs leave behind has both", async () => {
        await bookProofs();
        const { container: c } = await h.mount(colorCapCalendar(false), { storageKey: "cap-color" });
        await settle();
        expect([eventsDrawn(c).length, colorLegend(c)!.textContent, colorEntries(c).length]).toEqual([0, "StockZoom in for the colours", 0]);
        await press(c, "radio", "Day");
        await pasteIntoSearch(c, "X-00005");
        await waitFor(() => expect(lines(c)).toHaveLength(1), { timeout: 10_000 });
        await act(async () => { fireEvent.keyDown(searchBox(c).querySelector("input")!, { key: "Enter" }); });
        await settle();
        await waitFor(() => expect(jobEvent(c, "X-00005")).not.toBeNull(), { timeout: 10_000 });
        expect(c.querySelectorAll("[data-item-color], [data-item-swatch]")).toHaveLength(0);
        await press(c, "button", "Next day");
        await waitFor(() => expect(jobEvent(c, "W-0003")).not.toBeNull(), { timeout: 10_000 });
        expect([notice(c), colorEntries(c).length, jobEvent(c, "W-0003")!.getAttribute("data-item-color")]).toEqual([null, 3, "value"]);
    });

    test("with another kind it is of within the cap, that one's events have their colours and the legend names them; the banner names the kind past it", async () => {
        await bookProofs();
        const { container: c } = await h.mount(colorCapCalendar(true), { storageKey: "cap-color-both" });
        await settle();
        const drawn = [...eventsDrawn(c)];
        expect([notice(c) !== null, drawn.length > 0, drawn.every((el) => el.getAttribute("data-item-color") === "value"), colorEntries(c).length]).toEqual([true, true, true, 3]);
    });
});
