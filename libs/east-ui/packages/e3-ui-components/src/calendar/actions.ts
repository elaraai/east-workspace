/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** One command path for desktop gestures and explicit agenda actions. */
import { DateTimeType, compareFor, encodeBeast2For, fromEastTypeValue, none, some, variant, type StructType } from "@elaraai/east";
import type { Origin } from "@elaraai/east-ui-components";
import type { ScheduleChange, ScheduleEditing } from "../shared/schedule/editing.js";
import { scheduleCellId } from "../shared/schedule/cells.js";
import { durationMinutes } from "../shared/schedule/due.js";
import { asTimeInstant, requireTimeInstant } from "../shared/schedule/instant.js";
import { fieldChange } from "../shared/schedule/records.js";
import { keyRefusedText, lowerWord } from "../shared/schedule/words.js";
import {
    QUARTER, itemEnd, itemStart, resourceKey, type CalendarItem, type CalendarKind, type CalendarRef, type CalendarResource, type CalendarRow, type CalendarTemplate, type CalendarValue,
} from "./model.js";

const compareDate = compareFor(DateTimeType);

/** A placement proposed by a form, a drop or a draw gesture. */
export interface CalendarPlacement {
    start: Date;
    end: Date;
    resource: CalendarItem["resource"];
}
/** A source to create from or to schedule/move. */
export type CalendarSource = { kind: CalendarKind; template: CalendarTemplate } | { kind: CalendarKind; item: CalendarItem };
/** The editor used by views, library and inspector. */
export interface CalendarCommands {
    editing: ScheduleEditing;
    place(source: CalendarSource, placement: CalendarPlacement, origin?: Origin, checkOnly?: boolean): string | undefined;
    move(items: readonly CalendarItem[], delta: number, resource?: CalendarItem["resource"], checkOnly?: boolean): string | undefined;
    remove(items: readonly CalendarItem[]): void;
    unschedule(items: readonly CalendarItem[], checkOnly?: boolean): string | undefined;
    duplicate(items: readonly CalendarItem[]): string | undefined;
    status(items: readonly CalendarItem[], name: string): string | undefined;
    field(item: CalendarItem, path: readonly string[], value: unknown): void;
    patch(items: readonly CalendarItem[], fields: readonly { path: readonly string[]; value: Uint8Array }[]): void;
}

/** Default placement used by both the library's form and whole-day drops. */
export function initialPlacement(source: CalendarSource, day: Date): CalendarPlacement {
    const template = "template" in source ? source.template : undefined;
    const item = "item" in source ? source.item : undefined;
    const existingStart = item !== undefined ? itemStart(item) : undefined;
    const existingEnd = item !== undefined ? itemEnd(item) : undefined;
    const start = existingStart ?? new Date(day);
    if (existingStart === undefined) {
        const at = template?.at.type === "some" ? template.at.value : { hour: 9n, minute: 0n };
        start.setUTCHours(Number(at.hour), Number(at.minute), 0, 0);
    }
    const minutes = template === undefined ? Number(item?.minutes ?? 60n) : durationMinutes(template.duration);
    return { start, end: existingEnd ?? new Date(start.getTime() + Math.max(15, minutes) * 60_000), resource: item?.resource ?? none };
}

/**
 * The paged resource kind's resources the frame holds (#1424), as a creation with no resource may land on one: the rows
 * of the windows held, in the kind's order, and the resources among them whose events are read, by their slot and key
 * (`scheduleCellId`), which alone can be said to be free — every one where the kind's events are read over the window
 * (`known` undefined).
 */
export interface CalendarPagedRows {
    readonly rows: readonly CalendarRow[];
    readonly known: ReadonlySet<string> | undefined;
}
/** No paged kind's resource held. */
const NO_PAGED_ROWS: CalendarPagedRows = { rows: [], known: undefined };

/**
 * Commands write through the shared Schedule seams and one EditHistory. Their checks read every resource, whatever
 * the rail hides; a creation with no resource lands on one the rail shows (`shown`, #1343) — of a paged kind, one of the
 * windows the frame holds (`paged`, #1424). A gesture whose event's key is refused — the key its fields build is another
 * event's, or its kind's rule makes none — records nothing, and says why (`refused`), as one on a locked event does; asked
 * of a gesture not made yet (`checkOnly`), a command answers with those words, as it does with any other refusal. A
 * Delete every one of whose events is locked says which it was refused on too, the first, whose reason it gives.
 */
