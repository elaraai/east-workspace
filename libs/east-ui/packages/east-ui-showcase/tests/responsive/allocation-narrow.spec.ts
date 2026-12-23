/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE for details.
 */
/**
 * The Allocation's narrow layout (#2097, `Allocation Spec.md` A78) on the real
 * in-page e3: below 480px of main one panel shows at a time, a strip over it
 * naming them all, in the Timeline and in the Table; nothing drags, so a request is
 * picked in the Library and booked by a press, and a card's Inspector does the
 * rest from the phone's bottom sheet; resizing across 480px keeps the layout, the
 * selection and the drafts — measured at 390 and 360 and in a 294px parent inside
 * a wide window, with no page overflow.
 */
import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { libraryCard, open, size } from "./allocation-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";

/** What nothing on a narrow board may carry: a drag source, a grip, or a word of dragging. A card's connector stays, a button that opens its Chooser. */
const DRAG = "[data-draggable], [aria-roledescription='draggable'], [data-allocation-grip], [title*='drag' i], [aria-label*='drag' i]";
/** The page scrolls sideways by this much: nothing may. */
const pageOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** Main's width, in px. */
const mainWidth = (frame: Locator) => frame.locator("[data-allocation-main]").evaluate(el => el.getBoundingClientRect().width);
/** The strip of panels, and one of its names. */
const strip = (frame: Locator) => frame.locator('[data-allocation-seg="panel"]');
const panelTab = (frame: Locator, name: string) => strip(frame).getByRole("radio", { name, exact: true });
/** The panels drawn, by their slots. */
const drawn = (frame: Locator) => frame.locator("[data-allocation-panel-box]").evaluateAll(boxes => boxes.map(box => box.getAttribute("data-allocation-panel-box")));

/** What of the lanes a phone's width cuts: a code, a quantity neither whole nor gone, a resource; and a lane out of the pane. */
const cutCards = (frame: Locator) => frame.locator("[data-allocation-lanes]").evaluate((pane) => {
    const out: string[] = [], p = pane.getBoundingClientRect();
    for (const lane of pane.querySelectorAll("[data-allocation-lane]")) if (lane.getBoundingClientRect().right > p.right + 0.5) out.push(`${lane.getAttribute("data-allocation-lane")} is out of view`);
    for (const card of pane.querySelectorAll("[data-allocation-card]")) {
        const code = card.querySelector("[data-allocation-code]")!, line = code.parentElement!.getBoundingClientRect(), quantity = code.nextElementSibling;
        if (code.scrollWidth > code.clientWidth) out.push(`${code.textContent} is cut`);
        if (quantity !== null) {
            const q = quantity.getBoundingClientRect(), gone = q.top >= line.bottom - 0.5, whole = q.right <= line.right + 0.5 && q.bottom <= line.bottom + 0.5;
            if (!gone && !whole) out.push(`${code.textContent}'s ${quantity.textContent} is cut`);
        }
    }
    return out;
});

/** What of the narrow board leaves main: the strip, whose names are whole, and the panel under it, as wide as main. */
const faults = (frame: Locator) => frame.locator("[data-allocation-main]").evaluate((main) => {
    const m = main.getBoundingClientRect(), out: string[] = [];
    const strip = main.querySelector('[data-allocation-seg="panel"]'), box = main.querySelector("[data-allocation-panel-box]");
    if (strip === null || box === null) return ["no strip, or no panel"];
    const s = strip.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (s.left < m.left - 0.5 || s.right > m.right + 0.5) out.push("the strip leaves main");
    for (const name of strip.querySelectorAll('[role="radio"]')) if (name.scrollWidth - name.clientWidth > 1) out.push(`${name.textContent} is cut`);
    if (b.top < s.bottom - 0.5) out.push("the panel is over the strip");
    if (Math.abs(b.left - m.left) > 1 || Math.abs(b.right - m.right) > 1) out.push(`the panel is ${Math.round(b.width)}px of main's ${Math.round(m.width)}`);
    if (b.bottom > m.bottom + 0.5) out.push("the panel runs under main's end");
    return out;
});

