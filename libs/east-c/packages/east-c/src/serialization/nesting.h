/*
 * How deeply a value may nest in East's text forms.
 *
 * One definition for every reader and writer of East text and JSON. A value
 * nested deeper is refused rather than recursed into, so no text can exhaust
 * the C stack, and none is written deeper than it can be read back.
 */
#ifndef EAST_NESTING_H
#define EAST_NESTING_H

#include "east/builtins.h"

#include <stdbool.h>
#include <stddef.h>

/* The most levels a value read or written as text may nest. TypeScript's JSON
 * reader holds a document to the same bound (json_reader.ts MAX_DEPTH), and
 * json.c's JSON_MAX_DEPTH is this one. In East text every value, a scalar
 * included, is one level, and a Recursive wrapper none; json.c counts levels
 * as its own comments say. */
#define EAST_TEXT_MAX_DEPTH 2048

/* Whether a writer may go a level below `depth`; when not, why is posted. */
static inline bool east_text_may_nest(size_t depth)
{
    if (depth < EAST_TEXT_MAX_DEPTH) return true;
    east_builtin_error("the value is nested too deeply");
    return false;
}

#endif
