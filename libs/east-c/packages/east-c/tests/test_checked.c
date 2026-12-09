/*
 * Checked sizes gate: the helpers in include/east/checked.h, which every
 * allocation size, growth and formatted write in the core goes through, and
 * the atomic operations compat.h maps for MSVC, at the widths the runtime
 * uses them on.
 *
 * A size that does not fit is a false or a NULL with nothing changed; a zero
 * count is a valid block; growth that cannot be had leaves the old block
 * whole; a formatted heap string is sized to its text; an append never
 * passes its buffer and always leaves it terminated. The atomics are read
 * and written at their full width — a 32-bit count above 255 reads as
 * itself — which on Windows is the MSVC mapping and elsewhere the compiler's
 * own builtins.
 */
#include <east/arena.h>
#include <east/checked.h>
#include <east/compat.h>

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

static void test_size_mul_add(void)
{
    size_t out = 7;
    CHECK(east_size_mul(3, 4, &out) && out == 12, "3 * 4 is 12");
    CHECK(east_size_mul(0, SIZE_MAX, &out) && out == 0, "0 * SIZE_MAX is 0");
    CHECK(east_size_mul(SIZE_MAX, 1, &out) && out == SIZE_MAX, "SIZE_MAX * 1 fits");
    out = 7;
    CHECK(!east_size_mul(SIZE_MAX, 2, &out) && out == 7, "SIZE_MAX * 2 is refused, out untouched");
    CHECK(!east_size_mul(SIZE_MAX / 2 + 1, 2, &out) && out == 7,
          "one past half of SIZE_MAX, doubled, is refused");
    CHECK(!east_size_mul((size_t)1 << (sizeof(size_t) * 4), (size_t)1 << (sizeof(size_t) * 4),
                         &out) &&
              out == 7,
          "two half-width powers of two overflow");

    CHECK(east_size_add(SIZE_MAX, 0, &out) && out == SIZE_MAX, "SIZE_MAX + 0 fits");
    CHECK(east_size_add(SIZE_MAX - 1, 1, &out) && out == SIZE_MAX, "SIZE_MAX - 1 + 1 fits");
    out = 7;
    CHECK(!east_size_add(SIZE_MAX, 1, &out) && out == 7, "SIZE_MAX + 1 is refused, out untouched");
    CHECK(!east_size_add(1, SIZE_MAX, &out) && out == 7, "1 + SIZE_MAX is refused");
}

static void test_alloc_array(void)
{
    void *zero = east_alloc_array(0, 8);
    CHECK(zero != NULL, "a zero count is a valid block, never NULL");
    east_free(zero);
    zero = east_alloc_array(8, 0);
    CHECK(zero != NULL, "a zero element size is a valid block");
    east_free(zero);
    CHECK(east_alloc_array(SIZE_MAX, 2) == NULL, "a byte size past SIZE_MAX is refused");
    CHECK(east_alloc_array(SIZE_MAX / 8 + 1, 8) == NULL, "count * 8 one past SIZE_MAX is refused");

    int64_t *ints = east_alloc_array(16, sizeof(int64_t));
    CHECK(ints != NULL, "16 integers");
    if (ints) {
        for (int i = 0; i < 16; i++)
            ints[i] = i;
        CHECK(ints[15] == 15, "the block holds what is written");
    }
    east_free(ints);

    unsigned char *zeroed = east_calloc_array(64, 4);
    CHECK(zeroed != NULL, "a zeroed block");
    bool all_zero = zeroed != NULL;
    for (size_t i = 0; zeroed && i < 256; i++)
        all_zero = all_zero && zeroed[i] == 0;
    CHECK(all_zero, "every byte of it is zero");
    east_free(zeroed);
    zero = east_calloc_array(0, 0);
    CHECK(zero != NULL, "a zeroed zero count is a valid block");
    east_free(zero);
    CHECK(east_calloc_array(SIZE_MAX / 4 + 1, 4) == NULL, "a zeroed overflow is refused");
}

static void test_grow(void)
{
    void *block = NULL;
    size_t cap = 0;
    CHECK(east_grow(&block, &cap, 3, sizeof(int)) && block && cap == 3,
          "the first growth is exactly what is needed (cap %zu)", cap);
    int *ints = block;
    if (!ints) return;
    ints[0] = 10;
    ints[1] = 11;
    ints[2] = 12;

    void *before = block;
    CHECK(east_grow(&block, &cap, 2, sizeof(int)) && block == before && cap == 3,
          "room already there changes nothing");
    CHECK(east_grow(&block, &cap, 4, sizeof(int)) && cap == 6, "past it, the capacity doubles");
    ints = block;
    CHECK(ints[0] == 10 && ints[1] == 11 && ints[2] == 12, "the elements held are kept");
    CHECK(east_grow(&block, &cap, 100, sizeof(int)) && cap == 192,
          "doubling until it holds what is needed (cap %zu)", cap);
    ints = block;
    ints[99] = 99;

    before = block;
    size_t cap_before = cap;
    CHECK(!east_grow(&block, &cap, SIZE_MAX, sizeof(int)), "a byte size past SIZE_MAX is refused");
    CHECK(block == before && cap == cap_before, "and the block and capacity are as they were");
    ints = block;
    CHECK(ints[0] == 10 && ints[99] == 99, "the old block is still whole and the caller's");
    east_free(block);

    /* Doubling past SIZE_MAX falls back to exactly what is needed. */
    block = NULL;
    cap = 0;
    CHECK(east_grow(&block, &cap, 1, 1) && cap == 1, "one byte");
    size_t need = SIZE_MAX / 2 + 2;
    cap = SIZE_MAX / 2 + 1; /* pretend: the next doubling would not fit */
    size_t probe = cap;
    void *kept = block;
    CHECK(!east_grow(&block, &cap, need, 2) && cap == probe && block == kept,
          "a need whose bytes do not fit is refused even after the fallback");
    east_free(block);
}

