/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The Plan's effects (#815) — what a state transition asks of the world: the
 * window written into the sources of its slice (#1344), and the author's
 * callbacks. The controller runs them INSIDE the action that produced them,
 * right after the transition.
 *
 * # One window across the sources
 *
 * Every source of the Plan's `Slice.bindRecords` whose range field speaks the
 * axis's arm holds the window (`root/window.ts`) — but the canvas's rows', the
 * `rows` source's, which the dates on screen never narrow. A pan, the now rung, the brush and the time navigator write the
 * window into each of them at once — the reader's own gesture, so a choice of
 * a source's that no index takes beside a window gives way, as the range
 * editor says it would. A canvas whose slice has no source holding the window
 * holds its own (`PlanWindowHold`), and the same gestures move it; a canvas
 * with no slice keeps the axis's stated window, and an ordinal axis's list is
 * its window.
 *
 * # Every window write reads the CURRENT window
 *
 * A pan, the now rung and a period's preset are all arithmetic on the window
 * shown — the one the sources hold, or the canvas's own. They resolve the
 * scale from a fresh read rather than from the one the last render drew with,
 * so two effectful actions in one handler compose: two `]` presses pan two
 * periods, where the second one used to be computed from the window the first
 * had already moved.
 *
 * # A period pressed is a range
 *
 * The columns' period follows the window's range and the plot's width (#1740,
 * `shared/time/period.ts`), and nothing stores it. A period pressed in the
 * toolbar's segment is a preset: it sets the range that period fills on the
 * plot at the preset width — whole periods, from the one holding the window's
 * start (ruled 29 Nov 2026), so the range written is the range the columns
 * draw and a source counts over what they show — inside the time the canvas
 * knows anything of (`planKnownTime`, as the canvas's hold keeps it:
 * `heldKnownTime`): it ends where the data does, and is the whole of that time
 * where it is shorter than the preset shows. Periods
 * pressed one after another are pressed from one instant, the start of the
 * window the first was pressed on, so Day, Year, Day comes back to the days it
 * left. A zoom to a table cell's period (#1438) sets as many of it about the
 * middle the cell names instead, inside the data. Either is written as every
 * window is, and the sources holding the window read the range it lands on;
 * and the period drawn is the one pressed, which the hold takes
 * (`PlanWindowHold.press`, `root/window.ts`) — also where the canvas had
 * fallen back from it to a coarser one (#1799), which is tried again, and
 * where the preset's range is the one held.
 *
 * # A pan stays in the time the canvas knows
 *
 * The date navigator's arrows, the `[` and `]` keys and a two-finger pan step
 * no further than the ends of that time (`panWithin`, ruled 29 Nov 2026): a
 * step is the whole of what was asked or as many columns as are left, and none
 * at an end. The brush, a date picked and the now rung write the window they
 * name, held to nothing.
 *
 * @packageDocumentation
 */

import { variant } from "@elaraai/east";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { setRecordSliceWindow } from "@elaraai/east-ui-components/internal";
import {
    axisBounds, axisMinStep, axisNow, axisPeriods, axisTimePeriodMode, clampNumberWindow, clampPeriodAnchor, clampPeriodRange,
    isPlanTimePeriod, periodColumnResolution, periodRangeOf, resolveScale, shiftPeriodRange, slideNumberWindow,
    type PlanAxisValue,
} from "../axis.js";
import { PLAN_COLUMN_WIDTHS, PLAN_UNLAID_PLOT } from "../geometry.js";
import type { PlanScale } from "../scale.js";
import { instantOrder, type PlanInstantValue } from "../instant.js";
import { rowIdOfKey, type PlanRootValue } from "../model.js";
import type { PlanEffect } from "../plan-state.js";
import { planSlices, planWindowParts } from "../root/sources.js";
import { heldKnownTime, leadingWindow, panWithin, statedWindow, windowPartsDomain, type PlanWindowHold, type PlanWindowPart } from "../root/window.js";
import { presetAround, presetWindow } from "../../shared/time/period.js";

/**
 * The scale as the window is held NOW — the same period the canvas renders
 * with (`resolveScale` over the leading source's window, else the window last
 * shown — the canvas's own, while no source holds one — and the axis's stated
 * window, at the period the hold picks for it).
 *
 * @param value - The latest root
 * @param hold - The canvas's window hold: the window last shown, its columns' period, and the sources whose ranges never hold it
 * @returns The scale, or `undefined` when no window resolves
 */
export function currentScale(value: PlanRootValue, hold?: PlanWindowHold): PlanScale | undefined {
    const chrome = planSlices(value);
    const parts = planWindowParts(chrome, value.axis.type, hold?.rows);
    const window = leadingWindow(parts, value.axis.type) ?? hold?.last;
    const shown = window ?? statedWindow(value.axis);
    const periodMode = axisTimePeriodMode(value.axis);
    const period = periodMode !== undefined
        ? periodColumnResolution(hold?.activePeriod ?? periodMode.period)
        : (hold === undefined || value.axis.type !== "time" || shown === undefined
            ? undefined : hold.periodFor(shown[0], shown[1], axisPeriods(value.axis)));
    return resolveScale({ axis: value.axis, sliceWindow: window, period });
}

/**
 * Write a window `[min, max)` — the reader's own gesture, a pan, the brush,
 * the time navigator: into every source holding the window, else into the
 * canvas's own (#1344), which its render follows. Clamps numeric writes against
 * `axis` hard bounds when declared (#1985).
 *
 * @param parts - The sources holding the window
 * @param min - The window's start, on the axis's domain
 * @param max - Its end, exclusive
 * @param hold - The canvas's window hold: what holds the window while no source does
 * @param axis - Optional axis declaration for numeric bounds clamping (#1985)
 */
export function writePlanWindow(
    parts: readonly PlanWindowPart[], min: number, max: number, hold: PlanWindowHold | undefined, axis?: PlanAxisValue,
): void {
    const bounds = axis !== undefined ? axisBounds(axis) : undefined;
    const isPeriod = axis !== undefined && axisTimePeriodMode(axis) !== undefined;
    const step = axis !== undefined ? axisMinStep(axis) : undefined;
    const [nextMin, nextMax] = bounds !== undefined
        ? (isPeriod ? (clampPeriodRange([min, max], bounds) ?? [min, max]) : clampNumberWindow(min, max, bounds, step))
        : [min, max];
    if (parts.length === 0) {
        hold?.move(nextMin, nextMax);
        return;
    }
    for (const { part } of parts) setRecordSliceWindow(part, nextMin, nextMax);
}

/**
 * Run one transition's effects, in order.
 *
 * @param effects - The effects the transition returned
 * @param value - The latest root (its slice and callbacks)
 * @param hold - The canvas's window hold: the window last shown, the canvas's own while no source holds one, and the
 *   sources whose ranges never hold it
 */
export function runPlanEffects(effects: readonly PlanEffect[], value: PlanRootValue, hold?: PlanWindowHold): void {
    for (const eff of effects) {
        const chrome = planSlices(value);
        const parts = planWindowParts(chrome, value.axis.type, hold?.rows);
        const bound = parts.length > 0;
        const periodMode = axisTimePeriodMode(value.axis);
        // The window a gesture moves: the sources holding it, else — a canvas whose slice has none holding it, or a
        // period-locked axis (`Plan.axis.period`) — the canvas's own.
        const writable = bound || (hold !== undefined && value.axis.type !== "ordinal" && (chrome !== undefined || periodMode !== undefined));
        const write = (min: PlanInstantValue, max: PlanInstantValue) => writePlanWindow(parts, instantOrder(min), instantOrder(max), hold, value.axis);
        const writeSlid = (min: PlanInstantValue, max: PlanInstantValue) => {
            const bounds = axisBounds(value.axis);
            const step = axisMinStep(value.axis);
            const [a, b] = bounds !== undefined
                ? slideNumberWindow(instantOrder(min), instantOrder(max), bounds, step)
                : [instantOrder(min), instantOrder(max)];
            writePlanWindow(parts, a, b, hold, value.axis);
        };
        switch (eff.t) {
            case "slice.setRange": {
                if (writable) write(eff.min, eff.max);
                break;
            }
            case "slice.clearRange": {
                // A cleared range falls back to the axis's stated window, written as every window is. An axis that
                // states none takes its window FROM the sources (#822), so clearing would leave the canvas nothing to
                // draw on: the brush moves that window, and never removes it.
                const stated = statedWindow(value.axis);
                if (writable && stated !== undefined) writePlanWindow(parts, stated[0], stated[1], hold, value.axis);
                break;
            }
            case "window.preset": {
                if (periodMode !== undefined) {
                    if (!writable || !isPlanTimePeriod(eff.period)) break;
                    if (periodMode.periods.length > 0 && !periodMode.periods.includes(eff.period)) break;
                    const bounds = axisBounds(value.axis);
                    const rawAnchor = eff.about
                        ?? hold?.periodAnchor
                        ?? (bound ? leadingWindow(parts, "time")?.[0] : undefined)
                        ?? hold?.last?.[0]
                        ?? statedWindow(value.axis)?.[0];
                    if (rawAnchor === undefined) break;
                    const clampedAnchor = clampPeriodAnchor(rawAnchor, bounds);
                    const clamped = clampPeriodRange(periodRangeOf(clampedAnchor, eff.period), bounds);
                    if (clamped === undefined) break;
                    const [from, to] = clamped;
                    const nextAnchor = Math.max(from, Math.min(to - 1, clampedAnchor));
                    hold?.setPeriod(eff.period, nextAnchor, from, to);
                    if (bound) writePlanWindow(parts, from, to, hold, value.axis);
                    break;
                }
                // A period is a TIME-axis fact — the segment only mounts there (a number axis has `step`; an ordinal
                // list no unit) — and pressing one sets a range (#1740): as many of it as the plot holds at the preset
                // width, whole, from the one holding the window's start, inside the time the canvas knows (ruled 29
                // Nov 2026) — or, a zoom to a cell's period (#1438), about the middle the cell names, inside the data:
                // the sources' domain where they hold the window, the span of what its series read where the canvas
                // holds its own. Written as every window is — into the sources holding it, or the canvas's own — and
                // the period drawn is the one pressed.
                const offered = axisPeriods(value.axis);
                const period = offered.find((one) => one === eff.period);
                const shown = writable && period !== undefined ? currentScale(value, hold) : undefined;
                if (period === undefined || shown === undefined) break;
                const held = bound ? leadingWindow(parts, value.axis.type) : hold?.last;
                // The window as it is held; the scale's, while none is held yet — the axis's stated window.
                const from = held ?? [shown.toNumber(shown.window.min), shown.toNumber(shown.window.max)] as const;
                const plot = hold?.plot ?? PLAN_UNLAID_PLOT;
                // Periods pressed one after another are pressed from one instant: the last preset's window, still the
                // one shown, starts on its own period's edge, which is no place to count another period from.
                const pressed = hold?.pressed;
                const at = pressed !== undefined && pressed.from === from[0] && pressed.to === from[1] ? pressed.at : from[0];
                const bounds = axisBounds(value.axis);
                let preset: readonly [number, number];
                if (eff.about === undefined) preset = presetWindow(at, period, plot, PLAN_COLUMN_WIDTHS, heldKnownTime(parts, value.axis, hold));
                else {
                    const domain = bound ? windowPartsDomain(parts) : undefined;
                    const span = domain !== undefined ? [domain.min, domain.max] as const : hold?.span;
                    let within: readonly [number, number] | undefined = span === undefined ? undefined : [Math.min(span[0], from[0]), Math.max(span[1], from[1])];
                    if (bounds !== undefined) {
                        const lo = bounds.min ?? within?.[0] ?? -Infinity;
                        const hi = bounds.max ?? within?.[1] ?? Infinity;
                        if (hi > lo) within = [lo, hi];
                    }
                    // Inside the data (and hard bounds, #1985), and over the window shown too where it lies outside it.
                    preset = presetAround(eff.about, period, plot, PLAN_COLUMN_WIDTHS, within);
                }
                if (bounds !== undefined) {
                    preset = clampNumberWindow(preset[0], preset[1], bounds, axisMinStep(value.axis));
                }
                // The period pressed is the one drawn — also where the canvas had fallen back from it, and where the
                // preset's range is the one held, which is written no more.
                hold?.press(preset[0], preset[1], offered, period, eff.about === undefined ? at : undefined);
                if (held === undefined || held[0] !== preset[0] || held[1] !== preset[1]) writePlanWindow(parts, preset[0], preset[1], hold, value.axis);
                break;
            }
            case "emit.select": {
                // A callback names the row by its typed id, never its key (#822).
                const fn = getSomeorUndefined(value.onSelect);
                const id = fn !== undefined ? rowIdOfKey(eff.key) : undefined;
                if (fn !== undefined && id !== undefined) queueMicrotask(() => fn(id));
                break;
            }
            case "emit.groupToggle": {
                const fn = getSomeorUndefined(value.onGroupToggle);
                const id = fn !== undefined ? rowIdOfKey(eff.key) : undefined;
                if (fn !== undefined && id !== undefined) queueMicrotask(() => fn({ row: id, expanded: eff.expanded }));
                break;
            }
            case "emit.grainChange": {
                const fn = getSomeorUndefined(value.onGrainChange);
                if (fn !== undefined) queueMicrotask(() => fn(variant(eff.grain, null)));
                break;
            }
            case "scroll.toNow": {
                // The now instant is an AXIS fact, so reaching it means moving the WINDOW — the sources', or the
                // canvas's own. A canvas with no slice has no writable one, so the rung idles there, like the
                // segment's presets.
                if (!writable) break;
                const scale = currentScale(value, hold);
                const nowInstant = axisNow(value.axis);
                if (scale === undefined || nowInstant === undefined) break;
                if (periodMode !== undefined) {
                    const active = hold?.activePeriod ?? periodMode.period;
                    const nowMs = instantOrder(nowInstant);
                    const bounds = axisBounds(value.axis);
                    const clamped = clampPeriodRange(periodRangeOf(nowMs, active), bounds);
                    if (clamped === undefined) break;
                    const [from, to] = clamped;
                    const nextAnchor = Math.max(from, Math.min(to - 1, nowMs));
                    hold?.setPeriod(active, nextAnchor, from, to);
                    if (bound) writePlanWindow(parts, from, to, hold, value.axis);
                    break;
                }
                // Re-derive the window on period edges with the SAME column count, now a third of the way in (ahead
                // is where the plan lives) — snap + `n` periods on the scale's own domain, slid inside numeric bounds (#1985).
                const from = scale.offset(scale.floor(nowInstant), -Math.floor(scale.n / 3));
                writeSlid(from, scale.offset(from, scale.n));
                break;
            }
            case "pan": {
                if (!writable) break;
                if (periodMode !== undefined) {
                    const active = hold?.activePeriod ?? periodMode.period;
                    const direction = eff.buckets > 0 ? 1 : -1;
                    const anchor = hold?.periodAnchor
                        ?? (bound ? leadingWindow(parts, "time")?.[0] : undefined)
                        ?? hold?.last?.[0]
                        ?? statedWindow(value.axis)?.[0];
                    if (anchor === undefined) break;
                    const bounds = axisBounds(value.axis);
                    const raw = shiftPeriodRange(anchor, active, direction);
                    const clamped = clampPeriodRange(raw, bounds);
                    if (clamped === undefined) break;
                    const [from, to] = clamped;
                    const nextAnchor = Math.max(from, Math.min(to - 1, raw[0]));
                    hold?.setPeriod(active, nextAnchor, from, to);
                    if (bound) writePlanWindow(parts, from, to, hold, value.axis);
                    break;
                }
                const scale = currentScale(value, hold);
                if (scale === undefined) break;
                // No further than the time the canvas knows: as many of the columns asked for as stay inside it.
                const buckets = panWithin(scale, heldKnownTime(parts, value.axis, hold), eff.buckets);
                if (buckets !== 0) writeSlid(scale.offset(scale.window.min, buckets), scale.offset(scale.window.max, buckets));
                break;
            }
        }
    }
}
