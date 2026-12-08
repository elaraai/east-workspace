/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The app's own items in a builder's toolbar (`toolbarItems`,
 * east-workspace#1844), measured in a real browser, over each builder's
 * example of them: a segmented choice at the row's start and a button at its
 * end, the same two in every builder — and the Record's example of six, one of
 * each kind, which a desktop's row is too short for folded.
 *
 * - **Every builder** — the Record, the Plan, the Sheet, the Calendar, the
 *   Roster, the Allocation, the Schematic and the Flowchart, a test each: at
 *   the page's widths and in a 294px parent the row holds what it shows
 *   (`toolbar-row.ts`, the check `toolbar-fit.spec.ts` runs), and the app's
 *   items are never lost from it — the choice and the button both in the row,
 *   each 28px tall, or else More alone, before the Elara eye and the history;
 *   in a phone's frame More alone, the 44px square the row's own controls are.
 * - **The Record, two items** — the look: the button drawn as Add is, off as
 *   Delete is off, the same gap either side of an app's item as between the
 *   Record's own, its tooltip in every form; folded, the chip named by what it
 *   chooses and the icon named by its label.
 * - **The Record, two items, a phone's frame** — More before Filters and Add,
 *   its lines a view over the whole frame headed More, each line a 44px
 *   target, a line doing what its control does.
 * - **The Record, six items** — the row's floor above a phone's frame: every
 *   choice and button leaves for More, a ghost icon button before the history,
 *   and the page's own component stays; More's menu hangs under its end and
 *   moves nothing of the row as it opens — the start side's choices each a
 *   named group of radio lines, a rule, the end side's buttons each a line
 *   with its icon where it has one, off where it is off — a line doing what
 *   its control does; with room again the items are back.
 * - **The Plan and the Flowchart** — nothing marks an item as the app's: its
 *   strip computes the look the builder's own strip does, option for option,
 *   and folded its chip the look the builder's own chip does.
 *
 * Where each builder places the items, what they do and how they fold are held
 * on e3 by e3-ui-components' `toolbar-items.dom.test.tsx` of each builder.
 *
 * Run: `pnpm exec playwright test toolbar-app-items`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { visitBuilder } from "./builder-page";
import { animationsOver, escapeLayer, settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";
import { PARENT, ROOT, WIDTHS, hasHistory, rowFaults } from "./toolbar-row";

/** The Record's example of the app's two items, its example of six, the Plan's over its events, and the Flowchart's. */
const RECORD = "e3/record/record-toolbar-items/recordToolbarItems";
const MANY = "e3/record/record-toolbar-items/recordToolbarItemsMany";
const PLAN = "e3/plan/plan-toolbar-items/planToolbarItems";
const FLOWCHART = "e3/flowchart/flowchart-toolbar-items/flowchartToolbarItems";

/** Each builder's examples whose toolbar holds the app's items, by their showcase routes. */
const BUILDERS: readonly { readonly name: string; readonly routes: readonly string[] }[] = [
    { name: "Record", routes: [RECORD, MANY] },
    { name: "Plan", routes: [PLAN, "e3/plan/plan-toolbar-items/planToolbarItemsRows"] },
    { name: "Sheet", routes: ["e3/sheet/sheet-toolbar-items/sheetToolbarItems", "e3/sheet/sheet-toolbar-items/sheetToolbarItemsReadOnly"] },
    { name: "Calendar", routes: ["e3/calendar/calendar-toolbar-items/calendarToolbarItems", "e3/calendar/calendar-toolbar-items/calendarToolbarItemsReadOnly"] },
    { name: "Roster", routes: ["e3/roster/roster-toolbar-items/rosterToolbarItems", "e3/roster/roster-toolbar-items/rosterToolbarItemsReadOnly"] },
    { name: "Allocation", routes: ["e3/allocation/allocation-toolbar-items/allocationToolbarItems", "e3/allocation/allocation-toolbar-items/allocationToolbarItemsReadOnly"] },
    { name: "Schematic", routes: ["e3/schematic/schematic-toolbar-items/schematicToolbarItems", "e3/schematic/schematic-toolbar-items/schematicToolbarItemsReadOnly"] },
    { name: "Flowchart", routes: [FLOWCHART, "e3/flowchart/flowchart-toolbar-items/flowchartToolbarItemsReadOnly"] },
];

/** What the button's tooltip says, in every form and on its line in More. */
const TOOLTIP = "Publish the chosen shift's plan to the floor";

/** The widest frame that is a phone's (`Mobile Builder Frame Spec.md`). */
const PHONE_FRAME = 560;

/** A frame with room for the app's two items whole in every builder, and the widest the showcase's column shows whole. */
const ROOMY = 976;

/** A frame past the showcase's column, for a row measured with room to spare: its parts are laid out, though the column cuts what a hover would open over them. */
const WIDE = 1200;

/**
 * What is wrong with the app's items in an entry's toolbar row: neither in the row nor in More, both at once, a control
 * that is not the row's 28px — a phone's More not its 44px square — or More after the Elara eye or the history. Read of
 * the choice named `shift` and the button named `publish`, which every example has.
 *
 * @param entry - The example's entry
 * @returns Each fault, in words; none when the items are where they belong
 */
function appFaults(entry: Locator): Promise<string[]> {
    return entry.locator(ROOT).first().evaluate((frame) => {
        const row = frame.querySelector<HTMLElement>("[data-frame-slot='toolbar'] [data-toolbar]");
        if (row === null) return ["no toolbar row"];
        const phone = frame.hasAttribute("data-phone");
        const round = (n: number) => Math.round(n * 10) / 10;
        const shown = (selector: string) => {
            const el = row.querySelector<HTMLElement>(selector);
            if (el === null) return null;
            const b = el.getBoundingClientRect();
            return b.width > 0 && b.height > 0 ? { el, b } : null;
        };
        const strip = shown("[data-app-seg='shift']"), chip = shown("[data-app-segmenu='shift']");
        const button = shown("[data-app-button='publish']"), more = shown("[data-toolbar-more]");
        const faults: string[] = [];
        if (strip !== null && chip !== null) faults.push("the choice is drawn as its strip and as its chip");
        const choice = strip ?? chip;
        if (more === null) {
            if (phone) faults.push("no More in a phone's row");
            if (choice === null) faults.push("the choice is neither in the row nor in More");
            if (button === null) faults.push("the button is neither in the row nor in More");
        } else if (choice !== null || button !== null) faults.push("More stands beside a control it holds");
        if (phone) {
            if (choice !== null || button !== null) faults.push("a control of the app's is in a phone's row");
            if (more !== null && (round(more.b.width) !== 44 || round(more.b.height) !== 44)) faults.push(`a phone's More is ${round(more.b.width)} × ${round(more.b.height)}, not 44 × 44`);
        } else {
            if (choice !== null && round(choice.b.height) !== 28) faults.push(`the choice is ${round(choice.b.height)}px tall, not 28`);
            if (button !== null && round(button.b.height) !== 28) faults.push(`the button is ${round(button.b.height)}px tall, not 28`);
            if (button !== null && button.el.hasAttribute("aria-label") && round(button.b.width) !== 28) faults.push(`the button's icon is ${round(button.b.width)}px wide, not 28`);
            if (more !== null && (round(more.b.width) !== 28 || round(more.b.height) !== 28)) faults.push(`More is ${round(more.b.width)} × ${round(more.b.height)}, not 28 × 28`);
        }
        // More stands before the Elara eye and the history, where the row holds them.
        if (more !== null) {
            for (const key of ["optimise", "history"]) {
                const last = row.querySelector<HTMLElement>(`:scope > [data-toolbar-item='${key}']`)?.getBoundingClientRect();
                if (last !== undefined && last.width > 0 && more.b.right > last.left + 0.5) faults.push(`More stands after the ${key} item`);
            }
        }
        return faults;
    });
}

/**
 * Sets a builder's frame to a width, past the width the showcase's column gives it, through the nearest box around
 * it that is laid out: the Plan's own box is `display: contents`, and a width set on that changes nothing.
 */
async function frameAt(page: Page, entry: Locator, width: number): Promise<void> {
    await entry.locator(ROOT).first().evaluate((frame, w) => {
        let box = frame.parentElement!;
        while (getComputedStyle(box).display === "contents" && box.parentElement !== null) box = box.parentElement;
        const around = box.getBoundingClientRect().width - frame.getBoundingClientRect().width;
        box.style.maxWidth = "none";
        box.style.width = `${w + around}px`;
    }, width);
    await settled(page);
}

/** Lets a builder's frame take the page's width again, after {@link frameAt}. */
async function frameFree(page: Page, entry: Locator): Promise<void> {
    await entry.locator(ROOT).first().evaluate((frame) => {
        let box = frame.parentElement!;
        while (getComputedStyle(box).display === "contents" && box.parentElement !== null) box = box.parentElement;
        box.style.maxWidth = "";
        box.style.width = "";
    });
    await settled(page);
}

/**
 * Narrows a builder's frame, 40px a step, until something is so.
 *
 * @param page - The page
 * @param entry - The example's entry
 * @param from - The width to start from, in px
 * @param until - Whether it is so
 * @param what - What is waited for, for the error's words
 * @returns The frame's width where it was first so
 */
async function narrowUntil(page: Page, entry: Locator, from: number, until: () => Promise<boolean>, what: string): Promise<number> {
    for (let width = from; width > PHONE_FRAME; width -= 40) {
        await frameAt(page, entry, width);
        if (await until()) return width;
    }
    throw new Error(`${what} at no width from ${from}px down to a phone's frame`);
}

/** What a control computes of the look a toolbar's control has. */
const LOOK = [
    "height", "paddingLeft", "paddingRight", "columnGap", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "textTransform",
    "borderTopWidth", "borderTopStyle", "borderTopColor", "borderTopLeftRadius", "backgroundColor", "color", "opacity", "cursor",
] as const;

/** The look a part computes. */
function lookOf(part: Locator): Promise<Record<string, string>> {
    return part.evaluate((el, props) => {
        const style = getComputedStyle(el);
        return Object.fromEntries(props.map((prop) => [prop, style[prop]]));
    }, LOOK);
}

/** A part's box, to a tenth of a pixel. */
async function boxOf(part: Locator): Promise<{ left: number; right: number; top: number; bottom: number; width: number; height: number }> {
    return part.evaluate((el) => {
        const b = el.getBoundingClientRect();
        const round = (n: number) => Math.round(n * 10) / 10;
        return { left: round(b.left), right: round(b.right), top: round(b.top), bottom: round(b.bottom), width: round(b.width), height: round(b.height) };
    });
}

/** The row's items that are drawn, by their keys, in the order they stand in, and the gap after each. */
function drawnItems(row: Locator): Promise<{ key: string; gap: number | null }[]> {
    return row.evaluate((el) => {
        const items = [...el.querySelectorAll<HTMLElement>(":scope > [data-toolbar-item]")]
            .map((item) => ({ key: item.getAttribute("data-toolbar-item") ?? "", b: item.getBoundingClientRect() }))
            .filter((item) => item.b.width > 0)
            .sort((a, b) => a.b.left - b.b.left);
        return items.map((item, i) => ({ key: item.key, gap: i + 1 < items.length ? Math.round((items[i + 1]!.b.left - item.b.right) * 10) / 10 : null }));
    });
}

/** The page's line over a builder of the two items: the shift it plans, and the shift whose plan was last published. */
const pageLine = (entry: Locator, planned: string, published: string) =>
    expect(entry.getByText(`Planning the ${planned} shift · last published: ${published}`)).toBeVisible();

/** The page's line over the Record of six: the shift and the run it plans, the shift last published, and how often it was exported and printed. */
const manyLine = (entry: Locator, planned: string, run: string, published: string, exported: number, printed: number) =>
    expect(entry.getByText(`Planning the ${planned} shift, ${run} runs · last published: ${published} · exported ${exported} · printed ${printed}`)).toBeVisible();

/** The menu open now, and its lines as they read: a choice's name, its options (the chosen one filled), the rule, a button's words; `(off)` after a line that is off. */
const openMenu = (page: Page) => page.locator("[role='menu'][data-state='open']");
function menuLines(page: Page): Promise<string[]> {
    return openMenu(page).evaluate((menu) => [...menu.querySelectorAll("[data-part='item-group-label'], [role='menuitemradio'], [role='separator'], [role='menuitem']")].map((el) => {
        if (el.getAttribute("role") === "separator") return "—";
        if (el.getAttribute("data-part") === "item-group-label") return `${el.textContent}:`;
        const off = el.hasAttribute("data-disabled") ? " (off)" : "";
        if (el.getAttribute("role") === "menuitemradio") return `${el.getAttribute("aria-checked") === "true" ? "●" : "○"} ${el.textContent}${off}`;
        return `${el.textContent}${off}`;
    }));
}

/** A strip's option by its place — its first or its last — as it computes, and whether it is the chosen one. */
async function optionAt(strip: Locator, place: "first" | "last"): Promise<{ chosen: string | null; look: Record<string, string> }> {
    const option = place === "first" ? strip.locator("[role='radio']").first() : strip.locator("[role='radio']").last();
    return { chosen: await option.getAttribute("aria-checked"), look: await lookOf(option) };
}

for (const theme of LAYOUT_THEMES) {
    for (const builder of BUILDERS) {
        test(`${builder.name}: the app's own items are never lost from the toolbar row — the choice and the button in it, each 28px tall, or More alone before the eye and the history, a phone's More its 44px square — and the row holds what it shows, at 1440 / 1024 / 768 / 390 / 360 and in a ${PARENT}px parent (A8-1, A8-6, A8-7, A8-9) (${theme}) @desktop`, async ({ page }) => {
            const faults: Record<string, string[]> = {};
            for (const [i, route] of builder.routes.entries()) {
                await page.setViewportSize({ width: WIDTHS[0], height: 900 });
                const entry = await visitBuilder(page, route, ROOT, i === 0 ? theme : undefined);
                const history = await hasHistory(entry);
                const look = async (at: string) => {
                    const found = [...await rowFaults(entry, history), ...await appFaults(entry)];
                    if (found.length > 0) faults[`${route} ${at}`] = found;
                };
                for (const width of WIDTHS) {
                    await page.setViewportSize({ width, height: 900 });
                    await settled(page);
                    await look(`at ${width}px`);
                }
                await page.setViewportSize({ width: WIDTHS[0], height: 900 });
                await frameAt(page, entry, PARENT);
                await look(`in a ${PARENT}px parent`);
                await frameFree(page, entry);
            }
            expect(faults).toEqual({});
        });
    }

    test(`the Record: an app's button is drawn as Add is and off as Delete is off, the same gap either side of an app's item as between the Record's own, its tooltip in every form; folded, the chip is named by what it chooses and the icon by its label, off still (A8-4, A8-5, A8-8) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1700, height: 1000 });
        const entry = await visitBuilder(page, RECORD, ROOT, theme);
        const row = entry.locator(ROOT).first().locator("[data-frame-slot='toolbar'] [data-toolbar]");
        const strip = row.locator("[data-app-seg='shift']"), chip = row.locator("[data-app-segmenu='shift']");
        const publish = row.locator("[data-app-button='publish']");
        const add = row.locator("[data-record-action='add']"), del = row.locator("[data-record-action='delete']");

        // With room: the strip and the button with its words, drawn with the Record's own parts.
        await frameAt(page, entry, ROOMY);
        await expect(strip).toBeVisible();
        await expect(publish).toHaveText("Publish plan");
        expect(await appFaults(entry)).toEqual([]);
        expect(await lookOf(publish), "the button computes Add's look").toEqual(await lookOf(add));
        expect(await boxOf(publish.locator("svg")).then((b) => [b.width, b.height]), "its icon the size of Add's")
            .toEqual(await boxOf(add.locator("svg")).then((b) => [b.width, b.height]));
        // Nothing marks an item as the app's: the row's one gap either side of each, and no dress on its item.
        const gap = await row.evaluate((el) => parseFloat(getComputedStyle(el).columnGap));
        expect(gap, "the row's gap").toBe(12);
        const drawn = await drawnItems(row);
        const gapAfter = (key: string) => drawn.find((item) => item.key === key)?.gap;
        const before = (key: string) => drawn[drawn.findIndex((item) => item.key === key) - 1]?.gap;
        expect([gapAfter("app.item.shift"), before("app.item.shift"), before("app.item.publish"), gapAfter("app.item.publish")], "the gaps about the app's items").toEqual([gap, gap, gap, gap]);
        const dress = (key: string) => row.locator(`> [data-toolbar-item='${key}']`).evaluate((el) => {
            const style = getComputedStyle(el);
            return [style.borderLeftWidth, style.borderRightWidth, style.backgroundColor, style.paddingLeft, style.paddingRight, style.marginLeft, style.marginRight];
        });
        expect(await dress("app.item.publish"), "the button's item dressed as the Record's own actions' is").toEqual(await dress("record-actions"));

        // Its tooltip, and off as Delete is off — nothing is ticked — once the chosen shift's plan is published.
        await publish.hover();
        await expect(page.getByRole("tooltip")).toHaveText(TOOLTIP);
        await publish.click();
        await pageLine(entry, "late", "late");
        await expect(publish).toBeDisabled();
        await expect(del).toBeDisabled();
        await page.mouse.move(0, 0);
        await expect(page.getByRole("tooltip")).toHaveCount(0);
        expect(await lookOf(publish), "the button off computes the look Delete does off").toEqual(await lookOf(del));

        // Folded: the chip named by what it chooses, the button its icon named by its label, off still, its tooltip the same.
        const iconOnly = () => publish.evaluate((el) => el.hasAttribute("aria-label"));
        const folded = await narrowUntil(page, entry, ROOMY - 40, async () => await chip.isVisible() && await publish.isVisible() && await iconOnly(), "the chip and the icon show");
        expect(await appFaults(entry), `folded at ${folded}px`).toEqual([]);
        await expect(strip).toHaveCount(0);
        await expect(chip).toHaveAccessibleName("Shift: Late");
        await expect(chip).toHaveText("Late");
        await expect(publish).toHaveAccessibleName("Publish plan");
        await expect(publish).toBeDisabled();
        await publish.locator("xpath=..").hover();
        await expect(page.getByRole("tooltip")).toHaveText(TOOLTIP);
        await page.mouse.move(0, 0);
        await expect(page.getByRole("tooltip")).toHaveCount(0);
    });

    test(`the Record in a phone's frame: More stands before Filters and Add, its lines a view over the whole frame headed More, each a 44px target and doing what its control does, Back closing it (A8-9) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1700, height: 1000 });
        const entry = await visitBuilder(page, RECORD, ROOT, theme);
        const frame = entry.locator(ROOT).first();
        const row = frame.locator("[data-frame-slot='toolbar'] [data-toolbar]");
        const more = row.locator("[data-toolbar-more]");
        const view = frame.locator("[data-frame-slot='overlay'] [data-frame-layer]");

        await frameAt(page, entry, 390);
        await expect(frame).toHaveAttribute("data-phone", "");
        expect(await appFaults(entry), "in a phone's frame").toEqual([]);
        const phoneRow = (await drawnItems(row)).map((item) => item.key);
        expect(phoneRow.slice(phoneRow.indexOf("app.more")), "More before Filters and Add").toEqual(["app.more", "record-slices", "record-actions"]);
        await expect(more).toHaveAccessibleName("More");

        // Its lines are a view over the whole frame, each a 44px target.
        await more.click();
        await expect(view.locator("[data-frame-layer-head]")).toHaveText("More");
        await animationsOver(view);
        expect(await menuLines(page), "the view's lines").toEqual(["Shift:", "○ Early", "● Late", "○ Night", "—", "Publish plan"]);
        const [frameBox, viewBox] = [await boxOf(frame), await boxOf(view.locator("[data-frame-layer-content]"))];
        expect([Math.abs(viewBox.left - frameBox.left) <= 1, Math.abs(viewBox.right - frameBox.right) <= 1, Math.abs(viewBox.top - frameBox.top) <= 1, Math.abs(viewBox.bottom - frameBox.bottom) <= 1],
            "the view over the whole frame").toEqual([true, true, true, true]);
        const heights = await view.locator("[role='menuitemradio'], [role='menuitem']").evaluateAll((lines) => lines.map((el) => Math.round(el.getBoundingClientRect().height)));
        expect(heights.every((height) => height >= 44), `each line a 44px target (${heights.join(", ")})`).toBe(true);

        // A line does what its control does, and the view goes with the pick; published, the button's line is off.
        await view.getByRole("menuitemradio", { name: "Early" }).click();
        await pageLine(entry, "early", "none");
        await expect(view).toHaveCount(0);
        await more.click();
        await view.getByRole("menuitem", { name: "Publish plan" }).click();
        await pageLine(entry, "early", "early");
        await expect(view).toHaveCount(0);
        await more.click();
        await expect(view.locator("[data-frame-layer-head]")).toHaveText("More");
        expect(await menuLines(page), "the view's lines once published").toEqual(["Shift:", "● Early", "○ Late", "○ Night", "—", "Publish plan (off)"]);
        await view.locator("[data-frame-view-back]").click();
        await expect(view).toHaveCount(0);
    });

    test(`the Record of six items: at the row's floor every choice and button of the app's leaves for More, a ghost icon button before the history, and the page's own component stays; More's menu hangs 8 under its end and moves nothing of the row — each choice a named group, a rule, each button a line with its icon where it has one, off where it is off — a line doing what its control does; with room again they are back (A8-3, A8-4, A8-6 – A8-8) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1700, height: 1000 });
        const entry = await visitBuilder(page, MANY, ROOT, theme);
        const row = entry.locator(ROOT).first().locator("[data-frame-slot='toolbar'] [data-toolbar]");
        const more = row.locator("[data-toolbar-more]"), badge = row.locator("> [data-toolbar-item='app.item.state']");
        const controls = row.locator("[data-app-seg], [data-app-segmenu], [data-app-button]");

        // With what room the showcase gives it the row holds every item, folded as far as each folds: no More.
        await frameAt(page, entry, ROOMY);
        await expect(more).toHaveCount(0);
        await expect(row.locator("[data-app-button='print']"), "a button with no icon keeps its words").toHaveText("Print run sheet");
        expect(await rowFaults(entry, true), `at ${ROOMY}px`).toEqual([]);

        // The floor: every choice and button gone for More; the component stays, in its narrowest form, centred on the row.
        const floor = await narrowUntil(page, entry, ROOMY - 40, () => more.isVisible(), "More shows");
        expect(await rowFaults(entry, true), `at the floor, ${floor}px`).toEqual([]);
        await expect(controls).toHaveCount(0);
        await expect(badge).toHaveText("Draft");
        await expect(more).toHaveAccessibleName("More");
        const [moreBox, badgeBox] = [await boxOf(more), await boxOf(badge)];
        expect([moreBox.width, moreBox.height], "More, the row's 28px square").toEqual([28, 28]);
        expect([badgeBox.height <= 28, Math.abs((badgeBox.top + badgeBox.bottom) - (moreBox.top + moreBox.bottom)) <= 1], "the component within the row's 28px, centred on it").toEqual([true, true]);
        expect(await more.evaluate((el) => {
            const style = getComputedStyle(el);
            return [style.backgroundColor, style.borderTopWidth, style.borderTopLeftRadius];
        }), "More is a ghost icon button").toEqual(["rgba(0, 0, 0, 0)", "0px", "4px"]);
        // Before the history, the row's one gap either side of it.
        const stood = await drawnItems(row);
        const at = stood.findIndex((item) => item.key === "app.more");
        expect([stood[at - 1]?.gap, stood[at]?.gap, stood[at + 1]?.key], "More before the history, the row's gap either side").toEqual([12, 12, "history"]);

        // Its menu opens, and nothing of the row moves under it.
        const forms = await row.getAttribute("data-toolbar-state");
        await more.click();
        const menu = openMenu(page);
        await expect(menu).toBeVisible();
        await animationsOver(menu);
        expect([await boxOf(more), await drawnItems(row), await row.getAttribute("data-toolbar-state")], "the row under More's open menu").toEqual([moreBox, stood, forms]);
        expect(await menuLines(page), "More's lines: the start side's choices, a rule, the end side's buttons")
            .toEqual(["Shift:", "○ Early", "● Late", "○ Night", "Run:", "○ Short", "● Long", "—", "Export", "Print run sheet", "Publish plan"]);
        // Hung 8 under More, ending where it ends; 220 wide at least, radius 6, padded 4, no arrow; each line about 31 tall at 12.5.
        const menuBox = await boxOf(menu);
        expect([Math.abs(menuBox.top - moreBox.bottom - 8) <= 0.5, Math.abs(menuBox.right - moreBox.right) <= 1, menuBox.width >= 220],
            `the menu hung 8 under More (${menuBox.top - moreBox.bottom}), ending where it ends (${menuBox.right - moreBox.right}), 220 wide at least (${menuBox.width})`).toEqual([true, true, true]);
        expect(await menu.evaluate((el) => {
            const style = getComputedStyle(el);
            return [style.borderTopLeftRadius, style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft, document.querySelectorAll("[data-scope='menu'][data-part='arrow']").length];
        }), "the menu's radius, its padding and no arrow").toEqual(["6px", "4px", "4px", "4px", "4px", 0]);
        const lineSizes = await menu.locator("[role='menuitemradio'], [role='menuitem']").evaluateAll((lines) => lines.map((el) => `${getComputedStyle(el).fontSize} ${Math.round(el.getBoundingClientRect().height)}`));
        expect([...new Set(lineSizes)], "each line 12.5px, about 31 tall").toEqual(["12.5px 31"]);
        // A chosen option is ticked; a button's line carries its icon where it has one, and its tooltip.
        const marks = await menu.locator("[role='menuitemradio'], [role='menuitem']").evaluateAll((lines) => lines.map((el) => `${el.textContent}${el.querySelector("svg") === null ? "" : " ✓"}`));
        expect(marks, "the ticked options, and the lines with an icon").toEqual(["Early", "Late ✓", "Night", "Short", "Long ✓", "Export ✓", "Print run sheet", "Publish plan ✓"]);
        expect(await menu.getByRole("menuitem", { name: "Publish plan" }).getAttribute("title"), "the button's line: its tooltip").toBe(TOOLTIP);

        // A line does what its control does, its menu going with the pick; the row as it stood.
        await manyLine(entry, "late", "long", "none", 0, 0);
        await menu.getByRole("menuitemradio", { name: "Short" }).click();
        await manyLine(entry, "late", "short", "none", 0, 0);
        await expect(menu).toHaveCount(0);
        expect([await boxOf(more), await drawnItems(row)], "the row once the menu has closed").toEqual([moreBox, stood]);
        await more.click();
        await openMenu(page).getByRole("menuitem", { name: "Export" }).click();
        await manyLine(entry, "late", "short", "none", 1, 0);
        await more.click();
        await openMenu(page).getByRole("menuitem", { name: "Publish plan" }).click();
        await manyLine(entry, "late", "short", "late", 1, 0);
        await expect(badge).toHaveText("Live");
        // Published, the button's line is off, as the button is.
        await more.click();
        await expect(openMenu(page)).toBeVisible();
        expect((await menuLines(page)).slice(-3), "the buttons' lines once published").toEqual(["Export", "Print run sheet", "Publish plan (off)"]);
        await escapeLayer(page);
        await expect(openMenu(page)).toHaveCount(0);

        // Room again: More gone, the items back in the row as the page has them.
        await frameAt(page, entry, ROOMY);
        await expect(more).toHaveCount(0);
        await expect(row.locator("[data-app-segmenu='run']")).toHaveAccessibleName("Run: Short");
        await expect(row.locator("[data-app-button='publish']")).toBeDisabled();
        await expect(row.locator("[data-app-button='export']")).toBeEnabled();
    });

    test(`the Plan: nothing marks an item as the app's — its strip leads the row and computes the look the Plan's own resolution strip does, option for option, and folded its chip the look the Plan's own chip does (A8-2, A8-4, A8-5) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1700, height: 1000 });
        const entry = await visitBuilder(page, PLAN, ROOT, theme);
        const row = entry.locator(ROOT).first().locator("[data-frame-slot='toolbar'] [data-toolbar]");
        const strip = row.locator("[data-app-seg='shift']"), chip = row.locator("[data-app-segmenu='shift']");
        const own = row.locator("[data-plan-seg='resolution']"), ownChip = row.locator("[data-plan-segmenu='resolution']");

        await frameAt(page, entry, ROOMY);
        await expect(strip).toBeVisible();
        await expect(own).toBeVisible();
        expect((await drawnItems(row))[0]?.key, "the app's choice leads a row with no title").toBe("app.item.shift");
        expect(await lookOf(strip), "the strip computes the look of the Plan's own").toEqual(await lookOf(own));
        // Option for option, by their places: with the first of each chosen, the first two compute alike, and the last two.
        await strip.getByRole("radio", { name: "Early" }).click();
        await pageLine(entry, "early", "none");
        const [first, ownFirst, last, ownLast] = [await optionAt(strip, "first"), await optionAt(own, "first"), await optionAt(strip, "last"), await optionAt(own, "last")];
        expect([first.chosen, ownFirst.chosen, last.chosen, ownLast.chosen], "the first of each strip chosen, the last not").toEqual(["true", "true", "false", "false"]);
        expect(first.look, "its chosen option").toEqual(ownFirst.look);
        expect(last.look, "an option not chosen").toEqual(ownLast.look);

        // The Plan's own strip folds to its chip first, the app's still whole; the app's folds after every step of the Plan's own.
        const ownAt = await narrowUntil(page, entry, ROOMY - 40, () => ownChip.isVisible(), "the Plan's own chip shows");
        await expect(strip, "the app's strip still whole").toBeVisible();
        const ownLook = await lookOf(ownChip);
        await narrowUntil(page, entry, ownAt - 40, () => chip.isVisible(), "the app's chip shows");
        expect(await appFaults(entry)).toEqual([]);
        expect(await lookOf(chip), "the chip computes the look of the Plan's own").toEqual(ownLook);
        await expect(chip).toHaveAccessibleName("Shift: Early");
    });

    test(`the Flowchart: nothing marks an item as the app's — its strip computes the look the Flowchart's own LR · TD strip does, and folded its chip the look the Flowchart's own chip does: 28px tall, the mono 11.5 at 500, a caret, named by what it chooses, its menu picking (A8-4, A8-5) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1700, height: 1000 });
        const entry = await visitBuilder(page, FLOWCHART, ROOT, theme);
        const row = entry.locator(ROOT).first().locator("[data-frame-slot='toolbar'] [data-toolbar]");
        const strip = row.locator("[data-app-seg='shift']"), chip = row.locator("[data-app-segmenu='shift']");
        const own = row.locator("[data-flowchart-seg='orientation']"), ownChip = row.locator("[data-flowchart-segmenu='orientation']");

        // A frame wider than the showcase's column shows whole: its row holds both strips with room to spare.
        await frameAt(page, entry, WIDE);
        await expect(strip).toBeVisible();
        await expect(own).toBeVisible();
        expect(await lookOf(strip), "the strip computes the look of the Flowchart's own").toEqual(await lookOf(own));

        // The Flowchart's own strip folds to its chip first, the app's still whole; the app's folds after every step of the Flowchart's own.
        const ownAt = await narrowUntil(page, entry, WIDE - 40, () => ownChip.isVisible(), "the Flowchart's own chip shows");
        await expect(strip, "the app's strip still whole").toBeVisible();
        const ownLook = await lookOf(ownChip);
        await narrowUntil(page, entry, ownAt - 40, () => chip.isVisible(), "the app's chip shows");
        expect(await appFaults(entry)).toEqual([]);
        const look = await lookOf(chip);
        expect(look, "the chip computes the look of the Flowchart's own").toEqual(ownLook);
        expect([look["height"], look["fontSize"], look["fontWeight"], await chip.locator("[data-chip-caret]").count()], "28px tall, 11.5 at 500, a caret").toEqual(["28px", "11.5px", "500", 1]);
        await expect(chip).toHaveAccessibleName("Shift: Late");
        await expect(chip).toHaveText("Late");

        // Its menu holds every option, and a pick does what the strip's press does.
        await chip.click();
        await expect(openMenu(page)).toBeVisible();
        expect(await menuLines(page), "the chip's menu").toEqual(["Early", "Late", "Night"]);
        await openMenu(page).getByRole("menuitem", { name: "Night" }).click();
        await pageLine(entry, "night", "none");
        await expect(chip).toHaveAccessibleName("Shift: Night");
    });
}
