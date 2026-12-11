/*
 * The walks the Array, Set and Dict `toTree` builtins (#948), and the Array
 * and Dict `flattenTree` builtins (#1434), share — the port of
 * libs/east/src/compile/builtins/tree.ts.
 */
#include "tree.h"
#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/serialization.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

bool east_tree_order(const ptrdiff_t *parents, size_t n, size_t *order, size_t *child_counts,
                     ptrdiff_t *cycle)
{
    *cycle = -1;
    if (n == 0) return true;
    /* each element's children, contiguous and in source order */
    size_t root_count = 0;
    memset(child_counts, 0, n * sizeof(size_t));
    for (size_t i = 0; i < n; i++) {
        if (parents[i] < 0)
            root_count++;
        else
            child_counts[parents[i]]++;
    }
    size_t *child_start = malloc((n + 1) * sizeof(size_t));
    size_t *next = malloc(n * sizeof(size_t));
    size_t *children = malloc((n - root_count + 1) * sizeof(size_t));
    size_t *roots = malloc((root_count + 1) * sizeof(size_t));
    size_t *stack = malloc(n * sizeof(size_t));
    ptrdiff_t *stamp = NULL;
    uint8_t *on_cycle = NULL;
    bool ok = false;
    if (!child_start || !next || !children || !roots || !stack) goto done;
    child_start[0] = 0;
    for (size_t i = 0; i < n; i++)
        child_start[i + 1] = child_start[i] + child_counts[i];
    memcpy(next, child_start, n * sizeof(size_t)); /* the fill cursor, then the walk's */
    for (size_t i = 0, r = 0; i < n; i++) {
        if (parents[i] < 0)
            roots[r++] = i;
        else
            children[next[parents[i]]++] = i;
    }
    /* the post-order: a stack of elements, each with the next child to visit */
    memcpy(next, child_start, n * sizeof(size_t));
    size_t emitted = 0;
    for (size_t r = 0; r < root_count; r++) {
        size_t top = 1;
        stack[0] = roots[r];
        while (top > 0) {
            size_t v = stack[top - 1];
            if (next[v] < child_start[v + 1]) {
                stack[top++] = children[next[v]++];
            } else {
                order[emitted++] = v;
                top--;
            }
        }
    }
    if (emitted < n) {
        /* An unreached element's parent is unreached too, so following
         * parents from one ends on a cycle. Walk from each unvisited element
         * in source order, stamping the walk's elements; meeting this walk's
         * own stamp closes a new cycle, which is marked all the way round. */
        stamp = calloc(n, sizeof(ptrdiff_t));
        on_cycle = calloc(n, 1);
        if (!stamp || !on_cycle) goto done;
        for (size_t k = 0; k < emitted; k++)
            stamp[order[k]] = -1;
        for (size_t i = 0; i < n; i++) {
            if (stamp[i] != 0) continue;
            size_t v = i;
            while (stamp[v] == 0) {
                stamp[v] = (ptrdiff_t)i + 1;
                v = (size_t)parents[v];
            }
            if (stamp[v] == (ptrdiff_t)i + 1) {
                size_t u = v;
                do {
                    on_cycle[u] = 1;
                    u = (size_t)parents[u];
                } while (u != v);
            }
        }
        for (size_t i = 0; i < n; i++) {
            if (on_cycle[i]) {
                *cycle = (ptrdiff_t)i;
                break;
            }
        }
    }
    ok = true;
done:
    free(child_start);
    free(next);
    free(children);
    free(roots);
    free(stack);
    free(stamp);
    free(on_cycle);
    return ok;
}

EastValue *east_tree_build(const size_t *order, const size_t *child_counts, size_t n,
                           EastType *node_type, EastTreeBuildFn build, void *ctx)
{
    EastType *elem_type = node_type ? node_type : &east_null_type;
    EastValue **built = malloc((n + 1) * sizeof(EastValue *));
    if (!built) {
        east_builtin_error("out of memory");
        return NULL;
    }
    size_t top = 0;
    for (size_t k = 0; k < n; k++) {
        size_t i = order[k];
        size_t count = child_counts[i];
        EastValue *children = east_array_new_with_capacity(elem_type, count);
        for (size_t j = top - count; j < top; j++) {
            east_array_push(children, built[j]);
            east_value_release(built[j]);
        }
        top -= count;
        EastValue *node = build(ctx, i, children);
        east_value_release(children);
        if (!node) {
            for (size_t j = 0; j < top; j++)
                east_value_release(built[j]);
            free(built);
            return NULL;
        }
        built[top++] = node;
    }
    EastValue *roots = east_array_new_with_capacity(elem_type, top);
    for (size_t j = 0; j < top; j++) {
        east_array_push(roots, built[j]);
        east_value_release(built[j]);
    }
    free(built);
    return roots;
}

