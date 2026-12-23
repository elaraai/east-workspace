/*
 * Array builtin functions.
 *
 * Many array operations take function-valued arguments (map, filter, fold, etc.).
 * These call through east_call() from compiler.h.
 */
#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/compiler.h"
#include "east/serialization.h"
#include "east/values.h"
#include "tree.h"
#include "type_params.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Option type context: set by the factory just before the impl runs. An impl
 * that calls user code reads it before its first callback, which may run
 * another Option builtin's factory. */
static _Thread_local EastType *_option_ctx = NULL;

/* ------------------------------------------------------------------ */
/* Helper: call a function value with given args                      */
/* ------------------------------------------------------------------ */
#define ITER_GUARD_ARRAY(arr)                                                                      \
    do {                                                                                           \
        if (east_value_iter_locked(arr)) {                                                         \
            east_builtin_error("Cannot modify Array during iteration");                            \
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

static EastValue *call_fn(EastValue *fn, EastValue **call_args, size_t nargs)
{
    EvalResult r = east_call(fn->data.function.compiled, call_args, nargs);
    if (r.status == EVAL_OK || r.status == EVAL_RETURN) {
        return r.value;
    }
    /* Propagate error from callback */
    if (r.error_message) {
        east_builtin_error(r.error_message);
    }
    eval_result_free(&r);
    return NULL;
}

static EastValue *out_of_memory(void)
{
    east_builtin_error("out of memory");
    return NULL;
}

/* A walk that calls user code holds the array still, as TypeScript's
 * lockForIteration does: the builtins that change its length refuse it
 * (ITER_GUARD_ARRAY) until the walk ends, so its length is the one the walk
 * read. One increment and one decrement per walk, nothing per element. Its
 * slots can still be replaced (ArrayUpdate, ArrayMerge and ArrayMergeAll never
 * consult the lock, in TypeScript either), so an element is read again at each
 * step and one kept past a call is held by a reference of its own. */
static inline void array_lock(EastValue *arr)
{
    arr->iter_lock++;
}

static inline void array_unlock(EastValue *arr)
{
    arr->iter_lock--;
}

/* Room in `arr` for `need` elements, grown as east_array_push grows it; false,
 * with the array as it was, when the size cannot be represented or memory
 * cannot be had. */
static bool array_reserve(EastValue *arr, size_t need)
{
    void *items = arr->data.array.items;
    size_t cap = arr->data.array.cap;
    if (!east_grow(&items, &cap, need, sizeof(EastValue *))) return false;
    arr->data.array.items = items;
    arr->data.array.cap = cap;
    return true;
}

/* east_array_push, which loses the value when the array cannot grow; false
 * then, the array as it was. */
static bool array_push(EastValue *arr, EastValue *val)
{
    size_t len = arr->data.array.len;
    east_array_push(arr, val);
    return arr->data.array.len == len + 1;
}

/* ================================================================== */
/* ArraySize                                                          */
/* ================================================================== */
static EastValue *array_size_impl(EastValue **args, size_t n)
{
    (void)n;
    return east_integer((int64_t)east_array_len(args[0]));
}

/* ================================================================== */
/* ArrayHas                                                           */
/* ================================================================== */
static EastValue *array_has_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t index = args[1]->data.integer;
    return east_boolean(index >= 0 && (size_t)index < east_array_len(args[0]));
}

/* ================================================================== */
/* ArrayGet                                                           */
/* ================================================================== */
/* A paged arg that still answers from its pager (pre-hydration). The
 * trampoline forwards paged args only to the pager-served builtins; these
 * branches keep the read at one decoded segment. */
static inline bool arg_paged_live(const EastValue *v)
{
    return v->kind == EAST_VAL_PAGED && v->data.paged.hydrated == NULL;
}

static EastValue *array_get_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t index = args[1]->data.integer;
    if (index < 0 || (size_t)index >= east_array_len(args[0])) {
        char msg[128];
        snprintf(msg, sizeof(msg), "Array index %lld out of bounds", (long long)index);
        east_builtin_error(msg);
        return NULL;
    }
    if (arg_paged_live(args[0])) {
        /* Retained by the pager (NULL posts the error). */
        return east_beast2_pages_element(args[0]->data.paged.pages, (size_t)index);
    }
    EastValue *v = east_array_get(args[0], (size_t)index);
    if (v) east_value_retain(v);
    return v;
}

/* ================================================================== */
/* ArrayGetOrDefault  (arr, index, default_fn)                        */
/* ================================================================== */
static EastValue *array_get_or_default_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t index = args[1]->data.integer;
    if (index >= 0 && (size_t)index < east_array_len(args[0])) {
        if (arg_paged_live(args[0]))
            return east_beast2_pages_element(args[0]->data.paged.pages, (size_t)index);
        EastValue *v = east_array_get(args[0], (size_t)index);
        if (v) east_value_retain(v);
        return v;
    }
    EastValue *call_args[] = {args[1]};
    return call_fn(args[2], call_args, 1);
}

/* ================================================================== */
/* ArrayTryGet  -> Option (variant: some/none)                        */
/* ================================================================== */
static EastValue *array_try_get_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t index = args[1]->data.integer;
    if (index >= 0 && (size_t)index < east_array_len(args[0])) {
        if (arg_paged_live(args[0])) {
            EastValue *val = east_beast2_pages_element(args[0]->data.paged.pages, (size_t)index);
            if (!val) return NULL;
            EastValue *opt = east_variant_new("some", val, _option_ctx);
            east_value_release(val);
            return opt;
        }
        EastValue *val = east_array_get(args[0], (size_t)index);
        return east_variant_new("some", val, _option_ctx);
    }
    return east_variant_new("none", east_null(), _option_ctx);
}

/* ================================================================== */
/* ArrayUpdate (arr, index, value) -> void (mutating)                 */
/* ================================================================== */
static EastValue *array_update_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t index = args[1]->data.integer;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    size_t len = east_array_len(arr);
    if (index < 0 || (size_t)index >= len) {
        char msg[128];
        snprintf(msg, sizeof(msg), "Array index %lld out of bounds", (long long)index);
        east_builtin_error(msg);
        return NULL;
    }
    /* Direct mutation of the array items. Unlocked, as in TypeScript: a
     * walk of this array may hold what is replaced (tree.h). */
    EastValue *old = arr->data.array.items[(size_t)index];
    if (!east_builtin_keep_replaced(arr, old)) return NULL;
    east_value_retain(args[2]);
    arr->data.array.items[(size_t)index] = args[2];
    east_value_release(old);
    return east_null();
}

/* ================================================================== */
/* ArrayPushLast                                                      */
/* ================================================================== */
static EastValue *array_push_last_impl(EastValue **args, size_t n)
{
    (void)n;
    FROZEN_GUARD(args[0]);
    ITER_GUARD_ARRAY(args[0]);
    east_array_push(args[0], args[1]);
    return east_null();
}

/* ================================================================== */
/* ArrayPopLast                                                       */
/* ================================================================== */
static EastValue *array_pop_last_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    ITER_GUARD_ARRAY(arr);
    size_t len = east_array_len(arr);
    if (len == 0) {
        east_builtin_error("Cannot pop from empty Array");
        return NULL;
    }
    /* Transfer ownership from array to caller (no extra retain needed) */
    EastValue *val = arr->data.array.items[len - 1];
    arr->data.array.items[len - 1] = NULL;
    arr->data.array.len--;
    return val;
}

