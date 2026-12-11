/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The SnapGrid's layout model (#1962) — pure, no DOM: a page laid out to its
 * screen as rows and columns that nest, every tile and every group sized in
 * px, as a share or by its content, every edge on a px grid; and what each
 * gesture does to that tree.
 *
 * It is Reference 1 of #1962 written in TypeScript, function for function.
 * Rule numbers (L1 to L17) are the specification's. A node is a tile or a
 * group (L1); its width and height are each a {@link LayoutSize} (L2). A
 * node's box is its visible size plus the gap, so a tile's visible edges sit
 * half a gap inside its box (L3).
 *
 * Edits return a new tree and leave the one given untouched; {@link tidy}
 * alone works in place. {@link sizeBy} and {@link sizeAs} return the very tree
 * given when they change nothing, so the canvas writes nothing.
 *
 * Plain values: the renderer reads East values once, at its boundary
 * (`index.tsx`, `use-snap-grid-editing.ts`).
 *
 * @packageDocumentation
 */

/** Within this many px of the page area's edge, a drop lands beside the page (L11). */
export const EDGE_BAND = 28;
/**
 * Under this width, in px, a page is one column (L8): every tile the full
 * width, in reading order — the canvas at a phone's design width as well.
 */
export const SNAP_GRID_STACKED_BELOW = 480;

/** A grid cell, in px: every edge of every box rests on a multiple of it (L3). */
export const SNAP_GRID_CELL = 20;
/** The gap between tiles, in cells: half of it on each side of every tile (L3). */
export const SNAP_GRID_GAP = 1;
/** The least percent a share is set to (L2, L17). */
export const SHARE_LEAST = 5;
/** The most px a fixed size is set to (L2). */
export const FIXED_MOST = 4000;

/**
 * A node's size on one axis (L2): `share`, `p` percent of the room; `fixed`,
 * the visible tile's px; `content`, its content's own size, rounded up to a
 * cell.
 */
export type LayoutSize =
    | { kind: "share"; p: number }
    | { kind: "fixed"; px: number }
    | { kind: "content" };

/** The kind of a {@link LayoutSize}, without its amount (L16). */
export type LayoutSizeKind = LayoutSize["kind"];

/** How a group lays its children out (L1): side by side, or one under another. */
export type LayoutDirection = "across" | "down";

/** An axis: `w` across the page, `h` down it. */
export type LayoutAxis = "w" | "h";

/** A side of a node a drop lands on (L11): left and right are `across`, above and below are `down`. */
export type LayoutSide = "left" | "right" | "above" | "below";

/** An arrow key, for {@link neighbourOf}. */
export type LayoutArrow = "left" | "right" | "up" | "down";

/** A width and a height, in px. */
export interface LayoutExtent {
    /** Across, in px. */
    w: number;
    /** Down, in px. */
    h: number;
}

/** A tile: a leaf of the page's tree. */
export interface LayoutTile {
    /** Its key, unique in the tree. */
    key: string;
    /** Its width. */
    w: LayoutSize;
    /** Its height. */
    h: LayoutSize;
    /** The visible tile's least width and height, in px (L6). */
    least: LayoutExtent;
}

/** A group: its children laid out across or down, in reading order (L1). */
export interface LayoutGroup {
    /** Its key, unique in the tree. */
    key: string;
    /** Its width. */
    w: LayoutSize;
    /** Its height. */
    h: LayoutSize;
    /** How it lays its children out. */
    dir: LayoutDirection;
    /** Its children, in reading order. */
    children: LayoutNode[];
}

/** A node of the page's tree: a tile or a group (L1). */
export type LayoutNode = LayoutTile | LayoutGroup;

/** The px a page is given to lay out in. */
export interface LayoutRoom {
    /** Its width, in px. */
    w: number;
    /** Its height, in px. */
    h: number;
}

/** How a page is laid out. */
export interface LayoutOptions {
    /** The grid's cell, in px. */
    cell: number;
    /** The gap between tiles, in cells. */
    gap: number;
    /** The px the page keeps for its last grid line: 0 unless a renderer draws one. */
    line: number;
    /** The width, in px, under which a page is one column (L8). */
    narrow: number;
    /** A test's own content sizes, as boxes, by key and axis (`key + "w"`), in place of the ones worked out. */
    measured?: ReadonlyMap<string, number>;
}

/** The options a page is laid out with when none are given. */
export const LAYOUT_DEFAULTS: LayoutOptions = { cell: SNAP_GRID_CELL, gap: SNAP_GRID_GAP, line: 0, narrow: SNAP_GRID_STACKED_BELOW };

/** The page's area (L3): the room's whole cells, and the margin either side of them. */
export interface PageArea {
    /** Its width, in px: whole cells. */
    w: number;
    /** Its height, in px: whole cells. */
    h: number;
    /** The margin at its left, in px. */
    ox: number;
    /** The margin at its top, in px. */
    oy: number;
}

/** A node's box, in the page's own px: its visible size plus the gap. */
export interface LayoutBox {
    /** Its left edge. */
    x: number;
    /** Its top edge. */
    y: number;
    /** Its width. */
    w: number;
    /** Its height. */
    h: number;
}

/** What {@link layoutPage} returns: where every node is, or that the page is one column. */
export interface PageLayout {
    /** The tree it laid out. */
    root: LayoutNode;
    /** Whether the page is one column (L8): it then holds no boxes, and the renderer stacks the tiles in reading order. */
    column: boolean;
    /** Whether a fixed width gave way to fit the room (L7). */
    squeezed: boolean;
    /** Every node's box, tile and group, by key, in the page's own px; empty in one column. */
    boxes: Map<string, LayoutBox>;
    /** The page's area in its room. */
    area: PageArea;
    /** The page's width, in px; absent in one column. */
    width?: number;
    /** The page's height, in px; absent in one column. */
    height?: number;
    /** The least width the page can be laid out at, as a box, in px (L6). */
    leastWidth: number;
    /** Every node's least box, by key, in px (L6); empty in one column. */
    least: Map<string, LayoutExtent>;
}

/**
 * The px a tile's content takes on an axis, as a box (its content and the gap),
 * as measured. A content height is measured at the width the tile is laid out
 * at: widths never depend on heights, so a caller lays out once for the widths,
 * measures, and lays out again.
 */
