/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */
/** The real e3 interval indexes and shared Slice controls, including touch. */
import { expect, test, type Locator, type Page } from "playwright/test";
import { settled } from "./settle";
import { containedRecordEditor, recordField } from "./record-slice";
import { LAYOUT_THEMES } from "./themes";

for (const theme of LAYOUT_THEMES) {
    test(`Calendar indexed overlaps and shared filters (${theme})`, async ({ page }, info) => {
        const mobile = info.project.name !== "desktop";
        const name = mobile ? "calendarRecordIndexesMobile" : "calendarRecordIndexes";
        const route = `e3/calendar/calendar-records/${name}`;
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(`/?theme=${theme}#${route}`);
        const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${route}"]`) });
        await entry.scrollIntoViewIfNeeded();
        const frame = entry.locator("[data-calendar-frame]").first();
        await expect(frame).toBeVisible({ timeout: 30_000 });
        await settled(page);
        const events = frame.locator(mobile ? "[data-calendar-card]" : "[data-calendar-event]");
        await expect(events).toHaveCount(3);
        await expect(events.filter({ hasText: "Overnight print run" })).toHaveCount(1);
        await expect(events.filter({ hasText: "Annual maintenance reservation" })).toHaveCount(1);

        const editor = await recordField(page, frame, "status");
        // Multi-value chips count and query disjoint runs, preserving overlaps.
        await editor.getByRole(mobile ? "checkbox" : "button", { name: /^Done/ }).click();
        await settled(page);
        await expect(events).toHaveCount(4);
        await editor.getByRole(mobile ? "checkbox" : "button", { name: /^Ready/ }).click();
        await settled(page);
        await expect(events).toHaveCount(1);
        await expect(events).toContainText("Completed proof");
        await expect(page.getByRole("dialog")).toHaveCount(1);
        expect(await page.getByRole("dialog").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        // A value's chip is set in the mono face, as the design system's chip card sets one; a phone lists the values as
        // checkboxes, in the body face.
        const font = await editor.getByRole(mobile ? "checkbox" : "button", { name: /^Ready/ }).evaluate(el => getComputedStyle(el).fontFamily);
        expect(font).toContain(mobile ? "Inter Tight" : "Chivo Mono");
        // Return to Ready and close the one editor using the keyboard.
        await editor.getByRole(mobile ? "checkbox" : "button", { name: /^Ready/ }).click();
        await editor.getByRole(mobile ? "checkbox" : "button", { name: /^Done/ }).click();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await settled(page);
        await expect(events).toHaveCount(3);

        const nav = frame.locator("[data-time-navigation=calendar]");
        const nextDay = nav.getByRole("button", { name: "Next day", exact: true });
        if (await nextDay.count() > 0) {
            await nextDay.click();
        } else {
            await nav.locator("[data-time-trigger]").click();
            await page.getByRole("dialog").getByRole("button", { name: "Next day", exact: true }).click();
        }
        // The old window remains painted and retained (#1398, CL8: aria-disabled)
        // while e3 reads the new index range. Read its rows only after aria-busy has cleared.
        await settled(page);
        await expect(events).toHaveCount(2);
        await expect(events.filter({ hasText: "Annual maintenance reservation" })).toHaveCount(1);
        await expect(events.filter({ hasText: "Weekend catalogue" })).toHaveCount(1);
        await expect(events.filter({ hasText: "Overnight print run" })).toHaveCount(0);
        await settled(page);
        expect(await frame.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await page.keyboard.press("Escape");
        if (!mobile) await containedRecordEditor(page, frame, "status");
        expect(errors).toEqual([]);
    });
}

for (const theme of LAYOUT_THEMES) {
    test(`a String field the rail searches stands in its editor at its box's height — no empty block under it — and its values are listed under the box (${theme}) @desktop`, async ({ page }) => {
        const route = "e3/calendar/calendar-records/calendarRecordIndexes";
        await page.goto(`/?theme=${theme}#${route}`);
        const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${route}"]`) });
        await entry.scrollIntoViewIfNeeded();
        const frame = entry.locator("[data-calendar-frame]").first();
        await expect(frame).toBeVisible({ timeout: 30_000 });
        await settled(page);
        // Filters › Machine: the jobs' machine, searched by its keys' start.
        const editor = await recordField(page, frame, "machine", "job");
        const heights = () => editor.evaluate(el => {
            const root = el.querySelector<HTMLElement>('[data-scope="combobox"][data-part="root"]')!;
            const control = root.querySelector<HTMLElement>('[data-part="control"]')!;
            return { box: Math.round(root.getBoundingClientRect().height), control: Math.round(control.getBoundingClientRect().height) };
        });
        // The box is as tall as its control, closed and open: what the editor lays out under it starts at its foot.
        const closed = await heights();
        expect(closed.box, JSON.stringify(closed)).toBe(closed.control);
        await editor.getByRole("combobox").click();
        await expect(page.getByRole("option", { name: /^press-a/ })).toBeVisible();
        await expect(page.getByRole("option", { name: /^press-b/ })).toBeVisible();
        expect(await heights()).toEqual(closed);
        await page.keyboard.press("Escape");
    });
}

/** Chooses a view: its radio in the toolbar, else through the folded View. */
async function viewChoice(page: Page, frame: Locator, name: string) {
    const radio = frame.getByRole("radio", { name, exact: true });
    if (await radio.isVisible()) await radio.click();
    else { await frame.getByRole("button", { name: "View", exact: true }).click(); const choice = page.getByRole("menuitem", { name, exact: true }); if (await choice.isVisible()) await choice.click(); else { await page.getByRole("dialog").getByRole("radio", { name, exact: true }).click(); await page.keyboard.press("Escape"); } }
    await settled(page);
}

test(`a reload keeps the period the viewer left: Month shows its month and the month's events, not the day the slice's initial window holds`, async ({ page }, info) => {
    const mobile = info.project.name !== "desktop";
    const name = mobile ? "calendarRecordIndexesMobile" : "calendarRecordIndexes";
    const route = `e3/calendar/calendar-records/${name}`;
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${route}"]`) });
    const frame = entry.locator("[data-calendar-frame]").first();
    const events = frame.locator(mobile ? "[data-calendar-card]" : "[data-calendar-event]");
    // The navigator names the period it shows: in its words, or, folded to its icon on a phone, in its title.
    const trigger = frame.locator("[data-time-navigation=calendar] [data-time-trigger]");
    const shown = async () => ({ label: (await trigger.getAttribute("title")) ?? (await trigger.innerText()).trim(), events: await events.count() });
    const open = async () => {
        await entry.scrollIntoViewIfNeeded();
        await expect(frame).toBeVisible({ timeout: 30_000 });
        await settled(page);
    };
    await page.goto(`/?theme=light#${route}`);
    await open();
    // The author's day, and its three events, before the viewer chooses.
    await expect(events).toHaveCount(3);
    await viewChoice(page, frame, "Month");
    const month = await shown();
    expect(month.label).toBe("October 2026");
    expect(month.events).toBeGreaterThan(3);
    // A reload: the page's memory goes, and the slice starts again from its initial day; the view the viewer left is kept.
    await page.reload();
    await open();
    expect(await shown()).toEqual(month);
    expect(errors).toEqual([]);
});
