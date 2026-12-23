/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the Allocation's two frames share (#2093) — the board of one plan day,
 * `index.tsx`, and the board of panels, `panels-frame.tsx`: each a frame of
 * its own over the same records, so what a record means to a frame is here
 * once. Publishing a period after its Save; the bookings whose numbers break
 * their form's bounds; a booking of another day, as its draft or its conflict
 * holds it; and the keyboard staying on the board as the booking it was on
 * goes.
 *
 * @packageDocumentation
 */

import { useCallback, useRef, useState } from "react";
import { StringType, equalFor, isVariant, none, some, variant } from "@elaraai/east";
import type { FieldBreach } from "@elaraai/east-ui-components";
import { fieldBreachIssue } from "@elaraai/east-ui-components";
import { publishPeriod } from "../shared/schedule/records.js";
import { refusalText, type ScheduleRefusal } from "../shared/schedule/refusals.js";
import { publishChange } from "./actions.js";
import type { AllocationEditing, DraftedBookings } from "./editing.js";
import { bookingCode } from "./inspector-model.js";
import { dayStart, type AllocationDomain, type AllocationPayload, type AllocationValue, type Booking, type Context, type Day, type Issue, type StoredBooking } from "./model.js";

const keyEqual = equalFor(StringType);

/** Publishing a board's period: whether it is under way, and what starts it. */
export interface PeriodPublish { readonly publishing: boolean; readonly publish: () => void }

/**
 * Publishes a period (B7): Save, then once every record reads back as saved, the status of the period — the day's, or its
 * week's (#1550) — over its row as last saved. The period is the one shown as Publish is pressed: a day stepped to while the
 * Save settles is not the one published.
 *
 * @param editing - The board's editing; none for a board read only, which publishes nothing
 * @param value - The payload's periods
 * @param from - The period's first day
 * @param unit - What the history calls it: `Publish day`
 * @returns Whether it is under way, and what starts it
 */
export function usePeriodPublish(editing: AllocationEditing | undefined, value: Pick<AllocationPayload, "periods">, from: Date, unit: "day" | "week"): PeriodPublish {
    const [publishing, setPublishing] = useState(false);
    const publishingNow = useRef(false);
    const latest = useRef({ change: () => undefined as ReturnType<typeof publishChange> });
    latest.current = { change: () => publishChange(value, from, new Date()) };
    const publish = useCallback(() => {
        if (editing === undefined || publishingNow.current) return;
        publishingNow.current = true; setPublishing(true);
        const { change } = latest.current;
        void publishPeriod(editing.history, () => { const published = change(); return published === undefined ? [] : [published]; },
            changes => editing.schedule.record(changes, "typed", `Publish ${unit}`))
            .finally(() => { publishingNow.current = false; setPublishing(false); });
    }, [editing, unit]);
    return { publishing, publish };
}

/**
 * The bookings whose rows hold a number outside its form's bounds (#1585), each checked once a row's bytes: a draft's as it
 * holds it, else the stored row.
 *
 * @param plan - The bookings as drafted
 * @param stored - The stored bookings, by key
 * @param drafted - The drafted ones
 * @param breachesOf - What a row's bytes break (`rowBreaches`)
 * @returns What each booking breaks, by key; one that breaks nothing is not among them
 */
export function bookingBreaches(plan: Day["bookings"], stored: ReadonlyMap<string, StoredBooking>, drafted: DraftedBookings | undefined,
    breachesOf: (bytes: Uint8Array) => readonly FieldBreach[]): ReadonlyMap<string, readonly FieldBreach[]> {
    const out = new Map<string, readonly FieldBreach[]>();
    for (const id of plan.keys()) {
        const bytes = drafted?.get(id)?.bytes ?? stored.get(id)?.bytes;
        const found = bytes === undefined ? [] : breachesOf(bytes);
        if (found.length > 0) out.set(id, found);
    }
    return out;
}

/**
 * Those breaches as warnings among a board's issues, holding no Save — but one its session refuses, which holds it and is
 * said as a refusal.
 *
 * @param value - The kind: its slot, its form's fields and its nouns
 * @param context - Its requests
 * @param plan - Its bookings as drafted
 * @param breaches - What each breaks
 * @param refused - What the board's sessions refuse
 * @returns The warnings
 */
export function breachIssues(value: Pick<AllocationValue, "booking" | "labels">, context: Context, plan: Day["bookings"], breaches: ReadonlyMap<string, readonly FieldBreach[]>,
    refused: readonly ScheduleRefusal[]): Issue[] {
    const { key, fields } = value.booking.kind;
    return [...breaches].flatMap(([id, found]): Issue[] => {
        const booking = plan.get(id);
        if (booking === undefined) return [];
        return found.flatMap((breach): Issue[] => refused.some(({ kind, issue }) => keyEqual(kind, key) && keyEqual(issue.entry, id)
            && issue.field.type === "some" && keyEqual(issue.field.value, breach.key)) ? [] : [{
            kind: variant("custom", "Out of range"), tone: variant("warning", null), title: bookingCode(context, booking, value.labels),
            detail: refusalText(fieldBreachIssue(breach, { entry: id }), fields), booking: some(id), resource: none, flag: none, fix: none,
        }]);
    });
}

/**
 * A booking of a day not in view, as its draft holds it — its draft removing it, as their save left it — read on its own
 * day: what a conflict's card names it by, and where its Go to goes.
 *
 * @param booking - The booking kind
 * @param domain - Its row type's domain
 * @param editing - The board's editing
 * @param id - The booking's key
 * @returns The booking; `undefined` for one no draft and no conflict holds
 */
export function bookingElsewhere(booking: AllocationValue["booking"], domain: AllocationDomain, editing: AllocationEditing | undefined, id: string): Booking | undefined {
    const slot = booking.kind.key;
    let held: Pick<StoredBooking, "roles" | "row"> | undefined = editing?.bookings.get(slot)?.get(id);
    if (held === undefined) {
        const theirs = editing?.schedule.sessions.find(part => keyEqual(part.kind, slot))?.session.conflicts.get(id)?.source;
        const row = theirs?.type === "some" && isVariant(theirs.value) && theirs.value.type === "value" ? theirs.value.value : undefined;
        if (row === undefined) return undefined;
        held = { roles: booking.read(domain.encodeRow(row)), row };
    }
    const read = domain.bookingOf(held.roles, held.row, dayStart(held.roles.at));
    return read.type === "some" ? read.value : undefined;
}

/**
 * Keeps the keyboard on the board as the booking it was on goes, as the Calendar's does: Delete takes away the booking the
 * focus is on — its card, its Table row or its narrow card — and the board takes the focus, never the page's body, where the
 * history's keys, the Undo that brings the booking back, go unheard.
 *
 * @param board - The board's surface
 * @param booking - The booking that goes, by its key
 */
export function keepOnBoard(board: HTMLElement | null, booking: string): void {
    const active = board?.ownerDocument.activeElement;
    if (board === null || !(active instanceof HTMLElement) || !board.contains(active)) return;
    const card = active.closest("[data-allocation-card]")?.getAttribute("data-allocation-card");
    const row = active.closest("[data-allocation-row], [data-allocation-row-card]");
    const rowKey = row?.getAttribute("data-allocation-row") ?? row?.getAttribute("data-allocation-row-card");
    if ((card !== null && card !== undefined && keyEqual(card, booking)) || (rowKey !== null && rowKey !== undefined && keyEqual(rowKey, `booking:${booking}`))) {
        board.focus({ preventScroll: true });
    }
}
