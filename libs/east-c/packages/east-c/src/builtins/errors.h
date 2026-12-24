/*
 * The errors of builtins that say more than one fixed text. Private to east-c.
 */
#ifndef EAST_BUILTIN_ERRORS_H
#define EAST_BUILTIN_ERRORS_H

#include "east/types.h"
#include "east/values.h"

/* Posts "<what> <value>", the value of type `type` printed in full as East
 * text, as TypeScript's messages print one. */
void east_builtin_error_value(const char *what, EastValue *value, EastType *type);

/* Posts "<what>: <why>", where `why` is the error posted by what failed, or
 * `what` alone when it posted none. An error an earlier call left behind reads
 * as this one's, so the caller clears it (east_builtin_get_error) before the
 * call that may fail. */
void east_builtin_error_why(const char *what);

#endif /* EAST_BUILTIN_ERRORS_H */
