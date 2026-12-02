/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Plan>` over paged rows reading their nested series a cell at a time
 * (#1438), on e3 itself, over the nested series records (`plan-nested`): a
 * thousand machines, each with its jobs, stops, alarms, load and output, paged
 * as lean rows through their rail's index, their collections read through
 * their nested series index. What each request asked is read from the
 * harness's request log.
 *
 * - Opening reads the lean machines a page at a time through their index by
 *   name, joining nothing, then one batch of every cell's searches and one
 *   read of their entries; it never reads a machine whole, nor a window of the
 *   record's own rows. Each of the first twelve machines draws what a Plan
 *   over the same machines read whole draws for it.
 * - A scroll to machines further down reads the cells of the blocks its rows
 *   meet and of the next the way it went; back to the machines it left it
 *   reads nothing, their cells kept (#1797).
 * - A read of the cells on its way is never given up while the next view's
 *   searches are counted, and no read of their entries is asked twice (#1797).
 *   Weeks pressed while it is on its way, on a canvas holding its own window,
 *   take each machine's runs past it: its rows are read through it, e3 is
 *   asked for the rest alone — no row twice — and each machine draws what the
 *   same Plan draws with nothing on its way.
 */

import { describe, test, expect, beforeEach, afterEach, onTestFinished, vi, type MockInstance } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { DictType, East, PatchType, SetType, SortedMap, StringType, compareFor, decodeBeast2For, encodeBeast2For, none, printFor, some, variant, type ExprType, type ValueTypeOf } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import { layOut } from "@elaraai/east-ui-components/testing";
import { Editing, Reactive, RecordSliceStateType, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { getStore } from "@elaraai/east-ui-components/internal";
import { Data, Plan, Record } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/fixtures/plan/plan-nested";
import { MutationCallRequestType, type TreePath } from "@elaraai/e3-types";
import type { E3Request } from "../../e3-web.test-utils.js";
import { SCHEDULE_CELL_BLOCK } from "../../shared/schedule/cells.js";
import { PLAN_GEOMETRY } from "../geometry.js";
import { rowKeyOf } from "../model.js";
import { carry } from "../plan-move.test-utils.js";
import { emulateWindowScroll, scrollStopped } from "../window-scroll.test-utils.js";
import { act, entry, planHarness, rowAt, settle, slot, toggleSeries } from "./harness.test-utils.js";

const h = planHarness({ "plan/plan-nested.fixtures": ex });

// ── The records, and what the Plan asks e3 of them ───────────────────────────

/** A dataset's path as e3's requests name it: its fields, joined by dots. */
const pathText = (path: TreePath) => path.map((step) => step.value).join(".");
/** The machines' record, as e3's requests name it. */
const MACHINES = pathText(ex.machines.path as TreePath);
/** The machines' index by name, which pages them lean in their names' order, and their nested series index. */
const BY_NAME = ex.machines.indexes.machines_by_name;
const IN_TIME = ex.machines.indexes.machines_in_time;

/** Whether a request reads the machines through one of their indexes. */
const through = (index: { readonly name: string }) => (request: E3Request) =>
    request.dataset === MACHINES && (request.query.get("index") ?? undefined) === index.name;

/** What one of the machines' indexes was asked: each request's kind — a batch of searches as `find`, its size after it. */
const askedOf = (index: { readonly name: string }) => h.requests().filter(through(index))
    .map((request) => (request.kind === "find" ? `find ${request.searches.length}` : request.kind));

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

/** Monday 2 to Monday 16 March 2026, a day at a time. */
const FROM = new Date("2026-03-02T00:00:00Z");
const TO = new Date("2026-03-16T00:00:00Z");
const axis = () => Plan.axis({ window: { min: FROM, max: TO }, resolution: "day", resolutions: ["day", "week", "month", "quarter", "year"] });

/** The machines' series: each machine's jobs as runs and its alarms as decisions, then its load. */
const machineSeries = () => [
    Plan.series.span(ex.Machine, {
        key: "presses", title: "Presses", label: (m) => m.name,
        runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.product, state: job.state })),
        decisions: Plan.items("alarms", { at: "at" }, () => ({ applied: false })),
    }),
    Plan.series.heat(ex.Machine, { key: "load", title: "Load", label: (m) => m.name, cells: Plan.heatCells(Plan.values("load", (pct) => ({ value: some(pct) }))) }),
];

/** The thousand machines paged lean by their names beside their nested series index. Unbounded: jsdom lays nothing out. */
const nestedPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const machines = $.const(Data.bindPaged(ex.machines, { indexes: ["machines_by_name", "machines_in_time"] }));
    return Plan({ axis: axis(), data: machines, series: machineSeries() });
}))) };

/**
 * The machines through a Slice's `rows` source over the same binding: the
 * canvas holds its own window, which a pan and a zoom move.
 */
const slicePlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const slice = $.const(Slice.bindRecords("plan.nested.dom", {
        rows: { source: Data.bindPaged(ex.machines, { indexes: ["machines_by_name", "machines_by_site_status", "machines_in_time"] }), fields: { site: { label: "Site" } } },
    }));
    return Plan({ axis: axis(), series: machineSeries(), slice: { slice } });
}))) };

/** The thousand machines paged lean, their series picked: the library's Series tab lists them, each with its eye. */
const pickedPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const machines = $.const(Data.bindPaged(ex.machines, { indexes: ["machines_by_name", "machines_in_time"] }));
    return Plan({ id: "nested-dom", axis: axis(), data: machines, series: machineSeries(), library: [Plan.library.series()] });
}))) };

/** The same machines' first twelve read whole: what the paged Plan draws the same as, for them. */
const wholePlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const machines = $.const(Data.bind(ex.machinesFew));
    return Plan({ axis: axis(), data: machines.read(), series: machineSeries() });
}))) };

/** The first twelve read whole, over a window a number of days on: what the slice Plan draws, panned so far. */
const wholePlanOn = (days: number) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const machines = $.const(Data.bind(ex.machinesFew));
    const on = (at: Date) => new Date(at.getTime() + days * 86_400_000);
    return Plan({
        axis: Plan.axis({ window: { min: on(FROM), max: on(TO) }, resolution: "day", resolutions: ["day", "week", "month", "quarter", "year"] }),
        data: machines.read(), series: machineSeries(),
    });
}))) });

// ── What the canvas draws ────────────────────────────────────────────────────

/** The first twelve machines' keys, which both records hold. */
const TWELVE = Array.from({ length: 12 }, (_, i) => `M-${10_001 + i}`);

/** What a row draws: each run, mark and cell, by its key, its place and its name. */
function drawnRow(c: HTMLElement, series: string, key: string): string[] {
    const row = slot(c, "main")!.querySelector<HTMLElement>(rowAt(entry(series, key)));
    if (row === null) return [`${series} ${key}: no row`];
    return [...row.querySelectorAll<HTMLElement>("[data-run], [data-mark], [data-cell]")].map((node) =>
        [node.getAttribute("data-run") ?? node.getAttribute("data-mark") ?? `cell ${node.getAttribute("data-cell")}`,
            node.getAttribute("data-plan-frac"), node.getAttribute("aria-label")].join(" ")).sort();
}

/** Pans the canvas a day: `]` on, `[` back. */
async function pan(c: HTMLElement, key: "[" | "]", times = 1) {
    for (let i = 0; i < times; i++) {
        await act(async () => { fireEvent.keyDown(c.querySelector(rowAt(entry("presses", "M-10001")))!, { key }); });
        await settle();
    }
}

/** Zooms the canvas to a resolution through the toolbar's segment, as a planner does. */
async function zoomTo(c: HTMLElement, resolution: "day" | "week" | "month" | "quarter" | "year") {
    const seg = slot(c, "toolbar")!.querySelector<HTMLElement>("[data-plan-seg='resolution']")!;
    const radio = [...seg.querySelectorAll<HTMLElement>("[role='radio']")][["day", "week", "month", "quarter", "year"].indexOf(resolution)]!;
    await act(async () => {
        fireEvent.mouseDown(radio, { button: 0 });
        fireEvent.click(radio);
    });
    await settle();
}

/** What the first twelve machines' presses rows draw: the rows the canvas opens on. */
const drawnTwelve = (c: HTMLElement) => TWELVE.flatMap((key) => drawnRow(c, "presses", key));

// ============================================================================
// Opening (#1438)
// ============================================================================

describe("a Plan over paged rows reads their nested series a cell at a time (#1438)", () => {
    test("opens on one page of lean machines, then one batch of the cells' searches and one read of their entries, drawing each machine as a Plan reading them whole does", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(nestedPlan);
        await settle();
        // The machines paged lean by their names — their count, and the windows the canvas lays out — joining nothing.
        const pages = h.requests("page", MACHINES);
        expect(pages.length).toBeGreaterThan(0);
        expect(pages.every((request) => through(BY_NAME)(request) && request.query.get("join") !== "true")).toBe(true);
        // Their collections: every cell's searches in one request, their entries in one more. The first block's fifty
        // machines, each its jobs at the four levels they are filed at and its alarms at the week: 250 searches.
        expect(askedOf(IN_TIME)).toEqual(["find 250", "runs"]);
        // No machine read whole, nor the record.
        expect(h.requests("rows", MACHINES)).toEqual([]);
        expect(h.requests("read", MACHINES)).toEqual([]);
        const paged = drawnTwelve(container);
        expect(paged.filter((line) => line.endsWith("no row"))).toEqual([]);
        expect(paged.length).toBeGreaterThan(TWELVE.length);
        const { container: whole } = await h.mount(wholePlan, { storageKey: "whole" });
        await settle();
        expect(paged).toEqual(drawnTwelve(whole));
    });

    test("a picked Plan reads its series' collections as a listed one does, and the library's eye hides a series and shows it again", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(pickedPlan);
        await settle();
        // The same one batch of searches and one read of their entries as the series listed, and the same rows drawn.
        expect(askedOf(IN_TIME)).toEqual(["find 250", "runs"]);
        const { container: whole } = await h.mount(wholePlan, { storageKey: "whole" });
        await settle();
        expect(drawnTwelve(container)).toEqual(drawnTwelve(whole));
        // Each series is a block of the thousand machines' rows: hiding the presses brings their load to the top, read a
        // cell at a time in one batch of searches and one read, drawn as read whole.
        const loads = (c: HTMLElement) => TWELVE.flatMap((key) => drawnRow(c, "load", key));
        const before = askedOf(IN_TIME).length;
        await toggleSeries(container, "Presses");
        await waitFor(() => expect(loads(container)).toEqual(loads(whole)));
        expect(drawnTwelve(container)).toEqual(TWELVE.map((key) => `presses ${key}: no row`));
        expect(askedOf(IN_TIME).slice(before)).toEqual([expect.stringMatching(/^find \d+$/), "runs"]);
        // Shown again, the view keeps the load it showed, whose cells it holds: nothing is read for the presses above it,
        // out of view (#1797)...
        const shown = askedOf(IN_TIME).length;
        await toggleSeries(container, "Presses");
        await waitFor(() => expect(loads(container)).toEqual(loads(whole)));
        await scrollStopped();
        await settle();
        expect(askedOf(IN_TIME).slice(shown)).toEqual([]);
        // ...nor once the view is on them: their cells, read as the page opened, were kept while the presses were hidden
        // and while they stood out of view (#1797), and they draw what they drew.
        act(() => { window.scrollTo({ top: 0 }); });
        await waitFor(() => expect(drawnTwelve(container)).toEqual(drawnTwelve(whole)), { timeout: 10_000 });
        await scrollStopped();
        await settle();
        expect(askedOf(IN_TIME).slice(shown)).toEqual([]);
    });

    test("every series switched off draws no row, and one switched back on draws its rows again", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(pickedPlan);
        await settle();
        const rows = () => slot(container, "main")!.querySelectorAll("[data-plan-row]").length;
        expect(drawnTwelve(container).filter((line) => line.endsWith("no row"))).toEqual([]);
        await toggleSeries(container, "Presses");
        await toggleSeries(container, "Load");
        await waitFor(() => expect(rows()).toBe(0));
        await toggleSeries(container, "Presses");
        await waitFor(() => expect(drawnTwelve(container).filter((line) => line.endsWith("no row"))).toEqual([]), { timeout: 10_000 });
    });

    test("a pan within the tiles it holds reads nothing; a week on reads the new week's tiles alone, a range a machine a collection", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(slicePlan);
        await settle();
        const opened = askedOf(IN_TIME).length;
        // A day at a time for a week: the pans within the runs held read nothing, and the one that grows the week's run
        // reads its new tile — the first block's fifty machines, their jobs and their alarms, at the week alone.
        const read: string[][] = [];
        for (let day = 0; day < 7; day++) {
            const before = askedOf(IN_TIME).length;
            await pan(container, "]");
            read.push(askedOf(IN_TIME).slice(before));
        }
        expect(read.filter((asked) => asked.length > 0)).toEqual([["find 100", "runs"]]);
        expect(askedOf(IN_TIME).length).toBe(opened + 2);
        const { container: whole } = await h.mount(wholePlanOn(7), { storageKey: "whole" });
        await settle();
        expect(drawnTwelve(container)).toEqual(drawnTwelve(whole));
    });

    test("a pan into tiles it does not hold draws a skeleton bar across each machine waiting on them, their plots busy, until the cells land", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(slicePlan);
        await settle();
        const waiting = () => TWELVE.filter((key) => container.querySelector(`${rowAt(entry("presses", key))} [data-plan-unread] > [data-loading-bar]`) !== null);
        expect(waiting()).toEqual([]);
        // A week on, the new week's tiles are searched: while the search is in flight every machine in view waits on it.
        const read = h.e3.hold((request) => through(IN_TIME)(request) && request.kind === "find");
        await pan(container, "]", 7);
        await read.holding;
        await waitFor(() => expect(waiting()).toEqual(TWELVE));
        expect(container.querySelector(`${rowAt(entry("presses", "M-10001"))} [data-plan-unread]`)!.getAttribute("aria-busy")).toBe("true");
        read.release();
        await settle();
        await waitFor(() => expect(waiting()).toEqual([]));
    });

    test("a scroll to machines further down reads the cells of the block its rows meet and of the next one down, two requests; back up, of the block before them, and none on the side it left (#1797)", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(nestedPlan);
        await settle();
        /** The blocks of machines whose cells were searched since a request, each by its place among the machines' rows, ascending. */
        const blocksSearched = (since: number) => [...new Set(h.requests().slice(since).filter((request) => request.kind === "find" && through(IN_TIME)(request))
            .flatMap((request) => request.searches.map((search) => ("from" in search ? search.from ?? [] : [])[1]!))
            .map((key) => Math.floor((Number(/M-(\d+)/.exec(key)![1]) - 10_001) / SCHEDULE_CELL_BLOCK)))].sort((a, b) => a - b);
        // Each machine of a block, five ranges: its jobs at four levels, its alarms at one.
        const aBlock = `find ${SCHEDULE_CELL_BLOCK * 5}`;
        const opened = askedOf(IN_TIME).length;
        const down = h.requests().length;
        // Down to the fourth block's first machines: the rows in view meet that block alone.
        act(() => { window.scrollTo({ top: (3 * SCHEDULE_CELL_BLOCK + 5) * PLAN_GEOMETRY.default.row }); });
        await waitFor(() => expect(container.querySelector(rowAt(entry("presses", "M-10160")))).not.toBeNull(), { timeout: 10_000 });
        // The view reported as its scroll rests: the block it meets and the next one down read, and none before it.
        await waitFor(() => expect(askedOf(IN_TIME).length).toBeGreaterThanOrEqual(opened + 2), { timeout: 10_000 });
        await settle();
        expect(askedOf(IN_TIME).slice(opened)).toEqual([`find ${2 * SCHEDULE_CELL_BLOCK * 5}`, "runs"]);
        expect(blocksSearched(down)).toEqual([3, 4]);
        expect(drawnRow(container, "presses", "M-10160").length).toBeGreaterThan(0);
        // Back up three machines, still within the block: the block before it is read, the way the view now goes.
        const rested = askedOf(IN_TIME).length;
        const up = h.requests().length;
        act(() => { window.scrollTo({ top: (3 * SCHEDULE_CELL_BLOCK + 2) * PLAN_GEOMETRY.default.row }); });
        await waitFor(() => expect(askedOf(IN_TIME).length).toBeGreaterThanOrEqual(rested + 2), { timeout: 10_000 });
        await settle();
        expect(askedOf(IN_TIME).slice(rested)).toEqual([aBlock, "runs"]);
        expect(blocksSearched(up)).toEqual([2]);
    });

    test("a scroll back to the machines it left reads nothing, and down again to those it left for them: their cells are kept (#1797)", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(nestedPlan);
        await settle();
        const first = drawnTwelve(container);
        const opened = askedOf(IN_TIME).length;
        // Down to the fourth block's first machines: that block and the next one down read, the first wanted no more.
        const below = (3 * SCHEDULE_CELL_BLOCK + 5) * PLAN_GEOMETRY.default.row;
        act(() => { window.scrollTo({ top: below }); });
        await waitFor(() => expect(container.querySelector(rowAt(entry("presses", "M-10160")))).not.toBeNull(), { timeout: 10_000 });
        await waitFor(() => expect(askedOf(IN_TIME).length).toBeGreaterThanOrEqual(opened + 2), { timeout: 10_000 });
        await settle();
        const fourth = drawnRow(container, "presses", "M-10160");
        expect(fourth.length).toBeGreaterThan(0);
        // Back to the top: the first block's cells were kept — nothing is counted, nothing read, and its machines draw
        // what they drew.
        const left = askedOf(IN_TIME).length;
        act(() => { window.scrollTo({ top: 0 }); });
        await waitFor(() => expect(drawnTwelve(container)).toEqual(first), { timeout: 10_000 });
        await scrollStopped();
        await settle();
        expect(askedOf(IN_TIME).slice(left)).toEqual([]);
        // Down again: the fourth block's cells and the next one's, wanted no more at the top, were kept too.
        act(() => { window.scrollTo({ top: below }); });
        await waitFor(() => expect(drawnRow(container, "presses", "M-10160")).toEqual(fourth), { timeout: 10_000 });
        await scrollStopped();
        await settle();
        expect(askedOf(IN_TIME).slice(left)).toEqual([]);
    });

    test("a read of the cells on its way is never given up while the next view is counted, nor asked again (#1797)", async () => {
        onTestFinished(emulateWindowScroll());
        const entriesOf = (request: E3Request) => through(IN_TIME)(request) && request.kind === "runs";
        // The page opening, the entries of the first block's cells held on their way.
        const entries = h.e3.hold(entriesOf);
        const { container } = await h.mount(nestedPlan);
        await entries.holding;
        await settle();
        // Down a few machines, still in the first block: the view went on, so the next block down is wanted beside it, its
        // searches held as they are counted. The read on its way is still wanted, and asked again as it was — never given up.
        const counts = h.e3.hold((request) => through(IN_TIME)(request) && request.kind === "find");
        act(() => { window.scrollTo({ top: 5 * PLAN_GEOMETRY.default.row }); });
        await scrollStopped();
        await counts.holding;
        await settle();
        const givenUp = () => h.requests().filter((request) => entriesOf(request) && request.signal.aborted);
        expect(givenUp()).toEqual([]);
        expect(entries.held).toBe(1);
        // Counted, and landed: the read on its way lands once, the next block's beside it — no read of their entries asked twice.
        await act(async () => { counts.release(); });
        await settle();
        await act(async () => { entries.release(); });
        await settle();
        expect(givenUp()).toEqual([]);
        const asked = h.requests().filter(entriesOf).map((request) => new TextDecoder().decode(request.body));
        expect(asked).toHaveLength(2);
        expect(new Set(asked).size).toBe(2);
        await waitFor(() => expect(drawnRow(container, "presses", "M-10001").length).toBeGreaterThan(0), { timeout: 10_000 });
    });

    test("weeks pressed while the cells' read is on its way take each machine's runs past it: its rows are read through it, e3 asked for the rest alone, never a row twice, and each machine drawn as the same Plan draws it with nothing on its way (#1797)", async () => {
        onTestFinished(emulateWindowScroll());
        const entriesOf = (request: E3Request) => through(IN_TIME)(request) && request.kind === "runs";
        const givenUp = () => h.requests().filter((request) => entriesOf(request) && request.signal.aborted);
        /** Every row each read of the cells' entries asked, by the runs its body names: the wire's JSON, parsed as the test reads its log. */
        const rowsAsked = () => h.requests().filter(entriesOf).map((request) =>
            (JSON.parse(new TextDecoder().decode(request.body)) as { runs: [number, number][] }).runs
                .flatMap(([row, count]) => Array.from({ length: count }, (_x, i) => row + i)));
        // The page opening, the entries of the first block's cells held on their way: on a canvas holding its own window,
        // which a period pressed sets.
        const entries = h.e3.hold(entriesOf);
        const { container } = await h.mount(slicePlan);
        await entries.holding;
        await settle();
        // Weeks pressed while they are on their way — as many weeks from the window's start as the plot holds, past the
        // fortnight read — the weeks' searches held as they are counted: the read on its way is still wanted, never given up.
        const counts = h.e3.hold((request) => through(IN_TIME)(request) && request.kind === "find");
        await zoomTo(container, "week");
        await counts.holding;
        await settle();
        expect(givenUp()).toEqual([]);
        expect(entries.held).toBe(1);
        // Counted, each machine's runs at the weeks take in the fortnight's and rows past them: the fortnight's rows are read
        // through the read on its way, and e3 is asked for those past them alone.
        await act(async () => { counts.release(); });
        await settle();
        await act(async () => { entries.release(); });
        await settle();
        expect(givenUp()).toEqual([]);
        const [fortnight, rest, ...more] = rowsAsked();
        expect(more).toEqual([]);
        expect(rest!.length).toBeGreaterThan(0);
        const held = new Set(fortnight);
        expect(rest!.filter((row) => held.has(row))).toEqual([]);
        // Each of the first twelve machines draws what the same Plan draws at the weeks with nothing on its way.
        const { container: control } = await h.mount(slicePlan, { storageKey: "control" });
        await settle();
        await zoomTo(control, "week");
        await waitFor(() => expect(drawnTwelve(container)).toEqual(drawnTwelve(control)), { timeout: 10_000 });
    });

    test("an instant collection is searched at the index's tile alone, and a span's items at every level from it", async () => {
        /** Each collection searched, by name: the levels its items were searched at. */
        const levelsSearched = () => {
            const levels = new Map<string, Set<string>>();
            for (const request of h.requests().filter((r) => r.kind === "find" && through(IN_TIME)(r))) {
                for (const search of request.searches) {
                    const from = "from" in search ? search.from ?? [] : [];
                    const place = /key="([^"]+)"/.exec(from[0] ?? "")?.[1];
                    if (from[3] !== ".items" || place === undefined) continue;
                    levels.set(place, (levels.get(place) ?? new Set()).add(from[4]!));
                }
            }
            return new Map([...levels].map(([place, at]) => [place, [...at].sort()]));
        };
        await h.mount(nestedPlan);
        await settle();
        // The presses rows are in view: their jobs at every level, their alarms at the week alone.
        expect(levelsSearched()).toEqual(new Map([["jobs", [".month", ".quarter", ".week", ".year"]], ["alarms", [".week"]]]));
        // Each machine's load and output in view, each a value a week: the week alone.
        const valuesPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const machines = $.const(Data.bindPaged(ex.machines, { indexes: ["machines_by_name", "machines_in_time"] }));
            return Plan({
                axis: axis(), data: machines,
                series: [Plan.series.views(ex.Machine, { key: "machine", title: "Machines" }, [
                    Plan.series.heat(ex.Machine, { key: "load", title: "Load", label: (m) => m.name, cells: Plan.heatCells(Plan.values("load", (pct) => ({ value: some(pct) }))) }),
                    Plan.series.table(ex.Machine, { key: "output", title: "Output", label: (m) => m.name, cells: Plan.tableCells(Plan.values("output", (n) => ({ value: some(n.toFloat()) }))) }),
                ])],
            });
        }))) };
        await h.mount(valuesPlan, { storageKey: "values" });
        await settle();
        const searched = levelsSearched();
        expect([searched.get("load"), searched.get("output")]).toEqual([[".week"], [".week"]]);
    });

    test("zoomed out to a year over 150 machines, past 10,000 jobs: their counts, then their month totals, each machine's months shaded by the share booked", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(slicePlan);
        await settle();
        // The view down across the second block's end and the third's start: those two and the next one down wanted, 150
        // machines, 80 jobs each over the year.
        const opened = askedOf(IN_TIME).length;
        act(() => { window.scrollTo({ top: (2 * SCHEDULE_CELL_BLOCK - 15) * PLAN_GEOMETRY.default.row }); });
        await waitFor(() => expect(container.querySelector(rowAt(entry("presses", "M-10090")))).not.toBeNull(), { timeout: 10_000 });
        // The view reported as its scroll rests: the blocks it meets and the next one down read.
        await waitFor(() => expect(askedOf(IN_TIME).length).toBeGreaterThanOrEqual(opened + 2), { timeout: 10_000 });
        await settle();
        const before = askedOf(IN_TIME).length;
        await zoomTo(container, "year");
        const asked = askedOf(IN_TIME).slice(before);
        // The cells' searches, counted past the cap — 1,500 of them, more than one request asks, so three near-equal
        // requests (#1838); then the jobs' month totals, searched and read with the alarms'. (The view the zoomed rows
        // report at rest is counted after.)
        expect(asked.slice(0, 3)).toEqual(["find 500", "find 500", "find 500"]);
        expect(asked.slice(3, 5).map((kind) => kind.replace(/\d+/, "n"))).toEqual(["find n", "runs"]);
        // A machine's jobs draw as its months booked: no run, and a weight a bucket.
        const row = slot(container, "main")!.querySelector<HTMLElement>(rowAt(entry("presses", "M-10090")))!;
        expect(row.querySelectorAll("[data-run]")).toHaveLength(0);
        expect(row.querySelectorAll("[data-cell]").length).toBeGreaterThan(0);
    });
});
// ── The ledgers: their parents' subtotals (#1438) ─────────────────────────────

/** The ledgers' record, as e3's requests name it, and their nested series index. */
const LEDGERS = pathText(ex.ledgers.path as TreePath);
const LEDGERS_IN_TIME = ex.ledgers.indexes.ledgers_in_time;

/** The searches of the ledgers' nested series index, each its lower bound's literals: `[place, row, path, run, level, tile]`. */
const ledgerSearches = () => h.requests().filter((request) => request.kind === "find" && request.dataset === LEDGERS
    && (request.query.get("index") ?? undefined) === LEDGERS_IN_TIME.name)
    .flatMap((request) => request.searches.map((search) => ("from" in search ? search.from ?? [] : [])));

/** A window over each resolution the ledgers are compared at, holding whole buckets of it. */
const LEDGER_WINDOWS = {
    week: { min: new Date("2026-01-05T00:00:00Z"), max: new Date("2026-03-02T00:00:00Z") },
    month: { min: new Date("2026-01-01T00:00:00Z"), max: new Date("2026-07-01T00:00:00Z") },
    quarter: { min: new Date("2026-01-01T00:00:00Z"), max: new Date("2027-01-01T00:00:00Z") },
    year: { min: new Date("2026-01-01T00:00:00Z"), max: new Date("2028-01-01T00:00:00Z") },
} as const;
type LedgerResolution = keyof typeof LEDGER_WINDOWS;

/** Each ledger a group, its measures a table tree subtotalling their readings by their sum: what e3 keeps. */
const ledgerSeries = (collapsed: boolean) => [Plan.series.group(ex.Ledger, {
    key: "ledgers", title: "Ledgers", label: (l) => l.name,
    children: Plan.children("measures", [Plan.series.table(ex.Measure, {
        key: "readings", title: "Readings", label: (m) => m.label, children: "children", aggregate: "sum", collapsed,
        cells: Plan.tableCells(Plan.values("readings", (v) => ({ value: some(v) }))),
    })]),
})];

/** The twenty ledgers paged lean beside their nested series index, at a resolution, their measures open or folded. */
const ledgersPaged = (resolution: LedgerResolution, collapsed = false) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const ledgers = $.const(Data.bindPaged(ex.ledgers, { indexes: ["ledgers_by_site", "ledgers_in_time"] }));
    return Plan({ axis: Plan.axis({ window: LEDGER_WINDOWS[resolution], resolution }), data: ledgers, series: ledgerSeries(collapsed) });
}))) });

/** The same ledgers read whole: what the paged Plan draws the same as. */
const ledgersWhole = (resolution: LedgerResolution, collapsed = false) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const ledgers = $.const(Data.bind(ex.ledgers));
    return Plan({ axis: Plan.axis({ window: LEDGER_WINDOWS[resolution], resolution }), data: ledgers.read(), series: ledgerSeries(collapsed) });
}))) });

/** Ledger 101's measures, each its path: its two top measures, each one's three, and each of those one's three. */
const LEDGER_101 = ["101.1", "101.2"].flatMap((top) => [[top], ...[1, 2, 3].flatMap((m) => [[top, `${top}.${m}`],
    ...[1, 2, 3].map((l) => [top, `${top}.${m}`, `${top}.${m}.${l}`])])]);

/** What a table row draws: each cell, by its bucket and its text. */
function drawnCells(c: HTMLElement, path: readonly string[]): string[] {
    const row = slot(c, "main")!.querySelector<HTMLElement>(rowAt(entry("readings", "L-101", ...path)));
    if (row === null) return [`${path.join("/")}: no row`];
    return [...row.querySelectorAll<HTMLElement>("[data-cell]")].map((node) => `${path.join("/")} ${node.getAttribute("data-cell")} ${node.textContent}`);
}

describe("a parent's subtotals are e3's (#1438)", () => {
    for (const resolution of ["week", "month", "quarter", "year"] as const) {
        test(`at the ${resolution}, each parent's are one range at its level, and every measure draws what the tree read whole derives`, async () => {
            onTestFinished(emulateWindowScroll());
            const { container } = await h.mount(ledgersPaged(resolution));
            await settle();
            const searches = ledgerSearches();
            // A parent's subtotals, one range at the resolution's level; a leaf's none — its readings at the week alone.
            const subtotals = searches.filter((from) => from[3]!.startsWith(".subtotals"));
            expect(subtotals.length).toBeGreaterThan(0);
            expect(subtotals.every((from) => from[4] === `.${resolution}`)).toBe(true);
            const parentOf = (from: readonly string[]) => from[2]!;
            expect(new Set(subtotals.map(parentOf)).size).toBe(subtotals.length);
            expect(searches.filter((from) => from[3] === ".items").every((from) => from[4] === ".week")).toBe(true);
            const paged = LEDGER_101.flatMap((path) => drawnCells(container, path));
            expect(paged.filter((line) => line.endsWith("no row"))).toEqual([]);
            const { container: whole } = await h.mount(ledgersWhole(resolution), { storageKey: "whole" });
            await settle();
            expect(paged).toEqual(LEDGER_101.flatMap((path) => drawnCells(whole, path)));
        });
    }

    test("a folded top measure reads its subtotals alone — one range — and no cell of a measure beneath it, and draws what the tree read whole derives", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(ledgersPaged("week", true));
        await settle();
        const searches = ledgerSearches();
        // Only the top measures show: each one's own readings — none — and its subtotals, and nothing of the measures beneath
        // them.
        const deeper = (from: readonly string[]) => from[2]!.includes("rest=.step");
        expect(searches.filter(deeper)).toEqual([]);
        expect(searches.filter((from) => from[3]!.startsWith(".subtotals") && from[1] === '"L-101"').map((from) => from[2])).toEqual([
            // A measure's key is held under the measures' case of the index's ids (#1540).
            '.step (key=.measures "101.1", rest=.end)', '.step (key=.measures "101.2", rest=.end)',
        ]);
        const tops = [["101.1"], ["101.2"]];
        const paged = tops.flatMap((path) => drawnCells(container, path));
        const { container: whole } = await h.mount(ledgersWhole("week", true), { storageKey: "whole" });
        await settle();
        expect(paged).toEqual(tops.flatMap((path) => drawnCells(whole, path)));
    });
});

