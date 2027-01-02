/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A range's words: what its legend says each step holds, and a number in the
 * words that agree with it.
 *
 * - A step is said by its bounds, the first and the last by one of them: `< 2`,
 *   `2–3.5`, `3.5–5`, `5–6.5`, `≥ 6.5`. A step holds its lower bound and not
 *   its upper one.
 * - They print in the range's format, with enough decimals to show two figures
 *   of a step's width, so no two print alike. A bound that falls between two
 *   such numbers is said as the one over it, the least of them the step holds:
 *   so a number printed as finely is in the step that says it holds it.
 * - Whole numbers' steps name the numbers they hold: `≤ 29,999`,
 *   `30,000–59,999`, `≥ 120,000`, one number alone by itself. A step that holds
 *   none has no entry.
 * - A unit's word stands at the two ends alone. Where a bound is below zero,
 *   `to` takes the dash's place along the whole range.
 * - A format that shortens (`1.5K`) is kept where it tells each bound from the
 *   numbers beside it, else the number is printed in full.
 *
 * @packageDocumentation
 */

import { none, some, variant, type option } from "@elaraai/east";
import { formatters as formattersIn, type Formatters, type TickFormatOpt } from "@elaraai/east-ui-components";
import { SCALE_STEPS } from "@elaraai/east-ui-components/internal";
import { MIDDLE_STEP, stepAt, type Ends, type StepScale } from "./range.js";

/** A step that has an entry in the legend: which, and what it says. */
export interface StepEntry {
    readonly step: number;
    readonly words: string;
}

/** A range's words. */
export interface RangeWords {
    /** The steps with an entry, low to high. */
    readonly entries: readonly StepEntry[];
    /** A number in words that agree with the entries: as its format prints it, and finer or as its step's own bound where that would read as another step's. */
    readonly say: (value: number) => string;
    /** The unit's word, where the format has one. */
    readonly unit: string | undefined;
}

/** What a range's words are worked out of. */
export interface RangeWordsInput {
    /** Its steps. */
    readonly scale: StepScale;
    /** Its ends, as they are given: what it says where it has no scale. */
    readonly ends: Ends;
    /** Whether its numbers are whole. */
    readonly whole: boolean;
    /** How its numbers print. */
    readonly format: TickFormatOpt;
    readonly formatters: Formatters;
}

/** The most decimals a plain number, or one with a unit, prints with no digits asked for (`Intl.NumberFormat`'s own). */
const PLAIN_DECIMALS = 3;
/** How many decimals a percentage's own digits are short of its fraction's: 0.42 is 42%. */
const PERCENT_SHIFT = 2;
/** The most decimals `Intl.NumberFormat` takes. */
const MOST_DECIMALS = 100;
/** How many decimals a Float's digits run to past its first figure. */
const FLOAT_FIGURES = 17;

/** What a format does to a number's decimals is asked in one language: how many it prints, and how it rounds, is the same in each. */
const ASKED = formattersIn("en-US");

/** A plain number to so many decimals at most. */
const plain = (decimals: number): TickFormatOpt =>
    variant("number", { minimumFractionDigits: none, maximumFractionDigits: some(BigInt(Math.min(MOST_DECIMALS, decimals))), signDisplay: none });

/** A format that shortens a number, or is none for one: it says nothing of a number's decimals. */
const shortens = (format: TickFormatOpt): boolean => format !== undefined
    && !(["number", "percent", "unit"].includes(format.type) || (format.type === "currency" && format.value.compact.type === "none"));

/** The format a number prints whole in: its own, or for one that shortens it, the same with nothing shortened. */
const inFull = (format: TickFormatOpt): TickFormatOpt => format === undefined || !shortens(format) ? format
    : format.type === "currency" ? variant("currency", { ...format.value, compact: none, maximumFractionDigits: none, minimumFractionDigits: none }) : undefined;

/** An optional count of digits as a number. */
const digits = (given: option<bigint>): number | undefined => (given.type === "some" ? Number(given.value) : undefined);

