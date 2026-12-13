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
 * It is Reference 1 of #1962 written in TypeScript, function for function,
 * and the `fill` size added to it. Rule numbers (L1 to L17) are the
 * specification's. A node is a tile or a group (L1); its width and height are
 * each a {@link LayoutSize} (L2). A node's box is its visible size plus the
 * gap, so a tile's visible edges sit half a gap inside its box (L3).
 *
 * Edits return a new tree and leave the one given untouched; {@link tidy}
 * alone works in place. {@link sizeBy} and {@link sizeAs} return the very tree
 * given when they change nothing, so the canvas writes nothing. An edit writes
 * the nodes it sizes and no other: on a page whose heights gave way to its
 * room, every height it leaves is as it was written.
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
 * cell; `fill`, the room left — along its group what the fixed, content and
 * share sizes leave, in equal parts among the group's fills, and across its
 * group all of it.
 */
export type LayoutSize =
    | { kind: "share"; p: number }
    | { kind: "fixed"; px: number }
    | { kind: "content" }
    | { kind: "fill" };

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
    /**
     * The tree as it is laid out where fixed heights gave way to fit the room
     * (L7): `root`, each of those heights the px it is drawn at. Absent where
     * none gave way.
     */
    fitted?: LayoutNode;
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
    /**
     * Lays another tree out as this one was: in its room, on its grid, with
     * what its tiles' content measured. What an edit asks, to know how a height
     * it writes is drawn ({@link sizeBy}).
     */
    again: (tree: LayoutNode) => PageLayout;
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
/**
 * The room left.
 *
 * @returns The size
 */
export const fill = (): LayoutSize => ({ kind: "fill" });

/** Whether a size takes all of its room across a group: a fill, or a share of 100. */
const isFull = (s: LayoutSize): boolean => s.kind === "fill" || (s.kind === "share" && s.p >= 99.999);
/** Whether a size takes what room it is given: a share or a fill. */
const flexes = (s: LayoutSize): boolean => s.kind === "share" || s.kind === "fill";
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
const fills = (group: LayoutGroup): LayoutNode[] => group.children.filter((c) => c[KEY[group.dir]].kind === "fill");

/**
 * Tidies a tree (L10), in place: a group with no children goes; a group with
 * one child goes, the child taking the group's size on each axis where its
 * own is a fill or a full share and a part share scaled by it; a group in a
 * group of the same direction, a share along it, a fill or a full share across
 * it, whose children are all shares totalling 100, dissolves into its parent,
 * its children's shares scaled by its own. Shares along a group totalling over
 * 100 are scaled to 100.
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
            if (isFull(own)) { only[a] = group; continue; }
            if (own.kind !== "share") continue;
            if (group.kind === "share") only[a] = share(group.p * own.p / 100);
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
    return isGroup(node) || k === "h" ? Math.max(v, m[k]) : v;
};

/** The least a node can be on an axis. A fixed width gives way, down to its least width; a fixed height holds here, and a page taller than its room is fitted to it whole ({@link shrunk}). */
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
    if (s.kind === "fill" || isFull(s)) return Q;
    return Math.max(m[k], Math.min(Q, near(Q * s.p / 100, o)));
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
    const z: number[] = kids.map(() => 0), sharing: number[] = [], filling: number[] = [], fixing: number[] = [];
    kids.forEach((ch, i) => {
        const s = ch[k], m = leastOf(MIN, ch.key);
        if (s.kind === "share") { sharing.push(i); total += s.p; floor += m[k]; return; }
        if (s.kind === "fill") { filling.push(i); floor += m[k]; return; }
        z[i] = s.kind === "fixed" ? fixedOf(ch, k, m, o) : Math.max(m[k], up(fit.get(ch.key + k) || 0, o));
        if (s.kind === "fixed") fixing.push(i);
        L -= z[i]!;
    });
    // L7: the room cannot hold the fixed sizes and the least sizes beside them: the fixed ones give way,
    // whichever has most to spare first, a cell at a time. A fixed height has nothing to spare here: the page's are
    // scaled together before it is laid out (`shrunk`).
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
    // The fills take the room the shares leave, in equal parts, each ending on a grid line.
    const rest = L - prev;
    let filled = 0;
    filling.forEach((i, n) => {
        const end = n === filling.length - 1 ? rest : Math.max(filled, Math.min(rest, near(rest * (n + 1) / filling.length, o)));
        z[i] = end - filled; filled = end;
    });
    // L6: nothing under its least size: the empty room pays first, then whoever has most to give.
    const flexing = [...sharing, ...filling];
    for (const i of flexing) { const l = leastOf(MIN, kids[i]!.key)[k]; if (z[i]! < l) { need += l - z[i]!; z[i] = l; } }
    need -= Math.min(rest - filled, need);
    while (need > 0.5) {
        let from = -1, most = 0.5;
        for (const i of flexing) { const give = z[i]! - leastOf(MIN, kids[i]!.key)[k]; if (give > most) { most = give; from = i; } }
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
 * largest. A child claims its fixed size, or its content's; a share or a fill claims its least size along its group
 * (it takes the room left, whatever that is) and its content's size across it (it is as tall as the group, and the
 * group is as tall as its tallest child's content).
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
                const claim = s.kind === "fixed" ? fixedOf(ch, k, leastOf(pure, ch.key), o) : flexes(s) && along ? m : Math.max(m, up(asks, o));
                v = along ? v + claim : Math.max(v, claim);
            }
        }
        fit.set(node.key + k, v);
        return v;
    };
    of(root, "w"); of(root, "h");
    return fit;
}

