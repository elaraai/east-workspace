/*
 * CSV serialization and streaming pull reader for East types (RFC 4180).
 *
 * Provides encoding/decoding for Array<Struct> and row-by-row streaming via
 * EastCsvReader, matching TypeScript's @elaraai/east CsvReader byte-for-byte.
 *
 * Supported field types: Null, Boolean, Integer, Float, String, DateTime, Blob,
 * and a single layer of Option<primitive> (Variant { none: Null, some: T }).
 */

#include "east/compat.h"
#include "east/serialization.h"
#include "east/types.h"
#include "east/values.h"

#include <errno.h>
#include <inttypes.h>
#include <limits.h>
#include <math.h>
#include <stdarg.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define CSV_QUOTE_MAX_CODEPOINTS 200

/* ================================================================== */
/*  String builder                                                     */
/* ================================================================== */

typedef struct {
    char *data;
    size_t len;
    size_t cap;
    bool oom;
} CsvBuf;

static CsvBuf csvbuf_new(size_t initial_cap)
{
    CsvBuf sb;
    sb.cap = (initial_cap > 0) ? initial_cap : 64;
    sb.data = malloc(sb.cap);
    sb.len = 0;
    sb.oom = (sb.data == NULL);
    if (sb.data) sb.data[0] = '\0';
    return sb;
}

static bool csvbuf_ensure(CsvBuf *sb, size_t needed)
{
    if (sb->oom || !sb->data) {
        sb->oom = true;
        return false;
    }
    if (needed > SIZE_MAX - sb->len - 1) {
        sb->oom = true;
        return false;
    }
    size_t required = sb->len + needed + 1;
    if (required <= sb->cap) return true;
    size_t new_cap = sb->cap;
    while (new_cap < required) {
        if (new_cap > SIZE_MAX / 2) {
            new_cap = required;
            break;
        }
        new_cap *= 2;
    }
    char *nd = realloc(sb->data, new_cap);
    if (!nd) {
        sb->oom = true;
        return false;
    }
    sb->data = nd;
    sb->cap = new_cap;
    return true;
}

static void csvbuf_append(CsvBuf *sb, const char *str, size_t len)
{
    if (len == 0 || !str) return;
    if (!csvbuf_ensure(sb, len)) return;
    memcpy(sb->data + sb->len, str, len);
    sb->len += len;
    sb->data[sb->len] = '\0';
}

static void csvbuf_append_str(CsvBuf *sb, const char *str)
{
    if (!str) return;
    csvbuf_append(sb, str, strlen(str));
}

static void csvbuf_append_char(CsvBuf *sb, char c)
{
    if (!csvbuf_ensure(sb, 1)) return;
    sb->data[sb->len++] = c;
    sb->data[sb->len] = '\0';
}

/* ================================================================== */
/*  Error formatting & UTF-8 / codepoint helpers                       */
/* ================================================================== */

static EAST_PRINTF_FMT(1, 2) char *format_csv_error(const char *fmt, ...)
{
    va_list ap, ap2;
    va_start(ap, fmt);
    va_copy(ap2, ap);
    int len = vsnprintf(NULL, 0, fmt, ap);
    va_end(ap);
    char *msg = NULL;
    if (len >= 0) {
        msg = malloc((size_t)len + 1);
        if (msg) vsnprintf(msg, (size_t)len + 1, fmt, ap2);
    }
    va_end(ap2);
    return msg;
}

/* Format a full CSV error with location info:
 * "CSV error: {msg} at row {r}, column {c} ({name})" */
static char *format_csv_error_with_location(const char *msg, uint64_t row, size_t col,
                                            const char *col_name)
{
    if (col_name) {
        return format_csv_error("CSV error: %s at row %" PRIu64 ", column %zu (%s)", msg, row, col,
                                col_name);
    }
    return format_csv_error("CSV error: %s at row %" PRIu64 ", column %zu", msg, row, col);
}

/* Strict RFC 3629 UTF-8 validation over explicit byte length. */
static bool csv_is_valid_utf8(const char *s, size_t len)
{
    int need = 0;
    unsigned char lo = 0x80;
    unsigned char hi = 0xBF;
    for (size_t i = 0; i < len; i++) {
        unsigned char b = (unsigned char)s[i];
        if (need == 0) {
            if (b < 0x80) continue;
            if (b >= 0xC2 && b <= 0xDF) {
                need = 1;
                lo = 0x80;
                hi = 0xBF;
            } else if (b == 0xE0) {
                need = 2;
                lo = 0xA0;
                hi = 0xBF;
            } else if ((b >= 0xE1 && b <= 0xEC) || b == 0xEE || b == 0xEF) {
                need = 2;
                lo = 0x80;
                hi = 0xBF;
            } else if (b == 0xED) {
                need = 2;
                lo = 0x80;
                hi = 0x9F;
            } else if (b == 0xF0) {
                need = 3;
                lo = 0x90;
                hi = 0xBF;
            } else if (b >= 0xF1 && b <= 0xF3) {
                need = 3;
                lo = 0x80;
                hi = 0xBF;
            } else if (b == 0xF4) {
                need = 3;
                lo = 0x80;
                hi = 0x8F;
            } else {
                return false;
            }
        } else {
            if (b < lo || b > hi) return false;
            need--;
            lo = 0x80;
            hi = 0xBF;
        }
    }
    return need == 0;
}

/* Clips a UTF-8 slice to at most CSV_QUOTE_MAX_CODEPOINTS Unicode code points,
 * appending U+2026 ("…") when truncated, and escapes embedded NUL bytes as
 * "\\0" so error text matches TypeScript's clipCsvValue byte-for-byte.
 * Caller frees the returned string. */
static char *csv_clip_value(const char *s, size_t len)
{
    size_t cp = 0;
    size_t end = len;
    size_t nul_count = 0;
    for (size_t i = 0; i < len; i++) {
        unsigned char b = (unsigned char)s[i];
        if ((b & 0xC0) != 0x80) {
            if (cp == CSV_QUOTE_MAX_CODEPOINTS) {
                end = i;
                break;
            }
            cp++;
        }
        if (b == 0) nul_count++;
    }
    bool clipped = (end < len);
    size_t out_len = end + nul_count + (clipped ? 3 : 0);
    char *out = malloc(out_len + 1);
    if (!out) return NULL;
    size_t j = 0;
    for (size_t i = 0; i < end; i++) {
        if (s[i] == '\0') {
            out[j++] = '\\';
            out[j++] = '0';
        } else {
            out[j++] = s[i];
        }
    }
    if (clipped) {
        out[j++] = (char)0xE2;
        out[j++] = (char)0x80;
        out[j++] = (char)0xA6;
    }
    out[j] = '\0';
    return out;
}

static bool csv_is_ascii_space(unsigned char c)
{
    return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\v' || c == '\f';
}

static bool csv_is_ascii_digit(unsigned char c)
{
    return c >= '0' && c <= '9';
}