// ── The halls: a group's strip is its members' mean, as e3 keeps it (#1438) ───

/** The halls' record, as e3's requests name it, and their nested series index. */
const HALLS = pathText(ex.halls.path as TreePath);
const HALLS_IN_TIME = ex.halls.indexes.halls_in_time;

/** The searches of the halls' nested series index, each its lower bound's literals: `[place, row, path, run, level, tile]`. */
const hallSearches = () => h.requests().filter((request) => request.kind === "find" && request.dataset === HALLS
    && (request.query.get("index") ?? undefined) === HALLS_IN_TIME.name)
    .flatMap((request) => request.searches.map((search) => ("from" in search ? search.from ?? [] : [])));

/** Each hall a strip of its members' load, the strip their mean, folded or open. */
const hallSeries = (collapsed: boolean) => [Plan.series.group(ex.Hall, {
    key: "halls", title: "Halls", label: (hall) => hall.name, summaryAggregate: "mean", collapsed,
    children: Plan.children("members", [Plan.series.heat(ex.Member, {
        key: "member-load", title: "Load", label: (m) => m.name,
        cells: Plan.heatCells(Plan.values("load", (v) => ({ value: some(v) })), { min: 0, max: 1 }),
    })]),
})];
/** Four weeks of January 2026, a week at a time. */
const hallAxis = () => Plan.axis({ window: { min: new Date("2026-01-05T00:00:00Z"), max: new Date("2026-02-02T00:00:00Z") }, resolution: "week" });

