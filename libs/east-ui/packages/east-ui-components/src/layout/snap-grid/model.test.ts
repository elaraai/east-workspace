/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The SnapGrid's editing model (#990): where a drag lands, the fit a joined row
 * takes, the order and fields a gesture writes, and how a span and a height
 * snap. The gestures themselves are exercised in the dom tests.
 */

import { expect, test } from "vitest";
import {
    MAX_TILES, NO_RUNS, REACH_ROOM,
    dragReach, dropAt, fitRow, fullRow, heightAt, heldReach, heldSpan, joinStops, keptReach, landingOf, layoutRows, neighbourOf, newRowKey, placeTile,
    reachAt, reachOf, roomsOf, rowsOf, placeSlots, spanAt,
    type SnapGridTile,
} from "./model.js";

/** kpi 12 · trend 8 + bars 4 · board 12 — the builder's resting page. */
const tile = (key: string, row: string, span: number, through?: string): SnapGridTile =>
    ({ key, id: key, row, through, span, height: undefined, minHeight: undefined, label: key });
const PAGE = [tile("kpi", "top", 12), tile("trend", "middle", 8), tile("bars", "middle", 4), tile("board", "bottom", 12)];

test("rows take the order their keys first appear in, and keep their tiles' order", () => {
    const rows = rowsOf([tile("a", "r1", 6), tile("b", "r2", 6), tile("c", "r1", 6)]);
    expect(rows.map((r) => [r.key, r.tiles.map((t) => t.key)])).toEqual([["r1", ["a", "c"]], ["r2", ["b"]]]);
});

test("a drop beside the tile itself or around its own lone row goes nowhere, and a row of six takes no seventh", () => {
    const rows = rowsOf(PAGE);
    expect(landingOf(rows, { kind: "join", row: 1, pos: 0 }, "trend").kind).toBe("noop");
    expect(landingOf(rows, { kind: "join", row: 1, pos: 1 }, "trend").kind).toBe("noop");
    expect(landingOf(rows, { kind: "join", row: 1, pos: 2 }, "trend").kind).toBe("place");
    expect(landingOf(rows, { kind: "gap", at: 0 }, "kpi").kind).toBe("noop");
    expect(landingOf(rows, { kind: "gap", at: 1 }, "kpi").kind).toBe("noop");
    expect(landingOf(rows, { kind: "gap", at: 2 }, "kpi").kind).toBe("place");
    const six = rowsOf(Array.from({ length: 6 }, (_u, i) => tile(`t${i}`, "full", 2)));
    expect(landingOf(six, { kind: "join", row: 0, pos: 0 }, undefined).kind).toBe("full");
});

test("a tile joining a full row shrinks to the free columns when it keeps 3, and otherwise the row rebalances ⌊12 / n⌋, the rest from the left", () => {
    // 8 + 4 + 12: the board keeps 12 − 12 = 0 < 3 — three tiles take 4 each.
    expect([...fitRow([tile("trend", "m", 8), tile("bars", "m", 4), tile("board", "m", 12)], "board")])
        .toEqual([["trend", 4], ["board", 4]]);
    // 6 + 12: the joining tile keeps 6.
    expect([...fitRow([tile("a", "m", 6), tile("b", "m", 12)], "b")]).toEqual([["b", 6]]);
    // 5 × 3 = 15, the joining tile keeps 0: 12 / 5 = 2 each, the first two 3 —
    // which they already hold, so only the last three change.
    expect([...fitRow(Array.from({ length: 5 }, (_u, i) => tile(`t${i}`, "m", 3)), "t4")])
        .toEqual([["t2", 2], ["t3", 2], ["t4", 2]]);
    expect(fitRow([tile("a", "m", 6), tile("b", "m", 6)], "b").size).toBe(0);
});

