/*
 * Callbacks that change the collection a builtin is walking.
 *
 * Each case runs an Array, Set or Dict builtin with a callback that deletes
 * from, clears, appends to or replaces entries of the very collection being
 * walked — through the builtins a program would call — and checks what the
 * TypeScript reference does with the same program: the error a locked walk
 * raises, or the result an unlocked one gives.
 *
 * The callbacks are host functions (east_foreign_function, as east-py passes
 * one), which hold no reference to their arguments: a builtin that keeps an
 * element past a call without holding it reads freed memory here, which the
 * ASan tree reports, and a leaked value is reported by LSan.
 */
#include <east/builtins.h>
#include <east/compiler.h>
#include <east/east.h>
#include <east/type_of_type.h>
#include <east/types.h>
#include <east/values.h>

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int failures = 0;

#define CHECK(cond, ...)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__);                                   \
            fprintf(stderr, __VA_ARGS__);                                                          \
            fprintf(stderr, "\n");                                                                 \
            failures++;                                                                            \
        }                                                                                          \
    } while (0)

static BuiltinRegistry *g_reg;
static EastType *g_int_tp[3] = {&east_integer_type, &east_integer_type, &east_integer_type};

static const char *ARRAY_LOCKED = "Cannot modify Array during iteration";
static const char *SET_LOCKED = "Cannot modify Set during iteration";
static const char *DICT_LOCKED = "Cannot modify Dict during iteration";

/* ------------------------------------------------------------------ */
/* Running builtins                                                    */
/* ------------------------------------------------------------------ */

/* How many type parameters a builtin run here takes, as TypeScript's builtin
 * table gives them: a factory that reads its type parameters takes exactly
 * that many. The builtins run here that are not listed read none. */
static size_t type_param_count(const char *name)
{
    static const struct {
        const char *name;
        size_t count;
    } takes[] = {{"ArrayFirstMap", 2}, {"SetInsert", 1},  {"SetDelete", 1},  {"SetFirstMap", 2},
                 {"DictInsert", 2},    {"DictUpdate", 2}, {"DictDelete", 2}, {"DictFirstMap", 3}};
    for (size_t i = 0; i < sizeof takes / sizeof *takes; i++)
        if (strcmp(takes[i].name, name) == 0) return takes[i].count;
    return 0;
}

/* Runs builtin `name` (every type parameter Integer) over `args`: its
 * result, owned, or NULL with *err the error it posted (owned). */
static EastValue *run(const char *name, EastValue **args, size_t n, char **err)
{
    free(east_builtin_get_error());
    *err = NULL;
    BuiltinImpl impl = builtin_registry_get(g_reg, name, g_int_tp, type_param_count(name));
    if (!impl) {
        *err = strdup("no such builtin");
        return NULL;
    }
    EastValue *r = impl(args, n);
    if (!r) *err = east_builtin_get_error();
    return r;
}

/* Runs a builtin that must succeed, dropping its result. */
static void run_ok(const char *name, EastValue **args, size_t n, const char *what)
{
    char *err = NULL;
    EastValue *r = run(name, args, n, &err);
    CHECK(r != NULL, "%s: %s failed: %s", what, name, err ? err : "(no message)");
    east_value_release(r);
    free(err);
}

/* Runs a builtin that must fail with `expected`. */
static void run_fails(const char *name, EastValue **args, size_t n, const char *expected,
                      const char *what)
{
    char *err = NULL;
    EastValue *r = run(name, args, n, &err);
    CHECK(r == NULL, "%s: %s succeeded, expected \"%s\"", what, name, expected);
    CHECK(err && strcmp(err, expected) == 0, "%s: error \"%s\", expected \"%s\"", what,
          err ? err : "(none)", expected);
    east_value_release(r);
    free(err);
}

/* ------------------------------------------------------------------ */
/* Callbacks                                                           */
/* ------------------------------------------------------------------ */

typedef struct Cb Cb;
typedef EvalResult (*CbBody)(Cb *cb, EastValue **args, size_t n);

/* A callback: its body, the collection it changes and a second value it
 * uses (both borrowed), and how often it has run. */
struct Cb {
    CbBody body;
    EastValue *target;
    EastValue *other;
    int calls;
};

static EvalResult cb_invoke(EastCompiledFn *self, EastValue **args, size_t n)
{
    Cb *cb = self->invoke_userdata;
    cb->calls++;
    return cb->body(cb, args, n);
}

static EastValue *fn_of(Cb *cb)
{
    return east_foreign_function(cb_invoke, cb, NULL, NULL);
}

/* Runs a builtin from inside a callback, as the program's own call would:
 * false when it fails, with *out the error the callback then returns. */
static bool call_in(const char *name, EastValue **args, size_t n, EvalResult *out)
{
    char *err = NULL;
    EastValue *r = run(name, args, n, &err);
    if (r) {
        east_value_release(r);
        return true;
    }
    *out = eval_error(err ? err : "(no message)");
    free(err);
    return false;
}

static EvalResult ok_int(int64_t v)
{
    return eval_ok(east_integer(v));
}

static int64_t int_of(EastValue *v)
{
    return v && v->kind == EAST_VAL_INTEGER ? v->data.integer : INT64_MIN;
}

/* ------------------------------------------------------------------ */
/* Values                                                              */
/* ------------------------------------------------------------------ */

/* Each element a fresh Integer the collection alone holds. */
static EastValue *int_array(const int64_t *xs, size_t n)
{
    EastValue *a = east_array_new(&east_integer_type);
    for (size_t i = 0; i < n; i++) {
        EastValue *x = east_integer(xs[i]);
        east_array_push(a, x);
        east_value_release(x);
    }
    return a;
}

static EastValue *int_set(const int64_t *xs, size_t n)
{
    EastValue *s = east_set_new(&east_integer_type);
    for (size_t i = 0; i < n; i++) {
        EastValue *x = east_integer(xs[i]);
        east_set_insert(s, x);
        east_value_release(x);
    }
    return s;
}

