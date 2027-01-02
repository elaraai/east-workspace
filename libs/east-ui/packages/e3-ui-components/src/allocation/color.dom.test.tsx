/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * Colour by on the board (east-workspace#2172), over the warehouse example's
 * own records on e3 (`color.test-utils.ts`): the shared check every builder
 * runs (`../shared/color/color-by.test-utils.ts`) over what each part draws — a
 * booking's card on its lane and across its bins, its chip in either table, a
 * request's card in the Library — and over a booking's row on a folded panel's
 * rail. In it:
 *
 * - an unsaved booking, one in conflict, the one selected, a request picked and
 *   one taken off the plan keep their own fill, their swatch alone showing the
 *   colour; a reservation keeps its dashed line; a lock's marks stand;
 * - a booking of a kind that lists no such colouring, one with no value, and
 *   one whose own function fails have none;
 * - with no colourings listed there is no control, no legend and no mark.
 *
 * And what is the Allocation's own: a request and its booking have one colour;
 * the panels' summaries go down one hue and share the strip; a resource, its
 * bar and the links are drawn as they were; a colour follows an edit, a
 * removal, a booking made here and its Undo; and over a record read a page at a
 * time, values and ends neither of which the app names are read off its indexes.
 */

import { describe, expect, test, vi } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { IntegerType, SortedMap, StringType, compareFor, encodeBeast2For, none, some, type ValueTypeOf } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import { getStore } from "@elaraai/east-ui-components/internal";
import { pointAt } from "@elaraai/east-ui-components/testing";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import * as opt from "@elaraai/e3-ui/examples/allocation/optimise";
import { act, e3Harness, settle, slot, width } from "../e3-web-mount.test-utils.js";
import { checkColorBy, colorControl, colorEntries, colorLegend, turnOn, type ColorByCheck, type ColoredItem } from "../shared/color/color-by.test-utils.js";
import { typeInInspector } from "../shared/func/optimise-cases.test-utils.js";
import { ITEM, PHONE, box, layOut, phone, shownOf } from "../shared/toolbar-layout.test-utils.js";
import { COLOR_DAY, COLOR_HOUR_KEY, colorIndexedWindows, colorPagedWindows, colorWarehouse, colorWindows, type ColorWarehouseOptions } from "./color.test-utils.js";
import { panelGripKey, type PanelGrip } from "./panels-drag.js";
import "./index.js";

const h = e3Harness({ "allocation/allocation": ex, "allocation/optimise": opt, "allocation/color": { colorIndexedWindows } }, { main: "data-allocation-main" });
const byString = compareFor(StringType);
type Booking = ValueTypeOf<typeof ex.warehouseDeliveries.type.value>;

// ── What the board draws ─────────────────────────────────────────────────────

/** An item of the board's; `null` where it draws none. */
type At = (c: HTMLElement, key: string) => HTMLElement | null;
/** A booking's card, on its lane or across its bins. */
const card: At = (c, key) => c.querySelector<HTMLElement>(`[data-allocation-card="${key}"]`);
/** A delivery window's card, across its bins, by its delivery's code. */
const windowOf: At = (c, code) => [...c.querySelectorAll<HTMLElement>("[data-allocation-card]")].find((one) => one.querySelector("[data-allocation-code]")!.textContent === code) ?? null;
/** A booking's chip in its lanes' table. */
const chip: At = (c, key) => c.querySelector<HTMLElement>(`[data-allocation-row="booking:${key}"] [data-allocation-chip="request"]`);
/** A Library card, by what it carries. */
const libraryCard = (c: HTMLElement, grip: PanelGrip) => slot(c, "start").querySelector<HTMLElement>(`[data-library-item=${JSON.stringify(panelGripKey(grip))}]`);
/** An order's card in the Library. */
const order: At = (c, request) => libraryCard(c, { type: "request", kind: "deliveries", request });
/** A panel, folded or open. */
const panel = (c: HTMLElement, of: string) => c.querySelector<HTMLElement>(`[data-allocation-panel-box="${of}"]`)!;
/** The rows on a folded panel's rail. */
const railRows = (c: HTMLElement, of: string) => [...panel(c, of).querySelectorAll<HTMLElement>("[data-allocation-rail-box]")];
const resource: At = (c, key) => c.querySelector<HTMLElement>(`[data-allocation-resource="${key}"]`);
/** The colour an item has, as the page paints it. */
const hueOf = (el: HTMLElement | null) => el!.style.getPropertyValue("--item-hue");
const markOf = (el: HTMLElement | null) => el!.getAttribute("data-item-color");
const lastLine = (el: HTMLElement | null) => el!.title.split("\n").at(-1);

async function press(node: Element | null | undefined) { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(); }
async function pressKey(node: HTMLElement, key: string) { await act(async () => { fireEvent.keyDown(node, { key }); }); await settle(); }
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")).getByRole("button", { name });
/** Opens a folded panel by its rail. */
const unfold = (c: HTMLElement, of: string) => press(panel(c, of).querySelector("button"));

// ── The boards ───────────────────────────────────────────────────────────────

/** A place held for no delivery yet: bay 1, 13:30 to 14:00. */
const RESERVED: Booking = {
    lane: "Bay 1", start: new Date("2027-05-11T13:30:00Z"), end: new Date("2027-05-11T14:00:00Z"), order: none, pallets: 0,
    shelves: new SortedMap([["S-A3", 0]], byString), lands: new SortedMap<string, Date>([], byString), note: none,
};
/** The deliveries as the colour tests have them: two with a note, and a place reserved. */
async function notes(): Promise<void> {
    const rows = new SortedMap([...await h.read(ex.warehouseDeliveries)], byString);
    for (const [key, note] of [["3102", some("Fragile")], ["3104", some("Tail lift")], ["3107", none]] as const) rows.set(key, { ...rows.get(key)!, note });
    rows.set("3900", RESERVED);
    await h.patch(ex.warehouseDeliveries, rows);
}

let boards = 0;
/** The warehouse's board, its choices and its drafts its own, wide enough for its panels side by side. */
async function open(options: ColorWarehouseOptions = {}): Promise<HTMLElement> {
    const { container } = await h.mount(colorWarehouse(options), { storageKey: `allocation-color-${boards++}` });
    await width(2600);
    await waitFor(() => expect(container.querySelector(options.layout === "table" ? "[data-allocation-row], [data-allocation-resource]" : "[data-allocation-card]")).not.toBeNull());
    return container;
}

/** Gives a table the height of all its rows, which draws only those in view. */
function tallTables(): void {
    const height = vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!.get!), rows = height.getMockImplementation()!;
    height.mockImplementation(function (this: HTMLElement) { return this.matches("[data-allocation-table] [data-virtual-rows]") ? 6000 : rows.call(this) as number; });
}

