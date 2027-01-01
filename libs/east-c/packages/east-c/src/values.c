#include "east/values.h"
#include "east/value_slab.h"
#include "east/arena.h"
#include "east/checked.h"
#include "east/compiler.h"
#include "east/gc.h"
#include "east/types.h"
#include "east/serialization.h" /* Beast2Pages API for EAST_VAL_PAGED */
#include "east/compat.h"        /* __atomic_* on MSVC */
#include "cold_path.h"
#include "ir_same.h"
#include "pair_walk.h"

#include "btree.h" /* tidwall/btree.c — Set's ordered store */

#include <float.h>
#include <inttypes.h>
#include <limits.h>
#include <locale.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------ */
/*  Global null singleton                                              */
/* ------------------------------------------------------------------ */

EastValue east_null_value = {.kind = EAST_VAL_NULL, .ref_count = -1};

/* The string arm is sized to fill the union's widest arm exactly. If a future
 * arm widens, the inline buffer must shrink to match or every value grows. */
_Static_assert(sizeof(((EastValue *)0)->data.string) <= sizeof(((EastValue *)0)->data.dict),
               "string inline buffer must not widen the value union");
_Static_assert(sizeof(((EastValue *)0)->data.paged) <= sizeof(((EastValue *)0)->data.dict),
               "paged arm must not widen the value union");
/* A freed slot holds the slab's free-list link in its own memory, so no size
 * class may be narrower than a pointer. */
_Static_assert(EAST_VALUE_ARM_SIZE(datetime) >= sizeof(void *),
               "smallest value size class must hold the slab free-list link");

/* ------------------------------------------------------------------ */
/*  Internal helpers                                                    */
/* ------------------------------------------------------------------ */

static EastValue *alloc_value(EastValueKind kind)
{
    EastValue *v = east_value_slab_alloc(east_value_alloc_size(kind));
    if (!v) return NULL;
    v->kind = kind;
    v->ref_count = 1;
    /* The GC header only exists on tracked kinds — the slot of anything else
     * stops at its union arm. */
    if (east_value_kind_has_gc(kind)) {
        v->gc_tracked = false;
        v->gc_gen = 0;
        v->gc_next = NULL;
        v->gc_prev = NULL;
        east_gc_track(v);
    }
    return v;
}

/* Discard a value whose construction failed partway. alloc_value has already
 * put a container kind in the GC young list, so returning the slot without
 * untracking would leave a dangling list entry. */
static void abort_value(EastValue *v)
{
    if (east_value_is_tracked(v)) east_gc_untrack(v);
    east_value_slab_free(v, east_value_alloc_size(v->kind));
}

/* Whether the host's LC_NUMERIC decimal point is anything but '.'. */
static bool locale_point_differs(const char **point_out)
{
    const char *dp = localeconv()->decimal_point;
    if (point_out) *point_out = dp;
    return !(dp[0] == '.' && dp[1] == '\0');
}

double east_strtod_c(const char *text, char **end_out)
{
    const char *dp;
    const char *dot = strchr(text, '.');
    if (!dot || !locale_point_differs(&dp)) return strtod(text, end_out);

    /* The host's point differs: convert a copy spelled the host's way, and map
     * the end pointer back onto the caller's text. */
    size_t head = (size_t)(dot - text);
    size_t dplen = strlen(dp);
    size_t tail = strlen(dot + 1);
    char stackbuf[128];
    size_t need = head + dplen + tail + 1;
    char *buf = need <= sizeof stackbuf ? stackbuf : malloc(need);
    if (!buf) return strtod(text, end_out);
    memcpy(buf, text, head);
    memcpy(buf + head, dp, dplen);
    memcpy(buf + head + dplen, dot + 1, tail + 1);
    char *end = NULL;
    double v = strtod(buf, &end);
    if (end_out) {
        size_t consumed = (size_t)(end - buf);
        if (consumed > head) consumed = consumed >= head + dplen ? consumed - (dplen - 1) : head;
        *end_out = (char *)text + consumed;
    }
    if (buf != stackbuf) free(buf);
    return v;
}

/* printf writes the host's decimal point; every reader of the buffer expects
 * '.', so it is rewritten in place. A multi-byte point only ever shortens it. */
static void fmt_normalize_point(char *buf)
{
    const char *dp;
    if (!locale_point_differs(&dp)) return;
    char *at = strstr(buf, dp);
    if (!at) return;
    size_t dplen = strlen(dp);
    at[0] = '.';
    memmove(at + 1, at + dplen, strlen(at + dplen) + 1);
}

/* The longest text fmt_double_text writes, with its terminator: a sign, "0.",
 * five zeros and 21 digits is 29 characters, and nothing else is longer. */
#define FMT_DOUBLE_TEXT_MAX 40

/*
 * Format a double identically to ECMAScript Number::toString(x).
 * Implements the algorithm from ECMA-262 section 6.1.6.1.20 exactly:
 *   1. NaN → "NaN"
 *   2. +0 or -0 → "0"
 *   3. Negative → "-" + ToString(-x)
 *   4. Infinity → "Infinity"
 *   5. Find minimal k significant digits, then format per spec rules.
 * Writes into `out`, which holds FMT_DOUBLE_TEXT_MAX bytes, and returns the
 * length written.
 */
static int fmt_double_text(char *out, double val)
{
    const size_t out_size = FMT_DOUBLE_TEXT_MAX;
    if (isnan(val)) return snprintf(out, out_size, "NaN");
    if (val == 0.0) return snprintf(out, out_size, "0"); /* both +0 and -0 */
    if (isinf(val)) return snprintf(out, out_size, val > 0 ? "Infinity" : "-Infinity");

    int pos = 0;
    if (val < 0) {
        out[pos++] = '-';
        val = -val;
    }

    /* Find shortest %e representation that round-trips. When DBL_DIG digits
     * are enough for a normal double they are its shortest ones, and zeros,
     * which are stripped below: so the search starts there. A subnormal has
     * fewer digits than that to tell it by, and is searched from one. */
    char ebuf[32];
    int prec = val < DBL_MIN ? 0 : DBL_DIG - 1;
    for (; prec <= 20; prec++) {
        snprintf(ebuf, sizeof(ebuf), "%.*e", prec, val);
        fmt_normalize_point(ebuf);
        if (east_strtod_c(ebuf, NULL) == val) break;
    }

    /* Parse significant digits and exponent from %e output (e.g. "3.14e+02") */
    char digits[24];
    int k = 0;
    char *p = ebuf;
    digits[k++] = *p++;
    if (*p == '.') {
        p++;
        while (*p && *p != 'e' && *p != 'E')
            digits[k++] = *p++;
    }
    digits[k] = '\0';

    /* Strip trailing zeros from digit string */
    while (k > 1 && digits[k - 1] == '0')
        k--;
    digits[k] = '\0';

    int exp_val = 0;
    if (*p == 'e' || *p == 'E') {
        p++;
        exp_val = atoi(p);
    }
    int n = exp_val + 1; /* ECMAScript "n" */

    /* ECMAScript formatting rules (steps 6-10 of 9.8.1) */
    if (k <= n && n <= 21) {
        /* digits followed by (n-k) zeros */
        for (int i = 0; i < k; i++)
            out[pos++] = digits[i];
        for (int i = 0; i < n - k; i++)
            out[pos++] = '0';
        out[pos] = '\0';
    } else if (0 < n && n <= 21) {
        /* first n digits, '.', remaining digits */
        for (int i = 0; i < n; i++)
            out[pos++] = digits[i];
        out[pos++] = '.';
        for (int i = n; i < k; i++)
            out[pos++] = digits[i];
        out[pos] = '\0';
    } else if (-6 < n && n <= 0) {
        /* "0.", (-n) zeros, then digits */
        out[pos++] = '0';
        out[pos++] = '.';
        for (int i = 0; i < -n; i++)
            out[pos++] = '0';
        for (int i = 0; i < k; i++)
            out[pos++] = digits[i];
        out[pos] = '\0';
    } else {
        /* Scientific notation */
        int e = n - 1;
        out[pos++] = digits[0];
        if (k > 1) {
            out[pos++] = '.';
            for (int i = 1; i < k; i++)
                out[pos++] = digits[i];
        }
        pos += snprintf(out + pos, out_size - (size_t)pos, "e%c%d", e >= 0 ? '+' : '-',
                        e >= 0 ? e : -e);
    }
    return pos;
}

int east_fmt_double(char *out, size_t out_size, double val)
{
    /* Formatted whole into a buffer the longest text fits, then copied out
     * cut to fit, so a short `out` is never written past. */
    char text[FMT_DOUBLE_TEXT_MAX];
    int len = fmt_double_text(text, val);
    if (out && out_size > 0) {
        size_t n = (size_t)len < out_size ? (size_t)len : out_size - 1;
        memcpy(out, text, n);
        out[n] = '\0';
    }
    return len;
}

/* Return the byte size of a single element for vector/matrix storage. */
static size_t elem_size_for_type(EastType *elem_type)
{
    if (!elem_type) return sizeof(double);
    switch (elem_type->kind) {
    case EAST_TYPE_FLOAT:
        return sizeof(double);
    case EAST_TYPE_INTEGER:
        return sizeof(int64_t);
    case EAST_TYPE_BOOLEAN:
        return sizeof(bool);
    default:
        return sizeof(double);
    }
}

/* ------------------------------------------------------------------ */
/*  Constructors: primitives                                           */
/* ------------------------------------------------------------------ */

EastValue *east_null(void)
{
    return &east_null_value;
}

EastValue *east_boolean(bool val)
{
    EastValue *v = alloc_value(EAST_VAL_BOOLEAN);
    if (!v) return NULL;
    v->data.boolean = val;
    return v;
}

EastValue *east_integer(int64_t val)
{
    EastValue *v = alloc_value(EAST_VAL_INTEGER);
    if (!v) return NULL;
    v->data.integer = val;
    return v;
}

EastValue *east_float(double val)
{
    EastValue *v = alloc_value(EAST_VAL_FLOAT);
    if (!v) return NULL;
    v->data.float64 = val;
    return v;
}

EastValue *east_string(const char *str)
{
    if (!str) str = "";
    return east_string_len(str, strlen(str));
}

EastValue *east_string_len(const char *str, size_t len)
{
    EastValue *v = alloc_value(EAST_VAL_STRING);
    if (!v) return NULL;
    v->data.string.len = len;
    if (len <= EAST_STRING_INLINE_CAP) {
        /* Short strings live in the node itself — no second allocation, and
         * none of the readers can tell, since `data` still points at the
         * bytes. string_is_inline() is what keeps release from freeing it. */
        v->data.string.data = v->data.string.inline_data;
    } else {
        /* The bytes and their terminator: a length no size holds one more
         * than is refused, not wrapped to an allocation of nothing. */
        size_t bytes;
        v->data.string.data = east_size_add(len, 1, &bytes) ? east_alloc(bytes) : NULL;
        if (!v->data.string.data) {
            abort_value(v);
            return NULL;
        }
    }
    if (str && len > 0) {
        memcpy(v->data.string.data, str, len);
    }
    v->data.string.data[len] = '\0';
    return v;
}

/* Whether a string value's bytes sit in the node rather than a separate
 * allocation — the one thing the release paths must ask before freeing. */
static inline bool string_is_inline(const EastValue *v)
{
    return v->data.string.data == v->data.string.inline_data;
}

EastValue *east_datetime(int64_t millis)
{
    EastValue *v = alloc_value(EAST_VAL_DATETIME);
    if (!v) return NULL;
    v->data.datetime = millis;
    return v;
}

EastValue *east_blob(const uint8_t *data, size_t len)
{
    EastValue *v = alloc_value(EAST_VAL_BLOB);
    if (!v) return NULL;
    v->data.blob.len = len;
    if (len > 0 && data) {
        v->data.blob.data = east_alloc(len);
        if (!v->data.blob.data) {
            abort_value(v);
            return NULL;
        }
        memcpy(v->data.blob.data, data, len);
    } else {
        v->data.blob.data = NULL;
    }
    return v;
}

/* ------------------------------------------------------------------ */
/*  Constructors: collections                                          */
/* ------------------------------------------------------------------ */

EastValue *east_array_new(EastType *elem_type)
{
    EastValue *v = alloc_value(EAST_VAL_ARRAY);
    if (!v) return NULL;
    v->data.array.len = 0;
    v->data.array.cap = 4;
    v->data.array.items = east_alloc(4 * sizeof(EastValue *));
    if (!v->data.array.items) {
        abort_value(v);
        return NULL;
    }
    v->data.array.elem_type = elem_type;
    if (elem_type) east_type_retain(elem_type);
    v->data.array.frozen = false;
    v->data.array.head = 0;
    return v;
}

EastValue *east_array_new_with_capacity(EastType *elem_type, size_t capacity)
{
    /* Reject capacities whose byte size would overflow: cap would keep the
     * huge value while the buffer wrapped to a tiny allocation, and pushes
     * would then write past it. */
    size_t bytes;
    if (!east_size_mul(capacity, sizeof(EastValue *), &bytes)) return NULL;
    EastValue *v = alloc_value(EAST_VAL_ARRAY);
    if (!v) return NULL;
    v->data.array.len = 0;
    v->data.array.cap = capacity;
    if (capacity > 0) {
        v->data.array.items = east_alloc(bytes);
        if (!v->data.array.items) {
            abort_value(v);
            return NULL;
        }
    } else {
        v->data.array.items = NULL;
    }
    v->data.array.elem_type = elem_type;
    if (elem_type) east_type_retain(elem_type);
    v->data.array.frozen = false;
    v->data.array.head = 0;
    return v;
}

/* Where an array's buffer starts: `head` slots before its first element. */
static inline EastValue **array_buffer(const EastValue *arr)
{
    size_t head = arr->data.array.head;
    return head > 0 ? arr->data.array.items - head : arr->data.array.items;
}

/* Moves an array's elements to the start of its buffer, so the slots before
 * them are room after them. */
static void array_slide_back(EastValue *arr)
{
    EastValue **buffer = array_buffer(arr);
    memmove(buffer, arr->data.array.items, arr->data.array.len * sizeof(EastValue *));
    arr->data.array.items = buffer;
    arr->data.array.cap += arr->data.array.head;
    arr->data.array.head = 0;
}

