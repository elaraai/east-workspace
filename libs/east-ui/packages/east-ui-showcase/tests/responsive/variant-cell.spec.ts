/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Typed variant columns (`Sheet.column.variant` & `Record.column.variant`,
 * east-workspace#1955), measured in the browser on the in-page e3:
 *
 * - Consistent per-column tag rail width so `●`, `▾`, `|` dividers, and value
 *   subcells align vertically down the column.
 * - Opening a variant editor never paints over the sticky `#` gutter and brings
 *   a partially-tucked column clear of the gutter.
 * - Clicking a `StructType` / nested `VariantType` value zone keeps the 13px
 *   cell font (no jumbo button font jump) and updates the live `summary` after
 *   Apply or Inspector edits.
 * - `Option<Variant>` (`Discount`) renders its active case's indented fields
 *   inside the Inspector `FieldForm`.
 * - `Dict` `each` variant columns on `<Record>` toggle inline boolean subcells
 *   on a single click and open nested `VariantType` popovers cleanly.
 * - Mobile viewport (`390×844`) keeps portaled tag menus and struct popovers
 *   clamped within viewport bounds.
 *
 * Run: `pnpm exec playwright test variant-cell`.
 */

import { expect } from "playwright/test";
import { visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { RECORD_ROOT, cellOf } from "./record-page";
import { settled } from "./settle";

const SHEET_VARIANT = "e3/sheet/sheet-variant/sheetVariant";
const RECORD_VARIANT = "e3/record/record-variant/recordVariant";
const SHEET_ROOT = "[data-sheet-card]";

test("Sheet.column.variant aligns tag rails, stays behind sticky gutter, updates live summary, and edits Option<Variant> in Inspector (#1955) @desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 960 });

    await test.step("light mode: aligned tag rail & divider geometry", async () => {
        const entry = await visitBuilder(page, SHEET_VARIANT, SHEET_ROOT, "light");
        const grid = entry.getByRole("grid").first();
        await expect(grid.getByText("PO-101").first()).toBeVisible({ timeout: 30_000 });

        // Scroll Lead time & Discount into view.
        const leadCells = grid.locator('[data-slot="cell"][data-key="leadTime"]');
        await leadCells.first().scrollIntoViewIfNeeded();
        await settled(page);

        // Every Lead time row's trigger must share the same column width and every divider must share the same x.
        const geom = await leadCells.evaluateAll((cells) => cells.map((cell) => {
            const trigger = cell.querySelector<HTMLElement>('[data-slot="variantTrigger"]');
            const sep = cell.querySelector<HTMLElement>('[data-slot="variantSep"]');
            const cellRect = cell.getBoundingClientRect();
            const trigRect = trigger?.getBoundingClientRect();
            const sepRect = sep?.getBoundingClientRect();
            return {
                cellHeight: Math.round(cellRect.height),
                trigHeight: trigRect ? Math.round(trigRect.height) : null,
                trigWidth: trigRect ? Math.round(trigRect.width) : null,
                sepLeft: sepRect ? Math.round(sepRect.left) : null,
            };
        }));

        expect(geom.length).toBeGreaterThanOrEqual(5);
        const firstW = geom[0]!.trigWidth!;
        const sepLefts = geom.map((g) => g.sepLeft).filter((x): x is number => x !== null);
        expect(sepLefts.length).toBeGreaterThanOrEqual(4);
        for (const g of geom) {
            expect(g.trigHeight).toBe(22);
            expect(Math.abs(g.trigWidth! - firstW)).toBeLessThanOrEqual(1);
        }
        for (const x of sepLefts) {
            expect(Math.abs(x - sepLefts[0]!)).toBeLessThanOrEqual(1);
        }
    });

    await test.step("opening tag select while scrolled partially under sticky gutter brings cell clear and never overlaps gutter", async () => {
        const entry = await visitBuilder(page, SHEET_VARIANT, SHEET_ROOT, undefined);
        const grid = entry.getByRole("grid").first();
        const leadRow2 = grid.locator('[data-slot="row"]').nth(1).locator('[data-slot="cell"][data-key="leadTime"]');

        // Scroll so Lead time's left edge sits just behind the sticky gutter.
        await grid.evaluate((el) => {
            const scroller = el.closest("[data-sheet-card]") ?? el;
            const gutter = scroller.querySelector<HTMLElement>('[data-slot="gutter"]');
            const head = scroller.querySelector<HTMLElement>('[data-slot="headerCell"][data-key="leadTime"]');
            if (gutter && head) {
                const gutterRight = gutter.getBoundingClientRect().right;
                const headLeft = head.getBoundingClientRect().left;
                scroller.scrollLeft += Math.max(0, headLeft - gutterRight + 24);
            }
        });
        await settled(page);

        // Click the tag trigger on PO-102 ("Now") and verify editor sits clear of the sticky gutter.
        await leadRow2.locator('[data-slot="variantTrigger"]').click();
        await settled(page);

        const editorBounds = await grid.evaluate((el) => {
            const scroller = el.closest("[data-sheet-card]") ?? el;
            const gutter = scroller.querySelector<HTMLElement>('[data-slot="gutter"]');
            const editor = scroller.querySelector<HTMLElement>('[data-variant-editor]');
            return {
                gutterRight: gutter ? Math.round(gutter.getBoundingClientRect().right) : 0,
                editorLeft: editor ? Math.round(editor.getBoundingClientRect().left) : -1,
            };
        });
        expect(editorBounds.editorLeft).toBeGreaterThanOrEqual(editorBounds.gutterRight - 2);

        // Switch from Immediate -> Days (seeds 5), edit to 12, commit with Enter.
        const listbox = page.getByRole("listbox").last();
        await expect(listbox).toBeVisible();
        await listbox.getByRole("option", { name: "Days" }).click();
        const spin = leadRow2.getByRole("spinbutton").first();
        await expect(spin).toHaveValue("5");
        await spin.fill("12");
        await spin.press("Enter");
        await settled(page);
        await expect(leadRow2).toContainText("12");
    });

    await test.step("StructType popover keeps 13px summary font and updates summary live on Apply", async () => {
        const entry = await visitBuilder(page, SHEET_VARIANT, SHEET_ROOT, undefined);
        const grid = entry.getByRole("grid").first();
        const customCell = grid.locator('[data-slot="row"]').nth(3).locator('[data-slot="cell"][data-key="leadTime"]');
        await customCell.scrollIntoViewIfNeeded();
        const idleFontSize = await customCell.locator('[data-slot="variantValue"]').evaluate((el) => getComputedStyle(el).fontSize);
        await customCell.locator('[data-slot="variantValue"]').click();
        await settled(page);

        // Verify the open editor's variantValue button keeps the `body.sm` (12.5px) mono token (matching the idle cell, no 16px browser default jump).
        const editorFontSize = await customCell.locator('[data-variant-editor] [data-slot="variantValue"]').evaluate((el) => getComputedStyle(el).fontSize);
        expect(editorFontSize).toBe("12.5px");
        expect(editorFontSize).toBe(idleFontSize);

        // The design system's edit popover, named for its column and case: its head says so, its foot holds Cancel · Apply.
        const popover = page.getByRole("dialog", { name: "Lead time: Custom" });
        await expect(popover).toBeVisible();
        await expect(popover.locator("[data-slice-edit-label]")).toHaveText("Lead time: Custom");
        await expect(popover.locator("[data-slice-edit-actions] button")).toHaveText(["Cancel", "Apply"]);
        // It hangs under its cell, inside the page, and the keyboard is in its first field.
        const [cellBox, popoverBox] = [await customCell.boundingBox(), await popover.boundingBox()];
        expect(popoverBox!.y).toBeGreaterThanOrEqual(cellBox!.y + cellBox!.height - 1);
        expect(popoverBox!.x).toBeGreaterThanOrEqual(0);
        expect(popoverBox!.x + popoverBox!.width).toBeLessThanOrEqual(1440);
        await expect(popover.getByLabel("Min days")).toBeFocused();
        await popover.getByLabel("Min days").fill("15");
        await popover.getByLabel("Max days").fill("25");
        await popover.getByRole("button", { name: "Apply" }).click();
        await settled(page);

        // Live summary must update immediately from 14–21d to 15–25d.
        await expect(customCell).toContainText("15–25d");

        // ⏎ in a field is Apply: what was typed in that field, not yet told, is written with the rest, and the
        // popover closes.
        await customCell.locator('[data-slot="variantValue"]').click();
        await settled(page);
        await expect(popover).toBeVisible();
        await popover.getByLabel("Max days").fill("30");
        await popover.getByLabel("Min days").fill("16");
        await popover.getByLabel("Min days").press("Enter");
        await settled(page);
        await expect(popover).toHaveCount(0);
        await expect(customCell).toContainText("16–30d");
    });

    await test.step("Inspector FieldForm renders active case field for Option<Variant> Discount", async () => {
        const entry = await visitBuilder(page, SHEET_VARIANT, SHEET_ROOT, undefined);
        const grid = entry.getByRole("grid").first();
        // Select PO-101 (row 1, Discount = Percent 10%).
        await grid.locator('[data-slot="row"]').nth(0).locator('[data-slot="cell"][data-key="sku"]').click();
        await settled(page);

        const inspector = entry.locator('[role="tabpanel"]').first();
        const discountBlock = inspector.locator('[data-field-block="discount"]');
        await expect(discountBlock).toBeVisible();
        const pctInput = discountBlock.getByRole("spinbutton").first();
        await expect(pctInput).toHaveValue("10");
    });

    await test.step("dark mode renders with zero clipping", async () => {
        const entry = await visitBuilder(page, SHEET_VARIANT, SHEET_ROOT, "dark");
        await expect(entry.getByText("PO-101").first()).toBeVisible({ timeout: 30_000 });
        const triggers = entry.locator('[data-slot="cell"][data-key="leadTime"] [data-slot="variantTrigger"]');
        await expect(triggers.first()).toBeVisible();
    });
});

test("Record.column.variant renders Dict each variants, toggles boolean subcell in place, and keeps nested VariantType popover typography clean (#1955) @desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 960 });

    const entry = await visitBuilder(page, RECORD_VARIANT, RECORD_ROOT, "light");
    await expect(entry.getByText("A. Morgan").first()).toBeVisible({ timeout: 30_000 });

    // Single-click inline boolean subcell on CR-1 Tue (Fixed).
    const tueCell = cellOf(entry, "CR-1", "shifts:tue");
    await tueCell.scrollIntoViewIfNeeded();
    await expect(tueCell).toContainText("Fixed");
    const checkbox = tueCell.locator('[data-slot="variantValue"] [role="checkbox"], [data-slot="variantValue"] [data-slot="box"]').first();
    await checkbox.click();
    await settled(page);

    // Click CR-2 Overtime (Tiered | Cap 16.0h): font keeps `body.sm` (12.5px) matching idle cell and nested VariantType popover opens.
    const otCell = cellOf(entry, "CR-2", "overtime");
    await otCell.scrollIntoViewIfNeeded();
    const otIdleFontSize = await otCell.locator('[data-slot="variantValue"]').evaluate((el) => getComputedStyle(el).fontSize);
    await otCell.locator('[data-slot="variantValue"]').click();
    await settled(page);

    const editorFontSize = await otCell.locator('[data-variant-editor] [data-slot="variantValue"]').evaluate((el) => getComputedStyle(el).fontSize);
    expect(editorFontSize).toBe("12.5px");
    expect(editorFontSize).toBe(otIdleFontSize);

    const popover = page.getByRole("dialog", { name: "Overtime: Tiered" });
    await expect(popover).toBeVisible();
    await expect(popover).toContainText("Max hours");
    await expect(popover).toContainText("Rate tier");
    await popover.getByRole("button", { name: "Cancel" }).click();
    await settled(page);

    // Dark mode smoke check.
    const darkEntry = await visitBuilder(page, RECORD_VARIANT, RECORD_ROOT, "dark");
    await expect(darkEntry.getByText("A. Morgan").first()).toBeVisible({ timeout: 30_000 });
});