/* ================================================================== */
/* ArrayPushFirst                                                     */
/* ================================================================== */
static EastValue *array_push_first_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    ITER_GUARD_ARRAY(arr);
    EastValue *val = args[1];
    size_t len = arr->data.array.len;
    /* Room first: nothing is shifted unless the array could grow. */
    if (!array_reserve(arr, len + 1)) return out_of_memory();
    EastValue **items = arr->data.array.items;
    memmove(items + 1, items, len * sizeof(EastValue *));
    east_value_retain(val);
    items[0] = val;
    arr->data.array.len = len + 1;
    return east_null();
}

/* ================================================================== */
/* ArrayPopFirst                                                      */
/* ================================================================== */
static EastValue *array_pop_first_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    ITER_GUARD_ARRAY(arr);
    size_t len = east_array_len(arr);
    if (len == 0) {
        east_builtin_error("Cannot pop from empty Array");
        return NULL;
    }
    /* Transfer ownership from array to caller (no extra retain needed) */
    EastValue *val = arr->data.array.items[0];
    for (size_t i = 0; i + 1 < len; i++) {
        arr->data.array.items[i] = arr->data.array.items[i + 1];
    }
    arr->data.array.items[len - 1] = NULL;
    arr->data.array.len--;
    return val;
}

/* ================================================================== */
/* ArraySlice                                                         */
/* ================================================================== */
static EastValue *array_slice_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    int64_t start = args[1]->data.integer;
    int64_t end = args[2]->data.integer;
    size_t len = east_array_len(arr);
    if (start < 0) start = 0;
    if ((size_t)end > len) end = (int64_t)len;
    if (start >= end) {
        return east_array_new(arr->data.array.elem_type);
    }
    EastValue *result = east_array_new(arr->data.array.elem_type);
    for (int64_t i = start; i < end; i++) {
        east_array_push(result, east_array_get(arr, (size_t)i));
    }
    return result;
}

/* ================================================================== */
/* ArrayConcat                                                        */
/* ================================================================== */
static EastValue *array_concat_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *a = args[0];
    EastValue *b = args[1];
    EastValue *result = east_array_new(a->data.array.elem_type);
    for (size_t i = 0; i < east_array_len(a); i++)
        east_array_push(result, east_array_get(a, i));
    for (size_t i = 0; i < east_array_len(b); i++)
        east_array_push(result, east_array_get(b, i));
    return result;
}

/* ================================================================== */
/* ArrayReverse                                                       */
/* ================================================================== */
static EastValue *array_reverse_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    size_t len = east_array_len(arr);
    EastValue *result = east_array_new(arr->data.array.elem_type);
    for (size_t i = 0; i < len; i++)
        east_array_push(result, east_array_get(arr, len - 1 - i));
    return result;
}

/* ================================================================== */
/* ArrayClear                                                         */
/* ================================================================== */
static EastValue *array_clear_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    ITER_GUARD_ARRAY(arr);
    /* Emptied first, and every slot cleared before its element is released,
     * so no released element stays behind in the capacity a later builtin
     * could read. */
    size_t len = arr->data.array.len;
    EastValue **items = arr->data.array.items;
    arr->data.array.len = 0;
    for (size_t i = 0; i < len; i++) {
        EastValue *gone = items[i];
        items[i] = NULL;
        east_value_release(gone);
    }
    return east_null();
}

/* ================================================================== */
/* ArrayCopy                                                          */
/* ================================================================== */
static EastValue *array_copy_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *result = east_array_new(arr->data.array.elem_type);
    for (size_t i = 0; i < east_array_len(arr); i++)
        east_array_push(result, east_array_get(arr, i));
    return result;
}

/* ================================================================== */
/* ArrayReverseInPlace                                                */
/* ================================================================== */
static EastValue *array_reverse_in_place_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    ITER_GUARD_ARRAY(arr);
    size_t len = east_array_len(arr);
    for (size_t i = 0; i < len / 2; i++) {
        EastValue *tmp = arr->data.array.items[i];
        arr->data.array.items[i] = arr->data.array.items[len - 1 - i];
        arr->data.array.items[len - 1 - i] = tmp;
    }
    return east_null();
}

/* ================================================================== */
/* ArrayRange (start, end, step)                                      */
/* ================================================================== */
static EastValue *array_range_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t start = args[0]->data.integer;
    int64_t end = args[1]->data.integer;
    int64_t step = args[2]->data.integer;
    EastValue *result = east_array_new(&east_integer_type);
    if (!result) return out_of_memory();
    /* TypeScript counts in BigInt, so its loop ends where the next step
     * passes `end`; here a step that would pass the Integer range passes
     * `end` too, and ends the loop before it can wrap. */
    for (int64_t i = start; step > 0 ? i < end : step < 0 && i > end;) {
        EastValue *v = east_integer(i);
        bool pushed = v && array_push(result, v);
        east_value_release(v);
        if (!pushed) {
            east_value_release(result);
            return out_of_memory();
        }
        if (step > 0 ? i > INT64_MAX - step : i < INT64_MIN - step) break;
        i += step;
    }
    return result;
}

/* ================================================================== */
/* ArrayLinspace (start, end, n)                                      */
/* ================================================================== */
static EastValue *array_linspace_impl(EastValue **args, size_t n_args)
{
    (void)n_args;
    double start = args[0]->data.float64;
    double end = args[1]->data.float64;
    int64_t count = args[2]->data.integer;
    EastValue *result = east_array_new(&east_float_type);
    if (!result) return out_of_memory();
    if (count <= 0) return result;
    double step = count == 1 ? 0.0 : (end - start) / (double)(count - 1);
    for (int64_t i = 0; i < count; i++) {
        EastValue *v = east_float(count == 1 ? start : start + (double)i * step);
        bool pushed = v && array_push(result, v);
        east_value_release(v);
        if (!pushed) {
            east_value_release(result);
            return out_of_memory();
        }
    }
    return result;
}

/* ================================================================== */
/* ArrayMap (arr, fn) -> new array                                    */
/* ================================================================== */
static EastValue *array_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *fn = args[1];
    size_t len = east_array_len(arr);
    /* We use type_params[1] as elem_type for the result if available,
       otherwise fall back to the source array's elem type */
    EastValue *result = east_array_new(arr->data.array.elem_type);
    if (!result) return out_of_memory();
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), idx};
        EastValue *mapped = call_fn(fn, call_args, 2);
        if (!mapped) {
            east_value_release(idx);
            east_value_release(result);
            array_unlock(arr);
            return NULL;
        }
        east_array_push(result, mapped);
        east_value_release(mapped);
        east_value_release(idx);
    }
    array_unlock(arr);
    return result;
}

/* ================================================================== */
/* ArrayFilter (arr, fn) -> new array                                 */
/* ================================================================== */
static EastValue *array_filter_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *fn = args[1];
    size_t len = east_array_len(arr);
    EastValue *result = east_array_new(arr->data.array.elem_type);
    if (!result) return out_of_memory();
    /* What is kept is the element the predicate was given, as in TypeScript,
     * even if the predicate replaced it in the array: a borrowing walk, so an
     * element replaced in the array is held until the walk ends (tree.h). */
    array_lock(arr);
    east_builtin_borrow_begin();
    for (size_t i = 0; i < len; i++) {
        EastValue *item = east_array_get(arr, i);
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {item, idx};
        EastValue *pred = call_fn(fn, call_args, 2);
        east_value_release(idx);
        if (!pred || (pred->data.boolean && !array_push(result, item))) {
            if (pred) east_builtin_error("out of memory");
            east_value_release(pred);
            east_value_release(result);
            east_builtin_borrow_end();
            array_unlock(arr);
            return NULL;
        }
        east_value_release(pred);
    }
    east_builtin_borrow_end();
    array_unlock(arr);
    return result;
}