test("a move reorders a row, joins another beside a tile, or makes a row of its own — every other tile keeping its order", () => {
    // Within its row: bars before trend.
    const reorder = placeTile(PAGE, PAGE[2]!, { kind: "join", row: 1, pos: 0 });
    expect(reorder.order).toEqual(["kpi", "bars", "trend", "board"]);
    expect(reorder.writes.get("bars")).toEqual({});
    // Beside the bars in the middle row: the board joins, and the row rebalances.
    const join = placeTile(PAGE, PAGE[3]!, { kind: "join", row: 1, pos: 2 });
    expect(join.order).toEqual(["kpi", "trend", "bars", "board"]);
    expect(join.writes.get("board")).toEqual({ row: "middle", span: 4 });
    expect(join.writes.get("trend")).toEqual({ span: 4 });
    // Between the KPI rail and the middle row: the trend takes a new row.
    const between = placeTile(PAGE, PAGE[1]!, { kind: "gap", at: 1 });
    expect(between.order).toEqual(["kpi", "trend", "bars", "board"]);
    expect(between.writes.get("trend")).toEqual({ row: newRowKey(PAGE) });
    // Under the last row, and a lone tile keeps its row's key.
    const end = placeTile(PAGE, PAGE[0]!, { kind: "gap", at: 4 });
    expect(end.order).toEqual(["trend", "bars", "board", "kpi"]);
    expect(end.writes.get("kpi")).toEqual({});
    expect(newRowKey(PAGE)).toBe("row-1");
});

test("a new tile lands where a moved one would, fitted the same", () => {
    // Beside the 12-wide rail it would keep 0 columns: the two take 6 each.
    const card = tile("spark", "row-1", 6);
    const join = placeTile(PAGE, card, { kind: "join", row: 0, pos: 1 });
    expect(join.order).toEqual(["kpi", "spark", "trend", "bars", "board"]);
    expect(join.writes.get("spark")).toEqual({ row: "top" });
    expect(join.writes.get("kpi")).toEqual({ span: 6 });
});

test("a span is held to at least 2 and at most 12 less the row's other spans; the pointer's column comes from the row's width and gaps", () => {
    expect(heldSpan(PAGE, "trend", 11)).toBe(8);
    expect(heldSpan(PAGE, "trend", 1)).toBe(2);
    expect(heldSpan(PAGE, "kpi", 7.4)).toBe(7);
    // 1440 wide, 12px gaps: a column is 109px; the pointer 3 columns in.
    expect(spanAt(3 * 121 - 12 + 0.4, 0, 1440, 12)).toBe(3);
});

test("a height snaps to 40px steps or a sibling's edge within 16px, and returns to its content's height near it", () => {
    expect(heightAt(283, 180, undefined, [])).toEqual({ height: 280, guide: undefined });
    expect(heightAt(270, 180, undefined, [280])).toEqual({ height: 280, guide: 280 });
    // Any other tile stops at its content's height.
    expect(heightAt(170, 180, undefined, [])).toEqual({ height: null, guide: undefined });
    // A chart shrinks to its least height, and returns to its own near it.
    expect(heightAt(90, 200, 120, [])).toEqual({ height: 120, guide: undefined });
    expect(heightAt(210, 200, 120, [])).toEqual({ height: null, guide: undefined });
    expect(heightAt(2000, 180, undefined, [])).toEqual({ height: 960, guide: undefined });
});

test("a drag over a row lands in its top band as the gap above, its bottom band as the gap below, and otherwise beside the tile whose middle it has not passed", () => {
    const box = { left: 0, top: 100, width: 1200, height: 200 };
    const tiles = [{ left: 0, top: 100, width: 800, height: 200 }, { left: 812, top: 100, width: 388, height: 200 }];
    expect(dropAt(1, box, tiles, 50, 110)).toEqual({ kind: "gap", at: 1 });
    expect(dropAt(1, box, tiles, 50, 290)).toEqual({ kind: "gap", at: 2 });
    expect(dropAt(1, box, tiles, 300, 200)).toEqual({ kind: "join", row: 1, pos: 0 });
    expect(dropAt(1, box, tiles, 500, 200)).toEqual({ kind: "join", row: 1, pos: 1 });
    expect(dropAt(1, box, tiles, 1100, 200)).toEqual({ kind: "join", row: 1, pos: 2 });
    // Each keyboard stop resolves to its own place.
    const stops = joinStops(tiles, 12);
    expect(stops.map((x) => dropAt(1, box, tiles, x, 200))).toEqual([0, 1, 2].map((pos) => ({ kind: "join", row: 1, pos })));
    // When a row box stretches taller than its top-aligned tiles, dragging in the empty space below them (or in their
    // bottom edge band) still lands in the gap below rather than joining side by side.
    const stretched = { left: 0, top: 100, width: 1200, height: 600 };
    expect(dropAt(1, stretched, tiles, 500, 340)).toEqual({ kind: "gap", at: 2 });
    expect(dropAt(1, stretched, tiles, 500, 290)).toEqual({ kind: "gap", at: 2 });
    expect(dropAt(1, stretched, tiles, 500, 200)).toEqual({ kind: "join", row: 1, pos: 1 });
    // A reaching tile extending past the row box clamps to the row box's bottom edge.
    const reachingTiles = [{ left: 0, top: 100, width: 400, height: 500 }, { left: 412, top: 100, width: 788, height: 200 }];
    expect(dropAt(1, box, reachingTiles, 500, 290)).toEqual({ kind: "gap", at: 2 });
    expect(dropAt(1, box, reachingTiles, 500, 200)).toEqual({ kind: "join", row: 1, pos: 1 });
});

