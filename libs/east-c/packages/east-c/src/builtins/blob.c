/*
 * Blob builtin functions.
 */
#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/serialization.h"
#include "east/values.h"
#include "errors.h"
#include "type_params.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* --- static type context for serialization builtins --- */

/*
 * The compiler evaluates arguments BEFORE calling the factory, so the
 * factory call and the impl call are guaranteed to be adjacent (no IR
 * evaluation between them).  This makes a simple static safe.
 */
static _Thread_local EastType *beast_type_ctx = NULL;
static _Thread_local EastType *beast2_type_ctx = NULL;
static _Thread_local EastType *beast2_open_type_ctx = NULL;
static _Thread_local EastType *csv_struct_type_ctx = NULL;

/* --- static implementations --- */

static EastValue *blob_size(EastValue **args, size_t n)
{
    (void)n;
    return east_integer((int64_t)args[0]->data.blob.len);
}

static EastValue *blob_get_uint8(EastValue **args, size_t n)
{
    (void)n;
    int64_t index = args[1]->data.integer;
    size_t len = args[0]->data.blob.len;
    if (index < 0 || (size_t)index >= len) {
        char msg[128];
        snprintf(msg, sizeof(msg), "Blob index %lld out of bounds", (long long)index);
        east_builtin_error(msg);
        return NULL;
    }
    return east_integer((int64_t)args[0]->data.blob.data[(size_t)index]);
}

/* Validate that data is valid UTF-8. Returns true if valid. */
static bool is_valid_utf8(const uint8_t *data, size_t len)
{
    size_t i = 0;
    while (i < len) {
        if (data[i] < 0x80) {
            i++;
        } else if ((data[i] & 0xE0) == 0xC0) {
            if (i + 1 >= len || (data[i + 1] & 0xC0) != 0x80) return false;
            if (data[i] < 0xC2) return false; /* overlong */
            i += 2;
        } else if ((data[i] & 0xF0) == 0xE0) {
            if (i + 2 >= len || (data[i + 1] & 0xC0) != 0x80 || (data[i + 2] & 0xC0) != 0x80)
                return false;
            uint32_t cp =
                ((data[i] & 0x0F) << 12) | ((data[i + 1] & 0x3F) << 6) | (data[i + 2] & 0x3F);
            if (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF)) return false;
            i += 3;
        } else if ((data[i] & 0xF8) == 0xF0) {
            if (i + 3 >= len || (data[i + 1] & 0xC0) != 0x80 || (data[i + 2] & 0xC0) != 0x80 ||
                (data[i + 3] & 0xC0) != 0x80)
                return false;
            uint32_t cp = ((data[i] & 0x07) << 18) | ((data[i + 1] & 0x3F) << 12) |
                          ((data[i + 2] & 0x3F) << 6) | (data[i + 3] & 0x3F);
            if (cp < 0x10000 || cp > 0x10FFFF) return false;
            i += 4;
        } else {
            return false;
        }
    }
    return true;
}

static EastValue *blob_decode_utf8(EastValue **args, size_t n)
{
    (void)n;
    const uint8_t *data = args[0]->data.blob.data;
    size_t len = args[0]->data.blob.len;
    if (!is_valid_utf8(data, len)) {
        east_builtin_error("Blob is not valid UTF-8");
        return NULL;
    }
    /* One byte-order mark in front is dropped, as TypeScript's TextDecoder
     * drops it: it says what the bytes are, and is no part of the text. */
    if (len >= 3 && memcmp(data, "\xEF\xBB\xBF", 3) == 0) {
        data += 3;
        len -= 3;
    }
    EastValue *text = east_string_len((const char *)data, len);
    if (!text) east_builtin_error("out of memory");
    return text;
}

