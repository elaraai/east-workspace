/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Columns held at the left and at the right as a Record scrolls sideways
 * (east-workspace#1915, B1), measured in the page on the print works' press
 * plan (`recordHold`): its page holds Status beside the press's name, and the
 * day's plan at the right. At a desktop's width: each held column where it
 * stands however far the grid scrolls — its group segment, its header cell
 * and its cell in every row at one offset from its end — the scrolling
 * columns starting and ending where the held ones do at the scroll's ends,
 * the rule at each side's inner edge only while a column is under it, no
 * shadow, and nothing that scrolls drawn over a held part, an open editor
 * among it — and an editor that opens on a cell partly under a held column is
 * brought out from under it, by the least scroll, at either end. A held cell
 * on its row's paper: at rest, under the pointer,
 * ticked, drafted, and under the ring, its edge still drawn. A group's label
 * over the part of its group in view, clear of the held columns, dropped
 * whole where that part is narrower than its words and never cut; a held
 * column's own segment keeping its group's label. A range across each edge:
 * its wash on both sides, the status line saying its size and the columns of
 * it under the held ones, whole in the toolbar or else in the footer. The
 * Columns pane's Hold: in force in the brand on its tint, waiting hollow with
 * `waits` beside it, at rest shown only on the row under the pointer or
 * holding the focus, its menu of three hung under it, and the pane's foot. Frames too narrow for
 * every hold: the holds in force by the grid's width, the scrolling columns
 * keeping 240, a waiting column in its own place, and the collapsed pane's
 * rail saying how many wait — nothing else saying so. On a phone nothing is
 * held: the title pinned and the pager as they were, the day's plan paging
 * with the rest, and no Hold in the Columns view.
 *
 * Run: `pnpm exec playwright test record-held`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { CLEAR, RECORD_ROOT, cellOf, played, recordTheme, rowOf } from "./record-page";
import { animationsOver, escapeLayer, settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
import { computed } from "./tokens";

/** The press plan. */
const HOLD = "e3/record/record-hold/recordHold";

/** The presses, by their keys, in the grid's order. */
const PRESSES = ["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-07", "P-08"];

/** The plan's columns by their keys, as its page lists them. */
const GRID_KEYS = ["name", "hall", "lead", "status", "inks:cyan", "inks:magenta", "inks:yellow", "inks:black", "shifts:day", "shifts:night", "notes", "plan"];

/** The plan's columns' whole width, px, the select column's with them: what scrolls in a grid narrower than it. */
const GRID = 1746;

/** The select column's width, px. */
const SELECT = 46;

/** The widths of the columns the plan's page holds, px: the press's name and Status at the left, the day's plan at the right. */
const HELD_WIDTHS: Readonly<Record<string, number>> = { name: 168, status: 132, plan: 296 };

/** The least width the scrolling columns keep, px (the record recipe's `HELD_MIN_SCROLL`). */
const HELD_MIN_SCROLL = 240;

/** A group's inset at each end, px (the record recipe's `GROUP_INSET`). */
const GROUP_INSET = 6;

/** What the builder's frame takes of its width beside the grid, px: the Columns pane on its rail, and open. */
const BESIDE = { rail: 44, pane: 272 };

/** A frame wide enough for every hold the plan's page asks, px — and narrow enough to stand whole in the showcase's column, so a point of it lands on it. */
const WIDE = 976;

/** The grid's width in that frame, px. */
const VIEW = WIDE - BESIDE.rail;

/**
 * The plan's holds in force in a grid of a width (B1-21, B1-22): every hold where the scrolling columns keep 240 beside
 * them, else fewer — the right side's let go first, then the left's from its inside out, the title last — and none in a
 * grid the plan fits.
 *
 * @param view - The grid's width, px
 * @returns The columns held at each end, by their keys, and what is left to the columns that scroll
 */
function holdsIn(view: number): { start: string[]; end: string[]; room: number } {
    if (view >= GRID) return { start: [], end: [], room: view - SELECT };
    const start = ["name", "status"];
    const end = ["plan"];
    const room = () => view - SELECT - [...start, ...end].reduce((sum, key) => sum + HELD_WIDTHS[key]!, 0);
    while (room() < HELD_MIN_SCROLL && end.length > 0) end.shift();
    while (room() < HELD_MIN_SCROLL && start.length > 0) start.pop();
    return { start, end, room: room() };
}

/** The columns in the order drawn while some are held: those held at the left, the rest as the page lists them, those held at the right. */
const drawnWith = (start: readonly string[], end: readonly string[]): string[] =>
    [...start, ...GRID_KEYS.filter((key) => !start.includes(key) && !end.includes(key)), ...end];

/** A held part as the page draws it. */
interface HeldPart {
    /** A column's key; a group segment's label. */
    readonly key: string | null;
    /** The end it is held at. */
    readonly side: string | null;
    /** The end whose edge it carries. */
    readonly edge: string | null;
    /** How far it stands from its end of the grid's view, px. */
    readonly at: number;
    readonly width: number;
    /** The rule at its inner side: `none`, or its width, style and colour. */
    readonly rule: string;
    readonly position: string;
    readonly shadow: string;
}

/**
 * What a grid holds as the page draws it: its view, how far it is scrolled and may scroll, which sides say a column is
 * under them, its columns in the order drawn, each held header cell, group segment and row's cell, the select column's
 * parts, and where the scrolling columns start and end across the view.
 *
 * @param frame - The Record's frame
 * @returns The grid's held parts
 */
function heldAt(frame: Locator) {
    return frame.evaluate((root) => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const scroll = root.querySelector("[data-record] [data-virtual-rows]")!;
        const left = scroll.getBoundingClientRect().left + scroll.clientLeft;
        const right = left + scroll.clientWidth;
        const rule = (el: Element, side: string | null): string => {
            const s = getComputedStyle(el);
            const [width, style, colour] = side === "end" ? [s.borderLeftWidth, s.borderLeftStyle, s.borderLeftColor] : [s.borderRightWidth, s.borderRightStyle, s.borderRightColor];
            return width === "0px" ? "none" : `${width} ${style} ${colour}`;
        };
        const part = (el: Element, key: string | null): HeldPart => {
            const b = el.getBoundingClientRect(), s = getComputedStyle(el), side = el.getAttribute("data-held");
            return {
                key, side, edge: el.getAttribute("data-held-edge"), at: side === "end" ? half(right - b.right) : half(b.left - left), width: half(b.width),
                rule: rule(el, side), position: s.position, shadow: s.boxShadow,
            };
        };
        const keyed = (el: Element) => part(el, el.getAttribute("data-key"));
        const heads = [...root.querySelectorAll('[data-record] [data-slot="headerCell"][data-key]')];
        const loose = heads.filter((head) => !head.hasAttribute("data-held"));
        return {
            view: half(scroll.clientWidth), scrolled: half(scroll.scrollLeft), reach: half(scroll.scrollWidth - scroll.clientWidth),
            // What the grid keeps for a scrollbar beside its columns: none, once `ungutter` has given it up.
            gutter: (scroll as HTMLElement).offsetWidth - scroll.clientWidth,
            under: [scroll.hasAttribute("data-under-start"), scroll.hasAttribute("data-under-end")],
            order: heads.map((head) => head.getAttribute("data-key")),
            heads: heads.filter((head) => head.hasAttribute("data-held")).map(keyed),
            segs: [...root.querySelectorAll('[data-record] [data-slot="groupSeg"][data-held]')].map((seg) => part(seg, seg.querySelector('[data-slot="groupLabel"]')?.textContent ?? null)),
            rows: [...root.querySelectorAll('[data-record] [data-slot="row"]')].map((row) => ({
                id: row.getAttribute("data-row-id"), cells: [...row.querySelectorAll('[data-slot="cell"][data-held]')].map(keyed),
            })),
            // The select column's header and its cell in every row: where each stands, how wide, and how it is placed.
            select: [...root.querySelectorAll('[data-record] [data-slot="headerRow"] [data-tick], [data-record] [data-slot="row"] [data-pick]')].map((el) => {
                const b = el.getBoundingClientRect();
                return `${half(b.left - left)}:${half(b.width)}:${getComputedStyle(el).position}`;
            }),
            // Where the first column that scrolls starts, and the last ends, across the view.
            loose: loose.length === 0 ? null : { from: half(loose[0]!.getBoundingClientRect().left - left), to: half(loose[loose.length - 1]!.getBoundingClientRect().right - left) },
        };
    });
}

/**
 * Scrolls a grid sideways, as a browser scrolls it, and waits for what the scroll leaves: the page reads which columns
 * are under the held ones, and places its group labels, at the next frame.
 *
 * @param page - The page
 * @param frame - The Record's frame
 * @param to - How far from the grid's left, px
 */
async function scrollTo(page: Page, frame: Locator, to: number): Promise<void> {
    await frame.evaluate(async (root, at) => {
        root.querySelector("[data-record] [data-virtual-rows]")!.scrollLeft = at;
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, to);
    await settled(page);
}

/**
 * The held parts in view that something else is drawn over (B1-5): a point at each one's middle lands on the part, or
 * the part is named with what the point lands on instead.
 *
 * @param frame - The Record's frame
 * @returns How many held parts stand in view, and those drawn over
 */
function coveredAt(frame: Locator): Promise<{ parts: number; covered: string[] }> {
    return frame.evaluate((root) => {
        const scroll = root.querySelector("[data-record] [data-virtual-rows]")!;
        const view = scroll.getBoundingClientRect();
        const named = (el: Element | null): string => (el === null ? "nothing"
            : `${el.closest("[data-slot]")?.getAttribute("data-slot") ?? el.tagName.toLowerCase()} ${el.closest("[data-key]")?.getAttribute("data-key") ?? ""}`.trim());
        const parts = [...root.querySelectorAll('[data-record] [data-held], [data-record] [data-slot="headerRow"] [data-tick], [data-record] [data-slot="row"] [data-pick]')]
            .map((part) => {
                const b = part.getBoundingClientRect();
                return { part, x: b.left + b.width / 2, y: b.top + b.height / 2 };
            })
            // A row the view cuts at its foot is under the frame's foot, not under a column.
            .filter(({ y }) => y > view.top && y < view.top + scroll.clientTop + scroll.clientHeight);
        return {
            parts: parts.length,
            covered: parts.filter(({ part, x, y }) => {
                const hit = document.elementFromPoint(x, y);
                return hit === null || !part.contains(hit);
            }).map(({ part, x, y }) => `${named(part)} under ${named(document.elementFromPoint(x, y))}`),
        };
    });
}

/**
 * The group row's labels as the page draws them: each one's words, the end its segment is held at, whether it is
 * dropped and drawn, how it would cut its words, and where its segment and its words stand across the view — with the
 * part of the view a label of a group that scrolls may stand in, clear of the held columns.
 *
 * @param frame - The Record's frame
 * @returns The clear part of the view, and the labels
 */
function labelsAt(frame: Locator) {
    return frame.evaluate((root) => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const scroll = root.querySelector("[data-record] [data-virtual-rows]")!;
        const left = scroll.getBoundingClientRect().left + scroll.clientLeft;
        const heads = [...root.querySelectorAll('[data-record] [data-slot="headerCell"][data-held]')];
        const starts = heads.filter((head) => head.getAttribute("data-held") === "start").map((head) => head.getBoundingClientRect().right - left);
        const ends = heads.filter((head) => head.getAttribute("data-held") === "end").map((head) => head.getBoundingClientRect().left - left);
        return {
            clear: { from: starts.length === 0 ? 0 : half(Math.max(...starts)), to: ends.length === 0 ? half(scroll.clientWidth) : half(Math.min(...ends)) },
            labels: [...root.querySelectorAll('[data-record] [data-slot="groupLabel"]')].map((label) => {
                const seg = label.closest('[data-slot="groupSeg"]')!;
                const s = getComputedStyle(label);
                const b = seg.getBoundingClientRect(), words = label.querySelector(":scope > span")!.getBoundingClientRect();
                return {
                    text: (label.textContent ?? "").trim(), held: seg.getAttribute("data-held"), dropped: label.hasAttribute("data-dropped"), shown: s.visibility, cuts: s.textOverflow,
                    seg: { from: half(b.left - left), to: half(b.right - left) }, words: { from: half(words.left - left), to: half(words.right - left) },
                };
            }),
        };
    });
}

/**
 * Holds every label of the group row to its rule (B1-6, B1-20): over the part of its segment in view and clear of the
 * held columns — a held segment's the whole of it — at that part's middle, or, where the part less the group's inset
 * is narrower than its words, not drawn at all; and never cut with an ellipsis.
 *
 * @param at - The labels as the page draws them
 * @returns The labels drawn, each by its words, a held segment's marked so
 */
function placed(at: Awaited<ReturnType<typeof labelsAt>>): string[] {
    for (const label of at.labels) {
        const part = label.held !== null ? label.seg : { from: Math.max(label.seg.from, at.clear.from), to: Math.min(label.seg.to, at.clear.to) };
        const fits = label.words.to - label.words.from <= part.to - part.from - GROUP_INSET * 2 + 0.5;
        const name = `${label.text} over ${label.seg.from}–${label.seg.to}, in view ${part.from}–${part.to}`;
        expect(label.cuts, name).not.toBe("ellipsis");
        expect([label.dropped, label.shown], name).toEqual(fits ? [false, "visible"] : [true, "hidden"]);
        if (!fits) continue;
        expect(Math.abs((label.words.from + label.words.to) / 2 - (part.from + part.to) / 2), `${name}: its words at the middle of the part in view`).toBeLessThanOrEqual(1);
        expect([label.words.from >= part.from, label.words.to <= part.to], `${name}: its words inside the part in view`).toEqual([true, true]);
    }
    return at.labels.filter((label) => !label.dropped).map((label) => (label.held === null ? label.text : `${label.text} (held)`));
}

/** What a cell wears: its paper and its ring, once every change of the pointer's or of its state has played. */
async function wears(cell: Locator): Promise<{ bg: string; shadow: string }> {
    await played(cell);
    return cell.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, shadow: s.boxShadow };
    });
}

