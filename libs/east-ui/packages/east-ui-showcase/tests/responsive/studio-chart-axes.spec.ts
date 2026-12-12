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
 *    on whole pixels, the help under each field on one line; Set on Greatest
 *    starts at the top tick and leaves every tick where it was, typing a value
 *    moves the top tick, and Undo puts it back in two steps.
 *  - A5 a scatter whose x and y each have a least and a greatest: each axis's
 *    labels start at its least and end at its greatest.
 *
 * And a line's, a combo's and a column chart's x over a number, over the
 * showcase's builder of a call desk's day, whose hours 3 to 5 hold no row:
 *
 *  - A6 a line over the hour, an Integer, with nothing set: its ticks
 *    `0 · 5 · 10 · 15 · 20`, each where its number stands along the plot; the
 *    line from the plot's left edge to its right; and each of its points at
 *    its hour, the closed hours' room left between 2 and 6.
 *  - A7 a combo's line over the load, a Float, set from 0 to 8 in 5 ticks at
 *    most: its ticks `0 · 2 · 4 · 6 · 8` from the plot's left edge to its
 *    right, evenly, and its points between the load's least and greatest,
 *    each inside the plot.
 *  - A8 columns over the hour keep a slot an hour: every column as far from
 *    the next as any other, the closed hours no wider, their labels in the
 *    number's order.
 *  - A9 in the builder, the line's X axis is the Axes section's first group,
 *    over its Value axis, and is set as a measure axis is: its
 *    Least, Greatest, Starts at zero and Ticks, the help under each on one
 *    line; Set on Greatest starts at 23, what it draws, and leaves every tick
 *    where it was; 12 typed draws `0 · 2 · … · 12`; Always and Never leave an
 *    axis that starts at zero as it is; and Undo puts it back. The columns
 *    beside it have no X axis group.
 *  - A10 a Least typed past the Greatest is refused, said in one line under
 *    it, inside its field; and the words go once the Greatest is cleared —
 *    the pair holds, and nothing is left to say.
 *  - A11 a combo's groups stand X axis, Y axis (left), Y axis (right), one
 *    under another, each head on one line inside the pane; its right axis's
 *    Scale stands 12px over its Least, as far as the fields under it stand
 *    apart; made the left's, it is tinted until undone.
 *
 * And a combo's x changed to a number in the builder, over the showcase's
 * builder of a week's units, measured on five days and blank on three:
 *
 *  - A12 the X axis pill's field changed from the day to the units is in its
 *    values' order with nothing more chosen; the chart stands on a number
 *    axis, its labels numbers in order, each where its number stands along
 *    the plot, and none for the days with no number, which its tile says it
 *    does not hold — `5 of 6`; its Axes section's first group is the X axis,
 *    set as a measure axis is, and a Least typed there moves the axis's start.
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

/** The showcase's builder over a call desk's day: its charts over a number (#1960). */
const NUMBERS = "e3/studio/studio/studioNumberAxis";

/** The hours the call desk's day holds a row of: every one but 3, 4 and 5. */
const HOURS = [0, 1, 2, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];

/**
 * Opens the builder of charts over a number in a theme, its three charts drawn, at rest.
 *
 * @param page - The browser's page
 * @param theme - The theme
 * @returns The showcase's entry and the builder's canvas
 */
