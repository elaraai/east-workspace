/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, ArrayType, BlobType, DictType, FloatType, IntegerType, NullType, StringType, StructType, VariantType, VectorType, variant } from "../src/index.js";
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

    test("a failure is placed by the characters before it", $ => {
        const strings = ArrayType(StringType);
        $(assert.throws(East.value("[\"\u00e9\", x]").parse(strings), /expected '"', got 'x' at \[1\] \(line 1, col 7\)/));
        $(assert.throws(East.value("[\"\u{1f600}\", x]").parse(strings), /expected '"', got 'x' at \[1\] \(line 1, col 8\)/));
        $(assert.throws(East.value("[\"\u00e9\",\n \u00e9]").parse(strings), /expected '"', got 'é' at \[1\] \(line 2, col 2\)/));
    });
});
