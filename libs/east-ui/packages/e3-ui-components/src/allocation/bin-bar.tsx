/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A bar over whole bins, a figure in each (#2094): what a resource has in each
 * bin of the period, or what one move brings or takes. It is the
 * `allocationBuilder` recipe's bar; its place along the bins is the scale's.
 *
 * @packageDocumentation
 */

import { Box } from "@chakra-ui/react";
import type { useDragEventChip } from "@elaraai/east-ui-components";
import type { AllocationStyles } from "./model.js";
import type { BarStretch } from "./panel-rows.js";

/** Props of {@link BinBar}. */
export interface BinBarProps {
    readonly styles: AllocationStyles;
    readonly stretch: BarStretch;
    /** How many bins the plot has. */
    readonly bins: number;
    /** A figure, in words. */
    readonly words: (figure: number) => string;
    /** The bar's marks: `data-over`, `data-linked`, `data-draft`, … */
    readonly marks?: Readonly<Record<`data-${string}`, string | undefined>> | undefined;
    /** Where it is a grip: the shared drag's handle, and what it says. */
    readonly handle?: ReturnType<typeof useDragEventChip>;
    readonly says?: string | undefined;
}

/** The bar (see the module docs). */
export function BinBar({ styles, stretch: { from, to, look, figures }, bins, words, marks, handle, says }: BinBarProps) {
    return <Box {...handle} css={styles.bar} title={says} aria-label={says} data-kind={look} {...marks} style={{ left: `${from / bins * 100}%`, width: `${(to - from) / bins * 100}%` }}>
        {figures.map((figure, i) => <Box key={from + i} as="span" css={[styles.barLabel, styles.binValue]} data-allocation-bin={from + i}>{words(figure)}</Box>)}
    </Box>;
}
