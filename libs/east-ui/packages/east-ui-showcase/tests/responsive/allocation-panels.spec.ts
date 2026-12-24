/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Allocation's linked panels (#2089) on the real in-page e3, over the
 * worked example of the design (`Allocation Linked Panels Spec.md`): three
 * panels side by side, each on its own time axis, and the links between them.
 *
 *  - N1 at 1440, 1920 and 2560, the side panes open and shut: no panel under
 *    its least, nothing past the frame, and no word cut but a card's second.
 *  - N2 every link's ends on its card and on its row, or on its own bar where
 *    the row is open; and still so after a fold, a scroll and a period change.
 *  - N3 a press on a panel's head folds it to a rail, which lists what it has
 *    of the selection; a press on a box opens it.
 *  - N4 a card, a link and a landing dragged with the mouse: what a drop would
 *    do is said under the pointer, a refused one changes nothing, a taken one
 *    is one step, and Undo takes it back.
 *  - N5 an open shelf's own rows: a move's amount typed in its bar, held to what
 *    its delivery has left, and its landing dragged with nothing selected first.
 *  - N6 below 480px of main, one panel at a time behind a strip that names them
 *    all, its lanes filling it.
 *  - N7 a panel's summary (#2113): a bar on each of its columns, over a day, a
 *    week and a month; its title on the lines a row's own name is on; the band
 *    under the head as its rows scroll; every panel's folded and opened by any
 *    one's title, folded one 28px row that cuts nothing.
 *
 * Every measurement is taken from the laid-out page.
 */
import { expect, type Locator, type Page } from "playwright/test";
import { open, size } from "./allocation-page";
import { test } from "./kept-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";

/** The example's selection: a delivery of 24 that lands on S-A2, which two runs are drawn from. */
const LOAD = "3102", ROW = "S-A2", LINK = `${LOAD}|${ROW}`;
/** The least a lane takes, and a panel that holds: its label column and four bins. A panel folds rather than go under. */
const LANE = 96, HOLDS = 152 + 4 * 48;

const card = (entry: Locator, id: string) => entry.locator(`[data-allocation-card="${id}"]`).first();
const row = (entry: Locator, key: string) => entry.locator(`[data-allocation-panels] [data-allocation-resource="${key}"]`).first();
const panel = (entry: Locator, slot: string) => entry.locator(`[data-allocation-panel-box="${slot}"]`);

/** Opens the example at a width, its first card drawn. */
async function board(page: Page, width: number, theme: "light" | "dark" = "light"): Promise<Locator> {
    await page.setViewportSize({ width: width + 560, height: 1300 });
    const entry = await open(page, "allocationPanels", theme);
    await size(page, entry, width);
    await expect(card(entry, LOAD)).toBeVisible({ timeout: 30_000 });
    await settled(page);
    return entry;
}
/** Scrolls a panel's rows, and says how far they went: each panel scrolls by itself. */
const scrolled = (entry: Locator, slot: string, by: number) => panel(entry, slot).evaluate((el, by) => { const box = [...el.querySelectorAll("*")].find(e => e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY)); if (box === undefined) return 0; box.scrollTop = by; return box.scrollTop; }, by);
/** Opens a folded panel, or folds an open one, and waits for the slide to end. */
async function press(page: Page, entry: Locator, slot: string): Promise<void> {
    await panel(entry, slot).locator("button").first().click();
    await slid(page, entry);
}
/** Waits for what the panels slide by to end: a link is placed by where its panels rest. */
async function slid(page: Page, entry: Locator): Promise<void> {
    await entry.locator("[data-allocation-panels]").first().evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished.then(() => undefined, () => undefined))));
    await settled(page);
}
/** Whether a panel is open. */
const isOpen = async (entry: Locator, slot: string) => await entry.locator(`[data-allocation-panel="${slot}"]`).count() > 0;
async function openAll(page: Page, entry: Locator, slots: readonly string[]): Promise<void> {
    for (const slot of slots) if (!await isOpen(entry, slot)) await press(page, entry, slot);
}

