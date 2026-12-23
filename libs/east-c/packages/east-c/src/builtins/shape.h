/*
 * What the Vector and Matrix builtins say about a size they cannot make.
 * Private to the builtins.
 */
#ifndef EAST_BUILTINS_SHAPE_H
#define EAST_BUILTINS_SHAPE_H

#include "east/builtins.h"
#include "east/values.h"
#include <stdio.h>

/* A vector, matrix or array constructor that gave NULL — a size it cannot
 * represent, or memory it could not have — fails the builtin: "<what> too
 * large". Returns NULL for the builtin to return. */
static inline EastValue *east_shape_too_large(const char *what)
{
    char msg[64];
    snprintf(msg, sizeof msg, "%s too large", what);
    east_builtin_error(msg);
    return NULL;
}

/* A negative length fails as TypeScript's typed array constructor fails for
 * it: "Invalid typed array length: <length>", the length as JavaScript prints
 * the Number it computed. */
static inline void east_shape_invalid_length(double length)
{
    char num[40];
    char msg[80];
    east_fmt_double(num, sizeof num, length);
    snprintf(msg, sizeof msg, "Invalid typed array length: %s", num);
    east_builtin_error(msg);
}

#endif
