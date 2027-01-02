/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a folded panel lists on its rail (#2094): the bookings, or the
 * resources, of its that share the selection's allocation, a row each of three
 * lines — its code, its amount, when — between the rail's hairlines. A press
 * opens the panel with that thing in view; the selection stays. While Colour by
 * is on, a booking's has its swatch before its code, and no fill.
 *
 * @packageDocumentation
 */

import { Box, chakra } from "@chakra-ui/react";
import { useSlotStyles } from "@elaraai/east-ui-components/internal";
import type { AllocationStyles } from "./model.js";
import { colorTitle, type RailBox } from "./panels-board.js";

/** Props of {@link RailBoxes}. */
export interface RailBoxesProps {
    readonly styles: AllocationStyles;
    readonly boxes: readonly RailBox[];
    /** Opens the panel with a thing of its in view. */
    readonly onBox: (key: string) => void;
}

/** The boxes, in their order. */
export function RailBoxes({ styles, boxes, onBox }: RailBoxesProps) {
    const worn = useSlotStyles("itemColor");
    return <Box css={styles.railBoxes} data-allocation-rail-boxes="">
        {boxes.map(({ key, code, amount, unit, when, look, linked, selected, says, color }) => <chakra.button key={key} type="button" css={color === undefined ? styles.railBox : [styles.railBox, worn.dim]} {...color?.props}
            data-allocation-rail-box={key} data-look={look} data-linked={linked} data-selected={selected ? "" : undefined} title={colorTitle(says, color)} aria-label={says} onClick={event => { event.stopPropagation(); onBox(key); }}>
            <Box as="span" css={styles.railBoxCode}>{color?.swatch !== undefined && <Box as="span" css={worn.swatch} {...color.swatch} />}{code}</Box>
            <Box as="span" css={styles.railBoxAmount}><span>{amount}</span>{unit !== "" && <span>{unit}</span>}</Box>
            {when !== undefined && <Box as="span" css={styles.railBoxWhen}>{when}</Box>}
        </chakra.button>)}
    </Box>;
}
