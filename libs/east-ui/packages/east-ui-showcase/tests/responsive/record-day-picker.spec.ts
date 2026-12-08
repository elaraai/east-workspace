/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Record's day picker (east-workspace#1844, A5) on the in-page e3, the
 * page's clock held at noon on the day the examples open on, so that day is the
 * viewer's today.
 *
 * At a desktop's width: the navigator after the title, its arrows 4 from its
 * trigger and 28 tall; away from today the trigger in what a set filter wears —
 * the brand's tint, an inset 1px brand edge, its words a step darker — its
 * arrows where they stood; with drafts at a day not shown, the pending dot 6
 * after the label, the footer's line saying where they are with a way there,
 * and the Days panel — 320 wide, 10 under the trigger, its days alone — marking
 * that day under its number, its legend saying what the mark is. Across the
 * frame's widths the day folds by the toolbar's ladder — the count and Add and
 * Delete first, then its short label, then its icon alone, its arrows in the
 * popover's foot — never leaving the row and named with its day in every form,
 * while the footer's rail stays one line.
 *
 * On a phone: the icon in the first row before Filters and Add, its panel a view
 * over the whole frame, every target 44 and every day 44 tall, and drafts at
 * another day the band the frame lays over main's foot, its link a 44 target.
 *
 * It holds the clock, so it takes a page of its own: Playwright's `test`, not
 * `./kept-page`.
 */