/** A row's papers: its own, its held cells' and its select cell's, once every change of the pointer's or of its state has played. */
async function papers(row: Locator): Promise<{ row: string; held: string[]; pick: string }> {
    await played(row);
    return row.evaluate((el) => {
        const bg = (part: Element) => getComputedStyle(part).backgroundColor;
        return { row: bg(el), held: [...el.querySelectorAll('[data-slot="cell"][data-held]')].map(bg), pick: bg(el.querySelector("[data-pick]")!) };
    });
}

/** The cells of a row that hold a range's wash, by their columns' keys, in the order drawn. */
const washed = (row: Locator): Promise<(string | null)[]> =>
    row.evaluate((el) => [...el.querySelectorAll('[data-slot="cell"]')].filter((cell) => cell.querySelector(':scope > [data-slot="rangeWash"]') !== null).map((cell) => cell.getAttribute("data-key")));

/** Whether a part's words are wider than its box: cut. */
const cut = (part: Locator): Promise<boolean> => part.evaluate((el) => el.scrollWidth > el.clientWidth);

/**
 * A column's Hold in the Columns pane as the page draws it: what it says of itself, its box, its icon, its colours and
 * its strength, whether it stands before the row's eye, and the word beside it while its hold waits.
 *
 * @param pane - The Columns pane
 * @param column - The column's key
 * @returns The Hold
 */
