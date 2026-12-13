/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The SnapGrid's layout model (#1962): Reference 1's worked numbers, a group
 * sized by its content, a size that fills the room left, a card landed in a column that is full, where a drop lands,
 * the reader's rule for a flat list, and a seeded property test that every edit leaves a tidy tree laid out with
 * no overlap, every edge on a grid line and nothing under its least size, and that no handle makes a page that fits
 * its room outgrow it.
 */

import { expect, test } from "vitest";
import {
    NEWCOMER_HEIGHT, content, dropAt, equalShares, fill, find, fixed, landedTile, landingOf, layoutPage, neighbourOf, pageArea, placeSlots, placeTile, removeTile,
    share, sizeAs, sizeBy, sizeTo, tidy, treeOf, turn, walk,
    type LayoutAxis, type LayoutDrop, type LayoutExtent, type LayoutGroup, type LayoutNode, type LayoutPrefer, type LayoutSize,
    type LayoutTile, type PageLayout,
} from "./layout.js";

/** Least sizes, the visible tile's px (Reference 1's worked numbers). */
const LIST = { w: 160, h: 160 }, CHART = { w: 200, h: 140 }, TABLE = { w: 240, h: 160 }, KPI = { w: 140, h: 100 }, TEXT = { w: 160, h: 60 };

const tile = (key: string, w: LayoutSize, h: LayoutSize, least: LayoutExtent): LayoutTile => ({ key, w, h, least });
const group = (key: string, dir: "across" | "down", children: LayoutNode[], w: LayoutSize = share(), h: LayoutSize = share()): LayoutGroup =>
    ({ key, dir, w, h, children });

/** A node's visible size, its box less the gap (20 px). */
function seen(layout: PageLayout, key: string): [number, number] {
    const box = layout.boxes.get(key)!;
    return [box.w - 20, box.h - 20];
}

/** Example 1: `across[ tickets: fixed(320) wide, down[ messages: share(40) high, response: share(60) high ] ]`. */
const desk = (): LayoutNode => group("page", "across", [
    tile("tickets", fixed(320), share(), LIST),
    group("column", "down", [tile("messages", share(), share(40), TABLE), tile("response", share(), share(60), CHART)]),
]);

/** A fresh key for each group an edit makes. */
const keys = (): (() => string) => {
    let n = 0;
    return () => `group-${++n}`;
};

/** Studio's defaults (L13.2): a KPI `content` high in a column, a list `fixed(320)` wide at a page's side. */
const studio: LayoutPrefer = (node, axis, edge) =>
    node.key.startsWith("kpi") && axis === "down" ? content()
        : node.key.startsWith("list") && edge && axis === "across" ? fixed(320)
        : null;

// ── Reference 1's worked numbers ────────────────────────────────────────────

test("1. the issue's example: the list keeps 320 px, the table and the chart hold 40 and 60 of the height, the page ends at its room's bottom", () => {
    const rooms: [number, number, Record<string, [number, number]>][] = [
        [1280, 720, { tickets: [320, 680], messages: [900, 260], response: [900, 400] }],
        [1920, 1080, { tickets: [320, 1040], messages: [1540, 400], response: [1540, 620] }],
        [2560, 1440, { tickets: [320, 1400], messages: [2180, 540], response: [2180, 840] }],
    ];
    for (const [w, h, expected] of rooms) {
        const layout = layoutPage(desk(), { w, h });
        expect(layout.column, `${w}`).toBe(false);
        expect(layout.squeezed, `${w}`).toBe(false);
        for (const [key, size] of Object.entries(expected)) expect(seen(layout, key), `${w} ${key}`).toEqual(size);
        expect(layout.height, `${w}`).toBe(layout.area.h);
    }
});

test("2. fixed widths on a narrower screen: a share drops to its least width first, then the fixed width with most to spare gives a cell at a time; under the least width, one column", () => {
    const page = (): LayoutNode => group("page", "across", [
        tile("tickets", fixed(320), share(), LIST),
        tile("response", share(100), share(), CHART),
        tile("messages", fixed(1100), share(), TABLE),
    ]);
    const widths: [number, number, number, number, boolean][] = [
        [1920, 320, 420, 1100, false],
        [1366, 320, 200, 760, true],
        [1024, 320, 200, 420, true],
        [700, 160, 200, 260, true],
    ];
    for (const [w, tickets, response, messages, squeezed] of widths) {
        const layout = layoutPage(page(), { w, h: 900 });
        expect(layout.column, `${w}`).toBe(false);
        expect([seen(layout, "tickets")[0], seen(layout, "response")[0], seen(layout, "messages")[0]], `${w}`).toEqual([tickets, response, messages]);
        expect(layout.squeezed, `${w}`).toBe(squeezed);
    }
    const narrow = layoutPage(page(), { w: 620, h: 900 });
    expect([narrow.column, narrow.leastWidth, narrow.area.w, narrow.boxes.size]).toEqual([true, 660, 600, 0]);
});

test("3. shares end on grid lines: three equal shares in an area 1000 wide are 340, 320 and 340", () => {
    const third = 100 / 3;
    const page = group("page", "across", ["a", "b", "c"].map((key) => tile(key, share(third), share(), KPI)));
    const layout = layoutPage(page, { w: 1020, h: 620 });
    expect(layout.area.w).toBe(1000);
    expect(["a", "b", "c"].map((key) => layout.boxes.get(key)!.w)).toEqual([340, 320, 340]);
    expect(["a", "b", "c"].map((key) => layout.boxes.get(key)!.x)).toEqual([0, 340, 660]);
});

test("4. a content height: a KPI whose content's box is 121 px takes 140, and the chart under it the 460 left of 600", () => {
    const page = group("page", "down", [tile("kpi", share(), content(), KPI), tile("chart", share(), share(100), CHART)]);
    const layout = layoutPage(page, { w: 1020, h: 620 }, undefined, (key, axis) => (key === "kpi" && axis === "h" ? 121 : 0));
    expect(layout.area.h).toBe(600);
    expect([layout.boxes.get("kpi")!.h, layout.boxes.get("chart")!.h]).toEqual([140, 460]);
});

test("4. pageArea keeps the room's whole cells and splits the rest either side", () => {
    expect(pageArea({ w: 1290, h: 735 })).toEqual({ w: 1260, h: 700, ox: 5, oy: 7 });
    expect(pageArea({ w: 1290, h: 735 }, { cell: 40, gap: 0 })).toEqual({ w: 1280, h: 720, ox: 5, oy: 7 });
});

const ROOM = { w: 1920, h: 1080 };
const deskLayout = (): PageLayout => layoutPage(desk(), ROOM);
const at = (tree: LayoutNode | null, key: string): LayoutNode => find(tree, key)!.node;

test("5. a typed 333 px becomes 340 px (L2), and never more than 4000", () => {
    expect(at(sizeTo(desk(), "tickets", "w", 333), "tickets").w).toEqual(fixed(340));
    expect(at(sizeTo(desk(), "tickets", "w", 9000), "tickets").w).toEqual(fixed(4000));
    // A content size has no amount: nothing changes.
    const tree = sizeAs(desk(), "messages", "h", "content", deskLayout())!;
    expect(sizeTo(tree, "messages", "h", 50)).toBe(tree);
});

test("5. messages' height made fixed keeps the 400 px it measures, and response becomes share(100) (L16)", () => {
    const tree = sizeAs(desk(), "messages", "h", "fixed", deskLayout());
    expect([at(tree, "messages").h, at(tree, "response").h]).toEqual([fixed(400), share(100)]);
    // Already that kind: the very tree.
    const same = desk();
    expect(sizeAs(same, "messages", "h", "share", deskLayout())).toBe(same);
});

test("5. the line between messages and response moved 100 px down: shares 49.06 and 50.94 (L15)", () => {
    const tree = sizeBy(desk(), "messages", "h", 100, deskLayout());
    const messages = at(tree, "messages").h, response = at(tree, "response").h;
    expect([messages.kind, response.kind]).toEqual(["share", "share"]);
    expect(messages.kind === "share" ? messages.p : NaN).toBeCloseTo(49.06, 2);
    expect(response.kind === "share" ? response.p : NaN).toBeCloseTo(50.94, 2);
    // A move that snaps to nothing writes nothing: the very tree.
    const same = desk();
    expect(sizeBy(same, "messages", "h", 0, deskLayout())).toBe(same);
});

test("5. messages set to 70%: response is 30 (L17)", () => {
    const tree = sizeTo(desk(), "messages", "h", 70);
    expect([at(tree, "messages").h, at(tree, "response").h]).toEqual([share(70), share(30)]);
});

test("5. a KPI dropped above messages, its author giving it content height: the column is KPI content, messages share(40), response share(60) (L13.2)", () => {
    const kpi = tile("kpi", share(), share(), KPI);
    const tree = placeTile(desk(), kpi, { target: "messages", side: "above", edge: false }, undefined, studio, keys());
    const column = at(tree, "column") as LayoutGroup;
    expect(column.children.map((c) => [c.key, c.h])).toEqual([["kpi", content()], ["messages", share(40)], ["response", share(60)]]);
});

