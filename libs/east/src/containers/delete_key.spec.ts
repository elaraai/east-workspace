/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Deleting a NaN from a sorted map or set. A NaN is a key like any other under
 * East's order — the last of the Floats, equal to itself — and the tree
 * beneath both collections refuses an edit at a key that is not `===` itself,
 * so a delete of one threw. Held here at every shape of tree: a NaN alone, in
 * a leaf, as the last key of a tree several levels deep, and, under an order
 * of the test's own, as the first key and in the middle.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compareFor } from "../comparison.js";
import { FloatType } from "../types.js";
import { SortedMap } from "./sortedmap.js";
import { SortedSet } from "./sortedset.js";

const eastOrder = compareFor(FloatType) as (a: number, b: number) => number;

/** An order of numbers that puts a NaN where `at` would stand, before it. */
function nanBefore(at: number): (a: number, b: number) => number {
    const rank = (x: number): [number, number] => Number.isNaN(x) ? [at, 0] : [x, 1];
    return (a, b) => {
        const [x, i] = rank(a);
        const [y, j] = rank(b);
        return x < y ? -1 : x > y ? 1 : i - j;
    };
}

/** Whether two lists of numbers are the same, a NaN the same as a NaN. */
function sameKeys(actual: number[], expected: number[]): void {
    assert.equal(actual.length, expected.length);
    actual.forEach((key, i) => assert.ok(Object.is(key, expected[i]), `key ${i} is ${key}, not ${expected[i]}`));
}

/** The orders a NaN is deleted under, and where each puts it among `0 … n-1`. */
const orders: [string, (n: number) => (a: number, b: number) => number, (n: number) => number][] = [
    ["East's order, which puts it last", () => eastOrder, (n) => n],
    ["an order that puts it first", () => nanBefore(-1), () => 0],
    ["an order that puts it in the middle", (n) => nanBefore(n >> 1), (n) => n >> 1],
];

/** Sizes around the tree's node size, and trees two and three levels deep. */
const sizes = [0, 1, 2, 31, 32, 33, 63, 64, 65, 1_023, 1_024, 1_025, 40_000];

describe("deleting a NaN from a SortedMap", () => {
    for (const [name, orderOf, placeOf] of orders) {
        test(`deletes it, and nothing else, under ${name}`, () => {
            for (const n of sizes) {
                const others = Array.from({ length: n }, (_, i) => i);
                const map = new SortedMap<number, string>(others.map((i) => [i, `v${i}`]), orderOf(n));
                map.set(NaN, "nan");
                const withNaN = [...others.slice(0, placeOf(n)), NaN, ...others.slice(placeOf(n))];
                sameKeys([...map.keys()], withNaN);

                assert.equal(map.delete(NaN), true, `${n} other keys`);
                assert.equal(map.has(NaN), false);
                assert.equal(map.get(NaN), undefined);
                assert.equal(map.size, n);
                sameKeys([...map.keys()], others);
                assert.deepEqual([...map.values()], others.map((i) => `v${i}`));
                assert.equal(map.delete(NaN), false, "it is gone");

                // The map is as any other: it takes the key again, and other edits.
                map.set(NaN, "again");
                assert.equal(map.get(NaN), "again");
                sameKeys([...map.keys()], withNaN);
                if (n > 0) {
                    assert.equal(map.delete(n >> 1), true);
                    assert.equal(map.delete(n >> 1), false);
                }
                assert.equal(map.delete(NaN), true);
                sameKeys([...map.keys()], others.filter((i) => n === 0 || i !== n >> 1));
            }
        });
    }

    test("deletes it between deletes of every other key, to an empty map", () => {
        const n = 5_000;
        const map = new SortedMap<number, number>(Array.from({ length: n }, (_, i) => [i, i] as [number, number]), eastOrder);
        for (let i = 0; i < n; i++) {
            map.set(NaN, -1);
            // From both ends, so the NaN's leaf empties and merges on the way.
            const key = i % 2 === 0 ? i >> 1 : n - 1 - (i >> 1);
            assert.equal(map.delete(key), true);
            assert.equal(map.delete(NaN), true);
            assert.equal(map.size, n - 1 - i);
        }
        assert.deepEqual([...map], []);
        assert.equal(map.maxKey(), undefined);
    });

    test("answers false, changing nothing, for a map that holds none", () => {
        const map = new SortedMap<number, string>([[1, "one"], [Infinity, "inf"]], eastOrder);
        assert.equal(map.delete(NaN), false);
        assert.deepEqual([...map], [[1, "one"], [Infinity, "inf"]]);
        assert.equal(new SortedMap<number, string>(undefined, eastOrder).delete(NaN), false);
    });

    test("leaves a key that holds a NaN inside it to the tree's own delete", () => {
        const order = (a: [number], b: [number]): number => eastOrder(a[0], b[0]);
        const map = new SortedMap<[number], string>([[[1], "one"], [[NaN], "nan"]], order);
        assert.equal(map.delete([NaN]), true);
        assert.deepEqual([...map.values()], ["one"]);
    });

    test("refuses on a frozen map, which keeps its NaN", () => {
        const map = Object.freeze(new SortedMap<number, string>([[1, "one"], [NaN, "nan"]], eastOrder));
        assert.throws(() => map.delete(NaN), TypeError);
        assert.equal(map.get(NaN), "nan");
        assert.equal(map.size, 2);
    });

    test("keeps the map's own order for what follows", () => {
        let calls = 0;
        const counted = (a: number, b: number): number => { calls++; return eastOrder(a, b); };
        const map = new SortedMap<number, string>([[1, "one"], [2, "two"], [NaN, "nan"]], counted);
        assert.equal(map.delete(NaN), true);
        calls = 0;
        map.set(3, "three");
        assert.ok(calls > 0, "the map compares with the comparison it was made with");
        // A value that was the stand-in's, were the stand-in's comparison left in place, is found as itself.
        assert.deepEqual([...map], [[1, "one"], [2, "two"], [3, "three"]]);
    });
});

