/*
 * What a comparison of two values keeps on the heap: the frames it walks by
 * once they nest deep, and the pairs of containers it has met past the first
 * few; and the order of the elements two Vectors or Matrices hold
 * (pair_walk.h).
 */
#include "pair_walk.h"
#include "cold_path.h"

#include <string.h>

#define FRAMES_MIN 64
#define MET_TABLE_MIN 64

EAST_COLD_PATH bool east_pair_walk_grow(EastPairWalk *w)
{
    if (w->frames && w->cap > SIZE_MAX / 2 / sizeof(EastPairFrame)) return false;
    size_t cap = w->frames ? w->cap * 2 : FRAMES_MIN;
    EastPairFrame *frames = realloc(w->frames, cap * sizeof(EastPairFrame));
    if (!frames) return false;
    if (!w->frames) w->len = 0;
    w->frames = frames;
    w->cap = cap;
    return true;
}

/* splitmix64's finaliser over the two pointers. */
size_t east_pair_hash(const EastValue *a, const EastValue *b)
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
static void met_table_put(EastPair *table, size_t cap, EastPair pair)
{
    size_t mask = cap - 1;
    size_t i = east_pair_hash(pair.a, pair.b) & mask;
    while (table[i].a)
        i = (i + 1) & mask;
    table[i] = pair;
}

/* Doubles the table, or makes its first, the pairs it holds moved over.
 * False when out of memory, the table as it was. */
static bool met_table_grow(EastPairsMet *met)
{
    if (!met->table) {
        met->table_len = 0;
        met->table_cap = 0;
    }
    if (met->table_cap > SIZE_MAX / 2 / sizeof(EastPair)) return false;
    size_t cap = met->table ? met->table_cap * 2 : MET_TABLE_MIN;
    EastPair *table = calloc(cap, sizeof(EastPair));
    if (!table) return false;
    for (size_t i = 0; i < met->table_cap; i++)
        if (met->table[i].a) met_table_put(table, cap, met->table[i]);
    free(met->table);
    met->table = table;
    met->table_cap = cap;
    return true;
}

bool east_pair_met(EastPairWalk *w, EastValue *a, EastValue *b)
{
    EastPairsMet *met = &w->met;
    for (size_t i = 0; i < met->in_place_len; i++)
        if (met->in_place[i].a == a && met->in_place[i].b == b) return true;
    if (met->in_place_len < EAST_PAIR_INLINE_MET) {
        met->in_place[met->in_place_len++] = (EastPair){a, b};
        return false;
    }
    if (met->table) {
        size_t mask = met->table_cap - 1;
        for (size_t i = east_pair_hash(a, b) & mask; met->table[i].a; i = (i + 1) & mask)
            if (met->table[i].a == a && met->table[i].b == b) return true;
    }
    /* The table is kept at most half full. Short of memory to grow it, a pair
     * goes in while one slot stays empty, so every probe ends. */
    if (!met->table || (met->table_len + 1) * 2 > met->table_cap) met_table_grow(met);
    if (met->table_len + 1 >= met->table_cap) return false;
    met_table_put(met->table, met->table_cap, (EastPair){a, b});
    met->table_len++;
    return false;
}

/* ------------------------------------------------------------------ */
/*  The elements of two Vectors or Matrices                            */
/* ------------------------------------------------------------------ */

/* The high bit of each nonzero byte of `w`, every other bit clear. */
static inline uint64_t nonzero_bytes(uint64_t w)
{
    const uint64_t low7 = 0x7f7f7f7f7f7f7f7fULL;
    return (((w & low7) + low7) | w) & ~low7;
}

/* Orders the eight Boolean bytes at x and y as zero or nonzero: 0 when every
 * byte holds the same truth. */
static inline int cmp_bool_word(const unsigned char *x, const unsigned char *y)
{
    uint64_t a;
    uint64_t b;
    memcpy(&a, x, sizeof a);
    memcpy(&b, y, sizeof b);
    if (a == b) return 0;
    uint64_t differ = nonzero_bytes(a) ^ nonzero_bytes(b);
    if (differ == 0) return 0; /* only which true a byte holds differs */
#if (defined(__GNUC__) || defined(__clang__)) && defined(__BYTE_ORDER__) &&                        \
    __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
    /* The first byte in memory is the word's lowest. */
    size_t k = (size_t)__builtin_ctzll(differ) / 8;
#else
    size_t k = 0;
    while ((x[k] != 0) == (y[k] != 0))
        k++;
#endif
    return x[k] != 0 ? 1 : -1; /* the truths differ at k */
}

/* Orders two buffers of `n` Boolean bytes as zero or nonzero, so a byte that
 * is neither 0 nor 1 orders as true, and canonical bytes order as memcmp
 * orders them. Blocks of 32 bytes equal byte for byte are skipped whole; a
 * word whose bytes differ only in which true they hold is skipped by its
 * truth mask. */
static int cmp_bool_bytes(const unsigned char *x, const unsigned char *y, size_t n)
{
    size_t i = 0;
    for (; i + 32 <= n; i += 32) {
        uint64_t a[4];
        uint64_t b[4];
        memcpy(a, x + i, sizeof a);
        memcpy(b, y + i, sizeof b);
        if (((a[0] ^ b[0]) | (a[1] ^ b[1]) | (a[2] ^ b[2]) | (a[3] ^ b[3])) == 0) continue;
        for (size_t w = 0; w < 32; w += 8) {
            int c = cmp_bool_word(x + i + w, y + i + w);
            if (c != 0) return c;
        }
    }
    for (; i + 8 <= n; i += 8) {
        int c = cmp_bool_word(x + i, y + i);
        if (c != 0) return c;
    }
    for (; i < n; i++) {
        int bx = x[i] != 0;
        int by = y[i] != 0;
        if (bx != by) return bx < by ? -1 : 1;
    }
    return 0;
}

int east_elements_order(const void *a, const void *b, size_t n, EastTypeKind kind)
{
    if (n == 0) return 0;
    if (kind == EAST_TYPE_BOOLEAN) return cmp_bool_bytes(a, b, n);
    /* Both kinds are of eight bytes, and the buffers were allocated for as
     * many, so the size fits. The same bytes are the same elements, which is
     * read fastest; bytes that differ need not be, a NaN having many. */
    if (memcmp(a, b, n * sizeof(int64_t)) == 0) return 0;
    if (kind == EAST_TYPE_INTEGER) {
        const int64_t *x = a;
        const int64_t *y = b;
        size_t i = 0;
        while (x[i] == y[i])
            i++;
        return x[i] < y[i] ? -1 : 1;
    }
    const double *x = a;
    const double *y = b;
    for (size_t i = 0; i < n; i++) {
        int c = east_float_order(x[i], y[i]);
        if (c != 0) return c;
    }
    return 0;
}
