/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry,
 * which needs one as it loads.
 *
 * What the Allocation's day read in flight is (#1398): a read of the day the
 * board holds, under a new narrowing of the bookings' own source, is the bookings
 * being filtered — `Filtering bookings…`, the last narrowing's bookings standing in —
 * and anything else in flight is a day being loaded — `Loading Wed 12 May`.
 */
import { describe, expect, test } from "vitest";
import { SortedMap, StringType, compareFor, printFor, variant } from "@elaraai/east";
import { RecordSliceWhereType } from "@elaraai/east-ui/internal";
import { filteringBookings } from "./data.js";

const at = (day: string) => new Date(`2027-05-${day}T00:00:00Z`);
const TUE = { from: at("11"), to: at("12") };
const WED = { from: at("12"), to: at("13") };
/** The week Tuesday starts, read over by a board that shows a week: it starts where Tuesday does. */
const WEEK = { from: at("11"), to: at("18") };
const printWhere = printFor(RecordSliceWhereType);
const printString = printFor(StringType);
/** The bookings' source's choices, printed as the board compares them: none, or one field's values. */
const choices = (field?: string, ...values: string[]) => printWhere(new SortedMap(
    field === undefined ? [] : [[field, variant("values", values.map((v) => printString(v)))]], compareFor(StringType)));

describe("filteringBookings", () => {
    test("a read of the day the board holds, under other choices of the bookings' source, is the bookings being filtered", () => {
        expect(filteringBookings(true, { window: TUE, choices: choices() }, TUE, choices("spec", "Red"))).toBe(true);
        expect(filteringBookings(true, { window: TUE, choices: choices("spec", "Red") }, TUE, choices("spec", "Blue"))).toBe(true);
        expect(filteringBookings(true, { window: TUE, choices: choices("spec", "Red") }, TUE, choices())).toBe(true);
    });

    test("a read of a day the board does not hold is the day being loaded, whatever the choices", () => {
        expect(filteringBookings(true, { window: TUE, choices: choices() }, WED, choices())).toBe(false);
        expect(filteringBookings(true, { window: TUE, choices: choices() }, WED, choices("spec", "Red"))).toBe(false);
        // More of the same days is more to load, never the days held being filtered.
        expect(filteringBookings(true, { window: TUE, choices: choices() }, WEEK, choices("spec", "Red"))).toBe(false);
    });

    test("the day it holds read again under the same choices — a new revision — is no filtering", () => {
        expect(filteringBookings(true, { window: TUE, choices: choices("spec", "Red") }, TUE, choices("spec", "Red"))).toBe(false);
    });

    test("before any complete read, and with nothing in flight, nothing is filtered", () => {
        expect(filteringBookings(true, undefined, TUE, choices("spec", "Red"))).toBe(false);
        expect(filteringBookings(false, { window: TUE, choices: choices() }, TUE, choices("spec", "Red"))).toBe(false);
    });
});
