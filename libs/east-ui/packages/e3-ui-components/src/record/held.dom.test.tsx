/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Columns held at the left and at the right as a Record scrolls sideways (east-workspace#1915, B1), over the print
 * works' press plan on e3 itself (`recordHold`) — its page holds Status at the left with the press's name and the
 * day's plan at the right — and over two pages of this file's own on the same presses: one with no Columns pane, one
 * with an inspector beside its Columns pane. jsdom lays nothing out, so each test says how wide the builder's frame and the grid's own are, as a browser would measure them
 * (`overlaidFrame`), and a resize is the same said again.
 *
 * - A Record wider than its frame holds its title and what its page names: the held columns first and last, each run
 *   in the grid's order, their cells, header cells and group segments saying where they stick and which carries its
 *   end's edge; the keys step across the columns as they stand; a Record that fits its frame holds nothing (B1-1 –
 *   B1-3, B1-12, B1-13, B1-20).
 * - Holds wait as the frame narrows — the right side's first, then the left's — each scrolling in its own place, and
 *   come back as it widens; the collapsed pane's rail and the pane say so, and nothing else does (B1-21 – B1-26).
 * - A column's Hold in the Columns pane opens a menu of three, the one in force checked; a choice is kept with what
 *   the viewer hides, only where it differs from the page's, is no step of the history, and is back after a reload
 *   (B1-9, B1-10, B1-17).
 * - While a range stands the status line says its size, and names the columns of it under the held ones, or counts
 *   them past three; a copy takes the range as it stands on screen (B1-7, B1-8).
 * - The frame says which side a column is scrolled under: none at rest at the left, none at the far end at the right
 *   (B1-4, B1-14).
 * - A held column hidden, or folded away behind its group's stand-in, is neither held nor waiting, its Hold pressed
 *   still.
 * - A phone's frame holds its pinned title alone and draws no Hold; the viewer's holds are kept, and back on a wider
 *   frame (B1-11, B1-19).
 * - A page with no Columns pane holds what it names, whatever a viewer kept under its name.
 * - While the inspector is taken to the frame's whole body the grid under it is seen by no one, and its holds stand as
 *   they last stood: the Columns pane opened beside it squeezes the grid, and no hold waits for that; stepped back, the
 *   holds are read at the grid's own width again; and a grid first drawn under the inspector holds nothing, and says
 *   nothing waits, until it is seen.
 */

import { expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { East } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { keptName } from "@elaraai/east-ui-components/internal";
import { Record } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/record/record-hold";
import { reloadPage, width } from "../e3-web-mount.test-utils.js";
import { overlaidFrame, touchFrame } from "../sheet/frame.test-utils.js";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-hold": ex }, frame: 2000 });

/** The presses on a page with no Columns pane: the crew's lead held at the left with the press's name, the hall at the right. */
const pressesNoPane = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.let(Record.bind(ex.recordHoldPresses));
    return Record({
        record: presses,
        title: "Press plan",
        noun: { singular: "press", plural: "presses" },
        edits: { insertRows: false },
        columns: {
            name: Record.column.title(ex.PlannedPress, { header: "Press", width: "168px" }),
            hall: Record.column.text(ex.PlannedPress, { header: "Hall", width: "112px" }),
            lead: Record.column.text(ex.PlannedPress, { header: "Crew lead", width: "144px" }),
            inks: Record.column.quantity(ex.PlannedPress, { each: { cyan: "Cyan", magenta: "Magenta", yellow: "Yellow", black: "Black" }, width: "104px" }),
            notes: Record.column.text(ex.PlannedPress, { header: "Notes", width: "240px" }),
        },
        hold: { start: ["lead"], end: ["hall"] },
        columnsPane: "none",
        name: "pressesNoPane",
    });
})));

/** The same presses on a page with its Columns pane and an inspector, which may be taken to the frame's whole body. */
const pressesInspected = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const presses = $.let(Record.bind(ex.recordHoldPresses));
    return Record({
        record: presses,
        title: "Press plan",
        noun: { singular: "press", plural: "presses" },
        edits: { insertRows: false },
        columns: {
            name: Record.column.title(ex.PlannedPress, { header: "Press", width: "168px" }),
            hall: Record.column.text(ex.PlannedPress, { header: "Hall", width: "112px" }),
            lead: Record.column.text(ex.PlannedPress, { header: "Crew lead", width: "144px" }),
            inks: Record.column.quantity(ex.PlannedPress, { each: { cyan: "Cyan", magenta: "Magenta", yellow: "Yellow", black: "Black" }, width: "104px" }),
            notes: Record.column.text(ex.PlannedPress, { header: "Notes", width: "240px" }),
        },
        hold: { start: ["lead"], end: ["hall"] },
        inspector: true,
        name: "pressesInspected",
    });
})));

