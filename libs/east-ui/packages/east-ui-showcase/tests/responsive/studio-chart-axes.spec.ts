/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Studio chart's axes as its author sets them (#1960), measured in a real
 * browser over the showcase's page of them and its builder, in both themes:
 *
 *  - A1 a line whose value axis runs from 0 to 60 in 4 ticks: its ticks
 *    `0 · 20 · 40 · 60`, the top one within 1px of the plot's top, and its
 *    line inside the plot; over the whole of March, its dates labelled across
 *    the whole span — the first on March's first day, labels before the line's
 *    first point and after its last, evenly spaced.
 *  - A2 a lone bar chart whose greatest value is under its tallest bar: the
 *    bar reaches the plot's right edge, cut there, and its axis is drawn.
 *  - A3 a combo whose right axis shares the left's scale: the left's and the
 *    right's tick labels stand at the same heights.
 *  - A4 in the builder, the Axes heading is one 32px row, its summary one line
 *    inside it, beside its label; opened, its group's head as far over its first field as a
 *    well's label is over its pills, its rows in 24px strips with no name cut,
 *    on whole pixels; Set on Greatest starts at the top tick and leaves every
 *    tick where it was, typing a value moves the top tick, and Undo puts it
 *    back in two steps.
 *  - A5 a scatter whose x and y each have a least and a greatest: each axis's
 *    labels start at its least and end at its greatest.
 *
 * Every measurement is taken from the laid-out page.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test studio-chart-axes --project desktop`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { openConfigure } from "./studio-configure-page";

/** The showcase's page of chart axes. */
const PAGE = "e3/studio/studio/studioChartAxes";

/** A box, as the page lays it out. */
interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/**
 * Opens the page of chart axes in a theme, its four charts drawn, at rest.
 *
 * @param page - The browser's page
 * @param theme - The theme
 * @returns The page's grid
 */
async function openAxes(page: Page, theme: "light" | "dark"): Promise<Locator> {
    await page.goto(`/?theme=${theme}#${PAGE}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${PAGE}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const grid = entry.locator("[data-snap-grid]").first();
    await expect(grid).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => grid.evaluate((root) => root.querySelectorAll("[data-studio-chart] svg[data-chart-plot]").length), { timeout: 60_000 }).toBe(4);
    await settled(page);
    expect(await page.evaluate(() => document.documentElement.classList.contains("dark")), `the page is in ${theme}`).toBe(theme === "dark");
    return grid;
}

/** A chart of the page, read: its plot, each axis's tick labels and where each stands — its middle's height, and the point it is anchored at along — and its marks' boxes. */
function readChart(grid: Locator, cell: string) {
    return grid.evaluate((root, key) => {
        const chart = root.querySelector(`[data-snap-grid-cell="${key}"] [data-studio-chart]`)!;
        const svg = chart.querySelector<SVGSVGElement>("svg[data-chart-plot]")!;
        const [left, top, w, h] = (svg.getAttribute("data-chart-plot") ?? "").split(" ").map(Number) as [number, number, number, number];
        const at = svg.getBoundingClientRect();
        const plot: Box = { x: at.left + left, y: at.top + top, w, h };
        const ticks = (side: string) => [...chart.querySelectorAll(`.visx-axis-${side} .visx-axis-tick`)].map((tick) => {
            const label = tick.querySelector("text")!;
            const text = label.getBoundingClientRect();
            const line = tick.querySelector("line")?.getBoundingClientRect();
            // Where the label is anchored: an end label kept inside the plot stands by its edge, any other by its middle.
            const anchor = getComputedStyle(label).textAnchor;
            const x = anchor === "start" ? text.left : anchor === "end" ? text.right : text.left + text.width / 2;
            return { text: label.textContent ?? "", mid: text.top + text.height / 2, x, line: line === undefined ? null : { x: line.left, y: line.top } };
        });
        const box = (el: Element): Box => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
        return {
            plot,
            left: ticks("left"), right: ticks("right"), bottom: ticks("bottom"),
            lines: [...chart.querySelectorAll("path.visx-linepath")].map(box),
            bars: [...chart.querySelectorAll("rect.visx-bar")].map((bar) => ({ ...box(bar), clipped: bar.closest("g[clip-path]") !== null })),
        };
    }, cell);
}

/** A group of segments, read: its box, each segment's height and words — the chosen one starred — and whether any name is cut. */
function readStrip(root: Locator, name: string) {
    return root.evaluate((el, strip) => {
        const group = el.querySelector(`[data-seg-strip="${strip}"]`);
        if (group === null) return null;
        const box = group.getBoundingClientRect();
        const segments = [...group.querySelectorAll("button")];
        return {
            h: box.height,
            heights: segments.map((segment) => segment.getBoundingClientRect().height),
            words: segments.map((segment) => `${segment.textContent}${segment.getAttribute("aria-pressed") === "true" ? "*" : ""}`),
            cut: segments.some((segment) => segment.scrollWidth > segment.clientWidth),
        };
    }, name);
}