function holdAt(pane: Locator, column: string) {
    return pane.locator(`[data-record-columns-row="${column}"]`).evaluate((row) => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const hold = row.querySelector("[data-record-columns-hold]")!;
        const eye = row.querySelector("[data-record-columns-eye]")!;
        const icon = hold.querySelector("svg")!;
        const waits = row.querySelector("[data-record-columns-waits]");
        const h = hold.getBoundingClientRect(), s = getComputedStyle(hold);
        const w = waits === null ? null : getComputedStyle(waits);
        return {
            held: hold.getAttribute("data-record-columns-hold"), pressed: hold.getAttribute("aria-pressed"), waiting: hold.hasAttribute("data-waiting"),
            name: hold.getAttribute("aria-label"), title: hold.getAttribute("title"),
            box: `${half(h.width)}x${half(h.height)}`, icon: `${icon.getAttribute("data-icon")} ${half(icon.getBoundingClientRect().height)}`,
            bg: s.backgroundColor, ink: s.color, shadow: s.boxShadow, radius: s.borderTopLeftRadius, opacity: s.opacity,
            before: h.left < eye.getBoundingClientRect().left,
            waits: waits === null || w === null ? null
                : { text: waits.textContent, gap: half(h.left - waits.getBoundingClientRect().right), type: [w.fontFamily, w.fontSize, w.fontWeight, w.color] },
        };
    });
}

/** What the collapsed Columns pane's rail says: its count, its detail, and whether the detail stands whole inside the rail. */
const railAt = (frame: Locator) => frame.locator('[data-frame-slot="start"]').evaluate((rail) => {
    const detail = rail.querySelector("[data-dock-detail]");
    const r = rail.getBoundingClientRect(), d = detail?.getBoundingClientRect();
    return {
        badge: rail.querySelector("[data-dock-badge]")?.textContent ?? null, detail: detail?.textContent ?? null,
        inside: d === undefined || (d.top >= r.top - 0.5 && d.bottom <= r.bottom + 0.5 && d.left >= r.left - 0.5 && d.right <= r.right + 0.5),
    };
});

/**
 * The grid in a frame of a width, at rest (B1-21 – B1-23): the holds in force are the ladder's for its width, each
 * where it stands, a hold that waits scrolling in its own place, the edge on the last still held at the left and the
 * first at the right, and 240 left to the columns that scroll.
 *
 * @param page - The page
 * @param entry - The example's entry
 * @param frame - The Record's frame
 * @param width - The frame's width, px
 * @param hidden - The columns its viewer has hidden, by their keys
 * @returns The grid's width, the columns held, which sides say a column is under them, and what the pane's rail says
 */
async function ladderAt(page: Page, entry: Locator, frame: Locator, width: number, hidden: readonly string[] = []) {
    await sizeBuilder(page, entry, RECORD_ROOT, width);
    await scrollTo(page, frame, 0);
    const grid = await heldAt(frame);
    const holds = holdsIn(grid.view);
    expect([grid.view, grid.gutter], `${width}: the grid beside the pane's rail`).toEqual([width - BESIDE.rail, 0]);
    expect(grid.heads.map((head) => head.key), `${width}: the holds in force in a grid of ${grid.view}`).toEqual([...holds.start, ...holds.end]);
    expect(grid.order, `${width}: a hold that waits scrolls in its own place`).toEqual(drawnWith(holds.start, holds.end).filter((key) => !hidden.includes(key)));
    expect(grid.heads.map((head) => head.edge), `${width}: the edge on the last still held at the left, and the first at the right`)
        .toEqual([...holds.start.map((_, i) => (i === holds.start.length - 1 ? "start" : null)), ...holds.end.map((_, i) => (i === 0 ? "end" : null))]);
    if (grid.heads.length > 0) expect(holds.room, `${width}: left to the columns that scroll`).toBeGreaterThanOrEqual(HELD_MIN_SCROLL);
    return { view: grid.view, held: grid.heads.map((head) => head.key), under: grid.under, rail: await railAt(frame) };
}

/**
 * Gives up the scrollbar gutter the grid keeps beside its columns (`scrollbar-gutter: stable`), for the page this run
 * measures. The run's browser hides its scrollbars: a hidden one takes no room, yet the gutter kept for it is still
 * counted out of the grid's client width — so the width the grid reads and the port it scrolls and sticks in differ
 * by the gutter, as they do in no browser that draws its scrollbars, where a held column ends at the scrollbar and
 * the far end of the scroll leaves nothing under it. Without the gutter the two agree here as they do there.
 *
 * @param page - The page
 * @param frame - The Record's frame
 */
