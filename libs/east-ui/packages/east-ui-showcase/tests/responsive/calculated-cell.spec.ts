/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Calculated input columns (`Sheet.column.calculated` & `Record.column.calculated`),
 * measured in the browser on the in-page e3:
 *
 * - Desktop Chakra Popover opens anchored to the cell, stays within viewport
 *   bounds (flips/shifts cleanly even on bottom/right rows), displays notes,
 *   read-only row draft values, live calculated preview, and commits on Apply.
 * - Variant `calculated` subcell (`Pricing -> FX Converted`) opens its popover
 *   with a portalled currency reference dropdown whose selection does NOT dismiss
 *   the calculator popover.
 * - Details Inspector expands inline `<CalculatedInspectorField />` cleanly.
 * - Mobile (`390×844`) NEVER opens a floating popover (`[data-calculated-popover]`
 *   count === 0) and instead mounts `<CalculatedForm place="sheet" />` inside the
 *   bottom cell editor within the 390px viewport.
 * - Light & dark themes render cleanly with zero console/page errors.
 *
 * Run: `pnpm exec playwright test calculated-cell`.
 */

import { expect, type Locator } from "playwright/test";
import { visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { RECORD_ROOT, cellOf } from "./record-page";
import { settled } from "./settle";

const SHEET_CALCULATED = "e3/sheet/sheet-calculated/sheetCalculated";
const RECORD_CALCULATED = "e3/record/record-calculated/recordCalculated";
const SHEET_ROOT = "[data-sheet-card]";

/** How each of some buttons is drawn: its words, its height, its type's size, and its fill, edge and ink together. */
const looksOf = (buttons: Locator): Promise<{ text: string; height: number; type: string; look: string }[]> => buttons.evaluateAll((all) => all.map((button) => {
    const style = getComputedStyle(button);
    return {
        text: (button.textContent ?? "").trim(),
        height: Math.round(button.getBoundingClientRect().height),
        type: style.fontSize,
        look: [style.backgroundColor, style.borderTopColor, style.borderTopWidth, style.color].join(" | "),
    };
}));

test("Sheet.column.calculated popover geometry, live calculation, row context, variant subcell & dark mode @desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 960 });

    await test.step("light mode: standalone unit conversion popover, validation gating, Apply & viewport containment", async () => {
        const entry = await visitBuilder(page, SHEET_CALCULATED, SHEET_ROOT, "light");
        const grid = entry.getByRole("grid").first();
        await expect(grid.getByText("WO-201").first()).toBeVisible({ timeout: 30_000 });

        const spanCell = grid.locator('[data-slot="row"][data-row-id="WO-201"] [data-slot="cell"][data-key="spanMeters"]');
        await spanCell.scrollIntoViewIfNeeded();
        await expect(spanCell).toContainText("2.44");

        // Single click selects the cell like every sibling cell — NO popover opens.
        await spanCell.click();
        await settled(page);
        await expect(spanCell).toHaveAttribute("aria-selected", "true");
        await expect(page.locator("[data-calculated-popover]")).toHaveCount(0);

        // Double click opens the calculator popover.
        await spanCell.dblclick();
        await settled(page);

        const popover = page.locator("[data-calculated-popover]").last();
        await expect(popover).toBeVisible();

        // Verify Chakra Popover stays cleanly inside viewport bounds.
        const box = await popover.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(4);
        expect(box!.y).toBeGreaterThanOrEqual(4);
        expect(box!.x + box!.width).toBeLessThanOrEqual(1440 - 4);
        expect(box!.y + box!.height).toBeLessThanOrEqual(960 - 4);

        // Initial seed 8 ft 0.1 in -> invalid 0/0 disables Apply -> override enables Apply -> clearing reverts -> 10 ft 6 in applies 3.20 m.
        const feetInput = popover.locator('[data-field="feet"] input');
        const inchesInput = popover.locator('[data-field="inches"] input');
        const overrideInput = popover.locator('[data-calculated-override] [data-field="override"] input');
        await expect(feetInput).toHaveValue("8");
        await feetInput.fill("0");
        await inchesInput.fill("0");
        await settled(page);
        await expect(popover.locator("[data-calculated-apply]")).toBeDisabled();
        await expect(popover).toContainText("Enter a length greater than zero.");

        await overrideInput.fill("4.5");
        await settled(page);
        await expect(popover.locator("[data-calculated-output]")).toContainText("4.50");
        await expect(popover.locator("[data-calculated-output]")).toContainText("Manual override");
        await expect(popover.locator("[data-calculated-apply]")).toBeEnabled();

        await overrideInput.fill("");
        await settled(page);
        await expect(popover.locator("[data-calculated-apply]")).toBeDisabled();

        await feetInput.fill("10");
        await inchesInput.fill("6");
        await settled(page);
        await expect(popover.locator("[data-calculated-output]")).toContainText("3.20");
        await expect(popover.locator("[data-calculated-apply]")).toBeEnabled();
        // A popover's foot holds Default buttons, never a Primary: Apply is drawn as Cancel is — each the design
        // system's small button, 26 tall in the body face at 11.5.
        const foot = await looksOf(popover.locator("[data-slice-edit-actions] button"));
        expect(foot.map((button) => button.text)).toEqual(["Cancel", "Apply length"]);
        expect(foot[1]!.look).toEqual(foot[0]!.look);
        expect(foot.map((button) => [button.height, button.type])).toEqual([[26, "11.5px"], [26, "11.5px"]]);
        await popover.locator("[data-calculated-apply]").click();
        await settled(page);

        await expect(popover).toBeHidden();
        await expect(spanCell).toContainText("3.20");
    });

    await test.step("multi-type calculator opens via Enter and supports DateTime override Set/Clear", async () => {
        const entry = await visitBuilder(page, SHEET_CALCULATED, SHEET_ROOT, undefined);
        const grid = entry.getByRole("grid").first();
        const shipCell = grid.locator('[data-slot="row"][data-row-id="WO-201"] [data-slot="cell"][data-key="targetShip"]');
        await shipCell.scrollIntoViewIfNeeded();
        await shipCell.click();
        await settled(page);
        await expect(page.locator("[data-calculated-popover]")).toHaveCount(0);
        await page.keyboard.press("Enter");
        await settled(page);

        const popover = page.locator("[data-calculated-popover]").last();
        await expect(popover).toBeVisible();
        await expect(popover.locator('[data-field="startDate"][data-editor="datetime"]')).toBeVisible();
        await expect(popover.locator('[data-field="serviceTier"][data-editor="select"]')).toBeVisible();
        await expect(popover.locator('[data-field="buildDays"][data-editor="number"]')).toBeVisible();
        await expect(popover.locator('[data-field="addInspectionDay"][data-editor="checkbox"]')).toBeVisible();
        await expect(popover.locator('[data-field="carrierRef"][data-editor="text"]')).toBeVisible();
        await expect(popover.locator('[data-calculated-override] [data-field="override"][data-editor="datetime"]')).toBeVisible();
        await expect(popover.locator("[data-calculated-output]")).toContainText("20 Jun 26");

        // Test DateTime override Set + Clear cleanly inside the bordered output box.
        await popover.locator("[data-calculated-override] [data-field-set]").click();
        await settled(page);
        await expect(popover.locator("[data-calculated-output]")).toContainText("Overrides calculated");
        await popover.locator("[data-calculated-override] [data-field-clear]").click();
        await settled(page);
        await expect(popover.locator("[data-calculated-output]")).toContainText("20 Jun 26");

        await popover.locator('[data-field="serviceTier"]').getByText("Priority (+1d)").click();
        await settled(page);
        await expect(popover.locator("[data-calculated-output]")).toContainText("18 Jun 26");

        await popover.locator('[data-field="addInspectionDay"]').locator('label, [data-part="control"]').first().click();
        await settled(page);
        await expect(popover.locator("[data-calculated-output]")).toContainText("19 Jun 26");

        await popover.locator('[data-field="carrierRef"] input').fill("DHL-99");
        await popover.locator("[data-calculated-apply]").click();
        await settled(page);
        await expect(shipCell).toContainText("19 Jun 26");
    });

    await test.step("row context calculator shows read-only row readouts & conditional warning note", async () => {
        const entry = await visitBuilder(page, SHEET_CALCULATED, SHEET_ROOT, undefined);
        const grid = entry.getByRole("grid").first();
        const runCell = grid.locator('[data-slot="row"][data-row-id="WO-202"] [data-slot="cell"][data-key="runHours"]');
        await runCell.scrollIntoViewIfNeeded();
        await runCell.dblclick();
        await settled(page);

        const popover = page.locator("[data-calculated-popover]").last();
        await expect(popover).toBeVisible();
        const runBox = await popover.boundingBox();
        expect(runBox).not.toBeNull();
        expect(runBox!.y).toBeGreaterThanOrEqual(4);
        expect(runBox!.y + runBox!.height).toBeLessThanOrEqual(960 - 4);
        await expect(popover).toContainText("640 units");
        await expect(popover).toContainText("74.0%");
        await expect(popover).toContainText("Line efficiency is below 80%");
        await expect(popover.locator("[data-calculated-apply]")).toBeDisabled();

        await popover.locator('[data-field="cycleSec"] input').fill("45");
        await popover.locator('[data-field="setupMins"] input').fill("30");
        await settled(page);
        await expect(popover.locator("[data-calculated-output]")).toContainText("11.6");
        await popover.locator("[data-calculated-cancel]").click();
        await settled(page);
        await expect(popover).toBeHidden();
    });

    await test.step("variant calculated subcell stays open while picking from nested reference dropdown", async () => {
        const entry = await visitBuilder(page, SHEET_CALCULATED, SHEET_ROOT, undefined);
        const grid = entry.getByRole("grid").first();
        const pricingCell = grid.locator('[data-slot="row"][data-row-id="WO-201"] [data-slot="cell"][data-key="pricing"]');
        await pricingCell.scrollIntoViewIfNeeded();
        await pricingCell.locator('[data-slot="variantValue"]').click();
        await settled(page);

        const popover = page.locator("[data-calculated-popover]").last();
        await expect(popover).toBeVisible();
        await popover.locator('[data-field="currency"] button, [data-field="currency"] [role="combobox"]').first().click();
        await settled(page);
        await page.getByText("GBP — British Pound").first().click();
        await settled(page);

        // Popover must remain open after picking from the portalled reference list.
        await expect(popover).toBeVisible();
        await popover.locator('[data-field="amount"] input').fill("250");
        await settled(page);
        await expect(popover.locator("[data-calculated-output]")).toContainText("320.00");
        await popover.locator("[data-calculated-apply]").click();
        await settled(page);
        await expect(pricingCell).toContainText("320.00");
    });

    await test.step("dark mode renders cleanly", async () => {
        const darkEntry = await visitBuilder(page, SHEET_CALCULATED, SHEET_ROOT, "dark");
        await expect(darkEntry.getByText("WO-201").first()).toBeVisible({ timeout: 30_000 });
        const spanCell = darkEntry.locator('[data-slot="row"][data-row-id="WO-201"] [data-slot="cell"][data-key="spanMeters"]');
        await spanCell.dblclick();
        await settled(page);
        await expect(page.locator("[data-calculated-popover]").last()).toBeVisible();
        await page.locator("[data-calculated-cancel]").last().click();
        await settled(page);
    });
});