export type TileContent = (key: string, axis: LayoutAxis) => number | undefined;

/** A node found in a tree: the node, the group it sits in (`null` for the root) and its place there. */
export interface LayoutFound {
    /** The node. */
    node: LayoutNode;
    /** The group it sits in; `null` for the root. */
    parent: LayoutGroup | null;
    /** Its index among its group's children; `-1` for the root. */
    index: number;
}

/**
 * Where a drop lands (L11): beside `target`, on `side`; or, when `edge`, beside
 * the page, a strip its full height or width (`target` is then `""`).
 */
export interface LayoutDrop {
    /** The key of the node it lands beside; `""` for the page. */
    target: string;
    /** The side it lands on. */
    side: LayoutSide;
    /** Whether it lands beside the page. */
    edge: boolean;
}

/** What a drop comes to for what is dragged: a place, or no move at all. */
export type LayoutLanding =
    | { kind: "place"; drop: LayoutDrop }
    | { kind: "noop" };

/** The size a newcomer's author gives it along the group it lands in (L13.2), or none. */
export type LayoutPrefer = (node: LayoutNode, axis: LayoutDirection, edge: boolean) => LayoutSize | null | undefined;

/** One entry of a page's flat list, as {@link treeOf} reads it. */
export interface LayoutEntry {
    /** Its key. */
    key: string;
    /** The key of the group it sits in; `undefined` for none. */
    parent: string | undefined;
    /** Its width. */
    width: LayoutSize;
    /** Its height. */
    height: LayoutSize;
    /** A group's direction; `undefined` for a tile. */
    direction: LayoutDirection | undefined;
}

const KEY = { across: "w", down: "h" } as const satisfies Record<LayoutDirection, LayoutAxis>;
const other = (k: LayoutAxis): LayoutAxis => (k === "w" ? "h" : "w");

/**
 * A share of the room.
 *
 * @param p - The percent; 100 unless given
 * @returns The size
 */
export const share = (p = 100): LayoutSize => ({ kind: "share", p });
/**
 * A fixed size.
 *
 * @param px - The visible tile's px
 * @returns The size
 */
export const fixed = (px: number): LayoutSize => ({ kind: "fixed", px });
/**
 * Its content's own size.
 *
 * @returns The size
 */
export const content = (): LayoutSize => ({ kind: "content" });

const isFull = (s: LayoutSize): boolean => s.kind === "share" && s.p >= 99.999;
const isGroup = (n: LayoutNode): n is LayoutGroup => Array.isArray((n as Partial<LayoutGroup>).children);
const clone = <T>(tree: T): T => JSON.parse(JSON.stringify(tree)) as T;
const optionsOf = (opts: Partial<LayoutOptions> | undefined): LayoutOptions => ({ ...LAYOUT_DEFAULTS, ...opts });
/** A share's percent: a size the caller knows is a share. */
const pOf = (s: LayoutSize): number => (s as { p: number }).p;
const leastOf = (MIN: ReadonlyMap<string, LayoutExtent>, key: string): LayoutExtent => MIN.get(key)!;
const boxOf = (boxes: ReadonlyMap<string, LayoutBox>, key: string): LayoutBox => boxes.get(key)!;

// ---------- the grid (L3) ----------
const gapPx = (o: LayoutOptions): number => o.gap * o.cell;
const near = (v: number, o: LayoutOptions): number => Math.round(v / o.cell) * o.cell;
const up = (v: number, o: LayoutOptions): number => Math.ceil(v / o.cell - 1e-6) * o.cell;

/**
 * A fixed size as laid out: whole cells, one at least.
 *
 * @param s - The fixed size, or its px
 * @param o - The grid
 * @returns The visible tile's px
 */
export const fixedPx = (s: { readonly px: number }, o: Pick<LayoutOptions, "cell">): number => Math.max(o.cell, Math.round(s.px / o.cell) * o.cell);

/** The fixed size a box of `box` px (tile and gap) stands for. */
const fixedFrom = (box: number, o: LayoutOptions): LayoutSize => fixed(Math.max(o.cell, Math.round(box - gapPx(o))));

/**
 * The page's area (L3): the room's whole cells, the rest its margin, split
 * either side.
 *
 * @param room - The px the page is given
 * @param opts - The grid; {@link LAYOUT_DEFAULTS} for what is not given
 * @returns The area and its margins
 */
export function pageArea(room: LayoutRoom, opts?: Partial<LayoutOptions>): PageArea {
    const o = optionsOf(opts);
    const pad = gapPx(o) / 2;
    const W = Math.max(0, room.w - 2 * pad - o.line), H = Math.max(0, room.h - 2 * pad - o.line);
    const w = Math.floor(W / o.cell) * o.cell, h = Math.floor(H / o.cell) * o.cell;
    return { w, h, ox: Math.floor((W - w) / 2), oy: Math.floor((H - h) / 2) };
}

// ---------- the tree (L1) ----------

/**
 * A node of the tree, by key.
 *
 * @param root - The tree
 * @param key - The node's key
 * @returns The node, the group it sits in and its index there; `null` when the tree holds none
 */
export function find(root: LayoutNode | null, key: string): LayoutFound | null {
    const search = (node: LayoutNode, parent: LayoutGroup | null, index: number): LayoutFound | null => {
        if (node.key === key) return { node, parent, index };
        if (isGroup(node)) {
            for (let i = 0; i < node.children.length; i++) {
                const f = search(node.children[i]!, node, i);
                if (f) return f;
            }
        }
        return null;
    };
    return root ? search(root, null, -1) : null;
}

/**
 * Visits every node of the tree, a group before its children, in reading order.
 *
 * @param node - The tree
 * @param fn - What is done with each node
 */
export function walk(node: LayoutNode | null, fn: (node: LayoutNode) => void): void {
    if (!node) return;
    fn(node);
    if (isGroup(node)) node.children.forEach((c) => walk(c, fn));
}

const shares = (group: LayoutGroup): LayoutNode[] => group.children.filter((c) => c[KEY[group.dir]].kind === "share");
const shareTotal = (group: LayoutGroup): number => shares(group).reduce((a, c) => a + pOf(c[KEY[group.dir]]), 0);

