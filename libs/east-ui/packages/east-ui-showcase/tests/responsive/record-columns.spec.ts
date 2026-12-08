/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Record's Columns pane (east-workspace#1844, A6), measured in the page.
 * The stations' example (`recordColumns`) in the desktop project's window,
 * whose frame lays the pane over main: collapsed, its rail counts the columns;
 * open, its tab, its search band and a 32px row a column in the grid's order —
 * each group's row over its columns, the bank of fourteen channels closed —
 * every eye named for its row and the title's held on. A column hidden: its row
 * at half strength, its group's eye mixed and its count, the tab and the grid
 * without it, the chip after the rail's slices and the pane's foot; a group's
 * eye showing and hiding its columns; the chip's press opening the pane, and
 * its ×, its Delete and the foot's Show all each showing every column. The
 * search: a group found keeps its row and opens, a query that finds nothing
 * says so, and Esc clears the query before it closes the pane. An issue in a
 * hidden column, flagged on its row, its group's and the chip and marked on the
 * collapsed rail; Go to issue showing the column again and ringing its cell.
 * The chip in the toolbar's row as the frame narrows, the pane pinned and then
 * over main. The phone's example (`recordColumnsMobile`): the strip's two tabs
 * keeping their icons at every width a phone's frame has; on a phone, the view
 * over the frame — a 44px row a column under each group's row, the title's eye
 * held — a column hidden there, the strip's count and the pager's, and the chip
 * a line of the Filters view.
 *
 * Run: `pnpm exec playwright test record-columns`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { frameAt, toolbarFaults } from "./builder-frame";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { CLEAR, RECORD_ROOT, cellOf, recordTheme, type RecordTheme } from "./record-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
import { token } from "./tokens";

/** The stations, at a desktop's width. */
const DESKTOP = "e3/record/record-columns/recordColumns";

/** The stations in a phone's frame. */
const PHONE = "e3/record/record-columns/recordColumnsMobile";

/** The hidden columns' chip, in the toolbar's row. */
const CHIP = '[data-frame-slot="toolbar"] [data-record-columns-chip]';

/** The fourteen channels of the climate bank, by their columns' keys. */
const CLIMATE = Array.from({ length: 14 }, (_, i) => `readings:C-${String(i + 1).padStart(2, "0")}`);

/** The pane's rows at rest, by their keys: the title, each group's row over its columns — the climate bank closed — and the column in no group. */
const AT_REST = [
    "name", "group:site", "site", "region", "group:serviced", "serviced", "interval", "active", "group:readings:C-01",
    "group:readings:P-01", "readings:P-01", "readings:P-02", "readings:P-03", "readings:P-04",
    "group:readings:W-01", "readings:W-01", "readings:W-02", "readings:W-03", "notes",
];

/** The eye's icon, in its 24px target (A6, as built). */
const EYE = "9px";

/** The type a part is set in: its family, size, weight, letter spacing in ems, case and ink. */
type Type = readonly [string, string, string, number, string, string];

/** The theme's values the pane is held to: the Record's, the faint ink a held eye takes and the warn a flag takes. */
interface Values extends RecordTheme {
    readonly faint: string;
    readonly warn: string;
}

/** The theme's values, as the page computes them. */
async function valuesOf(page: Page): Promise<Values> {
    return { ...await recordTheme(page), faint: await token(page, "fg-faint"), warn: await token(page, "status-warn") };
}

/** A row of the open pane as the page draws it. */
interface RowAt {
    /** The column's key, or `group:` and the group's id. */
    readonly key: string;
    readonly label: string;
    readonly count: string | null;
    /** A group's disclosure, `true` while open; `null` on a column's row. */
    readonly open: string | null;
    readonly eye: { readonly role: string | null; readonly checked: string | null; readonly held: boolean; readonly name: string | null; readonly box: string; readonly size: string; readonly ink: string };
    readonly flag: { readonly name: string | null; readonly size: string; readonly ink: string } | null;
    readonly height: number;
    readonly pad: string;
    readonly bg: string;
    readonly opacity: string;
    /** The rule under it: its width and colour. */
    readonly under: string;
    readonly type: Type;
    /** Whether its label's words run past what shows of them. */
    readonly cut: boolean;
    readonly countType: Type | null;
    readonly countNumerals: string | null;
}

/** The open pane as the page draws it. */
interface PaneAt {
    /** Its tab's words. */
    readonly tab: string;
    readonly search: { readonly height: number; readonly pad: string; readonly under: string; readonly placeholder: string | null; readonly value: string } | null;
    readonly rows: readonly RowAt[];
    readonly empty: { readonly text: string; readonly type: Type; readonly pad: string } | null;
    readonly foot: { readonly text: string; readonly height: number; readonly pad: string; readonly top: string; readonly note: Type; readonly action: Type; readonly title: string | null } | null;
    /** How far anything in it scrolls sideways, in px. */
    readonly sideways: number;
}

/**
 * The open pane as the page draws it: its tab's words, its search band, each row — its words, its eyes and its look —
 * its empty line, its foot, and how far anything in it scrolls sideways.
 *
 * @param pane - The frame's start pane
 * @returns What it draws
 */
