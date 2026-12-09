#include "east/arena.h"

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

void *east_alloc(size_t size)
{
    return malloc(size);
}

void *east_calloc(size_t count, size_t size)
{
    return calloc(count, size);
}

void *east_realloc(void *ptr, size_t old_size, size_t new_size)
{
    (void)old_size;
    return realloc(ptr, new_size);
}

char *east_strdup(const char *s)
{
    if (!s) return NULL;
    return strdup(s);
}

char *east_strndup(const char *s, size_t n)
{
    if (!s) return NULL;
    /* Reads no further than `n` bytes: `s` need not be terminated within
     * them (a slice of a mapped file). */
    const char *end = memchr(s, '\0', n);
    size_t len = end ? (size_t)(end - s) : n;
    if (len == SIZE_MAX) return NULL;
    char *p = malloc(len + 1);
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
