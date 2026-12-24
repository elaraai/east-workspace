/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The key-search grammar's queries as a keyed source's `seek` is asked them,
 * and as one range of the key's flattened leaves (#1621): what a search asks
 * inside a longer key, an index's `{ik, k}` under one `ik`. Each range is held
 * to what {@link findKeyInline} finds for its query, over decoded keys in
 * East's order, for every form a search box makes, at each key type a record
 * holds, edge values among them.
 *
 * Pure `node:test` over decoded values (no East expression methods, so no
 * companion examples file).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    BlobType, BooleanType, DateTimeType, FloatType, IntegerType, NullType, OptionType, StringType, StructType, VariantType, VectorType,
    compareFor, equalFor, none, parseFor, printFor, some, toEastTypeValue, variant,
    type EastType,
} from "@elaraai/east";
import { SeekQueryType } from "@elaraai/east-ui";
import {
    expandKeyQueries, findKeyInline, findKeyRuns, findKeysInline, keyQueryRange, parseKeyInput, seekKeyRuns, toSeekQuery, variantStringCases,
    type DatasetKeyMatchRange, type DatasetKeyQuery, type KeyQueryRange, type KeySeekSource, type SeekQueryValue,
} from "@elaraai/east-ui/internal";
import { queriesOf } from "./key-queries.js";

const MAX = (1n << 63n) - 1n;
const MIN = -(1n << 63n);
const printString = printFor(StringType);
const printInteger = printFor(IntegerType);

/** A DateTime, read by East from its literal. */
function instant(text: string): Date {
    const parsed = parseFor(DateTimeType)(text);
    if (!parsed.success) throw new Error(parsed.error);
    return parsed.value;
}

/**
 * Where a range lands among keys, as a `range` seek places it: the first key at
 * or past `from`, up to the first at or past `to` — and for an exact key, the
 * first of them where it is that key.
 */
function seekRange(type: EastType, keys: readonly unknown[], range: KeyQueryRange): DatasetKeyMatchRange {
    const query: DatasetKeyQuery = range.to === undefined ? { from: [...range.from] } : { from: [...range.from], to: [...range.to] };
    const at = findKeyInline(toEastTypeValue(type), keys, query);
    if (range.exact === undefined) return at;
    const found = at.count > 0 && equalFor(toEastTypeValue(type))(keys[at.row], range.exact);
    return { found, row: at.row, count: found ? 1 : 0 };
}

/** Holds a query's range to what findKeyInline finds for the query. */
function holds(type: EastType, keys: readonly unknown[], query: DatasetKeyQuery): void {
    const typeValue = toEastTypeValue(type);
    const expected = findKeyInline(typeValue, keys, query);
    const range = keyQueryRange(typeValue, query);
    const label = JSON.stringify(query);
    if (range === null) {
        assert.equal(expected.count, 0, `${label} is no range, though findKeyInline finds ${expected.count}`);
        return;
    }
    assert.deepEqual(seekRange(type, keys, range), expected, `${label} as ${JSON.stringify({ from: range.from, to: range.to })}`);
}

