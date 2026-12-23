/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Bounded numeric axis (`Plan.axis.number({ bounds })`, #1985) showcase
 * invariants over `planBoundedNumberAxis` on desktop (light + dark) and mobile:
 * - Zero horizontal overflow and zero console/page errors.
 * - Horizon brush clamps cleanly to `[0, 24]` (`HORIZON · 24 STEP`) without
 *   negative padding or expansion past `24`.
 * - Keyboard `[` / `]` panning stops cleanly at `0` and `24` (ticks `0..11` ->
 *   `12..23`).
 * - Slice rail `Hour` range popover rejects out-of-bounds entries (`-5`, `30`)
 *   and applies valid in-bounds ranges (`4` to `16`).
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { openExample } from "./plan-page";
import { settled } from "./settle";

const PLAN_NUMBER_BOUNDS_EXAMPLES = "e3/plan/plan-number-bounds";

test.describe("Plan bounded numeric axis (#1985) @desktop", () => {
    for (const theme of ["light", "dark"] as const) {
        test(`planBoundedNumberAxis (${theme}): horizon brush clamps to 0..24, panning stops at bounds, and Hour range inputs enforce [0, 24]`, async ({ page }) => {
            const entry = await openExample(page, "planBoundedNumberAxis", PLAN_NUMBER_BOUNDS_EXAMPLES, theme);

            // Wait for the bounded horizon caption and initial ruler ticks 0..11.
            const caption = entry.locator("[data-plan-horizon-caption]");
            await expect(caption).toBeVisible({ timeout: 20_000 });
            await expect(caption).toContainText("24");

            const readTicks = () => entry.evaluate((root) =>
                [...root.querySelectorAll<HTMLElement>("[data-plan-ruler-track] [data-tick-label]")]
                    .map((el) => Number(el.textContent?.trim()))
                    .filter((n) => Number.isFinite(n)));

            await expect.poll(readTicks).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

            // Zero horizontal overflow.
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            expect(overflow).toBeLessThanOrEqual(1);

            // Focus treegrid: `[` at min=0 must not go negative.
            const grid = entry.locator("[role='treegrid']").first();
            await grid.focus();
            await page.keyboard.press("[");
            await settled(page);
            expect((await readTicks())[0]).toBe(0);

            // `]` pans step by step to [12, 24) and stops cleanly at max=24.
            for (let i = 0; i < 14; i++) {
                await page.keyboard.press("]");
            }
            await settled(page);
            await expect.poll(readTicks).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
            await page.keyboard.press("]");
            await settled(page);
            expect(await readTicks()).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
            // Horizon never expanded past 24.
            await expect(caption).toContainText("24");

            // Light theme: also verify the Hour slice range popover rejects out-of-bounds values and applies valid [4, 16).
            if (theme === "light") {
                const hourChip = entry.locator("[data-record-slice-field='hour']").first();
                await expect(hourChip).toBeVisible();
                await hourChip.click();
                await settled(page);

                const fromInput = page.getByLabel("Hour from");
                const untilInput = page.getByLabel("Hour until");
                const applyBtn = page.getByRole("button", { name: "Apply" });
                await expect(fromInput).toBeVisible();

                await fromInput.fill("-4");
                await untilInput.fill("10");
                await expect(applyBtn).toBeDisabled();

                await fromInput.fill("10");
                await untilInput.fill("30");
                await expect(applyBtn).toBeDisabled();

                await fromInput.fill("4");
                await untilInput.fill("16");
                await expect(applyBtn).toBeEnabled();
                await applyBtn.click();
                await settled(page);
                await expect.poll(readTicks).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
                await expect(caption).toContainText("24");
            }
        });
    }
});

test.describe("Plan bounded time axis (#1985) @desktop", () => {
    for (const theme of ["light", "dark"] as const) {
        test(`planBoundedTimeAxis (${theme}): horizon clamps to July 2026, arrows stop at bounds, and calendar disables out-of-range dates`, async ({ page }) => {
            const entry = await openExample(page, "planBoundedTimeAxis", PLAN_NUMBER_BOUNDS_EXAMPLES, theme);

            const caption = entry.locator("[data-plan-horizon-caption]");
            await expect(caption).toBeVisible({ timeout: 20_000 });
            await expect(caption).toContainText("31");

            const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            expect(overflow).toBeLessThanOrEqual(1);

            const prevBtn = entry.locator("button[aria-label^='Previous ']").first();
            const nextBtn = entry.locator("button[aria-label^='Next ']").first();
            const label = entry.locator("[data-time-label]").first();
            await expect(prevBtn).toBeEnabled();
            await prevBtn.click();
            await settled(page);
            await expect(prevBtn).toBeDisabled();
            await expect(label).toContainText("Jul 1");

            for (let i = 0; i < 4; i++) {
                if (await nextBtn.isDisabled()) break;
                await nextBtn.click();
                await settled(page);
            }
            await expect(nextBtn).toBeDisabled();
            await expect(label).toContainText("31");

            if (theme === "light") {
                await entry.locator("[data-time-trigger]").first().click();
                await settled(page);
                await expect(page.getByRole("button", { name: "Previous month" })).toBeDisabled();
                await expect(page.getByRole("button", { name: "Next month" })).toBeDisabled();
                await expect(page.locator(`[data-time-day='${Date.UTC(2026, 5, 30)}']`)).toBeDisabled();
                await expect(page.locator(`[data-time-day='${Date.UTC(2026, 6, 15)}']`)).toBeEnabled();
                await expect(page.locator(`[data-time-day='${Date.UTC(2026, 7, 1)}']`)).toBeDisabled();
                await page.keyboard.press("Escape");
            }
        });
    }
});

test.describe("Plan period-locked calendar axis (Plan.axis.period) @desktop", () => {
    for (const theme of ["light", "dark"] as const) {
        test(`planPeriodAxis (${theme}): mounts without HorizonBrush, switches Day/Week/Month spans, and steps one period at a time`, async ({ page }) => {
            const entry = await openExample(page, "planPeriodAxis", PLAN_NUMBER_BOUNDS_EXAMPLES, theme);
            const pickPeriod = async (name: "DAY" | "WEEK" | "MONTH") => {
                const seg = entry.locator('[data-plan-seg="resolution"]').first();
                if (await seg.isVisible()) {
                    await seg.getByRole("radio", { name, exact: true }).click();
                    return;
                }
                const menu = entry.locator('[data-plan-segmenu="resolution"]').first();
                await menu.click();
                await page.getByRole("menuitem", { name, exact: true }).click();
            };

            const label = entry.locator("[data-time-label]").first();
            await expect(label).toBeVisible({ timeout: 20_000 });
            await expect(label).toContainText("W28");
            await expect(entry.locator("[data-slot='horizon']")).toHaveCount(0);
            await expect(entry.locator('[data-plan-ruler="ticks"] [data-tick-label]')).toHaveCount(7);

            const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            expect(overflow).toBeLessThanOrEqual(1);

            await entry.locator("button[aria-label='Next week']").first().click();
            await settled(page);
            await expect(label).toContainText("W29");

            await pickPeriod("MONTH");
            await settled(page);
            await expect(label).toHaveText(/^Jul(y)? 2026$/);
            await expect(entry.locator('[data-plan-ruler="ticks"] [data-tick-label]')).toHaveCount(31);

            await entry.locator("button[aria-label='Next month']").first().click();
            await settled(page);
            await expect(label).toHaveText(/^Aug(ust)? 2026$/);

            await pickPeriod("DAY");
            await settled(page);
            await expect(entry.locator('[data-plan-ruler="ticks"] [data-tick-label]')).toHaveCount(24);
            await expect(entry.locator("[data-slot='horizon']")).toHaveCount(0);

            if (theme === "light") {
                await entry.locator("[data-time-trigger]").first().click();
                await settled(page);
                await expect(page.getByRole("radio", { name: "Range" })).toHaveCount(0);
                await page.keyboard.press("Escape");
            }
        });
    }
});

test.describe("Plan bounded numeric & time axes (#1985) @mobile", () => {
    test("planBoundedNumberAxis renders cleanly on narrow viewport with zero horizontal overflow", async ({ page }) => {
        const entry = await openExample(page, "planBoundedNumberAxis", PLAN_NUMBER_BOUNDS_EXAMPLES, "light");
        await expect(entry.locator("[data-plan-ruler-track]").first()).toBeVisible({ timeout: 20_000 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1);
    });

    test("planBoundedTimeAxis renders cleanly on narrow viewport with zero horizontal overflow", async ({ page }) => {
        const entry = await openExample(page, "planBoundedTimeAxis", PLAN_NUMBER_BOUNDS_EXAMPLES, "light");
        await expect(entry.locator("[data-plan-ruler-track]").first()).toBeVisible({ timeout: 20_000 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1);
    });

    test("planPeriodAxis renders cleanly on narrow viewport with zero horizontal overflow", async ({ page }) => {
        const entry = await openExample(page, "planPeriodAxis", PLAN_NUMBER_BOUNDS_EXAMPLES, "light");
        await expect(entry.locator("[data-plan-ruler-track]").first()).toBeVisible({ timeout: 20_000 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1);
    });
});
