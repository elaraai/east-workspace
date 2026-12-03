/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */
/** The shared date picker in all three time builders, against their live e3 examples. */
import { expect, test, type Locator, type Page } from "playwright/test";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
const DAY = 86_400_000;
async function open(page: Page, scope: "calendar" | "roster" | "plan", theme: "light" | "dark") {
    const name = scope === "calendar" ? "calendarOperations" : "rosterWarehouse";
    const route = scope === "plan" ? "e3/plan/plan-events/planPrintWorks" : `e3/${scope}/${scope}/${name}`;
    await page.goto(`/?theme=${theme}#${route}`);
    const entry = page.locator('[data-index]', { has: page.locator(`a[href="#${route}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const frame = entry.locator(`[data-${scope}-frame]`).first();
    await expect(frame).toBeVisible({ timeout: 30_000 }); await settled(page);
    return frame;
}
async function resize(page: Page, frame: Locator, width: number) {
    await frame.locator('..').evaluate((el, width) => { (el as HTMLElement).style.width = `${width}px`; }, width);
    await settled(page);
}
async function chooseView(page: Page, frame: Locator, name: string) {
    const radio = frame.getByRole('radio', { name, exact: true });
    if (await radio.isVisible()) await radio.click();
    else {
        await frame.getByRole('button', { name: 'View', exact: true }).click();
        const item = page.getByRole('menuitem', { name, exact: true });
        if (await item.isVisible()) await item.click();
        else { await page.getByRole('dialog').getByRole('radio', { name, exact: true }).click(); await page.keyboard.press('Escape'); }
    }
    await settled(page);
}
for (const theme of LAYOUT_THEMES) {
    for (const scope of ['calendar', 'roster', 'plan'] as const) {
        test(`${scope} shared date navigation and popup Today at every width (${theme})`, async ({ page }) => {
            await page.clock.setFixedTime(new Date('2028-03-16T12:00:00Z'));
            // One sweep per pointer mode already measures 390px and 360px.
            // Repeating it in mobile-narrow would use the same viewport again.
            await page.setViewportSize({ width: 2160, height: 1080 });
            const frame = await open(page, scope, theme);
            if (scope === "calendar") await chooseView(page, frame, "Day");
            // A Calendar's and a Roster's arrows step a day; the Plan's its window's own length — its four weeks, said in
            // the period its columns take at the width, days or weeks (#1740) — and no further than the dates it knows
            // anything of. The print works' four weeks are every one of them: neither arrow has anywhere to go, and each
            // says so, until Today moves the window past them — and from there only the earlier one has.
            const [arrow, step] = scope === "plan" ? [/^Previous (28 days|4 weeks)$/, -28 * DAY] as const : ["Next day", DAY] as const;
            if (scope === "plan") {
                const nav = frame.locator('[data-time-navigation=plan]');
                await expect(nav.getByRole('button', { name: /^Previous (28 days|4 weeks)$/ })).toBeDisabled();
                await expect(nav.getByRole('button', { name: /^Previous (28 days|4 weeks)$/ })).toHaveAttribute('title', 'No earlier dates');
                await expect(nav.getByRole('button', { name: /^Next (28 days|4 weeks)$/ })).toBeDisabled();
                await expect(nav.getByRole('button', { name: /^Next (28 days|4 weeks)$/ })).toHaveAttribute('title', 'No later dates');
                await nav.locator('[data-time-trigger]').click();
                await page.getByRole('dialog').getByRole('button', { name: 'Today', exact: true }).click();
                await expect(nav.locator('[data-time-trigger]')).toHaveAttribute('aria-expanded', 'false');
                await expect(page.locator('[role=dialog][data-state=open]')).toHaveCount(0);
            }
            // At every fold Today stays in the popup, and arrows follow the active unit.
            for (const width of [1440, 1024, 768, 390, 360, 294]) {
                await resize(page, frame, width);
                const nav = frame.locator(`[data-time-navigation=${scope}]`);
                await expect(frame.locator('[data-frame-slot="toolbar"]').getByRole('button', { name: 'Today', exact: true })).toHaveCount(0);
                const before = Number(await nav.getAttribute('data-time-anchor'));
                const stepBtn = nav.getByRole('button', { name: arrow, exact: true });
                const hasToolbarArrows = await stepBtn.count() > 0;
                if (hasToolbarArrows) {
                    await stepBtn.click();
                    await expect(nav).toHaveAttribute('data-time-anchor', String(before + step));
                }
                await nav.locator('[data-time-trigger]').click();
                const popup = page.getByRole('dialog');
                await expect(popup.getByRole('button', { name: 'Today', exact: true })).toBeVisible();
                if (hasToolbarArrows) {
                    // When the toolbar shows step arrows, the dates popover keeps only its calendar header arrows (#1819).
                    await expect(popup.getByRole('button', { name: arrow, exact: true })).toHaveCount(0);
                } else {
                    // In compact mode, the toolbar hides its step arrows so the popover footer keeps them reachable.
                    await popup.getByRole('button', { name: arrow, exact: true }).click();
                    await expect(nav).toHaveAttribute('data-time-anchor', String(before + step));
                    await nav.locator('[data-time-trigger]').click();
                    await expect(popup.getByRole('button', { name: 'Today', exact: true })).toBeVisible();
                }
                expect(await popup.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
                await popup.getByRole('button', { name: 'Today', exact: true }).click();
                // Chakra can retain closed content for its exit animation.
                await expect(nav.locator('[data-time-trigger]')).toHaveAttribute('aria-expanded', 'false');
                await expect(page.locator('[role=dialog][data-state=open]')).toHaveCount(0);
                // A Plan's Today is the start of the column holding it: a week a column, that week's Monday (#1740).
                const weeks = scope === 'plan' && await nav.getAttribute('data-time-period') === 'week';
                const today = scope === 'calendar' ? Date.UTC(2026, 9, 1) : weeks ? Date.UTC(2028, 2, 13) : Date.UTC(2028, 2, 16);
                await expect(nav).toHaveAttribute('data-time-anchor', String(today));
                // The Roster's popup opens on its weeks while no tab has been chosen, and so does a Plan's a week a
                // column: read before the Days tab is, which every later opening comes back to (#1740).
                if ((scope === 'roster' || weeks) && width === 1440) {
                    await nav.locator('[data-time-trigger]').click();
                    const current = page.locator('[data-time-week][aria-current="date"]');
                    await expect(current).toHaveAttribute('data-selected', '');
                    await expect(current).toHaveCSS('box-shadow', 'none');
                    await expect(current).toHaveCSS('border-left-width', '0px');
                    await page.keyboard.press('Escape');
                    await expect(page.locator('[role=dialog][data-state=open]')).toHaveCount(0);
                }
                if (width === 1440) {
                    await nav.locator('[data-time-trigger]').click();
                    await page.getByRole('dialog').getByRole('radio', { name: 'Days', exact: true }).click();
                    const todayCell = page.locator('[data-time-day][aria-current="date"]');
                    // A Plan a week a column selects its week's Monday, which today's cell is not.
                    if (!weeks) {
                        await expect(todayCell).toHaveAttribute('data-selected', '');
                        await expect(todayCell).toHaveCSS('box-shadow', 'none');
                        await expect(todayCell).toHaveCSS('border-bottom-width', '0px');
                        await expect(todayCell).toHaveCSS('border-left-width', '0px');
                    } else await expect(page.locator('[data-time-day][data-selected]')).toHaveAttribute('data-time-day', String(today));
                    await page.keyboard.press('Escape');
                    await expect(page.locator('[role=dialog][data-state=open]')).toHaveCount(0);
                    // The popup opens again on the tab chosen last, in every builder.
                    await nav.locator('[data-time-trigger]').click();
                    await expect(page.locator(`[data-time-picker=${scope}]`)).toHaveAttribute('data-time-panel', 'day');
                    await page.keyboard.press('Escape');
                    await expect(page.locator('[role=dialog][data-state=open]')).toHaveCount(0);
                }
            }
        });
    }
    test(`Plan picker, Slice range and brush share one window (${theme})`, async ({ page }, info) => {
        test.skip(info.project.name !== 'desktop', 'The navigation fold contract covers touch above.');
        // Presets are relative to now; choose a day whose last-seven-day
        // window differs from the example's initial October 5 anchor.
        await page.clock.setFixedTime(new Date('2026-10-20T12:00:00Z'));
        const frame = await open(page, 'plan', theme);
        const nav = frame.locator('[data-time-navigation=plan]');
        await nav.locator('[data-time-trigger]').click();
        await page.getByRole('dialog').getByRole('radio', { name: 'Range', exact: true }).click();
        // The Range panel is the leading source's range editor — the jobs' start (#1344); the shifts follow it.
        await expect(page.getByRole('dialog').locator('[data-record-slice-editor="start"][data-record-slice-source="job"]')).toBeVisible();
        await page.getByRole('dialog').getByRole('button', { name: '7d', exact: true }).click();
        await expect(nav).toHaveAttribute('data-time-anchor', String(Date.UTC(2026, 9, 13)));
        await page.keyboard.press('Escape');
        await expect(page.locator('[role=dialog][data-state=open]')).toHaveCount(0);
        const anchor = Number(await nav.getAttribute('data-time-anchor'));
        const lens = frame.locator('[data-plan-lens] line');
        const start = await lens.evaluateAll(lines => lines.map(line => line.getAttribute('x1')));
        // The window's own length on (#1740): the eight days the last seven days touch.
        await nav.getByRole('button', { name: 'Next 8 days', exact: true }).click();
        await expect(nav).toHaveAttribute('data-time-anchor', String(anchor + 8 * DAY));
        await expect.poll(() => lens.evaluateAll(lines => lines.map(line => line.getAttribute('x1')))).not.toEqual(start);
        // At full desktop width (full-label form), stepping across a month boundary changes the label length
        // ("Oct 21 – 28, 2026" → "Oct 25 – Nov 1, 2026", clamped to known data) while keeping both step arrows stationary.
        await page.setViewportSize({ width: 1920, height: 1080 });
        await settled(page);
        await expect(nav.locator('[data-time-label]')).toHaveAttribute('data-time-sizer', /.+/);
        const prevArrow = nav.getByRole('button', { name: 'Previous 8 days', exact: true });
        const nextArrow = nav.getByRole('button', { name: 'Next 8 days', exact: true });
        const labelBefore = await nav.locator('[data-time-label]').textContent();
        const prevBefore = (await prevArrow.boundingBox())!.x;
        const nextBefore = (await nextArrow.boundingBox())!.x;
        await nextArrow.click();
        await expect(nav).not.toHaveAttribute('data-time-anchor', String(anchor + 8 * DAY));
        await settled(page);
        const labelAfter = await nav.locator('[data-time-label]').textContent();
        expect(labelAfter).not.toBe(labelBefore);
        expect(labelAfter!.length).not.toBe(labelBefore!.length);
        expect(Math.abs((await prevArrow.boundingBox())!.x - prevBefore)).toBeLessThanOrEqual(0.5);
        expect(Math.abs((await nextArrow.boundingBox())!.x - nextBefore)).toBeLessThanOrEqual(0.5);
    });
    test(`Calendar day/week/month picker and the timeline's Today (${theme})`, async ({ page }, info) => {
        test.skip(info.project.name !== 'desktop', 'The fold/Today contract runs on every touch project above.');
        await page.setViewportSize({ width: 2160, height: 1080 });
        const frame = await open(page, 'calendar', theme); await resize(page, frame, 960);
        await chooseView(page, frame, 'Day');
        const nav = frame.locator('[data-time-navigation=calendar]');
        await nav.locator('[data-time-trigger]').click();
        await expect(page.locator('[data-time-panel=day]')).toBeVisible();
        await page.getByRole('dialog').getByRole('radio', { name: 'Weeks', exact: true }).click();
        const week = page.locator('[data-calendar-picker-week]:not([data-selected])').first();
        const rest = await week.evaluate(el => getComputedStyle(el).backgroundColor);
        await week.hover(); expect(await week.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(rest);
        await week.click(); await expect(page.locator('[role=dialog][data-state=open]')).toHaveCount(0);
        await chooseView(page, frame, 'Week');
        const anchor = Number(await nav.getAttribute('data-time-anchor'));
        await nav.getByRole('button', { name: 'Next week', exact: true }).click();
        await expect(nav).toHaveAttribute('data-time-anchor', String(anchor + 7 * DAY));
        await chooseView(page, frame, 'Month');
        await nav.locator('[data-time-trigger]').click();
        await page.getByRole('dialog').getByRole('button', { name: 'February 2026', exact: true }).click();
        await expect(nav.locator('[data-time-label]')).toContainText('February');
        await chooseView(page, frame, 'Day'); await chooseView(page, frame, 'Timeline');
        await nav.locator('[data-time-trigger]').click();
        await page.getByRole('dialog').getByRole('button', { name: 'Today', exact: true }).click();
        // Today brings the now line into view, and again when the date is today already (ruled 9 Nov 2026).
        const timeline = frame.locator('[data-calendar-timeline]');
        await settled(page);
        const atNow = await timeline.evaluate(el => el.scrollLeft);
        await timeline.evaluate(el => { el.scrollLeft += 300; });
        await expect.poll(() => timeline.evaluate(el => el.scrollLeft)).toBeGreaterThan(atNow + 250);
        await nav.locator('[data-time-trigger]').click();
        await page.getByRole('dialog').getByRole('button', { name: 'Today', exact: true }).click();
        await expect.poll(() => timeline.evaluate(el => el.scrollLeft)).toBeCloseTo(atNow, 0);
    });
}