/** One of each of a booking's states: D-4471 unsaved; D-4493 changed here and by another planner; `select` selected. D-4480 is locked, and 3900 reserved, as they are stored. */
async function inEveryState(c: HTMLElement, at: At, select: string): Promise<void> {
    await typeInInspector(c, at(c, "3105"), "note", "Fragile");
    await typeInInspector(c, at(c, "3107"), "note", "Fragile");
    const rows = new SortedMap([...await h.read(ex.warehouseDeliveries)], byString);
    rows.set("3107", { ...rows.get("3107")!, note: some("Tail lift") });
    await h.patch(ex.warehouseDeliveries, rows);
    await press(at(c, select));
}

/** A delivery's entry of each colouring's legend, by its key; `undefined` where it has none. */
type Entries = Readonly<Record<string, string | undefined>>;
const GOODS = ["Ambient", "Chilled", "Frozen", "Bulk"], PALLETS = ["< 6", "6–12", "12–18", "18–24", "≥ 24"];
const BY_GOODS: Entries = { 3101: "Ambient", 3102: "Chilled", 3103: "Frozen", 3104: "Bulk", 3105: "Ambient", 3107: "Frozen", 3108: "Bulk", 3900: undefined, 5101: undefined };
const BY_BAY: Entries = { 3101: "Bay 1", 3102: "Bay 1", 3103: "Bay 1", 3104: "Bay 2", 3105: "Bay 2", 3107: "Bay 2", 3108: "Bay 3", 3900: "Bay 1", 5101: undefined };
const BY_NOTE: Entries = { 3101: "Unset", 3102: "Fragile", 3103: "Unset", 3104: "Tail lift", 3105: "Fragile", 3107: "Fragile", 3108: "Unset", 3900: "Unset", 5101: undefined };
const BY_PALLETS: Entries = { 3101: "12–18", 3102: "≥ 24", 3103: "18–24", 3104: "≥ 24", 3105: "6–12", 3107: "6–12", 3108: "18–24", 3900: "< 6", 5101: "12–18" };
const BY_SIZE: Entries = { 3101: undefined, 3102: "Over 20", 3103: "Over 12", 3104: "Over 20", 3105: undefined, 3107: undefined, 3108: "Over 12", 3900: undefined, 5101: undefined };

