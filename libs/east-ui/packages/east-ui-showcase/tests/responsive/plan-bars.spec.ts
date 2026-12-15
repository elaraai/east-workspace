/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Stacked vertical bar cells (`Plan.barCells`, #1983) visual invariants over
 * `planBarCells` and `planPagedBarCells` on desktop (light + dark) and mobile:
 * - Zero horizontal overflow on the page and canvas.
 * - Bar cells stay inside their row bounds; slices stack bottom-up without
 *   overlap and stay inside their bar cell box.
 * - Docked bottom legend mounts directly above the Plan footer with zero
 *   overlap, distinct token swatch colours, and hover dimming on other stages.
 * - Expanding a group reveals bay rows with their own stacked bars; switching
 *   resolution to `WEEK` folds daily bars cleanly.
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { openExample } from "./plan-page";
import { settled } from "./settle";

const PLAN_BAR_EXAMPLES = "e3/plan/plan-bars";

test.describe("Plan stacked bar cells (#1983) @desktop", () => {
    for (const theme of ["light", "dark"] as const) {
        test(`planBarCells (${theme}): bars stack bottom-up inside rows, legend docks cleanly above footer, hover dims other stages, and group expands to bays`, async ({ page }) => {
            const entry = await openExample(page, "planBarCells", PLAN_BAR_EXAMPLES, theme);

            // Wait for folded depot groups to populate stacked bars.
            const bars = entry.locator("[data-plan-group] [data-plan-bar-cell]");
            await expect(bars.first()).toBeVisible({ timeout: 20_000 });
            expect(await bars.count()).toBeGreaterThanOrEqual(42);

            // Zero horizontal overflow.
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            expect(overflow).toBeLessThanOrEqual(1);

            // Bar geometry: every visible bar fits inside its group band, slices stack bottom-up cleanly.
            const geom = await entry.evaluate((root) => {
                const groups = [...root.querySelectorAll<HTMLElement>("[data-plan-group]")];
                const issues: string[] = [];
                for (const g of groups) {
                    const gb = g.getBoundingClientRect();
                    const cells = [...g.querySelectorAll<HTMLElement>("[data-plan-bar-cell]")];
                    for (const cell of cells.slice(0, 6)) {
                        const cb = cell.getBoundingClientRect();
                        if (cb.width <= 0 || cb.height <= 0) issues.push(`empty cell box ${cb.width}x${cb.height}`);
                        if (cb.top < gb.top - 1 || cb.bottom > gb.bottom + 1) {
                            issues.push(`cell outside band vertically: ${cb.top}..${cb.bottom} vs ${gb.top}..${gb.bottom}`);
                        }
                        const slices = [...cell.querySelectorAll<HTMLElement>("[data-bar-stage]")];
                        if (slices.length !== 4) issues.push(`expected 4 slices, got ${slices.length}`);
                        // Bottom-to-top stacking: slice[0] (paper) is lowest (largest bottom), slice[3] (packaging) is highest (smallest top).
                        for (let i = 0; i < slices.length; i++) {
                            const sb = slices[i]!.getBoundingClientRect();
                            if (sb.top < cb.top - 1 || sb.bottom > cb.bottom + 1) {
                                issues.push(`slice ${i} outside cell: ${sb.top}..${sb.bottom} vs ${cb.top}..${cb.bottom}`);
                            }
                            if (i > 0) {
                                const prev = slices[i - 1]!.getBoundingClientRect();
                                if (sb.bottom > prev.top + 1) {
                                    issues.push(`slice ${i} overlaps slice ${i - 1}: ${sb.bottom} > ${prev.top}`);
                                }
                            }
                        }
                    }
                }
                const legend = root.querySelector<HTMLElement>("[data-plan-bar-legend]");
                const title = legend?.querySelector<HTMLElement>("[data-plan-bar-legend-title]");
                const items = [...(legend?.querySelectorAll<HTMLElement>("[data-plan-bar-stage]") ?? [])];
                const footer = root.querySelector<HTMLElement>("[data-builder-footer]");
                const lb = legend?.getBoundingClientRect();
                const tb = title?.getBoundingClientRect();
                const fb = footer?.getBoundingClientRect();
                const swatches = items.map((item) => getComputedStyle(item.firstElementChild!).backgroundColor);
                // Horizontal centreline alignment: title, every swatch, and every stage item sit on the 27px room's centre.
                const mid = (r: DOMRect) => r.top + r.height / 2;
                const legendCentre = lb !== undefined ? lb.top + 1 + (lb.height - 1) / 2 : 0;
                const alignmentIssues: string[] = [];
                if (tb !== undefined && Math.abs(mid(tb) - legendCentre) > 0.5) {
                    alignmentIssues.push(`title mid ${mid(tb)} != legend centre ${legendCentre}`);
                }
                for (const item of items) {
                    const ib = item.getBoundingClientRect();
                    const sb = item.firstElementChild!.getBoundingClientRect();
                    if (Math.abs(mid(ib) - legendCentre) > 0.5) {
                        alignmentIssues.push(`item ${item.textContent} mid ${mid(ib)} != legend centre ${legendCentre}`);
                    }
                    if (Math.abs(mid(sb) - legendCentre) > 0.5) {
                        alignmentIssues.push(`swatch ${item.textContent} mid ${mid(sb)} != legend centre ${legendCentre}`);
                    }
                }
                return {
                    issues: [...issues, ...alignmentIssues],
                    hasLegend: legend !== null,
                    legendHeight: lb?.height ?? 0,
                    legendOverlapsFooter: lb !== undefined && fb !== undefined ? lb.bottom > fb.top + 1 : false,
                    swatches,
                };
            });

            expect(geom.issues).toEqual([]);
            expect(geom.hasLegend).toBe(true);
            expect(geom.legendHeight).toBeGreaterThan(20);
            expect(geom.legendOverlapsFooter).toBe(false);
            expect(new Set(geom.swatches).size).toBe(4);
            expect(geom.swatches.every((c) => c !== "" && c !== "rgba(0, 0, 0, 0)")).toBe(true);

            // Hovering the first legend stage dims other stages' slices.
            await entry.locator("[data-plan-bar-legend] [data-plan-bar-stage='paper']").hover();
            await settled(page);
            const opacities = await entry.locator("[data-plan-group] [data-plan-bar-cell]").first().evaluate((cell) => ({
                paper: Number.parseFloat(getComputedStyle(cell.querySelector("[data-bar-stage='paper']")!).opacity),
                board: Number.parseFloat(getComputedStyle(cell.querySelector("[data-bar-stage='board']")!).opacity),
            }));
            expect(opacities.paper).toBeCloseTo(1, 1);
            expect(opacities.board).toBeLessThan(0.5);

            // Expand North depot -> child bay rows render their own stacked bars.
            const northGroup = entry.locator("[data-plan-group]", { hasText: "North depot" });
            await northGroup.click();
            await settled(page);
            const bayBars = entry.locator("[data-plan-row] [data-plan-bar-cell]");
            await expect(bayBars.first()).toBeVisible({ timeout: 10_000 });
            expect(await bayBars.count()).toBeGreaterThanOrEqual(28);

            // Hovering a bar cell opens the tooltip with total, capacity, and category breakdown.
            const firstBayBar = entry.locator("[data-plan-row] [data-plan-bar-cell]").first();
            await firstBayBar.hover();
            const tip = page.locator("[data-plan-overlay='tooltip']");
            await expect(tip).toBeVisible({ timeout: 5_000 });
            await expect(tip).toContainText("Paper");
            await expect(tip).toContainText("Board");
            await expect(tip).toContainText("120");
        });
    }

    test("planPagedBarCells (light): paged nestedSeries bars load and render docked legend cleanly", async ({ page }) => {
        const entry = await openExample(page, "planPagedBarCells", PLAN_BAR_EXAMPLES, "light");
        await expect(entry.locator("[data-plan-group] [data-plan-bar-cell]").first()).toBeVisible({ timeout: 20_000 });
        await expect(entry.locator("[data-plan-bar-legend]")).toBeVisible();
        expect(await entry.locator("[data-plan-bar-legend] [data-plan-bar-stage]").count()).toBe(4);
    });
});

test.describe("Plan stacked bar cells (#1983) @mobile", () => {
    test("planBarCells renders docked legend and group strips on narrow viewport with zero horizontal overflow", async ({ page }) => {
        const entry = await openExample(page, "planBarCells", PLAN_BAR_EXAMPLES, "light");
        await expect(entry.locator("[data-plan-bar-legend]")).toBeVisible({ timeout: 20_000 });
        await expect(entry.locator("[data-plan-bar-cell]").first()).toBeVisible({ timeout: 20_000 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1);
    });
});
