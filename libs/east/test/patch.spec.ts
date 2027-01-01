/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, ArrayType, FunctionType, IntegerType, StringType, NullType, SetType, DictType, StructType, VariantType, variant, FloatType, BooleanType, DateTimeType, SortedSet, RefType, ref, RecursiveType, some, none, PatchType, encodeBeast2For, BlobType, Expr, isDataType, OptionType } from "../src/index.js";
import type { EastType, ExprType, ValueTypeOf } from "../src/index.js";
import { describeEast as describe, assertEast as assert } from "./platforms.spec.js";
import { generateFuzzTestCases } from "../src/patch/fuzz.js";
import * as ex from "./patch.examples.js";
import { PROGRAM_PAIRS, ProgramPairsType } from "./program_pairs.js";

// =============================================================================
// Primitive Type Tests
// =============================================================================

await describe("Patch - Primitives", (test) => {
    assert.examples(test, {
        patchDiffUnchanged: ex.patchDiffUnchanged,
        patchDiffReplace: ex.patchDiffReplace,
    });

    // Null
    test("Null: identical", $ => {
        const before = $.const(null, NullType);
        const after = $.const(null, NullType);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    // Boolean
    test("Boolean: identical true", $ => {
        const before = $.const(true);
        const after = $.const(true);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Boolean: changed true to false", $ => {
        const before = $.const(true);
        const after = $.const(false);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(patch.unwrap("replace").before, true));
        $(assert.equal(patch.unwrap("replace").after, false));
    });

    test("Boolean: changed false to true", $ => {
        const before = $.const(false);
        const after = $.const(true);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(patch.unwrap("replace").before, false));
        $(assert.equal(patch.unwrap("replace").after, true));
    });

    // Integer
    test("Integer: identical", $ => {
        const before = $.const(42n);
        const after = $.const(42n);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Integer: changed", $ => {
        const before = $.const(0n);
        const after = $.const(100n);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(patch.unwrap("replace").before, 0n));
        $(assert.equal(patch.unwrap("replace").after, 100n));
    });

    // Float
    test("Float: identical", $ => {
        const before = $.const(3.14);
        const after = $.const(3.14);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Float: changed", $ => {
        const before = $.const(1.0);
        const after = $.const(2.0);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(patch.unwrap("replace").before, 1.0));
        $(assert.equal(patch.unwrap("replace").after, 2.0));
    });

    test("Float: NaN to NaN is unchanged", $ => {
        const before = $.const(NaN);
        const after = $.const(NaN);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Float: Infinity to -Infinity", $ => {
        const before = $.const(Infinity);
        const after = $.const(-Infinity);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(patch.unwrap("replace").before, Infinity));
        $(assert.equal(patch.unwrap("replace").after, -Infinity));
    });

    // String
    test("String: identical", $ => {
        const before = $.const("hello");
        const after = $.const("hello");
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("String: changed", $ => {
        const before = $.const("hello");
        const after = $.const("world");
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(patch.unwrap("replace").before, "hello"));
        $(assert.equal(patch.unwrap("replace").after, "world"));
    });

    test("String: empty to non-empty", $ => {
        const before = $.const("");
        const after = $.const("x");
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(patch.unwrap("replace").before, ""));
        $(assert.equal(patch.unwrap("replace").after, "x"));
    });
});

// =============================================================================
// Functions — replaced whole, where their programs or what they captured differ
// =============================================================================

// `==` calls every two functions equal, so a patch that asked it dropped a
// change (#2165). A patch asks whether the function is the same: one program,
// wherever it was written, and what it captured unchanged. What was read back
// from bytes is compared here and never called.
await describe("Patch - Functions", (test) => {
    assert.examples(test, {
        patchApplyFunction: ex.patchApplyFunction,
    });

    const RuleType = FunctionType([IntegerType], IntegerType);
    const RowType = StructType({ name: StringType, rule: RuleType });
    // Two functions that add n, by a value captured and by a variable that they change
    const adder = East.function([IntegerType], RuleType, (_$, n) => East.function([IntegerType], IntegerType, (_$, x) => x.add(n)));
    const counter = East.function([IntegerType], RuleType, ($, n) => {
        const held = $.let(n);
        return East.function([IntegerType], IntegerType, ($, x) => {
            $.assign(held, held.add(0n));
            return x.add(held);
        });
    });

    test("another function is a replacement, though == calls the two equal", $ => {
        const addOne = $.const(East.function([IntegerType], IntegerType, (_$, x) => x.add(1n)));
        const double = $.const(East.function([IntegerType], IntegerType, (_$, x) => x.multiply(2n)));
        $(assert.equal(East.equal(addOne, double), true));
        const patch = $.const(East.diff(addOne, double));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(East.applyPatch(addOne, patch)(5n), 10n));
        $(assert.equal(East.applyPatch(double, East.invertPatch(patch, RuleType))(5n), 6n));
    });

    test("one program written at two places is unchanged", $ => {
        const here = $.const(East.function([IntegerType], IntegerType, (_$, x) => x.add(1n)));
        const there = $.const(East.function([IntegerType], IntegerType, (_$, x) => x.add(1n)));
        $(assert.equal(East.diff(here, there).getTag(), "unchanged"));
    });

    // East names a variable or a loop by what is in scope already: `n` is `n_2` beside another `n`
    test("one program whose variables and loops have other names is unchanged", $ => {
        const looping = (by: bigint) => East.function([IntegerType], RuleType, (_$, n) => East.function([IntegerType], IntegerType, ($, x) => {
            const sum = $.let(0n);
            $.for(East.Array.range(0n, x), ($, at, _i, label) => {
                $.if(East.equal(at, n), $ => { $.break(label); });
                $.assign(sum, sum.add(at.multiply(by)));
            });
            return sum;
        }));
        const within = (by: bigint) => East.function([IntegerType], RuleType, ($, n) => {
            const made = $.let(looping(by)(n));
            $.for(East.Array.range(0n, 1n), ($, at) => { $.assign(made, looping(by)(n.add(at))); });
            return made;
        });
        const alone = $.const(looping(2n));
        const inside = $.const(within(2n));
        $(assert.equal(East.diff(alone(3n), inside(3n)).getTag(), "unchanged"));
        $(assert.equal(East.diff(alone(3n), inside(4n)).getTag(), "replace"));
        $(assert.equal(East.diff(alone(3n), $.const(within(3n))(3n)).getTag(), "replace"));
        // The same names in other places are another program
        const first = $.const(East.function([IntegerType, IntegerType], IntegerType, (_$, x, y) => x.subtract(y)));
        const second = $.const(East.function([IntegerType, IntegerType], IntegerType, (_$, y, x) => x.subtract(y)));
        $(assert.equal(East.diff(first, second).getTag(), "replace"));
    });

    test("two programs are one but for the names in them, whatever node declares those, and differ by any one thing else", $ => {
        const pairs = $.const($.const(PROGRAM_PAIRS, BlobType).decodeBeast(ProgramPairsType, "v2"));
        $.for(pairs, ($, { what, one, other, same }) => {
            const there = $.const(East.equal(East.diff(one, other).getTag(), "unchanged"));
            const back = $.const(East.equal(East.diff(other, one).getTag(), "unchanged"));
            $(assert.equal(East.str`${what}: ${there}, ${back}`, East.str`${what}: ${same}, ${same}`));
        });
    });

    test("a function is what it captured too: a value, and what a variable holds", $ => {
        for (const make of [adder, counter]) {
            const made = $.const(make);
            $(assert.equal(East.diff(made(1n), made(1n)).getTag(), "unchanged"));
            const patch = $.const(East.diff(made(1n), made(2n)));
            $(assert.equal(patch.getTag(), "replace"));
            $(assert.equal(East.applyPatch(made(1n), patch)(5n), 7n));
        }
    });

    test("a function that holds itself, in a variable it captured, is what that variable and the others hold", $ => {
        const counting = $.const(East.function([IntegerType], RuleType, ($, n) => {
            const self = $.let(adder(0n));
            $.assign(self, East.function([IntegerType], IntegerType, (_$, x) => x.greater(n).ifElse(() => x, () => self(x.add(1n)))));
            return self;
        }));
        $(assert.equal(East.diff(counting(5n), counting(5n)).getTag(), "unchanged"));
        $(assert.equal(East.diff(counting(5n), counting(6n)).getTag(), "replace"));
    });

    test("a row's function is changed alone, and with another field", $ => {
        const made = $.const(adder);
        const before = $.const({ name: "a", rule: made(1n) }, RowType);
        const alone = $.const({ name: "a", rule: made(2n) }, RowType);
        const both = $.const({ name: "b", rule: made(2n) }, RowType);
        $(assert.equal(East.applyPatch(before, East.diff(before, alone)).rule(5n), 7n));
        const applied = $.const(East.applyPatch(before, East.diff(before, both)));
        $(assert.equal(applied.name, "b"));
        $(assert.equal(applied.rule(5n), 7n));
    });

    test("two changes compose to one, and a dict's row is changed by its function alone", $ => {
        const made = $.const(adder);
        const RowsType = DictType(StringType, RowType);
        const one = $.const(new Map([["r", { name: "a", rule: made(1n) }]]), RowsType);
        const two = $.const(new Map([["r", { name: "a", rule: made(2n) }]]), RowsType);
        const three = $.const(new Map([["r", { name: "a", rule: made(3n) }]]), RowsType);
        const composed = $.const(East.composePatch(East.diff(one, two), East.diff(two, three), RowsType));
        $(assert.equal(East.applyPatch(one, composed).get("r").rule(5n), 8n));
    });

    test("a change made against another function conflicts, and so does a delete of its row or of a list's item", $ => {
        const made = $.const(adder);
        const patch = $.const(East.diff(made(1n), made(2n)));
        $(assert.throws(East.applyPatch(made(3n), patch), /Cannot apply replace - base function does not match expected/));
        const RowsType = DictType(StringType, RowType);
        const held = $.const(new Map([["r", { name: "a", rule: made(3n) }], ["s", { name: "s", rule: made(1n) }]]), RowsType);
        const gone = $.const(variant("patch", new Map([["r", variant("delete", { name: "a", rule: made(1n) })]])), PatchType(RowsType));
        $(assert.throws(East.applyPatch(held, gone), /Cannot delete key "r" - expected value/));
        const list = $.const([made(3n), made(1n)], ArrayType(RuleType));
        const first = $.const(variant("patch", [{ key: 0n, offset: 0n, operation: variant("delete", made(1n)) }]), PatchType(ArrayType(RuleType)));
        $(assert.throws(East.applyPatch(list, first), /Cannot delete at index 0 - expected/));
    });

    test("a function read back from bytes is unchanged, and a patch read back applies", $ => {
        for (const make of [adder, counter]) {
            const made = $.const(make);
            const before = $.const({ name: "a", rule: made(1n) }, RowType);
            const read = $.const(East.Blob.encodeBeast(before, "v2").decodeBeast(RowType, "v2"));
            $(assert.equal(East.diff(before, read).getTag(), "unchanged"));
            const after = $.const({ name: "a", rule: made(2n) }, RowType);
            const patch = $.const(East.Blob.encodeBeast(East.diff(read, after), "v2").decodeBeast(PatchType(RowType), "v2"));
            $(assert.equal(patch.getTag(), "patch"));
            $(assert.equal(East.diff(East.applyPatch(before, patch), after).getTag(), "unchanged"));
        }
    });

    // Each step of the one list is set against many of the other, and only its function tells it apart
    test("a list keeps the steps whose functions stay, wherever each was written", $ => {
        const StepType = StructType({ hours: IntegerType, rule: OptionType(RuleType) });
        // A program for each number, and written anew for each list
        const steps = (numbers: bigint[]) => {
            const list = $.let([], ArrayType(StepType));
            for (const n of numbers) $(list.pushLast({ hours: 8n, rule: some(East.function([IntegerType], IntegerType, (_$, x) => x.add(n))) }));
            return list;
        };
        const before = steps([1n, 2n, 3n, 4n, 5n, 6n]);
        const after = steps([2n, 3n, 9n, 5n, 6n, 1n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.unwrap("patch").map((_$, op) => op.operation.getTag()), ["delete", "update", "insert"]));
        const given = $.const(East.applyPatch(before, patch));
        $(assert.equal(given.map((_$, step) => step.rule.unwrap("some")(10n)), [12n, 13n, 19n, 15n, 16n, 11n]));
        $(assert.equal(East.diff(given, after).getTag(), "unchanged"));
    });

    // 64 levels hold 2^64 paths to the last: a comparison that takes a pair again where it meets it again never ends
    test("a tree that names one child twice at each level is compared a level at a time, in a row and where a function captured it", $ => {
        const TreeType = RecursiveType((self) => StructType({ rule: RuleType, parts: ArrayType(self), left: OptionType(self), right: OptionType(self) }));
        const grown = $.const(East.function([IntegerType], TreeType, ($, n) => {
            const made = $.const(adder);
            const tree = $.let({ rule: made(n), parts: [], left: none, right: none }, TreeType);
            $.for(East.Array.range(0n, 64n), ($) => {
                $.assign(tree, East.value({ rule: made(0n), parts: [tree, tree], left: some(tree), right: some(tree) }, TreeType));
            });
            return tree;
        }));
        $(assert.equal(East.diff(grown(1n), grown(1n)).getTag(), "unchanged"));
        $(assert.equal(East.diff(grown(1n), grown(2n)).getTag(), "replace"));
        const holding = $.const(East.function([TreeType], RuleType, (_$, held) => East.function([IntegerType], IntegerType, (_$, x) => x.add(held.unwrap().parts.length()))));
        $(assert.equal(East.diff(holding(grown(1n)), holding(grown(1n))).getTag(), "unchanged"));
        $(assert.equal(East.diff(holding(grown(1n)), holding(grown(2n))).getTag(), "replace"));
    });
});

