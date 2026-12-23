/*
 * Type-aware comparison builtins.
 *
 * Mirrors TS comparison.ts: isFor, equalFor, compareFor.
 * Each factory captures the type parameter via thread-local;
 * the implementation dispatches based on the type tree.
 */
#include "east/builtins.h"
#include "east/serialization.h" /* east_paged_hydrated for frozen lazy Is */
#include "east/types.h"
#include "east/values.h"
#include "type_params.h"
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------ */
/*  Cycle detection context (mirrors TS ValueContext)                   */
/*                                                                     */
/*  Tracks visited (a, b) pointer pairs to handle circular references  */
/*  in mutable container types (Array, Dict, Ref, Struct, Variant).    */
/*  The first CYCLE_INLINE pairs are held in place and scanned, so a    */
/*  small value's comparison allocates nothing; the pairs past them go */
/*  in an open-addressed table, so a comparison's work stays linear in */
/*  the containers it compares, as TypeScript's Map keeps it. (A list  */
/*  scanned whole for each pair made two arrays of 100,000 records     */
/*  some 5e9 pointer checks.)                                          */
/* ------------------------------------------------------------------ */

#define CYCLE_INLINE 16
#define CYCLE_TABLE_MIN 64

typedef struct {
    EastValue *a;
    EastValue *b;
} CyclePair;

typedef struct {
    CyclePair inline_pairs[CYCLE_INLINE]; /* the first pairs marked */
    size_t inline_len;
    CyclePair *table; /* the pairs past them; a NULL `a` is an empty slot */
    size_t table_len; /* the pairs it holds */
    size_t table_cap; /* its slots: a power of two, or 0 */
} CycleCtx;

static void cycle_init(CycleCtx *c)
{
    c->inline_len = 0;
    c->table = NULL;
    c->table_len = 0;
    c->table_cap = 0;
}
static void cycle_free(CycleCtx *c)
{
    free(c->table);
}

/* A pair's place in the table: splitmix64's finaliser over the two pointers. */
static size_t cycle_hash(const EastValue *a, const EastValue *b)
{
    uint64_t x = (uint64_t)(uintptr_t)a ^ ((uint64_t)(uintptr_t)b * 0x9E3779B97F4A7C15ull);
    x ^= x >> 30;
    x *= 0xBF58476D1CE4E5B9ull;
    x ^= x >> 27;
    x *= 0x94D049BB133111EBull;
    x ^= x >> 31;
    return (size_t)x;
}

/* Puts a pair the table does not hold into it; the table has an empty slot. */
static void cycle_table_put(CyclePair *table, size_t cap, EastValue *a, EastValue *b)
{
    size_t mask = cap - 1;
    size_t i = cycle_hash(a, b) & mask;
    while (table[i].a)
        i = (i + 1) & mask;
    table[i].a = a;
    table[i].b = b;
}

/* Doubles the table, or makes its first, the pairs it holds moved over.
 * False when out of memory, the table as it was. */
static bool cycle_table_grow(CycleCtx *c)
{
    if (c->table_cap > SIZE_MAX / 2 / sizeof(CyclePair)) return false;
    size_t cap = c->table_cap ? c->table_cap * 2 : CYCLE_TABLE_MIN;
    CyclePair *table = calloc(cap, sizeof(CyclePair));
    if (!table) return false;
    for (size_t i = 0; i < c->table_cap; i++)
        if (c->table[i].a) cycle_table_put(table, cap, c->table[i].a, c->table[i].b);
    free(c->table);
    c->table = table;
    c->table_cap = cap;
    return true;
}

/* Returns true if this pair was already visited (cycle detected); else marks it */
static bool cycle_check_and_mark(CycleCtx *c, EastValue *a, EastValue *b)
{
    for (size_t i = 0; i < c->inline_len; i++)
        if (c->inline_pairs[i].a == a && c->inline_pairs[i].b == b) return true;
    if (c->inline_len < CYCLE_INLINE) {
        c->inline_pairs[c->inline_len].a = a;
        c->inline_pairs[c->inline_len].b = b;
        c->inline_len++;
        return false;
    }
    if (c->table_cap) {
        size_t mask = c->table_cap - 1;
        for (size_t i = cycle_hash(a, b) & mask; c->table[i].a; i = (i + 1) & mask)
            if (c->table[i].a == a && c->table[i].b == b) return true;
    }
    /* Marked, the table kept at most half full. Short of memory to grow it, a
     * pair goes in while one slot stays empty, so every probe ends; past
     * that it is compared unmarked, as a value holding no cycle needs. */
    if ((c->table_len + 1) * 2 > c->table_cap) cycle_table_grow(c);
    if (c->table_len + 1 >= c->table_cap) return false;
    cycle_table_put(c->table, c->table_cap, a, b);
    c->table_len++;
    return false;
}

/* ------------------------------------------------------------------ */
/*  isFor — identity comparison (TS Object.is semantics)               */
/*  Mutable types: pointer identity. Immutable: value.                 */
/*  Struct/Variant: recursive per-field isFor. Function: throws.       */
/*  Frozen collections (#539) are value types — the Blob precedent:    */
/*  both operands frozen compares by deep value.                       */
/* ------------------------------------------------------------------ */

static bool equal_for(EastType *type, EastValue *a, EastValue *b);

static bool is_for(EastType *type, EastValue *a, EastValue *b)
{
    if (a == b) return true;
    if (!a || !b) return false;

    switch (type->kind) {
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_DICT:
    case EAST_TYPE_VECTOR:
    case EAST_TYPE_MATRIX:
        /* Both frozen: deep value equality. Any mutable operand keeps
         * identity semantics (the a == b fast path above). Frozen lazy
         * values hydrate first — equal_for walks the eager representation. */
        if (east_value_frozen(a) && east_value_frozen(b)) {
            if (a->kind == EAST_VAL_PAGED) {
                EastValue *h = east_paged_hydrated(a);
                if (h) a = h;
            }
            if (b->kind == EAST_VAL_PAGED) {
                EastValue *h = east_paged_hydrated(b);
                if (h) b = h;
            }
            return equal_for(type, a, b);
        }
        return false;
    case EAST_TYPE_REF:
        /* A Ref is the explicit identity cell — frozen or not, its
         * meaningful relation is identity. */
        return false;
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return false;
    case EAST_TYPE_NEVER:
        return false;
    case EAST_TYPE_NULL:
        return true;
    case EAST_TYPE_BOOLEAN:
        return a->data.boolean == b->data.boolean;
    case EAST_TYPE_INTEGER:
        return a->data.integer == b->data.integer;
    case EAST_TYPE_FLOAT:
        if (isnan(a->data.float64)) return isnan(b->data.float64);
        return a->data.float64 == b->data.float64;
    case EAST_TYPE_STRING:
        return a->data.string.len == b->data.string.len &&
               memcmp(a->data.string.data, b->data.string.data, a->data.string.len) == 0;
    case EAST_TYPE_DATETIME:
        return a->data.datetime == b->data.datetime;
    case EAST_TYPE_BLOB:
        return a->data.blob.len == b->data.blob.len &&
               (a->data.blob.len == 0 ||
                memcmp(a->data.blob.data, b->data.blob.data, a->data.blob.len) == 0);
    case EAST_TYPE_STRUCT:
        for (size_t i = 0; i < type->data.struct_.num_fields; i++)
            if (!is_for(type->data.struct_.fields[i].type, a->data.struct_.field_values[i],
                        b->data.struct_.field_values[i]))
                return false;
        return true;
    case EAST_TYPE_VARIANT: {
        const char *an = east_variant_case_name(a);
        const char *bn = east_variant_case_name(b);
        if (strcmp(an, bn) != 0) return false;
        for (size_t i = 0; i < type->data.variant.num_cases; i++)
            if (strcmp(type->data.variant.cases[i].name, an) == 0)
                return is_for(type->data.variant.cases[i].type, a->data.variant.value,
                              b->data.variant.value);
        return false;
    }
    case EAST_TYPE_RECURSIVE:
        return is_for(type->data.recursive.node, a, b);
    default:
        return false;
    }
}

