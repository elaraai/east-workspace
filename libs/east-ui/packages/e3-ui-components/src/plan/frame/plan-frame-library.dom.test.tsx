/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Plan library integration: one showcase assembly check, then focused
 * workflows for backlog updates, hiding, author cards and per-viewer state.
 * Search and duplicate-id handling belong to Pick.Panel's own tests; this
 * suite checks how Plan combines that panel with its own visibility state.
 */

import { describe, test, expect } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { DictType, East, FloatType, StringType, StructType, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { UIStore, getRegisteredPlatformImplementations, system } from "@elaraai/east-ui-components";
import { markOf } from "@elaraai/east-ui-components/testing";
import { getStore, initializeStore, keptName, resetKept } from "@elaraai/east-ui-components/internal";
import { Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-events";
import { EastChakraPlan, type PlanRootValue, type PlanValue } from "../index.js";
import { rowKeyOf, type PlanRowId } from "../model.js";
import { oneBlock, rowId } from "../plan.test-utils.js";
import { act, entry, planHarness, rowAt, settle, slot, tabs } from "./harness.test-utils.js";

const h = planHarness();

/** Each Plan is mounted under the page's drag layer, so its cards drag. */
const DRAG = { drag: true } as const;

// ── The frame's regions, the pane's tabs and cards ───────────────────────────

/** The library pane. */
const pane = (c: HTMLElement) => slot(c, "start")!;

/** Opens a library tab, by its name. */
async function openTab(c: HTMLElement, name: string) {
    const tab = [...pane(c).querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith(`${name} `));
    if (tab === undefined) throw new Error(`no library tab ${name}`);
    fireEvent.click(tab);
    await settle();
}

/** The open tab's panel. */
const panel = (c: HTMLElement) => pane(c).querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;

/** A panel's group heads: each label and its count. */
const heads = (c: HTMLElement) => [...panel(c).querySelectorAll("[data-library-head]")]
    .map((head) => [head.children[0]!.textContent, head.children[1]!.textContent]);

/** A card's body: its name and the line under it — the card's block that is not its icon tile. */
const bodyOf = (card: HTMLElement) => [...card.children].find((el) => el.tagName === "DIV" && el.querySelector(":scope > svg") === null)!;

/** A panel's cards, in order: each card's name and the line under it. */
const cards = (c: HTMLElement) => [...panel(c).querySelectorAll<HTMLElement>("[data-library-item]")]
    .map((card) => [bodyOf(card).children[0]!.textContent, bodyOf(card).children[1]?.textContent ?? null]);

/** A card of the open tab, by its name. */
const cardNamed = (c: HTMLElement, name: string) => {
    const card = [...panel(c).querySelectorAll<HTMLElement>("[data-library-item]")].find((el) => bodyOf(el).children[0]!.textContent === name);
    if (card === undefined) throw new Error(`no card ${name}`);
    return card;
};

/** Types in the open tab's search. */
async function search(c: HTMLElement, text: string) {
    await act(async () => { fireEvent.change(within(panel(c)).getByRole("textbox", { name: "Search library" }), { target: { value: text } }); });
}

/** The open tab's empty state: its mark (each Font Awesome icon it draws, then any text), its title and the line under it, or `null` while cards show. */
const emptyState = (c: HTMLElement) => {
    const empty = panel(c).querySelector<HTMLElement>("[data-library-empty]") ?? panel(c).querySelector<HTMLElement>("[data-empty-state]");
    if (empty === null) return null;
    const title = within(empty).getByRole("heading");
    return [markOf(title.parentElement!.previousElementSibling), title.textContent, title.nextElementSibling?.textContent ?? null];
};

/** The Series tab's lines: each its name and whether it shows. */
const lines = (c: HTMLElement) => [...panel(c).querySelectorAll<HTMLElement>("[data-slot='pickPanel'] button[aria-pressed]")]
    .map((line) => [line.getAttribute("aria-label")!.replace(/^Toggle /, ""), line.getAttribute("aria-pressed") === "true"]);

/** Toggles a Series line, by its name. */
async function toggle(c: HTMLElement, name: string) {
    fireEvent.click(within(panel(c)).getByRole("button", { name: `Toggle ${name}` }));
    await settle();
}

// ── The canvas's rows ───────────────────────────────────────────────────────

/** Whether the canvas draws a row — pinned under the ruler, or in its grid. */
const draws = (c: HTMLElement, id: PlanRowId) => slot(c, "main")!.querySelector(`[data-plan-row=${JSON.stringify(rowKeyOf(id))}]`) !== null;
/** Whether the canvas draws a group strip. */
const drawsStrip = (c: HTMLElement, id: PlanRowId) => slot(c, "main")!.querySelector(`[data-plan-group=${JSON.stringify(rowKeyOf(id))}]`) !== null;

// ── Plans of the tests' own ──────────────────────────────────────────────────

type Job = ValueTypeOf<typeof ex.PrintJob>;
type Customers = ValueTypeOf<typeof ex.planPrintCustomers.type>;
const FIRST = new Date("2026-10-05T00:00:00Z");
const LAST = new Date("2026-11-02T00:00:00Z");

/** A tab a test's Plan lists: a built-in tab, or the customers, a tab of the author's own with no `drop`. */
type TabName = "events" | "backlog" | "series" | "customers";

/** The presses and the print jobs on them, with a backlog and no templates, the library the tabs named and the Plan the id given. */
function jobsPlan(tabs: readonly TabName[], id?: string, customerDrop = false) {
    return { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const presses = $.let(Record.bind(ex.planPrintPresses, []));
        const jobs = $.let(Record.bind(ex.planPrintJobs, ["patch"]));
        const customers = $.let(Record.bind(ex.planPrintCustomers, []));
        const axis = $.const(Plan.axis({ window: { min: FIRST, max: LAST }, resolution: "day", now: new Date("2026-10-14T09:00:00Z") }));
        const library = tabs.map((tab) => (tab === "events" ? Plan.library.events() : tab === "backlog" ? Plan.library.backlog()
            : tab === "series" ? Plan.library.series() : Plan.library.tab(customers.read(), customerDrop ? {
                name: "Customers", icon: "building", label: (c) => c.name, meta: (c) => some(c.trade), group: (c) => c.district,
                drop: (c) => Schedule.patch(ex.PrintJob, { customer: c.name }),
            } : { name: "Customers", label: (c) => c.name })));
        return Plan({
            axis,
            // The presses are the canvas's rows, a landing row each (#1541).
            data: presses.read(),
            series: [Plan.series.resources(ex.PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name })],
            events: {
                job: Schedule.events(jobs, {
                    name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
                    resource: { field: "press", of: "presses" },
                    backlog: { duration: (j) => variant("hours", j.sheets.divide(8000.0)), due: (j) => j.due },
                }),
            },
            library,
            ...(id !== undefined ? { id } : {}),
        });
    }))) };
}

