/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Docked bottom legend strip for `Plan.barCells` (#1983): the stacked bars'
 * shared legend (`shared/bars/bar-legend.tsx`) at the foot of the Plan canvas,
 * directly above `PlanFooter`, deduplicating declared category stages across
 * rows and highlighting matching slices on hover or keyboard focus without
 * re-rendering unrelated canvas rows.
 *
 * While a colouring is on (east-workspace#2172) it is on the colours' own
 * strip, over the footer (`../frame/index.tsx`), and this one draws nothing —
 * but on a phone, which has no such strip: there it is drawn down the one-hue
 * ramp as its bars are.
 *
 * @packageDocumentation
 */

import { useContext, useMemo } from "react";
import type { SystemStyleObject } from "@chakra-ui/react";
import { BarLegend } from "../../shared/bars/bar-legend.js";
import type { BarLegendData } from "../../shared/bars/stages.js";
import { PlanBarHuesContext, PlanBarsOnStripContext, oneHueLegend } from "../rows/element-color.js";
import { usePlanWords } from "../words.js";

type Styles = Record<string, Record<string, unknown>>;

/** Props of {@link PlanBarLegend}. */
export interface PlanBarLegendProps {
    /** Deduplicated legend title and stages. */
    readonly legend: BarLegendData;
    /** Resolved `plan` slot recipe styles. */
    readonly styles: Styles;
}

/** Docked category legend band rendered directly above `PlanFooter`. */
export function PlanBarLegend({ legend, styles }: PlanBarLegendProps) {
    const words = usePlanWords();
    const hued = useContext(PlanBarHuesContext) !== undefined, onStrip = useContext(PlanBarsOnStripContext);
    const drawn = useMemo(() => (hued ? oneHueLegend(legend) : legend), [hued, legend]);
    return onStrip ? null : <BarLegend legend={drawn} label={words.m.barLegendLabel()} css={styles.barLegend as SystemStyleObject | undefined} />;
}
