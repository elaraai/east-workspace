/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE for details.
 */
/**
 * Split loads and Find a fit (#1332, `Allocation Spec.md` §9.10) on the real
 * in-page e3, over the kiln yard's Wed 12: a split booking's card line, its
 * remainder in warn-text and cut where the card cuts it (A70); its allocations in
 * the Inspector, a card each (#2095), and the row under them that places what they
 * leave, its Chooser in an anchored popover (A71); the Table's lines, one an
 * allocation and one more for the remainder, each inside its cell (#2096); and an
 * issue's Find a fit, which opens that Chooser, the fits best first (A74) —
 * measured in the page, from 1440px to a 294px frame, nothing leaving the frame.
 * And a booking wholly on one kiln split onto a second (#1362), saved to e3 and
 * read back.
 */
import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { FILE, open, size, token } from "./allocation-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";

const endPane = (frame: Locator) => frame.locator('[data-frame-slot="end"]');
const details = (frame: Locator) => frame.locator('[data-allocation-inspector="details"]');
/**
 * What leaves a box sideways, or scrolls inside it sideways: each by its tag and the nearest part around it that names itself. Only a
 * scroll container can scroll — a box whose overflow is visible may paint past itself, as a touch target's halo does by design.
 */
const leaves = (sheet: Element) => {
    const box = sheet.getBoundingClientRect(), out: string[] = [];
    const own = (el: Element) => `${el.tagName.toLowerCase()}${el.attributes.length > 0 ? `[${el.attributes[0]!.name}]` : ""}`;
    const named = (el: Element) => [...el.attributes].find(a => a.name.startsWith("data-") && a.name !== "data-scope" && a.name !== "data-part");
    const name = (el: Element) => {
        let up = el.parentElement;
        while (up !== null && up !== sheet && named(up) === undefined) up = up.parentElement;
        return up === null || up === sheet ? own(el) : `${own(el)} in ${up.tagName.toLowerCase()}[${named(up)!.name}]`;
    };
    for (const el of [sheet, ...sheet.querySelectorAll("*")]) {
        const scrolls = ["auto", "scroll"].includes(getComputedStyle(el).overflowX);
        if (scrolls && el.scrollWidth - el.clientWidth > 1) out.push(`${name(el)} scrolls sideways`);
        const b = el.getBoundingClientRect();
        if (b.width === 0 || b.height === 0) continue;
        if (b.right > box.right + 0.5 || b.left < box.left - 0.5) out.push(`${name(el)} leaves the box`);
    }
    return out;
};
/** Opens the Inspector where it is closed: a phone's from its tab, else from its rail. */
async function openInspector(page: Page, frame: Locator): Promise<void> {
    const tab = frame.locator("[data-pane-tab='end']");
    if (await tab.count() > 0) {
        // One view at a time, over the tabs: the Library's closed first.
        if (await frame.locator("[data-pane-tab='start']").getAttribute("aria-selected") === "true") { await page.keyboard.press("Escape"); await settled(page); }
        if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
    } else if (await endPane(frame).getAttribute("data-collapsed") !== null) await endPane(frame).getByRole("button", { name: "Expand Inspector" }).click();
    await settled(page);
}
/** The Chooser open: its options in their groups, its popover's width, whether that is in the window, and what leaves it sideways. */
const chooserOpen = (page: Page) => page.locator("[data-chooser]").evaluate((root) => {
    const sheet = root.closest("[role=dialog]") ?? root, box = sheet.getBoundingClientRect(), out: string[] = [];
    for (const n of sheet.querySelectorAll("*")) { const b = n.getBoundingClientRect(); if (b.width > 0 && (b.right > box.right + 0.5 || b.left < box.left - 0.5)) out.push(n.tagName.toLowerCase()); }
    return { width: Math.round(box.width), inView: box.left >= -0.5 && box.right <= window.innerWidth + 0.5, out, option: Math.round(root.querySelector("[role=option]")!.getBoundingClientRect().height),
        groups: [...root.querySelectorAll("[role=group]")].map(group => group.getAttribute("aria-label")) };
});
/** The page scrolls sideways by this much: nothing may. */
const pageOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const theme of LAYOUT_THEMES) {
    test(`A70, A71 — a split booking: its card's line cut where the card cuts it, the remainder in warn-text and whole in its tooltip; its allocations a card each, their resource and their amount on one line; what they leave a row that places it, its Chooser in an anchored popover (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 2160, height: 1200 });
        const entry = await open(page, "allocationSplit", theme);
        await size(page, entry, 1440);
        const frame = entry.locator("[data-allocation-frame]").first();
        const [warnText, strong] = [await token(page, "fg-warning"), await token(page, "border-strong")];
        // The card: `→ K-601 + 1 · 4 m³ unallocated`, its line one line inside the card, cut with an ellipsis; the remainder warn-text 600.
        const card = frame.locator('[data-allocation-timeline] [data-allocation-card="3201"]');
        await card.scrollIntoViewIfNeeded();
        const line = await card.evaluate((el) => {
            const to = el.querySelector("[data-allocation-to]")!, left = to.querySelector("[data-allocation-left]")!, s = getComputedStyle(to), c = el.getBoundingClientRect(), b = to.getBoundingClientRect();
            return { text: to.textContent, inside: b.left >= c.left - 0.5 && b.right <= c.right + 0.5, cut: to.scrollWidth > to.clientWidth, ellipsis: s.textOverflow, wrap: s.whiteSpace,
                left: [getComputedStyle(left).color, getComputedStyle(left).fontWeight], title: el.getAttribute("title") };
        });
        expect(line).toMatchObject({ text: "K-601 + 1 · 4 m³ unallocated", inside: true, cut: true, ellipsis: "ellipsis", wrap: "nowrap", left: [warnText, "600"] });
        expect(line.title).toContain("on K-601 + 1 · 4 m³ unallocated");
        // A card per allocation, its resource, its amount and its × on one 32px line, every part of it inside the pane; what they leave the row
        // under them, dashed in warn.
        await card.click(); await settled(page);
        const body = details(frame);
        await expect(body.locator("[data-inspector-title]")).toHaveText("LD-2232 · 30 m³");
        const allocations = await body.locator("[data-allocation-cards]").evaluate((root) => ({
            cards: [...root.querySelectorAll("[data-allocation-part]")].map((of) => {
                const line = [...of.firstElementChild!.children].map(c => c.getBoundingClientRect()), s = getComputedStyle(of);
                return { of: of.getAttribute("data-allocation-part"), amount: of.querySelector("input")!.value, level: new Set(line.map(b => Math.round(b.top + b.height / 2))).size, field: Math.round(line[0]!.height),
                    border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}` };
            }),
            rest: root.querySelector("[data-allocation-rest]")!.textContent,
        }));
        expect(allocations.cards).toEqual([["K-601", "20"], ["K-208", "6"]].map(([of, amount]) => ({ of, amount, level: 1, field: 32, border: `1px solid ${strong}` })));
        expect(allocations.rest).toContain("4 m³ unallocated");
        expect(await endPane(frame).locator(":scope > *").first().evaluate(leaves)).toEqual([]);
        // With something left there is nothing to split off: the row places it. Its popover is anchored, 320px, the fits for 4 m³ first.
        await expect(body.locator("[data-allocation-split-open]")).toHaveCount(0);
        await body.locator("[data-allocation-rest]").click(); await settled(page);
        const popover = page.locator("[data-chooser]");
        await expect(popover.getByRole("option", { name: /^K-/ }).first()).toBeVisible();
        await expect(popover.locator("[role=option][data-state=refused]").first()).toBeVisible();
        const laid = await chooserOpen(page);
        expect(laid).toMatchObject({ width: 320, inView: true, out: [], groups: ["Resources that fit", "Doesn’t fit"] });
        expect(laid.option).toBeGreaterThanOrEqual(40);
        await page.keyboard.press("Escape"); await settled(page);
        await expect(popover).toBeHidden();
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    });

    test(`A71 — the Table's split booking: one row, a 36px line an allocation, its 28px chip on the rule-strong border saying its resource and its quantity, and one more for what they leave, a dashed 28px placeholder; every cell inside its column at the Table's least width (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 2160, height: 1200 });
        const entry = await open(page, "allocationTable", theme);
        await size(page, entry, 1440);
        const frame = entry.locator("[data-allocation-frame]").first();
        await frame.getByRole("button", { name: "Next day", exact: true }).click(); await settled(page);
        const row = frame.locator('[data-allocation-row="booking:3201"]');
        await row.scrollIntoViewIfNeeded(); await settled(page);
        const [strong, ink2, warnText] = [await token(page, "border-strong"), await token(page, "fg-strong"), await token(page, "fg-warning")];
        const at = await row.evaluate((root) => {
            const r = root.getBoundingClientRect(), heads = [...root.closest("[data-allocation-table]")!.querySelectorAll("[data-allocation-table-head] > *")].map(head => head.getBoundingClientRect());
            const resource = heads[heads.length - 3]!, load = heads[heads.length - 2]!, line = (el: Element) => { const b = el.getBoundingClientRect(); return (b.top + b.height / 2 - r.top - 18) / 36; };
            const under = (el: Element, head: DOMRect) => { const b = el.getBoundingClientRect(); return b.left >= head.left - 0.5 && b.right <= head.right + 0.5; };
            const chips = [...root.querySelectorAll('[data-allocation-chip="part"]')].map((chip) => {
                const s = getComputedStyle(chip), quantity = chip.children[1]!, qs = getComputedStyle(quantity);
                return { of: chip.getAttribute("data-allocation-part"), line: Math.round(line(chip) * 10) / 10, h: Math.round(chip.getBoundingClientRect().height), border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
                    inside: under(chip, resource), quantity: [quantity.textContent, qs.color, qs.fontSize], cut: [...chip.children].some(k => k.scrollWidth > k.clientWidth + 0.5),
                    buttons: [...chip.querySelectorAll("button")].map(b => b.getAttribute("aria-label")) };
            });
            const plus = root.querySelector('[data-allocation-placeholder="remainder"]')!, ps = getComputedStyle(plus), words = plus.querySelector('[data-say="idle"]')!, rest = root.querySelector("[data-allocation-rest]")!;
            return { height: Math.round(r.height), chips, figures: [...root.querySelectorAll("[data-allocation-figure], [data-allocation-rest]")].map(el => [Math.round(line(el) * 10) / 10, under(el, load)]),
                plus: { line: Math.round(line(plus) * 10) / 10, h: Math.round(plus.getBoundingClientRect().height), border: `${ps.borderTopWidth} ${ps.borderTopStyle} ${ps.borderTopColor}`, inside: under(plus, resource), whole: words.scrollWidth <= words.clientWidth + 0.5 },
                rest: [rest.textContent, getComputedStyle(rest).color] };
        });
        expect(at.height).toBe(108);
        expect(at.chips).toEqual([["K-601", "20 m³"], ["K-208", "6 m³"]].map(([of, quantity], line) => ({ of, line, h: 28, border: `1px solid ${strong}`, inside: true, quantity: [quantity, ink2, "10.5px"], cut: false,
            buttons: [`Move the ${quantity} on ${of} to another resource`, `Unlink LD-2232 from ${of}`] })));
        // `+ resource` on the line after them, what is left beside it in warn-text; each line's load level with its chip, under its head.
        expect(at.plus).toEqual({ line: 2, h: 28, border: `1px dashed ${strong}`, inside: true, whole: true });
        expect(at.rest).toEqual(["4 m³ unallocated", warnText]);
        expect(at.figures).toEqual([[0, true], [1, true], [2, true]]);
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    });

    test(`A74 — an issue's Find a fit at 1440/768/600 and in a phone's frames of 390 and 294: it opens the booking's Chooser over what is left, the fits best first, inside the window (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const entry = await open(page, "allocationSplit", theme);
        const frame = entry.locator("[data-allocation-frame]").first();
        for (const width of [1440, 768, 600, 390, 294]) {
            await size(page, entry, width);
            // The fix, pressed under its issue in the Inspector — opened over main where it overlays it.
            const end = endPane(frame);
            await openInspector(page, frame);
            await end.getByRole("tab", { name: /^Issues/ }).click(); await settled(page);
            await end.locator('[data-allocation-issue-group="unallocated"]').getByRole("button", { name: "Find a fit", exact: true }).click(); await settled(page);
            await expect(details(frame).locator("[data-inspector-title]"), `${width}px`).toHaveText("LD-2232 · 30 m³");
            const fits = page.locator("[data-chooser]").getByRole("group", { name: "Resources that fit" }).getByRole("option");
            await expect(fits.first(), `${width}px`).toBeVisible();
            expect(await chooserOpen(page), `${width}px`).toMatchObject({ inView: true, out: [] });
            expect(await pageOverflow(page), `${width}px page`).toBeLessThanOrEqual(0);
            await page.keyboard.press("Escape"); await settled(page);
            await expect(page.locator("[data-chooser]")).toHaveCount(0);
            if (await end.getAttribute("data-pane-mode") === "overlay" && await end.getAttribute("data-collapsed") === null) { await end.getByRole("button", { name: "Collapse Inspector" }).click(); await settled(page); }
        }
    });

    test(`the split booking at 1440/768/600 and in a phone's frames of 390 and 294: its allocations inside the Inspector, beside main or over it; what they leave placed from a popover inside the window; nothing leaves the frame (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const entry = await open(page, "allocationSplit", theme);
        const frame = entry.locator("[data-allocation-frame]").first();
        const end = endPane(frame);
        await size(page, entry, 1440);
        const card = frame.locator('[data-allocation-timeline] [data-allocation-card="3201"]');
        await card.scrollIntoViewIfNeeded();
        await card.click(); await settled(page);
        for (const width of [1440, 768, 600, 390, 294]) {
            await size(page, entry, width);
            await openInspector(page, frame);
            await expect(details(frame).locator("[data-allocation-cards] [data-allocation-part]"), `${width}px`).toHaveCount(2);
            expect(await end.locator(":scope > *").first().evaluate(leaves), `${width}px`).toEqual([]);
            expect(await frame.evaluate(root => root.scrollWidth - root.clientWidth), `${width}px frame`).toBeLessThanOrEqual(1);
            await details(frame).locator("[data-allocation-rest]").click(); await settled(page);
            const popover = page.locator("[data-chooser]");
            await expect(popover.getByRole("option").first(), `${width}px`).toBeVisible();
            expect(await chooserOpen(page), `${width}px popover`).toMatchObject({ inView: true, out: [] });
            expect(await pageOverflow(page), `${width}px page`).toBeLessThanOrEqual(0);
            await page.keyboard.press("Escape"); await settled(page);
            await expect(popover).toBeHidden();
            if (await end.getAttribute("data-pane-mode") === "overlay") { await end.getByRole("button", { name: "Collapse Inspector" }).click(); await settled(page); }
        }
    });
}

test(`#1362, A71 — a booking wholly on one kiln splits onto a second on e3: Split… takes half of LD-2210's 32 m³ off K-108 onto the kiln the fit offers first; Save writes both allocations, and the board remounted reads them back (light) @desktop`, async ({ page }) => {
    await page.setViewportSize({ width: 2160, height: 1200 });
    const entry = await open(page, "allocationKilnYard");
    await size(page, entry, 1440);
    const frame = entry.locator("[data-allocation-frame]").first();
    const card = frame.locator('[data-allocation-timeline] [data-allocation-card="3113"]');
    await card.scrollIntoViewIfNeeded();
    await card.click(); await settled(page);
    const opener = details(frame).locator("[data-allocation-split-open]");
    await expect(opener).toHaveAttribute("title", "Split LD-2210 · 32 m³ on K-108");
    await opener.click(); await settled(page);
    const popover = page.locator('[data-allocation-split="3113"]');
    await expect(popover.getByRole("spinbutton")).toHaveValue("16");
    // The kiln the yard's fit ranks first for 16 m³, K-108 left out.
    const fits = popover.getByRole("group", { name: "Resources that fit" }).getByRole("option");
    await expect(fits.first()).toBeVisible();
    const to = await fits.first().evaluate(o => o.querySelector("[data-option-label]")!.textContent!);
    expect(to).not.toBe("K-108");
    await fits.first().click(); await settled(page);
    const allocations = (at: Locator) => details(at).locator("[data-allocation-cards] [data-allocation-part]")
        .evaluateAll(cards => Object.fromEntries(cards.map(of => [of.getAttribute("data-allocation-part"), Number(of.querySelector("input")!.value)])));
    expect(await allocations(frame)).toEqual({ "K-108": 16, [to]: 16 });
    await expect(card).toHaveAttribute("data-draft", "");
    await frame.getByRole("button", { name: "Save", exact: true }).click();
    await expect(card).not.toHaveAttribute("data-draft", "");
    // Another example and back: the board reads the day the record now holds.
    await page.evaluate(() => { location.hash = "#e3/plan/plan/planTargetState"; });
    await expect(page.locator("[data-plan-frame]").first()).toBeVisible({ timeout: 30_000 });
    await page.evaluate(key => { location.hash = key; }, `#${FILE}/allocationKilnYard`);
    await entry.scrollIntoViewIfNeeded();
    await expect(entry.locator("[data-allocation-frame]").first()).toBeVisible({ timeout: 30_000 });
    await settled(page);
    await size(page, entry, 1440);
    const again = entry.locator("[data-allocation-frame]").first();
    const saved = again.locator('[data-allocation-timeline] [data-allocation-card="3113"]');
    await saved.scrollIntoViewIfNeeded();
    await saved.click(); await settled(page);
    expect(await allocations(again)).toEqual({ "K-108": 16, [to]: 16 });
    await expect(saved).not.toHaveAttribute("data-draft", "");
});