test("5. a list dropped on the page's right edge, its author giving it fixed(320): tickets fixed(320), the column share(100), the list fixed(320) (L13.2)", () => {
    const list = tile("list", share(), share(), LIST);
    const tree = placeTile(desk(), list, { target: "", side: "right", edge: true }, undefined, studio, keys()) as LayoutGroup;
    expect(tree.children.map((c) => [c.key, c.w])).toEqual([["tickets", fixed(320)], ["column", share(100)], ["list", fixed(320)]]);
});

test("5. a chart dropped right of response: a new across group takes response's place and its share(60) height; the two are share(50) wide and share(100) high in it (L12, L13.3)", () => {
    const chart = tile("chart", share(), share(), CHART);
    const tree = placeTile(desk(), chart, { target: "response", side: "right", edge: false }, undefined, studio, keys());
    const column = at(tree, "column") as LayoutGroup;
    expect(column.children.map((c) => c.key)).toEqual(["messages", "group-1"]);
    const made = at(tree, "group-1") as LayoutGroup;
    expect([made.dir, made.w, made.h]).toEqual(["across", share(100), share(60)]);
    expect(made.children.map((c) => [c.key, c.w, c.h])).toEqual([["response", share(50), share(100)], ["chart", share(50), share(100)]]);
});

test("5. messages removed: the column goes, and response sits beside tickets with both sizes share(100) (L14, L10)", () => {
    const tree = removeTile(desk(), "messages") as LayoutGroup;
    expect(tree.children.map((c) => [c.key, c.w, c.h])).toEqual([["tickets", fixed(320), share()], ["response", share(100), share(100)]]);
});

test("edits leave the tree they are given untouched", () => {
    const tree = desk(), before = JSON.stringify(tree);
    sizeTo(tree, "messages", "h", 70);
    sizeBy(tree, "messages", "h", 100, deskLayout());
    sizeAs(tree, "messages", "h", "fixed", deskLayout());
    placeTile(tree, tile("chart", share(), share(), CHART), { target: "response", side: "right", edge: false }, undefined, studio, keys());
    placeTile(tree, tile("unused", share(), share(), CHART), { target: "tickets", side: "below", edge: false }, "messages", studio, keys());
    removeTile(tree, "messages");
    equalShares(tree, "column");
    turn(tree, "column", "across");
    expect(JSON.stringify(tree)).toBe(before);
});

test("a group's shares made equal, and a group turned", () => {
    expect((at(equalShares(desk(), "column"), "column") as LayoutGroup).children.map((c) => c.h)).toEqual([share(50), share(50)]);
    // Turned across inside an across page, its children shares along it: it dissolves into the page (L10).
    const page = group("page", "across", [tile("a", share(50), share(), KPI), group("g", "down", [tile("b", share(), share(50), KPI), tile("c", share(), share(50), KPI)], share(50))]);
    const turned = turn(page, "g", "across") as LayoutGroup;
    expect(turned.children.map((c) => [c.key, c.w])).toEqual([["a", share(50)], ["b", share(25)], ["c", share(25)]]);
    // A tile is no group: nothing changes.
    const same = desk();
    expect([turn(same, "tickets", "down"), equalShares(same, "tickets")]).toEqual([same, same]);
});

// ── A group sized by its content (L2) ───────────────────────────────────────

/** A page of a group over a footer that takes the room left: 1000 × 600 of area. */
const over = (row: LayoutGroup): LayoutNode => group("page", "down", [row, tile("foot", share(), share(100), TEXT)]);
const AREA = { w: 1020, h: 620 };
const measured = (sizes: Record<string, number>) => (key: string, axis: LayoutAxis): number => sizes[key + axis] ?? 0;
const heights = (layout: PageLayout, keys: string[]): number[] => keys.map((key) => layout.boxes.get(key)!.h);

test("content 1: a row of content height holding shares is as tall as its tallest tile's content, and the shares as tall as the row", () => {
    const row = group("row", "across", [tile("a", share(50), share(100), TEXT), tile("b", share(50), share(100), TEXT)], share(), content());
    const layout = layoutPage(over(row), AREA, undefined, measured({ ah: 181, bh: 241 }));
    expect(heights(layout, ["row", "a", "b", "foot"])).toEqual([260, 260, 260, 340]);
});

test("content 2: a fixed height in a row of content height holds the row to it", () => {
    const row = group("row", "across", [tile("f", share(50), fixed(300), TEXT), tile("s", share(50), share(100), TEXT)], share(), content());
    const layout = layoutPage(over(row), AREA, undefined, measured({ fh: 501, sh: 181 }));
    expect(heights(layout, ["row", "f", "s", "foot"])).toEqual([320, 320, 320, 280]);
});

test("content 3: a content height in a row of content height keeps its own; a share beside it takes the row's", () => {
    const row = group("row", "across", [tile("c", share(50), content(), TEXT), tile("s", share(50), share(100), TEXT)], share(), content());
    const layout = layoutPage(over(row), AREA, undefined, measured({ ch: 141, sh: 221 }));
    expect(heights(layout, ["row", "c", "s", "foot"])).toEqual([240, 160, 240, 360]);
});

test("content 4: a column of content width is as wide as its widest claim: a share's content, a fixed width its px", () => {
    const column = group("column", "down", [tile("x", share(100), share(50), TEXT), tile("y", fixed(200), share(50), TEXT)], content(), share());
    const page = group("page", "across", [column, tile("main", share(100), share(), TEXT)]);
    const layout = layoutPage(page, AREA, undefined, measured({ xw: 301, yw: 501 }));
    expect(["column", "x", "y", "main"].map((key) => layout.boxes.get(key)!.w)).toEqual([320, 320, 220, 680]);
});

test("content 5: nested — a column of content height inside a row of content height sums its children, and the row takes the taller", () => {
    const inner = group("inner", "down", [tile("p", share(), content(), TEXT), tile("q", share(), fixed(100), TEXT)], share(50), content());
    const row = group("row", "across", [tile("a", share(50), share(100), TEXT), inner], share(), content());
    const layout = layoutPage(over(row), AREA, undefined, measured({ ah: 141, ph: 61 }));
    expect(heights(layout, ["row", "a", "inner", "p", "q", "foot"])).toEqual([200, 200, 200, 80, 120, 400]);
});

// ── A size that fills the room left ─────────────────────────────────────────

const widths = (layout: PageLayout, keys: string[]): number[] => keys.map((key) => layout.boxes.get(key)!.w);
const row = (...children: LayoutNode[]): LayoutGroup => group("page", "across", children);
const kpi = (key: string, w: LayoutSize, h: LayoutSize = share()): LayoutTile => tile(key, w, h, KPI);

test("fill 1: along a group a fill takes what the fixed sizes and the shares leave; several fills take equal parts, each ending on a grid line", () => {
    // 1000 of area: the fixed tile's box is 320, the share's 30% of the 680 left is 200, and the fill takes the 480 after it.
    expect(widths(layoutPage(row(kpi("a", share(30)), kpi("b", fill()), kpi("c", fixed(300))), AREA), ["a", "b", "c"])).toEqual([200, 480, 320]);
    expect(widths(layoutPage(row(kpi("a", fixed(300)), kpi("b", fill()), kpi("c", fill())), AREA), ["a", "b", "c"])).toEqual([320, 340, 340]);
    expect(widths(layoutPage(row(kpi("a", fill()), kpi("b", fill()), kpi("c", fill())), AREA), ["a", "b", "c"])).toEqual([340, 320, 340]);
});

test("fill 2: across a group a fill is the whole of it; shares that leave no room hold a fill to its least size", () => {
    const column = group("page", "down", [kpi("t", fill(), fixed(200)), kpi("u", share(50), share(100))]);
    expect(widths(layoutPage(column, AREA), ["t", "u"])).toEqual([1000, 500]);
    // Shares of 100 and a fill: the fill is its least box (140 + 20), which the two shares pay for a cell at a time.
    expect(widths(layoutPage(row(kpi("a", share(50)), kpi("b", share(50)), kpi("c", fill())), AREA), ["a", "b", "c"])).toEqual([420, 420, 160]);
});

test("fill 3: a card dropped beside the page's only tile, half the page wide: the tile keeps its width and the card fills the room beside it (L12)", () => {
    const line = tile("line", share(50), share(), CHART);
    const before = layoutPage(line, ROOM);
    const tree = placeTile(line, tile("bar", share(), share(), CHART), { target: "line", side: "right", edge: false }, undefined, studio, keys()) as LayoutGroup;
    expect([tree.dir, tree.w, tree.h]).toEqual(["across", share(), share()]);
    expect(tree.children.map((c) => [c.key, c.w, c.h])).toEqual([["line", share(50), share()], ["bar", fill(), share()]]);
    const after = layoutPage(tree, ROOM);
    expect(after.boxes.get("line")!.w).toBe(before.boxes.get("line")!.w);
    expect(after.boxes.get("bar")!.x + after.boxes.get("bar")!.w).toBe(after.area.w);
    // Under it: the tile keeps its half width, and the card is the page's width.
    const under = placeTile(line, tile("table", share(), share(), TABLE), { target: "line", side: "below", edge: false }, undefined, studio, keys()) as LayoutGroup;
    expect([under.dir, under.w, under.h]).toEqual(["down", share(), share()]);
    expect(under.children.map((c) => [c.key, c.w, c.h])).toEqual([["line", share(50), share(50)], ["table", share(), share(50)]]);
});

