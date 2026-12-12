/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A page of fixed heights in a room shorter than it (#1962 L7, #1968 item 5). Where its tiles' least heights fit the
 * room the fixed heights give way together, and the page is as tall as its room; where they do not — a report, read
 * down — each holds its height, and the page scrolls down, never sideways.
 *
 * `studioOrderStatusPage` is two rows of tiles each 240 px high — boxes 260 + 260 px — whose least boxes are 180 px
 * each: a list or a table 160 px high beside a chart. Its host gives it a room that scrolls what overflows it, as an
 * app's main area does: 300 px high, under the 360 its least heights take, and 460 px high — an area of 440, between
 * that and the 520 its heights are written at.
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { LAYOUT_THEMES } from "./themes";
import { giveRoom, openEntry, readPage, steady } from "./snap-grid-measure";

const theme = LAYOUT_THEMES[0];

test.describe("L7: a page of fixed heights in a room shorter than it", () => {
    test.skip(({ isMobile }) => isMobile, "a room of a desktop's width is given to the page");
    test.setTimeout(120_000);

    test("L7: a column of fixed heights whose tiles' least heights are taller than its room holds each height and scrolls down, never sideways", async ({ page }) => {
        const entry = await openEntry(page, "e3/studio/studio/studioOrderStatusPage", theme);
        await giveRoom(entry, 1000, 300, { scrolls: true });
        const g = await steady(page, () => readPage(entry));
        expect(g.stacked, "laid out across").toBe(false);
        expect(g.tiles.length, "its four tiles").toBe(4);
        for (const t of g.tiles) expect.soft(t.h, `${t.key} holds its fixed 240 px`).toBe(240);
        const host = g.scroll.host;
        expect(host.scrollHeight, "the room scrolls down").toBeGreaterThan(host.clientHeight);
        for (const [name, o] of Object.entries(g.scroll)) expect(o.scrollWidth, `the ${name} scrolls no wider than it is`).toBeLessThanOrEqual(o.clientWidth);
    });

    test("L7: fixed heights taller than a room that holds their tiles' least heights give way together, and the page fits its room with nothing to scroll", async ({ page }) => {
        const entry = await openEntry(page, "e3/studio/studio/studioOrderStatusPage", theme);
        await giveRoom(entry, 1000, 460, { exact: true, scrolls: true });
        const g = await steady(page, () => readPage(entry));
        expect(g.stacked, "laid out across").toBe(false);
        expect(g.tiles.length, "its four tiles").toBe(4);
        expect([g.room.h, g.area.h], "the page's room, and its area").toEqual([460, 440]);
        // Two rows in an area of 440 px: boxes 220 + 220, each tile its box less the gap.
        for (const t of g.tiles) expect.soft(t.h, `${t.key} gives way from 240 px to 200`).toBe(200);
        expect(Math.max(...g.tiles.map((t) => t.y + t.h)), "the last row ends at the area's foot, half a gap inside its box").toBe(g.area.h - 10);
        for (const [name, o] of Object.entries(g.scroll)) {
            expect(o.scrollHeight, `the ${name} has nothing to scroll down`).toBeLessThanOrEqual(o.clientHeight);
            expect(o.scrollWidth, `the ${name} scrolls no wider than it is`).toBeLessThanOrEqual(o.clientWidth);
        }
    });
});
