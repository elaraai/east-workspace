/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Plan's modules load east-ui-components' entry,
 * which needs one as it loads (#1177).
 *
 * Where the canvas window comes from (#822): the bound slice's range, else the
 * axis's stated window — never the rows, so a canvas reads the same inline and
 * paged, and rows landing or changing never move its scale (#812). And the
 * period a time axis's columns take (#1740): the finest it offers that holds
 * the column floor over the range shown.
 */

import { describe, test, expect } from "vitest";
import { none, some, variant } from "@elaraai/east";
import {
    axisBounds, axisPeriods, axisResolutions, axisStatesWindow, axisTimePeriodMode, clampNumberWindow, clampPeriodAnchor,
    clampPeriodRange, periodColumnResolution, periodOverlapsBounds, periodRangeOf, resolveScale, shiftPeriodRange, slideNumberWindow,
    type PlanAxisValue, type PlanTimePeriod,
} from "./axis.js";
import { drawSpan, moveSpan, resizeSpan } from "../shared/time/drag.js";
import { presetAround, presetWindow } from "../shared/time/period.js";
import { PLAN_COLUMN_WIDTHS } from "./geometry.js";
import { panWithin, planKnownTime, restoredWindow } from "./root/window.js";
import type { PlanRootValue } from "./model.js";

const W27 = new Date("2026-06-29T00:00:00Z");
const W31 = new Date("2026-07-27T00:00:00Z");
const W39 = new Date("2026-09-21T00:00:00Z");

const timeAxis = (window: boolean, bounds?: { min?: Date; max?: Date }, resolution: "day" | "week" = "week"): PlanAxisValue => variant("time", {
    mode: variant("resolution", {
        window: window ? some({ min: W27, max: W39 }) : none,
        resolution: variant(resolution, null), resolutions: [],
    }),
    now: none, format: none,
    bounds: bounds === undefined ? none : some({
        min: bounds.min === undefined ? none : some(bounds.min),
        max: bounds.max === undefined ? none : some(bounds.max),
    }),
}) as PlanAxisValue;
/** A time axis that pins no period: its columns take the one its range does. */
const freeAxis = (resolutions: readonly string[] = []): PlanAxisValue => variant("time", {
    mode: variant("resolution", {
        window: some({ min: W27, max: W39 }),
        resolution: variant("auto", null), resolutions: resolutions.map((r) => variant(r, null)),
    }),
    now: none, format: none, bounds: none,
}) as PlanAxisValue;
/** A period-locked time axis (`Plan.axis.period`). */
const periodAxis = (
    period: PlanTimePeriod,
    periods: readonly PlanTimePeriod[] = ["day", "week", "month"],
    date?: Date,
    bounds?: { min?: Date; max?: Date },
): PlanAxisValue => variant("time", {
    mode: variant("period", {
        period: variant(period, null),
        periods: periods.map((p) => variant(p, null)),
        date: date === undefined ? none : some(date),
    }),
    now: none, format: none,
    bounds: bounds === undefined ? none : some({
        min: bounds.min === undefined ? none : some(bounds.min),
        max: bounds.max === undefined ? none : some(bounds.max),
    }),
}) as PlanAxisValue;
const numberAxis = (window: boolean, bounds?: { min?: number; max?: number }): PlanAxisValue => variant("number", {
    window: window ? some({ min: 0, max: 10 }) : none, step: 1, now: none, format: none,
    bounds: bounds === undefined ? none : some({
        min: bounds.min === undefined ? none : some(bounds.min),
        max: bounds.max === undefined ? none : some(bounds.max),
    }),
}) as PlanAxisValue;
const ordinalAxis = variant("ordinal", { values: ["A", "B", "C"], now: none }) as PlanAxisValue;

describe("the canvas window (#822)", () => {
    test("the slice's range wins; the stated window stands without one", () => {
        const stated = resolveScale({ axis: timeAxis(true), sliceWindow: undefined });
        expect(stated?.window).toEqual({ min: variant("time", W27), max: variant("time", W39) });
        expect(stated?.n).toBe(12);
        const sliced = resolveScale({ axis: timeAxis(true), sliceWindow: [W27.getTime(), W31.getTime()] });
        expect(sliced?.window).toEqual({ min: variant("time", W27), max: variant("time", W31) });
        expect(sliced?.n).toBe(4);
        // The slice's range is the window of an axis that states none.
        const bound = resolveScale({ axis: numberAxis(false), sliceWindow: [2, 6] });
        expect(bound?.window).toEqual({ min: variant("number", 2), max: variant("number", 6) });
    });

    test("a time or number axis with neither has no window — nothing is fitted", () => {
        expect(resolveScale({ axis: timeAxis(false), sliceWindow: undefined })).toBeUndefined();
        expect(resolveScale({ axis: numberAxis(false), sliceWindow: undefined })).toBeUndefined();
        // An ordinal axis's list is its window.
        expect(resolveScale({ axis: ordinalAxis, sliceWindow: undefined })?.n).toBe(3);
    });

    test("axisStatesWindow: a stated window, or an ordinal list — never a slice's range", () => {
        expect(axisStatesWindow(timeAxis(true))).toBe(true);
        expect(axisStatesWindow(numberAxis(true))).toBe(true);
        expect(axisStatesWindow(ordinalAxis)).toBe(true);
        expect(axisStatesWindow(timeAxis(false))).toBe(false);
        expect(axisStatesWindow(numberAxis(false))).toBe(false);
    });
});

describe("the period a time axis's columns take (#1740)", () => {
    test("the periods an axis offers are those it names, finest first; its one period where it names none; the calendar's where it pins none", () => {
        expect(axisPeriods(freeAxis(["month", "auto", "day", "week"]))).toEqual(["day", "week", "month"]);
        expect(axisPeriods(timeAxis(true))).toEqual(["week"]);
        expect(axisPeriods(freeAxis())).toEqual(["day", "week", "month", "quarter", "year"]);
        expect(axisPeriods(numberAxis(true))).toEqual([]);
        expect(axisPeriods(ordinalAxis)).toEqual([]);
    });

    test("the columns take the finest period that holds the floor over the range: days over a fortnight, weeks over a quarter, months over two years", () => {
        const at = (from: string, to: string) =>
            resolveScale({ axis: freeAxis(), sliceWindow: [new Date(from).getTime(), new Date(to).getTime()] });
        expect(at("2026-06-29T00:00:00Z", "2026-07-13T00:00:00Z")?.resolution).toBe("day");
        expect(at("2026-06-29T00:00:00Z", "2026-09-21T00:00:00Z")?.resolution).toBe("week");
        expect(at("2026-01-01T00:00:00Z", "2028-01-01T00:00:00Z")?.resolution).toBe("month");
        // A range past what the coarsest offered holds at the floor still draws in it, narrower.
        const weeks = resolveScale({ axis: freeAxis(["day", "week"]), sliceWindow: [new Date("2026-01-05T00:00:00Z").getTime(), new Date("2028-01-03T00:00:00Z").getTime()] });
        expect(weeks?.resolution).toBe("week");
        expect(weeks?.n).toBe(104);
    });

    test("a period handed in is the one drawn: the canvas's own, worked out on the plot it laid out", () => {
        const scale = resolveScale({ axis: freeAxis(), sliceWindow: [W27.getTime(), W39.getTime()], period: "day" });
        expect(scale?.resolution).toBe("day");
        expect(scale?.n).toBe(84);
    });
});

describe("numeric axis hard bounds (#1985)", () => {
    test("axisBounds normalizes two-sided, one-sided, unbounded and degenerate bounds", () => {
        expect(axisBounds(numberAxis(true))).toBeUndefined();
        expect(axisBounds(timeAxis(true))).toBeUndefined();
        expect(axisBounds(ordinalAxis)).toBeUndefined();
        expect(axisBounds(numberAxis(true, { min: 0, max: 24 }))).toEqual({ min: 0, max: 24 });
        expect(axisBounds(numberAxis(true, { min: 0 }))).toEqual({ min: 0, max: undefined });
        expect(axisBounds(numberAxis(true, { max: 24 }))).toEqual({ min: undefined, max: 24 });
        expect(axisBounds(numberAxis(true, { min: 10, max: 5 }))).toBeUndefined();
    });

    test("clampNumberWindow clamps arbitrary windows and preserves at least one step inside bounds", () => {
        const two = { min: 0, max: 24 };
        expect(clampNumberWindow(-5, 10, two, 1)).toEqual([0, 10]);
        expect(clampNumberWindow(18, 30, two, 1)).toEqual([18, 24]);
        expect(clampNumberWindow(-10, 50, two, 1)).toEqual([0, 24]);
        expect(clampNumberWindow(-10, -2, two, 1)).toEqual([0, 8]);
        expect(clampNumberWindow(30, 40, two, 1)).toEqual([14, 24]);
        expect(clampNumberWindow(23.7, 30, two, 1)).toEqual([23, 24]);
        expect(clampNumberWindow(-5, 10, { min: 0, max: undefined }, 1)).toEqual([0, 10]);
        expect(clampNumberWindow(10, 30, { min: undefined, max: 24 }, 1)).toEqual([10, 24]);
    });

    test("slideNumberWindow preserves window width when sliding against bounds", () => {
        const two = { min: 0, max: 24 };
        expect(slideNumberWindow(-4, 8, two, 1)).toEqual([0, 12]);
        expect(slideNumberWindow(18, 30, two, 1)).toEqual([12, 24]);
        expect(slideNumberWindow(-10, 50, two, 1)).toEqual([0, 24]);
        expect(slideNumberWindow(-3, 9, { min: 0, max: undefined }, 1)).toEqual([0, 12]);
        expect(slideNumberWindow(19, 31, { min: undefined, max: 24 }, 1)).toEqual([12, 24]);
    });

    test("resolveScale clamps incoming slice windows and attaches bounds to scale", () => {
        const axis = numberAxis(true, { min: 0, max: 24 });
        const clamped = resolveScale({ axis, sliceWindow: [-8, 12] });
        expect(clamped?.window).toEqual({ min: variant("number", 0), max: variant("number", 12) });
        expect(clamped?.bounds).toEqual({ min: 0, max: 24 });

        const over = resolveScale({ axis, sliceWindow: [-4, 40] });
        expect(over?.window).toEqual({ min: variant("number", 0), max: variant("number", 24) });
    });

    test("planKnownTime and panWithin stop at two-sided and one-sided bounds even with no ranged slice source", () => {
        const twoAxis = numberAxis(true, { min: 0, max: 24 });
        const knownTwo = planKnownTime([], twoAxis, undefined);
        expect(knownTwo).toEqual([0, 24]);
        const scaleAtStart = resolveScale({ axis: twoAxis, sliceWindow: [0, 12] })!;
        expect(panWithin(scaleAtStart, knownTwo, -4)).toBe(0);
        expect(panWithin(scaleAtStart, knownTwo, 20)).toBe(12);

        const minAxis = numberAxis(true, { min: 0 });
        const knownMin = planKnownTime([], minAxis, undefined);
        expect(knownMin).toEqual([0, Infinity]);
        const scaleMin = resolveScale({ axis: minAxis, sliceWindow: [2, 12] })!;
        expect(panWithin(scaleMin, knownMin, -10)).toBe(-2);
        expect(panWithin(scaleMin, knownMin, 50)).toBe(50);

        const maxAxis = numberAxis(true, { max: 24 });
        const knownMax = planKnownTime([], maxAxis, undefined);
        expect(knownMax).toEqual([-Infinity, 24]);
        const scaleMax = resolveScale({ axis: maxAxis, sliceWindow: [12, 22] })!;
        expect(panWithin(scaleMax, knownMax, 10)).toBe(2);
        expect(panWithin(scaleMax, knownMax, -50)).toBe(-50);
    });

    test("moveSpan and resizeSpan clamp dragged/resized spans to numeric axis bounds", () => {
        const scale = resolveScale({ axis: numberAxis(true, { min: 0, max: 24 }), sliceWindow: [0, 24] })!;
        const span = { start: variant("number", 3) as never, end: variant("number", 5.5) as never };
        expect(moveSpan(scale, span, -10, false)).toEqual({ start: variant("number", 0), end: variant("number", 2.5) });
        expect(moveSpan(scale, span, 30, false)).toEqual({ start: variant("number", 21.5), end: variant("number", 24) });
        expect(resizeSpan(scale, span, "start", -10, false)).toEqual({ start: variant("number", 0), end: variant("number", 5.5) });
        expect(resizeSpan(scale, span, "end", 30, false)).toEqual({ start: variant("number", 3), end: variant("number", 24) });
    });
});

describe("time axis hard bounds (#1985)", () => {
    const JUL1 = new Date("2026-07-01T00:00:00Z");
    const JUL6 = new Date("2026-07-06T00:00:00Z");
    const JUL10 = new Date("2026-07-10T00:00:00Z");
    const JUL20 = new Date("2026-07-20T00:00:00Z");
    const AUG1 = new Date("2026-08-01T00:00:00Z");

    test("axisBounds normalizes two-sided, one-sided, unbounded and degenerate time bounds to UTC ms", () => {
        expect(axisBounds(timeAxis(true))).toBeUndefined();
        expect(axisBounds(timeAxis(true, { min: JUL1, max: AUG1 }))).toEqual({ min: JUL1.getTime(), max: AUG1.getTime() });
        expect(axisBounds(timeAxis(true, { min: JUL1 }))).toEqual({ min: JUL1.getTime(), max: undefined });
        expect(axisBounds(timeAxis(true, { max: AUG1 }))).toEqual({ min: undefined, max: AUG1.getTime() });
        expect(axisBounds(timeAxis(true, { min: AUG1, max: JUL1 }))).toBeUndefined();
    });

    test("resolveScale clamps incoming time slice windows and attaches bounds to scale", () => {
        const axis = timeAxis(false, { min: JUL1, max: AUG1 }, "day");
        const clamped = resolveScale({ axis, sliceWindow: [new Date("2026-06-20T00:00:00Z").getTime(), JUL20.getTime()] });
        expect(clamped?.window).toEqual({ min: variant("time", JUL1), max: variant("time", JUL20) });
        expect(clamped?.bounds).toEqual({ min: JUL1.getTime(), max: AUG1.getTime() });

        const over = resolveScale({ axis, sliceWindow: [new Date("2026-06-01T00:00:00Z").getTime(), new Date("2026-09-01T00:00:00Z").getTime()] });
        expect(over?.window).toEqual({ min: variant("time", JUL1), max: variant("time", AUG1) });
    });

    test("planKnownTime and panWithin stop at two-sided and one-sided time bounds", () => {
        const twoAxis = timeAxis(false, { min: JUL1, max: AUG1 }, "day");
        const knownTwo = planKnownTime([], twoAxis, undefined);
        expect(knownTwo).toEqual([JUL1.getTime(), AUG1.getTime()]);
        const scaleAtStart = resolveScale({ axis: twoAxis, sliceWindow: [JUL1.getTime(), new Date("2026-07-15T00:00:00Z").getTime()] })!;
        expect(panWithin(scaleAtStart, knownTwo, -7)).toBe(0);
        expect(panWithin(scaleAtStart, knownTwo, 30)).toBe(17);

        const minAxis = timeAxis(false, { min: JUL1 }, "day");
        const knownMin = planKnownTime([], minAxis, undefined);
        expect(knownMin).toEqual([JUL1.getTime(), Infinity]);
        const scaleMin = resolveScale({ axis: minAxis, sliceWindow: [JUL6.getTime(), JUL20.getTime()] })!;
        expect(panWithin(scaleMin, knownMin, -14)).toBe(-5);
        expect(panWithin(scaleMin, knownMin, 40)).toBe(40);
    });

    test("moveSpan and resizeSpan clamp dragged/resized time spans to UTC bounds", () => {
        const scale = resolveScale({ axis: timeAxis(false, { min: JUL1, max: AUG1 }, "day"), sliceWindow: [JUL1.getTime(), AUG1.getTime()] })!;
        const span = { start: variant("time", JUL6) as never, end: variant("time", JUL10) as never };
        expect(moveSpan(scale, span, -20, false)).toEqual({
            start: variant("time", JUL1),
            end: variant("time", new Date("2026-07-05T00:00:00Z")),
        });
        expect(moveSpan(scale, span, 40, false)).toEqual({
            start: variant("time", new Date("2026-07-28T00:00:00Z")),
            end: variant("time", AUG1),
        });
        expect(resizeSpan(scale, span, "start", -20, false)).toEqual({ start: variant("time", JUL1), end: variant("time", JUL10) });
        expect(resizeSpan(scale, span, "end", 40, false)).toEqual({ start: variant("time", JUL6), end: variant("time", AUG1) });
    });

    test("presetWindow and presetAround handle one-sided infinite time bounds without NaN (#1985)", () => {
        const lowerOnly = presetWindow(new Date("2026-06-20T00:00:00Z").getTime(), "day", 800, PLAN_COLUMN_WIDTHS, [JUL1.getTime(), Infinity]);
        expect(Number.isFinite(lowerOnly[0])).toBe(true);
        expect(Number.isFinite(lowerOnly[1])).toBe(true);
        expect(lowerOnly[0]).toBe(JUL1.getTime());
        expect(lowerOnly[1]).toBeGreaterThan(lowerOnly[0]);

        const upperOnly = presetWindow(new Date("2026-08-10T00:00:00Z").getTime(), "day", 800, PLAN_COLUMN_WIDTHS, [-Infinity, AUG1.getTime()]);
        expect(Number.isFinite(upperOnly[0])).toBe(true);
        expect(Number.isFinite(upperOnly[1])).toBe(true);
        expect(upperOnly[1]).toBe(AUG1.getTime());
        expect(upperOnly[0]).toBeLessThan(upperOnly[1]);

        const aroundLower = presetAround(JUL1.getTime(), "week", 800, PLAN_COLUMN_WIDTHS, [JUL1.getTime(), Infinity]);
        expect(Number.isFinite(aroundLower[0]) && Number.isFinite(aroundLower[1]) && aroundLower[1] > aroundLower[0]).toBe(true);
    });

    test("planKnownTime preserves one-sided bounds even when data lies strictly outside the bound (#1985)", () => {
        const minAxis = timeAxis(false, { min: JUL20 }, "day");
        expect(planKnownTime([], minAxis, [JUL1.getTime(), JUL10.getTime()])).toEqual([JUL20.getTime(), Infinity]);

        const maxAxis = timeAxis(false, { max: JUL6 }, "day");
        expect(planKnownTime([], maxAxis, [JUL10.getTime(), JUL20.getTime()])).toEqual([-Infinity, JUL6.getTime()]);
    });

    test("drawSpan clamps drawn spans to hard bounds even when outer weekly buckets widen past unaligned bounds (#1985)", () => {
        // Wed Jul 1 .. Fri Jul 31 at week resolution widens to W27 (Jun 29) .. W31 (Aug 3).
        const JUL31 = new Date("2026-07-31T00:00:00Z");
        const scale = resolveScale({ axis: timeAxis(false, { min: JUL1, max: JUL31 }, "week"), sliceWindow: [JUL1.getTime(), JUL31.getTime()] })!;
        expect(drawSpan(scale, 0, 0, false)).toEqual({
            start: variant("time", JUL1),
            end: variant("time", JUL6),
        });
        expect(drawSpan(scale, 0.99, 0.99, false)).toEqual({
            start: variant("time", new Date("2026-07-27T00:00:00Z")),
            end: variant("time", JUL31),
        });
    });
});

describe("Plan.axis.period calendar span mode", () => {
    const JUL8 = new Date("2026-07-08T10:30:00Z"); // Wed in W28 (Jul 6..13)

    test("periodColumnResolution maps each calendar period to its canonical column bucket", () => {
        expect(periodColumnResolution("day")).toBe("hour");
        expect(periodColumnResolution("week")).toBe("day");
        expect(periodColumnResolution("month")).toBe("day");
        expect(periodColumnResolution("quarter")).toBe("week");
        expect(periodColumnResolution("year")).toBe("month");
    });

    test("periodRangeOf and shiftPeriodRange compute exact single UTC periods across variable-length months", () => {
        expect(periodRangeOf(JUL8.getTime(), "day")).toEqual([Date.UTC(2026, 6, 8), Date.UTC(2026, 6, 9)]);
        expect(periodRangeOf(JUL8.getTime(), "week")).toEqual([Date.UTC(2026, 6, 6), Date.UTC(2026, 6, 13)]);
        expect(periodRangeOf(JUL8.getTime(), "month")).toEqual([Date.UTC(2026, 6, 1), Date.UTC(2026, 7, 1)]);
        expect(periodRangeOf(JUL8.getTime(), "quarter")).toEqual([Date.UTC(2026, 6, 1), Date.UTC(2026, 9, 1)]);
        expect(periodRangeOf(JUL8.getTime(), "year")).toEqual([Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1)]);
        // Month stepping handles 28-day Feb cleanly.
        expect(shiftPeriodRange(Date.UTC(2026, 0, 15), "month", 1)).toEqual([Date.UTC(2026, 1, 1), Date.UTC(2026, 2, 1)]);
        expect(shiftPeriodRange(Date.UTC(2026, 1, 1), "month", 1)).toEqual([Date.UTC(2026, 2, 1), Date.UTC(2026, 3, 1)]);
        expect(shiftPeriodRange(Date.UTC(2026, 6, 6), "week", -1)).toEqual([Date.UTC(2026, 5, 29), Date.UTC(2026, 6, 6)]);
    });

    test("axisTimePeriodMode, axisResolutions, axisStatesWindow, and resolveScale work cleanly for Plan.axis.period", () => {
        const ax = periodAxis("week", ["day", "week", "month"], JUL8);
        expect(axisTimePeriodMode(ax)).toEqual({ period: "week", periods: ["day", "week", "month"], date: JUL8 });
        expect(axisTimePeriodMode(timeAxis(true))).toBeUndefined();
        expect(axisResolutions(ax)).toEqual(["day", "week", "month"]);
        expect(axisPeriods(ax)).toEqual(["hour", "day"]);
        expect(axisStatesWindow(ax)).toBe(true);
        expect(axisStatesWindow(periodAxis("week", ["week"]))).toBe(false);

        const weekScale = resolveScale({ axis: ax, sliceWindow: undefined })!;
        expect(weekScale.resolution).toBe("day");
        expect(weekScale.n).toBe(7);
        expect(weekScale.window).toEqual({
            min: variant("time", new Date("2026-07-06T00:00:00Z")),
            max: variant("time", new Date("2026-07-13T00:00:00Z")),
        });

        const dayScale = resolveScale({ axis: periodAxis("day", ["day"], JUL8), sliceWindow: undefined })!;
        expect(dayScale.resolution).toBe("hour");
        expect(dayScale.n).toBe(24);
    });

    test("periodOverlapsBounds, clampPeriodRange, clampPeriodAnchor, and slice-less restoredWindow respect bounds without inflating periods", () => {
        const july = { min: Date.UTC(2026, 6, 1), max: Date.UTC(2026, 7, 1) };
        expect(periodOverlapsBounds([Date.UTC(2026, 5, 29), Date.UTC(2026, 6, 6)], july)).toBe(true);
        expect(periodOverlapsBounds([Date.UTC(2026, 5, 22), Date.UTC(2026, 5, 29)], july)).toBe(false);
        expect(periodOverlapsBounds([Date.UTC(2026, 7, 1), Date.UTC(2026, 7, 8)], july)).toBe(false);

        // One-sided bound leaving 12 days in a year period must NOT inflate past Jan 1 next year.
        const dec20 = { min: Date.UTC(2026, 11, 20), max: undefined };
        expect(clampPeriodRange([Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1)], dec20)).toEqual([Date.UTC(2026, 11, 20), Date.UTC(2027, 0, 1)]);
        expect(clampPeriodRange([Date.UTC(2026, 5, 29), Date.UTC(2026, 6, 6)], july)).toEqual([Date.UTC(2026, 6, 1), Date.UTC(2026, 6, 6)]);
        expect(clampPeriodRange([Date.UTC(2026, 5, 22), Date.UTC(2026, 5, 29)], july)).toBeUndefined();
        expect(clampPeriodAnchor(Date.UTC(2026, 5, 29), july)).toBe(Date.UTC(2026, 6, 1));
        expect(clampPeriodAnchor(Date.UTC(2026, 7, 5), july)).toBe(Date.UTC(2026, 7, 1) - 1);

        // Slice-less `Plan.axis.period` restores persisted window on remount (aligned and clamped to bounds).
        const slicelessRoot = { axis: periodAxis("week", ["week"], JUL8, { min: new Date("2026-07-01T00:00:00Z"), max: new Date("2026-08-01T00:00:00Z") }), slice: none } as unknown as PlanRootValue;
        expect(restoredWindow({ kind: "time", min: Date.UTC(2026, 6, 15), max: Date.UTC(2026, 6, 20) }, slicelessRoot, [])).toEqual([Date.UTC(2026, 6, 13), Date.UTC(2026, 6, 20)]);
        expect(restoredWindow({ kind: "time", min: Date.UTC(2026, 5, 29), max: Date.UTC(2026, 6, 6) }, slicelessRoot, [])).toEqual([Date.UTC(2026, 6, 1), Date.UTC(2026, 6, 6)]);
    });
});