/** Each key type, and its probes (two in three of them keys). */
const CASES: { name: string; type: EastType; probes: unknown[] }[] = [
    {
        name: "a String, by code point: the surrogates' block, the last code point, NUL",
        type: StringType,
        probes: ["", "a", "a\u0000", "ab", "abc", "b", "ba", "퟿", "퟿x", "", "￿", "\u{10000}", "\u{10FFFF}",
            "\u{10FFFF}\u{10FFFF}", "z", "z\u{10FFFF}", "z\u{10FFFF}a", "{"],
    },
    { name: "an Integer, its least and its last", type: IntegerType, probes: [MIN, MIN + 1n, -1n, 0n, 1n, 2n, MAX - 1n, MAX] },
    {
        name: "a Float: -0 before 0, NaN after +Infinity, the steps by the zeros",
        type: FloatType,
        probes: [-Infinity, -Number.MAX_VALUE, -1.5, -5e-324, -0, 0, 5e-324, 1.5, Number.MAX_VALUE, Infinity, NaN],
    },
    {
        name: "a DateTime, its first and last instants and the years past 9999 among them",
        type: DateTimeType,
        probes: [instant("-271821-04-20T00:00:00.000"), instant("0000-01-01T00:00:00.000"), instant("2024-02-29T12:00:00.000"),
            instant("2024-02-29T12:00:00.001"), instant("9999-12-31T23:59:59.999"), instant("+010000-01-01T00:00:00.000"),
            instant("+275760-09-13T00:00:00.000")],
    },
    { name: "a Boolean", type: BooleanType, probes: [false, true] },
    {
        name: "a Struct of a String and an Integer",
        type: StructType({ press: StringType, seq: IntegerType }),
        probes: [{ press: "", seq: 0n }, { press: "p", seq: MAX }, { press: "press-1", seq: 1n }, { press: "press-1", seq: 2n },
            { press: "press-1", seq: MAX }, { press: "press-10", seq: MIN }, { press: "press-2", seq: 5n }, { press: "q", seq: 0n }],
    },
    {
        name: "a Struct ending in a Boolean, whose last value carries",
        type: StructType({ s: StringType, flag: BooleanType }),
        probes: [{ s: "a", flag: false }, { s: "a", flag: true }, { s: "a\u0000", flag: false }, { s: "ab", flag: true }, { s: "b", flag: true }],
    },
    {
        name: "a nested Struct, its leading field a Struct",
        type: StructType({ g: StructType({ x: IntegerType, y: StringType }), id: StringType }),
        probes: [{ g: { x: 1n, y: "a" }, id: "p" }, { g: { x: 1n, y: "a" }, id: "q" }, { g: { x: 1n, y: "b" }, id: "p" },
            { g: { x: 2n, y: "" }, id: "" }, { g: { x: MAX, y: "z" }, id: "z" }, { g: { x: MAX, y: "z\u{10FFFF}" }, id: "a" }],
    },
    {
        name: "a Struct with an Option, a Variant whose next case starts at its least",
        type: StructType({ site: StringType, slot: OptionType(IntegerType) }),
        probes: [{ site: "a", slot: none }, { site: "a", slot: some(MIN) }, { site: "a", slot: some(0n) }, { site: "a", slot: some(MAX) },
            { site: "a\u0000", slot: none }, { site: "b", slot: some(3n) }],
    },
    {
        name: "a Struct with a Blob",
        type: StructType({ name: StringType, tag: BlobType }),
        probes: [{ name: "a", tag: new Uint8Array([]) }, { name: "a", tag: new Uint8Array([0]) }, { name: "a", tag: new Uint8Array([0, 0]) },
            { name: "a", tag: new Uint8Array([1]) }, { name: "b", tag: new Uint8Array([255]) }],
    },
    {
        name: "a Struct with an Option of a DateTime, whose next case starts at the first instant",
        type: StructType({ site: StringType, due: OptionType(DateTimeType) }),
        probes: [{ site: "a", due: none }, { site: "a", due: some(instant("-271821-04-20T00:00:00.000")) },
            { site: "a", due: some(instant("2024-02-29T12:00:00.000")) }, { site: "a", due: some(instant("+275760-09-13T00:00:00.000")) },
            { site: "a\u0000", due: none }, { site: "b", due: none }],
    },
];

