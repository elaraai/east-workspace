/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * No DOM is under test: what it reads loads east-ui-components' entry, which needs one as it loads.
 *
 * A number's five steps (`range.ts`): where they run between their ends and
 * around a middle, ends joined across kinds and changed by a person, and what
 * each step is drawn with.
 */

import { describe, expect, test } from "vitest";
import { range, type RangeGiven } from "./color-slice.test-utils.js";
import { paintCss } from "./colors.js";
import { joinColorings, type RangeBy } from "./join.js";
import { MIDDLE_STEP, besideMiddle, chosenEnds, joinedEnds, stepAt, stepPaints, stepScale, takesEnds, type Ends } from "./range.js";

const byOf = (...kinds: readonly RangeGiven[]): RangeBy => joinColorings(kinds.map((given, i) => ({ key: `kind${i}`, colorings: [range("by", given)] })))[0]!.by as RangeBy;
const steps = (ends: Ends, middle: number | undefined, values: readonly number[]) => values.map((value) => stepAt(stepScale(ends, middle), value));

describe("a range's ends", () => {
    test("each is the app's where it gives one, else the slice's", () => {
        expect(joinedEnds(byOf({ min: 2, max: 9 }), [undefined])).toEqual({ min: 2, max: 9 });
        expect(joinedEnds(byOf({ field: "hours", max: 9 }), [{ min: 1, max: 40 }])).toEqual({ min: 1, max: 9 });
        expect(joinedEnds(byOf({ field: "hours" }), [{ min: 1, max: 40 }])).toEqual({ min: 1, max: 40 });
    });
    test("across kinds they are the lowest low and the highest high, and a kind with none is passed over", () => {
        const by = byOf({ field: "hours" }, { min: 3, max: 50 }, { field: "hours" });
        expect(joinedEnds(by, [{ min: 4, max: 12 }, undefined, { min: -2, max: 6 }])).toEqual({ min: -2, max: 50 });
        expect(joinedEnds(by, [undefined, undefined, undefined])).toEqual({ min: 3, max: 50 });
    });
    test("none where no kind has both", () => {
        expect(joinedEnds(byOf({ field: "hours" }), [undefined])).toBeUndefined();
        expect(joinedEnds(byOf({ min: 1 }), [undefined])).toBeUndefined();
    });
    test("a person's stand over them, each alone, while they draw a scale, each on its side of the middle", () => {
        const ends = { min: 0, max: 10 };
        expect(chosenEnds(ends, undefined, undefined)).toBe(ends);
        expect(chosenEnds(ends, undefined, {})).toBe(ends);
        expect(chosenEnds(ends, undefined, { from: 4 })).toEqual({ min: 4, max: 10 });
        expect(chosenEnds(ends, undefined, { to: 4 })).toEqual({ min: 0, max: 4 });
        expect(chosenEnds(ends, undefined, { from: 12 })).toBe(ends);
        expect(chosenEnds(ends, 5, { from: 6 })).toBe(ends);
        expect(chosenEnds(ends, 5, { from: 5 })).toEqual({ min: 5, max: 10 });
    });
    test("a person's is held to the middle by itself, where the record's other end is on the same side of it", () => {
        const ends = { min: 1, max: 9 };
        expect([chosenEnds(ends, 0, { to: 5 }), chosenEnds(ends, 0, { from: -3 }), chosenEnds(ends, 0, { from: -3, to: 5 })]).toEqual([{ min: 1, max: 5 }, { min: -3, max: 9 }, { min: -3, max: 5 }]);
        expect([chosenEnds(ends, 0, { from: 2 }), chosenEnds(ends, 0, { from: -3, to: -1 }), chosenEnds({ min: -9, max: -1 }, 0, { to: -2 })]).toEqual([ends, ends, { min: -9, max: -1 }]);
    });
    test("may be any two finite numbers, the least below the greatest", () => {
        expect([{ min: 0, max: 1 }, { min: 1, max: 1 }, { min: 2, max: 1 }, { min: NaN, max: 1 }, { min: 0, max: Infinity }].map(takesEnds))
            .toEqual([true, false, false, false, false]);
    });
    test("a person gives are each on their own side of the middle, From at most it and To at least", () => {
        expect([-1, 0, 1].map((value) => [besideMiddle("from", value, 0), besideMiddle("to", value, 0), besideMiddle("to", value, undefined)])).toEqual([[true, false, true], [true, true, true], [false, true, true]]);
    });
});