/** The forty halls paged lean beside their nested series index. */
const hallsPaged = (collapsed: boolean) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const halls = $.const(Data.bindPaged(ex.halls, { indexes: ["halls_by_site", "halls_in_time"] }));
    return Plan({ axis: hallAxis(), data: halls, series: hallSeries(collapsed) });
}))) });

/** The same halls read whole. */
const hallsWhole = (collapsed: boolean) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const halls = $.const(Data.bind(ex.halls));
    return Plan({ axis: hallAxis(), data: halls.read(), series: hallSeries(collapsed) });
}))) });

/** What a hall's strip draws: each cell, by its bucket and its name. */
function drawnStrip(c: HTMLElement, key: string): string[] {
    const strip = slot(c, "main")!.querySelector<HTMLElement>(`[data-plan-group=${JSON.stringify(rowKeyOf(entry("halls", key)))}]`);
    if (strip === null) return [`${key}: no strip`];
    return [...strip.querySelectorAll<HTMLElement>("[data-cell]")].map((cell) => `${key} ${cell.getAttribute("data-cell")} ${cell.getAttribute("aria-label")}`);
}

/** What a member's row draws: each cell, by its bucket and its name. */
function drawnMember(c: HTMLElement, hall: string, member: string): string[] {
    const row = slot(c, "main")!.querySelector<HTMLElement>(rowAt(entry("member-load", hall, member)));
    if (row === null) return [`${hall}/${member}: no row`];
    return [...row.querySelectorAll<HTMLElement>("[data-cell]")].map((cell) => `${hall}/${member} ${cell.getAttribute("data-cell")} ${cell.getAttribute("aria-label")}`);
}