import { expect, test, type Locator, type Page } from "playwright/test";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { animationsOver, escapeLayer, settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
import { token } from "./tokens";

/** The desktop example: a day of planned hours, its rows the crew, with no rail. */
const ROUTE = "e3/record/record-day/recordDayPicker";
/** The phone example: the same in a box a phone's width, with its rail and Add. */
const PHONE_ROUTE = "e3/record/record-day/recordDayPickerMobile";
/** What the builder's root is, in its entry. */
const ROOT = "[data-builder-frame]";
/** Noon on Monday 30 Nov 2026, the day the examples open on: the viewer's today. */
const NOW = new Date("2026-11-30T12:00:00Z");
const DAY = 86_400_000;
/** How far a popover opened in a builder's frame keeps from the frame's sides while it fits between them (#1393, east-ui-components' `POPOVER_OVERFLOW`). */
const POPOVER_OVERFLOW = 8;
/** The trigger's name on today, on the day after, and there with drafts at today. */
const TODAY_NAME = "Choose date, Mon, Nov 30, 2026";
const AWAY_NAME = "Choose date, Tue, Dec 1, 2026";
const PENDING_NAME = `${AWAY_NAME}, Unsaved changes at days not shown`;
/** The phone's first row, in order. */
const PHONE_ROW = ["record-title", "record-summary", "record-day", "record-slices", "record-actions"];

/** A box as the page lays it out. */
interface Rect {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
    readonly width: number;
    readonly height: number;
}

/** The gap between two boxes side by side, to the half pixel the page rounds to. */
const gap = (left: Rect, right: Rect) => Math.round((right.left - left.right) * 2) / 2 + 0;

/** Whether two edges stand at one place, to the half pixel. */
const near = (a: number, b: number) => Math.abs(a - b) <= 0.5;

/**
 * Opens an example on the day it opens on.
 *
 * @param page - The page
 * @param route - The example's route
 * @param theme - The theme to load the page in
 * @returns Its entry, its frame, its toolbar's row, its day picker and the picker's trigger
 */
async function openRecord(page: Page, route: string, theme: "light" | "dark") {
    await page.clock.setFixedTime(NOW);
    const entry = await visitBuilder(page, route, ROOT, theme);
    const frame = entry.locator(ROOT).first();
    const nav = frame.locator('[data-frame-slot="toolbar"] [data-time-navigation="record"]');
    return {
        entry,
        frame,
        row: frame.locator('[data-frame-slot="toolbar"] [data-toolbar]').first(),
        nav,
        trigger: nav.locator("[data-time-trigger]"),
    };
}

/**
 * A change at the day shown: the first crew member's planned hours on the first machine, typed into the grid.
 *
 * @param page - The page
 * @param frame - The Record's frame, a desktop's
 */
async function draftAtShownDay(page: Page, frame: Locator): Promise<void> {
    await frame.locator('[data-record] [data-slot="row"][data-row-id="C-001"] [data-slot="cell"][data-key="planned:M-10"]').click();
    await page.keyboard.type("9");
    await page.keyboard.press("Enter");
    await settled(page);
}

/**
 * Steps the day by the toolbar's arrow, and waits for the day it steps to and for the trigger's look to have turned —
 * the tint and the edge come in by a transition.
 *
 * @param page - The page
 * @param nav - The day picker
 * @param name - The arrow
 */
async function stepDay(page: Page, nav: Locator, name: "Previous day" | "Next day"): Promise<void> {
    const before = Number(await nav.getAttribute("data-time-anchor"));
    await nav.getByRole("button", { name, exact: true }).click();
    await expect(nav).toHaveAttribute("data-time-anchor", String(before + (name === "Next day" ? DAY : -DAY)));
    await settled(page);
    await animationsOver(nav);
}

/**
 * The day picker as the page draws it: its arrows, its trigger and the trigger's parts, each one's box — `null` where it
 * does not draw — its trigger's words, name, look and pending dot.
 *
 * @param nav - The day picker
 * @returns What it measures
 */
function navAt(nav: Locator) {
    return nav.evaluate((root) => {
        const rect = (el: Element | null) => {
            if (el === null) return null;
            const b = el.getBoundingClientRect();
            return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
        };
        const trigger = root.querySelector("[data-time-trigger]")!;
        const label = trigger.querySelector("[data-time-label]");
        const pending = trigger.querySelector("[data-time-pending]");
        const style = getComputedStyle(trigger);
        return {
            prev: rect(root.querySelector(':scope > button[aria-label="Previous day"]')),
            next: rect(root.querySelector(':scope > button[aria-label="Next day"]')),
            trigger: rect(trigger)!,
            label: rect(label),
            pending: rect(pending),
            caret: rect(trigger.querySelector("svg:not([data-time-icon])")),
            icon: rect(trigger.querySelector("svg[data-time-icon]")),
            words: label?.textContent ?? null,
            name: trigger.getAttribute("aria-label"),
            away: trigger.hasAttribute("data-away"),
            look: { bg: style.backgroundColor, edge: style.boxShadow, ink: style.color },
            dot: pending === null ? null : { bg: getComputedStyle(pending).backgroundColor, radius: getComputedStyle(pending).borderTopLeftRadius },
        };
    });
}

/**
 * The toolbar's row: the items it shows, in the order it draws them — left to right, whatever order they stand in the
 * page — those that start its end, its edges, and how far its content runs past them.
 *
 * @param row - The row
 * @returns What it measures
 */
function rowAt(row: Locator) {
    return row.evaluate((el) => {
        const b = el.getBoundingClientRect();
        const items = [...el.children].filter((item) => item.hasAttribute("data-toolbar-item"));
        return {
            items: items.filter((item) => item.getBoundingClientRect().width > 0)
                .sort((one, other) => one.getBoundingClientRect().left - other.getBoundingClientRect().left)
                .map((item) => item.getAttribute("data-toolbar-item")),
            ends: items.filter((item) => item.hasAttribute("data-toolbar-end")).map((item) => item.getAttribute("data-toolbar-item")),
            left: b.left,
            right: b.right,
            overflow: el.scrollWidth - el.clientWidth,
        };
    });
}

/**
 * Each toolbar item's form, by its key, as the row's ladder stands (`data-toolbar-state`).
 *
 * @param row - The row
 * @returns Each item's form index
 */
async function foldOf(row: Locator): Promise<Record<string, number>> {
    const state = (await row.getAttribute("data-toolbar-state")) ?? "";
    return Object.fromEntries(state.split(";").filter((part) => part !== "").map((part) => {
        const [key = "", form = ""] = part.split("=");
        return [key, Number(form.split("/")[0])];
    }));
}

/**
 * The footer's rail, read as `builder-footer-line.spec.ts` reads one: whether it wraps, its height and edges, how far
 * its content runs past it, and — among its items and the loading line's parts its form shows — each past its content
 * box or cut inside its words, and each the fit weighs at a width of its own that the layout could shrink; the line's
 * kind and form. A part cut inside its words is one that clips what it holds: on a touch screen the link's 44px halo
 * reaches past its box, and past the line's, which clip nothing — a part that does not clip is held by its edges.
 *
 * @param rail - The rail
 * @returns What it measures
 */
function railAt(rail: Locator) {
    return rail.evaluate((el) => {
        const css = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        const start = box.left + Number.parseFloat(css.paddingLeft) - 0.5;
        const end = box.right - Number.parseFloat(css.paddingRight) + 0.5;
        const words = (item: Element) => (item.textContent ?? "").trim();
        const line = el.querySelector(":scope > [data-footer-line]");
        // What it shows: its items in the flow with a width, and the parts of the line its form shows.
        const items = [...el.children].filter((item) => !item.hasAttribute("data-footer-cut") && !item.hasAttribute("data-idle")
            && item.getBoundingClientRect().width > 0);
        const parts = line === null ? [] : [...line.querySelectorAll(":scope > [data-line-dot], :scope > [data-line-text], :scope > [data-line-short], :scope > [data-line-link]")]
            .filter((part) => part.getBoundingClientRect().width > 1);
        const shown = [...items, ...parts];
        return {
            wrap: css.flexWrap,
            height: box.height,
            left: box.left,
            right: box.right,
            bottom: box.bottom,
            overflow: el.scrollWidth - el.clientWidth,
            outside: shown.filter((item) => { const b = item.getBoundingClientRect(); return b.left < start || b.right > end; }).map(words),
            clipped: shown.filter((item) => getComputedStyle(item).overflowX !== "visible" && item.scrollWidth > item.clientWidth + 1).map(words),
            shrinking: [...el.children].filter((item) => {
                if (item.matches("[data-footer-unit], [data-footer-units], [data-footer-more], [data-footer-line], [data-footer-cut], [data-footer-slack]")) return false;
                const s = getComputedStyle(item);
                if (s.display === "none" || s.position === "absolute" || s.position === "fixed") return false;
                return Number.parseFloat(s.flexShrink) > 0 && (s.minWidth !== "auto" || s.overflowX !== "visible");
            }).map((item) => `${item.getAttribute("data-slot") ?? item.tagName.toLowerCase()} '${words(item)}'`),
            kind: line?.getAttribute("data-loading-line") ?? null,
            form: line?.getAttribute("data-form") ?? null,
        };
    });
}

/**
 * How far a part's content runs past its sides: the most any of it scrolls sideways — the part itself, or a box in it
 * that scrolls, as the popover's body does.
 *
 * @param part - The part
 * @returns The px it scrolls sideways at most
 */
function sideways(part: Locator) {
    return part.evaluate((el) => Math.max(...[el, ...el.querySelectorAll("*")]
        .filter((node) => node === el || ["auto", "scroll"].includes(getComputedStyle(node).overflowX))
        .map((node) => node.scrollWidth - node.clientWidth)));
}

/**
 * The Days panel as the page draws it: its box, its weekdays' words, its shortest day, each mark of a day holding drafts
 * — its cell, size, colour, height over the cell's foot and how far off the cell's middle — and its legend's words and
 * mark.
 *
 * @param popup - The panel
 * @returns What it measures
 */
function panelAt(popup: Locator) {
    return popup.evaluate((el) => {
        const half = (n: number) => Math.round(n * 2) / 2 + 0;
        const b = el.getBoundingClientRect();
        const days = [...el.querySelectorAll("[data-time-day]")];
        const grid = days[0]?.parentElement ?? null;
        const marks = [...el.querySelectorAll("[data-record-day-draft]")].map((mark) => {
            const cell = mark.closest("[data-time-day]")!;
            const m = mark.getBoundingClientRect();
            const c = cell.getBoundingClientRect();
            return {
                cell: cell.getAttribute("aria-label"), width: m.width, height: m.height, bg: getComputedStyle(mark).backgroundColor,
                foot: half(c.bottom - m.bottom), offCentre: half(m.left + m.width / 2 - (c.left + c.width / 2)),
            };
        });
        // The legend: the one part whose words are the legend's alone, its mark before them.
        const legend = [...el.querySelectorAll("*")].find((node) => node.children.length > 0 && (node.textContent ?? "").trim() === "unsaved changes");
        const dot = legend?.firstElementChild ?? null;
        const d = dot?.getBoundingClientRect();
        return {
            left: b.left,
            top: b.top,
            width: b.width,
            weekdays: grid === null ? [] : [...grid.children].filter((cell) => !cell.hasAttribute("data-time-day")).map((cell) => (cell as HTMLElement).innerText),
            dayHeight: Math.min(...days.map((day) => day.getBoundingClientRect().height)),
            marks,
            legend: legend === undefined || dot === null || d === undefined ? null
                : { words: (legend.textContent ?? "").trim(), width: d.width, height: d.height, bg: getComputedStyle(dot).backgroundColor },
        };
    });
}

/**
 * The buttons a part shows: each one's name, size, and which of the points 21px above, below, before and after its
 * middle a press would miss it at — a 44px target, by its box or by its halo, misses none. Each is brought to the
 * middle of the window first: a point outside the window hits nothing.
 *
 * @param part - The part
 * @returns Each button's name, size and misses, in order
 */
function targetsIn(part: Locator) {
    return part.evaluate((el) => [...el.querySelectorAll("button")].filter((b) => !b.hasAttribute("data-time-day") && b.getBoundingClientRect().width > 0).map((b) => {
        b.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        const q = b.getBoundingClientRect();
        const x = q.left + q.width / 2;
        const y = q.top + q.height / 2;
        const misses = ([["above", 0, -21], ["below", 0, 21], ["before", -21, 0], ["after", 21, 0]] as const)
            .filter(([, dx, dy]) => { const hit = document.elementFromPoint(x + dx, y + dy); return hit === null || !b.contains(hit); })
            .map(([side]) => side);
        return { name: b.getAttribute("aria-label") ?? (b.textContent ?? "").trim(), width: q.width, height: q.height, misses };
    }));
}

for (const theme of LAYOUT_THEMES) {
    test(`the day picker after the title: on today plain, away from it in a set filter's look, its arrows unmoved; with drafts at a day not shown, the pending dot, the footer's line and its way there, and the Days panel's mark and legend (#1844, A5) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 2160, height: 1080 });
        const { entry, frame, row, nav, trigger } = await openRecord(page, ROUTE, theme);
        await sizeBuilder(page, entry, ROOT, 1024);
        const t = {
            tint: await token(page, "brand-tint"),
            solid: await token(page, "brand-solid"),
            mark: await token(page, "brand-mark"),
            strong: await token(page, "fg-strong"),
            muted: await token(page, "fg-muted"),
        };

        // A5-3: after the title and its count, in its full form while the row has room.
        const placed = await rowAt(row);
        expect(placed.items.indexOf("record-day"), placed.items.join(" · ")).toBe(placed.items.indexOf("record-title") + 1);
        await expect(row).toHaveAttribute("data-toolbar-state", /(^|;)record-day=0\//);

        // A5 · 1: on today the navigator draws as the Plan's — ‹, the trigger, ›, each 28 tall, 4 apart — the trigger plain.
        const rest = await navAt(nav);
        expect([rest.words, rest.name, rest.away, rest.pending], "on today").toEqual(["Mon, Nov 30, 2026", TODAY_NAME, false, null]);
        expect([rest.prev?.height, rest.trigger.height, rest.next?.height], "28 tall").toEqual([28, 28, 28]);
        expect([gap(rest.prev!, rest.trigger), gap(rest.trigger, rest.next!)], "4 apart").toEqual([4, 4]);
        expect([rest.look.bg, rest.look.edge, rest.look.ink], "plain").toEqual(["rgba(0, 0, 0, 0)", "none", t.muted]);

        // A5 · 2, A5-5: on another day the trigger wears what a set filter wears — the tint, an inset 1px brand edge, its
        // words a step darker — and, the edge drawn inside it, its arrows stand where they stood.
        await stepDay(page, nav, "Next day");
        const away = await navAt(nav);
        expect([away.words, away.name, away.away], "away").toEqual(["Tue, Dec 1, 2026", AWAY_NAME, true]);
        expect([away.look.bg, away.look.edge, away.look.ink], "away's look").toEqual([t.tint, `${t.solid} 0px 0px 0px 1px inset`, t.strong]);
        expect([near(away.prev!.left, rest.prev!.left), near(away.next!.left, rest.next!.left), near(away.trigger.width, rest.trigger.width)], "the arrows unmoved")
            .toEqual([true, true, true]);

        // A5 · 5, A5-7: a change made on today stays a draft as the picker moves on. At the day it was made at nothing
        // says so; at another, the pending dot — 8, the brand's mark, 6 after the label and 6 before the caret — and the
        // trigger's name says it.
        await stepDay(page, nav, "Previous day");
        await draftAtShownDay(page, frame);
        await expect(trigger).toHaveAccessibleName(TODAY_NAME);
        await stepDay(page, nav, "Next day");
        await expect(trigger).toHaveAccessibleName(PENDING_NAME);
        const pending = await navAt(nav);
        expect([pending.pending?.width, pending.pending?.height, pending.dot?.bg, pending.dot?.radius], "the pending dot").toEqual([8, 8, t.mark, "9999px"]);
        expect([gap(pending.label!, pending.pending!), gap(pending.pending!, pending.caret!)], "6 after the label, 6 before the caret").toEqual([6, 6]);

        // A5-7, A5-8: the footer's line says where they are, with the way there, in its full text, its dot the brand's
        // and still — it reports, and loads nothing — and the rail one line, every word whole.
        const rail = frame.locator(":scope > [data-frame-slot='footer'] [data-slot='footer']");
        const line = rail.locator(":scope > [data-footer-line]");
        await expect(line).toHaveAttribute("data-loading-line", "drafts");
        await expect(line).toHaveAttribute("data-form", "full");
        await expect(line.locator("[data-line-text]")).toHaveText("1 unsaved at Mon, Nov 30, 2026, not shown");
        const link = line.locator("[data-line-link]");
        await expect(link).toHaveText("Go to Nov 30");
        await expect(link).toHaveAccessibleName("Go to Nov 30");
        expect(await line.locator("[data-line-dot]").evaluate((dot) => {
            const b = dot.getBoundingClientRect();
            return [b.width, b.height, getComputedStyle(dot).backgroundColor, getComputedStyle(dot, "::after").display];
        }), "the brand's dot, still").toEqual([8, 8, t.mark, "none"]);
        const wide = await railAt(rail);
        expect([wide.wrap, wide.overflow <= 1, wide.outside, wide.clipped, wide.shrinking], "the rail").toEqual(["nowrap", true, [], [], []]);

        // A5 · 3, A5-2, A5-7: the Days panel — 320 wide, centred 10 under the trigger, its days alone, Monday first, each
        // day 36 tall at least — marks the day holding the drafts, 4 over the cell's foot, and its legend says what the
        // mark is. The arrows are the row's.
        await trigger.click();
        const popup = page.getByRole("dialog");
        await expect(popup).toBeVisible();
        await animationsOver(popup);
        const under = (await trigger.boundingBox())!;
        const panel = await panelAt(popup);
        expect(panel.width, "320 wide").toBeCloseTo(320, 0);
        expect(Math.abs(panel.left + panel.width / 2 - (under.x + under.width / 2)), "centred under the trigger").toBeLessThanOrEqual(1);
        expect(panel.top - (under.y + under.height), "10 under the trigger").toBeCloseTo(10, 0);
        expect(await sideways(popup), "nothing past its sides").toBeLessThanOrEqual(1);
        await expect(popup.getByText("Choose date", { exact: true }).first()).toBeVisible();
        await expect(popup.getByRole("button", { name: "Choose month", exact: true })).toHaveText("December 2026");
        await expect(popup.getByRole("radio"), "no Choose by strip").toHaveCount(0);
        await expect(popup.getByRole("button", { name: "Next day", exact: true }), "the arrows the row's").toHaveCount(0);
        await expect(popup.getByRole("button", { name: "Today", exact: true })).toBeVisible();
        expect([panel.weekdays.length, panel.weekdays[0], panel.weekdays[6]], "Monday first").toEqual([7, "MON", "SUN"]);
        expect(panel.dayHeight, "a day 36 tall at least").toBeGreaterThanOrEqual(36);
        expect(panel.marks, "the day holding the drafts").toEqual([{ cell: "Mon, Nov 30, 2026", width: 4, height: 4, bg: t.solid, foot: 4, offCentre: 0 }]);
        expect(panel.legend, "the legend").toEqual({ words: "unsaved changes", width: 4, height: 4, bg: t.solid });
        await escapeLayer(page);
        await expect(page.locator("[role=dialog][data-state=open]")).toHaveCount(0);

        // A5-9: the line's link moves the picker to that day; with the drafts' day shown, the dot and the line go.
        await link.click();
        await expect(trigger).toHaveAccessibleName(TODAY_NAME);
        await settled(page);
        await expect(line).toHaveAttribute("data-idle", "");
        expect((await navAt(nav)).pending, "no pending dot").toBeNull();
    });

    test(`the day picker folds by the toolbar's ladder after the count and Add and Delete — its short label, then its icon alone with the arrows in the popover's foot — never leaving the row and named with its day in every form, the footer's rail one line (#1844, A5) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 2160, height: 1080 });
        const { entry, frame, row, nav, trigger } = await openRecord(page, ROUTE, theme);
        await sizeBuilder(page, entry, ROOT, 1440);
        // Drafts at today, the day after shown: the trigger at its widest, with its dot, and the footer's line in flight.
        await draftAtShownDay(page, frame);
        await stepDay(page, nav, "Next day");
        await expect(trigger).toHaveAccessibleName(PENDING_NAME);
        const rail = frame.locator(":scope > [data-frame-slot='footer'] [data-slot='footer']");
        const line = rail.locator(":scope > [data-footer-line]");
        let wider: Record<string, number> | undefined;
        let widest: number | undefined;
        let lineForm = 0;
        for (const width of [1440, 1024, 960, 768, 700, 660, 640, 620, 600, 580, 561]) {
            await sizeBuilder(page, entry, ROOT, width);
            const where = `at ${width}px`;
            if (width >= 1024) await expect(row, `${where}: the full form`).toHaveAttribute("data-toolbar-state", /(^|;)record-day=0\//);
            if (width === 561) await expect(row, `${where}: the icon alone`).toHaveAttribute("data-toolbar-state", /(^|;)record-day=2\//);
            const fold = await foldOf(row);
            const at = await rowAt(row);
            const n = await navAt(nav);
            // A5-3: after the title, whatever the row has folded, and never out of it.
            expect(at.items.indexOf("record-day"), `${where}: ${at.items.join(" · ")}`).toBe(at.items.indexOf("record-title") + 1);
            expect(n.trigger.left >= at.left - 0.5 && n.trigger.right <= at.right + 0.5, `${where}: the trigger in the row`).toBe(true);
            expect(at.overflow, `${where}: nothing past the row's end`).toBeLessThanOrEqual(1);
            // The ladder only folds as the frame narrows, and folds the count and Add and Delete (ranks 10, 11) before the
            // day gives up its label (12) or its arrows (14).
            if (wider !== undefined) for (const [key, form] of Object.entries(fold)) expect(form, `${where}: ${key} unfolded`).toBeGreaterThanOrEqual(wider[key] ?? 0);
            const form = fold["record-day"];
            if (form !== undefined && form >= 1) expect([fold["record-title"], fold["record-actions"]], `${where}: the count and Add and Delete folded first`).toEqual([1, 1]);
            // A5-4, A5-5: its name says the day, and the drafts, in every form; its label is the day's, or the navigator's
            // own short label; its icon alone carries the dot, its arrows gone from the row.
            expect(n.name, `${where}: its name`).toBe(PENDING_NAME);
            if (form === 0) expect([n.words, n.prev !== null, n.next !== null, n.icon], `${where}: its full form`).toEqual(["Tue, Dec 1, 2026", true, true, null]);
            else if (form === 1) expect([n.words, n.prev !== null, n.next !== null, n.icon], `${where}: its short label`).toEqual(["Dec 1", true, true, null]);
            else expect([n.words, n.prev, n.next, n.icon !== null, n.pending !== null], `${where}: its icon alone`).toEqual([null, null, null, true, true]);

            // A5-8: the footer's line in its full text, then its short form, then its dot and its link alone.
            const expected = width >= 960 ? "full" : width === 768 ? "short" : width <= 640 ? "dot" : undefined;
            if (expected !== undefined) await expect(line, `${where}: the line's form`).toHaveAttribute("data-form", expected);
            const r = await railAt(rail);
            const order = ["full", "short", "dot"].indexOf(r.form ?? "");
            expect(order, `${where}: the line's form ${r.form}, after ${["full", "short", "dot"][lineForm]}`).toBeGreaterThanOrEqual(lineForm);
            lineForm = order;
            widest ??= r.height;
            expect([r.wrap, r.height], `${where}: the rail one line`).toEqual(["nowrap", widest]);
            // Below 620 the Record's count and its stale note, which the rail keeps whole, leave the line not even the
            // room its dot and link take: the link runs into the rail's end padding, then past it — open with the design.
            if (width >= 620) {
                expect(r.overflow, where).toBeLessThanOrEqual(1);
                expect(r.outside, `${where}: past the rail's content box`).toEqual([]);
                expect(r.clipped, `${where}: cut inside its words`).toEqual([]);
                expect(r.shrinking, `${where}: weighed by the fit, yet shrunk by the layout`).toEqual([]);
            }
            wider = fold;
        }

        // A5 · 4: the icon alone opens the panel hanging from it, wherever the row stands with it open — centred under it as
        // far as the frame lets it, which keeps a popover 8 in from its sides (#1393) — and its foot holds the arrows the
        // row gave up: one steps the day and closes it, as a day chosen does.
        await trigger.click();
        const popup = page.getByRole("dialog");
        await expect(popup).toBeVisible();
        await animationsOver(popup);
        await settled(page);
        const under = (await trigger.boundingBox())!;
        const hung = (await popup.boundingBox())!;
        const box = (await frame.boundingBox())!;
        const centred = under.x + under.width / 2 - hung.width / 2;
        const held = Math.min(Math.max(centred, box.x + POPOVER_OVERFLOW), box.x + box.width - POPOVER_OVERFLOW - hung.width);
        expect(Math.abs(hung.x - held), "centred under the icon as far as the frame lets it").toBeLessThanOrEqual(1);
        expect(hung.x < under.x + under.width && hung.x + hung.width > under.x, "hanging from the icon").toBe(true);
        await expect(popup.getByRole("button", { name: "Previous day", exact: true })).toBeVisible();
        await expect(popup.getByRole("button", { name: "Today", exact: true })).toBeVisible();
        const before = Number(await nav.getAttribute("data-time-anchor"));
        await popup.getByRole("button", { name: "Next day", exact: true }).click();
        await expect(nav).toHaveAttribute("data-time-anchor", String(before + DAY));
        await expect(trigger).toHaveAttribute("aria-expanded", "false");
        await expect(page.locator("[role=dialog][data-state=open]")).toHaveCount(0);
        await settled(page);
        await trigger.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.getByRole("dialog").getByRole("button", { name: "Previous day", exact: true }).click();
        await expect(nav).toHaveAttribute("data-time-anchor", String(before));
        await expect(page.locator("[role=dialog][data-state=open]")).toHaveCount(0);
    });

    test(`on a phone the day picker is its icon in the first row before Filters and Add, its panel a view over the frame with every target 44, and drafts at another day the band over main's foot (#1844, A5) (${theme}) @mobile`, async ({ page }) => {
        const { entry, frame, row, nav, trigger } = await openRecord(page, PHONE_ROUTE, theme);
        await expect(frame).toHaveAttribute("data-phone", "");
        const t = { tint: await token(page, "brand-tint"), solid: await token(page, "brand-solid"), mark: await token(page, "brand-mark") };

        // A5-11, A5 · 6: the first row — the title and its count, then the day, Filters and Add at its end, each a 44
        // target — the day its icon alone, plain on today.
        const first = await rowAt(row);
        expect([first.items, first.ends], "the first row").toEqual([PHONE_ROW, ["record-day"]]);
        expect((await targetsIn(row)).map(({ name, misses }) => ({ name, misses })), "its targets").toEqual([
            { name: TODAY_NAME, misses: [] }, { name: "Filters: Name", misses: [] }, { name: "Add a crew member", misses: [] },
        ]);
        const rest = await navAt(nav);
        expect([rest.icon !== null, rest.words, rest.prev, rest.next, rest.away, rest.pending], "its icon alone").toEqual([true, null, null, null, false, null]);

        // A change at today, typed where a desktop's frame takes it — a phone's window of columns need not show its cell —
        // then the frame a phone's again.
        const phone = page.viewportSize()!;
        await page.setViewportSize({ width: 1440, height: 900 });
        await sizeBuilder(page, entry, ROOT, 800);
        await draftAtShownDay(page, frame);
        await frame.locator("xpath=..").evaluate((box) => { (box as HTMLElement).style.width = ""; });
        await page.setViewportSize(phone);
        await settled(page);
        await expect(frame).toHaveAttribute("data-phone", "");

        // A5 · 7: its panel is a view over the whole frame — ← and Choose date at its head, the days, and in its foot the
        // arrows with Today across the rest — every target 44, every day 44 tall. Its drafts are at the day shown: no mark.
        await trigger.tap();
        const view = page.getByRole("dialog");
        await expect(view).toBeVisible();
        await animationsOver(view);
        await settled(page);
        await expect(view).toHaveAttribute("data-frame-view");
        await expect(view).toHaveAccessibleName("Choose date");
        const over = (await view.boundingBox())!;
        const whole = (await frame.boundingBox())!;
        expect([over.x, over.y, over.width, over.height].map(Math.round), "over the whole frame").toEqual([whole.x, whole.y, whole.width, whole.height].map(Math.round));
        const targets = await targetsIn(view);
        expect(targets.map((target) => target.name), "the view's targets").toEqual(["Back", "Previous month", "Choose month", "Next month", "Previous day", "Next day", "Today"]);
        for (const target of targets) expect([target.width >= 44, target.height >= 44, target.misses], `${target.name}: a 44 target`).toEqual([true, true, []]);
        const days = await view.locator("[data-time-day]").evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().height));
        expect(Math.min(...days), "every day 44 tall").toBeGreaterThanOrEqual(44);
        expect(await sideways(view), "nothing past its sides").toBeLessThanOrEqual(1);
        await expect(view.locator("[data-record-day-draft]")).toHaveCount(0);

        // A foot arrow steps the day and closes the view, as a day chosen does.
        const before = Number(await nav.getAttribute("data-time-anchor"));
        await view.getByRole("button", { name: "Next day", exact: true }).tap();
        await expect(nav).toHaveAttribute("data-time-anchor", String(before + DAY));
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await settled(page);
        await animationsOver(nav);

        // A5 · 6, 8: on another day the icon wears the tint and the inset edge and carries the pending dot, its name the
        // day and the drafts; the first row stands as it stood.
        await expect(trigger).toHaveAccessibleName(PENDING_NAME);
        const away = await navAt(nav);
        expect([away.away, away.look.bg, away.look.edge, away.pending?.width, away.pending?.height, away.dot?.bg], "tinted, with its dot")
            .toEqual([true, t.tint, `${t.solid} 0px 0px 0px 1px inset`, 8, 8, t.mark]);
        expect((await rowAt(row)).items, "the first row").toEqual(PHONE_ROW);

        // A5-11, A5 · 8: the drafts line is the band the frame lays over main's foot — one line, its short form and its
        // link whole inside it — and the link's 44 target rises from the band's foot, 21 either side of its middle.
        const band = await frame.evaluate((f) => {
            const rail = f.querySelector(":scope > [data-frame-slot='footer'] [data-slot='footer']")!;
            const main = f.querySelector("[data-frame-slot='main']")!;
            const link = rail.querySelector(":scope > [data-footer-line] > [data-line-link]")!;
            // A point outside the window hits nothing: the band to the window's middle first.
            rail.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
            const r = rail.getBoundingClientRect();
            const m = main.getBoundingClientRect();
            const l = link.getBoundingClientRect();
            const at = (x: number, y: number) => { const hit = document.elementFromPoint(x, y); return hit !== null && link.contains(hit); };
            const x = l.left + l.width / 2;
            const y = l.top + l.height / 2;
            return {
                rail: { left: r.left, right: r.right, bottom: r.bottom }, main: { left: m.left, right: m.right, bottom: m.bottom },
                short: (rail.querySelector(":scope > [data-footer-line] > [data-line-short]")?.textContent ?? "").trim(),
                link: (link.textContent ?? "").trim(), linkName: link.getAttribute("aria-label"),
                reach: { foot: at(x, r.bottom - 1), top: at(x, r.bottom - 43), before: at(x - 21, y), after: at(x + 21, y) },
            };
        });
        const laid = await railAt(frame.locator(":scope > [data-frame-slot='footer'] [data-slot='footer']"));
        expect([laid.kind, laid.form], "the drafts line, short").toEqual(["drafts", "short"]);
        expect([near(band.rail.bottom, band.main.bottom), band.rail.left >= band.main.left - 0.5, band.rail.right <= band.main.right + 0.5], "on main's foot, inside it")
            .toEqual([true, true, true]);
        // The band wraps what it shows where it must (the frame's recipe): one line is its height.
        expect([laid.height, laid.outside, laid.clipped], "one line, every word whole").toEqual([28, [], []]);
        expect([band.short, band.link, band.linkName], "its short form").toEqual(["1 unsaved at Nov 30", "Go to", "Go to Nov 30"]);
        expect(band.reach, "the link's 44 target").toEqual({ foot: true, top: true, before: true, after: true });

        // A5-7: the view marks the day holding the drafts, and its legend says what the mark is; ← closes it.
        await trigger.tap();
        const again = page.getByRole("dialog");
        await expect(again).toBeVisible();
        await animationsOver(again);
        expect(await again.locator("[data-record-day-draft]").evaluateAll((marks) => marks.map((mark) => mark.closest("[data-time-day]")?.getAttribute("aria-label"))), "the day holding the drafts")
            .toEqual(["Mon, Nov 30, 2026"]);
        await expect(again.getByText("unsaved changes", { exact: true })).toBeVisible();
        await again.getByRole("button", { name: "Back", exact: true }).tap();
        await expect(page.getByRole("dialog")).toHaveCount(0);

        // A5-9: Go to moves the picker to that day; with the drafts' day shown, the band goes.
        await frame.locator("[data-line-link]").tap();
        await expect(trigger).toHaveAccessibleName(TODAY_NAME);
        await settled(page);
        await expect(frame.locator("[data-footer-line]")).toHaveAttribute("data-idle", "");
    });
}
