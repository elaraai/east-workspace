/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/**
 * The Allocation's stock arithmetic (`Allocation.stock`), one function an
 * example, over one shelf: counted at 20 as Tue 11 May 2027 starts, 12 landing
 * on it at 09:00 and 18 drawn from it at 12:00.
 */
import { ArrayType, East, FloatType, IntegerType, example, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Allocation } from "@elaraai/e3-ui";

export const allocationStockOpening = example({
    description: "Allocation.stock.opening: what a resource has at an instant, from what it was last counted at and the moves on it — on from the count at 13:00, after the landing and the draw, and back from it as Mon 10 starts, before the 8 that landed that day",
    keywords: ["Allocation", "Allocation.stock.opening", "stock", "count", "opening", "Allocation.Types.Stock", "Allocation.Types.StockMove", "on hand"],
    fn: East.function([], ArrayType(FloatType), ($) => {
        const openingOf = $.const(Allocation.stock.opening);
        const counted = $.const({ at: new Date("2027-05-11T00:00:00Z"), quantity: 20.0 }, Allocation.Types.Stock);
        const moves = $.const([
            { resource: "S-1", at: new Date("2027-05-10T09:00:00Z"), quantity: 8.0, flow: variant("in", null), kind: "deliveries", booking: "3100", label: "D-1" },
            { resource: "S-1", at: new Date("2027-05-11T09:00:00Z"), quantity: 12.0, flow: variant("in", null), kind: "deliveries", booking: "3101", label: "D-2" },
            { resource: "S-1", at: new Date("2027-05-11T12:00:00Z"), quantity: 18.0, flow: variant("out", null), kind: "runs", booking: "5101", label: "U-1" },
        ], ArrayType(Allocation.Types.StockMove));
        const after = $.const(openingOf(counted, moves, new Date("2027-05-11T13:00:00Z")));
        const before = $.const(openingOf(counted, moves, new Date("2027-05-10T00:00:00Z")));
        return [after, before];
    }), inputs: [], returns: [14.0, 12.0],
});

export const allocationStockCourse = example({
    description: "Allocation.stock.course: a resource's stock over a day, before and after each move in time order — 20 as the day opens, 32 once 12 land at 09:00, 14 once 18 are drawn at 12:00",
    keywords: ["Allocation", "Allocation.stock.course", "stock", "course", "steps", "before", "after", "Allocation.Types.StockCourse", "Allocation.Types.StockStep"],
    fn: East.function([], ArrayType(FloatType), ($) => {
        const courseOf = $.const(Allocation.stock.course);
        const moves = $.const([
            { resource: "S-1", at: new Date("2027-05-11T12:00:00Z"), quantity: 18.0, flow: variant("out", null), kind: "runs", booking: "5101", label: "U-1" },
            { resource: "S-1", at: new Date("2027-05-11T09:00:00Z"), quantity: 12.0, flow: variant("in", null), kind: "deliveries", booking: "3101", label: "D-2" },
        ], ArrayType(Allocation.Types.StockMove));
        const course = $.const(courseOf(20.0, moves, new Date("2027-05-11T00:00:00Z"), new Date("2027-05-12T00:00:00Z")));
        return course.steps.map((_$2, step) => step.after);
    }), inputs: [], returns: [32.0, 14.0],
});

