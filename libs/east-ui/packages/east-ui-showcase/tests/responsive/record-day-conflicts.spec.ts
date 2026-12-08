/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A conflict on a cell from data (east-workspace#1915, B3), measured in the
 * page on the in-page e3. A crew's planned hours (`recordDayPicker`): a crew
 * member's Monday hours on a machine typed here, then saved otherwise by
 * another session through the crew's patch door — a conflict at an item of
 * their plan, which names neither the machine's column nor the day.
 *
 * At a desktop's width, in both themes: at the day both changed the machine's
 * cell wears the conflict's ring over its unsaved change, and says so; the
 * banner, the history's conflicts button and Save's hold are as for any
 * conflict. The conflict's card says where it is as the grid does — the line,
 * the machine, the day as the picker writes it — in the label's voice, the
 * row's name and Go to on one line over it. At another day no cell wears the
 * ring, the row keeps its draft wash and the picker its pending dot; the
 * label ends `not shown` in the warning's ink, in the label's own voice, and
 * the link names the day, whole, on the head's one line, the card no wider
 * for either. The link moves the day, and the cell wears the ring inside the
 * keyboard's. Its group folded, the row's stand-in wears the ring over its
 * unsaved change and says both.
 *
 * In a phone's frame (`recordDayPickerMobile`): the conflict's card in the
 * frame's bottom panel at another day, its label and its link inside the
 * panel, nothing past its sides, and the link moving the day.
 *
 * Each test installs the e3 fault hook before its page loads, for the other
 * session's write, so each has a page of its own.
 *
 * Run: `pnpm exec playwright test record-day-conflicts`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { DateTimeType, PatchType, SortedMap, StringType, compareFor, diffFor, encodeBeast2For, equalFor } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components/testing";
import * as ex from "@elaraai/e3-ui/examples/record/record-day";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { installE3Faults, mutateE3 } from "./e3-faults";
import { test } from "./kept-page";
import { RECORD_ROOT, RECORD_THEMES, cellOf, played, recordTheme, rowOf } from "./record-page";
import { animationsOver, escapeLayer, settled } from "./settle";
import { computed, token } from "./tokens";

/** The crew's planned hours with the day picked in the toolbar, at a desktop's width. */
const DESKTOP = "e3/record/record-day/recordDayPicker";
/** The same in a phone's frame. */
const PHONE = "e3/record/record-day/recordDayPickerMobile";
/** The crew member and the machine both sessions change: A. Morgan's hours on Press A, in Assembly. */
const MEMBER = "C-001";
const MACHINE = "M-10";
const CELL = `planned:${MACHINE}`;
/** Assembly's group, by its id: its first column's key. */
const ASSEMBLY = "planned:M-10";
/** The Monday the examples open on, at UTC midnight: the day both change. */
const MONDAY = new Date("2026-11-30T00:00:00Z");
/** The picker's trigger's name at the day both change, and at the day after — with whatever it says after its day. */
const MONDAY_NAME = /^Choose date, Mon, Nov 30, 2026/;
const TUESDAY_NAME = /^Choose date, Tue, Dec 1, 2026/;
/** Where the conflict is, as its card says it. */
const PLACE = "Assembly · Press A · Mon, Nov 30, 2026";

const keyEqual = equalFor(StringType);
const dayEqual = equalFor(DateTimeType);

/** The type a part is set in: its family, size, weight, letter spacing in ems, case and ink. */
type Type = readonly [string, string, string, number, string, string];

/**
 * Another session's save of the crew member's Monday hours on the machine: the crew as seeded, that entry's hours 7,
 * committed through the crew's patch door.
 *
 * @param page - The page, its e3 fault hook installed
 */
async function theySave(page: Page): Promise<void> {
    const { type, name, default: seeded } = ex.recordDayCrew;
    if (seeded === undefined) throw new Error("the crew are seeded");
    const before = new SortedMap(seeded, compareFor(StringType));
    const after = new SortedMap([...before].map(([key, member]) => [key, !keyEqual(key, MEMBER) ? member : {
        ...member, planned: member.planned.map((entry) => (keyEqual(entry.machine, MACHINE) && dayEqual(entry.day, MONDAY) ? { ...entry, hours: 7.0 } : entry)),
    }] as const), compareFor(StringType));
    await mutateE3(page, "record", name, "patch", [encodeBeast2For(PatchType(type))(diffFor(type)(before, after))]);
}

/**
 * The crew member's Monday hours on the machine typed to 9 in the grid.
 *
 * @param page - The page
 * @param entry - The example's entry, its frame a desktop's
 */
async function draft(page: Page, entry: Locator): Promise<void> {
    await cellOf(entry, MEMBER, CELL).click();
    await page.keyboard.type("9");
    await page.keyboard.press("Enter");
    await settled(page);
}

/** The day picker in a Record's toolbar. */
const navOf = (frame: Locator): Locator => frame.locator('[data-frame-slot="toolbar"] [data-time-navigation="record"]');

/** What a cell wears: its paper and its ring, once every change of the pointer's or of its state has played. */
async function wears(cell: Locator): Promise<{ bg: string; shadow: string }> {
    await played(cell);
    return cell.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, shadow: s.boxShadow };
    });
}

