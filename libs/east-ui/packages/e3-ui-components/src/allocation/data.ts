/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's reads of the app's records (#1372, `Builder Interfaces
 * Spec.md` §7.5, §9), in a component of its own, as the Roster's week is
 * (#1343): the day's bookings through the booking kind's `rows` — over the day, the
 * range the board's navigation writes into the bookings' source of the slice — the
 * own row of the period holding the day, the day's or its week's (#1550),
 * through the periods' `rows`, and the open picker's month's rows through the
 * same, as one span, a week's row marking each of its days; and, beside a
 * reference record the app's check reads (#1551), its rows overlapping the
 * day, through its window, each decoded once. What it reads is kept by its bytes: a
 * row read again as it was keeps its decoded row, so a render never decodes it
 * again, and the frame is handed what it reads only when that moves. While the
 * day's read is in flight the frame is covered (A80); a day it has not read is
 * never drawn as empty. Once the day has landed, the days either side are read
 * ahead (`shared/schedule/read-ahead.ts`, #1398, CL7), in a read of their own,
 * so a step to one shows it at once and a page of theirs landing runs the
 * day's read no more; a step further drops their reads. A read of the day the
 * board already holds, under a new narrowing of the bookings' own source, is the
 * bookings being filtered (`Filtering bookings…`), never a day being loaded.
 *
 * @packageDocumentation
 */

import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { BlobType, DateTimeType, DictType, SortedMap, StringType, equalFor, printFor, type ValueTypeOf } from "@elaraai/east";
import { SchedulePeriodStatusType } from "@elaraai/e3-ui/internal";
import { RecordSliceWhereType, type RecordSliceBindType } from "@elaraai/east-ui/internal";
import { useTrackedEvaluation } from "@elaraai/east-ui-components";
import { keptReference, referenceDecoder, type ReferenceRows } from "../shared/schedule/reference.js";
import { useReadAhead } from "../shared/schedule/use-read-ahead.js";
import { DAY, allocationDomain, byWeek, compareDate, compareString, periodSpan, type AllocationValue, type Day, type StoredBooking } from "./model.js";

const sameBytes = equalFor(BlobType);
const samePicker = equalFor(DictType(DateTimeType, SchedulePeriodStatusType));
const printWhere = printFor(RecordSliceWhereType);
const sameText = equalFor(StringType);

/**
 * The bookings' own source's narrowing, apart from the day the board writes into
 * its range (#1398): what a read of the day is filtered by. The board's
 * navigation moves the range alone, so a day step leaves it as it is.
 *
 * @param part - The bookings' source's part of the slice; `undefined` with none
 * @returns The narrowing's choices, printed; `""` with no part
 */
export function bookingChoicesOf(part: ValueTypeOf<RecordSliceBindType> | undefined): string {
    if (part === undefined) return "";
    const range = part.config.range.type === "some" ? part.config.range.value : undefined;
    const choices = new SortedMap([...part.read().where].filter(([field]) => field !== range), compareString);
    return printWhere(choices);
}

/**
 * Whether the read in flight is the day's bookings under a new narrowing of their
 * own source (#1398): the board holds a complete read of the day it shows,
 * made under other choices, which stands in — `Filtering bookings…` — rather than
 * a day it has not read — `Loading Wed 12 May`.
 *
 * @param loading - Whether a read the day needs is in flight
 * @param landed - The day and the choices of the last complete read; `undefined` before one
 * @param day - The day the board shows
 * @param choices - The bookings' source's choices now ({@link bookingChoicesOf})
 * @returns Whether the read in flight is a filtering of the day's bookings
 */
export function filteringBookings(loading: boolean, landed: { readonly day: Date; readonly choices: string } | undefined, day: Date, choices: string): boolean {
    return loading && landed !== undefined && compareDate(landed.day, day) === 0 && !sameText(landed.choices, choices);
}

/** A day's status, as its period's row says it. */
type Status = Day["status"];

/** What the board has read of its records for a day. */
export interface AllocationData {
    /** The day it is of. */
    readonly day: Date;
    /** The day's stored bookings, by key: what its window read. */
    readonly bookings: ReadonlyMap<string, StoredBooking>;
    /** The own row's bytes of the period holding the day — the day's, or its week's (#1550); `undefined` for one with no row, or a board with no periods. */
    readonly period: Uint8Array | undefined;
    /** The open picker's days' statuses, by day — each day of a week its week's (#1550): a day whose period has no row is not among them. */
    readonly picker: SortedMap<Date, Status>;
    /**
     * The rows of the reference record the app's check reads (#1551): those overlapping the day, every one whatever the
     * slice holds; `undefined` without one.
     */
    readonly reference: ReferenceRows | undefined;
    /** Whether a read the day needs — its bookings, its row or its reference rows — is in flight. */
    readonly loading: boolean;
    /** Whether the read in flight is the day's bookings under a new narrowing of their own source, the last narrowing's standing in ({@link filteringBookings}). */
    readonly filtering: boolean;
    /** Whether a complete read of the day has landed. */
    readonly ready: boolean;
    /**
     * Whether a complete read of any day has landed: the frame's cold load is
     * over (#1398, CL5), and a day not read yet is read with the frame live,
     * its geometry drawn and its placeholders where its content goes.
     */
    readonly landed: boolean;
    /** Why the latest read failed. */
    readonly error: string | undefined;
}

const NO_BOOKINGS: ReadonlyMap<string, StoredBooking> = new Map();
const NO_STATUSES = new SortedMap<Date, Status>([], compareDate);

/**
 * The frame's data before its reader first reports: nothing held, a read in flight.
 *
 * @param day - The day the frame shows
 * @returns The state
 */
export function initialAllocationData(day: Date): AllocationData {
    return { day, bookings: NO_BOOKINGS, period: undefined, picker: NO_STATUSES, reference: undefined, loading: true, filtering: false, ready: false, landed: false, error: undefined };
}

/** Bookings read again, each kept as it was where its bytes are: the same object, its row not decoded again. */
function keptBookings(read: ReadonlyMap<string, { roles: StoredBooking["roles"]; row: Uint8Array }>, held: ReadonlyMap<string, StoredBooking> | undefined,
    decode: (bytes: Uint8Array) => unknown): ReadonlyMap<string, StoredBooking> {
    const out = new SortedMap<string, StoredBooking>([], compareString);
    let same = held !== undefined && held.size === read.size;
    for (const [key, entry] of read) {
        const was = held?.get(key);
        if (was !== undefined && sameBytes(was.bytes, entry.row)) { out.set(key, was); continue; }
        same = false;
        out.set(key, { roles: entry.roles, bytes: entry.row, row: decode(entry.row) });
    }
    return same && held !== undefined ? held : out;
}

/**
 * Reads the day (see the module docs).
 *
 * @param value - The payload
 * @param day - The plan day, at UTC midnight
 * @param pickerDays - The open picker's days, in order
 * @param choices - The bookings' own source's narrowing, apart from the day ({@link bookingChoicesOf})
 * @returns What the board has read of the day
 */
export function useAllocationData(value: AllocationValue, day: Date, pickerDays: readonly Date[], choices: string): AllocationData {
    // What was read last, kept by its bytes across reads.
    const held = useRef<{ bookings?: ReadonlyMap<string, StoredBooking>; picker?: SortedMap<Date, Status>; reference?: ReferenceRows }>({});
    // The day and the bookings' choices the last complete read was made under.
    const landed = useRef<{ day: Date; choices: string } | undefined>(undefined);
    const read = useCallback(() => {
        const domain = allocationDomain(value.booking.rowType);
        let loading = false;
        const next = new Date(day.getTime() + DAY);
        const rows = value.booking.rows(day, next);
        let bookings: ReadonlyMap<string, StoredBooking> | undefined;
        if (rows.type === "some") bookings = keptBookings(rows.value, held.current.bookings, domain.decodeRow);
        else loading = true;
        // The own row of the period holding the day, by its start — the day's, or its week's (#1550); and the open picker's
        // days, one span from its first day to the day after its last.
        let period: Uint8Array | undefined;
        let picker = NO_STATUSES;
        if (value.periods.type === "some") {
            const periods = value.periods.value;
            const own = periodSpan(value, day);
            const got = periods.rows(own.from, own.to);
            if (got.type === "some") period = got.value.get(own.from);
            else loading = true;
            const first = pickerDays[0], last = pickerDays[pickerDays.length - 1];
            if (first !== undefined && last !== undefined) {
                const span = periods.rows(first, new Date(last.getTime() + DAY));
                if (span.type === "some") {
                    // A week's row marks each of its days (#1550): the picker shows each day's week as published.
                    const length = byWeek(value) ? 7 : 1;
                    const statuses = new SortedMap<Date, Status>([], compareDate);
                    for (const [at, bytes] of span.value) {
                        const status = periods.status(bytes);
                        for (let i = 0; i < length; i++) statuses.set(new Date(at.getTime() + i * DAY), status);
                    }
                    const was = held.current.picker;
                    picker = was !== undefined && samePicker(was, statuses) ? was : statuses;
                }
            }
        }
        // The reference record the app's check reads (#1551): its rows overlapping the day — every one, whatever the slice
        // holds — each decoded once.
        let reference: ReferenceRows | undefined;
        if (value.reference.type === "some") {
            const got = value.reference.value.rows(day, next);
            if (got.type === "some") reference = keptReference(got.value, held.current.reference, referenceDecoder(value.reference.value.rowType));
            else loading = true;
        }
        return { bookings, period, picker, reference, loading };
    }, [value, day, pickerDays]);
    const { result } = useTrackedEvaluation(read);
    // Once the day has landed, the days either side are read ahead (#1398, CL7) — in a read of their own, so a page of
    // theirs landing runs the day's read no more: a step to one shows it at once.
    const at = day.getTime();
    const neighbours = useMemo(() => [new Date(at + DAY), new Date(at - DAY)], [at]);
    const readNext = useCallback((from: Date) => {
        value.booking.rows(from, new Date(from.getTime() + DAY));
        // Its period's row, the day's or its week's (#1550): a day of the same week reads the read in hand.
        if (value.periods.type === "some") { const own = periodSpan(value, from); value.periods.value.rows(own.from, own.to); }
        if (value.reference.type === "some") value.reference.value.rows(from, new Date(from.getTime() + DAY));
    }, [value]);
    useReadAhead(result.ok && !result.value.loading && result.value.bookings !== undefined, neighbours, readNext);
    // The last complete read of a day: a newer one in flight keeps it, so a page landing redraws nothing until the read is whole.
    const complete = useRef<AllocationData | undefined>(undefined);
    if (result.ok) {
        const got = result.value;
        held.current = { ...(got.bookings === undefined ? {} : { bookings: got.bookings }), ...(Object.is(got.picker, NO_STATUSES) ? {} : { picker: got.picker }),
            ...(got.reference === undefined ? {} : { reference: got.reference }) };
        const was = complete.current;
        if (!got.loading && got.bookings !== undefined) {
            landed.current = { day, choices };
            if (was === undefined || compareDate(was.day, day) !== 0 || !Object.is(was.bookings, got.bookings) || !Object.is(was.reference, got.reference)
                || !Object.is(was.picker, got.picker) || (was.period === undefined ? got.period !== undefined : got.period === undefined || !sameBytes(was.period, got.period))) {
                complete.current = { day, bookings: got.bookings, period: got.period, picker: got.picker, reference: got.reference, loading: false, filtering: false, ready: true, landed: true,
                    error: undefined };
            }
        }
    }
    const last = complete.current;
    // A day moved to holds nothing of the day before it: its read is in flight until it lands.
    const current = last !== undefined && compareDate(last.day, day) === 0 ? last : undefined;
    const everLanded = last !== undefined;
    const loading = result.ok ? result.value.loading || current === undefined : false;
    const filtering = filteringBookings(loading, landed.current, day, choices);
    const error = result.ok ? undefined : result.error instanceof Error ? result.error.message : String(result.error);
    return useMemo(() => current === undefined ? { ...initialAllocationData(day), loading, landed: everLanded, error }
        : current.loading === loading && current.filtering === filtering && current.error === error ? current : { ...current, loading, filtering, error },
    [current, day, loading, filtering, everLanded, error]);
}

/**
 * The day's reads, in a component of its own (#1343): each page and search
 * that lands re-runs it alone, and it hands the frame what it read only when
 * what the frame shows moves.
 *
 * @param props - The payload, the day, the open picker's days, the bookings' source's choices, and where the data goes
 * @returns Nothing: it reads
 */
export function AllocationDataReader({ value, day, pickerDays, choices, onData }: {
    value: AllocationValue; day: Date; pickerDays: readonly Date[]; choices: string; onData: (data: AllocationData) => void;
}): null {
    const data = useAllocationData(value, day, pickerDays, choices);
    const reported = useRef<AllocationData | undefined>(undefined);
    useLayoutEffect(() => {
        if (Object.is(reported.current, data)) return;
        reported.current = data;
        onData(data);
    });
    return null;
}