describe("keyQueryRange", () => {
    for (const { name, type, probes } of CASES) {
        test(`finds what findKeyInline finds, for every query of ${name}`, () => {
            const compare = compareFor(toEastTypeValue(type));
            const keys = probes.filter((_, i) => i % 3 !== 1).sort(compare);
            const queries = queriesOf(type, probes);
            assert.ok(queries.length > probes.length * 3, "the queries span every form");
            for (const query of queries) holds(type, keys, query);
        });
    }

    test("finds what a search box asks of a Struct key, typed", () => {
        const type = StructType({ press: StringType, seq: IntegerType });
        const keys = [{ press: "press-1", seq: 1n }, { press: "press-1", seq: 2n }, { press: "press-1", seq: 7n }, { press: "press-10", seq: 1n },
            { press: "press-2", seq: 4n }, { press: "q", seq: 0n }];
        for (const text of ["", "p", "press-1", "press-1,", "press-1, 2", "\"press-1\", 2", "(press=\"press-1\", seq=7)", "press-1..press-2",
            "..press-10", "press-1, 2..press-1, 7", "press-1, 2..", "press-3", "press-1, 3"]) {
            const parsed = parseKeyInput(toEastTypeValue(type), text);
            assert.equal(parsed.kind, "query", text);
            if (parsed.kind === "query") holds(type, keys, parsed.query);
        }
    });

    test("ends a prefix at its last code point raised, past the surrogates, a last code point carrying", () => {
        const at = (prefix: string) => keyQueryRange(toEastTypeValue(StringType), { prefix });
        assert.deepEqual(at("a퟿"), { from: [printString("a퟿")], to: [printString("a")] });
        assert.deepEqual(at("a￿"), { from: [printString("a￿")], to: [printString("a\u{10000}")] });
        assert.deepEqual(at("z\u{10FFFF}"), { from: [printString("z\u{10FFFF}")], to: [printString("{")] });
        // Every String past these starts with them: the run is open at its end.
        assert.deepEqual(at("\u{10FFFF}"), { from: [printString("\u{10FFFF}")], to: undefined });
        assert.deepEqual(at(""), { from: [printString("")], to: undefined });
    });

    test("ends leading fields where the last of them changes, a last value carrying into the one before", () => {
        const type = toEastTypeValue(StructType({ s: StringType, flag: BooleanType }));
        const after = [printString("a\u0000")];
        assert.deepEqual(keyQueryRange(type, { fields: [printString("a"), "true"] }), { from: [printString("a"), "true"], to: after });
        assert.deepEqual(keyQueryRange(type, { key: "(s=\"a\", flag=true)" }), { from: [printString("a"), "true"], to: after });
        assert.deepEqual(keyQueryRange(type, { fields: [printString("a"), "false"] }), { from: [printString("a"), "false"], to: [printString("a"), "true"] });
        // A prefix nothing ends — every String past it starts with it — ends where the leading fields do.
        assert.deepEqual(keyQueryRange(type, { fields: [], prefix: "" }), { from: [printString("")], to: undefined });
        const nested = toEastTypeValue(StructType({ k: StructType({ s: StringType, t: StringType }), n: IntegerType }));
        assert.deepEqual(keyQueryRange(nested, { fields: ["(s=\"a\", t=\"\u{10FFFF}\")"] }),
            { from: [printString("a"), printString("\u{10FFFF}")], to: [printString("a"), printString("\u{10FFFF}\u0000")] });
    });

    test("reads a nested key's leading field at its own type, and lays it out as its leaves", () => {
        const type = toEastTypeValue(StructType({ g: StructType({ x: IntegerType, y: StringType }), id: StringType }));
        assert.deepEqual(keyQueryRange(type, { fields: ["(x=1, y=\"a\")"] }), { from: ["1", printString("a")], to: ["1", printString("a\u0000")] });
        assert.deepEqual(keyQueryRange(type, { fields: ["(x=1, y=\"a\")"], prefix: "p" }),
            { from: ["1", printString("a"), printString("p")], to: ["1", printString("a"), printString("q")] });
        assert.equal(keyQueryRange(type, { fields: ["1"] }), null, "a leaf's literal is no literal of its field");
    });

    test("ends each type's value at the one after it in East's order", () => {
        const end = (type: EastType, key: string) => keyQueryRange(toEastTypeValue(type), { key })?.to;
        assert.deepEqual(end(IntegerType, printInteger(MAX - 1n)), [printInteger(MAX)]);
        assert.equal(end(IntegerType, printInteger(MAX)), undefined, "no Integer is past the last");
        assert.deepEqual(end(FloatType, "-0.0"), ["0.0"]);
        assert.deepEqual(end(FloatType, "0.0"), ["5e-324"]);
        assert.deepEqual(end(FloatType, "-5e-324"), ["-0.0"]);
        assert.deepEqual(end(FloatType, "-Infinity"), [printFor(FloatType)(-Number.MAX_VALUE)]);
        assert.deepEqual(end(FloatType, "Infinity"), ["NaN"]);
        assert.equal(end(FloatType, "NaN"), undefined, "NaN is last");
        assert.deepEqual(end(BooleanType, "false"), ["true"]);
        assert.equal(end(BooleanType, "true"), undefined);
        assert.deepEqual(end(DateTimeType, "2024-02-29T23:59:59.999"), ["2024-03-01T00:00:00.000"]);
        assert.deepEqual(end(DateTimeType, "9999-12-31T23:59:59.999"), ["+010000-01-01T00:00:00.000"]);
        assert.equal(end(DateTimeType, "+275760-09-13T00:00:00.000"), undefined, "no DateTime is past the last");
        const Slot = StructType({ site: StringType, slot: OptionType(IntegerType) });
        assert.deepEqual(end(Slot, "(site=\"a\", slot=.none)"), [printString("a"), printFor(OptionType(IntegerType))(some(MIN))]);
        assert.deepEqual(end(Slot, `(site="a", slot=.some ${printInteger(MAX)})`), [printString("a\u0000")]);
    });

    test("finds a whole key East writes nothing after as the first key at or past it", () => {
        // A Vector has no next value to write, and no least.
        const Weights = VectorType(FloatType);
        const range = keyQueryRange(toEastTypeValue(Weights), { key: "vec[1.0, 2.0]" });
        assert.deepEqual(range?.from, ["vec[1.0, 2.0]"]);
        assert.equal(range?.to, undefined);
        assert.equal(equalFor(Weights)(range?.exact as Float64Array, new Float64Array([1, 2])), true);
        const Kind = VariantType({ a: NullType, b: Weights });
        const variantRange = keyQueryRange(toEastTypeValue(StructType({ kind: Kind, n: IntegerType })), { key: `(kind=.a, n=${printInteger(MAX)})` });
        assert.equal(variantRange?.to, undefined, "the case after .a starts at a Vector no literal writes");
        assert.equal(equalFor(StructType({ kind: Kind, n: IntegerType }))(variantRange?.exact as never, { kind: variant("a", null), n: MAX }), true);
    });

    test("refuses leading fields East writes nothing after, naming the part", () => {
        const Weighed = toEastTypeValue(StructType({ n: IntegerType, weights: VectorType(FloatType), id: StringType }));
        assert.throws(() => keyQueryRange(Weighed, { fields: ["1", "vec[1.0]"] }), /'weights' \(Vector\).*from\.\.to/);
        const Kind = toEastTypeValue(StructType({ kind: VariantType({ a: NullType, b: VectorType(FloatType) }), id: StringType }));
        assert.throws(() => keyQueryRange(Kind, { fields: [".a"] }), /'kind' \(Variant\)/);
        // A range of them is searched as written.
        assert.deepEqual(keyQueryRange(Weighed, { from: ["1", "vec[1.0]"] }), { from: ["1", "vec[1.0]"], to: undefined });
    });

    test("is no range where no key matches, as findKeyInline finds none", () => {
        const Machine = toEastTypeValue(StructType({ name: StringType, idx: IntegerType }));
        const keys = [{ name: "a", idx: 1n }, { name: "b", idx: 2n }];
        for (const query of [
            { key: "not a key" }, { fields: [printString("a"), "1", "2"] }, { fields: ["x"] }, { fields: [printString("a")], prefix: "1" },
            { from: ["\"a\"", "1", "2"] }, { to: ["nope"] },
        ] satisfies DatasetKeyQuery[]) {
            assert.equal(keyQueryRange(Machine, query), null, JSON.stringify(query));
            assert.equal(findKeyInline(Machine, keys, query).count, 0, JSON.stringify(query));
        }
        // Leading fields are a Struct key's alone, as the server refuses them of a String key.
        const Name = toEastTypeValue(StringType);
        assert.equal(keyQueryRange(Name, { fields: [printString("a")], prefix: "b" }), null);
        assert.equal(findKeyInline(Name, ["a", "b", "bc"], { fields: [printString("a")], prefix: "b" }).count, 0);
        assert.equal(keyQueryRange(toEastTypeValue(IntegerType), { prefix: "1" }), null, "a prefix is a String's");
    });
});

