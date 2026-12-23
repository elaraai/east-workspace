/*
 * Set builtin functions.
 */
#include "east/builtins.h"
#include "east/compiler.h"
#include "east/serialization.h"
#include "east/values.h"
#include "key_range.h"
#include "tree.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static _Thread_local EastType *_option_ctx = NULL;

/* Element type for error messages, set by factories from type_params[0] (K) */
static _Thread_local EastType *s_set_elem_type = NULL;

/* ------------------------------------------------------------------ */
/* Helper: call a function value                                      */
/* ------------------------------------------------------------------ */
static EastValue *call_fn(EastValue *fn, EastValue **call_args, size_t nargs)
{
    EvalResult r = east_call(fn->data.function.compiled, call_args, nargs);
    if (r.status == EVAL_OK || r.status == EVAL_RETURN) return r.value;
    /* Propagate error from callback */
    if (r.error_message) {
        east_builtin_error(r.error_message);
    }
    eval_result_free(&r);
    return NULL;
}

#define ITER_GUARD_SET(s)                                                                          \
    do {                                                                                           \
        if (east_value_iter_locked(s)) {                                                           \
            east_builtin_error("Cannot modify Set during iteration");                              \
            return NULL;                                                                           \
        }                                                                                          \
    } while (0)

/* Frozen task inputs (#539): a frozen value refuses every mutating builtin
 * with the uniform cross-runtime message. Checked BEFORE the iteration guard
 * so a frozen paged value refuses without hydrating. */
#define FROZEN_GUARD(v)                                                                            \
    do {                                                                                           \
        if (east_value_frozen(v)) {                                                                \
            east_builtin_error(EAST_FROZEN_MUTATION_MSG);                                          \
            return NULL;                                                                           \
        }                                                                                          \
    } while (0)

/* --- implementations --- */

/* A paged arg that still answers from its pager (pre-hydration). The
 * trampoline forwards paged args only to the pager-served builtins. */
static inline bool arg_paged_live(const EastValue *v)
{
    return v->kind == EAST_VAL_PAGED && v->data.paged.hydrated == NULL;
}

static EastValue *set_size_impl(EastValue **args, size_t n)
{
    (void)n;
    /* A range's ends are placed at its first read (#1616); one whose ends
     * cannot be placed has no size, and says why. */
    if (arg_paged_live(args[0]) && !east_beast2_pages_prepare(args[0]->data.paged.pages))
        return NULL;
    return east_integer((int64_t)east_set_len(args[0]));
}

static EastValue *set_has_impl(EastValue **args, size_t n)
{
    (void)n;
    if (arg_paged_live(args[0])) {
        /* Take the pager path directly: east_set_has's bool contract would
         * degrade a read error (-1, message posted) to `false` — Has must
         * not answer wrongly on corrupt input. */
        int found = east_beast2_pages_get_key(args[0]->data.paged.pages, args[1], NULL);
        if (found == -1) return NULL; /* pager error already posted */
        return east_boolean(found == 1);
    }
    return east_boolean(east_set_has(args[0], args[1]));
}

static EastValue *set_insert_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_SET(args[0]);
    if (east_set_has(args[0], args[1])) {
        char *printed = east_print_value(args[1], s_set_elem_type);
        char msg[512];
        snprintf(msg, sizeof(msg), "Set already contains key %s", printed ? printed : "?");
        free(printed);
        east_builtin_error(msg);
        return NULL;
    }
    east_set_insert(args[0], args[1]);
    return east_null();
}

static EastValue *set_try_insert_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_SET(args[0]);
    bool was_new = !east_set_has(args[0], args[1]);
    east_set_insert(args[0], args[1]);
    return east_boolean(was_new);
}

static EastValue *set_delete_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_SET(args[0]);
    EastValue *s = args[0];
    EastValue *val = args[1];
    if (east_set_delete(s, val)) return east_null();
    char *printed = east_print_value(val, s_set_elem_type);
    char msg[512];
    snprintf(msg, sizeof(msg), "Set does not contain key %s", printed ? printed : "?");
    free(printed);
    east_builtin_error(msg);
    return NULL;
}

static EastValue *set_try_delete_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_SET(args[0]);
    return east_boolean(east_set_delete(args[0], args[1]));
}

static EastValue *set_clear_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_SET(args[0]);
    east_set_clear(args[0]);
    return east_null();
}

