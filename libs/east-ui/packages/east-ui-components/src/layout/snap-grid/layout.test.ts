/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The SnapGrid's layout model (#1962): Reference 1's worked numbers, a group
 * sized by its content, where a drop lands, the reader's rule for a flat list,
 * and a seeded property test that every edit leaves a tidy tree laid out with
 * no overlap, every edge on a grid line and nothing under its least size.
 */

import { expect, test } from "vitest";
import {
    content, dropAt, equalShares, find, fixed, landingOf, layoutPage, neighbourOf, pageArea, placeSlots, placeTile, removeTile,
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
    // Empty room a group's shares leave lands nowhere.
    const short = layoutPage(group("page", "across", [tile("a", share(50), share(), KPI), tile("b", share(25), share(), KPI)]), ROOM);
    expect(dropAt(short, 1600, 500)).toBeUndefined();
    // One column holds no boxes: the phone's slots serve it.
    expect(dropAt(layoutPage(desk(), { w: 400, h: 800 }), 100, 100)).toBeUndefined();
});

test("L11.4: on an empty page, it is the page — and a page whose only tile is the one moved is empty", () => {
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
    if (parent !== null && parent.dir === node.dir && node[k].kind === "share" && shareOf(node[c]) >= 99.999
        && node.children.every((g) => g[k].kind === "share") && node.children.reduce((a, g) => a + shareOf(g[k]), 0) > 99.999) {
        return `${node.key} dissolves into ${parent.key}`;
    }
    for (const child of node.children) {
        const found = untidy(child, node);
        if (found !== undefined) return found;
    }
    return undefined;
}

/** The least a box may be on an axis, as the layout holds it: a fixed height holds; a fixed width gives way to its least. */
function leastBox(node: LayoutNode, k: LayoutAxis, layout: PageLayout): number {
    const m = layout.least.get(node.key)![k], s = node[k];
    if (s.kind !== "fixed") return m;
    const own = Math.max(20, Math.round(s.px / 20) * 20) + 20, fixedBox = isGroupNode(node) ? Math.max(own, m) : own;
    return k === "h" ? fixedBox : Math.min(fixedBox, m);
}

/** What a laid-out page breaks: two tiles over each other, an edge off the grid, a box under its least, shares past 100. */
function broken(tree: LayoutNode, layout: PageLayout): string | undefined {
    const tiles: LayoutTile[] = [], groups: LayoutGroup[] = [], nodes: LayoutNode[] = [];
    walk(tree, (node) => { nodes.push(node); if (isGroupNode(node)) groups.push(node); else tiles.push(node); });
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
        return r < 0.6 ? share(next() < 0.4 ? 100 : 5 + next() * 95) : r < 0.85 ? fixed(next() < 0.5 ? int(1, 30) * 20 : int(10, 900)) : content();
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
            if (kind === "drop" || kind === "edge") {
                const fresh = tile(`t${n++}`, share(), share(), pick(LEASTS));
                after = placeTile(tree, fresh, { target: kind === "edge" ? "" : target.key, side: pick(SIDES), edge: kind === "edge" }, undefined, studio, newKey);
            } else if (kind === "move") {
                const drop: LayoutDrop = { target: target.key, side: pick(SIDES), edge: next() < 0.2 };
                const moving = pick(tiles).key;
                if (landingOf(tree, drop, moving).kind === "place") after = placeTile(tree, target, drop, moving, studio, newKey);
            } else if (kind === "remove") after = removeTile(tree, target.key);
            else if (kind === "share") after = sizeTo(tree, pick(nodes).key, axis, int(0, 120), undefined);
            else if (kind === "px") after = sizeTo(tree, pick(nodes).key, axis, int(0, 1200), undefined);
            else if (kind === "equal") after = groups.length ? equalShares(tree, pick(groups).key) : tree;
            else if (kind === "turn") after = groups.length ? turn(tree, pick(groups).key, pick(["across", "down"] as const)) : tree;
            else if (kind === "kind") after = sizeAs(tree, pick(nodes).key, axis, pick(["share", "fixed", "content"] as const), layout);
            else {
                // A line between two neighbours (a node with one after it), or a free edge (any other).
                const found = find(tree, target.key)!;
                const lined = nodes.filter((node) => { const f = find(tree, node.key)!; return f.parent !== null && f.index < f.parent.children.length - 1; });
                const key = kind === "line" && lined.length ? pick(lined).key : found.node.key;
                const k = kind === "line" && lined.length ? along(find(tree, key)!.parent!.dir) : axis;
                after = sizeBy(tree, key, k, int(-10, 10) * 20, layout);
            }
            expect(after, `page ${page} edit ${e} ${kind}`).not.toBeNull();
            tree = after!;
            edits++;
            expect(untidy(tree, null), `page ${page} edit ${e} ${kind}`).toBeUndefined();
            const laidOut = layoutPage(tree, room, undefined, tileContent);
            if (!laidOut.column) laid++;
            expect(broken(tree, laidOut), `page ${page} edit ${e} ${kind}`).toBeUndefined();
        }
    }
    expect(edits).toBe(800);
    // Most pages are laid out, not one column: the invariants are not held vacuously.
    expect(laid).toBeGreaterThan(400);
});