async function ungutter(page: Page, frame: Locator): Promise<void> {
    await frame.evaluate(async (root) => {
        root.querySelector<HTMLElement>("[data-record] [data-virtual-rows]")!.style.setProperty("scrollbar-gutter", "auto");
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await settled(page);
}

/**
 * The press plan at a desktop's width, its frame as wide as asked, at rest: the example's entry and the Record's frame.
 * The viewport is wide enough for the showcase's column to hold a frame of {@link WIDE} whole, so a point of it lands
 * on it.
 */
async function openHold(page: Page, theme: "light" | "dark", width: number): Promise<{ entry: Locator; frame: Locator }> {
    await page.setViewportSize({ width: 1600, height: 1000 });
    const entry = await visitBuilder(page, HOLD, RECORD_ROOT, theme);
    await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(frame, "a desktop's frame").not.toHaveAttribute("data-phone", "");
    await sizeBuilder(page, entry, RECORD_ROOT, width);
    await ungutter(page, frame);
    await frame.scrollIntoViewIfNeeded();
    return { entry, frame };
}

for (const theme of LAYOUT_THEMES) {
    test(`held columns stand where they are as the grid scrolls sideways — the press's name and Status at the left after the select column, the day's plan at the right, each one's group segment, header cell and cell in every row at one offset — the scrolling columns starting and ending where the held ones do at the scroll's ends; the rule at a side's inner edge only while a column is under it, no shadow; and nothing that scrolls drawn over a held part, an open editor among it (B1-1 – B1-5, B1-12 – B1-14) (${theme}) @desktop`, async ({ page }) => {
        const { entry, frame } = await openHold(page, theme, WIDE);
        const v = await recordTheme(page);
        const edge = `1px solid ${v.c["border-strong"]}`;
        const part = (key: string | null, side: string, carries: string | null, at: number, width: number, rule: string): HeldPart =>
            ({ key, side, edge: carries, at, width, rule, position: "sticky", shadow: "none" });
        /** The grid's held parts, each where its page holds it: the rule each side's inner edge draws as given. */
        const held = async (startRule: string, endRule: string) => {
            const at = await heldAt(frame);
            const heads = [part("name", "start", null, 46, 168, "none"), part("status", "start", "start", 214, 132, startRule), part("plan", "end", "end", 0, 296, endRule)];
            expect(at.heads).toEqual(heads);
            // Every row's cells stand, and stick, where the header's do.
            expect(at.rows.map((row) => row.id)).toEqual(PRESSES);
            for (const row of at.rows) expect(row.cells, `${row.id}`).toEqual(heads);
            // A held column takes its group with it: Status's part of Setup a segment of its own; the select column held with the
            // press's name in one segment with no label.
            expect(at.segs).toEqual([part(null, "start", null, 0, 214, "none"), part("Setup", "start", "start", 214, 132, startRule), part(null, "end", "end", 0, 296, endRule)]);
            // The select column stays, as it always has: its header and its cell in every row.
            expect(at.select).toEqual(Array.from({ length: PRESSES.length + 1 }, () => `0:${SELECT}:sticky`));
            return at;
        };

        // B1-1, B1-12: at rest the columns as drawn — Status beside the press's name — in a grid 932 wide of its 1,746. No
        // column is under the left; columns are under the day's plan already, so its edge is drawn (B1-14).
        const rest = await held("none", edge);
        expect([rest.view, rest.gutter, rest.scrolled, rest.reach, rest.under, rest.order]).toEqual([VIEW, 0, 0, GRID - VIEW, [false, true], drawnWith(["name", "status"], ["plan"])]);
        // The first column that scrolls starts where the last held at the left ends: nothing of it is under them at rest.
        expect(rest.loose!.from).toBe(SELECT + 168 + 132);

        // B1-4: scrolled, both edges; every held part where it was; the columns that scroll gone under the left.
        await scrollTo(page, frame, 300);
        const both = await held(edge, edge);
        expect([both.scrolled, both.under, both.loose!.from]).toEqual([300, [true, true], SELECT + 168 + 132 - 300]);
        // B1-5: a point at the middle of each held part in view lands on it.
        const over = await coveredAt(frame);
        expect(over.covered).toEqual([]);
        expect(over.parts, "the held parts in view").toBeGreaterThanOrEqual(3 + 3 + 1 + 4 * 4);

        // B1-14: at the far end nothing is under the day's plan: its edge is gone, and the last column that scrolls ends where it begins.
        await scrollTo(page, frame, rest.reach);
        const far = await held(edge, "none");
        expect([far.scrolled, far.under, far.loose!.to]).toEqual([rest.reach, [true, false], rest.view - 296]);

        // B1-5: an editor open on a cell that scrolls goes under the held columns with its cell.
        await scrollTo(page, frame, 0);
        await cellOf(entry, "P-02", "hall").click();
        await page.keyboard.type("Hall 9");
        const editor = cellOf(entry, "P-02", "hall").locator('[data-slot="editor"]');
        await expect(editor).toBeVisible();
        await scrollTo(page, frame, 150);
        expect(await editor.evaluate((el) => {
            const b = el.getBoundingClientRect();
            const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            const cell = hit?.closest('[data-slot="cell"]');
            return [hit !== null && el.contains(hit), cell?.getAttribute("data-key") ?? null, cell?.getAttribute("data-held") ?? null];
        })).toEqual([false, "status", "start"]);
        await page.keyboard.press("Escape");

        // An editor that opens under a held column is brought out from under it, by the least scroll, so what is edited is
        // never behind one. At the left: the hall's cell, 60 of it under Status, double-clicked where it shows.
        /** Whether a point just inside each end of an open editor lands on it: its start, and its end. */
        const shows = (opened: Locator) => opened.evaluate((el) => {
            const b = el.getBoundingClientRect();
            const lands = (x: number) => { const hit = document.elementFromPoint(x, b.top + b.height / 2); return hit !== null && el.contains(hit); };
            return [lands(b.left + 2), lands(b.right - 2)];
        });
        await scrollTo(page, frame, 60);
        const hall = cellOf(entry, "P-02", "hall");
        await hall.dblclick({ position: { x: (await hall.boundingBox())!.width - 12, y: 12 } });
        await expect(hall.locator('[data-slot="editor"]')).toBeVisible();
        await settled(page);
        expect([(await heldAt(frame)).scrolled, await shows(hall.locator('[data-slot="editor"]'))]).toEqual([0, [true, true]]);
        await page.keyboard.press("Escape");
        // At the right: the first ink, 34 of it showing before the day's plan, pressed there — a press scrolls nothing — and
        // typed in: its editor is brought out by what of it stood under the plan.
        const cyan = cellOf(entry, "P-02", "inks:cyan");
        await cyan.click({ position: { x: 12, y: 12 } });
        expect((await heldAt(frame)).scrolled).toBe(0);
        await page.keyboard.type("7");
        await expect(cyan.locator('[data-slot="editor"]')).toBeVisible();
        await settled(page);
        expect([(await heldAt(frame)).scrolled, await shows(cyan.locator('[data-slot="editor"]'))]).toEqual([Math.round((await cyan.boundingBox())!.width) - 34, [true, true]]);
        await page.keyboard.press("Escape");
    });

    test(`a held cell is on its row's paper — at rest, under the pointer, ticked and drafted — so nothing shows through it, its header cell and its group segment on the surface; the ring draws on a held cell as on any, at either end, and its edge is still drawn under it (B1-5, B1-15) (${theme}) @desktop`, async ({ page }) => {
        const { entry, frame } = await openHold(page, theme, WIDE);
        const v = await recordTheme(page);
        const edge = `1px solid ${v.c["border-strong"]}`;
        const all = (paper: string) => ({ row: paper, held: [paper, paper, paper], pick: paper });
        await scrollTo(page, frame, 300);

        // The header's held cells and the group row's held segments: the surface, whatever is under them.
        expect(await frame.evaluate((root) => [...root.querySelectorAll('[data-record] [data-slot="headerCell"][data-held], [data-record] [data-slot="groupSeg"][data-held]')]
            .map((el) => getComputedStyle(el).backgroundColor))).toEqual(Array.from({ length: 6 }, () => v.c["bg-surface"]));

        // At rest: the surface.
        await page.mouse.move(-1, -1);
        expect(await papers(rowOf(entry, "P-05"))).toEqual(all(v.c["bg-surface"]));
        // Under the pointer: the canvas, through the held cells too.
        await cellOf(entry, "P-05", "inks:yellow").hover();
        expect(await papers(rowOf(entry, "P-05"))).toEqual(all(v.c["bg-canvas"]));
        // Ticked: the subtle paper.
        await rowOf(entry, "P-05").getByRole("checkbox", { name: "Select Press 5" }).click();
        await page.mouse.move(-1, -1);
        await expect(rowOf(entry, "P-05")).toHaveAttribute("data-selected", "");
        expect(await papers(rowOf(entry, "P-05"))).toEqual(all(v.c["bg-subtle"]));
        // Drafted: the draft wash, its changed cell on the brand's tint — the ring taken off its row, which wears the ring's paper.
        await cellOf(entry, "P-03", "inks:yellow").click();
        await page.keyboard.type("9");
        await page.keyboard.press("Enter");
        await settled(page);
        await cellOf(entry, "P-08", "inks:black").click();
        await page.mouse.move(-1, -1);
        await expect(rowOf(entry, "P-03")).toHaveAttribute("data-draft", "");
        expect(await papers(rowOf(entry, "P-03"))).toEqual(all(v.draftWash));
        expect((await wears(cellOf(entry, "P-03", "inks:yellow"))).bg).toBe(v.c["brand-tint"]);

        // The ring on a cell held at the left: the subtle paper and the inset ring, its side's edge still drawn.
        const rule = (cell: Locator, side: "start" | "end") => cell.evaluate((el, at) => {
            const s = getComputedStyle(el);
            const [width, style, colour] = at === "end" ? [s.borderLeftWidth, s.borderLeftStyle, s.borderLeftColor] : [s.borderRightWidth, s.borderRightStyle, s.borderRightColor];
            return width === "0px" ? "none" : `${width} ${style} ${colour}`;
        }, side);
        await cellOf(entry, "P-07", "status").click();
        await page.mouse.move(-1, -1);
        await expect(cellOf(entry, "P-07", "status")).toHaveAttribute("data-active", "");
        expect([await wears(cellOf(entry, "P-07", "status")), await rule(cellOf(entry, "P-07", "status"), "start")]).toEqual([{ bg: v.c["bg-subtle"], shadow: v.focusInset }, edge]);
        // … and at the right, reached by the keys from the last column that scrolls.
        const reach = (await heldAt(frame)).reach;
        await scrollTo(page, frame, reach);
        await cellOf(entry, "P-07", "notes").click();
        await page.keyboard.press("ArrowRight");
        await page.mouse.move(-1, -1);
        await expect(cellOf(entry, "P-07", "plan")).toHaveAttribute("data-active", "");
        await scrollTo(page, frame, 300);
        expect([await wears(cellOf(entry, "P-07", "plan")), await rule(cellOf(entry, "P-07", "plan"), "end")]).toEqual([{ bg: v.c["bg-subtle"], shadow: v.focusInset }, edge]);
        // The ring's cell is held: nothing scrolled it.
        expect((await heldAt(frame)).scrolled).toBe(300);
    });

    test(`a group's label stands over the part of its group in view, clear of the held columns, at that part's middle, and is dropped whole where the part is narrower than its words — never cut — as the grid scrolls; a held column's own segment keeps its group's label over it (B1-6, B1-20) (${theme}) @desktop`, async ({ page }) => {
        const { frame } = await openHold(page, theme, WIDE);
        // At rest: Setup over Status, held, and over the hall and the crew's lead; the 34 of the inks before the day's plan are
        // narrower than their label, and the shifts are under it.
        const rest = await labelsAt(frame);
        expect(rest.clear).toEqual({ from: SELECT + 168 + 132, to: VIEW - 296 });
        expect(placed(rest)).toEqual(["Setup (held)", "Setup"]);
        // The hall and the crew's lead 100 from going under: their label over those 100, and the inks' over the 190 of theirs in view.
        await scrollTo(page, frame, 156);
        const near = await labelsAt(frame);
        expect(placed(near)).toEqual(["Setup (held)", "Setup", "Process inks · kg"]);
        const setup = near.labels.find((label) => label.text === "Setup" && label.held === null)!;
        expect(Math.abs((setup.words.from + setup.words.to) / 2 - (346 + 50))).toBeLessThanOrEqual(1);
        // 20 left of them: their label is not drawn — and Status, held, keeps Setup over it (B1-20).
        await scrollTo(page, frame, 236);
        const gone = await labelsAt(frame);
        expect(placed(gone)).toEqual(["Setup (held)", "Process inks · kg"]);
        const kept = gone.labels.find((label) => label.held === "start")!;
        expect([kept.text, kept.seg, kept.words.from >= 214, kept.words.to <= 346]).toEqual(["Setup", { from: 214, to: 346 }, true, true]);
        // Further on the inks go under the left, 72 of them left, and the shifts stand whole between the held columns; at the
        // far end 50 of the shifts are left.
        await scrollTo(page, frame, 600);
        expect(placed(await labelsAt(frame))).toEqual(["Setup (held)", "Shifts · h"]);
        await scrollTo(page, frame, GRID - VIEW);
        expect(placed(await labelsAt(frame))).toEqual(["Setup (held)"]);
        // Back at rest the labels are as they were.
        await scrollTo(page, frame, 0);
        expect(await labelsAt(frame)).toEqual(rest);
    });

    test(`a group's label's box — its hover, its title and its press — is the part of its group in view and clear of the held columns, less the group's inset at each end: never wider, never over a neighbouring group's columns; and with its group whole in view its segment's whole width as before (B1-6) (${theme}) @desktop`, async ({ page }) => {
        const { frame } = await openHold(page, theme, WIDE);
        /**
         * Each label's box against the part of its segment in view and clear of the held columns — a held segment's the
         * whole of it — and the points just inside each end of every other segment's part in view, at the label's middle,
         * that land on it.
         */
        const boxesAt = () => frame.evaluate((root) => {
            const half = (n: number) => Math.round(n * 2) / 2;
            const scroll = root.querySelector("[data-record] [data-virtual-rows]")!;
            const left = scroll.getBoundingClientRect().left + scroll.clientLeft;
            const heads = [...root.querySelectorAll('[data-record] [data-slot="headerCell"][data-held]')];
            const starts = heads.filter((head) => head.getAttribute("data-held") === "start").map((head) => head.getBoundingClientRect().right - left);
            const ends = heads.filter((head) => head.getAttribute("data-held") === "end").map((head) => head.getBoundingClientRect().left - left);
            const clear = { from: starts.length === 0 ? 0 : Math.max(...starts), to: ends.length === 0 ? scroll.clientWidth : Math.min(...ends) };
            const segs = [...root.querySelectorAll('[data-record] [data-slot="groupSeg"]')].map((seg) => {
                const b = seg.getBoundingClientRect(), s = getComputedStyle(seg);
                const at = { from: b.left - left, to: b.right - left };
                const part = seg.hasAttribute("data-held") ? at : { from: Math.max(at.from, clear.from), to: Math.min(at.to, clear.to) };
                // Its content box: inside its edge, if it draws one, and its inset.
                const inner = { from: at.from + seg.clientLeft + Number.parseFloat(s.paddingLeft), to: at.from + seg.clientLeft + seg.clientWidth - Number.parseFloat(s.paddingRight) };
                return { seg, at, part, inner };
            });
            return segs.filter(({ seg }) => seg.querySelector(':scope > [data-slot="groupLabel"]') !== null).map(({ seg, at, part, inner }) => {
                const label = seg.querySelector<HTMLElement>(':scope > [data-slot="groupLabel"]')!;
                const b = label.getBoundingClientRect();
                const y = b.top + b.height / 2;
                // A point 2 inside each end of every other segment's part in view: none lands on this label.
                const over = segs.filter((other) => other.seg !== seg && other.part.to - other.part.from > 4)
                    .flatMap((other) => [other.part.from + 2, other.part.to - 2])
                    .filter((x) => { const hit = document.elementFromPoint(left + x, y); return hit !== null && label.contains(hit); })
                    .map(half);
                return {
                    text: (label.textContent ?? "").trim(), held: seg.getAttribute("data-held"), folds: label.hasAttribute("data-fold-toggle"),
                    dropped: label.hasAttribute("data-dropped"),
                    seg: { from: half(at.from), to: half(at.to) }, inner: { from: half(inner.from), to: half(inner.to) }, part: { from: half(part.from), to: half(part.to) },
                    box: { from: half(b.left - left), to: half(b.right - left) }, over,
                };
            });
        });
        /** Holds each drawn label's box to the part of its group in view, less the inset at each end; returns the labels drawn, with whether their part is cut. */
        const boxed = async (): Promise<string[]> => {
            const labels = await boxesAt();
            for (const label of labels.filter((at) => !at.dropped)) {
                const name = `${label.text}${label.held === null ? "" : " (held)"} over ${label.seg.from}–${label.seg.to}, in view ${label.part.from}–${label.part.to}, its box ${label.box.from}–${label.box.to}`;
                // Inside the part less the inset at each end — a pixel of rounding either way — and no wider than it.
                expect([label.box.from >= label.part.from + GROUP_INSET - 1, label.box.to <= label.part.to - GROUP_INSET + 1], `${name}: inside the part in view, less the inset`).toEqual([true, true]);
                expect(label.box.to - label.box.from, `${name}: no wider than the part less the inset`).toBeLessThanOrEqual(label.part.to - label.part.from - GROUP_INSET * 2 + 0.5);
                expect(label.over, `${name}: no point of a neighbour's part of the group row lands on it`).toEqual([]);
                // Its group whole in view: the box its segment's content box, as it always was.
                if (label.part.from === label.seg.from && label.part.to === label.seg.to) expect(label.box, `${name}: its segment's content width`).toEqual(label.inner);
            }
            return labels.filter((at) => !at.dropped).map((at) => `${at.text}${at.held === null ? "" : " (held)"}${at.folds ? " folds" : ""}${at.part.from === at.seg.from && at.part.to === at.seg.to ? "" : " cut"}`);
        };

        // At rest: Setup whole in view over the hall and the crew's lead, and over Status, held.
        expect(await boxed()).toEqual(["Setup (held) folds", "Setup folds"]);
        // Scrolled 156: Setup's hall and crew's lead 100 from going under the held columns at the left, and the inks cut by the
        // day's plan at the right — each label's box the part of its group in view, never reaching over its neighbour's.
        await scrollTo(page, frame, 156);
        expect(await boxed()).toEqual(["Setup (held) folds", "Setup folds cut", "Process inks · kg folds cut"]);
        // Further on the shifts stand whole between the held columns.
        await scrollTo(page, frame, 600);
        expect(await boxed()).toEqual(["Setup (held) folds", "Shifts · h folds"]);
        // Back at rest each box is as it was.
        await scrollTo(page, frame, 0);
        expect(await boxed()).toEqual(["Setup (held) folds", "Setup folds"]);
    });

    test(`a range runs across each held edge: its wash on the held cells and on the columns in view, the ring on its anchor, and the status line its size and the columns of it under the held ones — whole in the toolbar's row or else in the footer, on a narrow frame too (B1-7, B1-8, B1-15) (${theme}) @desktop`, async ({ page }) => {
        const { entry, frame } = await openHold(page, theme, WIDE);
        const v = await recordTheme(page);
        const status = entry.locator('[data-frame-slot="toolbar"] [data-slot="status"]');
        const band = entry.locator('[data-frame-slot="footer"] [data-slot="footerLive"]');
        /** The status line says the words; where the toolbar's row cuts them, the footer says them whole. */
        const said = async (words: string): Promise<void> => {
            await expect(status).toHaveText(words);
            if (!(await cut(status))) return;
            await expect(band).toHaveText(words);
            expect(await cut(band), "the footer says the words whole").toBe(false);
        };
        /** The status line says nothing: no line, or an empty one. */
        const quiet = (): Promise<void> => expect.poll(async () => ((await status.count()) === 0 ? "" : ((await status.textContent()) ?? "").trim())).toBe("");

        // The ring alone is no range: the line says nothing.
        await cellOf(entry, "P-01", "status").click();
        await page.mouse.move(-1, -1);
        await quiet();
        // From Status, held, out to the first ink — pressed on the 34 of it that show before the day's plan: three rows by
        // four columns, none wholly under a held column at rest, and nothing scrolled.
        await cellOf(entry, "P-03", "inks:cyan").click({ modifiers: ["Shift"], position: { x: 12, y: 12 } });
        await page.mouse.move(-1, -1);
        await said("3 × 4 selected");
        expect((await heldAt(frame)).scrolled).toBe(0);
        // Its wash is on every cell of it but its anchor, the held ones too; the ring stays on the anchor.
        expect([await washed(rowOf(entry, "P-01")), await washed(rowOf(entry, "P-02")), await washed(rowOf(entry, "P-04"))])
            .toEqual([["hall", "lead", "inks:cyan"], ["status", "hall", "lead", "inks:cyan"], []]);
        await expect(cellOf(entry, "P-01", "status")).toHaveAttribute("data-active", "");
        // The wash fills its cell over the cell's own paper — a range's row wears the ring's — which lets nothing through.
        await played(rowOf(entry, "P-02"));
        await played(cellOf(entry, "P-02", "status"));
        expect(await cellOf(entry, "P-02", "status").evaluate((cell) => {
            const wash = cell.querySelector(':scope > [data-slot="rangeWash"]')!;
            const s = getComputedStyle(wash), b = wash.getBoundingClientRect();
            return [s.backgroundColor, s.opacity, Math.round(b.width) === cell.clientWidth, Math.round(b.height) === cell.clientHeight, getComputedStyle(cell).backgroundColor];
        })).toEqual([v.c["brand-tint"], "0.55", true, true, v.c["bg-subtle"]]);

        // Scrolled 256: the hall and the crew's lead are under the held columns, and the line names them. The wash stops at the
        // held edge and starts again on the first column in view; the held cell is drawn over what went under it.
        await scrollTo(page, frame, 256);
        await said("3 × 4 selected · Hall and Crew lead are under the held columns");
        expect((await coveredAt(frame)).covered).toEqual([]);
        await scrollTo(page, frame, 0);
        await said("3 × 4 selected");

        // At the right: from the night shift's hours, by the keys, out onto the day's plan. At the far end nothing is under it.
        const reach = (await heldAt(frame)).reach;
        await scrollTo(page, frame, reach);
        await cellOf(entry, "P-01", "shifts:night").click();
        await page.mouse.move(-1, -1);
        await quiet();
        for (const key of ["Shift+ArrowDown", "Shift+ArrowDown", "Shift+ArrowRight", "Shift+ArrowRight"]) await page.keyboard.press(key);
        await said("3 × 3 selected");
        expect([await washed(rowOf(entry, "P-01")), await washed(rowOf(entry, "P-03"))]).toEqual([["notes", "plan"], ["shifts:night", "notes", "plan"]]);
        // The keys moved onto a held column: nothing scrolled.
        expect((await heldAt(frame)).scrolled).toBe(reach);
        // Scrolled back until the notes are under the day's plan, the night shift's hours half out from under it: the line names the notes.
        await scrollTo(page, frame, 540);
        await said("3 × 3 selected · Notes is under the held columns");

        // A frame 600 wide holds the press's name alone: a range from the hall to the crew's lead, the hall scrolled under it.
        await sizeBuilder(page, entry, RECORD_ROOT, 600);
        await scrollTo(page, frame, 0);
        expect((await heldAt(frame)).heads.map((head) => head.key)).toEqual(["name"]);
        await cellOf(entry, "P-01", "hall").click();
        await cellOf(entry, "P-02", "lead").click({ modifiers: ["Shift"] });
        await page.mouse.move(-1, -1);
        await said("2 × 2 selected");
        await scrollTo(page, frame, 200);
        await said("2 × 2 selected · Hall is under the held columns");
    });

    test(`a column's Hold in the Columns pane: a 9px thumbtack in a 24px target before the row's eye — in force in the brand on its tint; waiting hollow in the muted ink inside a strong edge, \`waits\` before it in the count's voice; at rest shown only on the row under the pointer or holding the focus — its menu of three hung 8 under its left, the one in force checked; the pane's foot says how many holds wait, after what is hidden, on one line; a viewer's hold counts with the page's (B1-9, B1-17, B1-25) (${theme}) @desktop`, async ({ page }) => {
        const { frame } = await openHold(page, theme, WIDE);
        const v = await recordTheme(page);
        const hollow = await computed(page, "boxShadow", "inset 0 0 0 1px var(--chakra-colors-border-strong)");
        const pane = frame.locator('[data-frame-slot="start"]');
        const rowAt = (column: string) => pane.locator(`[data-record-columns-row="${column}"]`);
        const holdOf = (column: string) => rowAt(column).locator("[data-record-columns-hold]");
        await frame.getByRole("button", { name: "Expand Columns" }).click();
        await settled(page);
        await page.mouse.move(-1, -1);
        await played(pane);
        // The pane open leaves the grid 704: the press's name and Status are held, and the day's plan waits.
        const open = await heldAt(frame);
        expect([open.view, open.heads.map((head) => head.key)]).toEqual([WIDE - BESIDE.pane, ["name", "status"]]);

        const look = { box: "24x24", icon: "thumbtack 9", radius: "4px", before: true };
        // B1-9: a hold in force — pressed, the brand on its tint, always shown.
        expect(await holdAt(pane, "status")).toEqual({
            ...look, held: "start", pressed: "true", waiting: false, name: "Status · held at the left", title: "Status · held at the left",
            bg: v.c["brand-tint"], ink: v.c["brand-solid"], shadow: "none", opacity: "1", waits: null,
        });
        expect(await holdAt(pane, "name")).toMatchObject({ held: "start", pressed: "true", waiting: false, name: "Press · held at the left", bg: v.c["brand-tint"], opacity: "1" });
        // B1-25: a hold that waits — pressed still, hollow, `waits` before it in the count's voice.
        expect(await holdAt(pane, "plan")).toEqual({
            ...look, held: "end", pressed: "true", waiting: true,
            name: "Day plan · held at the right · waiting for a wider frame", title: "Day plan · held at the right · waiting for a wider frame",
            bg: CLEAR, ink: v.c["fg-muted"], shadow: hollow, opacity: "1",
            waits: { text: "waits", gap: 2, type: [v.mono, "10.5px", "500", v.c["fg-muted"]] },
        });
        // A column held at neither end: its Hold is not drawn at rest, and is on the row under the pointer — away from the
        // Hold itself, which wears its own hover — and on the row holding the focus, so the keyboard sees what it is on.
        const quiet = {
            ...look, held: "", pressed: "false", waiting: false, name: "Hold Hall", title: "Hold Hall", bg: CLEAR, ink: v.c["fg-subtle"], shadow: "none", waits: null,
        };
        expect(await holdAt(pane, "hall")).toEqual({ ...quiet, opacity: "0" });
        await rowAt("hall").hover({ position: { x: 60, y: 16 } });
        await played(rowAt("hall"));
        expect(await holdAt(pane, "hall")).toEqual({ ...quiet, opacity: "1" });
        await page.mouse.move(-1, -1);
        await played(rowAt("hall"));
        expect((await holdAt(pane, "hall")).opacity).toBe("0");
        await holdOf("hall").focus();
        await played(rowAt("hall"));
        expect((await holdAt(pane, "hall")).opacity).toBe("1");
        await holdOf("hall").blur();
        await played(rowAt("hall"));
        expect((await holdAt(pane, "hall")).opacity).toBe("0");

        // The foot: how many holds wait — inside the pane, whole.
        const foot = pane.locator("[data-record-columns-foot]");
        const footAt = () => foot.evaluate((el) => {
            const b = el.getBoundingClientRect(), p = el.closest('[data-frame-slot="start"]')!.getBoundingClientRect();
            return { height: Math.round(b.height), inside: b.left >= p.left - 0.5 && b.right <= p.right + 0.5, cut: el.scrollWidth > el.clientWidth };
        });
        await expect(foot).toHaveText("1 hold waits for a wider frame");
        const footed = await footAt();
        expect([footed.inside, footed.cut]).toEqual([true, false]);
        // With a column hidden too: what is hidden, then the holds in their short form, then Show all — still one line.
        await pane.getByRole("switch", { name: "Show Notes", exact: true }).click();
        await settled(page);
        await page.mouse.move(-1, -1);
        await expect(foot).toHaveText("1 hidden · 1 hold waits · Show all");
        expect(await footAt()).toEqual(footed);

        // B1-17: the Hold opens a menu of three, hung 8 under its left, the one in force checked.
        await holdOf("plan").click();
        const menu = page.locator("[data-record-columns-hold-menu]");
        await expect(menu).toBeVisible();
        await animationsOver(menu);
        const lines = menu.getByRole("menuitemradio");
        await expect(lines).toHaveText(["Hold at the left", "Hold at the right", "Let go"]);
        expect(await lines.evaluateAll((all) => all.map((line) => line.getAttribute("aria-checked")))).toEqual(["false", "true", "false"]);
        await expect(holdOf("plan")).toHaveAttribute("aria-expanded", "true");
        const [from, layer] = [(await holdOf("plan").boundingBox())!, (await menu.boundingBox())!];
        expect([Math.round(layer.x - from.x), Math.round(layer.y - (from.y + from.height))]).toEqual([0, 8]);
        await escapeLayer(page);
        await expect(menu).toBeHidden();

        // Let go from its menu: the day's plan is held no more, and no hold waits.
        await holdOf("plan").click();
        await menu.getByRole("menuitemradio", { name: "Let go" }).click();
        await settled(page);
        expect(await holdAt(pane, "plan")).toMatchObject({ held: "", pressed: "false", waiting: false, name: "Hold Day plan", waits: null });
        await expect(foot).not.toContainText("wait");

        // A viewer's hold counts with the page's (B1-22): the hall, held at the left, stands in the grid's order between the
        // press's name and Status, 246 left to the columns that scroll.
        await rowAt("hall").hover();
        await holdOf("hall").click();
        await menu.getByRole("menuitemradio", { name: "Hold at the left" }).click();
        await settled(page);
        await page.mouse.move(-1, -1);
        const viewer = await heldAt(frame);
        expect([viewer.heads.map((head) => [head.key, head.at, head.edge]), viewer.order.slice(0, 4)])
            .toEqual([[["name", 46, null], ["hall", 214, null], ["status", 326, "start"]], ["name", "hall", "status", "lead"]]);
        expect(await holdAt(pane, "hall")).toMatchObject({ held: "start", pressed: "true", waiting: false, name: "Hall · held at the left", bg: v.c["brand-tint"], opacity: "1" });
        // One more at the left leaves the scrolling columns 102: the holds wait from the inside out, Status first, then the crew's lead.
        await rowAt("lead").hover();
        await holdOf("lead").click();
        await menu.getByRole("menuitemradio", { name: "Hold at the left" }).click();
        await settled(page);
        await page.mouse.move(-1, -1);
        const narrowed = await heldAt(frame);
        expect([narrowed.heads.map((head) => [head.key, head.at, head.edge]), narrowed.order.slice(0, 4)])
            .toEqual([[["name", 46, null], ["hall", 214, "start"]], ["name", "hall", "lead", "status"]]);
        expect(await holdAt(pane, "lead")).toMatchObject({ held: "start", pressed: "true", waiting: true, name: "Crew lead · held at the left · waiting for a wider frame", bg: CLEAR });
        expect(await holdAt(pane, "status")).toMatchObject({ held: "start", pressed: "true", waiting: true, name: "Status · held at the left · waiting for a wider frame", bg: CLEAR });
        await expect(foot).toHaveText("1 hidden · 2 holds wait · Show all");
    });

    test(`in a frame too narrow for every hold the scrolling columns keep 240: the day's plan waits first, then Status, each scrolling in its own place with no edge of its own, and back as soon as the frame leaves 240 with it; the collapsed pane's rail says how many wait, whole — and the toolbar and the footer say nothing of it; a frame the plan fits holds nothing (B1-21 – B1-24, B1-26) (${theme}) @desktop`, async ({ page }) => {
        const { entry, frame } = await openHold(page, theme, WIDE);
        const status = entry.locator('[data-frame-slot="toolbar"] [data-slot="status"]');
        const footer = entry.locator('[data-frame-slot="footer"]');
        const at = (width: number) => ladderAt(page, entry, frame, width);

        // Every hold in force, and nothing said: a grid of 932 leaves the columns that scroll 290.
        expect(await at(WIDE)).toEqual({ view: VIEW, held: ["name", "status", "plan"], under: [false, true], rail: { badge: "12", detail: null, inside: true } });
        // A pixel short of 240 beside every hold: the day's plan waits, and scrolls where the page lists it.
        expect(await at(925)).toEqual({ view: 881, held: ["name", "status"], under: [false, true], rail: { badge: "12", detail: "1 hold waits", inside: true } });
        // A pixel short of 240 beside the two at the left: Status waits too, and the press's name carries the edge.
        expect(await at(629)).toEqual({ view: 585, held: ["name"], under: [false, true], rail: { badge: "12", detail: "2 holds wait", inside: true } });
        // B1-26: said on the rail, and nowhere in the toolbar or the footer.
        await expect.poll(async () => ((await status.count()) === 0 ? "" : ((await status.textContent()) ?? "").trim())).toBe("");
        await expect(footer).not.toContainText("wait");
        await expect(footer).not.toContainText("hold");
        // B1-24: back as the frame widens, each as soon as 240 is left with it.
        expect(await at(630)).toEqual({ view: 586, held: ["name", "status"], under: [false, true], rail: { badge: "12", detail: "1 hold waits", inside: true } });
        expect(await at(926)).toEqual({ view: 882, held: ["name", "status", "plan"], under: [false, true], rail: { badge: "12", detail: null, inside: true } });
        // A frame the plan fits: nothing held, nothing under anything, the columns as the page lists them.
        expect(await at(1900)).toEqual({ view: 1900 - BESIDE.rail, held: [], under: [false, false], rail: { badge: "12", detail: null, inside: true } });
    });

    test(`the collapsed pane's rail says how many holds wait after what it says is hidden, whole inside the rail at each width (B1-25) (${theme}) @desktop`, async ({ page }) => {
        const { entry, frame } = await openHold(page, theme, WIDE);
        const pane = frame.locator('[data-frame-slot="start"]');
        await frame.getByRole("button", { name: "Expand Columns" }).click();
        await settled(page);
        await pane.getByRole("switch", { name: "Show Notes", exact: true }).click();
        await settled(page);
        await frame.getByRole("button", { name: "Collapse Columns" }).click();
        await settled(page);
        await page.mouse.move(-1, -1);
        const at = (width: number) => ladderAt(page, entry, frame, width, ["notes"]);
        expect((await at(WIDE)).rail).toEqual({ badge: "11", detail: "11 of 12 shown", inside: true });
        expect((await at(900)).rail).toEqual({ badge: "11", detail: "11 of 12 shown · 1 hold waits", inside: true });
        expect((await at(600)).rail).toEqual({ badge: "11", detail: "11 of 12 shown · 2 holds wait", inside: true });
    });
}

test("on a phone nothing is held at either end: the title pinned and the pager as they were, the day's plan paging with the rest, no group label cut, and no Hold in the Columns view (B1-11, B1-19) @mobile", async ({ page }) => {
    const entry = await visitBuilder(page, HOLD, RECORD_ROOT, "light");
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(frame).toHaveAttribute("data-phone", "");
    await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
    // The pinned title alone stays: no column is held, and no side says a column is under one.
    expect(await frame.evaluate((root) => ({
        held: root.querySelectorAll("[data-record] [data-held]").length,
        pinned: [...root.querySelectorAll('[data-record] [data-slot="headerCell"][data-pinned]')].map((head) => head.getAttribute("data-key")),
        under: root.querySelectorAll("[data-record] [data-under-start], [data-record] [data-under-end], [data-record][data-under-start], [data-record][data-under-end]").length,
    }))).toEqual({ held: 0, pinned: ["name"], under: 0 });
    // The pager counts every column but the pinned title: the day's plan pages with the others.
    expect(await frame.locator('[data-slot="pagerReadout"]').first().evaluate((el) => (el.textContent ?? "").trim())).toMatch(/^Columns 1–\d of 11$/);
    // No group label is cut: one that does not fit its columns in view is not drawn, and one drawn holds its words whole,
    // past the pinned title and inside the view. (A label that folds its group is a button whose touch target hangs past
    // its box, so its words' box is what is measured, never its scroll width.)
    const labels = await frame.evaluate((root) => {
        const scroll = root.querySelector("[data-record] [data-virtual-rows]")!;
        const view = scroll.getBoundingClientRect();
        const pinned = root.querySelector('[data-record] [data-slot="headerCell"][data-pinned]')!.getBoundingClientRect();
        return [...root.querySelectorAll('[data-record] [data-slot="groupLabel"]')].map((label) => {
            const s = getComputedStyle(label);
            const box = label.getBoundingClientRect(), words = label.querySelector(":scope > span")!.getBoundingClientRect();
            return {
                text: (label.textContent ?? "").trim(), cuts: s.textOverflow, drawn: s.visibility === "visible", dropped: label.hasAttribute("data-dropped"),
                cut: words.width > box.width + 0.5, inView: words.left >= pinned.right - 0.5 && words.right <= view.left + scroll.clientLeft + scroll.clientWidth + 0.5,
            };
        });
    });
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.filter((label) => label.drawn).map((label) => label.text), "the labels drawn over the first page's columns").toEqual(["Setup"]);
    for (const label of labels) expect([label.cuts === "ellipsis", label.drawn === label.dropped, label.drawn && label.cut, !label.drawn || label.inView], label.text).toEqual([false, false, false, true]);
    // The Columns view lists the columns with their eyes, and no Hold.
    await frame.locator('[data-pane-tab="start:columns"]').tap();
    await settled(page);
    await expect(frame.locator('[data-pane-tab="start:columns"]')).toHaveAttribute("aria-selected", "true");
    expect(await frame.locator("[data-sheet-phone-eye]").count()).toBeGreaterThan(0);
    await expect(frame.locator("[data-record-columns-hold]")).toHaveCount(0);
});
