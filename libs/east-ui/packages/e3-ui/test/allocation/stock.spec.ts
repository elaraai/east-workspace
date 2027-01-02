/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's stock arithmetic (`Allocation.stock`), held to its four
 * rules — a bin's figure, one instant, a booking being moved, the opening from
 * the count — and, over the warehouse's month, to the design's mock: every
 * figure and every word expected of it here is the mock's own answer over the
 * same bookings. The warehouse's fit is run as e3 runs it, its bookings'
 * indexes built as e3 builds them.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    DateTimeType, East, IntegerType, SortedMap, StringType, compareFor, equalFor, none, printFor, some, variant, type EastIR, type EastType, type ValueTypeOf,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { Allocation } from "@elaraai/e3-ui";
import { indexEntries } from "../index-entries.js";
import * as ex from "./stock.examples.js";
import {
    DRAWN, LANDS, warehouseCounted, warehouseDay, warehouseDeliveries, warehouseDeliveryRows, warehouseMoves, warehouseRunRows, warehouseRuns, warehouseShelfFit, warehouseShelfRows,
} from "./warehouse.js";

describeEast("Allocation.stock — each function's example", test => {
    Assert.examples(test, {
        allocationStockOpening: ex.allocationStockOpening, allocationStockCourse: ex.allocationStockCourse, allocationStockFigures: ex.allocationStockFigures,
        allocationStockReadings: ex.allocationStockReadings, allocationStockRule: ex.allocationStockRule, allocationStockAnswer: ex.allocationStockAnswer,
        allocationStockByNumber: ex.allocationStockByNumber,
    });
}, { platformFns: TestImpl });

const { Fit, StockCourse, StockFitContext, StockFitResult, StockReading } = Allocation.Types;
const StockFitRequest = Allocation.Types.StockFitRequest();
type Move = ValueTypeOf<typeof Allocation.Types.StockMove>;
type Request = ValueTypeOf<typeof StockFitRequest>;
type Candidate = Request["candidates"][number];
type Context = ValueTypeOf<typeof StockFitContext>;
type Result = ValueTypeOf<typeof StockFitResult>;
const byString = compareFor(StringType), sameKey = equalFor(StringType);
const byDate = compareFor(DateTimeType);
const sameCourse = equalFor(StockCourse);
const sameFit = equalFor(Fit), printFit = printFor(Fit);

const opening = East.compile(Allocation.stock.opening, []);
const course = East.compile(Allocation.stock.course, []);
const figures = East.compile(Allocation.stock.figures, []);
const readings = East.compile(Allocation.stock.readings(), []);
const rule = East.compile(Allocation.stock.rule, []);
const answered = East.compile(East.function([StockFitRequest, StockFitContext], StockFitResult, ($, request, context) => {
    const answer = $.const(Allocation.stock.answer());
    const judge = $.const(Allocation.stock.rule);
    return answer(request, context, judge, "ranked");
}), []);

/** An instant of May 2027: a day and a time of day. */
const on = (day: number, time = "00:00"): Date => new Date(`2027-05-${String(day).padStart(2, "0")}T${time}:00Z`);
/** A landing on S-1, and a draw from it. */
const lands = (booking: string, at: Date, quantity: number): Move => ({ resource: "S-1", at, quantity, flow: variant("in", null), kind: "ins", booking, label: `I-${booking}` });
const drawn = (booking: string, at: Date, quantity: number): Move => ({ resource: "S-1", at, quantity, flow: variant("out", null), kind: "outs", booking, label: `O-${booking}` });
/** What a fit read of S-1, holding 40 at most, and counted at 10 as Mon 10 starts unless said otherwise. */
const read = (moves: Move[], counted = { at: on(10), quantity: 10 }): Context => ({
    stocks: new SortedMap([["S-1", counted]], byString), most: new SortedMap([["S-1", 40]], byString), moves, unit: "pal",
});
const placed = (at: Date, quantity: number, moved: Partial<Candidate> = {}): Candidate => ({ booking: none, request: some("X"), label: "X", resource: "S-1", quantity, at, from: none, ...moved });
const asking = (flow: "in" | "out", ...candidates: Candidate[]): Request => ({
    ask: "1", day: on(11), kind: flow === "in" ? "ins" : "outs", flow: variant(flow, null), candidates, scope: new SortedMap([], byString),
});
/** A verdict in short: its words, or a refusal's. */
const said = (result: Result, index = 0n): string => {
    const fit = result.fits.get(index);
    return fit === undefined ? "not offered" : fit.type === "fits" ? fit.value.why : `✗ ${fit.value.reason}`;
};