test("the arrows move the selection through the tiles in reading order, and up and down onto the nearest tile of the next row", () => {
    const rows = rowsOf(PAGE);
    expect(neighbourOf(rows, "trend", "right")).toBe("bars");
    expect(neighbourOf(rows, "trend", "left")).toBe("kpi");
    expect(neighbourOf(rows, "bars", "up")).toBe("kpi");
    expect(neighbourOf(rows, "kpi", "down")).toBe("trend");
    expect(neighbourOf(rows, "board", "down")).toBeUndefined();
});

test("stacked, as a phone shows the page, the tiles are one column in reading order: up and down step through it, left and right go nowhere", () => {
    const rows = rowsOf(PAGE);
    expect(["kpi", "trend", "bars", "board"].map((key) => neighbourOf(rows, key, "down", true))).toEqual(["trend", "bars", "board", undefined]);
    expect(["kpi", "trend", "bars", "board"].map((key) => neighbourOf(rows, key, "up", true))).toEqual([undefined, "kpi", "trend", "bars"]);
    expect([neighbourOf(rows, "trend", "left", true), neighbourOf(rows, "trend", "right", true)]).toEqual([undefined, undefined]);
});

const OUTLINE = rowsOf([tile("a", "r1", 12), tile("b", "r2", 4), tile("c", "r2", 4), tile("d", "r3", 6)]);

test("a phone's outline offers a card a new row around every row, nothing in a full row, every position of a row it fits", () => {
    const slots = placeSlots(OUTLINE, 4, undefined);
    expect(slots.filter((s) => s.drop.kind === "gap").length).toBe(4);
    expect(slots.filter((s) => s.drop.kind === "join" && s.drop.row === 0).length).toBe(0);
    expect(slots.filter((s) => s.drop.kind === "join" && s.drop.row === 1).length).toBe(3);
    expect(slots.every((s) => s.narrows === undefined)).toBe(true);
});

test("a phone's outline narrows a tile to a short row's free columns", () => {
    expect(placeSlots(OUTLINE, 8, undefined).find((s) => s.drop.kind === "join" && s.drop.row === 1)?.narrows).toBe(4);
});

test("a phone's outline counts a moved tile's span free in its own row, and offers no place that leaves it where it is", () => {
    const own = placeSlots(OUTLINE, 4, "c").filter((s) => s.drop.kind === "join" && s.drop.row === 1);
    expect(own.map((s) => (s.drop.kind === "join" ? s.drop.pos : -1))).toEqual([0]);
    expect(own[0]?.narrows).toBeUndefined();
    expect(placeSlots(OUTLINE, 6, "d").filter((s) => s.drop.kind === "gap").map((s) => (s.drop.kind === "gap" ? s.drop.at : -1))).toEqual([0, 1]);
});

// ── Reaching down the grid (#1868) ──────────────────────────────────────────