/** The presses, in the grid's order. */
const PRESSES = ["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-07", "P-08"] as const;
/** The plan's columns as its page lists them: 1,700px of them, after the select column's 46. */
const GRID_HEADS = ["Press", "Hall", "Crew lead", "Status", "Cyan", "Magenta", "Yellow", "Black", "Day", "Night", "Notes", "Day plan"];
/** The same as the grid draws them while the page's holds are in force: Status beside the press's name. */
const HELD_HEADS = ["Press", "Status", "Hall", "Crew lead", "Cyan", "Magenta", "Yellow", "Black", "Day", "Night", "Notes", "Day plan"];
/** Their keys, in that order: a column a field of a struct is keyed by both. */
const HELD_KEYS = ["name", "status", "hall", "lead", "inks:cyan", "inks:magenta", "inks:yellow", "inks:black", "shifts:day", "shifts:night", "notes", "plan"];
/** The page's holds in force: each held column's key, its end, where it sticks and the edge it carries. */
const IN_FORCE = [["name", "start", "46px", null], ["status", "start", "214px", "start"], ["plan", "end", "0px", "end"]];
/** The grid's whole width, px: what scrolls in a frame narrower than it. */
const GRID_PX = 1746;

/** The Columns pane: the frame's start pane — its rail while collapsed, and on a phone its view. */
const pane = (c: HTMLElement) => slot(c, "start")!;
/** A column's row of the pane, by its key: the title's too. */
const columnRow = (c: HTMLElement, column: string) => pane(c).querySelector<HTMLElement>(`[data-record-columns-list] [data-record-columns-row="${column}"]`)!;
/** A group's row of the pane, by its id: its first column's key. */
const groupRow = (c: HTMLElement, id: string) => pane(c).querySelector<HTMLElement>(`[data-record-columns-list] [data-record-columns-group="${id}"]`)!;
/** A row's eye. */
const eyeOf = (row: Element) => row.querySelector<HTMLElement>("[data-record-columns-eye]")!;
/** A column's row's Hold. */
const holdOf = (c: HTMLElement, column: string) => columnRow(c, column).querySelector<HTMLElement>("[data-record-columns-hold]")!;
/** What a column's Hold says: the end it holds at, none for neither; whether it is pressed; whether its hold waits; its name; and the word beside it. */
const holdSays = (c: HTMLElement, column: string) => {
    const at = holdOf(c, column);
    return [
        at.getAttribute("data-record-columns-hold"), at.getAttribute("aria-pressed"), at.hasAttribute("data-waiting"), at.getAttribute("aria-label"),
        columnRow(c, column).querySelector("[data-record-columns-waits]")?.textContent,
    ];
};
/** The pane's foot, as it reads; `undefined` while it draws none. */
const foot = (c: HTMLElement) => pane(c).querySelector("[data-record-columns-foot]")?.textContent;
/** What the collapsed pane's rail says: its count and its detail. */
const rail = (c: HTMLElement) => [pane(c).querySelector("[data-dock-badge]")?.getAttribute("title"), pane(c).querySelector("[data-dock-detail]")?.textContent];
/** The toolbar's row. */
const toolbar = (c: HTMLElement) => slot(c, "toolbar")!;
/** The status line's words. */
const status = (c: HTMLElement) => toolbar(c).querySelector('[data-slot="status"]')?.textContent;
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(toolbar(c)).getByRole<HTMLButtonElement>("button", { name });
/** What the viewer's browser keeps of a Record's columns, under its name. */
const kept = (name: string) => JSON.parse(localStorage.getItem(keptName(`record.${name}.columns`)) ?? "null") as unknown;

/** The grid: what takes the keys and the copies. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** The element the grid's rows scroll in, both ways. */
const scroller = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [data-virtual-rows="bounded"]')!;
/** The header's cells, in the order drawn. */
const headCells = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="headerCell"]')];
/** The grid's columns in the order drawn: a column by its header, a stand-in by its header's name. */
const heads = (c: HTMLElement) => headCells(c).map((at) =>
    (at.hasAttribute("data-fold") ? at.querySelector('[data-slot="foldButton"]')!.getAttribute("aria-label") : at.getAttribute("title")));
/** A row's cells, by the row's key, in the order drawn. */
const rowCells = (c: HTMLElement, id: string) => [...c.querySelectorAll<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"]`)];
/** A row's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, column: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${column}"]`)!;
/** Which of some cells are held: each one's column, the end it is held at, where it sticks from that end, and the edge it carries. */
const heldOf = (cells: readonly HTMLElement[]) => cells.filter((at) => at.hasAttribute("data-held")).map((at) =>
    [at.getAttribute("data-key"), at.getAttribute("data-held"), at.style.getPropertyValue("--record-held"), at.getAttribute("data-held-edge")]);
/** The group row's segments: each one's label, the tracks it spans, the end it is held at, where it sticks and the edge it carries. */
const segments = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="groupSeg"]')].map((at) => [
    at.querySelector('[data-slot="groupLabel"]')?.textContent, at.style.gridColumn, at.getAttribute("data-held"), at.style.getPropertyValue("--record-held"),
    at.getAttribute("data-held-edge"),
]);
/** The tracks the header row lays its cells out in, the select column's first: one a column, a `minmax(…)` whole. */
const tracks = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [data-slot="headerRow"]')!.style.gridTemplateColumns.split(/\s+(?![^(]*\))/);
/** The cell the ring is on. */
const active = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [data-slot="cell"][data-active]');
/** Where the ring is: its row's key and its cell's. */
const ring = (c: HTMLElement) => [active(c)?.closest('[data-slot="row"]')?.getAttribute("data-row-id"), active(c)?.getAttribute("data-key")];
/** The cells of a row a range covers, by their columns' keys, in the order drawn. */
const ranged = (c: HTMLElement, id: string) => rowCells(c, id).filter((at) => at.hasAttribute("data-in-range")).map((at) => at.getAttribute("data-key"));