/* ================================================================== */
/* ArrayFold (arr, initial, fn) -> value                              */
/* ================================================================== */
static EastValue *array_fold_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *acc = args[1];
    EastValue *fn = args[2];
    size_t len = east_array_len(arr);
    east_value_retain(acc);
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {acc, east_array_get(arr, i), idx};
        EastValue *new_acc = call_fn(fn, call_args, 3);
        if (!new_acc) {
            east_value_release(acc);
            east_value_release(idx);
            array_unlock(arr);
            return NULL;
        }
        east_value_release(acc);
        acc = new_acc;
        east_value_retain(acc);
        east_value_release(new_acc);
        east_value_release(idx);
    }
    array_unlock(arr);
    return acc;
}

/* ================================================================== */
/* ArrayScan (arr, initial, fn) -> array of running accumulators      */
/* Element i is the accumulator AFTER folding element i: same length  */
/* as the input, seed not emitted, empty in -> empty out.             */
/* ================================================================== */
static EastValue *array_scan_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *acc = args[1];
    EastValue *fn = args[2];
    size_t len = east_array_len(arr);
    EastValue *result = east_array_new(&east_null_type);
    if (!result) return out_of_memory();
    east_value_retain(acc);
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {acc, east_array_get(arr, i), idx};
        EastValue *new_acc = call_fn(fn, call_args, 3);
        east_value_release(idx);
        if (!new_acc) {
            east_value_release(acc);
            east_value_release(result);
            array_unlock(arr);
            return NULL;
        }
        east_value_release(acc);
        acc = new_acc;
        east_array_push(result, acc);
    }
    array_unlock(arr);
    east_value_release(acc);
    return result;
}

/* ================================================================== */
/* ArrayGenerate (n, fn) -> new array                                 */
/* ================================================================== */
static EastValue *array_generate_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t count = args[0]->data.integer;
    EastValue *fn = args[1];
    /* Use the type from type_params if available via factory */
    EastValue *result = east_array_new(&east_null_type);
    for (int64_t i = 0; i < count; i++) {
        EastValue *idx = east_integer(i);
        EastValue *call_args[] = {idx};
        EastValue *val = call_fn(fn, call_args, 1);
        if (!val) {
            east_value_release(idx);
            east_value_release(result);
            return NULL;
        }
        east_array_push(result, val);
        east_value_release(val);
        east_value_release(idx);
    }
    return result;
}

/* ================================================================== */
/* ArraySort (arr, key_fn) -> new sorted array                        */
/* ================================================================== */

/* Comparison context for qsort_r-style sorting */
typedef struct {
    EastValue **keys;
} SortCtx;

/* Portable sort since qsort_r is not universally available */
static _Thread_local SortCtx *g_sort_ctx = NULL;

/* Order by key, then original position — a stable sort whatever qsort's
 * algorithm, as the reference's (JavaScript's Array.prototype.sort) is.
 * MSVC's qsort reorders equal keys. */
static int sort_compare_global(const void *a, const void *b)
{
    size_t ia = *(const size_t *)a;
    size_t ib = *(const size_t *)b;
    int c = east_value_compare(g_sort_ctx->keys[ia], g_sort_ctx->keys[ib]);
    if (c != 0) return c;
    return (ia > ib) - (ia < ib);
}

static EastValue *array_sort_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *key_fn = args[1];
    size_t len = east_array_len(arr);
    if (len == 0) return east_array_new(arr->data.array.elem_type);

    /* TypeScript sorts a copy and leaves the array unlocked, so what the
     * key function does to the array cannot reach the result. The result is
     * that copy, taken before any key is computed; nothing else holds it. */
    EastValue *result = east_array_new_with_capacity(arr->data.array.elem_type, len);
    EastValue **keys = east_alloc_array(len, sizeof(EastValue *));
    size_t *indices = east_alloc_array(len, sizeof(size_t));
    if (!result || !keys || !indices) {
        east_value_release(result);
        east_free(keys);
        east_free(indices);
        return out_of_memory();
    }
    EastValue **items = result->data.array.items;
    for (size_t i = 0; i < len; i++) {
        items[i] = east_array_get(arr, i);
        east_value_retain(items[i]);
    }
    result->data.array.len = len;

    for (size_t i = 0; i < len; i++) {
        indices[i] = i;
        EastValue *call_args[] = {items[i]};
        keys[i] = call_fn(key_fn, call_args, 1);
        if (!keys[i]) {
            for (size_t j = 0; j < i; j++)
                east_value_release(keys[j]);
            east_free(keys);
            east_free(indices);
            east_value_release(result);
            return NULL;
        }
    }

    SortCtx ctx = {.keys = keys};
    g_sort_ctx = &ctx;
    qsort(indices, len, sizeof(size_t), sort_compare_global);
    g_sort_ctx = NULL;

    /* The keys are done with; their buffer takes the permuted elements. */
    for (size_t i = 0; i < len; i++)
        east_value_release(keys[i]);
    for (size_t i = 0; i < len; i++)
        keys[i] = items[indices[i]];
    memcpy(items, keys, len * sizeof(EastValue *));
    east_free(keys);
    east_free(indices);
    return result;
}

/* ================================================================== */
/* ArraySortDefault (arr) -> new array sorted by East's total order   */
/* No key_fn — sorts elements directly via east_value_compare. Backs  */
/* east-py's keyless .sort(); not part of the TS builtin set.         */
/* ================================================================== */
static _Thread_local EastValue *g_sort_default_arr = NULL;

/* Stable, as ArraySort's order is: equal elements keep their positions. */
static int sort_default_compare_global(const void *a, const void *b)
{
    size_t ia = *(const size_t *)a;
    size_t ib = *(const size_t *)b;
    int c = east_value_compare(east_array_get(g_sort_default_arr, ia),
                               east_array_get(g_sort_default_arr, ib));
    if (c != 0) return c;
    return (ia > ib) - (ia < ib);
}

static EastValue *array_sort_default_impl(EastValue **args, size_t n)
{
    /* Not in TypeScript's table, so no compile checks what it is handed. */
    if (!east_builtin_arg_count("ArraySortDefault", n, 1)) return NULL;
    EastValue *arr = args[0];
    size_t len = east_array_len(arr);

    /* The result holds every element: its room and the permutation are had
     * before anything is sorted, so no element can be lost on the way. */
    EastValue *result = east_array_new_with_capacity(arr->data.array.elem_type, len);
    size_t *indices = east_alloc_array(len, sizeof(size_t));
    if (!result || !indices) {
        east_value_release(result);
        east_free(indices);
        return out_of_memory();
    }
    for (size_t i = 0; i < len; i++)
        indices[i] = i;

    g_sort_default_arr = arr;
    qsort(indices, len, sizeof(size_t), sort_default_compare_global);
    g_sort_default_arr = NULL;

    EastValue **items = result->data.array.items;
    for (size_t i = 0; i < len; i++) {
        items[i] = east_array_get(arr, indices[i]);
        east_value_retain(items[i]);
    }
    result->data.array.len = len;
    east_free(indices);
    return result;
}