bool east_array_reserve(EastValue *arr, size_t need)
{
    size_t head = arr->data.array.head;
    if (need <= arr->data.array.cap) return true;
    /* A queue, pushed at one end and popped at the other: as many slots were
     * emptied as the elements that move into them, so the move is paid for. */
    if (head >= arr->data.array.len && need - arr->data.array.cap <= head) {
        array_slide_back(arr);
        return true;
    }
    size_t slots = head + arr->data.array.cap; /* held already, so it fits */
    size_t want;
    if (!east_size_add(head, need, &want)) {
        east_memory_refuse();
        return false;
    }
    void *buffer = array_buffer(arr);
    if (!east_grow(&buffer, &slots, want, sizeof(EastValue *))) return false;
    arr->data.array.items = (EastValue **)buffer + head;
    arr->data.array.cap = slots - head;
    return true;
}

EastValue *east_array_pop_first(EastValue *arr)
{
    if (!arr || arr->kind != EAST_VAL_ARRAY || arr->data.array.len == 0) return NULL;
    /* `head` counts to UINT32_MAX and no further. */
    if (arr->data.array.head == UINT32_MAX) array_slide_back(arr);
    EastValue *first = arr->data.array.items[0];
    arr->data.array.items++;
    arr->data.array.head++;
    arr->data.array.cap--;
    arr->data.array.len--;
    if (arr->data.array.len == 0) array_slide_back(arr); /* nothing to move */
    return first;
}

bool east_array_open_front(EastValue *arr, size_t count)
{
    size_t len = arr->data.array.len;
    if (count > arr->data.array.head) {
        /* A new buffer, with room before the elements for half as many again
         * as there are: so what is added one at a time moves them only as
         * often as growing at the end does. The room after them stays. */
        size_t room = len / 2 + 4 < UINT32_MAX ? len / 2 + 4 : UINT32_MAX;
        size_t slots;
        size_t bytes;
        if (!east_size_add(room, count, &slots) ||
            !east_size_add(slots, arr->data.array.cap, &slots) ||
            !east_size_mul(slots, sizeof(EastValue *), &bytes)) {
            east_memory_refuse();
            return false;
        }
        EastValue **buffer = east_alloc(bytes);
        if (!buffer) return false;
        if (len > 0)
            memcpy(buffer + room + count, arr->data.array.items, len * sizeof(EastValue *));
        east_free(array_buffer(arr));
        arr->data.array.items = buffer + room;
        arr->data.array.head = (uint32_t)room;
    } else {
        arr->data.array.items -= count;
        arr->data.array.head -= (uint32_t)count;
    }
    arr->data.array.cap += count;
    arr->data.array.len = len + count;
    for (size_t i = 0; i < count; i++)
        arr->data.array.items[i] = NULL;
    return true;
}

void east_array_free_items(EastValue *arr)
{
    east_free(array_buffer(arr));
    arr->data.array.items = NULL;
    arr->data.array.len = 0;
    arr->data.array.cap = 0;
    arr->data.array.head = 0;
}

void east_array_push(EastValue *arr, EastValue *val)
{
    if (!arr || arr->kind != EAST_VAL_ARRAY) return;
    if (arr->data.array.len >= arr->data.array.cap && arr->data.array.head > 0) {
        if (!east_array_reserve(arr, arr->data.array.len + 1)) return;
    } else if (arr->data.array.len >= arr->data.array.cap) {
        /* Four at first, doubling after; out of memory, or a size that cannot
         * be represented, the push is lost, the array stands as it was and
         * the refusal is noted (arena.h).
         * Grown here rather than through east_grow: every array a decode or a
         * builtin fills grows by this path, a few times each, and the call
         * through pointers to the capacity costs more than the growth's own
         * arithmetic. The byte size is still checked (east_size_mul). */
        size_t old_cap = arr->data.array.cap;
        size_t new_cap = old_cap > 0 ? old_cap * 2 : 4;
        size_t bytes;
        if (new_cap <= old_cap || !east_size_mul(new_cap, sizeof(EastValue *), &bytes)) {
            east_memory_refuse();
            return;
        }
        EastValue **items =
            east_realloc(arr->data.array.items, old_cap * sizeof(EastValue *), bytes);
        if (!items) return;
        arr->data.array.items = items;
        arr->data.array.cap = new_cap;
    }
    if (val) east_value_retain(val);
    arr->data.array.items[arr->data.array.len++] = val;
}

/* Whether a paged value still answers from its pager: once hydrated, every
 * operation delegates to the eager child so mutations stay coherent. */
static inline bool paged_live(const EastValue *v)
{
    return v->kind == EAST_VAL_PAGED && v->data.paged.hydrated == NULL;
}

EastValue *east_array_get(EastValue *arr, size_t index)
{
    if (!arr) return NULL;
    if (arr->kind == EAST_VAL_PAGED) {
        /* The borrowed-return contract cannot be served from the pager (a
         * decoded element has no owner after return) — delegate through the
         * hydrated collection. Lazy indexed reads go through the ArrayGet
         * builtins, which return owned values. */
        return east_array_get(east_paged_hydrated(arr), index);
    }
    if (arr->kind != EAST_VAL_ARRAY) return NULL;
    if (index >= arr->data.array.len) return NULL;
    return arr->data.array.items[index];
}

size_t east_array_len(EastValue *arr)
{
    if (!arr) return 0;
    if (arr->kind == EAST_VAL_PAGED) {
        if (paged_live(arr) &&
            east_beast2_pages_type(arr->data.paged.pages)->kind == EAST_TYPE_ARRAY)
            return east_beast2_pages_element_count(arr->data.paged.pages);
        return east_array_len(arr->data.paged.hydrated);
    }
    if (arr->kind != EAST_VAL_ARRAY) return 0;
    return arr->data.array.len;
}

/* ------------------------------------------------------------------ */
/*  Sorted set — its elements in `items`, in order, while it is small;   */
/*  past that a tidwall/btree.c B-tree of EastValue*, with `items` the   */
/*  flat mirror kept in sync for readers that index it.                  */
/* ------------------------------------------------------------------ */

/* The set/dict B-tree stores EastValue* items; a,b point at EastValue* slots. */
static int btree_cmp_value(const void *a, const void *b, void *udata)
{
    (void)udata;
    return east_value_compare(*(EastValue *const *)a, *(EastValue *const *)b);
}

/* Installed as the B-tree item_free: releases an element on teardown, delete,
 * and replace — the single hook serving both the refcount and GC death paths. */
static void btree_free_value(const void *item, void *udata)
{
    (void)udata;
    east_value_release(*(EastValue *const *)item);
}

/* east_realloc is 3-arg (ptr, old, new); btree.c's hook is 2-arg. btree.c never
 * actually calls realloc, but the constructor requires a non-NULL pointer. */
static void *btree_realloc2(void *ptr, size_t size)
{
    return east_realloc(ptr, 0, size);
}

static struct btree *value_btree_new(void)
{
    struct btree *t = btree_new_with_allocator(east_alloc, btree_realloc2, east_free,
                                               sizeof(EastValue *), 0, btree_cmp_value, NULL);
    if (t) btree_set_item_callbacks(t, NULL, btree_free_value);
    return t;
}

/* Room in `items` for `need` elements — exactly `need` for the first
 * allocation, doubling after that (east_grow); false when out of memory, with
 * `items` and `cap` as they were. */
static bool set_reserve(EastValue *set, size_t need)
{
    void *items = set->data.set.items;
    size_t cap = set->data.set.cap;
    if (!east_grow(&items, &cap, need, sizeof(EastValue *))) return false;
    set->data.set.items = items;
    set->data.set.cap = cap;
    return true;
}

/* Where `val` is in a small set's `items`: its index, with *found, or the index
 * it would be inserted at. An element past the last — each one a sorted decode
 * adds — takes one comparison. */
static size_t set_small_search(EastValue *set, EastValue *val, bool *found)
{
    EastValue **items = set->data.set.items;
    size_t lo = 0;
    size_t hi = set->data.set.len;
    *found = false;
    if (hi > 0 && east_value_compare(val, items[hi - 1]) > 0) return hi;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        int c = east_value_compare(val, items[mid]);
        if (c == 0) {
            *found = true;
            return mid;
        }
        if (c < 0)
            hi = mid;
        else
            lo = mid + 1;
    }
    return lo;
}

/* Moves a small set's elements into a tree: `items` hands it each reference,
 * in order, and stays behind as its cache, in sync. False when out of memory,
 * with the set still small and whole. */
static bool set_promote(EastValue *set)
{
    struct btree *tree = value_btree_new();
    if (!tree) return false;
    for (size_t i = 0; i < set->data.set.len; i++) {
        btree_load(tree, &set->data.set.items[i]);
        if (btree_oom(tree)) {
            /* The references are still `items`': free the tree without them. */
            btree_set_item_callbacks(tree, NULL, NULL);
            btree_free(tree);
            return false;
        }
    }
    set->data.set.tree = tree;
    set->data.set.dirty = false;
    return true;
}

/* Releases every element and frees the store, leaving the set empty and small.
 * The set is emptied before any element is released, so nothing a release does
 * can reach a half-freed store. */
static void set_empty(EastValue *set)
{
    struct btree *tree = set->data.set.tree;
    EastValue **items = set->data.set.items;
    size_t len = set->data.set.len;
    set->data.set.tree = NULL;
    set->data.set.items = NULL;
    set->data.set.len = 0;
    set->data.set.cap = 0;
    set->data.set.dirty = false;
    if (tree) {
        btree_free(tree); /* item_free releases every element; `items` only borrowed them */
    } else {
        for (size_t i = 0; i < len; i++)
            east_value_release(items[i]);
    }
    east_free(items);
}

/* Collect tree elements into the `items` cache, in canonical order. The cache
 * borrows the tree's elements (no retain), so the buffer is freed without
 * releasing and a stale entry past `len` is never read. */
static bool set_cache_collect(const void *item, void *udata)
{
    EastValue ***cursor = (EastValue ***)udata;
    **cursor = *(EastValue *const *)item;
    (*cursor)++;
    return true;
}

bool east_set_sync(EastValue *set)
{
    /* Only a tree's cache goes stale: a small set's `items` is its store. */
    if (!set || set->kind != EAST_VAL_SET || !set->data.set.dirty) return true;
    /* Out of memory, the set stays dirty — the previous cache untouched and
     * never read, since every reader asks first — and the next read tries
     * again. */
    if (!set_reserve(set, set->data.set.len)) return false;
    EastValue **cursor = set->data.set.items;
    btree_ascend(set->data.set.tree, NULL, set_cache_collect, &cursor);
    set->data.set.dirty = false;
    return true;
}

typedef struct {
    void (*visit)(EastValue *elem, void *ctx);
    void *ctx;
} SetVisitCtx;

static bool set_visit_cb(const void *item, void *udata)
{
    SetVisitCtx *c = (SetVisitCtx *)udata;
    c->visit(*(EastValue *const *)item, c->ctx);
    return true;
}

void east_set_visit(EastValue *set, void (*visit)(EastValue *elem, void *ctx), void *ctx)
{
    if (!set || set->kind != EAST_VAL_SET) return;
    if (!set->data.set.tree) {
        for (size_t i = 0; i < set->data.set.len; i++)
            visit(set->data.set.items[i], ctx);
        return;
    }
    SetVisitCtx c = {visit, ctx};
    btree_ascend(set->data.set.tree, NULL, set_visit_cb, &c);
}

EastValue *east_set_new(EastType *elem_type)
{
    EastValue *v = alloc_value(EAST_VAL_SET);
    if (!v) return NULL;
    v->data.set.tree = NULL; /* small until it outgrows `items` */
    v->data.set.items = NULL;
    v->data.set.len = 0;
    v->data.set.cap = 0;
    v->data.set.dirty = false;
    v->data.set.frozen = false;
    v->data.set.elem_type = elem_type;
    if (elem_type) east_type_retain(elem_type);
    return v;
}

EastValue *east_set_new_with_capacity(EastType *elem_type, size_t capacity)
{
    EastValue *v = east_set_new(elem_type);
    /* Room in `items` for a set that stays small; a larger one moves into a
     * tree whatever `items` holds. Only a hint: an insert grows `items` itself. */
    if (v && capacity <= EAST_SMALL_COLLECTION_MAX) (void)set_reserve(v, capacity);
    return v;
}

void east_set_insert(EastValue *set, EastValue *val)
{
    if (!set || set->kind != EAST_VAL_SET) return;
    if (!set->data.set.tree) {
        bool found;
        size_t at = set_small_search(set, val, &found);
        if (found) return;
        size_t len = set->data.set.len;
        if (len < EAST_SMALL_COLLECTION_MAX || !set_promote(set)) {
            if (!set_reserve(set, len + 1)) return;
            EastValue **items = set->data.set.items;
            memmove(items + at + 1, items + at, (len - at) * sizeof(EastValue *));
            if (val) east_value_retain(val); /* `items` holds one reference */
            items[at] = val;
            set->data.set.len = len + 1;
            return;
        }
        /* A tree now: the insert below lands in it. */
    }
    if (btree_get(set->data.set.tree, &val)) return; /* already present */

    /* The tree takes ownership of one reference; the caller keeps its own. */
    if (val) east_value_retain(val);
    btree_set(set->data.set.tree, &val);
    if (btree_oom(set->data.set.tree)) {
        if (val) east_value_release(val); /* insert failed — give the ref back */
        return;
    }
    set->data.set.len++;
    set->data.set.dirty = true;
}

bool east_set_has(EastValue *set, EastValue *val)
{
    if (!set) return false;
    if (set->kind == EAST_VAL_PAGED) {
        if (paged_live(set) && east_beast2_pages_type(set->data.paged.pages)->kind == EAST_TYPE_SET)
            /* -1 (read error, message posted) degrades to false — the bool
             * contract has no error channel. The SetHas builtin takes the
             * pager path itself and propagates the error instead; this
             * branch serves direct C callers only. */
            return east_beast2_pages_get_key(set->data.paged.pages, val, NULL) == 1;
        return east_set_has(east_paged_hydrated(set), val);
    }
    if (set->kind != EAST_VAL_SET) return false;
    if (!set->data.set.tree) {
        bool found;
        set_small_search(set, val, &found);
        return found;
    }
    return btree_get(set->data.set.tree, &val) != NULL;
}

