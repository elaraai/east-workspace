/*
 * Two values compared side by side, as deep as they nest.
 *
 * Equality, order and `is` compare two values by what they hold, and what
 * those hold, all the way down. A program builds a value a level at a time —
 * a list of a million nodes — so nothing bounds how deep one nests, and a
 * comparison that called itself once a level ran off the C stack (#2106).
 * This one calls itself for the first EAST_PAIR_NEST_MAX levels, which is all
 * there is to most values and the fastest way through them, and past those
 * keeps the containers it is inside as frames on the heap.
 *
 * A comparison is two functions. `enter` compares two values as far as it can
 * without looking at what they hold: it gives their order, 0 for two alike, or
 * EAST_PAIR_HOLDS when that depends on what they hold, with *type, *a and *b
 * the containers to look in — those of a variant's payload, say, which is no
 * level of its own. `step` then gives the containers' pairs one at a time, and
 * at the end what is left to tell them apart: which is the longer. So each
 * rule is written once, for both ways through:
 *
 *     static int order_nested(EastPairWalk *w, EastType *type, EastValue *a,
 *                             EastValue *b, unsigned nesting)
 *     {
 *         return east_pair_order(w, type, a, b, nesting, enter, step, order_nested);
 *     }
 *
 * where all three are known, and `enter` and `step`, marked EAST_PAIR_INLINE,
 * become part of it.
 *
 * Private to east-c.
 */
#ifndef EAST_PAIR_WALK_H
#define EAST_PAIR_WALK_H

#include "east/types.h"
#include "east/values.h"

#include <math.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

/* The answer that is no order: it depends on what the two hold. */
#define EAST_PAIR_HOLDS 2

/* The levels a comparison calls itself for before it walks. */
#define EAST_PAIR_NEST_MAX 64

/* The pairs met that a comparison holds in place. */
#define EAST_PAIR_INLINE_MET 16

#if defined(__GNUC__) || defined(__clang__)
#define EAST_PAIR_INLINE static inline __attribute__((always_inline))
#elif defined(_MSC_VER)
#define EAST_PAIR_INLINE static __forceinline
#else
#define EAST_PAIR_INLINE static inline
#endif

/* Two containers a comparison is inside, the type they are compared as (NULL
 * when they are compared by their kinds), and the next pair it takes from
 * them. */
typedef struct {
    EastType *type;
    EastValue *a;
    EastValue *b;
    size_t next;
} EastPairFrame;

typedef struct {
    EastValue *a;
    EastValue *b;
} EastPair;

/* The pairs of containers a comparison has met. The first are held in place and
 * scanned, so a small value's comparison allocates nothing; the pairs past
 * them go in an open-addressed table, so its work stays linear in the
 * containers it compares, as TypeScript's Map keeps it. (A list scanned whole
 * for each pair made two arrays of 100,000 records some 5e9 pointer checks.) */
typedef struct {
    EastPair in_place[EAST_PAIR_INLINE_MET];
    size_t in_place_len;
    EastPair *table;  /* NULL until it is needed; a NULL `a` is an empty slot */
    size_t table_len; /* the pairs it holds, once there is one */
    size_t table_cap; /* its slots: a power of two */
} EastPairsMet;

typedef struct {
    EastPairFrame *frames; /* NULL until the comparison nests past EAST_PAIR_NEST_MAX */
    size_t len;            /* the frames in use, once there are any */
    size_t cap;
    EastPairsMet met;
    /* Memory for a frame could not be had: the comparison ended without
     * looking at all the two hold, its answer an order of addresses. */
    bool failed;
} EastPairWalk;

/* Sets only what is read before there are frames and a table: most
 * comparisons are of two numbers, and this is most of their cost. */
static inline void east_pair_walk_init(EastPairWalk *w)
{
    w->frames = NULL;
    w->met.in_place_len = 0;
    w->met.table = NULL;
    w->failed = false;
}

/* Frees what a comparison came to hold. */
static inline void east_pair_walk_free(EastPairWalk *w)
{
    if (w->frames) free(w->frames);
    if (w->met.table) free(w->met.table);
}

/* The first frames, none in use, or room for one more past the last; false
 * when memory cannot be had. */
bool east_pair_walk_grow(EastPairWalk *w);