/* ================================================================== */
/* ArraySortInPlace (arr, key_fn) -> void                             */
/* ================================================================== */
static EastValue *array_sort_in_place_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    ITER_GUARD_ARRAY(arr);
    EastValue *key_fn = args[1];
    size_t len = east_array_len(arr);
    if (len <= 1) return east_null();

    EastValue **keys = east_alloc_array(len, sizeof(EastValue *));
    size_t *indices = east_alloc_array(len, sizeof(size_t));
    if (!keys || !indices) {
        east_free(keys);
        east_free(indices);
        return out_of_memory();
    }
    /* Locked while the keys are computed, as TypeScript locks it for its
     * sort: the length the permutation below is built for stays the
     * array's. */
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        indices[i] = i;
        EastValue *call_args[] = {east_array_get(arr, i)};
        keys[i] = call_fn(key_fn, call_args, 1);
        if (!keys[i]) {
            array_unlock(arr);
            for (size_t j = 0; j < i; j++)
                east_value_release(keys[j]);
            east_free(keys);
            east_free(indices);
            return NULL;
        }
    }
    array_unlock(arr);

    SortCtx ctx = {.keys = keys};
    g_sort_ctx = &ctx;
    qsort(indices, len, sizeof(size_t), sort_compare_global);
    g_sort_ctx = NULL;

    /* The keys are done with; their buffer takes the permuted elements. */
    for (size_t i = 0; i < len; i++)
        east_value_release(keys[i]);
    EastValue **items = arr->data.array.items;
    for (size_t i = 0; i < len; i++)
        keys[i] = items[indices[i]];
    memcpy(items, keys, len * sizeof(EastValue *));
    east_free(keys);
    east_free(indices);
    return east_null();
}

/* ================================================================== */
/* ArrayIsSorted (arr, key_fn) -> bool                                */
/* ================================================================== */
static EastValue *array_is_sorted_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *key_fn = args[1];
    size_t len = east_array_len(arr);
    if (len <= 1) return east_boolean(true);

    array_lock(arr);
    EastValue *prev_key;
    {
        EastValue *call_args[] = {east_array_get(arr, 0)};
        prev_key = call_fn(key_fn, call_args, 1);
        if (!prev_key) {
            array_unlock(arr);
            return NULL;
        }
    }
    bool sorted = true;
    for (size_t i = 1; i < len && sorted; i++) {
        EastValue *call_args[] = {east_array_get(arr, i)};
        EastValue *key = call_fn(key_fn, call_args, 1);
        if (!key) {
            east_value_release(prev_key);
            array_unlock(arr);
            return NULL;
        }
        sorted = east_value_compare(prev_key, key) <= 0;
        east_value_release(prev_key);
        prev_key = key;
    }
    east_value_release(prev_key);
    array_unlock(arr);
    return east_boolean(sorted);
}

/* ================================================================== */
/* ArrayFindSortedFirst (arr, target, key_fn) -> int                  */
/* ================================================================== */
static EastValue *array_find_sorted_first_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *target = args[1];
    EastValue *key_fn = args[2];
    size_t left = 0, right = east_array_len(arr);
    array_lock(arr);
    while (left < right) {
        size_t mid = left + (right - left) / 2;
        EastValue *call_args[] = {east_array_get(arr, mid)};
        EastValue *key = call_fn(key_fn, call_args, 1);
        if (!key) {
            array_unlock(arr);
            return NULL;
        }
        if (east_value_compare(key, target) < 0) {
            left = mid + 1;
        } else {
            right = mid;
        }
        east_value_release(key);
    }
    array_unlock(arr);
    return east_integer((int64_t)left);
}

/* ================================================================== */
/* ArrayFindSortedLast (arr, target, key_fn) -> int                   */
/* ================================================================== */
static EastValue *array_find_sorted_last_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *target = args[1];
    EastValue *key_fn = args[2];
    size_t left = 0, right = east_array_len(arr);
    array_lock(arr);
    while (left < right) {
        size_t mid = left + (right - left) / 2;
        EastValue *call_args[] = {east_array_get(arr, mid)};
        EastValue *key = call_fn(key_fn, call_args, 1);
        if (!key) {
            array_unlock(arr);
            return NULL;
        }
        if (east_value_compare(key, target) <= 0) {
            left = mid + 1;
        } else {
            right = mid;
        }
        east_value_release(key);
    }
    array_unlock(arr);
    return east_integer((int64_t)left);
}

/* ================================================================== */
/* ArrayFindSortedRange (arr, target, key_fn) -> struct{start,end}    */
/* ================================================================== */
static EastValue *array_find_sorted_range_impl(EastValue **args, size_t n)
{
    /* A key function that raises fails the range: its error stands, and no
     * struct of missing fields is made. */
    EastValue *first = array_find_sorted_first_impl(args, n);
    if (!first) return NULL;
    EastValue *last = array_find_sorted_last_impl(args, n);
    if (!last) {
        east_value_release(first);
        return NULL;
    }
    const char *names[] = {"start", "end"};
    EastValue *vals[] = {first, last};
    EastValue *result = east_struct_new(names, vals, 2, NULL);
    east_value_release(first);
    east_value_release(last);
    return result;
}

/* ================================================================== */
/* ArrayFindFirst (arr, target, key_fn) -> Option<Integer>            */
/* ================================================================== */
static EastValue *array_find_first_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *target = args[1];
    EastValue *key_fn = args[2];
    /* The factory's type, read before any callback: one that runs another
     * Option builtin sets the shared one to that builtin's. */
    EastType *option_type = _option_ctx;
    size_t len = east_array_len(arr);
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        EastValue *call_args[] = {east_array_get(arr, i)};
        EastValue *key = call_fn(key_fn, call_args, 1);
        if (!key) {
            array_unlock(arr);
            return NULL;
        }
        bool found = east_value_compare(key, target) == 0;
        east_value_release(key);
        if (found) {
            array_unlock(arr);
            EastValue *at = east_integer((int64_t)i);
            if (!at) return out_of_memory();
            EastValue *some = east_variant_new("some", at, option_type);
            east_value_release(at);
            return some;
        }
    }
    array_unlock(arr);
    return east_variant_new("none", east_null(), option_type);
}

/* ================================================================== */
/* ArrayGetKeys (arr, indices, default_fn) -> array                   */
/* ================================================================== */
static EastValue *array_get_keys_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *indices = args[1];
    EastValue *default_fn = args[2];
    size_t idx_len = east_array_len(indices);
    EastValue *result = east_array_new(arr->data.array.elem_type);
    if (!result) return out_of_memory();
    /* As TypeScript's keys.map: neither array is locked, so the default
     * function may change either, and each step reads both as they stand.
     * An index the default function popped from `indices` is a hole in
     * TypeScript's result, which an Array here cannot hold: refused. */
    for (size_t i = 0; i < idx_len; i++) {
        EastValue *key = east_array_get(indices, i);
        if (!key) {
            char msg[128];
            snprintf(msg, sizeof(msg), "Array index %zu out of bounds", i);
            east_builtin_error(msg);
            east_value_release(result);
            return NULL;
        }
        int64_t index = key->data.integer;
        if (index >= 0 && (size_t)index < east_array_len(arr)) {
            east_array_push(result, east_array_get(arr, (size_t)index));
        } else {
            EastValue *call_args[] = {east_integer(index)};
            EastValue *def = call_fn(default_fn, call_args, 1);
            if (!def) {
                east_value_release(call_args[0]);
                east_value_release(result);
                return NULL;
            }
            east_array_push(result, def);
            east_value_release(def);
            east_value_release(call_args[0]);
        }
    }
    return result;
}

/* ================================================================== */
/* ArrayForEach (arr, fn) -> void                                     */
/* ================================================================== */
static EastValue *array_for_each_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *fn = args[1];
    size_t len = east_array_len(arr);
    arr->iter_lock++;
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), idx};
        EvalResult r = east_call(fn->data.function.compiled, call_args, 2);
        east_value_release(idx);
        if (r.status != EVAL_OK && r.status != EVAL_RETURN) {
            arr->iter_lock--;
            if (r.error_message) east_builtin_error(r.error_message);
            eval_result_free(&r);
            return NULL;
        }
        if (r.value) east_value_release(r.value);
    }
    arr->iter_lock--;
    return east_null();
}