function paneAt(pane: Locator): Promise<PaneAt> {
    return pane.evaluate((root): PaneAt => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const type = (el: Element): Type => {
            const s = getComputedStyle(el);
            const spacing = s.letterSpacing === "normal" ? 0 : Math.round(parseFloat(s.letterSpacing) / parseFloat(s.fontSize) * 100) / 100;
            return [s.fontFamily, s.fontSize, s.fontWeight, spacing, s.textTransform, s.color];
        };
        const rule = (el: Element, side: "Top" | "Bottom") => {
            const s = getComputedStyle(el);
            return side === "Top" ? `${s.borderTopWidth} ${s.borderTopColor}` : `${s.borderBottomWidth} ${s.borderBottomColor}`;
        };
        // Words run past what shows of them where they reach past their own box, or the box that clips them.
        const cut = (el: Element) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const words = range.getBoundingClientRect();
            return words.right > Math.min(el.getBoundingClientRect().right, el.parentElement!.getBoundingClientRect().right) + 0.5;
        };
        const tab = root.querySelector('[data-dock-row] [role="tab"]');
        const search = root.querySelector('[data-slot="pickSearch"]');
        const input = search?.querySelector("input") ?? null;
        const empty = root.querySelector('[data-slot="pickEmpty"]');
        const foot = root.querySelector("[data-record-columns-foot]");
        const action = foot?.querySelector("button") ?? null;
        const rows = [...root.querySelectorAll("[data-record-columns-row], [data-record-columns-group]")].map((row): RowAt => {
            const group = row.getAttribute("data-record-columns-group");
            // A column's label is its text's one span; a group's is in the disclosure that opens it.
            const label = row.querySelector(group === null ? ":scope > span > span" : ":scope > button > span > span")!;
            const count = row.querySelector("[data-record-columns-count]");
            const eye = row.querySelector("[data-record-columns-eye]")!;
            const flag = row.querySelector("[data-record-columns-flag]");
            const s = getComputedStyle(row), e = eye.getBoundingClientRect();
            return {
                key: group === null ? row.getAttribute("data-record-columns-row")! : `group:${group}`,
                label: label.textContent ?? "",
                count: count?.textContent ?? null,
                // A group's disclosure. A column's Hold opens a menu of its own, and is not one.
                open: row.querySelector("button[aria-expanded]:not([data-record-columns-hold])")?.getAttribute("aria-expanded") ?? null,
                eye: {
                    role: eye.getAttribute("role"), checked: eye.getAttribute("aria-checked"), held: eye.getAttribute("aria-disabled") === "true",
                    name: eye.getAttribute("aria-label"), box: `${half(e.width)}x${half(e.height)}`, size: getComputedStyle(eye).fontSize, ink: getComputedStyle(eye).color,
                },
                flag: flag === null ? null : { name: flag.getAttribute("aria-label"), size: getComputedStyle(flag).fontSize, ink: getComputedStyle(flag).color },
                height: half(row.getBoundingClientRect().height), pad: s.padding, bg: s.backgroundColor, opacity: s.opacity, under: rule(row, "Bottom"),
                type: type(label), cut: cut(label),
                countType: count === null ? null : type(count), countNumerals: count === null ? null : getComputedStyle(count).fontVariantNumeric,
            };
        });
        const scrollers = [root, ...root.querySelectorAll("*")].filter((el) => ["auto", "scroll"].includes(getComputedStyle(el).overflowX));
        return {
            tab: (tab?.textContent ?? "").replace(/\s+/g, " ").trim(),
            search: search === null ? null : {
                height: half(search.getBoundingClientRect().height), pad: getComputedStyle(search).padding, under: rule(search, "Bottom"),
                placeholder: input?.getAttribute("placeholder") ?? null, value: input?.value ?? "",
            },
            rows,
            empty: empty === null ? null : { text: empty.textContent ?? "", type: type(empty), pad: getComputedStyle(empty).padding },
            foot: foot === null || action === null ? null : {
                text: foot.textContent ?? "", height: half(foot.getBoundingClientRect().height), pad: getComputedStyle(foot).padding, top: rule(foot, "Top"),
                note: type(foot.firstElementChild!), action: type(action), title: action.getAttribute("title"),
            },
            sideways: Math.max(0, ...scrollers.map((el) => el.scrollWidth - el.clientWidth)),
        };
    });
}

/**
 * A row in words: its key and label, its count, whether its group is open, its flag and its eye's role and state —
 * `held` where nothing can change it.
 *
 * @param row - The row
 * @returns Its words
 */
function said(row: RowAt): string {
    const parts = [`${row.key} ${row.label}`];
    if (row.count !== null) parts.push(row.count);
    if (row.open !== null) parts.push(row.open === "true" ? "open" : "closed");
    if (row.flag !== null) parts.push(`flag ${row.flag.name}`);
    parts.push(`${row.eye.role} ${row.eye.checked}${row.eye.held ? " held" : ""}`);
    return parts.join(" · ");
}

/**
 * A row's look: its box, its paper, its strength and its rule, its label's type and whether it is cut, its count's type
 * and figures, its eye's target, icon and ink, and its flag's.
 *
 * @param row - The row
 * @returns Its look, as the spec compares it
 */
function drawn(row: RowAt) {
    return {
        key: row.key, height: row.height, pad: row.pad, bg: row.bg, opacity: row.opacity, under: row.under, type: row.type, cut: row.cut,
        count: row.countType === null ? null : [...row.countType, row.countNumerals],
        eye: `${row.eye.box} ${row.eye.size} ${row.eye.ink}`,
        flag: row.flag === null ? null : `${row.flag.size} ${row.flag.ink}`,
    };
}

/** A row's look, as the spec compares it. */
type Drawn = ReturnType<typeof drawn>;

/**
 * A column's row, shown: 32 tall on no paper under the subtle rule, its label in the body's face at 12.5 / 600 in ink,
 * its eye a 9px icon in a 24px target in the brand.
 */
