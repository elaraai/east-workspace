/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * An entry's rows, as a page holds them, cut to new folds (#1847).
 *
 * A Plan over rows read lean beside their nested series index holds, of each
 * entry, the rows the walk made under the folds the page stood at: the rows
 * that show, the rows directly beneath them, and those beneath a row that
 * derives from them or that a series that can pin a row stands among. When a
 * fold lowers what stands — Fold a level, fewer open levels, Collapse all —
 * the rows that stand under the new folds are those held rows the new folds
 * still stand, and making them again by the walk costs as much as the first
 * time. This works out which they are from the rows held and what the seam
 * says of each series (`lazy.levels`, {@link PlanNestedLevelType}): the same
 * row objects, in their order — or, where the new folds stand a row the held
 * rows do not hold, or the walk would make one of them otherwise, that the
 * entry is to be made. It is the walk's own rule, read off the rows: the page
 * and the walk's spec both call it, and the spec holds what it keeps to the
 * walk's rows under the new folds.
 *
 * @packageDocumentation
 */

import { ArrayType, StringType, equalFor, printFor, type ValueTypeOf } from "@elaraai/east";
import type { PlanFoldsType, PlanNestedLevelType } from "./nested-read.js";
import { PlanRowIdType, type PlanRowType } from "./types.js";

/** What the cut reads of a row: its id, the row it nests under, and whether it declares itself folded. */
export type PlanCutRow = Pick<ValueTypeOf<PlanRowType>, "id" | "parent" | "collapsed">;

/**
 * Why an entry's rows are to be made by the walk, rather than cut from those held:
 *
 * - `beneath`: a row the new folds descend beneath, and the folds its rows were made under did not, has rows of a
 *   series beneath it that the walk makes only where it descends — rows not held
 * - `whole`: a row that derives from the rows beneath it held some, and the new folds stand none of them — the walk
 *   would make it saying it has none (a span's bands roll nothing up)
 * - `unplaced`: a row nests under none of the rows before it: the rows are not as one walk made them
 */
export type PlanCutReason = "beneath" | "whole" | "unplaced";

/**
 * An entry's rows cut to new folds ({@link planNestedCut}): the rows the walk makes under them, the very objects held,
 * in their order — the rows given themselves where it stands every one — or why the entry is to be made, and at which
 * row.
 *
 * @typeParam R - The rows, as the caller holds them
 */
export type PlanNestedCut<R> =
    | { readonly type: "cut"; readonly rows: readonly R[] }
    | { readonly type: "make"; readonly why: PlanCutReason; readonly at: R };

/** A row's id as East prints it: what the page's toggles name a row by. */
const printId = printFor(PlanRowIdType);
/** A row's path as East prints it: what the folds step through by. */
const printPath = printFor(ArrayType(StringType));
const sameId = equalFor(PlanRowIdType);

/** The folds, the old and the new: `0` the folds the rows were made under, `1` the new. */
type Side = 0 | 1;

/** A held row as the cut reads it, under the folds its rows were made under and the new. */
interface Held<R> {
    readonly row: R;
    /** How many rows stand above it: what the levels left standing fold it by. */
    readonly depth: number;
    /** Whether the walk made it whole under the old folds and the new: beneath a row that derives from the rows beneath it, or beneath one made so. */
    readonly whole: readonly [boolean, boolean];
    /** Whether it shows, every row above it open: under the old folds, and the new. */
    readonly shows: readonly [boolean, boolean];
    /** Whether the new folds stand it. */
    readonly kept: boolean;
    /** Its key, printed once where a fold's toggles ask for it. */
    key: string | undefined;
    /** How many rows directly beneath it are held, and how many of them the new folds stand. */
    held: number;
    keeps: number;
}