static EastValue *set_union_in_place_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_SET(args[0]);
    EastValue *a = args[0];
    EastValue *b = args[1];
    for (size_t i = 0; i < b->data.set.len; i++)
        east_set_insert(a, east_set_at(b, i));
    return east_null();
}

static EastValue *set_union_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *a = args[0];
    EastValue *b = args[1];
    EastValue *result = east_set_new(a->data.set.elem_type);
    for (size_t i = 0; i < a->data.set.len; i++)
        east_set_insert(result, east_set_at(a, i));
    for (size_t i = 0; i < b->data.set.len; i++)
        east_set_insert(result, east_set_at(b, i));
    return result;
}

static EastValue *set_intersect_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *a = args[0];
    EastValue *b = args[1];
    EastValue *result = east_set_new(a->data.set.elem_type);
    for (size_t i = 0; i < a->data.set.len; i++) {
        if (east_set_has(b, east_set_at(a, i))) east_set_insert(result, east_set_at(a, i));
    }
    return result;
}

static EastValue *set_diff_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *a = args[0];
    EastValue *b = args[1];
    EastValue *result = east_set_new(a->data.set.elem_type);
    for (size_t i = 0; i < a->data.set.len; i++) {
        if (!east_set_has(b, east_set_at(a, i))) east_set_insert(result, east_set_at(a, i));
    }
    return result;
}

static EastValue *set_sym_diff_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *a = args[0];
    EastValue *b = args[1];
    EastValue *result = east_set_new(a->data.set.elem_type);
    for (size_t i = 0; i < a->data.set.len; i++) {
        if (!east_set_has(b, east_set_at(a, i))) east_set_insert(result, east_set_at(a, i));
    }
    for (size_t i = 0; i < b->data.set.len; i++) {
        if (!east_set_has(a, east_set_at(b, i))) east_set_insert(result, east_set_at(b, i));
    }
    return result;
}

static EastValue *set_is_subset_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *a = args[0];
    EastValue *b = args[1];
    for (size_t i = 0; i < a->data.set.len; i++) {
        if (!east_set_has(b, east_set_at(a, i))) return east_boolean(false);
    }
    return east_boolean(true);
}

static EastValue *set_is_disjoint_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *a = args[0];
    EastValue *b = args[1];
    for (size_t i = 0; i < a->data.set.len; i++) {
        if (east_set_has(b, east_set_at(a, i))) return east_boolean(false);
    }
    return east_boolean(true);
}

static EastValue *set_copy_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *result = east_set_new(s->data.set.elem_type);
    for (size_t i = 0; i < s->data.set.len; i++)
        east_set_insert(result, east_set_at(s, i));
    return result;
}

static EastValue *set_generate_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t count = args[0]->data.integer;
    EastValue *gen_fn = args[1];
    EastValue *validate_fn = args[2];
    EastValue *result = east_set_new(&east_null_type);
    for (int64_t i = 0; i < count; i++) {
        EastValue *idx = east_integer(i);
        EastValue *call_args[] = {idx};
        EastValue *elem = call_fn(gen_fn, call_args, 1);
        if (!elem) {
            east_value_release(idx);
            east_value_release(result);
            return NULL;
        }
        if (east_set_has(result, elem)) {
            EastValue *vargs[] = {elem};
            EastValue *vr = call_fn(validate_fn, vargs, 1);
            if (!vr) {
                east_value_release(elem);
                east_value_release(idx);
                east_value_release(result);
                return NULL;
            }
            east_value_release(vr);
        }
        east_set_insert(result, elem);
        east_value_release(elem);
        east_value_release(idx);
    }
    return result;
}

static EastValue *set_for_each_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    s->iter_lock++;
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EvalResult r = east_call(fn->data.function.compiled, call_args, 1);
        if (r.status != EVAL_OK && r.status != EVAL_RETURN) {
            s->iter_lock--;
            if (r.error_message) east_builtin_error(r.error_message);
            eval_result_free(&r);
            return NULL;
        }
        if (r.value) east_value_release(r.value);
    }
    s->iter_lock--;
    return east_null();
}

static EastValue *set_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_dict_new(s->data.set.elem_type, &east_null_type);
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EastValue *val = call_fn(fn, call_args, 1);
        if (!val) {
            east_value_release(result);
            return NULL;
        }
        east_dict_set(result, east_set_at(s, i), val);
        east_value_release(val);
    }
    return result;
}

