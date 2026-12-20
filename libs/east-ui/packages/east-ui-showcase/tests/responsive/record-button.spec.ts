/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Record's button cell (east-workspace#1915, B4), measured in the page on the in-page e3: the press plan
 * (`recordButton`) — a Page column, `Open` with its icon, held at the right after the day's plan, an action column; a
 * Reorder column, a label alone, among the columns that scroll; Press 4's page off, saying why, and Press 6 with none —
 * and the same presses read only, their Page an icon alone (`recordButtonIcon`).
 *
 * At a desktop's width a control is the ghost button at its smallest in the link's ink: 26 tall, 8 at each side,
 * 11.5/500, radius 6, no fill at rest, its icon 11 and 8 before its label, its words starting where its column's
 * header's do; under the pointer `bg.subtle` and the link's hover ink; off, `fg.faint` on no fill, under the pointer
 * too, `aria-disabled` with the app's reason its title; a row without one an empty cell. A press on it calls the app
 * with the row's key — the line over the Record says which — puts the ring on its cell and drafts nothing; a press
 * beside it in its cell is a press on the cell, and calls nothing; the off one hears nothing. ⏎ with the ring on its
 * cell presses it, and does nothing on the off one or the empty one; the strip says the control and the row, what it
 * does and the key — off, why. Held at the right it still takes the pointer. An icon alone is 26 square with a 14
 * icon, centred in a 44 column whose header draws no words, named by its label and the row's, its label its title;
 * read only, it presses. In a phone's frame a control is 44 tall, and a tap anywhere in its cell presses it.
 *
 * Run: `pnpm exec playwright test record-button`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { CLEAR, RECORD_ROOT, cellOf, recordTheme } from "./record-page";
import { settled } from "./settle";
import { token } from "./tokens";

/** The press plan, and the same presses read only with an icon alone. */
const PLAN = "e3/record/record-button/recordButton";
const ICON = "e3/record/record-button/recordButtonIcon";

/** The frame's width: the showcase column's own room, where the press plan's 1,634px of columns hold Page at the right. */
const FRAME = 976;

/** A cell's control. */
const controlOf = (entry: Locator, id: string, key: string): Locator => cellOf(entry, id, key).locator("[data-record-press]");

/** Where the ring is: its row's key and its column's. */
const ring = (entry: Locator): Promise<(string | null)[]> => entry.locator("[data-record]").first().evaluate((record) => {
    const active = record.querySelector('[data-slot="cell"][data-active]');
    return [active?.closest('[data-slot="row"]')?.getAttribute("data-row-id") ?? null, active?.getAttribute("data-key") ?? null];
});

/** A control as the page draws it. */
interface Drawn {
    readonly height: number;
    readonly width: number;
    readonly size: string;
    readonly weight: string;
    readonly padding: readonly [string, string];
    readonly radius: string;
    readonly ink: string;
    readonly bg: string;
    readonly opacity: string;
    readonly tab: number;
    /** Its icon's height, and how far its label starts after it; `null` where it draws no icon, or no label. */
    readonly icon: number | null;
    readonly iconToLabel: number | null;
    /** Where what it draws starts, from where its column's header's words do, px. */
    readonly fromHeader: number;
    /** Its middle from its cell's, and its cell's width, px. */
    readonly fromMiddle: number;
    readonly column: number;
    /** Whether a press at its middle lands on it. */
    readonly reached: boolean;
}

/** Reads a control as the page draws it, to the half pixel. */
function drawn(control: Locator): Promise<Drawn> {
    return control.evaluate((button): Drawn => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const s = getComputedStyle(button);
        const box = button.getBoundingClientRect();
        const cell = button.closest<HTMLElement>('[data-slot="cell"]')!;
        const c = cell.getBoundingClientRect();
        /** Where an element's own words start: the box of its text, never its padding's. */
        const wordsLeft = (el: Element): number | null => {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
                if ((node.textContent ?? "").trim() === "") continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                return range.getBoundingClientRect().left;
            }
            return null;
        };
        const svg = button.querySelector("svg")?.getBoundingClientRect() ?? null;
        const label = wordsLeft(button);
        const head = document.querySelector<HTMLElement>(`[data-record] [data-slot="headerCell"][data-key="${cell.getAttribute("data-key")}"]`)!;
        const headWords = wordsLeft(head) ?? head.getBoundingClientRect().left + parseFloat(getComputedStyle(head).paddingLeft);
        const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return {
            height: half(box.height), width: half(box.width), size: s.fontSize, weight: s.fontWeight, padding: [s.paddingLeft, s.paddingRight],
            radius: s.borderTopLeftRadius, ink: s.color, bg: s.backgroundColor, opacity: s.opacity, tab: (button as HTMLElement).tabIndex,
            icon: svg === null ? null : half(svg.height), iconToLabel: svg === null || label === null ? null : half(label - svg.right),
            fromHeader: half((svg?.left ?? label ?? box.left) - headWords), fromMiddle: half(box.left + box.width / 2 - (c.left + c.width / 2)), column: half(c.width),
            reached: at !== null && button.contains(at),
        };
    });
}

