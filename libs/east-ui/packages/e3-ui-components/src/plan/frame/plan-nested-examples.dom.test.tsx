/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The nested series example (#1439), on e3 itself: `planNestedAll` mounts as
 * a surface mounts it, its rows read through the record's indexes and its
 * collections through the nested series index a cell at a time, its Plan built
 * with no refusal and every row drawn; its series picked, each — a series
 * nested in another among them — switched off and on alone from the library's
 * Series tab (#1541, U3); each series kind switched off to start
 * — a chart, events, cards and buckets — drawing, once switched on, what the
 * index holds of each works; and a crew's hours typed into a week, the works'
 * sum above moving at once, and saved: one commit, read back whole, nothing
 * left pending.
 */

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { DateTimeType, East, FloatType, SortedMap, StringType, compareFor, equalFor } from "@elaraai/east";
import { StateRuntime, UIStore, editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-nested";
import type { TreePath } from "@elaraai/e3-types";
import { boundFrame, frameScrolls } from "../../sheet/frame.test-utils.js";
import { instantKey, timeInstant } from "../instant.js";
import { planMessages } from "../messages.js";
import { axisFormatter } from "../rows/chart-geometry.js";
import { act, entry, pickDate, planHarness, rowAt, settle, slot } from "./harness.test-utils.js";
import { conflictCards } from "../../e3-web-mount.test-utils.js";
import { keptName } from "@elaraai/east-ui-components/internal";

const h = planHarness({ "plan/plan-nested": ex });

/** A record's path, as e3's requests name it. */
const pathText = (path: TreePath) => path.map((step) => step.value).join(".");

// The examples' frames as a browser lays them: 700px tall, each mounted row as tall as it draws.
let restore: (() => void)[] = [];
beforeEach(() => { restore = [boundFrame(700), frameScrolls()]; });
afterEach(() => { for (const undo of restore.reverse()) undo(); });

/** What a mounted Plan drew: its rows — a group's strip among them — and anything it could not draw. */
function drawn(c: HTMLElement) {
    const main = slot(c, "main") ?? c;
    return {
        rows: main.querySelectorAll("[role='treegrid'] [role='row']").length,
        refused: [...c.querySelectorAll("[data-plan-diagnostic],[data-plan-error],[role='alert']")].map((el) => el.textContent ?? ""),
    };
}

/**
 * Every series of planNestedAll, as the Series tab lists them, by the section each stands in (#1680's review): the
 * section, then its series, each before the series nested in it (U3).
 */
const SECTIONS = {
    "Jobs": ["Jobs", "Runs and alarms"],
    "Load": ["Load", "Heat strip"],
    "Crew hours": ["Crew hours", "Table", "Crew"],
    "Parts": ["Parts", "Tree", "Part"],
    "Load line": ["Load line", "Line"],
    "Alarms": ["Alarms", "Marks"],
    "Job chips": ["Job chips", "Chips"],
    "Alarm tiles": ["Alarm tiles", "Tiles"],
} as const;
const SERIES = Object.values(SECTIONS).flat();

/** planNestedAll mounted with one section shown alone, from the library's Series tab: its works' rows at the top. */
async function alone(section: keyof typeof SECTIONS) {
    const { container: c } = await h.mount(ex.planNestedAll);
    await settle();
    const pane = slot(c, "start")!;
    fireEvent.click([...pane.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Series "))!);
    await settle();
    const panel = () => pane.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
    const shown: readonly string[] = SECTIONS[section];
    for (const name of SERIES) {
        const toggle = () => [...panel().querySelectorAll<HTMLElement>("button[aria-pressed]")].find((b) => b.getAttribute("aria-label") === `Toggle ${name}`)!;
        if ((toggle().getAttribute("aria-pressed") === "true") === shown.includes(name)) continue;
        fireEvent.click(toggle());
        await settle();
    }
    return c;
}

/** A mounted planNestedAll's Series tab, opened: its lines, each a series and whether it is on, and a toggle by its title. */
async function series(c: HTMLElement) {
    const pane = slot(c, "start")!;
    fireEvent.click([...pane.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Series "))!);
    await settle();
    const panel = () => pane.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
    return {
        lines: () => [...panel().querySelectorAll<HTMLElement>("[data-slot='pickPanel'] button[aria-pressed]")]
            .map((line) => [line.getAttribute("aria-label")!.replace(/^Toggle /, ""), line.getAttribute("aria-pressed") === "true"]),
        toggle: async (name: string) => {
            fireEvent.click([...panel().querySelectorAll<HTMLElement>("button[aria-pressed]")].find((b) => b.getAttribute("aria-label") === `Toggle ${name}`)!);
            await settle();
        },
    };
}

/** The first works, W-10001, as the generator made it. */
const firstWorks = East.compile(ex.generateWorks, [])(0n, 522n);
/** The window the example opens at, its thirteen weeks from Monday 28 September 2026. */
const FROM = new Date("2026-09-28T00:00:00Z");
const TO = new Date("2026-12-28T00:00:00Z");
const order = compareFor(DateTimeType);
/** Whether an instant lies in the window. */
const inWindow = (at: Date) => order(at, FROM) >= 0 && order(at, TO) < 0;
/** The keys a row's elements draw, by the attribute naming them. */
const keysOf = (c: HTMLElement, row: string, attribute: string) =>
    [...c.querySelectorAll<HTMLElement>(`${row} [${attribute}]`)].map((el) => el.getAttribute(attribute)!);

/**
 * planNestedAll mounted with Jobs and Load switched off and every works unfolded, and the first crew's first week of
 * hours in the window typed 500 — written with Enter, or left in the field: its cells, and how to read them.
 *
 * @param enter - Whether Enter writes the number
 */
async function typedCrewHours({ enter = true }: { enter?: boolean } = {}) {
    const { container: c } = await h.mount(ex.planNestedAll);
    await settle();
    // Jobs and Load switched off, and every works unfolded: the first works' crews under its crew hours.
    const pane = slot(c, "start")!;
    fireEvent.click([...pane.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Series "))!);
    await settle();
    for (const name of ["Jobs", "Load"]) {
        const panel = pane.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
        fireEvent.click([...panel.querySelectorAll<HTMLElement>("button[aria-pressed]")].find((b) => b.getAttribute("aria-label") === `Toggle ${name}`)!);
        await settle();
    }
    // The section headers start open while each works starts folded under them, so Collapse all then Expand all unfolds every works (#1817).
    const fold = () => slot(c, "toolbar")!.querySelector<HTMLElement>("[data-plan-fold-all]")!;
    await act(async () => { fireEvent.click(fold()); });
    await settle();
    await act(async () => { fireEvent.click(fold()); });
    await settle();
    // The first crew's first week of hours in the window, as the generator made it: its works' sum that week is its alone.
    const crews = [...East.compile(ex.generateWorks, [])(0n, 522n).crews.values()];
    const from = new Date("2026-09-28T00:00:00Z").getTime();
    const to = new Date("2026-12-28T00:00:00Z").getTime();
    const [week, hours] = [...crews[0]!.hours].find(([at]) => at.getTime() >= from && at.getTime() < to)!;
    expect(crews[1]!.hours.has(week)).toBe(false);
    const key = instantKey(timeInstant(week));
    const cellOf = (...path: string[]) => [...c.querySelectorAll<HTMLElement>(`${rowAt(entry(path.length === 1 ? "crews" : "crew", ...path))} [data-cell]`)]
        .find((cell) => cell.getAttribute("data-cell") === key);
    const printed = (cell: HTMLElement | undefined) => cell?.querySelector("[data-part='0']")?.textContent ?? "none";
    await waitFor(() => expect(printed(cellOf("W-10001", "C-10001-1"))).toBe(String(hours)));
    expect(printed(cellOf("W-10001"))).toBe(String(hours));
    await act(async () => { fireEvent.doubleClick(cellOf("W-10001", "C-10001-1")!); });
    const input = c.querySelector<HTMLInputElement>("[data-plan-typing] input")!;
    await act(async () => { fireEvent.input(input, { target: { value: "500" } }); });
    if (enter) await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
    await settle();
    return { c, cellOf, printed, week };
}

describe("the nested series example on e3 (#1439)", () => {
    test("planNestedAll: its rows paged lean, its collections read a cell at a time through plan_works_in_time, every row drawn", async () => {
        const { container: c } = await h.mount(ex.planNestedAll);
        await settle();
        const { rows, refused } = drawn(c);
        expect(refused).toEqual([]);
        expect(rows).toBeGreaterThan(0);
        const dataset = pathText(ex.planWorks.path as TreePath);
        expect(h.readKinds(dataset)).toContain("page");
        expect(h.readKinds(dataset, ex.planWorks.indexes.plan_works_in_time.name)).toContain("runs");
        // Nothing read whole, nor a row by its key: no gesture asked for one.
        expect(h.requests("rows", dataset)).toEqual([]);
        expect(h.requests("read", dataset)).toEqual([]);
    });

    test("planNestedAll: the Series tab lists every series, and switching one off takes its rows and on brings them back", async () => {
        const { container: c } = await h.mount(ex.planNestedAll);
        await settle();
        const pane = slot(c, "start")!;
        const tab = [...pane.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Series "))!;
        fireEvent.click(tab);
        await settle();
        const panel = () => pane.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
        const lines = () => [...panel().querySelectorAll<HTMLElement>("[data-slot='pickPanel'] button[aria-pressed]")]
            .map((line) => [line.getAttribute("aria-label")!.replace(/^Toggle /, ""), line.getAttribute("aria-pressed") === "true"]);
        // Each section, then its series: a section off to start holds its series, on, until it is switched on.
        expect(lines()).toEqual([["Jobs", true], ["Runs and alarms", true], ["Load", true], ["Heat strip", true],
            ["Crew hours", true], ["Table", true], ["Crew", true], ["Parts", true], ["Tree", true], ["Part", true],
            ["Load line", false], ["Line", true], ["Alarms", false], ["Marks", true], ["Job chips", false], ["Chips", true],
            ["Alarm tiles", false], ["Tiles", true]]);
        const jobs = () => slot(c, "main")!.querySelector(rowAt(entry("works", "W-10001")));
        expect(jobs()).not.toBeNull();
        const toggle = async (name: string) => {
            fireEvent.click([...panel().querySelectorAll<HTMLElement>("button[aria-pressed]")].find((b) => b.getAttribute("aria-label") === `Toggle ${name}`)!);
            await settle();
        };
        await toggle("Jobs");
        await waitFor(() => expect(jobs()).toBeNull());
        // On again, its rows come back above the load the view kept: at the top, the first works' jobs draw again.
        await toggle("Jobs");
        await act(async () => { c.querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!.scrollTo({ top: 0 }); });
        await waitFor(() => expect(jobs()?.querySelector("[data-run]")).not.toBeNull());
    });

    test("planNestedAll: the series a viewer switched open as they were left after a reload", async () => {
        const first = await h.mount(ex.planNestedAll);
        await settle();
        const tab = await series(first.container);
        // The load as a line alone, its rows at the top: the sections above it switched off, each series nested in
        // another switched off alone, and the alarms, chips and tiles staying off, as they start.
        for (const name of ["Jobs", "Load", "Crew hours", "Crew", "Parts", "Part", "Load line"]) await tab.toggle(name);
        first.unmount();

        // A reload: a new page's store, holding the pick as the program sets it, and the browser's storage kept.
        StateRuntime.initializeStore(new UIStore());
        const { container: c } = await h.mount(ex.planNestedAll);
        await settle();
        expect((await series(c)).lines()).toEqual([["Jobs", false], ["Runs and alarms", true], ["Load", false], ["Heat strip", true],
            ["Crew hours", false], ["Table", true], ["Crew", false], ["Parts", false], ["Tree", true], ["Part", false],
            ["Load line", true], ["Line", true], ["Alarms", false], ["Marks", true], ["Job chips", false], ["Chips", true],
            ["Alarm tiles", false], ["Tiles", true]]);
        expect(slot(c, "main")!.querySelector(rowAt(entry("works", "W-10001")))).toBeNull();
        await waitFor(() => expect(slot(c, "main")!.querySelector(rowAt(entry("load-line", "W-10001")))).not.toBeNull());
        // Kept under the Plan's id.
        expect(new Set(JSON.parse(localStorage.getItem(keptName("pick.plan.planNestedAll.pick"))!)))
            .toEqual(new Set(["jobs", "loads", "crew-hours", "crew", "parts-tree", "parts", "alarms", "job-cards", "alarm-buckets"]));
    });

    test("planNestedAll: with every series switched off, the strip still spans what they hold", async () => {
        const { container: c } = await h.mount(ex.planNestedAll);
        await settle();
        const caption = () => c.querySelector("[data-plan-horizon-caption]")?.textContent;
        await waitFor(() => expect(caption()).toBeDefined());
        const spanned = caption();
        const tab = await series(c);
        // Every line switched off: each section, and each series in one.
        for (const [name, on] of tab.lines()) if (on) await tab.toggle(String(name));
        expect(tab.lines().filter(([, on]) => on)).toEqual([]);
        // The horizon as it was — not the window and as much again either side. (Its bars are measured in the browser:
        // jsdom lays the strip out at no width.)
        expect(caption()).toBe(spanned);
    });

    test("planNestedAll: its load as a line, switched on, reads the works' load through the index: the chart says its least, greatest and last value in the window", async () => {
        const c = await alone("Load line");
        const values = [...firstWorks.load].filter(([at]) => inWindow(at)).map(([, value]) => value);
        expect(values.length).toBeGreaterThan(1);
        const sorted = [...values].sort(compareFor(FloatType));
        const fmt = axisFormatter(undefined, "en-US");
        const said = planMessages.chartSummary({ parts: [planMessages.chartLayerValues({
            layer: planMessages.chartLayer({ kind: "line", index: undefined }),
            min: fmt(sorted[0]!), max: fmt(sorted[sorted.length - 1]!), last: fmt(values[values.length - 1]!), n: 0, breaches: "0",
        })] });
        await waitFor(() => expect(c.querySelector(`${rowAt(entry("load-line", "W-10001"))} [data-plan-chart]`)?.getAttribute("aria-label")).toBe(said));
    });

    test("planNestedAll: its alarms as marks, switched on, read through the index: each mark one of the works' alarms, the one in the window among them", async () => {
        const c = await alone("Alarms");
        const row = rowAt(entry("alarm-marks", "W-10001"));
        const shown = [...firstWorks.alarms].filter(([, alarm]) => inWindow(alarm.at)).map(([id]) => id);
        expect(shown.length).toBeGreaterThan(0);
        await waitFor(() => expect(keysOf(c, row, "data-mark")).toEqual(expect.arrayContaining(shown)));
        expect(keysOf(c, row, "data-mark").filter((key) => !firstWorks.alarms.has(key))).toEqual([]);
    });

    test("planNestedAll: its jobs as chips, switched on, read through the index: each chip one of the works' jobs, those in the window among them", async () => {
        const c = await alone("Job chips");
        const row = rowAt(entry("job-chips", "W-10001"));
        const shown = [...firstWorks.jobs].filter(([, job]) => order(job.end, FROM) > 0 && order(job.start, TO) < 0).map(([id]) => id);
        expect(shown.length).toBeGreaterThan(0);
        await waitFor(() => expect(keysOf(c, row, "data-chip")).toEqual(expect.arrayContaining(shown)));
        expect(keysOf(c, row, "data-chip").filter((key) => !firstWorks.jobs.has(key))).toEqual([]);
    });

    test("planNestedAll: its alarms as tiles, switched on, read through the index: each tile one of the works' alarms, the one in the window among them", async () => {
        const c = await alone("Alarm tiles");
        const row = rowAt(entry("alarm-tiles", "W-10001"));
        const shown = [...firstWorks.alarms].filter(([, alarm]) => inWindow(alarm.at)).map(([id]) => id);
        expect(shown.length).toBeGreaterThan(0);
        await waitFor(() => expect(keysOf(c, row, "data-event")).toEqual(expect.arrayContaining(shown)));
        expect(keysOf(c, row, "data-event").filter((key) => !firstWorks.alarms.has(key))).toEqual([]);
    });

    test("planNestedAll: a crew's hours typed into a week move the works' sum above at once", async () => {
        const { c, cellOf, printed } = await typedCrewHours();
        await waitFor(() => expect(printed(cellOf("W-10001", "C-10001-1"))).toBe("500"));
        await waitFor(() => expect(printed(cellOf("W-10001"))).toBe("500"));
    });

    test("planNestedAll: a crew's hours typed, and Crew hours switched off before Enter, are written, not lost: back on, the week reads them, one change pending (#1440)", async () => {
        const { c, cellOf, printed } = await typedCrewHours({ enter: false });
        expect(c.querySelector("[data-plan-typing] input")).not.toBeNull();
        // The eye's click moves no focus: the field leaves with its row, and no blur.
        const tab = await series(c);
        await tab.toggle("Crew hours");
        expect(c.querySelector("[data-plan-typing]")).toBeNull();
        // Written, though its series was off by the time its works row was read whole to draft it.
        await waitFor(() => expect(slot(c, "footer")!.querySelector('[data-plan-count="pending"]')?.textContent).toBe("1 pending"));
        await tab.toggle("Crew hours");
        await act(async () => { c.querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!.scrollTo({ top: 0 }); });
        await settle();
        await waitFor(() => expect(printed(cellOf("W-10001", "C-10001-1"))).toBe("500"));
    });

    test("planNestedAll: a crew's hours drafted while Crew hours is switched off wear the draft's mark once it is switched back on", async () => {
        // Typed, and Crew hours switched off before Enter: the draft is made while the series is off.
        const { c } = await typedCrewHours({ enter: false });
        const tab = await series(c);
        await tab.toggle("Crew hours");
        await waitFor(() => expect(slot(c, "footer")!.querySelector('[data-plan-count="pending"]')?.textContent).toBe("1 pending"));
        // Back on, its rows show the change the draft made, and are marked so — the draft has not moved since.
        await tab.toggle("Crew hours");
        await act(async () => { c.querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!.scrollTo({ top: 0 }); });
        await settle();
        const crew = () => c.querySelector<HTMLElement>(rowAt(entry("crew", "W-10001", "C-10001-1")));
        await waitFor(() => expect(crew()?.hasAttribute("data-draft")).toBe(true));
    });

    test("planNestedAll: a crew's week typed here and otherwise by another planner is a conflict named by its works and its crew, and its Go to focuses the week's cell", async () => {
        const { c, cellOf, week } = await typedCrewHours();
        // Another planner types 700 into the same week of the same crew.
        const sameDay = equalFor(DateTimeType);
        const works = await h.read(ex.planWorks);
        const first = works.get("W-10001")!;
        const crews = new SortedMap([...first.crews].map(([key, crew]) => [key, key !== "C-10001-1" ? crew
            : { ...crew, hours: new SortedMap([...crew.hours].map(([at, hours]) => [at, sameDay(at, week) ? 700 : hours] as const), compareFor(DateTimeType)) }] as const),
        compareFor(StringType));
        await h.commit(ex.planWorks, new SortedMap([...works].map(([key, w]) => [key, key === "W-10001" ? { ...w, crews } : w] as const), compareFor(StringType)));
        const [card, ...more] = await conflictCards(c);
        expect(more).toEqual([]);
        // Named by where it stands: the section its works' crews stand in, the works, the crew.
        expect(card!.item).toBe("Crew hours / Works 10001 / Crew 1");
        // The crew's week wears the warn ring while the conflict waits; the works' sum above it does not.
        expect([cellOf("W-10001", "C-10001-1")!.hasAttribute("data-conflict"), cellOf("W-10001")!.hasAttribute("data-conflict")]).toEqual([true, false]);
        await act(async () => { fireEvent.click(card!.goTo()); });
        await settle();
        expect(document.activeElement).toBe(cellOf("W-10001", "C-10001-1"));
        // Chosen, the ring goes.
        await act(async () => { fireEvent.click(card!.radio("source")); });
        await settle();
        expect(cellOf("W-10001", "C-10001-1")!.hasAttribute("data-conflict")).toBe(false);
    });

    test("planNestedAll: a crew's hours typed are saved: one commit of the works record, read back with nothing pending", async () => {
        const { c, cellOf, printed } = await typedCrewHours();
        await act(async () => { fireEvent.click(within(slot(c, "toolbar")!).getByRole("button", { name: editingMessages.apply() })); });
        await settle();
        expect(h.requests("mutate", ex.planWorks.name)).toHaveLength(1);
        await waitFor(() => expect(slot(c, "footer")!.querySelector('[data-plan-count="pending"]')?.textContent).toBe("0 pending"));
        expect([...(slot(c, "banners")?.querySelectorAll("[data-session-banner]") ?? [])].map((banner) => banner.textContent)).toEqual([]);
        expect(printed(cellOf("W-10001", "C-10001-1"))).toBe("500");
    });
});

describe("the conflicts example (planConflictsTable)", () => {
    /** The week typed into, its window's second. */
    const WEEK = new Date("2026-10-05T00:00:00Z");

    /** planConflictsTable mounted, 500 typed into North works' Crew 1 at {@link WEEK}, and Someone else saves. */
    async function conflicted() {
        const { container: c } = await h.mount(ex.planConflictsTable);
        await settle();
        const key = instantKey(timeInstant(WEEK));
        const cellOf = (...path: string[]) => [...c.querySelectorAll<HTMLElement>(`${rowAt(entry(path.length === 1 ? "crews" : "crew", ...path))} [data-cell]`)]
            .find((cell) => cell.getAttribute("data-cell") === key);
        await waitFor(() => expect(cellOf("W-N", "C-1")).toBeDefined());
        await act(async () => { fireEvent.doubleClick(cellOf("W-N", "C-1")!); });
        const input = c.querySelector<HTMLInputElement>("[data-plan-typing] input")!;
        await act(async () => { fireEvent.input(input, { target: { value: "500" } }); });
        await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
        await settle();
        // Someone else's save puts 10 more hours on every crew's every week: theirs and the 500 here differ.
        await act(async () => { fireEvent.click(within(c).getByRole("button", { name: "Someone else saves" })); });
        await settle();
        return { c, cellOf };
    }

    /** The first day the date navigator shows. */
    const shownFrom = (c: HTMLElement) => new Date(Number(slot(c, "toolbar")!.querySelector("[data-time-navigation='plan']")!.getAttribute("data-time-anchor")));

    test("a crew's week typed here, then Someone else saves, is one conflict named by its works and its crew, its cell wearing the ring until it is chosen", async () => {
        const { c, cellOf } = await conflicted();
        const [card, ...more] = await conflictCards(c);
        expect(more).toEqual([]);
        expect(card!.item).toBe("North works / Crew 1");
        expect([card!.yours, card!.theirs?.split(",").slice(0, 2).join(",")]).toEqual(["Yours, 500", "Theirs, 452"]);
        expect(cellOf("W-N", "C-1")!.hasAttribute("data-conflict")).toBe(true);
        await act(async () => { fireEvent.click(card!.radio("source")); });
        await settle();
        expect(cellOf("W-N", "C-1")!.hasAttribute("data-conflict")).toBe(false);
    });

    test("Go to, its works folded and the dates moved past its week: the dates come back over the week, the works opens, and the crew's week takes the focus, its row selected", async () => {
        const { c, cellOf } = await conflicted();
        const [card] = await conflictCards(c);
        // North works folded, its crews' rows gone; the dates their own thirteen weeks on, the week before them — a
        // date picked: the arrow steps no further than the crews' last week, one week on (#1740).
        await act(async () => { fireEvent.click(c.querySelector<HTMLElement>(`${rowAt(entry("crews", "W-N"))} [data-plan-caret]`)!); });
        await settle();
        await pickDate(c, new Date("2026-12-28T00:00:00Z"));
        expect([c.querySelector(rowAt(entry("crew", "W-N", "C-1"))), shownFrom(c) > WEEK]).toEqual([null, true]);
        await act(async () => { fireEvent.click(card!.goTo()); });
        await settle();
        expect(shownFrom(c) <= WEEK).toBe(true);
        await waitFor(() => expect(document.activeElement).toBe(cellOf("W-N", "C-1")));
        expect(c.querySelector(rowAt(entry("crew", "W-N", "C-1")))!.getAttribute("aria-selected")).toBe("true");
    });
});
