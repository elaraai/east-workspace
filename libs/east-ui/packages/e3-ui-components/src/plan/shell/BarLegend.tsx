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
 * @packageDocumentation
 */

import type { SystemStyleObject } from "@chakra-ui/react";
import { BarLegend } from "../../shared/bars/bar-legend.js";
import type { BarLegendData } from "../../shared/bars/stages.js";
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
    return <BarLegend legend={legend} label={words.m.barLegendLabel()} css={styles.barLegend as SystemStyleObject | undefined} />;
}