test("fill 4: beside a tile half its column wide, the new row takes the column's width, the tile keeps its half and the card fills the rest (L12)", () => {
    const page = group("page", "down", [tile("t", share(50), share(50), CHART), tile("foot", share(), share(50), TEXT)]);
    const tree = placeTile(page, tile("bar", share(), share(), CHART), { target: "t", side: "right", edge: false }, undefined, studio, keys());
    const made = at(tree, "group-1") as LayoutGroup;
    expect([made.dir, made.w, made.h]).toEqual(["across", share(), share(50)]);
    expect(made.children.map((c) => [c.key, c.w, c.h])).toEqual([["t", share(50), share()], ["bar", fill(), share()]]);
    // A fixed width keeps its px, and the card fills the room left; a third card beside them is one more fill.
    const fixedPage = group("page", "down", [tile("t", fixed(320), share(50), CHART), tile("foot", share(), share(50), TEXT)]);
    const two = placeTile(fixedPage, tile("bar", share(), share(), CHART), { target: "t", side: "right", edge: false }, undefined, studio, keys());
    expect((at(two, "group-1") as LayoutGroup).children.map((c) => [c.key, c.w])).toEqual([["t", fixed(320)], ["bar", fill()]]);
    const three = placeTile(two, tile("pie", share(), share(), CHART), { target: "t", side: "left", edge: false }, undefined, studio, keys());
    expect((at(three, "group-1") as LayoutGroup).children.map((c) => [c.key, c.w])).toEqual([["pie", fill()], ["t", fixed(320)], ["bar", fill()]]);
    // The page's only tile, fixed on both axes: a card beside it makes a row of the tile's height, and fills its width.
    const lone = placeTile(tile("t", fixed(300), fixed(160), CHART), tile("bar", share(), share(), CHART), { target: "", side: "right", edge: true }, undefined, studio, keys()) as LayoutGroup;
    expect([lone.dir, lone.w, lone.h]).toEqual(["across", share(), fixed(160)]);
    expect(lone.children.map((c) => [c.key, c.w, c.h])).toEqual([["t", fixed(300), share()], ["bar", fill(), share()]]);
});

test("fill 11: a tile as tall as its row grows only as the row does: its handle moved down is the row's, and moved up the tile's alone (L15)", () => {
    // A row 160 px high, the page's own node: a tile of it made taller makes the row taller, its neighbour with it.
    const lone = group("page", "across", [kpi("a", fixed(300)), kpi("b", fill())], share(), fixed(160));
    const laid = layoutPage(lone, ROOM);
    const taller = sizeBy(lone, "b", "h", 100, laid) as LayoutGroup;
    expect([taller.h, at(taller, "a").h, at(taller, "b").h]).toEqual([fixed(260), share(), share()]);
    const drawn = layoutPage(taller, ROOM);
    expect([drawn.boxes.get("a")!.h, drawn.boxes.get("b")!.h]).toEqual([280, 280]);
    // Made shorter, the tile alone changes: the row keeps its height.
    const shorter = sizeBy(lone, "b", "h", -40, laid) as LayoutGroup;
    expect(shorter.h).toEqual(fixed(160));
    expect(layoutPage(shorter, ROOM).boxes.get("b")!.h).toBe(140);
    // A row over a chart in a column: the tile's handle moves the line under the row, and the chart gives the room.
    const page = group("page", "down", [group("top", "across", [kpi("a", share(50)), kpi("b", share(50))], share(), fixed(160)), tile("chart", share(), share(), CHART)]);
    const before = layoutPage(page, ROOM);
    const moved = sizeBy(page, "a", "h", 60, before)!;
    expect(at(moved, "top").h).toEqual(fixed(220));
    const after = layoutPage(moved, ROOM);
    expect(after.boxes.get("top")!.h - before.boxes.get("top")!.h).toBe(60);
    expect(before.boxes.get("chart")!.h - after.boxes.get("chart")!.h).toBe(60);
    // A height in px holds whatever its row's (L7): a fixed tile's handle takes it past its row, the row as tall as it.
    const held = group("page", "down", [group("top", "across", [kpi("a", share(50), fixed(160)), kpi("b", share(50))], share(), content()), tile("chart", share(), share(), CHART)]);
    const grown = sizeBy(held, "a", "h", 100, layoutPage(held, ROOM))!;
    expect(at(grown, "a").h).toEqual(fixed(260));
    const grownLaid = layoutPage(grown, ROOM);
    expect([grownLaid.boxes.get("top")!.h, grownLaid.boxes.get("b")!.h]).toEqual([280, 280]);
    // A tile as wide as its column: its handle moved right is the line between the columns.
    const columns = group("page", "across", [group("left", "down", [kpi("a", share(), share(50)), kpi("b", share(), share(50))], share(40), share()), tile("chart", share(60), share(), CHART)]);
    const wider = sizeBy(columns, "a", "w", 100, layoutPage(columns, ROOM))!;
    const widened = layoutPage(wider, ROOM);
    expect([widened.boxes.get("a")!.w, widened.boxes.get("b")!.w]).toEqual([860, 860]);
    expect(at(wider, "a").w).toEqual(share());
});

test("fill 12: no handle makes a page that fits its room outgrow it: a height in px stops where the page would start to scroll (L15)", () => {
    // 1060 of area down. The page's only tile, 320 px high: its handle stops at the room's foot.
    const lone = kpi("a", share(), fixed(320));
    const grown = sizeBy(lone, "a", "h", 2000, layoutPage(lone, ROOM))!;
    expect(grown.h).toEqual(fixed(1040));
    expect(layoutPage(grown, ROOM).height).toBe(1060);
    // At the foot it grows no further: the very tree.
    expect(sizeBy(grown, "a", "h", 20, layoutPage(grown, ROOM))).toBe(grown);
    // A fixed tile in a row over a chart: the row grows as the chart gives, down to the chart's least box (160), and stops.
    const held = group("page", "down", [group("top", "across", [kpi("a", share(50), fixed(160)), kpi("b", share(50))], share(), content()), tile("chart", share(), share(), CHART)]);
    const most = sizeBy(held, "a", "h", 2000, layoutPage(held, ROOM))!;
    expect(at(most, "a").h).toEqual(fixed(880));
    const laid = layoutPage(most, ROOM);
    expect([laid.height, laid.boxes.get("top")!.h, laid.boxes.get("chart")!.h]).toEqual([1060, 900, 160]);
    // A row that is the page's own node, 160 px high: a tile as tall as it takes the row to the room's foot, and no further.
    const lowRow = group("page", "across", [kpi("a", fixed(300)), kpi("b", fill())], share(), fixed(160));
    expect((sizeBy(lowRow, "b", "h", 2000, layoutPage(lowRow, ROOM)) as LayoutGroup).h).toEqual(fixed(1040));
    // A page whose least heights are taller than its room is one read down (L7): its handle makes it taller still, and shorter.
    const report = tile("a", share(), fixed(2000), { w: 140, h: 1200 });
    const tall = layoutPage(report, ROOM);
    expect([tall.height, tall.fitted]).toEqual([2020, undefined]);
    expect(sizeBy(report, "a", "h", 100, tall)!.h).toEqual(fixed(2100));
    expect(sizeBy(report, "a", "h", -100, tall)!.h).toEqual(fixed(1900));
    expect(sizeBy(report, "a", "h", 9000, tall)!.h).toEqual(fixed(4000));
});

// ── A page taller than its room fits it where it can (L7) ───────────────────

/** A room whose area is 1020 by 600. */
const SHORT = { w: 1040, h: 620 };
const chart = (key: string, h: LayoutSize, w: LayoutSize = share()): LayoutTile => tile(key, w, h, CHART);

test("fit 1: a page of fixed heights taller than its room is as tall as the room: they give way in proportion, a content height holds, every edge on a grid line (L7)", () => {
    // A KPI rail whose content's box is 220, a row of two charts 240 px high and a chart 200 px high: 700 in a room of 600.
    const page = group("page", "down", [
        tile("rail", share(), content(), KPI),
        group("row", "across", [chart("orders", fixed(240), share(66.67)), chart("bars", fixed(240), share(33.33))], share(), content()),
        chart("trend", fixed(200)),
    ]);
    const laid = layoutPage(page, SHORT, undefined, measured({ railh: 220 }));
    expect([laid.area.h, laid.height]).toEqual([600, 600]);
    expect(heights(laid, ["rail", "row", "orders", "bars", "trend"])).toEqual([220, 200, 200, 200, 180]);
    // The tree as laid out holds the heights drawn; the page's own is as it was written.
    expect(["orders", "bars", "trend"].map((key) => at(laid.fitted!, key).h)).toEqual([fixed(180), fixed(180), fixed(160)]);
    expect(["orders", "bars", "trend"].map((key) => at(laid.root, key).h)).toEqual([fixed(240), fixed(240), fixed(200)]);
    // In a room that holds it, nothing gives way.
    const roomy = layoutPage(page, { w: 1040, h: 900 }, undefined, measured({ railh: 220 }));
    expect([roomy.fitted, roomy.height]).toEqual([undefined, 880]);
    expect(heights(roomy, ["rail", "row", "trend"])).toEqual([220, 260, 220]);
});

