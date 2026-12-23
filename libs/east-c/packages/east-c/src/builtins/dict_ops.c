/*
 * Dict builtin functions.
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

/* Key type for error messages, set by factories from type_params[0] (K) */
static _Thread_local EastType *s_dict_key_type = NULL;
static _Thread_local EastType *_option_ctx = NULL;
static EastType *_make_option_type(EastType *inner)
{
    const char *names[] = {"none", "some"};
    EastType *types[] = {&east_null_type, inner};
    return east_variant_type(names, types, 2);
}

/* Helper: format a "Dict does not contain key <key>" error message */
static void dict_key_not_found_error(EastValue *key)
{
    char *printed = east_print_value(key, s_dict_key_type);
    char msg[512];
    snprintf(msg, sizeof(msg), "Dict does not contain key %s", printed ? printed : "?");
    free(printed);
    east_builtin_error(msg);
}

/* Helper: format a "Dict already contains key <key>" error message */
static void dict_key_already_exists_error(EastValue *key)
{
    char *printed = east_print_value(key, s_dict_key_type);
    char msg[512];
    snprintf(msg, sizeof(msg), "Dict already contains key %s", printed ? printed : "?");
    free(printed);
    east_builtin_error(msg);
}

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

#define ITER_GUARD_DICT(d)                                                                         \
    do {                                                                                           \
        if (east_value_iter_locked(d)) {                                                           \
            east_builtin_error("Cannot modify Dict during iteration");                             \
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
 * trampoline forwards paged args only to the pager-served builtins; these
 * branches keep a keyed read at one decoded segment. */
static inline bool arg_paged_live(const EastValue *v)
{
    return v->kind == EAST_VAL_PAGED && v->data.paged.hydrated == NULL;
}

static EastValue *dict_size_impl(EastValue **args, size_t n)
{
    (void)n;
    /* A range's ends are placed at its first read (#1616); one whose ends
     * cannot be placed has no size, and says why. */
    if (arg_paged_live(args[0]) && !east_beast2_pages_prepare(args[0]->data.paged.pages))
        return NULL;
    return east_integer((int64_t)east_dict_len(args[0]));
}

static EastValue *dict_has_impl(EastValue **args, size_t n)
{
    (void)n;
    if (arg_paged_live(args[0])) {
        /* Take the pager path directly: east_dict_has's bool contract would
         * degrade a read error (-1, message posted) to `false` — Get
         * propagates it, and Has must not answer wrongly on corrupt input. */
        int found = east_beast2_pages_get_key(args[0]->data.paged.pages, args[1], NULL);
        if (found == -1) return NULL; /* pager error already posted */
        return east_boolean(found == 1);
    }
    return east_boolean(east_dict_has(args[0], args[1]));
}

static EastValue *dict_get_impl(EastValue **args, size_t n)
{
    (void)n;
    if (arg_paged_live(args[0])) {
        EastValue *v = NULL;
        int found = east_beast2_pages_get_key(args[0]->data.paged.pages, args[1], &v);
        if (found == 1) return v; /* retained by the pager */
        if (found == 0) dict_key_not_found_error(args[1]);
        return NULL; /* -1: pager error already posted */
    }
    EastValue *v = NULL;
    if (!east_dict_find(args[0], args[1], &v)) {
        dict_key_not_found_error(args[1]);
        return NULL;
    }
    if (v) east_value_retain(v);
    return v;
}

static EastValue *dict_get_or_default_impl(EastValue **args, size_t n)
{
    (void)n;
    if (arg_paged_live(args[0])) {
        EastValue *v = NULL;
        int found = east_beast2_pages_get_key(args[0]->data.paged.pages, args[1], &v);
        if (found == 1) return v;
        if (found == -1) return NULL;
        EastValue *call_args[] = {args[1]};
        return call_fn(args[2], call_args, 1);
    }
    EastValue *v = NULL;
    if (east_dict_find(args[0], args[1], &v)) {
        if (v) east_value_retain(v);
        return v;
    }
    EastValue *call_args[] = {args[1]};
    return call_fn(args[2], call_args, 1);
}

static EastValue *dict_try_get_impl(EastValue **args, size_t n)
{
    (void)n;
    if (arg_paged_live(args[0])) {
        EastValue *val = NULL;
        int found = east_beast2_pages_get_key(args[0]->data.paged.pages, args[1], &val);
        if (found == -1) return NULL;
        if (found == 1) {
            EastValue *opt = east_variant_new("some", val, _option_ctx);
            east_value_release(val);
            return opt;
        }
        return east_variant_new("none", east_null(), _option_ctx);
    }
    EastValue *val = NULL;
    if (east_dict_find(args[0], args[1], &val)) {
        return east_variant_new("some", val, _option_ctx);
    }
    return east_variant_new("none", east_null(), _option_ctx);
}

static EastValue *dict_insert_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_DICT(args[0]);
    if (east_dict_has(args[0], args[1])) {
        dict_key_already_exists_error(args[1]);
        return NULL;
    }
    east_dict_set(args[0], args[1], args[2]);
    return east_null();
}

static EastValue *dict_get_or_insert_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_DICT(args[0]);
    EastValue *v = NULL;
    if (east_dict_find(args[0], args[1], &v)) {
        if (v) east_value_retain(v);
        return v;
    }
    EastValue *call_args[] = {args[1]};
    EastValue *val = call_fn(args[2], call_args, 1);
    if (!val) return NULL;
    east_dict_set(args[0], args[1], val);
    return val;
}