/** A colouring for the check: its legend, and the items it is asked of. */
const coloring = (key: string, legend: readonly string[], entries: Entries, at: At, keys: readonly string[], filled: readonly string[]): ColorByCheck["colorings"][number] =>
    ({ key, legend, items: keys.map((item): ColoredItem => ({ name: item, at: (c) => at(c, item), entry: entries[item], filled: filled.includes(item) })) });
/** Every colouring the board lists, over the bookings an item draws. */
const everyColoring = (at: At, keys: readonly string[], filled: readonly string[]): ColorByCheck["colorings"] => [
    coloring("goods", GOODS, BY_GOODS, at, keys, filled), coloring("bay", ["Bay 1", "Bay 2", "Bay 3"], BY_BAY, at, keys, filled),
    coloring("note", ["Fragile", "Tail lift", "Unset"], BY_NOTE, at, keys, filled), coloring("pallets", PALLETS, BY_PALLETS, at, keys, filled),
    coloring("size", ["Over 20", "Over 12"], BY_SIZE, at, keys, filled),
];

describe("the bookings", () => {
    test("a booking's card takes its colour — by values, by a number, by conditions and by a function that fails for some — in every state, and one of a kind without it none", async () => {
        const keys = ["3101", "3102", "3103", "3104", "3105", "3107", "3108", "3900", "5101"];
        await checkColorBy({
            draw: async (listed) => {
                await notes();
                const c = await open({ listed, open: ["bays", "lines"], locked: "3103" });
                await inEveryState(c, card, "3108");
                expect([["3103", "locked"], ["3105", "draft"], ["3107", "conflict"], ["3108", "selected"], ["3900", "reserved"]].filter(([key, state]) => !card(c, key!)!.hasAttribute(`data-${state}`)), "the states it is drawn in").toEqual([]);
                return c;
            },
            colorings: everyColoring(card, keys, ["3105", "3107", "3108"]),
        });
    });

    test("so does one across its bins, with how much is in each", () => checkColorBy({
        draw: async (listed) => {
            const { container } = await h.mount(colorWindows({ listed }), { storageKey: `allocation-color-${boards++}` });
            await waitFor(() => expect(container.querySelector("[data-allocation-card]")).not.toBeNull());
            await press(windowOf(container, "D-4477"));
            return container;
        },
        colorings: [
            { key: "warehouse", legend: ["North DC", "South DC", "Port DC", "Others"], items: [
                { name: "D-4459", at: (c) => windowOf(c, "D-4459"), entry: "North DC" }, { name: "D-4466", at: (c) => windowOf(c, "D-4466"), entry: "Port DC" },
                { name: "D-4477, selected", at: (c) => windowOf(c, "D-4477"), entry: "Others", filled: true },
            ] },
            { key: "tonnes", legend: ["< 50", "50–100", "100–150", "150–200", "≥ 200"], items: [
                { name: "D-4459", at: (c) => windowOf(c, "D-4459"), entry: "< 50" }, { name: "D-4466", at: (c) => windowOf(c, "D-4466"), entry: "≥ 200" },
                { name: "D-4477, selected", at: (c) => windowOf(c, "D-4477"), entry: "≥ 200", filled: true },
            ] },
        ],
    }));

    test("so does its chip in a table, selected and not; a reservation's place has none", async () => {
        const keys = ["3101", "3102", "3103", "3104", "3105", "3107", "3108"];
        tallTables();
        let board!: HTMLElement;
        await checkColorBy({
            draw: async (listed) => {
                await notes();
                board = await open({ listed, layout: "table", open: ["bays"], locked: "3103" });
                await inEveryState(board, chip, "3108");
                return board;
            },
            // A row selected is filled, not its chip.
            colorings: everyColoring(chip, keys, ["3105", "3107"]),
        });
        await turnOn(board, "bay");
        expect(board.querySelector('[data-allocation-row="booking:3900"] [data-item-color]')).toBeNull();
    });

    test("and its chip among what moves a shelf's stock, whose own row, amounts and meter stay as they are", async () => {
        tallTables();
        const moves = async (listed: boolean) => { const c = await open({ listed, layout: "table", open: ["shelves"] }); await press(c.querySelector('[data-allocation-resource="S-A2"] [data-allocation-caret]')); return c; };
        const chips = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>("[data-allocation-move] [data-allocation-chip=request]")];
        const plain = await moves(false), c = await moves(true), codes = chips(c).map((one) => one.textContent!.slice(0, 6));
        expect([codes.includes("D-4466"), codes.includes("U-7104"), chips(plain).length]).toEqual([true, true, codes.length]);
        await turnOn(c, "pallets");
        const at = (code: string) => chips(c)[codes.indexOf(code)]!;
        expect([markOf(at("D-4466")), lastLine(at("D-4466")), markOf(at("U-7104")), lastLine(at("U-7104"))]).toEqual(["step", "Pallets · 24", "step", "Pallets · 18"]);
        await turnOn(c, "goods");
        expect([markOf(at("D-4466")), at("D-4466").querySelector("[data-item-swatch]") !== null, lastLine(at("D-4466")), markOf(at("U-7104"))]).toEqual(["value", true, "Goods · Chilled", "unset"]);
        expect(c.querySelectorAll("[data-item-color]").length - chips(c).length).toBe(slot(c, "start").querySelectorAll("[data-item-color]").length);
    });
});