describe("a group's strip is its members' mean, as e3 keeps it (#1438)", () => {
    test("a folded hall reads its strip's subtotals alone, no member's load, and draws the strip its members read whole make", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(hallsPaged(true));
        await settle();
        const searches = hallSearches();
        expect(searches.length).toBeGreaterThan(0);
        expect(searches.filter((from) => from[3] === ".items")).toEqual([]);
        expect(searches.every((from) => from[3]!.startsWith(".subtotals"))).toBe(true);
        const halls = ["H-101", "H-102", "H-103"];
        const paged = halls.flatMap((key) => drawnStrip(container, key));
        expect(paged.filter((line) => line.endsWith("no strip"))).toEqual([]);
        const { container: whole } = await h.mount(hallsWhole(true), { storageKey: "whole" });
        await settle();
        expect(paged).toEqual(halls.flatMap((key) => drawnStrip(whole, key)));
    });

    test("a folded hall waiting on its strip draws a skeleton bar across its band, its plot busy, until the strip lands; an open hall, which draws no strip, draws none (#1764)", async () => {
        onTestFinished(emulateWindowScroll());
        const halls = ["H-101", "H-102", "H-103"];
        const band = (c: HTMLElement, key: string) => slot(c, "main")!.querySelector<HTMLElement>(`[data-plan-group=${JSON.stringify(rowKeyOf(entry("halls", key)))}]`);
        const waiting = (c: HTMLElement) => halls.filter((key) => band(c, key)?.querySelector("[data-plan-unread] > [data-loading-bar]") != null);
        const strips = (request: E3Request) => request.kind === "find" && request.dataset === HALLS && (request.query.get("index") ?? undefined) === HALLS_IN_TIME.name;
        // The strips' read held on the wire: each folded hall in view waits on it, never an empty band.
        const read = h.e3.hold(strips);
        const { container } = await h.mount(hallsPaged(true));
        await read.holding;
        await waitFor(() => expect(waiting(container)).toEqual(halls));
        expect(band(container, "H-101")!.querySelector("[data-plan-unread]")!.getAttribute("aria-busy")).toBe("true");
        read.release();
        await settle();
        await waitFor(() => expect(waiting(container)).toEqual([]));
        expect(band(container, "H-101")!.querySelector("[data-plan-unread]")).toBeNull();
        expect(halls.flatMap((key) => drawnStrip(container, key)).filter((line) => line.endsWith("no strip"))).toEqual([]);
        // Open, a hall draws no strip: its band waits on nothing while its members' rows wait on their load.
        const members = h.e3.hold(strips);
        const { container: open } = await h.mount(hallsPaged(false), { storageKey: "open" });
        await members.holding;
        const member = () => slot(open, "main")!.querySelector(`${rowAt(entry("member-load", "H-101", "H-101-1"))} [data-plan-unread] > [data-loading-bar]`);
        await waitFor(() => expect(member()).not.toBeNull());
        expect(waiting(open)).toEqual([]);
        members.release();
        await settle();
        await waitFor(() => expect(member()).toBeNull());
    });

    test("on a phone, a hall's card waiting on its strip draws the bar across its strip, its body busy, until the strip lands (#1764, #1828)", async () => {
        // A phone's width: the canvas draws its cards.
        const realRect = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function () {
            return { left: 0, top: 0, right: 360, bottom: 600, width: 360, height: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
        };
        onTestFinished(() => { Element.prototype.getBoundingClientRect = realRect; });
        const strips = (request: E3Request) => request.kind === "find" && request.dataset === HALLS && (request.query.get("index") ?? undefined) === HALLS_IN_TIME.name;
        const read = h.e3.hold(strips);
        const { container } = await h.mount(hallsPaged(true), { storageKey: "phone" });
        expect(container.querySelector("[data-plan-narrow]"), "the phone's layout").not.toBeNull();
        // Each hall's card the Groups tab draws, its strip's body, and whether it waits: busy, the bar across it.
        const bodies = () => [...container.querySelectorAll<HTMLElement>("[data-plan-groupcard]")].map((card) => card.querySelector<HTMLElement>('[data-plan-cardbody="group"]'));
        const waits = (body: HTMLElement | null) => body !== null && body.hasAttribute("data-plan-unread") && body.getAttribute("aria-busy") === "true"
            && body.querySelector(":scope > [data-loading-bar]") !== null;
        await read.holding;
        await settle();
        // Its halls' tab: a page that opened before its rows landed opens on its rows.
        const tab = await waitFor(() => {
            const groups = container.querySelector<HTMLElement>("[data-plan-tab='groups']");
            expect(groups).not.toBeNull();
            return groups!;
        }, { timeout: 10_000 });
        fireEvent.click(tab);
        // The strips' read held on the wire: every card drawn has its strip's body, at its height, waiting — never a card
        // that grows as its strip lands.
        await waitFor(() => {
            expect(bodies().length).toBeGreaterThan(0);
            expect(bodies().map(waits)).toEqual(bodies().map(() => true));
        }, { timeout: 10_000 });
        const held = bodies().length;
        read.release();
        await settle();
        await waitFor(() => expect(bodies().map(waits)).toEqual(bodies().map(() => false)));
        // Landed, each card draws its strip in the same body, and waits on nothing.
        expect(bodies().length).toBe(held);
        for (const body of bodies()) {
            expect(body!.hasAttribute("data-plan-unread")).toBe(false);
            expect(body!.getAttribute("aria-busy")).toBeNull();
            expect(body!.querySelector("[data-loading-bar]")).toBeNull();
        }
    });

    test("an open hall reads each member's load, one range a member, and draws what its members read whole draw", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(hallsPaged(false));
        await settle();
        const items = hallSearches().filter((from) => from[3] === ".items" && from[1] === '"H-101"');
        // Its six members, one range each, at the index's tile: their load is a value a day.
        expect(items.map((from) => from[4])).toEqual(Array.from({ length: 6 }, () => ".day"));
        expect(new Set(items.map((from) => from[2])).size).toBe(6);
        const members = Array.from({ length: 6 }, (_, i) => `H-101-${i + 1}`);
        const paged = members.flatMap((member) => drawnMember(container, "H-101", member));
        expect(paged.filter((line) => line.endsWith("no row"))).toEqual([]);
        const { container: whole } = await h.mount(hallsWhole(false), { storageKey: "whole" });
        await settle();
        expect(paged).toEqual(members.flatMap((member) => drawnMember(whole, "H-101", member)));
    });
});