static EastValue *dict_insert_or_update_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_DICT(args[0]);
    EastValue *d = args[0];
    EastValue *key = args[1];
    EastValue *value = args[2];
    EastValue *merge_fn = args[3];
    EastValue *existing = NULL;
    if (east_dict_find(d, key, &existing)) {
        EastValue *margs[] = {existing, value, key};
        EastValue *merged = call_fn(merge_fn, margs, 3);
        if (!merged) return NULL;
        east_dict_set(d, key, merged);
        east_value_release(merged);
    } else {
        east_dict_set(d, key, value);
    }
    return east_null();
}

static EastValue *dict_update_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    if (!east_dict_has(args[0], args[1])) {
        dict_key_not_found_error(args[1]);
        return NULL;
    }
    east_dict_set(args[0], args[1], args[2]);
    return east_null();
}

static EastValue *dict_swap_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    EastValue *old = NULL;
    if (!east_dict_find(args[0], args[1], &old)) {
        dict_key_not_found_error(args[1]);
        return NULL;
    }
    east_value_retain(old);
    east_dict_set(args[0], args[1], args[2]);
    return old;
}

static EastValue *dict_merge_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_DICT(args[0]);
    /* args: d, key, value, merge_fn, initial_fn */
    EastValue *d = args[0];
    EastValue *key = args[1];
    EastValue *value = args[2];
    EastValue *merge_fn = args[3];
    EastValue *initial_fn = args[4];
    EastValue *existing = NULL;
    bool existing_owned = false;
    if (!east_dict_find(d, key, &existing)) {
        EastValue *iargs[] = {key};
        existing = call_fn(initial_fn, iargs, 1);
        if (!existing) return NULL; /* initial_fn threw */
        existing_owned = true;
    }
    EastValue *margs[] = {existing, value, key};
    EastValue *merged = call_fn(merge_fn, margs, 3);
    if (existing_owned) east_value_release(existing);
    if (!merged) return NULL; /* merge_fn threw */
    east_dict_set(d, key, merged);
    east_value_release(merged);
    return east_null();
}

static EastValue *dict_delete_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_DICT(args[0]);
    EastValue *d = args[0];
    EastValue *key = args[1];
    if (east_dict_delete(d, key)) return east_null();
    dict_key_not_found_error(key);
    return NULL;
}