/** Every tick label of a tile's value axis, top to bottom. */
function leftTicks(tile: Locator) {
    return tile.evaluate((root) => [...root.querySelectorAll(".visx-axis-left .visx-axis-tick text")]
        .map((text) => [text.getBoundingClientRect().top, text.textContent ?? ""] as const).sort((a, b) => a[0] - b[0]).map(([, text]) => text));
}

/** The top tick label of a tile's value axis. */
function topTick(tile: Locator) {
    return tile.evaluate((root) => {
        const ticks = [...root.querySelectorAll(".visx-axis-left .visx-axis-tick text")];
        return ticks.map((text) => [text.getBoundingClientRect().top, text.textContent ?? ""] as const).sort((a, b) => a[0] - b[0])[0]?.[1] ?? null;
    });
}

test.describe("A Studio chart's axes as its author sets them (#1960)", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "read once, at the desktop width");

    for (const theme of ["light", "dark"] as const) {
        test(`A1 (${theme}): a line from 0 to 60 in 4 ticks — 0 · 20 · 40 · 60, the top one at the plot's top, the line inside the plot`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const chart = await readChart(await openAxes(page, theme), "x-response");
            expect(chart.left.map((tick) => tick.text)).toEqual(["0", "20", "40", "60"]);
            const top = chart.left.find((tick) => tick.text === "60")!;
            expect(Math.abs((top.line?.y ?? top.mid) - chart.plot.y), `top tick ${top.line?.y ?? top.mid}, plot top ${chart.plot.y}`).toBeLessThanOrEqual(1);
            expect(chart.lines.length).toBeGreaterThan(0);
            for (const line of chart.lines) {
                expect([
                    line.x >= chart.plot.x - 0.5, line.x + line.w <= chart.plot.x + chart.plot.w + 0.5,
                    line.y >= chart.plot.y - 0.5, line.y + line.h <= chart.plot.y + chart.plot.h + 0.5,
                ], JSON.stringify({ line, plot: chart.plot })).toEqual([true, true, true, true]);
            }
            // Its dates labelled across the whole of March: from its first day, before the line's first point and after its last, evenly.
            const xs = chart.bottom.map((tick) => tick.x);
            expect(chart.bottom[0]!.text, JSON.stringify(chart.bottom.map((tick) => tick.text))).toBe("Mar 01");
            const line = chart.lines[0]!;
            expect(xs.some((x) => x < line.x - 0.5), JSON.stringify({ xs, line })).toBe(true);
            expect(xs.some((x) => x > line.x + line.w + 0.5), JSON.stringify({ xs, line })).toBe(true);
            const steps = xs.slice(1).map((x, at) => x - xs[at]!);
            expect(steps.length).toBeGreaterThan(1);
            expect(Math.max(...steps) - Math.min(...steps), JSON.stringify(steps)).toBeLessThanOrEqual(1);
        });

        test(`A2 (${theme}): a lone bar chart capped under its tallest bar — the bar reaches the plot's right edge, cut there, and its axis is drawn`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const chart = await readChart(await openAxes(page, theme), "x-tickets");
            expect(chart.bottom.map((tick) => tick.text)).toEqual(["0", "30", "60"]);
            const longest = chart.bars.reduce((a, b) => (b.w > a.w ? b : a));
            expect(longest.x + longest.w, JSON.stringify({ longest, plot: chart.plot })).toBeGreaterThanOrEqual(chart.plot.x + chart.plot.w - 0.5);
            expect(longest.clipped).toBe(true);
        });

        test(`A3 (${theme}): a combo whose right axis shares the left's scale — its left and right tick labels at the same heights`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const chart = await readChart(await openAxes(page, theme), "x-priority");
            expect(chart.right.length).toBe(chart.left.length);
            expect(chart.right.map((tick) => tick.text)).toEqual(chart.left.map((tick) => tick.text));
            expect(chart.right.map((tick, at) => Math.abs(tick.mid - chart.left[at]!.mid) <= 0.5)).toEqual(chart.left.map(() => true));
        });

        test(`A4 (${theme}): the builder's Axes heading is one 32px row, its summary one line in it; opened, its rows in 24px strips, on whole pixels; Greatest moves the tile's top tick and Undo puts it back`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const { tile, tab } = await openConfigure(page, theme);
            const section = tab.locator('[data-configure-section="axes"]');
            const heading = section.locator("[data-fold] > button");
            await heading.scrollIntoViewIfNeeded();
            await expect(heading).toHaveAttribute("aria-expanded", "false");
            expect((await heading.boundingBox())!.height).toBe(32);

            await heading.click();
            await expect(section.locator("[data-fold-body]")).toBeVisible();
            await settled(page);
            expect(await section.locator("[data-configure-axis]").evaluateAll((groups) => groups.map((group) => group.getAttribute("data-configure-axis")))).toEqual(["value"]);
            expect(await section.locator("[data-field]").evaluateAll((fields) => fields.map((field) => field.getAttribute("data-field")))).toEqual(["least", "greatest", "zero", "ticks"]);
            expect(await readStrip(section, "zero")).toEqual({ h: 24, heights: [22, 22, 22], words: ["Auto*", "Always", "Never"], cut: false });
            const parts = await section.evaluate((root) => {
                const origin = root.closest("[data-studio-configure]")!.getBoundingClientRect().top;
                return [...root.querySelectorAll("[data-fold] > button, [data-configure-axis], [data-field], [data-seg-strip]")].map((el) => {
                    const b = el.getBoundingClientRect();
                    return [b.top - origin, b.height];
                });
            });
            expect(parts.length).toBeGreaterThan(5);
            expect(parts.filter(([y, h]) => !Number.isInteger(y) || !Number.isInteger(h))).toEqual([]);
            // The group's head stands as far over its first field as a well's label over its pills.
            const gaps = await tab.evaluate((root) => {
                const bottom = (sel: string) => root.querySelector(sel)!.getBoundingClientRect().bottom;
                const top = (sel: string) => root.querySelector(sel)!.getBoundingClientRect().top;
                return {
                    well: top("[data-well] [data-well-pill]") - bottom("[data-well] > span"),
                    axis: top("[data-configure-axis] [data-field]") - bottom("[data-configure-axis] > span"),
                };
            });
            expect(gaps).toEqual({ well: 6, axis: 6 });

            // Greatest Set starts at the top tick: every tick stays where it was.
            const ticks = await leftTicks(tile);
            const before = await topTick(tile);
            expect(before).not.toBeNull();
            const greatest = section.locator('[data-field="greatest"]');
            await greatest.locator("[data-field-set]").click();
            const box = greatest.locator("input:not([type=hidden])");
            await expect(box).toBeEnabled();
            await settled(page);
            expect(await leftTicks(tile)).toEqual(ticks);
            // A value typed moves the top tick.
            await box.fill("1");
            await box.press("Enter");
            await expect.poll(() => topTick(tile), { timeout: 20_000 }).not.toBe(before);

            // Closed, it says the axis set, on one line inside its 32px row.
            await heading.click();
            await expect(heading).toHaveAttribute("aria-expanded", "false");
            await settled(page);
            const said = await heading.evaluate((button) => {
                const b = button.getBoundingClientRect();
                const line = button.querySelector("[data-fold-said]")!;
                const s = line.getBoundingClientRect();
                // Where its words start, read over the words themselves: its box takes the room the row has left.
                const words = document.createRange();
                words.selectNodeContents(line);
                const after = words.getBoundingClientRect().left - button.querySelector("[data-fold-label]")!.getBoundingClientRect().right;
                return {
                    h: b.height, text: line.textContent, inside: s.top >= b.top && s.bottom <= b.bottom && s.right <= b.right, lines: line.getClientRects().length, lineH: s.height,
                    after,
                };
            });
            expect([said.h, said.text, said.inside, said.lines]).toEqual([32, "· value", true, 1]);
            expect(said.lineH).toBeLessThan(20);
            // Its words stand beside the label, the row's 8px after it: never centred in the room left.
            expect(Math.abs(said.after - 8), `the summary starts ${said.after}px after its label`).toBeLessThanOrEqual(1);

            // Undo puts the tick back: two steps — Greatest set, at the top tick, then typed.
            const undo = page.getByRole("button", { name: "Undo" }).first();
            await heading.click();
            await expect(section.locator("[data-fold-body]")).toBeVisible();
            await undo.click();
            await expect.poll(() => topTick(tile), { timeout: 20_000 }).toBe(before);
            await expect(greatest.locator("[data-field-set]")).toHaveCount(0);
            expect(await leftTicks(tile)).toEqual(ticks);
            await undo.click();
            await expect(greatest.locator("[data-field-set]")).toBeVisible({ timeout: 20_000 });
            expect(await leftTicks(tile)).toEqual(ticks);
        });

        test(`A5 (${theme}): a scatter with a least and a greatest on each axis — each axis's labels start at its least and end at its greatest`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const grid = await openAxes(page, theme);
            const across = await grid.evaluate((root) => [...root.querySelectorAll('[data-snap-grid-cell="x-scatter"] .visx-axis-bottom .visx-axis-tick')]
                .map((tick) => [tick.getBoundingClientRect().left, tick.querySelector("text")!.textContent ?? ""] as const).sort((a, b) => a[0] - b[0]).map(([, text]) => text));
            const up = await grid.evaluate((root) => [...root.querySelectorAll('[data-snap-grid-cell="x-scatter"] .visx-axis-left .visx-axis-tick')]
                .map((tick) => [tick.getBoundingClientRect().top, tick.querySelector("text")!.textContent ?? ""] as const).sort((a, b) => b[0] - a[0]).map(([, text]) => text));
            expect([across[0], across[across.length - 1]], JSON.stringify(across)).toEqual(["0", "3"]);
            expect(up, JSON.stringify(up)).toEqual(["0", "20", "40", "60"]);
        });
    }
});
