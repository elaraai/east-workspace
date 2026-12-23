/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The SnapGrid's editing canvas (#990, #1962), rule by rule: the selection the
 * host holds, the page laid out on the px grid (L3), the handles and keys that
 * size a node (L15), the moves and drops that place one (L11 to L14), a dropped
 * card built by `create` and the veto, a group made by `edit.group` — or a drop
 * refused without it — the keyboard, and every gesture as one transaction of
 * the shared session — undone, redone, discarded and saved as one checked
 * batch. The builder's frame around it is `snap-grid-frame.dom.test.tsx`'s;
 * what a pane and a screen ask of it, `snap-grid-requests.dom.test.tsx`'s.
 */

import { describe, test, expect } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import { none, some, variant } from "@elaraai/east";
import { faIcons, loneGlyphs } from "../../testing/icons.js";
import { snapGridSlotRecipe } from "../../theme/slot-recipes/snapGrid.js";
import {
    BLOCKED, SEED_TILES, SEED_TREE, canvasTestSetup, fixedOf, labels, origins, shareOf, storedNode, storedTree,
    PAGE_FOOT, announced, boxOf, clickTile, drop, dragHandle, endZone, history, historyButton, hold, key, marks, mountSnapGrid, pageEl,
    selectedTile, tileEl, tilesDrawn,
} from "./snap-grid-editing.test-utils.js";

canvasTestSetup();

/** A share's percent; `NaN` for a size of another kind. */
const percentOf = (size: ReturnType<typeof shareOf>): number => (size.type === "share" ? size.value : Number.NaN);

describe("the selection", () => {
    test("a click selects the tile: the host's bound state holds it, and the tile wears its handles and its remove button", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        expect(selectedTile(c)).toBeNull();
        await clickTile(c, "trend");
        expect(selectedTile(c)).toBe("trend");
        expect(canvas.boundSelection()).toBe("trend");
        const handles = [...tileEl(c, "trend").querySelectorAll("[data-handle]")].map((h) => h.getAttribute("data-handle"));
        expect(handles).toEqual(["top-left", "top-right", "bottom-left", "both", "span", "height"]);
        expect(tileEl(c, "trend").querySelector("[data-snap-grid-remove]")!.getAttribute("aria-label")).toBe("Remove from page");
        // Its badge: its name and its sizes.
        expect(tileEl(c, "trend").querySelector("[data-snap-grid-badge]")!.textContent).toBe("Revenue trend · 60% × 100%");
        // The others wear none.
        expect(tileEl(c, "region").querySelector("[data-handle]")).toBeNull();
        expect(announced(c)).toBe("");
    }, 30_000);

    test("the host selects through the bound state, and the canvas draws its choice — a group too, with its outline, handles and badge but no bar", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await canvas.hostSelects("board");
        expect(selectedTile(c)).toBe("board");
        await canvas.hostSelects("charts");
        const group = c.querySelector<HTMLElement>('[data-snap-grid-group="charts"]')!;
        expect(group.hasAttribute("data-selected")).toBe(true);
        expect([...group.querySelectorAll("[data-handle]")]).toHaveLength(6);
        expect(group.querySelector("[data-snap-grid-badge]")!.textContent).toBe("Charts · 100% × 200 px");
        expect(group.querySelector("[data-snap-grid-tile-bar]")).toBeNull();
        await canvas.hostSelects(null);
        expect(selectedTile(c)).toBeNull();
    }, 30_000);

    test("Esc clears the selection, and so does a click on the empty canvas", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await clickTile(c, "trend");
        await key(c, { key: "Escape" }, "trend");
        expect(selectedTile(c)).toBeNull();
        expect(canvas.boundSelection()).toBeNull();
        expect(announced(c)).toBe("Selection cleared");
        await clickTile(c, "region");
        await clickTile(c, "region");
        const empty = c.querySelector<HTMLElement>("[data-snap-grid-canvas]")!;
        await act(async () => {
            fireEvent.pointerDown(empty, { clientX: 5, clientY: 5 });
            fireEvent.click(empty, { clientX: 5, clientY: 5 });
        });
        expect(selectedTile(c)).toBeNull();
    }, 30_000);

    test("without a bound state the canvas keeps its own selection", async () => {
        const canvas = await mountSnapGrid({ bound: false });
        const c = canvas.container;
        await clickTile(c, "region");
        expect(selectedTile(c)).toBe("region");
        expect(canvas.boundSelection()).toBeNull();
    }, 30_000);
});