static EastValue *set_filter_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_set_new(s->data.set.elem_type);
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EastValue *pred = call_fn(fn, call_args, 1);
        if (!pred) {
            east_value_release(result);
            return NULL;
        }
        if (pred->data.boolean) east_set_insert(result, east_set_at(s, i));
        east_value_release(pred);
    }
    return result;
}

static EastValue *set_filter_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_dict_new(s->data.set.elem_type, &east_null_type);
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EastValue *opt = call_fn(fn, call_args, 1);
        if (!opt) {
            east_value_release(result);
            return NULL;
        }
        if (opt->kind == EAST_VAL_VARIANT && strcmp(east_variant_case_name(opt), "some") == 0)
            east_dict_set(result, east_set_at(s, i), opt->data.variant.value);
        east_value_release(opt);
    }
    return result;
}

static EastValue *set_first_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EastValue *opt = call_fn(fn, call_args, 1);
        if (!opt) return NULL;
        if (opt->kind == EAST_VAL_VARIANT && strcmp(east_variant_case_name(opt), "some") == 0)
            return opt;
        east_value_release(opt);
    }
    return east_variant_new("none", east_null(), _option_ctx);
}

static EastValue *set_map_reduce_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *map_fn = args[1];
    EastValue *reduce_fn = args[2];
    if (s->data.set.len == 0) {
        east_builtin_error("Cannot reduce empty set with no initial value");
        return NULL;
    }
    EastValue *margs0[] = {east_set_at(s, 0)};
    EastValue *acc = call_fn(map_fn, margs0, 1);
    if (!acc) return NULL;
    for (size_t i = 1; i < s->data.set.len; i++) {
        EastValue *margs[] = {east_set_at(s, i)};
        EastValue *mapped = call_fn(map_fn, margs, 1);
        if (!mapped) {
            east_value_release(acc);
            return NULL;
        }
        EastValue *rargs[] = {acc, mapped};
        EastValue *new_acc = call_fn(reduce_fn, rargs, 2);
        east_value_release(acc);
        east_value_release(mapped);
        if (!new_acc) return NULL;
        acc = new_acc;
    }
    return acc;
}

static EastValue *set_reduce_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    EastValue *initial = args[2];
    east_value_retain(initial);
    EastValue *acc = initial;
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {acc, east_set_at(s, i)};
        EastValue *new_acc = call_fn(fn, call_args, 2);
        east_value_release(acc);
        if (!new_acc) return NULL;
        acc = new_acc;
    }
    return acc;
}

/* SetScan (set, fn, initial) -> array of running accumulators, one per
 * element in East order; seed not emitted, empty in -> empty out. */
static EastValue *set_scan_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    EastValue *initial = args[2];
    EastValue *result = east_array_new(&east_null_type);
    east_value_retain(initial);
    EastValue *acc = initial;
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {acc, east_set_at(s, i)};
        EastValue *new_acc = call_fn(fn, call_args, 2);
        east_value_release(acc);
        if (!new_acc) {
            east_value_release(result);
            return NULL;
        }
        acc = new_acc;
        east_array_push(result, acc);
    }
    east_value_release(acc);
    return result;
}

static EastValue *set_to_array_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_array_new(s->data.set.elem_type);
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EastValue *mapped = call_fn(fn, call_args, 1);
        if (!mapped) {
            east_value_release(result);
            return NULL;
        }
        east_array_push(result, mapped);
        east_value_release(mapped);
    }
    return result;
}

static EastValue *set_to_set_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_set_new(&east_null_type);
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EastValue *mapped = call_fn(fn, call_args, 1);
        if (!mapped) {
            east_value_release(result);
            return NULL;
        }
        east_set_insert(result, mapped);
        east_value_release(mapped);
    }
    return result;
}

static EastValue *set_to_dict_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *key_fn = args[1];
    EastValue *value_fn = args[2];
    EastValue *merge_fn = args[3];
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *elem = east_set_at(s, i);
        EastValue *kargs[] = {elem};
        EastValue *key = call_fn(key_fn, kargs, 1);
        if (!key) {
            east_value_release(result);
            return NULL;
        }
        EastValue *vargs[] = {elem};
        EastValue *val = call_fn(value_fn, vargs, 1);
        if (!val) {
            east_value_release(key);
            east_value_release(result);
            return NULL;
        }
        EastValue *existing = NULL;
        if (east_dict_find(result, key, &existing)) {
            EastValue *margs[] = {existing, val, key};
            EastValue *merged = call_fn(merge_fn, margs, 3);
            if (!merged) {
                east_value_release(key);
                east_value_release(val);
                east_value_release(result);
                return NULL;
            }
            east_dict_set(result, key, merged);
            east_value_release(merged);
        } else {
            east_dict_set(result, key, val);
        }
        east_value_release(key);
        east_value_release(val);
    }
    return result;
}

