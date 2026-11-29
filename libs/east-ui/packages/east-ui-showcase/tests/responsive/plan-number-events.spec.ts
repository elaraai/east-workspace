/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Event kinds on a number axis (`planNumberAxisEvents`), measured in a real
 * browser:
 *
 * - Sample at 2.25 sits in Day 2's column, 8.0 past the now line (7.44), and
 *   the Treatment on Batch B spans 3.0 to 5.5, with no "0 h" / "Hours" stat;
 * - Clicking the 2.25 sample shows Sample, its title, Reading and Note in the
 *   inspector; editing Reading + Save persists to the record, and Discard
 *   restores it;
 * - Dropping a Treatment library card on Batch B at Day 9 creates a treatment
 *   starting at 9 (ending at 11.5); dragging the 2.25 sample one step right
 *   preserves its fractional offset and lands it at 3.25.
 */

import { expect, type Locator } from "playwright/test";
import { test } from "./kept-page";
import { PLAN_EVENT_EXAMPLES, remount, rowSel } from "./plan-page";
import { boxOf, centre, libraryOf, openCards, openPrintWorks, pickUp } from "./plan-builder-page";
import { settled } from "./settle";

const STEPS = 16;
const BATCH_A_MARKS = rowSel("batches.marks", "A");
const BATCH_B = rowSel("batches", "B");

const inspectorOf = (entry: Locator) => entry.locator("[data-builder-frame] > [data-frame-slot='body'] > [data-frame-slot='end']");
const toolbarOf = (entry: Locator) => entry.locator("[data-builder-frame] > [data-frame-slot='toolbar']");