static EastValue *int_dict(const int64_t *ks, const int64_t *vs, size_t n)
{
    EastValue *d = east_dict_new(&east_integer_type, &east_integer_type);
    for (size_t i = 0; i < n; i++) {
        EastValue *k = east_integer(ks[i]);
        EastValue *v = east_integer(vs[i]);
        east_dict_set(d, k, v);
        east_value_release(k);
        east_value_release(v);
    }
    return d;
}

static bool array_is(EastValue *a, const int64_t *xs, size_t n)
{
    if (!a || a->kind != EAST_VAL_ARRAY || a->data.array.len != n) return false;
    for (size_t i = 0; i < n; i++)
        if (int_of(a->data.array.items[i]) != xs[i]) return false;
    return true;
}

static bool dict_is(EastValue *d, const int64_t *ks, const int64_t *vs, size_t n)
{
    if (!d || d->kind != EAST_VAL_DICT || east_dict_len(d) != n || !east_dict_sync(d)) return false;
    for (size_t i = 0; i < n; i++)
        if (int_of(east_dict_key_at(d, i)) != ks[i] || int_of(east_dict_val_at(d, i)) != vs[i])
            return false;
    return true;
}

static bool set_is(EastValue *s, const int64_t *xs, size_t n)
{
    if (!s || s->kind != EAST_VAL_SET || east_set_len(s) != n || !east_set_sync(s)) return false;
    for (size_t i = 0; i < n; i++)
        if (int_of(east_set_at(s, i)) != xs[i]) return false;
    return true;
}

/* The Option type a builtin stamps an Option<inner> result with. */
static EastType *option_of(EastType *inner)
{
    const char *names[] = {"none", "some"};
    EastType *types[] = {&east_null_type, inner};
    return east_variant_type(names, types, 2);
}

/* ------------------------------------------------------------------ */
/* Callback bodies                                                     */
/* ------------------------------------------------------------------ */

static EvalResult body_clear_array(Cb *cb, EastValue **args, size_t n)
{
    (void)args;
    (void)n;
    EvalResult e;
    EastValue *a[] = {cb->target};
    if (!call_in("ArrayClear", a, 1, &e)) return e;
    return ok_int(42);
}

static EvalResult body_pop_array(Cb *cb, EastValue **args, size_t n)
{
    (void)args;
    (void)n;
    EvalResult e;
    EastValue *a[] = {cb->target};
    if (!call_in("ArrayPopLast", a, 1, &e)) return e;
    return ok_int(42);
}

static EvalResult body_push_array(Cb *cb, EastValue **args, size_t n)
{
    (void)args;
    (void)n;
    EvalResult e;
    EastValue *x = east_integer(4);
    EastValue *a[] = {cb->target, x};
    bool ok = call_in("ArrayPushLast", a, 2, &e);
    east_value_release(x);
    if (!ok) return e;
    return ok_int(42);
}

/* filter's predicate (x, i): replaces element i with 99, keeps it. */
static EvalResult body_update_keep(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    EvalResult e;
    EastValue *v = east_integer(99);
    EastValue *a[] = {cb->target, args[1], v};
    bool ok = call_in("ArrayUpdate", a, 3, &e);
    east_value_release(v);
    if (!ok) return e;
    return eval_ok(east_boolean(true));
}

/* a sort key (x): clears the array on the first call, keys by value. */
static EvalResult body_clear_then_key(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    int64_t x = int_of(args[0]);
    if (cb->calls == 1) {
        EvalResult e;
        EastValue *a[] = {cb->target};
        if (!call_in("ArrayClear", a, 1, &e)) return e;
    }
    return ok_int(x);
}

/* ArrayGetKeys' default (index): pops `target` on its first call. */
static EvalResult body_pop_then_scaled(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    int64_t index = int_of(args[0]);
    if (cb->calls == 1) {
        EvalResult e;
        EastValue *a[] = {cb->target};
        if (!call_in("ArrayPopLast", a, 1, &e)) return e;
    }
    return ok_int(index * 10);
}

static EvalResult body_clear_then_scaled(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    int64_t index = int_of(args[0]);
    if (cb->calls == 1) {
        EvalResult e;
        EastValue *a[] = {cb->target};
        if (!call_in("ArrayClear", a, 1, &e)) return e;
    }
    return ok_int(index * 10);
}

/* flatMap's fn (x, i): pops the array's last element on the first call, and
 * gives [x]. */
static EvalResult body_pop_then_singleton(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    int64_t x = int_of(args[0]);
    if (cb->calls == 1) {
        EvalResult e;
        EastValue *a[] = {cb->target};
        if (!call_in("ArrayPopLast", a, 1, &e)) return e;
    }
    return eval_ok(int_array(&x, 1));
}

/* flattenToDict's fn: the first call gives {1: 10, 2: 20}, every later one
 * `other`, a dict the test holds. */
static EvalResult body_dicts(Cb *cb, EastValue **args, size_t n)
{
    (void)args;
    (void)n;
    if (cb->calls == 1) {
        const int64_t ks[] = {1, 2}, vs[] = {10, 20};
        return eval_ok(int_dict(ks, vs, 2));
    }
    east_value_retain(cb->other);
    return eval_ok(cb->other);
}

/* A merge (existing, value, key): deletes `key` from `target`, gives 100. */
static EvalResult body_delete_key_merge(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    EvalResult e;
    EastValue *a[] = {cb->target, args[2]};
    if (!call_in("DictDelete", a, 2, &e)) return e;
    return ok_int(100);
}

/* ArrayFindFirst's key (x): runs another Option builtin's factory, as a key
 * function calling ArrayTryGet<String> does, then keys by value. */
static EvalResult body_other_option_key(Cb *cb, EastValue **args, size_t n)
{
    (void)cb;
    (void)n;
    EastType *string_tp[] = {&east_string_type};
    (void)builtin_registry_get(g_reg, "ArrayTryGet", string_tp, 1);
    return ok_int(int_of(args[0]));
}

/* A firstMap callback: runs another Option builtin's factory, gives none. */
static EvalResult body_none(Cb *cb, EastValue **args, size_t n)
{
    (void)cb;
    (void)args;
    (void)n;
    EastType *string_tp[] = {&east_string_type};
    (void)builtin_registry_get(g_reg, "ArrayTryGet", string_tp, 1);
    return eval_ok(east_variant_new("none", east_null(), option_of(&east_integer_type)));
}

