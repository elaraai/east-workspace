/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Roster's editing (#1369, `Builder Interfaces Spec.md` §7): one history
 * over a session per record it writes — the duties (the duty kind's session,
 * read by key through its `entries` when it is given them), the weeks (the
 * periods') and the targets — through the shared Schedule editing, so a
 * gesture across them is one step and Save sends each record's changes as its
 * own request. Drafts of every week stay in their sessions, as the Calendar's
 * do: navigating, the rail and a remount keep them, and Save includes them.
 * The week's own reads of each record serve a gesture's original and a Save's
 * confirmation, at the revision the Save committed; a row they do not hold is
 * read by its key.
 *
 * @packageDocumentation
 */

import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { DateTimeType, parseFor, printFor, type ValueTypeOf } from "@elaraai/east";
import type { RecordSliceBindType } from "@elaraai/east-ui/internal";
import type { EditHistory, EditSession, EntryVersion } from "@elaraai/east-ui-components";
import {
    useScheduleEditing, type ScheduleEditing, type ScheduleEditingRecord, type ScheduleEntryRef, type ScheduleRowRead, type ScheduleStandingRows,
} from "../shared/schedule/editing.js";
import { timeRange } from "../shared/schedule/instant.js";
import { draftedRow, keptAtRevision, periodRowsRead, rowCodec, windowRead } from "../shared/schedule/records.js";
import type { RosterData } from "./data.js";
import { rosterDomain, spanWindow, type DraftedDuty, type RosterSpan, type RosterValue, type StoredTarget } from "./model.js";

/** What a change names the weeks' record by in the history: no duty kind's slot. */
export const PERIODS = "roster.periods";
/** What a change names the targets' record by in the history. */
export const TARGETS = "roster.targets";

/** The Roster's editing: its history, and every draft of each record, decoded once. */
export interface RosterEditing {
    /** The shared Schedule editing over the three records: how a gesture is recorded, and what each record holds. */
    readonly schedule: ScheduleEditing;
    /** The one history over them. */
    readonly history: EditHistory<ScheduleEntryRef>;
    /** The duty kind's slot: what a change names the duties by. */
    readonly duty: string;
    /** Every drafted duty of every week, by key: its bytes, its roles and its row, or `undefined` for one removed. */
    readonly duties: ReadonlyMap<string, DraftedDuty | undefined>;
    /** Every drafted target, by key: its bytes and its roles, or `undefined` for one removed. */
    readonly targets: ReadonlyMap<string, StoredTarget | undefined>;
    /** Every drafted week's row, by its key's text: its bytes, or `undefined` for one removed. */
    readonly periods: ReadonlyMap<string, Uint8Array | undefined>;
    /**
     * Where the board says what it draws of each record now: a gesture's original while the record's revision now is
     * read — after a Save, or another session's — so a gesture on what the board shows is taken at once.
     */
    readonly standing: RefObject<ScheduleStandingRows | undefined>;
}

const NO_JOINED: Parameters<typeof useScheduleEditing>[0]["joined"] = [];
const parseInstant = parseFor(DateTimeType);
const printInstant = printFor(DateTimeType);

/**
 * Says what the board draws of each record now ({@link RosterEditing.standing}): the span's duties and the week
 * before's, its targets, and each period's own row by its start — as the frame holds them, at whatever revision they
 * were read — and the keys of them all. None while the board draws no read of the span in view. Said as the frame
 * commits, so a gesture, and a new row's key, read what the page shows.
 *
 * @param editing - The Roster's editing; none for a Roster read only
 * @param drawn - The read the frame draws, while it is the span's own
 */
export function useRosterStanding(editing: RosterEditing | undefined, drawn: Pick<RosterData, "duties" | "previous" | "targets" | "periods"> | undefined): void {
    const standing = editing?.standing;
    const duty = editing?.duty;
    useLayoutEffect(() => {
        if (standing === undefined || duty === undefined) return undefined;
        standing.current = drawn === undefined ? undefined : {
            [duty]: {
                row: id => (drawn.duties.get(id) ?? drawn.previous?.get(id))?.bytes,
                ids: function* () { yield* drawn.duties.keys(); yield* drawn.previous?.keys() ?? []; },
            },
            [TARGETS]: { row: id => drawn.targets.get(id)?.bytes, ids: () => drawn.targets.keys() },
            [PERIODS]: {
                row: (id) => {
                    const at = parseInstant(id);
                    return at.success ? drawn.periods.get(at.value) : undefined;
                },
                ids: () => [...drawn.periods.keys()].map((at) => printInstant(at)),
            },
        };
        return () => { standing.current = undefined; };
    }, [standing, duty, drawn]);
}

/**
 * The Roster's sessions over its records, and their drafts (see the module docs).
 *
 * @param value - The payload
 * @param storageKey - The Roster's key: its sessions and their history are kept under it
 * @param span - The span shown — a week, or a month's weeks (#1406): the windows the Roster reads its records over
 * @param recordSlices - The slice's parts over the records it writes: each Save notice counts what leaves its own
 * @returns The editing
 */
export function useRosterEditing(value: RosterValue, storageKey: string, span: RosterSpan, recordSlices: readonly ValueTypeOf<RecordSliceBindType>[]): RosterEditing {
    const domain = rosterDomain(value.duty.rowType);
    const kinds = useMemo(() => [value.duty.kind], [value.duty.kind]);
    const records = useMemo((): ScheduleEditingRecord[] => [
        ...(value.periods.type === "some" ? [{ key: PERIODS, name: value.periods.value.every.type === "week" ? "Weeks" : "Days",
            editing: value.periods.value.editing, entries: value.periods.value.entries }] : []),
        ...(value.targets.type === "some" ? [{ key: TARGETS, name: "Targets", editing: value.targets.value.editing, entries: value.targets.value.entries,
            newKey: value.targets.value.newKey, rowKey: value.targets.value.rowKey, locked: value.targets.value.locked,
            externalSources: value.targets.value.externalSources, solutionSource: value.targets.value.solutionSource }] : []),
    ], [value.periods, value.targets]);
    const epoch = span.from.getTime(), until = span.to.getTime();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const range = useMemo(() => { const w = spanWindow(span); return timeRange(w.from, w.to); }, [epoch, until]);
    // Each record's rows where the span's own reads hold them — the duties' window, each week's own row and the targets:
    // a gesture's original, and what a Save confirms its entries by at the revision it committed.
    const reads = useMemo((): Record<string, ScheduleRowRead> => {
        const window = spanWindow(span);
        const duties = keptAtRevision(value.duty.kind.entries, () => value.duty.rows(window.from, window.to));
        const out: Record<string, ScheduleRowRead> = { [value.duty.kind.key]: windowRead(duties) };
        // Each week's own row, by its start: the span's read holds none of another week's.
        if (value.periods.type === "some") out[PERIODS] = periodRowsRead(value.periods.value, span.from, span.to);
        if (value.targets.type === "some") {
            const targets = value.targets.value;
            out[TARGETS] = windowRead(keptAtRevision(targets.entries, () => targets.rows(span.from, span.to)));
        }
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value.duty, value.periods, value.targets, epoch, until]);
    const standing = useRef<ScheduleStandingRows | undefined>(undefined);
    const schedule = useScheduleEditing({ kinds, records, reads, standing, storageKey, joined: NO_JOINED, range, recordSlices, autosave: value.settings.autosave });
    const duty = value.duty.kind.key;
    const sessionOf = (key: string): EditSession<ScheduleEntryRef> | undefined => schedule.sessions.find(held => held.kind === key)?.session;
    // Each draft decoded once: a session keeps an entry's version the same object until a gesture replaces it.
    const dutyCache = useRef(new WeakMap<EntryVersion<ScheduleEntryRef>, DraftedDuty>());
    const targetCache = useRef(new WeakMap<EntryVersion<ScheduleEntryRef>, StoredTarget>());
    const periodCache = useRef(new WeakMap<EntryVersion<ScheduleEntryRef>, Uint8Array>());
    const drafts = schedule.drafts;
    const duties = useMemo(() => {
        const session = sessionOf(duty);
        const out = new Map<string, DraftedDuty | undefined>();
        for (const id of schedule.draftsOf(duty).keys()) {
            const entry = session?.entries.get(id);
            const drafted = draftedRow(entry);
            if (entry === undefined || drafted === undefined) { out.set(id, undefined); continue; }
            let held = dutyCache.current.get(entry);
            if (held === undefined) {
                const bytes = domain.encodeRow(drafted.row);
                held = { bytes, roles: value.duty.read(bytes, id), row: drafted.row };
                dutyCache.current.set(entry, held);
            }
            out.set(id, held);
        }
        return out;
        // The drafts move with every gesture: their bytes say when.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [drafts, duty, domain, value.duty]);
    const targets = useMemo(() => {
        const out = new Map<string, StoredTarget | undefined>();
        if (value.targets.type !== "some") return out;
        const kind = value.targets.value;
        const codec = rowCodec(kind.rowType);
        const session = sessionOf(TARGETS);
        for (const id of schedule.draftsOf(TARGETS).keys()) {
            const entry = session?.entries.get(id);
            const drafted = draftedRow(entry);
            if (entry === undefined || drafted === undefined) { out.set(id, undefined); continue; }
            let held = targetCache.current.get(entry);
            if (held === undefined) {
                const bytes = codec.encode(drafted.row);
                held = { bytes, roles: kind.read(bytes) };
                targetCache.current.set(entry, held);
            }
            out.set(id, held);
        }
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [drafts, value.targets]);
    const periods = useMemo(() => {
        const out = new Map<string, Uint8Array | undefined>();
        if (value.periods.type !== "some") return out;
        const codec = rowCodec(value.periods.value.rowType);
        const session = sessionOf(PERIODS);
        for (const id of schedule.draftsOf(PERIODS).keys()) {
            const entry = session?.entries.get(id);
            const drafted = draftedRow(entry);
            if (entry === undefined || drafted === undefined) { out.set(id, undefined); continue; }
            let held = periodCache.current.get(entry);
            if (held === undefined) { held = codec.encode(drafted.row); periodCache.current.set(entry, held); }
            out.set(id, held);
        }
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [drafts, value.periods]);
    return useMemo(() => ({ schedule, history: schedule.history, duty, duties, targets, periods, standing }), [schedule, duty, duties, targets, periods]);
}
