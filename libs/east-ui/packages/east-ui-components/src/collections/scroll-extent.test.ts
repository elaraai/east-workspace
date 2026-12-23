/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The scroll arithmetic of rows taller than a browser lays an element out,
 * driven as a browser drives it: an element that scrolls no further than its
 * content, under any gesture, at any height of rows, view and chrome.
 */

import { describe, expect, test } from "vitest";
import { MAX_EXTENT_PX, ScrollExtent } from "./scroll-extent.js";

/** An element holding a header, the rows' box and a footer, scrolled as a browser scrolls it. */
class Element {
    readonly extent = new ScrollExtent();
    top = 0;
    private box: number;

    constructor(private total: number, readonly view: number, private readonly chrome: number, private readonly ratio = 1) {
        this.box = this.extent.resize(total);
    }

    /** How far the element scrolls, and how far the rows do. */
    get reach(): number { return Math.max(0, this.box + this.chrome - this.view); }
    get rowsReach(): number { return this.total + this.chrome - this.view; }

    /** Where the rows are now. */
    get offset(): number { return this.extent.offsetAt(this.top, this.view * this.ratio); }

    private to(top: number): void { this.top = Math.min(this.reach, Math.max(0, top)); }

    /** The user's scroll: the event, and what the frame puts right at once. */
    scroll(top: number): void {
        this.to(top);
        const offset = this.extent.read(this.top, this.view * this.ratio);
        this.put(this.extent.settle(false), offset);
    }

    /** The scroll at rest. */
    rest(): void {
        const offset = this.extent.read(this.top, this.view * this.ratio);
        this.put(this.extent.settle(true), offset);
    }

    /** The frame's own scroll, and its event. */
    place(offset: number): void {
        this.to(this.extent.place(offset, this.view * this.ratio));
        this.scroll(this.top);
    }

    /** The rows' height changed, the element held to what it now reaches. */
    resize(total: number): void {
        this.total = total;
        const offset = this.offset;
        this.box = this.extent.resize(total);
        const top = this.extent.settle(false);
        this.to(top ?? this.top);
        this.scroll(this.top);
        expect(this.offset, "the rows stay, or end where they now do").toBeCloseTo(Math.min(offset, Math.max(0, this.rowsReach)), 6);
    }

    /** Moves the element and the shift together: no row moves, and the event that follows says nothing new. */
    private put(top: number | undefined, offset: number): void {
        if (top !== undefined) {
            this.to(top);
            expect(this.top, "somewhere the element scrolls to").toBeCloseTo(top, 6);
        }
        expect(this.offset, "no row moves").toBeCloseTo(offset, 6);
        expect(this.extent.read(this.top, this.view * this.ratio), "nor with its event").toBeCloseTo(offset, 6);
        expect(this.extent.settle(false)).toBeUndefined();
        this.check();
    }

    /** What holds wherever the scroll is. */
    check(): void {
        const { offset } = this;
        expect(offset).toBeGreaterThanOrEqual(0);
        expect(offset).toBeLessThanOrEqual(this.rowsReach + 1e-6);
        expect(Number.isInteger(this.extent.shift)).toBe(true);
        // Each end of the scroll is that end of the rows
        if (this.top === 0) expect(offset, "the start").toBe(0);
        if (this.top === this.reach) expect(offset, "the end").toBeCloseTo(this.rowsReach, 6);
        // Every row in view is drawn within the box, which a browser lays out whole
        expect(this.box).toBeLessThanOrEqual(MAX_EXTENT_PX);
        expect(offset + this.view - this.chrome - this.extent.shift).toBeLessThanOrEqual(this.box + 1e-6);
    }
}

/** A stream of numbers, the same each run. */
function numbers(seed: number): (below: number) => number {
    let state = seed;
    return (below) => {
        state ^= state << 13; state >>>= 0;
        state ^= state >>> 17;
        state ^= state << 5; state >>>= 0;
        return state % below;
    };
}

/** Rows a little and a lot taller than their box, in views and under chrome of each size. */
const TALL = [MAX_EXTENT_PX + 1, MAX_EXTENT_PX + 32, 33_554_464, 65_600_000, 320_000_000, 3_200_000_000];
const VIEWS = [[200, 0], [608, 33], [1_400, 80], [2_160, 400]] as const;
const EACH = TALL.flatMap((total) => VIEWS.map(([view, chrome]) => [total, view, chrome] as const));