/* ================================================================== */
/* ArrayFilterMap (arr, fn) -> array  (fn returns Option)             */
/* ================================================================== */
static EastValue *array_filter_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *fn = args[1];
    size_t len = east_array_len(arr);
    EastValue *result = east_array_new(arr->data.array.elem_type);
    if (!result) return out_of_memory();
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), idx};
        EastValue *opt = call_fn(fn, call_args, 2);
        if (!opt) {
            east_value_release(idx);
            east_value_release(result);
            array_unlock(arr);
            return NULL;
        }
        /* Check if variant is "some" */
        if (opt->kind == EAST_VAL_VARIANT && strcmp(east_variant_case_name(opt), "some") == 0) {
            east_array_push(result, opt->data.variant.value);
        }
        east_value_release(idx);
        east_value_release(opt);
    }
    array_unlock(arr);
    return result;
}

/* ================================================================== */
/* ArrayFirstMap (arr, fn) -> Option                                  */
/* ================================================================== */
static EastValue *array_first_map_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *fn = args[1];
    /* The factory's type, read before any callback (as ArrayFindFirst). */
    EastType *option_type = _option_ctx;
    size_t len = east_array_len(arr);
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), idx};
        EastValue *opt = call_fn(fn, call_args, 2);
        east_value_release(idx);
        if (!opt) {
            array_unlock(arr);
            return NULL;
        }
        if (opt->kind == EAST_VAL_VARIANT && strcmp(east_variant_case_name(opt), "some") == 0) {
            array_unlock(arr);
            return opt;
        }
        east_value_release(opt);
    }
    array_unlock(arr);
    return east_variant_new("none", east_null(), option_type);
}

/* ================================================================== */
/* ArrayMapReduce (arr, map_fn, reduce_fn) -> value                   */
/* ================================================================== */
static EastValue *array_map_reduce_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *map_fn = args[1];
    EastValue *reduce_fn = args[2];
    size_t len = east_array_len(arr);
    if (len == 0) {
        east_builtin_error("Cannot reduce empty array with no initial value");
        return NULL;
    }

    /* Map first element */
    array_lock(arr);
    EastValue *idx0 = east_integer(0);
    EastValue *map_args0[] = {east_array_get(arr, 0), idx0};
    EastValue *acc = call_fn(map_fn, map_args0, 2);
    east_value_release(idx0);

    for (size_t i = 1; acc && i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *map_args[] = {east_array_get(arr, i), idx};
        EastValue *mapped = call_fn(map_fn, map_args, 2);
        east_value_release(idx);
        if (!mapped) {
            east_value_release(acc);
            acc = NULL;
            break;
        }

        EastValue *reduce_args[] = {acc, mapped};
        EastValue *new_acc = call_fn(reduce_fn, reduce_args, 2);
        east_value_release(acc);
        east_value_release(mapped);
        acc = new_acc;
    }
    array_unlock(arr);
    return acc;
}

/* ================================================================== */
/* ArrayMerge (arr, index, value, fn) -> void                         */
/* ================================================================== */
static EastValue *array_merge_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    int64_t index = args[1]->data.integer;
    EastValue *value = args[2];
    EastValue *fn = args[3];
    size_t len = east_array_len(arr);
    if (index < 0 || (size_t)index >= len) {
        char msg[128];
        snprintf(msg, sizeof(msg), "Array index %lld out of bounds", (long long)index);
        east_builtin_error(msg);
        return NULL;
    }
    EastValue *old = east_array_get(arr, (size_t)index);
    EastValue *idx = east_integer(index);
    EastValue *call_args[] = {old, value, idx};
    EastValue *merged = call_fn(fn, call_args, 3);
    east_value_release(idx);
    if (!merged) return NULL;
    /* As TypeScript's `array[i] = merged` after the call. The array is not
     * locked, so the merger may have changed it: the value goes where index i
     * is now. An index just past the end extends the array by one, as the
     * assignment does; further past, TypeScript leaves holes, which an Array
     * here cannot hold, so that is refused. */
    size_t live = arr->data.array.len;
    if ((size_t)index < live) {
        /* call_fn returns owned; store directly in slot (transfers
         * ownership). A walk of this array may hold what is replaced. */
        EastValue *prev = arr->data.array.items[(size_t)index];
        if (!east_builtin_keep_replaced(arr, prev)) {
            east_value_release(merged);
            return NULL;
        }
        arr->data.array.items[(size_t)index] = merged;
        east_value_release(prev);
        return east_null();
    }
    if ((size_t)index == live) {
        bool pushed = array_push(arr, merged);
        east_value_release(merged);
        return pushed ? east_null() : out_of_memory();
    }
    east_value_release(merged);
    char msg[128];
    snprintf(msg, sizeof(msg), "Array index %lld out of bounds", (long long)index);
    east_builtin_error(msg);
    return NULL;
}

/* ================================================================== */
/* ArrayAppend (arr, other) -> void                                   */
/* ================================================================== */
static EastValue *array_append_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    ITER_GUARD_ARRAY(arr);
    EastValue *other = args[1];
    /* TypeScript spreads `other` before it pushes (array.push(...other)), so
     * an array appended to itself doubles once: its length is read first. The
     * room is made once, so no push below can be lost. */
    size_t other_len = east_array_len(other);
    size_t need;
    if (!east_size_add(arr->data.array.len, other_len, &need) || !array_reserve(arr, need))
        return out_of_memory();
    for (size_t i = 0; i < other_len; i++)
        east_array_push(arr, east_array_get(other, i));
    return east_null();
}

/* ================================================================== */
/* ArrayPrepend (arr, other) -> void                                  */
/* ================================================================== */
static EastValue *array_prepend_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    ITER_GUARD_ARRAY(arr);
    EastValue *other = args[1];
    size_t other_len = east_array_len(other);
    if (other_len == 0) return east_null();
    /* Room first, so nothing is shifted unless the array could grow; then
     * one shift, and `other`'s elements into the gap. TypeScript spreads
     * `other` before the unshift, so an array prepended to itself gets its
     * own elements, which the shift has moved past the gap. */
    size_t len = arr->data.array.len;
    size_t need;
    if (!east_size_add(len, other_len, &need) || !array_reserve(arr, need)) return out_of_memory();
    EastValue **items = arr->data.array.items;
    memmove(items + other_len, items, len * sizeof(EastValue *));
    for (size_t i = 0; i < other_len; i++) {
        EastValue *val = other == arr ? items[other_len + i] : east_array_get(other, i);
        east_value_retain(val);
        items[i] = val;
    }
    arr->data.array.len = need;
    return east_null();
}

/* ================================================================== */
/* ArrayMergeAll (arr, other, fn) -> void                             */
/* ================================================================== */
static EastValue *array_merge_all_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    FROZEN_GUARD(arr);
    EastValue *other = args[1];
    EastValue *fn = args[2];
    /* As TypeScript: both arrays locked for the walk, every step reading
     * both as they stand, and an `other` longer than the array failing at the
     * first index past the array's end. */
    array_lock(arr);
    array_lock(other);
    bool ok = true;
    for (size_t i = 0; ok && i < east_array_len(other); i++) {
        if (i >= arr->data.array.len) {
            char msg[128];
            snprintf(msg, sizeof(msg), "Array index %zu out of bounds", i);
            east_builtin_error(msg);
            ok = false;
            break;
        }
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), east_array_get(other, i), idx};
        EastValue *merged = call_fn(fn, call_args, 3);
        east_value_release(idx);
        if (!merged) {
            ok = false;
            break;
        }
        /* call_fn returns owned; store directly in slot (transfers
         * ownership). A walk of this array may hold what is replaced. */
        EastValue *prev = arr->data.array.items[i];
        if (!east_builtin_keep_replaced(arr, prev)) {
            east_value_release(merged);
            ok = false;
            break;
        }
        arr->data.array.items[i] = merged;
        east_value_release(prev);
    }
    array_unlock(other);
    array_unlock(arr);
    return ok ? east_null() : NULL;
}