/* A merger (a, b, i): gives a. */
static EvalResult body_identity_of_first(Cb *cb, EastValue **args, size_t n)
{
    (void)cb;
    (void)n;
    return ok_int(int_of(args[0]));
}

static EvalResult body_raise(Cb *cb, EastValue **args, size_t n)
{
    (void)cb;
    (void)args;
    (void)n;
    return eval_error("key failed");
}

/* ------------------------------------------------------------------ */
/* Array                                                               */
/* ------------------------------------------------------------------ */

static void test_array(void)
{
    const int64_t one_two_three[] = {1, 2, 3};

    /* Locked walks (TypeScript's lockForIteration): a callback that changes
     * the array's length is refused, and the array is left as it was. */
    {
        struct {
            const char *builtin;
            CbBody body;
            size_t nargs;
        } locked[] = {
            {"ArrayMap", body_clear_array, 2},
            {"ArrayFilter", body_pop_array, 2},
            {"ArrayFold", body_push_array, 3},
            {"ArrayScan", body_clear_array, 3},
            {"ArrayFilterMap", body_pop_array, 2},
            {"ArrayFirstMap", body_push_array, 2},
            {"ArrayToSet", body_clear_array, 2},
            {"ArrayFlattenToSet", body_pop_array, 2},
            {"ArrayFlattenToDict", body_push_array, 3},
            {"ArrayGroupFold", body_clear_array, 4},
            {"ArrayToDict", body_pop_array, 4},
            {"ArraySortInPlace", body_clear_array, 2},
            {"ArrayIsSorted", body_push_array, 2},
            {"ArrayFindFirst", body_pop_array, 3},
            {"ArrayFindSortedFirst", body_clear_array, 3},
            {"ArrayMapReduce", body_pop_array, 3},
        };
        for (size_t c = 0; c < sizeof locked / sizeof *locked; c++) {
            EastValue *arr = int_array(one_two_three, 3);
            Cb cb = {.body = locked[c].body, .target = arr};
            EastValue *fn = fn_of(&cb);
            EastValue *zero = east_integer(0);
            EastValue *args[4];
            args[0] = arr;
            if (!strcmp(locked[c].builtin, "ArrayFold")) {
                args[1] = zero;
                args[2] = fn;
            } else if (!strcmp(locked[c].builtin, "ArrayScan")) {
                args[1] = zero;
                args[2] = fn;
            } else if (!strcmp(locked[c].builtin, "ArrayFindFirst") ||
                       !strcmp(locked[c].builtin, "ArrayFindSortedFirst")) {
                args[1] = zero;
                args[2] = fn;
            } else {
                for (size_t k = 1; k < locked[c].nargs; k++)
                    args[k] = fn;
            }
            run_fails(locked[c].builtin, args, locked[c].nargs, ARRAY_LOCKED, locked[c].builtin);
            CHECK(array_is(arr, one_two_three, 3), "%s: the array is as it was", locked[c].builtin);
            /* The walk let go of its lock. */
            run_ok("ArrayPushLast", (EastValue *[]){arr, zero}, 2, locked[c].builtin);
            east_value_release(zero);
            east_value_release(fn);
            east_value_release(arr);
        }
    }

    /* ArrayFilter keeps the element its predicate was given, even one the
     * predicate replaced (ArrayUpdate does not consult the lock). */
    {
        const int64_t xs[] = {10, 20, 30}, nines[] = {99, 99, 99};
        EastValue *arr = int_array(xs, 3);
        Cb cb = {.body = body_update_keep, .target = arr};
        EastValue *fn = fn_of(&cb);
        char *err = NULL;
        EastValue *r = run("ArrayFilter", (EastValue *[]){arr, fn}, 2, &err);
        CHECK(array_is(r, xs, 3), "filter: keeps the elements the predicate was given");
        CHECK(array_is(arr, nines, 3), "filter: the updates stand");
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(arr);
    }

    /* ArraySort sorts a copy and does not lock the array: a key function
     * that clears it leaves the copy whole. */
    {
        const int64_t xs[] = {3, 1, 2};
        EastValue *arr = int_array(xs, 3);
        Cb cb = {.body = body_clear_then_key, .target = arr};
        EastValue *fn = fn_of(&cb);
        char *err = NULL;
        EastValue *r = run("ArraySort", (EastValue *[]){arr, fn}, 2, &err);
        CHECK(array_is(r, one_two_three, 3), "sort: the copy, sorted");
        CHECK(east_array_len(arr) == 0, "sort: the array was cleared");
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(arr);
    }

    /* ArrayMerge does not lock: the merged value goes where its index is
     * after the call. */
    {
        const int64_t merged_at_0[] = {42};
        EastValue *arr = int_array(one_two_three, 3);
        Cb cb = {.body = body_clear_array, .target = arr};
        EastValue *fn = fn_of(&cb);
        EastValue *idx = east_integer(0), *val = east_integer(5);
        run_ok("ArrayMerge", (EastValue *[]){arr, idx, val, fn}, 4, "merge after clear");
        CHECK(array_is(arr, merged_at_0, 1), "merge: index 0 of an emptied array extends it");
        east_value_release(idx);
        east_value_release(fn);
        east_value_release(arr);

        /* Past the end after the call, TypeScript would leave holes. */
        arr = int_array(one_two_three, 3);
        cb = (Cb){.body = body_clear_array, .target = arr};
        fn = fn_of(&cb);
        idx = east_integer(2);
        run_fails("ArrayMerge", (EastValue *[]){arr, idx, val, fn}, 4,
                  "Array index 2 out of bounds", "merge past the end");
        east_value_release(idx);
        east_value_release(fn);
        east_value_release(arr);

        const int64_t pushed[] = {1, 42, 3, 4};
        arr = int_array(one_two_three, 3);
        cb = (Cb){.body = body_push_array, .target = arr};
        fn = fn_of(&cb);
        idx = east_integer(1);
        run_ok("ArrayMerge", (EastValue *[]){arr, idx, val, fn}, 4, "merge after push");
        CHECK(array_is(arr, pushed, 4), "merge: an append in the merger stands");
        east_value_release(idx);
        east_value_release(val);
        east_value_release(fn);
        east_value_release(arr);
    }

    /* ArrayMergeAll locks both arrays, and an `other` longer than the array
     * fails at the first index past it. */
    {
        EastValue *arr = int_array(one_two_three, 3);
        EastValue *other = int_array(one_two_three, 3);
        Cb cb = {.body = body_clear_array, .target = arr};
        EastValue *fn = fn_of(&cb);
        run_fails("ArrayMergeAll", (EastValue *[]){arr, other, fn}, 3, ARRAY_LOCKED, "mergeAll");
        CHECK(array_is(arr, one_two_three, 3), "mergeAll: the array is as it was");
        cb.target = other;
        run_fails("ArrayMergeAll", (EastValue *[]){arr, other, fn}, 3, ARRAY_LOCKED,
                  "mergeAll other");
        east_value_release(other);
        east_value_release(fn);
        const int64_t longer[] = {1, 2, 3, 4};
        other = int_array(longer, 4);
        Cb first = {.body = body_identity_of_first};
        fn = fn_of(&first);
        run_fails("ArrayMergeAll", (EastValue *[]){arr, other, fn}, 3,
                  "Array index 3 out of bounds", "mergeAll longer");
        east_value_release(fn);
        east_value_release(other);
        east_value_release(arr);
    }

    /* ArrayGetKeys locks neither array and reads both as they stand. */
    {
        const int64_t xs[] = {10, 20, 30}, keys[] = {0, 5, 1};
        EastValue *arr = int_array(xs, 3);
        EastValue *indices = int_array(keys, 3);
        Cb cb = {.body = body_pop_then_scaled, .target = indices};
        EastValue *fn = fn_of(&cb);
        /* The default function popped index 2: a hole in TypeScript. */
        run_fails("ArrayGetKeys", (EastValue *[]){arr, indices, fn}, 3,
                  "Array index 2 out of bounds", "getKeys popped");
        east_value_release(fn);
        east_value_release(indices);

        const int64_t expected[] = {10, 50, 10};
        indices = int_array(keys, 3);
        cb = (Cb){.body = body_clear_then_scaled, .target = arr};
        fn = fn_of(&cb);
        char *err = NULL;
        EastValue *r = run("ArrayGetKeys", (EastValue *[]){arr, indices, fn}, 3, &err);
        CHECK(array_is(r, expected, 3), "getKeys: an index past the cleared array is defaulted");
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(indices);
        east_value_release(arr);
    }

    /* ArrayFlattenToArray (flatMap) does not lock: an element removed before
     * its turn is skipped. */
    {
        const int64_t expected[] = {1, 2};
        EastValue *arr = int_array(one_two_three, 3);
        Cb cb = {.body = body_pop_then_singleton, .target = arr};
        EastValue *fn = fn_of(&cb);
        char *err = NULL;
        EastValue *r = run("ArrayFlattenToArray", (EastValue *[]){arr, fn}, 2, &err);
        CHECK(array_is(r, expected, 2), "flattenToArray: the removed element is skipped");
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(arr);
    }

    /* ArrayFlattenToDict walks each returned dict unlocked: a merge that
     * deletes from it shifts the rest down a position. */
    {
        const int64_t ks[] = {1, 2}, later[] = {11, 22}, expected[] = {100, 20}, rest_k[] = {2},
                      rest_v[] = {22};
        EastValue *arr = int_array(one_two_three, 2);
        EastValue *second = int_dict(ks, later, 2);
        Cb fn_cb = {.body = body_dicts, .other = second};
        Cb merge_cb = {.body = body_delete_key_merge, .target = second};
        EastValue *fn = fn_of(&fn_cb), *merge = fn_of(&merge_cb);
        char *err = NULL;
        EastValue *r = run("ArrayFlattenToDict", (EastValue *[]){arr, fn, merge}, 3, &err);
        CHECK(dict_is(r, ks, expected, 2), "flattenToDict: merged, then the shifted key skipped");
        CHECK(dict_is(second, rest_k, rest_v, 1), "flattenToDict: the merge's delete stands");
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(merge);
        east_value_release(second);
        east_value_release(arr);
    }

    /* ArrayRange ends where the next step passes `end`, as TypeScript's
     * BigInt loop does, even when that step passes the Integer range. */
    {
        EastValue *a = east_integer(INT64_MAX - 1), *b = east_integer(INT64_MAX),
                  *two = east_integer(2);
        char *err = NULL;
        EastValue *r = run("ArrayRange", (EastValue *[]){a, b, two}, 3, &err);
        const int64_t up[] = {INT64_MAX - 1};
        CHECK(array_is(r, up, 1), "range: one element below INT64_MAX");
        east_value_release(r);
        free(err);
        east_value_release(a);
        east_value_release(b);
        east_value_release(two);
        a = east_integer(INT64_MIN + 1);
        b = east_integer(INT64_MIN);
        two = east_integer(-2);
        r = run("ArrayRange", (EastValue *[]){a, b, two}, 3, &err);
        const int64_t down[] = {INT64_MIN + 1};
        CHECK(array_is(r, down, 1), "range: one element above INT64_MIN");
        east_value_release(r);
        free(err);
        east_value_release(a);
        east_value_release(b);
        east_value_release(two);
    }

    /* An array appended or prepended to itself doubles once, as TypeScript's
     * spread does; pushFirst and prepend shift what is there. */
    {
        const int64_t xs[] = {1, 2}, twice[] = {1, 2, 1, 2}, ys[] = {3, 4}, front[] = {3, 4, 1, 2},
                      first[] = {0, 1, 2};
        EastValue *a = int_array(xs, 2);
        run_ok("ArrayAppend", (EastValue *[]){a, a}, 2, "append self");
        CHECK(array_is(a, twice, 4), "append: doubled once");
        east_value_release(a);
        a = int_array(xs, 2);
        run_ok("ArrayPrepend", (EastValue *[]){a, a}, 2, "prepend self");
        CHECK(array_is(a, twice, 4), "prepend: doubled once");
        east_value_release(a);
        a = int_array(xs, 2);
        EastValue *b = int_array(ys, 2);
        run_ok("ArrayPrepend", (EastValue *[]){a, b}, 2, "prepend");
        CHECK(array_is(a, front, 4), "prepend: other first, in its order");
        east_value_release(b);
        east_value_release(a);
        a = int_array(xs, 2);
        EastValue *zero = east_integer(0);
        run_ok("ArrayPushFirst", (EastValue *[]){a, zero}, 2, "pushFirst");
        CHECK(array_is(a, first, 3), "pushFirst: shifted");
        east_value_release(zero);
        east_value_release(a);
    }

    /* ArrayClear leaves no released element behind in its capacity. */
    {
        EastValue *a = int_array(one_two_three, 3);
        run_ok("ArrayClear", (EastValue *[]){a}, 1, "clear");
        CHECK(a->data.array.items[0] == NULL && a->data.array.items[1] == NULL &&
                  a->data.array.items[2] == NULL,
              "clear: the released slots are emptied");
        east_value_release(a);
    }

    /* The Option builtins stamp their own type, whatever a callback's
     * builtins set the shared one to, and leak nothing. */
    {
        EastValue *arr = int_array(one_two_three, 3);
        Cb cb = {.body = body_other_option_key};
        EastValue *fn = fn_of(&cb);
        EastValue *two = east_integer(2);
        char *err = NULL;
        EastValue *r = run("ArrayFindFirst", (EastValue *[]){arr, two, fn}, 3, &err);
        CHECK(r && r->kind == EAST_VAL_VARIANT &&
                  r->data.variant.type == option_of(&east_integer_type) &&
                  int_of(r->data.variant.value) == 1,
              "findFirst: some(1), an Option<Integer>");
        east_value_release(r);
        free(err);
        east_value_release(two);
        east_value_release(fn);

        /* firstMap<T, T2>: a `none` is an Option<T2>. */
        cb = (Cb){.body = body_none};
        fn = fn_of(&cb);
        EastType *tps[] = {&east_integer_type, &east_string_type};
        BuiltinImpl impl = builtin_registry_get(g_reg, "ArrayFirstMap", tps, 2);
        r = impl((EastValue *[]){arr, fn}, 2);
        CHECK(r && r->data.variant.type == option_of(&east_string_type),
              "firstMap: none is an Option<T2>");
        east_value_release(r);
        east_value_release(fn);

        /* A key function that raises fails the range. */
        cb = (Cb){.body = body_raise};
        fn = fn_of(&cb);
        two = east_integer(2);
        run_fails("ArrayFindSortedRange", (EastValue *[]){arr, two, fn}, 3, "key failed",
                  "findSortedRange");
        east_value_release(two);
        east_value_release(fn);
        east_value_release(arr);
    }
}