bool east_set_delete(EastValue *set, EastValue *val)
{
    if (!set || set->kind != EAST_VAL_SET) return false;
    if (!set->data.set.tree) {
        bool found;
        size_t at = set_small_search(set, val, &found);
        if (!found) return false;
        EastValue **items = set->data.set.items;
        EastValue *gone = items[at];
        memmove(items + at, items + at + 1, (set->data.set.len - at - 1) * sizeof(EastValue *));
        set->data.set.len--;
        east_value_release(gone); /* after the set is whole again */
        return true;
    }
    /* btree_delete's item_free releases the stored element; we must not. */
    if (!btree_delete(set->data.set.tree, &val)) return false;
    set->data.set.len--;
    set->data.set.dirty = true;
    return true;
}

void east_set_clear(EastValue *set)
{
    if (!set || set->kind != EAST_VAL_SET) return;
    set_empty(set);
}

size_t east_set_len(EastValue *set)
{
    if (!set) return 0;
    if (set->kind == EAST_VAL_PAGED) {
        if (paged_live(set) && east_beast2_pages_type(set->data.paged.pages)->kind == EAST_TYPE_SET)
            return east_beast2_pages_element_count(set->data.paged.pages);
        return east_set_len(set->data.paged.hydrated);
    }
    if (set->kind != EAST_VAL_SET) return 0;
    return set->data.set.len;
}

/* ------------------------------------------------------------------ */
/*  A key range (#1616): the run of a Set or Dict between two tests of   */
/*  its keys, each false, then true, over the keys in order.             */
/* ------------------------------------------------------------------ */

/* The first of `keys[lo..len)` a test holds for, or `len`: the test turns from
 * false to true once over keys in order, so a binary search finds where. */
static size_t key_test_first(EastValue *const *keys, size_t lo, size_t len, EastKeyTest test,
                             void *ctx)
{
    size_t hi = len;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        if (test(keys[mid], ctx))
            hi = mid;
        else
            lo = mid + 1;
    }
    return lo;
}

/* A test as btree.c's node search is handed it, in place of a key. */
typedef struct {
    EastKeyTest test;
    void *ctx;
} KeyProbe;

/* What a walk of a tree's range fills, and where it stops. */
typedef struct {
    EastValue *into; /* the range */
    EastKeyTest to;  /* holds for the first key past the range; NULL for none */
    void *to_ctx;
    bool failed; /* out of memory */
} RangeWalk;

/* btree.c's node search over a tree of the search's item. */
typedef int (*TreeProbeSearch)(const void *items, size_t nitems, const void *key, bool *found,
                               void *udata);

/* Walks a tree in order from the first item `from` holds for — the tree's
 * first, when `from` is NULL — until `iter` returns false. The item is found
 * by a search down the tree and never by a walk to it: the search runs on a
 * clone, which shares every node (one counted reference to the root, dropped
 * again here) and carries `search` in place of the comparison, so the tree
 * itself is read and never written. False when the clone cannot be had. */
static bool tree_ascend_from(struct btree *tree, TreeProbeSearch search, EastKeyTest from,
                             void *from_ctx, bool (*iter)(const void *item, void *udata),
                             void *udata)
{
    if (!from) {
        btree_ascend(tree, NULL, iter, udata);
        return true;
    }
    struct btree *view = btree_clone(tree);
    if (!view) return false;
    btree_set_searcher(view, search);
    KeyProbe probe = {from, from_ctx};
    btree_ascend(view, &probe, iter, udata);
    btree_free(view); /* frees the clone alone: the nodes are still the tree's */
    return true;
}

/* Adds `val` past the set's last element — the order a run read in order
 * arrives in — so it is never searched for: it lands at the end of `items`,
 * or is loaded into the tree, where it costs the one comparison with the
 * last. False when out of memory, the set as it was. */
static bool set_append(EastValue *set, EastValue *val)
{
    size_t len = set->data.set.len;
    if (!set->data.set.tree) {
        if (len < EAST_SMALL_COLLECTION_MAX) {
            if (!set_reserve(set, len + 1)) return false;
            if (val) east_value_retain(val); /* `items` holds one reference */
            set->data.set.items[len] = val;
            set->data.set.len = len + 1;
            return true;
        }
        if (!set_promote(set)) return false;
    }
    if (val) east_value_retain(val); /* the tree holds one reference */
    btree_load(set->data.set.tree, &val);
    if (btree_oom(set->data.set.tree)) {
        if (val) east_value_release(val); /* it never went in */
        return false;
    }
    set->data.set.len = len + 1;
    set->data.set.dirty = true; /* `items` is collected at the next read in order */
    return true;
}

/* The first element of a node a probe's test holds for. Never `found`: the
 * walk then goes down to the child before it, where an earlier one may be. */
static int set_probe_search(const void *items, size_t nitems, const void *key, bool *found,
                            void *udata)
{
    (void)udata;
    const KeyProbe *probe = (const KeyProbe *)key;
    *found = false;
    return (int)key_test_first((EastValue *const *)items, 0, nitems, probe->test, probe->ctx);
}

static bool set_range_collect(const void *item, void *udata)
{
    RangeWalk *walk = (RangeWalk *)udata;
    EastValue *elem = *(EastValue *const *)item;
    if (walk->to && walk->to(elem, walk->to_ctx)) return false;
    if (!set_append(walk->into, elem)) {
        walk->failed = true;
        return false;
    }
    return true;
}

EastValue *east_set_range(EastValue *set, EastKeyTest from, void *from_ctx, EastKeyTest to,
                          void *to_ctx)
{
    if (!set || set->kind != EAST_VAL_SET) return NULL;
    EastValue *result = east_set_new(set->data.set.elem_type);
    if (!result) return NULL;
    bool ok;
    if (set->data.set.tree && set->data.set.dirty) {
        /* Changed since `items` was last collected: the tree is searched and
         * read as it stands, so the range costs its own length, never the
         * set's — however often a program changes the set between ranges. */
        RangeWalk walk = {result, to, to_ctx, false};
        ok = tree_ascend_from(set->data.set.tree, set_probe_search, from, from_ctx,
                              set_range_collect, &walk) &&
             !walk.failed;
    } else {
        /* `items` is the set in order: two searches, and the run between. */
        EastValue *const *items = set->data.set.items;
        size_t len = set->data.set.len;
        size_t lo = from ? key_test_first(items, 0, len, from, from_ctx) : 0;
        size_t hi = to ? key_test_first(items, lo, len, to, to_ctx) : len;
        size_t count = hi - lo;
        ok = set_reserve(result,
                         count < EAST_SMALL_COLLECTION_MAX ? count : EAST_SMALL_COLLECTION_MAX);
        for (size_t i = lo; ok && i < hi; i++)
            ok = set_append(result, items[i]);
    }
    if (!ok) {
        east_value_release(result);
        return NULL;
    }
    return result;
}

EastValue *east_set_min(EastValue *set)
{
    if (!set || set->kind != EAST_VAL_SET || set->data.set.len == 0) return NULL;
    if (!set->data.set.tree) return set->data.set.items[0];
    const void *item = btree_min(set->data.set.tree);
    return item ? *(EastValue *const *)item : NULL;
}

EastValue *east_set_max(EastValue *set)
{
    if (!set || set->kind != EAST_VAL_SET || set->data.set.len == 0) return NULL;
    if (!set->data.set.tree) return set->data.set.items[set->data.set.len - 1];
    const void *item = btree_max(set->data.set.tree);
    return item ? *(EastValue *const *)item : NULL;
}

bool east_set_extend_sorted(EastValue *set, EastValue *from, size_t lo, size_t hi)
{
    if (!set || set->kind != EAST_VAL_SET || !from || from->kind != EAST_VAL_SET || lo > hi ||
        hi > from->data.set.len)
        return false;
    if (lo == hi) return true;
    if (!east_set_sync(from)) return false; /* the cache could not be had */
    EastValue *const *items = from->data.set.items;
    /* The run is in order, so one comparison holds every element of it past
     * the set's last. */
    EastValue *last = east_set_max(set);
    if (last && east_value_compare(last, items[lo]) >= 0) return false;
    for (size_t i = lo; i < hi; i++)
        if (!set_append(set, items[i])) return false;
    return true;
}

void east_set_release_contents(EastValue *v)
{
    set_empty(v);
    if (v->data.set.elem_type) {
        east_type_release(v->data.set.elem_type);
        v->data.set.elem_type = NULL;
    }
}

/* ------------------------------------------------------------------ */
/*  Sorted dict — its entries in parallel `keys`/`values`, in key order, */
/*  while it is small; past that a tidwall/btree.c B-tree of {key, val}  */
/*  pairs ordered by key, with the arrays its lazily synced caches.      */
/* ------------------------------------------------------------------ */

/* The dict B-tree stores {key, val} pairs ordered by KEY only. */
typedef struct {
    EastValue *key;
    EastValue *val;
} DictPair;

static int btree_cmp_dict(const void *a, const void *b, void *udata)
{
    (void)udata;
    return east_value_compare(((const DictPair *)a)->key, ((const DictPair *)b)->key);
}

/* item_free for the dict tree: releases both the key and the value on teardown,
 * delete, and replace — the single hook serving both death paths. */
static void btree_free_dict(const void *item, void *udata)
{
    (void)udata;
    const DictPair *p = (const DictPair *)item;
    east_value_release(p->key);
    east_value_release(p->val);
}

static struct btree *value_btree_new_dict(void)
{
    struct btree *t = btree_new_with_allocator(east_alloc, btree_realloc2, east_free,
                                               sizeof(DictPair), 0, btree_cmp_dict, NULL);
    if (t) btree_set_item_callbacks(t, NULL, btree_free_dict);
    return t;
}

/* Room in `keys` and `values` for `need` entries; false when out of memory,
 * with whichever array grew kept and `cap` still what both hold. */
static bool dict_reserve(EastValue *dict, size_t need)
{
    size_t cap = dict->data.dict.cap;
    if (need <= cap) return true;
    /* Both grow from one `cap` to the same capacity, as set_reserve grows. */
    void *keys = dict->data.dict.keys;
    size_t keys_cap = cap;
    if (!east_grow(&keys, &keys_cap, need, sizeof(EastValue *))) return false;
    dict->data.dict.keys = keys;
    void *values = dict->data.dict.values;
    size_t values_cap = cap;
    if (!east_grow(&values, &values_cap, need, sizeof(EastValue *))) return false;
    dict->data.dict.values = values;
    dict->data.dict.cap = values_cap;
    return true;
}

/* Where `key` is in a dict's `keys` — a small dict's store, or a large one's
 * cache in step with its tree: its index, with *found, or the index it would
 * be inserted at. A key past the last takes one comparison. */
static size_t dict_keys_search(EastValue *dict, EastValue *key, bool *found)
{
    EastValue **keys = dict->data.dict.keys;
    size_t lo = 0;
    size_t hi = dict->data.dict.len;
    *found = false;
    if (hi > 0 && east_value_compare(key, keys[hi - 1]) > 0) return hi;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        int c = east_value_compare(key, keys[mid]);
        if (c == 0) {
            *found = true;
            return mid;
        }
        if (c < 0)
            hi = mid;
        else
            lo = mid + 1;
    }
    return lo;
}

/* Moves a small dict's entries into a tree: `keys` and `values` hand it each
 * pair's references, in order, and stay behind as its caches, in sync. False
 * when out of memory, with the dict still small and whole. */
static bool dict_promote(EastValue *dict)
{
    struct btree *tree = value_btree_new_dict();
    if (!tree) return false;
    for (size_t i = 0; i < dict->data.dict.len; i++) {
        DictPair pair = {dict->data.dict.keys[i], dict->data.dict.values[i]};
        btree_load(tree, &pair);
        if (btree_oom(tree)) {
            /* The references are still the arrays': free the tree without them. */
            btree_set_item_callbacks(tree, NULL, NULL);
            btree_free(tree);
            return false;
        }
    }
    dict->data.dict.tree = tree;
    dict->data.dict.dirty = false;
    return true;
}

/* Releases every key and value and frees the store, leaving the dict empty and
 * small. The dict is emptied before anything is released, so nothing a release
 * does can reach a half-freed store. */
static void dict_empty(EastValue *dict)
{
    struct btree *tree = dict->data.dict.tree;
    EastValue **keys = dict->data.dict.keys;
    EastValue **values = dict->data.dict.values;
    size_t len = dict->data.dict.len;
    dict->data.dict.tree = NULL;
    dict->data.dict.keys = NULL;
    dict->data.dict.values = NULL;
    dict->data.dict.len = 0;
    dict->data.dict.cap = 0;
    dict->data.dict.dirty = false;
    if (tree) {
        btree_free(tree); /* item_free releases every key+val; the caches only borrowed */
    } else {
        for (size_t i = 0; i < len; i++) {
            east_value_release(keys[i]);
            east_value_release(values[i]);
        }
    }
    east_free(keys);
    east_free(values);
}

typedef struct {
    EastValue **keys;
    EastValue **values;
    size_t i;
} DictCacheCtx;

static bool dict_cache_collect(const void *item, void *udata)
{
    DictCacheCtx *c = (DictCacheCtx *)udata;
    const DictPair *p = (const DictPair *)item;
    c->keys[c->i] = p->key;
    c->values[c->i] = p->val;
    c->i++;
    return true;
}

bool east_dict_sync(EastValue *dict)
{
    /* Only a tree's caches go stale: a small dict's arrays are its store. */
    if (!dict || dict->kind != EAST_VAL_DICT || !dict->data.dict.dirty) return true;
    /* Out of memory, the dict stays dirty and its caches are never read, as
     * east_set_sync leaves a set's. */
    if (!dict_reserve(dict, dict->data.dict.len)) return false;
    DictCacheCtx c = {dict->data.dict.keys, dict->data.dict.values, 0};
    btree_ascend(dict->data.dict.tree, NULL, dict_cache_collect, &c);
    dict->data.dict.dirty = false;
    return true;
}

typedef struct {
    void (*visit)(EastValue *child, void *ctx);
    void *ctx;
} DictVisitCtx;