/* ================================================================== */
/* ArrayStringJoin (arr, delimiter) -> string                         */
/* ================================================================== */
static EastValue *array_string_join_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    const char *delim = args[1]->data.string.data;
    size_t dlen = args[1]->data.string.len;
    size_t len = east_array_len(arr);
    if (len == 0) return east_string("");

    /* The length, summed so it cannot wrap: a join longer than a size can
     * say fails as JavaScript's join fails, with its message. One byte more
     * must fit too, for the string's terminator. */
    size_t total = 0;
    for (size_t i = 0; i < len; i++) {
        bool fits = east_size_add(total, east_array_get(arr, i)->data.string.len, &total) &&
                    (i == 0 || east_size_add(total, dlen, &total));
        size_t with_nul;
        if (!fits || !east_size_add(total, 1, &with_nul)) {
            east_builtin_error("Invalid string length");
            return NULL;
        }
    }
    EastValue *result = east_string_len(NULL, total);
    if (!result) return out_of_memory();
    char *dst = result->data.string.data;
    for (size_t i = 0; i < len; i++) {
        if (i > 0) {
            memcpy(dst, delim, dlen);
            dst += dlen;
        }
        EastValue *s = east_array_get(arr, i);
        memcpy(dst, s->data.string.data, s->data.string.len);
        dst += s->data.string.len;
    }
    return result;
}

/* ================================================================== */
/* ArrayToSet (arr, key_fn) -> set                                    */
/* ================================================================== */
static EastValue *array_to_set_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *key_fn = args[1];
    size_t len = east_array_len(arr);
    EastValue *result = east_set_new(arr->data.array.elem_type);
    if (!result) return out_of_memory();
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), idx};
        EastValue *key = call_fn(key_fn, call_args, 2);
        if (!key) {
            east_value_release(idx);
            east_value_release(result);
            array_unlock(arr);
            return NULL;
        }
        east_set_insert(result, key);
        east_value_release(key);
        east_value_release(idx);
    }
    array_unlock(arr);
    return result;
}

/* ================================================================== */
/* ArrayToDict (arr, key_fn, value_fn, merge_fn) -> dict              */
/* ================================================================== */
static EastValue *array_to_dict_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *key_fn = args[1];
    EastValue *value_fn = args[2];
    EastValue *merge_fn = args[3];
    size_t len = east_array_len(arr);
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    if (!result) return out_of_memory();
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        /* TypeScript reads the element once and gives that one to both
         * callbacks, even if the key function replaced it in the array: it
         * is held for the step. */
        EastValue *elem = east_array_get(arr, i);
        east_value_retain(elem);
        EastValue *idx = east_integer((int64_t)i);
        EastValue *kargs[] = {elem, idx};
        EastValue *key = call_fn(key_fn, kargs, 2);
        EastValue *val = NULL;
        if (key) {
            EastValue *vargs[] = {elem, idx};
            val = call_fn(value_fn, vargs, 2);
        }
        east_value_release(elem);
        east_value_release(idx);
        if (!val) {
            east_value_release(key);
            east_value_release(result);
            array_unlock(arr);
            return NULL;
        }
        EastValue *existing = NULL;
        if (east_dict_find(result, key, &existing)) {
            /* `existing` is the result's, which no callback can reach. */
            EastValue *margs[] = {existing, val, key};
            EastValue *merged = call_fn(merge_fn, margs, 3);
            if (!merged) {
                east_value_release(key);
                east_value_release(val);
                east_value_release(result);
                array_unlock(arr);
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
    array_unlock(arr);
    return result;
}

/* ================================================================== */
/* ArrayFlattenToArray (arr, fn) -> array                             */
/* ================================================================== */
static EastValue *array_flatten_to_array_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *fn = args[1];
    size_t len = east_array_len(arr);
    EastValue *result = east_array_new(&east_null_type);
    if (!result) return out_of_memory();
    /* As TypeScript's flatMap, which leaves the array unlocked: the elements
     * are read as they stand, those the callback removed are skipped, and
     * those it added past the first length are not visited. */
    for (size_t i = 0; i < len && i < east_array_len(arr); i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), idx};
        EastValue *mapped = call_fn(fn, call_args, 2);
        if (!mapped) {
            east_value_release(idx);
            east_value_release(result);
            return NULL;
        }
        /* mapped should be an array -- flatten it */
        for (size_t j = 0; j < east_array_len(mapped); j++)
            east_array_push(result, east_array_get(mapped, j));
        east_value_release(mapped);
        east_value_release(idx);
    }
    return result;
}

/* ================================================================== */
/* ArrayFlattenToSet (arr, fn) -> set                                 */
/* ================================================================== */
static EastValue *array_flatten_to_set_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *fn = args[1];
    size_t len = east_array_len(arr);
    EastValue *result = east_set_new(&east_null_type);
    if (!result) return out_of_memory();
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), idx};
        EastValue *mapped = call_fn(fn, call_args, 2);
        east_value_release(idx);
        /* A set the callback returned that is read lazily is read whole;
         * no callback runs while its elements are inserted. */
        EastValue *set = mapped ? east_paged_hydrated(mapped) : NULL;
        bool ok = set != NULL;
        if (ok && set->kind == EAST_VAL_SET) {
            ok = east_set_sync(set);
            if (!ok) east_builtin_error("out of memory");
            size_t count = east_set_len(set);
            for (size_t j = 0; ok && j < count; j++)
                east_set_insert(result, east_set_at(set, j));
        }
        east_value_release(mapped);
        if (!ok) {
            east_value_release(result);
            array_unlock(arr);
            return NULL;
        }
    }
    array_unlock(arr);
    return result;
}

/* ================================================================== */
/* ArrayFlattenToDict (arr, fn, merge_fn) -> dict                     */
/* ================================================================== */
static EastValue *array_flatten_to_dict_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *fn = args[1];
    EastValue *merge_fn = args[2];
    size_t len = east_array_len(arr);
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    if (!result) return out_of_memory();
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), idx};
        EastValue *mapped = call_fn(fn, call_args, 2);
        east_value_release(idx);
        EastValue *dict = mapped ? east_paged_hydrated(mapped) : NULL;
        bool ok = dict != NULL && east_dict_merge_into(result, dict, merge_fn, NULL, call_fn);
        east_value_release(mapped);
        if (!ok) {
            east_value_release(result);
            array_unlock(arr);
            return NULL;
        }
    }
    array_unlock(arr);
    return result;
}

/* ================================================================== */
/* ArrayGroupFold (arr, key_fn, init_fn, fold_fn) -> dict             */
/* ================================================================== */
static EastValue *array_group_fold_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    EastValue *key_fn = args[1];
    EastValue *init_fn = args[2];
    EastValue *fold_fn = args[3];
    size_t len = east_array_len(arr);
    EastValue *result = east_dict_new(&east_null_type, &east_null_type);
    if (!result) return out_of_memory();
    array_lock(arr);
    for (size_t i = 0; i < len; i++) {
        /* As TypeScript: the element is read once and the same one folded,
         * held for the step; a group's first accumulator is the init
         * function's, folded before anything is stored. The accumulator
         * otherwise is the result's, which no callback can reach. */
        EastValue *elem = east_array_get(arr, i);
        east_value_retain(elem);
        EastValue *idx = east_integer((int64_t)i);
        EastValue *kargs[] = {elem, idx};
        EastValue *key = call_fn(key_fn, kargs, 2);
        EastValue *new_acc = NULL;
        if (key) {
            EastValue *acc = NULL;
            EastValue *fresh = NULL;
            if (!east_dict_find(result, key, &acc)) {
                EastValue *iargs[] = {key};
                acc = fresh = call_fn(init_fn, iargs, 1);
            }
            if (acc) {
                EastValue *fargs[] = {acc, elem, idx};
                new_acc = call_fn(fold_fn, fargs, 3);
            }
            east_value_release(fresh);
        }
        east_value_release(elem);
        east_value_release(idx);
        if (!new_acc) {
            east_value_release(key);
            east_value_release(result);
            array_unlock(arr);
            return NULL;
        }
        east_dict_set(result, key, new_acc);
        east_value_release(new_acc);
        east_value_release(key);
    }
    array_unlock(arr);
    return result;
}

