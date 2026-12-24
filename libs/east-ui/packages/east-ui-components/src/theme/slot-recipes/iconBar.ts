/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Icon bar slot recipe — what can be done with the one thing selected on a
 * canvas or a timeline, on the thing itself: 22px icon buttons, 4 apart, 8px
 * over its top edge at its end (the Studio's tile, #1672; the Allocation's
 * card, #2092). Where there is no room over it (`data-below`), 8 under its
 * bottom edge. What it stands on is positioned; the bar stands over what is
 * beside it. A button that destroys (`data-danger`) turns to the danger ink
 * under the pointer alone.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";

export const iconBarSlotRecipe = defineSlotRecipe({
    className: "elara-icon-bar",
    slots: ["root", "action"],
    base: {
        root: {
            position: "absolute",
            bottom: "calc(100% + 8px)",
            right: "-4px",
            zIndex: 3,
            display: "flex",
            gap: "{spacing.1}",
            "&[data-below]": { bottom: "auto", top: "calc(100% + 8px)" },
        },
        action: {
            width: "22px",
            height: "22px",
            display: "grid",
            placeItems: "center",
            padding: "0",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "border.strong",
            borderRadius: "sm",
            bg: "bg.surface",
            color: "fg.muted",
            // An even mark in the even 20px inside its edge.
            fontSize: "10px",
            cursor: "pointer",
            _hover: { bg: "bg.subtle", color: "fg" },
            "&[data-danger]": { _hover: { color: "fg.danger" } },
        },
    },
});