describe("the step a number is in", () => {
    test("is one of five equal ones, its start its own, a number past an end that end's", () => {
        expect(steps({ min: 0, max: 10 }, undefined, [-5, 0, 1.9, 2, 4, 6, 7.99, 8, 10, 99])).toEqual([0, 0, 0, 1, 2, 3, 3, 4, 4, 4]);
    });
    test("around a middle they are centred on it, and reach as far as the further end", () => {
        // From -2 to 8 around 0: -8 to 8, each 3.2 wide.
        expect(stepScale({ min: -2, max: 8 }, 0)).toEqual({ low: -8, high: 8, draws: true });
        expect(steps({ min: -2, max: 8 }, 0, [-8, -4.9, -4.8, -2, -1.5, 0, 1.5, 1.7, 4.9, 8])).toEqual([0, 0, 1, 1, 2, 2, 2, 3, 4, 4]);
    });
    test("around a middle every number is on one side of, they reach as far as the further end all the same", () => {
        expect([stepScale({ min: 1, max: 9 }, 0), stepScale({ min: -9, max: -1 }, 0), stepScale({ min: 0, max: 4 }, 9)])
            .toEqual([{ low: -9, high: 9, draws: true }, { low: -9, high: 9, draws: true }, { low: 0, high: 18, draws: true }]);
        // Each 3.6 wide: under 1.8 is the middle's, and 5.4 starts the last.
        expect(steps({ min: 1, max: 9 }, 0, [1, 1.7, 1.9, 5.3, 5.5, 9])).toEqual([2, 2, 3, 3, 4, 4]);
        expect(steps({ min: -9, max: -1 }, 0, [-9, -5.5, -5.3, -1])).toEqual([0, 0, 1, 2]);
    });
    test("of one number alone, is the far step on its side of a middle, and the middle one where it is the middle", () => {
        expect([steps({ min: 5, max: 5 }, 0, [5]), steps({ min: -5, max: -5 }, 0, [-5]), steps({ min: 4, max: 4 }, 4, [4, 9])]).toEqual([[4], [0], [MIDDLE_STEP, MIDDLE_STEP]]);
    });
    test("is the middle one where the ends draw no scale", () => {
        for (const ends of [{ min: 3, max: 3 }, { min: 4, max: 0 }, { min: NaN, max: 1 }, { min: 0, max: Infinity }]) expect(steps(ends, undefined, [-1, 3, 9])).toEqual([MIDDLE_STEP, MIDDLE_STEP, MIDDLE_STEP]);
        // Out of order, or a middle that is no number.
        for (const [ends, middle] of [[{ min: 4, max: 0 }, 2], [{ min: 0, max: 4 }, NaN], [{ min: 0, max: 4 }, Infinity]] as const) expect(steps(ends, middle, [0, 2, 4])).toEqual([MIDDLE_STEP, MIDDLE_STEP, MIDDLE_STEP]);
    });
});

describe("what a step is drawn with", () => {
    const resolve = (token: string) => `<${token}>`;
    const drawn = (given: RangeGiven) => stepPaints(byOf(given)).map((paint) => [paintCss(paint, resolve), paint.ink]);
    const mix = (token: string, share: number) => `color-mix(in oklch, <${token}> ${share}%, var(--item-paper, <bg.surface>))`;
    test("the heat ramp, paper's ink on its two darkest", () => {
        expect(drawn({})).toEqual([["<heat.1>", "fg"], ["<heat.2>", "fg"], ["<heat.3>", "fg"], ["<heat.4>", "bg.surface"], ["<heat.5>", "bg.surface"]]);
    });
    test("around a middle, orange and blue, meeting at neutral", () => {
        expect(drawn({ middle: 0 }).map(([css]) => css)).toEqual([mix("accent.orange", 48), mix("accent.orange", 28), "<bg.subtle>", mix("accent.blue", 28), mix("accent.blue", 48)]);
    });
    test("the app's one colour, faint to strong", () => {
        expect(drawn({ colors: ["danger"] }).map(([css]) => css)).toEqual([12, 21, 30, 39, 48].map((share) => mix("status.neg", share)));
    });
    test("its two, meeting at neutral", () => {
        expect(drawn({ colors: ["teal", "pink"] }).map(([css]) => css)).toEqual([mix("accent.teal", 48), mix("accent.teal", 28), "<bg.subtle>", mix("accent.pink", 28), mix("accent.pink", 48)]);
    });
    test("its three, each through the next, at the most a fill holds", () => {
        const half = (a: string, b: string) => `color-mix(in oklch, color-mix(in oklab, <${a}>, <${b}>) 48%, var(--item-paper, <bg.surface>))`;
        expect(drawn({ colors: ["success", "warning", "danger"] }).map(([css]) => css))
            .toEqual([mix("status.pos", 48), half("status.pos", "status.warn"), mix("status.warn", 48), half("status.warn", "status.neg"), mix("status.neg", 48)]);
    });
    test("a line is in the app's own colours, and no colour of the heat ramp's or orange and blue's", () => {
        const lines = (given: RangeGiven) => stepPaints(byOf(given)).map(({ line }) => line);
        expect([lines({}), lines({ middle: 0 })]).toEqual([Array(5).fill(undefined), Array(5).fill(undefined)]);
        expect(lines({ colors: ["teal", "pink"] })).toEqual(["accent.teal", "accent.teal", "border.strong", "accent.pink", "accent.pink"]);
        expect(lines({ colors: ["teal"], middle: 0 })).toEqual(Array(5).fill("accent.teal"));
    });
});