/** The print works' jobs, every one of them scheduled. */
function allScheduled(): Map<string, Job> {
    const jobs = new Map(ex.planPrintJobs.default as ReadonlyMap<string, Job>);
    for (const [key, job] of jobs) {
        if (job.start.type === "none") {
            jobs.set(key, { ...job, start: some(new Date("2026-10-20T06:00:00Z")), end: some(new Date("2026-10-20T08:00:00Z")), press: some("a1") });
        }
    }
    return jobs;
}

describe("Plan library integration", () => {
    test("the showcase exposes its templates, search and backlog rail", async () => {
        const { container } = await h.mount(ex.planPrintWorks, DRAG);
        await settle();
        expect(tabs(pane(container))).toEqual(["Events 12", "Backlog 8", "Series 16", "Customers 16"]);
        await openTab(container, "Events");
        expect(heads(container)).toEqual([
            ["Print job · Jobs", "4"], ["Stop · Stops", "2"], ["Crew shift · Shifts", "3"],
            ["Plates · Plate room", "1"], ["Bindery job · Bindery", "1"], ["Delivery · Dispatch", "1"],
        ]);
        // Each kind's templates in its record's key order (#1344): board, brochure, catalogue, poster.
        expect(cards(container)).toEqual([
            ["Board run", "Print job · 8 h · presses"],
            ["Brochure run", "Print job · 6 h · presses"],
            ["Catalogue run", "Print job · 12 h · presses"],
            ["Poster run", "Print job · 4 h · presses"],
            // A stop is an instant: it runs for no time.
            ["Plate change", "Stop · presses"],
            ["Service", "Stop · presses"],
            ["Early shift", "Crew shift · 8 h · crews"],
            ["Late shift", "Crew shift · 8 h · crews"],
            ["Night shift", "Crew shift · 8 h · crews"],
            ["Job plates", "Plates · plate room"],
            ["Fold sections", "Bindery job · 8 h · bindery"],
            ["Morning delivery", "Delivery · dispatch/vans"],
        ]);
        // Each card wears its kind's icon, and drags.
        expect(cardNamed(container, "Brochure run").querySelector('svg[data-icon="file-lines"]')).not.toBeNull();
        expect(cardNamed(container, "Service").querySelector('svg[data-icon="screwdriver-wrench"]')).not.toBeNull();
        expect(cardNamed(container, "Early shift").hasAttribute("data-draggable")).toBe(true);
        // The search reads a card's name, its group and its line.
        await search(container, "crew");
        expect(cards(container).map(([name]) => name)).toEqual(["Early shift", "Late shift", "Night shift"]);
        await search(container, "stops");
        expect(cards(container).map(([name]) => name)).toEqual(["Plate change", "Service"]);
        await search(container, "zz");
        expect(emptyState(container)).toEqual(["fas box-open", "No matches", 'Nothing matches "zz".']);
        fireEvent.click(within(pane(container)).getByRole("button", { name: "Collapse Library" }));
        await settle();
        expect(pane(container).hasAttribute("data-collapsed")).toBe(true);
        expect(within(pane(container)).getByText("8")).toBeTruthy();
    });

    test("optional tabs and cards without a drop action", async () => {
        const bare = await h.mount(jobsPlan([]), DRAG);
        await settle();
        // The frame is drawn, main beside no pane.
        expect(slot(bare.container, "main")).not.toBeNull();
        expect(slot(bare.container, "start")).toBeNull();
        cleanup();
        const { container } = await h.mount(jobsPlan(["customers", "events"]), DRAG);
        await settle();
        expect(tabs(pane(container))).toEqual(["Customers 16", "Events 0"]);
        await openTab(container, "Customers");
        expect(heads(container)).toEqual([]);
        expect(within(panel(container)).queryByRole("button", { name: "Group by" })).toBeNull();
        expect(panel(container).querySelector("[data-draggable]")).toBeNull();
        fireEvent.click(within(pane(container)).getByRole("button", { name: "Collapse Library" }));
        await settle();
        expect(within(pane(container)).getByText("16")).toBeTruthy();
    });

    test("backlog due groups follow record commits", async () => {
        const { container } = await h.mount(jobsPlan(["backlog"]), DRAG);
        await settle();
        await openTab(container, "Backlog");
        // Now is Wednesday 14 October: this week runs to Sunday 18.
        expect(heads(container)).toEqual([["Due this week", "2"], ["Due next week", "2"], ["Later", "2"], ["No date", "2"]]);
        expect(cards(container)).toEqual([
            ["Guide reprint", "3 h · Unassigned · due Fri 16"],
            ["Order forms", "5 h · Unassigned · due Sat 17"],
            ["Winter brochure", "8 h · Unassigned · due Wed 21"],
            ["Wall calendars", "6 h 15 m · Unassigned · due Fri 23"],
            ["Prospectus", "12 h 30 m · Unassigned · due Fri 6"],
            ["Price lists", "2 h · Unassigned · due Fri 13"],
            ["Spare covers", "1 h · Unassigned"],
            ["Proof sheets", "15 m · Unassigned"],
        ]);
        expect(cardNamed(container, "Prospectus").querySelector('svg[data-icon="file-lines"]')).not.toBeNull();
        expect(cardNamed(container, "Prospectus").hasAttribute("data-draggable")).toBe(true);
        const jobs = new Map(ex.planPrintJobs.default as ReadonlyMap<string, Job>);
        // Price lists were due last week, and wait on Press B1; the guide reprint is scheduled.
        jobs.set("J-1028", { ...jobs.get("J-1028")!, due: some(new Date("2026-10-09T00:00:00Z")), press: some("b1") });
        jobs.set("J-1023", { ...jobs.get("J-1023")!, start: some(new Date("2026-10-15T06:00:00Z")), end: some(new Date("2026-10-15T09:00:00Z")), press: some("a1") });
        await h.commit(ex.planPrintJobs, jobs);
        expect(tabs(pane(container))[0]).toBe("Backlog 7");
        expect(heads(container)).toEqual([["Due this week", "2"], ["Due next week", "2"], ["Later", "1"], ["No date", "2"]]);
        expect(cards(container).slice(0, 2)).toEqual([
            ["Price lists", "2 h · Press B1 · due Fri 9"],
            ["Order forms", "5 h · Unassigned · due Sat 17"],
        ]);
    });

    test("hiding events, resources, measures and read-only rows survives a remount", async () => {
        const first = await h.mount(ex.planPrintWorks, DRAG);
        await settle();
        const marks = entry("presses.marks", "1-presses-a", "a1");
        expect(draws(first.container, marks)).toBe(true);
        await openTab(first.container, "Series");
        expect(lines(first.container)).toEqual(expect.arrayContaining([
            ["Presses", true], ["Utilisation", true], ["Stop", true], ["SHEETS / DAY", true], ["Paper stock", true],
        ]));
        expect(panel(first.container).querySelector("[data-slot='pickPanel']")!.getAttribute("data-density")).toBe("editor");
        await toggle(first.container, "Stop");
        // The stops were the presses' only marks: their row goes, the bars stay.
        expect(draws(first.container, marks)).toBe(false);
        expect(draws(first.container, entry("presses", "1-presses-a", "a1"))).toBe(true);
        expect(lines(first.container).find(([name]) => name === "Stop")).toEqual(["Stop", false]);
        expect(localStorage.getItem(keptName("plan.printWorks.series"))).toBe(JSON.stringify(["events.stop"]));
        first.unmount();

        // Kept for the viewer, under the Plan's id.
        const again = await h.mount(ex.planPrintWorks, DRAG);
        await settle();
        expect(draws(again.container, marks)).toBe(false);
        await openTab(again.container, "Series");
        expect(lines(again.container).find(([name]) => name === "Stop")).toEqual(["Stop", false]);
        await toggle(again.container, "Stop");
        expect(draws(again.container, marks)).toBe(true);
        expect(localStorage.getItem(keptName("plan.printWorks.series"))).toBe(JSON.stringify([]));
        const container = again.container;
        const util = entry("util", "1-presses-a", "a1");
        const output = entry("", "output");
        expect(draws(container, util) && draws(container, output)).toBe(true);
        await toggle(container, "Utilisation");
        expect(draws(container, util)).toBe(false);
        expect(draws(container, entry("presses", "1-presses-a", "a1"))).toBe(true);
        // The pinned chart under the ruler is one of the Plan's own rows.
        await toggle(container, "SHEETS / DAY");
        expect(draws(container, output)).toBe(false);
        // The presses go: their rows and the rows beneath them. Their halls' strips are the works' group series', which the
        // crews' halls share, and stay; the crews stay.
        await toggle(container, "Presses");
        expect(draws(container, entry("presses", "1-presses-a", "a1"))).toBe(false);
        expect(drawsStrip(container, entry("groups", "1-presses-a"))).toBe(true);
        expect(draws(container, entry("crews", "3-crews-a", "c1"))).toBe(true);
        // The series are kept under their pick's key, the Plan's own rows and the kinds under the Plan's.
        expect(JSON.parse(localStorage.getItem(keptName("pick.plan.printWorks.pick"))!)).toEqual(["util", "presses"]);
        expect(JSON.parse(localStorage.getItem(keptName("plan.printWorks.series"))!)).toEqual(["rows.output"]);
    });

    test("an authored tab wires its grouping, card metadata, drop action and selection", async () => {
        const { container } = await h.mount(jobsPlan(["customers"], "cards", true), DRAG);
        await settle();
        await openTab(container, "Customers");
        expect(heads(container)).toEqual([["Old Town", "6"], ["North Quay", "5"], ["Riverside", "5"]]);
        expect(cards(container).slice(0, 3)).toEqual([["Alder & Finch", "Retail"], ["Copperleaf Cafe", "Hospitality"], ["Granite Hall", "Events"]]);
        const card = cardNamed(container, "Alder & Finch");
        expect(card.querySelector('svg[data-icon="building"]')).not.toBeNull();
        expect(card.hasAttribute("data-draggable")).toBe(true);
        // The cards a search leaves keep their groups, in the order the cards come.
        await search(container, "arts");
        expect(heads(container)).toEqual([["North Quay", "2"], ["Old Town", "1"]]);
        expect(cards(container).map(([name]) => name)).toEqual(["Driftwood Museum", "Harbour Arts Society", "Heathfield Theatre"]);
        await search(container, "northwind");
        expect(cards(container).map(([name]) => name)).toEqual(["Northwind Outfitters"]);
        // Its key alone finds a card: neither its label nor its meta holds it.
        await search(container, "alder-finch");
        expect(cards(container).map(([name]) => name)).toEqual(["Alder & Finch"]);
        await search(container, "");
        const placed = () => ["Alder & Finch", "Granite Hall"].map((name) => cardNamed(container, name).hasAttribute("data-placed"));
        fireEvent.click(cardNamed(container, "Alder & Finch"));
        await settle();
        expect(placed()).toEqual([true, false]);
        fireEvent.click(cardNamed(container, "Granite Hall"));
        await settle();
        expect(placed()).toEqual([false, true]);
        fireEvent.click(cardNamed(container, "Granite Hall"));
        await settle();
        expect(panel(container).querySelector("[data-placed]")).toBeNull();
    });

    test("empty source tabs explain what is missing", async () => {
        await h.commit(ex.planPrintJobs, allScheduled());
        await h.commit(ex.planPrintCustomers, new Map() as unknown as Customers);
        const { container } = await h.mount(jobsPlan(["backlog", "customers", "events"]), DRAG);
        await settle();
        expect(tabs(pane(container))).toEqual(["Backlog 0", "Customers 0", "Events 0"]);
        await openTab(container, "Backlog");
        expect(emptyState(container)).toEqual(["fas box-open", "Backlog clear", "Every event is scheduled."]);
        await openTab(container, "Customers");
        expect(emptyState(container)).toEqual(["fas box-open", "Nothing in Customers", "Customers lists nothing yet."]);
        await openTab(container, "Events");
        expect(emptyState(container)).toEqual(["fas box-open", "No templates", "No event kind declares a template to drag in."]);
    });

    test("pane state persists per Plan id", async () => {
        const first = await h.mount(jobsPlan(["events", "backlog"], "ops"), DRAG);
        await settle();
        await openTab(first.container, "Backlog");
        fireEvent.click(within(pane(first.container)).getByRole("button", { name: "Collapse Library" }));
        await settle();
        first.unmount();

        // The same Plan, again: collapsed, and on its Backlog tab once opened.
        const again = await h.mount(jobsPlan(["events", "backlog"], "ops"), DRAG);
        await settle();
        expect(pane(again.container).hasAttribute("data-collapsed")).toBe(true);
        fireEvent.click(within(pane(again.container)).getByRole("button", { name: "Expand Library" }));
        await settle();
        expect(panel(again.container).querySelector("[data-library]")!.getAttribute("data-library")).toBe("plan.library.ops:backlog");
        again.unmount();

        // Another Plan keeps its own.
        const other = await h.mount(jobsPlan(["events", "backlog"], "night"), DRAG);
        await settle();
        expect(pane(other.container).hasAttribute("data-collapsed")).toBe(false);
        expect(panel(other.container).querySelector("[data-library]")!.getAttribute("data-library")).toBe("plan.library.night:events");
    });

    test("hidden state is ignored without its tab or with invalid storage", async () => {
        // The jobs' bars on Press A1, where its first job runs.
        const bars = (c: HTMLElement) => c.querySelectorAll(`${rowAt(entry("presses", "a1"))} [data-run]`).length;
        localStorage.setItem(keptName("plan.series"), JSON.stringify(["events.job"]));
        const { container } = await h.mount(jobsPlan(["events"]), DRAG);
        await settle();
        expect(bars(container)).toBeGreaterThan(0);
        cleanup();
        // A page of its own, over what storage holds by mistake.
        resetKept();
        localStorage.setItem(keptName("plan.series"), JSON.stringify({ "events.job": true }));
        const odd = await h.mount(jobsPlan(["series"]), DRAG);
        await settle();
        expect(bars(odd.container)).toBeGreaterThan(0);
    });
});

