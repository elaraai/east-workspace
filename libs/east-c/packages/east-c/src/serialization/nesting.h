/*
 * How deeply a value may nest in East's text forms.
 *
 * One definition for every reader and writer of East text and JSON. A value
 * nested deeper is refused rather than recursed into, so no text can exhaust
 * the C stack, and none is written deeper than it can be read back.
 */
#ifndef EAST_NESTING_H
#define EAST_NESTING_H

/* The most levels a value read or written as text may nest. TypeScript's JSON
 * reader holds a document to the same bound (json_reader.ts MAX_DEPTH), and
 * json.c's JSON_MAX_DEPTH is this one. In East text every value, a scalar
 * included, is one level, and a Recursive wrapper none; json.c counts levels
 * as its own comments say. */
#define EAST_TEXT_MAX_DEPTH 2048

#endif