/** A small seeded generator: the same pages every run. */
function seeded(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** A page of random rows, none of whose tiles reaches. */
function randomPage(next: () => number): SnapGridTile[] {
    const rows = 1 + Math.floor(next() * 5);
    const tiles: SnapGridTile[] = [];
    for (let r = 0; r < rows; r++) {
        const count = 1 + Math.floor(next() * MAX_TILES);
        for (let i = 0; i < count; i++) tiles.push(tile(`t${r}-${i}`, `r${r}`, 2 + Math.floor(next() * 11)));
    }
    return tiles;
}

test("a page where nothing reaches is laid out and edited as it always was: no run, a room of 12 a row, a span held to 12 less its row's others, a row full at six", () => {
    const next = seeded(1868);
    for (let page = 0; page < 200; page++) {
        const tiles = randomPage(next);
        const rows = rowsOf(tiles);
        expect(layoutRows(tiles)).toBe(NO_RUNS);
        expect(roomsOf(tiles)).toEqual(rows.map(() => 12));
        expect([...reachOf(tiles)]).toEqual(tiles.map((t) => [t.key, rows.findIndex((r) => r.key === t.row)]));
        for (const t of tiles) {
            const asked = 1 + Math.floor(next() * 14);
            const others = tiles.filter((o) => o.row === t.row && o.key !== t.key).reduce((sum, o) => sum + o.span, 0);
            expect(heldSpan(tiles, t.key, asked)).toBe(Math.max(2, Math.min(12 - others, asked)));
        }
        rows.forEach((row, r) => expect(fullRow(rows, r)).toBe(row.tiles.length >= MAX_TILES));
        // No gesture writes a reach where none was.
        const moved = tiles[Math.floor(next() * tiles.length)]!;
        for (const drop of [{ kind: "gap", at: 0 } as const, { kind: "join", row: rows.length - 1, pos: 0 } as const]) {
            for (const write of placeTile(tiles, moved, drop).writes.values()) expect(write).not.toHaveProperty("through");
        }
    }
});

/** The issue's page: the open tickets down columns 1–3 through the trend row, the messages beside them, the response times under the messages. */
const DESK = [tile("tickets", "detail", 3, "trend"), tile("messages", "detail", 9), tile("response", "trend", 9)];

test("a list that reaches the row under it runs down columns 1–3 of both rows' lines, and the cells of both rows take columns 4–12", () => {
    const layout = layoutRows(DESK);
    expect(layout.runOf).toEqual([0, 0]);
    const run = layout.runs[0]!;
    expect([run.lines, run.rows.map((r) => [r.key, r.line, r.lines])]).toEqual([2, [["detail", 1, 1], ["trend", 2, 1]]]);
    expect(Object.fromEntries(run.places)).toEqual({
        tickets: { column: 1, columns: 3, line: 1, lines: 2, reaches: true, first: true },
        messages: { column: 4, columns: 9, line: 1, lines: 1, reaches: false, first: false },
        response: { column: 4, columns: 9, line: 2, lines: 1, reaches: false, first: true },
    });
    // Rows before and after the run are drawn alone.
    const page = [tile("head", "head", 12), ...DESK, tile("foot", "foot", 12)];
    expect(layoutRows(page).runOf).toEqual([undefined, 0, 0, undefined]);
});

test("a tile that reaches from the middle columns leaves the rows it reaches the stretches either side, and covers a continuation line its last row wraps onto", () => {
    const page = [tile("a", "top", 3), tile("x", "top", 4, "bottom"), tile("b", "top", 5), tile("c", "bottom", 4), tile("d", "bottom", 4)];
    const run = layoutRows(page).runs[0]!;
    // c takes the first stretch of 4 the reach leaves — columns 8 to 11 — and d, short of room after it, a line of its own.
    expect([run.places.get("c"), run.places.get("d")]).toEqual([
        { column: 8, columns: 4, line: 2, lines: 1, reaches: false, first: true },
        { column: 8, columns: 4, line: 3, lines: 1, reaches: false, first: false },
    ]);
    expect(run.places.get("x")).toEqual({ column: 4, columns: 4, line: 1, lines: 3, reaches: true, first: false });
    expect(run.lines).toBe(3);
});

test("a tile wider than every stretch a reach leaves its row is drawn at the widest, its span kept", () => {
    const run = layoutRows([tile("list", "top", 3, "bottom"), tile("table", "top", 9), tile("chart", "bottom", 12)]).runs[0]!;
    expect(run.places.get("chart")).toEqual({ column: 4, columns: 9, line: 2, lines: 1, reaches: false, first: true });
});

test("a through that names its own row, a row before it or no row at all reaches nothing", () => {
    for (const through of ["top", "nowhere", "before"]) {
        const page = [tile("first", "before", 12), tile("list", "top", 3, through), tile("table", "top", 9), tile("chart", "bottom", 9)];
        expect(layoutRows(page), through).toEqual(NO_RUNS);
        expect(reachOf(page).get("list"), through).toBe(1);
    }
});

test("reaches that overlap make one run; reaches that only touch make two", () => {
    const overlapping = [tile("x", "a", 3, "b"), tile("p", "a", 9), tile("y", "b", 3, "c"), tile("q", "b", 6), tile("r", "c", 6)];
    expect(layoutRows(overlapping).runOf).toEqual([0, 0, 0]);
    const touching = [tile("x", "a", 3, "b"), tile("p", "a", 9), tile("q", "b", 9), tile("y", "c", 3, "d"), tile("r", "c", 9), tile("s", "d", 9)];
    expect(layoutRows(touching).runOf).toEqual([0, 0, 1, 1]);
});

test("a row whose tiles all reach further has no line of its own: they are laid out first on the next row's", () => {
    const run = layoutRows([tile("list", "top", 3, "bottom"), tile("chart", "bottom", 9)]).runs[0]!;
    expect([run.lines, run.rows.map((r) => [r.key, r.line, r.lines])]).toEqual([1, [["top", 1, 0], ["bottom", 1, 1]]]);
    expect([run.places.get("list"), run.places.get("chart")]).toEqual([
        { column: 1, columns: 3, line: 1, lines: 1, reaches: true, first: true },
        { column: 4, columns: 9, line: 1, lines: 1, reaches: false, first: true },
    ]);
    // A wide tile below a sole reaching tile shares its line at the widest free stretch rather than stranding it on a 0px track.
    const wide = layoutRows([tile("list", "top", 3, "bottom"), tile("chart", "bottom", 12)]).runs[0]!;
    expect([wide.lines, wide.rows.map((r) => [r.key, r.line, r.lines])]).toEqual([1, [["top", 1, 0], ["bottom", 1, 1]]]);
    expect([wide.places.get("list"), wide.places.get("chart")]).toEqual([
        { column: 1, columns: 3, line: 1, lines: 1, reaches: true, first: true },
        { column: 4, columns: 9, line: 1, lines: 1, reaches: false, first: true },
    ]);
    // Three-row cascade of carried rows over a wide final row keeps every reaching tile on a real-height line.
    const cascade = layoutRows([tile("a", "r0", 3, "r1"), tile("b", "r1", 3, "r2"), tile("c", "r2", 12)]).runs[0]!;
    expect([cascade.lines, cascade.rows.map((r) => [r.key, r.line, r.lines])]).toEqual([1, [["r0", 1, 0], ["r1", 1, 0], ["r2", 1, 1]]]);
    expect([cascade.places.get("a"), cascade.places.get("b"), cascade.places.get("c")]).toEqual([
        { column: 1, columns: 3, line: 1, lines: 1, reaches: true, first: true },
        { column: 4, columns: 3, line: 1, lines: 1, reaches: true, first: true },
        { column: 7, columns: 6, line: 1, lines: 1, reaches: false, first: true },
    ]);
});

test("a row's room is 12 less what reaches into it: a span is held to it in every row a tile reaches, a joining tile fits it, and it is full when one more would not", () => {
    expect(roomsOf(DESK)).toEqual([12, 9]);
    // The list cannot widen past what the response times leave it, nor the response times past what the list leaves them.
    expect([heldSpan(DESK, "tickets", 6), heldSpan(DESK, "response", 12), heldSpan(DESK, "messages", 12)]).toEqual([3, 9, 9]);
    // A tile joining the response times' row fits in its 9: the joining tile keeps 9 − 9 = 0 < 3, so the two take 4 and 5.
    const joining = tile("spark", "elsewhere", 6);
    expect([...fitRow([tile("response", "trend", 9), joining], "spark", 9)]).toEqual([["response", 5], ["spark", 4]]);
    const edit = placeTile([...DESK, joining], joining, { kind: "join", row: 1, pos: 1 });
    expect([edit.writes.get("spark"), edit.writes.get("response")]).toEqual([{ row: "trend", span: 4 }, { span: 5 }]);
    // Four 2-column tiles beside the list fill its 9 less one: a fifth has no room.
    const crowded = [tile("list", "top", 3, "bottom"), tile("table", "top", 9), ...["a", "b", "c", "d"].map((k) => tile(k, "bottom", 2))];
    expect([fullRow(rowsOf(crowded), 1), fullRow(rowsOf(crowded.slice(0, 5)), 1)]).toEqual([true, false]);
    expect(landingOf(rowsOf(crowded), { kind: "join", row: 1, pos: 0 }, undefined).kind).toBe("full");
});

test("what reaches into a row and its own that reach past it hold at most 10 of its columns: past that, the last in reading order stops short, and a gesture is held short of it", () => {
    const page = [tile("x", "a", 6, "c"), tile("p", "a", 6), tile("y", "b", 6, "c"), tile("q", "b", 6), tile("r", "c", 6)];
    // Into row b: x, and y reaching past it — 12, past 10: y, the later, stops at its own row.
    expect([reachOf(page).get("x"), reachOf(page).get("y")]).toEqual([2, 1]);
    expect(REACH_ROOM).toBe(10);
    // A gesture never cuts another's reach: one asked of y stops at its own row, x holding row b — and one asked of x,
    // where y reaches past row b, stops at x's own.
    expect(heldReach(page, "y", 2)).toBe(1);
    const reachingPast = [tile("x", "a", 6), tile("p", "a", 6), tile("y", "b", 6, "c"), tile("q", "b", 6), tile("r", "c", 6)];
    expect(heldReach(reachingPast, "x", 2)).toBe(0);
    expect(heldReach(reachingPast.map((t) => ({ ...t, through: undefined })), "x", 2)).toBe(2);
    // A full-width tile reaches nothing; a narrower one as far as the rows leave it room.
    expect(heldReach([tile("w", "a", 12), tile("z", "b", 6)], "w", 1)).toBe(0);
    expect(heldReach([tile("w", "a", 4), tile("z", "b", 6), tile("v", "c", 6)], "w", 9)).toBe(2);
    // Starting a reach by drag requires free columns in each row entered, so dragging height never squashes a full row below.
    expect(dragReach([tile("w", "a", 8), tile("full", "b", 12)], "w", 1)).toBe(0);
    expect(dragReach([tile("w", "a", 3), tile("p", "a", 9), tile("q", "b", 9), tile("full", "c", 12)], "w", 2)).toBe(1);
    // A row's own tile that reaches further is counted once, not as both own and reaching.
    expect(dragReach([tile("w", "a", 3), tile("b", "b", 4, "c"), tile("c", "b", 4), tile("d", "c", 4)], "w", 1)).toBe(1);
});

test("a tile moved out of its row reaches nothing from where it lands, one reordered in its row keeps its reach, and a lone tile whose row another reaches takes a fresh row", () => {
    const page = [tile("head", "head", 12), ...DESK];
    expect(placeTile(page, page[1]!, { kind: "gap", at: 0 }).writes.get("tickets")).toEqual({ row: newRowKey(page), through: null });
    expect(placeTile(page, page[1]!, { kind: "join", row: 0, pos: 1 }).writes.get("tickets")).toEqual({ row: "head", span: 6, through: null });
    expect(placeTile(page, page[1]!, { kind: "join", row: 1, pos: 2 }).writes.get("tickets")).toEqual({});
    // The response times, alone in the row the tickets reach: moved, the row's key stays the tickets' — its own takes another.
    expect(placeTile(page, page[3]!, { kind: "gap", at: 0 }).writes.get("response")).toEqual({ row: newRowKey(page) });
});

test("a gesture that takes the last row of a reach leaves it reaching the last row of its run that is left — or its own alone", () => {
    const before = [tile("list", "top", 3, "c"), tile("t", "top", 9), tile("b", "b", 9), tile("c", "c", 9)];
    // Row c's tile removed: the list reaches row b.
    expect([...keptReach(before, [before[0]!, before[1]!, before[2]!])]).toEqual([["list", "b"]]);
    // Both rows it reached gone: its own row alone.
    expect([...keptReach(before, [before[0]!, before[1]!])]).toEqual([["list", null]]);
    // A row it reaches still there: nothing to keep.
    expect([...keptReach(before, before)]).toEqual([]);
});

test("a bottom-edge drag reaches nothing within 16px of its row's bottom, and past it the row whose bottom is nearest the pointer", () => {
    const bottoms = [100, 212, 324, undefined, 436];
    expect(reachAt(bottoms, 0, 110, 16)).toBeUndefined();
    expect(reachAt(bottoms, 0, 120, 16)).toBe(1);
    expect(reachAt(bottoms, 0, 300, 16)).toBe(2);
    expect(reachAt(bottoms, 0, 900, 16)).toBe(4);
    expect(reachAt(bottoms, 2, 200, 16)).toBeUndefined();
    // A sole-tile reaching row (own bottom undefined) stays reaching near the next row's bottom and un-reaches above it.
    const sole = [undefined, 300, 500];
    expect(reachAt(sole, 0, 295, 16)).toBe(1);
    expect(reachAt(sole, 0, 490, 16)).toBe(2);
    expect(reachAt(sole, 0, 250, 16)).toBeUndefined();
});

test("up and down go to the nearest tile by where the run draws it", () => {
    const page = [tile("list", "top", 3, "bottom"), tile("table", "top", 9), tile("chart", "bottom", 9)];
    const run = layoutRows(page).runs[0]!;
    const columnOf = (_row: unknown, key: string) => run.places.get(key)!.column;
    expect(neighbourOf(rowsOf(page), "table", "down", false, columnOf)).toBe("chart");
    expect(neighbourOf(rowsOf(page), "chart", "up", false, columnOf)).toBe("table");
});

test("dropAt detects stack-under drops beneath shorter tiles beside taller visuals, in equal-height multi-tile rows, and inside runs", () => {
    // Row with a tall left visual (cols 1-4, 360px) and two shorter siblings (cols 5-8 and 9-12, 200px).
    const page = [tile("col", "r1", 4), tile("combo", "r1", 4), tile("area", "r1", 4)];
    const box = { left: 0, top: 100, width: 1200, height: 360 };
    const tileBoxes = [
        { left: 0, top: 100, width: 392, height: 360 },
        { left: 404, top: 100, width: 392, height: 200 },
        { left: 808, top: 100, width: 392, height: 200 },
    ];
    const ctx = (moving?: string) => ({ all: page, rowTiles: page, moving });
    // Empty space below `combo` stacks under `combo` with `col` spanning beside; `area` stays single-row.
    expect(dropAt(0, box, tileBoxes, 600, 340, ctx())).toEqual({ kind: "stack", row: 0, beside: ["col"], target: "combo" });
    // Bottom band of `combo` also stacks under `combo`.
    expect(dropAt(0, box, tileBoxes, 600, 290, ctx())).toEqual({ kind: "stack", row: 0, beside: ["col"], target: "combo" });
    // Dragging sibling `area` into the space below `combo` stacks `area` under `combo` beside `col`.
    expect(dropAt(0, box, tileBoxes, 600, 340, ctx("area"))).toEqual({ kind: "stack", row: 0, beside: ["col"], target: "combo" });
    // Empty space below `area` (rightmost) spans both left siblings so the new sub-row lands in cols 9-12.
    expect(dropAt(0, box, tileBoxes, 1000, 340, ctx())).toEqual({ kind: "stack", row: 0, beside: ["col", "combo"], target: "area" });
    // Bottom band of the tallest tile (`col`) still drops a full-width row below.
    expect(dropAt(0, box, tileBoxes, 200, 450, ctx())).toEqual({ kind: "gap", at: 1 });
    // Middle of `combo` joins side-by-side; top band drops a new row above.
    expect(dropAt(0, box, tileBoxes, 500, 200, ctx())).toEqual({ kind: "join", row: 0, pos: 1 });
    expect(dropAt(0, box, tileBoxes, 600, 110, ctx())).toEqual({ kind: "gap", at: 0 });

    // Equal-height 2-tile row: bottom band of either tile stacks under it while its sibling spans down.
    const equalPage = [tile("left", "r1", 4), tile("right", "r1", 8)];
    const equalBox = { left: 0, top: 100, width: 1200, height: 200 };
    const equalTiles = [{ left: 0, top: 100, width: 392, height: 200 }, { left: 404, top: 100, width: 796, height: 200 }];
    expect(dropAt(0, equalBox, equalTiles, 800, 290, { all: equalPage, rowTiles: equalPage, moving: undefined }))
        .toEqual({ kind: "stack", row: 0, beside: ["left"], target: "right" });
    expect(dropAt(0, equalBox, equalTiles, 200, 290, { all: equalPage, rowTiles: equalPage, moving: undefined }))
        .toEqual({ kind: "stack", row: 0, beside: ["right"], target: "left" });

    // Single-tile row with nothing reaching from above cannot stack: bottom band is a normal gap.
    const lone = [tile("only", "r1", 12)];
    expect(dropAt(0, equalBox, [{ left: 0, top: 100, width: 1200, height: 200 }], 600, 290, { all: lone, rowTiles: lone, moving: undefined }))
        .toEqual({ kind: "gap", at: 1 });

    // Inside an existing run: bottom band of row 2's lone tile extends the reaching tile from row 1;
    // hovering a tile on row 1 that already reaches past row 1 does NOT stack under it.
    const runPage = [tile("col", "r1", 4, "r2"), tile("combo", "r1", 4), tile("area", "r1", 4), tile("kpi", "r2", 4)];
    const r2Box = { left: 0, top: 312, width: 1200, height: 200 };
    const r2Tiles = [{ left: 404, top: 312, width: 392, height: 200 }];
    expect(dropAt(1, r2Box, r2Tiles, 600, 500, { all: runPage, rowTiles: [runPage[3]!], moving: undefined }))
        .toEqual({ kind: "stack", row: 1, beside: [], target: "kpi" });
    const r1Box = { left: 0, top: 100, width: 1200, height: 200 };
    const r1Tiles = [
        { left: 0, top: 100, width: 392, height: 412 },
        { left: 404, top: 100, width: 392, height: 200 },
        { left: 808, top: 100, width: 392, height: 200 },
    ];
    expect(dropAt(0, r1Box, r1Tiles, 200, 290, { all: runPage, rowTiles: runPage.slice(0, 3), moving: undefined }))
        .toEqual({ kind: "gap", at: 1 });
    expect(dropAt(0, r1Box, r1Tiles, 600, 290, { all: runPage, rowTiles: runPage.slice(0, 3), moving: undefined }))
        .toEqual({ kind: "stack", row: 0, beside: ["col"], target: "combo" });
});

test("placeTile and landingOf handle stack drops cleanly across new cards, sibling moves, oversized cards, and existing runs", () => {
    const page = [tile("col", "r1", 4), tile("combo", "r1", 4), tile("area", "r1", 4)];
    // New card stacked under `combo` beside `col`: `col` reaches the new sub-row; oversized card clamps to room (8).
    const card = tile("kpi", "row-1", 12);
    const stacked = placeTile(page, card, { kind: "stack", row: 0, beside: ["col"], target: "combo" });
    expect(stacked.order).toEqual(["col", "combo", "area", "kpi"]);
    expect(stacked.writes.get("col")).toEqual({ through: "row-1" });
    expect(stacked.writes.get("combo")).toBeUndefined();
    expect(stacked.writes.get("kpi")).toEqual({ span: 8 });
    const afterCard = [
        tile("col", "r1", 4, "row-1"), tile("combo", "r1", 4), tile("area", "r1", 4), tile("kpi", "row-1", 8),
    ];
    const run = layoutRows(afterCard).runs[0]!;
    expect(Object.fromEntries(run.places)).toEqual({
        col: { column: 1, columns: 4, line: 1, lines: 2, reaches: true, first: true },
        combo: { column: 5, columns: 4, line: 1, lines: 1, reaches: false, first: false },
        area: { column: 9, columns: 4, line: 1, lines: 1, reaches: false, first: false },
        kpi: { column: 5, columns: 8, line: 2, lines: 1, reaches: false, first: true },
    });

    // Moving sibling `area` under `combo` in the same row stacks `combo` over `area` beside `col`.
    const moved = placeTile(page, page[2]!, { kind: "stack", row: 0, beside: ["col"], target: "combo" });
    expect(moved.order).toEqual(["col", "combo", "area"]);
    expect(moved.writes.get("col")).toEqual({ through: "row-1" });
    expect(moved.writes.get("area")).toEqual({ row: "row-1" });

    // Stacking a 3rd tile under row 2 of an existing run extends `col` to the new row.
    const twoRow = [tile("col", "r1", 4, "r2"), tile("combo", "r1", 8), tile("kpi", "r2", 8)];
    const third = tile("spark", "row-1", 6);
    const extended = placeTile(twoRow, third, { kind: "stack", row: 1, beside: [], target: "kpi" });
    expect(extended.order).toEqual(["col", "combo", "kpi", "spark"]);
    expect(extended.writes.get("col")).toEqual({ through: "row-1" });
    expect(extended.writes.get("spark")).toEqual({});

    // Stacking under `combo` on r1 while `col` already reaches r2 inserts between r1 and r2 without touching `col`.
    const between = placeTile(twoRow, third, { kind: "stack", row: 0, beside: ["col"], target: "combo" });
    expect(between.order).toEqual(["col", "combo", "spark", "kpi"]);
    expect(between.writes.get("col")).toBeUndefined();
    expect(between.writes.get("spark")).toEqual({});

    // landingOf rejects self-target, reaching target, empty beside with no reaching above, and exceeding REACH_ROOM.
    expect(landingOf(rowsOf(page), { kind: "stack", row: 0, beside: ["col"], target: "area" }, "area").kind).toBe("noop");
    expect(landingOf(rowsOf(twoRow), { kind: "stack", row: 0, beside: ["combo"], target: "col" }, undefined).kind).toBe("noop");
    expect(landingOf(rowsOf(page), { kind: "stack", row: 0, beside: [], target: "combo" }, undefined).kind).toBe("noop");
    const crowded = [tile("a", "r1", 6), tile("b", "r1", 5), tile("c", "r1", 1)];
    expect(landingOf(rowsOf(crowded), { kind: "stack", row: 0, beside: ["a", "b"], target: "c" }, undefined).kind).toBe("full");
});