export const allocationStockFigures = example({
    description: "Allocation.stock.figures: the figure in each bin of a course, the most the resource has in it — what lands counts from its bin on, and what is drawn comes off after its bin: 20 to 08:00, 32 in the bin 12 land in and in the one 18 are drawn in, 14 after",
    keywords: ["Allocation", "Allocation.stock.figures", "stock", "bins", "figure", "Allocation.Types.Interval", "every", "bar"],
    fn: East.function([], ArrayType(FloatType), ($) => {
        const courseOf = $.const(Allocation.stock.course);
        const figuresOf = $.const(Allocation.stock.figures);
        const moves = $.const([
            { resource: "S-1", at: new Date("2027-05-11T09:00:00Z"), quantity: 12.0, flow: variant("in", null), kind: "deliveries", booking: "3101", label: "D-2" },
            { resource: "S-1", at: new Date("2027-05-11T12:00:00Z"), quantity: 18.0, flow: variant("out", null), kind: "runs", booking: "5101", label: "U-1" },
        ], ArrayType(Allocation.Types.StockMove));
        const course = $.const(courseOf(20.0, moves, new Date("2027-05-11T00:00:00Z"), new Date("2027-05-12T00:00:00Z")));
        const bins = $.const([
            { from: new Date("2027-05-11T04:00:00Z"), to: new Date("2027-05-11T08:00:00Z") }, { from: new Date("2027-05-11T08:00:00Z"), to: new Date("2027-05-11T12:00:00Z") },
            { from: new Date("2027-05-11T12:00:00Z"), to: new Date("2027-05-11T16:00:00Z") }, { from: new Date("2027-05-11T16:00:00Z"), to: new Date("2027-05-11T20:00:00Z") },
        ], ArrayType(Allocation.Types.Interval));
        return figuresOf(course, bins);
    }), inputs: [], returns: [20.0, 32.0, 32.0, 14.0],
});

export const allocationStockReadings = example({
    description: "Allocation.stock.readings(): what a placement finds on its resource, and leaves for the rest of its day — a run drawing 16 at 10:00 finds the 32 there, and leaves the draw of 18 at 12:00 short",
    keywords: ["Allocation", "Allocation.stock.readings", "stock", "fit", "Allocation.Types.StockReading", "Allocation.Types.StockCandidate", "needs", "before", "highest", "lowest"],
    fn: East.function([], ArrayType(Allocation.Types.StockReading), ($) => {
        const readingsOf = $.const(Allocation.stock.readings());
        const request = $.const({
            ask: "1", day: new Date("2027-05-11T00:00:00Z"), kind: "runs", flow: variant("out", null), scope: new Map(),
            candidates: [{ booking: none, request: some("U-2"), label: "U-2", resource: "S-1", quantity: 16.0, at: new Date("2027-05-11T10:00:00Z"), from: none }],
        }, Allocation.Types.StockFitRequest());
        const context = $.const({
            stocks: new Map([["S-1", { at: new Date("2027-05-11T00:00:00Z"), quantity: 20.0 }]]), most: new Map([["S-1", 60.0]]), unit: "pal",
            moves: [
                { resource: "S-1", at: new Date("2027-05-11T09:00:00Z"), quantity: 12.0, flow: variant("in", null), kind: "deliveries", booking: "3101", label: "D-2" },
                { resource: "S-1", at: new Date("2027-05-11T12:00:00Z"), quantity: 18.0, flow: variant("out", null), kind: "runs", booking: "5101", label: "U-1" },
            ],
        }, Allocation.Types.StockFitContext);
        return readingsOf(request, context);
    }), inputs: [], returns: [{
        index: 0n, resource: "S-1", flow: variant("out", null), at: new Date("2027-05-11T10:00:00Z"), quantity: 16.0, most: 60.0,
        before: 32.0, highest: 16.0, lowest: -2.0, needs: some({ label: "U-1", at: new Date("2027-05-11T12:00:00Z") }),
    }],
});

export const allocationStockRule = example({
    description: "Allocation.stock.rule: the built-in rule over one reading — 12 landing where 20 stand fits, with room for 40 under the most, its score the room it leaves",
    keywords: ["Allocation", "Allocation.stock.rule", "stock", "rule", "fit", "Allocation.Types.Fit", "Allocation.Types.StockReading", "over max", "score"],
    fn: East.function([], Allocation.Types.Fit, ($) => {
        const rule = $.const(Allocation.stock.rule);
        const reading = $.const({
            index: 0n, resource: "S-1", flow: variant("in", null), at: new Date("2027-05-11T09:00:00Z"), quantity: 12.0, most: 60.0,
            before: 20.0, highest: 32.0, lowest: 14.0, needs: none,
        }, Allocation.Types.StockReading);
        return rule(reading, "pal");
    }), inputs: [], returns: variant("fits", { score: 28.0, why: "has 20 pal at 09:00 · room for 40", warn: none }),
});

