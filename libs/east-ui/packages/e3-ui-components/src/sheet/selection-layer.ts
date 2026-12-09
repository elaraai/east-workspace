/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a row draws of a grid's selection and of the fill handle's drag (east-workspace#1915, B2), one rule under the
 * Sheet's rows and the Record's: pure, the selection and the columns in, a row's pieces out. `SelectionLayer` draws
 * them, in the theme's `gridSelection` recipe.
 *
 * A grid's rows are each a stacking context of their own, a later one painted over an earlier, so no one element can
 * draw over several: each row draws its share of every box — the range's outline over the rows it spans, the drag's
 * dashed extent over the rows it will fill — holding only the sides of the box that fall in it, so the shares read as
 * one box. The handle stands on the corner of what it ends: the range's bottom right (or the ring's cell's, with no
 * range), or while the handle is dragged the extent's — its top right while the drag goes up. A square on a bottom
 * corner reaches past its row onto the row under it, which paints over it: that row draws the part again, cut to itself
 * (`handleSpill`) — apart from its own share, so the handle's moves never draw a row again for it (#858), and under the
 * columns that row holds at the grid's ends, as everything of it that scrolls passes under them. A row a drag will fill
 * shows each target cell's coming value. The extent's sides are each one dashed line the extent's whole length, which
 * each of its rows shows its own part of: `extentRows` says where each of them stands down it, by the heights the grid's
 * frame gives what the body holds.
 *
 * Columns held at the grid's ends stick as it scrolls sideways (east-workspace#1915, B1), and a box over them sticks
 * with them: a box's share is split where the columns it spans part — those held at the start, those that scroll,
 * those held at the end — each piece standing with its own, and only the first holding the box's start side, only the
 * last its end.
 *
 * Each item of the body owns the rule under it: what lies on that rule is the item's to draw, so it passes under the
 * item's own sticky parts as the grid scrolls sideways, and under nothing of another's. Where the look draws the outline
 * on the gridlines — the Sheet's — a box's top side lies on the rule over its first row, which is the item over that
 * row's: that item draws it, a lid on its own rule (`selectionLids`) — the header, over the body's first row. A square
 * on a top corner, while a drag goes up, reaches past its row's top onto the item over it in either look, and that item
 * draws that part of it, as the item under a bottom corner draws the part that spills onto it. And a piece over the first
 * column that scrolls, holding its box's start side, says so (`first`): that side lies on the rule of what sticks before
 * it — the lead's track, or the last column held at the start — which such a look draws it over while nothing has
 * scrolled under that side.
 *
 * @packageDocumentation
 */

import type { SheetHeldLayout } from "./held.js";

/** A selection's rectangle: its first and last rows, in row space, and its first and last columns, among those drawn — inclusive. */
export interface SelectionRect {
    r0: number;
    r1: number;
    c0: number;
    c1: number;
}

/** The rows a drag of the handle will fill, in row space, inclusive: below the selection, or above it (`up`). */
export interface SelectionExtent {
    t0: number;
    t1: number;
    up: boolean;
}

/** What a grid's selection is, as its rows draw it. */
export interface SelectionGeometry {
    /** The selection's rectangle: the ring's cell alone where there is no range. */
    rect: SelectionRect;
    /** Whether it is a range of more than one cell, which the layer outlines: one cell is ringed by its own look. */
    range: boolean;
    /** The rows a drag of the handle will fill, while it is dragged past the selection. */
    extent: SelectionExtent | undefined;
    /** Whether the handle is drawn: a grid that takes edits, no editor open, not a phone's. */
    handle: boolean;
}

/** The columns a grid draws, as its rows lay them out. */
export interface SelectionColumns {
    /** How many columns it draws. */
    count: number;
    /** Whether a lead track stands before them — the Sheet's gutter, the Record's select column: column `c` is track `c + 2`, else `c + 1`. */
    lead: boolean;
    /** Where it holds columns at its ends; `undefined` while it holds none. */
    held: SheetHeldLayout | undefined;
}

/** What a piece draws: a share of the range's outline, of the drag's extent, or nothing — a place for the handle. */
export type SelectionPieceKind = "box" | "extent" | "anchor";

