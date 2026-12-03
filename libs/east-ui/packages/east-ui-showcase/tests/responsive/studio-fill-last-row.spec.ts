/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Studio last-row vertical fill, measured in a real browser across published
 * View (`StudioPageFrame`), Builder Editor Canvas (`SnapGridEditor` and
 * `SnapGridPhoneCanvas`), and Builder Preview (`StudioPublishPreview`):
 *
 *  - F1 Short page in View: the last row grows to fill leftover frame height;
 *    a stretched tile's pinned height stays its minimum and it fills the grown
 *    row, while a `top`-aligned tile keeps its own pinned height.
 *  - F2 Long page in View: when content is taller than the frame, the frame
 *    scrolls and the last row stays at its pinned height.
 *  - F3 Builder Editor Canvas & Preview (unscaled Tablet and scaled Desktop):
 *    a short page grows its last row to fill the viewport, keeping the end
 *    zone (`[data-snap-grid-end]`) below the rows and visible without
 *    scrolling; a long page scrolls and keeps the last row at its pinned
 *    height.
 *  - F4 Row-spanning `through` cell reaching into the last row: row 1 keeps
 *    its height, the last row grows to fill the frame, and the reaching cell
 *    grows right down to match the last row's bottom (View and Editor Canvas).
 *  - F5 Mobile (390 px): same rule in View, Phone Editor Canvas (keeping
 *    `+ Add a component` in view), and Phone Preview, with long pages
 *    scrolling normally.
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

const keyOrder = compareFor(Studio.Types.Key);
const top = variant("top", null);
const stretch = variant("stretch", null);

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

/** A tile using an existing listed component of `studioLibraryInPlace`. */
function tile(key: string, row: string, span: bigint, height: bigint | undefined, align: Cell["align"], component: string, through?: string): Cell {
    return {
        key,
        row,
        through: through === undefined ? none : some(through),
        span,
        height: height === undefined ? none : some(height),
        align,
        title: none,
        content: variant("component", component),
    };
}

/** Four 240 px rows (taller than the 760 px frame), ending in a stretched 240 px row. */
const LONG_CELLS: readonly Cell[] = [
    tile("l-1", "r1", 12n, 240n, top, "revenue_trend"),
    tile("l-2", "r2", 12n, 240n, top, "orders_by_week"),
    tile("l-3", "r3", 12n, 240n, top, "breakdown_bars"),
    tile("l-4", "r4", 12n, 240n, stretch, "visits_sparkline"),
];

/** Opens `studioLibraryInPlace` with the e3 mutation hook installed. */
async function openLibrary(page: Page, width?: number): Promise<{ frame: Locator; writeCells: (cells: readonly Cell[]) => Promise<void> }> {
    await installE3Faults(page);
    const frame = await openInPlace(page, HASH, width);
    return { frame, writeCells: makeWriter(page) };
}