/** The columns whose cells wear the conflict's ring on a row, by their keys. */
const ringed = (entry: Locator, id: string): Promise<(string | null)[]> =>
    rowOf(entry, id).locator('[data-slot="cell"][data-conflict]').evaluateAll((cells) => cells.map((cell) => cell.getAttribute("data-key")));

/**
 * A conflict's card as the page draws it: its row's name, its link and its label — each one's words and type — what the
 * label says in the warning's ink, and how they are laid out: the name and the link on one line, neither cut nor over
 * the other, the label under them from the name's left, and every part inside the card.
 *
 * @param card - The card
 * @returns What it says and how it is laid out
 */
function cardAt(card: Locator) {
    return card.evaluate((root) => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const type = (el: Element): Type => {
            const s = getComputedStyle(el);
            const spacing = s.letterSpacing === "normal" ? 0 : Math.round(parseFloat(s.letterSpacing) / parseFloat(s.fontSize) * 100) / 100;
            return [s.fontFamily, s.fontSize, s.fontWeight, spacing, s.textTransform, s.color];
        };
        // The lines an element's words take: the tops its line boxes stand at.
        const lines = (el: Element) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
        };
        const item = root.querySelector("[data-conflict-item]")!;
        const link = root.querySelector("[data-conflict-go]")!;
        const label = root.querySelector("[data-conflict-label]");
        const flag = label?.querySelector("[data-not-shown]") ?? null;
        const c = root.getBoundingClientRect(), i = item.getBoundingClientRect(), g = link.getBoundingClientRect();
        const l = label?.getBoundingClientRect(), f = flag?.getBoundingClientRect();
        const pad = getComputedStyle(root);
        const start = c.left + parseFloat(pad.paddingLeft), end = c.right - parseFloat(pad.paddingRight);
        const inside = (b: DOMRect | undefined) => b === undefined || (b.left >= start - 0.5 && b.right <= end + 0.5 && b.top >= c.top - 0.5 && b.bottom <= c.bottom + 0.5);
        return {
            item: item.textContent,
            link: { text: link.textContent, type: type(link), lines: lines(link), cut: link.scrollWidth > link.clientWidth + 0.5, height: half(g.height) },
            label: label === null || l === undefined ? null : { text: label.textContent, type: type(label), cut: label.scrollWidth > label.clientWidth + 0.5 },
            flag: flag === null ? null : { text: flag.textContent, type: type(flag), lines: lines(flag) },
            laid: {
                // The name and the link share the head's line, the link after the name and ending at the card's content edge.
                oneLine: Math.abs((i.top + i.bottom) / 2 - (g.top + g.bottom) / 2) <= 1 && lines(item) === 1,
                apart: g.left >= i.right - 0.5,
                linkAtEnd: Math.abs(g.right - end) <= 0.5,
                // The label under the head, from the name's left.
                labelUnder: l === undefined ? null : l.top >= Math.max(i.bottom, g.bottom) - 0.5 && Math.abs(l.left + parseFloat(getComputedStyle(label!).paddingLeft) - i.left) <= 0.5,
                inside: [inside(i), inside(g), inside(l), inside(f)].every(Boolean),
                // Nothing the card holds runs past its sides.
                sideways: root.scrollWidth - root.clientWidth,
                width: half(c.width),
            },
        };
    });
}