static EastValue *blob_decode_utf16(EastValue **args, size_t n)
{
    (void)n;
    const uint8_t *data = args[0]->data.blob.data;
    size_t len = args[0]->data.blob.len;

    /* Skip BOM if present */
    size_t start = 0;
    bool big_endian = false;
    if (len >= 2) {
        if (data[0] == 0xFF && data[1] == 0xFE) {
            start = 2; /* UTF-16LE BOM */
        } else if (data[0] == 0xFE && data[1] == 0xFF) {
            start = 2;
            big_endian = true; /* UTF-16BE BOM */
        }
    }

    /* TypeScript decodes with a fatal TextDecoder: a surrogate that is not
     * half of a pair, or a byte left over after the last code unit, is not
     * UTF-16, and the blob is refused rather than given a String that is not
     * UTF-8. */
    if ((len - start) % 2 != 0) {
        east_builtin_error("Blob is not valid UTF-16");
        return NULL;
    }
    size_t chars = (len - start) / 2;
    size_t cap;
    if (!east_size_mul(chars, 4, &cap) || !east_size_add(cap, 1, &cap)) { /* worst case UTF-8 */
        east_builtin_error("Invalid string length");
        return NULL;
    }
    char *buf = east_alloc(cap);
    if (!buf) {
        east_builtin_error("out of memory");
        return NULL;
    }
    size_t out = 0;
    for (size_t i = start; i + 1 < len; i += 2) {
        uint16_t cp;
        if (big_endian) {
            cp = (uint16_t)((data[i] << 8) | data[i + 1]);
        } else {
            cp = (uint16_t)(data[i] | (data[i + 1] << 8));
        }

        /* Handle surrogate pairs */
        if (cp >= 0xD800 && cp <= 0xDFFF) {
            uint16_t lo = 0;
            if (cp <= 0xDBFF && i + 3 < len) {
                if (big_endian) {
                    lo = (uint16_t)((data[i + 2] << 8) | data[i + 3]);
                } else {
                    lo = (uint16_t)(data[i + 2] | (data[i + 3] << 8));
                }
            }
            if (lo < 0xDC00 || lo > 0xDFFF) {
                east_free(buf);
                east_builtin_error("Blob is not valid UTF-16");
                return NULL;
            }
            uint32_t full = 0x10000 + ((uint32_t)(cp - 0xD800) << 10) + (lo - 0xDC00);
            i += 2; /* skip the low surrogate */
            /* Encode as 4-byte UTF-8 */
            buf[out++] = (char)(0xF0 | (full >> 18));
            buf[out++] = (char)(0x80 | ((full >> 12) & 0x3F));
            buf[out++] = (char)(0x80 | ((full >> 6) & 0x3F));
            buf[out++] = (char)(0x80 | (full & 0x3F));
            continue;
        }

        if (cp < 0x80) {
            buf[out++] = (char)cp;
        } else if (cp < 0x800) {
            buf[out++] = (char)(0xC0 | (cp >> 6));
            buf[out++] = (char)(0x80 | (cp & 0x3F));
        } else {
            buf[out++] = (char)(0xE0 | (cp >> 12));
            buf[out++] = (char)(0x80 | ((cp >> 6) & 0x3F));
            buf[out++] = (char)(0x80 | (cp & 0x3F));
        }
    }
    buf[out] = '\0';
    EastValue *result = east_string_len(buf, out);
    east_free(buf);
    if (!result) east_builtin_error("out of memory");
    return result;
}

static EastValue *string_encode_utf8(EastValue **args, size_t n)
{
    (void)n;
    return east_blob((const uint8_t *)args[0]->data.string.data, args[0]->data.string.len);
}