// =============================================================================
// Apply/Invert Round-trip Tests
// =============================================================================

await describe("Patch - Round-trips", (test) => {
    assert.examples(test, {
        patchApplyReplace: ex.patchApplyReplace,
        patchInvert: ex.patchInvert,
        patchStringRoundTrip: ex.patchStringRoundTrip,
    });

    test("Integer: apply unchanged preserves value", $ => {
        const value = $.const(42n);
        const patch = $.const(East.diff(value, value));
        const result = $.const(East.applyPatch(value, patch));
        $(assert.equal(result, 42n));
    });

    test("Integer: apply replace changes value", $ => {
        const before = $.const(42n);
        const after = $.const(100n);
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result, 100n));
    });

    test("Integer: invert swaps before/after", $ => {
        const before = $.const(42n);
        const after = $.const(100n);
        const patch = $.const(East.diff(before, after));
        const inverted = $.const(East.invertPatch(patch, IntegerType));
        $(assert.equal(inverted.getTag(), "replace"));
        $(assert.equal(inverted.unwrap("replace").before, 100n));
        $(assert.equal(inverted.unwrap("replace").after, 42n));
    });

    test("Integer: apply inverted restores original", $ => {
        const before = $.const(42n);
        const after = $.const(100n);
        const patch = $.const(East.diff(before, after));
        const inverted = $.const(East.invertPatch(patch, IntegerType));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored, 42n));
    });

    test("String: full round-trip", $ => {
        const before = $.const("hello");
        const after = $.const("world");
        const patch = $.const(East.diff(before, after));
        // Apply forward
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result, "world"));
        // Invert and apply backward
        const inverted = $.const(East.invertPatch(patch, StringType));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored, "hello"));
    });
});

// =============================================================================
// Array Tests
// =============================================================================

await describe("Patch - Arrays", (test) => {
    assert.examples(test, {
        patchDiffArrayInsert: ex.patchDiffArrayInsert,
        patchApplyArray: ex.patchApplyArray,
        patchInvertArray: ex.patchInvertArray,
    });

    test("Array: identical empty is unchanged", $ => {
        const arr = $.const([], ArrayType(IntegerType));
        const patch = $.const(East.diff(arr, arr));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Array: identical non-empty is unchanged", $ => {
        const arr = $.const([1n, 2n, 3n]);
        const patch = $.const(East.diff(arr, arr));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Array: empty to single element - insert operation", $ => {
        const before = $.const([], ArrayType(IntegerType));
        const after = $.const([42n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        // Verify patch has one insert operation
        const ops = $.const(patch.unwrap("patch"));
        $(assert.equal(ops.length(), 1n));
        $(assert.equal(ops.get(0n).operation.getTag(), "insert"));
        $(assert.equal(ops.get(0n).operation.unwrap("insert"), 42n));
    });

    test("Array: single element to empty - delete operation", $ => {
        const before = $.const([42n]);
        const after = $.const([], ArrayType(IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const ops = $.const(patch.unwrap("patch"));
        $(assert.equal(ops.length(), 1n));
        $(assert.equal(ops.get(0n).operation.getTag(), "delete"));
        $(assert.equal(ops.get(0n).operation.unwrap("delete"), 42n));
    });

    test("Array: update single element", $ => {
        const before = $.const([1n, 2n, 3n]);
        const after = $.const([1n, 99n, 3n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        // Apply and verify
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.get(0n), 1n));
        $(assert.equal(result.get(1n), 99n));
        $(assert.equal(result.get(2n), 3n));
    });

    test("Array: insert at start", $ => {
        const before = $.const([2n, 3n]);
        const after = $.const([1n, 2n, 3n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 3n));
        $(assert.equal(result.get(0n), 1n));
        $(assert.equal(result.get(1n), 2n));
        $(assert.equal(result.get(2n), 3n));
    });

    test("Array: insert at end", $ => {
        const before = $.const([1n, 2n]);
        const after = $.const([1n, 2n, 3n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 3n));
        $(assert.equal(result.get(2n), 3n));
    });

    test("Array: delete from start", $ => {
        const before = $.const([1n, 2n, 3n]);
        const after = $.const([2n, 3n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 2n));
        $(assert.equal(result.get(0n), 2n));
        $(assert.equal(result.get(1n), 3n));
    });

    test("Array: delete from end", $ => {
        const before = $.const([1n, 2n, 3n]);
        const after = $.const([1n, 2n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 2n));
        $(assert.equal(result.get(0n), 1n));
        $(assert.equal(result.get(1n), 2n));
    });

    test("Array: delete from middle", $ => {
        const before = $.const([1n, 2n, 3n]);
        const after = $.const([1n, 3n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 2n));
        $(assert.equal(result.get(0n), 1n));
        $(assert.equal(result.get(1n), 3n));
    });

    test("Array: multiple deletes", $ => {
        const before = $.const([1n, 2n, 3n, 4n, 5n]);
        const after = $.const([1n, 3n, 5n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 3n));
        $(assert.equal(result.get(0n), 1n));
        $(assert.equal(result.get(1n), 3n));
        $(assert.equal(result.get(2n), 5n));
    });

    test("Array: multiple inserts", $ => {
        const before = $.const([1n, 3n, 5n]);
        const after = $.const([1n, 2n, 3n, 4n, 5n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 5n));
        $(assert.equal(result.get(0n), 1n));
        $(assert.equal(result.get(1n), 2n));
        $(assert.equal(result.get(2n), 3n));
        $(assert.equal(result.get(3n), 4n));
        $(assert.equal(result.get(4n), 5n));
    });

    test("Array: insert multiple at start", $ => {
        const before = $.const([3n]);
        const after = $.const([1n, 2n, 3n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 3n));
        $(assert.equal(result.get(0n), 1n));
        $(assert.equal(result.get(1n), 2n));
        $(assert.equal(result.get(2n), 3n));
    });

    test("Array: insert multiple at end", $ => {
        const before = $.const([1n]);
        const after = $.const([1n, 2n, 3n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 3n));
        $(assert.equal(result.get(0n), 1n));
        $(assert.equal(result.get(1n), 2n));
        $(assert.equal(result.get(2n), 3n));
    });

    test("Array: replace entire contents", $ => {
        const before = $.const([1n, 2n, 3n]);
        const after = $.const([4n, 5n, 6n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 3n));
        $(assert.equal(result.get(0n), 4n));
        $(assert.equal(result.get(1n), 5n));
        $(assert.equal(result.get(2n), 6n));
    });

    test("Array: shrink to empty", $ => {
        const before = $.const([1n, 2n, 3n]);
        const after = $.const([], ArrayType(IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 0n));
    });

    test("Array: grow from empty multiple elements", $ => {
        const before = $.const([], ArrayType(IntegerType));
        const after = $.const([1n, 2n, 3n]);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 3n));
        $(assert.equal(result.get(0n), 1n));
        $(assert.equal(result.get(1n), 2n));
        $(assert.equal(result.get(2n), 3n));
    });

    test("Array: invert insert becomes delete", $ => {
        const before = $.const([1n, 2n]);
        const after = $.const([1n, 2n, 3n]);
        const patch = $.const(East.diff(before, after));
        const inverted = $.const(East.invertPatch(patch, ArrayType(IntegerType)));
        // Apply inverted to get back original
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.length(), 2n));
        $(assert.equal(restored.get(0n), 1n));
        $(assert.equal(restored.get(1n), 2n));
    });

    test("Array: invert delete becomes insert", $ => {
        const before = $.const([1n, 2n, 3n]);
        const after = $.const([1n, 3n]);
        const patch = $.const(East.diff(before, after));
        const inverted = $.const(East.invertPatch(patch, ArrayType(IntegerType)));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.length(), 3n));
        $(assert.equal(restored.get(0n), 1n));
        $(assert.equal(restored.get(1n), 2n));
        $(assert.equal(restored.get(2n), 3n));
    });

    test("Array: invert update preserves element", $ => {
        const before = $.const([1n, 2n, 3n]);
        const after = $.const([1n, 99n, 3n]);
        const patch = $.const(East.diff(before, after));
        const inverted = $.const(East.invertPatch(patch, ArrayType(IntegerType)));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.length(), 3n));
        $(assert.equal(restored.get(0n), 1n));
        $(assert.equal(restored.get(1n), 2n));
        $(assert.equal(restored.get(2n), 3n));
    });

    test("Array: invert multiple inserts at start", $ => {
        const before = $.const([3n]);
        const after = $.const([1n, 2n, 3n]);
        const patch = $.const(East.diff(before, after));
        const inverted = $.const(East.invertPatch(patch, ArrayType(IntegerType)));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.length(), 1n));
        $(assert.equal(restored.get(0n), 3n));
    });

    test("Array: invert multiple deletes", $ => {
        const before = $.const([1n, 2n, 3n, 4n, 5n]);
        const after = $.const([1n, 3n, 5n]);
        const patch = $.const(East.diff(before, after));
        const inverted = $.const(East.invertPatch(patch, ArrayType(IntegerType)));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.length(), 5n));
        $(assert.equal(restored.get(0n), 1n));
        $(assert.equal(restored.get(1n), 2n));
        $(assert.equal(restored.get(2n), 3n));
        $(assert.equal(restored.get(3n), 4n));
        $(assert.equal(restored.get(4n), 5n));
    });

    test("Array: complex change round-trip", $ => {
        const before = $.const([1n, 2n, 3n, 4n]);
        const after = $.const([1n, 99n, 4n, 5n]);
        const patch = $.const(East.diff(before, after));
        // Apply forward
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.get(0n), 1n));
        $(assert.equal(result.get(1n), 99n));
        $(assert.equal(result.get(2n), 4n));
        $(assert.equal(result.get(3n), 5n));
        // Apply inverse
        const inverted = $.const(East.invertPatch(patch, ArrayType(IntegerType)));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.get(0n), 1n));
        $(assert.equal(restored.get(1n), 2n));
        $(assert.equal(restored.get(2n), 3n));
        $(assert.equal(restored.get(3n), 4n));
    });

    test("Array: LCS preserves common subsequence", $ => {
        // LCS of [1, 2, 3, 4, 5] and [2, 4, 6] should preserve 2 and 4
        const before = $.const([1n, 2n, 3n, 4n, 5n]);
        const after = $.const([2n, 4n, 6n]);
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 3n));
        $(assert.equal(result.get(0n), 2n));
        $(assert.equal(result.get(1n), 4n));
        $(assert.equal(result.get(2n), 6n));
    });

    test("Array: reverse order round-trip", $ => {
        const before = $.const([1n, 2n, 3n]);
        const after = $.const([3n, 2n, 1n]);
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.get(0n), 3n));
        $(assert.equal(result.get(1n), 2n));
        $(assert.equal(result.get(2n), 1n));
        // Invert
        const inverted = $.const(East.invertPatch(patch, ArrayType(IntegerType)));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.get(0n), 1n));
        $(assert.equal(restored.get(1n), 2n));
        $(assert.equal(restored.get(2n), 3n));
    });

    test("Array: string elements", $ => {
        const before = $.const(["a", "b", "c"]);
        const after = $.const(["a", "x", "c", "d"]);
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.length(), 4n));
        $(assert.equal(result.get(0n), "a"));
        $(assert.equal(result.get(1n), "x"));
        $(assert.equal(result.get(2n), "c"));
        $(assert.equal(result.get(3n), "d"));
    });
});

// =============================================================================
// Array edits — the trim, the shortest edit script, and its bound (#1425)
// =============================================================================

// An Array's diff trims the common start and end, finds a shortest edit script
// over the middle by Myers' greedy forward algorithm, and past the search's
// bound — min(m′ + n′, ⌊2^24 / (m′ + n′)⌋) edits — pairs the middle by
// position. Each case pins its patch as a value and as the bytes TypeScript
// encodes for it, so every runtime keeps the same pairs, then applies it and
// inverts it. The inputs are built with the Array builtins, never an East
// loop, so the suite stays quick on every runtime, the eager replay's
// included. The work is pinned by counting element comparisons, over
// alignArrays in src/patch/patch.spec.ts and in east-c's tests/test_patch_diff.c.
const IntArray = ArrayType(IntegerType);
const IntArrayPatch = PatchType(IntArray);
const IntArrayOp = StructType({
    key: IntegerType,
    offset: IntegerType,
    operation: VariantType({ delete: IntegerType, insert: IntegerType, update: PatchType(IntegerType) }),
});
type IntArrayPatchValue = ValueTypeOf<typeof IntArrayPatch>;
type IntArrayOpValue = ValueTypeOf<typeof IntArrayOp>;
/** The bytes TypeScript encodes for an Array patch: the Blob each runtime's encoding of it must equal. */
const encodeIntArrayPatch = encodeBeast2For(IntArrayPatch);

/** An `update` at `key`, replacing `before` with `after`. */
function updateOp(key: number, before: number, after: number): IntArrayOpValue {
    return { key: BigInt(key), offset: 0n, operation: variant("update", variant("replace", { before: BigInt(before), after: BigInt(after) })) };
}

/** A `delete` at `key` of `value`. */
function deleteOp(key: number, value: number): IntArrayOpValue {
    return { key: BigInt(key), offset: 0n, operation: variant("delete", BigInt(value)) };
}

/** An `insert` at `key` of `value`. */
function insertOp(key: number, value: number): IntArrayOpValue {
    return { key: BigInt(key), offset: 0n, operation: variant("insert", BigInt(value)) };
}

