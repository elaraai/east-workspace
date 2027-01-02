/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the colour Colour by gives an item sets on the elements that draw it:
 * the marks the `itemColor` recipe, and the fragments a builder's own recipe
 * spreads, style an item by (`theme/item-color.ts`). e3-ui-components works it
 * out for each item (`shared/color/look.ts`); every part that draws an item
 * takes it as it is — a builder's own, and the shared library card.
 *
 * @packageDocumentation
 */

import type { CSSProperties } from "react";

/**
 * What an item's element is marked by, spread on it as it is.
 *
 * @property data-item-color - A value's fill, a number's step, its state's own fill kept (`held`), or no value (`unset`)
 * @property data-item-line - Its line's colour: the colour itself (`own`), or `brandPressed` over a strip of paper (`brand`)
 * @property data-item-others - It is one of Others, the values that share one grey: the legend names them while one is drawn
 * @property style - Its colours, as the custom properties the styles read
 */
export interface ItemColorProps {
    readonly "data-item-color": "value" | "step" | "held" | "unset";
    readonly "data-item-line"?: "own" | "brand" | undefined;
    readonly "data-item-others"?: "" | undefined;
    readonly style: CSSProperties;
}

/**
 * What the 9px swatch before an item's name is marked by, in the `itemColor`
 * recipe's `swatch`.
 *
 * @property data-item-swatch - What a page finds it by
 * @property data-step - It shows a number's step, and is edged as the legend's is
 * @property aria-hidden - The item's tooltip says its colour in words
 */
export interface ItemSwatchProps {
    readonly "data-item-swatch": "";
    readonly "data-step"?: "" | undefined;
    readonly "aria-hidden": "true";
}