describe("the requests", () => {
    test("an order's card takes the colour its booking has, one picked, one whose booking is selected and one taken off the plan by its swatch alone", async () => {
        const REMOVED: At = (c) => libraryCard(c, { type: "removed", kind: "deliveries", booking: "3109" });
        const item = (name: string, entry: string | undefined, filled = false, at: At = order): ColoredItem => ({ name, at: (c) => at(c, name), entry, filled });
        await checkColorBy({
            draw: async (listed) => {
                await notes();
                const c = await open({ listed, open: ["bays"] });
                await press(card(c, "3109"));
                await pressKey(slot(c, "main"), "Delete");
                await press(order(c, "D-4512"));
                expect([REMOVED(c, "")!.getAttribute("data-look"), order(c, "D-4512")!.getAttribute("data-placed")]).toEqual(["dashed", ""]);
                return c;
            },
            colorings: [
                { key: "goods", legend: GOODS, items: [item("D-4511", "Ambient"), item("D-4512", "Chilled", true), item("D-4513", "Frozen"), item("D-4514", "Bulk"), item("D-4487", "Ambient", true, REMOVED)] },
                { key: "pallets", legend: PALLETS, items: [item("D-4511", "12–18"), item("D-4512", "18–24", true), item("D-4513", "6–12"), item("D-4514", "≥ 24"), item("D-4487", "12–18", true, REMOVED)] },
                { key: "size", legend: ["Over 20", "Over 12"], items: [item("D-4511", undefined), item("D-4512", "Over 12", true), item("D-4514", "Over 20"), item("D-4487", "Over 12", true, REMOVED)] },
                // A delivery's bay and its note are no order's.
                { key: "bay", legend: ["Bay 1", "Bay 2", "Bay 3"], items: [item("D-4511", undefined), item("D-4512", undefined), item("D-4487", undefined, false, REMOVED)] },
            ],
        });
    });

    test("an order booked from the Library keeps its colour on the board, unsaved, and Undo takes it back to its card", async () => {
        const c = await open({ open: ["bays"], initialColor: "goods" });
        const was = hueOf(order(c, "D-4513"));
        await press(order(c, "D-4513"));
        // The free half hour at 06:00 in bay 2.
        const free = c.querySelector(`[data-allocation-cell="Bay 2|${COLOR_DAY.getTime() + 6 * 3_600_000}"]`);
        await press(free);
        const made = await waitFor(() => { const found = [...c.querySelectorAll<HTMLElement>("[data-allocation-card][data-draft]")]; expect(found).toHaveLength(1); return found[0]!; });
        expect([hueOf(made), markOf(made), made.querySelector("[data-item-swatch]") !== null, lastLine(made)]).toEqual([was, "held", true, "Goods · Frozen"]);
        await press(history(c, editingMessages.undo()));
        expect([c.querySelector("[data-allocation-card][data-draft]"), hueOf(order(c, "D-4513"))]).toEqual([null, was]);
    });
});

