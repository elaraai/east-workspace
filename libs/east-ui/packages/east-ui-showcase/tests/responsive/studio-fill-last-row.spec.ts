/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Studio page's last row taking the room left (#1962), measured in a real
 * browser across the published View (`StudioPageFrame`), the builder's canvas
 * (`SnapGridEditor` and `SnapGridPhoneCanvas`) and its Preview
 * (`StudioPreview`). A page fills its room by its sizes, not by a rule of its
 * last row's: a row whose height is a share of 100 takes what its column
 * leaves (L4), and the page is sized against its room (L5), ending within a
 * cell of its foot (L3).
 *
 *  - F1 Short page in View: a row a share of 100 high fills the room left;
 *    a tile a share of 100 high in it is as tall as the row, while a tile of a
 *    fixed height keeps it (L2, L4, L5).
 *  - F2 Long page in View: fixed heights taller than the room give way
 *    together, none under its tile's least height — 160 px for a component
 *    given a height, unless its component declares one (F6) — and the page
 *    ends at the frame's foot with nothing to
 *    scroll; where even the tiles' least heights are taller than the room — a
 *    report — each holds its height and the frame scrolls (L7).
 *  - F3 Builder canvas and Preview (Desktop at its panel's width and Tablet at
 *    its 1024 px, both unscaled): the same page fills the canvas's room
 *    without scrolling — a page that holds a tile draws no end zone
 *    (`[data-snap-grid-end]`), and its room is the page's, to the canvas's foot
 *    (L11); a long page's fixed heights give way to the canvas's room, and a
 *    report scrolls and keeps them (L7).
 *  - F4 A tile beside a column (L1), the place of a row-spanning cell before
 *    #1962: the column's first tile keeps its fixed height, its last takes the
 *    room left, and the tile beside the column is as tall as the column, top
 *    to bottom (View and canvas).
 *  - F5 Mobile (390 px): the page is one column (L8), where a fixed height is
 *    kept and a share's is its content's: nothing fills, in View, the phone's
 *    canvas (keeping `+ Add a component` in view) and the phone Preview, and a
 *    long page scrolls.
 *  - F6 A component's own least height (`minHeight`), on the builder's canvas
 *    in a room too short for the written heights: the placement whose
 *    component declares 100 px gives way to 100 px, under the 160 px of one
 *    that declares none; and the one that declares none gives way to 160 px.
 *
 * Run: `pnpm exec playwright test studio-fill-last-row --project desktop --project mobile`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { PatchType, SortedMap, compareFor, diffFor, encodeBeast2For, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Studio } from "@elaraai/e3-ui";
import * as studio from "@elaraai/e3-ui/examples/studio/studio";
import { installE3Faults, mutateE3 } from "./e3-faults";
import { test } from "./kept-page";
import { card, openInPlace } from "./library-in-place";
import { settled } from "./settle";

const HASH = "e3/studio/studio/studioLibraryInPlace";
const TARGET_KEY: ValueTypeOf<typeof Studio.Types.Key> = { project: "Ops console", page: "Regional rollup" };

type Key = ValueTypeOf<typeof Studio.Types.Key>;
type Entry = ValueTypeOf<typeof Studio.Types.Entry>;
type Cell = ValueTypeOf<typeof Studio.Types.Page>["cells"][number];
type Size = Cell["width"];

const keyOrder = compareFor(Studio.Types.Key);
/** The whole of a group's room. */
const FULL: Size = variant("share", 100.0);
/** A share of a group's room, in percent. */
const share = (p: number): Size => variant("share", p);
/** A size in px. */
const fixed = (px: bigint): Size => variant("fixed", px);

/** A pages record of the Studio examples, as a writer replaces a page's cells in it: its type, its name and its seed. */
interface PagesRecord {
    readonly type: typeof Studio.Types.Pages;
    readonly name: string;
    readonly default?: ValueTypeOf<typeof Studio.Types.Pages>;
}

/**
 * Stateful writer for a pages record — `studio_place_pages` unless given another: replaces one page's draft and live
 * cells in place — `Regional rollup`'s unless given another.
 */
