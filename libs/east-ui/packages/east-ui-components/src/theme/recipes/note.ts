/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Note recipe — a block of prose beside what it is about, by what it says:
 *
 *   - `narrative` — prose that explains, in the muted ink on no ground;
 *   - `callout` — a note not to miss, in the Banner's box: a 1px edge all
 *     round, radius md, on the band paper;
 *   - `quote` — someone's own words, in a well: a Markdown text's quotes too
 *     (`typography/markdown/`).
 *
 * `strong` steps its words up: a callout's to semibold, the others' to ink. An
 * author's accent is its whole edge and a 6% wash, as a Banner says its tone,
 * never a stripe down one side.
 *
 * @packageDocumentation
 */

import { defineRecipe } from "@chakra-ui/react";

export const noteRecipe = defineRecipe({
    className: "elara-note",
    base: {
        borderRadius: "md",
        paddingX: "{spacing.3}",
        paddingY: "{spacing.2}",
        fontSize: "{fontSizes.body.lg}",
        lineHeight: "{lineHeights.normal}",
    },
    variants: {
        kind: {
            narrative: { color: "fg.muted" },
            callout: { color: "fg", background: "bg.canvas", borderWidth: "1px", borderColor: "border.strong" },
            quote: { color: "fg.muted", background: "bg.subtle" },
        },
        emphasis: {
            subtle: {},
            strong: { color: "fg" },
        },
    },
    compoundVariants: [
        { kind: "callout", emphasis: "strong", css: { fontWeight: "semibold" } },
    ],
    defaultVariants: {
        kind: "narrative",
        emphasis: "subtle",
    },
});
