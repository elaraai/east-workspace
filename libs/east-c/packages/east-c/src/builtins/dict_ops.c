/*
 * Dict builtin functions.
 */
#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/compiler.h"
#include "east/serialization.h"
#include "east/values.h"
#include "key_range.h"
#include "tree.h"
#include "type_params.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Key type for error messages, set by factories from type_params[0] (K) */
static _Thread_local EastType *s_dict_key_type = NULL;
/* Option type context: set by the factory just before the impl runs. An impl
 * that calls user code reads it before its first callback, which may run
 * another Option builtin's factory. */
static _Thread_local EastType *_option_ctx = NULL;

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

/* A dict read by position: its caches collected once, before the loop, so
 * every read in a loop that calls no user code is one load. False, with the
 * error posted, when they cannot be had. */
static bool dict_ready(EastValue *d)
{
    if (east_dict_sync(d)) return true;
    east_builtin_error("out of memory");
    return false;
}

/* A walk that calls user code holds the dict still, as TypeScript's
 * lockForIteration does: the builtins that add or remove keys refuse it
 * (ITER_GUARD_DICT) until the walk ends, so its keys and their positions
 * stay as they were. One increment and one decrement per walk, nothing per
 * entry. DictUpdate and DictSwap never consult the lock (in TypeScript
 * either), so a callback may still replace an entry — its value, and here
 * its key object, with an equal one — which leaves a large dict's caches to
 * be collected again: each step reads its entry with dict_entry_at, and
 * anything used past a call is held by a reference of its own, read again,
 * or — in a borrowing walk (tree.h) — kept by the builtin that replaces it. */
static bool dict_walk_begin(EastValue *d)
{
    if (!dict_ready(d)) return false;
    d->iter_lock++;
    return true;
}

static void dict_walk_end(EastValue *d)
{
    d->iter_lock--;
}

/* The entry at position i of a dict being walked, as it stands; false, with
 * the error posted, when its caches cannot be collected again. */
static inline bool dict_entry_at(EastValue *d, size_t i, EastValue **key, EastValue **val)
{
    *key = east_dict_key_at(d, i);
    *val = east_dict_val_at(d, i);
    if (*key && *val) return true;
    east_builtin_error("out of memory");
    return false;
}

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
    EastValue *old = NULL;
    if (!east_dict_find(args[0], args[1], &old)) {
        dict_key_not_found_error(args[1]);
        return NULL;
    }
    /* Unlocked, as in TypeScript: a walk of this dict may hold `old`. */
    if (!east_builtin_keep_replaced(args[0], old)) return NULL;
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
    /* Unlocked, as in TypeScript: a walk of this dict may hold `old`. */
    if (!east_builtin_keep_replaced(args[0], old)) return NULL;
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
    /* As TypeScript's d2.forEach: neither dict is locked. */
    return east_dict_merge_into(d, other, merge_fn, NULL, call_fn) ? east_null() : NULL;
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
    /* As TypeScript's d2.forEach: neither dict is locked. */
    return east_dict_merge_into(d, other, merge_fn, default_fn, call_fn) ? east_null() : NULL;
}

static EastValue *dict_keys_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    if (!dict_ready(d)) return NULL;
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
    /* As TypeScript's `for (const k of keys)`: the set is not locked, so the
     * default function may change it, and it is walked by position against
     * its length as it stands, each step reading the element then at that
     * position. The key is held across the call that may remove it. */
    for (size_t i = 0; i < east_set_len(keys_set); i++) {
        EastValue *k = east_set_at(keys_set, i);
        if (!k) {
            east_value_release(result);
            east_builtin_error("out of memory");
            return NULL;
        }
        EastValue *found = NULL;
        if (east_dict_find(d, k, &found)) {
            east_dict_set(result, k, found);
        } else {
            east_value_retain(k);
            EastValue *dargs[] = {k};
            EastValue *def = call_fn(default_fn, dargs, 1);
            if (def) {
                east_dict_set(result, k, def);
                east_value_release(def);
            }
            east_value_release(k);
            if (!def) {
                east_value_release(result);
                return NULL;
            }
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
    if (!dict_ready(d)) return NULL;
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
    if (!dict_walk_begin(d)) return NULL;
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *ret = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {v, k};
            ret = call_fn(fn, call_args, 2);
        }
        if (!ret) {
            dict_walk_end(d);
            return NULL;
        }
        east_value_release(ret);
    }
    dict_walk_end(d);
    return east_null();
}