/** A tree measured for its room: what its contents ask for, every node's least box, and the page's width and height. */
interface Measured {
    fit: ReadonlyMap<string, number>;
    MIN: Map<string, LayoutExtent>;
    w: number;
    h: number;
}

/**
 * L7: a page taller than its room made to fit it. Every fixed height is scaled
 * by one part, to whole cells, a tile's no lower than its least height; then
 * each takes back a cell the rounding left, the ones cut most first, while the
 * page still fits. A content height holds.
 *
 * @param root - The page's node
 * @param most - The room's height, in px: the page's area's
 * @param measure - Measures a tree for the room
 * @param o - The grid
 * @returns The tree with those heights, and its measures; `null` where even its least heights are taller than the room
 */
function shrunk(root: LayoutNode, most: number, measure: (tree: LayoutNode) => Measured, o: LayoutOptions): { tree: LayoutNode; measured: Measured } | null {
    if (most <= 0) return null;
    const tree = clone(root);
    const held: { node: LayoutNode; from: number; floor: number }[] = [];
    walk(tree, (node) => {
        if (node.h.kind !== "fixed") return;
        const from = fixedPx(node.h, o);
        const floor = isGroup(node) ? o.cell : up(node.least.h, o);
        // A leaf tile already at or below its least height is laid out at its least height by `fixedOf` and cannot shrink further.
        if (!isGroup(node) && from <= floor) { node.h = fixed(from); return; }
        // A group's fixed height is no lower than its children's least (`fixedOf`).
        held.push({ node, from, floor });
    });
    if (!held.length) return null;
    const pxOf = (node: LayoutNode): number => (node.h as { px: number }).px;
    const fits = (): Measured | null => { const at = measure(tree); return at.h > most + 0.5 ? null : at; };
    const scale = (part: number): void => { for (const g of held) g.node.h = fixed(Math.max(g.floor, near(g.from * part, o))); };
    scale(0);
    let measured = fits();
    if (!measured) return null;
    let low = 0, high = 1;
    for (let i = 0; i < 12; i++) {
        const part = (low + high) / 2;
        scale(part);
        if (fits()) low = part; else high = part;
    }
    scale(low);
    measured = fits()!;
    for (const g of [...held].sort((a, b) => (b.from - pxOf(b.node)) / b.from - (a.from - pxOf(a.node)) / a.from)) {
        const was = pxOf(g.node);
        if (was + o.cell > g.from) continue;
        g.node.h = fixed(was + o.cell);
        const at = fits();
        if (at) measured = at; else g.node.h = fixed(was);
    }
    return { tree, measured };
}

/**
 * Lays a page out in a room (L2 to L9): every node's box, each edge on a grid
 * line; or, under {@link LayoutOptions.narrow} wide or narrower than the
 * page's least width, one column (L8).
 *
 * A page taller than its room fits it where it can (L7): its fixed heights
 * give way, in proportion, each tile's no lower than its least height, and
 * the page is as tall as the room. Where even those least heights are taller
 * than the room — a page read down, and a page in a host that gives it no
 * height — every fixed height holds, and the page is as tall as they make it.
 *
 * @param root - The page's node
 * @param room - The px the page is given
 * @param opts - The grid and the width under which the page is one column; {@link LAYOUT_DEFAULTS} for what is not given
 * @param tileContent - The px a tile's content takes on each axis, as a box, as measured ({@link TileContent})
 * @returns Every node's box by key, whether the page is one column (no boxes then), whether a fixed width gave way,
 *   the tree as laid out where fixed heights gave way, the page's width and height, its area, its least width,
 *   every node's least box, and what lays another tree out the same way
 */
