/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Where a `series` layer's marks sit along the measure axis: from zero to the
 * value, or — a layer with a stack id — on the series before it at the same
 * x, as a share of that x's total when it stacks to 100%. What the renderer
 * draws a bar or an area between, and what a click is read against
 * (`hit.ts`).
 *
 * @packageDocumentation
 */

import type { ValueTypeOf } from "@elaraai/east";
import { Chart } from "@elaraai/east-ui/internal";
import { getSomeorUndefined } from "../../utils";

/** A `series` node of a chart, decoded. */
export type SeriesLayer = ValueTypeOf<typeof Chart.Spec.Types.SeriesMark>;

/** An x coordinate of a chart, decoded. */
type XCoord = ValueTypeOf<typeof Chart.Spec.Types.XCoord>;

/** A mark's bounds along the measure: `[lo, hi]`. */
export type StackBounds = (index: number, key: string, value: number) => readonly [number, number];

/**
 * A layer's bounds, by series and x.
 *
 * @param layer - The layer
 * @param keyOf - An x coordinate's key, as the plot keys its domain
 * @returns The bounds of the series at an index, at an x's key, of its value there
 */
export function stackBoundsOf(layer: SeriesLayer, keyOf: (x: XCoord) => string): StackBounds {
    if (getSomeorUndefined(layer.stackId) === undefined) return (_index, _key, value) => [0, Number.isFinite(value) ? value : 0];
    const expand = getSomeorUndefined(layer.stackOffset)?.type === "expand";
    // Each series' value at each x, and each x's absolute total for 100% stacks.
    // Positive values stack upward from 0 and negative values stack downward from 0 (diverging),
    // so mixed-sign series never paint over and occlude each other.
    const values = layer.data.map((s) => new Map(s.points.map((p) => [keyOf(p.x), Number.isFinite(p.value) ? p.value : 0] as const)));
    const absTotals = new Map<string, number>();
    if (expand) {
        for (const byKey of values) {
            for (const [key, value] of byKey) absTotals.set(key, (absTotals.get(key) ?? 0) + Math.abs(value));
        }
    }
    return (index, key, raw) => {
        const value = Number.isFinite(raw) ? raw : 0;
        const neg = value < 0;
        let base = 0;
        for (let j = 0; j < index; j++) {
            const v = values[j]!.get(key) ?? 0;
            if (neg ? v < 0 : v >= 0) base += v;
        }
        let lo = base;
        let hi = base + value;
        if (expand) {
            const total = absTotals.get(key) ?? 0;
            if (total > 0) { lo /= total; hi /= total; }
            else { lo = 0; hi = 0; }
        }
        return [lo, hi];
    };
}
