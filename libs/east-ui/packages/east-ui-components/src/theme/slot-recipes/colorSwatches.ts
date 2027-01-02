/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour swatches slot recipe — a strip of colours to choose one of, each a
 * 24px button at radius 6 in a 1px `border.strong`, holding its colour at 12px,
 * 4px apart; the one that is on edged `brand.solid` on `brandTint`. A Studio
 * series' colours (#1873) and the colours Colour by offers for a value.
 *
 *   - `round`: each colour a dot, beside choices said in words (`Auto`), in
 *     the label voice: a Studio series'.
 *   - `square`: each the legend's swatch at radius 2, in a button 24px wide as
 *     it is tall: Colour by's. In a phone's view each is a 44px target.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { coarseHitArea } from "../../style/hit-area.js";
import { centredLine } from "../one-line-box.js";

export const colorSwatchesSlotRecipe = defineSlotRecipe({
    className: "elara-color-swatches",
    slots: ["root", "swatch", "color"],
    base: {
        root: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "{spacing.1}" },
        swatch: {
            ...coarseHitArea({ position: true, size: 32 }),
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "{spacing.1}",
            minWidth: "{spacing.6}",
            height: "{spacing.6}",
            paddingInline: "6px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: "border.strong",
            borderRadius: "{radii.md}",
            background: "bg.surface",
            color: "fg.subtle",
            fontFamily: "mono",
            fontSize: "{fontSizes.label.sm}",
            fontWeight: "{fontWeights.semibold}",
            letterSpacing: "0.08em",
            lineHeight: centredLine(22, 12),
            textTransform: "uppercase",
            cursor: "pointer",
            _hover: { background: "bg.canvas", color: "fg" },
            '&[data-state="on"]': { borderColor: "brand.solid", background: "brandTint", color: "brand.fg" },
            _focusVisible: { outline: "none", boxShadow: "focus" },
        },
        color: { width: "12px", height: "12px", flex: "none", background: "var(--swatch-color)" },
    },
    variants: {
        shape: {
            round: { color: { borderRadius: "{radii.full}" } },
            square: {
                swatch: { flex: "none", width: "{spacing.6}", paddingInline: "0", "[data-frame-view] &": { width: "44px", height: "44px" } },
                color: { borderRadius: "2px" },
            },
        },
    },
    defaultVariants: { shape: "round" },
});