const ONE_CHANGE: IntArrayPatchValue = variant("patch", [updateOp(50000, 50000, -1)]);
const ONE_REMOVED: IntArrayPatchValue = variant("patch", [deleteOp(50000, 50000)]);
const ONE_INSERTED: IntArrayPatchValue = variant("patch", [insertOp(50000, -1)]);
const APPENDED: IntArrayPatchValue = variant("patch", [insertOp(100000, 100000)]);
const PREPENDED: IntArrayPatchValue = variant("patch", [insertOp(0, -1)]);
const FAR_APART: IntArrayPatchValue = variant("patch", [updateOp(10, 10, -1), updateOp(99989, 99989, -2)]);
const MOVED: IntArrayPatchValue = variant("patch", [deleteOp(10, 10), insertOp(99990, 10)]);
const SHIFT: IntArrayPatchValue = variant("patch", [insertOp(0, -1), deleteOp(4095, 4094), deleteOp(4095, 4095)]);
const TIE: IntArrayPatchValue = variant("patch", [deleteOp(1, 1)]);

// The elements the two cases at the bound negate: x mod 2,490 = 100, the 41
// from 100 to 99,700, either side of the moved element's stretch.
const BOUND_NEGATED = Array.from({ length: 41 }, (_, i) => 100 + 2490 * i);
const AT_THE_BOUND: IntArrayPatchValue = variant("patch", [
    ...BOUND_NEGATED.filter((x) => x < 50000).map((x) => updateOp(x, x, -x)),
    deleteOp(50000, 50000),
    insertOp(50010, 50000),
    ...BOUND_NEGATED.filter((x) => x > 50010).map((x) => updateOp(x, x, -x)),
]);
const PAST_THE_BOUND: IntArrayPatchValue = variant("patch", [
    ...BOUND_NEGATED.filter((x) => x < 50000).map((x) => updateOp(x, x, -x)),
    ...Array.from({ length: 10 }, (_, i) => updateOp(50000 + i, 50000 + i, 50001 + i)),
    updateOp(50010, 50010, 50000),
    ...BOUND_NEGATED.filter((x) => x > 50010).map((x) => updateOp(x, x, -x)),
    deleteOp(99800, 99800),
]);
// Built in East in its test, where it is long; its bytes are these.
const SCATTERED: IntArrayPatchValue = variant("patch",
    Array.from({ length: 1000 }, (_, i) => updateOp(100 * i + 50, 100 * i + 50, -(100 * i + 50))));

const ONE_CHANGE_BYTES = encodeIntArrayPatch(ONE_CHANGE);
const ONE_REMOVED_BYTES = encodeIntArrayPatch(ONE_REMOVED);
const ONE_INSERTED_BYTES = encodeIntArrayPatch(ONE_INSERTED);
const APPENDED_BYTES = encodeIntArrayPatch(APPENDED);
const PREPENDED_BYTES = encodeIntArrayPatch(PREPENDED);
const FAR_APART_BYTES = encodeIntArrayPatch(FAR_APART);
const MOVED_BYTES = encodeIntArrayPatch(MOVED);
const SHIFT_BYTES = encodeIntArrayPatch(SHIFT);
const TIE_BYTES = encodeIntArrayPatch(TIE);
const AT_THE_BOUND_BYTES = encodeIntArrayPatch(AT_THE_BOUND);
const PAST_THE_BOUND_BYTES = encodeIntArrayPatch(PAST_THE_BOUND);
const SCATTERED_BYTES = encodeIntArrayPatch(SCATTERED);

const Row = StructType({ id: IntegerType, name: StringType });
const RowArrayPatch = PatchType(ArrayType(Row));
const NESTED_FIELD: ValueTypeOf<typeof RowArrayPatch> = variant("patch", [{
    key: 50000n,
    offset: 0n,
    operation: variant("update", variant("patch", {
        id: variant("unchanged", null),
        name: variant("replace", { before: "row 50000", after: "renamed" }),
    })),
}]);
const NESTED_FIELD_BYTES = encodeBeast2For(RowArrayPatch)(NESTED_FIELD);

await describe("Patch - Array edits", (test) => {
    assert.examples(test, {
        patchDiffArrayOneChange: ex.patchDiffArrayOneChange,
        patchDiffArrayMove: ex.patchDiffArrayMove,
    });

    test("one change in 100,000 elements is one update", $ => {
        const before = $.let(East.Array.range(0n, 100000n));
        const after = $.let(before.copy());
        $(after.update(50000n, -1n));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, ONE_CHANGE));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), ONE_CHANGE_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("one element removed is one delete", $ => {
        const before = $.let(East.Array.range(0n, 100000n));
        const after = $.let(before.slice(0n, 50000n));
        $(after.append(before.slice(50001n, 100000n)));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, ONE_REMOVED));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), ONE_REMOVED_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("one element inserted is one insert", $ => {
        const before = $.let(East.Array.range(0n, 100000n));
        const after = $.let(before.slice(0n, 50000n));
        $(after.pushLast(-1n));
        $(after.append(before.slice(50000n, 100000n)));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, ONE_INSERTED));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), ONE_INSERTED_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("an appended element is one insert at the end", $ => {
        const before = $.let(East.Array.range(0n, 100000n));
        const after = $.let(before.copy());
        $(after.pushLast(100000n));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, APPENDED));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), APPENDED_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("a prepended element is one insert at the start", $ => {
        const before = $.let(East.Array.range(0n, 100000n));
        const after = $.let(before.copy());
        $(after.pushFirst(-1n));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, PREPENDED));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), PREPENDED_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("two changes far apart are two updates", $ => {
        // The middle between them is the whole array but 20 elements, and its
        // shortest script is 4 edits long.
        const before = $.let(East.Array.range(0n, 100000n));
        const after = $.let(before.copy());
        $(after.update(10n, -1n));
        $(after.update(99989n, -2n));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, FAR_APART));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), FAR_APART_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("a moved element is one delete and one insert", $ => {
        // Element 10 removed and put back at position 99,990: a shift across
        // the whole middle, which a shortest script keeps whole.
        const before = $.let(East.Array.range(0n, 100000n));
        const after = $.let(before.slice(0n, 10n));
        $(after.append(before.slice(11n, 99991n)));
        $(after.pushLast(10n));
        $(after.append(before.slice(99991n, 100000n)));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, MOVED));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), MOVED_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("a nested struct field is one update carrying the struct's patch", $ => {
        const before = $.let(East.Array.range(0n, 100000n).map(($, x) => East.value({ id: x, name: East.str`row ${x}` }, Row)));
        const after = $.let(before.copy());
        $(after.update(50000n, { id: 50000n, name: "renamed" }));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, NESTED_FIELD));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), NESTED_FIELD_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, ArrayType(Row))), before));
    });

    test("a shift is one insert and the trailing deletes", $ => {
        // [0, …, 4,095] to [-1, 0, …, 4,093]: the trim keeps nothing, and the
        // middle's shortest script is 3 edits long.
        const before = $.let(East.Array.range(0n, 4096n));
        const after = $.let(East.Array.range(0n, 4094n));
        $(after.pushFirst(-1n));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, SHIFT));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), SHIFT_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("at the bound the middle gets a shortest script", $ => {
        // 41 elements negated and element 50,000 moved to position 50,010: the
        // trim leaves a middle of 99,601 a side, whose bound is
        // ⌊2^24 / 199,202⌋ = 84 edits, and its shortest script is 84 long.
        const before = $.let(East.Array.range(0n, 100000n));
        const changed = $.let(before.map(($, x) => East.equal(x.remainder(2490n), 100n).ifElse(($) => x.negate(), ($) => x)));
        const after = $.let(changed.slice(0n, 50000n));
        $(after.append(changed.slice(50001n, 50011n)));
        $(after.pushLast(changed.get(50000n)));
        $(after.append(changed.slice(50011n, 100000n)));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, AT_THE_BOUND));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), AT_THE_BOUND_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("past the bound the middle is paired by position", $ => {
        // The same, and element 99,800 removed: the middle is 99,701 by 99,700,
        // whose bound is still 84, and its shortest script is 85 long, so the
        // middle is paired by position — the moved element's stretch an update
        // at every position it was moved over.
        const before = $.let(East.Array.range(0n, 100000n));
        const changed = $.let(before.map(($, x) => East.equal(x.remainder(2490n), 100n).ifElse(($) => x.negate(), ($) => x)));
        const after = $.let(changed.slice(0n, 50000n));
        $(after.append(changed.slice(50001n, 50011n)));
        $(after.pushLast(changed.get(50000n)));
        $(after.append(changed.slice(50011n, 99800n)));
        $(after.append(changed.slice(99801n, 100000n)));
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, PAST_THE_BOUND));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), PAST_THE_BOUND_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("many scattered changes are paired by position", $ => {
        // 1,000 negated (x mod 100 = 50): the middle is 99,901 a side, bound 83,
        // against a shortest script of 2,000.
        const before = $.let(East.Array.range(0n, 100000n));
        const after = $.let(before.map(($, x) => East.equal(x.remainder(100n), 50n).ifElse(($) => x.negate(), ($) => x)));
        const patch = $.let(East.diff(before, after));
        const ops = $.let(East.Array.range(0n, 1000n).map(($, i) => {
            const x = $.let(i.multiply(100n).add(50n));
            return East.value({ key: x, offset: 0n, operation: variant("update", variant("replace", { before: x, after: x.negate() })) }, IntArrayOp);
        }));
        $(assert.equal(patch, variant("patch", ops)));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), SCATTERED_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("a tie keeps the leading element", $ => {
        const before = $.let([1n, 1n], IntArray);
        const after = $.let([1n], IntArray);
        const patch = $.let(East.diff(before, after));
        $(assert.equal(patch, TIE));
        $(assert.equal(East.Blob.encodeBeast(patch, 'v2'), TIE_BYTES));
        $(assert.equal(East.applyPatch(before, patch), after));
        $(assert.equal(East.applyPatch(after, East.invertPatch(patch, IntArray)), before));
    });

    test("an unchanged array diffs to unchanged, the same one or an equal copy", $ => {
        const before = $.let(East.Array.range(0n, 100000n));
        $(assert.equal(East.diff(before, before).getTag(), "unchanged"));
        $(assert.equal(East.diff(before, before.copy()).getTag(), "unchanged"));
    });
});

// =============================================================================
// Set Tests
// =============================================================================

await describe("Patch - Sets", (test) => {
    assert.examples(test, {
        patchDiffSet: ex.patchDiffSet,
        patchApplySet: ex.patchApplySet,
    });

    test("Set: identical is unchanged", $ => {
        const s = $.const(new Set([1n, 2n, 3n]), SetType(IntegerType));
        const patch = $.const(East.diff(s, s));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Set: insert element", $ => {
        const before = $.const(new Set([1n, 2n]), SetType(IntegerType));
        const after = $.const(new Set([1n, 2n, 3n]), SetType(IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        // Verify the patch contains insert for key 3n
        const ops = $.const(patch.unwrap("patch"));
        $(assert.equal(ops.has(3n), true));
        $(assert.equal(ops.get(3n).getTag(), "insert"));
    });

    test("Set: delete element", $ => {
        const before = $.const(new Set([1n, 2n, 3n]), SetType(IntegerType));
        const after = $.const(new Set([1n, 2n]), SetType(IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const ops = $.const(patch.unwrap("patch"));
        $(assert.equal(ops.has(3n), true));
        $(assert.equal(ops.get(3n).getTag(), "delete"));
    });

    test("Set: diff to empty is replace", $ => {
        // Everything-deleted normalizes to replace on every runner (#400):
        // the reference requires only a non-empty before; after may be empty.
        const before = $.const(new Set([1n, 2n]), SetType(IntegerType));
        const after = $.const(new Set([]), SetType(IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(East.equal(result, after), true));
    });

    test("Set: diff from empty stays patch", $ => {
        const before = $.const(new Set([]), SetType(IntegerType));
        const after = $.const(new Set([1n]), SetType(IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
    });

    test("Set: apply insert", $ => {
        const before = $.const(new Set([1n, 2n]), SetType(IntegerType));
        const after = $.const(new Set([1n, 2n, 3n]), SetType(IntegerType));
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.has(1n), true));
        $(assert.equal(result.has(2n), true));
        $(assert.equal(result.has(3n), true));
        $(assert.equal(result.size(), 3n));
    });

    test("Set: apply delete", $ => {
        const before = $.const(new Set([1n, 2n, 3n]), SetType(IntegerType));
        const after = $.const(new Set([1n, 3n]), SetType(IntegerType));
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.has(1n), true));
        $(assert.equal(result.has(2n), false));
        $(assert.equal(result.has(3n), true));
    });

    test("Set: round-trip with mixed changes", $ => {
        const before = $.const(new Set([1n, 2n, 3n]), SetType(IntegerType));
        const after = $.const(new Set([2n, 4n, 5n]), SetType(IntegerType));
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.has(1n), false));
        $(assert.equal(result.has(2n), true));
        $(assert.equal(result.has(3n), false));
        $(assert.equal(result.has(4n), true));
        $(assert.equal(result.has(5n), true));
        // Invert
        const inverted = $.const(East.invertPatch(patch, SetType(IntegerType)));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.has(1n), true));
        $(assert.equal(restored.has(2n), true));
        $(assert.equal(restored.has(3n), true));
        $(assert.equal(restored.has(4n), false));
        $(assert.equal(restored.has(5n), false));
    });
});

// =============================================================================
// Dict Tests
// =============================================================================