static EastValue *string_encode_utf16(EastValue **args, size_t n)
{
    (void)n;
    /*
     * UTF-16LE encode from UTF-8 string, with BOM prefix (0xFF 0xFE).
     * Handles full Unicode including surrogate pairs for codepoints > 0xFFFF.
     */
    const uint8_t *s = (const uint8_t *)args[0]->data.string.data;
    size_t len = args[0]->data.string.len;

    /* Worst case: BOM (2 bytes) + each UTF-8 char becomes surrogate pair (4 bytes) */
    size_t max_out;
    if (!east_size_mul(len, 4, &max_out) || !east_size_add(max_out, 2, &max_out)) {
        east_builtin_error("out of memory");
        return NULL;
    }
    uint8_t *buf = east_alloc(max_out);
    if (!buf) {
        east_builtin_error("out of memory");
        return NULL;
    }

    /* Write BOM (UTF-16LE: 0xFF 0xFE) */
    buf[0] = 0xFF;
    buf[1] = 0xFE;
    size_t out = 2;

    size_t i = 0;
    while (i < len) {
        uint32_t cp;
        uint8_t b = s[i];
        if (b < 0x80) {
            cp = b;
            i += 1;
        } else if ((b & 0xE0) == 0xC0) {
            cp = (b & 0x1F) << 6;
            if (i + 1 < len) cp |= (s[i + 1] & 0x3F);
            i += 2;
        } else if ((b & 0xF0) == 0xE0) {
            cp = (b & 0x0F) << 12;
            if (i + 1 < len) cp |= (uint32_t)(s[i + 1] & 0x3F) << 6;
            if (i + 2 < len) cp |= (s[i + 2] & 0x3F);
            i += 3;
        } else if ((b & 0xF8) == 0xF0) {
            cp = (b & 0x07) << 18;
            if (i + 1 < len) cp |= (uint32_t)(s[i + 1] & 0x3F) << 12;
            if (i + 2 < len) cp |= (uint32_t)(s[i + 2] & 0x3F) << 6;
            if (i + 3 < len) cp |= (s[i + 3] & 0x3F);
            i += 4;
        } else {
            cp = 0xFFFD; /* replacement character */
            i += 1;
        }

        if (cp >= 0x10000) {
            /* Surrogate pair */
            cp -= 0x10000;
            uint16_t hi = 0xD800 + (uint16_t)(cp >> 10);
            uint16_t lo = 0xDC00 + (uint16_t)(cp & 0x3FF);
            buf[out++] = (uint8_t)(hi & 0xFF);
            buf[out++] = (uint8_t)(hi >> 8);
            buf[out++] = (uint8_t)(lo & 0xFF);
            buf[out++] = (uint8_t)(lo >> 8);
        } else {
            buf[out++] = (uint8_t)(cp & 0xFF);
            buf[out++] = (uint8_t)(cp >> 8);
        }
    }

    EastValue *result = east_blob(buf, out);
    east_free(buf);
    if (!result) east_builtin_error("out of memory");
    return result;
}

/* --- Beast v1 encode/decode --- */

static EastValue *blob_encode_beast(EastValue **args, size_t n)
{
    (void)n;
    EastType *type = beast_type_ctx;
    if (!type) {
        east_builtin_error("Beast encode: no type context");
        return NULL;
    }
    ByteBuffer *buf = east_beast_encode(args[0], type);
    if (!buf) {
        /* Propagate the encoder's failure (its message is already in the
         * error slot). Returning an empty blob here made an unserializable
         * value look like a 0-byte success and only fail at decode time. */
        char *posted = east_builtin_get_error();
        if (posted) {
            east_builtin_error(posted);
            free(posted);
        } else {
            east_builtin_error("Failed to encode Beast data");
        }
        return NULL;
    }
    EastValue *result = east_blob(buf->data, buf->len);
    byte_buffer_free(buf);
    return result;
}

static EastValue *blob_decode_beast(EastValue **args, size_t n)
{
    (void)n;
    EastType *type = beast_type_ctx;
    if (!type) {
        east_builtin_error("Beast decode: no type context");
        return NULL;
    }
    free(east_builtin_get_error()); /* a reason given is this decode's own */
    EastValue *result = east_beast_decode(args[0]->data.blob.data, args[0]->data.blob.len, type);
    if (!result) {
        east_builtin_error_why("Failed to decode Beast data");
        return NULL;
    }
    return result;
}

/* --- Beast2 encode/decode --- */

