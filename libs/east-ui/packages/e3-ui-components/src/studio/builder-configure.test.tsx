/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Studio.Builder>` rendered (#1000), its Configure tab (#1672): the palette's
 * visuals (BLD-1) and where a dropped one lands (BLD-2); the tab a selection
 * opens (EDT-1), and the canvas's and a visual's Edit and Duplicate; a text
 * block's form; a visual's kind, view, options, click and source, each one
 * gesture of the page's session, tinted until saved (EDT-8–EDT-10); its wells
 * — a field dropped on one, placed from the keyboard, moved, changed and taken
 * out (EDT-3–EDT-5), a field a well refuses (EDT-4), a pill's settings, open
 * in place under it (EDT-6, EDT-7, #1961), a field its source lacks (MOD-5) —
 * its own filter, written with the condition rows in place (ruled 19 November
 * 2026) and removed with its last condition (ruled 22 November 2026), the
 * Fields list, and the sections under the wells, each folding and saying what
 * is set while closed, kept as the author leaves them (#1961). The
 * record and the builders are `builder.test-utils.tsx`'s; the tab drawn from a
 * declaration alone (EDT-2) is `configure.test.tsx`'s.
 */

const { offers, openSlot, pick } = slotActions(act, settle);

import { describe, test, expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { East, NullType, none, some } from "@elaraai/east";
import { Reactive, State, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Studio, StudioKeyType } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { act, settle } from "../e3-web-mount.test-utils.js";
import { slotActions } from "../query/slots.test-utils.js";
import { condition } from "../query/visual/visual.test-utils.js";
import {
    components, PAGES, h, ASKED, withEntry, readRecord, commits, tile, palette, cardOf, inspector, openTabName, openTab, groupHeads, sizeOf,
    tilesDrawn, textIn, placed, share, FULL, CONTENT, select, press, dragOnto, dropCard, pageAt, type Key,
} from "./builder.test-utils.js";

describe("<Studio.Builder> — the Configure tab (#1672)", () => {
    const BOARD: Key = { project: "ops", page: "h-board" };
    const bars = Studio.visual.of("sales", Studio.visual.bar({ x: Studio.visual.group("region"), values: [Studio.visual.sum("revenue")] }));
    const note = Studio.visual.text("Figures are to last night.", "About these numbers");
    /** The Board, never published: a note over the sales as bars, the KPI rail beside them in a row. */
    const BOARD_PAGE = pageAt(BOARD, {
        title: "Board",
        cells: [
            placed("b-note", note),
            ...Studio.across([placed("b-sales", bars, share(66.67), FULL), placed("b-kpi", Studio.visual.component("kpi_rail"), share(33.33), FULL)], { height: CONTENT }),
        ],
        filters: [],
    });

    /**
     * The sizes the canvas names a Column, a KPI and a Text dropped at the page's foot by, in turn. The drop gives the Column
     * a fill, the height the page's tiles leave (L13); jsdom's canvas has no height, so they leave it none, and the canvas
     * lands it 240 px high, never at its least height (#1967). A KPI and a text block are their content's height (L13).
     */
    const DROPPED_SIZES: readonly (readonly [string, string])[] = [["100%", "240 px"], ["100%", "content"], ["100%", "content"]];

    /** A builder that lists two sources — the revenue by day first, then the sales — its surface holding the Board open. */
    const boardBuilder = {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const listed = $.let(components);
            const record = $.let(Record.bind(ex.studioPages, ["patch"]));
            const daily = $.let(Data.bind(ex.studioRevenueDaily));
            const sales = $.let(Data.bind(ex.studioSales));
            const asked = $.let(State.bind([StudioKeyType], ASKED, { project: "", page: "" }));
            const heard = $.const(East.function([StudioKeyType], NullType, ($2, key) => { $2(asked.write(key)); }));
            return Studio.Builder({
                pages: record, components: listed, project: "ops", page: BOARD, onOpen: heard,
                sources: {
                    daily: Studio.source(daily, { name: "Daily revenue", icon: "calendar-day" }),
                    sales: Studio.source(sales, { name: "Sales", icon: "receipt" }),
                },
            });
        }))),
    };

    /** Mount it over the record with the Board in it; the record's commits once it is. */
    async function mountBoard() {
        await h.patch(ex.studioPages, withEntry(BOARD, BOARD_PAGE)(PAGES));
        const was = await commits();
        return { ...(await h.mount(boardBuilder, { storageKey: "studio-builder" })), was };
    }
    /** The Board's placements as the record holds them. */
    async function boardCells() {
        const stored = (await readRecord()).get(BOARD)!;
        if (stored.kind.type !== "page") throw new Error("expected a page");
        return stored.draft.cells;
    }
    /** A visual's menu, on its tile. */
    const visualMenu = (c: HTMLElement, key: string) => within(tile(c, key)).getByRole("button", { name: "Visual menu" });
    /** A part of the open Configure tab. */
    const configurePart = (c: HTMLElement, name: string) => inspector(c).querySelector<HTMLElement>(`[data-configure="${name}"]`)!;
    /** A well of the selected visual, by the field of its kind it fills. */
    const well = (c: HTMLElement, field: string) => inspector(c).querySelector<HTMLElement>(`[data-well="${field}"]`)!;
    /** Where a well takes a drop. */
    const wellCell = (c: HTMLElement, field: string) => well(c, field).querySelector<HTMLElement>("[data-drag-cell]")!;
    /** A well's pills, by their names. */
    const pillNames = (c: HTMLElement, field: string) => [...well(c, field).querySelectorAll("[data-pill-name]")].map((el) => el.textContent);
    /** A well's pills' chips' words. */
    const chips = (c: HTMLElement, field: string) => [...well(c, field).querySelectorAll("[data-pill-chip]")].map((el) => el.textContent);
    /** A field's card in the Fields list. */
    const fieldCard = (c: HTMLElement, name: string) => within(configurePart(c, "fields")).getByText(name).closest<HTMLElement>("[data-draggable]")!;
    /** Press a button, as a pointer does. */
    const pressOn = async (button: Element) => {
        await act(async () => { fireEvent.click(button); });
        await settle();
    };
    /** Choose a source of the selected visual's picker. */
    async function chooseSource(c: HTMLElement, name: string) {
        await pressOn(configurePart(c, "source").querySelector("[data-configure-source]")!);
        await pressOn(screen.getByRole("option", { name: new RegExp(name) }));
    }

    test("BLD-1: with a source listed, the palette offers each kind an operator configures — the KPI, the seven charts, the three tables, the list and the deck — and the text block, in order, over the developers' components", async () => {
        const { container } = await mountBoard();
        expect(within(palette(container)).getByPlaceholderText("Search 18 components…")).toBeTruthy();
        expect(groupHeads(container, ["Visuals · you configure", "Built by developers"])).toEqual(["Visuals · you configure 14", "Built by developers 4"]);
        const visuals = [
            ["KPI", "gauge-high"], ["Column", "chart-column"], ["Bar", "chart-bar"], ["Line", "chart-line"], ["Area", "chart-area"],
            ["Combo", "chart-simple"], ["Scatter", "braille"], ["Pie", "chart-pie"], ["Records", "table-list"], ["Summary", "table"],
            ["Pivot", "table-cells"], ["List", "list"], ["Deck", "layer-group"], ["Text", "heading"],
        ] as const;
        // In the declarations' order, before the first developer's component.
        const cards = [...visuals.map(([name]) => cardOf(container, name)), cardOf(container, "KPI rail")];
        expect(cards.every((card, at) => at === 0 || (cards[at - 1]!.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)).toBe(true);
        expect(visuals.filter(([name, icon]) => cardOf(container, name).querySelector(`svg[data-icon="${icon}"]`) === null)).toEqual([]);
        expect(visuals.filter(([name]) => within(cardOf(container, name)).queryByRole("img", { name: "Logic fixed by the developer" }) !== null)).toEqual([]);
    });

    test("BLD-2: a visual dropped at the page's foot is placed there at the page's width — a chart 240 px high where its canvas has no height for it to fill, a KPI and a text block at their content's height — empty, over the source the page's visuals read most — not the first listed — and Save commits them", async () => {
        const { container, was } = await mountBoard();
        for (const name of ["Column", "KPI", "Text"]) await dropCard(container, name);
        const drawn = tilesDrawn(container);
        expect(drawn).toHaveLength(6);
        const dropped = drawn.slice(3).map((key) => key!);
        expect(dropped.map((key) => sizeOf(container, key))).toEqual(DROPPED_SIZES.map(([width, height]) => ({ width, height })));
        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        expect((await boardCells()).slice(4).map((cell) => [cell.key, cell.parent, cell.content])).toEqual([
            [dropped[0], none, Studio.visual.of("sales", Studio.visual.column({ x: Studio.visual.group(""), values: [] }))],
            [dropped[1], none, Studio.visual.of("sales", Studio.visual.kpi({ value: Studio.visual.count() }))],
            [dropped[2], none, Studio.visual.text("Write here what the page says.")],
        ]);
    });

    test("EDT-1: a visual or a text block selected opens the Configure tab, a component leaves the tab as it is; the canvas's Edit opens Configure, the pane expanded — a visual's on its frame, its menu a reader's (#1673)", async () => {
        const { container } = await mountBoard();
        await select(container, "b-sales");
        expect(openTabName(container)).toBe("Configure");
        await openTab(container, "Layout");
        await select(container, "b-kpi");
        expect(openTabName(container)).toBe("Layout");
        await select(container, "b-note");
        expect(openTabName(container)).toBe("Configure");

        // The canvas's Edit, on the selected tile's bar, the pane collapsed on Layout.
        await openTab(container, "Layout");
        await press("Collapse Inspector");
        await act(async () => { fireEvent.click(within(tile(container, "b-note")).getByRole("button", { name: "Edit" })); });
        await settle();
        expect(screen.getByRole("button", { name: "Collapse Inspector" })).toBeTruthy();
        expect(openTabName(container)).toBe("Configure");

        // A visual's menu is a reader's — Show rows and Export CSV, as on a page — and what the builder does to it stands on its
        // tile's frame: Edit first, then Link on the canvas, then Duplicate and Remove (#1673).
        await openTab(container, "Layout");
        await act(async () => { visualMenu(container, "b-sales").focus(); fireEvent.keyDown(visualMenu(container, "b-sales"), { key: "ArrowDown" }); });
        expect(within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Show rows", "Export CSV"]);
        await act(async () => { fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" }); });
        await select(container, "b-sales");
        const bar = [...tile(container, "b-sales").querySelectorAll("[data-snap-grid-tile-bar] button")].map((b) => b.getAttribute("aria-label"));
        expect([bar[0], bar.includes("Link on the canvas"), bar.slice(-2)]).toEqual(["Edit", true, ["Duplicate", "Remove from page"]]);
        await openTab(container, "Layout");
        await act(async () => { fireEvent.click(within(tile(container, "b-sales")).getByRole("button", { name: "Edit" })); });
        await settle();
        expect(tile(container, "b-sales").hasAttribute("data-selected")).toBe(true);
        expect(openTabName(container)).toBe("Configure");
    });

    test("a visual's frame's Duplicate is the canvas's copy: beside it in its row, at its sizes, selected, one gesture Undo takes back", async () => {
        const { container } = await mountBoard();
        await select(container, "b-sales");
        await act(async () => { fireEvent.click(within(tile(container, "b-sales")).getByRole("button", { name: "Duplicate" })); });
        await settle();
        expect(tilesDrawn(container)).toEqual(["b-note", "b-sales", "b-sales-1", "b-kpi"]);
        expect(tile(container, "b-sales-1").hasAttribute("data-selected")).toBe(true);
        expect(sizeOf(container, "b-sales-1")).toEqual(sizeOf(container, "b-sales"));
        await press("Undo");
        expect(tilesDrawn(container)).toEqual(["b-note", "b-sales", "b-kpi"]);
    });

    test("a text block's heading and body are a form over it — each one edit as the keyboard leaves it, never one a key: a draft drawn on the canvas at once, Undo taking it back, tinted until Save stores it (EDT-10)", async () => {
        const { container, was } = await mountBoard();
        await select(container, "b-note");
        const field = (name: string) => inspector(container).querySelector<HTMLElement>(`[data-field="${name}"]`)!;
        const heading = within(field("heading")).getByRole("textbox") as HTMLInputElement;
        expect(heading.value).toBe("About these numbers");
        await act(async () => { fireEvent.change(heading, { target: { value: "About the figures" } }); });
        await act(async () => { fireEvent.focusOut(heading); });
        await settle();
        expect(textIn(tile(container, "b-note"))).toEqual(["About the figures", "Figures are to last night."]);
        expect([field("heading").hasAttribute("data-dirty"), field("body").hasAttribute("data-dirty")]).toEqual([true, false]);

        const body = within(field("body")).getByRole("textbox") as HTMLTextAreaElement;
        expect(body.value).toBe("Figures are to last night.");
        await act(async () => { fireEvent.change(body, { target: { value: "Figures are to last night.\n\nAsk the desk for more." } }); });
        expect(textIn(tile(container, "b-note"))).toEqual(["About the figures", "Figures are to last night."]);
        await act(async () => { fireEvent.focusOut(body); });
        await settle();
        expect(textIn(tile(container, "b-note"))).toEqual(["About the figures", "Figures are to last night.", "Ask the desk for more."]);
        expect(field("body").hasAttribute("data-dirty")).toBe(true);

        await press("Undo");
        expect(textIn(tile(container, "b-note"))).toEqual(["About the figures", "Figures are to last night."]);
        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        expect((await boardCells())[0]!.content).toEqual(Studio.visual.text("Figures are to last night.", "About the figures"));
        await waitFor(() => expect(field("heading").hasAttribute("data-dirty")).toBe(false));
    });

    test("a visual's kind, view, options, click and source are each one gesture — drawn on the canvas at once, Undo taking it back, tinted until Save writes them in the page's one patch (EDT-8, EDT-9, EDT-10)", async () => {
        const { container, was } = await mountBoard();
        await select(container, "b-sales");
        const part = (name: string) => inspector(container).querySelector<HTMLElement>(`[data-configure="${name}"]`)!;
        /** The segments pressed in a part, by their names. */
        const pressed = (name: string) => [...part(name).querySelectorAll("[aria-pressed=true]")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
        /** The parts tinted as changed: a visual's own parts, then the options' fields. */
        const tinted = () => [
            ...[...inspector(container).querySelectorAll("[data-changed]")].map((el) => el.getAttribute("data-changed")),
            ...[...inspector(container).querySelectorAll("[data-dirty]")].map((el) => el.getAttribute("data-field")),
        ];
        const pressIn = async (name: string, button: string) => {
            await act(async () => { fireEvent.click(within(part(name)).getByRole("button", { name: button })); });
            await settle();
        };
        expect([...inspector(container).querySelectorAll("[data-configure]")].map((el) => el.getAttribute("data-configure")))
            .toEqual(["source", "view", "kind", "wells", "where", "options", "click", "follow", "fields"]);
        /** What a click does, as its select says it. */
        const click = () => part("click").querySelector("[data-configure-click]")!.textContent;
        expect(tinted()).toEqual([]);

        // Another kind of its view keeps every well that fits (EDT-8): the tile is still the revenue by region, and the
        // kind is all that changed.
        await pressIn("kind", "Column");
        expect([pressed("view"), pressed("kind")]).toEqual([["Chart"], ["Column"]]);
        // Under a group of icons, what the chosen one is for.
        expect([...inspector(container).querySelectorAll("[data-configure-hint]")].map((el) => el.textContent))
            .toEqual([
                "Switching view resets the wells.", "Column · categories or periods side by side",
                // Its own filter says what it narrows; the Follows field what following does, while the visual follows none (#1673).
                "Narrows this visual alone, before the page's filters.",
                "Pick a visual whose click selects: this one then shows what is selected there.",
            ]);
        expect(tile(container, "b-sales").querySelector("[data-studio-visual-name]")!.textContent).toBe("Revenue by region");
        expect(tinted()).toEqual(["kind"]);
        // Another view starts its kind empty; Undo brings the column back.
        await pressIn("view", "Table");
        // A table's three kinds say their names, so the group needs no hint.
        expect([pressed("view"), pressed("kind")]).toEqual([["Table"], ["Records"]]);
        // Every well and option of the new kind is changed: the saved bar held none of them.
        expect(tinted()).toEqual(["view", "kind", "columns", "sort", "descending"]);
        await press("Undo");
        expect([pressed("view"), pressed("kind")]).toEqual([["Chart"], ["Column"]]);

        // Its stack, among its declared words; what a click does; and the source, from those the surface lists.
        const stack = part("options").querySelector<HTMLElement>('[data-seg-strip="stack"]')!;
        expect([...stack.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Clustered", "Stacked", "Percent"]);
        await pressIn("options", "Stacked");
        // A chart filters the page by its click unless told otherwise.
        expect(click()).toBe("Filter this page");
        await pressOn(part("click").querySelector("[data-configure-click]")!);
        await pressOn(screen.getByRole("option", { name: "Select it" }));
        expect(click()).toBe("Select it");
        await act(async () => { fireEvent.click(part("source").querySelector("[data-configure-source]")!); });
        await settle();
        await act(async () => { fireEvent.click(screen.getByRole("option", { name: /Daily revenue/ })); });
        await settle();
        expect(part("source").querySelector("[data-configure-source]")!.textContent).toBe("Daily revenue");
        expect(tinted()).toEqual(["source", "kind", "click", "stack"]);

        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        const sales = (await boardCells()).find((cell) => cell.key === "b-sales")!;
        if (sales.content.type !== "visual") throw new Error("expected a visual");
        expect([sales.content.value.source, sales.content.value.view, sales.content.value.click.type]).toEqual([
            "daily", Studio.visual.column({ x: Studio.visual.group("region"), values: [Studio.visual.sum("revenue")], stack: "stacked" }), "select",
        ]);
        await waitFor(() => expect(tinted()).toEqual([]));
    });

    test("a visual's own filter is written with the condition rows in place — a field, then a value its source holds — one gesture, tinted until Save writes it; Undo takes it back and starts the rows afresh; Remove filter takes it off (ruled 19 November 2026)", async () => {
        const { container, was } = await mountBoard();
        await select(container, "b-sales");
        const rows = () => configurePart(container, "where").querySelector<HTMLElement>("[data-studio-filter-rows]")!;
        const lines = () => [...rows().querySelectorAll<HTMLElement>("[data-query-line=row]")].map((row) => row.textContent ?? "");
        const tinted = () => [...inspector(container).querySelectorAll("[data-changed]")].map((el) => el.getAttribute("data-changed"));
        const remove = () => inspector(container).querySelector<HTMLElement>("[data-configure-remove-filter]");
        // With no filter of its own: one row still to be written, nothing to remove.
        expect([lines().length, remove()]).toEqual([1, null]);
        // Its field, then one of the values the sales hold: the condition is the visual's at once.
        await openSlot(rows(), "field");
        await pick("region");
        await waitFor(() => expect(offers()).toContain("North"));
        await pick("North");
        expect([tinted(), lines()[0]!.includes("North"), remove() !== null]).toEqual([["where"], true, true]);
        // Undo takes it back, and the rows start afresh over no filter; Redo brings it again.
        await press("Undo");
        expect([tinted(), lines().length, lines()[0]!.includes("North"), remove()]).toEqual([[], 1, false, null]);
        await press("Redo");
        expect([tinted(), lines()[0]!.includes("North")]).toEqual([["where"], true]);
        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        const sales = (await boardCells()).find((cell) => cell.key === "b-sales")!;
        if (sales.content.type !== "visual") throw new Error("expected a visual");
        expect(sales.content.value.where).toEqual(some(condition(`.region == "North"`)));
        await waitFor(() => expect(tinted()).toEqual([]));
        // Remove filter: the filter off, one gesture, the rows empty again.
        await pressOn(remove()!);
        expect([tinted(), lines().length, lines()[0]!.includes("North"), remove()]).toEqual([["where"], 1, false, null]);
    });

    test("a visual's own filter's last condition removed in its rows removes the filter, as Remove filter does — the rows starting again with one empty row, as Remove filter leaves them — one gesture Undo takes back (ruled 22 November 2026)", async () => {
        const { container } = await mountBoard();
        await select(container, "b-sales");
        const rows = () => configurePart(container, "where").querySelector<HTMLElement>("[data-studio-filter-rows]")!;
        const lines = () => [...rows().querySelectorAll<HTMLElement>("[data-query-line=row]")].map((row) => row.textContent ?? "");
        const tinted = () => [...inspector(container).querySelectorAll("[data-changed]")].map((el) => el.getAttribute("data-changed"));
        const remove = () => inspector(container).querySelector<HTMLElement>("[data-configure-remove-filter]");
        await openSlot(rows(), "field");
        await pick("region");
        await waitFor(() => expect(offers()).toContain("North"));
        await pick("North");
        expect([tinted(), remove() !== null]).toEqual([["where"], true]);
        // Its only row's ×: no condition, so no filter — Remove filter goes with it, the visual as it was saved, and the rows
        // start again as a filter still to be written does: one empty row, as before the first was written (the manual
        // test of 23 Nov found none left).
        await pressOn(within(rows()).getByRole("button", { name: "Remove" }));
        expect([lines().length, lines()[0]!.includes("North"), remove(), tinted(), within(rows()).getByRole("button", { name: "Add condition" }).textContent])
            .toEqual([1, false, null, [], "Add condition"]);
        await press("Undo");
        expect([lines().length, lines()[0]!.includes("North"), remove() !== null]).toEqual([1, true, true]);
    });

    test("an operator places a column chart, picks a source, drops a date on its X axis and a number on its values — the canvas draws it, each a gesture Undo takes back, and Save writes one patch (EDT-3, EDT-5, MOD-6)", async () => {
        const { container, was } = await mountBoard();
        await dropCard(container, "Column");
        const key = tilesDrawn(container)[3]!;
        await select(container, key);
        await chooseSource(container, "Daily revenue");
        await dragOnto(fieldCard(container, "Day"), wellCell(container, "x"));
        await dragOnto(fieldCard(container, "Revenue"), wellCell(container, "values"));
        expect([pillNames(container, "x"), pillNames(container, "values")]).toEqual([["Day"], ["Revenue"]]);
        // A date on an axis is bucketed by month; a number in a value well, summed (MOD-6).
        expect([chips(container, "x"), chips(container, "values")]).toEqual([["Month"], ["Sum"]]);
        await waitFor(() => expect(tile(container, key).querySelector("[data-studio-visual-name]")?.textContent).toBe("Revenue by month"));

        await press("Undo");
        expect([pillNames(container, "x"), pillNames(container, "values")]).toEqual([["Day"], []]);
        await press("Redo");
        expect(pillNames(container, "values")).toEqual(["Revenue"]);
        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        expect((await boardCells()).find((cell) => cell.key === key)!.content).toEqual(Studio.visual.of("daily", Studio.visual.column({
            x: Studio.visual.group("day", { bucket: "month" }), values: [Studio.visual.sum("revenue")],
        })));
    });

    test("every drag has a keyboard path that makes the same edit: a well's slot adds a field from its chooser, a single well's pill's kind mark changes its field, ⌥↑ and ⌥↓ move a list well's pill, keeping the keyboard, and its × takes it out (EDT-3, EDT-5)", async () => {
        const { container, was } = await mountBoard();
        await select(container, "b-sales");
        // Values' slot: Channel — any field but a number counted by its values (MOD-6).
        await pressOn(well(container, "values").querySelector("[data-well-add]")!);
        await pressOn(screen.getByRole("option", { name: /Channel/ }));
        expect(pillNames(container, "values")).toEqual(["Revenue", "Different channels"]);
        const grip = (at: number) => well(container, "values").querySelectorAll<HTMLElement>("[data-pill-grip]")[at]!;
        expect(grip(1).getAttribute("aria-label")).toBe("Move Different channels");
        await act(async () => { grip(1).focus(); fireEvent.keyDown(grip(1), { key: "ArrowUp", altKey: true }); });
        await settle();
        expect(pillNames(container, "values")).toEqual(["Different channels", "Revenue"]);
        expect(document.activeElement).toBe(grip(0));
        await act(async () => { fireEvent.keyDown(grip(0), { key: "ArrowDown", altKey: true }); });
        await settle();
        expect(pillNames(container, "values")).toEqual(["Revenue", "Different channels"]);
        expect(document.activeElement).toBe(grip(1));
        // X's field, changed in place: Channel, highest first.
        await pressOn(within(well(container, "x")).getByRole("button", { name: "Change Region" }));
        await pressOn(screen.getByRole("option", { name: /Channel/ }));
        expect(pillNames(container, "x")).toEqual(["Channel"]);
        await pressOn(within(well(container, "values")).getByRole("button", { name: "Remove Different channels from Values" }));
        expect(pillNames(container, "values")).toEqual(["Revenue"]);
        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        const sales = (await boardCells()).find((cell) => cell.key === "b-sales")!;
        if (sales.content.type !== "visual") throw new Error("expected a visual");
        expect(sales.content.value.view).toEqual(Studio.visual.bar({ x: Studio.visual.group("channel", { sort: "high" }), values: [Studio.visual.sum("revenue")] }));
    });

    test("a well takes only the fields it accepts: a KPI's trend a date — its chooser offers another refused, saying why, and a drag of one over it is refused (EDT-4)", async () => {
        const { container } = await mountBoard();
        await select(container, "b-sales");
        await pressOn(within(configurePart(container, "view")).getByRole("button", { name: "KPI" }));
        expect([...inspector(container).querySelectorAll("[data-well]")].map((el) => el.getAttribute("data-well"))).toEqual(["value", "compare", "trend"]);
        await pressOn(well(container, "trend").querySelector("[data-well-add]")!);
        const region = screen.getByRole("option", { name: /Region/ });
        expect([region.getAttribute("aria-disabled"), region.textContent]).toEqual(["true", "RegionTrend cannot take Region"]);
        await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); });
        await settle();
        await dragOnto(fieldCard(container, "Region"), wellCell(container, "trend"), false);
        expect(wellCell(container, "trend").hasAttribute("data-drop-invalid")).toBe(true);
        expect(document.querySelector("[data-drag-caption]")?.textContent).toBe("Trend cannot take Region");
        await act(async () => { fireEvent.pointerUp(document, { clientX: 10, clientY: 10 }); });
        await settle();
        expect(pillNames(container, "trend")).toEqual([]);
    });

    test("a value pill's settings set its aggregate, its period, which way is better and its label; a group pill's its order — each open in place under its pill, no popover, one at a time (EDT-6, EDT-7, #1961)", async () => {
        const { container, was } = await mountBoard();
        await select(container, "b-sales");
        // A pill's name and what it is set to are one button, which opens its settings under it, in the pane.
        expect(within(well(container, "values")).getByRole("button", { name: "Edit Revenue" }).textContent).toBe("RevenueSum");
        await pressOn(well(container, "values").querySelector("[data-pill-chip]")!);
        const valueArea = document.querySelector<HTMLElement>("[data-pill-area=value]")!;
        expect([
            valueArea.previousElementSibling === well(container, "values").querySelector("[data-well-pill]"), valueArea.getAttribute("aria-label"),
            valueArea.querySelector("[data-pill-menu=value]") !== null, valueArea.hasAttribute("data-series-area"), document.querySelector("[data-slice-edit-body]"),
        ]).toEqual([true, "Revenue settings", true, false, null]);
        const menu = () => within(document.querySelector<HTMLElement>("[data-pill-menu=value]")!);
        const aggregates = () => [...menu().getByRole("radiogroup", { name: "Aggregate" }).querySelectorAll("button")]
            .map((b) => `${b.textContent?.trim()}${b.getAttribute("aria-checked") === "true" ? " (on)" : ""}`);
        expect(aggregates()).toEqual(["Sum (on)", "Mean", "Min", "Max", "Distinct", "Count", "Per another field…"]);
        await pressOn(menu().getByRole("radio", { name: "Mean" }));
        // An edit keeps the menu open.
        expect(aggregates()[1]).toBe("Mean (on)");
        await pressOn(menu().getByRole("button", { name: "Yr ago" }));
        await pressOn(menu().getByRole("button", { name: "Lower" }));
        expect([chips(container, "values"), [...well(container, "values").querySelectorAll("[data-pill-meta]")].map((el) => el.textContent)])
            .toEqual([["Mean"], ["year ago"]]);
        const label = within(document.querySelector<HTMLElement>("[data-pill-menu=value] [data-field=label]")!).getByRole("textbox");
        await act(async () => { fireEvent.change(label, { target: { value: "Takings" } }); });
        await act(async () => { fireEvent.focusOut(label); });
        await settle();
        expect(pillNames(container, "values")).toEqual(["Takings"]);

        // A group by a text field has no chip — only a date's bucket has one: its name opens its settings, under it, closing the value's.
        expect(chips(container, "x")).toEqual([]);
        await pressOn(within(well(container, "x")).getByRole("button", { name: "Edit Region" }));
        expect([[...document.querySelectorAll("[data-pill-area]")].map((el) => el.getAttribute("data-pill-area")), well(container, "x").contains(document.querySelector("[data-pill-menu=group]")),
            document.querySelector("[data-slice-edit-body]")]).toEqual([["group"], true, null]);
        const group = () => within(document.querySelector<HTMLElement>("[data-pill-menu=group]")!);
        // Its order is the shared form's choice of four: a radio group.
        expect((group().getAllByRole("radio") as HTMLInputElement[]).map((radio) => radio.checked)).toEqual([true, false, false, false]);
        await pressOn(group().getByRole("radio", { name: "A to Z" }));
        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        const sales = (await boardCells()).find((cell) => cell.key === "b-sales")!;
        if (sales.content.type !== "visual") throw new Error("expected a visual");
        expect(sales.content.value.view).toEqual(Studio.visual.bar({
            x: Studio.visual.group("region", { sort: "label" }),
            values: [Studio.visual.mean("revenue", { label: "Takings", period: "year_ago", better: "lower" })],
        }));
    });

    test("a value pill's menu sets how its numbers are shown: as its field's until it takes a format of its own — a currency's code under the choice, three letters — each one gesture, Save writing it", async () => {
        const { container, was } = await mountBoard();
        await select(container, "b-sales");
        await pressOn(well(container, "values").querySelector("[data-pill-chip]")!);
        const field = (name: string) => document.querySelector<HTMLElement>(`[data-pill-menu=value] [data-field="${name}"]`);
        const strip = () => field("format")!.querySelector<HTMLElement>('[data-seg-strip="format"]')!;
        const formats = () => [...strip().querySelectorAll("button")].map((b) => `${b.textContent}${b.getAttribute("aria-pressed") === "true" ? " (on)" : ""}`);
        const pick = (name: string) => pressOn(within(strip()).getByRole("button", { name }));
        // After which way is better, before its label; as its field's until it has one of its own, which its help line says.
        const order = [...document.querySelectorAll("[data-pill-menu=value] [data-field]")].map((el) => el.getAttribute("data-field"));
        expect(order).toEqual(["period", "goal", "better", "format", "label"]);
        expect(formats()).toEqual(["Auto (on)", "Number", "Percent", "Money"]);
        expect(field("format")!.textContent).toContain("Auto shows it as its field's format says.");
        await pick("Percent");
        expect([formats(), field("format.currency")]).toEqual([["Auto", "Number", "Percent (on)", "Money"], null]);

        // A currency: its code in a block under the choice — its field's, here none's.
        await pick("Money");
        const code = () => within(field("format.currency")!).getByRole("textbox", { name: "Currency code" }) as HTMLInputElement;
        expect([formats()[3], code().value]).toEqual(["Money (on)", "USD"]);
        // Typed in small letters, it is taken in capitals; what is no code is refused, the field saying why.
        await act(async () => { fireEvent.change(code(), { target: { value: "aud" } }); });
        await act(async () => { fireEvent.focusOut(code()); });
        await settle();
        expect(code().value).toBe("AUD");
        await act(async () => { fireEvent.change(code(), { target: { value: "dollars" } }); });
        await act(async () => { fireEvent.focusOut(code()); });
        await settle();
        expect(field("format.currency")!.textContent).toContain("A currency's code is three letters, as AUD");

        // Each a gesture Undo takes back: the code, then the choice of a currency.
        await press("Undo");
        expect(code().value).toBe("USD");
        await press("Redo");
        expect(code().value).toBe("AUD");
        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        const sales = (await boardCells()).find((cell) => cell.key === "b-sales")!;
        if (sales.content.type !== "visual") throw new Error("expected a visual");
        expect(sales.content.value.view).toEqual(Studio.visual.bar({
            x: Studio.visual.group("region"), values: [Studio.visual.sum("revenue", { format: { currency: { code: "AUD" } } })],
        }));

        // As its field's again: the value holds no format of its own.
        await pick("Auto");
        expect([formats()[0], field("format.currency")]).toEqual(["Auto (on)", null]);
        await press("Save");
        const back = (await boardCells()).find((cell) => cell.key === "b-sales")!;
        expect(back.content).toEqual(bars);
    });

    test("a chart's legend is an option of its kind: drawn where it names more than one series, or hidden; a pie's its values, its names or hidden — one gesture, Save writing it", async () => {
        const { container, was } = await mountBoard();
        await select(container, "b-sales");
        const options = () => configurePart(container, "options");
        const strip = (name: string) => options().querySelector<HTMLElement>(`[data-seg-strip="${name}"]`)!;
        const words = (name: string) => [...strip(name).querySelectorAll("button")].map((b) => `${b.textContent}${b.getAttribute("aria-pressed") === "true" ? " (on)" : ""}`);
        expect(words("legend")).toEqual(["Auto (on)", "Hidden"]);
        await pressOn(within(strip("legend")).getByRole("button", { name: "Hidden" }));
        expect(words("legend")).toEqual(["Auto", "Hidden (on)"]);
        // A pie keeps it hidden, and offers its names alone.
        await pressOn(within(configurePart(container, "kind")).getByRole("button", { name: "Pie" }));
        expect(words("legend")).toEqual(["Values", "Names", "Hidden (on)"]);
        await pressOn(within(strip("legend")).getByRole("button", { name: "Names" }));
        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        const sales = (await boardCells()).find((cell) => cell.key === "b-sales")!;
        if (sales.content.type !== "visual") throw new Error("expected a visual");
        expect(sales.content.value.view).toEqual(Studio.visual.pie({ slice: Studio.visual.group("region"), value: Studio.visual.sum("revenue"), legend: "names" }));
    });

    test("a source changed keeps the wells whose fields it has; a pill whose field it lacks is marked in its well, which says which, and so does the tile (EDT-9, MOD-5)", async () => {
        const { container } = await mountBoard();
        await select(container, "b-sales");
        await chooseSource(container, "Daily revenue");
        expect([well(container, "x").querySelector("[data-well-pill]")!.hasAttribute("data-missing"), well(container, "values").querySelector("[data-well-pill]")!.hasAttribute("data-missing")])
            .toEqual([true, false]);
        expect(well(container, "x").querySelector("[data-well-missing]")!.textContent).toBe("Daily revenue has no field region. Pick another or remove it.");
        // The tile says so in its missing-field state, the field's name as code, its meta `needs a field` (TIL-3).
        await waitFor(() => expect(tile(container, "b-sales").querySelector("[data-studio-visual=missing] code")?.textContent).toBe("region"));
        const state = tile(container, "b-sales").querySelector<HTMLElement>("[data-studio-visual=missing]")!;
        expect([state.textContent, tile(container, "b-sales").querySelector("[data-studio-visual-meta]")?.textContent])
            .toEqual(["Daily revenue has no field regionPick another field", "needs a field"]);
        // Clicking "Pick another field" opens the missing pill's field chooser popover (#1963).
        await act(async () => { fireEvent.click(within(state).getByRole("button", { name: "Pick another field" })); });
        await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
        expect(screen.getByRole("dialog").textContent).toContain("X axis");
    });

    test("the Fields list: its source's fields, what a visual groups by then numbers, each a well holds checked (EDT-3)", async () => {
        const { container } = await mountBoard();
        await select(container, "b-sales");
        const fields = configurePart(container, "fields");
        // Under its heading — its source's name, and how many it has — each group's fields in order.
        expect([fields.getAttribute("aria-label"), fields.querySelector(":scope > [data-fold] > button")!.textContent]).toEqual(["Sales fields", "Sales fields · 3"]);
        expect([...fields.querySelectorAll("ul")].map((list) => [list.getAttribute("aria-label"), ...[...list.querySelectorAll("[data-field-row]")].map((row) => row.textContent)]))
            .toEqual([["Dimensions", "Region", "Channel"], ["Numbers", "Revenue"]]);
        // Its search narrows them, by a field's label.
        await act(async () => { fireEvent.change(within(fields).getByRole("searchbox", { name: "Find a field" }), { target: { value: "chan" } }); });
        expect([...fields.querySelectorAll("[data-field-row]")].map((row) => row.textContent)).toEqual(["Channel"]);
        await act(async () => { fireEvent.change(within(fields).getByRole("searchbox", { name: "Find a field" }), { target: { value: "" } }); });
        expect(["Region", "Channel", "Revenue"].map((name) => fieldCard(container, name).hasAttribute("data-placed"))).toEqual([true, false, true]);
        expect(within(fieldCard(container, "Region")).getByRole("img", { name: "In use" })).toBeTruthy();
        expect(within(fieldCard(container, "Channel")).queryByRole("img", { name: "In use" })).toBeNull();
    });

    test("the sections under the wells fold: open as a visual is selected, Axes closed while it sets none; closed, each says what is set; kept as the author leaves them across selections (#1961)", async () => {
        const { container } = await mountBoard();
        await select(container, "b-sales");
        const section = (name: string) => inspector(container).querySelector<HTMLElement>(`[data-configure-section="${name}"]`)!;
        const head = (name: string) => section(name).querySelector<HTMLElement>(":scope > [data-fold] > button")!;
        /** Each folding section, in order: its name, whether open, and what its heading says. */
        const sections = () => [...inspector(container).querySelectorAll<HTMLElement>("[data-configure-section]")]
            .filter((el) => el.querySelector(":scope > [data-fold=heading]") !== null)
            .map((el) => [el.getAttribute("data-configure-section"), head(el.getAttribute("data-configure-section")!).getAttribute("aria-expanded"), head(el.getAttribute("data-configure-section")!).textContent]);
        // No label under a heading says what the heading says (#1961): the Filter's field is named by its heading alone.
        expect([configurePart(container, "where").getAttribute("aria-label"), [...configurePart(container, "where").querySelectorAll(":scope > span")].map((said) => said.textContent)])
            .toEqual(["Filter", ["Narrows this visual alone, before the page's filters."]]);
        // The top — source, view, kind and the wells — never folds.
        expect([section("kind").querySelector("[data-fold]"), inspector(container).querySelector("[data-well]")!.closest("[data-fold]")]).toEqual([null, null]);
        expect(sections()).toEqual([
            ["filter", "true", "Filter"], ["options", "true", "Display"], ["axes", "false", "Axes"], ["clicks", "true", "Clicks and links"], ["fields", "true", "Sales fields · 3"],
        ]);

        // Its own filter, its legend hidden and its click a selection: each heading, closed, says it.
        const rows = () => configurePart(container, "where").querySelector<HTMLElement>("[data-studio-filter-rows]")!;
        await openSlot(rows(), "field");
        await pick("region");
        await waitFor(() => expect(offers()).toContain("North"));
        await pick("North");
        await pressOn(within(configurePart(container, "options").querySelector<HTMLElement>('[data-seg-strip="legend"]')!).getByRole("button", { name: "Hidden" }));
        await pressOn(configurePart(container, "click").querySelector("[data-configure-click]")!);
        await pressOn(screen.getByRole("option", { name: "Select it" }));
        for (const name of ["filter", "options", "clicks", "fields"]) await pressOn(head(name));
        expect(sections()).toEqual([
            ["filter", "false", "Filter · region is North"], ["options", "false", "Display · legend hidden"], ["axes", "false", "Axes"],
            ["clicks", "false", "Clicks and links · selects"], ["fields", "false", "Sales fields · 3"],
        ]);
        // Closed, a section draws nothing under its heading.
        expect([configurePart(container, "where"), configurePart(container, "options"), configurePart(container, "click"), configurePart(container, "fields").querySelector("[data-fold-body]")])
            .toEqual([null, null, null, null]);

        // Filter and Fields opened again, Axes opened: another visual selected finds them as left, and so does this one again.
        await pressOn(head("filter"));
        await pressOn(head("fields"));
        await pressOn(head("axes"));
        const left = [["filter", "true"], ["options", "false"], ["axes", "true"], ["clicks", "false"], ["fields", "true"]];
        expect(sections().map(([name, open]) => [name, open])).toEqual(left);
        await dropCard(container, "Column");
        await select(container, tilesDrawn(container)[3]!);
        expect(sections().map(([name, open]) => [name, open])).toEqual(left);
        await select(container, "b-note");
        await select(container, "b-sales");
        expect(sections().map(([name, open]) => [name, open])).toEqual(left);
    });

    test("keyboard placement from the palette selects the new tile, picking a single well focuses its pill, and Esc on Per returns focus to Per another field (#1963)", async () => {
        const { container } = await mountBoard();
        const columnCard = cardOf(container, "Column");
        await act(async () => {
            columnCard.focus();
            fireEvent.keyDown(columnCard, { key: "Enter" });
        });
        await settle();
        const drawn = tilesDrawn(container);
        expect(drawn).toHaveLength(4);
        const added = drawn[3]!;
        expect(tile(container, added).hasAttribute("data-selected")).toBe(true);
        // Picking a field for the empty single well (X axis) moves focus onto the newly placed pill.
        const xAdd = within(well(container, "x")).getByRole("button", { name: /Add a field/ });
        await pressOn(xAdd);
        await pressOn(screen.getByRole("option", { name: /Region/ }));
        await act(async () => { await new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); }); });
        expect(well(container, "x").contains(document.activeElement)).toBe(true);
        // Opening "Per another field…" on a numeric value pill and pressing Esc restores focus to "Per another field…".
        await select(container, "b-sales");
        const revPill = within(well(container, "values")).getByRole("button", { name: "Edit Revenue" });
        await pressOn(revPill);
        const perBtn = screen.getByRole("radio", { name: "Per another field…" });
        await pressOn(perBtn);
        expect(screen.getByRole("searchbox", { name: "Find a field" })).toBeTruthy();
        await act(async () => {
            fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
            await new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); });
        });
        await settle();
        expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Per another field…" }));
    });
});