describe("L3 — the page on the px grid", () => {
    test("every node stands at its box: shares of the page's 1000, fixed heights with their gap, the group's room shared out", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        expect(tilesDrawn(c)).toEqual(SEED_TILES);
        expect(boxOf(c, "kpi")).toEqual({ x: 0, y: 0, w: 1000, h: 120 });
        expect(boxOf(c, "charts")).toEqual({ x: 0, y: 120, w: 1000, h: 220 });
        expect(boxOf(c, "trend")).toEqual({ x: 0, y: 120, w: 600, h: 220 });
        expect(boxOf(c, "region")).toEqual({ x: 600, y: 120, w: 400, h: 220 });
        expect(boxOf(c, "board")).toEqual({ x: 0, y: 340, w: 1000, h: 180 });
        // The page's box, at its margin in the room: half the gap.
        const page = pageEl(c);
        expect([page.style.getPropertyValue("--snap-grid-w"), page.style.getPropertyValue("--snap-grid-h")]).toEqual(["1000px", "520px"]);
        expect([page.style.getPropertyValue("--snap-grid-ox"), page.style.getPropertyValue("--snap-grid-oy")]).toEqual(["10px", "10px"]);
        // The grid's cells behind it: its lines half a gap inside the page's box, where every tile's visible edge is, a
        // cell apart.
        expect(c.querySelector("[data-snap-grid-bands]")).not.toBeNull();
        const bands = snapGridSlotRecipe.base!.bands!;
        expect([bands.backgroundSize, bands.backgroundPosition]).toEqual(["20px 20px", "calc(var(--snap-grid-gap) / 2) calc(var(--snap-grid-gap) / 2)"]);
    }, 30_000);
});

describe("L15 — the handles and the keys", () => {
    test("[ and ] move a grid cell between a tile and the neighbour after it; the last of its row grows only into empty room", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await clickTile(c, "trend");
        await key(c, { key: "[" }, "trend");
        expect([boxOf(c, "trend").w, boxOf(c, "region").w]).toEqual([580, 420]);
        expect(announced(c)).toBe("Revenue trend, 58% wide, 100% high");
        await key(c, { key: "]" }, "trend");
        expect([boxOf(c, "trend").w, boxOf(c, "region").w]).toEqual([600, 400]);
        await clickTile(c, "region");
        await key(c, { key: "[" }, "region");
        expect(boxOf(c, "region").w).toBe(380);
        // The room it gave up is empty: ] takes it back, and one more takes nothing.
        await key(c, { key: "]" }, "region");
        await key(c, { key: "]" }, "region");
        expect(boxOf(c, "region").w).toBe(400);
        // Each change one transaction; a change that changes nothing, none.
        expect(labels(canvas)).toEqual(["Resize Revenue trend", "Resize Revenue trend", "Resize Breakdown bars", "Resize Breakdown bars"]);
        expect(origins(canvas)).toEqual(["resize", "resize", "resize", "resize"]);
        expect(canvas.writes()).toBe(0);
    }, 30_000);

    test("the right-edge handle snaps to the grid's cells and moves room to the neighbour, never under its least width", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await clickTile(c, "trend");
        await dragHandle(c, "trend", "span", { x: 207 });
        expect([boxOf(c, "trend").w, boxOf(c, "region").w]).toEqual([800, 200]);
        await clickTile(c, "trend");
        // Past the breakdown's least width: held at it, a cell and its gap.
        await dragHandle(c, "trend", "span", { x: 900 });
        expect([boxOf(c, "trend").w, boxOf(c, "region").w]).toEqual([960, 40]);
        expect(labels(canvas)).toEqual(["Resize Revenue trend", "Resize Revenue trend"]);
        expect(canvas.patches[0]!.draftChanges.map((d) => d.id).sort()).toEqual(["region", "trend"]);
    }, 30_000);

    test("the bottom-edge handle on a fixed height moves room between it and the fixed height after it, each kept fixed", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await clickTile(c, "kpi");
        await dragHandle(c, "kpi", "height", { y: 41 });
        expect([boxOf(c, "kpi").h, boxOf(c, "charts").h]).toEqual([160, 180]);
        await history(canvas, "Save");
        expect([storedNode(canvas, "kpi").height, storedNode(canvas, "charts").height]).toEqual([fixedOf(140), fixedOf(160)]);
    }, 30_000);

    test("a drag back to where it took the handle drafts nothing", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await clickTile(c, "trend");
        await dragHandle(c, "trend", "both", { x: 4, y: 6 });
        expect(canvas.patches).toHaveLength(0);
    }, 30_000);
});