describe("toSeekQuery", () => {
    const printSeek = printFor(SeekQueryType);
    /** What a source's `seek` is asked for text typed at a key type, printed. */
    function askedFor(keyType: EastType, text: string): string {
        const parsed = parseKeyInput(toEastTypeValue(keyType), text);
        if (parsed.kind !== "query") throw new Error(`"${text}" parsed as no query: ${parsed.hint}`);
        return printSeek(toSeekQuery(parsed.query));
    }

    test("asks a key's start, a quoted key and a range as themselves", () => {
        assert.equal(askedFor(StringType, "A0"), printSeek(variant("prefix", "A0")));
        assert.equal(askedFor(StringType, "\"A02\""), printSeek(variant("key", "\"A02\"")));
        assert.equal(askedFor(IntegerType, "10"), printSeek(variant("key", "10")));
        assert.equal(askedFor(IntegerType, "2..9"), printSeek(variant("range", { from: ["2"], to: ["9"] })));
        assert.equal(askedFor(IntegerType, "..9"), printSeek(variant("range", { from: [], to: ["9"] })));
    });

    test("keeps a struct key's leading fields with the prefix on the next field", () => {
        const Spot = StructType({ row: IntegerType, col: StringType });
        // Never a bare prefix, which would drop the leading field.
        assert.equal(askedFor(Spot, "1, M"), printSeek(variant("fields", { values: ["1"], prefix: some("M") })));
        assert.equal(askedFor(Spot, "1,"), printSeek(variant("fields", { values: ["1"], prefix: none })));
    });
});

