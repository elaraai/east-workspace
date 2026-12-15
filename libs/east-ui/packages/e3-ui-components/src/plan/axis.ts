/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The canvas axis, resolved (#631) — from the decoded root `axis` (one of
 * the three arms) and the window the sources of the Plan's slice hold (#1344,
 * `root/window.ts`) to the one `PlanScale` every row positions against. A
 * source's range speaks the axis's arm — `datetime` on a time axis, `float` /
 * `integer` on a number axis, none on an ordinal one (its list is its window)
 * — and a window written to it is the record slice's own
 * (`setRecordSliceWindow`), half-open on the axis's domain.
 *
 * The window is never fitted to the rows (#822): it is the sources' range or
 * the axis's stated window, so the canvas reads the same inline and paged,
 * and rows landing or changing never move it.
 *
 * A time axis's columns take the period its window's range and the plot's
 * width give (#1740, `shared/time/period.ts`), of the periods the axis offers
 * ({@link axisPeriods}): a reading of the range, which nothing stores.
 *
 * @packageDocumentation
 */

import { variant, type ValueTypeOf } from "@elaraai/east";
import { Plan } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { columnPeriod, finestFirst } from "../shared/time/period.js";
import { resolutionInterval } from "../shared/time/scale.js";
import { PLAN_COLUMN_WIDTHS, PLAN_UNLAID_PLOT } from "./geometry.js";
import { planScale, type PlanResolution, type PlanScale } from "./scale.js";
import type { PlanInstantValue } from "./instant.js";
import type { PlanWords } from "./words.js";

/** The decoded axis declaration — `{ time | number | ordinal }`. */
export type PlanAxisValue = ValueTypeOf<typeof Plan.Types.Axis>;

/** Calendar span unit for a period-locked `Plan.axis.period` axis. */
export type PlanTimePeriod = "day" | "week" | "month" | "quarter" | "year";

/** Decoded `period` mode declaration on a `time` axis (`Plan.axis.period`). */
export interface PlanTimePeriodConfig {
    readonly period: PlanTimePeriod;
    readonly periods: readonly PlanTimePeriod[];
    readonly date: Date | undefined;
}

const PERIOD_COLUMN_MAP: Readonly<Record<PlanTimePeriod, PlanResolution>> = {
    day: "hour",
    week: "day",
    month: "day",
    quarter: "week",
    year: "month",
};

/** Whether a string is a valid {@link PlanTimePeriod}. */
export function isPlanTimePeriod(value: string): value is PlanTimePeriod {
    return value === "day" || value === "week" || value === "month" || value === "quarter" || value === "year";
}

/**
 * The canonical column bucket resolution inside one displayed calendar period:
 * `day` → hourly (`24`), `week` → daily (`7`), `month` → daily (`28–31`),
 * `quarter` → weekly (`12–13`), `year` → monthly (`12`).
 */
export function periodColumnResolution(period: PlanTimePeriod): PlanResolution {
    return PERIOD_COLUMN_MAP[period];
}

/**
 * The period-locked configuration of a `time` axis built with `Plan.axis.period`,
 * or `undefined` for `Plan.axis.time` (resolution mode), `number`, and `ordinal` axes.
 */
export function axisTimePeriodMode(axis: PlanAxisValue): PlanTimePeriodConfig | undefined {
    if (axis.type !== "time" || axis.value.mode.type !== "period") return undefined;
    const mode = axis.value.mode.value;
    return {
        period: mode.period.type,
        periods: mode.periods.map((p) => p.type),
        date: getSomeorUndefined(mode.date),
    };
}

/** Exact half-open UTC span `[start, end)` of the single calendar period containing `anchorMs`. */
export function periodRangeOf(anchorMs: number, period: PlanTimePeriod): readonly [number, number] {
    const interval = resolutionInterval(period);
    const start = interval.floor(new Date(anchorMs));
    const end = interval.offset(start, 1);
    return [start.getTime(), end.getTime()];
}

/** Advance from the period containing `anchorMs` by `step` whole periods (`-1` previous, `+1` next). */
export function shiftPeriodRange(anchorMs: number, period: PlanTimePeriod, step: number): readonly [number, number] {
    const interval = resolutionInterval(period);
    const start = interval.offset(interval.floor(new Date(anchorMs)), step);
    const end = interval.offset(start, 1);
    return [start.getTime(), end.getTime()];
}

/** Whether a half-open period `[from, to)` overlaps optional hard axis `bounds`. */
export function periodOverlapsBounds(range: readonly [number, number], bounds: PlanAxisBounds | undefined): boolean {
    if (bounds === undefined) return true;
    if (bounds.min !== undefined && range[1] <= bounds.min) return false;
    if (bounds.max !== undefined && range[0] >= bounds.max) return false;
    return true;
}

/**
 * Intersect a calendar period `[from, to)` with optional hard `bounds` without
 * inflating past the period's own calendar edges. Returns `undefined` when the
 * period does not overlap `bounds`.
 */
export function clampPeriodRange(
    range: readonly [number, number],
    bounds: PlanAxisBounds | undefined,
): readonly [number, number] | undefined {
    if (bounds === undefined) return range;
    const a = bounds.min !== undefined ? Math.max(range[0], bounds.min) : range[0];
    const b = bounds.max !== undefined ? Math.min(range[1], bounds.max) : range[1];
    return b > a ? [a, b] : undefined;
}

/** Clamp a period anchor instant (epoch ms) into optional hard `bounds` (`[min, max - 1]`). */
export function clampPeriodAnchor(anchorMs: number, bounds: PlanAxisBounds | undefined): number {
    if (bounds === undefined) return anchorMs;
    let out = anchorMs;
    if (bounds.min !== undefined && out < bounds.min) out = bounds.min;
    if (bounds.max !== undefined && out >= bounds.max) out = bounds.max - 1;
    return out;
}

/** Hard lower/upper bounds on a numeric or time (UTC ms) axis (#1985). */
export interface PlanAxisBounds {
    readonly min: number | undefined;
    readonly max: number | undefined;
}

/**
 * The declared hard bounds of a time or numeric axis (#1985), expressed on its
 * numeric domain (UTC ms for `time`, axis value for `number`); `undefined` for
 * ordinal axes, unbounded axes, or degenerate bounds (`min >= max`).
 *
 * @param axis - The decoded root axis
 * @returns Normalized `{ min, max }` bounds or `undefined`
 */
export function axisBounds(axis: PlanAxisValue): PlanAxisBounds | undefined {
    if (axis.type === "time") {
        const raw = getSomeorUndefined(axis.value.bounds);
        if (raw === undefined) return undefined;
        const rawMin = getSomeorUndefined(raw.min);
        const rawMax = getSomeorUndefined(raw.max);
        const min = rawMin !== undefined && Number.isFinite(rawMin.getTime()) ? rawMin.getTime() : undefined;
        const max = rawMax !== undefined && Number.isFinite(rawMax.getTime()) ? rawMax.getTime() : undefined;
        if (min === undefined && max === undefined) return undefined;
        if (min !== undefined && max !== undefined && !(max > min)) return undefined;
        return { min, max };
    }
    if (axis.type !== "number") return undefined;
    const raw = getSomeorUndefined(axis.value.bounds);
    if (raw === undefined) return undefined;
    const rawMin = getSomeorUndefined(raw.min);
    const rawMax = getSomeorUndefined(raw.max);
    const min = rawMin !== undefined && Number.isFinite(rawMin) ? rawMin : undefined;
    const max = rawMax !== undefined && Number.isFinite(rawMax) ? rawMax : undefined;
    if (min === undefined && max === undefined) return undefined;
    if (min !== undefined && max !== undefined && !(max > min)) return undefined;
    return { min, max };
}

const PERIOD_MIN_MS: Readonly<Record<PlanResolution, number>> = {
    hour: 3_600_000,
    day: 86_400_000,
    week: 7 * 86_400_000,
    month: 28 * 86_400_000,
    quarter: 89 * 86_400_000,
    year: 365 * 86_400_000,
};

/**
 * Minimum single-bucket width of a numeric (`step`) or time (finest offered
 * period in ms) axis for window clamping (#1985).
 */
export function axisMinStep(axis: PlanAxisValue): number | undefined {
    if (axis.type === "number") return axis.value.step;
    if (axis.type === "time") {
        const finest = axisPeriods(axis)[0];
        return finest !== undefined ? PERIOD_MIN_MS[finest] : 86_400_000;
    }
    return undefined;
}

/**
 * Clamp an arbitrary half-open numeric window `[min, max)` to `bounds` (#1985),
 * preserving at least one `step` width (capped at `bounds.max - bounds.min`)
 * when the window crosses a bound or falls completely outside `bounds`.
 *
 * @param min - Window start
 * @param max - Window end (exclusive)
 * @param bounds - Optional hard axis bounds
 * @param step - Optional axis step width (`> 0`)
 * @returns Clamped `[min, max)` window
 */
export function clampNumberWindow(
    min: number,
    max: number,
    bounds: PlanAxisBounds | undefined,
    step?: number,
): readonly [number, number] {
    if (bounds === undefined) return [min, max];
    const lo = bounds.min;
    const hi = bounds.max;
    const origWidth = Number.isFinite(min) && Number.isFinite(max) && max > min ? max - min : 0;
    const stepWidth = step !== undefined && Number.isFinite(step) && step > 0 ? step : 0;
    const maxSpan = lo !== undefined && hi !== undefined ? hi - lo : Infinity;
    const minWidth = Math.min(maxSpan, stepWidth > 0 ? stepWidth : origWidth > 0 ? origWidth : 1);
    const fallbackWidth = Math.min(maxSpan, Math.max(origWidth, minWidth));

    if (!Number.isFinite(min) || !Number.isFinite(max)) {
        if (lo !== undefined && hi !== undefined) return [lo, hi];
        if (lo !== undefined) return [lo, lo + minWidth];
        if (hi !== undefined) return [hi - minWidth, hi];
        return [min, max];
    }

    let a = min;
    let b = max;
    if (lo !== undefined && b <= lo) {
        return [lo, lo + fallbackWidth];
    }
    if (hi !== undefined && a >= hi) {
        return [hi - fallbackWidth, hi];
    }
    if (lo !== undefined && a < lo) a = lo;
    if (hi !== undefined && b > hi) b = hi;
    if (!(b - a >= minWidth)) {
        if (hi !== undefined && a + minWidth > hi) {
            b = hi;
            a = Math.max(lo ?? -Infinity, hi - minWidth);
        } else {
            b = Math.min(hi ?? Infinity, a + minWidth);
        }
    }
    return [a, b];
}

/**
 * Slide a half-open numeric window `[min, max)` into `bounds` (#1985),
 * preserving its width (`max - min`, capped to `bounds.max - bounds.min`) — used
 * for `scroll.toNow` and panning so moving near a bound never shrinks the window.
 *
 * @param min - Window start
 * @param max - Window end (exclusive)
 * @param bounds - Optional hard axis bounds
 * @param step - Optional axis step width (`> 0`)
 * @returns Slid `[min, max)` window inside `bounds`
 */
export function slideNumberWindow(
    min: number,
    max: number,
    bounds: PlanAxisBounds | undefined,
    step?: number,
): readonly [number, number] {
    if (bounds === undefined) return [min, max];
    const lo = bounds.min;
    const hi = bounds.max;
    const stepWidth = step !== undefined && Number.isFinite(step) && step > 0 ? step : 0;
    const maxSpan = lo !== undefined && hi !== undefined ? hi - lo : Infinity;
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
        return clampNumberWindow(min, max, bounds, step);
    }
    const width = Math.min(maxSpan, Math.max(max - min, stepWidth));
    if (lo !== undefined && hi !== undefined && width >= hi - lo) return [lo, hi];
    let a = min;
    let b = min + width;
    if (lo !== undefined && a < lo) {
        a = lo;
        b = Math.min(hi ?? Infinity, lo + width);
    }
    if (hi !== undefined && b > hi) {
        b = hi;
        a = Math.max(lo ?? -Infinity, hi - width);
    }
    return [a, b];
}

/** The declared `now`, as an instant on the axis's arm. */
export function axisNow(axis: PlanAxisValue): PlanInstantValue | undefined {
    switch (axis.type) {
        case "time": {
            const d = getSomeorUndefined(axis.value.now);
            return d !== undefined ? (variant("time", d) as PlanInstantValue) : undefined;
        }
        case "number": {
            const n = getSomeorUndefined(axis.value.now);
            return n !== undefined ? (variant("number", n) as PlanInstantValue) : undefined;
        }
        case "ordinal": {
            const s = getSomeorUndefined(axis.value.now);
            return s !== undefined ? (variant("ordinal", s) as PlanInstantValue) : undefined;
        }
    }
}

/** The toolbar switcher options — resolutions in `resolution` mode, or calendar periods in `period` mode. */
export function axisResolutions(axis: PlanAxisValue): string[] {
    if (axis.type !== "time") return [];
    return axis.value.mode.type === "period"
        ? axis.value.mode.value.periods.map((p) => p.type)
        : axis.value.mode.value.resolutions.map((r) => r.type);
}

/** The periods a time axis offers where it names none. */
const CALENDAR_PERIODS: readonly PlanResolution[] = ["day", "week", "month", "quarter", "year"];
const NO_PERIODS: readonly PlanResolution[] = [];

/**
 * The periods a time axis's columns may take (#1740), finest first: the ones
 * its `resolutions` name; where it names none, the one its `resolution` pins —
 * or, left to `auto`, a day to a year. In `period` mode, the canonical column
 * resolutions of its offered periods. Hours only where named (or for `day` period).
 *
 * @param axis - The decoded root axis
 * @returns The periods offered; none for an axis of numbers or of a list
 */
export function axisPeriods(axis: PlanAxisValue): readonly PlanResolution[] {
    if (axis.type !== "time") return NO_PERIODS;
    if (axis.value.mode.type === "period") {
        const mode = axis.value.mode.value;
        const listed = [mode.period.type, ...mode.periods.map((p) => p.type)];
        return finestFirst(listed.map(periodColumnResolution));
    }
    const mode = axis.value.mode.value;
    const named = mode.resolutions.flatMap((r): PlanResolution[] => (r.type === "auto" ? [] : [r.type]));
    if (named.length > 0) return finestFirst(named);
    const pinned = mode.resolution.type;
    return pinned === "auto" ? CALENDAR_PERIODS : [pinned];
}

/**
 * Whether the axis states its own window — a time or number axis's `window`, a
 * period axis's `date` or `now`, or an ordinal axis's list. An axis that states
 * none takes its window from the sources' range (#822, #1344).
 *
 * @param axis - The decoded root axis
 * @returns `true` when the axis supplies a window without the slice
 */
export function axisStatesWindow(axis: PlanAxisValue): boolean {
    if (axis.type === "ordinal") return true;
    if (axis.type === "time") {
        return axis.value.mode.type === "period"
            ? axis.value.mode.value.date.type === "some" || axis.value.now.type === "some"
            : axis.value.mode.value.window.type === "some";
    }
    return axis.value.window.type === "some";
}

/** An ordinal axis's value → index map (what orders its instants); `undefined` otherwise. */
export function ordinalIndexOf(axis: PlanAxisValue): ReadonlyMap<string, number> | undefined {
    if (axis.type !== "ordinal") return undefined;
    const index = new Map<string, number>();
    axis.value.values.forEach((v, i) => { if (!index.has(v)) index.set(v, i); });
    return index;
}

/** What {@link resolveScale} needs — the declaration and the slice's say. */
export interface ResolveScaleArgs {
    /** The decoded root axis. */
    axis: PlanAxisValue;
    /** The sources' window on this axis's domain, `[from, to)` (`root/window.ts`); `undefined` while none holds one. */
    sliceWindow: readonly [number, number] | undefined;
    /**
     * The period a time axis's columns take (#1740), as the canvas's window
     * hold works it out for the window and its plot (`root/window.ts`); left
     * out, the period the window takes on a plot not laid out.
     */
    period?: PlanResolution | undefined;
    /** The canvas's words — the locale its ruler labels format in (#820); the default English `en-US` words when omitted. */
    words?: PlanWords | undefined;
}

/**
 * Resolve the scale: the sources' range ▸ the axis's stated window (§3/§8).
 *
 * @remarks
 * Never the rows (#822): a window fitted to the data would be fitted to
 * whatever has loaded, so the axis would widen and every bar re-flow as a
 * paged canvas's windows land, and an inline canvas would read differently
 * from the same data paged. The rows are no input, so a canvas keeps ONE scale
 * while rows change under it (#812). An ordinal axis needs nothing resolved —
 * its list is its window.
 *
 * @param args - See {@link ResolveScaleArgs}
 * @returns The scale, or `undefined` when neither states a window
 */
export function resolveScale({ axis, sliceWindow, period, words }: ResolveScaleArgs): PlanScale | undefined {
    switch (axis.type) {
        case "time": {
            const a = axis.value;
            const bounds = axisBounds(axis);
            let rawWindow: readonly [number, number] | undefined;
            let defaultRes: PlanResolution | undefined;
            if (a.mode.type === "period") {
                const mode = a.mode.value;
                const anchor = getSomeorUndefined(mode.date) ?? getSomeorUndefined(a.now);
                rawWindow = sliceWindow !== undefined
                    ? [sliceWindow[0], sliceWindow[1]] as const
                    : (anchor !== undefined ? periodRangeOf(clampPeriodAnchor(anchor.getTime(), bounds), mode.period.type) : undefined);
                defaultRes = periodColumnResolution(mode.period.type);
            } else {
                const declared = getSomeorUndefined(a.mode.value.window);
                rawWindow = sliceWindow !== undefined
                    ? [sliceWindow[0], sliceWindow[1]] as const
                    : (declared !== undefined ? [declared.min.getTime(), declared.max.getTime()] as const : undefined);
            }
            if (rawWindow === undefined) return undefined;
            const [wMin, wMax] = bounds !== undefined
                ? (a.mode.type === "period"
                    ? (clampPeriodRange(rawWindow, bounds) ?? clampNumberWindow(rawWindow[0], rawWindow[1], bounds, axisMinStep(axis)))
                    : clampNumberWindow(rawWindow[0], rawWindow[1], bounds, axisMinStep(axis)))
                : rawWindow;
            const window = { min: new Date(wMin), max: new Date(wMax) };
            const res = period
                ?? defaultRes
                ?? columnPeriod(wMin, wMax, PLAN_UNLAID_PLOT, axisPeriods(axis), PLAN_COLUMN_WIDTHS.floor);
            if (res === undefined) return undefined;
            return planScale({
                kind: "time", window, resolution: res, bounds,
                now: getSomeorUndefined(a.now), format: getSomeorUndefined(a.format), words,
            });
        }
        case "number": {
            const a = axis.value;
            const step = a.step;
            if (!Number.isFinite(step) || !(step > 0)) return undefined;
            const bounds = axisBounds(axis);
            const declared = getSomeorUndefined(a.window);
            const rawWindow = sliceWindow !== undefined
                ? [sliceWindow[0], sliceWindow[1]] as const
                : (declared !== undefined ? [declared.min, declared.max] as const : undefined);
            if (rawWindow === undefined) return undefined;
            const [wMin, wMax] = bounds !== undefined ? clampNumberWindow(rawWindow[0], rawWindow[1], bounds, step) : rawWindow;
            return planScale({
                kind: "number", window: { min: wMin, max: wMax }, step, bounds,
                now: getSomeorUndefined(a.now), format: getSomeorUndefined(a.format), words,
            });
        }
        case "ordinal":
            return planScale({ kind: "ordinal", values: axis.value.values, now: getSomeorUndefined(axis.value.now), words });
    }
}
