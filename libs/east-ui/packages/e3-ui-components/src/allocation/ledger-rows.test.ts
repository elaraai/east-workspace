/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * The ledger's rows (#2096), over views the stock's own arithmetic makes: a row a resource, an open one's moves under it with
 * what is there after each, what moved in all, how full a meter is, and the row a selection is at.
 */
import { describe, expect, test } from "vitest";
import { variant } from "@elaraai/east";
import { ledgerKey, ledgerPlace, ledgerRows, ledgerTotals, meterFill, sameMost, type LedgerRow } from "./ledger-rows.js";
import { stockView, type StockMove, type StockView } from "./stock.js";

const at = (hour: number) => new Date(Date.UTC(2027, 4, 11, 0, hour * 60));
const bins = Array.from({ length: 6 }, (_, i) => ({ from: at(i * 4), to: at((i + 1) * 4) }));
const move = (resource: string, hour: number, quantity: number, flow: "in" | "out", kind: string, booking: string): StockMove =>
    ({ resource, at: at(hour), quantity, flow: variant(flow, null), kind, booking, label: booking });
const view = (quantity: number, moves: StockMove[]): StockView => stockView({ stock: { at: at(0), quantity }, max: 60, bins, moves });
const NONE: ReadonlySet<string> = new Set();
/** A has two moves, B none, and C keeps no stock. */
const views = new Map([["A", view(16, [move("A", 9.5, 24, "in", "ins", "7"), move("A", 10, 10, "out", "outs", "7")])], ["B", view(5, [])]]);
const shape = (rows: readonly LedgerRow[]) => rows.map(row => row.kind === "resource" ? [row.key, row.open, row.moves] : row.kind === "before" ? ["before", row.resource, row.quantity]
    : ["move", row.resource, row.move.kind, row.move.booking, row.after, row.last]);

describe("the ledger's rows", () => {
    test("closed, one a resource in the order given, each with how many moves it has", () => {
        expect(shape(ledgerRows(["B", "A", "C"], NONE, views))).toEqual([["B", false, 0], ["A", false, 2], ["C", false, 0]]);
    });
    test("open, what was there before anything moved, then each move in time order with what is there after it", () => {
        expect(shape(ledgerRows(["A", "B"], new Set(["A"]), views))).toEqual([
            ["A", true, 2], ["before", "A", 16], ["move", "A", "ins", "7", 40, false], ["move", "A", "outs", "7", 30, true], ["B", false, 0],
        ]);
    });
    test("one with no moves, or no stock, opens to nothing and does not say it is open", () => {
        expect(shape(ledgerRows(["B", "C"], new Set(["B", "C"]), views))).toEqual([["B", false, 0], ["C", false, 0]]);
    });
    test("no two rows share a key, though two kinds' bookings do", () => {
        const keys = ledgerRows(["A", "B"], new Set(["A"]), views).map(ledgerKey);
        expect(new Set(keys).size).toBe(keys.length);
    });
});

describe("what moved in all", () => {
    test("what landed and what was drawn, and how many moves each kind made, in the order each first moves", () => {
        const totals = ledgerTotals(view(16, [move("A", 9, 24, "in", "ins", "1"), move("A", 8, 4, "out", "outs", "1"), move("A", 12, 6, "out", "outs", "2")]));
        expect([totals.in, totals.out, [...totals.kinds]]).toEqual([24, 10, [["outs", 2], ["ins", 1]]]);
    });
    test("nothing moved: none in, none out, no kind", () => {
        const totals = ledgerTotals(views.get("B")!);
        expect([totals.in, totals.out, totals.kinds.size]).toEqual([0, 0, 0]);
    });
});

describe("the meter", () => {
    test("is what is there of the most, never under nothing nor over full; with no most, full of anything", () => {
        expect([[15, 60], [60, 60], [64, 60], [-3, 60], [0, 0], [4, 0]].map(([value, max]) => meterFill(value!, max!))).toEqual([0.25, 1, 1, 0, 0, 1]);
    });
    test("is headed by the most the resources share, where they do", () => {
        expect(sameMost([{ max: 60 }, { max: 60 }])).toBe(60);
        expect(sameMost([{ max: 60 }, { max: 40 }])).toBeUndefined();
        expect(sameMost([])).toBeUndefined();
    });
});

describe("the row a selection is at", () => {
    const open = ledgerRows(["B", "A"], new Set(["A"]), views), closed = ledgerRows(["B", "A"], NONE, views);
    test("a booking's own move on an open resource, else the resource; the first of them that shows", () => {
        expect(ledgerPlace(open, ["A"], { kind: "outs", id: "7" })).toBe(4);
        expect(ledgerPlace(open, ["A"], { kind: "ins", id: "7" })).toBe(3);
        expect(ledgerPlace(closed, ["A"], { kind: "ins", id: "7" })).toBe(1);
        expect(ledgerPlace(open, ["Z", "B"], undefined)).toBe(0);
    });
    test("none where no resource of its shows, or it is on none", () => {
        expect(ledgerPlace(open, ["Z"], undefined)).toBe(-1);
        expect(ledgerPlace(open, [], { kind: "ins", id: "7" })).toBe(-1);
    });
});
