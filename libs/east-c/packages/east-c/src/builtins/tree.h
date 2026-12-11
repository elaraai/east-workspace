/*
 * The walks the Array, Set and Dict `toTree` builtins (#948), and the Array
 * and Dict `flattenTree` builtins (#1434), share — the port of
 * libs/east/src/compile/builtins/tree.ts — and the merge of one Dict into
 * another that DictUnionInPlace, DictMergeAll and every `flattenToDict` make.
 * Private to the builtins.
 */
#ifndef EAST_BUILTINS_TREE_H
#define EAST_BUILTINS_TREE_H

#include "east/types.h"
#include "east/values.h"
#include <stdbool.h>
#include <stddef.h>

/* Orders `toTree`'s build over each element's parent: parents[i] is the
 * source index of element i's parent, or -1 for a root (a `none` parent, or
 * an orphan whose parent key is not in the collection).
 *
 * `order` (n entries) receives the order build runs in — every element after
 * its children, siblings in source order, the roots' subtrees in source order
 * — found by an iterative walk, so a deep tree costs no stack.
 * `child_counts` (n entries) receives each element's number of children. An
 * element no root reaches lies on a cycle or below one; *cycle is then the
 * first element in source order ON a cycle, else -1. Returns false when out
 * of memory. */
bool east_tree_order(const ptrdiff_t *parents, size_t n, size_t *order, size_t *child_counts,
                     ptrdiff_t *cycle);

/* Builds one element's node from its children (an Array<N> the callee
 * borrows). Returns the node, owned, or NULL with a builtin error posted. */
typedef EastValue *(*EastTreeBuildFn)(void *ctx, size_t i, EastValue *children);

/* Runs build over east_tree_order's order; each element's children are the
 * top of the stack of built nodes, in source order, and the roots are what
 * remains. Returns the roots as an Array<N> (owned), or NULL with a builtin
 * error posted. */
EastValue *east_tree_build(const size_t *order, const size_t *child_counts, size_t n,
                           EastType *node_type, EastTreeBuildFn build, void *ctx);

/* The index of `key` among a Set's elements or a Dict's keys, which are in
 * East order, or -1 when it is not there. */
ptrdiff_t east_tree_sorted_index(EastValue *collection, EastValue *key);

/* Posts `toTree: <what> <key>`, the key printed as East prints a `key_type`
 * — the message every runtime raises. */
void east_tree_key_error(const char *what, EastValue *key, EastType *key_type);

/* A node's own children for `flattenTree`, given the node and its step (its
 * key, or its index) — both borrowed. Returns a collection of the roots' kind,
 * a Dict or an Array (owned), or NULL with a builtin error posted. */
typedef EastValue *(*EastTreeChildrenFn)(void *ctx, EastValue *node, EastValue *step);

/* The walk behind `flattenTree`: every node of the tree whose roots are
 * `roots` — a Dict's entries, each stepped to by its key, or an Array's
 * elements, by its index — each with its path of steps from its root, depth
 * first: each node before its descendants, siblings in their collection's
 * order, by an explicit stack, so a deep tree costs no stack. `children` runs
 * once per node, after the node is listed. Returns an Array<{path, node}>
 * (owned), or NULL with a builtin error posted. */
EastValue *east_tree_flatten(EastValue *roots, EastTreeChildrenFn children, void *ctx);

/* Calls a function value a builtin was given with `args` (borrowed): its
 * result, owned, or NULL with a builtin error posted. Each builtin file's own
 * call_fn. */
typedef EastValue *(*EastBuiltinCallFn)(EastValue *fn, EastValue **args, size_t nargs);

/* Merges `from`'s entries into `into`, in `from`'s key order: a key `into`
 * holds is set to `merge_fn(existing, value, key)`; one it does not hold is
 * set to `value` — or, given `init_fn`, to `merge_fn(init_fn(key), value,
 * key)` — each function called through `call`. TypeScript walks `from` with
 * its iterator and locks neither dict, so a callback may change either:
 * `from` is walked by position against its length as it stands, each step
 * reading the entry then at that position, and the key and value are held
 * across the calls that may remove them. Anything but a Dict adds nothing.
 * False, with a builtin error posted, when a call fails or memory cannot be
 * had. */
bool east_dict_merge_into(EastValue *into, EastValue *from, EastValue *merge_fn, EastValue *init_fn,
                          EastBuiltinCallFn call);

/* The empty collection of `kind` — an Array, a Set or a Dict — a `flattenTo`
 * builtin builds its result in (owned), or NULL with "out of memory" posted. */
EastValue *east_flatten_result(EastValueKind kind);

/* Adds to `into`, the collection a `flattenTo` builtin builds, what its
 * callback returned for one element, `mapped` (borrowed): read whole when it
 * is read lazily, then an Array's elements appended to an Array, a Set's
 * inserted into a Set, a Dict's entries merged into a Dict through `merge_fn`
 * (east_dict_merge_into, its calls made through `call`). A collection of
 * another kind adds nothing to an Array or a Set. No callback runs while an
 * Array's or a Set's elements are added. False, with a builtin error posted,
 * when `mapped` cannot be read whole, a Set's elements cannot be read in
 * order, or a merge fails. */
bool east_flatten_into(EastValue *into, EastValue *mapped, EastValue *merge_fn,
                       EastBuiltinCallFn call);

/* Option<inner> — `none` of Null, `some` of `inner` — the type an
 * Option-returning builtin's factory stamps its result with. Interned, so it
 * lives as long as the type registry. NULL when the registry cannot take it:
 * a factory whose builtin reads it then gives no implementation, and the
 * evaluator fails the call as it fails an unknown builtin, rather than the
 * builtin making a value with no type. */
static inline EastType *east_builtin_option_type(EastType *inner)
{
    const char *names[] = {"none", "some"};
    EastType *types[] = {&east_null_type, inner};
    return east_variant_type(names, types, 2);
}

/* A walk that hands a callback an element or value of the collection it
 * walks and uses that same one again after the call, with no reference of
 * its own — as ArrayFilter and DictFilter keep the one the predicate was
 * given — runs between east_builtin_borrow_begin and east_builtin_borrow_end.
 * Its collection is iteration-locked, so no callback removes an entry; the
 * builtins that still replace one in place (ArrayUpdate, ArrayMerge,
 * ArrayMergeAll, DictUpdate, DictSwap — unlocked in TypeScript too) first
 * hand what they replace in a locked collection to east_builtin_keep_replaced,
 * which holds it until the last borrowing walk on the thread ends. So a
 * borrowed value outlives the call at no cost per element: a walk pays one
 * increment and one decrement, a replacement in a locked collection one
 * push. */
void east_builtin_borrow_begin(void);
void east_builtin_borrow_end(void);

/* Before `container` (an Array or a Dict) lets go of `old`, the value in a
 * slot it replaces: while a borrowing walk runs on this thread and the
 * container is iteration-locked, `old` is held until the walk ends. False,
 * with nothing held and the error posted, when out of memory — the slot must
 * then not be replaced. */
bool east_builtin_keep_replaced(EastValue *container, EastValue *old);

#endif
