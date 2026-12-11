/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A combo series' settings open in place under its pill in the Configure tab
 * (#1961), measured in a real browser over the showcase's
 * `studioComboNoValues` builder — units sold split by kind, beside a dashed
 * forecast median line — at 1440 × 1094, light and dark:
 *
 *  - S1 they cover nothing: opened, the point at the middle of the source's
 *    picker, the view's group, the X well's pill and the toolbar's Preview
 *    and Publish is still each of them; no popover is drawn, and the tab
 *    scrolls nothing sideways.
 *  - S2 their headings are 32px, a closed one saying what is set on one line
 *    (`Style · dashed`); the open pill's edge is drawn otherwise than a
 *    closed pill's.
 *  - S3 a split series' values are 32px rows under Split by; the open row's
 *    form stands under it, inside the settings.
 *  - S4 on a phone, they open in the drawer in the same order, Split by's pick
 *    opens the phone's view over the frame, and nothing stands past the
 *    drawer's edge.
 *  - S5 in a pane a classic scroll bar narrows to 304px, a pill's settings
 *    stand 8px in from their pill — its 272 less the rule and 6 — and every
 *    group of names in them stands in one 24px row, no name cut: a series'
 *    Axis, its value's Period and Better in equal segments; a value's Format
 *    (four names, 285px in equal segments) and a date group's Period (five,
 *    276px), each segment as wide as its own name (`data-own`) in the 264
 *    left.
 *
 * Every measurement is taken from the laid-out page, at rest; nothing is
 * compared against a picture.
 *
 * Run: `pnpm exec playwright test studio-series-settings --project desktop`
 * (S4: `--project mobile`).
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";

/** The showcase's builder over the units page. */
const HASH = "e3/studio/studio/studioComboNoValues";

/** The builder, its chart selected and its Configure tab open. */
interface Opened {
    readonly builder: Locator;
    readonly tab: Locator;
    /** A series pill of the Series well, by its name. */
    readonly pill: (name: string) => Locator;
}

/**
 * Opens the builder at rest, selects its chart and opens the inspector's Configure tab.
 *
 * @param page - The browser's page
 * @param theme - The colour mode
 * @returns The builder, the tab and its series pills
 */