export const allocationStockAnswer = example({
    description: "Allocation.stock.answer(): a stock fit's whole answer, a verdict for each placement asked about — 12 more landing on S-1 fits, and 50 more is over its most; the warehouse's fit answers so, over the bookings it reads through their time indexes",
    keywords: ["Allocation", "Allocation.stock.answer", "stock", "fit", "e3.function", "Allocation.Types.StockFitRequest", "Allocation.Types.StockFitContext", "Allocation.Types.StockFitResult", "candidates"],
    fn: East.function([], Allocation.Types.StockFitResult, ($) => {
        const answer = $.const(Allocation.stock.answer());
        const rule = $.const(Allocation.stock.rule);
        const request = $.const({
            ask: "7", day: new Date("2027-05-11T00:00:00Z"), kind: "deliveries", flow: variant("in", null), scope: new Map(),
            candidates: [
                { booking: none, request: some("D-3"), label: "D-3", resource: "S-1", quantity: 12.0, at: new Date("2027-05-11T10:00:00Z"), from: none },
                { booking: none, request: some("D-4"), label: "D-4", resource: "S-1", quantity: 50.0, at: new Date("2027-05-11T10:00:00Z"), from: none },
            ],
        }, Allocation.Types.StockFitRequest());
        const context = $.const({
            stocks: new Map([["S-1", { at: new Date("2027-05-11T00:00:00Z"), quantity: 20.0 }]]), most: new Map([["S-1", 60.0]]), unit: "pal", moves: [],
        }, Allocation.Types.StockFitContext);
        return answer(request, context, rule, "ranked by the room it leaves");
    }), inputs: [], returns: {
        ask: "7", basis: "ranked by the room it leaves",
        fits: new Map<bigint, ValueTypeOf<typeof Allocation.Types.Fit>>([
            [0n, variant("fits", { score: 28.0, why: "has 20 pal at 10:00 · room for 40", warn: none })],
            [1n, variant("refused", { group: "Over max", reason: "over max by 10 pal", measure: variant("amount", { lead: "by", value: 10.0 }) })],
        ]),
    },
});

export const allocationStockByNumber = example({
    description: "A stock fit over bookings keyed by number: Allocation.Types.StockFitRequest({ key: IntegerType }) and Allocation.stock.answer({ key: IntegerType }), so a candidate names its booking by its own key — booking 3101's 12, moved to 10:00, are not also standing where they were at 09:00",
    keywords: ["Allocation", "Allocation.stock.answer", "key", "IntegerType", "Allocation.Types.StockFitRequest", "keyed by number", "moved", "from"],
    fn: East.function([], Allocation.Types.StockFitResult, ($) => {
        const answer = $.const(Allocation.stock.answer({ key: IntegerType }));
        const rule = $.const(Allocation.stock.rule);
        const request = $.const({
            ask: "8", day: new Date("2027-05-11T00:00:00Z"), kind: "deliveries", flow: variant("in", null), scope: new Map(),
            candidates: [{ booking: some(3101n), request: some("D-2"), label: "D-2", resource: "S-1", quantity: 12.0, at: new Date("2027-05-11T10:00:00Z"), from: some("S-1") }],
        }, Allocation.Types.StockFitRequest({ key: IntegerType }));
        const context = $.const({
            stocks: new Map([["S-1", { at: new Date("2027-05-11T00:00:00Z"), quantity: 20.0 }]]), most: new Map([["S-1", 60.0]]), unit: "pal",
            moves: [{ resource: "S-1", at: new Date("2027-05-11T09:00:00Z"), quantity: 12.0, flow: variant("in", null), kind: "deliveries", booking: "3101", label: "D-2" }],
        }, Allocation.Types.StockFitContext);
        return answer(request, context, rule, "ranked by the room it leaves");
    }), inputs: [], returns: {
        ask: "8", basis: "ranked by the room it leaves",
        fits: new Map<bigint, ValueTypeOf<typeof Allocation.Types.Fit>>([[0n, variant("fits", { score: 28.0, why: "has 20 pal at 10:00 · room for 40", warn: none })]]),
    },
});
