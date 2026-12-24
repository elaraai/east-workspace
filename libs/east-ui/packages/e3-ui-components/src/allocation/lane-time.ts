/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * How bookings take a lane's time (#2093, #2095): a booking of a kind with an
 * end takes whole bins, from the bin holding its start, and a lane takes one
 * such booking at a time. A booking of an instant kind is one bin long, and
 * several may stand in a bin together, as they always have.
 *
 * Pure: no React, no DOM. The panel draws by these, the drag refuses by them,
 * and the commands record by them, so the three never disagree.
 *
 * @packageDocumentation
 */

import { DAY, allocationWords, compareDate, compareString, type Booking, type TimeStep } from "./model.js";

/** A bin's length in milliseconds, from its step. */
export const binLength = (every: TimeStep): number => Number(allocationWords().ms(every));

/**
 * How many bins a length of time takes: rounded up to whole ones, and at least one.
 *
 * @param length - The length, in milliseconds
 * @param bin - A bin's length, in milliseconds
 * @returns The bins
 */
export const binsIn = (length: number, bin: number): number => Math.max(1, Math.ceil(length / bin));

/**
 * How many bins a booking takes, from the one holding its start.
 *
 * @param booking - The booking: its start, and its end where its kind has one
 * @param bin - A bin's length, in milliseconds
 * @returns Its bins, at least one
 */
export const binsOf = (booking: Pick<Booking, "at" | "end">, bin: number): number =>
    booking.end.type === "some" ? binsIn(booking.end.value.getTime() - booking.at.getTime(), bin) : 1;

/** When a booking's bins end: its own end, or a bin after its start where its kind has none. */
export const endOf = (booking: Pick<Booking, "at" | "end">, bin: number): Date =>
    booking.end.type === "some" ? booking.end.value : new Date(booking.at.getTime() + bin);

/** What stands in the way of a stretch of a lane: the booking there, and when it is over. */
export interface LaneTaken { readonly id: string; readonly until: Date }

/**
 * The booking that has a lane over a stretch of time: the first of them by its start, then by its key.
 *
 * @param bookings - The bookings as drafted, by key
 * @param lane - The lane
 * @param from - The stretch's start
 * @param to - Its end, exclusive
 * @param bin - A bin's length, in milliseconds
 * @param except - Bookings that are not in the way: the one being moved, and any that goes
 * @returns The booking there, and when it is over; `undefined` where the lane is free
 */
export function laneTaken(bookings: Iterable<readonly [string, Booking]>, lane: string, from: Date, to: Date, bin: number, except: ReadonlySet<string> = new Set()): LaneTaken | undefined {
    let first: { id: string; at: Date; until: Date } | undefined;
    for (const [id, booking] of bookings) {
        if (compareString(booking.lane, lane) !== 0 || except.has(id)) continue;
        const until = endOf(booking, bin);
        if (compareDate(booking.at, to) >= 0 || compareDate(until, from) <= 0) continue;
        if (first === undefined || (compareDate(booking.at, first.at) || compareString(id, first.id)) < 0) first = { id, at: booking.at, until };
    }
    return first === undefined ? undefined : { id: first.id, until: first.until };
}

/** A lane panel's bins on a day: where the first starts, and how many there are. */
export interface DayBins { readonly from: Date; readonly count: number }

/**
 * The bins a lane panel draws on a day: those of its hours, and whole bins more at either end for a booking outside them.
 *
 * @param day - The plan day, at UTC midnight
 * @param hours - The hours of a day the panel draws
 * @param bin - A bin's length, in milliseconds
 * @param bookings - The day's bookings in the panel's lanes
 * @returns The bins: the first's start, and their count — at least one
 */
export function dayBins(day: Date, hours: { readonly from: number; readonly to: number }, bin: number, bookings: Iterable<Pick<Booking, "at" | "end">>): DayBins {
    const opens = day.getTime() + hours.from * 3_600_000, closes = day.getTime() + Math.min(24, hours.to) * 3_600_000;
    let before = 0, after = binsIn(closes - opens, bin);
    for (const booking of bookings) {
        // The bin holding its start, and the one after its last: a booking that runs past midnight is drawn to the day's end.
        const first = Math.floor((booking.at.getTime() - opens) / bin);
        const last = Math.min(first + binsOf(booking, bin), Math.ceil((day.getTime() + DAY - opens) / bin));
        before = Math.min(before, first);
        after = Math.max(after, last);
    }
    return { from: new Date(opens + before * bin), count: after - before };
}

/** Where a booking may start: a bin of a lane. */
export interface LaneBin { readonly lane: string; readonly at: Date }

/**
 * The first bin of a day where a booking fits, by its time, then by the lanes' order (#2095): free for as long as the booking
 * takes, and over by the hour the panel closes.
 *
 * @param day - The plan day, at UTC midnight
 * @param hours - The hours of a day the panel draws
 * @param bin - A bin's length, in milliseconds
 * @param lanes - The lanes it may go in, each with how far its bins are offset, in milliseconds
 * @param bookings - The bookings as drafted, by key
 * @param bins - How many bins the booking takes
 * @returns The bin; `undefined` where no lane has room that day
 */
export function firstFreeBin(day: Date, hours: { readonly from: number; readonly to: number }, bin: number, lanes: readonly { readonly key: string; readonly offset: number }[],
    bookings: ReadonlyMap<string, Booking>, bins: number): LaneBin | undefined {
    const { from, count } = dayBins(day, hours, bin, []);
    for (let i = 0; i + bins <= count; i++) for (const { key, offset } of lanes) {
        const at = new Date(from.getTime() + i * bin + offset);
        if (laneTaken(bookings, key, at, new Date(at.getTime() + bins * bin), bin) === undefined) return { lane: key, at };
    }
    return undefined;
}