describe("Variant keys (composite records): parseKeyInput, expandKeyQueries, findKeysInline, keyQueryRange", () => {
    const CompositeKey = VariantType({
        erp: StringType,
        flag: NullType,
        own: StringType,
        pos: StructType({ bay: IntegerType, slot: StringType }),
        seq: IntegerType,
    });
    const compositeType = toEastTypeValue(CompositeKey);
    const sortedKeys = [
        variant("erp", "ORD-001"),
        variant("erp", "ORD-002"),
        variant("erp", "PO-010"),
        variant("flag", null),
        variant("own", "ORD-100"),
        variant("own", "TASK-1"),
        variant("pos", { bay: 1n, slot: "A1" }),
        variant("pos", { bay: 1n, slot: "B1" }),
        variant("seq", 10n),
        variant("seq", 20n),
    ].sort(compareFor(CompositeKey));

    test("variantStringCases returns String-payload cases in canonical East order", () => {
        assert.deepEqual(variantStringCases(compositeType).map((c) => c.name), ["erp", "own"]);
        assert.deepEqual(variantStringCases(toEastTypeValue(StringType)), []);
    });

    test("bare text fans out across every String-keyed Variant case and matches all of them", () => {
        const parsed = parseKeyInput(compositeType, "ORD-");
        assert.equal(parsed.kind, "query");
        const expanded = expandKeyQueries(compositeType, parsed.query);
        assert.deepEqual(expanded, [
            { fields: [printString("erp")], prefix: "ORD-" },
            { fields: [printString("own")], prefix: "ORD-" },
        ]);
        const runs = findKeysInline(compositeType, sortedKeys, parsed.query);
        assert.deepEqual(runs, [
            { found: true, row: 0, count: 2 },
            { found: true, row: 4, count: 1 },
        ]);
        for (const q of expanded) holds(CompositeKey, sortedKeys, q);
    });

    test("supports explicit case:prefix, .case prefix, exact .case literal, Null case, Struct case, and Integer case", () => {
        const erpPrefix = parseKeyInput(compositeType, "erp:ORD-");
        assert.equal(erpPrefix.kind, "query");
        assert.deepEqual(erpPrefix.query, { fields: [printString("erp")], prefix: "ORD-" });
        assert.deepEqual(findKeyInline(compositeType, sortedKeys, erpPrefix.query), { found: true, row: 0, count: 2 });
        holds(CompositeKey, sortedKeys, erpPrefix.query);

        const dotExact = parseKeyInput(compositeType, '.own "ORD-100"');
        assert.equal(dotExact.kind, "query");
        assert.deepEqual(findKeyInline(compositeType, sortedKeys, dotExact.query), { found: true, row: 4, count: 1 });
        holds(CompositeKey, sortedKeys, dotExact.query);

        const unclosedPrefix = parseKeyInput(compositeType, '.erp("ORD-');
        assert.equal(unclosedPrefix.kind, "query");
        assert.deepEqual(unclosedPrefix.query, { fields: [printString("erp")], prefix: "ORD-" });

        const wholeCase = parseKeyInput(compositeType, "erp:");
        assert.equal(wholeCase.kind, "query");
        assert.deepEqual(findKeyInline(compositeType, sortedKeys, wholeCase.query), { found: true, row: 0, count: 3 });
        holds(CompositeKey, sortedKeys, wholeCase.query);

        const nullCase = parseKeyInput(compositeType, ".flag");
        assert.equal(nullCase.kind, "query");
        assert.deepEqual(findKeyInline(compositeType, sortedKeys, nullCase.query), { found: true, row: 3, count: 1 });

        const structCase = parseKeyInput(compositeType, "pos:1, A");
        assert.equal(structCase.kind, "query");
        assert.deepEqual(findKeyInline(compositeType, sortedKeys, structCase.query), { found: true, row: 6, count: 1 });
        holds(CompositeKey, sortedKeys, structCase.query);

        const intCase = parseKeyInput(compositeType, "seq:20");
        assert.equal(intCase.kind, "query");
        assert.deepEqual(findKeyInline(compositeType, sortedKeys, intCase.query), { found: true, row: 9, count: 1 });
        holds(CompositeKey, sortedKeys, intCase.query);
    });

    test("returns helpful hints on unknown Variant cases or malformed non-String payloads", () => {
        const onlyInt = toEastTypeValue(VariantType({ a: IntegerType, b: IntegerType }));
        const bareInt = parseKeyInput(onlyInt, "abc");
        assert.equal(bareInt.kind, "hint");
        const badCase = parseKeyInput(compositeType, ".ghost");
        assert.equal(badCase.kind, "hint");

        // Quoted trailing junk inside a Variant String case returns a hint rather than treating it as a prefix.
        const trailingJunk = parseKeyInput(compositeType, '.erp "ORD" extra');
        assert.equal(trailingJunk.kind, "hint");

        // Invalid Option tag inside a Variant Option<String> case returns a hint.
        const OptVariant = toEastTypeValue(VariantType({ opt: OptionType(StringType), own: StringType }));
        const badOpt = parseKeyInput(OptVariant, ".opt .bad");
        assert.equal(badOpt.kind, "hint");
    });

    test("supports bare quoted strings, single-String-case Variant fields+prefix, Struct Option<String> inline, a trailing DateTime, and guidance on a part with no next value", () => {
        // Bare quoted string unquotes and fans out across String cases.
        const quotedBare = parseKeyInput(compositeType, '"ORD-001"');
        assert.equal(quotedBare.kind, "query");
        const quotedRuns = findKeysInline(compositeType, sortedKeys, quotedBare.query);
        assert.deepEqual(quotedRuns, [{ found: true, row: 0, count: 1 }]);

        // Single-String-case Variant parses bare text into { fields: [caseName], prefix }.
        const SingleVariant = VariantType({ own: StringType });
        const singleType = toEastTypeValue(SingleVariant);
        const singleParsed = parseKeyInput(singleType, "ORD-");
        assert.equal(singleParsed.kind, "query");
        assert.deepEqual(singleParsed.query, { fields: [printString("own")], prefix: "ORD-" });

        // Option<String> inside a Struct payload works in both findKeyInline and keyQueryRange.
        const OptStruct = StructType({ bay: IntegerType, slot: OptionType(StringType) });
        const optStructKeys = [
            { bay: 1n, slot: none },
            { bay: 1n, slot: some("A1") },
            { bay: 1n, slot: some("A2") },
            { bay: 1n, slot: some("B1") },
        ].sort(compareFor(OptStruct));
        holds(OptStruct, optStructKeys, { fields: ["1"], prefix: "A" });
        assert.deepEqual(findKeyInline(toEastTypeValue(OptStruct), optStructKeys, { fields: ["1"], prefix: "A" }), { found: true, row: 1, count: 2 });

        // A case whose payload holds a DateTime starts at the first instant, and ends where the next case does.
        const TimedVariant = VariantType({ a: StructType({ id: StringType, when: DateTimeType }), b: DateTimeType });
        const instants = [instant("-271821-04-20T00:00:00.000"), instant("2024-02-29T12:00:00.000"), instant("+275760-09-13T00:00:00.000")];
        const timedKeys = [
            ...["J-1", "J-2"].flatMap((id) => instants.map((when) => variant("a", { id, when }))),
            ...instants.map((when) => variant("b", when)),
        ].sort(compareFor(TimedVariant));
        for (const query of [
            { fields: [printString("a")] }, { fields: [printString("b")] }, { fields: [printString("a"), printString("J-1")] },
            { fields: [printString("a")], prefix: "J-" }, { fields: [printString("a")], prefix: "J-2" },
            { fields: [printString("a"), printString("J-2"), "+275760-09-13T00:00:00.000"] },
        ] satisfies DatasetKeyQuery[]) {
            assert.ok(findKeyInline(toEastTypeValue(TimedVariant), timedKeys, query).count > 0, JSON.stringify(query));
            holds(TimedVariant, timedKeys, query);
        }

        // A case whose leading field has no next value to write is refused with guidance, never answered as no match.
        const WeighedVariant = toEastTypeValue(VariantType({ a: StructType({ weights: VectorType(FloatType), id: StringType }) }));
        assert.throws(() => keyQueryRange(WeighedVariant, { fields: [printString("a"), "vec[1.0]"] }), /from\.\.to/);
    });
});