function columnRow(v: Values, key: string): Drawn {
    return {
        key, height: 32, pad: "0px 14px", bg: CLEAR, opacity: "1", under: `1px ${v.c["border-subtle"]}`,
        type: [v.body, v.size["body-sm"], "600", 0, "none", v.c.fg], cut: false, count: null, eye: `24x24 ${EYE} ${v.c["brand-solid"]}`, flag: null,
    };
}

/**
 * A group's row, every column under it shown (A6, proposed): on the canvas, its label mono 10 / 600 at 0.14em in
 * capitals, its count mono 10.5 / 500 in the muted ink in tabular figures.
 */
function groupRow(v: Values, key: string): Drawn {
    return {
        ...columnRow(v, key), bg: v.c["bg-canvas"], type: [v.mono, v.size["label-sm"], "600", 0.14, "uppercase", v.c.fg],
        count: [v.mono, v.size["label-md"], "500", 0, "none", v.c["fg-muted"], "tabular-nums"],
    };
}

/** A row hidden — a column's, or a group's none of whose columns shows: at half strength on the subtle paper, its eye in the muted ink. */
function hiddenRow(v: Values, row: Drawn): Drawn {
    return { ...row, bg: v.c["bg-subtle"], opacity: "0.5", eye: `24x24 ${EYE} ${v.c["fg-muted"]}` };
}

/** The pane's rows at rest, as they look. */
function restRows(v: Values): Drawn[] {
    return AT_REST.map((key, i) => {
        const row = key.startsWith("group:") ? groupRow(v, key) : columnRow(v, key);
        // The title's eye is held on, in the faint ink; the last row has no rule under it.
        if (key === "name") return { ...row, eye: `24x24 ${EYE} ${v.faint}` };
        return i === AT_REST.length - 1 ? { ...row, under: `0px ${v.c["border-subtle"]}` } : row;
    });
}

/** The grid's column heads, by their words, in order: the columns it draws. */
function headsOf(frame: Locator): Promise<string[]> {
    return frame.evaluate((root) => [...root.querySelectorAll('[data-record] [data-slot="headerCell"]')]
        .map((head) => (head.textContent ?? "").trim()).filter((text) => text !== ""));
}

/** The grid's group row, by its labels: the groups it draws a segment for. */
function groupsOf(frame: Locator): Promise<string[]> {
    return frame.evaluate((root) => [...root.querySelectorAll('[data-record] [data-slot="groupLabel"]')]
        .map((label) => (label.textContent ?? "").trim()).filter((text) => text !== ""));
}

/**
 * The hidden columns' chip in the toolbar's row: the item it is in, its words, name and title, its height, whether it
 * lies in the row and is cut, the rail's icon before it, its flag and its ×.
 *
 * @param frame - The Record's frame
 * @returns The chip; `null` while it is not drawn
 */
function chipOf(frame: Locator) {
    return frame.evaluate((root) => {
        const chip = root.querySelector('[data-frame-slot="toolbar"] [data-record-columns-chip]');
        if (chip === null) return null;
        const icon = chip.previousElementSibling;
        const flag = chip.querySelector("[data-chip-flag]");
        const flagIcon = flag?.querySelector("svg") ?? null;
        const remove = chip.querySelector("[data-chip-remove]");
        const row = chip.closest("[data-toolbar]")!.getBoundingClientRect(), b = chip.getBoundingClientRect();
        return {
            item: chip.closest("[data-toolbar-item]")?.getAttribute("data-toolbar-item") ?? null,
            text: chip.textContent, name: chip.getAttribute("aria-label"), title: chip.getAttribute("title"),
            height: Math.round(b.height * 2) / 2, inRow: b.left >= row.left - 0.5 && b.right <= row.right + 0.5, cut: chip.scrollWidth > chip.clientWidth + 0.5,
            icon: icon === null ? null : `${icon.querySelector("svg")?.getAttribute("data-icon")} ${getComputedStyle(icon).color}`,
            flag: flag === null || flagIcon === null ? null : `${flag.textContent} ${flagIcon.getAttribute("data-icon")} ${getComputedStyle(flagIcon).color}`,
            remove: remove === null ? null : `${remove.getAttribute("title")} ${getComputedStyle(remove).color}`,
        };
    });
}

/**
 * The collapsed rail: its badge, its detail and its mark — what the mark says, its tone and its ink.
 *
 * @param pane - The frame's start pane
 * @returns The rail's parts; `null` for each not drawn
 */
function railOf(pane: Locator) {
    return pane.evaluate((root) => {
        const mark = root.querySelector("[data-dock-mark]");
        return {
            badge: root.querySelector("[data-dock-badge]")?.textContent ?? null,
            detail: root.querySelector("[data-dock-detail]")?.textContent ?? null,
            mark: mark === null ? null : `${mark.getAttribute("aria-label")} ${mark.getAttribute("data-tone")} ${getComputedStyle(mark).color}`,
        };
    });
}

/**
 * The pane strip's tabs: each one's key, whether its icon is drawn, and whether its label and its detail show whole,
 * not at all, or cut — a detail whole or not at all (`wholeOrNone`), its words wrapped below its one line where they do
 * not fit.
 *
 * @param frame - A phone's frame
 * @returns Each tab, in order
 */
