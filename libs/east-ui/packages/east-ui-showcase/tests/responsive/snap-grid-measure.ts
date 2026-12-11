/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * What the specs of a page laid out to its screen (#1962, #1968) measure: an
 * example's page given a room of its own, or the builder's canvas given a
 * width, and each tile's visible box against the page's area.
 *
 * The layout reads its room from the page's root (`[data-snap-grid]`) or the
 * builder's canvas (`[data-snap-grid-canvas]`), each its client box. The
 * showcase's example box gives no definite height, so a spec gives the page a
 * room itself: the box the page is drawn in, sized and laid out as a column the
 * page fills (a host's own page does as much). The page's area is the room's
 * whole cells (L3): on a page its body's content box, in the builder the page's
 * box (`[data-snap-grid-rows]`). A tile's box, as the specification speaks of
 * it, is its visible size plus the gap, half a cell each side of it.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { settled } from "./settle";

/** The grid's cell, in px (L3). */
export const CELL = 20;
/** The gap between tiles, in px: one cell, half of it each side of a tile (L3). */
export const GAP = 20;

/** A box, in px. */
export interface Box {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
}

/** A tile's visible box, keyed. */
export interface TileBox extends Box {
    readonly key: string;
}

/** A page as measured: its room, its area in the room, each tile's visible box against the area, and what overflows. */
export interface PageGeometry {
    /** The room the page lays itself out in: its root's client box. */
    readonly room: { readonly w: number; readonly h: number };
    /** The page's area, against the root's top-left: its corner where the body's content starts, its size the room's whole cells (L3). */
    readonly area: Box;
    /** Each tile's visible box, against the area's top-left, in reading order. */
    readonly tiles: readonly TileBox[];
    /** Whether the page is drawn as one column (`data-stacked`). */
    readonly stacked: boolean;
    /** The width of the body's content box: in one column, the page's width. */
    readonly content: number;
    /** The root's and its room-giving host's scroll and client sizes. */
    readonly scroll: { readonly root: Overflow; readonly host: Overflow };
}

/** An element's scroll and client sizes. */
export interface Overflow {
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly scrollHeight: number;
    readonly clientHeight: number;
}

/** A tenth of a px: what a box is read to. */
export const tenth = (n: number): number => Math.round(n * 10) / 10;

/**
 * Opens an example of the showcase in a theme and returns its entry, its page or canvas drawn and at rest.
 *
 * @param page - The page
 * @param hash - The example's hash: `e3/studio/studio/<name>` or `layout/snap-grid/<name>`
 * @param theme - The theme
 * @returns The example's entry
 */
export async function openEntry(page: Page, hash: string, theme: "light" | "dark" = "light"): Promise<Locator> {
    await page.goto(`/?theme=${theme}#${hash}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${hash}"]`) });
    await entry.scrollIntoViewIfNeeded();
    await expect(entry.locator("[data-snap-grid-tile], [data-snap-grid-cell]").first()).toBeVisible({ timeout: 45_000 });
    await settled(page);
    return entry;
}

/**
 * Gives an example's page a room: the box its page is drawn in — a Studio page's (the parent of
 * `[data-studio-layout]`), or a bare SnapGrid's (the parent of `[data-snap-grid]`) — sized and laid out as a column
 * the page fills.
 *
 * With `exact`, the box is sized so the page's own room — its root's client box — is `w` × `h`; without it, the box
 * itself is `w` × `h` and the page's room is what the box's padding leaves it.
 *
 * @param entry - The example's entry
 * @param w - The room's width, in px
 * @param h - The room's height, in px; `undefined` for none, the box taking its content's height (L9)
 * @param options - `exact`: the page's own room is `w` × `h`; `scrolls`: the box scrolls what overflows it, as an app's main area does
 */
