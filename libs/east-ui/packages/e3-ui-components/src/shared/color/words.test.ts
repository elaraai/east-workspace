/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * No DOM is under test: what it reads loads east-ui-components' entry, which needs one as it loads.
 *
 * A range's words (`words.ts`): what each step says it holds, in every format
 * a field may print in, and that every number is said as one of the step it is
 * drawn in.
 */

import { describe, expect, test } from "vitest";
import { none, some, variant } from "@elaraai/east";
import { formatters, type TickFormatOpt } from "@elaraai/east-ui-components";
import { stepAt, stepScale } from "./range.js";
import { rangeWords, type RangeWords } from "./words.js";

const EN = formatters("en-US");

const decimals = (most?: number, least?: number) => ({
    minimumFractionDigits: least === undefined ? none : some(BigInt(least)), maximumFractionDigits: most === undefined ? none : some(BigInt(most)),
});
const numbers = (most?: number, least?: number): TickFormatOpt => variant("number", { ...decimals(most, least), signDisplay: none });
const unit = (name: string, most?: number): TickFormatOpt => variant("unit", { unit: variant(name, null), display: some(variant("short", null)), ...decimals(most), signDisplay: none }) as TickFormatOpt;
const percent = (most?: number): TickFormatOpt => variant("percent", { ...decimals(most), signDisplay: none });
const money = (compact = false): TickFormatOpt => variant("currency", { currency: variant("USD", null), display: none, compact: compact ? some(variant("short", null)) : none, ...decimals() }) as TickFormatOpt;
const compact: TickFormatOpt = variant("compact", { display: none }) as TickFormatOpt;

interface Given { readonly whole?: boolean; readonly format?: TickFormatOpt; readonly middle?: number; readonly formatters?: typeof EN }
const wordsOf = (min: number, max: number, { whole = false, format, middle, formatters: f = EN }: Given = {}): RangeWords => {
    const ends = { min, max };
    return rangeWords({ scale: stepScale(ends, middle), ends, whole, format, formatters: f });
};
const said = (words: RangeWords) => words.entries.map(({ words: one }) => one);

describe("a number's steps", () => {
    test("are said by their bounds, the unit at the two ends alone", () => {
        const words = wordsOf(0.5, 8, { format: unit("hour") });
        expect([said(words), words.unit]).toEqual([["< 2 hr", "2–3.5", "3.5–5", "5–6.5", "≥ 6.5 hr"], "hr"]);
        expect(wordsOf(0, 5).unit).toBeUndefined();
    });
    test("print as finely as tells them apart: two figures of a step's width, or the format's own where that says them exactly", () => {
        expect(said(wordsOf(0, 1))).toEqual(["< 0.2", "0.2–0.4", "0.4–0.6", "0.6–0.8", "≥ 0.8"]);
        expect(said(wordsOf(0, 0.01))).toEqual(["< 0.002", "0.002–0.004", "0.004–0.006", "0.006–0.008", "≥ 0.008"]);
        expect(said(wordsOf(0, 0.1, { format: numbers(0) }))).toEqual(["< 0.02", "0.02–0.04", "0.04–0.06", "0.06–0.08", "≥ 0.08"]);
        // A third of ten: two figures, and no more, though the format would print three.
        expect(said(wordsOf(0, 10 / 3 * 5))).toEqual(["< 3.4", "3.4–6.7", "6.7–10", "10–13.4", "≥ 13.4"]);
        // An eighth is exact at three decimals, which a plain number prints.
        expect(said(wordsOf(0, 0.625 * 5))).toEqual(["< 0.625", "0.625–1.25", "1.25–1.875", "1.875–2.5", "≥ 2.5"]);
    });
    test("coarse or fine, a format's least decimals stand", () => {
        expect(said(wordsOf(0, 10, { format: numbers(2, 2) }))).toEqual(["< 2.00", "2.00–4.00", "4.00–6.00", "6.00–8.00", "≥ 8.00"]);
    });
    test("below zero, `to` takes the dash's place along the whole range", () => {
        expect(said(wordsOf(-10, 10))).toEqual(["< -6", "-6 to -2", "-2 to 2", "2 to 6", "≥ 6"]);
        expect(said(wordsOf(-2, 8, { middle: 0 }))).toEqual(["< -4.8", "-4.8 to -1.6", "-1.6 to 1.6", "1.6 to 4.8", "≥ 4.8"]);
        // Every number over its middle, which the steps are still centred on.
        expect(said(wordsOf(1, 9, { middle: 0 }))).toEqual(["< -5.4", "-5.4 to -1.8", "-1.8 to 1.8", "1.8 to 5.4", "≥ 5.4"]);
        expect(said(wordsOf(1, 9, { middle: 0, whole: true }))).toEqual(["≤ -6", "-5 to -2", "-1 to 1", "2 to 5", "≥ 6"]);
        // Its least is below zero, and none of its bounds is.
        expect(said(wordsOf(-1, 9))).toEqual(["< 1", "1–3", "3–5", "5–7", "≥ 7"]);
    });
    test("a share and money print whole, in their own signs", () => {
        expect(said(wordsOf(0, 1, { format: percent() }))).toEqual(["< 20%", "20%–40%", "40%–60%", "60%–80%", "≥ 80%"]);
        expect(said(wordsOf(0, 0.01, { format: percent() }))).toEqual(["< 0.2%", "0.2%–0.4%", "0.4%–0.6%", "0.6%–0.8%", "≥ 0.8%"]);
        expect(said(wordsOf(0, 500, { format: money() }))[1]).toBe(`${EN.value(100, money())}–${EN.value(200, money())}`);
    });
    test("in another language, its own separators", () => {
        expect(said(wordsOf(0.5, 8, { formatters: formatters("de-DE") }))).toEqual(["< 2", "2–3,5", "3,5–5", "5–6,5", "≥ 6,5"]);
    });
});

