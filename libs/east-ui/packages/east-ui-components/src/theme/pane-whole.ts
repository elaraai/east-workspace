/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a part lays out across a pane taken to its frame's whole body (`BuilderFrame`'s `data-pane-whole`, a hand test,
 * 8 Dec 2026): what a pane at its own width holds one field under another, a pane taken whole holds on a grid — as many
 * fields to a row as its width takes, each at least as wide as a pinned pane's form. One grid, which the form's fields,
 * a section's, a case's block's and a Record's facts all lie on: the same width and the same gaps give the same
 * columns, so a section's fields stand under the fields before it.
 *
 * @packageDocumentation
 */

import type { SystemStyleObject } from "@chakra-ui/react";

/** A part inside a pane taken to its frame's whole body: the selector its slot's rule is keyed on. */
export const IN_WHOLE_PANE = "[data-pane-whole] &";

/**
 * Fields across a pane taken whole: as many to a row as its width holds, each at least 280 wide — a pinned pane's form,
 * so a field lies as it does there — 32 apart across and 16 down, the form's rhythm, each at the top of its row.
 */
export const WHOLE_PANE_GRID = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 280px), 1fr))",
    columnGap: "{spacing.8}",
    rowGap: "{spacing.4}",
    alignItems: "start",
} as const satisfies SystemStyleObject;
