/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The button cell (east-workspace#1915, B4), over the print works' press plan on e3 itself (`recordButton`: a Page
 * button, the icon and `Open`, held at the right after the day's plan — Press 4's off, `Press 4 has no page yet`,
 * Press 6, idle, with none — and a Reorder button, a label alone, among the columns that scroll; `recordButtonIcon`,
 * read only, its Page an icon alone), and over a page of this file's own on the same presses that hears each row's
 * click. Each press writes which press was opened into the page's state, which the test reads back as East values.
 *
 * - It draws the label, the icon or both; an icon alone named by its label and the row's, its label its tooltip, its
 *   column 44 wide and its header drawing no words; a row left without one an empty cell; one that is off
 *   `aria-disabled`, its title the reason (B4-1, B4-5, B4-7, B4-8).
 * - A press on it calls the app once with the row's key, moves the ring to its cell, drafts nothing and is no row
 *   click — a press beside it in its cell is; one that is off calls nothing and clicks nothing (B4-2, B4-3, B4-7).
 * - ⏎ with the ring on its cell presses it; on one off, and on an empty one, nothing. The strip names the control and
 *   the row, then the tip and the Enter key; off, the reason; none, its column (B4-2, B4-6).
 * - It takes no edit: no editor, no clear, a paste and a fill pass it by and say so, a copy carries an empty field (B4-9).
 * - Held at the right it presses; read only it presses; in a phone's frame a tap anywhere in its cell presses it
 *   (B4-11, B4-13, B4-14).
 */

import { describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { ArrayType, East, NullType, OptionType, StringType, equalFor, none, printFor, some } from "@elaraai/east";
import { Reactive, State, UIComponentType } from "@elaraai/east-ui/internal";
import { StateImpl, editingMessages } from "@elaraai/east-ui-components";
import { Record } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/record/record-button";
import * as hold from "@elaraai/e3-ui/examples/record/record-hold";
import { overlaidFrame, touchFrame } from "../sheet/frame.test-utils.js";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

// The presses are the press plan's record, deployed with it.
const h = sheetHarness({ modules: { "record/record-button": ex, "record/record-hold": hold }, frame: 2000 });
const { PlannedPress, recordHoldPresses } = hold;

/** What the example pages keep of the last press, and what this file's own page keeps of its row clicks. */
const PRESSED = "record_button_pressed";
const ICON_PRESSED = "record_button_icon_pressed";
const CLICKS = "record_button_test_clicks";
const CLICKED = "record_button_test_pressed";

const Said = OptionType(StringType);
const saidEqual = equalFor(Said);
const printSaid = printFor(Said);
const TextClick = Record.Types.RowClick(StringType);
const TextClicks = ArrayType(TextClick);
const clicksEqual = equalFor(TextClicks);
const printClicks = printFor(TextClicks);

/** What a page has kept in its state, by the state's key. */
const readSaid = (key: string) => East.function([], Said, ($) => $.const(State.bind([Said], key, none)).read()).toIR().compile(StateImpl);
const pressed = readSaid(PRESSED);
const iconPressed = readSaid(ICON_PRESSED);
const ownPressed = readSaid(CLICKED);
const clicks = East.function([], TextClicks, ($) => $.const(State.bind([TextClicks], CLICKS, [])).read()).toIR().compile(StateImpl);

/** A page's state against what it should hold: the press opened, or none. */
function expectSaid(got: ReturnType<typeof pressed>, words: string | undefined) {
    expect(saidEqual(got, words === undefined ? none : some(words)), printSaid(got)).toBe(true);
}

/** A click as the app hears it: the row's key and the column. */
const heard = (key: string, column: string) => ({ key, index: none, column: some(column) });

/** The presses with a Page button, and every row's click kept: what tells a press on the control from one beside it. */
const pressesClicked = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.let(Record.bind(recordHoldPresses));
    const said = $.let(State.bind([Said], CLICKED, none));
    const heardClicks = $.let(State.bind([TextClicks], CLICKS, []));
    const open = $.const(East.function([StringType], NullType, ($2, key) => { $2(said.write(some(East.str`Opened the page of ${key}`))); }));
    const onRowClick = $.const(East.function([TextClick], NullType, ($2, click) => { $2(heardClicks.write(heardClicks.read().concat([click]))); }));
    return Record({
        record: presses,
        title: "Presses",
        noun: { singular: "press", plural: "presses" },
        edits: { insertRows: false },
        columns: {
            name: Record.column.title(PlannedPress, { header: "Press", width: "168px" }),
            hall: Record.column.text(PlannedPress, { header: "Hall", width: "112px" }),
            page: Record.column.button(PlannedPress, {
                header: "Page", width: "112px", label: "Open",
                disabled: (press) => press.plan.hasTag("none").ifElse(
                    () => East.value(some(East.str`${press.name} has no page yet`), OptionType(StringType)),
                    () => East.value(none, OptionType(StringType)),
                ),
                onPress: open,
            }),
        },
        onRowClick,
        name: "recordButtonClicked",
    });
})));