static bool csv_is_ascii_xdigit(unsigned char c)
{
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

/* Strict ASCII decimal float grammar:
 * ^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$
 * Rejects C99 hex floats, inf/nan spellings, whitespace, and comma decimals. */
static bool csv_is_strict_decimal_float(const char *s, size_t len)
{
    if (len == 0) return false;
    size_t i = 0;
    if (s[i] == '+' || s[i] == '-') i++;
    if (i >= len) return false;

    size_t int_digits = 0;
    while (i < len && csv_is_ascii_digit((unsigned char)s[i])) {
        int_digits++;
        i++;
    }
    size_t frac_digits = 0;
    if (i < len && s[i] == '.') {
        i++;
        while (i < len && csv_is_ascii_digit((unsigned char)s[i])) {
            frac_digits++;
            i++;
        }
    }
    if (int_digits == 0 && frac_digits == 0) return false;

    if (i < len && (s[i] == 'e' || s[i] == 'E')) {
        i++;
        if (i < len && (s[i] == '+' || s[i] == '-')) i++;
        size_t exp_digits = 0;
        while (i < len && csv_is_ascii_digit((unsigned char)s[i])) {
            exp_digits++;
            i++;
        }
        if (exp_digits == 0) return false;
    }
    return i == len;
}

/* ================================================================== */
/*  Type validation helpers                                            */
/* ================================================================== */

/* Check if a type is exact Option<T> = Variant { none: Null, some: T } */
static bool is_option_type(EastType *type)
{
    if (!type || type->kind != EAST_TYPE_VARIANT) return false;
    if (type->data.variant.num_cases != 2) return false;
    /* Cases are sorted alphabetically: none at 0, some at 1 */
    return strcmp(type->data.variant.cases[0].name, "none") == 0 &&
           type->data.variant.cases[0].type &&
           type->data.variant.cases[0].type->kind == EAST_TYPE_NULL &&
           strcmp(type->data.variant.cases[1].name, "some") == 0;
}

/* Get the inner type of Option<T> (the 'some' case type) */
static EastType *option_inner_type(EastType *type)
{
    return type->data.variant.cases[1].type;
}

static bool is_supported_csv_base_type(EastType *type)
{
    if (!type) return false;
    switch (type->kind) {
    case EAST_TYPE_NULL:
    case EAST_TYPE_BOOLEAN:
    case EAST_TYPE_INTEGER:
    case EAST_TYPE_FLOAT:
    case EAST_TYPE_STRING:
    case EAST_TYPE_DATETIME:
    case EAST_TYPE_BLOB:
        return true;
    default:
        return false;
    }
}

static bool is_supported_csv_field_type(EastType *type)
{
    if (is_supported_csv_base_type(type)) return true;
    if (is_option_type(type)) return is_supported_csv_base_type(option_inner_type(type));
    return false;
}

/* ================================================================== */
/*  Config extraction & validation helpers                             */
/* ================================================================== */

/* Extracts an optional string field with explicit byte length.
 * Returns true if set (`some`), false if `none` or absent. */
static bool config_get_string_slice(EastValue *config, const char *field, const char **data_out,
                                    size_t *len_out)
{
    if (!config || config->kind != EAST_VAL_STRUCT) return false;
    EastValue *v = east_struct_get_field(config, field);
    if (!v || v->kind != EAST_VAL_VARIANT) return false;
    if (strcmp(east_variant_case_name(v), "some") != 0) return false;
    EastValue *inner = v->data.variant.value;
    if (!inner || inner->kind != EAST_VAL_STRING) return false;
    *data_out = inner->data.string.data;
    *len_out = inner->data.string.len;
    return true;
}

static bool validate_csv_char_opt(const char *name, const char *data, size_t len, char *out,
                                  char **error_out)
{
    if (len != 1) {
        if (error_out)
            *error_out = format_csv_error(
                "CSV error: %s must be a single ASCII character other than CR, LF, or NUL", name);
        return false;
    }
    unsigned char b = (unsigned char)data[0];
    if (b < 0x01 || b > 0x7F || b == '\r' || b == '\n') {
        if (error_out)
            *error_out = format_csv_error(
                "CSV error: %s must be a single ASCII character other than CR, LF, or NUL", name);
        return false;
    }
    *out = (char)b;
    return true;
}

/* Get an optional boolean field from config struct. Returns def if none. */
static bool config_get_bool(EastValue *config, const char *field, bool def)
{
    if (!config || config->kind != EAST_VAL_STRUCT) return def;
    EastValue *v = east_struct_get_field(config, field);
    if (!v || v->kind != EAST_VAL_VARIANT) return def;
    if (strcmp(east_variant_case_name(v), "some") != 0) return def;
    EastValue *inner = v->data.variant.value;
    if (!inner || inner->kind != EAST_VAL_BOOLEAN) return def;
    return inner->data.boolean;
}

/* Get an optional Dict<String,String> field from config struct. */
static EastValue *config_get_dict(EastValue *config, const char *field)
{
    if (!config || config->kind != EAST_VAL_STRUCT) return NULL;
    EastValue *v = east_struct_get_field(config, field);
    if (!v || v->kind != EAST_VAL_VARIANT) return NULL;
    if (strcmp(east_variant_case_name(v), "some") != 0) return NULL;
    EastValue *inner = v->data.variant.value;
    if (!inner || inner->kind != EAST_VAL_DICT) return NULL;
    return inner;
}

/* Look up a length-explicit string key in a Dict<String,String>. */
static bool dict_lookup_string_slice(EastValue *dict, const char *key, size_t key_len,
                                     const char **val_out, size_t *val_len_out)
{
    if (!dict) return false;
    for (size_t i = 0; i < dict->data.dict.len; i++) {
        EastValue *k = east_dict_key_at(dict, i);
        if (k && k->kind == EAST_VAL_STRING && k->data.string.len == key_len &&
            (key_len == 0 || memcmp(k->data.string.data, key, key_len) == 0)) {
            EastValue *v = east_dict_val_at(dict, i);
            if (v && v->kind == EAST_VAL_STRING) {
                *val_out = v->data.string.data;
                *val_len_out = v->data.string.len;
                return true;
            }
            return false;
        }
    }
    return false;
}

/* Owned string slice (so EastCsvReader never borrows into transient config). */
typedef struct {
    char *data;
    size_t len;
} CsvOwnedSlice;

/* ================================================================== */
/*  Resolved config structs                                            */
/* ================================================================== */

typedef struct {
    char delimiter;
    char quote_char;
    char escape_char;
    const char *newline;
    size_t newline_len;
    bool include_header;
    const char *null_string;
    size_t null_string_len;
    bool always_quote;
} CsvEncodeOpts;

typedef struct {
    char delimiter;
    char quote_char;
    char escape_char;
    bool has_header;
    CsvOwnedSlice *null_strings;
    size_t null_strings_count;
    bool trim_fields;
    bool skip_empty_lines;
    bool skip_short_rows;
    bool strict;
} CsvDecodeOpts;

static bool resolve_encode_opts(EastValue *config, CsvEncodeOpts *o, char **error_out)
{
    const char *s = NULL;
    size_t slen = 0;

    o->delimiter = ',';
    if (config_get_string_slice(config, "delimiter", &s, &slen)) {
        if (!validate_csv_char_opt("delimiter", s, slen, &o->delimiter, error_out)) return false;
    }

    o->quote_char = '"';
    if (config_get_string_slice(config, "quoteChar", &s, &slen)) {
        if (!validate_csv_char_opt("quoteChar", s, slen, &o->quote_char, error_out)) return false;
    }

    o->escape_char = '"';
    if (config_get_string_slice(config, "escapeChar", &s, &slen)) {
        if (!validate_csv_char_opt("escapeChar", s, slen, &o->escape_char, error_out)) return false;
    }

    if (o->delimiter == o->quote_char) {
        if (error_out)
            *error_out = format_csv_error("CSV error: delimiter and quoteChar must differ");
        return false;
    }

    if (config_get_string_slice(config, "newline", &s, &slen)) {
        o->newline = s;
        o->newline_len = slen;
    } else {
        o->newline = "\r\n";
        o->newline_len = 2;
    }

    o->include_header = config_get_bool(config, "includeHeader", true);

    if (config_get_string_slice(config, "nullString", &s, &slen)) {
        o->null_string = s;
        o->null_string_len = slen;
    } else {
        o->null_string = "";
        o->null_string_len = 0;
    }

    o->always_quote = config_get_bool(config, "alwaysQuote", false);
    return true;
}

static void decode_opts_free(CsvDecodeOpts *o)
{
    if (o->null_strings) {
        for (size_t i = 0; i < o->null_strings_count; i++) {
            free(o->null_strings[i].data);
        }
        free(o->null_strings);
        o->null_strings = NULL;
        o->null_strings_count = 0;
    }
}

static bool resolve_decode_opts(EastValue *config, CsvDecodeOpts *o, char **error_out)
{
    memset(o, 0, sizeof(*o));
    const char *s = NULL;
    size_t slen = 0;

    o->delimiter = ',';
    if (config_get_string_slice(config, "delimiter", &s, &slen)) {
        if (!validate_csv_char_opt("delimiter", s, slen, &o->delimiter, error_out)) return false;
    }

    o->quote_char = '"';
    if (config_get_string_slice(config, "quoteChar", &s, &slen)) {
        if (!validate_csv_char_opt("quoteChar", s, slen, &o->quote_char, error_out)) return false;
    }

    o->escape_char = '"';
    if (config_get_string_slice(config, "escapeChar", &s, &slen)) {
        if (!validate_csv_char_opt("escapeChar", s, slen, &o->escape_char, error_out)) return false;
    }

    if (o->delimiter == o->quote_char) {
        if (error_out)
            *error_out = format_csv_error("CSV error: delimiter and quoteChar must differ");
        return false;
    }

    o->has_header = config_get_bool(config, "hasHeader", true);
    o->trim_fields = config_get_bool(config, "trimFields", false);
    o->skip_empty_lines = config_get_bool(config, "skipEmptyLines", true);
    o->skip_short_rows = config_get_bool(config, "skipShortRows", false);
    o->strict = config_get_bool(config, "strict", false);

    if (config && config->kind == EAST_VAL_STRUCT) {
        EastValue *v = east_struct_get_field(config, "nullStrings");
        if (v && v->kind == EAST_VAL_VARIANT && strcmp(east_variant_case_name(v), "some") == 0) {
            EastValue *arr = v->data.variant.value;
            if (arr && arr->kind == EAST_VAL_ARRAY && arr->data.array.len > 0) {
                size_t n = arr->data.array.len;
                o->null_strings = calloc(n, sizeof(CsvOwnedSlice));
                if (!o->null_strings) {
                    if (error_out) *error_out = format_csv_error("CSV error: out of memory");
                    return false;
                }
                o->null_strings_count = n;
                for (size_t i = 0; i < n; i++) {
                    EastValue *item = arr->data.array.items[i];
                    const char *idata =
                        (item && item->kind == EAST_VAL_STRING) ? item->data.string.data : "";
                    size_t ilen =
                        (item && item->kind == EAST_VAL_STRING) ? item->data.string.len : 0;
                    char *copy = malloc(ilen + 1);
                    if (!copy) {
                        decode_opts_free(o);
                        if (error_out) *error_out = format_csv_error("CSV error: out of memory");
                        return false;
                    }
                    if (ilen > 0) memcpy(copy, idata, ilen);
                    copy[ilen] = '\0';
                    o->null_strings[i].data = copy;
                    o->null_strings[i].len = ilen;
                }
            }
        }
    }

    return true;
}

static bool is_null_string(const CsvDecodeOpts *o, const char *str, size_t len)
{
    for (size_t i = 0; i < o->null_strings_count; i++) {
        if (o->null_strings[i].len == len &&
            (len == 0 || memcmp(str, o->null_strings[i].data, len) == 0)) {
            return true;
        }
    }
    return false;
}

/* ================================================================== */
/*  CSV quoting with configurable chars                                */
/* ================================================================== */

static bool csv_needs_quoting(const char *val, size_t len, char delim, char quote)
{
    for (size_t i = 0; i < len; i++) {
        char c = val[i];
        if (c == delim || c == quote || c == '\r' || c == '\n') return true;
    }
    return false;
}

static void csvbuf_append_quoted(CsvBuf *sb, const char *val, size_t len, char quote, char escape)
{
    csvbuf_append_char(sb, quote);
    for (size_t i = 0; i < len; i++) {
        char c = val[i];
        if (c == quote) {
            csvbuf_append_char(sb, escape);
            csvbuf_append_char(sb, quote);
        } else if (escape != quote && c == escape) {
            csvbuf_append_char(sb, escape);
            csvbuf_append_char(sb, escape);
        } else {
            csvbuf_append_char(sb, c);
        }
    }
    csvbuf_append_char(sb, quote);
}

static void csvbuf_append_field(CsvBuf *sb, const char *val, size_t len, const CsvEncodeOpts *o)
{
    if (o->always_quote || csv_needs_quoting(val, len, o->delimiter, o->quote_char)) {
        csvbuf_append_quoted(sb, val, len, o->quote_char, o->escape_char);
    } else {
        csvbuf_append(sb, val, len);
    }
}

/* ================================================================== */
/*  Encode a single value to its CSV string representation             */
/* ================================================================== */

static void csv_encode_field(CsvBuf *sb, EastValue *value, EastType *type,
                             const CsvEncodeOpts *opts)
{
    char numbuf[64];

    if (is_option_type(type)) {
        if (value->kind == EAST_VAL_VARIANT) {
            if (strcmp(east_variant_case_name(value), "none") == 0) {
                csvbuf_append(sb, opts->null_string, opts->null_string_len);
                return;
            }
            value = value->data.variant.value;
            type = option_inner_type(type);
        }
    }

    switch (type->kind) {
    case EAST_TYPE_NULL:
        csvbuf_append(sb, opts->null_string, opts->null_string_len);
        break;

    case EAST_TYPE_BOOLEAN:
        csvbuf_append_str(sb, value->data.boolean ? "true" : "false");
        break;

    case EAST_TYPE_INTEGER:
        snprintf(numbuf, sizeof(numbuf), "%lld", (long long)value->data.integer);
        csvbuf_append_str(sb, numbuf);
        break;

    case EAST_TYPE_FLOAT: {
        double f = value->data.float64;
        if (f != f) {
            csvbuf_append_str(sb, "NaN");
        } else if (isinf(f)) {
            csvbuf_append_str(sb, f > 0 ? "Infinity" : "-Infinity");
        } else if (f == 0.0 && signbit(f)) {
            csvbuf_append_str(sb, "-0");
        } else {
            east_fmt_double(numbuf, sizeof(numbuf), f);
            csvbuf_append_str(sb, numbuf);
        }
        break;
    }

    case EAST_TYPE_STRING:
        csvbuf_append(sb, value->data.string.data, value->data.string.len);
        break;

    case EAST_TYPE_DATETIME: {
        int64_t millis = value->data.datetime;
        int64_t secs = millis / 1000;
        int64_t ms = millis % 1000;
        if (ms < 0) {
            ms += 1000;
            secs--;
        }

        int64_t days = secs / 86400;
        int64_t rem = secs % 86400;
        if (rem < 0) {
            rem += 86400;
            days--;
        }

        int hour = (int)(rem / 3600);
        rem %= 3600;
        int min = (int)(rem / 60);
        int sec = (int)(rem % 60);

        int64_t z = days + 719468;
        int64_t era = (z >= 0 ? z : z - 146096) / 146097;
        int64_t doe = z - era * 146097;
        int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        int64_t y = yoe + era * 400;
        int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        int64_t mp = (5 * doy + 2) / 153;
        int64_t d = doy - (153 * mp + 2) / 5 + 1;
        int64_t m = mp + (mp < 10 ? 3 : -9);
        y += (m <= 2) ? 1 : 0;

        snprintf(numbuf, sizeof(numbuf), "%04d-%02d-%02dT%02d:%02d:%02d.%03d", (int)y, (int)m,
                 (int)d, hour, min, sec, (int)ms);
        csvbuf_append_str(sb, numbuf);
        break;
    }

    case EAST_TYPE_BLOB: {
        csvbuf_append_str(sb, "0x");
        for (size_t i = 0; i < value->data.blob.len; i++) {
            char hex[3];
            snprintf(hex, sizeof(hex), "%02x", value->data.blob.data[i]);
            csvbuf_append_str(sb, hex);
        }
        break;
    }

    default:
        break;
    }
}

/* ================================================================== */
/*  CSV Encoder: Array<Struct> -> CSV string                           */
/* ================================================================== */

char *east_csv_encode_len_with_error(EastValue *array, EastType *type, EastValue *config,
                                     size_t *len_out, char **error_out)
{
    if (len_out) *len_out = 0;
    if (error_out) *error_out = NULL;
    if (!array || !type || type->kind != EAST_TYPE_ARRAY) {
        if (error_out) *error_out = format_csv_error("CSV error: expected Array<Struct> type");
        return NULL;
    }

    EastType *elem_type = type->data.element;
    if (!elem_type || elem_type->kind != EAST_TYPE_STRUCT) {
        if (error_out)
            *error_out = format_csv_error("CSV error: expected Struct type for CSV rows");
        return NULL;
    }

    size_t nf = elem_type->data.struct_.num_fields;
    for (size_t f = 0; f < nf; f++) {
        if (!is_supported_csv_field_type(elem_type->data.struct_.fields[f].type)) {
            if (error_out) {
                *error_out = format_csv_error("CSV error: field '%s' has unsupported type",
                                              elem_type->data.struct_.fields[f].name);
            }
            return NULL;
        }
    }

    CsvEncodeOpts opts;
    if (!resolve_encode_opts(config, &opts, error_out)) return NULL;

    size_t nrows = array->data.array.len;
    CsvBuf sb = csvbuf_new(1024);
    if (sb.oom) {
        if (error_out) *error_out = format_csv_error("CSV error: out of memory");
        return NULL;
    }

    if (opts.include_header) {
        for (size_t i = 0; i < nf; i++) {
            if (i > 0) csvbuf_append_char(&sb, opts.delimiter);
            const char *fname = elem_type->data.struct_.fields[i].name;
            csvbuf_append_field(&sb, fname, strlen(fname), &opts);
        }
    }

    for (size_t r = 0; r < nrows && !sb.oom; r++) {
        if (r > 0 || opts.include_header) csvbuf_append(&sb, opts.newline, opts.newline_len);

        EastValue *row = array->data.array.items[r];
        if (row->kind != EAST_VAL_STRUCT) continue;

        for (size_t f = 0; f < nf && !sb.oom; f++) {
            if (f > 0) csvbuf_append_char(&sb, opts.delimiter);
            const char *fname = elem_type->data.struct_.fields[f].name;
            EastType *ftype = elem_type->data.struct_.fields[f].type;

            EastValue *fval = NULL;
            for (size_t j = 0; j < row->data.struct_.num_fields; j++) {
                if (strcmp(east_struct_field_name(row, j), fname) == 0) {
                    fval = row->data.struct_.field_values[j];
                    break;
                }
            }

            if (fval) {
                CsvBuf tmp = csvbuf_new(64);
                csv_encode_field(&tmp, fval, ftype, &opts);
                if (tmp.oom) {
                    free(tmp.data);
                    sb.oom = true;
                    break;
                }
                csvbuf_append_field(&sb, tmp.data, tmp.len, &opts);
                free(tmp.data);
            } else {
                csvbuf_append(&sb, opts.null_string, opts.null_string_len);
            }
        }
    }

    if (sb.oom) {
        free(sb.data);
        if (error_out) *error_out = format_csv_error("CSV error: out of memory");
        return NULL;
    }

    if (len_out) *len_out = sb.len;
    return sb.data;
}

char *east_csv_encode(EastValue *array, EastType *type, EastValue *config)
{
    return east_csv_encode_len_with_error(array, type, config, NULL, NULL);
}

/* ================================================================== */
/*  CSV Row Scanner (length-explicit, RFC 4180 + backslash escape)     */
/* ================================================================== */

typedef struct {
    char **fields;
    size_t *lens;
    size_t count;
    size_t cap;
} CsvRow;

static void csv_row_init(CsvRow *row)
{
    row->fields = NULL;
    row->lens = NULL;
    row->count = 0;
    row->cap = 0;
}

static bool csv_row_push(CsvRow *row, const char *str, size_t len)
{
    if (len == SIZE_MAX) return false;
    if (row->count >= row->cap) {
        size_t max_elem = sizeof(char *) > sizeof(size_t) ? sizeof(char *) : sizeof(size_t);
        if (row->cap > SIZE_MAX / 2 / max_elem) return false;
        size_t next_cap = (row->cap == 0) ? 16 : row->cap * 2;
        char **nf = realloc(row->fields, next_cap * sizeof(char *));
        if (!nf) return false;
        row->fields = nf;
        size_t *nl = realloc(row->lens, next_cap * sizeof(size_t));
        if (!nl) return false;
        row->lens = nl;
        row->cap = next_cap;
    }
    char *s = malloc(len + 1);
    if (!s) return false;
    if (len > 0) memcpy(s, str, len);
    s[len] = '\0';
    row->fields[row->count] = s;
    row->lens[row->count] = len;
    row->count++;
    return true;
}

static void csv_row_free(CsvRow *row)
{
    if (!row) return;
    for (size_t i = 0; i < row->count; i++) {
        free(row->fields[i]);
    }
    free(row->fields);
    free(row->lens);
    row->fields = NULL;
    row->lens = NULL;
    row->count = 0;
    row->cap = 0;
}

static bool csv_row_is_empty(const CsvRow *row)
{
    if (row->count == 0) return true;
    for (size_t i = 0; i < row->count; i++) {
        if (row->lens[i] > 0) return false;
    }
    return true;
}

/* Pulls one raw CSV record from `data[offset..data_len)`.
 * Returns false on EOF (offset >= data_len) or OOM (*oom_out = true).
 * Otherwise fills `row_out`, advances `*offset`, sets `*unclosed_quote` if EOF
 * fell inside a quoted field, and returns true. Mirrors TypeScript
 * CsvRowScanner state-for-state. */
static bool csv_parse_row(const char *data, size_t data_len, size_t *offset, char delim, char quote,
                          char escape, CsvRow *row_out, bool *unclosed_quote, bool *oom_out)
{
    csv_row_init(row_out);
    if (unclosed_quote) *unclosed_quote = false;
    if (oom_out) *oom_out = false;
    size_t i = *offset;
    if (i >= data_len) return false;

    CsvBuf field = csvbuf_new(64);
    if (field.oom) {
        if (oom_out) *oom_out = true;
        return false;
    }
    bool same_escape = (escape == quote);
    bool in_quote = false;
    bool pending_quote = false;
    bool in_escape = false;
    bool at_field_start = true;

    while (i < data_len && !field.oom) {
        char c = data[i++];

        if (pending_quote) {
            pending_quote = false;
            if (c == quote) {
                csvbuf_append_char(&field, quote);
                continue;
            }
            in_quote = false;
            /* Process `c` unquoted below. */
        }

        if (in_quote) {
            if (in_escape) {
                in_escape = false;
                if (c == quote) {
                    csvbuf_append_char(&field, quote);
                } else if (c == escape) {
                    csvbuf_append_char(&field, escape);
                } else {
                    csvbuf_append_char(&field, escape);
                    csvbuf_append_char(&field, c);
                }
                continue;
            }
            if (same_escape) {
                if (c == quote) {
                    pending_quote = true;
                } else {
                    csvbuf_append_char(&field, c);
                }
            } else {
                if (c == escape) {
                    in_escape = true;
                } else if (c == quote) {
                    in_quote = false;
                } else {
                    csvbuf_append_char(&field, c);
                }
            }
            continue;
        }

        /* Unquoted state */
        if (c == '\r') {
            if (i < data_len && data[i] == '\n') i++;
            if (!csv_row_push(row_out, field.data, field.len)) goto oom;
            *offset = i;
            free(field.data);
            return true;
        }
        if (c == '\n') {
            if (!csv_row_push(row_out, field.data, field.len)) goto oom;
            *offset = i;
            free(field.data);
            return true;
        }
        if (c == quote && at_field_start) {
            in_quote = true;
            at_field_start = false;
            continue;
        }
        if (c == delim) {
            if (!csv_row_push(row_out, field.data, field.len)) goto oom;
            field.len = 0;
            field.data[0] = '\0';
            at_field_start = true;
            continue;
        }
        at_field_start = false;
        csvbuf_append_char(&field, c);
    }

    if (field.oom) goto oom;

    /* EOF */
    if (pending_quote) {
        pending_quote = false;
        in_quote = false;
    }
    if (in_quote && unclosed_quote) *unclosed_quote = true;
    if (!csv_row_push(row_out, field.data, field.len)) goto oom;
    *offset = i;
    free(field.data);
    return true;

oom:
    csv_row_free(row_out);
    free(field.data);
    if (oom_out) *oom_out = true;
    return false;
}

/* ================================================================== */
/*  Parse a single CSV cell slice into an East value                   */
/* ================================================================== */

static EastValue *csv_parse_field(const char *str, size_t slen, EastType *type,
                                  const CsvDecodeOpts *opts, char **error_out,
                                  const char *field_name, bool *oom_out)
{
    if (oom_out) *oom_out = false;
    if (!str) {
        str = "";
        slen = 0;
    }

    /* Trim ASCII whitespace only when configured. */
    if (opts->trim_fields) {
        while (slen > 0 && csv_is_ascii_space((unsigned char)*str)) {
            str++;
            slen--;
        }
        while (slen > 0 && csv_is_ascii_space((unsigned char)str[slen - 1])) {
            slen--;
        }
    }

    bool is_opt = is_option_type(type);
    EastType *base_type = is_opt ? option_inner_type(type) : type;

    if (is_null_string(opts, str, slen)) {
        if (is_opt) {
            EastValue *v = east_variant_new("none", east_null(), type);
            if (!v && oom_out) *oom_out = true;
            return v;
        }
        if (error_out) {
            *error_out = format_csv_error("null value for required field '%s'",
                                          field_name ? field_name : "?");
        }
        return NULL;
    }

    /* String preserves arbitrary valid UTF-8 including embedded NULs. */
    if (base_type->kind == EAST_TYPE_STRING) {
        EastValue *sv = east_string_len(str, slen);
        if (!sv) {
            if (oom_out) *oom_out = true;
            return NULL;
        }
        if (is_opt) {
            EastValue *wrapped = east_variant_new("some", sv, type);
            east_value_release(sv);
            if (!wrapped && oom_out) *oom_out = true;
            return wrapped;
        }
        return sv;
    }

    /* Non-string cells: embedded NUL is never valid syntax. */
    bool has_nul = (slen > 0 && memchr(str, '\0', slen) != NULL);

    EastValue *parsed = NULL;
    bool had_parse_error = false;

    switch (base_type->kind) {
    case EAST_TYPE_NULL:
        if (!has_nul && ((slen == 0) || (slen == 4 && memcmp(str, "null", 4) == 0))) {
            parsed = east_null();
        } else {
            had_parse_error = true;
            if (error_out) {
                char *clipped = csv_clip_value(str, slen);
                *error_out = format_csv_error("expected null, got '%s'", clipped ? clipped : "");
                free(clipped);
            }
        }
        break;

    case EAST_TYPE_BOOLEAN:
        if (!has_nul && slen == 4 && memcmp(str, "true", 4) == 0) {
            parsed = east_boolean(true);
        } else if (!has_nul && slen == 5 && memcmp(str, "false", 5) == 0) {
            parsed = east_boolean(false);
        } else {
            had_parse_error = true;
            if (error_out) {
                char *clipped = csv_clip_value(str, slen);
                *error_out = format_csv_error("expected 'true' or 'false', got '%s'",
                                              clipped ? clipped : "");
                free(clipped);
            }
        }
        break;

    case EAST_TYPE_INTEGER: {
        bool valid_shape = !has_nul && slen > 0;
        size_t pos = 0;
        if (valid_shape && str[0] == '-') pos = 1;
        if (valid_shape && pos >= slen) valid_shape = false;
        for (size_t i = pos; valid_shape && i < slen; i++) {
            if (!csv_is_ascii_digit((unsigned char)str[i])) valid_shape = false;
        }
        if (!valid_shape) {
            had_parse_error = true;
            if (error_out) {
                char *clipped = csv_clip_value(str, slen);
                *error_out = format_csv_error("expected integer, got '%s'", clipped ? clipped : "");
                free(clipped);
            }
            break;
        }
        /* Copy trimmed slice into NUL-terminated buffer for strtoll. */
        char stack_buf[64];
        char *heap_buf = NULL;
        char *nbuf = stack_buf;
        if (slen >= sizeof(stack_buf)) {
            heap_buf = malloc(slen + 1);
            if (!heap_buf) {
                if (oom_out) *oom_out = true;
                break;
            }
            nbuf = heap_buf;
        }
        memcpy(nbuf, str, slen);
        nbuf[slen] = '\0';
        errno = 0;
        char *endp = NULL;
        long long val = strtoll(nbuf, &endp, 10);
        bool overflow = (errno == ERANGE);
#if LLONG_MAX > INT64_MAX
        if (val < INT64_MIN || val > INT64_MAX) overflow = true;
#endif
        free(heap_buf);
        if (overflow) {
            had_parse_error = true;
            if (error_out) {
                char *clipped = csv_clip_value(str, slen);
                *error_out =
                    format_csv_error("integer out of range, got '%s'", clipped ? clipped : "");
                free(clipped);
            }
            break;
        }
        parsed = east_integer((int64_t)val);
        break;
    }

    case EAST_TYPE_FLOAT: {
        if (!has_nul && slen == 3 && memcmp(str, "NaN", 3) == 0) {
            parsed = east_float(NAN);
            break;
        }
        if (!has_nul && slen == 8 && memcmp(str, "Infinity", 8) == 0) {
            parsed = east_float(INFINITY);
            break;
        }
        if (!has_nul && slen == 9 && memcmp(str, "-Infinity", 9) == 0) {
            parsed = east_float(-INFINITY);
            break;
        }
        if (!has_nul && ((slen == 2 && memcmp(str, "-0", 2) == 0) ||
                         (slen == 4 && memcmp(str, "-0.0", 4) == 0))) {
            parsed = east_float(-0.0);
            break;
        }
        if (has_nul || !csv_is_strict_decimal_float(str, slen)) {
            had_parse_error = true;
            if (error_out) {
                char *clipped = csv_clip_value(str, slen);
                *error_out = format_csv_error("expected float, got '%s'", clipped ? clipped : "");
                free(clipped);
            }
            break;
        }
        char stack_buf[128];
        char *heap_buf = NULL;
        char *fbuf = stack_buf;
        if (slen >= sizeof(stack_buf)) {
            heap_buf = malloc(slen + 1);
            if (!heap_buf) {
                if (oom_out) *oom_out = true;
                break;
            }
            fbuf = heap_buf;
        }
        memcpy(fbuf, str, slen);
        fbuf[slen] = '\0';
        char *endp = NULL;
        double val = east_strtod_c(fbuf, &endp);
        bool ok = (endp && *endp == '\0' && !isnan(val));
        free(heap_buf);
        if (!ok) {
            had_parse_error = true;
            if (error_out) {
                char *clipped = csv_clip_value(str, slen);
                *error_out = format_csv_error("expected float, got '%s'", clipped ? clipped : "");
                free(clipped);
            }
            break;
        }
        parsed = east_float(val);
        break;
    }

    case EAST_TYPE_DATETIME: {
        int64_t epoch_ms = 0;
        if (!has_nul && east_json_parse_datetime_ex(str, slen, true, &epoch_ms) == 0) {
            parsed = east_datetime(epoch_ms);
        } else {
            had_parse_error = true;
            if (error_out) {
                char *clipped = csv_clip_value(str, slen);
                *error_out =
                    format_csv_error("expected ISO 8601 date, got '%s'", clipped ? clipped : "");
                free(clipped);
            }
        }
        break;
    }

    case EAST_TYPE_BLOB: {
        if (has_nul || slen < 2 || str[0] != '0' || str[1] != 'x') {
            had_parse_error = true;
            if (error_out) {
                char *clipped = csv_clip_value(str, slen);
                *error_out = format_csv_error("expected hex string starting with '0x', got '%s'",
                                              clipped ? clipped : "");
                free(clipped);
            }
            break;
        }
        const char *hex = str + 2;
        size_t hlen = slen - 2;
        bool valid_hex = (hlen % 2 == 0);
        for (size_t i = 0; valid_hex && i < hlen; i++) {
            if (!csv_is_ascii_xdigit((unsigned char)hex[i])) valid_hex = false;
        }
        if (!valid_hex) {
            had_parse_error = true;
            if (error_out) {
                char *clipped = csv_clip_value(str, slen);
                *error_out = format_csv_error("invalid hex string '%s'", clipped ? clipped : "");
                free(clipped);
            }
            break;
        }
        size_t blen = hlen / 2;
        if (blen == 0) {
            parsed = east_blob(NULL, 0);
        } else {
            uint8_t *bdata = malloc(blen);
            if (!bdata) {
                if (oom_out) *oom_out = true;
                break;
            }
            for (size_t i = 0; i < blen; i++) {
                char byte_str[3] = {hex[i * 2], hex[i * 2 + 1], '\0'};
                bdata[i] = (uint8_t)strtoul(byte_str, NULL, 16);
            }
            parsed = east_blob(bdata, blen);
            free(bdata);
        }
        break;
    }

    default:
        had_parse_error = true;
        if (error_out) *error_out = format_csv_error("unsupported field type");
        break;
    }

    if (!parsed) {
        if (!had_parse_error && oom_out) *oom_out = true;
        return NULL;
    }

    if (is_opt) {
        EastValue *wrapped = east_variant_new("some", parsed, type);
        east_value_release(parsed);
        if (!wrapped && oom_out) *oom_out = true;
        return wrapped;
    }
    return parsed;
}

/* ================================================================== */
/*  Streaming CSV Reader (EastCsvReader)                               */
/* ================================================================== */

struct EastCsvReader {
    const char *data;
    size_t len;
    size_t offset;
    EastType *row_type; /* retained StructType */
    CsvDecodeOpts opts;
    size_t num_fields;
    ptrdiff_t *col_indices;     /* NULL when num_fields == 0 */
    EastValue **field_defaults; /* NULL when num_fields == 0; entries retained */
    size_t min_required_fields;

    /* Prefetch state (at most one raw row or one deferred error). */
    bool has_pending;
    CsvRow pending_row;
    bool has_pending_error;
    char *pending_error;
    bool exhausted;
    uint64_t row_num;
};

static void free_field_defaults(EastValue **defaults, size_t nf)
{
    if (!defaults) return;
    for (size_t f = 0; f < nf; f++) {
        if (defaults[f]) east_value_release(defaults[f]);
    }
    free(defaults);
}

void east_csv_reader_free(EastCsvReader *r)
{
    if (!r) return;
    if (r->has_pending) csv_row_free(&r->pending_row);
    free(r->pending_error);
    free_field_defaults(r->field_defaults, r->num_fields);
    free(r->col_indices);
    decode_opts_free(&r->opts);
    if (r->row_type) east_type_release(r->row_type);
    free(r);
}

EastType *east_csv_reader_row_type(const EastCsvReader *r)
{
    return r ? r->row_type : NULL;
}

EastCsvReader *east_csv_reader_open(const char *data, size_t len, EastType *row_type,
                                    EastValue *config, char **error_out)
{
    if (error_out) *error_out = NULL;
    if (!row_type || row_type->kind != EAST_TYPE_STRUCT) {
        if (error_out)
            *error_out = format_csv_error("CSV error: expected Struct type for CSV rows");
        return NULL;
    }
    if (!data && len > 0) {
        if (error_out) *error_out = format_csv_error("CSV error: null input buffer");
        return NULL;
    }

    size_t nf = row_type->data.struct_.num_fields;
    for (size_t f = 0; f < nf; f++) {
        EastType *ftype = row_type->data.struct_.fields[f].type;
        if (!is_supported_csv_field_type(ftype)) {
            if (error_out) {
                *error_out = format_csv_error("CSV error: field '%s' has unsupported type",
                                              row_type->data.struct_.fields[f].name);
            }
            return NULL;
        }
    }

    EastCsvReader *r = calloc(1, sizeof(EastCsvReader));
    if (!r) {
        if (error_out) *error_out = format_csv_error("CSV error: out of memory");
        return NULL;
    }
    r->data = data;
    r->len = len;
    r->offset = 0;
    r->row_type = row_type;
    east_type_retain(r->row_type);
    r->num_fields = nf;
    r->row_num = 1;
    csv_row_init(&r->pending_row);

    if (!resolve_decode_opts(config, &r->opts, error_out)) {
        east_csv_reader_free(r);
        return NULL;
    }

    /* Skip leading UTF-8 BOM if present. */
    if (len >= 3 && (unsigned char)data[0] == 0xEF && (unsigned char)data[1] == 0xBB &&
        (unsigned char)data[2] == 0xBF) {
        r->offset = 3;
    }

    if (nf > 0) {
        r->col_indices = malloc(nf * sizeof(ptrdiff_t));
        r->field_defaults = calloc(nf, sizeof(EastValue *));
        if (!r->col_indices || !r->field_defaults) {
            if (error_out) *error_out = format_csv_error("CSV error: out of memory");
            east_csv_reader_free(r);
            return NULL;
        }
    }

    /* Parse per-column defaults up front. */
    EastValue *defaults_dict = config_get_dict(config, "defaults");
    if (defaults_dict) {
        for (size_t f = 0; f < nf; f++) {
            const char *fname = row_type->data.struct_.fields[f].name;
            const char *dtext = NULL;
            size_t dlen = 0;
            if (!dict_lookup_string_slice(defaults_dict, fname, strlen(fname), &dtext, &dlen))
                continue;
            EastType *ftype = row_type->data.struct_.fields[f].type;
            char *default_error = NULL;
            bool default_oom = false;
            r->field_defaults[f] =
                csv_parse_field(dtext, dlen, ftype, &r->opts, &default_error, fname, &default_oom);
            if (!r->field_defaults[f]) {
                if (error_out) {
                    if (default_oom) {
                        *error_out = format_csv_error("CSV error: out of memory");
                    } else {
                        *error_out =
                            format_csv_error("CSV error: invalid default for column '%s': %s",
                                             fname, default_error ? default_error : "parse failed");
                    }
                }
                free(default_error);
                east_csv_reader_free(r);
                return NULL;
            }
            free(default_error);
        }
    }

    if (r->opts.has_header) {
        if (r->offset >= r->len) {
            if (error_out) *error_out = format_csv_error("CSV error: empty input (no header row)");
            east_csv_reader_free(r);
            return NULL;
        }

        CsvRow header;
        bool unclosed_quote = false;
        bool header_oom = false;
        if (!csv_parse_row(r->data, r->len, &r->offset, r->opts.delimiter, r->opts.quote_char,
                           r->opts.escape_char, &header, &unclosed_quote, &header_oom)) {
            if (error_out) {
                *error_out =
                    format_csv_error(header_oom ? "CSV error: out of memory"
                                                : "CSV error: empty input (no header row)");
            }
            east_csv_reader_free(r);
            return NULL;
        }

        if (unclosed_quote) {
            if (error_out)
                *error_out = format_csv_error("CSV error: unclosed quote at end of file");
            csv_row_free(&header);
            east_csv_reader_free(r);
            return NULL;
        }

        if (csv_row_is_empty(&header)) {
            if (error_out) *error_out = format_csv_error("CSV error: empty header row");
            csv_row_free(&header);
            east_csv_reader_free(r);
            return NULL;
        }

        /* Validate UTF-8 on every header cell before mapping/checking. */
        for (size_t h = 0; h < header.count; h++) {
            if (!csv_is_valid_utf8(header.fields[h], header.lens[h])) {
                if (error_out) *error_out = format_csv_error("CSV error: invalid UTF-8");
                csv_row_free(&header);
                east_csv_reader_free(r);
                return NULL;
            }
        }

        EastValue *col_mapping = config_get_dict(config, "columnMapping");

        /* Map struct fields to first matching header column index. */
        for (size_t f = 0; f < nf; f++) {
            r->col_indices[f] = -1;
            const char *fname = row_type->data.struct_.fields[f].name;
            size_t flen = strlen(fname);
            for (size_t h = 0; h < header.count; h++) {
                const char *hname = header.fields[h];
                size_t hlen = header.lens[h];
                const char *mapped = NULL;
                size_t mlen = 0;
                if (dict_lookup_string_slice(col_mapping, hname, hlen, &mapped, &mlen)) {
                    hname = mapped;
                    hlen = mlen;
                }
                if (hlen == flen && (flen == 0 || memcmp(hname, fname, flen) == 0)) {
                    r->col_indices[f] = (ptrdiff_t)h;
                    break;
                }
            }
        }

        /* Check missing required columns. */
        for (size_t f = 0; f < nf; f++) {
            if (r->col_indices[f] < 0) {
                EastType *ftype = row_type->data.struct_.fields[f].type;
                if (!is_option_type(ftype) && !r->field_defaults[f]) {
                    if (error_out) {
                        *error_out = format_csv_error("CSV error: missing required column '%s'",
                                                      row_type->data.struct_.fields[f].name);
                    }
                    csv_row_free(&header);
                    east_csv_reader_free(r);
                    return NULL;
                }
            }
        }

        /* Strict mode: reject unmodelled header columns. */
        if (r->opts.strict) {
            for (size_t h = 0; h < header.count; h++) {
                const char *hname = header.fields[h];
                size_t hlen = header.lens[h];
                const char *mapped = NULL;
                size_t mlen = 0;
                if (dict_lookup_string_slice(col_mapping, hname, hlen, &mapped, &mlen)) {
                    hname = mapped;
                    hlen = mlen;
                }
                bool found = false;
                for (size_t f = 0; f < nf; f++) {
                    const char *fname = row_type->data.struct_.fields[f].name;
                    size_t flen = strlen(fname);
                    if (hlen == flen && (flen == 0 || memcmp(hname, fname, flen) == 0)) {
                        found = true;
                        break;
                    }
                }
                if (!found) {
                    if (error_out) {
                        char *clipped = csv_clip_value(hname, hlen);
                        *error_out =
                            format_csv_error("CSV error: unexpected column '%s' in strict mode",
                                             clipped ? clipped : "");
                        free(clipped);
                    }
                    csv_row_free(&header);
                    east_csv_reader_free(r);
                    return NULL;
                }
            }
        }

        csv_row_free(&header);
    } else {
        for (size_t f = 0; f < nf; f++) {
            r->col_indices[f] = (ptrdiff_t)f;
        }
    }

    /* Minimum fields needed to reach every non-Option column present in the header. */
    size_t min_req = 0;
    for (size_t f = 0; f < nf; f++) {
        EastType *ftype = row_type->data.struct_.fields[f].type;
        if (r->col_indices[f] >= 0 && !is_option_type(ftype) &&
            (size_t)r->col_indices[f] >= min_req) {
            min_req = (size_t)r->col_indices[f] + 1;
        }
    }
    r->min_required_fields = min_req;

    return r;
}

bool east_csv_reader_more(EastCsvReader *r)
{
    if (!r) return false;
    if (r->has_pending || r->has_pending_error) return true;
    if (r->exhausted) return false;

    for (;;) {
        CsvRow row;
        bool unclosed_quote = false;
        bool row_oom = false;
        if (!csv_parse_row(r->data, r->len, &r->offset, r->opts.delimiter, r->opts.quote_char,
                           r->opts.escape_char, &row, &unclosed_quote, &row_oom)) {
            if (row_oom) {
                r->pending_error = format_csv_error("CSV error: out of memory");
                r->has_pending_error = true;
                return true;
            }
            r->exhausted = true;
            return false;
        }
        if (unclosed_quote) {
            csv_row_free(&row);
            r->pending_error = format_csv_error("CSV error: unclosed quote at end of file");
            r->has_pending_error = true;
            return true;
        }
        if (r->opts.skip_empty_lines && csv_row_is_empty(&row)) {
            csv_row_free(&row);
            continue;
        }
        if (r->opts.skip_short_rows && row.count < r->min_required_fields) {
            csv_row_free(&row);
            continue;
        }
        for (size_t c = 0; c < row.count; c++) {
            if (!csv_is_valid_utf8(row.fields[c], row.lens[c])) {
                csv_row_free(&row);
                r->pending_error =
                    format_csv_error_with_location("invalid UTF-8", r->row_num, c, NULL);
                r->has_pending_error = true;
                return true;
            }
        }
        r->pending_row = row;
        r->has_pending = true;
        return true;
    }
}

EastValue *east_csv_reader_next(EastCsvReader *r, char **error_out)
{
    if (error_out) *error_out = NULL;
    if (!r) {
        if (error_out) *error_out = strdup("the reader is exhausted");
        return NULL;
    }

    east_csv_reader_more(r);

    if (r->has_pending_error) {
        if (error_out) {
            *error_out =
                r->pending_error ? r->pending_error : format_csv_error("CSV error: out of memory");
        } else {
            free(r->pending_error);
        }
        r->pending_error = NULL;
        r->has_pending_error = false;
        r->exhausted = true;
        return NULL;
    }

    if (!r->has_pending) {
        if (error_out) *error_out = strdup("the reader is exhausted");
        return NULL;
    }

    CsvRow row = r->pending_row;
    csv_row_init(&r->pending_row);
    r->has_pending = false;
    uint64_t row_num = r->row_num++;

    size_t nf = r->num_fields;
    if (nf == 0) {
        csv_row_free(&row);
        EastValue *empty = east_struct_new(NULL, NULL, 0, r->row_type);
        if (!empty && error_out) *error_out = format_csv_error("CSV error: out of memory");
        return empty;
    }

    const char **names = malloc(nf * sizeof(char *));
    EastValue **values = malloc(nf * sizeof(EastValue *));
    if (!names || !values) {
        free(names);
        free(values);
        csv_row_free(&row);
        if (error_out) *error_out = format_csv_error("CSV error: out of memory");
        return NULL;
    }

    bool row_ok = true;
    for (size_t f = 0; f < nf; f++) {
        const char *fname = r->row_type->data.struct_.fields[f].name;
        EastType *ftype = r->row_type->data.struct_.fields[f].type;
        names[f] = fname;
        ptrdiff_t ci = r->col_indices[f];

        if (ci >= 0 && (size_t)ci < row.count) {
            char *field_error = NULL;
            bool field_oom = false;
            values[f] = csv_parse_field(row.fields[ci], row.lens[ci], ftype, &r->opts, &field_error,
                                        fname, &field_oom);
            if (!values[f] && !field_oom && r->field_defaults[f]) {
                free(field_error);
                field_error = NULL;
                east_value_retain(r->field_defaults[f]);
                values[f] = r->field_defaults[f];
            }
            if (!values[f]) {
                if (error_out) {
                    if (field_oom) {
                        *error_out = format_csv_error("CSV error: out of memory");
                    } else if (field_error) {
                        *error_out =
                            format_csv_error_with_location(field_error, row_num, (size_t)ci, fname);
                    }
                }
                free(field_error);
                row_ok = false;
                for (size_t j = 0; j < f; j++)
                    east_value_release(values[j]);
                break;
            }
        } else if (ci >= 0) {
            if (is_option_type(ftype)) {
                values[f] = east_variant_new("none", east_null(), ftype);
                if (!values[f]) {
                    if (error_out) *error_out = format_csv_error("CSV error: out of memory");
                    row_ok = false;
                    for (size_t j = 0; j < f; j++)
                        east_value_release(values[j]);
                    break;
                }
            } else {
                char *msg = format_csv_error("row has %zu fields, expected at least %zu", row.count,
                                             (size_t)ci + 1);
                if (error_out) {
                    *error_out =
                        msg ? format_csv_error_with_location(msg, row_num, (size_t)ci, fname)
                            : format_csv_error("CSV error: out of memory");
                }
                free(msg);
                row_ok = false;
                for (size_t j = 0; j < f; j++)
                    east_value_release(values[j]);
                break;
            }
        } else {
            if (r->field_defaults[f]) {
                east_value_retain(r->field_defaults[f]);
                values[f] = r->field_defaults[f];
            } else {
                values[f] = east_variant_new("none", east_null(), ftype);
                if (!values[f]) {
                    if (error_out) *error_out = format_csv_error("CSV error: out of memory");
                    row_ok = false;
                    for (size_t j = 0; j < f; j++)
                        east_value_release(values[j]);
                    break;
                }
            }
        }
    }

    EastValue *struct_val = NULL;
    if (row_ok) {
        struct_val = east_struct_new(names, values, nf, r->row_type);
        if (!struct_val && error_out) *error_out = format_csv_error("CSV error: out of memory");
        for (size_t f = 0; f < nf; f++) {
            east_value_release(values[f]);
        }
    }

    free(names);
    free(values);
    csv_row_free(&row);
    return struct_val;
}

/* ================================================================== */
/*  Whole-buffer CSV Decoder (delegates to EastCsvReader)              */
/* ================================================================== */

EastValue *east_csv_decode_len_with_error(const char *csv, size_t len, EastType *type,
                                          EastValue *config, char **error_out)
{
    if (error_out) *error_out = NULL;
    if (!type || type->kind != EAST_TYPE_ARRAY) {
        if (error_out) *error_out = format_csv_error("CSV error: expected Array<Struct> type");
        return NULL;
    }
    EastType *elem_type = type->data.element;
    EastCsvReader *reader = east_csv_reader_open(csv, len, elem_type, config, error_out);
    if (!reader) return NULL;

    EastValue *result = east_array_new(elem_type);
    if (!result) {
        east_csv_reader_free(reader);
        if (error_out) *error_out = format_csv_error("CSV error: out of memory");
        return NULL;
    }

    while (east_csv_reader_more(reader)) {
        EastValue *row = east_csv_reader_next(reader, error_out);
        if (!row) {
            east_value_release(result);
            east_csv_reader_free(reader);
            return NULL;
        }
        east_array_push(result, row);
        east_value_release(row);
    }

    east_csv_reader_free(reader);
    return result;
}

EastValue *east_csv_decode_with_error(const char *csv, EastType *type, EastValue *config,
                                      char **error_out)
{
    if (!csv) {
        if (error_out) *error_out = format_csv_error("CSV error: null input");
        return NULL;
    }
    return east_csv_decode_len_with_error(csv, strlen(csv), type, config, error_out);
}

EastValue *east_csv_decode(const char *csv, EastType *type, EastValue *config)
{
    return east_csv_decode_with_error(csv, type, config, NULL);
}