static EastValue *dict_try_delete_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_DICT(args[0]);
    EastValue *d = args[0];
    EastValue *key = args[1];
    return east_boolean(east_dict_delete(d, key));
}

static EastValue *dict_pop_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_DICT(args[0]);
    EastValue *d = args[0];
    EastValue *key = args[1];
    EastValue *val = east_dict_pop(d, key);
    if (val) return val;
    dict_key_not_found_error(key);
    return NULL;
}

static EastValue *dict_clear_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_DICT(args[0]);
    east_dict_clear(args[0]);
    return east_null();
}

static EastValue *dict_union_in_place_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_DICT(args[0]);
    EastValue *d = args[0];
    EastValue *other = args[1];
    EastValue *merge_fn = args[2];
    for (size_t i = 0; i < other->data.dict.len; i++) {
        EastValue *k = east_dict_key_at(other, i);
        EastValue *v = east_dict_val_at(other, i);
        EastValue *existing = NULL;
        if (east_dict_find(d, k, &existing)) {
            EastValue *margs[] = {existing, v, k};
            EastValue *merged = call_fn(merge_fn, margs, 3);
            if (!merged) return NULL; /* merge_fn threw */
            east_dict_set(d, k, merged);
            east_value_release(merged);
        } else {
            east_dict_set(d, k, v);
        }
    }
    return east_null();
}

static EastValue *dict_merge_all_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_DICT(args[0]);
    EastValue *d = args[0];
    EastValue *other = args[1];
    EastValue *merge_fn = args[2];
    EastValue *default_fn = args[3];
    for (size_t i = 0; i < other->data.dict.len; i++) {
        EastValue *k = east_dict_key_at(other, i);
        EastValue *v = east_dict_val_at(other, i);
        EastValue *existing = NULL;
        bool existing_owned = false;
        if (!east_dict_find(d, k, &existing)) {
            EastValue *dargs[] = {k};
            existing = call_fn(default_fn, dargs, 1);
            if (!existing) return NULL; /* default_fn threw */
            existing_owned = true;
        }
        EastValue *margs[] = {existing, v, k};
        EastValue *merged = call_fn(merge_fn, margs, 3);
        if (existing_owned) east_value_release(existing);
        if (!merged) return NULL; /* merge_fn threw */
        east_dict_set(d, k, merged);
        east_value_release(merged);
    }
    return east_null();
}

static EastValue *dict_keys_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *result = east_set_new(d->data.dict.key_type);
    for (size_t i = 0; i < d->data.dict.len; i++)
        east_set_insert(result, east_dict_key_at(d, i));
    return result;
}

static EastValue *dict_get_keys_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *keys_set = args[1];
    EastValue *default_fn = args[2];
    EastValue *result = east_dict_new(d->data.dict.key_type, d->data.dict.val_type);
    for (size_t i = 0; i < keys_set->data.set.len; i++) {
        EastValue *k = east_set_at(keys_set, i);
        EastValue *found = NULL;
        if (east_dict_find(d, k, &found)) {
            east_dict_set(result, k, found);
        } else {
            EastValue *dargs[] = {k};
            EastValue *def = call_fn(default_fn, dargs, 1);
            if (!def) {
                east_value_release(result);
                return NULL;
            }
            east_dict_set(result, k, def);
            east_value_release(def);
        }
    }
    return result;
}

static EastValue *dict_generate_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t count = args[0]->data.integer;
    EastValue *key_fn = args[1];
    EastValue *value_fn = args[2];
    EastValue *merge_fn = args[3];
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    for (int64_t i = 0; i < count; i++) {
        EastValue *idx = east_integer(i);
        EastValue *kargs[] = {idx};
        EastValue *key = call_fn(key_fn, kargs, 1);
        if (!key) {
            east_value_release(idx);
            east_value_release(result);
            return NULL;
        }
        EastValue *vargs[] = {idx};
        EastValue *val = call_fn(value_fn, vargs, 1);
        if (!val) {
            east_value_release(key);
            east_value_release(idx);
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
                east_value_release(idx);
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
        east_value_release(idx);
    }
    return result;
}

