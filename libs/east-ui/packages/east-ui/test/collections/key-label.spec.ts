/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Exhaustive unit tests for {@link formatKeyLabel}, {@link dictKeyLabel} and
 * {@link isComplexKeyType} (#1903): presentation-only display strings for every
 * East key type — scalars, DateTime precision trimming, Options, Variants,
 * Structs (flat and nested), collections, Blobs, Recursive types, empty/unset
 * values, clamping, and both `EastType` and runtime `EastTypeValue` inputs.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType,
    BlobType,
    BooleanType,
    DateTimeType,
    DictType,
    FloatType,
    IntegerType,
    MatrixType,
    NullType,
    OptionType,
    RecursiveType,
    SetType,
    SortedMap,
    SortedSet,
    StringType,
    StructType,
    VariantType,
    VectorType,
    compareFor,
    matrix,
    none,
    parseFor,
    some,
    toEastTypeValue,
    variant,
    type EastType,
    type ValueTypeOf,
} from "@elaraai/east";
import {
    ValueTree,
    dictKeyLabel,
    formatKeyLabel,
    isComplexKeyType,
    type FormatKeyLabelOptions,
} from "@elaraai/east-ui/internal";

/** Asserts `formatKeyLabel` gives the same string whether passed an `EastType` or a runtime `EastTypeValue`. */
function expectLabel(type: EastType, key: unknown, expected: string, options?: FormatKeyLabelOptions): void {
    assert.equal(formatKeyLabel(type, key, options), expected);
    assert.equal(formatKeyLabel(toEastTypeValue(type), key, options), expected);
}

describe("isComplexKeyType (#1903)", () => {
    test("treats primitive scalars as simple and composite / binary types as complex", () => {
        const scalars: EastType[] = [NullType, BooleanType, IntegerType, FloatType, StringType, DateTimeType];
        for (const t of scalars) {
            assert.equal(isComplexKeyType(t), false, `${t.type} is simple`);
            assert.equal(isComplexKeyType(toEastTypeValue(t)), false, `${t.type} type-value is simple`);
        }

        const complex: EastType[] = [
            OptionType(StringType),
            VariantType({ a: NullType, b: StringType }),
            StructType({ a: StringType, b: IntegerType }),
            StructType({}),
            ArrayType(StringType),
            SetType(IntegerType),
            DictType(StringType, IntegerType),
            BlobType,
            VectorType(FloatType),
            MatrixType(FloatType),
            RecursiveType(self => VariantType({ nil: NullType, cons: StructType({ head: IntegerType, tail: self }) })),
        ];
        for (const t of complex) {
            assert.equal(isComplexKeyType(t), true, `${t.type} is complex`);
            assert.equal(isComplexKeyType(toEastTypeValue(t)), true, `${t.type} type-value is complex`);
        }
    });
});

describe("formatKeyLabel — scalars (#1903)", () => {
    test("String stays verbatim without quotes, including empty and special characters", () => {
        expectLabel(StringType, "H100", "H100");
        expectLabel(StringType, "North yard / bay 2", "North yard / bay 2");
        expectLabel(StringType, 'quoted "text"', 'quoted "text"');
        expectLabel(StringType, "North · Bay, 2", "North · Bay, 2");
        expectLabel(StringType, "", "");
    });

    test("Integer prints clean decimal digits without separators", () => {
        expectLabel(IntegerType, 0n, "0");
        expectLabel(IntegerType, 42n, "42");
        expectLabel(IntegerType, -7n, "-7");
        expectLabel(IntegerType, 10001n, "10001");
        expectLabel(IntegerType, 9007199254740993n, "9007199254740993");
    });

    test("Float prints cleanly without unnecessary trailing .0", () => {
        expectLabel(FloatType, 0, "0");
        expectLabel(FloatType, -0, "0");
        expectLabel(FloatType, 3.0, "3");
        expectLabel(FloatType, 3.5, "3.5");
        expectLabel(FloatType, -0.25, "-0.25");
        expectLabel(FloatType, Infinity, "Infinity");
        expectLabel(FloatType, -Infinity, "-Infinity");
        expectLabel(FloatType, NaN, "NaN");
    });

    test("Boolean prints true / false", () => {
        expectLabel(BooleanType, true, "true");
        expectLabel(BooleanType, false, "false");
    });

    test("Null prints an em dash standalone", () => {
        expectLabel(NullType, null, "—");
    });

    test("DateTime drops trailing zero time-of-day components while keeping full precision when non-zero", () => {
        expectLabel(DateTimeType, new Date("2026-10-01T00:00:00.000Z"), "2026-10-01");
        expectLabel(DateTimeType, new Date("2026-10-01T14:30:00.000Z"), "2026-10-01 14:30");
        expectLabel(DateTimeType, new Date("2026-10-01T00:05:00.000Z"), "2026-10-01 00:05");
        expectLabel(DateTimeType, new Date("2026-10-01T14:30:05.000Z"), "2026-10-01 14:30:05");
        expectLabel(DateTimeType, new Date("2026-10-01T00:00:05.000Z"), "2026-10-01 00:00:05");
        expectLabel(DateTimeType, new Date("2026-10-01T14:30:05.250Z"), "2026-10-01 14:30:05.250");
        expectLabel(DateTimeType, new Date("2026-10-01T00:00:00.001Z"), "2026-10-01 00:00:00.001");
        assert.equal(formatKeyLabel(DateTimeType, new Date(Number.NaN)), "[DateTime]");
    });

    test("Blob prints short hex verbatim and summarizes longer blobs without ' · '", () => {
        expectLabel(BlobType, new Uint8Array([]), "0x");
        expectLabel(BlobType, new Uint8Array([0x01, 0x0a, 0xff]), "0x010aff");
        expectLabel(BlobType, new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]), "0x0001020304050607");
        expectLabel(BlobType, new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), "0x00010203… (12 bytes)");
    });
});