async function openDesktop(page: Page, theme: string): Promise<Opened> {
    await page.setViewportSize({ width: 1440, height: 1094 });
    await page.goto(`/?theme=${theme}#${HASH}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HASH}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const builder = entry.locator("[data-studio-builder]").first();
    const tile = builder.locator("[data-snap-grid-tile]", { has: page.locator("[data-studio-visual-tile]") }).first();
    await expect(tile).toBeVisible({ timeout: 60_000 });
    await tile.click({ position: { x: 30, y: 60 } });
    const expand = entry.getByRole("button", { name: "Expand Inspector" });
    if (await expand.count() > 0) await expand.click();
    const tab = entry.locator("[data-studio-configure]");
    await expect(tab.locator("[data-well=series] [data-well-pill]").first()).toBeVisible({ timeout: 30_000 });
    await settled(page);
    return { builder, tab, pill: (name) => seriesPill(page, tab, name) };
}

/** A series pill of a tab's Series well, by its name. */
function seriesPill(page: Page, tab: Locator, name: string): Locator {
    return tab.locator("[data-well=series] [data-well-pill]", { has: page.locator("[data-pill-name]", { hasText: name }) });
}

/** The order the settings hold their parts in: the aggregates, then each series field, then the two headings. */
function order(area: Locator): Promise<string[]> {
    return area.evaluate((root) => [...root.querySelectorAll('[role=radiogroup][aria-label=Aggregate], [data-series-field]:not([data-series-field="split-values"]), [data-series-section]')]
        .map((el) => el.getAttribute("data-series-field") ?? el.getAttribute("data-series-section") ?? "aggregate"));
}

for (const theme of ["light", "dark"] as const) {
    test.describe(`A combo series' settings open in place (#1961) — ${theme}`, () => {
        test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "read at the desktop width");

        test("S1: opened, they cover nothing — the source, the view, the X well and the toolbar's Preview and Publish are each still where a pointer finds them; no popover", async ({ page }) => {
            const { builder, tab, pill } = await openDesktop(page, theme);
            await pill("Units sold").locator("[data-pill-open]").click();
            const area = tab.locator("[data-well=series] [data-series-area]");
            await expect(area).toBeVisible();
            await settled(page);
            expect(await order(area)).toEqual(["aggregate", "mark", "axis", "legend", "split", "style", "value"]);
            expect(await page.locator("[data-slice-edit-body]").count()).toBe(0);
            const toolbar = builder.locator("[data-frame-slot=toolbar]");
            const targets: readonly [string, Locator][] = [
                ["source", tab.locator("[data-configure-source]")],
                ["view", tab.locator("[data-seg-strip=views]")],
                ["x well", tab.locator("[data-well=x] [data-well-pill]")],
                ["preview", toolbar.getByRole("button", { name: "Preview", exact: true })],
                ["publish", toolbar.getByRole("button", { name: /^Publish/ })],
            ];
            for (const [name, target] of targets) {
                await target.scrollIntoViewIfNeeded();
                const found = await target.evaluate((el) => {
                    const box = el.getBoundingClientRect();
                    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
                    return hit !== null && el.contains(hit);
                });
                expect(found, name).toBe(true);
            }
            // Inside the tab's width, which scrolls nothing sideways.
            expect(await tab.evaluate((root) => {
                const pane = root.getBoundingClientRect();
                const box = root.querySelector("[data-series-area]")!.getBoundingClientRect();
                return { inside: box.left >= pane.left - 0.5 && box.right <= pane.right + 0.5, fits: root.scrollWidth <= root.clientWidth };
            })).toEqual({ inside: true, fits: true });
        });

        test("S2: their headings are 32px, closed ones saying what is set on one line; the open pill's edge is drawn otherwise than a closed one's", async ({ page }) => {
            const { tab, pill } = await openDesktop(page, theme);
            await pill("Forecast median").locator("[data-pill-open]").click();
            const area = tab.locator("[data-well=series] [data-series-area]");
            await expect(area).toBeVisible();
            await settled(page);
            const heads = await area.evaluate((root) => [...root.querySelectorAll(":scope > [data-series-section] > button")].map((button) => {
                const said = button.querySelector<HTMLElement>("[data-fold-said]");
                const line = said === null ? 0 : parseFloat(getComputedStyle(said).lineHeight);
                return {
                    h: button.getBoundingClientRect().height, open: button.getAttribute("aria-expanded"), text: button.textContent,
                    oneLine: said === null || said.getBoundingClientRect().height <= line + 0.5,
                };
            }));
            expect(heads.map(({ h, open, oneLine }) => [h, open, oneLine])).toEqual([[32, "false", true], [32, "false", true]]);
            expect(heads.map((head) => head.text)).toEqual(["Style · dashed", "Goal and format · label Forecast median"]);
            // Open, a heading keeps its height and draws its form under it.
            await area.locator('[data-series-section="style"] > button').click();
            await settled(page);
            expect(await area.evaluate((root) => {
                const button = root.querySelector('[data-series-section="style"] > button')!.getBoundingClientRect();
                const body = root.querySelector('[data-series-section="style"] > [data-fold-body]')!.getBoundingClientRect();
                return [button.height, body.top >= button.bottom - 0.5];
            })).toEqual([32, true]);
            // The open pill's edge against the closed one's.
            const edge = (name: string) => pill(name).evaluate((el) => getComputedStyle(el).borderTopColor);
            await expect(pill("Forecast median")).toHaveAttribute("data-open", "");
            expect(await edge("Forecast median")).not.toBe(await edge("Units sold"));
        });

        test("S3: a split series' values are 32px rows under Split by; the open row's form stands under it, inside the settings", async ({ page }) => {
            const { tab, pill } = await openDesktop(page, theme);
            await pill("Units sold").locator("[data-pill-open]").click();
            const area = tab.locator("[data-well=series] [data-series-area]");
            const rows = area.locator("[data-series-split-row]");
            await expect(rows).toHaveCount(2, { timeout: 30_000 });
            await settled(page);
            const read = () => area.evaluate((root) => {
                const box = root.getBoundingClientRect();
                const split = root.querySelector('[data-series-field="split"]')!.getBoundingClientRect();
                return [...root.querySelectorAll<HTMLElement>("[data-series-split-row]")].map((row) => {
                    const button = row.querySelector(":scope > button")!.getBoundingClientRect();
                    const body = row.querySelector(":scope > [data-fold-body]")?.getBoundingClientRect();
                    return {
                        value: row.getAttribute("data-series-split-row"), h: button.height, under: button.top >= split.bottom - 0.5,
                        form: body === undefined ? null : { under: body.top >= button.bottom - 0.5, inside: body.left >= box.left - 0.5 && body.right <= box.right + 0.5 && body.bottom <= box.bottom + 0.5 },
                    };
                });
            });
            expect(await read()).toEqual([
                { value: "historic", h: 32, under: true, form: null },
                { value: "predicted", h: 32, under: true, form: null },
            ]);
            await rows.nth(1).locator(":scope > button").click();
            await settled(page);
            expect(await read()).toEqual([
                { value: "historic", h: 32, under: true, form: null },
                { value: "predicted", h: 32, under: true, form: { under: true, inside: true } },
            ]);
        });
    });
}

/**
 * A group of segments in a root, read: its height, whether its segments are each as wide as their own names and whether
 * it stacks, its segments' heights and whether any segment or name is cut.
 */
function readStrip(root: Locator, name: string) {
    return root.evaluate((el, strip) => {
        const group = el.querySelector(`[data-seg-strip="${strip}"]`);
        if (group === null) return null;
        const segments = [...group.querySelectorAll("button")];
        const names = [...group.querySelectorAll("[data-seg-name]")];
        return {
            h: group.getBoundingClientRect().height, own: group.hasAttribute("data-own"), stacked: group.hasAttribute("data-stack"),
            heights: segments.map((segment) => segment.getBoundingClientRect().height),
            cut: [...segments, ...names].some((box) => box.scrollWidth > box.clientWidth),
        };
    }, name);
}