static EastValue *dict_copy_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *result = east_dict_new(d->data.dict.key_type, d->data.dict.val_type);
    for (size_t i = 0; i < d->data.dict.len; i++)
        east_dict_set(result, east_dict_key_at(d, i), east_dict_val_at(d, i));
    return result;
}

static EastValue *dict_for_each_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    d->iter_lock++;
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *ret = call_fn(fn, call_args, 2);
        if (!ret) {
            d->iter_lock--;
            return NULL;
        }
        east_value_release(ret);
    }
    d->iter_lock--;
    return east_null();
}

static EastValue *dict_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_dict_new(d->data.dict.key_type, &east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *val = call_fn(fn, call_args, 2);
        if (!val) {
            east_value_release(result);
            return NULL;
        }
        east_dict_set(result, east_dict_key_at(d, i), val);
        east_value_release(val);
    }
    return result;
}

static EastValue *dict_filter_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_dict_new(d->data.dict.key_type, d->data.dict.val_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *pred = call_fn(fn, call_args, 2);
        if (!pred) {
            east_value_release(result);
            return NULL;
        }
        if (pred->data.boolean)
            east_dict_set(result, east_dict_key_at(d, i), east_dict_val_at(d, i));
        east_value_release(pred);
    }
    return result;
}

static EastValue *dict_filter_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_dict_new(d->data.dict.key_type, &east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *opt = call_fn(fn, call_args, 2);
        if (!opt) {
            east_value_release(result);
            return NULL;
        }
        if (opt->kind == EAST_VAL_VARIANT && strcmp(east_variant_case_name(opt), "some") == 0)
            east_dict_set(result, east_dict_key_at(d, i), opt->data.variant.value);
        east_value_release(opt);
    }
    return result;
}

static EastValue *dict_first_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *opt = call_fn(fn, call_args, 2);
        if (!opt) return NULL;
        if (opt->kind == EAST_VAL_VARIANT && strcmp(east_variant_case_name(opt), "some") == 0)
            return opt;
        east_value_release(opt);
    }
    return east_variant_new("none", east_null(), _option_ctx);
}

static EastValue *dict_map_reduce_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *map_fn = args[1];
    EastValue *reduce_fn = args[2];
    if (d->data.dict.len == 0) {
        east_builtin_error("Cannot reduce empty dictionary with no initial value");
        return NULL;
    }
    EastValue *margs0[] = {east_dict_val_at(d, 0), east_dict_key_at(d, 0)};
    EastValue *acc = call_fn(map_fn, margs0, 2);
    if (!acc) return NULL;
    for (size_t i = 1; i < d->data.dict.len; i++) {
        EastValue *margs[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *mapped = call_fn(map_fn, margs, 2);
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

static EastValue *dict_reduce_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *initial = args[2];
    east_value_retain(initial);
    EastValue *acc = initial;
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {acc, east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *new_acc = call_fn(fn, call_args, 3);
        east_value_release(acc);
        if (!new_acc) return NULL;
        acc = new_acc;
    }
    return acc;
}

/* DictScan (dict, fn, initial) -> array of running accumulators, one per
 * entry in key order; seed not emitted, empty in -> empty out. */
static EastValue *dict_scan_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *initial = args[2];
    EastValue *result = east_array_new(&east_null_type);
    east_value_retain(initial);
    EastValue *acc = initial;
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {acc, east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *new_acc = call_fn(fn, call_args, 3);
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

static EastValue *dict_to_array_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_array_new(&east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *val = call_fn(fn, call_args, 2);
        if (!val) {
            east_value_release(result);
            return NULL;
        }
        east_array_push(result, val);
        east_value_release(val);
    }
    return result;
}

static EastValue *dict_to_set_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_set_new(&east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *val = call_fn(fn, call_args, 2);
        if (!val) {
            east_value_release(result);
            return NULL;
        }
        east_set_insert(result, val);
        east_value_release(val);
    }
    return result;
}