/**
 * An entry's held rows cut to new folds (#1847): the rows the walk makes under `now`, of those it made under `was`.
 *
 * @remarks
 * The walk's rule, row by row. A row at the top is made. A row beneath one is made where the walk descends beneath that
 * one — every series beneath it made — or where its own series is made beneath a row that does not descend (`pins`).
 * The walk descends beneath a row it made whole, and beneath one that shows or whose path the folds step through; it
 * makes whole the rows beneath a row that derives from them (`whole`), and every row beneath those. A row shows where
 * every row above it is open: open as the viewer toggled it, else as the levels left standing say by its depth, else as
 * it declares.
 *
 * Every row the new folds stand is held, unless the walk descends beneath a held row under `now` and did not under
 * `was`, and a series beneath it is made only where it descends: then the entry is made. A row that derives from the
 * rows beneath it says whether any were made beneath it, so where it held some and the new folds stand none, the entry is
 * made too. Every other row is the walk's under `now` exactly — its id, the row above it, its own fields — so the rows
 * the new folds stand are kept, in their order.
 *
 * @typeParam R - The rows, as the caller holds them
 * @param rows - One entry's rows, as the walk made them under `was`, in their order
 * @param levels - The seam's `levels()`: each series beneath the top, by depth, how the walk makes it beneath the rows
 *   above — as the canvas shows the series now
 * @param was - The folds the rows were made under
 * @param now - The new folds
 * @param fixedHeaders - Optional fixed header rows from preceding `fixed: true` blocks (e.g., top-level `section`
 *   headers) that top rows in this entry's block nest under
 * @returns The rows the walk makes under `now` — `rows` itself where it makes every one — or why the entry is made
 */
