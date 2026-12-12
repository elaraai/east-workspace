/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * An action taken on the ticked rows (east-workspace#1915, B5), measured in the
 * page on the in-page e3: the press plan (`recordTickedActions`), ten presses,
 * each one's day an action — Close day, Hold… (a form of a reason and a date)
 * and Hand over (a menu of the crew leads) — Press 4 the upstream planner's,
 * read only, and Press 8 waiting on its ink.
 *
 * At a desktop's width: ticked presses put the cases every one is offered in
 * the toolbar, before Add and Delete, in the column's order, each Add's own
 * outline button — 28 tall, 12.5/500, 12 at each side and 8 to its 12.5 icon,
 * radius 6 — 8 apart and 12 to Add, each taking a press, the header's box
 * mixed (B5 · 1). Hold… opens the Sheet's action form hung from its case — its
 * left 24 left of the case's centre, under it as a cell's own form hangs under
 * its control — 320 wide, headed `HOLD · 3 PRESSES` in the label's voice, what
 * it sets in mono 10.5 on the canvas's paper; Escape takes nothing (B5 · 2).
 * Close day closes them as one step: `Closed 3 presses`, the cells drafts, the
 * moment in the Closed at column, the ticks staying and Reopen offered (B5 · 3,
 * after). Presses that can't act turn every case off — `bg.subtle`, `fg.muted`,
 * at 50% — and the footer's line names each and why: an 8px dot, mono 10.5,
 * its count strong and its link in the brand's ink; its full text, then its
 * short form, then its dot and link as the frame narrows, one line and no word
 * cut; Untick these 2 unticks exactly those (B5 · 3, before). Presses with
 * nothing in common draw no case; a ⇧-click ticks a run, every row of it in
 * the ticked look at once and the box clicked ringed (B5 · 4). Folded, the
 * cases are the first's icon, named its verb, and More, whose menu holds the
 * rest and opens under it with nothing in the row moving; the status line
 * gives way and the footer says it whole (B5 · 5). In a phone's frame no box
 * and no case is drawn (B5 · 6).
 *
 * Run: `pnpm exec playwright test record-ticked-actions`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { RECORD_ROOT, cellOf, played, recordTheme, rowOf } from "./record-page";
import { animationsOver, escapeLayer, settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
import { computed, token } from "./tokens";

/** The press plan of ten presses. */
const ROUTE = "e3/record/record-ticked-actions/recordTickedActions";
/** The frame's widths: wide, and the showcase column's own room. */
const WIDE = 1300;
const ROOMY = 976;

/** A row's tick box, by the row's key. */
const boxOf = (entry: Locator, id: string): Locator => rowOf(entry, id).locator('[role="checkbox"]');

/** Ticks or unticks a press as a pointer does — ⇧ held, where asked — and waits for the page at rest. */
async function tick(page: Page, entry: Locator, id: string, shift = false): Promise<void> {
    await boxOf(entry, id).click(shift ? { modifiers: ["Shift"] } : undefined);
    await settled(page);
}

/** The rows ticked, by their keys, in order. */
const ticked = (entry: Locator): Promise<(string | null)[]> =>
    entry.locator('[data-record] [data-slot="row"][data-ticked]').evaluateAll((rows) => rows.map((row) => row.getAttribute("data-row-id")));

/** The case a press's day stands in. */
const dayOf = (entry: Locator, id: string): Promise<string | null> =>
    cellOf(entry, id, "day").locator('[data-slot="actionState"]').getAttribute("data-case");

/** A box, to the half pixel. */
interface Box {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
    readonly width: number;
}

/** An element's box, to the half pixel. */
async function boxAt(target: Locator): Promise<Box> {
    const b = (await target.boundingBox())!;
    const half = (n: number) => Math.round(n * 2) / 2;
    return { left: half(b.x), right: half(b.x + b.width), top: half(b.y), bottom: half(b.y + b.height), width: half(b.width) };
}

/** A control as the page draws it: its box, its type, its paint, its icon's height, and whether a press at its middle reaches it. */
interface Control {
    readonly name: string | null;
    readonly text: string;
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
    readonly height: number;
    readonly size: string;
    readonly weight: string;
    readonly padding: readonly [string, string];
    readonly gap: string;
    readonly radius: string;
    readonly edge: string;
    readonly bg: string;
    readonly ink: string;
    readonly opacity: string;
    readonly icon: number | null;
    readonly caret: boolean;
    readonly off: boolean;
    readonly reached: boolean;
}

/**
 * The toolbar's cases, Add and Delete, as the page draws them: each one's box to the half pixel, its type, its paint
 * and its icon, and whether a press at its middle lands on it.
 *
 * @param frame - The Record's frame
 * @returns The cases in their order, Add and Delete, and the cases' group's name
 */
function controls(frame: Locator): Promise<{ cases: Control[]; add: Control | null; delete: Control | null; group: string | null }> {
    return frame.evaluate((root) => {
        const half = (n: number) => Math.round(n * 2) / 2;
        const toolbar = root.querySelector('[data-frame-slot="toolbar"]')!;
        const draw = (el: HTMLElement, name: string | null) => {
            const s = getComputedStyle(el);
            const b = el.getBoundingClientRect();
            const svg = el.querySelector("svg");
            const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            return {
                name, text: el.textContent ?? "", left: half(b.left), right: half(b.right), top: half(b.top), bottom: half(b.bottom), height: half(b.height),
                size: s.fontSize, weight: s.fontWeight, padding: [s.paddingLeft, s.paddingRight] as const, gap: s.columnGap, radius: s.borderTopLeftRadius,
                edge: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, bg: s.backgroundColor, ink: s.color, opacity: s.opacity,
                icon: svg === null ? null : half(svg.getBoundingClientRect().height),
                caret: el.querySelector("[data-record-case-caret]") !== null, off: (el as HTMLButtonElement).disabled, reached: at !== null && el.contains(at),
            };
        };
        const cases = [...toolbar.querySelectorAll<HTMLElement>("[data-record-case]")].map((el) => draw(el, el.getAttribute("data-record-case")));
        const action = (name: string) => {
            const el = toolbar.querySelector<HTMLElement>(`[data-record-action="${name}"]`);
            return el === null ? null : draw(el, name);
        };
        return { cases, add: action("add"), delete: action("delete"), group: toolbar.querySelector("[data-record-cases]")?.getAttribute("aria-label") ?? null };
    });
}

/** The status line's words and tone. */
async function statusOf(frame: Locator): Promise<{ text: string | null; tone: string | null }> {
    const status = frame.locator('[data-frame-slot="toolbar"] [data-slot="status"]').first();
    return { text: await status.textContent(), tone: await status.getAttribute("data-tone") };
}

/** The footer's line as the page draws it: its form, the words it shows, whether it is cut, and its parts' type and paint. */
function footerLine(frame: Locator) {
    return frame.evaluate((root) => {
        const line = root.querySelector<HTMLElement>('[data-frame-slot="footer"] [data-footer-line][data-loading-line]');
        if (line === null) return null;
        const half = (n: number) => Math.round(n * 2) / 2;
        const part = (selector: string) => {
            const el = line.querySelector<HTMLElement>(`:scope > ${selector}`);
            if (el === null) return null;
            const s = getComputedStyle(el);
            const b = el.getBoundingClientRect();
            if (s.display === "none" || s.visibility === "hidden" || b.width <= 1 || b.height <= 1) return null;
            return { text: el.textContent ?? "", width: half(b.width), height: half(b.height), family: s.fontFamily, size: s.fontSize, weight: s.fontWeight, ink: s.color, cut: el.scrollWidth > el.clientWidth };
        };
        const strong = line.querySelector(":scope > [data-line-text] b");
        return {
            kind: line.getAttribute("data-loading-line"), form: line.getAttribute("data-form"),
            height: half(line.getBoundingClientRect().height), rail: half(line.parentElement!.getBoundingClientRect().height), cut: line.scrollWidth > line.clientWidth,
            dot: part("[data-line-dot]"), text: part("[data-line-text]"), short: part("[data-line-short]"), link: part("[data-line-link]"),
            strong: strong === null ? null : { text: strong.textContent, weight: getComputedStyle(strong).fontWeight, ink: getComputedStyle(strong).color },
        };
    });
}

/** Opens the press plan at a desktop's width, its frame at a width, and waits for its rows. */
async function open(page: Page, width: number): Promise<{ entry: Locator; frame: Locator }> {
    await page.setViewportSize({ width: 1600, height: 1000 });
    const entry = await visitBuilder(page, ROUTE, RECORD_ROOT, "light");
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
    await sizeBuilder(page, entry, RECORD_ROOT, width);
    return { entry, frame };
}

/** The open action form's popover, once its opening has played. */
async function openForm(page: Page): Promise<Locator> {
    const form = page.locator("[data-sheet-action-form]");
    await expect(form).toBeVisible();
    const content = page.locator('[data-part="content"]', { has: form });
    await animationsOver(content);
    await settled(page);
    return content;
}

for (const theme of LAYOUT_THEMES) {
    test(`ticked presses put the cases every one is offered before Add and Delete, each Add's own outline button, 8 apart and 12 to Add, each taking a press, the header's box mixed; Hold… opens the action form hung from its case as a cell's hangs from its control, 320 wide, headed by how many in the label's voice, and Escape takes nothing; Close day closes them as one step, the moment in Closed at, the ticks staying and Reopen offered (#1915, B5 · 1–3) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 1000 });
        const entry = await visitBuilder(page, ROUTE, RECORD_ROOT, theme);
        const frame = entry.locator(RECORD_ROOT).first();
        await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
        await sizeBuilder(page, entry, RECORD_ROOT, WIDE);
        const v = await recordTheme(page);

        // Nothing ticked: no case.
        expect((await controls(frame)).cases).toEqual([]);

        // A cell's own form, from Press 2's Day plan: how far under its control it hangs.
        const cell = cellOf(entry, "P-02", "day");
        const control = await boxAt(cell.locator('[data-slot="actionNext"]'));
        await cell.locator('[data-slot="actionMore"]').click();
        await page.locator("[data-sheet-action-menu]").getByRole("menuitem", { name: /Hold…/ }).click();
        const fromCell = await boxAt(await openForm(page));
        const gutter = fromCell.top - control.bottom;
        await escapeLayer(page);
        await expect(page.locator("[data-sheet-action-form]")).toHaveCount(0);

        // B5 · 1, B5-1–B5-3: three presses ticked.
        for (const id of ["P-01", "P-02", "P-03"]) await tick(page, entry, id);
        await page.mouse.move(-1, -1);
        await played(frame.locator('[data-frame-slot="toolbar"]'));
        expect(await statusOf(frame)).toEqual({ text: "3 selected of 10", tone: null });
        await expect(entry.locator('[data-record] [data-slot="headerRow"] [data-tick] [role="checkbox"]')).toHaveAttribute("aria-checked", "mixed");
        const drawn = await controls(frame);
        expect(drawn.group).toBe("Day plan · ticked presses");
        // In the column's order: a button, a form's verb ending in …, a menu's with its caret — each taking a press.
        expect(drawn.cases.map((c) => [c.name, c.text, c.caret, c.off, c.reached])).toEqual([
            ["closed", "Close day", false, false, true], ["held", "Hold…", false, false, true], ["handed", "Hand over", true, false, true],
        ]);
        // Each is Add's own outline sm button: 28 tall, 12.5/500, 12 at each side, 8 to its 12.5 icon, radius 6.
        const add = drawn.add!;
        expect([add.height, add.size, add.weight, add.padding, add.gap, add.radius, add.icon]).toEqual([28, "12.5px", "500", ["12px", "12px"], "8px", "6px", 12.5]);
        for (const c of drawn.cases) {
            expect([c.name, c.height, c.size, c.weight, c.padding, c.gap, c.radius, c.edge, c.bg, c.ink, c.icon, c.top, c.bottom])
                .toEqual([c.name, add.height, add.size, add.weight, add.padding, add.gap, add.radius, add.edge, add.bg, add.ink, add.icon, add.top, add.bottom]);
        }
        // 8 between cases, 12 from the last to Add, Add before Delete.
        expect(drawn.cases.slice(1).map((c, i) => c.left - drawn.cases[i]!.right)).toEqual([8, 8]);
        expect(add.left - drawn.cases.at(-1)!.right).toBe(12);
        expect(drawn.delete!.left).toBeGreaterThan(add.right);

        // B5 · 2, B5-4: Hold… opens the action form once, hung from its case — its left 24 left of the case's centre,
        // under it as the cell's form hangs under its control — 320 wide, its head the verb and how many in the label's
        // voice (mono 10/600 at 0.14em in capitals), what it sets in mono 10.5 in the muted ink on the canvas's paper.
        const held = frame.locator('[data-record-case="held"]');
        const caseBox = await boxAt(held);
        await held.click();
        const content = await openForm(page);
        await expect(held).toHaveAttribute("aria-expanded", "true");
        const box = await boxAt(content);
        // To the pixel: a case's width is its words', a fraction of one.
        expect([box.width, Math.round(box.left - (caseBox.left + caseBox.width / 2)), box.top - caseBox.bottom]).toEqual([320, -24, gutter]);
        const eyebrow = content.locator('[data-slot="actionFormEyebrow"]');
        await expect(eyebrow).toHaveText("Hold · 3 presses");
        expect(await eyebrow.evaluate((el) => {
            const s = getComputedStyle(el);
            return [s.fontFamily, s.fontSize, s.fontWeight, Math.round(parseFloat(s.letterSpacing) / parseFloat(s.fontSize) * 100) / 100, s.textTransform];
        })).toEqual([v.mono, "10px", "600", 0.14, "uppercase"]);
        expect(await content.locator("[data-slice-edit-actions]").locator("xpath=..").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(v.c["bg-canvas"]);
        expect(await content.locator('[data-slot="actionConsequence"]').evaluate((el) => [getComputedStyle(el).fontFamily, getComputedStyle(el).fontSize, getComputedStyle(el).color]))
            .toEqual([v.mono, "10.5px", v.c["fg-muted"]]);
        // Escape takes nothing.
        await escapeLayer(page);
        await expect(page.locator("[data-sheet-action-form]")).toHaveCount(0);
        await expect(held).toHaveAttribute("aria-expanded", "false");
        expect(await Promise.all(["P-01", "P-02", "P-03"].map((id) => dayOf(entry, id)))).toEqual(["planned", "planned", "planned"]);

        // B5 · 3 after, B5-9: Close day takes all three as one step — the notice counting them, the cells drafts, the
        // moment written into the Closed at column — and the ticks stay, Reopen now offered.
        await frame.locator('[data-record-case="closed"]').click();
        await settled(page);
        expect((await statusOf(frame)).text).toMatch(/^Closed 3 presses/);
        expect(await Promise.all(["P-01", "P-02", "P-03", "P-05"].map((id) => dayOf(entry, id)))).toEqual(["closed", "closed", "closed", "planned"]);
        for (const id of ["P-01", "P-02", "P-03"]) {
            await expect(rowOf(entry, id)).toHaveAttribute("data-draft", "");
            await expect(cellOf(entry, id, "closedAt")).toHaveText(/^\d\d:\d\d$/);
        }
        expect(await ticked(entry)).toEqual(["P-01", "P-02", "P-03"]);
        expect((await controls(frame)).cases.map((c) => [c.name, c.text, c.off])).toEqual([["planned", "Reopen", false]]);
    });
}

test("presses that can't act turn every case off — bg.subtle, fg.muted, at 50% — the status counts them, and the footer's line names each and why: an 8px dot, mono 10.5, its count strong and its link in the brand's ink; its full text, then its short form, then its dot and link as the frame narrows, one line and no word cut; Untick these 2 unticks exactly those, and the cases come on (#1915, B5 · 3, B5-6, B5-7) @desktop", async ({ page }) => {
    const { entry, frame } = await open(page, WIDE);
    const v = await recordTheme(page);
    const brand = await token(page, "brand-solid");

    for (const id of ["P-01", "P-04", "P-08"]) await tick(page, entry, id);
    await page.mouse.move(-1, -1);
    await played(frame.locator('[data-frame-slot="toolbar"]'));
    expect(await statusOf(frame)).toEqual({ text: "3 selected of 10 · 2 can't act", tone: null });
    // Every case off, in a disabled button's paint: bg.subtle behind, fg.muted, at 50%.
    expect((await controls(frame)).cases.map((c) => [c.name, c.off, c.bg, c.ink, c.opacity])).toEqual(
        ["closed", "held", "handed"].map((name) => [name, true, v.c["bg-subtle"], v.c["fg-muted"], "0.5"]));

    // The footer's line, wide: its full text — the count strong, each press and why — then its link.
    const full = (await footerLine(frame))!;
    expect([full.kind, full.form, full.text?.text, full.link?.text, full.cut]).toEqual(["note", "full", "2 can't act · Press 4: read only · Press 8: waiting on ink", "Untick these 2", false]);
    expect([full.dot?.width, full.dot?.height]).toEqual([8, 8]);
    expect([full.text?.family, full.text?.size, full.text?.ink]).toEqual([v.mono, "10.5px", v.c["fg-muted"]]);
    expect(full.strong).toEqual({ text: "2 can't act", weight: "600", ink: v.c.fg });
    expect([full.link?.weight, full.link?.ink]).toEqual(["500", brand]);

    // As the frame narrows: the full text, then the short form, then the dot and the link — in that order, each on the
    // rail's one line, no word cut.
    const seen: string[] = [];
    for (let width = WIDE; width >= 600; width -= 20) {
        await sizeBuilder(page, entry, RECORD_ROOT, width);
        // The line takes its form once its rail is measured at the frame's new width, after the frame takes it: read
        // once it holds a form that fits, never the form of the width before.
        await expect.poll(async () => (await footerLine(frame))?.cut, { message: `at ${width}px the line fits its rail` }).toBe(false);
        const line = (await footerLine(frame))!;
        expect([width, line.cut, line.text?.cut ?? false, line.short?.cut ?? false, line.link?.cut ?? false, line.height, line.rail])
            .toEqual([width, false, false, false, false, full.height, full.rail]);
        if (seen.at(-1) !== line.form) seen.push(line.form ?? "none");
    }
    expect(seen).toEqual(["full", "short", "dot"]);

    // B5-7: Untick these 2 unticks exactly those, and the cases come on; the line goes.
    await sizeBuilder(page, entry, RECORD_ROOT, ROOMY);
    await frame.locator('[data-frame-slot="footer"] [data-footer-line] > [data-line-link]').click();
    await settled(page);
    expect(await ticked(entry)).toEqual(["P-01"]);
    expect(await statusOf(frame)).toEqual({ text: "1 selected of 10", tone: null });
    expect((await controls(frame)).cases.map((c) => [c.name, c.off])).toEqual([["closed", false], ["held", false], ["handed", false]]);
    expect(await footerLine(frame)).toBeNull();
});

test("presses with nothing in common draw no case, the status saying so and Delete on; a ⇧-click ticks the run from the box last ticked, every row of it in the ticked look at once and the box clicked ringed (#1915, B5 · 4, B5-8, B5-11) @desktop", async ({ page }) => {
    const { entry, frame } = await open(page, ROOMY);
    const v = await recordTheme(page);
    const focus = await computed(page, "boxShadow", "var(--chakra-shadows-focus)");

    // Press 1 is planned and Press 6 closed: nothing in common.
    await tick(page, entry, "P-01");
    await tick(page, entry, "P-06");
    expect(await statusOf(frame)).toEqual({ text: "2 selected of 10 · nothing is offered to every ticked press", tone: null });
    const none = await controls(frame);
    expect([none.cases, none.group, none.delete?.off]).toEqual([[], null, false]);
    await tick(page, entry, "P-06");
    await tick(page, entry, "P-01");
    expect(await ticked(entry)).toEqual([]);

    // A run: Press 2, then ⇧ Press 5 — every row between ticked at once, the box clicked ringed, the pointer away.
    await tick(page, entry, "P-02");
    await tick(page, entry, "P-05", true);
    await page.mouse.move(-1, -1);
    await played(frame.locator("[data-record]").first());
    expect(await ticked(entry)).toEqual(["P-02", "P-03", "P-04", "P-05"]);
    const rows = await frame.evaluate((root) => ["P-02", "P-03", "P-04", "P-05", "P-06"].map((id) => {
        const row = root.querySelector(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!;
        const box = row.querySelector('[role="checkbox"]')!;
        return [id, getComputedStyle(row).backgroundColor, box.hasAttribute("data-focus"), getComputedStyle(box).boxShadow] as const;
    }));
    expect(rows.map(([id, bg]) => [id, bg])).toEqual([["P-02", v.c["bg-subtle"]], ["P-03", v.c["bg-subtle"]], ["P-04", v.c["bg-subtle"]], ["P-05", v.c["bg-subtle"]], ["P-06", v.c["bg-surface"]]]);
    expect(rows.filter(([, , ringed]) => ringed).map(([id, , , ring]) => [id, ring])).toEqual([["P-05", focus]]);
    // Press 4, the upstream planner's, is among them: it can't act.
    expect((await statusOf(frame)).text).toBe("4 selected of 10 · 1 can't act");
});

test("folded, the cases are the first's icon, named its verb, and More, which opens its menu of the rest under it, nothing in the row moving; the status line gives way and the footer says it whole (#1915, B5 · 5, B5-12) @desktop", async ({ page }) => {
    const { entry, frame } = await open(page, WIDE);
    for (const id of ["P-01", "P-02", "P-03"]) await tick(page, entry, id);
    await sizeBuilder(page, entry, RECORD_ROOT, 640);
    await page.mouse.move(-1, -1);
    const folded = await controls(frame);
    expect(folded.cases.map((c) => [c.name, c.text, c.reached])).toEqual([["closed", "", true]]);
    await expect(frame.locator('[data-record-case="closed"]')).toHaveAccessibleName("Close day");
    const more = frame.locator("[data-record-cases-more]");
    await expect(more).toHaveAccessibleName("More");
    // The status line gives way; the footer says what it says, whole.
    await expect(frame.locator('[data-frame-slot="footer"]')).toContainText("3 selected of 10");

    // More's menu opens under it, holding the rest; nothing in the row moves — More, and every item and its form.
    const row = frame.locator('[data-frame-slot="toolbar"] [data-toolbar]').first();
    const before = { more: await boxAt(more), state: await row.getAttribute("data-toolbar-state") };
    await more.click();
    const menu = page.locator("[role='menu'][data-state='open']");
    await expect(menu).toBeVisible();
    await animationsOver(menu);
    await settled(page);
    expect({ more: await boxAt(more), state: await row.getAttribute("data-toolbar-state") }).toEqual(before);
    const hung = await boxAt(menu);
    expect([hung.right, hung.top >= before.more.bottom]).toEqual([before.more.right, true]);
    expect(await menu.locator("[data-toolbar-more-item]").evaluateAll((items) => items.map((item) => [item.getAttribute("data-toolbar-more-item"), item.textContent])))
        .toEqual([["held", "Hold…"], ["handed", "Hand over"]]);
    await escapeLayer(page);
    await expect(menu).toHaveCount(0);
    expect({ more: await boxAt(more), state: await row.getAttribute("data-toolbar-state") }).toEqual(before);
});

test("in a phone's frame no tick box and no case is drawn (#1915, B5 · 6, B5-1) @mobile", async ({ page }) => {
    const entry = await visitBuilder(page, ROUTE, RECORD_ROOT, "light");
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(entry.locator('[data-record] [data-slot="row"]').first()).toBeVisible({ timeout: 30_000 });
    await expect(frame).toHaveAttribute("data-phone", "");
    await expect(entry.locator('[data-record] [data-slot="row"] [role="checkbox"]')).toHaveCount(0);
    await expect(frame.locator("[data-record-cases]")).toHaveCount(0);
});
