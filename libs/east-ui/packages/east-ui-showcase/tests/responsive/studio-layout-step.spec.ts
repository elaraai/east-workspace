/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Before and after the step to rows and columns (#1962 section 10, #1968 item 7): each Studio page stored before the
 * step, drawn by the release before, against the same page converted and laid out now, at a page area 1440 px wide.
 * Each tile stays within 40 px across and in width, and tiles one above the other stay so — but for what Reference 2
 * lists as not carried (the gap going from 12 to 20 px, edges going to grid lines, heights that no longer hold level
 * across a line, a centred tile sitting at the top).
 *
 * The boxes before were measured on the build before the layout change (commit `4ce22bec1`): each tile's visible box
 * against the page's area — a page's body widened to 1440 px, or the builder's canvas widened so the page's rows were
 * 1440 px — at a 1440 x 900 viewport, `[key, x, y, w, h]` in px. Heights are not compared: a page given no room height
 * now lays its shares out at their least size (L9), and before laid out px heights.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
import { canvasRoom, giveRoom, openBuilder, openEntry, readCanvas, readPage, steady, type TileBox } from "./snap-grid-measure";

const theme = LAYOUT_THEMES[0];

/** The page area both are compared at, in px. */
const AREA = 1440;
/** How far a tile may move across, or change its width, in px. */
const NEAR = 40;

/** A page as the release before drew it. */
interface Before {
    /** The example, and for a page opened in it, the page: `<example>-<page>`. */
    readonly id: string;
    /** A published page (`Studio.Page`) or the builder's canvas. */
    readonly kind: "page" | "builder";
    /** Each tile's visible box against the page's area: `[key, x, y, w, h]`. */
    readonly tiles: readonly (readonly [string, number, number, number, number])[];
}

// Measured on the build before the layout change (commit 4ce22bec1), at a 1440 px page area.
const BEFORE: readonly Before[] = [
    { id: "studioBuilder-Overview", kind: "builder", tiles: [["o-kpi", 0, 6, 1440, 98.8], ["o-trend", 0, 116.8, 956, 170], ["o-bars", 968, 116.8, 472, 170], ["o-board", 0, 298.8, 1440, 336]] },
    { id: "studioBuilder-Regional_rollup", kind: "builder", tiles: [["r-trend", 0, 6, 1440, 240], ["r-bars", 0, 258, 714, 200], ["r-visits", 726, 258, 714, 200]] },
    { id: "studioBuilder-Weekly_export", kind: "builder", tiles: [["w-orders", 0, 6, 1440, 320], ["w-roster", 0, 338, 1440, 240]] },
    { id: "studioBuilder", kind: "builder", tiles: [["a-kpi", 0, 6, 1440, 98.8], ["a-orders", 0, 116.8, 956, 240], ["a-bars", 968, 116.8, 472, 240], ["a-trend", 0, 368.8, 1440, 200]] },
    { id: "studioChartAxes", kind: "page", tiles: [["x-response", 0, 0, 1440, 240], ["x-priority", 0, 252, 472, 240], ["x-tickets", 484, 252, 472, 240], ["x-scatter", 968, 252, 472, 240]] },
    { id: "studioChartOptions", kind: "page", tiles: [["c-names", 0, 0, 472, 240], ["c-alone", 484, 0, 472, 240], ["c-columns", 968, 0, 472, 240], ["c-formats", 0, 252, 1440, 260]] },
    { id: "studioClicks-Region_orders", kind: "page", tiles: [["g-revenue", 0, 0, 714, 104], ["g-orders", 726, 0, 714, 104], ["g-records", 0, 116, 1440, 320]] },
    { id: "studioClicks", kind: "page", tiles: [["k-customers", 0, 0, 472, 300], ["k-months", 484, 0, 956, 300], ["k-margin", 0, 312, 472, 240], ["k-category", 484, 312, 472, 240], ["k-regions", 968, 312, 472, 240]] },
    { id: "studioComboNoValues", kind: "builder", tiles: [["nv-units", 0, 6, 1440, 461]] },
    { id: "studioComboSeries", kind: "page", tiles: [["cs-forecast", 0, 0, 1440, 340]] },
    { id: "studioConflicts", kind: "builder", tiles: [["a-kpi", 0, 6, 1440, 98.8], ["a-orders", 0, 116.8, 956, 240], ["a-bars", 968, 116.8, 472, 240], ["a-trend", 0, 368.8, 1440, 200]] },
    { id: "studioContent", kind: "builder", tiles: [["s-note", 0, 6, 1440, 79.8], ["s-revenue", 0, 97.8, 956, 240], ["s-top", 968, 97.8, 472, 240], ["s-kpi", 0, 349.8, 1440, 98.8], ["s-reasons", 0, 460.5, 956, 220], ["s-returned", 968, 460.5, 472, 220]] },
    { id: "studioDeck", kind: "page", tiles: [["d-lines", 0, 0, 835, 360], ["d-temperature", 847, 0, 593, 360]] },
    { id: "studioDeckBuilder", kind: "builder", tiles: [["d-lines", 0, 6, 835, 461], ["d-temperature", 847, 6, 593, 461]] },
    { id: "studioOpsConsole", kind: "page", tiles: [["o-kpi", 0, 0, 1440, 98.8], ["o-trend", 0, 110.8, 1440, 170], ["o-board", 0, 292.8, 1440, 336]] },
    { id: "studioOrderStatusPage", kind: "page", tiles: [["t-status", 0, 0, 472, 240], ["t-regions", 484, 0, 956, 240], ["t-carrier", 0, 252, 472, 240], ["t-records", 484, 252, 956, 240]] },
    { id: "studioSupportDesk", kind: "page", tiles: [["d-tickets", 0, 0, 351, 452], ["d-messages", 363, 0, 1077, 220], ["d-response", 363, 232, 1077, 220]] },
    { id: "studioVisuals", kind: "page", tiles: [["v-revenue", 0, 0, 472, 240], ["v-orders", 484, 0, 472, 240], ["v-share", 968, 0, 472, 240], ["v-months", 0, 252, 714, 240], ["v-customers", 726, 252, 714, 240], ["v-units", 0, 504, 472, 220], ["v-trend", 484, 504, 472, 220], ["v-scatter", 968, 504, 472, 220], ["v-combo", 0, 736, 714, 240], ["v-list", 726, 736, 714, 240], ["v-summary", 0, 988, 714, 300], ["v-pivot", 726, 988, 714, 300], ["v-records", 0, 1300, 1440, 320]] },
];

/** The builder's other pages, opened from its palette's Pages tab, and the tile each draws first. */
const OPENED: Readonly<Record<string, { readonly title: string; readonly first: string }>> = {
    "studioBuilder-Overview": { title: "Overview", first: "o-kpi" },
    "studioBuilder-Regional_rollup": { title: "Regional rollup", first: "r-trend" },
    "studioBuilder-Weekly_export": { title: "Weekly export", first: "w-orders" },
};

/** Opens a page as it was measured before, and reads each tile's visible box against its area, now. */
async function measureNow(page: Page, before: Before): Promise<readonly TileBox[]> {
    const example = before.id.split("-")[0]!;
    if (before.kind === "builder") {
        const { builder } = await openBuilder(page, example);
        const opened = OPENED[before.id];
        if (opened !== undefined) {
            const pane = builder.locator("[data-frame-slot='start']");
            await pane.getByRole("tab", { name: "Pages" }).click();
            await settled(page);
            await pane.getByText(opened.title, { exact: true }).first().click();
            await expect(builder.locator(`[data-snap-grid-tile="${opened.first}"]`)).toBeVisible({ timeout: 30_000 });
        }
        // The canvas a page area of 1440 px wide: its room, the area and half a gap each side (L3).
        await canvasRoom(builder, AREA + 20);
        return (await steady(page, () => readCanvas(builder))).tiles;
    }
    const entry = await openEntry(page, `e3/studio/studio/${example}`, theme);
    if (before.id === "studioClicks-Region_orders") await openRegionOrders(entry, page);
    await giveRoom(entry, AREA + 20, undefined, { exact: true });
    return (await steady(page, () => readPage(entry))).tiles;
}

/** Opens Region orders from the Customers page: a click on its regions chart's top bar, as studio-clicks.spec's C5 does. */
async function openRegionOrders(entry: Locator, page: Page): Promise<void> {
    await expect.poll(() => entry.locator("[data-studio-chart]").count(), { timeout: 60_000 }).toBe(3);
    await entry.locator('[data-snap-grid-cell="k-regions"]').scrollIntoViewIfNeeded();
    await settled(page);
    const at = await entry.locator('[data-snap-grid-cell="k-regions"] [data-studio-chart]').evaluate((el) => {
        const bars = [...el.querySelectorAll<SVGRectElement>("svg rect")].map((rect) => ({ box: rect.getBoundingClientRect(), fill: rect.getAttribute("fill") }))
            .filter((rect) => rect.fill !== null && rect.fill !== "transparent" && rect.fill !== "none" && rect.box.width > 4);
        const b = bars.sort((a, z) => a.box.top - z.box.top)[0]!.box;
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    });
    await page.mouse.click(at.x, at.y);
    await expect(entry.locator('[data-snap-grid-cell="g-records"]')).toBeVisible({ timeout: 30_000 });
    await settled(page);
}

/** Whether two spans overlap by more than a px. */
const overlap = (a0: number, a1: number, b0: number, b1: number): boolean => Math.min(a1, b1) - Math.max(a0, b0) > 1;

test.describe("section 10, item 7: a stored page before and after the step", () => {
    test.skip(({ isMobile }) => isMobile, "measured at a 1440 px page area");
    test.setTimeout(150_000);

    for (const before of BEFORE) {
        test(`section 10: ${before.id} keeps each tile within ${NEAR} px across and in width, and above and below as before`, async ({ page }) => {
            const now = await measureNow(page, before);
            const problems: string[] = [];
            const byKey = new Map(now.map((t) => [t.key, t]));
            for (const [key, x, , w] of before.tiles) {
                const t = byKey.get(key);
                if (t === undefined) { problems.push(`${key}: not drawn`); continue; }
                if (Math.abs(t.x - x) > NEAR) problems.push(`${key}: x ${t.x} (was ${x})`);
                if (Math.abs(t.w - w) > NEAR) problems.push(`${key}: width ${t.w} (was ${w})`);
            }
            // Of two tiles one over the other — their spans across overlapping — the one above stays above.
            for (const [ka, xa, ya, wa, ha] of before.tiles) {
                for (const [kb, xb, yb, wb] of before.tiles) {
                    if (ka === kb || !overlap(xa, xa + wa, xb, xb + wb) || ya + ha > yb + 1) continue;
                    const a = byKey.get(ka), b = byKey.get(kb);
                    if (a === undefined || b === undefined) continue;
                    if (a.y + a.h > b.y + 1) problems.push(`${ka} was above ${kb}; now ${ka} ends at ${a.y + a.h}, ${kb} starts at ${b.y}`);
                }
            }
            expect(problems, `the page now: ${JSON.stringify(now)}`).toEqual([]);
        });
    }
});