describe("a whole number's steps", () => {
    const whole = (min: number, max: number, format?: TickFormatOpt) => said(wordsOf(min, max, { whole: true, format }));
    test("name the whole numbers they hold", () => {
        const grouped = variant("number", { ...decimals(0), signDisplay: none }) as TickFormatOpt;
        expect(whole(0, 150000, grouped)).toEqual([`≤ ${EN.value(29999, grouped)}`, `${EN.value(30000, grouped)}–${EN.value(59999, grouped)}`,
            `${EN.value(60000, grouped)}–${EN.value(89999, grouped)}`, `${EN.value(90000, grouped)}–${EN.value(119999, grouped)}`, `≥ ${EN.value(120000, grouped)}`]);
    });
    test("one number alone by itself, and a step that holds none has no entry", () => {
        expect(whole(0, 5)).toEqual(["0", "1", "2", "3", "≥ 4"]);
        // Each 0.6 wide: the second holds no whole number.
        expect(wordsOf(0, 3, { whole: true }).entries).toEqual([{ step: 0, words: "0" }, { step: 1, words: "1" }, { step: 3, words: "2" }, { step: 4, words: "≥ 3" }]);
    });
    test("carry the unit at the first and the last entry", () => {
        expect(whole(1, 11, unit("day"))).toEqual(["≤ 2 days", "3–4", "5–6", "7–8", "≥ 9 days"]);
    });
});

describe("a format that shortens", () => {
    test("is kept where it tells each bound from the numbers beside it", () => {
        expect(said(wordsOf(0, 5000, { format: compact }))).toEqual(["< 1K", "1K–2K", "2K–3K", "3K–4K", "≥ 4K"]);
        expect(said(wordsOf(0, 5_000_000, { format: money(true) }))[0]).toBe(`< ${EN.value(1_000_000, money(true))}`);
    });
    test("else the number is printed in full", () => {
        // 1,200 whole numbers a step: `1.2K` says 1,200 and 1,201 alike.
        for (const words of said(wordsOf(0, 6000, { format: compact, whole: true }))) expect(words).not.toContain("K");
    });
});

describe("ends that draw no scale", () => {
    test("are one entry, on the middle step: the one number, or both as they are given", () => {
        expect(wordsOf(4, 4, { format: unit("hour") }).entries).toEqual([{ step: 2, words: "4 hr" }]);
        expect(wordsOf(4, 0).entries).toEqual([{ step: 2, words: "4–0" }]);
        expect(wordsOf(-4, -8).entries).toEqual([{ step: 2, words: "-4 to -8" }]);
        expect(wordsOf(4, 4, { middle: 4, format: unit("hour") }).entries).toEqual([{ step: 2, words: "4 hr" }]);
        expect(wordsOf(4, 0, { middle: 2 }).entries).toEqual([{ step: 2, words: "4–0" }]);
    });
});

