/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * How bookings take a lane's time (#2093): whole bins from the one holding a start, one booking a lane at a time, and a
 * panel's hours stretched by whole bins for a booking outside them.
 */
import { describe, expect, test } from "vitest";
import { none, some, variant } from "@elaraai/east";
import { binLength, binsIn, binsOf, dayBins, endOf, firstFreeBin, laneTaken } from "./lane-time.js";
import type { Booking } from "./model.js";

const DAY = new Date("2027-05-11T00:00:00Z"), HALF = 30 * 60_000;
const at = (hour: number, day = 11) => new Date(Date.UTC(2027, 4, day, 0, hour * 60));
const booking = (lane: string, from: number, to?: number): Booking => ({ lane, at: at(from), end: to === undefined ? none : some(at(to)) }) as unknown as Booking;

describe("a booking's bins", () => {
    test("whole ones, rounded up, at least one; an instant kind's is one bin long", () => {
        expect(binLength(variant("minutes", 30))).toBe(HALF);
        expect([0, 1, HALF, HALF + 1, 3 * HALF].map(n => binsIn(n, HALF))).toEqual([1, 1, 1, 2, 3]);
        expect(binsOf(booking("L", 9.5, 11), HALF)).toBe(3);
        expect(binsOf(booking("L", 9.5, 10.75), HALF)).toBe(3);
        expect(binsOf(booking("L", 9.5), HALF)).toBe(1);
        expect(endOf(booking("L", 9.5), HALF)).toEqual(at(10));
        expect(endOf(booking("L", 9.5, 11), HALF)).toEqual(at(11));
    });
});

describe("a lane takes one booking at a time", () => {
    const held = new Map([["a", booking("L", 8, 9.5)], ["b", booking("L", 9.5, 11)], ["c", booking("M", 8, 12)]]);
    test("the first there by its start, and when it is over; one that ends as another starts is not in its way", () => {
        expect(laneTaken(held, "L", at(9), at(10), HALF)).toEqual({ id: "a", until: at(9.5) });
        expect(laneTaken(held, "L", at(9.5), at(10), HALF)).toEqual({ id: "b", until: at(11) });
        expect(laneTaken(held, "L", at(11), at(12), HALF)).toBeUndefined();
        expect(laneTaken(held, "L", at(7), at(8), HALF)).toBeUndefined();
        expect(laneTaken(held, "K", at(8), at(12), HALF)).toBeUndefined();
    });
    test("one being moved is not in its own way", () => {
        expect(laneTaken(held, "L", at(9.5), at(12), HALF, new Set(["b"]))).toBeUndefined();
        expect(laneTaken(held, "L", at(9), at(12), HALF, new Set(["b"]))).toEqual({ id: "a", until: at(9.5) });
    });
});

describe("a lane panel's bins on a day", () => {
    const hours = { from: 6, to: 15 };
    test("its hours', and whole bins more at the end a booking stands outside them", () => {
        expect(dayBins(DAY, hours, HALF, [])).toEqual({ from: at(6), count: 18 });
        expect(dayBins(DAY, hours, HALF, [booking("L", 14, 15)])).toEqual({ from: at(6), count: 18 });
        expect(dayBins(DAY, hours, HALF, [booking("L", 14.5, 16)])).toEqual({ from: at(6), count: 20 });
        expect(dayBins(DAY, hours, HALF, [booking("L", 5.25, 6)])).toEqual({ from: at(5), count: 20 });
        expect(dayBins(DAY, hours, HALF, [booking("L", 5, 5.5), booking("L", 20)])).toEqual({ from: at(5), count: 31 });
    });
    test("hours the bins do not divide are drawn whole, and a booking past midnight ends with the day", () => {
        expect(dayBins(DAY, { from: 6, to: 15 }, 4 * 3_600_000, [])).toEqual({ from: at(6), count: 3 });
        expect(dayBins(DAY, { from: 6, to: 22 }, 3_600_000, [booking("L", 22, 30)])).toEqual({ from: at(6), count: 18 });
        expect(dayBins(DAY, { from: 0, to: 24 }, 3_600_000, [])).toEqual({ from: at(0), count: 24 });
    });
});

describe("the first bin a booking fits", () => {
    const hours = { from: 6, to: 9 }, lanes = [{ key: "L", offset: 0 }, { key: "M", offset: 0 }];
    const held = new Map([["a", booking("L", 6, 7)], ["b", booking("M", 6.5, 8)]]);
    test("by its time, then the lanes' order, free for as long as it takes", () => {
        expect(firstFreeBin(DAY, hours, HALF, lanes, held, 1)).toEqual({ lane: "M", at: at(6) });
        expect(firstFreeBin(DAY, hours, HALF, lanes, held, 2)).toEqual({ lane: "L", at: at(7) });
        expect(firstFreeBin(DAY, hours, HALF, lanes, held, 4)).toEqual({ lane: "L", at: at(7) });
        expect(firstFreeBin(DAY, hours, HALF, [lanes[1]!], held, 2)).toEqual({ lane: "M", at: at(8) });
    });
    test("none where no lane has the room before the panel closes, or none shows", () => {
        expect(firstFreeBin(DAY, hours, HALF, lanes, held, 5)).toBeUndefined();
        expect(firstFreeBin(DAY, hours, HALF, [], held, 1)).toBeUndefined();
    });
});
