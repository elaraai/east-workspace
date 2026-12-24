/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * What a selection lights on the board (#2094): the resources in focus, and which bookings are linked to it,
 * directly or through a resource, where the stock could have moved.
 */
import { describe, expect, test } from "vitest";
import { DateTimeType, SortedMap, StringType, compareFor, none, some } from "@elaraai/east";
import type { Booking } from "./model.js";
import { focusesOf, linkedOf, onFocus, selectedBooking, selectionPanel, type BookingsByKind, type KindBookings, type PanelSelection } from "./panels-model.js";

const byString = compareFor(StringType), byDate = compareFor(DateTimeType);
const at = (hour: number, day = 11) => new Date(Date.UTC(2027, 4, day, hour));
/** A booking of a request of its own. */
let made = 0;
const booking = (from: number, allocations: [string, number][] = [], lands: [string, Date][] = [], day = 11, of = `R${made++}`): Booking => ({
    lane: "L", at: at(from, day), end: none, request: some(of), quantity: 10, allocations: new SortedMap(allocations, byString), lands: new SortedMap(lands, byString), amounts: new SortedMap<Date, number>([], byDate),
}) as unknown as Booking;
const kind = (slot: string, lanes: string, holder: string, flow: "in" | "out", bookings: Record<string, Booking>): [string, KindBookings] =>
    [slot, { slot, lanes, holder, flow, across: false, bin: 3_600_000, bookings: new Map(Object.entries(bookings)) }];

const kinds: BookingsByKind = new Map([
    kind("ins", "docks", "racks", "in", { a: booking(9, [["T1", 4], ["T2", 6]]), b: booking(10, [["T1", 3]]), late: booking(8, [["T3", 5]], [["T3", at(12)]]), loose: booking(11) }),
    kind("outs", "lines", "racks", "out", { early: booking(8, [["T1", 2]]), same: booking(9, [["T1", 2]]), after: booking(12, [["T2", 2]]), next: booking(6, [["T2", 1]], [], 12), third: booking(11, [["T3", 1]]), fourth: booking(12, [["T3", 1]]) }),
    kind("more", "gates", "racks", "in", { c: booking(7, [["T1", 1]]) }),
    kind("else", "ramps", "bins", "out", { d: booking(12, [["T1", 1]]) }),
]);
const select = (kindOf: string, id: string): PanelSelection => ({ type: "booking", kind: kindOf, id });
const linked = (selection: PanelSelection | undefined) => Object.fromEntries([...kinds].flatMap(([slot, { bookings }]) => [...bookings.keys()].flatMap(id => {
    const how = linkedOf(slot, id, selection, kinds);
    return how === undefined ? [] : [[id, how]];
})));

describe("the resources in focus", () => {
    test("every one a selected booking is on, its largest allocation first, or the resource selected", () => {
        expect([...focusesOf(select("ins", "a"), kinds)!.keys]).toEqual(["T2", "T1"]);
        expect(focusesOf(select("ins", "a"), kinds)!.slot).toBe("racks");
        expect(focusesOf({ type: "resource", slot: "racks", key: "T3" }, kinds)).toEqual({ slot: "racks", keys: new Set(["T3"]) });
    });
    test("none with nothing selected, a booking on none, one gone, or a free place", () => {
        for (const selection of [undefined, select("ins", "loose"), select("ins", "gone"), select("gone", "a"), { type: "slot", kind: "ins", lane: "L", at: at(9) } as const]) {
            expect(focusesOf(selection, kinds)).toBeUndefined();
            expect(linked(selection)).toEqual({});
        }
    });
    test("what of a booking is on them", () => {
        const focus = focusesOf({ type: "resource", slot: "racks", key: "T1" }, kinds)!;
        expect(onFocus(kinds.get("ins")!.bookings.get("a")!, focus)).toBe(4);
        expect(onFocus(kinds.get("ins")!.bookings.get("a")!, focusesOf(select("ins", "a"), kinds)!)).toBe(10);
    });
});

describe("which bookings are linked", () => {
    test("a resource: every booking on it, directly, of every kind that is on its slot — never one of a slot whose resource has the same key", () => {
        expect(linked({ type: "resource", slot: "racks", key: "T1" })).toEqual({ a: "direct", b: "direct", early: "direct", same: "direct", c: "direct" });
        expect(linked({ type: "resource", slot: "bins", key: "T1" })).toEqual({ d: "direct" });
    });
    test("a booking that lands: those drawn from its resources at or after it lands, on any day, and none of its own kind or of another that lands", () => {
        expect(linked(select("ins", "a"))).toEqual({ same: "through", after: "through", next: "through" });
    });
    test("a booking of a request with others: they are linked directly, whatever they are on; a reservation is of no request", () => {
        const held = { ...booking(12), request: none }, more: BookingsByKind = new Map([kind("ins", "docks", "racks", "in", {
            one: booking(8, [["T1", 4]], [], 11, "D"), two: booking(9, [["T2", 4]], [], 11, "D"), other: booking(10, [["T1", 1]]), held, kept: { ...held },
        })]);
        const how = (selected: string) => ["one", "two", "other", "held", "kept"].map(id => linkedOf("ins", id, select("ins", selected), more));
        expect(how("one")).toEqual([undefined, "direct", undefined, undefined, undefined]);
        expect(how("held")).toEqual([undefined, undefined, undefined, undefined, undefined]);
    });
    test("a booking that draws: those landed on its resources by then", () => {
        expect(linked(select("outs", "same"))).toEqual({ a: "through", c: "through" });
        expect(linked(select("outs", "early"))).toEqual({ c: "through" });
    });
    test("an allocation set to land later than its booking starts is there from its landing", () => {
        expect(linked(select("ins", "late"))).toEqual({ fourth: "through" });
        expect(linked(select("outs", "third"))).toEqual({});
        expect(linked(select("outs", "fourth"))).toEqual({ late: "through" });
    });
});

test("the panel a selection is in, and the booking it is of", () => {
    expect(selectionPanel(select("outs", "early"), kinds)).toBe("lines");
    expect(selectionPanel({ type: "resource", slot: "racks", key: "T1" }, kinds)).toBe("racks");
    expect(selectionPanel({ type: "slot", kind: "ins", lane: "L", at: at(9) }, kinds)).toBe("docks");
    expect(selectionPanel(undefined, kinds)).toBeUndefined();
    expect(selectedBooking(select("ins", "a"), kinds)).toMatchObject({ id: "a", kind: { slot: "ins" } });
    expect(selectedBooking(select("ins", "gone"), kinds)).toBeUndefined();
});