static EastValue *blob_encode_beast2(EastValue **args, size_t n)
{
    (void)n;
    EastType *type = beast2_type_ctx;
    if (!type) {
        east_builtin_error("Beast2 encode: no type context");
        return NULL;
    }
    ByteBuffer *buf = east_beast2_encode_full(args[0], type);
    if (!buf) {
        /* Propagate the encoder's failure (its message is already in the
         * error slot). Returning an empty blob here made an unserializable
         * value look like a 0-byte success and only fail at decode time. */
        char *posted = east_builtin_get_error();
        if (posted) {
            east_builtin_error(posted);
            free(posted);
        } else {
            east_builtin_error("Failed to encode Beast2 data");
        }
        return NULL;
    }
    EastValue *result = east_blob(buf->data, buf->len);
    byte_buffer_free(buf);
    return result;
}

static EastValue *blob_decode_beast2(EastValue **args, size_t n)
{
    (void)n;
    EastType *type = beast2_type_ctx;
    if (!type) {
        east_builtin_error("Beast2 decode: no type context");
        return NULL;
    }
    free(east_builtin_get_error());
    EastValue *result =
        east_beast2_decode_full(args[0]->data.blob.data, args[0]->data.blob.len, type);
    if (!result) {
        east_beast2_explain_failure(args[0]->data.blob.data, args[0]->data.blob.len);
        east_builtin_error_why("Failed to decode Beast2 data");
        return NULL;
    }
    return result;
}

/* --- Beast2 lazy open (issue #659) --- */

/* The frozen lazy open a runner gives a task input, at the expression level:
 * an indexed, self-contained v5 collection blob becomes an EAST_VAL_PAGED
 * value that retains the source Blob (its bytes are the Blob's own); the
 * evaluator's paged gates then serve size / keyed reads / for-loops from the
 * pager and hydrate once for anything else. Whatever cannot page — a v4
 * container, an index-less blob, cross-segment aliasing, a Ref- or
 * function-bearing element shape — decodes whole, frozen, with the same
 * semantics. */
static EastValue *blob_open_beast2(EastValue **args, size_t n)
{
    (void)n;
    EastType *type = beast2_open_type_ctx;
    if (!type) {
        east_builtin_error("Beast2 open: no type context");
        return NULL;
    }
    const uint8_t *data = args[0]->data.blob.data;
    size_t len = args[0]->data.blob.len;

    /* The header names the wire type (both container versions); paging or
     * decoding by any other type would read garbage, so refuse up front with
     * the diagnostics the other runtimes give. */
    char magic_msg[128];
    const char *magic_problem = east_beast2_magic_problem(data, len, magic_msg, sizeof magic_msg);
    if (magic_problem) {
        char msg[192];
        snprintf(msg, sizeof msg, "Failed to open Beast2 data: %s", magic_problem);
        east_builtin_error(msg);
        return NULL;
    }
    EastType *wire = east_beast2_extract_type(data, len);
    if (wire) {
        bool same = east_type_equal(wire, type);
        if (!same) {
            char *want = east_print_type(type);
            char *got = east_print_type(wire);
            size_t cap = (want ? strlen(want) : 0) + (got ? strlen(got) : 0) + 96;
            char *msg = malloc(cap);
            if (msg) {
                snprintf(msg, cap,
                         "Failed to open Beast2 data: beast2: cannot open a blob of type %s as %s",
                         got ? got : "?", want ? want : "?");
                east_builtin_error(msg);
                free(msg);
            } else {
                east_builtin_error("Failed to open Beast2 data: beast2: cannot open a blob of "
                                   "another type");
            }
            free(want);
            free(got);
            east_type_release(wire);
            return NULL;
        }
        east_type_release(wire);
    } else {
        /* A malformed header: the decode below reports it. */
        free(east_builtin_get_error());
    }

    EastValue *paged = east_beast2_open_paged_owned(args[0], data, len, type, true);
    if (paged) return paged;
    free(east_builtin_get_error()); /* not pageable — the whole decode is always correct */

    EastValue *whole = east_beast2_decode_full_frozen(data, len, type);
    if (!whole) {
        east_beast2_explain_failure(data, len);
        east_builtin_error_why("Failed to open Beast2 data");
        return NULL;
    }
    return whole;
}