/** The line over a Record: what the app last heard. */
const heard = (entry: Locator, words: string): Promise<void> => expect(entry.getByText(words, { exact: true })).toBeVisible();

/** Presses a key on the grid, and waits for the page at rest. */
async function key(page: Page, name: string): Promise<void> {
    await page.keyboard.press(name);
    await settled(page);
}

test("a button cell is the ghost button in the link's ink — 26 tall, 11.5/500, its words on its header's edge — off in fg.faint on no fill, saying why, and none in a row left without one; a press calls the app with the row's key, rings its cell and drafts nothing, a press beside it calls nothing; ⏎ presses it; held at the right it takes the pointer; an icon alone is 26 square, centred in a 44 column with no header words, and presses in a read-only Record (#1915, B4 · 1–14) @desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    const link = { rest: await (async () => { await visitBuilder(page, PLAN, RECORD_ROOT, "light"); return token(page, "link"); })(), hover: await token(page, "link-hover") };

    await test.step("the press plan: the control's look, off, and a row without one", async () => {
        const entry = await visitBuilder(page, PLAN, RECORD_ROOT, "light");
        await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
        // The showcase column's own room: wider, the frame's end would run under the page's own list of examples.
        await sizeBuilder(page, entry, RECORD_ROOT, FRAME);
        const v = await recordTheme(page);
        await page.mouse.move(-1, -1);

        // B4 · 1, 6, 8: a label alone, and an icon with its label — the ghost button at its smallest, in the link's ink, no
        // fill, out of the tab order, what it draws starting where its header's words do.
        const reorder = await drawn(controlOf(entry, "P-01", "reorder"));
        const open = await drawn(controlOf(entry, "P-02", "page"));
        for (const [name, control] of [["Reorder", reorder], ["Open", open]] as const) {
            expect([control.height, control.size, control.weight, control.padding, control.radius, control.ink, control.bg, control.tab, control.fromHeader, control.reached], name)
                .toEqual([26, "11.5px", "500", ["8px", "8px"], "6px", link.rest, CLEAR, -1, 0, true]);
        }
        expect([reorder.icon, open.icon, open.iconToLabel]).toEqual([null, 11, 8]);
        await expect(controlOf(entry, "P-02", "page")).toHaveText("Open");

        // B4 · 2: under the pointer, bg.subtle and the link's hover ink.
        await controlOf(entry, "P-02", "page").hover();
        await expect.poll(async () => (await drawn(controlOf(entry, "P-02", "page"))).bg).toBe(v.c["bg-subtle"]);
        expect((await drawn(controlOf(entry, "P-02", "page"))).ink).toBe(link.hover);

        // B4 · 5: Press 4's is off — fg.faint on no fill, whole, the app's reason its title — and under the pointer the same.
        const off = controlOf(entry, "P-04", "page");
        await expect(off).toHaveAttribute("aria-disabled", "true");
        await expect(off).toHaveAttribute("title", "Press 4 has no page yet");
        await page.mouse.move(-1, -1);
        const offAt = await drawn(off);
        expect([offAt.ink, offAt.bg, offAt.opacity, offAt.height]).toEqual([v.c["fg-faint"], CLEAR, "1", 26]);
        await off.hover();
        await settled(page);
        const offUnder = await drawn(off);
        expect([offUnder.ink, offUnder.bg, offUnder.opacity]).toEqual([v.c["fg-faint"], CLEAR, "1"]);

        // B4 · 9: Press 6, idle, has none: an empty cell, no dash.
        await expect(controlOf(entry, "P-06", "page")).toHaveCount(0);
        await expect(cellOf(entry, "P-06", "page")).toHaveText("");

        // B4 · 11: Page is held at the right, after the day's plan, and takes the pointer there.
        await expect(cellOf(entry, "P-02", "page")).toHaveAttribute("data-held", "end");
        await expect(cellOf(entry, "P-02", "plan")).toHaveAttribute("data-held", "end");
    });

    await test.step("the press plan: a press, a press beside it, the off one, and ⏎", async () => {
        const entry = await visitBuilder(page, PLAN, RECORD_ROOT, "light");
        await heard(entry, "Press Open or Reorder on a press");
        // A press on the control: the app hears the row's key, the ring is on its cell, and nothing is drafted.
        await controlOf(entry, "P-02", "page").click();
        await settled(page);
        await heard(entry, "Opened the page of P-02");
        expect(await ring(entry)).toEqual(["P-02", "page"]);
        await expect(entry.locator('[data-record] [data-slot="row"][data-draft]')).toHaveCount(0);
        // B4 · 4: the strip says the control and the row, what it does, and the key.
        const strip = entry.locator("[data-record-strip]");
        await expect(strip).toContainText("Open · Press 2");
        await expect(strip).toContainText("Opens Press 2's page");
        await expect(strip).toContainText("presses it");

        // ⏎ with the ring on a control's cell presses it.
        await key(page, "ArrowDown");
        expect(await ring(entry)).toEqual(["P-03", "page"]);
        await key(page, "Enter");
        await heard(entry, "Opened the page of P-03");
        // On the off one: nothing, and the strip says why, with no key.
        await key(page, "ArrowDown");
        expect(await ring(entry)).toEqual(["P-04", "page"]);
        await key(page, "Enter");
        await heard(entry, "Opened the page of P-03");
        await expect(strip).toContainText("Press 4 has no page yet");
        await expect(strip).not.toContainText("presses it");
        // On a row without one: nothing.
        await key(page, "ArrowDown");
        await key(page, "ArrowDown");
        expect(await ring(entry)).toEqual(["P-06", "page"]);
        await key(page, "Enter");
        await heard(entry, "Opened the page of P-03");

        // A press on the off control, where it stands — a locator's click waits for a control that is on: nothing heard,
        // the ring on its cell.
        const offBox = (await controlOf(entry, "P-04", "page").boundingBox())!;
        await page.mouse.click(offBox.x + offBox.width / 2, offBox.y + offBox.height / 2);
        await settled(page);
        await heard(entry, "Opened the page of P-03");
        expect(await ring(entry)).toEqual(["P-04", "page"]);
        // A press beside a control, in its cell: a press on the cell — the ring, and nothing called.
        const cell = cellOf(entry, "P-05", "page");
        const box = (await cell.boundingBox())!;
        await cell.click({ position: { x: box.width - 6, y: box.height / 2 } });
        await settled(page);
        await heard(entry, "Opened the page of P-03");
        expect(await ring(entry)).toEqual(["P-05", "page"]);
        // The other button column hears its own presses.
        await controlOf(entry, "P-01", "reorder").click();
        await settled(page);
        await heard(entry, "Reordered the inks of P-01");
        await expect(entry.locator('[data-record] [data-slot="row"][data-draft]')).toHaveCount(0);
    });

    await test.step("read only, an icon alone: 26 square, centred in a 44 column with no header words, named and pressing", async () => {
        const entry = await visitBuilder(page, ICON, RECORD_ROOT, "light");
        await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
        await page.mouse.move(-1, -1);
        const control = controlOf(entry, "P-01", "page");
        const icon = await drawn(control);
        // B4 · 7: the ghost icon button at its smallest, in the link's ink, in the middle of its 44 column.
        expect([icon.width, icon.height, icon.radius, icon.icon, icon.ink, icon.bg, icon.fromMiddle, icon.column, icon.tab, icon.reached])
            .toEqual([26, 26, "4px", 14, link.rest, CLEAR, 0, 44, -1, true]);
        await expect(control).toHaveAccessibleName("Open Press 1");
        await expect(control).toHaveAttribute("title", "Open");
        // Its header draws no words, and keeps its name.
        const head = entry.locator('[data-record] [data-slot="headerCell"][data-key="page"]');
        await expect(head).toHaveAttribute("data-icon-only", "");
        await expect(head).toHaveText("");
        await expect(head).toHaveAccessibleName("Page");
        // B4 · 14: in a read-only Record it still presses.
        await heard(entry, "Press a press's page icon");
        await controlOf(entry, "P-02", "page").click();
        await settled(page);
        await heard(entry, "Opened the page of P-02");
        expect(await ring(entry)).toEqual(["P-02", "page"]);
    });
});

test("in a phone's frame a button cell's control is 44 tall, and a tap anywhere in its cell presses it (#1915, B4 · 15, B4-14) @mobile", async ({ page }) => {
    const entry = await visitBuilder(page, PLAN, RECORD_ROOT, "light");
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
    await expect(frame).toHaveAttribute("data-phone", "");
    const control = controlOf(entry, "P-02", "page");
    await control.scrollIntoViewIfNeeded();
    await settled(page);
    expect((await drawn(control)).height).toBe(44);
    // A tap in the cell, past the control's end: the whole cell is the control's.
    const cell = cellOf(entry, "P-02", "page");
    const box = (await cell.boundingBox())!;
    const at = (await control.boundingBox())!;
    expect(at.x + at.width, "the control ends before its cell does").toBeLessThan(box.x + box.width - 12);
    await cell.tap({ position: { x: box.width - 6, y: box.height / 2 } });
    await settled(page);
    await heard(entry, "Opened the page of P-02");
});
