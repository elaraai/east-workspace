/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Deleting a key from a sorted tree, a NaN included.
 *
 * The tree holds every edit to having left it alone meanwhile: it reads the
 * key it found, makes the edit, and reads the key again, and refuses the edit
 * unless the two are the same by `===`. A NaN is not the same as itself. So a
 * tree that holds a NaN — East's order puts one after every other Float, and
 * equal to itself — finds it and sets it as it does any key, and throws when
 * asked to delete it.
 *
 * A NaN is deleted here in two of the tree's own steps. Setting a key the tree
 * holds puts the key given where the held one was, so setting a stand-in the
 * comparison takes for the NaN leaves the stand-in in the NaN's place; and the
 * stand-in, an object and so the same as itself, is deleted as any key is.
 * Both are searches down the tree, as a delete of any other key is.
 *
 * One copy, which {@link SortedMap} and {@link SortedSet} both use.
 *
 * @packageDocumentation
 */

import type sorted_btree from "sorted-btree";

type BTree<K, T> = sorted_btree.default<K, T>;

/** What a NaN is held as between the two steps of its deletion. */
const STAND_IN: object = Object.freeze({ standsFor: "NaN" });

/**
 * Deletes a key from a tree.
 *
 * @typeParam K - The type of the keys
 * @typeParam T - The type of the values
 * @param tree - The tree to delete from
 * @param key - The key to delete, found by the tree's comparison
 * @returns `true` if the tree held the key and it was deleted, `false` otherwise
 *
 * @remarks
 * A NaN is a key a tree holds only under a comparison that puts it equal to
 * itself; under one that does not, the tree holds none and nothing is deleted.
 *
 * @internal
 */
export function deleteKey<K, T>(tree: BTree<K, T>, key: K): boolean {
    if (!Number.isNaN(key)) return tree.delete(key);
    if (!tree.has(key)) return false;
    const compare = tree._compare;
    const standIn = STAND_IN as K;
    // The comparison while the stand-in is held: it stands where the NaN stands.
    tree._compare = (a, b) => compare(a === standIn ? key : a, b === standIn ? key : b);
    try {
        tree.set(standIn, tree.get(key) as T);
        return tree.delete(standIn);
    } finally {
        tree._compare = compare;
    }
}