describe("rule 1 — a bin's figure is the most the resource has in it", () => {
    const moves = [lands("1", on(11, "09:30"), 12), drawn("2", on(11, "09:45"), 8), drawn("3", on(11, "16:00"), 5)];
    const day = course(10, moves, on(11), on(12));

    test("what lands counts from its bin on, and what is drawn comes off after its bin, whatever the bins' size", () => {
        const bins = (...times: string[]) => times.slice(1).map((to, i) => ({ from: on(11, times[i]), to: on(11, to) }));
        assert.deepEqual(figures(day, bins("00:00", "08:00", "12:00", "16:00", "20:00")), [10, 22, 14, 14]);
        assert.deepEqual(figures(day, bins("09:00", "09:30", "10:00", "10:30")), [10, 22, 14]);
        assert.deepEqual(figures(day, [{ from: on(11), to: on(12) }]), [22]);
        assert.deepEqual(figures(day, []), []);
    });
});

describe("rule 2 — one instant", () => {
    const at = on(11, "10:00");

    test("what lands comes before what is drawn, then by booking, in whatever order the moves are given", () => {
        const moves = [drawn("1", at, 5), lands("9", at, 3), lands("2", at, 4), drawn("0", at, 6)];
        const expected = [["I-2", 10, 14], ["I-9", 14, 17], ["O-0", 17, 11], ["O-1", 11, 6]];
        for (const given of [moves, [...moves].reverse()]) {
            assert.deepEqual(course(10, given, on(11), on(12)).steps.map((step) => [step.move.label, step.before, step.after]), expected);
        }
        assert.ok(sameCourse(course(10, moves, on(11), on(12)), course(10, [...moves].reverse(), on(11), on(12))));
    });

    test("a landing and a draw at one instant: the draw finds what lands", () => {
        assert.equal(said(answered(asking("out", placed(at, 12)), read([lands("1", at, 4)]))), "has 14 pal at 10:00 · leaves 2");
    });

    test("a candidate comes after the others of its flow, and one that lands before what is drawn", () => {
        const context = read([lands("zz", at, 4), drawn("aa", at, 3)]);
        const [landing] = readings(asking("in", placed(at, 5)), context), [draw] = readings(asking("out", placed(at, 5)), context);
        assert.deepEqual([landing!.before, landing!.highest, landing!.lowest], [14, 19, 16]);
        assert.deepEqual([draw!.before, draw!.highest, draw!.lowest], [11, 6, 6]);
    });
});