/* ------------------------------------------------------------------ */
/*  equal_for — deep equality with cycle detection                     */
/*  Function: always true. Float: Object.is (NaN==NaN, +0!=-0).       */
/*  A paged collection compares as the collection it pages, as        */
/*  east_value_equal reads one; one that fails to hydrate equals only */
/*  itself.                                                            */
/* ------------------------------------------------------------------ */

static bool equal_for_impl(EastType *type, EastValue *a, EastValue *b, CycleCtx *ctx);

static bool equal_for_impl(EastType *type, EastValue *a, EastValue *b, CycleCtx *ctx)
{
    if (a == b) return true;
    if (!a || !b) return false;
    if (a->kind == EAST_VAL_PAGED || b->kind == EAST_VAL_PAGED) {
        EastValue *ha = a->kind == EAST_VAL_PAGED ? east_paged_hydrated(a) : a;
        EastValue *hb = b->kind == EAST_VAL_PAGED ? east_paged_hydrated(b) : b;
        if (!ha || !hb) return false;
        return equal_for_impl(type, ha, hb, ctx);
    }

    switch (type->kind) {
    case EAST_TYPE_NEVER:
        return false;
    case EAST_TYPE_NULL:
        return true;
    case EAST_TYPE_BOOLEAN:
        return a->data.boolean == b->data.boolean;
    case EAST_TYPE_INTEGER:
        return a->data.integer == b->data.integer;
    case EAST_TYPE_FLOAT:
        if (isnan(a->data.float64)) return isnan(b->data.float64);
        if (isnan(b->data.float64)) return false;
        if (a->data.float64 == 0.0 && b->data.float64 == 0.0)
            return signbit(a->data.float64) == signbit(b->data.float64);
        return a->data.float64 == b->data.float64;
    case EAST_TYPE_STRING:
        return a->data.string.len == b->data.string.len &&
               memcmp(a->data.string.data, b->data.string.data, a->data.string.len) == 0;
    case EAST_TYPE_DATETIME:
        return a->data.datetime == b->data.datetime;
    case EAST_TYPE_BLOB:
        return a->data.blob.len == b->data.blob.len &&
               (a->data.blob.len == 0 ||
                memcmp(a->data.blob.data, b->data.blob.data, a->data.blob.len) == 0);
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return true;

    case EAST_TYPE_VECTOR: {
        if (a->data.vector.len != b->data.vector.len) return false;
        size_t n = a->data.vector.len;
        size_t esize = (type->data.element->kind == EAST_TYPE_FLOAT)     ? sizeof(double)
                       : (type->data.element->kind == EAST_TYPE_BOOLEAN) ? sizeof(bool)
                                                                         : sizeof(int64_t);
        return n == 0 || memcmp(a->data.vector.data, b->data.vector.data, n * esize) == 0;
    }
    case EAST_TYPE_MATRIX: {
        if (a->data.matrix.rows != b->data.matrix.rows ||
            a->data.matrix.cols != b->data.matrix.cols)
            return false;
        size_t n = a->data.matrix.rows * a->data.matrix.cols;
        size_t esize = (type->data.element->kind == EAST_TYPE_FLOAT)     ? sizeof(double)
                       : (type->data.element->kind == EAST_TYPE_BOOLEAN) ? sizeof(bool)
                                                                         : sizeof(int64_t);
        return n == 0 || memcmp(a->data.matrix.data, b->data.matrix.data, n * esize) == 0;
    }

    case EAST_TYPE_REF:
        if (cycle_check_and_mark(ctx, a, b)) return true;
        return equal_for_impl(type->data.element, a->data.ref.value, b->data.ref.value, ctx);

    case EAST_TYPE_ARRAY:
        if (cycle_check_and_mark(ctx, a, b)) return true;
        if (a->data.array.len != b->data.array.len) return false;
        for (size_t i = 0; i < a->data.array.len; i++)
            if (!equal_for_impl(type->data.element, a->data.array.items[i], b->data.array.items[i],
                                ctx))
                return false;
        return true;

    case EAST_TYPE_SET:
        if (a->data.set.len != b->data.set.len) return false;
        for (size_t i = 0; i < a->data.set.len; i++)
            if (!equal_for_impl(type->data.element, east_set_at(a, i), east_set_at(b, i), ctx))
                return false;
        return true;

    case EAST_TYPE_DICT:
        if (cycle_check_and_mark(ctx, a, b)) return true;
        if (a->data.dict.len != b->data.dict.len) return false;
        for (size_t i = 0; i < a->data.dict.len; i++) {
            if (!equal_for_impl(type->data.dict.key, east_dict_key_at(a, i), east_dict_key_at(b, i),
                                ctx))
                return false;
            if (!equal_for_impl(type->data.dict.value, east_dict_val_at(a, i),
                                east_dict_val_at(b, i), ctx))
                return false;
        }
        return true;

    case EAST_TYPE_STRUCT:
        if (cycle_check_and_mark(ctx, a, b)) return true;
        for (size_t i = 0; i < type->data.struct_.num_fields; i++)
            if (!equal_for_impl(type->data.struct_.fields[i].type, a->data.struct_.field_values[i],
                                b->data.struct_.field_values[i], ctx))
                return false;
        return true;

    case EAST_TYPE_VARIANT: {
        /* Compare by case name — values may have narrower variant types
         * (East subtyping), so case_idx can differ from the comparison type. */
        const char *an = east_variant_case_name(a);
        const char *bn = east_variant_case_name(b);
        if (strcmp(an, bn) != 0) return false;
        if (cycle_check_and_mark(ctx, a, b)) return true;
        for (size_t i = 0; i < type->data.variant.num_cases; i++) {
            if (strcmp(type->data.variant.cases[i].name, an) == 0)
                return equal_for_impl(type->data.variant.cases[i].type, a->data.variant.value,
                                      b->data.variant.value, ctx);
        }
        return false;
    }

    case EAST_TYPE_RECURSIVE:
        return equal_for_impl(type->data.recursive.node, a, b, ctx);

    default:
        return false;
    }
}