static EastValue *set_flatten_to_array_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_array_new(&east_null_type);
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EastValue *mapped = call_fn(fn, call_args, 1);
        if (!mapped) {
            east_value_release(result);
            return NULL;
        }
        if (mapped->kind == EAST_VAL_ARRAY) {
            for (size_t j = 0; j < east_array_len(mapped); j++)
                east_array_push(result, east_array_get(mapped, j));
        }
        east_value_release(mapped);
    }
    return result;
}

static EastValue *set_flatten_to_set_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_set_new(&east_null_type);
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EastValue *mapped = call_fn(fn, call_args, 1);
        if (!mapped) {
            east_value_release(result);
            return NULL;
        }
        if (mapped->kind == EAST_VAL_SET) {
            for (size_t j = 0; j < mapped->data.set.len; j++)
                east_set_insert(result, east_set_at(mapped, j));
        }
        east_value_release(mapped);
    }
    return result;
}

static EastValue *set_flatten_to_dict_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *fn = args[1];
    EastValue *merge_fn = args[2];
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EastValue *mapped = call_fn(fn, call_args, 1);
        if (!mapped) {
            east_value_release(result);
            return NULL;
        }
        if (mapped->kind == EAST_VAL_DICT) {
            for (size_t j = 0; j < mapped->data.dict.len; j++) {
                EastValue *k = east_dict_key_at(mapped, j);
                EastValue *v = east_dict_val_at(mapped, j);
                EastValue *existing = NULL;
                if (east_dict_find(result, k, &existing)) {
                    EastValue *margs[] = {existing, v, k};
                    EastValue *merged = call_fn(merge_fn, margs, 3);
                    if (!merged) {
                        east_value_release(mapped);
                        east_value_release(result);
                        return NULL;
                    }
                    east_dict_set(result, k, merged);
                    east_value_release(merged);
                } else {
                    east_dict_set(result, k, v);
                }
            }
        }
        east_value_release(mapped);
    }
    return result;
}

static EastValue *set_group_fold_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *s = args[0];
    EastValue *key_fn = args[1];
    EastValue *init_fn = args[2];
    EastValue *fold_fn = args[3];
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    for (size_t i = 0; i < s->data.set.len; i++) {
        EastValue *elem = east_set_at(s, i);
        EastValue *kargs[] = {elem};
        EastValue *key = call_fn(key_fn, kargs, 1);
        if (!key) {
            east_value_release(result);
            return NULL;
        }
        EastValue *acc = NULL;
        if (!east_dict_find(result, key, &acc)) {
            EastValue *iargs[] = {key};
            EastValue *init = call_fn(init_fn, iargs, 1);
            if (!init) {
                east_value_release(key);
                east_value_release(result);
                return NULL;
            }
            east_dict_set(result, key, init);
            east_value_release(init);
            acc = east_dict_get(result, key);
        }
        EastValue *fargs[] = {acc, elem};
        EastValue *new_acc = call_fn(fold_fn, fargs, 2);
        if (!new_acc) {
            east_value_release(key);
            east_value_release(result);
            return NULL;
        }
        east_dict_set(result, key, new_acc);
        east_value_release(new_acc);
        east_value_release(key);
    }
    return result;
}

/* SetToTree (set, parent_fn, build_fn) -> Array<N> (#948). An element is its
 * own key. K and N are set by the factory immediately before the impl runs;
 * the impl copies them before its first callback, which may run another
 * toTree. */
static _Thread_local EastType *s_set_tree_key_type = NULL;
static _Thread_local EastType *s_set_tree_node_type = NULL;

typedef struct {
    EastValue *set;
    EastValue *build_fn;
} SetTreeBuild;

static EastValue *set_tree_build(void *ctx, size_t i, EastValue *children)
{
    SetTreeBuild *b = ctx;
    EastValue *call_args[] = {east_set_at(b->set, i), children};
    return call_fn(b->build_fn, call_args, 2);
}