// ── A resource's strip over the members a page keeps, as a group's (#1827) ───

/** The members a narrowed page keeps: two of Hall 101's, one of Hall 102's and none of Hall 103's. */
const KEPT = ["H-101-1", "H-101-2", "H-102-3"];

/** Each member's load: those a set keeps, every one where none is given. */
const memberLoad = (kept: ExprType<SetType<StringType>> | undefined) => [kept === undefined
    ? Plan.series.heat(ex.Member, {
        key: "member-load", title: "Load", label: (m) => m.name,
        cells: Plan.heatCells(Plan.values("load", (v) => ({ value: some(v) })), { min: 0, max: 1 }),
    })
    : Plan.series.heat(ex.Member, {
        key: "member-load", title: "Load", label: (m) => m.name, match: (_m, key) => kept.has(key),
        cells: Plan.heatCells(Plan.values("load", (v) => ({ value: some(v) })), { min: 0, max: 1 }),
    })];

/**
 * The halls folded, each a group or a resource whose strip is its members' mean, its members those {@link KEPT}
 * holds — the page's own set, bound in its block as a rail's choice is (#1830) — or every one; read a page at a time
 * beside their nested series index, or whole.
 */
const keptHalls = (as: "group" | "resources", read: "paged" | "whole", narrowed: boolean) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const kept = narrowed ? $.const(new Set(KEPT), SetType(StringType)) : undefined;
    const series = as === "group"
        ? Plan.series.group(ex.Hall, {
            key: "halls", title: "Halls", label: (hall) => hall.name, summaryAggregate: "mean", collapsed: true,
            children: Plan.children("members", memberLoad(kept)),
        })
        : Plan.series.resources(ex.Hall, {
            key: "halls", title: "Halls", label: (hall) => hall.name, summaryAggregate: "mean", collapsed: true,
            children: Plan.children("members", memberLoad(kept)),
        });
    if (read === "whole") {
        const halls = $.const(Data.bind(ex.halls));
        return Plan({ axis: hallAxis(), data: halls.read(), series: [series] });
    }
    const halls = $.const(Data.bindPaged(ex.halls, { indexes: ["halls_by_site", "halls_in_time"] }));
    return Plan({ axis: hallAxis(), data: halls, series: [series] });
}))) });

/**
 * What a hall's folded strip draws: each cell, by its bucket, its level on the ramp and its words. A strip's cells
 * name no instant (`data-cell` is a data row's): each carries its bucket, and its words in visually hidden text.
 */
function stripCells(c: HTMLElement, key: string): string[] {
    const strip = slot(c, "main")!.querySelector<HTMLElement>(`[data-plan-group=${JSON.stringify(rowKeyOf(entry("halls", key)))}]`);
    if (strip === null) return [`${key}: no strip`];
    return [...strip.querySelectorAll<HTMLElement>("[data-plan-bucket]")].map((cell) =>
        `${key} ${cell.getAttribute("data-plan-bucket")} ${cell.getAttribute("data-level") ?? "-"} ${cell.textContent}`);
}

describe("a resource's strip over the members a page keeps is a group's (#1827)", () => {
    test("folded, a resource's strip is what a group's is over the same members — kept by a `match` or every one, read a page at a time or whole", async () => {
        onTestFinished(emulateWindowScroll());
        const halls = ["H-101", "H-102", "H-103"];
        const strips = async (as: "group" | "resources", read: "paged" | "whole", narrowed: boolean) => {
            const { container } = await h.mount(keptHalls(as, read, narrowed), { storageKey: `${as}-${read}-${narrowed ? "kept" : "all"}` });
            await settle();
            return halls.map((key) => stripCells(container, key));
        };
        const drawn = new Map<string, string[][]>();
        for (const read of ["paged", "whole"] as const) {
            for (const narrowed of [true, false]) {
                const named = `${read} ${narrowed ? "kept" : "all"}`;
                const group = await strips("group", read, narrowed);
                const resource = await strips("resources", read, narrowed);
                // A hall with a member kept draws a strip of six weeks, its two overscanned among them, never an
                // empty one: the strips compared are drawn.
                expect(group.slice(0, 2).map((cells) => cells.length), named).toEqual([6, 6]);
                expect(resource, named).toEqual(group);
                // The group's, as main draws it, holds the resource's to it: read whole, a hall's strip is the mean of
                // the members its `match` keeps; a page at a time, of every member, which e3 keeps beside the hall —
                // the `match` reaching no further than whether its subtotals are read — so a hall none of whose
                // members is kept draws an empty strip either way.
                if (narrowed) expect(resource[2], named).toEqual([]);
                drawn.set(named, resource);
            }
        }
        // Read whole, the `match` reaches the strip: Hall 101's mean of two members is not its mean of six.
        expect(drawn.get("whole kept")![0]).not.toEqual(drawn.get("whole all")![0]);
    }, 600_000);
});

// ── The assemblies: a span parent's bands (#1438) ─────────────────────────────

/** The assemblies' record, as e3's requests name it, and their nested series index. */
const ASSEMBLIES = pathText(ex.assemblies.path as TreePath);
const ASSEMBLIES_IN_TIME = ex.assemblies.indexes.assemblies_in_time;

/** The searches of the assemblies' nested series index, each its lower bound's literals: `[place, row, path, run, level, tile]`. */
const assemblySearches = () => h.requests().filter((request) => request.kind === "find" && request.dataset === ASSEMBLIES
    && (request.query.get("index") ?? undefined) === ASSEMBLIES_IN_TIME.name)
    .flatMap((request) => request.searches.map((search) => ("from" in search ? search.from ?? [] : [])));

/** The assemblies' first four weeks, a day at a time. */
const ASSEMBLY_WINDOW = { min: new Date("2026-01-05T00:00:00Z"), max: new Date("2026-02-02T00:00:00Z") };

/** Each assembly a group, its parts a span tree rolling their jobs up into bands, folded or open. */
const assemblySeries = (collapsed: boolean) => [Plan.series.group(ex.Assembly, {
    key: "assemblies", title: "Assemblies", label: (a) => a.name,
    children: Plan.children("parts", [Plan.series.span(ex.Part, {
        key: "parts", title: "Parts", label: (p) => p.name, children: "parts", rollup: "union", collapsed,
        runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.product, state: job.state })),
    })]),
})];

/** The fifty assemblies paged lean beside their nested series index. */
const assembliesPaged = (collapsed: boolean) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const assemblies = $.const(Data.bindPaged(ex.assemblies, { indexes: ["assemblies_by_line", "assemblies_in_time"] }));
    return Plan({ axis: Plan.axis({ window: ASSEMBLY_WINDOW, resolution: "day" }), data: assemblies, series: assemblySeries(collapsed) });
}))) });

/** The same assemblies read whole: what the paged Plan draws the same as. */
const assembliesWhole = (collapsed: boolean) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const assemblies = $.const(Data.bind(ex.assemblies));
    return Plan({ axis: Plan.axis({ window: ASSEMBLY_WINDOW, resolution: "day" }), data: assemblies.read(), series: assemblySeries(collapsed) });
}))) });

/** What a part's row draws: each band and run, by its place, its width, its state and its words. */
function drawnPart(c: HTMLElement, part: string): string[] {
    const row = slot(c, "main")!.querySelector<HTMLElement>(rowAt(entry("parts", "A-101", part)));
    if (row === null) return [`${part}: no row`];
    return [...row.querySelectorAll<HTMLElement>("[data-plan-band], [data-run]")].map((node) => [part,
        node.hasAttribute("data-plan-band") ? "band" : node.getAttribute("data-run"), node.style.left, node.style.width,
        node.getAttribute("data-state"), node.textContent].join(" ")).sort();
}