describe("what goes with a selection", () => {
    test("a booking's row on a folded panel's rail takes its swatch alone; a resource's, the resource's own row, its bar and the links stay as they are", async () => {
        const drawn = async (listed: boolean) => { const c = await open({ listed, open: ["bays", "shelves"] }); await press(resource(c, "S-B1")); return c; };
        const plain = await drawn(false), c = await drawn(true);
        const rows = railRows(c, "lines");
        expect(rows).toHaveLength(2);
        // As it is drawn: but for what names an element, and the empty attribute React leaves of a style it took off.
        const html = (el: Element) => el.outerHTML.replace(/ (?:id|aria-controls|aria-describedby|data-ownedby)="[^"]*"| style=""/g, "");
        const links = (of: HTMLElement) => [...of.querySelectorAll("[data-allocation-links] path")].map((path) => [path.getAttribute("class"), path.getAttribute("data-draft"), path.getAttribute("style")]);
        await turnOn(c, "pallets");
        for (const row of rows) expect([markOf(row), row.querySelectorAll("[data-item-swatch][data-step]").length, lastLine(row)!.startsWith("Pallets · ")], row.textContent!).toEqual(["held", 1, true]);
        expect(html(resource(c, "S-B1")!)).toBe(html(resource(plain, "S-B1")!));
        expect(resource(c, "S-B1")!.querySelector("[data-item-color]")).toBeNull();
        expect(links(c)).toEqual(links(plain));
        // By a colouring a run has none of, its row is as it was.
        await turnOn(c, "bay");
        for (const row of railRows(c, "lines")) expect([markOf(row), row.querySelector("[data-item-swatch]")]).toEqual(["unset", null]);
        await turnOn(c, undefined);
        expect(railRows(c, "lines").map(html)).toEqual(railRows(plain, "lines").map(html));
        // Its bookings are joined to the other side: the shelf on a folded panel's rail is a resource's, and has none.
        await press(card(c, "3102"));
        await turnOn(c, "pallets");
        await press(panel(c, "shelves").querySelector('[data-dock-control] button, button[aria-expanded="true"]'));
        for (const row of railRows(c, "shelves")) expect([row.getAttribute("data-item-color"), row.querySelector("[data-item-swatch]")]).toEqual([null, null]);
    });

    test("a booking a resource's drag refuses keeps its warning, by its swatch alone, while the drag is out", async () => {
        const c = await open({ open: ["bays"], initialColor: "goods" });
        await press(within(slot(c, "start")).getAllByRole("tab").find((one) => one.textContent!.startsWith("Shelves")));
        const from = libraryCard(c, { type: "resource", slot: "shelves", resource: "S-A2" })!, into = card(c, "3104")!;
        await act(async () => { pointAt(from); fireEvent.pointerDown(from, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 0, clientY: 0 }); pointAt(into); fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 10, clientY: 10 }); });
        await waitFor(() => expect(card(c, "3104")!.hasAttribute("data-refuses")).toBe(true));
        expect([markOf(card(c, "3104")), card(c, "3104")!.querySelector("[data-item-swatch]") !== null, markOf(card(c, "3102"))]).toEqual(["held", true, "value"]);
        await act(async () => { fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse", clientX: 10, clientY: 10 }); });
        await settle();
        expect([card(c, "3104")!.hasAttribute("data-refuses"), markOf(card(c, "3104"))]).toEqual([false, "value"]);
    });
});

