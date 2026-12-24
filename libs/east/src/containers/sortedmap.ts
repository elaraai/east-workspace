/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import sorted_btree from "sorted-btree";
import { defaultKeyCompare } from "../string_order.js";
import { deleteKey } from "./delete_key.js";
import { builtinIterator } from "./iterators.js";
import { copyRange, type KeyTest } from "./range.js";
import { setKey } from "./set_key.js";

// Deal with CJS default import. Node's ESM interop hands back the whole
// `module.exports`, so the class is under `.default`; Vite/vitest (and other
// bundlers) already unwrap it, leaving `.default` undefined. Take whichever is
// callable — decoded Dicts/Sets are SortedMap/SortedSet, so getting this wrong
// throws "BTree is not a constructor" the moment a browser decodes a blob.
const BTree = (sorted_btree as unknown as { default?: typeof sorted_btree.default }).default
  ?? (sorted_btree as unknown as typeof sorted_btree.default);
type BTree<K, T> = sorted_btree.default<K, T>;

/**
 * A sorted map implementation using a B-tree data structure.
 *
 * @typeParam K - The type of keys in the map
 * @typeParam T - The type of values in the map
 *
 * @remarks
 * Implements the ES6 `Map` interface with additional capabilities:
 * - Maintains entries in sorted order by key based on a comparison function
 * - Supports {@link minKey} and {@link maxKey} for accessing key extrema
 * - Provides range-based iteration starting from any key
 * - Gives the entries between two bounds as a new map ({@link range}), found by a search
 * - Respects frozen state and throws errors on modification attempts
 * - Includes static {@link groupBy} method for aggregation operations
 * - {@link getOrInsert} and {@link getOrInsertComputed} find a key by the comparison function, as every lookup does
 *
 * Used to implement East's {@link DictType} with total ordering semantics.
 */
export class SortedMap<K, T> implements Map<K, T> {
    private btree: BTree<K, T>;
    /** Whether a loop over the map has started, which may be under way still. A
     *  private name, for a frozen map is looped over too. */
    #walked = false;

    /**
     * Creates a new SortedMap.
     *
     * @param values - Optional initial entries as `[key, value]` pairs
     * @param compare - Optional comparison function for ordering keys
     *
     * @remarks
     * If no comparison function is provided, keys are compared using default
     * ordering, in which strings order by code point, as East orders them.
     */
    constructor(values?: Iterable<[K,T]>, compare?: (a: K, b: K) => number) {
        this.btree = new BTree(undefined, compare ?? defaultKeyCompare);
        if (values !== undefined) {
            for (const [key, value] of values) {
                this.btree.set(key, value);
            }
        }
    }

    /** The number of key-value pairs in the map. */
    get size(): number {
        return this.btree.size;
    }

    /**
     * Retrieves the value associated with a key.
     *
     * @param key - The key to look up
     * @returns The associated value, or `undefined` if the key is not present
     */
    get(key: K): T | undefined {
        return this.btree.get(key);
    }