await describe("Patch - Dicts", (test) => {
    assert.examples(test, {
        patchDiffDict: ex.patchDiffDict,
        patchApplyDict: ex.patchApplyDict,
    });

    test("Dict: identical is unchanged", $ => {
        const d = $.const(new Map([["a", 1n], ["b", 2n]]), DictType(StringType, IntegerType));
        const patch = $.const(East.diff(d, d));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Dict: insert key", $ => {
        const before = $.const(new Map([["a", 1n]]), DictType(StringType, IntegerType));
        const after = $.const(new Map([["a", 1n], ["b", 2n]]), DictType(StringType, IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const ops = $.const(patch.unwrap("patch"));
        $(assert.equal(ops.has("b"), true));
        $(assert.equal(ops.get("b").getTag(), "insert"));
        $(assert.equal(ops.get("b").unwrap("insert"), 2n));
    });

    test("Dict: delete key", $ => {
        const before = $.const(new Map([["a", 1n], ["b", 2n]]), DictType(StringType, IntegerType));
        const after = $.const(new Map([["a", 1n]]), DictType(StringType, IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const ops = $.const(patch.unwrap("patch"));
        $(assert.equal(ops.has("b"), true));
        $(assert.equal(ops.get("b").getTag(), "delete"));
        $(assert.equal(ops.get("b").unwrap("delete"), 2n));
    });

    test("Dict: update value", $ => {
        const before = $.const(new Map([["a", 1n]]), DictType(StringType, IntegerType));
        const after = $.const(new Map([["a", 99n]]), DictType(StringType, IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const ops = $.const(patch.unwrap("patch"));
        $(assert.equal(ops.has("a"), true));
        $(assert.equal(ops.get("a").getTag(), "update"));
        // The update contains a nested patch
        const valuePatch = $.const(ops.get("a").unwrap("update"));
        $(assert.equal(valuePatch.getTag(), "replace"));
        $(assert.equal(valuePatch.unwrap("replace").before, 1n));
        $(assert.equal(valuePatch.unwrap("replace").after, 99n));
    });

    test("Dict: diff to empty is replace", $ => {
        // Everything-deleted normalizes to replace on every runner (#400):
        // the reference requires only a non-empty before; after may be empty.
        const before = $.const(new Map([["a", 1n], ["b", 2n]]), DictType(StringType, IntegerType));
        const after = $.const(new Map(), DictType(StringType, IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(East.equal(result, after), true));
    });

    test("Dict: patch text round-trip applies identically", $ => {
        // Printers/parsers/Equal pair type fields with value fields
        // positionally, so a runner must STORE the replace payload in the
        // canonical { before, after } declaration order (#402): a swapped
        // storage order printed and reparsed with the values crossed while
        // apply (by name) stayed correct — so the reparsed patch compared
        // equal yet applied differently.
        const before = $.const(new Map([["a", 1n], ["b", 9n]]), DictType(StringType, IntegerType));
        const after = $.const(new Map([["a", 2n], ["b", 9n]]), DictType(StringType, IntegerType));
        const patch = $.const(East.diff(before, after));
        const reparsed = $.const(East.print(patch).parse(PatchType(DictType(StringType, IntegerType))) as any);
        $(assert.equal(East.equal(reparsed as any, patch as any), true));
        const appliedOriginal = $.const(East.applyPatch(before, patch));
        const appliedReparsed = $.const(East.applyPatch(before, reparsed as any));
        $(assert.equal(East.equal(appliedOriginal, after), true));
        $(assert.equal(East.equal(appliedReparsed as any, after as any), true));
    });

    test("Dict: nested replace prints before then after", $ => {
        const before = $.const(new Map([["a", 1n]]), DictType(StringType, IntegerType));
        const after = $.const(new Map([["a", 2n]]), DictType(StringType, IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(East.print(patch), '.patch {"a":.update .replace (before=1, after=2)}'));
    });

    test("Dict: diff from empty stays patch", $ => {
        const before = $.const(new Map(), DictType(StringType, IntegerType));
        const after = $.const(new Map([["a", 1n]]), DictType(StringType, IntegerType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
    });

    test("Dict: apply and verify", $ => {
        const before = $.const(new Map([["a", 1n], ["b", 2n]]), DictType(StringType, IntegerType));
        const after = $.const(new Map([["a", 10n], ["c", 3n]]), DictType(StringType, IntegerType));
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.get("a"), 10n));
        $(assert.equal(result.has("b"), false));
        $(assert.equal(result.get("c"), 3n));
    });

    test("Dict: round-trip", $ => {
        const before = $.const(new Map([["x", 1n], ["y", 2n]]), DictType(StringType, IntegerType));
        const after = $.const(new Map([["y", 99n], ["z", 3n]]), DictType(StringType, IntegerType));
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.has("x"), false));
        $(assert.equal(result.get("y"), 99n));
        $(assert.equal(result.get("z"), 3n));
        // Invert
        const inverted = $.const(East.invertPatch(patch, DictType(StringType, IntegerType)));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.get("x"), 1n));
        $(assert.equal(restored.get("y"), 2n));
        $(assert.equal(restored.has("z"), false));
    });
});

// =============================================================================
// Struct Tests
// =============================================================================

await describe("Patch - Structs", (test) => {
    assert.examples(test, {
        patchDiffStruct: ex.patchDiffStruct,
        patchApplyStruct: ex.patchApplyStruct,
    });

    const PersonType = StructType({ name: StringType, age: IntegerType });

    test("Struct: identical is unchanged", $ => {
        const s = $.const({ name: "Alice", age: 30n }, PersonType);
        const patch = $.const(East.diff(s, s));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Struct: single field change creates patch", $ => {
        const before = $.const({ name: "Alice", age: 30n }, PersonType);
        const after = $.const({ name: "Alice", age: 31n }, PersonType);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        // Check the field patches
        const fieldPatches = $.const(patch.unwrap("patch"));
        $(assert.equal(fieldPatches.name.getTag(), "unchanged"));
        $(assert.equal(fieldPatches.age.getTag(), "replace"));
        $(assert.equal(fieldPatches.age.unwrap("replace").before, 30n));
        $(assert.equal(fieldPatches.age.unwrap("replace").after, 31n));
    });

    test("Struct: all fields changed", $ => {
        const before = $.const({ name: "Alice", age: 30n }, PersonType);
        const after = $.const({ name: "Bob", age: 25n }, PersonType);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const fieldPatches = $.const(patch.unwrap("patch"));
        $(assert.equal(fieldPatches.name.getTag(), "replace"));
        $(assert.equal(fieldPatches.name.unwrap("replace").before, "Alice"));
        $(assert.equal(fieldPatches.name.unwrap("replace").after, "Bob"));
        $(assert.equal(fieldPatches.age.getTag(), "replace"));
        $(assert.equal(fieldPatches.age.unwrap("replace").before, 30n));
        $(assert.equal(fieldPatches.age.unwrap("replace").after, 25n));
    });

    test("Struct: apply patch", $ => {
        const before = $.const({ name: "Alice", age: 30n }, PersonType);
        const after = $.const({ name: "Bob", age: 25n }, PersonType);
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.name, "Bob"));
        $(assert.equal(result.age, 25n));
    });

    test("Struct: round-trip", $ => {
        const before = $.const({ name: "Alice", age: 30n }, PersonType);
        const after = $.const({ name: "Bob", age: 25n }, PersonType);
        const patch = $.const(East.diff(before, after));
        const inverted = $.const(East.invertPatch(patch, PersonType));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.name, "Alice"));
        $(assert.equal(restored.age, 30n));
    });
});

// =============================================================================
// Variant Tests
// =============================================================================

await describe("Patch - Variants", (test) => {
    assert.examples(test, {
        patchDiffVariantSameCase: ex.patchDiffVariantSameCase,
        patchDiffVariantDifferentCase: ex.patchDiffVariantDifferentCase,
        patchApplyVariant: ex.patchApplyVariant,
    });

    const ResultType = VariantType({ ok: IntegerType, error: StringType });

    test("Variant: identical is unchanged", $ => {
        const v = $.const(variant("ok", 42n), ResultType);
        const patch = $.const(East.diff(v, v));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Variant: same case, data changed creates patch", $ => {
        const before = $.const(variant("ok", 1n), ResultType);
        const after = $.const(variant("ok", 99n), ResultType);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        // The patch contains a variant with the case's nested patch
        const casePatch = $.const(patch.unwrap("patch"));
        $(assert.equal(casePatch.getTag(), "ok"));
        const innerPatch = $.const(casePatch.unwrap("ok"));
        $(assert.equal(innerPatch.getTag(), "replace"));
        $(assert.equal(innerPatch.unwrap("replace").before, 1n));
        $(assert.equal(innerPatch.unwrap("replace").after, 99n));
    });

    test("Variant: different cases creates replace", $ => {
        const before = $.const(variant("ok", 42n), ResultType);
        const after = $.const(variant("error", "failed"), ResultType);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(patch.unwrap("replace").before.getTag(), "ok"));
        $(assert.equal(patch.unwrap("replace").before.unwrap("ok"), 42n));
        $(assert.equal(patch.unwrap("replace").after.getTag(), "error"));
        $(assert.equal(patch.unwrap("replace").after.unwrap("error"), "failed"));
    });

    test("Variant: apply same-case patch", $ => {
        const before = $.const(variant("ok", 1n), ResultType);
        const after = $.const(variant("ok", 99n), ResultType);
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.getTag(), "ok"));
        $(assert.equal(result.unwrap("ok"), 99n));
    });

    test("Variant: apply case-change replace", $ => {
        const before = $.const(variant("ok", 42n), ResultType);
        const after = $.const(variant("error", "failed"), ResultType);
        const patch = $.const(East.diff(before, after));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.getTag(), "error"));
        $(assert.equal(result.unwrap("error"), "failed"));
    });

    test("Variant: round-trip", $ => {
        const before = $.const(variant("ok", 1n), ResultType);
        const after = $.const(variant("ok", 99n), ResultType);
        const patch = $.const(East.diff(before, after));
        const inverted = $.const(East.invertPatch(patch, ResultType));
        const restored = $.const(East.applyPatch(after, inverted));
        $(assert.equal(restored.getTag(), "ok"));
        $(assert.equal(restored.unwrap("ok"), 1n));
    });
});

// =============================================================================
// Compose Tests
// =============================================================================

await describe("Patch - Compose", (test) => {
    assert.examples(test, {
        patchCompose: ex.patchCompose,
        patchComposeUnchanged: ex.patchComposeUnchanged,
    });

    test("Compose: unchanged + unchanged = unchanged", $ => {
        const v = $.const(42n);
        const p1 = $.const(East.diff(v, v));
        const p2 = $.const(East.diff(v, v));
        const composed = $.const(East.composePatch(p1, p2, IntegerType));
        $(assert.equal(composed.getTag(), "unchanged"));
    });

    test("Compose: replace + unchanged = original replace", $ => {
        const v1 = $.const(1n);
        const v2 = $.const(2n);
        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v2));
        const composed = $.const(East.composePatch(p1, p2, IntegerType));
        $(assert.equal(composed.getTag(), "replace"));
        $(assert.equal(composed.unwrap("replace").before, 1n));
        $(assert.equal(composed.unwrap("replace").after, 2n));
    });

    test("Compose: unchanged + replace = second replace", $ => {
        const v1 = $.const(1n);
        const v2 = $.const(2n);
        const p1 = $.const(East.diff(v1, v1));
        const p2 = $.const(East.diff(v1, v2));
        const composed = $.const(East.composePatch(p1, p2, IntegerType));
        $(assert.equal(composed.getTag(), "replace"));
        $(assert.equal(composed.unwrap("replace").before, 1n));
        $(assert.equal(composed.unwrap("replace").after, 2n));
    });

    test("Compose: replace + replace = combined replace", $ => {
        const v1 = $.const(1n);
        const v2 = $.const(2n);
        const v3 = $.const(3n);
        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));
        const composed = $.const(East.composePatch(p1, p2, IntegerType));
        $(assert.equal(composed.getTag(), "replace"));
        $(assert.equal(composed.unwrap("replace").before, 1n));
        $(assert.equal(composed.unwrap("replace").after, 3n));
    });

    test("Compose: verify transitivity", $ => {
        const a = $.const(1n);
        const b = $.const(2n);
        const c = $.const(3n);
        const ab = $.const(East.diff(a, b));
        const bc = $.const(East.diff(b, c));
        const composed = $.const(East.composePatch(ab, bc, IntegerType));
        const result = $.const(East.applyPatch(a, composed));
        $(assert.equal(result, 3n));
    });

    test("Compose: dict update then delete = delete of original", $ => {
        // update+delete on a key arises from valid sequential diffs whenever
        // only some keys are deleted (#400). The composed delete must record
        // the ORIGINAL value so compose(diff(v1,v2), diff(v2,v3)) == diff(v1,v3).
        const v1 = $.const(new Map([["a", 1n], ["b", 9n]]), DictType(StringType, IntegerType));
        const v2 = $.const(new Map([["a", 2n], ["b", 9n]]), DictType(StringType, IntegerType));
        const v3 = $.const(new Map([["b", 9n]]), DictType(StringType, IntegerType));
        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));
        const composed = $.const(East.composePatch(p1, p2, DictType(StringType, IntegerType)));
        $(assert.equal(composed.getTag(), "patch"));
        const ops = $.const(composed.unwrap("patch"));
        $(assert.equal(ops.get("a").getTag(), "delete"));
        $(assert.equal(ops.get("a").unwrap("delete"), 1n));
        $(assert.equal(East.equal(composed, East.diff(v1, v3)), true));
        const direct = $.const(East.applyPatch(v1, composed));
        $(assert.equal(East.equal(direct, v3), true));
        const inverted = $.const(East.invertPatch(composed, DictType(StringType, IntegerType)));
        const restored = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(East.equal(restored, v1), true));
    });

    test("Compose: dict chain ending empty", $ => {
        // The CI shape from #400: p2 is an everything-deleted replace, so the
        // compose takes the patch+replace path; direct and sequential agree.
        const v1 = $.const(new Map([["a", 1n]]), DictType(StringType, IntegerType));
        const v2 = $.const(new Map([["a", 2n]]), DictType(StringType, IntegerType));
        const v3 = $.const(new Map(), DictType(StringType, IntegerType));
        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));
        $(assert.equal(p2.getTag(), "replace"));
        const composed = $.const(East.composePatch(p1, p2, DictType(StringType, IntegerType)));
        const direct = $.const(East.applyPatch(v1, composed));
        $(assert.equal(East.equal(direct, v3), true));
        const step1 = $.const(East.applyPatch(v1, p1));
        const step2 = $.const(East.applyPatch(step1, p2));
        $(assert.equal(East.equal(step2, v3), true));
    });

    test("Compose: set chain ending empty", $ => {
        const v1 = $.const(new Set([1n]), SetType(IntegerType));
        const v2 = $.const(new Set([1n, 2n]), SetType(IntegerType));
        const v3 = $.const(new Set([]), SetType(IntegerType));
        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));
        $(assert.equal(p2.getTag(), "replace"));
        const composed = $.const(East.composePatch(p1, p2, SetType(IntegerType)));
        const direct = $.const(East.applyPatch(v1, composed));
        $(assert.equal(East.equal(direct, v3), true));
        const step1 = $.const(East.applyPatch(v1, p1));
        const step2 = $.const(East.applyPatch(step1, p2));
        $(assert.equal(East.equal(step2, v3), true));
    });
});