/** A press on an element, the primary button — a ⇧-press, given so — and what it leads to settled. */
async function press(el: Element, init: { shiftKey?: boolean } = {}): Promise<void> {
    fireEvent.mouseDown(el, { button: 0, ...init });
    fireEvent.click(el, init);
    await settle();
}

/** A key on the grid, and what it leads to settled. */
async function key(c: HTMLElement, name: string): Promise<void> {
    await act(async () => { fireEvent.keyDown(grid(c), { key: name }); });
    await settle();
}

/** Opens the Columns pane by its rail's toggle. */
const expand = (c: HTMLElement) => press(within(pane(c)).getByRole("button", { name: "Expand Columns" }));
/** Collapses the Columns pane to its rail. */
const collapse = (c: HTMLElement) => press(within(pane(c)).getByRole("button", { name: "Collapse Columns" }));

/**
 * The page laid out as a browser would lay it: the builder's frame `frame` px wide and the grid's own `main` px — what
 * the panes and their rails leave of it. `again` lays it out at other widths, as a resize does.
 */
function laidOut(frame: number, main: number) {
    let restore = overlaidFrame(frame, main);
    return {
        again: async (nextFrame: number, nextMain: number): Promise<void> => {
            restore();
            restore = overlaidFrame(nextFrame, nextMain);
            await width(nextMain);
        },
        restore: (): void => restore(),
    };
}

/** The lines of a Hold's open menu, in their order. */
const menuItems = (hold: HTMLElement) => [...document.getElementById(hold.getAttribute("data-controls")!)!.querySelectorAll<HTMLElement>("[role=menuitemradio]")];

/** Opens a column's Hold's menu, where it is closed, and hands back its lines as they read: each one's words, and whether it is the one checked. */
async function openHold(c: HTMLElement, column: string) {
    const hold = holdOf(c, column);
    if (hold.getAttribute("aria-expanded") !== "true") await act(async () => { fireEvent.click(hold); });
    await waitFor(() => expect(hold.getAttribute("aria-expanded")).toBe("true"));
    return menuItems(hold).map((line) => [line.textContent, line.getAttribute("aria-checked")]);
}

/** Picks a line of a column's Hold's menu as a pointer does — the menu opened first — and what it leads to settled, the menu closed. */
async function chooseHold(c: HTMLElement, column: string, words: string): Promise<void> {
    await openHold(c, column);
    const line = menuItems(holdOf(c, column)).find((each) => each.textContent === words);
    if (line === undefined) throw new Error(`no line “${words}”`);
    await act(async () => { fireEvent.pointerDown(line); });
    await act(async () => { fireEvent.click(line); });
    await settle();
    await waitFor(() => expect(holdOf(c, column).getAttribute("aria-expanded")).toBe("false"));
}

/**
 * The grid scrolled sideways, as a browser scrolls it: its content `across` px wide — jsdom lays it out at none — and
 * what the scroll leaves under the held columns read at the next frame, as the page reads it.
 */
async function scrollAcross(c: HTMLElement, left: number, across: number = GRID_PX): Promise<void> {
    const frame = scroller(c);
    Object.defineProperty(frame, "scrollWidth", { configurable: true, get: () => across });
    frame.scrollLeft = left;
    await act(async () => { fireEvent.scroll(frame); });
    await act(async () => { await new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); }); });
    await settle();
}

