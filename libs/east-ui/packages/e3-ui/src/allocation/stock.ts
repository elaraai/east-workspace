/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's stock arithmetic (`Allocation.stock`): what a resource that keeps stock has at any time, worked out
 * from what it was last counted at and every allocation that lands on it or is drawn from it. The board and the app's
 * `e3.function` fit run these same East functions, so the screen and e3 agree on every figure and every word.
 *
 * Four rules:
 *
 * 1. What lands counts from its bin on, and what is drawn comes off after its bin: a bin's figure is the most the
 *    resource has in it ({@link allocationFigures}).
 * 2. At one instant what lands comes before what is drawn, then by booking; a candidate comes after the others of its flow
 *    ({@link allocationCourse}, {@link allocationStockReadings}).
 * 3. A booking being moved is not also standing where it was ({@link allocationStockReadings}).
 * 4. What a resource has as a stretch opens is worked out from its count over the moves as they stand, on from the count
 *    or back from it, and never over a candidate ({@link allocationOpening}).
 *
 * @packageDocumentation
 */

import {
    ArrayType, DateTimeType, DictType, East, FloatType, FunctionType, IntegerType, StringType, none, some, variant, type EastType, type ExprType,
} from "@elaraai/east";
import { scheduleNumberText } from "../schedule/words.js";
import { allocationQuantityText } from "./functions.js";
import {
    AllocationCourseType, AllocationFitType, AllocationIntervalType, AllocationMoveType, AllocationStepType, AllocationStockFitContextType,
    AllocationStockFitRequestTypeFor, AllocationStockFitResultType, AllocationStockReadingType, AllocationStockType, allocationFitKey,
    type AllocationFitOptions, type AllocationStockFitRequestType,
} from "./types.js";

/** The booking a candidate's own move is under: after every key at its instant, so it comes after the others of its flow. */
const CANDIDATE = "\uffff";

/**
 * What a resource has at an instant: its count, and every move between the two.
 *
 * @param stock - What it was last counted at, and when
 * @param moves - The moves on it, in any order
 * @param at - The instant
 * @returns What it has as the instant comes, before what moves at it: on from the count, or, for an instant before the
 *   count, back from it
 */
export const allocationOpening = East.function([AllocationStockType, ArrayType(AllocationMoveType), DateTimeType], FloatType, ($, stock, moves, at) => {
    const n = $.let(stock.quantity);
    $.for(moves, ($2, m) => {
        const signed = $2.const(m.flow.hasTag("in").ifElse(() => m.quantity, () => m.quantity.negate()));
        // On from the count, or back from it.
        $2.if(East.greaterEqual(m.at, stock.at).and(() => East.less(m.at, at)), ($3) => { $3.assign(n, n.add(signed)); });
        $2.if(East.greaterEqual(m.at, at).and(() => East.less(m.at, stock.at)), ($3) => { $3.assign(n, n.subtract(signed)); });
    });
    return n;
});

/**
 * One resource's stock over `[from, to)`: what it has at the start, and before and after each move.
 *
 * @param opening - What it has at `from` ({@link allocationOpening})
 * @param moves - The moves on it, in any order; those outside the stretch are left out
 * @param from - The stretch's start
 * @param to - Its end, exclusive
 * @returns The course, its steps in time order: at one instant what lands before what is drawn, then by booking
 */
export const allocationCourse = East.function([FloatType, ArrayType(AllocationMoveType), DateTimeType, DateTimeType], AllocationCourseType, ($, opening, moves, from, to) => {
    const now = $.let(opening);
    const steps = $.let([], ArrayType(AllocationStepType));
    const sorted = $.const(moves.filter((_$2, m) => East.greaterEqual(m.at, from).and(() => East.less(m.at, to)))
        .sort((_$2, m) => ({ at: m.at, out: m.flow.hasTag("out"), booking: m.booking, kind: m.kind })));
    $.for(sorted, ($2, m) => {
        const before = $2.const(now);
        $2.assign(now, m.flow.hasTag("in").ifElse(() => now.add(m.quantity), () => now.subtract(m.quantity)));
        $2(steps.pushLast({ move: m, before, after: now }));
    });
    return { opening, steps };
});

/**
 * The figure in each bin of a resource's course: the most it has in it. What lands counts from its bin on, and what is
 * drawn comes off after its bin.
 *
 * @param course - The course ({@link allocationCourse}), over a stretch holding every bin
 * @param bins - The bins, each `[from, to)`
 * @returns A figure for each bin, in the bins' order
 */
export const allocationFigures = East.function([AllocationCourseType, ArrayType(AllocationIntervalType)], ArrayType(FloatType), (_$, course, bins) => bins.map(($2, bin) => {
    const n = $2.let(course.opening);
    $2.for(course.steps, ($3, step) => {
        $3.if(step.move.flow.hasTag("in").and(() => East.less(step.move.at, bin.to)), ($4) => { $4.assign(n, n.add(step.move.quantity)); });
        $3.if(step.move.flow.hasTag("out").and(() => East.less(step.move.at, bin.from)), ($4) => { $4.assign(n, n.subtract(step.move.quantity)); });
    });
    return n;
}));