describe("deleting a NaN from a SortedSet", () => {
    for (const [name, orderOf, placeOf] of orders) {
        test(`deletes it, and nothing else, under ${name}`, () => {
            for (const n of sizes) {
                const others = Array.from({ length: n }, (_, i) => i);
                const set = new SortedSet<number>(others, orderOf(n));
                set.add(NaN);
                const withNaN = [...others.slice(0, placeOf(n)), NaN, ...others.slice(placeOf(n))];
                sameKeys([...set], withNaN);

                assert.equal(set.delete(NaN), true, `${n} other elements`);
                assert.equal(set.has(NaN), false);
                assert.equal(set.size, n);
                sameKeys([...set], others);
                assert.equal(set.delete(NaN), false, "it is gone");

                set.add(NaN);
                sameKeys([...set], withNaN);
                if (n > 0) assert.equal(set.delete(n >> 1), true);
                assert.equal(set.delete(NaN), true);
                sameKeys([...set], others.filter((i) => n === 0 || i !== n >> 1));
            }
        });
    }

    test("deletes it between deletes of every other element, to an empty set", () => {
        const n = 5_000;
        const set = new SortedSet<number>(Array.from({ length: n }, (_, i) => i), eastOrder);
        for (let i = 0; i < n; i++) {
            set.add(NaN);
            const key = i % 2 === 0 ? i >> 1 : n - 1 - (i >> 1);
            assert.equal(set.delete(key), true);
            assert.equal(set.delete(NaN), true);
            assert.equal(set.size, n - 1 - i);
        }
        assert.deepEqual([...set], []);
    });

    test("answers false, changing nothing, for a set that holds none", () => {
        const set = new SortedSet<number>([1, Infinity], eastOrder);
        assert.equal(set.delete(NaN), false);
        assert.deepEqual([...set], [1, Infinity]);
    });

    test("refuses on a frozen set, which keeps its NaN", () => {
        const set = Object.freeze(new SortedSet<number>([1, NaN], eastOrder));
        assert.throws(() => set.delete(NaN), TypeError);
        assert.equal(set.has(NaN), true);
        assert.equal(set.size, 2);
    });

    test("leaves the sets made from it with their NaN", () => {
        const set = new SortedSet<number>([1, 2, NaN], eastOrder);
        const union = set.union(new SortedSet<number>([3], eastOrder));
        assert.equal(set.delete(NaN), true);
        sameKeys([...union], [1, 2, 3, NaN]);
        assert.equal(union.delete(NaN), true);
        sameKeys([...union], [1, 2, 3]);
    });
});
