/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Sheet's modules load east-ui-components' entry,
 * which needs one as it loads (#1179).
 *
 * The sheet model (B§7 — Sheet Spec §5 row 15): blanks below the last real
 * row, exhaustion-aware on the paged arm; real row numbers; cell display, in
 * the viewer's language (#852) — a trace's series among it (east-workspace#1728);
 * and a host's folds over the columns (east-workspace#1844, A7): one stand-in
 * where a fold's first column stood, which holds no cell.
 */

import { describe, test, expect } from "vitest";
import { none, some, variant } from "@elaraai/east";
import { formatters } from "@elaraai/east-ui-components";
import { BAND_MIN_PX, buildBody, buildLensBody, drawnPx, foldColumns, foldKey, indexColumns, itemPx, cellText, printLinkText, cellIsBlank, rawCellText, rowIsBlank, lastRealId, parseWidth, seriesText, stickyRows, withLine, withoutLines, withProposals, lineId, parseLineId, layoutLensRun, layoutRun, segmentOf, type ItemBox, type SheetFold, type SheetGeometry, type SheetWindowFailure } from "./model.js";
import { utcDate } from "./parse/date.js";
import type { SheetCellValue, SheetRowValue, SheetSubRowValue } from "./values.js";

const cell = (type: string, value: unknown): SheetCellValue => variant(type, value) as SheetCellValue;
const row = (id: string, cells: Record<string, SheetCellValue>): SheetRowValue => ({ id, owned: false, locked: none, cells: new Map(Object.entries(cells)), lines: [], band: none, subRows: [] });

describe("the body", () => {
    test("inline: real rows then the padding, numbered on", () => {
        const rows = [row("a", {}), row("b", {})];
        const body = buildBody({ rows, rowsOffset: 0, blanks: 3, exhausted: true, total: undefined, head: undefined, tail: undefined });
        expect(body.map((it) => it.kind)).toEqual(["real", "real", "blank", "blank", "blank"]);
        expect(body.map((it) => (it.kind === "band" || it.kind === "failed" ? -1 : it.position))).toEqual([0, 1, 2, 3, 4]);
        expect(lastRealId(body)).toBe("b");
    });

    test("paged: bands frame the resident run and blanks wait for exhaustion", () => {
        const rows = [row("c", {})];
        const head = { at: "head" as const, from: 0, to: 199, px: 200 };
        const tail = { at: "tail" as const, from: 400, to: 999, px: 600 };
        const body = buildBody({ rows, rowsOffset: 200, blanks: 18, exhausted: false, total: 1000, head, tail });
        expect(body.map((it) => it.kind)).toEqual(["band", "real", "band"]);
        expect(body[1]!.kind === "real" && body[1]!.position).toBe(200);
        const done = buildBody({ rows, rowsOffset: 0, blanks: 2, exhausted: true, total: 1, head: undefined, tail: undefined });
        expect(done.map((it) => (it.kind === "band" || it.kind === "failed" ? -1 : it.position))).toEqual([0, 1, 2]);
    });
});

describe("a run with failed windows (#853)", () => {
    const failed = (w: number, from: number, to: number): SheetWindowFailure => ({ w, from, to, px: 36, error: "gateway timeout" });
    const positionOf = (at: Record<string, number>) => (id: string): number | undefined => at[id];

    test("a failed window's band sits where its rows would be; the rows after it keep their places; the contiguous runs split around it", () => {
        const rows = [row("a", {}), row("b", {}), row("c", {}), row("d", {})];
        const window1 = failed(1, 2, 3);
        const run = layoutRun(rows, 0, [window1], positionOf({ a: 0, b: 1, c: 4, d: 5 }));
        expect(run.positions).toEqual([0, 1, 4, 5]);
        expect(run.failures).toEqual([{ failure: window1, at: 2 }]);
        expect(run.segments).toEqual([{ start: 0, end: 2, position: 0 }, { start: 2, end: 4, position: 4 }]);
        // A row's segment is the run an author's context sees; past the end (a blank row, an append) is the last one.
        expect(segmentOf(run.segments, 1)).toEqual({ start: 0, end: 2, position: 0 });
        expect(segmentOf(run.segments, 3)).toEqual({ start: 2, end: 4, position: 4 });
        expect(segmentOf(run.segments, 9)).toEqual({ start: 2, end: 4, position: 4 });
        const body = buildBody({ rows, rowsOffset: 0, positions: run.positions, failures: run.failures, blanks: 3, exhausted: false, total: 6, head: undefined, tail: undefined });
        expect(body.map((it) => it.kind)).toEqual(["real", "real", "failed", "real", "real"]);
        expect(body.map((it) => (it.kind === "real" ? it.position : -1))).toEqual([0, 1, -1, 4, 5]);
    });

    test("a row the planner added follows the row before it, a row removed renumbers the rows after it, and a failure past the last row sits at the end", () => {
        // `b` removed, `x` added after `c`; windows 1 (2–3) and 3 (6–7) failed.
        const rows = [row("a", {}), row("c", {}), row("x", {})];
        const run = layoutRun(rows, 0, [failed(1, 2, 3), failed(3, 6, 7)], positionOf({ a: 0, c: 4 }));
        expect(run.positions).toEqual([0, 3, 4]);
        expect(run.failures.map((p) => [p.failure.w, p.at])).toEqual([[1, 1], [3, 3]]);
        expect(run.segments).toEqual([{ start: 0, end: 1, position: 0 }, { start: 1, end: 3, position: 3 }]);
        const body = buildBody({ rows, rowsOffset: 0, positions: run.positions, failures: run.failures, blanks: 0, exhausted: false, total: 8, head: undefined, tail: undefined });
        expect(body.map((it) => it.kind)).toEqual(["real", "failed", "real", "real", "failed"]);
    });

    test("no failures: the positions count on from the offset, one run; nothing resident: the failure alone", () => {
        const rows = [row("a", {}), row("b", {})];
        expect(layoutRun(rows, 200, [], positionOf({ a: 200, b: 201 }))).toEqual({ positions: [200, 201], failures: [], segments: [{ start: 0, end: 2, position: 200 }] });
        const only = failed(0, 0, 199);
        expect(layoutRun([], 0, [only], positionOf({}))).toEqual({ positions: [], failures: [{ failure: only, at: 0 }], segments: [{ start: 0, end: 0, position: 0 }] });
    });
});

describe("the lens's rows (#1349)", () => {
    const positionOf = (at: Record<string, number>) => (id: string): number | undefined => at[id];

    test("each row keeps its place in the record, a row the planner added follows the row before it, and the runs of places in a row are what an author's context sees", () => {
        const rows = [row("a", {}), row("b", {}), row("x", {}), row("c", {})];
        const run = layoutLensRun(rows, positionOf({ a: 10, b: 11, c: 40 }));
        expect(run.positions).toEqual([10, 11, 12, 40]);
        expect(run.failures).toEqual([]);
        expect(run.segments).toEqual([{ start: 0, end: 3, position: 10 }, { start: 3, end: 4, position: 40 }]);
        expect(segmentOf(run.segments, 3)).toEqual({ start: 3, end: 4, position: 40 });
        expect(layoutLensRun([], positionOf({}))).toEqual({ positions: [], failures: [], segments: [{ start: 0, end: 0, position: 0 }] });
    });

    test("the body is what the lens laid out: its rows at their places, each its index among the rows drawn, its bands between, no padding", () => {
        const a = row("a", {});
        const c = row("c", {});
        const body = buildLensBody([
            { kind: "row", position: 10, row: a, hit: true },
            { kind: "band", band: { at: "reading", from: 20, to: 39, elements: 2, px: 72 } },
            { kind: "failed", failure: { w: 40, from: 40, to: 59, elements: 1, px: 36, error: "timeout" } },
            { kind: "row", position: 60, row: c, hit: false },
        ], undefined);
        expect(body.map((it) => it.kind)).toEqual(["real", "band", "failed", "real"]);
        expect(body[0]).toMatchObject({ kind: "real", position: 10, residentIndex: 0, hit: true, row: a });
        expect(body[3]).toMatchObject({ kind: "real", position: 60, residentIndex: 1, hit: false, row: c });
    });
});

describe("cells", () => {
    const en = formatters("en-US");
    const columns = indexColumns([
        { key: "start", header: "Start", sub: none, width: some("96px"), kind: variant("date", { base: none, format: none, level: none, actual: none }), dataType: null, payloadType: null, editable: true, fill: [], detailCell: none },
        { key: "qty", header: "Qty", sub: none, width: none, kind: variant("quantity", { uom: none, format: none }), dataType: null, payloadType: null, editable: true, fill: [], detailCell: none },
        { key: "n", header: "N", sub: none, width: some("bogus"), kind: variant("integer", null), dataType: null, payloadType: null, editable: true, fill: [], detailCell: none },
    ] as never);

    test("widths, display text and blanks", () => {
        expect(columns.list.map((c) => c.width)).toEqual([96, 112, 72]);
        expect(parseWidth("120")).toBe(120);
        expect(parseWidth("50%")).toBeUndefined();
        expect(cellText(cell("DateTime", utcDate(2026, 2, 16)), columns.list[0]!, en)).toBe("16 Feb 26");
        expect(cellText(cell("Float", 1200), columns.list[1]!, en)).toBe("1,200");
        expect(cellText(cell("Integer", 4n), columns.list[2]!, en)).toBe("4");
        expect(cellIsBlank(cell("Null", null))).toBe(true);
        expect(cellIsBlank(cell("String", ""))).toBe(true);
        expect(cellIsBlank(cell("Link", { from: [], to: [] }))).toBe(true);
        expect(cellIsBlank(cell("Float", 0))).toBe(false);
        expect(rowIsBlank(row("x", { start: cell("Null", null) }), columns)).toBe(true);
        expect(printLinkText({ from: [variant("identified", { key: "S1104" })], to: [] })).toBe("S1104 >");
        expect(printLinkText({ from: [], to: [variant("range", { from: "R2140", to: "R2145" })] })).toBe("R2140-R2145");
    });

    test("a number prints in the viewer's language; a date keeps the Sheet's own pattern (#852)", () => {
        const de = formatters("de-DE");
        expect(cellText(cell("Float", 1234.5), columns.list[1]!, en)).toBe("1,234.5");
        expect(cellText(cell("Float", 1234.5), columns.list[1]!, de)).toBe("1.234,5");
        expect(cellText(cell("Integer", 1234n), columns.list[2]!, de)).toBe("1.234");
        expect(cellText(cell("DateTime", utcDate(2026, 2, 16)), columns.list[0]!, de)).toBe("16 Feb 26");
    });

    test("a Float cell's text by its own tag is as East prints it, as a series' numbers are: what a column that says no format of its own shows", () => {
        expect(rawCellText(cell("Float", 12))).toBe("12.0");
        expect(rawCellText(cell("Float", 14.5))).toBe("14.5");
        expect(rawCellText(cell("Integer", 12n))).toBe("12");
        // A text column holding a Float has no format to read it by.
        const [note] = indexColumns([
            { key: "note", header: "Note", sub: none, width: none, kind: variant("text", null), dataType: null, payloadType: null, editable: true, fill: [], detailCell: none },
        ] as never).list;
        expect(cellText(cell("Float", 12), note!, en)).toBe("12.0");
        // A quantity column reads the same cell in the viewer's language, as before.
        expect(cellText(cell("Float", 12), columns.list[1]!, en)).toBe("12");
    });

    test("a trace's series (east-workspace#1728): its numbers as data in the viewer's language, between separators never their decimal one; empty, blank; 240 wide", () => {
        const [trace] = indexColumns([
            { key: "load", header: "Load", sub: none, width: none, kind: variant("trace", {
                now: none, axis: none, scale: variant("brand", null), future: variant("ghost", null), domain: none, absent: none,
            }), dataType: null, payloadType: null, editable: false, fill: [], detailCell: none },
        ] as never).list;
        expect([trace!.kind, trace!.width, trace!.editable]).toEqual(["trace", 240, false]);
        const series = cell("Series", [12, 14.5, 1234, 13]);
        // What copy puts: every digit, never grouped — `1234`, not `1,234`.
        expect(cellText(series, trace!, en)).toBe("12, 14.5, 1234, 13");
        expect(cellText(series, trace!, formatters("de-DE"))).toBe("12; 14,5; 1234; 13");
        // Kind-agnostic, as East prints each Float.
        expect(rawCellText(series)).toBe("12.0, 14.5, 1234.0, 13.0");
        expect([cellIsBlank(cell("Series", [])), cellIsBlank(series)]).toEqual([true, false]);
        expect(seriesText([], en)).toBe("");
    });
});

describe("folded columns (east-workspace#1844, A7)", () => {
    const text = (key: string) => ({
        key, header: key, sub: none, width: none, kind: variant("text", null), dataType: null, payloadType: null, editable: true, fill: [], detailCell: none, from: none, mark: none,
    });
    const all = indexColumns([text("name"), text("bank"), text("channel"), text("gain"), text("notes")] as never);
    const raw = (...keys: string[]) => keys.map((key) => all.byKey.get(key)!.raw);
    const fold = (id: string, columns: string[]): SheetFold => ({ id, header: id.toUpperCase(), columns, width: 140, kind: `${columns.length} folded` });

    test("one stand-in where the first of a fold's columns stood, none of the fold's columns, and every other column where it was", () => {
        const folded = foldColumns(all.list.map((meta) => meta.raw), [fold("wiring", ["bank", "channel", "gain"])], all)!;
        const drawn = indexColumns(folded.columns, folded.stands);
        expect(drawn.list.map((meta) => meta.key)).toEqual(["name", foldKey("wiring"), "notes"]);
        const stand = drawn.list[1]!;
        // A column of the fold's width under its header, which nothing writes.
        expect([stand.header, stand.width, stand.kind, stand.editable]).toEqual(["WIRING", 140, "stamped", false]);
        expect(stand.fold).toMatchObject({ id: "wiring", kind: "3 folded" });
        // What it stands for is the declared columns themselves, in the grid's order.
        expect(stand.fold!.columns.map((meta) => meta.key)).toEqual(["bank", "channel", "gain"]);
        expect(stand.fold!.columns.every((meta) => Object.is(meta, all.byKey.get(meta.key)))).toBe(true);
        expect(drawn.list[0]!.fold).toBeUndefined();
        expect(drawn.totalWidth).toBe(200 + 140 + 200);
    });

    test("a fold stands for the columns the grid would draw: one left out is behind none, and a fold none of whose columns is drawn makes no stand-in", () => {
        const folded = foldColumns(raw("name", "channel", "gain", "notes"), [fold("wiring", ["bank", "channel", "gain"])], all)!;
        expect(folded.columns.map((col) => col.key)).toEqual(["name", foldKey("wiring"), "notes"]);
        expect(folded.stands.get(foldKey("wiring"))!.columns.map((meta) => meta.key)).toEqual(["channel", "gain"]);
        expect(foldColumns(raw("name", "notes"), [fold("wiring", ["bank", "channel", "gain"])], all)).toBeUndefined();
        expect(foldColumns(raw("name", "notes"), [], all)).toBeUndefined();
        expect(foldColumns(raw("name", "notes"), undefined, all)).toBeUndefined();
    });

    test("two folds make two stand-ins, each where its first column stood; a column two folds name stands behind the first", () => {
        const folded = foldColumns(all.list.map((meta) => meta.raw), [fold("a", ["bank", "channel"]), fold("b", ["channel", "gain", "notes"])], all)!;
        expect(folded.columns.map((col) => col.key)).toEqual(["name", foldKey("a"), foldKey("b")]);
        expect(folded.stands.get(foldKey("a"))!.columns.map((meta) => meta.key)).toEqual(["bank", "channel"]);
        expect(folded.stands.get(foldKey("b"))!.columns.map((meta) => meta.key)).toEqual(["gain", "notes"]);
    });

    test("a fold of columns apart is one stand-in, where the first stood", () => {
        const folded = foldColumns(all.list.map((meta) => meta.raw), [fold("ends", ["bank", "notes"])], all)!;
        expect(folded.columns.map((col) => col.key)).toEqual(["name", foldKey("ends"), "channel", "gain"]);
    });

    test("a stand-in holds no cell: no row has one under its key, which reads blank", () => {
        expect(cellIsBlank(row("a", { bank: cell("String", "B1") }).cells.get(foldKey("wiring")))).toBe(true);
    });
});

describe("grouped rows (#740)", () => {
    const sub = (name: string): SheetSubRowValue => ({ code: "OP", name, chips: [], facets: [], id: "" });
    const line = (key: string, task: string, subRows: SheetSubRowValue[] = []) => ({ key, cells: new Map([["task", cell("String", task)]]), subRows });
    const group = (id: string, lines: { key: string; cells: Map<string, SheetCellValue>; subRows: SheetSubRowValue[] }[], folded = false): SheetRowValue =>
        ({ id, owned: false, locked: none, cells: new Map([["$title", cell("String", id)]]), lines, band: some({ sub: "", folded }), subRows: [] });
    const p1 = group("p1", [line("0", "Routing"), line("1", "Spraying")]);
    const p2 = group("p2", [line("0", "Inspection")], true);
    const foldedOf = (r: SheetRowValue) => r.band.type === "some" && r.band.value.folded;

    test("summaries and children occupy row space without a synthetic new-group row", () => {
        const body = buildBody({ rows: [p1, p2], rowsOffset: 0, blanks: 1, exhausted: true, total: undefined, head: undefined, tail: undefined, grouped: { foldedOf } });
        expect(body.map((it) => it.kind)).toEqual(["group", "real", "real", "blank", "group"]);
        expect(body.map((it) => ((it.kind === "real" || it.kind === "blank") && it.group !== undefined ? it.group.number : null))).toEqual([null, 1, 2, 3, null]);
        const first = body[1]!;
        expect(first.kind === "real" && first.row.id).toBe(lineId("p1", "0"));
        expect(parseLineId(lineId("p1", "0"))).toEqual({ groupId: "p1", key: "0" });
        expect(body[4]!.kind === "group" && body[4]!.folded).toBe(true);
        // Padding never manufactures a new group; zero padding hides blank children too.
        expect(buildBody({ rows: [p1], rowsOffset: 0, blanks: 1, exhausted: true, total: undefined, head: undefined, tail: undefined, grouped: { foldedOf } }).map((it) => it.kind)).toEqual(["group", "real", "real", "blank"]);
        expect(buildBody({ rows: [p1], rowsOffset: 0, blanks: 0, exhausted: true, total: undefined, head: undefined, tail: undefined, grouped: { foldedOf } }).map((it) => it.kind)).toEqual(["group", "real", "real"]);
        // A pseudo line row keeps its identity across builds, so per-row caches hold.
        const again = buildBody({ rows: [p1, p2], rowsOffset: 0, blanks: 1, exhausted: true, total: undefined, head: undefined, tail: undefined, grouped: { foldedOf } });
        expect(again[1]!.kind === "real" && first.kind === "real" && Object.is(again[1]!.row, first.row)).toBe(true);
    });

    test("under the lens the groups — the records — narrow as flat rows do: a match's band and its lines marked, bands between, no blank line (#1349)", () => {
        const body = buildLensBody([
            { kind: "band", band: { at: "reading", from: 0, to: 19, elements: 2, px: 200 } },
            { kind: "row", position: 20, row: p1, hit: true },
        ], { foldedOf });
        expect(body.map(it => it.kind)).toEqual(["band", "group", "real", "real"]);
        expect(body[1]).toMatchObject({ kind: "group", position: 20, residentIndex: 0, folded: false });
        expect(body[2]).toMatchObject({ kind: "real", position: 20, hit: true, group: { number: 1 } });
        expect(body[3]).toMatchObject({ kind: "real", position: 20, hit: true, group: { number: 2 } });
        // A group the planner added is no match until the record says so; a folded match is its band.
        const added = buildLensBody([{ kind: "row", position: 20, row: p1, hit: false }, { kind: "row", position: 21, row: p2, hit: true }], { foldedOf });
        expect(added.map(it => it.kind)).toEqual(["group", "real", "real", "group"]);
        expect(added.every(it => it.kind !== "real" || !it.hit)).toBe(true);
        expect(added[3]).toMatchObject({ kind: "group", folded: true, residentIndex: 1 });
    });

    test("an open line's sub rows hang under it, opened by hand, and proposals follow them", () => {
        const g = group("g", [line("0", "Assemble", [sub("Cut"), sub("Fit")]), line("1", "Inspect", [sub("Check")])]);
        const closed = buildBody({ rows: [g], rowsOffset: 0, blanks: 0, exhausted: true, total: undefined, head: undefined, tail: undefined, grouped: { foldedOf } });
        expect(closed.map(it => it.kind)).toEqual(["group", "real", "real"]);
        const open = buildBody({ rows: [g], rowsOffset: 0, blanks: 0, exhausted: true, total: undefined, head: undefined, tail: undefined,
            grouped: { foldedOf, subRowsOpen: (id) => (id === lineId("g", "0") ? true : undefined) } });
        expect(open.map(it => it.kind)).toEqual(["group", "real", "subRow", "subRow", "real"]);
        expect(open[3]).toMatchObject({ kind: "subRow", lineId: lineId("g", "0"), index: 1, count: 2, subRow: { name: "Fit" } });
        // Proposals under line 1 land after its open sub rows.
        const withRows = withProposals(open, 1, [{ cells: new Map(), meta: "pattern" }]);
        expect(withRows.map(it => it.kind)).toEqual(["group", "real", "subRow", "subRow", "proposal", "real"]);
    });

    test("a line write replaces its cells by key, appends a new key; removal drops keys; proposals under a line number on within the group", () => {
        const edited = withLine(p1, "1", new Map([["task", cell("String", "Wrapping")]]));
        expect(edited.lines.map((l) => l.key)).toEqual(["0", "1"]);
        expect(edited.lines[1]!.cells.get("task")).toEqual(cell("String", "Wrapping"));
        expect(withLine(p1, "+a", new Map()).lines.map((l) => l.key)).toEqual(["0", "1", "+a"]);
        expect(withoutLines(p1, new Set(["0"])).lines.map((l) => l.key)).toEqual(["1"]);
        const body = buildBody({ rows: [p1], rowsOffset: 0, blanks: 1, exhausted: true, total: undefined, head: undefined, tail: undefined, grouped: { foldedOf } });
        const withRows = withProposals(body, 2, [{ cells: new Map(), meta: "pattern" }]);
        const proposal = withRows[3]!;
        expect(proposal.kind === "proposal" && [proposal.number, proposal.grouped]).toEqual([3, true]);
    });

    test("what a row draws is what the body builds for it (#855): a group's band, its lines, their open sub rows, and a blank line only when the sheet draws one", () => {
        const g: SheetGeometry = { rowPx: 36, bandPx: 42, subRowPx: 30 };
        const tooled = group("t", [line("0", "Assemble", [sub("Cut"), sub("Fit")]), line("1", "Inspect")]);
        const openFirst = (id: string) => (id === lineId("t", "0") ? true : undefined);
        const cases: { row: SheetRowValue; blanks: number; subRowsOpen?: (id: string) => boolean | undefined; px: number }[] = [
            { row: p1, blanks: 1, px: 42 + 2 * 36 + 36 },
            // A read-only sheet draws no blank line.
            { row: p1, blanks: 0, px: 42 + 2 * 36 },
            // Folded, a group is its band.
            { row: p2, blanks: 1, px: 42 },
            { row: tooled, blanks: 0, px: 42 + 2 * 36 },
            { row: tooled, blanks: 0, subRowsOpen: openFirst, px: 42 + 2 * 36 + 2 * 30 },
        ];
        for (const { row: r, blanks, subRowsOpen, px } of cases) {
            const grouped = { foldedOf, subRowsOpen };
            expect(drawnPx(r, g, grouped, blanks)).toBe(px);
            const body = buildBody({ rows: [r], rowsOffset: 0, blanks, exhausted: true, total: undefined, head: undefined, tail: undefined, grouped });
            expect(body.reduce((sum, it) => sum + itemPx(it, g), 0)).toBe(px);
        }
        // A flat row is one row, whatever padding the sheet keeps below its rows.
        expect(drawnPx(row("a", {}), g, undefined, 18)).toBe(36);
        // The bands the paged arm and the lens draw keep a legible least height.
        expect(itemPx({ kind: "band", band: { at: "tail", from: 0, to: 0, px: 4 } }, g)).toBe(BAND_MIN_PX);
        expect(itemPx({ kind: "band", band: { at: "tail", from: 0, to: 999, px: 36_000 } }, g)).toBe(36_000);
        expect(itemPx({ kind: "failed", failure: { w: 0, from: 0, to: 199, px: 7_200, error: "timeout" } }, g)).toBe(7_200);
        // A lens band is as tall as the narrowing's rows it stands for (#1349).
        expect(itemPx({ kind: "band", band: { at: "reading", from: 0, to: 999, elements: 3, px: 3 * 36 } }, g)).toBe(108);
    });

    test("what sticks is read off the mounted rows: the band once it scrolls under the header, then an open line pushed up by its last sub row", () => {
        const g = group("g", [line("0", "Assemble"), line("1", "Inspect", [sub("Check"), sub("Seal")])]);
        const body = buildBody({ rows: [g], rowsOffset: 0, blanks: 1, exhausted: true, total: undefined, head: undefined, tail: undefined,
            grouped: { foldedOf: () => false, subRowsOpen: () => true } });
        expect(body.map(it => it.kind)).toEqual(["group", "real", "real", "subRow", "subRow", "blank"]);
        // band 40 · line 36 · line 36 · sub row 30 · sub row 30 · blank 36, scrolled by `s` under a header whose bottom is at 0.
        const heights = [40, 36, 36, 30, 30, 36];
        const boxes = (s: number): Map<number, ItemBox> => {
            const out = new Map<number, ItemBox>();
            let y = -s;
            heights.forEach((h, i) => { out.set(i, { top: y, bottom: y + h }); y += h; });
            return out;
        };
        expect(stickyRows(body, boxes(0), 0, 40, 36)).toEqual({ band: undefined, line: undefined });
        // Line 2 sits under the band while its sub rows scroll under it.
        expect(stickyRows(body, boxes(50), 0, 40, 36)).toEqual({ band: 0, line: { index: 2, top: 40 } });
        // As the last sub row leaves, the line is pushed up with it.
        expect(stickyRows(body, boxes(120), 0, 40, 36)).toEqual({ band: 0, line: { index: 2, top: 16 } });
        // A line brought to sit exactly under the band is in view — it does not stick.
        expect(stickyRows(body, boxes(36), 0, 40, 36)).toEqual({ band: 0, line: undefined });
    });

    describe("loose rows between the groups (#846)", () => {
        const brief = row("brief", { task: cell("String", "Review") });
        const handover = row("handover", { task: cell("String", "Hand over") });

        test("a loose row is one plain row — no band, no lines, no blank line — numbered in the groups' sequence and counted among the loose rows drawn", () => {
            const body = buildBody({ rows: [brief, p1, handover], rowsOffset: 0, blanks: 1, exhausted: true, total: undefined, head: undefined, tail: undefined, grouped: { foldedOf } });
            expect(body.map((it) => it.kind)).toEqual(["real", "group", "real", "real", "blank", "real"]);
            expect(body[0]).toMatchObject({ kind: "real", position: 0, residentIndex: 0, loose: 0, row: brief });
            expect(body[5]).toMatchObject({ kind: "real", position: 2, residentIndex: 2, loose: 1, row: handover });
            expect(body[0]!.kind === "real" && body[0]!.group).toBeUndefined();
            // A line belongs to its group: it is no loose row.
            expect(body[2]!.kind === "real" && body[2]!.loose).toBeUndefined();
            // The lens (#1349): the first loose row one the narrowing does not keep, the second a match — the first loose
            // row drawn, as the rows drawn are what its context counts among.
            const lensed = buildLensBody([
                { kind: "row", position: 1, row: p1, hit: true },
                { kind: "row", position: 2, row: handover, hit: true },
            ], { foldedOf });
            expect(lensed.map((it) => it.kind)).toEqual(["group", "real", "real", "real"]);
            expect(lensed[3]).toMatchObject({ kind: "real", position: 2, residentIndex: 1, loose: 0, hit: true });
            // It draws one row, whatever the groups keep below their lines.
            expect(drawnPx(brief, { rowPx: 36, bandPx: 42, subRowPx: 30 }, { foldedOf }, 1)).toBe(36);
        });

        test("no band sticks over a loose row — the walk up to a band stops at it", () => {
            const body = buildBody({ rows: [p1, handover], rowsOffset: 0, blanks: 0, exhausted: true, total: undefined, head: undefined, tail: undefined, grouped: { foldedOf: () => false } });
            expect(body.map((it) => it.kind)).toEqual(["group", "real", "real", "real"]);
            // band 40 · line 36 · line 36 · the loose row 36, scrolled by `s` under a header whose bottom is at 0.
            const heights = [40, 36, 36, 36];
            const boxes = (s: number): Map<number, ItemBox> => {
                const out = new Map<number, ItemBox>();
                let y = -s;
                heights.forEach((h, i) => { out.set(i, { top: y, bottom: y + h }); y += h; });
                return out;
            };
            // A line of p1 under the header: its band sticks.
            expect(stickyRows(body, boxes(50), 0, 40, 36)).toEqual({ band: 0, line: undefined });
            // The loose row under the header: no band stands for it.
            expect(stickyRows(body, boxes(113), 0, 40, 36)).toEqual({ band: undefined, line: undefined });
        });
    });
});
