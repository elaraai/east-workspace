/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Which of the Allocation's sources hide a booking Search Records finds (#1398) —
 * the shared hidden pick's (`shared/schedule/hidden.ts`) over the board's own
 * sources: a booking the rail's narrowing hides on the board — its lane, its
 * request or its resources narrowed out, as the layout shown draws a booking
 * (`table-rows.ts`' `rowHiding`) — is hidden by the source of each, in the
 * slice's order, standing on the row of it the booking stands on there: its lane
 * in the lanes' source, its request in the requests', and the resource it is
 * shown on — its largest allocation — in the resources'. One hidden pick a source,
 * asked of the source's own record through its part. A resource the board
 * names on its own — its focus, the fit it ranks first — that the resources'
 * narrowing leaves out says why, as far as e3 has said (#1621): beyond the
 * page's scope, or hidden by a choice of the viewer's.
 *
 * @packageDocumentation
 */

import { useMemo } from "react";
import type { option } from "@elaraai/east";
import { askHiding, hiddenWhy, useRelist, useSourceHidden, type HiddenWhy, type RowHiding, type SourceHidden } from "../shared/schedule/hidden.js";
import type { FoundBooking } from "./find.js";
import type { AllocationValue } from "./model.js";
import { narrowingPart, narrowingSlot, type NarrowedSource } from "./narrowed.js";
import { one } from "./nouns.js";
import { rowHiding } from "./table-rows.js";

/**
 * What each source the rail narrows shows, as the board's layout draws a booking: `none` for a source that hides no booking
 * there — the resources' on the Timeline's lanes, the lanes' and the requests' on a phone's Timeline of resources.
 */
export interface BookingShown {
    readonly lanes: option<ReadonlySet<string>>;
    readonly resources: option<ReadonlySet<string>>;
    readonly requests: option<ReadonlySet<string>>;
}

/** The hidden pick over the bookings Search Records finds. */
export interface HiddenBookings {
    /**
     * The sources that hide a booking as the board draws it, in the slice's order, each with the row of it the booking stands on
     * there: what Search Records asks e3 of and words a booking's line by (`shared/schedule/search-records.ts`).
     *
     * @param booking - The booking, as Search Records found it
     * @returns The sources; none for a booking the narrowing shows
     */
    hidingsOf(booking: FoundBooking): readonly RowHiding[];
    /**
     * Why a resource the board names on its own, which the resources' narrowing leaves out, is not shown, as far as e3 has
     * said (`hiddenWhy`): beyond the page's scope, or hidden by a choice of the viewer's.
     *
     * @param resource - The resource, by its key
     * @returns Why; `undefined` while e3 has not said, on a page whose resources hold a scope beside a choice
     */
    whyResource(resource: string): HiddenWhy | undefined;
    /**
     * Asks e3 why some resources the board names, which the resources' narrowing leaves out, are not shown: each once at
     * the record's revision and the narrowing.
     *
     * @param resources - The resources, by their keys
     */
    askResources(resources: readonly string[]): void;
    /** Moves as answers land and as what the narrowing shows moves: the box lists its lines again. */
    readonly relist: number;
}

/** The sources the rail narrows a booking by, in the board's order. */
const SOURCES: readonly NarrowedSource[] = ["lanes", "resources", "requests"];

/** The app's noun for the row of each source a booking stands on: what its line names where the source's page does not hold it (#1621). */
const NOUN_OF = { lanes: "lane", resources: "resource", requests: "request" } as const satisfies Record<NarrowedSource, "lane" | "resource" | "request">;

/**
 * The row of a source a booking stands on: its lane, its request — a reservation has none — or the resource it is shown on,
 * its largest allocation.
 */
function rowOf(source: NarrowedSource, booking: FoundBooking): string | undefined {
    return source === "lanes" ? booking.lane : source === "requests" ? booking.request : booking.allocations[0];
}

/**
 * The hidden pick over the bookings Search Records finds (see the module docs).
 *
 * @param value - The payload: its slice, and the slots its sources are named by
 * @param shown - What each source shows, as the board's layout draws a booking
 * @returns The pick
 */
export function useHiddenBookings(value: AllocationValue, shown: BookingShown): HiddenBookings {
    // One hidden pick a source, asked of the source's own record through its part: the same three every render.
    const lanes = useSourceHidden("Allocation", useMemo(() => narrowingPart(value, "lanes"), [value]));
    const resources = useSourceHidden("Allocation", useMemo(() => narrowingPart(value, "resources"), [value]));
    const requests = useSourceHidden("Allocation", useMemo(() => narrowingPart(value, "requests"), [value]));
    // The sources in the slice's order: what the rail lists, and the order the line names their choices in.
    const order = useMemo(() => {
        const slots = value.slice.type === "some" ? value.slice.value.slice.parts.map(part => part.source) : [];
        return [...SOURCES].sort((a, b) => slots.indexOf(narrowingSlot(value, a)) - slots.indexOf(narrowingSlot(value, b)));
    }, [value]);
    // The lines are listed again as e3 says what hides a booking, and as what the narrowing shows moves.
    const relist = useRelist([lanes, resources, requests], [shown.lanes, shown.resources, shown.requests]);
    return useMemo((): HiddenBookings => {
        const picks: Record<NarrowedSource, SourceHidden> = { lanes, resources, requests };
        /** The sources that hide a booking as the board draws it, each with the row the booking stands on there. */
        const hidingsOf = (booking: FoundBooking): RowHiding[] => {
            const hides = rowHiding(booking.lane, { request: booking.request, allocations: booking.allocations }, shown.lanes, shown.resources, shown.requests);
            return order.flatMap(source => {
                const pick = picks[source], row = rowOf(source, booking);
                return hides[source] && pick.part !== undefined && row !== undefined ? [{ pick, id: row, what: one(value.labels[NOUN_OF[source]]) }] : [];
            });
        };
        const whyResource = (resource: string): HiddenWhy | undefined => hiddenWhy({ pick: resources, id: resource });
        const askResources = (keys: readonly string[]): void => { if (keys.length > 0) askHiding(keys.map(id => ({ pick: resources, id })), true); };
        return { hidingsOf, whyResource, askResources, relist };
    }, [lanes, resources, requests, order, shown, relist, value.labels]);
}