export function layoutPage(root: LayoutNode, room: LayoutRoom, opts?: Partial<LayoutOptions>, tileContent?: TileContent): PageLayout {
    const o = optionsOf(opts);
    const area = pageArea(room, o);
    const leastWidth = least(root, "w", leasts(root, null, o, new Map()), null, o);
    const again = (tree: LayoutNode): PageLayout => layoutPage(tree, room, opts, tileContent);
    if (room.w < o.narrow || leastWidth > area.w) return { root, column: true, squeezed: false, boxes: new Map(), area, leastWidth, least: new Map(), again };
    const measure = (tree: LayoutNode): Measured => {
        const fit = o.measured || contents(tree, tileContent, o);
        const MIN = new Map<string, LayoutExtent>(), m = leasts(tree, fit, o, MIN);
        let w = ownSize(tree, "w", area.w, MIN, fit, o), h = ownSize(tree, "h", area.h, MIN, fit, o);
        if (tree.w.kind !== "fixed") w = Math.max(m.w, w);
        if (tree.h.kind !== "fixed") h = Math.max(m.h, h);
        return { fit, MIN, w, h };
    };
    let laid = root, at = measure(root);
    if (at.h > area.h + 0.5) {
        const given = shrunk(root, area.h, measure, o);
        if (given) { laid = given.tree; at = given.measured; }
    }
    const boxes = new Map<string, LayoutBox>();
    pin(laid, 0, 0, at.w, at.h, at.MIN, at.fit, o, boxes);
    return {
        root, column: false, squeezed: wantWidth(laid, at.MIN, at.fit, o) > area.w + 0.5, ...(laid === root ? {} : { fitted: laid }),
        boxes, area, width: at.w, height: at.h, leastWidth, least: at.MIN, again,
    };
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

/**
 * L14: takes a node out, handing its share to the shares beside it. A fill left in the group takes the room
 * instead, and the group's only fill hands the shares the room it took. Mutates `t`. Returns the node.
 */
function detach(t: Holder, key: string): LayoutNode | null {
    const f = find(t.root, key);
    if (!f) return null;
    if (!f.parent) { t.root = null; return f.node; }
    const p = f.parent, k = KEY[p.dir], T = shareTotal(p);
    p.children.splice(f.index, 1);
    const rest = shareTotal(p), was = f.node[k].kind;
    const total = was === "share" ? T : was === "fill" ? Math.max(T, 100) : rest;
    if (!fills(p).length && rest > 0 && total !== rest) for (const c of p.children) if (c[k].kind === "share") c[k] = share(pOf(c[k]) * total / rest);
    return f.node;
}

/**
 * L13.4: a newcomer among shares takes an equal share; the others make room. Among fills it is one more fill, and
 * in a group of neither — fixed sizes and content sizes alone — the fill that takes the room they leave.
 */
function giveShare(p: LayoutGroup, node: LayoutNode, k: LayoutAxis): void {
    const fs = shares(p), T = shareTotal(p), n = fs.length;
    if (fills(p).length || !n) { node[k] = fill(); return; }
    for (const c of fs) c[k] = share(pOf(c[k]) * n / (n + 1));
    node[k] = share(T / (n + 1));
}

/**
 * L12: the target's group does not run that way: a new group takes its place, and its size along the group it sat
 * in. The page's own node sits in none, and is placed as the one child of a column the page's width: a row made
 * of it takes its height, as a row in a column does, and a column made of it is that column — the page's width,
 * the node keeping its own.
 *
 * Along the new group the newcomer never narrows the room: a target that filled its room shares it with the
 * newcomer; a target sized as part of its room, or fixed, or by its content, keeps that size, the new group takes
 * the whole room, and the newcomer is a fill: the room beside the target.
 */
function wrapWith(
    t: Holder, f: LayoutFound, axis: LayoutDirection, before: boolean, node: LayoutNode,
    d: LayoutSize | null, part: number, newKey: () => string,
): void {
    const target = f.node, k = KEY[axis], c = other(k);
    const group: LayoutGroup = { key: newKey(), dir: axis, children: [], w: share(), h: share() };
    if (f.parent || axis === "across") { group[c] = target[c]; target[c] = share(); }
    const own = target[k];
    if (own.kind === "fill") { group[k] = own; node[k] = d || share(part); }
    else if (isFull(own)) { group[k] = own; target[k] = share(d ? 100 : 100 - part); node[k] = d || share(part); }
    else node[k] = d || fill();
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
    // Beside the page: a sibling in the page's own group where it runs that way and takes the page's whole room along
    // it; a page sized short of its room is wrapped instead, and the newcomer takes the room beside it (L12).
    const group = edge ? (isGroup(t.root) && t.root.dir === axis && isFull(t.root[k]) ? t.root : null) : (f.parent && f.parent.dir === axis ? f.parent : null);
    if (!group) { wrapWith(t, f, axis, before, node, d, edge ? 25 : 50, newKey); return; }
    if (d) node[k] = d;
    else if (!fills(group).length && shares(group).length && shareTotal(group) < 99.999) node[k] = fill();
    else if (!edge && f.node[k].kind === "share") { const half = pOf(f.node[k]) / 2; f.node[k] = share(half); node[k] = share(half); }
    else giveShare(group, node, k);
    if (edge) { if (before) group.children.unshift(node); else group.children.push(node); }
    else group.children.splice(before ? f.index : f.index + 1, 0, node);
}

/**
 * A drop (L12, L13, then L10): a new node put beside its target, or a node of
 * the tree moved there. A newcomer's size along its group is, first that
 * applies: what a tile moved between groups of the same direction had, if not
 * a share; what its author gives it (`prefer`); where its group's shares leave
 * room empty, a fill, which takes that room; half the target's share; among
 * fills, or beside fixed and content sizes alone, a fill; an equal share. A
 * target the tree no longer holds lands it at the page's right edge. What a
 * fill comes to in a column that is full is the room's to say
 * ({@link landedTile}).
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

/** The height, in px, a tile new to the page is given where the column it lands in has no room for it (L13). */
export const NEWCOMER_HEIGHT = 240;

/**
 * A tile new to the page, in the room it lands in (L13). The newcomer of a
 * column whose other heights are all in px or by content is a fill
 * ({@link placeTile}), and takes the room they leave. Where they leave it no
 * more than its least height — the column is full, or its page is in a host
 * that gives it no height — it is given a height in px instead:
 * {@link NEWCOMER_HEIGHT}, or its least height where that is more. A height
 * as its neighbours hold one: it gives way with theirs on a page fitted to
 * its room (L7), and stands on a page read down.
 *
 * @param tree - The page, the newcomer placed
 * @param key - The newcomer's key
 * @param layout - What {@link layoutPage} returned for the page before the newcomer landed: the room it lands in
 * @param opts - The grid; {@link LAYOUT_DEFAULTS} for what is not given
 * @returns The tree with that height, or `tree` itself where the newcomer is no such fill, has more room than its
 *   least height, or lands on a page laid out as one column
 */
export function landedTile(tree: LayoutNode | null, key: string, layout: PageLayout, opts?: Partial<LayoutOptions>): LayoutNode | null {
    const o = optionsOf(opts), f = find(tree, key);
    if (!tree || !f || !f.parent || isGroup(f.node) || f.node.h.kind !== "fill" || f.parent.dir !== "down") return tree;
    if (f.parent.children.some((c) => c !== f.node && flexes(c.h))) return tree;
    const least = up(f.node.least.h, o), box = layout.again(tree).boxes.get(key);
    if (box === undefined || box.h - gapPx(o) > least) return tree;
    const next = clone(tree);
    find(next, key)!.node.h = fixed(Math.max(NEWCOMER_HEIGHT, least));
    return next;
}

// ---------- sizing (L15 to L17) ----------

/**
 * The tree a handle and a change of kind are worked out on: a page whose fixed
 * heights gave way to fit its room (L7) is sized as it is drawn, so a handle
 * moves what is seen by what it is moved and a change of kind moves nothing.
 * What is written is another matter ({@link ownHeights}): the heights the edit
 * leaves alone are the page's own. An amount typed ({@link sizeTo}) is the
 * node's alone.
 */
const drawnOf = (tree: LayoutNode, axis: LayoutAxis, layout: PageLayout): LayoutNode => (axis === "h" && layout.fitted !== undefined ? layout.fitted : tree);

/** Whether a page is laid out no taller than its room: one that fits it, its heights given way or not. */
const fitsRoom = (layout: PageLayout): boolean => !layout.column && layout.height !== undefined && layout.height <= layout.area.h + 0.5;

/** A node's visible height in a layout, in px; `-1` where the page is taller than its room, or holds no such node. */
function highIn(laid: PageLayout, key: string, o: LayoutOptions): number {
    const box = laid.boxes.get(key);
    return box === undefined || !fitsRoom(laid) ? -1 : box.h - gapPx(o);
}

/** A node's visible height, in px, with `px` written for it, as the page's room draws it ({@link highIn}). Writes it. */
function drawnAt(root: LayoutNode, node: LayoutNode, px: number, layout: PageLayout, o: LayoutOptions): number {
    node.h = fixed(px);
    return highIn(layout.again(root), node.key, o);
}

/**
 * Writes a node's height in px as the least that draws it `want` px high in
 * the page's room: the page's other heights in px give way to it (L7), so the
 * px written are `want` or more. Where no px draws it that high — the others
 * are at their least — the least that draws it as high as it can be.
 */
function heightFor(root: LayoutNode, node: LayoutNode, want: number, layout: PageLayout, o: LayoutOptions): void {
    const reach = drawnAt(root, node, FIXED_MOST, layout, o);
    if (reach < 0) { node.h = fixed(want); return; }
    const goal = Math.min(want, reach);
    let low = Math.max(1, Math.round(goal / o.cell)), top = Math.floor(FIXED_MOST / o.cell);
    while (low < top) {
        const mid = Math.floor((low + top) / 2);
        if (drawnAt(root, node, mid * o.cell, layout, o) >= goal) top = mid; else low = mid + 1;
    }
    node.h = fixed(low * o.cell);
}

/**
 * Writes a node's height in px as the most, from `want` to `top`, that the
 * page's room draws no taller than `want`.
 *
 * @returns Whether the room then draws it `want` high
 */
function heightUnder(root: LayoutNode, node: LayoutNode, want: number, top: number, layout: PageLayout, o: LayoutOptions): boolean {
    let low = Math.round(want / o.cell), high = Math.max(low, Math.round(top / o.cell));
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (drawnAt(root, node, mid * o.cell, layout, o) <= want) low = mid; else high = mid - 1;
    }
    return drawnAt(root, node, low * o.cell, layout, o) === want;
}