// =============================================================================
// Algebraic Property Tests
// =============================================================================

await describe("Patch - Algebraic Properties", (test) => {
    assert.examples(test, {
        patchDoubleInvert: ex.patchDoubleInvert,
    });

    test("Self-diff always returns unchanged", $ => {
        const arr = $.const([1n, 2n, 3n]);
        const patch = $.const(East.diff(arr, arr));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Apply unchanged is identity", $ => {
        const x = $.const({ a: 1n, b: "hello" }, StructType({ a: IntegerType, b: StringType }));
        const patch = $.const(East.diff(x, x));
        const result = $.const(East.applyPatch(x, patch));
        $(assert.equal(result.a, 1n));
        $(assert.equal(result.b, "hello"));
    });

    test("Double invert equals original", $ => {
        const before = $.const(42n);
        const after = $.const(100n);
        const patch = $.const(East.diff(before, after));
        const inv1 = $.const(East.invertPatch(patch, IntegerType));
        const inv2 = $.const(East.invertPatch(inv1, IntegerType));
        // Both should produce same result when applied
        $(assert.equal(East.applyPatch(before, patch), East.applyPatch(before, inv2)));
    });

    test("Invert of unchanged is unchanged", $ => {
        const x = $.const(42n);
        const patch = $.const(East.diff(x, x));
        const inverted = $.const(East.invertPatch(patch, IntegerType));
        $(assert.equal(inverted.getTag(), "unchanged"));
    });

    test("Compose with unchanged is identity", $ => {
        const v1 = $.const(1n);
        const v2 = $.const(2n);
        const patch = $.const(East.diff(v1, v2));
        const unchanged = $.const(East.diff(v2, v2));
        const composed = $.const(East.composePatch(patch, unchanged, IntegerType));
        // Should equal original patch
        $(assert.equal(composed.getTag(), "replace"));
        $(assert.equal(composed.unwrap("replace").before, 1n));
        $(assert.equal(composed.unwrap("replace").after, 2n));
    });
});

// =============================================================================
// Nested Type Tests
// =============================================================================

await describe("Patch - Nested Types", (test) => {
    assert.examples(test, {
        patchNestedStruct: ex.patchNestedStruct,
    });

    test("Array<Struct>: update nested field", $ => {
        const ItemType = StructType({ id: IntegerType, name: StringType });
        const before = $.const([{ id: 1n, name: "a" }, { id: 2n, name: "b" }], ArrayType(ItemType));
        const after = $.const([{ id: 1n, name: "a" }, { id: 2n, name: "updated" }], ArrayType(ItemType));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.get(0n).name, "a"));
        $(assert.equal(result.get(1n).name, "updated"));
    });

    test("Dict<String, Array>: update nested array", $ => {
        const before = $.const(new Map([["x", [1n, 2n, 3n]]]), DictType(StringType, ArrayType(IntegerType)));
        const after = $.const(new Map([["x", [1n, 99n, 3n]]]), DictType(StringType, ArrayType(IntegerType)));
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.get("x").get(0n), 1n));
        $(assert.equal(result.get("x").get(1n), 99n));
        $(assert.equal(result.get("x").get(2n), 3n));
    });

    test("Struct with collection fields", $ => {
        const ContainerType = StructType({
            items: ArrayType(IntegerType),
            lookup: DictType(StringType, IntegerType)
        });
        const before = $.const({
            items: [1n, 2n],
            lookup: new Map([["a", 1n]])
        }, ContainerType);
        const after = $.const({
            items: [1n, 2n, 3n],
            lookup: new Map([["a", 99n]])
        }, ContainerType);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const result = $.const(East.applyPatch(before, patch));
        $(assert.equal(result.items.length(), 3n));
        $(assert.equal(result.items.get(2n), 3n));
        $(assert.equal(result.lookup.get("a"), 99n));
    });
});

// =============================================================================
// E2E Tests for All Types - patch → patch → compose → invert → roundtrip
// =============================================================================