describe("the Series tab over a canvas whose series are picked (#590)", () => {
    /** A `PickBindType` closure — the whole surface the panel consumes. */
    function fakePick(hidden: string[] = [], key = "test.plan.pick") {
        let st = [...hidden];
        return {
            key,
            state: { read: () => st, write: (n: string[]) => { st = n; return null; }, has: () => true },
            items: [
                { id: "a", title: "Press jobs", subtitle: none, icon: none, count: none, narrowed: false },
                { id: "b", title: "Hall load", subtitle: none, icon: none, count: none, narrowed: false },
                { id: "c", title: "Crew shifts", subtitle: none, icon: none, count: none, narrowed: false },
            ],
        };
    }

    /** A line of the Series tab's own, known at build. */
    const own = (id: string, title: string) => ({ id, title, subtitle: none, icon: none, count: none, narrowed: false });

    /** A Series tab listing a kind of its own before the pick and a row after. */
    const SERIES_TAB = [variant("series", {
        kinds: [own("events.job", "Print job")],
        rows: [{ item: own("rows.ms", "Milestones"), hides: variant("rows", "ms") }],
    })] as unknown as PlanValue["library"];

    /** A canvas of one row whose series are picked — or, with no pick, not — under a library of a Series tab. */
    function renderPicked(pick: ReturnType<typeof fakePick> | { key: string; state: unknown; items: unknown[] } | undefined, library: PlanValue["library"] = SERIES_TAB) {
        initializeStore(new UIStore());
        const root = {
            rows: variant("inline", oneBlock([{
                id: rowId("m1"), parent: none,
                gutter: { label: "Row", id: false, sub: none, value: none, meta: none, stacked: false, swatches: [] },
                kind: variant("span", { runs: [], decisions: [], ports: [], rollup: none }),
                collapsed: false, pinned: false, height: none, status: none, expand: none,
            }] as never)),
            links: [],
            axis: variant("time", { mode: variant("resolution", { window: some({ min: FIRST, max: LAST }), resolution: variant("week", null), resolutions: [] }), now: none, format: none, bounds: none }),
            grain: none, popover: none, hover: none, expandRender: none, expandGutter: none, pick: pick === undefined ? none : some(pick), slice: none, nested: none, footer: [],
            id: none, sources: [], editing: none, canDrop: none, onSelect: none, onElementClick: none, onGroupToggle: none, onGrainChange: none, ui: none,
            style: none,
        } as unknown as PlanRootValue;
        return render(
            <ChakraProvider value={system}>
                <EastChakraPlan value={root} storageKey="plan-picked" library={library} />
            </ChakraProvider>,
        );
    }

    test("Plan combines its own visibility with Pick state and follows external writes", async () => {
        const pick = fakePick(["c"]);
        const { container } = renderPicked(pick);
        await settle();
        await openTab(container, "Series");
        expect(lines(container)).toEqual([["Print job", true], ["Press jobs", true], ["Hall load", true], ["Crew shifts", false], ["Milestones", true]]);
        await toggle(container, "Press jobs");
        expect(pick.state.read()).toEqual(["c", "a"]);
        expect(localStorage.getItem(keptName("plan.series"))).toBe(JSON.stringify([]));
        act(() => {
            fireEvent.click(within(panel(container)).getByRole("button", { name: "Toggle Print job" }));
            fireEvent.click(within(panel(container)).getByRole("button", { name: "Toggle Milestones" }));
        });
        await settle();
        expect(pick.state.read()).toEqual(["c", "a"]);
        expect(localStorage.getItem(keptName("plan.series"))).toBe(JSON.stringify(["events.job", "rows.ms"]));
        // An external write must refresh the combined panel without replacing rows.
        act(() => {
            pick.state.write([]);
            getStore().write(pick.key, new Uint8Array());
        });
        expect(lines(container)).toEqual([
            ["Print job", false], ["Press jobs", true], ["Hall load", true], ["Crew shifts", true], ["Milestones", false],
        ]);
    });

    test("what the tab switches of the picked series is kept under the pick's key, and goes back into a new page's pick", async () => {
        const first = renderPicked(fakePick(["c"]));
        await settle();
        await openTab(first.container, "Series");
        await toggle(first.container, "Press jobs");
        await toggle(first.container, "Crew shifts");
        expect(localStorage.getItem(keptName("pick.test.plan.pick"))).toBe(JSON.stringify(["a"]));
        first.unmount();

        // A reload: the pick as its program sets it, the browser's storage kept.
        resetKept();
        const pick = fakePick(["c"]);
        renderPicked(pick).unmount();
        expect(pick.state.read()).toEqual(["a"]);

        // An id the pick no longer lists is dropped on the way back.
        localStorage.setItem(keptName("pick.test.plan.pick"), JSON.stringify(["b", "gone"]));
        resetKept();
        const renamed = fakePick(["c"]);
        renderPicked(renamed).unmount();
        expect(renamed.state.read()).toEqual(["b"]);
        // Without the Series tab nothing drives the pick from here, so nothing goes back.
        const untabbed = fakePick(["c"]);
        renderPicked(untabbed, [] as unknown as PlanValue["library"]).unmount();
        expect(untabbed.state.read()).toEqual(["c"]);
        // A pick the tab never wrote opens as its program sets it.
        localStorage.removeItem(keptName("pick.test.plan.pick"));
        resetKept();
        const fresh = fakePick(["c"]);
        renderPicked(fresh).unmount();
        expect(fresh.state.read()).toEqual(["c"]);
    });

    /** A part of a press: one row beneath it. */
    const Part = StructType({ v: FloatType });
    /** A press, drawn three ways, with its parts beneath. */
    const Press = StructType({ v: FloatType, parts: DictType(StringType, Part) });

    /**
     * Two presses, each one row a view — its jobs, its load, its sheets — the first with a part beneath it, their
     * series picked through the Series tab under the Plan's id, the ones `hidden` names off to start.
     */
    const viewsPlan = (hidden: string[]) => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const data = $.const(new Map([
            ["p03", { v: 1.0, parts: new Map([["k1", { v: 5.0 }]]) }],
            ["p04", { v: 2.0, parts: new Map() }],
        ]), DictType(StringType, Press));
        return Plan({
            id: "views",
            axis: Plan.axis({ window: { min: FIRST, max: LAST }, resolution: "week" }),
            data,
            series: [Plan.series.views(Press, {
                key: "presses", title: "Presses",
                children: Plan.children("parts", [
                    Plan.series.heat(Part, { key: "parts", title: "Parts", label: (_part, key) => key, cells: () => Plan.heatCells([]) }),
                ]),
            }, [
                Plan.series.span(Press, { key: "press-jobs", title: "Jobs", label: (_press, key) => key, runs: () => [] }),
                Plan.series.heat(Press, { key: "press-load", title: "Load", label: (_press, key) => key, cells: () => Plan.heatCells([]) }),
                Plan.series.table(Press, { key: "press-sheets", title: "Sheets", label: (_press, key) => key, cells: () => Plan.tableCells([]) }),
            ])],
            hidden,
            library: [Plan.library.series()],
        });
    }))) });

    test("a `views` is listed as its members, each switched alone: a member off takes its rows, the entry's children nest under the first left, and what is off is kept under the Plan's id (#1541)", async () => {
        const first = await h.mount(viewsPlan(["press-sheets"]), DRAG);
        await settle();
        const { container } = first;
        await openTab(container, "Series");
        // No line for the views themselves: each member its own, the one `hidden` names off to start, then the entry's children.
        expect(lines(container)).toEqual([["Jobs", true], ["Load", true], ["Sheets", false], ["Parts", true]]);
        const jobs = entry("press-jobs", "p03");
        const load = entry("press-load", "p03");
        const sheets = entry("press-sheets", "p03");
        const part = entry("parts", "p03", "k1");
        const drawn = (c: HTMLElement) => [jobs, load, sheets, part].map((id) => draws(c, id));
        /** Folds or opens a row by its caret. */
        const fold = async (c: HTMLElement, id: PlanRowId) => {
            fireEvent.click(slot(c, "main")!.querySelector<HTMLElement>(`${rowAt(id)} [data-plan-caret]`)!);
            await settle();
        };
        expect(drawn(container)).toEqual([true, true, false, true]);
        // The part nests under the first view row: folding the jobs takes it, the load beside them stays.
        await fold(container, jobs);
        expect(drawn(container)).toEqual([true, true, false, false]);
        await fold(container, jobs);
        expect(drawn(container)).toEqual([true, true, false, true]);
        // The jobs off: their rows alone go, and the part nests under the load, the first left.
        await toggle(container, "Jobs");
        expect(drawn(container)).toEqual([false, true, false, true]);
        expect(draws(container, entry("press-load", "p04"))).toBe(true);
        await fold(container, load);
        expect(drawn(container)).toEqual([false, true, false, false]);
        await fold(container, load);
        expect(drawn(container)).toEqual([false, true, false, true]);
        // Every member off: no row of the press, and none beneath one.
        await toggle(container, "Load");
        expect(drawn(container)).toEqual([false, false, false, false]);
        // The sheets on: the part nests under them.
        await toggle(container, "Sheets");
        expect(drawn(container)).toEqual([false, false, true, true]);
        expect(lines(container)).toEqual([["Jobs", false], ["Load", false], ["Sheets", true], ["Parts", true]]);
        // Kept for the viewer under the Plan's id, the pick's key.
        expect(localStorage.getItem(keptName("pick.plan.views.pick"))).toBe(JSON.stringify(["press-jobs", "press-load"]));
        first.unmount();

        // A reload: the pick as its program seeds it, the browser's storage kept.
        resetKept();
        const again = await h.mount(viewsPlan(["press-sheets"]), DRAG);
        await settle();
        expect(drawn(again.container)).toEqual([false, false, true, true]);
        await openTab(again.container, "Series");
        expect(lines(again.container)).toEqual([["Jobs", false], ["Load", false], ["Sheets", true], ["Parts", true]]);
    });

    test("an empty Series tab explains that there is nothing to hide", async () => {
        const { container } = renderPicked(undefined, [variant("series", { kinds: [], rows: [] })] as unknown as PlanValue["library"]);
        await settle();
        await openTab(container, "Series");
        const title = within(panel(container)).getByRole("heading");
        expect([markOf(title.parentElement!.previousElementSibling), title.textContent, title.nextElementSibling?.textContent])
            .toEqual(["fas box-open", "No series", "This plan shows nothing to hide."]);
    });
});
