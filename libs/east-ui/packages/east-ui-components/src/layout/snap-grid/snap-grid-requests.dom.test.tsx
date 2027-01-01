/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * What a host asks of the SnapGrid's editing canvas. A pane beside it (#996,
 * #1962): the sizes, kinds, directions and equal shares it asks for through the
 * bound selection, each one gesture by the canvas's own rules, the rows the
 * author hears the canvas draw, and the history shortcuts from a pane. What a tile shows and its copies (#1672): a
 * field of its entry a pane sets, and a duplicate — asked by a pane or from
 * the selected tile's own toolbar, under its badge — and an entry the host
 * built, added after a tile (#1673). An Apply a screen asks for (#998):
 * answered under the id asked — at once with no drafts, once the source
 * confirms them, or refused in the canvas's words.
 */

import { describe, test, expect, vi } from "vitest";
import { act, cleanup, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { faLink } from "@fortawesome/free-solid-svg-icons";
import { ArrayType, East, IntegerType, OptionType, StringType, StructType, encodeBeast2For, none, some, variant } from "@elaraai/east";
import { Editing, SnapGrid, Text, UIComponentType } from "@elaraai/east-ui/internal";
import { Rule, adds } from "../../editing/functions.test-utils.js";
import { getRegisteredPlatformImplementations } from "../../platform/registry.js";
import { initializeStore } from "../../platform/state-runtime.js";
import { resetKept } from "../../platform/kept.js";
import { UIStore } from "../../platform/state-store.js";
import { faIcons } from "../../testing/icons.js";
import {
    SEED, SEED_TILES, Tile, canvasTestSetup, fixedOf, labels, origins, shareOf, storedNode, storedTree, tileOf, type TileValue,
    PAGE_FOOT, announced, boxOf, clickTile, drop, history, historyButton, hostWrites, key, marks,
    mountSnapGrid, pageEl, selectedTile, tileEl, tilesDrawn,
} from "./snap-grid-editing.test-utils.js";
import type { SnapGridEditorValue } from "./index.js";
import { useSnapGridEditing } from "./use-snap-grid-editing.js";

canvasTestSetup();

/** A tile's width as drawn, its gap in it. */
const widthOf = (c: HTMLElement, key: string): number => boxOf(c, key).w;
/** A size in a word: `60%`, `120px`, `content`, `fill`. */
const word = (size: TileValue["width"]): string =>
    size.type === "share" ? `${Math.round(size.value)}%` : size.type === "fixed" ? `${size.value}px` : size.type;
/** The rows as the author hears them: each tile's key and width. */
const widths = (rows: readonly TileValue[]) => rows.filter((t) => t.dir.type === "none").map((t) => `${t.id}:${word(t.width)}`);

describe("a pane beside the canvas (#996, #1962)", () => {
    test("a share asked for is one resize — the group's other shares scaled so its total stands — and the request is written back none", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await canvas.hostAsks({ key: "trend", change: variant("width", shareOf(70)) });
        expect([widthOf(c, "trend"), widthOf(c, "region")]).toEqual([700, 300]);
        expect(canvas.boundRequest()).toBeNull();
        // Its own size asks nothing.
        await canvas.hostAsks({ key: "trend", change: variant("width", shareOf(70)) });
        expect(labels(canvas)).toEqual(["Resize Revenue trend"]);
        expect(origins(canvas)).toEqual(["resize"]);
        // An undoable gesture of the session.
        await history(canvas, "Undo");
        expect(widthOf(c, "trend")).toBe(600);
        expect(canvas.writes()).toBe(0);
    }, 30_000);

    test("a size of another kind is that kind at the amount asked; a kind asked for keeps what the size measures", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await canvas.hostAsks({ key: "board", change: variant("height", fixedOf(200)) });
        expect(boxOf(c, "board").h).toBe(220);
        // The breakdown's 400 px box is 380 px it shows: fixed, it keeps them.
        await canvas.hostAsks({ key: "region", change: variant("widthAs", variant("fixed", null)) });
        expect(widthOf(c, "region")).toBe(400);
        await canvas.hostAsks({ key: "kpi", change: variant("heightAs", variant("share", null)) });
        expect(origins(canvas)).toEqual(["resize", "resize", "resize"]);
        await history(canvas, "Save");
        expect([storedNode(canvas, "board").height, storedNode(canvas, "region").width, storedNode(canvas, "kpi").height.type])
            .toEqual([fixedOf(200), fixedOf(380), "share"]);
    }, 30_000);

    test("a fill asked for takes the room left — along its row what the shares leave it, which a share set beside it changes — holds no amount, and is saved a fill", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await canvas.hostAsks({ key: "region", change: variant("widthAs", variant("fill", null)) });
        // The breakdown takes what the trend's 60% leaves: drawn as it was.
        expect([widthOf(c, "trend"), widthOf(c, "region")]).toEqual([600, 400]);
        expect(canvas.boundRequest()).toBeNull();
        // Its own kind asks nothing.
        await canvas.hostAsks({ key: "region", change: variant("widthAs", variant("fill", null)) });
        expect([labels(canvas), origins(canvas)]).toEqual([["Resize Breakdown bars"], ["resize"]]);
        // A share set beside it: the fill gives the room, where another share would be scaled.
        await canvas.hostAsks({ key: "trend", change: variant("width", shareOf(30)) });
        expect([widthOf(c, "trend"), widthOf(c, "region")]).toEqual([300, 700]);
        // Selected, it says its kind over its top edge: a fill has no amount.
        await clickTile(c, "region");
        expect(tileEl(c, "region").querySelector("[data-snap-grid-badge]")!.textContent).toBe("Breakdown bars · fill × 100%");
        // Down the page, and asked for as a size: the kind alone.
        await canvas.hostAsks({ key: "board", change: variant("heightAs", variant("fill", null)) });
        await canvas.hostAsks({ key: "kpi", change: variant("width", variant("fill", null)) });
        expect(origins(canvas)).toEqual(["resize", "resize", "resize", "resize"]);
        await history(canvas, "Save");
        expect([storedNode(canvas, "region").width, storedNode(canvas, "trend").width, storedNode(canvas, "board").height, storedNode(canvas, "kpi").width].map(word))
            .toEqual(["fill", "30%", "fill", "fill"]);
    }, 30_000);

    test("a direction asked of a group turns it, one gesture of edit.group's row; without edit.group it is refused, and written back none", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await canvas.hostAsks({ key: "charts", change: variant("direction", variant("down", null)) });
        expect(c.querySelector('[data-snap-grid-group="charts"]')!.getAttribute("data-direction")).toBe("down");
        // Down, each above the other at the left; a share of the column's width still its own.
        expect([boxOf(c, "trend").x, boxOf(c, "region").x, widthOf(c, "trend"), widthOf(c, "region")]).toEqual([0, 0, 600, 400]);
        expect(boxOf(c, "region").y).toBeGreaterThan(boxOf(c, "trend").y);
        expect([labels(canvas), origins(canvas)]).toEqual([["Turn Charts"], ["typed"]]);
        await history(canvas, "Save");
        expect([storedNode(canvas, "charts").dir, storedNode(canvas, "charts").name]).toEqual([some(variant("down", null)), "Column"]);
        cleanup();
        initializeStore(new UIStore());
        window.sessionStorage.clear();
        resetKept();
        const plain = await mountSnapGrid({ groups: false });
        await plain.hostAsks({ key: "charts", change: variant("direction", variant("down", null)) });
        expect([plain.patches.length, plain.boundRequest()]).toEqual([0, null]);
    }, 30_000);

    test("equal shares asked of a group share its room out evenly", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await canvas.hostAsks({ key: "charts", change: variant("equal", null) });
        expect([widthOf(c, "trend"), widthOf(c, "region")]).toEqual([500, 500]);
        expect(labels(canvas)).toEqual(["Resize Charts"]);
    }, 30_000);

    test("a reload keeps the drafts in this tab: the tile resized is drawn as it was, still to save, and Save saves it", async () => {
        const canvas = await mountSnapGrid({ drafted: true });
        await clickTile(canvas.container, "trend");
        await key(canvas.container, { key: "[" }, "trend");
        expect(widths(canvas.heard()!)).toEqual(["kpi:100%", "trend:58%", "region:42%", "board:100%"]);
        // A reload: the page and its UI store go; the tab's storage stays.
        cleanup();
        initializeStore(new UIStore());
        resetKept();
        const again = await mountSnapGrid({ drafted: true });
        await waitFor(() => expect(widths(again.heard()!)).toEqual(["kpi:100%", "trend:58%", "region:42%", "board:100%"]));
        await history(again, "Save");
        expect(word(storedNode(again, "trend").width)).toBe("58%");
    }, 30_000);

    test("a request for a node the canvas does not hold changes nothing, and keeps the selection", async () => {
        const canvas = await mountSnapGrid();
        await canvas.hostSelects("trend");
        await canvas.hostAsks({ key: "nowhere", change: variant("width", shareOf(40)) });
        expect(canvas.patches).toHaveLength(0);
        expect(canvas.boundRequest()).toBeNull();
        expect(canvas.boundSelection()).toBe("trend");
    }, 30_000);

    test("the author hears the rows the canvas draws — as it mounts, after a gesture, an undo, a move and a discard — and the same rows once", async () => {
        const canvas = await mountSnapGrid({ drafted: true });
        const c = canvas.container;
        expect(canvas.drafts.map(widths)).toEqual([["kpi:100%", "trend:60%", "region:40%", "board:100%"]]);
        await clickTile(c, "trend");
        await key(c, { key: "[" }, "trend");
        expect(canvas.drafts).toHaveLength(2);
        expect(widths(canvas.drafts[1]!)).toEqual(["kpi:100%", "trend:58%", "region:42%", "board:100%"]);
        // What the author keeps is what the canvas draws.
        expect(widths(canvas.heard()!)).toEqual(["kpi:100%", "trend:58%", "region:42%", "board:100%"]);
        await history(canvas, "Undo");
        expect(widths(canvas.drafts[2]!)).toEqual(["kpi:100%", "trend:60%", "region:40%", "board:100%"]);
        await drop(tileEl(c, "kpi"), pageEl(c), PAGE_FOOT);
        expect(canvas.drafts.at(-1)!.map((t) => t.id)).toEqual(["charts", "trend", "region", "board", "kpi"]);
        await history(canvas, "Discard");
        expect(canvas.drafts.at(-1)!.map((t) => t.id)).toEqual(["kpi", "charts", "trend", "region", "board"]);
        expect(canvas.drafts).toHaveLength(5);
        // A selection changes no row: nothing new is heard.
        await clickTile(c, "region");
        expect(canvas.drafts).toHaveLength(5);
    }, 30_000);

    test("the history shortcuts work from a pane — a gesture undone and redone with the focus beside the canvas", async () => {
        const canvas = await mountSnapGrid({ chrome: true });
        const c = canvas.container;
        const was = widthOf(c, "trend");
        await clickTile(c, "trend");
        await key(c, { key: "[" }, "trend");
        expect(widthOf(c, "trend")).toBe(was - 20);
        const pane = c.querySelector<HTMLElement>('[data-frame-slot="end"]')!;
        await act(async () => { fireEvent.keyDown(pane, { key: "z", ctrlKey: true }); });
        expect(widthOf(c, "trend")).toBe(was);
        await act(async () => { fireEvent.keyDown(pane, { key: "y", ctrlKey: true }); });
        expect(widthOf(c, "trend")).toBe(was - 20);
    }, 30_000);
});

