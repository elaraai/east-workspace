/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Studio SnapGrid virtual scrolling (#1986) and AlertOpenedBanner vertical
 * spacing (#1987) invariants in a real browser:
 * - #1986: wheel scrolling inside a virtualized Studio table tile
 *   (`v-records` on `studioVisuals`) advances `scrollTop` smoothly without
 *   `pageLetGo` toggling `display: none` on `[data-snap-grid-body]` and with
 *   zero `"ResizeObserver loop completed with undelivered notifications."`
 *   errors.
 * - #1987: `AlertOpenedBanner` sits `12px` (`{spacing.3}`) above
 *   `[data-studio-filters]` on `studioAlertsPage`, flush horizontally with the
 *   filter rail; dismissing it leaves zero phantom gap above the rail and
 *   keeps `12px` between the rail and `[data-snap-grid]`.
 */

import { expect, test } from "playwright/test";
import { settled } from "./settle";
import { DESKTOP_PAGE, pageWidth } from "./studio-visuals-page";
import { LAYOUT_THEMES } from "./themes";

const ALERTS_HASH = "e3/studio/alerts/studioAlertsPage";
const VISUALS_HASH = "e3/studio/studio/studioVisuals";
/** How many alerts the alerts page's check fires: the quarter's revenue under its goal, and its months'. */
const FIRING = 2;

test.describe("Studio SnapGrid virtual scroll (#1986) & AlertOpenedBanner spacing (#1987) @desktop", () => {
    for (const theme of LAYOUT_THEMES) {
        test(`studioAlertsPage (${theme}): AlertOpenedBanner has 12px gap above filter rail, flush alignment, and no phantom gap once dismissed (#1987)`, async ({ page }) => {
            await page.goto(`/?theme=${theme}#${ALERTS_HASH}`);
            await page.waitForSelector("header", { timeout: 20_000 });
            const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${ALERTS_HASH}"]`) });
            await entry.scrollIntoViewIfNeeded();

            const grid = entry.locator("[data-snap-grid]").first();
            await expect(grid).toBeVisible({ timeout: 20_000 });
            await pageWidth(page, grid, DESKTOP_PAGE);

            const layout = entry.locator("[data-studio-layout]").first();
            const banner = layout.locator("[data-studio-alert-show-rows]").locator("xpath=ancestor::*[@data-studio-layout]/child::*[1]");
            const filters = layout.locator("[data-studio-filters]").first();

            await expect(banner).toBeVisible({ timeout: 60_000 });
            // The page's check fires two alerts, one after the other, and the banner is the newest's still to be dismissed:
            // both have fired before any is, or the second's banner comes up once the last seen is gone.
            await expect(entry.locator("[data-studio-alert-bell][data-firing]")).toHaveCount(FIRING, { timeout: 60_000 });
            await expect(filters).toBeVisible();
            await settled(page);

            const geom = await layout.evaluate((root) => {
                const b = root.children[0]!.getBoundingClientRect();
                const f = root.querySelector("[data-studio-filters]")!.getBoundingClientRect();
                const g = root.querySelector("[data-snap-grid]")!.getBoundingClientRect();
                return {
                    bannerToFilters: Math.round(f.top - b.bottom),
                    filtersToGrid: Math.round(g.top - f.bottom),
                    leftDiff: Math.round(b.left - f.left),
                    rightDiff: Math.round(b.right - f.right),
                };
            });
            expect(geom.bannerToFilters).toBe(12);
            expect(geom.filtersToGrid).toBe(12);
            expect(Math.abs(geom.leftDiff)).toBeLessThanOrEqual(1);
            expect(Math.abs(geom.rightDiff)).toBeLessThanOrEqual(1);

            // Dismissing all firing alerts removes the banner DOM node: filter rail sits flush at the top of
            // [data-studio-layout] with zero phantom gap above it and keeps 12px above the grid.
            for (let i = 0; i < FIRING; i++) {
                await banner.getByRole("button", { name: "Dismiss" }).click();
                await settled(page);
            }
            await expect(entry.locator("[data-studio-alert-show-rows]")).toHaveCount(0);
            const after = await layout.evaluate((root) => {
                const r = root.getBoundingClientRect();
                const f = root.querySelector("[data-studio-filters]")!.getBoundingClientRect();
                const g = root.querySelector("[data-snap-grid]")!.getBoundingClientRect();
                return {
                    topOffset: Math.round(f.top - r.top),
                    filtersToGrid: Math.round(g.top - f.bottom),
                };
            });
            expect(after.topOffset).toBe(0);
            expect(after.filtersToGrid).toBe(12);
        });
    }

    test("studioVisuals: wheel scrolling inside virtualized table tile advances smoothly with zero pageLetGo display:none toggles and zero ResizeObserver loop errors (#1986)", async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (err) => errors.push(err.message));
        page.on("console", (msg) => {
            if (msg.type() === "error") errors.push(msg.text());
        });

        await page.goto(`/?theme=light#${VISUALS_HASH}`);
        await page.waitForSelector("header", { timeout: 20_000 });
        const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${VISUALS_HASH}"]`) });
        await entry.scrollIntoViewIfNeeded();

        const grid = entry.locator("[data-snap-grid]").first();
        await expect(grid).toBeVisible({ timeout: 20_000 });
        await pageWidth(page, grid, DESKTOP_PAGE);

        const recordsTile = entry.locator('[data-studio-placement="v-records"]');
        const scroller = recordsTile.locator("[data-table-scroll]").first();
        await expect(scroller).toBeVisible({ timeout: 30_000 });
        await expect.poll(() => scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 20), { timeout: 30_000 }).toBe(true);
        await recordsTile.scrollIntoViewIfNeeded();
        await settled(page);

        // Intercept synchronous `body.style.display = "none"` assignments (pageLetGo restores
        // `display` synchronously before a MutationObserver callback would see `"none"`).
        await entry.evaluate((root) => {
            const body = root.querySelector<HTMLElement>("[data-snap-grid-body]")!;
            const win = window as unknown as {
                __snapGridHiddenCount?: number;
                __snapGridRestoreDisplay?: () => void;
            };
            win.__snapGridHiddenCount = 0;
            const prevDesc = Object.getOwnPropertyDescriptor(body.style, "display");
            Object.defineProperty(body.style, "display", {
                configurable: true,
                get() {
                    return CSSStyleDeclaration.prototype.getPropertyValue.call(this, "display");
                },
                set(val: string) {
                    if (val === "none") win.__snapGridHiddenCount = (win.__snapGridHiddenCount ?? 0) + 1;
                    if (val === "") CSSStyleDeclaration.prototype.removeProperty.call(this, "display");
                    else CSSStyleDeclaration.prototype.setProperty.call(this, "display", val);
                },
            });
            win.__snapGridRestoreDisplay = () => {
                if (prevDesc !== undefined) Object.defineProperty(body.style, "display", prevDesc);
                else delete (body.style as unknown as Record<string, unknown>).display;
            };
        });

        let hiddenCount = 0;
        const positions: number[] = [];
        try {
            const box = (await scroller.boundingBox())!;
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

            for (let i = 0; i < 6; i++) {
                await page.mouse.wheel(0, 140);
                await page.waitForTimeout(80);
                positions.push(await scroller.evaluate((el) => el.scrollTop));
            }

            hiddenCount = await entry.evaluate(() => {
                return (window as unknown as { __snapGridHiddenCount?: number }).__snapGridHiddenCount ?? 0;
            });
        } finally {
            await entry.evaluate(() => {
                const win = window as unknown as {
                    __snapGridHiddenCount?: number;
                    __snapGridRestoreDisplay?: () => void;
                };
                win.__snapGridRestoreDisplay?.();
                delete win.__snapGridRestoreDisplay;
                delete win.__snapGridHiddenCount;
            });
        }

        expect(hiddenCount).toBe(0);
        // Every wheel tick advanced or stayed at max scroll — never reset back to 0.
        expect(positions[0]!).toBeGreaterThan(0);
        for (let i = 1; i < positions.length; i++) {
            expect(positions[i]!).toBeGreaterThanOrEqual(positions[i - 1]!);
        }
        expect(positions[positions.length - 1]!).toBeGreaterThan(positions[0]!);
        expect(errors.filter((e) => e.includes("ResizeObserver"))).toEqual([]);
    });
});

test.describe("Studio AlertOpenedBanner spacing (#1987) @mobile", () => {
    test("studioAlertsPage keeps 12px gap between AlertOpenedBanner and filter rail on narrow viewport with zero horizontal overflow", async ({ page }) => {
        await page.goto(`/?theme=light#${ALERTS_HASH}`);
        await page.waitForSelector("header", { timeout: 20_000 });
        const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${ALERTS_HASH}"]`) });
        await entry.scrollIntoViewIfNeeded();

        const layout = entry.locator("[data-studio-layout]").first();
        await expect(layout.locator("[data-studio-alert-show-rows]")).toBeVisible({ timeout: 60_000 });
        await settled(page);

        const geom = await layout.evaluate((root) => {
            const b = root.children[0]!.getBoundingClientRect();
            const f = root.querySelector("[data-studio-filters]")!.getBoundingClientRect();
            return {
                bannerToFilters: Math.round(f.top - b.bottom),
                overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            };
        });
        expect(geom.bannerToFilters).toBe(12);
        expect(geom.overflow).toBeLessThanOrEqual(1);
    });
});
