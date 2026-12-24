/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The smallest board's bookings with a number of the yard's own beside the
 * board's roles (#1585): the moisture each load measured on arrival, in
 * percent, which no role maps, so the booking kind's form draws it and a hint can
 * hold it to bounds — the fixture the Allocation's DOM test of a booking's bounds
 * reads, on no page of the showcase. Every booking measured 12 but booking 3113
 * (LD-2210), which an app's write left at 21. Their fit is the built-in
 * rules', as the smallest board's is, over these bookings read through their own
 * index.
 *
 * @packageDocumentation
 */

import { DictType, FloatType, SortedMap, StringType, StructType, compareFor, equalFor, none, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Allocation, Schedule } from "@elaraai/e3-ui";
import { requests, kilns, minimalAnswer } from "./allocation.examples.js";
import { MinimalBooking, yardMinimalBookingRows } from "./kiln-yard.js";

const byString = compareFor(StringType);
const sameKey = equalFor(StringType);

/** A booking of the smallest board's, and the moisture its load measured on arrival, in percent. */
export const MoistureBooking = StructType({ ...MinimalBooking.fields, moisture: FloatType });

/** The bookings, each one's moisture beside the board's roles, through their patch door; by their time, which their fit reads a day of them through. */
export const moistureBookings = e3.record("kiln_moisture_bookings", DictType(StringType, MoistureBooking), {
    initial: new SortedMap<string, ValueTypeOf<typeof MoistureBooking>>(
        [...yardMinimalBookingRows].map(([id, row]) => [id, { ...row, moisture: sameKey(id, "3113") ? 21.0 : 12.0 }] as const), byString),
    indexes: (index) => ({
        kiln_moisture_bookings_by_time: index.interval({ from: "at", to: "at" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

/** Their fit (#1624): the smallest board's rules over these bookings, read through their own index, the board's unsaved bookings among them. */
export const moistureFit = e3.function("yard_moisture_fit", {
    inputs: [e3.index(moistureBookings.indexes.kiln_moisture_bookings_by_time), moistureBookings, kilns, requests],
    drafts: [moistureBookings],
    args: [Allocation.Types.FitRequest()],
    output: Allocation.Types.FitResult(),
}, ($, bookingsByTime, bookings, kilnRows, loadRows, request) => {
    const day = $.let(new Map(), DictType(StringType, Schedule.Types.AllocationRoles));
    bookingsByTime.overlapping({ from: request.day, to: request.day.addDays(1n) }).each($, ($2, _carried, key) => {
        const booking = $2.const(bookings.get(key));
        $2(day.insert(key, { at: booking.at, lane: booking.bay, request: booking.load, quantity: booking.m3, allocations: booking.kilns, hold: booking.dryFor, kind: none }));
    });
    const answer = $.const(minimalAnswer);
    return answer(day, kilnRows, loadRows, request);
});
