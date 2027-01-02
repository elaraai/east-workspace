/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The draft each row is drawn from, and the row each part of it was last whole
 * in (east-workspace#2172): what a sheet that lists colourings remembers of its
 * rows as they are drafted, and no other sheet does.
 *
 * A row's wire and its draft move together, but for one case: a draft the
 * session made itself — another session having changed the entry it began
 * from, or a conflict settled — that is not whole yet. It can't be projected
 * into a row, so its entry keeps the row it had, and the grid draws the words
 * of the draft before it. A gesture made there writes its own cells over that
 * row, and the rest of it still reads as it did.
 *
 * What is said of such a row beside its words must be read from what it
 * shows: a colour from the entry's own draft would stand beside the word of
 * another. So each row a gesture leaves is remembered as it is drawn
 * ({@link DrawnRow}): from its entry's own draft, until it is kept under
 * another ({@link DrawnRows.kept}); and, made over a row kept so, from the
 * gesture laid over the draft that one shows. A row is its entry's own draft's
 * again as soon as one is projected, which is a row of its own.
 *
 * What is said of a row by a function of it whole is, until it is whole again,
 * what was said while it last was. So a row drawn not whole is remembered with
 * the row before its gesture that was, and each of its lines not whole with the
 * one in which that line was: the row's own past, whatever the source has come
 * to hold of the entry since, whichever key it stands under, and whether
 * anything was being said of it then.
 *
 * Rows are told apart by identity, which the session keeps as it records them
 * and takes them back; a draft it copies. Loading the page again loses it: of a
 * row read back with its draft nothing is known, nor of what a gesture over it
 * leaves, until what its words say is worked out ({@link DrawnRows.readBack},
 * from `use-colors.ts`).
 *
 * @packageDocumentation
 */

import { StringType, equalFor, type EastType } from "@elaraai/east";
import type { TouchedEntry } from "../shared/built-keys.js";
import { normalizeDraft } from "./draft-values.js";
import type { EntryVersion } from "./transactions.js";
import type { SheetRowValue } from "./values.js";

const stringEqual = equalFor(StringType);

/** A row as the grid draws it. */
export interface DrawnRow {
    /** The draft its words are of. */
    readonly draft: unknown;
    /** Whether that is its entry's own; else its entry has come to hold another, which it was kept under. */
    readonly own: boolean;
    /** The row. */
    readonly wire: SheetRowValue;
    /** Whether the draft is whole: each field it needs set and read, and its every line's. */
    readonly whole: boolean;
    /** Of a row not whole, the last before it that was; `undefined` for one that never was. */
    readonly was: DrawnRow | undefined;
    /** Each of its lines not whole, by its key, and the last row before it in which that line was. */
    readonly lines: ReadonlyMap<string, DrawnRow | undefined>;
}

/** One write of a gesture's to an entry: over a version, the version it leaves. */
export type Lay = (from: EntryVersion) => EntryVersion;

/** What one gesture leaves of the rows it touches: each remembered once, from the row before it, however many writes it is. */
export interface DrawnGesture {
    /**
     * Notes one write to an entry.
     *
     * @param id - The entry
     * @param from - The version it was laid over
     * @param to - The version it left
     * @param lay - The write
     */
    readonly laid: (id: string, from: EntryVersion, to: EntryVersion, lay: Lay) => void;
    /** Forgets the writes to an entry the gesture then removed. */
    readonly removed: (id: string) => void;
    /**
     * Remembers the row of each entry it wrote, as the gesture leaves it.
     *
     * @param updates - The gesture's entries; one whose draft changed beside the row it had is given a row of its own, as
     *   the one before it still shows what it did
     * @param drafted - Whether an entry is drawn from the session's version of it, not as its source's row
     */
    readonly left: (updates: Map<string, TouchedEntry<SheetRowValue>>, drafted: (id: string) => boolean) => void;
}

/** What a sheet remembers of its rows as they are drawn (see the module docs). */
export interface DrawnRows {
    /**
     * A version's row as it is drawn.
     *
     * @param version - The entry's version
     * @param drafted - Whether the entry is drawn from the session's version of it: else the row is its source's, whose
     *   draft is its own, whatever it was kept under before
     * @returns The row; `undefined` for a version that holds none, and for one read back with its page
     */
    readonly of: (version: EntryVersion, drafted: () => boolean) => DrawnRow | undefined;
    /** Remembers a row made of a draft, its entry's own: projected from it, or given with it. */
    readonly made: (wire: SheetRowValue, draft: unknown) => void;
    /** Remembers that a row is kept under a draft of its entry's that can't be projected into one. */
    readonly kept: (wire: SheetRowValue, draft: unknown) => void;
    /** Carries what is known of a version's row over to the row made of it under another key. */
    readonly moved: (from: EntryVersion, to: EntryVersion) => void;
    /**
     * Remembers a row read back with its page, as its words were found to say.
     *
     * @param version - The version read back
     * @param draft - The draft its words are of
     * @param before - The row it was last whole in; `undefined` where none is known
     * @returns The row, as it is drawn from then on
     */
    readonly readBack: (version: EntryVersion & { readonly wire: SheetRowValue }, draft: unknown, before: DrawnRow | undefined) => DrawnRow;
    /** Begins a gesture. */
    readonly gesture: () => DrawnGesture;
}

/** Each row known, as it is drawn: kept as long as the session keeps the row, through a remount. */
const known = new WeakMap<SheetRowValue, DrawnRow>();
/** Each version drawn as its source's row, as it is drawn. */
const stored = new WeakMap<EntryVersion, DrawnRow>();

/**
 * A version as it is drawn from its own, whole draft: one of its source's.
 *
 * @param version - The entry's version
 * @returns Its row, the same one each time; `undefined` for a version that holds none
 */
export function storedRow(version: EntryVersion): DrawnRow | undefined {
    if (version.draft === undefined || version.wire === undefined) return undefined;
    let row = stored.get(version);
    if (row === undefined) stored.set(version, row = { draft: version.draft, own: true, wire: version.wire, whole: true, was: undefined, lines: new Map() });
    return row;
}

/** The last row in which a line was whole, as far as `row`. */
function lineWholeIn(row: DrawnRow | undefined, key: string): DrawnRow | undefined {
    if (row === undefined || !row.wire.lines.some((line) => stringEqual(line.key, key))) return undefined;
    return row.lines.has(key) ? row.lines.get(key) : row;
}

/**
 * Makes what a sheet remembers of its rows as they are drawn.
 *
 * @param draftType - The type of an entry's draft
 * @returns What it remembers
 */
export function drawnRows(draftType: EastType): DrawnRows {
    const sameDraft = equalFor(draftType);
    /** A row as it is drawn from a draft, made from the row before it; remembered. */
    const remember = (wire: SheetRowValue, draft: unknown, own: boolean, before: DrawnRow | undefined): DrawnRow => {
        const { readiness } = normalizeDraft(draftType, draft, wire.id);
        const whole = readiness.type === "ready";
        const lines = new Map<string, DrawnRow | undefined>();
        for (const { row } of whole ? [] : readiness.value) {
            const key = row.type === "some" ? wire.lines[Number(row.value)]?.key : undefined;
            if (key !== undefined && !lines.has(key)) lines.set(key, lineWholeIn(before, key));
        }
        const made: DrawnRow = { draft, own, wire, whole, was: whole ? undefined : before?.whole === true ? before : before?.was, lines };
        known.set(wire, made);
        return made;
    };
    const of: DrawnRows["of"] = (version, drafted) => {
        if (version.draft === undefined || version.wire === undefined) return undefined;
        const row = known.get(version.wire);
        if (row?.own === true) return row;
        return drafted() ? row : storedRow(version);
    };
    return {
        of,
        made: (wire, draft) => { remember(wire, draft, true, undefined); },
        kept: (wire, draft) => {
            const row = known.get(wire);
            if (row?.own === true && !sameDraft(row.draft, draft)) known.set(wire, { ...row, own: false });
        },
        moved: (from, to) => {
            const row = from.wire === undefined ? undefined : known.get(from.wire);
            if (row !== undefined && to.wire !== undefined) known.set(to.wire, { ...row, wire: to.wire, draft: row.own ? to.draft : row.draft });
        },
        readBack: (version, draft, before) => remember(version.wire, draft, sameDraft(draft, version.draft), before),
        gesture: () => {
            const touched = new Map<string, { readonly from: EntryVersion; readonly lays: Lay[]; redrawn: boolean }>();
            return {
                laid: (id, from, to, lay) => {
                    let entry = touched.get(id);
                    if (entry === undefined) touched.set(id, entry = { from, lays: [], redrawn: false });
                    entry.lays.push(lay);
                    // One that leaves the draft it had under another row draws the entry again from it, where it is whole.
                    entry.redrawn = Object.is(to.draft, from.draft) && !Object.is(to.wire, from.wire);
                },
                removed: (id) => { touched.delete(id); },
                left: (updates, drafted) => {
                    for (const [id, { from, lays, redrawn }] of touched) {
                        const { before, after } = updates.get(id)!;
                        if (after.draft === undefined || after.wire === undefined) continue;
                        const row = of(from, () => drafted(id));
                        // The row it had stands for another draft, where this one's changed, or for what it was kept under.
                        const taken = Object.is(after.wire, from.wire) && !(Object.is(after.draft, from.draft) && Object.is(known.get(after.wire) ?? row, row));
                        const wire = taken ? { ...after.wire } : after.wire;
                        if (taken) updates.set(id, { before, after: { ...after, wire } });
                        // Nothing is known of the row, nor then of what is made over it.
                        if (from.draft !== undefined && row === undefined) continue;
                        const own = row === undefined || row.own || (redrawn && normalizeDraft(draftType, after.draft, id).domain !== undefined);
                        remember(wire, own ? after.draft : lays.reduce((at, lay) => lay(at), { ...from, draft: row.draft }).draft, own, row);
                    }
                },
            };
        },
    };
}
