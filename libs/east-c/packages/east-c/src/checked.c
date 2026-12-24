/*
 * Checked sizes, growth and formatting — see include/east/checked.h.
 */

#include "east/checked.h"
#include "east/arena.h"

#include <stdio.h>
#include <string.h>

void *east_alloc_array(size_t count, size_t elem_size)
{
    size_t bytes;
    if (!east_size_mul(count, elem_size, &bytes)) {
        east_memory_refuse();
        return NULL;
    }
    return east_alloc(bytes ? bytes : 1);
}

void *east_calloc_array(size_t count, size_t elem_size)
{
    size_t bytes;
    if (!east_size_mul(count, elem_size, &bytes)) {
        east_memory_refuse();
        return NULL;
    }
    return bytes ? east_calloc(count, elem_size) : east_calloc(1, 1);
}

bool east_grow(void **block, size_t *cap, size_t need, size_t elem_size)
{
    size_t old_cap = *cap;
    if (need <= old_cap) return true;
    size_t new_cap = old_cap ? old_cap : need;
    while (new_cap < need) {
        size_t doubled;
        if (!east_size_mul(new_cap, 2, &doubled)) {
            new_cap = need;
            break;
        }
        new_cap = doubled;
    }
    size_t bytes;
    if (!east_size_mul(new_cap, elem_size, &bytes)) {
        /* Doubling past what fits: ask for exactly what is needed. */
        if (new_cap == need || !east_size_mul(need, elem_size, &bytes)) {
            east_memory_refuse();
            return false;
        }
        new_cap = need;
    }
    size_t old_bytes = old_cap * elem_size; /* held already, so it fits */
    void *grown = east_realloc(*block, old_bytes, bytes ? bytes : 1);
    if (!grown) return false;
    *block = grown;
    *cap = new_cap;
    return true;
}

char *east_vstrfmt(const char *fmt, va_list ap)
{
    va_list again;
    va_copy(again, ap);
    int n = vsnprintf(NULL, 0, fmt, ap);
    char *out = n >= 0 ? east_alloc((size_t)n + 1) : NULL;
    if (out && vsnprintf(out, (size_t)n + 1, fmt, again) != n) {
        east_free(out);
        out = NULL;
    }
    va_end(again);
    return out;
}

char *east_strfmt(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    char *out = east_vstrfmt(fmt, ap);
    va_end(ap);
    return out;
}

void east_buf_appendf(char *buf, size_t cap, size_t *off, const char *fmt, ...)
{
    if (!buf || cap == 0) return;
    size_t at = *off < cap - 1 ? *off : cap - 1;
    size_t room = cap - at; /* at least 1: the terminator's byte */
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(buf + at, room, fmt, ap);
    va_end(ap);
    if (n < 0) {
        buf[at] = '\0';
        *off = at;
        return;
    }
    *off = (size_t)n < room ? at + (size_t)n : cap - 1;
    buf[*off] = '\0';
}