describe("L11 to L14 — moves", () => {
    test("a tile dropped at the page's foot lands there; the group it leaves with one tile is gone, the tile in its place", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await drop(tileEl(c, "trend"), pageEl(c), PAGE_FOOT);
        expect(tilesDrawn(c)).toEqual(["kpi", "region", "board", "trend"]);
        expect(labels(canvas)).toEqual(["Move Revenue trend"]);
        expect(origins(canvas)).toEqual(["move"]);
        expect(marks(c)).toEqual({ region: "pending", trend: "pending" });
        await history(canvas, "Save");
        expect(storedTree(canvas)).toEqual(["kpi@", "region@", "board@", "trend@"]);
    }, 30_000);

    test("a tile dropped on the gap between two rows lands between them", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await drop(tileEl(c, "board"), pageEl(c), { x: 500, y: 121 });
        expect(tilesDrawn(c)).toEqual(["kpi", "board", "trend", "region"]);
    }, 30_000);

    test("resting beside a tile marks the side it lands on; the drop halves the tile's share with it", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        const page = pageEl(c);
        const letGo = await hold(tileEl(c, "kpi"), page, { x: 950, y: 230 });
        expect(page.getAttribute("data-snap-grid-drop")).toBe("join");
        expect(tileEl(c, "region").getAttribute("data-snap-grid-insert")).toBe("after");
        await letGo();
        expect(tilesDrawn(c)).toEqual(["trend", "region", "kpi", "board"]);
        expect([boxOf(c, "trend").w, boxOf(c, "region").w, boxOf(c, "kpi").w]).toEqual([600, 200, 200]);
        expect(c.querySelector("[data-snap-grid-insert]")).toBeNull();
        expect(page.hasAttribute("data-snap-grid-drop")).toBe(false);
    }, 30_000);

    test("a drop above or below a tile in a row makes a column of the two — a group built by edit.group — marked by the line across it", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        const page = pageEl(c);
        const letGo = await hold(tileEl(c, "board"), page, { x: 300, y: 320 });
        expect(page.getAttribute("data-snap-grid-drop")).toBe("stack");
        expect(page.style.getPropertyValue("--snap-grid-stack-top")).toBe("340px");
        await letGo();
        await history(canvas, "Save");
        expect(storedTree(canvas)).toEqual(["kpi@", "charts@", "group-1@charts", "trend@group-1", "board@group-1", "region@charts"]);
        expect(storedNode(canvas, "group-1").name).toBe("Column");
        expect(storedNode(canvas, "group-1").dir).toEqual(some(variant("down", null)));
    }, 30_000);

    test("without edit.group a drop that would make a group is refused where it rests (⊘), and nothing is drafted", async () => {
        const canvas = await mountSnapGrid({ groups: false });
        const c = canvas.container;
        const page = pageEl(c);
        const letGo = await hold(tileEl(c, "board"), page, { x: 300, y: 320 });
        expect(page.hasAttribute("data-drop-invalid")).toBe(true);
        await letGo();
        expect(canvas.patches).toHaveLength(0);
        // A drop that makes none lands.
        await drop(tileEl(c, "kpi"), pageEl(c), { x: 950, y: 230 });
        expect(labels(canvas)).toEqual(["Move KPI rail"]);
    }, 30_000);

    test("a drop beside itself is no move: it is refused where it rests (⊘), and nothing is drafted", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        const page = pageEl(c);
        const letGo = await hold(tileEl(c, "trend"), page, { x: 580, y: 230 });
        expect(page.hasAttribute("data-drop-invalid")).toBe(true);
        await letGo();
        expect(canvas.patches).toHaveLength(0);
    }, 30_000);
});

