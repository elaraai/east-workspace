/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * Which of a scale's equal steps a number is in: at, between and past its
 * ends, over ends that are not apart, and in another count of steps.
 */

import { describe, expect, test } from "vitest";
import { SCALE_STEPS, equalStep } from "./equal-step.js";

describe("equalStep", () => {
    test("five equal steps, each holding its own start, the last the end too", () => {
        expect(SCALE_STEPS).toBe(5);
        expect([0, 1.9, 2, 3.9, 4, 6, 7.99, 8, 10].map((v) => equalStep(v, 0, 10))).toEqual([0, 0, 1, 1, 2, 3, 3, 4, 4]);
    });

    test("a number past an end takes that end's step", () => {
        expect([-1e9, -0.1, 10.1, 1e9, -Infinity, Infinity].map((v) => equalStep(v, 0, 10))).toEqual([0, 0, 4, 4, 0, 4]);
    });

    test("ends that are not apart put every number in the middle step", () => {
        expect([[5, 5], [6, 2], [Number.NaN, 4]].map(([min, max]) => equalStep(5, min!, max!))).toEqual([2, 2, 2]);
    });

    test("a scale below zero, and one around it", () => {
        expect([-10, -8, -6, -4, -2, 0].map((v) => equalStep(v, -10, 0))).toEqual([0, 1, 2, 3, 4, 4]);
        expect([-10, -6, -2, 0, 2, 6, 10].map((v) => equalStep(v, -10, 10))).toEqual([0, 1, 2, 2, 3, 4, 4]);
    });

    test("a step's start is in it, however binary writes it", () => {
        expect([0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((v) => equalStep(v, 0.1, 0.6))).toEqual([0, 1, 2, 3, 4, 4]);
        // Every start of a tenth's width, from every tenth.
        for (let from = 0; from < 50; from++) {
            const starts = [0, 1, 2, 3, 4].map((step) => (from + step) / 10);
            expect(starts.map((v) => equalStep(v, from / 10, (from + 5) / 10)), `from ${from / 10}`).toEqual([0, 1, 2, 3, 4]);
        }
    });

    test("another count of steps: a Trace's predicted three", () => {
        expect([0, 3, 4, 6, 7, 10].map((v) => equalStep(v, 0, 10, 3))).toEqual([0, 0, 1, 1, 2, 2]);
        expect(equalStep(5, 5, 5, 3)).toBe(1);
    });
});