static EastValue *dict_to_dict_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *key_fn = args[1];
    EastValue *value_fn = args[2];
    EastValue *merge_fn = args[3];
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *v = east_dict_val_at(d, i);
        EastValue *k = east_dict_key_at(d, i);
        EastValue *kargs[] = {v, k};
        EastValue *new_key = call_fn(key_fn, kargs, 2);
        if (!new_key) {
            east_value_release(result);
            return NULL;
        }
        EastValue *vargs[] = {v, k};
        EastValue *new_val = call_fn(value_fn, vargs, 2);
        if (!new_val) {
            east_value_release(new_key);
            east_value_release(result);
            return NULL;
        }
        EastValue *existing = NULL;
        if (east_dict_find(result, new_key, &existing)) {
            EastValue *margs[] = {existing, new_val, new_key};
            EastValue *merged = call_fn(merge_fn, margs, 3);
            if (!merged) {
                east_value_release(new_key);
                east_value_release(new_val);
                east_value_release(result);
                return NULL;
            }
            east_dict_set(result, new_key, merged);
            east_value_release(merged);
        } else {
            east_dict_set(result, new_key, new_val);
        }
        east_value_release(new_key);
        east_value_release(new_val);
    }
    return result;
}

static EastValue *dict_flatten_to_array_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_array_new(&east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *mapped = call_fn(fn, call_args, 2);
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

static EastValue *dict_flatten_to_set_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *result = east_set_new(&east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *mapped = call_fn(fn, call_args, 2);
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

static EastValue *dict_flatten_to_dict_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *merge_fn = args[2];
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *mapped = call_fn(fn, call_args, 2);
        if (!mapped) {
            east_value_release(result);
            return NULL;
        }
        if (mapped->kind == EAST_VAL_DICT) {
            for (size_t j = 0; j < mapped->data.dict.len; j++) {
                EastValue *mk = east_dict_key_at(mapped, j);
                EastValue *mv = east_dict_val_at(mapped, j);
                EastValue *existing = NULL;
                if (east_dict_find(result, mk, &existing)) {
                    EastValue *margs[] = {existing, mv, mk};
                    EastValue *merged = call_fn(merge_fn, margs, 3);
                    if (!merged) {
                        east_value_release(mapped);
                        east_value_release(result);
                        return NULL;
                    }
                    east_dict_set(result, mk, merged);
                    east_value_release(merged);
                } else {
                    east_dict_set(result, mk, mv);
                }
            }
        }
        east_value_release(mapped);
    }
    return result;
}

static EastValue *dict_group_fold_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *key_fn = args[1];
    EastValue *init_fn = args[2];
    EastValue *fold_fn = args[3];
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *v = east_dict_val_at(d, i);
        EastValue *k = east_dict_key_at(d, i);
        EastValue *kargs[] = {v, k};
        EastValue *group_key = call_fn(key_fn, kargs, 2);
        if (!group_key) {
            east_value_release(result);
            return NULL;
        }
        EastValue *acc = NULL;
        if (!east_dict_find(result, group_key, &acc)) {
            EastValue *iargs[] = {group_key};
            EastValue *init = call_fn(init_fn, iargs, 1);
            if (!init) {
                east_value_release(group_key);
                east_value_release(result);
                return NULL;
            }
            east_dict_set(result, group_key, init);
            east_value_release(init);
            acc = east_dict_get(result, group_key);
        }
        EastValue *fargs[] = {acc, v, k};
        EastValue *new_acc = call_fn(fold_fn, fargs, 3);
        if (!new_acc) {
            east_value_release(group_key);
            east_value_release(result);
            return NULL;
        }
        east_dict_set(result, group_key, new_acc);
        east_value_release(new_acc);
        east_value_release(group_key);
    }
    return result;
}

