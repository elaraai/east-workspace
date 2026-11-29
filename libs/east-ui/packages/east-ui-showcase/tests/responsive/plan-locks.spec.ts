/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A locked event on the Plan, and a card that makes one (#1541, U9, U1),
 * measured in a real browser.
 *
 * - The print works (`planPrintWorks`) lock a job under way. Locked elements
 *   draw no padlock glyph on the canvas (the inspector banner still states the
 *   lock, and hover shows the locked tooltip).
 * - A locked bar is not picked up: it wears a default cursor (not grab) and
 *   has no end handles, even with the pointer over it, where a job beside it
 *   draws both there (#1780); dragged a column on — a week, the period the
 *   works' four weeks draw at this width (#1740) — it stays where it is, and
 *   nothing is drafted.
 * - Each other way an event draws (`planLocks`) marks itself locked too — a
 *   chip, a tile and a mark — with `, locked` in its accessible name, default
 *   cursor, and no canvas padlock icon.
 * - The smallest builder (`planEvents`): an order's card, dropped on a press,
 *   makes a job there on the day under the pointer, as a template does, the
 *   ghost saying what lands where.
 *
 * Nothing here compares pixels: every box is the browser's own. A canvas
 * draws its rows at the desktop width alone (a phone's are cards), so every
 * test is `@desktop`.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test plan-locks --project desktop`.
 */

import { expect, type Locator } from "playwright/test";
import { test } from "./kept-page";
import { PLAN_EVENT_EXAMPLES, openExample, rowSel, same, type Edges } from "./plan-page";
import { PRESS_A1, boxOf, dayOf, libraryOf, openCards, openPrintWorks, pickUp, printWorksBars } from "./plan-builder-page";
import { settled } from "./settle";

/** One bar, as the browser lays it out. */
interface Bar {
    /** Its accessible name. */
    name: string;
    locked: boolean;
    /** Its canvas lock glyph, if any. */
    lock: Edges | null;
    cursor: string;
    /** How many end handles it has. */
    ends: number;
}

/** The bars the canvas draws, each with its cursor, end handles and any canvas lock glyph. */
async function barsOf(entry: Locator): Promise<Bar[]> {
    return entry.locator("[data-plan-body]").first().evaluate((body) => {
        const edges = (el: Element) => {
            const box = el.getBoundingClientRect();
            return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
        };
        const drawn = (el: Element | null): el is Element => el !== null && el.getBoundingClientRect().width > 0;
        return [...body.querySelectorAll<HTMLElement>('[role="gridcell"] [data-run]')].map((bar) => {
            const style = getComputedStyle(bar);
            const lock = bar.querySelector("[data-plan-lock]");
            return {
                name: bar.getAttribute("aria-label") ?? "",
                locked: bar.hasAttribute("data-locked"),
                lock: drawn(lock) ? edges(lock) : null,
                cursor: style.cursor,
                ends: bar.querySelectorAll("[data-plan-edge]").length,
            };
        });
    });
}

/** The least width the canvas draws a chip at (the theme's `--plan-chip-min-w`). */
const CHIP_MIN = 22;

/** One chip, tile or mark, as the browser lays it out, with its cursor and any canvas lock glyph. */
interface Locked {
    /** The attribute its draw carries: `data-chip`, `data-event` or `data-mark`. */
    draw: string;
    name: string;
    locked: boolean;
    box: Edges;
    cursor: string;
    lock: Edges | null;
}

/** The chips, tiles and marks the canvas draws. */
async function lockedOf(entry: Locator): Promise<Locked[]> {
    return entry.locator("[data-plan-body]").first().evaluate((body) => {
        const edges = (el: Element) => {
            const box = el.getBoundingClientRect();
            return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
        };
        const drawn = (el: Element | null): el is Element => el !== null && el.getBoundingClientRect().width > 0;
        const read = (draw: string, el: HTMLElement, lock: Element | null) => {
            const style = getComputedStyle(el);
            return {
                draw, name: el.getAttribute("aria-label") ?? "", locked: el.hasAttribute("data-locked"),
                box: edges(el), cursor: style.cursor, lock: drawn(lock) ? edges(lock) : null,
            };
        };
        const cells = '[role="gridcell"]';
        return [
            ...[...body.querySelectorAll<HTMLElement>(`${cells} [data-chip]`)].map((chip) =>
                read("data-chip", chip, chip.querySelector("[data-plan-lock]"))),
            // A tile its cell folds into a count is not drawn.
            ...[...body.querySelectorAll<HTMLElement>(`${cells} [data-event]:not([data-folded])`)].map((tile) =>
                read("data-event", tile, tile.querySelector("[data-plan-lock]"))),
            ...[...body.querySelectorAll<HTMLElement>(`${cells} [role="button"][data-mark]`)].map((mark) =>
                read("data-mark", mark, mark.parentElement!.querySelector("[data-plan-lock]"))),
        ];
    });
}

test.describe("A locked event on the Plan, and a card that makes one (#1541)", () => {
    test("planLocks: a locked chip, tile and mark say so in their name with a default cursor and draw no canvas padlock icon @desktop", async ({ page }) => {
        const entry = await openExample(page, "planLocks", PLAN_EVENT_EXAMPLES);
        // Each kind's events land as its record is read, the deliveries' last: each way of drawing holds one locked and
        // one not before anything is measured — a check of none is no check.
        const sorts = async () => {
            const all = await lockedOf(entry);
            return ["data-chip", "data-event", "data-mark"].map((draw) => {
                const of = all.filter((one) => one.draw === draw);
                return [draw, of.some((one) => one.locked), of.some((one) => !one.locked)];
            });
        };
        await expect.poll(sorts, { timeout: 20_000 }).toEqual([["data-chip", true, true], ["data-event", true, true], ["data-mark", true, true]]);
        await settled(page);
        const all = await lockedOf(entry);
        const bad: string[] = [];
        for (const one of all) {
            const what = `${one.draw} ${one.name}`;
            if (one.lock !== null) bad.push(`${what}: draws a canvas lock icon`);
            if (!one.locked) {
                if (/, locked$/.test(one.name)) bad.push(`${what}: is named locked`);
                continue;
            }
            if (!/, locked$/.test(one.name)) bad.push(`${what}: its name does not say it is locked`);
            if (one.cursor !== "default") bad.push(`${what}: cursor is ${one.cursor}, not default`);
            if (one.draw === "data-chip" && one.box.right - one.box.left < CHIP_MIN - 0.5) bad.push(`${what}: ${one.box.right - one.box.left}px wide, under the least a chip is drawn at`);
        }
        expect(bad).toEqual([]);
        // An eight-hour shift on a day's axis is narrower than a chip is drawn: a locked chip stands at the least width.
        const least = all.filter((one) => one.draw === "data-chip" && one.locked && same(one.box.right - one.box.left, CHIP_MIN));
        expect(least.length, "a locked chip at the least width a chip is drawn at").toBeGreaterThan(0);
    });

    test("planLocks: a press dragged off a locked shift or a locked tile selects none of the canvas's words — no drag takes it, and no text selection starts on it (#1680's review) @desktop", async ({ page }) => {
        const entry = await openExample(page, "planLocks", PLAN_EVENT_EXAMPLES);
        const lockedTo = async (draw: string) => (await lockedOf(entry)).find((one) => one.locked && one.draw === draw);
        await expect.poll(async () => (await lockedTo("data-chip")) !== undefined && (await lockedTo("data-event")) !== undefined, { timeout: 20_000 }).toBe(true);
        await settled(page);
        for (const draw of ["data-chip", "data-event"]) {
            const one = (await lockedTo(draw))!;
            const [x, y] = [(one.box.left + one.box.right) / 2, (one.box.top + one.box.bottom) / 2];
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + 160, y + 80, { steps: 12 });
            const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
            await page.mouse.up();
            await page.evaluate(() => window.getSelection()?.removeAllRanges());
            expect(selected, `${draw} ${one.name}`).toBe("");
        }
    });


    test("planPrintWorks: a job under way is locked with default cursor, no end handles and no canvas padlock icon @desktop", async ({ page }) => {
        const entry = await openExample(page, "planPrintWorks", PLAN_EVENT_EXAMPLES);
        const bars = await barsOf(entry);
        // The works lock a job under way, and what stands in view holds jobs of both sorts: a check of none is no check.
        expect([bars.some((bar) => bar.locked), bars.some((bar) => !bar.locked)]).toEqual([true, true]);
        const bad: string[] = [];
        for (const bar of bars) {
            if (bar.lock !== null) bad.push(`${bar.name}: draws a canvas lock icon`);
            if (!bar.locked) {
                if (/, locked$/.test(bar.name)) bad.push(`${bar.name}: is named locked`);
                continue;
            }
            if (!/, locked$/.test(bar.name)) bad.push(`${bar.name}: its name does not say it is locked`);
            if (bar.cursor !== "default" || bar.ends !== 0) bad.push(`${bar.name}: a ${bar.cursor} cursor and ${bar.ends} end handles — it is picked up by neither`);
        }
        expect(bad).toEqual([]);
        // A bar's ends are drawn while it is in hand (#1780): with the pointer over it, the job under way draws none, and
        // the course handbook beside it, not locked, both.
        for (const [title, ends] of [["Event posters", 0], ["Course handbook", 2]] as const) {
            const bar = printWorksBars(entry, "a1", title);
            await bar.hover();
            await expect(bar.locator("[data-plan-edge]"), `${title}'s end handles, the pointer over it`).toHaveCount(ends);
        }
    });

    test("planPrintWorks: a locked job dragged a week on stays where it is, and nothing is drafted; the job beside it moves @desktop", async ({ page }) => {
        const entry = await openPrintWorks(page, "pinned");
        // Its library closed, so main takes the pointer where its bars are.
        await entry.locator("[data-builder-frame]").first().getByRole("button", { name: "Collapse Library" }).click();
        await expect(libraryOf(entry)).toHaveAttribute("data-collapsed", "");
        await settled(page);
        const plot = entry.locator(`${PRESS_A1} [data-plan-plot]`);
        // The works' four weeks, a week a column.
        const week = (await boxOf(plot)).width / 4;
        // The event posters are under way.
        const posters = printWorksBars(entry, "a1", "Event posters");
        await expect(posters).toHaveAttribute("data-locked", "");
        const stood = await boxOf(posters);
        await page.mouse.move(stood.x + stood.width / 2, stood.y + stood.height / 2);
        await page.mouse.down();
        await page.mouse.move(stood.x + stood.width / 2 + week, stood.y + stood.height / 2, { steps: 8 });
        // No drag began: no ghost, and no landing lit.
        await expect(page.locator("[data-drag-caption]")).toHaveCount(0);
        await page.mouse.up();
        await settled(page);
        expect((await boxOf(posters)).x).toBe(stood.x);
        await expect(posters).not.toHaveAttribute("data-draft", /.*/);
        await expect(entry.locator('[data-plan-count="pending"]')).toHaveText("0 pending");
        // The course handbook, confirmed and not locked, carried a week on, moves.
        const handbook = printWorksBars(entry, "a1", "Course handbook");
        const from = await boxOf(handbook);
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(from.x + from.width / 2 + week, from.y + from.height / 2, { steps: 8 });
        await expect(page.locator("[data-drag-caption]")).toHaveText("Course handbook · Press A1 · Mon, Oct 26, 2026 · 06:00");
        await page.mouse.up();
        await expect(handbook).toHaveAttribute("data-draft", "");
        await expect(entry.locator('[data-plan-count="pending"]')).toHaveText("1 pending");
    });

    test("planEvents: an order's card dropped on a press makes a job there on the day under the pointer, as a template does — the ghost saying what lands where, the job selected and drafted @desktop", async ({ page }) => {
        const entry = await openPrintWorks(page, "pinned", "light", "planEvents");
        const pane = libraryOf(entry);
        await pane.getByRole("tab", { name: /^Orders/ }).click();
        await settled(page);
        const card = openCards(pane).filter({ hasText: "Season programme" });
        await expect(card).toHaveAttribute("data-draggable", "");
        await pickUp(page, card);
        await expect(card).toHaveAttribute("data-dragging", "");
        // Press A1, a row of the presses' record; Monday 12 October, the second week's first day.
        const press = rowSel("presses", "a1");
        const plot = entry.locator(`${press} [data-plan-plot]`);
        const on = await dayOf(plot, 7);
        await page.mouse.move(on.x, on.y, { steps: 8 });
        await expect(plot).toHaveAttribute("data-drop-active", "");
        await expect(page.locator("[data-drag-caption]")).toHaveText("Season programme · Press A1 · Mon, Oct 12, 2026");
        await expect(page.locator("[data-drag-caption]")).not.toHaveAttribute("data-refused", /.*/);
        await page.mouse.up();
        // 48,000 sheets at 8,000 an hour: six hours from the day's start.
        const made = entry.locator(`${press} [data-run]`, { hasText: "Season programme" });
        await expect(made).toHaveCount(1);
        await expect(made).toHaveAttribute("aria-label", /^Season programme, Oct 12, 2026 – Oct 12, 2026, 06:00/);
        await expect(made).toHaveAttribute("aria-pressed", "true");
        await expect(made).toHaveAttribute("data-draft", "");
        // Where it landed: its bar starts at the day's start, inside the day the pointer was on.
        const [bar, cell] = [await boxOf(made), await boxOf(plot)];
        const dayStart = cell.x + (7 / 28) * cell.width;
        expect(Math.abs(bar.x - dayStart)).toBeLessThanOrEqual(1);
    });
});