describe("a booking's colour", () => {
    test("by a number, a selection leaves every booking outside it on its own step, and marks it so; the one selected, or joined to the shelf selected, is not", async () => {
        const c = await open({ open: ["bays", "shelves"], initialColor: "pallets" }), keys = ["3102", "3104", "3105", "3106"];
        const fills = () => keys.map((key) => card(c, key)!.style.getPropertyValue("--item-fill"));
        const drawn = () => keys.map((key) => [key, markOf(card(c, key)), card(c, key)!.hasAttribute("data-dim")]);
        const own = fills();
        expect(drawn()).toEqual(keys.map((key) => [key, "step", false]));
        await press(card(c, "3105"));
        expect(drawn()).toEqual([["3102", "step", true], ["3104", "step", true], ["3105", "held", false], ["3106", "step", true]]);
        await press(resource(c, "S-A4"));
        expect(drawn()).toEqual([["3102", "step", true], ["3104", "step", true], ["3105", "step", true], ["3106", "step", false]]);
        expect(fills()).toEqual(own);
    });

    test("leaves its amount to stand beside either of its card's lines, after them both; with none on it is beside its code", async () => {
        const c = await open({ open: ["bays", "lines"] });
        // What it draws: not its colour's words, which it keeps out of sight for a screen reader.
        const said = (key: string) => [...card(c, key)!.children].filter((part) => !part.hasAttribute("hidden")).map((part) => part.textContent).join("");
        const run = said("5101");
        expect(said("3102")).toBe("D-446624 palS-A2");
        await turnOn(c, "goods");
        // A run has no goods: its card stays as it was.
        expect([said("3102"), said("5101")]).toEqual(["D-4466S-A224 pal", run]);
        await turnOn(c, undefined);
        expect(said("3102")).toBe("D-446624 palS-A2");
    });

    test("is the last line of its title, in words, its name to a screen reader left as it is", async () => {
        const c = await open({ open: ["bays", "lines"] }), before = card(c, "3102")!.title, name = card(c, "3102")!.getAttribute("aria-label");
        await turnOn(c, "goods");
        expect([card(c, "3102")!.title, card(c, "3102")!.getAttribute("aria-label"), card(c, "5101")!.title.includes("\n")]).toEqual([`${before}\nGoods · Chilled`, name, false]);
        await turnOn(c, "pallets");
        expect([lastLine(card(c, "3102")), lastLine(card(c, "5101")), lastLine(order(c, "D-4513"))]).toEqual(["Pallets · 24", "Pallets · 12", "Pallets · 9"]);
        await turnOn(c, "note");
        expect(lastLine(card(c, "3101"))).toBe("Note · Unset");
    });

    test("follows an edit in the Inspector, a removal and its Undo, and another planner's Save", async () => {
        await notes();
        const c = await open({ open: ["bays"], initialColor: "note" }), [fragile, lift] = [hueOf(card(c, "3102")), hueOf(card(c, "3104"))];
        expect([fragile === lift, markOf(card(c, "3101"))]).toEqual([false, "unset"]);
        await typeInInspector(c, card(c, "3101"), "note", "Tail lift");
        expect([hueOf(card(c, "3101")), markOf(card(c, "3101"))]).toEqual([lift, "held"]);
        // A note no delivery saved has is one of the Others until it is.
        await typeInInspector(c, card(c, "3101"), "note", "Two drivers");
        await waitFor(() => expect(colorEntries(c).map((entry) => entry.textContent)).toEqual(["Fragile", "Tail lift", "Others", "Unset"]));
        expect(lastLine(card(c, "3101"))).toBe("Note · Two drivers");
        await pressKey(slot(c, "main"), "Delete");
        expect(card(c, "3101")).toBeNull();
        for (const _ of [0, 1, 2]) await press(history(c, editingMessages.undo()));
        expect(markOf(card(c, "3101"))).toBe("unset");
        const rows = new SortedMap([...await h.read(ex.warehouseDeliveries)], byString);
        rows.set("3101", { ...rows.get("3101")!, note: some("Fragile") });
        await h.patch(ex.warehouseDeliveries, rows);
        await waitFor(() => expect([hueOf(card(c, "3101")), lastLine(card(c, "3101"))]).toEqual([fragile, "Note · Fragile"]));
    });
});