/**
 * Tidies a tree (L10), in place: a group with no children goes; a group with
 * one child goes, the child taking the group's size on each axis where its
 * own is a full share and a part share scaled by it; a group in a group of the
 * same direction, a share along it, a full share across it, whose children
 * are all shares totalling 100, dissolves into its parent, its children's
 * shares scaled by its own. Shares along a group totalling over 100 are scaled
 * to 100.
 *
 * @param node - The tree; changed in place
 * @returns The node that stands in `node`'s place, or `null` when nothing is left
 */
export function tidy(node: LayoutNode): LayoutNode | null {
    if (!isGroup(node)) return node;
    const k = KEY[node.dir], c = other(k), out: LayoutNode[] = [];
    for (const ch of node.children.map(tidy).filter((n): n is LayoutNode => Boolean(n))) {
        const dissolves = isGroup(ch) && ch.dir === node.dir && ch[k].kind === "share" && isFull(ch[c])
            && shareTotal(ch) > 99.999 && ch.children.every((g) => g[k].kind === "share");
        if (dissolves) for (const g of ch.children) { g[k] = share(pOf(ch[k]) * pOf(g[k]) / 100); out.push(g); }
        else out.push(ch);
    }
    node.children = out;
    if (!out.length) return null;
    const only = out[0]!;
    if (out.length === 1) {
        for (const a of ["w", "h"] as const) {
            const own = only[a], group = node[a];
            if (own.kind !== "share") continue;
            if (isFull(own)) only[a] = group;
            else if (group.kind === "share") only[a] = share(group.p * own.p / 100);
            else if (group.kind === "fixed") only[a] = fixed(Math.round(group.px * own.p / 100));
        }
        return only;
    }
    const total = shareTotal(node);
    if (total > 100.001) for (const ch of out) if (ch[k].kind === "share") ch[k] = share(pOf(ch[k]) * 100 / total);
    return node;
}

// ---------- least sizes (L6, L7) ----------
const fixedOf = (node: LayoutNode, k: LayoutAxis, m: LayoutExtent, o: LayoutOptions): number => {
    const v = fixedPx(node[k] as { px: number }, o) + gapPx(o);
    return isGroup(node) ? Math.max(v, m[k]) : v;
};

/** The least a node can be on an axis. A fixed height holds; a fixed width gives way, down to its least width. */
function least(node: LayoutNode, k: LayoutAxis, m: LayoutExtent, fit: ReadonlyMap<string, number> | null, o: LayoutOptions): number {
    const s = node[k];
    if (s.kind === "fixed") return k === "h" ? fixedOf(node, k, m, o) : Math.min(fixedOf(node, k, m, o), m[k]);
    if (s.kind === "content") return Math.max(m[k], up((fit && fit.get(node.key + k)) || 0, o));
    return m[k];
}

/** Every node's least box (tile and gap), by key. Returns the node's own. */
function leasts(node: LayoutNode, fit: ReadonlyMap<string, number> | null, o: LayoutOptions, out: Map<string, LayoutExtent>): LayoutExtent {
    let m: LayoutExtent;
    if (!isGroup(node)) m = { w: up(node.least.w, o) + gapPx(o), h: up(node.least.h, o) + gapPx(o) };
    else {
        const k = KEY[node.dir], c = other(k);
        let main = 0, cross = 0;
        for (const ch of node.children) {
            const cm = leasts(ch, fit, o, out), x = ch[c];
            main += least(ch, k, cm, fit, o);
            cross = Math.max(cross, x.kind === "fixed" ? least(ch, c, cm, fit, o) : cm[c]);
        }
        m = k === "w" ? { w: main, h: cross } : { w: cross, h: main };
    }
    out.set(node.key, m);
    return m;
}

/** What the layout is set for across, before any fixed width gives way. */
function wantWidth(node: LayoutNode, MIN: ReadonlyMap<string, LayoutExtent>, fit: ReadonlyMap<string, number>, o: LayoutOptions): number {
    const m = leastOf(MIN, node.key);
    if (node.w.kind === "fixed") return fixedOf(node, "w", m, o);
    if (node.w.kind === "content") return Math.max(m.w, up(fit.get(node.key + "w") || 0, o));
    if (!isGroup(node)) return m.w;
    let sum = 0, most = 0;
    for (const ch of node.children) { const v = wantWidth(ch, MIN, fit, o); sum += v; most = Math.max(most, v); }
    return node.dir === "across" ? sum : most;
}

// ---------- layout (L4, L5, L6, L7) ----------

/** L5: a size the group does not share out: across the group, or the page's own. `Q` is the room. */
function ownSize(node: LayoutNode, k: LayoutAxis, Q: number, MIN: ReadonlyMap<string, LayoutExtent>, fit: ReadonlyMap<string, number>, o: LayoutOptions): number {
    const s = node[k], m = leastOf(MIN, node.key);
    if (s.kind === "fixed") { const f = fixedOf(node, k, m, o); return k === "h" ? f : Math.max(least(node, k, m, fit, o), Math.min(Q, f)); }
    if (s.kind === "content") return Math.max(m[k], Math.min(Q, up(fit.get(node.key + k) || 0, o)));
    return isFull(s) ? Q : Math.max(m[k], Math.min(Q, near(Q * s.p / 100, o)));
}

