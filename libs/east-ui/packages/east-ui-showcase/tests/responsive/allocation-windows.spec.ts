/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Allocation's board of one panel over delivery windows (`amounts`), on the
 * real in-page e3: a warehouse a row, a window a bar over its bins, how much of
 * its delivery comes in each written there.
 *
 *  - A1 at 1440, 1920 and 2560, by the day and by the half day: nothing past the
 *    frame, no word cut, and every bar over its own bins with each amount in the
 *    middle of its bin.
 *  - A2 an amount typed where it is written: more than the others leave refused,
 *    in words that stay in the panel; Tab along the days, Enter back to the bar;
 *    what is left over said on it; and Undo.
 *  - A3 a bar dragged, and either end of one, a whole bin at a time, with what it
 *    would come to drawn before the drop; one that is stretched shared out again.
 *  - A4 the same with the keyboard alone.
 *  - A5 below 480px of main, its warehouses beside its days, which scroll.
 *
 * Every measurement is taken from the laid-out page.
 */
import { expect, type Locator, type Page } from "playwright/test";
import { open, size } from "./allocation-page";
import { test } from "./kept-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";

/** The example's windows: 300 t over Mon 10 to Wed 12 at Port DC, 20 of it in no day; 120 t over Wed 12 and Thu 13 at South DC, whose Tue 11 is free; and 60 t over the week's last two days, in its last row. */
const PARTLY = "3107", EVEN = "3104", LAST = "3116";

const bar = (entry: Locator, id: string) => entry.locator(`[data-allocation-card="${id}"]`).first();
const amounts = (entry: Locator, id: string) => bar(entry, id).locator("[data-allocation-amount]");
const field = (entry: Locator) => entry.locator("[data-cell-field]");
const undo = (entry: Locator) => entry.getByRole("button", { name: /^Undo/ }).first();
/** Which warehouse's row a bar is in. */
const warehouse = (entry: Locator, id: string) => bar(entry, id).evaluate(el => el.closest<HTMLElement>("[data-allocation-resource]")!.innerText.split("\n")[0]);

/** Opens an example at a width, its bars drawn. */
async function board(page: Page, width: number, name = "allocationWindows", theme: "light" | "dark" = "light"): Promise<Locator> {
    await page.setViewportSize({ width: width + 560, height: 1300 });
    const entry = await open(page, name, theme);
    await size(page, entry, width);
    await expect(bar(entry, PARTLY)).toBeVisible({ timeout: 30_000 });
    // Whole in sight, for the mouse: the catalogue's column clips a board wider than it, and the window one below it.
    await entry.locator("[data-allocation-frame]").first().evaluate((el, width) => {
        const column = el.closest("[data-index]")!.parentElement!;
        column.style.maxWidth = column.style.width = `${width + 90}px`;
        el.scrollIntoView({ block: "center" });
    }, width);
    await settled(page);
    return entry;
}

/** What the layout breaks: anything past the frame's edge, a word cut, a bar off its bins, an amount off the middle of its bin. */
const broken = (entry: Locator) => entry.locator("[data-allocation-frame]").first().evaluate(frame => {
    const out: string[] = [], edge = frame.getBoundingClientRect().right;
    for (const el of frame.querySelectorAll<HTMLElement>("[data-allocation-resource] *")) {
        if (el.children.length === 0 && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) out.push(`"${el.textContent!.trim()}" is cut: ${el.clientWidth} of ${el.scrollWidth}px`);
    }
    if (frame.scrollWidth > frame.clientWidth) out.push(`the frame scrolls ${frame.scrollWidth - frame.clientWidth}px`);
    const ticks = [...frame.querySelectorAll("[data-allocation-resource-head] [data-time-ruler=ticks] > *")].map(el => el.getBoundingClientRect()).filter(({ width }) => width > 0);
    for (const card of frame.querySelectorAll<HTMLElement>("[data-allocation-card]")) {
        const box = card.getBoundingClientRect(), plot = card.closest("[data-allocation-plot]")!.getBoundingClientRect();
        if (box.right > plot.right + 1) out.push(`${card.dataset.allocationCard} runs past its row`);
        for (const el of card.querySelectorAll("[data-allocation-amount]")) {
            const { left, width } = el.getBoundingClientRect(), middle = left + width / 2;
            if (middle > edge) continue;
            const near = Math.min(...ticks.map(tick => Math.abs(tick.left + tick.width / 2 - middle)));
            if (near > 1.5) out.push(`${card.dataset.allocationCard}'s ${el.textContent} is ${near.toFixed(1)}px off the middle of its bin`);
        }
    }
    return out;
});

