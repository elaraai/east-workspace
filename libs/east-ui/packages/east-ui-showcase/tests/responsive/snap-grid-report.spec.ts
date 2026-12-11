/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A report scrolls down (#1962 L7, #1968 item 5): a column of fixed heights taller than its room — each holds its
 * height, and the page scrolls down, never sideways.
 *
 * `studioOrderStatusPage` is two rows of tiles each 240 px high — boxes 260 + 260 px. Its host gives it a room 300 px
 * high that scrolls what overflows it, as an app's main area does.
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { LAYOUT_THEMES } from "./themes";
import { giveRoom, openEntry, readPage, steady } from "./snap-grid-measure";

const theme = LAYOUT_THEMES[0];

test.describe("L7: a report scrolls down", () => {
    test.skip(({ isMobile }) => isMobile, "a room of a desktop's width is given to the page");
    test.setTimeout(120_000);

    test("L7: a column of fixed heights taller than its room holds each height and scrolls down, never sideways", async ({ page }) => {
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
});
