/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The tag that says which source a loaded row came from (east-workspace#2079),
 * in each of the eight builders and in `Record.bind`'s own example, measured in
 * a real browser.
 *
 * - **Which rows draw one**: each source loads write is named on the page as
 *   its binding tags it — its label, its icon, or the source's own name where
 *   it is given neither — and a row of one's own draws none.
 * - **Its size**: one of the three its recipe has, a label never under the
 *   width its first letters and an ellipsis take.
 * - **Its place**: inside every part that cuts off what leaves it, and over
 *   none of the words beside it.
 * - **An edit refused** (desktop): a loaded item dragged, or typed into, says
 *   why beside itself, inside the window, over none of itself; it stays where
 *   it was.
 *
 * Nothing here compares pixels: every box is the browser's own.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test source-tags`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { settled } from "./settle";

/** An example whose rows several systems load. */
interface Sourced {
    readonly route: string;
    /** What each source loads write is named by, on the page: its words, or `null` for an icon. */
    readonly tags: Readonly<Record<string, string | null>>;
    /**
     * An edit tried on a loaded item: a drag of it, or a key pressed with it selected. Left out where a press opens the
     * item's Details over the grid at the desktop width, which takes the key; what it says there is its lock test's.
     */
    readonly edit?: "drag" | "x" | "Delete";
    /** Measured at the desktop width alone: a phone's bars and pins have room for their own words only, and Details name the source. */
    readonly desktop?: true;
}

/** The jobs' tags, as the four builders over them bind them. */
const JOBS = { erp: "ERP", harbour_finishing_partner: "Harbour Finishing", courier: null } as const;

const EXAMPLES: readonly Sourced[] = [
    { route: "e3/bind/record/record-sources/recordBindSources", tags: { ...JOBS, harbour_finishing_partner: "harbour_finishing_partner" } },
    { route: "e3/sheet/sheet-sources/sheetSources", tags: { erp: "Group order management", shop: null }, edit: "x" },
    { route: "e3/record/record-sources/recordSources", tags: JOBS },
    { route: "e3/calendar/calendar-sources/calendarSources", tags: JOBS, edit: "drag" },
    { route: "e3/plan/plan-sources/planSources", tags: JOBS, edit: "drag", desktop: true },
    { route: "e3/roster/roster-sources/rosterSources", tags: { payroll: "Payroll", agency: "Northgate Staffing", safety: null }, edit: "drag" },
    { route: "e3/allocation/allocation-sources/allocationSources", tags: { mill: "Brookside Sawmill", haulier: null }, edit: "drag" },
    { route: "e3/flowchart/flowchart-sources/flowchartSources", tags: { warehouse: "Warehouse system", courier: null }, edit: "Delete" },
    { route: "e3/schematic/schematic-sources/schematicSources", tags: { assets: "Asset register", customer: null }, edit: "Delete", desktop: true },
];

/**
 * The heights a tag is drawn at — a row's, an item's, and a line's with no room for an edge — and the least width a
 * label is drawn at in each: three letters, or two and an ellipsis.
 */
const SIZES = [{ height: 20, least: 36 }, { height: 15, least: 28 }, { height: 11, least: 24 }] as const;

/** How far off its item the reason an edit is refused for stands. */
const REASON_GAP = 4;

/** One tag, as the browser lays it out. */
interface Tag {
    readonly source: string;
    readonly words: string;
    readonly icon: boolean;
    readonly width: number;
    readonly height: number;
    /** The parts that cut some of it off, and the words beside it that it covers. */
    readonly faults: readonly string[];
}

/** The tags an example draws, those in view and those it scrolls to alike. */
async function tagsOf(entry: Locator): Promise<Tag[]> {
    return entry.locator('[data-builder-frame] [data-slot="sourceTag"]').evaluateAll((tags) => tags.flatMap((tag) => {
        const box = tag.getBoundingClientRect();
        // One its row has no room for is not drawn.
        if (box.width === 0 || getComputedStyle(tag).visibility === "hidden") return [];
        const faults: string[] = [];
        const scrolls = (style: CSSStyleDeclaration) => [style.overflowX, style.overflowY].some((o) => o === "auto" || o === "scroll");
        // What cuts it off, up to the first part that scrolls: past that, it is only out of view.
        for (let el = tag.parentElement; el !== null; el = el.parentElement) {
            const style = getComputedStyle(el);
            if (scrolls(style)) break;
            const clip = el.getBoundingClientRect();
            // One wrapped out of its line whole, where its room is less than its least, is not drawn either.
            if (style.overflowX !== "visible" && style.overflowY !== "visible"
                && (box.top >= clip.bottom || box.bottom <= clip.top || box.left >= clip.right || box.right <= clip.left)) return [];
            const across = style.overflowX !== "visible" && (box.left < clip.left - 0.5 || box.right > clip.right + 0.5);
            const down = style.overflowY !== "visible" && (box.top < clip.top - 0.5 || box.bottom > clip.bottom + 0.5);
            if (across || down) faults.push(`cut by ${el.getAttribute("data-slot") ?? el.tagName.toLowerCase()}`);
        }
        // The words beside it, in the nearest part that holds any: as much of each as is drawn, its own ellipsis taken.
        let beside = tag.parentElement!;
        while ((beside.textContent ?? "").trim() === (tag.textContent ?? "").trim() && beside.parentElement !== null) beside = beside.parentElement;
        const walker = document.createTreeWalker(beside, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            if (tag.contains(node) || (node.textContent ?? "").trim() === "") continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            const of = range.getBoundingClientRect();
            let [left, right, top, bottom] = [of.left, of.right, of.top, of.bottom];
            for (let el = node.parentElement; el !== null && el !== beside; el = el.parentElement) {
                if (getComputedStyle(el).overflowX === "visible") continue;
                const clip = el.getBoundingClientRect();
                [left, right, top, bottom] = [Math.max(left, clip.left), Math.min(right, clip.right), Math.max(top, clip.top), Math.min(bottom, clip.bottom)];
            }
            const over = Math.min(right, box.right) - Math.max(left, box.left);
            const down = Math.min(bottom, box.bottom) - Math.max(top, box.top);
            if (over > 0.5 && down > 0.5) faults.push(`covers "${(node.textContent ?? "").trim()}"`);
        }
        return [{ source: tag.getAttribute("data-source") ?? "", words: tag.textContent ?? "", icon: tag.hasAttribute("data-icon"), width: box.width, height: box.height, faults }];
    }));
}

/** A box, as the browser lays it out. */
async function boxOf(part: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
    const box = await part.boundingBox();
    if (box === null) throw new Error("the part is not drawn");
    return box;
}

/** The first loaded item whose tag can be scrolled into view, there, and a point on the item beside the tag: what a person would press. */
async function loadedItem(entry: Locator): Promise<{ source: string; at: { x: number; y: number } }> {
    const found = await entry.locator('[data-builder-frame] [data-slot="sourceTag"]').evaluateAll((tags) => {
        for (const tag of tags) {
            if (tag.getBoundingClientRect().width === 0) continue;
            tag.scrollIntoView({ block: "center", inline: "nearest" });
            const box = tag.getBoundingClientRect();
            const at = { x: box.left - 14, y: box.top + box.height / 2 };
            const hit = document.elementFromPoint(box.left + box.width / 2, at.y);
            // The tag itself, or its item, which a tag that takes no pointer leaves the press to.
            if (hit !== null && (tag.contains(hit) || hit.closest("[data-locked]")?.contains(tag) === true)) return { source: tag.getAttribute("data-source") ?? "", at };
        }
        return undefined;
    });
    if (found === undefined) throw new Error("no loaded item can be brought into view");
    return found;
}

/** An example open and its loaded rows read: each source's tag drawn. */
async function openSourced(page: Page, { route, tags }: Sourced, theme: "light" | "dark" = "light"): Promise<Locator> {
    const entry = await visitBuilder(page, route, "[data-builder-frame]", theme);
    await expect.poll(async () => [...new Set((await tagsOf(entry)).map((tag) => tag.source))].sort(), { message: `${route}: the sources named`, timeout: 20_000 })
        .toEqual(Object.keys(tags).sort());
    await settled(page);
    return entry;
}

test.describe("a loaded row names its source (#2079)", () => {
    for (const example of EXAMPLES) {
        test(`${example.route.split("/").at(-1)!}: each source is named as its binding tags it, whole in its row and over none of the row's words${example.desktop ? " @desktop" : ""}`, async ({ page }) => {
            const entry = await openSourced(page, example);
            const bad: string[] = [];
            for (const tag of await tagsOf(entry)) {
                const what = `${tag.source} "${tag.words}"`;
                const says = example.tags[tag.source];
                if (says === null ? !tag.icon : tag.words !== says) bad.push(`${what}: is not ${says ?? "an icon"}`);
                const size = SIZES.find(({ height }) => Math.abs(height - tag.height) < 0.5);
                if (size === undefined) bad.push(`${what}: ${tag.height}px tall`);
                else if (!tag.icon && tag.width < size.least - 0.5) bad.push(`${what}: ${tag.width}px wide, at ${tag.height}px tall`);
                bad.push(...tag.faults.map((fault) => `${what}: ${fault}`));
            }
            expect(bad).toEqual([]);
        });
    }

    for (const example of EXAMPLES) {
        const { edit } = example;
        if (edit === undefined) continue;
        test(`${example.route.split("/").at(-1)!}: an edit of a loaded item is refused at the item, which stays where it was @desktop`, async ({ page }) => {
            const entry = await openSourced(page, example);
            const item = await loadedItem(entry);
            await page.mouse.move(item.at.x, item.at.y);
            await page.mouse.down();
            if (edit === "drag") await page.mouse.move(item.at.x + 60, item.at.y + 30, { steps: 8 });
            await page.mouse.up();
            if (edit !== "drag") await page.keyboard.press(edit);
            const reason = page.locator("[data-edit-refusal]");
            await expect(reason).toHaveText(`Managed by external source "${item.source}"`);
            // Its Details open beside it on the press, or the board draws a banner over it: read once both hold still.
            await settled(page);
            await expect(reason).toBeVisible();
            const [said, refused] = [await boxOf(reason), await boxOf(page.locator("[data-edit-refused]"))];
            const view = page.viewportSize()!;
            expect(said.x >= 0 && said.y >= 0 && said.x + said.width <= view.width && said.y + said.height <= view.height, "the reason stands inside the window").toBe(true);
            const [under, over] = [said.y - (refused.y + refused.height), refused.y - (said.y + said.height)];
            expect(Math.abs(Math.max(under, over) - REASON_GAP), `the reason stands ${REASON_GAP}px off the item`).toBeLessThanOrEqual(1);
            // Nothing was made of it: the item is where it was, and no draft waits.
            expect(await entry.locator("[data-draft]").count()).toBe(0);
        });
    }
});
