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
#include "../pair_walk.h"
#include "../stack_guard.h"
#include "type_params.h"
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------ */
/*  Two values of a type, compared side by side (pair_walk.h)          */
/*                                                                     */
/*  Each keeps the pairs of containers it has met, as TypeScript's   */
/*  ValueContext does, so two values that hold themselves compare as   */
/*  their TypeScript twins do.                                         */
/* ------------------------------------------------------------------ */

/* The type of a variant type's case, by its name; NULL when it has none. */
static EastType *variant_case_type(EastType *type, const char *name)
{
    for (size_t i = 0; i < type->data.variant.num_cases; i++)
        if (strcmp(type->data.variant.cases[i].name, name) == 0)
            return type->data.variant.cases[i].type;
    return NULL;
}

static inline int size_order(size_t a, size_t b)
{
    return a < b ? -1 : (a > b ? 1 : 0);
}

/* The pairs two containers of a type hold, in order; then which is longer. */
EAST_PAIR_INLINE int typed_step(EastPairFrame *f, EastType **type, EastValue **a, EastValue **b)
{
    EastType *of = f->type;
    EastValue *x = f->a;
    EastValue *y = f->b;
    size_t i = f->next++;
    switch (of->kind) {
    case EAST_TYPE_REF:
        if (i > 0) return 0;
        *type = of->data.element;
        *a = x->data.ref.value;
        *b = y->data.ref.value;
        return EAST_PAIR_HOLDS;

    case EAST_TYPE_ARRAY:
        if (i >= x->data.array.len || i >= y->data.array.len)
            return size_order(x->data.array.len, y->data.array.len);
        *type = of->data.element;
        *a = x->data.array.items[i];
        *b = y->data.array.items[i];
        return EAST_PAIR_HOLDS;

    case EAST_TYPE_SET:
        if (i >= x->data.set.len || i >= y->data.set.len)
            return size_order(x->data.set.len, y->data.set.len);
        *type = of->data.element;
        *a = east_set_at(x, i);
        *b = east_set_at(y, i);
        return EAST_PAIR_HOLDS;

    case EAST_TYPE_DICT: {
        size_t entry = i / 2; /* its key, then its value */
        if (entry >= x->data.dict.len || entry >= y->data.dict.len)
            return size_order(x->data.dict.len, y->data.dict.len);
        *type = i % 2 ? of->data.dict.value : of->data.dict.key;
        *a = i % 2 ? east_dict_val_at(x, entry) : east_dict_key_at(x, entry);
        *b = i % 2 ? east_dict_val_at(y, entry) : east_dict_key_at(y, entry);
        return EAST_PAIR_HOLDS;
    }

    case EAST_TYPE_STRUCT:
        if (i >= of->data.struct_.num_fields) return 0;
        *type = of->data.struct_.fields[i].type;
        *a = x->data.struct_.field_values[i];
        *b = y->data.struct_.field_values[i];
        return EAST_PAIR_HOLDS;

    default:
        return 0; /* no other type is left to its pairs */
    }
}

/* What a comparison of two values gives. When memory for it runs out, *failed
 * is set, and the answer is an order of addresses. */
static inline int compared(EastPairNested nested, EastType *type, EastValue *a, EastValue *b,
                           bool *failed)
{
    EastPairWalk w;
    east_pair_walk_init(&w);
    int order = nested(&w, type, a, b, 0);
    if (w.failed) *failed = true;
    east_pair_walk_free(&w);
    return order;
}

/* ------------------------------------------------------------------ */
/*  equal_for — deep equality                                          */
/*  Function: always true. Float: Object.is (NaN==NaN, +0!=-0).       */
/*  A paged collection compares as the collection it pages, as        */
/*  east_value_equal reads one; one that fails to hydrate equals only */
/*  itself.                                                            */
/* ------------------------------------------------------------------ */