/**
 * The heights an edit of a page that fits its room writes (L7). The edit is
 * worked out on the page as drawn ({@link drawnOf}), and changes `next` in
 * place: every height in px it left as it was drawn is the page's own again —
 * an edit writes the nodes it sizes and no other, so a page sized in a short
 * room is as it was written in a taller one — and each height it set is
 * written so the node is drawn that tall here. A page whose heights gave way
 * is seen at a scale, and sized at it: the px written are the most that are
 * drawn so, up to what the node's own height was to the height drawn, of the
 * new one — so the page keeps the heights that fill a taller room, in the
 * proportions the edit shows. Where none are drawn so — the node is to stand
 * taller than its part of the room — the least px that are ({@link heightFor}).
 *
 * @param tree - The page as written
 * @param from - The tree the edit was worked out on
 * @param next - What the edit made of `from`
 * @param layout - What {@link layoutPage} returned for `tree`
 * @param o - The grid
 * @returns `next`
 */
function ownHeights(tree: LayoutNode, from: LayoutNode, next: LayoutNode, layout: PageLayout, o: LayoutOptions): LayoutNode {
    const set: { node: LayoutNode; want: number; part: number }[] = [];
    walk(next, (node) => {
        if (node.h.kind !== "fixed") return;
        const want = fixedPx(node.h, o), was = find(from, node.key)?.node.h, own = find(tree, node.key)?.node.h;
        const drawn = was?.kind === "fixed" ? fixedPx(was, o) : undefined, written = own?.kind === "fixed" ? fixedPx(own, o) : undefined;
        if (drawn === want && written !== undefined) { node.h = fixed(written); return; }
        set.push({ node, want, part: drawn !== undefined && written !== undefined ? written / drawn : 1 });
    });
    if (!set.length) return next;
    /** The height at the page's scale: what the node's own was to the height drawn, of the new one. */
    const scaled = (s: { want: number; part: number }): number => Math.min(FIXED_MOST, Math.max(s.want, near(s.want * s.part, o)));
    const only = set.length === 1 ? set[0] : undefined;
    if (only !== undefined) {
        if (heightUnder(next, only.node, only.want, scaled(only), layout, o)) return next;
    } else {
        // A line moved between two: both at the page's scale, or both the px themselves.
        const exact = (): boolean => { const laid = layout.again(next); return set.every((s) => highIn(laid, s.node.key, o) === s.want); };
        for (const s of set) s.node.h = fixed(scaled(s));
        if (exact()) return next;
        for (const s of set) s.node.h = fixed(s.want);
        if (exact()) return next;
    }
    for (const s of set) heightFor(next, s.node, s.want, layout, o);
    return next;
}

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

