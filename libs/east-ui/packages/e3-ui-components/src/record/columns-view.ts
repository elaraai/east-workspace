/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Record's Columns pane as a list (east-workspace#1844, A6): the rows it lists and what each says, worked out
 * without React so a unit test holds every rule of it.
 *
 * - **Its order** (A6-2): the title; then each column group, in the grid's order, as its row with its columns under it;
 *   then the columns in no group. A family from data lists one row a member, under the groups its register makes. A
 *   column stands under the group the grid's group row draws it under ({@link groupOfColumns}), and a group whose label
 *   is empty or spaces alone draws no label there ({@link groupLabelOf}), so here its columns are in no group.
 * - **The eyes** (A6-3, A6-4): a column's is on while it shows; a group's on while every column it acts on shows, off
 *   while none does and mixed between — pressed while mixed or off it shows them all, pressed while on it hides them
 *   all. Nothing hides the title. Hiding every column hides none — the grid then draws every one — so in a Record with
 *   no title the eye that would hide the last column shown is locked, and so is a group's that would hide them all.
 * - **The counts** (A6-6): the pane's every column, or `<shown> of <total>` while any is hidden; a group's
 *   `<shown> of <total>`, `hidden · <total>` while none shows, and `<matches> match of <total>` while a search is on.
 * - **The search** (A6-7): headers — a member's column's is its member's label — and group labels, ignoring case, as
 *   typed. A group whose label matches lists every column of its; any other lists the columns that match, and with
 *   none, no row. A group with a match opens, and while a search is on its eye acts on its matches alone.
 * - **Open and closed** (A6-8): a group of more than {@link COLUMNS_OPEN_MOST} columns starts closed; the viewer's
 *   opening and closing turns that over. None of it changes the grid.
 * - **Flags** (A6-13): a hidden column holding a conflict still to choose, or an issue, carries it, and so does its
 *   group's row — counted once a place, however many of its columns the place falls on.
 * - **Folds** (A7): a group folds as one — the grid draws one stand-in in place of its columns shown ({@link foldsOf}) —
 *   and its row then says `folded · <n>`, the columns its stand-in stands for, its eye and its columns' rows as they
 *   were. A folded group none of whose columns shows is hidden, and says so; shown again, it is folded still. Showing
 *   every column unfolds none; a column shown by name — Go to's, a stand-in's opened — unfolds its group
 *   ({@link unfoldFor}). A group its page keeps unfolded (`foldable: false`) never folds: no press folds it, and what a
 *   store kept of folding it is passed over ({@link foldedAmong}, {@link pressFold}, {@link foldGroupOf}).
 * - **Holds** (east-workspace#1915, B1): a column is held at an end of the grid as its page asks, or as its viewer
 *   chose in its row — at the start, at the end, or let go ({@link heldAmong}, {@link pressHold}); only a viewer's
 *   choice that differs from the page's is kept. Its row says which end it is held at, and whether the hold waits: set,
 *   and not in force, the frame too narrow for it. The grid is asked for them in the order they are kept as the frame
 *   narrows ({@link holdsAsked}): the title last of the start's, the column at the frame's edge last of the end's.
 *
 * @packageDocumentation
 */

import type { ValueTypeOf } from "@elaraai/east";
import type { RecordPayloadType } from "@elaraai/e3-ui/internal";
import type { SheetHeld } from "../sheet/held.js";
import type { SheetColumnIndex, SheetColumnMeta, SheetFold } from "../sheet/model.js";
import type { SheetOutOfSight, SheetOutOfSightCount } from "../sheet/places.js";

/** A column group, as the Record's payload holds it: its label, its columns' keys and whether a viewer may fold it. */
type RecordColumnGroup = ValueTypeOf<typeof RecordPayloadType>["columnGroups"][number];

/** A group of more columns than this starts closed in the pane (A6-8). */
export const COLUMNS_OPEN_MOST = 12;

/** No column hidden: one set, so the columns hidden keep their identity while none is. */
const NONE_HIDDEN: ReadonlySet<string> = new Set();

/** No group folded: one set, as no column hidden is. */
const NONE_FOLDED: ReadonlySet<string> = new Set();

/** No fold: one list, so the folds a grid is handed keep their identity while there is none. */
const NO_FOLDS: readonly SheetFold[] = [];

/** An end of the grid a column is held at as the rest scroll sideways (east-workspace#1915). */
export type ColumnsHoldSide = "start" | "end";

/** The columns held at each end of the grid, by key, each side's in the grid's order. */
export interface ColumnsHeld {
    readonly start: readonly string[];
    readonly end: readonly string[];
}

/**
 * A viewer's own holds, as kept (B1-10): the columns they hold at each end and those they let go, by key — a column
 * only where its viewer's choice differs from what the page asks, so a page that comes to ask otherwise is followed
 * wherever its viewer chose nothing.
 */
export interface ColumnsHeldKept {
    readonly start: readonly string[];
    readonly end: readonly string[];
    readonly free: readonly string[];
}

/** No column held: one value, so the holds keep their identity while there is none. */
const NONE_HELD: ColumnsHeld = { start: [], end: [] };

/** One group of the pane: its identity, its label and its columns. */
export interface ColumnsGroup {
    /** Its identity: its first column's key, since a column stands under one group at most. */
    readonly id: string;
    /** Its label, as its segment in the grid says it. */
    readonly label: string;
    /** Its columns, in the grid's order, leaving out the title. */
    readonly columns: readonly SheetColumnMeta[];
    /** Whether a viewer may fold it (east-workspace#1844, A7): its page's, `true` unless the page says `false`. */
    readonly foldable: boolean;
}

/** What the pane is made of, worked out once a payload: the title, the groups and the columns in none. */
export interface ColumnsLayout {
    /** The title's column, which names its row and is never hidden, where the Record has one. */
    readonly title: SheetColumnMeta | undefined;
    /** The groups, in the grid's order. */
    readonly groups: readonly ColumnsGroup[];
    /** The columns in no group, in the grid's order. */
    readonly loose: readonly SheetColumnMeta[];
    /** Every column a viewer may hide, by key, in the grid's order: all but the title's. */
    readonly hideable: ReadonlySet<string>;
    /** How many columns the Record has, the title's among them. */
    readonly total: number;
}

/**
 * Which group each column stands under — the one rule the grid's group row and the pane share: the last group naming
 * it. The payload refuses a column in two of an author's groups, and the groups a register makes name none of theirs.
 *
 * @param groups - The column groups, as the payload holds them
 * @returns Each column's group by its key, as its place among `groups`
 */
export function groupOfColumns(groups: readonly RecordColumnGroup[]): Map<string, number> {
    const groupOf = new Map<string, number>();
    groups.forEach((group, i) => { for (const key of group.columnKeys) groupOf.set(key, i); });
    return groupOf;
}

/**
 * A group's label as the grid's group row draws it: none where it is empty or spaces alone — a run of columns with no
 * label and no rule.
 *
 * @param group - The group
 * @returns Its label, or `undefined` for none
 */
export function groupLabelOf(group: RecordColumnGroup): string | undefined {
    return group.label.trim().length === 0 ? undefined : group.label;
}

/**
 * The pane's parts: the title, each group with its columns, and the columns in no group, each in the grid's order.
 *
 * @param columns - Every column of the Record, in the grid's order
 * @param groups - Its column groups, as the payload holds them: the author's, then those a family from data's register makes
 * @param title - The title's column, among `columns`, where the Record has one
 * @returns The layout
 */
export function columnsLayout(columns: SheetColumnIndex, groups: readonly RecordColumnGroup[], title: SheetColumnMeta | undefined): ColumnsLayout {
    const groupOf = groupOfColumns(groups);
    // The groups in the grid's order — the order their first columns stand in, as each is a run of adjacent columns.
    const members = new Map<number, SheetColumnMeta[]>();
    const order: number[] = [];
    const loose: SheetColumnMeta[] = [];
    for (const meta of columns.list) {
        if (Object.is(meta, title)) continue;
        const at = groupOf.get(meta.key);
        // A column under a group the grid labels nothing is in no group here.
        if (at === undefined || groupLabelOf(groups[at]!) === undefined) {
            loose.push(meta);
            continue;
        }
        const listed = members.get(at);
        if (listed === undefined) {
            members.set(at, [meta]);
            order.push(at);
        } else listed.push(meta);
    }
    const listed = order.map((at): ColumnsGroup => {
        const under = members.get(at)!;
        return { id: under[0]!.key, label: groups[at]!.label, columns: under, foldable: groups[at]!.foldable };
    });
    const hideable = new Set(columns.list.filter((meta) => !Object.is(meta, title)).map((meta) => meta.key));
    return { title, groups: listed, loose, hideable, total: columns.list.length };
}

/**
 * The columns hidden, of those a viewer may hide: what a store kept, less a key that names no column now or names the
 * title — and none at all where that would leave no column shown, as the grid then draws every one.
 *
 * @param layout - The pane's parts
 * @param kept - The keys a viewer hid, as kept
 * @returns The columns hidden, by key — one set while none is
 */
export function hiddenAmong(layout: ColumnsLayout, kept: readonly string[]): ReadonlySet<string> {
    const hidden = new Set(kept.filter((key) => layout.hideable.has(key)));
    return hidden.size === 0 || hidden.size >= layout.total ? NONE_HIDDEN : hidden;
}

/**
 * The groups folded, of those the pane lists (A7-8): what a store kept, less an id that names no group a viewer may fold
 * now — none, or one its page keeps unfolded.
 *
 * @param layout - The pane's parts
 * @param kept - The ids of the groups a viewer folded, as kept; `undefined` where a store kept none
 * @returns The groups folded, by id — one set while none is
 */
export function foldedAmong(layout: ColumnsLayout, kept: readonly string[] | undefined): ReadonlySet<string> {
    if (kept === undefined || kept.length === 0) return NONE_FOLDED;
    const ids = new Set(layout.groups.filter((group) => group.foldable).map((group) => group.id));
    const folded = new Set(kept.filter((id) => ids.has(id)));
    return folded.size === 0 ? NONE_FOLDED : folded;
}

/**
 * The folds the grid is handed (A7-1): each folded group with a column shown, as one fold of those columns, in the
 * grid's order — its stand-in under the group's label, where the first of them stood. A folded group none of whose
 * columns shows makes none: it is hidden. A group its page keeps unfolded makes none, whatever `folded` holds.
 *
 * @param layout - The pane's parts
 * @param folded - The groups folded, by id
 * @param hidden - The columns hidden, by key
 * @param width - A stand-in's width, px
 * @param kind - What a stand-in for so many columns is, in words
 * @returns The folds — one list while there is none
 */
export function foldsOf(layout: ColumnsLayout, folded: ReadonlySet<string>, hidden: ReadonlySet<string>, width: number, kind: (columns: number) => string): readonly SheetFold[] {
    if (folded.size === 0) return NO_FOLDS;
    const folds: SheetFold[] = [];
    for (const group of layout.groups) {
        if (!group.foldable || !folded.has(group.id)) continue;
        const columns = group.columns.filter((meta) => !hidden.has(meta.key)).map((meta) => meta.key);
        if (columns.length > 0) folds.push({ id: group.id, header: group.label, columns, width, kind: kind(columns.length) });
    }
    return folds.length === 0 ? NO_FOLDS : folds;
}

/**
 * The group each column a viewer may fold stands under, by the column's key: the id of its group among the pane's — none
 * for a column of a group its page keeps unfolded, whose label in the grid is then its words alone.
 *
 * @param layout - The pane's parts
 * @returns Each such column's group's id
 */
export function foldGroupOf(layout: ColumnsLayout): Map<string, string> {
    const groupOf = new Map<string, string>();
    for (const group of layout.groups) {
        if (group.foldable) for (const meta of group.columns) groupOf.set(meta.key, group.id);
    }
    return groupOf;
}

/**
 * The groups folded once one is folded, or unfolded (A7-3). A group its page keeps unfolded is folded by none.
 *
 * @param layout - The pane's parts
 * @param folded - The groups folded, by id
 * @param id - The group
 * @param fold - Whether it is folded after it
 * @returns The ids folded after it, in the pane's order
 */
export function pressFold(layout: ColumnsLayout, folded: ReadonlySet<string>, id: string, fold: boolean): string[] {
    const next = new Set(folded);
    if (fold) next.add(id);
    else next.delete(id);
    return layout.groups.filter((group) => group.foldable && next.has(group.id)).map((group) => group.id);
}

/**
 * The groups folded once some columns are shown by name (A7-4, A7-7): a group holding any of them unfolds.
 *
 * @param layout - The pane's parts
 * @param folded - The ids folded, as kept
 * @param keys - The columns shown, by key
 * @returns The ids still folded
 */
export function unfoldFor(layout: ColumnsLayout, folded: readonly string[], keys: readonly string[]): string[] {
    const shown = new Set(keys);
    const opened = new Set(layout.groups.filter((group) => group.columns.some((meta) => shown.has(meta.key))).map((group) => group.id));
    return folded.filter((id) => !opened.has(id));
}

/**
 * The end a set of holds has a column at.
 *
 * @param held - The columns held at each end
 * @param key - The column
 * @returns Its end, or `undefined` where it is held at neither
 */
function sideIn(held: ColumnsHeld, key: string): ColumnsHoldSide | undefined {
    return held.start.includes(key) ? "start" : held.end.includes(key) ? "end" : undefined;
}

/**
 * The columns held at each end (B1-2, B1-12): each column where its viewer chose — an end, or let go — else where the
 * page asks. A key that names no column now holds nothing.
 *
 * @param columns - Every column of the Record, in the grid's order
 * @param asked - The columns the page asks to be held, the title among the start's unless it names it elsewhere
 * @param kept - The viewer's own holds, as kept; `undefined` where a store kept none, or the page draws no pane to choose in
 * @returns The columns held, each side's in the grid's order — one value while none is
 */
export function heldAmong(columns: SheetColumnIndex, asked: ColumnsHeld, kept: ColumnsHeldKept | undefined): ColumnsHeld {
    const free = new Set(kept?.free);
    const chosen: ColumnsHeld = kept ?? NONE_HELD;
    const start: string[] = [];
    const end: string[] = [];
    for (const meta of columns.list) {
        const side = sideIn(chosen, meta.key) ?? (free.has(meta.key) ? undefined : sideIn(asked, meta.key));
        if (side === "start") start.push(meta.key);
        else if (side === "end") end.push(meta.key);
    }
    return start.length === 0 && end.length === 0 ? NONE_HELD : { start, end };
}

/**
 * A viewer's own holds once one column's is chosen (B1-9, B1-17): held at an end, or let go. A choice that is the
 * page's own is kept as none.
 *
 * @param columns - Every column of the Record, in the grid's order
 * @param asked - The columns the page asks to be held
 * @param kept - The viewer's own holds, as kept
 * @param key - The column
 * @param side - The end it is held at after it; `undefined` to let it go
 * @returns What is kept after it, each list in the grid's order — `undefined` where the viewer's holds are the page's
 */
export function pressHold(
    columns: SheetColumnIndex, asked: ColumnsHeld, kept: ColumnsHeldKept | undefined, key: string, side: ColumnsHoldSide | undefined,
): ColumnsHeldKept | undefined {
    const was: ColumnsHeldKept = kept ?? { start: [], end: [], free: [] };
    const own = side !== sideIn(asked, key);
    const among = (keys: readonly string[], here: boolean): string[] => {
        const next = new Set(keys);
        if (own && here) next.add(key);
        else next.delete(key);
        return columns.list.map((meta) => meta.key).filter((each) => next.has(each));
    };
    const start = among(was.start, side === "start");
    const end = among(was.end, side === "end");
    const free = among(was.free, side === undefined);
    return start.length === 0 && end.length === 0 && free.length === 0 ? undefined : { start, end, free };
}

/**
 * The holds the grid is asked (B1-22), each side's in the order its holds are kept as the frame narrows, the first let
 * go last: at the start the title, then the others in the grid's order; at the end the columns from the frame's edge
 * inwards.
 *
 * @param held - The columns held at each end, in the grid's order
 * @param title - The title's column, where the Record has one
 * @param minScroll - The least width the columns that scroll keep, px
 * @returns What the grid is asked; `undefined` where no column is held
 */
export function holdsAsked(held: ColumnsHeld, title: SheetColumnMeta | undefined, minScroll: number): SheetHeld | undefined {
    if (held.start.length === 0 && held.end.length === 0) return undefined;
    const first = title !== undefined && held.start.includes(title.key) ? title.key : undefined;
    const start = first === undefined ? held.start : [first, ...held.start.filter((key) => key !== first)];
    return { start, end: [...held.end].reverse(), minScroll };
}

/** A row's eye: on while what it acts on shows, off while none of it does, and mixed — a group's — between. */
export type ColumnsEye = "on" | "off" | "mixed";

/** The title's row: its eye on, and never off. */
export interface ColumnsTitleRow {
    readonly role: "title";
    readonly meta: SheetColumnMeta;
    /** The end of the grid it is held at (B1); `undefined` where its viewer let it go. */
    readonly held: ColumnsHoldSide | undefined;
    /** Whether its hold waits: set, and not in force at the frame's width (B1-25). */
    readonly waiting: boolean;
}

/** A group's row. */
export interface ColumnsGroupRow {
    readonly role: "group";
    readonly group: ColumnsGroup;
    /** How many of its columns show. */
    readonly shown: number;
    /** While a search is on, how many of its columns are listed under it as matches; `undefined` while none is. */
    readonly matches: number | undefined;
    /** Whether its columns are listed under it. */
    readonly open: boolean;
    /** Its eye, over the columns it acts on. */
    readonly eye: ColumnsEye;
    /** The columns its eye acts on, by key: every one of its, or while a search is on its matches. */
    readonly acts: readonly string[];
    /** Whether its eye is held where it is: pressed, it would hide every column shown. */
    readonly locked: boolean;
    /** What its hidden columns hold out of sight; `undefined` for nothing. */
    readonly flag: SheetOutOfSightCount | undefined;
    /** Whether it is folded (A7-9): its Fold pressed and, while any of its columns shows, its count saying so. */
    readonly folded: boolean;
}

/** A column's row. */
export interface ColumnsColumnRow {
    readonly role: "column";
    readonly meta: SheetColumnMeta;
    /** Whether it shows. */
    readonly on: boolean;
    /** Whether its eye is held where it is: it is the last column shown, in a Record with no title. */
    readonly locked: boolean;
    /** What it holds out of sight, while hidden; `undefined` for nothing. */
    readonly flag: SheetOutOfSightCount | undefined;
    /** Whether it is listed under a group's row. */
    readonly grouped: boolean;
    /** The end of the grid it is held at (B1); `undefined` where it is held at neither. */
    readonly held: ColumnsHoldSide | undefined;
    /** Whether its hold waits: set, and not in force at the frame's width (B1-25). */
    readonly waiting: boolean;
}

/** A row of the pane. */
export type ColumnsRow = ColumnsTitleRow | ColumnsGroupRow | ColumnsColumnRow;

/** What a view of the pane is worked out from, beside its parts. */
export interface ColumnsViewInput {
    /** The columns hidden, by key — {@link hiddenAmong}'s. */
    readonly hidden: ReadonlySet<string>;
    /** The groups folded, by id — {@link foldedAmong}'s. */
    readonly folded: ReadonlySet<string>;
    /** What the search box holds. */
    readonly query: string;
    /** The groups whose opening the viewer has turned over from where it starts, by id. */
    readonly turned: ReadonlySet<string>;
    /** What falls only in columns the grid leaves out. */
    readonly outOfSight: SheetOutOfSight;
    /** The columns held at each end — {@link heldAmong}'s. */
    readonly held: ColumnsHeld;
    /** The columns whose holds wait for a wider frame, by key, as the grid says them. */
    readonly waiting: readonly string[];
}

/** The pane's rows, and the counts its tab and its foot say. */
export interface ColumnsView {
    /** The rows, in their order; none while a search matches nothing. */
    readonly rows: readonly ColumnsRow[];
    /** How many columns show. */
    readonly shown: number;
    /** How many columns the viewer hides. */
    readonly hidden: number;
    /** How many columns the Record has. */
    readonly total: number;
    /** Whether a search is on. */
    readonly searching: boolean;
    /** How many holds wait for a wider frame, whatever a search lists. */
    readonly waiting: number;
}

/**
 * The eye over some columns: on while every one shows, off while none does, mixed between.
 *
 * @param keys - The columns, by key
 * @param hidden - The columns hidden, by key
 * @returns The eye
 */
export function eyeOver(keys: readonly string[], hidden: ReadonlySet<string>): ColumnsEye {
    const shown = keys.filter((key) => !hidden.has(key)).length;
    return shown === keys.length ? "on" : shown === 0 ? "off" : "mixed";
}

/**
 * What a group holds out of sight: each place out of sight that falls on any of its columns, once.
 *
 * @param group - The group
 * @param outOfSight - What falls only in columns the grid leaves out
 * @returns Its conflicts and issues; `undefined` for none
 */
function groupFlag(group: ColumnsGroup, outOfSight: SheetOutOfSight): SheetOutOfSightCount | undefined {
    if (outOfSight.places.length === 0) return undefined;
    const keys = new Set(group.columns.map((meta) => meta.key));
    let conflicts = 0;
    let issues = 0;
    for (const place of outOfSight.places) {
        if (!place.columns.some((key) => keys.has(key))) continue;
        if (place.conflict) conflicts += 1;
        else issues += 1;
    }
    return conflicts === 0 && issues === 0 ? undefined : { conflicts, issues };
}

/**
 * How many of the columns a viewer may hide are hidden.
 *
 * @param layout - The pane's parts
 * @param hidden - The columns hidden, by key
 * @returns The count
 */
function hiddenCount(layout: ColumnsLayout, hidden: ReadonlySet<string>): number {
    let count = 0;
    for (const key of layout.hideable) if (hidden.has(key)) count += 1;
    return count;
}

/**
 * The pane as it stands — see the module docs.
 *
 * @param layout - The pane's parts
 * @param input - The columns hidden, the groups folded, the search, the groups turned over and what falls out of sight
 * @returns Its rows and its counts
 */
export function columnsView(layout: ColumnsLayout, input: ColumnsViewInput): ColumnsView {
    const { hidden, folded, turned, outOfSight, held } = input;
    const waits = new Set(input.waiting);
    const q = input.query.trim().toLowerCase();
    const searching = q !== "";
    const matches = (text: string) => text.toLowerCase().includes(q);
    const off = hiddenCount(layout, hidden);
    const shown = layout.total - off;
    const rows: ColumnsRow[] = [];
    const columnRow = (meta: SheetColumnMeta, grouped: boolean): ColumnsColumnRow => {
        const on = !hidden.has(meta.key);
        return {
            role: "column", meta, on, locked: on && shown <= 1, flag: outOfSight.columns.get(meta.key), grouped,
            held: sideIn(held, meta.key), waiting: waits.has(meta.key),
        };
    };
    if (layout.title !== undefined && (!searching || matches(layout.title.header))) {
        rows.push({ role: "title", meta: layout.title, held: sideIn(held, layout.title.key), waiting: waits.has(layout.title.key) });
    }
    for (const group of layout.groups) {
        const listed = !searching || matches(group.label) ? group.columns : group.columns.filter((meta) => matches(meta.header));
        if (listed.length === 0) continue;
        const acts = listed.map((meta) => meta.key);
        const eye = eyeOver(acts, hidden);
        // A group with a match opens while a search is on; at rest one of more than a dozen columns starts closed.
        const starts = searching || group.columns.length <= COLUMNS_OPEN_MOST;
        const open = starts !== turned.has(group.id);
        rows.push({
            role: "group", group, shown: group.columns.filter((meta) => !hidden.has(meta.key)).length,
            matches: searching ? listed.length : undefined, open, eye, acts,
            // On, it hides what it acts on: locked where that is every column shown.
            locked: eye === "on" && acts.length >= shown,
            flag: groupFlag(group, outOfSight),
            folded: folded.has(group.id),
        });
        if (open) for (const meta of listed) rows.push(columnRow(meta, true));
    }
    for (const meta of layout.loose) if (!searching || matches(meta.header)) rows.push(columnRow(meta, false));
    return { rows, shown, hidden: off, total: layout.total, searching, waiting: waits.size };
}

/**
 * The columns hidden once an eye over some columns is pressed (A6-3): a column's turns it; a group's shows them all
 * while it is mixed or off, and hides them all while it is on. The title is never hidden, and a press that would hide
 * every column hides nothing — its eye is locked.
 *
 * @param layout - The pane's parts
 * @param hidden - The columns hidden, by key
 * @param keys - The columns the eye acts on, by key
 * @returns The keys hidden after it, in the grid's order
 */
export function pressEye(layout: ColumnsLayout, hidden: ReadonlySet<string>, keys: readonly string[]): string[] {
    const acting = keys.filter((key) => layout.hideable.has(key));
    const hide = eyeOver(acting, hidden) === "on";
    const next = new Set(hidden);
    for (const key of acting) {
        if (hide) next.add(key);
        else next.delete(key);
    }
    const after = hiddenCount(layout, next) >= layout.total ? hidden : next;
    return [...layout.hideable].filter((key) => after.has(key));
}

/**
 * The columns hidden once some are shown again (A6-10, A6-14): every one, or those named.
 *
 * @param hidden - The keys hidden, as kept
 * @param keys - The columns to show, by key; `undefined` for every one
 * @returns The keys still hidden
 */
export function showAgain(hidden: readonly string[], keys: readonly string[] | undefined): string[] {
    if (keys === undefined) return [];
    const shown = new Set(keys);
    return hidden.filter((key) => !shown.has(key));
}