/* ------------------------------------------------------------------ */
/* Set                                                                 */
/* ------------------------------------------------------------------ */

static EvalResult body_delete_elem(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    EvalResult e;
    EastValue *a[] = {cb->target, args[0]};
    if (!call_in("SetDelete", a, 2, &e)) return e;
    return ok_int(1);
}

static EvalResult body_clear_set(Cb *cb, EastValue **args, size_t n)
{
    (void)args;
    (void)n;
    EvalResult e;
    EastValue *a[] = {cb->target};
    if (!call_in("SetClear", a, 1, &e)) return e;
    return eval_ok(east_boolean(true));
}

static EvalResult body_insert_set(Cb *cb, EastValue **args, size_t n)
{
    (void)args;
    (void)n;
    EvalResult e;
    EastValue *x = east_integer(1000);
    EastValue *a[] = {cb->target, x};
    bool ok = call_in("SetInsert", a, 2, &e);
    east_value_release(x);
    if (!ok) return e;
    return ok_int(1);
}

static EvalResult body_identity(Cb *cb, EastValue **args, size_t n)
{
    (void)cb;
    (void)n;
    return ok_int(int_of(args[0]));
}

static void test_set(void)
{
    const int64_t xs[] = {1, 2, 3};
    /* Every Set builtin that calls user code locks the set (TypeScript):
     * deleting, clearing or inserting is refused, and the set is as it was. */
    struct {
        const char *builtin;
        CbBody body;
        size_t nargs;
    } locked[] = {
        {"SetMap", body_delete_elem, 2},        {"SetFilter", body_clear_set, 2},
        {"SetFilterMap", body_insert_set, 2},   {"SetFirstMap", body_delete_elem, 2},
        {"SetToArray", body_clear_set, 2},      {"SetToSet", body_insert_set, 2},
        {"SetToDict", body_insert_set, 4},      {"SetFlattenToArray", body_delete_elem, 2},
        {"SetFlattenToSet", body_clear_set, 2}, {"SetFlattenToDict", body_insert_set, 3},
        {"SetGroupFold", body_delete_elem, 4},  {"SetMapReduce", body_clear_set, 3},
        {"SetForEach", body_insert_set, 2},
    };
    for (size_t c = 0; c < sizeof locked / sizeof *locked; c++) {
        EastValue *s = int_set(xs, 3);
        Cb cb = {.body = locked[c].body, .target = s};
        EastValue *fn = fn_of(&cb);
        EastValue *args[4] = {s, fn, fn, fn};
        run_fails(locked[c].builtin, args, locked[c].nargs, SET_LOCKED, locked[c].builtin);
        CHECK(set_is(s, xs, 3), "%s: the set is as it was", locked[c].builtin);
        EastValue *x = east_integer(7);
        run_ok("SetInsert", (EastValue *[]){s, x}, 2, locked[c].builtin);
        east_value_release(x);
        east_value_release(fn);
        east_value_release(s);
    }
    /* SetReduce and SetScan take the initial value last. */
    {
        EastValue *s = int_set(xs, 3);
        Cb cb = {.body = body_delete_elem, .target = s};
        EastValue *fn = fn_of(&cb);
        EastValue *zero = east_integer(0);
        run_fails("SetReduce", (EastValue *[]){s, fn, zero}, 3, SET_LOCKED, "SetReduce");
        run_fails("SetScan", (EastValue *[]){s, fn, zero}, 3, SET_LOCKED, "SetScan");
        CHECK(set_is(s, xs, 3), "reduce: the set is as it was");
        east_value_release(zero);
        east_value_release(fn);
        east_value_release(s);
    }

    /* A set grown past its small arrays (a tree, not yet read in order) is
     * walked whole. */
    {
        int64_t many[300];
        for (int i = 0; i < 300; i++)
            many[i] = 299 - i;
        EastValue *s = int_set(many, 300);
        Cb cb = {.body = body_identity};
        EastValue *fn = fn_of(&cb);
        char *err = NULL;
        EastValue *r = run("SetToArray", (EastValue *[]){s, fn}, 2, &err);
        bool in_order = r && east_array_len(r) == 300;
        for (size_t i = 0; in_order && i < 300; i++)
            in_order = int_of(east_array_get(r, i)) == (int64_t)i;
        CHECK(in_order, "toArray: a large set, every element in order");
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(s);
    }

    /* SetFlattenToDict walks each returned dict unlocked, as Array's does. */
    {
        const int64_t ks[] = {1, 2}, later[] = {11, 22}, expected[] = {100, 20};
        EastValue *s = int_set(xs, 2);
        EastValue *second = int_dict(ks, later, 2);
        Cb fn_cb = {.body = body_dicts, .other = second};
        Cb merge_cb = {.body = body_delete_key_merge, .target = second};
        EastValue *fn = fn_of(&fn_cb), *merge = fn_of(&merge_cb);
        char *err = NULL;
        EastValue *r = run("SetFlattenToDict", (EastValue *[]){s, fn, merge}, 3, &err);
        CHECK(dict_is(r, ks, expected, 2),
              "set flattenToDict: merged, then the shifted key skipped");
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(merge);
        east_value_release(second);
        east_value_release(s);
    }

    /* SetFirstMap<K, T2>: a `none` is an Option<T2>, whatever a callback set
     * the shared type to. */
    {
        EastValue *s = int_set(xs, 3);
        Cb cb = {.body = body_none};
        EastValue *fn = fn_of(&cb);
        EastType *tps[] = {&east_integer_type, &east_string_type};
        BuiltinImpl impl = builtin_registry_get(g_reg, "SetFirstMap", tps, 2);
        EastValue *r = impl((EastValue *[]){s, fn}, 2);
        CHECK(r && r->data.variant.type == option_of(&east_string_type),
              "set firstMap: none is an Option<T2>");
        east_value_release(r);
        east_value_release(fn);
        east_value_release(s);
    }
}

