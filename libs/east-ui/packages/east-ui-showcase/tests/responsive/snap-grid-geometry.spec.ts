/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The SnapGrid's geometry, measured in a real browser (#989, #1962): rows of
 * tiles nested in the page's column, each a share of its group's width, the
 * gap one 20 px cell (L3); a row its content's height as tall as its tallest
 * tile, and a tile a share of 100 high as tall as its row (L2); the tile
 * frame; and the wireframe, laid out at a desktop's room and drawn at its
 * box's width. The page lays itself out to its own box's width (L5), so each
 * width is set on the grid's root. Every measurement is polled until it holds,
 * on a page at rest; no screenshot is read.
 *
 * The editing canvas (#990, #1962), on the builder example: the 20 px grid
 * drawn behind the page, the end zone under the page's box and the stage a
 * drag resting on it draws — its words led by Font Awesome's caret, centred on
 * their line (#1263) — and the canvas under a design width and a zoom, where a
 * width drag is read in the canvas's unzoomed px: pointer gestures a real
 * browser lays out, where the DOM tests fake the layout.
 *
 * Every edge on a grid line at each device width, one column under 480 px,
 * fixed widths on a narrower screen and the handles landing on the grid are
 * `snap-grid-layout.spec.ts`'s (#1968).
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test snap-grid-geometry --project desktop`.
 */

import { test, expect, type Locator, type Page } from "playwright/test";
import { settled } from "./settle";

/** A cell's box, relative to the grid. */
interface CellBox { x: number; y: number; w: number; h: number }

/** The page example's KPI tiles, in the order its placements hold them. */
const KPIS = ["revenue", "orders", "avg-ticket", "fill-rate"];
/** The grid's cell, and its gap: one cell (L3). */
const GAP = 20;

/** Open a SnapGrid example's page and return its first grid, at rest. */
async function openGrid(page: Page, name: string): Promise<Locator> {
    await page.goto(`/?theme=light#layout/snap-grid/${name}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#layout/snap-grid/${name}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const grid = entry.locator("[data-snap-grid]").first();
    await expect(grid).toBeVisible({ timeout: 20_000 });
    await settled(page);
    return grid;
}

/** Every cell's box, relative to the grid's body, by key, rounded to a tenth of a pixel. */
function boxes(grid: Locator): Promise<Record<string, CellBox>> {
    return grid.evaluate((root) => {
        const body = root.querySelector("[data-snap-grid-body]")!.getBoundingClientRect();
        const round = (n: number) => Math.round(n * 10) / 10;
        return Object.fromEntries([...root.querySelectorAll("[data-snap-grid-cell]")].map((el) => {
            const b = el.getBoundingClientRect();
            return [el.getAttribute("data-snap-grid-cell")!, { x: round(b.left - body.left), y: round(b.top - body.top), w: round(b.width), h: round(b.height) }];
        }));
    });
}

/** Give the grid the width a screen that wide gives it: it lays itself out to its own box's width (L5). */
function widthTo(grid: Locator, px: number): Promise<void> {
    return grid.evaluate((root, w) => { const el = root as HTMLElement; el.style.width = `${w}px`; el.style.maxWidth = `${w}px`; }, px);
}

/** Set one cell's attribute, or remove it with `null`. */
function setCell(grid: Locator, key: string, attr: [string, string | null]): Promise<void> {
    return grid.evaluate((root, { key, attr }) => {
        const el = root.querySelector(`[data-snap-grid-cell="${key}"]`) as HTMLElement;
        const [name, v] = attr;
        if (v === null) el.removeAttribute(name); else el.setAttribute(name, v);
    }, { key, attr });
}

/** A difference of rounded boxes, rounded again — subtraction leaves float noise. */
const tenth = (n: number) => Math.round(n * 10) / 10;
const near = (a: number, b: number, by = 0.5) => Math.abs(a - b) <= by;

test.describe("SnapGrid geometry (#989, #1962)", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "measured once, at the desktop width; the grid's width is set per case");

    test("at 1440px and 960px the page: four KPI tiles a quarter of their row each, the revenue trend twice the breakdown's width beside it, the accounts the page's width — 20px between tiles and rows (L2, L3, L5)", async ({ page }) => {
        const grid = await openGrid(page, "snapGridPage");
        for (const width of [1440, 960]) {
            await widthTo(grid, width);
            await expect.poll(async () => {
                const b = await boxes(grid);
                const trend = b["revenue-trend"]!, bars = b["breakdown"]!, accounts = b["accounts"]!;
                const kpis = KPIS.map((k) => b[k]!);
                // Each tile's box is its visible box and a gap, half of it each side (L3): the row's boxes fill the page's area.
                const area = kpis.reduce((sum, c) => sum + c.w + GAP, 0);
                return {
                    kpiLine: new Set(kpis.map((c) => c.y)).size,
                    kpiGaps: kpis.slice(1).every((c, i) => near(c.x - (kpis[i]!.x + kpis[i]!.w), GAP)),
                    // A share ends on a grid line (L4): a quarter, to a cell.
                    kpiQuarters: kpis.every((c) => near(c.w + GAP, area / 4, GAP)),
                    chartsGap: tenth(trend.y - (kpis[0]!.y + Math.max(...kpis.map((c) => c.h)))),
                    sameRow: trend.y === bars.y,
                    barsBeside: near(bars.x, trend.x + trend.w + GAP),
                    twice: near(trend.w + GAP, (2 / 3) * area, GAP) && near(bars.w + GAP, area / 3, GAP),
                    chartsFill: near(trend.w + bars.w + 2 * GAP, area),
                    accountsGap: tenth(accounts.y - (trend.y + trend.h)),
                    accountsFull: near(accounts.w + GAP, area),
                };
            }, `${width}px`).toEqual({
                kpiLine: 1, kpiGaps: true, kpiQuarters: true,
                chartsGap: GAP, sameRow: true, barsBeside: true, twice: true, chartsFill: true,
                accountsGap: GAP, accountsFull: true,
            });
        }
    });

    test("a row its content's height is as tall as its tallest tile: the trend 220px, and the breakdown, a share of 100 high, as tall as the row; the KPI tiles each as tall as the tallest (L2)", async ({ page }) => {
        const grid = await openGrid(page, "snapGridPage");
        await widthTo(grid, 1440);
        await expect.poll(() => grid.evaluate((root) => {
            const h = (sel: string) => Math.round(root.querySelector(sel)!.getBoundingClientRect().height * 10) / 10;
            return {
                trend: h('[data-snap-grid-cell="revenue-trend"]'),
                bars: h('[data-snap-grid-cell="breakdown"]'),
                kpis: [...new Set(["revenue", "orders", "avg-ticket", "fill-rate"].map((k) => h(`[data-snap-grid-cell="${k}"]`)))].length,
            };
        })).toEqual({ trend: 220, bars: 220, kpis: 1 });
    });

    test("a framed tile is paper with a 1px strong rule, a 10px radius and its content clipped — no header strip; a bare tile draws nothing, nor does the SnapGrid", async ({ page }) => {
        const grid = await openGrid(page, "snapGridPage");
        const frame = () => grid.evaluate((root) => {
            const el = root.querySelector('[data-snap-grid-cell="accounts"]')!;
            const s = getComputedStyle(el);
            const own = getComputedStyle(root);
            return {
                border: `${s.borderTopWidth} ${s.borderTopStyle}`, radius: s.borderTopLeftRadius, overflow: s.overflow,
                paper: s.backgroundColor !== "rgba(0, 0, 0, 0)", children: el.children.length,
                gridBorder: own.borderTopWidth,
            };
        });
        await expect.poll(frame).toEqual({ border: "1px solid", radius: "10px", overflow: "hidden", paper: true, children: 1, gridBorder: "0px" });
        await setCell(grid, "accounts", ["data-frame", null]);
        await expect.poll(() => grid.evaluate((root) => {
            const s = getComputedStyle(root.querySelector('[data-snap-grid-cell="accounts"]')!);
            return { border: s.borderTopWidth, background: s.backgroundColor };
        })).toEqual({ border: "0px", background: "rgba(0, 0, 0, 0)" });
    });

    test("a wireframe draws each tile as an outline at its size and leaves its content out: laid out at a desktop's room, 16, 56 and 28 of its height, and drawn at its box's width (#1962)", async ({ page }) => {
        const grid = await openGrid(page, "snapGridWireframe");
        await expect.poll(() => grid.evaluate((root) => {
            const width = root.clientWidth;
            // Laid out in a room 1440 wide and 0.625 of it high, drawn at the box's width: a cell is 20 px by that scale.
            const scale = width / 1440;
            const gap = 20 * scale;
            const at = (key: string) => root.querySelector(`[data-snap-grid-cell="${key}"]`)!.getBoundingClientRect();
            const kpis = ["revenue", "orders", "avg-ticket", "fill-rate"].map(at);
            const trend = at("revenue-trend"), bars = at("breakdown"), accounts = at("accounts");
            const near = (a: number, b: number, by: number) => Math.abs(a - b) <= by;
            const height = 900 * scale;
            return {
                kpiLine: new Set(kpis.map((c) => Math.round(c.top * 10))).size,
                kpiQuarters: kpis.every((c) => near(c.width + gap, width / 4, gap)),
                // Each share ends on a grid line (L4): two thirds and a third of the row, to a cell.
                twice: near(trend.width + gap, (2 / 3) * width, gap) && near(bars.width + gap, width / 3, gap),
                accountsFull: near(accounts.width + gap, width, 1),
                heights: [
                    near(kpis[0]!.height + gap, 0.16 * height, gap),
                    near(trend.height + gap, 0.56 * height, gap),
                    near(accounts.height + gap, 0.28 * height, gap),
                ],
            };
        })).toEqual({ kpiLine: 1, kpiQuarters: true, twice: true, accountsFull: true, heights: [true, true, true] });
        await expect.poll(() => grid.evaluate((root) => {
            const cells = [...root.querySelectorAll("[data-snap-grid-cell]")];
            const s = getComputedStyle(cells[0]!);
            return { border: `${s.borderTopWidth} ${s.borderTopStyle}`, radius: s.borderTopLeftRadius, empty: cells.every((c) => c.children.length === 0) };
        })).toEqual({ border: "1px solid", radius: "2px", empty: true });
    });

    test("a wireframe of no cells is the blank page: a 12px band over the body, each dashed, the body filling its host", async ({ page }) => {
        await openGrid(page, "snapGridWireframe");
        const entry = page.locator("[data-index]", { has: page.locator('a[href="#layout/snap-grid/snapGridWireframe"]') });
        const blank = entry.locator("[data-snap-grid]").nth(3);
        await expect.poll(() => blank.evaluate((root) => {
            const host = root.parentElement!;
            const inner = host.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(host).paddingBottom);
            const band = root.querySelector('[data-snap-grid-blank="band"]')!;
            const body = root.querySelector('[data-snap-grid-blank="body"]')!;
            const b = band.getBoundingClientRect(), d = body.getBoundingClientRect();
            return {
                band: [Math.round(b.height), getComputedStyle(band).borderTopStyle],
                body: getComputedStyle(body).borderTopStyle,
                gap: Math.round(d.top - b.bottom),
                fills: Math.abs(d.bottom - inner) < 0.5,
                cells: root.querySelectorAll("[data-snap-grid-cell]").length,
            };
        })).toEqual({ band: [12, "dashed"], body: "dashed", gap: 5, fills: true, cells: 0 });
    });
});

