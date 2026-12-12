/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A page that scrolls down beside a scrollbar that takes width (#1967). The
 * suite's headless browser hides its scrollbars, as a phone's take no width;
 * here it draws its own, as a desktop's do. A page taller than its room — its
 * tiles' least heights more than the room holds, so no fixed height gives way
 * (L7) — scrolls down, and is laid out in the width the scrollbar leaves: its
 * margin the same on both sides, and nothing to scroll sideways.
 *
 *  - S1 the builder's canvas: `studioBuilder`, 1300 px wide — its canvas as
 *    wide as its column, under its design width — its frame 460 px high. Its
 *    page keeps its heights and the canvas scrolls; the page's box stands the
 *    same distance inside the canvas on both sides.
 *  - S2 a page in a host that scrolls: `studioOrderStatusPage` in a box 1000 by
 *    300 px that scrolls what overflows it, as an app's main area does.
 *  - S3 a page that fits draws no scrollbar, and stands the same.
 *
 * And a page scrolled down stays where its reader left it. The page is measured
 * again at every change — a tile selected, what a tile draws arriving — and its
 * room is read with the page let go, when the box that scrolls it has nothing
 * to scroll: it is where it stood once the page is drawn again.
 *
 *  - S4 the builder's canvas of S1, scrolled to its page's foot: a tile
 *    selected there, then what a tile draws changing, and the canvas is where
 *    it was scrolled to.
 *  - S5 the page of S2, its host scrolled to the page's foot: what a tile draws
 *    changing, and the host is where it was scrolled to.
 *
 * To check it: `pnpm exec playwright test snap-grid-scrollbar`.
 */

import { expect, test, type Locator, type Page } from "playwright/test";
import { giveRoom, openBuilder, openEntry, steady } from "./snap-grid-measure";
import { settled } from "./settle";

/** The suite's browser, drawing its own scrollbars, as a desktop's: each takes width. */
const executablePath = process.env["PW_EXECUTABLE_PATH"] ?? process.env["E3_UI_CHROMIUM_PATH"];
test.use({ launchOptions: { ...(executablePath === undefined ? {} : { executablePath }), args: ["--no-sandbox"], ignoreDefaultArgs: ["--hide-scrollbars"] } });

/** The builder's canvas as it stands in the box that scrolls it. */
interface CanvasStand {
    /** The width the scrollbar takes from the box that scrolls the canvas, in px. */
    readonly bar: number;
    /** What that box can scroll down by, and sideways, in px. */
    readonly down: number;
    readonly sideways: number;
    /** The room each side of the page's box inside the canvas's own, in px. */
    readonly left: number;
    readonly right: number;
    /** Whether the page is drawn as one column. */
    readonly stacked: boolean;
    /** Each tile's height, in px, by its key. */
    readonly heights: Readonly<Record<string, number>>;
}

/** Reads the builder's canvas. */
function canvasStand(builder: Locator): Promise<CanvasStand> {
    return builder.evaluate((root) => {
        const canvas = root.querySelector<HTMLElement>("[data-snap-grid-canvas]")!;
        const scroller = canvas.parentElement!;
        const rows = root.querySelector<HTMLElement>("[data-snap-grid-rows]")!.getBoundingClientRect();
        const c = canvas.getBoundingClientRect();
        const border = (canvas.offsetWidth - canvas.clientWidth) / 2;
        return {
            bar: scroller.offsetWidth - scroller.clientWidth,
            down: scroller.scrollHeight - scroller.clientHeight,
            sideways: scroller.scrollWidth - scroller.clientWidth,
            left: Math.round((rows.left - c.left - border) * 2) / 2,
            right: Math.round((c.right - border - rows.right) * 2) / 2,
            stacked: canvas.hasAttribute("data-stacked"),
            heights: Object.fromEntries([...root.querySelectorAll("[data-snap-grid-tile]")]
                .map((tile) => [tile.getAttribute("data-snap-grid-tile")!, Math.round(tile.getBoundingClientRect().height)])),
        };
    });
}

/** Opens the showcase's builder 1300 px wide: its panes open beside a canvas as wide as its column, under its design width of 1440 px. */
async function openCanvas(page: Page): Promise<Locator> {
    const { builder } = await openBuilder(page, "studioBuilder", 1300);
    return builder;
}

test("S1: the builder's canvas, its page taller than its room — the page keeps its heights, the canvas scrolls down, and the page stands the same distance inside it on both sides of a scrollbar that takes width @desktop", async ({ page }) => {
    const builder = await openCanvas(page);
    // The builder's frame made short: under its KPI rail, its charts' least heights — two boxes of 160 px — are more than its room holds.
    await builder.evaluate((root) => Object.assign(root.parentElement!.style, { height: "460px", minHeight: "0" }));
    await settled(page);
    const at = await steady(page, () => canvasStand(builder));
    expect(at.stacked, "laid out across").toBe(false);
    expect([at.heights["a-orders"], at.heights["a-bars"], at.heights["a-trend"]], "every height in px holds: the row's 240 px twice, the trend's 200 px").toEqual([240, 240, 200]);
    expect(at.down, "the canvas scrolls down").toBeGreaterThan(0);
    expect(at.bar, "its scrollbar takes width").toBeGreaterThan(0);
    expect(at.sideways, "and nothing scrolls sideways").toBe(0);
    expect(Math.abs(at.left - at.right), `the page's margin is the same on both sides, to the px an odd width leaves: ${at.left} and ${at.right}`).toBeLessThanOrEqual(1);
});

test("S3: the builder's canvas, its page fitting its room — no scrollbar stands, and the page stands the same distance inside it on both sides @desktop", async ({ page }) => {
    const builder = await openCanvas(page);
    const at = await steady(page, () => canvasStand(builder));
    expect(at.stacked, "laid out across").toBe(false);
    expect([at.down, at.bar, at.sideways], "nothing to scroll, and no scrollbar").toEqual([0, 0, 0]);
    expect(Math.abs(at.left - at.right), `the page's margin is the same on both sides: ${at.left} and ${at.right}`).toBeLessThanOrEqual(1);
});

test("S2: a page in a host that scrolls, its tiles' least heights taller than the room — each height holds, the host scrolls down, and the tiles stand the same distance inside the page on both sides of a scrollbar that takes width @desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    const entry = await openEntry(page, "e3/studio/studio/studioOrderStatusPage");
    await giveRoom(entry, 1000, 300, { scrolls: true });
    const stand = () => entry.evaluate((root) => {
        const grid = root.querySelector<HTMLElement>("[data-snap-grid]")!;
        const host = root.querySelector<HTMLElement>("[data-room]")!;
        const g = grid.getBoundingClientRect();
        const tiles = [...grid.querySelectorAll("[data-snap-grid-cell]")].map((el) => el.getBoundingClientRect());
        return {
            bar: host.offsetWidth - host.clientWidth,
            down: host.scrollHeight - host.clientHeight,
            sideways: [host.scrollWidth - host.clientWidth, grid.scrollWidth - grid.clientWidth],
            left: Math.round((Math.min(...tiles.map((t) => t.left)) - g.left) * 2) / 2,
            right: Math.round((g.right - Math.max(...tiles.map((t) => t.right))) * 2) / 2,
            heights: tiles.map((t) => Math.round(t.height)),
        };
    });
    const at = await steady(page, stand);
    expect(at.heights, "each of its four tiles holds its 240 px").toEqual([240, 240, 240, 240]);
    expect(at.down, "the host scrolls down").toBeGreaterThan(0);
    expect(at.bar, "its scrollbar takes width").toBeGreaterThan(0);
    expect(at.sideways, "and nothing scrolls sideways").toEqual([0, 0]);
    expect(Math.abs(at.left - at.right), `the tiles' margin in the page is the same on both sides, to the px an odd width leaves: ${at.left} and ${at.right}`).toBeLessThanOrEqual(1);
});

