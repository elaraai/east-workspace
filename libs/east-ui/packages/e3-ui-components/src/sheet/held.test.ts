/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Columns held at a grid's two ends (east-workspace#1915): a grid that fits
 * its frame holds none; one that does not keeps the scrolling columns their
 * least width, letting holds go one at a time — the end's before the start's,
 * each side from the last asked back to the first — and saying which wait; the
 * held columns are drawn together at their end in the grid's order, each
 * sticking after those before it; a column that scrolls is under them
 * only once it is wholly behind a side that holds one; and the frame says
 * which of its sides something has scrolled under, whether or not anything
 * sticks there.
 */

import { describe, test, expect } from "vitest";
import {
    NO_HOLDS, heldLayout, heldOrder, heldUnder, holdsInForce, sameHolds, scrolledUnder, scrolledUnderSides, type HeldColumn, type SheetHeld,
} from "./held.js";

/** A press plan's columns: 1,700 px of them. */
const COLUMNS: readonly HeldColumn[] = [
    { key: "name", width: 168 }, { key: "hall", width: 112 }, { key: "lead", width: 144 }, { key: "status", width: 132 },
    { key: "cyan", width: 104 }, { key: "magenta", width: 104 }, { key: "yellow", width: 104 }, { key: "black", width: 104 },
    { key: "day", width: 96 }, { key: "night", width: 96 }, { key: "notes", width: 240 }, { key: "plan", width: 296 },
];
const TOTAL = 1700;
/** The lead track: a select column. */
const LEAD = 46;
/** The name and the status at the start, the day's plan at the end, the scrolling columns keeping 240. */
const HELD: SheetHeld = { start: ["name", "status"], end: ["plan"], minScroll: 240 };
/** The width at which every one of them is in force with nothing to spare: the lead, 300 at the start, 296 at the end, and 240. */
const ALL = LEAD + 168 + 132 + 296 + 240;