/** Gives a node its box, then shares its room among its children: every edge on a grid line. */
function pin(
    node: LayoutNode, x: number, y: number, w: number, h: number,
    MIN: ReadonlyMap<string, LayoutExtent>, fit: ReadonlyMap<string, number>, o: LayoutOptions, boxes: Map<string, LayoutBox>,
): void {
    boxes.set(node.key, { x, y, w, h });
    if (!isGroup(node)) return;
    const k = KEY[node.dir], c = other(k), kids = node.children, Q = k === "w" ? h : w;
    let L = k === "w" ? w : h, total = 0, floor = 0;
    const z: number[] = kids.map(() => 0), sharing: number[] = [], fixing: number[] = [];
    kids.forEach((ch, i) => {
        const s = ch[k], m = leastOf(MIN, ch.key);
        if (s.kind === "share") { sharing.push(i); total += s.p; floor += m[k]; return; }
        z[i] = s.kind === "fixed" ? fixedOf(ch, k, m, o) : Math.max(m[k], up(fit.get(ch.key + k) || 0, o));
        if (s.kind === "fixed") fixing.push(i);
        L -= z[i]!;
    });
    // L7: the room cannot hold the fixed sizes and the least sizes beside them: the fixed ones give way,
    // whichever has most to spare first, a cell at a time. A fixed height has nothing to spare.
    let short = floor - L;
    while (short > 0.5) {
        let giver = -1, spare = 0.5;
        for (const i of fixing) {
            const kid = kids[i]!;
            const sp = z[i]! - least(kid, k, leastOf(MIN, kid.key), fit, o);
            if (sp > spare) { spare = sp; giver = i; }
        }
        if (giver < 0) break;
        const cut = Math.min(o.cell, spare, short);
        z[giver] = z[giver]! - cut; L += cut; short -= cut;
    }
    L = Math.max(0, L);
    // L4: each share ends at the running total of shares, to the nearest grid line; shares of 100 take all of it.
    let acc = 0, prev = 0, need = 0;
    sharing.forEach((i, n) => {
        acc += L * pOf(kids[i]![k]) / 100;
        const end = n === sharing.length - 1 && total > 99.999 ? L : Math.max(prev, Math.min(L, near(acc, o)));
        z[i] = end - prev; prev = end;
    });
    // L6: nothing under its least size: the empty room pays first, then whoever has most to give.
    for (const i of sharing) { const l = leastOf(MIN, kids[i]!.key)[k]; if (z[i]! < l) { need += l - z[i]!; z[i] = l; } }
    need -= Math.min(L - prev, need);
    while (need > 0.5) {
        let from = -1, most = 0.5;
        for (const i of sharing) { const give = z[i]! - leastOf(MIN, kids[i]!.key)[k]; if (give > most) { most = give; from = i; } }
        if (from < 0) break;
        const take = Math.min(o.cell, most, need);
        z[from] = z[from]! - take; need -= take;
    }
    let at = 0;
    kids.forEach((ch, i) => {
        const q = ownSize(ch, c, Q, MIN, fit, o);
        if (k === "w") pin(ch, x + at, y, z[i]!, q, MIN, fit, o, boxes); else pin(ch, x, y + at, q, z[i]!, MIN, fit, o, boxes);
        at += z[i]!;
    });
}

/**
 * L2: the size a node's content asks for on an axis, as a box (content and gap), for every node, by key + axis.
 * A tile's is measured. A group's is worked out: along itself the sum of what its children claim, across itself the
 * largest. A child claims its fixed size, or its content's; a share claims its least size along its group (it takes
 * the room left, whatever that is) and its content's size across it (it is as tall as the group, and the group is
 * as tall as its tallest child's content).
 */
function contents(root: LayoutNode, tileContent: TileContent | undefined, o: LayoutOptions): Map<string, number> {
    const pure = new Map<string, LayoutExtent>();
    leasts(root, null, o, pure);
    const fit = new Map<string, number>();
    const of = (node: LayoutNode, k: LayoutAxis): number => {
        let v: number;
        if (!isGroup(node)) v = tileContent ? tileContent(node.key, k) || 0 : 0;
        else {
            const along = KEY[node.dir] === k;
            v = 0;
            for (const ch of node.children) {
                const s = ch[k], m = leastOf(pure, ch.key)[k], asks = of(ch, k);
                const claim = s.kind === "fixed" ? fixedOf(ch, k, leastOf(pure, ch.key), o) : s.kind === "share" && along ? m : Math.max(m, up(asks, o));
                v = along ? v + claim : Math.max(v, claim);
            }
        }
        fit.set(node.key + k, v);
        return v;
    };
    of(root, "w"); of(root, "h");
    return fit;
}

/**
 * Lays a page out in a room (L2 to L9): every node's box, each edge on a grid
 * line; or, under {@link LayoutOptions.narrow} wide or narrower than the
 * page's least width, one column (L8).
 *
 * @param root - The page's node
 * @param room - The px the page is given
 * @param opts - The grid and the width under which the page is one column; {@link LAYOUT_DEFAULTS} for what is not given
 * @param tileContent - The px a tile's content takes on each axis, as a box, as measured ({@link TileContent})
 * @returns Every node's box by key, whether the page is one column (no boxes then), whether a fixed width gave way,
 *   the page's width and height, its area, its least width and every node's least box
 */
export function layoutPage(root: LayoutNode, room: LayoutRoom, opts?: Partial<LayoutOptions>, tileContent?: TileContent): PageLayout {
    const o = optionsOf(opts);
    const area = pageArea(room, o);
    const leastWidth = least(root, "w", leasts(root, null, o, new Map()), null, o);
    if (room.w < o.narrow || leastWidth > area.w) return { root, column: true, squeezed: false, boxes: new Map(), area, leastWidth, least: new Map() };
    const fit = o.measured || contents(root, tileContent, o);
    const MIN = new Map<string, LayoutExtent>(), m = leasts(root, fit, o, MIN);
    let w = ownSize(root, "w", area.w, MIN, fit, o), h = ownSize(root, "h", area.h, MIN, fit, o);
    if (root.w.kind !== "fixed") w = Math.max(m.w, w);
    if (root.h.kind !== "fixed") h = Math.max(m.h, h);
    const boxes = new Map<string, LayoutBox>();
    pin(root, 0, 0, w, h, MIN, fit, o, boxes);
    return { root, column: false, squeezed: wantWidth(root, MIN, fit, o) > area.w + 0.5, boxes, area, width: w, height: h, leastWidth, least: MIN };
}

// ---------- the flat list a page is stored as (L10's reader rule) ----------

/**
 * The tree a page's flat list describes (L10's reader rule). An entry whose
 * parent is `undefined`, missing, itself, or not a group is a root. One root
 * is the page; several are the children of a `down` group keyed `""` that
 * fills its room, in their order. Siblings are in the list's order. The tree is
 * laid out as written: it is not tidied.
 *
 * @param entries - The page's entries, in order
 * @param leastOf - A tile's least width and height, in px, by its key
 * @returns The tree; `null` for no root
 */
