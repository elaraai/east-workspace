/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's message table: the editing session's words — the history
 * item's and its banners', every editable collection's (`EditingMessages`) —
 * and the board's own that are no noun of the app's: what Search Records
 * searches, the bookings' keys (#1398), what its line says of a booking the rail's
 * narrowing hides (the shared hidden pick's words, `HiddenWords`), and what a
 * booking's Details call its key, and why Elara's answer is refused over a day
 * that takes no edit (east-workspace#1622). The app's nouns — a lane, a request, a
 * resource, the quantity — are the payload's (`nouns.ts`). English is the
 * default; the frame hands it to its parts as its words' `m`.
 *
 * @packageDocumentation
 */

import { editingMessages, type EditingMessages, type Formatters } from "@elaraai/east-ui-components";
import { lockWords, type LockWords } from "../shared/lock.js";
import { hiddenByText, type HiddenWords } from "../shared/schedule/words.js";

/** The Allocation's message table. */
export interface AllocationMessages extends EditingMessages, HiddenWords, LockWords {
    /** Search Records' box's placeholder, its icon's accessible name and the head of the popover it opens: what it searches — `Search bookings by key`. */
    keySearch: (p: { bookings: string }) => string;
    /**
     * What the box says when no booking's key matches what is typed, and where a key is learnt: in a booking's Details, given an
     * inspector; else that keys are case-sensitive.
     */
    keySearchNoMatches: (p: { inspector: boolean; booking: string }) => string;
    /** The label of a booking's key among its facts in Details — `Key`: what Search Records finds it by. */
    bookingKey: () => string;
    /**
     * Why Elara's answer is refused whole (east-workspace#1622, rule 11): it changes or removes a booking of a day that takes
     * no edit — published, or closed — the day's own, or its week's where the board publishes by the week (#1550), as
     * the day stands as the answer lands: `Elara's answer changes LD-2231, on a day not available to edit.`
     */
    optimiseClosed: (p: { booking: string; removes: boolean; unit: "day" | "week" }) => string;
}

/** The English table — the default. */
export const allocationMessages: AllocationMessages = {
    ...editingMessages,
    ...lockWords,
    keySearch: ({ bookings }) => `Search ${bookings} by key`,
    keySearchNoMatches: ({ inspector, booking }) => (inspector ? `No ${booking}'s key matches. Select a ${booking} to see its key in Details.` : `No ${booking}'s key matches. Keys are case-sensitive.`),
    hiddenByFilters: () => "hidden by the filters",
    hiddenBy: ({ filters, also }) => hiddenByText(filters, also),
    bookingKey: () => "Key",
    optimiseClosed: ({ booking, removes, unit }) =>
        `Elara's answer ${removes ? "removes" : "changes"} ${booking}, ${unit === "day" ? "on a day" : "in a week"} not available to edit.`,
};

/** The words the board speaks: its message table, and its locale's formatters. */
export interface AllocationWords extends Formatters {
    /** The message table in effect. */
    m: AllocationMessages;
}
