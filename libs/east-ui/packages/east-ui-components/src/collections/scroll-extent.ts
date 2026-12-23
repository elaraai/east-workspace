/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The scroll of rows taller than a browser lays an element out.
 *
 * A browser holds an element to a height — Chrome and Safari to 33,554,432 px,
 * Firefox to about 17.9 million — so rows laid out in one box stop being
 * reached there: at 32 px each, past about row 1,048,000 in Chrome. A frame of
 * them ({@link ScrollExtent}) lays them out in a box of {@link MAX_EXTENT_PX}
 * at most, and draws each row a SHIFT above where it stands among the rows:
 * the rows' own offset is what the element has scrolled plus the shift.
 *
 * The shift follows how the element was scrolled:
 *
 * - **A small step holds it** — the wheel, a finger, the keys, a page: the rows
 *   move by exactly as much as the element does, wherever they are.
 * - **A long one takes the scrollbar's place** — its thumb dragged by a pixel
 *   moves the element thousands: the rows go as far among all of them as the
 *   thumb is along its track, so its end is the last row and its start the
 *   first.
 * - **At rest the thumb is put right** — small steps leave it where the
 *   element went, short of where the rows did. Once it would stand about a
 *   pixel off, the element's scroll and the shift are moved by the same
 *   amount, one up and one down, and no row moves on screen.
 *
 * Over a thirty-second of the box at either end the shift is the end's own —
 * none at the start, all of it at the last row — so a scroll up from anywhere
 * near the start ends on the first row, and one down on the last.
 *
 * Rows within {@link MAX_EXTENT_PX} have no shift, and an offset of theirs is
 * the element's own.
 *
 * Pure arithmetic: no React, no page.
 *
 * @packageDocumentation
 */

/**
 * The tallest box a frame lays its rows out in, px: under Firefox's limit on
 * an element, and under 2^24, past which a transform places nothing by the
 * pixel. A paged canvas's own estimate stops well inside it
 * (`window-ledger.ts`), so its rows have no shift.
 */
export const MAX_EXTENT_PX = 16_000_000;

/** An end's zone, where the shift is that end's own, as a share of the box: half a million px, further than a gesture goes without a rest. */
const END_SHARE = 1 / 32;

/** How far the thumb may stand from where the rows are, as a share of the box: about a pixel of a scrollbar's track. */
const ADRIFT_SHARE = 1 / 1_000;

/**
 * Where a frame's rows are, from where its element is scrolled to, and the
 * other way about. It remembers the element's last scroll and the shift that
 * went with it, so it is told of every scroll ({@link ScrollExtent.read}) and
 * every one the frame makes goes through it ({@link ScrollExtent.place}).
 *
 * @example
 * ```ts
 * const extent = new ScrollExtent();
 * extent.resize(count * rowHeight);
 * el.addEventListener("scroll", () => draw(extent.read(el.scrollTop, el.clientHeight * devicePixelRatio)));
 * // Bring a row to the top
 * el.scrollTop = extent.place(index * rowHeight, el.clientHeight * devicePixelRatio);
 * ```
 */
export class ScrollExtent {
    private readonly limit: number;
    /** How much taller the rows are than their box. */
    private over = 0;
    /** What the element was last scrolled to, and the shift then. */
    private top = 0;
    private at = 0;

    /**
     * @param limit - The tallest box, px
     */
    constructor(limit: number = MAX_EXTENT_PX) {
        this.limit = limit;
    }

    /** How much taller the rows are than the box they are laid out in, px: how much further they scroll than the element does. */
    get excess(): number {
        return this.over;
    }

    /** How far above its place among the rows each row is drawn, px. */
    get shift(): number {
        return this.at;
    }

    /**
     * Takes the rows' height, however they come to it: counted again, measured,
     * opened or closed.
     *
     * @param total - The rows' height, px
     * @returns The height of the box they are laid out in, px
     */
    resize(total: number): number {
        this.over = Math.max(0, total - this.limit);
        return total - this.over;
    }

    /**
     * Where the rows are with the element scrolled to `top`, which may be a
     * scroll no event has told of yet.
     *
     * @param top - What the element is scrolled to, px
     * @param view - The view's height, in device pixels
     * @returns The rows' offset, px
     */
    offsetAt(top: number, view: number): number {
        return top + this.shiftAt(top, view);
    }

    /**
     * Takes a scroll of the element: the same `top` again moves nothing.
     *
     * @param top - What the element is scrolled to, px
     * @param view - The view's height, in device pixels
     * @returns The rows' offset, px
     */
    read(top: number, view: number): number {
        this.at = this.shiftAt(top, view);
        this.top = top;
        return top + this.at;
    }

    /**
     * Where to scroll the element for the rows to be at an offset.
     *
     * @param offset - The rows' offset, px
     * @param view - The view's height, in device pixels
     * @returns What to scroll the element to, px, the shift already moved
     */
    place(offset: number, view: number): number {
        if (!this.near(offset - this.at, view)) this.at = this.shiftOf(offset);
        this.top = offset - this.at;
        this.settle(false);
        return this.top;
    }

    /**
     * Puts the shift and the thumb right where they are not: at rest, once the
     * thumb stands off from where the rows are; and at any time, in an end's
     * zone with another shift than the end's, or once the rows no longer reach
     * as far as the shift.
     *
     * @param rest - Whether the scroll is at rest
     * @returns What to scroll the element to, px, for the rows to stay where they are; `undefined` where nothing moves
     */
    settle(rest: boolean): number | undefined {
        const offset = this.top + this.at;
        const own = this.shiftOf(offset);
        if (own === this.at) return undefined;
        const zone = this.limit * END_SHARE;
        const wrong = this.at > this.over || this.top < zone / 2 || this.top > this.limit - zone / 2;
        if (!wrong && !(rest && Math.abs(own - this.at) > this.limit * ADRIFT_SHARE)) return undefined;
        this.at = own;
        this.top = offset - own;
        return this.top;
    }

    /** Whether a scroll to `top` is a small step from the last: less than half what the thumb moves the element by in one device pixel. */
    private near(top: number, view: number): boolean {
        return Math.abs(top - this.top) * 2 * view < this.limit;
    }

    /** The shift with the element scrolled to `top`: as it was after a small step, the thumb's own after a long one. */
    private shiftAt(top: number, view: number): number {
        return this.near(top, view) ? this.at : this.along(top, 0);
    }

    /** The shift the rows' offset has where the thumb stands right. */
    private shiftOf(offset: number): number {
        return this.along(offset, this.over);
    }

    /** The shift at a place along the box, or along the rows, which reach `longer` further between the same two zones. */
    private along(place: number, longer: number): number {
        const zone = this.limit * END_SHARE;
        const share = (place - zone) / (this.limit - 2 * zone + longer);
        return Math.round(this.over * Math.min(1, Math.max(0, share)));
    }
}
