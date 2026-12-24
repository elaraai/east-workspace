/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE for details.
 */
/**
 * The Allocation's Table (#1329) on the real in-page e3: the mock's anatomy —
 * its column heads, a booking's row and a free row, the chips, the placeholders
 * and the statuses — and the shared Chooser where a cell lays it (#1322),
 * measured in the page (`Allocation Spec.md` §8); its columns at their narrow and
 * their wide tracks (#2096); the Table at every width, scrolling inside its
 * panel with nothing overflowing the page, each chip holding its parts; and a
 * chip's drag onto a free row (A45, A47).
 */
import { expect, type Locator } from "playwright/test";
import { test } from "./kept-page";
import { open, size, token } from "./allocation-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";

/** An element's type, as the page draws it. */
const type = (el: Element) => { const s = getComputedStyle(el); return { size: s.fontSize, weight: s.fontWeight, mono: /mono/i.test(s.fontFamily) }; };
/** A free row's key: its lane and its slot's time. */
const freeRow = (table: Locator, lane: string, hh: string, mm: string) => table.locator(`[data-allocation-row="slot:${lane}|2027-05-11T${hh}:${mm}:00.000"]`);

for (const theme of LAYOUT_THEMES) {
    test(`Table anatomy is the mock's: heads, a booking's row, a free row, chips, placeholders, statuses (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 2160, height: 1200 });
        const entry = await open(page, "allocationTable", theme);
        await size(page, entry, 1440);
        const table = entry.locator("[data-allocation-table]").first();
        // The heads: 36px over a rule, mono 10px 600 uppercase tracked 0.14em in ink-4; the columns' fixed widths, in a panel's table
        // under 860px of its own, where a row's status is its dot.
        const head = table.locator("[data-allocation-table-head]");
        expect(await head.evaluate(el => { const s = getComputedStyle(el); return [el.getBoundingClientRect().height, s.fontSize, s.fontWeight, s.textTransform, s.letterSpacing, /mono/i.test(s.fontFamily)]; }))
            .toEqual([36, "10px", "600", "uppercase", "1.4px", true]);
        expect(await head.evaluate(el => getComputedStyle(el).color)).toBe(await token(page, "fg-subtle"));
        const widths = await head.evaluate(el => [...el.children].map(c => Math.round(c.getBoundingClientRect().width)));
        expect([widths[0], widths[1], widths[3], widths[4], widths[7]]).toEqual([62, 60, 60, 72, 32]);
        // A booking's row: 36px; its time ink 11px 500, its lane ink-3 10.5px 500.
        const booking = table.locator('[data-allocation-row="booking:3101"]');
        expect(await booking.evaluate(el => el.getBoundingClientRect().height)).toBe(36);
        const [time, lane] = [booking.locator(":scope > *").nth(0), booking.locator(":scope > *").nth(1)];
        expect(await time.evaluate(type)).toEqual({ size: "11px", weight: "500", mono: true });
        expect(await time.evaluate(el => getComputedStyle(el).color)).toBe(await token(page, "fg"));
        expect(await lane.evaluate(type)).toEqual({ size: "10.5px", weight: "500", mono: true });
        expect(await lane.evaluate(el => getComputedStyle(el).color)).toBe(await token(page, "fg-muted"));
        // Its chip: 28px on the rule-strong border, radius 4; the code 11px 600 in ink, the meta 10px ink-4; its chevron and × 20px targets.
        const chip = booking.locator("[data-allocation-chip=request]");
        expect(await chip.evaluate(el => { const s = getComputedStyle(el); return [el.getBoundingClientRect().height, s.borderTopStyle, s.borderTopColor, s.borderTopLeftRadius]; }))
            .toEqual([28, "solid", await token(page, "border-strong"), "4px"]);
        expect(await chip.locator("span").nth(1).evaluate(type)).toEqual({ size: "11px", weight: "600", mono: true });
        expect(await chip.locator("span").nth(2).evaluate(el => [getComputedStyle(el).fontSize, getComputedStyle(el).color])).toEqual(["10px", await token(page, "fg-subtle")]);
        expect(await chip.locator("button").evaluateAll(els => els.map(e => [Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]))).toEqual([[20, 20], [20, 20]]);
        // Its quantity right-aligned 11px; its load 10.5px 500 in ink-2; its status 10.5px 600 uppercase tracked 0.1em in ink-3, an 8px dot in pos.
        const units = booking.locator(":scope > *").nth(3);
        expect(await units.evaluate(el => [getComputedStyle(el).fontSize, getComputedStyle(el).textAlign])).toEqual(["11px", "right"]);
        const load = booking.locator("[data-allocation-figure]");
        expect(await load.evaluate(el => [getComputedStyle(el).fontSize, getComputedStyle(el).fontWeight, getComputedStyle(el).color])).toEqual(["10.5px", "500", await token(page, "fg-strong")]);
        const status = booking.locator("[data-status]");
        expect(await status.evaluate(el => { const s = getComputedStyle(el); return [s.fontSize, s.fontWeight, s.textTransform, s.letterSpacing, s.color]; }))
            .toEqual(["10.5px", "600", "uppercase", "1.05px", await token(page, "fg-muted")]);
        expect(await status.locator("span").first().evaluate(el => [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height), getComputedStyle(el).backgroundColor]))
            .toEqual([8, 8, await token(page, "status-pos")]);
        // A free row: a dashed placeholder, italic 10.5px ink-4, spanning the request's, the quantity's and the app's columns; its time ink-3; Free in ink-5.
        const free = freeRow(table, "B-1", "00", "15");
        const placeholder = free.locator("[data-allocation-placeholder=request]");
        expect(await placeholder.evaluate(el => { const s = getComputedStyle(el); return [el.getBoundingClientRect().height, s.borderTopStyle, s.borderTopColor, s.fontStyle, s.fontSize, s.color]; }))
            .toEqual([28, "dashed", await token(page, "border-strong"), "italic", "10.5px", await token(page, "fg-subtle")]);
        expect(Math.abs(await placeholder.evaluate(el => el.parentElement!.getBoundingClientRect().width) - (widths[2]! + widths[3]! + widths[4]!))).toBeLessThanOrEqual(1);
        expect(await free.locator(":scope > *").first().evaluate(el => getComputedStyle(el).color)).toBe(await token(page, "fg-muted"));
        expect(await free.locator("[data-status] span").first().evaluate(el => getComputedStyle(el).backgroundColor)).toBe(await token(page, "fg-faint"));
        // A band: the shared group band, its row count a 16px badge on paper-3.
        const band = table.locator("[data-allocation-band]").first();
        await expect(band).toHaveAttribute("aria-expanded", "true");
        const count = band.locator("[data-schedule-group-content] > span").nth(1);
        expect(await count.evaluate(el => [Math.round(el.getBoundingClientRect().height), getComputedStyle(el).backgroundColor])).toEqual([16, await token(page, "bg-subtle")]);
    });

    test(`the Chooser where a cell lays it: the popover's 320px, a 32px search, 24px heads, 40px options, the reasons, a 32px foot (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 2160, height: 1200 });
        const entry = await open(page, "allocationTable", theme);
        await size(page, entry, 1440);
        const table = entry.locator("[data-allocation-table]").first();
        await table.locator('[data-allocation-row="booking:3101"] [data-allocation-cell-side=resource] [aria-haspopup=listbox]').click();
        const list = page.locator("[data-chooser]");
        await expect(list.getByRole("option", { name: /K-601/ })).toBeVisible();
        await expect(list.locator("[role=group][aria-label='Resources that fit']")).toHaveCount(1);
        // The fit's answer in: until it lands every resource is listed as being checked, and none refused.
        await expect(list.locator("[role=option][data-state=refused]").first()).toBeVisible();
        await page.locator("[data-chooser]").evaluate(el => Promise.all(el.closest("[data-scope=popover]")!.getAnimations({ subtree: true }).filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished)));
        const measure = await list.evaluate(root => {
            const r = (el: Element | null) => el === null ? null : Math.round(el.getBoundingClientRect().height);
            const option = root.querySelector("[role=option][data-state=refused]")!;
            const text = option.children[1]!;
            const style = (el: Element) => { const s = getComputedStyle(el); return [s.fontSize, s.fontWeight, s.color]; };
            return {
                width: Math.round(root.closest("[data-scope=popover][data-part=content]")!.getBoundingClientRect().width),
                search: r(root.querySelector("label")), head: r(root.querySelector("[role=group] > [aria-hidden]")), option: r(root.querySelector("[role=option]")),
                foot: r(root.lastElementChild), label: style(text.children[0]!), line: style(text.children[1]!), range: style(option.children[2]!),
                headType: (() => { const s = getComputedStyle(root.querySelector("[role=group] > [aria-hidden]")!); return [s.fontSize, s.fontWeight, s.textTransform]; })(),
            };
        });
        expect([measure.width, measure.search, measure.head, measure.foot]).toEqual([320, 32, 24, 32]);
        expect(measure.option).toBeGreaterThanOrEqual(40);
        expect(measure.headType).toEqual(["10px", "600", "uppercase"]);
        // A resource that doesn't fit: its name and range muted, its reason in the warning's text.
        expect(measure.label.slice(0, 2)).toEqual(["11px", "600"]);
        expect(measure.line).toEqual(["9.5px", "400", await token(page, "fg-warning")]);
        expect(measure.range.slice(0, 2)).toEqual(["10.5px", "500"]);
        await page.keyboard.press("Escape");
    });

    test(`the yard's own words and shifts (#1338): every heading in its column, none cut; the bands head the yard's shifts (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 2160, height: 1200 });
        const entry = await open(page, "allocationLabels", theme);
        await size(page, entry, 1440);
        const table = entry.locator("[data-allocation-table]").first();
        const head = table.locator("[data-allocation-table-head]");
        expect(await head.evaluate(el => [...el.children].map(c => c.textContent))).toEqual(["Time", "Bay", "Delivery", "Vol", "Spec", "Kiln", "Load", "Status"]);
        // The columns keep their widths whatever their words, and no heading is cut but the status's, whose column is its dot's here; a
        // longer one would end in an ellipsis.
        const widthsOf = () => head.evaluate(el => [...el.children].map(c => Math.round(c.getBoundingClientRect().width)));
        const narrow = await widthsOf();
        expect([narrow[0], narrow[1], narrow[3], narrow[4], narrow[7]]).toEqual([62, 60, 60, 72, 32]);
        expect(await head.evaluate(el => [...el.children].slice(0, -1).filter(c => c.scrollWidth > c.clientWidth).map(c => c.textContent))).toEqual([]);
        expect(await head.evaluate(el => [getComputedStyle(el.children[3]!).textOverflow, el.children[3]!.getAttribute("title")])).toEqual(["ellipsis", "Vol"]);
        // Nothing of the bays or the kilns narrowed: the summary names the bookings the day's window holds alone (#1358).
        await expect(entry.locator('[data-frame-slot="toolbar"] [data-record-slices-summary]').first()).toHaveText("26 of 33 bookings");
        // The bands: the yard's shifts, folded to their heads.
        for (let i = 0; i < 3; i++) {
            const unfolded = table.locator("[data-allocation-band][aria-expanded=true]").first();
            if (await unfolded.count() === 0) break;
            await unfolded.click(); await settled(page);
        }
        expect(await table.locator("[data-allocation-band]").evaluateAll(els => els.map(e => e.textContent))).toEqual([
            "Night7208 m³ · 5 free · collapsed", "Day shift13208 m³ · 7 free · collapsed", "Evening6140 m³ · 5 free · collapsed",
        ]);
        // A bay's area chosen through its chip, live on a frame wide enough for every chip: the summary counts the bays in the yard's word.
        await page.setViewportSize({ width: 2800, height: 1200 });
        await size(page, entry, 2400);
        // From 860px of its own a table's columns are the wider ones, the status's word beside its dot.
        const wide = await widthsOf();
        expect([wide[0], wide[1], wide[3], wide[4], wide[7]]).toEqual([76, 72, 72, 72, 124]);
        expect(await head.evaluate(el => [...el.children].filter(c => c.scrollWidth > c.clientWidth).map(c => c.textContent))).toEqual([]);
        await entry.locator('[data-frame-slot="toolbar"] [data-record-slice-source="bays"][data-record-slice-field="area"]').first().click();
        await page.getByRole("button", { name: "North 2" }).click();
        await page.keyboard.press("Escape");
        await settled(page);
        await expect(entry.locator('[data-frame-slot="toolbar"] [data-record-slices-summary]').first()).toHaveText("26 of 33 bookings·2 of 3 bays");
    });

    test(`Table fits 1440/1024/768/390/360 and a 294px parent, scrolling inside its panel; below 480px of main, one panel's table behind the strip that names them all (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const entry = await open(page, "allocationTable", theme);
        for (const width of [1440, 1024, 768, 390, 360, 294]) {
            await size(page, entry, width);
            const at = await entry.locator("[data-allocation-frame]").first().evaluate((frame) => {
                const faults: string[] = [];
                const box = frame.getBoundingClientRect();
                if (frame.scrollWidth - frame.clientWidth > 1) faults.push("frame overflows");
                const table = frame.querySelector("[data-allocation-table]");
                // Below 480px of main one panel shows at a time (#2097), its table the same one, the strip over it.
                const main = frame.querySelector("[data-allocation-main]")!.getBoundingClientRect(), strip = frame.querySelector('[data-allocation-seg="panel"]');
                if (table === null) faults.push("main holds no table");
                if ((main.width < 480) !== (strip !== null)) faults.push("the strip of panels is not main's under 480px alone");
                if (table !== null) {
                    const t = table.getBoundingClientRect();
                    if (t.right > box.right + 1 || t.left < box.left - 1) faults.push("table leaves the frame");
                    const pane = table.querySelector("[data-virtual-rows]") as HTMLElement | null;
                    if (pane !== null && pane.getBoundingClientRect().right > t.right + 1) faults.push("the pane leaves the table");
                    // Every row holds its cells, the column heads too: a row as wide as its tracks need, never a cell past its
                    // edge, its rule and its hover under every cell — and each band as wide as the rows it heads.
                    const head = table.querySelector("[data-allocation-table-head]")!.getBoundingClientRect();
                    for (const row of table.querySelectorAll("[data-allocation-table-head], [data-allocation-row], [data-allocation-unread-row]")) {
                        const r = row.getBoundingClientRect(), last = row.lastElementChild?.getBoundingClientRect();
                        if (last !== undefined && last.right > r.right + 1) faults.push(`a cell leaves its row by ${Math.round(last.right - r.right)}px`);
                    }
                    for (const band of table.querySelectorAll("[data-allocation-band]")) {
                        const b = band.getBoundingClientRect();
                        if (Math.abs(b.right - head.right) > 1 || Math.abs(b.left - head.left) > 1) faults.push("a band is not as wide as the rows");
                    }
                }
                return [...new Set(faults)];
            });
            expect(at, `${width}px`).toEqual([]);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}px page`).toBeLessThanOrEqual(0);
        }
    });

    test(`a chip holds its parts at each width of its table: its code whole, its buttons inside its edge, its second words shown with room for more than a letter of them, or not at all (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 2800, height: 1200 });
        for (const [name, widths] of [["allocationTable", [1024, 1440, 1680, 2400]], ["allocationPanels", [1440, 1920]]] as const) {
            const entry = await open(page, name, theme);
            for (const width of widths) {
                await size(page, entry, width);
                const layout = entry.getByRole("radio", { name: "Table", exact: true });
                if (await layout.getAttribute("aria-checked") !== "true") { await layout.click(); await settled(page); }
                const faults = await entry.locator("[data-allocation-table]").first().evaluate(table => [...new Set([...table.querySelectorAll("[data-allocation-chip]")].flatMap((chip) => {
                    const box = chip.getBoundingClientRect(), says = chip.getAttribute("data-allocation-chip"), out: string[] = [];
                    for (const part of chip.children) {
                        const p = part.getBoundingClientRect();
                        if (p.width > 0 && (p.right > box.right - 1 || p.left < box.left + 1)) out.push(`the ${says} chip's ${part.tagName.toLowerCase()} is ${Math.round(p.right - box.right + 1)}px past its edge`);
                    }
                    const [, code, meta] = chip.children;
                    if (says === "request" && code!.scrollWidth > code!.clientWidth + 1) out.push(`${code!.textContent} is cut`);
                    if (says === "request" && meta!.tagName === "SPAN" && getComputedStyle(meta!).display !== "none" && meta!.scrollWidth > meta!.clientWidth && meta!.clientWidth < 24) out.push(`${meta!.clientWidth}px of the request's second words`);
                    return out;
                }))]);
                expect(faults, `${name} at ${width}px`).toEqual([]);
                // The warehouse's columns fit their panel from 1440px, both panes open: every row's status is in view.
                if (name === "allocationPanels") expect(await entry.locator("[data-allocation-table] [data-virtual-rows]").first().evaluate(pane => pane.scrollWidth - pane.clientWidth), `${width}px`).toBeLessThanOrEqual(0);
            }
        }
    });

    test(`A45, A47 — a chip's drag: every free row's request placeholder a brand-d target; the one under the pointer brand-tint, \`drop to move here\` (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 2160, height: 1200 });
        const entry = await open(page, "allocationTable", theme);
        await size(page, entry, 1440);
        const table = entry.locator("[data-allocation-table]").first();
        await table.evaluate(el => el.scrollIntoView({ block: "center" })); await settled(page);
        const chip = table.locator('[data-allocation-row="booking:3103"] [data-allocation-chip=request]');
        const b = (await chip.boundingBox())!;
        await page.mouse.move(b.x + 30, b.y + b.height / 2); await page.mouse.down();
        for (let i = 1; i <= 4; i++) await page.mouse.move(b.x + 30 + i * 3, b.y + b.height / 2 + i * 2);
        await expect(table).toHaveAttribute("data-allocation-drag", "body");
        const target = freeRow(table, "B-2", "00", "35").locator("[data-allocation-placeholder=request]");
        const other = freeRow(table, "B-3", "00", "55").locator("[data-allocation-placeholder=request]");
        expect(await other.evaluate(el => getComputedStyle(el).borderTopColor)).toBe(await token(page, "brand-solid"));
        const t = (await target.boundingBox())!;
        await page.mouse.move(t.x + 60, t.y + t.height / 2, { steps: 4 }); await page.mouse.move(t.x + 64, t.y + t.height / 2); await settled(page);
        expect(await target.evaluate(el => { const s = getComputedStyle(el); return [s.backgroundColor, s.color, s.fontStyle]; }))
            .toEqual([await token(page, "brand-tint"), await token(page, "brand-pressed"), "normal"]);
        await expect(target.locator("[data-say=drop]")).toBeVisible();
        await expect(target.locator("[data-say=idle]")).toBeHidden();
        await page.mouse.up(); await settled(page);
        // Dropped, the booking is in that row's lane and time.
        await expect(table.locator('[data-allocation-row="booking:3103"] > *').first()).toHaveText("00:35");
    });
}
