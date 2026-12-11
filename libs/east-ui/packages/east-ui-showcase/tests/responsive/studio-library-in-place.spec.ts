/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Studio's page library in place, measured in a real browser
 * (east-workspace#1890): a card a group of buttons — its press Open, or Edit
 * for a page never published; an author's status, Edit and More at the
 * foot's end, each a 24px target of its own — and one frame that takes turns:
 * the cards; a page under a 44px row that leads with Back to library, its
 * status, View · Edit and More; and the builder, its row led the same way.
 * The library waits under what the frame shows, out of sight and inert, and
 * Back returns to it with the focus on the card opened. Delete asks in a
 * popover anchored to More, never a dialog. In a phone's frame Back to
 * library is its arrow alone, a 44px target. A readers' library has none of
 * an author's parts. Every measurement is polled until it holds.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test studio-library-in-place --project desktop`.
 */

import { expect, type Locator } from "playwright/test";
import { test } from "./kept-page";
import { card, cardButtons, openInPlace, shownOf } from "./library-in-place";
import { settled } from "./settle";

const HASH = "e3/studio/studio/studioLibraryInPlace";
const READERS = "e3/studio/studio/studioLibraryReaders";
/** Published's tooltip, while the page's draft has changed since it was published (#1958). */
const PUBLISHED_HINT = "Shows the version last published. The draft's changes show once it is published.";

/**
 * The row of the page the frame shows, as it is laid out: its height, whether its last button is inside it and
 * whether it or the document scrolls sideways; the status's words, and whether they are whole and no taller than a
 * control (`null` where the row lets the status go); View · Edit's form, and each segment's words, name and title.
 */
function pageRow(frame: Locator) {
    return frame.evaluate((root) => {
        const toolbar = root.querySelector<HTMLElement>('[data-library-shown] [data-frame-slot="toolbar"]')!;
        const row = toolbar.getBoundingClientRect();
        const last = [...toolbar.querySelectorAll("button")].at(-1)!.getBoundingClientRect();
        const status = toolbar.querySelector<HTMLElement>('[data-toolbar-item="status"] [data-studio-status]');
        const words = status?.lastElementChild as HTMLElement | null | undefined;
        const switchItem = toolbar.querySelector('[data-toolbar-item="library-view-edit"]');
        return {
            height: Math.round(row.height),
            inside: last.right <= row.right + 0.5,
            sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth || toolbar.scrollWidth > toolbar.clientWidth,
            status: status === null || words === null || words === undefined ? null : {
                text: status.textContent, whole: words.scrollWidth <= words.clientWidth, low: status.getBoundingClientRect().height <= 28,
            },
            form: switchItem?.getAttribute("data-toolbar-form") ?? null,
            segments: [...toolbar.querySelectorAll('[data-library-seg="view-edit"] [role="radio"]')]
                .map((radio) => [radio.textContent, radio.getAttribute("aria-label"), radio.getAttribute("title")]),
        };
    });
}

test.describe("Studio page library in place (#1890)", () => {
    test.describe("at the desktop width", { tag: "@desktop" }, () => {
        test("an author's card is a group of buttons: Open, whose target covers the card, then Edit and More, 24px each and their own targets, on the foot's one line; its status the builder's words", async ({ page }) => {
            const frame = await openInPlace(page, HASH, 1240);
            await expect.poll(() => cardButtons(card(frame, "Overview"))).toEqual({
                role: "group", primary: ["Open", "Open Overview"], covers: true,
                icons: [["Edit Overview", 24, 24, true], ["More for Overview", 24, 24, true]],
                oneLine: true,
            });
            // A page never published has nothing to read: its press is Edit, and it has no pen.
            await expect.poll(() => cardButtons(card(frame, "Account detail"))).toEqual({
                role: "group", primary: ["Edit", "Edit Account detail"], covers: true,
                icons: [["More for Account detail", 24, 24, true]],
                oneLine: true,
            });
            await expect.poll(() => frame.evaluate((root) => Object.fromEntries([...root.querySelectorAll("[data-library-stage] [data-library-card]")]
                .map((el) => [el.querySelector("[data-library-title]")!.textContent, el.querySelector("[data-library-status]")?.textContent ?? null]))))
                .toEqual({ "Ledger": "Draft", "Rota": "Live", "Account detail": "Draft", "Overview": "Live · edited", "Regional rollup": "Live", "Weekly export": "Live · edited" });
        });

        test("Open shows the page in the frame under one 44px row — Back to library first, then the status, View · Edit and More — the library waiting under it, out of sight and inert; Back returns the focus to the card opened", async ({ page }) => {
            const frame = await openInPlace(page, HASH, 1240);
            await card(frame, "Regional rollup").locator("[data-library-primary]").click();
            await settled(page);
            await expect.poll(() => shownOf(frame)).toEqual({
                toolbar: [44, ["library-back", "library-rule", "status", "library-view-edit", "page-more"]],
                back: [true, "Back to library"],
                library: { hidden: true, inert: true, sized: true },
                sideways: false,
            });
            // The page as its readers see it: its three placements, inside the frame's main.
            await expect.poll(() => frame.evaluate((root) => {
                const main = root.querySelector('[data-library-shown] [data-frame-slot="main"]')!.getBoundingClientRect();
                const cells = [...root.querySelectorAll("[data-library-shown] [data-snap-grid-cell]")].map((cell) => cell.getBoundingClientRect());
                return [cells.length, cells.every((r) => r.left >= main.left - 0.5 && r.right <= main.right + 0.5)];
            })).toEqual([3, true]);
            await frame.locator("[data-library-shown] [data-library-back]").click();
            await expect.poll(() => shownOf(frame)).toBeNull();
            await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Open Regional rollup");
        });

        test("Edit shows the builder in the frame, its row led by Back to library, the status and View · Edit, More at its end; narrower, Back keeps its words while the builder's own items fold", async ({ page }) => {
            const frame = await openInPlace(page, HASH, 1240);
            await card(frame, "Regional rollup").getByRole("button", { name: "Edit Regional rollup" }).click();
            await settled(page);
            const lead = () => frame.evaluate((root) => {
                const toolbar = root.querySelector('[data-library-shown] [data-frame-slot="toolbar"]')!;
                const keys = [...toolbar.querySelectorAll("[data-toolbar-item]")].map((item) => item.getAttribute("data-toolbar-item"));
                const back = toolbar.querySelector<HTMLElement>("[data-library-back]")!;
                const row = toolbar.getBoundingClientRect();
                const last = [...toolbar.querySelectorAll("button")].at(-1)!.getBoundingClientRect();
                return {
                    lead: keys.slice(0, 4), more: keys.at(-1), back: back.textContent, height: Math.round(row.height),
                    inside: last.right <= row.right + 0.5, tiles: root.querySelectorAll("[data-library-shown] [data-snap-grid-tile]").length,
                };
            });
            await expect.poll(lead).toEqual({ lead: ["library-back", "library-rule", "status", "library-view-edit"], more: "more", back: "Back to library", height: 44, inside: true, tiles: 3 });
            await frame.evaluate((root) => { (root as HTMLElement).style.width = "760px"; });
            await settled(page);
            await expect.poll(async () => { const l = await lead(); return [l.back, l.height, l.inside, l.lead[0]]; }).toEqual(["Back to library", 44, true, "library-back"]);
        });

        test("a page published and edited since reads Published · Edit in View, and its status Published · draft has changes, Published's tooltip its title; narrower, the row still fits and the status is whole or gone before the switch folds (#1958)", async ({ page }) => {
            const frame = await openInPlace(page, HASH, 1240);
            await card(frame, "Overview").locator("[data-library-primary]").click();
            await settled(page);
            await expect.poll(() => pageRow(frame)).toEqual({
                height: 44, inside: true, sideways: false,
                status: { text: "Published · draft has changes", whole: true, low: true },
                form: "0",
                segments: [["Published", null, PUBLISHED_HINT], ["Edit", null, null]],
            });
            for (const width of [760, 600]) {
                await frame.evaluate((root, px) => { (root as HTMLElement).style.width = `${px}px`; }, width);
                await settled(page);
                await expect.poll(async () => {
                    const row = await pageRow(frame);
                    return {
                        inside: row.inside, sideways: row.sideways,
                        // Whole, no taller than a control, or not drawn; and gone once the switch is at its icons.
                        status: row.status === null || (row.status.whole && row.status.low),
                        foldsFirst: row.form !== "1" || row.status === null,
                    };
                }, { message: `at ${width}px` }).toEqual({ inside: true, sideways: false, status: true, foldsFirst: true });
            }
        });

        test("Delete asks in a popover anchored to More — no dialog and no backdrop — its focus on Cancel; Cancel deletes nothing", async ({ page }) => {
            const frame = await openInPlace(page, HASH, 1240);
            const one = card(frame, "Weekly export");
            await one.getByRole("button", { name: "More for Weekly export" }).click();
            await page.getByRole("menuitem", { name: "Delete…" }).click();
            await expect.poll(() => page.evaluate(() => {
                const content = document.querySelector<HTMLElement>('[data-scope="popover"][data-part="content"][data-state="open"]');
                if (content === null) return null;
                const more = document.querySelector('[data-page-library-more][aria-expanded], [data-library-card] [data-page-library-more]');
                const c = content.getBoundingClientRect();
                const anchor = [...document.querySelectorAll("[data-library-card]")].find((el) => el.querySelector("[data-library-title]")?.textContent === "Weekly export")!
                    .querySelector("[data-page-library-more]")!.getBoundingClientRect();
                return {
                    title: content.querySelector("[data-confirm-title]")?.textContent,
                    said: [...content.querySelectorAll("[data-confirm-consequence]")].map((p) => p.textContent),
                    // Hung from More: under it, and over its column.
                    under: c.top >= anchor.bottom - 1 && c.left <= anchor.right && c.right >= anchor.left,
                    focus: document.activeElement?.textContent,
                    modal: document.querySelector('[data-scope="dialog"]') !== null, backdrop: document.querySelector('[data-part="backdrop"]') !== null,
                    more: more !== null,
                };
            })).toEqual({
                title: "Delete Weekly export?",
                said: ["Readers lose it now, with its live version, v2.", "Its draft goes too.", "A visual that opens it will show No page."],
                under: true, focus: "Cancel", modal: false, backdrop: false, more: true,
            });
            await page.getByRole("button", { name: "Cancel" }).click();
            await expect(card(frame, "Weekly export")).toHaveCount(1);
        });

        test("a readers' library: the published pages alone, no Pages · Templates and no New page; a card has Open alone, and the page's row Back to library alone", async ({ page }) => {
            const frame = await openInPlace(page, READERS, 1240);
            await expect.poll(() => frame.evaluate((root) => ({
                titles: [...root.querySelectorAll("[data-library-stage] [data-library-title]")].map((title) => title.textContent),
                views: root.querySelector("[data-studio-library-seg]") !== null, create: root.querySelector("[data-page-library-new]") !== null,
                status: root.querySelector("[data-library-stage] [data-library-status]") !== null,
            }))).toEqual({ titles: ["Rota", "Overview", "Regional rollup", "Weekly export"], views: false, create: false, status: false });
            await expect.poll(() => cardButtons(card(frame, "Overview"))).toEqual({ role: "group", primary: ["Open", "Open Overview"], covers: true, icons: [], oneLine: true });
            await card(frame, "Overview").locator("[data-library-primary]").click();
            await settled(page);
            await expect.poll(async () => (await shownOf(frame))?.toolbar).toEqual([44, ["library-back"]]);
        });
    });

    test.describe("on a phone", { tag: "@mobile" }, () => {
        test("the frame is a phone's: Back to library is its arrow alone, a 44px target named by its words, and nothing scrolls sideways", async ({ page }) => {
            const frame = await openInPlace(page, HASH);
            await card(frame, "Regional rollup").locator("[data-library-primary]").click();
            await settled(page);
            await expect.poll(() => frame.evaluate((root) => {
                const back = root.querySelector<HTMLElement>("[data-library-shown] [data-library-back]")!;
                const r = back.getBoundingClientRect();
                return {
                    phone: root.querySelector("[data-library-shown] [data-builder-frame]")!.hasAttribute("data-phone"),
                    back: [back.textContent, back.getAttribute("aria-label"), Math.round(r.height), r.width >= 44],
                    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                };
            })).toEqual({ phone: true, back: ["", "Back to library", 44, true], sideways: false });
        });

        test("a page published and edited since: the eye is named Published, its title Published's tooltip; the status is whole or gone, and nothing scrolls sideways (#1958)", async ({ page }) => {
            const frame = await openInPlace(page, HASH);
            await card(frame, "Overview").locator("[data-library-primary]").click();
            await settled(page);
            await expect.poll(async () => {
                const row = await pageRow(frame);
                return {
                    view: row.segments[0], sideways: row.sideways,
                    status: row.status === null || (row.status.whole && row.status.low),
                };
            }).toEqual({ view: ["", "Published", PUBLISHED_HINT], sideways: false, status: true });
        });
    });
});
