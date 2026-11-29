/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Plan>`'s selection and its inspector (#1197, `Plan Builder Spec.md` §8,
 * §9.8, PB38–PB41, PB60): an event's click on the canvas selects it and its
 * row, Shift, ⌘ or Ctrl adding it to the selection or taking it out (the
 * Calendar's B15); a row's click selects the row in place of the events; Esc
 * clears it all; and an element of a row no event kind draws selects its row,
 * as it always has. The inspector shows what is selected — one event, its
 * kind's own inspector in place of its form, several, a row with its
 * measures at the bucket a click on it named, or nothing — its edit controls
 * on, in one fieldset, as the event kinds take edits (#1194; what each does
 * is `plan-builder-editing.dom.test.tsx`'s), and over its form the refusals
 * holding Save while the app's `ready` refuses it (#1525). A Plan with no
 * event kinds has its inspector too, and over a selected row the refusals of
 * the entry it came from, in the session its rows save through (#1541, U5).
 * Each Plan is the print works', or a test's own over its records, mounted
 * through the dispatcher under the record runtime a surface installs.
 */

import { describe, test, expect } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { East, OptionType, StringType, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Editing, Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-events";
import * as rowDrop from "@elaraai/e3-ui/examples/plan/plan";
import { carryRun } from "../plan-move.test-utils.js";
import { retypeNumber } from "../../e3-web-mount.test-utils.js";
import { boundFrame, overlaidFrame } from "../../sheet/frame.test-utils.js";
import { el, elementKey, entry, planHarness, dropPressRow, ribbonWidth, rowAt, dropRunOf, settle, slot } from "./harness.test-utils.js";
import { flowsPlan } from "./flows.test-utils.js";

const h = planHarness({ "plan/plan-events": ex, "plan/plan": rowDrop });

// ── The print works' rows and events ─────────────────────────────────────────

/**
 * Press A1's landing row of bars and its row of marks beside it, Press A2's, and Crew 1's landing row of chips — each
 * under its group of the works' record (#1541).
 */
const A1 = entry("presses", "1-presses-a", "a1");
const A1_MARKS = entry("presses.marks", "1-presses-a", "a1");
const A2 = entry("presses", "1-presses-a", "a2");
const C1 = entry("crews", "3-crews-a", "c1");
/** The dispatch bay's landing row of buckets. */
const BAY = entry("bays", "7-dispatch", "bay");

/** A job's bar on Press A1. */
const job = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`${rowAt(A1)} ${el("data-run", "job", key)}`)!;
/** A stop's glyph on Press A1 — its label carries its key too, and is no button. */
const stop = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`${rowAt(A1_MARKS)} [role="button"]${el("data-mark", "stop", key)}`)!;
/** A shift's chip on Crew 1. */
const shift = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`${rowAt(C1)} ${el("data-chip", "shift", key)}`)!;

/** The events drawn selected, by their element's key — each pressed, and marked for the recipe's ring. */
const selectedEvents = (c: HTMLElement) => {
    const pressed = [...slot(c, "main")!.querySelectorAll("[aria-pressed='true']")];
    expect(pressed.every((node) => node.hasAttribute("data-selected"))).toBe(true);
    expect(slot(c, "main")!.querySelectorAll("[data-selected]:not([data-plan-row])")).toHaveLength(pressed.length);
    return pressed.map((node) => node.getAttribute("data-run") ?? node.getAttribute("data-chip") ?? node.getAttribute("data-mark"));
};
/** The selected row, by its id's text, or `null`. */
const selectedRow = (c: HTMLElement) => slot(c, "main")!.querySelector("[data-plan-row][aria-selected='true']")?.getAttribute("data-plan-row") ?? null;
/** What the canvas's live region said last. */
const announced = (c: HTMLElement) => c.querySelector("[data-plan-announce]")!.textContent;

/** An element's key, as the canvas prints it. */
const key = (node: HTMLElement) => node.getAttribute("data-run") ?? node.getAttribute("data-chip") ?? node.getAttribute("data-mark");
/** A row's id's text. */
const rowKey = (c: HTMLElement, id: ReturnType<typeof entry>) => c.querySelector(rowAt(id))!.getAttribute("data-plan-row");

/** The print works' four weeks, for a test's own Plan. */
const FIRST = new Date("2026-10-05T00:00:00Z");
const LAST = new Date("2026-11-02T00:00:00Z");

// ============================================================================
// Selecting events on the canvas (the Calendar's B15)
// ============================================================================

describe("selecting events (#1197, the Calendar's B15)", () => {
    test("a click selects one event and its row, the event drawn pressed; a click on another selects it instead, and again holds", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        // Every event's element is a toggle, none of them pressed.
        expect(job(container, "J-1001").getAttribute("aria-pressed")).toBe("false");
        expect(shift(container, "SH-01").getAttribute("aria-pressed")).toBe("false");
        expect(stop(container, "S-01").getAttribute("aria-pressed")).toBe("false");
        expect(selectedEvents(container)).toEqual([]);

        fireEvent.click(job(container, "J-1001"));
        await settle();
        expect(selectedEvents(container)).toEqual([key(job(container, "J-1001"))]);
        expect(selectedRow(container)).toBe(rowKey(container, A1));
        expect(announced(container)).toBe("1 event selected");

        fireEvent.click(job(container, "J-1002"));
        await settle();
        expect(selectedEvents(container)).toEqual([key(job(container, "J-1002"))]);
        fireEvent.click(job(container, "J-1002"));
        await settle();
        expect(selectedEvents(container)).toEqual([key(job(container, "J-1002"))]);
        expect(selectedRow(container)).toBe(rowKey(container, A1));
    });

    test("Shift, ⌘ or Ctrl adds an event of any kind, on any row, to the selection — or takes it out", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.click(job(container, "J-1001"));
        await settle();
        fireEvent.click(shift(container, "SH-01"), { shiftKey: true });
        await settle();
        // The row is the one clicked last.
        expect(selectedRow(container)).toBe(rowKey(container, C1));
        fireEvent.click(stop(container, "S-01"), { metaKey: true });
        await settle();
        expect(new Set(selectedEvents(container))).toEqual(new Set([key(job(container, "J-1001")), key(shift(container, "SH-01")), key(stop(container, "S-01"))]));
        expect(announced(container)).toBe("3 events selected");
        fireEvent.click(job(container, "J-1001"), { ctrlKey: true });
        await settle();
        expect(new Set(selectedEvents(container))).toEqual(new Set([key(shift(container, "SH-01")), key(stop(container, "S-01"))]));
        expect(announced(container)).toBe("2 events selected");
    });

    test("a click on a row selects the row in place of its events, a click in its plot too; Esc clears it all at once", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.click(job(container, "J-1001"));
        fireEvent.click(job(container, "J-1002"), { shiftKey: true });
        await settle();
        expect(selectedEvents(container)).toHaveLength(2);
        // A crew's name — a row with nothing beneath it: a press's name folds its utilisation (#1541).
        fireEvent.click(container.querySelector(`${rowAt(C1)} [role="rowheader"]`)!);
        await settle();
        expect(selectedEvents(container)).toEqual([]);
        expect(selectedRow(container)).toBe(rowKey(container, C1));
        // The same press's plot, beside its jobs.
        fireEvent.click(job(container, "J-1001"));
        await settle();
        fireEvent.click(container.querySelector(`${rowAt(A1)} [data-plan-plot]`)!);
        await settle();
        expect(selectedEvents(container)).toEqual([]);
        expect(selectedRow(container)).toBe(rowKey(container, A1));
        expect(announced(container)).toBe("Selected Press A1");
        // Esc, from the row: the row and the events go in one press.
        fireEvent.click(job(container, "J-1003"));
        fireEvent.click(shift(container, "SH-01"), { shiftKey: true });
        await settle();
        fireEvent.keyDown(container.querySelector(rowAt(C1))!, { key: "Escape" });
        await settle();
        expect(selectedEvents(container)).toEqual([]);
        expect(selectedRow(container)).toBeNull();
        expect(announced(container)).toBe("Selection cleared");
    });

    test("Enter on an event's element selects it, and Shift+Enter adds it", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.keyDown(job(container, "J-1001"), { key: "Enter" });
        await settle();
        expect(selectedEvents(container)).toEqual([key(job(container, "J-1001"))]);
        fireEvent.keyDown(job(container, "J-1003"), { key: "Enter", shiftKey: true });
        await settle();
        expect(selectedEvents(container)).toEqual([key(job(container, "J-1001")), key(job(container, "J-1003"))]);
    });

    test("a commit that moves a selected event keeps it selected where it draws now", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.click(job(container, "J-1001"));
        await settle();
        const jobs = new Map(ex.planPrintJobs.default as ReadonlyMap<string, ValueTypeOf<typeof ex.PrintJob>>);
        jobs.set("J-1001", { ...jobs.get("J-1001")!, press: some("b3") });
        await h.commit(ex.planPrintJobs, jobs);
        expect(container.querySelector(`${rowAt(A1)} ${el("data-run", "job", "J-1001")}`)).toBeNull();
        const moved = container.querySelector<HTMLElement>(`${rowAt(entry("presses", "2-presses-b", "b3"))} ${el("data-run", "job", "J-1001")}`)!;
        expect(moved.getAttribute("aria-pressed")).toBe("true");
        expect(selectedEvents(container)).toEqual([key(moved)]);
    });

    test("an element of a row no event kind draws — a run of a series over a dataset — is no toggle: its click selects its row", async () => {
        const program = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const presses = $.let(Record.bind(ex.planPrintPresses, []));
            const jobs = $.let(Record.bind(ex.planPrintJobs, ["patch"]));
            const stock = $.let(Data.bind(ex.planLinkStock));
            const axis = $.const(Plan.axis({ window: { min: FIRST, max: LAST }, resolution: "day" }));
            return Plan({
                axis,
                // The presses are the canvas's rows, a landing row each (#1541).
                data: presses.read(),
                series: [Plan.series.resources(ex.PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name })],
                events: { job: Schedule.events(jobs, { name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" } }) },
                // Each paper stock's order, over the dataset: a run of the Plan's own.
                rows: [Plan.over(stock, [Plan.series.span(ex.PrintStock, {
                    key: "orders", title: "Orders", label: (s) => s.name,
                    runs: (s) => [Plan.run({ key: "order", start: FIRST, end: LAST, label: s.name, state: "actual" })],
                })])],
            });
        }))) };
        const { container } = await h.mount(program);
        await settle();
        const board = container.querySelector<HTMLElement>(`${rowAt(entry("orders", "board"))} [data-run="order"]`)!;
        expect(board.hasAttribute("aria-pressed")).toBe(false);
        fireEvent.click(container.querySelector<HTMLElement>(`${rowAt(entry("presses", "a1"))} ${el("data-run", "job", "J-1001")}`)!);
        await settle();
        fireEvent.click(board);
        await settle();
        expect(selectedEvents(container)).toEqual([]);
        expect(board.hasAttribute("data-selected")).toBe(false);
        expect(selectedRow(container)).toBe(rowKey(container, entry("orders", "board")));
        // Shift on it adds nothing either.
        fireEvent.click(container.querySelector<HTMLElement>(`${rowAt(entry("presses", "a1"))} ${el("data-run", "job", "J-1001")}`)!);
        await settle();
        fireEvent.click(board, { shiftKey: true });
        await settle();
        expect(selectedEvents(container)).toEqual([]);
    });
});

// ============================================================================
// The inspector (PB38–PB41, PB60)
// ============================================================================

/** The inspector pane. */
const pane = (c: HTMLElement) => slot(c, "end")!;
/** What the inspector shows: `event`, `events`, `row` or `none`. */
const showing = (c: HTMLElement) => pane(c).querySelector("[data-plan-inspector]")?.getAttribute("data-plan-inspector") ?? null;
/** One of the inspector's facts, by its name: its value's words. */
const fact = (c: HTMLElement, name: string) => pane(c).querySelector(`[data-fact=${JSON.stringify(name)}]`)?.textContent ?? null;
/** The facts the inspector shows, by name, in order. */
const factNames = (c: HTMLElement, within: string) => [...pane(c).querySelectorAll(`${within} [data-fact]`)].map((node) => node.getAttribute("data-fact"));
/** A count the inspector shows when nothing is selected. */
const stat = (c: HTMLElement, name: string) => pane(c).querySelector(`[data-count="${name}"]`)?.children[0]?.textContent ?? null;
/** The edit controls' fieldset. */
const edits = (c: HTMLElement) => pane(c).querySelector<HTMLFieldSetElement>("fieldset[data-inspector-edits]")!;

/** Stubs each plot's box at 280px from the left edge — ten pixels a day over the print works' four weeks — so a click names its bucket. */
function plotBoxes(): () => void {
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
        if (!this.hasAttribute("data-plan-plot")) return real.call(this);
        return { x: 0, y: 0, left: 0, top: 0, width: 280, height: 32, right: 280, bottom: 32, toJSON() { return {}; } } as DOMRect;
    };
    return () => { Element.prototype.getBoundingClientRect = real; };
}

describe("the inspector (#1197, PB38–PB41, PB60)", () => {
    test("nothing selected: the window's events, how long they run and the backlog — then three hints (PB41)", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        expect(pane(container).getAttribute("data-frame-slot")).toBe("end");
        expect(showing(container)).toBe("none");
        // 22 jobs, 6 stops, 24 shifts, 2 plate orders, 3 bindery jobs and 3 deliveries.
        // Jobs run 135 h, shifts 192 h and the bindery 22 h; the other kinds are instants.
        expect(["events", "hours", "backlog"].map((name) => stat(container, name))).toEqual(["60", "349", "8"]);
        // A Plan approves and rejects nothing (#1260): nothing to review.
        expect(stat(container, "review")).toBeNull();
        expect(pane(container).querySelectorAll("li")).toHaveLength(3);
    });

    test("hours in the inspector always use one whole-number format, never mixing decimals beside whole counts (#1818)", async () => {
        // Extend J-1001 by 48 minutes (+0.8 h): total becomes 349.8 h and Press A1's 33.8 h.
        const jobs = new Map(ex.planPrintJobs.default as ReadonlyMap<string, ValueTypeOf<typeof ex.PrintJob>>);
        const j1001 = jobs.get("J-1001")!;
        const end = j1001.end.type === "some" ? j1001.end.value : FIRST;
        jobs.set("J-1001", { ...j1001, end: some(new Date(end.getTime() + 48 * 60_000)) });
        await h.commit(ex.planPrintJobs, jobs);
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        expect(["events", "hours", "backlog"].map((name) => stat(container, name))).toEqual(["60", "350", "8"]);
        // A row's hours fact uses the same whole-number format too.
        fireEvent.click(container.querySelector(`${rowAt(A1_MARKS)} [role="rowheader"]`)!);
        await settle();
        expect(["events", "hours"].map((name) => fact(container, name))).toEqual(["7", "34"]);
    });

    test("one event: its kind, its title, when it runs, its facts and its kind's form, the fields its state and lane read left to their lines, its quantity in the form — every edit control on, in one fieldset (PB38, #1194, #1680's review)", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.click(job(container, "J-1001"));
        await settle();
        expect(showing(container)).toBe("event");
        const head = pane(container);
        expect(head.querySelector("[data-inspector-kind]")!.textContent).toBe("Print job");
        expect(head.querySelector("[data-inspector-title]")!.textContent).toBe("Spring catalogue");
        expect(head.querySelector("[data-inspector-when]")!.textContent).toBe("Mon, Oct 5, 2026 · 06:00–14:00");
        expect(head.querySelector('svg[data-icon="file-lines"]')).not.toBeNull();
        expect(factNames(container, "[data-inspector-facts]")).toEqual(["resource", "start", "end", "state"]);
        expect(["resource", "start", "end", "state"].map((name) => fact(container, name)))
            .toEqual(["Press A1", "Oct 5, 2026, 06:00", "Oct 5, 2026, 14:00", "actual"]);
        // A Plan approves and rejects nothing (#1260): no verdict, no Approve or Reject.
        expect(pane(container).querySelector("[data-inspector-verdict]")).toBeNull();
        // The kind's form: the customer, the stock, the sheets — its quantity, typed like any number — and the due date;
        // its state has its own line.
        const form = pane(container).querySelector("[data-inspector-fields='form']")!;
        expect([...form.querySelectorAll("[data-field]")].map((field) => field.getAttribute("data-field"))).toEqual(["customer", "stock", "sheets", "due"]);
        expect(form.querySelector<HTMLInputElement>("[data-field='customer'] input")!.value).toBe("Alder & Finch");
        expect(within(form.querySelector<HTMLElement>("[data-field='sheets']")!).getByRole("spinbutton").getAttribute("aria-valuenow")).toBe("96000");
        // Every edit control in the one fieldset, on: the job's kind takes edits (#1194).
        expect(edits(container).disabled).toBe(false);
        expect(edits(container).contains(form)).toBe(true);
        const actions = [...edits(container).querySelectorAll<HTMLButtonElement>("button[data-inspector-action]")];
        expect(actions.map((b) => b.getAttribute("data-inspector-action"))).toEqual(["duplicate", "delete"]);
        expect(actions.every((b) => !b.disabled)).toBe(true);
    });

    test("a stop shows its kind's own inspector in place of a form — its title and its kind on a segment, in the edits' fieldset; an instant's one time (PB60)", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.click(stop(container, "S-01"));
        await settle();
        expect(showing(container)).toBe("event");
        expect(pane(container).querySelector("[data-inspector-when]")!.textContent).toBe("Wed, Oct 7, 2026 · 12:00");
        expect(factNames(container, "[data-inspector-facts]")).toEqual(["resource", "at"]);
        expect(fact(container, "at")).toBe("Oct 7, 2026, 12:00");
        const own = pane(container).querySelector("[data-inspector-fields='custom']")!;
        expect(pane(container).querySelector("[data-inspector-fields='form']")).toBeNull();
        expect(own.textContent).toContain("Plate change");
        expect(own.textContent).toContain("Service");
        expect(own.querySelector<HTMLInputElement>("input[value='plate_change']")!.checked).toBe(true);
        expect(edits(container).contains(own)).toBe(true);
        expect(edits(container).disabled).toBe(false);
    });

    test("several events: how many, each kind's count, the list in the order they were selected, and the bulk edit — the state, the resource and a shift — on (PB39, #1194)", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.click(job(container, "J-1001"));
        fireEvent.click(shift(container, "SH-01"), { shiftKey: true });
        fireEvent.click(stop(container, "S-01"), { shiftKey: true });
        await settle();
        expect(showing(container)).toBe("events");
        expect(pane(container).querySelector("[data-inspector-several]")!.textContent).toBe("3 events");
        expect([...pane(container).querySelectorAll("[data-inspector-kind-count]")].map((chip) => chip.textContent))
            .toEqual(["Print job ×1", "Stop ×1", "Crew shift ×1"]);
        expect([...pane(container).querySelectorAll("[data-inspector-event]")].map((item) => item.querySelector("span")!.textContent))
            .toEqual(["Spring catalogue", "Early", "Plate change"]);
        const bulk = pane(container).querySelector("[data-inspector-bulk]")!;
        expect([...bulk.querySelectorAll("[data-field]")].map((field) => field.getAttribute("data-field"))).toEqual(["state", "resource"]);
        expect([...bulk.querySelectorAll("[data-inspector-shift] button")].map((b) => b.textContent)).toEqual(["−1 d", "−1 h", "+1 h", "+1 d"]);
        expect(edits(container).contains(bulk)).toBe(true);
        expect(edits(container).disabled).toBe(false);
        expect([...edits(container).querySelectorAll<HTMLButtonElement>("button[data-inspector-action]")].every((b) => !b.disabled)).toBe(true);
    });

    test("a press: its name, its line and its hall, its events in the window, and its measures at the bucket a click on its plot named (PB40)", async () => {
        const restore = plotBoxes();
        try {
            const { container } = await h.mount(ex.planPrintWorks);
            await settle();
            // Its marks' row's name selects it, naming no bucket: its own name folds the utilisation beneath it (#1541).
            fireEvent.click(container.querySelector(`${rowAt(A1_MARKS)} [role="rowheader"]`)!);
            await settle();
            expect(showing(container)).toBe("row");
            expect(pane(container).querySelector("[data-inspector-kind]")!.textContent).toBe("Presses");
            expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Press A1");
            expect(pane(container).querySelector("[data-inspector-line]")!.textContent).toBe("12,000 sheets/h");
            expect(pane(container).querySelector("[data-inspector-group]")!.textContent).toBe("Hall A");
            // Five jobs and two stops; the jobs run 33 h and print 396,000 sheets.
            expect(["events", "hours", "quantities"].map((name) => fact(container, name))).toEqual(["7", "33", "396,000 sheets"]);
            // No bucket named: a hint.
            expect(pane(container).querySelector("[data-inspector-no-bucket]")).not.toBeNull();
            // A click on its plot, halfway through the four weeks: Monday 19 October, its utilisation 75.
            fireEvent.click(container.querySelector(`${rowAt(A1)} [data-plan-plot]`)!, { clientX: 145 });
            await settle();
            expect(selectedRow(container)).toBe(rowKey(container, A1));
            expect(pane(container).querySelector("[data-inspector-measures] > div")!.textContent).toMatch(/^At .*19/);
            expect(fact(container, "measure:util")).toBe("75");
            // Its marks' row is the same press: the same view, the bucket its own click names.
            fireEvent.click(container.querySelector(`${rowAt(A1_MARKS)} [data-plan-plot]`)!, { clientX: 5 });
            await settle();
            expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Press A1");
            expect(fact(container, "measure:util")).toBe("50");
            // So is its utilisation row, a series beneath it: Tuesday 6 October's reading, 12.
            fireEvent.click(container.querySelector(`${rowAt(entry("util", "1-presses-a", "a1"))} [data-plan-plot]`)!, { clientX: 15 });
            await settle();
            expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Press A1");
            expect(["events", "hours"].map((name) => fact(container, name))).toEqual(["7", "33"]);
            expect(fact(container, "measure:util")).toBe("12");
        } finally {
            restore();
        }
    });

    test("an event kind's Unassigned row: the kind's events on no resource; any other row, what it draws at the bucket (PB40)", async () => {
        const restore = plotBoxes();
        try {
            const jobs = new Map(ex.planPrintJobs.default as ReadonlyMap<string, ValueTypeOf<typeof ex.PrintJob>>);
            jobs.set("J-1001", { ...jobs.get("J-1001")!, press: none });
            await h.commit(ex.planPrintJobs, jobs);
            const { container } = await h.mount(ex.planPrintWorks);
            await settle();
            fireEvent.click(container.querySelector(`${rowAt(entry("job.unassigned", "span"))} [role="rowheader"]`)!);
            await settle();
            expect(pane(container).querySelector("[data-inspector-kind]")!.textContent).toBe("Print job");
            expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Unassigned");
            expect(["events", "hours", "quantities"].map((name) => fact(container, name))).toEqual(["1", "8", "96,000 sheets"]);
            expect(pane(container).querySelector("[data-inspector-measures]")).toBeNull();
            // The pinned chart of the sheets printed each day: what it draws at the bucket.
            fireEvent.click(container.querySelector(`${rowAt(entry("", "output"))} [data-plan-plot]`)!, { clientX: 145 });
            await settle();
            expect(pane(container).querySelector("[data-inspector-kind]")!.textContent).toBe("Row");
            expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("SHEETS / DAY");
            // Monday 19 October's column: 144,000 sheets, as the chart's axis prints them.
            expect(fact(container, "measure:" + rowKey(container, entry("", "output")))).toMatch(/^144/);
            expect(pane(container).querySelector("[data-inspector-window]")).toBeNull();
        } finally {
            restore();
        }
    });

    test("the inspector reads its event again as its record commits; an event no longer there is left out, its row shown", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.click(job(container, "J-1001"));
        await settle();
        const jobs = new Map(ex.planPrintJobs.default as ReadonlyMap<string, ValueTypeOf<typeof ex.PrintJob>>);
        jobs.set("J-1001", { ...jobs.get("J-1001")!, title: "Spring catalogue reprint" });
        await h.commit(ex.planPrintJobs, jobs);
        expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Spring catalogue reprint");
        jobs.delete("J-1001");
        await h.commit(ex.planPrintJobs, jobs);
        expect(showing(container)).toBe("row");
        expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Press A1");
    });

    test("collapsed, the pane is a rail with its icon and what is selected — the event's title, how many events, or the row's name", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.click(within(pane(container)).getByRole("button", { name: "Collapse Inspector" }));
        await settle();
        expect(pane(container).hasAttribute("data-collapsed")).toBe(true);
        expect(pane(container).querySelector("[data-dock-detail]")).toBeNull();
        expect(pane(container).querySelector('svg[data-icon="sliders"]')).not.toBeNull();
        const detail = () => pane(container).querySelector("[data-dock-detail]")?.textContent;
        fireEvent.click(job(container, "J-1001"));
        await settle();
        expect(detail()).toBe("Spring catalogue");
        fireEvent.click(job(container, "J-1002"), { shiftKey: true });
        await settle();
        expect(detail()).toBe("2 events");
        fireEvent.click(container.querySelector(`${rowAt(A2)} [data-plan-plot]`)!);
        await settle();
        expect(detail()).toBe("Press A2");
    });

    test("under 1,100 px the inspector opens closed; a viewer who opens it keeps it open across a reload, while at 1,200 px it opens expanded (#1820)", async () => {
        localStorage.clear();
        const restoreHeight = boundFrame(2000);
        try {
            // A Plan with no library (like the 10M steps lab): at 900 px main keeps 580 px beside a pinned inspector,
            // so only the < 1,100 px default keeps the inspector closed at first open.
            const restoreTablet = overlaidFrame(900, 856);
            try {
                const first = await h.mount(pressesOneJobEach, { drag: true });
                await settle();
                expect(pane(first.container).hasAttribute("data-collapsed")).toBe(true);
                fireEvent.click(within(pane(first.container)).getByRole("button", { name: "Expand Inspector" }));
                await settle();
                expect(pane(first.container).hasAttribute("data-collapsed")).toBe(false);
                first.unmount();

                // Reloaded at 900 px: the viewer's persisted open state still wins.
                const reloaded = await h.mount(pressesOneJobEach, { drag: true });
                await settle();
                expect(pane(reloaded.container).hasAttribute("data-collapsed")).toBe(false);
                reloaded.unmount();
            } finally {
                restoreTablet();
            }

            localStorage.clear();
            const restoreWide = overlaidFrame(1200, 880);
            try {
                const wide = await h.mount(pressesOneJobEach, { drag: true });
                await settle();
                expect(pane(wide.container).hasAttribute("data-collapsed")).toBe(false);
                wide.unmount();
            } finally {
                restoreWide();
            }
        } finally {
            restoreHeight();
        }
    });

    test("a Plan given no inspector has no end pane: given a library, its start pane is all it draws beside main", async () => {
        const program = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const presses = $.let(Record.bind(ex.planPrintPresses, []));
            const jobs = $.let(Record.bind(ex.planPrintJobs, ["patch"]));
            const axis = $.const(Plan.axis({ window: { min: FIRST, max: LAST }, resolution: "day" }));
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
                library: [Plan.library.backlog()],
            });
        }))) };
        const { container } = await h.mount(program);
        await settle();
        expect(slot(container, "start")).not.toBeNull();
        expect(slot(container, "end")).toBeNull();
    });
});

// ============================================================================
// The keyboard kept as a control goes with its view (#1398)
// ============================================================================

describe("the inspector keeps the keyboard as a control goes with its view (#1398)", () => {
    test("Duplicate on one event selects its copy: the focus lands on the heading of the view drawn for it, never on the page's body", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.click(job(container, "J-1001"));
        await settle();
        const duplicate = edits(container).querySelector<HTMLElement>("button[data-inspector-action='duplicate']")!;
        duplicate.focus();
        expect(document.activeElement).toBe(duplicate);
        fireEvent.click(duplicate);
        await settle();
        // The copy is selected — J-1001 no more — and Details shows it.
        expect(selectedEvents(container)).toHaveLength(1);
        expect(selectedEvents(container)).not.toContain(key(job(container, "J-1001")));
        expect(showing(container)).toBe("event");
        const focused = document.activeElement ?? document.body;
        expect(focused).not.toBe(document.body);
        expect([focused.hasAttribute("data-focus-home"), focused.closest("[data-plan-inspector]")?.getAttribute("data-plan-inspector"),
            focused.querySelector("[data-inspector-title]")?.textContent]).toEqual([true, "event", "Spring catalogue"]);
    });

    test("Delete on one event hands the keyboard to the canvas's row, as its selection's command does: the inspector's home never takes it back", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        fireEvent.click(job(container, "J-1001"));
        await settle();
        const remove = edits(container).querySelector<HTMLElement>("button[data-inspector-action='delete']")!;
        remove.focus();
        fireEvent.click(remove);
        await settle();
        expect(container.querySelector(`${rowAt(A1)} ${el("data-run", "job", "J-1001")}`)).toBeNull();
        expect(showing(container)).toBe("none");
        // Press A1's row holds the keyboard, Undo and the grid's arrows a key away.
        const focused = document.activeElement ?? document.body;
        expect(focused).not.toBe(document.body);
        expect(focused.closest("[data-plan-row]")?.getAttribute("data-plan-row")).toBe(rowKey(container, A1));
    });

    test("a new selection's Details open at their head: the pane scrolled down a job's form, a stop selected shows from the pane's start (#1680's review)", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        const body = () => pane(container).querySelector<HTMLElement>("[data-dock-body]")!;
        fireEvent.click(job(container, "J-1001"));
        await settle();
        body().scrollTop = 48;
        fireEvent.click(stop(container, "S-01"));
        await settle();
        expect([showing(container), body().scrollTop]).toEqual(["event", 0]);
    });
});

// ============================================================================
// An event's refusals holding Save (#1525)
// ============================================================================

describe("an event's refusals holding Save (#1525)", () => {
    test("a delivery the app's `ready` refuses: a banner over its form names its field by its label, the field ringed; the warning button selects it again, the field taking the keyboard; a fixed field clears it", async () => {
        const { container } = await h.mount(ex.planPrintWorks);
        await settle();
        const toolbar = () => within(slot(container, "toolbar")!);
        const delivery = () => container.querySelector<HTMLElement>(`${rowAt(BAY)} ${el("data-event", "delivery", "D-101")}`)!;
        const banner = () => pane(container).querySelector("[data-inspector-refusals]");
        const ringed = () => [...pane(container).querySelectorAll("[data-inspector-fields='form'] [data-issue]")].map((node) => node.getAttribute("data-field"));
        /** Types the delivery's pallets, committed with Enter. */
        const pallets = async (text: string) => {
            const user = userEvent.setup();
            const input = within(pane(container).querySelector<HTMLElement>("[data-inspector-fields='form'] [data-field='pallets']")!).getByRole("spinbutton");
            await user.clear(input);
            await user.type(input, text);
            await user.keyboard("{Enter}");
            await settle();
        };
        fireEvent.click(delivery());
        await settle();
        expect(showing(container)).toBe("event");
        expect(banner()).toBeNull();
        expect(ringed()).toEqual([]);
        // No pallets: the kind's `ready` refuses the delivery, which holds Save.
        await pallets("0");
        expect(toolbar().getByRole("button", { name: editingMessages.apply() })).toHaveProperty("disabled", true);
        expect(banner()!.textContent).toBe("Not saved yet" + "Pallets: Pallets must be positive");
        expect(ringed()).toEqual(["pallets"]);
        // And the field says why under it, in the app's words: where the keyboard is, whatever of the banner is in view.
        const reasons = () => [...pane(container).querySelectorAll("[data-field-issue]")].map((node) => [node.closest("[data-field]")?.getAttribute("data-field"), node.textContent]);
        expect(reasons()).toEqual([["pallets", "Pallets must be positive"]]);
        // Esc clears the selection; the history's warning button selects the refused delivery again, its refusal over its form —
        // the issue goes before the warning beside it, the holiday catalogue's stored sheets.
        fireEvent.keyDown(container.querySelector(rowAt(BAY))!, { key: "Escape" });
        await settle();
        expect(showing(container)).toBe("none");
        const counted = editingMessages.issuesAndWarnings({ issues: editingMessages.issues({ n: 1, count: "1" }), warnings: editingMessages.warnings({ n: 1, count: "1" }) });
        fireEvent.click(toolbar().getByRole("button", { name: counted }));
        await settle();
        expect(delivery().getAttribute("aria-pressed")).toBe("true");
        expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Handbooks");
        expect(banner()).not.toBeNull();
        // The field it names takes the keyboard, so it is in view in its pane, ready to be set right (#1585).
        expect(document.activeElement).toBe(within(pane(container).querySelector<HTMLElement>("[data-inspector-fields='form'] [data-field='pallets']")!).getByRole("spinbutton"));
        // Two pallets: nothing refuses it — Save on, no banner, no ring.
        await pallets("2");
        expect(toolbar().getByRole("button", { name: editingMessages.apply() })).toHaveProperty("disabled", false);
        expect(banner()).toBeNull();
        expect(ringed()).toEqual([]);
        expect(reasons()).toEqual([]);
    });
});

// ============================================================================
// A Plan of rows alone: its inspector, and a row's refusals holding Save (#1541, U5)
// ============================================================================

/** Monday of ISO week 27, 2026, and of week 39: the ops record's twelve weeks. */
const W27 = new Date("2026-06-29T00:00:00Z");
const W39 = new Date("2026-09-21T00:00:00Z");

/**
 * The ops record's presses as a Plan of rows alone (#1541, U5): no event kinds, its rows saved through `record`, its
 * `ready` letting a press hold one job — a press holding more is refused, by name, on its `jobs` — and its inspector.
 */
const pressesOneJobEach = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const ops = $.let(Data.bindPaged(rowDrop.planDropOps));
    const record = $.let(Record.bind(rowDrop.planDropOps));
    const ready = $.const(East.function([rowDrop.DropOpsRow, StringType], Editing.Types.Readiness, ($2, row, _key) => {
        $2.if(row.jobs.size().greater(1n), ($3) => {
            $3.return(East.value(variant("invalid", [{
                field: "jobs", message: East.str`${row.label} holds ${East.print(row.jobs.size())} jobs — at most 1`,
            }]), Editing.Types.Readiness));
        });
        return East.value(variant("ready", null), Editing.Types.Readiness);
    }));
    const axis = $.const(Plan.axis({ window: { min: W27, max: W39 }, resolution: "week" }));
    return Plan({
        axis, data: ops, record, ready, inspector: true,
        series: [Plan.series.span(rowDrop.DropOpsRow, {
            key: "press", title: "Press jobs", match: (r) => r.series.equal("press"), label: (r) => r.label, id: true,
            runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.label, state: job.state })),
            edit: true,
        })],
        // Shorter than the frame `boundFrame` lays out: its rows mount, as the print works' do.
        style: { height: "360px" },
    });
}))) };

/** Selects a press's row by its name, as a click on its header does. */
async function selectPress(c: HTMLElement, key: string) {
    fireEvent.click(dropPressRow(c, key).querySelector('[role="rowheader"]')!);
    await settle();
}

describe("a Plan of rows alone: its inspector, and a row's refusals holding Save (#1541, U5)", () => {
    test("given `inspector` with no event kinds, it has its pane: nothing selected gives the two hints of rows, none of an event's; a row selected shows the row", async () => {
        const restore = boundFrame(2000);
        try {
            const { container } = await h.mount(pressesOneJobEach, { drag: true });
            await settle();
            expect(pane(container).getAttribute("data-frame-slot")).toBe("end");
            expect(showing(container)).toBe("none");
            // No event to click: the hint of clicking one is left out.
            expect([...pane(container).querySelectorAll("li")].map((hint) => hint.textContent))
                .toEqual(["Click a row's plot to see the row and its measures at that bucket.", "Esc clears what is selected."]);
            await selectPress(container, "p03");
            expect(showing(container)).toBe("row");
            expect(pane(container).querySelector("[data-inspector-kind]")!.textContent).toBe("Row");
            expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("H1-P03");
            // Nothing drafted: nothing refused.
            expect(pane(container).querySelector("[data-inspector-refusals]")).toBeNull();
        } finally {
            restore();
        }
    });

    test("a run carried onto a press that may hold one job: the press's row shows its refusal naming its field, the press it left none; Undo takes it away", async () => {
        const restore = boundFrame(2000);
        try {
            const { container: c } = await h.mount(pressesOneJobEach, { drag: true });
            await settle();
            const banner = () => pane(c).querySelector("[data-inspector-refusals]");
            const save = () => within(slot(c, "toolbar")!).getByRole("button", { name: editingMessages.apply() });
            // J-4624 carried up from H1-P04 onto H1-P03 by the keyboard, its weeks as they were.
            await carryRun(dropRunOf(c, "p04", "j4624")!, { key: "ArrowUp" });
            expect(dropRunOf(c, "p03", "j4624")).not.toBeNull();
            // H1-P03 holds two jobs now: `ready` refuses it, which holds Save.
            expect(save()).toHaveProperty("disabled", true);
            await selectPress(c, "p03");
            expect(showing(c)).toBe("row");
            expect(banner()!.textContent).toBe("Not saved yet" + "Jobs: H1-P03 holds 2 jobs — at most 1");
            // H1-P04, which it left, is drafted too, and refused nothing.
            await selectPress(c, "p04");
            expect(pane(c).querySelector("[data-inspector-title]")!.textContent).toBe("H1-P04");
            expect(banner()).toBeNull();
            // Undo: the job goes back, and with it the refusal.
            await selectPress(c, "p03");
            expect(banner()).not.toBeNull();
            fireEvent.click(within(slot(c, "toolbar")!).getByRole("button", { name: editingMessages.undo() }));
            await settle();
            expect(dropRunOf(c, "p03", "j4624")).toBeNull();
            expect(showing(c)).toBe("row");
            expect(banner()).toBeNull();
        } finally {
            restore();
        }
    });
});

describe("a link kind's link in the inspector (#1541, U10)", () => {
    /** Example 16's Plan — the works' centres, their four event kinds and the flows between them — with its inspector. */
    const flows = flowsPlan();
    const hit = (c: HTMLElement, key: string) => [...c.querySelectorAll("[data-link]")].find((path) => path.getAttribute("data-link-key") === elementKey("flow", key));
    const fact = (c: HTMLElement, name: string) => pane(c).querySelector(`[data-fact="${name}"]`)?.textContent ?? null;
    const toolbar = (c: HTMLElement) => within(slot(c, "toolbar")!);

    /** Picks a choice of Connect to…'s chooser, by its field and its words. Returns every choice it offered. */
    async function connectTo(c: HTMLElement, key: string, option: string): Promise<(string | null)[]> {
        const trigger = pane(c).querySelector<HTMLElement>(`[data-inspector-fields="connect"] [data-field="${key}"] [data-scope=select][data-part=trigger]`)!;
        fireEvent.click(trigger);
        await settle();
        const listbox = document.getElementById(trigger.getAttribute("aria-controls")!)!;
        const offered = within(listbox).getAllByRole("option").map((choice) => choice.textContent);
        fireEvent.click(within(listbox).getByRole("option", { name: option }));
        await settle();
        return offered;
    }
    /** Selects Catalogue covers (J-2001), a job on Press A1. */
    async function selectCovers(c: HTMLElement) {
        fireEvent.click(c.querySelector(`${rowAt(entry("presses", "a1"))} ${el("data-run", "job", "J-2001")}`)!);
        await settle();
    }

    test("an event's Connect to… draws a link without a drag: a choice among the events its kind's end takes draws it, a draft, selected; Undo takes it back", async () => {
        const { container } = await h.mount(flows);
        await settle();
        await selectCovers(container);
        expect(showing(container)).toBe("event");
        const group = pane(container).querySelector('[data-inspector-fields="connect"]')!;
        expect(group.getAttribute("aria-label")).toBe("Connect a flow");
        // One link kind runs from a job: no choice of it is asked.
        expect(group.querySelector('[data-field="kind"]')).toBeNull();
        const offered = await connectTo(container, "to", "Price lists");
        // The events the canvas draws that a flow may end at — jobs, bindery jobs, deliveries — but the job itself, and no plates.
        expect(offered).toContain("Catalogue");
        expect(offered).not.toContain("Catalogue covers");
        expect(offered).not.toContain("Catalogue plates");
        // The flow is drawn: a draft of the flows' record, selected, so the pane shows it.
        expect(showing(container)).toBe("link");
        expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Catalogue covers → Price lists");
        fireEvent.click(toolbar(container).getByRole("button", { name: editingMessages.undo() }));
        await settle();
        expect((toolbar(container).getByRole("button", { name: editingMessages.undo() }) as HTMLButtonElement).disabled).toBe(true);
    });

    test("Connect to… is held to the Plan's `canConnect` as a Connect drag is: refused, the field says why, and no link is drawn", async () => {
        const vetoed = flowsPlan({ canConnect: () => East.function([Plan.Types.ConnectCandidate], OptionType(StringType), ($, candidate) => {
            const said = $.let(none, OptionType(StringType));
            $.if(candidate.to.key.equal("J-2004"), ($2) => { $2.assign(said, some("Price lists are already at the bindery")); });
            return said;
        }) });
        const { container } = await h.mount(vetoed);
        await settle();
        await selectCovers(container);
        await connectTo(container, "to", "Price lists");
        expect(showing(container)).toBe("event");
        expect(pane(container).querySelector('[data-inspector-fields="connect"]')!.textContent).toContain("Price lists are already at the bindery");
        expect((toolbar(container).getByRole("button", { name: editingMessages.undo() }) as HTMLButtonElement).disabled).toBe(true);
    });

    test("one link shows its kind, the events it joins, what it moves and its form; an edit is a draft Undo takes back; Delete removes it", async () => {
        const restore = ribbonWidth({ tall: true });
        try {
            const { container } = await h.mount(flows);
            await settle();
            fireEvent.click(container.querySelector(`${rowAt(entry("presses", "a1"))} [data-plan-control="links"]`)!);
            await settle();
            fireEvent.click(hit(container, "covers")!);
            await settle();
            expect(showing(container)).toBe("link");
            // Its kind, and the two jobs it joins by their titles.
            expect(pane(container).querySelector("[data-inspector-kind]")!.textContent).toBe("Flow");
            expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Catalogue covers → Catalogue");
            expect([fact(container, "from"), fact(container, "to"), fact(container, "quantity")]).toEqual(["Catalogue covers", "Catalogue", "12 k sheets"]);
            // Its form: the field no end is, its sheets.
            const form = () => pane(container).querySelector<HTMLElement>("[data-inspector-fields='form']")!;
            expect([...form().querySelectorAll("[data-field]")].map((field) => field.getAttribute("data-field"))).toEqual(["sheets"]);
            // Its sheets typed: a draft of the flows' record — the link moves 30, and Save waits on it.
            await retypeNumber(within(form().querySelector<HTMLElement>("[data-field='sheets']")!).getByRole("spinbutton"), "30");
            expect(fact(container, "quantity")).toBe("30 k sheets");
            expect(toolbar(container).getByRole("button", { name: editingMessages.apply() })).toHaveProperty("disabled", false);
            // Undo takes it back.
            fireEvent.click(toolbar(container).getByRole("button", { name: editingMessages.undo() }));
            await settle();
            expect(fact(container, "quantity")).toBe("12 k sheets");
            // Delete removes the link, and leaves no link selected.
            fireEvent.click(pane(container).querySelector('[data-inspector-action="delete"]')!);
            await settle();
            expect([hit(container, "covers"), showing(container) === "link"]).toEqual([undefined, false]);
        } finally {
            restore();
        }
    });

    test("an event selected with a link shows as the event it is, and the pane's Delete removes both as one step, as the Delete key does", async () => {
        const restore = ribbonWidth({ tall: true });
        try {
            const { container } = await h.mount(flows);
            await settle();
            fireEvent.click(container.querySelector(`${rowAt(entry("presses", "a1"))} [data-plan-control="links"]`)!);
            await settle();
            const job = () => container.querySelector(el("data-run", "job", "J-2001"));
            fireEvent.click(hit(container, "plates")!);
            await settle();
            fireEvent.click(job()!, { shiftKey: true });
            await settle();
            // The pane shows the job: the link is selected on the canvas, drawn in the ink.
            expect(showing(container)).toBe("event");
            expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Catalogue covers");
            expect(hit(container, "plates")!.closest("[data-plan-link]")!.hasAttribute("data-selected")).toBe(true);
            fireEvent.click(pane(container).querySelector('[data-inspector-action="delete"]')!);
            await settle();
            expect([job(), hit(container, "plates")]).toEqual([null, undefined]);
            // One step: one Undo brings the job and the link back.
            fireEvent.click(toolbar(container).getByRole("button", { name: editingMessages.undo() }));
            await settle();
            expect([job() !== null, hit(container, "plates") !== undefined]).toEqual([true, true]);
        } finally {
            restore();
        }
    });

    test("a link's ×, the link selected beside an event, removes the link alone: the event stays selected, the pane showing it", async () => {
        const restore = ribbonWidth({ tall: true });
        try {
            const { container } = await h.mount(flows);
            await settle();
            fireEvent.click(container.querySelector(`${rowAt(entry("presses", "a1"))} [data-plan-control="links"]`)!);
            await settle();
            const job = () => container.querySelector(el("data-run", "job", "J-2001"));
            // The covers' flow, which has a caption, and the job it runs from: one link among the selection carries its ×.
            fireEvent.click(hit(container, "covers")!);
            await settle();
            fireEvent.click(job()!, { shiftKey: true });
            await settle();
            fireEvent.click(container.querySelector<HTMLElement>("[data-plan-ribbon-unlink] button")!);
            await settle();
            expect(hit(container, "covers")).toBeUndefined();
            expect([job()!.getAttribute("aria-pressed"), showing(container)]).toEqual(["true", "event"]);
            expect(pane(container).querySelector("[data-inspector-title]")!.textContent).toBe("Catalogue covers");
        } finally {
            restore();
        }
    });

    test("a link kind read only draws its links as links built in code are drawn: a click selects none, and Delete over an event selected beside one removes the event", async () => {
        const restore = ribbonWidth({ tall: true });
        try {
            const { container } = await h.mount(flowsPlan({ readOnly: true }));
            await settle();
            fireEvent.click(container.querySelector(`${rowAt(entry("presses", "a1"))} [data-plan-control="links"]`)!);
            await settle();
            const group = () => hit(container, "plates")!.closest("[data-plan-link]")!;
            // A click on the link selects nothing: no link, and no row in its place.
            const before = showing(container);
            fireEvent.click(hit(container, "plates")!);
            await settle();
            expect([group().hasAttribute("data-selected"), showing(container)]).toEqual([false, before]);
            // An event selected, the link added to it by Shift: the link takes no selection, and the Delete key removes the event.
            const job = () => container.querySelector(el("data-run", "job", "J-2001"));
            fireEvent.click(job()!);
            await settle();
            fireEvent.click(hit(container, "plates")!, { shiftKey: true });
            await settle();
            expect(group().hasAttribute("data-selected")).toBe(false);
            fireEvent.keyDown(job()!, { key: "Delete" });
            await settle();
            expect(job()).toBeNull();
        } finally {
            restore();
        }
    });

    test("several links show how many, each by the events it joins, and Delete removes them all as one step", async () => {
        const restore = ribbonWidth({ tall: true });
        try {
            const { container } = await h.mount(flows);
            await settle();
            fireEvent.click(container.querySelector(`${rowAt(entry("presses", "a1"))} [data-plan-control="links"]`)!);
            await settle();
            const drawn = () => container.querySelectorAll("[data-link]").length;
            const all = drawn();
            fireEvent.click(hit(container, "covers")!);
            await settle();
            fireEvent.click(hit(container, "plates")!, { shiftKey: true });
            await settle();
            expect(showing(container)).toBe("links");
            // Both draw selected on the canvas, and neither carries a ×: that is one link's control.
            expect(container.querySelectorAll("[data-plan-link][data-selected]")).toHaveLength(2);
            expect(container.querySelector("[data-plan-ribbon-unlink]")).toBeNull();
            expect(pane(container).querySelector("[data-inspector-several]")!.textContent).toBe("2 links");
            expect([...pane(container).querySelectorAll("[data-inspector-link]")].map((line) => line.getAttribute("data-inspector-link")))
                .toEqual([elementKey("flow", "covers"), elementKey("flow", "plates")]);
            fireEvent.click(pane(container).querySelector('[data-inspector-action="delete"]')!);
            await settle();
            expect([hit(container, "covers"), hit(container, "plates"), drawn() < all]).toEqual([undefined, undefined, true]);
            // One step: one Undo brings both back.
            fireEvent.click(toolbar(container).getByRole("button", { name: editingMessages.undo() }));
            await settle();
            expect(drawn()).toBe(all);
        } finally {
            restore();
        }
    });
});
