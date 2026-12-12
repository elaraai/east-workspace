/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A size that fills the room left, and a page that takes a drop anywhere in
 * its room, measured in a real browser over the Studio's builder (#1967):
 *
 *  - F1 the Layout tab's strip of kinds holds four — Share, Fixed, Content,
 *    Fill — each name whole, the strip inside the tab; a Share draws its
 *    amount's field, and a Fill, as a Content, none.
 *  - F2 a tile made a Fill wide takes the room its row's others leave: beside
 *    a tile 300 px wide and a share of 30, its right edge is the page's, and
 *    neither of them moves.
 *  - F3 a page sized short of its room takes a drop anywhere in that room: a
 *    card held right of the page's only tile, 300 by 160 px, marks that
 *    tile's right edge, and dropped stands beside it, as tall, filling the
 *    page's width; a card held under them marks the page's foot, and dropped
 *    fills the page's width and the height left.
 *  - F4 an empty page takes a drop anywhere in its room: a card held at the
 *    room's middle, under the end zone, marks the page, and dropped fills it.
 *  - F5 a tile as tall as its row grows only as the row does: its height
 *    handle dragged down 120 makes the row, and every tile of it, 120 taller.
 *  - F6 no handle makes a page that fits its room outgrow it (L15): the
 *    page's only tile, 320 px high, its height handle dragged well past the
 *    room's foot, stops at that foot, and the canvas has nothing to scroll.
 *  - F7 a page whose px heights are taller than its room fits it (L7): two
 *    charts 600 px high stand shorter, within a cell of each other, the last
 *    ending at the room's foot, and the canvas has nothing to scroll; a
 *    tile's badge says the height written and the height drawn; and a handle
 *    moves what is drawn by what it is moved, the page still as tall as its
 *    room.
 *  - F8 a page whose tiles' least heights are taller than its room keeps
 *    every px height and scrolls (L7). Its margins beside a scrollbar that
 *    takes width are `snap-grid-scrollbar.spec.ts`'s.
 *  - F9 a handle on a page whose heights gave way writes its own tile's
 *    height and no other (L7, L15): of three charts 400 px high, the last
 *    made a cell shorter is drawn so, and the two over it — which take the
 *    room it gives up — still say 400 px; made taller again, past the
 *    room's foot, it is drawn so, the two giving way to it, 400 px still.
 *  - F10 a card dropped under a page of px heights with no room for it comes
 *    in 240 px high, never at its least height (L13): under two charts
 *    240 px high it is written 240 px and drawn within a cell of them, the
 *    page still as tall as its room; a fourth makes the page one read down,
 *    and all four stand 240 px high.
 *
 * Every measurement is taken from the laid-out page.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test studio-fill --project desktop`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { PatchType, SortedMap, compareFor, diffFor, encodeBeast2For, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Studio } from "@elaraai/e3-ui";
import * as studio from "@elaraai/e3-ui/examples/studio/studio";
import { installE3Faults, mutateE3 } from "./e3-faults";
import { test } from "./kept-page";
import { settled } from "./settle";
import type { Cells } from "./studio-visuals-page";

/** The showcase's deck builder over the plant floor's readings: its library holds the visuals a person configures. */
const HASH = "e3/studio/studio/studioDeckBuilder";

const vis = Studio.visual;
/** A size of a placement. */
type Size = Cells[number]["width"];
/** The whole of a group's room. */
const FULL: Size = variant("share", 100.0);
/** The room left. */
const FILL: Size = variant("fill", null);
/** A share of a group's room, in percent. */
const share = (p: number): Size => variant("share", p);
/** A size in px. */
const fixed = (px: bigint): Size => variant("fixed", px);
/** The grid's gap, in px: a tile's visible edge is half of it inside its box (L3). */
const GAP = 20;

/** A chart over the lines' readings. */
const chart = (key: string, parent: string | undefined, width: Size, height: Size): Cells[number] => ({
    key, parent: parent === undefined ? none : some(parent), width, height, title: some(key),
    content: vis.of("lines", vis.column({ x: vis.group("line"), values: [vis.mean("temperature")] })),
});
/** A row on the page: a group laying its placements out across. */
const row = (key: string, height: Size): Cells[number] => ({ key, parent: none, width: FULL, height, title: none, content: variant("group", variant("across", null)) });

/** A tile's edges, in whole px from the page's top left corner. */
interface Edges { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** The page's box — where it stands in the window, and its size — and every tile's edges in it, by its key. */
interface Laid { readonly at: { readonly x: number; readonly y: number }; readonly page: { readonly w: number; readonly h: number }; readonly tiles: Record<string, Edges> }

/**
 * Opens the builder over a page of the cells given, drawn and at rest.
 *
 * @param page - The browser's page
 * @param cells - The page's placements
 * @returns The builder
 */
async function openBuilder(page: Page, cells: Cells): Promise<Locator> {
    await page.setViewportSize({ width: 1440, height: 1100 });
    // The page is written through e3 in the page, whose hook goes in before it loads.
    await installE3Faults(page);
    await page.goto(`/?theme=light#${HASH}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HASH}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const builder = entry.locator("[data-studio-builder]").first();
    await expect(builder.locator("[data-snap-grid-tile]").first()).toBeVisible({ timeout: 30_000 });
    // The builder given the full desktop width, so its panes stay open beside the canvas.
    await builder.evaluate((root) => { (root as HTMLElement).style.width = "1440px"; });

    const { type, name, default: seeded } = studio.studioDeckBuilderPages;
    if (seeded === undefined) throw new Error("studioDeckBuilderPages must be seeded");
    type Key = ValueTypeOf<typeof Studio.Types.Key>;
    type Entry = ValueTypeOf<typeof Studio.Types.Entry>;
    const keyOrder = compareFor(Studio.Types.Key);
    const before = new SortedMap<Key, Entry>(seeded, keyOrder);
    const after = new SortedMap<Key, Entry>([...before].map(([key, item]): [Key, Entry] => {
        if (item.kind.type !== "page") return [key, item];
        const written = { title: item.draft.title, cells, filters: [] };
        return [key, { ...item, draft: written, live: some({ version: 2n, page: written }) }];
    }), keyOrder);
    await mutateE3(page, "studio", name, "patch", [encodeBeast2For(PatchType(type))(diffFor(type)(before, after))]);

    const tiles = cells.filter((cell) => cell.content.type !== "group").map((cell) => cell.key);
    await expect.poll(() => builder.evaluate((root) => [...root.querySelectorAll("[data-snap-grid-tile]")].map((tile) => tile.getAttribute("data-snap-grid-tile")!).sort()), { timeout: 60_000 })
        .toEqual([...tiles].sort());
    for (const key of tiles) await expect(builder.locator(`[data-snap-grid-tile="${key}"] [data-studio-chart] svg`).first()).toBeVisible({ timeout: 30_000 });
    await settled(page);
    return builder;
}