await describe("Patch - E2E All Types", (test) => {
    assert.examples(test, {
        patchE2ERoundTrip: ex.patchE2ERoundTrip,
    });

    // =========================================================================
    // Primitives
    // =========================================================================

    test("E2E: Integer patch-compose-invert roundtrip", $ => {
        // Start: 10 → 20 → 30, compose into single patch, invert, apply to 30 → back to 10
        const v1 = $.const(10n);
        const v2 = $.const(20n);
        const v3 = $.const(30n);

        // Create two patches
        const p1 = $.const(East.diff(v1, v2));  // 10 → 20
        const p2 = $.const(East.diff(v2, v3));  // 20 → 30

        // Verify intermediate results
        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1, 20n));
        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2, 30n));

        // Compose into single patch: 10 → 30
        const composed = $.const(East.composePatch(p1, p2, IntegerType));
        $(assert.equal(composed.getTag(), "replace"));

        // Verify composed patch works
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult, 30n));

        // Invert: 30 → 10
        const inverted = $.const(East.invertPatch(composed, IntegerType));

        // Apply inverted to v3 should give v1
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip, 10n));
    });

    test("E2E: Float patch-compose-invert roundtrip", $ => {
        const v1 = $.const(1.5);
        const v2 = $.const(2.5);
        const v3 = $.const(3.5);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        $(assert.equal(East.applyPatch(v1, p1), 2.5));
        $(assert.equal(East.applyPatch(v2, p2), 3.5));

        const composed = $.const(East.composePatch(p1, p2, FloatType));
        $(assert.equal(East.applyPatch(v1, composed), 3.5));

        const inverted = $.const(East.invertPatch(composed, FloatType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip, 1.5));
    });

    test("E2E: String patch-compose-invert roundtrip", $ => {
        const v1 = $.const("hello");
        const v2 = $.const("world");
        const v3 = $.const("goodbye");

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        $(assert.equal(East.applyPatch(v1, p1), "world"));
        $(assert.equal(East.applyPatch(v2, p2), "goodbye"));

        const composed = $.const(East.composePatch(p1, p2, StringType));
        $(assert.equal(East.applyPatch(v1, composed), "goodbye"));

        const inverted = $.const(East.invertPatch(composed, StringType));
        $(assert.equal(East.applyPatch(v3, inverted), "hello"));
    });

    test("E2E: Boolean patch-compose-invert roundtrip", $ => {
        const v1 = $.const(true);
        const v2 = $.const(false);
        const v3 = $.const(true);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        $(assert.equal(East.applyPatch(v1, p1), false));
        $(assert.equal(East.applyPatch(v2, p2), true));

        const composed = $.const(East.composePatch(p1, p2, BooleanType));
        $(assert.equal(East.applyPatch(v1, composed), true));

        const inverted = $.const(East.invertPatch(composed, BooleanType));
        $(assert.equal(East.applyPatch(v3, inverted), true));
    });

    test("E2E: DateTime patch-compose-invert roundtrip", $ => {
        const d1 = new Date("2024-01-01T00:00:00Z");
        const d2 = new Date("2024-06-15T12:00:00Z");
        const d3 = new Date("2025-01-01T00:00:00Z");

        const v1 = $.const(d1);
        const v2 = $.const(d2);
        const v3 = $.const(d3);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        const composed = $.const(East.composePatch(p1, p2, DateTimeType));
        const result = $.const(East.applyPatch(v1, composed));
        $(assert.equal(result, d3));

        const inverted = $.const(East.invertPatch(composed, DateTimeType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip, d1));
    });

    // =========================================================================
    // Collections
    // =========================================================================

    test("E2E: Array patch-compose-invert roundtrip", $ => {
        // [1,2,3] → [1,2,3,4] → [1,3,4] → compose → invert → back to [1,2,3]
        const v1 = $.const([1n, 2n, 3n]);
        const v2 = $.const([1n, 2n, 3n, 4n]);
        const v3 = $.const([1n, 3n, 4n]);
        const arrType = ArrayType(IntegerType);

        // Create patches
        const p1 = $.const(East.diff(v1, v2));  // insert 4
        const p2 = $.const(East.diff(v2, v3));  // delete 2

        // Verify intermediate
        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.length(), 4n));
        $(assert.equal(applied1.get(3n), 4n));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.length(), 3n));
        $(assert.equal(applied2.get(0n), 1n));
        $(assert.equal(applied2.get(1n), 3n));
        $(assert.equal(applied2.get(2n), 4n));

        // Compose
        const composed = $.const(East.composePatch(p1, p2, arrType));

        // Verify composed gives same result
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.length(), 3n));
        $(assert.equal(directResult.get(1n), 3n));

        // Invert and apply to v3 should give v1
        const inverted = $.const(East.invertPatch(composed, arrType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.length(), 3n));
        $(assert.equal(roundtrip.get(0n), 1n));
        $(assert.equal(roundtrip.get(1n), 2n));
        $(assert.equal(roundtrip.get(2n), 3n));
    });

    test("E2E: Set patch-compose-invert roundtrip", $ => {
        const setType = SetType(IntegerType);
        const v1 = $.const(new SortedSet([1n, 2n, 3n]), setType);
        const v2 = $.const(new SortedSet([1n, 2n, 3n, 4n]), setType);
        const v3 = $.const(new SortedSet([1n, 3n, 4n]), setType);

        const p1 = $.const(East.diff(v1, v2));  // insert 4
        const p2 = $.const(East.diff(v2, v3));  // delete 2

        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.size(), 4n));
        $(assert.equal(applied1.has(4n), true));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.size(), 3n));
        $(assert.equal(applied2.has(2n), false));

        const composed = $.const(East.composePatch(p1, p2, setType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.size(), 3n));
        $(assert.equal(directResult.has(4n), true));
        $(assert.equal(directResult.has(2n), false));

        const inverted = $.const(East.invertPatch(composed, setType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.size(), 3n));
        $(assert.equal(roundtrip.has(1n), true));
        $(assert.equal(roundtrip.has(2n), true));
        $(assert.equal(roundtrip.has(3n), true));
        $(assert.equal(roundtrip.has(4n), false));
    });

    // =========================================================================
    // Complex Types (Struct, Variant)
    // =========================================================================

    test("E2E: Struct patch-compose-invert roundtrip", $ => {
        const PersonType = StructType({ name: StringType, age: IntegerType });
        const v1 = $.const({ name: "Alice", age: 25n }, PersonType);
        const v2 = $.const({ name: "Alice", age: 30n }, PersonType);
        const v3 = $.const({ name: "Bob", age: 30n }, PersonType);

        // Patches
        const p1 = $.const(East.diff(v1, v2));  // age: 25 → 30
        const p2 = $.const(East.diff(v2, v3));  // name: Alice → Bob

        // Verify intermediate
        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.name, "Alice"));
        $(assert.equal(applied1.age, 30n));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.name, "Bob"));
        $(assert.equal(applied2.age, 30n));

        // Compose and verify
        const composed = $.const(East.composePatch(p1, p2, PersonType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.name, "Bob"));
        $(assert.equal(directResult.age, 30n));

        // Invert and roundtrip
        const inverted = $.const(East.invertPatch(composed, PersonType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.name, "Alice"));
        $(assert.equal(roundtrip.age, 25n));
    });

    test("E2E: Variant patch-compose-invert roundtrip", $ => {
        const OptionType = VariantType({ some: IntegerType, none: NullType });
        const v1 = $.const(some(10n), OptionType);
        const v2 = $.const(some(20n), OptionType);
        const v3 = $.const(none, OptionType);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.getTag(), "some"));
        $(assert.equal(applied1.unwrap("some"), 20n));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.getTag(), "none"));

        const composed = $.const(East.composePatch(p1, p2, OptionType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.getTag(), "none"));

        const inverted = $.const(East.invertPatch(composed, OptionType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.getTag(), "some"));
        $(assert.equal(roundtrip.unwrap("some"), 10n));
    });

    test("E2E: Dict patch-compose-invert roundtrip", $ => {
        const dictType = DictType(StringType, IntegerType);
        const v1 = $.const(new Map([["a", 1n], ["b", 2n]]), dictType);
        const v2 = $.const(new Map([["a", 1n], ["b", 2n], ["c", 3n]]), dictType);
        const v3 = $.const(new Map([["a", 10n], ["b", 2n], ["c", 3n]]), dictType);

        // Patches
        const p1 = $.const(East.diff(v1, v2));  // insert c
        const p2 = $.const(East.diff(v2, v3));  // update a

        // Verify intermediate
        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.size(), 3n));
        $(assert.equal(applied1.get("c"), 3n));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.get("a"), 10n));

        // Compose
        const composed = $.const(East.composePatch(p1, p2, dictType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.size(), 3n));
        $(assert.equal(directResult.get("a"), 10n));
        $(assert.equal(directResult.get("c"), 3n));

        // Invert and roundtrip
        const inverted = $.const(East.invertPatch(composed, dictType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.size(), 2n));
        $(assert.equal(roundtrip.get("a"), 1n));
        $(assert.equal(roundtrip.get("b"), 2n));
    });

    // =========================================================================
    // Nested Types
    // =========================================================================

    test("E2E: Nested struct patch-compose-invert roundtrip", $ => {
        const AddressType = StructType({ city: StringType, zip: IntegerType });
        const PersonType = StructType({ name: StringType, age: IntegerType, address: AddressType });

        const v1 = $.const({ name: "Alice", age: 25n, address: { city: "NYC", zip: 10001n } }, PersonType);
        const v2 = $.const({ name: "Alice", age: 26n, address: { city: "NYC", zip: 10001n } }, PersonType);
        const v3 = $.const({ name: "Alice", age: 26n, address: { city: "LA", zip: 90001n } }, PersonType);

        const p1 = $.const(East.diff(v1, v2));  // age: 25 → 26
        const p2 = $.const(East.diff(v2, v3));  // address: NYC → LA

        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.age, 26n));
        $(assert.equal(applied1.address.city, "NYC"));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.age, 26n));
        $(assert.equal(applied2.address.city, "LA"));

        const composed = $.const(East.composePatch(p1, p2, PersonType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.name, "Alice"));
        $(assert.equal(directResult.age, 26n));
        $(assert.equal(directResult.address.city, "LA"));
        $(assert.equal(directResult.address.zip, 90001n));

        const inverted = $.const(East.invertPatch(composed, PersonType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.name, "Alice"));
        $(assert.equal(roundtrip.age, 25n));
        $(assert.equal(roundtrip.address.city, "NYC"));
        $(assert.equal(roundtrip.address.zip, 10001n));
    });

    test("E2E: Dict<String, Struct> patch-compose-invert roundtrip", $ => {
        const PersonType = StructType({ name: StringType, score: IntegerType });
        const dictType = DictType(StringType, PersonType);

        const v1 = $.const(new Map([
            ["a", { name: "Alice", score: 100n }],
            ["b", { name: "Bob", score: 90n }]
        ]), dictType);
        const v2 = $.const(new Map([
            ["a", { name: "Alice", score: 110n }],
            ["b", { name: "Bob", score: 90n }],
            ["c", { name: "Charlie", score: 80n }]
        ]), dictType);
        const v3 = $.const(new Map([
            ["a", { name: "Alice", score: 110n }],
            ["c", { name: "Charlie", score: 85n }]
        ]), dictType);

        const p1 = $.const(East.diff(v1, v2));  // update a, insert c
        const p2 = $.const(East.diff(v2, v3));  // delete b, update c

        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.size(), 3n));
        $(assert.equal(applied1.get("a").score, 110n));
        $(assert.equal(applied1.get("c").name, "Charlie"));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.size(), 2n));
        $(assert.equal(applied2.get("c").score, 85n));

        const composed = $.const(East.composePatch(p1, p2, dictType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.size(), 2n));
        $(assert.equal(directResult.get("a").score, 110n));
        $(assert.equal(directResult.get("c").score, 85n));

        const inverted = $.const(East.invertPatch(composed, dictType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.size(), 2n));
        $(assert.equal(roundtrip.get("a").score, 100n));
        $(assert.equal(roundtrip.get("b").name, "Bob"));
    });

    test("E2E: Nested Array<Struct> patch-compose-invert roundtrip", $ => {
        const ItemType = StructType({ id: IntegerType, value: StringType });
        const arrType = ArrayType(ItemType);

        const v1 = $.const([
            { id: 1n, value: "one" },
            { id: 2n, value: "two" }
        ], arrType);
        const v2 = $.const([
            { id: 1n, value: "ONE" },  // updated
            { id: 2n, value: "two" }
        ], arrType);
        const v3 = $.const([
            { id: 1n, value: "ONE" },
            { id: 2n, value: "two" },
            { id: 3n, value: "three" }  // inserted
        ], arrType);

        // Patches
        const p1 = $.const(East.diff(v1, v2));  // update first item
        const p2 = $.const(East.diff(v2, v3));  // insert third item

        // Verify intermediate
        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.get(0n).value, "ONE"));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.length(), 3n));
        $(assert.equal(applied2.get(2n).value, "three"));

        // Compose
        const composed = $.const(East.composePatch(p1, p2, arrType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.length(), 3n));
        $(assert.equal(directResult.get(0n).value, "ONE"));
        $(assert.equal(directResult.get(2n).id, 3n));

        // Invert and roundtrip
        const inverted = $.const(East.invertPatch(composed, arrType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.length(), 2n));
        $(assert.equal(roundtrip.get(0n).value, "one"));
        $(assert.equal(roundtrip.get(1n).value, "two"));
    });

    // =========================================================================
    // Edge Cases
    // =========================================================================

    test("E2E: Array with multiple operations patch-compose-invert", $ => {
        const arr = ArrayType(IntegerType);
        const v1 = $.const([1n, 2n, 3n, 4n, 5n]);
        const v2 = $.const([1n, 3n, 5n, 6n]);  // delete 2, delete 4, insert 6
        const v3 = $.const([0n, 1n, 3n, 5n, 6n, 7n]);  // insert 0, insert 7

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.length(), 4n));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.length(), 6n));
        $(assert.equal(applied2.get(0n), 0n));
        $(assert.equal(applied2.get(5n), 7n));

        const composed = $.const(East.composePatch(p1, p2, arr));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.length(), 6n));
        $(assert.equal(directResult.get(0n), 0n));
        $(assert.equal(directResult.get(5n), 7n));

        const inverted = $.const(East.invertPatch(composed, arr));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.length(), 5n));
        $(assert.equal(roundtrip.get(0n), 1n));
        $(assert.equal(roundtrip.get(1n), 2n));
        $(assert.equal(roundtrip.get(4n), 5n));
    });

    test("E2E: Multiple patches chained", $ => {
        // Chain 4 patches together
        const v1 = $.const(1n);
        const v2 = $.const(2n);
        const v3 = $.const(3n);
        const v4 = $.const(4n);
        const v5 = $.const(5n);

        const p12 = $.const(East.diff(v1, v2));
        const p23 = $.const(East.diff(v2, v3));
        const p34 = $.const(East.diff(v3, v4));
        const p45 = $.const(East.diff(v4, v5));

        // Compose all together
        const p13 = $.const(East.composePatch(p12, p23, IntegerType));
        const p35 = $.const(East.composePatch(p34, p45, IntegerType));
        const p15 = $.const(East.composePatch(p13, p35, IntegerType));

        $(assert.equal(East.applyPatch(v1, p15), 5n));

        const inverted = $.const(East.invertPatch(p15, IntegerType));
        $(assert.equal(East.applyPatch(v5, inverted), 1n));
    });

    test("E2E: Empty to non-empty array", $ => {
        const arr = ArrayType(StringType);
        const v1 = $.const([] as string[], arr);
        const v2 = $.const(["a", "b"]);
        const v3 = $.const(["a", "b", "c", "d"]);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        const composed = $.const(East.composePatch(p1, p2, arr));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.length(), 4n));
        $(assert.equal(directResult.get(0n), "a"));
        $(assert.equal(directResult.get(3n), "d"));

        const inverted = $.const(East.invertPatch(composed, arr));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.length(), 0n));
    });

    test("E2E: Non-empty to empty dict", $ => {
        const dictType = DictType(StringType, IntegerType);
        const v1 = $.const(new Map([["a", 1n], ["b", 2n], ["c", 3n]]), dictType);
        const v2 = $.const(new Map([["a", 1n], ["b", 2n]]), dictType);
        const v3 = $.const(new Map<string, bigint>([]), dictType);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        const composed = $.const(East.composePatch(p1, p2, dictType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.size(), 0n));

        const inverted = $.const(East.invertPatch(composed, dictType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.size(), 3n));
        $(assert.equal(roundtrip.get("a"), 1n));
        $(assert.equal(roundtrip.get("c"), 3n));
    });

    test("E2E: Set with string keys", $ => {
        const setType = SetType(StringType);
        const v1 = $.const(new SortedSet(["apple", "banana"]), setType);
        const v2 = $.const(new SortedSet(["apple", "banana", "cherry"]), setType);
        const v3 = $.const(new SortedSet(["banana", "cherry", "date"]), setType);

        const p1 = $.const(East.diff(v1, v2));  // insert cherry
        const p2 = $.const(East.diff(v2, v3));  // delete apple, insert date

        const composed = $.const(East.composePatch(p1, p2, setType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.size(), 3n));
        $(assert.equal(directResult.has("banana"), true));
        $(assert.equal(directResult.has("cherry"), true));
        $(assert.equal(directResult.has("date"), true));
        $(assert.equal(directResult.has("apple"), false));

        const inverted = $.const(East.invertPatch(composed, setType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.size(), 2n));
        $(assert.equal(roundtrip.has("apple"), true));
        $(assert.equal(roundtrip.has("banana"), true));
    });

    // =========================================================================
    // Special Types (Ref, Recursive)
    // =========================================================================

    test("E2E: Ref patch-compose-invert roundtrip", $ => {
        const refType = RefType(IntegerType);
        const v1 = $.const(ref(10n), refType);
        const v2 = $.const(ref(20n), refType);
        const v3 = $.const(ref(30n), refType);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.get(), 20n));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.get(), 30n));

        const composed = $.const(East.composePatch(p1, p2, refType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.get(), 30n));

        const inverted = $.const(East.invertPatch(composed, refType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.get(), 10n));
    });

    test("E2E: Recursive type patch-compose-invert roundtrip", $ => {
        // Tree type: { value: Integer, children: Array<Tree> }
        const TreeType = RecursiveType((self) => StructType({
            value: IntegerType,
            children: ArrayType(self)
        }));

        const v1 = $.const({ value: 1n, children: [{ value: 2n, children: [] }] }, TreeType);
        const v2 = $.const({ value: 1n, children: [{ value: 3n, children: [] }] }, TreeType);
        const v3 = $.const({ value: 10n, children: [{ value: 3n, children: [] }] }, TreeType);

        const p1 = $.const(East.diff(v1, v2));  // child value: 2 → 3
        const p2 = $.const(East.diff(v2, v3));  // root value: 1 → 10

        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.unwrap().value, 1n));
        $(assert.equal(applied1.unwrap().children.get(0n).unwrap().value, 3n));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.unwrap().value, 10n));
        $(assert.equal(applied2.unwrap().children.get(0n).unwrap().value, 3n));

        const composed = $.const(East.composePatch(p1, p2, TreeType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.unwrap().value, 10n));
        $(assert.equal(directResult.unwrap().children.get(0n).unwrap().value, 3n));

        const inverted = $.const(East.invertPatch(composed, TreeType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.unwrap().value, 1n));
        $(assert.equal(roundtrip.unwrap().children.get(0n).unwrap().value, 2n));
    });

    // =========================================================================
    // Nasty nested recursive types
    // =========================================================================

    test("E2E: Deeply nested Expr AST with recursive types", $ => {
        // Expression AST: num | add(left, right) | mul(left, right) | neg(expr) | call(name, args: Array<Expr>)
        const ExprType = RecursiveType((self) => VariantType({
            num: IntegerType,
            add: StructType({ left: self, right: self }),
            mul: StructType({ left: self, right: self }),
            neg: self,
            call: StructType({ name: StringType, args: ArrayType(self) })
        }));

        // Build: call("f", [add(1, mul(2, 3)), neg(4)])
        const v1 = $.const(variant("call", {
            name: "f",
            args: [
                variant("add", {
                    left: variant("num", 1n),
                    right: variant("mul", {
                        left: variant("num", 2n),
                        right: variant("num", 3n)
                    })
                }),
                variant("neg", variant("num", 4n))
            ]
        }), ExprType);

        // Change to: call("g", [add(1, mul(2, 99)), neg(5), num(6)])
        const v2 = $.const(variant("call", {
            name: "g",
            args: [
                variant("add", {
                    left: variant("num", 1n),
                    right: variant("mul", {
                        left: variant("num", 2n),
                        right: variant("num", 99n)  // 3 → 99
                    })
                }),
                variant("neg", variant("num", 5n)),  // 4 → 5
                variant("num", 6n)  // new arg
            ]
        }), ExprType);

        // Change to: call("h", [mul(10, 20)])
        const v3 = $.const(variant("call", {
            name: "h",
            args: [
                variant("mul", {
                    left: variant("num", 10n),
                    right: variant("num", 20n)
                })
            ]
        }), ExprType);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        // Apply forward
        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.unwrap().getTag(), "call"));
        $(assert.equal(applied1.unwrap().unwrap("call").name, "g"));
        $(assert.equal(applied1.unwrap().unwrap("call").args.length(), 3n));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.unwrap().unwrap("call").name, "h"));
        $(assert.equal(applied2.unwrap().unwrap("call").args.length(), 1n));

        // Compose and verify
        const composed = $.const(East.composePatch(p1, p2, ExprType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.unwrap().unwrap("call").name, "h"));
        $(assert.equal(directResult.unwrap().unwrap("call").args.get(0n).unwrap().getTag(), "mul"));

        // Invert and roundtrip
        const inverted = $.const(East.invertPatch(composed, ExprType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.unwrap().unwrap("call").name, "f"));
        $(assert.equal(roundtrip.unwrap().unwrap("call").args.length(), 2n));
        $(assert.equal(roundtrip.unwrap().unwrap("call").args.get(1n).unwrap().getTag(), "neg"));
    });

    test("E2E: JSON-like recursive type with Dict containing recursive values", $ => {
        // JSON: null | bool | num | str | array | object
        const JsonType = RecursiveType((self) => VariantType({
            null: NullType,
            bool: BooleanType,
            num: FloatType,
            str: StringType,
            array: ArrayType(self),
            object: DictType(StringType, self)
        }));

        // Build: { "users": [{ "name": "Alice", "age": 30 }, { "name": "Bob" }], "active": true }
        const v1 = $.const(variant("object", new Map<string, ValueTypeOf<typeof JsonType>>([
            ["users", variant("array", [
                variant("object", new Map<string, ValueTypeOf<typeof JsonType>>([
                    ["name", variant("str", "Alice")],
                    ["age", variant("num", 30)]
                ])),
                variant("object", new Map<string, ValueTypeOf<typeof JsonType>>([
                    ["name", variant("str", "Bob")]
                ]))
            ])],
            ["active", variant("bool", true)]
        ])), JsonType);

        // Change to: { "users": [{ "name": "Alice", "age": 31 }], "active": false, "count": 1 }
        const v2 = $.const(variant("object", new Map<string, ValueTypeOf<typeof JsonType>>([
            ["users", variant("array", [
                variant("object", new Map<string, ValueTypeOf<typeof JsonType>>([
                    ["name", variant("str", "Alice")],
                    ["age", variant("num", 31)]
                ]))
            ])],
            ["active", variant("bool", false)],
            ["count", variant("num", 1)]
        ])), JsonType);

        // Change to: { "data": null }
        const v3 = $.const(variant("object", new Map([
            ["data", variant("null", null)]
        ])), JsonType);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        // Apply forward
        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.unwrap().unwrap("object").get("active").unwrap().unwrap("bool"), false));
        $(assert.equal(applied1.unwrap().unwrap("object").get("count").unwrap().unwrap("num"), 1));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.unwrap().unwrap("object").has("data"), true));
        $(assert.equal(applied2.unwrap().unwrap("object").get("data").unwrap().getTag(), "null"));

        // Compose
        const composed = $.const(East.composePatch(p1, p2, JsonType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.unwrap().unwrap("object").size(), 1n));
        $(assert.equal(directResult.unwrap().unwrap("object").has("data"), true));

        // Invert and roundtrip
        const inverted = $.const(East.invertPatch(composed, JsonType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.unwrap().unwrap("object").has("users"), true));
        $(assert.equal(roundtrip.unwrap().unwrap("object").get("users").unwrap().unwrap("array").length(), 2n));
    });

    test("E2E: Recursive linked list with nested structs", $ => {
        // Node with metadata: { value: Struct, next: Option<Node> }
        const MetadataType = StructType({
            id: IntegerType,
            tags: ArrayType(StringType),
            scores: DictType(StringType, FloatType)
        });
        const ListType = RecursiveType((self) => StructType({
            value: MetadataType,
            next: VariantType({ none: NullType, some: self })
        }));

        // Build: [{ id: 1, tags: ["a"], scores: {"x": 1.0} }] → [{ id: 2, tags: ["b"], scores: {} }] → none
        const v1 = $.const({
            value: { id: 1n, tags: ["a"], scores: new Map([["x", 1.0]]) },
            next: some({
                value: { id: 2n, tags: ["b"], scores: new Map<string, number>() },
                next: none
            })
        }, ListType);

        // Change head and add element to middle
        const v2 = $.const({
            value: { id: 10n, tags: ["a", "updated"], scores: new Map([["x", 2.0], ["y", 3.0]]) },
            next: some({
                value: { id: 2n, tags: ["b", "c"], scores: new Map([["z", 9.9]]) },
                next: some({
                    value: { id: 3n, tags: [], scores: new Map<string, number>() },
                    next: none
                })
            })
        }, ListType);

        // Truncate to single element
        const v3 = $.const({
            value: { id: 100n, tags: [], scores: new Map<string, number>() },
            next: none
        }, ListType);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        // Apply forward
        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.unwrap().value.id, 10n));
        $(assert.equal(applied1.unwrap().value.tags.length(), 2n));
        $(assert.equal(applied1.unwrap().next.getTag(), "some"));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.unwrap().value.id, 100n));
        $(assert.equal(applied2.unwrap().next.getTag(), "none"));

        // Compose
        const composed = $.const(East.composePatch(p1, p2, ListType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.unwrap().value.id, 100n));
        $(assert.equal(directResult.unwrap().next.getTag(), "none"));

        // Invert and roundtrip
        const inverted = $.const(East.invertPatch(composed, ListType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.unwrap().value.id, 1n));
        $(assert.equal(roundtrip.unwrap().value.tags.get(0n), "a"));
        $(assert.equal(roundtrip.unwrap().next.getTag(), "some"));
        $(assert.equal(roundtrip.unwrap().next.unwrap("some").unwrap().value.id, 2n));
    });

    test("E2E: Mutually-referential-like structure via deep nesting", $ => {
        // Forest: Array of Trees where each Tree has children that can be any subtree
        // Tree = { label: String, metadata: Dict<String, Variant>, children: Array<Tree> }
        const TreeType = RecursiveType((self) => StructType({
            label: StringType,
            metadata: DictType(StringType, VariantType({
                text: StringType,
                number: IntegerType,
                flag: BooleanType,
                nested: ArrayType(self)  // Can nest trees in metadata!
            })),
            children: ArrayType(self)
        }));
        const ForestType = ArrayType(TreeType);

        // Type for metadata variant (nested case references any[] since recursive)
        type MetaVariant = variant<"text", string> | variant<"number", bigint> | variant<"flag", boolean> | variant<"nested", any[]>;
        const emptyMeta = (): Map<string, MetaVariant> => new Map();

        // Complex forest with metadata containing nested trees
        const v1 = $.const([
            {
                label: "root1",
                metadata: new Map<string, MetaVariant>([
                    ["info", variant("text", "hello")],
                    ["related", variant("nested", [
                        { label: "meta-child", metadata: emptyMeta(), children: [] }
                    ])]
                ]),
                children: [
                    { label: "child1", metadata: emptyMeta(), children: [] }
                ]
            },
            {
                label: "root2",
                metadata: new Map<string, MetaVariant>([["count", variant("number", 42n)]]),
                children: []
            }
        ], ForestType);

        // Modify deeply
        const v2 = $.const([
            {
                label: "root1-renamed",
                metadata: new Map<string, MetaVariant>([
                    ["info", variant("text", "world")],
                    ["related", variant("nested", [
                        { label: "meta-child-updated", metadata: emptyMeta(), children: [] },
                        { label: "new-meta-child", metadata: emptyMeta(), children: [] }
                    ])],
                    ["new-field", variant("flag", true)]
                ]),
                children: [
                    { label: "child1", metadata: emptyMeta(), children: [] },
                    { label: "child2", metadata: emptyMeta(), children: [] }
                ]
            }
        ], ForestType);

        // Simplify
        const v3 = $.const([
            { label: "simple", metadata: emptyMeta(), children: [] }
        ], ForestType);

        const p1 = $.const(East.diff(v1, v2));
        const p2 = $.const(East.diff(v2, v3));

        // Verify forward application
        const applied1 = $.const(East.applyPatch(v1, p1));
        $(assert.equal(applied1.length(), 1n));
        $(assert.equal(applied1.get(0n).unwrap().label, "root1-renamed"));

        const applied2 = $.const(East.applyPatch(applied1, p2));
        $(assert.equal(applied2.get(0n).unwrap().label, "simple"));

        // Compose and apply
        const composed = $.const(East.composePatch(p1, p2, ForestType));
        const directResult = $.const(East.applyPatch(v1, composed));
        $(assert.equal(directResult.length(), 1n));
        $(assert.equal(directResult.get(0n).unwrap().label, "simple"));

        // Invert and roundtrip
        const inverted = $.const(East.invertPatch(composed, ForestType));
        const roundtrip = $.const(East.applyPatch(v3, inverted));
        $(assert.equal(roundtrip.length(), 2n));
        $(assert.equal(roundtrip.get(0n).unwrap().label, "root1"));
        $(assert.equal(roundtrip.get(1n).unwrap().label, "root2"));
    });
});

