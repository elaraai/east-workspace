/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Trace's step with no value (east-workspace#1915), measured in the page:
 * two presses' daily readings, three of them not taken (`traceNoValue`). A
 * step whose value is no finite number draws empty — no figure, no fill of its
 * own, the step's edge solid in the strong rule — at the size of every other
 * step and under its own day, so the steps after it stand where they would
 * with every reading taken. Past the now-line it takes no predicted look: its
 * edge stays solid where a predicted step's is dashed. Its hover says its day,
 * its press and that it holds no value.
 *
 * Run: `pnpm exec playwright test trace-no-value`.
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { token } from "./tokens";

const HASH = "display/trace/traceNoValue";

/** The comfortable density's step, px. */
const STEP = { width: 46, height: 34 } as const;

/** One step as the page draws it. */
interface StepLook {
    /** Whether it holds no value. */
    empty: boolean;
    /** Whether it wears the predicted look. */
    predicted: boolean;
    /** What it says on hover. */
    title: string;
    /** The figure it shows, and how many elements it holds. */
    text: string;
    children: number;
    /** Its box. */
    left: number;
    top: number;
    width: number;
    height: number;
    /** Its fill, and its edge as its `::after` draws it. */
    background: string;
    image: string;
    edge: { style: string; width: string; color: string };
}

test.describe("a Trace's step with no value (east-workspace#1915)", () => {
    test("draws empty in its place: no figure, no fill, a solid edge in the strong rule — at every other step's size, under its own day, and never predicted @desktop", async ({ page }) => {
        await page.goto(`/?theme=light#${HASH}`);
        await page.waitForSelector("header", { timeout: 20_000 });
        const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HASH}"]`) });
        await entry.scrollIntoViewIfNeeded();
        const trace = entry.locator("[data-future]").first();
        await expect(trace).toBeVisible({ timeout: 20_000 });
        await settled(page);

        const read = await trace.evaluate((root) => {
            const steps = [...root.querySelectorAll<HTMLElement>("[data-level], [data-empty]")].map((step) => {
                const box = step.getBoundingClientRect();
                const own = getComputedStyle(step);
                const after = getComputedStyle(step, "::after");
                return {
                    empty: step.hasAttribute("data-empty"),
                    predicted: step.hasAttribute("data-predicted"),
                    title: step.title,
                    text: step.textContent ?? "",
                    children: step.children.length,
                    left: box.left, top: box.top, width: box.width, height: box.height,
                    background: own.backgroundColor,
                    image: own.backgroundImage,
                    edge: { style: after.borderTopStyle, width: after.borderTopWidth, color: after.borderTopColor },
                };
            });
            // The ruler over the steps: its first grid, a cell a day after the stub's.
            const grids = [...root.querySelectorAll<HTMLElement>('[style*="grid-template-columns"]')];
            const days = [...grids[0]!.children].slice(1).map((cell) => ({ text: cell.textContent ?? "", left: cell.getBoundingClientRect().left, width: cell.getBoundingClientRect().width }));
            const line = [...grids[1]!.children].find((child) => (child as HTMLElement).style.left !== "")!.getBoundingClientRect();
            return { steps, days, now: (line.left + line.right) / 2 };
        });
        const steps: StepLook[] = read.steps;
        const strong = await token(page, "border-strong");

        // Two presses, six days each: every step is there, a reading taken or not.
        expect(steps.length).toBe(12);
        expect(read.days.map((day) => day.text)).toEqual(["Dec 1", "Dec 2", "Dec 3", "Dec 4", "Dec 5", "Dec 6"]);
        const at = (track: number, day: number) => steps[track * 6 + day]!;
        expect(steps.map((step) => step.empty)).toEqual([
            false, false, true, false, false, false,
            false, true, false, false, true, false,
        ]);

        // Its place and its size: every step the density's, each under its own day — the days after an empty step too.
        for (const [i, step] of steps.entries()) {
            const where = `step ${i} (${step.title})`;
            expect([step.width, step.height], where).toEqual([STEP.width, STEP.height]);
            expect(Math.abs(step.left - read.days[i % 6]!.left), `${where}: under its day`).toBeLessThanOrEqual(0.5);
            expect(Math.abs(step.top - at(Math.floor(i / 6), 0).top), `${where}: on its track's line`).toBeLessThanOrEqual(0.5);
        }
        // The now-line stands between the fourth day and the fifth, as with every reading taken.
        expect(read.now).toBeGreaterThan(at(0, 3).left + STEP.width);
        expect(read.now).toBeLessThan(at(0, 4).left);

        for (const step of steps.filter((s) => s.empty)) {
            // No figure — nothing in it at all — and no fill of its own: the paper shows through.
            expect([step.text, step.children], step.title).toEqual(["", 0]);
            expect([step.background, step.image], step.title).toEqual(["rgba(0, 0, 0, 0)", "none"]);
            // Its edge: the step's own, solid, in the strong rule.
            expect(step.edge, step.title).toEqual({ style: "solid", width: "1px", color: strong });
            // Neither measured nor predicted.
            expect(step.predicted, step.title).toBe(false);
        }
        // A step with a value is filled, the lowest of its track among them: an empty step reads as no low value.
        for (const step of steps.filter((s) => !s.empty)) {
            expect(step.background, step.title).not.toBe("rgba(0, 0, 0, 0)");
            expect(step.text, step.title).not.toBe("");
        }
        // Past the now-line a predicted step's edge is dashed; the empty step there keeps its solid edge.
        expect([at(0, 4), at(0, 5), at(1, 5)].map((step) => [step.predicted, step.edge.style])).toEqual([[true, "dashed"], [true, "dashed"], [true, "dashed"]]);
        expect([at(1, 4).empty, at(1, 4).predicted, at(1, 4).edge.style]).toEqual([true, false, "solid"]);

        // Its hover: its day, its press, and that it holds no value.
        expect(steps.filter((s) => s.empty).map((s) => s.title)).toEqual(["Dec 3 · Press 1 · no value", "Dec 2 · Press 2 · no value", "Dec 5 · Press 2 · no value"]);
        expect(await trace.evaluate((root) => root.textContent ?? "")).not.toContain("NaN");
    });
});