/** The page's box and every tile's in it, as laid out. A pane opening beside the canvas moves the page, never a tile in it. */
function laid(builder: Locator): Promise<Laid> {
    return builder.evaluate((root): Laid => {
        const page = root.querySelector("[data-snap-grid-rows]")!.getBoundingClientRect();
        const tiles: Record<string, Edges> = {};
        for (const tile of root.querySelectorAll("[data-snap-grid-tile]")) {
            const b = tile.getBoundingClientRect();
            tiles[tile.getAttribute("data-snap-grid-tile")!] = {
                left: Math.round(b.left - page.left), top: Math.round(b.top - page.top), right: Math.round(b.right - page.left), bottom: Math.round(b.bottom - page.top),
            };
        }
        return { at: { x: page.left, y: page.top }, page: { w: Math.round(page.width), h: Math.round(page.height) }, tiles };
    });
}

/** Selects a tile by its head. */
async function select(page: Page, builder: Locator, key: string): Promise<void> {
    const head = builder.locator(`[data-snap-grid-tile="${key}"] [data-studio-visual-head]`);
    await head.scrollIntoViewIfNeeded();
    await head.click({ position: { x: 24, y: 18 } });
    await expect(builder.locator(`[data-snap-grid-tile="${key}"][data-selected]`)).toBeVisible();
    await settled(page);
}

