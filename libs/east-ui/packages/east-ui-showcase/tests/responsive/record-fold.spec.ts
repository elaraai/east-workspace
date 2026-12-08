/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Record's column group folded (east-workspace#1844, A7), measured in the
 * page. The stations' example (`recordColumns`) at a desktop's width: a
 * group's label a button; the group folded from it, one stand-in in its
 * columns' place — 140 wide on the canvas between two subtle rules, through
 * the header and every row, the columns after it closed up — its header the
 * fold's icon and how many columns it stands for in the header's voice, its
 * cells how many of the row's cells hold a value, centred, in a number's
 * voice, and the label's chevron after its words. What a stand-in's cell
 * wears, in both themes: the canvas at rest, the ring, an unsaved change on
 * its row's draft wash — and, the attribute set on it, the wash of a number
 * outside its bounds or a field still missing, and the conflict's ring: the
 * stations hold no bound, take no new row and meet no other session, so the
 * spec marks the cell as the grid would (e3-ui-components'
 * `record/fold.dom.test.tsx` holds the grid to marking it, on e3) and
 * measures that each state's rule stands over the stand-in's paper. In the
 * Columns pane, a folded group's row at full strength, its Fold pressed in
 * the brand on its tint, beside a hidden group's at half. The page with no
 * Columns pane (`recordColumnsNone`): its group folded from its label and
 * unfolded from its stand-in's header, its four rows in view either way — the
 * group row over the header took the last one under the frame's foot once.
 * The phone's example (`recordColumnsMobile`): the stand-in one slot of the
 * pager's window, the pager counting it as one, its header and its group's
 * label each a finger's target.
 *
 * Run: `pnpm exec playwright test record-fold`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { CLEAR, RECORD_ROOT, RECORD_THEMES, cellOf, played, recordTheme, rowOf } from "./record-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
import { computed } from "./tokens";

/** The stations, at a desktop's width. */
const DESKTOP = "e3/record/record-columns/recordColumns";

/** The stations on a page with no Columns pane. */
const NONE = "e3/record/record-columns/recordColumnsNone";

/** The stations in a phone's frame. */
const PHONE = "e3/record/record-columns/recordColumnsMobile";

/** The groups the spec folds, by their ids: each its first column's key. */
const WHERE = "site";
const POWER = "readings:P-01";
const WATER = "readings:W-01";

/** The power bank's four channels, by their columns' keys. */
const POWER_KEYS = ["readings:P-01", "readings:P-02", "readings:P-03", "readings:P-04"];

/** The stations, by their keys, in the grid's order. */
const STATIONS = ["S-101", "S-102", "S-103", "S-104"];

/** A stand-in's width, px (the record recipe's `FOLD_WIDTH`). */
const FOLD_WIDTH = 140;

/** The type a part is set in: its family, size, weight, letter spacing in ems, case and ink. */
type Type = readonly [string, string, string, number, string, string];

/** The grid's column heads: each one's key, and where it stands across the header row. */
function headsAt(frame: Locator): Promise<{ key: string; x: number; width: number }[]> {
    return frame.evaluate((root) => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const row = root.querySelector('[data-record] [data-slot="headerRow"]')!.getBoundingClientRect();
        return [...root.querySelectorAll('[data-record] [data-slot="headerCell"][data-key]')].map((head) => {
            const b = head.getBoundingClientRect();
            return { key: head.getAttribute("data-key")!, x: half(b.left - row.left), width: half(b.width) };
        });
    });
}

/**
 * A group's label in the grid as the page draws it: what it is, what it says of itself, its words' type, its paper and
 * its corner, the chevron after its words, and the segment of the group row it stands in, across the header row.
 *
 * @param frame - The Record's frame
 * @param group - The group's label
 * @returns The label
 */