static bool equal_for(EastType *type, EastValue *a, EastValue *b)
{
    CycleCtx ctx;
    cycle_init(&ctx);
    bool result = equal_for_impl(type, a, b, &ctx);
    cycle_free(&ctx);
    return result;
}

bool east_value_equal_for(EastType *type, EastValue *a, EastValue *b)
{
    return type ? equal_for(type, a, b) : east_value_equal(a, b);
}

/* ------------------------------------------------------------------ */
/*  compare_for — total ordering with cycle detection                  */
/*  Function: 0. Float: NaN>all, -0<+0.                               */
/* ------------------------------------------------------------------ */

static int compare_for_impl(EastType *type, EastValue *a, EastValue *b, CycleCtx *ctx);

static int compare_for_impl(EastType *type, EastValue *a, EastValue *b, CycleCtx *ctx)
{
    if (a == b) return 0;
    if (!a) return -1;
    if (!b) return 1;

    switch (type->kind) {
    case EAST_TYPE_NEVER:
        return 0;
    case EAST_TYPE_NULL:
        return 0;
    case EAST_TYPE_BOOLEAN:
        return a->data.boolean == b->data.boolean ? 0 : (a->data.boolean ? 1 : -1);
    case EAST_TYPE_INTEGER:
        return a->data.integer < b->data.integer ? -1 : (a->data.integer > b->data.integer ? 1 : 0);
    case EAST_TYPE_FLOAT: {
        double x = a->data.float64, y = b->data.float64;
        if (isnan(x)) return isnan(y) ? 0 : 1;
        if (isnan(y)) return -1;
        if (x == 0.0 && y == 0.0) {
            int sx = signbit(x), sy = signbit(y);
            return sx == sy ? 0 : (sx ? -1 : 1);
        }
        return x < y ? -1 : (x > y ? 1 : 0);
    }
    case EAST_TYPE_STRING: {
        size_t la = a->data.string.len, lb = b->data.string.len;
        size_t mn = la < lb ? la : lb;
        int c = mn > 0 ? memcmp(a->data.string.data, b->data.string.data, mn) : 0;
        if (c != 0) return c < 0 ? -1 : 1;
        return la < lb ? -1 : (la > lb ? 1 : 0);
    }
    case EAST_TYPE_DATETIME:
        return a->data.datetime < b->data.datetime ? -1
                                                   : (a->data.datetime > b->data.datetime ? 1 : 0);
    case EAST_TYPE_BLOB: {
        size_t la = a->data.blob.len, lb = b->data.blob.len;
        size_t mn = la < lb ? la : lb;
        int c = mn > 0 ? memcmp(a->data.blob.data, b->data.blob.data, mn) : 0;
        if (c != 0) return c < 0 ? -1 : 1;
        return la < lb ? -1 : (la > lb ? 1 : 0);
    }
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return 0;

    case EAST_TYPE_VECTOR: {
        size_t la = a->data.vector.len, lb = b->data.vector.len;
        size_t mn = la < lb ? la : lb;
        if (type->data.element->kind == EAST_TYPE_FLOAT) {
            double *da = (double *)a->data.vector.data, *db = (double *)b->data.vector.data;
            for (size_t i = 0; i < mn; i++) {
                double x = da[i], y = db[i];
                if (isnan(x)) {
                    if (!isnan(y)) return 1;
                    continue;
                }
                if (isnan(y)) return -1;
                if (x == 0.0 && y == 0.0) {
                    int sx = signbit(x), sy = signbit(y);
                    if (sx != sy) return sx ? -1 : 1;
                    continue;
                }
                if (x < y) return -1;
                if (x > y) return 1;
            }
        } else if (type->data.element->kind == EAST_TYPE_INTEGER) {
            int64_t *da = (int64_t *)a->data.vector.data, *db = (int64_t *)b->data.vector.data;
            for (size_t i = 0; i < mn; i++) {
                if (da[i] < db[i]) return -1;
                if (da[i] > db[i]) return 1;
            }
        } else {
            bool *da = (bool *)a->data.vector.data, *db = (bool *)b->data.vector.data;
            for (size_t i = 0; i < mn; i++) {
                if (da[i] != db[i]) return da[i] ? 1 : -1;
            }
        }
        return la < lb ? -1 : (la > lb ? 1 : 0);
    }
    case EAST_TYPE_MATRIX: {
        if (a->data.matrix.rows != b->data.matrix.rows)
            return a->data.matrix.rows < b->data.matrix.rows ? -1 : 1;
        if (a->data.matrix.cols != b->data.matrix.cols)
            return a->data.matrix.cols < b->data.matrix.cols ? -1 : 1;
        size_t n = a->data.matrix.rows * a->data.matrix.cols;
        if (type->data.element->kind == EAST_TYPE_FLOAT) {
            double *da = (double *)a->data.matrix.data, *db = (double *)b->data.matrix.data;
            for (size_t i = 0; i < n; i++) {
                double x = da[i], y = db[i];
                if (isnan(x)) {
                    if (!isnan(y)) return 1;
                    continue;
                }
                if (isnan(y)) return -1;
                if (x == 0.0 && y == 0.0) {
                    int sx = signbit(x), sy = signbit(y);
                    if (sx != sy) return sx ? -1 : 1;
                    continue;
                }
                if (x < y) return -1;
                if (x > y) return 1;
            }
        } else if (type->data.element->kind == EAST_TYPE_INTEGER) {
            int64_t *da = (int64_t *)a->data.matrix.data, *db = (int64_t *)b->data.matrix.data;
            for (size_t i = 0; i < n; i++) {
                if (da[i] < db[i]) return -1;
                if (da[i] > db[i]) return 1;
            }
        } else {
            bool *da = (bool *)a->data.matrix.data, *db = (bool *)b->data.matrix.data;
            for (size_t i = 0; i < n; i++) {
                if (da[i] != db[i]) return da[i] ? 1 : -1;
            }
        }
        return 0;
    }

    case EAST_TYPE_REF:
        if (cycle_check_and_mark(ctx, a, b)) return 0;
        return compare_for_impl(type->data.element, a->data.ref.value, b->data.ref.value, ctx);

    case EAST_TYPE_ARRAY: {
        if (cycle_check_and_mark(ctx, a, b)) return 0;
        size_t la = a->data.array.len, lb = b->data.array.len;
        size_t mn = la < lb ? la : lb;
        for (size_t i = 0; i < mn; i++) {
            int c = compare_for_impl(type->data.element, a->data.array.items[i],
                                     b->data.array.items[i], ctx);
            if (c != 0) return c;
        }
        return la < lb ? -1 : (la > lb ? 1 : 0);
    }

    case EAST_TYPE_SET: {
        size_t la = a->data.set.len, lb = b->data.set.len;
        size_t mn = la < lb ? la : lb;
        for (size_t i = 0; i < mn; i++) {
            int c = compare_for_impl(type->data.element, east_set_at(a, i), east_set_at(b, i), ctx);
            if (c != 0) return c;
        }
        return la < lb ? -1 : (la > lb ? 1 : 0);
    }

    case EAST_TYPE_DICT: {
        if (cycle_check_and_mark(ctx, a, b)) return 0;
        size_t la = a->data.dict.len, lb = b->data.dict.len;
        size_t mn = la < lb ? la : lb;
        for (size_t i = 0; i < mn; i++) {
            int c = compare_for_impl(type->data.dict.key, east_dict_key_at(a, i),
                                     east_dict_key_at(b, i), ctx);
            if (c != 0) return c;
            c = compare_for_impl(type->data.dict.value, east_dict_val_at(a, i),
                                 east_dict_val_at(b, i), ctx);
            if (c != 0) return c;
        }
        return la < lb ? -1 : (la > lb ? 1 : 0);
    }

    case EAST_TYPE_STRUCT: {
        for (size_t i = 0; i < type->data.struct_.num_fields; i++) {
            int c =
                compare_for_impl(type->data.struct_.fields[i].type, a->data.struct_.field_values[i],
                                 b->data.struct_.field_values[i], ctx);
            if (c != 0) return c;
        }
        return 0;
    }

    case EAST_TYPE_VARIANT: {
        /* Compare by case name (values may have narrower types) */
        const char *an = east_variant_case_name(a);
        const char *bn = east_variant_case_name(b);
        int nc = strcmp(an, bn);
        if (nc != 0) return nc < 0 ? -1 : 1;
        for (size_t i = 0; i < type->data.variant.num_cases; i++)
            if (strcmp(type->data.variant.cases[i].name, an) == 0)
                return compare_for_impl(type->data.variant.cases[i].type, a->data.variant.value,
                                        b->data.variant.value, ctx);
        return 0;
    }

    case EAST_TYPE_RECURSIVE:
        return compare_for_impl(type->data.recursive.node, a, b, ctx);

    default:
        return 0;
    }
}