test.describe("event kinds on a number axis", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "desktop canvas drag and inspector check");

    test("planNumberAxisEvents: placement, inspector Save/Discard, library drop at Day 9, and fractional step drag 2.25 -> 3.25 @desktop", async ({ page }) => {
        const entry = await openPrintWorks(page, "pinned", "light", "planNumberAxisEvents");
        const insp = inspectorOf(entry);
        if (await insp.getAttribute("data-collapsed") !== null) {
            await entry.locator("[data-builder-frame]").first().getByRole("button", { name: "Expand Inspector" }).click();
            await settled(page);
        }

        const sample2 = entry.locator(`${BATCH_A_MARKS} [role="button"][data-mark*='"S-2"']`);
        const sample3 = entry.locator(`${BATCH_A_MARKS} [role="button"][data-mark*='"S-3"']`);
        const treatment1 = entry.locator(`${BATCH_B} [data-run*='"T-1"']`);
        await expect(sample2).toBeVisible();
        await expect(sample3).toBeVisible();
        await expect(treatment1).toBeVisible();

        // Check #2: no "0 h" / "Hours" stat in inspector, 2.25 in Day 2's column, 8.0 past now (7.44), T-1 spans 3.0..5.5.
        await expect(insp.locator('[data-count="hours"]')).toHaveCount(0);
        expect((await insp.textContent()) ?? "").not.toMatch(/\b0\s*h\b|\bHours\b/);

        const marksPlot = await boxOf(entry.locator(`${BATCH_A_MARKS} [data-plan-plot]`));
        const bPlot = await boxOf(entry.locator(`${BATCH_B} [data-plan-plot]`));
        const s2Box = await boxOf(sample2);
        const s3Box = await boxOf(sample3);
        const t1Box = await boxOf(treatment1);

        const s2CenterFrac = (s2Box.x + s2Box.width / 2 - marksPlot.x) / marksPlot.width;
        const s3CenterFrac = (s3Box.x + s3Box.width / 2 - marksPlot.x) / marksPlot.width;
        expect(s2CenterFrac).toBeGreaterThanOrEqual(2 / STEPS);
        expect(s2CenterFrac).toBeLessThan(3 / STEPS);
        expect(s2CenterFrac).toBeCloseTo(2.25 / STEPS, 2);
        expect(s3CenterFrac).toBeGreaterThan(7.44 / STEPS);
        expect(s3CenterFrac).toBeCloseTo(8.0 / STEPS, 2);

        const t1LeftFrac = (t1Box.x - bPlot.x) / bPlot.width;
        const t1RightFrac = (t1Box.x + t1Box.width - bPlot.x) / bPlot.width;
        expect(t1LeftFrac).toBeCloseTo(3.0 / STEPS, 2);
        expect(t1RightFrac).toBeCloseTo(5.5 / STEPS, 2);

        // Check #3: click 2.25 sample -> inspector shows Sample, Day 2 assay, Reading, Note; edit + Save, then edit + Discard.
        await sample2.click();
        await settled(page);
        await expect(insp.locator("[data-inspector-kind]")).toHaveText("Sample");
        await expect(insp.locator("[data-inspector-title]")).toHaveText("Day 2 assay");
        await expect(insp.locator('[data-fact="at"]')).toHaveText("2.25");
        await expect(insp.locator('[data-field="reading"]')).toContainText("Reading");
        await expect(insp.locator('[data-field="note"]')).toContainText("Note");
        expect((await insp.textContent()) ?? "").not.toMatch(/\b0\s*h\b|\bHours\b/);

        const readingInput = insp.locator('[data-field="reading"] input');
        await readingInput.fill("18.5");
        await readingInput.press("Enter");
        await settled(page);

        const saveBtn = toolbarOf(entry).getByRole("button", { name: "Save", exact: true });
        await expect(saveBtn).toBeEnabled();
        await saveBtn.click();
        await expect(saveBtn).toBeDisabled({ timeout: 10_000 });
        await settled(page);

        // Edit again and Discard -> restores saved 18.5.
        await readingInput.fill("77.25");
        await readingInput.press("Enter");
        await settled(page);
        const discardBtn = toolbarOf(entry).getByRole("button", { name: "Discard", exact: true });
        await expect(discardBtn).toBeEnabled();
        await discardBtn.click();
        await expect(readingInput).toHaveValue("18.5");
        await settled(page);

        // Check #4a: drop Treatment library card ("Nutrient feed", 2.5 units) onto Batch B at Day 9.
        // Editing in the right-hand inspector can horizontally scroll the showcase's container past the left sidebar;
        // reset horizontal scroll before picking up the library card on the left.
        await entry.locator("[data-plan-frame]").evaluate((frame) => {
            window.scrollTo(0, window.scrollY);
            for (let el: HTMLElement | null = frame as HTMLElement; el !== null; el = el.parentElement) {
                if (el.scrollLeft !== 0) el.scrollLeft = 0;
            }
        });
        await settled(page);
        const pane = libraryOf(entry);
        const card = openCards(pane).filter({ hasText: "Nutrient feed" });
        await expect(card).toHaveAttribute("data-draggable", "");
        await pickUp(page, card);
        await expect(card).toHaveAttribute("data-dragging", "");
        const bPlotLocator = entry.locator(`${BATCH_B} [data-plan-plot]`);
        const bBoxNow = await boxOf(bPlotLocator);
        const day9X = bBoxNow.x + ((9 + 0.5) / STEPS) * bBoxNow.width;
        const day9Y = bBoxNow.y + bBoxNow.height / 2;
        await page.mouse.move(day9X, day9Y, { steps: 8 });
        await expect(bPlotLocator).toHaveAttribute("data-drop-active", "");
        await expect(page.locator("[data-drag-caption]")).toContainText("Nutrient feed · Batch B · 9");
        await page.mouse.up();
        await settled(page);

        // New treatment starts at 9 and ends at 11.5 (selected in inspector).
        await expect(insp.locator("[data-inspector-kind]")).toHaveText("Treatment");
        await expect(insp.locator('[data-fact="start"]')).toHaveText("9");
        await expect(insp.locator('[data-fact="end"]')).toHaveText("11.5");

        // Check #4b: drag 2.25 sample one step right -> lands at 3.25.
        const s2Now = await centre(sample2);
        const stepPx = (await boxOf(entry.locator(`${BATCH_A_MARKS} [data-plan-plot]`))).width / STEPS;
        await page.mouse.move(s2Now.x, s2Now.y);
        await page.mouse.down();
        await page.mouse.move(s2Now.x + stepPx, s2Now.y, { steps: 8 });
        await expect(page.locator("[data-drag-caption]")).toContainText("3.25");
        await page.mouse.up();
        await settled(page);

        await expect(sample2).toHaveAttribute("data-plan-frac", (3.25 / STEPS).toFixed(4));
        await sample2.click();
        await settled(page);
        await expect(insp.locator('[data-fact="at"]')).toHaveText("3.25");

        // Save both mutations and confirm they survive a remount over the same in-page e3.
        await saveBtn.click();
        await expect(saveBtn).toBeDisabled({ timeout: 10_000 });
        await settled(page);

        const reloaded = await remount(page, "planNumberAxisEvents", PLAN_EVENT_EXAMPLES);
        const s2Reloaded = reloaded.locator(`${BATCH_A_MARKS} [role="button"][data-mark*='"S-2"']`);
        await expect(s2Reloaded).toHaveAttribute("data-plan-frac", (3.25 / STEPS).toFixed(4));
        await expect(reloaded.locator(`${BATCH_B} [data-run]`)).toHaveCount(2);
    });
});