/* ------------------------------------------------------------------ */
/* Dict                                                                */
/* ------------------------------------------------------------------ */

/* (v, k): deletes `k` from the dict. */
static EvalResult body_delete_entry(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    EvalResult e;
    EastValue *a[] = {cb->target, args[1]};
    if (!call_in("DictDelete", a, 2, &e)) return e;
    return ok_int(1);
}

static EvalResult body_clear_dict(Cb *cb, EastValue **args, size_t n)
{
    (void)args;
    (void)n;
    EvalResult e;
    EastValue *a[] = {cb->target};
    if (!call_in("DictClear", a, 1, &e)) return e;
    return eval_ok(east_boolean(true));
}

static EvalResult body_insert_dict(Cb *cb, EastValue **args, size_t n)
{
    (void)args;
    (void)n;
    EvalResult e;
    EastValue *k = east_integer(1000);
    EastValue *a[] = {cb->target, k, k};
    bool ok = call_in("DictInsert", a, 3, &e);
    east_value_release(k);
    if (!ok) return e;
    return ok_int(1);
}

/* (v, k): sets k's value to 99 with an equal, fresh key — DictUpdate does
 * not consult the lock — and keeps the entry. Reads v first: the update
 * releases it. */
static EvalResult body_update_entry_keep(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    EvalResult e;
    EastValue *k = east_integer(int_of(args[1]));
    EastValue *v = east_integer(99);
    EastValue *a[] = {cb->target, k, v};
    bool ok = call_in("DictUpdate", a, 3, &e);
    east_value_release(k);
    east_value_release(v);
    if (!ok) return e;
    return eval_ok(east_boolean(true));
}