static int compare_for(EastType *type, EastValue *a, EastValue *b)
{
    CycleCtx ctx;
    cycle_init(&ctx);
    int result = compare_for_impl(type, a, b, &ctx);
    cycle_free(&ctx);
    return result;
}

/* ------------------------------------------------------------------ */
/*  distance_for — how far apart two values of a type are              */
/*  Mirrors TS distance.ts step for step: the same sums in the same    */
/*  order and the same alignments, so the two runtimes give one float. */
/* ------------------------------------------------------------------ */

/* The pairs of elements, or of code points, that alignments nested in one
 * another may compare: an alignment of n elements with m compares n * m, and
 * shares what is left of the budget among them. TypeScript's
 * DISTANCE_ALIGN_BUDGET (distance.ts) is the same number, so the two runtimes
 * align the same arrays and strings. */
#define DISTANCE_ALIGN_BUDGET ((size_t)1 << 20)

/* A float past this is scaled before its difference is taken, so that the
 * difference of two finite floats is finite. */
#define DISTANCE_HUGE 1e150

/* The milliseconds apart at which two dates and times are at half the
 * normalized distance: a day. TypeScript's DISTANCE_DAY_MS (distance.ts) is
 * the same number. */
#define DISTANCE_DAY_MS 86400000.0

/* What a pair of containers is kept at while it is being compared. */
#define DISTANCE_WALKING (-1.0)
#define DISTANCE_INLINE 16
#define DISTANCE_TABLE_MIN 64

typedef struct {
    EastValue *a;
    EastValue *b;
    double distance; /* what the pair came to, or DISTANCE_WALKING */
} DistancePair;

/* What each pair of arrays, dicts and refs compared so far came to, held as
 * CycleCtx holds its pairs: the first in place, the rest in an open-addressed
 * table. */
typedef struct {
    DistancePair inline_pairs[DISTANCE_INLINE];
    size_t inline_len;
    DistancePair *table; /* the pairs past them; a NULL `a` is an empty slot */
    size_t table_len;
    size_t table_cap; /* its slots: a power of two, or 0 */
} DistanceSeen;

static void seen_init(DistanceSeen *s)
{
    s->inline_len = 0;
    s->table = NULL;
    s->table_len = 0;
    s->table_cap = 0;
}
static void seen_free(DistanceSeen *s)
{
    free(s->table);
}

/* A pair's entry, or NULL when it has none. An entry is where it is until
 * another pair is marked. */
static DistancePair *seen_find(DistanceSeen *s, EastValue *a, EastValue *b)
{
    for (size_t i = 0; i < s->inline_len; i++)
        if (s->inline_pairs[i].a == a && s->inline_pairs[i].b == b) return &s->inline_pairs[i];
    if (s->table_cap) {
        size_t mask = s->table_cap - 1;
        for (size_t i = cycle_hash(a, b) & mask; s->table[i].a; i = (i + 1) & mask)
            if (s->table[i].a == a && s->table[i].b == b) return &s->table[i];
    }
    return NULL;
}

/* Puts an entry the table does not hold into it; the table has an empty slot. */
static void seen_table_put(DistancePair *table, size_t cap, DistancePair pair)
{
    size_t mask = cap - 1;
    size_t i = cycle_hash(pair.a, pair.b) & mask;
    while (table[i].a)
        i = (i + 1) & mask;
    table[i] = pair;
}

/* Doubles the table, or makes its first. False when out of memory, the table
 * as it was. */
static bool seen_table_grow(DistanceSeen *s)
{
    if (s->table_cap > SIZE_MAX / 2 / sizeof(DistancePair)) return false;
    size_t cap = s->table_cap ? s->table_cap * 2 : DISTANCE_TABLE_MIN;
    DistancePair *table = calloc(cap, sizeof(DistancePair));
    if (!table) return false;
    for (size_t i = 0; i < s->table_cap; i++)
        if (s->table[i].a) seen_table_put(table, cap, s->table[i]);
    free(s->table);
    s->table = table;
    s->table_cap = cap;
    return true;
}

/* What a pair of containers came to when it was compared before: its distance,
 * 0 for a pair met inside itself, or DISTANCE_WALKING for one not met, which
 * is marked as being compared. Short of memory to mark it, a pair is compared
 * unmarked, as a value holding no cycle needs. */
