/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Search Records over a board of panels (#2094): every kind's bookings by
 * their keys, each kind's record sought through its own source of the slice, as
 * a board of one day seeks its one (`find.ts`), their matches in the kinds'
 * order.
 *
 * A pick clears just the choices that hide the booking
 * (`panels-hidden.ts`), makes its day the plan day and, once that day is read
 * and the booking is drawn, opens the panel it books into, selects it and gives
 * it the keyboard.
 *
 * @packageDocumentation
 */

import { useLayoutEffect, useMemo, useRef } from "react";
import type { KeySearchSource } from "@elaraai/east-ui-components";
import { hiddenLine } from "../shared/schedule/hidden.js";
import { useHiddenPick } from "../shared/schedule/hidden-pick.js";
import { STRING_KEYS, kindKeys } from "../shared/schedule/kind-keys.js";
import { readsRows, useSearchRecords, type SoughtSource } from "../shared/schedule/search-records.js";
import { sourcePart } from "../shared/schedule/visibility.js";
import { joinedWords } from "../shared/schedule/words.js";
import { foundBookingLine, foundBookingOf, type FoundBooking } from "./find.js";
import { one } from "./nouns.js";
import type { KindBoard, PanelsBoard } from "./panels-board.js";
import { hideable, hidingSlots, usePanelsHidden } from "./panels-hidden.js";

/** A booking found, and its kind's `events` slot. */
export interface FoundOfKind extends FoundBooking { readonly kind: string }

/** The booking a pick goes to. */
interface Target { readonly kind: string; readonly id: string }

/** The kinds' bookings in running text, each noun once: `booking or loan`. */
export const bookingWords = (kinds: readonly KindBoard[], last: "or" | "and", word: (noun: KindBoard["value"]["labels"]["booking"]) => string): string =>
    joinedWords([...new Set(kinds.map(kind => word(kind.value.labels.booking)))], last);

/** A kind's keys, at its record's own key type: a number typed into the box is a number key. */
const keysOf = (kind: Pick<KindBoard, "value">) => { const { keyType } = kind.value.booking.kind.editing; return keyType.type === "some" ? kindKeys(keyType.value) : STRING_KEYS; };

/**
 * Whether a booking a pick went to is drawn: its day the plan day, read, and nothing of the narrowing hiding it.
 *
 * @param board - The board
 * @param target - The booking
 * @returns Whether its card, or its row, is on the board now
 */
export function bookingDrawn(board: Pick<PanelsBoard, "payload" | "slots" | "kindOf" | "current" | "window">, { kind: slot, id }: Target): boolean {
    const kind = board.kindOf(slot), booking = board.current ? kind?.today.plan.bookings.get(id) : undefined;
    if (kind === undefined || booking === undefined || [...board.slots.values()].some(({ shown }) => shown.loading)) return false;
    return hidingSlots(board, kind, hideable(booking), board.window.view.layout).length === 0;
}

/**
 * Search Records' source for the board's toolbar (see the module docs).
 *
 * @param board - The board
 * @returns The source; `undefined` where the app leaves the search out, or no kind has a source of the slice to seek
 */
export function usePanelsFind(board: PanelsBoard): KeySearchSource | undefined {
    const { payload, kinds, words } = board;
    const hidden = usePanelsHidden(board);
    const latest = useRef({ board, hidden });
    useLayoutEffect(() => { latest.current = { board, hidden }; });
    const pick = useHiddenPick<Target>({
        onError: board.refuse, uncleared: `The filters hiding the ${bookingWords(kinds, "or", one)} could not be cleared`,
        landing: {
            drawn: target => bookingDrawn(board, target),
            // Its panel opens as it is selected: the selection is what the board then follows into view.
            selects: ({ kind, id }) => { board.reveal(board.kindOf(kind)!.lanes, id); board.inspect({ type: "booking", kind, id }); },
            focus: ({ kind, id }) => board.focusBooking(kind, id),
        },
    });
    const sources = useMemo((): SoughtSource<FoundOfKind>[] => !payload.settings.searchRecords ? [] : payload.kinds.flatMap(({ booking: { kind: { key: slot, editing: { keyType } } } }) => {
        const part = sourcePart(payload.slice.type === "some" ? payload.slice.value : undefined, slot);
        return part === undefined ? [] : [{
            part, keys: keyType.type === "some" ? kindKeys(keyType.value) : STRING_KEYS,
            read: readsRows((id: string, row: unknown): FoundOfKind => { const kind = latest.current.board.kindOf(slot)!; return { ...foundBookingOf(kind.value, kind.domain, id, row), kind: slot }; }),
        }];
    }), [payload]);
    const finder = useSearchRecords<FoundOfKind>({
        name: "Allocation", resetKey: "allocation", sources,
        line: ({ item, hidden: hides }) => {
            const { words: format } = latest.current.board, kind = latest.current.board.kindOf(item.kind)!, keys = keysOf(kind), key = keys.labelOfText(item.key);
            const line = foundBookingLine(item, kind.value, format, keys, key);
            return { label: hides === undefined ? line : `${line} · ${hiddenLine(hides, format, format.m)}`, text: keys.complex ? key : item.key };
        },
        onPick: ({ item, hidden: hides }) => {
            const { board: now } = latest.current, { kind, key: id } = item;
            // A draft may have moved it to another day: that is where it is drawn.
            pick.pick(hides, { kind, id }, () => { now.toDay(now.kindOf(kind)?.plan.bookings.get(id)?.at ?? item.at); });
        },
        noMatchesText: words.m.keySearchNoMatches({ inspector: payload.inspector, booking: bookingWords(kinds, "or", one) }),
        hidings: found => found.map(booking => latest.current.hidden.hidingsOf(booking.kind, booking)),
        relistBy: [hidden.relist],
    });
    return useMemo(() => (finder === undefined ? undefined : pick.search(finder)), [finder, pick]);
}
