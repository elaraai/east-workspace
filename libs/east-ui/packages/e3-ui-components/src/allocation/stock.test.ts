/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * A resource's stock as the board draws it (#2093), over e3-ui's own arithmetic, whose rules its own spec holds: the
 * moves bookings make, a figure a bin, where a bar turns, the first trouble, and which views an edit works out again.
 */
import { describe, expect, test } from "vitest";
import { DateTimeType, SortedMap, StringType, compareFor, none, some, variant } from "@elaraai/east";
import type { Booking } from "./model.js";
import { binAt, landsOn, movesByResource, movesOf, stockView, stockViews, type StockMove } from "./stock.js";

const byString = compareFor(StringType), byDate = compareFor(DateTimeType);
const at = (hour: number, day = 11) => new Date(Date.UTC(2027, 4, day, 0, hour * 60));
const bins = (hours: number, day = 11) => Array.from({ length: 24 / hours }, (_, i) => ({ from: at(i * hours, day), to: at((i + 1) * hours, day) }));
const booking = (from: number, allocations: [string, number][], lands: [string, Date][] = []): Booking => ({
    lane: "L", at: at(from), end: some(at(from + 1)), request: some("R"), quantity: 0, kind: none, hold: variant("days", 1),
    allocations: new SortedMap(allocations, byString), lands: new SortedMap(lands, byString), amounts: new SortedMap<Date, number>([], byDate), row: null,
}) as unknown as Booking;
const move = (hour: number, quantity: number, flow: "in" | "out", id: string, day = 11): StockMove =>
    ({ resource: "S", at: at(hour, day), quantity, flow: variant(flow, null), kind: flow === "in" ? "ins" : "outs", booking: id, label: id });
const counted = { at: at(0), quantity: 16 };

describe("moves", () => {
    test("one an allocation, at its landing, else at its booking's start; an allocation of nothing is none", () => {
        const kind = { kind: { key: "ins" }, flow: variant("in", null) } as unknown as Parameters<typeof movesOf>[0];
        const held = booking(9.5, [["S1", 16], ["S2", 8], ["S3", 0]], [["S2", at(12)]]);
        expect(landsOn(held, "S1")).toEqual(at(9.5));
        // Its booking moved past it by another session: nothing lands before it comes.
        expect([9.5, 12, 13].map((from) => landsOn(booking(from, [["S2", 8]], [["S2", at(12)]]), "S2"))).toEqual([at(12), at(12), at(13)]);
        expect(movesOf(kind, [["7", held]], (_, id) => `D-${id}`)).toEqual([
            { resource: "S1", at: at(9.5), quantity: 16, flow: variant("in", null), kind: "ins", booking: "7", label: "D-7" },
            { resource: "S2", at: at(12), quantity: 8, flow: variant("in", null), kind: "ins", booking: "7", label: "D-7" },
        ]);
    });
});

describe("bins", () => {
    test("the bin an instant is in, its start in it and its end in the next; none outside them", () => {
        const four = bins(4);
        expect([at(0), at(3.99), at(4), at(23.5)].map(t => binAt(four, t))).toEqual([0, 0, 1, 5]);
        expect([at(24, 10), at(-1), at(24)].map(t => binAt(four, t))).toEqual([0, -1, -1]);
        expect(binAt([], at(0))).toBe(-1);
    });
});

describe("a resource's view", () => {
    test("what lands counts from its bin on, what is drawn comes off after its bin; the bar turns at the first landing", () => {
        const view = stockView({ stock: counted, max: 60, bins: bins(4), moves: [move(9.5, 24, "in", "a"), move(10, 18, "out", "b"), move(12, 6, "out", "c")] });
        expect(view.figures).toEqual([16, 16, 40, 22, 16, 16]);
        expect(view).toMatchObject({ opening: 16, landsAt: 2, left: 16, issue: undefined });
        expect(view.steps.map(s => [s.move.booking, s.before, s.after])).toEqual([["a", 16, 40], ["b", 40, 22], ["c", 22, 16]]);
    });
    test("nothing lands: the bar never turns", () => {
        expect(stockView({ stock: counted, max: 60, bins: bins(4), moves: [move(10, 4, "out", "b")] })).toMatchObject({ landsAt: -1, figures: [16, 16, 16, 12, 12, 12] });
    });
    test("its first trouble: a draw that finds too little, more than its most as something lands, or as the day opens", () => {
        const issue = (moves: StockMove[], max = 60) => { const found = stockView({ stock: counted, max, bins: bins(4), moves }).issue; return found && [found.type, found.at, found.by, found.move?.booking]; };
        expect(issue([move(7, 18, "out", "b"), move(8, 90, "in", "a")])).toEqual(["short", at(7), 2, "b"]);
        expect(issue([move(7, 50, "in", "a"), move(8, 90, "out", "b")])).toEqual(["over", at(7), 6, "a"]);
        expect(issue([move(8, 4, "out", "b")], 10)).toEqual(["over", at(0), 6, undefined]);
        expect(issue([move(7, 44, "in", "a"), move(8, 60, "out", "b")])).toBeUndefined();
    });
    test("a count inside the period, and after it, is worked back from", () => {
        expect(stockView({ stock: { at: at(12), quantity: 30 }, max: 60, bins: bins(4), moves: [move(9, 10, "in", "a"), move(13, 5, "out", "b")] })).toMatchObject({ opening: 20, figures: [20, 20, 30, 30, 25, 25] });
        expect(stockView({ stock: { at: at(0, 12), quantity: 30 }, max: 60, bins: bins(12), moves: [move(9, 10, "in", "a")] })).toMatchObject({ opening: 20, left: 30 });
    });
});

describe("which views an edit works out again", () => {
    const resources = [{ key: "S", max: 60 }, { key: "T", max: 60 }, { key: "U", max: 60 }], stocks = new Map([["S", counted], ["T", counted]]), day = bins(4);
    test("those whose moves changed alone, whatever order the moves came in; the same map where none did", () => {
        const a = move(9, 10, "in", "a"), b = move(10, 4, "out", "b"), t = { ...move(9, 5, "in", "t"), resource: "T" };
        const first = stockViews(resources, stocks, movesByResource([a, b, t]), day, undefined);
        expect([...first.keys()]).toEqual(["S", "T"]);
        expect(stockViews(resources, stocks, movesByResource([t, b, { ...a }]), bins(4), first)).toBe(first);
        const second = stockViews(resources, stocks, movesByResource([a, t]), day, first);
        expect(second.get("T")).toBe(first.get("T"));
        expect(second.get("S")!.view.left).toBe(26);
        const finer = stockViews(resources, stocks, movesByResource([a, t]), bins(1), second);
        expect(finer.get("T")).not.toBe(second.get("T"));
    });
});
