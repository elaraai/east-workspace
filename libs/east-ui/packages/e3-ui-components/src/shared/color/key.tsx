/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A colouring's key: what leads the control in an icon's place, and ends its
 * row in the menu. Up to three of a category's colours, never Others; a
 * range's five steps; and, with nothing on, three grey swatches.
 *
 * @packageDocumentation
 */

import type { CSSProperties } from "react";
import { Box, useChakraContext } from "@chakra-ui/react";
import { resolveColor, useSlotClass, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { shownColors, startingColors } from "./category.js";
import { paintCss, type Paint } from "./colors.js";
import type { JoinedColoring } from "./join.js";
import { stepPaints } from "./range.js";
import type { ColorScale } from "./scale.js";

/** How many of a category's colours its key shows. */
const KEY_COLORS = 3;
/** The swatches of a key with nothing on. */
const OFF: readonly undefined[] = Array.from({ length: KEY_COLORS });

/**
 * The colours a category's key shows: the first of its values' that are on,
 * or, for one that is not read, those it would start with.
 *
 * @param coloring - The colouring
 * @param scale - What it is drawn by, for the one that is on
 * @returns The colours' tokens, or a range's five paints
 */
function keyColors(coloring: JoinedColoring, scale: ColorScale): readonly (string | Paint)[] {
    if (coloring.by.type === "range") return stepPaints(coloring.by);
    if (scale?.type !== "category") return startingColors(coloring.by, KEY_COLORS);
    return shownColors(scale, KEY_COLORS);
}

/**
 * How many colours a key shows: what moves its width, in a row that folds by it.
 *
 * @param coloring - The colouring, `undefined` for none on
 * @param scale - What it is drawn by, where that is known
 * @returns How many
 */
export const keySize = (coloring: JoinedColoring | undefined, scale: ColorScale): number => (coloring === undefined ? KEY_COLORS : keyColors(coloring, scale).length);

/**
 * The key (see the module docs).
 *
 * @param props - The colouring, `undefined` for none on, and what it is drawn by where that is known
 * @returns The key, which says nothing to a screen reader: the control and the row are named in words
 */
export function ColorKey({ coloring, scale }: { readonly coloring: JoinedColoring | undefined; readonly scale: ColorScale }) {
    const styles = useSlotStyles("colorBy"), slot = useSlotClass();
    const system = useChakraContext();
    const resolve = (token: string) => resolveColor(system, token);
    const colors = coloring === undefined ? OFF : keyColors(coloring, scale);
    return (
        <Box as="span" css={styles.key} aria-hidden="true" data-color-key="" data-off={coloring === undefined ? "" : undefined}
            data-steps={coloring?.by.type === "range" ? "" : undefined}>
            {colors.map((color, i) => (
                <span key={i} className={slot(styles.keyColor)}
                    style={color === undefined ? undefined : { "--key-color": typeof color === "string" ? resolve(color) : paintCss(color, resolve) } as CSSProperties} />
            ))}
        </Box>
    );
}
