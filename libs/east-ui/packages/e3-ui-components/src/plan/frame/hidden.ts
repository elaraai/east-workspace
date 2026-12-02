/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * What a viewer hides in the library's Series tab (#1195, `Plan Builder
 * Spec.md` PB29), as the canvas reads it. The ids are the tab's
 * (`planHideId`): the event kinds leave the rows they land on through the
 * seam that joins them in (#1541), and the Plan's own `rows`
 * leave the canvas here — a hand-built row and the rows under it by its key,
 * the one step of its id's path, and a `Plan.over` series' rows, its nested
 * series' with them, by the keys they carry — and so leave the levels the
 * toolbar's stepper counts (#1853). `data`'s series hide through
 * their pick, in the Reactive that lays them out, the frame keeping what the
 * tab switches of them under the pick's key. An event kind hidden there
 * is no part of what the canvas shows, so it is in none of its figures — the
 * footer's counts, the inspector's — and nothing says so (#1039): hiding it is
 * the viewer's own choice.
 *
 * @packageDocumentation
 */

import { StringType, equalFor, type ValueTypeOf } from "@elaraai/east";
import type { PlanLibrarySeriesType } from "@elaraai/e3-ui/internal";
import type { PlanRowId, PlanRowValue } from "../model.js";

/** The Series tab on the wire, decoded. */
export type PlanSeriesTabValue = ValueTypeOf<typeof PlanLibrarySeriesType>;

/** What hiding the Plan's own rows hides on its canvas. */
export interface PlanRowsHidden {
    /** The hand-built rows hidden, by key: each with the rows under it. */
    readonly rows: ReadonlySet<string>;
    /** The series whose rows are hidden, by key. */
    readonly series: ReadonlySet<string>;
}

/** No id hidden. */
export const NONE_HIDDEN: readonly string[] = [];

const stringEqual = equalFor(StringType);

/**
 * Whether a viewer hides an id of the Series tab: an event kind's, a resource
 * kind's or a measure's (`planHideId`), or one of the Plan's own rows.
 *
 * @param hidden - The ids the viewer hides
 * @param id - The id
 * @returns Whether it is hidden
 */
export function hides(hidden: readonly string[], id: string): boolean {
    return hidden.some((hiddenId) => stringEqual(hiddenId, id));
}

/**
 * The ids a viewer hides, as storage holds them: a list of ids, or anything
 * else a store held by mistake, which hides none.
 *
 * @param stored - What storage holds
 * @returns The ids hidden
 */
export function hiddenOf(stored: unknown): readonly string[] {
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : NONE_HIDDEN;
}

/**
 * What a viewer's hidden ids hide of the Plan's own rows.
 *
 * @param tab - The Series tab, which says what hiding each of the rows hides
 * @param hidden - The ids the viewer hides
 * @returns The rows hidden; `undefined` when the ids hide none of them
 */
export function rowsHiddenOf(tab: PlanSeriesTabValue, hidden: readonly string[]): PlanRowsHidden | undefined {
    const off = new Set(hidden);
    const rows = new Set<string>();
    const series = new Set<string>();
    for (const line of tab.rows) {
        if (!off.has(line.item.id)) continue;
        if (line.hides.type === "rows") rows.add(line.hides.value);
        else for (const key of line.hides.value) series.add(key);
    }
    return rows.size === 0 && series.size === 0 ? undefined : { rows, series };
}

/** Whether two sets hold the same keys. */
function sameKeys(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
    if (a.size !== b.size) return false;
    for (const key of a) if (!b.has(key)) return false;
    return true;
}

/**
 * Whether two readings of what a viewer hides of the Plan's own rows hide the same rows. The tab's ids give a new
 * reading whenever any of them is switched — an event kind's, a measure's — and one that hides the same rows is no
 * change to the canvas: it draws the rows it drew, and its levels are the ones it had (#1853).
 *
 * @param a - One reading; `undefined` for none hidden
 * @param b - The other
 * @returns Whether they hide the same rows
 */
export function sameRowsHidden(a: PlanRowsHidden | undefined, b: PlanRowsHidden | undefined): boolean {
    if (a === undefined || b === undefined) return a === b;
    return a === b || (sameKeys(a.rows, b.rows) && sameKeys(a.series, b.series));
}

/**
 * Whether a viewer hides a row of the canvas: a hand-built row's — its id's
 * series empty — by its key, else by its series' key.
 *
 * @param hidden - What the viewer hides of the Plan's own rows
 * @param id - The row's id
 * @returns Whether it is hidden
 */
export function hidesRow(hidden: PlanRowsHidden, id: PlanRowId): boolean {
    const at = id.value;
    if (at.series.length === 0) return at.path.length > 0 && hidden.rows.has(at.path[0]!);
    return hidden.series.has(at.series);
}

/** Each rows array's rows drawn, under what the viewer hid as they were last asked for. */
const drawnCache = new WeakMap<readonly PlanRowValue[], { readonly hidden: PlanRowsHidden; readonly drawn: readonly PlanRowValue[] }>();

/**
 * The rows the canvas draws of its rows: every one but those the viewer hides of the Plan's own
 * ({@link hidesRow}). Left out once per rows array and what is hidden — two readings that hide the same rows
 * ({@link sameRowsHidden}) are one — so the canvas and its controller, which counts the levels of the rows drawn, read
 * the one array.
 *
 * @param rows - The canvas's rows
 * @param hidden - What the viewer hides of the Plan's own rows; `undefined` for none
 * @returns The rows drawn: `rows` itself where nothing is hidden
 */
export function drawnRowsOf(rows: readonly PlanRowValue[], hidden: PlanRowsHidden | undefined): readonly PlanRowValue[] {
    if (hidden === undefined) return rows;
    const held = drawnCache.get(rows);
    // By what is hidden, never the reading's identity: the canvas and its controller may each hold a reading of their own.
    if (held !== undefined && sameRowsHidden(held.hidden, hidden)) return held.drawn;
    const drawn = rows.filter((row) => !hidesRow(hidden, row.id));
    drawnCache.set(rows, { hidden, drawn });
    return drawn;
}