export function calendarCommands(value: CalendarValue, editing: ScheduleEditing, select: (refs: CalendarRef[]) => void, scheduled: readonly CalendarItem[] = [],
    shown: CalendarValue["resources"] = value.resources, paged: CalendarPagedRows = NO_PAGED_ROWS, refused: (why: string, item?: CalendarItem) => void = () => undefined): CalendarCommands {
    const kindOf = (item: CalendarItem) => value.events.find(kind => kind.key === item.kind);
    const lockReasonOf = (item: CalendarItem): string | undefined => (
        editing.externalLock(item.kind, item.key, item.locked)
    );
    /**
     * Why a gesture's keys refuse it, in the shared words: the gesture just made, or — given its changes — one not made
     * yet. `undefined` where its keys stand.
     */
    const keyRefused = (asked?: readonly ScheduleChange[]): string | undefined => {
        const refusal = asked === undefined ? editing.keyRefusal() : editing.keyRefusalOf(asked);
        return refusal === undefined ? undefined : keyRefusedText(refusal.name, refusal.why);
    };
    /**
     * Why a new event has no key (east-workspace#2063): what its kind's rule refused; its record's largest key still
     * being read; or a key of a type only the app makes, its kind giving no rule.
     */
    const unkeyed = (kind: CalendarKind): string => keyRefused()
        ?? (editing.lastKeys.get(kind.key)?.type === "none" ? `${kind.name} is not ready to edit` : keyRefusedText(kind.name, { failed: undefined }));
    /** Records a gesture, saying why where its key refuses it. */
    const record: ScheduleEditing["record"] = (changes, origin, label) => {
        if (editing.record(changes, origin, label)) return true;
        const why = keyRefused();
        if (why !== undefined) refused(why);
        return false;
    };
    const validate = (source: CalendarSource, at: CalendarPlacement): string | undefined => {
        const { kind } = source;
        if (!editing.available(kind.key)) return `${kind.name} is not ready to edit`;
        if ("item" in source) {
            const lockedReason = lockReasonOf(source.item);
            if (lockedReason !== undefined) return lockedReason;
        }
        // How long it lasts, in milliseconds: a duration's arithmetic, never an ordering of East DateTimes (#1650).
        if (!Number.isFinite(at.start.getTime()) || !Number.isFinite(at.end.getTime()) || at.end.getTime() - at.start.getTime() < QUARTER) return "An event must last at least 15 minutes";
        if (at.resource.type === "some") {
            const ref = at.resource.value;
            if (!kind.takes.includes(ref.kind)) return `Needs ${kind.takes.map(key => value.resources.find(resource => resource.key === key)?.name ?? key).join(" or ")}`;
            // A paged kind's resources come a window at a time (#1424): one is chosen from a window held, or by its key.
            const paged = value.paged.type === "some" && value.paged.value.kind === ref.kind;
            if (!paged && !value.resources.some(resource => resource.key === ref.kind && resource.rows.some(row => row.key === ref.key))) return "This resource is no longer available";
        }
        if (value.canDrop.type === "some") {
            const from = "template" in source ? variant("template", source.template.key)
                : source.item.start.type === "none" ? variant("backlog", source.item.key) : variant("event", source.item.key);
            try {
                const refusal = value.canDrop.value({ kind: kind.key, from, ...at });
                if (refusal.type === "some") return refusal.value;
            } catch { return "The placement check failed"; }
        }
        return undefined;
    };
    const checkedWrite = (kind: CalendarKind, id: string, gesture: Extract<ScheduleChange, { gesture: unknown }>["gesture"]): string | undefined => {
        const row = gesture.type === "create" ? new Uint8Array(0) : editing.read(kind.key, id)?.row;
        if (row === undefined) return "This event is still loading or has been removed";
        try { if (kind.write([{ id, entry: row, gesture }])[0]?.type !== "some") return "This event cannot use that placement"; }
        catch { return "This event cannot use that placement"; }
        return undefined;
    };
    // The key a check of a template's placement makes its event under, minted once a template while these commands stand
    // — the record and the drafts they were made over — so a drag checking each place it rests on never walks the record's
    // keys at each (#1594); one not mintable yet is asked again. A placement made mints its own.
    const checkKeys = new Map<string, Map<string, string>>();
    const keyFor = (kind: string, template: string, checkOnly: boolean): string | undefined => {
        if (!checkOnly) return editing.mint(kind, template, new Set());
        const held = checkKeys.get(kind)?.get(template);
        if (held !== undefined) return held;
        const minted = editing.mint(kind, template, new Set());
        if (minted !== undefined) {
            let ofKind = checkKeys.get(kind);
            if (ofKind === undefined) { ofKind = new Map(); checkKeys.set(kind, ofKind); }
            ofKind.set(template, minted);
        }
        return minted;
    };
    return {
        editing,
        place(source, given, origin = "typed", checkOnly = false) {
            const at = given.resource.type === "none" && ("template" in source || source.item.start.type === "none")
                ? { ...given, resource: firstResource({ ...value, resources: shown }, source.kind, given, scheduled, paged) } : given;
            const refusal = validate(source, at); if (refusal !== undefined) return refusal;
            const creating = "template" in source;
            const id = creating ? keyFor(source.kind.key, source.template.key, checkOnly) : source.item.key;
            if (id === undefined) return unkeyed(source.kind);
            const gesture = creating
                ? variant("create", { template: source.template.key, start: asTimeInstant(at.start), end: asTimeInstant(at.end), resource: at.resource })
                : variant("place", { start: asTimeInstant(at.start), end: asTimeInstant(at.end), resource: at.resource });
            const refused = checkedWrite(source.kind, id, gesture); if (refused !== undefined) return refused;
            const changes: ScheduleChange[] = [{ kind: source.kind.key, id, gesture }];
            if (checkOnly) return keyRefused(changes);
            if (record(changes, creating ? "insert" : origin,
                `${creating ? "Create" : "Schedule"} ${creating ? source.template.name : source.item.title}`)) select([{ kind: source.kind.key, key: id }]);
            return undefined;
        },
        move(items, delta, resource, checkOnly = false) {
            const changes: ScheduleChange[] = [];
            for (const item of items) {
                const kind = kindOf(item);
                const start0 = itemStart(item);
                const end0 = itemEnd(item);
                if (kind === undefined || start0 === undefined || end0 === undefined) return "This event is not scheduled";
                const at = { start: new Date(start0.getTime() + delta), end: new Date(end0.getTime() + delta), resource: resource ?? item.resource };
                const gesture = variant("place", { start: asTimeInstant(at.start), end: asTimeInstant(at.end), resource: at.resource });
                const refused = validate({ kind, item }, at) ?? checkedWrite(kind, item.key, gesture);
                if (refused !== undefined) return refused;
                changes.push({ kind: item.kind, id: item.key, gesture });
            }
            if (checkOnly) return keyRefused(changes);
            record(changes, "move", `Move ${items.length} events`);
            return undefined;
        },
        remove(items) {
            const unlocked = items.filter((item) => lockReasonOf(item) === undefined);
            const left = items.filter((item) => lockReasonOf(item) !== undefined);
            // Every one of them locked: nothing goes, and it says why.
            if (unlocked.length === 0) {
                if (left[0] !== undefined) refused(lockReasonOf(left[0])!, left[0]);
                return;
            }
            const kept = left.map((item) => ({ kind: item.kind, key: item.key }));
            if (record(unlocked.map(item => ({ kind: item.kind, id: item.key, remove: true })), "remove", `Delete ${unlocked.length} events`)) select(kept);
        },
        unschedule(items, checkOnly = false) {
            for (const item of items) {
                const kind = kindOf(item);
                if (kind === undefined || !kind.backlog) return `This event kind has no ${lowerWord(value.vocabulary.backlog)}`;
                if (!editing.available(item.kind)) return `${kind.name} is not ready to edit`;
                const lockedReason = lockReasonOf(item);
                if (lockedReason !== undefined) return lockedReason;
                const refused = checkedWrite(kind, item.key, variant("unplace", null));
                if (refused !== undefined) return refused;
            }
            const changes = items.map((item): ScheduleChange => ({ kind: item.kind, id: item.key, gesture: variant("unplace", null) }));
            if (checkOnly) return keyRefused(changes);
            record(changes, "move", `Return ${items.length} events to ${lowerWord(value.vocabulary.backlog)}`);
            return undefined;
        },
        duplicate(items) {
            const changes: ScheduleChange[] = []; const refs: CalendarRef[] = []; const minted = new Set<string>();
            for (const item of items) {
                const kind = kindOf(item); const read = editing.read(item.kind, item.key);
                if (kind === undefined || read === undefined) return "This event cannot be duplicated yet";
                const lockedReason = lockReasonOf(item);
                if (lockedReason !== undefined) return lockedReason;
                const id = editing.mint(item.kind, item.key, minted);
                if (id === undefined) return unkeyed(kind);
                if (!editing.available(kind.key)) return `${kind.name} is not ready to edit`;
                const start0 = itemStart(item);
                const end0 = itemEnd(item);
                const copyPlace = start0 !== undefined && end0 !== undefined
                    ? { start: end0, end: new Date(2 * end0.getTime() - start0.getTime()), resource: item.resource }
                    : undefined;
                if (copyPlace !== undefined) {
                    const refusal = validate({ kind, item }, copyPlace);
                    if (refusal !== undefined) return refusal;
                    const gesture = variant("place", { start: asTimeInstant(copyPlace.start), end: asTimeInstant(copyPlace.end), resource: copyPlace.resource });
                    if (kind.write([{ id, entry: read.row, gesture }])[0]?.type !== "some") return "This copy cannot use that placement";
                }
                minted.add(id);
                changes.push({ kind: item.kind, id, row: read.row, created: true });
                if (copyPlace !== undefined) {
                    changes.push({
                        kind: item.kind, id,
                        gesture: variant("place", { start: asTimeInstant(copyPlace.start), end: asTimeInstant(copyPlace.end), resource: copyPlace.resource }),
                    });
                }
                if (kind.schedule.status.type === "some" && kind.status[0] !== undefined) {
                    const rowType = fromEastTypeValue(kind.editing.entryType) as StructType;
                    const field = kind.schedule.status.value;
                    changes.push({ kind: item.kind, id, gesture: variant("field", { path: [field], value: encodeBeast2For(rowType.fields[field]!)(variant(kind.status[0].case, null) as never) }) });
                }
                refs.push({ kind: item.kind, key: id });
            }
            if (record(changes, "insert", `Duplicate ${items.length} events`)) select(refs);
            return undefined;
        },
        status(items, name) {
            const changes: ScheduleChange[] = [];
            for (const item of items) {
                const kind = kindOf(item);
                if (kind === undefined || kind.schedule.status.type === "none" || !kind.status.some(status => status.case === name)) return "The selection does not share that status";
                if (!editing.available(kind.key)) return `${kind.name} is not ready to edit`;
                const lockedReason = lockReasonOf(item);
                if (lockedReason !== undefined) return lockedReason;
                const path = kind.schedule.status.value;
                const rowType = fromEastTypeValue(kind.editing.entryType) as StructType;
                changes.push({ kind: kind.key, id: item.key, gesture: variant("field", { path: [path], value: encodeBeast2For(rowType.fields[path]!)(variant(name, null) as never) }) });
            }
            record(changes, "typed", `Set status of ${items.length} events`);
            return undefined;
        },
        field(item, path, next) {
            const kind = kindOf(item); if (kind === undefined) return;
            const locked = lockReasonOf(item);
            if (locked !== undefined) { refused(locked); return; }
            // The form's edit as its kind writes it: the one rule every builder's inspector shares (`fieldChange`).
            const change = fieldChange(kind, item.key, path, next);
            if (change !== undefined) record([change], "typed", `Edit ${item.title}`);
        },
        patch(items, fields) {
            const unlocked = items.filter((item) => lockReasonOf(item) === undefined);
            if (unlocked.length === 0) return;
            const changes = unlocked.flatMap(item => fields.map(field => ({ kind: item.kind, id: item.key,
                gesture: variant("field", { path: [...field.path], value: field.value }) })));
            record(changes, "drop", `Update ${unlocked.length} events`);
        },
    };
}