/* As an EastPairEnter: 0 for two equal values. */
EAST_PAIR_INLINE int equal_enter(EastPairWalk *w, EastType **ptype, EastValue **pa, EastValue **pb)
{
    EastType *type = *ptype;
    EastValue *a = *pa;
    EastValue *b = *pb;
    for (;;) {
        if (a == b) return 0;
        if (!a || !b) return 1;
        if (a->kind == EAST_VAL_PAGED || b->kind == EAST_VAL_PAGED) {
            a = a->kind == EAST_VAL_PAGED ? east_paged_hydrated(a) : a;
            b = b->kind == EAST_VAL_PAGED ? east_paged_hydrated(b) : b;
            if (!a || !b) return 1;
            if (a == b) return 0;
        }

        switch (type->kind) {
        case EAST_TYPE_NEVER:
            return 1;
        case EAST_TYPE_NULL:
            return 0;
        case EAST_TYPE_BOOLEAN:
            return a->data.boolean != b->data.boolean;
        case EAST_TYPE_INTEGER:
            return a->data.integer != b->data.integer;
        case EAST_TYPE_FLOAT:
            if (isnan(a->data.float64)) return !isnan(b->data.float64);
            if (a->data.float64 == 0.0 && b->data.float64 == 0.0)
                return (signbit(a->data.float64) != 0) != (signbit(b->data.float64) != 0);
            return a->data.float64 != b->data.float64;
        case EAST_TYPE_STRING:
            return a->data.string.len != b->data.string.len ||
                   memcmp(a->data.string.data, b->data.string.data, a->data.string.len) != 0;
        case EAST_TYPE_DATETIME:
            return a->data.datetime != b->data.datetime;
        case EAST_TYPE_BLOB:
            return a->data.blob.len != b->data.blob.len ||
                   (a->data.blob.len != 0 &&
                    memcmp(a->data.blob.data, b->data.blob.data, a->data.blob.len) != 0);
        case EAST_TYPE_FUNCTION:
        case EAST_TYPE_ASYNC_FUNCTION:
            return 0;

        case EAST_TYPE_VECTOR:
            return a->data.vector.len != b->data.vector.len ||
                   east_elements_order(a->data.vector.data, b->data.vector.data, a->data.vector.len,
                                       type->data.element->kind) != 0;
        case EAST_TYPE_MATRIX:
            return a->data.matrix.rows != b->data.matrix.rows ||
                   a->data.matrix.cols != b->data.matrix.cols ||
                   east_elements_order(a->data.matrix.data, b->data.matrix.data,
                                       a->data.matrix.rows * a->data.matrix.cols,
                                       type->data.element->kind) != 0;

        case EAST_TYPE_ARRAY:
            if (east_pair_met(w, a, b)) return 0;
            if (a->data.array.len != b->data.array.len) return 1;
            break;
        case EAST_TYPE_SET:
            if (a->data.set.len != b->data.set.len) return 1;
            break;
        case EAST_TYPE_DICT:
            if (east_pair_met(w, a, b)) return 0;
            if (a->data.dict.len != b->data.dict.len) return 1;
            break;
        case EAST_TYPE_REF:
        case EAST_TYPE_STRUCT:
            if (east_pair_met(w, a, b)) return 0;
            break;

        case EAST_TYPE_VARIANT: {
            /* Compare by case name — values may have narrower variant types
             * (East subtyping), so case_idx can differ from the comparison type. */
            const char *an = east_variant_case_name(a);
            if (strcmp(an, east_variant_case_name(b)) != 0) return 1;
            if (east_pair_met(w, a, b)) return 0;
            type = variant_case_type(type, an);
            if (!type) return 1;
            a = a->data.variant.value;
            b = b->data.variant.value;
            continue;
        }

        case EAST_TYPE_RECURSIVE:
            type = type->data.recursive.node;
            continue;

        default:
            return 1;
        }

        *ptype = type;
        *pa = a;
        *pb = b;
        return EAST_PAIR_HOLDS;
    }
}

static int equal_nested(EastPairWalk *w, EastType *type, EastValue *a, EastValue *b,
                        unsigned nesting)
{
    return east_pair_order(w, type, a, b, nesting, equal_enter, typed_step, equal_nested);
}

static bool equal_for(EastType *type, EastValue *a, EastValue *b, bool *failed)
{
    return compared(equal_nested, type, a, b, failed) == 0;
}

bool east_value_equal_for(EastType *type, EastValue *a, EastValue *b)
{
    bool failed = false; /* two there is no memory to compare are not equal */
    return type ? equal_for(type, a, b, &failed) : east_value_equal(a, b);
}

/* ------------------------------------------------------------------ */
/*  isFor — identity comparison (TS Object.is semantics)               */
/*  Mutable types: pointer identity. Immutable: value.                 */
/*  Struct/Variant: per-field isFor. Function: throws.                 */
/*  Frozen collections (#539) are value types — the Blob precedent:    */
/*  both operands frozen compares by deep value.                       */
/* ------------------------------------------------------------------ */

