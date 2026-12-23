/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * How much of a booking is in each bin it covers (`amounts.ts`): read from its row, shared over its bins evenly or by the
 * app's own function, held to its quantity, and what a lane then has in each bin.
 */
import { describe, expect, test } from "vitest";
import { DateTimeType, SortedMap, StringType, compareFor, none, some, variant } from "@elaraai/east";
import { amountIssues, amountsFrom, amountsOf, amountsTotal, dayOf, evenShares, laneTotals, mostIn, overBins, quantityStep, sameAmounts, shareOut, standsIn, stretched, type AmountIssueWords } from "./amounts.js";
import type { AllocationValue, Booking, Day } from "./model.js";

const byString = compareFor(StringType), byDate = compareFor(DateTimeType), DAY = 86_400_000;
/** A day of May 2027, and an hour of it. */
const may = (day: number, hour = 0) => new Date(Date.UTC(2027, 4, day, hour));
/** A window over whole days from one, with an amount in each. */
const window = (lane: string, day: number, amounts: readonly number[], quantity = amounts.reduce((n, amount) => n + amount, 0), request: string | null = "D-1"): Booking => ({
    lane, at: may(day), end: some(may(day + amounts.length)), request: request === null ? none : some(request), quantity, kind: none, hold: variant("days", 1),
    allocations: new SortedMap<string, number>([], byString), lands: new SortedMap<string, Date>([], byString), amounts: amountsFrom(may(day), amounts, DAY), row: null,
}) as unknown as Booking;
const WEEK = Array.from({ length: 7 }, (_, i) => ({ from: may(10 + i), to: may(11 + i) }));
/** A kind whose quantity's field steps by so much, sharing its own way where a function is given. */
const kind = (step?: number, split?: (quantity: number, bins: Date[]) => ReadonlyMap<Date, number>) => ({ booking: {
    split: split === undefined ? none : some(split),
    kind: { schedule: { quantity: some("tonnes") }, fields: [{ path: ["name"], editor: variant("text", null) }, { path: ["tonnes"], editor: variant("number", { min: none, max: none, step: step === undefined ? none : some(step) }) }] },
} }) as unknown as Pick<AllocationValue, "booking">;

describe("a booking's amounts", () => {
    test("one a bin of it, nothing where its row says nothing; its row holds none for a bin that has nothing", () => {
        const of = window("W1", 10, [140, 0, 60], 300);
        expect([amountsOf(of, DAY), amountsTotal(of), [...of.amounts.keys()]]).toEqual([[140, 0, 60], 200, [may(10), may(12)]]);
        expect(amountsOf({ ...of, amounts: new SortedMap<Date, number>([], byDate) }, DAY)).toEqual([0, 0, 0]);
    });
    test("one the record holds inside a bin is that bin's, with any other there; one outside the booking is its nearest end's, so none is lost", () => {
        const odd = { ...window("W1", 10, [0, 0]), amounts: new SortedMap<Date, number>([[may(9), 5], [may(10, 12), 20], [may(11), 1], [may(11, 6), 2], [may(14), 7]], byDate) };
        expect([amountsOf(odd, DAY), amountsTotal(odd)]).toEqual([[25, 10], 35]);
    });
    test("over half days the same", () => {
        const half = { ...window("W1", 10, [0]), end: some(may(11, 12)), amounts: amountsFrom(may(10), [70, 50, 30], DAY / 2) } as unknown as Booking;
        expect(amountsOf(half, DAY / 2)).toEqual([70, 50, 30]);
    });
    test("a bin takes what the others leave, never under nothing, and to the figure as it is read", () => {
        const of = window("W1", 10, [140, 80, 60], 300);
        expect([0, 1, 2].map(i => mostIn(of, DAY, i))).toEqual([160, 100, 80]);
        expect(mostIn(window("W1", 10, [90, 30], 100), DAY, 1)).toBe(10);
        expect(mostIn(window("W1", 10, [120, 30], 100), DAY, 1)).toBe(0);
        expect(mostIn(window("W1", 10, [0.1, 0], 0.3), DAY, 1)).toBe(0.2);
    });
    test("two are the same amounts, whatever a sum of tenths comes to", () => {
        expect([sameAmounts([0.1 + 0.2], [0.3]), sameAmounts([1], [1, 0]), sameAmounts([1, 2], [2, 1])]).toEqual([true, false, false]);
    });
});

