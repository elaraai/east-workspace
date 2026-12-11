/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Studio chart's measure axis (#1671, TIL-5): three ticks on a clean step
 * over a domain that holds what is drawn — each of the designed charts' axes,
 * from its values — and the bounds, zero and ticks its author sets (#1960).
 */

import { describe, expect, it } from "vitest";
import { axisTicks } from "./chart-axis.js";

describe("axisTicks", () => {
    it("starts a filled mark's axis at zero, on the smallest clean step that reaches its greatest value", () => {
        // A column chart to 470k; a combo's columns to 46k.
        expect(axisTicks(120_000, 470_000, "always")).toEqual({ min: 0, max: 500_000, ticks: [0, 250_000, 500_000] });
        expect(axisTicks(30_000, 46_000, "always").ticks).toEqual([0, 25_000, 50_000]);
        // A stack of shares.
        expect(axisTicks(0, 1, "always").ticks).toEqual([0, 0.5, 1]);
    });

    it("runs a line's axis over its values' own extent where they lie far from zero", () => {
        // A line of 68k to 115k; a ratio of 10.2 to 11.9; a scatter's y of 9.6 to 14.5.
        expect(axisTicks(68_000, 115_000, "near").ticks).toEqual([60_000, 90_000, 120_000]);
        expect(axisTicks(10.2, 11.9, "near").ticks).toEqual([10, 11, 12]);
        expect(axisTicks(9.6, 14.5, "near").ticks).toEqual([9, 12, 15]);
    });

    it("holds zero where the values start within half their range of it", () => {
        // A scatter's x of 3k to 58k, on four ticks.
        expect(axisTicks(3_000, 58_000, "near", 3).ticks).toEqual([0, 20_000, 40_000, 60_000]);
        expect(axisTicks(30, 100, "near").ticks).toEqual([0, 50, 100]);
        // Past half their range of it, zero is there only when the clean step starts on it.
        expect(axisTicks(40, 100, "near").ticks).toEqual([0, 50, 100]);
        expect(axisTicks(60, 100, "near").ticks).toEqual([60, 80, 100]);
    });

    it("holds values under zero, and zero between them", () => {
        expect(axisTicks(-40, 90, "always").ticks).toEqual([-100, 0, 100]);
        expect(axisTicks(-90, -20, "always").ticks).toEqual([-100, -50, 0]);
        expect(axisTicks(-115_000, -68_000, "near").ticks).toEqual([-120_000, -90_000, -60_000]);
    });

    it("keeps its ticks free of a float's own error", () => {
        // 0.1 and two steps of 0.1 are 0.30000000000000004; 10.2 on a step of 0.6 likewise.
        expect(axisTicks(0.12, 0.29, "near").ticks).toEqual([0.1, 0.2, 0.3]);
        expect(axisTicks(1.01, 1.59, "near").ticks).toEqual([1, 1.5, 2]);
        expect(axisTicks(7.3, 7.9, "near").ticks).toEqual([7, 7.5, 8]);
    });

    it("steps by whole units where its numbers say no finer — a percent's whole percents — so no two ticks print alike, and none prints rounded", () => {
        // Average margins of 19.3% to 19.6%: on their own step the ticks are 19.2%, 19.4% and 19.6%, which whole percents print 19%, 19%, 20%.
        expect(axisTicks(0.193, 0.196, "near").ticks).toEqual([0.192, 0.194, 0.196]);
        expect(axisTicks(0.193, 0.196, "near", 2, 0.01).ticks).toEqual([0.19, 0.2, 0.21]);
        // 15% to 20%: a step of 2.5% would print its middle tick, 17.5%, as 18%. (The step starts on 0.15 itself: 0.15
        // over 0.025 is a float's 5.999…, which is its sixth step.)
        expect(axisTicks(0.15, 0.2, "near").ticks).toEqual([0.15, 0.175, 0.2]);
        expect(axisTicks(0.15, 0.2, "near", 2, 0.01).ticks).toEqual([0.15, 0.18, 0.21]);
        // A step already of whole units is the same one.
        expect(axisTicks(0.12, 0.29, "near", 2, 0.01).ticks).toEqual([0.1, 0.2, 0.3]);
        expect(axisTicks(0, 1, "always", 2, 0.01).ticks).toEqual([0, 0.5, 1]);
    });

    it("gives one value alone, or none, a domain of one step about it", () => {
        expect(axisTicks(0, 0, "always").ticks).toEqual([0, 0.5, 1]);
        expect(axisTicks(40, 40, "always").ticks).toEqual([0, 20, 40]);
        expect(axisTicks(40, 40, "near").ticks).toEqual([40, 60, 80]);
        expect(axisTicks(Number.NaN, Number.POSITIVE_INFINITY, "always").ticks).toEqual([0, 0.5, 1]);
    });

    it("every value drawn lies on the axis, and the ticks are evenly spaced", () => {
        for (const [lo, hi] of [[1, 7], [13, 9_999], [0.004, 0.0071], [123_456, 987_654], [-3, 2], [5, 5.01]] as const) {
            for (const zero of ["always", "near"] as const) {
                for (const intervals of [2, 3]) {
                    const axis = axisTicks(lo, hi, zero, intervals);
                    expect(axis.min, `${lo}–${hi}`).toBeLessThanOrEqual(lo);
                    expect(axis.max, `${lo}–${hi}`).toBeGreaterThanOrEqual(hi);
                    const steps = axis.ticks.slice(1).map((tick, i) => tick - axis.ticks[i]!);
                    for (const step of steps) expect(step).toBeCloseTo(steps[0]!, 9);
                    if (zero === "always" && lo >= 0) expect(axis.min).toBe(0);
                }
            }
        }
    });

    it("both bounds set are exactly the domain, its ticks evenly across it, whatever the values (#1960)", () => {
        expect(axisTicks(19, 52, "near", 3, 0, { least: 0, greatest: 60 })).toEqual({ min: 0, max: 60, ticks: [0, 20, 40, 60] });
        // Values past either bound leave it where it is; zero does not move it.
        expect(axisTicks(-30, 900, "always", 2, 0, { least: 10, greatest: 50 })).toEqual({ min: 10, max: 50, ticks: [10, 30, 50] });
        expect(axisTicks(0, 1, "always", 4, 0.01, { least: 0.2, greatest: 0.8 }).ticks).toEqual([0.2, 0.35, 0.5, 0.65, 0.8]);
    });

    it("one bound set is pinned, the other the first tick past the values on the smallest clean step from it (#1960)", () => {
        // Greatest set over a line of 68k to 115k: zero is near, so the free end is the values' own.
        expect(axisTicks(68_000, 115_000, "near", 2, 0, { greatest: 150_000 })).toEqual({ min: 50_000, max: 150_000, ticks: [50_000, 100_000, 150_000] });
        // Least set: the greatest is reached from it.
        expect(axisTicks(19, 52, "near", 2, 0, { least: 10 })).toEqual({ min: 10, max: 60, ticks: [10, 35, 60] });
        // A greatest below every value: it holds, and a filled mark's axis still holds zero below it.
        expect(axisTicks(28, 83, "always", 2, 0, { greatest: 60 })).toEqual({ min: 0, max: 60, ticks: [0, 30, 60] });
        // Every value past the pinned end: the other end is a step from it, as one value alone's is.
        expect(axisTicks(70, 90, "near", 2, 0, { greatest: 40 })).toEqual({ min: 0, max: 40, ticks: [0, 20, 40] });
        expect(axisTicks(-9, -2, "near", 2, 0, { least: 5 })).toEqual({ min: 5, max: 10, ticks: [5, 7.5, 10] });
        expect(axisTicks(-9, -2, "near", 2, 0, { least: 0 }).ticks).toEqual([0, 0.5, 1]);
    });

    it("one bound set over values that end on zero runs from zero to it, never past zero (#1960)", () => {
        // A filled mark's greatest set where no clean step from it lands on zero: -50, 50 and 150 would start the axis under zero.
        expect(axisTicks(104, 140, "always", 2, 0, { greatest: 150 })).toEqual({ min: 0, max: 150, ticks: [0, 75, 150] });
        expect(axisTicks(12, 64, "always", 2, 0, { greatest: 70 })).toEqual({ min: 0, max: 70, ticks: [0, 35, 70] });
        // Values that lie near zero hold it the same way.
        expect(axisTicks(3_000, 58_000, "near", 3, 0, { greatest: 90_000 }).ticks).toEqual([0, 30_000, 60_000, 90_000]);
        // Values under zero, their least set: up to zero.
        expect(axisTicks(-64, -12, "always", 2, 0, { least: -70 })).toEqual({ min: -70, max: 0, ticks: [-70, -35, 0] });
        // Values far from zero on a line: the free end is still a clean step from the bound.
        expect(axisTicks(104, 140, "near", 2, 0, { greatest: 150 }).ticks).toEqual([100, 125, 150]);
    });

    it("zero omitted is never added, nor held where the values lie near it (#1960)", () => {
        expect(axisTicks(15, 45, "near", 4).ticks).toEqual([0, 20, 40, 60, 80]);
        expect(axisTicks(15, 45, "never", 4).ticks).toEqual([10, 20, 30, 40, 50]);
        expect(axisTicks(300_000, 470_000, "always").ticks).toEqual([0, 250_000, 500_000]);
        expect(axisTicks(300_000, 470_000, "never").ticks).toEqual([300_000, 400_000, 500_000]);
        // Values that reach zero still hold it.
        expect(axisTicks(-40, 90, "never").ticks).toEqual([-100, 0, 100]);
    });

    it("n ticks are n − 1 even steps, set or not (#1960)", () => {
        expect(axisTicks(0, 470_000, "always", 4).ticks).toEqual([0, 200_000, 400_000, 600_000, 800_000]);
        expect(axisTicks(0, 470_000, "always", 1).ticks).toEqual([0, 500_000]);
        expect(axisTicks(19, 52, "near", 9, 0, { least: 0 }).ticks).toHaveLength(10);
    });

    it("a least not under its greatest is as though neither were set (#1960)", () => {
        expect(axisTicks(120_000, 470_000, "always", 2, 0, { least: 60, greatest: 60 })).toEqual(axisTicks(120_000, 470_000, "always"));
        expect(axisTicks(68_000, 115_000, "near", 2, 0, { least: 10, greatest: 5 })).toEqual(axisTicks(68_000, 115_000, "near"));
        expect(axisTicks(68_000, 115_000, "near", 2, 0, {})).toEqual(axisTicks(68_000, 115_000, "near"));
    });
});
