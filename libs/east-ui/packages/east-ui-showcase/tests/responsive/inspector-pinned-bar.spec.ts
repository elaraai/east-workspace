/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A view's head's compact bar (8 Dec 2026): each builder's inspector keeps whose view it shows at the top of the pane's
 * body while the view's head has scrolled wholly out of it — the head's eyebrow and its title on one 36px line, on the
 * paper the view is on, across the body, both whole where both fit — and shows none while any of the head is in view. Read on one example of each
 * builder, a test an area: the print works' Plan (a job, then several), the operations Calendar (an event), the
 * warehouse's Roster (a duty), the kiln yard's Allocation (a booking), the bakery's Flowchart (a step, then several) and the
 * data centre's Schematic (a rack).
 *
 * Each body is scrolled as a viewer scrolls it: to within the head, where there is no bar; to the first whole pixel past
 * the head's end — half a pixel past it where the head ends on a half, which is all the page's observer ever says of it,
 * however far the scroll goes on — where the bar stands pinned, saying what the head says, with what follows the head
 * where it stood; to the body's end, where it still stands, the view's root as tall as what it holds; and back to its
 * start, where it is gone. In a phone's drawer there is none.
 *
 * Run: `make test-responsive` (libs/east-ui), or `pnpm exec playwright test inspector-pinned-bar`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { DATA_CENTRE, centred, openSchematic, screenPoint, sizeTo } from "./schematic-page";
import { settled } from "./settle";

/** What a pane's body shows of its view's head and the head's bar. */
interface Shown {
    /** How far the body is scrolled, and how far it can be. */
    readonly at: number;
    readonly reach: number;
    /** Where the head ends from the body's start, to the hundredth: scrolled past it, the head is wholly out. */
    readonly headEnd: number;
    /** Where what follows the head stands from the body's start: what the bar never moves. */
    readonly next: number;
    /** Whether the bar is pinned. */
    readonly pinned: boolean;
    /** The bar drawn: its top from the body's, its height, and its width less the body's — or none. */
    readonly bar: readonly [number, number, number] | null;
    /** What it says: its lead, where it has one, and its title. */
    readonly says: readonly [string | null, string | null];
}

/** The bar's anchor in the tab a pane shows, in the page. */
const ANCHOR = "[data-pinned-bar]";

/** Reads what a pane's body shows of its view's head and the head's bar. */
function shown(pane: Locator): Promise<Shown> {
    return pane.evaluate((el, selector) => {
        const anchor = [...el.querySelectorAll<HTMLElement>(selector)].find((a) => a.closest("[hidden]") === null);
        if (anchor === undefined) throw new Error("the pane's view draws no head's bar");
        const body = anchor.closest<HTMLElement>("[data-dock-body]")!;
        const top = body.getBoundingClientRect().top + body.clientTop;
        const from = (part: Element) => Math.round((part.getBoundingClientRect().top - top + body.scrollTop) * 100) / 100;
        const bar = anchor.firstElementChild;
        const box = bar?.getBoundingClientRect();
        return {
            at: body.scrollTop, reach: body.scrollHeight - body.clientHeight,
            headEnd: from(anchor.previousElementSibling!), next: from(anchor.nextElementSibling!),
            pinned: anchor.hasAttribute("data-pinned"),
            bar: box === undefined ? null : [Math.round((box.top - top) * 100) / 100, box.height, Math.round(box.width) - body.clientWidth] as const,
            says: [bar?.querySelector("[data-pinned-lead]")?.textContent ?? null, bar?.querySelector("[data-pinned-title]")?.textContent ?? null] as const,
        };
    }, ANCHOR);
}

