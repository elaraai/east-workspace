/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where a cell of a run is drawn (#1868), as its element carries it — a
 * page's cell and the canvas's tile alike: the variables the `snapGrid`
 * recipe's `runCell` and `runTile` place it by, and the attributes that say
 * what it is in its run. A cell of a row drawn alone carries none of them.
 *
 * @packageDocumentation
 */

import type { CSSProperties } from "react";
import { SNAP_GRID_COLUMNS, type SnapGridPlace } from "./model.js";

/**
 * The variables a cell of a run is placed by: its first column and the
 * columns it is drawn across, its first line and the lines it is drawn down.
 *
 * @param place - Where the layout draws it
 * @returns Its inline variables
 */
export function runPlace(place: SnapGridPlace): CSSProperties {
    return {
        "--snap-grid-column": String(place.column),
        "--snap-grid-columns": String(place.columns),
        "--snap-grid-line": String(place.line),
        "--snap-grid-lines": String(place.lines),
    } as CSSProperties;
}

/**
 * The attributes that mark a cell of a run: its first line
 * (`data-snap-grid-line`), whether it is its row's first
 * (`data-snap-grid-first`), and whether it reaches rows after its own
 * (`data-snap-grid-reach`).
 *
 * @param place - Where the layout draws it
 * @returns Its attributes
 */
export function runMarks(place: SnapGridPlace): Record<string, string | number> {
    return {
        "data-snap-grid-line": place.line,
        ...(place.first ? { "data-snap-grid-first": "" } : {}),
        ...(place.reaches ? { "data-snap-grid-reach": "" } : {}),
    };
}

/**
 * How many grid lines cells of these spans occupy on a 12-column row, matching
 * CSS Grid's auto-placement wrap.
 *
 * @param spans - Each cell's column span, in row order
 * @returns The line count (0 for an empty row)
 */
export function wrappedLines(spans: readonly number[]): number {
    let lines = 0;
    let col = 0;
    for (const span of spans) {
        if (lines === 0 || col + span > SNAP_GRID_COLUMNS) {
            lines += 1;
            col = span;
        } else {
            col += span;
        }
    }
    return lines;
}

/**
 * The index of the first cell on the last wrapped line of a 12-column row
 * (`0` for an empty or single-line row), matching {@link wrappedLines}.
 *
 * @param spans - Each cell's column span, in row order
 * @returns The first cell index on the last line
 */
export function wrappedLastLineStart(spans: readonly number[]): number {
    let start = 0;
    let col = 0;
    for (let i = 0; i < spans.length; i++) {
        const span = spans[i]!;
        if (i === 0 || col + span > SNAP_GRID_COLUMNS) {
            start = i;
            col = span;
        } else {
            col += span;
        }
    }
    return start;
}