static void test_strfmt(void)
{
    char *s = east_strfmt("%s-%d", "ab", 42);
    CHECK(s && strcmp(s, "ab-42") == 0, "formats the text");
    east_free(s);

    char big[1001];
    memset(big, 'x', 1000);
    big[1000] = '\0';
    s = east_strfmt("[%s]", big);
    CHECK(s && strlen(s) == 1002 && s[0] == '[' && s[1001] == ']',
          "a text longer than any fixed buffer is sized exactly");
    east_free(s);

    s = east_strfmt("%s", "");
    CHECK(s && s[0] == '\0', "the empty text is an empty string, not NULL");
    east_free(s);
}

static void test_buf_appendf(void)
{
    /* Eight bytes of buffer, with bytes past it that must never change. */
    struct {
        char buf[8];
        char canary[8];
    } b;
    memset(&b, '#', sizeof b);
    size_t off = 0;
    east_buf_appendf(b.buf, sizeof b.buf, &off, "%s", "abc");
    CHECK(off == 3 && strcmp(b.buf, "abc") == 0, "appends at the offset (off %zu)", off);
    east_buf_appendf(b.buf, sizeof b.buf, &off, "%s%d", "defghij", 12345);
    CHECK(off == 7 && strcmp(b.buf, "abcdefg") == 0, "cut short at the last byte (off %zu)", off);
    east_buf_appendf(b.buf, sizeof b.buf, &off, "more");
    CHECK(off == 7 && strcmp(b.buf, "abcdefg") == 0, "a full buffer takes nothing more");
    bool canary = true;
    for (size_t i = 0; i < sizeof b.canary; i++)
        canary = canary && b.canary[i] == '#';
    CHECK(canary, "nothing is written past the buffer");

    off = 1000;
    east_buf_appendf(b.buf, sizeof b.buf, &off, "z");
    CHECK(off == 7 && b.buf[7] == '\0', "an offset past the end is brought back to the last byte");

    char one[1] = {'q'};
    off = 0;
    east_buf_appendf(one, sizeof one, &off, "%s", "anything");
    CHECK(off == 0 && one[0] == '\0', "a one-byte buffer holds only the terminator");

    char none[1] = {'q'};
    off = 0;
    east_buf_appendf(none, 0, &off, "%s", "anything");
    CHECK(off == 0 && none[0] == 'q', "a zero capacity writes nothing");
}

static void test_strndup(void)
{
    /* Four bytes with no terminator among them: the copy reads no further. */
    char *bytes = malloc(4);
    if (!bytes) {
        CHECK(false, "out of memory");
        return;
    }
    memcpy(bytes, "abcd", 4);
    char *copy = east_strndup(bytes, 4);
    CHECK(copy && strcmp(copy, "abcd") == 0, "a slice with no terminator is copied whole");
    east_free(copy);
    copy = east_strndup(bytes, 2);
    CHECK(copy && strcmp(copy, "ab") == 0, "and cut at n");
    east_free(copy);
    free(bytes);
    copy = east_strndup("xy", 10);
    CHECK(copy && strcmp(copy, "xy") == 0, "a terminator before n ends the copy");
    east_free(copy);
    copy = east_strndup("xy", 0);
    CHECK(copy && copy[0] == '\0', "n of 0 is the empty string");
    east_free(copy);
}

static void test_atomic_widths(void)
{
    /* A reference count is a 32-bit int: read whole, never its low byte. */
    int count = 257;
    CHECK(__atomic_load_n(&count, __ATOMIC_ACQUIRE) == 257, "257 reads as 257, not 1");
    count = 0x12345678;
    CHECK(__atomic_load_n(&count, __ATOMIC_RELAXED) == 0x12345678, "every byte of the count");
    count = -1;
    CHECK(__atomic_load_n(&count, __ATOMIC_RELAXED) == -1, "a negative count stays negative");
    count = 255;
    CHECK(__atomic_add_fetch(&count, 1, __ATOMIC_RELAXED) == 256, "255 + 1 is 256");
    CHECK(__atomic_sub_fetch(&count, 2, __ATOMIC_ACQ_REL) == 254, "256 - 2 is 254");
    __atomic_store_n(&count, 70000, __ATOMIC_RELEASE);
    CHECK(count == 70000, "a 32-bit store writes every byte");

    /* The type memo is an 8-bit flag. */
    uint8_t flag = 200;
    CHECK(__atomic_load_n(&flag, __ATOMIC_RELAXED) == 200, "an 8-bit flag reads unsigned");
    __atomic_store_n(&flag, 2, __ATOMIC_RELAXED);
    CHECK(flag == 2, "an 8-bit store");
    struct {
        uint8_t flag;
        uint8_t next;
    } pair = {0, 0x5a};
    __atomic_store_n(&pair.flag, 1, __ATOMIC_RELAXED);
    CHECK(pair.flag == 1 && pair.next == 0x5a, "an 8-bit store leaves the next byte alone");
}

int main(void)
{
    test_size_mul_add();
    test_alloc_array();
    test_grow();
    test_strfmt();
    test_buf_appendf();
    test_strndup();
    test_atomic_widths();
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("checked sizes gate: all checks passed\n");
    return 0;
}
