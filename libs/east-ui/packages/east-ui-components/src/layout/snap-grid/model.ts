/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The SnapGrid's editing model (#990) — pure: the rows the canvas lays out,
 * where a drag lands, how a span or a height snaps, and what each gesture does
 * to the tiles: the order of the rows' entries, and the fields it writes.
 *
 * A tile's place is the order of `data`: rows stack in the order their keys
 * first appear, and a row's tiles sit in the order the rows hold them. So a
 * move is a new order and a new row key, never a coordinate — and a gesture
 * moves only the tiles it touches, so every other tile keeps its order.
 *
 * A tile may reach down the grid (#1868): its `through` names the last row it
 * reaches. The rows one reach — or several overlapping — join are a run,
 * laid out as one grid ({@link layoutRows}); the tiles of the rows it reaches
 * take the columns it leaves them, so a row's room is 12 less what reaches
 * into it ({@link roomsOf}), and the rules a gesture keeps — a span held to
 * its row's room, a row's fit, a full row — count that room. Where no tile
 * reaches, every rule is the one it was: there is no run, and a row's room is
 * 12.
 *
 * @packageDocumentation
 */

/** The grid's columns. */
export const SNAP_GRID_COLUMNS = 12;
/** The least span a resize leaves a tile (L8). */
export const MIN_SPAN = 2;
/** The most tiles a row holds (L10). */
export const MAX_TILES = 6;
/** A tile joining a full row shrinks to the free columns when it keeps at least this many (L10). */
export const FIT_MIN_SPAN = 3;
/** A height drag snaps to this step, in px (L9). */
export const HEIGHT_STEP = 40;
/** ...or to another tile's bottom edge within this many px (L9). */
export const HEIGHT_SNAP = 16;
/** The greatest height a drag leaves a tile, in px (L9). */
export const MAX_HEIGHT = 960;
/** A row's top and bottom bands, where a drop makes a new row — at most this many px, and a quarter of the row. */
export const EDGE_BAND = 28;
/** Minimum height difference (px) before one tile in a row counts as taller than another for stack-under drops. */
const STACK_TALLER_PX = 8;
/** Horizontal slack (px) around a tile's box so column gaps resolve cleanly to the neighbouring tile when stacking. */
const STACK_GAP_SLACK = 8;
/**
 * Under this width, in px, the grid lays the page out as a phone shows it:
 * every tile the full width, stacked in reading order — the `snapGrid`
 * recipe's first container query, and the canvas at a phone's design width.
 */
export const SNAP_GRID_STACKED_BELOW = 480;

/** One tile, as the canvas lays it out and edits it. */
export interface SnapGridTile {
    /** The cell's key — the tile's identity on the canvas. */
    key: string;
    /** Its row's identity — what the session and `Editing.apply` address it by. */
    id: string;
    /** The key of the row it sits in. */
    row: string;
    /** The key of the last row it reaches down the grid (#1868); `undefined` keeps it to its own row. */
    through: string | undefined;
    /** Its span, in columns. */
    span: number;
    /** Its height in px; `undefined` is its content's height. */
    height: number | undefined;
    /** The least height a height drag leaves it; `undefined` stops it at its content's height. */
    minHeight: number | undefined;
    /** Its name. */
    label: string;
}

/** A row of the canvas: its key and its tiles, in their order. */
export interface SnapGridRowModel {
    /** The row's key. */
    key: string;
    /** Its tiles, in their order. */
    tiles: SnapGridTile[];
}

/**
 * The tiles grouped into rows, the rows in the order their keys first appear.
 *
 * @param tiles - Every tile, in the order the rows hold them
 * @returns The rows
 */
export function rowsOf(tiles: readonly SnapGridTile[]): SnapGridRowModel[] {
    const rows: SnapGridRowModel[] = [];
    const at = new Map<string, number>();
    for (const tile of tiles) {
        let index = at.get(tile.row);
        if (index === undefined) {
            index = rows.length;
            at.set(tile.row, index);
            rows.push({ key: tile.row, tiles: [] });
        }
        rows[index]!.tiles.push(tile);
    }
    return rows;
}

/**
 * Where a drag lands: beside a tile — row `row`, before its tile at `pos`
 * (`pos` its tile count for the row's end) — in a new full-width row at gap
 * `at` (`0` above the first row, the row count below the last), or stacked in
 * a new sub-row directly under `target` in row `row` with `beside` (and any
 * tiles reaching `row` from above) spanning down beside it (#1868).
 */
export type SnapGridDrop =
    | { kind: "join"; row: number; pos: number }
    | { kind: "gap"; at: number }
    | { kind: "stack"; row: number; beside: readonly string[]; target: string };

/** What a drop comes to, for what is dragged: a place, no move at all, or a row with no room. */
export type SnapGridLanding =
    | { kind: "place"; drop: SnapGridDrop }
    | { kind: "noop" }
    | { kind: "full" };

/**
 * What a drop comes to for the tile `moving` — or for a new tile, when
 * `moving` is `undefined`.
 *
 * @param rows - The canvas's rows
 * @param drop - Where the drag rests
 * @param moving - The key of the tile being moved; `undefined` for a dropped card
 * @returns `noop` beside itself or around its own lone row, `full` for a row
 *   with no room for another tile ({@link fullRow}), else the place
 */
export function landingOf(rows: readonly SnapGridRowModel[], drop: SnapGridDrop, moving: string | undefined): SnapGridLanding {
    if (drop.kind === "join") {
        const row = rows[drop.row];
        if (row === undefined) return { kind: "noop" };
        const j = moving === undefined ? -1 : row.tiles.findIndex((t) => t.key === moving);
        if (j >= 0) return drop.pos === j || drop.pos === j + 1 ? { kind: "noop" } : { kind: "place", drop };
        return fullRow(rows, drop.row, moving) ? { kind: "full" } : { kind: "place", drop };
    }
    if (drop.kind === "stack") {
        const row = rows[drop.row];
        if (row === undefined) return { kind: "noop" };
        if (drop.target === moving || !row.tiles.some((t) => t.key === drop.target)) return { kind: "noop" };
        const all = rows.flatMap((r) => r.tiles);
        const counted = moving === undefined ? all : all.map((t) => (t.key === moving ? { ...t, through: undefined } : t));
        const reach = reachOf(counted);
        if ((reach.get(drop.target) ?? drop.row) > drop.row) return { kind: "noop" };
        const room = roomsOf(all, moving)[drop.row] ?? SNAP_GRID_COLUMNS;
        const reachingAbove = SNAP_GRID_COLUMNS - room;
        const besideSet = new Set(drop.beside);
        const besideTiles = row.tiles.filter((t) =>
            t.key !== moving && t.key !== drop.target
            && (besideSet.has(t.key) || (reach.get(t.key) ?? drop.row) > drop.row));
        if (besideTiles.length === 0 && reachingAbove === 0) return { kind: "noop" };
        const besideSpan = besideTiles.reduce((sum, t) => sum + spanHeld(t.span), 0);
        if (reachingAbove + besideSpan > REACH_ROOM) return { kind: "full" };
        return { kind: "place", drop };
    }
    if (moving !== undefined) {
        const r = rows.findIndex((row) => row.tiles.some((t) => t.key === moving));
        if (r >= 0 && rows[r]!.tiles.length === 1 && (drop.at === r || drop.at === r + 1)) return { kind: "noop" };
    }
    return { kind: "place", drop };
}

/**
 * What one entry's fields become — its row, its span, its height (`null` is its content's height), its alignment, and
 * the last row it reaches (`null` for its own row alone, #1868).
 */
export interface SnapGridWrite {
    /** Its row key. */
    row?: string;
    /** Its span. */
    span?: number;
    /** Its height; `null` is its content's height. */
    height?: number | null;
    /** Where it sits in a taller row — `SnapGrid.Types.Align`'s case. */
    align?: "top" | "center" | "stretch";
    /** The key of the last row it reaches down the grid; `null` keeps it to its own row (#1868). */
    through?: string | null;
}

/**
 * Where a request to put a tile in row `row`, counting from 1, lands (#996):
 * at the end of that row; in a new row after it when the row has no room for
 * another tile ({@link fullRow}); in a new row after the last when `row` is
 * past it.
 *
 * @param rows - The canvas's rows
 * @param key - The tile's key
 * @param row - The row asked for, counting from 1
 * @returns The drop, or `undefined` when the tile already sits in that row
 */
export function rowDrop(rows: readonly SnapGridRowModel[], key: string, row: number): SnapGridDrop | undefined {
    const current = rows.findIndex((r) => r.tiles.some((t) => t.key === key));
    const target = Math.max(1, Math.floor(row)) - 1;
    if (target === current) return undefined;
    if (target >= rows.length) return { kind: "gap", at: rows.length };
    const into = rows[target]!;
    if (fullRow(rows, target, key)) return { kind: "gap", at: target + 1 };
    return { kind: "join", row: target, pos: into.tiles.length };
}

/** What a gesture does to the tiles. */
export interface SnapGridEdit {
    /** The rows' identities in their new order — the drafted collection's order. */
    order: string[];
    /** What each written entry's fields become, by identity. */
    writes: Map<string, SnapGridWrite>;
    /** The entries it placed — the tile it moved, or the one it added. */
    placed: string[];
}

/**
 * A key not among `taken`: `base-1`, `base-2`, … — a new row's key, a dropped
 * card's identity.
 *
 * @param base - What the key starts with
 * @param taken - The keys in use
 * @returns The first free key
 */
export function freshKey(base: string, taken: ReadonlySet<string>): string {
    for (let n = 1; ; n++) {
        const key = `${base}-${n}`;
        if (!taken.has(key)) return key;
    }
}

/**
 * The key a new row takes — the first `row-n` no row holds. A dropped card's
 * row is named before the card becomes a tile, and {@link placeTile} names a
 * moved tile's new row the same way, so the two agree.
 *
 * @param tiles - Every tile
 * @returns The key
 */
export function newRowKey(tiles: readonly SnapGridTile[]): string {
    return freshKey("row", new Set(tiles.map((t) => t.row)));
}

/**
 * The spans a row takes once a tile joins it (L10): nothing changes while its
 * spans fit in its room — 12, less what reaches into it from the rows above
 * (#1868); otherwise the joining tile shrinks to the free columns if that
 * leaves it {@link FIT_MIN_SPAN} or more, and failing that every tile in the
 * row takes ⌊room / n⌋, the remainder going one each from the left.
 *
 * @param row - The row's tiles, the joining one among them, in their order
 * @param joining - The joining tile's identity
 * @param room - The columns the row's own tiles have ({@link roomsOf}); 12 where nothing reaches into it
 * @returns The spans that change, by identity
 */
export function fitRow(row: readonly SnapGridTile[], joining: string, room: number = SNAP_GRID_COLUMNS): Map<string, number> {
    const out = new Map<string, number>();
    const total = row.reduce((sum, t) => sum + t.span, 0);
    if (total <= room) return out;
    const tile = row.find((t) => t.id === joining);
    const others = total - (tile?.span ?? 0);
    if (tile !== undefined && room - others >= FIT_MIN_SPAN) {
        out.set(tile.id, room - others);
        return out;
    }
    const base = Math.floor(room / row.length);
    const rest = room - base * row.length;
    row.forEach((t, i) => {
        const span = base + (i < rest ? 1 : 0);
        if (span !== t.span) out.set(t.id, span);
    });
    return out;
}

/**
 * Put `tile` where `drop` says among `tiles` — moved, when it is one of them,
 * or added — and fit the row it joins, in the room the tiles reaching into
 * that row leave it (#1868).
 *
 * @remarks
 * A tile moved out of its row reaches no row from its new place: it is
 * written to reach none (#1868). A tile moved to a new row keeps its row's key
 * where it had that row alone and no other tile reaches it — a tile's reach
 * is never carried off with it to the row's new place.
 *
 * @param tiles - Every tile, in the order the rows hold them
 * @param tile - The tile placed — one of `tiles` to move it, or a new one
 * @param drop - Where it lands ({@link landingOf} gave a place)
 * @returns The new order and what it writes
 */
export function placeTile(tiles: readonly SnapGridTile[], tile: SnapGridTile, drop: SnapGridDrop): SnapGridEdit {
    const rows = rowsOf(tiles);
    const order = tiles.map((t) => t.id).filter((id) => id !== tile.id);
    const writes = new Map<string, SnapGridWrite>();
    const insert = (before: string | undefined, after: string | undefined): void => {
        const i = before !== undefined ? order.indexOf(before) : after !== undefined ? order.indexOf(after) + 1 : order.length;
        order.splice(i < 0 ? order.length : i, 0, tile.id);
    };
    if (drop.kind === "join") {
        const row = rows[drop.row]!;
        const own = row.tiles.findIndex((t) => t.id === tile.id);
        const others = row.tiles.filter((t) => t.id !== tile.id);
        // Its own row's positions count it: past itself, one fewer.
        const pos = own >= 0 && drop.pos > own ? drop.pos - 1 : drop.pos;
        if (pos < others.length) insert(others[pos]!.id, undefined);
        else insert(undefined, others[others.length - 1]?.id);
        const write: SnapGridWrite = tile.row !== row.key ? { row: row.key } : {};
        if (tile.row !== row.key && tile.through !== undefined) write.through = null;
        if (own < 0) {
            const joined = [...others];
            joined.splice(pos, 0, tile);
            const span = fitRow(joined, tile.id, roomsOf(tiles, tile.key)[drop.row]);
            for (const [id, s] of span) {
                if (id === tile.id) write.span = s;
                else writes.set(id, { span: s });
            }
        }
        writes.set(tile.id, write);
        return { order, writes, placed: [tile.id] };
    }
    if (drop.kind === "stack") {
        const sourceRow = rows[drop.row]!;
        const alone = rows.some((r) => r.key === tile.row && r.tiles.length === 1 && r.tiles[0]!.id === tile.id)
            && tile.row !== sourceRow.key
            && !tiles.some((t) => t.id !== tile.id && t.through === tile.row);
        const rowKey = alone ? tile.row : newRowKey(tiles);
        // Place immediately after the last remaining tile of `sourceRow` so the new sub-row sits at `drop.row + 1`.
        const afterSource = sourceRow.tiles.filter((t) => t.id !== tile.id);
        insert(undefined, afterSource[afterSource.length - 1]?.id);
        const counted = tiles.map((t) => (t.id === tile.id ? { ...t, through: undefined } : t));
        const index = rowIndexOf(counted);
        const reach = reachOf(counted);
        const besideSet = new Set(drop.beside);
        let heldByReaching = 0;
        for (const other of counted) {
            if (other.id === tile.id) continue;
            const own = index.get(other.row)!;
            const last = reach.get(other.key) ?? own;
            if (own < drop.row && last >= drop.row) {
                heldByReaching += spanHeld(other.span);
                if (last === drop.row) writes.set(other.id, { ...writes.get(other.id), through: rowKey });
            } else if (own === drop.row && (besideSet.has(other.key) || last > drop.row)) {
                heldByReaching += spanHeld(other.span);
                if (last === drop.row) writes.set(other.id, { ...writes.get(other.id), through: rowKey });
            }
        }
        const room = Math.max(MIN_SPAN, SNAP_GRID_COLUMNS - heldByReaching);
        writes.set(tile.id, {
            ...(tile.row !== rowKey ? { row: rowKey } : {}),
            ...(tile.through !== undefined ? { through: null } : {}),
            ...(tile.span > room ? { span: room } : {}),
        });
        return { order, writes, placed: [tile.id] };
    }
    // A new row: the tile keeps a row key of its own when it had one alone and
    // no other tile reaches it, and takes a fresh one otherwise.
    const alone = rows.some((r) => r.key === tile.row && r.tiles.length === 1 && r.tiles[0]!.id === tile.id)
        && !tiles.some((t) => t.id !== tile.id && t.through === tile.row);
    const rowKey = alone ? tile.row : newRowKey(tiles);
    const below = rows[drop.at]?.tiles.find((t) => t.id !== tile.id);
    insert(below?.id, undefined);
    writes.set(tile.id, {
        ...(tile.row !== rowKey ? { row: rowKey } : {}),
        ...(tile.through !== undefined ? { through: null } : {}),
    });
    return { order, writes, placed: [tile.id] };
}

/**
 * A tile's span held to what its row has room for (L8): at least
 * {@link MIN_SPAN}, at most 12 less the row's other spans — and, where tiles
 * reach down the grid (#1868), less what reaches into its row, in every row
 * it reaches, and no wider than leaves the rows it reaches room for their own
 * ({@link REACH_ROOM}). Where nothing reaches, 12 less the row's other spans.
 *
 * @param tiles - Every tile
 * @param key - The tile's key
 * @param span - The span asked for
 * @returns The span it takes
 */
export function heldSpan(tiles: readonly SnapGridTile[], key: string, span: number): number {
    const tile = tiles.find((t) => t.key === key);
    if (tile === undefined) return span;
    const reach = reachOf(tiles);
    const index = rowIndexOf(tiles);
    const own = index.get(tile.row)!;
    const last = reach.get(key) ?? own;
    let room = SNAP_GRID_COLUMNS;
    for (let r = own; r <= last; r++) {
        const others = tiles.filter((t) => t.key !== key && holds(t, r, index, reach)).reduce((sum, t) => sum + t.span, 0);
        room = Math.min(room, SNAP_GRID_COLUMNS - others);
        // A tile that reaches is one of what reaches into each row it reaches.
        if (last > own) room = Math.min(room, REACH_ROOM - (reachingSpans(tiles, r, index, reach) - spanHeld(tile.span)));
    }
    return Math.max(MIN_SPAN, Math.min(room, Math.round(span)));
}

/**
 * The span a right-edge drag rests on (L8), from where the pointer is: its
 * columns come from the row's width, its gaps and the zoom, all in client px.
 *
 * @param pointer - The pointer's x, in client px
 * @param left - The tile's left edge, in client px
 * @param rowWidth - The row's width, in client px
 * @param gap - The gap between columns, in client px
 * @returns The span under the pointer (not yet held to the row)
 */
export function spanAt(pointer: number, left: number, rowWidth: number, gap: number): number {
    const column = (rowWidth - (SNAP_GRID_COLUMNS - 1) * gap) / SNAP_GRID_COLUMNS;
    return Math.round((pointer - left + gap) / (column + gap));
}

/** Where a bottom-edge drag rests (L9): the height, `null` for the content's own, and the edge it snapped to. */
export interface SnapGridHeightRest {
    /** The height; `null` is the content's own. */
    height: number | null;
    /** The sibling edge it snapped to, in px from the row's top — the guide's place. */
    guide: number | undefined;
}

/**
 * The height a bottom-edge drag rests on (L9): a {@link HEIGHT_STEP} step, or
 * another tile's bottom edge in the row within {@link HEIGHT_SNAP}px. A tile
 * with a least height shrinks to it and returns to its content's height near
 * that; any other stops at its content's height. Never past {@link MAX_HEIGHT}.
 *
 * @param raw - The height the pointer asks for, in px
 * @param natural - The tile's content's height, in px
 * @param minHeight - Its least height, when it has one
 * @param siblings - The other tiles' bottom edges in the row, in px from its top
 * @returns The height and the edge it snapped to
 */
export function heightAt(raw: number, natural: number, minHeight: number | undefined, siblings: readonly number[]): SnapGridHeightRest {
    const floor = minHeight ?? natural;
    const near = siblings
        .filter((v) => v >= floor - 0.5 && Math.abs(raw - v) <= HEIGHT_SNAP)
        .sort((a, b) => Math.abs(raw - a) - Math.abs(raw - b))[0];
    if (near !== undefined) return { height: Math.abs(near - natural) < 1 ? null : Math.round(near), guide: Math.round(near) };
    const snapped = Math.round(raw / HEIGHT_STEP) * HEIGHT_STEP;
    if (minHeight !== undefined) {
        return { height: Math.abs(raw - natural) < HEIGHT_SNAP ? null : Math.max(minHeight, Math.min(MAX_HEIGHT, snapped)), guide: undefined };
    }
    return { height: snapped <= natural + 8 ? null : Math.min(MAX_HEIGHT, snapped), guide: undefined };
}

/** A box, in client px. */
export interface SnapGridBox {
    left: number;
    top: number;
    width: number;
    height: number;
}

/** Context needed by {@link dropAt} to detect a `stack` drop under a tile beside adjacent visuals (#1868). */
export interface SnapGridStackContext {
    /** Every tile of the canvas, in reading order. */
    readonly all: readonly SnapGridTile[];
    /** The row's own tiles, in the same order as `tiles` boxes. */
    readonly rowTiles: readonly SnapGridTile[];
    /** The key of the tile being moved; `undefined` for a dropped card. */
    readonly moving: string | undefined;
}

/**
 * Whether `(x, y)` rests in a tile's stack-under zone — its bottom band, or the
 * empty space beneath a shorter tile beside a taller sibling — with at least
 * one adjacent visual spanning beside the new sub-row (#1868).
 */
function stackAt(
    row: number,
    box: SnapGridBox,
    tiles: readonly SnapGridBox[],
    x: number,
    y: number,
    ctx: SnapGridStackContext,
): Extract<SnapGridDrop, { kind: "stack" }> | undefined {
    const { all, rowTiles, moving } = ctx;
    if (rowTiles.length === 0 || rowTiles.length !== tiles.length) return undefined;
    // Only single-line rows support stack-under (wrapped hand-authored rows already occupy multiple lines).
    const room = roomsOf(all, moving)[row] ?? SNAP_GRID_COLUMNS;
    const rowSpan = rowTiles.reduce((sum, t) => sum + spanHeld(t.span), 0);
    if (rowSpan > room) return undefined;
    const reachingAbove = SNAP_GRID_COLUMNS - room;

    const items = rowTiles.map((t, i) => {
        const b = tiles[i]!;
        const top = Math.max(box.top, b.top);
        const bottom = Math.min(box.top + box.height, b.top + b.height);
        return { tile: t, box: b, top, bottom, height: Math.max(0, bottom - top) };
    });
    const measured = items.filter((it) => it.box.height > 0);
    if (measured.length === 0) return undefined;
    const rowTop = Math.min(...measured.map((it) => it.top));
    const rowBottom = Math.max(...measured.map((it) => it.bottom));
    const rowBand = Math.min(EDGE_BAND, Math.max(0, rowBottom - rowTop) / 4);
    if (y < rowTop + rowBand) return undefined;

    // Match the tile whose horizontal span contains `x` (allowing half-gap slack for column gaps).
    let targetIdx = items.findIndex((it) => x >= it.box.left && x <= it.box.left + it.box.width);
    if (targetIdx < 0) {
        let bestDist = STACK_GAP_SLACK;
        for (let i = 0; i < items.length; i++) {
            const b = items[i]!.box;
            const dist = x < b.left ? b.left - x : x > b.left + b.width ? x - (b.left + b.width) : 0;
            if (dist <= bestDist) { bestDist = dist; targetIdx = i; }
        }
    }
    if (targetIdx < 0) return undefined;
    const counted = moving === undefined ? all : all.map((t) => (t.key === moving ? { ...t, through: undefined } : t));
    const reach = reachOf(counted);
    const isReachingPast = (key: string): boolean => (reach.get(key) ?? row) > row;

    const target = items[targetIdx]!;
    if (target.tile.key === moving || target.box.height <= 0 || isReachingPast(target.tile.key)) return undefined;

    const siblings = items.filter((it) => it.tile.key !== target.tile.key && it.tile.key !== moving);
    if (siblings.length === 0 && reachingAbove === 0) return undefined;

    const targetBand = Math.min(EDGE_BAND, target.height / 4);
    if (y <= target.bottom - targetBand) return undefined;

    // Siblings strictly taller than the target tile (including any already reaching past this row).
    const taller = siblings.filter((s) => isReachingPast(s.tile.key) || s.bottom > target.bottom + STACK_TALLER_PX);
    // If the target itself is strictly taller than every sibling, dropping at its bottom makes a full-width row below.
    const hasShorterSibling = siblings.some((s) => !isReachingPast(s.tile.key) && target.bottom > s.bottom + STACK_TALLER_PX);
    if (taller.length === 0 && hasShorterSibling) return undefined;

    // Every sibling already reaching past this row, and every sibling left of `target`, spans down so `layoutRun` places
    // the new sub-row under `target`. When taller siblings already exist, shorter siblings right of `target` stay
    // single-row so the sub-row spans the empty void beside the tall tile(s); when all tiles are equal height, right
    // siblings also span down.
    const besideItems = siblings.filter((s) => {
        if (isReachingPast(s.tile.key)) return true;
        const sIndex = items.indexOf(s);
        if (sIndex < targetIdx) return true;
        if (taller.length > 0) return s.bottom > target.bottom + STACK_TALLER_PX;
        return true;
    });
    if (besideItems.length === 0 && reachingAbove === 0) return undefined;

    const besideSpan = besideItems.reduce((sum, s) => sum + spanHeld(s.tile.span), 0);
    if (reachingAbove + besideSpan > REACH_ROOM) return undefined;

    return {
        kind: "stack",
        row,
        beside: besideItems.map((s) => s.tile.key),
        target: target.tile.key,
    };
}

/**
 * Where a drag resting over row `row` lands (the builder's hit bands): its top
 * band is the gap above it, a tile's bottom band (or the empty void below a
 * shorter tile beside a taller visual) stacks a new sub-row under that tile
 * when `stack` is provided, its bottom band is the gap below, and between them
 * it lands beside the tile whose middle the pointer has not passed — at the
 * row's end past the last.
 *
 * @param row - The row's index
 * @param box - The row's box
 * @param tiles - Its tiles' boxes, in their order
 * @param x - The pointer's x
 * @param y - The pointer's y
 * @param stack - Optional context for stack-under drops beside adjacent visuals
 * @returns The drop
 */
export function dropAt(row: number, box: SnapGridBox, tiles: readonly SnapGridBox[], x: number, y: number, stack?: SnapGridStackContext): SnapGridDrop {
    if (stack !== undefined) {
        const stacked = stackAt(row, box, tiles, x, y, stack);
        if (stacked !== undefined) return stacked;
    }
    const measured = tiles.filter((t) => t.height > 0);
    const top = measured.length > 0 ? Math.max(box.top, Math.min(...measured.map((t) => t.top))) : box.top;
    const bottom = measured.length > 0 ? Math.min(box.top + box.height, Math.max(...measured.map((t) => t.top + t.height))) : box.top + box.height;
    const band = Math.min(EDGE_BAND, Math.max(0, bottom - top) / 4);
    if (y < top + band) return { kind: "gap", at: row };
    if (y > bottom - band) return { kind: "gap", at: row + 1 };
    const pos = tiles.findIndex((t) => x < t.left + t.width / 2);
    return { kind: "join", row, pos: pos < 0 ? tiles.length : pos };
}

/**
 * Where a keyboard drag may rest along a row: the boundary before each tile,
 * and after the last — each resolving, through {@link dropAt}, to that place.
 *
 * @param tiles - The row's tiles' boxes, in their order
 * @param gap - The gap between tiles, in client px
 * @returns The stops' x, in client px
 */
export function joinStops(tiles: readonly SnapGridBox[], gap: number): number[] {
    if (tiles.length === 0) return [];
    const stops = tiles.map((t) => t.left - gap / 2);
    const last = tiles[tiles.length - 1]!;
    stops.push(last.left + last.width + gap / 2);
    return stops;
}

/** A place a phone's outline offers a tile: a dashed slot (`Studio Mobile Spec.md` ST18, ST19). */
export interface SnapGridSlot {
    /** Where it lands. */
    drop: SnapGridDrop;
    /** The span the tile narrows to there, when the row is short of its own. */
    narrows: number | undefined;
}

/**
 * The slots a phone's outline offers, by row: a new row before, between and
 * after every row, and a slot at each position of a row whose free columns
 * take the tile — its own row counting its own span free, and a row a tile
 * reaches into counting the columns that tile holds taken (#1868). A row short
 * of the tile's span narrows it to what is free; a full row offers none, and
 * never rebalances (D4). A position that would leave the tile where it is
 * offers none.
 *
 * @param rows - The canvas's rows
 * @param span - The tile's span
 * @param moving - The key of the tile being moved; `undefined` for a card
 * @returns The slots, in reading order
 */
export function placeSlots(rows: readonly SnapGridRowModel[], span: number, moving: string | undefined): SnapGridSlot[] {
    const slots: SnapGridSlot[] = [];
    const gap = (at: number) => {
        const drop: SnapGridDrop = { kind: "gap", at };
        if (landingOf(rows, drop, moving).kind === "place") slots.push({ drop, narrows: undefined });
    };
    const rooms = roomsOf(rows.flatMap((row) => row.tiles), moving);
    rows.forEach((row, r) => {
        gap(r);
        const own = row.tiles.some((t) => t.key === moving);
        const free = rooms[r]! - row.tiles.reduce((sum, t) => sum + (t.key === moving ? 0 : t.span), 0);
        if (!own && free < MIN_SPAN) return;
        for (let pos = 0; pos <= row.tiles.length; pos++) {
            const drop: SnapGridDrop = { kind: "join", row: r, pos };
            if (landingOf(rows, drop, moving).kind !== "place") continue;
            slots.push({ drop, narrows: free < span ? free : undefined });
        }
    });
    gap(rows.length);
    return slots;
}

/**
 * The column a tile starts at in its row — 1 plus the spans before it.
 *
 * @param row - Its row's tiles
 * @param key - The tile's key
 * @returns Its first column
 */
export function startColumn(row: readonly SnapGridTile[], key: string): number {
    let start = 1;
    for (const t of row) {
        if (t.key === key) return start;
        start += t.span;
    }
    return start;
}

/**
 * The tile the arrow keys move the selection to (L15): left and right step
 * through the tiles in reading order; up and down to the row above or below,
 * onto the tile whose columns lie nearest the selected one's middle. Stacked,
 * as a phone shows the page, the tiles are one column in reading order: up
 * and down step through it, and left and right go nowhere.
 *
 * @param rows - The canvas's rows
 * @param key - The selected tile's key
 * @param arrow - The arrow
 * @param stacked - Whether the tiles stand in one column, as a phone shows them
 * @param columnOf - A tile's first column, by its row and key: in a run, where the layout draws it (#1868); {@link startColumn} by default
 * @returns The tile's key, or `undefined` when there is none that way
 */
export function neighbourOf(
    rows: readonly SnapGridRowModel[], key: string, arrow: "left" | "right" | "up" | "down", stacked = false,
    columnOf: (row: SnapGridRowModel, key: string) => number = (row, at) => startColumn(row.tiles, at),
): string | undefined {
    const flat = rows.flatMap((r) => r.tiles);
    const i = flat.findIndex((t) => t.key === key);
    if (i < 0) return undefined;
    if (stacked) return arrow === "up" ? flat[i - 1]?.key : arrow === "down" ? flat[i + 1]?.key : undefined;
    if (arrow === "left") return flat[i - 1]?.key;
    if (arrow === "right") return flat[i + 1]?.key;
    const r = rows.findIndex((row) => row.tiles.some((t) => t.key === key));
    const target = rows[arrow === "up" ? r - 1 : r + 1];
    if (target === undefined) return undefined;
    const tile = flat[i]!;
    const middle = columnOf(rows[r]!, key) + tile.span / 2;
    let best: { key: string; distance: number } | undefined;
    for (const t of target.tiles) {
        const distance = Math.abs(columnOf(target, t.key) + t.span / 2 - middle);
        if (best === undefined || distance < best.distance) best = { key: t.key, distance };
    }
    return best?.key;
}

// ============================================================================
// Reaching down the grid (#1868)
// ============================================================================

/**
 * The most columns of a row that the tiles reaching into it from the rows
 * above, and its own tiles reaching past it, hold between them: its other
 * tiles keep {@link MIN_SPAN} beside them. A reach past it stops short
 * ({@link reachOf}), and a gesture never asks one ({@link heldReach}).
 */
export const REACH_ROOM = SNAP_GRID_COLUMNS - MIN_SPAN;

/** How far past its own row's bottom, in px, a bottom-edge drag goes before it reaches the rows below ({@link reachAt}). */
export const REACH_PAST = HEIGHT_SNAP;

/** What the layout reads of a cell: its key, its row, its span and the key of the last row it reaches. */
export interface SnapGridReachCell {
    /** The cell's key. */
    readonly key: string;
    /** The key of the row it sits in. */
    readonly row: string;
    /** Its span, in columns. */
    readonly span: number;
    /** The key of the last row it reaches; `undefined` keeps it to its own row. */
    readonly through: string | undefined;
}

/** A span as the grid draws it: 1 to 12 columns. */
function spanHeld(span: number): number {
    return Math.max(1, Math.min(SNAP_GRID_COLUMNS, Math.round(span)));
}

/** Each row's index, by its key, in the order the rows first appear. */
function rowIndexOf(cells: readonly SnapGridReachCell[]): Map<string, number> {
    const index = new Map<string, number>();
    for (const cell of cells) if (!index.has(cell.row)) index.set(cell.row, index.size);
    return index;
}

/** Whether a cell holds columns of row `r`: its own row, or a row it reaches from above. */
function holds(cell: SnapGridReachCell, r: number, index: ReadonlyMap<string, number>, reach: ReadonlyMap<string, number>): boolean {
    const own = index.get(cell.row)!;
    return own === r || (own < r && (reach.get(cell.key) ?? own) >= r);
}

/** The spans of the cells that reach into row `r` from above, and of its own that reach past it. */
function reachingSpans(cells: readonly SnapGridReachCell[], r: number, index: ReadonlyMap<string, number>, reach: ReadonlyMap<string, number>): number {
    let held = 0;
    for (const cell of cells) {
        const own = index.get(cell.row)!;
        const last = reach.get(cell.key) ?? own;
        if (last > own && own <= r && r <= last) held += spanHeld(cell.span);
    }
    return held;
}

/**
 * How far each cell reaches down the grid, as the grid draws it: the index of
 * the last row it reaches, by its key — its own row's for one that reaches no
 * other.
 *
 * @remarks
 * A cell reaches the row its `through` names when that row comes after its
 * own; any other `through` keeps it to its own row. The cells reaching into a
 * row and its own reaching past it hold at most {@link REACH_ROOM} of its
 * columns between them, so its other tiles keep room: past that, the last of
 * them in reading order stops at the row before — what a page written by
 * hand may ask, and a gesture never does ({@link heldReach}).
 *
 * @param cells - Every cell, in order
 * @returns The index of the last row each reaches, by key
 */
export function reachOf(cells: readonly SnapGridReachCell[]): Map<string, number> {
    const index = rowIndexOf(cells);
    const reach = new Map<string, number>();
    for (const cell of cells) {
        const own = index.get(cell.row)!;
        const named = cell.through === undefined ? undefined : index.get(cell.through);
        reach.set(cell.key, named !== undefined && named > own ? named : own);
    }
    if (cells.every((cell) => reach.get(cell.key) === index.get(cell.row))) return reach;
    for (let r = 0; r < index.size; r++) {
        const holding = cells.filter((cell) => {
            const own = index.get(cell.row)!;
            const last = reach.get(cell.key)!;
            return last > own && own <= r && r <= last;
        });
        let held = holding.reduce((sum, cell) => sum + spanHeld(cell.span), 0);
        for (let i = holding.length - 1; i >= 0 && held > REACH_ROOM; i--) {
            const cell = holding[i]!;
            reach.set(cell.key, Math.max(index.get(cell.row)!, r - 1));
            held -= spanHeld(cell.span);
        }
    }
    return reach;
}

/**
 * The columns each row's own cells have, by row index: 12 less the spans of
 * the cells reaching into it from the rows above. Where nothing reaches, 12.
 *
 * @param cells - Every cell, in order
 * @param except - A cell whose reach is not counted — one being moved, which reaches no row from where it lands
 * @returns Each row's room
 */
export function roomsOf(cells: readonly SnapGridReachCell[], except?: string): number[] {
    const counted = except === undefined ? cells : cells.map((cell) => (cell.key === except ? { ...cell, through: undefined } : cell));
    const index = rowIndexOf(counted);
    const reach = reachOf(counted);
    const rooms = Array.from({ length: index.size }, () => SNAP_GRID_COLUMNS);
    for (const cell of counted) {
        const own = index.get(cell.row)!;
        for (let r = own + 1; r <= reach.get(cell.key)!; r++) rooms[r]! -= spanHeld(cell.span);
    }
    return rooms;
}

/**
 * Whether row `r` has no room for another tile (L10): it holds
 * {@link MAX_TILES}, or one more at {@link MIN_SPAN} would pass its room
 * ({@link roomsOf}) — which, where nothing reaches into it, is the same.
 *
 * @param rows - The canvas's rows
 * @param r - The row's index
 * @param moving - The key of the tile being moved, not counted: it reaches no row from where it lands
 * @returns Whether the row is full
 */
export function fullRow(rows: readonly SnapGridRowModel[], r: number, moving?: string): boolean {
    const row = rows[r];
    if (row === undefined) return false;
    const count = row.tiles.filter((t) => t.key !== moving).length;
    return count >= MAX_TILES || (count + 1) * MIN_SPAN > roomsOf(rows.flatMap((each) => each.tiles), moving)[r]!;
}

/** Where a cell of a run is drawn (#1868). */
export interface SnapGridPlace {
    /** Its first column, from 1. */
    readonly column: number;
    /** The columns it is drawn across: its span, or the widest stretch the cells beside it leave it — its span is kept. */
    readonly columns: number;
    /** Its first line in the run, from 1. */
    readonly line: number;
    /** The lines it is drawn down. */
    readonly lines: number;
    /** Whether it reaches rows after its own: it takes no part in how tall its lines are, and stretches down them. */
    readonly reaches: boolean;
    /** Whether it is its row's first: where the run, laid out as a narrower grid lays it out, starts its row's line. */
    readonly first: boolean;
}

/** A row of a run: where its lines are. */
export interface SnapGridRunRow {
    /** The row's index among the rows. */
    readonly index: number;
    /** Its key. */
    readonly key: string;
    /** Its first line in the run, from 1 — for a row with no line of its own, the line it shares with the row after. */
    readonly line: number;
    /** Its lines: `0` for a row whose cells all reach further, which shares the next row's line. */
    readonly lines: number;
}

/** The consecutive rows one reach, or several overlapping ones, join: one grid of lines (#1868). */
export interface SnapGridRun {
    /** Its rows, in order. */
    readonly rows: readonly SnapGridRunRow[];
    /** Its lines. */
    readonly lines: number;
    /** Where each of its cells is drawn, by key. */
    readonly places: ReadonlyMap<string, SnapGridPlace>;
}

/** How the rows are laid out (#1868): the runs, and the run each row is in. */
export interface SnapGridLayout {
    /** The runs, in order. */
    readonly runs: readonly SnapGridRun[];
    /** The run each row is drawn in, by the row's index; `undefined` for a row drawn alone — every row, where nothing reaches. */
    readonly runOf: readonly (number | undefined)[];
}

/** The layout of a grid where nothing reaches: every row drawn alone. */
export const NO_RUNS: SnapGridLayout = { runs: [], runOf: [] };

/**
 * How the rows are laid out (#1868) — pure, so the renderer measures nothing:
 * a row no cell reaches into or past is drawn alone, as every row always was;
 * the consecutive rows a reach — or overlapping reaches — join are a run,
 * drawn as one grid of 12 columns and lines.
 *
 * @remarks
 * In a run each row's cells are laid out left to right on the row's first
 * line, each at the first free stretch at or after the cell before it that
 * holds its span, where the cells reaching into the row hold theirs; failing
 * that on a continuation line, which a cell reaching past it covers too; and
 * a cell wider than every free stretch of a line is drawn at the widest — its
 * span kept. A row is as tall as its tallest cell on each line (L2): a cell
 * that reaches takes no part, and runs from its line to the last line of the
 * row it reaches. A row whose cells all reach further has no line of its own:
 * they are laid out first on the next row's.
 *
 * @param cells - Every cell, in order
 * @returns The runs; {@link NO_RUNS} where nothing reaches
 */
export function layoutRows(cells: readonly SnapGridReachCell[]): SnapGridLayout {
    if (cells.every((cell) => cell.through === undefined)) return NO_RUNS;
    const reach = reachOf(cells);
    const index = rowIndexOf(cells);
    const rows: SnapGridReachCell[][] = Array.from({ length: index.size }, () => []);
    for (const cell of cells) rows[index.get(cell.row)!]!.push(cell);
    // A row is joined to the one above it where a reach holds both.
    const joined = rows.map(() => false);
    for (const cell of cells) {
        for (let r = index.get(cell.row)! + 1; r <= reach.get(cell.key)!; r++) joined[r] = true;
    }
    const runs: SnapGridRun[] = [];
    const runOf: (number | undefined)[] = rows.map(() => undefined);
    for (let first = 0; first < rows.length;) {
        let last = first;
        while (last + 1 < rows.length && joined[last + 1]) last++;
        if (last > first) {
            for (let r = first; r <= last; r++) runOf[r] = runs.length;
            runs.push(layoutRun(rows, first, last, index, reach));
        }
        first = last + 1;
    }
    return runs.length === 0 ? NO_RUNS : { runs, runOf };
}

/** One run's lines and places: rows `first` to `last`, joined. */
function layoutRun(
    rows: readonly (readonly SnapGridReachCell[])[], first: number, last: number,
    index: ReadonlyMap<string, number>, reach: ReadonlyMap<string, number>,
): SnapGridRun {
    // What is drawn: each cell's line and columns, and the row it reaches through.
    const drawn: { key: string; line: number; column: number; columns: number; through: number; reaches: boolean; first: boolean }[] = [];
    const runRows: SnapGridRunRow[] = [];
    const keys = [...index.keys()];
    let lines = 0;
    let carried: SnapGridReachCell[] = [];
    for (let r = first; r <= last; r++) {
        const own = rows[r]!;
        if (r < last && own.every((cell) => reach.get(cell.key)! > r)) {
            carried = [...carried, ...own];
            runRows.push({ index: r, key: keys[r]!, line: lines + 1, lines: 0 });
            continue;
        }
        const placing = [...carried, ...own];
        carried = [];
        const top = lines + 1;
        // Whether a column of a line of this row is held: by a cell on that line, or one above that reaches this row.
        const taken = (line: number, column: number): boolean => drawn.some((d) =>
            column >= d.column && column < d.column + d.columns && (d.line === line || (d.reaches && d.line < line && d.through >= r)));
        const stretch = (line: number, from: number, span: number): number | undefined => {
            let free = 0;
            for (let column = from; column <= SNAP_GRID_COLUMNS; column++) {
                free = taken(line, column) ? 0 : free + 1;
                if (free === span) return column - span + 1;
            }
            return undefined;
        };
        const widest = (line: number, from: number): { column: number; columns: number } => {
            let best = { column: from, columns: 0 };
            let free = 0;
            for (let column = from; column <= SNAP_GRID_COLUMNS; column++) {
                free = taken(line, column) ? 0 : free + 1;
                if (free > best.columns) best = { column: column - free + 1, columns: free };
            }
            return best;
        };
        let line = top;
        let cursor = 1;
        let fresh = true;
        let prevRow: number | undefined;
        for (const cell of placing) {
            const ownRow = index.get(cell.row)!;
            const through = reach.get(cell.key)!;
            const reaches = through > ownRow;
            if (prevRow !== undefined && ownRow !== prevRow && fresh) cursor = 1;
            prevRow = ownRow;
            const span = spanHeld(cell.span);
            let column = stretch(line, cursor, span);
            if (column === undefined && !fresh) {
                line += 1;
                cursor = 1;
                fresh = true;
                column = stretch(line, cursor, span);
            } else if (column === undefined && fresh && cursor > 1) {
                column = stretch(line, 1, span);
            }
            let columns = span;
            if (column === undefined) {
                const room = widest(line, fresh ? 1 : cursor);
                column = room.column;
                columns = Math.max(1, Math.min(span, room.columns));
            }
            drawn.push({ key: cell.key, line, column, columns, through, reaches, first: cell.key === rows[ownRow]![0]!.key });
            cursor = column + columns;
            if (!reaches) fresh = false;
        }
        lines = line;
        runRows.push({ index: r, key: keys[r]!, line: top, lines: line - top + 1 });
    }
    // A row with no line of its own shares the next row's first line.
    const lastLine = (r: number): number => {
        const row = runRows[r - first]!;
        return row.line + Math.max(row.lines, 1) - 1;
    };
    const places = new Map<string, SnapGridPlace>();
    for (const d of drawn) {
        places.set(d.key, {
            column: d.column, columns: d.columns, line: d.line,
            lines: d.reaches ? Math.max(1, lastLine(d.through) - d.line + 1) : 1,
            reaches: d.reaches, first: d.first,
        });
    }
    return { rows: runRows, lines, places };
}

/**
 * The last row a tile may reach (#1868), for the row asked: no further than
 * every row from its own to it keeps room for its own tiles — the tiles
 * reaching into a row and its own reaching past it holding at most
 * {@link REACH_ROOM} of its columns — so a reach a gesture takes is drawn as
 * it is asked, and never cuts another's.
 *
 * @param tiles - Every tile, in order
 * @param key - The tile's key
 * @param asked - The index of the last row asked for; at or before its own row, none
 * @returns The index of the last row it reaches — its own row's for none, `-1` for a tile the canvas does not hold
 */
export function heldReach(tiles: readonly SnapGridTile[], key: string, asked: number): number {
    const tile = tiles.find((t) => t.key === key);
    if (tile === undefined) return -1;
    const others = tiles.map((t) => (t.key === key ? { ...t, through: undefined } : t));
    const index = rowIndexOf(others);
    const reach = reachOf(others);
    const own = index.get(tile.row)!;
    const last = Math.min(asked, index.size - 1);
    let held = own;
    for (let r = own; r <= last; r++) {
        if (reachingSpans(others, r, index, reach) + spanHeld(tile.span) > REACH_ROOM) break;
        if (r > own) held = r;
    }
    return held;
}

/**
 * The last row a bottom-edge drag may start reaching into (#1868): like
 * {@link heldReach}, and each row it enters also has enough free columns beside
 * its own tiles for the dragged tile (`own + reaching + span <= 12`). That way
 * dragging a tile's bottom handle down to resize its height never hijacks the
 * drag to squash a full row below it into a narrow column; explicit reach edits
 * (`{`/`}`, Inspector Rows stepper, or dragging an already-reaching tile) use
 * {@link heldReach}.
 *
 * @param tiles - Every tile, in order
 * @param key - The tile's key
 * @param asked - The index of the last row asked for
 * @returns The index of the last row it may drag-reach — its own row's when none fits
 */
export function dragReach(tiles: readonly SnapGridTile[], key: string, asked: number): number {
    const held = heldReach(tiles, key, asked);
    const tile = tiles.find((t) => t.key === key);
    if (tile === undefined || held < 0) return held;
    const others = tiles.map((t) => (t.key === key ? { ...t, through: undefined } : t));
    const index = rowIndexOf(others);
    const reach = reachOf(others);
    const own = index.get(tile.row)!;
    const span = spanHeld(tile.span);
    let fit = own;
    for (let r = own + 1; r <= held; r++) {
        const used = others.filter((t) => holds(t, r, index, reach)).reduce((sum, t) => sum + spanHeld(t.span), 0);
        if (used + span > SNAP_GRID_COLUMNS) break;
        fit = r;
    }
    return fit;
}

/**
 * The reaches a gesture keeps (#1868): a tile whose last row the gesture
 * took — every tile of it moved away or removed — reaches the last row of its
 * run that is left after its own; none left, its own row alone.
 *
 * @param before - Every tile before the gesture, in order
 * @param after - Every tile as the gesture leaves them: its identity, its row and the last row it reaches, in their new order
 * @returns The reaches that change, by the tile's identity: the key of the last row it now reaches, or `null` for its own row alone
 */
export function keptReach(
    before: readonly SnapGridTile[],
    after: readonly { readonly id: string; readonly row: string; readonly through: string | undefined }[],
): Map<string, string | null> {
    const kept = new Map<string, string | null>();
    if (after.every((t) => t.through === undefined)) return kept;
    const rowsBefore = [...rowIndexOf(before).keys()];
    const indexAfter = new Map<string, number>();
    for (const t of after) if (!indexAfter.has(t.row)) indexAfter.set(t.row, indexAfter.size);
    const reachBefore = reachOf(before);
    for (const t of after) {
        if (t.through === undefined || indexAfter.has(t.through)) continue;
        const was = before.find((b) => b.id === t.id);
        if (was === undefined) continue;
        const from = rowsBefore.indexOf(was.row);
        const to = reachBefore.get(was.key) ?? from;
        // It reached no row before: nothing of its is the gesture's to keep.
        if (to <= from) continue;
        const own = indexAfter.get(t.row)!;
        let left: string | null = null;
        for (let r = to; r > from && left === null; r--) {
            const at = indexAfter.get(rowsBefore[r]!);
            if (at !== undefined && at > own) left = rowsBefore[r]!;
        }
        kept.set(t.id, left);
    }
    return kept;
}

/**
 * The row a bottom-edge drag reaches (#1868): while the pointer is more than
 * `past` px below the bottom of the tile's own row, the row after it whose
 * bottom is nearest the pointer; until then none — the drag sets the tile's
 * height there (L9).
 *
 * @param bottoms - Each row's bottom, in client px, by its index; `undefined` for a row with no line of its own
 * @param own - The tile's row's index
 * @param y - The pointer's y, in client px
 * @param past - How far past its row's bottom the pointer goes before the drag reaches, in client px
 * @returns The index of the row it reaches, or `undefined` while it reaches none
 */
export function reachAt(bottoms: readonly (number | undefined)[], own: number, y: number, past: number): number | undefined {
    const ownBottom = bottoms[own];
    if (ownBottom !== undefined) {
        if (y <= ownBottom + past) return undefined;
    } else {
        const nextBottom = bottoms.slice(own + 1).find((bottom) => bottom !== undefined);
        if (nextBottom === undefined || y <= nextBottom - past) return undefined;
    }
    let best: { r: number; distance: number } | undefined;
    for (let r = own + 1; r < bottoms.length; r++) {
        const bottom = bottoms[r];
        if (bottom === undefined) continue;
        const distance = Math.abs(bottom - y);
        if (best === undefined || distance < best.distance) best = { r, distance };
    }
    return best?.r;
}