test("fit 2: heights give way no lower than their tiles' least; equal heights stay within a cell of each other and the page ends at the room's foot (L7)", () => {
    // Three charts 300 px high in 600: 200, 200, 200.
    const three = group("page", "down", [chart("a", fixed(300)), chart("b", fixed(300)), chart("c", fixed(300))]);
    expect(heights(layoutPage(three, SHORT), ["a", "b", "c"])).toEqual([200, 200, 200]);
    // In 580 the room is 560: one gives a cell more than the others.
    const tight = layoutPage(three, { w: 1040, h: 580 });
    expect(tight.height).toBe(560);
    expect(heights(tight, ["a", "b", "c"]).sort()).toEqual([180, 180, 200]);
    // A table 400 px high over a chart 200: the chart stops at its least 140, and the table gives the rest.
    const two = group("page", "down", [tile("table", share(), fixed(600), TABLE), chart("c", fixed(200))]);
    const laid = layoutPage(two, { w: 1040, h: 520 });
    expect(heights(laid, ["table", "c"])).toEqual([340, 160]);
    // A lone tile typed 2000 px high is drawn as tall as its room.
    const lone = chart("a", fixed(2000));
    expect([layoutPage(lone, ROOM).height, layoutPage(lone, ROOM).fitted!.h]).toEqual([1060, fixed(1040)]);
});

test("fit 3: a page whose least heights are taller than its room keeps every height and is read down; so does a page its host gives no height (L7, L9)", () => {
    // Six charts 240 px high: their least boxes, 160 each, are 960 — taller than 600.
    const six = group("page", "down", ["a", "b", "c", "d", "e", "f"].map((key) => chart(key, fixed(240))));
    const laid = layoutPage(six, SHORT);
    expect([laid.fitted, laid.height]).toEqual([undefined, 1560]);
    expect(heights(laid, ["a", "f"])).toEqual([260, 260]);
    // Read down, its last chart's handle makes it taller and the page with it: no room's foot stops it (L15).
    const longer = sizeBy(six, "f", "h", 100, laid)!;
    expect(["a", "f"].map((key) => at(longer, key).h)).toEqual([fixed(240), fixed(340)]);
    expect(layoutPage(longer, SHORT).height).toBe(1660);
    // No height given: the page is as tall as its heights make it.
    const three = group("page", "down", [chart("a", fixed(300)), chart("b", fixed(300)), chart("c", fixed(300))]);
    const flowing = layoutPage(three, { w: 1040, h: 0 });
    expect([flowing.fitted, flowing.height]).toEqual([undefined, 960]);
});

test("fit 4: on a page whose heights gave way a handle moves its node as it is drawn and writes that node alone, every height it leaves as written; so a change of kind, and an amount typed (L15, L16, L17)", () => {
    // Three charts 300 px high in 600: each drawn 180 px high, a box of 200.
    const three = group("page", "down", [chart("a", fixed(300)), chart("b", fixed(300)), chart("c", fixed(300))]);
    const laid = layoutPage(three, SHORT);
    expect(heights(laid, ["a", "b", "c"])).toEqual([200, 200, 200]);
    // The line under the first moved 20 px down: the first is drawn 20 px taller and the second 20 px shorter, each written
    // as what its 300 px was to the 180 drawn, of its new height: 333 and 267, to a cell. The third keeps its 300 px.
    const moved = sizeBy(three, "a", "h", 20, laid)!;
    expect(["a", "b", "c"].map((key) => at(moved, key).h)).toEqual([fixed(340), fixed(260), fixed(300)]);
    const after = layoutPage(moved, SHORT);
    expect([after.height, heights(after, ["a", "b", "c"])]).toEqual([600, [220, 180, 200]]);
    // The last one's handle moved 40 px down, past the room's foot: it is drawn 40 px taller, the two over it giving way
    // to it by 20 px each. 380 px is the least that draws it 220 high here; the two keep their 300 px.
    const grown = sizeBy(three, "c", "h", 40, laid)!;
    expect(["a", "b", "c"].map((key) => at(grown, key).h)).toEqual([fixed(300), fixed(300), fixed(380)]);
    expect(heights(layoutPage(grown, SHORT), ["a", "b", "c"])).toEqual([180, 180, 240]);
    // In a room that holds them the page is as it was written: 300, 300 and 380.
    const roomy = layoutPage(grown, { w: 1040, h: 1100 });
    expect([roomy.fitted, heights(roomy, ["a", "b", "c"])]).toEqual([undefined, [320, 320, 400]]);
    // It stops where the others are at their least, 140 px, the page still as tall as its room; moved on, the very tree.
    const most = sizeBy(three, "c", "h", 2000, laid)!;
    const mostLaid = layoutPage(most, SHORT);
    expect(["a", "b"].map((key) => at(most, key).h)).toEqual([fixed(300), fixed(300)]);
    expect([mostLaid.height, heights(mostLaid, ["a", "b", "c"])]).toEqual([600, [160, 160, 280]]);
    expect(sizeBy(most, "c", "h", 20, mostLaid)).toBe(most);
    // A width changed leaves the heights as written.
    const row = group("page", "down", [group("top", "across", [chart("a", fixed(400), share(50)), chart("b", fixed(400), share(50))], share(), content()), chart("c", fixed(400))]);
    const rowLaid = layoutPage(row, SHORT);
    expect(rowLaid.fitted).toBeDefined();
    expect(at(sizeBy(row, "a", "w", 100, rowLaid)!, "c").h).toEqual(fixed(400));
    // A height typed is that tile's alone: the others keep the heights written, and the page fits its room again.
    const typed = sizeTo(three, "a", "h", 200)!;
    expect(["a", "b", "c"].map((key) => at(typed, key).h)).toEqual([fixed(200), fixed(300), fixed(300)]);
    const typedLaid = layoutPage(typed, SHORT);
    expect(typedLaid.height).toBe(600);
    expect(heights(typedLaid, ["a", "b", "c"])).toEqual([160, 220, 220]);
    // A height made a share takes the room the heights in px leave it — here none, so its least; they keep their 300 px.
    const shared = sizeAs(three, "a", "h", "share", laid)!;
    expect(["a", "b", "c"].map((key) => at(shared, key).h)).toEqual([share(100), fixed(300), fixed(300)]);
    expect(heights(layoutPage(shared, SHORT), ["a", "b", "c"])).toEqual([160, 220, 220]);
    // Made a fill and then fixed again, it is the px it is drawn at, and they keep theirs still.
    const filled = sizeAs(three, "a", "h", "fill", laid)!;
    const again = sizeAs(filled, "a", "h", "fixed", layoutPage(filled, SHORT))!;
    expect(["a", "b", "c"].map((key) => at(again, key).h)).toEqual([fixed(140), fixed(300), fixed(300)]);
});

test("fit 5: a tile sized on a page that fits a short room is the size it was given in a taller one, and no other tile's height is written (L7, L15)", () => {
    // Fit 1's page: a rail 220 high, a row of two charts 240 px high and a chart 200 px high, in 600: drawn 180, 180 and 160.
    const page = group("page", "down", [
        tile("rail", share(), content(), KPI),
        group("row", "across", [chart("orders", fixed(240), share(66.67)), chart("bars", fixed(240), share(33.33))], share(), content()),
        chart("trend", fixed(200)),
    ]);
    const rail = measured({ railh: 220 });
    const laid = layoutPage(page, SHORT, undefined, rail);
    const written = (tree: LayoutNode | null): LayoutSize[] => ["orders", "bars", "trend"].map((key) => at(tree, key).h);
    // A chart's handle moved 20 px up: it is drawn 160 high beside its neighbour's 180. The page is seen at a scale — its
    // 240 px drawn 180 — and the chart is written at it: 180 px, the most the room draws 160 high. The two the move leaves
    // keep their 240 and 200 px.
    const shorter = sizeBy(page, "orders", "h", -20, laid)!;
    expect(written(shorter)).toEqual([fixed(180), fixed(240), fixed(200)]);
    expect(heights(layoutPage(shorter, SHORT, undefined, rail), ["orders", "bars", "row", "trend"])).toEqual([180, 200, 200, 180]);
    // A room 300 px taller holds the page as written: the chart 180, its neighbour 240, the last 200.
    const tall = layoutPage(shorter, { w: 1040, h: 920 }, undefined, rail);
    expect([tall.fitted, heights(tall, ["orders", "bars", "trend"])]).toEqual([undefined, [200, 260, 220]]);
    // Three charts 300 px high, each drawn 180: the last made 20 px shorter is written 260 px — 160 at the page's scale,
    // 267, to a cell — not the 160 it is drawn at. In a room of 880 the page is still the taller, and ends at the room's
    // foot; written 160 px it would end 60 px short of it.
    const three = group("page", "down", [chart("a", fixed(300)), chart("b", fixed(300)), chart("c", fixed(300))]);
    const less = sizeBy(three, "c", "h", -20, layoutPage(three, SHORT))!;
    expect(["a", "b", "c"].map((key) => at(less, key).h)).toEqual([fixed(300), fixed(300), fixed(260)]);
    expect(heights(layoutPage(less, SHORT), ["a", "b", "c"])).toEqual([220, 200, 180]);
    const foot = (layout: PageLayout): number => layout.boxes.get("c")!.y + layout.boxes.get("c")!.h;
    const roomier = layoutPage(less, { w: 1040, h: 900 });
    expect([roomier.area.h, foot(roomier), heights(roomier, ["a", "b", "c"])]).toEqual([880, 880, [300, 300, 280]]);
    expect(foot(layoutPage(sizeTo(three, "c", "h", 160)!, { w: 1040, h: 900 }))).toBe(820);
    // The last chart's handle moved 20 px down, at the room's foot: it is drawn 180 high and the row over it 160.
    const taller = sizeBy(page, "trend", "h", 20, laid)!;
    expect(written(taller)).toEqual([fixed(240), fixed(240), fixed(260)]);
    expect(heights(layoutPage(taller, SHORT, undefined, rail), ["row", "trend"])).toEqual([180, 200]);
    // 40 px down: 200 high, the row at its charts' least, 140. Further is the same page.
    const tallest = sizeBy(page, "trend", "h", 40, laid)!;
    expect(written(tallest)).toEqual([fixed(240), fixed(240), fixed(320)]);
    expect(heights(layoutPage(tallest, SHORT, undefined, rail), ["row", "trend"])).toEqual([160, 220]);
    expect(written(sizeBy(page, "trend", "h", 400, laid)!)).toEqual(written(tallest));
    // A chart made a share of its row's height is as tall as the row: nothing moves, and no height in px is written.
    const shared = sizeAs(page, "orders", "h", "share", laid)!;
    expect(written(shared)).toEqual([share(100), fixed(240), fixed(200)]);
    expect(heights(layoutPage(shared, SHORT, undefined, rail), ["orders", "bars", "trend"])).toEqual([200, 200, 180]);
});

