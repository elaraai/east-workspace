/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Studio.Builder>`, a tile beside a column (#1962, which the row-spanning
 * cells of #1868 became): a list beside a column of three, drawn as the page's
 * row of the two; its width's amount stepped as a draft, Undo/Redo, Save and
 * a remount on e3; a conflict when another session changes the same width;
 * the publish preview's change-list wording; and direct parity between
 * `e3-ui`'s East reading of the groups a placement sits in and
 * `east-ui-components`'s page tree.
 */

import { describe, test, expect } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { none, some, variant } from "@elaraai/east";
import { pageTree, type LayoutNode } from "@elaraai/east-ui-components/internal";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { Studio } from "@elaraai/e3-ui/internal";
import { act, conflictCards, reloadPage, settle } from "../e3-web-mount.test-utils.js";
import {
    click, commits, h, inspector, mountBuilder, openPage, openTab, pageAt, placed, press,
    readRecord, select, tile, withEntry, fixed, FULL, type Cell, type Key, type Size,
} from "./builder.test-utils.js";
import { studioEast } from "./studio-east.js";

const DESK: Key = { project: "ops", page: "g-desk" };

/** The desk: a list beside a column of three — a row of the list, at a px width, and the column. */
function deskCells(listWidth: Size = fixed(320n)): Cell[] {
    return Studio.across([
        placed("d-list", variant("component", "kpi_rail"), listWidth, FULL),
        Studio.down([
            placed("d-msgs", variant("component", "revenue_trend")),
            placed("d-resp", variant("component", "orders_by_week")),
            placed("d-bars", variant("component", "breakdown_bars")),
        ]),
    ]);
}

/** Seed the desk on e3, optionally with a published v1. */
async function seedDesk(draft: Cell[], live?: Cell[]) {
    const entry = pageAt(
        DESK,
        { title: "Support desk", cells: draft, filters: [] },
        live === undefined ? undefined : { version: 1n, page: { title: "Support desk", cells: live, filters: [] } },
    );
    await h.patch(ex.studioPages, withEntry(DESK, entry)(await readRecord()));
}

/** The open publish popover's change rows: `[verb + name, detail]`. */
function changeRows(): [string, string][] {
    return [...screen.getByRole("dialog").querySelectorAll("[data-publish-change]")].map((row) => [
        row.querySelector("span:first-of-type")?.nextElementSibling?.firstElementChild?.textContent ?? "",
        row.querySelector("span:first-of-type")?.nextElementSibling?.lastElementChild?.textContent ?? "",
    ]);
}

/** The selected placement's width's amount, as the Layout tab's field shows it. */
const widthAmount = (c: HTMLElement) => inspector(c).querySelector<HTMLInputElement>("[data-inspector-amount=width]")!;

/** A key pressed in the selected placement's width's amount. */
async function stepWidth(c: HTMLElement, key: "ArrowUp" | "ArrowDown") {
    await act(async () => { widthAmount(c).focus(); fireEvent.keyDown(widthAmount(c), { key }); });
    await settle();
}

describe("<Studio.Builder> — a tile beside a column (#1962)", () => {
    test("the list is drawn beside the column, in the row of the two; its width's amount steps a grid cell as a draft, Undo/Redo walk it, and Save + remount keep it", async () => {
        await seedDesk(deskCells());
        const baseCommits = await commits();
        const { container } = await mountBuilder();
        await openPage("g-desk");
        const row = container.querySelector<HTMLElement>('[data-snap-grid-group="across-d-list"]')!;
        const column = container.querySelector<HTMLElement>('[data-snap-grid-group="down-d-msgs"]')!;
        expect([row.getAttribute("data-direction"), column.getAttribute("data-direction")]).toEqual(["across", "down"]);
        await select(container, "d-list");
        await openTab(container, "Layout");
        expect([...inspector(container).querySelectorAll('[data-seg-strip="within"] button')].map((b) => b.textContent)).toEqual(["Row"]);
        expect(widthAmount(container).value).toBe("320 px");
        expect(inspector(container).querySelector("[data-inspector-note=width]")!.textContent).toBe("A screen too narrow for it takes it down");

        await stepWidth(container, "ArrowUp");
        expect(widthAmount(container).value).toBe("340 px");
        await stepWidth(container, "ArrowUp");
        expect(widthAmount(container).value).toBe("360 px");
        await press("Undo");
        expect(widthAmount(container).value).toBe("340 px");
        await press("Redo");
        expect(widthAmount(container).value).toBe("360 px");
        await press("Undo");

        await press("Save");
        expect(await commits()).toEqual(["patch", ...baseCommits]);
        const stored = (await readRecord()).get(DESK)!;
        expect(stored.draft.cells.find((c) => c.key === "d-list")!.width).toEqual(fixed(340n));

        // Remounting from e3 keeps the row, the column and the width.
        reloadPage();
        const again = await mountBuilder();
        await openPage("g-desk");
        expect(again.container.querySelector('[data-snap-grid-group="down-d-msgs"]')).not.toBeNull();
        await select(again.container, "d-list");
        await openTab(again.container, "Layout");
        expect(widthAmount(again.container).value).toBe("340 px");
    });

    test("another session changing the width of the same tile raises a conflict, and taking source resolves it", async () => {
        await seedDesk(deskCells());
        const { container } = await mountBuilder();
        await openPage("g-desk");
        await select(container, "d-list");
        await openTab(container, "Layout");
        await stepWidth(container, "ArrowUp");
        expect(widthAmount(container).value).toBe("340 px");

        // Another session saves the list at 400 px before our Save lands.
        const current = (await readRecord()).get(DESK)!;
        const theirs = {
            ...current,
            draft: {
                ...current.draft,
                cells: current.draft.cells.map((c) => (c.key === "d-list" ? { ...c, width: fixed(400n) } : c)),
            },
        };
        await h.race(ex.studioPages, () => click(screen.getByRole("button", { name: "Save" })), withEntry(DESK, theirs));
        expect(tile(container, "d-list").hasAttribute("data-conflict")).toBe(true);
        const [card, ...rest] = await conflictCards(container);
        expect(rest).toEqual([]);
        expect(card!.item).toBe("KPI rail");

        await act(async () => { fireEvent.click(card!.radio("source")); });
        await settle();
        expect(tile(container, "d-list").hasAttribute("data-conflict")).toBe(false);
        expect(widthAmount(container).value).toBe("400 px");
    });

    test("the publish popover says an added tile by the group it sits in and its sizes, a width changed as 'Resized <name>' with 'width 320 px → 340 px', and Preview draws the list and the column's three", async () => {
        // First publish (no live version): the list is added in row 1, at its sizes.
        await seedDesk(deskCells());
        await mountBuilder();
        await openPage("g-desk");
        await press("Publish…");
        expect(changeRows()[0]).toEqual(["Added KPI rail", "row 1 · 320 px × 100%"]);
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); });
        await settle();

        // Published at 320 px, drafted at 340 px: Resized KPI rail.
        await seedDesk(deskCells(fixed(340n)), deskCells());
        reloadPage();
        const second = await mountBuilder();
        await openPage("g-desk");
        await press("Publish…");
        expect(changeRows()).toEqual([["Resized KPI rail", "width 320 px → 340 px"]]);
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); });
        await settle();
        // The preview draws the page itself — in one column where, as here, there is no room to measure: the list first,
        // then the column's three, in reading order.
        await press("Preview");
        const preview = second.container.querySelector<HTMLElement>("[data-studio-publish]")!;
        expect([...preview.querySelectorAll("[data-snap-grid-cell]")].map((cell) => cell.getAttribute("data-snap-grid-cell"))).toEqual(["d-list", "d-msgs", "d-resp", "d-bars"]);
    });
});

describe("East / TypeScript parity: the groups a placement sits in (#1962)", () => {
    const east = studioEast();
    const sources = east.sourceNames([]);
    const tileCell = (key: string, parent?: string): Cell => ({
        key, parent: parent === undefined ? none : some(parent), width: FULL, height: variant("content", null), title: none, content: variant("component", "kpi_rail"),
    });
    const groupCell = (key: string, direction: "across" | "down", parent?: string): Cell => ({
        key, parent: parent === undefined ? none : some(parent), width: FULL, height: FULL, title: none, content: variant("group", variant(direction, null)),
    });
    /** The page tree's own reading: each node's groups, outermost first, the page's root column left out. */
    const ancestry = (tree: LayoutNode | null): Map<string, string[]> => {
        const found = new Map<string, string[]>();
        const walk = (node: LayoutNode, path: readonly string[]) => {
            found.set(node.key, [...path]);
            if ("children" in node) for (const child of node.children) walk(child, node.key === "" ? path : [...path, node.key]);
        };
        if (tree !== null) walk(tree, []);
        return found;
    };
    const toLayout = (cells: readonly Cell[]) => cells.map((cell) => ({
        key: cell.key,
        parent: cell.parent,
        width: cell.width,
        height: cell.height,
        direction: cell.content.type === "group" ? some(cell.content.value) : none,
        minWidth: none,
        minHeight: none,
    }));

    const cases: readonly { readonly name: string; readonly cells: readonly Cell[] }[] = [
        { name: "a flat column", cells: [tileCell("a"), tileCell("b")] },
        { name: "a row on the page", cells: [groupCell("r", "across"), tileCell("a", "r"), tileCell("b", "r"), tileCell("c")] },
        {
            name: "a tile beside a column",
            cells: [groupCell("r", "across"), tileCell("list", "r"), groupCell("col", "down", "r"), tileCell("x", "col"), tileCell("y", "col")],
        },
        { name: "a parent that names no placement", cells: [tileCell("a", "missing"), tileCell("b")] },
        { name: "a parent that names itself", cells: [groupCell("r", "across"), tileCell("a", "a"), tileCell("b", "r"), tileCell("c", "r")] },
    ];

    test("e3-ui inspectorSelection's within matches east-ui-components pageTree on every placement", () => {
        for (const tc of cases) {
            const ancestors = ancestry(pageTree(toLayout(tc.cells)));
            for (const cell of tc.cells) {
                const selected = east.inspectorSelection([], sources, [...tc.cells], some(cell.key));
                expect(selected.type, `${tc.name} / ${cell.key}`).toBe("some");
                if (selected.type !== "some") continue;
                expect(selected.value.layout.within.map((g) => g.key), `${tc.name} / ${cell.key}`).toEqual(ancestors.get(cell.key) ?? []);
            }
        }
    });
});
