/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The five steps a number is coloured by: where they run, what each is filled
 * with, and which a number is in.
 *
 * - They are equal, from the range's least to its greatest, a number past an
 *   end taking that end's step: a Trace's own sum (`equalStep`).
 * - Around a middle they are centred on it, and reach as far as the further
 *   end, so its two sides are to one scale — though every number the record
 *   holds is on one side of it, and where it holds one number alone.
 * - Ends that draw no scale — equal, out of order, no finite numbers — put
 *   every number in the middle step; so does one number alone that is the
 *   middle.
 * - A number that is NaN or infinite is no number: Unset.
 *
 * @packageDocumentation
 */

import { FloatType, compareFor } from "@elaraai/east";
import { drawsDomain } from "@elaraai/east-ui/internal";
import { SCALE_STEPS, equalStep } from "@elaraai/east-ui-components/internal";
import { schemeToken, type Hue, type Paint } from "./colors.js";
import type { RangeBy } from "./join.js";

/** A range's least and greatest. */
export interface Ends {
    readonly min: number;
    readonly max: number;
}

/** The ends a person changed: each alone, the other still the app's or the record's. */
export interface ChosenEnds {
    readonly from?: number | undefined;
    readonly to?: number | undefined;
}

/**
 * Where a range's steps run.
 *
 * @property low - The first step's start
 * @property high - The last step's end
 * @property draws - Whether they are apart: every number is in the middle step where not
 */
export interface StepScale {
    readonly low: number;
    readonly high: number;
    readonly draws: boolean;
}

const compareNumbers = compareFor(FloatType);

/** The step of every number of a range that draws no scale. */
export const MIDDLE_STEP = Math.floor(SCALE_STEPS / 2);

/**
 * The ends of a range several kinds hold: the lowest of their lows and the
 * highest of their highs, each the app's where it gives one, else what the
 * kind's slice answered.
 *
 * @param by - The colouring
 * @param found - What each part that asks was answered, in the parts' order: its ends, or `undefined` for a field no row
 *   holds a number of, and for a part that asks nothing
 * @returns The ends; `undefined` where no kind has both
 */
export function joinedEnds(by: RangeBy, found: readonly (Ends | undefined)[]): Ends | undefined {
    const held = by.parts.flatMap((part, i): Ends[] => {
        const min = part.min ?? found[i]?.min, max = part.max ?? found[i]?.max;
        return min === undefined || max === undefined ? [] : [{ min, max }];
    });
    const [first, ...rest] = held;
    return first === undefined ? undefined : rest.reduce<Ends>((ends, { min, max }) => ({
        min: compareNumbers(min, ends.min) < 0 ? min : ends.min,
        max: compareNumbers(max, ends.max) > 0 ? max : ends.max,
    }), first);
}

/**
 * A range's ends with a person's own over them. Their ends stand only while
 * they draw a scale, each on its own side of the middle: where the record's
 * other end has moved past one, the range's own stand.
 *
 * @param ends - The range's ends
 * @param middle - Its middle, where it has one
 * @param chosen - The ends the person changed
 * @returns The ends to draw by
 */
export function chosenEnds(ends: Ends, middle: number | undefined, chosen: ChosenEnds | undefined): Ends {
    if (chosen === undefined || (chosen.from === undefined && chosen.to === undefined)) return ends;
    const own = { min: chosen.from ?? ends.min, max: chosen.to ?? ends.max };
    const beside = (end: keyof ChosenEnds) => chosen[end] === undefined || besideMiddle(end, chosen[end], middle);
    return takesEnds(own) && beside("from") && beside("to") ? own : ends;
}

/**
 * Whether a range may run between two ends: both finite, the least below the
 * greatest.
 *
 * @param ends - The ends
 * @returns Whether it may
 */
export const takesEnds = ({ min, max }: Ends): boolean => drawsDomain(min, max);

/**
 * Whether an end a person gives is on its own side of a range's middle: From
 * at most that, and To at least. The record's own ends may both be past it.
 *
 * @param end - Which end
 * @param value - What they give it
 * @param middle - The range's middle, where it has one
 * @returns Whether it is
 */
export const besideMiddle = (end: keyof ChosenEnds, value: number, middle: number | undefined): boolean =>
    middle === undefined || (end === "from" ? value <= middle : value >= middle);

/**
 * Where a range's steps run: between its ends, or, where it has a middle, as
 * far either way of that as the further end.
 *
 * @param ends - The range's ends
 * @param middle - Its middle
 * @returns Its steps
 */
export function stepScale({ min, max }: Ends, middle: number | undefined): StepScale {
    if (middle === undefined || min > max) return { low: min, high: max, draws: drawsDomain(min, max) };
    const reach = Math.max(Math.abs(middle - min), Math.abs(max - middle));
    const low = middle - reach, high = middle + reach;
    return drawsDomain(low, high) ? { low, high, draws: true } : { low: min, high: max, draws: false };
}

/**
 * The step a number is in.
 *
 * @param scale - The steps
 * @param value - The number, finite
 * @returns The step, 0 for the lowest
 */
export const stepAt = ({ low, high, draws }: StepScale, value: number): number => (draws ? equalStep(value, low, high) : MIDDLE_STEP);

/** What a step is drawn with: its fill, and the whole colour its line takes. */
export interface StepPaint extends Paint {
    /** The colour of a line in the step's own colour: an app's own range's; `undefined` for one whose lines are the brand's. */
    readonly line: Hue | undefined;
}

/** The heat ramp: paper's ink on its two darkest. */
const HEAT: readonly StepPaint[] = [1, 2, 3, 4, 5].map((step) => ({ hue: `heat.${step}`, ink: step > 3 ? "bg.surface" : "fg", line: undefined }));

/** How much of one colour each step holds, in percent: faint to strong. */
const ONE_COLOR = [12, 21, 30, 39, 48] as const;
/** How much of a colour the far and the near step of its side hold, where two colours meet. */
const FAR = 48, NEAR = 28;
/** How much of each colour a step holds where three are named. */
const THREE_COLORS = 48;

/** Two colours meeting at a neutral step. */
const meeting = (low: string, high: string, own: boolean): StepPaint[] => [
    { hue: low, share: FAR, ink: "fg", line: own ? low : undefined },
    { hue: low, share: NEAR, ink: "fg", line: own ? low : undefined },
    { hue: "bg.subtle", ink: "fg", line: own ? "border.strong" : undefined },
    { hue: high, share: NEAR, ink: "fg", line: own ? high : undefined },
    { hue: high, share: FAR, ink: "fg", line: own ? high : undefined },
];

/**
 * What a range's five steps are drawn with, low to high: the heat ramp, or
 * orange and blue around a middle; the app's one colour, faint to strong; its
 * two, meeting at a neutral step; or its three, each through the next.
 *
 * @param by - The colouring
 * @returns The five steps' paints
 */
export function stepPaints(by: RangeBy): readonly StepPaint[] {
    const [first, second, third] = by.colors.map(schemeToken);
    if (first === undefined) return by.middle === undefined ? HEAT : meeting(schemeToken("orange"), schemeToken("blue"), false);
    if (second === undefined) return ONE_COLOR.map((share) => ({ hue: first, share, ink: "fg", line: first }));
    if (third === undefined) return meeting(first, second, true);
    const through: readonly Hue[] = [first, { between: [first, second] }, second, { between: [second, third] }, third];
    return through.map((hue) => ({ hue, share: THREE_COLORS, ink: "fg", line: hue }));
}