export async function giveRoom(entry: Locator, w: number, h: number | undefined, options: { exact?: boolean; scrolls?: boolean } = {}): Promise<void> {
    await entry.evaluate((root, { w, h, exact, scrolls }) => {
        const page = root.querySelector("[data-studio-layout]") ?? root.querySelector("[data-snap-grid]")!;
        const grid = root.querySelector<HTMLElement>("[data-snap-grid]")!;
        const host = page.parentElement!;
        host.setAttribute("data-room", "");
        const size = (hw: number, hh: number | null) => Object.assign(host.style, {
            display: "flex", flexDirection: "column", width: `${hw}px`, height: hh === null ? "auto" : `${hh}px`, maxWidth: "none", minWidth: "0",
            flex: "none", overflow: scrolls ? "auto" : "visible",
        });
        size(w, h);
        if (!exact) return;
        // The page's room read as the layout reads it: its body let go.
        const body = grid.querySelector<HTMLElement>("[data-snap-grid-body]")!;
        const display = body.style.display;
        body.style.display = "none";
        const dw = w - grid.clientWidth, dh = h === null ? 0 : h - grid.clientHeight;
        body.style.display = display;
        size(w + dw, h === null ? null : h + dh);
    }, { w, h: h ?? null, exact: options.exact === true, scrolls: options.scrolls === true });
}

/** Reads a page's geometry once. */
export function readPage(entry: Locator): Promise<PageGeometry> {
    return entry.evaluate((root) => {
        const t = (n: number) => Math.round(n * 10) / 10;
        const grid = root.querySelector<HTMLElement>("[data-snap-grid]")!;
        const body = root.querySelector<HTMLElement>("[data-snap-grid-body]")!;
        const host = root.querySelector<HTMLElement>("[data-room]") ?? grid.parentElement!;
        const g = grid.getBoundingClientRect();
        const b = body.getBoundingClientRect();
        const cs = getComputedStyle(body);
        // The area's corner is where the body's content starts; its size is the room's whole cells, less half a gap
        // each side (L3) — the body itself stretches past it.
        const ax = b.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
        const ay = b.top + parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
        const aw = Math.floor(Math.max(0, grid.clientWidth - 20) / 20) * 20;
        const ah = Math.floor(Math.max(0, grid.clientHeight - 20) / 20) * 20;
        const over = (el: HTMLElement) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight });
        return {
            room: { w: grid.clientWidth, h: grid.clientHeight },
            area: { x: t(ax - g.left), y: t(ay - g.top), w: t(aw), h: t(ah) },
            tiles: [...body.querySelectorAll<HTMLElement>("[data-snap-grid-cell]")].map((el) => {
                const r = el.getBoundingClientRect();
                return { key: el.getAttribute("data-snap-grid-cell")!, x: t(r.left - ax), y: t(r.top - ay), w: t(r.width), h: t(r.height) };
            }),
            stacked: body.hasAttribute("data-stacked"),
            content: t(b.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth)),
            scroll: { root: over(grid), host: over(host) },
        };
    });
}

/**
 * Reads something until three reads in a row agree, 300 ms apart: every tile's content answered and drawn, and
 * the layout measured again for it.
 *
 * @param page - The page
 * @param read - The read
 * @returns The last read
 */
export async function steady<T>(page: Page, read: () => Promise<T>): Promise<T> {
    let last = "";
    let same = 0;
    let value: T | undefined;
    for (let i = 0; i < 80; i++) {
        await settled(page);
        value = await read();
        const s = JSON.stringify(value);
        same = s === last ? same + 1 : 0;
        last = s;
        if (same >= 2) return value;
        await page.waitForTimeout(300);
    }
    throw new Error("the page never held still");
}

/** The builder's canvas as measured: its room, the page's box (the area), each tile's visible box against it, the drawn grid and the readout. */
export interface CanvasGeometry {
    /** The canvas's client width: the room's width. */
    readonly room: number;
    /** The page's box against the canvas's top-left. */
    readonly area: Box;
    /** Each tile's visible box, against the page's box, in reading order. */
    readonly tiles: readonly TileBox[];
    /** The drawn grid's lines (`[data-snap-grid-bands]`): their first line's offset from the page's box, and their period; `null` while none is drawn. */
    readonly lines: { readonly x: number; readonly y: number; readonly period: number } | null;
    /** Whether the page is one column. */
    readonly stacked: boolean;
    /** The page's box's content box — inside its padding, which one column draws — against the page's box: its left and its width. */
    readonly content: { readonly x: number; readonly w: number };
    /** The readout's words. */
    readonly readout: string | null;
    /** The canvas's scroll and client widths, and its viewport's. */
    readonly scroll: { readonly canvas: Overflow; readonly viewport: Overflow };
}