/* ================================================================== */
/* ArrayToTree (arr, key_fn, parent_fn, build_fn) -> Array<N>  (#948) */
/* ================================================================== */

/* K and N, set by the factory immediately before the impl runs. The impl
 * copies them before its first callback, which may run another toTree. */
static _Thread_local EastType *s_array_tree_key_type = NULL;
static _Thread_local EastType *s_array_tree_node_type = NULL;

typedef struct {
    EastValue *arr;
    EastValue *build_fn;
} ArrayTreeBuild;

static EastValue *array_tree_build(void *ctx, size_t i, EastValue *children)
{
    ArrayTreeBuild *b = ctx;
    EastValue *idx = east_integer((int64_t)i);
    EastValue *call_args[] = {east_array_get(b->arr, i), idx, children};
    EastValue *node = call_fn(b->build_fn, call_args, 3);
    east_value_release(idx);
    return node;
}

static EastValue *array_to_tree_impl(EastValue **args, size_t n)
{
    (void)n;
    EastType *key_type = s_array_tree_key_type;
    EastType *node_type = s_array_tree_node_type;
    EastValue *arr = args[0];
    EastValue *key_fn = args[1];
    EastValue *parent_fn = args[2];
    EastValue *build_fn = args[3];
    size_t len = east_array_len(arr);
    EastValue *result = NULL;
    size_t nkeys = 0;
    EastValue **keys = malloc((len + 1) * sizeof(EastValue *));
    ptrdiff_t *parents = malloc((len + 1) * sizeof(ptrdiff_t));
    size_t *order = malloc((len + 1) * sizeof(size_t));
    size_t *child_counts = malloc((len + 1) * sizeof(size_t));
    /* each key's source index */
    EastValue *index = east_dict_new(&east_null_type, &east_null_type);
    if (!keys || !parents || !order || !child_counts) {
        east_builtin_error("out of memory");
        goto done;
    }
    arr->iter_lock++;
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), idx};
        EastValue *key = call_fn(key_fn, call_args, 2);
        east_value_release(idx);
        if (!key) goto unlock;
        EastValue *seen = NULL;
        if (east_dict_find(index, key, &seen)) {
            east_tree_key_error("duplicate key", key, key_type);
            east_value_release(key);
            goto unlock;
        }
        EastValue *pos = east_integer((int64_t)i);
        east_dict_set(index, key, pos);
        east_value_release(pos);
        keys[nkeys++] = key;
    }
    for (size_t i = 0; i < len; i++) {
        EastValue *idx = east_integer((int64_t)i);
        EastValue *call_args[] = {east_array_get(arr, i), idx};
        EastValue *parent = call_fn(parent_fn, call_args, 2);
        east_value_release(idx);
        if (!parent) goto unlock;
        parents[i] = -1;
        EastValue *pos = NULL;
        if (strcmp(east_variant_case_name(parent), "some") == 0 &&
            east_dict_find(index, parent->data.variant.value, &pos))
            parents[i] = (ptrdiff_t)pos->data.integer;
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
    ArrayTreeBuild b = {.arr = arr, .build_fn = build_fn};
    result = east_tree_build(order, child_counts, len, node_type, array_tree_build, &b);
unlock:
    arr->iter_lock--;
done:
    for (size_t i = 0; i < nkeys; i++)
        east_value_release(keys[i]);
    free(keys);
    free(parents);
    free(order);
    free(child_counts);
    east_value_release(index);
    return result;
}

/* ================================================================== */
/* ArrayFlattenTree (arr, children_fn) -> Array<{path, node}> (#1434)  */
/* ================================================================== */

/* Every node of the tree whose roots are the array's elements, with its path
 * of indices, depth first (east_tree_flatten). children_fn takes (element,
 * index). */
static EastValue *array_flatten_tree_children(void *ctx, EastValue *node, EastValue *step)
{
    EastValue *call_args[] = {node, step};
    return call_fn(ctx, call_args, 2);
}

static EastValue *array_flatten_tree_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *arr = args[0];
    arr->iter_lock++;
    EastValue *result = east_tree_flatten(arr, array_flatten_tree_children, args[1]);
    arr->iter_lock--;
    return result;
}

/* ================================================================== */
/* ArrayEncodeCsv                                                     */
/* ================================================================== */

static _Thread_local EastType *csv_encode_struct_type_ctx = NULL;

static EastValue *array_encode_csv_impl2(EastValue **args, size_t n)
{
    EastType *struct_type = csv_encode_struct_type_ctx;
    if (!struct_type) {
        east_builtin_error("CSV encode: no type context");
        return NULL;
    }

    /* Build array type from struct type */
    EastType *arr_type = east_array_type(struct_type);

    /* args[0] = array, args[1] = config (optional) */
    EastValue *config = (n > 1) ? args[1] : NULL;
    size_t csv_len = 0;
    char *error_msg = NULL;
    char *csv_str = east_csv_encode_len_with_error(args[0], arr_type, config, &csv_len, &error_msg);
    east_type_release(arr_type);

    if (!csv_str) {
        if (error_msg) {
            size_t cap = strlen("Failed to encode CSV data: ") + strlen(error_msg) + 1;
            char *msg = malloc(cap);
            if (msg) {
                snprintf(msg, cap, "Failed to encode CSV data: %s", error_msg);
                east_builtin_error(msg);
                free(msg);
            } else {
                east_builtin_error(error_msg);
            }
            free(error_msg);
        } else {
            east_builtin_error("Failed to encode CSV data");
        }
        return NULL;
    }
    free(error_msg);

    EastValue *result = east_blob((const uint8_t *)csv_str, csv_len);
    free(csv_str);
    return result;
}

/* --- factory functions --- */

