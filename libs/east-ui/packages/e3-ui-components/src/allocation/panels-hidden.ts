/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Which of the board's slots hide a booking Search Records finds (#2094): the
 * slot of the lanes it books into, its request's slot, and, in the Table, the
 * slot its resources are of. A filter on the panel that holds hides that
 * panel's rows and never a card, so on the Timeline it hides no booking. Which
 * of a slot's choices hide it is e3's to say, through the slot's own hidden
 * pick, which the board reads (`PanelsBoard.slots`). A resource the board names
 * on its own — its focus, the fit it ranks first — says why its row is not
 * shown the same way ({@link useLeftOut}).
 *
 * @packageDocumentation
 */

import { useEffect, useMemo } from "react";
import { askHiding, hiddenWhy, useRelist, type HiddenWhy, type RowHiding } from "../shared/schedule/hidden.js";
import { allocationsOf, type Booking } from "./model.js";
import { one } from "./nouns.js";
import type { KindBoard, PanelsBoard, SlotShown } from "./panels-board.js";
import type { PanelLayout } from "./panels.js";
import { rowHiding } from "./table-rows.js";

/** What of a booking may be hidden: its lane, its request, if it has one, and the resources it is on, the largest allocation first. */
export interface HideableBooking { readonly lane: string; readonly request: string | undefined; readonly allocations: readonly string[] }

/** What of a booking on the board may be hidden. */
export const hideable = (booking: Booking): HideableBooking =>
    ({ lane: booking.lane, request: booking.request.type === "some" ? booking.request.value : undefined, allocations: allocationsOf(booking).map(({ key }) => key) });

/** What the board's slots are read from. */
type HidingBoard = Pick<PanelsBoard, "payload" | "slots">;

/**
 * The slots that hide a booking in a layout, in the slice's order, each with the row of it the booking stands on.
 *
 * @param board - The board: its slots, and the slice that orders them
 * @param kind - The booking's kind
 * @param booking - The booking
 * @param layout - The layout shown
 * @returns The slots; none for a booking the narrowing shows
 */
export function hidingSlots(board: HidingBoard, kind: Pick<KindBoard, "lanes" | "holder" | "value">, booking: HideableBooking, layout: PanelLayout): { readonly slot: SlotShown; readonly id: string }[] {
    const lanes = board.slots.get(kind.lanes)!, holder = board.slots.get(kind.holder)!, requests = board.slots.get(kind.value.source)!;
    const hides = rowHiding(booking.lane, booking, lanes.shown.keys, holder.shown.keys, requests.shown.keys);
    const by = [
        ...(hides.lanes ? [{ slot: lanes, id: booking.lane }] : []),
        ...(hides.resources && layout === "table" ? [{ slot: holder, id: booking.allocations[0]! }] : []),
        ...(hides.requests ? [{ slot: requests, id: booking.request! }] : []),
    ];
    const order = board.payload.slice.type === "some" ? board.payload.slice.value.slice.parts.map(part => part.source) : [];
    return by.sort((a, b) => order.indexOf(a.slot.slot) - order.indexOf(b.slot.slot));
}

/** What hides the bookings Search Records finds on the board. */
export interface PanelsHidden {
    /**
     * The sources that hide a booking as the board draws it: what Search Records asks e3 of, and words its line by.
     *
     * @param kind - Its kind's `events` slot
     * @param booking - The booking
     * @returns The sources; none for a booking the narrowing shows
     */
    readonly hidingsOf: (kind: string, booking: HideableBooking) => readonly RowHiding[];
    /** Moves as answers land and as what the narrowing shows moves: the box lists its lines again. */
    readonly relist: number;
}

/**
 * The hidden pick over the bookings Search Records finds on the board (see the module docs).
 *
 * @param board - The board
 * @returns The pick
 */
export function usePanelsHidden(board: PanelsBoard): PanelsHidden {
    const { payload, slots, kindOf, window: { view: { layout } } } = board, shown = [...slots.values()];
    const relist = useRelist(shown.map(slot => slot.hidden), [layout, ...shown.map(slot => slot.shown.keys)]);
    return useMemo((): PanelsHidden => ({
        hidingsOf: (slot, booking) => {
            const kind = kindOf(slot);
            return kind === undefined ? [] : hidingSlots({ payload, slots }, kind, booking, layout)
                .flatMap(({ slot: { hidden, noun }, id }): RowHiding[] => hidden.part === undefined ? [] : [{ pick: hidden, id, what: one(noun) }]);
        },
        relist,
    }), [payload, slots, kindOf, layout, relist]);
}

/**
 * Why a resource the board names on its own is not among its panel's rows (#1621): beyond the page's scope, or hidden by the
 * filters. e3 is asked which as the board names it.
 *
 * @param board - The board
 * @param slot - The panel the resource is of
 * @param resource - The resource; `undefined` while the board names none
 * @returns Why, as far as e3 has said; `undefined` for one its panel shows
 */
export function useLeftOut({ slots }: Pick<PanelsBoard, "slots">, slot: string | undefined, resource: string | undefined): HiddenWhy | undefined {
    const at = slot === undefined ? undefined : slots.get(slot), keys = at?.shown.keys;
    const left = at !== undefined && resource !== undefined && at.hidden.part !== undefined && keys?.type === "some" && !keys.value.has(resource), pick = at?.hidden;
    useEffect(() => { if (left) askHiding([{ pick: pick!, id: resource }], true); }, [left, pick, resource]);
    return left ? hiddenWhy({ pick: pick!, id: resource }) : undefined;
}