export function treeOf(entries: readonly LayoutEntry[], leastOf: (key: string) => LayoutExtent): LayoutNode | null {
    const nodes = new Map<string, LayoutNode>();
    for (const e of entries) {
        nodes.set(e.key, e.direction === undefined
            ? { key: e.key, w: e.width, h: e.height, least: leastOf(e.key) }
            : { key: e.key, w: e.width, h: e.height, dir: e.direction, children: [] });
    }
    const roots: LayoutNode[] = [];
    for (const e of entries) {
        const parent = e.parent === undefined ? undefined : nodes.get(e.parent);
        const node = nodes.get(e.key)!;
        if (parent !== undefined && isGroup(parent) && e.parent !== e.key) parent.children.push(node); else roots.push(node);
    }
    if (roots.length === 0) return null;
    if (roots.length === 1) return roots[0]!;
    return { key: "", w: share(100), h: share(100), dir: "down", children: roots };
}

// ---------- taking out and putting in (L11 to L14) ----------

/** The tree an edit works on: its root, which the edit may replace. */
interface Holder {
    root: LayoutNode | null;
}

/** A moved tile's sizes as it had them: its group's direction and its sizes along and across it. */
interface Kept {
    axis: LayoutDirection;
    main: LayoutSize;
    cross: LayoutSize;
}

/** L14: takes a node out, handing its share to the shares beside it. Mutates `t`. Returns the node. */
function detach(t: Holder, key: string): LayoutNode | null {
    const f = find(t.root, key);
    if (!f) return null;
    if (!f.parent) { t.root = null; return f.node; }
    const p = f.parent, k = KEY[p.dir], T = shareTotal(p);
    p.children.splice(f.index, 1);
    const rest = shareTotal(p);
    if (f.node[k].kind === "share" && rest > 0) for (const c of p.children) if (c[k].kind === "share") c[k] = share(pOf(c[k]) * T / rest);
    return f.node;
}

/** L13.4: a newcomer among shares takes an equal share; the others make room. */
function giveShare(p: LayoutGroup, node: LayoutNode, k: LayoutAxis): void {
    const fs = shares(p), T = shareTotal(p), n = fs.length;
    if (!n) { node[k] = share(); return; }
    for (const c of fs) c[k] = share(pOf(c[k]) * n / (n + 1));
    node[k] = share(T / (n + 1));
}

/** L12: the target's group does not run that way: a new group takes its place. */
function wrapWith(
    t: Holder, f: LayoutFound, axis: LayoutDirection, before: boolean, node: LayoutNode,
    d: LayoutSize | null, part: number, newKey: () => string,
): void {
    const target = f.node, k = KEY[axis], c = other(k);
    const group: LayoutGroup = { key: newKey(), dir: axis, children: [], w: share(), h: share() };
    group[c] = target[c]; target[c] = share();
    if (target[k].kind === "share") { group[k] = target[k]; target[k] = share(d ? 100 : 100 - part); node[k] = d || share(part); }
    else { group[k] = share(); node[k] = d || share(); }
    group.children = before ? [node, target] : [target, node];
    if (f.parent) f.parent.children[f.index] = group; else t.root = group;
}

/** L12, L13: puts `node` beside a target, on one side. Mutates `t`; tidy it after. */
function insert(
    t: Holder, targetKey: string | null, side: LayoutSide, node: LayoutNode, keep: Kept | null, edge: boolean,
    prefer: LayoutPrefer | undefined, newKey: () => string,
): void {
    const axis: LayoutDirection = side === "left" || side === "right" ? "across" : "down", before = side === "left" || side === "above";
    const k = KEY[axis], c = other(k);
    if (!t.root) { node.w = share(); node.h = share(); t.root = node; return; }
    const f: LayoutFound | null = edge ? { node: t.root, parent: null, index: -1 } : find(t.root, targetKey ?? "");
    if (!f) return;
    const same = keep !== null && keep.axis === axis;
    const d = (same && keep.main.kind !== "share" ? keep.main : null) || (prefer ? prefer(node, axis, edge) || null : null);
    node[c] = same ? keep.cross : share();
    const group = edge ? (isGroup(t.root) && t.root.dir === axis ? t.root : null) : (f.parent && f.parent.dir === axis ? f.parent : null);
    if (!group) { wrapWith(t, f, axis, before, node, d, edge ? 25 : 50, newKey); return; }
    if (d) node[k] = d;
    else if (!edge && f.node[k].kind === "share") { const half = pOf(f.node[k]) / 2; f.node[k] = share(half); node[k] = share(half); }
    else giveShare(group, node, k);
    if (edge) { if (before) group.children.unshift(node); else group.children.push(node); }
    else group.children.splice(before ? f.index : f.index + 1, 0, node);
}

/**
 * A drop (L12, L13, then L10): a new node put beside its target, or a node of
 * the tree moved there. A newcomer's size along its group is, first that
 * applies: what a tile moved between groups of the same direction had, if not
 * a share; what its author gives it (`prefer`); half the target's share; an
 * equal share. A target the tree no longer holds lands it at the page's right
 * edge.
 *
 * @param tree - The page; `null` for an empty one
 * @param node - The newcomer; for a move, ignored unless the tree does not hold `movingKey`
 * @param drop - Where it lands ({@link landingOf} gave a place)
 * @param movingKey - The key of the node moved; `undefined` for a newcomer
 * @param prefer - The size its author gives it along the group it lands in (L13.2)
 * @param newKey - A fresh key, for a group the drop makes
 * @returns The tidy tree
 */
export function placeTile(
    tree: LayoutNode | null, node: LayoutNode, drop: LayoutDrop, movingKey: string | undefined,
    prefer: LayoutPrefer | undefined, newKey: () => string,
): LayoutNode | null {
    const t: Holder = { root: clone(tree) };
    let keep: Kept | null = null;
    let placing = clone(node);
    if (movingKey) {
        const was = find(t.root, movingKey);
        if (was && was.parent) { const k = KEY[was.parent.dir]; keep = { axis: was.parent.dir, main: was.node[k], cross: was.node[other(k)] }; }
        placing = detach(t, movingKey) ?? placing;
        t.root = t.root ? tidy(t.root) : null;
    }
    if (!t.root) { placing.w = share(); placing.h = share(); t.root = placing; }
    else if (drop.edge) insert(t, null, drop.side, placing, keep, true, prefer, newKey);
    else if (find(t.root, drop.target)) insert(t, drop.target, drop.side, placing, keep, false, prefer, newKey);
    else insert(t, null, "right", placing, keep, true, prefer, newKey);
    return t.root ? tidy(t.root) : null;
}