function stripOf(frame: Locator) {
    return frame.evaluate((root) => [...root.querySelectorAll('[data-frame-slot="paneStrip"] [data-pane-tab]')].map((tab) => {
        const t = tab.getBoundingClientRect();
        // Across, the words stay inside their box and the tab; down, inside their box's one line, a pixel either way
        // for the glyphs' own box.
        const shows = (el: Element) => {
            const box = el.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(el);
            const words = range.getBoundingClientRect();
            if (words.width === 0 || words.top >= box.bottom - 1) return "none";
            const inside = words.left >= Math.max(box.left, t.left) - 0.5 && words.right <= Math.min(box.right, t.right) + 0.5
                && words.top >= box.top - 1 && words.bottom <= box.bottom + 1;
            return inside ? "whole" : "cut";
        };
        const parts = [...tab.children];
        const icon = parts.find((el) => el.querySelector("svg") !== null && el.textContent === "") ?? null;
        const [label, detail] = parts.filter((el) => el !== icon && (el.textContent ?? "") !== "");
        return {
            key: tab.getAttribute("data-pane-tab"),
            icon: icon === null ? "none" : getComputedStyle(icon).display === "none" || icon.getBoundingClientRect().width === 0 ? "hidden" : "drawn",
            label: label === undefined ? null : `${label.textContent} ${shows(label)}`,
            detail: detail === undefined ? null : `${detail.textContent} ${shows(detail)}`,
        };
    }));
}

/** The stations at a desktop's width, at rest: the example's entry, the Record's frame and its start pane. */
async function openStations(page: Page, theme: (typeof LAYOUT_THEMES)[number]): Promise<{ entry: Locator; frame: Locator; pane: Locator }> {
    const entry = await visitBuilder(page, DESKTOP, RECORD_ROOT, theme);
    await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(frame, "a desktop's frame").not.toHaveAttribute("data-phone", "");
    return { entry, frame, pane: frame.locator('[data-frame-slot="start"]') };
}

