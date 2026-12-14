/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Every edge on the grid (#1962 L3, #1968 item 2): at each device width, 1440 and 1024 px, every visible edge of every
 * tile is half a gap plus a whole number of cells from the page area's edge; and with the grid drawn in the builder,
 * each edge lies on a drawn line.
 *
 * Half a gap, by L3: a node's box is on whole cells from the page area's edge, and (Reference 1) "a tile's visible
 * edges are half a gap inside its box". The grid's lines are where the visible edges are.
 *
 * A published page is given a room of each width (the showcase's example box gives it none of its own); the builder
 * is set to each design width (Desktop, Tablet). The page's area: on a page, where its body's content starts; in the
 * builder, the page's box (`[data-snap-grid-rows]`), on which the grid is drawn (`[data-snap-grid-bands]`).
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
import { CELL, designWidth, GAP, giveRoom, onCells, openBuilder, openEntry, readCanvas, readPage, steady, type TileBox } from "./snap-grid-measure";

const theme = LAYOUT_THEMES[0];

/**
 * Every visible edge of every tile that is not half a gap plus a whole number of cells from the area's edge: the edge,
 * and how far past a cell it lies. A left or top edge is half a gap inside its box's start, a right or bottom edge half
 * a gap inside its box's end (L3; Reference 1: "a tile's visible edges are half a gap inside its box").
 */
function offCells(tiles: readonly TileBox[]): string[] {
    const half = GAP / 2;
    const off: string[] = [];
    for (const t of tiles) {
        for (const [edge, v, box] of [["left", t.x, t.x - half], ["right", t.x + t.w, t.x + t.w + half], ["top", t.y, t.y - half], ["bottom", t.y + t.h, t.y + t.h + half]] as const) {
            if (!onCells(box)) off.push(`${t.key} ${edge} at ${v} (${((((v - half) % CELL) + CELL) % CELL)} px past half a gap plus whole cells)`);
        }
    }
    return off;
}

/** The published pages measured: each a different arrangement of rows and columns. */
const PAGES = ["studioSupportDesk", "studioVisuals", "studioClicks", "studioChartAxes"] as const;

test.describe("L3: every edge on the grid", () => {
    test.skip(({ isMobile }) => isMobile, "rooms of a desktop's and a tablet's width are given to the page");
    test.setTimeout(180_000);

    for (const width of [1440, 1024]) {
        test(`L3: at ${width} px every visible edge of a published page's tiles is half a gap plus a whole number of cells from its area's edge`, async ({ page }) => {
            const off: string[] = [];
            for (const name of PAGES) {
                const entry = await openEntry(page, `e3/studio/studio/${name}`, theme);
                await giveRoom(entry, width, 900, { exact: true });
                const g = await steady(page, () => readPage(entry));
                expect(g.stacked, `${name} is laid out across`).toBe(false);
                off.push(...offCells(g.tiles).map((o) => `${name}: ${o}`));
            }
            expect(off).toEqual([]);
        });
    }

    for (const [label, width] of [["Desktop", 1440], ["Tablet", 1024]] as const) {
        test(`L3: at ${label} (${width} px) every visible edge on the builder's canvas is half a gap plus a whole number of cells from the page's edge, and on a drawn line`, async ({ page }) => {
            const { builder } = await openBuilder(page, "studioContent");
            await designWidth(builder, label);
            await settled(page);
            const g = await steady(page, () => readCanvas(builder));
            expect(g.stacked, "laid out across").toBe(false);
            expect.soft(offCells(g.tiles), "every edge half a gap plus a whole number of cells from the page's edge").toEqual([]);
            // The drawn lines: a 1 px line every period from the first.
            expect(g.lines, "the grid is drawn").not.toBeNull();
            const lines = g.lines!;
            expect(lines.period, "a line every cell").toBe(CELL);
            const offLines: string[] = [];
            for (const t of g.tiles) {
                for (const [edge, v, from] of [["left", t.x, lines.x], ["right", t.x + t.w, lines.x], ["top", t.y, lines.y], ["bottom", t.y + t.h, lines.y]] as const) {
                    const past = (((v - from) % lines.period) + lines.period) % lines.period;
                    if (past > 1) offLines.push(`${t.key} ${edge} at ${v}, ${past} px past a drawn line`);
                }
            }
            expect(offLines, "every edge on a drawn line").toEqual([]);
        });
    }
});
