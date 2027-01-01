/*
 * The type parameters a builtin's factory reads. Private to the builtins.
 */
#ifndef EAST_BUILTINS_TYPE_PARAMS_H
#define EAST_BUILTINS_TYPE_PARAMS_H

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

#endif