/* A key function (v, k): updates k as above, keys by k. */
static EvalResult body_update_entry_key(Cb *cb, EastValue **args, size_t n)
{
    int64_t k = int_of(args[1]);
    EvalResult r = body_update_entry_keep(cb, args, n);
    if (r.status != EVAL_OK) return r;
    east_value_release(r.value);
    return ok_int(k);
}

/* A value function (v, k): gives v. */
static EvalResult body_value(Cb *cb, EastValue **args, size_t n)
{
    (void)cb;
    (void)n;
    return ok_int(int_of(args[0]));
}

/* A group key (v, k): updates k as above, groups everything under 0. */
static EvalResult body_update_entry_group(Cb *cb, EastValue **args, size_t n)
{
    EvalResult r = body_update_entry_keep(cb, args, n);
    if (r.status != EVAL_OK) return r;
    east_value_release(r.value);
    return ok_int(0);
}

/* A fold (acc, v, k): acc + v. */
static EvalResult body_sum(Cb *cb, EastValue **args, size_t n)
{
    (void)cb;
    (void)n;
    return ok_int(int_of(args[0]) + int_of(args[1]));
}

static EvalResult body_zero(Cb *cb, EastValue **args, size_t n)
{
    (void)cb;
    (void)args;
    (void)n;
    return ok_int(0);
}

/* A default (k): deletes k from `target`, a Dict, gives 0. */
static EvalResult body_delete_key_default(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    EvalResult e;
    EastValue *a[] = {cb->target, args[0]};
    if (!call_in("DictDelete", a, 2, &e)) return e;
    return ok_int(0);
}

/* A default (k): deletes k from `target`, a Set, gives 100. */
static EvalResult body_delete_set_key_default(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    EvalResult e;
    EastValue *a[] = {cb->target, args[0]};
    if (!call_in("SetDelete", a, 2, &e)) return e;
    return ok_int(100);
}

