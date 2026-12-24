/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The stacked bars' legend (#1983, #2113): a strip on the builder's footer,
 * its caption, then each stage's swatch and name. A name under the pointer, or
 * the keyboard's, stands out, and every other stage's slices are dimmed on the
 * bars of the surface (`BarStageContext`), without drawing anything else again.
 *
 * @packageDocumentation
 */

import { useContext, type CSSProperties } from "react";
import { Box, useChakraContext, type SystemStyleObject } from "@chakra-ui/react";
import { StringType, equalFor } from "@elaraai/east";
import { resolveColor, useSlotClass, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { BarStageContext, useBarStage, type BarLegendData } from "./stages.js";

const stringEqual = equalFor(StringType);

/** Props of {@link BarLegend}. */
export interface BarLegendProps {
    /** The surface's stages, each once, and their caption. */
    readonly legend: BarLegendData;
    /** What the strip is called where it has no caption. */
    readonly label: string;
    /** Its place among what its host draws, from the host's own recipe. */
    readonly css?: SystemStyleObject | undefined;
}

/** The legend (see the module docs). */
export function BarLegend({ legend, label, css }: BarLegendProps) {
    const styles = useSlotStyles("stackedBars"), slot = useSlotClass(), system = useChakraContext();
    const store = useContext(BarStageContext), active = useBarStage();
    const setActive = (stage: string | undefined) => store?.set(stage);
    return (
        <Box css={css === undefined ? styles.legend : [styles.legend, css]} role="region" aria-label={legend.title ?? label} data-plan-bar-legend="">
            {legend.title !== undefined && (
                <span className={slot(styles.legendTitle)} data-plan-bar-legend-title="">{legend.title}</span>
            )}
            <div className={slot(styles.legendItems)}>
                {legend.stages.map((stage) => {
                    const isActive = active !== undefined && stringEqual(active, stage.key);
                    const isDim = active !== undefined && !isActive;
                    return (
                        <button
                            key={stage.key}
                            type="button"
                            className={slot(styles.legendItem)}
                            data-plan-bar-stage={stage.key}
                            data-active={isActive ? "" : undefined}
                            data-dim={isDim ? "" : undefined}
                            onPointerEnter={() => setActive(stage.key)}
                            onPointerLeave={() => setActive(undefined)}
                            onFocus={() => setActive(stage.key)}
                            onBlur={() => setActive(undefined)}
                        >
                            <span className={slot(styles.legendSwatch)} style={{ "--bar-swatch-bg": resolveColor(system, stage.color) } as CSSProperties} aria-hidden="true" />
                            <span>{stage.label}</span>
                        </button>
                    );
                })}
            </div>
        </Box>
    );
}