test("a Record wider than its frame holds its title and the columns its page names: Status beside the press's name at the left, the day's plan at the right, the rest between them in the grid's order — each cell, header cell and group segment saying where it sticks, the last at the left and the first at the right carrying the edge; the keys step across the columns as they stand; a Record that fits its frame holds nothing (B1-1 – B1-3, B1-12, B1-13, B1-20)", async () => {
    // 1,114 with the Columns pane on its rail: the grid 1,024 of its 1,746.
    const page = laidOut(1114, 1024);
    try {
        const { container: c } = await h.mount(ex.recordHold, { storageKey: "record-held-force" });
        expect(heads(c)).toEqual(HELD_HEADS);
        expect(heldOf(headCells(c))).toEqual(IN_FORCE);
        // Every row's cells stand, and stick, where the header's do.
        for (const id of PRESSES) expect([rowCells(c, id).map((at) => at.getAttribute("data-key")), heldOf(rowCells(c, id))]).toEqual([HELD_KEYS, IN_FORCE]);
        // Each column at its own width, wherever it stands: the tracks follow the order drawn.
        expect(tracks(c)).toEqual([
            "46px", "168px", "132px", "minmax(112px, 280px)", "minmax(144px, 360px)", "104px", "104px", "104px", "104px", "96px", "96px",
            "minmax(240px, 600px)", "296px", "1fr",
        ]);
        // A held column takes its group with it: Status's part of Setup is a segment of its own, held under the label, and
        // the part that scrolls another. The select column is held with the press's name, in one segment with no label.
        expect(segments(c)).toEqual([
            [undefined, "span 2", "start", "0px", null],
            ["Setup", "span 1", "start", "214px", "start"],
            ["Setup", "span 2", null, "", null],
            ["Process inks · kg", "span 4", null, "", null],
            ["Shifts · h", "span 2", null, "", null],
            [undefined, "span 1", null, "", null],
            [undefined, "span 1", "end", "0px", "end"],
        ]);
        // The arrows step across the columns as they stand on screen.
        await press(cell(c, "P-01", "name"));
        await key(c, "ArrowRight");
        expect(ring(c)).toEqual(["P-01", "status"]);
        await key(c, "ArrowRight");
        expect(ring(c)).toEqual(["P-01", "hall"]);
        await press(cell(c, "P-01", "notes"));
        await key(c, "ArrowRight");
        expect(ring(c)).toEqual(["P-01", "plan"]);
        // A frame the Record fits: every column where its page lists it, nothing held, the groups whole.
        await page.again(1900, 1810);
        expect([heads(c), heldOf(headCells(c)), heldOf(rowCells(c, "P-01")), ring(c)]).toEqual([GRID_HEADS, [], [], ["P-01", "plan"]]);
        expect(segments(c)).toEqual([
            [undefined, "span 2", null, "", null], ["Setup", "span 3", null, "", null], ["Process inks · kg", "span 4", null, "", null],
            ["Shifts · h", "span 2", null, "", null], [undefined, "span 2", null, "", null],
        ]);
        // Narrower than the Record again: held as before.
        await page.again(1114, 1024);
        expect([heads(c), heldOf(headCells(c)), heldOf(rowCells(c, "P-08"))]).toEqual([HELD_HEADS, IN_FORCE, IN_FORCE]);
    } finally {
        page.restore();
    }
});

test("holds wait as the frame narrows, the scrolling columns keeping 240: the right side's first, then the left's, each scrolling in its own place with no edge of its own — and come back as it widens; the collapsed pane's rail counts them, the pane's Hold stays pressed, hollow, `waits` beside it, and its foot counts them, after what is hidden; nothing else says so (B1-21 – B1-26)", async () => {
    const page = laidOut(1114, 1024);
    try {
        const { container: c } = await h.mount(ex.recordHold, { storageKey: "record-held-waits" });
        expect([heldOf(headCells(c)), rail(c)]).toEqual([IN_FORCE, ["12", undefined]]);
        // 960, the Columns pane on its rail: the grid 870. Held, the day's plan would leave the scrolling columns 228.
        await page.again(960, 870);
        expect([heads(c), heldOf(headCells(c)), heldOf(rowCells(c, "P-03"))])
            .toEqual([HELD_HEADS, [["name", "start", "46px", null], ["status", "start", "214px", "start"]], [["name", "start", "46px", null], ["status", "start", "214px", "start"]]]);
        expect(segments(c).slice(-1)).toEqual([[undefined, "span 2", null, "", null]]);
        expect(rail(c)).toEqual(["12", "1 hold waits"]);
        // Said on the rail, and nowhere in the toolbar or the footer.
        expect([status(c), /wait/.test(slot(c, "footer")?.textContent ?? "")]).toEqual(["", false]);
        // The pane opened beside it: the grid 642.
        await expand(c);
        await page.again(960, 642);
        expect(["name", "hall", "status", "plan"].map((column) => holdSays(c, column))).toEqual([
            ["start", "true", false, "Press · held at the left", undefined],
            ["", "false", false, "Hold Hall", undefined],
            ["start", "true", false, "Status · held at the left", undefined],
            ["end", "true", true, "Day plan · held at the right · waiting for a wider frame", "waits"],
        ]);
        expect(foot(c)).toBe("1 hold waits for a wider frame");
        // A column hidden too: the foot says what is hidden, then the holds in their short form.
        await press(eyeOf(columnRow(c, "notes")));
        expect(foot(c)).toBe("1 hidden · 1 hold waits · Show all");
        // 640, the pane on its rail again: the grid 550. Status waits too, back in its own place; the press's name carries the edge.
        await collapse(c);
        await page.again(640, 550);
        expect([heads(c), heldOf(headCells(c)), heldOf(rowCells(c, "P-03"))])
            .toEqual([GRID_HEADS.filter((head) => head !== "Notes"), [["name", "start", "46px", "start"]], [["name", "start", "46px", "start"]]]);
        expect(rail(c)).toEqual(["11", "11 of 12 shown · 2 holds wait"]);
        // Wider again: each back as soon as 240 is left with it.
        await page.again(960, 870);
        expect([heldOf(headCells(c)).map(([column]) => column), rail(c)]).toEqual([["name", "status"], ["11", "11 of 12 shown · 1 hold waits"]]);
        await page.again(1114, 1024);
        expect([heldOf(headCells(c)), rail(c)]).toEqual([IN_FORCE, ["11", "11 of 12 shown"]]);
    } finally {
        page.restore();
    }
});