static double seen_met(DistanceSeen *s, EastValue *a, EastValue *b)
{
    DistancePair *pair = seen_find(s, a, b);
    if (pair) return pair->distance < 0.0 ? 0.0 : pair->distance;
    DistancePair marked = {a, b, DISTANCE_WALKING};
    if (s->inline_len < DISTANCE_INLINE) {
        s->inline_pairs[s->inline_len++] = marked;
        return DISTANCE_WALKING;
    }
    /* Kept at most half full, and never without an empty slot */
    if ((s->table_len + 1) * 2 > s->table_cap) seen_table_grow(s);
    if (s->table_len + 1 >= s->table_cap) return DISTANCE_WALKING;
    seen_table_put(s->table, s->table_cap, marked);
    s->table_len++;
    return DISTANCE_WALKING;
}

/* Keeps what a pair of containers came to, and returns it. */
static double seen_came(DistanceSeen *s, EastValue *a, EastValue *b, double distance)
{
    DistancePair *pair = seen_find(s, a, b);
    if (pair) pair->distance = distance;
    return distance;
}

/* How a measure adds a part's distance to the total of those before it. */
static double distance_add(EastDistanceMeasure m, double total, double distance)
{
    if (m == EAST_DISTANCE_MAX) return distance > total ? distance : total;
    if (m == EAST_DISTANCE_L2) return total + distance * distance;
    return total + distance;
}
static double distance_root(EastDistanceMeasure m, double total)
{
    return m == EAST_DISTANCE_L2 ? sqrt(total) : total;
}
/* What two parts that cannot be set against each other come to: a NaN and a
 * number, two shapes, two lengths where each position is its own. */
static double distance_apart(EastDistanceMeasure m)
{
    return (m == EAST_DISTANCE_NORMALIZED || m == EAST_DISTANCE_MAX) ? 1.0 : (double)INFINITY;
}

static double float_distance(EastDistanceMeasure m, double x, double y)
{
    if (isnan(x)) return isnan(y) ? 0.0 : distance_apart(m);
    if (isnan(y)) return distance_apart(m);
    if (x == y) return 0.0;
    if (isinf(x) || isinf(y)) return distance_apart(m);
    if (m == EAST_DISTANCE_L1 || m == EAST_DISTANCE_L2) return fabs(x - y);
    double ax = fabs(x), ay = fabs(y);
    double scale = ax > ay ? ax : ay;
    if (m == EAST_DISTANCE_NORMALIZED) {
        if (scale > DISTANCE_HUGE) {
            double xs = x / scale, ys = y / scale;
            return fabs(xs - ys) / (1.0 / scale + (fabs(xs) + fabs(ys)));
        }
        return fabs(x - y) / (1.0 + (ax + ay));
    }
    if (scale > DISTANCE_HUGE) return fabs(x / scale - y / scale);
    return fabs(x - y) / (scale > 1.0 ? scale : 1.0);
}

static double integer_distance(EastDistanceMeasure m, int64_t x, int64_t y)
{
    if (x == y) return 0.0;
    if (m == EAST_DISTANCE_MAX) return 1.0;
    /* Each taken whole before it is rounded, so the difference is never more
     * than the sum: no difference of two int64 is past a uint64. */
    uint64_t gap = x > y ? (uint64_t)x - (uint64_t)y : (uint64_t)y - (uint64_t)x;
    if (m != EAST_DISTANCE_NORMALIZED) return (double)gap;
    uint64_t ax = x < 0 ? 0 - (uint64_t)x : (uint64_t)x;
    uint64_t ay = y < 0 ? 0 - (uint64_t)y : (uint64_t)y;
    uint64_t sum = ax + ay;
    /* Two of the least integer come to 2^64, one more than a uint64 holds */
    double whole = sum < ax ? 18446744073709551616.0 : (double)sum;
    return (double)gap / (1.0 + whole);
}

/* The code points of a UTF-8 string, for the caller to free; a byte that is
 * no part of a well-formed sequence counts as U+FFFD. NULL when out of
 * memory. */
static uint32_t *utf8_points(const char *data, size_t len, size_t *count)
{
    uint32_t *points = malloc((len ? len : 1) * sizeof(uint32_t));
    if (!points) return NULL;
    const unsigned char *s = (const unsigned char *)data;
    size_t n = 0;
    for (size_t i = 0; i < len;) {
        unsigned char c = s[i];
        uint32_t point = 0xFFFD;
        size_t width = 1;
        if (c < 0x80) {
            point = c;
        } else if (c >= 0xC2 && c <= 0xDF && len - i >= 2 && (s[i + 1] & 0xC0) == 0x80) {
            point = ((uint32_t)(c & 0x1F) << 6) | (uint32_t)(s[i + 1] & 0x3F);
            width = 2;
        } else if (c >= 0xE0 && c <= 0xEF && len - i >= 3 && (s[i + 1] & 0xC0) == 0x80 &&
                   (s[i + 2] & 0xC0) == 0x80) {
            point = ((uint32_t)(c & 0x0F) << 12) | ((uint32_t)(s[i + 1] & 0x3F) << 6) |
                    (uint32_t)(s[i + 2] & 0x3F);
            width = 3;
        } else if (c >= 0xF0 && c <= 0xF4 && len - i >= 4 && (s[i + 1] & 0xC0) == 0x80 &&
                   (s[i + 2] & 0xC0) == 0x80 && (s[i + 3] & 0xC0) == 0x80) {
            point = ((uint32_t)(c & 0x07) << 18) | ((uint32_t)(s[i + 1] & 0x3F) << 12) |
                    ((uint32_t)(s[i + 2] & 0x3F) << 6) | (uint32_t)(s[i + 3] & 0x3F);
            width = 4;
        }
        points[n++] = point;
        i += width;
    }
    *count = n;
    return points;
}

/* The edits that turn one string into another: code points changed, taken out
 * and put in. The common start and end are set aside. The middle between
 * them, of n and m code points, is aligned for the fewest edits when n * m is
 * within `budget`; past it, or short of memory, the middle is compared by
 * position, the longer one's rest counted whole. */
static size_t string_edits(const uint32_t *a, size_t la, const uint32_t *b, size_t lb,
                           size_t budget)
{
    size_t start = 0;
    while (start < la && start < lb && a[start] == b[start])
        start++;
    size_t end = 0;
    while (end < la - start && end < lb - start && a[la - 1 - end] == b[lb - 1 - end])
        end++;
    size_t n = la - start - end, m = lb - start - end;
    if (n == 0 || m == 0) return n + m;

    /* Rows over the longer middle, columns over the shorter */
    size_t height = n < m ? m : n, width = n < m ? n : m;
    uint32_t *cells = n > budget / m ? NULL : malloc(2 * (width + 1) * sizeof(uint32_t));
    if (!cells) {
        size_t edits = height - width;
        for (size_t k = 0; k < width; k++)
            if (a[start + k] != b[start + k]) edits++;
        return edits;
    }
    const uint32_t *rows = n < m ? b : a, *cols = n < m ? a : b;
    uint32_t *above = cells, *row = cells + width + 1;
    for (size_t j = 0; j <= width; j++)
        above[j] = (uint32_t)j;
    for (size_t i = 1; i <= height; i++) {
        row[0] = (uint32_t)i;
        uint32_t point = rows[start + i - 1];
        for (size_t j = 1; j <= width; j++) {
            uint32_t changed = above[j - 1] + (point == cols[start + j - 1] ? 0u : 1u);
            uint32_t out = above[j] + 1u, put = row[j - 1] + 1u;
            row[j] = changed < out ? (changed < put ? changed : put) : (out < put ? out : put);
        }
        uint32_t *swap = above;
        above = row;
        row = swap;
    }
    size_t edits = above[width];
    free(cells);
    return edits;
}

