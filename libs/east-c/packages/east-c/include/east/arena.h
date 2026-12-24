#ifndef EAST_ARENA_H
#define EAST_ARENA_H

#include "compat.h" /* __atomic_* on MSVC */
#include "types.h"  /* EAST_DATA */

#include <stdbool.h>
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

/*
 * Memory refused.
 *
 * Every allocation above that is refused gives NULL, and is noted here too,
 * because not everyone who asks can pass a NULL on: what adds to an Array, a
 * Set or a Dict, or binds a name, returns nothing, and leaves out what it could
 * not hold. So whoever runs East code takes the note before it lets a result
 * out — after each builtin (east_builtin_invoke), before each platform call,
 * at the end of each call — and one that was taken fails with "out of memory"
 * where it would have answered as if the lost element had not been there.
 *
 * A failure that is reported takes the note with it: the reason read for it
 * (east_builtin_get_error) is then "out of memory", and memory refused to a
 * decode that failed never fails the program that runs next.
 *
 * One flag for the process, as the values' own allocator (value_slab.h) is:
 * one thread runs East at a time. It is read and written atomically for the
 * threads an encoder compresses on.
 */
extern EAST_DATA bool east_memory_refusal_noted; /* read through east_memory_take_refusal */

/* Notes one: for a size that cannot be represented, which no allocator is
 * asked for. */
void east_memory_refuse(void);

/* Whether one was noted since the last was taken or reported; none is after. */
static inline bool east_memory_take_refusal(void)
{
    if (!__atomic_load_n(&east_memory_refusal_noted, __ATOMIC_RELAXED)) return false;
    __atomic_store_n(&east_memory_refusal_noted, false, __ATOMIC_RELAXED);
    return true;
}

#endif