describe("formatKeyLabel — Option and Variant (#1903)", () => {
    test("Option unwraps some and shows em dash for none or empty string", () => {
        expectLabel(OptionType(StringType), some("H100"), "H100");
        expectLabel(OptionType(StringType), none, "—");
        expectLabel(OptionType(StringType), some(""), "—");
        expectLabel(OptionType(IntegerType), some(0n), "0");
        expectLabel(OptionType(IntegerType), some(12n), "12");
        expectLabel(OptionType(OptionType(StringType)), some(some("nested")), "nested");
        expectLabel(OptionType(OptionType(StringType)), some(none), "—");
        expectLabel(OptionType(OptionType(StringType)), none, "—");
    });

    test("Variant with Null, Option, String, Integer and snake/camel tags reads cleanly", () => {
        const HallKey = VariantType({
            finishing: NullType,
            hall: OptionType(StringType),
            shared: StringType,
        });
        expectLabel(HallKey, variant("finishing", null), "Finishing");
        expectLabel(HallKey, variant("hall", some("H100")), "Hall: H100");
        expectLabel(HallKey, variant("hall", none), "Hall");
        expectLabel(HallKey, variant("hall", some("")), "Hall");
        expectLabel(HallKey, variant("shared", "S1"), "Shared: S1");

        const Sourced = VariantType({ erp: IntegerType, own: StringType, ink_fill: NullType, workOrder: StringType });
        expectLabel(Sourced, variant("erp", 10n), "Erp: 10");
        expectLabel(Sourced, variant("own", "Annex"), "Own: Annex");
        expectLabel(Sourced, variant("ink_fill", null), "Ink fill");
        expectLabel(Sourced, variant("workOrder", "WO-7"), "Work order: WO-7");
    });

    test("Variant with Struct, empty Struct, and nested Variant payloads", () => {
        const ComplexVariant = VariantType({
            batch: StructType({ site: StringType, no: IntegerType }),
            unit: StructType({}),
            unset: StructType({ a: OptionType(StringType), b: OptionType(IntegerType) }),
            nested: VariantType({ inner: StringType, idle: NullType }),
        });
        expectLabel(ComplexVariant, variant("batch", { site: "North", no: 2n }), "Batch: North, 2");
        expectLabel(ComplexVariant, variant("batch", { site: "North", no: 2n }), "Batch: North · 2", { structSeparator: " · " });
        expectLabel(ComplexVariant, variant("unit", {}), "Unit");
        expectLabel(ComplexVariant, variant("unset", { a: none, b: none }), "Unset");
        expectLabel(ComplexVariant, variant("unset", { a: some("A1"), b: none }), "Unset: A1");
        expectLabel(ComplexVariant, variant("nested", variant("inner", "X")), "Nested: Inner: X");
        expectLabel(ComplexVariant, variant("nested", variant("idle", null)), "Nested: Idle");
    });

    test("a Variant whose cases are named some and none with non-Null none is NOT treated as Option", () => {
        const NonOption = VariantType({ some: StringType, none: IntegerType });
        const parse = parseFor(NonOption);
        const vSome = parse('.some "x"');
        const vNone = parse(".none 5");
        assert.ok(vSome.success && vNone.success);
        expectLabel(NonOption, vSome.value, "Some: x");
        expectLabel(NonOption, vNone.value, "None: 5");
    });

    test("empty variant tag omits tag cleanly without leading punctuation", () => {
        const EmptyNull = VariantType({ "": NullType, named: StringType });
        expectLabel(EmptyNull, variant("", null), "—");
        const EmptyStr = VariantType({ "": StringType, named: StringType });
        expectLabel(EmptyStr, variant("", "hello"), "hello");
        expectLabel(EmptyStr, variant("", ""), "—");
        const Wrapped = StructType({ a: EmptyNull, b: StringType });
        expectLabel(Wrapped, { a: variant("", null), b: "x" }, "x");
    });
});