/** A bin of the days in view, as the ruler has it: its middle across, and its width. */
const bin = (entry: Locator, index: number) => entry.locator("[data-allocation-plot]").first().evaluate((plot, index) => { const { left, width } = plot.getBoundingClientRect(); return { x: left + (index + 0.5) * width / 7, wide: width / 7 }; }, index);

/** Drags from a point to another with the mouse, past the 5px a drag waits for, and holds it there. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 4; i++) await page.mouse.move(from.x + i * 3, from.y + i);
    await page.mouse.move(to.x - 6, to.y, { steps: 6 });
    await page.mouse.move(to.x, to.y);
    await settled(page);
}
const middle = async (el: Locator) => { const box = (await el.boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
async function drop(page: Page): Promise<void> { await page.mouse.up(); await settled(page); }

test.describe("the Allocation over delivery windows @desktop", () => {
    for (const width of [1440, 1920, 2560]) {
        test(`A1: at ${width}px, by the day and by the half day, no word is cut and each amount is in the middle of its bin`, async ({ page }) => {
            expect(await broken(await board(page, width)), "by the day").toEqual([]);
            expect(await broken(await board(page, width, "allocationHalfDays")), "by the half day").toEqual([]);
        });
    }

    test("A2: an amount is typed where it is written, up to what the others leave; Tab goes along the days, Enter back to the bar", async ({ page }) => {
        const entry = await board(page, 1680), holds = (...each: string[]) => expect(amounts(entry, PARTLY)).toHaveText(each);
        await expect(bar(entry, PARTLY)).toContainText("280 of 300 t");
        await amounts(entry, PARTLY).nth(1).dblclick();
        await expect(field(entry).getByRole("spinbutton")).toHaveAccessibleName("D-4466 on Tue 11, 0–100 t · step 10");
        await page.keyboard.type("500");
        await page.keyboard.press("Enter");
        await expect(field(entry).getByRole("alert")).toHaveText("At most 100 t: 300 t in all");
        await expect(undo(entry)).toBeDisabled();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("100");
        await page.keyboard.press("Tab");
        await expect(field(entry).getByRole("spinbutton")).toHaveAccessibleName(/^D-4466 on Wed 12, 0–60 t/);
        await page.keyboard.press("Escape");
        await expect(field(entry)).toHaveCount(0);
        await holds("140", "100", "60");
        // All of it in its days, nothing is said to be left.
        await expect(bar(entry, PARTLY)).not.toContainText(" of ");
        await expect(bar(entry, PARTLY)).toBeFocused();
        await undo(entry).click();
        await holds("140", "80", "60");
        // At the panel's last day and in its last row, why it is refused stays in the panel.
        await amounts(entry, LAST).last().dblclick();
        await page.keyboard.type("500");
        await page.keyboard.press("Enter");
        const out = await field(entry).getByRole("alert").evaluate(el => { const box = el.getBoundingClientRect(), pane = el.closest("[data-allocation-panel-box]")!.getBoundingClientRect(); return [box.right - pane.right, box.bottom - pane.bottom].map(by => Math.max(0, Math.round(by))); });
        expect(out).toEqual([0, 0]);
    });

    test("A3: a bar and its ends are dragged a whole day at a time, what it would come to drawn before the drop; Undo takes each back", async ({ page }) => {
        const entry = await board(page, 1680), landing = entry.locator("[data-allocation-landing-card]"), holds = (...each: string[]) => expect(amounts(entry, EVEN)).toHaveText(each);
        const [monday, friday, saturday] = [await bin(entry, 0), await bin(entry, 4), await bin(entry, 5)];
        // Its last end two days on: its 120 t over four days.
        const end = await middle(bar(entry, EVEN).locator("[data-allocation-edge=end]"));
        await drag(page, end, { x: saturday.x, y: end.y + 60 });
        await expect(landing.locator("[data-allocation-amount]")).toHaveText(["30", "30", "30", "30"]);
        await drop(page);
        await holds("30", "30", "30", "30");
        await undo(entry).click();
        await holds("60", "60");
        // Its first end two days back.
        const start = await middle(bar(entry, EVEN).locator("[data-allocation-edge=start]"));
        await drag(page, start, { x: monday.x, y: start.y });
        await drop(page);
        await holds("30", "30", "30", "30");
        await undo(entry).click();
        // The bar itself, by its first day, to another warehouse's Friday: its amounts go with it, over whatever stands there.
        const from = await middle(amounts(entry, EVEN).first()), into = await middle(bar(entry, "3111"));
        await drag(page, { x: from.x - 20, y: from.y - 8 }, { x: friday.x, y: into.y });
        await expect(landing).toContainText("D-4462");
        await drop(page);
        await holds("60", "60");
        expect(await warehouse(entry, EVEN)).toBe("East DC");
        const [bars, day] = [(await bar(entry, EVEN).boundingBox())!, await bin(entry, 4)];
        expect(Math.abs(bars.x - 4 - (day.x - day.wide / 2))).toBeLessThanOrEqual(1);
        await undo(entry).click();
        await expect(undo(entry)).toBeDisabled();
        expect(await warehouse(entry, EVEN)).toBe("South DC");
    });

    test("A4: the keyboard alone types an amount, moves a bar and stretches it, a day a press", async ({ page }) => {
        const entry = await board(page, 1680), holds = (...each: string[]) => expect(amounts(entry, EVEN)).toHaveText(each), keys = async (...pressed: string[]) => { for (const key of pressed) { await page.keyboard.press(key); await settled(page); } };
        const starts = async () => { const box = (await bar(entry, EVEN).boundingBox())!, first = await bin(entry, 0); return Math.round((box.x - 4 - (first.x - first.wide / 2)) / first.wide); };
        await bar(entry, EVEN).focus();
        await keys("4", "0", "Enter");
        await holds("40", "60");
        await expect(bar(entry, EVEN)).toBeFocused();
        expect(await starts()).toBe(2);
        await keys("Space", "ArrowLeft", "Space");
        await expect.poll(starts).toBe(1);
        await holds("40", "60");
        await bar(entry, EVEN).locator("[data-allocation-edge=end]").focus();
        await keys("Space", "ArrowRight", "Space");
        await holds("40", "40", "40");
        expect(await starts()).toBe(1);
    });

    for (const theme of LAYOUT_THEMES) {
        test(`A5: below 480px of main its warehouses stay beside its days, which scroll under them, and a bin typed in comes into view (${theme})`, async ({ page }) => {
            const entry = await board(page, 1440, "allocationWindows", theme);
            await size(page, entry, 460);
            expect(await broken(entry)).toEqual([]);
            await bar(entry, PARTLY).focus();
            for (const key of ["F2", "Tab", "Tab"]) { await page.keyboard.press(key); await settled(page); }
            const seen = await field(entry).evaluate(el => { const box = el.getBoundingClientRect(), row = el.closest("[data-allocation-resource]")!, label = row.firstElementChild!.getBoundingClientRect(), pane = el.closest("[data-allocation-panel-box], [data-allocation-frame]")!.getBoundingClientRect(); return [box.left >= label.right - 1, box.right <= pane.right + 1]; });
            expect(seen).toEqual([true, true]);
        });
    }
});