/** The columns a piece stands over: held at the grid's start, scrolling, or held at its end. */
export type SelectionPlane = "start" | "scroll" | "end";

/**
 * Where a piece carries the handle: on its bottom right, its top right, the part of the square on the row above's bottom
 * right that spills onto it, or — on its own rule — the part of the square on the row under's top right that reaches
 * over it.
 */
export type SelectionHandle = "down" | "up" | "spill" | "over";

/** A piece of a row's share of the selection: a grid item over some of the row's cells. */
export interface SelectionPiece {
    kind: SelectionPieceKind;
    /** Its first column, among those drawn. */
    a: number;
    /** Its last column, among those drawn. */
    b: number;
    /**
     * Whether it holds its box's top side: the box's first row's — or, where the look draws on the gridlines, the lid on
     * the rule over that row, which the item over it draws ({@link selectionLids}).
     */
    top: boolean;
    /** Whether it holds its box's bottom side: the box's last row. */
    bottom: boolean;
    /** Whether it holds its box's start side: it stands over the box's first column. */
    start: boolean;
    /** Whether it holds its box's end side: it stands over the box's last column. */
    end: boolean;
    /** The columns it stands over. */
    plane: SelectionPlane;
    /** Where it sticks, px from its plane's side of the grid — its first column's place at the start, its last's at the end; `0` while it scrolls. */
    stick: number;
    /**
     * Whether it stands over the first column that scrolls, holding its box's start side, in a grid that holds no column
     * at its end: that side lies on the rule of what sticks before it — the lead's track, or the last column held at the
     * start — which a look drawing on the gridlines draws it over while nothing has scrolled under that side. Where
     * columns are held at the end, what scrolls may stand under them from the first, and no piece over it is so raised.
     */
    first: boolean;
    /** Whether it is a lid: drawn on the rule under the item that draws it, which is the rule over the box's first row. */
    lid: boolean;
    /** The handle it carries, if any. */
    handle: SelectionHandle | undefined;
}

/** A cell a drag will fill, which shows its coming value: its column and where it stands. */
export interface PreviewPlace {
    /** Its column, among those drawn. */
    c: number;
    /** The columns it stands over: its own column's plane. */
    plane: SelectionPlane;
    /** Where it sticks, px from its plane's side; `0` while it scrolls. */
    stick: number;
}

/** A row's share of the selection: its pieces, in the order they paint, and the cells whose coming value it shows. */
export interface RowSelectionParts {
    pieces: readonly SelectionPiece[];
    /** The row's cells a drag will fill, in column order: each shows its coming value, under the pieces. */
    previews: readonly PreviewPlace[];
}

/** Where the drag's extent stands down the rows, px (see {@link extentRows}). */
export interface ExtentRows {
    /** Each of its rows' tops below its first row's top, in row order: the first's 0. */
    tops: readonly number[];
    /** How far its rows reach: from its first row's top to its last row's foot. */
    reach: number;
}

/** Where a row stands in the drag's extent, px: what its share of the extent's sides is placed by. */
export interface ExtentPlace {
    /** The row's top below the extent's first row's top. */
    from: number;
    /** How far the extent's rows reach: from its first row's top to its last row's foot. */
    reach: number;
}

/** One span of a box's columns, standing over one plane. */
interface PlaneSpan {
    a: number;
    b: number;
    plane: SelectionPlane;
    stick: number;
    start: boolean;
    end: boolean;
    /** Whether it begins at the first column that scrolls, holding the run's start side ({@link SelectionPiece.first}). */
    first: boolean;
}

/**
 * The spans a run of columns parts into where the grid holds columns at its ends: those held at the start, those that
 * scroll, those held at the end — each its own, in order, the first holding the run's start side and the last its end.
 *
 * @param a - The run's first column, among those drawn
 * @param b - Its last
 * @param columns - The columns the grid draws
 * @returns The spans, one at least
 */