/** Shares written from px: each is its part of the room the shares, the fills and the empty room make. */
function sharesFromPx(ctx: Snapshot, px: readonly number[]): void {
    const k = ctx.k;
    let room = ctx.blank;
    ctx.p.children.forEach((c, i) => { if (flexes(c[k])) room += px[i]!; });
    if (room > 0) ctx.p.children.forEach((c, i) => { if (c[k].kind === "share") c[k] = share(Math.max(px[i]!, 1) / room * 100); });
}

/** What a handle's move makes of the tree it is worked out on, and the node it sizes; `null` where it changes nothing. */
function moved(from: LayoutNode, key: string, k: LayoutAxis, delta: number, layout: PageLayout, o: LayoutOptions): { tree: LayoutNode | null; sized: string } | null {
    const root = clone(from), MIN = layout.least, boxes = layout.boxes;
    let f = find(root, key);
    if (!f) return null;
    if (delta > 0) while (f.parent && KEY[f.parent.dir] !== k && isFull(f.node[k])) f = find(root, f.parent.key)!;
    const along = f.parent !== null && KEY[f.parent.dir] === k, sized = f.node.key;
    const ctx = along ? snapshot(f.parent!, boxes) : null;
    let d = delta;
    if (ctx && f.index < ctx.p.children.length - 1) {
        const p = ctx.p, i = f.index, a = p.children[i]!, b = p.children[i + 1]!, px = ctx.px;
        d = Math.max(-Math.max(0, px[i]! - leastOf(MIN, a.key)[k]), Math.min(Math.max(0, px[i + 1]! - leastOf(MIN, b.key)[k]), d));
        if (d === 0) return null;
        const next = px.slice(); next[i] = px[i]! + d; next[i + 1] = px[i + 1]! - d;
        const sole = fills(p).length === 1;
        for (const j of [i, i + 1]) {
            const c = p.children[j]!;
            if (c[k].kind === "fill") { if (!sole) c[k] = share(); }
            else if (c[k].kind !== "share") c[k] = fixedFrom(next[j]!, o);
        }
        sharesFromPx(ctx, next);
        return { tree: tidy(root), sized };
    }
    const N = f.node, lo = leastOf(MIN, N.key)[k], tallest = FIXED_MOST + gapPx(o);
    if (ctx) {
        const px = ctx.px, i = f.index;
        // The last of a column of heights in px and by content alone grows past the room they leave: a page that fits its
        // room then gives it the room its other heights in px hold (`ownHeights`), and one read down is as tall as it.
        const open = k === "h" && !ctx.p.children.some((c) => flexes(c[k]));
        d = Math.max(Math.min(0, lo - px[i]!), Math.min(open ? Math.max(0, tallest - px[i]!) : ctx.blank, d));
        if (d === 0) return null;
        const next = px.slice(); next[i] = px[i]! + d;
        for (const c of ctx.p.children) if (c[k].kind === "fill") c[k] = share();
        if (N[k].kind !== "share") N[k] = fixedFrom(next[i]!, o);
        sharesFromPx({ p: ctx.p, k, px: ctx.px, blank: Math.max(0, ctx.blank - d) }, next);
        return { tree: tidy(root), sized };
    }
    const cur = boxOf(boxes, N.key)[k], room = f.parent ? boxOf(boxes, f.parent.key)[k] : layout.area[k];
    // A height in px may stand taller than its row: how tall, on a page that fits its room, is the room's to say (`ownHeights`).
    const most = k === "h" && !flexes(N[k]) ? Math.max(cur, tallest) : room;
    const size = Math.max(Math.min(lo, cur), Math.min(most, cur + d));
    if (size === cur) return null;
    if (flexes(N[k])) N[k] = share(size >= room - 0.5 ? 100 : size / room * 100);
    else N[k] = fixedFrom(size, o);
    return { tree: tidy(root), sized };
}