/** What the layout breaks: a panel under its least, anything past the frame's edge, a word cut that is not a card's second. */
const broken = (entry: Locator) => entry.locator("[data-allocation-frame]").first().evaluate((frame, [lane, holds]) => {
    const edge = frame.getBoundingClientRect().right, out: string[] = [];
    for (const box of frame.querySelectorAll<HTMLElement>("[data-allocation-panel-box]")) {
        const slot = box.dataset.allocationPanelBox!, at = box.getBoundingClientRect();
        if (at.right > edge + 1) out.push(`${slot} runs ${Math.round(at.right - edge)}px past the frame`);
        if (box.querySelector("[data-allocation-panel]") === null) continue;
        for (const el of box.querySelectorAll("[data-allocation-lane]")) if (el.getBoundingClientRect().width < lane! - 0.5) out.push(`${slot}'s lane is ${el.getBoundingClientRect().width}px`);
        if (box.querySelector("[data-allocation-lane]") === null && at.width < holds!) out.push(`${slot} is ${at.width}px`);
    }
    for (const el of frame.querySelectorAll<HTMLElement>("[data-allocation-panel-box] *")) {
        if (el.children.length > 0 || el.clientWidth === 0 || el.scrollWidth <= el.clientWidth + 1 || el.closest("[data-allocation-to]") !== null) continue;
        out.push(`"${el.textContent!.trim()}" is cut: ${el.clientWidth} of ${el.scrollWidth}px`);
    }
    return out;
}, [LANE, HOLDS]);

/**
 * Each link drawn, and what of it is off its ends: a kind that lands starts at its card's middle and ends at its row's; one
 * that is drawn the other way about. An end out of its panel's view rests at the view's edge, and is not read.
 */
const links = (entry: Locator) => entry.locator("[data-allocation-panels]").first().evaluate(root => {
    const view = root.querySelector("[data-allocation-links]")?.getBoundingClientRect();
    return [...root.querySelectorAll<SVGPathElement>("path[data-allocation-link]")].map(path => {
        const [id, resource] = path.dataset.allocationLink!.split("|"), matrix = path.getScreenCTM()!, off: string[] = [];
        const at = (length: number) => { const p = path.getPointAtLength(length).matrixTransform(matrix); return { x: p.x, y: p.y }; };
        const ends = [at(0), at(path.getTotalLength())], cardEl = root.querySelector(`[data-allocation-card="${id}"]`);
        const own = root.querySelector(`[data-allocation-item="${resource}|${id}"]`), rowEl = own ?? root.querySelector(`[data-allocation-resource="${resource}"]`);
        const seen = (el: Element | null | undefined) => { if (el === null || el === undefined || view === undefined) return undefined; const b = el.getBoundingClientRect(), middle = b.top + b.height / 2; const under = el.closest("[data-allocation-panel-box]")?.querySelector("[data-allocation-summary]")?.getBoundingClientRect().height ?? 0; return middle > view.top + under + 36 && middle < view.bottom - 36 ? b : undefined; };
        const cardBox = seen(cardEl), rowBox = seen(rowEl);
        const near = (what: string, end: { y: number }, box: DOMRect | undefined) => { if (box !== undefined && (end.y < box.top - 1 || end.y > box.bottom + 1)) off.push(`${path.dataset.allocationLink}'s ${what} end is at ${Math.round(end.y)}, its ${what} from ${Math.round(box.top)} to ${Math.round(box.bottom)}`); };
        // The card's end is the one nearer it across.
        const middle = cardBox === undefined ? 0 : cardBox.left + cardBox.width / 2, [toCard, toRow] = Math.abs(ends[0]!.x - middle) < Math.abs(ends[1]!.x - middle) ? ends : [ends[1]!, ends[0]!];
        if (cardBox !== undefined) {
            near("card", toCard!, cardBox); near("row", toRow!, rowBox);
            // Across, a line starts on its card's edge, or ends an arrow's length short of it.
            const apart = Math.min(Math.abs(toCard!.x - cardBox.left), Math.abs(toCard!.x - cardBox.right));
            if (apart > (toCard === ends[0] ? 1.5 : 12)) off.push(`${path.dataset.allocationLink}'s card end is ${Math.round(apart)}px off its card's edge`);
        }
        return { link: path.dataset.allocationLink!, off, met: cardBox !== undefined && rowBox !== undefined };
    });
});
/** Holds that every link drawn has its ends in place — both ends read of those named, which are in view — and says which links there are. */
async function linked(entry: Locator, met: readonly string[] = [], what?: string): Promise<string[]> {
    const drawn = await links(entry);
    expect(drawn.flatMap(({ off }) => off), what).toEqual([]);
    for (const link of met) expect(drawn.find(({ link: is }) => is === link)?.met, `${link}'s card and row are both in view${what === undefined ? "" : `, ${what}`}`).toBe(true);
    return drawn.map(({ link }) => link).sort();
}

