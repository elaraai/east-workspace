/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * One column (#1962 L8, #1968 item 4): under 480 px, and at a width under the page's least width, every tile is the
 * page's width, in reading order, and the builder's readout says one column.
 *
 * The page's least width (L6) is the sum of its widest row's least boxes: `studioContent`'s revenue row built as
 * `across[ fixed(320), share, fixed(1100) ]` (`buildFixedWidths`) is two charts (least 200 px) and a list (least
 * 160 px), boxes 220 + 220 + 180 = 620 px — a room of 640 px holds it, one of 620 (an area of 600) does not.
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { LAYOUT_THEMES } from "./themes";
import { GAP, buildFixedWidths, canvasRoom, giveRoom, openBuilder, openEntry, readCanvas, readPage, steady, type CanvasGeometry } from "./snap-grid-measure";

const theme = LAYOUT_THEMES[0];

/**
 * Holds a canvas to one column: every tile's box (its visible size and the gap, L3) the page's width, from its left,
 * in reading order. The page's width is its box's content box: one column pads the page by half a gap.
 */
function oneColumn(g: CanvasGeometry, order: readonly string[]): void {
    expect(g.stacked, "one column").toBe(true);
    expect(g.tiles.map((t) => t.key), "every tile, in reading order").toEqual([...order]);
    for (const t of g.tiles) {
        expect.soft(t.x - GAP / 2, `${t.key}'s box starts at the page's left`).toBe(g.content.x);
        expect.soft(t.w + GAP, `${t.key}'s box is the page's width`).toBe(g.content.w);
    }
    for (let i = 1; i < g.tiles.length; i++) {
        expect.soft(g.tiles[i]!.y, `${g.tiles[i]!.key} under ${g.tiles[i - 1]!.key}`).toBeGreaterThanOrEqual(g.tiles[i - 1]!.y + g.tiles[i - 1]!.h);
    }
    expect(g.readout ?? "", "the readout").toContain("one column");
}

test.describe("L8: one column", () => {
    test.skip(({ isMobile }) => isMobile, "the desktop builder's canvas and a page, each given a narrow room");
    test.setTimeout(180_000);

    test("L8: under 480 px the builder's page is one column, in reading order, and the readout says so", async ({ page }) => {
        const { builder } = await openBuilder(page, "studioBuilder", 2200, theme);
        await canvasRoom(builder, 460);
        const g = await steady(page, () => readCanvas(builder));
        oneColumn(g, ["a-kpi", "a-orders", "a-bars", "a-trend"]);
    });

    test("L8: under 480 px a published page is one column, every tile its width, in reading order", async ({ page }) => {
        const entry = await openEntry(page, "e3/studio/studio/studioSupportDesk", theme);
        await giveRoom(entry, 460, undefined, { exact: true });
        const g = await steady(page, () => readPage(entry));
        expect(g.stacked, "one column").toBe(true);
        expect(g.tiles.map((t) => t.key), "every tile, in reading order").toEqual(["d-tickets", "d-messages", "d-response"]);
        // Each tile's box — its visible size and the gap (L3) — the page's width, from its left.
        for (const t of g.tiles) {
            expect.soft(t.x - GAP / 2, `${t.key}'s box starts at the page's left`).toBe(0);
            expect.soft(t.w + GAP, `${t.key}'s box is the page's width`).toBe(g.content);
        }
        for (let i = 1; i < g.tiles.length; i++) {
            expect.soft(g.tiles[i]!.y, `${g.tiles[i]!.key} under ${g.tiles[i - 1]!.key}`).toBeGreaterThanOrEqual(g.tiles[i - 1]!.y + g.tiles[i - 1]!.h);
        }
    });

    test("L8: at 620 px, under the page's least width of 640, the builder's page is one column; at 640 it is not", async ({ page }) => {
        const { builder } = await openBuilder(page, "studioContent", 2200, theme);
        const keys = await buildFixedWidths(page, builder);
        await canvasRoom(builder, 640);
        const wide = await steady(page, () => readCanvas(builder));
        expect(wide.stacked, "at 640 px the page is laid out across").toBe(false);
        await canvasRoom(builder, 620);
        const g = await steady(page, () => readCanvas(builder));
        oneColumn(g, ["s-note", keys.fixed320, keys.share, keys.fixed1100, "s-kpi", "s-reasons", "s-returned"]);
    });
});