test("a column's Hold in the Columns pane opens a menu of three — hold at the left, hold at the right, let go — the one in force checked; a choice moves the column to its end, in the grid's order there, its group's label with it; what is kept is the viewer's choice only where it differs from the page's, with what they hide, no step of the history, and back after a reload — the title's too (B1-9, B1-10, B1-17)", async () => {
    // 1,400 with the pane open: the grid 1,082.
    const page = laidOut(1400, 1310);
    try {
        const { container: c } = await h.mount(ex.recordHold, { storageKey: "record-held-menu" });
        await expand(c);
        await page.again(1400, 1082);
        expect(holdSays(c, "hall")).toEqual(["", "false", false, "Hold Hall", undefined]);
        // Held at neither end: Let go is the line in force.
        expect(await openHold(c, "hall")).toEqual([["Hold at the left", "false"], ["Hold at the right", "false"], ["Let go", "true"]]);
        await chooseHold(c, "hall", "Hold at the right");
        // The hall stands before the day's plan, as the grid orders them, and carries the right's edge; Setup's label goes with it.
        expect(heads(c)).toEqual(["Press", "Status", "Crew lead", "Cyan", "Magenta", "Yellow", "Black", "Day", "Night", "Notes", "Hall", "Day plan"]);
        expect(heldOf(headCells(c))).toEqual([["name", "start", "46px", null], ["status", "start", "214px", "start"], ["hall", "end", "296px", "end"], ["plan", "end", "0px", null]]);
        expect(segments(c)).toEqual([
            [undefined, "span 2", "start", "0px", null], ["Setup", "span 1", "start", "214px", "start"], ["Setup", "span 1", null, "", null],
            ["Process inks · kg", "span 4", null, "", null], ["Shifts · h", "span 2", null, "", null], [undefined, "span 1", null, "", null],
            ["Setup", "span 1", "end", "296px", "end"], [undefined, "span 1", "end", "0px", null],
        ]);
        expect(holdSays(c, "hall")).toEqual(["end", "true", false, "Hall · held at the right", undefined]);
        // Kept with what the viewer hides, and no draft: nothing to undo.
        expect(kept("recordHold")).toEqual({ hidden: [], held: { start: [], end: ["hall"], free: [] } });
        expect([history(c, editingMessages.undo()).disabled, history(c, editingMessages.discard()).disabled]).toEqual([true, true]);
        // Its menu says where it is held; at the left it stands after the press's name, before Status.
        expect(await openHold(c, "hall")).toEqual([["Hold at the left", "false"], ["Hold at the right", "true"], ["Let go", "false"]]);
        await chooseHold(c, "hall", "Hold at the left");
        expect([heads(c), heldOf(headCells(c)), kept("recordHold")]).toEqual([
            ["Press", "Hall", "Status", "Crew lead", "Cyan", "Magenta", "Yellow", "Black", "Day", "Night", "Notes", "Day plan"],
            [["name", "start", "46px", null], ["hall", "start", "214px", null], ["status", "start", "326px", "start"], ["plan", "end", "0px", "end"]],
            { hidden: [], held: { start: ["hall"], end: [], free: [] } },
        ]);
        // A column the page holds, let go: kept as let go, and it scrolls where the page lists it.
        expect(await openHold(c, "status")).toEqual([["Hold at the left", "true"], ["Hold at the right", "false"], ["Let go", "false"]]);
        await chooseHold(c, "status", "Let go");
        expect([heads(c), heldOf(headCells(c)), holdSays(c, "status"), kept("recordHold")]).toEqual([
            GRID_HEADS, [["name", "start", "46px", null], ["hall", "start", "214px", "start"], ["plan", "end", "0px", "end"]],
            ["", "false", false, "Hold Status", undefined], { hidden: [], held: { start: ["hall"], end: [], free: ["status"] } },
        ]);
        // Held again where the page holds it: nothing of it is kept. And the hall let go: the viewer's holds are the page's.
        await chooseHold(c, "status", "Hold at the left");
        expect(kept("recordHold")).toEqual({ hidden: [], held: { start: ["hall"], end: [], free: [] } });
        await chooseHold(c, "hall", "Let go");
        expect([heads(c), heldOf(headCells(c)), kept("recordHold")]).toEqual([HELD_HEADS, IN_FORCE, { hidden: [] }]);
        // The title's own Hold lets it go: Status alone is held at the left, the press's name scrolling after it.
        expect(await openHold(c, "name")).toEqual([["Hold at the left", "true"], ["Hold at the right", "false"], ["Let go", "false"]]);
        await chooseHold(c, "name", "Let go");
        expect([heads(c), heldOf(headCells(c)), holdSays(c, "name"), kept("recordHold")]).toEqual([
            ["Status", "Press", "Hall", "Crew lead", "Cyan", "Magenta", "Yellow", "Black", "Day", "Night", "Notes", "Day plan"],
            [["status", "start", "46px", "start"], ["plan", "end", "0px", "end"]],
            ["", "false", false, "Hold Press", undefined], { hidden: [], held: { start: [], end: [], free: ["name"] } },
        ]);
        // A reload: let go still.
        reloadPage();
        const { container: again } = await h.mount(ex.recordHold, { storageKey: "record-held-menu" });
        expect([heads(again).slice(0, 3), heldOf(headCells(again))]).toEqual([["Status", "Press", "Hall"], [["status", "start", "46px", "start"], ["plan", "end", "0px", "end"]]]);
    } finally {
        page.restore();
    }
});