test.describe("A pill's settings keep their groups of names in one row (#1961)", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "read at the desktop width");

    test("S5: at 304px, the settings stand 8px in from their pill; every group of names stands in one 24px row — Format and a date group's Period each segment as wide as its name — no name cut", async ({ page }) => {
        const { tab, pill } = await openDesktop(page, "light");
        await tab.evaluate((el) => { (el as HTMLElement).style.width = "304px"; });
        try {
            await pill("Units sold").locator("[data-pill-open]").click();
            const area = tab.locator("[data-well=series] [data-series-area]");
            await area.locator('[data-series-section="value"] > button').click();
            await settled(page);
            // One 24px row: its segments equal, or each as wide as its own name.
            const one = (count: number, own = false) => ({ h: 24, own, stacked: false, heights: Array.from({ length: count }, () => 22), cut: false });
            // The pill's 272, less the 2px rule and the 6 after it: 264 for what they hold, at their end the pill's.
            expect(await tab.evaluate((root) => {
                const pill = root.querySelector("[data-well=series] [data-well-pill][data-open]")!.getBoundingClientRect();
                const strip = root.querySelector('[data-series-area] [data-seg-strip="axis"]')!.getBoundingClientRect();
                return [pill.width, strip.left - pill.left, strip.width, pill.right - strip.right];
            })).toEqual([272, 8, 264, 0]);
            expect({
                axis: await readStrip(area, "axis"), period: await readStrip(area, "period"), better: await readStrip(area, "better"), format: await readStrip(area, "format"),
            }).toEqual({ axis: one(2), period: one(3), better: one(2), format: one(4, true) });
            // A date group's Period, in its own settings.
            const xPill = tab.locator("[data-well=x] [data-well-pill]").first();
            await xPill.locator("[data-pill-open]").click();
            const group = tab.locator("[data-well=x] [data-pill-area=group]");
            await expect(group).toBeVisible();
            await settled(page);
            expect(await readStrip(group, "bucket")).toEqual(one(5, true));
        } finally {
            await tab.evaluate((el) => { (el as HTMLElement).style.width = ""; });
        }
    });
});

test.describe("A combo series' settings on a phone (#1961)", () => {
    test.skip(({ isMobile }) => !isMobile, "measured on the phone");

    test("S4: in the drawer, in the same order; Split by's pick opens the phone's view; nothing past the drawer's edge", async ({ page }) => {
        await page.goto(`/?theme=light#${HASH}`);
        await page.waitForSelector("header", { timeout: 20_000 });
        const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HASH}"]`) });
        await entry.scrollIntoViewIfNeeded();
        const frame = entry.locator("[data-builder-frame][data-phone]");
        const tile = frame.locator("[data-snap-grid-tile]", { has: page.locator("[data-studio-visual-tile]") }).first();
        await expect(tile).toBeVisible({ timeout: 60_000 });
        await tile.click();
        await settled(page);
        await frame.locator("[data-pane-tab='end']").click();
        await settled(page);
        const drawer = frame.locator("[data-frame-drawer][data-open]");
        const tab = drawer.locator("[data-studio-configure]");
        await expect(tab.locator("[data-well=series] [data-well-pill]").first()).toBeVisible({ timeout: 30_000 });
        await seriesPill(page, tab, "Units sold").locator("[data-pill-open]").click();
        const area = tab.locator("[data-well=series] [data-series-area]");
        await expect(area).toBeVisible();
        await expect(area.locator("[data-series-split-row]")).toHaveCount(2, { timeout: 30_000 });
        await settled(page);
        expect(await order(area)).toEqual(["aggregate", "mark", "axis", "legend", "split", "style", "value"]);
        expect(await frame.locator('[data-frame-slot="overlay"] [data-pill-area], [data-frame-slot="overlay"] [data-pill-menu]').count()).toBe(0);
        /** Whether every part of the settings stands inside the drawer's width. */
        const inside = () => drawer.evaluate((root) => {
            const edge = root.getBoundingClientRect();
            return [...root.querySelectorAll("[data-series-area], [data-series-area] *")].map((el) => el.getBoundingClientRect())
                .filter((box) => box.width > 0).every((box) => box.left >= edge.left - 0.5 && box.right <= edge.right + 0.5);
        });
        expect(await inside()).toBe(true);
        // Its headings and its open row too.
        await area.locator('[data-series-section="style"] > button').click();
        await area.locator('[data-series-split-row="predicted"] > button').click();
        await settled(page);
        expect(await inside()).toBe(true);

        // Split by's pick: the phone's view over the frame, ← back to the settings as they were.
        await area.locator("[data-series-split]").click();
        const view = frame.locator('[data-frame-slot="overlay"] [data-frame-view]');
        await expect(view).toBeVisible();
        await expect(view.getByRole("option", { name: "Kind" })).toBeVisible();
        await view.locator("[data-frame-view-back]").click();
        await expect(view).toHaveCount(0);
        await expect(area).toBeVisible();
        await expect(drawer).toHaveCount(1);
    });
});
