/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * What each row draws of a grid's selection and of the fill handle's drag (east-workspace#1915, `selection-layer.ts`):
 * its share of the range's outline, holding only the sides that fall in it; the handle on the corner of what it ends;
 * the extent over the rows a drag will fill, and each target cell's coming value where the row takes a fill; over
 * columns held at the grid's ends, a piece a side of the plane each stands over, sticking where its columns stick; the
 * part of the handle the row under draws again, apart from that row's share; what the item over a box's first row draws
 * on its own rule — the box's top side where the look draws on the gridlines, and the top of a square on a top corner
 * in either look; which piece stands over the first column that scrolls, holding its box's start side; and where each
 * of the extent's rows stands down it, which places its part of the extent's sides.
 */

import { describe, expect, test } from "vitest";
import {
    extentRows, handleSpill, handleSpillKey, planeSpans, selectionLidKey, selectionLids, selectionParts, selectionPartsKey, trackOf,
    type SelectionColumns, type SelectionGeometry, type SelectionPiece,
} from "./selection-layer.js";

/** Four columns, a lead track before them, none held. */
const FOUR: SelectionColumns = { count: 4, lead: true, held: undefined };

/** Six columns: the first two held at the start (sticking at 40 and 140, the lead before them), the last two at the end (at 90 and 0 from its right edge). */
const HELD_BOTH: SelectionColumns = { count: 6, lead: true, held: { start: 2, end: 2, offsets: [40, 140, 0, 0, 90, 0], startPx: 240, endPx: 180 } };

/** Four columns, the first held at the start (sticking at 40, the lead before it), none at the end. */
const HELD_START: SelectionColumns = { count: 4, lead: true, held: { start: 1, end: 0, offsets: [40, 0, 0, 0], startPx: 100, endPx: 0 } };

/** Four columns, the first held at the start and the last at the end. */
const HELD_ENDS: SelectionColumns = { count: 4, lead: true, held: { start: 1, end: 1, offsets: [40, 0, 0, 0], startPx: 100, endPx: 80 } };

/** A piece, as a test names it: what it is, its columns, the sides it holds, its plane and where it sticks, and its handle. */
const piece = (p: Partial<SelectionPiece> & Pick<SelectionPiece, "kind" | "a" | "b">): SelectionPiece => ({
    top: false, bottom: false, start: true, end: true, plane: "scroll", stick: 0, first: false, lid: false, handle: undefined, ...p,
});

/** The selection over rows `r0`–`r1` and columns `c0`–`c1`: a range where it holds more than one cell, the handle drawn. */
const at = (r0: number, r1: number, c0: number, c1: number, more: Partial<SelectionGeometry> = {}): SelectionGeometry => ({
    rect: { r0, r1, c0, c1 }, range: r1 > r0 || c1 > c0, extent: undefined, handle: true, ...more,
});

/** Each of rows 0–5's share, in the table's look unless `onRules` says the look draws on the gridlines. */
const rows = (g: SelectionGeometry, columns = FOUR, fills: (r: number) => boolean = () => true, onRules = false) =>
    [0, 1, 2, 3, 4, 5].map((r) => selectionParts(g, r, columns, fills(r), onRules));

describe("selectionParts", () => {
    test("one cell: no outline of the layer's — the cell's ring is its own — but the handle on its corner, and nothing on the row under of its own", () => {
        expect(rows(at(2, 2, 1, 1))).toEqual([
            undefined, undefined,
            { pieces: [piece({ kind: "anchor", a: 1, b: 1, top: true, bottom: true, handle: "down" })], previews: [] },
            undefined, undefined, undefined,
        ]);
    });

    test("a range: each row its share of one outline — the top side on its first row, the bottom on its last — the handle on its last row's piece; over the first column, each says so", () => {
        expect(rows(at(1, 3, 0, 2))).toEqual([
            undefined,
            { pieces: [piece({ kind: "box", a: 0, b: 2, top: true, first: true })], previews: [] },
            { pieces: [piece({ kind: "box", a: 0, b: 2, first: true })], previews: [] },
            { pieces: [piece({ kind: "box", a: 0, b: 2, bottom: true, first: true, handle: "down" })], previews: [] },
            undefined, undefined,
        ]);
        // Begun past the first column, no piece stands over it.
        expect(rows(at(1, 1, 1, 2))[1]).toEqual({ pieces: [piece({ kind: "box", a: 1, b: 2, top: true, bottom: true, handle: "down" })], previews: [] });
    });

    test("a look on the gridlines: a box's first row holds no top side — the item over it draws that — and every other side as in the table's look", () => {
        expect(rows(at(1, 3, 0, 2), FOUR, () => true, true)).toEqual([
            undefined,
            { pieces: [piece({ kind: "box", a: 0, b: 2, first: true })], previews: [] },
            { pieces: [piece({ kind: "box", a: 0, b: 2, first: true })], previews: [] },
            { pieces: [piece({ kind: "box", a: 0, b: 2, bottom: true, first: true, handle: "down" })], previews: [] },
            undefined, undefined,
        ]);
        // The extent's first row likewise; one cell's place for the handle keeps its sides, which place it, and draws none.
        const g = at(0, 1, 1, 2, { extent: { t0: 2, t1: 3, up: false } });
        expect(selectionParts(g, 2, FOUR, true, true)?.pieces).toEqual([piece({ kind: "extent", a: 1, b: 2 })]);
        expect(selectionParts(at(2, 2, 1, 1), 2, FOUR, true, true)?.pieces).toEqual([piece({ kind: "anchor", a: 1, b: 1, top: true, bottom: true, handle: "down" })]);
    });

    test("no handle — a grid that takes no edit, or an editor open: a cell draws nothing of the layer's, and a range its outline alone", () => {
        expect(rows(at(2, 2, 1, 1, { handle: false }))).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
        expect(rows(at(1, 2, 0, 1, { handle: false }))).toEqual([
            undefined,
            { pieces: [piece({ kind: "box", a: 0, b: 1, top: true, first: true })], previews: [] },
            { pieces: [piece({ kind: "box", a: 0, b: 1, bottom: true, first: true })], previews: [] },
            undefined, undefined, undefined,
        ]);
    });

    test("dragged down: the extent over the rows it will fill, each of their cells under the selection's columns showing its coming value — none on a band, which takes no fill — and the handle on the extent's corner", () => {
        const g = at(0, 1, 1, 2, { extent: { t0: 2, t1: 4, up: false } });
        const previews = [{ c: 1, plane: "scroll", stick: 0 }, { c: 2, plane: "scroll", stick: 0 }];
        expect(rows(g, FOUR, (r) => r !== 3)).toEqual([
            { pieces: [piece({ kind: "box", a: 1, b: 2, top: true })], previews: [] },
            { pieces: [piece({ kind: "box", a: 1, b: 2, bottom: true })], previews: [] },
            { pieces: [piece({ kind: "extent", a: 1, b: 2, top: true })], previews },
            { pieces: [piece({ kind: "extent", a: 1, b: 2 })], previews: [] },
            { pieces: [piece({ kind: "extent", a: 1, b: 2, bottom: true, handle: "down" })], previews },
            undefined,
        ]);
    });

    test("dragged up: the handle on the extent's top corner; one cell's own ring keeps it no outline", () => {
        expect(rows(at(4, 4, 0, 0, { extent: { t0: 1, t1: 3, up: true } }))).toEqual([
            undefined,
            { pieces: [piece({ kind: "extent", a: 0, b: 0, top: true, first: true, handle: "up" })], previews: [{ c: 0, plane: "scroll", stick: 0 }] },
            { pieces: [piece({ kind: "extent", a: 0, b: 0, first: true })], previews: [{ c: 0, plane: "scroll", stick: 0 }] },
            { pieces: [piece({ kind: "extent", a: 0, b: 0, bottom: true, first: true })], previews: [{ c: 0, plane: "scroll", stick: 0 }] },
            undefined,
            undefined,
        ]);
    });

    test("over columns held at the grid's ends, a share parts where its columns do: a piece over each plane, only the first holding the start side and only the last the end, each sticking where its columns stick — a preview at its own column's place", () => {
        const g = at(0, 0, 0, 5, { extent: { t0: 1, t1: 1, up: false } });
        expect(selectionParts(g, 1, HELD_BOTH, true, false)).toEqual({
            pieces: [
                piece({ kind: "extent", a: 0, b: 1, top: true, bottom: true, end: false, plane: "start", stick: 40 }),
                piece({ kind: "extent", a: 2, b: 3, top: true, bottom: true, start: false, end: false }),
                piece({ kind: "extent", a: 4, b: 5, top: true, bottom: true, start: false, plane: "end", stick: 0, handle: "down" }),
            ],
            previews: [
                { c: 0, plane: "start", stick: 40 },
                { c: 1, plane: "start", stick: 140 },
                { c: 2, plane: "scroll", stick: 0 },
                { c: 3, plane: "scroll", stick: 0 },
                { c: 4, plane: "end", stick: 90 },
                { c: 5, plane: "end", stick: 0 },
            ],
        });
    });

    test("a selection past the columns drawn draws nothing", () => {
        expect(selectionParts(at(0, 0, 4, 4), 0, FOUR, true, false)).toBeUndefined();
        expect(selectionParts(at(0, 0, 0, 0), 0, { count: 0, lead: false, held: undefined }, true, false)).toBeUndefined();
    });
});

describe("planeSpans", () => {
    test("a run parts where the columns held at the ends part from those that scroll, each span sticking at its own first column's place at the start and its last's at the end", () => {
        expect(planeSpans(2, 3, HELD_BOTH)).toEqual([{ a: 2, b: 3, plane: "scroll", stick: 0, start: true, end: true, first: false }]);
        expect(planeSpans(1, 2, HELD_BOTH)).toEqual([
            { a: 1, b: 1, plane: "start", stick: 140, start: true, end: false, first: false },
            { a: 2, b: 2, plane: "scroll", stick: 0, start: false, end: true, first: false },
        ]);
    });

    test("the span over the first column that scrolls, holding the run's start side, is the first — with no column held at the end", () => {
        // None held: the grid's first column is the first that scrolls.
        expect(planeSpans(0, 2, FOUR)).toEqual([{ a: 0, b: 2, plane: "scroll", stick: 0, start: true, end: true, first: true }]);
        expect(planeSpans(1, 2, FOUR)[0]!.first).toBe(false);
        // Held at the start alone: the column after them — a span from it holds the start side; one from a held column does not.
        expect(planeSpans(1, 2, HELD_START)).toEqual([{ a: 1, b: 2, plane: "scroll", stick: 0, start: true, end: true, first: true }]);
        expect(planeSpans(0, 2, HELD_START)).toEqual([
            { a: 0, b: 0, plane: "start", stick: 40, start: true, end: false, first: false },
            { a: 1, b: 2, plane: "scroll", stick: 0, start: false, end: true, first: false },
        ]);
        // Begun past it, no span is: the run's start side lies between two columns that scroll.
        expect(planeSpans(2, 3, HELD_START)).toEqual([{ a: 2, b: 3, plane: "scroll", stick: 0, start: true, end: true, first: false }]);
        // Held at the end too: what scrolls may stand under them from the first, and no span is the first.
        expect(planeSpans(1, 2, HELD_ENDS)).toEqual([
            { a: 1, b: 2, plane: "scroll", stick: 0, start: true, end: true, first: false },
        ]);
    });
});

describe("handleSpill", () => {
    /** The part of the square the row under draws: a place over its column, holding no side, from where its column stands. */
    const spillOver = (c: number, more: Partial<SelectionPiece> = {}) => piece({ kind: "anchor", a: c, b: c, start: false, end: false, handle: "spill", ...more });

    test("the handle on a bottom corner spills onto the row under the one it stands on — one cell's, a range's last row's, a drag's last row's — from its column's own place", () => {
        expect(handleSpill(at(2, 2, 1, 1), FOUR)).toEqual({ r: 2, piece: spillOver(1) });
        expect(handleSpill(at(1, 3, 0, 2), FOUR)).toEqual({ r: 3, piece: spillOver(2) });
        expect(handleSpill(at(0, 1, 1, 2, { extent: { t0: 2, t1: 4, up: false } }), FOUR)).toEqual({ r: 4, piece: spillOver(2) });
    });

    test("nothing spills from a top corner, a drag going up, nor where no handle is drawn", () => {
        expect(handleSpill(at(4, 4, 0, 0, { extent: { t0: 1, t1: 3, up: true } }), FOUR)).toBeUndefined();
        expect(handleSpill(at(2, 2, 1, 1, { handle: false }), FOUR)).toBeUndefined();
        expect(handleSpill(at(1, 2, 0, 1, { handle: false }), FOUR)).toBeUndefined();
    });

    test("over a column held at an end the spill sticks where its column sticks, as the square does; over one that scrolls, it scrolls", () => {
        expect(handleSpill(at(0, 0, 0, 1), HELD_BOTH)).toEqual({ r: 0, piece: spillOver(1, { plane: "start", stick: 140 }) });
        expect(handleSpill(at(0, 0, 2, 3), HELD_BOTH)).toEqual({ r: 0, piece: spillOver(3) });
        expect(handleSpill(at(0, 0, 3, 4), HELD_BOTH)).toEqual({ r: 0, piece: spillOver(4, { plane: "end", stick: 90 }) });
    });

    test("a selection past the columns drawn spills nothing", () => {
        expect(handleSpill(at(0, 0, 4, 4), FOUR)).toBeUndefined();
        expect(handleSpill(at(0, 0, 0, 0), { count: 0, lead: false, held: undefined })).toBeUndefined();
    });
});

describe("selectionLids", () => {
    /** A lid: drawn on the rule over the box's first row, holding its top side. */
    const lid = (p: Partial<SelectionPiece> & Pick<SelectionPiece, "kind" | "a" | "b">) => piece({ top: true, lid: true, ...p });

    test("on the gridlines, the range's top side is the item over its first row's to draw, on its own rule; in the table's look, none — the top side is the first row's", () => {
        expect(selectionLids(at(1, 3, 0, 2), FOUR, true)).toEqual([{ r: 1, pieces: [lid({ kind: "box", a: 0, b: 2, first: true })] }]);
        expect(selectionLids(at(1, 3, 0, 2), FOUR, false)).toEqual([]);
        // One cell's ring is its own: nothing over it, the handle on its bottom corner.
        expect(selectionLids(at(2, 2, 1, 1), FOUR, true)).toEqual([]);
    });

    test("dragged down: the range's top over its first row, and the extent's dashed top over the extent's first — the range's last row draws it over its own bottom side", () => {
        expect(selectionLids(at(0, 1, 1, 2, { extent: { t0: 2, t1: 4, up: false } }), FOUR, true)).toEqual([
            { r: 0, pieces: [lid({ kind: "box", a: 1, b: 2 })] },
            { r: 2, pieces: [lid({ kind: "extent", a: 1, b: 2 })] },
        ]);
    });

    test("dragged up: the extent's top over its first row carries the top of the square on its corner; the range's top, over the extent's last row, its own", () => {
        expect(selectionLids(at(4, 4, 0, 0, { extent: { t0: 1, t1: 3, up: true } }), FOUR, true)).toEqual([
            { r: 1, pieces: [lid({ kind: "extent", a: 0, b: 0, first: true, handle: "over" })] },
        ]);
        expect(selectionLids(at(3, 4, 0, 1, { extent: { t0: 1, t1: 2, up: true } }), FOUR, true)).toEqual([
            { r: 3, pieces: [lid({ kind: "box", a: 0, b: 1, first: true })] },
            { r: 1, pieces: [lid({ kind: "extent", a: 0, b: 1, first: true, handle: "over" })] },
        ]);
    });

    test("in the table's look, a drag going up still lays the top of its square over the item over the extent's first row — a place over the last column, holding no side", () => {
        expect(selectionLids(at(3, 4, 0, 1, { extent: { t0: 1, t1: 2, up: true } }), FOUR, false)).toEqual([
            { r: 1, pieces: [piece({ kind: "anchor", a: 1, b: 1, start: false, end: false, lid: true, handle: "over" })] },
        ]);
        // No handle drawn, nothing over it.
        expect(selectionLids(at(3, 4, 0, 1, { handle: false }), FOUR, false)).toEqual([]);
    });

    test("over columns held at the grid's ends, a lid parts where its columns do, each piece sticking where its columns stick", () => {
        expect(selectionLids(at(1, 2, 0, 5), HELD_BOTH, true)).toEqual([{
            r: 1,
            pieces: [
                lid({ kind: "box", a: 0, b: 1, end: false, plane: "start", stick: 40 }),
                lid({ kind: "box", a: 2, b: 3, start: false, end: false }),
                lid({ kind: "box", a: 4, b: 5, start: false, plane: "end", stick: 0 }),
            ],
        }]);
        // The first column that scrolls, past one held at the start, holding the start side.
        expect(selectionLids(at(1, 2, 1, 2), HELD_START, true)).toEqual([{ r: 1, pieces: [lid({ kind: "box", a: 1, b: 2, first: true })] }]);
    });

    test("a selection past the columns drawn lays nothing", () => {
        expect(selectionLids(at(0, 1, 4, 4), FOUR, true)).toEqual([]);
        expect(selectionLids(at(0, 1, 0, 0), { count: 0, lead: false, held: undefined }, true)).toEqual([]);
    });
});

describe("handleSpillKey", () => {
    test("the same spill, the same text; another — its row, its column, its plane — another; none, none", () => {
        const one = handleSpill(at(1, 3, 0, 2), FOUR);
        expect(handleSpillKey(one)).toBe(handleSpillKey(handleSpill(at(1, 3, 0, 2), FOUR)));
        // The last two columns held at the end: the spill's column among them.
        const held: SelectionColumns = { count: 4, lead: true, held: { start: 0, end: 2, offsets: [0, 0, 60, 0], startPx: 0, endPx: 120 } };
        const keys = [one, handleSpill(at(1, 4, 0, 2), FOUR), handleSpill(at(1, 3, 0, 1), FOUR), handleSpill(at(1, 3, 0, 2), held)].map(handleSpillKey);
        expect(new Set(keys).size).toBe(keys.length);
        expect(handleSpillKey(undefined)).toBe("");
    });
});

describe("selectionLidKey", () => {
    test("the same lid, the same text; another — its row, its pieces, the handle over it, the first column, a lid's own flag — another", () => {
        const [one] = selectionLids(at(1, 3, 0, 2), FOUR, true);
        expect(selectionLidKey(one!)).toBe(selectionLidKey(selectionLids(at(1, 3, 0, 2), FOUR, true)[0]!));
        const others = [
            selectionLids(at(2, 3, 0, 2), FOUR, true)[0]!,
            selectionLids(at(1, 3, 1, 2), FOUR, true)[0]!,
            selectionLids(at(0, 1, 0, 2, { extent: { t0: 2, t1: 3, up: false } }), FOUR, true)[1]!,
            selectionLids(at(4, 4, 0, 2, { extent: { t0: 1, t1: 3, up: true } }), FOUR, true)[1]!,
            // The same columns as the second's, the first of them the first that scrolls, past a column held at the start.
            selectionLids(at(1, 3, 1, 2), HELD_START, true)[0]!,
            { r: one!.r, pieces: one!.pieces.map((p) => ({ ...p, lid: false })) },
        ];
        const keys = [one!, ...others].map(selectionLidKey);
        expect(new Set(keys).size).toBe(keys.length);
    });
});

describe("selectionPartsKey", () => {
    test("the same share, the same text; another share — a side, a plane, the handle, a preview, the look, the first column — another", () => {
        const one = selectionParts(at(1, 2, 0, 1), 2, FOUR, true, false);
        expect(selectionPartsKey(one)).toBe(selectionPartsKey(selectionParts(at(1, 2, 0, 1), 2, FOUR, true, false)));
        const others = [
            selectionParts(at(1, 2, 0, 1, { handle: false }), 2, FOUR, true, false),
            selectionParts(at(1, 3, 0, 1), 2, FOUR, true, false),
            selectionParts(at(1, 2, 0, 2), 2, FOUR, true, false),
            selectionParts(at(0, 1, 0, 1, { extent: { t0: 2, t1: 2, up: false } }), 2, FOUR, true, false),
            selectionParts(at(0, 1, 0, 1, { extent: { t0: 2, t1: 2, up: false } }), 2, FOUR, false, false),
            // A first row on the gridlines holds no top side.
            selectionParts(at(2, 3, 1, 2), 2, FOUR, true, true),
            selectionParts(at(2, 3, 1, 2), 2, FOUR, true, false),
            // The same columns, over the first that scrolls and not.
            selectionParts(at(1, 2, 1, 2), 2, HELD_START, true, false),
            selectionParts(at(1, 2, 1, 2), 2, HELD_ENDS, true, false),
            undefined,
        ];
        const keys = [one, ...others].map(selectionPartsKey);
        expect(new Set(keys).size).toBe(keys.length);
    });
});

describe("extentRows", () => {
    /** Six rows, each its own place in the body. */
    const flat = [0, 1, 2, 3, 4, 5];

    test("rows of one height: each row's top below the first's, and how far the rows reach from it to the last's foot — the same rows the same way, whichever way the drag went", () => {
        expect(extentRows({ t0: 2, t1: 4, up: false }, flat, () => 36)).toEqual({ tops: [0, 36, 72], reach: 108 });
        expect(extentRows({ t0: 2, t1: 4, up: true }, flat, () => 36)).toEqual({ tops: [0, 36, 72], reach: 108 });
        expect(extentRows({ t0: 3, t1: 3, up: false }, flat, () => 36)).toEqual({ tops: [0], reach: 36 });
    });

    test("whatever the body holds between two of its rows counts at the height the frame gives it — a line's sub rows, a run not read — and a band at its own", () => {
        // The body: a row; a band; two sub rows; a row; a run of rows not read; a row.
        const sizes = [36, 44, 24, 24, 36, 360, 36];
        expect(extentRows({ t0: 1, t1: 3, up: false }, [0, 1, 4, 6], (i) => sizes[i]!)).toEqual({ tops: [0, 92, 488], reach: 524 });
    });

    test("a row of it the body no longer holds: nowhere", () => {
        expect(extentRows({ t0: 4, t1: 7, up: false }, flat, () => 36)).toBeUndefined();
        expect(extentRows({ t0: 7, t1: 8, up: false }, flat, () => 36)).toBeUndefined();
    });
});

describe("trackOf", () => {
    test("a column's track counts the lead's, where the grid lays one out", () => {
        expect([trackOf(0, true), trackOf(3, true), trackOf(0, false), trackOf(3, false)]).toEqual([2, 5, 1, 4]);
    });
});