test("while a range stands the status line says its size, on a Record that holds nothing too; a range run under the held columns names those of its columns under them, counts them past three, and says so as the grid scrolls; the ring's cell alone says nothing; a copy takes the range as it stands on screen (B1-7, B1-8)", async () => {
    const page = laidOut(1114, 1024);
    try {
        const { container: c } = await h.mount(ex.recordHold, { storageKey: "record-held-range" });
        // The ring alone is no range.
        await press(cell(c, "P-01", "name"));
        expect(status(c)).toBe("");
        // From the press's name to the hall, as they stand: Status between them.
        await press(cell(c, "P-01", "hall"), { shiftKey: true });
        expect([ranged(c, "P-01"), status(c)]).toEqual([["name", "status", "hall"], "1 × 3 selected"]);
        // The ring alone again: the line says nothing.
        await press(cell(c, "P-02", "hall"));
        expect([ranged(c, "P-02"), status(c)]).toEqual([[], ""]);
        await press(cell(c, "P-01", "name"));
        await press(cell(c, "P-01", "hall"), { shiftKey: true });
        const copied = new Map<string, string>();
        await act(async () => { fireEvent.copy(grid(c), { clipboardData: { setData: (kind: string, text: string) => copied.set(kind, text), getData: () => "" } }); });
        await settle();
        // The copy runs across the columns as drawn: the status — its member's key, as a copy writes one — between the two.
        expect(copied.get("text/plain")).toBe("Press 1\trunning\tHall 1");
        // Three rows, out to the first ink: nothing of it is under a held column at rest.
        await press(cell(c, "P-01", "name"));
        await press(cell(c, "P-03", "inks:cyan"), { shiftKey: true });
        expect([ranged(c, "P-03"), status(c)]).toEqual([["name", "status", "hall", "lead", "inks:cyan"], "3 × 5 selected"]);
        // Scrolled 256: the hall and the crew's lead are under the held columns at the left.
        await scrollAcross(c, 256);
        expect(status(c)).toBe("3 × 5 selected · Hall and Crew lead are under the held columns");
        // Back at rest they are out again.
        await scrollAcross(c, 0);
        expect(status(c)).toBe("3 × 5 selected");
        // Out to the notes: at rest the columns past the day's plan's left side are under it — past three, counted.
        await press(cell(c, "P-03", "notes"), { shiftKey: true });
        expect(status(c)).toBe("3 × 11 selected · 5 columns are under the held columns");
        // A frame the Record fits holds nothing, and a range still says its size.
        await page.again(1900, 1810);
        await press(cell(c, "P-02", "name"));
        await press(cell(c, "P-03", "hall"), { shiftKey: true });
        expect([ranged(c, "P-03"), status(c)]).toEqual([["name", "hall"], "2 × 2 selected"]);
    } finally {
        page.restore();
    }
});

test("the frame says which side a column is scrolled under, for the edge drawn there: none at the left at rest, one at the right until the far end — and neither while nothing is held (B1-4, B1-14)", async () => {
    const page = laidOut(1114, 1024);
    try {
        const { container: c } = await h.mount(ex.recordHold, { storageKey: "record-held-under" });
        const under = () => [scroller(c).hasAttribute("data-under-start"), scroller(c).hasAttribute("data-under-end")];
        // At rest: columns are under the day's plan already, none under the press's name.
        await scrollAcross(c, 0);
        expect(under()).toEqual([false, true]);
        await scrollAcross(c, 120);
        expect(under()).toEqual([true, true]);
        // The far end: 1,746 less the frame's 1,024.
        await scrollAcross(c, 722);
        expect(under()).toEqual([true, false]);
        await scrollAcross(c, 0);
        expect(under()).toEqual([false, true]);
        // Too narrow for the day's plan: its side holds nothing, and says nothing under it.
        await page.again(960, 870);
        await scrollAcross(c, 120);
        expect([heldOf(headCells(c)).map(([column]) => column), under()]).toEqual([["name", "status"], [true, true]]);
        // A frame the Record fits: nothing held, no side said.
        await page.again(1900, 1810);
        await scrollAcross(c, 0, 1810);
        expect(under()).toEqual([false, false]);
    } finally {
        page.restore();
    }
});

