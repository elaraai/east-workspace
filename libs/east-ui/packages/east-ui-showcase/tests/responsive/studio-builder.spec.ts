/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The Studio's builder, measured in a real browser (#1000): one 44px toolbar
 * across its frame, over the palette's 264px pane under its 44px tab row, the
 * canvas column — whose selection bar is 44px — and the inspector's 320px
 * pane; each pane collapses to a 44px rail and the column takes the room (B1,
 * B13, B15). The palette's cards sit 6px apart, each with a 30px icon tile
 * (B3). The toolbar folds by one ladder — the grid chip first, then the width
 * readout, then the widths to their icons, then the zoom into the View chip as
 * the widths hide, then Save as template, Preview and Publish into the ⋯ chip
 * (#1229), the status, the history item last — so whatever a narrower frame
 * folds is the ladder's first steps (B8). Preview opens in-place inside the
 * same light BuilderFrame (44px toolbar across the frame, page panel filling
 * the full height below with no bottom rail); Publish… opens an anchored
 * SliceEditPopover from the toolbar (or a full-frame FramePhoneView on phone)
 * without leaving the canvas or preview (E1, E3). The page sits 24 / 28px in:
 * on Desktop the panel's own width, unscaled, as the published page and the
 * canvas lay it out; on Tablet and Mobile the device's width — laid out at it
 * and scaled down to a narrower panel (ruled 23 November 2026) — every chart
 * its tile's width; Desktop and Tablet laying the page out at its shares
 * (#1962), Mobile one column of its placements in reading order at 390px
 * (E2, L8).
 * The canvas's Mobile does as the preview's: the canvas 390px wide, every tile
 * the page's width in reading order, no grid drawn, and a selected tile with no
 * handles (B14, L8). The design widths' icons and the preview's devices' stand at
 * their segments' middles on whole pixels, as an icon button's do (I1, I2).
 * The builder is set to the Studio's width, 1440px, and measured on the page
 * it opens at rest. Its builder frame (#1125 F3): on a desktop the palette
 * and the inspector are pinned, main between them; on a phone each rests on
 * its rail, and opened it floats over main from its edge, main where it was,
 * under the scrim — leaving a 48px strip of the scrim beside it, which a tap
 * closes. Every measurement is polled until it holds, on a page at rest. The
 * preview's bar stands its words on whole pixels (#1638, `box-words.ts`).
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test studio-builder --project desktop`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { expectWholeBoxWords } from "./box-words";
import { test } from "./kept-page";
import { iconRows, offCentre } from "./segment-rows";
import { settled } from "./settle";
import { frameAt, type Box } from "./builder-frame";

/**
 * Open the builder example and return the builder, at rest: as wide as the
 * Studio's (1440px), or, with `null`, as wide as the page lays it out.
 */
async function openBuilder(page: Page, width: number | null = 1440): Promise<Locator> {
    await page.goto("/?theme=light#e3/studio/studio/studioBuilder");
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator('a[href="#e3/studio/studio/studioBuilder"]') });
    await entry.scrollIntoViewIfNeeded();
    const builder = entry.locator("[data-studio-builder]").first();
    await expect(builder.locator("[data-snap-grid-tile]").first()).toBeVisible({ timeout: 20_000 });
    if (width !== null) await builder.evaluate((root, w) => { (root as HTMLElement).style.width = `${w}px`; }, width);
    await settled(page);
    return builder;
}

/** A difference of boxes' edges, to a tenth of a pixel — subtraction leaves float noise. */
const tenth = (n: number) => Math.round(n * 10) / 10;

/** The grid's cell, and its gap: one cell (L3). */
const CELL = 20;

/**
 * Whether a tile's box is twice another's, as near as the grid lets it be. A box is its tile's visible width and the
 * gap, and the line between two shares stands on the nearest grid line (L4), half a cell at most from where the shares
 * put it: the wide box is that much off its two thirds and the narrow one as much off its third the other way, a cell
 * and a half between the one and twice the other. The page frame is drawn at `zoom`, where a cell is that part of
 * 20px; the widths are read to the pixel, which leaves a pixel and a half more.
 */
const twiceWide = (wide: number, narrow: number, zoom: number) =>
    Math.abs((wide + CELL * zoom) - 2 * (narrow + CELL * zoom)) <= 1.5 * CELL * zoom + 1.5;

/** A box's place within another, to a tenth of a pixel. */
const within = (box: Box, frame: Box): Box => ({ x: tenth(box.x - frame.x), y: tenth(box.y - frame.y), w: box.w, h: box.h });

/** Open the builder's publish preview from its toolbar, the builder `width` wide (the Studio's 1440px), and return it. */
async function openPreview(page: Page, width = 1440): Promise<Locator> {
    const builder = await openBuilder(page, width);
    await builder.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = builder.locator("[data-studio-publish]");
    await expect(preview.locator("[data-snap-grid-cell]").first()).toBeVisible({ timeout: 20_000 });
    await settled(page);
    return preview;
}

/** A part's rounded box within the builder. */
function box(builder: Locator, selector: string): Promise<{ w: number; h: number }> {
    return builder.evaluate((root, sel) => {
        const b = root.querySelector(sel)!.getBoundingClientRect();
        return { w: Math.round(b.width), h: Math.round(b.height) };
    }, selector);
}

/**
 * Where the page sits in the preview's panel, and its placements — each box relative to the page frame, to the pixel.
 * Its column is the room inside the panel: its paddings and its scrollbar's room aside, which it keeps whether it
 * scrolls or not, since the page's width on Desktop, and its scale on a device wider than the panel, follow that room.
 */
function measure(preview: Locator) {
    return preview.evaluate((root) => {
        const main = root.querySelector("[data-publish-main]")!;
        const room = root.querySelector("[data-publish-room]")!.getBoundingClientRect();
        const pageFrame = root.querySelector("[data-publish-frame]")!;
        const f = pageFrame.getBoundingClientRect();
        const style = getComputedStyle(main);
        const cells = [...pageFrame.querySelectorAll("[data-snap-grid-cell]")].map((cell) => {
            const b = cell.getBoundingClientRect();
            return { key: cell.getAttribute("data-snap-grid-cell"), x: Math.round(b.left - f.left), y: Math.round(b.top - f.top), w: Math.round(b.width) };
        });
        return {
            padding: [Number.parseFloat(style.paddingTop), Number.parseFloat(style.paddingLeft)],
            column: Math.round(room.width),
            frame: Math.round(f.width),
            centred: Math.abs((f.left - room.left) - (room.right - f.right)) <= 1,
            cells,
        };
    });
}

test.describe("Studio builder (#1000)", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "measured once, at the desktop width");

    test("B1, B13: a 44px toolbar over the palette's 264px pane, under its 44px tab row, and the canvas column, whose selection bar is 44px; collapsed, the palette is a 44px rail and the column takes the room", async ({ page }) => {
        const builder = await openBuilder(page);
        await expect.poll(async () => ({
            toolbar: (await box(builder, "[data-frame-slot=toolbar]")).h,
            pane: (await box(builder, "[data-frame-slot='start']")).w,
            tabs: (await box(builder, "[data-frame-slot='start'] [data-surface=shell] > :first-child")).h,
            bar: (await box(builder, "[data-snap-grid-selection]")).h,
        })).toEqual({ toolbar: 44, pane: 264, tabs: 44, bar: 44 });
        const before = (await box(builder, "[data-snap-grid-main]")).w;

        await builder.getByRole("button", { name: "Collapse Components" }).click();
        await expect.poll(async () => (await box(builder, "[data-frame-slot='start']")).w).toBe(44);
        await expect.poll(async () => (await box(builder, "[data-snap-grid-main]")).w).toBe(before + 220);
    });

    test("B15: the inspector's pane is 320px after the canvas column, as the spec's builder draws it; collapsed, it is a 44px rail and the column takes the room", async ({ page }) => {
        const builder = await openBuilder(page);
        await expect.poll(async () => (await box(builder, "[data-frame-slot='end']")).w).toBe(320);
        const before = (await box(builder, "[data-snap-grid-main]")).w;

        await builder.getByRole("button", { name: "Collapse Inspector" }).click();
        await expect.poll(async () => (await box(builder, "[data-frame-slot='end']")).w).toBe(44);
        await expect.poll(async () => (await box(builder, "[data-snap-grid-main]")).w).toBe(before + 276);
    });

    test("B3: the palette's cards sit 6px apart, each with a 30px icon tile", async ({ page }) => {
        const builder = await openBuilder(page);
        await expect.poll(() => builder.evaluate((root) => {
            // The developers' first two cards, under the visuals an operator configures (#1672, BLD-1): the KPI rail, then the
            // breakdown bars.
            const every = [...root.querySelectorAll("[data-library^='studio.components'] [data-clickable]")];
            const first = every.findIndex((card) => card.querySelector("svg[data-icon='gauge-high']") !== null);
            const cards = every.slice(first, first + 2).map((card) => card.getBoundingClientRect());
            const tile = root.querySelector("[data-library^='studio.components'] svg[data-icon='gauge-high']")!
                .parentElement!.getBoundingClientRect();
            return {
                gap: cards.length < 2 ? -1 : Math.round(cards[1]!.top - cards[0]!.bottom),
                tile: [Math.round(tile.width), Math.round(tile.height)],
            };
        })).toEqual({ gap: 6, tile: [30, 30] });
    });

    test("B8: the toolbar folds by one ladder — the grid chip, the width readout, the widths, the zoom into the View chip as the widths hide, Save as template, Preview and Publish into the ⋯ chip, the status, the history item — and a narrower frame folds its first steps", async ({ page }) => {
        const builder = await openBuilder(page);
        const editor = builder.locator("[data-snap-grid-editor]");
        const toolbar = editor.locator("[data-frame-slot=toolbar] [data-toolbar]");
        await expect.poll(() => toolbar.getAttribute("data-toolbar-ladder"))
            .toBe("grid>1 readout>1 widths>1 zoom>1 widths>2 save-template>1 preview>1 publish>1 more>1 status>1 history>1");
        // At the mock's 1440px frame nothing folds.
        await expect.poll(() => toolbar.getAttribute("data-toolbar-folds")).toBe("0");
        // Each item by its first step: a chip's bundle folds together, so what has folded is still a run of these from the start.
        const ladder = ["grid", "readout", "widths", "zoom", "save-template", "preview", "publish", "more", "status", "history"];
        for (const width of [1000, 900, 800, 700, 600]) {
            await editor.evaluate((root, w) => { (root as HTMLElement).style.width = `${w}px`; }, width);
            await settled(page);
            const folded = await toolbar.evaluate((row) => (row.getAttribute("data-toolbar-state") ?? "").split(";")
                .map((s) => s.split("=")).filter(([, f]) => !f!.startsWith("0/")).map(([k]) => k));
            // What folds is always the ladder's first steps — the state lists
            // the items in the row's order, so they are put in the ladder's.
            folded.sort((a, b) => ladder.indexOf(a) - ladder.indexOf(b));
            expect(folded, `at ${width}px`).toEqual(ladder.slice(0, folded.length));
        }
    });

    test("E1, E3: Preview opens in-place in a 44px light BuilderFrame toolbar over the full-height page panel; Publish… opens one anchored SliceEditPopover fitting inside the frame", async ({ page }) => {
        const preview = await openPreview(page);
        /** The toolbar and page panel against the preview frame: widths, edges, zero bottom rail, zero overflow. */
        const read = () => preview.evaluate((root) => {
            const r = root.getBoundingClientRect();
            const bar = root.querySelector("[data-frame-slot=toolbar]")!.getBoundingClientRect();
            const main = root.querySelector("[data-publish-main]")!.getBoundingClientRect();
            return {
                bar: [Math.round(bar.height), Math.round(bar.width)],
                main: [Math.round(main.width), Math.abs(main.left - r.left) <= 0.5, Math.round(r.bottom - main.bottom)],
                fits: root.scrollWidth <= root.clientWidth,
            };
        });
        await expect.poll(read).toEqual({
            bar: [44, 1440], main: [1440, true, 0], fits: true,
        });
        // Publish… opens one anchored popover with the change list and publish button, fitting inside the frame.
        await preview.locator("[data-studio-open-publish]").click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await expect(dialog.locator("[data-publish-changes] li").first()).toBeVisible();
        await expect(dialog.locator("[data-publish-publish]")).toBeVisible();
        await settled(page);
        expect(await dialog.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return { fitsViewport: box.left >= -1 && box.right <= window.innerWidth + 1 && box.bottom <= window.innerHeight + 1, count: document.querySelectorAll("[data-studio-publish-popover]").length };
        })).toEqual({ fitsViewport: true, count: 1 });
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        // Narrower widths: Preview fills the frame cleanly with no horizontal scroll, and Publish… still fits.
        for (const width of [1000, 760]) {
            await preview.evaluate((root, w) => { (root.closest("[data-studio-builder]") as HTMLElement).style.width = `${w}px`; }, width);
            await settled(page);
            const at = await read();
            expect([at.bar[1], at.main[0], at.main[2], at.fits], `at ${width}px`).toEqual([width, width, 0, true]);
        }
        // Its devices, Exit preview and Publish…, their words on whole pixels (#1638).
        await preview.evaluate((root) => { (root.closest("[data-studio-builder]") as HTMLElement).style.width = "1440px"; });
        await settled(page);
        await expectWholeBoxWords(preview.locator("[data-frame-slot=toolbar]"), "the preview's toolbar");
    });

    test("E2: Desktop — the page 24 / 28px into its panel, the panel's own width, unscaled, in a panel narrower than 1440px and in a wider one, at its declared spans", async ({ page }) => {
        const preview = await openPreview(page);
        /** The page frame's zoom: 1, unscaled. */
        const zoomOf = () => preview.evaluate((root) => Number(getComputedStyle(root.querySelector<HTMLElement>("[data-publish-frame]")!).zoom) || 1);
        // The builder 1440px wide: its panel's room is narrower, and the page is laid out at that room, unscaled.
        await expect.poll(async () => {
            const at = await measure(preview);
            const row2 = at.cells.filter((c) => c.key === "a-orders" || c.key === "a-bars");
            const zoom = await zoomOf();
            return {
                padding: at.padding, narrow: at.column < 1440, frameIsColumn: at.frame === at.column, zoom,
                // The orders' two thirds beside the bars' third, on one line: twice its box, as near as the grid lets it be.
                row2: row2.map((c) => c.key), oneLine: new Set(row2.map((c) => c.y)).size === 1, twice: twiceWide(row2[0]!.w, row2[1]!.w, zoom),
            };
        }).toEqual({ padding: [24, 28], narrow: true, frameIsColumn: true, zoom: 1, row2: ["a-orders", "a-bars"], oneLine: true, twice: true });
        // Wider than 1440px: Desktop takes the full panel width unscaled (no left/right margin).
        await preview.evaluate((root) => { (root.closest("[data-studio-builder]") as HTMLElement).style.width = "1800px"; });
        await settled(page);
        await expect.poll(async () => {
            const at = await measure(preview);
            return { wide: at.column > 1440, frameIsColumn: at.frame === at.column, zoom: await zoomOf() };
        }).toEqual({ wide: true, frameIsColumn: true, zoom: 1 });
    });

    test("E2: Tablet — the page 1024px, centred in its wider panel, still at its declared spans", async ({ page }) => {
        const preview = await openPreview(page);
        await preview.locator('[data-publish-device="tablet"]').click();
        await expect.poll(async () => {
            const at = await measure(preview);
            const row2 = at.cells.filter((c) => c.key === "a-orders" || c.key === "a-bars");
            return { frame: at.frame, centred: at.centred, oneLine: new Set(row2.map((c) => c.y)).size === 1 };
        }).toEqual({ frame: 1024, centred: true, oneLine: true });
    });

    test("E2: Mobile — the page 390px wide, centred in its panel, one column: every placement the page's width, in reading order (L8)", async ({ page }) => {
        const preview = await openPreview(page);
        await preview.locator('[data-publish-device="mobile"]').click();
        await expect.poll(async () => {
            const at = await measure(preview);
            const ys = at.cells.map((c) => c.y);
            return {
                frame: at.frame, centred: at.centred,
                keys: at.cells.map((c) => c.key),
                // Each tile's box is the page's width, its visible box half a 20px gap inside it on each side (L3).
                full: at.cells.every((c) => c.x === 10 && c.w === 370),
                stacked: ys.every((y, i) => i === 0 || y > ys[i - 1]!),
            };
        }).toEqual({ frame: 390, centred: true, keys: ["a-kpi", "a-orders", "a-bars", "a-trend"], full: true, stacked: true });
    });

    test("E2: Desktop and Tablet in a panel narrower than they are — Desktop laid out at the panel's own width, unscaled, as the canvas lays it out; Tablet laid out at its 1024px and scaled down to the panel: each at its declared spans, every chart its tile's width", async ({ page }) => {
        // The builder 900px wide: its panel's room is narrower than a tablet's 1024px, and there the page lays out at
        // its shares, the orders beside the bars, as the canvas draws them there (#1962).
        const preview = await openPreview(page, 900);
        /** The page frame as laid out — its own width and its zoom — its second row's tiles, and each chart against its tile. */
        const read = async () => {
            const at = await measure(preview);
            const row2 = at.cells.filter((c) => c.key === "a-orders" || c.key === "a-bars");
            const laid = await preview.evaluate((root) => {
                const frame = root.querySelector<HTMLElement>("[data-publish-frame]")!;
                // Each chart against its tile: drawn at the width it is laid out at, never measured at its scaled width
                // and scaled again.
                const charts = [...frame.querySelectorAll<SVGElement>("[data-snap-grid-cell] svg[data-chart-plot]")].map((svg) => {
                    const cell = svg.closest("[data-snap-grid-cell]")!.getBoundingClientRect();
                    return svg.getBoundingClientRect().width / cell.width;
                });
                return { width: Number.parseFloat(getComputedStyle(frame).width), zoom: Number(getComputedStyle(frame).zoom) || 1, charts };
            });
            return {
                column: at.column, laidOut: laid.width, zoom: laid.zoom, frameIsColumn: Math.abs(at.frame - at.column) <= 1,
                // The orders' box twice the bars', as near as the grid of the frame as drawn lets it be.
                oneLine: new Set(row2.map((c) => c.y)).size === 1, twice: twiceWide(row2[0]!.w, row2[1]!.w, laid.zoom),
                chartsFill: laid.charts.length > 0 && laid.charts.every((share) => share > 0.8),
            };
        };
        // Desktop: the panel's own width, unscaled.
        await preview.locator('[data-publish-device="desktop"]').click();
        await settled(page);
        await expect.poll(async () => {
            const { column, laidOut, ...at } = await read();
            return { ...at, narrow: column < 1024, laidOutAtPanel: Math.abs(laidOut - column) <= 1 };
        }, { message: "desktop" }).toEqual({ narrow: true, laidOutAtPanel: true, zoom: 1, frameIsColumn: true, oneLine: true, twice: true, chartsFill: true });
        // Tablet: laid out at 1024px, scaled down to the panel.
        await preview.locator('[data-publish-device="tablet"]').click();
        await settled(page);
        await expect.poll(async () => {
            const { column, zoom, ...at } = await read();
            return { ...at, scaledToPanel: Math.abs(zoom * 1024 - column) <= 1 };
        }, { message: "tablet" }).toEqual({ laidOut: 1024, scaledToPanel: true, frameIsColumn: true, oneLine: true, twice: true, chartsFill: true });
    });

    test("B14: the canvas's Mobile lays the page out as the preview's does — 390px wide, every tile the page's width, in reading order, no grid drawn (L8); a tile selected there wears no handles; Desktop puts it back on its shares", async ({ page }) => {
        const builder = await openBuilder(page);
        const widths = builder.locator("[data-snap-grid-widths]");
        /** The canvas's width, its grid drawn, and its tiles: their keys, whether each is the page's width, and whether each stands under the one before. */
        const laidOut = () => builder.evaluate((root) => {
            const canvas = root.querySelector("[data-snap-grid-canvas]")!;
            const rows = root.querySelector("[data-snap-grid-rows]")!.getBoundingClientRect();
            const tiles = [...root.querySelectorAll("[data-snap-grid-tile]")];
            const boxes = tiles.map((t) => t.getBoundingClientRect());
            return {
                canvas: Math.round(canvas.getBoundingClientRect().width),
                grid: canvas.querySelector("[data-snap-grid-bands]") !== null,
                keys: tiles.map((t) => t.getAttribute("data-snap-grid-tile")),
                // Each tile's box is the page's width, its visible box half a 20px gap inside it on each side (L3).
                full: boxes.every((b) => Math.abs(b.left - rows.left - 10) < 0.5 && Math.abs(b.width + 20 - rows.width) < 0.5),
                stacked: boxes.every((b, i) => i === 0 || b.top >= boxes[i - 1]!.bottom),
            };
        });
        await widths.getByRole("button", { name: "Mobile" }).click();
        await settled(page);
        await expect.poll(laidOut).toEqual({ canvas: 390, grid: false, keys: ["a-kpi", "a-orders", "a-bars", "a-trend"], full: true, stacked: true });
        await builder.locator('[data-snap-grid-tile="a-orders"]').click();
        await settled(page);
        await expect(builder.locator('[data-snap-grid-tile="a-orders"] [data-snap-grid-tile-bar]')).toBeVisible();
        await expect(builder.locator("[data-snap-grid-tile] [data-handle]")).toHaveCount(0);
        await widths.getByRole("button", { name: "Desktop" }).click();
        await settled(page);
        await expect.poll(async () => {
            const at = await laidOut();
            return { canvas: at.canvas > 390, grid: at.grid, full: at.full, stacked: at.stacked };
        }).toEqual({ canvas: true, grid: true, full: false, stacked: false });
    });

    test("I1: the design widths, Desktop · Tablet · Mobile, in the toolbar's row: each icon at its segment's middle on whole pixels — a 10px glyph, 8 rows either side", async ({ page }) => {
        const builder = await openBuilder(page, 1600);
        const widths = builder.locator("[data-snap-grid-widths]").first();
        await expect(widths).toBeVisible();
        const rows = await iconRows(widths, "button");
        expect(rows.map((row) => row.label.trim()), "every width, each with its icon").toEqual(["Desktop", "Tablet", "Mobile"]);
        expect(offCentre(rows)).toEqual([]);
        expect(rows.map((row) => [row.glyph, row.above])).toEqual([[10, 8], [10, 8], [10, 8]]);
    });

    test("I2: the preview's devices: each icon at its segment's middle on whole pixels — a 10px glyph in its 26px, 8 rows either side", async ({ page }) => {
        const preview = await openPreview(page);
        const devices = preview.locator("[data-publish-devices]").first();
        await expect(devices).toBeVisible();
        const rows = await iconRows(devices, "[data-publish-device]");
        expect(rows.length).toBe(3);
        expect(offCentre(rows)).toEqual([]);
        expect(rows.map((row) => [row.glyph, row.above])).toEqual([[10, 8], [10, 8], [10, 8]]);
    });
});

test.describe("Studio builder — its builder frame on a desktop (#1125 F3)", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "measured at the desktop width");

    test("the palette and the inspector are pinned: main starts where the open palette ends, and the inspector where main ends; no scrim", async ({ page }) => {
        const builder = await openBuilder(page);
        await expect.poll(async () => {
            const at = await frameAt(builder);
            const start = at.start!, end = at.end!;
            return {
                modes: [start.mode, end.mode], collapsed: [start.collapsed, end.collapsed],
                mainFromPalette: tenth(at.main.x - (start.slot.x + start.slot.w)),
                inspectorFromMain: tenth(end.slot.x - (at.main.x + at.main.w)),
                // Each pane in its slot, in the flow.
                inSlots: [within(start.sheet, start.slot), within(end.sheet, end.slot)],
                scrim: at.scrim,
            };
        }).toEqual({
            modes: ["pinned", "pinned"], collapsed: [false, false],
            mainFromPalette: 0, inspectorFromMain: 0,
            inSlots: [{ x: 0, y: 0, w: 264, h: expect.any(Number) }, { x: 0, y: 0, w: 320, h: expect.any(Number) }],
            scrim: null,
        });
    });
});

test.describe("Studio on a phone (`Studio Mobile Spec.md`)", () => {
    test.skip(({ isMobile }) => !isMobile, "measured on the phone");

    /** The builder in its phone's frame, at rest. */
    async function openPhone(page: Page): Promise<{ builder: Locator; frame: Locator }> {
        // Wide enough for the example's own 390: a phone's frame is the frame's width, not the screen's.
        await page.setViewportSize({ width: 470, height: 1000 });
        await page.goto("/?theme=light#e3/studio/studio/studioBuilderMobile");
        await page.waitForSelector("header", { timeout: 20_000 });
        const entry = page.locator("[data-index]", { has: page.locator('a[href="#e3/studio/studio/studioBuilderMobile"]') });
        await entry.scrollIntoViewIfNeeded();
        const builder = entry.locator("[data-studio-builder]").first();
        const frame = builder.locator("[data-builder-frame][data-phone]");
        await expect(frame.locator("[data-snap-grid-tile]").first()).toBeVisible({ timeout: 20_000 });
        await settled(page);
        return { builder, frame };
    }
    /** What no popover may be, on this phone. */
    const nothingFloats = (page: Page) => expect(page.locator('[data-scope="popover"][data-part="content"][data-state="open"], [data-scope="menu"][data-part="content"][data-state="open"]:not([data-frame-layer-content])')).toHaveCount(0);

    test("the first row by width (ST1–ST3), the canvas's one column and captions (ST8–ST10, L8), no grid, no drag, no zoom (D1, D3); select, the bar, the width stepper by 5 as one undo step (ST12–ST16, L17)", async ({ page }) => {
        const { builder, frame } = await openPhone(page);
        expect(await frame.evaluate((root) => {
            const bar = root.querySelector("[data-studio-phone-bar]")!.getBoundingClientRect();
            const box = root.querySelector("[data-studio-preview] > span")!.getBoundingClientRect();
            const target = root.querySelector("[data-studio-preview]")!.getBoundingClientRect();
            const publish = root.querySelector("[data-studio-open-publish] > span")!.getBoundingClientRect();
            return {
                bar: bar.height, box: box.height, target: target.height, fromEdge: Math.round(root.getBoundingClientRect().right - publish.right), template: root.querySelector("[data-studio-save-template]") !== null,
                grid: root.querySelector("[data-snap-grid-ruler], [data-snap-grid-bands], [data-snap-grid-zoom], [data-snap-grid-widths], [data-draggable]") === null,
                caption: Math.round(root.querySelector("[data-tile-caption]")!.getBoundingClientRect().height),
            };
        })).toEqual({ bar: 44, box: 32, target: 44, fromEdge: 12, template: true, grid: true, caption: 24 });
        // Below 372 Save as template is ⋯'s, whose view it goes straight to: nothing floats (ST3, ST27, ST28).
        await builder.evaluate((root) => { (root as HTMLElement).style.width = "324px"; });
        await settled(page);
        await expect(frame.locator("[data-studio-save-template]")).toHaveCount(0);
        const more = frame.locator("[data-studio-more]");
        await more.click(); await settled(page);
        await expect(frame.locator('[data-frame-slot="overlay"]').getByRole("textbox", { name: "Template name" })).toBeVisible();
        await nothingFloats(page);
        await page.keyboard.press("Escape"); await settled(page);
        await builder.evaluate((root) => { (root as HTMLElement).style.width = ""; });
        await settled(page);

        // A tap selects: the bar under the page, the tile in sight above it; every control 44.
        const tile = frame.locator("[data-snap-grid-tile]").nth(1);
        await tile.click(); await settled(page);
        const bar = frame.locator("[data-snap-grid-tile-bar]");
        // Its group's name, then its own; its sizes in words.
        await expect(bar).toContainText("Row · Orders by week");
        await expect(frame.locator("[data-tile-consequence]")).toHaveText("67% wide · 240 px high");
        // A share under 100 steps wider: its row's other share gives way (L17).
        await expect(frame.locator("[data-span-plus]")).toBeEnabled();
        expect(await frame.evaluate((root) => {
            const inSight = root.querySelector("[data-selected]")!.getBoundingClientRect();
            const main = root.querySelector("[data-snap-grid-phone-scroll]")!.getBoundingClientRect();
            return { inSight: inSight.top >= main.top - 1 && inSight.bottom <= main.bottom + 1, targets: [...root.querySelectorAll("[data-snap-grid-tile-bar] button")].every((b) => b.getBoundingClientRect().height >= 42) };
        })).toEqual({ inSight: true, targets: true });
        // Two steps of 5: one Undo; the value marked dirty.
        await frame.locator("[data-span-minus]").click();
        await frame.locator("[data-span-minus]").click();
        await expect(frame.locator("[data-span-value]")).toHaveText("57%");
        await expect(frame.locator("[data-span-value]")).toHaveAttribute("data-dirty", "");
        await expect(frame.locator("[data-tile-consequence]")).toHaveText("57% wide · 240 px high");
        await frame.locator('[data-frame-slot="sessionRow"]').getByRole("button", { name: "Undo" }).click();
        await expect(frame.locator("[data-span-value]")).toHaveText("67%");
        // Again taps it off.
        await tile.click();
        await expect(bar).toHaveCount(0);
    });

    test("pick, then place: Move's outline, no slot that leaves the tile where it is, a slot's tap places and selects (ST17–ST20, D4); a card starts it and Inspector's Move too (ST21–ST24); Height's kind and its stepper, nothing floating (ruled, L16)", async ({ page }) => {
        const { frame } = await openPhone(page);
        // A slot before the first tile and after each, in its tile's group: none that leaves the moved tile where it is.
        await frame.locator("[data-snap-grid-tile]").nth(1).click(); await settled(page);
        await frame.locator("[data-span-minus]").click();
        await frame.locator("[data-tile-move]").click(); await settled(page);
        const outline = frame.locator("[data-snap-grid-outline]");
        await expect(outline).toBeVisible();
        await expect(frame.locator("[data-snap-grid-place-bar]")).toContainText("Moving · Orders by week");
        // Right of itself would leave it where it is: no slot names it; the count is what is drawn.
        const slots = await outline.locator("[data-place-slot]").count();
        await expect(frame.locator("[data-place-count]")).toHaveText(`${slots} slots`);
        await expect(outline.locator("[data-place-slot]", { hasText: "Orders by week" })).toHaveCount(0);
        expect(await outline.locator("[data-place-slot]").evaluateAll((all) => all.every((s) => s.getBoundingClientRect().height >= 44))).toBe(true);
        // Right of the breakdown: a sibling in its row, past it.
        await outline.locator('[data-place-slot="right"]', { hasText: "Right of Breakdown bars" }).click(); await settled(page);
        await expect(frame.locator("[data-snap-grid-tile-bar]")).toContainText("Orders by week");
        await expect(outline).toHaveCount(0);
        await frame.locator('[data-frame-slot="sessionRow"]').getByRole("button", { name: "Undo" }).click(); await settled(page);

        // Components: the intro, no grips; a tap closes the view and starts placing; a slot adds it.
        await frame.locator("[data-pane-tab='start']").click(); await settled(page);
        const pane = frame.locator("[data-frame-drawer][data-open]");
        await expect(pane.locator("[data-studio-intro]").first()).toContainText("Tap a component");
        await expect(pane.locator("[data-drag-grip]")).toHaveCount(0);
        expect(await pane.locator("[data-clickable]").evaluateAll((cards) => cards.filter((c) => (c as HTMLElement).offsetHeight > 0).every((c) => c.getBoundingClientRect().height >= 56))).toBe(true);
        // A menu of the pane's: a view over the whole frame, its rows 44, and Esc goes back to the pane, not past it.
        await pane.getByRole("button", { name: "Group by" }).click(); await settled(page);
        await nothingFloats(page);
        const layer = frame.locator('[data-frame-slot="overlay"] [data-frame-layer-content]');
        await expect(layer).toBeVisible();
        // Measured once it has slid in: under a moving transform the browser works a box out in floats, and 44 can read 43.99.
        await layer.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.then(() => undefined, () => undefined))));
        expect(await layer.evaluate((el) => {
            const box = el.getBoundingClientRect(), root = el.closest("[data-builder-frame]")!.getBoundingClientRect();
            return { covers: Math.abs(box.width - root.width) < 1 && Math.abs(box.height - root.height) < 1, rows: [...el.querySelectorAll("[data-part=item]")].every((r) => r.getBoundingClientRect().height >= 44) };
        })).toEqual({ covers: true, rows: true });
        await page.keyboard.press("Escape"); await settled(page);
        await expect(layer).toHaveCount(0);
        await expect(frame.locator("[data-frame-drawer][data-open]")).toBeVisible();
        const before = await frame.locator("[data-snap-grid-tile]").count();
        await pane.locator("[data-clickable]", { hasText: "Visits sparkline" }).click(); await settled(page);
        await expect(frame.locator("[data-frame-drawer][data-open]")).toHaveCount(0);
        await expect(frame.locator("[data-snap-grid-place-bar]")).toContainText("Adding · Visits sparkline");
        await outline.locator("[data-place-slot]").last().click(); await settled(page);
        await expect(frame.locator("[data-snap-grid-tile]")).toHaveCount(before + 1);
        await expect(frame.locator("[data-snap-grid-tile-bar]")).toContainText("Visits sparkline");

        // The Inspector: where it stands, Move starts placing; Height's kind a strip of segments and its amount a stepper,
        // nothing floating.
        await frame.locator("[data-pane-tab='end']").click(); await settled(page);
        const inspector = frame.locator("[data-frame-drawer][data-open]");
        // It opens on what the placement holds (#1672): its layout is its second tab.
        await inspector.getByRole("tab", { name: "Layout" }).click(); await settled(page);
        // Placed after the last tile, on the page itself.
        await expect(inspector.locator("[data-inspector-within]")).toContainText("Page");
        // Fixed keeps the height it stands at (L16); a step is a grid cell.
        await inspector.locator('[data-inspector-kind="height"] [data-seg="fixed"]').click(); await settled(page);
        await nothingFloats(page);
        await expect(inspector.locator('[data-inspector-kind="height"] [data-seg="fixed"]')).toHaveAttribute("aria-pressed", "true");
        const amount = inspector.locator('[data-inspector-amount="height"]');
        await expect(amount).toHaveText(/^\d+ px$/);
        const px = Number.parseInt((await amount.textContent())!, 10);
        await inspector.getByRole("button", { name: "Increase height" }).click(); await settled(page);
        await expect(amount).toHaveText(`${px + 20} px`);
        await inspector.locator("[data-inspector-move]").click(); await settled(page);
        await expect(frame.locator("[data-frame-drawer][data-open]")).toHaveCount(0);
        await expect(frame.locator("[data-snap-grid-place-bar]")).toContainText("Moving");
        await frame.locator("[data-place-cancel]").click();
        await expect(frame.locator("[data-snap-grid-place-bar]")).toHaveCount(0);
    });

    test("in-place preview and Publish… phone view: Mobile first, wireframes by name, full-frame Publish view with nothing floating (ST5, ST30–ST31); a page of none and Save's band (ST34, ST36)", async ({ page }) => {
        const { builder, frame } = await openPhone(page);
        await frame.locator("[data-studio-preview]").click(); await settled(page);
        const preview = builder.locator("[data-publish-phone]");
        await expect(preview.locator('[data-publish-device="mobile"]')).toHaveAttribute("aria-pressed", "true");
        await expect(preview.locator("[data-snap-grid-cell]").first()).toBeVisible();
        await preview.locator('[data-publish-device="desktop"]').click(); await settled(page);
        await expect(preview.locator("[data-publish-wire]")).toContainText("Orders by week");
        // Publish… from inside phone Preview opens the full-frame view, nothing floating.
        await preview.locator("[data-studio-open-publish]").click(); await settled(page);
        const previewPublishView = preview.locator('[data-frame-slot="overlay"] [data-frame-view]');
        await expect(previewPublishView.locator("[data-publish-changes] li").first()).toBeVisible();
        await nothingFloats(page);
        await previewPublishView.locator("[data-frame-view-back]").click(); await settled(page);
        await expect(previewPublishView).toHaveCount(0);
        await preview.locator("[data-publish-exit]").click(); await settled(page);

        // Publish… from the builder's phone bar opens the same full-frame view without leaving the builder.
        await frame.locator("[data-studio-open-publish]").click(); await settled(page);
        const publishView = frame.locator('[data-frame-slot="overlay"] [data-frame-view]');
        await expect(publishView.locator("[data-publish-changes] li").first()).toBeVisible();
        await nothingFloats(page);
        expect(await publishView.evaluate((root) => {
            const publish = root.querySelector("[data-publish-publish]")!.getBoundingClientRect();
            return { publish: Math.round(publish.height), fits: root.scrollWidth <= root.clientWidth };
        })).toEqual({ publish: 44, fits: true });
        await builder.evaluate((root) => { (root as HTMLElement).style.width = "324px"; });
        await settled(page);
        expect(await publishView.evaluate((root) => root.scrollWidth <= root.clientWidth)).toBe(true);
        await builder.evaluate((root) => { (root as HTMLElement).style.width = ""; });
        await publishView.locator("[data-frame-view-back]").click(); await settled(page);
        await expect(publishView).toHaveCount(0);

        // A page of none: every tile removed, a draft; what to do, and Add a component.
        const tiles = frame.locator("[data-snap-grid-tile]");
        for (let left = await tiles.count(); left > 0; left--) {
            await tiles.first().click();
            await frame.locator("[data-tile-remove]").click();
        }
        await expect(frame.locator("[data-snap-grid-empty]")).toContainText("No components on");
        await expect(frame.locator("[data-snap-grid-add]")).toBeVisible();
        await frame.locator('[data-frame-slot="sessionRow"]').getByRole("button", { name: "Discard" }).click();
        await frame.locator("[data-history-discard-confirm]").click(); await settled(page);
        await expect(tiles.first()).toBeVisible();

        // Save's band: a step off a tile's share scales its neighbour's (L17), so two tiles change.
        await tiles.nth(1).click(); await settled(page);
        await frame.locator("[data-span-minus]").click();
        await frame.locator('[data-frame-slot="sessionRow"]').getByRole("button", { name: "Save" }).click();
        await expect(frame.locator("[data-snap-grid-saved-band]")).toHaveText("Saved 2 changes");
    });

    test("a change that meets someone else's save waits: its frame dashed, Conflict in its caption, the band over the strip, Issues counting it and opening the Inspector's tab, mine against theirs, either clearing it (ST7, ST37)", async ({ page }) => {
        await page.setViewportSize({ width: 430, height: 1000 });
        await page.goto("/?theme=light#e3/studio/studio/studioConflicts");
        await page.waitForSelector("header", { timeout: 20_000 });
        const entry = page.locator("[data-index]", { has: page.locator('a[href="#e3/studio/studio/studioConflicts"]') });
        await entry.scrollIntoViewIfNeeded();
        const frame = entry.locator("[data-builder-frame][data-phone]");
        await expect(frame.locator("[data-snap-grid-tile]").first()).toBeVisible({ timeout: 20_000 });
        await settled(page);
        // Two steps off the second tile's share, which scale its neighbour's (L17); theirs narrows every tile a share 5:
        // both tiles of the row conflict.
        await frame.locator("[data-snap-grid-tile]").nth(1).click();
        await frame.locator("[data-span-minus]").click();
        await frame.locator("[data-span-minus]").click();
        await entry.getByRole("button", { name: "Someone else saves" }).click();
        await expect(frame.locator("[data-tile-conflict]")).toHaveText(["Conflict", "Conflict"]);
        const conflicted = frame.locator("[data-snap-grid-tile][data-conflict] > [data-snap-grid-phone-frame]");
        await expect(conflicted).toHaveCount(2);
        expect(await conflicted.evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopStyle))).toEqual(["dashed", "dashed"]);
        // Issues counts them and opens the Inspector's Issues tab; nothing floats, no conflicts button. The band's Choose goes there too.
        await expect(frame.locator("[data-conflicts]")).toHaveCount(0);
        await expect(frame.locator("[data-history-issues]")).toHaveText("2");
        await frame.locator("[data-banner-action=choose]").click(); await settled(page);
        const pane = frame.locator("[data-frame-drawer][data-open]");
        const issue = pane.locator("[data-snap-grid-issue]");
        await expect(issue).toHaveCount(2);
        // Its width's share: mine, two steps of 5 off its two thirds; theirs, one.
        const orders = issue.filter({ hasText: "Conflict · Orders by week" });
        await expect(orders).toContainText("Orders by week · width · share");
        await expect(orders).toContainText(/Mine\s*56\.67/);
        await expect(orders).toContainText(/Theirs\s*61\.67/);
        await expect(page.locator('[data-scope="popover"][data-part="content"][data-state="open"]')).toHaveCount(0);
        // Either clears each, and Save no longer waits.
        await issue.first().locator('[data-issue-keep="draft"]').click();
        await expect(issue).toHaveCount(1);
        await issue.first().locator('[data-issue-keep="draft"]').click();
        await expect(issue).toHaveCount(0);
        await expect(pane.locator("[data-snap-grid-issues][data-empty]")).toBeVisible();
        await page.keyboard.press("Escape"); await settled(page);
        await expect(frame.locator("[data-tile-conflict]")).toHaveCount(0);
        await frame.locator("[data-history-issues]").waitFor({ state: "detached" });
    });
});
