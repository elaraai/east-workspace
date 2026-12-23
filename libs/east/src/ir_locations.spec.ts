/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Tests for {@link isSameProgram}: two IRs are one program when they differ in
 * where they were written and in nothing else.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
    ArrayType, DictType, East, IntegerType, OptionType, StringType, StructType, decodeEastIR, encodeEastIR,
    isSameProgram, none, some, walkIR, type IR, type option,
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

    test("another literal, name, type or statement is another program", () => {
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
