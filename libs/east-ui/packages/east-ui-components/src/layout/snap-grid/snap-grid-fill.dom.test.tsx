/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Opt-in last-row vertical fill on {@link SnapGridTiles} and {@link SnapGridEditor}.
 */

import { describe, expect, test } from "vitest";
import { render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import {
    ArrayType, East, IntegerType, OptionType, StringType, StructType, none, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { SnapGrid, State, Text, UIComponentType } from "@elaraai/east-ui/internal";
import { system } from "../../theme/index.js";
import { getRegisteredPlatformImplementations } from "../../platform/registry.js";
import { DragLayerProvider } from "../../dnd/drag-layer";
import { SnapGridTiles, type SnapGridLayoutCell, type SnapGridValue } from "./index.js";
import { SnapGridEditor } from "./editor.js";
import { wrappedLines } from "./run.js";
import { canvasTestSetup, settle } from "./snap-grid-editing.test-utils.js";

canvasTestSetup();

const top = variant("top", null);
const stretch = variant("stretch", null);

const Tile = StructType({ id: StringType, row: StringType, through: OptionType(StringType), span: IntegerType, height: OptionType(IntegerType), name: StringType });
type TileValue = ValueTypeOf<typeof Tile>;
const Tiles = ArrayType(Tile);

async function mountEditor(seed: readonly TileValue[], fillLastRow?: boolean, align: typeof top | typeof stretch = stretch) {
    const rows = seed.map((t) => ({ ...t }));
    const program = East.compile(East.function([], UIComponentType, ($) => {
        const tiles = $.const(State.bind([Tiles], `snap-grid-fill.${Math.random()}`, rows));
        return SnapGrid.Root(tiles, {
            cell: (t) => SnapGrid.cell({ key: t.id, row: t.row, through: t.through, span: t.span, height: t.height, align, label: some(t.name), content: Text.Root(t.name) }),
            guides: true,
            id: "fill-canvas",
            edit: { key: "id", row: "row", span: "span", height: "height", through: "through" },
            editing: { onUpdate: tiles.write },
        });
    }), getRegisteredPlatformImplementations()) as () => ValueTypeOf<typeof UIComponentType>;
    const ui = program();
    if (ui.type !== "SnapGrid") throw new Error(`Expected SnapGrid, got ${ui.type}`);
    const value = ui.value as SnapGridValue;
    const utils = render(
        <ChakraProvider value={system}>
            <DragLayerProvider>
                <SnapGridEditor value={value} storageKey="snap-grid-fill" fillLastRow={fillLastRow} />
            </DragLayerProvider>
        </ChakraProvider>,
    );
    await settle();
    return utils;
}

describe("wrappedLines", () => {
    test("matches 12-column CSS Grid auto-placement", () => {
        expect(wrappedLines([])).toBe(0);
        expect(wrappedLines([12])).toBe(1);
        expect(wrappedLines([8, 4])).toBe(1);
        expect(wrappedLines([6, 6, 6])).toBe(2);
        expect(wrappedLines([6, 12])).toBe(2);
        expect(wrappedLines([4, 4, 4, 4])).toBe(2);
    });
});

describe("SnapGridTiles fillLastRow", () => {
    const multiRow: SnapGridLayoutCell[] = [
        { key: "kpi", row: "r1", span: 12n, height: none, align: top, frame: true },
        { key: "a", row: "r2", span: 6n, height: some(320n), align: stretch, frame: true },
        { key: "b", row: "r2", span: 6n, height: some(320n), align: top, frame: true },
        { key: "c", row: "r2", span: 6n, height: some(320n), align: stretch, frame: true },
    ];

    test("defaults off and leaves no fill markers in the DOM", () => {
        const { container } = render(
            <ChakraProvider value={system}>
                <SnapGridTiles cells={multiRow} content={(cell) => <span>{cell.key}</span>} />
            </ChakraProvider>,
        );
        expect(container.querySelector("[data-fill-last-row]")).toBeNull();
        expect(container.querySelector("[data-snap-grid-last]")).toBeNull();
    });

    test("marks the root and only the standalone last row with responsive line counts", () => {
        const { container } = render(
            <ChakraProvider value={system}>
                <SnapGridTiles cells={multiRow} fillLastRow content={(cell) => <span>{cell.key}</span>} />
            </ChakraProvider>,
        );
        expect(container.querySelector("[data-snap-grid]")!.hasAttribute("data-fill-last-row")).toBe(true);
        const r1 = container.querySelector('[data-snap-grid-row="r1"]')!;
        const r2 = container.querySelector('[data-snap-grid-row="r2"]')!;
        expect(r1.hasAttribute("data-snap-grid-last")).toBe(false);
        expect(r2.hasAttribute("data-snap-grid-last")).toBe(true);
        // Three 6-col cells: 2 lines wide (6+6, 6), 3 lines medium (12, 12, 12), 3 lines narrow.
        expect([
            r2.getAttribute("data-snap-grid-lines-wide"),
            r2.getAttribute("data-snap-grid-lines-medium"),
            r2.getAttribute("data-snap-grid-lines-narrow"),
        ]).toEqual(["2", "3", "3"]);
    });

    test("marks a run when it contains the last row, and only the trailing row when one follows the run", () => {
        const runLast: SnapGridLayoutCell[] = [
            { key: "tickets", row: "detail", through: some("trend"), span: 3n, height: none, align: top, frame: true },
            { key: "messages", row: "detail", span: 9n, height: some(200n), align: top, frame: true },
            { key: "response", row: "trend", span: 9n, height: some(200n), align: stretch, frame: true },
        ];
        const first = render(
            <ChakraProvider value={system}>
                <SnapGridTiles cells={runLast} fillLastRow content={(cell) => <span>{cell.key}</span>} />
            </ChakraProvider>,
        ).container;
        const run = first.querySelector('[data-snap-grid-run="detail"]')!;
        expect(run.hasAttribute("data-snap-grid-last")).toBe(true);
        // Wide: 2 lines; medium: [6, 12] -> 2 + [12] -> 1 = 3 lines; narrow: 3 cells = 3 lines.
        expect([
            run.getAttribute("data-snap-grid-lines-wide"),
            run.getAttribute("data-snap-grid-lines-medium"),
            run.getAttribute("data-snap-grid-lines-narrow"),
        ]).toEqual(["2", "3", "3"]);

        const runThenRow: SnapGridLayoutCell[] = [
            ...runLast,
            { key: "foot", row: "notes", span: 12n, height: some(180n), align: stretch, frame: true },
        ];
        const second = render(
            <ChakraProvider value={system}>
                <SnapGridTiles cells={runThenRow} fillLastRow content={(cell) => <span>{cell.key}</span>} />
            </ChakraProvider>,
        ).container;
        expect(second.querySelector('[data-snap-grid-run="detail"]')!.hasAttribute("data-snap-grid-last")).toBe(false);
        const foot = second.querySelector('[data-snap-grid-row="notes"]')!;
        expect(foot.hasAttribute("data-snap-grid-last")).toBe(true);
        expect([
            foot.getAttribute("data-snap-grid-lines-wide"),
            foot.getAttribute("data-snap-grid-lines-medium"),
            foot.getAttribute("data-snap-grid-lines-narrow"),
        ]).toEqual(["1", "1", "1"]);
    });

    test("is ignored in wireframe mode", () => {
        const { container } = render(
            <ChakraProvider value={system}>
                <SnapGridTiles cells={multiRow} wireframe fillLastRow content={(cell) => <span>{cell.key}</span>} />
            </ChakraProvider>,
        );
        expect(container.querySelector("[data-fill-last-row]")).toBeNull();
        expect(container.querySelector("[data-snap-grid-last]")).toBeNull();
    });
});

describe("SnapGridEditor fillLastRow", () => {
    const standalone: readonly TileValue[] = [
        { id: "kpi", row: "r1", through: none, span: 12n, height: none, name: "KPI" },
        { id: "table", row: "r2", through: none, span: 12n, height: some(320n), name: "Orders" },
    ];
    const reaching: readonly TileValue[] = [
        { id: "tickets", row: "detail", through: some("trend"), span: 3n, height: none, name: "Tickets" },
        { id: "messages", row: "detail", through: none, span: 9n, height: some(200n), name: "Messages" },
        { id: "response", row: "trend", through: none, span: 9n, height: some(200n), name: "Response" },
    ];

    test("defaults off with no fill markers", async () => {
        const { container } = await mountEditor(standalone);
        expect(container.querySelector("[data-fill-last-row]")).toBeNull();
        expect(container.querySelector("[data-snap-grid-last]")).toBeNull();
    }, 30_000);

    test("marks editor, viewport, and only the standalone last row when it has a stretched tile", async () => {
        const { container } = await mountEditor(standalone, true);
        expect(container.querySelector("[data-snap-grid-editor]")!.hasAttribute("data-fill-last-row")).toBe(true);
        expect(container.querySelector("[data-snap-grid-canvas]")!.parentElement!.hasAttribute("data-fill-last-row")).toBe(true);
        expect(container.querySelector('[data-snap-grid-row="r1"]')!.hasAttribute("data-snap-grid-last")).toBe(false);
        const r2 = container.querySelector('[data-snap-grid-row="r2"]')!;
        expect([r2.hasAttribute("data-snap-grid-last"), r2.getAttribute("data-snap-grid-lines")]).toEqual([true, "1"]);
        expect(container.querySelector("[data-snap-grid-end]")!.hasAttribute("data-snap-grid-fill")).toBe(false);
    }, 30_000);

    test("leaves a top-aligned last row at natural height and hands leftover drop space to the end zone", async () => {
        const { container } = await mountEditor(standalone, true, top);
        expect(container.querySelector('[data-snap-grid-row="r2"]')!.hasAttribute("data-snap-grid-last")).toBe(false);
        expect(container.querySelector("[data-snap-grid-end]")!.hasAttribute("data-snap-grid-fill")).toBe(true);
    }, 30_000);

    test("marks the last run — not its inner row frames — when a reaching tile ends on the last row", async () => {
        const { container } = await mountEditor(reaching, true);
        const run = container.querySelector('[data-snap-grid-run="detail"]')!;
        expect([run.hasAttribute("data-snap-grid-last"), run.getAttribute("data-snap-grid-lines")]).toEqual([true, "2"]);
        for (const frame of run.querySelectorAll("[data-snap-grid-frame]")) {
            expect(frame.hasAttribute("data-snap-grid-last")).toBe(false);
        }
    }, 30_000);
});