ptrdiff_t east_tree_sorted_index(EastValue *collection, EastValue *key)
{
    bool is_set = collection->kind == EAST_VAL_SET;
    size_t lo = 0, hi = is_set ? east_set_len(collection) : east_dict_len(collection);
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        EastValue *at = is_set ? east_set_at(collection, mid) : east_dict_key_at(collection, mid);
        int c = east_value_compare(at, key);
        if (c == 0) return (ptrdiff_t)mid;
        if (c < 0)
            lo = mid + 1;
        else
            hi = mid;
    }
    return -1;
}

void east_tree_key_error(const char *what, EastValue *key, EastType *key_type)
{
    char *printed = east_print_value(key, key_type);
    const char *shown = printed ? printed : "?";
    size_t len = strlen("toTree: ") + strlen(what) + 1 + strlen(shown) + 1;
    char *msg = malloc(len);
    if (msg) {
        snprintf(msg, len, "toTree: %s %s", what, shown);
        east_builtin_error(msg);
        free(msg);
    } else {
        east_builtin_error("out of memory");
    }
    free(printed);
}

/* One node still to list, with its path of steps: both owned. */
typedef struct {
    EastValue *path;
    EastValue *node;
} FlattenFrame;

typedef struct {
    FlattenFrame *items;
    size_t len;
    size_t cap;
} FlattenStack;

/* Pushes a collection's entries, the last first so the first is listed next,
 * each under `prefix`'s steps (none for the roots). The collection is an
 * eager one (east_paged_hydrated): no callback runs while it is read, so its
 * entries are collected once, up front. Returns false when out of memory or
 * when the stack's size cannot be represented. */
static bool flatten_push(FlattenStack *stack, EastValue *prefix, EastValue *collection)
{
    bool dict = collection->kind == EAST_VAL_DICT;
    if (dict && !east_dict_sync(collection)) return false;
    size_t len = dict ? east_dict_len(collection) : east_array_len(collection);
    size_t depth = prefix ? east_array_len(prefix) : 0;
    size_t need;
    void *grown = stack->items;
    size_t cap = stack->cap;
    if (!east_size_add(stack->len, len, &need) ||
        !east_grow(&grown, &cap, need, sizeof(FlattenFrame)))
        return false;
    stack->items = grown;
    stack->cap = cap;
    for (size_t j = len; j-- > 0;) {
        EastValue *path = east_array_new_with_capacity(&east_null_type, depth + 1);
        if (!path) return false;
        for (size_t k = 0; k < depth; k++)
            east_array_push(path, east_array_get(prefix, k));
        if (dict) {
            east_array_push(path, east_dict_key_at(collection, j));
        } else {
            EastValue *index = east_integer((int64_t)j);
            east_array_push(path, index);
            east_value_release(index);
        }
        EastValue *node = dict ? east_dict_val_at(collection, j) : east_array_get(collection, j);
        east_value_retain(node);
        stack->items[stack->len++] = (FlattenFrame){.path = path, .node = node};
    }
    return true;
}

EastValue *east_tree_flatten(EastValue *roots, EastTreeChildrenFn children, void *ctx)
{
    static const char *names[] = {"path", "node"};
    FlattenStack stack = {0};
    EastValue *result = east_array_new(&east_null_type);
    if (!result || !flatten_push(&stack, NULL, roots)) goto oom;
    while (stack.len > 0) {
        FlattenFrame frame = stack.items[--stack.len];
        EastValue *fields[] = {frame.path, frame.node};
        EastValue *entry = east_struct_new(names, fields, 2, NULL);
        if (entry) {
            east_array_push(result, entry);
            east_value_release(entry);
        }
        EastValue *step = east_array_get(frame.path, east_array_len(frame.path) - 1);
        EastValue *own = entry ? children(ctx, frame.node, step) : NULL;
        /* Children read lazily (a paged input the callback hands back) are
         * read whole: a paged Dict is no Array, and read as one it would
         * list nothing. A failed read keeps its own error. */
        EastValue *kids = own ? east_paged_hydrated(own) : NULL;
        bool pushed = kids && flatten_push(&stack, frame.path, kids);
        if (own) east_value_release(own);
        east_value_release(frame.path);
        east_value_release(frame.node);
        if (!entry) goto oom;
        if (!kids) goto fail;
        if (!pushed) goto oom;
    }
    east_free(stack.items);
    return result;
oom:
    east_builtin_error("out of memory");
fail:
    for (size_t i = 0; i < stack.len; i++) {
        east_value_release(stack.items[i].path);
        east_value_release(stack.items[i].node);
    }
    east_free(stack.items);
    if (result) east_value_release(result);
    return NULL;
}

