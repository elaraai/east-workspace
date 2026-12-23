/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Handles land on the grid (#1962 L15, #1968 item 6): a drag by each of the three handles — the width handle, the
 * height handle and the corner — ends with the tile's edge on a grid line; a drag of less than half a cell writes
 * nothing, so it adds no step to the history and Undo stays disabled.
 *
 * On the grid as the layout draws its edges (L3): an edge moves by whole cells, and its box's edge — the visible
 * edge and half the gap — is a whole number of cells from the page's edge.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
import { CELL, GAP, onCells, openBuilder, readCanvas, selectTile, steady, type TileBox } from "./snap-grid-measure";

const theme = LAYOUT_THEMES[0];
/** The tile dragged: in a row beside another, a share wide and a fixed height. */
const KEY = "a-orders";

/** The builder's Undo. */
const undo = (builder: Locator) => builder.locator("[data-frame-slot='toolbar']").getByRole("button", { name: "Undo", exact: true });

/** The tile's visible box against the page's. */
async function boxOf(page: Page, builder: Locator): Promise<TileBox> {
    const g = await steady(page, () => readCanvas(builder));
    return g.tiles.find((t) => t.key === KEY)!;
}

/** Drags a handle of the selected tile by (dx, dy) px, in steps, and lets go. */
async function drag(page: Page, builder: Locator, handle: string, dx: number, dy: number): Promise<void> {
    const h = (await builder.locator(`[data-snap-grid-tile="${KEY}"] > [data-handle="${handle}"]`).boundingBox())!;
    const at = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + dx, at.y + dy, { steps: 8 });
    await page.mouse.up();
    await settled(page);
}

test.describe("L15: the three handles land on the grid", () => {
    test.skip(({ isMobile }) => isMobile, "the desktop canvas's handles");
    test.setTimeout(120_000);

    // The width handle drawn right, into the room its neighbour gives; the height handle drawn up: the tile is as tall as its
    // row, which is as far as a tile grows across its group (L15's `sizeBy`).
    for (const [handle, dx, dy] of [["span", 47, 0], ["height", 0, -47], ["both", 47, -47]] as const) {
        test(`L15: a drag by the ${handle} handle ends with the tile's edge on a grid line`, async ({ page }) => {
            const { builder } = await openBuilder(page, "studioBuilder", 2200, theme);
            await selectTile(page, builder, KEY);
            const before = await boxOf(page, builder);
            await drag(page, builder, handle, dx, dy);
            const after = await boxOf(page, builder);
            await expect(undo(builder), "the drag is a step in the history").toBeEnabled();
            if (dx !== 0) {
                const right = after.x + after.w;
                expect.soft(right - (before.x + before.w), "the right edge moved").not.toBe(0);
                expect.soft(onCells(right - (before.x + before.w)), `the right edge moved by whole cells (${right - (before.x + before.w)} px)`).toBe(true);
                expect.soft(onCells(right + GAP / 2), `the right edge's box on a grid line (${right + GAP / 2} px from the page's edge)`).toBe(true);
            }
            if (dy !== 0) {
                const bottom = after.y + after.h;
                expect.soft(bottom - (before.y + before.h), "the bottom edge moved").not.toBe(0);
                expect.soft(onCells(bottom - (before.y + before.h)), `the bottom edge moved by whole cells (${bottom - (before.y + before.h)} px)`).toBe(true);
                expect.soft(onCells(bottom + GAP / 2), `the bottom edge's box on a grid line (${bottom + GAP / 2} px from the page's edge)`).toBe(true);
            }
        });
    }

    test(`L15: a drag of less than half a cell (${CELL / 2 - 2} px) adds no step to the history`, async ({ page }) => {
        const { builder } = await openBuilder(page, "studioBuilder", 2200, theme);
        await selectTile(page, builder, KEY);
        await expect(undo(builder), "nothing to undo yet").toBeDisabled();
        const before = await boxOf(page, builder);
        for (const [handle, dx, dy] of [["span", CELL / 2 - 2, 0], ["height", 0, -(CELL / 2 - 2)], ["both", CELL / 2 - 2, -(CELL / 2 - 2)]] as const) {
            await drag(page, builder, handle, dx, dy);
            await expect(undo(builder), `a ${handle} drag under half a cell writes nothing`).toBeDisabled();
        }
        expect(await boxOf(page, builder), "the tile where it was").toEqual(before);
    });
});