static EastValue *set_to_tree_impl(EastValue **args, size_t n)
{
    (void)n;
    EastType *key_type = s_set_tree_key_type;
    EastType *node_type = s_set_tree_node_type;
    EastValue *s = args[0];
    EastValue *parent_fn = args[1];
    EastValue *build_fn = args[2];
    size_t len = east_set_len(s);
    EastValue *result = NULL;
    ptrdiff_t *parents = malloc((len + 1) * sizeof(ptrdiff_t));
    size_t *order = malloc((len + 1) * sizeof(size_t));
    size_t *child_counts = malloc((len + 1) * sizeof(size_t));
    if (!parents || !order || !child_counts) {
        east_builtin_error("out of memory");
        goto done;
    }
    s->iter_lock++;
    for (size_t i = 0; i < len; i++) {
        EastValue *call_args[] = {east_set_at(s, i)};
        EastValue *parent = call_fn(parent_fn, call_args, 1);
        if (!parent) goto unlock;
        parents[i] = strcmp(east_variant_case_name(parent), "some") == 0
                         ? east_tree_sorted_index(s, parent->data.variant.value)
                         : -1;
        east_value_release(parent);
    }
    ptrdiff_t cycle;
    if (!east_tree_order(parents, len, order, child_counts, &cycle)) {
        east_builtin_error("out of memory");
        goto unlock;
    }
    if (cycle >= 0) {
        east_tree_key_error("cycle through key", east_set_at(s, (size_t)cycle), key_type);
        goto unlock;
    }
    SetTreeBuild b = {.set = s, .build_fn = build_fn};
    result = east_tree_build(order, child_counts, len, node_type, set_tree_build, &b);
unlock:
    s->iter_lock--;
done:
    free(parents);
    free(order);
    free(child_counts);
    return result;
}

/* --- factory functions --- */

static BuiltinImpl set_generate_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_generate_impl;
}
static BuiltinImpl set_size_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_size_impl;
}
static BuiltinImpl set_has_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_has_impl;
}
/* Factories that need elem type for error messages capture tp[0] (K) */
#define SET_ELEM_FACTORY(name, impl)                                                               \
    static BuiltinImpl name(EastType **tp, size_t ntp)                                             \
    {                                                                                              \
        if (ntp > 0 && tp[0]) s_set_elem_type = tp[0];                                             \
        return impl;                                                                               \
    }
SET_ELEM_FACTORY(set_insert_factory, set_insert_impl)
SET_ELEM_FACTORY(set_delete_factory, set_delete_impl)
#undef SET_ELEM_FACTORY
static BuiltinImpl set_try_insert_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_try_insert_impl;
}
static BuiltinImpl set_try_delete_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_try_delete_impl;
}
static BuiltinImpl set_clear_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_clear_impl;
}
static BuiltinImpl set_union_in_place_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_union_in_place_impl;
}
static BuiltinImpl set_union_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_union_impl;
}
static BuiltinImpl set_intersect_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_intersect_impl;
}
static BuiltinImpl set_diff_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_diff_impl;
}
static BuiltinImpl set_sym_diff_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_sym_diff_impl;
}
static BuiltinImpl set_is_subset_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_is_subset_impl;
}
static BuiltinImpl set_is_disjoint_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_is_disjoint_impl;
}
static BuiltinImpl set_copy_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_copy_impl;
}
static BuiltinImpl set_for_each_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_for_each_impl;
}
static BuiltinImpl set_map_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_map_impl;
}
static BuiltinImpl set_filter_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_filter_impl;
}
static BuiltinImpl set_filter_map_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_filter_map_impl;
}
static BuiltinImpl set_first_map_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    /* Return type is Option<V> — we don't have V here, leave _option_ctx as-is from prior factory
     */
    return set_first_map_impl;
}
static BuiltinImpl set_map_reduce_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_map_reduce_impl;
}
static BuiltinImpl set_reduce_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_reduce_impl;
}
static BuiltinImpl set_scan_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_scan_impl;
}
static BuiltinImpl set_to_array_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_to_array_impl;
}
static BuiltinImpl set_to_set_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_to_set_impl;
}
static BuiltinImpl set_to_dict_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_to_dict_impl;
}
static BuiltinImpl set_flatten_to_array_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_flatten_to_array_impl;
}
static BuiltinImpl set_flatten_to_set_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_flatten_to_set_impl;
}
static BuiltinImpl set_flatten_to_dict_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_flatten_to_dict_impl;
}
static BuiltinImpl set_group_fold_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return set_group_fold_impl;
}

