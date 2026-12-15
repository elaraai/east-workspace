/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Docked bottom legend strip for `Plan.barCells` (#1983): sits at the foot of
 * the Plan canvas directly above `PlanFooter`, deduplicating declared category
 * stages across rows and highlighting matching slices on hover or keyboard focus
 * without re-rendering unrelated canvas rows.
 *
 * @packageDocumentation
 */

import { useContext, type CSSProperties } from "react";
import { Box, useChakraContext } from "@chakra-ui/react";
import { StringType, equalFor } from "@elaraai/east";
import { resolveColor, useSlotClass } from "@elaraai/east-ui-components/internal";
import { PlanBarStageContext, usePlanBarStage, type PlanBarLegendData } from "../rows/bar-stages.js";
import { usePlanWords } from "../words.js";

const stringEqual = equalFor(StringType);

type Styles = Record<string, Record<string, unknown>>;

/** Props of {@link PlanBarLegend}. */
export interface PlanBarLegendProps {
    /** Deduplicated legend title and stages. */
    readonly legend: PlanBarLegendData;
    /** Resolved `plan` slot recipe styles. */
    readonly styles: Styles;
}

/** Docked category legend band rendered directly above `PlanFooter`. */
export function PlanBarLegend({ legend, styles }: PlanBarLegendProps) {
    const words = usePlanWords();
    const slot = useSlotClass();
    const system = useChakraContext();
    const store = useContext(PlanBarStageContext);
    const active = usePlanBarStage();
    const setActive = (stage: string | undefined) => store?.set(stage);

    return (
        <Box css={styles.barLegend} role="region" aria-label={legend.title ?? words.m.barLegendLabel()} data-plan-bar-legend="">
            {legend.title !== undefined && (
                <span className={slot(styles.barLegendTitle)} data-plan-bar-legend-title="">{legend.title}</span>
            )}
            <div className={slot(styles.barLegendItems)}>
                {legend.stages.map((stage) => {
                    const isActive = active !== undefined && stringEqual(active, stage.key);
                    const isDim = active !== undefined && !isActive;
                    return (
                        <button
                            key={stage.key}
                            type="button"
                            className={slot(styles.barLegendItem)}
                            data-plan-bar-stage={stage.key}
                            data-active={isActive ? "" : undefined}
                            data-dim={isDim ? "" : undefined}
                            onPointerEnter={() => setActive(stage.key)}
                            onPointerLeave={() => setActive(undefined)}
                            onFocus={() => setActive(stage.key)}
                            onBlur={() => setActive(undefined)}
                        >
                            <span
                                className={slot(styles.barLegendSwatch)}
                                style={{ "--bar-swatch-bg": resolveColor(system, stage.color) } as CSSProperties}
                                aria-hidden="true"
                            />
                            <span>{stage.label}</span>
                        </button>
                    );
                })}
            </div>
        </Box>
    );
}