describe("a quantity shared over bins", () => {
    test("evenly, in whole steps, the rest in the first", () => {
        expect(evenShares(300, 7, 10)).toEqual([60, 40, 40, 40, 40, 40, 40]);
        expect(evenShares(120, 3, 10)).toEqual([40, 40, 40]);
        expect(evenShares(45, 2, 10)).toEqual([25, 20]);
        expect(evenShares(5, 3, 10)).toEqual([5, 0, 0]);
        expect(evenShares(1, 3, 0.1)).toEqual([0.4, 0.3, 0.3]);
        expect(evenShares(0, 2, 10)).toEqual([0, 0]);
    });
    test("by its field's own step; one where it says none, or none that is a step", () => {
        expect([quantityStep(kind(10)), quantityStep(kind()), quantityStep(kind(0)), quantityStep(kind(-5))]).toEqual([10, 1, 1, 1]);
        expect(shareOut(kind(10), 300, may(10), 4, DAY)).toEqual({ amounts: [90, 70, 70, 70] });
    });
    test("by the app's own function, asked with the bins' starts; a bin it says nothing of has nothing", () => {
        const asked: unknown[] = [];
        const own = kind(10, (quantity, bins) => { asked.push([quantity, bins]); return new Map([[bins[1]!, quantity - 20]]); });
        expect(shareOut(own, 120, may(10), 3, DAY)).toEqual({ amounts: [0, 100, 0] });
        expect(asked).toEqual([[120, [may(10), may(11), may(12)]]]);
    });
    test("its answer is held to what a typed amount is: in its bins, not under nothing, and together no more than there is", () => {
        const why = (split: (quantity: number, bins: Date[]) => ReadonlyMap<Date, number>) => { const shared = shareOut(kind(10, split), 120, may(10), 2, DAY); return "why" in shared ? shared.why : undefined; };
        expect(why(() => new Map([[may(12), 10]]))).toBe("The app shared some of it out to Wed 12 00:00, outside its bins.");
        expect(why(() => new Map([[may(10), -1]]))).toBe("The app shared out less than nothing to one of its bins.");
        expect(why(() => new Map([[may(10), NaN]]))).toBe("The app shared out less than nothing to one of its bins.");
        expect(why(() => new Map([[may(10), 80], [may(11), 50]]))).toBe("The app shared out more than there is.");
        expect(why(() => { throw new Error("no crew that day"); })).toBe("The app couldn’t share it out: no crew that day.");
        expect(why(() => new Map([[may(10), 120]]))).toBeUndefined();
    });
});

describe("an end dragged into a bin", () => {
    const of = window("W1", 11, [60, 60, 60]);
    test("the other end stays; the bin it is dragged into is its last, or its first", () => {
        expect([stretched(of, DAY, "end", may(15)), stretched(of, DAY, "end", may(12))]).toEqual([{ at: may(11), bins: 5 }, { at: may(11), bins: 2 }]);
        expect([stretched(of, DAY, "start", may(10)), stretched(of, DAY, "start", may(13))]).toEqual([{ at: may(10), bins: 4 }, { at: may(13), bins: 1 }]);
        expect(stretched(of, DAY, "end", may(13))).toEqual({ at: may(11), bins: 3 });
    });
    test("never under one bin, however far past the other end it goes", () => {
        expect([stretched(of, DAY, "end", may(10)), stretched(of, DAY, "start", may(16))]).toEqual([{ at: may(11), bins: 1 }, { at: may(13), bins: 1 }]);
    });
});