/** Reads the builder's canvas once. */
export function readCanvas(scope: Locator): Promise<CanvasGeometry> {
    return scope.evaluate((root) => {
        const t = (n: number) => Math.round(n * 10) / 10;
        const canvas = root.querySelector<HTMLElement>("[data-snap-grid-canvas]")!;
        const rows = root.querySelector<HTMLElement>("[data-snap-grid-rows]")!;
        const bands = root.querySelector<HTMLElement>("[data-snap-grid-bands]");
        const c = canvas.getBoundingClientRect();
        const r = rows.getBoundingClientRect();
        const over = (el: HTMLElement) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight });
        let lines: { x: number; y: number; period: number } | null = null;
        if (bands !== null) {
            // The grid is drawn as 1 px lines at the start of each tile of the background, which starts at the bands' box.
            const bb = bands.getBoundingClientRect();
            const cs = getComputedStyle(bands);
            const pos = cs.backgroundPosition.split(",")[0]!.trim().split(/\s+/).map((v) => parseFloat(v) || 0);
            lines = { x: t(bb.left - r.left + pos[0]!), y: t(bb.top - r.top + (pos[1] ?? 0)), period: parseFloat(cs.backgroundSize.split(",")[0]!) };
        }
        return {
            room: canvas.clientWidth,
            area: { x: t(r.left - c.left), y: t(r.top - c.top), w: t(r.width), h: t(r.height) },
            tiles: [...rows.querySelectorAll<HTMLElement>("[data-snap-grid-tile]")].map((el) => {
                const b = el.getBoundingClientRect();
                return { key: el.getAttribute("data-snap-grid-tile")!, x: t(b.left - r.left), y: t(b.top - r.top), w: t(b.width), h: t(b.height) };
            }),
            lines,
            stacked: rows.hasAttribute("data-stacked"),
            content: (() => {
                const cs = getComputedStyle(rows);
                const left = parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
                return { x: t(left), w: t(r.width - left - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight)) };
            })(),
            readout: root.querySelector("[data-snap-grid-readout]")?.textContent ?? null,
            scroll: { canvas: over(canvas), viewport: over(canvas.parentElement!) },
        };
    });
}

/**
 * Opens a Studio builder example, the builder widened so its toolbar folds nothing and its canvas is not held under
 * its design width by its column (as `studio-builder.spec.ts`'s `openBuilder` widens it).
 *
 * @param page - The page
 * @param name - The example's name in Studio's catalog
 * @param width - The builder's width, in px
 * @param theme - The theme
 * @returns The example's entry and its builder
 */
export async function openBuilder(page: Page, name: string, width = 2200, theme: "light" | "dark" = "light"): Promise<{ entry: Locator; builder: Locator }> {
    // A viewport wide enough to show the widened builder beside the showcase's own column: its canvas in sight, where a pointer reaches it.
    await page.setViewportSize({ width: width + 600, height: 1100 });
    const entry = await openEntry(page, `e3/studio/studio/${name}`, theme);
    const builder = entry.locator("[data-studio-builder]").first();
    await builder.evaluate((root, width) => { (root as HTMLElement).style.width = `${width}px`; }, width);
    await settled(page);
    await builder.locator("[data-snap-grid-canvas]").scrollIntoViewIfNeeded();
    return { entry, builder };
}

/**
 * Gives the canvas a room of `w` px: its client width, past what its design width holds it to.
 *
 * @param scope - The builder, or anything holding one canvas
 * @param w - The canvas's client width, in px
 */
export async function canvasRoom(scope: Locator, w: number): Promise<void> {
    await scope.evaluate((root, w) => {
        const canvas = root.querySelector<HTMLElement>("[data-snap-grid-canvas]")!;
        const border = canvas.offsetWidth - canvas.clientWidth;
        canvas.style.maxWidth = "none";
        canvas.style.width = `${w + border}px`;
    }, w);
}