test("a held column hidden, or folded away behind its group's stand-in, is neither held nor waiting — its Hold pressed still — and is held again once shown", async () => {
    const page = laidOut(1400, 1310);
    try {
        const { container: c } = await h.mount(ex.recordHold, { storageKey: "record-held-hidden" });
        await expand(c);
        await page.again(1400, 1082);
        // Status hidden: the press's name is the last held at the left.
        await press(eyeOf(columnRow(c, "status")));
        expect([heads(c), heldOf(headCells(c)), holdSays(c, "status")]).toEqual([
            GRID_HEADS.filter((head) => head !== "Status"), [["name", "start", "46px", "start"], ["plan", "end", "0px", "end"]],
            ["start", "true", false, "Status · held at the left", undefined],
        ]);
        // Too narrow for the day's plan: one hold waits — Status, not drawn, is not one.
        await page.again(960, 642);
        expect([holdSays(c, "status"), holdSays(c, "plan")[2], foot(c)]).toEqual([["start", "true", false, "Status · held at the left", undefined], true, "1 hidden · 1 hold waits · Show all"]);
        await page.again(1400, 1082);
        // Shown again: held again.
        await press(eyeOf(columnRow(c, "status")));
        expect([heads(c), heldOf(headCells(c)), foot(c)]).toEqual([HELD_HEADS, IN_FORCE, undefined]);
        // Its group folded: the stand-in stands where the group's first column stood, and is never held.
        await press(groupRow(c, "hall").querySelector<HTMLElement>("[data-record-columns-fold]")!);
        expect([heads(c), heldOf(headCells(c)), heldOf(rowCells(c, "P-01")), holdSays(c, "status"), foot(c)]).toEqual([
            ["Press", "Setup · 3 columns folded — unfold", "Cyan", "Magenta", "Yellow", "Black", "Day", "Night", "Notes", "Day plan"],
            [["name", "start", "46px", "start"], ["plan", "end", "0px", "end"]], [["name", "start", "46px", "start"], ["plan", "end", "0px", "end"]],
            ["start", "true", false, "Status · held at the left", undefined], undefined,
        ]);
        // Unfolded: held again.
        await press(groupRow(c, "hall").querySelector<HTMLElement>("[data-record-columns-fold]")!);
        expect([heads(c), heldOf(headCells(c))]).toEqual([HELD_HEADS, IN_FORCE]);
    } finally {
        page.restore();
    }
});

test("a phone's frame holds its pinned title alone, the columns in the grid's order behind it, and its Columns view draws no Hold; what the viewer holds is kept, and back on a wider frame (B1-11, B1-19)", async () => {
    // A viewer's own hold, made on a desktop's frame: the hall at the right.
    const page = laidOut(1400, 1310);
    try {
        const { container: c } = await h.mount(ex.recordHold, { storageKey: "record-held-phone" });
        await expand(c);
        await page.again(1400, 1082);
        await chooseHold(c, "hall", "Hold at the right");
        expect(heldOf(headCells(c)).map(([column]) => column)).toEqual(["name", "status", "hall", "plan"]);
    } finally {
        page.restore();
    }
    reloadPage();
    // The widest phone's frame, 560: wide enough that the press's name and Status, held, would leave the rest 260.
    const restore = touchFrame(560, { builder: true });
    try {
        const { container: c } = await h.mount(ex.recordHold, { storageKey: "record-held-phone" });
        expect(c.querySelector("[data-builder-frame]")!.hasAttribute("data-phone")).toBe(true);
        expect([heads(c), c.querySelector("[data-record] [data-held]"), headCells(c)[0]!.hasAttribute("data-pinned")]).toEqual([GRID_HEADS, null, true]);
        // The pager counts every column but the pinned title: none stands apart at the right.
        expect(c.querySelector('[data-slot="pagerReadout"]')?.textContent).toBe("Columns 1–2 of 11");
        // The Columns view lists the columns and their eyes, and no Hold.
        await press(c.querySelector<HTMLElement>('[data-pane-tab="start:columns"]')!);
        expect([pane(c).querySelectorAll("[data-sheet-phone-eye]").length > 0, pane(c).querySelector("[data-record-columns-hold]")]).toEqual([true, null]);
        expect(kept("recordHold")).toEqual({ hidden: [], held: { start: [], end: ["hall"], free: [] } });
    } finally {
        restore();
    }
    reloadPage();
    const wide = laidOut(1400, 1310);
    try {
        const { container: c } = await h.mount(ex.recordHold, { storageKey: "record-held-phone" });
        expect(heldOf(headCells(c))).toEqual([["name", "start", "46px", null], ["status", "start", "214px", "start"], ["hall", "end", "296px", "end"], ["plan", "end", "0px", null]]);
    } finally {
        wide.restore();
    }
});