/* Whether the comparison nests past EAST_PAIR_NEST_MAX, or has. */
static inline bool east_pair_walk_deep(const EastPairWalk *w)
{
    return w->frames != NULL;
}

/* A pair's place in a table of them. */
size_t east_pair_hash(const EastValue *a, const EastValue *b);

/* Whether a comparison has met this pair of containers before — inside itself, or
 * beside: either way there is nothing more to compare them by. One it has not
 * is met from here on, unless memory to keep it cannot be had: it is then
 * compared again wherever it comes, as values that hold no cycle need. */
bool east_pair_met(EastPairWalk *w, EastValue *a, EastValue *b);

/* east_value_unchanged (values.h), one of several that share the pairs met. */
bool east_value_unchanged_within(EastPairWalk *w, EastValue *a, EastValue *b);

typedef int (*EastPairEnter)(EastPairWalk *w, EastType **type, EastValue **a, EastValue **b);
typedef int (*EastPairStep)(EastPairFrame *f, EastType **type, EastValue **a, EastValue **b);
typedef int (*EastPairNested)(EastPairWalk *w, EastType *type, EastValue *a, EastValue *b,
                              unsigned nesting);

/* The order of two containers `enter` left at EAST_PAIR_HOLDS: that of the
 * first pair in them that differs, or what `step` says at their ends. On the
 * heap, however deep they nest. */
EAST_PAIR_INLINE int east_pair_walk(EastPairWalk *w, EastType *type, EastValue *a, EastValue *b,
                                    EastPairEnter enter, EastPairStep step)
{
    for (;;) {
        if ((!w->frames || w->len == w->cap) && !east_pair_walk_grow(w)) {
            w->failed = true;
            return a < b ? -1 : 1;
        }
        w->frames[w->len++] = (EastPairFrame){type, a, b, 0};
        int order;
        do {
            order = step(&w->frames[w->len - 1], &type, &a, &b);
            if (order == EAST_PAIR_HOLDS) {
                order = enter(w, &type, &a, &b);
                if (order == EAST_PAIR_HOLDS) break; /* into this pair */
            } else {
                w->len--; /* out of these two */
            }
            if (order != 0) return order;
        } while (w->len > 0);
        if (order != EAST_PAIR_HOLDS) return 0;
    }
}

/* The same, `nesting` levels in, by calling `nested` for each pair: it is the
 * comparison itself, and hands over to the walk past EAST_PAIR_NEST_MAX. */
EAST_PAIR_INLINE int east_pair_within(EastPairWalk *w, EastType *type, EastValue *a, EastValue *b,
                                      unsigned nesting, EastPairStep step, EastPairNested nested)
{
    EastPairFrame in = {type, a, b, 0};
    for (;;) {
        int order = step(&in, &type, &a, &b);
        if (order != EAST_PAIR_HOLDS) return order;
        order = nested(w, type, a, b, nesting + 1);
        if (order != 0) return order;
    }
}

/* The body of a comparison (see the top of this file): the order of two
 * values, `nesting` levels in. */
EAST_PAIR_INLINE int east_pair_order(EastPairWalk *w, EastType *type, EastValue *a, EastValue *b,
                                     unsigned nesting, EastPairEnter enter, EastPairStep step,
                                     EastPairNested nested)
{
    int order = enter(w, &type, &a, &b);
    if (order != EAST_PAIR_HOLDS) return order;
    if (nesting >= EAST_PAIR_NEST_MAX) return east_pair_walk(w, type, a, b, enter, step);
    return east_pair_within(w, type, a, b, nesting, step, nested);
}

/* The order of two Floats: East's, which is total. NaN is the greatest, and
 * every NaN the same one; -0 is before 0. */
static inline int east_float_order(double a, double b)
{
    if (a < b) return -1;
    if (a > b) return 1;
    if (a == b) return a == 0.0 ? (signbit(b) != 0) - (signbit(a) != 0) : 0;
    return (isnan(a) != 0) - (isnan(b) != 0);
}

/* The order of two buffers of `n` elements of a Vector or a Matrix: that of
 * the first that differs, as its kind is ordered. A Boolean byte that is not 0
 * is true, whichever it is. */
int east_elements_order(const void *a, const void *b, size_t n, EastTypeKind kind);

#endif /* EAST_PAIR_WALK_H */