/**
 * Picks a design width from the toolbar's widths.
 *
 * @param builder - The builder
 * @param label - The width's label: Desktop, Tablet or Mobile
 */
export async function designWidth(builder: Locator, label: string): Promise<void> {
    await builder.locator("[data-snap-grid-widths]").getByRole("button", { name: label }).first().click();
}

/**
 * Selects a tile on the canvas by a click near its top-left corner.
 *
 * @param page - The page
 * @param builder - The builder
 * @param key - The tile's key
 */
export async function selectTile(page: Page, builder: Locator, key: string): Promise<void> {
    const tile = builder.locator(`[data-snap-grid-tile="${key}"]`);
    await settled(page);
    // Playwright's own click: it waits for the tile to stand still, and names what would take the click in its place.
    await tile.click({ position: { x: 12, y: 12 } });
    await expect(tile).toHaveAttribute("data-selected", "");
}

/**
 * Sets the selected tile's width or height in the inspector's Layout tab: its kind, and for a fixed size its px.
 *
 * @param page - The page
 * @param builder - The builder
 * @param axis - The size
 * @param kind - Share, Fixed or Content, as the strip names them
 * @param px - A fixed size's px, typed and committed with Enter
 */
export async function setSize(page: Page, builder: Locator, axis: "width" | "height", kind: "Share" | "Fixed" | "Content", px?: number): Promise<void> {
    const pane = builder.locator("[data-frame-slot='end']");
    const tab = pane.getByRole("tab", { name: "Layout" });
    if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
    const layout = pane.locator("[data-inspector='layout']");
    await expect(layout).toBeVisible();
    const seg = layout.locator(`[data-seg-strip="${axis}-kind"] [data-seg="${kind.toLowerCase()}"]`);
    if (await seg.getAttribute("data-state") !== "on") await seg.click();
    await settled(page);
    if (px !== undefined) {
        const field = layout.locator(`input[data-inspector-amount="${axis}"]`);
        await field.click();
        await field.fill(String(px));
        await field.press("Enter");
        await settled(page);
    }
}

/**
 * Whether `v` is a whole number of cells, to half a px.
 *
 * @param v - The px
 * @returns Whether it is
 */
export const onCells = (v: number): boolean => Math.abs(v / CELL - Math.round(v / CELL)) * CELL <= 0.5;

/** The three tiles of `across[ fixed(320), share, fixed(1100) ]`, by their keys. */
export interface FixedWidths {
    /** The chart 320 px wide. */
    readonly fixed320: string;
    /** The chart between, a share. */
    readonly share: string;
    /** The list 1100 px wide. */
    readonly fixed1100: string;
}

/**
 * Makes `studioContent`'s revenue row `across[ fixed(320), share, fixed(1100) ]` in the builder, as an author does:
 * the revenue chart duplicated (its copy lands to its right, the two halving its share), the chart made 320 px wide
 * and the regions list 1100 px wide in the inspector's Layout tab. The share is a chart, as Reference 1's table 2 has
 * it: least 200 px wide.
 *
 * @param page - The page
 * @param builder - The `studioContent` builder
 * @returns The three tiles' keys
 */
export async function buildFixedWidths(page: Page, builder: Locator): Promise<FixedWidths> {
    const keys = () => builder.locator("[data-snap-grid-tile]").evaluateAll((els) => els.map((el) => el.getAttribute("data-snap-grid-tile")!));
    const before = await keys();
    await selectTile(page, builder, "s-revenue");
    await builder.locator('[data-snap-grid-tile="s-revenue"] [data-snap-grid-duplicate]').click();
    await expect.poll(async () => (await keys()).length).toBe(before.length + 1);
    await settled(page);
    const copy = (await keys()).find((key) => !before.includes(key))!;
    await selectTile(page, builder, "s-revenue");
    await setSize(page, builder, "width", "Fixed", 320);
    await selectTile(page, builder, "s-top");
    await setSize(page, builder, "width", "Fixed", 1100);
    await selectTile(page, builder, copy);
    await setSize(page, builder, "width", "Share");
    // Nothing selected: the canvas at rest.
    await page.keyboard.press("Escape");
    await settled(page);
    return { fixed320: "s-revenue", share: copy, fixed1100: "s-top" };
}