for (const theme of RECORD_THEMES) {
    test(`a conflict in a field that holds its values by day: at its day the machine's cell wears the conflict's ring over its unsaved change, the banner, the conflicts button and Save's hold as for any conflict, its card naming the line, the machine and the day in the label's voice; at another day no cell is ringed, the row keeps its draft wash and the picker its dot, the label ends not shown in the warning's ink and the link names the day on the head's one line; the link moves the day and the cell wears the ring inside the keyboard's; folded, the row's stand-in wears it (#1915, B3) (${theme}) @desktop`, async ({ page }) => {
        await installE3Faults(page);
        await page.setViewportSize({ width: 2160, height: 1080 });
        const entry = await visitBuilder(page, DESKTOP, RECORD_ROOT, theme);
        const frame = entry.locator(RECORD_ROOT).first();
        await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
        await sizeBuilder(page, entry, RECORD_ROOT, 1024);
        const v = await recordTheme(page);
        const link = await token(page, "link");
        const glow = "color-mix(in oklch, var(--chakra-colors-status-warn) 45%, transparent)";
        const conflict = await computed(page, "boxShadow", `inset 0 0 0 1px var(--chakra-colors-status-warn), inset 0 0 8px 0 ${glow}`);
        const conflictRinged = await computed(page, "boxShadow",
            `inset 0 0 0 2px var(--chakra-colors-brand-solid), inset 0 0 0 3px var(--chakra-colors-status-warn), inset 0 0 8px 2px ${glow}`);
        const toolbar = frame.locator('[data-frame-slot="toolbar"]');
        const nav = navOf(frame);
        // The picker's trigger says its day in every form the row folds it to.
        const trigger = nav.locator("[data-time-trigger]");
        const cell = cellOf(entry, MEMBER, CELL);
        const m = editingMessages;

        // Typed here, then saved otherwise by another session: once the page has heard, one conflict.
        await draft(page, entry);
        await theySave(page);
        const conflicts = toolbar.locator("[data-conflicts]");
        await expect(conflicts).toHaveAccessibleName(m.conflicts({ n: 1, count: "1" }), { timeout: 15_000 });
        await settled(page);
        await page.mouse.move(-1, -1);

        // B3 · 1, B3-1: at the day both changed, the machine's cell — and no other — wears the conflict's ring over its
        // unsaved change's tint, the draft standing in it, and its title says what the ring is.
        await expect(trigger).toHaveAccessibleName(MONDAY_NAME);
        expect([await ringed(entry, MEMBER), await ringed(entry, "C-002"), await ringed(entry, "C-003")]).toEqual([[CELL], [], []]);
        await expect(cell).toHaveAttribute("title", m.issueConflict());
        await expect(cell.locator("[data-num]")).toHaveText("9");
        expect(await wears(cell)).toEqual({ bg: v.c["brand-tint"], shadow: conflict });
        // B3-9: the banner, the history's conflicts button and Save's hold, as for any conflict.
        const banner = frame.locator('[data-session-banner="conflicts"]');
        await expect(banner).toContainText(m.bannerConflicts({ n: 1, count: "1" }));
        await expect(banner.getByRole("button", { name: m.conflictsChoose(), exact: true })).toBeVisible();
        await expect(toolbar.getByRole("button", { name: m.apply(), exact: true })).toHaveAttribute("aria-disabled", "true");

        // B3 · 2, B3-3, B3-4: the card names the row, then where the conflict is as the grid says it — the line, the machine
        // and the day as the picker writes it — in the label's voice: mono 10/600 at 0.14em in capitals, the subtle ink.
        await conflicts.click();
        const body = page.locator("[data-conflicts-body]");
        const card = body.locator("[data-conflict-card]");
        await expect(card).toHaveCount(1);
        const popover = page.locator("[data-scope='popover'][data-part='content']", { has: body });
        await animationsOver(popover);
        await settled(page);
        const voice: Type = [v.mono, v.size["label-sm"], "600", 0.14, "uppercase", v.c["fg-subtle"]];
        const here = await cardAt(card);
        expect(here.item).toBe("A. Morgan");
        expect(here.label).toEqual({ text: PLACE, type: voice, cut: false });
        expect(here.flag).toBeNull();
        expect([here.link.text, here.link.lines, here.link.cut, here.link.type[5]]).toEqual([m.conflictGoTo(), 1, false, link]);
        expect(here.laid).toEqual({ oneLine: true, apart: true, linkAtEnd: true, labelUnder: true, inside: true, sideways: 0, width: here.laid.width });
        await escapeLayer(page);
        await expect(card).toHaveCount(0);

        // B3 · 3, B3-2: at another day no cell wears the ring — Press A reads Tuesday's hours, which neither changed — the
        // row keeps its draft wash, and the picker's trigger carries the pending dot.
        await nav.getByRole("button", { name: "Next day", exact: true }).click();
        await expect(trigger).toHaveAccessibleName(TUESDAY_NAME);
        await settled(page);
        await page.mouse.move(-1, -1);
        expect([await ringed(entry, MEMBER), await cell.locator("[data-num]").textContent()]).toEqual([[], "8"]);
        await played(rowOf(entry, MEMBER));
        expect(await rowOf(entry, MEMBER).evaluate((row) => [row.hasAttribute("data-draft"), getComputedStyle(row).backgroundColor])).toEqual([true, v.draftWash]);
        await expect(nav.locator("[data-time-trigger] [data-time-pending]")).toHaveCount(1);

        // B3-5: the card's label says the conflict's own day still, then that it is not shown — in the warning's ink, in the
        // label's own voice, its two words on one line — and the link names the day, whole, on the head's line: the card no
        // wider, the link as tall as it stood, nothing past the card's sides.
        await conflicts.click();
        await expect(card).toHaveCount(1);
        await animationsOver(popover);
        await settled(page);
        const away = await cardAt(card);
        expect(away.item).toBe("A. Morgan");
        expect(away.label).toEqual({ text: `${PLACE} · not shown`, type: voice, cut: false });
        expect(away.flag).toEqual({ text: "not shown", type: [...voice.slice(0, 5), v.c["fg-warning"]], lines: 1 });
        expect([away.link.text, away.link.lines, away.link.cut, away.link.type[5], away.link.height]).toEqual(["Go to Nov 30", 1, false, link, here.link.height]);
        expect(away.laid).toEqual({ oneLine: true, apart: true, linkAtEnd: true, labelUnder: true, inside: true, sideways: 0, width: here.laid.width });

        // B3-5, B3-8: the link moves the day; the cell is ringed there, the keyboard's ring on it with the conflict's inside.
        await card.locator("[data-conflict-go]").click();
        await expect(trigger).toHaveAccessibleName(MONDAY_NAME);
        await expect(cell).toHaveAttribute("data-active", "");
        await settled(page);
        await page.mouse.move(-1, -1);
        expect(await ringed(entry, MEMBER)).toEqual([CELL]);
        expect((await wears(cell)).shadow).toBe(conflictRinged);
        await expect(nav.locator("[data-time-trigger] [data-time-pending]")).toHaveCount(0);
        // The card open still, or opened again: at its own day it says no more than the place, and its link is Go to.
        if (await card.count() === 0) await conflicts.click();
        await expect(card).toHaveCount(1);
        await expect(card.locator("[data-conflict-label]")).toHaveText(PLACE);
        await expect(card.locator("[data-conflict-go]")).toHaveText(m.conflictGoTo());
        await escapeLayer(page);
        await expect(card).toHaveCount(0);

        // B3 · 4, B3-7: its group folded, the row's stand-in wears the ring over its unsaved change's tint, and says both.
        // The ring first to a cell of another line's, on another row: the stand-in then wears the conflict's ring alone.
        await cellOf(entry, "C-003", "planned:M-20").click();
        await frame.locator('[data-record] [data-slot="groupLabel"][data-fold-toggle]', { hasText: "Assembly" }).click();
        await settled(page);
        await page.mouse.move(-1, -1);
        const stand = rowOf(entry, MEMBER).locator(`[data-slot="cell"][data-fold="${ASSEMBLY}"]`);
        await expect(stand).toHaveAttribute("title", "Assembly · 1 unsaved · 1 conflict");
        await expect(stand).toHaveAttribute("data-conflict", "");
        expect(await wears(stand)).toEqual({ bg: v.c["brand-tint"], shadow: conflict });
        await expect(rowOf(entry, "C-002").locator(`[data-slot="cell"][data-fold="${ASSEMBLY}"]`)).not.toHaveAttribute("data-conflict", "");
    });
}