test("a run of the optimiser: what it adds has its request's colour, unsaved, its title saying the run first and the colour last; a colour alone marks nothing as changed", async () => {
    const c = await open({ open: ["bays", "lines"], initialColor: "goods", optimised: true });
    await waitFor(() => expect(c.querySelector<HTMLButtonElement>("[data-optimise-button]")?.disabled).toBe(false));
    const waiting = ["D-4511", "D-4512", "D-4513"], was = waiting.map((code) => hueOf(order(c, code)));
    await press(c.querySelector("[data-optimise-button]"));
    await waitFor(() => expect(card(c, "elara-1-D-4513")).not.toBeNull(), { timeout: 15_000 });
    await settle();
    const added = waiting.map((code) => card(c, `elara-1-${code}`));
    expect(added.map(hueOf)).toEqual(was);
    for (const one of added) expect([markOf(one), one!.querySelector("[data-item-swatch]") !== null, one!.title.split("\n")[0]!.includes("Elara"), lastLine(one)!.startsWith("Goods · ")]).toEqual(["held", true, true, true]);
    const marks = () => [...c.querySelectorAll("[data-allocation-card][data-op]")].map((one) => one.getAttribute("data-allocation-card"));
    const before = marks();
    await act(async () => { getStore().write(COLOR_HOUR_KEY, encodeBeast2For(IntegerType)(11n)); });
    await settle();
    await turnOn(c, "time");
    expect(marks()).toEqual(before);
});

test("a colour the page works out anew — no row changed — is on every booking at once, saved and unsaved", async () => {
    const c = await open({ open: ["bays"], initialColor: "time" });
    await typeInInspector(c, card(c, "3105"), "note", "Fragile");
    const said = () => ["3104", "3105", "3106", "3110"].map((key) => [lastLine(card(c, key)), markOf(card(c, key))]);
    expect(said()).toEqual([["Time · Early", "value"], ["Time · Late", "held"], ["Time · Late", "value"], ["Time · Late", "value"]]);
    await act(async () => { getStore().write(COLOR_HOUR_KEY, encodeBeast2For(IntegerType)(11n)); });
    await settle();
    expect(said()).toEqual([["Time · Early", "value"], ["Time · Early", "held"], ["Time · Late", "value"], ["Time · Early", "value"]]);
});

test("over a record read a page at a time, the legend and every booking take their values and their ends off its indexes", async () => {
    const { container: c } = await h.mount(colorPagedWindows, { storageKey: `allocation-color-${boards++}` });
    const entries = () => colorEntries(c).map((entry) => entry.textContent);
    const rows = [...(await h.read(colorIndexedWindows)).values()], tonnes = rows.map((row) => row.tonnes), [least, most] = [Math.min(...tonnes), Math.max(...tonnes)];
    await waitFor(() => expect(windowOf(c, "D-4459")).not.toBeNull());
    // Five equal steps from the fewest tonnes of any window to the most.
    const bound = (step: number) => least + (step * (most - least)) / 5;
    await waitFor(() => expect([entries().length, entries()[0]?.startsWith("< "), Number(entries()[0]?.slice(2)), Number(entries()[4]?.slice(2))]).toEqual([5, true, bound(1), bound(4)]));
    const [label, said] = lastLine(windowOf(c, "D-4459"))!.split(" · ");
    expect([markOf(windowOf(c, "D-4459")), label, Number(said)]).toEqual(["step", "Tonnes", rows.find((row) => row.delivery.type === "some" && row.delivery.value === "D-4459")!.tonnes]);
    await turnOn(c, "warehouse");
    // The first six its index holds, each with a colour, and the rest Others.
    const warehouses = [...new SortedMap(rows.map(({ warehouse }) => [warehouse, true] as [string, boolean]), byString).keys()];
    expect(warehouses.length).toBeGreaterThan(6);
    await waitFor(() => expect(entries()).toEqual([...warehouses.slice(0, 6), "Others"]));
    expect([markOf(windowOf(c, "D-4459")), lastLine(windowOf(c, "D-4459"))]).toEqual(["value", "Warehouse · W00"]);
});

