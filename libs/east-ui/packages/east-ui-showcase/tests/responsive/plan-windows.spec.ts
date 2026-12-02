/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Plan read a window at a time, measured in a real browser (#1199,
 * `Plan Builder Spec.md` §9.11, PB54–PB55): the windows example
 * (`planWindows`) on the e3 the page runs — 2,000 presses paged 200 to a
 * window, and the jobs on them read a cell at a time through their source's
 * series index (#1039). Its canvas reads the presses a window at a time —
 * those in view and the ring around them first, the next as the canvas
 * scrolls to it — and the jobs' cells as it pans, the tiles a pan brings in,
 * and as it scrolls, the presses it brings into view. Nothing on screen moves
 * when a window lands:
 * read frame by frame, every row in view keeps its place and stays drawn, the
 * scroll stays where it was put, and a pan moves every bar once, all of them
 * by the same days. A job is edited and saved with its record never read
 * whole: the page preloads nothing of it, as a `ui()` task does not, so a
 * read of it whole would fail. A row whose cells are on their way draws one
 * skeleton bar, which the theme shows by itself once the reveal's delay has
 * passed since it was drawn, the compositor running it (#1764). Read at the
 * desktop width; a phone's canvas is its narrow list.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test plan-windows`.
 */

import { test, expect, type Locator, type Page } from "playwright/test";
import { heldE3, holdE3, installE3Faults, releaseE3 } from "./e3-faults";
import { openExample, rowId, rowSel } from "./plan-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";

/** The windows example's file in the catalog. */
const WINDOWS = "e3/plan/plan-windows";

/** The canvas's own scroller in main: its bounded rows. */
const SCROLLER = "[data-frame-slot='main'] [data-virtual-rows='bounded']";

/** One frame of the canvas, as the eye sees it: the scroll, each row in view by its id and its top in the scroller, and each bar by its event and its left edge. */
interface Frame {
    scroll: number;
    rows: Record<string, number>;
    bars: Record<string, number>;
}

/** Starts reading the canvas every frame, until {@link framesOf} stops it. */
async function watch(entry: Locator): Promise<void> {
    await entry.evaluate((root, scrollerSel) => {
        const w = window as unknown as { __planFrames: Frame[]; __planWatching: boolean };
        w.__planFrames = [];
        w.__planWatching = true;
        const scroller = root.querySelector<HTMLElement>(scrollerSel)!;
        const read = () => {
            const view = scroller.getBoundingClientRect();
            const rows: Record<string, number> = {};
            for (const row of root.querySelectorAll("[data-plan-row]")) {
                const r = row.getBoundingClientRect();
                if (r.bottom <= view.top || r.top >= view.bottom) continue;
                rows[row.getAttribute("data-plan-row")!] = Math.round((r.top - view.top) * 10) / 10;
            }
            const bars: Record<string, number> = {};
            for (const bar of root.querySelectorAll("[data-run]")) bars[bar.getAttribute("data-run")!] = Math.round(bar.getBoundingClientRect().left * 10) / 10;
            w.__planFrames.push({ scroll: scroller.scrollTop, rows, bars });
            if (w.__planWatching) requestAnimationFrame(read);
        };
        read();
        requestAnimationFrame(read);
    }, SCROLLER);
}

/** Stops reading the canvas, and returns every frame read. */
async function framesOf(page: Page): Promise<Frame[]> {
    return page.evaluate(() => {
        const w = window as unknown as { __planFrames: Frame[]; __planWatching: boolean };
        w.__planWatching = false;
        return w.__planFrames;
    });
}

/** Two positions the eye cannot tell apart: within half a pixel. */
const same = (a: number, b: number) => Math.abs(a - b) <= 0.5;

/**
 * What moved on screen across the frames, each a line saying what: a row in
 * view that moved or left the view, the scroll moving, and — unless
 * `panned` — a bar that moved. A pan moves every bar once, all of them by the
 * same distance at the same frame: past it, as before it, a bar holds still.
 */
function movedIn(frames: readonly Frame[], panned: boolean): string[] {
    const bad: string[] = [];
    const first = frames[0]!;
    let pan: { at: number; by: number } | undefined;
    for (let i = 1; i < frames.length; i++) {
        const before = frames[i - 1]!;
        const now = frames[i]!;
        if (now.scroll !== first.scroll) bad.push(`frame ${i}: the scroll moved from ${first.scroll} to ${now.scroll}`);
        for (const [row, top] of Object.entries(before.rows)) {
            const at = now.rows[row];
            // A row may leave the view only if the view moved, and it does not.
            if (at === undefined) bad.push(`frame ${i}: ${row} left the view`);
            else if (!same(at, top)) bad.push(`frame ${i}: ${row} moved from ${top} to ${at}`);
        }
        for (const [bar, left] of Object.entries(before.bars)) {
            const at = now.bars[bar];
            if (at === undefined || same(at, left)) continue;
            const by = at - left;
            if (!panned) bad.push(`frame ${i}: ${bar} moved by ${by.toFixed(1)}`);
            else if (pan === undefined) pan = { at: i, by };
            else if (pan.at !== i || !same(pan.by, by)) bad.push(`frame ${i}: ${bar} moved by ${by.toFixed(1)}, where the pan moved every bar by ${pan.by.toFixed(1)} at frame ${pan.at}`);
        }
    }
    if (panned && pan === undefined) bad.push("no bar moved: the pan did not");
    return bad;
}

test.describe("a Plan read a window at a time (#1199)", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "read on the desktop canvas's rows; a phone's canvas is its narrow list");

    test("planWindows: the presses in view and the ring around them read first, the next window once the canvas scrolls to it — every row in view holding its place as it lands, the scroll where it was put", async ({ page }) => {
        const entry = await openExample(page, "planWindows", WINDOWS);
        // Three windows of the ten, the presses in view and the two after them, landed: nothing in flight, so main is not
        // busy and the footer's loading line says nothing (#1398) — and the next window's presses are not read.
        const line = entry.locator("[data-frame-slot='footer'] [data-footer-line]");
        await expect(entry.locator("[data-frame-slot='main']")).toHaveAttribute("aria-busy", "false");
        await expect(line).toHaveAttribute("data-idle", "");
        await expect(entry.locator(rowSel("presses", "P-1601"))).toHaveCount(0);
        // Scrolled to the last presses read, the next window's place in view under them, each row its 42px.
        await entry.locator(SCROLLER).evaluate((el) => { el.scrollTop = 600 * 42 - 200; });
        await watch(entry);
        await expect(entry.locator(rowSel("presses", "P-1601"))).toHaveCount(1);
        await settled(page);
        const frames = await framesOf(page);
        expect(movedIn(frames, false)).toEqual([]);
        // The rows above the window that landed, and its first, all in view.
        const last = frames[frames.length - 1]!;
        expect(Object.keys(last.rows)).toEqual(expect.arrayContaining([rowId("presses", "P-1600"), rowId("presses", "P-1601")]));
        // Landed, nothing is in flight again: the footer's line says nothing, and counted nothing meanwhile.
        await expect(line).toHaveAttribute("data-idle", "");
        await expect(entry.locator("[data-frame-slot='footer']")).not.toContainText("loaded");
    });

    test("planWindows: the jobs read as the canvas pans — the cells of the tiles `n` brings in read through the series index, the ticket books drawn — every bar moved once, by the pan, and every row holding its place", async ({ page }) => {
        const entry = await openExample(page, "planWindows", WINDOWS);
        const tickets = entry.locator("[data-run]", { hasText: "Ticket books" });
        await expect(tickets).toHaveCount(0);
        await expect(entry.locator("[data-plan-count='events']")).toHaveText("13 events");
        // `n` brings now a third of the way in: Saturday 10 to Friday 23 October.
        await entry.locator(rowSel("presses", "P-1001")).focus();
        await watch(entry);
        await page.keyboard.press("n");
        await expect(tickets).toHaveCount(1);
        await settled(page);
        const frames = await framesOf(page);
        expect(movedIn(frames, true)).toEqual([]);
        await expect(entry.locator("[data-plan-count='events']")).toHaveText("8 events");
    });

    test("planWindows: a job carried a day on and saved on a page that preloads none of its record, so a read of it whole fails — the draft drawn at once, Save committing through the jobs' patch door and reading the job back by its key", async ({ page }) => {
        // The page loads what the example's manifest reads whole, and the jobs' record is not among them (e3-ui's
        // manifest tests pin that): a read of the jobs whole fails here, and says so.
        const failures: string[] = [];
        page.on("pageerror", (e) => failures.push(String(e)));
        page.on("console", (message) => {
            if (message.type() === "error" && /\[Plan\]|Record\.bind|Data\.bindPaged|not loaded/u.test(message.text())) failures.push(message.text());
        });
        const entry = await openExample(page, "planWindows", WINDOWS);
        const brochure = entry.locator("[data-run]", { hasText: "Brochure run" });
        await expect(brochure).toHaveAttribute("aria-label", /^Brochure run, Oct 5, 2026, 06:00 – Oct 5, 2026, 14:00/);
        // Carried a day on by the keyboard: one draft, drawn where it lands.
        await brochure.focus();
        await page.keyboard.press(" ");
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press(" ");
        await expect(entry.locator("[data-plan-count='pending']")).toHaveText("1 pending");
        await expect(brochure).toHaveAttribute("aria-label", /^Brochure run, Oct 6, 2026, 06:00 – Oct 6, 2026, 14:00/);
        // Saved: committed, and read back as the commit left it.
        await entry.getByRole("button", { name: "Save" }).click();
        await expect(entry.locator("[data-plan-count='pending']")).toHaveText("0 pending");
        await expect(brochure).toHaveAttribute("aria-label", /^Brochure run, Oct 6, 2026, 06:00 – Oct 6, 2026, 14:00/);
        await expect(entry.locator("[data-session-banner]")).toHaveCount(0);
        expect(failures).toEqual([]);
    });
});

