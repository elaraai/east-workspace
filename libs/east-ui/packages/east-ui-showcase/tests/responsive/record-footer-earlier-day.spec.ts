/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Record's footer where its record was last saved on an earlier day
 * (east-workspace#1915, B5-6). The rail then says the save's date and time —
 * the longest its last save reads — after the counts; with ticked presses that
 * can't act it also holds the status line's words, where the toolbar's row
 * cuts them, and the line that names the presses, with its link. Narrowed
 * until they no longer all fit, the rail stays one line: the counts whole, the
 * line down to its dot and its link, neither cut and both inside the rail —
 * and the status line's words the part that gives way, cut at the rail's room
 * and said whole in their title.
 *
 * The page's clock is held (`openRecord`) at a day the showcase's workspaces
 * are never made on, so the footer says a date whenever the suite runs.
 * `record-ticked-actions.spec.ts` sweeps the same rail on the page's own
 * clock, where a save made the same day reads as its time alone.
 *
 * Run: `pnpm exec playwright test record-footer-earlier-day`.
 */

import { expect, test, type Locator } from "playwright/test";
import { sizeBuilder } from "./builder-page";
import { RECORD_ROOT, openRecord, played, rowOf } from "./record-page";
import { settled } from "./settle";

/** The frame's widths: wide, and the narrowest a desktop's frame is swept to. */
const WIDE = 1300;
const NARROW = 600;

/** The footer's rail as the page draws it: its counts, the status line's words, and the line with its link. */
function railOf(frame: Locator) {
    return frame.evaluate((root) => {
        const rail = root.querySelector<HTMLElement>('[data-frame-slot="footer"] [data-slot="footer"]')!;
        const box = rail.getBoundingClientRect();
        const half = (n: number) => Math.round(n * 2) / 2;
        const cut = (el: Element) => el.scrollWidth > el.clientWidth;
        const inside = (el: Element) => {
            const b = el.getBoundingClientRect();
            return b.left >= box.left - 0.5 && b.right <= box.right + 0.5;
        };
        const count = rail.querySelector<HTMLElement>('[data-slot="footerCount"]')!;
        const echo = rail.querySelector<HTMLElement>('[data-slot="footerLive"]')!;
        const line = rail.querySelector<HTMLElement>("[data-footer-line][data-loading-line]");
        const link = line?.querySelector<HTMLElement>(":scope > [data-line-link]") ?? null;
        return {
            height: half(box.height),
            count: { text: count.textContent ?? "", cut: cut(count), inside: inside(count) },
            echo: getComputedStyle(echo).display === "none" ? null : { text: echo.textContent ?? "", cut: cut(echo), title: echo.getAttribute("title"), inside: inside(echo) },
            line: line === null ? null : { form: line.getAttribute("data-form"), cut: cut(line), inside: inside(line) },
            link: link === null ? null : { text: link.textContent ?? "", cut: cut(link), inside: inside(link) },
        };
    });
}

test("saved on an earlier day, the footer says the save's date and time; with ticked presses that can't act, as the frame narrows the rail stays one line — the counts whole, the line's dot and its link whole and inside the rail — and the status line's words give way, said whole in their title (#1915, B5-6) @desktop", async ({ page }) => {
    const entry = await openRecord(page, "recordTickedActions", "light", 1600, "record-ticked-actions");
    const frame = entry.locator(RECORD_ROOT).first();
    await sizeBuilder(page, entry, RECORD_ROOT, WIDE);

    for (const id of ["P-01", "P-04", "P-08"]) {
        await rowOf(entry, id).locator('[role="checkbox"]').click();
        await settled(page);
    }
    await page.mouse.move(-1, -1);
    await played(frame.locator('[data-frame-slot="toolbar"]'));

    // Wide: the counts end with the save's date and time, a year in it, and the line says the presses in full.
    const wide = await railOf(frame);
    expect(wide.count.text).toMatch(/ · saved .*\b\d{4}\b.*\d\d:\d\d$/);
    expect([wide.count.cut, wide.line?.form, wide.line?.cut, wide.link?.text, wide.link?.cut]).toEqual([false, "full", false, "Untick these 2", false]);

    // As the frame narrows: one line, the counts as they were, and the line and its link never cut nor past the rail's
    // edges. The status line's words, where the rail holds them, are whole or cut with their title saying them.
    let gaveWay = false;
    for (let width = WIDE; width >= NARROW; width -= 20) {
        await sizeBuilder(page, entry, RECORD_ROOT, width);
        const rail = await railOf(frame);
        expect([width, rail.height, rail.count.text, rail.count.cut, rail.count.inside]).toEqual([width, wide.height, wide.count.text, false, true]);
        expect([width, rail.line?.cut, rail.line?.inside, rail.link?.text, rail.link?.cut, rail.link?.inside]).toEqual([width, false, true, "Untick these 2", false, true]);
        if (rail.echo !== null) {
            expect([width, rail.echo.text, rail.echo.inside]).toEqual([width, "3 selected of 10 · 2 can't act", true]);
            if (rail.echo.cut) {
                gaveWay = true;
                expect([width, rail.echo.title, rail.line?.form]).toEqual([width, rail.echo.text, "dot"]);
            }
        }
    }
    // At the narrowest the rail has not the room for all it holds: the line is its dot and its link, and the status
    // line's words are what gave way.
    const narrow = await railOf(frame);
    expect([narrow.line?.form, gaveWay]).toEqual(["dot", true]);
});