describe("the holds in force at a width", () => {
    test("a grid that fits its frame holds nothing, and nothing waits", () => {
        expect(holdsInForce(HELD, COLUMNS, LEAD + TOTAL, LEAD)).toBe(NO_HOLDS);
        expect(holdsInForce(HELD, COLUMNS, LEAD + TOTAL + 400, LEAD)).toBe(NO_HOLDS);
        // A pixel short of fitting, it holds them all.
        expect(holdsInForce(HELD, COLUMNS, LEAD + TOTAL - 1, LEAD)).toEqual({ start: ["name", "status"], end: ["plan"], waiting: [] });
    });

    test("a frame not laid out yet, and a grid asked for none, hold nothing", () => {
        expect(holdsInForce(HELD, COLUMNS, 0, LEAD)).toBe(NO_HOLDS);
        expect(holdsInForce(undefined, COLUMNS, 900, LEAD)).toBe(NO_HOLDS);
        expect(holdsInForce({ start: [], end: [], minScroll: 240 }, COLUMNS, 900, LEAD)).toBe(NO_HOLDS);
    });

    test("the scrolling columns keep their least width: a pixel under it, the end's hold waits", () => {
        expect(holdsInForce(HELD, COLUMNS, ALL, LEAD)).toEqual({ start: ["name", "status"], end: ["plan"], waiting: [] });
        expect(holdsInForce(HELD, COLUMNS, ALL - 1, LEAD)).toEqual({ start: ["name", "status"], end: [], waiting: ["plan"] });
    });

    test("then the start's let go from the last asked back, the first asked last — and the lead never", () => {
        // With the plan let go the scrolling columns have its 296 back: the status holds until they are under 240 again.
        const status = LEAD + 168 + 132 + 240;
        expect(holdsInForce(HELD, COLUMNS, status, LEAD)).toEqual({ start: ["name", "status"], end: [], waiting: ["plan"] });
        expect(holdsInForce(HELD, COLUMNS, status - 1, LEAD)).toEqual({ start: ["name"], end: [], waiting: ["status", "plan"] });
        const name = LEAD + 168 + 240;
        expect(holdsInForce(HELD, COLUMNS, name, LEAD)).toEqual({ start: ["name"], end: [], waiting: ["status", "plan"] });
        expect(holdsInForce(HELD, COLUMNS, name - 1, LEAD)).toEqual({ start: [], end: [], waiting: ["name", "status", "plan"] });
        // However narrow: every hold waits, and the lead's track is no hold to let go.
        expect(holdsInForce(HELD, COLUMNS, LEAD + 1, LEAD)).toEqual({ start: [], end: [], waiting: ["name", "status", "plan"] });
    });

    test("a hold let go comes back as soon as the frame holds it again, in the reverse order", () => {
        const widths = [LEAD + 100, LEAD + 168 + 240, LEAD + 168 + 132 + 240, ALL];
        expect(widths.map((view) => holdsInForce(HELD, COLUMNS, view, LEAD).waiting)).toEqual([["name", "status", "plan"], ["status", "plan"], ["plan"], []]);
    });

    test("each side lets go in the order its host asks, whatever the grid's: the first asked is the last to go", () => {
        // The end asked from the frame's edge inwards: the notes, nearest the scrolling columns, go before the plan.
        const ends: SheetHeld = { start: ["name"], end: ["plan", "notes"], minScroll: 240 };
        const both = LEAD + 168 + 240 + 296 + 240;
        expect(holdsInForce(ends, COLUMNS, both, LEAD)).toEqual({ start: ["name"], end: ["notes", "plan"], waiting: [] });
        expect(holdsInForce(ends, COLUMNS, both - 1, LEAD)).toEqual({ start: ["name"], end: ["plan"], waiting: ["notes"] });
        expect(holdsInForce(ends, COLUMNS, both - 240 - 1, LEAD)).toEqual({ start: ["name"], end: [], waiting: ["notes", "plan"] });
        // A title that is not the grid's first column, asked first: the hall before it in the grid goes before it.
        const titled: SheetHeld = { start: ["lead", "hall"], end: [], minScroll: 240 };
        expect(holdsInForce(titled, COLUMNS, LEAD + 144 + 112 + 240, LEAD)).toEqual({ start: ["hall", "lead"], end: [], waiting: [] });
        expect(holdsInForce(titled, COLUMNS, LEAD + 144 + 112 + 240 - 1, LEAD)).toEqual({ start: ["lead"], end: [], waiting: ["hall"] });
    });

    test("each side's holds, and those waiting, are told in the grid's order", () => {
        const asked: SheetHeld = { start: ["status", "hall", "name"], end: ["plan", "notes", "night"], minScroll: 240 };
        expect(holdsInForce(asked, COLUMNS, LEAD + TOTAL - 1, LEAD)).toEqual({ start: ["name", "hall", "status"], end: ["night", "notes", "plan"], waiting: [] });
        expect(holdsInForce(asked, COLUMNS, LEAD + 1, LEAD).waiting).toEqual(["name", "hall", "status", "night", "notes", "plan"]);
    });

    test("a key that names no column drawn is neither held nor waiting, and one asked at both ends is held at the start", () => {
        const asked: SheetHeld = { start: ["name", "crew", "status"], end: ["status", "gone", "plan"], minScroll: 240 };
        expect(holdsInForce(asked, COLUMNS, ALL, LEAD)).toEqual({ start: ["name", "status"], end: ["plan"], waiting: [] });
        expect(holdsInForce(asked, COLUMNS, LEAD + 1, LEAD).waiting).toEqual(["name", "status", "plan"]);
        expect(holdsInForce({ start: ["crew"], end: ["gone"], minScroll: 240 }, COLUMNS, 900, LEAD)).toBe(NO_HOLDS);
    });

    test("two readings are the same while the same columns hold and wait", () => {
        const a = holdsInForce(HELD, COLUMNS, ALL, LEAD);
        expect(sameHolds(a, holdsInForce(HELD, COLUMNS, ALL + 300, LEAD))).toBe(true);
        expect(sameHolds(a, holdsInForce(HELD, COLUMNS, ALL - 1, LEAD))).toBe(false);
        expect(sameHolds(NO_HOLDS, { start: [], end: [], waiting: [] })).toBe(true);
        expect(sameHolds({ start: ["name"], end: [], waiting: ["plan"] }, { start: ["name"], end: [], waiting: ["status"] })).toBe(false);
        expect(sameHolds({ start: ["name"], end: ["plan"], waiting: [] }, { start: ["name"], end: ["notes"], waiting: [] })).toBe(false);
    });
});

describe("the columns as a grid holding some draws them", () => {
    const keyOf = (column: HeldColumn): string => column.key;

    test("those held at the start, those that scroll, those held at the end — each run in the grid's order", () => {
        const drawn = heldOrder(COLUMNS, keyOf, { start: ["name", "status"], end: ["night", "plan"], waiting: [] });
        expect(drawn.map(keyOf)).toEqual(["name", "status", "hall", "lead", "cyan", "magenta", "yellow", "black", "day", "notes", "night", "plan"]);
    });

    test("a hold that waits scrolls in its own place, and with none in force the columns are as they stand", () => {
        const drawn = heldOrder(COLUMNS, keyOf, { start: ["name"], end: [], waiting: ["status", "plan"] });
        expect(drawn.map(keyOf)).toEqual(COLUMNS.map(keyOf));
        expect(heldOrder(COLUMNS, keyOf, NO_HOLDS)).toBe(COLUMNS);
        expect(heldOrder(COLUMNS, keyOf, { start: [], end: [], waiting: ["name", "status", "plan"] })).toBe(COLUMNS);
    });
});

