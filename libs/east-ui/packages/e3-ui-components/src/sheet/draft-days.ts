/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The days a sheet's drafts were made at, and those of them it does not show (east-workspace#1844): where its host
 * picks the day the sheet reads its cells at — a Record's day picker — a change made at one day stays a draft as the
 * day moves, and the host says where such changes stand.
 *
 * Each gesture the session records is noted at the day the sheet read its cells at as it was made
 * ({@link noteDraftDays}, from `use-editing.ts`): every entry it drafted, under the key it left the entry under — and an
 * optimiser's answer at the day it landed. A note follows its entry wherever a gesture, its Undo or its Redo moves it,
 * and wherever the session makes a new row another key. The notes are kept beside the drafts through a reload, and go
 * with them (east-ui-components' `keptBesideDrafts`).
 *
 * A note only says where to look ({@link useDraftsElsewhere}). A change stands at a day not shown while its entry is
 * drafted, the day is not the one shown, the draft reads its cells from data there otherwise than what the entry began
 * from, and the day shown does not show that difference — every cell it changed there showing the same change at the
 * day shown. So a change of a field no column reads by the day — a name — stands nowhere, and one an app's `read` gives
 * alike at every day is shown wherever the sheet is. A read that fails, over the draft or what it began from, counts as
 * a change not shown: the person is sent to look. A change an answer makes only at days other than the one it landed
 * at is noted at that one, where it does not show, and stands nowhere.
 *
 * @packageDocumentation
 */

import { useEffect, useMemo } from "react";
import { DateTimeType, DictType, SetType, SortedMap, SortedSet, StringType, compareFor, decodeBeast2For, encodeBeast2For, equalFor } from "@elaraai/east";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { baselineOf, keptBesideDrafts, type Kept } from "@elaraai/east-ui-components/internal";
import { Sheet } from "@elaraai/e3-ui/internal";
import { draftCellsReader } from "./cells-from-data.js";
import { NULL_CELL } from "./model.js";
import { dayStart, sameDay } from "../shared/schedule/window.js";
import type { SheetDraftsElsewhere } from "./parts.js";
import type { EntryVersion, SheetTransactions } from "./transactions.js";
import type { SheetRootValue, SheetRowValue } from "./values.js";

/** A row's cells as a read gives them, by their columns' keys. */
type Cells = SheetRowValue["cells"];

/** The days of a session's drafts, by entry. */
interface DayNotes {
    /** Each entry's days: every instant a gesture drafted it at, as the sheet read its cells then, in East's order. */
    readonly byEntry: Map<string, SortedSet<Date>>;
    /** Moves at each change of the notes, for a reader to read them again. */
    serial: number;
    /** The maps of moved keys already followed: each followed once, whoever reads it. */
    readonly followed: WeakSet<object>;
    /** Where the notes are kept through a reload, beside the drafts; `undefined` where the drafts are kept nowhere. */
    readonly kept: Kept<Uint8Array> | undefined;
    /** Whether the notes changed since they were last kept. */
    unkept: boolean;
}

/** Each session's notes: held as long as the session is, through a remount. */
const notes = new WeakMap<SheetTransactions, DayNotes>();

const compareDate = compareFor(DateTimeType);
const compareText = compareFor(StringType);
const cellEqual = equalFor(Sheet.Types.Cell);
/** The notes as the tab keeps them: each entry's days, by its key. */
const KeptDaysType = DictType(StringType, SetType(DateTimeType));
const encodeDays = encodeBeast2For(KeptDaysType);
const decodeDays = decodeBeast2For(KeptDaysType);
const NO_CELLS: Cells = new Map();
const NO_DAYS: readonly Date[] = [];

/**
 * A session's notes, made as they are first asked for: with what the tab kept of them beside the drafts it restored.
 *
 * @param session - The session
 * @returns Its notes
 */
function notesOf(session: SheetTransactions): DayNotes {
    const known = notes.get(session);
    if (known !== undefined) return known;
    const kept = keptBesideDrafts(session, "days");
    const held: DayNotes = { byEntry: new Map(), serial: 0, followed: new WeakSet(), kept, unkept: false };
    const stored = kept?.read();
    if (stored !== undefined) {
        try {
            for (const [id, days] of decodeDays(stored)) held.byEntry.set(id, new SortedSet<Date>(days, compareDate));
        } catch {
            // Bytes this version does not read: the drafts stay, and no day of theirs is marked.
            held.byEntry.clear();
            kept?.remove();
        }
    }
    notes.set(session, held);
    return held;
}

/**
 * Notes the day a gesture drafted its entries at, for its host to say where they stand once the sheet reads its cells
 * at another ({@link useDraftsElsewhere}, east-workspace#1844).
 *
 * @param session - The session that recorded the gesture
 * @param ids - The entries the gesture drafted, each under the key it left the entry under
 * @param at - The day the sheet read its cells at as the gesture was made
 */
export function noteDraftDays(session: SheetTransactions, ids: Iterable<string>, at: Date): void {
    const held = notesOf(session);
    for (const id of ids) {
        let days = held.byEntry.get(id);
        if (days === undefined) {
            days = new SortedSet<Date>([], compareDate);
            held.byEntry.set(id, days);
        }
        if (days.has(at)) continue;
        days.add(at);
        held.serial += 1;
        held.unkept = true;
    }
}

/**
 * The days an entry's drafts were noted at, earliest first: where a reader looks for what the day shown does not show
 * of the entry — a conflict that stands at another day (`conflict-cells.ts`, east-workspace#1915). Read as the notes
 * stand: a session nothing was noted for has none, and asking makes none.
 *
 * @param session - The session
 * @param id - The entry, under the key it stands under
 * @returns Its days, in East's order
 */
export function draftDaysOf(session: SheetTransactions, id: string): Iterable<Date> {
    return notes.get(session)?.byEntry.get(id) ?? NO_DAYS;
}

/**
 * Follows entries moved under other keys: each one's days noted under the key it went to too, once a map of moves.
 *
 * @param held - The session's notes
 * @param moves - Each entry moved, by the key it left, to the key it went to
 */
function follow(held: DayNotes, moves: ReadonlyMap<string, string>): void {
    if (moves.size === 0 || held.followed.has(moves)) return;
    held.followed.add(moves);
    for (const [from, to] of moves) {
        const days = held.byEntry.get(from);
        if (days === undefined) continue;
        let into = held.byEntry.get(to);
        if (into === undefined) {
            into = new SortedSet<Date>([], compareDate);
            held.byEntry.set(to, into);
        }
        for (const day of days) {
            if (into.has(day)) continue;
            into.add(day);
            held.serial += 1;
            held.unkept = true;
        }
    }
}

/** Reads whether a change made at one day shows at another. */
interface ChangeReader {
    /**
     * Whether a draft's change at the day it was made at is not shown at the day shown.
     *
     * @param version - The entry as drafted
     * @param began - What the entry began from; `undefined` for an entry the draft adds
     * @param at - The day the change was made at
     * @param shown - The day the sheet shows
     * @returns Whether the draft reads its cells from data otherwise than what it began from at `at`, and `shown` does
     *   not show every cell that differs so — or a read failed, and nothing can be told
     */
    readonly hiddenAt: (version: EntryVersion, began: EntryVersion | undefined, at: Date, shown: Date) => boolean;
}

/**
 * Makes the reader of a sheet's changes (see the module docs): each version's cells from data at a day read once, while
 * the version — the session's same object until a gesture replaces it — and the day hold.
 *
 * @param cellsAt - The sheet's reader of a row's cells at a day
 * @param columns - Its columns: those from data are the cells compared
 * @param draftType - The type of its drafts
 * @returns The reader; `undefined` for a sheet that reads nothing at a day
 */
function changeReader(cellsAt: SheetRootValue["cellsAt"], columns: SheetRootValue["columns"], draftType: SheetRootValue["editing"]["draftType"]): ChangeReader | undefined {
    const readAt = draftCellsReader(cellsAt, draftType);
    if (readAt === undefined) return undefined;
    const keys = columns.filter((column) => getSomeorUndefined(column.from) !== undefined).map((column) => column.key);
    const reads = new WeakMap<EntryVersion, Map<number, Cells | undefined>>();
    // A version's cells at a day — none for one that drafts no entry — and `undefined` where the read threw, or says why
    // it could not read the row.
    const cellsAtDay = (version: EntryVersion | undefined, day: Date): Cells | undefined => {
        if (version?.draft === undefined) return NO_CELLS;
        let byDay = reads.get(version);
        if (byDay === undefined) {
            byDay = new Map();
            reads.set(version, byDay);
        }
        const at = day.getTime();
        if (byDay.has(at)) return byDay.get(at);
        const cells = readAt(version.draft, day);
        byDay.set(at, cells);
        return cells;
    };
    const cellOf = (cells: Cells, key: string) => cells.get(key) ?? NULL_CELL;
    return {
        hiddenAt: (version, began, at, shown) => {
            const drafted = cellsAtDay(version, at);
            const was = cellsAtDay(began, at);
            if (drafted === undefined || was === undefined) return true;
            const changed = keys.filter((key) => !cellEqual(cellOf(drafted, key), cellOf(was, key)));
            if (changed.length === 0) return false;
            const now = cellsAtDay(version, shown);
            const then = cellsAtDay(began, shown);
            if (now === undefined || then === undefined) return true;
            // Shown there: each cell the change made differ at its day differs the same way at the day shown.
            return !changed.every((key) => !cellEqual(cellOf(now, key), cellOf(then, key)) && cellEqual(cellOf(now, key), cellOf(drafted, key)));
        },
    };
}

/**
 * The changes the session's drafts hold at days other than the one shown that the day shown does not show.
 *
 * @param held - The session's notes
 * @param session - The session
 * @param reader - The reader of its changes
 * @param shown - The day the sheet shows
 * @returns What stands so; `undefined` while nothing does
 */
function standingElsewhere(held: DayNotes, session: SheetTransactions, reader: ChangeReader, shown: Date): SheetDraftsElsewhere | undefined {
    let count = 0;
    const days = new SortedSet<Date>([], compareDate);
    let earliest: Date | undefined;
    for (const [id, noted] of held.byEntry) {
        const version = session.entries.get(id);
        // An entry no draft holds — undone, saved, discarded, or removed, which no day shows — stands nowhere.
        if (version?.draft === undefined) continue;
        const began = baselineOf(session, id);
        let stands = false;
        for (const at of noted) {
            if (sameDay(at, shown) || !reader.hiddenAt(version, began, at, shown)) continue;
            stands = true;
            days.add(dayStart(at));
            if (earliest === undefined || compareDate(at, earliest) < 0) earliest = at;
        }
        if (stands) count += 1;
    }
    return earliest === undefined ? undefined : { count, days, earliest };
}

/**
 * The unsaved changes a sheet's drafts hold at days other than the one it shows, which that day does not show
 * (east-workspace#1844, see the module docs): what a host's day picker marks, and what its footer says, with a way to
 * the earliest. Kept beside the drafts through a reload, where they are kept.
 *
 * @param value - The sheet's root: its `cellsAt`, its columns and its draft type
 * @param on - Whether its host notes the days of its drafts (`SheetHost.draftDays`): off, nothing is read or kept
 * @param session - Its editing session
 * @param version - The session's version: what moves as its drafts do
 * @param day - The day the sheet shows
 * @param moved - The entries the last gesture, or its Undo or Redo, put under other keys, by the key each left
 * @returns What stands so; `undefined` while nothing does, and while off
 */
export function useDraftsElsewhere(value: SheetRootValue, on: boolean, session: SheetTransactions, version: number, day: Date, moved: ReadonlyMap<string, string>): SheetDraftsElsewhere | undefined {
    const held = on ? notesOf(session) : undefined;
    // Followed as a render reads them, once a map: an entry's days go with it wherever it went.
    if (held !== undefined) {
        follow(held, moved);
        follow(held, session.renumbered);
    }
    const serial = held?.serial;
    const { cellsAt, columns, editing } = value;
    const reader = useMemo(() => (on ? changeReader(cellsAt, columns, editing.draftType) : undefined), [on, cellsAt, columns, editing.draftType]);
    const found = useMemo(
        () => (held === undefined || reader === undefined ? undefined : standingElsewhere(held, session, reader, day)),
        // The version tracks mutations to the session's maps, and the serial to the notes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [held, serial, session, version, reader, day],
    );
    // Kept as they change, and again where they went with the drafts and the drafts came back — every change undone,
    // then redone: kept with the drafts only, as the drafts are kept (`keep.ts`), so none stands kept without them.
    useEffect(() => {
        const kept = held?.kept;
        if (held === undefined || kept === undefined || held.byEntry.size === 0) return;
        if (!held.unkept && kept.read() !== undefined) return;
        if (session.keptEntries.length === 0) return;
        kept.write(encodeDays(new SortedMap([...held.byEntry], compareText)));
        held.unkept = false;
        // The version tracks mutations to the session's maps, and the serial to the notes.
    }, [held, serial, session, version]);
    return found;
}