/* DictToTree (dict, parent_fn, build_fn) -> Array<N> (#948). The dict key is
 * the element's key; callbacks take (value, key). K and N are set by the
 * factory immediately before the impl runs; the impl copies them before its
 * first callback, which may run another toTree. */
static _Thread_local EastType *s_dict_tree_key_type = NULL;
static _Thread_local EastType *s_dict_tree_node_type = NULL;

typedef struct {
    EastValue *dict;
    EastValue *build_fn;
} DictTreeBuild;

static EastValue *dict_tree_build(void *ctx, size_t i, EastValue *children)
{
    DictTreeBuild *b = ctx;
    EastValue *call_args[] = {east_dict_val_at(b->dict, i), east_dict_key_at(b->dict, i), children};
    return call_fn(b->build_fn, call_args, 3);
}

static EastValue *dict_to_tree_impl(EastValue **args, size_t n)
{
    (void)n;
    EastType *key_type = s_dict_tree_key_type;
    EastType *node_type = s_dict_tree_node_type;
    EastValue *d = args[0];
    EastValue *parent_fn = args[1];
    EastValue *build_fn = args[2];
    size_t len = east_dict_len(d);
    EastValue *result = NULL;
    ptrdiff_t *parents = malloc((len + 1) * sizeof(ptrdiff_t));
    size_t *order = malloc((len + 1) * sizeof(size_t));
    size_t *child_counts = malloc((len + 1) * sizeof(size_t));
    if (!parents || !order || !child_counts) {
        east_builtin_error("out of memory");
        goto done;
    }
    d->iter_lock++;
    for (size_t i = 0; i < len; i++) {
        EastValue *call_args[] = {east_dict_val_at(d, i), east_dict_key_at(d, i)};
        EastValue *parent = call_fn(parent_fn, call_args, 2);
        if (!parent) goto unlock;
        parents[i] = strcmp(east_variant_case_name(parent), "some") == 0
                         ? east_tree_sorted_index(d, parent->data.variant.value)
                         : -1;
        east_value_release(parent);
    }
    ptrdiff_t cycle;
    if (!east_tree_order(parents, len, order, child_counts, &cycle)) {
        east_builtin_error("out of memory");
        goto unlock;
    }
    if (cycle >= 0) {
        east_tree_key_error("cycle through key", east_dict_key_at(d, (size_t)cycle), key_type);
        goto unlock;
    }
    DictTreeBuild b = {.dict = d, .build_fn = build_fn};
    result = east_tree_build(order, child_counts, len, node_type, dict_tree_build, &b);
unlock:
    d->iter_lock--;
done:
    free(parents);
    free(order);
    free(child_counts);
    return result;
}

/* DictFlattenTree (dict, children_fn) -> Array<{path, node}> (#1434): every
 * node of the tree whose roots are the dict's entries, with its path of keys,
 * depth first (east_tree_flatten). children_fn takes (value, key). */
static EastValue *dict_flatten_tree_children(void *ctx, EastValue *node, EastValue *step)
{
    EastValue *call_args[] = {node, step};
    return call_fn(ctx, call_args, 2);
}

static EastValue *dict_flatten_tree_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    d->iter_lock++;
    EastValue *result = east_tree_flatten(d, dict_flatten_tree_children, args[1]);
    d->iter_lock--;
    return result;
}

/* --- factory functions --- */

static BuiltinImpl dict_generate_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_generate_impl;
}
static BuiltinImpl dict_size_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_size_impl;
}
static BuiltinImpl dict_has_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_has_impl;
}
/* Factories that need key type for error messages capture tp[0] (K) */
#define DICT_KEY_FACTORY(name, impl)                                                               \
    static BuiltinImpl name(EastType **tp, size_t ntp)                                             \
    {                                                                                              \
        if (ntp > 0 && tp[0]) s_dict_key_type = tp[0];                                             \
        return impl;                                                                               \
    }