describe("the drop stages", () => {
    test("L11: an empty page's end zone takes a drop — a card resting on it is the drop's target, and a drop leaves no mark behind", async () => {
        const canvas = await mountSnapGrid({ seed: [] });
        const c = canvas.container;
        const zone = endZone(c);
        expect(zone).not.toBeNull();
        const letGo = await hold(canvas.getByTestId("card-orders"), zone);
        expect(zone.hasAttribute("data-drop-active")).toBe(true);
        expect(zone.hasAttribute("data-drop-invalid")).toBe(false);
        // Its words, none of them of rows: at rest, while dragging, and as the target — CSS shows the one that applies.
        // The two under a drag lead with Font Awesome's caret, never a written ▾ (#1263).
        expect([...zone.querySelectorAll("span")].map((s) => [s.textContent, faIcons(s, "caret-down").length, s.firstElementChild?.tagName.toLowerCase() ?? null])).toEqual([
            ["Drag from the library", 0, null],
            ["Drop here", 1, "svg"],
            ["Drop component here", 1, "svg"],
        ]);
        expect(loneGlyphs(zone)).toEqual([]);
        await letGo();
        expect(tilesDrawn(c)).toEqual(["orders-1"]);
        expect(c.querySelector("[data-snap-grid-insert]")).toBeNull();
        expect(c.querySelector("[data-snap-grid-drop]")).toBeNull();
        // The page holds a tile: the end zone is gone.
        expect(c.querySelector("[data-snap-grid-end]")).toBeNull();
    }, 30_000);

    test("L11: a page that holds a tile draws no end zone; resting at its foot marks the line across the page", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        expect(c.querySelector("[data-snap-grid-end]")).toBeNull();
        const page = pageEl(c);
        const letGo = await hold(tileEl(c, "trend"), page, PAGE_FOOT);
        expect(page.hasAttribute("data-drop-active")).toBe(true);
        expect(page.getAttribute("data-snap-grid-drop")).toBe("after");
        await letGo();
        expect(page.hasAttribute("data-snap-grid-drop")).toBe(false);
    }, 30_000);

    test("at the page's left edge the line stands at the page's own left", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        const page = pageEl(c);
        const letGo = await hold(tileEl(c, "board"), page, { x: 10, y: 60 });
        expect(page.getAttribute("data-snap-grid-drop")).toBe("join");
        expect(c.querySelector('[data-snap-grid-group=""]')!.getAttribute("data-snap-grid-insert")).toBe("before");
        await letGo();
        await history(canvas, "Save");
        // A row across the page: the board, then the column the page's roots were, each a group of its own now.
        expect(storedTree(canvas).slice(0, 4)).toEqual(["group-1@", "board@group-1", "group-2@group-1", "kpi@group-2"]);
    }, 30_000);
});