describe("a span parent's bands are its subtree's runs, as e3 files them under it (#1438)", () => {
    test("a folded part reads its subtree's jobs, one range a level, and nothing of its parts', and draws the bands the tree read whole derives", async () => {
        onTestFinished(emulateWindowScroll());
        const { container } = await h.mount(assembliesPaged(true));
        await settle();
        const searches = assemblySearches();
        const under = searches.filter((from) => from[1] === '"A-101"' && from[2] === '.step (key=.parts "P101.1", rest=.end)' && from[3] === ".subtree");
        expect(under.map((from) => from[4])).toEqual([".week", ".month", ".quarter", ".year"]);
        // Only the top parts show: nothing of a part beneath one is searched.
        expect(searches.filter((from) => from[2]!.includes("rest=.step"))).toEqual([]);
        const tops = ["P101.1", "P101.2", "P101.3"];
        const paged = tops.flatMap((part) => drawnPart(container, part));
        expect(paged.filter((line) => line.includes(" band "))).not.toEqual([]);
        const { container: whole } = await h.mount(assembliesWhole(true), { storageKey: "whole" });
        await settle();
        expect(paged).toEqual(tops.flatMap((part) => drawnPart(whole, part)));
    });

    test("past 10,000 jobs in the folded parts' subtrees in view, the parts shade from their subtrees' totals, and stay shaded", async () => {
        onTestFinished(emulateWindowScroll());
        type AssemblyValue = ValueTypeOf<typeof ex.Assembly>;
        type PartValue = ValueTypeOf<typeof ex.Part>;
        const start = (await h.read(ex.assemblies)) as ReadonlyMap<string, AssemblyValue>;
        const a101 = start.get("A-101")!;
        const top = a101.parts.get("P101.1")!;
        const middle = top.parts.get("P101.1.1")!;
        const leaf = middle.parts.get("P101.1.1.1")!;
        // 10,500 jobs of an hour on the leaf, across January, each filed under every part above it.
        const state = [...leaf.jobs.values()][0]!.state;
        const JAN_5 = Date.UTC(2026, 0, 5);
        const jobs = new Map(Array.from({ length: 10_500 }, (_, i) => [`B-${String(i).padStart(5, "0")}`, {
            product: "batch", start: new Date(JAN_5 + (i % 600) * 3_600_000), end: new Date(JAN_5 + (i % 600 + 1) * 3_600_000), state, sheets: 1,
        }] as const));
        const withPart = (parts: PartValue["parts"], key: string, part: PartValue) => { const next = new Map(parts); next.set(key, part); return next; };
        const busyMiddle = { ...middle, parts: withPart(middle.parts, "P101.1.1.1", { ...leaf, jobs }) };
        const busyTop = { ...top, parts: withPart(top.parts, "P101.1.1", busyMiddle) };
        const next = new Map(start);
        next.set("A-101", { ...a101, parts: withPart(a101.parts, "P101.1", busyTop) });
        await h.patch(ex.assemblies, next);
        // The first half of 2026 a month at a time: the index's summary tile, which divides the bucket.
        const months = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const assemblies = $.const(Data.bindPaged(ex.assemblies, { indexes: ["assemblies_by_line", "assemblies_in_time"] }));
            return Plan({
                axis: Plan.axis({ window: { min: new Date("2026-01-01T00:00:00Z"), max: new Date("2026-07-01T00:00:00Z") }, resolution: "month" }),
                data: assemblies, series: assemblySeries(true),
            });
        }))) };
        const { container } = await h.mount(months);
        await settle();
        const part = (key: string) => slot(container, "main")!.querySelector<HTMLElement>(rowAt(entry("parts", "A-101", key)))!;
        // The parts draw their months shaded, no band and no run: the cap is the collection's, over every part in view.
        for (const key of ["P101.1", "P101.2"]) {
            expect(part(key).querySelectorAll("[data-plan-band], [data-run]")).toHaveLength(0);
            expect(part(key).querySelectorAll("[data-cell]").length).toBeGreaterThan(0);
        }
        // A shaded part is drawn as heat, but reads as the parent it is: its subtree's totals, every read after.
        const asked = h.requests().length;
        await settle();
        expect(h.requests().length).toBe(asked);
    });
});

// ── A gesture drafts its row whole (#1438) ────────────────────────────────────

/** The machines through a Slice, their jobs moving: each Save one commit through the record's patch door, by key. */
const editingPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const record = $.const(Record.bind(ex.machines, ["patch"]));
    const slice = $.const(Slice.bindRecords("plan.nested.dom.editing", {
        rows: { source: Data.bindPaged(ex.machines, { indexes: ["machines_by_name", "machines_by_site_status", "machines_in_time"] }), fields: { site: { label: "Site" } } },
    }));
    return Plan({
        axis: axis(), slice: { slice },
        series: [Plan.series.span(ex.Machine, {
            key: "presses", title: "Presses", label: (m) => m.name, edit: true,
            runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.product, state: job.state })),
        })],
        record,
    });
}))) };

/** The machines as e3 holds them now, read as another planner would. */
const readMachines = async () => (await h.read(ex.machines)) as ReadonlyMap<string, ValueTypeOf<typeof ex.Machine>>;

type MachineValue = ValueTypeOf<typeof ex.Machine>;
const decodeCall = decodeBeast2For(MutationCallRequestType);
const decodeMachinesPatch = decodeBeast2For(PatchType(DictType(StringType, ex.Machine)));

/** Each machine a commit's patch names, and what it does to the machine's jobs: each job's operation by its id, or how the jobs change whole. */
function jobsOps(request: E3Request): Map<string, string> {
    const patch = decodeMachinesPatch(decodeCall(request.body!).args[0]!);
    if (patch.type !== "patch") return new Map([["the machines", patch.type]]);
    const out = new Map<string, string>();
    for (const [machine, op] of patch.value) {
        if (op.type !== "update" || op.value.type !== "patch") { out.set(machine, op.type); continue; }
        const jobs = op.value.value.jobs;
        out.set(machine, jobs.type === "patch" ? [...jobs.value].map(([id, change]) => `${change.type} ${id}`).join(", ") : jobs.type);
    }
    return out;
}

/** The machines with one machine's jobs set: as another planner leaves them. */
function withJobs(machines: ReadonlyMap<string, MachineValue>, key: string, jobs: MachineValue["jobs"]): Map<string, MachineValue> {
    const next = new Map(machines);
    next.set(key, { ...machines.get(key)!, jobs });
    return next;
}

/** Each of two machines' plots across the fortnight, a day 100px wide from x 200, one under the other. */
function layOutMachines(c: HTMLElement, keys: readonly string[]): (key: string) => number {
    const rects = new Map<Element, { left: number; top: number; width: number; height: number }>();
    keys.forEach((key, i) => rects.set(c.querySelector(`${rowAt(entry("presses", key))} [data-plan-plot]`)!, { left: 200, top: i * 40, width: 1400, height: 32 }));
    layOut(rects);
    return (key) => keys.indexOf(key) * 40 + 16;
}

/** Drags a machine's job onto another machine's row, its times as they were. */
async function dragToMachine(c: HTMLElement, from: string, job: string, to: string) {
    const yOf = layOutMachines(c, [from, to]);
    const element = c.querySelector<HTMLElement>(`${rowAt(entry("presses", from))} [data-run="${job}"]`)!;
    const x = 200 + Number(element.getAttribute("data-plan-frac")) * 1400 + 10;
    const letGo = await carry(element, { x, y: yOf(from) }, { x, y: yOf(to) });
    await letGo();
    await settle();
}

/** Saves the session, as the toolbar's Save does. */
async function save(c: HTMLElement) {
    await act(async () => { fireEvent.click(within(slot(c, "toolbar")!).getByRole("button", { name: editingMessages.apply() })); });
    await settle();
}

