/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import assert from "node:assert/strict";
import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import { East, IntegerType, none, variant, type ExprType } from "@elaraai/east";
import { Format } from "@elaraai/east-ui/internal";
import * as ex from "./format.examples.js";

/** Builds a format as a page's program does, so a factory's refusal is thrown as the program is built. */
const built = (format: () => ExprType<typeof Format.Types.Tick>) => () => East.function([], Format.Types.Tick, (_$) => format());

describeEast("Format", (test) => {
    Assert.examples(test, {
        formatNumber: ex.formatNumber,
        formatNumberInNumeric: ex.formatNumberInNumeric,
        formatNumberGivenDigits: ex.formatNumberGivenDigits,
        formatCurrency: ex.formatCurrency,
        formatCurrencyInNumeric: ex.formatCurrencyInNumeric,
        formatPercent: ex.formatPercent,
        formatCompact: ex.formatCompact,
        formatUnit: ex.formatUnit,
        formatUnitPercentPoints: ex.formatUnitPercentPoints,
        formatUnitMilligram: ex.formatUnitMilligram,
        formatScientific: ex.formatScientific,
        formatEngineering: ex.formatEngineering,
        formatDate: ex.formatDate,
        formatTime: ex.formatTime,
        formatDateTime: ex.formatDateTime,
    });

    test("Number round-trips fraction-digit + sign-display fields", $ => {
        const f = $.let(Format.Number({
            minimumFractionDigits: 1n,
            maximumFractionDigits: 4n,
            signDisplay: "always",
        }));
        const cfg = $.let(f.unwrap("number"));
        $(Assert.equal(cfg.minimumFractionDigits.unwrap("some"), 1n));
        $(Assert.equal(cfg.maximumFractionDigits.unwrap("some"), 4n));
        $(Assert.equal(cfg.signDisplay.unwrap("some").hasTag("always"), true));
    });

    test("Currency round-trips currency code + display + compact", $ => {
        const f = $.let(Format.Currency({
            currency: "EUR",
            display: "symbol",
            compact: "long",
        }));
        const cfg = $.let(f.unwrap("currency"));
        $(Assert.equal(cfg.currency.hasTag("EUR"), true));
        $(Assert.equal(cfg.display.unwrap("some").hasTag("symbol"), true));
        $(Assert.equal(cfg.compact.unwrap("some").hasTag("long"), true));
    });

    test("Percent round-trips fraction-digit fields", $ => {
        const f = $.let(Format.Percent({
            minimumFractionDigits: 0n,
            maximumFractionDigits: 1n,
        }));
        const cfg = $.let(f.unwrap("percent"));
        $(Assert.equal(cfg.minimumFractionDigits.unwrap("some"), 0n));
        $(Assert.equal(cfg.maximumFractionDigits.unwrap("some"), 1n));
    });

    test("Compact round-trips display tag", $ => {
        const f = $.let(Format.Compact({ display: "long" }));
        const cfg = $.let(f.unwrap("compact"));
        $(Assert.equal(cfg.display.unwrap("some").hasTag("long"), true));
    });

    test("Unit round-trips unit tag + display", $ => {
        const f = $.let(Format.Unit({ unit: "meter", display: "narrow" }));
        const cfg = $.let(f.unwrap("unit"));
        $(Assert.equal(cfg.unit.hasTag("meter"), true));
        $(Assert.equal(cfg.display.unwrap("some").hasTag("narrow"), true));
    });

    test("Unit round-trips fraction-digit + sign-display fields", $ => {
        const f = $.let(Format.Unit({
            unit: "percent",
            minimumFractionDigits: 1n,
            maximumFractionDigits: 1n,
            signDisplay: "exceptZero",
        }));
        const cfg = $.let(f.unwrap("unit"));
        $(Assert.equal(cfg.unit.hasTag("percent"), true));
        $(Assert.equal(cfg.minimumFractionDigits.unwrap("some"), 1n));
        $(Assert.equal(cfg.maximumFractionDigits.unwrap("some"), 1n));
        $(Assert.equal(cfg.signDisplay.unwrap("some").hasTag("exceptZero"), true));
    });

    test("Unit left without fraction digits or sign display holds none in each", $ => {
        const f = $.let(Format.Unit({ unit: "kilogram" }));
        const expected = $.const({
            unit: variant("kilogram", null),
            display: none,
            minimumFractionDigits: none,
            maximumFractionDigits: none,
            signDisplay: none,
        }, Format.Types.Unit);
        $(Assert.equal(f.unwrap("unit"), expected));
    });

    test("refuses fraction digits written as numbers that Intl.NumberFormat takes none of, naming them, in each format that takes them (#1860)", _ => {
        const range = "a format's fraction digits run from 0 to 100, as Intl.NumberFormat takes them";
        const order = "its fraction digits run from its minimum to a maximum at or past it";
        assert.throws(built(() => Format.Number({ minimumFractionDigits: 3n, maximumFractionDigits: 1n })),
            { message: `Format.Number has minimumFractionDigits 3 and maximumFractionDigits 1 — ${order}` });
        assert.throws(built(() => Format.Number({ maximumFractionDigits: 101n })), { message: `Format.Number has maximumFractionDigits 101 — ${range}` });
        assert.throws(built(() => Format.Currency({ currency: "EUR", minimumFractionDigits: -1n })),
            { message: `Format.Currency has minimumFractionDigits -1 — ${range}` });
        assert.throws(built(() => Format.Currency({ currency: "EUR", minimumFractionDigits: 4n, maximumFractionDigits: 2n })),
            { message: `Format.Currency has minimumFractionDigits 4 and maximumFractionDigits 2 — ${order}` });
        assert.throws(built(() => Format.Percent({ minimumFractionDigits: 2n, maximumFractionDigits: 0n })),
            { message: `Format.Percent has minimumFractionDigits 2 and maximumFractionDigits 0 — ${order}` });
        assert.throws(built(() => Format.Percent({ maximumFractionDigits: -2n })), { message: `Format.Percent has maximumFractionDigits -2 — ${range}` });
        assert.throws(built(() => Format.Unit({ unit: "percent", minimumFractionDigits: 1n, maximumFractionDigits: 0n })),
            { message: `Format.Unit has minimumFractionDigits 1 and maximumFractionDigits 0 — ${order}` });
        assert.throws(built(() => Format.Unit({ unit: "kilogram", minimumFractionDigits: 101n })), { message: `Format.Unit has minimumFractionDigits 101 — ${range}` });
    });

    test("builds fraction digits Intl.NumberFormat takes, and digits an expression gives as they come, the renderer holding those to the range (#1860)", _ => {
        // The ends of the range, and a minimum at its maximum.
        assert.doesNotThrow(built(() => Format.Number({ minimumFractionDigits: 0n, maximumFractionDigits: 100n })));
        assert.doesNotThrow(built(() => Format.Unit({ unit: "percent", minimumFractionDigits: 1n, maximumFractionDigits: 1n })));
        // Known only as the page runs: whether the minimum is past the maximum is not known as the format is built.
        assert.doesNotThrow(() => East.function([IntegerType], Format.Types.Tick, (_$, max) => Format.Number({ minimumFractionDigits: 3n, maximumFractionDigits: max })));
        assert.doesNotThrow(() => East.function([IntegerType], Format.Types.Tick, (_$, min) => Format.Currency({ currency: "EUR", minimumFractionDigits: min, maximumFractionDigits: 1n })));
        // A number written beside an expression is refused all the same where Intl.NumberFormat takes none of it.
        assert.throws(() => East.function([IntegerType], Format.Types.Tick, (_$, min) => Format.Unit({ unit: "gram", minimumFractionDigits: min, maximumFractionDigits: 101n })),
            { message: "Format.Unit has maximumFractionDigits 101 — a format's fraction digits run from 0 to 100, as Intl.NumberFormat takes them" });
    });

    test("Scientific is a unit-tagged variant", $ => {
        const f = $.let(Format.Scientific());
        $(Assert.equal(f.hasTag("scientific"), true));
    });

    test("Engineering is a unit-tagged variant", $ => {
        const f = $.let(Format.Engineering());
        $(Assert.equal(f.hasTag("engineering"), true));
    });

    test("Date round-trips format string", $ => {
        const f = $.let(Format.Date("YYYY-MM-DD"));
        const cfg = $.let(f.unwrap("date"));
        $(Assert.equal(cfg.format, "YYYY-MM-DD"));
    });

    test("Time round-trips format string", $ => {
        const f = $.let(Format.Time("HH:mm"));
        const cfg = $.let(f.unwrap("time"));
        $(Assert.equal(cfg.format, "HH:mm"));
    });

    test("DateTime round-trips format string", $ => {
        const f = $.let(Format.DateTime("YYYY-MM-DD HH:mm:ss"));
        const cfg = $.let(f.unwrap("datetime"));
        $(Assert.equal(cfg.format, "YYYY-MM-DD HH:mm:ss"));
    });
}, { platformFns: TestImpl });
