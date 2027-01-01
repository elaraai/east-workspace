/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Tests for {@link isSameProgram}: two IRs are one program when they differ in
 * where they were written and in what their variables and loops are named, and
 * in nothing else.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
    ArrayType, DictType, East, FunctionType, IntegerType, OptionType, RecursiveType, StringType, StructType, decodeEastIR, encodeEastIR,
    isSameProgram, isVariant, none, some, variant, walkIR, type EastType, type IR, type option,
} from "./index.js";

const Row = StructType({ qty: IntegerType, note: OptionType(StringType) });

/** Loops, labels, captures, matches, literals and nested functions: every place
 *  an IR keeps a location of its own. */
const tally = (factor: bigint) => East.function([DictType(StringType, Row), ArrayType(StringType)], IntegerType, ($, rows, wanted) => {
    const total = $.let(0n);
    const scaled = $.const(East.function([IntegerType], IntegerType, (_$, n) => n.multiply(factor)));
    $.for(wanted, ($, key, _i, label) => {
        $.if(rows.has(key).not(), ($) => { $.continue(label); });
        $.match(rows.get(key).note, { some: ($, _note) => { $.assign(total, total.add(scaled(rows.get(key).qty))); }, none: () => {} });
    });
    return total;
});

/** Every location an IR's nodes name. */
const locations = (ir: IR): bigint[] => {
    const ids: bigint[] = [];
    walkIR(ir, (node) => { ids.push(node.value.loc_id); });
    return ids;
};