bool east_dict_merge_into(EastValue *into, EastValue *from, EastValue *merge_fn, EastValue *init_fn,
                          EastBuiltinCallFn call)
{
    if (from->kind != EAST_VAL_DICT) return true;
    for (size_t j = 0; j < east_dict_len(from); j++) {
        /* Read at each step: a call before it may have changed `from`, and
         * a cache that then cannot be rebuilt reads as NULL. */
        EastValue *k = east_dict_key_at(from, j);
        EastValue *v = east_dict_val_at(from, j);
        if (!k || !v) {
            east_builtin_error("out of memory");
            return false;
        }
        /* `existing` is borrowed: the call it is given to holds it. */
        EastValue *existing = NULL;
        bool found = east_dict_find(into, k, &existing);
        if (!found && !init_fn) {
            east_dict_set(into, k, v);
            continue;
        }
        east_value_retain(k);
        east_value_retain(v);
        EastValue *fresh = NULL;
        if (!found) {
            EastValue *iargs[] = {k};
            existing = fresh = call(init_fn, iargs, 1);
        }
        EastValue *merged = NULL;
        if (existing) {
            EastValue *margs[] = {existing, v, k};
            merged = call(merge_fn, margs, 3);
        }
        east_value_release(fresh);
        if (merged) {
            east_dict_set(into, k, merged);
            east_value_release(merged);
        }
        east_value_release(v);
        east_value_release(k);
        if (!merged) return false;
    }
    return true;
}

EastValue *east_flatten_result(EastValueKind kind)
{
    EastValue *result = kind == EAST_VAL_ARRAY ? east_array_new(&east_null_type)
                        : kind == EAST_VAL_SET ? east_set_new(&east_null_type)
                                               : east_dict_new(&east_null_type, &east_null_type);
    if (!result) east_builtin_error("out of memory");
    return result;
}

bool east_flatten_into(EastValue *into, EastValue *mapped, EastValue *merge_fn,
                       EastBuiltinCallFn call)
{
    EastValue *from = east_paged_hydrated(mapped);
    if (!from) return false;
    switch (into->kind) {
    case EAST_VAL_ARRAY:
        if (from->kind == EAST_VAL_ARRAY) {
            for (size_t j = 0; j < east_array_len(from); j++)
                east_array_push(into, east_array_get(from, j));
        }
        return true;
    case EAST_VAL_SET:
        if (from->kind != EAST_VAL_SET) return true;
        /* Read by position: its elements collected in order once. */
        if (!east_set_sync(from)) {
            east_builtin_error("out of memory");
            return false;
        }
        for (size_t j = 0; j < from->data.set.len; j++)
            east_set_insert(into, east_set_at(from, j));
        return true;
    default:
        return east_dict_merge_into(into, from, merge_fn, NULL, call);
    }
}

/* What borrowing walks run on this thread, and the values replaced in a
 * locked collection while they do (east_builtin_keep_replaced): one reference
 * each, let go when the last walk ends. */
static _Thread_local size_t s_borrowing = 0;
static _Thread_local EastValue **s_kept = NULL;
static _Thread_local size_t s_kept_len = 0;
static _Thread_local size_t s_kept_cap = 0;

void east_builtin_borrow_begin(void)
{
    s_borrowing++;
}

void east_builtin_borrow_end(void)
{
    if (--s_borrowing > 0 || !s_kept) return;
    EastValue **kept = s_kept;
    size_t len = s_kept_len;
    s_kept = NULL;
    s_kept_len = 0;
    s_kept_cap = 0;
    for (size_t i = 0; i < len; i++)
        east_value_release(kept[i]);
    east_free(kept);
}

bool east_builtin_keep_replaced(EastValue *container, EastValue *old)
{
    if (s_borrowing == 0 || !old || !east_value_iter_locked(container)) return true;
    void *grown = s_kept;
    size_t cap = s_kept_cap;
    if (!east_grow(&grown, &cap, s_kept_len + 1, sizeof(EastValue *))) {
        east_builtin_error("out of memory");
        return false;
    }
    s_kept = grown;
    s_kept_cap = cap;
    east_value_retain(old);
    s_kept[s_kept_len++] = old;
    return true;
}