function makeWriter(page: Page, record: PagesRecord = studio.studioPlacePages, target: Key = TARGET_KEY) {
    const { type, name, default: seeded } = record;
    if (seeded === undefined) throw new Error(`${name} must be seeded`);
    let current = new SortedMap<Key, Entry>(seeded, keyOrder);
    let version = 2n;
    return async (cells: readonly Cell[]): Promise<void> => {
        const nextVersion = version++;
        const next = new SortedMap<Key, Entry>([...current].map(([key, entry]): [Key, Entry] => {
            if (keyOrder(key, target) !== 0) return [key, entry];
            const written = { title: entry.title, cells: [...cells], filters: [] };
            return [key, { ...entry, draft: written, live: some({ version: nextVersion, page: written }) }];
        }), keyOrder);
        await mutateE3(page, "studio", name, "patch", [encodeBeast2For(PatchType(type))(diffFor(type)(current, next))]);
        current = next;
    };
}

/** A tile using an existing listed component of `studioLibraryInPlace`, in a group or on the page. */
function tile(key: string, component: string, width: Size, height: Size, parent?: string): Cell {
    return { key, parent: parent === undefined ? none : some(parent), width, height, title: none, content: variant("component", component) };
}

/** A group: its placements laid out across or down in it. */
function group(key: string, direction: "across" | "down", width: Size, height: Size, parent?: string): Cell {
    return { key, parent: parent === undefined ? none : some(parent), width, height, title: none, content: variant("group", variant(direction, null)) };
}

/** The px each of the long page's tiles is written at. */
const LONG_PX = 300;
/** The least height of a component given a height, in px: the height no fit takes it under. */
const PANEL_LEAST = 160;
/** Three 300 px tiles down the page, taller than the 760 px frame — which holds their least heights, a component's 160 px each. */
const LONG_CELLS: readonly Cell[] = [
    tile("l-1", "revenue_trend", FULL, fixed(BigInt(LONG_PX))),
    tile("l-2", "orders_by_week", FULL, fixed(BigInt(LONG_PX))),
    tile("l-3", "breakdown_bars", FULL, fixed(BigInt(LONG_PX))),
];
const LONG_KEYS = LONG_CELLS.map((cell) => cell.key);

/** A report: twelve 240 px tiles down the page, whose least heights — twelve boxes of 180 px — are taller than the frame. */
const REPORT_CELLS: readonly Cell[] = Array.from({ length: 12 }, (_, i) =>
    tile(`r-${i + 1}`, ["revenue_trend", "orders_by_week", "breakdown_bars", "visits_sparkline"][i % 4]!, FULL, fixed(240n)));

/** A grid cell, in px: every height the layout gives a tile is a whole number of them (L3). */
const CELL_PX = 20;
/** The builder over the traffic desk's Visits page: a visits strip whose component declares a least height, over weekly orders whose component declares none. */
const HEIGHTS_HASH = "e3/studio/studio/studioComponentHeights";
/** The Visits page's key. */
const HEIGHTS_KEY: Key = { project: "Traffic desk", page: "Visits" };
/** The least height the visits strip's component declares, in px: a whole number of cells. */
const DECLARED_LEAST = 100;
/** The px the shorter placement is written at: over either least height, and far under the room. */
const SHORT_PX = 200;

/** Opens `studioLibraryInPlace` with the e3 mutation hook installed. */
async function openLibrary(page: Page, width?: number): Promise<{ frame: Locator; writeCells: (cells: readonly Cell[]) => Promise<void> }> {
    await installE3Faults(page);
    const frame = await openInPlace(page, HASH, width);
    return { frame, writeCells: makeWriter(page) };
}