DICT_KEY_FACTORY(dict_get_factory, dict_get_impl)
DICT_KEY_FACTORY(dict_insert_factory, dict_insert_impl)
DICT_KEY_FACTORY(dict_update_factory, dict_update_impl)
DICT_KEY_FACTORY(dict_swap_factory, dict_swap_impl)
DICT_KEY_FACTORY(dict_delete_factory, dict_delete_impl)
DICT_KEY_FACTORY(dict_pop_factory, dict_pop_impl)
#undef DICT_KEY_FACTORY
static BuiltinImpl dict_get_or_default_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_get_or_default_impl;
}
static BuiltinImpl dict_try_get_factory(EastType **tp, size_t ntp)
{
    if (_option_ctx) east_type_release(_option_ctx);
    _option_ctx = (ntp > 1) ? _make_option_type(tp[1]) : NULL; /* tp[0]=K, tp[1]=V */
    return dict_try_get_impl;
}
static BuiltinImpl dict_get_or_insert_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_get_or_insert_impl;
}
static BuiltinImpl dict_insert_or_update_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_insert_or_update_impl;
}
static BuiltinImpl dict_merge_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_merge_impl;
}
static BuiltinImpl dict_try_delete_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_try_delete_impl;
}
static BuiltinImpl dict_clear_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_clear_impl;
}
static BuiltinImpl dict_union_in_place_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_union_in_place_impl;
}
static BuiltinImpl dict_merge_all_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_merge_all_impl;
}
static BuiltinImpl dict_keys_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_keys_impl;
}
static BuiltinImpl dict_get_keys_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_get_keys_impl;
}
static BuiltinImpl dict_for_each_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_for_each_impl;
}
static BuiltinImpl dict_copy_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_copy_impl;
}
static BuiltinImpl dict_map_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_map_impl;
}
static BuiltinImpl dict_filter_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_filter_impl;
}
static BuiltinImpl dict_filter_map_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_filter_map_impl;
}
static BuiltinImpl dict_first_map_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_first_map_impl;
}
static BuiltinImpl dict_map_reduce_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_map_reduce_impl;
}
static BuiltinImpl dict_reduce_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_reduce_impl;
}
static BuiltinImpl dict_scan_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_scan_impl;
}
static BuiltinImpl dict_to_array_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_to_array_impl;
}
static BuiltinImpl dict_to_set_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_to_set_impl;
}
static BuiltinImpl dict_to_dict_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_to_dict_impl;
}
static BuiltinImpl dict_flatten_to_array_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_flatten_to_array_impl;
}
static BuiltinImpl dict_flatten_to_set_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_flatten_to_set_impl;
}
static BuiltinImpl dict_flatten_to_dict_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_flatten_to_dict_impl;
}
static BuiltinImpl dict_group_fold_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_group_fold_impl;
}

static BuiltinImpl dict_to_tree_factory(EastType **tp, size_t ntp)
{
    /* tp = [K, V, N] */
    s_dict_tree_key_type = ntp > 0 ? tp[0] : NULL;
    s_dict_tree_node_type = ntp > 2 ? tp[2] : NULL;
    return dict_to_tree_impl;
}

static BuiltinImpl dict_flatten_tree_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return dict_flatten_tree_impl;
}

/* DictRange [K, V, F, T] and DictPrefix [K, V, P]: a key range (#1616), the
 * same builtins a Set's are — key_range.h. */
static BuiltinImpl dict_range_factory(EastType **tp, size_t ntp)
{
    return east_key_range_builtin(ntp > 0 ? tp[0] : NULL, ntp > 2 ? tp[2] : NULL,
                                  ntp > 3 ? tp[3] : NULL);
}

static BuiltinImpl dict_prefix_factory(EastType **tp, size_t ntp)
{
    return east_key_prefix_builtin(ntp > 0 ? tp[0] : NULL, ntp > 2 ? tp[2] : NULL);
}

/* DictMinKey and DictMaxKey [K, V]: the ends of the key order, the same
 * builtins a Set's are — key_range.h. */