describe("rule 3 — a booking being moved is not also standing where it was", () => {
    const own = { booking: some("5"), from: some("S-1") };

    test("a landing set later that day, and one set to another day, find the resource without it", () => {
        const context = read([lands("5", on(11, "08:00"), 12)]);
        const found = readings(asking("in", placed(on(11, "08:00"), 12, own), placed(on(11, "12:00"), 12, own), placed(on(13), 12, own)), context);
        assert.deepEqual(found.map((reading) => [reading.before, reading.highest]), [[10, 22], [10, 22], [10, 22]]);
        assert.deepEqual(answered(asking("in", placed(on(13), 12, own)), context).fits.get(0n), variant("fits", { score: 18, why: "has 10 pal at 00:00 · room for 30", warn: none }));
    });

    test("a draw moved along its day takes its own quantity once", () => {
        const context = read([drawn("5", on(11, "08:00"), 9)]);
        assert.deepEqual([said(answered(asking("out", placed(on(11, "15:00"), 9, own)), context)), said(answered(asking("out", placed(on(11, "15:00"), 9)), context))],
            ["has 10 pal at 15:00 · leaves 1", "✗ only 1 pal at 15:00"]);
    });

    test("only its own allocation moves: another kind's booking of the same key stands, and so does its own from elsewhere", () => {
        const context = read([lands("5", on(11, "08:00"), 12), drawn("5", on(11, "09:00"), 4)]);
        assert.equal(readings(asking("in", placed(on(11, "12:00"), 12, own)), context)[0]!.before, 6);
        assert.equal(readings(asking("in", placed(on(11, "12:00"), 12, { booking: some("5"), from: some("S-2") })), context)[0]!.before, 18);
        assert.equal(readings(asking("in", placed(on(11, "12:00"), 12, { booking: some("5") })), context)[0]!.before, 18);
    });

    test("a landing set later is refused where a draw had counted on it, naming the first, on whichever day it is", () => {
        const context = read([lands("5", on(11, "08:00"), 12), drawn("1", on(11, "10:00"), 6), drawn("2", on(11, "13:00"), 9), drawn("3", on(12, "07:00"), 5)]);
        const later = (at: Date) => said(answered(asking("in", placed(at, 12, own)), context));
        assert.equal(later(on(11, "09:00")), "has 10 pal at 09:00 · room for 30");
        assert.equal(later(on(11, "12:00")), "has 4 pal at 12:00 · room for 36");
        assert.equal(later(on(11, "14:00")), "✗ O-2 needs it at 13:00");
        assert.equal(later(on(14)), "✗ O-2 needs it at 13:00");
        // Without Tue 11's second draw, the first it leaves short is the next day's: between the two, on neither's own day.
        const next = read(context.moves.filter((move) => !sameKey(move.booking, "2")).concat(drawn("4", on(12, "09:00"), 1)));
        assert.equal(said(answered(asking("in", placed(on(14), 12, own)), next)), "✗ O-3 needs it at 07:00");
    });

    test("a draw already short before it lands is not one it leaves short", () => {
        const context = read([drawn("1", on(11, "06:00"), 14), lands("5", on(11, "08:00"), 12)]);
        assert.equal(said(answered(asking("in", placed(on(11, "12:00"), 12, own)), context)), "has -4 pal at 12:00 · room for 44");
    });
});

describe("rule 4 — the opening, from the count over the moves as they stand", () => {
    const moves = [lands("1", on(9, "08:00"), 7), drawn("2", on(10, "08:00"), 3), lands("3", on(11, "08:00"), 12), drawn("4", on(12, "08:00"), 5), lands("5", on(14, "08:00"), 2)];
    /** What S-1 has as each day opens, 9 to 15 May: the same whatever day it was counted on. */
    const DAYS = [9, 10, 11, 12, 13, 14, 15], HAS = [10, 17, 14, 26, 21, 21, 23];

    test("a count before, inside and after the period gives the same openings: on from it, and back from it", () => {
        for (const [i, counted] of DAYS.entries()) {
            assert.deepEqual(DAYS.map((day) => opening({ at: on(counted), quantity: HAS[i]! }, moves, on(day))), HAS, `counted on ${counted} May`);
        }
    });

    test("a move at the count's own instant comes after the count, and one at the instant asked about after the opening", () => {
        assert.equal(opening({ at: on(9, "08:00"), quantity: 10 }, moves, on(10)), 17);
        assert.equal(opening({ at: on(9), quantity: 10 }, moves, on(9, "08:00")), 10);
        assert.equal(opening({ at: on(10), quantity: 17 }, moves, on(9, "08:00")), 10);
    });

    test("a candidate is never in it: a day before the count is worked back over the moves as they stand, the moved booking's own among them", () => {
        const own = { booking: some("1"), from: some("S-1") };
        const [reading] = readings(asking("in", placed(on(9, "12:00"), 7, own)), read(moves, { at: on(10), quantity: 17 }));
        assert.equal(reading!.before, 10, "the 17 counted held its 7, which had landed");
        assert.equal(readings(asking("in", placed(on(9, "12:00"), 6)), read(moves, { at: on(10), quantity: 17 }))[0]!.before, 17);
    });

    test("a candidate on a resource nobody counted has no reading, and is not offered", () => {
        const request = asking("in", placed(on(11), 1, { resource: "S-9" }), placed(on(11), 1));
        assert.deepEqual(readings(request, read([])).map((reading) => reading.index), [1n]);
        assert.deepEqual([said(answered(request, read([])), 0n), said(answered(request, read([])), 1n)], ["not offered", "has 10 pal at 00:00 · room for 30"]);
    });
});