/* Adds the distances of the n elements of two vector or matrix buffers, each
 * from the one at its position, to a total. */
static double buffer_distance(EastDistanceMeasure m, EastType *elem, const void *da, const void *db,
                              size_t n, double total)
{
    if (elem->kind == EAST_TYPE_FLOAT) {
        const double *x = (const double *)da, *y = (const double *)db;
        for (size_t i = 0; i < n; i++)
            total = distance_add(m, total, float_distance(m, x[i], y[i]));
    } else if (elem->kind == EAST_TYPE_INTEGER) {
        const int64_t *x = (const int64_t *)da, *y = (const int64_t *)db;
        for (size_t i = 0; i < n; i++)
            total = distance_add(m, total, integer_distance(m, x[i], y[i]));
    } else {
        const bool *x = (const bool *)da, *y = (const bool *)db;
        for (size_t i = 0; i < n; i++)
            total = distance_add(m, total, x[i] == y[i] ? 0.0 : 1.0);
    }
    return total;
}

static double distance_impl(EastType *type, EastValue *a, EastValue *b, EastDistanceMeasure m,
                            size_t budget, DistanceSeen *seen);

/* The edits that turn one array into another, by the normalized measure: an
 * element changed counts its distance from what it became, from 0 to 1, and
 * one taken out or put in counts 1. The common start and end, of elements at
 * distance 0, are set aside. The middle between them, of n and m elements, is
 * aligned for the least total when n * m is within `budget`, and each of its
 * n * m pairs is then compared with budget / (n * m) to spend on what it
 * holds. Past the budget, or short of memory, the middle is compared by
 * position, the longer one's rest counted whole. */
static double array_edits(EastType *elem, EastValue *a, EastValue *b, size_t budget,
                          DistanceSeen *seen)
{
    EastValue **x = a->data.array.items, **y = b->data.array.items;
    size_t la = a->data.array.len, lb = b->data.array.len;
    size_t start = 0;
    while (start < la && start < lb &&
           distance_impl(elem, x[start], y[start], EAST_DISTANCE_NORMALIZED, budget, seen) == 0.0)
        start++;
    size_t end = 0;
    while (end < la - start && end < lb - start &&
           distance_impl(elem, x[la - 1 - end], y[lb - 1 - end], EAST_DISTANCE_NORMALIZED, budget,
                         seen) == 0.0)
        end++;
    size_t n = la - start - end, m = lb - start - end;
    if (n == 0 || m == 0) return (double)(n + m);

    /* Rows over the longer middle, columns over the shorter */
    bool flipped = n < m;
    size_t height = flipped ? m : n, width = flipped ? n : m;
    double *cells = n > budget / m ? NULL : malloc(2 * (width + 1) * sizeof(double));
    if (!cells) {
        double total = 0.0;
        for (size_t k = 0; k < width; k++)
            total += distance_impl(elem, x[start + k], y[start + k], EAST_DISTANCE_NORMALIZED,
                                   budget, seen);
        return total + (double)(height - width);
    }
    size_t each = budget / (n * m);
    double *above = cells, *row = cells + width + 1;
    for (size_t j = 0; j <= width; j++)
        above[j] = (double)j;
    for (size_t i = 1; i <= height; i++) {
        row[0] = (double)i;
        for (size_t j = 1; j <= width; j++) {
            EastValue *from = flipped ? x[start + j - 1] : x[start + i - 1];
            EastValue *to = flipped ? y[start + i - 1] : y[start + j - 1];
            double changed =
                above[j - 1] + distance_impl(elem, from, to, EAST_DISTANCE_NORMALIZED, each, seen);
            double out = above[j] + 1.0, put = row[j - 1] + 1.0;
            row[j] = changed < out ? (changed < put ? changed : put) : (out < put ? out : put);
        }
        double *swap = above;
        above = row;
        row = swap;
    }
    double total = above[width];
    free(cells);
    return total;
}

/* The distance of two values of a type by a measure; `budget` is what
 * alignments in them may spend. A paged collection is compared as the
 * collection it pages, and one that fails to hydrate is apart from every
 * value but itself. */
