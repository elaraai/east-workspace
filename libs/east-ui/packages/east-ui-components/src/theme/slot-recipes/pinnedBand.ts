/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Pinned band slot recipe — a head's band that pins (`PinnedBand`, the designer's Details steps card, 8 Dec 2026), and
 * the compact bar a head of a host's own pins in its place (`PinnedBar`): 36 tall, padded 0 16, its parts 8 apart and
 * centred on it — the compact bar's height, so what stands in it stands in one place pinned or not. Pinned
 * (`data-pinned`), the band stands at its scroll body's top over what scrolls under it, on the paper, a rule under it
 * drawn as a shadow, so its height never moves — on the theme's `sticky` layer, over whatever layers a part of what
 * scrolls under it has of its own (a hand test, 11 Dec 2026: a trace's steps stood over it), and under nothing outside
 * its body, which is a stacking context (`dock`'s body). Its words — its lead, and after it while pinned its title (DM Sans
 * 15/700, the design system's h5) — share the room its marks and its controls leave: each whole where both fit, and
 * where they do not an even share each, one that needs less than its share leaving the rest to the other, each cut at a
 * whole word. A head's bar is the same line on the same paper, drawn over its anchor — a mark of no height after the
 * head, which stands at the body's top while it is pinned — its lead the head's eyebrow in the field label's type. The
 * mark where a band's place ends, or a head's, has no height.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";

/** A pinned band's height: the compact bar's, the band the same at rest. */
export const PINNED_BAND_HEIGHT = "36px";

/**
 * What a pinned band covers of its scroll body's top — its height and the rule under it: the body's scroll padding
 * (`dock`'s body), so what comes into view stops clear of it.
 */
export const PINNED_BAND_COVER = "37px";

/**
 * A pinned band's layer in its scroll body, a bar's anchor's too: the theme's `sticky`, over every layer a part of what
 * scrolls under it has of its own — a control's, a trace's, a table's held header's.
 */
const PINNED_LAYER = "sticky";

// `satisfies`, not an annotation, as `inspector.ts`' parts are: spread into the slots, a `SystemStyleObject`-typed value
// would carry that whole type into each slot's inferred type.

/** The compact bar's line, a band's at rest too: its height, its padding, and its parts' gaps and centring. */
const LINE = {
    display: "flex",
    alignItems: "center",
    gap: "{spacing.2}",
    minWidth: 0,
    boxSizing: "border-box",
    height: PINNED_BAND_HEIGHT,
    paddingX: "{spacing.4}",
} as const satisfies SystemStyleObject;

/** The compact bar's look: on the paper, the rule under it drawn as a shadow, so its height never moves. */
const PINNED = {
    background: "bg.surface",
    boxShadow: "0 1px 0 0 {colors.border.subtle}",
} as const satisfies SystemStyleObject;

export const pinnedBandSlotRecipe = defineSlotRecipe({
    className: "elara-pinned-band",
    slots: ["band", "words", "end", "anchor", "bar", "lead", "title"],
    base: {
        band: {
            ...LINE,
            flexShrink: 0,
            "&[data-pinned]": {
                position: "sticky",
                top: "0",
                zIndex: PINNED_LAYER,
                ...PINNED,
                /* Its own controls need no clearance of its own cover: the keyboard Tabbed onto one of them scrolls the body
                 * nowhere, where the body's scroll padding would have taken it to the top. */
                "& *": { scrollMarginTop: `-${PINNED_BAND_COVER}` },
            },
        },
        /* A band's words, or a bar's — its lead, then its title — in the room the rest of the line leaves them: a column
         * each, no wider than its words, the room shared evenly and a column that needs less than its share leaving the
         * rest to the other. So a short title beside a long lead — `Duty · Inbound · Early`, `A. Alder` — shows both whole
         * where both fit, and where they do not the long one alone is cut, at a whole word. */
        words: {
            display: "grid",
            gridAutoFlow: "column",
            gridAutoColumns: "minmax(0, auto)",
            justifyContent: "start",
            alignItems: "center",
            columnGap: "{spacing.2}",
            flex: "0 1 auto",
            minWidth: 0,
        },
        /* Where a band's place ends, or a head's: what tells whether it has scrolled wholly out. */
        end: { flex: "none", height: "0" },
        /* Where a head's bar stands: no height, right after the head's end; while pinned, at the body's top. */
        anchor: { flex: "none", height: "0", "&[data-pinned]": { position: "sticky", top: "0", zIndex: PINNED_LAYER } },
        /* A head's bar, drawn over its anchor across the body, over what scrolls under it: no room of its own. */
        bar: { ...LINE, position: "absolute", top: "0", insetInline: "0", ...PINNED },
        /* A bar's lead: the head's eyebrow in the field label's type — mono 11/600. */
        lead: { textStyle: "caption.eyebrow", minWidth: 0 },
        /* What a band or a bar shows after its lead while pinned: the head's title, on one line, cut at a whole word. */
        title: { textStyle: "h5", minWidth: 0 },
    },
});
