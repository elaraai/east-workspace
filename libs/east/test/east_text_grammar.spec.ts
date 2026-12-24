/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, ArrayType, BlobType, BooleanType, DateTimeType, DictType, FloatType, IntegerType, NullType, StringType, StructType, VariantType, VectorType, variant } from "../src/index.js";
import { describeEast as describe, assertEast as assert } from "./platforms.spec.js";

// What `parse` takes to be East text, on every runtime: which characters may
// stand between a value's parts, and which number a run of digits is.
await describe("East text grammar", (test) => {
    test("white space is what JavaScript calls white space", $ => {
        const integers = ArrayType(IntegerType);
        const spaces = [
            " ", "\t", "\n", "\v", "\f", "\r", "\u00a0", "\u1680", "\u2000", "\u200a", "\u2028", "\u2029",
            "\u202f", "\u205f", "\u3000", "\ufeff",
        ];
        for (const s of spaces) {
            $(assert.equal(East.value(`${s}[${s}1${s},${s}${s}2${s}]${s}`).parse(integers), [1n, 2n]));
        }
        const all = spaces.join("");
        const row = StructType({ a: DictType(StringType, IntegerType), b: VariantType({ no: NullType, yes: IntegerType }) });
        $(assert.equal(
            East.value(`(${all}a${all}=${all}{${all}"k"${all}:${all}1${all}}${all},${all}b${all}=${all}.yes${all}2${all})`).parse(row),
            { a: new Map([["k", 1n]]), b: variant("yes", 2n) },
        ));
        // After a word too, and after a case with nothing to hold.
        const words = StructType({ a: NullType, b: BooleanType, c: ArrayType(VariantType({ no: NullType, yes: IntegerType })) });
        for (const s of [...spaces, all]) {
            $(assert.equal(East.value(`null${s}`).parse(NullType), null));
            $(assert.equal(
                East.value(`(a=null${s},b=true${s},c=[.no${s},.no null${s}]${s})`).parse(words),
                { a: null, b: true, c: [variant("no", null), variant("no", null)] },
            ));
        }
        // In a string each stands for itself.
        $(assert.equal(East.value(`"${all}"`).parse(StringType), all));
        for (const other of ["\0", "\u0008", "\u001f", "\u0085", "\u180e", "\u200b", "\u2060"]) {
            $(assert.throws(East.value(`1${other}`).parse(IntegerType)));
            $(assert.throws(East.value(`${other}1`).parse(IntegerType)));
        }
    });

    test("a # starts no comment", $ => {
        const integers = ArrayType(IntegerType);
        for (const text of ["[1]#", "[1] # one", "#\n[1]", "[1, # one\n 2]", "[#]", "#"]) {
            $(assert.throws(East.value(text).parse(integers)));
        }
        $(assert.throws(East.value("0x#").parse(BlobType)));
        $(assert.throws(East.value("null#").parse(NullType)));
        $(assert.equal(East.value("\"# one\"").parse(StringType), "# one"));
    });

    test("a whole number read as a Float is the number it spells", $ => {
        for (const [text, printed] of [
            ["0", "0.0"], ["-0", "-0.0"], ["-00", "-0.0"], ["007", "7.0"], ["-12", "-12.0"],
            ["999999999999999", "999999999999999.0"], ["9007199254740993", "9007199254740992.0"],
            ["9223372036854775807", "9223372036854776000.0"], ["9223372036854775808", "9223372036854776000.0"],
            ["-9223372036854775809", "-9223372036854776000.0"], ["18446744073709551616", "18446744073709552000.0"],
            ["12345678901234567890123", "1.2345678901234568e+22"], [`1${"0".repeat(200)}`, "1e+200"],
            [`1${"0".repeat(400)}`, "Infinity"],
        ] as [string, string][]) {
            $(assert.equal(East.print(East.value(text).parse(FloatType)), printed));
            $(assert.equal(East.print(East.value(`vec[${text}]`).parse(VectorType(FloatType))), `vec[${printed}]`));
        }
        // `vec[` is one word: nothing stands between the two.
        $(assert.throws(East.value("vec [1]").parse(VectorType(FloatType))));
        $(assert.equal(East.value("007").parse(IntegerType), 7n));
        $(assert.throws(East.value("9223372036854775808").parse(IntegerType)));
    });

    test("a year is four digits, or a sign and six", $ => {
        for (const [ms, text] of [
            [-62135596800000n, "0001-01-01T00:00:00.000"], [253402300799999n, "9999-12-31T23:59:59.999"],
        ] as [bigint, string][]) {
            $(assert.equal(East.print(East.DateTime.fromEpochMilliseconds(ms)), text));
            $(assert.equal(East.value(text).parse(DateTimeType).toEpochMilliseconds(), ms));
        }
        $(assert.equal(East.print(East.value("+002024-02-29T23:59:59.5").parse(DateTimeType)), "2024-02-29T23:59:59.500"));
        for (const text of [
            "-000000-01-01T00:00:00.000", "+275760-09-13T00:00:00.001", "-271821-04-19T23:59:59.999", "-2024-01-01T00:00:00.000",
            "+2024-01-01T00:00:00.000", "002024-01-01T00:00:00.000", "+0002024-01-01T00:00:00.000", "10000-01-01T00:00:00.000",
        ]) {
            $(assert.throws(East.value(text).parse(DateTimeType)));
        }
    });

    test("a year outside 0 to 9999 prints with its sign and six digits, and reads back", $ => {
        for (const [ms, text] of [
            [-62167219200000n, "0000-01-01T00:00:00.000"], [-62167219200001n, "-000001-12-31T23:59:59.999"],
            [253402300800000n, "+010000-01-01T00:00:00.000"], [8640000000000000n, "+275760-09-13T00:00:00.000"],
            [-8640000000000000n, "-271821-04-20T00:00:00.000"],
        ] as [bigint, string][]) {
            $(assert.equal(East.print(East.DateTime.fromEpochMilliseconds(ms)), text));
            $(assert.equal(East.value(text).parse(DateTimeType).toEpochMilliseconds(), ms));
        }
    });

    test("a failure is placed by the characters before it", $ => {
        const strings = ArrayType(StringType);
        $(assert.throws(East.value("[\"\u00e9\", x]").parse(strings), /expected '"', got 'x' at \[1\] \(line 1, col 7\)/));
        $(assert.throws(East.value("[\"\u{1f600}\", x]").parse(strings), /expected '"', got 'x' at \[1\] \(line 1, col 8\)/));
        $(assert.throws(East.value("[\"\u00e9\",\n \u00e9]").parse(strings), /expected '"', got 'é' at \[1\] \(line 2, col 2\)/));
    });
});