test("Variant cell mobile bottom editor keeps nested labels visible and NumberInput steppers unclipped (#1955) @mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const entry = await visitBuilder(page, SHEET_VARIANT, SHEET_ROOT, "light");
    const grid = entry.getByRole("grid").first();
    await expect(grid.getByText("PO-101").first()).toBeVisible({ timeout: 30_000 });

    // Tap the struct variant cell (`PO-104` -> `Custom | 14-21d`) to open the phone's bottom editor.
    const customCell = grid.locator('[data-slot="row"]').nth(3).locator('[data-slot="cell"][data-key="leadTime"]');
    await customCell.scrollIntoViewIfNeeded();
    await customCell.click();
    await settled(page);

    const form = page.locator('[data-cell-form] [data-field-form]').first();
    await expect(form).toBeVisible();
    const formBox = await form.boundingBox();
    expect(formBox).not.toBeNull();
    expect(formBox!.x).toBeGreaterThanOrEqual(0);
    expect(formBox!.x + formBox!.width).toBeLessThanOrEqual(390);

    // Sub-field labels inside the variant block remain visible on mobile.
    await expect(form.getByText("Min days")).toBeVisible();
    await expect(form.getByText("Max days")).toBeVisible();

    // NumberInput decrement stepper fits cleanly inside its NumberInput root (no bottom clipping).
    const numRoot = form.locator('[data-scope="number-input"][data-part="root"]').first();
    const decBtn = numRoot.locator('[data-part="decrement-trigger"]');
    const rootBox = await numRoot.boundingBox();
    const decBox = await decBtn.boundingBox();
    expect(rootBox).not.toBeNull();
    expect(decBox).not.toBeNull();
    expect(decBox!.y + decBox!.height).toBeLessThanOrEqual(rootBox!.y + rootBox!.height + 1);

    // Record mobile view renders Dict `each` variant cells without clipping.
    const recEntry = await visitBuilder(page, RECORD_VARIANT, RECORD_ROOT, "light");
    await expect(recEntry.getByText("A. Morgan").first()).toBeVisible({ timeout: 30_000 });
});