/* As an EastPairEnter: 0 for two values that are one. */
EAST_PAIR_INLINE int is_enter(EastPairWalk *w, EastType **ptype, EastValue **pa, EastValue **pb)
{
    EastType *type = *ptype;
    EastValue *a = *pa;
    EastValue *b = *pb;
    for (;;) {
        if (a == b) return 0;
        if (!a || !b) return 1;

        switch (type->kind) {
        case EAST_TYPE_ARRAY:
        case EAST_TYPE_SET:
        case EAST_TYPE_DICT:
        case EAST_TYPE_VECTOR:
        case EAST_TYPE_MATRIX: {
            /* Both frozen: deep value equality. Any mutable operand keeps
             * identity semantics (the a == b fast path above). */
            if (!east_value_frozen(a) || !east_value_frozen(b)) return 1;
            return !equal_for(type, a, b, &w->failed);
        }
        case EAST_TYPE_REF:
            /* A Ref is the explicit identity cell — frozen or not, its
             * meaningful relation is identity. */
            return 1;
        case EAST_TYPE_NULL:
            return 0;
        case EAST_TYPE_BOOLEAN:
            return a->data.boolean != b->data.boolean;
        case EAST_TYPE_INTEGER:
            return a->data.integer != b->data.integer;
        case EAST_TYPE_FLOAT:
            if (isnan(a->data.float64)) return !isnan(b->data.float64);
            return a->data.float64 != b->data.float64;
        case EAST_TYPE_STRING:
            return a->data.string.len != b->data.string.len ||
                   memcmp(a->data.string.data, b->data.string.data, a->data.string.len) != 0;
        case EAST_TYPE_DATETIME:
            return a->data.datetime != b->data.datetime;
        case EAST_TYPE_BLOB:
            return a->data.blob.len != b->data.blob.len ||
                   (a->data.blob.len != 0 &&
                    memcmp(a->data.blob.data, b->data.blob.data, a->data.blob.len) != 0);
        case EAST_TYPE_STRUCT:
            *ptype = type;
            *pa = a;
            *pb = b;
            return EAST_PAIR_HOLDS;
        case EAST_TYPE_VARIANT: {
            const char *an = east_variant_case_name(a);
            if (strcmp(an, east_variant_case_name(b)) != 0) return 1;
            type = variant_case_type(type, an);
            if (!type) return 1;
            a = a->data.variant.value;
            b = b->data.variant.value;
            continue;
        }
        case EAST_TYPE_RECURSIVE:
            type = type->data.recursive.node;
            continue;
        default:
            return 1; /* a function, or Never */
        }
    }
}

static int is_nested(EastPairWalk *w, EastType *type, EastValue *a, EastValue *b, unsigned nesting)
{
    return east_pair_order(w, type, a, b, nesting, is_enter, typed_step, is_nested);
}

static bool is_for(EastType *type, EastValue *a, EastValue *b, bool *failed)
{
    return compared(is_nested, type, a, b, failed) == 0;
}

/* ------------------------------------------------------------------ */
/*  compare_for — total ordering                                       */
/*  Function: 0. Float: NaN>all, -0<+0.                               */
/* ------------------------------------------------------------------ */

