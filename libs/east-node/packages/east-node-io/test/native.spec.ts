/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A driver's values, read into East values: the check that types one, and the
 * two conversions the SQL drivers share.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BlobType, BooleanType, DateTimeType, FloatType, IntegerType, NullType, StringType, isValueOf } from "@elaraai/east";
import type { EastType } from "@elaraai/east";
import { isNativeValueOf, nativeDateTime, nativeInteger } from "../src/native.js";

/** Everything a driver has been seen to give, and what none should. */
const GIVEN: readonly (readonly [string, unknown])[] = [
    ["null", null],
    ["undefined", undefined],
    ["true", true],
    ["false", false],
    ["a whole number", 42],
    ["a fraction", 1.5],
    ["NaN", Number.NaN],
    ["a bigint", 42n],
    ["text", "42"],
    ["empty text", ""],
    ["a date", new Date(0)],
    ["bytes", new Uint8Array([1, 2, 3])],
    ["a buffer", Buffer.from([1, 2, 3])],
    ["an object", { a: 1 }],
    ["an array", [1, 2, 3]],
    ["a symbol", Symbol("s")],
];

/** The East types a column or a field is read as. */
const TYPES: readonly (readonly [string, EastType])[] = [
    ["Null", NullType],
    ["Boolean", BooleanType],
    ["Integer", IntegerType],
    ["Float", FloatType],
    ["String", StringType],
    ["DateTime", DateTimeType],
    ["Blob", BlobType],
];

/** The kind of a value, read from the type each check leaves it with. */
function kindOf(value: unknown): string {
    if (isNativeValueOf(value, NullType)) {
        const nothing: null = value;
        return `null ${String(nothing)}`;
    } else if (isNativeValueOf(value, BooleanType)) {
        const flag: boolean = value;
        return `boolean ${flag ? "yes" : "no"}`;
    } else if (isNativeValueOf(value, IntegerType)) {
        const integer: bigint = value;
        return `integer ${integer + 1n}`;
    } else if (isNativeValueOf(value, FloatType)) {
        const float: number = value;
        return `float ${float.toFixed(1)}`;
    } else if (isNativeValueOf(value, StringType)) {
        const text: string = value;
        return `text ${text.toUpperCase()}`;
    } else if (isNativeValueOf(value, DateTimeType)) {
        const moment: Date = value;
        return `moment ${moment.getTime()}`;
    } else if (isNativeValueOf(value, BlobType)) {
        const bytes: Uint8Array = value;
        return `bytes ${bytes.length}`;
    }
    return "none";
}

describe("isNativeValueOf", () => {
    it("says what East's isValueOf says, of every value against every type", () => {
        for (const [typeName, type] of TYPES) {
            for (const [valueName, value] of GIVEN) {
                assert.equal(isNativeValueOf(value, type), isValueOf(value, type), `${valueName} against ${typeName}`);
            }
        }
    });

    it("knows each value as exactly one type, or none", () => {
        const expected: Record<string, string | null> = {
            "null": "Null",
            "undefined": null,
            "true": "Boolean",
            "false": "Boolean",
            "a whole number": "Float",
            "a fraction": "Float",
            "NaN": "Float",
            "a bigint": "Integer",
            "text": "String",
            "empty text": "String",
            "a date": "DateTime",
            "bytes": "Blob",
            "a buffer": "Blob",
            "an object": null,
            "an array": null,
            "a symbol": null,
        };
        for (const [valueName, value] of GIVEN) {
            const found = TYPES.filter(([, type]) => isNativeValueOf(value, type)).map(([typeName]) => typeName);
            assert.deepEqual(found, expected[valueName] === null ? [] : [expected[valueName]], valueName);
        }
    });

    it("leaves the value typed as what it was found to be", () => {
        assert.equal(kindOf(null), "null null");
        assert.equal(kindOf(true), "boolean yes");
        assert.equal(kindOf(false), "boolean no");
        assert.equal(kindOf(41n), "integer 42");
        assert.equal(kindOf(1.25), "float 1.3");
        assert.equal(kindOf("abc"), "text ABC");
        assert.equal(kindOf(new Date(5)), "moment 5");
        assert.equal(kindOf(Buffer.from([1, 2])), "bytes 2");
        assert.equal(kindOf(undefined), "none");
        assert.equal(kindOf({}), "none");
    });
});

