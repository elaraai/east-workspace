/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A tile's height on the snap grid, measured in a real browser over the
 * Studio's builder and its page of visuals:
 *
 *  - H1 a tile's height handle makes it taller, and its row with it — in a
 *    room that holds the page, a height in px holds whatever its row's (L7,
 *    L15): 240 dragged down 120
 *    stands at 360. Typed 480 in the Layout inspector it stands at 480 (L17),
 *    and its handle makes it shorter again: dragged up 160 it stands at 320,
 *    up 80 more at 240, its plot taking each height. The Layout tab's amount, under a Fixed or a Share
 *    size, is a field 32 px tall and as wide as the strip of kinds over it;
 *    under Content (H5) there is none.
 *  - H2 a tile a share of 100 high is as tall as its row (L2): beside that
 *    tile, the list — made a share of 100 high, from the 240 it measures
 *    (L16) — stands at the row's 480, 320 and 240 with it.
 *  - H3 the page draws the same: beside a taller tile of its row, a tile a
 *    share of 100 high stands as tall as the row, its plot with it (L2).
 *  - H4 a content-height deck, table (records, summary, pivot) or list with
 *    many items on a page stays bounded at 400 px and scrolls inside its tile,
 *    short collections and empty/unconfigured states stay snug, and one a
 *    share of 100 high beside a taller sibling is as tall as its row.
 *  - H5 in the builder, a content-height deck, table or list with many items
 *    stays bounded at 400 px and scrolls inside its tile, can be dragged
 *    shorter via its height handle and taller past its row's room across
 *    (L7, L15), honours fixed heights typed in the Layout inspector (with
 *    zero jump between Content and 400 px), and picks up the
 *    160 px least height when a chart is switched to a deck.
 *  - H6 on a phone (390 px), the page one column (L8), tall content-height and
 *    160 px scrollable visuals stay bounded and scroll (even if `useTileGrows`
 *    releases a short fixed height), short tiles and the Support desk's list
 *    stay snug, and `SnapGridPhoneCanvas` bounds content-height tiles too.
 *
 * Every measurement is taken from the laid-out page.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test studio-heights --project desktop --project mobile`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { PatchType, SortedMap, compareFor, diffFor, encodeBeast2For, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Studio } from "@elaraai/e3-ui";
import * as studio from "@elaraai/e3-ui/examples/studio/studio";
import { installE3Faults, mutateE3 } from "./e3-faults";
import { test } from "./kept-page";
import { settled } from "./settle";
import { HASH as VISUALS_HASH, openVisuals, writeVisuals, type Cells } from "./studio-visuals-page";

/** The showcase's builder over a page whose second row is a chart, 240 tall, beside a list, 240 tall (#1962). */
const HASH = "e3/studio/studio/studioContent";
/** The showcase's deck builder over the plant floor's readings. */
const DECK_BUILDER_HASH = "e3/studio/studio/studioDeckBuilder";

const vis = Studio.visual;
/** A size of a placement. */
type Size = Cells[number]["width"];
/** The whole of a group's room. */
const FULL: Size = variant("share", 100.0);
/** A placement's content's own height. */
const CONTENT: Size = variant("content", null);
/** A share of a group's room, in percent. */
const share = (p: number): Size => variant("share", p);
/** A size in px. */
const fixed = (px: bigint): Size => variant("fixed", px);
/** A row: a group laying its placements out across, on the page, as tall as its tallest (L2). */
const row = (key: string): Cells[number] => ({ key, parent: none, width: FULL, height: CONTENT, title: none, content: variant("group", variant("across", null)) });

/** What is read of the builder's second row: its height, the chart's frame and plot, and the list's frame and rows. */
interface RowRead {
    readonly row: number;
    readonly chart: { readonly frame: number; readonly plot: number };
    readonly list: { readonly frame: number; readonly rows: number };
}

/**
 * Opens the builder, its second row drawn, at rest.
 *
 * @param page - The browser's page
 * @returns The showcase's entry
 */
async function openBuilder(page: Page): Promise<Locator> {
    await page.goto(`/?theme=light#${HASH}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HASH}"]`) });
    await entry.scrollIntoViewIfNeeded();
    await expect(entry.locator('[data-snap-grid-tile="s-revenue"] [data-studio-chart] svg').first()).toBeVisible({ timeout: 30_000 });
    await expect(entry.locator('[data-snap-grid-tile="s-top"] [data-studio-list]')).toBeVisible({ timeout: 30_000 });
    await settled(page);
    return entry;
}

/** The builder's second row, as it is laid out. */
function readRow(entry: Locator): Promise<RowRead> {
    return entry.evaluate((root): RowRead => {
        const height = (el: Element | null): number => (el === null ? -1 : Math.round(el.getBoundingClientRect().height));
        const chart = root.querySelector('[data-snap-grid-tile="s-revenue"]')!;
        const list = root.querySelector('[data-snap-grid-tile="s-top"]')!;
        // On the canvas a group's box stands at its tiles' visible extent.
        return {
            row: height(root.querySelector('[data-snap-grid-rows] [data-snap-grid-group="r2"]')),
            chart: { frame: height(chart.firstElementChild), plot: height(chart.querySelector("[data-studio-chart] svg")) },
            list: { frame: height(list.firstElementChild), rows: height(list.querySelector("[data-studio-list]")) },
        };
    });
}