/**
 * Takes a node out (L14): its share goes to the shares beside it, in
 * proportion; then L10.
 *
 * @param tree - The page
 * @param key - The node's key
 * @returns The tidy tree; `null` when nothing is left
 */
export function removeTile(tree: LayoutNode | null, key: string): LayoutNode | null {
    const t: Holder = { root: clone(tree) };
    detach(t, key);
    return t.root ? tidy(t.root) : null;
}

// ---------- sizing (L15 to L17) ----------

/** The children's boxes along their group and the room no child takes. */
interface Snapshot {
    p: LayoutGroup;
    k: LayoutAxis;
    px: number[];
    blank: number;
}

/** The children's boxes along their group, and the room no child takes. */
function snapshot(p: LayoutGroup, boxes: ReadonlyMap<string, LayoutBox>): Snapshot {
    const k = KEY[p.dir], px = p.children.map((c) => boxOf(boxes, c.key)[k]);
    const blank = boxOf(boxes, p.key)[k] - px.reduce((a, b) => a + b, 0);
    return { p, k, px, blank: blank > 1 ? blank : 0 };
}

/** Shares written from px: each is its part of the room the shares and the empty room make. */
function sharesFromPx(ctx: Snapshot, px: readonly number[]): void {
    const k = ctx.k;
    let room = ctx.blank;
    ctx.p.children.forEach((c, i) => { if (c[k].kind === "share") room += px[i]!; });
    if (room > 0) ctx.p.children.forEach((c, i) => { if (c[k].kind === "share") c[k] = share(Math.max(px[i]!, 1) / room * 100); });
}

/**
 * A handle moved (L15). Along its group with a neighbour after it, room moves
 * between the two, neither going under its least size; otherwise the node
 * alone changes, growing no further than the empty room or its group's room
 * across. A drag changes an amount, never a kind: a fixed size takes the new
 * px, a content size becomes fixed, and the group's shares are written again
 * from the px they then measure.
 *
 * @param tree - The page
 * @param key - The node whose handle moves
 * @param axis - The handle's axis
 * @param delta - How far it moves, in px, already on the grid
 * @param layout - What {@link layoutPage} returned for `tree`
 * @param opts - The grid; {@link LAYOUT_DEFAULTS} for what is not given
 * @returns The tidy tree, or `tree` itself when the move changes nothing or the tree holds no such node
 */
export function sizeBy(
    tree: LayoutNode, key: string, axis: LayoutAxis, delta: number, layout: PageLayout, opts?: Partial<LayoutOptions>,
): LayoutNode | null {
    const o = optionsOf(opts), root = clone(tree), f = find(root, key), k = axis, MIN = layout.least, boxes = layout.boxes;
    if (!f) return tree;
    const along = f.parent !== null && KEY[f.parent.dir] === k;
    const ctx = along ? snapshot(f.parent!, boxes) : null;
    let d = delta;
    if (ctx && f.index < ctx.p.children.length - 1) {
        const p = ctx.p, i = f.index, a = p.children[i]!, b = p.children[i + 1]!, px = ctx.px;
        d = Math.max(-Math.max(0, px[i]! - leastOf(MIN, a.key)[k]), Math.min(Math.max(0, px[i + 1]! - leastOf(MIN, b.key)[k]), d));
        if (d === 0) return tree;
        const next = px.slice(); next[i] = px[i]! + d; next[i + 1] = px[i + 1]! - d;
        for (const j of [i, i + 1]) { const c = p.children[j]!; if (c[k].kind !== "share") c[k] = fixedFrom(next[j]!, o); }
        sharesFromPx(ctx, next);
        return tidy(root);
    }
    const N = f.node, lo = leastOf(MIN, N.key)[k];
    if (ctx) {
        const px = ctx.px, i = f.index;
        d = Math.max(Math.min(0, lo - px[i]!), Math.min(ctx.blank, d));
        if (d === 0) return tree;
        const next = px.slice(); next[i] = px[i]! + d;
        if (N[k].kind !== "share") N[k] = fixedFrom(next[i]!, o);
        sharesFromPx({ p: ctx.p, k, px: ctx.px, blank: ctx.blank - d }, next);
        return tidy(root);
    }
    const cur = boxOf(boxes, N.key)[k], room = f.parent ? boxOf(boxes, f.parent.key)[k] : layout.area[k];
    const size = Math.max(Math.min(lo, cur), Math.min(room, cur + d));
    if (size === cur) return tree;
    if (N[k].kind === "share") N[k] = share(size >= room - 0.5 ? 100 : size / room * 100);
    else N[k] = fixedFrom(size, o);
    return tidy(root);
}

/**
 * Changes a size's kind and keeps what it measures (L16): to fixed, the px it
 * measures; to a share, the share it measures; to content, its content's. The
 * shares of its group are written again from the px they measure.
 *
 * @param tree - The page
 * @param key - The node
 * @param axis - Which of its sizes
 * @param kind - The kind it becomes
 * @param layout - What {@link layoutPage} returned for `tree`
 * @param opts - The grid; {@link LAYOUT_DEFAULTS} for what is not given
 * @returns The tidy tree, or `tree` itself when the size is already of that kind or the tree holds no such node
 */
export function sizeAs(
    tree: LayoutNode, key: string, axis: LayoutAxis, kind: LayoutSizeKind, layout: PageLayout, opts?: Partial<LayoutOptions>,
): LayoutNode | null {
    const o = optionsOf(opts), root = clone(tree), f = find(root, key), k = axis, boxes = layout.boxes;
    if (!f) return tree;
    const N = f.node;
    if (N[k].kind === kind) return tree;
    const along = f.parent !== null && KEY[f.parent.dir] === k, now = boxOf(boxes, N.key)[k], room = f.parent ? boxOf(boxes, f.parent.key)[k] : layout.area[k];
    const ctx = along ? snapshot(f.parent!, boxes) : null;
    if (kind === "fixed") N[k] = fixedFrom(now, o);
    else if (kind === "content") N[k] = content();
    else N[k] = share(along || room <= 0 ? 100 : Math.min(100, Math.max(SHARE_LEAST, now / room * 100)));
    if (ctx) sharesFromPx(ctx, ctx.px);
    return tidy(root);
}