/* As an EastPairEnter: the order of two values. */
EAST_PAIR_INLINE int compare_enter(EastPairWalk *w, EastType **ptype, EastValue **pa,
                                   EastValue **pb)
{
    EastType *type = *ptype;
    EastValue *a = *pa;
    EastValue *b = *pb;
    for (;;) {
        if (a == b) return 0;
        if (!a) return -1;
        if (!b) return 1;

        switch (type->kind) {
        case EAST_TYPE_NEVER:
        case EAST_TYPE_NULL:
            return 0;
        case EAST_TYPE_BOOLEAN:
            return a->data.boolean == b->data.boolean ? 0 : (a->data.boolean ? 1 : -1);
        case EAST_TYPE_INTEGER:
            return a->data.integer < b->data.integer ? -1
                                                     : (a->data.integer > b->data.integer ? 1 : 0);
        case EAST_TYPE_FLOAT:
            return east_float_order(a->data.float64, b->data.float64);
        case EAST_TYPE_STRING: {
            size_t la = a->data.string.len, lb = b->data.string.len;
            size_t mn = la < lb ? la : lb;
            int c = mn > 0 ? memcmp(a->data.string.data, b->data.string.data, mn) : 0;
            if (c != 0) return c < 0 ? -1 : 1;
            return size_order(la, lb);
        }
        case EAST_TYPE_DATETIME:
            return a->data.datetime < b->data.datetime
                       ? -1
                       : (a->data.datetime > b->data.datetime ? 1 : 0);
        case EAST_TYPE_BLOB: {
            size_t la = a->data.blob.len, lb = b->data.blob.len;
            size_t mn = la < lb ? la : lb;
            int c = mn > 0 ? memcmp(a->data.blob.data, b->data.blob.data, mn) : 0;
            if (c != 0) return c < 0 ? -1 : 1;
            return size_order(la, lb);
        }
        case EAST_TYPE_FUNCTION:
        case EAST_TYPE_ASYNC_FUNCTION:
            return 0;

        case EAST_TYPE_VECTOR: {
            size_t la = a->data.vector.len, lb = b->data.vector.len;
            int c = east_elements_order(a->data.vector.data, b->data.vector.data, la < lb ? la : lb,
                                        type->data.element->kind);
            return c != 0 ? c : size_order(la, lb);
        }
        case EAST_TYPE_MATRIX: {
            int c = size_order(a->data.matrix.rows, b->data.matrix.rows);
            if (c == 0) c = size_order(a->data.matrix.cols, b->data.matrix.cols);
            if (c != 0) return c;
            return east_elements_order(a->data.matrix.data, b->data.matrix.data,
                                       a->data.matrix.rows * a->data.matrix.cols,
                                       type->data.element->kind);
        }

        case EAST_TYPE_REF:
        case EAST_TYPE_ARRAY:
        case EAST_TYPE_DICT:
            if (east_pair_met(w, a, b)) return 0;
            break;
        case EAST_TYPE_SET:
        case EAST_TYPE_STRUCT:
            break;

        case EAST_TYPE_VARIANT: {
            /* Compare by case name (values may have narrower types) */
            const char *an = east_variant_case_name(a);
            int nc = strcmp(an, east_variant_case_name(b));
            if (nc != 0) return nc < 0 ? -1 : 1;
            type = variant_case_type(type, an);
            if (!type) return 0;
            a = a->data.variant.value;
            b = b->data.variant.value;
            continue;
        }

        case EAST_TYPE_RECURSIVE:
            type = type->data.recursive.node;
            continue;

        default:
            return 0;
        }

        *ptype = type;
        *pa = a;
        *pb = b;
        return EAST_PAIR_HOLDS;
    }
}

static int compare_nested(EastPairWalk *w, EastType *type, EastValue *a, EastValue *b,
                          unsigned nesting)
{
    return east_pair_order(w, type, a, b, nesting, compare_enter, typed_step, compare_nested);
}

static int compare_for(EastType *type, EastValue *a, EastValue *b, bool *failed)
{
    return compared(compare_nested, type, a, b, failed);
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
 * a walk holds the pairs it has met (pair_walk.h): the first in place, the rest
 * in an open-addressed table. And the stack a distance may use: it is a sum of
 * what the parts come to, taken level by level, so it recurses, and stops where
 * an East call would be refused (stack_guard.h). */
typedef struct {
    DistancePair inline_pairs[DISTANCE_INLINE];
    size_t inline_len;
    DistancePair *table; /* the pairs past them; a NULL `a` is an empty slot */
    size_t table_len;
    size_t table_cap; /* its slots: a power of two, or 0 */
    EastStackRoom stack;
    const char *failed; /* why there is no distance, once there is none */
} DistanceSeen;

static void seen_init(DistanceSeen *s)
{
    s->inline_len = 0;
    s->table = NULL;
    s->table_len = 0;
    s->table_cap = 0;
    s->stack = (EastStackRoom){0};
    s->failed = NULL;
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
        for (size_t i = east_pair_hash(a, b) & mask; s->table[i].a; i = (i + 1) & mask)
            if (s->table[i].a == a && s->table[i].b == b) return &s->table[i];
    }
    return NULL;
}

