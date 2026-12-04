/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The query library in place, measured in a real browser
 * (east-workspace#1890): a card a group of buttons — its press Open, an
 * author's Edit and More at the foot's end — and one frame that takes turns:
 * the cards; a saved query's result, run once as it opens, under a 44px row
 * that leads with Back to library and holds View · Edit, the result's own
 * Table · Tree and Download, and More, with no Run and no band of the
 * result's own; and the builder, its row led the same way. The library waits
 * under what the frame shows, and Back returns to it with the focus on the
 * card opened. A reader's card has Open alone, and a reader's new query no
 * Save. Every measurement is polled until it holds.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test query-library-in-place --project desktop`.
 */

import { expect } from "playwright/test";
import { test } from "./kept-page";
import { card, cardButtons, openInPlace, shownOf } from "./library-in-place";
import { settled } from "./settle";

const HASH = "e3/query/query/queryLibraryInPlace";
const READERS = "e3/query/query/queryLibraryReaders";
const TOP = "Top shipped orders, 2026";

test.describe("Query library in place (#1890)", () => {
    test.describe("at the desktop width", { tag: "@desktop" }, () => {
        test("an author's card is a group of buttons: Open, whose target covers the card, then Edit and More, 24px each and their own targets, on the foot's one line", async ({ page }) => {
            const frame = await openInPlace(page, HASH, 1240);
            await expect.poll(() => cardButtons(card(frame, TOP))).toEqual({
                role: "group", primary: ["Open", `Open ${TOP}`], covers: true,
                icons: [[`Edit ${TOP}`, 24, 24, true], [`More for ${TOP}`, 24, 24, true]],
                oneLine: true,
            });
        });

        test("Open runs the query once and shows its result under one 44px row — Back to library, View · Edit, Table · Tree, Download and More, and no Run — the result drawing no band of its own; Back returns the focus to the card opened", async ({ page }) => {
            const frame = await openInPlace(page, HASH, 1240);
            await card(frame, TOP).locator("[data-library-primary]").click();
            await expect.poll(() => frame.evaluate((root) => root.querySelector("[data-library-shown] [data-query-results]")?.getAttribute("data-query-results-view") ?? null), { timeout: 30_000 }).toBe("table");
            await settled(page);
            await expect.poll(() => shownOf(frame)).toEqual({
                toolbar: [44, ["library-back", "library-rule", "library-view-edit", "result-view", "download", "query-more"]],
                back: [true, "Back to library"],
                library: { hidden: true, inert: true, sized: true },
                sideways: false,
            });
            await expect.poll(() => frame.evaluate((root) => {
                const shown = root.querySelector("[data-library-shown]")!;
                const main = shown.querySelector('[data-frame-slot="main"]')!.getBoundingClientRect();
                const results = shown.querySelector("[data-query-results]")!.getBoundingClientRect();
                return {
                    count: shown.querySelector("[data-query-result-count]")?.textContent, band: shown.querySelector("[data-query-results-bar]") !== null,
                    run: shown.querySelector("[data-query-run]") !== null, fills: Math.abs(results.top - main.top) < 1 && Math.abs(results.width - main.width) < 1,
                };
            })).toEqual({ count: "10 orders", band: false, run: false, fills: true });
            await frame.locator("[data-library-shown] [data-library-back]").click();
            await expect.poll(() => shownOf(frame)).toBeNull();
            await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(`Open ${TOP}`);
        });

        test("Edit shows the builder in the frame, its row led by Back to library and View · Edit, its own items and then More at its end; narrower, Back keeps its words and the row its one line", async ({ page }) => {
            const frame = await openInPlace(page, HASH, 1240);
            await card(frame, TOP).getByRole("button", { name: `Edit ${TOP}` }).click();
            await expect.poll(() => frame.evaluate((root) => root.querySelector("[data-library-shown] [data-query-builder]") !== null), { timeout: 30_000 }).toBe(true);
            await settled(page);
            const row = () => frame.evaluate((root) => {
                const toolbar = root.querySelector('[data-library-shown] [data-frame-slot="toolbar"]')!;
                const keys = [...toolbar.querySelectorAll("[data-toolbar-item]")].map((item) => item.getAttribute("data-toolbar-item"));
                const box = toolbar.getBoundingClientRect();
                const buttons = [...toolbar.querySelectorAll("button")].map((button) => button.getBoundingClientRect()).filter((r) => r.width > 0);
                return {
                    lead: keys.slice(0, 3), has: ["history", "save", "more", "run"].map((key) => keys.includes(key)),
                    back: toolbar.querySelector("[data-library-back]")!.textContent, height: Math.round(box.height),
                    inside: buttons.every((r) => r.left >= box.left - 0.5 && r.right <= box.right + 0.5),
                };
            });
            await expect.poll(row).toEqual({ lead: ["library-back", "library-rule", "library-view-edit"], has: [true, true, true, true], back: "Back to library", height: 44, inside: true });
            await frame.evaluate((root) => { (root as HTMLElement).style.width = "760px"; });
            await settled(page);
            await expect.poll(async () => { const r = await row(); return [r.back, r.height, r.inside, r.lead[0]]; }).toEqual(["Back to library", 44, true, "library-back"]);
        });

        test("a readers' library: a card has Open alone, its result's row Back to library and the result's controls; a new query's row has no Save", async ({ page }) => {
            const frame = await openInPlace(page, READERS, 1240);
            await expect.poll(() => cardButtons(card(frame, TOP))).toEqual({ role: "group", primary: ["Open", `Open ${TOP}`], covers: true, icons: [], oneLine: true });
            await card(frame, TOP).locator("[data-library-primary]").click();
            await expect.poll(() => frame.evaluate((root) => root.querySelector("[data-library-shown] [data-query-results]")?.getAttribute("data-query-results-view") ?? null), { timeout: 30_000 }).toBe("table");
            await expect.poll(async () => (await shownOf(frame))?.toolbar).toEqual([44, ["library-back", "result-view", "download"]]);
            await frame.locator("[data-library-shown] [data-library-back]").click();
            await frame.locator("[data-query-library-new]").first().click();
            await page.getByRole("menuitem", { name: "orders" }).click();
            await expect.poll(() => frame.evaluate((root) => {
                const toolbar = root.querySelector('[data-library-shown] [data-frame-slot="toolbar"]');
                if (toolbar === null || root.querySelector("[data-library-shown] [data-query-builder]") === null) return null;
                const names = [...toolbar.querySelectorAll("button")].map((button) => button.getAttribute("aria-label") ?? button.textContent);
                return { save: names.some((name) => name === "Save" || name === "Save…"), back: names[0], run: toolbar.querySelector("[data-query-run]") !== null };
            }), { timeout: 30_000 }).toEqual({ save: false, back: "Back to library", run: true });
        });
    });

    test.describe("on a phone", { tag: "@mobile" }, () => {
        test("the frame is a phone's: Back to library is its arrow alone, a 44px target, the result's row inside the frame, and nothing scrolls sideways", async ({ page }) => {
            const frame = await openInPlace(page, HASH);
            await card(frame, TOP).locator("[data-library-primary]").click();
            await expect.poll(() => frame.evaluate((root) => root.querySelector("[data-library-shown] [data-query-results]") !== null), { timeout: 30_000 }).toBe(true);
            await settled(page);
            await expect.poll(() => frame.evaluate((root) => {
                const toolbar = root.querySelector('[data-library-shown] [data-frame-slot="toolbar"]')!;
                const back = toolbar.querySelector<HTMLElement>("[data-library-back]")!;
                const r = back.getBoundingClientRect();
                const box = toolbar.getBoundingClientRect();
                const buttons = [...toolbar.querySelectorAll("button")].map((button) => button.getBoundingClientRect()).filter((b) => b.width > 0);
                return {
                    back: [back.getAttribute("aria-label"), Math.round(r.height), r.width >= 44],
                    inside: buttons.every((b) => b.left >= box.left - 0.5 && b.right <= box.right + 0.5),
                    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                };
            })).toEqual({ back: ["Back to library", 44, true], inside: true, sideways: false });
        });
    });
});