describe("the strip, the summaries and a phone", () => {
    const stages = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-allocation-summary="bays"] [data-allocation-summary-bar]')][0]!.querySelectorAll<HTMLElement>("[data-bar-stage]");
    const colors = (c: HTMLElement) => new Map([...stages(c)].map((one) => [one.getAttribute("data-bar-stage")!, one.style.getPropertyValue("--bar-slice-bg")]));
    const keyOf = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>("[data-plan-bar-stage]")].map((one) => [one.textContent, one.querySelector<HTMLElement>("[style]")?.getAttribute("style")]);

    test("while a colour is on the loads by aisle go down one hue, in every panel and the legend, on the colours' own strip after them; None puts the app's colours back", async () => {
        const c = await open();
        await waitFor(() => expect(stages(c).length).toBeGreaterThan(0));
        const own = colors(c), ownKey = keyOf(c);
        expect([ownKey.map(([words]) => words), c.querySelectorAll("[data-plan-bar-legend]").length]).toEqual([["Aisle A", "Aisle B", "Aisle C"], 1]);
        await turnOn(c, "goods");
        const hued = colors(c);
        expect([hued.size, [...hued].filter(([key, color]) => color === own.get(key) && key !== "A")]).toEqual([own.size, []]);
        expect([keyOf(c).map(([words]) => words), colorEntries(c).map((one) => one.textContent)]).toEqual([["Aisle A", "Aisle B", "Aisle C"], GOODS]);
        const strips = [...slot(c, "footer").children].filter((one) => one.querySelector("[data-plan-bar-stage], [data-color-entry]") !== null || one.matches("[data-color-legend]"));
        expect([strips.length, strips[0]!.querySelector("[data-color-entry]")!.compareDocumentPosition(strips[0]!.querySelector("[data-plan-bar-stage]")!) & Node.DOCUMENT_POSITION_FOLLOWING]).toEqual([1, Node.DOCUMENT_POSITION_FOLLOWING]);
        // Each keeps its own: a goods' entry lit dims no aisle, and an aisle's no booking.
        fireEvent.pointerEnter(colorEntries(c)[0]!);
        expect([...stages(c)].some((one) => one.hasAttribute("data-dim"))).toBe(false);
        fireEvent.pointerLeave(colorEntries(c)[0]!);
        await turnOn(c, undefined);
        expect([colors(c), keyOf(c), colorLegend(c)]).toEqual([own, ownKey, null]);
    });

    test("its control stands straight after the filters; a phone has it, its cards coloured, and no strip of colours: the aisles' own stays", async () => {
        const c = await open({ initialColor: "goods", open: ["bays"] });
        const items = [...slot(c, "toolbar").querySelectorAll("[data-toolbar-item]")].map((one) => one.getAttribute("data-toolbar-item")!);
        const at = items.indexOf(colorControl(c)!.closest("[data-toolbar-item]")!.getAttribute("data-toolbar-item")!);
        expect([at >= 0, items.slice(0, at).every((key) => key.startsWith("record-"))]).toEqual([true, true]);
        // A phone's: the builder's frame, and the board that fills it.
        await layOut((el) => (el.matches("[data-builder-frame], [data-allocation-frame]") ? box(PHONE) : undefined), PHONE);
        expect([phone(c), colorLegend(c), keyOf(c).map(([words]) => words), colorControl(c) !== null]).toEqual([true, null, ["Aisle A", "Aisle B", "Aisle C"], true]);
        expect([markOf(card(c, "3102")), card(c, "3102")!.querySelector("[data-item-swatch]") !== null]).toEqual(["value", true]);
    });

    test("a phone with it says its day short, the steps still beside it; they go only where there is no room for them, and before Publish", async () => {
        const c = await open({ initialColor: "goods", open: ["bays"] });
        const wide: Readonly<Record<string, number>> = { 0: 220, 1: 140, 2: 60, 3: 40 };
        const nav = () => slot(c, "toolbar").querySelector<HTMLElement>('[data-toolbar-item="allocation.navigation"]')!;
        const seen: string[] = [];
        for (let row = 640; row >= 200; row -= 40) {
            await layOut((el) => el.matches("[data-builder-frame], [data-allocation-frame]") ? box(PHONE) : el.matches("[data-toolbar]") ? box(row)
                : !el.matches("[data-toolbar-item]") ? undefined : box(el === nav() ? wide[nav().dataset["toolbarForm"]!]! : ITEM), PHONE);
            const said = `${nav().querySelector("[data-time-label]")?.textContent ?? "View"}, ${nav().querySelectorAll('[aria-label="Previous day"], [aria-label="Next day"]').length} steps${shownOf(c).includes("allocation.publish") ? ", Publish" : ""}`;
            if (seen.at(-1) !== said) seen.push(said);
        }
        expect([phone(c), seen.slice(0, 3)]).toEqual([true, ["Tue, May 11, 2027, 2 steps, Publish", "May 11, 2 steps, Publish", "May 11, 0 steps, Publish"]]);
    });
});
