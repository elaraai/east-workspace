/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The tag that says which source a row came from (east-workspace#2079): the design system's Tag, a named fact read
 * only — 20 tall, `--paper-3` in a 1px `--rule`, `--ink-3` in mono 500, its fill the paper on a selected row. One part
 * for every builder, in the three sizes their rows and items have room for:
 *
 * - `row` — a Sheet's and a Record's row: 20 tall, padded 0 8;
 * - `item` — an event, a duty, a state, a rack, a bar: the chip rail's compact step, 15 tall, padded 0 4;
 * - `bare` — a booking's second line, 11 tall: the words on their fill, no edge.
 *
 * What it names comes second to the row's own words. It takes the room they leave, up to half their line, and gives
 * way before they do: down to the least that still says something, a name of three letters whole, `ERP`, or the first
 * two of a longer one and an ellipsis — 36px in a `row`, whose letters are 6px in 18 of padding and edge, and 28 in the
 * smaller sizes. The words beside it shrink too, in proportion to a share this one's dwarfs, so what they lose while it
 * has room to give is less than a pixel's smallest step, and never an ellipsis. A tag that is an icon is as wide as the
 * icon.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";

/** The design system's Tag as a row wears it: its edge, its fill and its face, on one line ending in an ellipsis. */
export const factTag = {
    minWidth: "0", height: "20px", boxSizing: "border-box", paddingInline: "8px",
    borderWidth: "1px", borderStyle: "solid", borderColor: "border.subtle", borderRadius: "sm", background: "bg.subtle",
    fontFamily: "mono", fontSize: "label.sm", fontWeight: 500, lineHeight: "18px", color: "fg.muted",
    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
    "[data-selected] &": { background: "bg.surface" },
} as const;

export const sourceTagSlotRecipe = defineSlotRecipe({
    className: "elara-source-tag",
    slots: ["root"],
    base: {
        root: {
            ...factTag, display: "block", flex: "0 100000 auto", minWidth: "28px", maxWidth: "50%", textAlign: "start", letterSpacing: "normal", textTransform: "none",
            "&[data-icon]": { display: "inline-flex", flex: "none", minWidth: "0", maxWidth: "none", alignItems: "center" },
        },
    },
    variants: {
        size: {
            row: { root: { minWidth: "36px", "& > svg": { height: "11px" } } },
            item: { root: { height: "15px", lineHeight: "13px", paddingInline: "4px", fontSize: "label.xs", "& > svg": { height: "9px" } } },
            bare: { root: { height: "11px", lineHeight: "11px", paddingInline: "3px", borderWidth: "0", fontSize: "label.xs", "& > svg": { height: "8px" } } },
        },
    },
    defaultVariants: { size: "row" },
});
