/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Words-line slot recipe — one line of words, cut at a whole word (`WordsLine`): its box clips the line at its own edge,
 * the line keeping its whole width, so the box is as wide as all its words wherever its host lets it hug them; where the
 * renderer has cut it (`data-cut`), the line is clipped at the end of the last whole word shown (`--words-cut`, the
 * renderer's geometry) and the ellipsis stands right after it, in the line's own type. Neither the clip nor the ellipsis
 * takes room: what the line shows never changes the box's width.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";

export const wordsLineSlotRecipe = defineSlotRecipe({
    className: "elara-words-line",
    slots: ["root", "words"],
    base: {
        root: {
            position: "relative",
            display: "block",
            minWidth: 0,
            overflow: "hidden",
            whiteSpace: "nowrap",
            "&[data-cut]::after": { content: '"…"', position: "absolute", top: "0", insetInlineStart: "var(--words-cut)" },
        },
        /* The line, whole: its width every word's, wherever its box ends. */
        words: {
            display: "inline-block",
            verticalAlign: "top",
            "[data-cut] > &": { clipPath: "inset(0 calc(100% - var(--words-cut)) 0 0)" },
        },
    },
});
