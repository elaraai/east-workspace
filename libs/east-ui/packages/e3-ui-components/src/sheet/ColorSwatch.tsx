/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The swatch a row shows its colour by (east-workspace#2172): the legend's own,
 * 8px before the words or the number it stands beside — in a cell, beside a
 * row's number, and before a checkbox. Before a number drawn at its cell's end
 * it goes there with it.
 *
 * @packageDocumentation
 */

import type { ItemSwatchProps } from "@elaraai/east-ui-components/internal";
import { useSlotClass, useSlotStyles, type SlotStyle } from "@elaraai/east-ui-components/internal";

/** Props of {@link ColorSwatch}. */
export interface ColorSwatchProps {
    /** What marks it, its look's; `undefined` where the row's colour draws none. */
    readonly swatch: ItemSwatchProps | undefined;
    /** Its place before what it stands beside: the recipe's `colorSwatch`. */
    readonly place: SlotStyle | undefined;
}

/**
 * A row's swatch, before the words or the number it stands beside.
 *
 * @param props - {@link ColorSwatchProps}
 * @returns The swatch; nothing where the colour draws none
 */
export function ColorSwatch({ swatch, place }: ColorSwatchProps) {
    const classOf = useSlotClass(), worn = useSlotStyles("itemColor");
    return swatch === undefined ? null : <span className={classOf(worn.swatch, place)} {...swatch} />;
}