static bool dict_visit_cb(const void *item, void *udata)
{
    DictVisitCtx *c = (DictVisitCtx *)udata;
    const DictPair *p = (const DictPair *)item;
    if (p->key) c->visit(p->key, c->ctx);
    if (p->val) c->visit(p->val, c->ctx);
    return true;
}

void east_dict_visit(EastValue *dict, void (*visit)(EastValue *child, void *ctx), void *ctx)
{
    if (!dict || dict->kind != EAST_VAL_DICT) return;
    if (!dict->data.dict.tree) {
        for (size_t i = 0; i < dict->data.dict.len; i++) {
            if (dict->data.dict.keys[i]) visit(dict->data.dict.keys[i], ctx);
            if (dict->data.dict.values[i]) visit(dict->data.dict.values[i], ctx);
        }
        return;
    }
    DictVisitCtx c = {visit, ctx};
    btree_ascend(dict->data.dict.tree, NULL, dict_visit_cb, &c);
}

EastValue *east_dict_new(EastType *key_type, EastType *val_type)
{
    EastValue *v = alloc_value(EAST_VAL_DICT);
    if (!v) return NULL;
    v->data.dict.tree = NULL; /* small until it outgrows its arrays */
    v->data.dict.keys = NULL;
    v->data.dict.values = NULL;
    v->data.dict.len = 0;
    v->data.dict.cap = 0;
    v->data.dict.dirty = false;
    v->data.dict.frozen = false;
    v->data.dict.key_type = key_type;
    if (key_type) east_type_retain(key_type);
    v->data.dict.val_type = val_type;
    if (val_type) east_type_retain(val_type);
    return v;
}

EastValue *east_dict_new_with_capacity(EastType *key_type, EastType *val_type, size_t capacity)
{
    EastValue *v = east_dict_new(key_type, val_type);
    /* Room in the arrays for a dict that stays small; a larger one moves into
     * a tree whatever they hold. Only a hint: an insert grows them itself. */
    if (v && capacity <= EAST_SMALL_COLLECTION_MAX) (void)dict_reserve(v, capacity);
    return v;
}

/* The insert behind east_dict_set and east_dict_load: `load` takes the tree's
 * bulk-load path, which is set's when the key is out of order. */
static void dict_insert(EastValue *dict, EastValue *key, EastValue *val, bool load)
{
    if (!dict || dict->kind != EAST_VAL_DICT) return;
    if (!dict->data.dict.tree) {
        bool found;
        size_t at = dict_keys_search(dict, key, &found);
        EastValue **keys = dict->data.dict.keys;
        EastValue **values = dict->data.dict.values;
        if (found) {
            /* As the tree replaces a pair: the new key and value stand, and the
             * old ones are released once they do. */
            EastValue *old_key = keys[at];
            EastValue *old_val = values[at];
            if (key) east_value_retain(key);
            if (val) east_value_retain(val);
            keys[at] = key;
            values[at] = val;
            east_value_release(old_key);
            east_value_release(old_val);
            return;
        }
        size_t len = dict->data.dict.len;
        if (len < EAST_SMALL_COLLECTION_MAX || !dict_promote(dict)) {
            if (!dict_reserve(dict, len + 1)) return;
            keys = dict->data.dict.keys;
            values = dict->data.dict.values;
            memmove(keys + at + 1, keys + at, (len - at) * sizeof(EastValue *));
            memmove(values + at + 1, values + at, (len - at) * sizeof(EastValue *));
            if (key) east_value_retain(key); /* the arrays hold one reference each */
            if (val) east_value_retain(val);
            keys[at] = key;
            values[at] = val;
            dict->data.dict.len = len + 1;
            return;
        }
        /* A tree now: the insert below lands in it. */
    }
    /* An entry replaced while the dict is walked (a loop that updates what it
     * loops over) is replaced in the caches too, for one search more: stale,
     * they would be collected whole again at the walk's next step, and at
     * every step after an update. Replaced there first, so they never hold
     * what the tree has let go of. */
    bool in_step = false;
    if (dict->iter_lock > 0 && !dict->data.dict.dirty) {
        size_t at = dict_keys_search(dict, key, &in_step);
        if (in_step) {
            dict->data.dict.keys[at] = key;
            dict->data.dict.values[at] = val;
        }
    }
    DictPair pair = {key, val};
    if (key) east_value_retain(key);
    if (val) east_value_retain(val);
    const void *replaced =
        load ? btree_load(dict->data.dict.tree, &pair) : btree_set(dict->data.dict.tree, &pair);
    if (btree_oom(dict->data.dict.tree)) {
        if (in_step) dict->data.dict.dirty = true; /* they hold what never went in */
        if (key) east_value_release(key);
        if (val) east_value_release(val);
        return;
    }
    /* A replace item_free'd the old key+val; only a fresh key grows len. */
    if (!replaced) dict->data.dict.len++;
    if (!in_step) dict->data.dict.dirty = true;
}

void east_dict_set(EastValue *dict, EastValue *key, EastValue *val)
{
    dict_insert(dict, key, val, false);
}

void east_dict_load(EastValue *dict, EastValue *key, EastValue *val)
{
    dict_insert(dict, key, val, true);
}

EastValue *east_dict_get(EastValue *dict, EastValue *key)
{
    if (!dict) return NULL;
    if (dict->kind == EAST_VAL_PAGED) {
        /* Borrowed-return contract — delegate through the hydrated dict
         * (lazy keyed reads go through the DictGet builtins, which own). */
        return east_dict_get(east_paged_hydrated(dict), key);
    }
    if (dict->kind != EAST_VAL_DICT) return NULL;
    EastValue *val = NULL;
    east_dict_find(dict, key, &val);
    return val;
}

bool east_dict_find(EastValue *dict, EastValue *key, EastValue **val_out)
{
    if (val_out) *val_out = NULL;
    if (!dict) return false;
    if (dict->kind == EAST_VAL_PAGED) {
        /* Borrowed-return contract — delegate through the hydrated dict, as
         * east_dict_get does; the pager-served builtins take their own path. */
        return east_dict_find(east_paged_hydrated(dict), key, val_out);
    }
    if (dict->kind != EAST_VAL_DICT) return false;
    if (!dict->data.dict.tree) {
        bool found;
        size_t at = dict_keys_search(dict, key, &found);
        if (found && val_out) *val_out = dict->data.dict.values[at];
        return found;
    }
    DictPair probe = {key, NULL};
    const DictPair *found = (const DictPair *)btree_get(dict->data.dict.tree, &probe);
    if (!found) return false;
    if (val_out) *val_out = found->val;
    return true;
}

bool east_dict_has(EastValue *dict, EastValue *key)
{
    if (!dict) return false;
    if (dict->kind == EAST_VAL_PAGED) {
        if (paged_live(dict) &&
            east_beast2_pages_type(dict->data.paged.pages)->kind == EAST_TYPE_DICT)
            /* -1 (read error, message posted) degrades to false — the DictHas
             * builtin takes the pager path itself and propagates the error;
             * this branch serves direct C callers only. */
            return east_beast2_pages_get_key(dict->data.paged.pages, key, NULL) == 1;
        return east_dict_has(east_paged_hydrated(dict), key);
    }
    if (dict->kind != EAST_VAL_DICT) return false;
    return east_dict_find(dict, key, NULL);
}

/* Removes the entry at `at` from a small dict and hands back its key and value
 * with the references the arrays held. */
static void dict_small_remove(EastValue *dict, size_t at, EastValue **key_out, EastValue **val_out)
{
    EastValue **keys = dict->data.dict.keys;
    EastValue **values = dict->data.dict.values;
    *key_out = keys[at];
    *val_out = values[at];
    size_t tail = (dict->data.dict.len - at - 1) * sizeof(EastValue *);
    memmove(keys + at, keys + at + 1, tail);
    memmove(values + at, values + at + 1, tail);
    dict->data.dict.len--;
}

bool east_dict_delete(EastValue *dict, EastValue *key)
{
    if (!dict || dict->kind != EAST_VAL_DICT) return false;
    if (!dict->data.dict.tree) {
        bool found;
        size_t at = dict_keys_search(dict, key, &found);
        if (!found) return false;
        EastValue *old_key;
        EastValue *old_val;
        dict_small_remove(dict, at, &old_key, &old_val);
        east_value_release(old_key); /* after the dict is whole again */
        east_value_release(old_val);
        return true;
    }
    DictPair probe = {key, NULL};
    /* btree_delete's item_free releases the stored key+val; we must not. */
    if (!btree_delete(dict->data.dict.tree, &probe)) return false;
    dict->data.dict.len--;
    dict->data.dict.dirty = true;
    return true;
}

EastValue *east_dict_pop(EastValue *dict, EastValue *key)
{
    if (!dict || dict->kind != EAST_VAL_DICT) return NULL;
    if (!dict->data.dict.tree) {
        bool found;
        size_t at = dict_keys_search(dict, key, &found);
        if (!found) return NULL;
        EastValue *old_key;
        EastValue *val;
        dict_small_remove(dict, at, &old_key, &val);
        east_value_release(old_key);
        return val; /* the caller takes the reference the dict held */
    }
    DictPair probe = {key, NULL};
    const DictPair *found = (const DictPair *)btree_get(dict->data.dict.tree, &probe);
    if (!found) return NULL;
    EastValue *val = found->val;
    east_value_retain(val); /* survive the delete's item_free — caller takes this ref */
    btree_delete(dict->data.dict.tree, &probe);
    dict->data.dict.len--;
    dict->data.dict.dirty = true;
    return val;
}

void east_dict_clear(EastValue *dict)
{
    if (!dict || dict->kind != EAST_VAL_DICT) return;
    dict_empty(dict);
}

size_t east_dict_len(EastValue *dict)
{
    if (!dict) return 0;
    if (dict->kind == EAST_VAL_PAGED) {
        if (paged_live(dict) &&
            east_beast2_pages_type(dict->data.paged.pages)->kind == EAST_TYPE_DICT)
            return east_beast2_pages_element_count(dict->data.paged.pages);
        return east_dict_len(dict->data.paged.hydrated);
    }
    if (dict->kind != EAST_VAL_DICT) return 0;
    return dict->data.dict.len;
}

/* Adds an entry past the dict's last key, as set_append adds an element.
 * False when out of memory, the dict as it was. */
static bool dict_append(EastValue *dict, EastValue *key, EastValue *val)
{
    size_t len = dict->data.dict.len;
    if (!dict->data.dict.tree) {
        if (len < EAST_SMALL_COLLECTION_MAX) {
            if (!dict_reserve(dict, len + 1)) return false;
            if (key) east_value_retain(key); /* the arrays hold one reference each */
            if (val) east_value_retain(val);
            dict->data.dict.keys[len] = key;
            dict->data.dict.values[len] = val;
            dict->data.dict.len = len + 1;
            return true;
        }
        if (!dict_promote(dict)) return false;
    }
    DictPair pair = {key, val};
    if (key) east_value_retain(key); /* the tree holds one reference to each */
    if (val) east_value_retain(val);
    btree_load(dict->data.dict.tree, &pair);
    if (btree_oom(dict->data.dict.tree)) {
        if (key) east_value_release(key); /* the pair never went in */
        if (val) east_value_release(val);
        return false;
    }
    dict->data.dict.len = len + 1;
    dict->data.dict.dirty = true; /* the caches are collected at the next read in order */
    return true;
}

/* The first pair of a node whose key a probe's test holds for; never `found`,
 * as set_probe_search. */
static int dict_probe_search(const void *items, size_t nitems, const void *key, bool *found,
                             void *udata)
{
    (void)udata;
    const KeyProbe *probe = (const KeyProbe *)key;
    const DictPair *pairs = (const DictPair *)items;
    size_t lo = 0;
    size_t hi = nitems;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        if (probe->test(pairs[mid].key, probe->ctx))
            hi = mid;
        else
            lo = mid + 1;
    }
    *found = false;
    return (int)lo;
}

static bool dict_range_collect(const void *item, void *udata)
{
    RangeWalk *walk = (RangeWalk *)udata;
    const DictPair *pair = (const DictPair *)item;
    if (walk->to && walk->to(pair->key, walk->to_ctx)) return false;
    if (!dict_append(walk->into, pair->key, pair->val)) {
        walk->failed = true;
        return false;
    }
    return true;
}

EastValue *east_dict_range(EastValue *dict, EastKeyTest from, void *from_ctx, EastKeyTest to,
                           void *to_ctx)
{
    if (!dict || dict->kind != EAST_VAL_DICT) return NULL;
    EastValue *result = east_dict_new(dict->data.dict.key_type, dict->data.dict.val_type);
    if (!result) return NULL;
    bool ok;
    if (dict->data.dict.tree && dict->data.dict.dirty) {
        /* Changed since the caches were last collected: the tree is searched
         * and read as it stands, as east_set_range reads a set's. */
        RangeWalk walk = {result, to, to_ctx, false};
        ok = tree_ascend_from(dict->data.dict.tree, dict_probe_search, from, from_ctx,
                              dict_range_collect, &walk) &&
             !walk.failed;
    } else {
        /* `keys` is the dict in key order: two searches, and the run between. */
        EastValue *const *keys = dict->data.dict.keys;
        EastValue *const *values = dict->data.dict.values;
        size_t len = dict->data.dict.len;
        size_t lo = from ? key_test_first(keys, 0, len, from, from_ctx) : 0;
        size_t hi = to ? key_test_first(keys, lo, len, to, to_ctx) : len;
        size_t count = hi - lo;
        ok = dict_reserve(result,
                          count < EAST_SMALL_COLLECTION_MAX ? count : EAST_SMALL_COLLECTION_MAX);
        for (size_t i = lo; ok && i < hi; i++)
            ok = dict_append(result, keys[i], values[i]);
    }
    if (!ok) {
        east_value_release(result);
        return NULL;
    }
    return result;
}

EastValue *east_dict_min_key(EastValue *dict)
{
    if (!dict || dict->kind != EAST_VAL_DICT || dict->data.dict.len == 0) return NULL;
    if (!dict->data.dict.tree) return dict->data.dict.keys[0];
    const void *item = btree_min(dict->data.dict.tree);
    return item ? ((const DictPair *)item)->key : NULL;
}