describe("nativeInteger", () => {
    it("reads a whole number", () => {
        assert.equal(nativeInteger(42), 42n);
        assert.equal(nativeInteger(-7), -7n);
        assert.equal(nativeInteger(0), 0n);
        assert.equal(nativeInteger(-0), 0n);
        assert.equal(nativeInteger(2 ** 53), 9007199254740992n);
    });

    it("reads a bigint as itself", () => {
        assert.equal(nativeInteger(5n), 5n);
        assert.equal(nativeInteger(-9223372036854775808n), -9223372036854775808n);
    });

    it("reads an integer's digits, past what a number holds", () => {
        assert.equal(nativeInteger("42"), 42n);
        assert.equal(nativeInteger("-1"), -1n);
        assert.equal(nativeInteger("9223372036854775807"), 9223372036854775807n);
        assert.equal(nativeInteger(" 12 "), 12n);
        assert.equal(nativeInteger(""), 0n);
    });

    it("reads a boolean as 1 or 0", () => {
        assert.equal(nativeInteger(true), 1n);
        assert.equal(nativeInteger(false), 0n);
    });

    it("refuses a number that is not whole", () => {
        for (const value of [1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
            assert.throws(() => nativeInteger(value), RangeError, String(value));
        }
    });

    it("refuses text that is not an integer's digits", () => {
        for (const value of ["abc", "1.5", "1e3", "12abc"]) {
            assert.throws(() => nativeInteger(value), SyntaxError, value);
        }
    });

    it("refuses what is not a number, a bigint, text or a boolean, naming it", () => {
        const refused: readonly (readonly [unknown, string])[] = [
            [null, "[object Null]"],
            [undefined, "[object Undefined]"],
            [{}, "[object Object]"],
            [[1], "[object Array]"],
            [new Date(0), "[object Date]"],
            [Buffer.from("12"), "[object Uint8Array]"],
            [Symbol("s"), "[object Symbol]"],
        ];
        for (const [value, named] of refused) {
            assert.throws(() => nativeInteger(value), { name: "TypeError", message: `Cannot convert ${named} to an integer` });
        }
    });
});

describe("nativeDateTime", () => {
    it("reads a moment's text", () => {
        assert.equal(nativeDateTime("2025-01-15T10:30:00.000Z").getTime(), Date.UTC(2025, 0, 15, 10, 30, 0, 0));
        assert.equal(nativeDateTime("1970-01-01T00:00:00Z").getTime(), 0);
    });

    it("reads milliseconds since 1970", () => {
        assert.equal(nativeDateTime(0).getTime(), 0);
        assert.equal(nativeDateTime(1736937000000).getTime(), 1736937000000);
        assert.equal(nativeDateTime(-1).getTime(), -1);
    });

    it("reads a Date as a copy of it", () => {
        const given = new Date(1736937000000);
        const read = nativeDateTime(given);
        assert.equal(read.getTime(), given.getTime());
        assert.notEqual(read, given);
    });

    it("reads text that is no moment as an invalid date, as JavaScript does", () => {
        assert.ok(Number.isNaN(nativeDateTime("not a moment").getTime()));
        assert.ok(Number.isNaN(nativeDateTime(Number.NaN).getTime()));
    });

    it("refuses what is not a Date, text or a number, naming it", () => {
        const refused: readonly (readonly [unknown, string])[] = [
            [null, "[object Null]"],
            [undefined, "[object Undefined]"],
            [5n, "[object BigInt]"],
            [true, "[object Boolean]"],
            [{}, "[object Object]"],
            [Buffer.from("2025"), "[object Uint8Array]"],
        ];
        for (const [value, named] of refused) {
            assert.throws(() => nativeDateTime(value), { name: "TypeError", message: `Cannot convert ${named} to a date and time` });
        }
    });
});
