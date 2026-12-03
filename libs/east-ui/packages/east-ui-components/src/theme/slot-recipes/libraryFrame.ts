/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Library frame slot recipe (east-workspace#1891) — what a library that shows
 * what a card opens in its own frame draws of its own, the page library's and
 * the query library's alike: the frame, in which the library waits out of
 * sight under what it shows; the lead of its toolbar's row — Back to library's
 * arrow and the rule after it; a page's place in the frame; and the words an
 * anchored confirmation asks in.
 *
 * Everything else is another recipe's: each frame the `builderFrame`'s, its
 * toolbar the shared `toolbar`'s, Back to library the `button`'s outline,
 * View · Edit the `seg` strip and its count, More the `chip`'s and the
 * `iconButton`'s, a confirmation's popover the `sliceEdit`'s — its head what
 * cannot be undone — and the notice the `banner`'s band.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";

export const libraryFrameSlotRecipe = defineSlotRecipe({
    className: "elara-library-frame",
    slots: ["root", "library", "shown", "page", "backIcon", "backPhone", "rule", "confirm", "confirmTitle", "confirmBody"],
    base: {
        /* The frame fills its host and draws no border of its own. */
        root: {
            position: "relative",
            display: "flex",
            flexDirection: "column",
            width: "100%",
            height: "100%",
            minWidth: "0",
            minHeight: "0",
        },
        /* The library. While the frame shows something else it waits, laid
         * out at the frame's size under it and out of sight — never taken out
         * of layout, so its rail, its scroll and the windows it read come back
         * as they were left. */
        library: {
            flex: "1",
            display: "flex",
            flexDirection: "column",
            minWidth: "0",
            minHeight: "0",
            "&[data-waiting]": {
                position: "absolute",
                inset: "0",
                visibility: "hidden",
                pointerEvents: "none",
            },
        },
        /* What the frame shows in the library's place: a frame of its own. */
        shown: {
            flex: "1",
            display: "flex",
            flexDirection: "column",
            minWidth: "0",
            minHeight: "0",
        },
        /* A page in the frame's main: it scrolls there, inset as the publish
         * preview insets the page it shows; on a phone, the frame's margins. */
        page: {
            display: "flex",
            flexDirection: "column",
            height: "100%",
            minWidth: "0",
            overflowY: "auto",
            paddingX: "28px",
            paddingY: "{spacing.6}",
            "[data-builder-frame][data-phone] &": { paddingX: "{spacing.4}", paddingY: "{spacing.4}" },
        },
        /* Back to library's arrow: Font Awesome's, 10px, its own width. */
        backIcon: { "--fa-width": "auto", fontSize: "10px" },
        /* Back to library in a phone's frame: its arrow alone, 16px, in a 44px
         * target on the row's middle, named by its words. */
        backPhone: {
            alignSelf: "center",
            flex: "none",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            height: "44px",
            minWidth: "44px",
            paddingX: "10px",
            boxSizing: "border-box",
            borderRadius: "md",
            background: "transparent",
            color: "fg.muted",
            cursor: "pointer",
            "& svg": { fontSize: "16px" },
            _hover: { background: "bg.subtle", color: "fg" },
            _focusVisible: { outline: "none", boxShadow: "focus" },
        },
        /* The rule after Back to library: 1 × 18, as the canvas's own toolbar rules its items. */
        rule: {
            flexShrink: "0",
            width: "1px",
            height: "18px",
            background: "border.strong",
        },
        /* An anchored confirmation's words, in its popover's body: what
         * cannot be undone, what is asked, and what goes with it. */
        confirm: {
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.1.5}",
            minWidth: "0",
        },
        confirmTitle: {
            fontSize: "{fontSizes.body}",
            fontWeight: "600",
            lineHeight: "1.3",
            color: "fg",
            overflowWrap: "anywhere",
        },
        confirmBody: {
            fontSize: "{fontSizes.body.sm}",
            lineHeight: "1.5",
            color: "fg.muted",
            margin: "0",
        },
    },
});