/**
 * What each candidate of a stock fit's question finds on its resource, and leaves for the rest of its day: made over the
 * bookings' key type, String where none is given.
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns An East function `(request, context) → Array<StockReading>`: the question and what the function read, to a
 *   reading for each candidate, by its index; none for a candidate on a resource the context has no count of
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type; and as it runs, an East runtime error for a
 *   resource with a count and no `most`
 *
 * @remarks
 * A booking being moved is not also standing where it was: its own allocation, the one the candidate's `from` names, is
 * left out of what the resource has from its count on. Before the count it stays, for it was among what was counted.
 *
 * A draw the candidate leaves short (`needs`) is, for a draw, the first one after it that day which finds too little; and,
 * for a landing set later than it is now, the first one from where it lands now to where it would which had counted on it.
 */
export function allocationStockReadings<K extends EastType = StringType>(options?: AllocationFitOptions<K>): ExprType<FunctionType<
    [AllocationStockFitRequestType<K>, typeof AllocationStockFitContextType], ArrayType<typeof AllocationStockReadingType>>> {
    const key = allocationFitKey(options, "Allocation.stock.readings");
    // A booking is named by a key of the bookings' own type: its moves are told from the others' by its key's text.
    const Request = AllocationStockFitRequestTypeFor({ key }) as unknown as AllocationStockFitRequestType;
    return East.function([Request, AllocationStockFitContextType], ArrayType(AllocationStockReadingType), ($, request, context) => {
        const openingOf = $.const(allocationOpening);
        const courseOf = $.const(allocationCourse);
        const landing = $.const(request.flow.hasTag("in"));
        const out = $.let([], ArrayType(AllocationStockReadingType));
        $.for(request.candidates, ($2, c, index) => {
            $2.match(context.stocks.tryGet(c.resource), { some: ($3, stock) => {
                const named = $3.const(c.booking.match({ some: (_$4, id) => East.str`${id}`, none: (_$4) => "" }));
                // What moves is the booking's own allocation here: it is not also standing here.
                const moves = $3.const(c.booking.hasTag("some").and(() => East.equal(c.from, some(c.resource))));
                const standing = $3.const(context.moves.filter((_$4, m) => East.equal(m.resource, c.resource)));
                const own = $3.const(standing.filter((_$4, m) => moves.and(() => East.equal(m.kind, request.kind)).and(() => East.equal(m.booking, named))));
                const others = $3.const(standing.filter((_$4, m) => moves.and(() => East.equal(m.kind, request.kind)).and(() => East.equal(m.booking, named)).not()));
                // What was counted held it too: it is left out from the count on, and stays before it.
                const counted = $3.const(others.concat(own.filter((_$4, m) => East.less(m.at, stock.at))));
                const day = $3.const(East.DateTime.roundDownDay(c.at, 1n));
                // A landing set later is looked at from where it lands now: what is drawn between the two had counted on it.
                const lands = $3.let(c.at);
                $3.if(landing, ($4) => {
                    $4.for(own, ($5, m) => { $5.if(East.greaterEqual(m.at, stock.at), ($6) => { $6.assign(lands, East.min(lands, m.at)); }); });
                });
                const from = $3.const(East.min(day, East.DateTime.roundDownDay(lands, 1n)));
                const placed = $3.const(others.concat([{ resource: c.resource, at: c.at, quantity: c.quantity, flow: request.flow, kind: request.kind, booking: CANDIDATE, label: c.label }]));
                const course = $3.const(courseOf(openingOf(stock, counted, from), placed, from, day.addDays(1n)));
                const before = $3.let(0.0, FloatType);
                const highest = $3.let(0.0, FloatType);
                const lowest = $3.let(0.0, FloatType);
                const seen = $3.let(false);
                const needs = $3.let(none, AllocationStockReadingType.fields.needs);
                $3.for(course.steps, ($4, step) => {
                    $4.if(East.equal(step.move.booking, CANDIDATE), ($5) => {
                        $5.assign(seen, true);
                        $5.assign(before, step.before);
                        $5.assign(highest, step.after);
                        $5.assign(lowest, step.after);
                    }).else(($5) => {
                        $5.if(seen, ($6) => {
                            $6.assign(highest, East.max(highest, step.after));
                            $6.assign(lowest, East.min(lowest, step.after));
                        });
                        // A draw that finds too little, and would not have: one after a draw, one a landing set later no longer covers.
                        const left = $5.const(landing.ifElse(
                            () => seen.not().and(() => East.greaterEqual(step.move.at, lands)),
                            () => seen));
                        $5.if(needs.hasTag("none").and(() => left).and(() => step.move.flow.hasTag("out")).and(() => East.less(step.after, 0.0)), ($6) => {
                            $6.assign(needs, some({ label: step.move.label, at: step.move.at }));
                        });
                    });
                });
                $3(out.pushLast({ index, resource: c.resource, flow: request.flow, at: c.at, quantity: c.quantity, most: context.most.get(c.resource), before, highest, lowest, needs }));
            } });
        });
        return out;
    }) as unknown as ExprType<FunctionType<[AllocationStockFitRequestType<K>, typeof AllocationStockFitContextType], ArrayType<typeof AllocationStockReadingType>>>;
}