/** Picks a card of the library up and holds it at a client point, the pointer still down. */
async function hold(page: Page, builder: Locator, card: string, x: number, y: number): Promise<void> {
    const item = builder.locator(`[data-library-item="${card}"]`);
    await item.scrollIntoViewIfNeeded();
    const box = (await item.boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 20, cy + 20, { steps: 4 });
    await page.mouse.move(x, y, { steps: 8 });
}

/** What a held drag marks: the page's drop, and the tile a line stands beside with the side. */
function marks(builder: Locator): Promise<{ page: string | null; beside: string[] }> {
    return builder.evaluate((root) => ({
        page: root.querySelector("[data-snap-grid-rows]")!.getAttribute("data-snap-grid-drop"),
        beside: [...root.querySelectorAll("[data-snap-grid-tile][data-snap-grid-insert]")]
            .map((tile) => `${tile.getAttribute("data-snap-grid-tile")}:${tile.getAttribute("data-snap-grid-insert")}`),
    }));
}

/** The one tile of the page whose key is none of those given. */
function newcomer(at: Laid, known: readonly string[]): Edges {
    const keys = Object.keys(at.tiles).filter((key) => !known.includes(key));
    expect(keys, "one tile landed").toHaveLength(1);
    return at.tiles[keys[0]!]!;
}

