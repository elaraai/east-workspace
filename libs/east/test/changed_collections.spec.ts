/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, ArrayType, DictType, FloatType, IntegerType, NullType, SetType, none, some } from "../src/index.js";
import { describeEast as describe, assertEast as assert } from "./platforms.spec.js";

// What a program reads of a large collection right after it changed it, and
// what it changes while it reads. A runtime may keep a collection one way to
// change it and another to read it in order, or leave room at an Array's ends:
// the answer is the same whichever it reads from.
const N = 1000;
const SUM = BigInt((N * (N + 1)) / 2); // 1 + 2 + … + N
const upTo = (n: number) => Array.from({ length: n }, (_, i) => BigInt(i));
/** 0 to n - 1, each once, in an order that is not theirs. */
const mixed = (n: number) => upTo(n).map(i => (i * 7919n) % BigInt(n));

await describe("Changed collections", (test) => {
    test("a Set read from its first element after every insert", $ => {
        const set = $.let(new Set<bigint>(), SetType(IntegerType));
        const firsts = $.let(0n);
        const thirds = $.let(0n);
        const found = $.let(0n);
        const within = $.let(0n);
        const apart = $.let(0n);
        const tens = $.let(new Set([10n]), SetType(IntegerType));
        // From N down to 1, so the first is always the one just put in
        $.for(East.Array.range(0n, BigInt(N)), ($, i) => {
            const key = $.let(East.value(BigInt(N)).subtract(i));
            $(set.insert(key));
            $.for(set, ($, k, first) => {
                $.assign(firsts, firsts.add(k));
                $.break(first);
            });
            const seen = $.let(0n);
            $.for(set, ($, k, third) => {
                $.assign(seen, seen.add(1n));
                $.if(seen.lessThan(3n), $ => { $.continue(third); });
                $.assign(thirds, thirds.add(k));
                $.break(third);
            });
            $.match(set.firstMap(($, k) => k.greaterThan(key).ifElse($ => some(k), $ => none)), {
                some: ($, k) => { $.assign(found, found.add(k)); },
            });
            $.if(set.isSubsetOf(tens), $ => { $.assign(within, within.add(1n)); });
            $.if(set.isDisjointFrom(tens), $ => { $.assign(apart, apart.add(1n)); });
        });
        $(assert.equal(firsts, SUM));
        $(assert.equal(thirds, SUM - 1n - 2n)); // none for the first two
        $(assert.equal(found, SUM - 1n)); // the second, and none for the first
        $(assert.equal(within, 0n));
        $(assert.equal(apart, BigInt(N - 10)));
    });

    test("a Dict read from its first entry after every insert", $ => {
        const dict = $.let(new Map<bigint, bigint>(), DictType(IntegerType, IntegerType));
        const firsts = $.let(0n);
        const found = $.let(0n);
        $.for(East.Array.range(0n, BigInt(N)), ($, i) => {
            const key = $.let(East.value(BigInt(N)).subtract(i));
            $(dict.insert(key, key.multiply(2n)));
            $.for(dict, ($, v, k, first) => {
                $.assign(firsts, firsts.add(v).subtract(k));
                $.break(first);
            });
            $.match(dict.firstMap(($, v, k) => k.greaterThan(key).ifElse($ => some(v), $ => none)), {
                some: ($, v) => { $.assign(found, found.add(v)); },
            });
        });
        $(assert.equal(firsts, SUM));
        $(assert.equal(found, 2n * (SUM - 1n)));
    });

    test("read whole between changes", $ => {
        const set = $.let(new Set(mixed(N)), SetType(IntegerType));
        const dict = $.let(new Map(mixed(N).map(k => [k, k + 1n])), DictType(IntegerType, IntegerType));
        $.for(East.Array.range(0n, 4n), ($, round) => {
            $(set.insert(round.add(BigInt(N))));
            $(set.delete(round.multiply(2n)));
            $(dict.insert(round.add(BigInt(N)), 0n));
            $(dict.delete(round.multiply(2n)));
            const elements = $.let([], ArrayType(IntegerType));
            $.for(set, ($, k) => { $(elements.pushLast(k)); });
            const keys = $.let([], ArrayType(IntegerType));
            const values = $.let(0n);
            $.for(dict, ($, v, k) => {
                $(keys.pushLast(k));
                $.assign(values, values.add(v));
            });
            $(assert.equal(elements, set.toArray()));
            $(assert.equal(keys, elements));
            $(assert.equal(elements.size(), BigInt(N)));
            $(assert.equal(elements.isSorted(), true));
            $(assert.equal(values, dict.sum()));
        });
        $(assert.equal(set.has(6n), false));
        $(assert.equal(set.has(BigInt(N + 3)), true));
    });

    test("a loop that updates the Dict it reads", $ => {
        const dict = $.let(new Map(upTo(N).map(k => [k, k])), DictType(IntegerType, IntegerType));
        const last = BigInt(N - 1);
        // Its own entry, which it has read, and the next, which it has not
        const steps = $.let(0n);
        const seen = $.let(0n);
        $.for(dict, ($, v, k) => {
            $.assign(steps, steps.add(1n));
            $.assign(seen, seen.add(v));
            $(dict.update(k, v.negate()));
            $.if(k.lessThan(last), $ => { $(dict.update(k.add(1n), v.add(2n))); });
        });
        $(assert.equal(steps, BigInt(N)));
        $(assert.equal(seen, BigInt(N * (N - 1)))); // 0 + 2 + 4 + …
        $(assert.equal(dict.sum(), -BigInt(N * (N - 1))));
        $(assert.equal(dict.get(last), -2n * last));

        // The same from a callback, and a change that ends the loop
        $(dict.forEach(($, v, k) => dict.update(k, v.add(1n))));
        $(assert.equal(dict.sum(), BigInt(N) - BigInt(N * (N - 1))));
        $(assert.throws(East.function([], NullType, $ => {
            const held = $.let(new Map(upTo(N).map(k => [k, k])), DictType(IntegerType, IntegerType));
            $.for(held, ($, _v, k) => { $(held.delete(k)); });
        })(), /Cannot modify Dict during iteration/));
        $(assert.throws(East.function([], NullType, $ => {
            const held = $.let(new Set(upTo(N)), SetType(IntegerType));
            $.for(held, ($, k) => { $(held.insert(k.add(5000n))); });
        })(), /Cannot modify Set during iteration/));
    });

    test("a loop that updates a Dict filled out of its order", $ => {
        // Filled so, its entries stand where they came, and a change could move some past the loop
        const n = 5000;
        const dict = $.let(new Map(), DictType(IntegerType, IntegerType));
        $.for(East.Array.range(0n, BigInt(n)), ($, i) => { $(dict.insert(i.multiply(7919n).remainder(BigInt(n)), i)); });
        const seen = $.let([], ArrayType(IntegerType));
        $.for(dict, ($, _v, k) => {
            $(seen.pushLast(k));
            $(dict.update(k, k.negate()));
            $(dict.update(k.multiply(31n).remainder(BigInt(n)), 7n));
        });
        $(assert.equal(seen, upTo(n)));
        $(assert.equal(dict.size(), BigInt(n)));
        // And by a key that is no number, which is equal to itself here
        const byFloat = $.let(new Map([[NaN, 0n], ...mixed(N).map(k => [Number(k), k] as [number, bigint])]), DictType(FloatType, IntegerType));
        const steps = $.let(0n);
        $.for(byFloat, $ => {
            $.assign(steps, steps.add(1n));
            $(byFloat.update(NaN, steps));
        });
        $(assert.equal(steps, BigInt(N + 1)));
        $(assert.equal(byFloat.get(NaN), BigInt(N + 1)));
        $(assert.equal(byFloat.size(), BigInt(N + 1)));
    });

    test("a long Array put into another, whole", $ => {
        // More than one call can take for its arguments
        const n = 200_000n;
        const long = $.let(East.Array.range(0n, n));
        const array = $.let([-2n, -1n], ArrayType(IntegerType));
        $(array.append(long));
        $(assert.equal(array.size(), n + 2n));
        $(assert.equal(array.get(1n), -1n));
        $(assert.equal(array.get(n + 1n), n - 1n));
        $(array.prepend(long));
        $(assert.equal(array.size(), 2n * n + 2n));
        $(assert.equal(array.get(0n), 0n));
        $(assert.equal(array.get(n), -2n));
        $(assert.equal(array.isSorted(), false));
        const twice = $.let(new Set([0n, n]), SetType(IntegerType));
        $(assert.equal(twice.flattenToArray(($, k) => East.Array.range(k, k.add(n))), East.Array.range(0n, 2n * n)));
        const wide = $.let([long], ArrayType(ArrayType(IntegerType)));
        $(assert.equal(East.Matrix.fromArray(wide).cols(), n));
    });

    test("an Array as a queue, a stack and both", $ => {
        const queue = $.let([], ArrayType(IntegerType));
        const taken = $.let([], ArrayType(IntegerType));
        // Two in at the back, one out at the front, then all of them out
        $.for(East.Array.range(0n, BigInt(N)), ($, i) => {
            $(queue.pushLast(i.multiply(2n)));
            $(queue.pushLast(i.multiply(2n).add(1n)));
            $(taken.pushLast(queue.popFirst()));
        });
        $(assert.equal(queue, upTo(2 * N).slice(N)));
        $.while(queue.size().greaterThan(0n), $ => { $(taken.pushLast(queue.popFirst())); });
        $(assert.equal(taken, upTo(2 * N)));
        $(assert.throws(queue.popFirst(), /Cannot pop from empty Array/));

        // Emptied from the front, it is an Array like any other
        $(queue.pushFirst(2n));
        $(queue.pushLast(3n));
        $(queue.pushFirst(1n));
        $(queue.append(queue));
        $(queue.prepend(queue));
        $(assert.equal(queue, [1n, 2n, 3n, 1n, 2n, 3n, 1n, 2n, 3n, 1n, 2n, 3n]));
        $(assert.equal(queue.popFirst(), 1n));
        $(queue.sortInPlace());
        $(assert.equal(queue, [1n, 1n, 1n, 2n, 2n, 2n, 2n, 3n, 3n, 3n, 3n]));
        $(queue.clear());

        // In at the front, out at the back, and the other way about
        $.for(East.Array.range(0n, BigInt(N)), $ => { $(queue.pushFirst(queue.size())); });
        $(assert.equal(queue, upTo(N).reverse()));
        $(assert.equal(queue.popLast(), 0n));
        $(assert.equal(queue.popFirst(), BigInt(N - 1)));
        $(queue.prepend(East.Array.range(0n, 3n)));
        $(assert.equal(queue.slice(0n, 5n), [0n, 1n, 2n, BigInt(N - 2), BigInt(N - 3)]));
        $(assert.equal(queue.size(), BigInt(N + 1)));
    });
});