test("a page with no Columns pane holds what it names — the crew's lead beside the press's name, the hall at the right — whatever a viewer kept under its name, since nothing there lets them choose", async () => {
    // Kept under the page's name, by a pane it once drew: the title and the lead let go, the notes held at the left.
    localStorage.setItem(keptName("record.pressesNoPane.columns"), JSON.stringify({ hidden: [], held: { start: ["notes"], end: [], free: ["name", "lead"] } }));
    // 900 wide, with no pane and no rail: the grid 900 of its 1,126.
    const page = laidOut(900, 900);
    try {
        const { container: c } = await h.mount({ fn: pressesNoPane }, { storageKey: "record-held-none" });
        expect([slot(c, "start"), heads(c)]).toEqual([null, ["Press", "Crew lead", "Cyan", "Magenta", "Yellow", "Black", "Notes", "Hall"]]);
        expect(heldOf(headCells(c))).toEqual([["name", "start", "46px", null], ["lead", "start", "214px", "start"], ["hall", "end", "0px", "end"]]);
        expect(heldOf(rowCells(c, "P-05"))).toEqual([["name", "start", "46px", null], ["lead", "start", "214px", "start"], ["hall", "end", "0px", "end"]]);
        // Narrower — 700 would leave the scrolling columns 230 beside the hall: it waits, in its own place, and nothing says
        // so, there being no pane to say it in.
        await page.again(700, 700);
        expect([heads(c), heldOf(headCells(c)).map(([column]) => column)]).toEqual([["Press", "Crew lead", "Hall", "Cyan", "Magenta", "Yellow", "Black", "Notes"], ["name", "lead"]]);
    } finally {
        page.restore();
    }
});

test("while the inspector is taken to the frame's whole body the grid's holds stand as they last stood: the Columns pane opened beside it squeezes the grid, and no hold waits for that; stepped back, the holds are read at the grid's own width again — and a grid first drawn under the inspector holds nothing and says nothing waits until it is seen (a hand test, 9 Dec 2026)", async () => {
    /** The inspector's pane. */
    const inspector = (c: HTMLElement) => slot(c, "end")!;
    /** Takes the inspector to the frame's whole body — opened from its rail first, where the frame left it there. */
    const whole = async (c: HTMLElement) => {
        const open = within(inspector(c)).queryByRole("button", { name: "Expand Inspector" });
        if (open !== null) await press(open);
        await press(within(inspector(c)).getByRole("button", { name: "Expand Inspector to full width" }));
        expect(inspector(c).hasAttribute("data-pane-whole")).toBe(true);
    };
    /** Steps it back to its width. */
    const back = async (c: HTMLElement) => {
        await press(within(inspector(c)).getByRole("button", { name: "Restore Inspector width" }));
        expect(inspector(c).hasAttribute("data-pane-whole")).toBe(false);
    };
    const HELD = [["name", "start", "46px", null], ["lead", "start", "214px", "start"], ["hall", "end", "0px", "end"]];
    const IN_FORCE_SAYS = ["end", "true", false, "Hall · held at the right", undefined];
    const WAITS_SAYS = ["end", "true", true, "Hall · held at the right · waiting for a wider frame", "waits"];
    // 1,400 wide, the grid 900 of its 1,126: the page's holds in force, the hall at the right.
    const page = laidOut(1400, 900);
    try {
        const { container: c } = await h.mount({ fn: pressesInspected }, { storageKey: "record-held-covered" });
        expect(heldOf(headCells(c))).toEqual(HELD);
        // The inspector over the whole body, the Columns pane opened beside it: the grid under it squeezed to 700, where
        // the hall, held, would leave the scrolling columns 230. Seen by no one, it holds as it last stood, and nothing waits.
        await whole(c);
        await expand(c);
        await page.again(1400, 700);
        expect([heldOf(headCells(c)), holdSays(c, "hall"), foot(c)]).toEqual([HELD, IN_FORCE_SAYS, undefined]);
        // Stepped back at that width: the grid is seen at 700, and the hall waits (B1-25).
        await back(c);
        expect([heldOf(headCells(c)).map(([column]) => column), holdSays(c, "hall"), foot(c)]).toEqual([["name", "lead"], WAITS_SAYS, "1 hold waits for a wider frame"]);
        // Wider again: in force.
        await page.again(1400, 900);
        expect([heldOf(headCells(c)), holdSays(c, "hall"), foot(c)]).toEqual([HELD, IN_FORCE_SAYS, undefined]);
        // Over the whole body again, squeezed, and the page loaded again there: the grid is first drawn under the
        // inspector, at a width no one sees it at — it holds nothing, and nothing waits.
        await whole(c);
        await page.again(1400, 700);
        reloadPage();
        const { container: again } = await h.mount({ fn: pressesInspected }, { storageKey: "record-held-covered" });
        expect(inspector(again).hasAttribute("data-pane-whole")).toBe(true);
        expect([heldOf(headCells(again)), holdSays(again, "hall"), foot(again)]).toEqual([[], IN_FORCE_SAYS, undefined]);
        // Seen: the hall waits at 700.
        await back(again);
        expect([heldOf(headCells(again)).map(([column]) => column), holdSays(again, "hall"), foot(again)]).toEqual([["name", "lead"], WAITS_SAYS, "1 hold waits for a wider frame"]);
    } finally {
        page.restore();
    }
});