describe("rows their box holds", () => {
    test("are where the element is scrolled to, whatever scrolls it", () => {
        for (const total of [0, 32, 40_000, MAX_EXTENT_PX]) {
            const extent = new ScrollExtent();
            expect(extent.resize(total)).toBe(total);
            for (const top of [0, 10.4, 3_000, total / 2, total, 7]) {
                expect(extent.offsetAt(top, 608)).toBe(top);
                expect(extent.read(top, 608)).toBe(top);
                expect(extent.settle(true)).toBeUndefined();
                expect(extent.place(top, 608)).toBe(top);
                expect([extent.shift, extent.excess]).toEqual([0, 0]);
            }
        }
    });
});

describe.each(EACH)("rows %d px tall in a view of %d under %d of chrome", (total, view, chrome) => {
    test("the scrollbar goes from their start to their end, never back", () => {
        const el = new Element(total, view, chrome);
        let was = -1;
        for (let i = 0; i <= view; i++) {
            el.scroll(el.reach * i / view);
            expect(el.offset).toBeGreaterThan(was);
            was = el.offset;
            // Its thumb where the drag left it
            expect(el.top).toBeCloseTo(el.reach * i / view, 6);
        }
        expect(el.offset).toBeCloseTo(el.rowsReach, 6);
        el.scroll(0);
        expect(el.offset).toBe(0);
    });

    test("any of them is scrolled to, the pixel asked for", () => {
        const el = new Element(total, view, chrome);
        const next = numbers(0x51ed27);
        const asked = [el.rowsReach, 0, el.rowsReach - 1, 1, ...Array.from({ length: 300 }, () => next(2 ** 31) / 2 ** 31 * el.rowsReach)];
        for (const offset of asked) {
            el.place(offset);
            expect(el.offset).toBeCloseTo(offset, 6);
        }
    });

    test("a small step moves them by as much as the element, from anywhere, and a rest moves none and puts the thumb right", () => {
        const el = new Element(total, view, chrome);
        const next = numbers(0x9e3779);
        const page = Math.round(view * 0.9);
        for (let start = 0; start < 12; start++) {
            el.scroll(next(2 ** 31) / 2 ** 31 * el.reach);
            for (let i = 0; i < 200; i++) {
                const by = [100, -100, page, -page, 3.2, 17][next(6)]! * (start % 2 === 0 ? 1 : Math.sign(next(3) - 0.5));
                const from = el.offset;
                el.scroll(el.top + by);
                expect(el.offset).toBeCloseTo(Math.min(el.rowsReach, Math.max(0, from + by)), 6);
                if (next(20) === 0) el.rest();
            }
            // On and on one way, which leaves the thumb behind, and then a rest
            for (let i = 0; i < 120; i++) el.scroll(el.top + (start % 2 === 0 ? page : -page));
            el.rest();
            const thumb = new Element(total, view, chrome);
            thumb.place(el.offset);
            expect(Math.abs(thumb.top - el.top), "within about a pixel of a thousand").toBeLessThanOrEqual(MAX_EXTENT_PX / 1_000 + 1);
        }
    });

    test("turned one way without a rest, they reach the end there", () => {
        for (const way of [1, -1]) {
            const el = new Element(total, view, chrome);
            // Just inside the zone, then out of it by a drag that lands past it
            el.place(way === 1 ? el.rowsReach - 700_000 : 700_000);
            for (let i = 0; i < 1_600 && el.top !== (way === 1 ? el.reach : 0); i++) el.scroll(el.top + way * 500);
            expect(el.offset).toBeCloseTo(way === 1 ? el.rowsReach : 0, 6);
        }
    });

    test("their height moves, and they stay where they were, or end where they now do", () => {
        const el = new Element(total, view, chrome);
        const next = numbers(0x2545f4);
        for (let i = 0; i < 200; i++) {
            if (next(3) === 0) el.scroll(next(2 ** 31) / 2 ** 31 * el.reach);
            else el.scroll(el.top + next(400) - 200);
            // A few rows open, most of them go, or they come back
            el.resize([total + next(40) * 32, view + next(100_000), total, MAX_EXTENT_PX + next(3) - 1][next(4)]!);
            el.check();
        }
    });
});

test("on a screen of three device pixels to one, the least drag of the thumb is still a drag", () => {
    const el = new Element(65_600_000, 900, 0, 3);
    el.scroll(el.reach / 2);
    const from = el.offset;
    // One device pixel of the thumb's track
    const by = el.reach / 900 / 3;
    el.scroll(el.top + by);
    expect(el.offset - from).toBeGreaterThan(2 * by);
});