/* --- CSV decode --- */

static EastValue *blob_decode_csv(EastValue **args, size_t n)
{
    EastType *struct_type = csv_struct_type_ctx;
    if (!struct_type) {
        east_builtin_error("CSV decode: no type context");
        return NULL;
    }

    /* Build the array type from the struct type */
    EastType *arr_type = east_array_type(struct_type);

    const char *csv_str = (const char *)args[0]->data.blob.data;
    size_t csv_len = args[0]->data.blob.len;

    /* args[0] = blob, args[1] = config (optional) */
    EastValue *config = (n > 1) ? args[1] : NULL;
    char *error_msg = NULL;
    EastValue *result =
        east_csv_decode_len_with_error(csv_str, csv_len, arr_type, config, &error_msg);
    east_type_release(arr_type);

    if (!result) {
        char *msg = error_msg ? east_strfmt("Failed to decode CSV data: %s", error_msg) : NULL;
        east_builtin_error(msg ? msg : "Failed to decode CSV data");
        east_free(msg);
        free(error_msg);
        return NULL;
    }
    return result;
}

/* --- factory functions --- */

static BuiltinImpl blob_size_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return blob_size;
}
static BuiltinImpl blob_get_uint8_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return blob_get_uint8;
}
static BuiltinImpl blob_decode_utf8_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return blob_decode_utf8;
}
static BuiltinImpl blob_decode_utf16_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return blob_decode_utf16;
}

static BuiltinImpl blob_encode_beast_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    beast_type_ctx = tp[0];
    return blob_encode_beast;
}
static BuiltinImpl blob_decode_beast_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    beast_type_ctx = tp[0];
    return blob_decode_beast;
}
static BuiltinImpl blob_encode_beast2_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    beast2_type_ctx = tp[0];
    return blob_encode_beast2;
}
static BuiltinImpl blob_decode_beast2_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    beast2_type_ctx = tp[0];
    return blob_decode_beast2;
}
static BuiltinImpl blob_open_beast2_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    beast2_open_type_ctx = tp[0];
    return blob_open_beast2;
}
static BuiltinImpl blob_decode_csv_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 2);
    csv_struct_type_ctx = tp[0];
    return blob_decode_csv;
}

static BuiltinImpl string_encode_utf8_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_encode_utf8;
}
static BuiltinImpl string_encode_utf16_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_encode_utf16;
}

/* --- registration --- */

void east_register_blob_builtins(BuiltinRegistry *reg)
{
    builtin_registry_register(reg, "BlobSize", blob_size_factory);
    builtin_registry_register(reg, "BlobGetUint8", blob_get_uint8_factory);
    builtin_registry_register(reg, "BlobDecodeUtf8", blob_decode_utf8_factory);
    builtin_registry_register(reg, "BlobDecodeUtf16", blob_decode_utf16_factory);
    builtin_registry_register(reg, "BlobDecodeBeast", blob_decode_beast_factory);
    builtin_registry_register(reg, "BlobEncodeBeast", blob_encode_beast_factory);
    builtin_registry_register(reg, "BlobDecodeBeast2", blob_decode_beast2_factory);
    builtin_registry_register(reg, "BlobEncodeBeast2", blob_encode_beast2_factory);
    builtin_registry_register(reg, "BlobOpenBeast2", blob_open_beast2_factory);
    builtin_registry_register(reg, "BlobDecodeCsv", blob_decode_csv_factory);
    builtin_registry_register(reg, "StringEncodeUtf8", string_encode_utf8_factory);
    builtin_registry_register(reg, "StringEncodeUtf16", string_encode_utf16_factory);
}