for (const theme of LAYOUT_THEMES) {
    test(`the Columns pane collapsed, then open: the rail counting the columns, then the tab, the search band and a row a column in the grid's order — each group's row over its columns, the bank of fourteen closed — every eye named for its row and the title's held on (A6-1 – A6-8) (${theme}) @desktop`, async ({ page }) => {
        const { entry, frame, pane } = await openStations(page, theme);
        const v = await valuesOf(page);

        // A6-1: collapsed at first, its 44px rail counting every column, the title's among them; nothing hidden, so no
        // detail, no mark and no chip.
        const rail = (await frameAt(entry)).start!;
        expect([rail.collapsed, rail.slot.w]).toEqual([true, 44]);
        expect(await railOf(pane)).toEqual({ badge: "28", detail: null, mark: null });
        await expect(frame.locator(CHIP)).toHaveCount(0);
        expect(await headsOf(frame)).toHaveLength(28);

        // Open, it lies over main, 272 wide: main has no room beside it in this window.
        await frame.getByRole("button", { name: "Expand Columns" }).click();
        await settled(page);
        const open = (await frameAt(entry)).start!;
        expect([open.mode, open.collapsed, open.sheet.w]).toEqual(["overlay", false, 272]);
        let at = await paneAt(pane);
        // A6-6: one tab, Columns, counting every column.
        expect(at.tab).toBe("Columns 28");
        // The search band over the rows, ruled under.
        expect(at.search).toEqual({ height: 45, pad: "8px 14px", under: `1px ${v.c["border-subtle"]}`, placeholder: "Search columns", value: "" });
        // A6-2 – A6-5, A6-8: the title first, its eye held on; each group's row, its count and its columns under it, the
        // bank of more than twelve closed; then the column in no group.
        expect(at.rows.map(said)).toEqual([
            "name Station · switch true held",
            "group:site Where · 2 of 2 · open · checkbox true",
            "site Site · switch true",
            "region Region · switch true",
            "group:serviced Service · 3 of 3 · open · checkbox true",
            "serviced Serviced · switch true",
            "interval Every (days) · switch true",
            "active In service · switch true",
            "group:readings:C-01 Climate · 14 of 14 · closed · checkbox true",
            "group:readings:P-01 Power · 4 of 4 · open · checkbox true",
            "readings:P-01 Battery · switch true",
            "readings:P-02 Panel · switch true",
            "readings:P-03 Load · switch true",
            "readings:P-04 Charge · switch true",
            "group:readings:W-01 Water · 3 of 3 · open · checkbox true",
            "readings:W-01 Level · switch true",
            "readings:W-02 Flow · switch true",
            "readings:W-03 Turbidity · switch true",
            "notes Notes · switch true",
        ]);
        // Every eye is named for its row, whatever its state.
        expect(at.rows.map((row) => row.eye.name)).toEqual(at.rows.map((row) => `Show ${row.label}`));
        expect(at.rows.map(drawn)).toEqual(restRows(v));
        expect([at.empty, at.foot, at.sideways]).toEqual([null, null, 0]);

        // A6-8: the bank's disclosure opens it in the pane alone, its fourteen channels under its row — and closes it.
        const climate = pane.locator('[data-record-columns-group="readings:C-01"] button[aria-expanded]');
        await climate.click();
        await settled(page);
        at = await paneAt(pane);
        expect(at.rows.map((row) => row.key)).toEqual([...AT_REST.slice(0, 9), ...CLIMATE, ...AT_REST.slice(9)]);
        expect(said(at.rows[8]!)).toBe("group:readings:C-01 Climate · 14 of 14 · open · checkbox true");
        expect(at.rows.slice(9, 23).map((row) => [row.label, row.cut])).toEqual(["Air temp N", "Air temp S", "Air temp E", "Air temp W",
            "Humidity N", "Humidity S", "Humidity E", "Humidity W", "Wind speed", "Wind gust", "Pressure", "Rainfall", "Solar", "UV index"].map((label) => [label, false]));
        expect([(await headsOf(frame)).length, await groupsOf(frame)]).toEqual([28, ["Where", "Service", "Climate", "Power", "Water"]]);
        await climate.click();
        await settled(page);
        expect((await paneAt(pane)).rows.map((row) => row.key)).toEqual(AT_REST);
    });

    test(`a column hidden: its row at half strength, its group's eye mixed and counted, the tab and the grid without it, the chip after the rail's slices and the pane's foot — then a group's eye showing and hiding its columns, the chip's press opening the pane, and its ×, its Delete and the foot's Show all each showing every column (A6-3, A6-6, A6-9, A6-10) (${theme}) @desktop`, async ({ page }) => {
        const { entry, frame, pane } = await openStations(page, theme);
        const v = await valuesOf(page);
        await frame.getByRole("button", { name: "Expand Columns" }).click();
        await settled(page);
        await pane.getByRole("switch", { name: "Show Site", exact: true }).click();
        await settled(page);
        let at = await paneAt(pane);
        const row = (key: string) => at.rows.find((each) => each.key === key)!;

        // A6-3: the row at half strength, its eye off; its group's eye mixed, the open eye in the muted ink, its count the
        // columns shown of its columns.
        expect([said(row("group:site")), said(row("site"))]).toEqual(["group:site Where · 1 of 2 · open · checkbox mixed", "site Site · switch false"]);
        expect(drawn(row("site"))).toEqual(hiddenRow(v, columnRow(v, "site")));
        expect(drawn(row("group:site"))).toEqual({ ...groupRow(v, "group:site"), eye: `24x24 ${EYE} ${v.c["fg-muted"]}` });
        // A6-6: the tab counts the columns shown of all of them, and the grid closes up over Site.
        expect(at.tab).toBe("Columns 27 of 28");
        const heads = await headsOf(frame);
        expect([heads.length, heads.includes("Site")]).toEqual([27, false]);
        // A6-9: the chip after the rail's slices — the slashed eye, `1 hidden`, its × named Show all columns — and the foot:
        // its note, then SHOW ALL in the brand.
        expect(await chipOf(frame)).toEqual({
            item: "record-slices", text: "1 hidden", name: "1 column hidden, open the Columns pane", title: "1 hidden", height: 28, inRow: true, cut: false,
            icon: `eye-slash ${v.c["fg-subtle"]}`, flag: null, remove: `Show all columns ${v.c["brand-solid"]}`,
        });
        expect(at.foot).toEqual({
            text: "1 hidden · Show all", height: 36, pad: "10px 14px", top: `1px ${v.c["border-subtle"]}`,
            note: [v.mono, v.size["label-sm"], "400", 0, "none", v.c["fg-subtle"]],
            action: [v.mono, v.size["label-sm"], "600", 0.14, "uppercase", v.c["brand-solid"]], title: "Show all columns",
        });

        // A6-3: a mixed group's eye shows every column under it — nothing hidden, no chip and no foot …
        const where = pane.getByRole("checkbox", { name: "Show Where", exact: true });
        await where.click();
        await settled(page);
        at = await paneAt(pane);
        expect([said(row("group:site")), at.foot, await chipOf(frame)]).toEqual(["group:site Where · 2 of 2 · open · checkbox true", null, null]);
        // … and a whole group's hides them all: `hidden · 2`, its row at half strength, its segment gone from the grid.
        await where.click();
        await settled(page);
        at = await paneAt(pane);
        expect(said(row("group:site"))).toBe("group:site Where · hidden · 2 · open · checkbox false");
        expect(drawn(row("group:site"))).toEqual(hiddenRow(v, groupRow(v, "group:site")));
        expect(await groupsOf(frame)).toEqual(["Service", "Climate", "Power", "Water"]);
        expect([(await chipOf(frame))?.text, (await chipOf(frame))?.name]).toEqual(["2 hidden", "2 columns hidden, open the Columns pane"]);

        // A6-10: the chip's × shows every column in one step.
        await frame.locator(`${CHIP} [data-chip-remove]`).click();
        await settled(page);
        expect([(await headsOf(frame)).length, await chipOf(frame), (await paneAt(pane)).tab]).toEqual([28, null, "Columns 28"]);

        // … and so does the foot's Show all.
        await pane.getByRole("switch", { name: "Show Region", exact: true }).click();
        await settled(page);
        await pane.locator("[data-record-columns-foot] button").click();
        await settled(page);
        expect([(await headsOf(frame)).length, await chipOf(frame), (await paneAt(pane)).foot]).toEqual([28, null, null]);

        // A6-10: a press on the chip's body opens the pane …
        await pane.getByRole("switch", { name: "Show Region", exact: true }).click();
        await settled(page);
        await frame.getByRole("button", { name: "Collapse Columns" }).click();
        await settled(page);
        expect((await frameAt(entry)).start?.collapsed).toBe(true);
        await frame.locator(CHIP).click();
        await settled(page);
        expect((await frameAt(entry)).start?.collapsed).toBe(false);
        // … and Delete on it shows every column, and deletes no row.
        await frame.locator(CHIP).focus();
        await page.keyboard.press("Delete");
        await settled(page);
        expect([(await headsOf(frame)).length, await chipOf(frame)]).toEqual([28, null]);
        await expect(frame.locator('[data-record] [data-slot="row"]')).toHaveCount(4);
    });

    test(`the pane's search: a group found keeps its row and opens, a query that finds nothing says so on the Pick panel's empty line, and Esc clears the query before it closes the pane (A6-6, A6-7) (${theme}) @desktop`, async ({ page }) => {
        const { entry, frame, pane } = await openStations(page, theme);
        const v = await valuesOf(page);
        await frame.getByRole("button", { name: "Expand Columns" }).click();
        await settled(page);
        const search = pane.getByRole("textbox", { name: "Search columns" });

        // A6-7: a group's label found keeps its row, open, counting its matches, its columns under it.
        await search.fill("serv");
        await settled(page);
        expect((await paneAt(pane)).rows.map(said)).toEqual([
            "group:serviced Service · 3 match of 3 · open · checkbox true",
            "serviced Serviced · switch true",
            "interval Every (days) · switch true",
            "active In service · switch true",
        ]);
        // The bank closed at rest opens on its channels found, its count their matches of its columns.
        await search.fill("air");
        await settled(page);
        expect((await paneAt(pane)).rows.map(said)).toEqual([
            "group:readings:C-01 Climate · 4 match of 14 · open · checkbox true",
            "readings:C-01 Air temp N · switch true",
            "readings:C-02 Air temp S · switch true",
            "readings:C-03 Air temp E · switch true",
            "readings:C-04 Air temp W · switch true",
        ]);
        // Nothing found: the Pick panel's empty line, mono 10.5 in the muted ink.
        await search.fill("cyann");
        await settled(page);
        const none = await paneAt(pane);
        expect([none.rows, none.empty]).toEqual([[], { text: 'No columns match "cyann"', type: [v.mono, v.size["label-md"], "400", 0, "none", v.c["fg-muted"]], pad: "12px 14px" }]);

        // Esc clears the query, the pane open on its rows at rest …
        await search.press("Escape");
        await settled(page);
        const cleared = await paneAt(pane);
        expect([cleared.search?.value, cleared.rows.map((row) => row.key), (await frameAt(entry)).start?.collapsed]).toEqual(["", AT_REST, false]);
        // … and then closes the pane laid over main, the keyboard on its rail.
        await page.keyboard.press("Escape");
        await settled(page);
        expect((await frameAt(entry)).start?.collapsed).toBe(true);
        expect(await pane.evaluate((root) => root.contains(document.activeElement))).toBe(true);
    });

    test(`an issue in a hidden column: flagged on its row, its group's and the chip, the collapsed rail saying the columns shown and marking the issue — and Go to issue shows the column again and rings its cell (A6-13, A6-14) (${theme}) @desktop`, async ({ page }) => {
        const { entry, frame, pane } = await openStations(page, theme);
        const v = await valuesOf(page);
        // Ridge serviced every 0 days: `ready` says to give one day or more.
        await cellOf(entry, "S-101", "interval").click();
        await page.keyboard.type("0");
        await page.keyboard.press("Enter");
        await settled(page);
        await frame.getByRole("button", { name: "Expand Columns" }).click();
        await settled(page);
        await pane.getByRole("switch", { name: "Show Every (days)", exact: true }).click();
        await settled(page);

        // A6-13: the column's row and its group's flagged in the warn, named for the issue.
        const at = await paneAt(pane);
        const row = (key: string) => at.rows.find((each) => each.key === key)!;
        expect([said(row("group:serviced")), said(row("interval"))])
            .toEqual(["group:serviced Service · 2 of 3 · open · flag 1 issue · checkbox mixed", "interval Every (days) · flag 1 issue · switch false"]);
        expect([drawn(row("group:serviced")).flag, drawn(row("interval")).flag]).toEqual([`10px ${v.warn}`, `10px ${v.warn}`]);
        // … and the chip adds it after a `·`, its mark in the warn, and says it in its name.
        expect(await chipOf(frame)).toEqual({
            item: "record-slices", text: "1 hidden·1 issue", name: "1 column hidden, 1 issue, open the Columns pane", title: "1 hidden", height: 28, inRow: true, cut: false,
            icon: `eye-slash ${v.c["fg-subtle"]}`, flag: `·1 issue triangle-exclamation ${v.warn}`, remove: `Show all columns ${v.c["brand-solid"]}`,
        });
        // Collapsed, the rail counts the columns shown, says so of all of them, and takes the dock's mark.
        await frame.getByRole("button", { name: "Collapse Columns" }).click();
        await settled(page);
        expect(await railOf(pane)).toEqual({ badge: "27", detail: "27 of 28 shown", mark: `1 issue in a hidden column warning ${v.warn}` });

        // A6-14: Go to issue, from the inspector's Issues, shows the column again and rings its cell.
        await frame.getByRole("button", { name: "Expand Inspector" }).click();
        await settled(page);
        const end = frame.locator('[data-frame-slot="end"]');
        await end.getByRole("tab", { name: /^Issues/ }).click();
        await end.locator("[data-inspector-issue]", { hasText: "Ridge · Every (days)" }).first().click();
        await settled(page);
        await expect(cellOf(entry, "S-101", "interval")).toHaveAttribute("data-active", "");
        const heads = await headsOf(frame);
        expect([heads.length, heads.includes("Every (days)"), await chipOf(frame), await railOf(pane)]).toEqual([28, true, null, { badge: "28", detail: null, mark: null }]);
    });

    test(`the chip in the toolbar's row as the frame narrows: the row whole and the chip in it, whole, at every width — the pane pinned beside main at 1024 and wider, over main at 768 and narrower (A6-9) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 2100, height: 900 });
        const { entry, frame, pane } = await openStations(page, theme);
        await frame.getByRole("button", { name: "Expand Columns" }).click();
        await settled(page);
        await pane.getByRole("switch", { name: "Show Site", exact: true }).click();
        await settled(page);
        for (const [width, mode, collapsed, w] of [[1440, "pinned", false, 272], [1024, "pinned", false, 272], [768, "overlay", true, 44], [640, "overlay", true, 44], [600, "overlay", true, 44], [561, "overlay", true, 44]] as const) {
            await sizeBuilder(page, entry, RECORD_ROOT, width);
            const start = (await frameAt(entry)).start!;
            expect([start.mode, start.collapsed, start.slot.w], `at ${width}`).toEqual([mode, collapsed, w]);
            expect(await toolbarFaults(frame), `at ${width}`).toEqual([]);
            const chip = await chipOf(frame);
            expect([chip?.item, chip?.text, chip?.inRow, chip?.cut], `at ${width}`).toEqual(["record-slices", "1 hidden", true, false]);
        }
    });

    test(`the phone's strip at every width a phone's frame has: the Columns tab before the Inspector's, each keeping its icon — two tabs, not three — its label whole, and the Columns detail whole, or not drawn at all (A6-15) (${theme}) @desktop`, async ({ page }) => {
        const entry = await visitBuilder(page, PHONE, RECORD_ROOT, theme);
        const frame = entry.locator(RECORD_ROOT).first();
        await expect(frame).toHaveAttribute("data-phone", "");
        for (const width of [294, 324, 359, 360, 390]) {
            await sizeBuilder(page, entry, RECORD_ROOT, width);
            // Whole wherever a phone of 390 or wider holds the frame; on a narrower one, whole or not drawn.
            const detail = width >= 320 ? "28 of 28 whole" : expect.stringMatching(/^28 of 28 (whole|none)$/);
            expect(await stripOf(frame), `at ${width}`).toEqual([
                { key: "start:columns", icon: "drawn", label: "Columns whole", detail },
                { key: "end", icon: "drawn", label: "Inspector whole", detail: null },
            ]);
        }
    });
}

