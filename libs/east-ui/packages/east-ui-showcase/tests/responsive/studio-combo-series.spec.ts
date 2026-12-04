/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Studio combo chart of configurable series (#1873), measured in a real
 * browser over the showcase's `studioComboSeries` example at both desktop and
 * mobile viewports:
 *
 *  - CS1 draws shaded forecast bands (`path.visx-area` for 90% and 50%
 *    intervals) with non-zero fill areas and distinct fill opacities.
 *  - CS2 draws dashed lines (`stroke-dasharray="6 4"`) for Forecast median and
 *    predicted units alongside a solid stroke for historic units, plus scatter
 *    points for unit price (`r="5"`).
 *  - CS3 draws right-axis ticks (`.visx-axis-right`) for unit price beside
 *    left-axis ticks for units, and a time bottom axis (no columns).
 *  - CS4 lists every visible series in the legend (`[data-chart-legend-entry]`)
 *    and omits the outer 90% band (`legend: false`), with no horizontal
 *    overflow at desktop or mobile.
 *
 * Run: `pnpm exec playwright test studio-combo-series --project desktop --project mobile`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";

/** The showcase's combo series example. */
const PAGE = "e3/studio/studio/studioComboSeries";

/** Opens `studioComboSeries` and waits until the forecast combo SVG and legend are drawn. */
async function openComboSeries(page: Page): Promise<Locator> {
    await page.goto(`/?theme=light#${PAGE}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${PAGE}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const cell = entry.locator('[data-snap-grid-cell="cs-forecast"]');
    await expect(cell).toBeVisible({ timeout: 20_000 });
    await expect.poll(
        () => cell.evaluate((root) => root.querySelectorAll("path.visx-area").length >= 2 && root.querySelectorAll("path.visx-linepath").length >= 3),
        { timeout: 60_000 },
    ).toBe(true);
    await settled(page);
    return cell;
}

test.describe("Studio combo of configurable series (#1873)", () => {
    test("draws bands, dashed and solid lines, right-axis points and filtered legend with no overflow", async ({ page }) => {
        const cell = await openComboSeries(page);

        const measured = await cell.evaluate((root) => {
            const chart = root.querySelector<HTMLElement>("[data-studio-chart]")!;
            const areas = [...chart.querySelectorAll<SVGPathElement>("path.visx-area")].map((path) => {
                const box = path.getBoundingClientRect();
                return {
                    dLen: (path.getAttribute("d") ?? "").length,
                    w: Math.round(box.width),
                    h: Math.round(box.height),
                    fillOpacity: Number(getComputedStyle(path).fillOpacity),
                };
            });
            const lines = [...chart.querySelectorAll<SVGPathElement>("path.visx-linepath")].map((path) => ({
                dLen: (path.getAttribute("d") ?? "").length,
                dash: path.getAttribute("stroke-dasharray"),
            }));
            const circles = [...chart.querySelectorAll<SVGCircleElement>("svg circle")].map((c) => Number(c.getAttribute("r")));
            const leftTicks = [...chart.querySelectorAll(".visx-axis-left .visx-axis-tick text")].map((t) => t.textContent ?? "");
            const rightTicks = [...chart.querySelectorAll(".visx-axis-right .visx-axis-tick text")].map((t) => t.textContent ?? "");
            const bottomTicks = [...chart.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")].map((t) => t.textContent ?? "");
            const legendEntries = [...chart.querySelectorAll("[data-chart-legend-entry]")].map((e) => e.getAttribute("data-chart-legend-entry") ?? "");
            const moreTitle = chart.querySelector("[data-chart-legend-more]")?.getAttribute("title") ?? "";
            const foldedEntries = moreTitle === "" ? [] : moreTitle.split(", ");
            return {
                areas,
                lines,
                circles,
                leftTicks,
                rightTicks,
                bottomTicks,
                legendEntries,
                allLegendEntries: [...legendEntries, ...foldedEntries],
                overflow: root.scrollWidth > root.clientWidth + 1,
            };
        });

        // CS1: Two shaded bands (90% outer fill 0.12, 50% inner fill 0.28), both with real geometry.
        expect(measured.areas).toHaveLength(2);
        for (const area of measured.areas) {
            expect(area.dLen).toBeGreaterThan(20);
            expect(area.w).toBeGreaterThan(50);
            expect(area.h).toBeGreaterThan(10);
        }
        expect(measured.areas.map((a) => a.fillOpacity)).toEqual([0.12, 0.28]);

        // CS2: Forecast median (dashed), Units historic (solid), Units predicted (dashed), plus price points (r=5).
        expect(measured.lines).toHaveLength(3);
        const dashed = measured.lines.filter((line) => line.dash === "6 4");
        const solid = measured.lines.filter((line) => line.dash === null || line.dash === "");
        expect(dashed).toHaveLength(2);
        expect(solid).toHaveLength(1);
        expect(measured.circles.filter((r) => r === 5)).toHaveLength(14);

        // CS3: Both left and right y-axes plus bottom time ticks render.
        expect(measured.leftTicks.length).toBeGreaterThanOrEqual(2);
        expect(measured.rightTicks.length).toBeGreaterThanOrEqual(2);
        expect(measured.bottomTicks.length).toBeGreaterThanOrEqual(2);

        // CS4: Legend includes the 5 visible series (visible + folded "+N" overflow on narrow widths) and omits 90% interval (`legend: false`).
        expect(measured.legendEntries.length).toBeGreaterThanOrEqual(1);
        expect(measured.allLegendEntries).toEqual([
            "50% interval",
            "Forecast median",
            "Units · historic",
            "Units · predicted",
            "Unit price · right",
        ]);
        expect(measured.allLegendEntries).not.toContain("90% interval");
        expect(measured.overflow).toBe(false);
    });
});
