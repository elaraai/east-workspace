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
 *  - F2 Long page in View: when fixed heights are taller than the room, each
 *    holds its height and the frame scrolls (L7).
 *  - F3 Builder canvas and Preview (Desktop at its panel's width and Tablet at
 *    its 1024 px, both unscaled): the same page fills the canvas's room
 *    without scrolling — a page that holds a tile draws no end zone
 *    (`[data-snap-grid-end]`), and its room is the page's, to the canvas's foot
 *    (L11); a long page scrolls and keeps its fixed heights.
 *  - F4 A tile beside a column (L1), the place of a row-spanning cell before
 *    #1962: the column's first tile keeps its fixed height, its last takes the
 *    room left, and the tile beside the column is as tall as the column, top
 *    to bottom (View and canvas).
 *  - F5 Mobile (390 px): the page is one column (L8), where a fixed height is
 *    kept and a share's is its content's: nothing fills, in View, the phone's
 *    canvas (keeping `+ Add a component` in view) and the phone Preview, and a
 *    long page scrolls.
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

/** Stateful writer for `studio_place_pages`: replaces `Regional rollup`'s draft and live cells in place. */
function makeWriter(page: Page) {
    const { type, name, default: seeded } = studio.studioPlacePages;
    if (seeded === undefined) throw new Error("studioPlacePages must be seeded");
    let current = new SortedMap<Key, Entry>(seeded, keyOrder);
    let version = 2n;
    return async (cells: readonly Cell[]): Promise<void> => {
        const nextVersion = version++;
        const next = new SortedMap<Key, Entry>([...current].map(([key, entry]): [Key, Entry] => {
            if (keyOrder(key, TARGET_KEY) !== 0) return [key, entry];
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

/** Four 240 px tiles down the page, taller than the 760 px frame. */
const LONG_CELLS: readonly Cell[] = [
    tile("l-1", "revenue_trend", FULL, fixed(240n)),
    tile("l-2", "orders_by_week", FULL, fixed(240n)),
    tile("l-3", "breakdown_bars", FULL, fixed(240n)),
    tile("l-4", "visits_sparkline", FULL, fixed(240n)),
];

/** Opens `studioLibraryInPlace` with the e3 mutation hook installed. */
async function openLibrary(page: Page, width?: number): Promise<{ frame: Locator; writeCells: (cells: readonly Cell[]) => Promise<void> }> {
    await installE3Faults(page);
    const frame = await openInPlace(page, HASH, width);
    return { frame, writeCells: makeWriter(page) };
}

test.describe("Studio last-row vertical fill", () => {
    test.describe("at the desktop width", { tag: "@desktop" }, () => {
        test("F1, F2: in View a row a share of 100 high takes the room left on a short page (a share-high tile fills it, a fixed one keeps its height) and fixed heights hold on a long page, which scrolls (L4, L5, L7)", async ({ page }) => {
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

            // Long page: frame scrolls, each fixed height holds (L7).
            await writeCells(LONG_CELLS);
            await settled(page);
            const readLong = () => frame.evaluate((root) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const cell = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="l-4"]');
                if (!scroller || !cell) return null;
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 100,
                    cellHeight: Math.round(cell.getBoundingClientRect().height),
                };
            });
            await expect.poll(readLong).toEqual({ scrolls: true, cellHeight: 240 });
        });

        test("F3: Builder Editor Canvas fills the last row to the canvas's foot without scrolling — no end zone on a page that holds a tile (L11) — and Preview fills at Desktop's panel width and at Tablet's 1024 px, both unscaled", async ({ page }) => {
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

            // Exit Preview and switch to a long page: canvas scrolls and each fixed height holds (L7).
            await frame.locator("[data-studio-publish] [data-publish-exit]").click();
            await writeCells(LONG_CELLS);
            await settled(page);
            const readLongCanvas = () => frame.evaluate((root) => {
                const viewport = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-canvas]")?.parentElement ?? null;
                const tileFrame = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="l-4"] > [data-frame]');
                if (!viewport || !tileFrame) return null;
                return {
                    scrolls: viewport.scrollHeight > viewport.clientHeight + 100,
                    tileHeight: Math.round(tileFrame.getBoundingClientRect().height),
                };
            });
            await expect.poll(readLongCanvas).toEqual({ scrolls: true, tileHeight: 240 });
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

            // Long page in mobile View: scrolls and keeps the last tile at 240 px.
            await frame.locator("[data-publish-phone] [data-publish-exit]").click();
            await frame.locator("[data-library-shown]").getByRole("radio", { name: /^View\b/ }).click();
            await writeCells(LONG_CELLS);
            await settled(page);
            const readMobileLong = () => frame.evaluate((root) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const cell = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="l-4"]');
                if (!scroller || !cell) return null;
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 100,
                    lastHeight: Math.round(cell.getBoundingClientRect().height),
                };
            });
            await expect.poll(readMobileLong).toEqual({ scrolls: true, lastHeight: 240 });
        });
    });
});
