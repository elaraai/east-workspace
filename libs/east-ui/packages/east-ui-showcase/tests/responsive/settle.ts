/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Waiting for a showcase page to be at rest, rather than for a fixed time
 * (#833). A spec that reads the page after a pause passes or fails with the
 * machine's speed, and the suite runs with no retries.
 */

import { expect, type Locator, type Page } from "playwright/test";

/**
 * How long the page may take to start what it shows: an example's East
 * compiling, the e3 the page runs starting (#849), and the builders loading
 * over it. A cold e3 makes the workspace of the area the page shows from its
 * bundle (#1397). A page once deployed every area's at once, and then each as
 * it showed — the largest areas' seconds of work on a hosted runner — and a
 * calendar entry's first settle ran out of its 20 s with e3 just started and
 * its builders still loading.
 */
const STARTING_MS = 45_000;
/** How long the page may take to hold still once nothing is starting. */
const LAYOUT_MS = 20_000;

/** How a spec reads the page at rest. */
export interface SettleOptions {
    /**
     * A read the spec holds in flight on purpose (`e3-faults.ts`, #1398): a
     * builder's main stays busy over it, which the page waits on otherwise, so
     * the page is at rest once all else is — its cold loads over among them.
     */
    readonly holding?: boolean;
    /**
     * Waits out every Plan row or card in sight still reading its cells: what
     * a spec that moved the data under a Plan reads next. Not by default — a
     * Plan may leave rows it has not been asked to read unread for good (a key
     * search's suggestions not yet loaded).
     */
    readonly reading?: boolean;
}

/**
 * Samples the page three times, two frames apart: how many of its parts are
 * still starting at most, and whether every virtualized row (the doc list's
 * entries and any example's own), the document's width and what each toolbar
 * has folded held still.
 *
 * @remarks
 * Under Playwright's page clock (`page.clock`) `requestAnimationFrame` is a
 * timer, which runs whether or not the browser draws: on a busy runner two such
 * frames, and the two after, went by without one drawn. A frame's width is told
 * to what lays itself out by it (a `ResizeObserver`'s delivery) only as a frame
 * is drawn, so a spec that had narrowed a Roster read the toolbar of the width
 * it had left, and pressed a control the next frame took away. So each wait ends
 * with a frame the browser has drawn: an `IntersectionObserver`, which the clock
 * leaves alone, first answers once one has been laid out and its observers told.
 */
function sample(page: Page, holding: boolean, reading: boolean): Promise<{ starting: number; still: boolean }> {
    return page.evaluate(async ({ holding, reading }) => {
        const drawn = () => new Promise<void>((resolve) => {
            const observer = new IntersectionObserver(() => {
                observer.disconnect();
                resolve();
            });
            observer.observe(document.documentElement);
        });
        const frames = async () => {
            await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            await drawn();
        };
        const layout = () => {
            const doc = document.scrollingElement ?? document.documentElement;
            // An example draws once its East has compiled, or failed to; an e3
            // example once e3 has started, or failed to; a builder once its
            // cold load is over and no read keeps its main busy (#1398) —
            // unless the spec holds that read on purpose — and, asked for, a
            // Plan's rows, its groups' bands and its cards once none is
            // reading its cells.
            const busy = (holding ? "" : ', [data-builder-frame] [data-frame-slot="main"][aria-busy="true"]')
                + (reading ? ", [data-plan-plot][data-plan-unread], [data-plan-band-plot][data-plan-unread], [data-plan-cardbody][data-plan-unread]" : "");
            const waiting = document.querySelectorAll(`[data-east-compiling], [data-e3-start="starting"], [data-builder-loading]${busy}`).length
                + [...document.querySelectorAll("[data-example-deferred]")].filter(el => {
                    const box = el.getBoundingClientRect();
                    const view = el.closest("[data-doc-scroll]")?.getBoundingClientRect()
                        ?? { top: 0, bottom: innerHeight, left: 0, right: innerWidth };
                    return box.bottom > view.top && box.top < view.bottom && box.right > view.left && box.left < view.right;
                }).length;
            const rows = [...document.querySelectorAll("[data-index]")].map((row) => {
                const box = row.getBoundingClientRect();
                return `${row.getAttribute("data-index")}:${Math.round(box.top)}:${Math.round(box.height)}`;
            });
            const toolbars = [...document.querySelectorAll("[data-toolbar-state]")].map((bar) => bar.getAttribute("data-toolbar-state"));
            return { waiting, at: `${doc.scrollWidth}|${rows.join(",")}|${toolbars.join("|")}` };
        };
        const first = layout();
        await frames();
        const second = layout();
        await frames();
        const third = layout();
        return {
            starting: Math.max(first.waiting, second.waiting, third.waiting),
            still: first.at === second.at && second.at === third.at,
        };
    }, { holding, reading });
}

/**
 * Waits for every builder frame's panes to stop moving. A pane opening,
 * closing or changing its mode slides over the design system's duration (the
 * `builderFrame` recipe's pane transitions, on the `[data-frame-slot]` itself),
 * and a pane's width moves no row and no document width — all {@link sample}
 * sees — so a spec that measured a pane, or main beside it, as soon as the rows
 * stood still read it partway, a few px off: a collapsed rail 45 or 52 wide
 * rather than its 44. A transition another change cut short is over too.
 *
 * @returns Whether any pane was moving: the page is read again once it stopped
 */
function panesStill(page: Page): Promise<boolean> {
    return page.evaluate(async () => {
        const moving = [...document.querySelectorAll("[data-frame-slot]")]
            .flatMap(slot => slot.getAnimations())
            .filter(animation => animation.effect?.getTiming().iterations !== Infinity);
        await Promise.all(moving.map(animation => animation.finished.then(() => undefined, () => undefined)));
        return moving.length > 0;
    });
}

/**
 * Waits for every animation running in a part to end — a popover's opening scale, say. A box read under a scale a frame
 * short of its end measures a fraction under its own size (21.4996 for 21.5), and nothing {@link settled} reads moves
 * with it: a spec that measures a size inside a layer just opened waits for it here first. An animation that never
 * ends is not waited for, and one cut short is over.
 *
 * @param part - The part: the layer's content
 */
export async function animationsOver(part: Locator): Promise<void> {
    await part.evaluate((el) => Promise.all(el.getAnimations({ subtree: true })
        .filter((run) => run.effect?.getTiming().iterations !== Infinity)
        .map((run) => run.finished.then(() => undefined, () => undefined))));
}

/**
 * Presses Escape over a layer just opened — a menu, a popover or a list that shows as soon as a click has opened it,
 * and starts to hear the key a frame later (Zag defers its dismissal to the next animation frame, and the focus with
 * it). A person cannot press a key inside that frame; a spec can: pressed there it lands on nothing, closes nothing,
 * and the layer stays. So the frame goes by first.
 *
 * @param page - The page
 */
export async function escapeLayer(page: Page): Promise<void> {
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.keyboard.press("Escape");
}

/**
 * Resolves once the page has stopped laying itself out: the webfonts are
 * loaded, no example is still compiling its East behind its skeleton, no e3
 * example is waiting for the e3 the page runs to start (#849), no builder is
 * still loading or busy reading what it shows (its main `aria-busy`, unless
 * the spec holds that read — and, asked for, a Plan's rows reading their
 * cells: {@link SettleOptions}), visible deferred
 * previews have started, every virtualized row, the document's width and what
 * each toolbar has folded hold still across two frames, and then two more, and
 * no builder's pane is still sliding.
 *
 * @remarks
 * An example compiles after the first paint, when the page is next idle, and
 * its skeleton holds the row's size meanwhile: a page whose rows stand still
 * can still be waiting to draw its examples. What it starts has its own
 * budget ({@link STARTING_MS}), apart from the layout's: a cold start is the
 * runner's speed, and holding still is what the spec waits for.
 */
export async function settled(page: Page, options: SettleOptions = {}): Promise<void> {
    const holding = options.holding === true;
    const reading = options.reading === true;
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    let last = { starting: 0, still: false };
    await expect.poll(async () => (last = await sample(page, holding, reading)).starting, {
        message: "an example kept compiling, or its e3 or builder loading",
        timeout: STARTING_MS,
    }).toBe(0);
    // A pane still sliding is waited for, and the page read again once it has stopped: main takes its last width as it does.
    if (await panesStill(page)) last = await sample(page, holding, reading);
    if (last.still && last.starting === 0) return;
    await expect.poll(async () => {
        const { starting, still } = await sample(page, holding, reading);
        return starting === 0 && still;
    }, {
        message: "the page kept laying itself out, or an example kept compiling or its e3 or builder loading",
        timeout: LAYOUT_MS,
    }).toBe(true);
}
