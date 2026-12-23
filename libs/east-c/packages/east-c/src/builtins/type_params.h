/*
 * The type parameters a builtin's factory reads, and the arguments a builtin
 * TypeScript's table does not hold checks for itself. Private to the
 * builtins.
 */
#ifndef EAST_BUILTINS_TYPE_PARAMS_H
#define EAST_BUILTINS_TYPE_PARAMS_H

#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include <stdbool.h>
#include <stddef.h>

/* A factory that reads type parameters takes exactly as many as TypeScript's
 * builtin table gives that builtin (`type_parameters` in
 * libs/east/src/builtins.ts) and refuses any other count before it reads
 * one: it gives no implementation, and the evaluator fails the call as it
 * fails an unknown builtin. One comparison where the factory runs, nothing
 * in the builtin. */
#define EAST_TYPE_PARAMS(ntp, count)                                                               \
    do {                                                                                           \
        if ((ntp) != (count)) return NULL;                                                         \
    } while (0)

/* A compile checks a Builtin node's argument count against TypeScript's table
 * (compiler.c, BUILTIN_ARITY), so a builtin in it is always handed as many as
 * it reads. One the table does not hold — east-c's own — checks the count it
 * was handed itself: false, with the TypeScript analyzer's words posted, when
 * it is not `want`. One comparison per call. */
static inline bool east_builtin_arg_count(const char *name, size_t got, size_t want)
{
    if (got == want) return true;
    char *why =
        east_strfmt("Builtin function '%s' expects %zu arguments, but got %zu", name, want, got);
    east_builtin_error(why ? why : "out of memory");
    east_free(why);
    return false;
}

#endif