/** What a visual's answer arriving does to a tile: something drawn in it changes, and the page is measured again. */
function redraw(tile: Locator): Promise<void> {
    return tile.evaluate(async (el) => {
        const mark = document.createElement("span");
        (el.firstElementChild ?? el).append(mark);
        mark.remove();
        // The page hears it a frame on, and is measured before the next paint.
        for (let i = 0; i < 4; i++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
    });
}

test("S4: the builder's canvas scrolled to its page's foot — a tile selected there, then what a tile draws changing, and the canvas stays where it was scrolled to @desktop", async ({ page }) => {
    const builder = await openCanvas(page);
    await builder.evaluate((root) => Object.assign(root.parentElement!.style, { height: "460px", minHeight: "0" }));
    await settled(page);
    await steady(page, () => canvasStand(builder));
    const stand = () => builder.evaluate((root) => {
        const scroller = root.querySelector<HTMLElement>("[data-snap-grid-canvas]")!.parentElement!;
        return { top: Math.round(scroller.scrollTop), down: scroller.scrollHeight - scroller.clientHeight, selected: root.querySelector("[data-snap-grid-tile][data-selected]")?.getAttribute("data-snap-grid-tile") ?? null };
    });
    await builder.evaluate((root) => {
        const scroller = root.querySelector<HTMLElement>("[data-snap-grid-canvas]")!.parentElement!;
        scroller.scrollTop = scroller.scrollHeight;
    });
    const foot = await steady(page, stand);
    expect(foot.down, "the canvas scrolls down").toBeGreaterThan(0);
    expect(foot, "scrolled to its page's foot, nothing selected").toEqual({ top: foot.down, down: foot.down, selected: null });

    // The trend, the page's last tile, in sight at the foot: pressed at its corner, where a press selects the tile.
    const trend = builder.locator('[data-snap-grid-tile="a-trend"]');
    const box = (await trend.boundingBox())!;
    await page.mouse.click(box.x + 8, box.y + 8);
    await expect(trend).toHaveAttribute("data-selected", "");
    expect(await steady(page, stand), "a tile selected, the page measured again").toEqual({ ...foot, selected: "a-trend" });

    await redraw(builder.locator('[data-snap-grid-tile="a-orders"]'));
    expect(await steady(page, stand), "what a tile draws changed, the page measured again").toEqual({ ...foot, selected: "a-trend" });
});

test("S5: a page in a host that scrolls, scrolled to the page's foot — what a tile draws changing, and the host stays where it was scrolled to @desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    const entry = await openEntry(page, "e3/studio/studio/studioOrderStatusPage");
    await giveRoom(entry, 1000, 300, { scrolls: true });
    const stand = () => entry.evaluate((root) => {
        const host = root.querySelector<HTMLElement>("[data-room]")!;
        return { top: Math.round(host.scrollTop), down: host.scrollHeight - host.clientHeight };
    });
    await steady(page, stand);
    await entry.evaluate((root) => {
        const host = root.querySelector<HTMLElement>("[data-room]")!;
        host.scrollTop = host.scrollHeight;
    });
    const foot = await steady(page, stand);
    expect(foot.down, "the host scrolls down").toBeGreaterThan(0);
    expect(foot.top, "scrolled to the page's foot").toBe(foot.down);

    await redraw(entry.locator("[data-snap-grid-cell]").first());
    expect(await steady(page, stand), "what a tile draws changed, the page measured again").toEqual(foot);
});
