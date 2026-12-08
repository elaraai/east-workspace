/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A column group folded (east-workspace#1844, A7) over the monitoring network's stations, on e3 itself
 * (`recordColumns`, `recordColumnsNone`, `recordColumnsUnfoldable`, `recordColumnsMobile`), and over two pages of this file's own on the same
 * records: the stations with a bounded interval and rows a viewer may add, and the operators with their certificates,
 * a set, under a group.
 *
 * - A group folds from its label in the grid and unfolds from it and from its stand-in's header: one column, 140 wide,
 *   in its columns' place under its label, its header the number of columns it stands for, each row's cell how many of
 *   them hold a value. Nothing of it is a step of the history (A7-1, A7-2, A7-3).
 * - The pane's Fold does the same, pressed while folded, its row reading `folded · n` over the columns shown; a group
 *   folded and hidden is hidden, its Fold still pressed, and shown again it is folded; Show all unfolds nothing; what
 *   is folded is kept with what is hidden, and back after a reload (A7-3, A7-8, A7-9).
 * - The ring rests on a stand-in and the strip describes it; the arrows step onto it and past it as one column; ⏎, F2
 *   and a double press unfold, the ring on the group's first column in that row; folding with the ring inside the
 *   group leaves it on the stand-in (A7-4).
 * - A stand-in wears what the cells behind it wear — an unsaved change, a number outside its bounds, a field a new row
 *   still lacks, a conflict — and its title says each (A7-5).
 * - It edits nothing: no typing, and a paste, a fill and a clear pass over it and say so (A7-6).
 * - Go to on a place behind a stand-in unfolds its group and rings the cell, a hidden column shown too (A7-7).
 * - With no Columns pane a group still folds from its label; on a phone the stand-in is one column the pager counts,
 *   and the Columns view's row says `folded · n` (A7-3, A7-10).
 * - A set field's Edit in sheet, its column folded away, rings the stand-in; from an inspector taken to the frame's whole
 *   body, it steps the pane back to its width first (a hand test, 8 Dec 2026).
 * - A group its page keeps unfolded (`foldable: false`) never folds: its label its words alone, its row in the pane with
 *   no Fold, and a fold kept of it passed over — the page's other groups folding as ever.
 */

import { expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { ArrayType, DictType, East, FloatType, StringType } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { keptName } from "@elaraai/east-ui-components/internal";
import { Record } from "@elaraai/e3-ui/internal";
import * as operators from "@elaraai/e3-ui/examples/record/record";
import * as ex from "@elaraai/e3-ui/examples/record/record-columns";
import { conflictCards, reloadPage } from "../e3-web-mount.test-utils.js";
import { touchFrame } from "../sheet/frame.test-utils.js";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-columns": ex, "record/record": operators }, frame: 2000 });

/** The stations with their facts under two groups: a service interval from 1 day to 365, and rows a viewer may add. */
const stationsBounded = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const stations = $.let(Record.bind(ex.recordColumnsStations));
    // A station as it is added: no channel read yet.
    const newRow = $.const(East.function([Record.Types.NewRow], Record.Types.Patch(ex.Station), (_$2) => Record.patch(ex.Station, {
        readings: East.value(new Map<string, number>(), DictType(StringType, FloatType)),
    })));
    return Record({
        record: stations,
        title: "Stations",
        noun: { singular: "station", plural: "stations" },
        newRow,
        columns: {
            name: Record.column.title(ex.Station, { header: "Station" }),
            site: Record.column.text(ex.Station, { header: "Site" }),
            region: Record.column.text(ex.Station, { header: "Region" }),
            serviced: Record.column.date(ex.Station, { header: "Serviced" }),
            interval: Record.column.integer(ex.Station, { header: "Every (days)" }),
            active: Record.column.toggle(ex.Station, { header: "In service", on: "yes", off: "no" }),
            notes: Record.column.text(ex.Station, { header: "Notes" }),
        },
        fields: { interval: Record.field.number({ min: 1n, max: 365n }) },
        columnGroups: [
            { label: "Where", columnKeys: ["site", "region"] },
            { label: "Service", columnKeys: ["serviced", "interval", "active"] },
        ],
        inspector: true,
        name: "stationsBounded",
    });
})));

/** The operators: their notes and their certificates, a set, under one group, with the inspector. */
const operatorsGrouped = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const records = $.let(Record.bind(operators.recordOperators));
    const certificates = $.let(["Forklift", "Confined space", "First aid", "Working at height"], ArrayType(StringType));
    return Record({
        record: records,
        title: "Operators",
        noun: { singular: "operator", plural: "operators" },
        edits: { insertRows: false },
        registers: { certificates: Record.register.members(certificates, { kind: "certificate", key: (c) => c, label: (c) => c }) },
        columns: {
            name: Record.column.title(operators.Operator, { header: "Name" }),
            notes: Record.column.text(operators.Operator, { header: "Notes" }),
            certificates: Record.column.set(operators.Operator, "certificates", { header: "Certificates" }),
        },
        columnGroups: [{ label: "Tickets", columnKeys: ["notes", "certificates"] }],
        inspector: true,
        name: "operatorsGrouped",
    });
})));

/** Every column of the stations, as the grid heads them in its order: the station's, then each channel's, then the notes. */
const EVERY_HEADER = [
    "Station", "Site", "Region", "Serviced", "Every (days)", "In service",
    "Air temp N", "Air temp S", "Air temp E", "Air temp W", "Humidity N", "Humidity S", "Humidity E", "Humidity W",
    "Wind speed", "Wind gust", "Pressure", "Rainfall", "Solar", "UV index",
    "Battery", "Panel", "Load", "Charge", "Level", "Flow", "Turbidity", "Notes",
];
/** The stations, in the grid's order. */
const STATIONS = ["S-101", "S-102", "S-103", "S-104"] as const;
/** A group's id is its first column's key: the author's two, and the power and water banks'. */
const WHERE = "site";
const SERVICE = "serviced";
const POWER = "readings:P-01";
const WATER = "readings:W-01";
/** The power bank's four channels' columns. */
const POWER_KEYS = ["readings:P-01", "readings:P-02", "readings:P-03", "readings:P-04"];