static EastValue *dict_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_dict_new(d->data.dict.key_type, &east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *val = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {v, k};
            val = call_fn(fn, call_args, 2);
        }
        /* The key is read again after the call: the dict holds the same key
         * there, or an equal one a DictUpdate put in its place. */
        EastValue *key = val ? east_dict_key_at(d, i) : NULL;
        if (!key) {
            if (val) east_builtin_error("out of memory");
            east_value_release(val);
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
        east_dict_set(result, key, val);
        east_value_release(val);
    }
    dict_walk_end(d);
    return result;
}

static EastValue *dict_filter_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    if (!dict_walk_begin(d)) return NULL;
    /* What is kept is the value the predicate was given, as in TypeScript,
     * even if the predicate replaced it: a borrowing walk, so a value
     * replaced in the dict is held until the walk ends (tree.h). The key is
     * read again after the call, as DictMap reads it. */
    east_builtin_borrow_begin();
    EastValue *result = east_dict_new(d->data.dict.key_type, d->data.dict.val_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *pred = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {v, k};
            pred = call_fn(fn, call_args, 2);
        }
        EastValue *key = pred ? east_dict_key_at(d, i) : NULL;
        if (!key) {
            if (pred) east_builtin_error("out of memory");
            east_value_release(pred);
            east_value_release(result);
            east_builtin_borrow_end();
            dict_walk_end(d);
            return NULL;
        }
        if (pred->data.boolean) east_dict_set(result, key, v);
        east_value_release(pred);
    }
    east_builtin_borrow_end();
    dict_walk_end(d);
    return result;
}

static EastValue *dict_filter_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_dict_new(d->data.dict.key_type, &east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *opt = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {v, k};
            opt = call_fn(fn, call_args, 2);
        }
        /* The key read again after the call, as DictMap reads it. */
        EastValue *key = opt ? east_dict_key_at(d, i) : NULL;
        if (!key) {
            if (opt) east_builtin_error("out of memory");
            east_value_release(opt);
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
        if (opt->kind == EAST_VAL_VARIANT && strcmp(east_variant_case_name(opt), "some") == 0)
            east_dict_set(result, key, opt->data.variant.value);
        east_value_release(opt);
    }
    dict_walk_end(d);
    return result;
}

static EastValue *dict_first_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    /* The factory's type, read before any callback: one that runs another
     * Option builtin sets the shared one to that builtin's. */
    EastType *option_type = _option_ctx;
    if (!dict_walk_begin(d)) return NULL;
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *opt = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {v, k};
            opt = call_fn(fn, call_args, 2);
        }
        if (!opt ||
            (opt->kind == EAST_VAL_VARIANT && strcmp(east_variant_case_name(opt), "some") == 0)) {
            dict_walk_end(d);
            return opt;
        }
        east_value_release(opt);
    }
    dict_walk_end(d);
    return east_variant_new("none", east_null(), option_type);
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
    if (!dict_walk_begin(d)) return NULL;
    EastValue *acc = NULL;
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *mapped = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *margs[] = {v, k};
            mapped = call_fn(map_fn, margs, 2);
        }
        if (!mapped) {
            east_value_release(acc);
            acc = NULL;
            break;
        }
        if (i == 0) {
            acc = mapped;
            continue;
        }
        EastValue *rargs[] = {acc, mapped};
        EastValue *new_acc = call_fn(reduce_fn, rargs, 2);
        east_value_release(acc);
        east_value_release(mapped);
        acc = new_acc;
        if (!acc) break;
    }
    dict_walk_end(d);
    return acc;
}

static EastValue *dict_reduce_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *initial = args[2];
    if (!dict_walk_begin(d)) return NULL;
    east_value_retain(initial);
    EastValue *acc = initial;
    for (size_t i = 0; acc && i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *new_acc = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {acc, v, k};
            new_acc = call_fn(fn, call_args, 3);
        }
        east_value_release(acc);
        acc = new_acc;
    }
    dict_walk_end(d);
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
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_array_new(&east_null_type);
    east_value_retain(initial);
    EastValue *acc = initial;
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *new_acc = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {acc, v, k};
            new_acc = call_fn(fn, call_args, 3);
        }
        east_value_release(acc);
        if (!new_acc) {
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
        acc = new_acc;
        east_array_push(result, acc);
    }
    dict_walk_end(d);
    east_value_release(acc);
    return result;
}

static EastValue *dict_to_array_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_array_new(&east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *val = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {v, k};
            val = call_fn(fn, call_args, 2);
        }
        if (!val) {
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
        east_array_push(result, val);
        east_value_release(val);
    }
    dict_walk_end(d);
    return result;
}

