/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Where a drop's mark draws on the editing canvas (#1962, L11), measured in a
 * real browser on the builder example: a card from the palette held, its
 * pointer still down, beside the selected tile on each of its four sides, at
 * each of the page's four edges and on the page's empty room under its last
 * tile. Each hold draws one mark — a tile's line at its edge, the line across
 * a node, the line across the page's top or foot, or the root's line at the
 * page's side — and the mark stands over everything in the page: what the
 * browser finds at its "+" badge's middle, and at three points along its line,
 * is the mark, never a tile, nor the selected tile's outline, handles, badge or
 * bar. A page that holds a tile draws no end zone; an empty page draws one.
 *
 * A mark takes no pointer (`pointer-events: none`), so the browser's own hit
 * test passes through it: while a mark is read, a style the spec adds lets it
 * take one, and what stands over it in the page is what the hit test finds.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test snap-grid-drop-marks --project desktop`.
 */

import { test, expect, type Locator, type Page } from "playwright/test";
import { settled } from "./settle";

/** A box, in client px. */
interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** The page's edge band, in px: a drop within it of the page's box is at the page's edge (L11). */
const EDGE_BAND = 28;

/** The marks: a tile's or a group's line at its edge, and the page's lines across it — at its top, at its foot, across a node. */
type Which = "insertBefore" | "insertAfter" | "edgeBefore" | "edgeAfter" | "stackLine";

/** The mark a hold draws: which line, and whose — a tile's by its key, a group's, or the page's. */
interface Mark { readonly which: Which; readonly owner: string }

/** What a mark's hit tests found: at its badge's middle, and at three points along its line — `mark` where the mark was found. */
interface MarkHits { readonly badge: string; readonly line: readonly string[] }

/** Open the builder example and return its canvas's editor, at rest, its trend selected. */
async function openEditor(page: Page): Promise<Locator> {
    await page.goto("/?theme=light#layout/snap-grid/snapGridEditor");
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator('a[href="#layout/snap-grid/snapGridEditor"]') });
    await entry.scrollIntoViewIfNeeded();
    const editor = entry.locator("[data-snap-grid-editor]").first();
    await expect(editor).toBeVisible({ timeout: 20_000 });
    await settled(page);
    await expect(editor.locator('[data-snap-grid-tile="trend"]')).toHaveAttribute("data-selected", "");
    return editor;
}

/** An element's box, in client px. */
function boxOf(el: Locator): Promise<Box> {
    return el.evaluate((node) => {
        const b = node.getBoundingClientRect();
        return { x: b.left, y: b.top, w: b.width, h: b.height };
    });
}

/** Pick the palette's Orders card up and hold it at a client point, the pointer still down. */
async function hold(page: Page, editor: Locator, x: number, y: number): Promise<void> {
    const card = await boxOf(editor.locator('[data-library-item="orders"]'));
    await page.mouse.move(card.x + card.w / 2, card.y + card.h / 2);
    await page.mouse.down();
    await page.mouse.move(card.x + card.w / 2 + 20, card.y + card.h / 2 + 20, { steps: 4 });
    await page.mouse.move(x, y, { steps: 8 });
}

/** The marks drawn: which each is, and whose. */
function marksDrawn(editor: Locator): Promise<Mark[]> {
    return editor.evaluate((root) => {
        const lines = [...root.querySelectorAll<HTMLElement>("[data-snap-grid-insert-line], [data-snap-grid-gap-line]")]
            .filter((el) => getComputedStyle(el).display !== "none");
        return lines.map((line) => {
            const parent = line.parentElement!;
            const insert = line.hasAttribute("data-snap-grid-insert-line");
            const kin = [...parent.children].filter((el) => el.hasAttribute(insert ? "data-snap-grid-insert-line" : "data-snap-grid-gap-line"));
            const at = kin.indexOf(line);
            const which = (insert ? ["insertBefore", "insertAfter"] : ["edgeBefore", "edgeAfter", "stackLine"])[at] ?? "?";
            const owner = parent.hasAttribute("data-snap-grid-tile") ? `tile:${parent.getAttribute("data-snap-grid-tile")}`
                : parent.hasAttribute("data-snap-grid-group") ? "group" : parent.hasAttribute("data-snap-grid-rows") ? "page" : "?";
            return { which: which as Mark["which"], owner };
        });
    });
}

/**
 * Hit-tests the one mark drawn: at its badge's middle, and at three points along its line, off the badge — each
 * `mark` where what the browser finds there is the mark or inside it, else what it found. The mark takes a pointer
 * while it is read (`data-probe-marks`), and none again after.
 */
function hitMark(editor: Locator): Promise<MarkHits> {
    return editor.evaluate((root) => {
        const line = [...root.querySelectorAll<HTMLElement>("[data-snap-grid-insert-line], [data-snap-grid-gap-line]")]
            .find((el) => getComputedStyle(el).display !== "none")!;
        const badge = line.children[1] as HTMLElement;
        const describe = (el: Element | null): string => {
            if (el === null) return "nothing";
            const marks = [...el.attributes].filter((a) => a.name.startsWith("data-")).map((a) => (a.value === "" ? a.name : `${a.name}=${a.value}`));
            return `${el.tagName.toLowerCase()}[${marks.join(" ")}]`;
        };
        document.documentElement.setAttribute("data-probe-marks", "");
        try {
            const at = (x: number, y: number, mark: Element): string => {
                const hit = document.elementFromPoint(x, y);
                return hit !== null && (hit === mark || mark.contains(hit)) ? "mark" : describe(hit);
            };
            const b = badge.getBoundingClientRect();
            const l = line.getBoundingClientRect();
            // Along its length — down a line at an edge, across a line across — on its middle: two points on its first
            // rule, one on its last, each clear of the badge at its middle.
            const down = line.hasAttribute("data-snap-grid-insert-line");
            const along = [0.1, 0.3, 0.9].map((f) => (down
                ? { x: l.left + l.width / 2, y: l.top + l.height * f }
                : { x: l.left + l.width * f, y: l.top + l.height / 2 }));
            return {
                badge: at(b.left + b.width / 2, b.top + b.height / 2, badge),
                line: along.map((p) => at(p.x, p.y, line)),
            };
        } finally {
            document.documentElement.removeAttribute("data-probe-marks");
        }
    });
}

/** Where each hold rests — a client point from the page's box, the selected trend's and the board's — and the mark it draws. */
const HOLDS: readonly { name: string; at: (page: Box, trend: Box, board: Box) => { x: number; y: number }; mark: Mark }[] = [
    // Over the trend, nearest its left side, clear of the page's edge band.
    { name: "left of the selected tile", at: (_p, t) => ({ x: t.x + 40, y: t.y + t.h / 2 }), mark: { which: "insertBefore", owner: "tile:trend" } },
    // Nearest its right side: the line stands in the gap, against the breakdown beside it.
    { name: "right of the selected tile", at: (_p, t) => ({ x: t.x + t.w - 40, y: t.y + t.h / 2 }), mark: { which: "insertAfter", owner: "tile:trend" } },
    // Nearest its top: the line across it, in the gap over it, against the KPI rail and the selected tile's badge and bar.
    { name: "above the selected tile", at: (_p, t) => ({ x: t.x + t.w / 2, y: t.y + 8 }), mark: { which: "stackLine", owner: "page" } },
    { name: "below the selected tile", at: (_p, t) => ({ x: t.x + t.w / 2, y: t.y + t.h - 8 }), mark: { which: "stackLine", owner: "page" } },
    { name: "the page's top edge", at: (p) => ({ x: p.x + p.w / 2, y: p.y + 6 }), mark: { which: "edgeBefore", owner: "page" } },
    { name: "the page's foot", at: (p) => ({ x: p.x + p.w / 2, y: p.y + p.h - 6 }), mark: { which: "edgeAfter", owner: "page" } },
    // Beside the page: the root's line at its side, the board against it.
    { name: "the page's left edge", at: (p, _t, b) => ({ x: p.x + 6, y: b.y + b.h / 2 }), mark: { which: "insertBefore", owner: "group" } },
    { name: "the page's right edge", at: (p, _t, b) => ({ x: p.x + p.w - 6, y: b.y + b.h / 2 }), mark: { which: "insertAfter", owner: "group" } },
    // Under the board, the page's last node, clear of the foot's edge band: below the board (rule 4).
    { name: "the page's empty room", at: (p, _t, b) => ({ x: p.x + p.w / 2, y: (b.y + b.h + p.y + p.h - EDGE_BAND) / 2 }), mark: { which: "stackLine", owner: "page" } },
];

test.describe("SnapGrid editing canvas: a drop's mark (#1962)", () => {
    // Keyed on the device, not the width: the viewport below is this block's own, the canvas's foot in the window.
    test.skip(({ isMobile }) => isMobile, "the builder is a desktop surface, measured with a mouse");
    test.use({ viewport: { width: 1600, height: 1200 } });

    test("L11: a drop's mark stands over everything in the page — beside the selected tile on each side, at each of the page's edges and on its empty room, its badge and its line over every tile and over the selected tile's outline, handles, badge and bar; a page that holds a tile draws no end zone", async ({ page }) => {
        const editor = await openEditor(page);
        const tiles = editor.locator("[data-snap-grid-tile]");
        const count = await tiles.count();
        // While a mark is read, it and its parts take a pointer.
        await page.addStyleTag({ content: "html[data-probe-marks] [data-snap-grid-insert-line], html[data-probe-marks] [data-snap-grid-insert-line] *, html[data-probe-marks] [data-snap-grid-gap-line], html[data-probe-marks] [data-snap-grid-gap-line] * { pointer-events: auto !important; }" });
        await expect(editor.locator("[data-snap-grid-end]")).toHaveCount(0);
        // The frame given a height, as a host gives its builder one: the page fills the canvas's room, and has room under
        // its last tile. The example's frame takes its content's height, which leaves it none (L9).
        await editor.evaluate((el) => { (el as HTMLElement).style.height = "960px"; });
        await editor.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await settled(page);
        const frame = await boxOf(editor);
        // The frame in the window, where the browser hit-tests it.
        expect(frame.y, "the frame's top in the window").toBeGreaterThanOrEqual(0);
        expect(frame.y + frame.h, "the frame's foot in the window").toBeLessThanOrEqual(1200);
        const pageBox = await boxOf(editor.locator("[data-snap-grid-rows]"));
        const trend = await boxOf(editor.locator('[data-snap-grid-tile="trend"]'));
        const board = await boxOf(editor.locator('[data-snap-grid-tile="board"]'));
        // The page's empty room: under the board, clear of the foot's edge band.
        expect(pageBox.y + pageBox.h - EDGE_BAND - (board.y + board.h), "the page has room under its last tile").toBeGreaterThanOrEqual(20);
        for (const { name, at, mark } of HOLDS) {
            await expect(editor.locator('[data-snap-grid-tile="trend"]'), name).toHaveAttribute("data-selected", "");
            const point = at(pageBox, trend, board);
            await hold(page, editor, point.x, point.y);
            await expect.poll(() => marksDrawn(editor), { message: `${name}: one mark` }).toEqual([mark]);
            expect(await hitMark(editor), `${name}: the mark over everything in the page`).toEqual({ badge: "mark", line: ["mark", "mark", "mark"] });
            await expect(editor.locator("[data-snap-grid-end]"), name).toHaveCount(0);
            // Let go of the drag, landing nothing.
            await page.keyboard.press("Escape");
            await page.mouse.up();
            await expect.poll(() => marksDrawn(editor), { message: `${name}: let go` }).toEqual([]);
            await expect(tiles).toHaveCount(count);
        }
    });

    test("L11: an empty page draws the end zone", async ({ page }) => {
        const editor = await openEditor(page);
        await expect(editor.locator("[data-snap-grid-end]")).toHaveCount(0);
        // Every tile removed from the keyboard; the trend, selected, first: Delete removes the selected tile wherever the focus is.
        for (const key of ["trend", "kpi", "region", "board"]) {
            await editor.locator(`[data-snap-grid-tile="${key}"]`).focus();
            await page.keyboard.press("Delete");
        }
        await expect(editor.locator("[data-snap-grid-tile]")).toHaveCount(0);
        await expect(editor.locator("[data-snap-grid-end]")).toHaveCount(1);
    });
});