describe("a dropped card", () => {
    test("a card dropped at the page's foot becomes a tile — create's row, its height kept — and one Undo takes it back", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await drop(canvas.getByTestId("card-orders"), pageEl(c), PAGE_FOOT);
        expect(tilesDrawn(c)).toEqual([...SEED_TILES, "orders-1"]);
        expect(boxOf(c, "orders-1")).toEqual({ x: 0, y: 520, w: 1000, h: 140 });
        expect(labels(canvas)).toEqual(["Add orders"]);
        expect(origins(canvas)).toEqual(["drop"]);
        await history(canvas, "Undo");
        expect(tilesDrawn(c)).toEqual(SEED_TILES);
    }, 30_000);

    test("a card dropped beside a tile in a row halves its share — the only row the drop writes besides its own", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await drop(canvas.getByTestId("card-orders"), pageEl(c), { x: 950, y: 230 });
        expect(tilesDrawn(c)).toEqual(["kpi", "trend", "region", "orders-1", "board"]);
        expect([boxOf(c, "region").w, boxOf(c, "orders-1").w]).toEqual([200, 200]);
        expect(canvas.patches[0]!.draftChanges.map((d) => d.id).sort()).toEqual(["orders-1", "region"]);
    }, 30_000);

    test("canDrop refuses a destination before a draft — the ⊘ stage, and nothing is drafted", async () => {
        const canvas = await mountSnapGrid({ veto: true });
        const c = canvas.container;
        const letGo = await hold(canvas.getByTestId(`card-${BLOCKED}`), pageEl(c), PAGE_FOOT);
        expect(pageEl(c).hasAttribute("data-drop-invalid")).toBe(true);
        await letGo();
        expect(canvas.patches).toHaveLength(0);
        // Another card lands there.
        await drop(canvas.getByTestId("card-orders"), pageEl(c), PAGE_FOOT);
        expect(labels(canvas)).toEqual(["Add orders"]);
    }, 30_000);

    test("without create no card lands", async () => {
        const canvas = await mountSnapGrid({ creates: false });
        const c = canvas.container;
        await drop(canvas.getByTestId("card-orders"), pageEl(c), PAGE_FOOT);
        expect(canvas.patches).toHaveLength(0);
        expect(tilesDrawn(c)).toEqual(SEED_TILES);
    }, 30_000);
});