    /**
     * Associates a value with a key in the map.
     *
     * @param key - The key to set
     * @param value - The value to associate with the key
     * @returns This map for chaining
     * @throws {TypeError} When the map is frozen
     *
     * @remarks
     * Replacing the value of a key moves no entry, so a loop over the map may do it.
     */
    set(key: K, value: T): this {
        if (Object.isFrozen(this)) {
            throw new TypeError("Cannot modify frozen SortedMap");
        }
        if (this.#walked) setKey(this.btree, key, value);
        else this.btree.set(key, value);
        return this;
    }

    /**
     * Removes all entries from the map.
     *
     * @throws {TypeError} When the map is frozen
     */
    clear(): void {
        if (Object.isFrozen(this)) {
            throw new TypeError("Cannot modify frozen SortedMap");
        }
        this.btree.clear();
    }

    /**
     * Removes a key-value pair from the map.
     *
     * @param value - The key to remove
     * @returns `true` if the key was present and removed, `false` otherwise
     * @throws {TypeError} When the map is frozen
     */
    delete(value: K): boolean {
        if (Object.isFrozen(this)) {
            throw new TypeError("Cannot modify frozen SortedMap");
        }
        return deleteKey(this.btree, value);
    }

    /**
     * Checks if a key exists in the map.
     *
     * @param value - The key to check
     * @returns `true` if the key is present, `false` otherwise
     */
    has(value: K): boolean {
        return this.btree.has(value);
    }

    /**
     * Returns the value of a key, first setting it to a given value if the key is absent.
     *
     * @param key - The key to look up, compared with this map's comparison function
     * @param value - The value to set when the key is absent
     * @returns The value already held for the key, or `value` when there was none
     * @throws {TypeError} When the key is absent and the map is frozen
     *
     * @remarks
     * A key held with the value `undefined` is present, as in `Map`: its `undefined`
     * is returned and nothing is set. A frozen map answers for a key it holds.
     */
    getOrInsert(key: K, value: T): T {
        if (this.btree.has(key)) return this.btree.get(key) as T;
        this.set(key, value);
        return value;
    }

    /**
     * Returns the value of a key, first setting it to a computed value if the key is absent.
     *
     * @param key - The key to look up, compared with this map's comparison function
     * @param callbackfn - Computes the value from the key, called only when the key is absent
     * @returns The value already held for the key, or the value computed for it
     * @throws {TypeError} When the key is absent and the map is frozen, before the callback is called
     *
     * @remarks
     * As in `Map`, the key given is the one stored. The key is looked up again after
     * the callback, so a callback that sets the key leaves the computed value in its
     * place, as `Map`'s does.
     */
    getOrInsertComputed(key: K, callbackfn: (key: K) => T): T {
        if (this.btree.has(key)) return this.btree.get(key) as T;
        if (Object.isFrozen(this)) {
            throw new TypeError("Cannot modify frozen SortedMap");
        }
        const value = callbackfn(key);
        this.btree.set(key, value);
        return value;
    }

    /**
     * Executes a callback for each entry in the map, in sorted order by key.
     *
     * @param callbackfn - Function to execute for each entry
     * @param thisArg - Value to use as `this` when executing the callback
     *
     * @remarks
     * The callback receives the value, key, and map (in that order for ES6 Map compatibility).
     */
    forEach(callbackfn: (value: T, key: K, set: Map<K, T>) => void, thisArg?: any): void {
        this.#walked = true;
        for (const [key, value] of this.btree.entries()) {
            callbackfn.call(thisArg, value, key, this);
        }
    }

    /**
     * Returns the smallest key in the map.
     *
     * @returns The minimum key, or `undefined` if the map is empty
     *
     * @remarks
     * This is an O(log n) operation due to the B-tree structure.
     */
    minKey(): K | undefined {
        return this.btree.minKey();
    }

    /**
     * Returns the largest key in the map.
     *
     * @returns The maximum key, or `undefined` if the map is empty
     *
     * @remarks
     * This is an O(log n) operation due to the B-tree structure.
     */
    maxKey(): K | undefined {
        return this.btree.maxKey();
    }

    /**
     * Returns an iterator over the map's keys in sorted order.
     *
     * @param firstKey - Optional starting key for range-based iteration
     * @returns An iterator yielding keys in sorted order
     *
     * @remarks
     * If `firstKey` is provided, iteration starts from that key (or the next key if not present).
     * This enables efficient range queries over sorted data.
     */
    keys(firstKey?: K | undefined): MapIterator<K> {
        this.#walked = true;
        return builtinIterator(this.btree.keys(firstKey)) as MapIterator<K>;
    }

    /**
     * Returns an iterator over the map's values in key-sorted order.
     *
     * @param firstKey - Optional starting key for range-based iteration
     * @returns An iterator yielding values in key-sorted order
     *
     * @remarks
     * Values are returned in the order of their sorted keys, not sorted by value.
     */
    values(firstKey?: K | undefined): MapIterator<T> {
        this.#walked = true;
        return builtinIterator(this.btree.values(firstKey)) as MapIterator<T>;
    }

    /**
     * Returns an iterator over the map's entries in sorted order by key.
     *
     * @param firstKey - Optional starting key for range-based iteration
     * @returns An iterator yielding `[key, value]` tuples in key-sorted order
     *
     * @remarks
     * If `firstKey` is provided, iteration starts from that key.
     */
    entries(firstKey?: K | undefined): MapIterator<[K, T]> {
        this.#walked = true;
        const gen = (function* (btree: BTree<K, T>): IterableIterator<[K, T]> {
            for (const [key, value] of btree.entries(firstKey)) {
                yield [key, value];
            }
        })(this.btree);
        return builtinIterator(gen) as MapIterator<[K, T]>;
    }

    /**
     * Returns the entries between two bounds as a new map.
     *
     * @param from - A test that is false, then true, over the keys in order: the first key it holds for is the first kept. Left out, the map's first key is
     * @param to - A test of the same kind: the first key it holds for, and every key after it, is left out. Left out, the entries run to the map's last
     * @returns A new {@link SortedMap} with this map's comparison, holding the values this map holds for the keys kept
     *
     * @remarks
     * A bound of a key range is a key's first fields, which is no key the map can be asked for, so each
     * bound is given as the test "is this key at or past it?" (`keyAtOrPast`, for an East key).
     *
     * The ends are found by a search down the tree and the entries between them are walked: neither
     * the tests nor the map's comparison is called for an entry outside the range. The new map is not
     * frozen, whatever this one is, and nothing of this one is changed.
     *
     * @example
     * ```ts
     * const squares = new SortedMap<number, number>([[1, 1], [2, 4], [3, 9], [4, 16]]);
     * const middle = squares.range((key) => key >= 2, (key) => key >= 4);
     * // Map { 2 => 4, 3 => 9 }
     * ```
     */
    range(from?: KeyTest<K>, to?: KeyTest<K>): SortedMap<K, T> {
        const result = new SortedMap<K, T>(undefined, this.btree._compare);
        copyRange(this.btree, result.btree, from, to);
        return result;
    }

    /**
     * Returns an iterator over the map's entries in sorted order by key.
     *
     * @returns An iterator yielding `[key, value]` tuples in key-sorted order
     *
     * @remarks
     * Makes {@link SortedMap} iterable with `for...of` loops.
     */
    [Symbol.iterator](): MapIterator<[K, T]> {
        this.#walked = true;
        return builtinIterator(this.btree.entries()) as MapIterator<[K, T]>;
    }

    /** Returns the string tag for this object type. */
    get [Symbol.toStringTag](): string {
        return "SortedMap";
    }

    /**
     * Groups items into a sorted map based on a key selector function.
     *
     * @typeParam K - The type of keys to group by
     * @typeParam T - The type of items to group
     * @param items - The items to group
     * @param keySelector - Function that extracts the grouping key from each item
     * @param compare - Optional comparison function for ordering keys
     * @returns A {@link SortedMap} where each key maps to an array of items with that key
     *
     * @remarks
     * This is a convenient aggregation function similar to SQL's `GROUP BY`.
     * Items with the same key are collected into arrays in the order they appear.
     *
     * @example
     * ```ts
     * const people = [
     *   { name: "Alice", age: 30 },
     *   { name: "Bob", age: 25 },
     *   { name: "Charlie", age: 30 }
     * ];
     * const byAge = SortedMap.groupBy(people, p => p.age);
     * // Result: Map { 25 => [{name:"Bob",age:25}], 30 => [{name:"Alice",age:30}, {name:"Charlie",age:30}] }
     * ```
     */
    static groupBy<K, T>(items: Iterable<T>, keySelector: (item: T) => K, compare?: (a: K, b: K) => number): SortedMap<K, T[]> {
        const map = new SortedMap<K, T[]>(undefined, compare);
        for (const item of items) {
            const key = keySelector(item);
            const group = map.get(key);
            if (group === undefined) {
                map.set(key, [item]);
            } else {
                group.push(item);
            }
        }
        return map;
    }
}
/**
 * Tests whether a value is an East Dict.
 *
 * @param value - the value to test
 * @returns `true` for a {@link SortedMap} or a plain `Map`
 *
 * @remarks
 * Use this instead of `value instanceof Map`. {@link SortedMap} implements the
 * `Map` interface but does not extend `Map`, so `instanceof Map` is `false`
 * for it — and every East Dict that comes out of a decoder or out of a compiled
 * East program is a {@link SortedMap}. A bare `instanceof Map` therefore reads
 * as "not a Map" for exactly the values East actually produces, which fails
 * silently: guards fall through and references go unseen.
 *
 * @example
 * ```ts
 * const decoded = decodeBeast2For(DictType(StringType, IntegerType))(blob);
 * decoded instanceof Map   // false — it is a SortedMap
 * isEastDict(decoded)      // true
 * ```
 */
export function isEastDict(value: unknown): value is Map<any, any> {
    return value instanceof Map || value instanceof SortedMap;
}
