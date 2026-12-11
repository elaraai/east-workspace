/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * #1962's example, laid out to its room (#1968, item 1): `across[ list fixed(320), down[ table share(40), chart
 * share(60) ] ]` — the list keeps its width, the column takes the rest, the page fills its room's height, and the
 * table and the chart hold 40 and 60 of it (L2 to L5, L3).
 *
 * Two pages draw it: east-ui's `snapGridNested`, a bare SnapGrid whose sizes the specification's Reference 1 works out
 * (its table 1), and Studio's `studioSupportDesk`, the same page as Studio stores it, given a room by its host. The
 * showcase's example box gives no definite height, so each spec gives the page its room (`giveRoom`).
 *
 * A tile's box is its visible size plus the gap (L3): "the page's last tile ends within one cell of its room's
 * bottom" reads the box's bottom — the margin a room's leftover px make is split either side of the page's area, so a
 * visible edge may sit up to half a gap more.
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { LAYOUT_THEMES } from "./themes";
import { CELL, GAP, giveRoom, openEntry, readPage, steady, type PageGeometry, type TileBox } from "./snap-grid-measure";

const theme = LAYOUT_THEMES[0];

/** A tile of a page, by key. */
function tile(g: PageGeometry, key: string): TileBox {
    const found = g.tiles.find((t) => t.key === key);
    if (found === undefined) throw new Error(`no tile ${key} among ${g.tiles.map((t) => t.key).join(", ")}`);
    return found;
}

/** The invariants every room holds: the list 320 wide, the last tile at the room's bottom, nothing scrolling, the table 40% of the column to the grid. */
function holdsTheExample(g: PageGeometry, keys: { list: string; table: string; chart: string }): void {
    const list = tile(g, keys.list), table = tile(g, keys.table), chart = tile(g, keys.chart);
    expect(g.stacked, "laid out across, not as one column").toBe(false);
    expect(list.w, "the list keeps its fixed 320 px").toBe(320);
    // The column: the table's box over the chart's, its whole height.
    const columnBox = (chart.y + chart.h + GAP / 2) - (table.y - GAP / 2);
    const tableBox = table.h + GAP;
    expect(tableBox, `the table's box is 40% of the column's ${columnBox} px, to the nearest grid line (L4)`).toBe(Math.round((0.4 * columnBox) / CELL) * CELL);
    // The last tile's box ends within one cell of the room's bottom.
    const last = g.tiles.reduce((a, t) => (t.y + t.h > a.y + a.h ? t : a));
    const boxBottom = g.area.y + last.y + last.h + GAP / 2;
    expect(g.room.h - boxBottom, `the last tile (${last.key}) ends within one cell of the room's bottom`).toBeGreaterThanOrEqual(0);
    expect(g.room.h - boxBottom, `the last tile (${last.key}) ends within one cell of the room's bottom`).toBeLessThanOrEqual(CELL);
    // Nothing scrolls: the page, nor the room it is given.
    for (const [name, o] of Object.entries(g.scroll)) {
        expect(o.scrollWidth, `${name} scrolls no wider than it is`).toBeLessThanOrEqual(o.clientWidth);
        expect(o.scrollHeight, `${name} scrolls no taller than it is`).toBeLessThanOrEqual(o.clientHeight);
    }
}

test.describe("#1962's example laid out to its room (L2 to L5, L3)", () => {
    test.skip(({ isMobile }) => isMobile, "a room of a desktop's size is given to the page; the phone's own layout is studio-phone's");
    test.setTimeout(120_000);

    /** Reference 1, table 1: each tile's visible size, in a bare room of each size. */
    const TABLE_1 = [
        { room: [1280, 720], tickets: [320, 680], messages: [900, 260], response: [900, 400] },
        { room: [1920, 1080], tickets: [320, 1040], messages: [1540, 400], response: [1540, 620] },
        { room: [2560, 1440], tickets: [320, 1400], messages: [2180, 540], response: [2180, 840] },
    ] as const;

    for (const row of TABLE_1) {
        const [w, h] = row.room;
        test(`L2 to L5: snapGridNested in a bare ${w} x ${h} room is Reference 1's table 1`, async ({ page }) => {
            const entry = await openEntry(page, "layout/snap-grid/snapGridNested", theme);
            await giveRoom(entry, w, h, { exact: true });
            const g = await steady(page, () => readPage(entry));
            expect(g.room, "the page's room").toEqual({ w, h });
            const size = (key: string) => { const t = tile(g, key); return [t.w, t.h]; };
            expect(size("open-tickets"), "the list").toEqual([...row.tickets]);
            expect(size("ticket-messages"), "the table").toEqual([...row.messages]);
            expect(size("response-times"), "the chart").toEqual([...row.response]);
            holdsTheExample(g, { list: "open-tickets", table: "ticket-messages", chart: "response-times" });
        });
    }

    /**
     * Studio's page, its host's box given each room. Measured by hand on the new build (#1968's handoff): a 1280 x 720
     * box lays the page's grid out 1238 x 638, its area 1200 x 600 centred, 19 px either side; at 2560 x 1440 the box's
     * grid is 2518 x 1358.
     */
    const STUDIO = [
        { room: [1280, 720], grid: { w: 1238, h: 638 }, area: { x: 19, y: 19, w: 1200, h: 600 }, list: [320, 580], table: [840, 220], chart: [840, 340] },
        { room: [1920, 1080], grid: undefined, area: undefined, list: undefined, table: undefined, chart: undefined },
        { room: [2560, 1440], grid: { w: 2518, h: 1358 }, area: undefined, list: [320, 1300], table: [2120, 500], chart: [2120, 780] },
    ] as const;

    for (const row of STUDIO) {
        const [w, h] = row.room;
        test(`L2 to L5: studioSupportDesk in a ${w} x ${h} room keeps its list, fills the room and holds 40 / 60`, async ({ page }) => {
            const entry = await openEntry(page, "e3/studio/studio/studioSupportDesk", theme);
            await giveRoom(entry, w, h);
            const g = await steady(page, () => readPage(entry));
            if (row.grid !== undefined) expect(g.room, "the page's grid").toEqual(row.grid);
            if (row.area !== undefined) expect(g.area, "the page's area, centred in its grid").toEqual(row.area);
            const size = (key: string) => { const t = tile(g, key); return [t.w, t.h]; };
            if (row.list !== undefined) expect(size("d-tickets"), "the list").toEqual([...row.list]);
            if (row.table !== undefined) expect(size("d-messages"), "the table").toEqual([...row.table]);
            if (row.chart !== undefined) expect(size("d-response"), "the chart").toEqual([...row.chart]);
            holdsTheExample(g, { list: "d-tickets", table: "d-messages", chart: "d-response" });
        });
    }

    test("L9: studioSupportDesk in the showcase's box, which gives no height, takes its least height", async ({ page }) => {
        const entry = await openEntry(page, "e3/studio/studio/studioSupportDesk", theme);
        const g = await steady(page, () => readPage(entry));
        // A share's least height: a table's 160, a chart's 140; the list's column the two boxes high.
        expect(tile(g, "d-messages").h, "the table at its least height").toBe(160);
        expect(tile(g, "d-response").h, "the chart at its least height").toBe(140);
        expect(tile(g, "d-tickets").w, "the list keeps its fixed 320 px").toBe(320);
        for (const [name, o] of Object.entries(g.scroll)) expect(o.scrollWidth, `${name} scrolls no wider than it is`).toBeLessThanOrEqual(o.clientWidth);
    });
});
