/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { useMemo } from "react";
import type { ValueTypeOf } from "@elaraai/east";
import type { PlanPayloadType } from "@elaraai/e3-ui/internal";
import { LOCK_TEXT } from "../../shared/lock.js";
import { parseEventRef } from "../../shared/schedule/event-ref.js";
import { useScheduleEditing, type ScheduleChange, type ScheduleEditing, type ScheduleEditingArgs, type ScheduleRead } from "../../shared/schedule/editing.js";
export type {
    ScheduleChange as PlanEventChange, ScheduleKindSession as PlanKindSession,
    ScheduleEventDraftsValue as PlanEventDraftsValue, ScheduleKindDraftsValue as PlanKindDraftsValue,
    ScheduleGestureValue as PlanEventGestureValue,
} from "../../shared/schedule/editing.js";
type Kind = ValueTypeOf<typeof PlanPayloadType>["events"][number];
type Item = Extract<ReturnType<Kind["planEvent"]>, { type: "some" }>["value"]["item"];
/** The Plan's projected event and its full record row. */
export type PlanEventReadValue = ScheduleRead<Item>;
/** Shared editing, with the Plan's richer event projection. */
export type PlanEventEditing = ScheduleEditing<Item>;
/** The Plan's event editing inputs: the shared ones, the rows each kind's cells hold among them (`held`, #1039). */
export interface PlanEventEditingArgs extends Omit<ScheduleEditingArgs<Item>, "kinds"> {
    /** The Plan's event kinds. */
    kinds: readonly Kind[];
}

/**
 * Whether an event or link is locked now (#1541, U9): fail-closed over composite
 * external source membership, the kind's/record's `locked` rule, and any read
 * failure. Returns the lock reason string, or `undefined` if writable.
 *
 * @param editing - The event kinds' editing
 * @param kind - The kind's slot or link record's key
 * @param id - The entry's key's text
 * @returns The lock reason string when locked or on check failure; `undefined` when writable
 */
export function planEventLocked(editing: PlanEventEditing | undefined, kind: string, id: string): string | undefined {
    if (editing === undefined) return undefined;
    const ext = editing.externalLock(kind, id);
    if (ext !== undefined) return ext;
    try {
        const read = editing.read(kind, id);
        if (read !== undefined) {
            return read.item.locked.type === "some" ? read.item.locked.value : undefined;
        }
    } catch (err) {
        console.error(`[Plan] ${kind}'s read of ${id} failed; failing closed:`, err);
        return LOCK_TEXT.check;
    }
    return editing.locked(kind, id);
}

/**
 * Adapts the Plan's event projection to the shared record editing history:
 * each kind's events as Plan draws them. A gesture that changes or removes an
 * event its kind's `locked` holds where it is records nothing (#1541, U9):
 * the shared recorder's rule, which every builder's gestures meet, asked of
 * the row it holds. What draws a locked event says why before it gets there.
 */
export function usePlanEventEditing(args: PlanEventEditingArgs): PlanEventEditing {
    const kinds = useMemo(() => args.kinds.map(kind => ({ ...kind, event: kind.planEvent })), [args.kinds]);
    return useScheduleEditing({ ...args, kinds });
}

/**
 * Removes selected events through their record sessions as one undoable gesture.
 * Both the inspector and keyboard use the event's original record key. An
 * event its kind's `locked` holds where it is stays (#1541, U9): the others go,
 * and those that stayed are what stands selected after.
 *
 * @param keys - The selected elements' printed event references
 * @param editing - The shared event sessions, when the canvas is ready
 * @param label - A specific history label, when the caller has the event titles
 * @returns The selection that stands once the removal is recorded: the locked events, which stayed, by their keys;
 *   `undefined` where nothing was removed — every event locked among them — and the selection stands as it was
 */
export function removePlanEvents(keys: readonly string[], editing: PlanEventEditing | undefined, label?: string): readonly string[] | undefined {
    if (editing === undefined || keys.length === 0) return undefined;
    const changes: ScheduleChange[] = [];
    const stayed: string[] = [];
    for (const key of keys) {
        const ref = parseEventRef(key);
        if (!ref.success) return undefined;
        if (planEventLocked(editing, ref.value.kind, ref.value.key) !== undefined) { stayed.push(key); continue; }
        changes.push({ kind: ref.value.kind, id: ref.value.key, remove: true });
    }
    if (changes.length === 0) return undefined;
    return editing.record(changes, "remove", label ?? `Delete ${changes.length} ${changes.length === 1 ? "event" : "events"}`) ? stayed : undefined;
}
