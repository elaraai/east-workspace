/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Reduce Motion, measured in the page. Under `prefers-reduced-motion: reduce`
 * the theme gives no element a transition (east-ui-components'
 * `theme/global-css.ts`), so a change is applied where it is made:
 *
 *  - RM1 a change of an element's place starts no transition, whatever the
 *    element asks for itself — nothing, a transition of its own, one that
 *    waits first. A browser makes a transition of the shortest duration there
 *    is, and of a delay with no duration, and sends its events: the rule is
 *    no duration and no delay, never a short one;
 *  - RM2 the Map waits on no transition's end: Leaflet animates a zoom with a
 *    transition and takes the zoom as over when its end arrives, and none
 *    does. Two presses of its zoom control in one turn zoom two levels.
 *
 * The page is told of the viewer's choice itself (`emulateMedia`), so each
 * test has a page of its own.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test reduced-motion --project desktop`.
 */

import { test, expect, type Locator, type Page } from "playwright/test";
import { settled } from "./settle";

/** Open one showcase entry, at rest. */
async function open(page: Page, hash: string): Promise<Locator> {
    await page.goto(`/?theme=light#${hash}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    await expect(page.locator(`a[href="#${hash}"]`).first()).toBeVisible({ timeout: 20_000 });
    await settled(page);
    return page.locator("[data-index]", { has: page.locator(`a[href="#${hash}"]`) });
}

/** How an element asks for a transition of its place, by name: its own inline styles. */
const ASKS = {
    /** Nothing: `transition-property` is `all`, its timing the page's alone. */
    nothing: "",
    /** A transition of its own, as a recipe gives one. */
    own: "transition: transform 200ms ease",
    /** One that waits first, as a row drawn after its neighbours has. */
    delayed: "transition: transform 200ms ease 150ms",
    /** The shortest duration there is, set over the page's rule: what a browser makes of one. */
    shortest: "transition: transform 0.001ms !important",
    /** A delay and no duration, set over the page's rule: what a browser makes of one. */
    delayAlone: "transition: transform 0s 150ms !important",
} as const;

/**
 * How many transitions a change of each such element's place starts: the `transitionrun` events the page sends
 * over the frames that follow, one a transition made. So short a transition is over before `getAnimations()`
 * would list it; its events are sent all the same, and what listens for them hears them.
 */
function transitionsStarted(page: Page): Promise<Record<keyof typeof ASKS, number>> {
    return page.evaluate(async (asks) => {
        const started: Record<string, number> = {};
        const probes: HTMLElement[] = [];
        for (const [name, style] of Object.entries(asks)) {
            const el = document.createElement("div");
            el.style.cssText = `position: fixed; top: 0; left: 0; width: 8px; height: 8px; ${style}`;
            document.body.append(el);
            started[name] = 0;
            el.addEventListener("transitionrun", () => { started[name]! += 1; });
            probes.push(el);
        }
        // Where each starts from, computed; then its place written inline, as a renderer writes one.
        for (const el of probes) void getComputedStyle(el).transform;
        for (const el of probes) el.style.transform = "translateY(40px)";
        const frame = () => new Promise((next) => requestAnimationFrame(next));
        // The two a browser makes whatever the viewer asked say when the page has sent this change's events: a loaded
        // runner takes more frames over it than a desk does, and a count of frames alone read the page too soon there.
        // Then the frames in which any other's would have come. With neither sent in two seconds, the count stands.
        for (let waited = 0; waited < 120 && (started["shortest"] === 0 || started["delayAlone"] === 0); waited++) await frame();
        for (let more = 0; more < 4; more++) await frame();
        for (const el of probes) el.remove();
        return started;
    }, ASKS) as Promise<Record<keyof typeof ASKS, number>>;
}

test.describe("Reduce Motion", () => {
    test("RM1: a change of an element's place starts no transition, whatever the element asks for itself @desktop", async ({ page }) => {
        await open(page, "container/card/cardBasic");
        // A viewer who has not asked: an element's own transition runs, a delayed one too.
        expect(await transitionsStarted(page)).toEqual({ nothing: 0, own: 1, delayed: 1, shortest: 1, delayAlone: 1 });
        await page.emulateMedia({ reducedMotion: "reduce" });
        // One who has: none, but where the element's own `!important` stands over the page's rule — the browser makes a
        // transition of the shortest duration, and of a delay alone, which is why the rule gives neither.
        expect(await transitionsStarted(page)).toEqual({ nothing: 0, own: 0, delayed: 0, shortest: 1, delayAlone: 1 });
    });

    test("RM2: the Map waits on no transition's end — two presses of its zoom control in one turn zoom two levels @desktop", async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        const entry = await open(page, "collections/map/mapBasic");
        const map = entry.locator(".leaflet-container");
        await expect(map).toBeVisible({ timeout: 20_000 });
        // Leaflet marks a map that fades, and keeps a proxy element whose transition times a zoom: neither here.
        expect(await map.evaluate((el) => ({
            fades: el.classList.contains("leaflet-fade-anim"),
            zoomProxies: el.querySelectorAll(".leaflet-proxy").length,
        }))).toEqual({ fades: false, zoomProxies: 0 });
        // The example starts two levels over its least zoom: out twice is the least, where the control goes off. A zoom
        // that waited on its transition's end would drop the second press, and leave the control on.
        const out = map.locator(".leaflet-control-zoom-out");
        await expect(out).not.toHaveClass(/leaflet-disabled/u);
        await out.evaluate((el: HTMLElement) => { el.click(); el.click(); });
        await expect(out).toHaveClass(/leaflet-disabled/u);
    });
});