test("fill 5: a card dropped in a group whose shares leave room empty fills that room; among fills it is one more fill (L13)", () => {
    const short = row(kpi("a", share(30)), kpi("b", share(30)));
    const card = kpi("c", share());
    const beside = placeTile(short, card, { target: "b", side: "right", edge: false }, undefined, studio, keys()) as LayoutGroup;
    expect(beside.children.map((c) => [c.key, c.w])).toEqual([["a", share(30)], ["b", share(30)], ["c", fill()]]);
    const edge = placeTile(short, card, { target: "", side: "left", edge: true }, undefined, studio, keys()) as LayoutGroup;
    expect(edge.children.map((c) => [c.key, c.w])).toEqual([["c", fill()], ["a", share(30)], ["b", share(30)]]);
    const filled = placeTile(row(kpi("a", fill()), kpi("b", fill())), card, { target: "b", side: "right", edge: false }, undefined, studio, keys()) as LayoutGroup;
    expect(filled.children.map((c) => c.w)).toEqual([fill(), fill(), fill()]);
    // Beside a page that is a row 60% of its room wide: its tiles keep their widths — as shares of the room now, the row
    // dissolved into the one the drop makes (L10) — and the card fills the room beside them.
    const part = group("page", "across", [kpi("a", share(50)), kpi("b", share(50))], share(60), share());
    const besidePage = placeTile(part, card, { target: "", side: "right", edge: true }, undefined, studio, keys()) as LayoutGroup;
    expect(besidePage.children.map((c) => [c.key, c.w])).toEqual([["a", share(30)], ["b", share(30)], ["c", fill()]]);
    expect(widths(layoutPage(part, ROOM), ["a", "b"])).toEqual([580, 560]);
    expect(widths(layoutPage(besidePage, ROOM), ["a", "b", "c"])).toEqual([580, 560, 760]);
    // Beside a share that has a fill for a neighbour: half that share, as beside any share.
    const halved = placeTile(row(kpi("a", share(40)), kpi("b", fill())), card, { target: "a", side: "right", edge: false }, undefined, studio, keys()) as LayoutGroup;
    expect(halved.children.map((c) => [c.key, c.w])).toEqual([["a", share(20)], ["c", share(20)], ["b", fill()]]);
});

test("fill 13: a card landed under a column of heights in px that leave it no more than its least height is 240 px high, and gives way with them; with room, it fills it (L13)", () => {
    // Three charts 240 px high, boxes of 260: 780. A card dropped under them is the column's fill.
    const three = group("page", "down", [chart("a", fixed(240)), chart("b", fixed(240)), chart("c", fixed(240))]);
    const under: LayoutDrop = { target: "c", side: "below", edge: false };
    const placed = placeTile(three, chart("d", share()), under, undefined, studio, keys())!;
    const all = ["a", "b", "c", "d"];
    expect(at(placed, "d").h).toEqual(fill());
    // In a room of 880 they leave it 100: it is drawn at its least, 140 px, a box of 160, and the three give 20 px each.
    const ROOMY = { w: 1040, h: 900 };
    expect(heights(layoutPage(placed, ROOMY), all)).toEqual([240, 240, 240, 160]);
    // Landed, it is 240 px as they are: the four give way together, each drawn 200 px high, and the page ends at the room's foot.
    const before = JSON.stringify(placed);
    const landed = landedTile(placed, "d", layoutPage(three, ROOMY))!;
    expect(NEWCOMER_HEIGHT).toBe(240);
    expect(all.map((key) => at(landed, key).h)).toEqual([fixed(240), fixed(240), fixed(240), fixed(240)]);
    const laid = layoutPage(landed, ROOMY);
    expect([laid.height, heights(laid, all)]).toEqual([880, [220, 220, 220, 220]]);
    expect(JSON.stringify(placed)).toBe(before);
    // In a room of 600 not even their least heights fit — 640 — and the page is read down: it stood 140 px high under
    // three of 240, and stands 240.
    const read = layoutPage(placed, SHORT);
    expect([read.fitted, read.height, heights(read, ["c", "d"])]).toEqual([undefined, 940, [260, 160]]);
    const down = landedTile(placed, "d", layoutPage(three, SHORT))!;
    const downLaid = layoutPage(down, SHORT);
    expect([at(down, "d").h, downLaid.fitted, downLaid.height, heights(downLaid, ["c", "d"])]).toEqual([fixed(240), undefined, 1040, [260, 260]]);
    // A room of 960 leaves it 180, a cell more than its least: it stays the fill, and takes that room. So in a taller one.
    expect(landedTile(placed, "d", layoutPage(three, { w: 1040, h: 980 }))).toBe(placed);
    expect(landedTile(placed, "d", layoutPage(three, { w: 1040, h: 1100 }))).toBe(placed);
    expect(heights(layoutPage(placed, { w: 1040, h: 1100 }), all)).toEqual([260, 260, 260, 300]);
    // A tile whose least height is more than 240 px is that tall.
    const big = placeTile(three, tile("d", share(), share(), { w: 200, h: 300 }), under, undefined, studio, keys())!;
    expect(at(landedTile(big, "d", layoutPage(three, ROOMY)), "d").h).toEqual(fixed(300));
    // No fill of a full column: beside a share it halves the share; among fills it is one more; in a row it is as tall as
    // the row; and a page laid out as one column lands a card as the drop left it.
    const shared = placeTile(group("page", "down", [chart("a", fixed(240)), chart("b", share(100))]), chart("d", share()), { target: "b", side: "below", edge: false }, undefined, studio, keys())!;
    expect(at(shared, "d").h).toEqual(share(50));
    expect(landedTile(shared, "d", layoutPage(shared, SHORT))).toBe(shared);
    const filling = placeTile(group("page", "down", [chart("a", fixed(600)), chart("b", fill())]), chart("d", share()), { target: "b", side: "below", edge: false }, undefined, studio, keys())!;
    expect([at(filling, "b").h, at(filling, "d").h]).toEqual([fill(), fill()]);
    expect(landedTile(filling, "d", layoutPage(filling, SHORT))).toBe(filling);
    const beside = placeTile(row(kpi("a", fixed(300)), kpi("b", fixed(300))), kpi("d", share()), { target: "b", side: "right", edge: false }, undefined, studio, keys())!;
    expect([at(beside, "d").w, at(beside, "d").h]).toEqual([fill(), share()]);
    expect(landedTile(beside, "d", layoutPage(beside, SHORT))).toBe(beside);
    expect(landedTile(placed, "d", layoutPage(three, { w: 400, h: 800 }))).toBe(placed);
    expect(landedTile(placed, "nowhere", layoutPage(three, ROOMY))).toBe(placed);
});

test("fill 6: a size made a fill takes the room left — along its group the empty room, across it the whole — and has no amount (L16, L17)", () => {
    // 1900 of area: the shares measure 580 and 560, and 760 is empty.
    const short = row(kpi("a", share(30)), kpi("b", share(30)));
    const filled = sizeAs(short, "b", "w", "fill", layoutPage(short, ROOM))!;
    expect(at(filled, "b").w).toEqual(fill());
    const laid = layoutPage(filled, ROOM);
    expect(widths(laid, ["a", "b"])).toEqual([580, 1320]);
    expect(sizeTo(filled, "b", "w", 50)).toBe(filled);
    expect(sizeAs(filled, "b", "w", "fill", laid)).toBe(filled);
    // Back to a share: the share it measures.
    const shared = at(sizeAs(filled, "b", "w", "share", laid), "b").w;
    expect(shared.kind === "share" ? shared.p : NaN).toBeCloseTo(1320 / 1900 * 100, 6);
    // Across its group.
    const column = group("page", "down", [kpi("t", share(50), share(50)), kpi("u", share(), share(50))]);
    const wide = sizeAs(column, "t", "w", "fill", layoutPage(column, ROOM))!;
    expect(layoutPage(wide, ROOM).boxes.get("t")!.w).toBe(1900);
});

