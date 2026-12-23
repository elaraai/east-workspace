/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Popover slot recipe. */

import { defineSlotRecipe } from "@chakra-ui/react";

export const popoverSlotRecipe = defineSlotRecipe({
    className: "elara-popover",
    slots: ["trigger", "positioner", "content", "arrow", "arrowTip", "header", "body", "footer", "title", "description", "closeTrigger"],
    base: {
        content: {
            background: "bg.surface",
            borderRadius: "{radii.md}",
            borderWidth: "1px",
            borderColor: "border.strong",
            padding: "14px 16px",
            /* Chakra's default recipe fixes width at --popover-size (320px);
             * the spec sizes to content within 240–360. */
            width: "fit-content",
            minWidth: "min(240px, calc(100vw - 16px))",
            /* Viewport clamp (#347): the 360px spec band yields to small
             * screens; tall content scrolls within Zag's available height. */
            maxWidth: "min(360px, calc(100vw - 16px))",
            fontSize: "{fontSizes.body}",
            lineHeight: "{lineHeights.normal}",
            color: "fg",
            /* The viewport clamp holds the content; its body scrolls. The
             * content itself never clips: the arrow is drawn inside it, over
             * its edge. */
            maxHeight: "min(var(--available-height, 60vh), 85vh)",
            display: "flex",
            flexDirection: "column",
            /* Read at its own height (`ownHeight`, #1701): the room around its
             * anchor no limit, its 85vh still its most — what the side it opens
             * on is chosen by. Set and cleared in one go, never drawn. */
            "&[data-own-height]": { "--available-height": "100vh" },
            /* Close without an exit animation so Zag Presence hides immediately without missing animationend. */
            _closed: { animation: "none" },
        },
        /* A square turned on its point: this side draws the arrow as wide and
         * as deep as the design system's. */
        arrow: {
            "--arrow-size": "9.9px",
            "--arrow-background": "colors.bg.surface",
            "--arrow-shadow-color": "colors.gray.300",
        },
        arrowTip: {
            borderColor: "border.strong",
        },
        title: {
            fontFamily: "mono",
            fontSize: "10px",
            fontWeight: "600",
            letterSpacing: "0.14em",
            lineHeight: "normal",
            textTransform: "uppercase",
            color: "fg.subtle",
            marginBottom: "8px",
        },
        description: {
            fontSize: "{fontSizes.body}",
            color: "fg.muted",
        },
        body: {
            padding: "0",
            fontSize: "{fontSizes.body}",
            flex: "1 1 auto",
            minHeight: "0",
            overflowY: "auto",
        },
    },
});