/** The Layout tab's amount field for a size, against the strip of its kinds over it. */
interface AmountRead {
    /** Whether it starts where the strip does and is as wide. */
    readonly spans: boolean;
    /** Its height, in px. */
    readonly height: number;
    /** Where its words start. */
    readonly align: string;
}

/**
 * Reads the Layout tab's amount field for a size: `null` where it draws none.
 *
 * @param scope - The builder, or the entry holding it
 * @param axis - The size
 * @returns The field, against its strip
 */
function readAmount(scope: Locator, axis: "width" | "height"): Promise<AmountRead | null> {
    return scope.evaluate((root, axis): AmountRead | null => {
        const layout = root.querySelector("[data-inspector='layout']")!;
        const field = layout.querySelector(`input[data-inspector-amount="${axis}"]`);
        if (field === null) return null;
        const strip = layout.querySelector(`[data-seg-strip="${axis}-kind"]`)!.getBoundingClientRect();
        const b = field.getBoundingClientRect();
        return {
            spans: Math.abs(b.left - strip.left) <= 0.5 && Math.abs(b.width - strip.width) <= 0.5,
            height: Math.round(b.height),
            align: getComputedStyle(field).textAlign,
        };
    }, axis);
}

/** A Share's or a Fixed size's amount field: as wide as its strip, the input's own 32 px, its words from its start. */
const SPANS_STRIP: AmountRead = { spans: true, height: 32, align: "start" };

/**
 * Presses the selected tile's height handle and drags it — scrolled to first,
 * as a person reaches it: the canvas scrolls, and a tile dragged taller can
 * leave its handle under the canvas's fold (the page's starting filters stand
 * in a band over the grid, #1673), where a press at its place lands on what
 * shows there instead.
 *
 * @param page - The browser's page
 * @param entry - The showcase's entry
 * @param by - How far down, in px; negative drags up
 */
async function holdHeight(page: Page, entry: Locator, by: number): Promise<void> {
    const handle = entry.locator("[data-snap-grid-tile][data-selected] [data-handle=height]");
    await handle.scrollIntoViewIfNeeded();
    await settled(page);
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let step = 1; step <= 12; step++) await page.mouse.move(x, y + (by * step) / 12);
}