test("fill 6: a tile made a fill across its row takes the row with it: the row fills the room its column leaves, and the tile is as tall as the row (L16)", () => {
    // 1060 of area down: a row 200 high over a foot 200 high leaves 620 empty under them.
    const page = (): LayoutNode => group("page", "down", [
        group("row", "across", [kpi("a", share(50), share()), kpi("b", share(50), fixed(100))], share(), fixed(200)),
        kpi("foot", share(), fixed(200)),
    ]);
    const before = layoutPage(page(), ROOM);
    expect([before.boxes.get("row")!.h, before.boxes.get("a")!.h, before.boxes.get("foot")!.h]).toEqual([220, 220, 220]);
    const filled = sizeAs(page(), "a", "h", "fill", before)!;
    expect([at(filled, "a").h, at(filled, "row").h, at(filled, "b").h, at(filled, "foot").h]).toEqual([fill(), fill(), fixed(100), fixed(200)]);
    const after = layoutPage(filled, ROOM);
    expect([after.boxes.get("row")!.h, after.boxes.get("a")!.h, after.boxes.get("b")!.h, after.boxes.get("foot")!.h]).toEqual([840, 840, 120, 220]);
    // A column in a row, likewise: a tile made a fill across the column widens the column into the row's empty room.
    const wide = (): LayoutNode => group("page", "across", [
        group("column", "down", [kpi("t", share(), share(50)), kpi("u", share(), share(50))], share(40), share()),
        kpi("side", fixed(300), share()),
    ]);
    const widened = sizeAs(wide(), "t", "w", "fill", layoutPage(wide(), ROOM))!;
    expect([at(widened, "t").w, at(widened, "column").w, at(widened, "side").w]).toEqual([fill(), fill(), fixed(300)]);
    expect(layoutPage(widened, ROOM).boxes.get("t")!.w).toBe(1900 - 320);
});

test("fill 7: a line moved beside a group's only fill leaves it a fill; two fills a line moves between become the shares they measure (L15)", () => {
    const one = row(kpi("a", share(50)), kpi("b", fill()));
    const moved = sizeBy(one, "a", "w", 100, layoutPage(one, ROOM))!;
    const a = at(moved, "a").w;
    expect(a.kind === "share" ? a.p : NaN).toBeCloseTo(1060 / 1900 * 100, 6);
    expect(at(moved, "b").w).toEqual(fill());
    expect(widths(layoutPage(moved, ROOM), ["a", "b"])).toEqual([1060, 840]);
    const two = row(kpi("a", fill()), kpi("b", fill()), kpi("c", fill()));
    const before = layoutPage(two, ROOM);
    const split = sizeBy(two, "a", "w", 100, before)!;
    expect([at(split, "a").w.kind, at(split, "b").w.kind, at(split, "c").w]).toEqual(["share", "share", fill()]);
    const after = layoutPage(split, ROOM);
    expect(widths(after, ["a", "b", "c"])).toEqual([before.boxes.get("a")!.w + 100, before.boxes.get("b")!.w - 100, before.boxes.get("c")!.w]);
});

test("fill 8: a group's last node made smaller leaves the room empty: its fills become the shares they measure; across its group a fill made smaller is a share (L15)", () => {
    const two = row(kpi("a", fill()), kpi("b", fill()));
    const before = layoutPage(two, ROOM);
    expect(widths(before, ["a", "b"])).toEqual([960, 940]);
    const smaller = sizeBy(two, "b", "w", -100, before)!;
    expect([at(smaller, "a").w.kind, at(smaller, "b").w.kind]).toEqual(["share", "share"]);
    const after = layoutPage(smaller, ROOM);
    expect(widths(after, ["a", "b"])).toEqual([960, 840]);
    expect(after.boxes.get("b")!.x).toBe(960);
    // A fill fills its room: its free edge moves no further out.
    expect(sizeBy(two, "b", "w", 100, before)).toBe(two);
    const column = group("page", "down", [kpi("t", fill(), share(50)), kpi("u", share(), share(50))]);
    const narrowed = at(sizeBy(column, "t", "w", -200, layoutPage(column, ROOM)), "t").w;
    expect(narrowed.kind === "share" ? narrowed.p : NaN).toBeCloseTo(1700 / 1900 * 100, 6);
});

test("fill 9: beside a fill a share set leaves the other shares as they are; a fill taken out hands the shares its room, and a share taken out hands a fill its own (L17, L14)", () => {
    const page = row(kpi("a", share(30)), kpi("b", share(30)), kpi("c", fill()));
    expect((sizeTo(page, "a", "w", 50) as LayoutGroup).children.map((c) => c.w)).toEqual([share(50), share(30), fill()]);
    // The fill keeps 5 at least.
    expect((sizeTo(page, "a", "w", 100) as LayoutGroup).children.map((c) => c.w)).toEqual([share(65), share(30), fill()]);
    expect((removeTile(page, "c") as LayoutGroup).children.map((c) => [c.key, c.w])).toEqual([["a", share(50)], ["b", share(50)]]);
    expect((removeTile(page, "a") as LayoutGroup).children.map((c) => [c.key, c.w])).toEqual([["b", share(30)], ["c", fill()]]);
});

test("fill 10: a group's shares made equal take its fills with them; a group of one fill goes, the fill taking the group's sizes (L10)", () => {
    const page = row(kpi("a", share(20)), kpi("b", fill()), kpi("c", share(30)));
    expect((equalShares(page, "page") as LayoutGroup).children.map((c) => c.w)).toEqual([share(100 / 3), share(100 / 3), share(100 / 3)]);
    expect(tidy(group("g", "across", [kpi("a", fill(), fill())], share(40), fixed(200)))).toEqual(kpi("a", share(40), fixed(200)));
});

// ── Where a drop lands (L11) ────────────────────────────────────────────────

// Example 1 at 1920 × 1080: tickets 0..340 across; messages 340..1900 × 0..420; response × 420..1060.

test("L11.1: within 28 px of the page's edge, a drop is beside the page, on the nearest edge", () => {
    const layout = deskLayout();
    expect(dropAt(layout, 10, 500)).toEqual({ target: "", side: "left", edge: true });
    expect(dropAt(layout, 1890, 500)).toEqual({ target: "", side: "right", edge: true });
    expect(dropAt(layout, 900, 5)).toEqual({ target: "", side: "above", edge: true });
    expect(dropAt(layout, 900, 1050)).toEqual({ target: "", side: "below", edge: true });
    // Over a tile, past the band: the tile's.
    expect(dropAt(layout, 40, 500)?.edge).toBe(false);
});

test("L11.2: on the gap between two neighbours of a group, between them in that group", () => {
    const layout = deskLayout();
    expect(dropAt(layout, 345, 600)).toEqual({ target: "tickets", side: "right", edge: false });
    expect(dropAt(layout, 1000, 415)).toEqual({ target: "messages", side: "below", edge: false });
    // The first neighbour holds the tile being moved: its group may go, so the drop is before the second.
    const page = group("page", "across", [group("column", "down", [tile("m", share(), share(), TABLE), tile("r", share(), share(), CHART)]), tile("t", fixed(320), share(), LIST)]);
    const other = layoutPage(page, ROOM);
    const line = other.boxes.get("column")!.w;
    expect(dropAt(other, line + 2, 600)).toEqual({ target: "column", side: "right", edge: false });
    expect(dropAt(other, line + 2, 600, "m")).toEqual({ target: "t", side: "left", edge: false });
});

test("L11.3: over a tile, on its nearest side", () => {
    const layout = deskLayout();
    expect(dropAt(layout, 1000, 100)).toEqual({ target: "messages", side: "above", edge: false });
    expect(dropAt(layout, 400, 300)).toEqual({ target: "messages", side: "left", edge: false });
    expect(dropAt(layout, 1000, 1000)).toEqual({ target: "response", side: "below", edge: false });
    expect(dropAt(layout, 1850, 700)).toEqual({ target: "response", side: "right", edge: false });
});

test("L11.4: a point under the page's last node lands after that node, across the page", () => {
    // a 0..220 high, b 220..440; the page 1060 high.
    const layout = layoutPage(group("page", "down", [tile("a", share(), fixed(200), KPI), tile("b", share(), fixed(200), KPI)]), ROOM);
    expect(layout.boxes.get("b")!.y + layout.boxes.get("b")!.h).toBe(440);
    expect(dropAt(layout, 900, 700)).toEqual({ target: "b", side: "below", edge: false });
    expect(dropAt(layout, 100, 1000)).toEqual({ target: "b", side: "below", edge: false });
});