export function planeSpans(a: number, b: number, columns: SelectionColumns): PlaneSpan[] {
    const held = columns.held;
    if (held === undefined || (held.start === 0 && held.end === 0)) return [{ a, b, plane: "scroll", stick: 0, start: true, end: true, first: a === 0 }];
    const firstAtEnd = columns.count - held.end;
    const out: PlaneSpan[] = [];
    if (a < held.start) {
        const last = Math.min(b, held.start - 1);
        out.push({ a, b: last, plane: "start", stick: held.offsets[a] ?? 0, start: true, end: last === b, first: false });
    }
    const from = Math.max(a, held.start);
    const to = Math.min(b, firstAtEnd - 1);
    if (from <= to) {
        out.push({ a: from, b: to, plane: "scroll", stick: 0, start: from === a, end: to === b, first: from === a && from === held.start && held.end === 0 });
    }
    if (b >= firstAtEnd) {
        const first = Math.max(a, firstAtEnd);
        out.push({ a: first, b, plane: "end", stick: held.offsets[b] ?? 0, start: first === a, end: true, first: false });
    }
    return out;
}

/** The row the handle stands on, and on which corner of it — `undefined` where none is drawn. */
function handleAt(g: SelectionGeometry): { r: number; up: boolean } | undefined {
    if (!g.handle) return undefined;
    if (g.extent !== undefined) return g.extent.up ? { r: g.extent.t0, up: true } : { r: g.extent.t1, up: false };
    return { r: g.rect.r1, up: false };
}

/**
 * Whether a row is in a box: between its first row and its last.
 *
 * @param r - The row
 * @param first - The box's first row
 * @param last - Its last
 */
function within(r: number, first: number, last: number): boolean {
    return r >= first && r <= last;
}

/**
 * What a row draws of the selection (see the module docs): its share of the range's outline, of the drag's extent, the
 * handle where it ends what it ends, and the columns whose coming value it shows. The part of the handle a row above
 * spills onto it is {@link handleSpill}'s.
 *
 * @param g - The selection
 * @param r - The row, in row space
 * @param columns - The columns the grid draws
 * @param fills - Whether a drag fills the row's cells: a band's, which a fill passes over, takes none
 * @param onRules - Whether the look draws the outline on the gridlines, the sheet's: a box's first row then holds no top
 * side, which the item over it draws ({@link selectionLids})
 * @returns The row's share — `undefined` where it draws nothing
 */
export function selectionParts(g: SelectionGeometry, r: number, columns: SelectionColumns, fills: boolean, onRules: boolean): RowSelectionParts | undefined {
    const { rect } = g;
    if (columns.count === 0 || rect.c0 < 0 || rect.c1 >= columns.count) return undefined;
    const pieces: SelectionPiece[] = [];
    const handle = handleAt(g);
    const span = (kind: SelectionPieceKind, top: boolean, bottom: boolean) => {
        for (const s of planeSpans(rect.c0, rect.c1, columns)) {
            pieces.push({
                kind, a: s.a, b: s.b, top: top && !onRules, bottom, start: s.start, end: s.end, plane: s.plane, stick: s.stick,
                first: s.first, lid: false, handle: undefined,
            });
        }
    };
    if (g.range && within(r, rect.r0, rect.r1)) span("box", r === rect.r0, r === rect.r1);
    const extent = g.extent;
    if (extent !== undefined && within(r, extent.t0, extent.t1)) span("extent", r === extent.t0, r === extent.t1);
    if (handle !== undefined && handle.r === r) {
        // The last piece over the last column carries the handle: the extent's while it is dragged, else the outline's.
        const carrier = [...pieces].reverse().find((p) => p.b === rect.c1);
        if (carrier !== undefined) carrier.handle = handle.up ? "up" : "down";
        else {
            // One cell, its ring its own: a place over it carries the handle — the sides it holds place it on the cell's
            // edge, and it draws none of them.
            const [s] = planeSpans(rect.c1, rect.c1, columns);
            pieces.push({
                kind: "anchor", a: rect.c1, b: rect.c1, top: true, bottom: true, start: true, end: true, plane: s!.plane, stick: s!.stick,
                first: false, lid: false, handle: handle.up ? "up" : "down",
            });
        }
    }
    const previews: PreviewPlace[] = [];
    if (extent !== undefined && fills && within(r, extent.t0, extent.t1)) {
        for (const s of planeSpans(rect.c0, rect.c1, columns)) {
            // Each held cell sticks at its own column's place, not its span's.
            for (let c = s.a; c <= s.b; c++) previews.push({ c, plane: s.plane, stick: s.plane === "scroll" ? 0 : columns.held?.offsets[c] ?? 0 });
        }
    }
    return pieces.length === 0 && previews.length === 0 ? undefined : { pieces, previews };
}