// =============================================================================
// Recursive types are replace-only — on every runtime (#774)
// =============================================================================

// PatchType(T) has no `patch` case at a recursive wrapper, wherever the
// wrapper occurs, and diff produces exactly the values that type describes:
// the whole recursive value is the unit of change. east-c used to patch a
// wrapper's body structurally on its first encounter — a value TypeScript
// could not apply and east-py refused to decode — so these shapes pin the
// contract through the corpus on all three runtimes.
await describe("Patch - Recursive (replace-only)", (test) => {
    const TreeType = RecursiveType((self) => StructType({
        value: IntegerType,
        children: ArrayType(self),
    }));

    test("Recursive: a changed tree diffs to one replace of the whole value", $ => {
        const before = $.const({ value: 1n, children: [{ value: 2n, children: [] }] }, TreeType);
        const after = $.const({ value: 1n, children: [{ value: 3n, children: [] }] }, TreeType);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(East.equal(patch.unwrap("replace").before, before), true));
        $(assert.equal(East.equal(patch.unwrap("replace").after, after), true));
        $(assert.equal(East.equal(East.applyPatch(before, patch), after), true));
        const inverted = $.const(East.invertPatch(patch, TreeType));
        $(assert.equal(inverted.getTag(), "replace"));
        $(assert.equal(East.equal(East.applyPatch(after, inverted), before), true));
    });

    test("Recursive: an unchanged tree diffs to unchanged", $ => {
        const tree = $.const({ value: 1n, children: [{ value: 2n, children: [] }] }, TreeType);
        const patch = $.const(East.diff(tree, tree));
        $(assert.equal(patch.getTag(), "unchanged"));
    });

    test("Recursive: every occurrence of a recursive type is replace-only, not just the first", $ => {
        // The same wrapper twice, side by side: the second occurrence used to
        // get a different patch type than the first.
        const PairType = StructType({ left: TreeType, right: TreeType });
        const leaf = { value: 2n, children: [] };
        const before = $.const({ left: { value: 1n, children: [leaf] }, right: { value: 1n, children: [leaf] } }, PairType);
        const after = $.const({ left: { value: 1n, children: [leaf] }, right: { value: 9n, children: [leaf] } }, PairType);
        const patch = $.const(East.diff(before, after));
        $(assert.equal(patch.getTag(), "patch"));
        const fields = $.const(patch.unwrap("patch"));
        $(assert.equal(fields.left.getTag(), "unchanged"));
        $(assert.equal(fields.right.getTag(), "replace"));
        $(assert.equal(fields.right.unwrap("replace").after.unwrap().value, 9n));
        $(assert.equal(East.equal(East.applyPatch(before, patch), after), true));
        // ...and reached through a container before it appears bare.
        const ShelfType = StructType({ many: ArrayType(TreeType), one: TreeType });
        const s1 = $.const({ many: [leaf, { value: 3n, children: [] }], one: leaf }, ShelfType);
        const s2 = $.const({ many: [leaf, { value: 4n, children: [] }], one: { value: 5n, children: [] } }, ShelfType);
        const sp = $.const(East.diff(s1, s2));
        const sf = $.const(sp.unwrap("patch"));
        $(assert.equal(sf.one.getTag(), "replace"));
        $(assert.equal(sf.many.getTag(), "patch"));
        const op = $.const(sf.many.unwrap("patch").get(0n).operation);
        $(assert.equal(op.getTag(), "update"));
        $(assert.equal(op.unwrap("update").getTag(), "replace"));
        $(assert.equal(East.equal(East.applyPatch(s1, sp), s2), true));
        const composed = $.const(East.composePatch(East.diff(s1, s2), East.diff(s2, s1), ShelfType));
        $(assert.equal(East.equal(East.applyPatch(s1, composed), s1), true));
    });

    test("Recursive: a wrapper nested inside another wrapper's body is replace-only inside it", $ => {
        // Outer's root is a wrapper, so the whole value replaces; patching
        // Outer's body as a struct reaches Inner through a Dict, an Option and
        // bare, and every one of them replaces.
        const OuterType = RecursiveType((self) => StructType({
            first: DictType(StringType, TreeType),
            second: VariantType({ none: NullType, some: TreeType }),
            third: TreeType,
            next: VariantType({ none: NullType, some: self }),
        }));
        const leaf = { value: 2n, children: [] };
        const o1 = $.const({ first: new Map([["k", leaf]]), second: some(leaf), third: leaf, next: none }, OuterType);
        const o2 = $.const({ first: new Map([["k", { value: 7n, children: [] }]]), second: some(leaf), third: leaf, next: none }, OuterType);
        const patch = $.const(East.diff(o1, o2));
        $(assert.equal(patch.getTag(), "replace"));
        $(assert.equal(East.equal(East.applyPatch(o1, patch), o2), true));
        const body1 = $.const(o1.unwrap());
        const body2 = $.const(o2.unwrap());
        const bp = $.const(East.diff(body1, body2));
        $(assert.equal(bp.getTag(), "patch"));
        const bf = $.const(bp.unwrap("patch"));
        $(assert.equal(bf.first.getTag(), "patch"));
        $(assert.equal(bf.first.unwrap("patch").get("k").getTag(), "update"));
        $(assert.equal(bf.first.unwrap("patch").get("k").unwrap("update").getTag(), "replace"));
        $(assert.equal(bf.second.getTag(), "unchanged"));
        $(assert.equal(bf.third.getTag(), "unchanged"));
        $(assert.equal(East.equal(East.applyPatch(body1, bp), body2), true));
    });
});