/**
 * A creation without a resource uses the first compatible free row, then the first compatible row — of a paged kind
 * (#1424), whose rows come a window at a time, those of the windows the frame holds, free only where their events are
 * read.
 *
 * @param value - The payload, each kind's rows those a creation may land on
 * @param kind - The event kind created
 * @param at - When the event is
 * @param items - The events read: what makes a row busy then
 * @param paged - The paged kind's rows the frame holds, and those whose events are read
 * @returns The resource it lands on; none where no row is compatible
 */
export function firstResource(value: CalendarValue, kind: CalendarKind, at: Pick<CalendarPlacement, "start" | "end">, items: readonly CalendarItem[],
    paged: CalendarPagedRows = NO_PAGED_ROWS): CalendarItem["resource"] {
    const pagedKind = value.paged.type === "some" ? value.paged.value.kind : undefined;
    const resources = value.resources.filter(resource => kind.takes.includes(resource.key)).flatMap((resource): CalendarResource[] => resource.key === pagedKind
        ? paged.rows.flatMap(row => row.resource.type === "some" && row.resource.value.kind === pagedKind ? [row.resource.value] : [])
        : resource.rows.map(row => ({ kind: resource.key, key: row.key })));
    // A row is free when no event read is on it then — a paged kind's only where its events are read. The rows busy then
    // are found in one pass over the events, never the events walked again for each row (#1594).
    const known = (resource: CalendarResource) => resource.kind !== pagedKind || paged.known === undefined
        || paged.known.has(scheduleCellId(resource.kind, resource.key));
    const busy = new Set<string>();
    for (const item of items) {
        if (item.resource.type === "some" && item.start.type === "some" && item.end.type === "some"
            && compareDate(requireTimeInstant(item.start.value), at.end) < 0 && compareDate(requireTimeInstant(item.end.value), at.start) > 0) busy.add(resourceKey(item.resource.value));
    }
    const free = resources.find(resource => known(resource) && !busy.has(resourceKey(resource)));
    const selected = free ?? resources[0];
    return selected === undefined ? none : some(selected);
}
