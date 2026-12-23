/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's reads of the app's records (#1372, `Builder Interfaces
 * Spec.md` §7.5, §9), in a component of its own, as the Roster's week is
 * (#1343): each booking kind's bookings through its `rows` — over the day, the
 * range the board's navigation writes into the bookings' source of the slice, or
 * over all a board with panels draws from (#2093, {@link AllocationReads}) — the
 * own rows of the periods it shows, a day's or its week's (#1550),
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
import { BlobType, DateTimeType, DictType, SortedMap, StringType, StructType, equalFor, printFor, type ValueTypeOf } from "@elaraai/east";
import { SchedulePeriodStatusType } from "@elaraai/e3-ui/internal";
import { RecordSliceWhereType, type RecordSliceBindType } from "@elaraai/east-ui/internal";
import { useTrackedEvaluation } from "@elaraai/east-ui-components";
import { keptReference, referenceDecoder, type ReferenceRows } from "../shared/schedule/reference.js";
import { useReadAhead } from "../shared/schedule/use-read-ahead.js";
import type { Range } from "../shared/schedule/window.js";
import { DAY, allocationDomain, byWeek, compareDate, compareString, periodSpan, type AllocationPayload, type Day, type KindPart, type StoredBooking } from "./model.js";

const sameBytes = equalFor(BlobType);
const samePicker = equalFor(DictType(DateTimeType, SchedulePeriodStatusType));
const printWhere = printFor(RecordSliceWhereType);
const sameText = equalFor(StringType);
const samePeriods = equalFor(DictType(DateTimeType, BlobType));
const sameRange = equalFor(StructType({ from: DateTimeType, to: DateTimeType }));

/** What a board reads its records over: one day of a board without panels, or all that a board with them draws from. */
export interface AllocationReads {
    /** The plan day: what the reference record the check reads is read over. */
    readonly day: Date;
    /** The time every kind's bookings are read over. */
    readonly window: Range;
    /** The time the own rows of the board's periods are read over: whole periods. */
    readonly periods: Range;
}

/**
 * What a board without panels reads for a day: its bookings, and the own row of the period holding it, the day's or its week's (#1550).
 *
 * @param value - The payload: its periods, and the day its week starts on
 * @param day - The plan day, at UTC midnight
 * @returns The day's reads
 */
export function dayReads(value: Pick<AllocationPayload, "periods" | "settings">, day: Date): AllocationReads {
    return { day, window: { from: day, to: new Date(day.getTime() + DAY) }, periods: periodSpan(value, day) };
}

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
 * @param loading - Whether a read the board needs is in flight
 * @param landed - What the last complete read was over, and its choices; `undefined` before one
 * @param window - What the board shows is read over
 * @param choices - The bookings' sources' choices now ({@link bookingChoicesOf})
 * @returns Whether the read in flight is a filtering of the bookings held
 */
export function filteringBookings(loading: boolean, landed: { readonly window: Range; readonly choices: string } | undefined, window: Range, choices: string): boolean {
    return loading && landed !== undefined && sameRange(landed.window, window) && !sameText(landed.choices, choices);
}

/** A day's status, as its period's row says it. */
type Status = Day["status"];

/** Each booking kind's stored bookings, by its slot, then by key. */
export type StoredByKind = ReadonlyMap<string, ReadonlyMap<string, StoredBooking>>;

/** What the board has read of its records. */
export interface AllocationData {
    /** What it was read over. */
    readonly reads: AllocationReads;
    /** Each kind's stored bookings: what the window read of them. */
    readonly bookings: StoredByKind;
    /** The own rows' bytes of the periods read, by each one's start — a day's, or a week's (#1550): one with no row is not among them, and none are on a board with no periods. */
    readonly periods: SortedMap<Date, Uint8Array>;
    /** The open picker's days' statuses, by day — each day of a week its week's (#1550): a day whose period has no row is not among them. */
    readonly picker: SortedMap<Date, Status>;
    /**
     * The rows of the reference record the app's check reads (#1551): those overlapping the day, every one whatever the
     * slice holds; `undefined` without one.
     */
    readonly reference: ReferenceRows | undefined;
    /** Whether a read the board needs — its bookings, its periods' rows or its reference rows — is in flight. */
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

const NO_BOOKINGS: StoredByKind = new Map();
const NO_PERIODS = new SortedMap<Date, Uint8Array>([], compareDate);
const NO_STATUSES = new SortedMap<Date, Status>([], compareDate);

/**
 * The frame's data before its reader first reports: nothing held, a read in flight.
 *
 * @param reads - What the frame shows is read over
 * @returns The state
 */
export function initialAllocationData(reads: AllocationReads): AllocationData {
    return { reads, bookings: NO_BOOKINGS, periods: NO_PERIODS, picker: NO_STATUSES, reference: undefined, loading: true, filtering: false, ready: false, landed: false, error: undefined };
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

/** The bookings of every kind read again: the same map where each kind's is, a kind not read yet left out. */
function keptKinds(kinds: readonly KindPart[], window: Range, held: StoredByKind | undefined): { readonly bookings: StoredByKind; readonly loading: boolean } {
    const out = new Map<string, ReadonlyMap<string, StoredBooking>>();
    let same = held !== undefined && held.size === kinds.length, loading = false;
    for (const { booking } of kinds) {
        const slot = booking.kind.key, rows = booking.rows(window.from, window.to);
        if (rows.type !== "some") { loading = true; same = false; continue; }
        const was = held?.get(slot), now = keptBookings(rows.value, was, allocationDomain(booking.rowType).decodeRow);
        if (!Object.is(was, now)) same = false;
        out.set(slot, now);
    }
    return { bookings: same && held !== undefined ? held : out, loading };
}

/**
 * Reads the board's records (see the module docs).
 *
 * @param value - The payload
 * @param reads - What it is read over: memoised, so a read is not built again each render
 * @param ahead - What is read ahead once it has landed, nearest first; memoised too
 * @param pickerDays - The open picker's days, in order
 * @param choices - The bookings' own sources' narrowing, apart from the time the board writes there ({@link bookingChoicesOf})
 * @returns What the board has read
 */
export function useAllocationData(value: AllocationPayload, reads: AllocationReads, ahead: readonly AllocationReads[], pickerDays: readonly Date[], choices: string): AllocationData {
    // What was read last, kept by its bytes across reads.
    const held = useRef<{ bookings?: StoredByKind; periods?: SortedMap<Date, Uint8Array>; picker?: SortedMap<Date, Status>; reference?: ReferenceRows }>({});
    // What the last complete read was over, and the bookings' choices it was made under.
    const landed = useRef<{ window: Range; choices: string } | undefined>(undefined);
    const read = useCallback(() => {
        const { day } = reads;
        const { bookings, loading: waiting } = keptKinds(value.kinds, reads.window, held.current.bookings);
        let loading = waiting;
        // The own rows of the periods shown, by each one's start — a day's, or a week's (#1550); and the open picker's
        // days, one span from its first day to the day after its last.
        let own = NO_PERIODS;
        let picker = NO_STATUSES;
        if (value.periods.type === "some") {
            const periods = value.periods.value;
            const got = periods.rows(reads.periods.from, reads.periods.to);
            if (got.type === "some") {
                const was = held.current.periods, now = new SortedMap<Date, Uint8Array>(got.value, compareDate);
                own = was !== undefined && samePeriods(was, now) ? was : now;
            } else loading = true;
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
            const got = value.reference.value.rows(day, new Date(day.getTime() + DAY));
            if (got.type === "some") reference = keptReference(got.value, held.current.reference, referenceDecoder(value.reference.value.rowType));
            else loading = true;
        }
        return { bookings, periods: own, picker, reference, loading };
    }, [value, reads, pickerDays]);
    const { result } = useTrackedEvaluation(read);
    // Once what the board shows has landed, what a step either side shows is read ahead (#1398, CL7) — in a read of its own,
    // so a page of theirs landing runs the board's read no more: a step to one shows it at once.
    const readNext = useCallback((next: AllocationReads) => {
        for (const { booking } of value.kinds) booking.rows(next.window.from, next.window.to);
        // Its periods' rows, a day's or its week's (#1550): a day of the same week reads the read in hand.
        if (value.periods.type === "some") value.periods.value.rows(next.periods.from, next.periods.to);
        if (value.reference.type === "some") value.reference.value.rows(next.day, new Date(next.day.getTime() + DAY));
    }, [value]);
    useReadAhead(result.ok && !result.value.loading, ahead, readNext);
    // The last complete read: a newer one in flight keeps it, so a page landing redraws nothing until the read is whole.
    const complete = useRef<AllocationData | undefined>(undefined);
    if (result.ok) {
        const got = result.value;
        held.current = { bookings: got.bookings, periods: got.periods, ...(Object.is(got.picker, NO_STATUSES) ? {} : { picker: got.picker }),
            ...(got.reference === undefined ? {} : { reference: got.reference }) };
        const was = complete.current;
        if (!got.loading) {
            landed.current = { window: reads.window, choices };
            if (was === undefined || !sameReads(was.reads, reads) || !Object.is(was.bookings, got.bookings) || !Object.is(was.reference, got.reference)
                || !Object.is(was.picker, got.picker) || !Object.is(was.periods, got.periods)) {
                complete.current = { reads, bookings: got.bookings, periods: got.periods, picker: got.picker, reference: got.reference, loading: false, filtering: false, ready: true, landed: true,
                    error: undefined };
            }
        }
    }
    const last = complete.current;
    // Time moved to holds nothing of the time before it: its read is in flight until it lands.
    const current = last !== undefined && sameReads(last.reads, reads) ? last : undefined;
    const everLanded = last !== undefined;
    const loading = result.ok ? result.value.loading || current === undefined : false;
    const filtering = filteringBookings(loading, landed.current, reads.window, choices);
    const error = result.ok ? undefined : result.error instanceof Error ? result.error.message : String(result.error);
    return useMemo(() => current === undefined ? { ...initialAllocationData(reads), loading, landed: everLanded, error }
        : current.loading === loading && current.filtering === filtering && current.error === error ? current : { ...current, loading, filtering, error },
    [current, reads, loading, filtering, everLanded, error]);
}

/** Whether two reads are over the same time. */
const sameReads = (a: AllocationReads, b: AllocationReads): boolean =>
    compareDate(a.day, b.day) === 0 && sameRange(a.window, b.window) && sameRange(a.periods, b.periods);

/**
 * The board's reads, in a component of its own (#1343): each page and search
 * that lands re-runs it alone, and it hands the frame what it read only when
 * what the frame shows moves.
 *
 * @param props - The payload, what it is read over and ahead, the open picker's days, the bookings' sources' choices, and where the data goes
 * @returns Nothing: it reads
 */
export function AllocationDataReader({ value, reads, ahead, pickerDays, choices, onData }: {
    value: AllocationPayload; reads: AllocationReads; ahead: readonly AllocationReads[]; pickerDays: readonly Date[]; choices: string; onData: (data: AllocationData) => void;
}): null {
    const data = useAllocationData(value, reads, ahead, pickerDays, choices);
    const reported = useRef<AllocationData | undefined>(undefined);
    useLayoutEffect(() => {
        if (Object.is(reported.current, data)) return;
        reported.current = data;
        onData(data);
    });
    return null;
}