describe("what a tile shows, and its copies (#1672)", () => {
    const encodeText = encodeBeast2For(StringType);
    const encodeInteger = encodeBeast2For(IntegerType);
    const encodeTile = encodeBeast2For(Tile);

    test("a field request sets that field of the tile's entry as one typed gesture: the tile draws what it now holds, Undo takes it back, and the request is written back none", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await canvas.hostAsks({ key: "trend", change: variant("field", { name: "name", value: encodeText("Revenue by week") }) });
        expect(tileEl(c, "trend").textContent).toBe("Revenue by week");
        expect([labels(canvas), origins(canvas), canvas.boundRequest()]).toEqual([["Edit Revenue trend"], ["typed"], null]);
        await history(canvas, "Undo");
        expect(tileEl(c, "trend").textContent).toBe("Revenue trend");
        expect(canvas.writes()).toBe(0);
    }, 30_000);

    test("a field request never sets the tile's identity or its place, a field it lacks, a value of another type, or the value it holds", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const canvas = await mountSnapGrid();
        const asked: ReadonlyArray<readonly [string, Uint8Array]> = [
            ["id", encodeText("chart")], ["parent", encodeText("charts")], ["width", encodeInteger(4n)], ["height", encodeInteger(4n)], ["colour", encodeText("teal")],
            ["name", encodeInteger(7n)], ["name", encodeText("Revenue trend")],
        ];
        for (const [name, value] of asked) await canvas.hostAsks({ key: "trend", change: variant("field", { name, value }) });
        expect([canvas.patches.length, canvas.boundRequest(), tileEl(canvas.container, "trend").textContent]).toEqual([0, null, "Revenue trend"]);
        // The value of another type is said as it is refused.
        expect(error).toHaveBeenCalledWith('[SnapGrid] the value asked for "name" could not be read:', expect.anything());
    }, 30_000);

    test("a field request for another function is an edit, marked as one, and one for the function the tile holds, made again, is not (#2165)", () => {
        const Chart = StructType({ id: StringType, parent: OptionType(StringType), width: SnapGrid.Types.Size, height: SnapGrid.Types.Size, rule: Rule });
        const page = East.compile(East.function([ArrayType(Chart)], UIComponentType, ($, charts) => {
            const onApply = $.const(East.function([Editing.Types.ChangeSet(Chart)], Editing.Types.ApplyResult, () => variant("applied", { revision: none })));
            return SnapGrid.Root(charts, {
                cell: (chart) => SnapGrid.cell({ key: chart.id, parent: chart.parent, width: chart.width, height: chart.height, content: Text.Root(chart.id) }),
                edit: { key: "id", parent: "parent", width: "width", height: "height" },
                editing: { onApply },
            });
        }), getRegisteredPlatformImplementations())([{ id: "trend", parent: none, width: shareOf(100), height: fixedOf(100), rule: adds(1n) }]);
        if (page.type !== "SnapGrid") throw new Error(`Expected a SnapGrid, got ${page.type}`);
        const value = page.value as SnapGridEditorValue;
        const hook = renderHook(() => useSnapGridEditing(value, "snap-grid-2165"));
        const encodeRule = encodeBeast2For(Rule);
        /** Asks for a rule that adds `n`: whether it was drafted, and the marks then. */
        const ask = (n: bigint) => {
            let drafted = false;
            act(() => { drafted = hook.result.current.field("trend", "rule", encodeRule(adds(n))); });
            return [drafted, [...hook.result.current.marks]];
        };
        expect([ask(1n), ask(2n), ask(1n)]).toEqual([[false, []], [true, [["trend", "pending"]]], [true, []]]);
    });

    test("a duplicate request copies the tile to its right — a row of the two, edit.group's — one insert, selected and said — and Save keeps it, the original's entry under its own key", async () => {
        const seed: TileValue[] = [tileOf("kpi", "KPI", shareOf(100), fixedOf(100))];
        const canvas = await mountSnapGrid({ seed });
        const c = canvas.container;
        await canvas.hostAsks({ key: "kpi", change: variant("duplicate", null) });
        expect(tilesDrawn(c)).toEqual(["kpi", "kpi-1"]);
        expect([boxOf(c, "kpi"), boxOf(c, "kpi-1")]).toEqual([{ x: 0, y: 0, w: 500, h: 120 }, { x: 500, y: 0, w: 500, h: 120 }]);
        expect([canvas.boundSelection(), selectedTile(c), announced(c)]).toEqual(["kpi-1", "kpi-1", "Duplicated KPI"]);
        expect([labels(canvas), origins(canvas), canvas.boundRequest()]).toEqual([["Duplicate KPI"], ["insert"], null]);
        await history(canvas, "Save");
        expect([storedTree(canvas), canvas.stored().map((t) => t.name)]).toEqual([["group-1@", "kpi@group-1", "kpi-1@group-1"], ["Row", "KPI", "KPI"]]);
        // The row takes the tile's height; the two in it, its height.
        expect([storedNode(canvas, "group-1").height, storedNode(canvas, "kpi-1").height]).toEqual([fixedOf(100), shareOf(100)]);
    }, 30_000);

    test("without edit.group a copy that would make a row goes below its tile instead, its height kept", async () => {
        const canvas = await mountSnapGrid({ groups: false });
        const c = canvas.container;
        await canvas.hostAsks({ key: "board", change: variant("duplicate", null) });
        expect(tilesDrawn(c)).toEqual([...SEED_TILES, "board-1"]);
        expect(boxOf(c, "board-1")).toEqual({ x: 0, y: 520, w: 1000, h: 180 });
    }, 30_000);

    test("the selected tile's Duplicate copies it beside it in its row, halving its share; one Undo takes it back", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await clickTile(c, "region");
        await act(async () => { fireEvent.click(tileEl(c, "region").querySelector("[data-snap-grid-duplicate]")!); });
        expect(tilesDrawn(c)).toEqual(["kpi", "trend", "region", "region-1", "board"]);
        expect([widthOf(c, "trend"), widthOf(c, "region"), widthOf(c, "region-1"), selectedTile(c), announced(c)])
            .toEqual([600, 200, 200, "region-1", "Duplicated Breakdown bars"]);
        await history(canvas, "Undo");
        expect(tilesDrawn(c)).toEqual(SEED_TILES);
    }, 30_000);

    test("an add request places an entry the host built below the tile, under a fresh key, at its own sizes — one insert, selected and said — and one Undo takes it back (#1673)", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        // The entry's own key and group are never kept: its key seeds a fresh one, and its group is where it lands.
        const built = encodeTile(tileOf("linked", "Linked chart", shareOf(100), fixedOf(120), "nowhere"));
        await canvas.hostAsks({ key: "trend", change: variant("add", built) });
        expect(tilesDrawn(c)).toEqual(["kpi", "trend", "linked-1", "region", "board"]);
        // Selected, it wears its name and its sizes over its top edge.
        expect([tileEl(c, "linked-1").querySelector("[data-snap-grid-badge]")!.textContent, canvas.boundSelection(), selectedTile(c), announced(c)])
            .toEqual(["Linked chart · 100% × 120 px", "linked-1", "linked-1", "Added Linked chart"]);
        expect([boxOf(c, "linked-1").x, boxOf(c, "linked-1").w]).toEqual([0, 600]);
        // Nothing beside it changed.
        expect(widthOf(c, "region")).toBe(400);
        expect([labels(canvas), origins(canvas), canvas.boundRequest()]).toEqual([["Add Linked chart"], ["insert"], null]);
        await history(canvas, "Undo");
        expect(tilesDrawn(c)).toEqual(SEED_TILES);
    }, 30_000);

    test("an add request after a tile the canvas does not hold, or of bytes that are no entry, adds nothing and is written back", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const canvas = await mountSnapGrid();
        const built = encodeTile(tileOf("linked", "Linked chart", shareOf(100), fixedOf(120)));
        await canvas.hostAsks({ key: "gone", change: variant("add", built) });
        await canvas.hostAsks({ key: "trend", change: variant("add", encodeText("not an entry")) });
        expect([tilesDrawn(canvas.container), canvas.patches.length, canvas.boundRequest()]).toEqual([SEED_TILES, 0, null]);
        expect(error).toHaveBeenCalledWith("[SnapGrid] the entry asked to be added could not be read:", expect.anything());
    }, 30_000);

    test("the selected tile wears its name and sizes over its top edge, and its toolbar: Duplicate and Remove — no Edit, this host editing nothing it shows", async () => {
        const canvas = await mountSnapGrid();
        const c = canvas.container;
        await clickTile(c, "region");
        const tile = tileEl(c, "region");
        expect(tile.querySelector("[data-snap-grid-badge]")!.textContent).toBe("Breakdown bars · 40% × 100%");
        expect([...tile.querySelectorAll("[data-snap-grid-tile-bar] button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Duplicate", "Remove from page"]);
        expect(faIcons(tile.querySelector<HTMLElement>("[data-snap-grid-duplicate]")!, "clone")).toHaveLength(1);
        // The others wear neither.
        expect(tileEl(c, "trend").querySelector("[data-snap-grid-badge], [data-snap-grid-tile-bar]")).toBeNull();
    }, 30_000);

    test("a host's own actions stand on the selected tile's frame before its Duplicate and Remove, each an icon button its name labels; a press does what it says, the tile still selected and its focus back on it (#1673)", async () => {
        const pressed: string[] = [];
        const canvas = await mountSnapGrid({ tileActions: (key) => [{ key: "link", label: "Link", icon: faLink, onClick: () => { pressed.push(`link:${key}`); } }] });
        const c = canvas.container;
        await clickTile(c, "region");
        const tile = tileEl(c, "region");
        expect([...tile.querySelectorAll("[data-snap-grid-tile-bar] button")].map((b) => [b.getAttribute("aria-label"), b.getAttribute("title")]))
            .toEqual([["Link", "Link"], ["Duplicate", "Duplicate"], ["Remove from page", "Remove from page"]]);
        expect(faIcons(tile.querySelector<HTMLElement>("[data-snap-grid-action=link]")!, "link")).toHaveLength(1);
        const button = tile.querySelector<HTMLElement>("[data-snap-grid-action=link]")!;
        button.focus();
        await act(async () => { fireEvent.click(button); });
        expect([pressed, selectedTile(c)]).toEqual([["link:region"], "region"]);
        // The focus back on its tile, as a menu hands it back to its trigger: the keys a mode the action starts hears — Esc,
        // say — reach the canvas and the page, never the bar, which keeps them from both.
        expect(document.activeElement).toBe(tile);
        // A tile not selected wears none.
        expect(tileEl(c, "trend").querySelector("[data-snap-grid-action]")).toBeNull();
    }, 30_000);
});