describe("a gesture drafts its row whole (#1438)", () => {
    test("a job dragged a day along its machine reads the machine whole once, draws at once, and its Save commits the job alone, every other job as it was", async () => {
        onTestFinished(emulateWindowScroll());
        const before = await readMachines();
        const { container: c } = await h.mount(editingPlan, { drag: true });
        await settle();
        const rowsAsked = h.requests("rows", MACHINES).length;
        // The machine's plot across the fortnight, a day 100px wide from x 200.
        const plot = c.querySelector(`${rowAt(entry("presses", "M-10001"))} [data-plan-plot]`)!;
        layOut(new Map([[plot, { left: 200, top: 0, width: 1400, height: 32 }]]));
        const job = () => c.querySelector<HTMLElement>(`${rowAt(entry("presses", "M-10001"))} [data-run="J-10001-114"]`);
        const frac = Number(job()!.getAttribute("data-plan-frac"));
        const x = 200 + frac * 1400 + 10;
        const letGo = await carry(job()!, { x, y: 16 }, { x: x + 100, y: 16 });
        await letGo();
        await settle();
        // The machine read whole, once; the job drawn a day on.
        expect(h.requests("rows", MACHINES).length - rowsAsked).toBe(1);
        await waitFor(() => expect(Number(job()!.getAttribute("data-plan-frac"))).toBeCloseTo(frac + 1 / 14, 3));
        await act(async () => { fireEvent.click(within(slot(c, "toolbar")!).getByRole("button", { name: editingMessages.apply() })); });
        await settle();
        // e3 holds the job a day on, and every other job, and every other machine, as it was.
        const after = await readMachines();
        const DAY = 86_400_000;
        const was = before.get("M-10001")!;
        const now = after.get("M-10001")!;
        expect(now.jobs.get("J-10001-114")!.start.getTime() - was.jobs.get("J-10001-114")!.start.getTime()).toBe(DAY);
        expect([...now.jobs.keys()]).toEqual([...was.jobs.keys()]);
        for (const [id, held] of was.jobs) if (id !== "J-10001-114") expect(now.jobs.get(id)).toEqual(held);
        expect(after.get("M-10002")).toEqual(before.get("M-10002"));
    });

    test("a job dragged to another machine reads both machines whole in one request, and its Save is one commit deleting it from one and inserting it in the other, by key", async () => {
        onTestFinished(emulateWindowScroll());
        const before = await readMachines();
        const { container: c } = await h.mount(editingPlan, { drag: true });
        await settle();
        const rowsAsked = h.requests("rows", MACHINES).length;
        await dragToMachine(c, "M-10001", "J-10001-114", "M-10002");
        expect(h.requests("rows", MACHINES).length - rowsAsked).toBe(1);
        await waitFor(() => expect(c.querySelector(`${rowAt(entry("presses", "M-10002"))} [data-run="J-10001-114"]`)).not.toBeNull());
        await save(c);
        const commits = h.requests("mutate", ex.machines.name);
        expect(commits).toHaveLength(1);
        expect(jobsOps(commits[0]!)).toEqual(new Map([["M-10001", "delete J-10001-114"], ["M-10002", "insert J-10001-114"]]));
        const after = await readMachines();
        expect(after.get("M-10001")!.jobs.has("J-10001-114")).toBe(false);
        expect(after.get("M-10002")!.jobs.get("J-10001-114")).toEqual(before.get("M-10001")!.jobs.get("J-10001-114"));
    });

    /** Drags J-10001-114 a day along its machine, as the first test does. */
    async function dragADay(c: HTMLElement) {
        const plot = c.querySelector(`${rowAt(entry("presses", "M-10001"))} [data-plan-plot]`)!;
        layOut(new Map([[plot, { left: 200, top: 0, width: 1400, height: 32 }]]));
        const job = c.querySelector<HTMLElement>(`${rowAt(entry("presses", "M-10001"))} [data-run="J-10001-114"]`)!;
        const x = 200 + Number(job.getAttribute("data-plan-frac")) * 1400 + 10;
        const letGo = await carry(job, { x, y: 16 }, { x: x + 100, y: 16 });
        await letGo();
        await settle();
    }
    /** Another planner moves one of M-10001's jobs on — a day, unless told otherwise — through the patch door. */
    async function anotherMoves(id: string, days = 1): Promise<MachineValue["jobs"] extends ReadonlyMap<string, infer J> ? J : never> {
        const now = await readMachines();
        const theirs = now.get("M-10001")!.jobs.get(id)!;
        const moved = { ...theirs, start: new Date(theirs.start.getTime() + days * 86_400_000), end: new Date(theirs.end.getTime() + days * 86_400_000) };
        const jobs = new Map(now.get("M-10001")!.jobs);
        jobs.set(id, moved);
        await h.patch(ex.machines, withJobs(now, "M-10001", jobs));
        await settle();
        return moved;
    }
    const applyButton = (c: HTMLElement) => within(slot(c, "toolbar")!).getByRole("button", { name: editingMessages.apply() });

    test("a second drag reads nothing; Save is one commit naming the one job, confirmed by one read of its machine whole; a remount draws it where it went", async () => {
        onTestFinished(emulateWindowScroll());
        const { container: c } = await h.mount(editingPlan, { drag: true });
        await settle();
        await dragADay(c);
        const rowsAfterFirst = h.requests("rows", MACHINES).length;
        await dragADay(c);
        expect(h.requests("rows", MACHINES).length).toBe(rowsAfterFirst);
        await save(c);
        const commits = h.requests("mutate", ex.machines.name);
        expect(commits).toHaveLength(1);
        expect(jobsOps(commits[0]!)).toEqual(new Map([["M-10001", "update J-10001-114"]]));
        // The confirmation: the saved machine read back whole, by its key, once.
        expect(h.requests("rows", MACHINES).length - rowsAfterFirst).toBe(1);
        const at = (container: HTMLElement) => container.querySelector(`${rowAt(entry("presses", "M-10001"))} [data-run="J-10001-114"]`)?.getAttribute("data-plan-frac");
        const saved = at(c);
        const { container: again } = await h.mount(editingPlan, { drag: true, storageKey: "again" });
        await settle();
        expect(at(again)).toBe(saved);
    });

    test("another planner's commit moving another job of the drafted machine stands beside the draft, and both Saves commit", async () => {
        onTestFinished(emulateWindowScroll());
        const before = await readMachines();
        const { container: c } = await h.mount(editingPlan, { drag: true });
        await settle();
        await dragADay(c);
        const theirs = await anotherMoves("J-10001-120");
        // The draft is carried over to the new revision: no banner, and Save is on.
        await waitFor(() => expect(applyButton(c).hasAttribute("disabled")).toBe(false));
        expect(slot(c, "banners")?.textContent ?? "").not.toContain(editingMessages.bannerStale());
        await save(c);
        const after = await readMachines();
        const DAY = 86_400_000;
        expect(after.get("M-10001")!.jobs.get("J-10001-114")!.start.getTime() - before.get("M-10001")!.jobs.get("J-10001-114")!.start.getTime()).toBe(DAY);
        expect(after.get("M-10001")!.jobs.get("J-10001-120")).toEqual(theirs);
    });

    test("another planner's commit making the drafted move itself combines with it: nothing is left to save, and nothing is out of date", async () => {
        onTestFinished(emulateWindowScroll());
        const { container: c } = await h.mount(editingPlan, { drag: true });
        await settle();
        await dragADay(c);
        const theirs = await anotherMoves("J-10001-114");
        // Both moved the job the same day on: the draft is the record's now, and no draft is left.
        await waitFor(() => expect(c.querySelector('[data-plan-count="pending"]')?.textContent).toBe("0 pending"));
        expect(applyButton(c).hasAttribute("disabled")).toBe(true);
        expect(slot(c, "banners")?.textContent ?? "").not.toContain(editingMessages.bannerStale());
        expect((await readMachines()).get("M-10001")!.jobs.get("J-10001-114")).toEqual(theirs);
    });

    test("another planner's commit moving the drafted job elsewhere is a conflict: the draft's move stands until it is chosen, and Save is off", async () => {
        onTestFinished(emulateWindowScroll());
        const { container: c } = await h.mount(editingPlan, { drag: true });
        await settle();
        await dragADay(c);
        const theirs = await anotherMoves("J-10001-114", 2);
        // The draft is carried over: the job both moved waits to be chosen, its draft standing; nothing is out of date.
        await waitFor(() => expect(slot(c, "toolbar")!.textContent).not.toContain(editingMessages.historyStatus({ status: "carrying" })));
        // Save waits aria-disabled while a conflict does, never disabled: it keeps the focus, and its tooltip says why.
        expect(applyButton(c).getAttribute("aria-disabled")).toBe("true");
        expect(c.querySelector('[data-plan-count="pending"]')?.textContent).toBe("1 pending");
        expect(slot(c, "banners")?.textContent ?? "").not.toContain(editingMessages.bannerStale());
        expect((await readMachines()).get("M-10001")!.jobs.get("J-10001-114")).toEqual(theirs);
    });

    test("an author's readiness check over a drafted machine sees every job of it, those out of view too, with the draft in place, and asks e3 nothing", async () => {
        onTestFinished(emulateWindowScroll());
        const before = await readMachines();
        const moved = new Date(before.get("M-10001")!.jobs.get("J-10001-114")!.start.getTime() + 86_400_000);
        // Ready only over the machine whole — its eighty jobs — with the job a day on.
        const readyPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const record = $.const(Record.bind(ex.machines, ["patch"]));
            const slice = $.const(Slice.bindRecords("plan.nested.dom.ready", {
                rows: { source: Data.bindPaged(ex.machines, { indexes: ["machines_by_name", "machines_by_site_status", "machines_in_time"] }), fields: { site: { label: "Site" } } },
            }));
            const ready = $.const(East.function([ex.Machine, StringType], Editing.Types.Readiness, ($2, machine) => {
                const result = $2.let(variant("invalid", [{ field: "jobs", message: "not the machine whole, or not as drafted" }]), Editing.Types.Readiness);
                $2.if(machine.jobs.size().equal(80n).and(() => East.equal(machine.jobs.get("J-10001-114").start, moved)), ($3) => {
                    $3.assign(result, variant("ready", null));
                });
                return result;
            }));
            return Plan({
                axis: axis(), slice: { slice },
                series: [Plan.series.span(ex.Machine, {
                    key: "presses", title: "Presses", label: (m) => m.name, edit: true,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.product, state: job.state })),
                })],
                record, ready,
            });
        }))) };
        const { container: c } = await h.mount(readyPlan, { drag: true });
        await settle();
        await dragADay(c);
        const asked = h.requests().length;
        await settle();
        const row = c.querySelector<HTMLElement>(rowAt(entry("presses", "M-10001")))!;
        expect([row.hasAttribute("data-draft"), row.hasAttribute("data-invalid"), row.hasAttribute("data-incomplete")]).toEqual([true, false, false]);
        expect(applyButton(c).hasAttribute("disabled")).toBe(false);
        expect(h.requests().slice(asked).filter((request) => request.dataset === MACHINES)).toEqual([]);
    });

    test("a site chosen on the rail pages the narrowed machines lean and searches the cells of those in view alone; a draft the narrowing drops stays, and saves", async () => {
        onTestFinished(emulateWindowScroll());
        const { container: c } = await h.mount(editingPlan, { drag: true });
        await settle();
        // M-10001 is at the north site: its job drafted a day on.
        await dragADay(c);
        const asked = h.requests().length;
        // The south machines chosen, as the rail writes the choice.
        const store = "plan.nested.dom.editing.rows";
        const decodeState = decodeBeast2For(RecordSliceStateType);
        const was = decodeState(getStore().read(store)!);
        const where = new SortedMap([...was.where], compareFor(StringType));
        where.set("site", variant("values", [printFor(StringType)("south")]));
        await act(async () => { getStore().write(store, encodeBeast2For(RecordSliceStateType)({ ...was, preset: none, where })); });
        await settle();
        const after = h.requests().slice(asked);
        // The narrowed machines paged lean through the index the site leads...
        expect(after.some((request) => request.kind === "page" && through(ex.machines.indexes.machines_by_site_status)(request))).toBe(true);
        // ...and only theirs searched: every fifth machine from the second is at the south site.
        const searched = new Set(after.filter((request) => request.kind === "find" && through(IN_TIME)(request))
            .flatMap((request) => request.searches.map((search) => ("from" in search ? search.from ?? [] : [])[1]!)));
        expect(searched.size).toBeGreaterThan(0);
        for (const key of searched) expect((Number(/M-(\d+)/.exec(key)![1]) - 10_001) % 5).toBe(1);
        expect(c.querySelector(rowAt(entry("presses", "M-10001")))).toBeNull();
        // The draft of the machine it drops stays, and saves.
        await save(c);
        const commits = h.requests("mutate", ex.machines.name);
        expect(commits).toHaveLength(1);
        expect(jobsOps(commits[0]!)).toEqual(new Map([["M-10001", "update J-10001-114"]]));
    });

    test("a machine's only job moved off it is deleted by key, never its jobs replaced", async () => {
        onTestFinished(emulateWindowScroll());
        const start = await readMachines();
        const only = start.get("M-10001")!.jobs.get("J-10001-114")!;
        await h.patch(ex.machines, withJobs(start, "M-10001", new Map([["J-10001-114", only]])));
        const { container: c } = await h.mount(editingPlan, { drag: true });
        await settle();
        await dragToMachine(c, "M-10001", "J-10001-114", "M-10002");
        const commitsBefore = h.requests("mutate", ex.machines.name).length;
        await save(c);
        const ours = h.requests("mutate", ex.machines.name).slice(commitsBefore);
        expect(ours).toHaveLength(1);
        // East's diff of a Dict left empty is a whole replace; the Save restates it by key.
        expect(jobsOps(ours[0]!)).toEqual(new Map([["M-10001", "delete J-10001-114"], ["M-10002", "insert J-10001-114"]]));
        const after = await readMachines();
        expect(after.get("M-10001")!.jobs.size).toBe(0);
        expect(after.get("M-10002")!.jobs.get("J-10001-114")).toEqual(only);
    });
});

