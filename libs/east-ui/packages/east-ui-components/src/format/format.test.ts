/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * One formatter (#850) — the conformance table. Every arm of both format
 * vocabularies, `Format.*` (`TickFormatType`) and `Chart.format.*`
 * (`ValueFormatType`), built by the east-ui factory and compiled, prints
 * through the one interpreter in several locales: a number arm exactly as
 * `Intl` prints it with the options the arm stands for, a date arm through
 * East's own printer. `formatTick` and `tickFormatter` delegate to it, and a
 * shared arm prints the same whichever vocabulary declared it. Dates are UTC
 * whatever the process's timezone.
 */

import { describe, test, expect, afterEach, beforeEach, vi } from "vitest";
import { DateTimeType, East, FloatType, IntegerType, equalFor, printFor, type ExprType } from "@elaraai/east";
import { Chart, Format } from "@elaraai/east-ui";
import type { UnitLiteral } from "@elaraai/east-ui/internal";
import { formatters, formatPattern, parsePattern, tickFormatOf, unitText, type TickFormatOpt, type ValueFormat } from "./index.js";
import { formatTick } from "../typography/numeric/format-tick.js";
import { tickFormatter } from "../charts/spec/tick-format.js";

type Tick = Exclude<TickFormatOpt, undefined>;

/** A factory-built `Format.*` spec, compiled — the value a component receives. */
const tick = (build: () => ExprType<typeof Format.Types.Tick>): Tick =>
    East.compile(East.function([], Format.Types.Tick, build), [])() as Tick;
/** A factory-built `Chart.format.*` spec, compiled. */
const chart = (build: () => ExprType<typeof Chart.Spec.Types.TickFormat>): ValueFormat =>
    East.compile(East.function([], Chart.Spec.Types.TickFormat, build), [])() as ValueFormat;
const tickEqual = equalFor(Format.Types.Tick);

const LOCALES = ["en-US", "de-DE", "fr-FR", "ja-JP"] as const;

/** Monday 29 June 2026, late in the UTC day: a zone east of UTC is already on the 30th. */
const LATE = new Date(Date.UTC(2026, 5, 29, 22, 30));
/** The same day, early: a zone west of UTC is still on the 28th. */
const EARLY = new Date(Date.UTC(2026, 5, 29, 1, 30));
const NEXT_WEEK = new Date(Date.UTC(2026, 6, 6, 9, 0));

// ── Every Format.* arm ──────────────────────────────────────────────────────

const NUMBER = tick(() => Format.Number());
const NUMBER_PINNED = tick(() => Format.Number({ minimumFractionDigits: 2n, maximumFractionDigits: 2n, signDisplay: "always" }));
const EUR = tick(() => Format.Currency({ currency: "EUR" }));
const JPY_CODE = tick(() => Format.Currency({ currency: "JPY", display: "code" }));
const USD_COMPACT = tick(() => Format.Currency({ currency: "USD", compact: "short", maximumFractionDigits: 1n }));
const PERCENT = tick(() => Format.Percent({ maximumFractionDigits: 1n }));
const WHOLE_PERCENT = tick(() => Format.Percent({ maximumFractionDigits: 0n }));
const COMPACT = tick(() => Format.Compact());
const COMPACT_LONG = tick(() => Format.Compact({ display: "long" }));
const UNIT = tick(() => Format.Unit({ unit: "kilometerPerHour", display: "short" }));
// A percentage stored 0 to 100, which `Format.Percent` would multiply by 100 (#1829).
const POINTS = tick(() => Format.Unit({ unit: "percent", maximumFractionDigits: 0n }));
const POINTS_TENTH = tick(() => Format.Unit({ unit: "percent", minimumFractionDigits: 1n, maximumFractionDigits: 1n }));
const POINTS_SIGNED = tick(() => Format.Unit({ unit: "percent", maximumFractionDigits: 0n, signDisplay: "exceptZero" }));
const SCIENTIFIC = tick(() => Format.Scientific());
const ENGINEERING = tick(() => Format.Engineering());
const DATE = tick(() => Format.Date("YYYY-MM-DD"));
const TIME = tick(() => Format.Time("HH:mm"));
const DATETIME = tick(() => Format.DateTime("ddd D MMM YYYY HH:mm"));

/** Each number arm, a value, and the `Intl` options it stands for. */
const NUMBER_ARMS: { name: string; spec: Tick; n: number; options: Intl.NumberFormatOptions }[] = [
    { name: "Number", spec: NUMBER, n: -1234.5678, options: {} },
    { name: "Number (2 digits, sign always)", spec: NUMBER_PINNED, n: 1234.5, options: { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "always" } },
    { name: "Currency EUR", spec: EUR, n: 1234.5, options: { style: "currency", currency: "EUR" } },
    { name: "Currency JPY as a code", spec: JPY_CODE, n: 1234.5, options: { style: "currency", currency: "JPY", currencyDisplay: "code" } },
    { name: "Currency USD compact", spec: USD_COMPACT, n: 1842500, options: { style: "currency", currency: "USD", notation: "compact", compactDisplay: "short", maximumFractionDigits: 1 } },
    { name: "Percent (1 digit)", spec: PERCENT, n: 0.12345, options: { style: "percent", maximumFractionDigits: 1 } },
    // Compact keeps one fraction digit, so neighbouring ticks stay distinct.
    { name: "Compact", spec: COMPACT, n: 12345, options: { notation: "compact", maximumFractionDigits: 1 } },
    { name: "Compact long", spec: COMPACT_LONG, n: 1234567, options: { notation: "compact", compactDisplay: "long", maximumFractionDigits: 1 } },
    // The East unit tag is camelCase; Intl's identifier is hyphenated.
    { name: "Unit km/h", spec: UNIT, n: 88, options: { style: "unit", unit: "kilometer-per-hour", unitDisplay: "short" } },
    // A unit takes the digits and the sign display a number does.
    { name: "Unit percent (0 digits)", spec: POINTS, n: 42.4, options: { style: "unit", unit: "percent", maximumFractionDigits: 0 } },
    { name: "Unit percent (1 digit)", spec: POINTS_TENTH, n: 42.46, options: { style: "unit", unit: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 } },
    { name: "Unit percent (sign except zero)", spec: POINTS_SIGNED, n: 12.4, options: { style: "unit", unit: "percent", maximumFractionDigits: 0, signDisplay: "exceptZero" } },
    { name: "Scientific", spec: SCIENTIFIC, n: 12345.678, options: { notation: "scientific" } },
    { name: "Engineering", spec: ENGINEERING, n: 12345.678, options: { notation: "engineering" } },
];

describe("the one interpreter — every Format.* number arm, in every locale", () => {
    for (const locale of LOCALES) {
        test.each(NUMBER_ARMS)(`${locale}: $name prints as Intl does with its options`, ({ spec, n, options }) => {
            expect(formatters(locale).value(n, spec)).toBe(new Intl.NumberFormat(locale, options).format(n));
        });
    }

    test("German, as a reader expects it", () => {
        const de = formatters("de-DE");
        expect(de.value(1234.5, EUR)).toBe("1.234,50\u00a0€");
        expect(de.value(1234.5, NUMBER_PINNED)).toBe("+1.234,50");
        expect(de.value(1842500, USD_COMPACT)).toBe("1,8\u00a0Mio.\u00a0$");
        expect(de.value(0.12345, PERCENT)).toBe("12,3\u00a0%");
        expect(de.value(1234567, COMPACT)).toBe("1,2\u00a0Mio.");
        expect(de.value(1234567, COMPACT_LONG)).toBe("1,2 Millionen");
        expect(de.value(88, UNIT)).toBe("88 km/h");
        expect(de.number(1234.5)).toBe("1.234,5");
        expect(de.percent(0.6)).toBe("60\u00a0%");
    });

    test("the date arms read the number as an epoch-millisecond instant and print East's pattern as written, in every locale", () => {
        for (const locale of LOCALES) {
            const f = formatters(locale);
            expect(f.value(LATE.getTime(), DATE)).toBe("2026-06-29");
            expect(f.value(LATE.getTime(), TIME)).toBe("22:30");
            expect(f.value(LATE.getTime(), DATETIME)).toBe("Mon 29 Jun 2026 22:30");
        }
    });
});

// ── A unit's digits and sign (#1829) ────────────────────────────────────────

/** Every unit East names, by its tag, as `Intl` names it. */
const INTL_UNITS: Record<UnitLiteral, string> = {
    bit: "bit", byte: "byte", kilobit: "kilobit", kilobyte: "kilobyte", megabit: "megabit", megabyte: "megabyte",
    gigabit: "gigabit", gigabyte: "gigabyte", terabit: "terabit", terabyte: "terabyte", petabyte: "petabyte",
    nanosecond: "nanosecond", microsecond: "microsecond", millisecond: "millisecond", second: "second",
    minute: "minute", hour: "hour", day: "day", week: "week", month: "month", year: "year",
    millimeter: "millimeter", centimeter: "centimeter", meter: "meter", kilometer: "kilometer",
    inch: "inch", foot: "foot", yard: "yard", mile: "mile",
    gram: "gram", kilogram: "kilogram", milligram: "milligram", ounce: "ounce", pound: "pound", stone: "stone",
    celsius: "celsius", fahrenheit: "fahrenheit",
    milliliter: "milliliter", liter: "liter", gallon: "gallon", fluidOunce: "fluid-ounce",
    acre: "acre", hectare: "hectare",
    meterPerSecond: "meter-per-second", kilometerPerHour: "kilometer-per-hour", milePerHour: "mile-per-hour",
    percent: "percent", degree: "degree",
};

/** Whether this engine's `Intl.NumberFormat` takes a unit: it refuses one it does not sanction (`milligram`). */
function intlTakes(unit: string): boolean {
    try {
        new Intl.NumberFormat("en-US", { style: "unit", unit });
        return true;
    } catch {
        return false;
    }
}

/** The words a unit `Intl` lacks prints with, English in every locale (#1859). */
const UNIT_WORDS: Partial<Record<UnitLiteral, { short: string; narrow: string; one: string; other: string }>> = {
    milligram: { short: "mg", narrow: "mg", one: "milligram", other: "milligrams" },
    microsecond: { short: "μs", narrow: "μs", one: "microsecond", other: "microseconds" },
    nanosecond: { short: "ns", narrow: "ns", one: "nanosecond", other: "nanoseconds" },
};

describe("a unit format's fraction digits and sign display (#1829)", () => {
    test("a percentage stored 0 to 100 prints as it is, whole or to one digit, never multiplied by 100", () => {
        const en = formatters("en-US");
        expect([en.value(42.4, POINTS), en.value(99.6, POINTS)]).toEqual(["42%", "100%"]);
        expect([en.value(42, POINTS_TENTH), en.value(42.46, POINTS_TENTH)]).toEqual(["42.0%", "42.5%"]);
        const de = formatters("de-DE");
        expect([de.value(42.4, POINTS), de.value(42.46, POINTS_TENTH)]).toEqual(["42\u00a0%", "42,5\u00a0%"]);
    });

    test("its sign display signs it, and wins over showSign", () => {
        const en = formatters("en-US");
        expect([en.value(12.4, POINTS_SIGNED), en.value(-3.4, POINTS_SIGNED), en.value(0, POINTS_SIGNED)]).toEqual(["+12%", "-3%", "0%"]);
        // showSign signs everything but zero; a spec that signs zero keeps its own.
        const always = tick(() => Format.Unit({ unit: "percent", maximumFractionDigits: 0n, signDisplay: "always" }));
        expect([en.value(5, POINTS, true), en.value(0, POINTS, true), en.value(0, always, true)]).toEqual(["+5%", "0%", "+0%"]);
    });

    test("every unit prints in every display and locale: one Intl has as Intl prints it, one it lacks as Intl prints the number, with the unit's word (#1859)", () => {
        const units = Object.keys(Format.Types.Unit_.cases) as UnitLiteral[];
        expect(units.length).toBe(Object.keys(INTL_UNITS).length);
        for (const unit of units) {
            const words = UNIT_WORDS[unit];
            if (!intlTakes(INTL_UNITS[unit])) expect(words, `${unit} has words, as Intl lacks it`).toBeDefined();
            for (const display of [undefined, "short", "narrow", "long"] as const) {
                const spec = tick(() => Format.Unit(display === undefined ? { unit } : { unit, display }));
                // Many decimals, so the default of up to three shows; and one, which the long form says in the singular.
                for (const n of [1234.56789, 1]) {
                    for (const locale of LOCALES) {
                        const expected = words === undefined || intlTakes(INTL_UNITS[unit])
                            ? new Intl.NumberFormat(locale, { style: "unit", unit: INTL_UNITS[unit], ...(display === undefined ? {} : { unitDisplay: display }) }).format(n)
                            : display === "narrow"
                                ? `${new Intl.NumberFormat(locale).format(n)}${words.narrow}`
                                : `${new Intl.NumberFormat(locale).format(n)} ${display === "long" ? (n === 1 ? words.one : words.other) : words.short}`;
                        expect(formatters(locale).value(n, spec), `${locale} ${unit} ${display ?? "default"} ${n}`).toBe(expected);
                    }
                }
            }
        }
    });
});

// ── A unit Intl lacks (#1859) ───────────────────────────────────────────────

describe("a unit Intl lacks prints its number as Intl prints a number, with the unit's own English word (#1859)", () => {
    const MG = tick(() => Format.Unit({ unit: "milligram" }));
    const MG_SHORT = tick(() => Format.Unit({ unit: "milligram", display: "short" }));
    const MG_NARROW = tick(() => Format.Unit({ unit: "milligram", display: "narrow" }));
    const MG_LONG = tick(() => Format.Unit({ unit: "milligram", display: "long" }));

    test("this engine lacks milligram, so what follows is the rule's", () => {
        expect(intlTakes("milligram")).toBe(false);
    });

    test("short by default, the word after a space; narrow with none; long in the singular for one, the plural otherwise", () => {
        const en = formatters("en-US");
        expect([en.value(12.5, MG), en.value(12.5, MG_SHORT), en.value(12.5, MG_NARROW)]).toEqual(["12.5 mg", "12.5 mg", "12.5mg"]);
        expect([en.value(1, MG_LONG), en.value(12.5, MG_LONG), en.value(0, MG_LONG), en.value(-1, MG_LONG)])
            .toEqual(["1 milligram", "12.5 milligrams", "0 milligrams", "-1 milligram"]);
    });

    test("the number is the locale's, grouped and to up to three decimals as a unit's is; the word is English", () => {
        expect(formatters("en-US").value(1234.56789, MG)).toBe("1,234.568 mg");
        expect(formatters("de-DE").value(1234.56789, MG)).toBe("1.234,568 mg");
        expect(formatters("de-DE").value(12.5, MG_LONG)).toBe("12,5 milligrams");
        expect(formatters("fr-FR").value(12.5, MG_NARROW)).toBe("12,5mg");
    });

    test("its fraction digits and sign display are the number's, and the long word's plural follows the digits it prints", () => {
        const en = formatters("en-US");
        const tenth = tick(() => Format.Unit({ unit: "milligram", display: "long", minimumFractionDigits: 1n, maximumFractionDigits: 1n, signDisplay: "exceptZero" }));
        expect([en.value(1, tenth), en.value(-2.25, tenth), en.value(0, tenth)]).toEqual(["+1.0 milligrams", "-2.3 milligrams", "0.0 milligrams"]);
        const whole = tick(() => Format.Unit({ unit: "milligram", display: "long", maximumFractionDigits: 0n }));
        // 1.4 prints as 1, so it is one milligram.
        expect(en.value(1.4, whole)).toBe("1 milligram");
        // showSign signs it, as it signs any unit.
        expect(en.value(12.5, MG, true)).toBe("+12.5 mg");
    });
});

describe("a number in a unit Intl lacks, printed with the unit's words: any unit, on any engine (#1859)", () => {
    const en = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat("en-US", options);
    const asUnit = (unit: string, unitDisplay?: "short" | "narrow" | "long"): Intl.NumberFormatOptions =>
        unitDisplay === undefined ? { style: "unit", unit } : { style: "unit", unit, unitDisplay };

    test("microsecond and nanosecond, which an older engine may lack, print in each display, one and many, as this engine's Intl prints them in en-US", () => {
        const expected: Record<string, Record<"short" | "narrow" | "long", [string, string]>> = {
            microsecond: { short: ["1 μs", "12.5 μs"], narrow: ["1μs", "12.5μs"], long: ["1 microsecond", "12.5 microseconds"] },
            nanosecond: { short: ["1 ns", "12.5 ns"], narrow: ["1ns", "12.5ns"], long: ["1 nanosecond", "12.5 nanoseconds"] },
        };
        for (const [unit, displays] of Object.entries(expected)) {
            for (const [display, [one, many]] of Object.entries(displays) as ["short" | "narrow" | "long", [string, string]][]) {
                expect([unitText(1, unit, asUnit(unit, display), en), unitText(12.5, unit, asUnit(unit, display), en)], `${unit} ${display}`).toEqual([one, many]);
                // The same text this engine's Intl, which has the unit, prints.
                expect(one, `${unit} ${display}`).toBe(en(asUnit(unit, display)).format(1));
                expect(many, `${unit} ${display}`).toBe(en(asUnit(unit, display)).format(12.5));
            }
            // With no display, short.
            expect(unitText(12.5, unit, asUnit(unit), en)).toBe(displays.short[1]);
        }
    });

    test("a unit with no words prints its number and its Intl identifier after a space, in any display, and never throws", () => {
        expect(() => en(asUnit("widget"))).toThrow(RangeError);
        expect((["short", "narrow", "long", undefined] as const).map((display) => unitText(12.5, "widget", asUnit("widget", display), en)))
            .toEqual(["12.5 widget", "12.5 widget", "12.5 widget", "12.5 widget"]);
        // Its number is still the locale's, with its digits and sign.
        const de = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat("de-DE", options);
        expect(unitText(1234.5, "widget", { ...asUnit("widget", "long"), minimumFractionDigits: 2, signDisplay: "always" }, de)).toBe("+1.234,50 widget");
    });

    test("a unit Intl takes never reads the words: microsecond, which this engine has, prints as Intl prints it in the locale", () => {
        expect(intlTakes("microsecond")).toBe(true);
        const long = tick(() => Format.Unit({ unit: "microsecond", display: "long" }));
        // Intl's German, not the table's English.
        expect(formatters("de-DE").value(12.5, long)).toBe(new Intl.NumberFormat("de-DE", asUnit("microsecond", "long")).format(12.5));
        expect(formatters("de-DE").value(12.5, long)).not.toBe("12,5 microseconds");
    });
});

// ── Fraction digits out of range (#1860) ────────────────────────────────────

/** A spec whose fraction digits an East expression gives, known only as the page runs: the factory takes them as they come. */
const givenDigits = (build: (minimum: ExprType<IntegerType>, maximum: ExprType<IntegerType>) => ExprType<typeof Format.Types.Tick>) =>
    (minimum: bigint, maximum: bigint): Tick =>
        East.compile(East.function([IntegerType, IntegerType], Format.Types.Tick, (_$, min, max) => build(min, max)), [])(minimum, maximum) as Tick;

/** Each arm that takes fraction digits, and the `Intl` options it stands for but its digits. */
const DIGITS_ARMS: { name: string; spec: (minimum: bigint, maximum: bigint) => Tick; options: Intl.NumberFormatOptions }[] = [
    { name: "Number", spec: givenDigits((min, max) => Format.Number({ minimumFractionDigits: min, maximumFractionDigits: max })), options: {} },
    {
        name: "Currency", spec: givenDigits((min, max) => Format.Currency({ currency: "EUR", minimumFractionDigits: min, maximumFractionDigits: max })),
        options: { style: "currency", currency: "EUR" },
    },
    { name: "Percent", spec: givenDigits((min, max) => Format.Percent({ minimumFractionDigits: min, maximumFractionDigits: max })), options: { style: "percent" } },
    {
        name: "Unit", spec: givenDigits((min, max) => Format.Unit({ unit: "kilogram", minimumFractionDigits: min, maximumFractionDigits: max })),
        options: { style: "unit", unit: "kilogram" },
    },
];

describe("fraction digits an expression gives are held to what Intl takes, never thrown (#1860)", () => {
    test.each(DIGITS_ARMS)("$name: a minimum past its maximum is lowered to it, in every locale", ({ spec, options }) => {
        for (const locale of LOCALES) {
            expect(formatters(locale).value(1234.56789, spec(3n, 1n)), locale)
                .toBe(new Intl.NumberFormat(locale, { ...options, minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(1234.56789));
        }
    });

    test.each(DIGITS_ARMS)("$name: digits outside 0 to 100 are held to it, in every locale", ({ spec, options }) => {
        for (const locale of LOCALES) {
            const f = formatters(locale);
            expect(f.value(0.5, spec(-1n, 101n)), locale).toBe(new Intl.NumberFormat(locale, { ...options, minimumFractionDigits: 0, maximumFractionDigits: 100 }).format(0.5));
            // Both held, the minimum at 100 and the maximum at 0: then the minimum is lowered to the maximum.
            expect(f.value(1234.56789, spec(200n, -5n)), locale)
                .toBe(new Intl.NumberFormat(locale, { ...options, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(1234.56789));
        }
    });
});

// ── The two vocabularies meet ───────────────────────────────────────────────

/** Each `Chart.format.*` arm beside the `Format.*` spec it stands for. */
const SHARED: { name: string; chart: ValueFormat; format: Tick; values: number[] }[] = [
    { name: "number", chart: chart(() => Chart.format.number()), format: NUMBER, values: [0, 1234.5, -0.25, 1e6] },
    { name: "currency", chart: chart(() => Chart.format.currency({ code: "EUR" })), format: EUR, values: [0, 1234.5, -99.99] },
    {
        name: "compact currency", chart: chart(() => Chart.format.currency({ code: "USD", compact: true })),
        format: USD_COMPACT, values: [950, 1842500, 12_500_000],
    },
    // A chart percent rounds to whole percents.
    { name: "percent", chart: chart(() => Chart.format.percent()), format: WHOLE_PERCENT, values: [0, 0.1234, 1] },
    { name: "compact", chart: chart(() => Chart.format.compact()), format: COMPACT, values: [999, 12345, 1234567] },
];
const SHARED_DATES: { name: string; chart: ValueFormat; format: Tick }[] = [
    { name: "date", chart: chart(() => Chart.format.date("MMM DD")), format: tick(() => Format.Date("MMM DD")) },
    { name: "time", chart: chart(() => Chart.format.time("HH:mm")), format: TIME },
    { name: "datetime", chart: chart(() => Chart.format.datetime("YYYY-MM-DD HH:mm")), format: tick(() => Format.DateTime("YYYY-MM-DD HH:mm")) },
];

describe("formatTick and tickFormatter delegate to the one interpreter", () => {
    test.each(SHARED)("$name: the chart arm maps onto its Format.* twin, and both print the same in every locale", ({ chart: ch, format, values }) => {
        expect(tickEqual(tickFormatOf(ch), format)).toBe(true);
        for (const locale of LOCALES) {
            const f = formatters(locale);
            const axis = tickFormatter(ch, "linear", locale);
            for (const v of values) {
                const expected = f.value(v, format);
                expect(axis(v), `${locale} ${v}`).toBe(expected);
                expect(formatTick(v, format, false, locale), `${locale} ${v}`).toBe(expected);
            }
        }
    });

    test.each(SHARED_DATES)("$name: a date arm prints its pattern on a time axis, whatever the vocabulary", ({ chart: ch, format }) => {
        expect(tickEqual(tickFormatOf(ch), format)).toBe(true);
        const pattern = (format.value as { format: string }).format;
        for (const locale of LOCALES) {
            const expected = formatPattern(pattern, LATE);
            expect(tickFormatter(ch, "time", locale)(LATE)).toBe(expected);
            expect(formatTick(LATE.getTime(), format, false, locale)).toBe(expected);
        }
    });

    test("an undeclared axis: a time axis prints the locale's numeric date in UTC, a band its keys, a linear axis the plain number", () => {
        expect(tickFormatter(undefined, "time", "de-DE")(LATE)).toBe("29.6.2026");
        // A time key is the instant as East prints it — the chart's own spelling.
        expect(tickFormatter(undefined, "time", "en-US")(printFor(DateTimeType)(LATE))).toBe("6/29/2026");
        expect(tickFormatter(undefined, "band", "de-DE")("Q1")).toBe("Q1");
        expect(tickFormatter(undefined, "linear", "de-DE")(1234.5)).toBe("1.234,5");
    });

    test("a currency code outside the listed codes still reaches Intl as written", () => {
        const gold = chart(() => Chart.format.currency({ code: "XAU" }));
        expect(tickFormatter(gold, "linear", "en-US")(2)).toBe(new Intl.NumberFormat("en-US", { style: "currency", currency: "XAU" }).format(2));
    });
});

// ── Dates are UTC ───────────────────────────────────────────────────────────

/** The day of the month in the PROCESS's timezone — how a renderer that read local time would print it. */
const localDay = (d: Date): string => new Intl.DateTimeFormat("en-US", { day: "numeric" }).format(d);

describe.each([
    { tz: "UTC", lateDay: "29", earlyDay: "29" },
    { tz: "Pacific/Kiritimati", lateDay: "30", earlyDay: "29" },
    { tz: "America/Los_Angeles", lateDay: "29", earlyDay: "28" },
])("dates print in UTC — TZ=$tz", ({ tz, lateDay, earlyDay }) => {
    beforeEach(() => { vi.stubEnv("TZ", tz); });
    afterEach(() => { vi.unstubAllEnvs(); });

    test("the process really is in that timezone (a local reading would move the day)", () => {
        expect(localDay(LATE)).toBe(lateDay);
        expect(localDay(EARLY)).toBe(earlyDay);
    });

    test("every date arm prints the UTC day, in English and in German", () => {
        const en = formatters("en-US");
        const de = formatters("de-DE");
        for (const d of [LATE, EARLY]) {
            expect(en.date(d)).toBe("Jun 29, 2026");
            expect(de.date(d)).toBe("29. Juni 2026");
            expect(en.numericDate(d)).toBe("6/29/2026");
            expect(de.numericDate(d)).toBe("29.6.2026");
            expect(en.weekday(d)).toBe("Mon");
            expect(de.weekday(d)).toBe("Mo");
            expect(en.weekdayDate(d)).toBe("Mon, Jun 29, 2026");
            expect(de.weekdayDate(d)).toBe("Mo., 29. Juni 2026");
            expect(en.monthDay(d)).toBe("Jun 29");
            expect(de.monthDay(d)).toBe("29. Juni");
            expect(en.month(d)).toBe("Jun");
            expect(en.monthYear(d)).toBe("June 2026");
            expect(de.monthYear(d)).toBe("Juni 2026");
            expect(en.year(d)).toBe("2026");
        }
        // 24-hour, UTC.
        expect(en.time(LATE)).toBe("22:30");
        expect(de.time(EARLY)).toBe("01:30");
        expect(en.dateTime(LATE)).toBe("Jun 29, 2026, 22:30");
        expect(de.dateTime(LATE)).toBe("29. Juni 2026, 22:30");
        // A range shares what its ends share.
        expect(en.range(LATE, NEXT_WEEK)).toBe("Jun 29\u2009–\u2009Jul 6, 2026");
        expect(de.range(LATE, NEXT_WEEK)).toBe("29. Juni\u2009–\u20096. Juli 2026");
    });

    test("an East pattern prints and parses in UTC, as written, whatever the locale", () => {
        expect(formatPattern("YYYY-MM-DD HH:mm", LATE)).toBe("2026-06-29 22:30");
        expect(formatPattern("ddd D MMM", EARLY)).toBe("Mon 29 Jun");
        expect(parsePattern("YYYY-MM-DD HH:mm", "2026-06-29 22:30")?.getTime()).toBe(LATE.getTime());
    });
});

// ── The reader's own clock ──────────────────────────────────────────────────

describe("an instant the reader lived through prints on their own clock (ruled 23 Nov 2026)", () => {
    test("in the zone the formatters are given — every other date arm stays UTC", () => {
        const sydney = formatters("en-US", "Australia/Sydney");
        const newYork = formatters("en-US", "America/New_York");
        // 22:30 UTC on 29 June: half past eight the next morning in Sydney (UTC+10), half past six that evening in New York (UTC-4).
        expect([sydney.localDateTime(LATE), newYork.localDateTime(LATE)]).toEqual(["Jun 30, 2026, 08:30", "Jun 29, 2026, 18:30"]);
        expect(formatters("de-DE", "Australia/Sydney").localDateTime(LATE)).toBe("30. Juni 2026, 08:30");
        // The zone is the reader's own clock's alone: the arms of every other date are UTC, as everywhere.
        expect([sydney.dateTime(LATE), sydney.date(LATE), sydney.time(LATE)]).toEqual(["Jun 29, 2026, 22:30", "Jun 29, 2026", "22:30"]);
        expect(sydney.localDateTime(new Date(Number.NaN))).toBe("");
    });

    test("one object per locale and zone, built once; with no zone, the runtime's own", () => {
        expect(formatters("en-US", "Australia/Sydney")).toBe(formatters("en-US", "Australia/Sydney"));
        expect(formatters("en-US", "Australia/Sydney")).not.toBe(formatters("en-US"));
        expect(formatters("en-US", "Australia/Sydney")).not.toBe(formatters("de-DE", "Australia/Sydney"));
        expect(formatters("en-US", "Australia/Sydney").locale).toBe("en-US");
    });
});

// ── The edges ───────────────────────────────────────────────────────────────

describe("the edges", () => {
    test("one object per locale, built once", () => {
        expect(formatters("de-DE")).toBe(formatters("de-DE"));
        expect(formatters("de-DE")).not.toBe(formatters("en-US"));
        expect(formatters("de-DE").locale).toBe("de-DE");
        expect(formatters().locale).toBe(new Intl.NumberFormat().resolvedOptions().locale);
    });

    test("a bare number is data: every digit, never grouped, the locale's decimal separator", () => {
        expect(formatters("en-US").bare(-1234.5)).toBe("-1234.5");
        expect(formatters("de-DE").bare(1234.5)).toBe("1234,5");
        expect(formatters("de-DE").bare(0.1)).toBe("0,1");
        expect(formatters("de-DE").bare(2026n)).toBe("2026");
        expect(formatters("fr-FR").bare(1234567.25)).toBe("1234567,25");
    });

    test("a float prints as East prints it — a whole one keeps its .0 — with the locale's decimal separator (#874)", () => {
        // In English it IS East's own text, whatever the value.
        const east = printFor(FloatType);
        const en = formatters("en-US");
        for (const n of [1234, 1234.5, -0.25, 0.1, -0, 1e21, 1.5e-7, Number.NaN, Number.NEGATIVE_INFINITY]) {
            expect(en.float(n), String(n)).toBe(east(n));
        }
        expect(en.float(1234)).toBe("1234.0");
        const de = formatters("de-DE");
        expect(de.float(1234)).toBe("1234,0");
        expect(de.float(1234.5)).toBe("1234,5");
        expect(de.float(-0)).toBe("-0,0");
        expect(de.float(1.5e-7)).toBe("1,5e-7");
        expect(de.float(Number.NaN)).toBe("NaN");
    });

    test("a tick is ungrouped — a whole number, else one decimal; a negative zero prints 0", () => {
        const en = formatters("en-US");
        expect(en.tick(1200)).toBe("1200");
        expect(en.tick(2.5)).toBe("2.5");
        expect(en.tick(-0)).toBe("0");
        expect(formatters("de-DE").tick(2.5)).toBe("2,5");
    });

    test("a short number is plain under ten thousand, and three significant digits of its magnitude from there, the thousand's sign small", () => {
        const en = formatters("en-US");
        expect([1284, 1000, 11.42, 9999.994].map((n) => en.short(n))).toEqual(["1,284", "1,000", "11.42", "9,999.99"]);
        expect([10_000, 12_345, 250_000, 612_000, 3_840_000, 4_500_000, 2_100_000_000].map((n) => en.short(n))).toEqual(["10.0k", "12.3k", "250k", "612k", "3.84M", "4.50M", "2.10B"]);
        // A number that rounds into the next magnitude prints there.
        expect(en.short(999_950)).toBe("1.00M");
        expect(en.short(-612_000)).toBe("-612k");
        // A zero is 0 at any scale, a negative zero too.
        expect([en.short(0), en.short(-0), en.short(0, 500_000)]).toEqual(["0", "0", "0"]);
        expect(en.short(Number.NaN)).toBe("NaN");
    });

    test("a short number read beside another takes that one's magnitude and decimals", () => {
        const en = formatters("en-US");
        // A gap beside its goal; a slice beside its total.
        expect(en.short(660_000, 4_500_000)).toBe("0.66M");
        expect(en.short(86_000, 612_000)).toBe("86k");
        expect(en.short(-660_000, 4_500_000)).toBe("-0.66M");
        // Beside a number under ten thousand, as it is.
        expect(en.short(10.76, 11.42)).toBe("10.76");
        expect(en.short(120, 1284)).toBe("120");
        // Past the other's magnitude it keeps the scale, with no digit groups: it is short already.
        expect(en.short(1_210_000, 612_000)).toBe("1210k");
    });

    test("a trimmed short number leaves off the zeros that end its decimals, as an axis's ticks read", () => {
        const en = formatters("en-US");
        expect([0, 25_000, 50_000].map((n) => en.short(n, 50_000, true))).toEqual(["0", "25k", "50k"]);
        expect([1_250_000, 2_500_000].map((n) => en.short(n, 2_500_000, true))).toEqual(["1.25M", "2.5M"]);
        expect([60_000, 90_000, 120_000].map((n) => en.short(n, 120_000, true))).toEqual(["60k", "90k", "120k"]);
        // Untrimmed, a value keeps its three significant digits.
        expect([en.short(25_000), en.short(2_500_000)]).toEqual(["25.0k", "2.50M"]);
        expect(formatters("de-DE").short(2_500_000, 2_500_000, true)).toBe("2,5\u00a0Mio.");
    });

    test("a short number is the locale's: its separators, its words for a magnitude and its own magnitudes", () => {
        const de = formatters("de-DE");
        expect(de.short(3_840_000)).toBe("3,84\u00a0Mio.");
        expect(de.short(660_000, 4_500_000)).toBe("0,66\u00a0Mio.");
        // German has no short word for a thousand: the number, grouped.
        expect(de.short(612_000)).toBe("612.000");
        expect(de.short(1284.5)).toBe("1.284,5");
        // Japanese counts in ten thousands.
        const ja = formatters("ja-JP");
        expect(ja.short(3_840_000)).toBe("384万");
        expect(ja.short(660_000, 4_500_000)).toBe("66万");
        // French writes its thousand small already.
        expect(formatters("fr-FR").short(612_000)).toBe("612\u00a0k");
    });

    test("showSign signs everything but zero, through any spec, and a spec's own sign display wins", () => {
        const en = formatters("en-US");
        expect(en.value(12, undefined, true)).toBe("+12");
        expect(en.value(-12, undefined, true)).toBe("-12");
        expect(en.value(0, undefined, true)).toBe("0");
        // A spec that leaves the sign unset takes the sign too.
        const oneDecimal = tick(() => Format.Number({ maximumFractionDigits: 1n }));
        expect(en.value(5.25, oneDecimal, true)).toBe("+5.3");
        expect(en.value(0.12, WHOLE_PERCENT, true)).toBe("+12%");
        expect(en.value(1234.5, EUR, true)).toBe("+€1,234.50");
        const never = tick(() => Format.Number({ signDisplay: "never" }));
        expect(en.value(-5, never, true)).toBe("5");
        // Negative zero and tiny negatives that round to zero never print "-0" or "-0%" (#1963).
        expect([en.percent(-0), en.percent(-0.003), en.value(-0, WHOLE_PERCENT), en.value(-0.003, WHOLE_PERCENT), en.number(-0)]).toEqual(["0%", "0%", "0%", "0%", "0"]);
    });

    test("an invalid date prints nothing; text that is not the pattern parses to nothing", () => {
        const invalid = new Date(Number.NaN);
        const en = formatters("en-US");
        expect(en.date(invalid)).toBe("");
        expect(en.time(invalid)).toBe("");
        expect(formatPattern("YYYY-MM-DD", invalid)).toBe("");
        expect(en.value(Number.NaN, DATE)).toBe("");
        expect(parsePattern("YYYY-MM-DD", "not a date")).toBeUndefined();
    });

    test("a reversed range prints its two dates as given", () => {
        const en = formatters("en-US");
        expect(en.range(NEXT_WEEK, LATE)).toBe("Jul 6, 2026 – Jun 29, 2026");
        expect(en.periodRange(NEXT_WEEK, LATE, "day")).toBe("Jul 6 – Jun 29");
    });

    test("a range of periods names the days, months or years two dates fall in, sharing what they share; the one period where both fall in it (#1680's review)", () => {
        const en = formatters("en-US");
        const at = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
        expect(en.periodRange(at(2028, 0, 31), at(2028, 1, 27), "day")).toBe("Jan 31 – Feb 27");
        expect(en.periodRange(at(2028, 0, 31), at(2029, 0, 30), "month")).toBe("Jan 2028 – Jan 2029");
        expect(en.periodRange(at(2028, 0, 31), at(2028, 5, 29), "month")).toBe("Jan – Jun 2028");
        expect(en.periodRange(at(2028, 0, 31), at(2037, 11, 31), "year")).toBe("2028 – 2037");
        // Both in one period: that period, as the short labels have always named it.
        expect(en.periodRange(EARLY, LATE, "day")).toBe(en.monthDay(LATE));
        expect(en.periodRange(at(2028, 0, 1), at(2028, 0, 31), "month")).toBe("Jan 2028");
        expect(en.periodRange(at(2028, 0, 1), at(2028, 11, 31), "year")).toBe("2028");
        // In the app's locale, and in UTC.
        expect(formatters("de-DE").periodRange(at(2028, 0, 31), at(2029, 0, 30), "month")).toBe("Jan. 2028 – Jan. 2029");
    });
});