/** A row of the grid, by its key. */
const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!;
/** A row's cell under a column. */
const cellOf = (c: HTMLElement, id: string, key: string) => rowOf(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
/** A row's control under a button column; `null` where the row has none. */
const control = (c: HTMLElement, id: string, key = "page") => cellOf(c, id, key).querySelector<HTMLButtonElement>("[data-record-press]");
/** What a control draws: its words, whether it draws an icon, whether it is an icon alone, whether it is off, its name and its title. */
const drawn = (button: HTMLButtonElement | null) => (button === null ? null : [
    button.textContent, button.querySelector("svg") !== null, button.hasAttribute("data-icon-only"), button.getAttribute("aria-disabled"),
    button.getAttribute("aria-label"), button.getAttribute("title"),
]);
/** The header cell of a column. */
const headOf = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`[data-record] [data-slot="headerCell"][data-key="${key}"]`)!;
/** The header cells, in the order drawn. */
const headCells = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="headerCell"]')];
/** The tracks the header row lays its cells out in, the select column's first where it has one. */
const tracks = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [data-slot="headerRow"]')!.style.gridTemplateColumns.split(/\s+(?![^(]*\))/);
/** The grid: what takes the keys, the copies and the pastes. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** Where the ring is: its row's key and its cell's. */
const ring = (c: HTMLElement) => {
    const active = c.querySelector<HTMLElement>('[data-record] [data-slot="cell"][data-active]');
    return [active?.closest('[data-slot="row"]')?.getAttribute("data-row-id"), active?.getAttribute("data-key")];
};
/** The status line's words. */
const status = (c: HTMLElement) => slot(c, "toolbar")!.querySelector('[data-slot="status"]')?.textContent;
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")!).getByRole<HTMLButtonElement>("button", { name });
/** The rows marked as drafts, by their keys. */
const drafts = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="row"][data-draft]')].map((row) => row.getAttribute("data-row-id"));
/** What the strip says: its label, its words, its keys, and whether its keys lead with the Enter key. */
const strip = (c: HTMLElement) => {
    const at = c.querySelector<HTMLElement>("[data-record-strip]");
    const keys = at?.querySelector('[data-slot="stripKeys"]');
    return [
        at?.querySelector('[data-slot="stripLabel"]')?.textContent, at?.querySelector('[data-slot="stripText"]')?.textContent,
        keys?.textContent.trim(), keys?.querySelector("svg[data-strip-enter]") !== null && keys !== undefined && keys !== null,
    ];
};

/** A press of the primary button on an element and its release there, as a browser sends them, and what it leads to settled. */
async function press(el: Element, init: { shiftKey?: boolean } = {}) {
    fireEvent.mouseDown(el, { button: 0, detail: 1, ...init });
    fireEvent.mouseUp(el, { button: 0, detail: 1, ...init });
    fireEvent.click(el, { button: 0, detail: 1, ...init });
    await settle();
}

/** A key on the grid, and what it leads to settled; whether the grid took it. */
async function key(c: HTMLElement, name: string, init: { metaKey?: boolean; ctrlKey?: boolean } = {}): Promise<boolean> {
    let taken = false;
    await act(async () => { taken = !fireEvent.keyDown(grid(c), { key: name, ...init }); });
    await settle();
    return taken;
}