test("L11.4: a point under a short tile in a taller row lands below that tile", () => {
    const layout = layoutPage(group("page", "across", [tile("short", share(50), fixed(200), KPI), tile("tall", share(50), share(), KPI)]), ROOM);
    expect(layout.boxes.get("short")!.h).toBe(220);
    expect(dropAt(layout, 400, 700)).toEqual({ target: "short", side: "below", edge: false });
    // In a row inside a column: the descent goes into the row, and lands beside its short tile.
    const nested = layoutPage(group("page", "down", [
        group("row", "across", [tile("s", share(50), fixed(200), KPI), tile("t", share(50), fixed(600), KPI)], share(), content()),
        tile("foot", share(), share(100), KPI),
    ]), ROOM);
    const s = nested.boxes.get("s")!, row = nested.boxes.get("row")!;
    expect(row.h).toBeGreaterThan(s.h + 100);
    expect(dropAt(nested, s.x + 100, s.y + s.h + 60)).toEqual({ target: "s", side: "below", edge: false });
});

test("L11.4: a point right of a row's last fixed tile lands after it, and room a group's shares leave lands after its last child", () => {
    const fixedRow = layoutPage(group("page", "across", [tile("a", fixed(320), share(), KPI), tile("b", fixed(320), share(), KPI)]), ROOM);
    expect(fixedRow.boxes.get("b")!.x + fixedRow.boxes.get("b")!.w).toBe(680);
    expect(dropAt(fixedRow, 1200, 500)).toEqual({ target: "b", side: "right", edge: false });
    const short = layoutPage(group("page", "across", [tile("a", share(50), share(), KPI), tile("b", share(25), share(), KPI)]), ROOM);
    expect(dropAt(short, 1600, 500)).toEqual({ target: "b", side: "right", edge: false });
});

test("L11.4: a page laid out as one column still lands nowhere: it holds no boxes, and the phone's slots serve it", () => {
    expect(dropAt(layoutPage(desk(), { w: 400, h: 800 }), 100, 100)).toBeUndefined();
    const column = layoutPage(group("page", "down", [tile("a", share(), fixed(200), KPI), tile("b", share(), fixed(200), KPI)]), { w: 400, h: 800 });
    expect(column.column).toBe(true);
    expect(dropAt(column, 200, 700)).toBeUndefined();
});

test("L11.5: on an empty page, it is the page — and a page whose only tile is the one moved is empty", () => {
    expect(dropAt(null, 300, 300)).toEqual({ target: "", side: "below", edge: true });
    const alone = layoutPage(tile("only", share(), share(), KPI), ROOM);
    expect(dropAt(alone, 500, 500, "only")).toEqual({ target: "", side: "below", edge: true });
    expect(placeTile(null, tile("kpi", fixed(200), content(), KPI), { target: "", side: "below", edge: true }, undefined, studio, keys()))
        .toEqual(tile("kpi", share(), share(), KPI));
});

test("landingOf: noop where a drop leaves the moved tile where it is, a place otherwise", () => {
    const tree = desk();
    const drop = (target: string, side: LayoutDrop["side"], edge = false): LayoutDrop => ({ target, side, edge });
    // Beside itself.
    expect(landingOf(tree, drop("messages", "left"), "messages").kind).toBe("noop");
    // Beside the neighbour after it, on the side facing it; beside the one before it, likewise.
    expect(landingOf(tree, drop("response", "above"), "messages").kind).toBe("noop");
    expect(landingOf(tree, drop("messages", "below"), "response").kind).toBe("noop");
    expect(landingOf(tree, drop("response", "below"), "messages").kind).toBe("place");
    expect(landingOf(tree, drop("response", "right"), "messages").kind).toBe("place");
    // At the page's edge it already stands against.
    expect(landingOf(tree, drop("", "left", true), "tickets").kind).toBe("noop");
    expect(landingOf(tree, drop("", "right", true), "tickets").kind).toBe("place");
    expect(landingOf(tree, drop("", "above", true), "tickets").kind).toBe("place");
    // The page's only tile goes nowhere; a card always lands.
    expect(landingOf(tile("only", share(), share(), KPI), drop("", "right", true), "only").kind).toBe("noop");
    expect(landingOf(tree, drop("messages", "left"), undefined)).toEqual({ kind: "place", drop: drop("messages", "left") });
});

// ── The reader's rule for a flat list (L10) ─────────────────────────────────

const least = (): LayoutExtent => KPI;

test("L10's reader: one root is the page, laid out as written", () => {
    const tree = treeOf([
        { key: "page", parent: undefined, width: share(), height: share(), direction: "down" },
        { key: "a", parent: "page", width: share(), height: content(), direction: undefined },
    ], least);
    // Untidy (a group of one) and left so.
    expect(tree).toEqual(group("page", "down", [tile("a", share(), content(), KPI)]));
});

test("L10's reader: several roots are the children of a down group that fills its room, in their order", () => {
    const tree = treeOf([
        { key: "a", parent: undefined, width: share(), height: content(), direction: undefined },
        { key: "b", parent: undefined, width: share(50), height: fixed(200), direction: undefined },
    ], least);
    expect(tree).toEqual(group("", "down", [tile("a", share(), content(), KPI), tile("b", share(50), fixed(200), KPI)]));
    expect(treeOf([], least)).toBeNull();
});

test("L10's reader: an entry whose parent is missing, itself, or a tile is a root", () => {
    const entries = (parent: string, direction: "across" | undefined) => [
        { key: "t", parent: undefined, width: share(), height: share(), direction: undefined },
        { key: "x", parent, width: share(), height: share(), direction },
    ];
    const roots = (parent: string, direction: "across" | undefined): string[] =>
        (treeOf(entries(parent, direction), least) as LayoutGroup).children.map((c) => c.key);
    expect(roots("nowhere", undefined)).toEqual(["t", "x"]);
    expect(roots("x", "across")).toEqual(["t", "x"]);
    expect(roots("t", undefined)).toEqual(["t", "x"]);
});

// ── The arrows and a phone's slots ──────────────────────────────────────────

test("an arrow reaches the nearest tile that way overlapping this one across it; in one column, the reading order", () => {
    const layout = deskLayout();
    // Both lie right of the tickets, the same distance away: the response's middle is nearer the tickets'.
    expect(neighbourOf(layout, "tickets", "right")).toBe("response");
    expect(neighbourOf(layout, "response", "left")).toBe("tickets");
    expect(neighbourOf(layout, "messages", "down")).toBe("response");
    expect(neighbourOf(layout, "response", "up")).toBe("messages");
    expect(neighbourOf(layout, "tickets", "up")).toBeUndefined();
    const column = layoutPage(desk(), { w: 400, h: 800 });
    expect(["tickets", "messages", "response"].map((key) => neighbourOf(column, key, "down"))).toEqual(["messages", "response", undefined]);
    expect(neighbourOf(column, "messages", "left")).toBeUndefined();
});

test("a phone's canvas offers a slot before the first tile and after each, a sibling in that tile's group, none that leaves the moved tile where it is", () => {
    const tree = desk();
    expect(placeSlots(tree, undefined)).toEqual([
        { target: "tickets", side: "left", edge: false },
        { target: "tickets", side: "right", edge: false },
        { target: "messages", side: "below", edge: false },
        { target: "response", side: "below", edge: false },
    ]);
    expect(placeSlots(tree, "messages")).toEqual([
        { target: "tickets", side: "left", edge: false },
        { target: "tickets", side: "right", edge: false },
        { target: "response", side: "below", edge: false },
    ]);
    expect(placeSlots(null, undefined)).toEqual([{ target: "", side: "below", edge: true }]);
});

// ── The property test: every edit leaves a tidy tree, laid out cleanly ──────