export function planNestedCut<R extends PlanCutRow>(
    rows: readonly R[],
    levels: readonly ReadonlyMap<string, ValueTypeOf<PlanNestedLevelType>>[],
    was: ValueTypeOf<PlanFoldsType>,
    now: ValueTypeOf<PlanFoldsType>,
    fixedHeaders?: readonly PlanCutRow[],
): PlanNestedCut<R> {
    // Each series beneath the top by its key; and of each series with rows beneath its own, whether they derive from
    // them, and whether a series beneath it is made only where it descends.
    const series = new Map<string, ValueTypeOf<PlanNestedLevelType>>();
    const over = new Map<string, { whole: boolean; unpinned: boolean }>();
    for (const at of levels) {
        for (const [key, level] of at) {
            series.set(key, level);
            const seen = over.get(level.under);
            over.set(level.under, { whole: level.whole, unpinned: (seen?.unpinned ?? false) || !level.pins });
        }
    }
    const folds = [was, now] as const;
    const keyOf = (held: Held<PlanCutRow>): string => (held.key ??= printId(held.row.id));
    const folded = (side: Side, held: Held<PlanCutRow>): boolean => {
        const f = folds[side];
        const toggled = f.toggled.size > 0 ? f.toggled.get(keyOf(held)) : undefined;
        if (toggled !== undefined) return toggled;
        return f.standing.type === "some" ? BigInt(held.depth) >= f.standing.value : held.row.collapsed;
    };
    // Whether the walk descends beneath a row: made whole, it shows, or the folds step through its path.
    const all = (side: Side, held: Held<PlanCutRow>): boolean =>
        held.whole[side] || held.shows[side] || (folds[side].through.size > 0 && folds[side].through.has(printPath(held.row.id.value.path)));
    // A held row's subtree done: one that derives from the rows beneath it keeps saying it has some, or the entry is made.
    const done = (held: Held<R>): PlanNestedCut<R> | undefined =>
        held.kept && held.held > 0 && held.keeps === 0 && over.get(held.row.id.value.series)?.whole === true
            ? { type: "make", why: "whole", at: held.row } : undefined;

    // Pre-walk any fixed header rows (top-level or nested top-level sections) so top entry rows beneath them resolve
    // their true depth, visibility and `whole` inheritance without ever dropping the entry's own header row.
    const fixedById = new Map<string, Held<PlanCutRow>>();
    if (fixedHeaders !== undefined && fixedHeaders.length > 0) {
        for (const headerRow of fixedHeaders) {
            const idKey = printId(headerRow.id);
            if (headerRow.parent.type === "none") {
                fixedById.set(idKey, {
                    row: headerRow, depth: 0, whole: [false, false], shows: [true, true], kept: true, key: idKey, held: 0, keeps: 0,
                });
            } else {
                const parentFixed = fixedById.get(printId(headerRow.parent.value));
                const level = series.get(headerRow.id.value.series);
                if (parentFixed !== undefined && level !== undefined) {
                    fixedById.set(idKey, {
                        row: headerRow,
                        depth: parentFixed.depth + 1,
                        whole: [
                            parentFixed.whole[0] || (level.whole && all(0, parentFixed)),
                            parentFixed.whole[1] || (level.whole && all(1, parentFixed)),
                        ],
                        shows: [
                            parentFixed.shows[0] && !folded(0, parentFixed),
                            parentFixed.shows[1] && !folded(1, parentFixed),
                        ],
                        kept: true,
                        key: idKey,
                        held: 0,
                        keeps: 0,
                    });
                }
            }
        }
    }

    const out: R[] = [];
    // The rows above the one read, outermost first: in the walk's order, a row's parent is among them.
    const above: Held<R>[] = [];
    for (const row of rows) {
        let held: Held<R>;
        if (row.parent.type === "none") {
            for (let last = above.pop(); last !== undefined; last = above.pop()) {
                const made = done(last);
                if (made !== undefined) return made;
            }
            held = { row, depth: 0, whole: [false, false], shows: [true, true], kept: true, key: undefined, held: 0, keeps: 0 };
        } else {
            const parentId = row.parent.value;
            while (above.length > 0 && !sameId(above.at(-1)!.row.id, parentId)) {
                const made = done(above.pop()!);
                if (made !== undefined) return made;
            }
            const parent = above.at(-1);
            const level = series.get(row.id.value.series);
            if (parent === undefined) {
                const fixedParent = fixedById.size > 0 ? fixedById.get(printId(parentId)) : undefined;
                if (fixedParent === undefined || level === undefined) return { type: "make", why: "unplaced", at: row };
                // Direct children of a fixed top-level section are always emitted by their member `walkBlocks`
                // (`made = named.not()`), so `kept` is unconditionally true; their `shows` and `whole` still follow
                // the fixed header chain so collapsing drops their descendants and reopening triggers `"beneath"`.
                held = {
                    row,
                    depth: fixedParent.depth + 1,
                    whole: [
                        fixedParent.whole[0] || (level.whole && all(0, fixedParent)),
                        fixedParent.whole[1] || (level.whole && all(1, fixedParent)),
                    ],
                    shows: [
                        fixedParent.shows[0] && !folded(0, fixedParent),
                        fixedParent.shows[1] && !folded(1, fixedParent),
                    ],
                    kept: true,
                    key: undefined,
                    held: 0,
                    keeps: 0,
                };
            } else {
                if (level === undefined) return { type: "make", why: "unplaced", at: row };
                const kept = parent.kept && (all(1, parent) || level.pins);
                held = {
                    row,
                    depth: parent.depth + 1,
                    whole: [parent.whole[0] || level.whole, parent.whole[1] || level.whole],
                    shows: [parent.shows[0] && !folded(0, parent), parent.shows[1] && !folded(1, parent)],
                    kept, key: undefined, held: 0, keeps: 0,
                };
                parent.held += 1;
                if (kept) parent.keeps += 1;
            }
        }
        if (held.kept) {
            // The new folds descend beneath it where the old did not: a series beneath it made only there is not held.
            if (all(1, held) && !all(0, held) && over.get(row.id.value.series)?.unpinned === true) return { type: "make", why: "beneath", at: row };
            out.push(row);
        }
        above.push(held);
    }
    for (let last = above.pop(); last !== undefined; last = above.pop()) {
        const made = done(last);
        if (made !== undefined) return made;
    }
    return { type: "cut", rows: out.length === rows.length ? rows : out };
}
