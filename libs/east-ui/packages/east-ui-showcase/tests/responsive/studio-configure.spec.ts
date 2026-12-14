/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Studio builder's Configure tab against its designed mocks, measured in
 * a real browser (#1672): each part as the spec's editor draws it, on the
 * showcase's builder with a column chart selected.
 *
 *  - C1 the head (EDT-1): `Selected visual` in mono 10 / 600 capitals on a
 *    12px line, the visual's name in the heading face at 16 / 600 on a 21px
 *    line 4px under it, then what it is — its view, its kind and its source's
 *    key — in mono 10.5 on a 13px line; padded 16.
 *  - C2 a field: its label Inter 12.5 / 500 on a 15px line, 6px over its
 *    control; the source's and the click's selects 32px boxes of radius 6
 *    inside 1px, a 14px icon, Inter 13 on a 16px line and a 10px chevron; a
 *    hint on a whole 19px line; the section's fields 12px apart.
 *  - C3 the segment groups (EDT-2, EDT-8): the view's and a chart's kinds 32px
 *    tall, their segments equal and filling the row, each a 14px icon, the
 *    chosen one on the brand's tint; an option's — the stack — 24px tall, its
 *    names mono 10.5 / 600 capitals.
 *  - C4 the wells (EDT-3 to EDT-7): 14px apart, each label mono 10 / 600 6px
 *    over its pills; a pill 32px of radius 6, padded 10 and 4, its field's
 *    kind an 11px mark in a 14px box, its name Inter 13, a value's aggregate a
 *    22px chip in mono 10 / 600 capitals on `--paper-3`, its remove 24 × 24
 *    around a 14px mark; a value's menu a head, 32px items with 11px icons —
 *    the chosen one tinted — a 1px rule and its form, a choice of three a
 *    24px segment group.
 *  - C5 the source's fields (EDT-3): under a 32px heading naming the source
 *    and how many fields it has (#1961), a 32px search box — focused, the box
 *    wears the one focus ring and what is typed in it none of its own — then
 *    32px rows: a 7px grip, the kind's 11px mark in a 14px box, the name in
 *    Inter 13, and a 12px check in `--pos` once a well holds the field.
 *  - C6 every part stands a whole number of pixels under the tab's top
 *    (#1638), so no line of its words is painted between two rows.
 *  - C7 a group of names never cuts one: a table's three kinds stand side by
 *    side in equal segments while they fit; in a pane a classic scroll bar
 *    narrows to 303px, still in one row, each segment as wide as its own name
 *    (#1961); narrower still, at 280px, they stack, a 28px row each.
 *  - C8 a visual's own filter (ruled 19 November 2026): its label over the
 *    condition rows in place, every part inside the tab and nothing scrolling
 *    sideways — with its field's list open under the rows, and once a
 *    condition is written, with Remove filter under them.
 *  - C9 a pill carrying a note (e.g. a combo series with `LINE + POINTS`,
 *    `right`, `dashed`, and `split by …`, or a single-well `X AXIS` with
 *    `top 2 + Other`): stacks onto multiple rows inside its box — full name on
 *    row 1 clear of both kind and `×`, chip and wrapping mono note below — so
 *    nothing overflows the pill or overlaps `×` in light or dark mode, at both
 *    normal and narrowed classic-scrollbar widths, and on phone viewports,
 *    where a single well's field trigger is wrapped in a `display: contents`
 *    span. Its settings open in place under it (#1961) — on a phone in the
 *    drawer, nothing in the overlay — and Esc closes them, the pill's button
 *    keeping the keyboard.
 *
 * Every measurement is taken from the laid-out page, at rest.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test studio-configure --project desktop`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { openConfigure } from "./studio-configure-page";

/** What is read of one element: its box within the tab, and how its words are set. */
interface Read {
    readonly x: number; readonly y: number; readonly w: number; readonly h: number;
    readonly size: string; readonly weight: string; readonly line: string; readonly caps: string; readonly family: string;
    readonly radius: string; readonly edge: string; readonly padStart: string; readonly padEnd: string;
    readonly color: string; readonly bg: string;
}

/**
 * Reads each element a selector finds in a root, its box measured from the root's.
 *
 * @param root - The tab, or a menu
 * @param selector - What to read
 * @returns Each element found, in order
 */
function read(root: Locator, selector: string): Promise<Read[]> {
    return root.evaluate((el, sel) => {
        const origin = el.getBoundingClientRect();
        const round = (n: number) => Math.round(n * 100) / 100;
        return [...el.querySelectorAll(sel)].map((found) => {
            const box = found.getBoundingClientRect();
            const style = getComputedStyle(found);
            return {
                x: round(box.left - origin.left), y: round(box.top - origin.top), w: round(box.width), h: round(box.height),
                size: style.fontSize, weight: style.fontWeight, line: style.lineHeight, caps: style.textTransform, family: style.fontFamily.split(",")[0]!.replace(/"/g, ""),
                radius: style.borderTopLeftRadius, edge: style.borderTopWidth, padStart: style.paddingLeft, padEnd: style.paddingRight,
                color: style.color, bg: style.backgroundColor,
            };
        });
    }, selector);
}

/** A theme colour, as the page computes it. */
function token(page: Page, name: string): Promise<string> {
    return page.evaluate((variable) => {
        const probe = document.createElement("span");
        probe.style.color = `var(${variable})`;
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
    }, name);
}

test.describe("The Studio's Configure tab, as designed (#1672)", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "read once, at the desktop width");

    test("C1: the head — a small label, the name at 16 / 600 and what the visual is, 4px apart, padded 16", async ({ page }) => {
        const { tab } = await openConfigure(page);
        const [label, name, is] = await read(tab, "[data-inspector=selection] > span");
        expect([label!.size, label!.weight, label!.line, label!.caps]).toEqual(["10px", "600", "12px", "uppercase"]);
        expect([name!.size, name!.weight, name!.line, name!.family]).toEqual(["16px", "600", "21px", "DM Sans Variable"]);
        expect([is!.size, is!.line, is!.family]).toEqual(["10.5px", "13px", "Chivo Mono Variable"]);
        expect(await tab.locator("[data-inspector-is]").textContent()).toBe("chart · column · sales");
        expect([label!.x, label!.y, name!.y - (label!.y + label!.h), is!.y - (name!.y + name!.h)]).toEqual([16, 16, 4, 4]);
    });

    test("C2: a field — its label 6px over a 32px select of radius 6, a 14px icon, Inter 13 and a 10px chevron; a hint on a 19px line; fields 12px apart", async ({ page }) => {
        const { tab } = await openConfigure(page);
        const [label] = await read(tab, "[data-configure=source] > span");
        expect([label!.size, label!.weight, label!.line, label!.caps, label!.family]).toEqual(["12.5px", "500", "15px", "none", "Inter Tight Variable"]);
        for (const select of ["[data-configure-source]", "[data-configure-click]"]) {
            const [box] = await read(tab, select);
            expect([box!.h, box!.radius, box!.edge, box!.padStart, box!.padEnd], select).toEqual([32, "6px", "1px", "12px", "10px"]);
            expect(box!.bg, select).toBe(await token(page, "--chakra-colors-bg-surface"));
        }
        const [box] = await read(tab, "[data-configure-source]");
        expect(box!.y - (label!.y + label!.h)).toBe(6);
        const [icon, name, caret] = await read(tab, "[data-configure-source] > span");
        expect([icon!.w, icon!.h, name!.size, name!.line, caret!.w, caret!.h]).toEqual([14, 14, "13px", "16px", 10, 10]);
        // Its words start a whole number of pixels under the box's edge.
        expect(name!.y - box!.y).toBe(8);
        const hints = await read(tab, "[data-configure-hint]");
        // The Filter field's hint is one line; the Follows field's runs to two (#1673).
        expect(hints.map((hint) => [hint.size, hint.line, hint.h])).toEqual([["12.5px", "19px", 19], ["12.5px", "19px", 19], ["12.5px", "19px", 19], ["12.5px", "19px", 38]]);
        expect(await tab.locator("[data-configure-hint]").allTextContents()).toEqual([
            "Switching view resets the wells.", "Column · categories or periods side by side",
            "Narrows this visual alone, before the page's filters.",
            "Pick a visual whose click selects: this one then shows what is selected there.",
        ]);
        // The section's fields: the source, the view and the kind, 12px apart.
        const fields = await read(tab, "[data-configure-section=kind] > [data-configure]");
        expect(fields.slice(1).map((field, at) => field.y - (fields[at]!.y + fields[at]!.h))).toEqual([12, 12]);
    });

    test("C3: the view's and the kind's segment groups are 32px of equal icon segments filling the row, the chosen one tinted; an option's is 24px of mono 10.5 / 600 capitals", async ({ page }) => {
        const { tab } = await openConfigure(page);
        const tint = await token(page, "--chakra-colors-brand-tint");
        for (const [name, count] of [["views", 5], ["kinds", 7]] as const) {
            const [group] = await read(tab, `[data-seg-strip=${name}]`);
            const segments = await read(tab, `[data-seg-strip=${name}] > button`);
            const icons = await read(tab, `[data-seg-strip=${name}] > button > svg`);
            expect([group!.h, group!.radius, group!.edge, segments.length], name).toEqual([32, "6px", "1px", count]);
            // Equal, and filling the group inside its edge.
            expect(Math.max(...segments.map((s) => s.w)) - Math.min(...segments.map((s) => s.w)), name).toBeLessThan(0.1);
            expect(segments.reduce((sum, s) => sum + s.w, 0), name).toBeCloseTo(group!.w - 2, 0);
            expect(segments.every((s) => s.h === 30), name).toBe(true);
            expect(icons.map((icon) => [icon.w, icon.h]), name).toEqual(icons.map(() => [14, 14]));
            expect(segments.filter((s) => s.bg === tint).length, name).toBe(1);
        }
        const [stack] = await read(tab, "[data-seg-strip=stack]");
        const names = await read(tab, "[data-seg-strip=stack] > button");
        expect([stack!.h, stack!.w, names.length]).toEqual([24, 287, 3]);
        expect(names.map((n) => [n.h, n.size, n.weight, n.line, n.caps])).toEqual(names.map(() => [22, "10.5px", "600", "14px", "uppercase"]));
        expect(await tab.locator("[data-seg-strip=stack] > button").allTextContents()).toEqual(["Clustered", "Stacked", "Percent"]);
    });

    test("C4: the wells are 14px apart, each label 6px over 32px pills — an 11px kind mark, Inter 13, a 22px aggregate chip, a 24px remove — and a value's menu is a head, 32px items and its form", async ({ page }) => {
        const { tab } = await openConfigure(page);
        const wells = await read(tab, "[data-well]");
        expect(wells.slice(1).map((well, at) => well.y - (wells[at]!.y + wells[at]!.h))).toEqual(wells.slice(1).map(() => 14));
        const [label] = await read(tab, "[data-well=values] > span");
        const [pill] = await read(tab, "[data-well=values] [data-well-pill]");
        expect([label!.size, label!.weight, label!.line, label!.caps]).toEqual(["10px", "600", "12px", "uppercase"]);
        expect([pill!.h, pill!.radius, pill!.edge, pill!.padStart, pill!.padEnd, pill!.y - (label!.y + label!.h)]).toEqual([32, "6px", "1px", "10px", "4px", 6]);
        const [kind] = await read(tab, "[data-well=values] [data-pill-grip]");
        const [mark] = await read(tab, "[data-well=values] [data-pill-grip] > svg");
        const [name] = await read(tab, "[data-well=values] [data-pill-name]");
        const [chip] = await read(tab, "[data-well=values] [data-pill-chip]");
        const [remove] = await read(tab, "[data-well=values] [data-pill-remove]");
        const [cross] = await read(tab, "[data-well=values] [data-pill-remove] > svg");
        expect([kind!.w, mark!.w, mark!.h]).toEqual([14, 11, 11]);
        expect([name!.size, name!.line, name!.family, name!.y - pill!.y]).toEqual(["13px", "16px", "Inter Tight Variable", 8]);
        expect([chip!.h, chip!.size, chip!.weight, chip!.line, chip!.caps, chip!.radius, chip!.y - pill!.y]).toEqual([22, "10px", "600", "22px", "uppercase", "4px", 5]);
        expect(chip!.bg).toBe(await token(page, "--chakra-colors-bg-subtle"));
        expect([remove!.w, remove!.h, cross!.w, cross!.h, remove!.y - pill!.y]).toEqual([24, 24, 14, 14, 4]);

        // Its name and its chip are one button, which opens its menu.
        await tab.locator("[data-well=values] [data-pill-open]").click();
        const menu = page.locator("[data-pill-menu=value]");
        await expect(menu).toBeVisible();
        await settled(page);
        const [head] = await read(menu, ":scope > span");
        const items = await read(menu, "[role=radio]");
        const icons = await read(menu, "[role=radio] svg");
        const [rule] = await read(menu, "[role=separator]");
        expect([head!.size, head!.weight, head!.caps]).toEqual(["10px", "600", "uppercase"]);
        expect(items.map((item) => [item.h, item.radius, item.size, item.line])).toEqual(items.map(() => [32, "4px", "13px", "16px"]));
        expect(icons.map((icon) => [icon.w, icon.h])).toEqual(icons.map(() => [11, 11]));
        expect(items.filter((item) => item.bg === (items[0]!.bg)).length).toBe(1);
        expect(rule!.h).toBe(1);
        const [formLabel] = await read(menu, "[data-field=period] label");
        const [period] = await read(menu, "[data-seg-strip=period]");
        expect([formLabel!.size, formLabel!.weight, formLabel!.caps, period!.h, period!.y - (formLabel!.y + formLabel!.h)]).toEqual(["12.5px", "500", "none", 24, 6]);
        await page.keyboard.press("Escape");
    });

    test("C5: the source's fields — a 32px heading naming the source and its count, a 32px search box, then 32px rows: a 7px grip, an 11px kind mark, Inter 13 and a 12px check for a placed field", async ({ page }) => {
        const { tab } = await openConfigure(page);
        const [heading] = await read(tab, "[data-configure=fields] > [data-fold] > button");
        const [search] = await read(tab, "[data-configure=fields] [data-fold-body] > div:nth-of-type(1)");
        expect([search!.h, search!.radius, search!.edge]).toEqual([32, "6px", "1px"]);
        const rows = await read(tab, "[data-field-row]");
        // Its heading says the source's name and how many fields it has, on one 32px line, open as closed.
        expect(heading!.h).toBe(32);
        expect(await tab.locator("[data-configure=fields] > [data-fold] > button").textContent()).toMatch(new RegExp(`^\\S.* fields · ${rows.length}$`));
        expect(rows.map((row) => row.h)).toEqual(rows.map(() => 32));
        const [grip, kind, name] = await read(tab, "[data-field-row] > span");
        const [, mark] = await read(tab, "[data-field-row] > span > svg");
        expect([grip!.w, kind!.w, mark!.w, mark!.h, name!.size, name!.line]).toEqual([7, 14, 11, 11, "13px", "16px"]);
        expect(name!.y - rows[0]!.y).toBe(8);
        const [check] = await read(tab, "[data-field-row][data-placed] > [role=img]");
        expect([check!.w, check!.h, check!.color]).toEqual([12, 12, await token(page, "--chakra-colors-status-pos")]);
        const groups = await read(tab, "[data-fields-group]");
        expect(groups.map((group) => [group.size, group.caps, group.h])).toEqual(groups.map(() => ["10px", "uppercase", 18]));
        // Focused, the box carries the focus ring; the input inside it draws none.
        await tab.locator("[data-fields-search]").focus();
        await settled(page);
        const rings = await tab.locator("[data-fields-search]").evaluate((input) => {
            const own = getComputedStyle(input);
            const box = getComputedStyle(input.parentElement!);
            return { input: [own.boxShadow, own.outlineStyle], box: box.boxShadow !== "none" };
        });
        expect(rings).toEqual({ input: ["none", "none"], box: true });
    });

    test("C7: a group of names never cuts one — a table's kinds equal while they fit, each as wide as its name in a pane a scroll bar narrows, a 28px row each narrower still", async ({ page }) => {
        const { tab } = await openConfigure(page);
        await tab.locator("[data-seg-strip=views]").getByRole("button", { name: "Table" }).click();
        const kinds = tab.locator("[data-seg-strip=kinds]");
        await expect(kinds.locator("button")).toHaveCount(3);
        await settled(page);
        /** How many of its names are cut, whether each segment is as wide as its own name, whether it is stacked, and its rows. */
        const state = () => kinds.evaluate((group) => ({
            cut: [...group.querySelectorAll("[data-seg-name]")].filter((said) => said.scrollWidth > said.clientWidth).length,
            own: group.hasAttribute("data-own"), stacked: group.hasAttribute("data-stack"),
            rows: [...group.querySelectorAll("button")].map((button) => Math.round(button.getBoundingClientRect().height)),
            height: group.getBoundingClientRect().height,
        }));
        expect(await state()).toEqual({ cut: 0, own: false, stacked: false, rows: [22, 22, 22], height: 24 });
        try {
            // A classic scroll bar takes 16px of the pane: three equal segments need 270 of its 267, each its own name 257.
            await tab.evaluate((el) => { (el as HTMLElement).style.width = "303px"; });
            await expect(kinds).toHaveAttribute("data-own", "");
            await settled(page);
            expect(await state()).toEqual({ cut: 0, own: true, stacked: false, rows: [22, 22, 22], height: 24 });
            // Narrower than their own names: three 28px rows ruled apart, inside the group's edge.
            await tab.evaluate((el) => { (el as HTMLElement).style.width = "280px"; });
            await expect(kinds).toHaveAttribute("data-stack", "");
            await settled(page);
            expect(await state()).toEqual({ cut: 0, own: false, stacked: true, rows: [28, 29, 29], height: 88 });
        } finally {
            await tab.evaluate((el) => { (el as HTMLElement).style.width = ""; });
        }
        await expect(kinds).not.toHaveAttribute("data-stack", "");
        await expect(kinds).not.toHaveAttribute("data-own", "");
    });

    test("C8: a visual's own filter — its label over the condition rows in place, inside the tab; its field's list opens under the rows, inside it; written, Remove filter under them — nothing scrolling sideways (ruled 19 November 2026)", async ({ page }) => {
        const { tab } = await openConfigure(page);
        const field = tab.locator("[data-configure=where]");
        await field.scrollIntoViewIfNeeded();
        const rows = field.locator("[data-studio-filter-rows]");
        await expect(rows.locator("[data-query-line=row]")).toHaveCount(1);
        /** Whether every part of the Filter field, and Remove filter, stands inside the tab, and the tab scrolls nothing sideways. */
        const inside = () => tab.evaluate((root) => {
            const pane = root.getBoundingClientRect();
            const parts = [...root.querySelectorAll("[data-configure=where], [data-configure=where] *, [data-configure-remove-filter]")]
                .map((el) => el.getBoundingClientRect()).filter((box) => box.width > 0);
            return { inside: parts.every((box) => box.left >= pane.left - 0.5 && box.right <= pane.right + 0.5), fits: root.scrollWidth <= root.clientWidth };
        });
        expect(await inside()).toEqual({ inside: true, fits: true });
        // Its field's slot opens the list under the rows.
        await rows.locator("[aria-haspopup=listbox]").first().click();
        const chooser = rows.locator("[data-chooser]");
        await expect(chooser).toBeVisible();
        await settled(page);
        expect(await inside()).toEqual({ inside: true, fits: true });
        // A field, then the first value its source holds: the condition is the visual's, and Remove filter stands under the rows.
        await chooser.locator("[role=option]", { hasText: "region" }).first().click();
        await expect(chooser.locator("[role=option]").first()).toBeVisible({ timeout: 20_000 });
        await chooser.locator("[role=option]").first().click();
        await expect(chooser).toHaveCount(0);
        await expect(tab.locator("[data-configure-remove-filter]")).toBeVisible();
        await settled(page);
        expect(await inside()).toEqual({ inside: true, fits: true });
    });

    test("C6: every part of the tab stands a whole number of pixels under its top", async ({ page }) => {
        const { tab } = await openConfigure(page);
        const parts = await read(tab, "[data-inspector], [data-configure], [data-well-pill], [data-field-row], [data-seg-strip], [data-configure-hint]");
        expect(parts.length).toBeGreaterThan(12);
        expect(parts.filter((part) => !Number.isInteger(part.y) || !Number.isInteger(part.h)).map((part) => [part.y, part.h])).toEqual([]);
    });

    for (const theme of ["light", "dark"] as const) {
        test(`C9 (${theme}): a combo series pill carrying right, dashed, split and LINE + POINTS stacks inside its box without crushing its name or overlapping kind/×`, async ({ page }) => {
            const { tab } = await openConfigure(page, theme);
            // Switch the selected visual to a Combo chart so its series well opens.
            await tab.locator("[data-seg-strip=kinds]").getByRole("button", { name: "Combo" }).click();
            const pill = tab.locator("[data-well=series] [data-well-pill]").first();
            await expect(pill).toBeVisible();
            await settled(page);

            // Configure the widest realistic series pill: Line + points, Right axis, Dashed (under its Style heading), Split by Channel —
            // in its settings, open under it in the tab (#1961).
            await pill.locator("[data-pill-open]").click();
            const menu = tab.locator("[data-well=series] [data-series-area]");
            await expect(menu).toBeVisible();
            await menu.locator('[data-seg-strip="mark"]').getByRole("button", { name: "Line + points" }).click();
            await menu.locator('[data-seg-strip="axis"]').getByRole("button", { name: "Right" }).click();
            await menu.locator('[data-series-section="style"] > button').click();
            await menu.locator('[data-seg-strip="dash"]').getByRole("button", { name: "Dashed" }).click();
            await menu.locator("[data-series-split]").click();
            await page.getByRole("option", { name: "Channel" }).click();
            await menu.locator('[data-seg-strip="axis"]').getByRole("button", { name: "Right" }).focus();
            await page.keyboard.press("Escape");
            await expect(page.locator("[data-pill-area]")).toHaveCount(0);
            await expect(pill.locator("[data-pill-open]")).toBeFocused();
            await expect(pill).toHaveAttribute("data-pill-stacked", "");
            await settled(page);

            const check = async () => {
                const measured = await tab.evaluate((root) => {
                    const p = root.querySelector<HTMLElement>("[data-well=series] [data-well-pill]")!;
                    const kind = p.querySelector<HTMLElement>("[data-pill-grip], [data-pill-field]")!;
                    const name = p.querySelector<HTMLElement>("[data-pill-name]")!;
                    const chip = p.querySelector<HTMLElement>("[data-pill-chip]")!;
                    const meta = p.querySelector<HTMLElement>("[data-pill-meta]")!;
                    const remove = p.querySelector<HTMLElement>("[data-pill-remove]")!;
                    const pb = p.getBoundingClientRect();
                    const kb = kind.getBoundingClientRect();
                    const nb = name.getBoundingClientRect();
                    const cb = chip.getBoundingClientRect();
                    const mb = meta.getBoundingClientRect();
                    const rb = remove.getBoundingClientRect();
                    const disjoint = (a: DOMRect, b: DOMRect) =>
                        a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;
                    const round = (n: number) => Math.round(n * 100) / 100;
                    return {
                        pillH: round(pb.height),
                        pillY: round(pb.top - root.getBoundingClientRect().top),
                        nameW: round(nb.width),
                        nameTopOffset: round(nb.top - pb.top),
                        nameClearsKind: nb.left >= kb.right - 0.5,
                        nameClearsRemove: nb.right <= rb.left + 0.5,
                        chipInside: cb.left >= pb.left - 0.5 && cb.right <= pb.right + 0.5 && cb.bottom <= pb.bottom + 0.5,
                        chipBelowKindAndRemove: cb.top >= kb.bottom - 0.5 && cb.top >= rb.bottom - 0.5,
                        chipNotTruncated: chip.scrollWidth <= chip.clientWidth + 1,
                        metaInside: mb.left >= pb.left - 0.5 && mb.right <= pb.right + 0.5 && mb.bottom <= pb.bottom + 0.5,
                        metaBelowNameAndRemove: mb.top >= nb.bottom - 0.5 && mb.top >= rb.bottom - 0.5,
                        chipAndMetaDisjoint: disjoint(cb, mb),
                        pillNoOverflow: p.scrollWidth <= p.clientWidth + 1,
                        tabNoOverflow: root.scrollWidth <= root.clientWidth + 1,
                        metaText: meta.textContent ?? "",
                        chipText: chip.textContent ?? "",
                    };
                });
                expect(measured.chipText).toBe("Line + points");
                expect(measured.metaText).toContain("right");
                expect(measured.metaText).toContain("dashed");
                expect(measured.metaText).toContain("split by Channel");
                expect(Number.isInteger(measured.pillH)).toBe(true);
                expect(Number.isInteger(measured.pillY)).toBe(true);
                expect(measured.nameW).toBeGreaterThanOrEqual(80);
                expect(measured.nameTopOffset).toBe(8);
                expect(measured.nameClearsKind).toBe(true);
                expect(measured.nameClearsRemove).toBe(true);
                expect(measured.chipInside).toBe(true);
                expect(measured.chipBelowKindAndRemove).toBe(true);
                expect(measured.chipNotTruncated).toBe(true);
                expect(measured.metaInside).toBe(true);
                expect(measured.metaBelowNameAndRemove).toBe(true);
                expect(measured.chipAndMetaDisjoint).toBe(true);
                expect(measured.pillNoOverflow).toBe(true);
                expect(measured.tabNoOverflow).toBe(true);
            };

            await check();
            // Still fits cleanly when a classic 16px scroll bar narrows the inspector pane.
            try {
                await tab.evaluate((el) => { (el as HTMLElement).style.width = "303px"; });
                await settled(page);
                await check();
            } finally {
                await tab.evaluate((el) => { (el as HTMLElement).style.width = ""; });
            }

            // Single well (`X AXIS`) carrying a note (`top 2 + Other`) with no chip also stacks cleanly.
            const xPill = tab.locator("[data-well=x] [data-well-pill]").first();
            await xPill.locator("[data-pill-open]").click();
            const groupMenu = tab.locator("[data-well=x] [data-pill-area=group] [data-pill-menu=group]");
            await expect(groupMenu).toBeVisible();
            await groupMenu.getByRole("button", { name: "Set" }).click();
            await xPill.locator("[data-pill-open]").click();
            await expect(groupMenu).toBeHidden();
            await expect(xPill).toHaveAttribute("data-pill-stacked", "");
            await settled(page);
            const xMeasured = await xPill.evaluate((p) => {
                const kind = p.querySelector<HTMLElement>("[data-pill-field]")!.getBoundingClientRect();
                const name = p.querySelector<HTMLElement>("[data-pill-name]")!.getBoundingClientRect();
                const meta = p.querySelector<HTMLElement>("[data-pill-meta]")!.getBoundingClientRect();
                const remove = p.querySelector<HTMLElement>("[data-pill-remove]")!.getBoundingClientRect();
                const pb = p.getBoundingClientRect();
                return {
                    h: Math.round(pb.height * 100) / 100,
                    nameClearsKind: name.left >= kind.right - 0.5,
                    nameClearsRemove: name.right <= remove.left + 0.5,
                    metaBelowTop: meta.top >= name.bottom - 0.5 && meta.top >= remove.bottom - 0.5,
                    metaInside: meta.left >= pb.left - 0.5 && meta.right <= pb.right + 0.5 && meta.bottom <= pb.bottom + 0.5,
                    noOverflow: p.scrollWidth <= p.clientWidth + 1,
                };
            });
            expect(Number.isInteger(xMeasured.h)).toBe(true);
            expect([xMeasured.nameClearsKind, xMeasured.nameClearsRemove, xMeasured.metaBelowTop, xMeasured.metaInside, xMeasured.noOverflow])
                .toEqual([true, true, true, true, true]);

            // A single-line pill carrying a wide ratio chip (`PER …`) keeps its name readable, keeps its chevron visible, and never collides with `×`.
            await tab.locator("[data-seg-strip=kinds]").getByRole("button", { name: "Column" }).click();
            await tab.locator("[data-configure-source]").click();
            await page.getByRole("option", { name: /Returns/ }).click();
            await tab.locator("[data-well=values] [data-well-add]").click();
            await page.getByRole("option", { name: "Refunded" }).click();
            const valPill = tab.locator("[data-well=values] [data-well-pill]").last();
            await expect(valPill).toBeVisible();
            await valPill.locator("[data-pill-open]").click();
            const valArea = tab.locator("[data-well=values] [data-pill-area=value]");
            const valMenu = valArea.locator("[data-pill-menu=value]");
            await expect(valMenu).toBeVisible();
            await valMenu.locator("[data-aggregate=ratio]").click();
            // Per another field swaps the aggregates for its chooser, in place.
            const perMenu = valArea.locator("[data-pill-menu=per]");
            await expect(perMenu).toBeVisible();
            await perMenu.getByRole("option", { name: "Items" }).click();
            await valPill.locator("[data-pill-open]").click();
            await expect(valArea).toHaveCount(0);
            await expect(valPill).not.toHaveAttribute("data-pill-stacked", "");
            await settled(page);
            try {
                await tab.evaluate((el) => { (el as HTMLElement).style.width = "240px"; });
                await settled(page);
                const ratioMeasured = await valPill.evaluate((p) => {
                    const name = p.querySelector<HTMLElement>("[data-pill-name]")!.getBoundingClientRect();
                    const chip = p.querySelector<HTMLElement>("[data-pill-chip]")!;
                    const cb = chip.getBoundingClientRect();
                    const caret = chip.querySelector<SVGElement>("svg")!.getBoundingClientRect();
                    const remove = p.querySelector<HTMLElement>("[data-pill-remove]")!.getBoundingClientRect();
                    const pb = p.getBoundingClientRect();
                    return {
                        nameW: Math.round(name.width),
                        nameClearsChip: name.right <= cb.left + 0.5,
                        chipClearsRemove: cb.right <= remove.left + 0.5,
                        caretInsideChip: caret.right <= cb.right + 0.5 && caret.width > 0,
                        chipInsidePill: cb.right <= pb.right + 0.5,
                        noOverflow: p.scrollWidth <= p.clientWidth + 1,
                    };
                });
                expect(ratioMeasured.nameW).toBeGreaterThanOrEqual(48);
                expect([ratioMeasured.nameClearsChip, ratioMeasured.chipClearsRemove, ratioMeasured.caretInsideChip, ratioMeasured.chipInsidePill, ratioMeasured.noOverflow])
                    .toEqual([true, true, true, true, true]);
            } finally {
                await tab.evaluate((el) => { (el as HTMLElement).style.width = ""; });
            }
        });
    }
});

test.describe("Studio inspector stacked pills on phone viewports", () => {
    test.skip(({ isMobile }) => !isMobile, "measured on the phone");

    test("C9 (phone): stacked list-well and single-well pills lay out cleanly even when triggers sit inside display:contents wrappers", async ({ page }) => {
        await page.setViewportSize({ width: 470, height: 1000 });
        await page.goto("/?theme=dark#e3/studio/studio/studioContent");
        await page.waitForSelector("header", { timeout: 20_000 });
        const entry = page.locator("[data-index]", { has: page.locator('a[href="#e3/studio/studio/studioContent"]') });
        await entry.scrollIntoViewIfNeeded();
        const frame = entry.locator("[data-builder-frame][data-phone]");
        const tile = frame.locator("[data-snap-grid-tile]", { has: page.locator("[data-studio-visual-tile]") }).first();
        await expect(tile).toBeVisible({ timeout: 30_000 });
        await tile.click();
        await settled(page);

        await frame.locator("[data-pane-tab='end']").click();
        await settled(page);
        const tab = frame.locator("[data-frame-drawer][data-open] [data-studio-configure]");
        await expect(tab.locator("[data-well]").first()).toBeVisible({ timeout: 20_000 });

        await tab.locator("[data-seg-strip=kinds]").getByRole("button", { name: "Combo" }).click();
        const pill = tab.locator("[data-well=series] [data-well-pill]").first();
        await expect(pill).toBeVisible();
        await settled(page);

        // The pill's button opens its settings in place (#1961): no popover's trigger, so it is a child of its row.
        expect(await pill.evaluate((p) => p.querySelector<HTMLElement>("[data-pill-open]")!.parentElement === p)).toBe(true);

        await pill.locator("[data-pill-open]").click();
        // In the drawer, under the pill; nothing in the overlay.
        const menu = tab.locator("[data-well=series] [data-series-area]");
        await expect(menu).toBeVisible();
        await expect(frame.locator('[data-frame-slot="overlay"] [data-pill-menu], [data-frame-slot="overlay"] [data-pill-area]')).toHaveCount(0);
        await menu.locator('[data-seg-strip="mark"]').getByRole("button", { name: "Line + points" }).click();
        await menu.locator('[data-seg-strip="axis"]').getByRole("button", { name: "Right" }).click();
        await menu.locator("[data-series-split]").click();
        await frame.getByRole("option", { name: "Channel" }).click();
        await menu.locator('[data-seg-strip="axis"]').getByRole("button", { name: "Right" }).focus();
        await page.keyboard.press("Escape");
        await expect(menu).toHaveCount(0);
        // Esc took the settings, not the drawer.
        await expect(frame.locator("[data-frame-drawer][data-open]")).toHaveCount(1);
        await expect(pill.locator("[data-pill-open]")).toBeFocused();
        await expect(pill).toHaveAttribute("data-pill-stacked", "");
        await settled(page);

        const measured = await pill.evaluate((p) => {
            const kind = p.querySelector<HTMLElement>("[data-pill-grip]")!.getBoundingClientRect();
            const name = p.querySelector<HTMLElement>("[data-pill-name]")!.getBoundingClientRect();
            const chip = p.querySelector<HTMLElement>("[data-pill-chip]")!.getBoundingClientRect();
            const meta = p.querySelector<HTMLElement>("[data-pill-meta]")!.getBoundingClientRect();
            const remove = p.querySelector<HTMLElement>("[data-pill-remove]")!.getBoundingClientRect();
            const pb = p.getBoundingClientRect();
            return {
                nameW: Math.round(name.width),
                nameClearsKind: name.left >= kind.right - 0.5,
                nameClearsRemove: name.right <= remove.left + 0.5,
                chipBelowTop: chip.top >= name.bottom - 0.5 && chip.top >= remove.bottom - 0.5,
                chipInside: chip.left >= pb.left - 0.5 && chip.right <= pb.right + 0.5 && chip.bottom <= pb.bottom + 0.5,
                metaInside: meta.left >= pb.left - 0.5 && meta.right <= pb.right + 0.5 && meta.bottom <= pb.bottom + 0.5,
                noOverflow: p.scrollWidth <= p.clientWidth + 1,
            };
        });
        expect(measured.nameW).toBeGreaterThanOrEqual(80);
        expect([measured.nameClearsKind, measured.nameClearsRemove, measured.chipBelowTop, measured.chipInside, measured.metaInside, measured.noOverflow])
            .toEqual([true, true, true, true, true, true]);

        // Also check single-well stacked pill (`X AXIS`, whose `pillKind` button is also wrapped in `display: contents` by FieldChooser).
        const xPill = tab.locator("[data-well=x] [data-well-pill]").first();
        await xPill.locator("[data-pill-open]").click();
        const groupMenu = tab.locator("[data-well=x] [data-pill-area=group] [data-pill-menu=group]");
        await expect(groupMenu).toBeVisible();
        await groupMenu.getByRole("button", { name: "Set" }).click();
        await xPill.locator("[data-pill-open]").click();
        await expect(groupMenu).toHaveCount(0);
        await expect(xPill).toHaveAttribute("data-pill-stacked", "");
        await settled(page);

        const xMeasured = await xPill.evaluate((p) => {
            const kind = p.querySelector<HTMLElement>("[data-pill-field]")!;
            const kb = kind.getBoundingClientRect();
            const nb = p.querySelector<HTMLElement>("[data-pill-name]")!.getBoundingClientRect();
            const mb = p.querySelector<HTMLElement>("[data-pill-meta]")!.getBoundingClientRect();
            const rb = p.querySelector<HTMLElement>("[data-pill-remove]")!.getBoundingClientRect();
            const pb = p.getBoundingClientRect();
            return {
                kindWrapped: kind.parentElement !== p && getComputedStyle(kind.parentElement!).display === "contents",
                nameClearsKind: nb.left >= kb.right - 0.5,
                nameClearsRemove: nb.right <= rb.left + 0.5,
                metaBelowTop: mb.top >= nb.bottom - 0.5 && mb.top >= rb.bottom - 0.5,
                metaInside: mb.left >= pb.left - 0.5 && mb.right <= pb.right + 0.5 && mb.bottom <= pb.bottom + 0.5,
                noOverflow: p.scrollWidth <= p.clientWidth + 1,
            };
        });
        expect([xMeasured.kindWrapped, xMeasured.nameClearsKind, xMeasured.nameClearsRemove, xMeasured.metaBelowTop, xMeasured.metaInside, xMeasured.noOverflow])
            .toEqual([true, true, true, true, true, true]);
    });
});