describe("isSameProgram", () => {
    test("one program written from two lines is the same, though its bytes are not", () => {
        const here = tally(2n).toIR();
        const there = tally(2n).toIR();
        assert.notDeepEqual(encodeEastIR(here), encodeEastIR(there), "the two name where each was written");
        assert.ok(isSameProgram(here.ir, there.ir));
        assert.ok(isSameProgram(here.ir, here.ir));
    });

    test("holds once each is stored and read back", () => {
        const here = decodeEastIR(encodeEastIR(tally(2n).toIR())).ir;
        const there = decodeEastIR(encodeEastIR(tally(2n).toIR())).ir;
        assert.ok(isSameProgram(here, there));
        assert.ok(isSameProgram(here, tally(2n).toIR().ir));
        assert.ok(!isSameProgram(here, decodeEastIR(encodeEastIR(tally(3n).toIR())).ir));
    });

    test("leaves both as they were", () => {
        const here = tally(2n).toIR().ir;
        const before = locations(here);
        isSameProgram(here, tally(2n).toIR().ir);
        assert.deepEqual(locations(here), before);
        assert.ok(before.some((id) => id > 0n));
    });

    /** The IR with every variable, and every loop, named by `name`. */
    const renamed = (ir: IR, name: (was: string, loop: boolean) => string): IR => {
        const go = (value: unknown, loop: boolean): unknown => {
            if (Array.isArray(value)) return value.map((item) => go(item, false));
            if (value === null || typeof value !== "object") return value;
            if (isVariant(value)) {
                const held = go(value.value, false) as { name: string };
                return variant(value.type, value.type === "Variable" ? { ...held, name: name(held.name, false) } : held);
            }
            const out = Object.fromEntries(Object.entries(value).map(([key, item]) =>
                [key, key === "type" || key === "type_parameters" ? item : go(item, key === "label")]));
            return loop ? { ...out, name: name(out["name"] as string, true) } : out;
        };
        return go(ir, false) as IR;
    };

    test("variables and loops of other names are the same program", () => {
        const base = tally(2n).toIR().ir;
        assert.ok(isSameProgram(base, renamed(base, (was) => `${was}_2`)));
        assert.ok(isSameProgram(renamed(base, (was, loop) => (loop ? `at_${was}` : was)), base));
        // One name for the two variables that a body adds is another program
        const adds = East.function([IntegerType, IntegerType], IntegerType, (_$, a, b) => a.add(a).add(b)).toIR().ir;
        assert.ok(!isSameProgram(adds, East.function([IntegerType, IntegerType], IntegerType, (_$, a, b) => a.add(b).add(b)).toIR().ir));
        assert.ok(!isSameProgram(adds, East.function([IntegerType, IntegerType], IntegerType, (_$, b, a) => a.add(a).add(b)).toIR().ir), "the two change places");
    });

    test("a name in scope again is the variable it is where it stands", () => {
        // One reads the outer variable after a block that names its own the same, the other a second outer one
        const read = (which: 0 | 1) => East.function([], IntegerType, ($) => {
            const first = $.let(1n), second = $.let(2n);
            $.if(East.value(true), ($) => { const third = $.let(3n); $.assign(third, third.add(1n)); });
            return which === 0 ? first : second;
        }).toIR().ir;
        const one = renamed(read(0), (was) => (was === "third" ? "first" : was));
        const two = renamed(read(1), (was) => (was === "third" ? "second" : was));
        assert.ok(!isSameProgram(one, two));
        assert.ok(isSameProgram(one, read(0)));
        assert.ok(isSameProgram(two, read(1)));
    });

    test("a function inside a program may list what it captures in another order", () => {
        const ir = East.function([IntegerType, IntegerType], FunctionType([], IntegerType), (_$, a, b) =>
            East.function([], IntegerType, () => a.subtract(b))).toIR().ir;
        /** The IR with what the function inside it captures listed last first. */
        const turned = (value: unknown, inside: boolean): unknown => {
            if (Array.isArray(value)) return value.map((item) => turned(item, inside));
            if (value === null || typeof value !== "object") return value;
            if (isVariant(value)) return variant(value.type, turned(value.value, inside));
            return Object.fromEntries(Object.entries(value).map(([key, item]) =>
                [key, key === "type" ? item : inside && key === "captures" ? (item as unknown[]).toReversed() : turned(item, true)]));
        };
        assert.ok(isSameProgram(ir, turned(ir, false) as IR));
    });

    test("a recursive type is compared as it stands, its number and its body, as the C runtime compares it", () => {
        /** The IR of a function that gives an empty list of a recursive type, which has this number. */
        const empty = (label: EastType, id: bigint): IR => {
            const Tree = RecursiveType((self) => StructType({ label, children: ArrayType(self) }));
            const numbered = (value: unknown): unknown => {
                if (Array.isArray(value)) return value.map(numbered);
                if (value === null || typeof value !== "object") return value;
                if (isVariant(value)) {
                    if (value.type === "ref") return variant("ref", id);
                    return variant(value.type, value.type === "wrapper" ? { id, inner: numbered((value.value as { inner: unknown }).inner) } : numbered(value.value));
                }
                return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, numbered(item)]));
            };
            return numbered(East.function([], ArrayType(Tree), ($) => $.let([], ArrayType(Tree))).toIR().ir) as IR;
        };
        assert.ok(isSameProgram(empty(StringType, 0n), empty(StringType, 0n)));
        assert.ok(!isSameProgram(empty(StringType, 0n), empty(StringType, 1n)));
        assert.ok(!isSameProgram(empty(StringType, 0n), empty(IntegerType, 0n)));
    });

    test("another literal, type or statement is another program", () => {
        const base = tally(2n).toIR().ir;
        assert.ok(!isSameProgram(base, tally(3n).toIR().ir), "a literal inside a nested function");
        const add = East.function([IntegerType], IntegerType, ($, x) => x.add(1n)).toIR().ir;
        assert.ok(!isSameProgram(add, East.function([IntegerType], IntegerType, ($, x) => x.subtract(1n)).toIR().ir));
        assert.ok(!isSameProgram(add, East.function([IntegerType], IntegerType, ($, x) => $.let(x).add(1n)).toIR().ir));
        const held = (value: option<bigint>) => East.function([], OptionType(IntegerType), ($) => $.const(value, OptionType(IntegerType))).toIR().ir;
        assert.ok(!isSameProgram(held(none), held(some(1n))));
        assert.ok(isSameProgram(held(some(1n)), held(some(1n))));
    });
});
