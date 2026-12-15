/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Stacked vertical bar cell helpers (#1983): stage resolution against the design
 * system's accent palette, per-cell totals and scale bounds, deduplicated canvas
 * legend collection, and a lightweight external store for legend hover highlights
 * that re-renders only mounted stacked-bar rows.
 *
 * @packageDocumentation
 */

import { createContext, useContext, useSyncExternalStore } from "react";
import { StringType, compareFor, equalFor, type ValueTypeOf } from "@elaraai/east";
import { Plan } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import type { PlanRowValue } from "../model.js";

const compareString = compareFor(StringType);
const stringEqual = equalFor(StringType);

type HeatCellsValue = ValueTypeOf<typeof Plan.Types.HeatCells>;
/** Decoded `bars` arm of {@link Plan.Types.HeatCells}. */
export type BarsArmValue = Extract<HeatCellsValue, { type: "bars" }>["value"];
/** Decoded {@link Plan.Types.BarCell}. */
export type BarCellValue = ValueTypeOf<typeof Plan.Types.BarCell>;

/** Design-system accent palette cycled when a stage omits `color` or when stages are auto-discovered. */
export const BAR_STAGE_PALETTE = [
    "brand.solid",
    "accent.teal",
    "accent.purple",
    "accent.blue",
    "accent.orange",
    "accent.yellow",
    "accent.pink",
    "accent.slate",
] as const;

/** A resolved stacked-bar stage ready for rendering, tooltips, and the docked legend. */
export interface ResolvedBarStage {
    /** Category key matching entries in each cell's `values` dict. */
    readonly key: string;
    /** Display label (defaults to `key`). */
    readonly label: string;
    /** Theme token or CSS colour string (resolved via `resolveColor`). */
    readonly color: string;
}

/** Deduplicated legend model collected across all `barCells` rows on a Plan canvas. */
export interface PlanBarLegendData {
    /** Optional uppercase caption from the first `barCells` arm declaring `legendTitle`. */
    readonly title: string | undefined;
    /** Deduplicated stages in first-seen declared order. */
    readonly stages: readonly ResolvedBarStage[];
}

/**
 * Resolve a `bars` arm's stages into ordered `(key, label, color)` entries.
 *
 * When `arm.stages` is non-empty, declared stages keep their exact order (stacked
 * bottom-to-top, listed left-to-right in the legend) and fill missing colours from
 * {@link BAR_STAGE_PALETTE}. When `arm.stages` is empty, keys are auto-discovered
 * across `arm.cells` in East string order.
 */
export function resolveBarStages(arm: BarsArmValue): ResolvedBarStage[] {
    if (arm.stages.length > 0) {
        return arm.stages.map((stage, i) => ({
            key: stage.key,
            label: getSomeorUndefined(stage.label) ?? stage.key,
            color: getSomeorUndefined(stage.color) ?? BAR_STAGE_PALETTE[i % BAR_STAGE_PALETTE.length]!,
        }));
    }
    const keys = new Set<string>();
    for (const cell of arm.cells) {
        for (const k of cell.values.keys()) keys.add(k);
    }
    return [...keys].sort(compareString).map((key, i) => ({
        key,
        label: key,
        color: BAR_STAGE_PALETTE[i % BAR_STAGE_PALETTE.length]!,
    }));
}

/**
 * Sum the positive finite stage values of one stacked bar cell.
 *
 * @param cell - The bar cell
 * @param stages - Resolved stages to include
 * @returns Non-negative total across declared stages
 */
export function barCellTotal(cell: BarCellValue, stages: readonly ResolvedBarStage[]): number {
    let total = 0;
    for (const stage of stages) {
        const v = cell.values.get(stage.key);
        if (v !== undefined && Number.isFinite(v) && v > 0) total += v;
    }
    return total;
}

/**
 * Resolve the scale ceiling (`100%` bar height) for a `bars` arm: declared positive
 * `max`, else the largest cell total in the arm, falling back to `1`.
 */
export function barArmMax(arm: BarsArmValue, stages: readonly ResolvedBarStage[]): number {
    const declared = getSomeorUndefined(arm.max);
    if (declared !== undefined && Number.isFinite(declared) && declared > 0) return declared;
    let peak = 0;
    for (const cell of arm.cells) {
        const total = barCellTotal(cell, stages);
        if (total > peak) peak = total;
    }
    return peak > 0 ? peak : 1;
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
export function collectBarLegend(rows: readonly PlanRowValue[]): PlanBarLegendData | undefined {
    const seen = new Set<string>();
    const stages: ResolvedBarStage[] = [];
    let title: string | undefined;
    for (const row of rows) {
        const arm = barsArmOfRow(row);
        if (arm === undefined || !arm.legend) continue;
        if (title === undefined) title = getSomeorUndefined(arm.legendTitle);
        for (const stage of resolveBarStages(arm)) {
            if (seen.has(stage.key)) continue;
            seen.add(stage.key);
            stages.push(stage);
        }
    }
    return stages.length > 0 ? { title, stages } : undefined;
}

/** External store holding the currently hovered/focused legend stage key (if any). */
export interface PlanBarStageStore {
    get(): string | undefined;
    set(stage: string | undefined): void;
    subscribe(listener: () => void): () => void;
}

/** Create one per-canvas bar-stage highlight store. */
export function createBarStageStore(): PlanBarStageStore {
    let active: string | undefined;
    const listeners = new Set<() => void>();
    return {
        get: () => active,
        set(next) {
            if (next === active || (next !== undefined && active !== undefined && stringEqual(next, active))) return;
            active = next;
            for (const listener of [...listeners]) listener();
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}

/** Context supplying the canvas's bar-stage highlight store (`null` outside a canvas). */
export const PlanBarStageContext = createContext<PlanBarStageStore | null>(null);

const NO_SUBSCRIBE = () => () => undefined;
const NO_STAGE = () => undefined;

/** Subscribe to the currently highlighted legend stage key (`undefined` when none). */
export function usePlanBarStage(): string | undefined {
    const store = useContext(PlanBarStageContext);
    return useSyncExternalStore(store === null ? NO_SUBSCRIBE : store.subscribe, store === null ? NO_STAGE : store.get, NO_STAGE);
}
