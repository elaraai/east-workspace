/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where a conflict stands among a sheet's cells from data (east-workspace#1915, B3).
 *
 * A column made from a field's members shows what the app's `read` makes of the field at the day the sheet reads its
 * cells at. A conflict's steps say where in the field it is, never which cell shows it: a field that holds its values
 * by day — a list of a day, a member and a value — holds a conflict at an item of the list, which names no member, and
 * shows it at one day alone.
 *
 * The sheet's own reads say it. A conflict changes the cells that read otherwise once its other side is taken: the
 * draft's cells from data, read by the sheet's `cellsAt` at a day, against those of the draft with the source's value
 * taken at the conflict — among the columns made from the conflict's own field.
 *
 * - At the day shown, those cells wear the ring.
 * - Where the day shown shows none of it, it stands at the earliest day its entry was drafted at that does
 *   (`draft-days.ts`' notes, kept where the sheet's host picks the day): no cell wears it, and the host says where it
 *   is.
 * - Where the reads place it nowhere — its field makes no column, a read failed, or no day known shows it — its steps
 *   place it, as they place every other conflict (`places.ts`).
 *
 * A conflict already chosen is placed the same way, from the two sides it was chosen between.
 *
 * @packageDocumentation
 */

import { equalFor, fromEastTypeValue, type EastType, type option } from "@elaraai/east";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { EntryMerger, conflictMarks, type ConflictMarks } from "@elaraai/east-ui-components/internal";
import { Sheet } from "@elaraai/e3-ui/internal";
import { draftCellsReader } from "./cells-from-data.js";
import { NULL_CELL } from "./model.js";
import { sameDay } from "../shared/schedule/window.js";
import type { SheetTransactions } from "./transactions.js";
import type { SheetRootValue, SheetRowValue } from "./values.js";

/** A row's cells as a read gives them, by their columns' keys. */
type Cells = SheetRowValue["cells"];

/** A conflict's place in its entry, as the session names it. */
type ConflictPoint = Parameters<SheetTransactions["conflictIssue"]>[1];

const cellEqual = equalFor(Sheet.Types.Cell);
const NO_KEYS: readonly string[] = [];

/**
 * A conflict's two sides: the draft, and the value its source holds — a conflict still to choose's entry
 * (`EditSession.conflicts`), or a chosen one's as it stood before it was first chosen (`EditSession.settled`). The same
 * object while its session does not move: what is read of it is kept by it.
 */
export interface SheetConflictSides {
    /** The draft. */
    readonly draft: option<unknown>;
    /** The value its source holds. */
    readonly source: option<unknown>;
}

/** Where the sheet's reads place a conflict among its cells from data. */
export interface SheetConflictPlace {
    /** The cells from data it changes at the day shown, by their columns' keys, in the columns' order: none where it stands at another day. */
    readonly cells: readonly string[];
    /** Where the day shown shows none of it: the day it stands at, and the cells it changes there. */
    readonly elsewhere?: { readonly day: Date; readonly cells: readonly string[] } | undefined;
}

/** Where a row's conflicts not yet chosen stand among its cells from data, where the sheet's reads place any of them. */
export interface SheetConflictCells {
    /** Each conflict the reads place, by the cells from data it changes at the day shown — none for one that stands at another day. */
    readonly placed: readonly (readonly string[])[];
    /** Every cell among them: the cells from data that wear the ring. */
    readonly cells: ReadonlySet<string>;
    /** Where the conflicts the reads place nowhere are, by their steps; `undefined` for none. */
    readonly rest: ConflictMarks | undefined;
}

/** Places a sheet's conflicts among its cells from data (see the module docs). */
export interface SheetConflictPlacer {
    /**
     * Where a conflict stands among the cells from data.
     *
     * @param sides - The conflict's two sides
     * @param point - The conflict
     * @param shown - The day the sheet shows
     * @param noted - The days its entry's drafts were noted at, earliest first
     * @returns Its place; `undefined` where the reads place it nowhere, and its steps do
     */
    readonly place: (sides: SheetConflictSides, point: ConflictPoint, shown: Date, noted: Iterable<Date>) => SheetConflictPlace | undefined;
    /**
     * Where an entry's conflicts not yet chosen stand among its cells from data.
     *
     * @param held - The entry's conflicts: its two sides, and each conflict
     * @param shown - The day the sheet shows
     * @param noted - The days the entry's drafts were noted at, earliest first
     * @returns Where they stand; `undefined` where the reads place none of them
     */
    readonly cells: (held: SheetConflictSides & { readonly points: readonly ConflictPoint[] }, shown: Date, noted: Iterable<Date>) => SheetConflictCells | undefined;
}

