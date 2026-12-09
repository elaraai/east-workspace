/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Columns held at a grid's two ends as the rest scroll sideways between them
 * (east-workspace#1915): which of the holds a host asks are in force at a
 * width, the order the grid then draws its columns in, where each held column
 * sticks, and which of the columns that scroll lie under them. Pure: widths
 * in, places out — it reads only widths a hold does not change, so a hold
 * never flips as it takes force.
 *
 * @packageDocumentation
 */

/** The columns a host asks its grid to hold ({@link SheetHost.held}). */
export interface SheetHeld {
    /** The columns held at the start, by key, in the order their holds are kept as the frame narrows: the first is let go last. */
    start: readonly string[];
    /** The columns held at the end, by key, in the order their holds are kept as the frame narrows: the first is let go last. */
    end: readonly string[];
    /** The least width the columns that scroll keep, px: holds wait — the end's before the start's — until they have it. */
    minScroll: number;
}

/** The holds as a grid has them at its width ({@link holdsInForce}). */
export interface SheetHolds {
    /** The columns held at the start, by key, in the grid's order. */
    start: readonly string[];
    /** The columns held at the end, by key, in the grid's order. */
    end: readonly string[];
    /** The columns asked for that the frame is too narrow to hold, by key, in the grid's order: each waits for a wider frame. */
    waiting: readonly string[];
}

/** No hold in force and none waiting: a grid asked for none, one that fits its frame, and one not laid out yet. */
export const NO_HOLDS: SheetHolds = { start: [], end: [], waiting: [] };

/** A column as the rule reads it: its key and its track's width, px. */
export interface HeldColumn {
    key: string;
    width: number;
}

/** Where a grid's held columns stand ({@link heldLayout}). */
export interface SheetHeldLayout {
    /** How many of the columns drawn, from the first, are held at the start. */
    start: number;
    /** How many of the columns drawn, to the last, are held at the end. */
    end: number;
    /**
     * Where each column sticks, px, by its place among the columns drawn: a column held at the start from the grid's
     * left edge, the lead's track before it; one held at the end from its right edge; `0` for a column that scrolls.
     */
    offsets: readonly number[];
    /** The width the start's held columns cover, px, the lead's track with them. */
    startPx: number;
    /** The width the end's held columns cover, px. */
    endPx: number;
}

/**
 * The holds in force at a width, of those a host asks (east-workspace#1915, B1-21 to B1-24). A grid that fits its frame
 * holds nothing, and so does one not laid out yet. Otherwise the columns that scroll keep `minScroll` of the frame: counted
 * as the frame's width less the lead's track and every hold in force, and while that is less, holds are let go one at a
 * time — the end's first, from the last asked back to the first, then the start's the same way. A hold let go waits: it
 * comes back as soon as the frame holds it again. A key that names no column drawn is neither held nor waiting, and one
 * asked at both ends is held at the start.
 *
 * @param held - The holds the host asks; `undefined`, none
 * @param columns - The columns the grid draws, in its order, each with its track's width
 * @param view - The frame's width, px; `0` while it is not laid out
 * @param lead - The lead track's width, px, which never lets go; `0` with none
 * @returns The holds in force at each side and those waiting, each in the grid's order — {@link NO_HOLDS} itself where none is asked or none can matter
 */
export function holdsInForce(held: SheetHeld | undefined, columns: readonly HeldColumn[], view: number, lead: number): SheetHolds {
    if (held === undefined || view <= 0) return NO_HOLDS;
    const widths = new Map(columns.map((column) => [column.key, column.width]));
    let total = lead;
    for (const column of columns) total += column.width;
    if (total <= view) return NO_HOLDS;
    const start = [...new Set(held.start)].filter((key) => widths.has(key));
    const atStart = new Set(start);
    const end = [...new Set(held.end)].filter((key) => widths.has(key) && !atStart.has(key));
    if (start.length === 0 && end.length === 0) return NO_HOLDS;
    let room = view - lead;
    for (const key of start) room -= widths.get(key)!;
    for (const key of end) room -= widths.get(key)!;
    let s = start.length;
    let e = end.length;
    while (room < held.minScroll && e > 0) room += widths.get(end[--e]!)!;
    while (room < held.minScroll && s > 0) room += widths.get(start[--s]!)!;
    const inStart = new Set(start.slice(0, s));
    const inEnd = new Set(end.slice(0, e));
    const waits = new Set([...start.slice(s), ...end.slice(e)]);
    const among = (keys: ReadonlySet<string>): string[] => columns.filter((column) => keys.has(column.key)).map((column) => column.key);
    return { start: among(inStart), end: among(inEnd), waiting: among(waits) };
}

/**
 * Whether two readings of the holds are the same: the same keys at each side and waiting, in the same order — what a
 * grid keeps one object for while its width moves and its holds do not.
 *
 * @param a - One reading
 * @param b - Another
 * @returns Whether they hold and wait the same
 */
export function sameHolds(a: SheetHolds, b: SheetHolds): boolean {
    const same = (x: readonly string[], y: readonly string[]): boolean => x.length === y.length && x.every((key, i) => key === y[i]);
    return a === b || (same(a.start, b.start) && same(a.end, b.end) && same(a.waiting, b.waiting));
}

/**
 * The columns in the order a grid holding some draws them (B1-2, B1-13): those held at the start, then those that
 * scroll — a hold that waits among them, in its own place — then those held at the end, each run in the grid's order.
 *
 * @typeParam T - A column, as its caller holds it
 * @param columns - The columns, in the grid's order
 * @param keyOf - A column's key
 * @param holds - The holds in force
 * @returns The columns in the order drawn — `columns` itself where no hold is in force
 */
export function heldOrder<T>(columns: readonly T[], keyOf: (column: T) => string, holds: SheetHolds): readonly T[] {
    if (holds.start.length === 0 && holds.end.length === 0) return columns;
    const start = new Set(holds.start);
    const end = new Set(holds.end);
    const first: T[] = [];
    const between: T[] = [];
    const last: T[] = [];
    for (const column of columns) {
        const key = keyOf(column);
        (start.has(key) ? first : end.has(key) ? last : between).push(column);
    }
    return [...first, ...between, ...last];
}

/**
 * Where a grid's held columns stand (B1-3, B1-13): how many at each end of the columns as drawn ({@link heldOrder}), and
 * where each sticks — a start column after the lead's track and the held columns before it, an end column before the held
 * columns after it.
 *
 * @param widths - The tracks' widths, px, of the columns as drawn
 * @param start - How many of them, from the first, are held at the start
 * @param end - How many, to the last, are held at the end
 * @param lead - The lead track's width, px; `0` where none is laid out
 * @returns The layout
 */
export function heldLayout(widths: readonly number[], start: number, end: number, lead: number): SheetHeldLayout {
    const offsets = widths.map(() => 0);
    let startPx = lead;
    for (let i = 0; i < start; i++) {
        offsets[i] = startPx;
        startPx += widths[i]!;
    }
    let endPx = 0;
    for (let i = widths.length - 1; i >= widths.length - end; i--) {
        offsets[i] = endPx;
        endPx += widths[i]!;
    }
    return { start, end, offsets, startPx, endPx };
}

/** Half a pixel: what a scroll offset may be off by on a fractional device pixel ratio. */
const SLACK = 0.5;

/**
 * The columns that scroll lying wholly under the held columns (B1-8), by their place among the columns as drawn: under
 * the start's while that side holds a column, under the end's while that side does. A side that holds none hides none —
 * a column past the frame's edge there is out of view, under nothing.
 *
 * @param widths - The tracks' widths, px, of the columns as drawn
 * @param layout - Where the held columns stand
 * @param lead - The lead track's width, px; `0` where none is laid out
 * @param view - The frame's width, px
 * @param scrollLeft - How far the grid is scrolled sideways, px
 * @returns The places of the columns under the held ones, in order
 */
export function heldUnder(widths: readonly number[], layout: SheetHeldLayout, lead: number, view: number, scrollLeft: number): number[] {
    const under: number[] = [];
    const from = scrollLeft + layout.startPx;
    const to = scrollLeft + view - layout.endPx;
    let x = lead;
    for (let i = 0; i < widths.length; i++) {
        const width = widths[i]!;
        const scrolls = i >= layout.start && i < widths.length - layout.end;
        if (scrolls && ((layout.start > 0 && x + width <= from + SLACK) || (layout.end > 0 && x >= to - SLACK))) under.push(i);
        x += width;
    }
    return under;
}

/**
 * Whether anything is scrolled under each side (B1-4, B1-14): under the start's held columns once the grid has scrolled
 * sideways at all, under the end's until it has scrolled to its far end.
 *
 * @param view - The frame's width, px
 * @param scrollLeft - How far the grid is scrolled sideways, px
 * @param scrollWidth - The width of what scrolls, px
 * @returns Whether a column is under each side
 */
export function scrolledUnder(view: number, scrollLeft: number, scrollWidth: number): { start: boolean; end: boolean } {
    return { start: scrollLeft > SLACK, end: scrollLeft + view < scrollWidth - SLACK };
}

/** A grid's frame as {@link scrolledUnderSides} reads it: its width and its scroll, px. */
export interface ScrollFrame {
    clientWidth: number;
    scrollLeft: number;
    scrollWidth: number;
    scrollTop: number;
}

/**
 * What lies under the sticky sides of the frame a grid scrolls in, as the frame says it (`data-scrolled-under`, east-
 * workspace#1915): `start` once it has scrolled sideways at all — under the lead's track and any column held at the
 * start — `end` until it has scrolled to its far end, under any column held there, and `top` once it has scrolled down
 * at all, under the header. Each is said whether or not anything sticks on that side, held or not: what a sticky part
 * draws over what passes under it, and what a selection on the gridlines gives way to, are read by it.
 *
 * @param frame - The frame
 * @returns The sides something is under, in that order, a space between — empty where it is under none
 */
export function scrolledUnderSides(frame: ScrollFrame): string {
    const sides = scrolledUnder(frame.clientWidth, frame.scrollLeft, frame.scrollWidth);
    return [sides.start ? "start" : "", sides.end ? "end" : "", frame.scrollTop > SLACK ? "top" : ""].filter((side) => side !== "").join(" ");
}
