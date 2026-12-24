/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { ArrayType, BooleanType, compareFor, DateTimeType, DictType, East, Expr, FloatType, FunctionType, IntegerType, none, NullType, OptionType, RecursiveType, SetType, some, SortedMap, StringType, StructType } from "../src/index.js";
import type { option } from "../src/index.js";
import { describeEast as describe, assertEast as assert } from "./platforms.spec.js";
import * as ex from "./dict.examples.js";

const { str } = East;

await describe("Dict", (test) => {
    assert.examples(test, {
        dictSize: ex.dictSize,
        dictHas: ex.dictHas,
        dictGenerate: ex.dictGenerate,
    });

    test("Dict ops", $ => {

        $(assert.equal(East.value(new Map(), DictType(IntegerType, StringType)).size(), 0n))
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).size(), 3n))

        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).has(0n), false))
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).has(1n), true))
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).has(2n), true))
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).has(3n), true))
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).has(4n), false))

        $(assert.equal(East.Dict.generate(6n, IntegerType, StringType, (_$, i) => i.add(1n), (_$, i) => East.print(i)), new Map([[1n, "0"], [2n, "1"], [3n, "2"], [4n, "3"], [5n, "4"], [6n, "5"]])));
        $(assert.throws(East.Dict.generate(6n, IntegerType, StringType, (_$, i) => i.remainder(2n), ($, i) => East.print(i))));
        $(assert.equal(
            East.Dict.generate(
                6n,
                IntegerType,
                StringType,
                (_$, i) => i.remainder(2n),
                (_$, i) => East.print(i),
                (_$, v1, v2, _key) => str`${v1},${v2}`
            ),
            new Map([[0n, "0,2,4"], [1n, "1,3,5"]])
        ));

    });

    assert.examples(test, {
        dictCollect: ex.dictCollect,
    });

    test("collect - the entries emitted, in key order, and the empty dict of none", $ => {
        $(assert.equal(East.Dict.collect(IntegerType, StringType, ($, emit) => {
            $(emit(3n, "c"));
            $(emit(1n, "a"));
            $(emit(2n, "b"));
        }), new Map([[1n, "a"], [2n, "b"], [3n, "c"]])));
        $(assert.equal(East.Dict.collect(IntegerType, StringType, () => {}), new Map()));
    });

    test("collect - a key emitted again is refused, or folded in the order emitted", $ => {
        $(assert.throws(East.Dict.collect(IntegerType, StringType, ($, emit) => {
            $(emit(1n, "a"));
            $(emit(1n, "b"));
        }), /^Duplicate key 1 in dict$/));
        // A value that grows is folded as the entries are sorted, and one that does not as it is emitted
        $(assert.equal(East.Dict.collect(IntegerType, StringType, ($, emit) => {
            $.for(East.Array.range(0n, 10n), ($, i) => { $(emit(i.remainder(2n), East.print(i))); });
        }, (_$, held, more, key) => str`${held}${more}`.concat(East.equal(key, 0n).ifElse(() => "", () => ""))), new Map([[0n, "02468"], [1n, "13579"]])));
        $(assert.equal(East.Dict.collect(IntegerType, IntegerType, ($, emit) => {
            $.for(East.Array.range(0n, 10n), ($, i) => { $(emit(i.remainder(2n), i)); });
        }, (_$, held, more) => held.add(more)), new Map([[0n, 20n], [1n, 25n]])));
    });

    test("collect - an entry is as it was when emitted, and the dict cannot be changed", $ => {
        const row = $.let([1n], ArrayType(IntegerType));
        const rows = $.let(East.Dict.collect(StringType, ArrayType(IntegerType), ($, emit) => {
            $(emit("before", row));
            $(row.pushLast(2n));
            $(emit("after", row));
        }));
        $(row.pushLast(3n));
        $(assert.equal(rows, new Map([["before", [1n]], ["after", [1n, 2n]]])));
        $(assert.throws(rows.insert("more", [4n]), /cannot mutate a frozen value/));
        $(assert.throws(rows.get("after").pushLast(4n), /cannot mutate a frozen value/));
        const copy = $.let(rows.copy());
        $(copy.insert("more", [4n]));
        $(assert.equal(copy.size(), 3n));
        $(assert.equal(rows.size(), 2n));
        // The empty one too
        $(assert.throws(East.Dict.collect(StringType, IntegerType, () => {}).insert("a", 1n), /cannot mutate a frozen value/));
    });

    test("collect - an emit that fails fails the dict, though the body catches it", $ => {
        const caught = $.let(0n);
        const refused = East.Dict.collect(IntegerType, IntegerType, ($, emit) => {
            $(emit(1n, 1n));
            $.for(East.Array.range(0n, 2n), $ => {
                $.try($ => { $(emit(1n, 2n)); }).catch($ => { $.assign(caught, caught.add(1n)); });
            });
        }, ($, held, more, key) => { $.error(str`${key}: ${held} and ${more}`); });
        $(assert.throws(refused, /^1: 1 and 2$/));
        $(assert.equal(caught, 2n));
    });

    test("collect - an emit kept past its dict is refused, and the body's own error is the dict's", $ => {
        const kept = $.let(East.function([StringType, IntegerType], NullType, () => null));
        $(assert.equal(East.Dict.collect(StringType, IntegerType, ($, emit) => {
            $(emit("a", 1n));
            $.assign(kept, emit);
        }), new Map([["a", 1n]])));
        $(assert.throws(kept("b", 2n), /^emit called after its Dict was made$/));
        $(assert.throws(East.Dict.collect(StringType, IntegerType, ($, emit) => {
            $(emit("a", 1n));
            $.error("no more");
        }), /^no more$/));
    });

    test("collect - an emit made by the function that folds its keys is refused", $ => {
        const kept = $.let([], ArrayType(FunctionType([StringType, IntegerType], NullType)));
        $(assert.throws(East.Dict.collect(StringType, IntegerType, ($, emit) => {
            $(kept.pushLast(emit));
            $(emit("a", 1n));
            $(emit("a", 2n));
        }, ($, held, more) => {
            $(kept.get(0n)("b", more));
            return held;
        }), /^emit called while its Dict folds a key$/));
        // Strings may grow, so theirs fold once the body has ended and the entries are sorted
        const keptText = $.let([], ArrayType(FunctionType([StringType, StringType], NullType)));
        $(assert.throws(East.Dict.collect(StringType, StringType, ($, emit) => {
            $(keptText.pushLast(emit));
            $(emit("a", "1"));
            $(emit("a", "2"));
        }, ($, held, more) => {
            $(keptText.get(0n)("b", more));
            return held;
        }), /^emit called after its Dict was made$/));
    });

    test("collect - one inside another", $ => {
        const sizes = $.let(new Map(), DictType(StringType, IntegerType));
        const outer = $.let(East.Dict.collect(StringType, IntegerType, ($, emit) => {
            const inner = $.let(East.Dict.collect(IntegerType, StringType, ($, more) => {
                $.for(East.Array.range(0n, 5n), ($, i) => {
                    $(more(i.remainder(3n), East.print(i)));
                    $(emit("seen", i));
                });
            }, (_$, held, next) => held.concat(next)));
            $(sizes.insert("inner", inner.size()));
            $.for(inner, ($, printed, key) => { $(emit(printed, key)); });
        }, (_$, held, more) => held.add(more)));
        $(assert.equal(outer, new Map([["03", 0n], ["14", 1n], ["2", 2n], ["seen", 10n]])));
        $(assert.equal(sizes, new Map([["inner", 3n]])));
    });

    test("collect - more entries than one run holds, their keys folded across runs", $ => {
        // 131,072 entries close a run: the last 8,928 are in another, and each of their keys is in both
        const entries = $.let(East.Dict.collect(IntegerType, StringType, ($, emit) => {
            $.for(East.Array.range(0n, 140_000n), ($, i) => { $(emit(i.multiply(37n).remainder(70_000n), East.print(i))); });
        }, (_$, held, more) => str`${held},${more}`));
        $(assert.equal(entries.size(), 70_000n));
        $(assert.equal(entries.get(0n), "0,70000"));
        $(assert.equal(entries.get(37n), "1,70001"));
        $(assert.equal(entries.get(69_963n), "69999,139999"));
        $(assert.equal(entries.minKey().unwrap(), 0n));
        $(assert.equal(entries.maxKey().unwrap(), 69_999n));
        const walked = $.let(0n);
        $.for(entries, ($, _printed, key) => {
            $.if(East.equal(key, walked), $ => { $.assign(walked, walked.add(1n)); });
        });
        $(assert.equal(walked, 70_000n));
    });

    assert.examples(test, {
        dictPrint: ex.dictPrint,
    });

    test("Printing", $ => {

        $(assert.equal(East.print(East.value(new Map<bigint, string>(), DictType(IntegerType, StringType))), "{:}"))
        $(assert.equal(East.print(East.value(new Map([[1n, "a"]]))), "{1:\"a\"}"))
        $(assert.equal(East.print(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]]))), "{1:\"a\",2:\"b\",3:\"c\"}"))
        $(assert.equal(East.print(East.value(new Map([[3n, "c"], [1n, "a"], [2n, "b"]]))), "{1:\"a\",2:\"b\",3:\"c\"}"))
        $(assert.equal(East.print(East.value(new Map([["x", 1n], ["y", 2n], ["z", 3n]]))), "{\"x\":1,\"y\":2,\"z\":3}"))

    });

    assert.examples(test, {
        dictParse: ex.dictParse,
    });

    test("Parsing", $ => {

        $(assert.equal(East.value("{:}").parse(DictType(IntegerType, StringType)), new Map<bigint, string>()))
        $(assert.equal(East.value("{1:\"a\"}").parse(DictType(IntegerType, StringType)), new Map([[1n, "a"]])))
        $(assert.equal(East.value("{1:\"a\",2:\"b\",3:\"c\"}").parse(DictType(IntegerType, StringType)), new Map([[1n, "a"], [2n, "b"], [3n, "c"]])))
        $(assert.equal(East.value("{3:\"c\",1:\"a\",2:\"b\"}").parse(DictType(IntegerType, StringType)), new Map([[1n, "a"], [2n, "b"], [3n, "c"]])))
        $(assert.equal(East.value("{\"x\":1,\"y\":2,\"z\":3}").parse(DictType(StringType, IntegerType)), new Map([["x", 1n], ["y", 2n], ["z", 3n]])))
        $(assert.throws(East.value("{1:\"a\",}").parse(DictType(IntegerType, StringType)), /Failed to parse/))
        $(assert.throws(East.value("{1:\"a\",,2:\"b\"}").parse(DictType(IntegerType, StringType)), /Failed to parse/))
        $(assert.throws(East.value("[1:\"a\",2:\"b\"]").parse(DictType(IntegerType, StringType)), /Failed to parse/))
        // $(expectError(Expr.from("{}").parse(DictType(IntegerType, StringType)))) // choosing to be permissive here
        $(assert.equal(East.value("{}").parse(DictType(IntegerType, StringType)), new Map<bigint, string>()))

    });

    test("Parsing printed keys", $ => {
        // Each key is printed just before its ':', so the key ends at the ':' and reads back as itself:
        // a null, a minus sign's number, a time of day, a case with no payload, one inside another

        const NullKeyed = DictType(NullType, IntegerType);
        const nulls = $.const(new SortedMap<null, bigint>([[null, 1n]], compareFor(NullType)), NullKeyed);
        $(assert.equal(East.print(nulls), "{null:1}"))
        $(assert.equal(East.print(nulls).parse(NullKeyed), nulls))

        const IntegerKeyed = DictType(IntegerType, IntegerType);
        const integers = $.const(new SortedMap<bigint, bigint>([[-5n, 1n], [5n, 2n]], compareFor(IntegerType)), IntegerKeyed);
        $(assert.equal(East.print(integers), "{-5:1,5:2}"))
        $(assert.equal(East.print(integers).parse(IntegerKeyed), integers))

        const FloatKeyed = DictType(FloatType, IntegerType);
        const floats = $.const(new SortedMap<number, bigint>([[-Infinity, 1n], [-1.5, 2n], [1.5, 3n], [NaN, 4n]], compareFor(FloatType)), FloatKeyed);
        $(assert.equal(East.print(floats), "{-Infinity:1,-1.5:2,1.5:3,NaN:4}"))
        $(assert.equal(East.print(floats).parse(FloatKeyed), floats))

        const DateTimeKeyed = DictType(DateTimeType, IntegerType);
        const times = $.const(new SortedMap<Date, bigint>([[new Date("1969-12-31T23:59:59.999Z"), 1n], [new Date("2024-01-01T00:00:00.000Z"), 2n]], compareFor(DateTimeType)), DateTimeKeyed);
        $(assert.equal(East.print(times), "{1969-12-31T23:59:59.999:1,2024-01-01T00:00:00.000:2}"))
        $(assert.equal(East.print(times).parse(DateTimeKeyed), times))

        const OptionKeyed = DictType(OptionType(IntegerType), IntegerType);
        const options = $.const(new SortedMap<option<bigint>, bigint>([[none, 1n], [some(-5n), 2n]], compareFor(OptionType(IntegerType))), OptionKeyed);
        $(assert.equal(East.print(options), "{.none:1,.some -5:2}"))
        $(assert.equal(East.print(options).parse(OptionKeyed), options))

        const NestedKeyed = DictType(OptionType(OptionType(NullType)), IntegerType);
        const nested = $.const(new SortedMap<option<option<null>>, bigint>([[none, 1n], [some(none), 2n], [some(some(null)), 3n]], compareFor(OptionType(OptionType(NullType)))), NestedKeyed);
        $(assert.equal(East.print(nested), "{.none:1,.some .none:2,.some .some:3}"))
        $(assert.equal(East.print(nested).parse(NestedKeyed), nested))

    });

    assert.examples(test, {
        dictInsert: ex.dictInsert,
    });

    test("Dict insert", $ => {

        const d = $.let(new Map([[1n, "a"], [2n, "b"]]), DictType(IntegerType, StringType))
        $(d.insert(3n, "c"))            // Insert new value
        $(assert.equal(d.size(), 3n))    // Dict should now have 3 elements
        $(assert.equal(d.has(3n), true)) // Confirm new value was added
        $(assert.equal(d.get(3n), "c"))  // Get new value

    });

    assert.examples(test, {
        dictDelete: ex.dictDelete,
        dictTryDelete: ex.dictTryDelete,
        dictPop: ex.dictPop,
    });

    test("Dict delete", $ => {

        const d = $.let(new Map([[1n, "a"], [2n, "b"], [3n, "c"]]), DictType(IntegerType, StringType))
        $(d.delete(2n)) // Delete existing value
        $(assert.equal(d.get(2n, () => "missing"), "missing"))
        $(assert.equal(d.size(), 2n))                    // Dict should now have 2 elements
        $(assert.equal(d.has(2n), false))                // Confirm value was deleted
        $(assert.equal(d.has(1n), true))                 // Confirm other values remain

        const d2 = $.let(new Map([[1n, "a"], [2n, "b"], [3n, "c"]]), DictType(IntegerType, StringType))
        $(assert.equal(d2.pop(2n), "b"))
        $(assert.throws(d2.pop(4n), /Dict does not contain key/))

        const d3 = $.let(new Map([[1n, "a"], [2n, "b"], [3n, "c"]]), DictType(IntegerType, StringType))
        $(assert.equal(d3.tryDelete(2n), true))          // Delete existing value
        $(assert.equal(d3.tryDelete(2n), false))         // Already gone: no error, nothing deleted
        $(assert.equal(d3.tryDelete(4n), false))         // Missing key: no error, nothing deleted
        $(assert.equal(d3, new Map([[1n, "a"], [3n, "c"]])))

    });

    test("Dict error messages include printed key", $ => {
        // Dict.get with missing integer key
        const d1 = $.let(new Map([[1n, "a"]]), DictType(IntegerType, StringType))
        $(assert.throws(d1.get(99n), /Dict does not contain key 99/))

        // Dict.insert with duplicate integer key
        const d2 = $.let(new Map([[1n, "a"]]), DictType(IntegerType, StringType))
        $(assert.throws(d2.insert(1n, "b"), /Dict already contains key 1/))

        // Dict.delete with missing integer key
        const d3 = $.let(new Map([[1n, "a"]]), DictType(IntegerType, StringType))
        $(assert.throws(d3.delete(42n), /Dict does not contain key 42/))

        // Dict.update with missing key
        const d4 = $.let(new Map([[1n, "a"]]), DictType(IntegerType, StringType))
        $(assert.throws(d4.update(5n, "x"), /Dict does not contain key 5/))

        // Dict.swap with missing key
        const d5 = $.let(new Map([[1n, "a"]]), DictType(IntegerType, StringType))
        $(assert.throws(d5.swap(7n, "x"), /Dict does not contain key 7/))

        // Dict.pop with missing key
        const d6 = $.let(new Map([[1n, "a"]]), DictType(IntegerType, StringType))
        $(assert.throws(d6.pop(10n), /Dict does not contain key 10/))

        // String keys
        const d7 = $.let(new Map([["x", 1n]]), DictType(StringType, IntegerType))
        $(assert.throws(d7.get("missing"), /Dict does not contain key "missing"/))
        $(assert.throws(d7.insert("x", 2n), /Dict already contains key "x"/))
    });

    assert.examples(test, {
        dictGet: ex.dictGet,
        dictGetDefault: ex.dictGetDefault,
    });

    test("Dict get", $ => {
        const d = $.let(new Map([[1n, "a"], [2n, "b"], [3n, "c"]]), DictType(IntegerType, StringType))
        $(assert.equal(d.get(1n, East.function([IntegerType], StringType, (_$, _key) => East.value("missing"))), "a"))                  // Get existing value
        $(assert.equal(d.get(2n, East.function([IntegerType], StringType, (_$, _key) => East.value("missing"))), "b"))                  // Get existing value
        $(assert.equal(d.get(3n, East.function([IntegerType], StringType, (_$, _key) => East.value("missing"))), "c"))                  // Get existing value

        // Test with custom missing handler
        $(assert.equal(d.get(4n, East.function([IntegerType], StringType, (_$, _key) => East.value("default"))), "default"))

    });

    assert.examples(test, {
        dictInsertOrUpdate: ex.dictInsertOrUpdate,
        dictInsertOrUpdateConflict: ex.dictInsertOrUpdateConflict,
    });

    test("Dict insertOrUpdate", $ => {

        const d = $.let(new Map([[1n, "a"], [2n, "b"]]), DictType(IntegerType, StringType))

        // Insert new key
        $(d.insertOrUpdate(3n, "c"))
        $(assert.equal(d.size(), 3n))
        $(assert.equal(d.has(3n), true))
        $(assert.equal(d.get(3n), "c"))

        // Update existing key (default: overwrite)
        $(d.insertOrUpdate(1n, "A"))
        $(assert.equal(d.size(), 3n))
        $(assert.equal(d.get(1n), "A"))

        // Other values unchanged
        $(assert.equal(d.get(2n), "b"))
        $(assert.equal(d.get(3n), "c"))

        // Custom conflict handler: concatenate existing and new
        $(d.insertOrUpdate(2n, "_updated", ($, existing, newVal) => existing.concat(newVal)))
        $(assert.equal(d.get(2n), "b_updated"))

        // Custom conflict handler on missing key: just inserts
        $(d.insertOrUpdate(4n, "d", ($, existing, newVal) => existing.concat(newVal)))
        $(assert.equal(d.get(4n), "d"))
        $(assert.equal(d.size(), 4n))

    });

    assert.examples(test, {
        dictUpdate: ex.dictUpdate,
        dictMerge: ex.dictMerge,
        dictSwap: ex.dictSwap,
    });

    test("Dict update", $ => {
        const d = $.let(new Map([[1n, "a"], [2n, "b"]]), DictType(IntegerType, StringType))

        $(d.update(1n, "a_updated"))          // Update existing value
        $(assert.equal(d.get(1n), "a_updated"))          // Confirm value was updated

        $(assert.throws(d.update(3n, "created")))        // Create new value
        $(assert.equal(d.get(3n, () => "missing"), "missing"))            // Confirm value was notcreated
        $(assert.equal(d.size(), 2n))                    // Dict should still have 2 elements

        $(d.merge(1n, "_and_merged", ($, existing, value) => existing.concat(value)))   // Merge into existing value
        $(assert.equal(d.get(1n), "a_updated_and_merged"))          // Confirm value was updated

        $(assert.throws(d.merge(3n, "new_value", ($, existing, value) => existing.concat(value)))) // Merge into missing value
        $(assert.equal(d.get(3n, () => "missing"), "missing"))            // Confirm value was not created
        $(assert.equal(d.size(), 2n))                    // Dict should still have 2 elements

        // Test with custom missing handler
        $(d.merge(3n, "_and_merged", ($, existing, value) => existing.concat(value), () => "default_created")) // Merge into missing value with handler
        $(assert.equal(d.get(3n), "default_created_and_merged"))            // Confirm value was created
        $(assert.equal(d.size(), 3n))                    // Dict should now have 3 elements

        const d2 = $.let(new Map([[1n, "a"], [2n, "b"], [3n, "c"]]), DictType(IntegerType, StringType))
        $(assert.equal(d2.swap(2n, "B"), "b"))
        $(assert.equal(d2.get(2n), "B"))
        $(assert.throws(d2.swap(4n, "D"), /Dict does not contain key/))
        $(assert.equal(d2.get(4n, () => "missing"), "missing"))
    });

    assert.examples(test, {
        dictUnionInPlace: ex.dictUnionInPlace,
        dictUnion: ex.dictUnion,
        dictMergeAll: ex.dictMergeAll,
    });

    test("Merge, union, etc", $ => {
        const d1 = $.let(new Map([[1n, "a"], [2n, "b"]]), DictType(IntegerType, StringType))
        const d2 = $.let(new Map([[2n, "B"], [3n, "C"]]), DictType(IntegerType, StringType))

        $(assert.throws(d1.unionInPlace(d2), /Key .* exists in both dictionaries/))

        const d1b = $.let(new Map([[1n, "a"], [2n, "b"]]), DictType(IntegerType, StringType))

        $(d1b.unionInPlace(d2, ($, v1, v2) => v1.concat("+").concat(v2)))
        $(assert.equal(d1b, new Map([[1n, "a"], [2n, "b+B"], [3n, "C"]])))

        // `union` is the PURE counterpart: same answer, both inputs untouched (#527)
        const u1 = $.let(new Map([[1n, "a"], [2n, "b"]]), DictType(IntegerType, StringType))
        const u2 = $.let(new Map([[2n, "B"], [3n, "C"]]), DictType(IntegerType, StringType))
        $(assert.equal(u1.union(u2, ($, v1, v2) => v1.concat("+").concat(v2)),
            new Map([[1n, "a"], [2n, "b+B"], [3n, "C"]])))
        $(assert.equal(u1, new Map([[1n, "a"], [2n, "b"]])))       // receiver unchanged
        $(assert.equal(u2, new Map([[2n, "B"], [3n, "C"]])))       // argument unchanged
        // and, like unionInPlace, an overlapping key without a handler errors
        $(assert.throws(u1.union(u2), /Key .* exists in both dictionaries/))
        // disjoint dicts need no handler at all
        const u3 = $.let(new Map([[9n, "z"]]), DictType(IntegerType, StringType))
        $(assert.equal(u1.union(u3), new Map([[1n, "a"], [2n, "b"], [9n, "z"]])))

        const d3 = $.let(new Map([[1n, "a"], [2n, "b"]]), DictType(IntegerType, StringType))
        const d4 = $.let(new Map([[2n, "B"], [3n, "C"]]), DictType(IntegerType, StringType))

        $(assert.throws(d3.mergeAll(d4, ($, v1, v2) => v1.concat("+").concat(v2)), /Key .* not found in dictionary/))
        $(assert.equal(d3, new Map([[1n, "a"], [2n, "b+B"]]))); // note that it won't realize the problem until it's edited key 2
        $(d3.mergeAll(d4, ($, v1, v2) => v1.concat("+").concat(v2), () => "default"))
        $(assert.equal(d3, new Map([[1n, "a"], [2n, "b+B+B"], [3n, "default+C"]])));
    });

    assert.examples(test, {
        dictEquals: ex.dictEquals,
        dictNotEquals: ex.dictNotEquals,
    });

    test("Comparisons", $ => {
        $(assert.equal(East.value(new Map<bigint, string>(), DictType(IntegerType, StringType)), new Map<bigint, string>()))
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])), new Map([[3n, "c"], [1n, "a"], [2n, "b"]])))
        $(assert.notEqual(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])), new Map([[1n, "a"], [2n, "b"], [4n, "d"]])))
        $(assert.notEqual(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])), new Map([[1n, "a"], [2n, "b"]])))

        $(assert.less(East.value(new Map<bigint, string>(), DictType(IntegerType, StringType)), new Map([[1n, "a"]])))
        $(assert.less(East.value(new Map([[1n, "a"], [2n, "b"]])), new Map([[1n, "a"], [2n, "b"], [3n, "c"]])))
        $(assert.less(East.value(new Map([[1n, "a"], [2n, "b"]])), new Map([[1n, "a"], [3n, "c"]])))
        $(assert.less(East.value(new Map([[1n, "a"], [2n, "b"]])), new Map([[2n, "b"], [3n, "c"]])))

        $(assert.lessEqual(East.value(new Map<bigint, string>(), DictType(IntegerType, StringType)), new Map<bigint, string>()))
        $(assert.lessEqual(East.value(new Map([[1n, "a"], [2n, "b"]])), new Map([[1n, "a"], [2n, "b"]])))
        $(assert.lessEqual(East.value(new Map([[1n, "a"], [2n, "b"]])), new Map([[1n, "a"], [2n, "b"], [3n, "c"]])))
        $(assert.lessEqual(East.value(new Map([[1n, "a"], [2n, "b"]])), new Map([[1n, "a"], [3n, "c"]])))

        $(assert.greater(East.value(new Map([[1n, "a"]])), new Map<bigint, string>()))
        $(assert.greater(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])), new Map([[1n, "a"], [2n, "b"]])))
        $(assert.greater(East.value(new Map([[1n, "a"], [3n, "c"]])), new Map([[1n, "a"], [2n, "b"]])))
        $(assert.greater(East.value(new Map([[2n, "b"], [3n, "c"]])), new Map([[1n, "a"], [2n, "b"]])))

        $(assert.greaterEqual(East.value(new Map<bigint, string>(), DictType(IntegerType, StringType)), new Map<bigint, string>()))
        $(assert.greaterEqual(East.value(new Map([[1n, "a"], [2n, "b"]])), new Map([[1n, "a"], [2n, "b"]])))
        $(assert.greaterEqual(East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])), new Map([[1n, "a"], [2n, "b"]])))
        $(assert.greaterEqual(East.value(new Map([[1n, "a"], [3n, "c"]])), new Map([[1n, "a"], [2n, "b"]])))

        // Instance method tests
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"]])).equals(new Map([[1n, "a"], [2n, "b"]])), true))
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"]])).equals(new Map([[1n, "a"]])), false))
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"]])).notEquals(new Map([[1n, "a"]])), true))
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"]])).notEquals(new Map([[1n, "a"], [2n, "b"]])), false))
    });

    assert.examples(test, {
        dictKeys: ex.dictKeys,
        dictGetKeys: ex.dictGetKeys,
        dictForEach: ex.dictForEach,
        dictCopy: ex.dictCopy,
        dictMap: ex.dictMap,
        dictFilter: ex.dictFilter,
        dictFilterMap: ex.dictFilterMap,
        dictFilterMapRetype: ex.dictFilterMapRetype,
        dictReduce: ex.dictReduce,
        dictScan: ex.dictScan,
        dictSum: ex.dictSum,
        dictEvery: ex.dictEvery,
        dictSome: ex.dictSome,
    });

    test("Dict keys/copy/filter/map/reduce/etc", $ => {
        // keys
        $(assert.equal(
            East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).keys(),
            new Set([1n, 2n, 3n])
        ))

        // getKeys
        $(assert.equal(
            East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).getKeys(new Set([2n, 3n])),
            new Map([[2n, "b"], [3n, "c"]])
        ))

        // forEach
        {
            const d1 = $.let(new Map([[1n, "a"], [2n, "b"], [3n, "c"]]), DictType(IntegerType, StringType))
            const result = $.let("")
            $(d1.forEach(($, value, key) => $.assign(result, str`${result}${key}:${value};`)))
            $(assert.equal(result, "1:a;2:b;3:c;"))
        }

        // copy
        const d1 = $.let(new Map([[1n, "a"], [2n, "b"], [3n, "c"]]), DictType(IntegerType, StringType))
        const d1_copy = $.let(d1.copy())
        $(assert.equal(d1, d1_copy))
        $(d1.insert(4n, "d"))
        $(assert.notEqual(d1, d1_copy))

        // map
        $(assert.equal(
            East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).map(($, value, key) => str`${key}:${value}`),
            new Map([[1n, "1:a"], [2n, "2:b"], [3n, "3:c"]])
        ))

        // filter
        $(assert.equal(
            East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).filter((_$, _value, key) => East.equal(key.remainder(2n), 1n)),
            new Map([[1n, "a"], [3n, "c"]])
        ))

        // filterMap
        $(assert.equal(
            East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"], [4n, "d"]])).filterMap(($, value, key) => East.equal(key.remainder(2n), 1n).ifElse(_$ => some(str`${key}:${value}`), _$ => none)),
            new Map([[1n, "1:a"], [3n, "3:c"]])
        ))

        // filterMap to another value type: a Dict of what the function keeps
        $(assert.equal(
            East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n], ["d", 4n]])).filterMap((_$, value) => East.equal(value.remainder(2n), 0n).ifElse(_$ => some(value.toFloat()), _$ => none)),
            new Map([["b", 2.0], ["d", 4.0]])
        ))

        // reduce
        $(assert.equal(
            East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).reduce((_$, previous, value, key) => previous.concat(str`${key}:${value};`), ""),
            "1:a;2:b;3:c;"
        ))

        // scan: running accumulators in key order, seed not emitted
        $(assert.equal(East.value(new Map(), DictType(IntegerType, IntegerType)).scan((_$, acc, v, _k) => acc.add(v), 10n), []))
        $(assert.equal(
            East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n]])).scan((_$, acc, v, _k) => acc.add(v), 0n),
            [1n, 3n, 6n]
        ))
        // last scanned value equals reduce over the same seed; steps see (acc, value, key)
        $(assert.equal(
            East.value(new Map([[1n, "a"], [2n, "b"], [3n, "c"]])).scan((_$, acc, value, key) => acc.concat(str`${key}:${value};`), ""),
            ["1:a;", "1:a;2:b;", "1:a;2:b;3:c;"]
        ))

        // common reductions
        $(assert.equal(East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n]])).sum(), 6n))
        $(assert.equal(East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n]])).sum(($, x) => x.add(1n)), 9n))
        $(assert.equal(East.value(new Map([["a", 1.0], ["b", 2.0], ["c", 3.0]])).sum(), 6.0))
        $(assert.equal(East.value(new Map([["a", 1.0], ["b", 2.0], ["c", 3.0]])).sum(($, x) => x.add(1.0)), 9.0))
        $(assert.equal(East.value(new Map(), DictType(StringType, BooleanType)).every(), true))
        $(assert.equal(East.value(new Map([["a", true]])).every(), true))
        $(assert.equal(East.value(new Map([["a", true], ["b", false]])).every(), false))
        $(assert.equal(East.value(new Map(), DictType(StringType, BooleanType)).some(), false))
        $(assert.equal(East.value(new Map([["a", true]])).some(), true))
        $(assert.equal(East.value(new Map([["a", true], ["b", false]])).some(), true))
    });

    test("Dict forEach - iteration guard", $ => {
        const d = $.let(new Map([[1n, "a"], [2n, "b"]]), DictType(IntegerType, StringType));
        $(assert.throws(d.forEach((_$, _value, _key) => d.insert(3n, "c")), /Cannot modify Dict during iteration/));
    });

    test("Dict for loop - iteration guard", $ => {
        const d = $.let(new Map([[1n, "a"], [2n, "b"]]), DictType(IntegerType, StringType));
        $(assert.throws(Expr.block($ => {
            $.for(d, (_$, _key, _value) => d.insert(3n, "c"));
            return null;
        }), /Cannot modify Dict during iteration/));
    });

    assert.examples(test, {
        dictToArray: ex.dictToArray,
        dictToSet: ex.dictToSet,
        dictToDict: ex.dictToDict,
    });

    test("Dict toArray/toDict/toSet", $ => {
        const d1 = $.let(new Map([[1n, "a"], [2n, "b"], [3n, "c"]]), DictType(IntegerType, StringType))

        // toArray
        $(assert.equal(d1.toArray(), ["a", "b", "c"]))
        $(assert.equal(d1.toArray((_$, _x, k) => k.add(1n)), [2n, 3n, 4n]))

        // toSet
        $(assert.equal(d1.toSet((_$, _x, k) => k.add(1n)), new Set([2n, 3n, 4n])))
        $(assert.equal(d1.toSet((_$, _x, _k) => 1n), new Set([1n]))) // mapping function not unique

        // toDict
        $(assert.equal(d1.toDict((_$, x, _k) => x, (_$, _x, k) => k.add(10n)), new Map([["a", 11n], ["b", 12n], ["c", 13n]])))
        $(assert.equal(d1.toDict((_$, _x, k) => East.print(k)), new Map([["1", "a"], ["2", "b"], ["3", "c"]])))
        $(assert.throws(d1.toDict((_$, _x, _k) => 1n))) // key function not unique
        $(assert.equal(d1.toDict((_$, _x, _k) => 1n, (_$, _x, k) => k, (_$, acc, v) => acc.add(v)), new Map([[1n, 6n]]))) // key function not unique, but conflict handler provided
    });

    assert.examples(test, {
        dictFlattenToArray: ex.dictFlattenToArray,
    });

    test("flattenToArray", $ => {
        const a1 = East.value(new Map(), DictType(StringType, IntegerType));
        $(assert.equal(a1.flattenToArray(($, x) => [x, x.add(10n)]), []))

        const a2 = East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n]]), DictType(StringType, IntegerType));
        $(assert.equal(a2.flattenToArray((_$, x) => [x, x.add(10n)]), [1n, 11n, 2n, 12n, 3n, 13n]))
        $(assert.equal(a2.flattenToArray((_$, x) => [x]), [1n, 2n, 3n]))
        $(assert.equal(a2.flattenToArray((_$, _x) => []), []))

        const a3 = East.value(new Map([["a", [1n, 2n, 3n]]]), DictType(StringType, ArrayType(IntegerType)));
        $(assert.equal(a3.flattenToArray(), [1n, 2n, 3n]))

        const a4 = East.value(new Map([["a", [1n, 2n]], ["b", [3n]]]), DictType(StringType, ArrayType(IntegerType)));
        $(assert.equal(a4.flattenToArray(), [1n, 2n, 3n]))

        const a5 = East.value(new Map([["a", [1n, 2n]], ["b", [3n]], ["c", []]]), DictType(StringType, ArrayType(IntegerType)));
        $(assert.equal(a5.flattenToArray(), [1n, 2n, 3n]))
    });

    assert.examples(test, {
        dictFlattenToSet: ex.dictFlattenToSet,
    });

    test("flattenToSet", $ => {
        const a1 = East.value(new Map(), DictType(StringType, IntegerType));
        $(assert.equal(a1.flattenToSet(($, x) => new Set([x, x.add(10n)])), new Set()))

        const a2 = East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n]]), DictType(StringType, IntegerType));
        $(assert.equal(a2.flattenToSet((_$, x) => new Set([x, x.add(10n)])), new Set([1n, 2n, 3n, 11n, 12n, 13n])))
        $(assert.equal(a2.flattenToSet((_$, x) => new Set([x])), new Set([1n, 2n, 3n])))
        $(assert.equal(a2.flattenToSet((_$, _x) => new Set()), new Set()))

        const a3 = East.value(new Map([["a", new Set([1n, 2n, 3n])]]), DictType(StringType, SetType(IntegerType)));
        $(assert.equal(a3.flattenToSet(), new Set([1n, 2n, 3n])))

        const a4 = East.value(new Map([["a", new Set([1n, 2n])], ["b", new Set([3n])]]), DictType(StringType, SetType(IntegerType)));
        $(assert.equal(a4.flattenToSet(), new Set([1n, 2n, 3n])))

        const a5 = East.value(new Map([["a", new Set([1n, 2n])], ["b", new Set([3n])], ["c", new Set<bigint>()]]), DictType(StringType, SetType(IntegerType)));
        $(assert.equal(a5.flattenToSet(), new Set([1n, 2n, 3n])))

        const a6 = East.value(new Map([["a", new Set([1n, 2n])], ["b", new Set([2n, 3n])]]), DictType(StringType, SetType(IntegerType)));
        $(assert.equal(a6.flattenToSet(), new Set([1n, 2n, 3n])))
    });

    assert.examples(test, {
        dictFlattenToDict: ex.dictFlattenToDict,
    });

    test("flattenToDict", $ => {
        const a1 = East.value(new Map(), DictType(StringType, IntegerType));
        $(assert.equal(a1.flattenToDict((_$, x) => new Map([[East.print(x), x], [East.print(x.add(10n)), x.add(10n)]])), new Map()))

        const a2 = East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n]]), DictType(StringType, IntegerType));
        $(assert.equal(a2.flattenToDict((_$, x) => new Map([[East.print(x), x], [East.print(x.add(10n)), x.add(10n)]])), new Map([["1", 1n], ["2", 2n], ["3", 3n], ["11", 11n], ["12", 12n], ["13", 13n]])))
        $(assert.equal(a2.flattenToDict((_$, x) => new Map([[East.print(x), x]])), new Map([["1", 1n], ["2", 2n], ["3", 3n]])))
        $(assert.equal(a2.flattenToDict((_$, _x) => new Map()), new Map()))

        const a3 = East.value(new Map([["a", new Map([["1", 1n], ["2", 2n], ["3", 3n]])]]), DictType(StringType, DictType(StringType, IntegerType)));
        $(assert.equal(a3.flattenToDict(), new Map([["1", 1n], ["2", 2n], ["3", 3n]])))

        const a4 = East.value(new Map([["a", new Map([["1", 1n], ["2", 2n]])], ["b", new Map([["3", 3n]])]]), DictType(StringType, DictType(StringType, IntegerType)));
        $(assert.equal(a4.flattenToDict(), new Map([["1", 1n], ["2", 2n], ["3", 3n]])))

        const a5 = East.value(new Map([["a", new Map([["1", 1n], ["2", 2n]])], ["b", new Map([["3", 3n]])], ["c", new Map<string, bigint>()]]), DictType(StringType, DictType(StringType, IntegerType)));
        $(assert.equal(a5.flattenToDict(), new Map([["1", 1n], ["2", 2n], ["3", 3n]])))

        const a6 = East.value(new Map([["a", new Map([["1", 1n], ["2", 2n]])], ["b", new Map([["2", 20n], ["3", 3n]])]]), DictType(StringType, DictType(StringType, IntegerType)));
        $(assert.throws(a6.flattenToDict(), /Cannot insert duplicate key/))

        const a7 = East.value(new Map([["a", new Map([["1", 1n], ["2", 2n]])], ["b", new Map([["2", 20n], ["3", 3n]])]]), DictType(StringType, DictType(StringType, IntegerType)));
        $(assert.equal(a7.flattenToDict((_$, x) => x, (_$, x1, x2) => x1.add(x2)), new Map([["1", 1n], ["2", 22n], ["3", 3n]])))
    });

    assert.examples(test, {
        dictGroupSize: ex.dictGroupSize,
    });

    test("groupSize", $ => {
        const d1 = East.value(new Map(), DictType(StringType, IntegerType));
        const d2 = East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n], ["d", 1n], ["e", 2n]]), DictType(StringType, IntegerType));

        // Empty dictionary
        $(assert.equal(d1.groupSize(), new Map()))
        $(assert.equal(d1.groupSize((_$, v) => v.remainder(2n)), new Map()))

        // Group by identity - count occurrences of each value
        $(assert.equal(d2.groupSize(), new Map([[1n, 2n], [2n, 2n], [3n, 1n]])))

        // Group by even/odd
        $(assert.equal(d2.groupSize((_$, v) => v.remainder(2n)), new Map([[0n, 2n], [1n, 3n]])))

        // Group by key instead of value
        const d3 = East.value(new Map([["apple", 1n], ["apricot", 2n], ["banana", 3n], ["berry", 4n], ["cherry", 5n]]), DictType(StringType, IntegerType));
        $(assert.equal(d3.groupSize((_$, _v, k) => k.substring(0n, 1n)), new Map([["a", 2n], ["b", 2n], ["c", 1n]])))
    })

    assert.examples(test, {
        dictGroupEvery: ex.dictGroupEvery,
    });

    test("groupEvery", $ => {
        const d1 = East.value(new Map(), DictType(StringType, IntegerType));
        const d2 = East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n], ["d", 4n], ["e", 5n], ["f", 6n]]), DictType(StringType, IntegerType));

        // Empty dictionary
        $(assert.equal(d1.groupEvery((_$, v) => v.remainder(2n), (_$, v) => East.greater(v, East.value(0n))), new Map()))

        // Group by even/odd, check all are positive
        $(assert.equal(
            d2.groupEvery((_$, v) => v.remainder(2n), (_$, v) => East.greater(v, East.value(0n))),
            new Map([[0n, true], [1n, true]])
        ))

        // Group by even/odd, check all are > 3
        $(assert.equal(
            d2.groupEvery((_$, v) => v.remainder(2n), (_$, v) => East.greater(v, East.value(3n))),
            new Map([[0n, false], [1n, false]])
        ))

        // Check with all groups passing
        const d3 = East.value(new Map([["a", 5n], ["b", 7n], ["c", 9n], ["d", 4n], ["e", 6n], ["f", 8n]]), DictType(StringType, IntegerType));
        $(assert.equal(
            d3.groupEvery((_$, v) => v.remainder(2n), (_$, v) => East.greater(v, East.value(3n))),
            new Map([[0n, true], [1n, true]])
        ))
    })

    assert.examples(test, {
        dictGroupSome: ex.dictGroupSome,
    });

    test("groupSome", $ => {
        const d1 = East.value(new Map(), DictType(StringType, IntegerType));
        const d2 = East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n], ["d", 4n], ["e", 5n], ["f", 6n]]), DictType(StringType, IntegerType));

        // Empty dictionary
        $(assert.equal(d1.groupSome((_$, v) => v.remainder(2n), (_$, v) => East.greater(v, East.value(4n))), new Map()))

        // Group by even/odd, check if any are > 4
        $(assert.equal(
            d2.groupSome((_$, v) => v.remainder(2n), (_$, v) => East.greater(v, East.value(4n))),
            new Map([[0n, true], [1n, true]])
        ))

        // Group by even/odd, check if any are > 10
        $(assert.equal(
            d2.groupSome((_$, v) => v.remainder(2n), (_$, v) => East.greater(v, East.value(10n))),
            new Map([[0n, false], [1n, false]])
        ))

        // Check with some groups having matches
        const d3 = East.value(new Map([["a", 1n], ["b", 3n], ["c", 5n], ["d", 2n], ["e", 4n], ["f", 10n]]), DictType(StringType, IntegerType));
        $(assert.equal(
            d3.groupSome((_$, v) => v.remainder(2n), (_$, v) => East.greater(v, East.value(8n))),
            new Map([[0n, true], [1n, false]])
        ))
    })

    assert.examples(test, {
        dictGroupSum: ex.dictGroupSum,
    });

    test("groupSum", $ => {
        const d1 = East.value(new Map(), DictType(StringType, IntegerType));
        const d2 = East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n], ["d", 4n], ["e", 5n], ["f", 6n]]), DictType(StringType, IntegerType));

        // Empty dictionary
        $(assert.equal(d1.groupSum((_$, v) => v.remainder(2n)), new Map()))

        // Group by even/odd, sum values
        $(assert.equal(
            d2.groupSum((_$, v) => v.remainder(2n)),
            new Map([[0n, 12n], [1n, 9n]])
        ))

        // Group by even/odd, sum with projection
        $(assert.equal(
            d2.groupSum((_$, v) => v.remainder(2n), (_$, v) => v.multiply(2n)),
            new Map([[0n, 24n], [1n, 18n]])
        ))

        // Test with floats
        const d3 = East.value(new Map([["a", 1.0], ["b", 2.0], ["c", 3.0], ["d", 4.0]]));
        $(assert.equal(
            d3.groupSum((_$, v) => East.lessEqual(v, East.value(2.0)).ifElse(() => 0n, () => 1n)),
            new Map([[0n, 3.0], [1n, 7.0]])
        ))
    })

    assert.examples(test, {
        dictGroupMean: ex.dictGroupMean,
    });

    test("groupMean", $ => {
        const d1 = East.value(new Map(), DictType(StringType, IntegerType));
        const d2 = East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n], ["d", 4n], ["e", 5n], ["f", 6n]]), DictType(StringType, IntegerType));

        // Empty dictionary
        $(assert.equal(d1.groupMean((_$, v) => v.remainder(2n)), new Map()))

        // Group by even/odd, compute mean
        $(assert.equal(
            d2.groupMean((_$, v) => v.remainder(2n)),
            new Map([[0n, 4.0], [1n, 3.0]])
        ))

        // Group by even/odd, mean with projection
        $(assert.equal(
            d2.groupMean((_$, v) => v.remainder(2n), (_$, v) => v.multiply(2n)),
            new Map([[0n, 8.0], [1n, 6.0]])
        ))
    })

    assert.examples(test, {
        dictGroupReduce: ex.dictGroupReduce,
        dictGroupToArrays: ex.dictGroupToArrays,
        dictGroupToSets: ex.dictGroupToSets,
        dictGroupToDicts: ex.dictGroupToDicts,
    });

    test("groupTo* collect into arrays, sets and nested dicts", $ => {
        // These three had no spec coverage at all, which is why the `any`
        // typings in #521 went unnoticed — the callbacks below are written
        // WITHOUT annotations on purpose, so the file would fail to compile
        // under the project's noImplicitAny if the overloads regressed.
        const d = $.let(new Map([["a", 1n], ["ab", 2n], ["b", 3n]]), DictType(StringType, IntegerType))

        $(assert.equal(d.groupToArrays((_$, _v, k) => k.length(), (_$, v, _k) => v),
            new Map([[1n, [1n, 3n]], [2n, [2n]]])))
        // without a valueFn the dict's own values are collected
        $(assert.equal(d.groupToArrays((_$, _v, k) => k.length()),
            new Map([[1n, [1n, 3n]], [2n, [2n]]])))

        const dupes = $.let(new Map([["a", 1n], ["ab", 2n], ["b", 1n]]), DictType(StringType, IntegerType))
        $(assert.equal(dupes.groupToSets((_$, _v, k) => k.length(), (_$, v, _k) => v),
            new Map([[1n, new Set([1n])], [2n, new Set([2n])]])))

        $(assert.equal(d.groupToDicts((_$, _v, k) => k.length(), (_$, _v, k) => k, (_$, v, _k) => v),
            new Map([
                [1n, new Map([["a", 1n], ["b", 3n]])],
                [2n, new Map([["ab", 2n]])],
            ])))

        // A colliding INNER key takes a different branch of the implementation
        // (tryGet + match, rather than a plain insert), so it needs its own
        // coverage in both shapes: without a combineFn it must error...
        const collide = $.let(new Map([["a", 1n], ["b", 2n], ["c", 3n]]), DictType(StringType, IntegerType))
        $(assert.throws(
            collide.groupToDicts((_$, _v, k) => k.length(), (_$, _v, _k) => "same", (_$, v, _k) => v),
            /Dict already contains key/))
        // ...and with one, the collisions resolve
        $(assert.equal(
            collide.groupToDicts((_$, _v, k) => k.length(), (_$, _v, _k) => "same",
                (_$, v, _k) => v, (_$, a, b) => a.add(b)),
            new Map([[1n, new Map([["same", 6n]])]])))

        // an empty dict groups to an empty dict
        const empty = $.let(new Map<string, bigint>(), DictType(StringType, IntegerType))
        $(assert.equal(empty.groupToArrays((_$, _v, k) => k.length()), new Map()))
    });

    test("groupReduce", $ => {
        const d1 = East.value(new Map(), DictType(StringType, IntegerType));
        const d2 = East.value(new Map([["a", 1n], ["b", 2n], ["c", 3n]]), DictType(StringType, IntegerType));

        // Empty dictionary
        $(assert.equal(d1.groupReduce((_$, v, _k) => v.remainder(2n), (_$, _k2) => 10n, (_$, a, b, _k) => a.add(b)), new Map()))

        // Basic grouping by even/odd with custom init
        $(assert.equal(d2.groupReduce((_$, v, _k) => v.remainder(2n), (_$, _k2) => 10n, (_$, a, b, _k) => a.add(b)), new Map([[0n, 12n], [1n, 14n]])))
        // even: init=10, then 10+2=12
        // odd:  init=10, then 10+1+3=14

        // Single element per group - verifies initFn is called and element is added
        const d3 = East.value(new Map([["a", 1n], ["b", 2n]]), DictType(StringType, IntegerType));
        $(assert.equal(
            d3.groupReduce((_$, v) => v, (_$, k) => k.multiply(10n), (_$, a, b) => a.add(b)),
            new Map([[1n, 11n], [2n, 22n]])
        ))
        // key 1: init=1*10=10, then 10+1=11
        // key 2: init=2*10=20, then 20+2=22

        // Verify initFn receives correct key and is used
        const d4 = East.value(new Map([["a", 1n], ["b", 1n], ["c", 2n], ["d", 2n], ["e", 2n]]), DictType(StringType, IntegerType));
        $(assert.equal(
            d4.groupReduce((_$, v) => v, (_$, k) => k.multiply(100n), (_$, a, b) => a.add(b)),
            new Map([[1n, 102n], [2n, 206n]])
        ))
        // key 1: init=100, then 100+1+1=102
        // key 2: init=200, then 200+2+2+2=206

        // String keys with concatenation
        const d5 = East.value(new Map([["apple", 5n], ["apricot", 7n], ["banana", 3n], ["berry", 8n]]), DictType(StringType, IntegerType));
        $(assert.equal(
            d5.groupReduce(
                (_$, _v, k) => k.substring(0n, 1n),
                (_$, letter) => Expr.str`[${letter}]: `,
                (_$, acc, v, k) => Expr.str`${acc}${k}=${Expr.print(v)}, `
            ),
            new Map([["a", "[a]: apple=5, apricot=7, "], ["b", "[b]: banana=3, berry=8, "]])
        ))
    })

    assert.examples(test, {
        dictToTree: ex.dictToTree,
    });

    const DictTreeNodeType = RecursiveType(self => StructType({ id: StringType, children: ArrayType(self) }));

    test("toTree - callbacks take (value, key); roots and children in key order, build children first", $ => {
        // Each value is its parent's key, of the key's own type: swapping (value, key) would build a different tree
        const parents = $.const(new Map([["c", "b"], ["a", ""], ["d", "a"], ["b", "a"]]), DictType(StringType, StringType));
        const calls = $.let([], ArrayType(StringType));
        const tree = $.let(parents.toTree(
            DictTreeNodeType,
            ($, parent, id) => { $(calls.pushLast(Expr.str`parent ${id}`)); return East.equal(parent, "").ifElse(() => none, () => some(parent)); },
            ($, _parent, id, children) => { $(calls.pushLast(Expr.str`build ${id}`)); return { id, children }; },
        ));
        $(assert.equal(tree, [
            {
                id: "a", children: [
                    { id: "b", children: [{ id: "c", children: [] }] },
                    { id: "d", children: [] },
                ],
            },
        ]));
        $(assert.equal(calls, ["parent a", "parent b", "parent c", "parent d", "build c", "build b", "build d", "build a"]));
    });

    test("toTree - an orphan becomes a root, and an empty dict builds none", $ => {
        const parents = $.const(new Map<bigint, option<bigint>>([[1n, some(0n)], [2n, some(1n)], [3n, none]]), DictType(IntegerType, OptionType(IntegerType)));
        $(assert.equal(parents.toTree(IntegerType, (_$, parent) => parent, (_$, _parent, _id, children) => children.sum().add(1n)), [2n, 1n]));

        const empty = $.const(new Map(), DictType(IntegerType, OptionType(IntegerType)));
        $(assert.equal(empty.toTree(IntegerType, (_$, parent) => parent, (_$, _parent, _id, children) => children.sum().add(1n)), []));
    });

    test("toTree - a cycle is refused, naming the first key on it", $ => {
        // x -> y -> x, with w below the cycle: w sorts first, but the message names x, the first key ON the cycle
        const parents = $.const(new Map([["w", "x"], ["x", "y"], ["y", "x"]]), DictType(StringType, StringType));
        $(assert.throws(parents.toTree(IntegerType, (_$, parent) => some(parent), (_$, _parent, _id, children) => children.sum().add(1n)), /^toTree: cycle through key "x"$/));
    });

    assert.examples(test, {
        dictFlattenTree: ex.dictFlattenTree,
        dictFlattenTreeRollup: ex.dictFlattenTreeRollup,
    });

    const DictPartType = RecursiveType(self => StructType({ name: StringType, parts: DictType(StringType, self) }));

    /** b holds y and x, which holds z; a holds none — each written out of key order. */
    const outOfOrder = () => new Map([
        ["b", {
            name: "B", parts: new Map([
                ["y", { name: "BY", parts: new Map() }],
                ["x", { name: "BX", parts: new Map([["z", { name: "BXZ", parts: new Map() }]]) }],
            ]),
        }],
        ["a", { name: "A", parts: new Map() }],
    ]);

    test("flattenTree - every node once, under its path of keys, depth first with siblings in key order", $ => {
        const parts = $.const(outOfOrder(), DictType(StringType, DictPartType));
        const nodes = $.let(parts.flattenTree((_$, part) => part.unwrap().parts));
        $(assert.equal(nodes.map((_$, entry) => Expr.str`${entry.path.stringJoin("/")}=${entry.node.unwrap().name}`), ["a=A", "b=B", "b/x=BX", "b/x/z=BXZ", "b/y=BY"]));
    });

    test("flattenTree - children runs once per node, each before its descendants, siblings in key order", $ => {
        const parts = $.const(outOfOrder(), DictType(StringType, DictPartType));
        const calls = $.let([], ArrayType(StringType));
        $(parts.flattenTree(($, part, key) => { $(calls.pushLast(key)); return part.unwrap().parts; }));
        $(assert.equal(calls, ["a", "b", "x", "z", "y"]));
    });

    test("flattenTree - an empty dict has no nodes, and leaves only their own", $ => {
        const empty = $.const(new Map(), DictType(StringType, DictPartType));
        $(assert.equal(empty.flattenTree((_$, part) => part.unwrap().parts).size(), 0n));
        const leaves = $.const(new Map([["a", { name: "A", parts: new Map() }], ["b", { name: "B", parts: new Map() }]]), DictType(StringType, DictPartType));
        $(assert.equal(leaves.flattenTree((_$, part) => part.unwrap().parts).map((_$, entry) => ({ path: entry.path, name: entry.node.unwrap().name })), [{ path: ["a"], name: "A" }, { path: ["b"], name: "B" }]));
    });

    test("flattenTree - a node's children may be computed rather than held: a countdown unfolds", $ => {
        const roots = $.const(new Map([["a", 2n], ["b", 0n]]), DictType(StringType, IntegerType));
        $(assert.equal(roots.flattenTree(($, n, key) => {
            const children = $.let(new Map(), DictType(StringType, IntegerType));
            $.if(East.greater(n, 0n), $ => { $(children.insert(Expr.str`${key}'`, n.subtract(1n))); });
            return children;
        }), [{ path: ["a"], node: 2n }, { path: ["a", "a'"], node: 1n }, { path: ["a", "a'", "a''"], node: 0n }, { path: ["b"], node: 0n }]));
    });

    test("flattenTree - children as an East function", $ => {
        const children = $.const(East.function([DictPartType, StringType], DictType(StringType, DictPartType), (_$, part) => part.unwrap().parts));
        const parts = $.const(outOfOrder(), DictType(StringType, DictPartType));
        $(assert.equal(parts.flattenTree(children).size(), 5n));
    });

    test("Equality method aliases", $ => {
        // Test short aliases (eq, ne)
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"]])).eq(new Map([[1n, "a"], [2n, "b"]])), true));
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"]])).eq(new Map([[1n, "a"]])), false));
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"]])).ne(new Map([[1n, "a"]])), true));
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"]])).ne(new Map([[1n, "a"], [2n, "b"]])), false));

        // Test medium aliases (equal, notEqual)
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"]])).equal(new Map([[1n, "a"], [2n, "b"]])), true));
        $(assert.equal(East.value(new Map([[1n, "a"], [2n, "b"]])).notEqual(new Map([[1n, "a"]])), true));
    });
});