static EastValue *dict_to_set_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_set_new(&east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *val = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {v, k};
            val = call_fn(fn, call_args, 2);
        }
        if (!val) {
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
        east_set_insert(result, val);
        east_value_release(val);
    }
    dict_walk_end(d);
    return result;
}

static EastValue *dict_to_dict_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *key_fn = args[1];
    EastValue *value_fn = args[2];
    EastValue *merge_fn = args[3];
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        if (!dict_entry_at(d, i, &k, &v)) {
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
        /* TypeScript reads the entry once and gives the same one to both
         * callbacks, even if the key function replaced it: held for the
         * step. */
        east_value_retain(k);
        east_value_retain(v);
        EastValue *kargs[] = {v, k};
        EastValue *new_key = call_fn(key_fn, kargs, 2);
        EastValue *new_val = NULL;
        if (new_key) {
            EastValue *vargs[] = {v, k};
            new_val = call_fn(value_fn, vargs, 2);
        }
        east_value_release(v);
        east_value_release(k);
        if (!new_val) {
            east_value_release(new_key);
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
        EastValue *existing = NULL;
        if (east_dict_find(result, new_key, &existing)) {
            /* `existing` is the result's, which no callback can reach. */
            EastValue *margs[] = {existing, new_val, new_key};
            EastValue *merged = call_fn(merge_fn, margs, 3);
            if (!merged) {
                east_value_release(new_key);
                east_value_release(new_val);
                east_value_release(result);
                dict_walk_end(d);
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
    dict_walk_end(d);
    return result;
}

static EastValue *dict_flatten_to_array_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_array_new(&east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *mapped = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {v, k};
            mapped = call_fn(fn, call_args, 2);
        }
        /* An array the callback returned that is read lazily is read whole. */
        EastValue *arr = mapped ? east_paged_hydrated(mapped) : NULL;
        if (arr && arr->kind == EAST_VAL_ARRAY) {
            for (size_t j = 0; j < east_array_len(arr); j++)
                east_array_push(result, east_array_get(arr, j));
        }
        east_value_release(mapped);
        if (!arr) {
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
    }
    dict_walk_end(d);
    return result;
}

static EastValue *dict_flatten_to_set_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_set_new(&east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *mapped = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {v, k};
            mapped = call_fn(fn, call_args, 2);
        }
        /* A set the callback returned that is read lazily is read whole; no
         * callback runs while its elements are inserted. */
        EastValue *sub = mapped ? east_paged_hydrated(mapped) : NULL;
        bool ok = sub != NULL;
        if (ok && sub->kind == EAST_VAL_SET) {
            ok = east_set_sync(sub);
            if (!ok) east_builtin_error("out of memory");
            for (size_t j = 0; ok && j < sub->data.set.len; j++)
                east_set_insert(result, east_set_at(sub, j));
        }
        east_value_release(mapped);
        if (!ok) {
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
    }
    dict_walk_end(d);
    return result;
}

static EastValue *dict_flatten_to_dict_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *fn = args[1];
    EastValue *merge_fn = args[2];
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        EastValue *mapped = NULL;
        if (dict_entry_at(d, i, &k, &v)) {
            EastValue *call_args[] = {v, k};
            mapped = call_fn(fn, call_args, 2);
        }
        EastValue *sub = mapped ? east_paged_hydrated(mapped) : NULL;
        bool ok = sub != NULL && east_dict_merge_into(result, sub, merge_fn, NULL, call_fn);
        east_value_release(mapped);
        if (!ok) {
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
    }
    dict_walk_end(d);
    return result;
}

static EastValue *dict_group_fold_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *d = args[0];
    EastValue *key_fn = args[1];
    EastValue *init_fn = args[2];
    EastValue *fold_fn = args[3];
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    for (size_t i = 0; i < d->data.dict.len; i++) {
        EastValue *k, *v;
        if (!dict_entry_at(d, i, &k, &v)) {
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
        /* As TypeScript: the entry is read once and the same one folded,
         * held for the step; a group's first accumulator is the init
         * function's, folded before anything is stored, and otherwise the
         * result's, which no callback can reach. */
        east_value_retain(k);
        east_value_retain(v);
        EastValue *kargs[] = {v, k};
        EastValue *group_key = call_fn(key_fn, kargs, 2);
        EastValue *new_acc = NULL;
        if (group_key) {
            EastValue *acc = NULL;
            EastValue *fresh = NULL;
            if (!east_dict_find(result, group_key, &acc)) {
                EastValue *iargs[] = {group_key};
                acc = fresh = call_fn(init_fn, iargs, 1);
            }
            if (acc) {
                EastValue *fargs[] = {acc, v, k};
                new_acc = call_fn(fold_fn, fargs, 3);
            }
            east_value_release(fresh);
        }
        east_value_release(v);
        east_value_release(k);
        if (!new_acc) {
            east_value_release(group_key);
            east_value_release(result);
            dict_walk_end(d);
            return NULL;
        }
        east_dict_set(result, group_key, new_acc);
        east_value_release(new_acc);
        east_value_release(group_key);
    }
    dict_walk_end(d);
    return result;
}

