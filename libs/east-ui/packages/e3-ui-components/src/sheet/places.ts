/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The columns a place of the batch stands in — a conflict still to choose, or an issue — and of those, the ones the grid
 * leaves out (east-workspace#1844, A6-13, A6-14). A conflict falls where its steps fall, a column made from a field's
 * members on its member's place in the field — or, where the sheet's reads place it among its cells from data
 * (east-workspace#1915, B3, `conflict-cells.ts`), on the cells it changes at the day shown — as the grid rings it
 * ({@link conflictedAt}); any other issue on its field's column, as the grid marks a cell's issue. What a host whose viewer hides columns counts, flags and shows again. A
 * column folded away behind a stand-in the grid draws is in sight there (east-workspace#1844, A7-5): its stand-in's cell
 * wears what it holds.
 *
 * @packageDocumentation
 */

import { StringType, equalFor, printFor, type EastType } from "@elaraai/east";
import { getSomeorUndefined, type EditIssue } from "@elaraai/east-ui-components";
import { conflictMarks, type ConflictMarks } from "@elaraai/east-ui-components/internal";
import type { SheetConflictCells, SheetConflictPlace, SheetConflictSides } from "./conflict-cells.js";
import type { SheetColumnIndex, SheetColumnMeta } from "./model.js";
import type { SheetTransactions } from "./transactions.js";

const stringEqual = equalFor(StringType);
/** A member's key as a conflict's step names a `Dict`'s key: as East prints it. */
const printKey = printFor(StringType);

/** A conflict's place in its entry, as the session names it. */
export type SheetConflictPoint = Parameters<SheetTransactions["conflictIssue"]>[1];

/** What of the editing session a conflict's place is read from: its conflicts still to choose, those chosen, and the issue it made of each. */
export type SheetConflictsHeld = Pick<SheetTransactions, "conflicts" | "settled" | "conflictIssue">;

const NO_COLUMNS: readonly SheetColumnMeta[] = [];

/** A step of a conflict's place past its field, as the marks hold it. */
type ConflictStepAt = NonNullable<ReturnType<ConflictMarks["within"]["get"]>>[number][number];

/**
 * Whether a conflict in a field falls on one member's place in it, by its first step past the field: at the field
 * whole, or at the member — a `Dict`'s entry keyed by it, or the struct's field of its name.
 *
 * @param step - The conflict's first step past the field; `undefined` for one at the field whole
 * @param member - The member
 * @returns Whether it falls there
 */
function onMember(step: ConflictStepAt | undefined, member: string): boolean {
    return step === undefined
        || (step.kind === "key" && stringEqual(step.key, printKey(member)))
        || (step.kind === "field" && stringEqual(step.name, member));
}

/**
 * Whether a conflict not yet chosen falls on a cell: on its column's field — or a column from data's on its member's
 * place in the field, a `Dict`'s entry keyed by the member or the struct's field, or on the field whole.
 *
 * @param meta - The cell's column
 * @param conflicts - Where the row's conflicts are
 * @returns Whether the cell wears the warn ring
 */
export function conflicted(meta: SheetColumnMeta, conflicts: ConflictMarks | undefined): boolean {
    if (conflicts === undefined) return false;
    const from = getSomeorUndefined(meta.raw.from);
    if (from === undefined) return conflicts.fields.has(meta.key);
    return conflicts.within.get(from.field)?.some(([step]) => onMember(step, from.member)) === true;
}

/**
 * How many of a row's conflicts not yet chosen fall on any of these columns — each once, however many of them it falls
 * on, as one at a field whole falls on each of the field's members' columns: what a cell standing for several columns
 * counts (east-workspace#1844, A7-5).
 *
 * @param columns - The columns
 * @param conflicts - Where the row's conflicts are
 * @returns The count
 */
export function conflictsAmong(columns: readonly SheetColumnMeta[], conflicts: ConflictMarks | undefined): number {
    if (conflicts === undefined) return 0;
    // The fields these columns show: a field's own column, or the members of it each of its columns shows.
    const own = new Set<string>();
    const members = new Map<string, string[]>();
    for (const meta of columns) {
        const from = getSomeorUndefined(meta.raw.from);
        if (from === undefined) own.add(meta.key);
        else members.set(from.field, [...(members.get(from.field) ?? []), from.member]);
    }
    let count = 0;
    for (const field of own) if (conflicts.fields.has(field)) count += Math.max(1, conflicts.within.get(field)?.length ?? 0);
    for (const [field, among] of members) {
        for (const [step] of conflicts.within.get(field) ?? []) if (among.some((member) => onMember(step, member))) count += 1;
    }
    return count;
}

/** What of a row's presentation says where its conflicts not yet chosen are: by their steps, and among its cells from data. */
export interface SheetConflictsAt {
    /** Where they are by their steps. */
    readonly conflicts?: ConflictMarks | undefined;
    /** Where the sheet's reads place any of them among the cells from data. */
    readonly conflictCells?: SheetConflictCells | undefined;
}

/** Whether a column is made from a field's members: its cells are read from data. */
function fromData(meta: SheetColumnMeta): boolean {
    return getSomeorUndefined(meta.raw.from) !== undefined;
}

/**
 * Whether a conflict not yet chosen falls on a row's cell, as the grid rings it: a field's own column by its field; a
 * column from data by the cells the sheet's reads say a conflict changes at the day shown (east-workspace#1915, B3) —
 * and, for the conflicts the reads place nowhere, by its member's place in the field ({@link conflicted}).
 *
 * @param meta - The cell's column
 * @param row - Where the row's conflicts are
 * @returns Whether the cell wears the warn ring
 */
export function conflictedAt(meta: SheetColumnMeta, row: SheetConflictsAt | undefined): boolean {
    const read = row?.conflictCells;
    if (read === undefined || !fromData(meta)) return conflicted(meta, row?.conflicts);
    return read.cells.has(meta.key) || conflicted(meta, read.rest);
}

/**
 * How many of a row's conflicts not yet chosen fall on any of these columns, each once ({@link conflictsAmong}) — a
 * conflict the sheet's reads place among the cells from data counted where it changes one of these columns' cells at
 * the day shown.
 *
 * @param columns - The columns
 * @param row - Where the row's conflicts are
 * @returns The count
 */
export function conflictsAmongAt(columns: readonly SheetColumnMeta[], row: SheetConflictsAt | undefined): number {
    const read = row?.conflictCells;
    if (read === undefined) return conflictsAmong(columns, row?.conflicts);
    const made = columns.filter(fromData);
    const keys = new Set(made.map((meta) => meta.key));
    return conflictsAmong(columns.filter((meta) => !fromData(meta)), row?.conflicts) + conflictsAmong(made, read.rest)
        + read.placed.filter((cells) => cells.some((key) => keys.has(key))).length;
}

/**
 * The columns a conflict falls on, among these — the cells {@link conflictedAt} rings for it. One in a group's line
 * falls on the line's columns; one at its entry whole, or its line whole, on none: its row's edge wears the ring.
 *
 * @param point - The conflict
 * @param type - The entry's draft type
 * @param childField - A group's children field, on a grouped sheet
 * @param columns - The columns to look among
 * @param place - Where the sheet's reads place it among the cells from data; `undefined` where they place it nowhere
 * @returns The columns it falls on, in their order — of the columns from data, where the reads place it, those whose
 *   cells it changes at the day shown: none while it stands at another day
 */
export function conflictColumns(point: SheetConflictPoint, type: EastType, childField: string | undefined, columns: readonly SheetColumnMeta[],
    place?: SheetConflictPlace): readonly SheetColumnMeta[] {
    const marks = conflictMarks([point], type);
    if (marks === undefined || marks.whole) return NO_COLUMNS;
    // In a line: its group's children field, then the line's place there — the line's own marks, read from that row.
    const line = childField === undefined ? undefined : marks.within.get(childField)?.[0]?.[0];
    const at = childField !== undefined && line?.kind === "item" ? conflictMarks([point], type, { field: childField, index: Number(line.index) }) : marks;
    if (at === undefined || at.whole) return NO_COLUMNS;
    return columns.filter((meta) => (place !== undefined && fromData(meta) ? place.cells.includes(meta.key) : conflicted(meta, at)));
}

/**
 * The columns an issue falls on, among these: its field's — the column keyed by the field, as the grid marks a cell's
 * issue — or none, for an issue of its row whole.
 *
 * @param issue - The issue
 * @param columns - The columns to look among
 * @returns Its field's column, or none
 */
export function issueColumns(issue: EditIssue, columns: SheetColumnIndex): readonly SheetColumnMeta[] {
    const field = getSomeorUndefined(issue.field);
    const meta = field === undefined ? undefined : columns.byKey.get(field);
    return meta === undefined ? NO_COLUMNS : [meta];
}

/** A conflict as the session holds it: its entry, its place there, and its two sides. */
export interface SheetConflictHeld {
    /** The entry's id. */
    readonly id: string;
    /** Its place in the entry. */
    readonly point: SheetConflictPoint;
    /** Its two sides: the entry's conflicts while it waits, the chosen conflict's once chosen. */
    readonly sides: SheetConflictSides;
}

/** Where the sheet's reads place a conflict among its cells from data, at the day shown; `undefined` where they place it nowhere. */
export type SheetConflictPlaceOf = (held: SheetConflictHeld) => SheetConflictPlace | undefined;

/**
 * A conflict, by the issue the session made of it — the very one, which it keeps until it forgets its conflicts
 * (`EditSession.conflictIssue`): what a conflict card's Go to hands on, whether the conflict waits or is chosen.
 *
 * @param session - The editing session
 * @param issue - An issue gone to
 * @returns The conflict, or `undefined` for an issue that is no conflict's
 */
export function conflictHeldOf(session: SheetConflictsHeld, issue: EditIssue): SheetConflictHeld | undefined {
    for (const entry of session.conflicts.values()) {
        if (!stringEqual(entry.id, issue.entry)) continue;
        for (const point of entry.points) if (Object.is(session.conflictIssue(entry.id, point), issue)) return { id: entry.id, point, sides: entry };
    }
    for (const settled of session.settled) {
        if (stringEqual(settled.id, issue.entry) && Object.is(session.conflictIssue(settled.id, settled.point), issue)) return { id: settled.id, point: settled.point, sides: settled };
    }
    return undefined;
}

/**
 * A conflict's place in its entry, by the issue the session made of it ({@link conflictHeldOf}).
 *
 * @param session - The editing session
 * @param issue - An issue gone to
 * @returns The conflict's place, or `undefined` for an issue that is no conflict's
 */
export function conflictPointOf(session: SheetConflictsHeld, issue: EditIssue): SheetConflictPoint | undefined {
    return conflictHeldOf(session, issue)?.point;
}

/**
 * The columns an issue gone to stands in, among these: a conflict's where its steps fall, any other issue's on its
 * field's column.
 *
 * @param issue - The issue gone to
 * @param session - The editing session
 * @param type - The entry's draft type
 * @param childField - A group's children field, on a grouped sheet
 * @param columns - The columns to look among
 * @param placeOf - Where the sheet's reads place a conflict among the cells from data
 * @returns The columns, in their order — none for a place of its row whole
 */
export function placeColumns(issue: EditIssue, session: SheetConflictsHeld, type: EastType, childField: string | undefined, columns: SheetColumnIndex,
    placeOf?: SheetConflictPlaceOf): readonly SheetColumnMeta[] {
    const held = conflictHeldOf(session, issue);
    return held === undefined ? issueColumns(issue, columns) : conflictColumns(held.point, type, childField, columns.list, placeOf?.(held));
}

/** How many places out of sight a column holds: its conflicts still to choose, and its issues. */
export interface SheetOutOfSightCount {
    /** Its conflicts still to choose. */
    readonly conflicts: number;
    /** Its issues. */
    readonly issues: number;
}

/** A place out of sight: the columns it falls on, none of them drawn, and whether it is a conflict still to choose or an issue. */
export interface SheetOutOfSightPlace {
    /** The columns it falls on, by key, in their order. */
    readonly columns: readonly string[];
    /** Whether it is a conflict still to choose; an issue otherwise. */
    readonly conflict: boolean;
}

/**
 * The conflicts still to choose and the issues that fall only in columns the grid leaves out — those the viewer hides —
 * and, for each such column, how many fall in it (east-workspace#1844, A6-13): what a host that hides columns says of
 * them. A place with a column drawn shows there, and is out of sight nowhere — nor is one with a column a drawn stand-in
 * stands for, whose cell shows it; one that falls on no column — its row's whole — shows on its row.
 */
export interface SheetOutOfSight {
    /** How many conflicts still to choose fall only in columns the grid leaves out. */
    readonly conflicts: number;
    /** How many issues fall only in columns the grid leaves out. */
    readonly issues: number;
    /** Each column the grid leaves out that holds one of them, by its key, and how many of each it holds. */
    readonly columns: ReadonlyMap<string, SheetOutOfSightCount>;
    /**
     * Each of them, with the columns it falls on: what a host counts once a place for a set of columns — a group of
     * them — however many of its columns one place falls on, as a conflict on a field whole falls on each of its
     * members' columns.
     */
    readonly places: readonly SheetOutOfSightPlace[];
}

/** Nothing out of sight. */
export const NO_OUT_OF_SIGHT: SheetOutOfSight = { conflicts: 0, issues: 0, columns: new Map(), places: [] };

/**
 * What of the batch falls only in columns the grid leaves out (see {@link SheetOutOfSight}).
 *
 * @param session - The editing session: its conflicts still to choose
 * @param issues - The batch's issues, as Issues lists them
 * @param all - Every column
 * @param drawn - The columns the grid draws
 * @param type - The entry's draft type
 * @param childField - A group's children field, on a grouped sheet
 * @param placeOf - Where the sheet's reads place a conflict among the cells from data
 * @returns What is out of sight — {@link NO_OUT_OF_SIGHT} while every column is drawn
 */
export function outOfSightOf(session: Pick<SheetTransactions, "conflicts">, issues: readonly EditIssue[], all: SheetColumnIndex, drawn: SheetColumnIndex,
    type: EastType, childField: string | undefined, placeOf?: SheetConflictPlaceOf): SheetOutOfSight {
    // Every column drawn — none hidden, or every one, which the grid then draws whole: nothing is out of sight. (A fold
    // draws one column for several, never more than it stands for: as many drawn as declared is none hidden.)
    if (drawn.list.length >= all.list.length) return NO_OUT_OF_SIGHT;
    const columns = new Map<string, SheetOutOfSightCount>();
    const places: SheetOutOfSightPlace[] = [];
    // The columns folded away behind a stand-in the grid draws: in sight there.
    const stood = new Set<string>();
    for (const meta of drawn.list) for (const held of meta.fold?.columns ?? []) stood.add(held.key);
    // Whether a place is out of sight — it falls on columns, none of them drawn or stood for — each of its columns
    // counting it if so.
    const away = (on: readonly SheetColumnMeta[], conflict: boolean): boolean => {
        if (on.length === 0 || on.some((meta) => drawn.byKey.has(meta.key) || stood.has(meta.key))) return false;
        for (const meta of on) {
            const held = columns.get(meta.key) ?? { conflicts: 0, issues: 0 };
            columns.set(meta.key, conflict ? { ...held, conflicts: held.conflicts + 1 } : { ...held, issues: held.issues + 1 });
        }
        places.push({ columns: on.map((meta) => meta.key), conflict });
        return true;
    };
    let conflicts = 0;
    for (const entry of session.conflicts.values()) {
        for (const point of entry.points) {
            if (away(conflictColumns(point, type, childField, all.list, placeOf?.({ id: entry.id, point, sides: entry })), true)) conflicts += 1;
        }
    }
    let held = 0;
    for (const issue of issues) if (away(issueColumns(issue, all), false)) held += 1;
    return conflicts === 0 && held === 0 ? NO_OUT_OF_SIGHT : { conflicts, issues: held, columns, places };
}
