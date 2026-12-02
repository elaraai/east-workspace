/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/east-ui */
import { East, IntegerType, example, none, some, variant } from "@elaraai/east";
import { Format, Numeric, UIComponentType } from "@elaraai/east-ui";

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export const formatNumber = example({
    keywords: ["Format", "Format.Number", "number", "decimal", "fraction digits", "minimumFractionDigits", "maximumFractionDigits", "decimal places", "Format.Types.Tick"],
    description: "A plain number to two decimals, as a Numeric, a Stat or a Table column takes it: 1234.5 prints 1,234.50 in en-US and 1.234,50 in de-DE",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Number({ minimumFractionDigits: 2n, maximumFractionDigits: 2n })),
    inputs: [],
    returns: variant("number", { minimumFractionDigits: some(2n), maximumFractionDigits: some(2n), signDisplay: none }),
});

export const formatNumberInNumeric = example({
    keywords: ["Format", "Format.Number", "Numeric", "number", "decimal", "fraction digits", "format", "JSX"],
    description: "A Numeric showing a number through Format.Number to two decimals: 1234.5 prints 1,234.50 in en-US",
    fn: East.function([], UIComponentType, _$ => (
        <Numeric value={1234.5} format={Format.Number({ minimumFractionDigits: 2n, maximumFractionDigits: 2n })} />
    )),
    inputs: [],
});

export const formatNumberGivenDigits = example({
    keywords: ["Format", "Format.Number", "fraction digits", "expression", "data", "precision", "range", "minimumFractionDigits", "maximumFractionDigits"],
    description: "Fraction digits read from data, as East expressions: the format takes them as they come, and the renderer holds them to the 0 to 100 Intl.NumberFormat takes and lowers a minimum past its maximum to it (digits written as numbers outside that are refused as the format is built)",
    fn: East.function([IntegerType, IntegerType], Format.Types.Tick, (_$, fewest, most) => Format.Number({ minimumFractionDigits: fewest, maximumFractionDigits: most })),
    inputs: [1n, 3n],
    returns: variant("number", { minimumFractionDigits: some(1n), maximumFractionDigits: some(3n), signDisplay: none }),
});

export const formatCurrency = example({
    keywords: ["Format", "Format.Currency", "currency", "money", "ISO 4217", "AUD", "compact", "short", "Format.Types.Tick"],
    description: "Australian dollars in short compact notation: 1842500 prints A$1.8M in en-US",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Currency({ currency: "AUD", compact: "short" })),
    inputs: [],
    returns: variant("currency", {
        currency: variant("AUD", null),
        display: none,
        compact: some(variant("short", null)),
        minimumFractionDigits: none,
        maximumFractionDigits: none,
    }),
});

export const formatCurrencyInNumeric = example({
    keywords: ["Format", "Format.Currency", "Numeric", "currency", "money", "AUD", "compact", "format", "JSX"],
    description: "A Numeric showing Australian dollars through Format.Currency in short compact notation: 1842500 prints A$1.8M in en-US",
    fn: East.function([], UIComponentType, _$ => (
        <Numeric value={1842500} format={Format.Currency({ currency: "AUD", compact: "short" })} />
    )),
    inputs: [],
});

export const formatPercent = example({
    keywords: ["Format", "Format.Percent", "percent", "percentage", "fraction", "ratio", "share", "maximumFractionDigits"],
    description: "A fraction as a percentage to one decimal: 0.183 prints 18.3% (a percentage stored 0 to 100 takes Format.Unit's percent instead)",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Percent({ maximumFractionDigits: 1n })),
    inputs: [],
    returns: variant("percent", { minimumFractionDigits: none, maximumFractionDigits: some(1n), signDisplay: none }),
});

export const formatCompact = example({
    keywords: ["Format", "Format.Compact", "compact", "short", "abbreviated", "thousands", "millions", "1K", "1M"],
    description: "A large number in short compact notation, to one decimal: 1240000 prints 1.2M",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Compact({ display: "short" })),
    inputs: [],
    returns: variant("compact", { display: some(variant("short", null)) }),
});

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

