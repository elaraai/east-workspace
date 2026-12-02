/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Plan example's page in the showcase: opening it at rest, naming its rows
 * the way the canvas names them, sizing the box its frame fills, mounting it
 * again over what its records hold, and reading its toolbar's ladder as the
 * box narrows.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { printFor, variant } from "@elaraai/east";
import { Plan, ScheduleEventRefType } from "@elaraai/e3-ui/internal";
import { settled } from "./settle";

/** A box's edges, in client px. */
export interface Edges { top: number; bottom: number; left: number; right: number }

/** Whether two lengths — two edges, two sizes — are one, to the half pixel a browser lays out by. */
export const same = (a: number, b: number): boolean => Math.abs(a - b) <= 0.5;

/** The Plan's examples file in the catalog: e3-ui's (#1177), so under the e3
 *  section's `e3/` prefix — and drawn once the e3 the page runs has started. */
export const PLAN_EXAMPLES = "e3/plan/plan";

/** The examples file of the Plan of event kinds (#1191) in the catalog. */
export const PLAN_EVENT_EXAMPLES = "e3/plan/plan-events";

/** A row id's canonical text (#822), printed by East as the canvas prints it. */
export const printId = printFor(Plan.Types.RowId);

/** An event's reference as the canvas prints it: its kind's slot and its key. */
const printEventRef = printFor(ScheduleEventRefType);

/**
 * The key the canvas draws a link kind's link under (`data-link-key`, #1541): its link kind's slot and its row's key,
 * printed by East as a reference is.
 */
export const linkKey = (kind: string, key: string): string => printEventRef({ kind, key });

/** An entry row's id text — the series that made it and the path of keys to it. */
export const rowId = (series: string, ...path: string[]): string =>
    printId(variant("entry", { series, path }) as Parameters<typeof printId>[0]);

/** A row's element. `data-plan-row` holds the row's id as its canonical text
 *  (#822) — printed by East, so the selector is the id the example builds. */
export const rowSel = (series: string, ...path: string[]): string =>
    `[data-plan-row=${JSON.stringify(rowId(series, ...path))}]`;

/** A row as the Plan draws it at its width: its row on the canvas, or below
 *  480px of container its card in the narrow layout (`data-plan-card`, the
 *  same id). */
export const drawnSel = (series: string, ...path: string[]): string => {
    const id = JSON.stringify(rowId(series, ...path));
    return `:is([data-plan-row=${id}], [data-plan-card=${id}])`;
};

/**
 * Clicks one of a row's controls, as a viewer does (#1749): a row draws its controls over its line's value slot while
 * it is hovered, focused or selected, so the pointer goes onto its gutter first, which shows them.
 *
 * @param row - The row
 * @param kind - Which control: its links focus, or its expand
 */
export async function clickRowControl(row: Locator, kind: "links" | "expand"): Promise<void> {
    await row.locator("[role='rowheader']").hover();
    await row.locator(`[data-plan-control="${kind}"]`).click();
}

/** Open one example's page and return its entry (the virtualized doc row
 *  holding its anchor and its live canvas) — a Plan example unless another
 *  examples file is named, in the light theme unless another is named. */
export async function openExample(page: Page, name: string, file = PLAN_EXAMPLES, theme: "light" | "dark" = "light"): Promise<Locator> {
    await page.goto(`/?theme=${theme}#${file}/${name}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${file}/${name}"]`) });
    await entry.scrollIntoViewIfNeeded();
    await expect(entry.locator("[data-plan-body]").first()).toBeVisible({ timeout: 20_000 });
    // Charts and collections measure their containers before they settle.
    await settled(page);
    return entry;
}

/**
 * Presses one of a Plan's periods (#1740), in whichever form its toolbar draws its resolution at this width: the
 * segment, the menu the segment folds into, or the View every control folds into. A period pressed sets its range in
 * whole periods from the one holding the window's start — the columns the plot holds at the preset's width, a week of
 * days at the least where they hold a column's floor, and no further than the dates the Plan knows anything of — so an
 * example whose stated window opens coarser than a check reads is one press from the period it reads.
 *
 * @param page - The page
 * @param entry - The example's entry
 * @param period - The period, as its control writes it: `DAY`, `WEEK`, …
 */
export async function pressPeriod(page: Page, entry: Locator, period: string): Promise<void> {
    const strip = entry.locator('[data-plan-seg="resolution"]');
    const menu = entry.locator('[data-plan-segmenu="resolution"]');
    if (await strip.isVisible()) await strip.getByRole("radio", { name: period, exact: true }).click();
    else if (await menu.isVisible()) {
        await menu.click();
        await page.getByRole("menuitem", { name: period, exact: true }).click();
    } else {
        await entry.getByRole("button", { name: "View", exact: true }).click();
        await page.getByRole("dialog").getByRole("radio", { name: period, exact: true }).click();
        await page.keyboard.press("Escape");
    }
    await settled(page);
}

