/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Search Records (#1398): the board's toolbar's key search over its bookings'
 * record by primary key — never a field search, which is the rail's, and never
 * what the day draws. It is every builder's Search Records
 * (`shared/schedule/search-records.ts`) over the bookings' source of the slice: the
 * record sought through e3 with no choice of the viewer's — on a page whose
 * source holds a scope (#1621), among the scope's rows alone — each row a list
 * shows read for its roles by the booking kind's `read`. A line names a booking by its
 * key, its request — or that it is a reservation — its lane and its time, and
 * its day; a pick hands the board the booking and what hides it (`onPick`), which
 * steps to its day and selects it there, and the box shows its key. A booking the
 * rail's narrowing hides on the board says so, as every builder's line does (the
 * shared hidden pick) — `· hidden by Area: South — picking it clears that
 * filter` once e3 has said, `· hidden by the filters` until then — through the
 * board's sources that hide it (`hidden.ts`). Its words are the board's message
 * table's: a query no booking's key matches says so, and that a booking's key is in its
 * Details, where the board has them (`messages.ts`).
 *
 * @packageDocumentation
 */

import { useLayoutEffect, useMemo, useRef } from "react";
import { StringType, equalFor, type ValueTypeOf } from "@elaraai/east";
import type { RecordSliceBindType } from "@elaraai/east-ui/internal";
import type { Formatters, KeySearchSource } from "@elaraai/east-ui-components";
import { formatDatePattern } from "@elaraai/east-ui-components/internal";
import { hiddenLine, type RowHidden } from "../shared/schedule/hidden.js";
import { STRING_KEYS, kindKeys, type KindKeys } from "../shared/schedule/kind-keys.js";
import { readsRows, useSearchRecords, type SoughtSource } from "../shared/schedule/search-records.js";
import type { HiddenBookings } from "./hidden.js";
import type { AllocationWords } from "./messages.js";
import { allocationsOf, type AllocationDomain, type AllocationValue } from "./model.js";
import { one } from "./nouns.js";

const keyEqual = equalFor(StringType);

/** A record Slice's part: the bookings' source of the slice. */
type RecordPart = ValueTypeOf<RecordSliceBindType>;

/** A booking Search Records found: its key, and its place — its day and time, its lane — its request and its resources. */
export interface FoundBooking {
    readonly key: string;
    readonly at: Date;
    readonly lane: string;
    /** Its request's key; `undefined` for a reservation. */
    readonly request: string | undefined;
    /** The resources it has allocations on, the largest allocation first: the first, the one it is shown on. */
    readonly allocations: readonly string[];
}

/**
 * How a found booking reads in the list: its key, its request — or that it is a reservation — its lane and time, and its day.
 *
 * @param booking - The booking
 * @param value - The payload: the lanes and the requests that name a booking's
 * @param format - The app's formatters
 * @param keys - The bookings' keys for formatting non-String keys; String's by default (#1903)
 * @param keyLabel - Optional precomputed display label for `booking.key`
 * @returns Its line
 */
export function foundBookingLine(
    booking: FoundBooking,
    value: Pick<AllocationValue, "lanes" | "requests" | "labels">,
    format: Pick<Formatters, "weekdayDate">,
    keys: KindKeys = STRING_KEYS,
    keyLabel?: string,
): string {
    const lane = value.lanes.find(l => keyEqual(l.key, booking.lane))?.label ?? booking.lane;
    const request = booking.request === undefined ? "reserved" : value.requests.find(a => keyEqual(a.key, booking.request!))?.label ?? booking.request;
    return [keyLabel ?? keys.labelOfText(booking.key), request, `${lane} ${formatDatePattern("HH:mm", booking.at)}`, format.weekdayDate(booking.at)].join(" · ");
}

/**
 * A row of the bookings' record as Search Records lists it: its place, its request and its resources, by the booking
 * kind's own `read`.
 *
 * @param value - The kind: its `read`
 * @param domain - Its row type's domain
 * @param id - The booking's key
 * @param row - Its row
 * @returns The booking
 */
export function foundBookingOf(value: Pick<AllocationValue, "booking">, domain: AllocationDomain, id: string, row: unknown): FoundBooking {
    const roles = value.booking.read(domain.encodeRow(row));
    return { key: id, at: roles.at, lane: roles.lane, request: roles.request.type === "some" ? roles.request.value : undefined, allocations: allocationsOf(roles).map(p => p.key) };
}

/** Props of {@link useAllocationFind}. */
export interface AllocationFindProps {
    /** The payload: its booking kind's `read`, its lanes and its requests. */
    readonly value: AllocationValue;
    /** The booking row type's domain: what a row's bytes are written by. */
    readonly domain: AllocationDomain;
    /** The bookings' source of the slice: the record sought; `undefined` with none, and no search. */
    readonly part: RecordPart | undefined;
    /** The board's words: the app's formatters, which word a choice as the rail does, and its message table. */
    readonly words: AllocationWords;
    /** Which of the board's sources hide a booking, and what e3 has said of it (the hidden pick). */
    readonly hidden: HiddenBookings;
    /** Told the booking a pick lands on, and what hides it on the board, as far as e3 has said; `undefined` for one nothing hides. */
    readonly onPick: (booking: FoundBooking, hidden: readonly RowHidden[] | undefined) => void;
}

/**
 * Search Records' source, for the shared key search's toolbar item (see the module docs).
 *
 * @param props - The payload, the domain, the bookings' source, the words, the hidden pick and the pick
 * @returns The source; `undefined` without a source of the bookings to seek
 */
export function useAllocationFind({ value, domain, part, words, hidden, onPick }: AllocationFindProps): KeySearchSource | undefined {
    const latest = useRef({ value, domain, words, hidden, onPick });
    useLayoutEffect(() => { latest.current = { value, domain, words, hidden, onPick }; });
    // The bookings' keys at their record's own key type: a number typed into the box is a number key.
    const bookingKeys = value.booking.kind.editing.keyType;
    const keys = useMemo(() => (bookingKeys.type === "some" ? kindKeys(bookingKeys.value) : STRING_KEYS), [bookingKeys]);
    // The bookings' own source hides no booking on the board: their lanes', resources' and requests' do (`hidings`).
    const sources = useMemo((): SoughtSource<FoundBooking>[] => (part === undefined ? [] : [{
        part, keys,
        read: readsRows((id, row) => foundBookingOf(latest.current.value, latest.current.domain, id, row)),
    }]), [part, keys]);
    return useSearchRecords({
        name: "Allocation", resetKey: "allocation", sources,
        line: ({ item: booking, hidden: hides }) => {
            const { value: board, words: format } = latest.current;
            const shownKey = keys.labelOfText(booking.key);
            const line = foundBookingLine(booking, board, format, keys, shownKey);
            // A pick shows the booking's key in the box (human-formatted for complex keys, #1903).
            return { label: hides === undefined ? line : `${line} · ${hiddenLine(hides, format, format.m)}`, text: keys.complex ? shownKey : booking.key };
        },
        onPick: ({ item, hidden: hides }) => { latest.current.onPick(item, hides); },
        // What it searches, where nothing matches: bookings' keys, which a booking's Details show where the board has them.
        noMatchesText: words.m.keySearchNoMatches({ inspector: value.inspector, booking: one(value.labels.booking) }),
        hidings: (bookings) => bookings.map((booking) => latest.current.hidden.hidingsOf(booking)),
        // The lines are listed again as e3 says what hides a booking, and as what the narrowing shows moves.
        relistBy: [hidden.relist],
    });
}
