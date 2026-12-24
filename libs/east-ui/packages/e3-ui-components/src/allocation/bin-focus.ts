/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The booking a pick in Search Records gives the keyboard to (#1398). The board
 * selects it and follows it into view, and the element that stands for it in
 * the layout shown — the Timeline's card, the Table's row, a narrow card's
 * booking — takes the focus as it is drawn, so the selection's ring and the focus
 * are on the same booking. The board drops it once taken, once the booking is no
 * longer the one selected, or once the viewer does something else.
 *
 * @packageDocumentation
 */

import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from "react";
import { StringType, equalFor } from "@elaraai/east";

const keyEqual = equalFor(StringType);

/** The booking given the keyboard, as the board's views read it. */
export interface BookingFocus {
    /** The booking's key while it waits for its element; `undefined` while no pick waits. */
    readonly id: string | undefined;
    /** Its element took the focus. */
    readonly done: () => void;
}

/** No booking waits for the keyboard. */
const NO_BOOKING: BookingFocus = { id: undefined, done: () => {} };

/** The booking a pick gave the keyboard to, for the board's views. */
export const BookingFocusContext = createContext<BookingFocus>(NO_BOOKING);

/**
 * An element that stands for a booking in a view: drawn while its booking is the one a pick gave the keyboard to, it takes the
 * focus.
 *
 * @param id - The booking it stands for; `undefined` for an element of no booking
 * @returns The ref for the element
 */
export function useBookingFocusTarget<E extends HTMLElement>(id: string | undefined): RefObject<E | null> {
    const focus = useContext(BookingFocusContext);
    const el = useRef<E | null>(null);
    const given = id !== undefined && focus.id !== undefined && keyEqual(focus.id, id);
    useLayoutEffect(() => {
        if (!given || el.current === null) return;
        el.current.focus({ preventScroll: true });
        focus.done();
    }, [given, focus]);
    return el;
}
