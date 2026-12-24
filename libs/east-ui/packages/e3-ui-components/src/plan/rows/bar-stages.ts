/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan's stacked vertical bar cells (#1983), over the shared bars
 * (`shared/bars/stages.ts`, #2113): a `bars` arm's stages, its cells' totals
 * and its scale, and the legend of every row that carries one. The highlight a
 * canvas's legend sets is the shared store's.
 *
 * @packageDocumentation
 */

import type { ValueTypeOf } from "@elaraai/east";
import type { Plan } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { legendOf, resolveStages, stackCeiling, stackTotal, type BarLegendData, type ResolvedBarStage } from "../../shared/bars/stages.js";
import type { PlanRowValue } from "../model.js";

export { BarStageContext as PlanBarStageContext, createBarStageStore, type ResolvedBarStage } from "../../shared/bars/stages.js";

type HeatCellsValue = ValueTypeOf<typeof Plan.Types.HeatCells>;
/** Decoded `bars` arm of {@link Plan.Types.HeatCells}. */
export type BarsArmValue = Extract<HeatCellsValue, { type: "bars" }>["value"];
/** Decoded {@link Plan.Types.BarCell}. */
export type BarCellValue = ValueTypeOf<typeof Plan.Types.BarCell>;

/** Each cell's amounts. */
const valuesOf = (arm: BarsArmValue): BarCellValue["values"][] => arm.cells.map((cell) => cell.values);

/**
 * A `bars` arm's stages in order: those it declares, or every key its cells name.
 *
 * @param arm - The arm
 * @returns Its stages, each with its label and its colour
 */
export function resolveBarStages(arm: BarsArmValue): ResolvedBarStage[] {
    return resolveStages(arm.stages, valuesOf(arm));
}

/**
 * Sum the positive finite stage values of one stacked bar cell.
 *
 * @param cell - The bar cell
 * @param stages - Resolved stages to include
 * @returns Non-negative total across declared stages
 */
export function barCellTotal(cell: BarCellValue, stages: readonly ResolvedBarStage[]): number {
    return stackTotal(cell.values, stages);
}

/**
 * Resolve the scale ceiling (`100%` bar height) for a `bars` arm: declared positive
 * `max`, else the largest cell total in the arm, falling back to `1`.
 */
export function barArmMax(arm: BarsArmValue, stages: readonly ResolvedBarStage[]): number {
    return stackCeiling(getSomeorUndefined(arm.max), valuesOf(arm), stages);
}

/** Extract the `bars` arm from a row (either a `heat` row or a `group` summary strip), if present. */
function barsArmOfRow(row: PlanRowValue): BarsArmValue | undefined {
    if (row.kind.type === "heat" && row.kind.value.cells.type === "bars") return row.kind.value.cells.value;
    if (row.kind.type === "group" && row.kind.value.summary.type === "cells" && row.kind.value.summary.value.type === "bars") {
        return row.kind.value.summary.value.value;
    }
    return undefined;
}

/**
 * Collect and deduplicate legend stages across all resident rows carrying a `bars`
 * arm with `legend: true`. Returns `undefined` when no row opts into the legend.
 */
export function collectBarLegend(rows: readonly PlanRowValue[]): BarLegendData | undefined {
    return legendOf(rows.flatMap((row) => {
        const arm = barsArmOfRow(row);
        return arm === undefined || !arm.legend ? [] : [{ title: getSomeorUndefined(arm.legendTitle), stages: resolveBarStages(arm) }];
    }));
}