/** Reads an entry's words, in English and plain numbers, as the numbers it says it holds. */
function holds(entries: RangeWords["entries"], printed: string): number[] {
    const n = Number(printed);
    return entries.filter(({ words }) => {
        const under = /^< (.+)$/.exec(words), most = /^≤ (.+)$/.exec(words), least = /^≥ (.+)$/.exec(words), between = /^(-?[\d.]+)(?:–| to )(-?[\d.]+)$/.exec(words);
        if (under) return n < Number(under[1]);
        if (most) return n <= Number(most[1]);
        if (least) return n >= Number(least[1]);
        if (between) return n >= Number(between[1]) && (words.includes("–") || words.includes(" to ")) && n < Number(between[2]);
        return n === Number(words);
    }).map(({ step }) => step);
}

describe("a number beside its legend", () => {
    test("prints as its format does, where that reads as its step's", () => {
        const words = wordsOf(0.5, 8, { format: unit("hour", 1) });
        expect([2, 3.25, 7].map(words.say)).toEqual(["2 hr", EN.value(3.25, unit("hour", 1)), "7 hr"]);
    });
    test("is finer where it would be rounded into the next step", () => {
        const words = wordsOf(0, 10, { format: numbers(0) });
        expect([1.9, 1.96, 1.996, 2.4].map(words.say)).toEqual(["1.9", "1.96", "1.996", "2"]);
        // 0.35 prints 0.4, where JavaScript's own rounding makes it 0.3.
        expect(wordsOf(0, 1, { format: numbers(1) }).say(0.35)).toBe("0.35");
    });
    test("is said as the bound its step starts at, where the legend rounds that bound past it", () => {
        // The third step starts at a third past one, which the legend says as 1.34.
        expect(wordsOf(0, 10 / 3, { format: numbers(0) }).say(4 / 3)).toBe("1.34");
    });
    test("every number, in every range, is said as one its own step says it holds", () => {
        const ranges: readonly (readonly [min: number, max: number, middle?: number])[] = [
            [0, 1], [0, 10], [0.5, 8], [0, 10 / 3], [-3, 7], [-10, -1], [0.001, 0.0173], [12.5, 13], [100, 7919], [-2, 8, 0], [0, 7, 2.2], [1, 9, 0], [5, 5, 0], [1e-7, 3e-7], [1e6, 9.7e6],
        ];
        for (const [min, max, middle] of ranges) {
            for (const format of [undefined, numbers(0), numbers(1), numbers(2), numbers(6)] satisfies TickFormatOpt[]) {
                const ends = { min, max }, scale = stepScale(ends, middle);
                const words = rangeWords({ scale, ends, whole: false, format, formatters: EN });
                const labels = said(words);
                expect(new Set(labels).size, `${min}–${max}`).toBe(labels.length);
                const width = (scale.high - scale.low) / 5;
                // Every start, a hair either side of it, and a walk across the range and past both its ends.
                const values = [0, 1, 2, 3, 4, 5].flatMap((i) => [-1e-3, -1e-7, 0, 1e-7, 1e-3].map((off) => scale.low + (i + off) * width));
                for (let i = -10; i <= 110; i++) values.push(scale.low + ((scale.high - scale.low) * i) / 100);
                for (const value of values) {
                    const printed = words.say(value).replaceAll(",", "");
                    expect(holds(words.entries.map((entry) => ({ ...entry, words: entry.words.replaceAll(",", "") })), printed), `${value} said ${printed} beside ${labels.join(" | ")}`)
                        .toEqual([stepAt(scale, value)]);
                }
            }
        }
    });
    test("every whole number is in the one step whose words name it", () => {
        for (const [min, max] of [[0, 3], [0, 5], [1, 12], [-7, 9], [0, 101], [18, 47]] as const) {
            const scale = stepScale({ min, max }, undefined);
            const { entries } = wordsOf(min, max, { whole: true });
            for (let n = min - 3; n <= max + 3; n++) {
                const held = entries.filter(({ words }) => {
                    const most = /^≤ (.+)$/.exec(words), least = /^≥ (.+)$/.exec(words), between = /^(-?\d+)(?:–| to )(-?\d+)$/.exec(words);
                    return most ? n <= Number(most[1]) : least ? n >= Number(least[1]) : between ? n >= Number(between[1]) && n <= Number(between[2]) : n === Number(words);
                }).map(({ step }) => step);
                // One alone in the first step is said alone, and a lower one, past the range's end, takes its step unsaid.
                expect(held.length === 0 && n < min ? [0] : held, `${n} of ${min}–${max}`).toEqual([stepAt(scale, n)]);
            }
        }
    });
});