test.describe("Studio last-row vertical fill", () => {
    test.describe("at the desktop width", { tag: "@desktop" }, () => {
        test("F1, F2: View grows the last row to fill leftover height on a short page (stretched fills, top stays pinned) and scrolls unchanged on a long page", async ({ page }) => {
            const { frame, writeCells } = await openLibrary(page, 1240);
            await writeCells([
                tile("f-stretch", "r1", 8n, 320n, stretch, "orders_by_week"),
                tile("f-top", "r1", 4n, 200n, top, "breakdown_bars"),
            ]);
            await card(frame, "Regional rollup").locator("[data-library-primary]").click();
            await settled(page);

            const readShort = () => frame.evaluate((root) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const row = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-row="r1"]');
                const stretched = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="f-stretch"]');
                const pinned = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="f-top"]');
                if (!scroller || !row || !stretched || !pinned) return null;
                const scrollerRect = scroller.getBoundingClientRect();
                const padBottom = Number.parseFloat(getComputedStyle(scroller).paddingBottom);
                const innerBottom = scrollerRect.bottom - padBottom;
                const rowRect = row.getBoundingClientRect();
                const stretchRect = stretched.getBoundingClientRect();
                const topRect = pinned.getBoundingClientRect();
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 1,
                    reachesBottom: Math.abs(rowRect.bottom - innerBottom) <= 1.5,
                    rowTall: Math.round(rowRect.height) > 500,
                    stretchFillsRow: Math.abs(stretchRect.height - rowRect.height) <= 1.5,
                    topHeight: Math.round(topRect.height),
                };
            });
            await expect.poll(readShort).toEqual({
                scrolls: false,
                reachesBottom: true,
                rowTall: true,
                stretchFillsRow: true,
                topHeight: 200,
            });

            // Long page: frame scrolls, last row keeps its pinned 240 px height.
            await writeCells(LONG_CELLS);
            await settled(page);
            const readLong = () => frame.evaluate((root) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const last = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-row="r4"]');
                const cell = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="l-4"]');
                if (!scroller || !last || !cell) return null;
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 100,
                    lastHeight: Math.round(last.getBoundingClientRect().height),
                    cellHeight: Math.round(cell.getBoundingClientRect().height),
                };
            });
            await expect.poll(readLong).toEqual({ scrolls: true, lastHeight: 240, cellHeight: 240 });
        });

        test("F3: Builder Editor Canvas fills the last row with the end zone visible without scrolling, and Preview fills at both scaled Desktop and unscaled Tablet widths", async ({ page }) => {
            const { frame, writeCells } = await openLibrary(page, 1240);
            await writeCells([
                tile("f-kpi", "r1", 12n, 100n, top, "kpi_rail"),
                tile("f-stretch", "r2", 8n, 220n, stretch, "orders_by_week"),
                tile("f-top", "r2", 4n, 160n, top, "breakdown_bars"),
            ]);
            await card(frame, "Regional rollup").getByRole("button", { name: "Edit Regional rollup" }).click();
            await settled(page);

            const readCanvas = () => frame.evaluate((root) => {
                const canvas = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-canvas]");
                const viewport = canvas?.parentElement ?? null;
                const row = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-row="r2"]');
                const stretched = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-stretch"] > [data-frame]');
                const pinned = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-top"] > [data-frame]');
                const end = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-end]");
                if (!canvas || !viewport || !row || !stretched || !pinned || !end) return null;
                const vpRect = viewport.getBoundingClientRect();
                const vpInnerBottom = vpRect.bottom - Number.parseFloat(getComputedStyle(viewport).paddingBottom);
                const canvasRect = canvas.getBoundingClientRect();
                const rowRect = row.getBoundingClientRect();
                const endRect = end.getBoundingClientRect();
                return {
                    scrolls: viewport.scrollHeight > viewport.clientHeight + 1,
                    canvasFillsViewport: Math.abs(canvasRect.bottom - vpInnerBottom) <= 1.5,
                    rowGrew: Math.round(rowRect.height) > 300,
                    stretchFillsRow: Math.abs(stretched.getBoundingClientRect().height - rowRect.height) <= 1.5,
                    topHeight: Math.round(pinned.getBoundingClientRect().height),
                    endBelowRow: endRect.top >= rowRect.bottom - 1,
                    endVisible: endRect.bottom <= vpRect.bottom + 1.5,
                };
            });
            await expect.poll(readCanvas).toEqual({
                scrolls: false,
                canvasFillsViewport: true,
                rowGrew: true,
                stretchFillsRow: true,
                topHeight: 160,
                endBelowRow: true,
                endVisible: true,
            });

            // Open Preview and verify both scaled Desktop (1440 in ~1240 frame) and unscaled Tablet (1024).
            await frame.locator("[data-library-shown] [data-studio-preview]").click();
            await settled(page);
            const readPreview = () => frame.evaluate((root) => {
                const main = root.querySelector<HTMLElement>("[data-studio-publish] [data-publish-main]");
                const pFrame = root.querySelector<HTMLElement>("[data-studio-publish] [data-publish-frame]");
                const row = root.querySelector<HTMLElement>('[data-studio-publish] [data-snap-grid-row="r2"]');
                const stretched = root.querySelector<HTMLElement>('[data-studio-publish] [data-snap-grid-cell="f-stretch"]');
                const pinned = root.querySelector<HTMLElement>('[data-studio-publish] [data-snap-grid-cell="f-top"]');
                if (!main || !pFrame || !row || !stretched || !pinned) return null;
                const mainRect = main.getBoundingClientRect();
                const padBottom = Number.parseFloat(getComputedStyle(main).paddingBottom);
                const innerBottom = mainRect.bottom - padBottom;
                const zoom = Number(getComputedStyle(pFrame).zoom) || 1;
                const rowRect = row.getBoundingClientRect();
                const stretchRect = stretched.getBoundingClientRect();
                const topRect = pinned.getBoundingClientRect();
                return {
                    device: pFrame.getAttribute("data-publish-frame"),
                    scrolls: main.scrollHeight > main.clientHeight + 2,
                    reachesBottom: Math.abs(rowRect.bottom - innerBottom) <= 2,
                    rowGrew: rowRect.height / zoom > 300,
                    stretchFillsRow: Math.abs(stretchRect.height - rowRect.height) <= 2,
                    topLogicalHeight: Math.round(topRect.height / zoom),
                };
            });
            await expect.poll(readPreview).toEqual({
                device: "desktop",
                scrolls: false,
                reachesBottom: true,
                rowGrew: true,
                stretchFillsRow: true,
                topLogicalHeight: 160,
            });

            await frame.locator('[data-studio-publish] [data-publish-device="tablet"]').click();
            await settled(page);
            await expect.poll(readPreview).toEqual({
                device: "tablet",
                scrolls: false,
                reachesBottom: true,
                rowGrew: true,
                stretchFillsRow: true,
                topLogicalHeight: 160,
            });

            // Exit Preview and switch to a long page: canvas scrolls and last row stays 240 px.
            await frame.locator("[data-studio-publish] [data-publish-exit]").click();
            await writeCells(LONG_CELLS);
            await settled(page);
            const readLongCanvas = () => frame.evaluate((root) => {
                const viewport = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-canvas]")?.parentElement ?? null;
                const last = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-row="r4"]');
                const tileFrame = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="l-4"] > [data-frame]');
                if (!viewport || !last || !tileFrame) return null;
                return {
                    scrolls: viewport.scrollHeight > viewport.clientHeight + 100,
                    lastHeight: Math.round(last.getBoundingClientRect().height),
                    tileHeight: Math.round(tileFrame.getBoundingClientRect().height),
                };
            });
            await expect.poll(readLongCanvas).toEqual({ scrolls: true, lastHeight: 240, tileHeight: 240 });
        });

        test("F4: a row-spanning through cell reaching into the last row grows with it while row 1 keeps its own height (View and Editor Canvas)", async ({ page }) => {
            const { frame, writeCells } = await openLibrary(page, 1240);
            await writeCells([
                tile("f-reach", "r1", 4n, undefined, top, "shift_roster", "r2"),
                tile("f-first", "r1", 8n, 180n, top, "revenue_trend"),
                tile("f-last", "r2", 8n, 200n, stretch, "orders_by_week"),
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
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 1,
                    firstHeight: Math.round(fRect.height),
                    lastGrew: Math.round(lRect.height) > 350,
                    lastReachesBottom: Math.abs(lRect.bottom - innerBottom) <= 1.5,
                    reachAlignedTop: Math.abs(rRect.top - fRect.top) <= 1.5,
                    reachAlignedBottom: Math.abs(rRect.bottom - lRect.bottom) <= 1.5,
                };
            });
            await expect.poll(readViewRun).toEqual({
                scrolls: false,
                firstHeight: 180,
                lastGrew: true,
                lastReachesBottom: true,
                reachAlignedTop: true,
                reachAlignedBottom: true,
            });

            // Switch to Edit and verify the same run geometry on the editor canvas.
            await frame.locator("[data-library-shown]").getByRole("radio", { name: /^Edit\b/ }).click();
            await settled(page);
            const readCanvasRun = () => frame.evaluate((root) => {
                const viewport = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-canvas]")?.parentElement ?? null;
                const reach = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-reach"] > [data-frame]');
                const first = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-first"] > [data-frame]');
                const last = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-tile="f-last"] > [data-frame]');
                const end = root.querySelector<HTMLElement>("[data-library-shown] [data-snap-grid-end]");
                if (!viewport || !reach || !first || !last || !end) return null;
                const vpRect = viewport.getBoundingClientRect();
                const rRect = reach.getBoundingClientRect();
                const fRect = first.getBoundingClientRect();
                const lRect = last.getBoundingClientRect();
                const endRect = end.getBoundingClientRect();
                return {
                    scrolls: viewport.scrollHeight > viewport.clientHeight + 1,
                    firstHeight: Math.round(fRect.height),
                    lastGrew: Math.round(lRect.height) > 260,
                    reachAlignedTop: Math.abs(rRect.top - fRect.top) <= 1.5,
                    reachAlignedBottom: Math.abs(rRect.bottom - lRect.bottom) <= 1.5,
                    endVisible: endRect.top >= lRect.bottom - 1 && endRect.bottom <= vpRect.bottom + 1.5,
                };
            });
            await expect.poll(readCanvasRun).toEqual({
                scrolls: false,
                firstHeight: 180,
                lastGrew: true,
                reachAlignedTop: true,
                reachAlignedBottom: true,
                endVisible: true,
            });
        });
    });

    test.describe("in a phone's frame", { tag: "@mobile" }, () => {
        test("F5: mobile View, Phone Editor Canvas, and Phone Preview grow a short last row to fill leftover height, and scroll normally on a long page", async ({ page }) => {
            const { frame, writeCells } = await openLibrary(page);
            await writeCells([tile("f-stretch", "r1", 12n, 260n, stretch, "orders_by_week")]);
            await card(frame, "Regional rollup").locator("[data-library-primary]").click();
            await settled(page);

            // Phone View
            const readMobileView = () => frame.evaluate((root) => {
                const scroller = root.querySelector<HTMLElement>("[data-studio-page-frame]");
                const cell = root.querySelector<HTMLElement>('[data-library-shown] [data-snap-grid-cell="f-stretch"]');
                if (!scroller || !cell) return null;
                const innerBottom = scroller.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(scroller).paddingBottom);
                const cRect = cell.getBoundingClientRect();
                return {
                    scrolls: scroller.scrollHeight > scroller.clientHeight + 1,
                    grew: Math.round(cRect.height) > 500,
                    reachesBottom: Math.abs(cRect.bottom - innerBottom) <= 1.5,
                };
            });
            await expect.poll(readMobileView).toEqual({ scrolls: false, grew: true, reachesBottom: true });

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
                    grew: Math.round(fRect.height) > 350,
                    addVisible: aRect.top >= fRect.bottom - 1 && aRect.bottom <= sRect.bottom + 1.5,
                };
            });
            await expect.poll(readMobileCanvas).toEqual({ scrolls: false, grew: true, addVisible: true });

            // Open Phone Preview
            await frame.locator("[data-library-shown] [data-studio-preview]").click();
            await settled(page);
            const readMobilePreview = () => frame.evaluate((root) => {
                const body = root.querySelector<HTMLElement>("[data-publish-phone] [data-tab=page]");
                const cell = root.querySelector<HTMLElement>('[data-publish-phone] [data-snap-grid-cell="f-stretch"]');
                if (!body || !cell) return null;
                const cRect = cell.getBoundingClientRect();
                return {
                    scrolls: body.scrollHeight > body.clientHeight + 1,
                    grew: Math.round(cRect.height) > 350,
                };
            });
            await expect.poll(readMobilePreview).toEqual({ scrolls: false, grew: true });

            // Long page in mobile View: scrolls and keeps last tile at 240 px.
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
