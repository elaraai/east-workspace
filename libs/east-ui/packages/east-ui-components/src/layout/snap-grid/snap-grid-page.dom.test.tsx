/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The SnapGrid's page (#989, #1962): its cells drawn as nested boxes at the
 * sizes the layout model gives them in the room the page is given (L3), one
 * column under a phone's width (L8), and the wireframe — laid out in a
 * desktop's room and drawn at a scale. Geometry in a browser is the showcase
 * probe's; here, the variables the recipe reads.
 */

import { afterEach, describe, expect, test } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { none, some, variant } from "@elaraai/east";
import { system } from "../../theme/index.js";
import { SnapGridTiles } from "./index.js";
import type { SnapGridLayoutCell, SnapGridSizeValue } from "./page-layout.js";

afterEach(cleanup);

const share = (p: number): SnapGridSizeValue => variant("share", p);
const fixed = (px: number): SnapGridSizeValue => variant("fixed", BigInt(px));
const contentSize = (): SnapGridSizeValue => variant("content", null);

/** A tile, at the page's root unless it names its group. */
const tile = (key: string, width: SnapGridSizeValue, height: SnapGridSizeValue, parent?: string): SnapGridLayoutCell => ({
    key, parent: parent === undefined ? none : some(parent), width, height, direction: none, minWidth: none, minHeight: none, frame: true,
});

/** The rail; the charts row — the trend, 60%, beside the breakdown, 40% — 200 high; the board. */
const CELLS: SnapGridLayoutCell[] = [
    tile("kpi", share(100), fixed(100)),
    { key: "charts", parent: none, width: share(100), height: fixed(200), direction: some(variant("across", null)), minWidth: none, minHeight: none, frame: false },
    tile("trend", share(60), share(100), "charts"),
    tile("region", share(40), share(100), "charts"),
    tile("board", share(100), fixed(160)),
];

function page(props: { cells?: SnapGridLayoutCell[]; width?: string; wireframe?: boolean; scale?: number }): HTMLElement {
    const { container } = render(
        <ChakraProvider value={system}>
            <SnapGridTiles cells={props.cells ?? CELLS} width={props.width} wireframe={props.wireframe} scale={props.scale}
                content={(cell) => <span data-testid={`content-${cell.key}`}>{cell.key}</span>} />
        </ChakraProvider>,
    );
    return container;
}

const vars = (el: Element | null): [string, string] => {
    const style = (el as HTMLElement).style;
    return [style.getPropertyValue("--snap-grid-w"), style.getPropertyValue("--snap-grid-h")];
};
const cellEl = (c: HTMLElement, key: string) => c.querySelector(`[data-snap-grid-cell="${key}"]`);
const groupEl = (c: HTMLElement, key: string) =>
    [...c.querySelectorAll("[data-snap-grid-group]")].find((el) => el.getAttribute("data-snap-grid-group") === key) ?? null;