describe("what a lane has in each bin", () => {
    const plan = new Map([["a", window("W1", 11, [40, 40, 40])], ["b", window("W1", 10, [20, 90])], ["c", window("W2", 10, [500])], ["d", window("W1", 8, [1, 2, 3])], ["e", window("W1", 16, [7, 9])]]);
    test("its own bookings', together; of one that starts before the period or runs past it, the bins in it", () => {
        expect(laneTotals(plan.values(), "W1", WEEK, DAY)).toEqual([23, 130, 40, 40, 0, 0, 7]);
        expect(laneTotals(plan.values(), "W3", WEEK, DAY)).toEqual([0, 0, 0, 0, 0, 0, 0]);
        expect(laneTotals(plan.values(), "W1", [], DAY)).toEqual([]);
    });
    test("over its most: which bins, and by how much; as much as it takes is not over", () => {
        expect(overBins([23, 130, 40, 120], 120)).toEqual([{ bin: 1, by: 10 }]);
        expect(overBins([0.1 + 0.2], 0.3)).toEqual([]);
    });
    test("a booking is in a day where any of it is", () => {
        const range = { from: may(11), to: may(12) }, of = (day: number, bins: number) => standsIn(window("W1", day, Array<number>(bins).fill(1)), DAY, range);
        expect([of(10, 1), of(10, 2), of(11, 1), of(12, 1)]).toEqual([false, true, true, false]);
    });
    test("a day, as a day's load reads it: the bookings there, each on its lane with what it has in the lane's fullest bin that day", () => {
        const halves = (lane: string, day: number, amounts: readonly number[]) => ({ ...window(lane, day, [0]), end: some(new Date(may(day).getTime() + amounts.length * DAY / 2)), amounts: amountsFrom(may(day), amounts, DAY / 2) }) as unknown as Booking;
        const day = { status: variant("draft", null), bookings: new SortedMap<string, Booking>([["a", halves("W1", 11, [10, 50])], ["b", halves("W1", 10, [5, 5, 30, 20])], ["c", halves("W2", 12, [9])]], byString) } as unknown as Day;
        // Tuesday's morning has 40, its afternoon 70.
        expect([...dayOf(day, DAY / 2, may(11)).bookings].map(([id, { allocations }]) => [id, [...allocations]])).toEqual([["a", [["W1", 50]]], ["b", [["W1", 20]]]]);
    });
});

test("the issues: a booking with some of it in no bin, then each bin of a lane over its most; a booking of no request has none", () => {
    const words: AmountIssueWords = { quantity: amount => `${amount} t`, code: ({ request }) => request.type === "some" ? request.value : "", lane: key => `Warehouse ${key}`, bin: at => `day ${at.getUTCDate()}` };
    const issues = amountIssues({
        bookings: new Map([["a", window("W1", 10, [140, 80], 240)], ["b", window("W1", 11, [30], 30, "D-2")], ["r", window("W1", 14, [0], 9, null)], ["third", window("W2", 10, [0.1, 0.2], 0.3, "D-3")]]),
        lanes: [{ key: "W1", max: 100 }, { key: "W2", max: 1 }], bins: WEEK, bin: DAY, words,
    });
    expect(issues.map(({ kind: of, tone, title, detail, booking, resource }) => [of.type, tone.type, title, detail, booking.type === "some" ? booking.value : undefined, resource.type === "some" ? resource.value : undefined])).toEqual([
        ["unallocated", "warning", "D-1", "20 t unallocated · Warehouse W1 from day 10", "a", undefined],
        ["over", "danger", "Warehouse W1", "over max by 40 t on day 10", undefined, "W1"], ["over", "danger", "Warehouse W1", "over max by 10 t on day 11", undefined, "W1"],
    ]);
});
