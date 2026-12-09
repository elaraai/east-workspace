/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Record's Columns pane (east-workspace#1844, A6) over the monitoring network's stations, on e3 itself
 * (`recordColumns`, `recordColumnsNone`, `recordColumnsMobile`): twenty-eight columns — the station's seven and one
 * for each of the twenty-one channels, under the bank it is wired to.
 *
 * - The pane is the frame's start pane, collapsed at first, its rail counting the columns shown; open, its one tab
 *   counts them, and it lists the title, held on, then each group's row with its columns — the climate bank's
 *   fourteen closed — then the columns in no group (A6-1, A6-2, A6-4, A6-8).
 * - A column's eye hides it from the grid and shows it again; a group's is mixed while some of its columns show,
 *   shows them all pressed mixed or off and hides them all pressed on, and a group every column of which is hidden
 *   draws no segment. The tab, the rail, the group's count and the foot say how many (A6-3, A6-5, A6-6, A6-9).
 * - What is hidden is kept in the viewer's browser under the Record's name: no step of the history, nothing to save,
 *   and back after a reload; a page with no pane hides none of it (A6-1, A6-12).
 * - The search finds headers — a member's is its member's label — and groups, whatever their case; a group with a
 *   match opens, its eye acting on its matches; none says so, and Esc or × clears it (A6-7).
 * - While columns are hidden a chip follows the slices on the toolbar's rail: its body opens the pane, and its × and
 *   Delete show every column in one step (A6-9, A6-10).
 * - An issue or a conflict in a hidden column is counted — on the chip, by the rail's mark and on its rows, a
 *   conflict before an issue — and Go to shows the column and rings its cell, the column staying shown (A6-13, A6-14).
 * - On a phone the pane is a tab of the strip before the inspector's, selected while its view is open and closed by a
 *   second press; each group heads its own columns, and the pager counts the columns shown alone (A6-15).
 */

import { expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { editingMessages } from "@elaraai/east-ui-components";
import { keptName } from "@elaraai/east-ui-components/internal";
import * as ex from "@elaraai/e3-ui/examples/record/record-columns";
import { conflictCards, reloadPage } from "../e3-web-mount.test-utils.js";
import { touchFrame } from "../sheet/frame.test-utils.js";
import { settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-columns": ex }, frame: 2000 });

/** Every column of the stations, as the grid heads them in its order: the station's, then each channel's, then the notes. */
const EVERY_HEADER = [
    "Station", "Site", "Region", "Serviced", "Every (days)", "In service",
    "Air temp N", "Air temp S", "Air temp E", "Air temp W", "Humidity N", "Humidity S", "Humidity E", "Humidity W",
    "Wind speed", "Wind gust", "Pressure", "Rainfall", "Solar", "UV index",
    "Battery", "Panel", "Load", "Charge", "Level", "Flow", "Turbidity", "Notes",
];

/** The Columns pane: the frame's start pane — its rail while collapsed, and on a phone its view. */
const pane = (c: HTMLElement) => slot(c, "start")!;
/** The pane's list of rows. */
const list = (c: HTMLElement) => pane(c).querySelector<HTMLElement>("[data-record-columns-list]")!;
/** A row's label: a group's its disclosure's words, a column's its header. */
const labelOf = (row: Element) => (row.hasAttribute("data-record-columns-group") ? row.querySelector("button[aria-expanded]")!.textContent : row.textContent);
/** The pane's rows, by their labels, in order. */
const listed = (c: HTMLElement) => [...list(c).querySelectorAll("[data-record-columns-row], [data-record-columns-group]")].map(labelOf);
/** A group's row, by its label. */
const groupRow = (c: HTMLElement, label: string) => [...list(c).querySelectorAll<HTMLElement>("[data-record-columns-group]")].find((row) => labelOf(row) === label)!;
/** A column's row, by its header. */
const columnRow = (c: HTMLElement, header: string) => [...list(c).querySelectorAll<HTMLElement>("[data-record-columns-row]")].find((row) => labelOf(row) === header)!;
/** A row's eye. */
const eyeOf = (row: Element) => row.querySelector<HTMLElement>("[data-record-columns-eye]")!;
/** What a group's row says: its count, its eye's state and whether its columns are listed under it. */
const groupSays = (row: Element) => [
    row.querySelector("[data-record-columns-count]")!.textContent, eyeOf(row).getAttribute("aria-checked"),
    row.querySelector("button[aria-expanded]")!.getAttribute("aria-expanded"),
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
/** The grid's columns, by their headers, in order. */
const headers = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="headerCell"]')].map((cell) => cell.getAttribute("title"));
/** The labels the grid's group row draws over the columns. */
const segments = (c: HTMLElement) => [...c.querySelectorAll('[data-record] [data-slot="groupLabel"]')].map((label) => label.textContent);
/** The toolbar's row. */
const toolbar = (c: HTMLElement) => slot(c, "toolbar")!;
/** The rail's chip while columns are hidden; `null` while none is. */
const chip = (c: HTMLElement) => toolbar(c).querySelector<HTMLElement>("[data-record-columns-chip]");
/** What the chip says: its words — its flag apart — its flag, and its name. */
const chipSays = (c: HTMLElement) => {
    const at = chip(c)!;
    const flag = at.querySelector("[data-chip-flag]");
    return [at.firstElementChild!.textContent, flag?.textContent, at.getAttribute("aria-label")];
};
/** A button of the history bar, by its name. */
const history = (c: HTMLElement, name: string) => within(toolbar(c)).getByRole<HTMLButtonElement>("button", { name });
/** What the viewer's browser keeps of a Record's hidden columns, under its name. */
const kept = (name: string) => JSON.parse(localStorage.getItem(keptName(`record.${name}.columns`)) ?? "null") as unknown;
/** A station's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) =>
    c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"] [data-slot="cell"][data-key="${key}"]`)!;
/** The cell the ring is on. */
const active = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [data-slot="cell"][data-active]');
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** The inspector's Issues tab. */
const issuesTab = (c: HTMLElement) => within(slot(c, "end")!).getByRole("tab", { name: /^Issues/ });

/** A press on an element, the primary button, and what it leads to settled. */
async function press(el: Element): Promise<void> {
    fireEvent.mouseDown(el, { button: 0 });
    fireEvent.click(el);
    await settle();
}

/** Opens the Columns pane by its rail's toggle. */
const expand = (c: HTMLElement) => press(within(pane(c)).getByRole("button", { name: "Expand Columns" }));
/** Collapses the Columns pane to its rail. */
const collapse = (c: HTMLElement) => press(within(pane(c)).getByRole("button", { name: "Collapse Columns" }));

/** Types into the pane's search box. */
async function search(c: HTMLElement, text: string): Promise<HTMLInputElement> {
    const box = within(pane(c)).getByRole<HTMLInputElement>("textbox", { name: "Search columns" });
    fireEvent.change(box, { target: { value: text } });
    await settle();
    return box;
}

/** Types a text cell's new value, the ring on it first, committed with ⇥. */
async function typeInto(c: HTMLElement, id: string, key: string, text: string): Promise<void> {
    await press(cell(c, id, key));
    fireEvent.keyDown(grid(c), { key: text[0]! });
    await settle();
    const input = await waitFor(() => {
        const open = cell(c, id, key).querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(open).not.toBeNull();
        return open!;
    });
    fireEvent.input(input, { target: { value: text } });
    await settle();
    fireEvent.keyDown(input, { key: "Tab" });
    await settle();
}

test("the Columns pane starts collapsed, its rail counting the 28 columns; open, its tab counts them and it lists the title held on, Where and Service with their columns, each bank under its own — the climate bank's fourteen closed — then Notes; a member's header is its member's label (A6-1, A6-2, A6-4, A6-8)", async () => {
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-columns-order" });
    expect([pane(c).hasAttribute("data-collapsed"), rail(c)]).toEqual([true, ["28", undefined, undefined]]);
    expect([headers(c), segments(c)]).toEqual([EVERY_HEADER, ["Where", "Service", "Climate", "Power", "Water"]]);
    await expand(c);
    expect([pane(c).hasAttribute("data-collapsed"), tab(c)]).toEqual([false, "Columns 28"]);
    expect(listed(c)).toEqual([
        "Station", "Where", "Site", "Region", "Service", "Serviced", "Every (days)", "In service",
        "Climate", "Power", "Battery", "Panel", "Load", "Charge", "Water", "Level", "Flow", "Turbidity", "Notes",
    ]);
    expect(["Where", "Service", "Climate", "Power", "Water"].map((label) => groupSays(groupRow(c, label)))).toEqual([
        ["2 of 2", "true", "true"], ["3 of 3", "true", "true"], ["14 of 14", "true", "false"], ["4 of 4", "true", "true"], ["3 of 3", "true", "true"],
    ]);
    // Nothing hides the title: its eye on, held there, and named as every eye is.
    const title = list(c).querySelector<HTMLElement>("[data-record-columns-title]")!;
    expect([labelOf(title), eyeOf(title).getAttribute("role"), eyeOf(title).getAttribute("aria-checked"), eyeOf(title).getAttribute("aria-disabled"), eyeOf(title).getAttribute("aria-label")])
        .toEqual(["Station", "switch", "true", "true", "Show Station"]);
    // A column's eye a switch, a group's a checkbox.
    expect([eyeOf(columnRow(c, "Site")).getAttribute("role"), eyeOf(columnRow(c, "Site")).getAttribute("aria-label"), eyeOf(groupRow(c, "Where")).getAttribute("role")])
        .toEqual(["switch", "Show Site", "checkbox"]);
    // The climate bank opened: its fourteen channels under it, by their names. Opening it changes nothing of the grid.
    await press(groupRow(c, "Climate").querySelector("button[aria-expanded]")!);
    expect(listed(c).slice(8, 23)).toEqual(["Climate", ...EVERY_HEADER.slice(6, 20)]);
    expect(groupSays(groupRow(c, "Climate"))).toEqual(["14 of 14", "true", "true"]);
    expect(headers(c)).toEqual(EVERY_HEADER);
});

test("a column's eye hides it from the grid and shows it again; a group's is mixed while some show — pressed mixed it shows them all, pressed on it hides them all, and the group then draws no segment; the tab, the rail and the foot count; kept per viewer under the Record's name, no step of the history, and back after a reload (A6-3, A6-5, A6-6, A6-9, A6-12)", async () => {
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-columns-eyes" });
    await expand(c);
    await press(eyeOf(columnRow(c, "Site")));
    expect([eyeOf(columnRow(c, "Site")).getAttribute("aria-checked"), headers(c).includes("Site"), tab(c), groupSays(groupRow(c, "Where")), foot(c)])
        .toEqual(["false", false, "Columns 27 of 28", ["1 of 2", "mixed", "true"], "1 hidden · Show all"]);
    expect(segments(c)).toEqual(["Where", "Service", "Climate", "Power", "Water"]);
    // Mixed, the group's eye shows them all.
    await press(eyeOf(groupRow(c, "Where")));
    expect([headers(c), groupSays(groupRow(c, "Where")), tab(c), foot(c)]).toEqual([EVERY_HEADER, ["2 of 2", "true", "true"], "Columns 28", undefined]);
    // On, it hides them all: the grid draws neither column, and no segment of the group.
    await press(eyeOf(groupRow(c, "Where")));
    expect([headers(c).filter((header) => header === "Site" || header === "Region"), segments(c), groupSays(groupRow(c, "Where")), groupRow(c, "Where").getAttribute("data-on")])
        .toEqual([[], ["Service", "Climate", "Power", "Water"], ["hidden · 2", "false", "true"], "false"]);
    expect([tab(c), foot(c)]).toEqual(["Columns 26 of 28", "2 hidden · Show all"]);
    // Kept in the viewer's browser under the Record's name — never a draft: nothing to undo, nothing to save.
    expect(kept("recordColumns")).toEqual({ hidden: ["site", "region"] });
    expect([history(c, editingMessages.undo()).disabled, history(c, editingMessages.discard()).disabled]).toEqual([true, true]);
    // Collapsed, the rail counts what shows.
    await collapse(c);
    expect(rail(c)).toEqual(["26", "26 of 28 shown", undefined]);
    // A reload: the same columns hidden.
    reloadPage();
    const { container: again } = await h.mount(ex.recordColumns, { storageKey: "record-columns-eyes" });
    expect([headers(again).length, headers(again).includes("Site"), rail(again)]).toEqual([26, false, ["26", "26 of 28 shown", undefined]]);
    // The foot's Show all: every column again, in one step.
    await expand(again);
    await press(within(pane(again).querySelector<HTMLElement>("[data-record-columns-foot]")!).getByRole("button", { name: "Show all" }));
    expect([headers(again), foot(again), kept("recordColumns")]).toEqual([EVERY_HEADER, undefined, { hidden: [] }]);
});

test("the search finds headers — a member's its member's label — and groups whatever their case: a group with a match opens, counting its matches, its eye acting on them alone; none says so; Esc and × clear it (A6-6, A6-7)", async () => {
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-columns-search" });
    await expand(c);
    const box = await search(c, "HUMID");
    expect(listed(c)).toEqual(["Climate", "Humidity N", "Humidity S", "Humidity E", "Humidity W"]);
    expect(groupSays(groupRow(c, "Climate"))).toEqual(["4 match of 14", "true", "true"]);
    // The group's eye, under the search: its four matches alone.
    await press(eyeOf(groupRow(c, "Climate")));
    expect([tab(c), headers(c).filter((header) => header?.startsWith("Humidity")), headers(c).includes("Air temp N")]).toEqual(["Columns 24 of 28", [], true]);
    // Esc clears it: the bank back closed, counting what shows of it.
    fireEvent.keyDown(box, { key: "Escape" });
    await settle();
    expect([box.value, groupSays(groupRow(c, "Climate")), listed(c)[0]]).toEqual(["", ["10 of 14", "mixed", "false"], "Station"]);
    // A group's label found: every column of it listed.
    await search(c, "where");
    expect([listed(c), groupSays(groupRow(c, "Where"))]).toEqual([["Where", "Site", "Region"], ["2 match of 2", "true", "true"]]);
    // Nothing found says so; × clears it.
    await search(c, "cyann");
    expect([listed(c), list(c).querySelector('[data-slot="pickEmpty"]')?.textContent]).toEqual([[], 'No columns match "cyann"']);
    await press(within(pane(c)).getByRole("button", { name: "Clear search" }));
    expect([box.value, listed(c)[0], list(c).querySelector('[data-slot="pickEmpty"]')]).toEqual(["", "Station", null]);
});

test("while columns are hidden a chip follows the slices on the toolbar's rail: its body opens the pane, and its × and Delete each show every column in one step (A6-9, A6-10)", async () => {
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-columns-chip" });
    expect(chip(c)).toBeNull();
    await expand(c);
    await press(eyeOf(columnRow(c, "Site")));
    await press(eyeOf(columnRow(c, "Notes")));
    expect(chipSays(c)).toEqual(["2 hidden", undefined, "2 columns hidden, open the Columns pane"]);
    // Its body opens the pane.
    await collapse(c);
    await press(chip(c)!);
    expect(pane(c).hasAttribute("data-collapsed")).toBe(false);
    // Its ×: every column again.
    await press(chip(c)!.querySelector("[data-chip-remove]")!);
    expect([headers(c), chip(c), kept("recordColumns")]).toEqual([EVERY_HEADER, null, { hidden: [] }]);
    // Delete on it does the same.
    await press(eyeOf(columnRow(c, "Region")));
    expect(chipSays(c)).toEqual(["1 hidden", undefined, "1 column hidden, open the Columns pane"]);
    fireEvent.keyDown(chip(c)!, { key: "Delete" });
    await settle();
    expect([headers(c), chip(c)]).toEqual([EVERY_HEADER, null]);
});

test("a page with no Columns pane draws no start pane and no chip, and shows every column whatever is kept under its name (A6-1)", async () => {
    localStorage.setItem(keptName("record.recordColumnsNone.columns"), JSON.stringify({ hidden: ["site"] }));
    const { container: c } = await h.mount(ex.recordColumnsNone, { storageKey: "record-columns-none" });
    expect([slot(c, "start"), headers(c), chip(c)]).toEqual([null, ["Station", "Site", "Region", "Serviced"], null]);
});

test("an issue in a hidden column is counted on the chip, by the rail's mark and on its rows; Go to from the Issues tab shows the column, rings its cell, and it stays shown (A6-13, A6-14)", async () => {
    // The ridge's interval stored at no days: a draft of it is an issue of the page's `ready`.
    const stations = await h.read(ex.recordColumnsStations);
    stations.set("S-101", { ...stations.get("S-101")!, interval: 0n });
    await h.patch(ex.recordColumnsStations, stations);
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-columns-issue" });
    await typeInto(c, "S-101", "site", "North ridge, upper");
    expect(issuesTab(c).textContent).toBe("Issues 1");
    // Its column hidden.
    await expand(c);
    await press(eyeOf(columnRow(c, "Every (days)")));
    expect(chipSays(c)).toEqual(["1 hidden", "·1 issue", "1 column hidden, 1 issue, open the Columns pane"]);
    expect([flagOf(columnRow(c, "Every (days)")), flagOf(groupRow(c, "Service")), flagOf(groupRow(c, "Where"))]).toEqual(["1 issue", "1 issue", undefined]);
    await collapse(c);
    expect(rail(c)).toEqual(["27", "27 of 28 shown", "1 issue in a hidden column"]);
    // Go to, from the Issues tab: the column shown, its cell ringed.
    await press(issuesTab(c));
    const line = [...slot(c, "end")!.querySelectorAll<HTMLElement>("[data-inspector-issue]")].find((issue) => issue.firstElementChild?.textContent === "Ridge · Every (days)")!;
    await press(line);
    await waitFor(() => expect(active(c)).toBe(cell(c, "S-101", "interval")));
    expect([headers(c), chip(c), kept("recordColumns"), rail(c)]).toEqual([EVERY_HEADER, null, { hidden: [] }, ["28", undefined, undefined]]);
    // It stays shown as the ring moves on.
    await press(cell(c, "S-102", "site"));
    expect(headers(c)).toEqual(EVERY_HEADER);
});

test("a conflict in a hidden column is said before an issue in one, on the chip and by the rail's mark, and flagged on its rows; the card's Go to shows the column and rings its cell (A6-13, A6-14)", async () => {
    const stations = await h.read(ex.recordColumnsStations);
    stations.set("S-101", { ...stations.get("S-101")!, interval: 0n });
    await h.patch(ex.recordColumnsStations, stations);
    const { container: c } = await h.mount(ex.recordColumns, { storageKey: "record-columns-conflict" });
    // An issue on the ridge; the harbour's region changed here, then by another session.
    await typeInto(c, "S-101", "site", "North ridge, upper");
    await typeInto(c, "S-102", "region", "Harbour east");
    const theirs = await h.read(ex.recordColumnsStations);
    theirs.set("S-102", { ...theirs.get("S-102")!, region: "Coast" });
    await h.patch(ex.recordColumnsStations, theirs);
    await waitFor(() => expect(c.querySelector("[data-conflicts]")).not.toBeNull());
    // Both columns hidden: the conflict said first.
    await expand(c);
    await press(eyeOf(columnRow(c, "Every (days)")));
    await press(eyeOf(columnRow(c, "Region")));
    expect(chipSays(c)).toEqual(["2 hidden", "·1 conflict", "2 columns hidden, 1 conflict, open the Columns pane"]);
    expect([flagOf(columnRow(c, "Region")), flagOf(groupRow(c, "Where")), flagOf(columnRow(c, "Every (days)")), flagOf(groupRow(c, "Service"))])
        .toEqual(["1 conflict", "1 conflict", "1 issue", "1 issue"]);
    await collapse(c);
    expect(rail(c)).toEqual(["26", "26 of 28 shown", "1 conflict in a hidden column"]);
    // The card's Go to: its column shown, its cell ringed; the issue's column still hidden, the chip saying it.
    const [card] = await conflictCards(c);
    await press(card!.goTo());
    await waitFor(() => expect(active(c)).toBe(cell(c, "S-102", "region")));
    expect([headers(c).includes("Region"), headers(c).includes("Every (days)"), chipSays(c), kept("recordColumns")])
        .toEqual([true, false, ["1 hidden", "·1 issue", "1 column hidden, 1 issue, open the Columns pane"], { hidden: ["interval"] }]);
});

test("on a phone the pane is a tab of the strip before the inspector's, `Columns 28 of 28`, selected while its view is open and closed by a second press; each group heads its own columns with its count and a checkbox, each column's eye a switch and the title's held; the pager counts the columns shown alone (A6-15)", async () => {
    const restore = touchFrame(390, { builder: true });
    try {
        const { container: c } = await h.mount(ex.recordColumnsMobile, { storageKey: "record-columns-phone" });
        const strip = () => [...c.querySelectorAll<HTMLElement>("[data-pane-tab]")].map((at) => at.getAttribute("data-pane-tab"));
        const columnsTab = () => c.querySelector<HTMLElement>('[data-pane-tab="start:columns"]')!;
        const readout = () => c.querySelector('[data-slot="pagerReadout"]')?.textContent;
        expect([strip()[0], strip().includes("end"), columnsTab().textContent]).toEqual(["start:columns", true, "Columns 28 of 28"]);
        expect(readout()).toMatch(/ of 27$/);
        // Its view, open: its tab selected.
        await press(columnsTab());
        expect([columnsTab().getAttribute("aria-selected"), pane(c).hasAttribute("data-open")]).toEqual(["true", true]);
        const view = pane(c);
        const groups = [...view.querySelectorAll<HTMLElement>("[data-sheet-phone-group]")];
        const groupEye = (row: Element) => row.querySelector<HTMLElement>("[data-sheet-phone-eye]")!;
        expect(groups.map((row) => [groupEye(row).getAttribute("aria-label"), groupEye(row).getAttribute("role"), groupEye(row).getAttribute("aria-checked"), row.firstElementChild!.lastElementChild!.textContent]))
            .toEqual([
                ["Show Where", "checkbox", "true", "2 of 2"], ["Show Service", "checkbox", "true", "3 of 3"], ["Show Climate", "checkbox", "true", "14 of 14"],
                ["Show Power", "checkbox", "true", "4 of 4"], ["Show Water", "checkbox", "true", "3 of 3"],
            ]);
        // Every column listed — the climate bank's fourteen too — each eye a switch, the title's held.
        const columns = [...view.querySelectorAll<HTMLElement>("[data-sheet-phone-row]")];
        const title = view.querySelector<HTMLElement>('[data-sheet-phone-row="name"] [data-sheet-phone-eye]')!;
        expect([columns.length, title.getAttribute("role"), title.getAttribute("aria-checked"), title.getAttribute("aria-disabled"), title.getAttribute("aria-label")])
            .toEqual([28, "switch", "true", "true", "Station stays: the column a phone pins"]);
        expect(columns.every((row) => row.querySelector("[data-sheet-phone-eye]")!.getAttribute("role") === "switch")).toBe(true);
        // The climate bank hidden: the strip's tab and the pager count what shows.
        await press(groupEye(groups[2]!));
        const climate = view.querySelector<HTMLElement>("[data-sheet-phone-group][data-off]")!;
        expect([groupEye(climate).getAttribute("aria-label"), groupEye(climate).getAttribute("aria-checked"), climate.firstElementChild!.lastElementChild!.textContent])
            .toEqual(["Show Climate", "false", "hidden · 14"]);
        expect(columnsTab().textContent).toBe("Columns 14 of 28");
        expect(readout()).toMatch(/ of 13$/);
        // No slice: the rail is the hidden columns' chip alone, and the title's count is still the row's count of the stations.
        expect([toolbar(c).querySelector("[data-toolbar-item=\"record-slices\"]") !== null, toolbar(c).querySelector('[data-slot="titleText"]')!.textContent, toolbar(c).querySelector('[data-slot="titleCount"]')?.textContent])
            .toEqual([true, "Stations", "4"]);
        // A second press on its tab closes the view.
        await press(columnsTab());
        expect([columnsTab().getAttribute("aria-selected"), pane(c).hasAttribute("data-open")]).toEqual(["false", false]);
    } finally {
        restore();
    }
});