describe("where the held columns stand", () => {
    /** The press plan as drawn with the name and the status at the start and the plan at the end. */
    const DRAWN = ["name", "status", "hall", "lead", "cyan", "magenta", "yellow", "black", "day", "night", "notes", "plan"];
    const widths = DRAWN.map((key) => COLUMNS.find((column) => column.key === key)!.width);
    const layout = heldLayout(widths, 2, 1, LEAD);

    test("a start column sticks after the lead and the held columns before it, an end column before those after it", () => {
        expect(layout).toEqual({ start: 2, end: 1, offsets: [LEAD, LEAD + 168, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], startPx: LEAD + 300, endPx: 296 });
        // Two at the end: the last at the frame's edge, the one before it clear of it.
        const two = heldLayout(widths, 1, 2, 0);
        expect(two.offsets).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 296, 0]);
        expect([two.startPx, two.endPx]).toEqual([168, 536]);
    });

    test("a scrolling column is under the held ones once it is wholly behind them, at either side", () => {
        // 982 wide: the scrolling columns show between 346 and 686.
        const view = LEAD + 300 + 340 + 296;
        const under = (scrollLeft: number): string[] => heldUnder(widths, layout, LEAD, view, scrollLeft).map((i) => DRAWN[i]!);
        // At rest nothing is behind the start; the cyan straddles the end's edge, and everything past it is behind the plan.
        expect(under(0)).toEqual(["magenta", "yellow", "black", "day", "night", "notes"]);
        // Scrolled 300: the hall and the lead are behind the start, the cyan straddles its edge; the black straddles the end's.
        expect(under(300)).toEqual(["hall", "lead", "day", "night", "notes"]);
        // At the far end nothing is behind the plan.
        expect(under(LEAD + TOTAL - view)).toEqual(["hall", "lead", "cyan", "magenta", "yellow", "black"]);
        // A column exactly at an edge is behind it.
        expect(under(112)).toContain("hall");
        expect(under(111)).not.toContain("hall");
    });

    test("a side that holds none hides none: a column past the frame's edge there is out of view, under nothing", () => {
        const startOnly = heldLayout(widths, 2, 0, LEAD);
        expect(heldUnder(widths, startOnly, LEAD, 982, 0)).toEqual([]);
        expect(heldUnder(widths, startOnly, LEAD, 982, 300).map((i) => DRAWN[i])).toEqual(["hall", "lead"]);
        const endOnly = heldLayout(COLUMNS.map((column) => column.width), 0, 1, LEAD);
        expect(heldUnder(COLUMNS.map((column) => column.width), endOnly, LEAD, 982, 400).map((i) => COLUMNS[i]!.key)).toEqual(["night", "notes"]);
    });

    test("a column is under the start once the grid has scrolled at all, and under the end until it has scrolled to its far end", () => {
        expect(scrolledUnder(982, 0, 1746)).toEqual({ start: false, end: true });
        expect(scrolledUnder(982, 1, 1746)).toEqual({ start: true, end: true });
        expect(scrolledUnder(982, 763, 1746)).toEqual({ start: true, end: true });
        expect(scrolledUnder(982, 764, 1746)).toEqual({ start: true, end: false });
        // Half a pixel off, on a fractional device pixel ratio, is neither.
        expect(scrolledUnder(982, 0.4, 1746.3).start).toBe(false);
        expect(scrolledUnder(982, 763.7, 1746).end).toBe(false);
        // A grid that fits has nothing under either side.
        expect(scrolledUnder(1800, 0, 1746)).toEqual({ start: false, end: false });
    });

    test("the frame says each side something is under — the start once it has scrolled sideways, the end until its far end, the top once it has scrolled down — whether or not anything sticks there", () => {
        const frame = (scrollLeft: number, scrollTop: number, clientWidth = 982) => ({ clientWidth, scrollLeft, scrollWidth: 1746, scrollTop });
        expect(scrolledUnderSides(frame(0, 0))).toBe("end");
        expect(scrolledUnderSides(frame(1, 0))).toBe("start end");
        expect(scrolledUnderSides(frame(764, 0))).toBe("start");
        expect(scrolledUnderSides(frame(764, 36))).toBe("start top");
        expect(scrolledUnderSides(frame(300, 36))).toBe("start end top");
        // A grid that fits, at rest: under nothing; scrolled down, under the header alone.
        expect(scrolledUnderSides(frame(0, 0, 1800))).toBe("");
        expect(scrolledUnderSides(frame(0, 1, 1800))).toBe("top");
        // Half a pixel down, on a fractional device pixel ratio, is not scrolled.
        expect(scrolledUnderSides(frame(0, 0.4, 1800))).toBe("");
    });
});
