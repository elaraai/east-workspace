/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A page kept from one test to the next of a spec file (#1466). A test of a
 * spec that imports `test` from here gets the page its file's tests share,
 * reset as a fresh load would make it, rather than a browser context of its own
 * that loads the whole showcase and starts its e3 again: some five seconds of
 * each test.
 *
 * The page is marked kept before it first loads (`__showcaseKeptPage`), which
 * gives it the showcase's reset (`main.tsx`). A visit to the showcase's own
 * page — `/`, its query naming a theme at most — from that page sets the
 * address and draws the page afresh, its e3 a new session of copies of its
 * areas' workspaces; a visit anywhere else, or from a page whose document no
 * longer holds the showcase (`setContent`), loads the page. As each test starts
 * the page's storage goes, as a new browser context has none — and as each
 * ends, so a page made after it starts with none either — its viewport is its
 * project's again, and the mouse is off the page, as on a page no input has
 * reached yet. Before the storage goes as a test ends, the page comes to rest
 * (`__showcaseRest`): its parts unmounted, so none writes storage once it is
 * cleared — a scroll's settle, say, which keeps where a canvas rests, and
 * would have the next test's canvas open there (#1680's review).
 *
 * A test gets a page of its own when its spec file is not the last test's,
 * when the last test failed, or when the last test installed a script before
 * the page loads (`installE3Faults`) or added a tag to its document
 * (`addStyleTag`): the script stays the page's, and the tag stays in its
 * document through a reset, so a test that does either loads the page for
 * real at its next visit, and the page goes when the test ends.
 *
 * So does a page that holds too much. A page keeps some of what each test
 * drew and read through every reset: the e3 it runs lives as long as the page,
 * with the areas' workspaces and each test's copy of them (`showcase-e3.ts`).
 * A page serving all of a long file's tests — the 177 of `box-rows.spec.ts`,
 * one for each file of examples — would fill its browser's whole heap: each
 * test slower as it fills, and the browser gone before the last. So the
 * page's heap is read as each test ends, and one over a gigabyte once it is
 * collected ({@link HELD_MOST}) goes, the next test's page loaded afresh.
 *
 * A spec that holds the clock, routes requests, emulates media, listens to the
 * page's events, reaches its context, reloads, or sets options of its own
 * (`test.use`) keeps Playwright's own `test`: a page made for it alone.
 */

import { test as base, type BrowserContext, type CDPSession, type Page } from "playwright/test";

/** Whether an address is the showcase's own page, its query naming a theme at most: a visit the reset serves. */
function resettable(url: URL): boolean {
    return url.pathname === "/" && [...url.searchParams.keys()].every((key) => key === "theme");
}

/** The showcase's reset, as the page holds it: whether it reset the page. */
type Reset = (address: string) => boolean;

/** A worker's kept page: its context, the base its addresses resolve against, and the page with the spec file its tests are of. */
interface Kept {
    readonly context: BrowserContext;
    readonly base: string;
    page?: KeptPage;
}

/** The page a spec file's tests share, and whether a test changed what a reset keeps: a script installed before it loads, or a tag added to its document. */
interface KeptPage {
    readonly page: Page;
    readonly file: string;
    altered: boolean;
    /** The session the page's heap is read over, once it has been read ({@link holdsTooMuch}). */
    heap?: CDPSession;
}

/**
 * The most a kept page holds from one test to the next, in bytes of its heap in use. A file of examples walked whole
 * leaves the page up to some 600 MB more than it held, and a browser's heap ends at 4 GB at most: a page under this
 * as a test starts has room for any test.
 */
const HELD_MOST = 1024 * 1024 * 1024;

/**
 * Whether a page holds more than a kept page may ({@link HELD_MOST}): its heap in use as it stands, and, where that
 * is over, once more after a collection — what a test just ended left to collect is not what the page keeps.
 *
 * @param kept - The page, at rest
 * @returns Whether its heap, collected, is over the most a kept page holds
 */
async function holdsTooMuch(kept: KeptPage): Promise<boolean> {
    // The heap is read over Chromium's protocol, which every project of the suite runs.
    if (kept.page.isClosed() || kept.page.context().browser()?.browserType().name() !== "chromium") return false;
    const session = kept.heap ??= await kept.page.context().newCDPSession(kept.page);
    if ((await session.send("Runtime.getHeapUsage")).usedSize <= HELD_MOST) return false;
    await session.send("HeapProfiler.collectGarbage");
    return (await session.send("Runtime.getHeapUsage")).usedSize > HELD_MOST;
}