/* A merge (existing, v, k): existing + v. */
static EvalResult body_merge_sum(Cb *cb, EastValue **args, size_t n)
{
    (void)cb;
    (void)n;
    return ok_int(int_of(args[0]) + int_of(args[1]));
}

/* toTree's parent (v, k): updates key 2's value on the first call; every
 * entry a root. */
static EvalResult body_update_two_parent(Cb *cb, EastValue **args, size_t n)
{
    (void)args;
    (void)n;
    if (cb->calls == 1) {
        EvalResult e;
        EastValue *k = east_integer(2), *v = east_integer(99);
        EastValue *a[] = {cb->target, k, v};
        bool ok = call_in("DictUpdate", a, 3, &e);
        east_value_release(k);
        east_value_release(v);
        if (!ok) return e;
    }
    return eval_ok(east_variant_new("none", east_null(), option_of(&east_integer_type)));
}

/* (v, k): updates the LAST key's value to its own k + 1000; gives v. */
static EvalResult body_update_last_value(Cb *cb, EastValue **args, size_t n)
{
    (void)n;
    int64_t v = int_of(args[0]);
    EvalResult e;
    EastValue *k = east_integer(299), *nv = east_integer(1299);
    EastValue *a[] = {cb->target, k, nv};
    bool ok = call_in("DictUpdate", a, 3, &e);
    east_value_release(k);
    east_value_release(nv);
    if (!ok) return e;
    return ok_int(v);
}

