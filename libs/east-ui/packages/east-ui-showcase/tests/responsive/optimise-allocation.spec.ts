/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Elara eye in the Allocation (#1409, #1420): the eye's checks (`optimise-eye.ts`) over its example, in both themes; and how
 * a run lands on a board of linked panels (#2098), on one too short to show its changes where they start:
 *
 *  - each panel scrolls to what changed in it before anything comes in, the bookings added unseen meanwhile;
 *  - the bookings come in one after another, across the panels, then what a shelf holds as a link reaches it, then the summaries;
 *  - Undo pressed while the panels still scroll takes the run back whole: nothing lands after it.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { OPTIMISE_BUILDERS, THEMES, checkEyeInFolds, checkRunFromEye, eyeTitle, runTitle } from "./optimise-eye";
import { settled } from "./settle";

for (const theme of THEMES) {
    test(eyeTitle("Allocation", theme), ({ page }) => checkEyeInFolds(page, OPTIMISE_BUILDERS.Allocation, theme));
    test(runTitle("Allocation", theme), ({ page }) => checkRunFromEye(page, OPTIMISE_BUILDERS.Allocation, theme));
}

const PANELS = "e3/allocation/optimise/allocationPanelsOptimise", ROOT = "[data-allocation-frame]";

/** Opens the linked panels' example with its three panels open and room for eight of their rows, each at its first. */
async function shortBoard(page: Page): Promise<Locator> {
    await page.setViewportSize({ width: 2560, height: 1200 });
    const entry = await visitBuilder(page, PANELS, ROOT, "light");
    await sizeBuilder(page, entry, ROOT, 1920);
    const frame = entry.locator(ROOT).first();
    await frame.locator("xpath=..").evaluate((el) => { (el as HTMLElement).style.height = "620px"; });
    await settled(page);
    await expect(frame.locator("[data-allocation-panel]")).toHaveCount(3);
    await frame.locator("[data-allocation-panel-box]").evaluateAll((boxes) => {
        for (const box of boxes) for (const el of box.querySelectorAll("*")) if (/auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = 0;
    });
    await settled(page);
    await expect(frame.locator("[data-optimise-button]")).toBeEnabled({ timeout: 30_000 });
    return frame;
}

/** What a run changed, as it is drawn: the panel, what it is, when it comes in, and whether all of it is inside its panel's rows. */
const changed = (frame: Locator) => frame.evaluate((root) => [...root.querySelectorAll<HTMLElement>("[data-allocation-panel-box] :is([data-op=add], [data-op=chg])")].map((el) => {
    const box = el.closest<HTMLElement>("[data-allocation-panel-box]")!, at = el.getBoundingClientRect(), summary = el.closest("[data-allocation-summary]") !== null;
    const pinned = box.querySelector("[data-allocation-summary]")!.getBoundingClientRect().bottom, end = box.getBoundingClientRect().bottom;
    return {
        panel: box.dataset.allocationPanelBox!, is: summary ? "summary" : el.dataset.allocationCard !== undefined ? "booking" : "held",
        delay: Number.parseFloat(el.style.getPropertyValue("--optimise-delay")), seen: summary || (at.top >= pinned - 1 && at.bottom <= end + 1),
    };
}));

test("a run on linked panels: each panel is at its changes as they land — the bookings one after another, then what they come to — and none is out of its view (#2098) @desktop", async ({ page }) => {
    const frame = await shortBoard(page);
    // What shows as the landing is about to start, read in the page: it is over in half a second.
    await frame.evaluate((root) => {
        const seen = { coming: 0, shown: 0 };
        (window as unknown as { __run: typeof seen }).__run = seen;
        const look = () => {
            if (root.closest("[data-index]")!.querySelector("[data-optimise-coming]") !== null) {
                seen.coming += 1;
                for (const el of root.querySelectorAll("[data-allocation-card][data-op=add]")) if (Number(getComputedStyle(el).opacity) > 0.01) seen.shown += 1;
            }
            requestAnimationFrame(look);
        };
        look();
    });
    await frame.locator("[data-optimise-button]").click();
    await expect(frame.locator("[data-optimise-banner='done']")).toBeVisible({ timeout: 45_000 });
    await expect(frame.locator("[data-allocation-card][data-op=add]").first()).toHaveAttribute("style", /--optimise-delay/, { timeout: 10_000 });
    const landed = await changed(frame), before = await page.evaluate(() => (window as unknown as { __run: { coming: number; shown: number } }).__run);
    expect(before.coming, "the panels scrolled before anything came in").toBeGreaterThan(0);
    expect(before.shown, "no booking showed before its turn").toBe(0);
    const of = (is: string) => landed.filter((change) => change.is === is), delays = (is: string) => of(is).map(({ delay }) => delay);
    // Three deliveries and two runs, each a step after the last, the deliveries first.
    const bookings = of("booking").sort((a, b) => a.delay - b.delay);
    expect(bookings.map(({ panel }) => panel)).toEqual(["bays", "bays", "bays", "lines", "lines"]);
    expect(bookings.map(({ delay }) => delay)).toEqual([0, 170, 340, 510, 680]);
    expect(Math.min(...delays("held")), "a shelf's bar after the first delivery").toBeGreaterThan(bookings[0]!.delay);
    const last = (panel: string) => Math.max(...landed.filter((change) => change.panel === panel && change.is !== "summary").map(({ delay }) => delay));
    for (const { panel, delay } of of("summary")) expect(delay, `${panel}'s summary comes in with what is under it, never after everything`).toBeLessThanOrEqual(last(panel) + 120);
    expect(of("held").length, "the shelves the run changed are drawn").toBeGreaterThanOrEqual(4);
    expect(landed.filter(({ seen }) => !seen), "nothing the run changed is out of its panel's view").toEqual([]);
});

test("Undo while the panels still scroll to a run's changes takes it all back, and nothing lands after it (#2098) @desktop", async ({ page }) => {
    const frame = await shortBoard(page);
    await frame.evaluate((root) => {
        const undo = [...root.querySelectorAll<HTMLButtonElement>("[data-frame-slot='toolbar'] button")].find((button) => button.getAttribute("aria-label") === "Undo")!;
        const seen = { pressed: false, landed: false };
        (window as unknown as { __undo: typeof seen }).__undo = seen;
        const look = () => {
            const entry = root.closest("[data-index]")!;
            if (!seen.pressed && entry.querySelector("[data-optimise-coming]") !== null) { undo.click(); seen.pressed = true; }
            if (entry.querySelector("[data-optimise-landing]") !== null) seen.landed = true;
            requestAnimationFrame(look);
        };
        look();
    });
    await frame.locator("[data-optimise-button]").click();
    await page.waitForFunction(() => (window as unknown as { __undo: { pressed: boolean } }).__undo.pressed, undefined, { timeout: 45_000 });
    // Longer than the panels are waited for at most: a landing left waiting would have started.
    await page.waitForTimeout(1500);
    await settled(page);
    expect(await page.evaluate(() => (window as unknown as { __undo: { landed: boolean } }).__undo.landed)).toBe(false);
    for (const left of ["[data-op]", "[data-optimise-banner]", "[data-snap-suspended]"]) await expect(frame.locator(left)).toHaveCount(0);
    await expect(frame.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});
