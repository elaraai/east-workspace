/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* C++-safe public JSON API for east-c:
 * - Type-driven JSON encode / decode and shared RFC 3339 parser
 * - Strict streaming EastJsonReader with structured RFC 6901 error pointers
 * - Canonical JSON Schema emission (east_json_schema_for) and i64 pattern
 *
 * Included automatically by <east/serialization.h>; C++ consumers (such as
 * east-c-datascience) can include <east/json.h> directly without pulling in
 * <east/ir.h>.
 */
#ifndef EAST_JSON_H
#define EAST_JSON_H

#ifdef __cplusplus
extern "C" {
#endif

#include "types.h"
#include "values.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

// JSON serialization
char *east_json_encode(EastValue *value, EastType *type);
EastValue *east_json_decode(const char *json, EastType *type);
// JSON decode with detailed error message (caller frees *error_out on failure)
EastValue *east_json_decode_with_error(const char *json, EastType *type, char **error_out);
// The same of `len` bytes, a NUL among them being a character no JSON holds;
// `error_out` may be NULL. The text is one JSON document, as JSON.parse takes
// it, with nothing but white space round it.
EastValue *east_json_decode_len(const char *json, size_t len, EastType *type, char **error_out);
// The same of a file's or a message's bytes: a byte-order mark before the
// document is dropped, as TypeScript's decodeJSONFor drops one. A String that
// starts with one is no JSON (east_json_decode_len), as JSON.parse has it.
EastValue *east_json_decode_bytes(const uint8_t *data, size_t len, EastType *type,
                                  char **error_out);
// Shared RFC 3339 date-time parser (UTC epoch ms in 0001..9999; 0 on success).
// With allow_missing_offset=true, timezone-less timestamps default to UTC (+00:00).
int east_json_parse_datetime_ex(const char *s, size_t len, bool allow_missing_offset,
                                int64_t *epoch_ms_out);

/* ------------------------------------------------------------------ */
/*  Strict streaming JSON reader                                       */
/* ------------------------------------------------------------------ */
/*
 * A pull reader over a document too large to decode whole. It constructs one
 * value at a time against the East type and never materialises the document,
 * so a caller that maps a file reads it at whatever residency the kernel
 * chooses rather than on the heap.
 *
 * STRICT: it accepts exactly what `jsonSchemaFor(T)` describes. An integer
 * must be a quoted decimal in i64 range with no leading zeros and no sign on
 * zero; a timestamp is any RFC 3339 date-time (what the schema's format
 * "date-time" names, read through the parser east_json_decode shares) whose
 * instant falls in years 0001..9999; a blob's hex must be lowercase; a string
 * must be well-formed UTF-8 (a malformed sequence is refused, never
 * repaired). A float parses the same under any LC_NUMERIC (east_strtod_c).
 *
 * Every refusal is "<pointer>: <message>" — an array element located by its
 * index, an object member by its name, RFC 6901-escaped — and the message is
 * word for word what east-node's reader produces: the shared compliance
 * corpus pins the text on every runtime, which is what makes a published
 * contract enforceable wherever it is read. What the reader skips past (the
 * members before a pointer target, a field the type does not model) is still
 * held to JSON's grammar and to the JSON_MAX_DEPTH nesting bound. After a
 * container opened at "", which is the whole document, nothing but white space
 * may follow; after one opened at a pointer, what follows is not examined.
 *
 * The reader BORROWS `data`: the caller keeps the bytes alive and unchanged
 * until east_json_reader_free.
 */
typedef struct EastJsonReader EastJsonReader;

/* Opens a document and descends to the RFC 6901 pointer ("" is the whole
 * document). With `enter`, steps inside the array or object named there and
 * prepares to iterate it; without, stops in front of the value so it can be
 * read whole. NULL on failure, with an allocated message in *error_out. */
EastJsonReader *east_json_reader_open(const char *data, size_t len, const char *pointer, bool enter,
                                      char **error_out);

/* As east_json_reader_open, and on failure also sets *pointer_out (when
 * non-NULL, caller frees) to the exact RFC 6901 pointer where opening failed
 * ("" at root) so callers never parse "<pointer>: <message>" text. */
EastJsonReader *east_json_reader_open_ex(const char *data, size_t len, const char *pointer,
                                         bool enter, char **pointer_out, char **error_out);

/* Whether the container has another element. A predicate: it consumes the
 * closing bracket once nothing is left and otherwise leaves the cursor alone,
 * so it need not alternate with east_json_reader_next.
 *
 * False means that nothing is left, and of a container opened at "" that the
 * document has ended too. Where something follows such a container it is true
 * with *error_out set (caller frees; unset where there is no memory for it),
 * the other way round from east_json_reader_expect_end, which is false with a
 * message. Asked again it says the same, and so does east_json_reader_next. */
bool east_json_reader_more(EastJsonReader *r, char **error_out);

/* Reads the next element as `type`. For an object container `type` must be a
 * Struct of exactly `key` (a String) and `value`, in either declared order:
 * the struct is built in the type's own order, and the type is checked before
 * anything is consumed, so a refused call leaves the reader where it was.
 * NULL on failure with *error_out set. */
EastValue *east_json_reader_next(EastJsonReader *r, EastType *type, char **error_out);

/* Reads one whole value as `type`, for a reader opened with enter=false. */
EastValue *east_json_reader_read(EastJsonReader *r, EastType *type, char **error_out);

/* Whether nothing but white space is left: what a caller asks once it has read
 * a whole document, which a reader otherwise stops at the end of its value in.
 * False on anything else, with *error_out naming it and the byte it starts at,
 * counted from 0. */
bool east_json_reader_expect_end(EastJsonReader *r, char **error_out);

/* The RFC 6901 pointer of the last failure on `r` ("" at the root, or when the
 * last call did not fail). Borrowed from `r` until its next call or free. */
const char *east_json_reader_error_pointer(const EastJsonReader *r);

void east_json_reader_free(EastJsonReader *r);

/* ------------------------------------------------------------------ */
/*  JSON Schema emission                                               */
/* ------------------------------------------------------------------ */
/* The exact pattern of East JSON's Integer: a decimal i64, no leading zeros, no
 * sign on zero. Not the caller's to free. east-py's EAST_JSON_PATTERNS is this
 * text. */
const char *east_json_integer_pattern(void);

/* Emits a compact JSON Schema document describing the East-JSON encoding of
 * `type` in `draft` ("2020-12", "draft-07", or "openapi-3.0"; NULL or ""
 * defaults to "2020-12"), byte-identical to TypeScript's `jsonSchemaFor`.
 * Returns a newly-allocated NUL-terminated string (caller frees), or NULL on
 * failure with *error_out set (caller frees). */
char *east_json_schema_for(EastType *type, const char *draft, char **error_out);

#ifdef __cplusplus
}
#endif

#endif