describe("the keyboard", () => {
    test("the arrows move the selection to the nearest tile that way, overlapping it across", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await clickTile(c, "trend");
        await key(c, { key: "ArrowRight" }, "trend");
        expect(selectedTile(c)).toBe("region");
        expect(announced(c)).toBe("Selected Breakdown bars");
        await key(c, { key: "ArrowUp" }, "region");
        expect(selectedTile(c)).toBe("kpi");
        // Down from the rail: the trend, whose middle is nearer the rail's.
        await key(c, { key: "ArrowDown" }, "kpi");
        expect(selectedTile(c)).toBe("trend");
        await key(c, { key: "ArrowDown" }, "trend");
        expect(selectedTile(c)).toBe("board");
        // Nothing to its left: it stays.
        await key(c, { key: "ArrowLeft" }, "board");
        expect(selectedTile(c)).toBe("board");
        expect(canvas.boundSelection()).toBe("board");
        expect(canvas.patches).toHaveLength(0);
    }, 30_000);

    test("Delete and Backspace remove the selected tile, and the remove button does too", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await clickTile(c, "region");
        await key(c, { key: "Delete" }, "region");
        expect(tilesDrawn(c)).toEqual(["kpi", "trend", "board"]);
        expect(selectedTile(c)).toBeNull();
        expect(announced(c)).toBe("Removed Breakdown bars");
        // The row it left with one tile is gone, the trend in its place at the row's sizes.
        expect(boxOf(c, "trend")).toEqual({ x: 0, y: 120, w: 1000, h: 220 });
        await clickTile(c, "trend");
        await key(c, { key: "Backspace" }, "trend");
        expect(tilesDrawn(c)).toEqual(["kpi", "board"]);
        await clickTile(c, "board");
        await act(async () => { fireEvent.click(tileEl(c, "board").querySelector("[data-snap-grid-remove]")!); });
        expect(tilesDrawn(c)).toEqual(["kpi"]);
        expect(labels(canvas)).toEqual(["Remove Breakdown bars", "Remove Revenue trend", "Remove Assignment board"]);
        expect(origins(canvas)).toEqual(["remove", "remove", "remove"]);
    }, 30_000);

    test("Enter on a tile selects and announces it, Alt+Arrows move it, active handles expose role=separator and labels, and placing selects and announces (#1963)", async () => {
        const canvas = await mountSnapGrid({ imperative: true });
        const c = canvas.container;
        // Enter on a focused tile selects it and announces selection (does not enter drag mode).
        await key(c, { key: "Enter" }, "trend");
        expect(selectedTile(c)).toBe("trend");
        expect(announced(c)).toBe("Selected Revenue trend");
        // Active resize handles expose role=separator, orientation and accessible labels; corner guides stay aria-hidden.
        const trend = tileEl(c, "trend");
        expect(trend.querySelector('[data-handle="span"]')?.getAttribute("role")).toBe("separator");
        expect(trend.querySelector('[data-handle="span"]')?.getAttribute("aria-orientation")).toBe("vertical");
        expect(trend.querySelector('[data-handle="span"]')?.getAttribute("aria-label")).toBe("Drag to change width");
        expect(trend.querySelector('[data-handle="span"]')?.getAttribute("aria-hidden")).toBeNull();
        expect(trend.querySelector('[data-handle="height"]')?.getAttribute("role")).toBe("separator");
        expect(trend.querySelector('[data-handle="height"]')?.getAttribute("aria-orientation")).toBe("horizontal");
        expect(trend.querySelector('[data-handle="height"]')?.getAttribute("aria-label")).toBe("Drag to change height");
        expect(trend.querySelector('[data-handle="both"]')?.getAttribute("role")).toBe("separator");
        expect(trend.querySelector('[data-handle="both"]')?.getAttribute("aria-label")).toBe("Drag to change width and height");
        expect(trend.querySelector('[data-handle="top-left"]')?.getAttribute("aria-hidden")).toBe("true");
        // Alt+Arrow moves the selected tile in the layout and announces the move.
        await key(c, { key: "ArrowRight", altKey: true }, "trend");
        expect(tilesDrawn(c)).toEqual(["kpi", "region", "trend", "board"]);
        expect(origins(canvas)).toEqual(["move"]);
        expect(announced(c)).toContain("Revenue trend");
        // Escape from inside the tile bar clears selection and announces it.
        const removeBtn = tileEl(c, "trend").querySelector<HTMLElement>("[data-snap-grid-remove]")!;
        removeBtn.focus();
        await act(async () => { fireEvent.keyDown(removeBtn, { key: "Escape" }); });
        expect(selectedTile(c)).toBeNull();
        expect(announced(c)).toBe("Selection cleared");
        // Keyboard/imperative placement adds the card, selects the new tile, and announces it.
        const placed = await canvas.placeCard({ library: "palette", key: "orders", label: "Orders" });
        expect(placed).toBe("orders-1");
        expect(selectedTile(c)).toBe("orders-1");
        expect(announced(c)).toBe("Added Orders");
        expect(tilesDrawn(c)).toContain("orders-1");
    }, 30_000);
});

