#ifndef EAST_ARENA_H
#define EAST_ARENA_H

#include <stddef.h>

/*
 * Allocation wrappers.
 *
 * Previously these routed through an arena allocator; now they are thin
 * wrappers around the standard C allocator.  The interface is kept so that
 * call sites throughout the codebase do not need to change.
 */

void *east_alloc(size_t size);
void *east_calloc(size_t count, size_t size);
void *east_realloc(void *ptr, size_t old_size, size_t new_size);
char *east_strdup(const char *s);
/* A copy of the first `n` bytes of `s`, or of `s` up to its terminator when
 * that comes first. Reads no byte past `s + n`, so `s` need not be
 * terminated. NULL when `s` is NULL or memory cannot be had. */
char *east_strndup(const char *s, size_t n);
void east_free(void *ptr);

#endif