test.describe("A tile's height on the snap grid", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "read once, at the desktop width");

    test("H1, H2: a tile's height handle makes it taller and its row with it, a height typed taller still and the handle shorter again, its plot following — and the tile a share of 100 high beside it stands as tall as the row throughout (L2, L7, L15, L16, L17)", async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 1700 });
        const entry = await openBuilder(page);
        // Give the builder the full desktop width so the inspector pane stays pinned open beside the canvas, and a frame
        // tall enough for the page at its tallest: in a shorter one its heights in px give way together (L7), which
        // `studio-fill.spec.ts` reads (F7).
        await entry.locator("[data-studio-builder]").first().evaluate((root) => {
            (root as HTMLElement).style.width = "1440px";
            Object.assign(root.parentElement!.style, { height: "1500px", minHeight: "0" });
        });
        await settled(page);
        expect(await entry.locator("[data-snap-grid-canvas]").first().evaluate((el) => el.parentElement!.scrollHeight - el.parentElement!.clientHeight), "the canvas's room holds the page").toBe(0);
        // The list made a share of 100 high: the share it measures of its row (L16).
        await entry.locator('[data-snap-grid-tile="s-top"]').click({ position: { x: 30, y: 60 } });
        await settled(page);
        await entry.getByRole("tab", { name: "Layout" }).click();
        await settled(page);
        // Its Fixed 240's amount, then its Share's: each field as wide as the strip over it.
        await expect.poll(() => readAmount(entry, "height"), { message: "a Fixed size's amount spans its strip" }).toEqual(SPANS_STRIP);
        await entry.locator('[data-seg-strip="height-kind"] [data-seg="share"]').click();
        await settled(page);
        await expect(entry.locator('input[data-inspector-amount="height"]')).toHaveValue("100%");
        await expect.poll(() => readAmount(entry, "height"), { message: "a Share's amount spans its strip" }).toEqual(SPANS_STRIP);
        const rest = await readRow(entry);
        expect([rest.row, rest.chart.frame, rest.list.frame], "at rest the row and its two tiles are 240").toEqual([240, 240, 240]);

        await entry.locator('[data-snap-grid-tile="s-revenue"]').click({ position: { x: 30, y: 60 } });
        await settled(page);

        // Down 120: the chart is 360, held and let go — a height in px holds, and its row is as tall as it (L7, L15).
        const taller: RowRead = {
            row: 360,
            chart: { frame: 360, plot: rest.chart.plot + 120 },
            list: { frame: 360, rows: rest.list.rows + 120 },
        };
        await holdHeight(page, entry, 120);
        await expect.poll(() => readRow(entry), { message: "held 120 down" }).toEqual(taller);
        await page.mouse.up();
        await settled(page);
        await expect.poll(() => readRow(entry), { message: "let go, 360" }).toEqual(taller);

        // 480 typed in the Layout inspector (L17): the chart is 480, and the stretched list with it (L2).
        const amount = entry.locator('input[data-inspector-amount="height"]');
        await entry.getByRole("tab", { name: "Layout" }).click();
        await settled(page);
        await amount.click();
        await amount.fill("480");
        await amount.press("Enter");
        await settled(page);
        await expect(amount).toHaveValue("480 px");
        await expect.poll(() => readRow(entry), { message: "typed 480" }).toEqual({
            row: 480,
            chart: { frame: 480, plot: rest.chart.plot + 240 },
            list: { frame: 480, rows: rest.list.rows + 240 },
        });

        // Back up 160: 320 — a height above its content's own stands where it is dragged to.
        await holdHeight(page, entry, -160);
        await page.mouse.up();
        await settled(page);
        await expect.poll(() => readRow(entry), { message: "dragged back up to 320" }).toEqual({
            row: 320,
            chart: { frame: 320, plot: rest.chart.plot + 80 },
            list: { frame: 320, rows: rest.list.rows + 80 },
        });

        // Up to 240 again: the row is as it began, the list at its own height.
        await holdHeight(page, entry, -80);
        await page.mouse.up();
        await settled(page);
        await expect.poll(() => readRow(entry), { message: "dragged back up to 240" }).toEqual(rest);
    });

    test("H3: on the page a tile a share of 100 high stands as tall as a taller tile of its row, its plot with it (L2)", async ({ page }) => {
        // The page is written through e3 in the page, whose hook goes in before it loads.
        await installE3Faults(page);
        const grid = await openVisuals(page, "light");
        // The page given 1200px, wide enough for the row's two tiles to stand side by side: it lays itself out to its own box's width (#1962).
        await grid.evaluate((root) => { const el = root as HTMLElement; el.style.width = "1200px"; el.style.maxWidth = "1200px"; });
        const read = () => grid.evaluate((root) => {
            const height = (el: Element | null): number => (el === null ? -1 : Math.round(el.getBoundingClientRect().height));
            const beside = root.querySelector('[data-snap-grid-cell="v-customers"]')!;
            const row = root.querySelector<HTMLElement>('[data-snap-grid-group="r2"]')!;
            // A group's box is its tiles' visible extent and the gap, half of it each side (L3).
            const gap = Number.parseFloat(getComputedStyle(row).getPropertyValue("--snap-grid-gap"));
            return { row: height(row) - gap, cell: height(beside), plot: height(beside.querySelector("[data-studio-chart] svg")) };
        });
        // As seeded, the second row's two tiles are each 240 high.
        await expect.poll(async () => { const at = await read(); return [at.row, at.cell]; }, { message: "side by side, the row and the tile are 240" }).toEqual([240, 240]);
        await settled(page);
        const rest = await read();
        // The months 400 high beside the customers made a share of 100 high: the row is 400, and the customers with it.
        await writeVisuals(page, (seeded) => ({
            ...seeded,
            cells: seeded.cells.map((cell) => (cell.key === "v-months" ? { ...cell, height: fixed(400n) } : cell.key === "v-customers" ? { ...cell, height: FULL } : cell)),
        }));
        // Once the page has heard the write, up to 5 s on (`mutateE3`).
        await expect.poll(read, { timeout: 15_000 }).toEqual({ row: 400, cell: 400, plot: rest.plot + 160 });
    });

    test("H4: on a page, auto-height decks, tables and lists with many items stay bounded at 400px and scroll inside their tile, short and empty ones stay snug, and a stretched one fills a taller row", async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 1100 });
        await installE3Faults(page);
        await page.goto(`/?theme=light#${VISUALS_HASH}`);
        await page.waitForSelector("header", { timeout: 20_000 });
        const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${VISUALS_HASH}"]`) });
        await entry.scrollIntoViewIfNeeded();
        const grid = entry.locator("[data-snap-grid]").first();
        await expect(grid).toBeVisible({ timeout: 20_000 });

        const day = vis.group("ordered_at", { bucket: "day" });
        const week = vis.group("ordered_at", { bucket: "week" });
        const cells: Cells = [
            // Tall content-height scrollable visuals, in rows as tall as their tallest (L2).
            row("r1"),
            { key: "auto-deck", parent: some("r1"), width: share(50), height: CONTENT, title: some("Weekly deck"),
                content: vis.of("orders", vis.deck({ item: week, caption: "region", values: [vis.sum("revenue"), vis.count()] })) },
            { key: "auto-records", parent: some("r1"), width: share(50), height: CONTENT, title: some("All records"),
                content: vis.of("orders", vis.records({ columns: ["ordered_at", "customer", "region", "revenue", "units"], sort: "ordered_at", descending: true })) },
            row("r2"),
            { key: "auto-summary", parent: some("r2"), width: share(33.33), height: CONTENT, title: some("Daily summary"),
                content: vis.of("orders", vis.summary({ rows: [day], values: [vis.sum("revenue"), vis.count()], total: true })) },
            { key: "auto-pivot", parent: some("r2"), width: share(33.33), height: CONTENT, title: some("Daily pivot"),
                content: vis.of("orders", vis.pivot({ rows: day, columns: vis.group("category"), value: vis.sum("revenue"), heat: true })) },
            { key: "auto-list", parent: some("r2"), width: share(33.34), height: CONTENT, title: some("Daily list"),
                content: vis.of("orders", vis.list({ item: vis.group("ordered_at", { bucket: "day", sort: "high" }), values: [vis.sum("revenue")], bar: true })) },
            // Short content-height scrollable visuals: stay snug to their 3 categories with no scrollbar.
            row("r3"),
            { key: "short-list", parent: some("r3"), width: share(25), height: CONTENT, title: some("Categories"),
                content: vis.of("orders", vis.list({ item: vis.group("category", { sort: "high" }), values: [vis.sum("revenue")] })) },
            { key: "short-deck", parent: some("r3"), width: share(25), height: CONTENT, title: some("Category cards"),
                content: vis.of("orders", vis.deck({ item: vis.group("category"), values: [vis.sum("revenue")] })) },
            { key: "short-summary", parent: some("r3"), width: share(25), height: CONTENT, title: some("Category summary"),
                content: vis.of("orders", vis.summary({ rows: [vis.group("category", { sort: "high" })], values: [vis.sum("revenue"), vis.count()] })) },
            { key: "short-pivot", parent: some("r3"), width: share(25), height: CONTENT, title: some("Category pivot"),
                content: vis.of("orders", vis.pivot({ rows: vis.group("category"), columns: vis.group("region"), value: vis.sum("revenue"), heat: true })) },
            // Non-data state (unconfigured Deck) at its content's height: stays snug, never stretched to 400px.
            { key: "empty-stretch", parent: none, width: share(50), height: CONTENT, title: some("Unconfigured deck"),
                content: vis.of("orders", vis.deck({ item: vis.group(""), values: [] })) },
            // A deck a share of 100 high beside a taller 520px sibling: as tall as its row, 520px, and still scrolls (L2).
            row("r5"),
            { key: "tall-sibling", parent: some("r5"), width: share(50), height: fixed(520n), title: some("Tall chart"),
                content: vis.of("orders", vis.column({ x: vis.group("region"), values: [vis.sum("revenue")] })) },
            { key: "stretch-deck", parent: some("r5"), width: share(50), height: FULL, title: some("Stretched deck"),
                content: vis.of("orders", vis.deck({ item: week, caption: "region", values: [vis.sum("revenue")] })) },
        ];
        await writeVisuals(page, (seeded) => ({ ...seeded, cells, filters: [] }));
        // The page given 1280px: it lays itself out to its own box's width (#1962).
        await grid.evaluate((root) => { const el = root as HTMLElement; el.style.width = "1280px"; el.style.maxWidth = "1280px"; });

        // Wait for every visual to finish rendering its rows / cards / plot / empty state.
        await expect.poll(() => grid.evaluate((root) => ({
            deck: root.querySelectorAll('[data-snap-grid-cell="auto-deck"] [data-studio-deck-card]').length > 20,
            records: root.querySelectorAll('[data-snap-grid-cell="auto-records"] tbody tr').length > 0,
            summary: root.querySelectorAll('[data-snap-grid-cell="auto-summary"] tbody tr').length > 0,
            pivot: root.querySelectorAll('[data-snap-grid-cell="auto-pivot"] [data-slot="rowHeaderName"]').length > 0,
            list: root.querySelectorAll('[data-snap-grid-cell="auto-list"] [data-studio-list-row]').length === 50,
            shortList: root.querySelectorAll('[data-snap-grid-cell="short-list"] [data-studio-list-row]').length === 3,
            shortDeck: root.querySelectorAll('[data-snap-grid-cell="short-deck"] [data-studio-deck-card]').length === 3,
            shortSummary: root.querySelectorAll('[data-snap-grid-cell="short-summary"] tbody tr').length === 3,
            shortPivot: root.querySelectorAll('[data-snap-grid-cell="short-pivot"] [data-slot="rowHeaderName"]').length === 3,
            emptyStretch: root.querySelectorAll('[data-snap-grid-cell="empty-stretch"] [data-studio-visual="empty"]').length === 1,
            tallChart: root.querySelectorAll('[data-snap-grid-cell="tall-sibling"] [data-studio-chart] svg').length > 0,
            stretchDeck: root.querySelectorAll('[data-snap-grid-cell="stretch-deck"] [data-studio-deck-card]').length > 20,
        })), { timeout: 60_000 }).toEqual({
            deck: true, records: true, summary: true, pivot: true, list: true,
            shortList: true, shortDeck: true, shortSummary: true, shortPivot: true,
            emptyStretch: true, tallChart: true, stretchDeck: true,
        });
        await settled(page);

        const inspectScroll = (key: string) => grid.evaluate((root, cellKey) => {
            const cell = root.querySelector<HTMLElement>(`[data-snap-grid-cell="${cellKey}"]`)!;
            const tile = cell.querySelector<HTMLElement>("[data-studio-visual-tile]")!;
            const scroller = cell.querySelector<HTMLElement>("[data-deck-cards], [data-table-scroll], [data-virtual-rows]")
                ?? cell.querySelector<HTMLElement>("[data-studio-list] > :first-child")!;
            scroller.scrollTop = scroller.scrollHeight;
            const moved = scroller.scrollTop;
            scroller.scrollTop = 0;
            return {
                cellHeight: Math.round(cell.getBoundingClientRect().height),
                tileHeight: Math.round(tile.getBoundingClientRect().height),
                overflowY: getComputedStyle(scroller).overflowY,
                overflows: scroller.scrollHeight > scroller.clientHeight + 1,
                scrollsSubstantially: scroller.scrollHeight > scroller.clientHeight + 50,
                moved: moved > 0,
            };
        }, key);

        for (const key of ["auto-deck", "auto-records", "auto-summary", "auto-pivot", "auto-list"] as const) {
            const info = await inspectScroll(key);
            expect(info.cellHeight, `${key} lands on exact 400px outer auto cap`).toBe(400);
            expect(["auto", "scroll"], `${key} has a scrollable container`).toContain(info.overflowY);
            expect(info.scrollsSubstantially, `${key} overflows vertically inside its bounded scroller`).toBe(true);
            expect(info.moved, `${key} actually scrolls down`).toBe(true);
        }

        // Short list, deck, summary and pivot stay snug without collapsing or triggering any scrollbar.
        for (const key of ["short-list", "short-deck", "short-summary", "short-pivot"] as const) {
            const shortInfo = await inspectScroll(key);
            expect(shortInfo.cellHeight, `${key} stays visible (not collapsed)`).toBeGreaterThan(120);
            expect(shortInfo.cellHeight, `${key} stays snug below the 400px auto cap`).toBeLessThan(360);
            expect(shortInfo.overflows, `${key} does not overflow vertically`).toBe(false);
            expect(shortInfo.moved, `${key} does not scroll`).toBe(false);
        }

        // Unconfigured stretched scrollable visual stays compact (not forced to 400px).
        const emptyHeight = await grid.evaluate((root) => Math.round(root.querySelector<HTMLElement>('[data-snap-grid-cell="empty-stretch"]')!.getBoundingClientRect().height));
        expect(emptyHeight, "empty stretched deck stays snug instead of stretching to 400px").toBeLessThan(320);

        // Stretched auto-height deck beside a 520px sibling stretches to fill all 520px (minus 2px frame border) and still scrolls.
        const stretchedInfo = await inspectScroll("stretch-deck");
        expect(stretchedInfo.cellHeight, "stretched cell matches 520px sibling").toBe(520);
        expect(stretchedInfo.tileHeight, "stretched tile fills its 520px cell inside the 1px frame border").toBeGreaterThanOrEqual(518);
        expect(stretchedInfo.scrollsSubstantially, "stretched deck scrolls inside 520px").toBe(true);
        expect(stretchedInfo.moved, "stretched deck actually scrolls down").toBe(true);
    });

    test("H5: in the builder, auto-height decks, tables and lists stay bounded at 400px with scrollbars, can be dragged shorter and taller, honour Layout inspector heights, and pick up the 160px floor on kind switch", async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 1100 });
        await installE3Faults(page);
        await page.goto(`/?theme=light#${DECK_BUILDER_HASH}`);
        await page.waitForSelector("header", { timeout: 20_000 });
        const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${DECK_BUILDER_HASH}"]`) });
        await entry.scrollIntoViewIfNeeded();
        const builder = entry.locator("[data-studio-builder]").first();
        await expect(builder.locator("[data-snap-grid-tile]").first()).toBeVisible({ timeout: 30_000 });
        // Give the builder the full desktop width so the inspector pane stays pinned open beside the canvas.
        await builder.evaluate((root) => { (root as HTMLElement).style.width = "1440px"; });

        // Replace the builder's Lines page with content-height Deck, Records, Summary, Pivot, List and Chart tiles.
        const { type, name, default: seeded } = studio.studioDeckBuilderPages;
        if (seeded === undefined) throw new Error("studioDeckBuilderPages must be seeded");
        type Key = ValueTypeOf<typeof Studio.Types.Key>;
        type Entry = ValueTypeOf<typeof Studio.Types.Entry>;
        const keyOrder = compareFor(Studio.Types.Key);
        const before = new SortedMap<Key, Entry>(seeded, keyOrder);
        const builderCells: Cells = [
            row("r1"),
            { key: "b-deck", parent: some("r1"), width: share(50), height: CONTENT, title: some("Lines deck"),
                content: vis.of("lines", vis.deck({
                    item: vis.group("line"), caption: "team",
                    values: [vis.mean("temperature", { label: "Temp" }), vis.mean("rate", { label: "Rate" })],
                    fill: vis.mean("load", { label: "Load", goal: 1, format: "percent" }),
                    group: "team", layout: "list",
                })) },
            { key: "b-records", parent: some("r1"), width: share(50), height: CONTENT, title: some("All readings"),
                content: vis.of("lines", vis.records({ columns: ["read_at", "line", "team", "state", "temperature", "rate"], sort: "read_at" })) },
            row("r2"),
            { key: "b-summary", parent: some("r2"), width: share(33.33), height: CONTENT, title: some("Readings summary"),
                content: vis.of("lines", vis.summary({ rows: [vis.group("line"), vis.group("read_at", { bucket: "hour" })], values: [vis.mean("temperature"), vis.mean("rate")], total: true })) },
            { key: "b-pivot", parent: some("r2"), width: share(33.33), height: CONTENT, title: some("Readings pivot"),
                content: vis.of("lines", vis.pivot({ rows: vis.group("line"), columns: vis.group("read_at", { bucket: "hour" }), value: vis.mean("temperature"), heat: true })) },
            { key: "b-list", parent: some("r2"), width: share(33.34), height: CONTENT, title: some("Lines list"),
                content: vis.of("lines", vis.list({ item: vis.group("line", { sort: "high" }), caption: "team", values: [vis.mean("temperature"), vis.mean("rate")], bar: true })) },
            { key: "b-chart", parent: none, width: share(50), height: CONTENT, title: some("Temperature by line"),
                content: vis.of("lines", vis.column({ x: vis.group("line"), values: [vis.mean("temperature")] })) },
        ];
        const after = new SortedMap<Key, Entry>([...before].map(([key, item]): [Key, Entry] => {
            if (item.kind.type !== "page") return [key, item];
            const written = { title: item.draft.title, cells: builderCells, filters: [] };
            return [key, { ...item, draft: written, live: some({ version: 2n, page: written }) }];
        }), keyOrder);
        await mutateE3(page, "studio", name, "patch", [encodeBeast2For(PatchType(type))(diffFor(type)(before, after))]);

        // Wait for all 6 tiles to finish rendering data.
        await expect.poll(() => builder.evaluate((root) => ({
            deck: root.querySelectorAll('[data-snap-grid-tile="b-deck"] [data-studio-deck-card]').length === 6,
            records: root.querySelectorAll('[data-snap-grid-tile="b-records"] tbody tr').length > 0,
            summary: root.querySelectorAll('[data-snap-grid-tile="b-summary"] tbody tr').length > 0,
            pivot: root.querySelectorAll('[data-snap-grid-tile="b-pivot"] [data-slot="rowHeaderName"]').length === 6,
            list: root.querySelectorAll('[data-snap-grid-tile="b-list"] [data-studio-list-row]').length === 6,
            chart: root.querySelectorAll('[data-snap-grid-tile="b-chart"] [data-studio-chart] svg').length > 0,
        })), { timeout: 60_000 }).toEqual({
            deck: true, records: true, summary: true, pivot: true, list: true, chart: true,
        });
        await settled(page);

        const readTile = (key: string) => builder.evaluate((root, tileKey) => {
            const tile = root.querySelector<HTMLElement>(`[data-snap-grid-tile="${tileKey}"]`)!;
            const frame = tile.firstElementChild as HTMLElement;
            const scroller = tile.querySelector<HTMLElement>("[data-deck-cards], [data-table-scroll], [data-virtual-rows]")
                ?? tile.querySelector<HTMLElement>("[data-studio-list] > :first-child");
            let moved = false;
            if (scroller !== null) {
                scroller.scrollTop = scroller.scrollHeight;
                moved = scroller.scrollTop > 0;
                scroller.scrollTop = 0;
            }
            return {
                frame: Math.round(frame.getBoundingClientRect().height),
                overflowY: scroller === null ? "none" : getComputedStyle(scroller).overflowY,
                scrolls: scroller !== null && scroller.scrollHeight > scroller.clientHeight + 1,
                moved,
            };
        }, key);

        // 1. Auto-height Deck, Records, and Summary tiles land on exact 400px and actually scroll inside their frame.
        for (const key of ["b-deck", "b-records", "b-summary"] as const) {
            const rest = await readTile(key);
            expect(rest.frame, `${key} lands on exact 400px auto height`).toBe(400);
            expect(["auto", "scroll"], `${key} has scrollable overflowY`).toContain(rest.overflowY);
            expect(rest.scrolls, `${key} overflows inside its bounded frame`).toBe(true);
            expect(rest.moved, `${key} actually scrolls down`).toBe(true);
        }

        // Helper to select a tile cleanly by clicking its eyebrow strip.
        const selectTile = async (key: string) => {
            const head = builder.locator(`[data-snap-grid-tile="${key}"] [data-studio-visual-head]`);
            await head.scrollIntoViewIfNeeded();
            await head.click({ position: { x: 24, y: 18 } });
            await expect(builder.locator(`[data-snap-grid-tile="${key}"][data-selected]`)).toBeVisible();
            await settled(page);
        };

        // Helper to set a height in the Layout inspector: Fixed and its px typed, or Content.
        const amount = builder.locator('input[data-inspector-amount="height"]');
        const setInspectorHeight = async (height: number | "content") => {
            await builder.getByRole("tab", { name: "Layout" }).click();
            await settled(page);
            const kind = builder.locator(`[data-seg-strip="height-kind"] [data-seg="${height === "content" ? "content" : "fixed"}"]`);
            if (await kind.getAttribute("aria-pressed") !== "true") await kind.click();
            if (height !== "content") {
                await amount.click();
                await amount.fill(String(height));
                await amount.press("Enter");
            }
            await settled(page);
        };

        // 2. Deck: drag UP to 240px, drag DOWN 280px to 520px, past its row's 400px (L7, L15), Fixed 520px typed, Fixed 400px
        // (matches Content with zero 2px step), 160px, then Content.
        await selectTile("b-deck");
        await holdHeight(page, entry, -160);
        await expect.poll(() => readTile("b-deck"), { message: "deck shrinks while dragging up" }).toMatchObject({ frame: 240, scrolls: true, moved: true });
        await page.mouse.up();
        await settled(page);
        await expect.poll(() => readTile("b-deck"), { message: "deck holds 240 after release" }).toMatchObject({ frame: 240, scrolls: true, moved: true });

        await holdHeight(page, entry, 280);
        await page.mouse.up();
        await settled(page);
        await expect.poll(() => readTile("b-deck"), { message: "deck grows from pinned 240 to 520, past its row's 400 (L7, L15)" }).toMatchObject({ frame: 520 });

        await setInspectorHeight(520);
        await expect.poll(() => readTile("b-deck"), { message: "deck holds a typed 520 px" }).toMatchObject({ frame: 520 });

        await setInspectorHeight(400);
        await expect.poll(() => readTile("b-deck"), { message: "fixed 400 px matches the content height to the pixel" }).toMatchObject({ frame: 400, scrolls: true, moved: true });

        await setInspectorHeight(160);
        await expect.poll(() => readTile("b-deck"), { message: "deck honours 160 px from Layout inspector" }).toMatchObject({ frame: 160, scrolls: true, moved: true });
        await expect(amount).toHaveValue("160 px");

        await setInspectorHeight("content");
        await expect.poll(() => readTile("b-deck"), { message: "deck returns to exact 400px bounded content height" }).toMatchObject({ frame: 400, scrolls: true, moved: true });
        // A size of Content holds no amount: no field under its strip.
        await expect(amount).toHaveCount(0);
        expect(await readAmount(builder, "height"), "Content draws no amount field").toBeNull();

        // 3. Records, Summary, Pivot, and List: each can be dragged shorter to 240px and scrolled inside it, and honours 160 px in Inspector.
        for (const key of ["b-records", "b-summary", "b-pivot", "b-list"] as const) {
            await selectTile(key);
            const rest = await readTile(key);
            await holdHeight(page, entry, -(rest.frame - 240));
            await page.mouse.up();
            await settled(page);
            await expect.poll(() => readTile(key), { message: `${key} shrinks to 240 via handle drag` }).toMatchObject({ frame: 240, scrolls: true, moved: true });

            await setInspectorHeight(160);
            await expect.poll(() => readTile(key), { message: `${key} honours 160 px from Layout inspector` }).toMatchObject({ frame: 160, scrolls: true, moved: true });
            await expect(amount).toHaveValue("160 px");
        }

        // 4. Switching a Chart visual to a Deck in Configure takes a deck's least height, 160px (L6).
        await selectTile("b-chart");
        await builder.getByRole("tab", { name: "Configure" }).click();
        await settled(page);
        await builder.locator('[data-configure="view"]').getByRole("button", { name: "Deck" }).click();
        await settled(page);
        await setInspectorHeight(160);
        await expect.poll(() => readTile("b-chart"), { message: "switched chart->deck accepts 160 px in Layout inspector" }).toMatchObject({ frame: 160 });
        await expect(amount).toHaveValue("160 px");
    });
});

