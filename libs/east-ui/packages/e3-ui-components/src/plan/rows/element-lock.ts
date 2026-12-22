/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The lock on the elements of the Plan's own rows (east-workspace#2063). A row
 * of an entry loads write takes no edit, whatever its series edits, so each
 * run, chip, tile and mark it draws of its own is locked with the row's reason
 * — drawn, named and held as one its author's map locks (#1541, U9). An event
 * the row draws of an event kind has its own record's lock, and keeps it.
 *
 * @packageDocumentation
 */

import { some } from "@elaraai/east";
import type { PlanRowValue } from "../model.js";
import type { PlanSelectable } from "./element-select.js";

type RowKind = PlanRowValue["kind"];

/**
 * Whether a row takes an edit of its entry: its series declares a move, a
 * dropped card or a typed value. One that takes none is nobody's to change, and
 * says nothing of a lock.
 *
 * @param row - The row
 * @returns Whether its series edits it
 */
export function rowEdits(row: PlanRowValue): boolean {
    return row.edits.move.type === "some" || row.edits.drop || row.edits.values.length > 0;
}

/**
 * A row's kind with its own elements locked.
 *
 * @param kind - The row's kind
 * @param reason - Why the row is locked
 * @param isEvent - Whether an element's key names an event of the Plan's event kinds, which has a lock of its own
 * @returns The kind as the row draws it; the same one for a kind that draws no element that moves
 */
export function lockedKind(kind: RowKind, reason: string, isEvent: PlanSelectable): RowKind {
    const lock = <T extends { readonly key: string }>(elements: readonly T[]): T[] =>
        elements.map((element) => (isEvent(element.key) ? element : { ...element, locked: some(reason) }));
    switch (kind.type) {
        case "span": return { ...kind, value: { ...kind.value, runs: lock(kind.value.runs) } };
        case "cards": return { ...kind, value: { ...kind.value, chips: lock(kind.value.chips) } };
        case "buckets": return { ...kind, value: { ...kind.value, events: lock(kind.value.events) } };
        case "events": return { ...kind, value: { ...kind.value, marks: lock(kind.value.marks) } };
        default: return kind;
    }
}
