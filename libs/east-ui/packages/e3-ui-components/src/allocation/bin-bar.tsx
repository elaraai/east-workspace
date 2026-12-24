/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A bar over whole bins, a figure in each (#2094): what a resource has in each
 * bin of the period, or what one move brings or takes. It is the
 * `allocationBuilder` recipe's bar; its place along the bins is the scale's.
 * Where its figures are typed over, a double click on one opens the field
 * (`amount-field.tsx`).
 *
 * @packageDocumentation
 */

import type { CSSProperties, MouseEvent } from "react";
import { Box } from "@chakra-ui/react";
import type { useDragEventChip } from "@elaraai/east-ui-components";
import type { AllocationStyles } from "./model.js";
import type { AcrossCard, BarStretch } from "./panel-rows.js";

/** Where a card, or a field over one, stands: its bins, and its place among those it overlaps. */
export const cardStyle = ({ from, to, stack }: Pick<AcrossCard, "from" | "to" | "stack">, count: number): CSSProperties =>
    ({ "--card-from": from / count, "--card-wide": (to - from) / count, "--card-stack": stack, "--card-bins": to - from } as CSSProperties);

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
    /** Where its figures are typed over: opens the field on a bin, and what a figure's title says of it. */
    readonly type?: { readonly open: (bin: number) => void; readonly says: string } | undefined;
}

/** The bar (see the module docs). */
export function BinBar({ styles, stretch: { from, to, look, figures }, bins, words, marks, handle, says, type }: BinBarProps) {
    return <Box {...handle} css={styles.bar} title={says} aria-label={says} data-kind={look} {...marks} style={{ left: `${from / bins * 100}%`, width: `${(to - from) / bins * 100}%` }}>
        {figures.map((figure, i) => <Box key={from + i} as="span" css={[styles.barLabel, styles.binValue]} data-allocation-bin={from + i} data-typed={type === undefined ? undefined : ""} title={type?.says}
            {...(type === undefined ? {} : { onDoubleClick: (event: MouseEvent) => { event.stopPropagation(); type.open(from + i); } })}>{words(figure)}</Box>)}
    </Box>;
}
