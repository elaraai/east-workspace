/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Which of a scale's equal steps a number is in: the one sum behind every fill
 * that steps with a number — a Trace's steps, and the items a builder colours
 * by one (Colour by).
 *
 * @packageDocumentation
 */

/** How many steps a sequential scale is drawn in: the heat ramp's. */
export const SCALE_STEPS = 5;

/**
 * How near a step's start, in steps, a number is taken to be at it. A start is
 * worked out in binary, where 0.3 stands 1.9999999999999998 steps along 0.1 to
 * 0.6: without it, the number a legend says a step starts at would be drawn in
 * the step below.
 */
const AT_START = 1e-9;

/**
 * The step a number is in, of a scale cut into equal steps from its least to
 * its greatest. A step holds its own start and not the next one's; the last
 * holds the scale's end too. A number past an end takes that end's step, and
 * every number of a scale whose ends are not apart takes the middle one.
 *
 * @param value - The number, no NaN
 * @param min - The scale's least
 * @param max - The scale's greatest
 * @param steps - How many steps it is cut into: five, the heat ramp's, unless given
 * @returns The step, from 0 for the lowest
 *
 * @example
 * ```ts
 * equalStep(3.5, 0.5, 8);  // 2: the third of the steps starting at 0.5, 2, 3.5, 5 and 6.5
 * ```
 */
export function equalStep(value: number, min: number, max: number, steps: number = SCALE_STEPS): number {
    const along = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0.5;
    return Math.min(steps - 1, Math.floor(along * steps + AT_START));
}