/** The most decimals a format prints of a number: of the fraction, for a percentage. */
function decimalsOf(format: TickFormatOpt): number {
    switch (format?.type) {
        case "number": case "unit": return digits(format.value.maximumFractionDigits) ?? Math.max(PLAIN_DECIMALS, digits(format.value.minimumFractionDigits) ?? 0);
        case "percent": return (digits(format.value.maximumFractionDigits) ?? digits(format.value.minimumFractionDigits) ?? 0) + PERCENT_SHIFT;
        // A currency has decimals of its own, which a zero prints.
        case "currency": return digits(format.value.maximumFractionDigits) ?? /0\.(0+)/.exec(ASKED.value(0, format))?.[1]?.length ?? 0;
        default: return PLAIN_DECIMALS;
    }
}

/** A format that prints as many decimals of a number as are asked for, where its own are fewer. */
function atLeast(format: TickFormatOpt, decimals: number): TickFormatOpt {
    if (decimals <= decimalsOf(format)) return format;
    const most = some(BigInt(Math.min(MOST_DECIMALS, decimals)));
    switch (format?.type) {
        case "number": return variant("number", { ...format.value, maximumFractionDigits: most });
        case "unit": return variant("unit", { ...format.value, maximumFractionDigits: most });
        case "currency": return variant("currency", { ...format.value, maximumFractionDigits: most });
        case "percent": return variant("percent", { ...format.value, maximumFractionDigits: some(BigInt(Math.min(MOST_DECIMALS, decimals - PERCENT_SHIFT))) });
        default: return plain(decimals);
    }
}

/** A format without its unit's word: what a bound between the two ends prints in. */
const bare = (format: TickFormatOpt): TickFormatOpt => format?.type !== "unit" ? format : variant("number", {
    minimumFractionDigits: format.value.minimumFractionDigits, maximumFractionDigits: format.value.maximumFractionDigits, signDisplay: format.value.signDisplay,
});

/** A unit's word, as its format prints it beside several. */
function unitOf(format: TickFormatOpt, formatters: Formatters): string | undefined {
    if (format?.type !== "unit") return undefined;
    return formatters.value(2, format).replace(formatters.value(2, bare(format)), "").trim();
}

/** The number a count of a power of ten's parts is: whole parts divided, so it is the Float its digits read as. */
const onGrid = (count: number, decimals: number): number => (decimals >= 0 ? count / 10 ** decimals : count * 10 ** -decimals);

/** The least number with so many decimals a step holds: the bound the legend says it starts at. */
function startOf(scale: StepScale, step: number, decimals: number): number {
    const start = scale.low + (step * (scale.high - scale.low)) / SCALE_STEPS;
    let count = Math.round(decimals >= 0 ? start * 10 ** decimals : start / 10 ** -decimals);
    if (stepAt(scale, onGrid(count, decimals)) < step) count++;
    return onGrid(count, decimals);
}

/** The steps past the first: each starts at a bound. */
const LATER = Array.from({ length: SCALE_STEPS - 1 }, (_, i) => i + 1);

/** How a range's bounds are said: the least number each step past the first holds, and how a number of theirs prints. */
interface Bounds {
    readonly starts: readonly number[];
    readonly format: TickFormatOpt;
}

/** A range's bounds, as finely as two figures of a step's width — and as its format prints them where that says them exactly. */
function boundsOf({ scale, whole, format, formatters }: RangeWordsInput): Bounds {
    const first = Math.floor(Math.log10((scale.high - scale.low) / SCALE_STEPS));
    const two = Math.min(MOST_DECIMALS, 1 - first);
    if (shortens(format)) {
        // Kept where it tells each bound from the numbers beside it: a whole number's from the next, any other's as finely as it is said.
        const at = whole ? 0 : two, starts = LATER.map((step) => startOf(scale, step, at));
        const said = (n: number) => formatters.value(n, format);
        const tells = (n: number) => said(n) !== said(n - onGrid(1, at)) && said(n) !== said(n + onGrid(1, at));
        if (starts.every((start) => tells(start) && (!whole || tells(start - 1)))) return { starts, format };
    }
    const full = inFull(format);
    if (whole) return { starts: LATER.map((step) => startOf(scale, step, 0)), format: full };
    const least = Math.max(0, two), most = decimalsOf(full);
    const exact = (decimals: number) => LATER.every((step) => {
        const start = scale.low + (step * (scale.high - scale.low)) / SCALE_STEPS;
        return Math.abs(startOf(scale, step, decimals) - start) <= Math.abs(start) * 1e-12;
    });
    let decimals = least;
    while (decimals < most && !exact(decimals)) decimals++;
    if (!exact(decimals)) decimals = least;
    return { starts: LATER.map((step) => startOf(scale, step, decimals)), format: atLeast(full, decimals) };
}