describe("seekKeyRuns and findKeyRuns: the one search of a keyed paged source (#2063)", () => {
    const One = VariantType({ erp: StringType });
    const Two = VariantType({ erp: StringType, own: StringType });
    const Mixed = VariantType({ erp: StringType, mes: IntegerType, own: StringType });
    const Numbers = VariantType({ erp: IntegerType, own: IntegerType });

    /** The query typed text makes at a key type. */
    function typed(keyType: EastType, text: string): DatasetKeyQuery {
        const parsed = parseKeyInput(toEastTypeValue(keyType), text);
        if (parsed.kind !== "query") throw new Error(`"${text}" parsed as no query: ${parsed.hint}`);
        return parsed.query;
    }

    /** A `seek` query as the key query it was written from. */
    function asked(query: SeekQueryValue): DatasetKeyQuery {
        switch (query.type) {
            case "key": return { key: query.value };
            case "prefix": return { prefix: query.value };
            case "fields": return query.value.prefix.type === "some"
                ? { fields: query.value.values, prefix: query.value.prefix.value } : { fields: query.value.values };
            case "range": return { from: query.value.from, to: query.value.to };
        }
    }

    /**
     * Rows held by their keys, searched as the server searches a paged source: one run a query, and a bare prefix over
     * Variant keys refused in its own words.
     */
    function served(keyType: EastType, keys: readonly unknown[]): (query: DatasetKeyQuery) => DatasetKeyMatchRange {
        const type = toEastTypeValue(keyType);
        return (query) => {
            if (keyType.type === "Variant" && "prefix" in query && !("fields" in query)) {
                throw new Error("prefix search needs String or Option<String> keys");
            }
            return findKeyInline(type, keys, query);
        };
    }

    /** The same rows as a source's `seek`: its rows counted as East counts them. */
    function seekOf(keyType: EastType, keys: readonly unknown[]): KeySeekSource["seek"] {
        const find = served(keyType, keys);
        return (query) => {
            const at = find(asked(query));
            return some({ found: at.found, row: BigInt(at.row), count: BigInt(at.count) });
        };
    }

    const sorted = (keyType: EastType, keys: unknown[]): unknown[] => keys.sort(compareFor(keyType as never) as never);
    const texts = (...keys: [string, string][]) => keys.map(([source, key]) => variant(source, key));
    const cases: [string, EastType, unknown[], string, { runs: { row: number; count: number }[]; row: number }][] = [
        ["String keys", StringType, ["A1", "E1", "E2", "Z"], "E", { runs: [{ row: 1, count: 2 }], row: 1 }],
        ["Integer keys", IntegerType, [1n, 7n, 9n], "7", { runs: [{ row: 1, count: 1 }], row: 1 }],
        ["one String source", One, sorted(One, texts(["erp", "A"], ["erp", "E1"], ["erp", "E2"])), "E", { runs: [{ row: 1, count: 2 }], row: 1 }],
        ["two String sources, both holding matches", Two, sorted(Two, texts(["erp", "E1"], ["erp", "E2"], ["erp", "Z"], ["own", "E9"], ["own", "P"])), "E",
            { runs: [{ row: 0, count: 2 }, { row: 3, count: 1 }], row: 0 }],
        ["two String sources, the last alone holding one", Two, sorted(Two, texts(["erp", "E1"], ["own", "P1"])), "P", { runs: [{ row: 1, count: 1 }], row: 1 }],
        ["two String sources, neither holding one", Two, sorted(Two, texts(["erp", "E1"], ["own", "P1"])), "Q", { runs: [], row: 1 }],
        ["two String sources, one of them named", Two, sorted(Two, texts(["erp", "E1"], ["own", "E2"])), "own:E", { runs: [{ row: 1, count: 1 }], row: 1 }],
        ["two String sources, a whole key", Two, sorted(Two, texts(["erp", "E1"], ["own", "E2"])), '.own "E2"', { runs: [{ row: 1, count: 1 }], row: 1 }],
        ["sources keyed by String and by Integer, text", Mixed, sorted(Mixed, [variant("erp", "E1"), variant("mes", 1n), variant("mes", 2n), variant("own", "E2")]), "E",
            { runs: [{ row: 0, count: 1 }, { row: 3, count: 1 }], row: 0 }],
        ["sources keyed by String and by Integer, a number of one", Mixed, sorted(Mixed, [variant("erp", "E1"), variant("mes", 1n), variant("mes", 2n)]), "mes:2",
            { runs: [{ row: 2, count: 1 }], row: 2 }],
    ];
    for (const [what, keyType, keys, text, expected] of cases) {
        test(`finds every run over ${what}`, async () => {
            const type = toEastTypeValue(keyType);
            const query = typed(keyType, text);
            const through = seekKeyRuns(type, query, { seek: seekOf(keyType, keys) });
            assert.deepEqual(through, some({ runs: expected.runs.map(({ row, count }) => ({ row: BigInt(row), count: BigInt(count) })), row: BigInt(expected.row) }));
            assert.deepEqual(await findKeyRuns(type, query, (part) => Promise.resolve(served(keyType, keys)(part))), expected);
            // The runs are the ones the same rows held whole are searched to.
            assert.deepEqual(findKeysInline(type, keys, query).map(({ row, count }) => ({ row, count })), expected.runs);
        });
    }

    test("a text no key of any source starts with is asked of none: nothing found, at row 0", async () => {
        const type = toEastTypeValue(Numbers);
        const refuse = (): never => { throw new Error("asked"); };
        assert.deepEqual(seekKeyRuns(type, { prefix: "E" }, { seek: refuse }), some({ runs: [], row: 0n }));
        assert.deepEqual(await findKeyRuns(type, { prefix: "E" }, refuse), { runs: [], row: 0 });
    });

    test("asks every part in one turn, and answers once all of them have landed", () => {
        const keys = sorted(Two, texts(["erp", "E1"], ["own", "E2"]));
        const whole = seekOf(Two, keys);
        const sent: SeekQueryValue[] = [];
        const landed = new Set<number>();
        const source: KeySeekSource = { seek: (query) => { const n = sent.push(query) - 1; return landed.has(n % 2) ? whole(query) : none; } };
        const search = () => seekKeyRuns(toEastTypeValue(Two), { prefix: "E" }, source);
        assert.deepEqual(search(), none);
        assert.equal(sent.length, 2);
        landed.add(1);
        assert.deepEqual(search(), none);
        landed.add(0);
        assert.deepEqual(search(), some({ runs: [{ row: 0n, count: 1n }, { row: 1n, count: 1n }], row: 0n }));
    });

    test("answers no search whose parts were read at two snapshots, or before the source names one", () => {
        const seek = seekOf(Two, sorted(Two, texts(["erp", "E1"], ["own", "E2"])));
        const search = (revisions: (string | undefined)[]) => {
            let at = 0;
            return seekKeyRuns(toEastTypeValue(Two), { prefix: "E" }, {
                seek, revision: () => { const read = revisions[Math.min(at++, revisions.length - 1)]; return read === undefined ? none : some(read); },
            });
        };
        assert.deepEqual(search([undefined]), none);
        assert.deepEqual(search(["r1", undefined]), none);
        assert.deepEqual(search(["r1", "r2"]), none);
        assert.equal(search(["r1", "r1"]).type, "some");
    });
});