static BuiltinImpl array_generate_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_generate_impl;
}
static BuiltinImpl array_range_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_range_impl;
}
static BuiltinImpl array_linspace_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_linspace_impl;
}
static BuiltinImpl array_size_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_size_impl;
}
static BuiltinImpl array_has_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_has_impl;
}
static BuiltinImpl array_get_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_get_impl;
}
static BuiltinImpl array_get_or_default_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_get_or_default_impl;
}
static BuiltinImpl array_try_get_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    if (_option_ctx) east_type_release(_option_ctx);
    _option_ctx = east_builtin_option_type(tp[0]);
    return _option_ctx ? array_try_get_impl : NULL;
}
static BuiltinImpl array_update_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_update_impl;
}
static BuiltinImpl array_merge_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_merge_impl;
}
static BuiltinImpl array_push_last_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_push_last_impl;
}
static BuiltinImpl array_pop_last_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_pop_last_impl;
}
static BuiltinImpl array_push_first_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_push_first_impl;
}
static BuiltinImpl array_pop_first_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_pop_first_impl;
}
static BuiltinImpl array_append_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_append_impl;
}
static BuiltinImpl array_prepend_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_prepend_impl;
}
static BuiltinImpl array_merge_all_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_merge_all_impl;
}
static BuiltinImpl array_clear_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_clear_impl;
}
static BuiltinImpl array_sort_in_place_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_sort_in_place_impl;
}
static BuiltinImpl array_reverse_in_place_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_reverse_in_place_impl;
}
static BuiltinImpl array_sort_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_sort_impl;
}
static BuiltinImpl array_sort_default_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_sort_default_impl;
}
static BuiltinImpl array_reverse_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_reverse_impl;
}
static BuiltinImpl array_is_sorted_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_is_sorted_impl;
}
static BuiltinImpl array_find_sorted_first_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    if (_option_ctx) east_type_release(_option_ctx);
    _option_ctx = east_builtin_option_type(&east_integer_type);
    return array_find_sorted_first_impl;
}
static BuiltinImpl array_find_sorted_last_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    if (_option_ctx) east_type_release(_option_ctx);
    _option_ctx = east_builtin_option_type(&east_integer_type);
    return array_find_sorted_last_impl;
}
static BuiltinImpl array_find_sorted_range_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    if (_option_ctx) east_type_release(_option_ctx);
    _option_ctx = east_builtin_option_type(&east_integer_type);
    return array_find_sorted_range_impl;
}
static BuiltinImpl array_find_first_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    if (_option_ctx) east_type_release(_option_ctx);
    _option_ctx = east_builtin_option_type(&east_integer_type);
    return _option_ctx ? array_find_first_impl : NULL;
}
static BuiltinImpl array_concat_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_concat_impl;
}
static BuiltinImpl array_slice_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_slice_impl;
}
static BuiltinImpl array_get_keys_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_get_keys_impl;
}
static BuiltinImpl array_for_each_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_for_each_impl;
}
static BuiltinImpl array_copy_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_copy_impl;
}
static BuiltinImpl array_map_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_map_impl;
}
static BuiltinImpl array_filter_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_filter_impl;
}
static BuiltinImpl array_filter_map_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_filter_map_impl;
}
static BuiltinImpl array_first_map_factory(EastType **tp, size_t ntp)
{
    /* tp = [T, T2]: the result, and its `none`, is an Option<T2>. */
    EAST_TYPE_PARAMS(ntp, 2);
    if (_option_ctx) east_type_release(_option_ctx);
    _option_ctx = east_builtin_option_type(tp[1]);
    return _option_ctx ? array_first_map_impl : NULL;
}
static BuiltinImpl array_map_reduce_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_map_reduce_impl;
}
static BuiltinImpl array_fold_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_fold_impl;
}
static BuiltinImpl array_scan_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_scan_impl;
}
static BuiltinImpl array_string_join_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_string_join_impl;
}
static BuiltinImpl array_to_set_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_to_set_impl;
}
static BuiltinImpl array_to_dict_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_to_dict_impl;
}
static BuiltinImpl array_flatten_to_array_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_flatten_to_array_impl;
}
static BuiltinImpl array_flatten_to_set_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_flatten_to_set_impl;
}
static BuiltinImpl array_flatten_to_dict_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_flatten_to_dict_impl;
}
static BuiltinImpl array_group_fold_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_group_fold_impl;
}
static BuiltinImpl array_to_tree_factory(EastType **tp, size_t ntp)
{
    /* tp = [T, K, N] */
    EAST_TYPE_PARAMS(ntp, 3);
    s_array_tree_key_type = tp[1];
    s_array_tree_node_type = tp[2];
    return array_to_tree_impl;
}
static BuiltinImpl array_flatten_tree_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return array_flatten_tree_impl;
}
static BuiltinImpl array_encode_csv_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 2);
    csv_encode_struct_type_ctx = tp[0];
    return array_encode_csv_impl2;
}

/* --- registration --- */

void east_register_array_builtins(BuiltinRegistry *reg)
{
    builtin_registry_register(reg, "ArrayGenerate", array_generate_factory);
    builtin_registry_register(reg, "ArrayRange", array_range_factory);
    builtin_registry_register(reg, "ArrayLinspace", array_linspace_factory);
    builtin_registry_register(reg, "ArraySize", array_size_factory);
    builtin_registry_register(reg, "ArrayHas", array_has_factory);
    builtin_registry_register(reg, "ArrayGet", array_get_factory);
    builtin_registry_register(reg, "ArrayGetOrDefault", array_get_or_default_factory);
    builtin_registry_register(reg, "ArrayTryGet", array_try_get_factory);
    builtin_registry_register(reg, "ArrayUpdate", array_update_factory);
    builtin_registry_register(reg, "ArrayMerge", array_merge_factory);
    builtin_registry_register(reg, "ArrayPushLast", array_push_last_factory);
    builtin_registry_register(reg, "ArrayPopLast", array_pop_last_factory);
    builtin_registry_register(reg, "ArrayPushFirst", array_push_first_factory);
    builtin_registry_register(reg, "ArrayPopFirst", array_pop_first_factory);
    builtin_registry_register(reg, "ArrayAppend", array_append_factory);
    builtin_registry_register(reg, "ArrayPrepend", array_prepend_factory);
    builtin_registry_register(reg, "ArrayMergeAll", array_merge_all_factory);
    builtin_registry_register(reg, "ArrayClear", array_clear_factory);
    builtin_registry_register(reg, "ArraySortInPlace", array_sort_in_place_factory);
    builtin_registry_register(reg, "ArrayReverseInPlace", array_reverse_in_place_factory);
    builtin_registry_register(reg, "ArraySort", array_sort_factory);
    builtin_registry_register(reg, "ArraySortDefault", array_sort_default_factory);
    builtin_registry_register(reg, "ArrayReverse", array_reverse_factory);
    builtin_registry_register(reg, "ArrayIsSorted", array_is_sorted_factory);
    builtin_registry_register(reg, "ArrayFindSortedFirst", array_find_sorted_first_factory);
    builtin_registry_register(reg, "ArrayFindSortedLast", array_find_sorted_last_factory);
    builtin_registry_register(reg, "ArrayFindSortedRange", array_find_sorted_range_factory);
    builtin_registry_register(reg, "ArrayFindFirst", array_find_first_factory);
    builtin_registry_register(reg, "ArrayConcat", array_concat_factory);
    builtin_registry_register(reg, "ArraySlice", array_slice_factory);
    builtin_registry_register(reg, "ArrayGetKeys", array_get_keys_factory);
    builtin_registry_register(reg, "ArrayForEach", array_for_each_factory);
    builtin_registry_register(reg, "ArrayCopy", array_copy_factory);
    builtin_registry_register(reg, "ArrayMap", array_map_factory);
    builtin_registry_register(reg, "ArrayFilter", array_filter_factory);
    builtin_registry_register(reg, "ArrayFilterMap", array_filter_map_factory);
    builtin_registry_register(reg, "ArrayFirstMap", array_first_map_factory);
    builtin_registry_register(reg, "ArrayMapReduce", array_map_reduce_factory);
    builtin_registry_register(reg, "ArrayFold", array_fold_factory);
    builtin_registry_register(reg, "ArrayScan", array_scan_factory);
    builtin_registry_register(reg, "ArrayStringJoin", array_string_join_factory);
    builtin_registry_register(reg, "ArrayToSet", array_to_set_factory);
    builtin_registry_register(reg, "ArrayToDict", array_to_dict_factory);
    builtin_registry_register(reg, "ArrayFlattenToArray", array_flatten_to_array_factory);
    builtin_registry_register(reg, "ArrayFlattenToSet", array_flatten_to_set_factory);
    builtin_registry_register(reg, "ArrayFlattenToDict", array_flatten_to_dict_factory);
    builtin_registry_register(reg, "ArrayGroupFold", array_group_fold_factory);
    builtin_registry_register(reg, "ArrayToTree", array_to_tree_factory);
    builtin_registry_register(reg, "ArrayFlattenTree", array_flatten_tree_factory);
    builtin_registry_register(reg, "ArrayEncodeCsv", array_encode_csv_factory);
}
