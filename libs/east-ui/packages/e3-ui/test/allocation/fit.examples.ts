/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import {
    ArrayType, DateTimeType, DictType, East, IntegerType, OptionType, SortedMap, StringType, StructType, compareFor, example, none, some, variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { Allocation, Schedule } from "@elaraai/e3-ui";

/** A booking of a small yard's own: its bay, its time and its load, and the grade measured on arrival, which the board carries but never reads. */
export const GradeBooking = StructType({ bay: StringType, at: DateTimeType, load: OptionType(StringType), grade: StringType });
/** One day of the yard's bookings as the board reads them, and one of its bookings. */
export const GradeDay = Allocation.Types.Day(GradeBooking);
export const GradeBoardBooking = Allocation.Types.Booking(GradeBooking);
/** What a fit's function read of the yard (#1624), its bookings keyed by String; and over bookings keyed by number, each part made over their key type. */
export const GradeRead = Allocation.Types.FitContext(), GradeReadByNumber = Allocation.Types.FitContext({ key: IntegerType });

const byString = compareFor(StringType);
/** The plan day: Tue 11 May 2027. */
export const planDay = new Date("2027-05-11T00:00:00Z");
/** A small yard: two bays, three loads, and three kilns — K-1 with its next charge from Fri 21, K-2 free, K-3 drying until Fri 14. */
export const context: ValueTypeOf<typeof Allocation.Types.Context> = {
    lanes: [{ key: "B-1", label: "B-1", offset: variant("minutes", 15) }, { key: "B-2", label: "B-2", offset: variant("minutes", 35) }],
    every: variant("hours", 1),
    requests: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Request>>([
        ["L-1", { key: "L-1", label: "L-1", meta: none, quantity: 12, hold: variant("days", 8), kind: some("MC12"), due: none, window: none, details: [] }],
        ["L-2", { key: "L-2", label: "L-2", meta: none, quantity: 30, hold: variant("days", 6), kind: some("MC14"), due: none, window: none, details: [] }],
        ["L-3", { key: "L-3", label: "L-3", meta: none, quantity: 8, hold: variant("days", 9), kind: some("MC12"), due: none, window: none, details: [] }],
    ], byString),
    resources: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Resource>>([
        ["K-1", { key: "K-1", label: "K-1", group: some("Hall A"), meta: none, note: none, min: 10, max: 24, hold: variant("days", 8),
            jobs: [{ label: "planned", start: new Date("2027-05-21T00:00:00Z"), end: new Date("2027-05-29T00:00:00Z") }] }],
        ["K-2", { key: "K-2", label: "K-2", group: some("Bulk"), meta: none, note: none, min: 20, max: 32, hold: variant("days", 8), jobs: [] }],
        ["K-3", { key: "K-3", label: "K-3", group: some("Hall A"), meta: none, note: none, min: 10, max: 24, hold: variant("days", 8),
            jobs: [{ label: "C-1", start: new Date("2027-05-01T00:00:00Z"), end: new Date("2027-05-14T00:00:00Z") }] }],
    ], byString),
    rules: { under: true }, unit: "m³",
};
/** Tue 11's plan: L-1's 12 m³ in B-1 at 06:15, on K-1. */
export const plan: ValueTypeOf<typeof GradeDay> = {
    status: variant("draft", null),
    bookings: new SortedMap<string, ValueTypeOf<typeof GradeBoardBooking>>([
        ["b1", { lane: "B-1", at: new Date("2027-05-11T06:15:00Z"), request: some("L-1"), quantity: 12, kind: some("MC12"), hold: variant("days", 8),
            allocations: new SortedMap<string, number>([["K-1", 12]], byString), row: { bay: "B-1", at: new Date("2027-05-11T06:15:00Z"), load: some("L-1"), grade: "R1" } }],
    ], byString),
};
/**
 * What a fit's function read of Tue 11 (#1624): the day's booking as its roles, the yard's loads and kilns, the rules and
 * the unit — what the page holds of them, with no row.
 */
export const read: ValueTypeOf<typeof GradeRead> = {
    bookings: new SortedMap<string, ValueTypeOf<typeof Schedule.Types.AllocationRoles>>([
        ["b1", { at: new Date("2027-05-11T06:15:00Z"), lane: "B-1", request: some("L-1"), quantity: 12,
            allocations: new SortedMap<string, number>([["K-1", 12]], byString), hold: variant("days", 8), kind: some("MC12") }],
    ], byString),
    requests: context.requests, resources: context.resources, rules: context.rules, unit: context.unit,
};
/** The same read of a yard whose bookings are keyed by number: b1 is booking 1. */
export const readByNumber: ValueTypeOf<typeof GradeReadByNumber> = {
    ...read,
    bookings: new SortedMap<bigint, ValueTypeOf<typeof Schedule.Types.AllocationRoles>>([[1n, read.bookings.get("b1")!]], compareFor(IntegerType)),
};
/** The same day with two more bookings drafted: L-2's 30 m³ with 26 on K-2, and L-3's 8 m³ on no kiln yet. */
export const drafted: ValueTypeOf<typeof GradeDay> = {
    status: variant("draft", null),
    bookings: new SortedMap<string, ValueTypeOf<typeof GradeBoardBooking>>([
        ["b1", { lane: "B-1", at: new Date("2027-05-11T06:15:00Z"), request: some("L-1"), quantity: 12, kind: some("MC12"), hold: variant("days", 8),
            allocations: new SortedMap<string, number>([["K-1", 12]], byString), row: { bay: "B-1", at: new Date("2027-05-11T06:15:00Z"), load: some("L-1"), grade: "R1" } }],
        ["b2", { lane: "B-2", at: new Date("2027-05-11T07:35:00Z"), request: some("L-2"), quantity: 30, kind: some("MC14"), hold: variant("days", 6),
            allocations: new SortedMap<string, number>([["K-2", 26]], byString), row: { bay: "B-2", at: new Date("2027-05-11T07:35:00Z"), load: some("L-2"), grade: "U1" } }],
        ["b3", { lane: "B-1", at: new Date("2027-05-11T09:15:00Z"), request: some("L-3"), quantity: 8, kind: some("MC12"), hold: variant("days", 9),
            allocations: new SortedMap<string, number>([], byString), row: { bay: "B-1", at: new Date("2027-05-11T09:15:00Z"), load: some("L-3"), grade: "P2" } }],
    ], byString),
};

export const allocationDayLoads = example({
    description: "Allocation.loads: every resource's load on the plan day — K-1 loading 12 m³, held to Wed 19 by its booking's 8-day hold; K-2 free; K-3 busy, a job covering the day's start",
    keywords: ["Allocation", "Allocation.loads", "load", "fill", "hold", "free", "loading", "busy"], inputs: [plan, context],
    returns: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Load>>([
        ["K-1", { resource: "K-1", fill: 12, bookings: 1n, hold: some({ from: new Date("2027-05-11T00:00:00Z"), to: new Date("2027-05-19T00:00:00Z") }), state: variant("loading", null) }],
        ["K-2", { resource: "K-2", fill: 0, bookings: 0n, hold: none, state: variant("free", null) }],
        ["K-3", { resource: "K-3", fill: 0, bookings: 0n, hold: none, state: variant("busy", null) }],
    ], byString),
    fn: East.function([GradeDay, Allocation.Types.Context], DictType(StringType, Allocation.Types.Load), ($, plan, context) => {
        const loads = $.const(Allocation.loads(GradeBooking));
        return loads(planDay, plan, context);
    }),
});

export const allocationRules = example({
    description: "Allocation.fit(), the built-in rules, over the candidates of placing L-2's 30 m³ (Allocation.candidates() over what a fit's function read: one per resource, in key order) — K-1 refused over its max, K-2 fits with an open gap, K-3 refused busy",
    keywords: ["Allocation", "Allocation.fit", "Allocation.candidates", "Allocation.Types.FitContext", "Allocation.Types.FitRequest", "candidate", "rules", "over max", "busy", "refused", "score"], inputs: [read],
    returns: [
        variant("refused", { group: "Over max", reason: "over max by 18 m³", measure: variant("amount", { lead: "by", value: 18 }) }),
        variant("fits", { score: 0.6975, why: "open gap · leaves 30 m³ · takes 20–32", warn: none }),
        variant("refused", { group: "Busy", reason: "busy until Fri 14", measure: variant("day", { lead: "until", at: new Date("2027-05-14T00:00:00Z") }) }),
    ],
    fn: East.function([Allocation.Types.FitContext()], ArrayType(Allocation.Types.Fit), ($, read) => {
        const candidates = $.const(Allocation.candidates());
        const rule = $.const(Allocation.fit());
        // The question carries the plan day and what is asked, and no row: the page holds no scope.
        const request = $.const({ day: planDay, ask: variant("place", { subject: variant("request", "L-2"), quantity: 30 }), scope: new Map() }, Allocation.Types.FitRequest());
        return candidates(request, read).map(($2, candidate) => rule(candidate));
    }),
});

export const allocationAnswerPlace = example({
    description: "Allocation.answer() over the built-in rules, placing L-3's 8 m³: a verdict per resource — K-1 fits best, beside a booking of its kind with a day spare before its next charge; K-2 fits under its minimum, a warning; K-3 refused busy",
    keywords: ["Allocation", "Allocation.answer", "Allocation.fit", "fit", "place", "FitRequest", "FitContext", "FitResult", "under min", "e3.function"], inputs: [read],
    returns: {
        ask: variant("place", { subject: variant("request", "L-3"), quantity: 8 }),
        resources: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([
            ["K-1", variant("fits", { score: 1.0433333333333334, why: "1 d spare to Fri 21 · leaves 20 m³ · takes 10–24", warn: none })],
            ["K-2", variant("fits", { score: -0.49, why: "open gap · leaves 8 m³ · min 20 · 12 short", warn: some("under min") })],
            ["K-3", variant("refused", { group: "Busy", reason: "busy until Fri 14", measure: variant("day", { lead: "until", at: new Date("2027-05-14T00:00:00Z") }) })],
        ], byString),
        bookings: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([], byString),
        requests: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([], byString),
        reserve: none, basis: "ranked by load, kind and spare days",
    },
    fn: East.function([Allocation.Types.FitContext()], Allocation.Types.FitResult(), ($, read) => {
        const answer = $.const(Allocation.answer());
        const rule = $.const(Allocation.fit());
        const request = $.const({ day: planDay, ask: variant("place", { subject: variant("request", "L-3"), quantity: 8 }), scope: new Map() }, Allocation.Types.FitRequest());
        return answer(request, read, rule, "ranked by load, kind and spare days");
    }),
});

export const allocationAnswerTake = example({
    description: "Allocation.answer() for a take — what can K-1 take: a verdict for its booking, one for each request the plan has not booked (L-2 over its max, L-3 beside a booking of its kind) and one for reserving an empty slot",
    keywords: ["Allocation", "Allocation.answer", "Allocation.fit", "fit", "take", "reserve", "FitContext", "FitResult", "bookings", "requests"], inputs: [read],
    returns: {
        ask: variant("take", { resource: "K-1" }),
        resources: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([], byString),
        bookings: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([
            ["b1", variant("fits", { score: 0.42, why: "2 d spare to Fri 21 · leaves 12 m³ · takes 10–24", warn: none })],
        ], byString),
        requests: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([
            ["L-2", variant("refused", { group: "Over max", reason: "over max by 18 m³", measure: variant("amount", { lead: "by", value: 18 }) })],
            ["L-3", variant("fits", { score: 1.0433333333333334, why: "1 d spare to Fri 21 · leaves 20 m³ · takes 10–24", warn: none })],
        ], byString),
        reserve: some(variant("fits", { score: 0.32, why: "2 d spare to Fri 21 · leaves 12 m³ · takes 10–24", warn: none })),
        basis: "ranked by load, kind and spare days",
    },
    fn: East.function([Allocation.Types.FitContext()], Allocation.Types.FitResult(), ($, read) => {
        const answer = $.const(Allocation.answer());
        const rule = $.const(Allocation.fit());
        const request = $.const({ day: planDay, ask: variant("take", { resource: "K-1" }), scope: new Map() }, Allocation.Types.FitRequest());
        return answer(request, read, rule, "ranked by load, kind and spare days");
    }),
});

export const allocationAnswerByNumber = example({
    description: "Allocation.answer over bookings keyed by number: the parts, the question and the answer each made over the bookings' key type, { key: IntegerType } — what can K-1 take answers its booking by its number, 1, beside the requests it could book and an empty slot reserved",
    keywords: ["Allocation", "Allocation.answer", "Allocation.fit", "Allocation.Types.FitRequest", "Allocation.Types.FitContext", "Allocation.Types.FitResult", "key", "IntegerType", "keyed by number", "take", "bookings", "e3.function"], inputs: [readByNumber],
    returns: {
        ask: variant("take", { resource: "K-1" }),
        resources: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([], byString),
        bookings: new SortedMap<bigint, ValueTypeOf<typeof Allocation.Types.Fit>>([
            [1n, variant("fits", { score: 0.42, why: "2 d spare to Fri 21 · leaves 12 m³ · takes 10–24", warn: none })],
        ], compareFor(IntegerType)),
        requests: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([
            ["L-2", variant("refused", { group: "Over max", reason: "over max by 18 m³", measure: variant("amount", { lead: "by", value: 18 }) })],
            ["L-3", variant("fits", { score: 1.0433333333333334, why: "1 d spare to Fri 21 · leaves 20 m³ · takes 10–24", warn: none })],
        ], byString),
        reserve: some(variant("fits", { score: 0.32, why: "2 d spare to Fri 21 · leaves 12 m³ · takes 10–24", warn: none })),
        basis: "ranked by load, kind and spare days",
    },
    fn: East.function([Allocation.Types.FitContext({ key: IntegerType })], Allocation.Types.FitResult({ key: IntegerType }), ($, read) => {
        // Over bookings keyed by number, each part is made over their key type, and so are the question and the answer.
        const answer = $.const(Allocation.answer({ key: IntegerType }));
        const rule = $.const(Allocation.fit({ key: IntegerType }));
        const request = $.const({ day: planDay, ask: variant("take", { resource: "K-1" }), scope: new Map() }, Allocation.Types.FitRequest({ key: IntegerType }));
        return answer(request, read, rule, "ranked by load, kind and spare days");
    }),
});

export const allocationLookahead = example({
    description: "Allocation.lookahead() over the built-in rules, as a fit's body: placing L-3 on K-2 would leave L-2 with nowhere to go, so that fit drops by one and says so; K-1's leaves room for L-2 on K-2 and stands",
    keywords: ["Allocation", "Allocation.lookahead", "Allocation.answer", "Allocation.fit", "FitContext", "greedy", "look-ahead", "fit", "e3.function"], inputs: [read],
    returns: {
        ask: variant("place", { subject: variant("request", "L-3"), quantity: 8 }),
        resources: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([
            ["K-1", variant("fits", { score: 1.0433333333333334, why: "1 d spare to Fri 21 · leaves 20 m³ · takes 10–24", warn: none })],
            ["K-2", variant("fits", { score: -1.49, why: "open gap · leaves 8 m³ · min 20 · 12 short · leaves 1 load with no fit", warn: some("under min") })],
            ["K-3", variant("refused", { group: "Busy", reason: "busy until Fri 14", measure: variant("day", { lead: "until", at: new Date("2027-05-14T00:00:00Z") }) })],
        ], byString),
        bookings: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([], byString),
        requests: new SortedMap<string, ValueTypeOf<typeof Allocation.Types.Fit>>([], byString),
        reserve: none, basis: "ranked by load, kind and spare days, and what it leaves for the day's other loads",
    },
    fn: East.function([Allocation.Types.FitContext()], Allocation.Types.FitResult(), ($, read) => {
        const answer = $.const(Allocation.answer());
        const rule = $.const(Allocation.fit());
        const ahead = $.const(Allocation.lookahead());
        const request = $.const({ day: planDay, ask: variant("place", { subject: variant("request", "L-3"), quantity: 8 }), scope: new Map() }, Allocation.Types.FitRequest());
        return answer(request, read, East.function([Allocation.Types.Candidate()], Allocation.Types.Fit, (_$2, c) => ahead(read, c, rule)),
            "ranked by load, kind and spare days, and what it leaves for the day's other loads");
    }),
});

export const allocationChecks = example({
    description: "Allocation.check, the built-in checks, over a drafted day: L-3's booking on no resource yet, with its fix Choose a resource; L-2's with 4 m³ unallocated, with its fix Find a fit",
    keywords: ["Allocation", "Allocation.check", "issues", "not linked", "unallocated", "split", "fix"], inputs: [drafted, context],
    returns: [
        { kind: variant("unlinked", null), tone: variant("warning", null), title: "L-3 · 8 m³", detail: "B-1 09:15 · no resource yet",
            booking: some("b3"), resource: none, flag: none, fix: some(variant("choose", null)) },
        { kind: variant("unallocated", null), tone: variant("warning", null), title: "L-2 · 30 m³", detail: "4 m³ unallocated · B-2 07:35",
            booking: some("b2"), resource: none, flag: none, fix: some(variant("find", null)) },
    ],
    fn: East.function([GradeDay, Allocation.Types.Context], ArrayType(Allocation.Types.Issue), ($, plan, context) => {
        const check = $.const(Allocation.check(GradeBooking));
        return check(planDay, plan, context);
    }),
});

export const allocationSlots = example({
    description: "Allocation.slots: the day's lane slots, one per lane per hour at its offset, in time then lane order — 48 for two bays — each free, booked or reserved; B-1 06:15 is booked with booking b1",
    keywords: ["Allocation", "Allocation.slots", "slots", "lanes", "booked", "free", "reserved"], inputs: [plan, context],
    returns: { slots: 48n, held: [{ lane: "B-1", at: new Date("2027-05-11T06:15:00Z"), status: variant("booked", null), bookings: ["b1"] }] },
    fn: East.function([GradeDay, Allocation.Types.Context], StructType({ slots: IntegerType, held: ArrayType(Allocation.Types.Slot) }), ($, plan, context) => {
        const slots = $.const(Allocation.slots(GradeBooking));
        const all = $.const(slots(planDay, plan, context));
        return { slots: all.size(), held: all.filter(($2, slot) => slot.status.hasTag("free").not()) };
    }),
});