static BuiltinImpl dict_min_key_factory(EastType **tp, size_t ntp)
{
    return east_end_key_builtin(ntp > 0 ? tp[0] : NULL, false);
}

static BuiltinImpl dict_max_key_factory(EastType **tp, size_t ntp)
{
    return east_end_key_builtin(ntp > 0 ? tp[0] : NULL, true);
}

/* --- registration --- */

void east_register_dict_builtins(BuiltinRegistry *reg)
{
    builtin_registry_register(reg, "DictGenerate", dict_generate_factory);
    builtin_registry_register(reg, "DictSize", dict_size_factory);
    builtin_registry_register(reg, "DictHas", dict_has_factory);
    builtin_registry_register(reg, "DictGet", dict_get_factory);
    builtin_registry_register(reg, "DictGetOrDefault", dict_get_or_default_factory);
    builtin_registry_register(reg, "DictTryGet", dict_try_get_factory);
    builtin_registry_register(reg, "DictInsert", dict_insert_factory);
    builtin_registry_register(reg, "DictGetOrInsert", dict_get_or_insert_factory);
    builtin_registry_register(reg, "DictInsertOrUpdate", dict_insert_or_update_factory);
    builtin_registry_register(reg, "DictUpdate", dict_update_factory);
    builtin_registry_register(reg, "DictSwap", dict_swap_factory);
    builtin_registry_register(reg, "DictMerge", dict_merge_factory);
    builtin_registry_register(reg, "DictDelete", dict_delete_factory);
    builtin_registry_register(reg, "DictTryDelete", dict_try_delete_factory);
    builtin_registry_register(reg, "DictPop", dict_pop_factory);
    builtin_registry_register(reg, "DictClear", dict_clear_factory);
    builtin_registry_register(reg, "DictUnionInPlace", dict_union_in_place_factory);
    builtin_registry_register(reg, "DictMergeAll", dict_merge_all_factory);
    builtin_registry_register(reg, "DictKeys", dict_keys_factory);
    builtin_registry_register(reg, "DictGetKeys", dict_get_keys_factory);
    builtin_registry_register(reg, "DictRange", dict_range_factory);
    builtin_registry_register(reg, "DictPrefix", dict_prefix_factory);
    builtin_registry_register(reg, "DictMinKey", dict_min_key_factory);
    builtin_registry_register(reg, "DictMaxKey", dict_max_key_factory);
    builtin_registry_register(reg, "DictForEach", dict_for_each_factory);
    builtin_registry_register(reg, "DictCopy", dict_copy_factory);
    builtin_registry_register(reg, "DictMap", dict_map_factory);
    builtin_registry_register(reg, "DictFilter", dict_filter_factory);
    builtin_registry_register(reg, "DictFilterMap", dict_filter_map_factory);
    builtin_registry_register(reg, "DictFirstMap", dict_first_map_factory);
    builtin_registry_register(reg, "DictMapReduce", dict_map_reduce_factory);
    builtin_registry_register(reg, "DictReduce", dict_reduce_factory);
    builtin_registry_register(reg, "DictScan", dict_scan_factory);
    builtin_registry_register(reg, "DictToArray", dict_to_array_factory);
    builtin_registry_register(reg, "DictToSet", dict_to_set_factory);
    builtin_registry_register(reg, "DictToDict", dict_to_dict_factory);
    builtin_registry_register(reg, "DictFlattenToArray", dict_flatten_to_array_factory);
    builtin_registry_register(reg, "DictFlattenToSet", dict_flatten_to_set_factory);
    builtin_registry_register(reg, "DictFlattenToDict", dict_flatten_to_dict_factory);
    builtin_registry_register(reg, "DictGroupFold", dict_group_fold_factory);
    builtin_registry_register(reg, "DictToTree", dict_to_tree_factory);
    builtin_registry_register(reg, "DictFlattenTree", dict_flatten_tree_factory);
}
