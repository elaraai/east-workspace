/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/**
 * Shared UTC boundaries — a day's start, a week's, the period a date is in, and whether two instants fall on one day —
 * and the one test of a place in time against a window.
 */
import { DateTimeType, compareFor, isVariant, type option } from "@elaraai/east";
import { asTimeInstant, compareScheduleInstant, type ScheduleInstantValue } from "./instant.js";

/** A day, in milliseconds. */
export const DAY = 86_400_000;
/** Main-panel width at which scheduling builders use explicit-action cards. */
export const NARROW_WIDTH = 480;
/** The start of a UTC day. */
export function dayStart(date: Date | number): Date {
    const value = typeof date === "number" ? new Date(date) : date;
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}
/** The first day of a week, without local-time or daylight-saving shifts. */
export function weekStart(date: Date, sunday: boolean): Date {
    const day = dayStart(date);
    const offset = (day.getUTCDay() + (sunday ? 0 : 6)) % 7;
    return new Date(day.getTime() - offset * DAY);
}

/** A period a schedule shows: a day, a week or a calendar month. */
export type Period = "day" | "week" | "month";

/** A span of time, `[from, to)`. */
export interface Range { readonly from: Date; readonly to: Date }

/**
 * The period holding a date: its day, its week from the week's first day, or its calendar month — what a Calendar's view
 * and an Allocation's panel that holds draw.
 *
 * @param date - The date
 * @param period - The period
 * @param sunday - Whether a week starts on a Sunday; else on a Monday
 * @returns The period, `[from, to)`
 */
export function periodRange(date: Date | number, period: Period, sunday: boolean): Range {
    const day = dayStart(date);
    if (period === "month") {
        return { from: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1)), to: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1)) };
    }
    const from = period === "week" ? weekStart(day, sunday) : day;
    return { from, to: new Date(from.getTime() + (period === "week" ? 7 : 1) * DAY) };
}

const compareDate = compareFor(DateTimeType);

/**
 * Whether two instants fall on one UTC day: their days' starts, by East's own ordering (east-workspace#1650), never by
 * their epochs or the words a formatter prints of them. What marks a Calendar's day as today, and says a save's time
 * alone where it was made today.
 *
 * @param a - One instant
 * @param b - The other
 * @returns Whether they fall on one UTC day
 */
export function sameDay(a: Date, b: Date): boolean {
    return compareDate(dayStart(a), dayStart(b)) === 0;
}

/**
 * Whether a place in time meets a half-open window `[from, to)`: a span that
 * overlaps it — starting before the window's end, and ending after its start —
 * or an instant inside it, from its start: an event with no end, or one that
 * ends where it starts. What a window's read takes, what a period of a
 * Calendar or a Roster holds, and what an optimiser's answer is held to
 * (east-workspace#1622, rule 11).
 *
 * @param start - Where it starts
 * @param end - Where it ends; `undefined` for an instant
 * @param from - The window's start
 * @param to - The window's end, which it does not hold
 * @returns Whether the window holds it
 */
export function meetsWindow(start: Date, end: Date | undefined, from: Date, to: Date): boolean {
    if (compareDate(start, to) >= 0) return false;
    return end !== undefined && compareDate(end, start) > 0 ? compareDate(end, from) > 0 : compareDate(start, from) >= 0;
}

/**
 * Whether a schedule position (time or number) meets a half-open window `[from, to)` on the same axis.
 *
 * @param start - Where it starts
 * @param end - Where it ends; `undefined` for an instant
 * @param from - The window's start
 * @param to - The window's end, which it does not hold
 * @returns Whether the window holds it
 */
export function meetsInstantWindow(
    start: ScheduleInstantValue,
    end: ScheduleInstantValue | undefined,
    from: ScheduleInstantValue,
    to: ScheduleInstantValue,
): boolean {
    if (start.type !== from.type || from.type !== to.type) return false;
    if (compareScheduleInstant(start, to) >= 0) return false;
    return end !== undefined && end.type === start.type && compareScheduleInstant(end, start) > 0
        ? compareScheduleInstant(end, from) > 0
        : compareScheduleInstant(start, from) >= 0;
}

type PlacedDate = { readonly start: option<Date>; readonly end: option<Date> };
type PlacedInstant = { readonly start: option<ScheduleInstantValue>; readonly end: option<ScheduleInstantValue> };

/**
 * Whether an event's place in time falls outside a half-open window
 * (east-workspace#1622, rule 11): it meets no part of it ({@link meetsWindow}).
 * An event with no place — a backlog row, or one not read — counts as inside.
 *
 * @param placed - The event's start and end, as its kind reads them; `undefined` for one not read
 * @param window - The window: `from`, and `to`, which it does not hold
 * @returns Whether it falls outside
 */
export function placedOutside(
    placed: PlacedDate | PlacedInstant | undefined,
    window: { readonly from: Date; readonly to: Date },
): boolean {
    if (placed === undefined || placed.start.type !== "some") return false;
    const s = placed.start.value;
    const e = placed.end.type === "some" ? placed.end.value : undefined;
    if (isVariant(s)) {
        return !meetsInstantWindow(
            s,
            e !== undefined && isVariant(e) ? e : undefined,
            asTimeInstant(window.from),
            asTimeInstant(window.to),
        );
    }
    return !meetsWindow(s, e !== undefined && !isVariant(e) ? e : undefined, window.from, window.to);
}