/** The part of the handle that reaches past its row onto the row under it, and the row it stands on (see {@link handleSpill}). */
export interface HandleSpill {
    /** The row the handle stands on, in row space: the row directly under it in the body draws the spill. */
    r: number;
    /** What that row draws: a place over the handle's column, holding no side of anything, which carries the spill. */
    piece: SelectionPiece;
}

/**
 * The part of the handle that reaches past its row onto the row under it, which paints over it (see the module docs):
 * drawn again there from its cell's own place, holding no side of anything — a look that lays a side over the gridline
 * beside it would move the place, and the part drawn there a pixel off the square it continues. Nothing spills while
 * the handle stands on a top corner, a drag going up, or where none is drawn.
 *
 * @param g - The selection
 * @param columns - The columns the grid draws
 * @returns The spill, and the row the handle stands on — `undefined` where nothing spills
 */
export function handleSpill(g: SelectionGeometry, columns: SelectionColumns): HandleSpill | undefined {
    const { rect } = g;
    if (columns.count === 0 || rect.c0 < 0 || rect.c1 >= columns.count) return undefined;
    const handle = handleAt(g);
    if (handle === undefined || handle.up) return undefined;
    const [s] = planeSpans(rect.c1, rect.c1, columns);
    return {
        r: handle.r,
        piece: {
            kind: "anchor", a: rect.c1, b: rect.c1, top: false, bottom: false, start: false, end: false, plane: s!.plane, stick: s!.stick,
            first: false, lid: false, handle: "spill",
        },
    };
}

/** What the item over a row draws of the selection on its own rule — the rule over the row — and the row (see {@link selectionLids}). */
export interface SelectionLid {
    /** The row it stands over, in row space: the item directly over it in the body draws it. */
    r: number;
    /** What that item draws, in the order they paint: lids, each holding its box's top side, or the square's top alone. */
    pieces: readonly SelectionPiece[];
}

/**
 * What the items over a box's first row draw of the selection, each on its own rule (see the module docs): where the look
 * draws the outline on the gridlines, the top side of the range's outline over the range's first row, and the top side
 * of the drag's extent over its first; and, in either look, the part of a square on a top corner — a drag going up —
 * that reaches over the row's top onto the item over it, on the extent's lid where there is one. Each is drawn after
 * the item's own pieces: the extent's dashed side over the range's last row's going down, the range's top side over the
 * extent's last row's going up, as the rows met before.
 *
 * @param g - The selection
 * @param columns - The columns the grid draws
 * @param onRules - Whether the look draws the outline on the gridlines, the sheet's
 * @returns Each lid with the row it stands over, one a row at most — none where nothing is drawn over a row
 */