describe("every gesture is one transaction", () => {
    test("Undo and Redo restore exactly — through the history item and the keys", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await drop(tileEl(c, "trend"), pageEl(c), PAGE_FOOT);
        await clickTile(c, "region");
        await key(c, { key: "[" }, "region");
        await drop(canvas.getByTestId("card-orders"), pageEl(c), { x: 500, y: 5 });
        expect(tilesDrawn(c)).toEqual(["orders-1", "kpi", "region", "board", "trend"]);
        await history(canvas, "Undo");
        expect(tilesDrawn(c)).toEqual(["kpi", "region", "board", "trend"]);
        await key(c, { key: "z", ctrlKey: true });
        expect(boxOf(c, "region").w).toBe(1000);
        await key(c, { key: "z", metaKey: true });
        expect(tilesDrawn(c)).toEqual(SEED_TILES);
        expect(marks(c)).toEqual({});
        expect(historyButton(canvas, "Undo").disabled).toBe(true);
        await key(c, { key: "z", ctrlKey: true, shiftKey: true });
        expect(tilesDrawn(c)).toEqual(["kpi", "region", "board", "trend"]);
        await key(c, { key: "y", ctrlKey: true });
        expect(boxOf(c, "region").w).toBe(980);
        await history(canvas, "Redo");
        expect(tilesDrawn(c)).toEqual(["orders-1", "kpi", "region", "board", "trend"]);
        expect(origins(canvas)).toEqual(["move", "resize", "drop", "undo", "undo", "undo", "redo", "redo", "redo"]);
        // Drafts, all of them: the source as it was.
        expect(canvas.writes()).toBe(0);
    }, 30_000);

    test("Discard returns to the source", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await drop(tileEl(c, "kpi"), pageEl(c), PAGE_FOOT);
        await clickTile(c, "trend");
        await key(c, { key: "Delete" }, "trend");
        expect(canvas.patches).toHaveLength(2);
        await history(canvas, "Discard");
        expect(tilesDrawn(c)).toEqual(SEED_TILES);
        expect(marks(c)).toEqual({});
        expect(historyButton(canvas, "Save").disabled).toBe(true);
        expect(canvas.writes()).toBe(0);
    }, 30_000);

    test("Save sends one checked batch — and the source holds the order and the groups the canvas shows", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await drop(tileEl(c, "board"), pageEl(c), { x: 500, y: 121 });
        await drop(canvas.getByTestId("card-orders"), pageEl(c), PAGE_FOOT);
        await clickTile(c, "trend");
        await key(c, { key: "[" }, "trend");
        const drawn = tilesDrawn(c);
        await history(canvas, "Save");
        expect(canvas.applies).toHaveLength(1);
        expect(canvas.writes()).toBe(1);
        // The source's order is the canvas's.
        expect(storedTree(canvas)).toEqual(["kpi@", "board@", "charts@", "trend@charts", "region@charts", "orders-1@"]);
        expect(percentOf(storedNode(canvas, "trend").width)).toBeCloseTo(58, 6);
        expect(storedNode(canvas, "orders-1").height).toEqual(fixedOf(120));
        await canvas.confirm();
        expect(tilesDrawn(c)).toEqual(drawn);
        expect(marks(c)).toEqual({});
        expect(historyButton(canvas, "Save").disabled).toBe(true);
    }, 30_000);

    test("the author's check marks the tile it refuses — and Save waits for it", async () => {
        const canvas = await mountSnapGrid({ ready: true });
        const c = canvas.container;
        await clickTile(c, "region");
        await key(c, { key: "[" }, "region");
        expect(marks(c)).toEqual({ region: "pending" });
        await key(c, { key: "[" }, "region");
        expect(marks(c)).toEqual({ region: "invalid" });
        expect(historyButton(canvas, "Save").disabled).toBe(true);
        await history(canvas, "Undo");
        expect(marks(c)).toEqual({ region: "pending" });
        expect(historyButton(canvas, "Save").disabled).toBe(false);
    }, 30_000);

    test("the source unchanged, the seed's tree stands", async () => {
        const canvas = await mountSnapGrid();
        expect(storedTree(canvas)).toEqual(SEED_TREE);
        expect(storedNode(canvas, "region").height).toEqual(shareOf(100));
        expect(storedNode(canvas, "trend").minHeight).toEqual(some(120n));
        expect(storedNode(canvas, "kpi").minHeight).toEqual(none);
    }, 30_000);
});
