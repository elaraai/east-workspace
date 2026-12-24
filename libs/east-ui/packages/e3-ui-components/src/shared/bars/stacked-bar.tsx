/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * One stacked bar (#1983, #2113): its amounts by stage, up from its foot,
 * against what it is held to — its whole height. One that comes to more fills
 * its height, and is ringed. Its host gives it its place, and its own marks,
 * words and gestures as attributes.
 *
 * Every part is a plain element of its slot's class, made once a theme
 * (`useSlotClass`, #1780): a bar mounting works no style out.
 *
 * @packageDocumentation
 */

import { useMemo, type CSSProperties, type HTMLAttributes } from "react";
import { useChakraContext } from "@chakra-ui/react";
import { StringType, equalFor } from "@elaraai/east";
import { resolveColor, useSlotClass, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { stackTotal, stageAmount, useBarStage, type BarValues, type ResolvedBarStage } from "./stages.js";

const stringEqual = equalFor(StringType);

/** What every bar of a run is drawn by: its stages, each with its colour in the theme, and the one the legend holds up. */
export interface BarRun {
    readonly stages: readonly ResolvedBarStage[];
    readonly colors: readonly string[];
    readonly active: string | undefined;
}

/**
 * A run of bars' stages as they are drawn: called once a run, so its bars hear the legend together.
 *
 * @param stages - The run's stages
 * @returns What each of its bars is given
 */
export function useBarRun(stages: readonly ResolvedBarStage[]): BarRun {
    const system = useChakraContext(), active = useBarStage();
    return useMemo(() => ({ stages, colors: stages.map((stage) => resolveColor(system, stage.color)), active }), [system, stages, active]);
}

/** A bar's ring: near what it is held to, or over it. */
export type BarRing = "warn" | "over" | undefined;

/** Props of {@link StackedBar}: its host's own attributes — its place, its marks, its words, its gestures — go on the bar as they are. */
export interface StackedBarProps extends HTMLAttributes<HTMLDivElement> {
    readonly run: BarRun;
    readonly values: BarValues;
    /** What its whole height is; one that comes to more is drawn against its own total. */
    readonly ceiling: number;
    readonly ring?: BarRing;
    /** Whether what it is held to is outlined. */
    readonly outline?: boolean | undefined;
    /** What is printed on it: whole, or not at all. */
    readonly label?: string | undefined;
    /** Whether it is drawn at a strip's height (#591). */
    readonly strip?: boolean | undefined;
    /** Whatever its host marks it by. */
    readonly [mark: `data-${string}`]: string | number | undefined;
}

/** The bar (see the module docs). */
export function StackedBar({ run: { stages, colors, active }, values, ceiling, ring, outline, label, strip, ...rest }: StackedBarProps) {
    const styles = useSlotStyles("stackedBars"), slot = useSlotClass();
    const total = stackTotal(values, stages), whole = Math.max(ceiling, total), ctx = strip === true ? "" : undefined;
    return (
        <div {...rest} className={slot(styles.cell)} data-ctx={ctx} data-outline={outline === true ? "" : undefined}
            data-warn={ring === "warn" ? "" : undefined} data-over={ring === "over" ? "" : undefined}>
            <div className={slot(styles.stack)} aria-hidden="true">
                {stages.map((stage, i) => {
                    const amount = stageAmount(values, stage);
                    if (amount === undefined) return null;
                    const dim = active !== undefined && !stringEqual(active, stage.key);
                    return <div key={stage.key} className={slot(styles.slice)} data-bar-stage={stage.key} data-dim={dim ? "" : undefined}
                        style={{ height: `${(amount / whole) * 100}%`, "--bar-slice-bg": colors[i] } as CSSProperties} />;
                })}
            </div>
            {label !== undefined && (
                <div className={slot(styles.labelBox)} data-ctx={ctx} aria-hidden="true">
                    <span className={slot(styles.label)} data-plan-label="">{label}</span>
                </div>
            )}
        </div>
    );
}