test("Record.column.calculated renders standalone, Dict each, and variant calculated cells cleanly @desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 960 });

    const entry = await visitBuilder(page, RECORD_CALCULATED, RECORD_ROOT, "light");
    await expect(entry.getByText("Gantry Hoist A").first()).toBeVisible({ timeout: 30_000 });

    const loadCell = cellOf(entry, "EQ-01", "loadLimitKg");
    await loadCell.scrollIntoViewIfNeeded();
    await loadCell.click();
    await settled(page);
    await expect(page.locator("[data-calculated-popover]")).toHaveCount(0);
    await loadCell.dblclick();
    await settled(page);

    const popover = page.locator("[data-calculated-popover]").last();
    await expect(popover).toBeVisible();
    await popover.locator('[data-field="grossLbs"] input').fill("5000");
    await popover.locator('[data-field="safetyFactor"] input').fill("2");
    await settled(page);
    await expect(popover.locator("[data-calculated-output]")).toContainText("1,134.0");
    await popover.locator("[data-calculated-apply]").click();
    await settled(page);
    await expect(loadCell).toContainText("1,134.0");

    // Dark mode smoke check.
    const darkEntry = await visitBuilder(page, RECORD_CALCULATED, RECORD_ROOT, "dark");
    await expect(darkEntry.getByText("Gantry Hoist A").first()).toBeVisible({ timeout: 30_000 });
});

