/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A cell that reaches down the grid (#1868).
 *
 * - A grid where no cell reaches draws exactly what it drew before: its
 *   rows each an element, its cells in them, no run — held to the DOM main
 *   draws (`UNREACHED_*`, classes left out), the page's, the wireframe's and
 *   the canvas's.
 * - The rows a reach joins are one run: its rows' cells in reading order, each
 *   at the place the layout gives it, the cell that reaches marked.
 * - On the canvas a reach is one gesture of the session: the `}` and `{` keys,
 *   a `rows` request, the bottom edge dragged past its row. A tile moved out of
 *   its row reaches nothing, and a gesture that takes a reach's last row keeps
 *   the reach to the rows left, in the same step. Undo and Redo are exact.
 */

import type { ReactNode } from "react";
import { describe, expect, test } from "vitest";
import { act, fireEvent, render, type RenderResult } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import {
    ArrayType, East, IntegerType, OptionType, StringType, StructType, decodeBeast2For, encodeBeast2For, none, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { SnapGrid, State, Text, UIComponentType } from "@elaraai/east-ui/internal";
import { system } from "../../theme/index.js";
import { getStore } from "../../platform/state-runtime.js";
import { getRegisteredPlatformImplementations } from "../../platform/registry.js";
import { DragLayerProvider, useDragSourceItem } from "../../dnd/drag-layer";
import { layOut } from "../../testing/drag-layer.js";
import { NO_RUNS } from "./model.js";
import { EastChakraSnapGrid, SnapGridTiles, snapGridLayout, type SnapGridLayoutCell, type SnapGridValue } from "./index.js";
import { PALETTE, canvasTestSetup, clickTile, drop, history, hold, key, layRows, mountSnapGrid, settle, tileEl } from "./snap-grid-editing.test-utils.js";

canvasTestSetup();

// ── What a grid where nothing reaches draws, as main draws it ──────────────

/** An element as its tag, its attributes but its class — an emotion hash, which this file does not hold — its text and its children; an icon by its name. */
function skeleton(el: Element): string {
    const tag = el.tagName.toLowerCase();
    if (tag === "svg") return `svg[${el.getAttribute("data-icon") ?? ""}]`;
    // An insertion line is one part, drawn the same wherever it is: its marker attribute says which.
    if (el.hasAttribute("data-snap-grid-insert-line") || el.hasAttribute("data-snap-grid-gap-line")) {
        return el.hasAttribute("data-snap-grid-insert-line") ? "insert-line" : "gap-line";
    }
    const attrs = [...el.attributes].filter((a) => a.name !== "class").map((a) => (a.value === "" ? a.name : `${a.name}=${a.value}`));
    const text = el.children.length === 0 ? (el.textContent ?? "") : "";
    const kids = [...el.children].map(skeleton);
    return `${tag}${attrs.length > 0 ? `[${attrs.join(" ")}]` : ""}${text !== "" ? `"${text}"` : ""}${kids.length > 0 ? `(${kids.join(" ")})` : ""}`;
}

const top = variant("top", null);
/** A page no cell of which reaches: a rail, a chart beside bars, an unframed board, and a row that wraps. */
const UNREACHED: SnapGridLayoutCell[] = [
    { key: "kpi", row: "kpis", span: 12n, height: none, align: top, frame: true },
    { key: "trend", row: "charts", span: 8n, height: some(220n), align: top, frame: true },
    { key: "bars", row: "charts", span: 4n, height: none, align: variant("stretch", null), frame: true },
    { key: "board", row: "board", span: 12n, height: some(120n), align: variant("center", null), frame: false },
    { key: "a", row: "three", span: 6n, height: none, align: top, frame: true },
    { key: "b", row: "three", span: 6n, height: none, align: top, frame: true },
    { key: "c", row: "three", span: 6n, height: none, align: top, frame: true },
];

/** The page `UNREACHED` draws on main. */
const UNREACHED_PAGE =
    "div[data-snap-grid data-snap-grid-variant=tiles](div[data-snap-grid-body](div[data-snap-grid-row=kpis](div[style=--snap-grid-span: 12; --snap-grid-span-medium: 12; data-snap-grid-cell=kpi data-snap-grid-span=12 data-align=top data-auto-height data-frame](span\"kpi\")) "
    + "div[data-snap-grid-row=charts](div[style=--snap-grid-span: 8; --snap-grid-span-medium: 12; height: 220px; data-snap-grid-cell=trend data-snap-grid-span=8 data-align=top data-frame](span\"trend\") "
    + "div[style=--snap-grid-span: 4; --snap-grid-span-medium: 6; data-snap-grid-cell=bars data-snap-grid-span=4 data-align=stretch data-auto-height data-frame](span\"bars\")) "
    + "div[data-snap-grid-row=board](div[style=--snap-grid-span: 12; --snap-grid-span-medium: 12; height: 120px; data-snap-grid-cell=board data-snap-grid-span=12 data-align=center](span\"board\")) "
    + "div[data-snap-grid-row=three](div[style=--snap-grid-span: 6; --snap-grid-span-medium: 12; data-snap-grid-cell=a data-snap-grid-span=6 data-align=top data-auto-height data-frame](span\"a\") "
    + "div[style=--snap-grid-span: 6; --snap-grid-span-medium: 12; data-snap-grid-cell=b data-snap-grid-span=6 data-align=top data-auto-height data-frame](span\"b\") "
    + "div[style=--snap-grid-span: 6; --snap-grid-span-medium: 12; data-snap-grid-cell=c data-snap-grid-span=6 data-align=top data-auto-height data-frame](span\"c\"))))";
/** Its wireframe on main. */
const UNREACHED_WIREFRAME =
    "div[data-snap-grid data-snap-grid-variant=wireframe](div[data-snap-grid-body](div[data-snap-grid-row=kpis](div[style=--snap-grid-span: 12; --snap-grid-span-medium: 12; data-snap-grid-cell=kpi data-snap-grid-span=12 data-align=top data-auto-height]) "
    + "div[data-snap-grid-row=charts](div[style=--snap-grid-span: 8; --snap-grid-span-medium: 12; height: 220px; data-snap-grid-cell=trend data-snap-grid-span=8 data-align=top] div[style=--snap-grid-span: 4; --snap-grid-span-medium: 6; data-snap-grid-cell=bars data-snap-grid-span=4 data-align=stretch data-auto-height]) "
    + "div[data-snap-grid-row=board](div[style=--snap-grid-span: 12; --snap-grid-span-medium: 12; height: 120px; data-snap-grid-cell=board data-snap-grid-span=12 data-align=center]) "
    + "div[data-snap-grid-row=three](div[style=--snap-grid-span: 6; --snap-grid-span-medium: 12; data-snap-grid-cell=a data-snap-grid-span=6 data-align=top data-auto-height] div[style=--snap-grid-span: 6; --snap-grid-span-medium: 12; data-snap-grid-cell=b data-snap-grid-span=6 data-align=top data-auto-height] div[style=--snap-grid-span: 6; --snap-grid-span-medium: 12; data-snap-grid-cell=c data-snap-grid-span=6 data-align=top data-auto-height])))";
/** The canvas's rows on main, the trend selected: its handles, its badge and its bar. */
const UNREACHED_CANVAS =
    "div[data-snap-grid-rows](div[data-first data-snap-grid-gap=0 data-drag-cell](gap-line) "
    + "div[data-snap-grid-row=kpis data-snap-grid-row-index=0 data-drag-cell](gap-line gap-line div[role=button tabindex=-1 aria-disabled=false aria-roledescription=draggable aria-describedby=DndDescribedBy-0 style=--snap-grid-span: 12; aria-label=KPI rail, span 12, row 1 data-snap-grid-tile=kpi data-align=top data-draggable](div[data-frame data-auto-height](p\"KPI rail\") "
    + "insert-line insert-line)) "
    + "div[data-snap-grid-gap=1 data-drag-cell](gap-line) "
    + "div[data-snap-grid-row=charts data-snap-grid-row-index=1 data-drag-cell](gap-line gap-line div[role=button tabindex=0 aria-disabled=false aria-roledescription=draggable aria-describedby=DndDescribedBy-0 style=--snap-grid-span: 8; aria-label=Revenue trend, span 8, row 2 data-snap-grid-tile=trend data-align=top data-draggable data-selected](div[data-frame data-auto-height](p\"Revenue trend\") "
    + "span[data-handle=top-left aria-hidden=true] span[data-handle=top-right aria-hidden=true] span[data-handle=bottom-left aria-hidden=true] span[data-handle=both title=Drag to change span and height aria-hidden=true] span[data-handle=span title=Drag to change span aria-hidden=true] span[data-handle=height title=Drag to change height aria-hidden=true] span[aria-hidden=true data-snap-grid-badge]\"Revenue trend \u00b7 8/12\" div[data-snap-grid-tile-bar](button[type=button aria-label=Duplicate title=Duplicate data-snap-grid-duplicate](svg[clone]) "
    + "button[type=button aria-label=Remove from page title=Remove from page data-snap-grid-remove data-danger](svg[trash-can])) "
    + "insert-line insert-line) "
    + "div[role=button tabindex=-1 aria-disabled=false aria-roledescription=draggable aria-describedby=DndDescribedBy-0 style=--snap-grid-span: 4; aria-label=Breakdown bars, span 4, row 2 data-snap-grid-tile=region data-align=top data-draggable](div[data-frame data-auto-height](p\"Breakdown bars\") "
    + "insert-line insert-line)) "
    + "div[data-snap-grid-gap=2 data-drag-cell](gap-line) "
    + "div[data-snap-grid-row=board data-snap-grid-row-index=2 data-drag-cell](gap-line gap-line div[role=button tabindex=-1 aria-disabled=false aria-roledescription=draggable aria-describedby=DndDescribedBy-0 style=--snap-grid-span: 12; aria-label=Assignment board, span 12, row 3 data-snap-grid-tile=board data-align=top data-draggable](div[data-frame data-auto-height](p\"Assignment board\") "
    + "insert-line insert-line)) "
    + "div[data-snap-grid-end data-snap-grid-gap=3 data-drag-cell](div(span\"Drag from the library \u00b7 new 12-col row\" span(svg[caret-down]) "
    + "span(svg[caret-down]))))";

function page(cells: readonly SnapGridLayoutCell[], wireframe = false): RenderResult {
    return render(
        <ChakraProvider value={system}>
            <SnapGridTiles cells={cells} wireframe={wireframe} width="1440px" content={(cell) => <span>{cell.key}</span>} />
        </ChakraProvider>,
    );
}

describe("a grid where no cell reaches", () => {
    test("is laid out with no run, in one pass", () => {
        expect(snapGridLayout(UNREACHED)).toBe(NO_RUNS);
        expect(snapGridLayout(UNREACHED.map((cell) => ({ ...cell, through: none })))).toBe(NO_RUNS);
    });

    test("draws the page, the wireframe and the canvas it drew before: each row an element, its cells in it, no run", async () => {
        const tiles = page(UNREACHED);
        const wireframe = page(UNREACHED, true);
        const canvas = await mountSnapGrid({ chrome: true });
        await clickTile(canvas.container, "trend");
        expect(skeleton(tiles.container.querySelector("[data-snap-grid]")!)).toBe(UNREACHED_PAGE);
        expect(skeleton(wireframe.container.querySelector("[data-snap-grid]")!)).toBe(UNREACHED_WIREFRAME);
        expect(skeleton(canvas.container.querySelector("[data-snap-grid-rows]")!)).toBe(UNREACHED_CANVAS);
        for (const c of [tiles.container, wireframe.container, canvas.container]) {
            expect(c.querySelector("[data-snap-grid-run], [data-snap-grid-frame], [data-snap-grid-line], [data-snap-grid-reach]")).toBeNull();
        }
    }, 30_000);
});

// ── A page that reaches ─────────────────────────────────────────────────────

/** A support desk's page: the open tickets down the side, through the trend row; the messages beside them, the response times under. */
const DESK: SnapGridLayoutCell[] = [
    { key: "tickets", row: "detail", through: some("trend"), span: 3n, height: some(400n), align: top, frame: true },
    { key: "messages", row: "detail", span: 9n, height: none, align: top, frame: true },
    { key: "response", row: "trend", through: none, span: 9n, height: some(220n), align: top, frame: true },
    { key: "notes", row: "notes", span: 12n, height: none, align: top, frame: true },
];

describe("a page with a cell that reaches", () => {
    test("draws the rows it reaches as one run: their cells in reading order, each at its place; the rows after it alone", () => {
        const c = page(DESK).container;
        const runs = [...c.querySelectorAll<HTMLElement>("[data-snap-grid-run]")];
        expect(runs.map((r) => r.getAttribute("data-snap-grid-run"))).toEqual(["detail"]);
        expect([...runs[0]!.children].map((el) => el.getAttribute("data-snap-grid-cell"))).toEqual(["tickets", "messages", "response"]);
        expect([...c.querySelectorAll("[data-snap-grid-row]")].map((el) => el.getAttribute("data-snap-grid-row"))).toEqual(["notes"]);
        const place = (key: string) => {
            const el = c.querySelector<HTMLElement>(`[data-snap-grid-cell="${key}"]`)!;
            return ["--snap-grid-column", "--snap-grid-columns", "--snap-grid-line", "--snap-grid-lines"].map((v) => el.style.getPropertyValue(v));
        };
        expect([place("tickets"), place("messages"), place("response")]).toEqual([["1", "3", "1", "2"], ["4", "9", "1", "1"], ["4", "9", "2", "1"]]);
        const tickets = c.querySelector<HTMLElement>('[data-snap-grid-cell="tickets"]')!;
        // It reaches: its own height is the variable the recipe applies where it does not, never its height.
        expect([tickets.hasAttribute("data-snap-grid-reach"), tickets.hasAttribute("data-snap-grid-first"), tickets.style.height,
            tickets.style.getPropertyValue("--snap-grid-height")]).toEqual([true, true, "", "400px"]);
        // A cell beside it that does not reach keeps its height as every cell does.
        const response = c.querySelector<HTMLElement>('[data-snap-grid-cell="response"]')!;
        expect([response.hasAttribute("data-snap-grid-reach"), response.style.height]).toEqual([false, "220px"]);
    });

    test("in a wireframe too, the cell that reaches is as tall as its lines", () => {
        const c = page(DESK, true).container;
        expect(c.querySelector("[data-snap-grid-run]")).not.toBeNull();
        expect(c.querySelector<HTMLElement>('[data-snap-grid-cell="tickets"]')!.style.height).toBe("");
    });
});

// ── The canvas, where a tile's reach is edited ─────────────────────────────

const ReachTile = StructType({ id: StringType, row: StringType, through: OptionType(StringType), span: IntegerType, height: OptionType(IntegerType), name: StringType });
type ReachTileValue = ValueTypeOf<typeof ReachTile>;
const ReachTiles = ArrayType(ReachTile);
const TILES_KEY = "snap-grid-1868.tiles";
const UI_KEY = "snap-grid-1868.selection";
const decodeTiles = decodeBeast2For(ReachTiles);
const decodePatch = decodeBeast2For(SnapGrid.Types.PatchEvent(ReachTile));
const encodeUi = encodeBeast2For(SnapGrid.Types.UiState);
const decodeUi = decodeBeast2For(SnapGrid.Types.UiState);

/** The desk's page on the canvas: the open tickets beside the messages, the response times, the notes. */
const SEED: readonly ReachTileValue[] = [
    { id: "tickets", row: "detail", through: none, span: 3n, height: none, name: "Open tickets" },
    { id: "messages", row: "detail", through: none, span: 9n, height: none, name: "Messages" },
    { id: "response", row: "trend", through: none, span: 9n, height: none, name: "Response times" },
    { id: "notes", row: "notes", through: none, span: 12n, height: none, name: "Notes" },
];

interface ReachCanvas extends RenderResult {
    /** Each gesture's label, in order. */
    labels: string[];
    /** The rows the canvas draws, as the bound selection's author would read them back: the source and the drafts. */
    stored: () => ReachTileValue[];
    /** A pane asks the canvas for a change, which it takes as one gesture. */
    asks: (request: ValueTypeOf<typeof SnapGrid.Types.Request>) => Promise<void>;
    /** The request the bound selection holds — `null` once taken. */
    asked: () => ValueTypeOf<typeof SnapGrid.Types.Request> | null;
}

/** A palette card for drag-to-stack DOM tests. */
function PaletteCard({ card }: { card: string }) {
    const drag = useDragSourceItem({ library: PALETTE, key: card, label: card }, <div />);
    return <div data-testid={`reach-card-${card}`} {...drag} />;
}

/** The desk's page on an editing canvas whose `edit.through` names `through`, its patches heard. */
async function mountReach(seed: readonly ReachTileValue[] = SEED): Promise<ReachCanvas> {
    const rows = seed.map((t) => ({ ...t }));
    const program = East.compile(East.function([], UIComponentType, ($) => {
        const tiles = $.const(State.bind([ReachTiles], TILES_KEY, rows));
        const ui = $.const(State.bind([SnapGrid.Types.UiState], UI_KEY, SnapGrid.uiState()));
        return SnapGrid.Root(tiles, {
            cell: (t) => SnapGrid.cell({ key: t.id, row: t.row, through: t.through, span: t.span, height: t.height, label: some(t.name), content: Text.Root(t.name) }),
            guides: true,
            id: "reach-canvas",
            sources: [PALETTE],
            ui,
            edit: {
                key: "id", row: "row", span: "span", height: "height", through: "through",
                create: (_$, card, at) => ({ id: at.key, row: at.row, through: none, span: 4n, height: none, name: card.key }),
            },
            editing: { onUpdate: tiles.write },
        });
    }), getRegisteredPlatformImplementations()) as () => ValueTypeOf<typeof UIComponentType>;
    const labels: string[] = [];
    const value = (): SnapGridValue => {
        const ui = program();
        if (ui.type !== "SnapGrid") throw new Error(`Expected a SnapGrid, got ${ui.type}`);
        const grid = ui.value as SnapGridValue;
        if (grid.editing.type !== "some") return grid;
        const wire = grid.editing.value;
        const observe = wire.onPatch.type === "some" ? wire.onPatch.value : undefined;
        return {
            ...grid,
            editing: some({ ...wire, onPatch: some((bytes: Uint8Array) => { labels.push(decodePatch(bytes).label); observe?.(bytes); return null; }) }),
        } as unknown as SnapGridValue;
    };
    const tree = (): ReactNode => (
        <ChakraProvider value={system}>
            <DragLayerProvider>
                <PaletteCard card="kpi" />
                <EastChakraSnapGrid value={value()} storageKey="snap-grid-1868" />
            </DragLayerProvider>
        </ChakraProvider>
    );
    const utils = render(<>{tree()}</>);
    await settle();
    return {
        ...utils,
        labels,
        stored: () => {
            const bytes = getStore().read(TILES_KEY);
            return bytes === undefined ? rows : decodeTiles(bytes);
        },
        asks: async (request) => {
            const bytes = getStore().read(UI_KEY);
            const selected = bytes === undefined ? none : decodeUi(bytes).selected;
            act(() => { getStore().write(UI_KEY, encodeUi({ selected, request: some(request) })); });
            await settle();
        },
        asked: () => {
            const bytes = getStore().read(UI_KEY);
            if (bytes === undefined) return null;
            const state = decodeUi(bytes);
            return state.request.type === "some" ? state.request.value : null;
        },
    };
}

/** The tiles that reach, and the run's rows, as the canvas draws them. */
function drawn(c: HTMLElement): { reaching: string[]; runs: string[][] } {
    return {
        reaching: [...c.querySelectorAll("[data-snap-grid-tile][data-snap-grid-reach]")].map((el) => el.getAttribute("data-snap-grid-tile")!),
        runs: [...c.querySelectorAll("[data-snap-grid-run]")].map((run) =>
            [...run.querySelectorAll(":scope > [data-snap-grid-frame]")].map((el) => el.getAttribute("data-snap-grid-row")!)),
    };
}

describe("a tile's reach on the canvas", () => {
    test("} reaches the next row and { takes it back, each one gesture: the rows join one run, the tile keeps the keyboard, and Undo and Redo are exact", async () => {
        const canvas = await mountReach();
        const c = canvas.container;
        await clickTile(c, "tickets");
        tileEl(c, "tickets").focus();
        await key(c, { key: "}" }, "tickets");
        expect(canvas.labels).toEqual(["Resize Open tickets"]);
        expect(drawn(c)).toEqual({ reaching: ["tickets"], runs: [["detail", "trend"]] });
        // Joining the run it was drawn again, and it keeps the keyboard.
        expect(document.activeElement).toBe(tileEl(c, "tickets"));
        expect(tileEl(c, "tickets").getAttribute("aria-label")).toBe("Open tickets, span 3, rows 1 to 2");
        expect(c.querySelector("[data-snap-grid-announce]")!.textContent).toBe("Open tickets, 2 rows");
        await history(canvas, "Undo");
        expect(drawn(c)).toEqual({ reaching: [], runs: [] });
        await history(canvas, "Redo");
        expect(drawn(c)).toEqual({ reaching: ["tickets"], runs: [["detail", "trend"]] });
        await key(c, { key: "{" }, "tickets");
        expect([canvas.labels, drawn(c)]).toEqual([
            ["Resize Open tickets", "Undo Resize Open tickets", "Redo Resize Open tickets", "Resize Open tickets"], { reaching: [], runs: [] },
        ]);
        // That undone, Save writes the reach the canvas draws.
        await history(canvas, "Undo");
        await history(canvas, "Save");
        expect(canvas.stored().map((t) => [t.id, t.through])).toEqual([["tickets", some("trend")], ["messages", none], ["response", none], ["notes", none]]);
    }, 30_000);

    test("a rows request sets how many rows it reaches, counting its own — past the last row the last — and is written back none", async () => {
        const canvas = await mountReach();
        const c = canvas.container;
        await canvas.asks({ key: "tickets", change: variant("rows", 9n) });
        expect([canvas.asked(), canvas.labels, drawn(c)]).toEqual([null, ["Resize Open tickets"], { reaching: ["tickets"], runs: [["detail", "trend", "notes"]] }]);
        await canvas.asks({ key: "tickets", change: variant("rows", 1n) });
        expect(drawn(c)).toEqual({ reaching: [], runs: [] });
        await history(canvas, "Undo");
        expect(drawn(c).runs).toEqual([["detail", "trend", "notes"]]);
    }, 30_000);

    test("a reach that would leave a row it reaches no room for its own tiles is held short, and one that changes nothing is no gesture", async () => {
        const canvas = await mountReach();
        await canvas.asks({ key: "tickets", change: variant("rows", 2n) });
        // The messages, 9 wide beside the tickets' 3, would hold 12 of the trend row's columns with them: held to their own row.
        await canvas.asks({ key: "messages", change: variant("rows", 2n) });
        await canvas.asks({ key: "tickets", change: variant("rows", 2n) });
        expect([canvas.labels, drawn(canvas.container).reaching]).toEqual([["Resize Open tickets"], ["tickets"]]);
    }, 30_000);

    test("a gesture that takes the last row a tile reaches keeps its reach to the rows left, in the same step: one Undo puts both back", async () => {
        const canvas = await mountReach();
        const c = canvas.container;
        await canvas.asks({ key: "tickets", change: variant("rows", 3n) });
        await clickTile(c, "notes");
        await key(c, { key: "Delete" }, "notes");
        expect([canvas.labels, drawn(c)]).toEqual([["Resize Open tickets", "Remove Notes"], { reaching: ["tickets"], runs: [["detail", "trend"]] }]);
        await history(canvas, "Save");
        expect(canvas.stored().find((t) => t.id === "tickets")!.through).toEqual(some("trend"));
    }, 30_000);

    test("one Undo of a removal that kept a reach puts back the tile and the reach it had", async () => {
        const canvas = await mountReach();
        const c = canvas.container;
        await canvas.asks({ key: "tickets", change: variant("rows", 3n) });
        await clickTile(c, "notes");
        await key(c, { key: "Delete" }, "notes");
        await history(canvas, "Undo");
        expect(drawn(c)).toEqual({ reaching: ["tickets"], runs: [["detail", "trend", "notes"]] });
    }, 30_000);

    test("a tile moved out of its row reaches nothing from where it lands", async () => {
        const canvas = await mountReach();
        const c = canvas.container;
        await canvas.asks({ key: "tickets", change: variant("rows", 2n) });
        await canvas.asks({ key: "tickets", change: variant("row", 3n) });
        expect([canvas.labels, drawn(c)]).toEqual([["Resize Open tickets", "Move Open tickets"], { reaching: [], runs: [] }]);
    }, 30_000);

    test("its bottom edge dragged more than 16px past its row's bottom reaches the row whose bottom is nearest the pointer: one gesture as it lets go", async () => {
        const canvas = await mountReach();
        const c = canvas.container;
        await clickTile(c, "tickets");
        // Each row 100px tall, 12px apart: the detail row's bottom at 100, the trend row's at 212, the notes' at 324.
        layOut(layRows(c));
        const handle = tileEl(c, "tickets").querySelector<HTMLElement>('[data-handle="height"]')!;
        expect(handle.getAttribute("title")).toBe("Drag to change height, or past the row to reach the rows below");
        await act(async () => {
            fireEvent.pointerDown(handle, { button: 0, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: 0, clientY: 100 });
            fireEvent.pointerMove(window, { button: -1, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: 0, clientY: 230 });
        });
        // While it holds, the rows it would reach are drawn joined, the guide at the trend row's bottom.
        expect(drawn(c).runs).toEqual([["detail", "trend"]]);
        expect(c.querySelector('[data-snap-grid-row="trend"] [data-snap-grid-guide]')).not.toBeNull();
        expect(canvas.labels).toEqual([]);
        await act(async () => {
            fireEvent.pointerUp(window, { button: 0, buttons: 0, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: 0, clientY: 230 });
        });
        await settle();
        expect([canvas.labels, drawn(c)]).toEqual([["Resize Open tickets"], { reaching: ["tickets"], runs: [["detail", "trend"]] }]);
    }, 30_000);

    test("a 12-column tile dragged past its row's bottom cannot reach and keeps plain height resizing", async () => {
        const canvas = await mountReach([
            { id: "hero", row: "top", through: none, span: 12n, height: none, name: "Hero" },
            { id: "notes", row: "notes", through: none, span: 12n, height: none, name: "Notes" },
        ]);
        const c = canvas.container;
        await clickTile(c, "hero");
        layOut(layRows(c));
        const frame = tileEl(c, "hero").firstElementChild as HTMLElement;
        Object.defineProperty(frame, "offsetHeight", { value: 100, configurable: true });
        const handle = tileEl(c, "hero").querySelector<HTMLElement>('[data-handle="height"]')!;
        await act(async () => {
            fireEvent.pointerDown(handle, { button: 0, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: 0, clientY: 100 });
            fireEvent.pointerMove(window, { button: -1, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: 0, clientY: 200 });
        });
        expect(drawn(c)).toEqual({ reaching: [], runs: [] });
        expect(c.querySelector('[data-snap-grid-row="notes"] [data-snap-grid-guide]')).toBeNull();
        await act(async () => {
            fireEvent.pointerUp(window, { button: 0, buttons: 0, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: 0, clientY: 200 });
        });
        await settle();
        await history(canvas, "Save");
        expect(canvas.stored()[0]!.through).toEqual(none);
        expect(canvas.stored()[0]!.height).toEqual(some(200n));
    }, 30_000);

    test("dropping a card into the empty space below a shorter tile beside a taller visual stacks them in one gesture, with atomic Undo and Save", async () => {
        const canvas = await mountReach([
            { id: "col", row: "r1", through: none, span: 4n, height: some(360n), name: "Column" },
            { id: "combo", row: "r1", through: none, span: 4n, height: some(200n), name: "Combo" },
            { id: "area", row: "r1", through: none, span: 4n, height: some(200n), name: "Area" },
        ]);
        const c = canvas.container;
        const row = c.querySelector<HTMLElement>('[data-snap-grid-row="r1"]')!;
        layOut(new Map<Element, { left: number; top: number; width: number; height: number }>([
            [row, { left: 0, top: 100, width: 1200, height: 360 }],
            [tileEl(c, "col"), { left: 0, top: 100, width: 392, height: 360 }],
            [tileEl(c, "combo"), { left: 404, top: 100, width: 392, height: 200 }],
            [tileEl(c, "area"), { left: 808, top: 100, width: 392, height: 200 }],
        ]));
        const card = canvas.getByTestId("reach-card-kpi");
        const letGo = await hold(card, row, { x: 600, y: 340 });
        expect(row.getAttribute("data-snap-grid-drop")).toBe("stack");
        expect(row.style.getPropertyValue("--snap-grid-stack-left")).toBe("404px");
        expect(row.style.getPropertyValue("--snap-grid-stack-width")).toBe("796px");
        expect(row.style.getPropertyValue("--snap-grid-stack-top")).toBe("200px");
        await letGo();

        expect(canvas.labels).toEqual(["Add kpi"]);
        expect(drawn(c)).toEqual({ reaching: ["col"], runs: [["r1", "row-1"]] });
        const added = tileEl(c, "kpi-1");
        expect(added.style.getPropertyValue("--snap-grid-column")).toBe("5");
        expect(added.style.getPropertyValue("--snap-grid-line")).toBe("2");
        expect(tileEl(c, "col").style.getPropertyValue("--snap-grid-lines")).toBe("2");

        // One Undo reverts both the added tile and `col`'s reach.
        await history(canvas, "Undo");
        expect(drawn(c)).toEqual({ reaching: [], runs: [] });
        expect(c.querySelector('[data-snap-grid-tile="kpi-1"]')).toBeNull();
        await history(canvas, "Redo");
        expect(drawn(c)).toEqual({ reaching: ["col"], runs: [["r1", "row-1"]] });
        await history(canvas, "Save");
        expect(canvas.stored().map((t) => [t.id, t.row, t.through])).toEqual([
            ["col", "r1", some("row-1")],
            ["combo", "r1", none],
            ["area", "r1", none],
            ["kpi-1", "row-1", none],
        ]);
    }, 30_000);

    test("dragging a sibling tile into the space below another tile in the same row stacks them beside the tall visual", async () => {
        const canvas = await mountReach([
            { id: "col", row: "r1", through: none, span: 4n, height: some(360n), name: "Column" },
            { id: "combo", row: "r1", through: none, span: 4n, height: some(200n), name: "Combo" },
            { id: "area", row: "r1", through: none, span: 4n, height: some(200n), name: "Area" },
        ]);
        const c = canvas.container;
        const row = c.querySelector<HTMLElement>('[data-snap-grid-row="r1"]')!;
        layOut(new Map<Element, { left: number; top: number; width: number; height: number }>([
            [row, { left: 0, top: 100, width: 1200, height: 360 }],
            [tileEl(c, "col"), { left: 0, top: 100, width: 392, height: 360 }],
            [tileEl(c, "combo"), { left: 404, top: 100, width: 392, height: 200 }],
            [tileEl(c, "area"), { left: 808, top: 100, width: 392, height: 200 }],
        ]));
        await drop(tileEl(c, "area"), row, { x: 600, y: 340 });

        expect(canvas.labels).toEqual(["Move Area"]);
        expect(drawn(c)).toEqual({ reaching: ["col"], runs: [["r1", "row-1"]] });
        expect(tileEl(c, "area").style.getPropertyValue("--snap-grid-column")).toBe("5");
        expect(tileEl(c, "area").style.getPropertyValue("--snap-grid-line")).toBe("2");
        await history(canvas, "Save");
        expect(canvas.stored().map((t) => [t.id, t.row, t.through])).toEqual([
            ["col", "r1", some("row-1")],
            ["combo", "r1", none],
            ["area", "row-1", none],
        ]);
    }, 30_000);

    test("stacking under a tile in an existing run extends the reaching visual to 3 rows and clamps the indicator before a right-side reaching visual", async () => {
        const canvas = await mountReach([
            { id: "combo", row: "r1", through: none, span: 4n, height: some(200n), name: "Combo" },
            { id: "col", row: "r1", through: some("r2"), span: 8n, height: none, name: "Column" },
            { id: "area", row: "r2", through: none, span: 4n, height: some(200n), name: "Area" },
        ]);
        const c = canvas.container;
        const r2 = c.querySelector<HTMLElement>('[data-snap-grid-row="r2"]')!;
        layOut(new Map<Element, { left: number; top: number; width: number; height: number }>([
            [r2, { left: 0, top: 312, width: 1200, height: 200 }],
            [tileEl(c, "area"), { left: 0, top: 312, width: 392, height: 200 }],
            [tileEl(c, "col"), { left: 404, top: 100, width: 796, height: 412 }],
        ]));
        const card = canvas.getByTestId("reach-card-kpi");
        const letGo = await hold(card, r2, { x: 200, y: 500 });
        expect(r2.getAttribute("data-snap-grid-drop")).toBe("stack");
        expect(r2.style.getPropertyValue("--snap-grid-stack-left")).toBe("0px");
        // Clamped before `col` (at left=404px) rather than spanning across the full 1200px row.
        expect(Number.parseFloat(r2.style.getPropertyValue("--snap-grid-stack-width"))).toBeLessThanOrEqual(404);
        await letGo();

        expect(drawn(c)).toEqual({ reaching: ["col"], runs: [["r1", "r2", "row-1"]] });
        expect(tileEl(c, "col").style.getPropertyValue("--snap-grid-lines")).toBe("3");
        expect(tileEl(c, "kpi-1").style.getPropertyValue("--snap-grid-column")).toBe("1");
        expect(tileEl(c, "kpi-1").style.getPropertyValue("--snap-grid-line")).toBe("3");
    }, 30_000);
});