/** A page for the context, its visits to the showcase's own page served by the reset until a script is installed on it or a tag added to its document. */
async function keptPage(context: BrowserContext, base: string, file: string): Promise<KeptPage> {
    const page = await context.newPage();
    const kept: KeptPage = { page, file, altered: false };
    // A clock held is the context's, and outlasts the page: every later spec of the worker would run with it stopped, a
    // loading placeholder that waits on it never shown. So a spec that asks for it is told, where it asks.
    Object.defineProperty(page, "clock", {
        get: () => { throw new Error("the kept page's clock is its context's, which the specs after this one share: a spec that holds the clock takes Playwright's own `test`"); },
    });
    // A script installed before the page loads runs at a load, and a tag added to the document stays in it through a
    // reset: the test's next visit loads the page for real, as it would a page of its own.
    let load = false;
    const install = page.addInitScript.bind(page);
    page.addInitScript = async (...args: Parameters<Page["addInitScript"]>) => {
        kept.altered = true;
        load = true;
        return install(...args);
    };
    const style = page.addStyleTag.bind(page);
    page.addStyleTag = async (...args: Parameters<Page["addStyleTag"]>) => {
        kept.altered = true;
        load = true;
        return style(...args);
    };
    const script = page.addScriptTag.bind(page);
    page.addScriptTag = async (...args: Parameters<Page["addScriptTag"]>) => {
        kept.altered = true;
        load = true;
        return script(...args);
    };
    const visit = page.goto.bind(page);
    page.goto = async (address, options) => {
        const target = new URL(address, base);
        const at = page.url();
        if (!load && at.startsWith(base) && resettable(new URL(at)) && resettable(target)
            && await page.evaluate((to) => (window as { __showcaseReset?: Reset }).__showcaseReset?.(to) === true, target.pathname + target.search + target.hash)) {
            return null;
        }
        load = false;
        // From the blank page a new page starts at: a visit to an address that differs from the page's by its hash alone would scroll, not load.
        if (at.startsWith(base)) await visit("about:blank");
        return visit(address, options);
    };
    return kept;
}

/** Clears a page's storage — the origin's, and the page's own — when it is on the showcase. */
async function clearStorage(page: Page, base: string): Promise<void> {
    if (!page.isClosed() && page.url().startsWith(base)) await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
}

/** Brings a page on the showcase to rest: its parts unmounted, so nothing they scheduled writes storage after it. */
async function rest(page: Page, base: string): Promise<void> {
    if (!page.isClosed() && page.url().startsWith(base)) await page.evaluate(() => (window as { __showcaseRest?: () => boolean }).__showcaseRest?.());
}

export const test = base.extend<object, { kept: Kept }>({
    // Each fixture hands its value on through `serve`: Playwright's `use`, named apart from React's hook.
    kept: [async ({ browser }, serve, workerInfo) => {
        const { viewport, isMobile, hasTouch, deviceScaleFactor, baseURL, ignoreHTTPSErrors } = workerInfo.project.use;
        if (baseURL === undefined) throw new Error("a kept page resolves its addresses against the project's baseURL");
        const context = await browser.newContext({ viewport, isMobile, hasTouch, deviceScaleFactor, baseURL, ignoreHTTPSErrors });
        await context.addInitScript(() => {
            (window as { __showcaseKeptPage?: boolean }).__showcaseKeptPage = true;
        });
        // Playwright traces the context itself, each test a chunk, as the config's `retain-on-failure` asks.
        await serve({ context, base: new URL(baseURL).origin });
        await context.close();
    }, { scope: "worker" }],

    page: async ({ kept }, serve, testInfo) => {
        if (kept.page !== undefined && (kept.page.file !== testInfo.file || kept.page.page.isClosed())) {
            await kept.page.page.close();
            kept.page = undefined;
        }
        kept.page ??= await keptPage(kept.context, kept.base, testInfo.file);
        const { page } = kept.page;
        // As a new browser context has none: the page's storage, its viewport as its project has it, and no element under the mouse.
        await clearStorage(page, kept.base);
        const viewport = testInfo.project.use.viewport;
        if (viewport && (page.viewportSize()?.width !== viewport.width || page.viewportSize()?.height !== viewport.height)) await page.setViewportSize(viewport);
        await page.mouse.move(-1, -1);
        await serve(page);
        // The origin's storage, which a page the context makes next shares — once the page is at rest, none of its parts
        // left to write it.
        await rest(page, kept.base);
        await clearStorage(page, kept.base);
        // A test that failed, installed a script before the page loads or added a tag to its document, leaves the next
        // test a page of its own; so does one that leaves the page holding too much.
        if (kept.page.altered || testInfo.status !== testInfo.expectedStatus || await holdsTooMuch(kept.page)) {
            await page.close();
            kept.page = undefined;
        }
    },
});