function labelAt(frame: Locator, group: string) {
    return frame.evaluate((root, name) => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const label = [...root.querySelectorAll('[data-record] [data-slot="groupLabel"]')].find((each) => (each.textContent ?? "").trim() === name)!;
        // A label's one child holds its words and, folded, the chevron after them: what the grid measures against the part
        // of the group in view (east-workspace#1915, B1-6). The words' own box is their text's.
        const held = label.querySelector(":scope > span");
        const chevron = held?.querySelector(":scope > svg") ?? null;
        const words = held === null || held.firstChild === null ? null : (() => {
            const range = document.createRange();
            range.selectNodeContents(held.firstChild!);
            return range.getBoundingClientRect();
        })();
        const s = getComputedStyle(label);
        const spacing = s.letterSpacing === "normal" ? 0 : Math.round(parseFloat(s.letterSpacing) / parseFloat(s.fontSize) * 100) / 100;
        const row = root.querySelector('[data-record] [data-slot="headerRow"]')!.getBoundingClientRect();
        const seg = label.closest('[data-slot="groupSeg"]')!.getBoundingClientRect();
        return {
            tag: label.tagName, toggle: label.hasAttribute("data-fold-toggle"), folded: label.hasAttribute("data-folded"), tab: (label as HTMLElement).tabIndex,
            expanded: label.getAttribute("aria-expanded"), name: label.getAttribute("aria-label"), title: label.getAttribute("title"),
            type: [s.fontFamily, s.fontSize, s.fontWeight, spacing, s.textTransform, s.color] as Type,
            bg: s.backgroundColor, radius: s.borderTopLeftRadius, cursor: s.cursor,
            chevron: chevron === null || words === null ? null : {
                icon: chevron.getAttribute("data-icon"), width: half(chevron.getBoundingClientRect().width), height: half(chevron.getBoundingClientRect().height),
                gap: half(chevron.getBoundingClientRect().left - words.right),
            },
            seg: { x: half(seg.left - row.left), width: half(seg.width) },
        };
    }, group);
}

/** A stand-in's cell as the page draws it. */
interface StandCell {
    readonly row: string;
    readonly text: string;
    readonly title: string | null;
    readonly x: number;
    readonly width: number;
    readonly bg: string;
    /** The rule at its left and at its right: width, style and colour. */
    readonly edges: readonly [string, string];
    readonly type: Type;
    readonly tnum: boolean;
    /** Whether its words stand in its middle, to the half pixel. */
    readonly centred: boolean;
    readonly cursor: string;
}

/**
 * A folded group's stand-in as the page draws it: its header — its box across the header row, its paper, its rules, its
 * button, the fold's icon, the count after it and how far the two stand from the middle — and its cell in every row.
 *
 * @param frame - The Record's frame
 * @param group - The group's id
 * @returns The stand-in; `null` while the group is not folded
 */
function standAt(frame: Locator, group: string) {
    return frame.evaluate((root, id) => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const type = (el: Element): Type => {
            const s = getComputedStyle(el);
            const spacing = s.letterSpacing === "normal" ? 0 : Math.round(parseFloat(s.letterSpacing) / parseFloat(s.fontSize) * 100) / 100;
            return [s.fontFamily, s.fontSize, s.fontWeight, spacing, s.textTransform, s.color];
        };
        const edges = (el: Element): [string, string] => {
            const s = getComputedStyle(el);
            return [`${s.borderLeftWidth} ${s.borderLeftStyle} ${s.borderLeftColor}`, `${s.borderRightWidth} ${s.borderRightStyle} ${s.borderRightColor}`];
        };
        const wordsOf = (el: Element) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getBoundingClientRect();
        };
        const head = root.querySelector(`[data-record] [data-slot="headerCell"][data-fold="${id}"]`);
        if (head === null) return null;
        const line = root.querySelector('[data-record] [data-slot="headerRow"]')!.getBoundingClientRect();
        const button = head.querySelector('[data-slot="foldButton"]')!;
        const icon = button.querySelector("svg")!;
        const count = button.querySelector("span")!;
        const h = head.getBoundingClientRect(), b = button.getBoundingClientRect(), i = icon.getBoundingClientRect(), c = count.getBoundingClientRect();
        const cells = [...root.querySelectorAll(`[data-record] [data-slot="row"] [data-slot="cell"][data-fold="${id}"]`)].map((cell): StandCell => {
            const box = cell.getBoundingClientRect(), words = wordsOf(cell), s = getComputedStyle(cell);
            return {
                row: cell.closest('[data-slot="row"]')!.getAttribute("data-row-id")!, text: (cell.textContent ?? "").trim(), title: cell.getAttribute("title"),
                x: half(box.left - line.left), width: half(box.width), bg: s.backgroundColor, edges: edges(cell), type: type(cell),
                tnum: s.fontFeatureSettings.includes("tnum"), centred: Math.abs((words.left + words.right) / 2 - (box.left + box.right) / 2) <= 0.5, cursor: s.cursor,
            };
        });
        return {
            head: {
                key: head.getAttribute("data-key"), x: half(h.left - line.left), width: half(h.width), height: half(h.height), rowHeight: half(line.height),
                bg: getComputedStyle(head).backgroundColor, edges: edges(head),
            },
            button: {
                name: button.getAttribute("aria-label"), title: button.getAttribute("title"), expanded: button.getAttribute("aria-expanded"), tab: (button as HTMLElement).tabIndex,
                width: half(b.width), height: half(b.height), cursor: getComputedStyle(button).cursor,
            },
            icon: { name: icon.getAttribute("data-icon"), width: half(i.width), height: half(i.height) },
            count: { text: count.textContent, type: type(count), gap: half(c.left - i.right) },
            // The icon and the count stand together in the button's middle: as far from its left as from its right.
            centred: Math.abs((i.left - b.left) - (b.right - c.right)) <= 0.5,
            cells,
        };
    }, group);
}

