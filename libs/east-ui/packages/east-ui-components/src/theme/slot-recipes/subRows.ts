/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What an open row's sub rows are drawn with, one set for every builder that
 * opens one (#2092): the tree in the strong rule under the row's caret — a
 * stem from it down through every sub row, the last one's stopping at its
 * middle, and an elbow into each — and the well they stand on, a step off the
 * paper in both themes. The Sheet's lines and the Allocation's resources
 * spread them in their own slots, each at its own caret.
 *
 * @packageDocumentation
 */

import type { SystemStyleObject } from "@chakra-ui/react";

/** The tree's line: 1px in the strong rule, taking no pointer. */
const DOWN = { position: "absolute", borderLeftWidth: "1px", borderLeftStyle: "solid", borderLeftColor: "border.strong", pointerEvents: "none" } as const satisfies SystemStyleObject;
const ACROSS = { position: "absolute", borderTopWidth: "1px", borderTopStyle: "solid", borderTopColor: "border.strong", pointerEvents: "none" } as const satisfies SystemStyleObject;

/**
 * The stem's start on an open row: just under its caret, down to the row's foot and the rule under it.
 *
 * @param left - Where the stem stands: under the caret's middle
 * @returns The styles of an element in the row
 */
export const subRowStem = (left: string) => ({ ...DOWN, left, top: "calc(50% + 7px)", bottom: "-1px" }) as const satisfies SystemStyleObject;

/**
 * A sub row's part of the tree: the stem through it, and its elbow. The last one's stem stops at its middle ({@link SUB_ROW_LAST}).
 *
 * @param left - Where the stem stands
 * @param reach - How far the elbow runs from it
 * @returns The styles of the element the sub row's name is in, which is positioned
 */
export const subRowBranch = (left: string, reach: string) => ({
    "&::before": { content: '""', ...DOWN, left, top: "0", bottom: "-1px" },
    "&::after": { content: '""', ...ACROSS, left, width: reach, top: "50%" },
}) as const satisfies SystemStyleObject;

/** The last sub row's part of the tree, under the recipe's own selector of it: the stem stops at its elbow. */
export const SUB_ROW_LAST = { "&::before": { bottom: "50%" } } as const satisfies SystemStyleObject;

/** The well sub rows stand on: `bg.panel`, and a step up from the surface in the dark, where the panel IS the surface. */
export const SUB_ROW_WELL = { base: "bg.panel", _dark: "bg.muted" } as const;
/** The well under the pointer: a step darker, no lift. */
export const SUB_ROW_WELL_HOVER = { base: "bg.muted", _dark: "bg.emphasized" } as const;
