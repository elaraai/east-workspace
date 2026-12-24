/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Setting a key a sorted tree already holds, moving no entry of it.
 *
 * The tree's own `set` makes room before it looks: on its way down it passes
 * an entry of a full node to the node beside it, and only then finds whether
 * the key was there. A loop under way that stands between the two then steps
 * over an entry it has not given. A key that is held needs no room, so it is
 * set with no node counted as full.
 *
 * The tree's `changeIfPresent` moves nothing either, but holds the key it
 * found to be the same as itself by `===`, and so throws at a NaN
 * (`delete_key.ts`).
 *
 * @packageDocumentation
 */

import type sorted_btree from "sorted-btree";

type BTree<K, T> = sorted_btree.default<K, T>;

/**
 * Sets a key in a tree a loop may be under way over.
 *
 * @typeParam K - The type of the keys
 * @typeParam T - The type of the values
 * @param tree - The tree to set the key in
 * @param key - The key to set, found by the tree's comparison
 * @param value - The value to set
 *
 * @remarks
 * Costs a second search down the tree, so a tree no loop has begun over is set
 * by its own `set`.
 *
 * @internal
 */
export function setKey<K, T>(tree: BTree<K, T>, key: K, value: T): void {
    if (!tree.has(key)) {
        tree.set(key, value);
        return;
    }
    const most = tree._maxNodeSize;
    tree._maxNodeSize = Infinity;
    try {
        tree.set(key, value);
    } finally {
        tree._maxNodeSize = most;
    }
}
