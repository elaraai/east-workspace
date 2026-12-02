/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Unit tests for the pure brush-gesture geometry (#192): hit-testing the
 * applied window, the slide/resize/draw window math, and the release
 * decision (click-vs-drag, clear-vs-commit-vs-noop).
 */

import { describe, test, expect } from "vitest";
import {
    BRUSH_HANDLE_COARSE_PX, brushBars, brushBucketAt, brushCursor, brushDragWindow, brushEndZones, brushHeld, brushHitTest, brushHorizon, brushKey, brushKeyHeld,
    brushRelease, brushZones, type BrushDrag,
} from "./brush-math.js";

const WIDTH = 400;
const WIN = { lo: 100, hi: 200 };

const drag = (partial: Partial<BrushDrag>): BrushDrag => ({
    mode: "draw", start: 0, current: 0, width: WIDTH, win: undefined, ...partial,
});

describe("brushHitTest — resolves the gesture at pointer-down (#192)", () => {
    test("no applied window: everywhere is a draw", () => {
        expect(brushHitTest(150, undefined, WIDTH)).toBe("draw");
        expect(brushHitTest(0, undefined, WIDTH)).toBe("draw");
    });

    test("inside the window is a move; outside is a draw", () => {
        expect(brushHitTest(150, WIN, WIDTH)).toBe("move");
        expect(brushHitTest(50, WIN, WIDTH)).toBe("draw");
        expect(brushHitTest(300, WIN, WIDTH)).toBe("draw");
    });

    test("edge hot zones win over the interior: 20px, centred on each edge, a press within 10 of it (#1438, #1819)", () => {
        expect(brushHitTest(100, WIN, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(90, WIN, WIDTH)).toBe("resize-lo");   // outside edge
        expect(brushHitTest(110, WIN, WIDTH)).toBe("resize-lo");  // inside edge
        expect(brushHitTest(200, WIN, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(210, WIN, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(190, WIN, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(111, WIN, WIDTH)).toBe("move");
        expect(brushHitTest(89, WIN, WIDTH)).toBe("draw");
    });

    test("a coarse pointer's zones are 24px: a press within 12 of an edge (#1438)", () => {
        expect(brushHitTest(88, WIN, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("resize-lo");
        expect(brushHitTest(112, WIN, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("resize-lo");
        expect(brushHitTest(113, WIN, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("move");
        expect(brushHitTest(212, WIN, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("resize-hi");
        expect(brushHitTest(213, WIN, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("draw");
    });

    test("a window under 40px wide sets each zone outside its edge, and a press inside it moves it (#1438, #1819)", () => {
        const narrow = { lo: 100, hi: 110 };
        expect(brushHitTest(100, narrow, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(80, narrow, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(79, narrow, WIDTH)).toBe("draw");
        expect(brushHitTest(101, narrow, WIDTH)).toBe("move");
        expect(brushHitTest(109, narrow, WIDTH)).toBe("move");
        expect(brushHitTest(110, narrow, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(130, narrow, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(131, narrow, WIDTH)).toBe("draw");
        // A coarse pointer's, under 48px wide, the same with its 24px zones.
        const touch = { lo: 100, hi: 140 };
        expect(brushHitTest(76, touch, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("resize-lo");
        expect(brushHitTest(120, touch, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("move");
        expect(brushHitTest(164, touch, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("resize-hi");
        expect(brushHitTest(165, touch, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("draw");
    });

    test("a narrow window against the track's end sets that edge's zone just inside it, pushing the other edge's along beside it: nothing past the track (#1438, #1440)", () => {
        // 10px wide, 4px from the start: no room for its start's zone outside.
        const start = { lo: 4, hi: 14 };
        expect(brushZones(start, WIDTH)).toEqual({ lo: { from: 4, to: 24, side: "in" }, hi: { from: 24, to: 44, side: "out" } });
        expect(brushHitTest(4, start, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(20, start, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(30, start, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(44, start, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(2, start, WIDTH)).toBe("draw");
        expect(brushHitTest(45, start, WIDTH)).toBe("draw");
        // 10px wide, 4px from the end: its end's zone inside, its start's outside.
        const end = { lo: 386, hi: 396 };
        expect(brushZones(end, WIDTH)).toEqual({ lo: { from: 356, to: 376, side: "out" }, hi: { from: 376, to: 396, side: "in" } });
        expect(brushHitTest(366, end, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(380, end, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(396, end, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(398, end, WIDTH)).toBe("draw");
        // With room on both sides, both outside.
        expect(brushZones({ lo: 100, hi: 110 }, WIDTH)).toEqual({ lo: { from: 80, to: 100, side: "out" }, hi: { from: 110, to: 130, side: "out" } });
    });

    test("a window narrower than a tab at the track's end keeps its two zones side by side, each grabbing its own edge (#1440)", () => {
        // A decade's first week on a 400px track: 1px from the start.
        const first = { lo: 0, hi: 1 };
        expect(brushZones(first, WIDTH)).toEqual({ lo: { from: 0, to: 20, side: "in" }, hi: { from: 20, to: 40, side: "out" } });
        expect(brushHitTest(10, first, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(30, first, WIDTH)).toBe("resize-hi");
        // And its last: 1px at the end.
        const last = { lo: 399, hi: 400 };
        expect(brushZones(last, WIDTH)).toEqual({ lo: { from: 360, to: 380, side: "out" }, hi: { from: 380, to: 400, side: "in" } });
        expect(brushHitTest(370, last, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(390, last, WIDTH)).toBe("resize-hi");
    });

    test("a wider window's edge at an end of the track has its zone just inside it, nothing past the track; an edge with room either side keeps its zone centred (#1680's review)", () => {
        // The whole track: each zone just inside its end.
        const whole = { lo: 0, hi: WIDTH };
        expect(brushEndZones(whole, WIDTH)).toEqual({ lo: { from: 0, to: 20, side: "in" }, hi: { from: 380, to: 400, side: "in" } });
        expect(brushHitTest(0, whole, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(20, whole, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(21, whole, WIDTH)).toBe("move");
        expect(brushHitTest(379, whole, WIDTH)).toBe("move");
        expect(brushHitTest(380, whole, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(400, whole, WIDTH)).toBe("resize-hi");
        // 4px from the start: its zone centred would pass it, so it lies just inside the edge; the end's, with room, centred.
        const near = { lo: 4, hi: 200 };
        expect(brushEndZones(near, WIDTH)).toEqual({ lo: { from: 4, to: 24, side: "in" } });
        expect(brushHitTest(24, near, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(25, near, WIDTH)).toBe("move");
        expect(brushHitTest(190, near, WIDTH)).toBe("resize-hi");
        expect(brushHitTest(210, near, WIDTH)).toBe("resize-hi");
        // 10px from each end: room for each zone centred on its edge.
        const room = { lo: 10, hi: 390 };
        expect(brushEndZones(room, WIDTH)).toEqual({});
        expect(brushHitTest(0, room, WIDTH)).toBe("resize-lo");
        expect(brushHitTest(400, room, WIDTH)).toBe("resize-hi");
        // A coarse pointer's, 24px just inside.
        expect(brushEndZones(whole, WIDTH, BRUSH_HANDLE_COARSE_PX)).toEqual({ lo: { from: 0, to: 24, side: "in" }, hi: { from: 376, to: 400, side: "in" } });
        expect(brushHitTest(24, whole, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("resize-lo");
        expect(brushHitTest(25, whole, WIDTH, BRUSH_HANDLE_COARSE_PX)).toBe("move");
    });
});

describe("brushKey — the window's arrows at the track's end (#1440)", () => {
    test("the window stops at the track's end, its width kept, where the host's step clamps there", () => {
        // A step as the Plan's: a period a press, never past the track.
        const clamped = (f: number, n: number) => Math.max(0, Math.min(1, f + n / 10));
        const right = brushKey("ArrowRight", false, "window", { from: 0.8, to: 0.95 }, clamped);
        expect(right?.kind).toBe("commit");
        if (right?.kind !== "commit") return;
        expect(right.from).toBeCloseTo(0.85);
        expect(right.to).toBe(1);
        const left = brushKey("ArrowLeft", false, "window", { from: 0.05, to: 0.2 }, clamped);
        expect(left?.kind).toBe("commit");
        if (left?.kind !== "commit") return;
        expect(left.from).toBe(0);
        expect(left.to).toBeCloseTo(0.15);
    });
});

describe("brushDragWindow — the in-flight window (#192)", () => {
    test("draw spans start→current in either direction, clamped to the track", () => {
        expect(brushDragWindow(drag({ start: 50, current: 120 }))).toEqual({ lo: 50, hi: 120 });
        expect(brushDragWindow(drag({ start: 120, current: 50 }))).toEqual({ lo: 50, hi: 120 });
        expect(brushDragWindow(drag({ start: 380, current: 500 }))).toEqual({ lo: 380, hi: 400 });
        expect(brushDragWindow(drag({ start: 30, current: -40 }))).toEqual({ lo: 0, hi: 30 });
    });

    test("move slides the window with width exactly preserved", () => {
        const w = brushDragWindow(drag({ mode: "move", win: WIN, start: 150, current: 190 }));
        expect(w).toEqual({ lo: 140, hi: 240 });
        expect(w.hi - w.lo).toBe(WIN.hi - WIN.lo);
    });

    test("move clamps at BOTH domain ends without squashing the width", () => {
        // Push far left: window pins at 0, width preserved.
        expect(brushDragWindow(drag({ mode: "move", win: WIN, start: 150, current: -500 })))
            .toEqual({ lo: 0, hi: 100 });
        // Push far right: window pins at the track end, width preserved.
        expect(brushDragWindow(drag({ mode: "move", win: WIN, start: 150, current: 900 })))
            .toEqual({ lo: 300, hi: 400 });
    });

    test("resize-lo drags only the low bound; crossing the high bound swaps", () => {
        expect(brushDragWindow(drag({ mode: "resize-lo", win: WIN, start: 100, current: 130 })))
            .toEqual({ lo: 130, hi: 200 });
        // Dragged past the other edge: bounds swap, d3 style.
        expect(brushDragWindow(drag({ mode: "resize-lo", win: WIN, start: 100, current: 250 })))
            .toEqual({ lo: 200, hi: 250 });
        // Clamped at the track start.
        expect(brushDragWindow(drag({ mode: "resize-lo", win: WIN, start: 100, current: -50 })))
            .toEqual({ lo: 0, hi: 200 });
    });

    test("resize-hi drags only the high bound; crossing the low bound swaps", () => {
        expect(brushDragWindow(drag({ mode: "resize-hi", win: WIN, start: 200, current: 320 })))
            .toEqual({ lo: 100, hi: 320 });
        expect(brushDragWindow(drag({ mode: "resize-hi", win: WIN, start: 200, current: 40 })))
            .toEqual({ lo: 40, hi: 100 });
        expect(brushDragWindow(drag({ mode: "resize-hi", win: WIN, start: 200, current: 999 })))
            .toEqual({ lo: 100, hi: 400 });
    });
});

describe("brushHeld / brushKeyHeld — the edge a gesture holds in place (#1710)", () => {
    test("a resize holds the edge it does not drag — the other, once dragged past it; a draw the edge it started at; a move neither", () => {
        expect(brushHeld(drag({ mode: "resize-hi", win: WIN, start: 200, current: 320 }))).toBe("lo");
        expect(brushHeld(drag({ mode: "resize-hi", win: WIN, start: 200, current: 40 }))).toBe("hi");
        expect(brushHeld(drag({ mode: "resize-lo", win: WIN, start: 100, current: 130 }))).toBe("hi");
        expect(brushHeld(drag({ mode: "resize-lo", win: WIN, start: 100, current: 250 }))).toBe("lo");
        expect(brushHeld(drag({ start: 50, current: 120 }))).toBe("lo");
        expect(brushHeld(drag({ start: 120, current: 50 }))).toBe("hi");
        expect(brushHeld(drag({ mode: "move", win: WIN, start: 150, current: 190 }))).toBeUndefined();
    });

    test("a key on a handle holds the other handle's edge; on the window, neither", () => {
        expect([brushKeyHeld("lo"), brushKeyHeld("hi"), brushKeyHeld("window")]).toEqual(["hi", "lo", undefined]);
    });
});

describe("brushRelease — click vs drag, clear vs commit vs noop (#192)", () => {
    test("a real draw commits its window", () => {
        expect(brushRelease(drag({ start: 50, current: 120 })))
            .toEqual({ kind: "commit", lo: 50, hi: 120 });
    });

    test("sub-threshold click on empty track clears (the established gesture)", () => {
        expect(brushRelease(drag({ start: 50, current: 53 }))).toEqual({ kind: "clear" });
    });

    test("sub-threshold click on the window or a handle is a noop — never nukes the selection", () => {
        expect(brushRelease(drag({ mode: "move", win: WIN, start: 150, current: 152 })))
            .toEqual({ kind: "noop" });
        expect(brushRelease(drag({ mode: "resize-lo", win: WIN, start: 100, current: 101 })))
            .toEqual({ kind: "noop" });
    });

    test("a slide commits the shifted window with the width preserved", () => {
        expect(brushRelease(drag({ mode: "move", win: WIN, start: 150, current: 210 })))
            .toEqual({ kind: "commit", lo: 160, hi: 260 });
    });

    test("a resize collapsing the window below the threshold clears", () => {
        expect(brushRelease(drag({ mode: "resize-lo", win: WIN, start: 100, current: 198 })))
            .toEqual({ kind: "clear" });
    });

    test("with minWindowPx = 0 (snapped multi-year horizon), narrowing or sliding a thin window commits instead of clearing", () => {
        // Resizing a wide window down to 2px (~4.5 days on a 5-year 800px track) commits.
        expect(brushRelease(drag({ mode: "resize-hi", win: { lo: 100, hi: 260 }, start: 260, current: 102 }), 5, 0))
            .toEqual({ kind: "commit", lo: 100, hi: 102 });
        // Sliding an already-narrow 2px window along the track commits instead of clearing.
        expect(brushRelease(drag({ mode: "move", win: { lo: 100, hi: 102 }, start: 101, current: 201 }), 5, 0))
            .toEqual({ kind: "commit", lo: 200, hi: 202 });
        // Click semantics are unchanged: sub-threshold click on empty track clears; on a handle is noop.
        expect(brushRelease(drag({ start: 50, current: 52 }), 5, 0)).toEqual({ kind: "clear" });
        expect(brushRelease(drag({ mode: "resize-hi", win: WIN, start: 200, current: 201 }), 5, 0)).toEqual({ kind: "noop" });
    });
});

describe("brushHorizon — the track holds the data and every window the brush holds (#1680's review)", () => {
    test("a window wider than the data, past it, or within it: the track spans the data and each window whole", () => {
        // Four days of tasks, days 1 to 5, in a 28-day window from day 0 — and that window stated.
        expect(brushHorizon({ min: 1, end: 5 }, [[0, 28], [0, 28]])).toEqual({ min: 0, end: 28 });
        // A window past the data: the track reaches it, so it draws.
        expect(brushHorizon({ min: 1, end: 5 }, [[33, 61]])).toEqual({ min: 1, end: 61 });
        // A window inside the data moves nothing; no window, the data alone.
        expect(brushHorizon({ min: 1, end: 5 }, [[2, 3]])).toEqual({ min: 1, end: 5 });
        expect(brushHorizon({ min: 1, end: 5 }, [])).toEqual({ min: 1, end: 5 });
    });
});

describe("brushCursor — the track cursor while dragging (#192)", () => {
    test("move shows grabbing; resize shows ew-resize; draw shows crosshair", () => {
        expect(brushCursor("move")).toBe("grabbing");
        expect(brushCursor("resize-lo")).toBe("ew-resize");
        expect(brushCursor("resize-hi")).toBe("ew-resize");
        expect(brushCursor("draw")).toBe("crosshair");
    });
});

/** A period a sixty-fourth of the track: fractions on it are exact. */
const step = (f: number, periods: number): number => f + periods / 64;
const at = (n: number): number => n / 64;

describe("brushKey — what a key does from a focused handle or the window (#1438)", () => {
    const win = { from: at(16), to: at(32) };

    test("Escape clears the range from any of the three; a key it does not take does nothing", () => {
        expect(brushKey("Escape", false, "lo", win, step)).toEqual({ kind: "clear" });
        expect(brushKey("Escape", false, "window", win, step)).toEqual({ kind: "clear" });
        expect(brushKey("a", false, "hi", win, step)).toBeUndefined();
        expect(brushKey("ArrowUp", false, "hi", win, step)).toBeUndefined();
    });

    test("an arrow moves a handle one period, ten under Shift, never past a period from the other, nor off the track", () => {
        expect(brushKey("ArrowRight", false, "lo", win, step)).toEqual({ kind: "commit", from: at(17), to: at(32) });
        expect(brushKey("ArrowLeft", true, "lo", win, step)).toEqual({ kind: "commit", from: at(6), to: at(32) });
        expect(brushKey("ArrowRight", true, "lo", { from: at(28), to: at(32) }, step)).toEqual({ kind: "commit", from: at(31), to: at(32) });
        expect(brushKey("ArrowLeft", true, "lo", { from: at(4), to: at(32) }, step)).toEqual({ kind: "commit", from: 0, to: at(32) });
        expect(brushKey("ArrowLeft", false, "hi", win, step)).toEqual({ kind: "commit", from: at(16), to: at(31) });
        expect(brushKey("ArrowLeft", true, "hi", { from: at(16), to: at(20) }, step)).toEqual({ kind: "commit", from: at(16), to: at(17) });
        expect(brushKey("ArrowRight", true, "hi", { from: at(16), to: at(60) }, step)).toEqual({ kind: "commit", from: at(16), to: 1 });
    });

    test("an arrow on the window moves both edges, its width kept, and stops at the track's ends", () => {
        expect(brushKey("ArrowRight", false, "window", win, step)).toEqual({ kind: "commit", from: at(17), to: at(33) });
        expect(brushKey("ArrowLeft", true, "window", win, step)).toEqual({ kind: "commit", from: at(6), to: at(22) });
        expect(brushKey("ArrowLeft", true, "window", { from: at(4), to: at(20) }, step)).toEqual({ kind: "commit", from: 0, to: at(16) });
        expect(brushKey("ArrowRight", true, "window", { from: at(40), to: at(60) }, step)).toEqual({ kind: "commit", from: at(44), to: 1 });
    });

    test("Home and End take a handle to its end of the track, short of the other by a period, and the window to the track's ends", () => {
        expect(brushKey("Home", false, "lo", win, step)).toEqual({ kind: "commit", from: 0, to: at(32) });
        expect(brushKey("End", false, "lo", win, step)).toEqual({ kind: "commit", from: at(31), to: at(32) });
        expect(brushKey("Home", false, "hi", win, step)).toEqual({ kind: "commit", from: at(16), to: at(17) });
        expect(brushKey("End", false, "hi", win, step)).toEqual({ kind: "commit", from: at(16), to: 1 });
        expect(brushKey("Home", false, "window", win, step)).toEqual({ kind: "commit", from: 0, to: at(16) });
        expect(brushKey("End", false, "window", win, step)).toEqual({ kind: "commit", from: at(48), to: 1 });
    });
});

describe("brushBars — the histogram's bars on whole pixels (#1438)", () => {
    /** `n` equal buckets across the track, their counts given. */
    const equal = (counts: readonly number[]) => counts.map((count, i) => ({ from: i / counts.length, to: (i + 1) / counts.length, count }));

    test("every bar one width, floor(pitch) − gap, at its slot's start; 2px apart from 8px a bucket, else 1px", () => {
        const wide = brushBars(equal([4, 8, 2, 8, 6, 8, 8, 8, 8, 8, 8, 8]), 120, 28);
        expect(wide.map((b) => [b.x, b.width])).toEqual(Array.from({ length: 12 }, (_, i) => [i * 10, 8]));
        const close = brushBars(equal(Array.from({ length: 24 }, () => 1)), 120, 28);
        expect(close.map((b) => [b.x, b.width])).toEqual(Array.from({ length: 24 }, (_, i) => [i * 5, 4]));
    });

    test("a bar's height is linear to the largest bucket, up to the most, a non-zero one at least 2; a zero draws none", () => {
        const bars = brushBars(equal([100, 50, 1, 0, 25]), 100, 28);
        expect(bars.map((b) => [b.index, b.height])).toEqual([[0, 28], [1, 14], [2, 2], [4, 7]]);
    });

    test("bars of unequal slots are one width, the narrowest's, and an end bucket the horizon clips draws inside its slot", () => {
        // Calendar months, 30 to 31 days each across 120px: slots of 9 to 11 whole pixels, every bar 7 wide.
        const year = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        let day = 0;
        const days365 = year.reduce((a, d) => a + d, 0);
        const twelve = year.map((d) => { const b = { from: day / days365, to: (day + d) / days365, count: 1 }; day += d; return b; });
        expect(new Set(brushBars(twelve, 120, 28).map((b) => b.width))).toEqual(new Set([7]));
        // Calendar months: 31, 28 and 31 days across 45px, a February narrower than the others.
        const days = [31, 28, 31];
        const total = days.reduce((a, d) => a + d, 0);
        let from = 0;
        const months = days.map((d) => { const b = { from: from / total, to: (from + d) / total, count: 1 }; from += d; return b; });
        const bars = brushBars(months, 45, 28);
        for (let i = 0; i + 1 < bars.length; i++) expect(bars[i]!.x + bars[i]!.width).toBeLessThanOrEqual(bars[i + 1]!.x - 1);
        // A first bucket the horizon clips to 5px of its slot: its slot less the 2px gap, at the track's start.
        const clipped = brushBars([{ from: 0, to: 0.05, count: 5 }, { from: 0.05, to: 0.55, count: 5 }, { from: 0.55, to: 1, count: 5 }], 100, 28);
        expect(clipped.map((b) => [b.x, b.width])).toEqual([[0, 3], [5, 48], [55, 43]]);
    });

    test("with no bucket between the two ends, an end the horizon clips to a sliver sets no bar's width: the wider end's slot does (#1732)", () => {
        // Four weeks from 5 October on 280px, by the month: October's 27 days, and the 1st of November.
        const month = brushBars([{ from: 0, to: 27 / 28, count: 46 }, { from: 27 / 28, to: 1, count: 0 }], 280, 28);
        expect(month.map((b) => [b.x, b.width])).toEqual([[0, 268]]);
        // Both counted: the sliver's bar keeps inside its own slot.
        const both = brushBars([{ from: 0, to: 27 / 28, count: 46 }, { from: 27 / 28, to: 1, count: 3 }], 280, 28);
        expect(both.map((b) => [b.x, b.width])).toEqual([[0, 268], [270, 8]]);
        // One bucket alone: its slot, less the gap.
        expect(brushBars([{ from: 0, to: 1, count: 16 }], 320, 28).map((b) => [b.x, b.width])).toEqual([[0, 318]]);
    });

    test("buckets with no room for a bar and its gap draw flush, a pixel at least: a long horizon on a narrow track still draws", () => {
        // Six years by the week on a tablet's track, 1.29px a week: with each bar its pitch less a 1px gap, none was drawn.
        const weeks = brushBars(equal(Array.from({ length: 314 }, (_, i) => 1 + (i % 7))), 404, 28);
        expect(weeks).toHaveLength(314);
        expect(new Set(weeks.map((b) => b.width))).toEqual(new Set([1, 2]));
        // Flush: each ends where the next starts, the last at the track's end.
        for (let i = 0; i + 1 < weeks.length; i++) expect(weeks[i]!.x + weeks[i]!.width).toBe(weeks[i + 1]!.x);
        expect(weeks[0]!.x).toBe(0);
        expect(weeks[313]!.x + weeks[313]!.width).toBe(404);
        // Each its own bucket's height, as before.
        expect(weeks.slice(0, 7).map((b) => b.height)).toEqual([4, 8, 12, 16, 20, 24, 28]);
        // Two pixels a bucket still has room for a 1px bar and its gap: drawn apart, as it was.
        const apart = brushBars(equal(Array.from({ length: 50 }, () => 1)), 100, 28);
        expect(apart.map((b) => [b.x, b.width]).slice(0, 3)).toEqual([[0, 1], [2, 1], [4, 1]]);
    });

    test("buckets narrower than a pixel draw one bar a pixel, the tallest of those starting on it, none past the track's end", () => {
        // Half a pixel a bucket: starts at 0, 0.5, 1, 1.5, 2, 2.5, 3 and 3.5px, on the pixels 0, 1, 1, 2, 2, 3, 3 and — past the end — 3.
        const dense = brushBars(equal([1, 4, 2, 2, 8, 3, 0, 0]), 4, 28);
        expect(dense.map((b) => [b.x, b.width, b.count, b.index])).toEqual([[0, 1, 1, 0], [1, 1, 4, 1], [2, 1, 8, 4], [3, 1, 3, 5]]);
        expect(dense.map((b) => b.height)).toEqual([4, 14, 28, 11]);
        // The last bucket alone counting: its bar on the track's last pixel, never past it.
        const end = brushBars(equal([0, 0, 0, 0, 0, 0, 0, 5]), 4, 28);
        expect(end.map((b) => [b.x, b.width])).toEqual([[3, 1]]);
    });

    test("buckets on one pixel draw as the largest count's bar, though their heights round alike", () => {
        // Half a pixel a bucket, the largest 1,000: buckets 1 and 2 share pixel 1, their counts 1 and 3 both 2px tall.
        const tied = brushBars(equal([1000, 1, 3, 0, 0, 0, 0, 0]), 4, 28);
        expect(tied.map((b) => [b.x, b.width, b.height, b.count, b.index])).toEqual([[0, 1, 28, 1000, 0], [1, 1, 2, 3, 2]]);
    });

    test("a last bucket the horizon clips to under half a pixel shares the track's last pixel with the bar reaching it: one bar there, the larger count's", () => {
        /** Buckets between edges in px on a track `track` wide, their counts given. */
        const at = (edges: readonly number[], counts: readonly number[], track: number) =>
            counts.map((count, i) => ({ from: edges[i]! / track, to: edges[i + 1]! / track, count }));
        // On 4px: 0–1.2, 1.2–2.4, 2.4–3.6, and the last 3.6–4, starting past the track's last pixel. The third's bar runs
        // over pixels 2 and 3, the last's pixel too.
        const edges = [0, 1.2, 2.4, 3.6, 4];
        const larger = brushBars(at(edges, [1, 2, 3, 5], 4), 4, 28);
        expect(larger.map((b) => [b.x, b.width, b.count, b.index])).toEqual([[0, 1, 1, 0], [1, 1, 2, 1], [2, 2, 5, 3]]);
        const smaller = brushBars(at(edges, [1, 2, 3, 1], 4), 4, 28);
        expect(smaller.map((b) => [b.x, b.width, b.count, b.index])).toEqual([[0, 1, 1, 0], [1, 1, 2, 1], [2, 2, 3, 2]]);
    });

    test("flush bars stand on whole pixels inside the track, none over another, every bucket counting anything under a bar at least as tall: wherever the horizon clips its ends", () => {
        // Weeks of 1.29px, as six years by the week are on a tablet's track, the first and the last clipped by the horizon.
        for (let track = 380; track <= 420; track += 1) {
            for (const head of [0.15, 0.5, 0.85, 1]) {
                const edges = [0];
                for (let e = head * 1.29; e < track; e += 1.29) edges.push(e);
                edges.push(track);
                const buckets = edges.slice(1).map((to, i) => ({ from: edges[i]! / track, to: to / track, count: (i * 37) % 11 === 0 ? 0 : 1 + ((i * 7) % 13) }));
                const bars = brushBars(buckets, track, 28);
                const where = `a ${track}px track, its first week clipped to ${head}`;
                for (const [i, b] of bars.entries()) {
                    expect(Number.isInteger(b.x) && Number.isInteger(b.width) && b.width >= 1, where).toBe(true);
                    expect(b.x >= 0 && b.x + b.width <= track, where).toBe(true);
                    if (i > 0) expect(bars[i - 1]!.x + bars[i - 1]!.width, where).toBeLessThanOrEqual(b.x);
                }
                buckets.forEach((bucket, i) => {
                    if (bucket.count === 0) return;
                    const pixel = Math.min(Math.round(bucket.from * track), track - 1);
                    const bar = bars.find((b) => pixel >= b.x && pixel < b.x + b.width);
                    expect(bar !== undefined && bar.count >= bucket.count, `${where}: bucket ${i}`).toBe(true);
                });
            }
        }
    });

    test("where every bucket between the ends has room for a bar and its gap, the bars are those the gap path has always drawn", () => {
        /** The gap path stated on its own: every bar the pitch less the gap, at its slot's start, inside its slot. */
        const apart = (buckets: readonly { from: number; to: number; count: number }[], trackPx: number, barMax: number) => {
            const max = buckets.reduce((m, b) => Math.max(m, b.count), 0);
            const slot = (b: { from: number; to: number }) => Math.round(b.to * trackPx) - Math.round(b.from * trackPx);
            const pitch = buckets.length > 2
                ? buckets.slice(1, -1).reduce((least, b) => Math.min(least, slot(b)), Infinity)
                : buckets.reduce((most, b) => Math.max(most, slot(b)), 0);
            const gap = pitch >= 8 ? 2 : 1;
            const width = Math.max(0, pitch - gap);
            return buckets.flatMap((b, index) => {
                const x = Math.round(b.from * trackPx);
                const w = Math.min(width, Math.round(b.to * trackPx) - x - gap);
                return b.count > 0 && w > 0 ? [{ index, x, width: w, height: Math.max(2, Math.round((b.count / max) * barMax)), count: b.count }] : [];
            });
        };
        let compared = 0;
        for (const track of [37, 120, 404, 403, 834, 1100, 1440]) {
            for (const n of [1, 2, 3, 5, 12, 31, 52, 120, 160, 201, 260, 314, 400, 550, 700]) {
                for (const [head, tail] of [[1, 1], [0.3, 1], [1, 0.04], [0.5, 0.5]] as const) {
                    // n buckets, the first and the last clipped by the horizon to a part of one.
                    const unit = 1 / (n - 2 + head + tail || 1);
                    const buckets = Array.from({ length: n }, (_, i) => {
                        const from = i === 0 ? 0 : Math.min(1, (head + i - 1) * unit);
                        const to = i === n - 1 ? 1 : Math.min(1, (head + i) * unit);
                        return { from, to, count: (i * 5) % 7 === 3 ? 0 : 1 + ((i * 11) % 17) };
                    });
                    const want = apart(buckets, track, 28);
                    if (want.length === 0) continue;
                    compared += 1;
                    expect(brushBars(buckets, track, 28), `${n} buckets on ${track}px, clipped ${head} and ${tail}`).toEqual(want);
                }
            }
        }
        expect(compared).toBeGreaterThan(100);
    });

    test("no bars on a track with no width, or with nothing counted", () => {
        expect(brushBars(equal([1, 2]), 0, 28)).toEqual([]);
        expect(brushBars(equal([0, 0]), 100, 28)).toEqual([]);
    });
});

describe("brushBucketAt — the bucket under the pointer (#1438)", () => {
    const buckets = [{ from: 0, to: 0.25, count: 1 }, { from: 0.25, to: 0.75, count: 0 }, { from: 0.75, to: 1, count: 3 }];

    test("the bucket whose slot holds the pointer, its start in it and its end not; none off the track", () => {
        expect(brushBucketAt(0, 200, buckets)).toBe(0);
        expect(brushBucketAt(49, 200, buckets)).toBe(0);
        expect(brushBucketAt(50, 200, buckets)).toBe(1);
        expect(brushBucketAt(199, 200, buckets)).toBe(2);
        expect(brushBucketAt(200, 200, buckets)).toBeUndefined();
        expect(brushBucketAt(-1, 200, buckets)).toBeUndefined();
    });

    test("over a bar, the bucket it is drawn for — where buckets share a pixel, the one whose bar stands there; between bars, the slot's", () => {
        // Half a pixel a bucket on 4px: pixel 1 draws bucket 1, pixel 2 bucket 4, pixel 3 bucket 5.
        const dense = [1, 4, 2, 2, 8, 3, 0, 0].map((count, i) => ({ from: i / 8, to: (i + 1) / 8, count }));
        const drawn = brushBars(dense, 4, 28);
        expect([0, 1, 1.9, 2, 2.6, 3, 3.9].map((x) => brushBucketAt(x, 4, dense, drawn))).toEqual([0, 1, 1, 4, 4, 5, 5]);
        // Bars a gap apart: the second bucket starts at 10.4px and its bar at pixel 10, which names it; the gap after
        // its bar, and a bucket that counts nothing, name the slot that holds the pointer.
        const apart = [{ from: 0, to: 0.104, count: 2 }, { from: 0.104, to: 0.5, count: 5 }, { from: 0.5, to: 1, count: 0 }];
        const bars = brushBars(apart, 100, 28);
        expect(bars.map((b) => [b.x, b.width])).toEqual([[0, 8], [10, 38]]);
        expect([10, 10.2, 47, 49, 60, 99].map((x) => brushBucketAt(x, 100, apart, bars))).toEqual([1, 1, 1, 1, 2, 2]);
    });
});
