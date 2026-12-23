/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A search's matches as one list, where they stand in several runs — a
 * builder's sources, a scope's values, a composite record's outside sources
 * and its own (#1398, #2063): how many there are, and which run holds the
 * list's row `k`. Search Records, the Plan's key search and a dataset's
 * preview list theirs by it.
 *
 * Pure: no React, no DOM, and no East value.
 *
 * @packageDocumentation
 */

import type { DatasetKeyMatchRange } from "@elaraai/east-ui-components";

/** A stretch of a list's rows, read from one run. */
export interface Stretch<R> {
    /** The run. */
    readonly run: R;
    /** The first of the run's matches it reads. */
    readonly offset: number;
    /** How many. */
    readonly n: number;
    /** The list's row it starts at. */
    readonly at: number;
}

/**
 * The stretches a list's rows `[row, row + limit)` are read in, its matches one
 * run after another.
 *
 * @param runs - The runs, in the list's order, each with how many matches it holds
 * @param row - The list's first row
 * @param limit - How many rows it reads
 * @returns Each stretch, in the list's order
 */
export function stretchesAt<R extends { readonly count: number }>(runs: readonly R[], row: number, limit: number): Stretch<R>[] {
    const out: Stretch<R>[] = [];
    let base = 0;
    for (const run of runs) {
        const from = Math.max(row, base), to = Math.min(row + limit, base + run.count);
        if (from < to) out.push({ run, offset: from - base, n: to - from, at: from });
        base += run.count;
    }
    return out;
}

/**
 * What a find answers the box: whether its runs hold a match, and how many —
 * the list's rows, from its first.
 *
 * @param runs - The find's runs, in the list's order, each with how many matches it holds
 * @returns The box's match range
 */
export function foundRange(runs: readonly { readonly count: number }[]): DatasetKeyMatchRange {
    const count = runs.reduce((sum, run) => sum + run.count, 0);
    return { found: count > 0, row: 0, count };
}
