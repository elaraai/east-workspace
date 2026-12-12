/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Fixed widths on a narrower screen (#1962 L7, #1968 item 3): `across[ fixed(320), share, fixed(1100) ]` at 1366 and
 * 1024 px keeps the three side by side, the 320 holds and the 1100 gives way, as Reference 1's table 2 works out, and
 * the readout says fixed widths are squeezed; at every width from 320 to 2560 in steps of 160 the page scrolls no
 * wider than it is.
 *
 * The page is built in the builder as an author builds it (`buildFixedWidths`): in `studioContent`, the revenue chart
 * 320 px wide, its copy a share, the regions list 1100 px wide. The share is a chart (least 200 px), as table 2's is;
 * the room is the canvas's width.
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
import { buildFixedWidths, canvasRoom, openBuilder, readCanvas, steady, type CanvasGeometry, type TileBox } from "./snap-grid-measure";

const theme = LAYOUT_THEMES[0];

/** A tile of the canvas, by key. */
function tile(g: CanvasGeometry, key: string): TileBox {
    const found = g.tiles.find((t) => t.key === key);
    if (found === undefined) throw new Error(`no tile ${key} among ${g.tiles.map((t) => t.key).join(", ")}`);
    return found;
}

test.describe("L7: fixed widths on a narrower screen", () => {
    test.skip(({ isMobile }) => isMobile, "the desktop builder's canvas, given each room");
    test.setTimeout(240_000);

    /** Reference 1, table 2: each tile's visible width in a room of each width, and whether a fixed width gave way. */
    const TABLE_2 = [
        { room: 1920, widths: [320, 420, 1100], squeezed: false },
        { room: 1366, widths: [320, 200, 760], squeezed: true },
        { room: 1024, widths: [320, 200, 420], squeezed: true },
    ] as const;

    test("L7: across[fixed(320), share, fixed(1100)] at 1366 and 1024 px stays side by side, the 320 holding and the 1100 giving way, and says so", async ({ page }) => {
        const { builder } = await openBuilder(page, "studioContent", 2600, theme);
        const keys = await buildFixedWidths(page, builder);
        for (const row of TABLE_2) {
            await canvasRoom(builder, row.room);
            const g = await steady(page, () => readCanvas(builder));
            expect(g.room, "the canvas's room").toBe(row.room);
            const [a, b, c] = [tile(g, keys.fixed320), tile(g, keys.share), tile(g, keys.fixed1100)];
            expect.soft(g.stacked, `${row.room}: laid out across`).toBe(false);
            expect.soft([a.y, b.y, c.y], `${row.room}: the three side by side`).toEqual([a.y, a.y, a.y]);
            expect.soft(a.x < b.x && b.x < c.x, `${row.room}: in their order, left to right`).toBe(true);
            expect.soft([a.w, b.w, c.w], `${row.room}: Reference 1's table 2`).toEqual([...row.widths]);
            if (row.squeezed) expect.soft(g.readout ?? "", `${row.room}: the readout`).toContain("fixed widths squeezed");
            else expect.soft(g.readout ?? "", `${row.room}: the readout`).not.toContain("squeezed");
        }
    });

    test("L7: across[fixed(320), share, fixed(1100)] never scrolls sideways, at every width from 320 to 2560 px", async ({ page }) => {
        // Wide enough that the canvas's column holds a 2560 px canvas beside the builder's panes.
        const { builder } = await openBuilder(page, "studioContent", 3400, theme);
        await buildFixedWidths(page, builder);
        const wider: string[] = [];
        for (let w = 320; w <= 2560; w += 160) {
            await canvasRoom(builder, w);
            await settled(page);
            await expect.poll(async () => (await readCanvas(builder)).room).toBe(w);
            const g = await steady(page, () => readCanvas(builder));
            for (const [name, o] of Object.entries(g.scroll)) {
                if (o.scrollWidth > o.clientWidth) wider.push(`${w} px: the ${name} scrolls ${o.scrollWidth} wide in ${o.clientWidth}`);
            }
        }
        expect(wider).toEqual([]);
    });
});