/** What a cell wears: its paper and its ring, once every change of the pointer's or of its state has played. */
async function wears(cell: Locator): Promise<{ bg: string; shadow: string }> {
    await played(cell);
    return cell.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, shadow: s.boxShadow };
    });
}

/**
 * What a cell wears marked as the grid marks it for a state the stations cannot reach — a number outside its bounds, a
 * field a new row still lacks, a conflict not yet chosen: the attribute set on it, measured, and taken off again.
 *
 * @param cell - The cell
 * @param state - The state's attribute
 * @returns Its paper and its ring while it is marked
 */
async function marked(cell: Locator, state: "data-required" | "data-bounds" | "data-conflict"): Promise<{ bg: string; shadow: string }> {
    await cell.evaluate((el, name) => el.setAttribute(name, ""), state);
    const worn = await wears(cell);
    await cell.evaluate((el, name) => el.removeAttribute(name), state);
    await played(cell);
    return worn;
}

/** The stations at a desktop's width, at rest: the example's entry and the Record's frame. */
async function openStations(page: Page, theme: "light" | "dark"): Promise<{ entry: Locator; frame: Locator }> {
    const entry = await visitBuilder(page, DESKTOP, RECORD_ROOT, theme);
    await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(frame, "a desktop's frame").not.toHaveAttribute("data-phone", "");
    return { entry, frame };
}

/** A group's label in the grid, by its words. */
const labelOf = (frame: Locator, group: string): Locator => frame.locator('[data-record] [data-slot="groupLabel"][data-fold-toggle]', { hasText: group });

/**
 * Brings a column's head into the grid's view. A group's label is drawn only over the part of its group in view
 * (east-workspace#1915, B1-6), so a group out of view is brought in before its label is pressed or hovered.
 *
 * @param page - The page
 * @param frame - The Record's frame
 * @param key - The column's key, or a stand-in's
 */
async function reach(page: Page, frame: Locator, key: string): Promise<void> {
    await frame.locator(`[data-record] [data-slot="headerCell"][data-key="${key}"]`).scrollIntoViewIfNeeded();
    await settled(page);
}

/**
 * Puts the grid back at its start, where the spec measures its heads: the title is held at the left while the grid
 * scrolls sideways (east-workspace#1915, B1), so its head stands elsewhere across the header row at any other scroll.
 *
 * @param page - The page
 * @param frame - The Record's frame
 */
