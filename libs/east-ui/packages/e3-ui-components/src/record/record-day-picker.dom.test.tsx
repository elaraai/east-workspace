/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Record's day picker (east-workspace#1844), over a crew's planned hours
 * on e3 itself (`recordDayPicker`), each test a workspace of its own. Where the
 * page hands the Record its `day` and a way to change it (`onDayChange`), the
 * toolbar draws the date navigator after the title: one day, a day a step, its
 * popover the Days panel alone. The trigger names the day shown and is tinted
 * away from the viewer's today. A change made at one day stays a draft as the
 * picker moves on, and while one stands at a day not shown three places say
 * where: the trigger's pending dot, the footer's line with its link to the
 * day, and the Days panel's mark under each such day with the legend. Without
 * `onDayChange` the toolbar is as it was. In a phone's frame, beside the rail
 * and Add (`recordDayPickerMobile`), the picker is its icon leading the row's
 * end, and its popover the frame's view.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DateTimeType, decodeBeast2For, equalFor, printFor } from "@elaraai/east";
import { StateRuntime, editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record-day";
import { reloadPage, width } from "../e3-web-mount.test-utils.js";
import { touchFrame } from "../sheet/frame.test-utils.js";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-day": ex }, frame: 2000 });
const plannedEqual = equalFor(ex.Crew.fields.planned);
const printPlanned = printFor(ex.Crew.fields.planned);
const decodeDay = decodeBeast2For(DateTimeType);
const dayEqual = equalFor(DateTimeType);
const printDay = printFor(DateTimeType);

/** The Monday the example's page opens on, at UTC midnight. */
const MONDAY = new Date("2026-11-30T00:00:00Z");
/** The day after it. */
const TUESDAY = new Date("2026-12-01T00:00:00Z");
/** The Thursday before it: a day of its month, picked in the Days panel. */
const THURSDAY = new Date("2026-11-26T00:00:00Z");

afterEach(() => { vi.useRealTimers(); });

/** The frame's toolbar. */
const toolbar = (c: HTMLElement) => slot(c, "toolbar")!;
/** The toolbar's row: on a phone, its first. */
const row = (c: HTMLElement) => toolbar(c).querySelector<HTMLElement>("[data-toolbar]")!;
/** The row's items, by their keys, in its order. */
const keys = (c: HTMLElement) => [...row(c).querySelectorAll("[data-toolbar-item]")].map((item) => item.getAttribute("data-toolbar-item"));
/** The day picker's item in the row; `null` for none. */
const picker = (c: HTMLElement) => row(c).querySelector<HTMLElement>('[data-toolbar-item="record-day"]');
/** The picker's trigger: the day shown, which opens its popover. */
const trigger = (c: HTMLElement) => picker(c)!.querySelector<HTMLElement>("[data-time-trigger]")!;
/** What the trigger reads, in its full form or its short one; `undefined` for its icon alone. */
const label = (c: HTMLElement) => trigger(c).querySelector("[data-time-label]")?.textContent;
/** What the trigger is called by. */
const named = (c: HTMLElement) => trigger(c).getAttribute("aria-label");
/** Whether the trigger is tinted: the day shown is not the viewer's today. */
const away = (c: HTMLElement) => trigger(c).hasAttribute("data-away");
/** Whether the trigger carries the pending dot: drafts stand at a day it does not show. */
const pending = (c: HTMLElement) => trigger(c).querySelector("[data-time-pending]") !== null;
/** One of the picker's arrows in the row. */
const arrow = (c: HTMLElement, name: "Previous day" | "Next day") => within(picker(c)!).getByRole<HTMLButtonElement>("button", { name });
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(toolbar(c)).getByRole<HTMLButtonElement>("button", { name });

/** The footer's line while it tells of drafts at days not shown; `null` while it tells of none. */
const draftsLine = (c: HTMLElement) => slot(c, "footer")!.querySelector<HTMLElement>('[data-loading-line="drafts"]');
/** The line's words whole: what it says in its full form, and is heard by in every form. */
const lineText = (c: HTMLElement) => draftsLine(c)?.querySelector("[data-line-text]")?.textContent;
/** The line's link, by what it is called by. */
const lineLink = (c: HTMLElement, name: string) => within(draftsLine(c)!).getByRole<HTMLButtonElement>("button", { name });

/** A crew member's cell, by their key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${key}"]`)!;
/** The hours each named machine's cell holds on a crew member's row, as its figure reads; `""` for none. */
const hours = (c: HTMLElement, id: string, machines: readonly string[]) =>
    machines.map((machine) => cell(c, id, `planned:${machine}`).querySelector("[data-num]")?.textContent ?? "");
/** A crew member's days since their briefing, and whether they are stale. */
const sinceBriefing = (c: HTMLElement, id: string) => {
    const age = cell(c, id, "since_briefing").querySelector<HTMLElement>('[data-slot="age"]');
    return [age?.textContent, age?.hasAttribute("data-stale")];
};
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** Whether a crew member's row holds a draft. */
const drafted = (c: HTMLElement, id: string) => c.querySelector(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!.hasAttribute("data-draft");

/** A press on a control, and what it leads to settled. */
async function press(node: Element) {
    await act(async () => { fireEvent.click(node); });
    await settle();
}

/** The picker's popover opened: its dialog — on a phone, the frame's view. */
async function openPanel(c: HTMLElement): Promise<HTMLElement> {
    await press(trigger(c));
    return within(document.body).findByRole("dialog");
}

/** The open popover closed by Esc. */
async function closePanel() {
    await userEvent.setup().keyboard("{Escape}");
    await waitFor(() => expect(within(document.body).queryByRole("dialog")).toBeNull());
}

/** A day's cell in the Days panel. */
const dayCell = (panel: HTMLElement, at: Date) => panel.querySelector<HTMLElement>(`[data-time-day="${at.getTime()}"]`)!;
/** The days the panel marks as holding drafts, as their cells are called. */
const marked = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLElement>("[data-time-day]")]
    .filter((day) => day.querySelector("[data-record-day-draft]") !== null)
    .map((day) => day.getAttribute("aria-label"));

/** That the page keeps a day: what its State holds — `recordDayPicker`'s, or the one named — as `onDayChange` wrote it. */
function expectPageDay(at: Date, state = "record_day_picker_day") {
    const bytes = StateRuntime.getStore().read(state);
    expect(bytes, "the page's day was never written").toBeDefined();
    const day = decodeDay(bytes!);
    expect(dayEqual(day, at), printDay(day)).toBe(true);
}

/** A crew member's hours on a machine, typed into its cell's editor — the ring on it first — and left open: its input. */
async function openHours(c: HTMLElement, id: string, machine: string, text: string): Promise<HTMLInputElement> {
    const at = cell(c, id, `planned:${machine}`);
    fireEvent.mouseDown(at, { button: 0 });
    fireEvent.click(at);
    await settle();
    fireEvent.keyDown(grid(c), { key: text[0]! });
    await settle();
    const input = await waitFor(() => {
        const open = cell(c, id, `planned:${machine}`).querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(open).not.toBeNull();
        return open!;
    });
    fireEvent.input(input, { target: { value: text } });
    await settle();
    return input;
}

/** A crew member's hours on a machine, typed into its cell and committed with ⇥. */
async function typeHours(c: HTMLElement, id: string, machine: string, text: string) {
    const input = await openHours(c, id, machine, text);
    fireEvent.keyDown(input, { key: "Tab" });
    await settle();
}

/** Drafts at two days: A. Morgan's 9 on Press A on Monday, B. Ellis's 3 on the Labeller on Tuesday — and the picker on to Wednesday. */
async function draftTwoDays(c: HTMLElement) {
    await typeHours(c, "C-001", "M-10", "9");
    await press(arrow(c, "Next day"));
    await typeHours(c, "C-002", "M-21", "3");
    await press(arrow(c, "Next day"));
}

describe("the Record's day picker (east-workspace#1844)", () => {
    test("drawn only where the page gives the Record a way to change its day: a Record given `day` alone keeps the toolbar it had (A5-1)", async () => {
        const { container: c } = await h.mount(ex.recordPlannedHours, { storageKey: "record-day-picker-none" });
        expect(keys(c)).toEqual(["record-title", "record-status", "record-actions", "history"]);
        expect(row(c).getAttribute("data-toolbar-ladder")).toBe("record-title>1 record-actions>1 history>1");
        expect(toolbar(c).querySelector("[data-time-navigation]")).toBeNull();
    });

    test("after the title, one day a step either side, its popover the Days panel alone; it folds after Add and Delete, to the navigator's short label and then to its icon, its arrows into the popover's foot, the history last (A5-2, A5-3)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-picker-row" });
        expect(keys(c)).toEqual(["record-title", "record-day", "record-status", "record-actions", "history"]);
        expect(picker(c)!.querySelector('[data-time-navigation="record"]')!.getAttribute("data-time-period")).toBe("day");
        expect(within(picker(c)!).getAllByRole("button").map((button) => button.getAttribute("aria-label")))
            .toEqual(["Previous day", "Choose date, Mon, Nov 30, 2026", "Next day"]);
        // Its popover: the Days panel alone — no Choose by strip, so no Weeks and no Range — and Today in its foot.
        const panel = await openPanel(c);
        expect([
            panel.querySelector("[data-slice-edit-label]")?.textContent,
            panel.querySelector("[data-time-picker]")?.getAttribute("data-time-panel"),
            within(panel).queryAllByRole("radio"),
            within(panel).queryAllByRole("button", { name: "Today" }).length,
            within(panel).queryByRole("button", { name: "Next day" }),
        ]).toEqual(["Choose date", "day", [], 1, null]);
        await closePanel();
        // Its place on the ladder: after the title's count (10) and Add and Delete (11), its short label (12), its icon (14).
        expect(row(c).getAttribute("data-toolbar-ladder")).toBe("record-title>1 record-actions>1 record-day>1 record-day>2 history>1");
        // The row narrowing: each form as wide as it draws, the status line taking what the rest leave.
        const widths = new Map<string, readonly number[]>([
            ["record-title", [200, 80]], ["record-day", [320, 140, 44]], ["record-actions", [240, 90]], ["history", [400, 160]],
        ]);
        let room = 0;
        const measure = Element.prototype.getBoundingClientRect;
        vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
            const item = this.getAttribute("data-toolbar-item");
            const px = this.hasAttribute("data-toolbar") ? room : item === null ? undefined : widths.get(item)?.[Number(this.getAttribute("data-toolbar-form"))];
            return px === undefined ? measure.call(this) : { x: 0, y: 0, top: 0, left: 0, right: px, bottom: 28, width: px, height: 28, toJSON() {} } as DOMRect;
        });
        const narrowed = async (px: number) => {
            room = px;
            await width(900);
            return row(c).getAttribute("data-toolbar-state");
        };
        expect(await narrowed(1100)).toBe("record-title=1/2;record-day=0/3;record-status=0/1;record-actions=0/2;history=0/2");
        expect(await narrowed(1000)).toBe("record-title=1/2;record-day=0/3;record-status=0/1;record-actions=1/2;history=0/2");
        // The navigator's own short label, its arrows kept; the trigger still named by the whole day.
        expect(await narrowed(850)).toBe("record-title=1/2;record-day=1/3;record-status=0/1;record-actions=1/2;history=0/2");
        expect([label(c), named(c), within(picker(c)!).queryAllByRole("button", { name: /day$/ }).length]).toEqual(["Nov 30", "Choose date, Mon, Nov 30, 2026", 2]);
        // Its icon alone: the arrows leave the row for the popover's foot.
        expect(await narrowed(680)).toBe("record-title=1/2;record-day=2/3;record-status=0/1;record-actions=1/2;history=0/2");
        expect([label(c), trigger(c).querySelector("[data-time-icon]") !== null, named(c), within(picker(c)!).queryByRole("button", { name: "Next day" })])
            .toEqual([undefined, true, "Choose date, Mon, Nov 30, 2026", null]);
        const folded = await openPanel(c);
        expect(["Previous day", "Next day", "Today"].map((name) => within(folded).queryAllByRole("button", { name }).length)).toEqual([1, 1, 1]);
        await closePanel();
        // The history folds last.
        expect(await narrowed(500)).toBe("record-title=1/2;record-day=2/3;record-status=0/1;record-actions=1/2;history=1/2");
    });

    test("the trigger names the day shown and says nothing else; away from the viewer's today it is tinted; an arrow, a day picked and Today each move the page's day, every cell and every age reading it together (A5-4, A5-5, A5-6)", async () => {
        // Ten in the morning of the Monday the page opens on, where the viewer is.
        vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
        vi.setSystemTime(new Date(2026, 10, 30, 10, 0));
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-picker-today" });
        expect([label(c), trigger(c).textContent, named(c), away(c)]).toEqual(["Mon, Nov 30, 2026", "Mon, Nov 30, 2026", "Choose date, Mon, Nov 30, 2026", false]);
        // The next day: the page hands it back, the trigger tinted, and every cell and age reads it.
        await press(arrow(c, "Next day"));
        expectPageDay(TUESDAY);
        expect([label(c), trigger(c).textContent, named(c), away(c)]).toEqual(["Tue, Dec 1, 2026", "Tue, Dec 1, 2026", "Choose date, Tue, Dec 1, 2026", true]);
        expect([hours(c, "C-001", ["M-10", "M-11"]), hours(c, "C-002", ["M-20"]), hours(c, "C-003", ["M-21"])]).toEqual([["8", ""], [""], ["4"]]);
        expect([sinceBriefing(c, "C-001"), sinceBriefing(c, "C-002"), sinceBriefing(c, "C-003")]).toEqual([["29", true], ["11", false], ["61", true]]);
        // A day back: today again, drawn as the Plan's navigator draws it.
        await press(arrow(c, "Previous day"));
        expectPageDay(MONDAY);
        expect([label(c), away(c)]).toEqual(["Mon, Nov 30, 2026", false]);
        // A day picked in the Days panel, which closes on it: four days before, A. Morgan's briefing no longer stale.
        await press(dayCell(await openPanel(c), THURSDAY));
        await waitFor(() => expect(within(document.body).queryByRole("dialog")).toBeNull());
        expectPageDay(THURSDAY);
        expect([label(c), named(c), away(c)]).toEqual(["Thu, Nov 26, 2026", "Choose date, Thu, Nov 26, 2026", true]);
        expect([hours(c, "C-001", ["M-10", "M-11"]), hours(c, "C-002", ["M-20"]), hours(c, "C-003", ["M-21"])]).toEqual([["", ""], [""], [""]]);
        expect([sinceBriefing(c, "C-001"), sinceBriefing(c, "C-002"), sinceBriefing(c, "C-003")]).toEqual([["24", false], ["6", false], ["56", true]]);
        // Today, in the popover's foot: the viewer's own day.
        await press(within(await openPanel(c)).getByRole("button", { name: "Today" }));
        await waitFor(() => expect(within(document.body).queryByRole("dialog")).toBeNull());
        expectPageDay(MONDAY);
        expect([label(c), away(c)]).toEqual(["Mon, Nov 30, 2026", false]);
    });

    test("an editor open as the picker moves keeps the day it opened on until it closes, and its edit stands at that day, which the picker then marks (A5-6)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-picker-held" });
        // Monday: a 9 typed over A. Morgan's 6 on Press A, its editor left open.
        const input = await openHours(c, "C-001", "M-10", "9");
        // The next day, the keyboard still in the editor: the picker shows it, the row under the editor reads Monday still.
        await press(arrow(c, "Next day"));
        expect(label(c)).toBe("Tue, Dec 1, 2026");
        expect(hours(c, "C-001", ["M-11"])).toEqual(["2"]);
        fireEvent.keyDown(input, { key: "Tab" });
        await settle();
        // Closed, the cells read Tuesday: the 9 is Monday's, a day not shown, and the picker and the footer say so.
        expect([hours(c, "C-001", ["M-10", "M-11"]), drafted(c, "C-001")]).toEqual([["8", ""], true]);
        expect([pending(c), lineText(c)]).toEqual([true, "1 unsaved at Mon, Nov 30, 2026, not shown"]);
        await press(arrow(c, "Previous day"));
        expect([hours(c, "C-001", ["M-10", "M-11"]), pending(c), draftsLine(c)]).toEqual([["9", "2"], false, null]);
    });

    test("a change made at one day stays a draft as the picker moves: while it stands at a day not shown, the trigger's dot names it, the footer's line says where with a link to it, and the Days panel marks the day with its legend; at that day, none of them (A5-7)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-picker-drafts" });
        expect([pending(c), draftsLine(c)]).toEqual([false, null]);
        await typeHours(c, "C-001", "M-10", "9");
        // At the day it was made at the change is shown: none of the three.
        expect([hours(c, "C-001", ["M-10", "M-11"]), pending(c), draftsLine(c)]).toEqual([["9", "2"], false, null]);
        await press(arrow(c, "Next day"));
        expect([pending(c), named(c)]).toEqual([true, "Choose date, Tue, Dec 1, 2026, Unsaved changes at days not shown"]);
        expect(lineText(c)).toBe("1 unsaved at Mon, Nov 30, 2026, not shown");
        expect(lineLink(c, "Go to Nov 30")).toBeTruthy();
        const panel = await openPanel(c);
        expect([marked(panel), within(panel).queryAllByText("unsaved changes").length]).toEqual([["Mon, Nov 30, 2026"], 1]);
        await closePanel();
        // Back at Monday: the change is shown, and all three are gone.
        await press(arrow(c, "Previous day"));
        expect([pending(c), named(c), draftsLine(c)]).toEqual([false, "Choose date, Mon, Nov 30, 2026", null]);
        const again = await openPanel(c);
        expect([marked(again), within(again).queryAllByText("unsaved changes").length]).toEqual([[], 0]);
        await closePanel();
    });

    test("drafts at more than one other day: the line counts the days and its link goes to the earliest; the link moves the picker there, changes nothing else and is no step of the history (A5-8, A5-9)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-picker-days" });
        await draftTwoDays(c);
        expect(label(c)).toBe("Wed, Dec 2, 2026");
        expect(lineText(c)).toBe("2 unsaved at 2 days not shown");
        expect(marked(await openPanel(c))).toEqual(["Mon, Nov 30, 2026", "Tue, Dec 1, 2026"]);
        await closePanel();
        // The link: to Monday, the earliest — the picker moves there, and the drafts stand as they were.
        await press(lineLink(c, "Go to Nov 30"));
        expectPageDay(MONDAY);
        expect([label(c), hours(c, "C-001", ["M-10", "M-11"]), drafted(c, "C-001"), drafted(c, "C-002")]).toEqual(["Mon, Nov 30, 2026", ["9", "2"], true, true]);
        expect([lineText(c), lineLink(c, "Go to Dec 1")?.tagName]).toEqual(["1 unsaved at Tue, Dec 1, 2026, not shown", "BUTTON"]);
        // No step of the history: Undo takes back Tuesday's change, the last step, and the picker stays where the link put it.
        await press(history(c, editingMessages.undo()));
        expect([label(c), pending(c), draftsLine(c), drafted(c, "C-002")]).toEqual(["Mon, Nov 30, 2026", false, null, false]);
        expect(hours(c, "C-001", ["M-10", "M-11"])).toEqual(["9", "2"]);
    });

    test("Undo and Redo act on the last step whatever day it was made at and leave the picker where it is; Save writes every day's drafts; the counts follow (A5-10)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-picker-save" });
        await draftTwoDays(c);
        expect(lineText(c)).toBe("2 unsaved at 2 days not shown");
        await press(history(c, editingMessages.undo()));
        expect([label(c), lineText(c)]).toEqual(["Wed, Dec 2, 2026", "1 unsaved at Mon, Nov 30, 2026, not shown"]);
        await press(history(c, editingMessages.redo()));
        expect([label(c), lineText(c)]).toEqual(["Wed, Dec 2, 2026", "2 unsaved at 2 days not shown"]);
        fireEvent.click(history(c, editingMessages.apply()));
        await waitFor(() => expect([drafted(c, "C-001"), drafted(c, "C-002")]).toEqual([false, false]));
        expect([label(c), pending(c), draftsLine(c)]).toEqual(["Wed, Dec 2, 2026", false, null]);
        // Each day's entry written where it was made, every other day's as it was.
        const crew = await h.read(ex.recordDayCrew);
        const morgan = crew.get("C-001")!.planned;
        const ellis = crew.get("C-002")!.planned;
        expect(plannedEqual(morgan, [
            { day: MONDAY, machine: "M-10", hours: 9.0 },
            { day: MONDAY, machine: "M-11", hours: 2.0 },
            { day: TUESDAY, machine: "M-10", hours: 8.0 },
        ]), printPlanned(morgan)).toBe(true);
        expect(plannedEqual(ellis, [
            { day: MONDAY, machine: "M-20", hours: 7.5 },
            { day: TUESDAY, machine: "M-21", hours: 3.0 },
        ]), printPlanned(ellis)).toBe(true);
    });

    test("Discard discards every day's drafts: the dot, the line and the marks go with them (A5-10)", async () => {
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-picker-discard" });
        await draftTwoDays(c);
        await press(history(c, editingMessages.discard()));
        expect([label(c), pending(c), draftsLine(c), drafted(c, "C-001"), drafted(c, "C-002")]).toEqual(["Wed, Dec 2, 2026", false, null, false, false]);
        expect(marked(await openPanel(c))).toEqual([]);
        await closePanel();
        await press(arrow(c, "Previous day"));
        expect(hours(c, "C-002", ["M-21"])).toEqual([""]);
        await press(arrow(c, "Previous day"));
        expect(hours(c, "C-001", ["M-10", "M-11"])).toEqual(["6", "2"]);
    });

    test("opened again in the tab, its drafts kept, the page's day its own again: a draft at a day not shown is marked as before", async () => {
        const first = await h.mount(ex.recordDayPicker, { storageKey: "record-day-picker-kept" });
        await typeHours(first.container, "C-001", "M-10", "9");
        reloadPage();
        const { container: c } = await h.mount(ex.recordDayPicker, { storageKey: "record-day-picker-kept" });
        // Monday, where the change stands: shown, so nothing says it is elsewhere.
        await waitFor(() => expect(hours(c, "C-001", ["M-10", "M-11"])).toEqual(["9", "2"]));
        expect([label(c), pending(c), draftsLine(c)]).toEqual(["Mon, Nov 30, 2026", false, null]);
        await press(arrow(c, "Next day"));
        expect([pending(c), lineText(c)]).toEqual([true, "1 unsaved at Mon, Nov 30, 2026, not shown"]);
    });

    test("on a phone, beside the rail and Add: the picker is its icon, leading the row's end before Filters and Add, named with its day; its popover the frame's view, the arrows and Today in its foot; the drafts line in the frame's footer (A5-11)", async () => {
        const PHONE_DAY = "record_day_picker_mobile_day";
        // A change at Monday, made where a desktop's grid takes it, kept as the tab opens the page again on a phone.
        const first = await h.mount(ex.recordDayPickerMobile, { storageKey: "record-day-picker-mobile" });
        await typeHours(first.container, "C-001", "M-10", "9");
        reloadPage();
        const restore = touchFrame(390, { builder: true });
        try {
            const { container: c } = await h.mount(ex.recordDayPickerMobile, { storageKey: "record-day-picker-mobile" });
            expect(c.querySelector("[data-builder-frame]")!.hasAttribute("data-phone")).toBe(true);
            // The first row: the title and the rail's summary, the slack, then the row's end — the picker's icon leading
            // it, before the rail's Filters and Add; no arrows in the row.
            const ends = [...row(c).querySelectorAll("[data-toolbar-item]")].filter((item) => item.hasAttribute("data-toolbar-end"));
            expect([keys(c), ends.map((item) => item.getAttribute("data-toolbar-item"))])
                .toEqual([["record-title", "record-summary", "record-day", "record-slices", "record-actions"], ["record-day"]]);
            expect(within(row(c)).getAllByRole("button").map((button) => button.getAttribute("aria-label")))
                .toEqual(["Choose date, Mon, Nov 30, 2026", "Filters: Name", "Add a crew member"]);
            expect([trigger(c).querySelector("[data-time-icon]") !== null, label(c), named(c), within(toolbar(c)).queryAllByRole("button", { name: /day$/ }).length])
                .toEqual([true, undefined, "Choose date, Mon, Nov 30, 2026", 0]);
            // Its popover: the frame's view, its day cells, and in its foot the two arrows with Today.
            const view = await openPanel(c);
            expect([view.hasAttribute("data-frame-view"), view.getAttribute("aria-label"), view.querySelectorAll("[data-time-day]").length >= 28])
                .toEqual([true, "Choose date", true]);
            const actions = view.querySelector<HTMLElement>("[data-slice-edit-actions]")!;
            const foot = actions.parentElement!;
            const next = within(view).getByRole("button", { name: "Next day" });
            expect([
                within(actions).queryAllByRole("button", { name: "Today" }).length,
                foot.contains(within(view).getByRole("button", { name: "Previous day" })),
                foot.contains(next),
                view.querySelector("[data-slice-edit-body]")!.contains(next),
            ]).toEqual([1, true, true, false]);
            // A step from its foot moves the page's day and closes the view, as the navigator's compact popover does
            // wherever it is drawn: Monday's draft is now at a day not shown.
            await press(next);
            await waitFor(() => expect(within(document.body).queryByRole("dialog")).toBeNull());
            expectPageDay(TUESDAY, PHONE_DAY);
            expect([named(c), pending(c)]).toEqual(["Choose date, Tue, Dec 1, 2026, Unsaved changes at days not shown", true]);
            // The line is the footer's, which a phone's frame lays over main's foot.
            expect([lineText(c), lineLink(c, "Go to Nov 30").tagName]).toEqual(["1 unsaved at Mon, Nov 30, 2026, not shown", "BUTTON"]);
            // Opened again, the view marks Monday; its Back closes it.
            const again = await openPanel(c);
            expect(marked(again)).toEqual(["Mon, Nov 30, 2026"]);
            await press(within(again).getByRole("button", { name: "Back" }));
            await waitFor(() => expect(within(document.body).queryByRole("dialog")).toBeNull());
        } finally {
            restore();
        }
    });
});