/** A small seeded generator: the same pages every run. */
function seeded(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const isGroupNode = (node: LayoutNode): node is LayoutGroup => "children" in node;
const along = (dir: "across" | "down"): LayoutAxis => (dir === "across" ? "w" : "h");
const shareOf = (s: LayoutSize): number => (s.kind === "share" ? s.p : 0);

/** L10: no empty group, no group of one, no group that dissolves into its parent. */
function untidy(node: LayoutNode, parent: LayoutGroup | null): string | undefined {
    if (!isGroupNode(node)) return undefined;
    if (node.children.length < 2) return `${node.key} holds ${node.children.length}`;
    const k = along(node.dir), c = k === "w" ? "h" : "w";
    if (parent !== null && parent.dir === node.dir && node[k].kind === "share" && (node[c].kind === "fill" || shareOf(node[c]) >= 99.999)
        && node.children.every((g) => g[k].kind === "share") && node.children.reduce((a, g) => a + shareOf(g[k]), 0) > 99.999) {
        return `${node.key} dissolves into ${parent.key}`;
    }
    for (const child of node.children) {
        const found = untidy(child, node);
        if (found !== undefined) return found;
    }
    return undefined;
}

/**
 * The least a box may be on an axis, as the layout holds it: a fixed height holds — the height the page is laid out
 * with, where its fixed heights gave way to its room; a fixed width gives way to its least.
 */
function leastBox(node: LayoutNode, k: LayoutAxis, layout: PageLayout): number {
    const m = layout.least.get(node.key)![k], s = node[k];
    if (s.kind !== "fixed") return m;
    const own = Math.max(20, Math.round(s.px / 20) * 20) + 20, fixedBox = isGroupNode(node) || k === "h" ? Math.max(own, m) : own;
    return k === "h" ? fixedBox : Math.min(fixedBox, m);
}

/** What a laid-out page breaks: two tiles over each other, an edge off the grid, a box under its least, shares past 100. */
function broken(tree: LayoutNode, layout: PageLayout, room: { w: number; h: number }, tileContent: (key: string, axis: LayoutAxis) => number): string | undefined {
    const tiles: LayoutTile[] = [], groups: LayoutGroup[] = [], nodes: LayoutNode[] = [];
    // The tree as laid out: the page's own, or — where its fixed heights gave way to its room — those heights as drawn.
    walk(layout.fitted ?? tree, (node) => { nodes.push(node); if (isGroupNode(node)) groups.push(node); else tiles.push(node); });
    if (layout.fitted !== undefined) {
        // Heights that gave way: the page no taller than its room, and no height above the one written or under its tile's least.
        if (layout.height! > layout.area.h) return `fitted, and ${layout.height} tall in ${layout.area.h}`;
        for (const node of nodes) {
            const was = find(tree, node.key)!.node.h, now = node.h;
            if (was.kind !== "fixed" || now.kind !== "fixed") { if (was.kind !== now.kind) return `${node.key}'s height changed kind`; continue; }
            const from = Math.max(20, Math.round(was.px / 20) * 20);
            if (now.px > from) return `${node.key} grew from ${from} to ${now.px}`;
            if (!isGroupNode(node) && now.px < Math.min(from, Math.ceil(node.least.h / 20) * 20)) return `${node.key} fitted to ${now.px}, under its least`;
        }
    } else if (!layout.column && layout.height! > layout.area.h && layout.area.h > 0) {
        // Taller than its room and nothing gave way: even at its tiles' least heights the page is taller.
        const least = structuredClone(tree);
        walk(least, (node) => { if (node.h.kind === "fixed" && !isGroupNode(node)) node.h = fixed(Math.min(node.h.px, node.least.h)); else if (node.h.kind === "fixed") node.h = fixed(20); });
        if (layoutPage(least, room, undefined, tileContent).height! <= layout.area.h) return "taller than its room, though its least heights fit";
    }
    for (const group of groups) {
        const k = along(group.dir), total = group.children.reduce((a, c) => a + shareOf(c[k]), 0);
        if (total > 100 + 1e-6) return `${group.key}'s shares total ${total}`;
    }
    if (layout.column) return undefined;
    for (const node of nodes) {
        const box = layout.boxes.get(node.key)!;
        if ([box.x, box.y, box.w, box.h].some((v) => v % 20 !== 0)) return `${node.key} off the grid: ${JSON.stringify(box)}`;
        for (const k of ["w", "h"] as const) if (box[k] < leastBox(node, k, layout)) return `${node.key} ${k} ${box[k]} under ${leastBox(node, k, layout)}`;
    }
    for (let i = 0; i < tiles.length; i++) {
        for (let j = i + 1; j < tiles.length; j++) {
            const a = layout.boxes.get(tiles[i]!.key)!, b = layout.boxes.get(tiles[j]!.key)!;
            if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) return `${tiles[i]!.key} over ${tiles[j]!.key}`;
        }
    }
    return undefined;
}

test("every edit leaves a tidy tree, laid out with no overlap, every edge on a grid line, nothing under its least size and no group's shares past 100", () => {
    const next = seeded(1962);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
    const int = (a: number, b: number): number => a + Math.floor(next() * (b - a + 1));
    const LEASTS = [LIST, CHART, TABLE, KPI, TEXT];
    const ROOMS = [{ w: 600, h: 900 }, { w: 1024, h: 768 }, { w: 1280, h: 720 }, { w: 1366, h: 768 }, { w: 1920, h: 1080 }, { w: 2560, h: 1440 }];
    const SIDES = ["left", "right", "above", "below"] as const;
    let n = 0;
    const size = (): LayoutSize => {
        const r = next();
        return r < 0.5 ? share(next() < 0.4 ? 100 : 5 + next() * 95) : r < 0.65 ? fill() : r < 0.87 ? fixed(next() < 0.5 ? int(1, 30) * 20 : int(10, 900)) : content();
    };
    const random = (depth: number): LayoutNode => depth >= 3 || next() < 0.35
        ? tile(`t${n++}`, size(), size(), pick(LEASTS))
        : group(`g${n++}`, pick(["across", "down"] as const), Array.from({ length: int(1, 4) }, () => random(depth + 1)), size(), size());
    const sizes = new Map<string, number>();
    const tileContent = (key: string, axis: LayoutAxis): number => {
        if (!sizes.has(key + axis)) sizes.set(key + axis, axis === "w" ? int(0, 700) : int(0, 500));
        return sizes.get(key + axis)!;
    };
    const newKey = (): string => `g${n++}`;
    let edits = 0, laid = 0;
    for (let page = 0; page < 200; page++) {
        let tree = tidy(random(0));
        if (tree === null) continue;
        const room = pick(ROOMS);
        for (let e = 0; e < 4; e++) {
            const layout = layoutPage(tree, room, undefined, tileContent);
            const nodes: LayoutNode[] = [];
            walk(tree, (node) => nodes.push(node));
            const tiles = nodes.filter((node) => !isGroupNode(node)), groups = nodes.filter(isGroupNode);
            const kinds = ["drop", "edge", "move", "share", "px", "equal", "turn", ...(tiles.length > 1 ? ["remove"] : []),
                ...(layout.column ? [] : ["kind", "line", "free"])];
            const kind = pick(kinds);
            const target = pick(tiles), axis = pick(["w", "h"] as const);
            let after: LayoutNode | null = tree;
            let handle: LayoutAxis | undefined;
            if (kind === "drop" || kind === "edge") {
                const fresh = tile(`t${n++}`, share(), share(), pick(LEASTS));
                after = placeTile(tree, fresh, { target: kind === "edge" ? "" : target.key, side: pick(SIDES), edge: kind === "edge" }, undefined, studio, newKey);
                // In the room it lands in, as the canvas lands a card (L13).
                after = landedTile(after, fresh.key, layout);
            } else if (kind === "move") {
                const drop: LayoutDrop = { target: target.key, side: pick(SIDES), edge: next() < 0.2 };
                const moving = pick(tiles).key;
                if (landingOf(tree, drop, moving).kind === "place") after = placeTile(tree, target, drop, moving, studio, newKey);
            } else if (kind === "remove") after = removeTile(tree, target.key);
            else if (kind === "share") after = sizeTo(tree, pick(nodes).key, axis, int(0, 120), undefined);
            else if (kind === "px") after = sizeTo(tree, pick(nodes).key, axis, int(0, 1200), undefined);
            else if (kind === "equal") after = groups.length ? equalShares(tree, pick(groups).key) : tree;
            else if (kind === "turn") after = groups.length ? turn(tree, pick(groups).key, pick(["across", "down"] as const)) : tree;
            else if (kind === "kind") after = sizeAs(tree, pick(nodes).key, axis, pick(["share", "fixed", "content", "fill"] as const), layout);
            else {
                // A line between two neighbours (a node with one after it), or a free edge (any other).
                const found = find(tree, target.key)!;
                const lined = nodes.filter((node) => { const f = find(tree, node.key)!; return f.parent !== null && f.index < f.parent.children.length - 1; });
                const key = kind === "line" && lined.length ? pick(lined).key : found.node.key;
                const k = kind === "line" && lined.length ? along(find(tree, key)!.parent!.dir) : axis;
                after = sizeBy(tree, key, k, int(-10, 10) * 20, layout);
                handle = k;
            }
            expect(after, `page ${page} edit ${e} ${kind}`).not.toBeNull();
            tree = after!;
            edits++;
            expect(untidy(tree, null), `page ${page} edit ${e} ${kind}`).toBeUndefined();
            const laidOut = layoutPage(tree, room, undefined, tileContent);
            if (!laidOut.column) laid++;
            expect(broken(tree, laidOut, room, tileContent), `page ${page} edit ${e} ${kind}`).toBeUndefined();
            // No handle moved up or down makes a page that fits its room outgrow it (L15).
            if (handle === "h" && !layout.column && !laidOut.column && layout.height! <= layout.area.h) {
                expect(laidOut.height!, `page ${page} edit ${e} ${kind} outgrew its room`).toBeLessThanOrEqual(laidOut.area.h);
            }
        }
    }
    expect(edits).toBe(800);
    // Most pages are laid out, not one column: the invariants are not held vacuously.
    expect(laid).toBeGreaterThan(400);
});

test("a tile given a fixed height below its least height is laid out no shorter than its least height (#1963)", () => {
    const bare = tile("refunds", share(50), fixed(40), { w: 160, h: 80 });
    const card = tile("revenue", share(50), fixed(40), { w: 160, h: 160 });
    const laid = layoutPage(group("page", "across", [bare, card], share(), content()), { w: 1040, h: 900 });
    expect(laid.boxes.get("refunds")!.h - 20).toBe(80);
    expect(laid.boxes.get("revenue")!.h - 20).toBe(160);
});
