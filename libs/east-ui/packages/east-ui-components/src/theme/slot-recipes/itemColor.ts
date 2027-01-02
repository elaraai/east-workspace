/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Item colour slot recipe — a builder's item while Colour by is on, laid over
 * the builder's own styles for it: what each part of a builder is drawn as,
 * which is all a builder says of its colours (`item-color.ts` names what is set
 * on an item, and by whom).
 *
 *   - swatch: the legend's own, 9px at radius 2, before an item's name; a
 *     number's step (`data-step`) edged 1px in `border.strong`, as the
 *     legend's is, so the palest shows. Its distance from the name is its
 *     builder's.
 *   - card: an item that holds words — an event, a booking, a chip, a card, a
 *     state's head. A value fills it at 12% in its own paper; a number with
 *     its step.
 *   - tile: an item its builder fills with a colour of the app's without one —
 *     a Roster's tile and month mark. A value fills it at 48%, a number with
 *     its step.
 *   - cell: a number's cell. A value fills it at 32%, a number with its step.
 *   - dim: an item that takes its colour some other way — a row, by its
 *     swatch or its cell — and is dimmed with the others.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";
import { ITEM_DIM, ITEM_LIGHT_FILL, ITEM_SHARE, ITEM_STEP_FILL, itemStrongFill } from "../item-color.js";

export const itemColorSlotRecipe = defineSlotRecipe({
    className: "elara-item-color",
    slots: ["swatch", "card", "tile", "cell", "dim"],
    base: {
        swatch: {
            display: "block",
            flex: "none",
            boxSizing: "border-box",
            width: "9px",
            height: "9px",
            borderRadius: "2px",
            background: "var(--item-hue)",
            printColorAdjust: "exact",
            pointerEvents: "none",
            "&[data-step]": { background: "var(--item-fill)", boxShadow: "inset 0 0 0 1px {colors.border.strong}" },
        },
        card: { ...ITEM_LIGHT_FILL, ...ITEM_STEP_FILL, ...ITEM_DIM },
        tile: { ...itemStrongFill(ITEM_SHARE.strong), ...ITEM_STEP_FILL, ...ITEM_DIM },
        cell: { ...itemStrongFill(ITEM_SHARE.cell), ...ITEM_STEP_FILL },
        dim: ITEM_DIM,
    },
});