/** What is read of one conflict: its draft with the other side taken, and the cells that changes at each day read. */
interface ConflictRead {
    /** The draft with the source's value taken at the conflict, once read; `null` where it could not be made. */
    taken: option<unknown> | null | undefined;
    /** The cells it changes, by the day; `undefined` at a day a read failed at. */
    readonly byDay: Map<number, readonly string[] | undefined>;
}

/**
 * Makes the placer of a sheet's conflicts (see the module docs): each side's cells at a day read once while the
 * conflict's sides — the session's same object until it moves — and the day hold.
 *
 * @param cellsAt - The sheet's reader of a row's cells at a day
 * @param columns - Its columns: those made from a field's members are the cells compared, each among its field's
 * @param draftType - The type of its drafts
 * @returns The placer; `undefined` for a sheet that reads nothing at a day, or makes no column from data
 */
export function conflictPlacerOf(cellsAt: SheetRootValue["cellsAt"], columns: SheetRootValue["columns"], draftType: SheetRootValue["editing"]["draftType"]): SheetConflictPlacer | undefined {
    const readAt = draftCellsReader(cellsAt, draftType);
    if (readAt === undefined) return undefined;
    // Each field's columns from data, by the field, in the columns' order.
    const byField = new Map<string, string[]>();
    for (const column of columns) {
        const from = getSomeorUndefined(column.from);
        if (from !== undefined) byField.set(from.field, [...(byField.get(from.field) ?? []), column.key]);
    }
    if (byField.size === 0) return undefined;
    const type = fromEastTypeValue(draftType) as EastType;
    const merger = new EntryMerger(type);
    const own = new WeakMap<SheetConflictSides, Map<number, Cells | undefined>>();
    const reads = new WeakMap<SheetConflictSides, Map<string, ConflictRead>>();
    // A side's cells at a day: `undefined` for a side that holds no entry, and where the read failed.
    const cellsOf = (side: option<unknown>, day: Date): Cells | undefined => (side.type === "none" ? undefined : readAt(side.value, day));
    const cellOf = (cells: Cells, key: string) => cells.get(key) ?? NULL_CELL;
    // The draft's own cells at a day, read once for every conflict of the entry.
    const ownAt = (sides: SheetConflictSides, day: Date): Cells | undefined => {
        let byDay = own.get(sides);
        if (byDay === undefined) {
            byDay = new Map();
            own.set(sides, byDay);
        }
        const at = day.getTime();
        if (!byDay.has(at)) byDay.set(at, cellsOf(sides.draft, day));
        return byDay.get(at);
    };
    // The cells among `keys` a conflict changes at a day: `undefined` where either side's read failed.
    const changedAt = (sides: SheetConflictSides, point: ConflictPoint, keys: readonly string[], day: Date): readonly string[] | undefined => {
        let byPath = reads.get(sides);
        if (byPath === undefined) {
            byPath = new Map();
            reads.set(sides, byPath);
        }
        let read = byPath.get(point.path);
        if (read === undefined) {
            read = { taken: undefined, byDay: new Map() };
            byPath.set(point.path, read);
        }
        const at = day.getTime();
        if (read.byDay.has(at)) return read.byDay.get(at);
        let taken = read.taken;
        if (taken === undefined) {
            try { taken = merger.takeSourceAt(sides.draft, sides.source, point.places); } catch { taken = null; }
            read.taken = taken;
        }
        const mine = ownAt(sides, day);
        const theirs = taken === null ? undefined : cellsOf(taken, day);
        const changed = mine === undefined || theirs === undefined ? undefined
            : keys.filter((key) => !cellEqual(cellOf(mine, key), cellOf(theirs, key)));
        read.byDay.set(at, changed);
        return changed;
    };
    const place: SheetConflictPlacer["place"] = (sides, point, shown, noted) => {
        // The columns made from the conflict's own field: a conflict of the entry whole, or in a field that makes none,
        // is placed by its steps.
        const marks = conflictMarks([point], type);
        if (marks === undefined || marks.whole) return undefined;
        const keys = [...marks.fields].flatMap((field) => byField.get(field) ?? NO_KEYS);
        if (keys.length === 0) return undefined;
        const here = changedAt(sides, point, keys, shown);
        if (here === undefined) return undefined;
        if (here.length > 0) return { cells: here };
        for (const day of noted) {
            if (sameDay(day, shown)) continue;
            const there = changedAt(sides, point, keys, day);
            if (there !== undefined && there.length > 0) return { cells: NO_KEYS, elsewhere: { day, cells: there } };
        }
        return undefined;
    };
    return {
        place,
        cells: (held, shown, noted) => {
            const placed: (readonly string[])[] = [];
            const rest: ConflictPoint[] = [];
            for (const point of held.points) {
                const at = place(held, point, shown, noted);
                if (at === undefined) rest.push(point);
                else placed.push(at.cells);
            }
            return placed.length === 0 ? undefined : { placed, cells: new Set(placed.flat()), rest: conflictMarks(rest, type) };
        },
    };
}