// =============================================================================
// Apply conflicts — a patch names what it expects to find, on every runtime
// =============================================================================

// A patch records what it expects as well as what it writes: a replace's
// `before`, a deleted key's value, the keys an insert and an update assume.
// Applied to a value that disagrees it conflicts rather than writing, which is
// what lets a caller holding a stale patch learn so instead of silently
// overwriting whatever changed under it. The refusals are the reference's, word
// for word, so a program that reports one reads the same on every runtime.
await describe("Patch - Apply conflicts", (test) => {
    const CountsType = DictType(StringType, IntegerType);
    const ResultType = VariantType({ ok: IntegerType, error: StringType });

    test("a replace whose before is not the value conflicts", $ => {
        const patch = $.const(variant("replace", { before: 99n, after: 5n }), PatchType(IntegerType));
        $(assert.throws(East.applyPatch($.const(3n), patch), /Cannot apply replace - expected 99, found 3/));
        const text = $.const(variant("replace", { before: "b", after: "c" }), PatchType(StringType));
        $(assert.throws(East.applyPatch($.const("a"), text), /Cannot apply replace - expected "b", found "a"/));
    });

    test("a struct field's replace is checked where it lands", $ => {
        const RowType = StructType({ a: IntegerType, b: StringType });
        const patch = $.const(variant("patch", {
            a: variant("replace", { before: 1n, after: 2n }),
            b: variant("unchanged", null),
        }), PatchType(RowType));
        $(assert.throws(East.applyPatch($.const({ a: 5n, b: "x" }, RowType), patch), /Cannot apply replace - expected 1, found 5/));
        const whole = $.const(variant("replace", { before: { a: 1n, b: "y" }, after: { a: 2n, b: "y" } }), PatchType(RowType));
        $(assert.throws(East.applyPatch($.const({ a: 1n, b: "x" }, RowType), whole), /Cannot apply replace - base struct does not match expected/));
    });

    test("a dict delete names a key the dict holds, with the value it holds", $ => {
        const counts = $.const(new Map([["a", 1n]]), CountsType);
        const missing = $.const(variant("patch", new Map([["z", variant("delete", 1n)]])), PatchType(CountsType));
        $(assert.throws(East.applyPatch(counts, missing), /Cannot delete key "z" - key does not exist/));
        const stale = $.const(variant("patch", new Map([["a", variant("delete", 9n)]])), PatchType(CountsType));
        $(assert.throws(East.applyPatch(counts, stale), /Cannot delete key "a" - expected value 9, found 1/));
    });

    test("a dict insert names a key the dict does not hold, an update one it does", $ => {
        const counts = $.const(new Map([["a", 1n]]), CountsType);
        const held = $.const(variant("patch", new Map([["a", variant("insert", 2n)]])), PatchType(CountsType));
        $(assert.throws(East.applyPatch(counts, held), /Cannot insert key "a" - key already exists with value 1/));
        const absent = $.const(variant("patch", new Map([["z", variant("update", variant("replace", { before: 1n, after: 2n }))]])), PatchType(CountsType));
        $(assert.throws(East.applyPatch(counts, absent), /Cannot update key "z" - key does not exist/));
        const stale = $.const(variant("patch", new Map([["a", variant("update", variant("replace", { before: 9n, after: 10n }))]])), PatchType(CountsType));
        $(assert.throws(East.applyPatch(counts, stale), /Cannot apply replace - expected 9, found 1/));
        const whole = $.const(variant("replace", { before: new Map([["b", 1n]]), after: new Map<string, bigint>() }), PatchType(CountsType));
        $(assert.throws(East.applyPatch(counts, whole), /Cannot apply replace - base dict does not match expected/));
    });

    test("a set delete names an element the set holds, an insert one it does not", $ => {
        const flags = $.const(new Set([1n, 2n]), SetType(IntegerType));
        const missing = $.const(variant("patch", new Map([[7n, variant("delete", null)]])), PatchType(SetType(IntegerType)));
        $(assert.throws(East.applyPatch(flags, missing), /Cannot delete key 7 - key does not exist/));
        const held = $.const(variant("patch", new Map([[1n, variant("insert", null)]])), PatchType(SetType(IntegerType)));
        $(assert.throws(East.applyPatch(flags, held), /Cannot insert key 1 - key already exists/));
        const whole = $.const(variant("replace", { before: new Set([9n]), after: new Set<bigint>() }), PatchType(SetType(IntegerType)));
        $(assert.throws(East.applyPatch(flags, whole), /Cannot apply replace - base set does not match expected/));
    });

    test("an array operation addresses an element that is there, holding what it expects", $ => {
        const items = $.const([1n, 2n, 3n], ArrayType(IntegerType));
        const OpsType = PatchType(ArrayType(IntegerType));
        const past = $.const(variant("patch", [{ key: 5n, offset: 0n, operation: variant("delete", 1n) }]), OpsType);
        $(assert.throws(East.applyPatch(items, past), /Cannot delete at index 5 - array length is 3/));
        const stale = $.const(variant("patch", [{ key: 0n, offset: 0n, operation: variant("delete", 9n) }]), OpsType);
        $(assert.throws(East.applyPatch(items, stale), /Cannot delete at index 0 - expected 9, found 1/));
        const beyond = $.const(variant("patch", [{ key: 9n, offset: 0n, operation: variant("insert", 4n) }]), OpsType);
        $(assert.throws(East.applyPatch(items, beyond), /Cannot insert at index 9 - array length is 3/));
        const nowhere = $.const(variant("patch", [{ key: 7n, offset: 0n, operation: variant("update", variant("replace", { before: 1n, after: 2n })) }]), OpsType);
        $(assert.throws(East.applyPatch(items, nowhere), /Cannot update at index 7 - array length is 3/));
        const whole = $.const(variant("replace", { before: [9n], after: [] }), OpsType);
        $(assert.throws(East.applyPatch(items, whole), /Cannot apply replace - base array does not match expected/));
    });

    test("a variant patch applies to the case it was made for", $ => {
        const patch = $.const(variant("patch", variant("ok", variant("replace", { before: 1n, after: 2n }))), PatchType(ResultType));
        $(assert.throws(East.applyPatch($.const(variant("error", "boom"), ResultType), patch), /Cannot apply patch for case ok to variant with case error/));
        const whole = $.const(variant("replace", { before: variant("ok", 1n), after: variant("ok", 2n) }), PatchType(ResultType));
        $(assert.throws(East.applyPatch($.const(variant("ok", 5n), ResultType), whole), /Cannot apply replace - base variant does not match expected/));
    });

    test("a recursive value's replace names the whole value it replaces: applied to another it conflicts, bare and where it lands in a struct", $ => {
        const TreeType = RecursiveType((self) => StructType({ value: IntegerType, children: ArrayType(self) }));
        // A change made to the tree as it was read, and the tree another change has made of it since.
        const read = $.const({ value: 1n, children: [{ value: 2n, children: [] }] }, TreeType);
        const moved = $.const({ value: 1n, children: [{ value: 3n, children: [] }] }, TreeType);
        const edited = $.const({ value: 1n, children: [{ value: 4n, children: [] }] }, TreeType);
        const patch = $.const(East.diff(read, edited));
        $(assert.throws(East.applyPatch(moved, patch), /Cannot apply replace - base recursive value does not match expected/));
        // Applied to the tree it was made from, it writes.
        $(assert.equal(East.equal(East.applyPatch(read, patch), edited), true));
        // A struct's recursive field, as a filter's condition is: checked where its replace lands.
        const FilterType = StructType({ source: StringType, where: TreeType });
        const was = $.const({ source: "sales", where: read }, FilterType);
        const now = $.const({ source: "sales", where: moved }, FilterType);
        const field = $.const(East.diff(was, $.const({ source: "sales", where: edited }, FilterType)));
        $(assert.throws(East.applyPatch(now, field), /Cannot apply replace - base recursive value does not match expected/));
    });

    test("a recursive value that holds itself is compared whole, as East's equality compares it: a replace made from one copy writes to another, and conflicts with a value that differs", $ => {
        const LoopType = RecursiveType((self) => StructType({ value: IntegerType, children: ArrayType(self) }));
        // Two copies of a tree that holds itself, built apart, as two reads of one value decode it: equal, though no
        // part of the one is the other's.
        const one = $.let({ value: 1n, children: [] }, LoopType);
        $(one.unwrap().children.pushLast(one));
        const copy = $.let({ value: 1n, children: [] }, LoopType);
        $(copy.unwrap().children.pushLast(copy));
        $(assert.equal(East.equal(one, copy), true));
        $(assert.equal(East.diff(one, copy).getTag(), "unchanged"));
        // A change made from the one writes to the copy.
        const replaced = $.const({ value: 2n, children: [] }, LoopType);
        const patch = $.let(East.diff(one, replaced));
        $(assert.equal(East.equal(East.applyPatch(copy, patch), replaced), true));
        // A tree that comes back to itself two steps round, the second holding 5: the change conflicts with it.
        const other = $.let({ value: 1n, children: [] }, LoopType);
        const step = $.let({ value: 5n, children: [] }, LoopType);
        $(other.unwrap().children.pushLast(step));
        $(step.unwrap().children.pushLast(other));
        $(assert.throws(East.applyPatch(other, patch), /Cannot apply replace - base recursive value does not match expected/));
    });
});

// =============================================================================
// Fuzz Tests - Random Types
// =============================================================================

// One suite — one exported IR file — for the whole corpus: a hundred random
// types (nested, shared and randomly-bodied recursion, type values included)
// with shallow sample values (two levels: a wide recursive type's values at
// depth 3 ran to 30 MB of IR each, at depth 2 the whole file is under 20 MB),
// replayed by the east-c and east-py compliance harnesses. The generator is seeded, so the corpus reproduces across
// exports. Test names carry the type's fingerprint — the hash of its canonical
// beast2 type section — which names the same type in every process, where a
// printed type would embed process-local ids.
//
// Every diff, invert and compose is also pinned to the bytes TypeScript
// encodes for it, so a runtime must produce the same patch VALUE as the
// reference, not merely one that applies to the same result — east-c's
// patches diverged from TypeScript's for years behind apply-only checks
// (structural patches through recursive wrappers, unpaired array updates;
// #774). The compose bytes also carry sharing: a composition can hold one
// input element twice, inserted by the first patch and replaced by the
// second, and the wire records the second occurrence as a back-reference,
// which east-c's writer used to miss for a container owned by a shared
// struct or variant. Function types are in, each value an East function with a
// program of its own: "Patch - Functions" has the ways that one captures. The
// bytes of a function hold the source map of the program it stands in, this
// suite's here, so a patch of a type that holds one is pinned by its value.
const fuzzTestCases = generateFuzzTestCases({ numTypes: 100, numSamples: 3, valueDepth: 2 });

await describe("Patch Fuzz", (test) => {
    // The cases are typed by EastType itself — every East type at once — so
    // the patch builtins take their type argument explicitly where a union
    // would leave them nothing to infer from.
    for (const tc of fuzzTestCases) {
        const typeId = tc.fingerprint;
        // Whether two values are one, asked as a patch asks it: `==` calls every two functions equal.
        const same = (a: Expr, b: Expr) => assert.equal(East.diff<EastType>(a, b).getTag(), "unchanged");
        // Whether a patch is the one that TypeScript made.
        const pinned = (patch: Expr, hex: ExprType<StringType>) => isDataType(tc.type)
            ? assert.equal(East.str`${East.Blob.encodeBeast(patch, 'v2')}`, hex)
            : same(hex.parse(BlobType).decodeBeast(PatchType(tc.type), 'v2'), patch);

        test(`${typeId}: diff/apply round trip`, $ => {
            const pairs = $.const(tc.pairs, tc.pairsArrayType);
            const expected = $.const(tc.diffHex, ArrayType(StringType));

            $.for(pairs, ($, pair, i) => {
                const before = $.let(pair.before);
                const after = $.let(pair.after);

                const patch = $.let(East.diff<EastType>(before, after));
                $(pinned(patch, expected.get(i)));
                const applied = $.let(East.applyPatch<EastType>(before, patch));

                $(same(applied, after));
            });
        });

        test(`${typeId}: invert round trip`, $ => {
            const pairs = $.const(tc.pairs, tc.pairsArrayType);
            const expected = $.const(tc.invertHex, ArrayType(StringType));

            $.for(pairs, ($, pair, i) => {
                const before = $.let(pair.before);
                const after = $.let(pair.after);

                const patch = $.let(East.diff<EastType>(before, after));
                const inverted = $.let(East.invertPatch<EastType>(patch, tc.type));
                $(pinned(inverted, expected.get(i)));
                const roundtrip = $.let(East.applyPatch<EastType>(after, inverted));

                $(same(roundtrip, before));
            });
        });

        test(`${typeId}: compose round trip`, $ => {
            const trips = $.const(tc.triplets, tc.tripletsArrayType);
            const expected = $.const(tc.composeHex, ArrayType(StringType));

            $.for(trips, ($, trip, i) => {
                const v1 = $.let(trip.v1);
                const v2 = $.let(trip.v2);
                const v3 = $.let(trip.v3);

                const p1 = $.let(East.diff<EastType>(v1, v2));
                const p2 = $.let(East.diff<EastType>(v2, v3));
                const composed = $.let(East.composePatch<EastType>(p1, p2, tc.type));
                $(pinned(composed, expected.get(i)));
                const direct = $.let(East.applyPatch<EastType>(v1, composed));

                $(same(direct, v3));

                // Verify sequential application matches
                const step1 = $.let(East.applyPatch<EastType>(v1, p1));
                const step2 = $.let(East.applyPatch<EastType>(step1, p2));
                $(same(step2, v3));
            });
        });
    }
});
