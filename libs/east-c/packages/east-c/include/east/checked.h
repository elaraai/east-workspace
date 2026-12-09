/*
 * Sizes that are checked before they are used, growth that leaves a block
 * whole when it fails, and formatting that never writes past its buffer.
 *
 * Every count multiplied by an element size, every block grown by a
 * realloc, every heap string formatted and every running offset into a
 * fixed buffer goes through one of these, so a size that cannot be
 * represented or an allocation that fails becomes a NULL or a false the
 * caller can act on — never a wrapped size, a lost block or a pointer past
 * the end.
 *
 * The allocations are east_alloc / east_calloc / east_realloc
 * (include/east/arena.h): what these hand back is freed with east_free.
 */
#ifndef EAST_CHECKED_H
#define EAST_CHECKED_H

#include "compat.h" /* EAST_PRINTF_FMT */

#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* `a * b` into *out, or false — *out untouched — when the product does not
 * fit a size_t. Inline: it guards allocation sizes on value construction,
 * where it costs one multiply and one branch. */
static inline bool east_size_mul(size_t a, size_t b, size_t *out)
{
#if defined(__GNUC__) || defined(__clang__)
    size_t product;
    if (__builtin_mul_overflow(a, b, &product)) return false;
    *out = product;
    return true;
#else
    if (b != 0 && a > SIZE_MAX / b) return false;
    *out = a * b;
    return true;
#endif
}

/* `a + b` into *out, or false — *out untouched — when the sum does not fit a
 * size_t. */
static inline bool east_size_add(size_t a, size_t b, size_t *out)
{
#if defined(__GNUC__) || defined(__clang__)
    size_t sum;
    if (__builtin_add_overflow(a, b, &sum)) return false;
    *out = sum;
    return true;
#else
    if (a > SIZE_MAX - b) return false;
    *out = a + b;
    return true;
#endif
}

/* A block for `count` elements of `elem_size` bytes, uninitialised; NULL when
 * the byte size does not fit a size_t or the allocation fails. A zero count
 * (or size) gives a valid minimal block, so NULL always means failure. */
void *east_alloc_array(size_t count, size_t elem_size);

/* east_alloc_array, zero-filled. */
void *east_calloc_array(size_t count, size_t elem_size);

/* Makes *block hold at least `need` elements of `elem_size` bytes. Nothing is
 * done when *cap already does. Otherwise the capacity grows geometrically —
 * exactly `need` when *cap is 0, doubling from *cap after that, and `need`
 * itself when doubling would not fit — and the elements already held are
 * kept. False when the bytes do not fit a size_t or the allocation fails,
 * with *block and *cap exactly as they were: the old block stays valid and
 * still the caller's.
 *
 * Pass the address of a `void *` and copy it back, never a cast `T **`:
 *     void *grown = items; size_t cap = n_cap;
 *     if (!east_grow(&grown, &cap, len + 1, sizeof *items)) return false;
 *     items = grown; n_cap = cap; */
bool east_grow(void **block, size_t *cap, size_t need, size_t elem_size);

/* A heap string holding `fmt` formatted, sized exactly for the text; NULL
 * when formatting or the allocation fails. Free with east_free. */
char *east_strfmt(const char *fmt, ...) EAST_PRINTF_FMT(1, 2);

/* east_strfmt over a va_list, which it consumes as vsnprintf does. */
char *east_vstrfmt(const char *fmt, va_list ap) EAST_PRINTF_FMT(1, 0);

/* Appends `fmt` formatted at buf[*off]. Never writes at or past buf[cap],
 * always leaves `buf` NUL-terminated, and leaves *off at most `cap - 1`, at
 * the terminator — so a running offset can never pass the end, and text that
 * does not fit is cut short. A *off already past `cap - 1` is brought back to
 * it. With `cap` 0 nothing is written. */
void east_buf_appendf(char *buf, size_t cap, size_t *off, const char *fmt, ...)
    EAST_PRINTF_FMT(4, 5);

#endif /* EAST_CHECKED_H */