static double distance_impl(EastType *type, EastValue *a, EastValue *b, EastDistanceMeasure m,
                            size_t budget, DistanceSeen *seen)
{
    if (a == b) return 0.0;
    if (!a || !b) return distance_apart(m);
    if (a->kind == EAST_VAL_PAGED || b->kind == EAST_VAL_PAGED) {
        EastValue *ha = a->kind == EAST_VAL_PAGED ? east_paged_hydrated(a) : a;
        EastValue *hb = b->kind == EAST_VAL_PAGED ? east_paged_hydrated(b) : b;
        if (!ha || !hb) return distance_apart(m);
        return distance_impl(type, ha, hb, m, budget, seen);
    }
    bool normalized = m == EAST_DISTANCE_NORMALIZED;

    switch (type->kind) {
    case EAST_TYPE_NEVER:
    case EAST_TYPE_NULL:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return 0.0;
    case EAST_TYPE_BOOLEAN:
        return a->data.boolean == b->data.boolean ? 0.0 : 1.0;
    case EAST_TYPE_INTEGER:
        return integer_distance(m, a->data.integer, b->data.integer);
    case EAST_TYPE_FLOAT:
        return float_distance(m, a->data.float64, b->data.float64);
    case EAST_TYPE_DATETIME: {
        /* Epoch milliseconds, as the floats TypeScript holds them in. Taken on
         * the milliseconds between the two alone: a date and time is counted
         * from 1970 by convention only, so the same gap is the same distance
         * wherever in time the two are. Normalized is half at a day apart,
         * and under 1 however far. */
        double x = (double)a->data.datetime, y = (double)b->data.datetime;
        if (x == y) return 0.0;
        if (m == EAST_DISTANCE_MAX) return 1.0;
        double gap = fabs(x - y);
        return normalized ? gap / (DISTANCE_DAY_MS + gap) : gap;
    }
    case EAST_TYPE_STRING: {
        size_t ba = a->data.string.len, bb = b->data.string.len;
        if (ba == bb && (ba == 0 || memcmp(a->data.string.data, b->data.string.data, ba) == 0))
            return 0.0;
        if (m == EAST_DISTANCE_MAX) return 1.0;
        size_t la = 0, lb = 0;
        uint32_t *pa = utf8_points(a->data.string.data, ba, &la);
        uint32_t *pb = utf8_points(b->data.string.data, bb, &lb);
        /* Short of memory for their code points: every one of the longer */
        size_t edits = (pa && pb) ? string_edits(pa, la, pb, lb, budget) : (ba < bb ? bb : ba);
        size_t longer = (pa && pb) ? (la < lb ? lb : la) : (ba < bb ? bb : ba);
        free(pa);
        free(pb);
        return normalized ? (double)edits / (double)longer : distance_root(m, (double)edits);
    }
    case EAST_TYPE_BLOB: {
        size_t la = a->data.blob.len, lb = b->data.blob.len;
        size_t shorter = la < lb ? la : lb, longer = la < lb ? lb : la;
        size_t mismatches = longer - shorter;
        for (size_t i = 0; i < shorter; i++)
            if (a->data.blob.data[i] != b->data.blob.data[i]) mismatches++;
        if (m == EAST_DISTANCE_MAX) return mismatches == 0 ? 0.0 : 1.0;
        if (!normalized) return distance_root(m, (double)mismatches);
        return longer == 0 ? 0.0 : (double)mismatches / (double)longer;
    }

    case EAST_TYPE_VECTOR: {
        size_t la = a->data.vector.len, lb = b->data.vector.len;
        if (!normalized && la != lb) return distance_apart(m);
        size_t shorter = la < lb ? la : lb, longer = la < lb ? lb : la;
        double total = buffer_distance(m, type->data.element, a->data.vector.data,
                                       b->data.vector.data, shorter, 0.0);
        if (!normalized) return distance_root(m, total);
        return longer == 0 ? 0.0 : (total + (double)(longer - shorter)) / (double)longer;
    }
    case EAST_TYPE_MATRIX: {
        if (a->data.matrix.rows != b->data.matrix.rows ||
            a->data.matrix.cols != b->data.matrix.cols)
            return distance_apart(m);
        size_t count = a->data.matrix.rows * a->data.matrix.cols;
        double total = buffer_distance(m, type->data.element, a->data.matrix.data,
                                       b->data.matrix.data, count, 0.0);
        if (!normalized) return distance_root(m, total);
        return count == 0 ? 0.0 : total / (double)count;
    }

    case EAST_TYPE_REF: {
        double known = seen_met(seen, a, b);
        if (known >= 0.0) return known;
        return seen_came(seen, a, b,
                         distance_impl(type->data.element, a->data.ref.value, b->data.ref.value, m,
                                       budget, seen));
    }

    case EAST_TYPE_ARRAY: {
        double known = seen_met(seen, a, b);
        if (known >= 0.0) return known;
        size_t la = a->data.array.len, lb = b->data.array.len;
        size_t shorter = la < lb ? la : lb, longer = la < lb ? lb : la;
        if (normalized) {
            double edits = longer == 0 ? 0.0 : array_edits(type->data.element, a, b, budget, seen);
            return seen_came(seen, a, b, longer == 0 ? 0.0 : edits / (double)longer);
        }
        /* By position: `max` takes two lengths as a difference, and the sums
         * count each element one has and the other has not as 1 */
        if (m == EAST_DISTANCE_MAX && la != lb) return seen_came(seen, a, b, 1.0);
        double total = 0.0;
        for (size_t i = 0; i < shorter; i++)
            total = distance_add(m, total,
                                 distance_impl(type->data.element, a->data.array.items[i],
                                               b->data.array.items[i], m, budget, seen));
        if (m != EAST_DISTANCE_MAX) total += (double)(longer - shorter);
        return seen_came(seen, a, b, distance_root(m, total));
    }

    case EAST_TYPE_SET: {
        /* A set's keys hold no container that can hold itself */
        EastType *key = type->data.element;
        size_t la = a->data.set.len, lb = b->data.set.len;
        if (m == EAST_DISTANCE_MAX) {
            /* The i-th key of the one against the i-th of the other */
            if (la != lb) return 1.0;
            double total = 0.0;
            for (size_t i = 0; i < la; i++)
                total = distance_add(
                    m, total,
                    distance_impl(key, east_set_at(a, i), east_set_at(b, i), m, budget, seen));
            return total;
        }
        size_t either = 0, both = 0, i = 0, j = 0;
        while (i < la && j < lb) {
            int order = compare_for(key, east_set_at(a, i), east_set_at(b, j));
            if (order == 0) {
                both++;
                i++;
                j++;
            } else if (order < 0) {
                either++;
                i++;
            } else {
                either++;
                j++;
            }
        }
        either += (la - i) + (lb - j);
        if (!normalized) return distance_root(m, (double)either);
        return either + both == 0 ? 0.0 : (double)either / (double)(either + both);
    }

    case EAST_TYPE_DICT: {
        double known = seen_met(seen, a, b);
        if (known >= 0.0) return known;
        EastType *key = type->data.dict.key, *value = type->data.dict.value;
        size_t la = a->data.dict.len, lb = b->data.dict.len;
        double total = 0.0;
        if (m == EAST_DISTANCE_MAX) {
            /* The i-th entry of the one against the i-th of the other */
            if (la != lb) return seen_came(seen, a, b, 1.0);
            for (size_t i = 0; i < la; i++) {
                total = distance_add(m, total,
                                     distance_impl(key, east_dict_key_at(a, i),
                                                   east_dict_key_at(b, i), m, budget, seen));
                total = distance_add(m, total,
                                     distance_impl(value, east_dict_val_at(a, i),
                                                   east_dict_val_at(b, i), m, budget, seen));
            }
            return seen_came(seen, a, b, total);
        }
        size_t either = 0, both = 0, i = 0, j = 0;
        while (i < la && j < lb) {
            int order = compare_for(key, east_dict_key_at(a, i), east_dict_key_at(b, j));
            if (order == 0) {
                both++;
                total = distance_add(m, total,
                                     distance_impl(value, east_dict_val_at(a, i),
                                                   east_dict_val_at(b, j), m, budget, seen));
                i++;
                j++;
            } else if (order < 0) {
                either++;
                i++;
            } else {
                either++;
                j++;
            }
        }
        either += (la - i) + (lb - j);
        if (!normalized) return seen_came(seen, a, b, distance_root(m, total + (double)either));
        return seen_came(seen, a, b,
                         either + both == 0 ? 0.0
                                            : (total + (double)either) / (double)(either + both));
    }

    case EAST_TYPE_STRUCT: {
        size_t count = type->data.struct_.num_fields;
        double total = 0.0;
        for (size_t i = 0; i < count; i++)
            total = distance_add(m, total,
                                 distance_impl(type->data.struct_.fields[i].type,
                                               a->data.struct_.field_values[i],
                                               b->data.struct_.field_values[i], m, budget, seen));
        if (!normalized) return distance_root(m, total);
        return count == 0 ? 0.0 : total / (double)count;
    }

    case EAST_TYPE_VARIANT: {
        /* By case name: a value may be of a narrower variant type */
        const char *an = east_variant_case_name(a);
        if (strcmp(an, east_variant_case_name(b)) != 0) return 1.0;
        for (size_t i = 0; i < type->data.variant.num_cases; i++) {
            if (strcmp(type->data.variant.cases[i].name, an) != 0) continue;
            double within = distance_impl(type->data.variant.cases[i].type, a->data.variant.value,
                                          b->data.variant.value, m, budget, seen);
            /* Two of one case are always nearer than two of different cases */
            return normalized ? 0.5 * within : within;
        }
        return 1.0;
    }

    case EAST_TYPE_RECURSIVE:
        return distance_impl(type->data.recursive.node, a, b, m, budget, seen);

    default:
        return 0.0;
    }
}