test.describe("Studio last-row vertical fill", () => {
    test.describe("at the desktop width", { tag: "@desktop" }, () => {
        test("F1, F2: in View a row a share of 100 high takes the room left on a short page (a share-high tile fills it, a fixed one keeps its height), a long page's fixed heights give way together to its room, and a report's hold, the frame scrolling (L4, L5, L7)", async ({ page }) => {
            const { frame, writeCells } = await openLibrary(page, 1240);
            // One row, the page: a share of 100 high, so it is the room's height (L5).
            await writeCells([
                group("f-row", "across", FULL, FULL),
                tile("f-stretch", "orders_by_week", share(66.67), FULL, "f-row"),
                tile("f-top", "breakdown_bars", share(33.33), fixed(200n), "f-row"),
            ]);
            await card(frame, "Regional rollup").locator("[data-library-primary]").click();
            await settled(page);

            const readShort = () => frame.evaluate((root) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const row = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-group="f-row"]');
                const stretched = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="f-stretch"]');
                const pinned = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="f-top"]');
                if (!scroller || !row || !stretched || !pinned) return null;
                const innerBottom = scroller.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(scroller).paddingBottom);
                // A group's box is its tiles' visible extent and the gap, half of it each side (L3).
                const gap = Number.parseFloat(getComputedStyle(row).getPropertyValue("--snap-grid-gap"));
                const rowRect = row.getBoundingClientRect();
                const stretchRect = stretched.getBoundingClientRect();
                const left = innerBottom - rowRect.bottom;
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 1,
                    endsWithinACell: left >= -0.5 && left <= 20.5,
                    rowTall: Math.round(rowRect.height) > 500,
                    stretchFillsRow: Math.abs(stretchRect.height - (rowRect.height - gap)) <= 1.5,
                    topHeight: Math.round(pinned.getBoundingClientRect().height),
                };
            });
            await expect.poll(readShort).toEqual({
                scrolls: false,
                endsWithinACell: true,
                rowTall: true,
                stretchFillsRow: true,
                topHeight: 200,
            });

            // Long page: its fixed heights give way together, and the page ends at the frame's foot (L7).
            await writeCells(LONG_CELLS);
            await settled(page);
            const readLong = () => frame.evaluate((root, { keys, written, least }) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const cells = keys.map((key) => root.querySelector<HTMLElement>(`[data-library-shown] [data-snap-grid-cell="${key}"]`));
                if (!scroller || cells.some((cell) => cell === null)) return null;
                const innerBottom = scroller.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(scroller).paddingBottom);
                const heights = cells.map((cell) => Math.round(cell!.getBoundingClientRect().height));
                // The last tile's visible foot is half a gap inside its box, which ends within a cell of the room's (L3).
                const left = innerBottom - cells[cells.length - 1]!.getBoundingClientRect().bottom;
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 1,
                    gaveWay: heights.every((h) => h < written && h >= least && h % 20 === 0),
                    together: Math.max(...heights) - Math.min(...heights) <= 20,
                    lastEndsWithinACell: left >= -0.5 && left <= 30.5,
                };
            }, { keys: LONG_KEYS, written: LONG_PX, least: PANEL_LEAST });
            await expect.poll(readLong).toEqual({ scrolls: false, gaveWay: true, together: true, lastEndsWithinACell: true });

            // A report: its tiles' least heights are taller than the frame, so each fixed height holds and the frame scrolls (L7).
            await writeCells(REPORT_CELLS);
            await settled(page);
            const readReport = () => frame.evaluate((root) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const cell = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="r-12"]');
                if (!scroller || !cell) return null;
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 100,
                    cellHeight: Math.round(cell.getBoundingClientRect().height),
                };
            });
            await expect.poll(readReport).toEqual({ scrolls: true, cellHeight: 240 });
        });

        test("F3: Builder Editor Canvas fills the last row to the canvas's foot without scrolling — no end zone on a page that holds a tile (L11) — Preview fills at Desktop's panel width and at Tablet's 1024 px, both unscaled, a long page's fixed heights give way to the canvas's room, and a report's hold (L7)", async ({ page }) => {
            const { frame, writeCells } = await openLibrary(page, 1240);
            // A KPI rail 100 high over a row that takes the room left (L4).
            await writeCells([
                group("f-page", "down", FULL, FULL),
                tile("f-kpi", "kpi_rail", FULL, fixed(100n), "f-page"),
                group("f-row", "across", FULL, FULL, "f-page"),
                tile("f-stretch", "orders_by_week", share(66.67), FULL, "f-row"),
                tile("f-top", "breakdown_bars", share(33.33), fixed(160n), "f-row"),
            ]);
            await card(frame, "Regional rollup").getByRole("button", { name: "Edit Regional rollup" }).click();
            await settled(page);

            const readCanvas = () => frame.evaluate((root) => {
                const canvas = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-canvas]");
                const viewport = canvas?.parentElement ?? null;
                // On the canvas a group stands at its tiles' visible extent.
                const row = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-rows] [data-snap-grid-group="f-row"]');
                const stretched = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-stretch"] > [data-frame]');
                const pinned = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-top"] > [data-frame]');
                if (!canvas || !viewport || !row || !stretched || !pinned) return null;
                const rowRect = row.getBoundingClientRect();
                // The canvas's foot, inside its edge: the page's room reaches it, no end zone taking any (L11). Under the
                // row's visible foot, the half gap its box keeps and what is left of the room past its whole cells.
                const inner = canvas.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(canvas).borderBottomWidth);
                const left = inner - rowRect.bottom;
                return {
                    scrolls: viewport.scrollHeight > viewport.clientHeight + 1,
                    rowGrew: Math.round(rowRect.height) > 300,
                    stretchFillsRow: Math.abs(stretched.getBoundingClientRect().height - rowRect.height) <= 1.5,
                    topHeight: Math.round(pinned.getBoundingClientRect().height),
                    noEndZone: root.querySelector("[data-library-shown] [data-snap-grid-end]") === null,
                    endsWithinACell: left >= 0 && left <= 40,
                };
            });
            await expect.poll(readCanvas).toEqual({
                scrolls: false,
                rowGrew: true,
                stretchFillsRow: true,
                topHeight: 160,
                noEndZone: true,
                endsWithinACell: true,
            });

            // Open Preview and verify both Desktop (the ~1240 frame's own panel width) and Tablet (1024), each unscaled.
            await frame.locator("[data-library-shown] [data-studio-preview]").click();
            await settled(page);
            const readPreview = () => frame.evaluate((root) => {
                const main = root.querySelector<HTMLElement>("[data-studio-publish] [data-publish-main]");
                const pFrame = root.querySelector<HTMLElement>("[data-studio-publish] [data-publish-frame]");
                const row = root.querySelector<HTMLElement>('[data-studio-publish] [data-snap-grid-group="f-row"]');
                const stretched = root.querySelector<HTMLElement>('[data-studio-publish] [data-snap-grid-cell="f-stretch"]');
                const pinned = root.querySelector<HTMLElement>('[data-studio-publish] [data-snap-grid-cell="f-top"]');
                if (!main || !pFrame || !row || !stretched || !pinned) return null;
                const innerBottom = main.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(main).paddingBottom);
                const zoom = Number(getComputedStyle(pFrame).zoom) || 1;
                const gap = Number.parseFloat(getComputedStyle(row).getPropertyValue("--snap-grid-gap")) * zoom;
                const rowRect = row.getBoundingClientRect();
                const left = (innerBottom - rowRect.bottom) / zoom;
                return {
                    device: pFrame.getAttribute("data-publish-frame"),
                    zoom,
                    scrolls: main.scrollHeight > main.clientHeight + 2,
                    endsWithinACell: left >= -1 && left <= 21,
                    rowGrew: rowRect.height / zoom > 300,
                    stretchFillsRow: Math.abs(stretched.getBoundingClientRect().height - (rowRect.height - gap)) <= 2,
                    topLogicalHeight: Math.round(pinned.getBoundingClientRect().height / zoom),
                };
            });
            await expect.poll(readPreview).toEqual({
                device: "desktop",
                zoom: 1,
                scrolls: false,
                endsWithinACell: true,
                rowGrew: true,
                stretchFillsRow: true,
                topLogicalHeight: 160,
            });

            await frame.locator('[data-studio-publish] [data-publish-device="tablet"]').click();
            await settled(page);
            await expect.poll(readPreview).toEqual({
                device: "tablet",
                zoom: 1,
                scrolls: false,
                endsWithinACell: true,
                rowGrew: true,
                stretchFillsRow: true,
                topLogicalHeight: 160,
            });

            // Exit Preview and switch to a long page: its fixed heights give way together to the canvas's room, which does not scroll (L7).
            await frame.locator("[data-studio-publish] [data-publish-exit]").click();
            await writeCells(LONG_CELLS);
            await settled(page);
            const readLongCanvas = () => frame.evaluate((root, { keys, written, least }) => {
                const canvas = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-canvas]");
                const viewport = canvas?.parentElement ?? null;
                const frames = keys.map((key) => root.querySelector<HTMLElement>(`[data-library-shown] [data-snap-grid-tile="${key}"] > [data-frame]`));
                if (!canvas || !viewport || frames.some((el) => el === null)) return null;
                const heights = frames.map((el) => Math.round(el!.getBoundingClientRect().height));
                const inner = canvas.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(canvas).borderBottomWidth);
                const left = inner - frames[frames.length - 1]!.getBoundingClientRect().bottom;
                return {
                    scrolls: viewport.scrollHeight > viewport.clientHeight + 1,
                    gaveWay: heights.every((h) => h < written && h >= least && h % 20 === 0),
                    together: Math.max(...heights) - Math.min(...heights) <= 20,
                    endsWithinACell: left >= 0 && left <= 40,
                };
            }, { keys: LONG_KEYS, written: LONG_PX, least: PANEL_LEAST });
            await expect.poll(readLongCanvas).toEqual({ scrolls: false, gaveWay: true, together: true, endsWithinACell: true });

            // A report: its tiles' least heights are taller than the canvas's room, so the canvas scrolls and each fixed height holds (L7).
            await writeCells(REPORT_CELLS);
            await settled(page);
            const readReportCanvas = () => frame.evaluate((root) => {
                const viewport = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-canvas]")?.parentElement ?? null;
                const tileFrame = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="r-12"] > [data-frame]');
                if (!viewport || !tileFrame) return null;
                return {
                    scrolls: viewport.scrollHeight > viewport.clientHeight + 100,
                    tileHeight: Math.round(tileFrame.getBoundingClientRect().height),
                };
            });
            await expect.poll(readReportCanvas).toEqual({ scrolls: true, tileHeight: 240 });
        });

        test("F4: a tile beside a column is as tall as the column, whose first tile keeps its fixed height and whose last takes the room left (L1, L4) (View and Editor Canvas)", async ({ page }) => {
            const { frame, writeCells } = await openLibrary(page, 1240);
            // A roster beside a column: the trend 180 high over the orders, which take the room left (L1, L4).
            await writeCells([
                group("f-desk", "across", FULL, FULL),
                tile("f-reach", "shift_roster", share(33.33), FULL, "f-desk"),
                group("f-column", "down", share(66.67), FULL, "f-desk"),
                tile("f-first", "revenue_trend", FULL, fixed(180n), "f-column"),
                tile("f-last", "orders_by_week", FULL, FULL, "f-column"),
            ]);
            await card(frame, "Regional rollup").locator("[data-library-primary]").click();
            await settled(page);

            const readViewRun = () => frame.evaluate((root) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const reach = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="f-reach"]');
                const first = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="f-first"]');
                const last = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="f-last"]');
                if (!scroller || !reach || !first || !last) return null;
                const innerBottom = scroller.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(scroller).paddingBottom);
                const rRect = reach.getBoundingClientRect();
                const fRect = first.getBoundingClientRect();
                const lRect = last.getBoundingClientRect();
                // The last tile's visible foot is half a gap inside its box, which ends within a cell of the room's (L3).
                const left = innerBottom - lRect.bottom;
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 1,
                    firstHeight: Math.round(fRect.height),
                    lastGrew: Math.round(lRect.height) > 350,
                    lastEndsWithinACell: left >= -0.5 && left <= 30.5,
                    reachAlignedTop: Math.abs(rRect.top - fRect.top) <= 1.5,
                    reachAlignedBottom: Math.abs(rRect.bottom - lRect.bottom) <= 1.5,
                };
            });
            await expect.poll(readViewRun).toEqual({
                scrolls: false,
                firstHeight: 180,
                lastGrew: true,
                lastEndsWithinACell: true,
                reachAlignedTop: true,
                reachAlignedBottom: true,
            });

            // Switch to Edit and verify the same geometry on the editor canvas.
            await frame.locator("[data-library-shown]").getByRole("radio", { name: /^Edit\b/ }).click();
            await settled(page);
            const readCanvasRun = () => frame.evaluate((root) => {
                const viewport = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-canvas]")?.parentElement ?? null;
                const reach = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-reach"] > [data-frame]');
                const first = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-first"] > [data-frame]');
                const last = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-last"] > [data-frame]');
                const canvas = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-canvas]");
                if (!viewport || !reach || !first || !last || !canvas) return null;
                const rRect = reach.getBoundingClientRect();
                const fRect = first.getBoundingClientRect();
                const lRect = last.getBoundingClientRect();
                // The page's room reaches the canvas's foot: no end zone takes any (L11).
                const inner = canvas.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(canvas).borderBottomWidth);
                const left = inner - lRect.bottom;
                return {
                    scrolls: viewport.scrollHeight > viewport.clientHeight + 1,
                    firstHeight: Math.round(fRect.height),
                    lastGrew: Math.round(lRect.height) > 260,
                    reachAlignedTop: Math.abs(rRect.top - fRect.top) <= 1.5,
                    reachAlignedBottom: Math.abs(rRect.bottom - lRect.bottom) <= 1.5,
                    noEndZone: root.querySelector("[data-library-shown] [data-snap-grid-end]") === null,
                    endsWithinACell: left >= 0 && left <= 40,
                };
            });
            await expect.poll(readCanvasRun).toEqual({
                scrolls: false,
                firstHeight: 180,
                lastGrew: true,
                reachAlignedTop: true,
                reachAlignedBottom: true,
                noEndZone: true,
                endsWithinACell: true,
            });
        });

        test("F6: on the builder's canvas, in a room too short for the written heights, a placement whose component declares a least height of 100 px gives way to it — under the 160 px of one that declares none — and one that declares none to 160 px", async ({ page }) => {
            await installE3Faults(page);
            await page.goto(`/?theme=light#${HEIGHTS_HASH}`);
            await page.waitForSelector("header", { timeout: 20_000 });
            const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HEIGHTS_HASH}"]`) });
            await entry.scrollIntoViewIfNeeded();
            const builder = entry.locator("[data-studio-builder]").first();
            await expect(builder.locator('[data-snap-grid-tile="h-visits"] > [data-frame]')).toBeVisible({ timeout: 20_000 });
            // As wide as the Studio's canvas, so the page is laid out in rows and columns, never one column (L8).
            await builder.evaluate((root) => { (root as HTMLElement).style.width = "1440px"; });
            await settled(page);
            const writeCells = makeWriter(page, studio.studioComponentHeightPages, HEIGHTS_KEY);

            // The canvas's room, in its own px: what the written heights are made too tall for.
            const room = await builder.evaluate((root) => {
                const canvas = root.querySelector<HTMLElement>("[data-snap-grid-canvas]");
                const viewport = canvas?.parentElement ?? null;
                if (!canvas || !viewport) return 0;
                return viewport.clientHeight / (Number(getComputedStyle(canvas).zoom) || 1);
            });
            // It holds both least heights, their gaps and a cell more, so the page fits it by giving way, never scrolling (L7).
            expect(room).toBeGreaterThan(DECLARED_LEAST + PANEL_LEAST + 4 * CELL_PX);
            // A height three rooms tall, in whole cells: beside the other placement's, the page is far taller than its room.
            const tall = BigInt(Math.min(4000, Math.ceil((3 * room) / CELL_PX) * CELL_PX));

            const read = () => builder.evaluate((root) => {
                const canvas = root.querySelector<HTMLElement>("[data-snap-grid-canvas]");
                const viewport = canvas?.parentElement ?? null;
                const visits = root.querySelector<HTMLElement>('[data-snap-grid-tile="h-visits"] > [data-frame]');
                const orders = root.querySelector<HTMLElement>('[data-snap-grid-tile="h-orders"] > [data-frame]');
                if (!canvas || !viewport || !visits || !orders) return null;
                const zoom = Number(getComputedStyle(canvas).zoom) || 1;
                return {
                    scrolls: viewport.scrollHeight > viewport.clientHeight + 1,
                    visits: Math.round(visits.getBoundingClientRect().height / zoom),
                    orders: Math.round(orders.getBoundingClientRect().height / zoom),
                };
            });

            // The visits strip written short, the orders three rooms tall. Giving way together, the strip's 200 px would
            // come to under a third of them — under either least height — so it stops at its own: 100 px, not 160.
            await writeCells([
                tile("h-visits", "visits_strip", FULL, fixed(BigInt(SHORT_PX))),
                tile("h-orders", "weekly_orders", FULL, fixed(tall)),
            ]);
            await settled(page);
            await expect.poll(async () => {
                const at = await read();
                return at === null ? null : {
                    scrolls: at.scrolls,
                    visits: at.visits,
                    ordersGaveWay: at.orders < Number(tall) && at.orders >= PANEL_LEAST,
                    onCells: at.visits % CELL_PX === 0 && at.orders % CELL_PX === 0,
                };
            }).toEqual({ scrolls: false, visits: DECLARED_LEAST, ordersGaveWay: true, onCells: true });

            // The other way about: the orders, whose component declares none, written short, stop at 160 px.
            await writeCells([
                tile("h-visits", "visits_strip", FULL, fixed(tall)),
                tile("h-orders", "weekly_orders", FULL, fixed(BigInt(SHORT_PX))),
            ]);
            await settled(page);
            await expect.poll(async () => {
                const at = await read();
                return at === null ? null : {
                    scrolls: at.scrolls,
                    orders: at.orders,
                    visitsGaveWay: at.visits < Number(tall) && at.visits >= DECLARED_LEAST,
                    onCells: at.visits % CELL_PX === 0 && at.orders % CELL_PX === 0,
                };
            }).toEqual({ scrolls: false, orders: PANEL_LEAST, visitsGaveWay: true, onCells: true });
        });
    });

    test.describe("in a phone's frame", { tag: "@mobile" }, () => {
        test("F5: on a phone the page is one column (L8): a fixed height kept in View, the Phone Editor Canvas and the Phone Preview, nothing filling the room left, and a long page scrolls", async ({ page }) => {
            const { frame, writeCells } = await openLibrary(page);
            // One column (L8): a fixed height is kept, a share's is its content's — nothing fills the room left.
            await writeCells([tile("f-stretch", "orders_by_week", FULL, fixed(260n))]);
            await card(frame, "Regional rollup").locator("[data-library-primary]").click();
            await settled(page);

            // Phone View
            const readMobileView = () => frame.evaluate((root) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const body = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-body]");
                const cell = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="f-stretch"]');
                if (!scroller || !body || !cell) return null;
                return {
                    column: body.hasAttribute("data-stacked"),
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 1,
                    height: Math.round(cell.getBoundingClientRect().height),
                };
            });
            await expect.poll(readMobileView).toEqual({ column: true, scrolls: false, height: 260 });

            // Switch to Phone Editor Canvas
            await frame.locator("[data-library-shown]").getByRole("radio", { name: /^Edit\b/ }).click();
            await settled(page);
            const readMobileCanvas = () => frame.evaluate((root) => {
                const scroll = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-phone-scroll]");
                const tileFrame = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-stretch"] [data-snap-grid-phone-frame]');
                const add = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-add]");
                if (!scroll || !tileFrame || !add) return null;
                const sRect = scroll.getBoundingClientRect();
                const fRect = tileFrame.getBoundingClientRect();
                const aRect = add.getBoundingClientRect();
                return {
                    scrolls: scroll.scrollHeight > scroll.clientHeight + 1,
                    height: Math.round(fRect.height),
                    addVisible: aRect.top >= fRect.bottom - 1 && aRect.bottom <= sRect.bottom + 1.5,
                };
            });
            await expect.poll(readMobileCanvas).toEqual({ scrolls: false, height: 260, addVisible: true });

            // Open Phone Preview
            await frame.locator("[data-library-shown] [data-studio-preview]").click();
            await settled(page);
            const readMobilePreview = () => frame.evaluate((root) => {
                const body = root.querySelector<HTMLElement>("[data-publish-phone] [data-tab=page]");
                const cell = root.querySelector<HTMLElement>('[data-publish-phone] [data-snap-grid-cell="f-stretch"]');
                if (!body || !cell) return null;
                return {
                    scrolls: body.scrollHeight > body.clientHeight + 1,
                    height: Math.round(cell.getBoundingClientRect().height),
                };
            });
            await expect.poll(readMobilePreview).toEqual({ scrolls: false, height: 260 });

            // Long page in mobile View: scrolls and keeps the last tile at the 300 px written.
            await frame.locator("[data-publish-phone] [data-publish-exit]").click();
            await frame.locator("[data-library-shown]").getByRole("radio", { name: /^View\b/ }).click();
            await writeCells(LONG_CELLS);
            await settled(page);
            const readMobileLong = () => frame.evaluate((root) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const cell = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="l-3"]');
                if (!scroller || !cell) return null;
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 100,
                    lastHeight: Math.round(cell.getBoundingClientRect().height),
                };
            });
            await expect.poll(readMobileLong).toEqual({ scrolls: true, lastHeight: LONG_PX });
        });
    });
});
