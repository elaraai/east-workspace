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
 * steps to its day and selects it there, and the box shows its key. Over several
 * booking kinds each is searched by the same code (`panels-find.ts`). A booking the
 * rail's narrowing hides on the board says so, as every builder's line does (the
 * shared hidden pick) — `· hidden by Area: South — picking it clears that
 * filter` once e3 has said, `· hidden by the filters` until then — through the
 * board's sources that hide it (`panels-hidden.ts`). Its words are the board's message
 * table's: a query no booking's key matches says so, and that a booking's key is in its
 * Details, where the board has them (`messages.ts`).
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from "@elaraai/east";
import type { Formatters } from "@elaraai/east-ui-components";
import { formatDatePattern } from "@elaraai/east-ui-components/internal";
import { STRING_KEYS, type KindKeys } from "../shared/schedule/kind-keys.js";
import { allocationsOf, type AllocationDomain, type AllocationValue } from "./model.js";

const keyEqual = equalFor(StringType);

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
    const { roles } = value.booking.read(domain.encodeRow(row));
    return { key: id, at: roles.at, lane: roles.lane, request: roles.request.type === "some" ? roles.request.value : undefined, allocations: allocationsOf(roles).map(p => p.key) };
}