/** The Columns pane: the frame's start pane — its rail while collapsed, and on a phone its view. */
const pane = (c: HTMLElement) => slot(c, "start")!;
/** The pane's list of rows. */
const list = (c: HTMLElement) => pane(c).querySelector<HTMLElement>("[data-record-columns-list]")!;
/** A row's label: a group's its disclosure's words, a column's its header. */
const labelOf = (row: Element) => (row.hasAttribute("data-record-columns-group") ? row.querySelector("button[aria-expanded]")!.textContent : row.textContent);
/** A group's row of the pane, by its label. */
const groupRow = (c: HTMLElement, group: string) => [...list(c).querySelectorAll<HTMLElement>("[data-record-columns-group]")].find((row) => labelOf(row) === group)!;
/** A column's row of the pane, by its header. */
const columnRow = (c: HTMLElement, header: string) => [...list(c).querySelectorAll<HTMLElement>("[data-record-columns-row]")].find((row) => labelOf(row) === header)!;
/** A row's eye. */
const eyeOf = (row: Element) => row.querySelector<HTMLElement>("[data-record-columns-eye]")!;
/** A group's row's Fold. */
const foldOf = (row: Element) => row.querySelector<HTMLElement>("[data-record-columns-fold]")!;
/** What a group's row says: its count, its eye's state, and its Fold's — whether it is pressed, and its name. */
const groupSays = (row: Element) => [
    row.querySelector("[data-record-columns-count]")!.textContent, eyeOf(row).getAttribute("aria-checked"),
    foldOf(row).getAttribute("aria-pressed"), foldOf(row).getAttribute("aria-label"),
];
/** The flag a row carries for what its hidden columns hold, as it is read out. */
const flagOf = (row: Element) => row.querySelector("[data-record-columns-flag]")?.getAttribute("aria-label");
/** The pane's one tab, as it reads. */
const tab = (c: HTMLElement) => within(pane(c)).getByRole("tab").textContent;
/** What the collapsed pane's rail says: its count, its detail and its mark. */
const rail = (c: HTMLElement) => [
    pane(c).querySelector("[data-dock-badge]")?.getAttribute("title"), pane(c).querySelector("[data-dock-detail]")?.textContent,
    pane(c).querySelector("[data-dock-mark]")?.getAttribute("aria-label"),
];
/** The pane's foot, as it reads; `undefined` while it draws none. */
const foot = (c: HTMLElement) => pane(c).querySelector("[data-record-columns-foot]")?.textContent;
/** The toolbar's row. */
const toolbar = (c: HTMLElement) => slot(c, "toolbar")!;
/** The rail's chip while columns are hidden; `null` while none is. */
const chip = (c: HTMLElement) => toolbar(c).querySelector<HTMLElement>("[data-record-columns-chip]");
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(toolbar(c)).getByRole<HTMLButtonElement>("button", { name });
/** The status line's words. */
const status = (c: HTMLElement) => toolbar(c).querySelector('[data-slot="status"]')?.textContent;
/** What the viewer's browser keeps of a Record's columns, under its name. */
const kept = (name: string) => JSON.parse(localStorage.getItem(keptName(`record.${name}.columns`)) ?? "null") as unknown;
/** The inspector's Issues tab. */
const issuesTab = (c: HTMLElement) => within(slot(c, "end")!).getByRole("tab", { name: /^Issues/ });

