/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the Calendar says of an event's lock, read only or not (`../shared/lock.ts`'
 * rule, over its kind's record): where a load's event came from
 * (east-workspace#2079), and why an event takes no edit, in the Calendar's
 * words. A Calendar that takes edits asks its editing the same before each
 * gesture (`ScheduleEditing.externalLock`); a read-only one has none.
 *
 * @packageDocumentation
 */

import { lockText, rowLock, rowOrigin, type LockedRecord, type RowOrigin } from "../shared/lock.js";
import { calendarMessages } from "./messages.js";
import type { CalendarItem, CalendarKind } from "./model.js";

/** The record an event kind's events are rows of. */
const recordOf = ({ editing, externalSources }: CalendarKind): LockedRecord => ({ sourceId: editing.sourceId, keyType: editing.keyType, externalSources });

/**
 * Where an event came from, if a load wrote it: what its tag says.
 *
 * @param kind - The event's kind
 * @param item - The event
 * @returns The record and the source, the same object for the same two; `undefined` for an event of one's own
 */
export function eventOrigin(kind: CalendarKind | undefined, item: CalendarItem): RowOrigin | undefined {
    return kind === undefined ? undefined : rowOrigin(recordOf(kind), item.key);
}

/**
 * Why an event takes no edit: its source's reason, whatever the app's own rule says of it too, else the rule's.
 *
 * @param kind - The event's kind
 * @param item - The event
 * @returns The reason, in the Calendar's words; `undefined` for an event that takes edits
 */
export function eventLock(kind: CalendarKind | undefined, item: CalendarItem): string | undefined {
    const reason = kind === undefined ? undefined : rowLock(recordOf(kind), item.key, item.locked);
    return reason === undefined ? undefined : lockText(reason, calendarMessages);
}
