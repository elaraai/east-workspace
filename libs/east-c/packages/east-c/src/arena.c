#include "east/arena.h"

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

bool east_memory_refusal_noted = false;

void east_memory_refuse(void)
{
    __atomic_store_n(&east_memory_refusal_noted, true, __ATOMIC_RELAXED);
}

/* What an allocator gave for `size` bytes, a refusal noted. None at all may be
 * answered with NULL, which refuses nothing. */
static inline void *had(void *ptr, size_t size)
{
    if (!ptr && size > 0) east_memory_refuse();
    return ptr;
}

void *east_alloc(size_t size)
{
    return had(malloc(size), size);
}

void *east_calloc(size_t count, size_t size)
{
    return had(calloc(count, size), count > 0 ? size : 0);
}

void *east_realloc(void *ptr, size_t old_size, size_t new_size)
{
    (void)old_size;
    return had(realloc(ptr, new_size), new_size);
}

char *east_strdup(const char *s)
{
    if (!s) return NULL;
    return had(strdup(s), 1);
}

char *east_strndup(const char *s, size_t n)
{
    if (!s) return NULL;
    /* Reads no further than `n` bytes: `s` need not be terminated within
     * them (a slice of a mapped file). */
    const char *end = memchr(s, '\0', n);
    size_t len = end ? (size_t)(end - s) : n;
    if (len == SIZE_MAX) return NULL;
    char *p = east_alloc(len + 1);
    if (p) {
        memcpy(p, s, len);
        p[len] = '\0';
    }
    return p;
}

void east_free(void *ptr)
{
    free(ptr);
}