describe("an Apply a screen asks for (#998)", () => {
    test("with no drafts the canvas answers applied at once, under the id asked, and writes nothing", async () => {
        const canvas = await mountSnapGrid({ applies: true });
        await canvas.hostAsksApply("ask-1");
        expect(canvas.boundApply()).toEqual(variant("applied", "ask-1"));
        expect(canvas.applies).toHaveLength(0);
        expect(canvas.writes()).toBe(0);
    }, 30_000);

    test("with drafts it applies them as its history item does — one checked batch — and answers once the source confirms them", async () => {
        const canvas = await mountSnapGrid({ applies: true });
        const c = canvas.container;
        await clickTile(c, "trend");
        await key(c, { key: "[" }, "trend");
        await canvas.hostAsksApply("ask-2");
        expect(canvas.applies).toHaveLength(1);
        expect(canvas.writes()).toBe(1);
        expect(word(storedNode(canvas, "trend").width)).toBe("58%");
        // Not until the source reads back as the Apply left it.
        expect(canvas.boundApply()).toEqual(variant("asked", "ask-2"));
        await canvas.confirm();
        expect(canvas.boundApply()).toEqual(variant("applied", "ask-2"));
        expect(marks(c)).toEqual({});
        expect(historyButton(canvas, "Save").disabled).toBe(true);
    }, 30_000);

    test("each ask is answered under its own id", async () => {
        const canvas = await mountSnapGrid({ applies: true });
        await canvas.hostAsksApply("first");
        expect(canvas.boundApply()).toEqual(variant("applied", "first"));
        await canvas.hostAsksApply("second");
        expect(canvas.boundApply()).toEqual(variant("applied", "second"));
    }, 30_000);

    test("drafts the author's check refuses are refused, in the check's words, and nothing is applied", async () => {
        const canvas = await mountSnapGrid({ applies: true, ready: true });
        const c = canvas.container;
        await clickTile(c, "region");
        await key(c, { key: "[" }, "region");
        await key(c, { key: "[" }, "region");
        expect(marks(c)).toEqual({ region: "invalid" });
        await canvas.hostAsksApply("ask-3");
        expect(canvas.boundApply()).toEqual(variant("refused", { id: "ask-3", reason: "A tile is 37% wide at least" }));
        expect(canvas.applies).toHaveLength(0);
    }, 30_000);

    test("a tile changed here and otherwise by another write is a conflict: the frame's banner says so, and its Choose opens the card, which names the tile as the page shows it and its width as a side panel does", async () => {
        const canvas = await mountSnapGrid({ applies: true });
        const c = canvas.container;
        await clickTile(c, "trend");
        await key(c, { key: "[" }, "trend");
        hostWrites(SEED.map((t) => (t.id === "trend" ? { ...t, width: shareOf(50) } : t)));
        await canvas.confirm();
        await waitFor(() => expect(c.querySelector('[data-session-banner="conflicts"]')).not.toBeNull());
        await act(async () => { fireEvent.click(c.querySelector('[data-session-banner="conflicts"] [data-banner-action="choose"]')!); });
        await waitFor(() => expect(document.querySelectorAll("[data-conflict-card]")).toHaveLength(1));
        expect(document.querySelector("[data-conflict-card] [data-conflict-item]")!.textContent).toBe("Revenue trend");
        expect(document.querySelector("[data-conflict-card] [data-conflict-label]")!.textContent).toBe("Width · Share");
    }, 30_000);

    test("a tile holding a conflict not yet chosen wears the warn ring, and no other tile does; choosing takes it off, and Undo puts it back", async () => {
        const canvas = await mountSnapGrid({ applies: true });
        const c = canvas.container;
        const ringed = () => SEED_TILES.filter((id) => tileEl(c, id).hasAttribute("data-conflict"));
        await clickTile(c, "trend");
        await key(c, { key: "[" }, "trend");
        expect(ringed()).toEqual([]);
        hostWrites(SEED.map((t) => (t.id === "trend" ? { ...t, width: shareOf(50) } : t)));
        await canvas.confirm();
        await waitFor(() => expect(ringed()).toEqual(["trend"]));
        await act(async () => { fireEvent.click(c.querySelector('[data-session-banner="conflicts"] [data-banner-action="choose"]')!); });
        await waitFor(() => expect(document.querySelectorAll("[data-conflict-card]")).toHaveLength(1));
        await act(async () => { fireEvent.click(document.querySelector<HTMLInputElement>("[data-conflict-card] [data-choice=source] input")!); });
        await waitFor(() => expect(ringed()).toEqual([]));
        await history(canvas, "Undo");
        await waitFor(() => expect(ringed()).toEqual(["trend"]));
    }, 30_000);

    test("drafts the source moved under are carried over — another write's change of another tile beside them — and the Apply asked saves them", async () => {
        const canvas = await mountSnapGrid({ applies: true });
        const c = canvas.container;
        await clickTile(c, "trend");
        await key(c, { key: "[" }, "trend");
        hostWrites(SEED.map((t) => (t.id === "board" ? { ...t, height: fixedOf(200) } : t)));
        await canvas.confirm();
        await canvas.hostAsksApply("ask-4");
        expect(canvas.applies).toHaveLength(1);
        expect([word(storedNode(canvas, "trend").width), storedNode(canvas, "board").height]).toEqual(["58%", fixedOf(200)]);
    }, 30_000);
});