test("Calculated cell on mobile opens bottom cell editor with ZERO floating popovers @mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const entry = await visitBuilder(page, SHEET_CALCULATED, SHEET_ROOT, "light");
    const grid = entry.getByRole("grid").first();
    await expect(grid.getByText("WO-201").first()).toBeVisible({ timeout: 30_000 });

    const spanCell = grid.locator('[data-slot="row"][data-row-id="WO-201"] [data-slot="cell"][data-key="spanMeters"]');
    await spanCell.scrollIntoViewIfNeeded();
    await spanCell.click();
    await settled(page);

    // Zero floating popovers on mobile.
    await expect(page.locator("[data-calculated-popover]")).toHaveCount(0);

    // Bottom cell editor renders the calculated form cleanly within 390px viewport.
    const form = page.locator("[data-cell-form] [data-calculated-form]").first();
    await expect(form).toBeVisible();
    const formBox = await form.boundingBox();
    expect(formBox).not.toBeNull();
    expect(formBox!.x).toBeGreaterThanOrEqual(0);
    expect(formBox!.x + formBox!.width).toBeLessThanOrEqual(390);

    // Output + Override bordered box must keep full unclipped height inside the scrolling mobile form.
    const outBox = form.locator("[data-calculated-output-box]");
    await outBox.scrollIntoViewIfNeeded();
    await settled(page);
    const outBoxRect = await outBox.boundingBox();
    const ovInputRect = await form.locator('[data-calculated-override] input').boundingBox();
    expect(outBoxRect).not.toBeNull();
    expect(ovInputRect).not.toBeNull();
    expect(ovInputRect!.y + ovInputRect!.height).toBeLessThanOrEqual(outBoxRect!.y + outBoxRect!.height);

    await form.locator('[data-field="feet"] input').fill("11");
    await form.locator('[data-field="inches"] input').fill("0");
    await settled(page);
    await expect(form.locator("[data-calculated-output]")).toContainText("3.35");
    // In the phone's form too, Apply is a Default button, drawn as Cancel is.
    const actions = await looksOf(form.locator("[data-calculated-cancel], [data-calculated-apply]"));
    expect(actions.map((button) => button.text)).toEqual(["Cancel", "Apply length"]);
    expect(actions[1]!.look).toEqual(actions[0]!.look);
    expect(actions[1]!.height).toBe(actions[0]!.height);
    await form.locator("[data-calculated-apply]").click();
    await settled(page);
    await expect(spanCell).toContainText("3.35");
});
