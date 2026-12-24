/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Elara eye's menu of decisions on the Allocation's linked panels, over the warehouse part planned:
 *
 *  - the entry the pointer is on marks the heads of the panels it is about, open or folded to a rail, and draws nothing on a
 *    booking or a shelf's bar, which a run's own marks are;
 *  - a panel a run is about that is folded opens, and stands still, before the panels scroll to what changed and anything
 *    comes in; and the run changes its own decision alone.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { settled } from "./settle";

const DECISIONS = "e3/allocation/decisions/allocationPanelsDecisions", ROOT = "[data-allocation-frame]";

/** Opens the example at a width, the eye ready. */
async function board(page: Page, theme: "light" | "dark", width: number): Promise<Locator> {
    await page.setViewportSize({ width: Math.max(1600, width + 640), height: 1100 });
    const entry = await visitBuilder(page, DECISIONS, ROOT, theme);
    await sizeBuilder(page, entry, ROOT, width);
    const frame = entry.locator(ROOT).first();
    await expect(frame.locator("[data-optimise-button]")).toBeEnabled({ timeout: 30_000 });
    await settled(page);
    return frame;
}
const choice = (page: Page, key: string) => page.locator(`[data-optimise-choice="${key}"]`);
/** Each panel by its slot, in order, and whether it is folded to its rail. */
const panels = (frame: Locator) => frame.locator("[data-allocation-panel-box]").evaluateAll((boxes) => boxes.map((el) => [(el as HTMLElement).dataset.allocationPanelBox!, el.getBoundingClientRect().width < 60] as const));
/** The panels marked as what the entry is about, in order. */
const aimed = (frame: Locator) => frame.locator("[data-allocation-panel-box][data-optimise-aim]").evaluateAll((boxes) => boxes.map((el) => (el as HTMLElement).dataset.allocationPanelBox!));
/** How every booking and every bar of a shelf is drawn. */
const drawn = (frame: Locator) => frame.evaluate((root) => [...root.querySelectorAll("[data-allocation-card], [data-allocation-cell], [data-allocation-link]")].map((el) => {
    const style = getComputedStyle(el);
    return [style.boxShadow, style.outline, style.borderColor, style.backgroundColor, style.color, style.opacity, style.stroke, style.filter].join(" ");
}));

for (const theme of ["light", "dark"] as const) {
    test(`the menu's entries mark the heads of the panels they are about, open or folded, and never a booking or a bar (${theme}) @desktop`, async ({ page }) => {
        const frame = await board(page, theme, 1240), before = await drawn(frame), at = await panels(frame);
        expect(before.length, "bookings are drawn").toBeGreaterThan(5);
        expect(at.map(([slot]) => slot)).toEqual(["bays", "shelves", "lines"]);
        expect(at.some(([, folded]) => folded) && at.some(([, folded]) => !folded), "one panel at least open, and one folded").toBe(true);
        await frame.locator("[data-optimise-more]").click();
        for (const [key, about] of [["day", ["bays", "shelves", "lines"]], ["bays", ["bays"]], ["shelves", ["bays", "shelves"]], ["pulls", ["shelves", "lines"]], ["lines", ["lines"]]] as const) {
            await choice(page, key).hover();
            await expect.poll(() => aimed(frame), { message: key }).toEqual(about);
            expect(await drawn(frame), `${key}: every booking and bar is drawn as before`).toEqual(before);
        }
        // The panels stay as they were: looking at an entry opens nothing.
        expect(await panels(frame)).toEqual(at);
        await page.keyboard.press("Escape");
        await expect.poll(() => aimed(frame)).toEqual([]);
    });
}

test("a decision about a folded panel opens it before anything lands, and changes its own part alone @desktop", async ({ page }) => {
    const frame = await board(page, "dark", 1240);
    const was = new Map(await panels(frame));
    expect(was.get("lines"), "the lines are folded at first").toBe(true);
    await frame.evaluate((root) => {
        const seen: { coming?: number; marked: number; steady: boolean; last: number } = { marked: 0, steady: true, last: 0 };
        (window as unknown as { __open: typeof seen }).__open = seen;
        const box = () => root.querySelector<HTMLElement>('[data-allocation-panel-box="lines"]')!.getBoundingClientRect().width;
        const look = () => {
            const entry = root.closest("[data-index]")!, coming = entry.querySelector("[data-optimise-coming]") !== null, width = box();
            if (coming) {
                seen.coming ??= width;
                if (Math.abs(width - seen.last) > 1 && seen.last !== 0) seen.steady = false;
                seen.last = width;
            } else if (seen.coming === undefined && root.querySelector("[data-allocation-card][data-op]") !== null) seen.marked += 1;
            requestAnimationFrame(look);
        };
        look();
    });
    await frame.locator("[data-optimise-more]").click();
    await choice(page, "lines").click();
    await expect(frame.locator("[data-optimise-banner='done']")).toBeVisible({ timeout: 45_000 });
    await expect(frame.locator('[data-allocation-panel-box="lines"] [data-allocation-card][data-op=add]').first()).toHaveAttribute("style", /--optimise-delay/, { timeout: 10_000 });
    const seen = await page.evaluate(() => (window as unknown as { __open: { coming?: number; marked: number; steady: boolean } }).__open);
    expect(seen.coming, "the lines were open as the landing began").toBeGreaterThan(200);
    expect([seen.steady, seen.marked], "at its full width all through the landing's scroll, and nothing marked before").toEqual([true, 0]);
    await settled(page);
    // The runs that waited are booked; no delivery is changed.
    expect(await frame.locator('[data-allocation-panel-box="lines"] [data-allocation-card][data-op=add]').count()).toBeGreaterThan(0);
    await expect(frame.locator('[data-allocation-panel-box="bays"] [data-allocation-card][data-op]')).toHaveCount(0);
    await expect(frame.locator("[data-optimise-aim]")).toHaveCount(0);
});