/** The grid: what takes the keys and the pastes. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** The grid's rows, by their keys, in order. */
const rowIds = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="row"]')].map((row) => row.getAttribute("data-row-id")!);
/** A row's cell, by its key and the column's; `null` where the grid draws none. */
const cell = (c: HTMLElement, id: string, key: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${key}"]`)!;
/** A row's cell standing in for a folded group, by the group's id; `null` while the group is open. */
const stand = (c: HTMLElement, id: string, group: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-fold="${group}"]`)!;
/** What each station's stand-in counts. */
const counts = (c: HTMLElement, group: string) => STATIONS.map((id) => stand(c, id, group).textContent);
/** The states a cell wears, among those a stand-in takes from the cells behind it, and its title. */
const wears = (at: Element) => [
    ["data-dirty", "data-bounds", "data-required", "data-conflict"].filter((state) => at.hasAttribute(state)), at.getAttribute("title"),
];
/** The cell the ring is on. */
const active = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [data-slot="cell"][data-active]');
/** Where the ring is: its row's key and its cell's. */
const ring = (c: HTMLElement) => [active(c)?.closest('[data-slot="row"]')?.getAttribute("data-row-id"), active(c)?.getAttribute("data-key")];
/** A stand-in's header cell, by its group's id; `null` while the group is open. */
const standHead = (c: HTMLElement, group: string) => c.querySelector<HTMLElement>(`[data-record] [data-slot="headerCell"][data-fold="${group}"]`);
/** The button of a stand-in's header, which unfolds. */
const unfold = (c: HTMLElement, group: string) => standHead(c, group)!.querySelector<HTMLElement>('[data-slot="foldButton"]')!;
/** The grid's columns in order: a column by its header, a stand-in by its header's name. */
const heads = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="headerCell"]')].map((at) =>
    (at.hasAttribute("data-fold") ? at.querySelector('[data-slot="foldButton"]')!.getAttribute("aria-label") : at.getAttribute("title")));
/** The labels the grid's group row draws over the columns. */
const segments = (c: HTMLElement) => [...c.querySelectorAll('[data-record] [data-slot="groupLabel"]')].map((at) => at.textContent);
/** A group's label in the grid's group row. */
const label = (c: HTMLElement, group: string) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="groupLabel"]')].find((at) => at.textContent === group)!;
/** What a group's label says of itself: that it is a button, out of the tab order, whether its group is open, folded, and its name. */
const labelSays = (c: HTMLElement, group: string) => {
    const at = label(c, group);
    return [at.tagName, at.tabIndex, at.getAttribute("aria-expanded"), at.hasAttribute("data-folded"), at.getAttribute("aria-label")];
};
/** The tracks a grid row lays its cells out in, the select column's first: one a column, a `minmax(…)` whole. */
const tracksOf = (row: HTMLElement) => row.style.gridTemplateColumns.split(/\s+(?![^(]*\))/);
/** The header row's tracks. */
const tracks = (c: HTMLElement) => tracksOf(c.querySelector<HTMLElement>('[data-record] [data-slot="headerRow"]')!);
/** What the strip under the grid says: its label, its text and its keys. */
const strip = (c: HTMLElement) => ["stripLabel", "stripText", "stripKeys"].map((part) => c.querySelector(`[data-record-strip] [data-slot="${part}"]`)?.textContent);

/** A press on an element, the primary button — a ⇧-press, given so — and what it leads to settled. */
async function press(el: Element, init: { shiftKey?: boolean } = {}): Promise<void> {
    fireEvent.mouseDown(el, { button: 0, ...init });
    fireEvent.click(el, init);
    await settle();
}

/** A key on the grid, and what it leads to settled. */
async function key(c: HTMLElement, name: string, init: { metaKey?: boolean; altKey?: boolean } = {}): Promise<void> {
    await act(async () => { fireEvent.keyDown(grid(c), { key: name, ...init }); });
    await settle();
}

/** Text pasted on the grid, as the browser's paste hands it over, and what it leads to settled. */
async function paste(c: HTMLElement, text: string): Promise<void> {
    await act(async () => { fireEvent.paste(grid(c), { clipboardData: { getData: () => text } }); });
    await settle();
}

/** Opens the Columns pane by its rail's toggle. */
const expand = (c: HTMLElement) => press(within(pane(c)).getByRole("button", { name: "Expand Columns" }));
/** Collapses the Columns pane to its rail. */
const collapse = (c: HTMLElement) => press(within(pane(c)).getByRole("button", { name: "Collapse Columns" }));

/** Types a text cell's new value, the ring on it first, committed with ⇥. */
async function typeInto(c: HTMLElement, id: string, column: string, text: string): Promise<void> {
    await press(cell(c, id, column));
    fireEvent.keyDown(grid(c), { key: text[0]! });
    await settle();
    const input = await waitFor(() => {
        const open = cell(c, id, column).querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(open).not.toBeNull();
        return open!;
    });
    fireEvent.input(input, { target: { value: text } });
    await settle();
    fireEvent.keyDown(input, { key: "Tab" });
    await settle();
}

test("a group folds from its label in the grid: one stand-in, 140 wide, in its columns' place under its label — its header the number of columns it stands for, each row's cell how many of them hold a value — and unfolds from its label and from the stand-in's header; nothing of it is a step of the history (A7-1, A7-2, A7-3)", async () => {
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-fold-label" });
    const open = tracks(c);
    // Every group's label is a button that folds it, out of the tab order.
    expect(["Where", "Service", "Climate", "Power", "Water"].map((group) => labelSays(c, group))).toEqual([
        ["BUTTON", -1, "true", false, "Fold Where"], ["BUTTON", -1, "true", false, "Fold Service"], ["BUTTON", -1, "true", false, "Fold Climate"],
        ["BUTTON", -1, "true", false, "Fold Power"], ["BUTTON", -1, "true", false, "Fold Water"],
    ]);
    await press(label(c, "Power"));
    // One column where its four were, under its label still, 140 wide in the header and in every row.
    expect(heads(c)).toEqual([...EVERY_HEADER.slice(0, 20), "Power · 4 columns folded — unfold", ...EVERY_HEADER.slice(24)]);
    expect(segments(c)).toEqual(["Where", "Service", "Climate", "Power", "Water"]);
    expect(tracks(c)).toEqual([...open.slice(0, 21), "140px", ...open.slice(25)]);
    expect(STATIONS.map((id) => tracksOf(cell(c, id, "name").parentElement!))).toEqual(STATIONS.map(() => tracks(c)));
    expect(POWER_KEYS.map((column) => cell(c, "S-101", column))).toEqual([null, null, null, null]);
    expect(labelSays(c, "Power")).toEqual(["BUTTON", -1, "false", true, "Unfold Power"]);
    // Its header: the number of columns folded, a button that unfolds, out of the tab order; the cell names no kind.
    const head = unfold(c, POWER);
    expect([head.textContent, head.getAttribute("aria-expanded"), head.tabIndex, head.getAttribute("title"), standHead(c, POWER)!.getAttribute("role"), standHead(c, POWER)!.getAttribute("data-kind")])
        .toEqual(["4", "false", -1, "Power · 4 columns folded — unfold", "columnheader", null]);
    // Each row's cell: how many of its four readings it holds, read only, centred, of no kind.
    expect(counts(c, POWER)).toEqual(["2 of 4", "1 of 4", "1 of 4", "1 of 4"]);
    const ridge = stand(c, "S-101", POWER);
    expect([ridge.getAttribute("title"), ridge.getAttribute("aria-readonly"), ridge.getAttribute("data-align"), ridge.getAttribute("data-kind"), ridge.getAttribute("role")])
        .toEqual(["Power · 2 of 4", "true", "center", null, "gridcell"]);
    // Kept with what is hidden, in the viewer's browser: never a draft.
    expect(kept("recordColumns")).toEqual({ hidden: [], folded: [POWER] });
    expect([history(c, editingMessages.undo()).disabled, history(c, editingMessages.discard()).disabled]).toEqual([true, true]);
    // The stand-in's header unfolds: every column back, at its own width.
    await press(unfold(c, POWER));
    expect([heads(c), tracks(c), labelSays(c, "Power"), standHead(c, POWER), kept("recordColumns")])
        .toEqual([EVERY_HEADER, open, ["BUTTON", -1, "true", false, "Fold Power"], null, { hidden: [], folded: [] }]);
    // Three folded at once, each its own stand-in. A reading a station lacks is no value; a toggle that is off is one.
    await press(label(c, "Water"));
    await press(label(c, "Where"));
    await press(label(c, "Service"));
    expect(heads(c)).toEqual([
        "Station", "Where · 2 columns folded — unfold", "Service · 3 columns folded — unfold", ...EVERY_HEADER.slice(6, 24),
        "Water · 3 columns folded — unfold", "Notes",
    ]);
    expect([counts(c, WHERE), counts(c, SERVICE), counts(c, WATER)]).toEqual([
        ["2 of 2", "2 of 2", "2 of 2", "2 of 2"], ["3 of 3", "3 of 3", "3 of 3", "3 of 3"], ["1 of 3", "2 of 3", "1 of 3", "0 of 3"],
    ]);
    // Kept in the grid's order, whatever order they were folded in.
    expect(kept("recordColumns")).toEqual({ hidden: [], folded: [WHERE, SERVICE, WATER] });
    // A folded group's label unfolds it, the others staying folded.
    await press(label(c, "Where"));
    expect([heads(c).slice(0, 4), labelSays(c, "Where"), kept("recordColumns")])
        .toEqual([["Station", "Site", "Region", "Service · 3 columns folded — unfold"], ["BUTTON", -1, "true", false, "Fold Where"], { hidden: [], folded: [SERVICE, WATER] }]);
});

test("the pane's Fold folds its group and unfolds it, pressed while folded, its row reading `folded · n` over the columns shown, its eye as it was; hidden too, the group is hidden, its Fold still pressed, and shown again it is folded; Show all unfolds nothing; kept with what is hidden, and back after a reload (A7-3, A7-8, A7-9)", async () => {
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-fold-pane" });
    await expand(c);
    expect(groupSays(groupRow(c, "Power"))).toEqual(["4 of 4", "true", "false", "Fold Power"]);
    await press(foldOf(groupRow(c, "Power")));
    expect(groupSays(groupRow(c, "Power"))).toEqual(["folded · 4", "true", "true", "Unfold Power"]);
    expect([heads(c)[20], labelSays(c, "Power"), counts(c, POWER)])
        .toEqual(["Power · 4 columns folded — unfold", ["BUTTON", -1, "false", true, "Unfold Power"], ["2 of 4", "1 of 4", "1 of 4", "1 of 4"]]);
    // Folded is not hidden: the tab counts every column, and neither the foot nor the rail's chip says anything.
    expect([tab(c), foot(c), chip(c), groupRow(c, "Power").getAttribute("data-on")]).toEqual(["Columns 28", undefined, null, "true"]);
    // One of its columns hidden: the stand-in stands for the three shown, and each row counts among them.
    await press(eyeOf(columnRow(c, "Panel")));
    expect(groupSays(groupRow(c, "Power"))).toEqual(["folded · 3", "mixed", "true", "Unfold Power"]);
    expect([unfold(c, POWER).textContent, unfold(c, POWER).getAttribute("aria-label"), counts(c, POWER), tab(c), foot(c)])
        .toEqual(["3", "Power · 3 columns folded — unfold", ["2 of 3", "1 of 3", "0 of 3", "1 of 3"], "Columns 27 of 28", "1 hidden · Show all"]);
    // Its eye, mixed, shows them all: folded still.
    await press(eyeOf(groupRow(c, "Power")));
    expect([groupSays(groupRow(c, "Power")), unfold(c, POWER).textContent]).toEqual([["folded · 4", "true", "true", "Unfold Power"], "4"]);
    // Its eye, on, hides them all: the grid draws no stand-in and no segment of it, and its Fold stays pressed.
    await press(eyeOf(groupRow(c, "Power")));
    expect([groupSays(groupRow(c, "Power")), groupRow(c, "Power").getAttribute("data-on"), standHead(c, POWER), segments(c), heads(c).length])
        .toEqual([["hidden · 4", "false", "true", "Unfold Power"], "false", null, ["Where", "Service", "Climate", "Water"], 24]);
    expect(kept("recordColumns")).toEqual({ hidden: POWER_KEYS, folded: [POWER] });
    // Show all: every column shown again, the group folded as it was.
    await press(within(pane(c).querySelector<HTMLElement>("[data-record-columns-foot]")!).getByRole("button", { name: "Show all" }));
    expect([groupSays(groupRow(c, "Power")), heads(c)[20], heads(c).length, foot(c), kept("recordColumns")])
        .toEqual([["folded · 4", "true", "true", "Unfold Power"], "Power · 4 columns folded — unfold", 25, undefined, { hidden: [], folded: [POWER] }]);
    // Collapsed, the rail counts every column: none is hidden.
    await collapse(c);
    expect(rail(c)).toEqual(["28", undefined, undefined]);
    // A reload: folded still.
    reloadPage();
    const { container: again } = await h.mount(ex.recordColumns, { storageKey: "record-fold-pane" });
    expect([heads(again)[20], heads(again).length, labelSays(again, "Power"), counts(again, POWER)])
        .toEqual(["Power · 4 columns folded — unfold", 25, ["BUTTON", -1, "false", true, "Unfold Power"], ["2 of 4", "1 of 4", "1 of 4", "1 of 4"]]);
    // The pane's Fold, pressed: unfolded, in the grid and in what is kept.
    await expand(again);
    expect(groupSays(groupRow(again, "Power"))).toEqual(["folded · 4", "true", "true", "Unfold Power"]);
    await press(foldOf(groupRow(again, "Power")));
    expect([groupSays(groupRow(again, "Power")), heads(again), kept("recordColumns")])
        .toEqual([["4 of 4", "true", "false", "Fold Power"], EVERY_HEADER, { hidden: [], folded: [] }]);
});

test("what is kept of folds names groups by their ids: one no group has is passed over, and what was kept before a group could fold folds none (A7-8)", async () => {
    localStorage.setItem(keptName("record.recordColumns.columns"), JSON.stringify({ hidden: ["interval"], folded: ["no-such-group", POWER] }));
    const first = await h.mount(ex.recordColumns, { storageKey: "record-fold-kept" });
    expect([heads(first.container).length, heads(first.container)[19], heads(first.container).includes("Every (days)")])
        .toEqual([24, "Power · 4 columns folded — unfold", false]);
    // Unfolded by its label: what is kept names the groups folded now, the hidden column as it was.
    await press(label(first.container, "Power"));
    expect(kept("recordColumns")).toEqual({ hidden: ["interval"], folded: [] });
    // Kept before a group could fold: its hidden column hidden, nothing folded.
    reloadPage();
    localStorage.setItem(keptName("record.recordColumns.columns"), JSON.stringify({ hidden: ["interval"] }));
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-fold-kept" });
    expect([heads(c).length, heads(c).includes("Every (days)"), c.querySelector('[data-record] [data-slot="headerCell"][data-fold]'), kept("recordColumns")])
        .toEqual([27, false, null, { hidden: ["interval"] }]);
});

test("the ring rests on a stand-in, and the strip describes it; the arrows step onto it and past it as one column; ⏎, F2 and a double press unfold, the ring on the group's first column in that row; folding with the ring inside the group leaves it on the stand-in; typing there opens no editor (A7-4, A7-6)", async () => {
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-fold-ring" });
    await press(label(c, "Power"));
    // A press rings it; the strip says what it stands for, and its key.
    await press(stand(c, "S-101", POWER));
    expect([active(c) === stand(c, "S-101", POWER), active(c)!.getAttribute("aria-selected"), heads(c).length]).toEqual([true, "true", 25]);
    expect(strip(c)).toEqual(["Power · 2 of 4", "Ridge · folded: Battery, Panel, Load, Charge", "⏎ unfold"]);
    // The arrows: one column, between the climate bank's last and the water bank's first.
    await key(c, "ArrowLeft");
    expect(ring(c)).toEqual(["S-101", "readings:C-14"]);
    await key(c, "ArrowRight");
    expect(ring(c)).toEqual(["S-101", `$fold:${POWER}`]);
    await key(c, "ArrowRight");
    expect(ring(c)).toEqual(["S-101", "readings:W-01"]);
    await key(c, "ArrowLeft");
    await key(c, "ArrowDown");
    expect([ring(c), strip(c)[0]]).toEqual([["S-102", `$fold:${POWER}`], "Power · 1 of 4"]);
    // Typing there opens no editor, and nothing unfolds.
    await key(c, "7");
    expect([c.querySelector('[data-record] [data-slot="editorInput"]'), ring(c), heads(c).length]).toEqual([null, ["S-102", `$fold:${POWER}`], 25]);
    // ⏎ unfolds: the ring on the group's first column, in that row.
    await key(c, "Enter");
    await waitFor(() => expect(ring(c)).toEqual(["S-102", "readings:P-01"]));
    expect([heads(c), c.querySelector('[data-record] [data-slot="editorInput"]')]).toEqual([EVERY_HEADER, null]);
    // Folded with the ring on one of its columns — its third: the ring is on the stand-in.
    await key(c, "ArrowRight");
    await key(c, "ArrowRight");
    expect(ring(c)).toEqual(["S-102", "readings:P-03"]);
    await press(label(c, "Power"));
    expect([ring(c), active(c) === stand(c, "S-102", POWER)]).toEqual([["S-102", `$fold:${POWER}`], true]);
    // F2 unfolds as ⏎ does.
    await key(c, "F2");
    await waitFor(() => expect(ring(c)).toEqual(["S-102", "readings:P-01"]));
    expect(heads(c)).toEqual(EVERY_HEADER);
    // And a double press, on another row's: its first press rings the stand-in, as a pointer's does.
    await press(label(c, "Power"));
    await press(stand(c, "S-103", POWER));
    await act(async () => { fireEvent.doubleClick(stand(c, "S-103", POWER)); });
    await settle();
    await waitFor(() => expect(ring(c)).toEqual(["S-103", "readings:P-01"]));
    expect([heads(c), kept("recordColumns")]).toEqual([EVERY_HEADER, { hidden: [], folded: [] }]);
});

test("a stand-in wears what the cells behind it wear, each once, and its title says each: unsaved changes on the row's draft, and a conflict (A7-5)", async () => {
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-fold-states" });
    // The ridge's site and region changed here; the harbour's region changed here, then by another session.
    await typeInto(c, "S-101", "site", "North ridge, upper");
    await typeInto(c, "S-101", "region", "Far north");
    await typeInto(c, "S-102", "region", "Harbour east");
    const theirs = await h.read(ex.recordColumnsStations);
    theirs.set("S-102", { ...theirs.get("S-102")!, region: "Coast" });
    await h.patch(ex.recordColumnsStations, theirs);
    await waitFor(() => expect(c.querySelector("[data-conflicts]")).not.toBeNull());
    expect([wears(cell(c, "S-102", "region"))[0], wears(cell(c, "S-102", "site"))[0]]).toEqual([["data-dirty", "data-conflict"], []]);
    await press(label(c, "Where"));
    expect(STATIONS.map((id) => wears(stand(c, id, WHERE)))).toEqual([
        [["data-dirty"], "Where · 2 unsaved"], [["data-dirty", "data-conflict"], "Where · 1 unsaved · 1 conflict"], [[], "Where · 2 of 2"], [[], "Where · 2 of 2"],
    ]);
    // Each still counts its values, and its row is the draft it was.
    expect([counts(c, WHERE), STATIONS.map((id) => stand(c, id, WHERE).parentElement!.hasAttribute("data-draft"))])
        .toEqual([["2 of 2", "2 of 2", "2 of 2", "2 of 2"], [true, true, false, false]]);
    // Behind a stand-in the grid draws is in sight: nothing is counted as hidden.
    expect([chip(c), rail(c)]).toEqual([null, ["28", undefined, undefined]]);
    await expand(c);
    expect([flagOf(groupRow(c, "Where")), groupSays(groupRow(c, "Where"))]).toEqual([undefined, ["folded · 2", "true", "true", "Unfold Where"]]);
    // Another group's stand-in wears none of it.
    await press(label(c, "Service"));
    expect(STATIONS.map((id) => wears(stand(c, id, SERVICE)))).toEqual(STATIONS.map(() => [[], "Service · 3 of 3"]));
});

test("a stand-in wears a number outside its bounds and a field a new row still lacks, as their cells do, its title naming the columns (A7-5)", async () => {
    // The ridge's interval stored at no days, under its least.
    const stations = await h.read(ex.recordColumnsStations);
    stations.set("S-101", { ...stations.get("S-101")!, interval: 0n });
    await h.patch(ex.recordColumnsStations, stations);
    const { container: c } = await h.mount({ fn: stationsBounded }, { storageKey: "record-fold-bounds" });
    expect(wears(cell(c, "S-101", "interval"))).toEqual([["data-bounds"], "at least 1"]);
    await press(label(c, "Service"));
    expect(STATIONS.map((id) => wears(stand(c, id, SERVICE)))).toEqual([
        [["data-bounds"], "Service · Every (days) is outside its bounds"], [[], "Service · 3 of 3"], [[], "Service · 3 of 3"], [[], "Service · 3 of 3"],
    ]);
    // A new row: its stand-ins say which of their columns it still lacks, and count no value.
    await press(cell(c, "S-104", "name"));
    await key(c, "Insert", { altKey: true });
    await waitFor(() => expect(rowIds(c)).toHaveLength(5));
    const added = rowIds(c).find((id) => !STATIONS.some((station) => station === id))!;
    expect([wears(stand(c, added, SERVICE)), stand(c, added, SERVICE).textContent])
        .toEqual([[["data-required"], "Service · Serviced, Every (days), In service are required"], "0 of 3"]);
    await press(label(c, "Where"));
    expect([wears(stand(c, added, WHERE)), stand(c, added, WHERE).textContent, wears(stand(c, "S-101", WHERE))])
        .toEqual([[["data-required"], "Where · Site, Region are required"], "0 of 2", [[], "Where · 2 of 2"]]);
});

test("a stand-in edits nothing: a paste, a fill and a clear pass over it and say so, a range running across it; a copy over it copies an empty cell; unfolded, its columns are as they were (A7-6)", async () => {
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-fold-edits" });
    await press(label(c, "Power"));
    /** What the ridge shows either side of the stand-in, and in it. */
    const around = () => [cell(c, "S-101", "readings:C-14").textContent, stand(c, "S-101", POWER).textContent, cell(c, "S-101", "readings:W-01").textContent];
    expect(around()).toEqual(["", "2 of 4", "1.42m"]);
    // A paste across it: the cells either side are written, the folded columns skipped.
    await press(cell(c, "S-101", "readings:C-14"));
    await paste(c, "3\t7\t2.5");
    expect([status(c), around(), wears(stand(c, "S-101", POWER))]).toEqual(["Pasted 1×3 from clipboard · 1 skipped — Power is folded", ["3", "2 of 4", "2.5m"], [[], "Power · 2 of 4"]]);
    // On the stand-in alone: nothing pasted, nothing cleared.
    await press(stand(c, "S-101", POWER));
    await paste(c, "9");
    expect(status(c)).toBe("Nothing pasted — Power is folded");
    await key(c, "Delete");
    expect(status(c)).toBe("Nothing cleared — Power is folded");
    await key(c, "Backspace");
    expect(status(c)).toBe("Nothing cleared — Power is folded");
    // A fill down two stand-ins fills nothing.
    await press(stand(c, "S-102", POWER), { shiftKey: true });
    expect(c.querySelectorAll('[data-record] [data-slot="cell"][data-in-range]')).toHaveLength(2);
    await key(c, "d", { metaKey: true });
    expect(status(c)).toBe("Nothing filled — Power is folded");
    // A copy over them: an empty cell each.
    const copied = new Map<string, string>();
    await act(async () => { fireEvent.copy(grid(c), { clipboardData: { setData: (kind: string, text: string) => copied.set(kind, text), getData: () => "" } }); });
    await settle();
    expect(copied.get("text/plain")).toBe("\n");
    // A clear across a cell and the stand-in: the cell cleared, the folded columns kept.
    await press(cell(c, "S-101", "readings:C-14"));
    await press(stand(c, "S-101", POWER), { shiftKey: true });
    await key(c, "Delete");
    expect([status(c), around()]).toEqual(["Cleared 1 cell · 1 kept — Power is folded", ["", "2 of 4", "2.5m"]]);
    // Unfolded: the four readings as the record holds them, none of them a draft.
    await press(unfold(c, POWER));
    expect(POWER_KEYS.map((column) => [cell(c, "S-101", column).textContent, cell(c, "S-101", column).hasAttribute("data-dirty")]))
        .toEqual([["12.6V", false], ["", false], ["", false], ["88%", false]]);
    expect(POWER_KEYS.map((column) => cell(c, "S-102", column).hasAttribute("data-dirty"))).toEqual([false, false, false, false]);
});

test("Go to on a place behind a stand-in unfolds its group and rings the cell — an issue's from the Issues tab, its column hidden too shown again; a conflict's from its card (A7-7)", async () => {
    // The ridge's interval stored at no days: a draft of it is an issue of the page's `ready`.
    const stations = await h.read(ex.recordColumnsStations);
    stations.set("S-101", { ...stations.get("S-101")!, interval: 0n });
    await h.patch(ex.recordColumnsStations, stations);
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-fold-go-to" });
    await typeInto(c, "S-101", "site", "North ridge, upper");
    expect(issuesTab(c).textContent).toBe("Issues 1");
    /** Goes to the ridge's interval's issue from the Issues tab. */
    const goToIssue = async () => {
        await press(issuesTab(c));
        await press([...slot(c, "end")!.querySelectorAll<HTMLElement>("[data-inspector-issue]")].find((issue) => issue.firstElementChild?.textContent === "Ridge · Every (days)")!);
    };
    // Its group folded: in sight behind the stand-in, so nothing counts it as hidden.
    await press(label(c, "Service"));
    expect([heads(c)[3], chip(c), rail(c)]).toEqual(["Service · 3 columns folded — unfold", null, ["28", undefined, undefined]]);
    await goToIssue();
    await waitFor(() => expect(ring(c)).toEqual(["S-101", "interval"]));
    expect([heads(c), labelSays(c, "Service"), kept("recordColumns")]).toEqual([EVERY_HEADER, ["BUTTON", -1, "true", false, "Fold Service"], { hidden: [], folded: [] }]);
    // Folded and its column hidden: shown again and unfolded, in one go.
    await expand(c);
    await press(eyeOf(columnRow(c, "Every (days)")));
    await press(foldOf(groupRow(c, "Service")));
    expect([groupSays(groupRow(c, "Service")), flagOf(groupRow(c, "Service")), kept("recordColumns")])
        .toEqual([["folded · 2", "mixed", "true", "Unfold Service"], "1 issue", { hidden: ["interval"], folded: [SERVICE] }]);
    await collapse(c);
    await press(cell(c, "S-103", "name"));
    await goToIssue();
    await waitFor(() => expect(ring(c)).toEqual(["S-101", "interval"]));
    expect([heads(c), kept("recordColumns")]).toEqual([EVERY_HEADER, { hidden: [], folded: [] }]);
    // A conflict on the harbour's region, its group folded: the card's Go to unfolds it and rings the cell.
    await typeInto(c, "S-102", "region", "Harbour east");
    const theirs = await h.read(ex.recordColumnsStations);
    theirs.set("S-102", { ...theirs.get("S-102")!, region: "Coast" });
    await h.patch(ex.recordColumnsStations, theirs);
    await waitFor(() => expect(c.querySelector("[data-conflicts]")).not.toBeNull());
    await press(label(c, "Where"));
    expect(wears(stand(c, "S-102", WHERE))).toEqual([["data-dirty", "data-conflict"], "Where · 1 unsaved · 1 conflict"]);
    const [card] = await conflictCards(c);
    await press(card!.goTo());
    await waitFor(() => expect(ring(c)).toEqual(["S-102", "region"]));
    expect([heads(c), kept("recordColumns")]).toEqual([EVERY_HEADER, { hidden: [], folded: [] }]);
});

test("a page with no Columns pane folds a group from its label all the same, over every column — it hides none — and unfolds it from the stand-in's header and with ⏎; kept under its name, and back after a reload (A7-3)", async () => {
    // What a viewer hid under the same name hides nothing here: the stand-in stands for both columns.
    localStorage.setItem(keptName("record.recordColumnsNone.columns"), JSON.stringify({ hidden: ["site"] }));
    const { container: c } = await h.mount(ex.recordColumnsNone, { storageKey: "record-fold-none" });
    expect([slot(c, "start"), heads(c), segments(c), labelSays(c, "Where")])
        .toEqual([null, ["Station", "Site", "Region", "Serviced"], ["Where"], ["BUTTON", -1, "true", false, "Fold Where"]]);
    await press(label(c, "Where"));
    expect([heads(c), counts(c, WHERE), labelSays(c, "Where"), kept("recordColumnsNone")])
        .toEqual([["Station", "Where · 2 columns folded — unfold", "Serviced"], ["2 of 2", "2 of 2", "2 of 2", "2 of 2"], ["BUTTON", -1, "false", true, "Unfold Where"], { hidden: ["site"], folded: [WHERE] }]);
    // The stand-in's header unfolds.
    await press(unfold(c, WHERE));
    expect([heads(c), kept("recordColumnsNone")]).toEqual([["Station", "Site", "Region", "Serviced"], { hidden: ["site"], folded: [] }]);
    // ⏎ on the stand-in unfolds, the ring on its first column.
    await press(label(c, "Where"));
    await press(stand(c, "S-103", WHERE));
    await key(c, "Enter");
    await waitFor(() => expect(ring(c)).toEqual(["S-103", "site"]));
    expect(heads(c)).toEqual(["Station", "Site", "Region", "Serviced"]);
    // Folded, and the page loaded again: folded still.
    await press(label(c, "Where"));
    reloadPage();
    const { container: again } = await h.mount(ex.recordColumnsNone, { storageKey: "record-fold-none" });
    expect([heads(again), counts(again, WHERE)]).toEqual([["Station", "Where · 2 columns folded — unfold", "Serviced"], ["2 of 2", "2 of 2", "2 of 2", "2 of 2"]]);
});

test("on a phone a group folds from its label, its stand-in one column the pager counts; the Columns view's row says `folded · n`, its eye as it was, and offers no Fold; the stand-in's header unfolds (A7-10)", async () => {
    const restore = touchFrame(390, { builder: true });
    try {
        const { container: c } = await h.mount(ex.recordColumnsMobile, { storageKey: "record-fold-phone" });
        const readout = () => c.querySelector('[data-slot="pagerReadout"]')?.textContent;
        const columnsTab = () => c.querySelector<HTMLElement>('[data-pane-tab="start:columns"]')!;
        expect([readout(), columnsTab().textContent]).toEqual(["Columns 1–2 of 27", "Columns 28 of 28"]);
        await press(label(c, "Where"));
        // Two columns are one: the pager counts one fewer, and the strip's tab every column still — none is hidden.
        expect([readout(), columnsTab().textContent, heads(c).slice(0, 3), counts(c, WHERE)])
            .toEqual(["Columns 1–2 of 26", "Columns 28 of 28", ["Station", "Where · 2 columns folded — unfold", "Serviced"], ["2 of 2", "2 of 2", "2 of 2", "2 of 2"]]);
        expect(kept("recordColumnsMobile")).toEqual({ hidden: [], folded: [WHERE] });
        // The Columns view: the group's row says it is folded, its eye on; a phone's view has no Fold.
        await press(columnsTab());
        const view = pane(c);
        const groups = [...view.querySelectorAll<HTMLElement>("[data-sheet-phone-group]")];
        expect(groups.map((row) => [row.querySelector("[data-sheet-phone-eye]")!.getAttribute("aria-checked"), row.firstElementChild!.lastElementChild!.textContent]))
            .toEqual([["true", "folded · 2"], ["true", "3 of 3"], ["true", "14 of 14"], ["true", "4 of 4"], ["true", "3 of 3"]]);
        expect(view.querySelector("[data-record-columns-fold]")).toBeNull();
        await press(columnsTab());
        // The stand-in's header unfolds.
        await press(unfold(c, WHERE));
        expect([readout(), heads(c).slice(0, 3), kept("recordColumnsMobile")]).toEqual(["Columns 1–2 of 27", ["Station", "Site", "Region"], { hidden: [], folded: [] }]);
    } finally {
        restore();
    }
});

test("a set field's Edit in sheet, its column folded away, is on, and rings its row's stand-in, the grid taking the keyboard", async () => {
    const { container: c } = await h.mount({ fn: operatorsGrouped }, { storageKey: "record-fold-edit-in-sheet" });
    const TICKETS = "notes";
    await press(label(c, "Tickets"));
    expect([heads(c), stand(c, "P-0401", TICKETS).textContent, stand(c, "P-0408", TICKETS).textContent])
        .toEqual([["Name", "Tickets · 2 columns folded — unfold"], "2 of 2", "0 of 2"]);
    // The first operator's Details: its certificates' Edit in sheet.
    await press(cell(c, "P-0401", "name"));
    const edit = await waitFor(() => {
        const button = slot(c, "end")!.querySelector<HTMLButtonElement>('[data-inspector-link="certificates"] [data-inspector-edit-in-sheet]');
        expect(button).not.toBeNull();
        return button!;
    });
    expect([edit.disabled, ring(c)]).toEqual([false, ["P-0401", "name"]]);
    await act(async () => { fireEvent.click(edit); });
    await settle();
    expect([ring(c), heads(c), grid(c).contains(document.activeElement)]).toEqual([["P-0401", `$fold:${TICKETS}`], ["Name", "Tickets · 2 columns folded — unfold"], true]);
});

test("a group its page keeps unfolded (`foldable: false`) never folds: its label is its words alone, its row in the pane has no Fold, and a fold kept of it is passed over — while another group folds as ever", async () => {
    // Both folded before the page kept Where unfolded: Where's is passed over, Service's stands.
    localStorage.setItem(keptName("record.recordColumnsUnfoldable.columns"), JSON.stringify({ hidden: [], folded: [WHERE, SERVICE] }));
    const { container: c } = await h.mount(ex.recordColumnsUnfoldable, { storageKey: "record-fold-unfoldable" });
    expect(heads(c)).toEqual(["Station", "Site", "Region", "Service · 3 columns folded — unfold"]);
    // Where's label is its words alone, folding nothing as it is pressed; Service's the button it always was.
    expect([labelSays(c, "Where"), labelSays(c, "Service")]).toEqual([["DIV", -1, null, false, null], ["BUTTON", -1, "false", true, "Unfold Service"]]);
    await press(label(c, "Where"));
    expect(heads(c)).toEqual(["Station", "Site", "Region", "Service · 3 columns folded — unfold"]);
    // The pane: Where's row has its count and its eye, and no Fold; Service's its Fold, pressed.
    await expand(c);
    expect([groupRow(c, "Where").querySelector("[data-record-columns-fold]"), groupRow(c, "Where").querySelector("[data-record-columns-count]")!.textContent,
        eyeOf(groupRow(c, "Where")).getAttribute("aria-checked")]).toEqual([null, "2 of 2", "true"]);
    expect(groupSays(groupRow(c, "Service"))).toEqual(["folded · 3", "true", "true", "Unfold Service"]);
    // Service unfolded from its label: what is kept names no fold, Where's passed over gone with it.
    await press(label(c, "Service"));
    expect([heads(c), kept("recordColumnsUnfoldable")]).toEqual([["Station", "Site", "Region", "Serviced", "Every (days)", "In service"], { hidden: [], folded: [] }]);
});

test("from an inspector taken to the frame's whole body, which lies over the grid, a folded set's Edit in sheet steps the pane back to its width first, then rings its row's stand-in, the grid taking the keyboard (a hand test, 8 Dec 2026)", async () => {
    const { container: c } = await h.mount({ fn: operatorsGrouped }, { storageKey: "record-fold-edit-in-sheet-whole" });
    const TICKETS = "notes";
    await press(label(c, "Tickets"));
    await press(cell(c, "P-0401", "name"));
    const end = slot(c, "end")!;
    await press(within(end).getByRole("button", { name: "Expand Inspector to full width" }));
    expect(end.hasAttribute("data-pane-whole")).toBe(true);
    const edit = await waitFor(() => {
        const button = end.querySelector<HTMLButtonElement>('[data-inspector-link="certificates"] [data-inspector-edit-in-sheet]');
        expect(button).not.toBeNull();
        return button!;
    });
    await act(async () => { fireEvent.click(edit); });
    await settle();
    expect([end.hasAttribute("data-pane-whole"), ring(c), grid(c).contains(document.activeElement)]).toEqual([false, ["P-0401", `$fold:${TICKETS}`], true]);
});