export const formatUnit = example({
    keywords: ["Format", "Format.Unit", "unit", "kilometerPerHour", "speed", "short", "display", "measurement"],
    description: "A speed in its unit, short: 88 prints 88 km/h",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Unit({ unit: "kilometerPerHour", display: "short" })),
    inputs: [],
    returns: variant("unit", {
        unit: variant("kilometerPerHour", null),
        display: some(variant("short", null)),
        minimumFractionDigits: none,
        maximumFractionDigits: none,
        signDisplay: none,
    }),
});

export const formatUnitPercentPoints = example({
    keywords: ["Format", "Format.Unit", "percent", "percentage", "0 to 100", "points", "fraction digits", "signDisplay", "exceptZero", "change"],
    description: "A percentage stored 0 to 100, to one decimal and signed but at zero: 42.46 prints +42.5%, never multiplied by 100 as Format.Percent's fraction is",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Unit({ unit: "percent", minimumFractionDigits: 1n, maximumFractionDigits: 1n, signDisplay: "exceptZero" })),
    inputs: [],
    returns: variant("unit", {
        unit: variant("percent", null),
        display: none,
        minimumFractionDigits: some(1n),
        maximumFractionDigits: some(1n),
        signDisplay: some(variant("exceptZero", null)),
    }),
});

export const formatUnitMilligram = example({
    keywords: ["Format", "Format.Unit", "milligram", "mg", "mass", "long", "unit Intl lacks", "English"],
    description: "A unit Intl.NumberFormat does not sanction, milligram: the renderer prints the number as Intl does in the locale with the unit's English word, 12.5 as 12.5 milligrams (long), 12.5 mg (short) or 12.5mg (narrow)",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Unit({ unit: "milligram", display: "long" })),
    inputs: [],
    returns: variant("unit", {
        unit: variant("milligram", null),
        display: some(variant("long", null)),
        minimumFractionDigits: none,
        maximumFractionDigits: none,
        signDisplay: none,
    }),
});

// ---------------------------------------------------------------------------
// Notation
// ---------------------------------------------------------------------------

export const formatScientific = example({
    keywords: ["Format", "Format.Scientific", "scientific", "notation", "exponent", "E"],
    description: "Scientific notation: 12345.678 prints 1.235E4",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Scientific()),
    inputs: [],
    returns: variant("scientific", null),
});

export const formatEngineering = example({
    keywords: ["Format", "Format.Engineering", "engineering", "notation", "exponent", "multiple of three"],
    description: "Engineering notation, the exponent a multiple of three: 12345.678 prints 12.346E3",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Engineering()),
    inputs: [],
    returns: variant("engineering", null),
});

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export const formatDate = example({
    keywords: ["Format", "Format.Date", "date", "pattern", "YYYY-MM-DD", "epoch", "UTC"],
    description: "A date through an East pattern, the value an epoch-millisecond instant printed in UTC: 1716301800000 prints 2024-05-21",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Date("YYYY-MM-DD")),
    inputs: [],
    returns: variant("date", { format: "YYYY-MM-DD" }),
});

export const formatTime = example({
    keywords: ["Format", "Format.Time", "time", "pattern", "HH:mm", "24-hour", "UTC"],
    description: "A time of day through an East pattern, 24-hour, in UTC: 1716301800000 prints 14:30",
    fn: East.function([], Format.Types.Tick, (_$) => Format.Time("HH:mm")),
    inputs: [],
    returns: variant("time", { format: "HH:mm" }),
});

export const formatDateTime = example({
    keywords: ["Format", "Format.DateTime", "datetime", "timestamp", "pattern", "YYYY-MM-DD HH:mm:ss", "UTC"],
    description: "A date and time through an East pattern, in UTC: 1716301800000 prints 2024-05-21 14:30:00",
    fn: East.function([], Format.Types.Tick, (_$) => Format.DateTime("YYYY-MM-DD HH:mm:ss")),
    inputs: [],
    returns: variant("datetime", { format: "YYYY-MM-DD HH:mm:ss" }),
});
