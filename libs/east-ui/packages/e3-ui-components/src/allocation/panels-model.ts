/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the board selects, and what a selection lights (#2093, #2094).
 *
 * A booking kind joins two neighbouring panels: it books into one panel's
 * lanes, and its allocations are on the other's resources. A selection is a
 * booking, a resource, or a free place in a lane. The resources it is on are in
 * focus: a selected booking's every resource, or the resource selected. A
 * booking on a resource in focus is linked to a selected resource directly; to
 * a selected booking it is linked through the resource, where it is of another
 * kind and the stock could have moved from one to the other: the draw is at or
 * after the landing.
 *
 * Pure: no React, no DOM.
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from "@elaraai/east";
import { sameDay, type Range } from "../shared/schedule/window.js";
import { standsIn } from "./amounts.js";
import { compareDate, compareFloat, compareString, type Booking, type KindPart } from "./model.js";
import { landsOn } from "./stock.js";

const sameKey = equalFor(StringType);

/** What is selected on the board: a booking of a kind, a resource of a slot, or a free place in a kind's lane. */
export type PanelSelection =
    | { readonly type: "booking"; readonly kind: string; readonly id: string }
    | { readonly type: "resource"; readonly slot: string; readonly key: string }
    | { readonly type: "slot"; readonly kind: string; readonly lane: string; readonly at: Date };

/** One kind's bookings, and how its allocations move what they are on. */
export interface KindBookings {
    /** The kind's `events` slot. */
    readonly slot: string;
    /** The slot its bookings' lanes are of, and the one its allocations are on. */
    readonly lanes: string;
    readonly holder: string;
    readonly flow: KindPart["booking"]["flow"]["type"];
    /** Whether its panel draws the period in view, across, rather than the plan day. */
    readonly across: boolean;
    /** Its panel's bin, in milliseconds. */
    readonly bin: number;
    /** Its bookings as drafted, by key. */
    readonly bookings: ReadonlyMap<string, Booking>;
}
/** Every kind's bookings, by its `events` slot. */
export type BookingsByKind = ReadonlyMap<string, KindBookings>;

/**
 * Whether a kind's panel draws a booking: on the plan day where it draws the day, and anywhere in the period where it draws that.
 *
 * @param kind - How its panel draws time
 * @param booking - The booking
 * @param day - The plan day
 * @param range - The period holding it
 * @returns Whether it is drawn
 */
export const inView = (kind: Pick<KindBookings, "across" | "bin">, booking: Booking, day: Date, range: Range): boolean =>
    kind.across ? standsIn(booking, kind.bin, range) : sameDay(booking.at, day);

/** How a thing is joined to the selection: one link away, or through a resource in focus. */
export type Linked = "direct" | "through";

/** The resources a selection is on. */
export interface Focus {
    /** The slot they are of. */
    readonly slot: string;
    /** Their keys, in the order they are named: a booking's largest allocation first. */
    readonly keys: ReadonlySet<string>;
}

/** The booking selected, with its kind; `undefined` for any other selection, or one whose booking has gone. */
export function selectedBooking(selection: PanelSelection | undefined, kinds: BookingsByKind): { readonly kind: KindBookings; readonly id: string; readonly booking: Booking } | undefined {
    if (selection?.type !== "booking") return undefined;
    const kind = kinds.get(selection.kind), booking = kind?.bookings.get(selection.id);
    return kind === undefined || booking === undefined ? undefined : { kind, id: selection.id, booking };
}

/**
 * The resources a selection is on: every one a selected booking has an allocation on, or the resource selected.
 *
 * @param selection - What is selected
 * @param kinds - Every kind's bookings
 * @returns The resources, and their slot; `undefined` with none
 */
export function focusesOf(selection: PanelSelection | undefined, kinds: BookingsByKind): Focus | undefined {
    if (selection?.type === "resource") return { slot: selection.slot, keys: new Set([selection.key]) };
    const selected = selectedBooking(selection, kinds);
    if (selected === undefined || selected.booking.allocations.size === 0) return undefined;
    const keys = [...selected.booking.allocations].sort(([a, m], [b, n]) => compareFloat(n, m) || compareString(a, b)).map(([key]) => key);
    return { slot: selected.kind.holder, keys: new Set(keys) };
}

/**
 * How a booking is joined to the selection.
 *
 * @param kind - Its kind's `events` slot
 * @param id - Its key
 * @param selection - What is selected
 * @param kinds - Every kind's bookings
 * @returns `direct` where it is on the resource selected, or is another booking of the selected one's request; `through` where it shares a resource with the booking selected, of
 *   another kind, and the stock could have moved from the one that lands to the one that draws; `undefined` for any other,
 *   the booking selected itself among them
 */
export function linkedOf(kind: string, id: string, selection: PanelSelection | undefined, kinds: BookingsByKind): Linked | undefined {
    const of = kinds.get(kind), booking = of?.bookings.get(id);
    if (of === undefined || booking === undefined) return undefined;
    if (selection?.type === "resource") return sameKey(of.holder, selection.slot) && booking.allocations.has(selection.key) ? "direct" : undefined;
    const selected = selectedBooking(selection, kinds);
    if (selected !== undefined && sameKey(selected.kind.slot, kind)) {
        const { request } = selected.booking;
        return !Object.is(selected.booking, booking) && request.type === "some" && booking.request.type === "some" && sameKey(request.value, booking.request.value) ? "direct" : undefined;
    }
    if (selected === undefined || !sameKey(selected.kind.holder, of.holder) || selected.kind.flow === of.flow) return undefined;
    const [landing, drawn] = of.flow === "in" ? [booking, selected.booking] : [selected.booking, booking];
    return [...booking.allocations.keys()].some(resource => selected.booking.allocations.has(resource) && compareDate(landsOn(drawn, resource), landsOn(landing, resource)) >= 0)
        ? "through" : undefined;
}

/**
 * Whether a selection is in a panel: a booking or a place in the panel its kind books into, a resource in its own.
 *
 * @param selection - What is selected
 * @param kinds - Every kind's bookings
 * @returns The panel's slot; `undefined` with nothing selected
 */
export function selectionPanel(selection: PanelSelection | undefined, kinds: BookingsByKind): string | undefined {
    return selection === undefined ? undefined : selection.type === "resource" ? selection.slot : kinds.get(selection.kind)?.lanes;
}

/** How much of a booking is on the resources in focus: all of what it has there. */
export function onFocus(booking: Booking, focus: Focus): number {
    return [...booking.allocations].reduce((n, [resource, quantity]) => focus.keys.has(resource) ? n + quantity : n, 0);
}