describe("the built-in rule: more than the most, too little there, and a later draw left short", () => {
    const reading = (flow: "in" | "out", change: Partial<ValueTypeOf<typeof StockReading>>) => rule({
        index: 0n, resource: "S-1", flow: variant(flow, null), at: on(11, "09:30"), quantity: 10, most: 40, before: 12, highest: 22, lowest: 22, needs: none, ...change,
    }, "pal");
    const is = (actual: ValueTypeOf<typeof Fit>, expected: ValueTypeOf<typeof Fit>) => assert.ok(sameFit(actual, expected), printFit(actual));

    test("what lands", () => {
        is(reading("in", {}), variant("fits", { score: 18, why: "has 12 pal at 09:30 · room for 28", warn: none }));
        is(reading("in", { highest: 40 }), variant("fits", { score: 0, why: "has 12 pal at 09:30 · room for 10", warn: none }));
        is(reading("in", { highest: 44 }), variant("refused", { group: "Over max", reason: "over max by 4 pal", measure: variant("amount", { lead: "by", value: 4 }) }));
        is(reading("in", { needs: some({ label: "O-2", at: on(11, "12:00") }) }), variant("refused", { group: "Needed later", reason: "O-2 needs it at 12:00", measure: variant("none", null) }));
    });

    test("what is drawn", () => {
        is(reading("out", {}), variant("fits", { score: 2, why: "has 12 pal at 09:30 · leaves 2", warn: none }));
        is(reading("out", { before: 6 }), variant("refused", { group: "Too little", reason: "only 6 pal at 09:30", measure: variant("amount", { lead: "by", value: 4 }) }));
        is(reading("out", { before: 0 }), variant("refused", { group: "Too little", reason: "nothing there at 09:30", measure: variant("amount", { lead: "by", value: 10 }) }));
        is(reading("out", { needs: some({ label: "O-2", at: on(11, "12:00") }) }), variant("refused", { group: "Needed later", reason: "O-2 needs it at 12:00", measure: variant("none", null) }));
    });

    test("an app's own rule takes its place, over the same readings", () => {
        const half = East.compile(East.function([StockFitRequest, StockFitContext], StockFitResult, ($, request, context) => {
            const answer = $.const(Allocation.stock.answer());
            return answer(request, context, East.function([StockReading, StringType], Fit, ($2, r, unit) => {
                const ready = $2.const(Allocation.stock.rule);
                $2.if(East.greater(r.quantity, r.most.divide(2.0)), ($3) => { $3.return(variant("refused", { group: "Too much", reason: "more than half a shelf", measure: variant("none", null) })); });
                return ready(r, unit);
            }), "by our own rule");
        }), []);
        const result = half(asking("in", placed(on(11), 21), placed(on(11), 20)), read([]));
        assert.deepEqual([result.ask, result.basis, said(result, 0n), said(result, 1n)], ["1", "by our own rule", "✗ more than half a shelf", "has 10 pal at 00:00 · room for 30"]);
    });
});

// ============================================================================
// The warehouse's month, as the design's mock has it
// ============================================================================

