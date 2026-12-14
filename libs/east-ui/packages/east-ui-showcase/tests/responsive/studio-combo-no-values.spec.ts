/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Studio combo series with no values says so (#1959), measured in a real
 * browser over the showcase's `studioComboNoValues` builder: units sold split
 * by kind, none on the predicted days, beside a forecast median line.
 *
 *  - NV1 in the builder's preview, where a click runs, the legend row
 *    `Units sold · predicted` is marked as having no values: `No values` on
 *    hover, no button, its words `fg.subtle` at 500 and its swatch the muted
 *    mark (`fg.faint`); a click on it adds no page filter — while
 *    `Units sold · historic` is a button in its own colour.
 *  - NV2 on the canvas, with the placement selected, the series pill's note in
 *    the Configure tab reads `split by Kind · no values for predicted`.
 *
 * The canvas takes no click on a legend row — a click there edits — so NV1
 * reads the legend where a reader's click runs: the builder's preview.
 *
 * Run: `pnpm exec playwright test studio-combo-no-values --project desktop`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";

/** The showcase's builder over the units page. */
const HASH = "e3/studio/studio/studioComboNoValues";

/** The builder, at rest, its canvas's chart drawn. */
async function openBuilder(page: Page, theme: string): Promise<{ readonly entry: Locator; readonly builder: Locator }> {
    await page.goto(`/?theme=${theme}#${HASH}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HASH}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const builder = entry.locator("[data-studio-builder]").first();
    await expect(builder.locator("[data-studio-canvas] [data-chart-legend-entry]").first()).toBeVisible({ timeout: 60_000 });
    await settled(page);
    return { entry, builder };
}

/** A theme colour, as the page computes it, through its Chakra variable. */
function token(page: Page, variable: string): Promise<string> {
    return page.evaluate((name) => {
        const probe = document.createElement("span");
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
    }, variable);
}

/** The page filter rail's chips, by their words. */
const chips = (root: Locator) => root.locator("[data-studio-filters] [data-slice-clause]").evaluateAll((els) => els.map((el) => el.getAttribute("title")));

for (const theme of LAYOUT_THEMES) {
    test.describe(`A Studio combo series with no values says so (#1959) — ${theme}`, () => {
        test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "read once, at the desktop width");

        test("NV1: in the preview, the predicted row says No values, is no button, is drawn as having none and adds no filter; the historic row is a button", async ({ page }) => {
            const { builder } = await openBuilder(page, theme);
            await builder.getByRole("button", { name: "Preview", exact: true }).click();
            const preview = builder.locator("[data-studio-publish]");
            const legend = preview.locator("[data-studio-chart]");
            await expect(legend.locator('[data-chart-legend-entry="Units sold · historic"]')).toBeVisible({ timeout: 60_000 });
            await settled(page);
            const subtle = await token(page, "--chakra-colors-fg-subtle");
            const faint = await token(page, "--chakra-colors-fg-faint");
            const row = (key: string) => legend.locator(`[data-chart-legend-entry="${key}"]`);
            const look = (key: string) => row(key).evaluate((el) => {
                const swatch = el.querySelector("span")!;
                const style = getComputedStyle(el);
                return {
                    noValues: el.hasAttribute("data-no-values"), title: el.getAttribute("title"), tag: el.tagName,
                    color: style.color, weight: style.fontWeight, swatch: getComputedStyle(swatch).backgroundColor,
                };
            });
            const predicted = await look("Units sold · predicted");
            expect(predicted).toEqual({ noValues: true, title: "No values", tag: "DIV", color: subtle, weight: "500", swatch: faint });
            const historic = await look("Units sold · historic");
            expect([historic.noValues, historic.tag]).toEqual([false, "BUTTON"]);
            expect(historic.color).not.toBe(subtle);
            // A click on the row with no values adds no filter to the page.
            const before = await chips(preview);
            await row("Units sold · predicted").click();
            await settled(page);
            expect(await chips(preview)).toEqual(before);
        });

        test("NV2: with the placement selected, the series pill's note says which split drew nothing", async ({ page }) => {
            const { entry, builder } = await openBuilder(page, theme);
            const tile = builder.locator("[data-snap-grid-tile]", { has: page.locator("[data-studio-visual-tile]") }).first();
            await tile.click({ position: { x: 30, y: 60 } });
            const expand = entry.getByRole("button", { name: "Expand Inspector" });
            if (await expand.count() > 0) await expand.click();
            const tab = entry.locator("[data-studio-configure]");
            const pill = tab.locator("[data-well-pill]", { has: page.locator("[data-pill-name]", { hasText: "Units sold" }) });
            await expect(pill.locator("[data-pill-meta]")).toHaveText("split by Kind · no values for predicted", { timeout: 30_000 });
        });
    });
}
