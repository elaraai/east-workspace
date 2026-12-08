/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Pane foot slot recipe — the foot under a list in a builder's pane: a band
 * under the list's rule, padded 10 14, its items on one line 16 apart — what
 * the list leaves out, `2 hidden by filter · SHOW ALL`, its note in the mono
 * meta voice and its action in the caps link voice — and any action of its
 * host's at its end (the Library's add). One part for a Library's foot, a
 * paged palette's, the Schematic's Index's notes and the Record's Columns
 * pane's (east-workspace#1844, A6-9), drawn by `PaneFoot`: never a copy of it
 * in a host's recipe.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";

export const paneFootSlotRecipe = defineSlotRecipe({
    className: "elara-pane-foot",
    slots: ["root", "note", "action"],
    base: {
        /* The band under the list's rule: its items on one line. */
        root: {
            display: "flex",
            alignItems: "center",
            gap: "{spacing.4}",
            paddingX: "14px",
            paddingY: "10px",
            borderTopWidth: "1px",
            borderTopColor: "border.subtle",
        },
        /* What the list leaves out, in the mono meta voice. */
        note: {
            /* A query builder's phone tabs say so in their checklist. */
            "[data-library-phone] &": { display: "none" },
            fontFamily: "mono",
            fontSize: "10px",
            color: "fg.subtle",
        },
        /* What brings it back — Show all — in the caps link voice, in the note's line. */
        action: {
            fontFamily: "mono",
            fontSize: "10px",
            fontWeight: "600",
            letterSpacing: "0.14em",
            lineHeight: "normal",
            textTransform: "uppercase",
            color: "brand.solid",
            cursor: "pointer",
            background: "transparent",
            border: "none",
            padding: "0",
            _hover: { color: "brand.fg" },
        },
    },
});