/**
 * Sets a size's amount (L17, L2): a fixed size's px, to whole cells and at
 * most {@link FIXED_MOST}; or a share's percent, {@link SHARE_LEAST} to 100,
 * the other shares of its group scaled so their total stands — into empty room
 * the total grows, to 100 at most — none under {@link SHARE_LEAST}. A content
 * size has no amount.
 *
 * @param tree - The page
 * @param key - The node
 * @param axis - Which of its sizes
 * @param amount - The px, or the percent
 * @param opts - The grid; {@link LAYOUT_DEFAULTS} for what is not given
 * @returns The tidy tree, or `tree` itself for a content size or a node the tree does not hold
 */
export function sizeTo(tree: LayoutNode, key: string, axis: LayoutAxis, amount: number, opts?: Partial<LayoutOptions>): LayoutNode | null {
    const o = optionsOf(opts), root = clone(tree), f = find(root, key), k = axis;
    if (!f) return tree;
    const N = f.node;
    if (N[k].kind === "fixed") { N[k] = fixed(fixedPx({ px: Math.min(FIXED_MOST, amount) }, o)); return tidy(root); }
    if (N[k].kind !== "share") return tree;
    let p = Math.min(100, Math.max(SHARE_LEAST, amount));
    if (f.parent && KEY[f.parent.dir] === k) {
        const others = shares(f.parent).filter((c) => c !== N), O = others.reduce((a, c) => a + pOf(c[k]), 0);
        if (others.length) {
            let T = O + pOf(N[k]);
            T += Math.max(0, Math.min(100 - T, p - pOf(N[k])));
            p = Math.min(p, T - SHARE_LEAST * others.length);
            for (const c of others) c[k] = share(pOf(c[k]) * (T - p) / O);
        }
    }
    N[k] = share(p);
    return tidy(root);
}

/**
 * A group's shares made equal.
 *
 * @param tree - The page
 * @param key - The group's key
 * @returns The tidy tree, or `tree` itself when `key` names no group
 */
export function equalShares(tree: LayoutNode, key: string): LayoutNode | null {
    const root = clone(tree), g = find(root, key)?.node;
    if (!g || !isGroup(g)) return tree;
    const fs = shares(g), k = KEY[g.dir];
    for (const c of fs) c[k] = share(100 / fs.length);
    return tidy(root);
}

/**
 * A group turned across or down.
 *
 * @param tree - The page
 * @param key - The group's key
 * @param dir - Its new direction
 * @returns The tidy tree, or `tree` itself when `key` names no group
 */
export function turn(tree: LayoutNode, key: string, dir: LayoutDirection): LayoutNode | null {
    const root = clone(tree), g = find(root, key)?.node;
    if (!g || !isGroup(g)) return tree;
    g.dir = dir;
    return tidy(root);
}

// ---------- where a drag lands (L11), the arrows, a phone's slots ----------

/** The drop that is the page itself: an empty page's, and the end zone's. */
const PAGE_DROP: LayoutDrop = { target: "", side: "below", edge: true };

const axisOf = (side: LayoutSide): LayoutDirection => (side === "left" || side === "right" ? "across" : "down");
const isBefore = (side: LayoutSide): boolean => side === "left" || side === "above";
const sidesOf = (dir: LayoutDirection | undefined): [LayoutSide, LayoutSide] => (dir === "across" ? ["left", "right"] : ["above", "below"]);

/** The tiles of a tree, in reading order. */
function tilesOf(root: LayoutNode | null): LayoutTile[] {
    const tiles: LayoutTile[] = [];
    walk(root, (n) => { if (!isGroup(n)) tiles.push(n); });
    return tiles;
}

/** Whether `node` is the node keyed `key` or holds it. */
const holds = (node: LayoutNode, key: string | undefined): boolean => key !== undefined && find(node, key) !== null;

/** The nearest of several sides, by its distance; the first listed wins a tie. */
function nearestSide(sides: readonly (readonly [LayoutSide, number])[]): readonly [LayoutSide, number] {
    let best = sides[0]!;
    for (const s of sides) if (s[1] < best[1]) best = s;
    return best;
}

/**
 * Where a drag resting at a point lands (L11), in this order: within
 * {@link EDGE_BAND} of the page's edge, beside the page, on the nearest edge;
 * on the gap between two neighbours of a group, between them, in that group;
 * over a tile, on its nearest side; on an empty page, the page. The end zone is
 * the renderer's own: its drop is the page's bottom edge.
 *
 * @remarks
 * Between two neighbours, the drop lands after the first, unless the first
 * holds the tile being moved: the group it is in may go once the tile leaves
 * it (L10), so the drop lands before the second. Where gaps meet, the gap
 * whose line is nearest wins, the outer on a tie. A point no rule covers —
 * empty room a group's shares leave — lands nowhere, and so does any point of
 * a page laid out as one column, which holds no boxes ({@link placeSlots} is
 * the phone's).
 *
 * @param layout - What {@link layoutPage} returned; `null` for an empty page
 * @param x - The point's x, in the page's own px (its boxes')
 * @param y - The point's y, in the page's own px
 * @param moving - The key of the tile being moved; `undefined` for a card
 * @param opts - The grid; {@link LAYOUT_DEFAULTS} for what is not given
 * @returns The drop, or `undefined` where it lands nowhere
 */