EastValue *east_dict_max_key(EastValue *dict)
{
    if (!dict || dict->kind != EAST_VAL_DICT || dict->data.dict.len == 0) return NULL;
    if (!dict->data.dict.tree) return dict->data.dict.keys[dict->data.dict.len - 1];
    const void *item = btree_max(dict->data.dict.tree);
    return item ? ((const DictPair *)item)->key : NULL;
}

bool east_dict_extend_sorted(EastValue *dict, EastValue *from, size_t lo, size_t hi)
{
    if (!dict || dict->kind != EAST_VAL_DICT || !from || from->kind != EAST_VAL_DICT || lo > hi ||
        hi > from->data.dict.len)
        return false;
    if (lo == hi) return true;
    if (!east_dict_sync(from)) return false; /* the caches could not be had */
    EastValue *const *keys = from->data.dict.keys;
    EastValue *const *values = from->data.dict.values;
    /* The run is in key order, so one comparison holds every key of it past
     * the dict's last. */
    EastValue *last = east_dict_max_key(dict);
    if (last && east_value_compare(last, keys[lo]) >= 0) return false;
    for (size_t i = lo; i < hi; i++)
        if (!dict_append(dict, keys[i], values[i])) return false;
    return true;
}

void east_dict_release_contents(EastValue *v)
{
    dict_empty(v);
    if (v->data.dict.key_type) {
        east_type_release(v->data.dict.key_type);
        v->data.dict.key_type = NULL;
    }
    if (v->data.dict.val_type) {
        east_type_release(v->data.dict.val_type);
        v->data.dict.val_type = NULL;
    }
}

/* ------------------------------------------------------------------ */
/*  A walk of a Set or a Dict in order, off its tree (EastOrderWalk)    */
/* ------------------------------------------------------------------ */

/* A walk that has read one entry in this many collects the caches and goes on
 * in them. A search costs a comparison for each level of a binary search over
 * the whole collection, and a collected entry a pointer or two, so the entries
 * read by searching cost no more than the collection would have, and no walk
 * collects one it has read less than this share of. */
#define ORDER_WALK_SHARE 32

typedef struct {
    bool dict;
    bool past; /* the entry the search started from has gone by */
    EastValue *key;
    EastValue *val;
} OrderSeek;

static bool order_seek_step(const void *item, void *udata)
{
    OrderSeek *seek = (OrderSeek *)udata;
    if (!seek->past) {
        seek->past = true;
        return true;
    }
    if (seek->dict) {
        seek->key = ((const DictPair *)item)->key;
        seek->val = ((const DictPair *)item)->val;
    } else {
        seek->key = *(EastValue *const *)item;
    }
    return false;
}

bool east_order_walk_seek(EastOrderWalk *walk, EastValue **key, EastValue **val)
{
    EastValue *of = walk->of;
    bool dict = of->kind == EAST_VAL_DICT;
    size_t len = dict ? of->data.dict.len : of->data.set.len;
    if (walk->next >= len) return false;
    /* Without the key before, the position is all there is to go on by. */
    bool lost = walk->next > 0 && !walk->last;
    if (lost || walk->next >= len / ORDER_WALK_SHARE) {
        if (dict ? east_dict_sync(of) : east_set_sync(of))
            return east_order_walk_next(walk, key, val);
        /* Memory was refused, and is noted (arena.h): whatever this walk
         * makes fails for it. */
        if (lost) return false;
    }
    OrderSeek seek = {.dict = dict, .past = walk->last == NULL};
    if (dict) {
        DictPair from = {walk->last, NULL};
        btree_ascend(of->data.dict.tree, walk->last ? &from : NULL, order_seek_step, &seek);
    } else {
        btree_ascend(of->data.set.tree, walk->last ? &walk->last : NULL, order_seek_step, &seek);
    }
    if (!seek.key) return false;
    east_value_retain(seek.key);
    east_value_release(walk->last);
    walk->last = seek.key;
    walk->next++;
    *key = seek.key;
    if (val) *val = seek.val;
    return true;
}

/* ------------------------------------------------------------------ */
/*  Struct / Variant / Ref                                             */
/* ------------------------------------------------------------------ */

/* Whether `type` lists exactly `names` in exactly that order, so the instance
 * can borrow the names instead of copying them. Struct types are interned,
 * arena-immortal and never reordered, so a borrow outlives every value.
 *
 * The check is not a formality: compiler.c takes the field count from the IR
 * node and the type from a separate conversion, with no cross-check between
 * them, and a coerced struct can legitimately arrive with its own field order.
 * A mismatch simply falls back to per-instance copies. */
static bool struct_names_match_type(const char **names, size_t count, EastType *type)
{
    type = east_type_unwrap_recursive(type);
    if (!type || type->kind != EAST_TYPE_STRUCT) return false;
    if (type->data.struct_.num_fields != count) return false;
    for (size_t i = 0; i < count; i++) {
        const char *tn = type->data.struct_.fields[i].name;
        if (tn != names[i] && strcmp(tn, names[i]) != 0) return false;
    }
    return true;
}

static EastValue *struct_new_impl(const char **names, EastValue **values, size_t count,
                                  EastType *type, bool retain_values);

EastValue *east_struct_new(const char **names, EastValue **values, size_t count, EastType *type)
{
    return struct_new_impl(names, values, count, type, true);
}

EastValue *east_struct_new_owned(const char **names, EastValue **values, size_t count,
                                 EastType *type)
{
    return struct_new_impl(names, values, count, type, false);
}

/* Frees a list of `count` field names a struct owns. */
static void struct_free_names(char **names, size_t count)
{
    for (size_t i = 0; i < count; i++)
        east_free(names[i]);
    east_free(names);
}

/* A copy of `names` for a struct to own: `count` copies, an empty list for
 * none. NULL, with nothing left allocated, when memory cannot be had. Only a
 * struct whose fields are not its type's comes here; one that borrows its
 * type's names never does. */
static char **struct_copy_names(const char **names, size_t count)
{
    char **own = east_alloc_array(count, sizeof(char *));
    if (!own) return NULL;
    for (size_t i = 0; i < count; i++) {
        own[i] = east_strdup(names[i]);
        if (!own[i] && names[i]) {
            struct_free_names(own, i);
            return NULL;
        }
    }
    return own;
}

static EastValue *struct_new_impl(const char **names, EastValue **values, size_t count,
                                  EastType *type, bool retain_values)
{
    EastValue *v = alloc_value(EAST_VAL_STRUCT);
    if (!v) return NULL;
    v->data.struct_.num_fields = count;
    v->data.struct_.field_names = NULL;
    v->data.struct_.field_values = NULL;

    /* The names are borrowed only from a type of exactly these fields. A
     * struct with no names of its own is read as borrowing its type's, by
     * index (east_struct_field_name, a GetField node's cache), so one whose
     * fields are not its type's — none of them, beside a type that has some,
     * included — keeps its own, an empty list if it has no fields. The names
     * are copied before any value is taken, so a failed copy leaves every
     * value the caller's. */
    if (!struct_names_match_type(names, count, type) && (count > 0 || type != NULL)) {
        v->data.struct_.field_names = struct_copy_names(names, count);
        if (!v->data.struct_.field_names) {
            abort_value(v);
            return NULL;
        }
    }
    if (count > 0) {
        size_t bytes;
        EastValue **slots =
            east_size_mul(count, sizeof(EastValue *), &bytes) ? east_alloc(bytes) : NULL;
        if (!slots) {
            if (v->data.struct_.field_names) struct_free_names(v->data.struct_.field_names, count);
            v->data.struct_.field_names = NULL;
            abort_value(v);
            return NULL;
        }
        for (size_t i = 0; i < count; i++) {
            slots[i] = values[i];
            if (retain_values && values[i]) east_value_retain(values[i]);
        }
        v->data.struct_.field_values = slots;
    }

    v->data.struct_.type = type;
    if (type) east_type_retain(type);
    east_gc_untrack_acyclic(v);
    return v;
}

EastValue *east_struct_get_field(EastValue *s, const char *name)
{
    if (!s || s->kind != EAST_VAL_STRUCT || !name) return NULL;
    for (size_t i = 0; i < s->data.struct_.num_fields; i++) {
        if (strcmp(east_struct_field_name(s, i), name) == 0) {
            return s->data.struct_.field_values[i];
        }
    }
    return NULL;
}

/* The shared value for a nullary case (`none` and enum-like tags), or NULL when
 * this case cannot be shared. Cached on the VariantType, which is interned and
 * arena-immortal, so the key is stable and the entry is reclaimed with the
 * arena — see east_variant_type_free_shared_cases.
 *
 * Two constraints make sharing invisible. The value must carry a non-NULL type:
 * retype_patch() rewrites a variant's case and type in place, and its only
 * guard is `type != NULL`, so an untyped shared value would be corrupted
 * process-wide by the first patch that reached it. And the value must never be
 * GC-tracked: the collector overwrites ref_count during its sweep, which would
 * destroy the immortal marker. Both are why this bypasses alloc_value. */
static EastValue *shared_nullary_case(EastType *type, size_t case_idx)
{
    if (!type || type->kind != EAST_TYPE_VARIANT) return NULL;
    if (case_idx >= type->data.variant.num_cases) return NULL;
    if (type->data.variant.cases[case_idx].type != &east_null_type) return NULL;

    EastValue **slots = type->data.variant.shared_case_values;
    if (!slots) {
        slots = east_calloc(type->data.variant.num_cases, sizeof(EastValue *));
        if (!slots) return NULL;
        type->data.variant.shared_case_values = slots;
    }
    if (!slots[case_idx]) {
        EastValue *v = east_calloc(1, sizeof(EastValue));
        if (!v) return NULL;
        v->kind = EAST_VAL_VARIANT;
        v->ref_count = -1; /* immortal: retain and release are no-ops */
        v->data.variant.case_idx = case_idx;
        v->data.variant.case_tag = type->data.variant.cases[case_idx].name;
        v->data.variant.value = &east_null_value;
        v->data.variant.type = type;
        slots[case_idx] = v;
    }
    return slots[case_idx];
}

void east_variant_type_free_shared_cases(EastType *type)
{
    if (!type || type->kind != EAST_TYPE_VARIANT) return;
    EastValue **slots = type->data.variant.shared_case_values;
    if (!slots) return;
    for (size_t i = 0; i < type->data.variant.num_cases; i++)
        east_free(slots[i]);
    east_free(slots);
    type->data.variant.shared_case_values = NULL;
}

EastValue *east_variant_new(const char *case_name, EastValue *value, EastType *type)
{
    /* Resolve case index via the VariantType's tag→idx hash. O(1) amortised.
     * Unwrap Recursive if needed (tag hash lives on the inner variant). */
    size_t idx = SIZE_MAX;
    const char *tag = case_name; /* untyped: the caller's name, a literal */
    EastType *vt = east_type_unwrap_recursive(type);
    if (type) {
        /* A typed variant's tag is its type's own copy of the case name, so it
         * outlives the caller's buffer. A name that is no case of the type is
         * refused, as TypeScript refuses it — the value is left the caller's. */
        if (!case_name || !vt || vt->kind != EAST_TYPE_VARIANT) return NULL;
        idx = east_variant_type_case_idx(vt, case_name);
        if (idx == SIZE_MAX) return NULL;
        tag = vt->data.variant.cases[idx].name;
    }
    /* Only when the caller passed the variant type itself: a Recursive wrapper
     * and its inner node are different `type` values to every reader, so they
     * cannot share one instance. */
    if (value == &east_null_value && vt == type && idx != SIZE_MAX) {
        EastValue *shared = shared_nullary_case(type, idx);
        if (shared) return shared;
    }
    EastValue *v = alloc_value(EAST_VAL_VARIANT);
    if (!v) return NULL;
    v->data.variant.case_idx = idx;
    v->data.variant.case_tag = tag;
    v->data.variant.value = value;
    if (value) east_value_retain(value);
    v->data.variant.type = type;
    if (type) east_type_retain(type);
    east_gc_untrack_acyclic(v);
    return v;
}

EastValue *east_variant_new_idx(size_t case_idx, EastValue *value, EastType *type)
{
    EastType *vt = east_type_unwrap_recursive(type);
    if (value == &east_null_value && vt == type) {
        EastValue *shared = shared_nullary_case(type, case_idx);
        if (shared) return shared;
    }
    EastValue *v = alloc_value(EAST_VAL_VARIANT);
    if (!v) return NULL;
    v->data.variant.case_idx = case_idx;
    /* Look up tag from type */
    v->data.variant.case_tag =
        (vt && vt->kind == EAST_TYPE_VARIANT && case_idx < vt->data.variant.num_cases)
            ? vt->data.variant.cases[case_idx].name
            : "";
    v->data.variant.value = value;
    if (value) east_value_retain(value);
    v->data.variant.type = type;
    if (type) east_type_retain(type);
    east_gc_untrack_acyclic(v);
    return v;
}

EastValue *east_ref_new(EastValue *value)
{
    EastValue *v = alloc_value(EAST_VAL_REF);
    if (!v) return NULL;
    v->data.ref.value = value;
    if (value) east_value_retain(value);
    v->data.ref.frozen = false;
    return v;
}

EastValue *east_ref_get(EastValue *ref)
{
    if (!ref || ref->kind != EAST_VAL_REF) return NULL;
    return ref->data.ref.value;
}

void east_ref_set(EastValue *ref, EastValue *value)
{
    if (!ref || ref->kind != EAST_VAL_REF) return;
    if (value) east_value_retain(value);
    east_value_release(ref->data.ref.value);
    ref->data.ref.value = value;
}

/* ------------------------------------------------------------------ */
/*  Vector / Matrix                                                    */
/* ------------------------------------------------------------------ */

/* The widest a matrix dimension may be: every row or column index, and every
 * element count a builtin derives from one, fits the Integer East indexes it
 * by. A dimension past it is refused even beside a zero one, where the
 * buffer itself is empty. */
#define EAST_MATRIX_DIM_MAX ((uint64_t)(INT64_MAX / 16))

/* The element count and byte size of a rows x cols matrix; false when a
 * dimension is past EAST_MATRIX_DIM_MAX or either product does not fit. */
static bool matrix_size(EastType *elem_type, size_t rows, size_t cols, size_t *count, size_t *bytes)
{
    if ((uint64_t)rows > EAST_MATRIX_DIM_MAX || (uint64_t)cols > EAST_MATRIX_DIM_MAX) return false;
    return east_size_mul(rows, cols, count) &&
           east_size_mul(*count, elem_size_for_type(elem_type), bytes);
}

