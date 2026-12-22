/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan recipe's COLUMNS — the columns a host sets between a row's name and
 * its plot, and their titles in the ruler. Only a Plan drawn with columns
 * wears these slots: one with none draws its gutter cell alone.
 *
 * One part of the Plan slot recipe (`../plan.ts`), over semantic tokens.
 *
 * @packageDocumentation
 */

import type { SystemStyleObject } from "@chakra-ui/react";
import { timeHeaderText } from "../time/axis.js";

/** The slots this part styles. */
export const columnsSlots = ["columnsGutter", "columnsCells", "columnCell", "columnTitle"] as const;

/** A column's box: its width the renderer's, its words from the name's inset and ending 12 before the next. */
const COLUMN = {
    flex: "none",
    boxSizing: "border-box",
    display: "flex",
    alignItems: "center",
    minWidth: 0,
    paddingInlineEnd: "12px",
    overflow: "hidden",
    "&[data-align='end']": { justifyContent: "flex-end" },
} satisfies SystemStyleObject;

/** Their base styles. */
export const columnsBase = {
    // The gutter's track, holding the name's cell and the columns after it: the gutter's one right rule stands after
    // the last column, so the name's cell draws none.
    columnsGutter: {
        display: "grid",
        minWidth: 0,
        overflow: "hidden",
        borderRightWidth: "1px",
        borderRightColor: "border.subtle",
        "& > :first-of-type": { borderRightWidth: 0 },
    },
    // The columns of one row, or their titles: as tall as the row's own marks, which an expanded row holds at its top.
    columnsCells: {
        display: "flex",
        alignItems: "stretch",
        minWidth: 0,
    },
    // One cell, in the gutter's voice: what it holds is the host's.
    columnCell: {
        ...COLUMN,
        fontFamily: "mono",
        fontSize: "11px",
        fontWeight: "medium",
        color: "fg.default",
        fontVariantNumeric: "tabular-nums",
        whiteSpace: "nowrap",
    },
    // Its title in the ruler, in the caption's style.
    columnTitle: { ...COLUMN, ...timeHeaderText },
} satisfies Record<(typeof columnsSlots)[number], SystemStyleObject>;