export function dropAt(layout: PageLayout | null, x: number, y: number, moving?: string, opts?: Partial<LayoutOptions>): LayoutDrop | undefined {
    if (!layout || tilesOf(layout.root).every((t) => t.key === moving)) return { ...PAGE_DROP };
    if (layout.column) return undefined;
    const o = optionsOf(opts), root = layout.root, boxes = layout.boxes;
    // 1. Beside the page.
    const page = boxOf(boxes, root.key);
    const [edgeSide, edgeDistance] = nearestSide([
        ["left", x - page.x], ["right", page.x + page.w - x], ["above", y - page.y], ["below", page.y + page.h - y],
    ]);
    if (edgeDistance < EDGE_BAND) return { target: "", side: edgeSide, edge: true };
    // 2. Between two neighbours of a group.
    const half = gapPx(o) / 2;
    let between: { drop: LayoutDrop; distance: number } | undefined;
    walk(root, (node) => {
        if (!isGroup(node)) return;
        const k = KEY[node.dir], box = boxOf(boxes, node.key);
        const [along, across] = k === "w" ? [x, y] : [y, x];
        const [start, size] = k === "w" ? [box.y, box.h] : [box.x, box.w];
        if (across < start || across >= start + size) return;
        const [beforeSide, afterSide] = sidesOf(node.dir);
        for (let i = 0; i + 1 < node.children.length; i++) {
            const first = node.children[i]!, second = node.children[i + 1]!, b = boxOf(boxes, first.key);
            const line = (k === "w" ? b.x : b.y) + b[k];
            const distance = Math.abs(along - line);
            if (distance >= half || (between !== undefined && distance >= between.distance)) continue;
            const drop: LayoutDrop = isGroup(first) && holds(first, moving)
                ? { target: second.key, side: beforeSide, edge: false }
                : { target: first.key, side: afterSide, edge: false };
            between = { drop, distance };
        }
    });
    if (between) return between.drop;
    // 3. Over a tile, on its nearest side.
    for (const tile of tilesOf(root)) {
        const b = boxOf(boxes, tile.key);
        if (x < b.x || x >= b.x + b.w || y < b.y || y >= b.y + b.h) continue;
        const [side] = nearestSide([["left", x - b.x], ["right", b.x + b.w - x], ["above", y - b.y], ["below", b.y + b.h - y]]);
        return { target: tile.key, side, edge: false };
    }
    return undefined;
}

/**
 * What a drop comes to for the tile `moving` — or for a new tile, when
 * `moving` is `undefined`: no move at all where it would leave the tile where
 * it is — beside itself, beside the neighbour before or after it on the side
 * that faces it, at the page's edge it already stands against, or anywhere when
 * it is the page's only node — and otherwise the place.
 *
 * @param tree - The page; `null` for an empty one
 * @param drop - Where the drag rests ({@link dropAt})
 * @param moving - The key of the tile being moved; `undefined` for a card
 * @returns `noop`, or the place
 */
export function landingOf(tree: LayoutNode | null, drop: LayoutDrop, moving: string | undefined): LayoutLanding {
    const place: LayoutLanding = { kind: "place", drop };
    if (moving === undefined) return place;
    const was = find(tree, moving);
    if (!was) return place;
    if (!was.parent) return { kind: "noop" };
    const p = was.parent, i = was.index, axis = axisOf(drop.side), before = isBefore(drop.side);
    if (drop.edge) {
        if (p !== tree || p.dir !== axis) return place;
        return (before ? i === 0 : i === p.children.length - 1) ? { kind: "noop" } : place;
    }
    if (drop.target === moving) return { kind: "noop" };
    if (p.dir !== axis) return place;
    const at = p.children.findIndex((c) => c.key === drop.target);
    if (at < 0) return place;
    return (before ? at === i + 1 : at === i - 1) ? { kind: "noop" } : place;
}

/**
 * The tile an arrow key moves the selection to: the nearest tile whose box
 * lies that way and overlaps this one's span on the other axis — nearest
 * along the arrow, then by their middles across it, then first in reading
 * order. In one column, up and down step through the tiles in reading order,
 * and left and right go nowhere.
 *
 * @param layout - What {@link layoutPage} returned
 * @param key - The selected node's key
 * @param arrow - The arrow
 * @returns The tile's key, or `undefined` when there is none that way
 */
export function neighbourOf(layout: PageLayout, key: string, arrow: LayoutArrow): string | undefined {
    const tiles = tilesOf(layout.root);
    if (layout.column) {
        const i = tiles.findIndex((t) => t.key === key);
        if (i < 0) return undefined;
        return arrow === "up" ? tiles[i - 1]?.key : arrow === "down" ? tiles[i + 1]?.key : undefined;
    }
    const cur = layout.boxes.get(key);
    if (cur === undefined) return undefined;
    const horizontal = arrow === "left" || arrow === "right";
    let best: { key: string; distance: number; offset: number } | undefined;
    for (const tile of tiles) {
        const b = layout.boxes.get(tile.key);
        if (b === undefined || tile.key === key) continue;
        const distance = arrow === "left" ? cur.x - (b.x + b.w)
            : arrow === "right" ? b.x - (cur.x + cur.w)
            : arrow === "up" ? cur.y - (b.y + b.h)
            : b.y - (cur.y + cur.h);
        if (distance < 0) continue;
        const overlaps = horizontal ? b.y < cur.y + cur.h && b.y + b.h > cur.y : b.x < cur.x + cur.w && b.x + b.w > cur.x;
        if (!overlaps) continue;
        const offset = horizontal ? Math.abs(b.y + b.h / 2 - (cur.y + cur.h / 2)) : Math.abs(b.x + b.w / 2 - (cur.x + cur.w / 2));
        if (best === undefined || distance < best.distance || (distance === best.distance && offset < best.offset)) best = { key: tile.key, distance, offset };
    }
    return best?.key;
}

/**
 * The slots a phone's canvas offers a tile: one before the first tile and one
 * after each, in reading order, each a sibling in that tile's group — left or
 * right of it in an `across` group, above or below it otherwise. A slot that
 * would leave the moved tile where it is offers none ({@link landingOf}). An
 * empty page offers the page.
 *
 * @param tree - The page; `null` for an empty one
 * @param moving - The key of the tile being moved; `undefined` for a card
 * @returns The slots' drops, in reading order
 */
export function placeSlots(tree: LayoutNode | null, moving: string | undefined): LayoutDrop[] {
    if (!tree) return [{ ...PAGE_DROP }];
    const slots: LayoutDrop[] = [];
    const offer = (drop: LayoutDrop): void => { if (landingOf(tree, drop, moving).kind === "place") slots.push(drop); };
    tilesOf(tree).forEach((tile, i) => {
        const [beforeSide, afterSide] = sidesOf(find(tree, tile.key)?.parent?.dir);
        if (i === 0) offer({ target: tile.key, side: beforeSide, edge: false });
        offer({ target: tile.key, side: afterSide, edge: false });
    });
    return slots;
}