test.describe("A size that fills the room left, and a page that takes a drop anywhere in its room", () => {
    test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "read once, at the desktop width");

    test("F1, F2: the Layout tab's strip holds Share, Fixed, Content and Fill, each name whole — and a tile made a Fill wide takes the room its row's others leave, with no amount to type", async ({ page }) => {
        const builder = await openBuilder(page, [
            row("r", fixed(240n)),
            chart("a", "r", fixed(300n), FULL),
            chart("b", "r", share(30), FULL),
            chart("c", "r", share(30), FULL),
        ]);
        await select(page, builder, "c");
        await builder.getByRole("tab", { name: "Layout" }).click();
        await settled(page);
        const rest = await laid(builder);
        expect(rest.tiles["c"]!.right, "as seeded, the row's shares leave room empty at its right").toBeLessThan(rest.page.w - GAP);
        const strip = () => builder.evaluate((root) => {
            const layout = root.querySelector("[data-inspector='layout']")!;
            const el = layout.querySelector('[data-seg-strip="width-kind"]')!;
            const segs = [...el.querySelectorAll<HTMLElement>("[data-seg]")];
            return {
                kinds: segs.map((seg) => seg.getAttribute("data-seg")),
                names: segs.map((seg) => seg.textContent?.trim()),
                whole: segs.every((seg) => seg.scrollWidth <= seg.clientWidth),
                inside: el.getBoundingClientRect().right <= layout.getBoundingClientRect().right + 0.5,
                pressed: segs.filter((seg) => seg.getAttribute("aria-pressed") === "true").map((seg) => seg.getAttribute("data-seg")),
                amount: layout.querySelectorAll('input[data-inspector-amount="width"]').length,
            };
        });
        await expect.poll(strip, { message: "a Share: four kinds, each name whole, and its amount's field" }).toEqual({
            kinds: ["share", "fixed", "content", "fill"], names: ["Share", "Fixed", "Content", "Fill"], whole: true, inside: true, pressed: ["share"], amount: 1,
        });

        await builder.locator('[data-seg-strip="width-kind"] [data-seg="fill"]').click();
        await settled(page);
        await expect.poll(strip, { message: "a Fill: pressed, and no amount field" }).toMatchObject({ whole: true, inside: true, pressed: ["fill"], amount: 0 });
        const filled = await laid(builder);
        expect(filled.page, "the page's box stands as it was").toEqual(rest.page);
        expect(filled.tiles["c"]!.right, "the Fill's right edge is the page's, half a gap inside its box").toBe(filled.page.w - GAP / 2);
        expect([filled.tiles["a"], filled.tiles["b"], filled.tiles["c"]!.left], "neither tile beside it moves, nor its own left edge")
            .toEqual([rest.tiles["a"], rest.tiles["b"], rest.tiles["c"]!.left]);
    });

    test("F3: a page sized short of its room takes a drop anywhere in that room — right of its only tile a card fills the row's width, and under them one fills the height left", async ({ page }) => {
        const builder = await openBuilder(page, [chart("t", undefined, fixed(300n), fixed(160n))]);
        // Selected, as every tile a drop makes is: the inspector stands open beside the canvas throughout.
        await select(page, builder, "t");
        const rest = await laid(builder);
        const t = rest.tiles["t"]!;
        expect(t, "the page's only tile is 300 by 160, at the page's corner").toEqual({ left: GAP / 2, top: GAP / 2, right: 300 + GAP / 2, bottom: 160 + GAP / 2 });
        expect(rest.page.w - t.right, "and the page's box is its whole room, wider than the tile").toBeGreaterThan(400);
        expect(rest.page.h - t.bottom, "and taller").toBeGreaterThan(200);

        // Held right of the tile, level with it: the line at the tile's right edge.
        await hold(page, builder, "visual:bar", rest.at.x + t.right + 240, rest.at.y + (t.top + t.bottom) / 2);
        await expect.poll(() => marks(builder), { message: "held in the room right of the tile" }).toEqual({ page: "join", beside: ["t:after"] });
        await page.mouse.up();
        await expect(builder.locator("[data-snap-grid-tile]")).toHaveCount(2);
        await settled(page);
        const two = await laid(builder);
        const beside = newcomer(two, ["t"]);
        expect([two.page, two.tiles["t"]], "the page and the tile stand as they were").toEqual([rest.page, t]);
        expect(beside, "the card stands beside it, as tall, and fills the page's width")
            .toEqual({ left: t.right + GAP, top: t.top, right: two.page.w - GAP / 2, bottom: t.bottom });

        // Held under them: the line across the page at their foot.
        await hold(page, builder, "visual:line", two.at.x + two.page.w / 2, two.at.y + t.bottom + 240);
        await expect.poll(() => marks(builder), { message: "held in the room under the row" }).toEqual({ page: "stack", beside: [] });
        const line = await builder.evaluate((root) => {
            const rows = root.querySelector("[data-snap-grid-rows]")!;
            const page = rows.getBoundingClientRect();
            const drawn = [...rows.querySelectorAll<HTMLElement>(":scope > [data-snap-grid-gap-line]")].filter((el) => getComputedStyle(el).display !== "none");
            const b = drawn[0]!.getBoundingClientRect();
            return { drawn: drawn.length, middle: Math.round(b.top + b.height / 2 - page.top), left: Math.round(b.left - page.left), right: Math.round(b.right - page.left) };
        });
        expect(line, "one line, across the page's room, in the gap under the row")
            .toEqual({ drawn: 1, middle: t.bottom + GAP / 2, left: GAP / 2, right: two.page.w - GAP / 2 });
        await page.mouse.up();
        await expect(builder.locator("[data-snap-grid-tile]")).toHaveCount(3);
        await settled(page);
        const three = await laid(builder);
        const under = newcomer(three, ["t", ...Object.keys(two.tiles)]);
        expect([three.page, three.tiles["t"], Object.values(three.tiles).filter((box) => box.top === t.top).length], "the page and the row stand as they were").toEqual([rest.page, t, 2]);
        expect(under, "the card fills the page's width and the height left under the row")
            .toEqual({ left: t.left, top: t.bottom + GAP, right: three.page.w - GAP / 2, bottom: three.page.h - GAP / 2 });
    });

    test("F4: an empty page takes a drop anywhere in its room — a card held at the room's middle marks the page, and dropped fills it", async ({ page }) => {
        const builder = await openBuilder(page, [chart("seed", undefined, FULL, FULL)]);
        // The page's only tile removed: an empty page, its end zone drawn over its room.
        await select(page, builder, "seed");
        await page.keyboard.press("Delete");
        await expect(builder.locator("[data-snap-grid-tile]")).toHaveCount(0);
        await expect(builder.locator("[data-snap-grid-end]")).toBeVisible();
        await settled(page);
        const empty = await builder.evaluate((root) => {
            const rows = root.querySelector("[data-snap-grid-rows]")!.getBoundingClientRect();
            const end = root.querySelector("[data-snap-grid-end]")!.getBoundingClientRect();
            return { x: rows.left + rows.width / 2, y: rows.top + rows.height / 2, under: rows.top + rows.height / 2 - end.bottom, high: rows.height };
        });
        expect(empty.high, "the empty page's box is its room").toBeGreaterThan(300);
        expect(empty.under, "and its middle is well under the end zone").toBeGreaterThan(100);

        await hold(page, builder, "visual:kpi", empty.x, empty.y);
        await expect.poll(() => marks(builder), { message: "held at the room's middle" }).toEqual({ page: "before", beside: [] });
        await page.mouse.up();
        await expect(builder.locator("[data-snap-grid-tile]")).toHaveCount(1);
        await settled(page);
        const one = await laid(builder);
        expect(newcomer(one, []), "the card fills the page")
            .toEqual({ left: GAP / 2, top: GAP / 2, right: one.page.w - GAP / 2, bottom: one.page.h - GAP / 2 });
    });

    test("F5: a tile as tall as its row grows only as the row does — its height handle dragged down makes the row, and every tile of it, taller", async ({ page }) => {
        const builder = await openBuilder(page, [
            row("r", fixed(160n)),
            chart("a", "r", fixed(300n), FULL),
            chart("b", "r", FILL, FULL),
        ]);
        const heights = async () => {
            const at = await laid(builder);
            return [at.tiles["a"]!.bottom - at.tiles["a"]!.top, at.tiles["b"]!.bottom - at.tiles["b"]!.top];
        };
        expect(await heights(), "as seeded, the row's two tiles are 160").toEqual([160, 160]);
        await select(page, builder, "b");
        const handle = builder.locator("[data-snap-grid-tile][data-selected] [data-handle=height]");
        const box = (await handle.boundingBox())!;
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let step = 1; step <= 12; step++) await page.mouse.move(x, y + (120 * step) / 12);
        await expect.poll(heights, { message: "held 120 down" }).toEqual([280, 280]);
        await page.mouse.up();
        await settled(page);
        await expect.poll(heights, { message: "let go, 280" }).toEqual([280, 280]);
    });

    test("F6: no handle makes a page that fits its room outgrow it — a tile's height handle dragged well past the room's foot stops there, and the canvas has nothing to scroll", async ({ page }) => {
        const builder = await openBuilder(page, [chart("t", undefined, FULL, fixed(320n))]);
        await select(page, builder, "t");
        const rest = await laid(builder);
        const t = rest.tiles["t"]!;
        expect(t.bottom - t.top, "as seeded, the page's only tile is 320 high").toBe(320);
        const left = rest.page.h - GAP / 2 - t.bottom;
        expect(left, "in a room well taller than it").toBeGreaterThan(100);
        /** What the canvas can scroll down by, in px: the page's box in the nearest box that scrolls. */
        const scrolls = () => builder.evaluate((root) => {
            let el = root.querySelector("[data-snap-grid-rows]")!.parentElement;
            while (el !== null && !["auto", "scroll"].includes(getComputedStyle(el).overflowY)) el = el.parentElement;
            return el === null ? -1 : el.scrollHeight - el.clientHeight;
        });
        expect(await scrolls(), "at rest the canvas has nothing to scroll").toBe(0);

        const handle = builder.locator("[data-snap-grid-tile][data-selected] [data-handle=height]");
        const box = (await handle.boundingBox())!;
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        // Well past the room's foot, as far as the window lets the pointer go.
        const by = Math.min(left + 200, page.viewportSize()!.height - 10 - y);
        expect(by, "the pointer travels at least two cells past the room's foot").toBeGreaterThanOrEqual(left + 2 * GAP);
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let step = 1; step <= 12; step++) await page.mouse.move(x, y + (by * step) / 12);
        const stands = async () => {
            const at = await laid(builder);
            return { page: at.page, top: at.tiles["t"]!.top, bottom: at.tiles["t"]!.bottom };
        };
        const foot = { page: rest.page, top: t.top, bottom: rest.page.h - GAP / 2 };
        await expect.poll(stands, { message: "held past the room's foot: the tile ends at the foot, the page's box as it was" }).toEqual(foot);
        await page.mouse.up();
        await settled(page);
        await expect.poll(stands, { message: "let go: it stands at the foot" }).toEqual(foot);
        expect(await scrolls(), "and the canvas still has nothing to scroll").toBe(0);
        // Dragged again, it grows no further.
        const again = (await handle.boundingBox())!;
        await page.mouse.move(again.x + again.width / 2, again.y + again.height / 2);
        await page.mouse.down();
        for (let step = 1; step <= 6; step++) await page.mouse.move(again.x + again.width / 2, again.y + again.height / 2 + (60 * step) / 6);
        await page.mouse.up();
        await settled(page);
        expect(await stands(), "dragged again from the foot, nothing changes").toEqual(foot);
        expect(await scrolls(), "nor does the canvas scroll").toBe(0);
    });

    /** What the canvas can scroll down by, in px, and the height of the box that scrolls it. */
    const scroller = (builder: Locator) => builder.evaluate((root) => {
        const el = root.querySelector<HTMLElement>("[data-snap-grid-canvas]")!.parentElement!;
        return { by: el.scrollHeight - el.clientHeight, high: el.clientHeight };
    });
    /** Each tile's height, in the order given. */
    const heightsOf = (at: Laid, keys: readonly string[]) => keys.map((key) => at.tiles[key]!.bottom - at.tiles[key]!.top);
    /** The selected tile's badge: its name and its sizes. */
    const badge = (builder: Locator) => builder.locator("[data-snap-grid-tile][data-selected] [data-snap-grid-badge]").textContent();

    test("F7: a page whose px heights are taller than its room fits it — the heights give way together, the last tile ends at the room's foot, nothing scrolls; the badge says the height drawn, and a handle moves what is drawn", async ({ page }) => {
        const builder = await openBuilder(page, [chart("a", undefined, FULL, fixed(600n)), chart("b", undefined, FULL, fixed(600n))]);
        const rest = await laid(builder);
        const room = await scroller(builder);
        expect(2 * (600 + GAP), "as written the two are taller than the room").toBeGreaterThan(room.high);
        expect(room.by, "the canvas has nothing to scroll").toBe(0);
        const [a, b] = heightsOf(rest, ["a", "b"]) as [number, number];
        expect(a + b + 2 * GAP, "the two fill the page's box, which is its room").toBe(rest.page.h);
        expect(Math.abs(a - b), "within a cell of each other").toBeLessThanOrEqual(GAP);
        expect(Math.min(a, b), "neither under a chart's least height").toBeGreaterThanOrEqual(140);
        expect([a % GAP, b % GAP], "each a whole number of cells").toEqual([0, 0]);
        expect(rest.tiles["b"]!.bottom, "the last ends at the room's foot, half a gap inside the page's box").toBe(rest.page.h - GAP / 2);

        await select(page, builder, "a");
        expect(await badge(builder), "the badge says the height written, and the height drawn").toBe(`a · 100% × 600 px (${a} now)`);

        // The line under the first, moved two cells down: the first two cells taller, the second two shorter.
        const handle = builder.locator("[data-snap-grid-tile][data-selected] [data-handle=height]");
        const box = (await handle.boundingBox())!;
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let step = 1; step <= 8; step++) await page.mouse.move(x, y + (2 * GAP * step) / 8);
        await expect.poll(async () => heightsOf(await laid(builder), ["a", "b"]), { message: "held two cells down" }).toEqual([a + 2 * GAP, b - 2 * GAP]);
        await page.mouse.up();
        await settled(page);
        const moved = await laid(builder);
        expect([heightsOf(moved, ["a", "b"]), moved.page], "let go: the two as drawn, the page's box as it was").toEqual([[a + 2 * GAP, b - 2 * GAP], rest.page]);
        // Its height is written so the page, its heights still giving way, draws it there: more px than it is drawn at.
        const said = /^a · 100% × (\d+) px \((\d+) now\)$/.exec((await badge(builder)) ?? "");
        expect(said, "the badge says a height written and the height drawn").not.toBeNull();
        expect(Number(said![2]), "drawn where the handle left it").toBe(a + 2 * GAP);
        expect(Number(said![1]), "written taller than it is drawn").toBeGreaterThan(a + 2 * GAP);
        expect((await scroller(builder)).by, "and the canvas still has nothing to scroll").toBe(0);
    });

    test("F8: a page whose tiles' least heights are taller than its room keeps every px height, and the canvas scrolls down", async ({ page }) => {
        const keys = ["a", "b", "c", "d", "e", "f"];
        const builder = await openBuilder(page, keys.map((key) => chart(key, undefined, FULL, fixed(240n))));
        const room = await scroller(builder);
        expect(keys.length * (140 + GAP), "even at a chart's least height the six are taller than the room").toBeGreaterThan(room.high);
        const at = await laid(builder);
        expect(heightsOf(at, keys), "every height holds").toEqual(keys.map(() => 240));
        expect(at.page.h, "the page's box is as tall as they make it").toBe(keys.length * (240 + GAP));
        expect(room.by, "and the canvas scrolls down").toBeGreaterThan(0);
    });

    test("F9: a handle on a page whose heights gave way writes its own tile's height and no other — the tiles it leaves say the px they were given, and take or give the room", async ({ page }) => {
        const keys = ["a", "b", "c"];
        const builder = await openBuilder(page, keys.map((key) => chart(key, undefined, FULL, fixed(400n))));
        const rest = await laid(builder);
        const [a, b, c] = heightsOf(rest, keys) as [number, number, number];
        expect(a + b + c + 3 * GAP, "as seeded the three fill the page's box, each shorter than its 400 px").toBe(rest.page.h);
        expect(Math.max(a, b, c), "each shorter than its 400 px").toBeLessThan(400);
        expect(c - GAP, "the last has a cell to give over a chart's least height").toBeGreaterThanOrEqual(140);
        /** Drags the selected tile's height handle down by `by` px, and lets go. */
        const drag = async (by: number) => {
            const box = (await builder.locator("[data-snap-grid-tile][data-selected] [data-handle=height]").boundingBox())!;
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            for (let step = 1; step <= 8; step++) await page.mouse.move(x, y + (by * step) / 8);
            await page.mouse.up();
            await settled(page);
        };
        /** The height the selected tile's badge says is written, in px. */
        const written = async () => Number(/× (\d+) px/.exec((await badge(builder)) ?? "")?.[1]);

        // The last one's handle, a cell up: it is drawn a cell shorter, and the two over it take that room.
        await select(page, builder, "c");
        expect(await badge(builder), "as seeded its badge says 400 px, and the height drawn").toBe(`c · 100% × 400 px (${c} now)`);
        await drag(-GAP);
        const shorter = await laid(builder);
        const [a1, b1, c1] = heightsOf(shorter, keys) as [number, number, number];
        expect([c1, a1 + b1, shorter.page], "the last a cell shorter, the two over it a cell taller between them, the page's box as it was").toEqual([c - GAP, a + b + GAP, rest.page]);
        expect((await scroller(builder)).by, "and the canvas has nothing to scroll").toBe(0);
        for (const key of ["a", "b"]) {
            await select(page, builder, key);
            expect(await written(), `${key}, which the handle left, still says 400 px`).toBe(400);
        }

        // Its handle, a cell down past the room's foot: it is drawn a cell taller, the two over it giving way.
        await select(page, builder, "c");
        await drag(GAP);
        const taller = await laid(builder);
        const [a2, b2, c2] = heightsOf(taller, keys) as [number, number, number];
        expect([c2, a2 + b2, taller.page], "the last a cell taller, the two over it a cell shorter between them, the page's box as it was").toEqual([c1 + GAP, a1 + b1 - GAP, rest.page]);
        expect(taller.tiles["c"]!.bottom, "the last still ends at the room's foot").toBe(taller.page.h - GAP / 2);
        expect((await scroller(builder)).by, "and the canvas still has nothing to scroll").toBe(0);
        for (const key of ["a", "b"]) {
            await select(page, builder, key);
            expect(await written(), `${key} still says 400 px`).toBe(400);
        }
    });

    test("F10: a card dropped under a page of px heights with no room for it comes in 240 px high, as tall as its neighbours — and on a page read down it stands 240 px high", async ({ page }) => {
        const builder = await openBuilder(page, [chart("a", undefined, FULL, fixed(240n)), chart("b", undefined, FULL, fixed(240n))]);
        // Selected, as every tile a drop makes is: the inspector stands open beside the canvas throughout.
        await select(page, builder, "b");
        const rest = await laid(builder);
        expect(heightsOf(rest, ["a", "b"]), "as seeded the two are 240 high").toEqual([240, 240]);
        const left = rest.page.h - 2 * (240 + GAP);
        expect(left, "the room under them holds no more than a chart at its least height").toBeLessThanOrEqual(140 + GAP);
        expect(rest.page.h, "though the room holds three charts at their least").toBeGreaterThanOrEqual(3 * (140 + GAP));
        expect(4 * (140 + GAP), "and not four").toBeGreaterThan(rest.page.h);
        /** The height the selected tile's badge says is written, and the height it says is drawn — none where they are one. */
        const said = async () => {
            const found = /× (\d+) px(?: \((\d+) now\))?$/.exec((await badge(builder)) ?? "");
            return found === null ? null : { written: Number(found[1]), drawn: found[2] === undefined ? null : Number(found[2]) };
        };

        // Dropped under the last chart: over its lower part, well inside the page's edge.
        await hold(page, builder, "visual:line", rest.at.x + rest.page.w / 2, rest.at.y + rest.tiles["b"]!.bottom - 30);
        await page.mouse.up();
        await expect(builder.locator("[data-snap-grid-tile]")).toHaveCount(3);
        await settled(page);
        const three = await laid(builder);
        const third = newcomer(three, ["a", "b"]);
        const [a, b] = heightsOf(three, ["a", "b"]) as [number, number];
        const c = third.bottom - third.top;
        expect(await said(), "the card is written 240 px high, as its neighbours are, and drawn shorter").toEqual({ written: 240, drawn: c });
        expect(three.page, "the page's box stands as it was").toEqual(rest.page);
        expect(third, "it stands under the last chart, across the page, and ends at the room's foot")
            .toEqual({ left: GAP / 2, top: three.tiles["b"]!.bottom + GAP, right: three.page.w - GAP / 2, bottom: three.page.h - GAP / 2 });
        expect(a + b + c + 3 * GAP, "the three fill the page's box").toBe(three.page.h);
        expect(Math.max(a, b, c) - Math.min(a, b, c), "within a cell of each other").toBeLessThanOrEqual(GAP);
        expect(Math.min(a, b, c), "none under a chart's least height").toBeGreaterThanOrEqual(140);
        expect((await scroller(builder)).by, "and the canvas has nothing to scroll").toBe(0);
        const thirdKey = Object.keys(three.tiles).find((key) => key !== "a" && key !== "b")!;
        for (const key of ["a", "b"]) {
            await select(page, builder, key);
            expect((await said())?.written, `${key} still says 240 px`).toBe(240);
        }

        // A fourth, under the third: even at their least heights four charts are taller than the room, so the page is one
        // read down — every height as written, the card's 240 px with them.
        await hold(page, builder, "visual:bar", three.at.x + three.page.w / 2, three.at.y + third.bottom - 30);
        await page.mouse.up();
        await expect(builder.locator("[data-snap-grid-tile]")).toHaveCount(4);
        await settled(page);
        const four = await laid(builder);
        const fourth = newcomer(four, ["a", "b", thirdKey]);
        expect(await said(), "the card is written 240 px high, and drawn so").toEqual({ written: 240, drawn: null });
        expect([...heightsOf(four, ["a", "b", thirdKey]), fourth.bottom - fourth.top], "all four stand 240 high").toEqual([240, 240, 240, 240]);
        expect(four.page.h, "the page's box is as tall as they make it").toBe(4 * (240 + GAP));
        expect(fourth.top, "the card under the third").toBe(four.tiles[thirdKey]!.bottom + GAP);
        expect((await scroller(builder)).by, "and the canvas scrolls down").toBeGreaterThan(0);
    });
});