/**
 * A handle moved (L15). A node that takes its group's whole room across it —
 * a tile as tall as its row, as wide as its column — grows only as its group
 * does, so a move that makes it bigger is the group's: and that group's
 * group's, while it too takes the whole room across. Along its group with a
 * neighbour after it, room moves between the two, neither going under its
 * least size; otherwise the node alone changes, growing no further than the
 * empty room or its group's room across — but a height in px holds whatever
 * its row's (L7), so a fixed or a content height across its group grows past
 * that room, its group as tall as it, the shares and the fills beside that
 * group giving the room down to their least sizes; and the last of a column
 * whose heights are all in px or by content grows past the room they leave,
 * the column as tall as they make it.
 *
 * No move makes a page that fits its room outgrow it. A height in px grown
 * past the room the page has left takes it from the page's other heights in
 * px, which give way to it as they do to a short room (L7), and stops where
 * they are at their least: where the page would start to scroll. On a page
 * whose heights gave way the handle moves the node as it is drawn, and the
 * node's height is written so it is drawn where the handle is, at the scale
 * the page is drawn at: more px than it is drawn at, as the page's other
 * heights are, so the page fills a taller room in the proportions seen. Every
 * height the move leaves is as it was written. A page already taller than its
 * room is one read down, and a height in px of it grows to {@link FIXED_MOST}.
 *
 * A drag changes an amount, never a kind: a fixed size takes the new px, a
 * content size becomes fixed, and the group's shares are written again from
 * the px they then measure. A fill holds no amount: its group's only fill
 * stays one beside a line that moves, taking what the move leaves, and any
 * other fill a move resizes becomes the share it then measures — as every
 * fill of a group does when its last node is made smaller, so the room it
 * gives up stays empty.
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
    const o = optionsOf(opts), from = drawnOf(tree, axis, layout);
    const made = moved(from, key, axis, delta, layout, o);
    if (!made) return tree;
    if (axis !== "h" || made.tree === null || !fitsRoom(layout)) return made.tree;
    const next = ownHeights(tree, from, made.tree, layout, o);
    // The node as tall as it was: the room lets the move change nothing.
    const was = layout.boxes.get(made.sized), now = layout.again(next).boxes.get(made.sized);
    return was !== undefined && now !== undefined && was.h === now.h ? tree : next;
}

/**
 * Changes a size's kind and keeps what it measures (L16): to fixed, the px it
 * measures — on a page whose heights gave way to its room, the px that draw it
 * so there (L7), every other height as it was written; to a share, the share
 * it measures; to content, its content's. To
 * a fill it takes the room left: along its group the empty room, across it
 * the whole of it — and a node is no bigger than the group it sits across, so
 * that group becomes a fill on that axis too, and the group that one sits
 * across in turn, up to the group that runs along the axis and shares out its
 * room. The shares of that group are written again from the px they measure.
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
    const o = optionsOf(opts), from = drawnOf(tree, axis, layout), root = clone(from), f = find(root, key), k = axis, boxes = layout.boxes;
    if (!f) return tree;
    const N = f.node;
    if (N[k].kind === kind) return tree;
    // On a page that fits its room, the heights the change leaves are as they were written (`ownHeights`).
    const kept = (next: LayoutNode | null): LayoutNode | null => (next !== null && k === "h" && fitsRoom(layout) ? ownHeights(tree, from, next, layout, o) : next);
    const along = f.parent !== null && KEY[f.parent.dir] === k, now = boxOf(boxes, N.key)[k], room = f.parent ? boxOf(boxes, f.parent.key)[k] : layout.area[k];
    if (kind === "fill") {
        let at: LayoutFound = f;
        N[k] = fill();
        while (at.parent && KEY[at.parent.dir] !== k) { at.parent[k] = fill(); at = find(root, at.parent.key)!; }
        if (at.parent) { const held = snapshot(at.parent, boxes); sharesFromPx(held, held.px); }
        return kept(tidy(root));
    }
    const ctx = along ? snapshot(f.parent!, boxes) : null;
    if (kind === "fixed") N[k] = fixedFrom(now, o);
    else if (kind === "content") N[k] = content();
    else N[k] = share(along || room <= 0 ? 100 : Math.min(100, Math.max(SHARE_LEAST, now / room * 100)));
    if (ctx) sharesFromPx(ctx, ctx.px);
    return kept(tidy(root));
}

/**
 * Sets a size's amount (L17, L2): a fixed size's px, to whole cells and at
 * most {@link FIXED_MOST}; or a share's percent, {@link SHARE_LEAST} to 100,
 * the other shares of its group scaled so their total stands — into empty room
 * the total grows, to 100 at most — none under {@link SHARE_LEAST}. In a
 * group that holds a fill the other shares stand, and the fill gives or takes
 * the room, {@link SHARE_LEAST} left to each. A content size and a fill have
 * no amount.
 *
 * @param tree - The page
 * @param key - The node
 * @param axis - Which of its sizes
 * @param amount - The px, or the percent
 * @param opts - The grid; {@link LAYOUT_DEFAULTS} for what is not given
 * @returns The tidy tree, or `tree` itself for a content size, a fill or a node the tree does not hold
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
        const taking = fills(f.parent).length;
        if (taking) p = Math.max(SHARE_LEAST, Math.min(p, 100 - O - SHARE_LEAST * taking));
        else if (others.length) {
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
 * A group's shares made equal: every share and every fill along it an equal
 * share of the room.
 *
 * @param tree - The page
 * @param key - The group's key
 * @returns The tidy tree, or `tree` itself when `key` names no group
 */