for (const theme of LAYOUT_THEMES) {
    test(`planWindows key search: unloaded suggestions, exact jumps and contained field controls — ${theme} @narrow`, async ({ page }) => {
        const entry = await openExample(page, "planWindows", WINDOWS, theme);
        // The toolbar folds the search to its icon where it has no room for the box: on a phone, and beside a navigator
        // that keeps its arrows (#1740) — its box then in the popover the icon opens, which a pick closes. The Plan's
        // own narrow layout is another matter: its list of cards, on a phone.
        const icon = entry.locator('[data-key-search="icon"]');
        const folded = await icon.isVisible();
        const popover = page.locator("[data-key-search='popover']");
        if (folded) await icon.click();
        const narrow = await entry.locator("[data-plan-body][data-plan-narrow]").count() > 0;
        // A phone's Search Records: a view of its own, each match a row whose tap lands it and closes the view.
        const view = page.locator("[data-key-search-phone]");
        if (await view.isVisible()) {
            await view.getByRole("textbox").fill("P-287");
            const match = view.locator("[data-key-search-row]", { hasText: "P-2870" });
            await expect(match).toBeVisible();
            await expect(entry.locator(rowSel("presses", "P-2870"))).toHaveCount(0);
            await expect(view.getByRole("status")).toContainText("10");
            await match.click();
            await expect(view).toHaveCount(0);
            await settled(page);
            await expect(entry.locator('[data-plan-card]').filter({ hasText: "P-2870" })).toBeInViewport();
            return;
        }
        const search = page.locator('[data-part="dataset-key-search"]:visible');
        const input = search.getByRole("combobox");
        await input.fill("P-287");
        const option = page.getByRole("option", { name: "P-2870", exact: true });
        await expect(option).toBeVisible();
        // The match is fetched for the popup before its canvas window is loaded.
        await expect(entry.locator(rowSel("presses", "P-2870"))).toHaveCount(0);
        await expect(search.getByRole("status")).toHaveText("10 matches");
        const field = search.locator('[data-scope="combobox"][data-part="control"]');
        expect(await field.evaluate(el => {
            const box = el.getBoundingClientRect();
            return [...el.querySelectorAll('[role="status"], button')].every(part => {
                const r = part.getBoundingClientRect();
                return r.left >= box.left && r.right <= box.right + 0.5 && r.top >= box.top && r.bottom <= box.bottom;
            });
        })).toBe(true);
        await option.click();
        // Folded, the box is opened again: it holds the search still, and says which match the canvas stands on.
        if (folded) {
            await expect(popover).toBeHidden();
            await icon.click();
        }
        await expect(search.getByRole("status")).toHaveText("1 of 10");
        // The key is visible beside the readable press label, including in the phone's list.
        await expect(entry.locator('[data-frame-slot="main"]')).toContainText("P-2870");
        if (narrow) {
            await settled(page);
            await expect(entry.locator('[data-plan-card]').filter({ hasText: "P-2870" })).toBeInViewport();
        }
        await search.getByRole("button", { name: "Next match" }).click();
        await expect(search.getByRole("status")).toHaveText("2 of 10");
        await expect(entry.locator('[data-frame-slot="main"]')).toContainText("P-2871");
        if (narrow) await expect(entry.locator('[data-plan-card]').filter({ hasText: "P-2871" })).toBeInViewport();
        await search.getByRole("button", { name: "Previous match" }).click();
        await expect(search.getByRole("status")).toHaveText("1 of 10");
        await search.getByRole("button", { name: "Clear search" }).click();
        await expect(search.getByRole("combobox")).toHaveValue("");
        await search.getByRole("combobox").focus();
        expect(await field.evaluate(el => {
            const box = el.getBoundingClientRect();
            // The field's outer two-pixel focus ring must fit every clipping ancestor.
            for (let parent = el.parentElement; parent; parent = parent.parentElement) {
                const css = getComputedStyle(parent);
                if (!/clip|hidden|auto|scroll/u.test(css.overflowX)) continue;
                const bounds = parent.getBoundingClientRect();
                if (box.left - 2 < bounds.left || box.right + 2 > bounds.right) return false;
            }
            return true;
        })).toBe(true);
    });
}