describe("formatKeyLabel — Struct, collections, Recursive and clamping (#1903)", () => {
    test("Struct joins fields with ', ' by default and ' · ' in dictKeyLabel", () => {
        const Placed = StructType({ yard: StringType, no: IntegerType });
        expectLabel(Placed, { yard: "North", no: 2n }, "North, 2");
        assert.equal(dictKeyLabel(Placed, { yard: "North", no: 2n }), "North · 2");

        const Slot = StructType({ day: DateTimeType, team: StringType, shift: StringType });
        const slot = { day: new Date("2026-10-01T00:00:00Z"), team: "Alpha", shift: "Day" };
        expectLabel(Slot, slot, "2026-10-01, Alpha, Day");
        assert.equal(dictKeyLabel(Slot, slot), "2026-10-01 · Alpha · Day");

        const JobId = StructType({
            order: StringType,
            on: VariantType({ machine: StringType, press: StringType, shared: StringType }),
        });
        expectLabel(JobId, { order: "ORD-1001", on: variant("press", "P1") }, "ORD-1001, Press: P1");
        assert.equal(dictKeyLabel(JobId, { order: "ORD-1001", on: variant("press", "P1") }), "ORD-1001 · Press: P1");
    });

    test("Struct omits Null, none, and empty string fields, falling back to em dash when all are absent", () => {
        expectLabel(StructType({}), {}, "—");
        const OptionalPair = StructType({ hall: OptionType(StringType), line: OptionType(StringType) });
        expectLabel(OptionalPair, { hall: some("H100"), line: some("L1") }, "H100, L1");
        expectLabel(OptionalPair, { hall: some("H100"), line: none }, "H100");
        expectLabel(OptionalPair, { hall: none, line: some("L1") }, "L1");
        expectLabel(OptionalPair, { hall: none, line: none }, "—");

        const WithZeros = StructType({ site: StringType, seq: IntegerType, active: BooleanType, tag: NullType });
        expectLabel(WithZeros, { site: "North", seq: 0n, active: false, tag: null }, "North, 0, false");
        expectLabel(WithZeros, { site: "", seq: 0n, active: false, tag: null }, "0, false");
    });

    test("nested Structs flatten cleanly into one separator-joined label", () => {
        const Nested = StructType({
            loc: StructType({ site: StringType, bay: IntegerType }),
            shift: StringType,
        });
        expectLabel(Nested, { loc: { site: "North", bay: 2n }, shift: "Day" }, "North, 2, Day");
        assert.equal(dictKeyLabel(Nested, { loc: { site: "North", bay: 2n }, shift: "Day" }), "North · 2 · Day");
    });

    test("Array, Set and Dict keys format without raw quotes or braces", () => {
        expectLabel(ArrayType(StringType), ["a", "b", "c"], "a, b, c");
        expectLabel(ArrayType(IntegerType), [1n, 2n], "1, 2");
        expectLabel(ArrayType(OptionType(StringType)), [some("a"), none, some("b")], "a, —, b");
        expectLabel(ArrayType(StringType), [], "—");

        expectLabel(SetType(StringType), new SortedSet(["x", "y"], compareFor(StringType)), "x, y");
        expectLabel(SetType(StringType), new SortedSet([], compareFor(StringType)), "—");

        expectLabel(DictType(StringType, IntegerType), new SortedMap([["a", 1n], ["b", 2n]], compareFor(StringType)), "a: 1, b: 2");
        expectLabel(DictType(StringType, IntegerType), new SortedMap([], compareFor(StringType)), "—");

        const WithArr = VariantType({ items: ArrayType(StringType) });
        expectLabel(WithArr, variant("items", ["a", "b"]), "Items: a, b");
        expectLabel(WithArr, variant("items", []), "Items");
    });

    test("Vector and Matrix keys format cleanly without raw vec/mat syntax", () => {
        expectLabel(VectorType(IntegerType), new BigInt64Array([1n, 2n, 3n]), "1, 2, 3");
        expectLabel(VectorType(FloatType), new Float64Array([-0, 3.0, 3.5]), "0, 3, 3.5");
        expectLabel(VectorType(BooleanType), new Uint8ClampedArray([1, 0, 1]), "true, false, true");
        expectLabel(VectorType(IntegerType), new BigInt64Array([]), "—");

        expectLabel(MatrixType(FloatType), matrix(new Float64Array([1, 2, 3, 4, 5, 6]), 2, 3), "2×3 matrix");
        expectLabel(MatrixType(IntegerType), matrix(new BigInt64Array([]), 0, 0), "0×0 matrix");
    });

    test("large collections short-circuit without formatting every element", () => {
        const big = Array.from({ length: 10_000 }, (_, i) => BigInt(i));
        const rendered = formatKeyLabel(ArrayType(IntegerType), big);
        assert.equal(rendered.length, 201);
        assert.ok(rendered.startsWith("0, 1, 2, "));
        assert.ok(rendered.endsWith("…"));

        const bigVec = new BigInt64Array(10_000);
        for (let i = 0; i < bigVec.length; i++) bigVec[i] = BigInt(i);
        const vecRendered = formatKeyLabel(VectorType(IntegerType), bigVec);
        assert.equal(vecRendered, rendered);
    });

    test("Recursive keys unroll cleanly (including wrapping scalars) and cap runaway depth", () => {
        const RecScalar = RecursiveType(() => StringType);
        expectLabel(RecScalar, "plain", "plain");

        const ListType = RecursiveType(self => VariantType({
            nil: NullType,
            cons: StructType({ head: IntegerType, tail: self }),
        }));
        expectLabel(ListType, variant("nil", null), "Nil");
        const two = variant("cons", { head: 1n, tail: variant("cons", { head: 2n, tail: variant("nil", null) }) });
        expectLabel(ListType, two, "Cons: 1, Cons: 2, Nil");

        let deep: unknown = variant("nil", null);
        for (let i = 0; i < 40; i++) deep = variant("cons", { head: BigInt(i), tail: deep });
        const rendered = formatKeyLabel(ListType, deep);
        assert.ok(rendered.includes("…"), `deep recursive key should cap cleanly: ${rendered}`);
    });

    test("long labels clamp at 200 characters with an ellipsis", () => {
        const longText = "x".repeat(250);
        const clamped = formatKeyLabel(StringType, longText);
        assert.equal(clamped.length, 201);
        assert.ok(clamped.endsWith("…"));
    });

    test("Search Records default labels never introduce ' · ' on their own", () => {
        const cases: [EastType, unknown][] = [
            [StructType({ yard: StringType, no: IntegerType }), { yard: "North", no: 2n }],
            [VariantType({ hall: OptionType(StringType), finishing: NullType }), variant("hall", some("H100"))],
            [StructType({ order: StringType, on: VariantType({ press: StringType }) }), { order: "O1", on: variant("press", "P1") }],
            [BlobType, new Uint8Array(16)],
            [ArrayType(StringType), ["a", "b"]],
            [SetType(StringType), new SortedSet(["a", "b"], compareFor(StringType))],
            [DictType(StringType, IntegerType), new SortedMap([["a", 1n]], compareFor(StringType))],
            [VectorType(IntegerType), new BigInt64Array([1n, 2n])],
            [MatrixType(FloatType), matrix(new Float64Array([1, 2, 3, 4]), 2, 2)],
        ];
        for (const [t, v] of cases) {
            const label = formatKeyLabel(t, v);
            assert.equal(label.includes(" · "), false, `expected no ' · ' in ${JSON.stringify(label)}`);
        }
    });

    test("ValueTree.materialize uses dictKeyLabel for Variant and Option dict keys while preserving canonical key", () => {
        const HallKey = VariantType({ finishing: NullType, hall: OptionType(StringType), shared: StringType });
        const T = DictType(HallKey, IntegerType);
        const data = new SortedMap<ValueTypeOf<typeof HallKey>, bigint>([
            [variant("finishing", null), 1n],
            [variant("hall", none), 2n],
            [variant("hall", some("H100")), 3n],
            [variant("shared", "S1"), 4n],
        ], compareFor(HallKey));
        const node = ValueTree.materialize(T, data);
        if (node.type !== "dict") assert.fail(`expected dict node, got ${node.type}`);
        assert.deepEqual(node.value.entries.map(e => [e.key, e.label]), [
            [".finishing", "Finishing"],
            [".hall .none", "Hall"],
            ['.hall .some "H100"', "Hall: H100"],
            ['.shared "S1"', "Shared: S1"],
        ]);
    });
});