describe("the button cell (east-workspace#1915, B4)", () => {
    test("it draws the icon and the label, or the label alone; a row left without one is an empty cell; one that is off says why — never `disabled` (B4-1, B4-7, B4-8)", async () => {
        const { container: c } = await h.mount(ex.recordButton, { storageKey: "record-button-drawn" });
        // Both: the icon, then the label.
        expect(drawn(control(c, "P-02"))).toEqual(["Open", true, false, null, null, null]);
        // The label alone.
        expect(drawn(control(c, "P-02", "reorder"))).toEqual(["Reorder", false, false, null, null, null]);
        // Press 4's day is not planned: its control off, the reason its title.
        expect(drawn(control(c, "P-04"))).toEqual(["Open", true, false, "true", null, "Press 4 has no page yet"]);
        expect(control(c, "P-04")!.disabled).toBe(false);
        // Press 6 is idle: no control, and no dash.
        expect([control(c, "P-06"), cellOf(c, "P-06", "page").textContent]).toEqual([null, ""]);
        // Each control is out of the tab order, and the shared press takes it as its cell's value.
        expect([control(c, "P-02")!.tabIndex, control(c, "P-02")!.hasAttribute("data-step-value"), control(c, "P-02")!.type]).toEqual([-1, true, "button"]);
    });

    test("an icon alone is named by its label and the row's, its label its tooltip, its column 44 wide and centred, its header drawing no words (B4-5)", async () => {
        const { container: c } = await h.mount(ex.recordButtonIcon, { storageKey: "record-button-icon" });
        expect(drawn(control(c, "P-02"))).toEqual(["", true, true, null, "Open Press 2", "Open"]);
        const head = headOf(c, "page");
        expect([head.hasAttribute("data-icon-only"), head.textContent, head.getAttribute("aria-label"), head.getAttribute("title"), head.getAttribute("data-align")])
            .toEqual([true, "", "Page", "Page", "center"]);
        expect(cellOf(c, "P-02", "page").getAttribute("data-align")).toBe("center");
        // Its track: no select column on a Record read only with nothing acting on the ticks.
        expect(tracks(c)[headCells(c).indexOf(head)]).toBe("44px");
    });

    test("a press on the control calls the app once with the row's key, moves the ring to its cell, drafts nothing and is no row click; a press beside it in its cell is one; a press on one that is off calls nothing and clicks nothing (B4-2, B4-3, B4-7)", async () => {
        const { container: c } = await h.mount({ fn: pressesClicked }, { storageKey: "record-button-press" });
        expectSaid(ownPressed(), undefined);
        await press(control(c, "P-02")!);
        expectSaid(ownPressed(), "Opened the page of P-02");
        expect(ring(c)).toEqual(["P-02", "page"]);
        expect(clicksEqual(clicks(), []), printClicks(clicks())).toBe(true);
        // Nothing drafted: no row marked, Undo and Discard off.
        expect([drafts(c), history(c, editingMessages.undo()).disabled, history(c, editingMessages.discard()).disabled]).toEqual([[], true, true]);
        // Beside the control, in the same cell: a click on the row, and nothing pressed.
        await press(cellOf(c, "P-03", "page"));
        expectSaid(ownPressed(), "Opened the page of P-02");
        expect(clicksEqual(clicks(), [heard("P-03", "page")]), printClicks(clicks())).toBe(true);
        // Press 4's, off: nothing heard, no click, the ring on its cell.
        await press(control(c, "P-04")!);
        expectSaid(ownPressed(), "Opened the page of P-02");
        expect(clicksEqual(clicks(), [heard("P-03", "page")]), printClicks(clicks())).toBe(true);
        expect(ring(c)).toEqual(["P-04", "page"]);
        // Pressed again: heard again, once.
        await press(control(c, "P-05")!);
        expectSaid(ownPressed(), "Opened the page of P-05");
        expect(drafts(c)).toEqual([]);
    });

    test("⏎ with the ring on a control presses it; on one off, and on an empty cell, nothing — and the strip names the control and the row, the tip and the Enter key; off, the reason; none, its column (B4-2, B4-6, B4-7, B4-8)", async () => {
        const { container: c } = await h.mount(ex.recordButton, { storageKey: "record-button-enter" });
        // The ring placed beside Press 2's control: nothing pressed.
        await press(cellOf(c, "P-02", "page"));
        expectSaid(pressed(), undefined);
        expect(strip(c)).toEqual(["Open · Press 2", "Opens Press 2's page", "presses it", true]);
        expect(await key(c, "Enter")).toBe(true);
        expectSaid(pressed(), "Opened the page of P-02");
        // Press 4's is off: ⏎ does nothing, the strip says why and gives no key.
        await press(cellOf(c, "P-04", "page"));
        expect(strip(c)).toEqual(["Open · Press 4", "Press 4 has no page yet", undefined, false]);
        await key(c, "Enter");
        expectSaid(pressed(), "Opened the page of P-02");
        // Press 6 has none: ⏎ does nothing, the strip names the column alone.
        await press(cellOf(c, "P-06", "page"));
        expect(strip(c)).toEqual(["Page", "", undefined, false]);
        await key(c, "Enter");
        expectSaid(pressed(), "Opened the page of P-02");
        expect([c.querySelector('[data-slot="editorInput"]'), drafts(c)]).toEqual([null, []]);
    });

    test("it takes no edit: typing opens no editor, Delete clears nothing, a paste over a range crossing it passes it by and counts it, a fill passes it by and says so, and a copy across it carries an empty field (B4-9)", async () => {
        const { container: c } = await h.mount(ex.recordButton, { storageKey: "record-button-edits" });
        await press(cellOf(c, "P-02", "reorder"));
        await key(c, "x");
        expect(c.querySelector('[data-slot="editorInput"]')).toBeNull();
        await key(c, "Delete");
        expect([status(c), drafts(c)]).toEqual(["Nothing cleared — Inks is read only", []]);
        // A block pasted from the hall across Status to Reorder.
        await press(cellOf(c, "P-02", "hall"));
        await act(async () => { fireEvent.paste(grid(c), { clipboardData: { getData: () => "Hall 9\tsetup\tx" } }); });
        await settle();
        expect([status(c), cellOf(c, "P-02", "hall").textContent, drafts(c)]).toEqual(["Pasted 1×3 from clipboard · 1 button cell skipped", "Hall 9", ["P-02"]]);
        // ⌘D from Press 2's Status and Reorder into Press 3's.
        await press(cellOf(c, "P-02", "status"));
        await press(cellOf(c, "P-03", "reorder"), { shiftKey: true });
        expect(await key(c, "d", { ctrlKey: true })).toBe(true);
        expect(status(c)).toBe("Filled down 1×2 from Press 2 · 1 skipped — Inks is read only");
        // A copy from Status across Reorder to Cyan: the button's field empty; of the button alone, nothing.
        await press(cellOf(c, "P-05", "status"));
        await press(cellOf(c, "P-05", "inks:cyan"), { shiftKey: true });
        const copied = new Map<string, string>();
        const copy = async () => {
            copied.clear();
            await act(async () => { fireEvent.copy(grid(c), { clipboardData: { setData: (kind: string, text: string) => copied.set(kind, text), getData: () => "" } }); });
            await settle();
            return copied.get("text/plain");
        };
        expect(await copy()).toBe("running\t\t20");
        await press(cellOf(c, "P-05", "reorder"));
        expect(await copy()).toBe("");
    });

    test("held at the right, after the day's plan, its control still presses (B4-11)", async () => {
        // 1,114 wide, the grid 1,024 of its 1,634: the title held at the left, the day's plan and the Page at the right.
        const restore = overlaidFrame(1114, 1024);
        try {
            const { container: c } = await h.mount(ex.recordButton, { storageKey: "record-button-held" });
            expect([cellOf(c, "P-03", "page").getAttribute("data-held"), cellOf(c, "P-03", "plan").getAttribute("data-held")]).toEqual(["end", "end"]);
            await press(control(c, "P-03")!);
            expectSaid(pressed(), "Opened the page of P-03");
        } finally {
            restore();
        }
    });

    test("a read-only Record's control still presses (B4-13)", async () => {
        const { container: c } = await h.mount(ex.recordButtonIcon, { storageKey: "record-button-read-only" });
        await press(control(c, "P-03")!);
        expectSaid(iconPressed(), "Opened the page of P-03");
    });

    test("in a phone's frame a tap anywhere in a cell that holds a control presses it; a cell with none, or one off, takes a tap as any cell (B4-14)", async () => {
        const restore = touchFrame(390, { builder: true });
        try {
            const { container: c } = await h.mount(ex.recordButton, { storageKey: "record-button-phone" });
            expect(c.querySelector("[data-builder-frame]")!.hasAttribute("data-phone")).toBe(true);
            await press(cellOf(c, "P-06", "page"));
            await press(cellOf(c, "P-04", "page"));
            expectSaid(pressed(), undefined);
            expect(ring(c)).toEqual(["P-04", "page"]);
            await press(cellOf(c, "P-07", "page"));
            expectSaid(pressed(), "Opened the page of P-07");
            expect(ring(c)).toEqual(["P-07", "page"]);
        } finally {
            restore();
        }
    });
});