/**
 * Picks a day in a Plan's date navigator (#1740), as a viewer does: its popover opened, Days chosen, the day's month
 * browsed to, then the day — so the window starts at the column holding it, as many columns long as it was. A date
 * picked is held to nothing, where the arrows, the `[` and `]` keys and a two-finger pan stop at the ends of the dates
 * the Plan knows anything of: how a check moves a Plan's dates past its records', and — a window moved reads the period
 * again — has its columns' period read for the plot as it then is.
 *
 * @param page - The page
 * @param entry - The example's entry
 * @param date - The day, at midnight UTC
 */
export async function pickDate(page: Page, entry: Locator, date: Date): Promise<void> {
    const navigator = entry.locator("[data-frame-slot='toolbar'] [data-time-navigation='plan']").first();
    // The popover opens on the month the window starts in.
    const from = new Date(Number(await navigator.getAttribute("data-time-anchor")));
    await navigator.locator("[data-time-trigger]").click();
    // The open popover's: a closed one's content may stay in the page while it leaves.
    const picker = page.locator("[role=dialog][data-state=open] [data-time-picker='plan']");
    await picker.getByRole("radio", { name: "Days", exact: true }).click();
    const months = (date.getUTCFullYear() - from.getUTCFullYear()) * 12 + date.getUTCMonth() - from.getUTCMonth();
    for (let step = 0; step < Math.abs(months); step++) {
        await picker.getByRole("button", { name: months > 0 ? "Next month" : "Previous month", exact: true }).click();
    }
    await picker.locator(`[data-time-day="${date.getTime()}"]`).click();
    await expect(navigator.locator("[data-time-trigger]")).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("[role=dialog][data-state=open]")).toHaveCount(0);
    await settled(page);
}

/** The box a Plan's frame fills: its wrapper's host, which the page lays out (the wrapper itself does not). */
export const planBox = (entry: Locator): Locator => entry.locator("[data-plan-frame]").first().locator("xpath=..");

/** Sets a box's width, and waits for the page to be at rest. */
export async function sizeBox(page: Page, box: Locator, width: number): Promise<void> {
    await box.evaluate((el, w) => { (el as HTMLElement).style.width = `${w}px`; }, width);
    await settled(page);
}

/**
 * Sets the width of the Plan's builder frame itself — a 294px frame is what a
 * 360px phone leaves it — through its box (`planBox`), which holds the frame
 * inside what it pads it with, and waits for the page to be at rest.
 */
export async function sizePlanFrame(page: Page, entry: Locator, width: number): Promise<void> {
    await planBox(entry).evaluate((box, w) => {
        const frame = box.querySelector("[data-builder-frame]")!;
        const around = box.getBoundingClientRect().width - frame.getBoundingClientRect().width;
        (box as HTMLElement).style.width = `${w + around}px`;
    }, width);
    await settled(page);
}

/**
 * Sizes a Plan's frame so each of its `buckets` is `pitch` px across on its buckets rows (#1735) — the rows the body
 * scrolls, where a pinned row's plot may be a scroll bar wider: the plot widens as the frame does, so the frame takes
 * the difference — again, should a pane move with it — until the plot is the buckets' pitch over.
 */
export async function sizeBuckets(page: Page, entry: Locator, pitch: number, buckets: number): Promise<void> {
    const widths = () => entry.evaluate((root) => ({
        frame: root.querySelector("[data-builder-frame]")!.getBoundingClientRect().width,
        plot: root.querySelector("[data-plan-row][data-plan-kind='buckets'] [data-plan-plot]")!.getBoundingClientRect().width,
    }));
    for (let i = 0; i < 3; i++) {
        const { frame, plot } = await widths();
        if (plot === pitch * buckets) return;
        await sizePlanFrame(page, entry, frame + pitch * buckets - plot);
    }
    expect((await widths()).plot, `the plot at ${pitch}px a bucket`).toBe(pitch * buckets);
}

/**
 * Leaves an example's page for another e3 page and comes back to it, in the
 * same page — its e3 kept in memory — so the Plan mounts afresh over what its
 * records hold.
 *
 * @returns The example's entry, drawn and at rest
 */