/** Scrolls a pane's body — to a place, or to its end — and gives the page's observer the two frames it speaks in. */
async function scrollBody(pane: Locator, to: number | "end"): Promise<void> {
    await pane.evaluate(async (el, [selector, to]) => {
        const anchor = [...el.querySelectorAll<HTMLElement>(selector)].find((a) => a.closest("[hidden]") === null)!;
        const body = anchor.closest<HTMLElement>("[data-dock-body]")!;
        body.scrollTop = to === "end" ? body.scrollHeight : to;
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, [ANCHOR, to] as const);
}

/** What the head the bar stands for says: the words of its eyebrow, where it is asked for one, and of its title. */
function headSays(pane: Locator, lead: string | null, title: string): Promise<[string | null, string | null]> {
    return pane.evaluate((el, [selector, lead, title]) => {
        const anchor = [...el.querySelectorAll<HTMLElement>(selector)].find((a) => a.closest("[hidden]") === null)!;
        const head = anchor.previousElementSibling!.previousElementSibling!;
        return [lead === null ? null : head.querySelector(lead)?.textContent ?? null, head.querySelector(title)?.textContent ?? null];
    }, [ANCHOR, lead, title] as const);
}

/**
 * The view a pane shows pins its head's bar — see the module docs — the bar saying what the head says.
 *
 * @param page - The page
 * @param frame - The builder's frame: made short where the view is too short for its head to scroll out of the body — and
 *   where a short frame is not enough, a few fields under a head, the view's root made as tall as a longer form makes it
 * @param pane - The inspector's pane
 * @param says - What the head says, and so the bar: its eyebrow, where the bar leads with one, and its title
 */
async function pinsItsBar(page: Page, frame: Locator, pane: Locator, says: readonly [string | null, string]): Promise<void> {
    let rest = await shown(pane);
    if (rest.reach < rest.headEnd + 48) {
        // A view too short for its head to scroll out of the body: the frame short, as a short window makes it.
        await frame.evaluate((el) => { (el as HTMLElement).style.height = "420px"; });
        await settled(page);
        rest = await shown(pane);
    }
    if (rest.reach < rest.headEnd + 48) {
        // A few fields under a head, which no short frame scrolls out: its root as tall as a longer form makes it.
        await pane.evaluate((el, [selector, room]) => {
            const anchor = [...el.querySelectorAll<HTMLElement>(selector)].find((a) => a.closest("[hidden]") === null)!;
            const body = anchor.closest<HTMLElement>("[data-dock-body]")!;
            anchor.parentElement!.style.minHeight = `${body.clientHeight + room}px`;
        }, [ANCHOR, Math.ceil(rest.headEnd) + 96] as const);
        await settled(page);
        rest = await shown(pane);
    }
    expect(rest.reach, "the body scrolls its head out").toBeGreaterThanOrEqual(rest.headEnd + 48);
    expect([rest.at, rest.pinned, rest.bar]).toEqual([0, false, null]);
    // Two pixels of the head left in view: no bar.
    await scrollBody(pane, Math.floor(rest.headEnd) - 2);
    expect(await shown(pane)).toEqual({ ...rest, at: Math.floor(rest.headEnd) - 2 });
    // The first whole pixel past the head's end: the bar, at the body's top, 36 tall, the body wide, saying what the head
    // says — and nothing under it moved.
    const past = Math.floor(rest.headEnd) + 1;
    await scrollBody(pane, past);
    await expect.poll(() => shown(pane)).toEqual({ ...rest, at: past, pinned: true, bar: [0, 36, 0], says });
    // On the paper the view is on, a rule under it that takes no height; its title DM Sans 15/700; a copy a screen reader
    // passes over; its anchor no height, standing at the body's top.
    expect(await pane.evaluate((el, selector) => {
        const anchor = [...el.querySelectorAll<HTMLElement>(selector)].find((a) => a.closest("[hidden]") === null)!;
        const bar = getComputedStyle(anchor.firstElementChild!);
        const title = getComputedStyle(anchor.querySelector("[data-pinned-title]")!);
        return [bar.position, bar.paddingLeft, bar.paddingRight, bar.backgroundColor === getComputedStyle(anchor.parentElement!).backgroundColor,
            / 0px 1px 0px 0px$/.test(bar.boxShadow), title.fontSize, title.fontWeight, anchor.getAttribute("aria-hidden"),
            getComputedStyle(anchor).position, anchor.getBoundingClientRect().height];
    }, ANCHOR)).toEqual(["absolute", "16px", "16px", true, true, "15px", "700", "true", "sticky", 0]);
    // Its words share the bar: all of them whole where they fit together, and one no wider than its even share never cut
    // for another's sake — never a long eyebrow cut beside a short title with room to spare.
    expect(await pane.evaluate((el, selector) => {
        const anchor = [...el.querySelectorAll<HTMLElement>(selector)].find((a) => a.closest("[hidden]") === null)!;
        const bar = anchor.firstElementChild!;
        const style = getComputedStyle(bar);
        const room = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const gap = parseFloat(getComputedStyle(bar.firstElementChild!).columnGap);
        const lines = [...bar.querySelectorAll<HTMLElement>("[data-words-line]")];
        // A line's words as they would stand whole: the box inside it, which the line clips where it cuts.
        const wide = lines.map((line) => line.firstElementChild!.getBoundingClientRect().width);
        const cut = lines.map((line) => line.hasAttribute("data-cut"));
        const fit = wide.reduce((sum, w) => sum + w, 0) + gap * (lines.length - 1) <= room + 0.5;
        const share = (room - gap * (lines.length - 1)) / lines.length;
        return [gap, !fit || cut.every((c) => !c), lines.every((_, i) => wide[i]! > share + 0.5 || !cut[i])];
    }, ANCHOR)).toEqual([8, true, true]);
    // The body's end: still pinned — the view's root spans what scrolls.
    await scrollBody(pane, "end");
    await expect.poll(() => shown(pane)).toEqual({ ...rest, at: rest.reach, pinned: true, bar: [0, 36, 0], says });
    // Back at its start: gone.
    await scrollBody(pane, 0);
    await expect.poll(() => shown(pane)).toEqual(rest);
}

/**
 * A builder's example at 1440px, its inspector pinned beside main: its entry, its frame and its inspector's pane.
 *
 * @param page - The page
 * @param route - The example's route
 * @param root - What the builder's root is, in its entry: what its example's box holds, the frame where it is the frame
 */
async function openBuilder(page: Page, route: string, root = "[data-builder-frame]"): Promise<{ entry: Locator; frame: Locator; pane: Locator }> {
    await page.setViewportSize({ width: 1600, height: 1000 });
    const entry = await visitBuilder(page, route, root, "light");
    await sizeBuilder(page, entry, root, 1440);
    const frame = entry.locator("[data-builder-frame]").first();
    const pane = frame.locator("[data-frame-slot='end']");
    await expect(pane).toHaveAttribute("data-pane-mode", "pinned");
    return { entry, frame, pane };
}

/** The schedule builders' head's words: its kind's name and its title. */
const SCHEDULE_HEAD = ["[data-inspector-kind]", "[data-inspector-title]"] as const;

test.describe("A view's head's compact bar (8 Dec 2026)", { tag: "@desktop" }, () => {
    test("the print works' Plan: a job's bar says its kind and its title; several's, how many", async ({ page }) => {
        const { entry, frame, pane } = await openBuilder(page, "e3/plan/plan-events/planPrintWorks", "[data-plan-frame]");
        const job = (title: string) => entry.locator("[data-run]", { hasText: title }).first();
        await job("Spring catalogue").click();
        await settled(page);
        await expect(pane.locator("[data-plan-inspector='event']")).toBeVisible();
        expect(await headSays(pane, ...SCHEDULE_HEAD)).toEqual(["Print job", "Spring catalogue"]);
        await pinsItsBar(page, frame, pane, ["Print job", "Spring catalogue"]);
        await test.step("several: the bar says how many, as the head does, with no lead", async () => {
            await job("Museum guide").click({ modifiers: ["Shift"] });
            await settled(page);
            await expect(pane.locator("[data-plan-inspector='events']")).toBeVisible();
            const [, summary] = await headSays(pane, null, "[data-inspector-several]");
            expect(summary, "the head says how many").toMatch(/\b2\b/);
            await pinsItsBar(page, frame, pane, [null, summary!]);
        });
    });

    test("the operations Calendar: an event's bar says its kind and its title", async ({ page }) => {
        const { frame, pane } = await openBuilder(page, "e3/calendar/calendar/calendarOperations");
        await frame.locator("[data-calendar-event]").first().click();
        await settled(page);
        await expect(pane.locator("[data-calendar-inspector] [data-inspector-title]")).toBeVisible();
        const says = await headSays(pane, ...SCHEDULE_HEAD);
        expect(says.every((words) => words !== null && words !== ""), "the head names the event").toBe(true);
        await pinsItsBar(page, frame, pane, says as [string, string]);
    });

    test("the warehouse's Roster: a duty's bar says its group and shift, and whose it is", async ({ page }) => {
        const { frame, pane } = await openBuilder(page, "e3/roster/roster/rosterWarehouse");
        await frame.locator("[data-roster-assignment]").first().click();
        await settled(page);
        await expect(pane.locator("[data-roster-inspector='details'] [data-inspector-title]")).toBeVisible();
        const says = await headSays(pane, ...SCHEDULE_HEAD);
        expect([says[0]?.startsWith("Duty · "), says[1] !== null && says[1] !== ""], "the head names the duty").toEqual([true, true]);
        await pinsItsBar(page, frame, pane, says as [string, string]);
    });

    test("the kiln yard's Allocation: a booking's bar says which booking and its load", async ({ page }) => {
        const { frame, pane } = await openBuilder(page, "e3/allocation/allocation/allocationKilnYard");
        const card = frame.locator('[data-allocation-timeline] [data-allocation-card="3113"]');
        await card.scrollIntoViewIfNeeded();
        await card.click();
        await settled(page);
        await expect(pane.locator("[data-allocation-inspector='details'] [data-inspector-title]")).toBeVisible();
        // A booking's Details ask the fit for its other gaps as it is selected, and list them once it answers — the page's
        // settle waits on no fit — so the body is measured as it then stands: 3113's two, K-103 and K-601.
        await expect(pane.locator("[data-allocation-alternatives] [data-allocation-alternative]")).toHaveCount(2);
        expect(await headSays(pane, ...SCHEDULE_HEAD)).toEqual(["Booking 3113", "LD-2210 · 32 m³"]);
        await pinsItsBar(page, frame, pane, ["Booking 3113", "LD-2210 · 32 m³"]);
    });

    test("the bakery's Flowchart: a step's bar says its key and its name; several's, how many", async ({ page }) => {
        const { frame, pane } = await openBuilder(page, "e3/flowchart/flowchart/flowchartBakery");
        await frame.locator("[data-flowchart-node='20']").click();
        await settled(page);
        await expect(pane.locator("[data-flowchart-inspector='state']")).toBeVisible();
        expect(await headSays(pane, "[data-inspector-what]", "[data-inspector-name]")).toEqual(["State · 20", "Proof"]);
        await pinsItsBar(page, frame, pane, ["State · 20", "Proof"]);
        await test.step("several: the bar says how many, as the head does, with no lead", async () => {
            await frame.locator("[data-flowchart-node='30']").click({ modifiers: ["Shift"] });
            await settled(page);
            await expect(pane.locator("[data-flowchart-inspector='several']")).toBeVisible();
            const [, summary] = await headSays(pane, null, "[data-inspector-several]");
            expect(summary === null || summary === "", "the head says how many").toBe(false);
            await pinsItsBar(page, frame, pane, [null, summary!]);
        });
    });

    test("the data centre's Schematic: a rack's bar says its kind and its name", async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 1000 });
        const root = await openSchematic(page, DATA_CENTRE);
        await sizeTo(page, root, 1440);
        await centred(page, root);
        const frame = root.locator("[data-builder-frame]");
        const pane = frame.locator("[data-frame-slot=end]");
        await expect(pane).toHaveAttribute("data-pane-mode", "pinned");
        // A03, the third rack of Cage A, by its centre in metres — the floor fitted in view, its frame's start in the window.
        await root.locator("[data-frame-slot='toolbar']").getByRole("button", { name: "Fit" }).click();
        await settled(page);
        await root.evaluate((el) => { el.scrollIntoView({ block: "center", inline: "start" }); });
        await settled(page);
        const rack = await screenPoint(root, 9.6, 2.9);
        await page.mouse.click(rack.x, rack.y);
        await settled(page);
        await expect(pane.locator("[data-schematic-inspector='item']")).toBeVisible();
        const says = await headSays(pane, ...SCHEDULE_HEAD);
        expect(says, "the head names the rack").toEqual(["Rack", "A03"]);
        await pinsItsBar(page, frame, pane, ["Rack", "A03"]);
    });
});

test.describe("A view's head's compact bar: none in a phone's drawer (8 Dec 2026)", { tag: "@mobile" }, () => {
    test("the bakery's Flowchart on a phone: a step's Details in its drawer draw its head and no bar", async ({ page }) => {
        const entry = await visitBuilder(page, "e3/flowchart/flowchart/flowchartBakery", "[data-builder-frame]", "light");
        const frame = entry.locator("[data-builder-frame]").first();
        await frame.locator("[data-flowchart-node='20']").tap();
        await settled(page);
        await frame.locator("[data-pane-tab='end']").tap();
        await settled(page);
        const view = frame.locator("[data-flowchart-inspector='state']");
        await expect(view.locator("[data-inspector-name]")).toHaveText("Proof");
        expect(await frame.locator("[data-pinned-band], [data-pinned-band-end]").count()).toBe(0);
    });
});