/* Puts an entry the table does not hold into it; the table has an empty slot. */
static void seen_table_put(DistancePair *table, size_t cap, DistancePair pair)
{
    size_t mask = cap - 1;
    size_t i = east_pair_hash(pair.a, pair.b) & mask;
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

#define OUT_OF_MEMORY "out of memory comparing two values"

/* The order of two keys, 0 once there is no distance to give. */
static int distance_order(EastType *key, EastValue *a, EastValue *b, DistanceSeen *seen)
{
    if (seen->failed) return 0;
    bool failed = false;
    int order = compare_for(key, a, b, &failed);
    if (failed) seen->failed = OUT_OF_MEMORY;
    return failed ? 0 : order;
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
 * value but itself. Once there is no distance to give (`seen->failed`), 0. */
static double distance_impl(EastType *type, EastValue *a, EastValue *b, EastDistanceMeasure m,
                            size_t budget, DistanceSeen *seen)
{
    if (a == b) return 0.0;
    if (!a || !b) return distance_apart(m);
    if (seen->failed) return 0.0;
    if (!east_stack_room_left(&seen->stack)) {
        seen->failed = "the values are nested too deeply to take a distance between";
        return 0.0;
    }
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
            int order = distance_order(key, east_set_at(a, i), east_set_at(b, j), seen);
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
            int order = distance_order(key, east_dict_key_at(a, i), east_dict_key_at(b, j), seen);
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
    DistanceSeen seen;
    seen_init(&seen);
    /* The lesser of the two first, so that the distance from a to b and the
     * one from b to a are one computation */
    int order = distance_order(type, a, b, &seen);
    double distance = order < 0   ? distance_impl(type, a, b, measure, DISTANCE_ALIGN_BUDGET, &seen)
                      : order > 0 ? distance_impl(type, b, a, measure, DISTANCE_ALIGN_BUDGET, &seen)
                                  : 0.0;
    seen_free(&seen);
    if (seen.failed) {
        east_builtin_error(seen.failed);
        return (double)NAN;
    }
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

/* A comparison's answer, or the error when memory ran out before it had one. */
static EastValue *answer(bool yes, bool failed)
{
    if (failed) {
        east_builtin_error(OUT_OF_MEMORY);
        return NULL;
    }
    return east_boolean(yes);
}

/* The order of a builtin's two arguments. Type-unaware when the type is NULL
 * (shouldn't happen, but safe). */
static int args_order(EastType *type, EastValue **args, bool *failed)
{
    return type ? compare_for(type, args[0], args[1], failed)
                : east_value_compare(args[0], args[1]);
}

static bool args_equal(EastType *type, EastValue **args, bool *failed)
{
    return type ? equal_for(type, args[0], args[1], failed) : east_value_equal(args[0], args[1]);
}

static EastValue *builtin_is(EastValue **args, size_t n)
{
    (void)n;
    bool failed = false;
    bool is = s_is_type ? is_for(s_is_type, args[0], args[1], &failed) : args[0] == args[1];
    return answer(is, failed);
}
static EastValue *builtin_equal(EastValue **args, size_t n)
{
    (void)n;
    bool failed = false;
    bool equal = args_equal(s_eq_type, args, &failed);
    return answer(equal, failed);
}
static EastValue *builtin_not_equal(EastValue **args, size_t n)
{
    (void)n;
    bool failed = false;
    bool equal = args_equal(s_neq_type, args, &failed);
    return answer(!equal, failed);
}
static EastValue *builtin_less(EastValue **args, size_t n)
{
    (void)n;
    bool failed = false;
    int order = args_order(s_lt_type, args, &failed);
    return answer(order < 0, failed);
}
static EastValue *builtin_less_equal(EastValue **args, size_t n)
{
    (void)n;
    bool failed = false;
    int order = args_order(s_le_type, args, &failed);
    return answer(order <= 0, failed);
}
static EastValue *builtin_greater(EastValue **args, size_t n)
{
    (void)n;
    bool failed = false;
    int order = args_order(s_gt_type, args, &failed);
    return answer(order > 0, failed);
}
static EastValue *builtin_greater_equal(EastValue **args, size_t n)
{
    (void)n;
    bool failed = false;
    int order = args_order(s_ge_type, args, &failed);
    return answer(order >= 0, failed);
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
    double distance = east_value_distance_for(s_distance_type, args[0], args[1], measure);
    return isnan(distance) ? NULL : east_float(distance); /* its error is posted */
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