test.describe("Scrollable tile heights on mobile", { tag: "@mobile" }, () => {
    test.skip(({ viewport }) => (viewport?.width ?? 1440) >= 600, "phone viewport only");

    test("H6: on a phone, auto-height and 160px scrollable tiles stay bounded, non-last stretched short tiles and Support desk stay snug, and SnapGridPhoneCanvas bounds auto-height tiles", async ({ page }) => {
        // 1. Studio.Page at 390px: tall auto-height tiles cap at 400px, pinned 160px tiles never explode even if useTileGrows fires,
        // and non-last short stretched tiles stay snug.
        await installE3Faults(page);
        await page.goto(`/?theme=light#${VISUALS_HASH}`);
        await page.waitForSelector("header", { timeout: 20_000 });
        const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${VISUALS_HASH}"]`) });
        await entry.scrollIntoViewIfNeeded();
        const grid = entry.locator("[data-snap-grid]").first();
        await expect(grid).toBeVisible({ timeout: 20_000 });

        const week = vis.group("ordered_at", { bucket: "week" });
        const mobileCells: Cells = [
            { key: "m-deck", parent: none, width: share(50), height: CONTENT, title: some("Weekly deck"),
                content: vis.of("orders", vis.deck({ item: week, caption: "region", values: [vis.sum("revenue")] })) },
            { key: "m-short-stretch", parent: none, width: share(50), height: CONTENT, title: some("Short stretched"),
                content: vis.of("orders", vis.list({ item: vis.group("category", { sort: "high" }), values: [vis.sum("revenue")] })) },
            { key: "m-pinned-160", parent: none, width: FULL, height: fixed(160n), title: some("Compact records"),
                content: vis.of("orders", vis.records({ columns: ["ordered_at", "customer", "revenue"], sort: "ordered_at", descending: true })) },
            { key: "m-tail-list", parent: none, width: FULL, height: CONTENT, title: some("Daily list"),
                content: vis.of("orders", vis.list({ item: vis.group("ordered_at", { bucket: "day", sort: "high" }), values: [vis.sum("revenue")], bar: true })) },
        ];
        await writeVisuals(page, (seeded) => ({ ...seeded, cells: mobileCells, filters: [] }));

        await expect.poll(() => grid.evaluate((root) => ({
            deck: root.querySelectorAll('[data-snap-grid-cell="m-deck"] [data-studio-deck-card]').length > 20,
            shortStretch: root.querySelectorAll('[data-snap-grid-cell="m-short-stretch"] [data-studio-list-row]').length === 3,
            pinned: root.querySelectorAll('[data-snap-grid-cell="m-pinned-160"] tbody tr').length > 0,
            tailList: root.querySelectorAll('[data-snap-grid-cell="m-tail-list"] [data-studio-list-row]').length === 50,
        })), { timeout: 60_000 }).toEqual({ deck: true, shortStretch: true, pinned: true, tailList: true });
        await settled(page);

        const mobileRead = await grid.evaluate((root) => {
            const read = (key: string) => {
                const cell = root.querySelector<HTMLElement>(`[data-snap-grid-cell="${key}"]`)!;
                const scroller = cell.querySelector<HTMLElement>("[data-deck-cards], [data-table-scroll], [data-virtual-rows]")
                    ?? cell.querySelector<HTMLElement>("[data-studio-list] > :first-child")!;
                scroller.scrollTop = scroller.scrollHeight;
                const moved = scroller.scrollTop > 0;
                scroller.scrollTop = 0;
                return {
                    height: Math.round(cell.getBoundingClientRect().height),
                    overflows: scroller.scrollHeight > scroller.clientHeight + 1,
                    moved,
                };
            };
            return {
                deck: read("m-deck"),
                shortStretch: read("m-short-stretch"),
                pinned: read("m-pinned-160"),
                tailList: read("m-tail-list"),
            };
        });
        expect(mobileRead.deck, "phone auto-height deck caps at 400px and scrolls").toEqual({ height: 400, overflows: true, moved: true });
        expect(mobileRead.tailList, "phone auto-height list caps at 400px and scrolls").toEqual({ height: 400, overflows: true, moved: true });
        expect(mobileRead.shortStretch.height, "non-last stretched short list stays snug on phone").toBeLessThan(320);
        expect(mobileRead.shortStretch.overflows, "short list does not overflow on phone").toBe(false);
        expect(mobileRead.pinned.height, "160px pinned records never unbounds past 400px even if useTileGrows triggers").toBeLessThanOrEqual(400);
        expect([mobileRead.pinned.overflows, mobileRead.pinned.moved], "160px records scrolls on phone").toEqual([true, true]);

        // 2. studioSupportDesk on phone, one column (L8): d-tickets (5 tickets, a share of 100 high, so its content's height) stays snug (< 340px).
        await page.goto("/?theme=light#e3/studio/studio/studioSupportDesk");
        await page.waitForSelector("header", { timeout: 20_000 });
        const desk = page.locator("[data-index]", { has: page.locator('a[href="#e3/studio/studio/studioSupportDesk"]') });
        await desk.scrollIntoViewIfNeeded();
        await expect(desk.locator('[data-snap-grid-cell="d-tickets"] [data-studio-list-row]').first()).toBeVisible({ timeout: 30_000 });
        await settled(page);
        const ticketsHeight = await desk.evaluate((root) => Math.round(root.querySelector<HTMLElement>('[data-snap-grid-cell="d-tickets"]')!.getBoundingClientRect().height));
        expect(ticketsHeight, "Support desk's short list stays snug on phone").toBeLessThan(340);

        // 3. SnapGridPhoneCanvas (studioDeckBuilder at 390px): auto-height Deck & Records stay bounded at 400px.
        await page.goto(`/?theme=light#${DECK_BUILDER_HASH}`);
        await page.waitForSelector("header", { timeout: 20_000 });
        const phoneBuilderEntry = page.locator("[data-index]", { has: page.locator(`a[href="#${DECK_BUILDER_HASH}"]`) });
        await phoneBuilderEntry.scrollIntoViewIfNeeded();
        const phoneBuilder = phoneBuilderEntry.locator("[data-studio-builder]").first();
        await expect(phoneBuilder.locator("[data-snap-grid-phone-frame]").first()).toBeVisible({ timeout: 30_000 });

        const { type, name, default: seeded } = studio.studioDeckBuilderPages;
        if (seeded === undefined) throw new Error("studioDeckBuilderPages must be seeded");
        type Key = ValueTypeOf<typeof Studio.Types.Key>;
        type Entry = ValueTypeOf<typeof Studio.Types.Entry>;
        const keyOrder = compareFor(Studio.Types.Key);
        const before = new SortedMap<Key, Entry>(seeded, keyOrder);
        const phoneCells: Cells = [
            { key: "p-deck", parent: none, width: share(50), height: CONTENT, title: some("Lines deck"),
                content: vis.of("lines", vis.deck({
                    item: vis.group("line"), caption: "team",
                    values: [vis.mean("temperature", { label: "Temp" }), vis.mean("rate", { label: "Rate" })],
                    group: "team", layout: "list",
                })) },
            { key: "p-records", parent: none, width: FULL, height: CONTENT, title: some("All readings"),
                content: vis.of("lines", vis.records({ columns: ["read_at", "line", "team", "state", "temperature"], sort: "read_at" })) },
        ];
        const after = new SortedMap<Key, Entry>([...before].map(([key, item]): [Key, Entry] => {
            if (item.kind.type !== "page") return [key, item];
            const written = { title: item.draft.title, cells: phoneCells, filters: [] };
            return [key, { ...item, draft: written, live: some({ version: 2n, page: written }) }];
        }), keyOrder);
        await mutateE3(page, "studio", name, "patch", [encodeBeast2For(PatchType(type))(diffFor(type)(before, after))]);

        await expect.poll(() => phoneBuilder.evaluate((root) => ({
            deck: root.querySelectorAll('[data-snap-grid-tile="p-deck"] [data-studio-deck-card]').length === 6,
            records: root.querySelectorAll('[data-snap-grid-tile="p-records"] tbody tr').length > 0,
        })), { timeout: 60_000 }).toEqual({ deck: true, records: true });
        await settled(page);

        const phoneHeights = await phoneBuilder.evaluate((root) => ({
            deck: Math.round(root.querySelector<HTMLElement>('[data-snap-grid-tile="p-deck"] [data-snap-grid-phone-frame]')!.getBoundingClientRect().height),
            records: Math.round(root.querySelector<HTMLElement>('[data-snap-grid-tile="p-records"] [data-snap-grid-phone-frame]')!.getBoundingClientRect().height),
        }));
        expect(phoneHeights.deck, "SnapGridPhoneCanvas bounds auto-height deck at 400px").toBe(400);
        expect(phoneHeights.records, "SnapGridPhoneCanvas bounds auto-height records at 400px").toBe(400);
    });
});
