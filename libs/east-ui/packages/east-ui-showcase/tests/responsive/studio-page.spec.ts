/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Studio's page, measured in a real browser (#993, #1962): given 390px,
 * under 480, the page is one column, every tile the page's width in reading
 * order (F4, L8); and a chart that fills its parent, in a tile sized by its
 * content, takes its natural height rather than collapsing, the tile rounded
 * up to a whole cell (L2). Every measurement is polled until it holds, on a
 * page at rest.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test studio-page --project desktop`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";

/** Open a Studio page example and return its first grid, at rest. */
async function openPage(page: Page, name: string): Promise<Locator> {
    await page.goto(`/?theme=light#e3/studio/page/${name}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#e3/studio/page/${name}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const grid = entry.locator("[data-snap-grid]").first();
    await expect(grid).toBeVisible({ timeout: 20_000 });
    await settled(page);
    return grid;
}

test.describe("Studio page (#993)", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "measured once, at the desktop width; the grid's width is set per case");

    test("F4: given 390px the page is one column, every tile the page's width, in reading order (L8)", async ({ page }) => {
        const grid = await openPage(page, "studioPage");
        // The page given 390px: it lays itself out to its own box's width (#1962).
        await grid.evaluate((root) => { const el = root as HTMLElement; el.style.width = "390px"; el.style.maxWidth = "390px"; });
        await expect.poll(() => grid.evaluate((root) => {
            const page = root.querySelector("[data-snap-grid-body]")!.getBoundingClientRect();
            const gap = Number.parseFloat(getComputedStyle(root).getPropertyValue("--snap-grid-gap"));
            const cells = [...root.querySelectorAll("[data-snap-grid-cell]")].map((el) => el.getBoundingClientRect());
            // Each tile's box is the page's width: its visible box half a gap inside it on each side (L3).
            return {
                column: root.querySelector("[data-snap-grid-body]")!.hasAttribute("data-stacked"),
                boxes: cells.map((b) => Math.round(b.width + gap)), inside: cells.every((b) => Math.abs(b.left - page.left - gap / 2) <= 0.5),
                ordered: cells.every((b, i) => i === 0 || b.top > cells[i - 1]!.top),
            };
        })).toEqual({ column: true, boxes: [390, 390, 390], inside: true, ordered: true });
    });

    test("a chart that fills, in a tile sized by its content, takes its natural height, the tile rounded up to a whole cell (L2)", async ({ page }) => {
        const grid = await openPage(page, "studioPage");
        await expect.poll(() => grid.evaluate((root) => {
            const cell = root.querySelector('[data-snap-grid-cell="c-trend"]')!;
            const svg = cell.querySelector("svg");
            const plot = svg === null ? 0 : Math.round(svg.getBoundingClientRect().height);
            // Its natural plot is 134px; the tile is its content's height rounded up to a cell, which the plot fills.
            return { auto: cell.hasAttribute("data-auto-height"), wholeCells: Math.round(cell.getBoundingClientRect().height) % 20 === 0, plot: plot >= 134 && plot < 134 + 20 };
        })).toEqual({ auto: true, wholeCells: true, plot: true });
    });
});