static BuiltinImpl set_to_tree_factory(EastType **tp, size_t ntp)
{
    /* tp = [K, N] */
    s_set_tree_key_type = ntp > 0 ? tp[0] : NULL;
    s_set_tree_node_type = ntp > 1 ? tp[1] : NULL;
    return set_to_tree_impl;
}

/* SetRange [K, F, T] and SetPrefix [K, P]: a key range (#1616), the same
 * builtins a Dict's are — key_range.h. */
static BuiltinImpl set_range_factory(EastType **tp, size_t ntp)
{
    return east_key_range_builtin(ntp > 0 ? tp[0] : NULL, ntp > 1 ? tp[1] : NULL,
                                  ntp > 2 ? tp[2] : NULL);
}

static BuiltinImpl set_prefix_factory(EastType **tp, size_t ntp)
{
    return east_key_prefix_builtin(ntp > 0 ? tp[0] : NULL, ntp > 1 ? tp[1] : NULL);
}

/* SetMinKey and SetMaxKey [K]: the ends of the order, the same builtins a
 * Dict's are — key_range.h. */
static BuiltinImpl set_min_key_factory(EastType **tp, size_t ntp)
{
    return east_end_key_builtin(ntp > 0 ? tp[0] : NULL, false);
}

static BuiltinImpl set_max_key_factory(EastType **tp, size_t ntp)
{
    return east_end_key_builtin(ntp > 0 ? tp[0] : NULL, true);
}

/* --- registration --- */

void east_register_set_builtins(BuiltinRegistry *reg)
{
    builtin_registry_register(reg, "SetGenerate", set_generate_factory);
    builtin_registry_register(reg, "SetSize", set_size_factory);
    builtin_registry_register(reg, "SetHas", set_has_factory);
    builtin_registry_register(reg, "SetInsert", set_insert_factory);
    builtin_registry_register(reg, "SetTryInsert", set_try_insert_factory);
    builtin_registry_register(reg, "SetDelete", set_delete_factory);
    builtin_registry_register(reg, "SetTryDelete", set_try_delete_factory);
    builtin_registry_register(reg, "SetClear", set_clear_factory);
    builtin_registry_register(reg, "SetUnionInPlace", set_union_in_place_factory);
    builtin_registry_register(reg, "SetUnion", set_union_factory);
    builtin_registry_register(reg, "SetIntersect", set_intersect_factory);
    builtin_registry_register(reg, "SetDiff", set_diff_factory);
    builtin_registry_register(reg, "SetSymDiff", set_sym_diff_factory);
    builtin_registry_register(reg, "SetIsSubset", set_is_subset_factory);
    builtin_registry_register(reg, "SetIsDisjoint", set_is_disjoint_factory);
    builtin_registry_register(reg, "SetCopy", set_copy_factory);
    builtin_registry_register(reg, "SetRange", set_range_factory);
    builtin_registry_register(reg, "SetPrefix", set_prefix_factory);
    builtin_registry_register(reg, "SetMinKey", set_min_key_factory);
    builtin_registry_register(reg, "SetMaxKey", set_max_key_factory);
    builtin_registry_register(reg, "SetForEach", set_for_each_factory);
    builtin_registry_register(reg, "SetMap", set_map_factory);
    builtin_registry_register(reg, "SetFilter", set_filter_factory);
    builtin_registry_register(reg, "SetFilterMap", set_filter_map_factory);
    builtin_registry_register(reg, "SetFirstMap", set_first_map_factory);
    builtin_registry_register(reg, "SetMapReduce", set_map_reduce_factory);
    builtin_registry_register(reg, "SetReduce", set_reduce_factory);
    builtin_registry_register(reg, "SetScan", set_scan_factory);
    builtin_registry_register(reg, "SetToArray", set_to_array_factory);
    builtin_registry_register(reg, "SetToSet", set_to_set_factory);
    builtin_registry_register(reg, "SetToDict", set_to_dict_factory);
    builtin_registry_register(reg, "SetFlattenToArray", set_flatten_to_array_factory);
    builtin_registry_register(reg, "SetFlattenToSet", set_flatten_to_set_factory);
    builtin_registry_register(reg, "SetFlattenToDict", set_flatten_to_dict_factory);
    builtin_registry_register(reg, "SetGroupFold", set_group_fold_factory);
    builtin_registry_register(reg, "SetToTree", set_to_tree_factory);
}