export function equalShares(tree: LayoutNode, key: string): LayoutNode | null {
    const root = clone(tree), g = find(root, key)?.node;
    if (!g || !isGroup(g)) return tree;
    const k = KEY[g.dir], fs = g.children.filter((c) => flexes(c[k]));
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

/** The drop that is the page itself: an empty page's, and its end zone's. */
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
 * over a tile, on its nearest side; on the page's empty room, beside the node
 * nearest it in the tree; on an empty page, the page — the drop the end zone
 * an empty page draws takes.
 *
 * @remarks
 * Between two neighbours, the drop lands after the first, unless the first
 * holds the tile being moved: the group it is in may go once the tile leaves
 * it (L10), so the drop lands before the second. Where gaps meet, the gap
 * whose line is nearest wins, the outer on a tie.
 *
 * Empty room — what a group's shares, a short tile beside a taller one, or the
 * page under its last node leave — is found from the root down: at each group,
 * the child whose extent along the group holds the point; a group whose box
 * holds it is gone into, and beside any other the drop lands, on the side
 * across the group the point is on — under or over it in an `across` group,
 * right or left of it in a `down` one. Past a group's last child, the drop
 * lands after that child, in that group. So a point under the page's last node
 * lands under it, one under a short tile in a taller row lands under that
 * tile, and one right of a row's last fixed tile lands after it. Any point of
 * a page laid out as one column, which holds no boxes, lands nowhere
 * ({@link placeSlots} is the phone's).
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
    // 4. On the page's empty room, beside the node nearest it in the tree.
    if (x < page.x || x >= page.x + page.w || y < page.y || y >= page.y + page.h) return undefined;
    return roomDrop(root, x, y, boxes);
}

/** Rule 4 of {@link dropAt}: a point of the page's empty room, from the root down. */
function roomDrop(root: LayoutNode, x: number, y: number, boxes: ReadonlyMap<string, LayoutBox>): LayoutDrop | undefined {
    let node = root;
    while (isGroup(node) && node.children.length > 0) {
        const k = KEY[node.dir], along = k === "w" ? x : y;
        const [beforeSide, afterSide] = sidesOf(node.dir);
        const [overSide, underSide] = sidesOf(node.dir === "across" ? "down" : "across");
        const child = node.children.find((c) => { const b = boxOf(boxes, c.key); const start = k === "w" ? b.x : b.y; return along >= start && along < start + b[k]; });
        if (child === undefined) {
            const first = boxOf(boxes, node.children[0]!.key);
            if (along < (k === "w" ? first.x : first.y)) return { target: node.children[0]!.key, side: beforeSide, edge: false };
            return { target: node.children[node.children.length - 1]!.key, side: afterSide, edge: false };
        }
        const b = boxOf(boxes, child.key);
        if (isGroup(child) && x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) { node = child; continue; }
        const across = k === "w" ? y : x, start = k === "w" ? b.y : b.x;
        return { target: child.key, side: across < start ? overSide : underSide, edge: false };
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
