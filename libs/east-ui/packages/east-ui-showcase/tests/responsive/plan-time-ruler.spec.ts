/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { clickRowControl, openExample, PLAN_EVENT_EXAMPLES, pressPeriod } from "./plan-page";
import { cutText, rulerFaults } from "./plan-text";
import { LAYOUT_THEMES } from "./themes";

for (const theme of LAYOUT_THEMES) {
    test(`Plan time bands and short spans stay readable (${theme})`, async ({ page }) => {
        const entry = await openExample(page, "planPrintWorks", PLAN_EVENT_EXAMPLES, theme);
        for (const resolution of ["WEEK", "DAY"] as const) {
            await pressPeriod(page, entry, resolution);
            const units = entry.locator('[data-plan-ruler="units"]:visible');
            const ticks = entry.locator('[data-plan-ruler="ticks"]:visible');
            await expect(units).toHaveCount(1);
            await expect(ticks).toHaveCount(1);
            await expect(units).toContainText(resolution === "DAY" ? "Week of" : "October 2026");
            const bands = await entry.locator('[data-plan-ruler]:visible').evaluateAll(nodes => nodes.map(node => {
                const box = node.getBoundingClientRect();
                const css = getComputedStyle(node.firstElementChild!);
                return { left: box.left, width: box.width, height: box.height, font: [css.fontFamily, css.fontSize, css.fontWeight, css.lineHeight, css.letterSpacing] };
            }));
            expect(bands[0]!.height).toBe(28);
            expect(bands[1]!.height).toBe(28);
            expect(bands[0]!.left).toBe(bands[1]!.left);
            expect(bands[0]!.width).toBe(bands[1]!.width);
            expect(bands[0]!.font).toEqual(bands[1]!.font);
            expect(bands[0]!.font[0]).toContain("Chivo Mono");
            expect(await entry.evaluate(rulerFaults)).toEqual([]);
            expect(await entry.evaluate(cutText)).toEqual([]);
        }
        // The pinned output chart, where the canvas draws rows (a phone draws its cards): an expandable spark with no
        // caret — a caret only folds — its name in the row's voice, its expand control its toggle (#1680's review), and
        // its scale a gridline a tick under its marks, each tick's label in the gutter's value slot, clear of the row's
        // value (#1750).
        if (await entry.locator("[data-plan-body][data-plan-narrow]").count() === 0) {
            const chart = entry.locator('[data-plan-row][data-plan-kind="chart"]').first();
            await expect(chart).toHaveCount(1);
            const read = () => chart.evaluate((row) => {
                const voice = (line: Element) => {
                    const s = getComputedStyle(line);
                    return [s.fontFamily, s.fontSize, s.fontWeight, s.letterSpacing, s.textTransform, s.color].join(" ");
                };
                const other = row.closest("[data-plan-body]")!.querySelector('[data-plan-row]:not([data-plan-kind="chart"]) [data-plan-gutter="name"]')!;
                const slot = row.querySelector('[data-plan-gutter="slot"]')!.getBoundingClientRect();
                const valueCell = row.querySelector('[data-plan-gutter="value"]')!;
                const value = valueCell.getBoundingClientRect();
                const ticks = [...row.querySelectorAll("[data-plan-tickpx]")].map((t) => t.getBoundingClientRect());
                const clear = (t: DOMRect) => (valueCell.textContent ?? "") === "" || t.bottom <= value.top + 0.5 || t.top >= value.bottom - 0.5;
                return {
                    voice: voice(row.querySelector('[data-plan-gutter="name"]')!) === voice(other),
                    caret: row.querySelector('[role="rowheader"] svg[data-icon="caret-down"]') !== null,
                    grid: row.querySelectorAll("[data-plan-gridline]").length > 0,
                    ticks: ticks.every((t) => t.left >= slot.left - 0.5 && t.right <= slot.right + 0.5 && clear(t)),
                };
            });
            await expect.poll(read).toEqual({ voice: true, caret: false, grid: true, ticks: true });
            await clickRowControl(chart, "expand");
            await expect(chart).toHaveAttribute("aria-expanded", "true");
            await expect.poll(read).toEqual({ voice: true, caret: false, grid: true, ticks: true });
            await clickRowControl(chart, "expand");
            await expect(chart).toHaveAttribute("aria-expanded", "false");
        }
        // The print works' presses nest under its halls: the level stepper stands where the fold toggle does — in the
        // row, whole or its two buttons, or whole in the View — each of its buttons pressed until it is off folding, or
        // opening, every level. A row too short for its two buttons holds the toggle's icon, as a toggle's row does
        // there: Collapse all and Expand all.
        let levels = entry.locator('[data-plan-fold-levels]');
        const toggle = entry.locator('[data-plan-fold-all]');
        const inRow = await levels.isVisible();
        const compact = !inRow && !await toggle.isVisible();
        if (compact) {
            await entry.getByRole("button", { name: "View", exact: true }).click();
            levels = page.getByRole("dialog").locator('[data-plan-fold-levels]');
        }
        await expect(entry.locator('[data-plan-seg="grain"], [data-plan-segmenu="grain"]')).toHaveCount(0);
        const everyOpen = () => expect(entry.locator('[role="row"][aria-expanded="false"]:not([data-plan-kind="chart"])')).toHaveCount(0);
        const everyFolded = () => expect(entry.locator('[role="row"][aria-expanded="true"]:not([data-plan-kind="chart"])')).toHaveCount(0);
        if (inRow || compact) {
            await expect(levels).toHaveCount(1);
            const every = async (way: "in" | "out") => {
                const button = levels.locator(`[data-plan-fold-level="${way}"]`);
                while (await button.getAttribute("aria-disabled") !== "true") await button.click();
            };
            await every("out");
            await everyOpen();
            await every("in");
            await everyFolded();
            await every("out");
            await everyOpen();
        } else {
            await expect(toggle).toHaveCount(1);
            if (await toggle.getAttribute("aria-label") === "Expand all") await toggle.click();
            await expect(toggle).toHaveAttribute("aria-label", "Collapse all");
            await everyOpen();
            await toggle.click();
            await expect(toggle).toHaveAttribute("aria-label", "Expand all");
            await everyFolded();
            await toggle.click();
            await expect(toggle).toHaveAttribute("aria-label", "Collapse all");
            await everyOpen();
        }
        if (compact) await page.keyboard.press("Escape");
        // Exercise the actual span recipe either side of its label threshold,
        // including the hidden-label case that used to expose part of a quantity.
        const span = entry.locator('[data-run]:visible').first();
        if (await span.count() > 0) {
            const original = await span.getAttribute("style");
            for (const width of [18, 26, 28, 32, 80, 180, 320]) {
                await span.evaluate((el, px) => { (el as HTMLElement).style.width = `${px}px`; }, width);
                expect(await entry.evaluate(cutText), `span width ${width}`).toEqual([]);
            }
            await span.evaluate((el, style) => { if (style === null) el.removeAttribute("style"); else el.setAttribute("style", style); }, original);
            await expect(span).toHaveAttribute("aria-label", /sheets/);
        }
    });
}
