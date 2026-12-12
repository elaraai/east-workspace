/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Studio chart's measure axis (#1671, TIL-5): three ticks — its start, its
 * middle and its end — on a step a reader takes in at a glance, over a domain
 * that holds every value drawn, unless its author set its bounds (#1960). A mark filled from a baseline — a column, a
 * bar, an area — starts at zero; a line and a scatter's points start at zero
 * only where their values lie near it, and else over their own extent, so a
 * series of 68k to 115k reads on 60k, 90k and 120k. Where its numbers say no
 * finer than a unit — a share's whole percents — its step is a whole number
 * of them, so no tick prints rounded and no two print alike.
 *
 * Its author may set either bound, whether it starts at zero and how many
 * ticks it draws (#1960): a bound set holds whatever the values, and zero never
 * moves it.
 *
 * A number along x — a line's, an area's or a combo's x that groups by a
 * number (#1960) — is an axis of another kind ({@link spanTicks}): its ends
 * are its values' own, so a line runs edge to edge as it does over dates, and
 * its ticks stand inside them on a clean step.
 *
 * It imports neither React nor the renderers.
 *
 * @packageDocumentation
 */

/** The steps a tick may be, of each power of ten: what three or four ticks read cleanly on. */
const STEPS: readonly number[] = [1, 2, 2.5, 3, 5, 10];
/** The steps a tick along a number x axis may be, of each power of ten: what a row of many ticks reads cleanly on. */
const SPAN_STEPS: readonly number[] = [1, 2, 5];
/** The most ticks a number x axis draws unless its author says: what its settings allow, which its renderer thins to its width. */
const SPAN_MOST = 10;

/**
 * An axis's domain and its ticks.
 *
 * @property min - The domain's start: a measure axis's first tick
 * @property max - The domain's end: a measure axis's last tick
 * @property ticks - The ticks: a measure axis's evenly spaced from the start to the end, a number x axis's a clean step apart inside them
 */
export interface AxisTicks {
    /** The domain's start: a measure axis's first tick. */
    readonly min: number;
    /** The domain's end: a measure axis's last tick. */
    readonly max: number;
    /** The ticks: a measure axis's evenly spaced from the start to the end, a number x axis's a clean step apart inside them. */
    readonly ticks: readonly number[];
}

/**
 * Whether a measure axis holds zero (#1960).
 *
 * @property always - Always: a mark filled from zero, or an author's `include`
 * @property near - Where the values start within half their own range of it: a line's and a point's, unless set
 * @property never - Never: an author's `omit`
 */
export type AxisZero = "always" | "near" | "never";

/**
 * The bounds an author set of a measure axis (#1960): each one left out is
 * worked out from the values.
 *
 * @property least - Its least value
 * @property greatest - Its greatest value
 */
export interface AxisSet {
    /** Its least value; worked out from the values unless given. */
    readonly least?: number;
    /** Its greatest value; worked out from the values unless given. */
    readonly greatest?: number;
}

/** A tick as it is meant: the float arithmetic of its step taken off. */
function clean(n: number): number {
    return Number(n.toPrecision(12));
}

/** Whether two ticks are one, the float arithmetic of their steps taken off. */
function sameTick(a: number, b: number): boolean {
    return clean(a) === clean(b);
}

/**
 * An axis's domain and ticks over the values it measures.
 *
 * @param min - The least value drawn
 * @param max - The greatest value drawn
 * @param zero - Whether the axis holds zero: always, near the values, or never
 * @param intervals - How many steps the ticks make: one fewer than the ticks; 2 unless given
 * @param unit - The least its ticks' numbers say apart — 0.01 for whole percents — which its step is a whole number of; 0, unless given, for any step
 * @param set - The bounds its author set (#1960); none unless given
 * @returns The domain and its ticks
 *
 * @remarks
 * - The axis holds zero when `zero` is `always`, and, when it is `near`,
 *   where the values start within half their own range of it: 3k to 58k reads
 *   from zero, 68k to 115k does not. `never` holds it only where the values
 *   reach it. Zero never moves a bound that is set.
 * - Both bounds set, the domain is exactly theirs, its ticks evenly spaced
 *   across it. A least not under its greatest is as though neither were set.
 * - One bound set, it is the domain's end on its side; the other end is the
 *   first tick past the values on the smallest step that reaches them from
 *   it. Where every value lies past the bound set, the other end is a step
 *   from it, as one value alone's is. A bound set where the axis the values
 *   draw already ends is that axis, whole: setting a bound to the tick the
 *   axis shows changes nothing it draws. Where zero is the values' own end
 *   on the other side — a filled mark's, or values that lie near it — the
 *   domain runs from zero to the bound exactly, its ticks evenly across it:
 *   an axis that starts at zero never starts past it.
 * - The step is the smallest of 1, 2, 2.5, 3, 5 and 10 times a power of ten
 *   whose ticks, started on a multiple of it at or under the least value,
 *   reach the greatest.
 * - No values, or one value alone, are given a domain about it of one step.
 * - With a unit, the step is a whole number of it: margins of 19.3% to 19.6%
 *   read on 19%, 20% and 21%, never on three ticks that each print `19%`;
 *   and 15% to 20% on 15%, 18% and 21%, never through 17.5%.
 */
export function axisTicks(min: number, max: number, zero: AxisZero, intervals = 2, unit = 0, set: AxisSet = {}): AxisTicks {
    let least = set.least !== undefined && Number.isFinite(set.least) ? set.least : undefined;
    let greatest = set.greatest !== undefined && Number.isFinite(set.greatest) ? set.greatest : undefined;
    // A pair that does not hold is no setting at all.
    if (least !== undefined && greatest !== undefined && !(least < greatest)) [least, greatest] = [undefined, undefined];
    // Both set: exactly the author's domain, its ticks evenly across it.
    if (least !== undefined && greatest !== undefined) return evenTicks(least, greatest, intervals);
    // One set where the axis the values draw already stands: that axis, so pinning a bound changes nothing drawn.
    if (least !== undefined || greatest !== undefined) {
        const free = axisTicks(min, max, zero, intervals, unit);
        if (least !== undefined ? sameTick(free.min, least) : sameTick(free.max, greatest!)) return free;
    }
    let lo = Number.isFinite(min) ? min : 0;
    let hi = Number.isFinite(max) ? max : 0;
    if (lo > hi) [lo, hi] = [hi, lo];
    const range = hi - lo;
    // Zero belongs on the axis of a mark filled from it, and of values that lie near it — unless its author says never.
    if (zero === "always" || (zero === "near" && lo >= 0 && lo <= range / 2)) lo = Math.min(0, lo);
    if (zero === "always" || (zero === "near" && hi <= 0 && -hi <= range / 2)) hi = Math.max(0, hi);
    // One set, and zero the values' own end on the other side: from zero to it exactly, as both set are — a clean step
    // counted out from the bound would pass zero, and an axis that starts at zero would start under it.
    if (greatest !== undefined && lo === 0 && greatest > 0) return evenTicks(0, greatest, intervals);
    if (least !== undefined && hi === 0 && least < 0) return evenTicks(least, 0, intervals);
    // One set: that end pinned, the other the first tick past the values — a step from it where every value lies past it.
    if (least !== undefined) {
        const reach = hi > least ? hi : least === 0 ? 1 : least + Math.abs(least);
        const step = stepOver(reach - least, intervals, unit);
        const ticks = Array.from({ length: intervals + 1 }, (_, i) => clean(least + i * step));
        return { min: least, max: ticks[intervals]!, ticks };
    }
    if (greatest !== undefined) {
        const reach = lo < greatest ? lo : greatest === 0 ? -1 : greatest - Math.abs(greatest);
        const step = stepOver(greatest - reach, intervals, unit);
        const ticks = Array.from({ length: intervals + 1 }, (_, i) => clean(greatest - (intervals - i) * step));
        return { min: ticks[0]!, max: greatest, ticks };
    }
    // One value alone: a step above it, from zero where it is one.
    if (hi === lo) hi = lo === 0 ? 1 : lo + Math.abs(lo);
    const power = 10 ** Math.floor(Math.log10(Math.max((hi - lo) / intervals, unit)));
    for (const scale of [power, power * 10]) {
        for (const multiple of STEPS) {
            const step = multiple * scale;
            // A step its numbers cannot say: not a whole number of their unit.
            if (unit > 0 && Math.abs(step / unit - Math.round(step / unit)) > 1e-9) continue;
            // The float's own error is no step short either way: 0.15 over 0.025 is 5.999…, and starts on its sixth step.
            const start = Math.floor(lo / step + 1e-9) * step;
            // The float's own error is no shortfall: a billionth of a step.
            if (start + intervals * step >= hi - step * 1e-9) {
                const ticks = Array.from({ length: intervals + 1 }, (_, i) => clean(start + i * step));
                return { min: ticks[0]!, max: ticks[intervals]!, ticks };
            }
        }
    }
    // Unreachable: ten times the power's step always reaches. Kept total.
    return { min: lo, max: hi, ticks: Array.from({ length: intervals + 1 }, (_, i) => clean(lo + (i * (hi - lo)) / intervals)) };
}

/** A domain's ticks evenly across it (#1960): its ends exactly, the float arithmetic of the steps between them taken off. */
function evenTicks(from: number, to: number, intervals: number): AxisTicks {
    const ticks = Array.from({ length: intervals + 1 }, (_, i) => (i === intervals ? to : clean(from + (i * (to - from)) / intervals)));
    return { min: from, max: to, ticks };
}

/**
 * The smallest step of 1, 2, 2.5, 3, 5 and 10 times a power of ten — a whole
 * number of `unit`, where one is given — whose `intervals` steps cover `span`
 * (#1960): what an axis pinned at one bound counts its ticks out from it on.
 */
function stepOver(span: number, intervals: number, unit: number): number {
    const power = 10 ** Math.floor(Math.log10(Math.max(span / intervals, unit)));
    for (const scale of [power, power * 10]) {
        for (const multiple of STEPS) {
            const step = multiple * scale;
            if (unit > 0 && Math.abs(step / unit - Math.round(step / unit)) > 1e-9) continue;
            // The float's own error is no shortfall: a billionth of a step.
            if (intervals * step >= span - step * 1e-9) return step;
        }
    }
    // Unreachable: ten times the power's step always covers it. Kept total.
    return span / intervals;
}

/**
 * A number x axis's domain and ticks (#1960): what a line, an area or a combo
 * draws along an x that groups by a number.
 *
 * @param min - The least value along it
 * @param max - The greatest value along it
 * @param zero - Whether it holds zero: `always` runs it from zero; `near` and `never` leave it over its values
 * @param most - The most ticks it draws, held to 2–10; 10 unless given
 * @param unit - The least its ticks say apart — 1 for whole numbers — which its step is a whole number of; 0, unless given, for any step
 * @param set - The ends its author set; none unless given
 * @returns The domain — its two ends — and the ticks inside it
 *
 * @remarks
 * - Its ends are its values' least and greatest, exactly: a line runs edge
 *   to edge, as it does over dates. A measure axis's are its first and last
 *   tick ({@link axisTicks}).
 * - An end set holds whatever the values, and zero never moves it. A least
 *   not under its greatest is as though neither were set.
 * - Where its ends meet — one value alone, or an end set past every value —
 *   the other end stands one unit from it; with no unit, as far again as the
 *   value is from zero, and 1 from zero.
 * - Its ticks are the multiples inside the domain of the smallest step of 1,
 *   2 and 5 times a power of ten — a whole number of `unit` — that makes no
 *   more than `most` of them: 2 to 14 reads on 2, 4 … 14, and 0 to 23 on 0,
 *   5 … 20. A domain no multiple of such a step lies in is ticked at its ends.
 */
export function spanTicks(min: number, max: number, zero: AxisZero, most = SPAN_MOST, unit = 0, set: AxisSet = {}): AxisTicks {
    let least = set.least !== undefined && Number.isFinite(set.least) ? set.least : undefined;
    let greatest = set.greatest !== undefined && Number.isFinite(set.greatest) ? set.greatest : undefined;
    // A pair that does not hold is no setting at all.
    if (least !== undefined && greatest !== undefined && !(least < greatest)) [least, greatest] = [undefined, undefined];
    let lo = Number.isFinite(min) ? min : 0;
    let hi = Number.isFinite(max) ? max : 0;
    if (lo > hi) [lo, hi] = [hi, lo];
    if (zero === "always") [lo, hi] = [Math.min(0, lo), Math.max(0, hi)];
    if (least !== undefined) lo = least;
    if (greatest !== undefined) hi = greatest;
    // Its ends meet: the end its author did not set stands a unit from the other.
    if (!(lo < hi)) {
        const from = greatest !== undefined && least === undefined ? hi : lo;
        const pad = unit > 0 ? unit : from === 0 ? 1 : Math.abs(from);
        if (greatest !== undefined && least === undefined) lo = hi - pad;
        else hi = lo + pad;
    }
    const count = Math.min(SPAN_MOST, Math.max(2, Math.floor(Number.isFinite(most) ? most : SPAN_MOST)));
    const span = hi - lo;
    // No step under one that could make so few: from the power of ten under it, upward.
    const power = 10 ** Math.floor(Math.log10(Math.max(span / (count + 1), unit)));
    // A step as wide as the domain holds two multiples at most, so the search ends within two powers past it.
    for (let scale = power; scale <= span * 100; scale *= 10) {
        for (const multiple of SPAN_STEPS) {
            const step = multiple * scale;
            // A step its numbers cannot say: not a whole number of their unit.
            if (unit > 0 && Math.abs(step / unit - Math.round(step / unit)) > 1e-9) continue;
            // The float's own error is no step short either way.
            const first = Math.ceil(lo / step - 1e-9) * step;
            const held = first > hi + step * 1e-9 ? 0 : Math.floor((hi - first) / step + 1e-9) + 1;
            if (held > count) continue;
            if (held === 0) return { min: lo, max: hi, ticks: [lo, hi] };
            return { min: lo, max: hi, ticks: Array.from({ length: held }, (_, i) => clean(first + i * step)) };
        }
    }
    // Unreachable: a step as wide as the domain holds two at most. Kept total.
    return { min: lo, max: hi, ticks: [lo, hi] };
}