for (const theme of LAYOUT_THEMES) {
    test(`A78 — the Timeline at 390/360 and in a 294px parent: one panel, as wide as main, under a strip naming both; the other a press away; nothing to drag (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const entry = await open(page, "allocationKilnYard", theme);
        const frame = entry.locator("[data-allocation-frame]").first();
        for (const width of [390, 360, 294]) {
            await size(page, entry, width);
            expect(await mainWidth(frame), `${width}px main`).toBeLessThan(480);
            await expect(strip(frame).getByRole("radio"), `${width}px`).toHaveText(["Bays", "Kilns"]);
            for (const [name, slot] of [["Kilns", "kilns"], ["Bays", "bays"]] as const) {
                await panelTab(frame, name).click(); await settled(page);
                await expect(panelTab(frame, name), `${width}px`).toHaveAttribute("aria-checked", "true");
                expect(await drawn(frame), `${width}px`).toEqual([slot]);
                expect(await faults(frame), `${width}px ${name}`).toEqual([]);
                // Its three bays all in view, and every card's code whole in them.
                if (name === "Bays") expect(await cutCards(frame), `${width}px ${name}`).toEqual([]);
                await expect(frame.locator("[data-allocation-main]").locator(DRAG), `${width}px ${name}`).toHaveCount(0);
                await expect(frame.locator("[data-allocation-links] [data-plan-link]"), `${width}px ${name}`).toHaveCount(0);
            }
            expect(await pageOverflow(page), `${width}px page`).toBeLessThanOrEqual(0);
        }
    });

    test(`A78 — the Table at 390/360 and in a 294px parent: one panel's table under the strip, scrolling sideways in it; nothing to drag (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const entry = await open(page, "allocationTable", theme);
        const frame = entry.locator("[data-allocation-frame]").first();
        for (const width of [390, 360, 294]) {
            await size(page, entry, width);
            expect(await faults(frame), `${width}px`).toEqual([]);
            const table = frame.locator("[data-allocation-table]");
            await expect(table, `${width}px`).toHaveCount(1);
            await expect(table.locator(DRAG), `${width}px`).toHaveCount(0);
            // Its columns keep their widths: the table scrolls sideways under its own heads.
            const pane = table.locator("[data-virtual-rows]").first();
            expect(await pane.evaluate(el => { el.scrollLeft = 120; const moved = el.scrollLeft; el.scrollLeft = 0; return moved; }), `${width}px`).toBe(120);
            expect(await pageOverflow(page), `${width}px page`).toBeLessThanOrEqual(0);
        }
    });

    test(`A78 — resizing across 480px of main keeps the layout, the selection and the drafts: booking 3113 an hour later, selected, in the one panel and back beside the kilns (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const entry = await open(page, "allocationKilnYard", theme);
        const frame = entry.locator("[data-allocation-frame]").first();
        await size(page, entry, 1440);
        const card = frame.locator('[data-allocation-timeline] [data-allocation-card="3113"]');
        await card.scrollIntoViewIfNeeded(); await card.click(); await settled(page);
        await frame.locator('[data-frame-slot="end"]').getByRole("button", { name: "One hour later" }).click(); await settled(page);
        const stands = async (what: string) => {
            await expect(card, what).toHaveAttribute("data-selected", "");
            await expect(card, what).toHaveAttribute("data-draft", "");
            await expect(frame.locator("[data-allocation-main]"), what).toHaveAttribute("data-allocation-layout", "timeline");
        };
        await size(page, entry, 294);
        // Its panel is the one shown, or a press away.
        if (!(await drawn(frame)).includes("bays")) { await panelTab(frame, "Bays").click(); await settled(page); }
        await stands("294px");
        // Its kiln's row, selected too, on the other panel.
        await panelTab(frame, "Kilns").click(); await settled(page);
        await expect(frame.locator('[data-allocation-resource="K-108"]')).toHaveAttribute("data-selected", "");
        await size(page, entry, 1440);
        // Both are open again, whichever the strip showed last.
        await expect(frame.locator("[data-allocation-panel]")).toHaveCount(2);
        await stands("1440px");
    });

    test(`A78 — the phone example in its 390px container: a request picked in the Library and booked by a press on a free hour, then put on a kiln from the Inspector (${theme}) @mobile`, async ({ page }) => {
        const entry = await open(page, "allocationMobile", theme);
        const frame = entry.locator("[data-allocation-frame]").first();
        expect(await faults(frame)).toEqual([]);
        await expect(frame.locator("[data-allocation-main]").locator(DRAG)).toHaveCount(0);
        await frame.locator("[data-pane-tab='start']").click(); await settled(page);
        const request = libraryCard(frame, "request", "booking", "LD-2236");
        await request.scrollIntoViewIfNeeded(); await request.click(); await settled(page);
        // The Library closed, the pick stands: a free hour's press books it there.
        await frame.getByRole("button", { name: "Collapse Library", exact: true }).click(); await settled(page);
        const cell = frame.locator(`[data-allocation-cell="B-1|${Date.UTC(2027, 4, 11, 0, 15)}"]`);
        await cell.scrollIntoViewIfNeeded(); await cell.click(); await settled(page);
        const booked = frame.locator("[data-allocation-card]", { has: page.locator("[data-allocation-code]", { hasText: "LD-2236" }) });
        await expect(booked).toHaveCount(1);
        await expect(booked.locator("[data-unlinked]")).toHaveText("not linked");
        // Its Inspector, the phone's sheet, places it on the kiln the fit offers first.
        await booked.click(); await settled(page);
        await frame.locator("[data-pane-tab='end']").click(); await settled(page);
        await frame.locator('[data-allocation-inspector="details"] [data-allocation-rest]').click(); await settled(page);
        const fits = page.locator("[data-chooser]").getByRole("group", { name: "Resources that fit" }).getByRole("option");
        await expect(fits.first()).toBeVisible();
        const to = await fits.first().locator("[data-option-label]").textContent();
        await fits.first().click(); await settled(page);
        await expect(booked.locator("[data-allocation-to]")).toHaveText(to!);
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    });
}
