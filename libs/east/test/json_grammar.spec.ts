/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, ArrayType, FloatType, IntegerType, NullType, BooleanType, StringType, StructType, VariantType, variant } from "../src/index.js";
import { describeEast as describe, assertEast as assert } from "./platforms.spec.js";

// What `parseJson` takes to be a JSON document, on every runtime: what
// JavaScript's JSON.parse does, no more and no less. A text that is not one is
// refused whatever its beginning says, so a document cut short, joined to
// another or followed by an error page never reads as a value.
await describe("JSON grammar", (test) => {
    test("nothing but white space follows the document", $ => {
        const integers = ArrayType(IntegerType);
        $(assert.equal(East.value(" \t\r\n[ \"1\" , \"2\" ] \t\r\n").parseJson(integers), [1n, 2n]));
        for (const text of [
            "[\"1\"][\"2\"]", "[\"1\"]]", "[\"1\"] x", "[\"1\"],", "[\"1\"]\0", "[\"1\"]<html>",
            "[\"1\"]\u00a0", "[\"1\"", "[\"1\",]", "[,]", "[\"1\" \"2\"]", "", " ",
        ]) {
            $(assert.throws(East.value(text).parseJson(integers)));
        }
        $(assert.throws(East.value("nullx").parseJson(NullType)));
        $(assert.throws(East.value("truefalse").parseJson(BooleanType)));
        $(assert.throws(East.value("1,000").parseJson(FloatType)));
    });

    test("a byte-order mark is no white space", $ => {
        $(assert.throws(East.value("\ufeff[\"1\"]").parseJson(ArrayType(IntegerType))));
        $(assert.throws(East.value("[\"1\"]\ufeff").parseJson(ArrayType(IntegerType))));
    });

    test("a number is written in full", $ => {
        const zeros = "0".repeat(200);
        for (const [text, value] of [
            ["0", 0], ["-0", -0], ["-0.5", -0.5], ["10.25", 10.25], ["1e3", 1000], ["1E+3", 1000],
            ["25e-1", 2.5], ["1e400", Infinity], ["-1e400", -Infinity], ["1e-400", 0],
            [`1${zeros}`, 1e200], [`0.${zeros}1`, 1e-201], [`1${zeros}e-200`, 1],
            ["123456789012345678901234567890", 123456789012345678901234567890],
        ] as [string, number][]) {
            $(assert.equal(East.value(text).parseJson(FloatType), value));
        }
        for (const text of [
            "-", "+1", "1.", ".5", "-.5", "007", "-01", "1e", "1e+", "1.e3", "0x10", "1_000",
            "Infinity", "-Infinity", "NaN", "1 2", "--1", "1.2.3",
        ]) {
            $(assert.throws(East.value(text).parseJson(FloatType)));
        }
    });

    test("a string holds no bare control character and no escape JSON has not", $ => {
        $(assert.equal(East.value("\"\\\"\\\\\\/\\b\\f\\n\\r\\t\\u0041\"").parseJson(StringType), "\"\\/\b\f\n\r\tA"));
        $(assert.equal(East.value("\"\u007f\u2028\"").parseJson(StringType), "\u007f\u2028"));
        $(assert.equal(East.value("\"\\u0000\"").parseJson(StringType), "\0"));
        for (const text of [
            "\"C:\\dir\"", "\"a\nb\"", "\"a\tb\"", "\"a\u0000b\"", "\"\u001f\"", "\"\\x41\"", "\"\\'\"",
            "\"\\u12\"", "\"\\u 041\"", "\"\\U0041\"", "\"a", "\"a\\\"", "'a'",
        ]) {
            $(assert.throws(East.value(text).parseJson(StringType)));
        }
    });

    test("half of a character reads as U+FFFD", $ => {
        for (const [text, value] of [
            ["\\ud83d", "\ufffd"], ["\\ude00", "\ufffd"], ["a\\ud83db", "a\ufffdb"], ["\\ude00\\ud83d", "\ufffd\ufffd"],
            ["\\ud83d\\ud83d\\ude00", "\ufffd\u{1F600}"], ["\\ud83d\\ude00", "\u{1F600}"], ["\\uD83D\\uDE00\\uDE00", "\u{1F600}\ufffd"],
        ] as [string, string][]) {
            $(assert.equal(East.value(`"${text}"`).parseJson(StringType), value));
            $(assert.equal(East.value(`["${text}"]`).parseJson(ArrayType(StringType)), [value]));
            $(assert.equal(East.value(`"${text}"`).parseJson(StringType).encodeUtf8(), new TextEncoder().encode(value)));
        }
    });

    test("what is passed over is held to the same grammar", $ => {
        // A Variant takes other fields beside its type and value, and passes
        // over them.
        const choice = VariantType({ no: NullType, yes: IntegerType });
        const yes = (other: string) => `{"other":${other},"type":"yes","value":"1"}`;
        for (const other of ["1.5", "[1,[2,{}]]", "{\"a\":[],\"b\":\"\\u0041\"}", "true", "null"]) {
            $(assert.equal(East.value(yes(other)).parseJson(choice), variant("yes", 1n)));
        }
        for (const other of ["01", "[1,]", "[1}", "{\"a\"}", "{a:1}", "{\"a\":1,}", "tru", "\"\\x\"", ""]) {
            $(assert.throws(East.value(yes(other)).parseJson(choice)));
        }
        // And so is a value written before the type that says how to read it.
        $(assert.equal(East.value("{\"value\":\"1\",\"type\":\"yes\"}").parseJson(choice), variant("yes", 1n)));
        $(assert.throws(East.value("{\"value\":\"1\\x\",\"type\":\"yes\"}").parseJson(choice)));
    });

    test("a field written twice keeps the last", $ => {
        $(assert.equal(East.value("{\"a\":\"1\",\"a\":\"2\"}").parseJson(StructType({ a: IntegerType })), { a: 2n }));
        $(assert.throws(East.value("{\"a\":\"1\" \"a\":\"2\"}").parseJson(StructType({ a: IntegerType }))));
    });
});