// ── Past the cap: the totals that shade a zoom, and the columns' own period where the zoom's they do not (#1739, #1799) ──

/** The periods the machines' totals were searched at since a request: each search of a row's totals, by its period's literal. */
const totalsSearched = (since: number) => [...new Set(h.requests().slice(since).filter((request) => request.kind === "find" && through(IN_TIME)(request))
    .flatMap((request) => request.searches.map((search) => ("from" in search ? search.from ?? [] : [])))
    .filter((from) => from[3] === ".totals").map((from) => from[4]!))];

/** Any banner the frame draws: none, while the columns show what the rows hold. */
const anyBanner = (c: HTMLElement) => slot(c, "banners")?.querySelector("[data-plan-banner]") ?? null;
/** The period the columns take, as the toolbar's segment shows it pressed. */
const periodShown = (c: HTMLElement) => slot(c, "toolbar")!.querySelector('[data-toolbar-item="resolution"] [aria-checked="true"]')?.textContent ?? null;

describe("past the cap, the rows shade where their totals divide the zoom, and the columns take a period they divide where the zoom's they do not (#1739, #1799)", () => {
    test("totals kept a month at a time shade no day: the columns take months by themselves, nothing said, each machine's months shaded from their own totals; the quarter from its months'; days pressed are tried again, and come back to months", async () => {
        onTestFinished(emulateWindowScroll());
        // 10,500 jobs of an hour on the first machine, across the fortnight in view, beside its own.
        const start = await readMachines();
        const first = start.get("M-10001")!;
        const like = first.jobs.get("J-10001-114")!;
        const batch = Array.from({ length: 10_500 }, (_, i) => {
            const at = FROM.getTime() + (i % 300) * 3_600_000;
            return [`B-${String(i).padStart(5, "0")}`, { ...like, product: "batch", start: new Date(at), end: new Date(at + 3_600_000) }] as const;
        });
        await h.patch(ex.machines, withJobs(start, "M-10001", new Map([...batch, ...first.jobs])));
        const { container } = await h.mount(slicePlan);
        await settle();
        const row = (key: string) => slot(container, "main")!.querySelector<HTMLElement>(rowAt(entry("presses", key)))!;
        const cells = (key: string) => [...row(key).querySelectorAll<HTMLElement>("[data-cell]")];
        // The fortnight gives days, which a month divides not: no job is read or drawn, on any machine in view — the cap
        // is the collection's — and the columns take months by themselves, the period the totals are kept at, each
        // machine's months read and shaded: no hatch, and nothing said.
        await waitFor(() => expect(periodShown(container)).toBe("MONTH"), { timeout: 10_000 });
        await waitFor(() => expect(cells("M-10001").some((cell) => !cell.hasAttribute("data-nodata"))).toBe(true), { timeout: 10_000 });
        expect(totalsSearched(0)).toEqual([".month"]);
        expect(anyBanner(container)).toBeNull();
        for (const key of ["M-10001", "M-10002"]) {
            expect(row(key).querySelectorAll("[data-run]")).toHaveLength(0);
            expect(cells(key).length).toBeGreaterThan(0);
            expect(cells(key).filter((cell) => cell.hasAttribute("data-nodata"))).toEqual([]);
        }
        // At the quarter, which the index keeps no totals at: its months again — the coarsest it keeps that divide a
        // quarter — added up into each, and no other period asked for.
        const atQuarter = h.requests().length;
        await zoomTo(container, "quarter");
        await settle();
        expect(periodShown(container)).toBe("QUARTER");
        expect(anyBanner(container)).toBeNull();
        expect(totalsSearched(atQuarter).filter((period) => period !== ".month")).toEqual([]);
        expect(row("M-10001").querySelectorAll("[data-run]")).toHaveLength(0);
        expect(cells("M-10001").length).toBeGreaterThan(0);
        expect(cells("M-10001").filter((cell) => cell.hasAttribute("data-nodata"))).toEqual([]);
        // Days pressed are tried again: the batch is in view at days too, so the columns come back to months, with
        // nothing said.
        await zoomTo(container, "day");
        await waitFor(() => expect(periodShown(container)).toBe("MONTH"), { timeout: 10_000 });
        expect(anyBanner(container)).toBeNull();
        expect(cells("M-10001").filter((cell) => cell.hasAttribute("data-nodata"))).toEqual([]);
    });
});

// ── A link end the cells do not hold (#1438) ──────────────────────────────────

/** Two machines' jobs linked: one in the fortnight read, the other in November, outside it. */
const linksPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const machines = $.const(Data.bindPaged(ex.machines, { indexes: ["machines_by_name", "machines_in_time"] }));
    return Plan({
        axis: axis(), data: machines,
        series: [Plan.series.span(ex.Machine, {
            key: "presses", title: "Presses", label: (m) => m.name,
            runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.product, state: job.state })),
        })],
        links: [Plan.link({ key: "next", from: Plan.ref("presses", "M-10001"), fromRun: "J-10001-114", to: Plan.ref("presses", "M-10002"), toRun: "J-10002-170" })],
    });
}))) };

describe("a link end the cells do not hold (#1438)", () => {
    test("opening the links focus reads the far end's machine whole, by its key, once, and the link draws toward where its job is", async () => {
        // The ribbons' layer as a browser lays it: as wide as the plot.
        const saved = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
        Object.defineProperty(HTMLElement.prototype, "clientWidth", {
            configurable: true, get(this: HTMLElement) { return this.hasAttribute("data-plan-ribbons") ? 1168 : 0; },
        });
        onTestFinished(() => {
            if (saved !== undefined) Object.defineProperty(HTMLElement.prototype, "clientWidth", saved);
            else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
        });
        const { container: c } = await h.mount(linksPlan);
        await settle();
        const rowsAsked = h.requests("rows", MACHINES).length;
        // The November job is outside the cells read: its machine's row holds no run of it.
        expect(c.querySelector(`${rowAt(entry("presses", "M-10002"))} [data-run="J-10002-170"]`)).toBeNull();
        await act(async () => { fireEvent.click(c.querySelector(`${rowAt(entry("presses", "M-10001"))} [data-plan-control="links"]`)!); });
        await settle();
        // Its machine read whole, by its key, once.
        expect(h.requests("rows", MACHINES).length - rowsAsked).toBe(1);
        // The link draws, from the job in view toward November, past the plot's right edge.
        await waitFor(() => expect(c.querySelector('[data-plan-link="0"] [data-plan-ribbon-band]')).not.toBeNull());
    });
});

// ── A links focus's gathered rows (#1438, #1680) ──────────────────────────────

/** The first machine's job linked to one sixty rows down the walk: past the first block of cells the reader reads. */
const farLinkPlan = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const machines = $.const(Data.bindPaged(ex.machines, { indexes: ["machines_by_name", "machines_in_time"] }));
    return Plan({
        axis: axis(), data: machines,
        series: [Plan.series.span(ex.Machine, {
            key: "presses", title: "Presses", label: (m) => m.name,
            runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.product, state: job.state })),
        })],
        links: [Plan.link({ key: "next", from: Plan.ref("presses", "M-10001"), fromRun: "J-10001-114", to: Plan.ref("presses", "M-10061"), toRun: "J-10061-114" })],
    });
}))) };

describe("a links focus's gathered rows read their cells wherever the walk lays them out (#1438, #1680)", () => {
    test("a row gathered from past the cells read is read by itself: its runs draw under the focus's band, and no block of the walk is read for it", async () => {
        const { container: c } = await h.mount(farLinkPlan);
        await settle();
        // The first block's fifty machines alone are read: the far end's cells are none of them.
        const before = askedOf(IN_TIME);
        expect(before).toEqual(["find 200", "runs"]);
        const far = () => c.querySelector<HTMLElement>(rowAt(entry("presses", "M-10061")));
        await act(async () => { fireEvent.click(c.querySelector(`${rowAt(entry("presses", "M-10001"))} [data-plan-control="links"]`)!); });
        await settle();
        // Gathered under the focus's band, sixty rows from the focused row in the walk, it draws its runs.
        await waitFor(() => expect(far()).not.toBeNull());
        await waitFor(() => expect(far()!.querySelectorAll("[data-run]").length).toBeGreaterThan(0), { timeout: 10_000 });
        // Its own cells' searches — its jobs at the four levels they are filed at — and never the block it stands in.
        expect(askedOf(IN_TIME).slice(before.length)).toEqual(["find 4", "runs"]);
    });
});