static void test_dict(void)
{
    const int64_t ks[] = {1, 2, 3}, vs[] = {10, 20, 30};

    /* Every Dict builtin that calls user code locks the dict (TypeScript):
     * adding or removing a key is refused, and the dict is as it was. */
    struct {
        const char *builtin;
        CbBody body;
        size_t nargs;
    } locked[] = {
        {"DictMap", body_delete_entry, 2},          {"DictFilter", body_clear_dict, 2},
        {"DictFilterMap", body_insert_dict, 2},     {"DictFirstMap", body_delete_entry, 2},
        {"DictToArray", body_clear_dict, 2},        {"DictToSet", body_insert_dict, 2},
        {"DictToDict", body_delete_entry, 4},       {"DictFlattenToArray", body_insert_dict, 2},
        {"DictFlattenToSet", body_delete_entry, 2}, {"DictFlattenToDict", body_clear_dict, 3},
        {"DictGroupFold", body_insert_dict, 4},     {"DictMapReduce", body_delete_entry, 3},
        {"DictForEach", body_clear_dict, 2},
    };
    for (size_t c = 0; c < sizeof locked / sizeof *locked; c++) {
        EastValue *d = int_dict(ks, vs, 3);
        Cb cb = {.body = locked[c].body, .target = d};
        EastValue *fn = fn_of(&cb);
        EastValue *args[4] = {d, fn, fn, fn};
        run_fails(locked[c].builtin, args, locked[c].nargs, DICT_LOCKED, locked[c].builtin);
        CHECK(dict_is(d, ks, vs, 3), "%s: the dict is as it was", locked[c].builtin);
        EastValue *k = east_integer(7);
        run_ok("DictInsert", (EastValue *[]){d, k, k}, 3, locked[c].builtin);
        east_value_release(k);
        east_value_release(fn);
        east_value_release(d);
    }

    /* DictFilter keeps the value its predicate was given, even one the
     * predicate replaced — small dicts and a tree alike. */
    for (int size = 3; size <= 300; size += 297) {
        int64_t keys[300], vals[300], nines[300];
        for (int i = 0; i < size; i++) {
            keys[i] = i;
            vals[i] = 10 * i;
            nines[i] = 99;
        }
        EastValue *d = int_dict(keys, vals, (size_t)size);
        Cb cb = {.body = body_update_entry_keep, .target = d};
        EastValue *fn = fn_of(&cb);
        char *err = NULL;
        EastValue *r = run("DictFilter", (EastValue *[]){d, fn}, 2, &err);
        CHECK(dict_is(r, keys, vals, (size_t)size), "filter (%d): the values given are kept", size);
        CHECK(dict_is(d, keys, nines, (size_t)size), "filter (%d): the updates stand", size);
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(d);
    }

    /* A value replaced ahead of the walk in a tree is read as it stands when
     * the walk reaches it, as TypeScript reads the live leaf. */
    {
        int64_t keys[300], vals[300];
        for (int i = 0; i < 300; i++) {
            keys[i] = i;
            vals[i] = i;
        }
        EastValue *d = int_dict(keys, vals, 300);
        Cb cb = {.body = body_update_last_value, .target = d};
        EastValue *fn = fn_of(&cb);
        char *err = NULL;
        EastValue *r = run("DictToArray", (EastValue *[]){d, fn}, 2, &err);
        CHECK(r && east_array_len(r) == 300 && int_of(east_array_get(r, 0)) == 0 &&
                  int_of(east_array_get(r, 299)) == 1299,
              "toArray: a value replaced ahead is read as it stands");
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(d);
    }

    /* DictToDict gives both callbacks the entry it read first. */
    {
        const int64_t one[] = {1}, ten[] = {10}, nn[] = {99};
        EastValue *d = int_dict(one, ten, 1);
        Cb key_cb = {.body = body_update_entry_key, .target = d}, val_cb = {.body = body_value};
        EastValue *key_fn = fn_of(&key_cb), *val_fn = fn_of(&val_cb), *merge = fn_of(&val_cb);
        char *err = NULL;
        EastValue *r = run("DictToDict", (EastValue *[]){d, key_fn, val_fn, merge}, 4, &err);
        CHECK(dict_is(r, one, ten, 1), "toDict: the value function gets the entry read first");
        CHECK(dict_is(d, one, nn, 1), "toDict: the update stands");
        free(err);
        east_value_release(r);
        east_value_release(key_fn);
        east_value_release(val_fn);
        east_value_release(merge);
        east_value_release(d);
    }

    /* DictGroupFold folds the entry it read first. */
    {
        const int64_t one[] = {1}, ten[] = {10}, zero[] = {0};
        EastValue *d = int_dict(one, ten, 1);
        Cb key_cb = {.body = body_update_entry_group, .target = d}, init_cb = {.body = body_zero},
           fold_cb = {.body = body_sum};
        EastValue *key_fn = fn_of(&key_cb), *init = fn_of(&init_cb), *fold = fn_of(&fold_cb);
        char *err = NULL;
        EastValue *r = run("DictGroupFold", (EastValue *[]){d, key_fn, init, fold}, 4, &err);
        CHECK(dict_is(r, zero, ten, 1), "groupFold: the fold gets the entry read first");
        free(err);
        east_value_release(r);
        east_value_release(key_fn);
        east_value_release(init);
        east_value_release(fold);
        east_value_release(d);
    }

    /* DictUnionInPlace and DictMergeAll lock neither dict: a callback that
     * deletes from `other` shifts the rest of it down a position. */
    {
        const int64_t one[] = {1}, a[] = {1}, others_k[] = {1, 2}, others_v[] = {10, 20},
                      merged[] = {100}, rest_k[] = {2}, rest_v[] = {20};
        EastValue *d = int_dict(one, a, 1);
        EastValue *other = int_dict(others_k, others_v, 2);
        Cb merge_cb = {.body = body_delete_key_merge, .target = other};
        EastValue *merge = fn_of(&merge_cb);
        run_ok("DictUnionInPlace", (EastValue *[]){d, other, merge}, 3, "unionInPlace");
        CHECK(dict_is(d, one, merged, 1), "unionInPlace: merged, then the shifted key skipped");
        CHECK(dict_is(other, rest_k, rest_v, 1), "unionInPlace: the delete stands");
        east_value_release(merge);
        east_value_release(other);
        east_value_release(d);

        const int64_t ten[] = {10};
        d = east_dict_new(&east_integer_type, &east_integer_type);
        other = int_dict(others_k, others_v, 2);
        Cb default_cb = {.body = body_delete_key_default, .target = other},
           sum_cb = {.body = body_merge_sum};
        EastValue *def = fn_of(&default_cb), *sum = fn_of(&sum_cb);
        run_ok("DictMergeAll", (EastValue *[]){d, other, sum, def}, 4, "mergeAll");
        CHECK(dict_is(d, one, ten, 1), "mergeAll: the merge gets the entry the default deleted");
        east_value_release(def);
        east_value_release(sum);
        east_value_release(other);
        east_value_release(d);
    }

    /* DictGetKeys walks its key set unlocked. */
    {
        const int64_t set_xs[] = {1, 2}, one[] = {1}, hundred[] = {100};
        EastValue *d = east_dict_new(&east_integer_type, &east_integer_type);
        EastValue *keys = int_set(set_xs, 2);
        Cb cb = {.body = body_delete_set_key_default, .target = keys};
        EastValue *fn = fn_of(&cb);
        char *err = NULL;
        EastValue *r = run("DictGetKeys", (EastValue *[]){d, keys, fn}, 3, &err);
        CHECK(dict_is(r, one, hundred, 1),
              "getKeys: the deleted key kept, the shifted one skipped");
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(keys);
        east_value_release(d);
    }

    /* DictFlattenToDict walks each returned dict unlocked. */
    {
        const int64_t two_k[] = {1, 2}, later[] = {11, 22}, expected[] = {100, 20};
        EastValue *d = int_dict(ks, vs, 2);
        EastValue *second = int_dict(two_k, later, 2);
        Cb fn_cb = {.body = body_dicts, .other = second};
        Cb merge_cb = {.body = body_delete_key_merge, .target = second};
        EastValue *fn = fn_of(&fn_cb), *merge = fn_of(&merge_cb);
        char *err = NULL;
        EastValue *r = run("DictFlattenToDict", (EastValue *[]){d, fn, merge}, 3, &err);
        CHECK(dict_is(r, two_k, expected, 2),
              "dict flattenToDict: merged, then the shifted key skipped");
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(merge);
        east_value_release(second);
        east_value_release(d);
    }

    /* DictToTree builds from the entries it took before any callback. */
    {
        const int64_t two_k[] = {1, 2}, two_v[] = {10, 20}, after[] = {10, 99};
        EastValue *d = int_dict(two_k, two_v, 2);
        Cb parent_cb = {.body = body_update_two_parent, .target = d},
           build_cb = {.body = body_value};
        EastValue *parent = fn_of(&parent_cb), *build = fn_of(&build_cb);
        EastType *tps[] = {&east_integer_type, &east_integer_type, &east_integer_type};
        free(east_builtin_get_error());
        BuiltinImpl impl = builtin_registry_get(g_reg, "DictToTree", tps, 3);
        EastValue *r = impl((EastValue *[]){d, parent, build}, 3);
        CHECK(array_is(r, two_v, 2), "toTree: built from the entries taken first");
        CHECK(dict_is(d, two_k, after, 2), "toTree: the update stands");
        free(east_builtin_get_error());
        east_value_release(r);
        east_value_release(parent);
        east_value_release(build);
        east_value_release(d);
    }

    /* DictFirstMap<K, V, T2>: a `none` is an Option<T2>. */
    {
        EastValue *d = int_dict(ks, vs, 3);
        Cb cb = {.body = body_none};
        EastValue *fn = fn_of(&cb);
        EastType *tps[] = {&east_integer_type, &east_integer_type, &east_string_type};
        BuiltinImpl impl = builtin_registry_get(g_reg, "DictFirstMap", tps, 3);
        EastValue *r = impl((EastValue *[]){d, fn}, 2);
        CHECK(r && r->data.variant.type == option_of(&east_string_type),
              "dict firstMap: none is an Option<T2>");
        east_value_release(r);
        east_value_release(fn);
        east_value_release(d);
    }
}

int main(void)
{
    east_type_of_type_init();
    g_reg = builtin_registry_new();
    east_register_all_builtins(g_reg);

    test_array();
    test_set();
    test_dict();

    free(east_builtin_get_error());
    builtin_registry_free(g_reg);
    east_type_registry_clear();

    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("builtin callbacks: all checks passed\n");
    return 0;
}