test("on a phone a conflict at a day not shown is said in the frame's bottom panel: its card's label ending not shown in the warning's ink, its link naming the day, both whole inside the panel and nothing past its sides; the link moves the day and the cell wears the ring (#1915, B3) @mobile", async ({ page }) => {
    await installE3Faults(page);
    const entry = await visitBuilder(page, PHONE, RECORD_ROOT, "light");
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(frame).toHaveAttribute("data-phone", "");
    await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
    const warning = await token(page, "fg-warning");
    const m = editingMessages;

    // A change at Monday, typed where a desktop's frame takes it — a phone's window of columns need not show its cell —
    // then the frame a phone's again.
    const phone = page.viewportSize()!;
    await page.setViewportSize({ width: 1440, height: 900 });
    await sizeBuilder(page, entry, RECORD_ROOT, 800);
    await draft(page, entry);
    await frame.locator("xpath=..").evaluate((box) => { (box as HTMLElement).style.width = ""; });
    await page.setViewportSize(phone);
    await settled(page);
    await expect(frame).toHaveAttribute("data-phone", "");

    // Saved otherwise by another session: the row's Issues square counts the conflict.
    await theySave(page);
    const square = frame.locator("[data-frame-slot='sessionRow'] button").first();
    await expect(square).toHaveAttribute("aria-label", m.conflicts({ n: 1, count: "1" }), { timeout: 15_000 });
    await settled(page);

    // The day after, from the picker's view: no cell wears the ring.
    const trigger = navOf(frame).locator("[data-time-trigger]");
    await trigger.tap();
    const view = page.getByRole("dialog");
    await expect(view).toBeVisible();
    await animationsOver(view);
    await view.getByRole("button", { name: "Next day", exact: true }).tap();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(trigger).toHaveAccessibleName(TUESDAY_NAME);
    await settled(page);
    expect(await ringed(entry, MEMBER)).toEqual([]);

    // The conflict in the bottom panel: its label says its own day, then not shown in the warning's ink; its link names
    // the day — the name and the link on one line, every part inside the card, nothing past the panel's sides.
    await square.tap();
    const panel = frame.locator(":scope > [data-frame-slot='bottomPanel'] [data-frame-panel]");
    const card = panel.locator("[data-conflict-card]");
    await expect(card).toHaveCount(1);
    await settled(page);
    const away = await cardAt(card);
    expect([away.item, away.label?.text, away.label?.cut, away.flag?.text, away.flag?.type[5], away.flag?.lines]).toEqual(["A. Morgan", `${PLACE} · not shown`, false, "not shown", warning, 1]);
    expect([away.link.text, away.link.lines, away.link.cut]).toEqual(["Go to Nov 30", 1, false]);
    expect(away.laid).toEqual({ oneLine: true, apart: true, linkAtEnd: true, labelUnder: true, inside: true, sideways: 0, width: away.laid.width });
    expect(await panel.evaluate((el) => Math.max(...[el, ...el.querySelectorAll("*")]
        .filter((node) => node === el || ["auto", "scroll"].includes(getComputedStyle(node).overflowX))
        .map((node) => node.scrollWidth - node.clientWidth))), "nothing past the panel's sides").toBeLessThanOrEqual(1);

    // The link moves the day: Monday again, the cell ringed, the label and the link as at its own day.
    await card.locator("[data-conflict-go]").tap();
    await expect(trigger).toHaveAccessibleName(MONDAY_NAME);
    await settled(page);
    await expect(cellOf(entry, MEMBER, CELL)).toHaveAttribute("data-conflict", "");
    await expect(card.locator("[data-conflict-label]")).toHaveText(PLACE);
    await expect(card.locator("[data-conflict-go]")).toHaveText(m.conflictGoTo());
});