EastValue *east_vector_new(EastType *elem_type, size_t len)
{
    size_t esize = elem_size_for_type(elem_type);
    size_t bytes;
    if (!east_size_mul(len, esize, &bytes)) return NULL;
    EastValue *v = alloc_value(EAST_VAL_VECTOR);
    if (!v) return NULL;
    v->data.vector.len = len;
    v->data.vector.frozen = false;
    v->data.vector.elem_type = elem_type;
    if (elem_type) east_type_retain(elem_type);
    if (len > 0) {
        v->data.vector.data = east_calloc(len, esize);
        if (!v->data.vector.data) {
            if (elem_type) east_type_release(elem_type);
            abort_value(v);
            return NULL;
        }
    } else {
        v->data.vector.data = NULL;
    }
    return v;
}

/* east_vector_new without the zero fill — for builtins that overwrite every
 * element before the value escapes. The redundant zeroing pass is a full
 * extra sweep over the buffer, which the memory-bound elementwise builtins
 * (#598) would otherwise pay on every operation. */
EastValue *east_vector_new_uninit(EastType *elem_type, size_t len)
{
    size_t bytes;
    if (!east_size_mul(len, elem_size_for_type(elem_type), &bytes)) return NULL;
    EastValue *v = alloc_value(EAST_VAL_VECTOR);
    if (!v) return NULL;
    v->data.vector.len = len;
    v->data.vector.frozen = false;
    v->data.vector.elem_type = elem_type;
    if (elem_type) east_type_retain(elem_type);
    if (len > 0) {
        v->data.vector.data = east_alloc(bytes);
        if (!v->data.vector.data) {
            if (elem_type) east_type_release(elem_type);
            abort_value(v);
            return NULL;
        }
    } else {
        v->data.vector.data = NULL;
    }
    return v;
}

EastValue *east_matrix_new(EastType *elem_type, size_t rows, size_t cols)
{
    /* Reject dimensions whose products overflow: rows/cols would keep their
     * full values while the buffer was sized from the wrapped product, and
     * consumers iterating the declared dimensions would read past it. */
    size_t count;
    size_t bytes;
    if (!matrix_size(elem_type, rows, cols, &count, &bytes)) return NULL;
    EastValue *v = alloc_value(EAST_VAL_MATRIX);
    if (!v) return NULL;
    v->data.matrix.rows = rows;
    v->data.matrix.cols = cols;
    v->data.matrix.frozen = false;
    v->data.matrix.elem_type = elem_type;
    if (elem_type) east_type_retain(elem_type);
    if (count > 0) {
        v->data.matrix.data = east_calloc(count, elem_size_for_type(elem_type));
        if (!v->data.matrix.data) {
            if (elem_type) east_type_release(elem_type);
            abort_value(v);
            return NULL;
        }
    } else {
        v->data.matrix.data = NULL;
    }
    return v;
}

/* east_matrix_new without the zero fill — same contract and rationale as
 * east_vector_new_uninit. */
EastValue *east_matrix_new_uninit(EastType *elem_type, size_t rows, size_t cols)
{
    size_t count;
    size_t bytes;
    if (!matrix_size(elem_type, rows, cols, &count, &bytes)) return NULL;
    EastValue *v = alloc_value(EAST_VAL_MATRIX);
    if (!v) return NULL;
    v->data.matrix.rows = rows;
    v->data.matrix.cols = cols;
    v->data.matrix.frozen = false;
    v->data.matrix.elem_type = elem_type;
    if (elem_type) east_type_retain(elem_type);
    if (count > 0) {
        v->data.matrix.data = east_alloc(bytes);
        if (!v->data.matrix.data) {
            if (elem_type) east_type_release(elem_type);
            abort_value(v);
            return NULL;
        }
    } else {
        v->data.matrix.data = NULL;
    }
    return v;
}

/* ------------------------------------------------------------------ */
/*  Function                                                           */
/* ------------------------------------------------------------------ */

EastValue *east_function_value(EastCompiledFn *fn)
{
    EastValue *v = alloc_value(EAST_VAL_FUNCTION);
    if (!v) return NULL;
    v->data.function.compiled = fn;
    return v;
}

/* ------------------------------------------------------------------ */
/*  Paged (lazy pager-backed collection)                               */
/* ------------------------------------------------------------------ */

EastValue *east_paged_new(Beast2Pages *pages, uint8_t *data, size_t len, bool owns_data,
                          EastValue *owner, void (*release)(void *ctx, uint8_t *data, size_t len),
                          void *release_ctx)
{
    /* A manifest's pager reads its segments itself, so its value holds no
     * bytes at all. */
    if (!pages || (!data && len != 0)) return NULL;
    EastValue *v = alloc_value(EAST_VAL_PAGED);
    if (!v) return NULL;
    v->data.paged.pages = pages;
    v->data.paged.data = data;
    v->data.paged.len = len;
    v->data.paged.hydrated = NULL;
    v->data.paged.owner = owner;
    if (owner) east_value_retain(owner);
    v->data.paged.release = release;
    v->data.paged.release_ctx = release_ctx;
    v->data.paged.frozen = false;
    v->data.paged.owns_data = owns_data;
    return v;
}

bool east_paged_stats(EastValue *v, size_t *segments, size_t *segments_decoded,
                      size_t *fences_probed, bool *hydrated)
{
    if (!v || v->kind != EAST_VAL_PAGED) return false;
    /* The segments it is stored in: a range's source's, so asking places no
     * range and reads nothing, as the reads it counts are its source's. */
    if (segments) *segments = east_beast2_pages_stored_segment_count(v->data.paged.pages);
    east_beast2_pages_stats(v->data.paged.pages, segments_decoded, fences_probed);
    if (hydrated) *hydrated = v->data.paged.hydrated != NULL;
    return true;
}

void east_paged_release_contents(EastValue *v)
{
    if (!v) return;
    /* The pager goes first: its fence cache and segment LRU hold decoded
     * copies, never the wire bytes, but they are the last readers of `data`
     * that could still be reached through the wrapper. */
    if (v->data.paged.pages) {
        east_beast2_pages_free(v->data.paged.pages);
        v->data.paged.pages = NULL;
    }
    if (v->data.paged.owns_data) {
        east_free(v->data.paged.data);
    } else if (v->data.paged.release) {
        v->data.paged.release(v->data.paged.release_ctx, v->data.paged.data, v->data.paged.len);
    }
    v->data.paged.data = NULL;
    v->data.paged.len = 0;
    v->data.paged.owns_data = false;
    v->data.paged.release = NULL;
    v->data.paged.release_ctx = NULL;
    east_value_release(v->data.paged.hydrated);
    v->data.paged.hydrated = NULL;
    /* The owner is released last: `data` aliased its bytes until here.
     *
     * A key range's owner is the range it narrows until it is placed, so a
     * range of a range of a range that was never read is a chain of owners as
     * long as the narrowing that made it — thousands, from a loop. It is
     * released by a loop, never a recursion: an owner this value is the last
     * to hold has its own owner taken first, which is released next, once the
     * owner is gone. One something else still holds ends the chain here. The
     * collector's garbage is never let go this way: it marks what it frees
     * with a count no value reaches (gc.c). */
    EastValue *owner = v->data.paged.owner;
    v->data.paged.owner = NULL;
    while (owner) {
        EastValue *next = NULL;
        if (owner->kind == EAST_VAL_PAGED &&
            __atomic_load_n(&owner->ref_count, __ATOMIC_ACQUIRE) == 1) {
            next = owner->data.paged.owner;
            owner->data.paged.owner = NULL;
        }
        east_value_release(owner);
        owner = next;
    }
}

/* ------------------------------------------------------------------ */
/*  Ref counting                                                       */
/* ------------------------------------------------------------------ */

/* Return a slot to the slab. The GC calls this after gc_destroy_contents,
 * which nulls payload pointers but never touches `kind` — so the kind is still
 * readable here, and it is what picks the size class. */
void east_value_dealloc(EastValue *v)
{
    east_value_slab_free(v, east_value_alloc_size(v->kind));
}

void east_value_retain(EastValue *v)
{
    if (!v) return;
    if (v->ref_count < 0) return; /* singleton (null) */
    __atomic_add_fetch(&v->ref_count, 1, __ATOMIC_RELAXED);
}

/* Letting go of a value lets go of what it holds, and of what that holds: a
 * recursion as deep as the value nests, which a list of 90,000 nodes ran off
 * an 8 MiB stack (#2106). So past RELEASE_NEST_MAX containers inside one
 * another, one whose count reaches zero is put on this thread's list — by its
 * collector link, free once it is untracked, so nothing is allocated — and the
 * outermost release empties the list before it returns. A value that nests no
 * deeper goes in the order it always did. */
#define RELEASE_NEST_MAX 64

static _Thread_local unsigned release_nesting = 0; /* containers being let go of, in one another */
static _Thread_local EastValue *release_waiting = NULL; /* those to let go of after them */

/* Lets go of what a container that nothing holds any more holds, and frees it. */
static void release_container(EastValue *v)
{
    switch (v->kind) {
    case EAST_VAL_ARRAY:
        for (size_t i = 0; i < v->data.array.len; i++) {
            east_value_release(v->data.array.items[i]);
        }
        east_array_free_items(v);
        if (v->data.array.elem_type) east_type_release(v->data.array.elem_type);
        break;

    case EAST_VAL_SET:
        east_set_release_contents(v);
        break;

    case EAST_VAL_DICT:
        east_dict_release_contents(v);
        break;

    case EAST_VAL_STRUCT:
        for (size_t i = 0; i < v->data.struct_.num_fields; i++) {
            if (v->data.struct_.field_names) east_free(v->data.struct_.field_names[i]);
            east_value_release(v->data.struct_.field_values[i]);
        }
        east_free(v->data.struct_.field_names);
        east_free(v->data.struct_.field_values);
        if (v->data.struct_.type) east_type_release(v->data.struct_.type);
        break;

    case EAST_VAL_VARIANT:
        east_value_release(v->data.variant.value);
        if (v->data.variant.type) east_type_release(v->data.variant.type);
        break;

    case EAST_VAL_REF:
        east_value_release(v->data.ref.value);
        break;

    case EAST_VAL_FUNCTION:
        if (v->data.function.compiled) {
            east_compiled_fn_free(v->data.function.compiled);
        }
        break;

    case EAST_VAL_PAGED:
        east_paged_release_contents(v);
        break;

    default: /* a leaf: east_value_release frees it itself */
        break;
    }

    east_value_slab_free(v, east_value_alloc_size(v->kind));
}

void east_value_release(EastValue *v)
{
    if (!v) return;
    if (v->ref_count < 0) return; /* singleton (null) */
    if (__atomic_sub_fetch(&v->ref_count, 1, __ATOMIC_ACQ_REL) > 0) return;

    /* ref_count == 0: free resources. */
    switch (v->kind) {
    case EAST_VAL_NULL:
    case EAST_VAL_BOOLEAN:
    case EAST_VAL_INTEGER:
    case EAST_VAL_FLOAT:
    case EAST_VAL_DATETIME:
        /* No heap allocations inside data. */
        break;

    case EAST_VAL_STRING:
        if (!string_is_inline(v)) east_free(v->data.string.data);
        break;

    case EAST_VAL_BLOB:
        east_free(v->data.blob.data);
        break;

    case EAST_VAL_VECTOR:
        east_free(v->data.vector.data);
        if (v->data.vector.elem_type) east_type_release(v->data.vector.elem_type);
        break;

    case EAST_VAL_MATRIX:
        east_free(v->data.matrix.data);
        if (v->data.matrix.elem_type) east_type_release(v->data.matrix.elem_type);
        break;

    default:
        /* The other kinds hold values, and have a collector header. Off the
         * collector's list before anything in it goes. */
        if (v->gc_tracked) east_gc_untrack(v);
        if (release_nesting >= RELEASE_NEST_MAX) {
            v->gc_next = release_waiting;
            release_waiting = v;
            return;
        }
        release_nesting++;
        release_container(v);
        while (release_nesting == 1 && release_waiting) {
            EastValue *next = release_waiting;
            release_waiting = next->gc_next;
            release_container(next);
        }
        release_nesting--;
        return;
    }

    east_value_slab_free(v, east_value_alloc_size(v->kind));
}

/* ------------------------------------------------------------------ */
/*  Structural equality                                                */
/* ------------------------------------------------------------------ */

/* A Boolean's truth, read as the byte it is stored in. Every decoder, builtin
 * and literal stores 0 or 1, but a host that fills a Vector<Boolean> or
 * Matrix<Boolean> buffer itself can leave another byte there — east-py copies
 * a numpy bool buffer as it stands, and a bool view of other bytes holds
 * them — which reads as true everywhere; so equality and order read every
 * nonzero byte as true too, and stay one total order. */
static inline int bool_byte(const bool *b)
{
    return *(const unsigned char *)b != 0;
}

/* The element kind a vector or matrix buffer holds, which sizes it
 * (elem_size_for_type): Integer, Boolean, or Float for any other type. */
static inline EastTypeKind elem_kind_for_type(const EastType *elem_type)
{
    if (elem_type && (elem_type->kind == EAST_TYPE_INTEGER || elem_type->kind == EAST_TYPE_BOOLEAN))
        return elem_type->kind;
    return EAST_TYPE_FLOAT;
}

/* The order of two operands' element kinds: 0 when they hold one kind. Two
 * values of one element type — the case every typed program has — are told
 * apart by one pointer comparison. */
static inline int cmp_elem_kinds(const EastType *a, const EastType *b)
{
    if (a == b) return 0;
    EastTypeKind ka = elem_kind_for_type(a);
    EastTypeKind kb = elem_kind_for_type(b);
    return ka == kb ? 0 : ka < kb ? -1 : 1;
}

/* A paged value as the collection it pages, or itself when that cannot be
 * read (a decode error): two such are then told apart by identity. */
static inline EastValue *unpaged(EastValue *v)
{
    if (v->kind != EAST_VAL_PAGED) return v;
    EastValue *h = east_paged_hydrated(v);
    return h ? h : v;
}