async function openNumbers(page: Page, theme: "light" | "dark"): Promise<{ readonly entry: Locator; readonly canvas: Locator }> {
    await page.goto(`/?theme=${theme}#${NUMBERS}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${NUMBERS}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const canvas = entry.locator("[data-studio-canvas]").first();
    await expect.poll(() => canvas.evaluate((root) => root.querySelectorAll("[data-studio-chart] svg[data-chart-plot]").length), { timeout: 60_000 }).toBe(3);
    await settled(page);
    expect(await page.evaluate(() => document.documentElement.classList.contains("dark")), `the page is in ${theme}`).toBe(theme === "dark");
    return { entry, canvas };
}

/**
 * A chart over a number, read from the canvas: its plot, its bottom axis's labels and where each is anchored along,
 * where each vertex of its first line stands along, its points' centres, and its columns' centres.
 */
function readNumbers(canvas: Locator, placement: string) {
    return canvas.evaluate((root, key) => {
        const chart = root.querySelector(`[data-studio-placement="${key}"] [data-studio-chart]`)!;
        const svg = chart.querySelector<SVGSVGElement>("svg[data-chart-plot]")!;
        const [left, top, w, h] = (svg.getAttribute("data-chart-plot") ?? "").split(" ").map(Number) as [number, number, number, number];
        const at = svg.getBoundingClientRect();
        const plot = { x: at.left + left, y: at.top + top, w, h };
        const bottom = [...chart.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")].map((label) => {
            const text = label.getBoundingClientRect();
            const anchor = getComputedStyle(label).textAnchor;
            return { text: label.textContent ?? "", x: anchor === "start" ? text.left : anchor === "end" ? text.right : text.left + text.width / 2 };
        }).sort((a, b) => a.x - b.x);
        // A line's vertices: where each segment of its path ends, in the page's px.
        const path = chart.querySelector<SVGPathElement>("path.visx-linepath");
        const vertices: number[] = [];
        if (path !== null) {
            const matrix = path.getScreenCTM()!;
            for (const [, , numbers] of (path.getAttribute("d") ?? "").matchAll(/([MLC])([^MLC]*)/g)) {
                const values = (numbers ?? "").split(/[ ,]+/).filter((part) => part !== "").map(Number);
                const x = values[values.length - 2]!;
                const y = values[values.length - 1]!;
                vertices.push(matrix.a * x + matrix.c * y + matrix.e);
            }
        }
        const centre = (el: Element) => { const box = el.getBoundingClientRect(); return box.left + box.width / 2; };
        return {
            plot, bottom, vertices,
            points: [...chart.querySelectorAll("circle")].map(centre).sort((a, b) => a - b),
            columns: [...chart.querySelectorAll("rect.visx-bar")].map(centre).sort((a, b) => a - b),
        };
    }, placement);
}

/** The showcase's builder over a week's units, measured on five days and blank on three: a combo whose x an author changes (#1960). */
const UNITS = "e3/studio/studio/studioComboNoValues";

/** A tile's bottom axis's labels, left to right. */
function bottomTicks(tile: Locator) {
    return tile.evaluate((root) => [...root.querySelectorAll(".visx-axis-bottom .visx-axis-tick text")]
        .map((text) => [text.getBoundingClientRect().left, text.textContent ?? ""] as const).sort((a, b) => a[0] - b[0]).map(([, text]) => text));
}

/** How many lines the help under each field of an axis's group takes, by its field: its words' own lines, read over the words. */
function helpLines(group: Locator) {
    return group.evaluate((root) => [...root.querySelectorAll("[data-field]")].map((field) => {
        const help = field.querySelector('[data-part="helper-text"]');
        if (help === null) return [field.getAttribute("data-field"), 0] as const;
        const words = document.createRange();
        words.selectNodeContents(help);
        return [field.getAttribute("data-field"), new Set([...words.getClientRects()].map((line) => Math.round(line.top))).size] as const;
    }));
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
            // The help under each field is on one line: none wraps, leaving a word of it alone.
            expect(await helpLines(section.locator('[data-configure-axis="value"]'))).toEqual([["least", 1], ["greatest", 1], ["zero", 1], ["ticks", 1]]);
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

        test(`A6 (${theme}): a line over an Integer — whole-number ticks where their numbers stand, the line edge to edge, each point at its hour with the closed hours' room left`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const { canvas } = await openNumbers(page, theme);
            const chart = await readNumbers(canvas, "n-wait");
            // Hours 0 to 23 across the plot: where a number stands along it.
            const at = (hour: number) => chart.plot.x + (chart.plot.w * hour) / 23;
            expect(chart.bottom.map((tick) => tick.text)).toEqual(["0", "5", "10", "15", "20"]);
            expect(chart.bottom.map((tick) => Math.abs(tick.x - at(Number(tick.text))) <= 1), JSON.stringify({ ticks: chart.bottom, plot: chart.plot })).toEqual(chart.bottom.map(() => true));
            // A vertex an hour the day holds, each at its hour: from the plot's left edge to its right, four hours between 2 and 6.
            expect(chart.vertices).toHaveLength(HOURS.length);
            expect(chart.vertices.map((x, k) => Math.abs(x - at(HOURS[k]!)) <= 1), JSON.stringify({ vertices: chart.vertices, plot: chart.plot })).toEqual(HOURS.map(() => true));
            const hour = chart.plot.w / 23;
            expect(Math.abs((chart.vertices[3]! - chart.vertices[2]!) - 4 * hour), "the closed hours' room").toBeLessThanOrEqual(1);
            expect(Math.abs((chart.vertices[2]! - chart.vertices[1]!) - hour), "an hour's room").toBeLessThanOrEqual(1);
        });

        test(`A7 (${theme}): a combo's line over a Float set from 0 to 8 — ticks 0 · 2 · 4 · 6 · 8 from the plot's left edge to its right, its points between the least load and the greatest`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const { canvas } = await openNumbers(page, theme);
            const chart = await readNumbers(canvas, "n-load");
            const at = (load: number) => chart.plot.x + (chart.plot.w * load) / 8;
            expect(chart.bottom.map((tick) => tick.text)).toEqual(["0", "2", "4", "6", "8"]);
            expect(chart.bottom.map((tick) => Math.abs(tick.x - at(Number(tick.text))) <= 1), JSON.stringify({ ticks: chart.bottom, plot: chart.plot })).toEqual(chart.bottom.map(() => true));
            // A point a load: 42 of them, from 0.64 to 6.31 calls an agent, each where its load stands.
            expect(chart.points).toHaveLength(42);
            expect(Math.abs(chart.points[0]! - at(0.64)), JSON.stringify({ first: chart.points[0], plot: chart.plot })).toBeLessThanOrEqual(1);
            expect(Math.abs(chart.points[41]! - at(6.31)), JSON.stringify({ last: chart.points[41], plot: chart.plot })).toBeLessThanOrEqual(1);
        });

        test(`A8 (${theme}): columns over an Integer keep a slot an hour — every column as far from the next as any other, their labels in the number's order`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const { canvas } = await openNumbers(page, theme);
            const chart = await readNumbers(canvas, "n-calls");
            expect(chart.columns).toHaveLength(HOURS.length);
            const steps = chart.columns.slice(1).map((x, k) => x - chart.columns[k]!);
            expect(Math.max(...steps) - Math.min(...steps), JSON.stringify(steps)).toBeLessThanOrEqual(0.5);
            const labels = chart.bottom.map((tick) => Number(tick.text));
            expect(labels.length).toBeGreaterThan(2);
            expect(labels.every((label) => HOURS.includes(label)), JSON.stringify(labels)).toBe(true);
            expect(labels.slice(1).every((label, k) => label > labels[k]!), JSON.stringify(labels)).toBe(true);
        });

        test(`A9 (${theme}): the builder sets a line's X axis over a number as a measure axis — Greatest starts at what it draws, a value typed moves its ticks, and Undo puts them back; columns have no X axis group`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const { entry, canvas } = await openNumbers(page, theme);
            const tile = canvas.locator("[data-snap-grid-tile]", { has: page.locator('[data-studio-placement="n-wait"]') });
            await tile.click({ position: { x: 30, y: 60 } });
            const expand = entry.getByRole("button", { name: "Expand Inspector" });
            if (await expand.count() > 0) await expand.click();
            const tab = entry.locator("[data-studio-configure]");
            const section = tab.locator('[data-configure-section="axes"]');
            const heading = section.locator("[data-fold] > button");
            await heading.scrollIntoViewIfNeeded();
            await heading.click();
            await expect(section.locator("[data-fold-body]")).toBeVisible();
            await settled(page);
            // Its x first, over its value axis.
            expect(await section.locator("[data-configure-axis]").evaluateAll((groups) => groups.map((group) => group.getAttribute("data-configure-axis")))).toEqual(["x", "value"]);
            const x = section.locator('[data-configure-axis="x"]');
            expect(await x.locator("[data-field]").evaluateAll((fields) => fields.map((field) => field.getAttribute("data-field")))).toEqual(["least", "greatest", "zero", "ticks"]);
            expect(await readStrip(x, "zero")).toEqual({ h: 24, heights: [22, 22, 22], words: ["Auto*", "Always", "Never"], cut: false });
            // The help under each says what it is along x on one line: none wraps, leaving a word of it alone.
            expect(await helpLines(x)).toEqual([["least", 1], ["greatest", 1], ["zero", 1], ["ticks", 1]]);

            // Greatest Set starts at what the axis draws: hour 23, every tick where it was.
            const ticks = await bottomTicks(tile);
            expect(ticks).toEqual(["0", "5", "10", "15", "20"]);
            const greatest = x.locator('[data-field="greatest"]');
            await greatest.locator("[data-field-set]").click();
            const box = greatest.locator("input:not([type=hidden])");
            await expect(box).toBeEnabled();
            await expect(box).toHaveValue("23");
            await settled(page);
            expect(await bottomTicks(tile)).toEqual(ticks);
            // To noon: a step of two hours.
            await box.fill("12");
            await box.press("Enter");
            await expect.poll(() => bottomTicks(tile), { timeout: 20_000 }).toEqual(["0", "2", "4", "6", "8", "10", "12"]);
            // The day starts at zero: Always and Never leave it as it is.
            await x.locator('[data-seg-strip="zero"]').getByRole("button", { name: "Always" }).click();
            await settled(page);
            expect(await bottomTicks(tile)).toEqual(["0", "2", "4", "6", "8", "10", "12"]);
            await x.locator('[data-seg-strip="zero"]').getByRole("button", { name: "Never" }).click();
            await settled(page);
            expect(await bottomTicks(tile)).toEqual(["0", "2", "4", "6", "8", "10", "12"]);

            // Undo puts it back: Never, Always, the value typed, then Greatest set.
            const undo = page.getByRole("button", { name: "Undo" }).first();
            await undo.click();
            await undo.click();
            await undo.click();
            await expect.poll(() => bottomTicks(tile), { timeout: 20_000 }).toEqual(ticks);
            await undo.click();
            await expect(greatest.locator("[data-field-set]")).toBeVisible({ timeout: 20_000 });
            expect(await bottomTicks(tile)).toEqual(ticks);

            // Columns stand in bands: their Axes section holds the value axis alone. The pane lies over the canvas at this
            // width: closed to reach the tile, then opened on it.
            const columns = canvas.locator("[data-snap-grid-tile]", { has: page.locator('[data-studio-placement="n-calls"]') });
            await entry.getByRole("button", { name: "Collapse Inspector", exact: true }).click();
            await columns.click({ position: { x: 30, y: 20 } });
            if (await expand.count() > 0) await expand.click();
            await expect(tab.locator('[data-configure-section="axes"] [data-configure-axis]').first()).toBeVisible({ timeout: 20_000 });
            expect(await tab.locator('[data-configure-section="axes"] [data-configure-axis]').evaluateAll((groups) => groups.map((group) => group.getAttribute("data-configure-axis")))).toEqual(["value"]);
        });

        test(`A10 (${theme}): a Least typed past the Greatest is refused in one line under it, inside its field; clearing the Greatest takes the words away`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const { entry, canvas } = await openNumbers(page, theme);
            const tile = canvas.locator("[data-snap-grid-tile]", { has: page.locator('[data-studio-placement="n-wait"]') });
            await tile.click({ position: { x: 30, y: 60 } });
            const expand = entry.getByRole("button", { name: "Expand Inspector" });
            if (await expand.count() > 0) await expand.click();
            const section = entry.locator('[data-studio-configure] [data-configure-section="axes"]');
            const heading = section.locator("[data-fold] > button");
            await heading.scrollIntoViewIfNeeded();
            await heading.click();
            const x = section.locator('[data-configure-axis="x"]');
            await expect(x).toBeVisible();
            // The day to noon, then a Least of 30, past it.
            const greatest = x.locator('[data-field="greatest"]');
            await greatest.locator("[data-field-set]").click();
            await greatest.locator("input:not([type=hidden])").fill("12");
            await greatest.locator("input:not([type=hidden])").press("Enter");
            await expect.poll(() => bottomTicks(tile), { timeout: 20_000 }).toEqual(["0", "2", "4", "6", "8", "10", "12"]);
            const least = x.locator('[data-field="least"]');
            await least.locator("[data-field-set]").click();
            const box = least.locator("input:not([type=hidden])");
            await expect(box).toHaveValue("0");
            await box.fill("30");
            await box.press("Enter");
            const refusal = least.locator('[data-part="error-text"]');
            await expect(refusal).toHaveText("Least must be under Greatest");
            // Refused: the box shows what the axis holds, and the chart is as it was.
            await expect(box).toHaveValue("0");
            expect(await bottomTicks(tile)).toEqual(["0", "2", "4", "6", "8", "10", "12"]);
            const said = await least.evaluate((field) => {
                const words = field.querySelector('[data-part="error-text"]')!;
                const range = document.createRange();
                range.selectNodeContents(words);
                const at = words.getBoundingClientRect();
                const within = field.getBoundingClientRect();
                return { lines: new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size, inside: at.left >= within.left && at.right <= within.right && at.bottom <= within.bottom };
            });
            expect(said).toEqual({ lines: 1, inside: true });
            // The Greatest cleared, the pair holds: nothing is left to say under Least.
            await greatest.getByRole("button", { name: "Clear Greatest" }).click();
            await expect(refusal).toHaveCount(0);
            await expect(box).toHaveValue("0");
            await expect.poll(() => bottomTicks(tile), { timeout: 20_000 }).toEqual(["0", "5", "10", "15", "20"]);
        });

        test(`A11 (${theme}): a combo's Right axis's Scale stands over its Least as far as its fields stand apart, and is tinted while it is not the saved chart's`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            const { entry, canvas } = await openNumbers(page, theme);
            const tile = canvas.locator("[data-snap-grid-tile]", { has: page.locator('[data-studio-placement="n-load"]') });
            await tile.click({ position: { x: 30, y: 20 } });
            const expand = entry.getByRole("button", { name: "Expand Inspector" });
            if (await expand.count() > 0) await expand.click();
            const section = entry.locator('[data-studio-configure] [data-configure-section="axes"]');
            const heading = section.locator("[data-fold] > button");
            await heading.scrollIntoViewIfNeeded();
            // Its number axis is set, so its Axes start open; opened here where they do not.
            if (await heading.getAttribute("aria-expanded") !== "true") await heading.click();
            const right = section.locator('[data-configure-axis="right"]');
            await expect(right.locator('[data-field="least"]')).toBeVisible();
            await settled(page);
            // Its x first, then its two y axes by their side, one under another: each head one line of words, inside the pane.
            const heads = await section.evaluate((root) => {
                const pane = root.closest("[data-studio-configure]")!.getBoundingClientRect();
                return [...root.querySelectorAll("[data-configure-axis]")].map((group) => {
                    const head = group.querySelector("[data-fields-group]")!;
                    const words = document.createRange();
                    words.selectNodeContents(head);
                    const at = words.getBoundingClientRect();
                    return {
                        axis: group.getAttribute("data-configure-axis"), text: head.textContent, top: group.getBoundingClientRect().top,
                        lines: new Set([...words.getClientRects()].map((line) => Math.round(line.top))).size, inside: at.left >= pane.left && at.right <= pane.right,
                    };
                });
            });
            expect(heads.map((head) => [head.axis, head.text, head.lines, head.inside])).toEqual([
                ["x", "X axis", 1, true], ["left", "Y axis (left)", 1, true], ["right", "Y axis (right)", 1, true],
            ]);
            expect(heads.slice(1).every((head, at) => head.top > heads[at]!.top), JSON.stringify(heads.map((head) => head.top))).toBe(true);
            const gaps = await right.evaluate((group) => {
                const box = (selector: string) => group.querySelector(selector)!.getBoundingClientRect();
                return {
                    scale: box('[data-field="least"]').top - box('[data-configure="axis-scale"]').bottom,
                    fields: box('[data-field="greatest"]').top - box('[data-field="least"]').bottom,
                };
            });
            expect(gaps).toEqual({ scale: 12, fields: 12 });
            // Its scale made the left's is no longer the saved chart's: tinted until the page is saved, and plain again undone.
            const scale = right.locator('[data-configure="axis-scale"]');
            const tint = () => scale.evaluate((row) => getComputedStyle(row).backgroundColor);
            const plain = await tint();
            await scale.getByRole("button", { name: "Left's" }).click();
            await expect(right.locator("[data-field]")).toHaveCount(0);
            await expect.poll(tint).not.toBe(plain);
            await page.getByRole("button", { name: "Undo" }).first().click();
            await expect(right.locator('[data-field="least"]')).toBeVisible();
            await expect.poll(tint).toBe(plain);
        });

        test(`A12 (${theme}): a combo's x changed to a number stands on a number axis at once — in its values' order, the days with no number left out and said, its X axis the Axes section's first group, set as a measure axis`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 1100 });
            await page.goto(`/?theme=${theme}#${UNITS}`);
            await page.waitForSelector("header", { timeout: 20_000 });
            const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${UNITS}"]`) });
            await entry.scrollIntoViewIfNeeded();
            const canvas = entry.locator("[data-studio-canvas]").first();
            await expect.poll(() => canvas.evaluate((root) => root.querySelectorAll("[data-studio-chart] svg[data-chart-plot]").length), { timeout: 60_000 }).toBe(1);
            await settled(page);
            expect(await page.evaluate(() => document.documentElement.classList.contains("dark")), `the page is in ${theme}`).toBe(theme === "dark");
            const tile = canvas.locator("[data-snap-grid-tile]", { has: page.locator('[data-studio-placement="nv-units"]') });
            // Over its days it stands on a time axis: its labels are dates.
            expect((await bottomTicks(tile))[0]).toBe("Aug 01");
            await tile.click({ position: { x: 30, y: 20 } });
            const expand = entry.getByRole("button", { name: "Expand Inspector" });
            if (await expand.count() > 0) await expand.click();
            const tab = entry.locator("[data-studio-configure]");
            const well = tab.locator('[data-well="x"]');
            // The pill's field changed in place, as an author changes it: the day for the units.
            await well.locator("[data-pill-field]").click();
            const chooser = page.locator("[data-chooser]");
            await expect(chooser).toBeVisible();
            await chooser.getByRole("option", { name: "Units", exact: true }).click();
            await expect(chooser).toBeHidden();
            // A number axis at once: its labels numbers in order, each where its number stands, from the least units to the most.
            await expect.poll(() => bottomTicks(tile), { timeout: 20_000 }).toEqual(["118", "120", "122", "124", "126", "128", "130", "132", "134"]);
            await settled(page);
            const chart = await readNumbers(canvas, "nv-units");
            const at = (units: number) => chart.plot.x + (chart.plot.w * (units - 118)) / (134 - 118);
            expect(chart.bottom.map((tick) => Math.abs(tick.x - at(Number(tick.text))) <= 1), JSON.stringify({ ticks: chart.bottom, plot: chart.plot })).toEqual(chart.bottom.map(() => true));
            // A point a day that holds its units — five of them, the first at the plot's left edge and the last at its right.
            expect(chart.points).toHaveLength(5);
            expect([Math.abs(chart.points[0]! - at(118)) <= 1, Math.abs(chart.points[4]! - at(134)) <= 1], JSON.stringify({ points: chart.points, plot: chart.plot })).toEqual([true, true]);
            // The days with no units are one group it does not hold, and its tile says so.
            await expect(tile).toContainText("5 of 6");
            // Its order is its values' own, with nothing more chosen.
            await well.locator("[data-pill-open]").click();
            await expect(well.getByRole("radio", { name: "Value order" })).toBeChecked();

            // Its X axis is the Axes section's first group, over its two y axes, set as a measure axis is.
            const section = tab.locator('[data-configure-section="axes"]');
            const heading = section.locator("[data-fold] > button");
            await heading.scrollIntoViewIfNeeded();
            if (await heading.getAttribute("aria-expanded") !== "true") await heading.click();
            await expect(section.locator("[data-fold-body]")).toBeVisible();
            expect(await section.locator("[data-configure-axis]").evaluateAll((groups) => groups.map((group) => group.getAttribute("data-configure-axis")))).toEqual(["x", "left", "right"]);
            const x = section.locator('[data-configure-axis="x"]');
            expect(await x.locator("[data-field]").evaluateAll((fields) => fields.map((field) => field.getAttribute("data-field")))).toEqual(["least", "greatest", "zero", "ticks"]);
            // A Least typed there is where the axis starts.
            const least = x.locator('[data-field="least"]');
            await least.locator("[data-field-set]").click();
            const box = least.locator("input:not([type=hidden])");
            await expect(box).toHaveValue("118");
            await box.fill("100");
            await box.press("Enter");
            await expect.poll(async () => (await bottomTicks(tile))[0], { timeout: 20_000 }).toBe("100");
        });
    }
});