/** A row of a phone's view of the columns, as the page draws it. */
interface PhoneRowAt {
    /** The column's key, or `group:` and the group's id. */
    readonly key: string;
    readonly label: string;
    readonly count: string | null;
    readonly off: boolean;
    readonly height: number;
    readonly bg: string;
    readonly opacity: string;
    readonly type: Type;
    readonly eye: { readonly role: string | null; readonly checked: string | null; readonly held: boolean; readonly name: string | null; readonly width: number; readonly height: number; readonly hit: boolean };
    /** The row's press, which goes to the column: its name and height. */
    readonly go: { readonly name: string | null; readonly height: number; readonly hit: boolean } | null;
}

/**
 * A phone's view of the columns, open: the box it lies in, the hint over it, each row — its words, its look, its eye
 * and its press, each a target a finger lands in 21px from its middle — and how far the list scrolls sideways.
 *
 * @param frame - A phone's frame
 * @returns The view
 */
function phoneViewOf(frame: Locator) {
    return frame.evaluate((root) => {
        const list = root.querySelector("[data-sheet-phone-list]")!;
        const drawer = list.closest("[data-frame-drawer]");
        const half = (n: number) => Math.round(n * 2) / 2;
        const type = (el: Element): Type => {
            const s = getComputedStyle(el);
            const spacing = s.letterSpacing === "normal" ? 0 : Math.round(parseFloat(s.letterSpacing) / parseFloat(s.fontSize) * 100) / 100;
            return [s.fontFamily, s.fontSize, s.fontWeight, spacing, s.textTransform, s.color];
        };
        // A target a finger lands in: the control under each point 21px from its middle, once brought into view.
        const lands = (el: Element) => {
            el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
            const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
            return [[0, -21], [0, 21], [-21, 0], [21, 0]].every(([dx, dy]) => {
                const hit = document.elementFromPoint(x + dx!, y + dy!);
                return hit !== null && el.contains(hit);
            });
        };
        const rows = [...list.querySelectorAll("[data-sheet-phone-row], [data-sheet-phone-group]")].map((row): PhoneRowAt => {
            const group = row.getAttribute("data-sheet-phone-group");
            const leaves = [...row.querySelectorAll("span")].filter((span) => span.children.length === 0 && (span.textContent ?? "").trim() !== "");
            const eye = row.querySelector("[data-sheet-phone-eye]")!;
            const go = row.querySelector("button:not([data-sheet-phone-eye])");
            const s = getComputedStyle(row), e = eye.getBoundingClientRect();
            return {
                key: group === null ? row.getAttribute("data-sheet-phone-row")! : `group:${group}`,
                label: leaves[0]?.textContent ?? "", count: group === null ? null : leaves[1]?.textContent ?? null,
                off: row.hasAttribute("data-off"), height: half(row.getBoundingClientRect().height), bg: s.backgroundColor, opacity: s.opacity, type: type(leaves[0]!),
                eye: {
                    role: eye.getAttribute("role"), checked: eye.getAttribute("aria-checked"), held: eye.getAttribute("aria-disabled") === "true",
                    name: eye.getAttribute("aria-label"), width: half(e.width), height: half(e.height), hit: group === null ? lands(eye) : true,
                },
                go: go === null ? null : { name: go.getAttribute("aria-label"), height: half(go.getBoundingClientRect().height), hit: lands(go) },
            };
        });
        const f = root.getBoundingClientRect(), d = drawer?.getBoundingClientRect();
        return {
            open: drawer !== null && drawer.hasAttribute("data-open"),
            over: d !== undefined && Math.abs(d.left - f.left) < 0.5 && Math.abs(d.right - f.right) < 0.5 && Math.abs(d.top - f.top) < 0.5 && Math.abs(d.bottom - f.bottom) < 0.5,
            hint: root.querySelector("[data-sheet-phone-hint]")?.textContent ?? null,
            rows,
            sideways: list.scrollWidth - list.clientWidth,
        };
    });
}