/* Whether a comparison has met this pair of containers before. Asked only once
 * it has nested past EAST_PAIR_NEST_MAX, as one of values that hold themselves
 * always comes to: from there on it ends, in time linear in the containers,
 * and every other value is compared without a pair kept. A struct holds itself
 * only through a container that can change. */
static inline bool met_once_deep(EastPairWalk *w, EastValue *a, EastValue *b)
{
    return w && a->kind != EAST_VAL_STRUCT && east_pair_walk_deep(w) && east_pair_met(w, a, b);
}

static int cmp_size(size_t a, size_t b)
{
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

/* The pairs two containers of one kind hold, in order; then which is longer.
 * Arrays, sets and dicts are of any two lengths; `enter` has seen to it that
 * two structs have as many fields. */
EAST_PAIR_INLINE int value_step(EastPairFrame *f, EastType **type, EastValue **a, EastValue **b)
{
    (void)type; /* compared by their kinds */
    EastValue *x = f->a;
    EastValue *y = f->b;
    size_t i = f->next++;
    switch (x->kind) {
    case EAST_VAL_ARRAY:
        if (i >= x->data.array.len || i >= y->data.array.len)
            return cmp_size(x->data.array.len, y->data.array.len);
        *a = x->data.array.items[i];
        *b = y->data.array.items[i];
        return EAST_PAIR_HOLDS;

    case EAST_VAL_SET:
        if (i >= x->data.set.len || i >= y->data.set.len)
            return cmp_size(x->data.set.len, y->data.set.len);
        *a = x->data.set.items[i];
        *b = y->data.set.items[i];
        return EAST_PAIR_HOLDS;

    case EAST_VAL_DICT: {
        size_t entry = i / 2; /* its key, then its value */
        if (entry >= x->data.dict.len || entry >= y->data.dict.len)
            return cmp_size(x->data.dict.len, y->data.dict.len);
        *a = i % 2 ? x->data.dict.values[entry] : x->data.dict.keys[entry];
        *b = i % 2 ? y->data.dict.values[entry] : y->data.dict.keys[entry];
        return EAST_PAIR_HOLDS;
    }

    case EAST_VAL_STRUCT: {
        if (i >= x->data.struct_.num_fields) return 0;
        /* Two values borrowing their names from one interned type have equal
         * names by construction; only mixed or copied names are compared,
         * and those by pointer before content. */
        if (x->data.struct_.field_names || y->data.struct_.field_names || !x->data.struct_.type ||
            x->data.struct_.type != y->data.struct_.type) {
            const char *xn = east_struct_field_name(x, i);
            const char *yn = east_struct_field_name(y, i);
            int c = xn == yn ? 0 : strcmp(xn, yn);
            if (c != 0) return c < 0 ? -1 : 1;
        }
        *a = x->data.struct_.field_values[i];
        *b = y->data.struct_.field_values[i];
        return EAST_PAIR_HOLDS;
    }

    case EAST_VAL_REF:
        if (i > 0) return 0;
        *a = x->data.ref.value;
        *b = y->data.ref.value;
        return EAST_PAIR_HOLDS;

    default:
        return 0; /* no other kind is left to its pairs */
    }
}

/* Whether a function has a program: its source_ir is a Function or an
 * AsyncFunction. */
static bool has_program(const EastCompiledFn *fn)
{
    if (!fn->source_ir) return false;
    const char *node = east_variant_case_name(fn->source_ir);
    return strcmp(node, "Function") == 0 || strcmp(node, "AsyncFunction") == 0;
}

/* Whether two values are equal, as an EastPairEnter: 0 for equal. `unchanged`,
 * known where it is called, says what two functions are: always equal, as `==`
 * holds them, or left to what they hold (unchanged_step). */
EAST_PAIR_INLINE int equal_or_unchanged(EastPairWalk *w, EastValue **pa, EastValue **pb,
                                        bool unchanged)
{
    EastValue *a = *pa;
    EastValue *b = *pb;
    for (;;) {
        if (a == b) return 0;
        if (!a || !b) return 1;
        /* Paged values compare as the collection they page — unpage before
         * the kind checks so eager/paged mixes see one representation. */
        a = unpaged(a);
        b = unpaged(b);
        if (a == b) return 0;
        if (a->kind != b->kind) return 1;

        switch (a->kind) {
        case EAST_VAL_NULL:
            return 0;

        case EAST_VAL_BOOLEAN:
            return bool_byte(&a->data.boolean) != bool_byte(&b->data.boolean);

        case EAST_VAL_INTEGER:
            return a->data.integer != b->data.integer;

        case EAST_VAL_FLOAT:
            /* equalFor semantics: NaN equals NaN, +0 != -0 (Object.is) */
            if (isnan(a->data.float64)) return !isnan(b->data.float64);
            if (a->data.float64 == 0.0 && b->data.float64 == 0.0)
                return (signbit(a->data.float64) != 0) != (signbit(b->data.float64) != 0);
            return a->data.float64 != b->data.float64;

        case EAST_VAL_STRING:
            return a->data.string.len != b->data.string.len ||
                   memcmp(a->data.string.data, b->data.string.data, a->data.string.len) != 0;

        case EAST_VAL_DATETIME:
            return a->data.datetime != b->data.datetime;

        case EAST_VAL_BLOB:
            return a->data.blob.len != b->data.blob.len ||
                   (a->data.blob.len != 0 &&
                    memcmp(a->data.blob.data, b->data.blob.data, a->data.blob.len) != 0);

        case EAST_VAL_ARRAY:
            if (a->data.array.len != b->data.array.len) return 1;
            break;

        case EAST_VAL_SET:
            /* Out of memory for a cache there is no answer to give: unequal,
             * which nothing reads past. */
            if (a->data.set.len != b->data.set.len || !east_set_sync(a) || !east_set_sync(b))
                return 1;
            break;

        case EAST_VAL_DICT:
            if (a->data.dict.len != b->data.dict.len || !east_dict_sync(a) || !east_dict_sync(b))
                return 1; /* as for a Set */
            break;

        case EAST_VAL_STRUCT:
            if (a->data.struct_.num_fields != b->data.struct_.num_fields) return 1;
            break;

        case EAST_VAL_VARIANT:
            if (strcmp(east_variant_case_name(a), east_variant_case_name(b)) != 0) return 1;
            a = a->data.variant.value;
            b = b->data.variant.value;
            continue;

        case EAST_VAL_REF:
            break;

        case EAST_VAL_VECTOR:
            /* Sized from both: buffers of two element kinds are never equal,
             * and neither is read past its own length. */
            return a->data.vector.len != b->data.vector.len ||
                   cmp_elem_kinds(a->data.vector.elem_type, b->data.vector.elem_type) != 0 ||
                   east_elements_order(a->data.vector.data, b->data.vector.data, a->data.vector.len,
                                       elem_kind_for_type(a->data.vector.elem_type)) != 0;

        case EAST_VAL_MATRIX:
            /* rows * cols fits: east_matrix_new checked */
            return a->data.matrix.rows != b->data.matrix.rows ||
                   a->data.matrix.cols != b->data.matrix.cols ||
                   cmp_elem_kinds(a->data.matrix.elem_type, b->data.matrix.elem_type) != 0 ||
                   east_elements_order(a->data.matrix.data, b->data.matrix.data,
                                       a->data.matrix.rows * a->data.matrix.cols,
                                       elem_kind_for_type(a->data.matrix.elem_type)) != 0;

        case EAST_VAL_FUNCTION:
            /* Every function is equal to every function, as on TypeScript
             * (comparison.ts: "Functions are always considered equal"). */
            if (!unchanged) return 0;
            if (!has_program(a->data.function.compiled) || !has_program(b->data.function.compiled))
                return 1;
            break;

        case EAST_VAL_PAGED:
            return 1; /* both failed to hydrate and are not identical */
        }

        /* A tree can name one child twice at each level, and is then compared
         * in time linear in its nodes only where every pair is kept. */
        if (unchanged ? east_pair_met(w, a, b) : met_once_deep(w, a, b)) return 0;
        *pa = a;
        *pb = b;
        return EAST_PAIR_HOLDS;
    }
}

EAST_PAIR_INLINE int equal_enter(EastPairWalk *w, EastType **type, EastValue **a, EastValue **b)
{
    (void)type;
    return equal_or_unchanged(w, a, b, false);
}

static int equal_nested(EastPairWalk *w, EastType *type, EastValue *a, EastValue *b,
                        unsigned nesting)
{
    return east_pair_order(w, type, a, b, nesting, equal_enter, value_step, equal_nested);
}

bool east_value_equal(EastValue *a, EastValue *b)
{
    /* Two leaves need no walk. */
    EastType *type = NULL;
    int differ = equal_enter(NULL, &type, &a, &b);
    if (differ != EAST_PAIR_HOLDS) return !differ;
    EastPairWalk w;
    east_pair_walk_init(&w);
    differ = east_pair_within(&w, type, a, b, 0, value_step, equal_nested);
    east_pair_walk_free(&w);
    return !differ;
}

EAST_PAIR_INLINE int unchanged_enter(EastPairWalk *w, EastType **type, EastValue **a, EastValue **b)
{
    (void)type;
    return equal_or_unchanged(w, a, b, true);
}

/* The variables that a function's program captures, and what it holds in one. */
static EastValue *captures_of(const EastCompiledFn *fn)
{
    return east_struct_get_field(fn->source_ir->data.variant.value, "captures");
}

static EastValue *captured(const EastCompiledFn *fn, size_t i)
{
    EastValue *variable = captures_of(fn)->data.array.items[i]->data.variant.value;
    return env_get(fn->captures, east_struct_get_field(variable, "name")->data.string.data);
}

/* As value_step, but of two functions what each captured, then their programs,
 * which take longer to compare. */
EAST_PAIR_INLINE int unchanged_step(EastPairFrame *f, EastType **type, EastValue **a, EastValue **b)
{
    if (f->a->kind != EAST_VAL_FUNCTION) return value_step(f, type, a, b);
    const EastCompiledFn *p = f->a->data.function.compiled, *q = f->b->data.function.compiled;
    size_t i = f->next++, n = captures_of(p)->data.array.len;
    if (n != captures_of(q)->data.array.len) return 1;
    if (i >= n) return !east_ir_same(p->source_ir, q->source_ir);
    *a = captured(p, i);
    *b = captured(q, i);
    return EAST_PAIR_HOLDS;
}

static int unchanged_nested(EastPairWalk *w, EastType *type, EastValue *a, EastValue *b,
                            unsigned nesting)
{
    return east_pair_order(w, type, a, b, nesting, unchanged_enter, unchanged_step,
                           unchanged_nested);
}

bool east_value_unchanged_within(EastPairWalk *w, EastValue *a, EastValue *b)
{
    return !unchanged_nested(w, NULL, a, b, 0);
}

bool east_value_unchanged(EastValue *a, EastValue *b)
{
    EastPairWalk w;
    east_pair_walk_init(&w);
    bool same = east_value_unchanged_within(&w, a, b);
    east_pair_walk_free(&w);
    return same;
}

/* ------------------------------------------------------------------ */
/*  Total ordering                                                     */
/* ------------------------------------------------------------------ */

/*
 * Kind ordering:
 *   NULL < BOOLEAN < INTEGER < FLOAT < STRING < DATETIME < BLOB
 *   < ARRAY < SET < DICT < STRUCT < VARIANT
 * (remaining kinds are placed after VARIANT in enum order)
 */
static int kind_rank(EastValueKind k)
{
    switch (k) {
    case EAST_VAL_NULL:
        return 0;
    case EAST_VAL_BOOLEAN:
        return 1;
    case EAST_VAL_INTEGER:
        return 2;
    case EAST_VAL_FLOAT:
        return 3;
    case EAST_VAL_STRING:
        return 4;
    case EAST_VAL_DATETIME:
        return 5;
    case EAST_VAL_BLOB:
        return 6;
    case EAST_VAL_ARRAY:
        return 7;
    case EAST_VAL_SET:
        return 8;
    case EAST_VAL_DICT:
        return 9;
    case EAST_VAL_STRUCT:
        return 10;
    case EAST_VAL_VARIANT:
        return 11;
    case EAST_VAL_REF:
        return 12;
    case EAST_VAL_VECTOR:
        return 13;
    case EAST_VAL_MATRIX:
        return 14;
    case EAST_VAL_FUNCTION:
        return 15;
    case EAST_VAL_PAGED:
        return 16; /* unreachable in practice — compare unpages first */
    }
    return (int)k;
}

static int cmp_int64(int64_t a, int64_t b)
{
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

/* The order of two values, as an EastPairEnter. */
EAST_PAIR_INLINE int compare_enter(EastPairWalk *w, EastType **type, EastValue **pa, EastValue **pb)
{
    (void)type;
    EastValue *a = *pa;
    EastValue *b = *pb;
    for (;;) {
        if (a == b) return 0;
        /* Handle NULLs (C pointer null, not EAST_VAL_NULL). */
        if (!a) return -1;
        if (!b) return 1;

        /* Paged values order as the collection they page — unpage before the
         * kind ranking so eager/paged mixes compare by content. */
        a = unpaged(a);
        b = unpaged(b);
        if (a == b) return 0;

        /* Ranks differ exactly when kinds differ, so the common same-kind
         * compare skips the two rank lookups. */
        if (a->kind != b->kind) return kind_rank(a->kind) < kind_rank(b->kind) ? -1 : 1;

        switch (a->kind) {
        case EAST_VAL_NULL:
            return 0;

        case EAST_VAL_BOOLEAN: {
            /* false < true, every nonzero byte true */
            int x = bool_byte(&a->data.boolean);
            int y = bool_byte(&b->data.boolean);
            return (x > y) - (x < y);
        }

        case EAST_VAL_INTEGER:
            return cmp_int64(a->data.integer, b->data.integer);

        case EAST_VAL_FLOAT:
            return east_float_order(a->data.float64, b->data.float64);

        case EAST_VAL_STRING: {
            size_t min_len =
                a->data.string.len < b->data.string.len ? a->data.string.len : b->data.string.len;
            int c = memcmp(a->data.string.data, b->data.string.data, min_len);
            if (c != 0) return (c < 0) ? -1 : 1;
            return cmp_size(a->data.string.len, b->data.string.len);
        }

        case EAST_VAL_DATETIME:
            return cmp_int64(a->data.datetime, b->data.datetime);

        case EAST_VAL_BLOB: {
            size_t min_len =
                a->data.blob.len < b->data.blob.len ? a->data.blob.len : b->data.blob.len;
            if (min_len > 0) {
                int c = memcmp(a->data.blob.data, b->data.blob.data, min_len);
                if (c != 0) return (c < 0) ? -1 : 1;
            }
            return cmp_size(a->data.blob.len, b->data.blob.len);
        }

        case EAST_VAL_ARRAY:
        case EAST_VAL_REF:
            break;

        case EAST_VAL_SET:
            /* Out of memory for a cache, the two are ordered by identity: an
             * order east_value_equal agrees with, and nothing is read past. */
            if (!east_set_sync(a) || !east_set_sync(b)) return a < b ? -1 : 1;
            break;

        case EAST_VAL_DICT:
            if (!east_dict_sync(a) || !east_dict_sync(b)) return a < b ? -1 : 1; /* as for a Set */
            break;

        case EAST_VAL_STRUCT: {
            int c = cmp_size(a->data.struct_.num_fields, b->data.struct_.num_fields);
            if (c != 0) return c;
            break;
        }

        case EAST_VAL_VARIANT: {
            int c = strcmp(east_variant_case_name(a), east_variant_case_name(b));
            if (c != 0) return (c < 0) ? -1 : 1;
            a = a->data.variant.value;
            b = b->data.variant.value;
            continue;
        }

        case EAST_VAL_VECTOR: {
            /* By element kind (Boolean < Integer < Float, the order of their
             * type kinds), then by the first element that differs, then by
             * length: neither is read past its own. */
            size_t la = a->data.vector.len;
            size_t lb = b->data.vector.len;
            int c = cmp_elem_kinds(a->data.vector.elem_type, b->data.vector.elem_type);
            if (c == 0)
                c = east_elements_order(a->data.vector.data, b->data.vector.data, la < lb ? la : lb,
                                        elem_kind_for_type(a->data.vector.elem_type));
            return c != 0 ? c : cmp_size(la, lb);
        }

        case EAST_VAL_MATRIX: {
            int c = cmp_size(a->data.matrix.rows, b->data.matrix.rows);
            if (c != 0) return c;
            c = cmp_size(a->data.matrix.cols, b->data.matrix.cols);
            if (c != 0) return c;
            c = cmp_elem_kinds(a->data.matrix.elem_type, b->data.matrix.elem_type);
            if (c != 0) return c;
            /* rows * cols fits: east_matrix_new checked */
            return east_elements_order(a->data.matrix.data, b->data.matrix.data,
                                       a->data.matrix.rows * a->data.matrix.cols,
                                       elem_kind_for_type(a->data.matrix.elem_type));
        }

        case EAST_VAL_FUNCTION:
            return 0; /* all functions are equal (see equal_enter) */

        case EAST_VAL_PAGED:
            /* Both failed to hydrate: fall back to identity order. */
            return a < b ? -1 : 1;
        }

        if (met_once_deep(w, a, b)) return 0;
        *pa = a;
        *pb = b;
        return EAST_PAIR_HOLDS;
    }
}

static int compare_nested(EastPairWalk *w, EastType *type, EastValue *a, EastValue *b,
                          unsigned nesting)
{
    return east_pair_order(w, type, a, b, nesting, compare_enter, value_step, compare_nested);
}

int east_value_compare(EastValue *a, EastValue *b)
{
    /* Two leaves need no walk. */
    EastType *type = NULL;
    int order = compare_enter(NULL, &type, &a, &b);
    if (order != EAST_PAIR_HOLDS) return order;
    EastPairWalk w;
    east_pair_walk_init(&w);
    order = east_pair_within(&w, type, a, b, 0, value_step, compare_nested);
    east_pair_walk_free(&w);
    return order;
}

/* ------------------------------------------------------------------ */
/*  Printing                                                           */
/* ------------------------------------------------------------------ */

/* Whether the print buffer is full: east_buf_appendf has left `pos` at its
 * last byte, the terminator's. A walk stops there, so a value far larger
 * than the buffer is not walked to its end. */
static inline bool print_full(size_t buf_size, size_t pos)
{
    return pos + 1 >= buf_size;
}

/* Appends `v` printed at buf[*pos] (east_buf_appendf: cut short at the end of
 * the buffer, which stays terminated, and *pos never past its last byte). */
static void print_value(EastValue *v, char *buf, size_t buf_size, size_t *pos)
{
    if (print_full(buf_size, *pos)) return;
    if (!v) {
        east_buf_appendf(buf, buf_size, pos, "null");
        return;
    }

    switch (v->kind) {
    case EAST_VAL_NULL:
        east_buf_appendf(buf, buf_size, pos, "null");
        return;

    case EAST_VAL_BOOLEAN:
        east_buf_appendf(buf, buf_size, pos, "%s", bool_byte(&v->data.boolean) ? "true" : "false");
        return;

    case EAST_VAL_INTEGER:
        east_buf_appendf(buf, buf_size, pos, "%" PRId64, v->data.integer);
        return;

    case EAST_VAL_FLOAT: {
        char numbuf[64];
        east_fmt_double(numbuf, sizeof(numbuf), v->data.float64);
        east_buf_appendf(buf, buf_size, pos, "%s", numbuf);
        return;
    }

    case EAST_VAL_STRING: {
        east_buf_appendf(buf, buf_size, pos, "\"");
        for (size_t i = 0; i < v->data.string.len && !print_full(buf_size, *pos); i++) {
            char c = v->data.string.data[i];
            switch (c) {
            case '"':
                east_buf_appendf(buf, buf_size, pos, "\\\"");
                break;
            case '\\':
                east_buf_appendf(buf, buf_size, pos, "\\\\");
                break;
            case '\n':
                east_buf_appendf(buf, buf_size, pos, "\\n");
                break;
            case '\r':
                east_buf_appendf(buf, buf_size, pos, "\\r");
                break;
            case '\t':
                east_buf_appendf(buf, buf_size, pos, "\\t");
                break;
            default:
                if ((unsigned char)c < 0x20) {
                    east_buf_appendf(buf, buf_size, pos, "\\u%04x", (unsigned char)c);
                } else {
                    east_buf_appendf(buf, buf_size, pos, "%c", c);
                }
                break;
            }
        }
        east_buf_appendf(buf, buf_size, pos, "\"");
        return;
    }

    case EAST_VAL_DATETIME:
        east_buf_appendf(buf, buf_size, pos, "%" PRId64, v->data.datetime);
        return;

    case EAST_VAL_BLOB:
        east_buf_appendf(buf, buf_size, pos, "0x");
        for (size_t i = 0; i < v->data.blob.len && !print_full(buf_size, *pos); i++)
            east_buf_appendf(buf, buf_size, pos, "%02x", v->data.blob.data[i]);
        return;

    case EAST_VAL_ARRAY:
        east_buf_appendf(buf, buf_size, pos, "[");
        for (size_t i = 0; i < v->data.array.len && !print_full(buf_size, *pos); i++) {
            if (i > 0) east_buf_appendf(buf, buf_size, pos, ", ");
            print_value(v->data.array.items[i], buf, buf_size, pos);
        }
        east_buf_appendf(buf, buf_size, pos, "]");
        return;

    case EAST_VAL_SET:
        east_buf_appendf(buf, buf_size, pos, "{");
        /* Without its cache a large set prints no elements. */
        if (east_set_sync(v)) {
            for (size_t i = 0; i < v->data.set.len && !print_full(buf_size, *pos); i++) {
                if (i > 0) east_buf_appendf(buf, buf_size, pos, ", ");
                print_value(v->data.set.items[i], buf, buf_size, pos);
            }
        }
        east_buf_appendf(buf, buf_size, pos, "}");
        return;

    case EAST_VAL_DICT:
        east_buf_appendf(buf, buf_size, pos, "{");
        if (east_dict_sync(v)) { /* as for a Set */
            for (size_t i = 0; i < v->data.dict.len && !print_full(buf_size, *pos); i++) {
                if (i > 0) east_buf_appendf(buf, buf_size, pos, ", ");
                print_value(v->data.dict.keys[i], buf, buf_size, pos);
                east_buf_appendf(buf, buf_size, pos, ": ");
                print_value(v->data.dict.values[i], buf, buf_size, pos);
            }
        }
        east_buf_appendf(buf, buf_size, pos, "}");
        return;

    case EAST_VAL_STRUCT:
        east_buf_appendf(buf, buf_size, pos, "{");
        for (size_t i = 0; i < v->data.struct_.num_fields && !print_full(buf_size, *pos); i++) {
            if (i > 0) east_buf_appendf(buf, buf_size, pos, ", ");
            east_buf_appendf(buf, buf_size, pos, "%s: ", east_struct_field_name(v, i));
            print_value(v->data.struct_.field_values[i], buf, buf_size, pos);
        }
        east_buf_appendf(buf, buf_size, pos, "}");
        return;

    case EAST_VAL_VARIANT:
        east_buf_appendf(buf, buf_size, pos, ".%s", east_variant_case_name(v));
        if (v->data.variant.value && v->data.variant.value->kind != EAST_VAL_NULL) {
            east_buf_appendf(buf, buf_size, pos, " ");
            print_value(v->data.variant.value, buf, buf_size, pos);
        }
        return;

    case EAST_VAL_REF:
        east_buf_appendf(buf, buf_size, pos, "ref(");
        print_value(v->data.ref.value, buf, buf_size, pos);
        east_buf_appendf(buf, buf_size, pos, ")");
        return;

    case EAST_VAL_VECTOR: {
        east_buf_appendf(buf, buf_size, pos, "[");
        size_t n = v->data.vector.len;
        EastType *et = v->data.vector.elem_type;
        for (size_t i = 0; i < n && !print_full(buf_size, *pos); i++) {
            if (i > 0) east_buf_appendf(buf, buf_size, pos, ", ");
            if (et && et->kind == EAST_TYPE_INTEGER) {
                int64_t *arr = (int64_t *)v->data.vector.data;
                east_buf_appendf(buf, buf_size, pos, "%" PRId64, arr[i]);
            } else if (et && et->kind == EAST_TYPE_BOOLEAN) {
                bool *arr = (bool *)v->data.vector.data;
                east_buf_appendf(buf, buf_size, pos, "%s", bool_byte(&arr[i]) ? "true" : "false");
            } else {
                double *arr = (double *)v->data.vector.data;
                char nb[64];
                east_fmt_double(nb, sizeof(nb), arr[i]);
                east_buf_appendf(buf, buf_size, pos, "%s", nb);
            }
        }
        east_buf_appendf(buf, buf_size, pos, "]");
        return;
    }

    case EAST_VAL_MATRIX: {
        size_t rows = v->data.matrix.rows;
        size_t cols = v->data.matrix.cols;
        EastType *et = v->data.matrix.elem_type;
        east_buf_appendf(buf, buf_size, pos, "[");
        for (size_t r = 0; r < rows && !print_full(buf_size, *pos); r++) {
            if (r > 0) east_buf_appendf(buf, buf_size, pos, ", ");
            east_buf_appendf(buf, buf_size, pos, "[");
            for (size_t c = 0; c < cols && !print_full(buf_size, *pos); c++) {
                if (c > 0) east_buf_appendf(buf, buf_size, pos, ", ");
                size_t idx = r * cols + c;
                if (et && et->kind == EAST_TYPE_INTEGER) {
                    int64_t *arr = (int64_t *)v->data.matrix.data;
                    east_buf_appendf(buf, buf_size, pos, "%" PRId64, arr[idx]);
                } else if (et && et->kind == EAST_TYPE_BOOLEAN) {
                    bool *arr = (bool *)v->data.matrix.data;
                    east_buf_appendf(buf, buf_size, pos, "%s",
                                     bool_byte(&arr[idx]) ? "true" : "false");
                } else {
                    double *arr = (double *)v->data.matrix.data;
                    char nb[64];
                    east_fmt_double(nb, sizeof(nb), arr[idx]);
                    east_buf_appendf(buf, buf_size, pos, "%s", nb);
                }
            }
            east_buf_appendf(buf, buf_size, pos, "]");
        }
        east_buf_appendf(buf, buf_size, pos, "]");
        return;
    }

    case EAST_VAL_FUNCTION:
        east_buf_appendf(buf, buf_size, pos, "<function>");
        return;

    case EAST_VAL_PAGED: {
        EastValue *h = east_paged_hydrated(v);
        if (h)
            print_value(h, buf, buf_size, pos);
        else
            east_buf_appendf(buf, buf_size, pos, "<paged>");
        return;
    }
    }
}

int east_value_print(EastValue *v, char *buf, size_t buf_size)
{
    size_t pos = 0;
    if (!buf) buf_size = 0;
    if (buf_size > 0) buf[0] = '\0';
    print_value(v, buf, buf_size, &pos);
    return pos > (size_t)INT_MAX ? INT_MAX : (int)pos;
}

/* ------------------------------------------------------------------ */
/*  Kind name helper                                                   */
/* ------------------------------------------------------------------ */

const char *east_value_kind_name(EastValueKind kind)
{
    switch (kind) {
    case EAST_VAL_NULL:
        return "Null";
    case EAST_VAL_BOOLEAN:
        return "Boolean";
    case EAST_VAL_INTEGER:
        return "Integer";
    case EAST_VAL_FLOAT:
        return "Float";
    case EAST_VAL_STRING:
        return "String";
    case EAST_VAL_DATETIME:
        return "DateTime";
    case EAST_VAL_BLOB:
        return "Blob";
    case EAST_VAL_ARRAY:
        return "Array";
    case EAST_VAL_SET:
        return "Set";
    case EAST_VAL_DICT:
        return "Dict";
    case EAST_VAL_STRUCT:
        return "Struct";
    case EAST_VAL_VARIANT:
        return "Variant";
    case EAST_VAL_REF:
        return "Ref";
    case EAST_VAL_VECTOR:
        return "Vector";
    case EAST_VAL_MATRIX:
        return "Matrix";
    case EAST_VAL_FUNCTION:
        return "Function";
    case EAST_VAL_PAGED:
        return "Paged";
    }
    return "Unknown";
}