double east_value_distance_for(EastType *type, EastValue *a, EastValue *b,
                               EastDistanceMeasure measure)
{
    if (a == b) return 0.0;
    if (a && a->kind == EAST_VAL_PAGED) a = east_paged_hydrated(a);
    if (b && b->kind == EAST_VAL_PAGED) b = east_paged_hydrated(b);
    if (!a || !b) return distance_apart(measure);
    if (!type) return east_value_equal(a, b) ? 0.0 : distance_apart(measure);
    /* The lesser of the two first, so that the distance from a to b and the
     * one from b to a are one computation */
    int order = compare_for(type, a, b);
    if (order == 0) return 0.0;
    DistanceSeen seen;
    seen_init(&seen);
    double distance = order < 0 ? distance_impl(type, a, b, measure, DISTANCE_ALIGN_BUDGET, &seen)
                                : distance_impl(type, b, a, measure, DISTANCE_ALIGN_BUDGET, &seen);
    seen_free(&seen);
    return distance;
}

/* ------------------------------------------------------------------ */
/*  Builtin implementations + factories                                */
/* ------------------------------------------------------------------ */

static _Thread_local EastType *s_is_type = NULL;
static _Thread_local EastType *s_eq_type = NULL;
static _Thread_local EastType *s_neq_type = NULL;
static _Thread_local EastType *s_lt_type = NULL;
static _Thread_local EastType *s_le_type = NULL;
static _Thread_local EastType *s_gt_type = NULL;
static _Thread_local EastType *s_ge_type = NULL;
static _Thread_local EastType *s_distance_type = NULL;

/* Fallback to type-unaware when type is NULL (shouldn't happen, but safe) */
static EastValue *builtin_is(EastValue **args, size_t n)
{
    (void)n;
    return s_is_type ? east_boolean(is_for(s_is_type, args[0], args[1]))
                     : east_boolean(args[0] == args[1]);
}
static EastValue *builtin_equal(EastValue **args, size_t n)
{
    (void)n;
    return s_eq_type ? east_boolean(equal_for(s_eq_type, args[0], args[1]))
                     : east_boolean(east_value_equal(args[0], args[1]));
}
static EastValue *builtin_not_equal(EastValue **args, size_t n)
{
    (void)n;
    return s_neq_type ? east_boolean(!equal_for(s_neq_type, args[0], args[1]))
                      : east_boolean(!east_value_equal(args[0], args[1]));
}
static EastValue *builtin_less(EastValue **args, size_t n)
{
    (void)n;
    return s_lt_type ? east_boolean(compare_for(s_lt_type, args[0], args[1]) < 0)
                     : east_boolean(east_value_compare(args[0], args[1]) < 0);
}
static EastValue *builtin_less_equal(EastValue **args, size_t n)
{
    (void)n;
    return s_le_type ? east_boolean(compare_for(s_le_type, args[0], args[1]) <= 0)
                     : east_boolean(east_value_compare(args[0], args[1]) <= 0);
}
static EastValue *builtin_greater(EastValue **args, size_t n)
{
    (void)n;
    return s_gt_type ? east_boolean(compare_for(s_gt_type, args[0], args[1]) > 0)
                     : east_boolean(east_value_compare(args[0], args[1]) > 0);
}
static EastValue *builtin_greater_equal(EastValue **args, size_t n)
{
    (void)n;
    return s_ge_type ? east_boolean(compare_for(s_ge_type, args[0], args[1]) >= 0)
                     : east_boolean(east_value_compare(args[0], args[1]) >= 0);
}

/* (a, b, measure): the measure is a DistanceMeasureType variant, read by its
 * case's name. */
static EastValue *builtin_distance(EastValue **args, size_t n)
{
    (void)n;
    const char *name = east_variant_case_name(args[2]);
    EastDistanceMeasure measure = strcmp(name, "max") == 0  ? EAST_DISTANCE_MAX
                                  : strcmp(name, "l1") == 0 ? EAST_DISTANCE_L1
                                  : strcmp(name, "l2") == 0 ? EAST_DISTANCE_L2
                                                            : EAST_DISTANCE_NORMALIZED;
    return east_float(east_value_distance_for(s_distance_type, args[0], args[1], measure));
}

static BuiltinImpl distance_factory(EastType **tp, size_t ntp)
{
    s_distance_type = ntp > 0 ? tp[0] : NULL;
    return builtin_distance;
}
static BuiltinImpl is_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    s_is_type = tp[0];
    return builtin_is;
}
static BuiltinImpl equal_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    s_eq_type = tp[0];
    return builtin_equal;
}
static BuiltinImpl not_equal_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    s_neq_type = tp[0];
    return builtin_not_equal;
}
static BuiltinImpl less_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    s_lt_type = tp[0];
    return builtin_less;
}
static BuiltinImpl less_equal_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    s_le_type = tp[0];
    return builtin_less_equal;
}
static BuiltinImpl greater_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    s_gt_type = tp[0];
    return builtin_greater;
}
static BuiltinImpl greater_equal_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    s_ge_type = tp[0];
    return builtin_greater_equal;
}

/* ------------------------------------------------------------------ */
/*  Registration                                                       */
/* ------------------------------------------------------------------ */

void east_register_comparison_builtins(BuiltinRegistry *reg)
{
    builtin_registry_register(reg, "Is", is_factory);
    builtin_registry_register(reg, "Equal", equal_factory);
    builtin_registry_register(reg, "NotEqual", not_equal_factory);
    builtin_registry_register(reg, "Less", less_factory);
    builtin_registry_register(reg, "LessEqual", less_equal_factory);
    builtin_registry_register(reg, "Greater", greater_factory);
    builtin_registry_register(reg, "GreaterEqual", greater_equal_factory);
    builtin_registry_register(reg, "Distance", distance_factory);
}