describe("the page", () => {
    test("each group and each tile is a box at its laid-out size, the gap in it; a page of several roots is a column keyed \"\"", () => {
        const c = page({ width: "1020px" });
        expect(groupEl(c, "")!.getAttribute("data-direction")).toBe("down");
        expect(vars(groupEl(c, ""))).toEqual(["1000px", "520px"]);
        expect(groupEl(c, "charts")!.getAttribute("data-direction")).toBe("across");
        expect(vars(groupEl(c, "charts"))).toEqual(["1000px", "220px"]);
        expect(vars(cellEl(c, "kpi"))).toEqual(["1000px", "120px"]);
        expect(vars(cellEl(c, "trend"))).toEqual(["600px", "220px"]);
        expect(vars(cellEl(c, "region"))).toEqual(["400px", "220px"]);
        expect(vars(cellEl(c, "board"))).toEqual(["1000px", "180px"]);
        // Nested as the tree is: the charts' tiles in its box.
        expect(groupEl(c, "charts")!.contains(cellEl(c, "trend"))).toBe(true);
        // The page at its margin, half the gap; the gap the recipe reads; the content drawn, framed.
        const body = c.querySelector<HTMLElement>("[data-snap-grid-body]")!;
        expect([body.style.getPropertyValue("--snap-grid-ox"), body.style.getPropertyValue("--snap-grid-oy")]).toEqual(["10px", "10px"]);
        expect(body.hasAttribute("data-stacked")).toBe(false);
        expect(c.querySelector<HTMLElement>("[data-snap-grid]")!.style.getPropertyValue("--snap-grid-gap")).toBe("20px");
        expect(cellEl(c, "trend")!.textContent).toBe("trend");
        expect(cellEl(c, "trend")!.hasAttribute("data-frame")).toBe(true);
    });

    test("a page wider than its whole cells is centred: the room's px past the last cell split either side", () => {
        const c = page({ width: "1050px" });
        const body = c.querySelector<HTMLElement>("[data-snap-grid-body]")!;
        // 1030 inside the margins: 1020 of whole cells, 5 either side.
        expect(body.style.getPropertyValue("--snap-grid-ox")).toBe("15px");
        expect(vars(groupEl(c, ""))).toEqual(["1020px", "520px"]);
    });

    test("under 480 px the page is one column: every tile in reading order, no group boxes, no laid-out sizes", () => {
        const c = page({ width: "400px" });
        const body = c.querySelector<HTMLElement>("[data-snap-grid-body]")!;
        expect(body.hasAttribute("data-stacked")).toBe(true);
        expect(c.querySelectorAll("[data-snap-grid-group]")).toHaveLength(0);
        expect([...c.querySelectorAll("[data-snap-grid-cell]")].map((el) => el.getAttribute("data-snap-grid-cell"))).toEqual(["kpi", "trend", "region", "board"]);
        expect(vars(cellEl(c, "trend"))).toEqual(["", ""]);
        // A share or content height is its content's own; a fixed one is kept.
        expect(cellEl(c, "trend")!.hasAttribute("data-auto-height")).toBe(true);
        expect(cellEl(c, "kpi")!.hasAttribute("data-auto-height")).toBe(false);
    });

    test("virtual-scroll mutations inside [data-table-scroll] do not trigger display: none (pageLetGo) or reset scrollTop, while content-sized tiles still re-measure (#1986)", async () => {
        const cells: SnapGridLayoutCell[] = [
            tile("records", share(100), fixed(320)),
            tile("autoTable", share(100), contentSize()),
        ];
        const { container } = render(
            <ChakraProvider value={system}>
                <SnapGridTiles
                    cells={cells}
                    width="1020px"
                    content={(cell) => (
                        <div>
                            <div data-testid={`header-${cell.key}`}>Header</div>
                            <div data-table-scroll="" data-testid={`scroll-${cell.key}`}>
                                <div data-testid={`rows-${cell.key}`} />
                            </div>
                        </div>
                    )}
                />
            </ChakraProvider>,
        );
        const body = container.querySelector<HTMLElement>("[data-snap-grid-body]")!;
        const fixedScroller = container.querySelector<HTMLElement>("[data-testid='scroll-records']")!;
        const autoScroller = container.querySelector<HTMLElement>("[data-testid='scroll-autoTable']")!;
        const fixedRows = container.querySelector<HTMLElement>("[data-testid='rows-records']")!;
        const autoRows = container.querySelector<HTMLElement>("[data-testid='rows-autoTable']")!;
        const autoHeader = container.querySelector<HTMLElement>("[data-testid='header-autoTable']")!;
        const autoCell = cellEl(container, "autoTable") as HTMLElement;

        // Track every time body.style.display is set to "none" after initial mount has settled.
        let hiddenCount = 0;
        const styleProto = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, "display");
        let curDisplay = body.style.display;
        Object.defineProperty(body.style, "display", {
            configurable: true,
            get: () => curDisplay,
            set: (val: string) => {
                if (val === "none") hiddenCount += 1;
                curDisplay = val;
                styleProto?.set?.call(body.style, val);
            },
        });

        // Simulate scrolled viewports inside both the fixed-height tile and the auto-height tile.
        fixedScroller.scrollTop = 280;
        autoScroller.scrollTop = 190;

        // Simulate TanStack Virtual recycling rows inside [data-table-scroll] on both tiles.
        await act(async () => {
            const r1 = document.createElement("div");
            r1.textContent = "row-20";
            fixedRows.append(r1);
            const r2 = document.createElement("div");
            r2.textContent = "row-40";
            autoRows.append(r2);
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        expect(hiddenCount).toBe(0);
        expect(fixedScroller.scrollTop).toBe(280);
        expect(autoScroller.scrollTop).toBe(190);

        // Mutating content OUTSIDE [data-table-scroll] on the content-sized tile DOES re-measure contentHeight
        // without calling pageLetGo (display: none).
        Object.defineProperty(autoCell, "offsetHeight", {
            configurable: true,
            get: () => (autoCell.style.height === "auto" ? 260 : 120),
        });
        await act(async () => {
            autoHeader.textContent = "Updated header";
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        expect(hiddenCount).toBe(0);
        expect(vars(autoCell)[1]).toBe("280px");
        expect(autoScroller.scrollTop).toBe(190);
    });
});

describe("the wireframe", () => {
    test("is laid out in a 1440 px room and drawn at its scale: widths a percent of the parent's, heights the px by the scale, the gap too", () => {
        const c = page({ wireframe: true, scale: 0.5 });
        // The page's root a share of the room's 900 high: its 880 inside the margins.
        expect(vars(groupEl(c, ""))).toEqual(["100%", "440px"]);
        expect(vars(cellEl(c, "kpi"))).toEqual(["100%", "60px"]);
        expect(vars(groupEl(c, "charts"))).toEqual(["100%", "110px"]);
        // The 1420 px page in whole cells: the trend's 60% is 860 of it, the breakdown the 560 left.
        expect(Number.parseFloat(vars(cellEl(c, "trend"))[0])).toBeCloseTo((860 / 1420) * 100, 6);
        expect(Number.parseFloat(vars(cellEl(c, "region"))[0])).toBeCloseTo((560 / 1420) * 100, 6);
        expect(vars(cellEl(c, "board"))).toEqual(["100%", "90px"]);
        expect(c.querySelector<HTMLElement>("[data-snap-grid]")!.style.getPropertyValue("--snap-grid-gap")).toBe("10px");
        // An outline: no content, no frame, nothing measured.
        expect(cellEl(c, "trend")!.textContent).toBe("");
        expect(cellEl(c, "trend")!.hasAttribute("data-frame")).toBe(false);
        expect(c.querySelector("[data-snap-grid]")!.getAttribute("data-snap-grid-variant")).toBe("wireframe");
    });

    test("with no scale and a box it cannot measure, it is drawn at a twelfth", () => {
        const c = page({ wireframe: true });
        expect(vars(cellEl(c, "kpi"))).toEqual(["100%", "10px"]);
    });

    test("a px width is its room: under 480 px, one column, each tile at its fixed or least height and its gap, by the scale", () => {
        const c = page({ wireframe: true, width: "400px", scale: 1 });
        expect(c.querySelector("[data-snap-grid-body]")!.hasAttribute("data-stacked")).toBe(true);
        expect(vars(cellEl(c, "kpi"))).toEqual(["100%", "120px"]);
        expect(vars(cellEl(c, "trend"))).toEqual(["100%", "40px"]);
    });

    test("with no cells it draws the blank page", () => {
        const c = page({ wireframe: true, cells: [] });
        expect([...c.querySelectorAll("[data-snap-grid-blank]")].map((el) => el.getAttribute("data-snap-grid-blank"))).toEqual(["band", "body"]);
    });
});