export function selectionLids(g: SelectionGeometry, columns: SelectionColumns, onRules: boolean): SelectionLid[] {
    const { rect } = g;
    if (columns.count === 0 || rect.c0 < 0 || rect.c1 >= columns.count) return [];
    const over = new Map<number, SelectionPiece[]>();
    const lidOver = (r: number): SelectionPiece[] => {
        let pieces = over.get(r);
        if (pieces === undefined) over.set(r, pieces = []);
        return pieces;
    };
    const span = (kind: SelectionPieceKind, r: number) => {
        for (const s of planeSpans(rect.c0, rect.c1, columns)) {
            lidOver(r).push({
                kind, a: s.a, b: s.b, top: true, bottom: false, start: s.start, end: s.end, plane: s.plane, stick: s.stick,
                first: s.first, lid: true, handle: undefined,
            });
        }
    };
    if (onRules && g.range) span("box", rect.r0);
    if (onRules && g.extent !== undefined) span("extent", g.extent.t0);
    const handle = handleAt(g);
    if (handle !== undefined && handle.up) {
        const pieces = lidOver(handle.r);
        // The extent's lid over the last column carries it, where the look draws one; else a place over that column.
        const carrier = [...pieces].reverse().find((p) => p.b === rect.c1);
        if (carrier !== undefined) carrier.handle = "over";
        else {
            const [s] = planeSpans(rect.c1, rect.c1, columns);
            pieces.push({
                kind: "anchor", a: rect.c1, b: rect.c1, top: false, bottom: false, start: false, end: false, plane: s!.plane, stick: s!.stick,
                first: false, lid: true, handle: "over",
            });
        }
    }
    return [...over].map(([r, pieces]) => ({ r, pieces }));
}

/**
 * A piece as one text: what tells two pieces apart.
 *
 * @param p - The piece
 * @returns Its text
 */
function pieceKey(p: SelectionPiece): string {
    const sides = `${p.top ? "t" : ""}${p.bottom ? "b" : ""}${p.start ? "s" : ""}${p.end ? "e" : ""}${p.first ? "f" : ""}${p.lid ? "l" : ""}`;
    return `${p.kind}:${p.a}-${p.b}:${sides}:${p.plane}@${p.stick}:${p.handle ?? ""}`;
}

/**
 * A lid as one text: what tells two lids apart — the same text, the same row and the same pieces.
 *
 * @param lid - The lid
 * @returns Its text
 */
export function selectionLidKey(lid: SelectionLid): string {
    return `${lid.r}|${lid.pieces.map(pieceKey).join("|")}`;
}

/**
 * A row's share as one text: what tells two shares apart — the same text, the same pieces — so a row is drawn again
 * only as its share moves.
 *
 * @param parts - The share
 * @returns Its text
 */
export function selectionPartsKey(parts: RowSelectionParts | undefined): string {
    if (parts === undefined) return "";
    return `${parts.pieces.map(pieceKey).join("|")}#${parts.previews.map((p) => `${p.c}:${p.plane}@${p.stick}`).join(",")}`;
}

/**
 * The handle's spill as one text: what tells two spills apart — the same text, the same row and the same piece.
 *
 * @param spill - The spill
 * @returns Its text — empty where nothing spills
 */
export function handleSpillKey(spill: HandleSpill | undefined): string {
    return spill === undefined ? "" : `${spill.r}|${pieceKey(spill.piece)}`;
}

/**
 * Where the drag's extent stands down the rows (see the module docs): each of its rows' tops below its first row's, and
 * how far its rows reach — what places each row's part of the extent's sides, so they are one line the extent's whole
 * length. Whatever the body holds between two of its rows counts at the height the frame gives it: a line's sub rows, a
 * proposal, a run not read.
 *
 * @param extent - The rows the drag will fill
 * @param bodyIndexOf - Each row's place in the body, by the row
 * @param sizeOf - The height the frame gives each place in the body, px
 * @returns Where its rows stand — `undefined` where the body holds a row of it no longer
 */
export function extentRows(extent: SelectionExtent, bodyIndexOf: readonly number[], sizeOf: (i: number) => number): ExtentRows | undefined {
    let i = bodyIndexOf[extent.t0];
    if (i === undefined) return undefined;
    const tops: number[] = [];
    let at = 0;
    for (let r = extent.t0; r <= extent.t1; r++) {
        const place = bodyIndexOf[r];
        if (place === undefined) return undefined;
        for (; i < place; i++) at += sizeOf(i);
        tops.push(at);
    }
    return { tops, reach: at + sizeOf(i) };
}

/**
 * The track a column stands in, 1-based, as the row's grid counts them: after the lead's, where the grid lays one out.
 *
 * @param c - The column, among those drawn
 * @param lead - Whether a lead track stands before the columns
 * @returns Its track
 */
export function trackOf(c: number, lead: boolean): number {
    return c + (lead ? 2 : 1);
}