/** Picks an element up with the mouse, past the 5px a drag waits for. */
async function pickUp(page: Page, entry: Locator, el: Locator, kind: string, at = { x: 30, y: 10 }): Promise<void> {
    await el.scrollIntoViewIfNeeded();
    const box = (await el.boundingBox())!;
    await page.mouse.move(box.x + at.x, box.y + at.y);
    await page.mouse.down();
    for (let i = 1; i <= 4; i++) await page.mouse.move(box.x + at.x + i * 3, box.y + at.y + i * 2);
    await expect(entry.locator("[data-allocation-panels]").first()).toHaveAttribute("data-allocation-drag", kind);
}
async function moveTo(page: Page, x: number, y: number): Promise<void> {
    await page.mouse.move(x - 6, y, { steps: 6 });
    await page.mouse.move(x, y);
    await settled(page);
}
const undo = (entry: Locator) => entry.getByRole("button", { name: /^Undo/ }).first();

test.describe("the Allocation's linked panels @desktop", () => {
    for (const width of [1440, 1920, 2560]) {
        test(`N1, N2: at ${width}px, whichever panels are open, each has its least, no word is cut, and every link meets its card and its row`, async ({ page }) => {
            const entry = await board(page, width);
            await card(entry, LOAD).click();
            await settled(page);
            expect(await broken(entry)).toEqual([]);
            for (const slot of ["shelves", "lines"]) {
                await openAll(page, entry, [slot]);
                expect(await broken(entry), `with ${slot} opened`).toEqual([]);
                await linked(entry);
            }
            // The side panes shut give main their room: what fits is asked again.
            for (const pane of ["start", "end"]) {
                await entry.locator(`[data-frame-slot="${pane}"] button`).first().click();
                await settled(page);
            }
            await openAll(page, entry, ["bays", "shelves"]);
            expect(await broken(entry), "with the side panes shut").toEqual([]);
            expect(await linked(entry, [LINK])).toContain(LINK);
        });
    }

    test("N2: a link's ends follow its card and its row through an open row, a scroll, a fold and a longer period", async ({ page }) => {
        const entry = await board(page, 1920);
        await card(entry, LOAD).click();
        await openAll(page, entry, ["shelves", "lines"]);
        const all = await linked(entry, [LINK]);
        expect(all).toHaveLength(3);
        expect(await linked(entry, all)).toEqual(all);
        await entry.locator(`[data-allocation-caret="${ROW}"]`).click();
        await settled(page);
        expect(await linked(entry, all, "its row open")).toEqual(all);
        // Each panel scrolls by itself: its own ends alone move.
        expect(await scrolled(entry, "bays", 36), "the plan day scrolls").toBeGreaterThan(0);
        await settled(page);
        expect(await linked(entry, [LINK], "the plan day scrolled")).toEqual(all);
        await press(page, entry, "lines");
        expect(await linked(entry, [LINK])).toEqual([LINK]);
        await entry.locator("[data-frame-slot=toolbar]").getByText("Week", { exact: true }).first().click();
        await settled(page);
        expect(await linked(entry, [LINK], "over the week")).toEqual([LINK]);
        expect(await scrolled(entry, "shelves", 72), "a week's moves under an open row scroll").toBeGreaterThan(0);
        await settled(page);
        expect(await linked(entry, [LINK], "over the week, its rows scrolled")).toEqual([LINK]);
    });

    test("N3: a panel's head folds it to a rail that lists what shares the selection; its box opens it, the selection as it was", async ({ page }) => {
        const entry = await board(page, 1680);
        await card(entry, LOAD).click();
        await settled(page);
        const boxes = panel(entry, "shelves").locator("[data-allocation-rail-box]");
        await expect(boxes).toHaveCount(1);
        await expect(boxes).toHaveAccessibleName("S-A2: takes 24 pal of D-4466");
        expect((await panel(entry, "shelves").boundingBox())!.width).toBe(48);
        await boxes.click();
        await slid(page, entry);
        expect(await isOpen(entry, "shelves")).toBe(true);
        await expect(card(entry, LOAD)).toHaveAttribute("data-selected", "");
        await press(page, entry, "shelves");
        expect(await isOpen(entry, "shelves")).toBe(false);
    });

    test("N4: a card, a link and a landing dragged — a refused drop says why and changes nothing, a taken one is one step, and Undo takes it back", async ({ page }) => {
        const entry = await board(page, 1680);
        await card(entry, LOAD).click();
        await openAll(page, entry, ["shelves"]);
        const caption = page.locator("[data-drag-ghost], [data-drop-reason], .east-drag-ghost").filter({ visible: true }), stock = () => row(entry, ROW).innerText().then(t => t.replace(/\s+/g, " "));
        const before = await stock();

        // Onto a bay that is taken: refused, naming who has it. Both cards are in view, under the summary and over the foot.
        expect(await scrolled(entry, "bays", 144), "the plan day scrolls").toBeGreaterThan(0);
        await settled(page);
        await pickUp(page, entry, card(entry, LOAD), "body");
        const taken = (await card(entry, "3107").boundingBox())!;
        await moveTo(page, taken.x + 30, taken.y + 8);
        await expect(caption.first()).toBeVisible();
        await expect(page.getByText(/is there until/).first()).toBeVisible();
        await page.mouse.up();
        await settled(page);
        await expect(undo(entry)).toBeDisabled();
        await expect(entry.getByRole("alert").filter({ hasText: "is there until" })).toBeVisible();

        // Its link onto another shelf: the whole of it goes, and what it was drawn for runs short.
        await card(entry, LOAD).click();
        const line = await entry.locator(`path[data-allocation-link="${LOAD}|${ROW}"]`).first().evaluate((el: SVGPathElement) => { const p = el.getPointAtLength(60).matrixTransform(el.getScreenCTM()!); return { x: p.x, y: p.y }; });
        await page.mouse.move(line.x, line.y);
        await page.mouse.down();
        for (let i = 1; i <= 4; i++) await page.mouse.move(line.x + i * 3, line.y + i * 2);
        await expect(entry.locator("[data-allocation-panels]").first()).toHaveAttribute("data-allocation-drag", "link");
        const into = (await row(entry, "S-A3").boundingBox())!;
        await moveTo(page, into.x + 220, into.y + into.height / 2);
        await page.mouse.up();
        await settled(page);
        await expect(card(entry, LOAD).locator("[data-allocation-to]")).toHaveText(/S-A3/);
        expect(await linked(entry)).toContain(`${LOAD}|S-A3`);
        await undo(entry).click();
        await settled(page);
        await expect(undo(entry)).toBeDisabled();
        expect(await stock()).toBe(before);

        // Its landing later along its own row: refused while a run needs it, in its chooser's words.
        await card(entry, LOAD).click();
        await entry.locator(`[data-allocation-caret="${ROW}"]`).click();
        await settled(page);
        const landing = entry.locator(`[data-allocation-landing="${ROW}|${LOAD}"]`);
        await pickUp(page, entry, landing, "land");
        const bar = (await landing.boundingBox())!;
        await moveTo(page, bar.x + bar.width - 24, bar.y + bar.height / 2);
        await expect(page.getByText("needs it at 10:00").first()).toBeVisible();
        await page.mouse.up();
        await settled(page);
        await expect(undo(entry)).toBeDisabled();
        expect(await stock()).toContain(before);
    });

    test("N5: under an open shelf a move's amount is typed in its bar, up to what its delivery has left, and its landing is dragged without selecting it first", async ({ page }) => {
        const entry = await board(page, 1680), shelf = "S-A3", load = "3111";
        await openAll(page, entry, ["shelves"]);
        await entry.locator(`[data-allocation-caret="${shelf}"]`).click();
        await settled(page);
        const own = entry.locator(`[data-allocation-item="${shelf}|${load}"]`), figures = () => own.locator("[data-allocation-bin]").allInnerTexts(), field = entry.locator("[data-cell-field]");
        expect(await figures()).toEqual(["6", "6", "6"]);
        const first = (await own.locator("[data-allocation-bin]").first().boundingBox())!;
        await pickUp(page, entry, own.locator("[data-allocation-landing]"), "land");
        await moveTo(page, first.x + first.width * 1.5, first.y + first.height / 2);
        await expect(page.getByText("lands 16:00").first()).toBeVisible();
        await page.mouse.up();
        await settled(page);
        expect(await figures()).toEqual(["6", "6"]);
        await undo(entry).click();
        await own.locator("[data-allocation-bin]").last().dblclick();
        await expect(field.getByRole("spinbutton")).toHaveAccessibleName("D-4503 on S-A3, 0–6 pal");
        await page.keyboard.type("50");
        await page.keyboard.press("Enter");
        await expect(field.getByRole("alert")).toHaveText("At most 6 pal, all of D-4503.");
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("4");
        await page.keyboard.press("Enter");
        await settled(page);
        expect(await figures()).toEqual(["4", "4", "4"]);
        await expect(own).toBeFocused();
        await expect(card(entry, load)).toContainText("2 pal");
        await undo(entry).click();
        await expect(undo(entry)).toBeDisabled();
        expect(await figures()).toEqual(["6", "6", "6"]);
    });

    /** What is off in the summaries drawn: a bar not on its column, a title off a row's lines, a band not under its head, or one the wrong height. */
    const summaries = (entry: Locator, tall: number) => entry.locator("[data-allocation-frame]").first().evaluate((frame, tall) => {
        const out: string[] = [], bands = [...frame.querySelectorAll<HTMLElement>("[data-allocation-summary]")];
        const apart = (what: string, is: number, of: number, by = 0.75) => { if (Math.abs(is - of) > by) out.push(`${what} is at ${is.toFixed(2)}, not ${of.toFixed(2)}`); };
        for (const band of bands) {
            const slot = band.dataset.allocationSummary!, box = band.closest("[data-allocation-panel-box]")!, at = band.getBoundingClientRect();
            apart(`${slot}'s height`, at.height, tall);
            const lanes = [...box.querySelectorAll("[data-allocation-lane]")].map(lane => lane.getBoundingClientRect()), plot = box.querySelector("[data-allocation-plot]")?.getBoundingClientRect();
            const bars = [...band.querySelectorAll<HTMLElement>("[data-allocation-summary-bar]")];
            if (bars.length === 0) out.push(`${slot} has no bar`);
            if (lanes.length > 0 && bars.length !== lanes.length) out.push(`${slot} has ${bars.length} bars over ${lanes.length} lanes`);
            bars.forEach((bar, i) => {
                const is = bar.getBoundingClientRect(), wide = plot === undefined ? 0 : plot.width / bars.length;
                const column = lanes[i] ?? (plot === undefined ? undefined : { left: plot.left + wide * i, right: plot.left + wide * (i + 1) });
                if (column === undefined) { out.push(`${slot}'s bar ${i} has no column`); return; }
                apart(`${slot}'s bar ${i}`, (is.left + is.right) / 2, (column.left + column.right) / 2, 1);
                if (is.width > column.right - column.left) out.push(`${slot}'s bar ${i} is wider than its column`);
                if (is.top < at.top || is.bottom > at.bottom) out.push(`${slot}'s bar ${i} is out of its band`);
            });
            // Open, its name is as far under the band's top as a row's name is under the row's.
            const row = box.querySelector("[data-allocation-resource]"), name = row?.querySelector("[data-allocation-line]")?.parentElement?.firstElementChild, title = band.querySelector("[data-allocation-summary-title]")!;
            if (band.hasAttribute("data-open") && row !== null && name !== null && name !== undefined) apart(`${slot}'s title`, title.getBoundingClientRect().top - at.top, name.getBoundingClientRect().top - row.getBoundingClientRect().top);
        }
        return { bands: bands.map(band => band.dataset.allocationSummary!), off: out };
    }, tall);
    test("N7: a summary's bars stand on its panel's columns, over a day, a week and a month, open and folded, its band under the head as its rows scroll, and no word of it is cut", async ({ page }) => {
        const entry = await board(page, 1920), all = ["bays", "shelves", "lines"];
        await openAll(page, entry, ["shelves", "lines"]);
        const toolbar = entry.locator("[data-frame-slot=toolbar]"), press = async (slot: string) => { await entry.locator(`[data-allocation-summary="${slot}"] button`).click(); await settled(page); };
        for (const [i, period] of ["Day", "Week", "Month"].entries()) {
            await toolbar.getByText(period, { exact: true }).first().click();
            await settled(page);
            expect(await summaries(entry, 96), period).toEqual({ bands: all, off: [] });
            expect(await broken(entry), period).toEqual([]);
            // One panel's title folds them all, and another's opens them.
            await press(all[i]!);
            expect(await summaries(entry, 28), `${period}, folded`).toEqual({ bands: all, off: [] });
            expect(await broken(entry), `${period}, folded`).toEqual([]);
            await press(all[(i + 1) % all.length]!);
        }
        // One legend for them all, at the builder's foot.
        await expect(entry.locator("[data-plan-bar-legend]")).toHaveCount(1);
        await expect(entry.locator("[data-plan-bar-stage]")).toHaveText(["Aisle A", "Aisle B", "Aisle C"]);
        await toolbar.getByText("Day", { exact: true }).first().click();
        await settled(page);
        const band = entry.locator('[data-allocation-summary="bays"]'), was = (await band.boundingBox())!.y;
        expect(await scrolled(entry, "bays", 72), "the plan day scrolls").toBeGreaterThan(0);
        await settled(page);
        expect((await band.boundingBox())!.y).toBeCloseTo(was, 0);
    });

    for (const theme of LAYOUT_THEMES) {
        test(`N6: below 480px of main, one panel at a time behind a strip of them all, its lanes filling it (${theme})`, async ({ page }) => {
            const entry = await board(page, 1440, theme);
            await size(page, entry, 460);
            const strip = entry.getByRole("radiogroup", { name: "Panels" });
            await expect(strip).toHaveText(/Bays\s*Shelves\s*Lines/);
            await expect(entry.locator("[data-allocation-panel]")).toHaveCount(1);
            const fills = await entry.locator("[data-allocation-panel=bays]").evaluate(el => { const lanes = [...el.querySelectorAll("[data-allocation-lane]")].map(lane => lane.getBoundingClientRect()); return el.getBoundingClientRect().right - Math.max(...lanes.map(b => b.right)); });
            expect(fills).toBeLessThanOrEqual(20);
            await strip.getByText("Shelves", { exact: true }).click();
            await settled(page);
            expect(await isOpen(entry, "shelves")).toBe(true);
            expect(await isOpen(entry, "bays")).toBe(false);
            expect(await entry.locator("[data-allocation-frame]").first().evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        });
    }
});