/** Open the builder example and return its canvas's editor, at rest. */
async function openEditor(page: Page): Promise<Locator> {
    await page.goto("/?theme=light#layout/snap-grid/snapGridEditor");
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator('a[href="#layout/snap-grid/snapGridEditor"]') });
    await entry.scrollIntoViewIfNeeded();
    const editor = entry.locator("[data-snap-grid-editor]").first();
    await expect(editor).toBeVisible({ timeout: 20_000 });
    await settled(page);
    return editor;
}

/** An element's box, in client px. */
function boxOf(el: Locator): Promise<{ x: number; y: number; w: number; h: number }> {
    return el.evaluate((node) => {
        const b = node.getBoundingClientRect();
        return { x: b.left, y: b.top, w: b.width, h: b.height };
    });
}

test.describe("SnapGrid editing canvas (#990, #1962)", () => {
    // Keyed on the device, not the width: the viewport below is this block's own —
    // tall enough that the builder's frame (#995) holds the end zone clear of
    // the window's edge, where a resting drag would scroll the page.
    test.skip(({ isMobile }) => isMobile, "the builder is a desktop surface, measured with a mouse");
    test.use({ viewport: { width: 1600, height: 1200 } });

    test("guides: the 20px grid drawn behind the page's box, a cell to a line both ways (L3)", async ({ page }) => {
        const editor = await openEditor(page);
        await expect.poll(() => editor.evaluate((root) => {
            const bands = root.querySelector<HTMLElement>("[data-snap-grid-bands]");
            const rows = root.querySelector("[data-snap-grid-rows]")!.getBoundingClientRect();
            if (bands === null) return null;
            const b = bands.getBoundingClientRect();
            const s = getComputedStyle(bands);
            return {
                size: s.backgroundSize,
                lines: (s.backgroundImage.match(/linear-gradient/g) ?? []).length,
                behind: s.pointerEvents === "none",
                coversPage: b.left <= rows.left + 0.5 && b.top <= rows.top + 0.5 && b.right >= rows.right - 0.5 && b.bottom >= rows.bottom - 0.5,
            };
        })).toEqual({ size: "20px 20px, 20px 20px", lines: 2, behind: true, coversPage: true });
    });

    test("the end zone: 64px, dashed, a 10px radius, 12px under the page's box; resting a tile on it makes it the target, and the tile takes a row of its own at the page's foot (L11)", async ({ page }) => {
        const editor = await openEditor(page);
        const zone = editor.locator("[data-snap-grid-end]");
        const box = zone.locator(":scope > *").first();
        const words = () => zone.evaluate((z) => [...z.querySelectorAll("span")].filter((s) => getComputedStyle(s).display !== "none").map((s) => s.textContent));
        await expect.poll(() => box.evaluate((el) => {
            const s = getComputedStyle(el);
            return { h: el.getBoundingClientRect().height, border: `${s.borderTopWidth} ${s.borderTopStyle}`, radius: s.borderTopLeftRadius };
        })).toEqual({ h: 64, border: "1px dashed", radius: "10px" });
        await expect.poll(async () => {
            const pageBox = await boxOf(editor.locator("[data-snap-grid-rows]"));
            const b = await boxOf(box);
            return tenth(b.y - (pageBox.y + pageBox.h));
        }).toBe(12);
        await expect.poll(words).toEqual(["Drag from the library · new row"]);
        const rest = await box.evaluate((el) => getComputedStyle(el).backgroundColor);
        // Pick the breakdown up by its body and rest it on the end zone.
        const tile = await boxOf(editor.locator('[data-snap-grid-tile="region"]'));
        const target = await boxOf(box);
        await page.mouse.move(tile.x + tile.w / 2, tile.y + tile.h / 2);
        await page.mouse.down();
        await page.mouse.move(tile.x + tile.w / 2 + 20, tile.y + tile.h / 2 + 20, { steps: 4 });
        await page.mouse.move(target.x + target.w / 2, target.y + target.h / 2, { steps: 8 });
        await expect.poll(words).toEqual(["Drop component here · snaps to a new row"]);
        // The words lead with Font Awesome's caret, never a written ▾, centred on their line (#1263).
        await expect.poll(() => zone.evaluate((z) => [...z.querySelectorAll("span")].filter((s) => getComputedStyle(s).display !== "none").map((s) => {
            const caret = s.querySelector('svg[data-prefix="fas"][data-icon="caret-down"]');
            if (caret === null) return null;
            const c = caret.getBoundingClientRect(), line = s.getBoundingClientRect();
            return { first: s.firstElementChild === caret, centred: Math.abs((c.top + c.bottom) / 2 - (line.top + line.bottom) / 2) <= 1 };
        }))).toEqual([{ first: true, centred: true }]);
        // The zone takes the target's fill through its transition, which moves on only at a frame: read before the next,
        // as a CI run's was, the fill was still the one at rest. Read once the transition has run.
        await box.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished.then(() => undefined, () => undefined))));
        expect(await box.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(rest);
        await page.mouse.up();
        // The breakdown stands at the page's foot, under the board and the page's width, the trend alone in its place.
        await expect.poll(() => editor.evaluate((root) => {
            const at = (key: string) => root.querySelector(`[data-snap-grid-tile="${key}"]`)!.getBoundingClientRect();
            const kpi = at("kpi"), trend = at("trend"), board = at("board"), region = at("region");
            const near = (a: number, b: number) => Math.abs(a - b) <= 0.5;
            return {
                order: [kpi.top < trend.top, trend.top < board.top, board.top < region.top],
                regionFull: near(region.left, board.left) && near(region.width, board.width),
                trendFull: near(trend.left, board.left) && near(trend.width, board.width),
            };
        })).toEqual({ order: [true, true, true], regionFull: true, trendFull: true });
        await expect.poll(words).toEqual(["Drag from the library · new row"]);
    });

    test("under a design width and a zoom the canvas draws at the width times the zoom, scrolls in its host, and a width drag is read in the canvas's own px", async ({ page }) => {
        const editor = await openEditor(page);
        const canvas = editor.locator("[data-snap-grid-canvas]");
        await canvas.evaluate((el) => { (el as HTMLElement).style.width = "1440px"; (el as HTMLElement).style.setProperty("zoom", "0.5"); });
        await expect.poll(async () => tenth((await boxOf(canvas)).w)).toBe(720);
        await expect.poll(() => editor.evaluate((root) => {
            const viewport = root.querySelector("[data-snap-grid-canvas]")!.parentElement!;
            return viewport.scrollWidth > viewport.clientWidth;
        })).toBe(true);
        const handle = editor.locator('[data-snap-grid-tile="trend"] [data-handle="span"]');
        await handle.scrollIntoViewIfNeeded();
        const row = await boxOf(editor.locator('[data-snap-grid-rows] [data-snap-grid-group="charts"]'));
        const h = await boxOf(handle);
        // Half the zoomed row: the trend's box to its middle, its visible edge half a zoomed gap inside it.
        const half = row.x + row.w / 2 - (GAP * 0.5) / 2;
        await page.mouse.move(h.x + h.w / 2, h.y + h.h / 2);
        await page.mouse.down();
        await page.mouse.move(half, h.y + h.h / 2, { steps: 6 });
        await page.mouse.up();
        await expect.poll(() => editor.locator('[data-snap-grid-tile="trend"]').getAttribute("aria-label")).toMatch(/^Revenue trend, 50% wide,/);
    });
});