/** The jobs' record, as the page's requests of its e3 name it. */
const JOBS = "records.plan_window_jobs";

for (const theme of LAYOUT_THEMES) {
    test(`planWindows: presses scrolled into view whose cells are still on their way draw one skeleton bar across their plot and are busy, on the reveal clock — or before it, by the compositor, once the reveal's delay has passed since the bar was drawn — the footer's line reading the jobs — never an empty row, nor a washed one; landed, their bars draw and no skeleton bar is left (#1398, CL2, #1764) — ${theme} @desktop`, async ({ page }) => {
        await installE3Faults(page);
        const entry = await openExample(page, "planWindows", WINDOWS, theme);
        // The cells' entries held: the presses scrolled to below are on their way, their counts landed.
        const held = await holdE3(page, { kinds: ["runs"], dataset: JOBS });
        await entry.locator(SCROLLER).evaluate((el) => { el.scrollTop = 140 * 42; });
        const row = entry.locator(rowSel("presses", "P-1150"));
        await expect(row).toHaveCount(1);
        await expect.poll(() => heldE3(page, held)).toBeGreaterThan(0);
        await settled(page, { holding: true });
        const plot = row.locator("[data-plan-plot]");
        const skeleton = plot.locator("[data-loading-bar]");
        await expect(skeleton).toHaveCount(1);
        await expect(skeleton).not.toHaveAttribute("data-unrevealed", "");
        // Shown on the reveal clock: one bar across the row's plot, a small inset at either end, a body value bar's height
        // in the row's middle, square-ended and painted — and no wash; the row busy, no job's bar on it.
        const drawn = await plot.evaluate((el) => {
            const bar = el.querySelector<HTMLElement>("[data-loading-bar]")!, s = getComputedStyle(bar);
            const p = el.getBoundingClientRect(), b = bar.getBoundingClientRect();
            const start = b.left - p.left, end = p.right - b.right;
            return {
                visibility: s.visibility, opacity: s.opacity, height: b.height, centred: Math.abs(b.top + b.height / 2 - (p.top + p.height / 2)) <= 1,
                inset: Math.abs(start - end) <= 1 && start > 0 && start <= 16, square: s.borderRadius === "0px",
                painted: s.backgroundColor !== "rgba(0, 0, 0, 0)", busy: el.getAttribute("aria-busy"),
            };
        });
        expect(drawn).toEqual({ visibility: "visible", opacity: "1", height: 12, centred: true, inset: true, square: true, painted: true, busy: "true" });
        // Before the clock says so, the theme shows the bar itself, by an animation the compositor runs (#1764) — measured
        // on copies of this bar, its classes and attributes, put in the page outside its tree: marked unrevealed, a copy is
        // unseen as it is drawn and shown once the reveal's delay has passed; unmarked, it shows at once, nothing to wait
        // for; and marked inside a box kept unseen, it stays unseen, as a revealed bar there does.
        const reveal = await plot.evaluate(async (el) => {
            const real = el.querySelector<HTMLElement>("[data-loading-bar]")!;
            const shown = document.createElement("div");
            shown.style.cssText = "position: fixed; left: 0; top: 0; width: 200px";
            const unseen = document.createElement("div");
            unseen.style.visibility = "hidden";
            document.body.append(shown, unseen);
            const copy = (into: HTMLElement, marked: boolean) => {
                const bar = real.cloneNode(false) as HTMLElement;
                if (marked) bar.setAttribute("data-unrevealed", "");
                into.append(bar);
                return bar;
            };
            try {
                const marked = copy(shown, true), unmarked = copy(shown, false), hidden = copy(unseen, true);
                const s = getComputedStyle(marked);
                const drawnAs = { opacity: s.opacity, animation: s.animationName, delay: s.animationDelay, fill: s.animationFillMode };
                const atOnce = { opacity: getComputedStyle(unmarked).opacity, animations: unmarked.getAnimations().length };
                const inUnseen = getComputedStyle(hidden).visibility;
                const animations = marked.getAnimations();
                await Promise.all(animations.map((animation) => animation.finished));
                return { drawnAs, after: animations.length === 0 ? "no animation" : getComputedStyle(marked).opacity, atOnce, inUnseen };
            } finally {
                shown.remove();
                unseen.remove();
            }
        });
        expect(reveal).toEqual({
            drawnAs: { opacity: "0", animation: "loading-reveal", delay: "0.15s", fill: "both" }, after: "1",
            atOnce: { opacity: "1", animations: 0 }, inUnseen: "hidden",
        });
        await expect(entry.locator("[data-frame-slot='main'] [data-loading-wash]")).toHaveCount(0);
        await expect(row.locator("[data-run]")).toHaveCount(0);
        const line = entry.locator("[data-frame-slot='footer'] [data-footer-line]");
        await expect(line.locator("[data-line-text]")).toHaveText("Loading print job events…");
        // Landed: the jobs' bars draw, no skeleton bar is left, and the line says nothing.
        await releaseE3(page, held);
        await expect(row.locator("[data-run]").first()).toBeVisible({ timeout: 30_000 });
        await settled(page);
        await expect(entry.locator("[data-loading-bar]")).toHaveCount(0);
        await expect(line).toHaveAttribute("data-idle", "");
    });
}