/* DictToTree (dict, parent_fn, build_fn) -> Array<N> (#948). The dict key is
 * the element's key; callbacks take (value, key). K and N are set by the
 * factory immediately before the impl runs; the impl copies them before its
 * first callback, which may run another toTree. */
static _Thread_local EastType *s_dict_tree_key_type = NULL;
static _Thread_local EastType *s_dict_tree_node_type = NULL;

typedef struct {
    EastValue **keys;
    EastValue **vals;
    EastValue *build_fn;
} DictTreeBuild;

static EastValue *dict_tree_build(void *ctx, size_t i, EastValue *children)
{
    DictTreeBuild *b = ctx;
    EastValue *call_args[] = {b->vals[i], b->keys[i], children};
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
    size_t taken = 0;
    ptrdiff_t *parents = malloc((len + 1) * sizeof(ptrdiff_t));
    size_t *order = malloc((len + 1) * sizeof(size_t));
    size_t *child_counts = malloc((len + 1) * sizeof(size_t));
    EastValue **keys = east_alloc_array(len, sizeof(EastValue *));
    EastValue **vals = east_alloc_array(len, sizeof(EastValue *));
    if (!parents || !order || !child_counts || !keys || !vals) {
        east_builtin_error("out of memory");
        goto done;
    }
    if (!dict_walk_begin(d)) goto done;
    /* TypeScript takes the entries once, before any callback ([...d]), and
     * gives both callbacks those: a DictUpdate in a callback reaches neither.
     * Taken here with a reference each; no callback runs while they are. */
    for (; taken < len; taken++) {
        keys[taken] = east_dict_key_at(d, taken);
        vals[taken] = east_dict_val_at(d, taken);
        east_value_retain(keys[taken]);
        east_value_retain(vals[taken]);
    }
    for (size_t i = 0; i < len; i++) {
        EastValue *call_args[] = {vals[i], keys[i]};
        EastValue *parent = call_fn(parent_fn, call_args, 2);
        if (!parent) goto unlock;
        /* The keys and their order are the dict's while it is locked. */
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
        east_tree_key_error("cycle through key", keys[cycle], key_type);
        goto unlock;
    }
    DictTreeBuild b = {.keys = keys, .vals = vals, .build_fn = build_fn};
    result = east_tree_build(order, child_counts, len, node_type, dict_tree_build, &b);
unlock:
    dict_walk_end(d);
done:
    for (size_t i = 0; i < taken; i++) {
        east_value_release(keys[i]);
        east_value_release(vals[i]);
    }
    east_free(keys);
    east_free(vals);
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
    if (!dict_walk_begin(d)) return NULL;
    EastValue *result = east_tree_flatten(d, dict_flatten_tree_children, args[1]);
    dict_walk_end(d);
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
        EAST_TYPE_PARAMS(ntp, 2);                                                                  \
        s_dict_key_type = tp[0];                                                                   \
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
    EAST_TYPE_PARAMS(ntp, 2);
    if (_option_ctx) east_type_release(_option_ctx);
    _option_ctx = east_builtin_option_type(tp[1]); /* tp[0]=K, tp[1]=V */
    return _option_ctx ? dict_try_get_impl : NULL;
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
    /* tp = [K, V, T2]: the result, and its `none`, is an Option<T2>. */
    EAST_TYPE_PARAMS(ntp, 3);
    _option_ctx = east_builtin_option_type(tp[2]);
    return _option_ctx ? dict_first_map_impl : NULL;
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
    EAST_TYPE_PARAMS(ntp, 3);
    s_dict_tree_key_type = tp[0];
    s_dict_tree_node_type = tp[2];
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
    EAST_TYPE_PARAMS(ntp, 4);
    return east_key_range_builtin(tp[0], tp[2], tp[3]);
}

static BuiltinImpl dict_prefix_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 3);
    return east_key_prefix_builtin(tp[0], tp[2]);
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