/**
 * The built-in rule over one reading.
 *
 * @param reading - What a candidate finds and leaves ({@link allocationStockReadings})
 * @param unit - The quantity's unit, or empty
 * @returns Its verdict
 *
 * @remarks
 * What lands is refused where it leaves the resource with more than its most at any time that day (`over max by 4 pal`),
 * or, set later, a draw with too little (`REQ-12 needs it at 12:00`); else it fits, scored by the room it leaves. What is
 * drawn is refused where there is too little as it is drawn (`only 6 pal at 12:00`, `nothing there at 12:00`), or it
 * leaves a later draw short; else it fits, scored by what it leaves.
 */
export const allocationStockRule = East.function([AllocationStockReadingType, StringType], AllocationFitType, ($, reading, unit) => {
    const qty = $.const(allocationQuantityText);
    const num = $.const(scheduleNumberText);
    const at = $.const(reading.at.printFormatted("HH:mm"));
    const landing = $.const(reading.flow.hasTag("in"));
    $.if(landing.and(() => East.greater(reading.highest, reading.most)), ($2) => {
        const by = $2.const(reading.highest.subtract(reading.most));
        $2.return(variant("refused", { group: "Over max", reason: East.str`over max by ${qty(by, unit)}`, measure: variant("amount", { lead: "by", value: by }) }));
    });
    $.if(landing.not().and(() => East.less(reading.before, reading.quantity)), ($2) => {
        $2.return(variant("refused", {
            group: "Too little",
            reason: East.greater(reading.before, 0.0).ifElse(() => East.str`only ${qty(reading.before, unit)} at ${at}`, () => East.str`nothing there at ${at}`),
            measure: variant("amount", { lead: "by", value: reading.quantity.subtract(reading.before) }),
        }));
    });
    $.match(reading.needs, { some: ($2, who) => {
        $2.return(variant("refused", { group: "Needed later", reason: East.str`${who.label} needs it at ${who.at.printFormatted("HH:mm")}`, measure: variant("none", null) }));
    } });
    $.if(landing, ($2) => {
        const room = $2.const(reading.most.subtract(reading.highest));
        $2.return(variant("fits", { score: room, why: East.str`has ${qty(reading.before, unit)} at ${at} · room for ${num(room.add(reading.quantity))}`, warn: none }));
    });
    const leaves = $.const(reading.before.subtract(reading.quantity));
    return variant("fits", { score: leaves, why: East.str`has ${qty(reading.before, unit)} at ${at} · leaves ${num(leaves)}`, warn: none });
});

/**
 * Answers a stock fit's question with a verdict for each candidate a rule reads: made over the bookings' key type, String
 * where none is given.
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns An East function `(request, context, rule, basis) → StockFitResult`: the question, what the function read, the
 *   rule — {@link allocationStockRule}, or the app's own, `(StockReading, unit) → Fit` — and how it ranks in words
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type; and as it runs, as
 *   {@link allocationStockReadings} does
 *
 * @example
 * ```ts
 * // Inside an e3.function's body: the built-in rule over each candidate of the question.
 * const answer = $.const(Allocation.stock.answer());
 * const rule = $.const(Allocation.stock.rule);
 * return answer(request, context, rule, "ranked by the room or the stock it leaves");
 * ```
 */
export function allocationStockAnswer<K extends EastType = StringType>(options?: AllocationFitOptions<K>): ExprType<FunctionType<[
    AllocationStockFitRequestType<K>, typeof AllocationStockFitContextType, FunctionType<[typeof AllocationStockReadingType, StringType], typeof AllocationFitType>, StringType,
], typeof AllocationStockFitResultType>> {
    const key = allocationFitKey(options, "Allocation.stock.answer");
    const Request = AllocationStockFitRequestTypeFor({ key }) as unknown as AllocationStockFitRequestType;
    const readingsFor = allocationStockReadings({ key }) as unknown as ReturnType<typeof allocationStockReadings<StringType>>;
    return East.function([Request, AllocationStockFitContextType, FunctionType([AllocationStockReadingType, StringType], AllocationFitType), StringType], AllocationStockFitResultType, ($, request, context, rule, basis) => {
        const readings = $.const(readingsFor);
        const fits = $.let(new Map(), DictType(IntegerType, AllocationFitType));
        $.for(readings(request, context), ($2, reading) => { $2(fits.insert(reading.index, rule(reading, context.unit))); });
        return { ask: request.ask, fits, basis };
    }) as unknown as ExprType<FunctionType<[
        AllocationStockFitRequestType<K>, typeof AllocationStockFitContextType, FunctionType<[typeof AllocationStockReadingType, StringType], typeof AllocationFitType>, StringType,
    ], typeof AllocationStockFitResultType>>;
}
