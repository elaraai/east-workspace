/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A primitive value as a `LiteralValueType` (`src/shared/literal.ts`), which
 * a Table's cells and a Stat's value are built with: every case holds its
 * value at the type its name says; a name is a case only where a literal has
 * one; and a Stat refuses a value no literal holds.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    BlobType, BooleanType, DateTimeType, East, FloatType, IntegerType, LiteralValueType, NullType, StringType,
    equalFor, printFor, variant, type EastType, type Expr, type ValueTypeOf,
} from "@elaraai/east";
import { isLiteralCase, literalCase, type LiteralCase } from "../../src/shared/literal.js";
import { Stat } from "../../src/display/stat/index.js";

type Literal = ValueTypeOf<typeof LiteralValueType>;
const sameLiteral = equalFor(LiteralValueType);
const printLiteral = printFor(LiteralValueType);

/** The literal a name and a value make, as East evaluates it. */
function made(name: LiteralCase, value: Expr<EastType>): Literal {
    return East.compile(East.function([], LiteralValueType, () => East.value(literalCase(name, value), LiteralValueType)), [])();
}

describe("a primitive value as a LiteralValueType", () => {
    const at = new Date(Date.UTC(2026, 5, 29));
    const bytes = new Uint8Array([1, 2, 3]);
    const cases: [LiteralCase, Expr<EastType>, Literal][] = [
        ["Null", East.value(null, NullType), variant("Null", null)],
        ["Boolean", East.value(true, BooleanType), variant("Boolean", true)],
        ["Integer", East.value(42n, IntegerType), variant("Integer", 42n)],
        ["Float", East.value(1.5, FloatType), variant("Float", 1.5)],
        ["String", East.value("press", StringType), variant("String", "press")],
        ["DateTime", East.value(at, DateTimeType), variant("DateTime", at)],
        ["Blob", East.value(bytes, BlobType), variant("Blob", bytes)],
    ];

    test("every case of a literal has its name, and holds its value at that type", () => {
        // Each case of the type is among the cases here, so a case added to it is one this spec must name.
        assert.deepEqual(cases.map(([name]) => name).sort(), Object.keys(LiteralValueType.cases).sort());
        for (const [name, value, want] of cases) {
            const got = made(name, value);
            assert.ok(sameLiteral(got, want), `${name}: ${printLiteral(got)}, not ${printLiteral(want)}`);
        }
    });

    test("a name is a case only where a literal has one", () => {
        for (const [name] of cases) assert.equal(isLiteralCase(name), true, name);
        for (const name of ["Struct", "Array", "Dict", "Variant", "Function", "Never", "integer", "", "toString", "constructor"]) {
            assert.equal(isLiteralCase(name), false, name);
        }
    });

    test("a Stat's value is the literal of its type, and a value no literal holds is refused in words", () => {
        assert.doesNotThrow(() => Stat.Root({ label: "Rows", value: 12n }));
        assert.doesNotThrow(() => Stat.Root({ label: "Rate", value: 0.42 }));
        assert.doesNotThrow(() => Stat.Root({ label: "State", value: "ready" }));
        assert.throws(() => Stat.Root({ label: "Rows", value: East.value([1n, 2n]) as never }), {
            message: "Stat: its value is of type Array — a Stat shows an Integer, a Float or a String",
        });
    });
});