describe("the warehouse's month", () => {
    const movesOf = East.compile(warehouseMoves, []);
    const moves = [...[...warehouseDeliveryRows].flatMap(([key, row]) => movesOf(LANDS, key, row)), ...[...warehouseRunRows].flatMap(([key, row]) => movesOf(DRAWN, key, row))];
    const shelves = [...warehouseShelfRows.keys()];
    const month: Context = {
        stocks: new SortedMap([...warehouseShelfRows].map(([key, shelf]) => [key, { at: shelf.countedAt, quantity: shelf.counted }] as const), byString),
        most: new SortedMap([...warehouseShelfRows].map(([key, shelf]) => [key, shelf.max] as const), byString), moves, unit: "pal",
    };
    /** A booking's one allocation asked about on every shelf, at its own time. */
    const everywhere = (move: Move): Request => ({
        ask: move.booking, day: new Date(Math.floor(move.at.getTime() / 86_400_000) * 86_400_000), kind: move.kind, flow: move.flow, scope: new SortedMap([], byString),
        candidates: shelves.map((resource) => ({ booking: some(move.booking), request: some(move.label), label: move.label, resource, quantity: move.quantity, at: move.at, from: some(move.resource) })),
    });
    const moveOf = (booking: string) => moves.find((move) => sameKey(move.booking, booking))!;

    test("a shelf's own time counts where it is later than the booking's start; one before it, as a booking moved later leaves it, counts from the start", () => {
        const row = warehouseDeliveryRows.get("3102")!;
        const landing = (lands: [string, Date][]) => movesOf(LANDS, "3102", { ...row, lands: new SortedMap(lands, byString) }).map(({ at }) => at);
        assert.deepEqual([landing([]), landing([["S-A2", on(11, "14:00")]]), landing([["S-A2", on(11, "08:00")]])], [[on(11, "09:30")], [on(11, "14:00")], [on(11, "09:30")]]);
    });

    test("Tue 11 on two shelves, in 4 hour bins", () => {
        const bins = [0, 4, 8, 12, 16, 20].map((hour) => ({ from: new Date(warehouseDay.getTime() + hour * 3_600_000), to: new Date(warehouseDay.getTime() + (hour + 4) * 3_600_000) }));
        const drawnOn = (shelf: string) => {
            const mine = moves.filter((move) => sameKey(move.resource, shelf));
            return figures(course(opening(month.stocks.get(shelf)!, mine, warehouseDay), mine, warehouseDay, on(12)), bins);
        };
        assert.deepEqual([drawnOn("S-A2"), drawnOn("S-B1")], [[16, 16, 40, 22, 16, 16], [8, 38, 24, 24, 4, 4]]);
    });

    test("D-4466's 24 pallets on every shelf, and U-7101's 12 from every one", () => {
        const verdicts = (booking: string) => { const result = answered(everywhere(moveOf(booking)), month); return shelves.map((_, i) => said(result, BigInt(i))); };
        assert.deepEqual(verdicts("3102"), [
            "has 10 pal at 09:30 · room for 50", "has 16 pal at 09:30 · room for 44", "has 0 pal at 09:30 · room for 54", "has 0 pal at 09:30 · room for 44",
            "has 24 pal at 09:30 · room for 36", "has 4 pal at 09:30 · room for 56", "✗ over max by 2 pal", "has 0 pal at 09:30 · room for 38",
            "has 14 pal at 09:30 · room for 46", "has 6 pal at 09:30 · room for 44", "has 9 pal at 09:30 · room for 51", "has 0 pal at 09:30 · room for 52",
        ]);
        assert.deepEqual(verdicts("5101"), [
            "has 22 pal at 07:00 · leaves 10", "has 16 pal at 07:00 · leaves 4", "✗ nothing there at 07:00", "✗ nothing there at 07:00",
            "✗ U-7109 needs it at 13:00", "✗ only 4 pal at 07:00", "has 20 pal at 07:00 · leaves 8", "✗ nothing there at 07:00",
            "✗ nothing there at 07:00", "✗ only 6 pal at 07:00", "✗ only 9 pal at 07:00", "✗ nothing there at 07:00",
        ]);
    });

    test("every booking of the month asked on every shelf: 6,468 placements, each group of refusals as the mock counts it, and every booking fits where it stands", () => {
        const counts = new Map<string, number>();
        for (const move of moves) {
            const result = answered(everywhere(move), month);
            for (const [index, fit] of result.fits) {
                const group = fit.type === "fits" ? "fits" : fit.value.group;
                counts.set(group, (counts.get(group) ?? 0) + 1);
                if (sameKey(shelves[Number(index)]!, move.resource)) assert.equal(fit.type, "fits", `${move.label} on ${move.resource}`);
            }
        }
        assert.deepEqual([...counts].sort(([a], [b]) => byString(a, b)), [["Needed later", 599], ["Over max", 18], ["Too little", 1_412], ["fits", 4_439]]);
    });

    test("the warehouse's fit on e3 reads the same: its bookings through their time indexes, from the counts to the days asked about", () => {
        const body = (warehouseShelfFit.body as EastIR<EastType[], EastType>).compile([]) as unknown as (...inputs: unknown[]) => Result;
        const fit = (request: Request, deliveries: ReadonlyMap<string, unknown> = warehouseDeliveryRows) => body(
            indexEntries(warehouseDeliveries, warehouseDeliveries.indexes.warehouse_deliveries_by_time, deliveries).entries, deliveries,
            indexEntries(warehouseRuns, warehouseRuns.indexes.warehouse_runs_by_time, warehouseRunRows).entries, warehouseRunRows, warehouseShelfRows, request);
        const sameFits = equalFor(StockFitResult.fields.fits);
        for (const booking of ["3102", "5101"]) {
            const request = everywhere(moveOf(booking)), result = fit(request);
            assert.ok(sameFits(result.fits, answered(request, month).fits), booking);
            assert.deepEqual([result.ask, result.basis], [booking, "ranked by the room or the stock it leaves"]);
        }
        // D-4466 set to land at 14:00, as an unsaved edit lays it: U-7104, which draws 18 at 10:00, finds only the 16 there were.
        const later = new SortedMap<string, unknown>([...warehouseDeliveryRows], byString);
        later.set("3102", { ...warehouseDeliveryRows.get("3102")!, lands: new SortedMap([["S-A2", on(11, "14:00")]], byString) });
        const run: Request = { ...everywhere(moveOf("5102")), candidates: everywhere(moveOf("5102")).candidates.slice(1, 2) };
        assert.deepEqual([said(fit(run)), said(fit(run, later))], ["has 40 pal at 10:00 · leaves 22", "✗ only 16 pal at 10:00"]);
        const landing: Request = { ...everywhere(moveOf("3102")), candidates: [{ ...everywhere(moveOf("3102")).candidates[1]!, at: on(11, "14:00") }] };
        assert.equal(said(fit(landing)), "✗ U-7104 needs it at 10:00");
    });

    test("the shelves were counted as the month starts, and none is ever drawn below nothing", () => {
        for (const shelf of shelves) {
            const mine = moves.filter((move) => sameKey(move.resource, shelf));
            assert.equal(byDate(month.stocks.get(shelf)!.at, warehouseCounted), 0);
            assert.ok(course(month.stocks.get(shelf)!.quantity, mine, warehouseCounted, on(31, "23:59")).steps.every((step) => step.after >= 0), shelf);
        }
    });
});

test("the stock fit's types and parts are made over the bookings' key type, and refuse what is no `{ key }`", () => {
    const request = Allocation.Types.StockFitRequest({ key: IntegerType });
    assert.ok(sameKey(request.fields.ask.type, "String"));
    for (const [made, where] of [
        [() => Allocation.Types.StockCandidate(IntegerType as never), "Allocation.Types.StockCandidate"], [() => Allocation.Types.StockFitRequest(IntegerType as never), "Allocation.Types.StockFitRequest"],
        [() => Allocation.stock.readings(IntegerType as never), "Allocation.stock.readings"], [() => Allocation.stock.answer(IntegerType as never), "Allocation.stock.answer"],
    ] as const) {
        assert.throws(made, { message: `${where}: takes nothing, or { key: IntegerType } — the bookings' key type, for bookings keyed by other than String` });
    }
});