export async function remount(page: Page, name: string, file: string): Promise<Locator> {
    const away = `${PLAN_EXAMPLES}/planTargetState`;
    await page.evaluate((h) => { location.hash = `#${h}`; }, away);
    await expect(page.locator("[data-index]", { has: page.locator(`a[href="#${away}"]`) }).locator("[data-plan-body]").first()).toBeVisible({ timeout: 20_000 });
    const hash = `${file}/${name}`;
    await page.evaluate((h) => { location.hash = `#${h}`; }, hash);
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${hash}"]`) });
    await entry.scrollIntoViewIfNeeded();
    await expect(entry.locator("[data-plan-body]").first()).toBeVisible({ timeout: 20_000 });
    await settled(page);
    return entry;
}

/** The rail of the Plan's one `Slice.bindRecords` (#1344): every step of it folds before any of the Plan's own — but the level stepper's whole form, which folds first of all — its summary first among them. */
const RAIL = ["record-slices"];

/**
 * What is wrong with a Plan's toolbar as its box narrows through `widths`,
 * widest first — each a line saying what, at which width: at every width one
 * 44px row, every item inside the band, nothing scrolled and nothing past the
 * row's edge; each item at the form the ladder's first folds put it; the
 * level stepper's whole form first of all where the Plan has one — its
 * parents nesting two levels deep — then the rail's steps, and the history
 * item's last; and never fewer folds at a narrower frame holding the same
 * items (the narrow layout drops the grain).
 */
export async function toolbarLadderFaults(page: Page, entry: Locator, widths: readonly number[]): Promise<string[]> {
    const box = planBox(entry);
    const toolbar = entry.locator("[data-builder-frame] > [data-frame-slot='toolbar'] [data-toolbar]");
    const bad: string[] = [];
    let last: { keys: string; folds: number } | undefined;
    for (const width of widths) {
        await sizeBox(page, box, width);
        const at = await toolbar.evaluate((row) => {
            const band = row.closest("[data-frame-slot='toolbar']")!.getBoundingClientRect();
            const items = [...row.children].map((el) => el.getBoundingClientRect());
            return {
                state: row.getAttribute("data-toolbar-state") ?? "",
                ladder: row.getAttribute("data-toolbar-ladder") ?? "",
                folds: Number(row.getAttribute("data-toolbar-folds")),
                band: Math.round(band.height),
                inBand: items.every((b) => b.top >= band.top - 0.5 && b.bottom <= band.bottom + 0.5),
                scrolls: row.scrollWidth > row.clientWidth + 0.5,
                fits: items.every((b) => b.right <= row.getBoundingClientRect().right + 0.5),
            };
        });
        if (at.band !== 44 || !at.inBand || at.scrolls || !at.fits) {
            bad.push(`at ${width}px: band ${at.band}px, ${at.inBand ? "" : "an item out of the band, "}${at.scrolls ? "scrolled, " : ""}${at.fits ? "" : "past the row's edge"} — ${at.state}`);
        }
        const items = at.state.split(";").filter((p) => p !== "").map((p) => {
            const [key, of] = p.split("=");
            const [form, forms] = of!.split("/").map(Number);
            return { key: key!, form: form!, forms: forms! };
        });
        const state = new Map(items.map(({ key, form }) => [key, form] as const));
        const ladder = at.ladder.split(" ").filter((s) => s !== "").map((s) => s.split(">")[0]!);
        // What it folded is its ladder's first steps, each item at the form they put it.
        for (const [key, form] of state) {
            const want = ladder.slice(0, at.folds).filter((k) => k === key).length;
            if (form !== want) bad.push(`at ${width}px: ${key} at form ${form}, where the ladder's first ${at.folds} steps put it at ${want}`);
        }
        // The level stepper's whole form first of all — the fold control with a form more than the toggle's: whole, its
        // two buttons, the toggle's icon, and in the date navigator's View where there is one; then the rail's steps;
        // the history's last.
        const stepped = items.some(({ key, forms }) => key === "groups" && forms === (state.has("time-navigation") ? 4 : 3));
        if (stepped && ladder[0] !== "groups") bad.push(`at ${width}px: the level stepper's whole form is not the first to fold — ${at.ladder}`);
        const after = stepped ? ladder.slice(1) : ladder;
        const firstOwn = after.findIndex((k) => !RAIL.includes(k));
        if (firstOwn >= 0 && after.slice(firstOwn).some((k) => RAIL.includes(k))) bad.push(`at ${width}px: a rail step after the Plan's own — ${at.ladder}`);
        if (ladder.includes("history") && ladder[ladder.length - 1] !== "history") bad.push(`at ${width}px: the history item folds before the last step — ${at.ladder}`);
        // Never less folded at a narrower frame with the same items (the narrow layout drops the grain).
        const keys = [...state.keys()].join(",");
        if (last !== undefined && last.keys === keys && at.folds < last.folds) bad.push(`at ${width}px: ${at.folds} folds, fewer than the wider frame's ${last.folds}`);
        last = { keys, folds: at.folds };
    }
    return bad;
}