/** A number as its format rounds it: read off what is printed, as 0.35 prints 0.4 and JavaScript's own `toFixed` makes it 0.3. */
const rounded = (value: number, decimals: number): number => Number(ASKED.value(value, plain(decimals)).replaceAll(ASKED.separators.group, ""));

/**
 * A range's words (see the module docs).
 *
 * @param input - Its steps, its ends, its format, and the viewer's formatters
 * @returns Its entries, how a number is said beside them, and its unit
 */
export function rangeWords(input: RangeWordsInput): RangeWords {
    const { scale, ends, whole, format, formatters } = input;
    const full = inFull(format), unit = unitOf(format, formatters);
    if (!scale.draws) {
        // One entry, whichever number: the one they all are, or the ends as they are given.
        const say = (value: number) => formatters.value(value, full);
        const same = Object.is(ends.min, ends.max);
        const words = same ? say(ends.min) : `${formatters.value(ends.min, bare(full))}${ends.min < 0 || ends.max < 0 ? " to " : "–"}${say(ends.max)}`;
        return { entries: [{ step: MIDDLE_STEP, words }], say, unit };
    }
    const { starts, format: printed } = boundsOf(input);
    const dash = starts.some((start) => start < 0) ? " to " : "–";
    const at = (n: number, end: boolean) => formatters.value(n, end ? printed : bare(printed));
    const entries: StepEntry[] = [];
    if (whole) {
        // Each step's first number and its last: the first's, the scale's own start; the last's, whatever is past it.
        const firsts = [Math.ceil(scale.low), ...starts];
        const held = firsts.map((first, step) => ({ step, first, last: step === SCALE_STEPS - 1 ? undefined : firsts[step + 1]! - 1 }))
            .filter(({ first, last }) => last === undefined || last >= first);
        held.forEach(({ step, first, last }, i) => {
            const end = i === 0 || i === held.length - 1;
            entries.push({ step, words: last === undefined ? `≥ ${at(first, end)}` : last === first ? at(first, end)
                : step === 0 ? `≤ ${at(last, end)}` : `${at(first, false)}${dash}${at(last, end)}` });
        });
    } else {
        entries.push({ step: 0, words: `< ${at(starts[0]!, true)}` });
        for (const step of LATER) {
            const start = starts[step - 1]!, next = starts[step];
            entries.push({ step, words: next === undefined ? `≥ ${at(start, true)}` : `${at(start, false)}${dash}${at(next, false)}` });
        }
    }
    const own = decimalsOf(full);
    // The step a number reads as being in, by the bounds the legend says.
    const reads = (n: number) => starts.filter((start) => n >= start).length;
    const say = (value: number): string => {
        const step = stepAt(scale, value);
        if (reads(rounded(value, own)) === step) return formatters.value(value, full);
        // Under the bound its step is said to start at, by less than the legend's own rounding: said as the legend says the bound.
        if (reads(value) < step) return formatters.value(starts[step - 1]!, printed);
        // Rounded up to the next step's bound: as finely as it takes to read under it.
        let decimals = own;
        while (decimals < FLOAT_FIGURES && reads(rounded(value, decimals)) !== step) decimals++;
        return formatters.value(value, atLeast(full, decimals));
    };
    return { entries, say, unit };
}