async function home(page: Page, frame: Locator): Promise<void> {
    await frame.evaluate(async (root) => {
        root.querySelector("[data-record] [data-virtual-rows]")!.scrollLeft = 0;
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await settled(page);
}

/**
 * Whether a grid's rows all stand in its view: how many it draws, how many of them its view cuts at its foot, and how
 * far its rows scroll.
 *
 * @param frame - The Record's frame
 * @returns The rows drawn, the rows cut and the scroll's reach, px
 */
function rowsInView(frame: Locator): Promise<{ rows: number; cut: number; scrolls: number }> {
    return frame.locator('[data-record] [data-slot="row"]').first().evaluate((row) => {
        const scroll = row.closest("[data-virtual-rows]")!;
        const foot = scroll.getBoundingClientRect().top + scroll.clientTop + scroll.clientHeight;
        const rows = [...scroll.querySelectorAll('[data-slot="row"]')];
        return { rows: rows.length, cut: rows.filter((each) => each.getBoundingClientRect().bottom > foot + 0.5).length, scrolls: scroll.scrollHeight - scroll.clientHeight };
    });
}

for (const theme of LAYOUT_THEMES) {
    test(`a group folded from its label: one stand-in in its columns' place, 140 wide on the canvas between two subtle rules through the header and every row, the columns after it closed up — its header the fold's icon and the count in the header's voice, its cells the row's count centred in a number's voice, its label's chevron after its words, the label under the pointer on the canvas — and unfolded from its header (A7-1 – A7-3) (${theme}) @desktop`, async ({ page }) => {
        const { frame } = await openStations(page, theme);
        const v = await recordTheme(page);
        const rule = `1px solid ${v.c["border-subtle"]}`;

        // A7-3: open, the group's label is a button that says so, no tab stop, its words as built and no chevron.
        const open = await headsAt(frame);
        const voice: Type = [v.mono, v.size["label-xs"], "600", 0.14, "uppercase", v.c["fg-subtle"]];
        const first = open.find((head) => head.key === POWER)!;
        expect(open.filter((head) => POWER_KEYS.includes(head.key)).map((head) => head.width)).toEqual([112, 112, 112, 112]);
        expect(await labelAt(frame, "Power")).toEqual({
            tag: "BUTTON", toggle: true, folded: false, tab: -1, expanded: "true", name: "Fold Power", title: "Fold Power",
            type: voice, bg: CLEAR, radius: "4px", cursor: "pointer", chevron: null, seg: { x: first.x, width: 448 },
        });
        expect(await standAt(frame, POWER)).toBeNull();

        // The bank stands past the frame's right edge at rest, where no label is drawn: brought into view, its label is.
        await expect(labelOf(frame, "Power"), "out of view, the label is not drawn").toBeHidden();
        await reach(page, frame, POWER);
        await labelOf(frame, "Power").click();
        await settled(page);
        await page.mouse.move(-1, -1);
        await played(labelOf(frame, "Power"));
        await home(page, frame);

        // A7-1: the group keeps its place, its segment and its label over one column, the stand-in, 140 wide; none of its
        // columns is drawn, and the columns after it close up by what it gave back.
        const folded = await headsAt(frame);
        expect(folded.map((head) => head.key)).toEqual(open.map((head) => head.key).flatMap((key) => (key === POWER ? [`$fold:${POWER}`] : POWER_KEYS.includes(key) ? [] : [key])));
        expect(folded.find((head) => head.key === `$fold:${POWER}`)).toEqual({ key: `$fold:${POWER}`, x: first.x, width: FOLD_WIDTH });
        expect(folded.find((head) => head.key === WATER)!.x).toBe(open.find((head) => head.key === WATER)!.x - (448 - FOLD_WIDTH));
        // Folded, a 7px chevron stands 6 after the label's words.
        expect(await labelAt(frame, "Power")).toEqual({
            tag: "BUTTON", toggle: true, folded: true, tab: -1, expanded: "false", name: "Unfold Power", title: "Unfold Power",
            type: voice, bg: CLEAR, radius: "4px", cursor: "pointer", chevron: { icon: "chevron-right", width: 7, height: 7, gap: 6 }, seg: { x: first.x, width: FOLD_WIDTH },
        });

        // A7-2: the header — on the canvas between its rules, its button filling it, the fold's icon 9px, 4, then the columns
        // folded in the header's voice, the two in its middle.
        const stand = (await standAt(frame, POWER))!;
        expect(stand.head).toEqual({ key: `$fold:${POWER}`, x: first.x, width: FOLD_WIDTH, height: stand.head.rowHeight, rowHeight: stand.head.rowHeight, bg: v.c["bg-canvas"], edges: [rule, rule] });
        expect(stand.button).toEqual({
            name: "Power · 4 columns folded — unfold", title: "Power · 4 columns folded — unfold", expanded: "false", tab: -1,
            width: FOLD_WIDTH - 2, height: stand.head.rowHeight, cursor: "pointer",
        });
        expect(stand.icon).toEqual({ name: "up-right-and-down-left-from-center", width: 9, height: 9 });
        expect(stand.count).toEqual({ text: "4", type: [v.mono, v.size["label-sm"], "600", 0.1, "uppercase", v.c["fg-subtle"]], gap: 4 });
        expect(stand.centred).toBe(true);
        // … and each row's cell: under the header, between the same rules, how many of the row's four readings hold a value,
        // centred, mono 400 in tabular figures in the muted ink.
        expect(stand.cells).toEqual(STATIONS.map((row, i) => ({
            row, text: ["2 of 4", "1 of 4", "1 of 4", "1 of 4"][i], title: `Power · ${["2 of 4", "1 of 4", "1 of 4", "1 of 4"][i]}`, x: first.x, width: FOLD_WIDTH,
            bg: v.c["bg-canvas"], edges: [rule, rule], type: [v.mono, v.size["body-sm"], "400", 0, "none", v.c["fg-muted"]], tnum: true, centred: true, cursor: "pointer",
        })));

        // Under the pointer the label is on the canvas in the strong ink, its corner 4.
        await reach(page, frame, `$fold:${POWER}`);
        await labelOf(frame, "Power").hover();
        await played(labelOf(frame, "Power"));
        const under = await labelAt(frame, "Power");
        expect([under.bg, under.type[5], under.radius]).toEqual([v.c["bg-canvas"], v.c["fg-strong"], "4px"]);

        // A7-3: the stand-in's header unfolds: the group's columns back where they stood.
        await frame.locator(`[data-record] [data-slot="headerCell"][data-fold="${POWER}"] [data-slot="foldButton"]`).click();
        await settled(page);
        await home(page, frame);
        expect(await headsAt(frame)).toEqual(open);
        expect(await standAt(frame, POWER)).toBeNull();
    });

    test(`in the Columns pane a folded group's row at full strength, its Fold pressed in the brand on its tint and its count the columns folded, beside a group's Fold at rest and a hidden group's row at half strength — a group both folded and hidden is hidden, its Fold still pressed (A7-8, A7-9) (${theme}) @desktop`, async ({ page }) => {
        const { frame } = await openStations(page, theme);
        const v = await recordTheme(page);
        const pane = frame.locator('[data-frame-slot="start"]');
        await frame.getByRole("button", { name: "Expand Columns" }).click();
        await settled(page);

        /** A group's row of the pane: its count, its strength, its eye, and its Fold — what it says, its box, its icon and its colours. */
        const rowAt = (group: string) => pane.locator(`[data-record-columns-group="${group}"]`).evaluate((row) => {
            const half = (n: number) => Math.round(n * 2) / 2;
            const fold = row.querySelector("[data-record-columns-fold]")!;
            const eye = row.querySelector("[data-record-columns-eye]")!;
            const icon = fold.querySelector("svg")!;
            const f = fold.getBoundingClientRect(), s = getComputedStyle(fold);
            return {
                count: row.querySelector("[data-record-columns-count]")?.textContent ?? null, opacity: getComputedStyle(row).opacity, eye: eye.getAttribute("aria-checked"),
                fold: {
                    pressed: fold.getAttribute("aria-pressed"), name: fold.getAttribute("aria-label"), title: fold.getAttribute("title"),
                    box: `${half(f.width)}x${half(f.height)}`, icon: `${icon.getAttribute("data-icon")} ${half(icon.getBoundingClientRect().height)}`,
                    bg: s.backgroundColor, ink: s.color, radius: s.borderTopLeftRadius,
                    // Fold stands before the eye.
                    before: f.left < eye.getBoundingClientRect().left,
                },
            };
        });
        const atRest = (group: string) => ({
            pressed: "false", name: `Fold ${group}`, title: `Fold ${group}`, box: "24x24", icon: "down-left-and-up-right-to-center 9",
            bg: CLEAR, ink: v.c["fg-subtle"], radius: "4px", before: true,
        });
        const pressed = (group: string) => ({
            pressed: "true", name: `Unfold ${group}`, title: `Unfold ${group}`, box: "24x24", icon: "up-right-and-down-left-from-center 9",
            bg: v.c["brand-tint"], ink: v.c["brand-solid"], radius: "4px", before: true,
        });
        expect(await rowAt(POWER)).toEqual({ count: "4 of 4", opacity: "1", eye: "true", fold: atRest("Power") });

        // A7-9: folded from the pane, the row at full strength, its eye still on, its Fold pressed, its count the columns folded.
        const fold = pane.locator(`[data-record-columns-group="${POWER}"] [data-record-columns-fold]`);
        await fold.click();
        await settled(page);
        await page.mouse.move(-1, -1);
        await played(fold);
        expect(await rowAt(POWER)).toEqual({ count: "folded · 4", opacity: "1", eye: "true", fold: pressed("Power") });
        expect((await standAt(frame, POWER))?.count.text).toBe("4");
        // A hidden group's row beside it: at half strength, its Fold at rest.
        await pane.getByRole("checkbox", { name: "Show Water", exact: true }).click();
        await settled(page);
        await page.mouse.move(-1, -1);
        expect(await rowAt(WATER)).toEqual({ count: "hidden · 3", opacity: "0.5", eye: "false", fold: atRest("Water") });

        // A7-8: folded and hidden, the group is hidden — no stand-in in the grid — its Fold still pressed; shown again it is folded.
        const eye = pane.getByRole("checkbox", { name: "Show Power", exact: true });
        await eye.click();
        await settled(page);
        await page.mouse.move(-1, -1);
        await played(fold);
        expect(await rowAt(POWER)).toEqual({ count: "hidden · 4", opacity: "0.5", eye: "false", fold: pressed("Power") });
        expect(await standAt(frame, POWER)).toBeNull();
        await eye.click();
        await settled(page);
        expect([(await rowAt(POWER)).count, (await standAt(frame, POWER))?.count.text]).toEqual(["folded · 4", "4"]);
    });

    test(`a page with no Columns pane folds a group from its label and unfolds it from its stand-in's header, its rows all in view either way: the group row over its header takes none of them under the frame's foot (A7-3) (${theme}) @desktop`, async ({ page }) => {
        const entry = await visitBuilder(page, NONE, RECORD_ROOT, theme);
        await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
        const frame = entry.locator(RECORD_ROOT).first();
        await expect(frame.getByRole("button", { name: "Expand Columns" }), "no Columns pane").toHaveCount(0);
        const open = await headsAt(frame);
        expect(open.map((head) => head.key)).toEqual(["name", "site", "region", "serviced"]);
        // The four stations stand in the frame: none cut at its foot, nothing to scroll.
        expect(await rowsInView(frame)).toEqual({ rows: 4, cut: 0, scrolls: 0 });

        // Folded from its label: the stand-in after the title, 140 wide, the next column closed up to it.
        await labelOf(frame, "Where").click();
        await settled(page);
        const folded = await headsAt(frame);
        expect(folded.map((head) => head.key)).toEqual(["name", `$fold:${WHERE}`, "serviced"]);
        expect([folded[1]!.x, folded[1]!.width, folded[2]!.x]).toEqual([folded[0]!.x + folded[0]!.width, FOLD_WIDTH, folded[0]!.x + folded[0]!.width + FOLD_WIDTH]);
        expect((await standAt(frame, WHERE))!.cells.map((cell) => cell.text)).toEqual(["2 of 2", "2 of 2", "2 of 2", "2 of 2"]);
        expect(await rowsInView(frame)).toEqual({ rows: 4, cut: 0, scrolls: 0 });

        // … and unfolded from its header: the columns as they stood.
        await frame.locator(`[data-record] [data-slot="headerCell"][data-fold="${WHERE}"] [data-slot="foldButton"]`).click();
        await settled(page);
        expect([await headsAt(frame), await standAt(frame, WHERE), await rowsInView(frame)]).toEqual([open, null, { rows: 4, cut: 0, scrolls: 0 }]);
    });
}

for (const theme of RECORD_THEMES) {
    test(`a stand-in's cell wears what a cell wears, each state over its paper: the canvas at rest, the ring, an unsaved change on its row's draft wash, and the ring over the change — and, marked as the grid marks it, the warn wash of a number outside its bounds or a field still missing, and the conflict's ring, inside the keyboard's where it holds both (A7-5) (${theme}) @desktop`, async ({ page }) => {
        const { entry, frame } = await openStations(page, theme);
        const v = await recordTheme(page);
        const glow = "color-mix(in oklch, var(--chakra-colors-status-warn) 45%, transparent)";
        const conflict = await computed(page, "boxShadow", `inset 0 0 0 1px var(--chakra-colors-status-warn), inset 0 0 8px 0 ${glow}`);
        const conflictRinged = await computed(page, "boxShadow",
            `inset 0 0 0 2px var(--chakra-colors-brand-solid), inset 0 0 0 3px var(--chakra-colors-status-warn), inset 0 0 8px 2px ${glow}`);
        const stand = (row: string) => cellOf(entry, row, `$fold:${WHERE}`);

        // Ridge moved to another site, then its group folded: ⏎ took the ring a row down, so the fold leaves it on that row's
        // stand-in.
        await cellOf(entry, "S-101", "site").click();
        await page.keyboard.type("Northgate");
        await page.keyboard.press("Enter");
        await settled(page);
        await labelOf(frame, "Where").click();
        await settled(page);
        await page.mouse.move(-1, -1);

        // At rest: the canvas, no ring.
        await expect(stand("S-103")).toHaveAttribute("title", "Where · 2 of 2");
        expect(await wears(stand("S-103"))).toEqual({ bg: v.c["bg-canvas"], shadow: "none" });
        // The ring: the subtle paper and the inset focus ring.
        await expect(stand("S-102")).toHaveAttribute("data-active", "");
        expect(await wears(stand("S-102"))).toEqual({ bg: v.c["bg-subtle"], shadow: v.focusInset });
        // An unsaved change behind it: the brand tint, on its row's draft wash, and its title says so.
        await expect(stand("S-101")).toHaveAttribute("data-dirty", "");
        await expect(stand("S-101")).toHaveAttribute("title", "Where · 1 unsaved");
        expect(await wears(stand("S-101"))).toEqual({ bg: v.c["brand-tint"], shadow: "none" });
        await played(rowOf(entry, "S-101"));
        expect(await rowOf(entry, "S-101").evaluate((row) => [row.hasAttribute("data-draft"), getComputedStyle(row).backgroundColor])).toEqual([true, v.draftWash]);

        // Marked as the grid marks a stand-in over a number outside its bounds, or a field a new row still lacks: the 17% warn
        // wash over its paper …
        expect(await marked(stand("S-103"), "data-bounds")).toEqual({ bg: v.requiredWash, shadow: "none" });
        expect(await marked(stand("S-103"), "data-required")).toEqual({ bg: v.requiredWash, shadow: "none" });
        // … and over a conflict not yet chosen, the conflict's ring inside it, its paper as it was — over the tint where it
        // holds an unsaved change too.
        expect(await marked(stand("S-103"), "data-conflict")).toEqual({ bg: v.c["bg-canvas"], shadow: conflict });
        expect(await marked(stand("S-101"), "data-conflict")).toEqual({ bg: v.c["brand-tint"], shadow: conflict });

        // The ring over the change: the subtle paper and the focus ring, as on a cell — and with a conflict, the brand's 2px at
        // its edge with the warn just inside.
        await stand("S-101").click();
        await settled(page);
        await expect(stand("S-101")).toHaveAttribute("data-active", "");
        expect(await wears(stand("S-101"))).toEqual({ bg: v.c["bg-subtle"], shadow: v.focusInset });
        expect(await marked(stand("S-101"), "data-conflict")).toEqual({ bg: v.c["bg-subtle"], shadow: conflictRinged });
    });
}

/** The pager's readout over a phone's grid. */
const readoutOf = (frame: Locator): Promise<string> => frame.locator('[data-slot="pagerReadout"]').first().evaluate((el) => (el.textContent ?? "").trim());

/**
 * Where a finger lands about a group's label and about its stand-in's header, on a phone: the label's target hangs 44
 * down from the group row's top, about the label's middle, and the header's is its button, about its own — each point
 * 21px from the target's middle named by what it lands on: the group's `label`, its stand-in's `header`, or `other`.
 *
 * @param frame - A phone's frame
 * @param group - The group's label
 * @returns What each point lands on, about the label and — while the group is folded — about the header
 */
function fingersAt(frame: Locator, group: string) {
    return frame.evaluate((root, name) => {
        const label = [...root.querySelectorAll('[data-record] [data-slot="groupLabel"]')].find((each) => (each.textContent ?? "").trim() === name)!;
        const seg = label.closest('[data-slot="groupSeg"]')!;
        const line = label.closest('[data-slot="groupRow"]')!.getBoundingClientRect();
        const heads = [...root.querySelectorAll('[data-record] [data-slot="headerCell"][data-fold]')];
        // The stand-in under the label's segment: the one whose box the segment's lies over.
        const s = seg.getBoundingClientRect();
        const head = heads.find((each) => Math.abs(each.getBoundingClientRect().left - s.left) < 1) ?? null;
        const button = head?.querySelector('[data-slot="foldButton"]') ?? null;
        const lands = (x: number, y: number) => {
            const hit = document.elementFromPoint(x, y);
            return hit === null ? "nothing" : label.contains(hit) ? "label" : button !== null && button.contains(hit) ? "header" : "other";
        };
        const about = (x: number, y: number) => [[0, -21], [0, 21], [-21, 0], [21, 0]].map(([dx, dy]) => lands(x + dx!, y + dy!));
        const l = label.getBoundingClientRect(), b = button?.getBoundingClientRect();
        return {
            label: about(l.left + l.width / 2, line.top + 22),
            header: b === undefined ? null : about(b.left + b.width / 2, b.top + b.height / 2),
            headerBox: b === undefined ? null : [Math.round(b.width) >= 44, Math.round(b.height) >= 44],
        };
    }, group);
}

test("on a phone a group folds from its label and unfolds from its stand-in's header, each a finger's target: the stand-in one slot of the pager's window, which counts it as one (A7-10) @mobile", async ({ page }) => {
    const entry = await visitBuilder(page, PHONE, RECORD_ROOT, "light");
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(frame).toHaveAttribute("data-phone", "");
    await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
    // The pager pages the columns but the title, which stays pinned: the window opens on the Where group's two.
    expect(await readoutOf(frame)).toBe("Columns 1–2 of 27");
    const open = await headsAt(frame);
    const slot = open.find((head) => head.key === "site")!;

    // Open, the label's target hangs 44 down from the group row's top: a finger 21px from its middle lands on it.
    expect(await fingersAt(frame, "Where")).toEqual({ label: ["label", "label", "label", "label"], header: null, headerBox: null });

    await labelOf(frame, "Where").tap();
    await settled(page);
    // The stand-in is one slot of the window, where the group's first column stood, and the pager counts it as one.
    expect(await readoutOf(frame)).toBe("Columns 1–2 of 26");
    const stand = (await standAt(frame, WHERE))!;
    expect([stand.head.x, stand.head.width, stand.count.text, stand.cells.map((cell) => cell.text)]).toEqual([slot.x, slot.width, "2", ["2 of 2", "2 of 2", "2 of 2", "2 of 2"]]);
    // Folded, the header's button is 44 or more each way, and a finger 21px from its middle unfolds the group: it lands on
    // the button, or — at the button's top, where the label's target hangs over it — on the label, which unfolds it too.
    const fingers = await fingersAt(frame, "Where");
    expect(fingers.headerBox).toEqual([true, true]);
    expect(fingers.label).toEqual(["label", "label", "label", "label"]);
    expect(fingers.header!.every((landed) => landed === "header" || landed === "label"), fingers.header!.join(" ")).toBe(true);
    expect(fingers.header!.slice(1)).toEqual(["header", "header", "header"]);

    // A tap on the header unfolds: the window as it was.
    await frame.locator(`[data-record] [data-slot="headerCell"][data-fold="${WHERE}"] [data-slot="foldButton"]`).tap();
    await settled(page);
    expect([await readoutOf(frame), await standAt(frame, WHERE), await headsAt(frame)]).toEqual(["Columns 1–2 of 27", null, open]);
});
