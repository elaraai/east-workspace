/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Trace's steps with no value, measured in the page: the doors' example
 * (`traceNoValue`), at the Trace's own steps and across a narrow cell. A step
 * whose value is no finite number draws the no-data hatch over no fill, with
 * no value on it and no edge, and says so on hover; every other step's value
 * stands on its step, a 0 among them on its fill. Across the narrow cell too,
 * whose steps have room for two figures and not three: a NaN once printed its
 * three letters there, every value stood as wide as they did, and none was
 * drawn.
 *
 * Run: `pnpm exec playwright test trace-no-value`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";

const ROUTE = "display/trace/traceNoValue";

/** One step as the page draws it. */
interface StepBox {
    /** Its hover: its label, its value or no data, and whether it is measured or predicted. */
    title: string;
    /** Whether it is drawn as no data. */
    none: boolean;
    /** Its fill, its hatch and its edge's colour, as computed. */
    fill: string;
    image: string;
    edge: string;
    /** Its value's text, where it has one, and whether it stands on its step rather than wrapped under its edge. */
    value: string | undefined;
    drawn: boolean;
}

/**
 * The example's entry, opened at its route in the light theme, its preview mounted.
 *
 * @param page - The showcase's page
 * @returns The entry
 */
async function open(page: Page): Promise<Locator> {
    await page.goto(`/?theme=light#${ROUTE}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${ROUTE}"]`) });
    await entry.scrollIntoViewIfNeeded();
    await settled(page);
    expect(await entry.locator("[data-example-deferred]").count(), "the example's preview is mounted").toBe(0);
    return entry;
}

/**
 * Each Trace of the example, its steps in order: its tracks' steps one track after another.
 *
 * @param entry - The example's entry
 * @returns The traces' steps
 */
function measure(entry: Locator): Promise<StepBox[][]> {
    return entry.evaluate((root) => [...root.querySelectorAll<HTMLElement>("[data-future]")].map((trace) =>
        [...trace.querySelectorAll<HTMLElement>("[title$='measured'], [title$='predicted']")].map((step) => {
            const s = getComputedStyle(step);
            const value = step.firstElementChild as HTMLElement | null;
            const b = step.getBoundingClientRect();
            const v = value?.getBoundingClientRect();
            // Drawn: displayed, and standing on its step rather than wrapped under its edge, out of sight.
            const drawn = value !== null && v !== undefined && getComputedStyle(value).display !== "none"
                && v.top < b.bottom - 0.5 && v.left >= b.left - 0.5 && v.right <= b.right + 0.5;
            return {
                title: step.title,
                none: step.hasAttribute("data-nodata"),
                fill: s.backgroundColor,
                image: s.backgroundImage,
                edge: getComputedStyle(step, "::after").borderTopColor,
                value: value?.textContent ?? undefined,
                drawn,
            };
        })));
}

/** No colour at all, as the page computes it. */
const CLEAR = "rgba(0, 0, 0, 0)";

test("a step with no value draws the no-data hatch over no fill, with no value and no edge, and the values beside it stand on their steps — across a narrow cell's two figures a step too @desktop", async ({ page }) => {
    const entry = await open(page);
    const [own, narrow] = await measure(entry);
    // The doors' readings: North's Tuesday and South's Monday, Tuesday and next Monday have none; across the cell, North's.
    expect(own!.map((s) => s.none)).toEqual([
        false, true, false, false, false, false, false, false,
        true, true, false, false, false, false, false, true,
    ]);
    expect(narrow!.map((s) => s.none)).toEqual([false, true, false, false, false, false, false, false]);
    for (const [at, steps] of [["at its own steps", own!], ["across a narrow cell", narrow!]] as const) {
        for (const s of steps.filter((step) => step.none)) {
            expect([/no data · (measured|predicted)$/.test(s.title), s.value, s.fill, s.image.startsWith("repeating-linear-gradient"), s.edge], `${at}: ${s.title}`)
                .toEqual([true, undefined, CLEAR, true, CLEAR]);
        }
        // Every value drawn on its step, on a fill of its level — the shut Sunday's 0 among them.
        for (const s of steps.filter((step) => !step.none)) {
            expect([s.drawn, s.fill !== CLEAR, s.image], `${at}: ${s.title}`).toEqual([true, true, "none"]);
        }
    }
    expect(narrow!.map((s) => s.value)).toEqual(["12", undefined, "9", "11", "14", "8", "0", "10"]);
});