/** The pager's readout over a phone's grid. */
const readoutOf = (frame: Locator): Promise<string> => frame.locator('[data-slot="pagerReadout"]').first().evaluate((el) => (el.textContent ?? "").trim());

test("on a phone: the strip's Columns tab before the Inspector's, its detail the columns shown; its view over the whole frame — the hint, a 44px row a column under each group's 36px row, the title's eye held, each eye and each press a finger's target — a column hidden there, the strip's count and the pager's, and the chip a line of the Filters view (A6-15) @mobile", async ({ page }) => {
    const entry = await visitBuilder(page, PHONE, RECORD_ROOT, "light");
    const v = await valuesOf(page);
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(frame).toHaveAttribute("data-phone", "");
    expect(await stripOf(frame)).toEqual([
        { key: "start:columns", icon: "drawn", label: "Columns whole", detail: "28 of 28 whole" },
        { key: "end", icon: "drawn", label: "Inspector whole", detail: null },
    ]);
    // The pager pages the columns but the title, which stays pinned.
    expect(await readoutOf(frame)).toBe("Columns 1–2 of 27");

    // A tap opens the view over the whole frame, the strip's tab selected while it is open.
    await frame.locator('[data-pane-tab="start:columns"]').tap();
    await settled(page);
    await expect(frame.locator('[data-pane-tab="start:columns"]')).toHaveAttribute("aria-selected", "true");
    let view = await phoneViewOf(frame);
    expect([view.open, view.over, view.hint, view.sideways]).toEqual([true, true, "Station stays pinned. Tap a column to go to it.", 0]);
    // Every group open, every column under its group's row.
    const keys = [...AT_REST.slice(0, 9), ...CLIMATE, ...AT_REST.slice(9)];
    expect(view.rows.map((row) => row.key)).toEqual(keys);
    expect(view.rows.filter((row) => row.key.startsWith("group:")).map((row) => `${row.label} ${row.count} ${row.eye.role} ${row.eye.checked}`))
        .toEqual(["Where 2 of 2 checkbox true", "Service 3 of 3 checkbox true", "Climate 14 of 14 checkbox true", "Power 4 of 4 checkbox true", "Water 3 of 3 checkbox true"]);
    // The title's eye held on, named for its pin; every other eye named for its row.
    expect(view.rows.map((row) => row.eye.name)).toEqual(view.rows.map((row) => (row.key === "name" ? "Station stays: the column a phone pins" : `Show ${row.label}`)));
    expect(view.rows.filter((row) => !row.key.startsWith("group:")).map((row) => `${row.eye.role} ${row.eye.checked}${row.eye.held ? " held" : ""}`))
        .toEqual(keys.filter((key) => !key.startsWith("group:")).map((key) => (key === "name" ? "switch true held" : "switch true")));
    // A column's row 44 tall in the body's face at 13 in ink, its press going to it and its eye each a finger's target; a
    // group's row 36 tall on the canvas, its label mono 10 / 600 at 0.14em in capitals in the subtle ink.
    for (const row of view.rows) {
        if (row.key.startsWith("group:")) {
            expect([row.key, row.height, row.bg, row.type, row.go]).toEqual([row.key, 36, v.c["bg-canvas"], [v.mono, v.size["label-sm"], "600", 0.14, "uppercase", v.c["fg-subtle"]], null]);
        } else {
            expect([row.key, row.height, row.type, row.eye.width >= 44, row.eye.height >= 43, row.eye.hit, row.go])
                .toEqual([row.key, 44, [v.body, v.size.body, "400", 0, "none", v.c.fg], true, true, true, { name: `Go to ${row.label}`, height: 43, hit: true }]);
        }
    }

    // A column hidden there: its row at 60%, its group's eye mixed, its count the columns shown.
    await frame.getByRole("switch", { name: "Show Site", exact: true }).tap();
    await settled(page);
    view = await phoneViewOf(frame);
    const row = (key: string) => view.rows.find((each) => each.key === key)!;
    expect([row("site").off, row("site").opacity, row("site").eye.checked, row("group:site").count, row("group:site").eye.checked]).toEqual([true, "0.6", "false", "1 of 2", "mixed"]);

    // Closed, the strip says the columns shown of all of them, and the pager pages only those shown.
    await frame.getByRole("button", { name: "Collapse Columns" }).tap();
    await settled(page);
    expect((await stripOf(frame))[0]).toEqual({ key: "start:columns", icon: "drawn", label: "Columns whole", detail: "27 of 28 whole" });
    expect(await readoutOf(frame)).toBe("Columns 1–2 of 26");

    // The chip folds into the Filters view as a line of its own, under the subtle rule.
    await frame.locator('[data-frame-slot="toolbar"] [data-slot="railTrigger"]:not([data-record-columns-chip])').first().tap();
    await settled(page);
    const filters = page.locator("[data-slice-filters-view]");
    await expect(filters).toBeVisible();
    const line = await filters.evaluate((root) => {
        const el = root.querySelector('[data-slice-line="record:columns-hidden"]');
        const s = el === null ? null : getComputedStyle(el);
        return {
            lines: [...root.querySelectorAll("[data-slice-line]")].map((each) => each.getAttribute("data-slice-line")),
            height: el === null ? null : Math.round(el.getBoundingClientRect().height * 2) / 2, pad: s?.padding ?? null, under: s === null ? null : `${s.borderBottomWidth} ${s.borderBottomColor}`,
            chip: el?.querySelector("[data-record-columns-chip]")?.textContent ?? null,
        };
    });
    expect(line).toEqual({ lines: ["record:columns-hidden"], height: 44, pad: "0px 16px", under: `1px ${v.c["border-subtle"]}`, chip: "1 hidden" });
});
