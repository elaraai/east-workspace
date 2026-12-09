/*
 * JSON serialization for East types.
 *
 * Type-driven JSON encoding and decoding for East values.
 * Includes a minimal recursive-descent JSON parser.
 *
 * Encoding conventions:
 *   Null     -> null
 *   Boolean  -> true/false
 *   Integer  -> string (to preserve 64-bit precision)
 *   Float    -> number (or string for NaN/Infinity/-Infinity/-0.0)
 *   String   -> quoted string with escapes
 *   DateTime -> RFC 3339 date-time, written "YYYY-MM-DDTHH:MM:SS.sss+00:00";
 *               any RFC 3339 date-time is read (json_parse_datetime)
 *   Blob     -> hex string "0x..."
 *   Array    -> JSON array
 *   Set      -> JSON array
 *   Dict     -> array of {"key":...,"value":...}
 *   Struct   -> JSON object
 *   Variant  -> {"type":"CaseName","value":...}
 *   Option   -> null for none and the payload's own encoding for some, whenever
 *               that encoding can never be null; Option<Null> and
 *               Option<Option<T>> keep the Variant form (json_flat_option_payload)
 *   Ref      -> encode inner value
 *   Vector   -> JSON array
 *   Matrix   -> JSON array of arrays
 */

#include "east/checked.h"
#include "east/compat.h" /* EAST_PRINTF_FMT */
#include "east/serialization.h"
#include "east/types.h"
#include "east/values.h"

#include <ctype.h>
#include <stdarg.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ================================================================== */
/*  String builder helper                                              */
/* ================================================================== */

/* Text built a piece at a time. A growth that cannot be had fails the
 * builder: from then on nothing is written, and strbuf_finish hands back
 * NULL rather than text with a piece missing. A failed builder holds no room
 * (cap and len 0), so every append finds none and writes nothing. */
typedef struct {
    char *data;
    size_t len;
    size_t cap;
    bool failed;
} StrBuf;

static StrBuf strbuf_new(size_t initial_cap)
{
    StrBuf sb = {NULL, 0, 0, false};
    size_t want = initial_cap > 0 ? initial_cap : 256;
    sb.data = malloc(want);
    if (!sb.data) {
        sb.failed = true;
        return sb;
    }
    sb.cap = want;
    sb.data[0] = '\0';
    return sb;
}

static void strbuf_fail(StrBuf *sb)
{
    sb->failed = true;
    sb->len = 0;
    sb->cap = 0;
}

/* Room for `needed` more bytes and the terminator, growing through east_grow;
 * false, the builder failed, when it cannot be had. */
static bool strbuf_grow(StrBuf *sb, size_t needed)
{
    size_t required;
    if (sb->failed || !east_size_add(sb->len, needed, &required) ||
        !east_size_add(required, 1, &required)) {
        strbuf_fail(sb);
        return false;
    }
    void *grown = sb->data;
    size_t cap = sb->cap;
    if (!east_grow(&grown, &cap, required, 1)) {
        strbuf_fail(sb);
        return false;
    }
    sb->data = grown;
    sb->cap = cap;
    return true;
}

/* Whether `needed` more bytes fit with the terminator. len < cap whenever cap
 * is not 0, and both are 0 once failed, so the subtraction never wraps. */
static inline bool strbuf_room(StrBuf *sb, size_t needed)
{
    return needed < sb->cap - sb->len || strbuf_grow(sb, needed);
}

static void strbuf_append(StrBuf *sb, const char *str, size_t len)
{
    if (len == 0 || !strbuf_room(sb, len)) return;
    memcpy(sb->data + sb->len, str, len);
    sb->len += len;
    sb->data[sb->len] = '\0';
}

static void strbuf_append_str(StrBuf *sb, const char *str)
{
    strbuf_append(sb, str, strlen(str));
}

static void strbuf_append_char(StrBuf *sb, char c)
{
    if (!strbuf_room(sb, 1)) return;
    sb->data[sb->len++] = c;
    sb->data[sb->len] = '\0';
}

/* The text built, which the caller owns — or NULL, the buffer freed, when the
 * builder failed. */
static char *strbuf_finish(StrBuf *sb)
{
    if (sb->failed) {
        free(sb->data);
        sb->data = NULL;
        return NULL;
    }
    return sb->data;
}

/* ================================================================== */
/*  JSON string escaping                                               */
/* ================================================================== */

static void strbuf_append_json_string(StrBuf *sb, const char *str, size_t len)
{
    strbuf_append_char(sb, '"');
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)str[i];
        switch (c) {
        case '"':
            strbuf_append_str(sb, "\\\"");
            break;
        case '\\':
            strbuf_append_str(sb, "\\\\");
            break;
        case '\b':
            strbuf_append_str(sb, "\\b");
            break;
        case '\f':
            strbuf_append_str(sb, "\\f");
            break;
        case '\n':
            strbuf_append_str(sb, "\\n");
            break;
        case '\r':
            strbuf_append_str(sb, "\\r");
            break;
        case '\t':
            strbuf_append_str(sb, "\\t");
            break;
        default:
            if (c < 0x20) {
                char esc[8];
                snprintf(esc, sizeof(esc), "\\u%04x", c);
                strbuf_append_str(sb, esc);
            } else {
                strbuf_append_char(sb, (char)c);
            }
            break;
        }
    }
    strbuf_append_char(sb, '"');
}

/* ================================================================== */
/*  Calendar validity                                                  */
/* ================================================================== */

static bool east_json_leap_year(int year)
{
    return (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
}

/* Days in `month` (1-12) of `year`; 0 when the month is out of range. The
 * civil-from-days arithmetic below happily turns 31 April into 1 May, so every
 * decode path checks the day against this before trusting it. */
static int east_json_days_in_month(int year, int month)
{
    static const int days[12] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    if (month < 1 || month > 12) return 0;
    if (month == 2 && east_json_leap_year(year)) return 29;
    return days[month - 1];
}

/* ================================================================== */
/*  DateTime: RFC 3339 date-time text                                  */
/* ================================================================== */

/* The first and last instants a DateTime holds on every runtime, in epoch
 * milliseconds: 0001-01-01T00:00:00.000Z and 9999-12-31T23:59:59.999Z.
 * Python's datetime starts at year 1, so an instant outside them has no value
 * there. */
#define JSON_DATETIME_MIN_MS INT64_C(-62135596800000)
#define JSON_DATETIME_MAX_MS INT64_C(253402300799999)

/* Why a text is not a DateTime, in the order json_parse_datetime finds it. */
enum {
    JSON_DATETIME_OK = 0,
    JSON_DATETIME_SHAPE,    /* not RFC 3339's date-time production */
    JSON_DATETIME_FIELD,    /* a field or the offset out of bounds, or a :60 not at 23:59 UTC */
    JSON_DATETIME_CALENDAR, /* a day the written month does not have */
    JSON_DATETIME_RANGE,    /* an instant outside 0001-9999 */
};

/* `n` ASCII digits at s[at], as a number. False when any is not one — never a
 * locale's digit class, so a Bengali four is not a digit here. The caller
 * guarantees the bytes exist. */
static bool json_ascii_digits(const char *s, size_t at, size_t n, int *out)
{
    int value = 0;
    for (size_t i = 0; i < n; i++) {
        char c = s[at + i];
        if (c < '0' || c > '9') return false;
        value = value * 10 + (c - '0');
    }
    *out = value;
    return true;
}

/* Days from 1970-01-01 to a proleptic Gregorian date — Howard Hinnant's
 * days_from_civil, exact for every year a DateTime holds. */
static int64_t json_days_from_civil(int64_t year, int64_t month, int64_t day)
{
    int64_t y = month <= 2 ? year - 1 : year;
    int64_t era = (y >= 0 ? y : y - 399) / 400;
    int64_t yoe = y - era * 400;
    int64_t doy = (153 * (month > 2 ? month - 3 : month + 9) + 2) / 5 + day - 1;
    int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + doe - 719468;
}

/* An RFC 3339 date-time (§5.6) — the text JSON Schema's format "date-time"
 * names, and so what jsonSchemaFor publishes for a DateTime — as epoch
 * milliseconds in *epoch_ms_out, or the first fault found (JSON_DATETIME_*).
 *
 * The one DateTime parser behind every decode here: both whole-document
 * decoders and the strict reader, which is also python's codec and reader. Its
 * twin is jsonParseDateTime in libs/east/src/serialization/json.ts, which the
 * TypeScript codec and east-node's reader share; the compliance corpora pin
 * that the two agree case for case.
 *
 * A "T" or "t", any number of fractional digits, and "Z", "z" or a +HH:MM /
 * -HH:MM offset, in ASCII digits and nothing else. The offset is applied, so
 * the instant is UTC. Fractional digits past the third are dropped — the
 * floor, so nothing carries into the next second. A leap second (:60, valid
 * only at 23:59 UTC) reads as the Unix time its fields add up to: 23:59:60.500Z
 * is 00:00:00.500Z of the next day. Whether the written day exists is judged
 * on the written date; an offset cannot make 30 February real. */
int east_json_parse_datetime_ex(const char *s, size_t len, bool allow_missing_offset,
                                int64_t *epoch_ms_out)
{
    /* YYYY-MM-DD, then T or t, then HH:MM:SS. */
    int year, month, day, hour, minute, second;
    if (len < (allow_missing_offset ? 19u : 20u)) return JSON_DATETIME_SHAPE;
    if (!json_ascii_digits(s, 0, 4, &year) || s[4] != '-' || !json_ascii_digits(s, 5, 2, &month) ||
        s[7] != '-' || !json_ascii_digits(s, 8, 2, &day) || (s[10] != 'T' && s[10] != 't') ||
        !json_ascii_digits(s, 11, 2, &hour) || s[13] != ':' ||
        !json_ascii_digits(s, 14, 2, &minute) || s[16] != ':' ||
        !json_ascii_digits(s, 17, 2, &second))
        return JSON_DATETIME_SHAPE;

    /* An optional fraction of at least one digit, of which three are kept. */
    size_t at = 19;
    int millis = 0;
    if (at < len && s[at] == '.') {
        size_t first = ++at;
        while (at < len && s[at] >= '0' && s[at] <= '9') {
            if (at - first < 3) millis = millis * 10 + (s[at] - '0');
            at++;
        }
        size_t digits = at - first;
        if (digits == 0) return JSON_DATETIME_SHAPE;
        for (size_t i = digits; i < 3; i++)
            millis *= 10;
    }

    /* Z, z, or +HH:MM / -HH:MM — and nothing after it (or end of string when
     * allow_missing_offset is true for CSV, defaulting to UTC +00:00). */
    int sign = 0, offset_hours = 0, offset_minutes = 0;
    if (at >= len) {
        if (!allow_missing_offset) return JSON_DATETIME_SHAPE;
    } else if (s[at] == 'Z' || s[at] == 'z') {
        at += 1;
    } else if (s[at] == '+' || s[at] == '-') {
        sign = s[at] == '-' ? -1 : 1;
        if (len - at < 6 || !json_ascii_digits(s, at + 1, 2, &offset_hours) || s[at + 3] != ':' ||
            !json_ascii_digits(s, at + 4, 2, &offset_minutes))
            return JSON_DATETIME_SHAPE;
        at += 6;
    } else {
        return JSON_DATETIME_SHAPE;
    }
    if (at != len) return JSON_DATETIME_SHAPE;

    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60 ||
        offset_hours > 23 || offset_minutes > 59)
        return JSON_DATETIME_FIELD;
    int64_t offset = (int64_t)sign * (offset_hours * 60 + offset_minutes);
    /* RFC 3339 §5.7: a leap second is 23:59:60 in UTC, whatever the offset. */
    if (second == 60) {
        int64_t utc_minute = ((int64_t)hour * 60 + minute - offset) % 1440;
        if (utc_minute < 0) utc_minute += 1440;
        if (utc_minute != 23 * 60 + 59) return JSON_DATETIME_FIELD;
    }
    if (day > east_json_days_in_month(year, month)) return JSON_DATETIME_CALENDAR;

    int64_t ms = json_days_from_civil(year, month, day) * INT64_C(86400000) +
                 ((int64_t)hour * 3600 + minute * 60 + second) * 1000 + millis -
                 offset * INT64_C(60000);
    if (ms < JSON_DATETIME_MIN_MS || ms > JSON_DATETIME_MAX_MS) return JSON_DATETIME_RANGE;
    *epoch_ms_out = ms;
    return JSON_DATETIME_OK;
}

static int json_parse_datetime(const char *s, size_t len, int64_t *epoch_ms_out)
{
    return east_json_parse_datetime_ex(s, len, false, epoch_ms_out);
}

/* ================================================================== */
/*  Integer lexical form                                               */
/* ================================================================== */

/* The decimal spelling East JSON writes: an optional '-', then either "0"
 * alone or digits with no leading zero. Says nothing about magnitude — a
 * caller that needs the i64 bound checks it separately, so a value that is
 * merely too large is not reported as though it were malformed. */
static bool east_json_integer_form(const char *s, size_t len)
{
    if (len == 0) return false;
    size_t i = 0;
    if (s[0] == '-') {
        i = 1;
        if (len == 1) return false;
    }
    /* "0" is the only spelling starting with zero, and it is never signed. */
    if (s[i] == '0') return i == 0 && len == 1;
    for (size_t k = i; k < len; k++) {
        if (s[k] < '0' || s[k] > '9') return false;
    }
    return true;
}

/* ================================================================== */
/*  Option: the one type-directed choice of form                       */
/* ================================================================== */

/* Whether `type` is the exact Option shape — Variant { none: Null, some: T }.
 * Cases are sorted, so none is at 0 and some at 1; a `none` carrying anything
 * but Null could not be written as a bare null, so its type is checked too. */
static bool json_is_option_type(const EastType *type)
{
    if (!type || type->kind != EAST_TYPE_VARIANT || type->data.variant.num_cases != 2) return false;
    const EastTypeField *cases = type->data.variant.cases;
    return strcmp(cases[0].name, "none") == 0 && cases[0].type &&
           cases[0].type->kind == EAST_TYPE_NULL && strcmp(cases[1].name, "some") == 0;
}

/* The payload type of an Option that East JSON encodes flat — null for none,
 * the payload's own encoding for some — or NULL when `type` is not an Option
 * or its payload can itself encode as null: Null, or another Option, looking
 * through Recursive. The one rule every runtime applies, with no option, mode
 * or policy: the encoder, both whole-document decoders and the strict reader
 * below (python's codec and reader too), and the schema pair in TypeScript
 * and python. Only Option<Null> and Option<Option<T>> keep the tagged Variant
 * form, which is what keeps some(none) distinct from none. */
static EastType *json_flat_option_payload(EastType *type)
{
    if (!json_is_option_type(type)) return NULL;
    EastType *payload = type->data.variant.cases[1].type;
    /* Look through Recursive to the type actually encoded there. A wrapper's
     * back-references ARE the wrapper in this representation, so a bounded
     * walk enters every scope once, and a type that only refers to itself —
     * one with no values — cannot loop. */
    EastType *inner = payload;
    for (int hops = 0; inner && inner->kind == EAST_TYPE_RECURSIVE && hops < 64; hops++) {
        /* A wrapper not yet closed encodes as null: nothing to be flat over. */
        if (!inner->data.recursive.node) return NULL;
        inner = inner->data.recursive.node;
    }
    if (!inner || inner->kind == EAST_TYPE_NULL || json_is_option_type(inner)) return NULL;
    return payload;
}

/* ================================================================== */
/*  JSON Encoder (type-driven)                                         */
/* ================================================================== */

static void json_encode_value(StrBuf *sb, EastValue *value, EastType *type);

static void json_encode_value(StrBuf *sb, EastValue *value, EastType *type)
{
    if (!value || !type) {
        strbuf_append_str(sb, "null");
        return;
    }

    switch (type->kind) {
    case EAST_TYPE_NEVER:
        strbuf_append_str(sb, "null");
        break;

    case EAST_TYPE_NULL:
        strbuf_append_str(sb, "null");
        break;

    case EAST_TYPE_BOOLEAN:
        strbuf_append_str(sb, value->data.boolean ? "true" : "false");
        break;

    case EAST_TYPE_INTEGER: {
        /* Encode integer as JSON string to preserve 64-bit precision */
        char numbuf[32];
        snprintf(numbuf, sizeof(numbuf), "\"%lld\"", (long long)value->data.integer);
        strbuf_append_str(sb, numbuf);
        break;
    }

    case EAST_TYPE_FLOAT: {
        double f = value->data.float64;
        if (f != f) {
            /* NaN */
            strbuf_append_str(sb, "\"NaN\"");
        } else if (isinf(f)) {
            strbuf_append_str(sb, f > 0 ? "\"Infinity\"" : "\"-Infinity\"");
        } else if (f == 0.0 && signbit(f)) {
            strbuf_append_str(sb, "\"-0.0\"");
        } else {
            char numbuf[64];
            /* If the float is an exact integer in safe range, emit as integer */
            if (f == (double)(long long)f && f >= -9007199254740992.0 && f <= 9007199254740992.0) {
                snprintf(numbuf, sizeof(numbuf), "%lld", (long long)f);
            } else {
                east_fmt_double(numbuf, sizeof(numbuf), f);
            }
            strbuf_append_str(sb, numbuf);
        }
        break;
    }

    case EAST_TYPE_STRING:
        strbuf_append_json_string(sb, value->data.string.data, value->data.string.len);
        break;

    case EAST_TYPE_DATETIME: {
        /* ISO 8601 with milliseconds and +00:00 timezone */
        int64_t millis = value->data.datetime;
        int64_t secs = millis / 1000;
        int64_t ms = millis % 1000;
        if (ms < 0) {
            ms += 1000;
            secs--;
        }

        /* Convert epoch seconds to date components */
        /* Using a simple gmtime-style calculation */
        struct {
            int year, month, day, hour, min, sec;
        } dt;

        /* Days from epoch */
        int64_t days = secs / 86400;
        int64_t rem = secs % 86400;
        if (rem < 0) {
            rem += 86400;
            days--;
        }

        dt.hour = (int)(rem / 3600);
        rem %= 3600;
        dt.min = (int)(rem / 60);
        dt.sec = (int)(rem % 60);

        /* Convert days since epoch to year/month/day */
        /* Algorithm from http://howardhinnant.github.io/date_algorithms.html */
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

        dt.year = (int)y;
        dt.month = (int)m;
        dt.day = (int)d;

        char datebuf[64];
        snprintf(datebuf, sizeof(datebuf), "\"%04d-%02d-%02dT%02d:%02d:%02d.%03d+00:00\"", dt.year,
                 dt.month, dt.day, dt.hour, dt.min, dt.sec, (int)ms);
        strbuf_append_str(sb, datebuf);
        break;
    }

    case EAST_TYPE_BLOB: {
        /* Encode as hex string "0x..." (matches TypeScript East JSON format) */
        strbuf_append_str(sb, "\"0x");
        for (size_t i = 0; i < value->data.blob.len; i++) {
            char hex[3];
            snprintf(hex, sizeof(hex), "%02x", value->data.blob.data[i]);
            strbuf_append_str(sb, hex);
        }
        strbuf_append_char(sb, '"');
        break;
    }

    case EAST_TYPE_ARRAY: {
        EastType *elem_type = type->data.element;
        strbuf_append_char(sb, '[');
        for (size_t i = 0; i < value->data.array.len; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            json_encode_value(sb, value->data.array.items[i], elem_type);
        }
        strbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_SET: {
        EastType *elem_type = type->data.element;
        strbuf_append_char(sb, '[');
        for (size_t i = 0; i < value->data.set.len; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            json_encode_value(sb, east_set_at(value, i), elem_type);
        }
        strbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_DICT: {
        EastType *key_type = type->data.dict.key;
        EastType *val_type = type->data.dict.value;
        strbuf_append_char(sb, '[');
        for (size_t i = 0; i < value->data.dict.len; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            strbuf_append_str(sb, "{\"key\":");
            json_encode_value(sb, east_dict_key_at(value, i), key_type);
            strbuf_append_str(sb, ",\"value\":");
            json_encode_value(sb, east_dict_val_at(value, i), val_type);
            strbuf_append_char(sb, '}');
        }
        strbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_STRUCT: {
        strbuf_append_char(sb, '{');
        size_t nf = type->data.struct_.num_fields;
        /* Struct values always have fields in type schema order */
        for (size_t i = 0; i < nf; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            const char *fname = type->data.struct_.fields[i].name;
            EastType *ftype = type->data.struct_.fields[i].type;
            strbuf_append_json_string(sb, fname, strlen(fname));
            strbuf_append_char(sb, ':');
            EastValue *fval = (value->kind == EAST_VAL_STRUCT && i < value->data.struct_.num_fields)
                                  ? value->data.struct_.field_values[i]
                                  : NULL;
            json_encode_value(sb, fval, ftype);
        }
        strbuf_append_char(sb, '}');
        break;
    }

    case EAST_TYPE_VARIANT: {
        EastType *flat = json_flat_option_payload(type);
        if (flat) {
            /* An Option whose payload never encodes as null: none is null and
             * some is the payload itself, at the Option's own position. */
            if (strcmp(east_variant_case_name(value), "none") == 0) {
                strbuf_append_str(sb, "null");
            } else {
                json_encode_value(sb, value->data.variant.value, flat);
            }
            break;
        }
        size_t ci = value->data.variant.case_idx;
        const char *case_name = east_variant_case_name(value);
        EastType *case_type =
            (ci < type->data.variant.num_cases) ? type->data.variant.cases[ci].type : NULL;
        strbuf_append_str(sb, "{\"type\":");
        strbuf_append_json_string(sb, case_name, strlen(case_name));
        strbuf_append_str(sb, ",\"value\":");
        json_encode_value(sb, value->data.variant.value, case_type);
        strbuf_append_char(sb, '}');
        break;
    }

    case EAST_TYPE_REF:
        /* Encode as single-element JSON array [value] */
        strbuf_append_char(sb, '[');
        json_encode_value(sb, value->data.ref.value, type->data.element);
        strbuf_append_char(sb, ']');
        break;

    case EAST_TYPE_VECTOR: {
        EastType *elem_type = type->data.element;
        size_t vlen = value->data.vector.len;
        strbuf_append_char(sb, '[');
        for (size_t i = 0; i < vlen; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            if (elem_type->kind == EAST_TYPE_FLOAT) {
                double v = ((double *)value->data.vector.data)[i];
                char numbuf[64];
                if (v != v) {
                    strbuf_append_str(sb, "\"NaN\"");
                } else if (isinf(v)) {
                    strbuf_append_str(sb, v > 0 ? "\"Infinity\"" : "\"-Infinity\"");
                } else {
                    east_fmt_double(numbuf, sizeof(numbuf), v);
                    strbuf_append_str(sb, numbuf);
                }
            } else if (elem_type->kind == EAST_TYPE_INTEGER) {
                char numbuf[32];
                snprintf(numbuf, sizeof(numbuf), "\"%lld\"",
                         (long long)((int64_t *)value->data.vector.data)[i]);
                strbuf_append_str(sb, numbuf);
            } else if (elem_type->kind == EAST_TYPE_BOOLEAN) {
                bool bv = ((bool *)value->data.vector.data)[i];
                strbuf_append_str(sb, bv ? "true" : "false");
            }
        }
        strbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_MATRIX: {
        EastType *elem_type = type->data.element;
        size_t rows = value->data.matrix.rows;
        size_t cols = value->data.matrix.cols;
        strbuf_append_char(sb, '[');
        for (size_t r = 0; r < rows; r++) {
            if (r > 0) strbuf_append_char(sb, ',');
            strbuf_append_char(sb, '[');
            for (size_t c = 0; c < cols; c++) {
                if (c > 0) strbuf_append_char(sb, ',');
                size_t idx = r * cols + c;
                if (elem_type->kind == EAST_TYPE_FLOAT) {
                    double v = ((double *)value->data.matrix.data)[idx];
                    char numbuf[64];
                    if (v != v) {
                        strbuf_append_str(sb, "\"NaN\"");
                    } else if (isinf(v)) {
                        strbuf_append_str(sb, v > 0 ? "\"Infinity\"" : "\"-Infinity\"");
                    } else {
                        east_fmt_double(numbuf, sizeof(numbuf), v);
                        strbuf_append_str(sb, numbuf);
                    }
                } else if (elem_type->kind == EAST_TYPE_INTEGER) {
                    char numbuf[32];
                    snprintf(numbuf, sizeof(numbuf), "\"%lld\"",
                             (long long)((int64_t *)value->data.matrix.data)[idx]);
                    strbuf_append_str(sb, numbuf);
                } else if (elem_type->kind == EAST_TYPE_BOOLEAN) {
                    bool bv = ((bool *)value->data.matrix.data)[idx];
                    strbuf_append_str(sb, bv ? "true" : "false");
                }
            }
            strbuf_append_char(sb, ']');
        }
        strbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_RECURSIVE:
        /* Unwrap: encode via the inner node type */
        if (type->data.recursive.node) {
            json_encode_value(sb, value, type->data.recursive.node);
        } else {
            strbuf_append_str(sb, "null");
        }
        break;

    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        /* Functions cannot be JSON-encoded */
        strbuf_append_str(sb, "null");
        break;
    }
}

char *east_json_encode(EastValue *value, EastType *type)
{
    StrBuf sb = strbuf_new(256);
    json_encode_value(&sb, value, type);
    return strbuf_finish(&sb);
}

/* ================================================================== */
/*  Minimal JSON Parser                                                */
/* ================================================================== */

typedef struct {
    const char *input;
    size_t pos;
    size_t len;
    int depth; /* current jp_decode recursion depth (untrusted-input guard) */
} JsonParser;

/* Maximum jp_decode recursion depth. JSON is an untrusted-input boundary;
 * a deeply nested document must fail cleanly rather than exhaust the C stack. */
#define JSON_MAX_DEPTH 2048

static void jp_skip_ws(JsonParser *p)
{
    while (p->pos < p->len) {
        char c = p->input[p->pos];
        if (c == ' ' || c == '\t' || c == '\n' || c == '\r') {
            p->pos++;
        } else {
            break;
        }
    }
}

static char jp_peek(JsonParser *p)
{
    jp_skip_ws(p);
    if (p->pos >= p->len) return '\0';
    return p->input[p->pos];
}

static bool jp_match(JsonParser *p, char c)
{
    jp_skip_ws(p);
    if (p->pos < p->len && p->input[p->pos] == c) {
        p->pos++;
        return true;
    }
    return false;
}

static bool jp_match_str(JsonParser *p, const char *s)
{
    jp_skip_ws(p);
    size_t slen = strlen(s);
    if (p->pos + slen <= p->len && memcmp(p->input + p->pos, s, slen) == 0) {
        p->pos += slen;
        return true;
    }
    return false;
}

/* Skip a JSON value of any type (for skipping unknown struct fields) */
static void jp_skip_json_value(JsonParser *p)
{
    jp_skip_ws(p);
    if (p->pos >= p->len) return;
    char c = p->input[p->pos];

    if (c == '"') {
        /* Skip string */
        p->pos++; /* skip opening quote */
        while (p->pos < p->len) {
            char sc = p->input[p->pos++];
            if (sc == '\\' && p->pos < p->len)
                p->pos++; /* skip escaped char */
            else if (sc == '"')
                break;
        }
    } else if (c == '{') {
        /* Skip object */
        p->pos++;
        int depth = 1;
        bool in_str = false;
        while (p->pos < p->len && depth > 0) {
            char oc = p->input[p->pos++];
            if (in_str) {
                if (oc == '\\' && p->pos < p->len)
                    p->pos++;
                else if (oc == '"')
                    in_str = false;
            } else {
                if (oc == '"')
                    in_str = true;
                else if (oc == '{')
                    depth++;
                else if (oc == '}')
                    depth--;
            }
        }
    } else if (c == '[') {
        /* Skip array */
        p->pos++;
        int depth = 1;
        bool in_str = false;
        while (p->pos < p->len && depth > 0) {
            char ac = p->input[p->pos++];
            if (in_str) {
                if (ac == '\\' && p->pos < p->len)
                    p->pos++;
                else if (ac == '"')
                    in_str = false;
            } else {
                if (ac == '"')
                    in_str = true;
                else if (ac == '[')
                    depth++;
                else if (ac == ']')
                    depth--;
            }
        }
    } else if (c == 't') {
        p->pos += 4; /* true */
        if (p->pos > p->len) p->pos = p->len;
    } else if (c == 'f') {
        p->pos += 5; /* false */
        if (p->pos > p->len) p->pos = p->len;
    } else if (c == 'n') {
        p->pos += 4; /* null */
        if (p->pos > p->len) p->pos = p->len;
    } else {
        /* Skip number */
        if (c == '-') p->pos++;
        while (p->pos < p->len &&
               (isdigit((unsigned char)p->input[p->pos]) || p->input[p->pos] == '.' ||
                p->input[p->pos] == 'e' || p->input[p->pos] == 'E' || p->input[p->pos] == '+' ||
                p->input[p->pos] == '-')) {
            p->pos++;
        }
    }
}

/* Parse a JSON string, returning a newly allocated C string.
 * Sets *out_len to the string length (excluding null terminator). */
static char *jp_parse_string(JsonParser *p, size_t *out_len)
{
    jp_skip_ws(p);
    if (p->pos >= p->len || p->input[p->pos] != '"') return NULL;
    p->pos++; /* skip opening quote */

    StrBuf sb = strbuf_new(64);
    while (p->pos < p->len) {
        char c = p->input[p->pos];
        if (c == '"') {
            p->pos++;
            if (out_len) *out_len = sb.len;
            return strbuf_finish(&sb);
        }
        if (c == '\\') {
            p->pos++;
            if (p->pos >= p->len) {
                free(sb.data);
                return NULL;
            }
            char esc = p->input[p->pos++];
            switch (esc) {
            case '"':
                strbuf_append_char(&sb, '"');
                break;
            case '\\':
                strbuf_append_char(&sb, '\\');
                break;
            case '/':
                strbuf_append_char(&sb, '/');
                break;
            case 'b':
                strbuf_append_char(&sb, '\b');
                break;
            case 'f':
                strbuf_append_char(&sb, '\f');
                break;
            case 'n':
                strbuf_append_char(&sb, '\n');
                break;
            case 'r':
                strbuf_append_char(&sb, '\r');
                break;
            case 't':
                strbuf_append_char(&sb, '\t');
                break;
            case 'u': {
                /* Parse 4-digit hex */
                if (p->pos + 4 > p->len) {
                    free(sb.data);
                    return NULL;
                }
                char hex[5];
                memcpy(hex, p->input + p->pos, 4);
                hex[4] = '\0';
                p->pos += 4;
                unsigned int cp = (unsigned int)strtoul(hex, NULL, 16);
                /* A high surrogate followed by an escaped low surrogate is ONE
                 * astral codepoint — JSON.parse and python's json join the
                 * pair, and decoding the halves separately produced CESU-8
                 * that doubled lengths and broke matching (#477). An unpaired
                 * surrogate keeps its 3-byte WTF-8 form, like JS strings. */
                if (cp >= 0xD800 && cp <= 0xDBFF && p->pos + 6 <= p->len &&
                    p->input[p->pos] == '\\' && p->input[p->pos + 1] == 'u') {
                    char hex_lo[5];
                    memcpy(hex_lo, p->input + p->pos + 2, 4);
                    hex_lo[4] = '\0';
                    unsigned int lo = (unsigned int)strtoul(hex_lo, NULL, 16);
                    if (lo >= 0xDC00 && lo <= 0xDFFF) {
                        p->pos += 6;
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    }
                }
                /* UTF-8 encode (1-4 bytes) */
                if (cp < 0x80) {
                    strbuf_append_char(&sb, (char)cp);
                } else if (cp < 0x800) {
                    strbuf_append_char(&sb, (char)(0xC0 | (cp >> 6)));
                    strbuf_append_char(&sb, (char)(0x80 | (cp & 0x3F)));
                } else if (cp < 0x10000) {
                    strbuf_append_char(&sb, (char)(0xE0 | (cp >> 12)));
                    strbuf_append_char(&sb, (char)(0x80 | ((cp >> 6) & 0x3F)));
                    strbuf_append_char(&sb, (char)(0x80 | (cp & 0x3F)));
                } else {
                    strbuf_append_char(&sb, (char)(0xF0 | (cp >> 18)));
                    strbuf_append_char(&sb, (char)(0x80 | ((cp >> 12) & 0x3F)));
                    strbuf_append_char(&sb, (char)(0x80 | ((cp >> 6) & 0x3F)));
                    strbuf_append_char(&sb, (char)(0x80 | (cp & 0x3F)));
                }
                break;
            }
            default:
                strbuf_append_char(&sb, esc);
                break;
            }
        } else {
            strbuf_append_char(&sb, c);
            p->pos++;
        }
    }
    /* Unterminated string */
    free(sb.data);
    return NULL;
}

/* Parse a JSON number, returning it as a double.
 * Also stores the raw string in raw_buf if non-NULL. */
static double jp_parse_number(JsonParser *p, char *raw_buf, size_t raw_cap)
{
    jp_skip_ws(p);
    size_t start = p->pos;
    if (p->pos < p->len && p->input[p->pos] == '-') p->pos++;
    while (p->pos < p->len && isdigit((unsigned char)p->input[p->pos]))
        p->pos++;
    if (p->pos < p->len && p->input[p->pos] == '.') {
        p->pos++;
        while (p->pos < p->len && isdigit((unsigned char)p->input[p->pos]))
            p->pos++;
    }
    if (p->pos < p->len && (p->input[p->pos] == 'e' || p->input[p->pos] == 'E')) {
        p->pos++;
        if (p->pos < p->len && (p->input[p->pos] == '+' || p->input[p->pos] == '-')) p->pos++;
        while (p->pos < p->len && isdigit((unsigned char)p->input[p->pos]))
            p->pos++;
    }
    size_t numlen = p->pos - start;
    if (raw_buf && numlen < raw_cap) {
        memcpy(raw_buf, p->input + start, numlen);
        raw_buf[numlen] = '\0';
    }
    char tmp[128];
    if (numlen >= sizeof(tmp)) numlen = sizeof(tmp) - 1;
    memcpy(tmp, p->input + start, numlen);
    tmp[numlen] = '\0';
    return east_strtod_c(tmp, NULL);
}

/* ================================================================== */
/*  $ref decode context for structural sharing in recursive types      */
/* ================================================================== */

#include "east/hashmap.h"

typedef struct {
    char **segments; /* path segment stack */
    size_t len;
    size_t cap;
    Hashmap *cache; /* path_key -> EastValue* (retained) */
} JRefCtx;

static JRefCtx *jref_ctx_new(void)
{
    JRefCtx *ctx = calloc(1, sizeof(JRefCtx));
    if (!ctx) return NULL;
    ctx->cap = 64;
    ctx->segments = calloc(ctx->cap, sizeof(char *));
    ctx->cache = hashmap_new();
    return ctx;
}

static void jref_ctx_free(JRefCtx *ctx)
{
    if (!ctx) return;
    for (size_t i = 0; i < ctx->len; i++)
        free(ctx->segments[i]);
    free(ctx->segments);
    hashmap_free(ctx->cache, (void (*)(void *))east_value_release);
    free(ctx);
}

static void jref_push(JRefCtx *ctx, const char *seg)
{
    if (ctx->len >= ctx->cap) {
        ctx->cap *= 2;
        ctx->segments = realloc(ctx->segments, ctx->cap * sizeof(char *));
    }
    ctx->segments[ctx->len++] = strdup(seg);
}

static void jref_pop(JRefCtx *ctx)
{
    if (ctx->len > 0) {
        free(ctx->segments[--ctx->len]);
    }
}

/* Build the path key for current position: "/seg1/seg2/..." */
static char *jref_path_key(JRefCtx *ctx)
{
    StrBuf sb = strbuf_new(128);
    for (size_t i = 0; i < ctx->len; i++) {
        strbuf_append_char(&sb, '/');
        /* RFC 6901 escaping: ~ -> ~0, / -> ~1 */
        const char *s = ctx->segments[i];
        for (; *s; s++) {
            if (*s == '~')
                strbuf_append_str(&sb, "~0");
            else if (*s == '/')
                strbuf_append_str(&sb, "~1");
            else
                strbuf_append_char(&sb, *s);
        }
    }
    return strbuf_finish(&sb);
}

static void jref_register(JRefCtx *ctx, EastValue *val)
{
    char *key = jref_path_key(ctx);
    if (!key) return;
    east_value_retain(val);
    if (!hashmap_set(ctx->cache, key, val)) east_value_release(val);
    free(key);
}

/* Resolve a relative reference like "10#0/Let/variable/Variable/location" */
static EastValue *jref_resolve(JRefCtx *ctx, const char *ref_str)
{
    /* Parse "N#remaining_path" */
    const char *hash = strchr(ref_str, '#');
    if (!hash) return NULL;

    int up_levels = atoi(ref_str);
    const char *remaining = hash + 1;

    /* Compute base: current path minus up_levels */
    size_t base_len = ctx->len;
    if ((size_t)up_levels > base_len) return NULL;
    base_len -= (size_t)up_levels;

    /* Build target path key */
    StrBuf sb = strbuf_new(128);
    for (size_t i = 0; i < base_len; i++) {
        strbuf_append_char(&sb, '/');
        const char *s = ctx->segments[i];
        for (; *s; s++) {
            if (*s == '~')
                strbuf_append_str(&sb, "~0");
            else if (*s == '/')
                strbuf_append_str(&sb, "~1");
            else
                strbuf_append_char(&sb, *s);
        }
    }

    /* Append remaining path components */
    if (*remaining) {
        strbuf_append_char(&sb, '/');
        /* remaining is already in escaped JSON Pointer form */
        strbuf_append_str(&sb, remaining);
    }

    char *key = strbuf_finish(&sb);
    EastValue *val = hashmap_get(ctx->cache, key);
    free(key);

    if (val) east_value_retain(val);
    return val;
}

/* ================================================================== */
/*  JSON decode error context                                          */
/* ================================================================== */

typedef struct {
    char *message; /* e.g. "expected null, got 123" */
    char *path;    /* e.g. "[1].value" or "" */
} JDecodeErr;

static void jde_init(JDecodeErr *e)
{
    e->message = NULL;
    e->path = NULL;
}

static void jde_free(JDecodeErr *e)
{
    free(e->message);
    free(e->path);
    e->message = NULL;
    e->path = NULL;
}

/* Set error message (takes ownership of msg) */
static void jde_set_msg(JDecodeErr *e, char *msg)
{
    free(e->message);
    e->message = msg;
    free(e->path);
    e->path = NULL;
}

/* Set error with path */
static void jde_set_msg_path(JDecodeErr *e, char *msg, char *path)
{
    free(e->message);
    e->message = msg;
    free(e->path);
    e->path = path;
}

/* Prepend a path segment to existing error path.
 * segment is like "[0]", ".fieldname", ".casename" */
static void jde_prepend_path(JDecodeErr *e, const char *segment)
{
    if (!e->message) return;
    if (!e->path || e->path[0] == '\0') {
        free(e->path);
        e->path = strdup(segment);
    } else {
        size_t slen = strlen(segment);
        size_t plen = strlen(e->path);
        char *np = malloc(slen + plen + 1);
        memcpy(np, segment, slen);
        memcpy(np + slen, e->path, plen + 1);
        free(e->path);
        e->path = np;
    }
}

/* Extract the raw JSON text for the value at current position.
 * Advances p->pos past the value. Returns allocated string. */
static char *jp_extract_raw_value(JsonParser *p)
{
    jp_skip_ws(p);
    size_t start = p->pos;
    jp_skip_json_value(p);
    size_t end = p->pos;
    if (end <= start) return strdup("null");
    char *raw = malloc(end - start + 1);
    memcpy(raw, p->input + start, end - start);
    raw[end - start] = '\0';
    return raw;
}

/* Format: "expected X, got Y" — Y is the raw JSON at current position */
static char *jp_fmt_error(JsonParser *p, const char *reason)
{
    char *raw = jp_extract_raw_value(p);
    size_t rlen = strlen(reason);
    size_t rawlen = strlen(raw);
    char *msg = malloc(rlen + rawlen + 8);
    snprintf(msg, rlen + rawlen + 8, "%s, got %s", reason, raw);
    free(raw);
    return msg;
}

/* Format error without "got" part */
static char *jp_fmt_error_no_got(const char *reason)
{
    return strdup(reason);
}

/* Format: "reason, got RAW" where RAW is already a string */
static char *jp_fmt_error_raw(const char *reason, const char *raw)
{
    size_t rlen = strlen(reason);
    size_t rawlen = strlen(raw);
    char *msg = malloc(rlen + rawlen + 8);
    snprintf(msg, rlen + rawlen + 8, "%s, got %s", reason, raw);
    return msg;
}

/* ================================================================== */
/*  Type-driven JSON decoder with $ref support                         */
/* ================================================================== */

static int jp_debug = 0;

/* Forward declarations */
static EastValue *jp_decode(JsonParser *p, EastType *type, JRefCtx *ctx);
static EastValue *jp_decode_inner(JsonParser *p, EastType *type, JRefCtx *ctx);
static EastValue *jp_decode_err_inner(JsonParser *p, EastType *type, JRefCtx *ctx, JDecodeErr *err);
static EastValue *jp_decode_err(JsonParser *p, EastType *type, JRefCtx *ctx, JDecodeErr *err);

/* Try to parse {"$ref":"..."} — returns resolved value or NULL (restoring pos) */
static EastValue *jp_try_ref(JsonParser *p, JRefCtx *ctx)
{
    if (!ctx) return NULL;
    jp_skip_ws(p);
    if (p->pos >= p->len || p->input[p->pos] != '{') return NULL;

    size_t save = p->pos;
    p->pos++; /* skip { */
    jp_skip_ws(p);

    /* Check for "$ref" key */
    if (p->pos + 5 < p->len && p->input[p->pos] == '"' &&
        memcmp(p->input + p->pos, "\"$ref\"", 6) == 0) {
        p->pos += 6;
        jp_skip_ws(p);
        if (p->pos < p->len && p->input[p->pos] == ':') {
            p->pos++;
            size_t ref_len;
            char *ref_str = jp_parse_string(p, &ref_len);
            if (ref_str) {
                jp_skip_ws(p);
                if (p->pos < p->len && p->input[p->pos] == '}') {
                    p->pos++; /* skip } */
                    EastValue *resolved = jref_resolve(ctx, ref_str);
                    free(ref_str);
                    return resolved;
                }
                free(ref_str);
            }
        }
    }

    /* Not a $ref — backtrack */
    p->pos = save;
    return NULL;
}

/* Parse a JSON array/set with $ref + path tracking */
static EastValue *jp_decode_array(JsonParser *p, EastType *type, JRefCtx *ctx)
{
    /* Check for $ref */
    EastValue *ref = jp_try_ref(p, ctx);
    if (ref) return ref;

    EastType *elem_type = type->data.element;
    EastValue *arr;

    if (type->kind == EAST_TYPE_SET) {
        arr = east_set_new(elem_type);
    } else {
        arr = east_array_new(elem_type);
    }
    if (!arr) return NULL;

    /* Register in cache BEFORE parsing elements (for forward refs) */
    if (ctx) jref_register(ctx, arr);

    if (!jp_match(p, '[')) {
        east_value_release(arr);
        return NULL;
    }

    if (jp_peek(p) != ']') {
        size_t idx = 0;
        for (;;) {
            char idx_str[24];
            snprintf(idx_str, sizeof(idx_str), "%zu", idx);
            if (ctx) jref_push(ctx, idx_str);

            EastValue *elem = jp_decode(p, elem_type, ctx);

            if (ctx) jref_pop(ctx);

            if (!elem) {
                east_value_release(arr);
                return NULL;
            }
            if (type->kind == EAST_TYPE_SET) {
                east_set_insert(arr, elem);
            } else {
                east_array_push(arr, elem);
            }
            east_value_release(elem);
            idx++;
            if (!jp_match(p, ',')) break;
        }
    }

    if (!jp_match(p, ']')) {
        east_value_release(arr);
        return NULL;
    }
    return arr;
}

/* Parse a JSON value guided by the East type, with $ref context */
static EastValue *jp_decode(JsonParser *p, EastType *type, JRefCtx *ctx)
{
    if (!type) return NULL;
    if (p->depth >= JSON_MAX_DEPTH) return NULL;
    p->depth++;
    EastValue *r = jp_decode_inner(p, type, ctx);
    p->depth--;
    return r;
}

static EastValue *jp_decode_inner(JsonParser *p, EastType *type, JRefCtx *ctx)
{
    switch (type->kind) {
    case EAST_TYPE_NULL: {
        if (jp_match_str(p, "null")) return east_null();
        return NULL;
    }

    case EAST_TYPE_BOOLEAN: {
        if (jp_match_str(p, "true")) return east_boolean(true);
        if (jp_match_str(p, "false")) return east_boolean(false);
        return NULL;
    }

    case EAST_TYPE_INTEGER: {
        size_t slen;
        char *s = jp_parse_string(p, &slen);
        if (!s) return NULL;
        char *end;
        long long val = strtoll(s, &end, 10);
        free(s);
        return east_integer((int64_t)val);
    }

    case EAST_TYPE_FLOAT: {
        jp_skip_ws(p);
        char c = jp_peek(p);
        if (c == '"') {
            size_t slen;
            char *s = jp_parse_string(p, &slen);
            if (!s) return NULL;
            double v = 0.0;
            if (strcmp(s, "NaN") == 0)
                v = NAN;
            else if (strcmp(s, "Infinity") == 0)
                v = INFINITY;
            else if (strcmp(s, "-Infinity") == 0)
                v = -INFINITY;
            else if (strcmp(s, "-0.0") == 0)
                v = -0.0;
            else
                v = east_strtod_c(s, NULL);
            free(s);
            return east_float(v);
        }
        double v = jp_parse_number(p, NULL, 0);
        return east_float(v);
    }

    case EAST_TYPE_STRING: {
        size_t slen;
        char *s = jp_parse_string(p, &slen);
        if (!s) return NULL;
        EastValue *val = east_string_len(s, slen);
        free(s);
        return val;
    }

    case EAST_TYPE_DATETIME: {
        size_t slen;
        char *s = jp_parse_string(p, &slen);
        if (!s) return NULL;
        int64_t epoch_ms = 0;
        int fault = json_parse_datetime(s, slen, &epoch_ms);
        free(s);
        if (fault != JSON_DATETIME_OK) return NULL;
        return east_datetime(epoch_ms);
    }

    case EAST_TYPE_BLOB: {
        /* Decode hex string "0x..." (matches TypeScript East JSON format) */
        size_t slen;
        char *s = jp_parse_string(p, &slen);
        if (!s) return NULL;
        /* Strip "0x" prefix */
        const char *hex = s;
        size_t hex_len = slen;
        if (hex_len >= 2 && hex[0] == '0' && hex[1] == 'x') {
            hex += 2;
            hex_len -= 2;
        }
        size_t blob_len = hex_len / 2;
        uint8_t *decoded = malloc(blob_len > 0 ? blob_len : 1);
        if (!decoded) {
            free(s);
            return NULL;
        }
        for (size_t i = 0; i < blob_len; i++) {
            unsigned int byte_val = 0;
            char byte_hex[3] = {hex[i * 2], hex[i * 2 + 1], '\0'};
            sscanf(byte_hex, "%02x", &byte_val);
            decoded[i] = (uint8_t)byte_val;
        }
        free(s);
        EastValue *val = east_blob(decoded, blob_len);
        free(decoded);
        return val;
    }

    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
        return jp_decode_array(p, type, ctx);

    case EAST_TYPE_DICT: {
        EastValue *ref = jp_try_ref(p, ctx);
        if (ref) return ref;

        EastType *key_type = type->data.dict.key;
        EastType *val_type = type->data.dict.value;
        EastValue *dict = east_dict_new(key_type, val_type);
        if (!dict) return NULL;

        if (ctx) jref_register(ctx, dict);

        if (!jp_match(p, '[')) {
            east_value_release(dict);
            return NULL;
        }

        if (jp_peek(p) != ']') {
            size_t idx = 0;
            for (;;) {
                if (!jp_match(p, '{')) {
                    east_value_release(dict);
                    return NULL;
                }

                EastValue *k = NULL;
                EastValue *v = NULL;

                for (int fi = 0; fi < 2; fi++) {
                    size_t fname_len;
                    char *fname = jp_parse_string(p, &fname_len);
                    if (!fname) {
                        east_value_release(dict);
                        return NULL;
                    }
                    jp_match(p, ':');
                    if (strcmp(fname, "key") == 0) {
                        char seg[32];
                        snprintf(seg, sizeof(seg), "%zu", idx);
                        if (ctx) {
                            jref_push(ctx, seg);
                            jref_push(ctx, "key");
                        }
                        k = jp_decode(p, key_type, ctx);
                        if (ctx) {
                            jref_pop(ctx);
                            jref_pop(ctx);
                        }
                    } else if (strcmp(fname, "value") == 0) {
                        char seg[32];
                        snprintf(seg, sizeof(seg), "%zu", idx);
                        if (ctx) {
                            jref_push(ctx, seg);
                            jref_push(ctx, "value");
                        }
                        v = jp_decode(p, val_type, ctx);
                        if (ctx) {
                            jref_pop(ctx);
                            jref_pop(ctx);
                        }
                    }
                    free(fname);
                    if (fi == 0) jp_match(p, ',');
                }

                if (!jp_match(p, '}')) {
                    if (k) east_value_release(k);
                    if (v) east_value_release(v);
                    east_value_release(dict);
                    return NULL;
                }

                if (k && v) east_dict_set(dict, k, v);
                if (k) east_value_release(k);
                if (v) east_value_release(v);
                idx++;

                if (!jp_match(p, ',')) break;
            }
        }

        if (!jp_match(p, ']')) {
            east_value_release(dict);
            return NULL;
        }
        return dict;
    }

    case EAST_TYPE_STRUCT: {
        EastValue *ref = jp_try_ref(p, ctx);
        if (ref) return ref;

        if (!jp_match(p, '{')) return NULL;

        size_t nf = type->data.struct_.num_fields;
        const char **names = calloc(nf, sizeof(char *));
        EastValue **values = calloc(nf, sizeof(EastValue *));
        if (!names || !values) {
            free(names);
            free(values);
            return NULL;
        }

        for (size_t i = 0; i < nf; i++) {
            names[i] = type->data.struct_.fields[i].name;
            values[i] = NULL;
        }

        if (jp_peek(p) != '}') {
            for (;;) {
                size_t fname_len;
                char *fname = jp_parse_string(p, &fname_len);
                if (!fname) goto struct_fail;
                jp_match(p, ':');

                EastType *ftype = NULL;
                size_t fidx = 0;
                for (size_t i = 0; i < nf; i++) {
                    if (strcmp(names[i], fname) == 0) {
                        ftype = type->data.struct_.fields[i].type;
                        fidx = i;
                        break;
                    }
                }

                if (ftype) {
                    if (ctx) jref_push(ctx, fname);
                    values[fidx] = jp_decode(p, ftype, ctx);
                    if (ctx) jref_pop(ctx);
                } else {
                    /* Skip unknown field — use generic JSON skip */
                    jp_skip_json_value(p);
                }
                free(fname);

                if (!jp_match(p, ',')) break;
            }
        }

        if (!jp_match(p, '}')) goto struct_fail;

        for (size_t i = 0; i < nf; i++) {
            if (!values[i]) values[i] = east_null();
        }

        EastValue *result = east_struct_new(names, values, nf, type);
        for (size_t i = 0; i < nf; i++) {
            east_value_release(values[i]);
        }
        free(names);
        free(values);
        return result;

    struct_fail:
        for (size_t i = 0; i < nf; i++) {
            if (values[i]) east_value_release(values[i]);
        }
        free(names);
        free(values);
        return NULL;
    }

    case EAST_TYPE_VARIANT: {
        EastType *flat = json_flat_option_payload(type);
        if (flat) {
            /* null is none; anything else is the payload, read where the
             * Option stands — the same document value, so the same depth and
             * no aliasing-path segment. */
            if (jp_match_str(p, "null")) {
                EastValue *nothing = east_null();
                EastValue *result = east_variant_new("none", nothing, type);
                east_value_release(nothing);
                return result;
            }
            EastValue *inner = jp_decode_inner(p, flat, ctx);
            if (!inner) return NULL;
            EastValue *result = east_variant_new("some", inner, type);
            east_value_release(inner);
            return result;
        }

        EastValue *ref = jp_try_ref(p, ctx);
        if (ref) return ref;

        if (!jp_match(p, '{')) return NULL;

        char *case_name = NULL;
        EastValue *case_value = NULL;

        for (int fi = 0; fi < 2; fi++) {
            size_t fname_len;
            char *fname = jp_parse_string(p, &fname_len);
            if (!fname) {
                free(case_name);
                return NULL;
            }
            jp_match(p, ':');

            if (strcmp(fname, "type") == 0) {
                size_t cn_len;
                case_name = jp_parse_string(p, &cn_len);
            } else if (strcmp(fname, "value") == 0) {
                EastType *case_type = NULL;
                if (case_name) {
                    for (size_t i = 0; i < type->data.variant.num_cases; i++) {
                        if (strcmp(type->data.variant.cases[i].name, case_name) == 0) {
                            case_type = type->data.variant.cases[i].type;
                            break;
                        }
                    }
                }
                if (case_type) {
                    if (ctx) jref_push(ctx, case_name);
                    case_value = jp_decode(p, case_type, ctx);
                    if (ctx) jref_pop(ctx);
                } else {
                    jp_skip_json_value(p);
                }
            }
            free(fname);
            if (fi == 0) jp_match(p, ',');
        }

        if (!jp_match(p, '}')) {
            free(case_name);
            if (case_value) east_value_release(case_value);
            return NULL;
        }

        if (!case_name) {
            if (case_value) east_value_release(case_value);
            return NULL;
        }
        if (!case_value) case_value = east_null();

        EastValue *result = east_variant_new(case_name, case_value, type);
        east_value_release(case_value);
        free(case_name);
        return result;
    }

    case EAST_TYPE_REF: {
        EastValue *ref = jp_try_ref(p, ctx);
        if (ref) return ref;

        /* Ref is encoded as single-element JSON array [value] */
        if (!jp_match(p, '[')) return NULL;
        EastValue *inner = jp_decode(p, type->data.element, ctx);
        if (!inner) return NULL;
        if (!jp_match(p, ']')) {
            east_value_release(inner);
            return NULL;
        }

        if (ctx) jref_register(ctx, inner);

        EastValue *result = east_ref_new(inner);
        east_value_release(inner);
        return result;
    }

    case EAST_TYPE_VECTOR: {
        EastType *elem_type = type->data.element;
        if (!jp_match(p, '[')) return NULL;

        size_t cap = 16, len = 0;
        void *tmp_data = NULL;
        size_t elem_size = 0;

        if (elem_type->kind == EAST_TYPE_FLOAT) {
            elem_size = sizeof(double);
        } else if (elem_type->kind == EAST_TYPE_INTEGER) {
            elem_size = sizeof(int64_t);
        } else if (elem_type->kind == EAST_TYPE_BOOLEAN) {
            elem_size = sizeof(bool);
        }

        tmp_data = malloc(cap * elem_size);
        if (!tmp_data) return NULL;

        if (jp_peek(p) != ']') {
            for (;;) {
                if (len >= cap) {
                    cap *= 2;
                    void *nd = realloc(tmp_data, cap * elem_size);
                    if (!nd) {
                        free(tmp_data);
                        return NULL;
                    }
                    tmp_data = nd;
                }

                EastValue *elem = jp_decode(p, elem_type, ctx);
                if (!elem) {
                    free(tmp_data);
                    return NULL;
                }

                if (elem_type->kind == EAST_TYPE_FLOAT) {
                    ((double *)tmp_data)[len] = elem->data.float64;
                } else if (elem_type->kind == EAST_TYPE_INTEGER) {
                    ((int64_t *)tmp_data)[len] = elem->data.integer;
                } else if (elem_type->kind == EAST_TYPE_BOOLEAN) {
                    ((bool *)tmp_data)[len] = elem->data.boolean;
                }
                east_value_release(elem);
                len++;

                if (!jp_match(p, ',')) break;
            }
        }

        if (!jp_match(p, ']')) {
            free(tmp_data);
            return NULL;
        }

        EastValue *vec = east_vector_new(elem_type, len);
        if (vec && len > 0) {
            memcpy(vec->data.vector.data, tmp_data, len * elem_size);
        }
        free(tmp_data);
        return vec;
    }

    case EAST_TYPE_MATRIX: {
        EastType *elem_type = type->data.element;
        if (!jp_match(p, '[')) return NULL;

        size_t rows = 0, cols = 0;
        size_t cap_flat = 64;
        size_t elem_size = 0;

        if (elem_type->kind == EAST_TYPE_FLOAT) {
            elem_size = sizeof(double);
        } else if (elem_type->kind == EAST_TYPE_INTEGER) {
            elem_size = sizeof(int64_t);
        } else if (elem_type->kind == EAST_TYPE_BOOLEAN) {
            elem_size = sizeof(bool);
        }

        void *flat_data = malloc(cap_flat * elem_size);
        if (!flat_data) return NULL;
        size_t flat_len = 0;

        if (jp_peek(p) != ']') {
            for (;;) {
                if (!jp_match(p, '[')) {
                    free(flat_data);
                    return NULL;
                }

                size_t row_cols = 0;
                if (jp_peek(p) != ']') {
                    for (;;) {
                        if (flat_len >= cap_flat) {
                            cap_flat *= 2;
                            void *nd = realloc(flat_data, cap_flat * elem_size);
                            if (!nd) {
                                free(flat_data);
                                return NULL;
                            }
                            flat_data = nd;
                        }

                        EastValue *elem = jp_decode(p, elem_type, ctx);
                        if (!elem) {
                            free(flat_data);
                            return NULL;
                        }

                        if (elem_type->kind == EAST_TYPE_FLOAT) {
                            ((double *)flat_data)[flat_len] = elem->data.float64;
                        } else if (elem_type->kind == EAST_TYPE_INTEGER) {
                            ((int64_t *)flat_data)[flat_len] = elem->data.integer;
                        } else if (elem_type->kind == EAST_TYPE_BOOLEAN) {
                            ((bool *)flat_data)[flat_len] = elem->data.boolean;
                        }
                        east_value_release(elem);
                        flat_len++;
                        row_cols++;

                        if (!jp_match(p, ',')) break;
                    }
                }

                if (!jp_match(p, ']')) {
                    free(flat_data);
                    return NULL;
                }

                if (rows == 0) cols = row_cols;
                rows++;

                if (!jp_match(p, ',')) break;
            }
        }

        if (!jp_match(p, ']')) {
            free(flat_data);
            return NULL;
        }

        EastValue *mat = east_matrix_new(elem_type, rows, cols);
        if (mat && flat_len > 0) {
            memcpy(mat->data.matrix.data, flat_data, flat_len * elem_size);
        }
        free(flat_data);
        return mat;
    }

    case EAST_TYPE_RECURSIVE:
        /* Unwrap: decode via the inner node type */
        if (type->data.recursive.node) {
            return jp_decode(p, type->data.recursive.node, ctx);
        }
        return NULL;

    case EAST_TYPE_NEVER:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return NULL;
    }

    return NULL;
}

EastValue *east_json_decode(const char *json, EastType *type)
{
    if (!json || !type) return NULL;

    JsonParser parser;
    parser.input = json;
    parser.pos = 0;
    parser.len = strlen(json);
    parser.depth = 0;

    jp_debug = (getenv("EAST_JSON_DEBUG") != NULL);

    /* Always create $ref context — cheap and handles recursive types */
    JRefCtx *ctx = jref_ctx_new();

    EastValue *result = jp_decode(&parser, type, ctx);
    jref_ctx_free(ctx);
    return result;
}

/* ================================================================== */
/*  Error-enhanced JSON decoder                                        */
/* ================================================================== */

/* Forward declarations for error-enhanced array/set decode */
static EastValue *jp_decode_array_err(JsonParser *p, EastType *type, JRefCtx *ctx, JDecodeErr *err);

static EastValue *jp_decode_err(JsonParser *p, EastType *type, JRefCtx *ctx, JDecodeErr *err)
{
    if (!type) return NULL;
    if (p->depth >= JSON_MAX_DEPTH) {
        if (err) jde_set_msg(err, jp_fmt_error(p, "maximum nesting depth exceeded"));
        return NULL;
    }
    p->depth++;
    EastValue *r = jp_decode_err_inner(p, type, ctx, err);
    p->depth--;
    return r;
}

static EastValue *jp_decode_err_inner(JsonParser *p, EastType *type, JRefCtx *ctx, JDecodeErr *err)
{
    switch (type->kind) {
    case EAST_TYPE_NULL: {
        if (jp_match_str(p, "null")) return east_null();
        if (err) jde_set_msg(err, jp_fmt_error(p, "expected null"));
        return NULL;
    }

    case EAST_TYPE_BOOLEAN: {
        if (jp_match_str(p, "true")) return east_boolean(true);
        if (jp_match_str(p, "false")) return east_boolean(false);
        if (err) jde_set_msg(err, jp_fmt_error(p, "expected boolean"));
        return NULL;
    }

    case EAST_TYPE_INTEGER: {
        jp_skip_ws(p);
        size_t save = p->pos;
        if (p->pos < p->len && p->input[p->pos] == '"') {
            size_t slen;
            char *s = jp_parse_string(p, &slen);
            if (!s) {
                if (err) {
                    p->pos = save;
                    jde_set_msg(err, jp_fmt_error(p, "expected string representing integer"));
                }
                return NULL;
            }
            /* Check empty string */
            if (slen == 0) {
                free(s);
                if (err) {
                    p->pos = save;
                    jde_set_msg(err, jp_fmt_error(p, "expected string representing integer"));
                }
                return NULL;
            }
            /* A spelling the encoder never writes — "007", "+7", "-0", "0x10",
             * surrounding space — is malformed, not out of range. Checking the
             * form first keeps those two faults reporting as themselves. */
            if (!east_json_integer_form(s, slen)) {
                free(s);
                if (err) {
                    p->pos = save;
                    jde_set_msg(err, jp_fmt_error(p, "expected string representing integer"));
                }
                return NULL;
            }
            /* Try to parse as integer */
            char *end;
            long long val = strtoll(s, &end, 10);
            if (*end != '\0') {
                /* Non-numeric string */
                free(s);
                if (err) {
                    p->pos = save;
                    jde_set_msg(err, jp_fmt_error(p, "expected string representing integer"));
                }
                return NULL;
            }
            /* Check for overflow: strtoll saturates at LLONG_MAX/LLONG_MIN
             * but we can also check the string representation */
            /* Simple overflow check: if the string doesn't round-trip */
            char check[32];
            snprintf(check, sizeof(check), "%lld", val);
            if (strcmp(check, s) != 0) {
                /* Overflow */
                free(s);
                if (err) {
                    p->pos = save;
                    jde_set_msg(err,
                                jp_fmt_error(p, "integer out of range (must be 64-bit signed)"));
                }
                return NULL;
            }
            free(s);
            return east_integer((int64_t)val);
        }
        /* Not a string at all */
        if (err) jde_set_msg(err, jp_fmt_error(p, "expected string representing integer"));
        return NULL;
    }

    case EAST_TYPE_FLOAT: {
        jp_skip_ws(p);
        char c = jp_peek(p);
        if (c == '"') {
            size_t save = p->pos;
            size_t slen;
            char *s = jp_parse_string(p, &slen);
            if (!s) {
                if (err) {
                    p->pos = save;
                    jde_set_msg(
                        err, jp_fmt_error(
                                 p, "expected number or string representing special float value"));
                }
                return NULL;
            }
            double v = 0.0;
            if (strcmp(s, "NaN") == 0)
                v = NAN;
            else if (strcmp(s, "Infinity") == 0)
                v = INFINITY;
            else if (strcmp(s, "-Infinity") == 0)
                v = -INFINITY;
            else if (strcmp(s, "-0.0") == 0)
                v = -0.0;
            else {
                /* Unknown string value for float */
                free(s);
                if (err) {
                    p->pos = save;
                    jde_set_msg(
                        err, jp_fmt_error(
                                 p, "expected number or string representing special float value"));
                }
                return NULL;
            }
            free(s);
            return east_float(v);
        }
        if (c == '-' || (c >= '0' && c <= '9')) {
            double v = jp_parse_number(p, NULL, 0);
            return east_float(v);
        }
        if (err)
            jde_set_msg(
                err, jp_fmt_error(p, "expected number or string representing special float value"));
        return NULL;
    }

    case EAST_TYPE_STRING: {
        jp_skip_ws(p);
        if (p->pos < p->len && p->input[p->pos] == '"') {
            size_t slen;
            char *s = jp_parse_string(p, &slen);
            if (!s) {
                if (err) jde_set_msg(err, jp_fmt_error_no_got("expected string"));
                return NULL;
            }
            EastValue *val = east_string_len(s, slen);
            free(s);
            return val;
        }
        if (err) jde_set_msg(err, jp_fmt_error(p, "expected string"));
        return NULL;
    }

    case EAST_TYPE_DATETIME: {
        jp_skip_ws(p);
        size_t save = p->pos;
        if (p->pos < p->len && p->input[p->pos] == '"') {
            size_t slen;
            char *s = jp_parse_string(p, &slen);
            if (!s) {
                if (err) {
                    p->pos = save;
                    jde_set_msg(err, jp_fmt_error(p, "expected string for DateTime"));
                }
                return NULL;
            }
            /* Any RFC 3339 date-time, through the parser the strict reader
             * shares — the words are the TypeScript decoder's. A day its month
             * does not have is refused rather than rolled forward, which the
             * civil-from-days arithmetic would otherwise do silently. */
            int64_t epoch_ms = 0;
            int fault = json_parse_datetime(s, slen, &epoch_ms);
            free(s);
            if (fault != JSON_DATETIME_OK) {
                if (err) {
                    p->pos = save;
                    const char *reason =
                        fault == JSON_DATETIME_SHAPE
                            ? "expected RFC 3339 date-time string (e.g. "
                              "\"2022-06-29T13:43:00.123Z\" or \"2022-06-29T13:43:00.123+05:00\")"
                        : fault == JSON_DATETIME_RANGE
                            ? "date outside DateTime's range 0001-01-01T00:00:00.000Z to "
                              "9999-12-31T23:59:59.999Z"
                            : "invalid date string";
                    jde_set_msg(err, jp_fmt_error(p, reason));
                }
                return NULL;
            }
            return east_datetime(epoch_ms);
        }
        if (err) jde_set_msg(err, jp_fmt_error(p, "expected string for DateTime"));
        return NULL;
    }

    case EAST_TYPE_BLOB: {
        jp_skip_ws(p);
        size_t save = p->pos;
        if (p->pos < p->len && p->input[p->pos] == '"') {
            size_t slen;
            char *s = jp_parse_string(p, &slen);
            if (!s) {
                if (err) {
                    p->pos = save;
                    jde_set_msg(err, jp_fmt_error(p, "expected hex string starting with 0x"));
                }
                return NULL;
            }
            if (slen < 2 || s[0] != '0' || s[1] != 'x') {
                free(s);
                if (err) {
                    p->pos = save;
                    jde_set_msg(err, jp_fmt_error(p, "expected hex string starting with 0x"));
                }
                return NULL;
            }
            const char *hex = s + 2;
            size_t hex_len = slen - 2;
            /* Validate hex characters and length */
            bool valid_hex = true;
            for (size_t i = 0; i < hex_len; i++) {
                char c = hex[i];
                if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) {
                    valid_hex = false;
                    break;
                }
            }
            if (!valid_hex || hex_len % 2 != 0) {
                free(s);
                if (err) {
                    p->pos = save;
                    jde_set_msg(err, jp_fmt_error(p, "invalid hex string"));
                }
                return NULL;
            }
            size_t blob_len = hex_len / 2;
            uint8_t *decoded = malloc(blob_len > 0 ? blob_len : 1);
            if (!decoded) {
                free(s);
                return NULL;
            }
            for (size_t i = 0; i < blob_len; i++) {
                unsigned int byte_val = 0;
                char byte_hex[3] = {hex[i * 2], hex[i * 2 + 1], '\0'};
                sscanf(byte_hex, "%02x", &byte_val);
                decoded[i] = (uint8_t)byte_val;
            }
            free(s);
            EastValue *val = east_blob(decoded, blob_len);
            free(decoded);
            return val;
        }
        if (err) jde_set_msg(err, jp_fmt_error(p, "expected hex string starting with 0x"));
        return NULL;
    }

    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
        return jp_decode_array_err(p, type, ctx, err);

    case EAST_TYPE_DICT: {
        EastValue *ref = jp_try_ref(p, ctx);
        if (ref) return ref;

        jp_skip_ws(p);
        if (p->pos >= p->len || p->input[p->pos] != '[') {
            const char *ename =
                (type->kind == EAST_TYPE_DICT) ? "expected array for Dict" : "expected array";
            if (err) jde_set_msg(err, jp_fmt_error(p, ename));
            return NULL;
        }

        EastType *key_type = type->data.dict.key;
        EastType *val_type = type->data.dict.value;
        EastValue *dict = east_dict_new(key_type, val_type);
        if (!dict) return NULL;

        if (ctx) jref_register(ctx, dict);

        if (!jp_match(p, '[')) {
            east_value_release(dict);
            return NULL;
        }

        if (jp_peek(p) != ']') {
            size_t idx = 0;
            for (;;) {
                /* Each dict entry must be an object with "key" and "value" */
                jp_skip_ws(p);
                if (p->pos >= p->len || p->input[p->pos] != '{') {
                    /* Not an object */
                    if (err) {
                        char *raw = jp_extract_raw_value(p);
                        char reason[128];
                        snprintf(reason, sizeof(reason),
                                 "expected object with key and value for Dict entry");
                        jde_set_msg(err, jp_fmt_error_raw(reason, raw));
                        char pathbuf[32];
                        snprintf(pathbuf, sizeof(pathbuf), "[%zu]", idx);
                        jde_prepend_path(err, pathbuf);
                        free(raw);
                    }
                    east_value_release(dict);
                    return NULL;
                }

                /* Parse entry: save raw for error messages */
                size_t obj_start = p->pos;
                if (!jp_match(p, '{')) {
                    east_value_release(dict);
                    return NULL;
                }

                EastValue *k = NULL;
                EastValue *v = NULL;
                bool has_key = false, has_value = false;
                bool has_extra = false;
                char extra_name[64] = {0};

                /* Parse all fields in the entry */
                if (jp_peek(p) != '}') {
                    for (;;) {
                        size_t fname_len;
                        char *fname = jp_parse_string(p, &fname_len);
                        if (!fname) {
                            east_value_release(dict);
                            return NULL;
                        }
                        jp_match(p, ':');
                        if (strcmp(fname, "key") == 0) {
                            char seg[32];
                            snprintf(seg, sizeof(seg), "%zu", idx);
                            if (ctx) {
                                jref_push(ctx, seg);
                                jref_push(ctx, "key");
                            }
                            JDecodeErr inner_err;
                            jde_init(&inner_err);
                            k = jp_decode_err(p, key_type, ctx, err ? &inner_err : NULL);
                            if (ctx) {
                                jref_pop(ctx);
                                jref_pop(ctx);
                            }
                            if (!k && err && inner_err.message) {
                                char pathbuf[64];
                                snprintf(pathbuf, sizeof(pathbuf), "[%zu].key", idx);
                                jde_set_msg_path(err, inner_err.message, inner_err.path);
                                inner_err.message = NULL;
                                inner_err.path = NULL;
                                jde_prepend_path(err, pathbuf);
                                jde_free(&inner_err);
                                free(fname);
                                if (k) east_value_release(k);
                                if (v) east_value_release(v);
                                east_value_release(dict);
                                return NULL;
                            }
                            jde_free(&inner_err);
                            has_key = true;
                        } else if (strcmp(fname, "value") == 0) {
                            char seg[32];
                            snprintf(seg, sizeof(seg), "%zu", idx);
                            if (ctx) {
                                jref_push(ctx, seg);
                                jref_push(ctx, "value");
                            }
                            JDecodeErr inner_err;
                            jde_init(&inner_err);
                            v = jp_decode_err(p, val_type, ctx, err ? &inner_err : NULL);
                            if (ctx) {
                                jref_pop(ctx);
                                jref_pop(ctx);
                            }
                            if (!v && err && inner_err.message) {
                                char pathbuf[64];
                                snprintf(pathbuf, sizeof(pathbuf), "[%zu].value", idx);
                                jde_set_msg_path(err, inner_err.message, inner_err.path);
                                inner_err.message = NULL;
                                inner_err.path = NULL;
                                jde_prepend_path(err, pathbuf);
                                jde_free(&inner_err);
                                free(fname);
                                if (k) east_value_release(k);
                                east_value_release(dict);
                                return NULL;
                            }
                            jde_free(&inner_err);
                            has_value = true;
                        } else {
                            if (!has_extra) {
                                snprintf(extra_name, sizeof(extra_name), "%s", fname);
                                has_extra = true;
                            }
                            jp_skip_json_value(p);
                        }
                        free(fname);
                        if (!jp_match(p, ',')) break;
                    }
                }

                if (!jp_match(p, '}')) {
                    if (k) east_value_release(k);
                    if (v) east_value_release(v);
                    east_value_release(dict);
                    return NULL;
                }

                /* Check for extra fields */
                if (has_extra && err) {
                    /* Extract raw entry text */
                    size_t obj_end = p->pos;
                    size_t raw_len = obj_end - obj_start;
                    char *raw = malloc(raw_len + 1);
                    memcpy(raw, p->input + obj_start, raw_len);
                    raw[raw_len] = '\0';
                    char *reason = malloc(128 + strlen(extra_name));
                    sprintf(reason, "unexpected field \"%s\" in Dict entry, got %s", extra_name,
                            raw);
                    free(raw);
                    char pathbuf[32];
                    snprintf(pathbuf, sizeof(pathbuf), "[%zu]", idx);
                    jde_set_msg_path(err, reason, strdup(pathbuf));
                    if (k) east_value_release(k);
                    if (v) east_value_release(v);
                    east_value_release(dict);
                    return NULL;
                }

                /* Check missing key/value */
                if ((!has_key || !has_value) && err) {
                    size_t obj_end = p->pos;
                    size_t raw_len = obj_end - obj_start;
                    char *raw = malloc(raw_len + 1);
                    memcpy(raw, p->input + obj_start, raw_len);
                    raw[raw_len] = '\0';
                    char *reason = malloc(128 + raw_len);
                    sprintf(reason, "expected object with key and value for Dict entry, got %s",
                            raw);
                    free(raw);
                    char pathbuf[32];
                    snprintf(pathbuf, sizeof(pathbuf), "[%zu]", idx);
                    jde_set_msg_path(err, reason, strdup(pathbuf));
                    if (k) east_value_release(k);
                    if (v) east_value_release(v);
                    east_value_release(dict);
                    return NULL;
                }

                if (k && v) east_dict_set(dict, k, v);
                if (k) east_value_release(k);
                if (v) east_value_release(v);
                idx++;

                if (!jp_match(p, ',')) break;
            }
        }

        if (!jp_match(p, ']')) {
            east_value_release(dict);
            return NULL;
        }
        return dict;
    }

    case EAST_TYPE_STRUCT: {
        EastValue *ref = jp_try_ref(p, ctx);
        if (ref) return ref;

        jp_skip_ws(p);
        size_t obj_start = p->pos;
        if (p->pos >= p->len || p->input[p->pos] != '{') {
            if (err) jde_set_msg(err, jp_fmt_error(p, "expected object for Struct"));
            return NULL;
        }
        /* Check for null */
        if (jp_match_str(p, "null")) {
            if (err) jde_set_msg(err, jp_fmt_error_raw("expected object for Struct", "null"));
            return NULL;
        }
        if (!jp_match(p, '{')) {
            if (err) jde_set_msg(err, jp_fmt_error(p, "expected object for Struct"));
            return NULL;
        }

        size_t nf = type->data.struct_.num_fields;
        const char **names = calloc(nf, sizeof(char *));
        EastValue **values = calloc(nf, sizeof(EastValue *));
        if (!names || !values) {
            free(names);
            free(values);
            return NULL;
        }

        for (size_t i = 0; i < nf; i++) {
            names[i] = type->data.struct_.fields[i].name;
            values[i] = NULL;
        }

        /* Track which fields we see */
        bool *seen = calloc(nf, sizeof(bool));
        char first_extra[128] = {0};
        bool has_extra = false;

        if (jp_peek(p) != '}') {
            for (;;) {
                size_t fname_len;
                char *fname = jp_parse_string(p, &fname_len);
                if (!fname) goto struct_err_fail;
                jp_match(p, ':');

                EastType *ftype = NULL;
                size_t fidx = 0;
                for (size_t i = 0; i < nf; i++) {
                    if (strcmp(names[i], fname) == 0) {
                        ftype = type->data.struct_.fields[i].type;
                        fidx = i;
                        break;
                    }
                }

                if (ftype) {
                    seen[fidx] = true;
                    if (ctx) jref_push(ctx, fname);
                    JDecodeErr inner_err;
                    jde_init(&inner_err);
                    values[fidx] = jp_decode_err(p, ftype, ctx, err ? &inner_err : NULL);
                    if (ctx) jref_pop(ctx);
                    if (!values[fidx] && err && inner_err.message) {
                        char pathbuf[256];
                        snprintf(pathbuf, sizeof(pathbuf), ".%s", fname);
                        jde_set_msg_path(err, inner_err.message, inner_err.path);
                        inner_err.message = NULL;
                        inner_err.path = NULL;
                        jde_prepend_path(err, pathbuf);
                        jde_free(&inner_err);
                        free(fname);
                        free(seen);
                        goto struct_err_fail;
                    }
                    jde_free(&inner_err);
                } else {
                    if (!has_extra) {
                        snprintf(first_extra, sizeof(first_extra), "%s", fname);
                        has_extra = true;
                    }
                    jp_skip_json_value(p);
                }
                free(fname);

                if (!jp_match(p, ',')) break;
            }
        }

        if (!jp_match(p, '}')) {
            free(seen);
            goto struct_err_fail;
        }

        /* Check for extra fields */
        if (has_extra && err) {
            size_t obj_end = p->pos;
            size_t raw_len = obj_end - obj_start;
            char *raw = malloc(raw_len + 1);
            memcpy(raw, p->input + obj_start, raw_len);
            raw[raw_len] = '\0';
            char *reason = malloc(256 + raw_len);
            sprintf(reason, "unexpected field \"%s\" in Struct, got %s", first_extra, raw);
            free(raw);
            jde_set_msg(err, reason);
            free(seen);
            goto struct_err_fail;
        }

        /* Check for missing fields */
        for (size_t i = 0; i < nf; i++) {
            if (!seen[i] && err) {
                size_t obj_end = p->pos;
                size_t raw_len = obj_end - obj_start;
                char *raw = malloc(raw_len + 1);
                memcpy(raw, p->input + obj_start, raw_len);
                raw[raw_len] = '\0';
                char *reason = malloc(256 + raw_len);
                sprintf(reason, "missing field \"%s\" in Struct, got %s", names[i], raw);
                free(raw);
                jde_set_msg(err, reason);
                free(seen);
                goto struct_err_fail;
            }
            if (!values[i]) values[i] = east_null();
        }

        free(seen);
        {
            EastValue *result = east_struct_new(names, values, nf, type);
            for (size_t i = 0; i < nf; i++) {
                east_value_release(values[i]);
            }
            free(names);
            free(values);
            return result;
        }

    struct_err_fail:
        for (size_t i = 0; i < nf; i++) {
            if (values[i]) east_value_release(values[i]);
        }
        free(names);
        free(values);
        return NULL;
    }

    case EAST_TYPE_VARIANT: {
        EastType *flat = json_flat_option_payload(type);
        if (flat) {
            /* null is none; anything else is the payload, read where the
             * Option stands. A tagged object here is refused by the payload's
             * own decoder, as the type says it must be, and the error path
             * gains no segment: the payload sits where the Option does. */
            if (jp_match_str(p, "null")) {
                EastValue *nothing = east_null();
                EastValue *result = east_variant_new("none", nothing, type);
                east_value_release(nothing);
                return result;
            }
            EastValue *inner = jp_decode_err_inner(p, flat, ctx, err);
            if (!inner) return NULL;
            EastValue *result = east_variant_new("some", inner, type);
            east_value_release(inner);
            return result;
        }

        EastValue *ref = jp_try_ref(p, ctx);
        if (ref) return ref;

        jp_skip_ws(p);
        size_t obj_start = p->pos;
        if (p->pos >= p->len || p->input[p->pos] != '{') {
            if (err)
                jde_set_msg(err,
                            jp_fmt_error(p, "expected object with type and value for Variant"));
            return NULL;
        }

        if (!jp_match(p, '{')) return NULL;

        char *case_name = NULL;
        EastValue *case_value = NULL;
        bool has_type = false, has_value = false;

        for (int fi = 0; fi < 2; fi++) {
            jp_skip_ws(p);
            if (p->pos < p->len && p->input[p->pos] == '}') break; /* fewer than 2 fields */
            size_t fname_len;
            char *fname = jp_parse_string(p, &fname_len);
            if (!fname) {
                free(case_name);
                return NULL;
            }
            jp_match(p, ':');

            if (strcmp(fname, "type") == 0) {
                size_t cn_len;
                case_name = jp_parse_string(p, &cn_len);
                has_type = true;
            } else if (strcmp(fname, "value") == 0) {
                if (case_name) {
                    EastType *case_type = NULL;
                    for (size_t i = 0; i < type->data.variant.num_cases; i++) {
                        if (strcmp(type->data.variant.cases[i].name, case_name) == 0) {
                            case_type = type->data.variant.cases[i].type;
                            break;
                        }
                    }
                    if (case_type) {
                        if (ctx) jref_push(ctx, case_name);
                        JDecodeErr inner_err;
                        jde_init(&inner_err);
                        case_value = jp_decode_err(p, case_type, ctx, err ? &inner_err : NULL);
                        if (ctx) jref_pop(ctx);
                        if (!case_value && err && inner_err.message) {
                            char pathbuf[256];
                            snprintf(pathbuf, sizeof(pathbuf), ".%s", case_name);
                            jde_set_msg_path(err, inner_err.message, inner_err.path);
                            inner_err.message = NULL;
                            inner_err.path = NULL;
                            jde_prepend_path(err, pathbuf);
                            jde_free(&inner_err);
                            free(fname);
                            free(case_name);
                            return NULL;
                        }
                        jde_free(&inner_err);
                        has_value = true;
                    } else {
                        /* Unknown case name — will handle after parsing */
                        jp_skip_json_value(p);
                        has_value = true;
                    }
                } else {
                    jp_skip_json_value(p);
                    has_value = true;
                }
            }
            free(fname);
            if (fi == 0) jp_match(p, ',');
        }

        if (!jp_match(p, '}')) {
            free(case_name);
            if (case_value) east_value_release(case_value);
            return NULL;
        }

        /* Check for missing type/value fields */
        if (!has_type || !has_value) {
            if (err) {
                size_t obj_end = p->pos;
                size_t raw_len = obj_end - obj_start;
                char *raw = malloc(raw_len + 1);
                memcpy(raw, p->input + obj_start, raw_len);
                raw[raw_len] = '\0';
                jde_set_msg(
                    err, jp_fmt_error_raw("expected object with type and value for Variant", raw));
                free(raw);
            }
            free(case_name);
            if (case_value) east_value_release(case_value);
            return NULL;
        }

        if (!case_name) {
            if (case_value) east_value_release(case_value);
            return NULL;
        }

        /* Check if case name is known */
        bool known_case = false;
        for (size_t i = 0; i < type->data.variant.num_cases; i++) {
            if (strcmp(type->data.variant.cases[i].name, case_name) == 0) {
                known_case = true;
                break;
            }
        }
        if (!known_case) {
            if (err) {
                size_t obj_end = p->pos;
                size_t raw_len = obj_end - obj_start;
                char *raw = malloc(raw_len + 1);
                memcpy(raw, p->input + obj_start, raw_len);
                raw[raw_len] = '\0';
                char *reason = malloc(256 + raw_len + strlen(case_name));
                sprintf(reason, "unknown variant type \"%s\", got %s", case_name, raw);
                free(raw);
                jde_set_msg(err, reason);
            }
            free(case_name);
            if (case_value) east_value_release(case_value);
            return NULL;
        }

        if (!case_value) case_value = east_null();
        EastValue *result = east_variant_new(case_name, case_value, type);
        east_value_release(case_value);
        free(case_name);
        return result;
    }

    case EAST_TYPE_REF: {
        EastValue *ref = jp_try_ref(p, ctx);
        if (ref) return ref;

        jp_skip_ws(p);
        if (p->pos >= p->len || p->input[p->pos] != '[') {
            if (err) jde_set_msg(err, jp_fmt_error(p, "expected array with 1 entry"));
            return NULL;
        }
        if (!jp_match(p, '[')) return NULL;
        JDecodeErr inner_err;
        jde_init(&inner_err);
        EastValue *inner = jp_decode_err(p, type->data.element, ctx, err ? &inner_err : NULL);
        if (!inner) {
            if (err && inner_err.message) {
                jde_set_msg_path(err, inner_err.message, inner_err.path);
                inner_err.message = NULL;
                inner_err.path = NULL;
            }
            jde_free(&inner_err);
            return NULL;
        }
        jde_free(&inner_err);
        if (!jp_match(p, ']')) {
            east_value_release(inner);
            return NULL;
        }
        if (ctx) jref_register(ctx, inner);
        EastValue *result = east_ref_new(inner);
        east_value_release(inner);
        return result;
    }

    case EAST_TYPE_VECTOR: {
        /* Vectors use the same format as arrays in JSON */
        EastType *elem_type = type->data.element;
        if (!jp_match(p, '[')) {
            if (err) jde_set_msg(err, jp_fmt_error(p, "expected array for Vector"));
            return NULL;
        }

        size_t cap = 16, len = 0;
        void *tmp_data = NULL;
        size_t elem_size = 0;

        if (elem_type->kind == EAST_TYPE_FLOAT)
            elem_size = sizeof(double);
        else if (elem_type->kind == EAST_TYPE_INTEGER)
            elem_size = sizeof(int64_t);
        else if (elem_type->kind == EAST_TYPE_BOOLEAN)
            elem_size = sizeof(bool);

        tmp_data = malloc(cap * elem_size);
        if (!tmp_data) return NULL;

        if (jp_peek(p) != ']') {
            for (;;) {
                if (len >= cap) {
                    cap *= 2;
                    void *nd = realloc(tmp_data, cap * elem_size);
                    if (!nd) {
                        free(tmp_data);
                        return NULL;
                    }
                    tmp_data = nd;
                }
                JDecodeErr inner_err;
                jde_init(&inner_err);
                EastValue *elem = jp_decode_err(p, elem_type, ctx, err ? &inner_err : NULL);
                if (!elem) {
                    if (err && inner_err.message) {
                        char pathbuf[32];
                        snprintf(pathbuf, sizeof(pathbuf), "[%zu]", len);
                        jde_set_msg_path(err, inner_err.message, inner_err.path);
                        inner_err.message = NULL;
                        inner_err.path = NULL;
                        jde_prepend_path(err, pathbuf);
                    }
                    jde_free(&inner_err);
                    free(tmp_data);
                    return NULL;
                }
                jde_free(&inner_err);

                if (elem_type->kind == EAST_TYPE_FLOAT)
                    ((double *)tmp_data)[len] = elem->data.float64;
                else if (elem_type->kind == EAST_TYPE_INTEGER)
                    ((int64_t *)tmp_data)[len] = elem->data.integer;
                else if (elem_type->kind == EAST_TYPE_BOOLEAN)
                    ((bool *)tmp_data)[len] = elem->data.boolean;
                east_value_release(elem);
                len++;
                if (!jp_match(p, ',')) break;
            }
        }

        if (!jp_match(p, ']')) {
            free(tmp_data);
            return NULL;
        }
        EastValue *vec = east_vector_new(elem_type, len);
        if (vec && len > 0) memcpy(vec->data.vector.data, tmp_data, len * elem_size);
        free(tmp_data);
        return vec;
    }

    case EAST_TYPE_MATRIX: {
        EastType *elem_type = type->data.element;
        if (!jp_match(p, '[')) {
            if (err) jde_set_msg(err, jp_fmt_error(p, "expected array for Matrix"));
            return NULL;
        }
        /* Reuse non-error path for matrix since test coverage is minimal */
        size_t rows = 0, cols = 0;
        size_t cap_flat = 64, elem_size = 0;
        if (elem_type->kind == EAST_TYPE_FLOAT)
            elem_size = sizeof(double);
        else if (elem_type->kind == EAST_TYPE_INTEGER)
            elem_size = sizeof(int64_t);
        else if (elem_type->kind == EAST_TYPE_BOOLEAN)
            elem_size = sizeof(bool);

        void *flat_data = malloc(cap_flat * elem_size);
        if (!flat_data) return NULL;
        size_t flat_len = 0;

        if (jp_peek(p) != ']') {
            for (;;) {
                if (!jp_match(p, '[')) {
                    free(flat_data);
                    return NULL;
                }
                size_t row_cols = 0;
                if (jp_peek(p) != ']') {
                    for (;;) {
                        if (flat_len >= cap_flat) {
                            cap_flat *= 2;
                            void *nd = realloc(flat_data, cap_flat * elem_size);
                            if (!nd) {
                                free(flat_data);
                                return NULL;
                            }
                            flat_data = nd;
                        }
                        EastValue *elem = jp_decode_err(p, elem_type, ctx, err);
                        if (!elem) {
                            free(flat_data);
                            return NULL;
                        }
                        if (elem_type->kind == EAST_TYPE_FLOAT)
                            ((double *)flat_data)[flat_len] = elem->data.float64;
                        else if (elem_type->kind == EAST_TYPE_INTEGER)
                            ((int64_t *)flat_data)[flat_len] = elem->data.integer;
                        else if (elem_type->kind == EAST_TYPE_BOOLEAN)
                            ((bool *)flat_data)[flat_len] = elem->data.boolean;
                        east_value_release(elem);
                        flat_len++;
                        row_cols++;
                        if (!jp_match(p, ',')) break;
                    }
                }
                if (!jp_match(p, ']')) {
                    free(flat_data);
                    return NULL;
                }
                if (rows == 0) cols = row_cols;
                rows++;
                if (!jp_match(p, ',')) break;
            }
        }
        if (!jp_match(p, ']')) {
            free(flat_data);
            return NULL;
        }
        EastValue *mat = east_matrix_new(elem_type, rows, cols);
        if (mat && flat_len > 0) memcpy(mat->data.matrix.data, flat_data, flat_len * elem_size);
        free(flat_data);
        return mat;
    }

    case EAST_TYPE_RECURSIVE:
        if (type->data.recursive.node) {
            return jp_decode_err(p, type->data.recursive.node, ctx, err);
        }
        return NULL;

    case EAST_TYPE_NEVER:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return NULL;
    }

    return NULL;
}

static EastValue *jp_decode_array_err(JsonParser *p, EastType *type, JRefCtx *ctx, JDecodeErr *err)
{
    /* Check for $ref */
    EastValue *ref = jp_try_ref(p, ctx);
    if (ref) return ref;

    jp_skip_ws(p);
    if (p->pos >= p->len || p->input[p->pos] != '[') {
        const char *ename =
            (type->kind == EAST_TYPE_SET) ? "expected array for Set" : "expected array";
        if (err) jde_set_msg(err, jp_fmt_error(p, ename));
        return NULL;
    }

    EastType *elem_type = type->data.element;
    EastValue *arr;
    if (type->kind == EAST_TYPE_SET) {
        arr = east_set_new(elem_type);
    } else {
        arr = east_array_new(elem_type);
    }
    if (!arr) return NULL;

    if (ctx) jref_register(ctx, arr);

    if (!jp_match(p, '[')) {
        east_value_release(arr);
        return NULL;
    }

    if (jp_peek(p) != ']') {
        size_t idx = 0;
        for (;;) {
            char idx_str[24];
            snprintf(idx_str, sizeof(idx_str), "%zu", idx);
            if (ctx) jref_push(ctx, idx_str);

            JDecodeErr inner_err;
            jde_init(&inner_err);
            EastValue *elem = jp_decode_err(p, elem_type, ctx, err ? &inner_err : NULL);

            if (ctx) jref_pop(ctx);

            if (!elem) {
                if (err && inner_err.message) {
                    char pathbuf[32];
                    snprintf(pathbuf, sizeof(pathbuf), "[%zu]", idx);
                    jde_set_msg_path(err, inner_err.message, inner_err.path);
                    inner_err.message = NULL;
                    inner_err.path = NULL;
                    jde_prepend_path(err, pathbuf);
                }
                jde_free(&inner_err);
                east_value_release(arr);
                return NULL;
            }
            jde_free(&inner_err);

            if (type->kind == EAST_TYPE_SET) {
                east_set_insert(arr, elem);
            } else {
                east_array_push(arr, elem);
            }
            east_value_release(elem);
            idx++;
            if (!jp_match(p, ',')) break;
        }
    }

    if (!jp_match(p, ']')) {
        east_value_release(arr);
        return NULL;
    }
    return arr;
}

EastValue *east_json_decode_with_error(const char *json, EastType *type, char **error_out)
{
    if (!json || !type) return NULL;

    JsonParser parser;
    parser.input = json;
    parser.pos = 0;
    parser.len = strlen(json);
    parser.depth = 0;

    jp_debug = (getenv("EAST_JSON_DEBUG") != NULL);

    JRefCtx *ctx = jref_ctx_new();
    JDecodeErr err;
    jde_init(&err);

    EastValue *result = jp_decode_err(&parser, type, ctx, error_out ? &err : NULL);
    jref_ctx_free(ctx);

    if (!result && error_out && err.message) {
        /* Build the complete error string */
        char *type_str = east_print_type(type);
        const char *path_str = (err.path && err.path[0]) ? err.path : NULL;
        size_t total = strlen(err.message) + 200;
        if (path_str) total += strlen(path_str);
        if (type_str) total += strlen(type_str);
        char *full_msg = malloc(total);
        if (path_str) {
            snprintf(full_msg, total,
                     "Error occurred because %s at %s (line 1, col 1) while parsing value of type "
                     "\"%s\"",
                     err.message, path_str, type_str ? type_str : "?");
        } else {
            snprintf(full_msg, total,
                     "Error occurred because %s (line 1, col 1) while parsing value of type \"%s\"",
                     err.message, type_str ? type_str : "?");
        }
        free(type_str);
        *error_out = full_msg;
    } else if (error_out) {
        *error_out = NULL;
    }

    jde_free(&err);
    return result;
}

/* ------------------------------------------------------------------ */
/*  JSON IR wrapper decode (mirrors east_beast2_decode_ir for JSON)    */
/* ------------------------------------------------------------------ */

#include "east/type_of_type.h"
#include "east/compiler.h"

/* Build source map from decoded wrapper value.
 * sm_val is a Struct({stacks: Array(Array(Struct({column,filename,line})))}).
 * Returns a heap EastSourceMap holding one reference (the caller's), or NULL. */
EastSourceMap *east_source_map_from_value(EastValue *sm_val)
{
    if (!sm_val || sm_val->kind != EAST_VAL_STRUCT) return NULL;
    EastValue *stacks_val = east_struct_get_field_idx(sm_val, 0);
    if (!stacks_val || stacks_val->kind != EAST_VAL_ARRAY) return NULL;

    size_t ns = stacks_val->data.array.len;
    if (ns == 0) return NULL;

    EastSourceMap *sm = east_source_map_new();
    if (!sm) return NULL;
    sm->num_stacks = ns;
    sm->stacks = calloc(ns, sizeof(EastLocation *));
    sm->stack_counts = calloc(ns, sizeof(size_t));

    for (size_t i = 0; i < ns; i++) {
        EastValue *stack = stacks_val->data.array.items[i];
        if (!stack || stack->kind != EAST_VAL_ARRAY) continue;
        size_t nf = stack->data.array.len;
        sm->stack_counts[i] = nf;
        if (nf == 0) continue;
        sm->stacks[i] = calloc(nf, sizeof(EastLocation));
        for (size_t j = 0; j < nf; j++) {
            EastValue *frame = stack->data.array.items[j];
            if (!frame || frame->kind != EAST_VAL_STRUCT) continue;
            /* Field order matches type creation: filename=0, line=1, column=2 */
            EastValue *fn_v = east_struct_get_field_idx(frame, 0);
            EastValue *ln_v = east_struct_get_field_idx(frame, 1);
            EastValue *col_v = east_struct_get_field_idx(frame, 2);
            if (fn_v && fn_v->kind == EAST_VAL_STRING)
                sm->stacks[i][j].filename = strdup(fn_v->data.string.data);
            if (ln_v && ln_v->kind == EAST_VAL_INTEGER) sm->stacks[i][j].line = ln_v->data.integer;
            if (col_v && col_v->kind == EAST_VAL_INTEGER)
                sm->stacks[i][j].column = col_v->data.integer;
        }
    }
    return sm;
}

IRNode *east_json_decode_ir(const char *json, EastValue **ir_value_out,
                            EastSourceMap **source_map_out)
{
    if (ir_value_out) *ir_value_out = NULL;
    if (source_map_out) *source_map_out = NULL;
    if (!json) return NULL;
    if (!east_type_type) east_type_of_type_init();

    /* Build wrapper type: Struct({ir: IRType, source_map: SourceMapType}) */
    EastType *loc_struct = east_struct_type(
        (const char *[]){"filename", "line", "column"},
        (EastType *[]){&east_string_type, &east_integer_type, &east_integer_type}, 3);
    EastType *loc_arr = east_array_type(loc_struct);
    EastType *stacks_arr = east_array_type(loc_arr);
    EastType *sm_type = east_struct_type((const char *[]){"stacks"}, (EastType *[]){stacks_arr}, 1);
    EastType *wrapper_type = east_struct_type((const char *[]){"ir", "source_map"},
                                              (EastType *[]){east_ir_type, sm_type}, 2);

    EastValue *wrapper_val = east_json_decode(json, wrapper_type);

    east_type_release(loc_struct);
    east_type_release(loc_arr);
    east_type_release(stacks_arr);
    east_type_release(sm_type);
    east_type_release(wrapper_type);

    EastValue *ir_val = NULL;
    EastSourceMap *source_map = NULL;

    if (wrapper_val) {
        /* Struct fields sorted alphabetically: ir=0, source_map=1 */
        ir_val = east_struct_get_field_idx(wrapper_val, 0);
        EastValue *sm_val = east_struct_get_field_idx(wrapper_val, 1);
        source_map = east_source_map_from_value(sm_val);
        if (ir_val) east_value_retain(ir_val);
        east_value_release(wrapper_val);
    } else {
        /* Fallback: raw IR type (legacy format) */
        ir_val = east_json_decode(json, east_ir_type);
    }

    if (!ir_val) {
        east_source_map_release(source_map);
        return NULL;
    }

    IRNode *ir = east_ir_from_value(ir_val);
    if (!ir) {
        east_value_release(ir_val);
        east_source_map_release(source_map);
        return NULL;
    }

    /* Hand the caller the map's one reference, or drop it. */
    if (source_map_out) {
        *source_map_out = source_map;
    } else {
        east_source_map_release(source_map);
    }

    if (ir_value_out) {
        *ir_value_out = ir_val;
    } else {
        east_value_release(ir_val);
    }

    return ir;
}

/* ================================================================== */
/*  Strict streaming JSON reader                                       */
/* ================================================================== */
/*
 * The ingest half of the contract boundary. `jsonSchemaFor(T)` publishes what
 * a producer must send; this reads it back under exactly that contract, one
 * element at a time, so a caller mapping a file never puts the document on the
 * heap.
 *
 * It carries its own tokeniser and shares only jp_skip_ws / jp_peek / jp_match
 * with the lenient whole-document decoder above: every scalar form is CHECKED
 * rather than coerced, every string is validated as UTF-8, and a value that is
 * skipped past is held to the same grammar as one that is read. east-node's
 * json_reader.ts is the twin of this code — the messages, the pointer, the
 * depth accounting and the quoting rule are the same there, and the shared
 * compliance corpus pins that they stay so.
 */

/* One path segment. Held with its length: a member name may legally contain an
 * escaped NUL, and a pointer built through strlen would end there. */
typedef struct {
    char *text;
    size_t len;
} JrSegment;

struct EastJsonReader {
    JsonParser p;
    JrSegment *path; /* segment stack, for RFC 6901 error pointers */
    size_t path_len;
    size_t path_cap;
    size_t index;   /* index within the array being iterated */
    bool started;   /* iteration has begun, so a separator is due */
    char container; /* '[', '{', or 0 once exhausted */
};

/* How many code points of an offending value a message quotes before an
 * ellipsis. The same bound, counted the same way, applies on east-node. */
#define JR_QUOTE_MAX 200

static void jr_path_push_len(EastJsonReader *r, const char *seg, size_t len)
{
    if (r->path_len >= r->path_cap) {
        size_t cap = r->path_cap ? r->path_cap * 2 : 16;
        JrSegment *np = realloc(r->path, cap * sizeof(JrSegment));
        if (!np) return;
        r->path = np;
        r->path_cap = cap;
    }
    char *copy = malloc(len + 1);
    if (!copy) return;
    memcpy(copy, seg, len);
    copy[len] = '\0';
    r->path[r->path_len].text = copy;
    r->path[r->path_len].len = len;
    r->path_len++;
}

static void jr_path_push(EastJsonReader *r, const char *seg)
{
    jr_path_push_len(r, seg, strlen(seg));
}

static void jr_path_push_index(EastJsonReader *r, size_t i)
{
    char buf[24];
    snprintf(buf, sizeof buf, "%zu", i);
    jr_path_push(r, buf);
}

static void jr_path_pop(EastJsonReader *r)
{
    if (r->path_len > 0) free(r->path[--r->path_len].text);
}

/* "/a/b" with RFC 6901 escaping, or "" at the root. */
static char *jr_pointer(EastJsonReader *r)
{
    StrBuf sb = strbuf_new(64);
    for (size_t i = 0; i < r->path_len; i++) {
        strbuf_append_char(&sb, '/');
        const JrSegment *seg = &r->path[i];
        for (size_t k = 0; k < seg->len; k++) {
            char c = seg->text[k];
            if (c == '~')
                strbuf_append_str(&sb, "~0");
            else if (c == '/')
                strbuf_append_str(&sb, "~1");
            else
                strbuf_append_char(&sb, c);
        }
    }
    return strbuf_finish(&sb);
}

/* ---- messages ---- */

/* Sets *error_out to "<pointer>: <message>" (or just the message at the root)
 * and returns NULL, so a failing read is one line at the call site. The message
 * is sized to fit: it can quote a value, and a clipped quote would not be the
 * text east-node produces. */
static void *jr_fail(EastJsonReader *r, char **error_out, const char *fmt, ...)
    EAST_PRINTF_FMT(3, 4);
static void *jr_fail(EastJsonReader *r, char **error_out, const char *fmt, ...)
{
    if (!error_out) return NULL;
    va_list ap;
    va_start(ap, fmt);
    char *body = east_vstrfmt(fmt, ap);
    va_end(ap);
    if (!body) {
        *error_out = NULL;
        return NULL;
    }

    char *ptr = jr_pointer(r);
    if (ptr && ptr[0]) {
        *error_out = east_strfmt("%s: %s", ptr, body);
        free(body);
    } else {
        *error_out = body;
    }
    free(ptr);
    return NULL;
}

/* A part of a message that may be missing — a quote or description that
 * memory could not be had for — as text a %s can take. */
static const char *jr_text(const char *s)
{
    return s ? s : "";
}

/* ---- UTF-8 ---- */

/* Streaming UTF-8 validity, per RFC 3629: overlong forms, encoded surrogates and
 * code points past U+10FFFF are refused, byte by byte, so a document can be
 * checked without being decoded. east-node runs the identical table. */
typedef struct {
    int need;
    unsigned char lo;
    unsigned char hi;
} JrUtf8;

static void jr_utf8_init(JrUtf8 *u)
{
    u->need = 0;
    u->lo = 0x80;
    u->hi = 0xBF;
}

/* Feeds one byte; false when it cannot belong to well-formed UTF-8. */
static bool jr_utf8_feed(JrUtf8 *u, unsigned char b)
{
    if (u->need == 0) {
        if (b < 0x80) return true;
        u->lo = 0x80;
        u->hi = 0xBF;
        if (b >= 0xC2 && b <= 0xDF) {
            u->need = 1;
        } else if (b == 0xE0) {
            u->need = 2;
            u->lo = 0xA0;
        } else if ((b >= 0xE1 && b <= 0xEC) || b == 0xEE || b == 0xEF) {
            u->need = 2;
        } else if (b == 0xED) {
            u->need = 2;
            u->hi = 0x9F;
        } else if (b == 0xF0) {
            u->need = 3;
            u->lo = 0x90;
        } else if (b >= 0xF1 && b <= 0xF3) {
            u->need = 3;
        } else if (b == 0xF4) {
            u->need = 3;
            u->hi = 0x8F;
        } else {
            return false;
        }
        return true;
    }
    if (b < u->lo || b > u->hi) return false;
    u->need--;
    u->lo = 0x80;
    u->hi = 0xBF;
    return true;
}

/* The byte length a lead byte announces, or 1 when it announces nothing valid. */
static size_t jr_sequence_length(unsigned char lead)
{
    if (lead >= 0xC2 && lead <= 0xDF) return 2;
    if (lead >= 0xE0 && lead <= 0xEF) return 3;
    if (lead >= 0xF0 && lead <= 0xF4) return 4;
    return 1;
}

/* Appends a code point as UTF-8 — or, for a lone surrogate, as the WTF-8 bytes
 * JavaScript's string would hold. */
static void jr_append_utf8(StrBuf *sb, unsigned int cp)
{
    if (cp < 0x80) {
        strbuf_append_char(sb, (char)cp);
    } else if (cp < 0x800) {
        strbuf_append_char(sb, (char)(0xC0 | (cp >> 6)));
        strbuf_append_char(sb, (char)(0x80 | (cp & 0x3F)));
    } else if (cp < 0x10000) {
        strbuf_append_char(sb, (char)(0xE0 | (cp >> 12)));
        strbuf_append_char(sb, (char)(0x80 | ((cp >> 6) & 0x3F)));
        strbuf_append_char(sb, (char)(0x80 | (cp & 0x3F)));
    } else {
        strbuf_append_char(sb, (char)(0xF0 | (cp >> 18)));
        strbuf_append_char(sb, (char)(0x80 | ((cp >> 12) & 0x3F)));
        strbuf_append_char(sb, (char)(0x80 | ((cp >> 6) & 0x3F)));
        strbuf_append_char(sb, (char)(0x80 | (cp & 0x3F)));
    }
}

/* A value quoted for a message, as JSON.stringify spells it — JSON's escapes,
 * a lone surrogate as \uXXXX — clipped to JR_QUOTE_MAX code points with an
 * ellipsis. */
static void jr_append_quoted(StrBuf *sb, const char *s, size_t len)
{
    strbuf_append_char(sb, '"');
    size_t points = 0;
    size_t i = 0;
    while (i < len) {
        unsigned char c = (unsigned char)s[i];
        if ((c & 0xC0) != 0x80) {
            /* A new code point starts here. */
            if (++points > JR_QUOTE_MAX) {
                strbuf_append_str(sb, "\xE2\x80\xA6");
                break;
            }
        }
        if (c == 0xED && i + 2 < len && ((unsigned char)s[i + 1] & 0xE0) == 0xA0) {
            unsigned int cp = ((unsigned int)(c & 0x0F) << 12) |
                              ((unsigned int)((unsigned char)s[i + 1] & 0x3F) << 6) |
                              (unsigned int)((unsigned char)s[i + 2] & 0x3F);
            char esc[8];
            snprintf(esc, sizeof esc, "\\u%04x", cp);
            strbuf_append_str(sb, esc);
            i += 3;
            continue;
        }
        switch (c) {
        case '"':
            strbuf_append_str(sb, "\\\"");
            break;
        case '\\':
            strbuf_append_str(sb, "\\\\");
            break;
        case '\b':
            strbuf_append_str(sb, "\\b");
            break;
        case '\f':
            strbuf_append_str(sb, "\\f");
            break;
        case '\n':
            strbuf_append_str(sb, "\\n");
            break;
        case '\r':
            strbuf_append_str(sb, "\\r");
            break;
        case '\t':
            strbuf_append_str(sb, "\\t");
            break;
        default:
            if (c < 0x20) {
                char esc[8];
                snprintf(esc, sizeof esc, "\\u%04x", c);
                strbuf_append_str(sb, esc);
            } else {
                strbuf_append_char(sb, (char)c);
            }
            break;
        }
        i++;
    }
    strbuf_append_char(sb, '"');
}

static char *jr_quote(const char *s, size_t len)
{
    StrBuf sb = strbuf_new(len + 3);
    jr_append_quoted(&sb, s, len);
    return strbuf_finish(&sb);
}

static bool jr_lookahead(JsonParser *p, const char *word)
{
    size_t n = strlen(word);
    return p->pos + n <= p->len && memcmp(p->input + p->pos, word, n) == 0;
}

static bool jr_isdigit(char c)
{
    return c >= '0' && c <= '9';
}

static bool jr_isxdigit(char c)
{
    return jr_isdigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

/* What sits at the cursor, for a message: `a string`, `a number`, `an array`,
 * `an object`, `a boolean`, `null`, `end of document`, or the quoted character
 * when it starts no JSON value. Caller frees. */
static char *jr_describe(EastJsonReader *r)
{
    JsonParser *p = &r->p;
    jp_skip_ws(p);
    if (p->pos >= p->len) return strdup("end of document");
    unsigned char b = (unsigned char)p->input[p->pos];
    if (b == '"') return strdup("a string");
    if (b == '[') return strdup("an array");
    if (b == '{') return strdup("an object");
    if (b == '-' || jr_isdigit((char)b)) return strdup("a number");
    if (jr_lookahead(p, "true") || jr_lookahead(p, "false")) return strdup("a boolean");
    if (jr_lookahead(p, "null")) return strdup("null");

    /* One code point, quoted — U+FFFD when the bytes here are not a sequence. */
    size_t want = jr_sequence_length(b);
    size_t have = p->len - p->pos;
    if (want > have) want = have;
    JrUtf8 u;
    jr_utf8_init(&u);
    bool valid = true;
    for (size_t i = 0; i < want && valid; i++)
        valid = jr_utf8_feed(&u, (unsigned char)p->input[p->pos + i]);
    if (valid && u.need > 0) valid = false;
    StrBuf sb = strbuf_new(16);
    if (valid)
        jr_append_quoted(&sb, p->input + p->pos, want);
    else
        jr_append_quoted(&sb, "\xEF\xBF\xBD", 3);
    return strbuf_finish(&sb);
}

/* ---- tokens ---- */

/* The string whose opening quote is at the cursor. With `sb` NULL the string is
 * validated and skipped; otherwise its bytes accumulate there. Returns false
 * with *error_out set. */
static bool jr_scan_string(EastJsonReader *r, StrBuf *sb, char **error_out)
{
    JsonParser *p = &r->p;
    p->pos++; /* the opening quote, checked by the caller */
    JrUtf8 u;
    jr_utf8_init(&u);
    for (;;) {
        size_t start = p->pos;
        while (p->pos < p->len) {
            unsigned char b = (unsigned char)p->input[p->pos];
            if (b == '"' || b == '\\' || b < 0x20) break;
            if ((b >= 0x80 || u.need > 0) && !jr_utf8_feed(&u, b)) {
                jr_fail(r, error_out, "invalid UTF-8 in string");
                return false;
            }
            p->pos++;
        }
        if (sb) strbuf_append(sb, p->input + start, p->pos - start);
        if (p->pos >= p->len) {
            jr_fail(r, error_out, "unexpected end of document");
            return false;
        }
        unsigned char b = (unsigned char)p->input[p->pos];
        if (b < 0x20) {
            jr_fail(r, error_out, "unescaped control character U+%04x in string", b);
            return false;
        }
        /* A quote or an escape ends the run; a character cannot straddle it. */
        if (u.need > 0) {
            jr_fail(r, error_out, "invalid UTF-8 in string");
            return false;
        }
        p->pos++;
        if (b == '"') {
            /* A string the buffer could not grow to hold is not read short. */
            if (sb && sb->failed) {
                jr_fail(r, error_out, "out of memory");
                return false;
            }
            return true;
        }

        if (p->pos >= p->len) {
            jr_fail(r, error_out, "unexpected end of document");
            return false;
        }
        char esc = p->input[p->pos++];
        switch (esc) {
        case '"':
            if (sb) strbuf_append_char(sb, '"');
            break;
        case '\\':
            if (sb) strbuf_append_char(sb, '\\');
            break;
        case '/':
            if (sb) strbuf_append_char(sb, '/');
            break;
        case 'b':
            if (sb) strbuf_append_char(sb, '\b');
            break;
        case 'f':
            if (sb) strbuf_append_char(sb, '\f');
            break;
        case 'n':
            if (sb) strbuf_append_char(sb, '\n');
            break;
        case 'r':
            if (sb) strbuf_append_char(sb, '\r');
            break;
        case 't':
            if (sb) strbuf_append_char(sb, '\t');
            break;
        case 'u': {
            if (p->pos + 4 > p->len) {
                jr_fail(r, error_out, "unexpected end of document");
                return false;
            }
            char hex[5];
            memcpy(hex, p->input + p->pos, 4);
            hex[4] = '\0';
            for (int hi = 0; hi < 4; hi++) {
                if (!jr_isxdigit(hex[hi])) {
                    jr_fail(r, error_out, "invalid \\u escape \"\\u%s\"", hex);
                    return false;
                }
            }
            p->pos += 4;
            unsigned int cp = (unsigned int)strtoul(hex, NULL, 16);
            /* A high surrogate followed by an escaped low surrogate is ONE
             * astral code point, as it is when JavaScript concatenates the
             * two code units; an unpaired one keeps its WTF-8 form. */
            if (cp >= 0xD800 && cp <= 0xDBFF && p->pos + 6 <= p->len && p->input[p->pos] == '\\' &&
                p->input[p->pos + 1] == 'u') {
                char lo_hex[5];
                memcpy(lo_hex, p->input + p->pos + 2, 4);
                lo_hex[4] = '\0';
                bool well_formed = true;
                for (int hi = 0; hi < 4 && well_formed; hi++)
                    well_formed = jr_isxdigit(lo_hex[hi]);
                if (well_formed) {
                    unsigned int lo = (unsigned int)strtoul(lo_hex, NULL, 16);
                    if (lo >= 0xDC00 && lo <= 0xDFFF) {
                        p->pos += 6;
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    }
                }
            }
            if (sb) jr_append_utf8(sb, cp);
            break;
        }
        default:
            jr_fail(r, error_out, "invalid escape \"\\%c\"", esc);
            return false;
        }
    }
}

/* A quoted name at the cursor — a struct field, an object member. NULL with
 * *error_out set. */
static char *jr_read_name(EastJsonReader *r, const char *what, size_t *len_out, char **error_out)
{
    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) != '"') {
        char *got = jr_describe(r);
        jr_fail(r, error_out, "expected a %s name, got %s", what, jr_text(got));
        free(got);
        return NULL;
    }
    StrBuf sb = strbuf_new(32);
    if (!jr_scan_string(r, &sb, error_out)) {
        free(sb.data);
        return NULL;
    }
    *len_out = sb.len;
    return strbuf_finish(&sb);
}

/* The skip path's twin of jr_read_name: validated, never built. */
static bool jr_skip_name(EastJsonReader *r, char **error_out)
{
    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) != '"') {
        char *got = jr_describe(r);
        jr_fail(r, error_out, "expected a field name, got %s", jr_text(got));
        free(got);
        return false;
    }
    return jr_scan_string(r, NULL, error_out);
}

/* The ':' after a name. */
static bool jr_expect_colon(EastJsonReader *r, const char *what, char **error_out)
{
    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) != ':') {
        char *got = jr_describe(r);
        jr_fail(r, error_out, "expected \":\" after a %s name, got %s", what, jr_text(got));
        free(got);
        return false;
    }
    r->p.pos++;
    return true;
}

/* The number at the cursor, held to JSON's grammar. When text_out is non-NULL
 * the token's text is returned in a caller-freed, NUL-terminated buffer. */
static bool jr_scan_number(EastJsonReader *r, char **text_out, char **error_out)
{
    JsonParser *p = &r->p;
    size_t start = p->pos;
    if (p->pos < p->len && p->input[p->pos] == '-') {
        p->pos++;
        if (p->pos >= p->len || !jr_isdigit(p->input[p->pos])) {
            jr_fail(r, error_out, "expected a digit after \"-\"");
            return false;
        }
    }
    if (p->pos < p->len && p->input[p->pos] == '0') {
        p->pos++; /* a leading zero stands alone */
    } else if (p->pos < p->len && jr_isdigit(p->input[p->pos])) {
        while (p->pos < p->len && jr_isdigit(p->input[p->pos]))
            p->pos++;
    } else {
        char *got = jr_describe(r);
        jr_fail(r, error_out, "expected a number, got %s", jr_text(got));
        free(got);
        return false;
    }
    if (p->pos < p->len && p->input[p->pos] == '.') {
        p->pos++;
        if (p->pos >= p->len || !jr_isdigit(p->input[p->pos])) {
            jr_fail(r, error_out, "expected a digit after the decimal point");
            return false;
        }
        while (p->pos < p->len && jr_isdigit(p->input[p->pos]))
            p->pos++;
    }
    if (p->pos < p->len && (p->input[p->pos] == 'e' || p->input[p->pos] == 'E')) {
        p->pos++;
        if (p->pos < p->len && (p->input[p->pos] == '+' || p->input[p->pos] == '-')) p->pos++;
        if (p->pos >= p->len || !jr_isdigit(p->input[p->pos])) {
            jr_fail(r, error_out, "expected a digit in the exponent");
            return false;
        }
        while (p->pos < p->len && jr_isdigit(p->input[p->pos]))
            p->pos++;
    }
    if (text_out) {
        /* The mapping is not NUL-terminated, so the conversion needs an exact
         * copy — of the whole token, however long, which is what keeps the
         * value identical to east-node's Number(). */
        size_t n = p->pos - start;
        char *text = malloc(n + 1);
        if (!text) {
            jr_fail(r, error_out, "out of memory");
            return false;
        }
        memcpy(text, p->input + start, n);
        text[n] = '\0';
        *text_out = text;
    }
    return true;
}

static bool jr_scan_literal(EastJsonReader *r, const char *word, char **error_out)
{
    JsonParser *p = &r->p;
    for (const char *w = word; *w; w++) {
        if (p->pos >= p->len) {
            jr_fail(r, error_out, "unexpected end of document");
            return false;
        }
        if (p->input[p->pos++] != *w) {
            jr_fail(r, error_out, "expected %s", word);
            return false;
        }
    }
    return true;
}

/* Consumes one value without constructing anything, holding it to the grammar
 * that a read would: strings, numbers, literals and separators are all
 * checked, and nesting is bounded the way east-node bounds it — every value,
 * a scalar included, is one level. Iterative, so the document cannot reach the
 * C stack; the bound is the contract's, not this runtime's. */
static bool jr_skip_value(EastJsonReader *r, char **error_out)
{
    JsonParser *p = &r->p;
    char stack[JSON_MAX_DEPTH];
    int depth = 0; /* containers open */
    for (;;) {
        /* A value is due; its depth is one more than the containers around it. */
        if (depth + 1 > JSON_MAX_DEPTH) {
            jr_fail(r, error_out, "document nests deeper than %d", JSON_MAX_DEPTH);
            return false;
        }
        jp_skip_ws(p);
        if (p->pos >= p->len) {
            jr_fail(r, error_out, "unexpected end of document");
            return false;
        }
        char b = p->input[p->pos];
        if (b == '"') {
            if (!jr_scan_string(r, NULL, error_out)) return false;
        } else if (b == '-' || jr_isdigit(b)) {
            if (!jr_scan_number(r, NULL, error_out)) return false;
        } else if (b == 't') {
            if (!jr_scan_literal(r, "true", error_out)) return false;
        } else if (b == 'f') {
            if (!jr_scan_literal(r, "false", error_out)) return false;
        } else if (b == 'n') {
            if (!jr_scan_literal(r, "null", error_out)) return false;
        } else if (b == '[' || b == '{') {
            p->pos++;
            jp_skip_ws(p);
            char close = b == '[' ? ']' : '}';
            if (p->pos < p->len && p->input[p->pos] == close) {
                p->pos++; /* empty: a complete value */
            } else {
                stack[depth++] = b;
                if (b == '{') {
                    if (!jr_skip_name(r, error_out)) return false;
                    if (!jr_expect_colon(r, "field", error_out)) return false;
                }
                continue; /* its first element is due */
            }
        } else {
            char *got = jr_describe(r);
            jr_fail(r, error_out, "unexpected character %s", jr_text(got));
            free(got);
            return false;
        }

        /* A value is complete: a separator follows, or this container ends,
         * and so may the ones enclosing it. */
        for (;;) {
            if (depth == 0) return true;
            char open = stack[depth - 1];
            jp_skip_ws(p);
            if (p->pos >= p->len) {
                jr_fail(r, error_out, "unexpected end of document");
                return false;
            }
            char sep = p->input[p->pos++];
            if (sep == ',') {
                if (open == '{') {
                    if (!jr_skip_name(r, error_out)) return false;
                    if (!jr_expect_colon(r, "field", error_out)) return false;
                }
                break; /* the next value is due */
            }
            if (sep == (open == '[' ? ']' : '}')) {
                depth--;
                continue;
            }
            jr_fail(r, error_out,
                    open == '[' ? "expected \",\" or \"]\" in array"
                                : "expected \",\" or \"}\" in object");
            return false;
        }
    }
}

/* ---- the exact lexical forms East JSON's scalars take ---- */

/* i64 in decimal, no leading zeros, no sign on zero — the set the emitted
 * schema's generated pattern describes, checked without a regex. */
static bool jr_integer_form(const char *s, size_t len)
{
    if (!east_json_integer_form(s, len)) return false;
    bool neg = s[0] == '-';
    size_t i = neg ? 1 : 0;
    const char *bound = neg ? "9223372036854775808" : "9223372036854775807";
    size_t digits = len - i;
    if (digits > 19) return false;
    if (digits < 19) return true;
    return memcmp(s + i, bound, 19) <= 0;
}

/* "0x" and an even count of LOWERCASE hex. */
static bool jr_blob_form(const char *s, size_t len)
{
    if (len < 2 || s[0] != '0' || s[1] != 'x') return false;
    if ((len - 2) % 2 != 0) return false;
    for (size_t i = 2; i < len; i++) {
        char c = s[i];
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
    }
    return true;
}

/* Name equality that respects an embedded NUL.
 *
 * A parsed name carries a length because a JSON name may legally contain an
 * escaped NUL; comparing with strcmp alone lets a name whose first NUL falls
 * where a declared name ends alias that declared name, which is exactly the
 * aliasing a contract boundary must refuse. */
static bool jr_name_eq(const char *parsed, size_t parsed_len, const char *declared)
{
    size_t n = strlen(declared);
    return n == parsed_len && memcmp(parsed, declared, n) == 0;
}

/* ---- the strict typed read ---- */

static EastValue *jr_read_value(EastJsonReader *r, EastType *type, char **error_out);

/* The quoted string value at the cursor. NULL with *error_out set. */
static char *jr_read_string_value(EastJsonReader *r, size_t *len_out, char **error_out)
{
    StrBuf sb = strbuf_new(32);
    if (!jr_scan_string(r, &sb, error_out)) {
        free(sb.data);
        return NULL;
    }
    *len_out = sb.len;
    return strbuf_finish(&sb);
}

/* The `expected X, got Y` refusal for a value that is not what the type needs. */
static void *jr_fail_expected(EastJsonReader *r, char **error_out, const char *expected)
{
    char *got = jr_describe(r);
    jr_fail(r, error_out, "expected %s, got %s", expected, jr_text(got));
    free(got);
    return NULL;
}

/* Runs `body` over each element of a JSON array, pushing the index onto the
 * path so a failure names it. Returns false with *error_out set. */
typedef bool (*JrElementFn)(EastJsonReader *r, size_t index, void *ctx, char **error_out);

static bool jr_each_element(EastJsonReader *r, JrElementFn body, void *ctx, char **error_out)
{
    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) != '[') {
        jr_fail_expected(r, error_out, "an array");
        return false;
    }
    r->p.pos++;
    if (jp_peek(&r->p) == ']') {
        r->p.pos++;
        return true;
    }
    for (size_t i = 0;; i++) {
        if (!body(r, i, ctx, error_out)) return false;
        jp_skip_ws(&r->p);
        if (r->p.pos >= r->p.len) {
            jr_fail(r, error_out, "unexpected end of document");
            return false;
        }
        char sep = r->p.input[r->p.pos++];
        if (sep == ']') return true;
        if (sep != ',') {
            jr_fail(r, error_out, "expected \",\" or \"]\" in array");
            return false;
        }
    }
}

typedef struct {
    EastType *elem;
    EastValue *out; /* array or set under construction */
    bool is_set;
} JrCollect;

static bool jr_collect_element(EastJsonReader *r, size_t index, void *vctx, char **error_out)
{
    JrCollect *c = (JrCollect *)vctx;
    jr_path_push_index(r, index);
    EastValue *elem = jr_read_value(r, c->elem, error_out);
    if (!elem) {
        jr_path_pop(r);
        return false;
    }
    if (c->is_set) {
        if (east_set_has(c->out, elem)) {
            east_value_release(elem);
            jr_fail(r, error_out, "duplicate element in Set");
            jr_path_pop(r);
            return false;
        }
        east_set_insert(c->out, elem);
    } else {
        east_array_push(c->out, elem);
    }
    east_value_release(elem);
    jr_path_pop(r);
    return true;
}

static EastValue *jr_read_struct(EastJsonReader *r, EastType *type, char **error_out)
{
    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) != '{') return jr_fail_expected(r, error_out, "an object");
    r->p.pos++;
    size_t nf = type->data.struct_.num_fields;
    const char **names = calloc(nf ? nf : 1, sizeof(char *));
    EastValue **values = calloc(nf ? nf : 1, sizeof(EastValue *));
    bool *seen = calloc(nf ? nf : 1, sizeof(bool));
    if (!names || !values || !seen) {
        free(names);
        free(values);
        free(seen);
        return jr_fail(r, error_out, "out of memory");
    }
    for (size_t i = 0; i < nf; i++)
        names[i] = type->data.struct_.fields[i].name;

    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) != '}') {
        for (;;) {
            size_t fname_len;
            char *fname = jr_read_name(r, "field", &fname_len, error_out);
            if (!fname) goto fail;
            if (!jr_expect_colon(r, "field", error_out)) {
                free(fname);
                goto fail;
            }
            size_t idx = nf;
            for (size_t i = 0; i < nf; i++) {
                if (jr_name_eq(fname, fname_len, names[i])) {
                    idx = i;
                    break;
                }
            }
            if (idx == nf) {
                char *q = jr_quote(fname, fname_len);
                jr_fail(r, error_out, "unexpected field %s", jr_text(q));
                free(q);
                free(fname);
                goto fail;
            }
            if (seen[idx]) {
                char *q = jr_quote(fname, fname_len);
                jr_fail(r, error_out, "duplicate field %s", jr_text(q));
                free(q);
                free(fname);
                goto fail;
            }
            jr_path_push_len(r, fname, fname_len);
            free(fname);
            values[idx] = jr_read_value(r, type->data.struct_.fields[idx].type, error_out);
            jr_path_pop(r);
            if (!values[idx]) goto fail;
            seen[idx] = true;
            jp_skip_ws(&r->p);
            if (r->p.pos >= r->p.len) {
                jr_fail(r, error_out, "unexpected end of document");
                goto fail;
            }
            char sep = r->p.input[r->p.pos++];
            if (sep == '}') break;
            if (sep != ',') {
                jr_fail(r, error_out, "expected \",\" or \"}\" in object");
                goto fail;
            }
        }
    } else {
        r->p.pos++;
    }
    /* Field order is the type's, not the document's — JSON objects are
     * unordered, so the encoder's order is not something to require. */
    for (size_t i = 0; i < nf; i++) {
        if (!seen[i]) {
            char *q = jr_quote(names[i], strlen(names[i]));
            jr_fail(r, error_out, "missing field %s", jr_text(q));
            free(q);
            goto fail;
        }
    }
    {
        EastValue *result = east_struct_new(names, values, nf, type);
        for (size_t i = 0; i < nf; i++)
            east_value_release(values[i]);
        free(names);
        free(values);
        free(seen);
        return result;
    }
fail:
    for (size_t i = 0; i < nf; i++) {
        if (values[i]) east_value_release(values[i]);
    }
    free(names);
    free(values);
    free(seen);
    return NULL;
}

static EastValue *jr_read_variant(EastJsonReader *r, EastType *type, char **error_out)
{
    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) != '{') return jr_fail_expected(r, error_out, "an object");
    r->p.pos++;
    char *tag = NULL;
    size_t tag_len = 0;
    EastValue *value = NULL;
    bool have_value = false;

    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) == '}') return jr_fail(r, error_out, "a Variant needs type and value");
    for (;;) {
        size_t fname_len;
        char *fname = jr_read_name(r, "field", &fname_len, error_out);
        if (!fname) goto fail;
        if (!jr_expect_colon(r, "field", error_out)) {
            free(fname);
            goto fail;
        }
        if (jr_name_eq(fname, fname_len, "type")) {
            free(fname);
            if (tag) {
                jr_fail(r, error_out, "duplicate \"type\" in Variant");
                goto fail;
            }
            jp_skip_ws(&r->p);
            if (jp_peek(&r->p) != '"') {
                jr_fail_expected(r, error_out, "a variant case name");
                goto fail;
            }
            tag = jr_read_string_value(r, &tag_len, error_out);
            if (!tag) goto fail;
            bool known = false;
            for (size_t i = 0; i < type->data.variant.num_cases; i++) {
                if (jr_name_eq(tag, tag_len, type->data.variant.cases[i].name)) {
                    known = true;
                    break;
                }
            }
            if (!known) {
                char *q = jr_quote(tag, tag_len);
                jr_fail(r, error_out, "unknown variant case %s", jr_text(q));
                free(q);
                goto fail;
            }
            if (have_value) {
                /* The payload arrived first; it could not be typed then. */
                jr_fail(r, error_out, "a Variant must carry \"type\" before \"value\"");
                goto fail;
            }
        } else if (jr_name_eq(fname, fname_len, "value")) {
            free(fname);
            if (have_value) {
                jr_fail(r, error_out, "duplicate \"value\" in Variant");
                goto fail;
            }
            if (!tag) {
                jr_fail(r, error_out, "a Variant must carry \"type\" before \"value\"");
                goto fail;
            }
            EastType *case_type = NULL;
            for (size_t i = 0; i < type->data.variant.num_cases; i++) {
                if (jr_name_eq(tag, tag_len, type->data.variant.cases[i].name)) {
                    case_type = type->data.variant.cases[i].type;
                    break;
                }
            }
            jr_path_push_len(r, tag, tag_len);
            value = jr_read_value(r, case_type, error_out);
            jr_path_pop(r);
            if (!value) goto fail;
            have_value = true;
        } else {
            char *q = jr_quote(fname, fname_len);
            jr_fail(r, error_out, "unexpected field %s in Variant", jr_text(q));
            free(q);
            free(fname);
            goto fail;
        }
        jp_skip_ws(&r->p);
        if (r->p.pos >= r->p.len) {
            jr_fail(r, error_out, "unexpected end of document");
            goto fail;
        }
        char sep = r->p.input[r->p.pos++];
        if (sep == '}') break;
        if (sep != ',') {
            jr_fail(r, error_out, "expected \",\" or \"}\" in Variant");
            goto fail;
        }
    }
    if (!tag || !have_value) {
        jr_fail(r, error_out, "a Variant needs both type and value");
        goto fail;
    }
    {
        EastValue *result = east_variant_new(tag, value, type);
        east_value_release(value);
        free(tag);
        return result;
    }
fail:
    if (value) east_value_release(value);
    free(tag);
    return NULL;
}

typedef struct {
    EastType *key_type;
    EastType *val_type;
    EastValue *dict;
} JrDictCtx;

static bool jr_read_entry(EastJsonReader *r, size_t index, void *vctx, char **error_out)
{
    JrDictCtx *d = (JrDictCtx *)vctx;
    jr_path_push_index(r, index);
    EastValue *key = NULL;
    EastValue *val = NULL;
    bool have_key = false, have_val = false;

    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) != '{') {
        jr_fail_expected(r, error_out, "an object");
        goto entry_fail;
    }
    r->p.pos++;
    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) == '}') {
        jr_fail(r, error_out, "a Dict entry needs key and value");
        goto entry_fail;
    }
    for (;;) {
        size_t fname_len;
        char *fname = jr_read_name(r, "field", &fname_len, error_out);
        if (!fname) goto entry_fail;
        if (!jr_expect_colon(r, "field", error_out)) {
            free(fname);
            goto entry_fail;
        }
        if (jr_name_eq(fname, fname_len, "key")) {
            free(fname);
            if (have_key) {
                jr_fail(r, error_out, "duplicate \"key\" in Dict entry");
                goto entry_fail;
            }
            jr_path_push(r, "key");
            key = jr_read_value(r, d->key_type, error_out);
            jr_path_pop(r);
            if (!key) goto entry_fail;
            have_key = true;
        } else if (jr_name_eq(fname, fname_len, "value")) {
            free(fname);
            if (have_val) {
                jr_fail(r, error_out, "duplicate \"value\" in Dict entry");
                goto entry_fail;
            }
            jr_path_push(r, "value");
            val = jr_read_value(r, d->val_type, error_out);
            jr_path_pop(r);
            if (!val) goto entry_fail;
            have_val = true;
        } else {
            char *q = jr_quote(fname, fname_len);
            jr_fail(r, error_out, "unexpected field %s in Dict entry", jr_text(q));
            free(q);
            free(fname);
            goto entry_fail;
        }
        jp_skip_ws(&r->p);
        if (r->p.pos >= r->p.len) {
            jr_fail(r, error_out, "unexpected end of document");
            goto entry_fail;
        }
        char sep = r->p.input[r->p.pos++];
        if (sep == '}') break;
        if (sep != ',') {
            jr_fail(r, error_out, "expected \",\" or \"}\" in Dict entry");
            goto entry_fail;
        }
    }
    if (!have_key || !have_val) {
        jr_fail(r, error_out, "a Dict entry needs both key and value");
        goto entry_fail;
    }
    if (east_dict_has(d->dict, key)) {
        jr_fail(r, error_out, "duplicate key in Dict");
        goto entry_fail;
    }
    east_dict_set(d->dict, key, val);
    east_value_release(key);
    east_value_release(val);
    jr_path_pop(r);
    return true;

entry_fail:
    if (key) east_value_release(key);
    if (val) east_value_release(val);
    jr_path_pop(r);
    return false;
}

typedef struct {
    EastType *elem;
    void *data;
    size_t len;
    size_t cap;
    size_t elem_size;
} JrTensor;

static bool jr_tensor_element(EastJsonReader *r, size_t index, void *vctx, char **error_out)
{
    JrTensor *t = (JrTensor *)vctx;
    jr_path_push_index(r, index);
    EastValue *elem = jr_read_value(r, t->elem, error_out);
    jr_path_pop(r);
    if (!elem) return false;
    if (t->len >= t->cap) {
        size_t cap = t->cap ? t->cap * 2 : 16;
        void *nd = realloc(t->data, cap * t->elem_size);
        if (!nd) {
            east_value_release(elem);
            jr_fail(r, error_out, "out of memory");
            return false;
        }
        t->data = nd;
        t->cap = cap;
    }
    if (t->elem->kind == EAST_TYPE_FLOAT)
        ((double *)t->data)[t->len] = elem->data.float64;
    else if (t->elem->kind == EAST_TYPE_INTEGER)
        ((int64_t *)t->data)[t->len] = elem->data.integer;
    else
        ((bool *)t->data)[t->len] = elem->data.boolean;
    t->len++;
    east_value_release(elem);
    return true;
}

static size_t jr_elem_size(EastType *elem)
{
    if (elem->kind == EAST_TYPE_FLOAT) return sizeof(double);
    if (elem->kind == EAST_TYPE_INTEGER) return sizeof(int64_t);
    if (elem->kind == EAST_TYPE_BOOLEAN) return sizeof(bool);
    return 0;
}

typedef struct {
    JrTensor flat;
    size_t rows;
    size_t cols;
    bool ragged;
    size_t ragged_row;
    size_t ragged_cols;
} JrMatrix;

static bool jr_matrix_row(EastJsonReader *r, size_t index, void *vctx, char **error_out)
{
    JrMatrix *m = (JrMatrix *)vctx;
    size_t before = m->flat.len;
    jr_path_push_index(r, index);
    bool ok = jr_each_element(r, jr_tensor_element, &m->flat, error_out);
    jr_path_pop(r);
    if (!ok) return false;
    size_t row_cols = m->flat.len - before;
    if (m->rows == 0)
        m->cols = row_cols;
    else if (row_cols != m->cols && !m->ragged) {
        m->ragged = true;
        m->ragged_row = index;
        m->ragged_cols = row_cols;
    }
    m->rows++;
    return true;
}

static EastValue *jr_read_value(EastJsonReader *r, EastType *type, char **error_out)
{
    if (!type) return jr_fail(r, error_out, "the value's type is unknown");
    if (r->p.depth >= JSON_MAX_DEPTH)
        return jr_fail(r, error_out, "document nests deeper than %d", JSON_MAX_DEPTH);
    r->p.depth++;
    EastValue *result = NULL;

    switch (type->kind) {
    case EAST_TYPE_NULL:
        jp_skip_ws(&r->p);
        if (jr_lookahead(&r->p, "null")) {
            r->p.pos += 4;
            result = east_null();
        } else {
            jr_fail_expected(r, error_out, "null");
        }
        break;

    case EAST_TYPE_BOOLEAN:
        jp_skip_ws(&r->p);
        if (jr_lookahead(&r->p, "true")) {
            r->p.pos += 4;
            result = east_boolean(true);
        } else if (jr_lookahead(&r->p, "false")) {
            r->p.pos += 5;
            result = east_boolean(false);
        } else {
            jr_fail_expected(r, error_out, "a boolean");
        }
        break;

    case EAST_TYPE_INTEGER: {
        /* East JSON writes Integer as a decimal string, so no value passes
         * through a double on the way in. */
        jp_skip_ws(&r->p);
        if (jp_peek(&r->p) != '"') {
            jr_fail_expected(r, error_out, "Integer as a quoted decimal string");
            break;
        }
        size_t slen;
        char *s = jr_read_string_value(r, &slen, error_out);
        if (!s) break;
        if (!jr_integer_form(s, slen)) {
            char *q = jr_quote(s, slen);
            jr_fail(r, error_out, "%s is not a 64-bit integer in East JSON's form", jr_text(q));
            free(q);
            free(s);
            break;
        }
        result = east_integer((int64_t)strtoll(s, NULL, 10));
        free(s);
        break;
    }

    case EAST_TYPE_FLOAT: {
        jp_skip_ws(&r->p);
        char c = jp_peek(&r->p);
        if (c == '"') {
            size_t slen;
            char *s = jr_read_string_value(r, &slen, error_out);
            if (!s) break;
            double v;
            if (slen == 3 && memcmp(s, "NaN", 3) == 0)
                v = NAN;
            else if (slen == 8 && memcmp(s, "Infinity", 8) == 0)
                v = INFINITY;
            else if (slen == 9 && memcmp(s, "-Infinity", 9) == 0)
                v = -INFINITY;
            else if (slen == 4 && memcmp(s, "-0.0", 4) == 0)
                v = -0.0;
            else {
                char *q = jr_quote(s, slen);
                jr_fail(r, error_out, "%s is not one of the non-finite float spellings", jr_text(q));
                free(q);
                free(s);
                break;
            }
            free(s);
            result = east_float(v);
        } else if (c == '-' || jr_isdigit(c)) {
            char *text = NULL;
            if (jr_scan_number(r, &text, error_out)) {
                result = east_float(east_strtod_c(text, NULL));
                free(text);
            }
        } else {
            jr_fail_expected(r, error_out, "a Float");
        }
        break;
    }

    case EAST_TYPE_STRING: {
        jp_skip_ws(&r->p);
        if (jp_peek(&r->p) != '"') {
            jr_fail_expected(r, error_out, "a String");
            break;
        }
        size_t slen;
        char *s = jr_read_string_value(r, &slen, error_out);
        if (!s) break;
        result = east_string_len(s, slen);
        free(s);
        break;
    }

    case EAST_TYPE_DATETIME: {
        jp_skip_ws(&r->p);
        if (jp_peek(&r->p) != '"') {
            jr_fail_expected(r, error_out, "DateTime as a string");
            break;
        }
        size_t slen;
        char *s = jr_read_string_value(r, &slen, error_out);
        if (!s) break;
        /* Any RFC 3339 date-time — what format "date-time" in the published
         * schema names — through the parser the whole-document decoders use. */
        int64_t epoch_ms = 0;
        int fault = json_parse_datetime(s, slen, &epoch_ms);
        if (fault != JSON_DATETIME_OK) {
            char *q = jr_quote(s, slen);
            jr_fail(r, error_out,
                    fault == JSON_DATETIME_CALENDAR ? "%s is not a real date"
                    : fault == JSON_DATETIME_RANGE
                        ? "%s is outside DateTime's range, 0001-01-01T00:00:00.000Z to "
                          "9999-12-31T23:59:59.999Z"
                        : "%s is not an RFC 3339 date-time",
                    jr_text(q));
            free(q);
            free(s);
            break;
        }
        free(s);
        result = east_datetime(epoch_ms);
        break;
    }

    case EAST_TYPE_BLOB: {
        jp_skip_ws(&r->p);
        if (jp_peek(&r->p) != '"') {
            jr_fail_expected(r, error_out, "Blob as a string");
            break;
        }
        size_t slen;
        char *s = jr_read_string_value(r, &slen, error_out);
        if (!s) break;
        if (!jr_blob_form(s, slen)) {
            char *q = jr_quote(s, slen);
            jr_fail(r, error_out, "%s is not East JSON's 0x-prefixed lowercase hex form", jr_text(q));
            free(q);
            free(s);
            break;
        }
        size_t blob_len = (slen - 2) / 2;
        uint8_t *bytes = malloc(blob_len ? blob_len : 1);
        if (bytes) {
            for (size_t i = 0; i < blob_len; i++) {
                unsigned int b = 0;
                char pair[3] = {s[2 + i * 2], s[3 + i * 2], '\0'};
                sscanf(pair, "%02x", &b);
                bytes[i] = (uint8_t)b;
            }
            result = east_blob(bytes, blob_len);
            free(bytes);
        } else {
            jr_fail(r, error_out, "out of memory");
        }
        free(s);
        break;
    }

    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET: {
        JrCollect c = {.elem = type->data.element,
                       .out = type->kind == EAST_TYPE_SET ? east_set_new(type->data.element)
                                                          : east_array_new(type->data.element),
                       .is_set = type->kind == EAST_TYPE_SET};
        if (!c.out) {
            jr_fail(r, error_out, "out of memory");
            break;
        }
        if (jr_each_element(r, jr_collect_element, &c, error_out)) {
            result = c.out;
        } else {
            east_value_release(c.out);
        }
        break;
    }

    case EAST_TYPE_DICT: {
        JrDictCtx d = {.key_type = type->data.dict.key,
                       .val_type = type->data.dict.value,
                       .dict = east_dict_new(type->data.dict.key, type->data.dict.value)};
        if (!d.dict) {
            jr_fail(r, error_out, "out of memory");
            break;
        }
        if (jr_each_element(r, jr_read_entry, &d, error_out)) {
            result = d.dict;
        } else {
            east_value_release(d.dict);
        }
        break;
    }

    case EAST_TYPE_STRUCT:
        result = jr_read_struct(r, type, error_out);
        break;

    case EAST_TYPE_VARIANT: {
        EastType *flat = json_flat_option_payload(type);
        if (!flat) {
            result = jr_read_variant(r, type, error_out);
            break;
        }
        /* null is none; anything else is the payload, read where the Option
         * stands — one document value, so one level of depth. */
        jp_skip_ws(&r->p);
        if (jr_lookahead(&r->p, "null")) {
            r->p.pos += 4;
            EastValue *nothing = east_null();
            result = east_variant_new("none", nothing, type);
            east_value_release(nothing);
            break;
        }
        r->p.depth--;
        EastValue *inner = jr_read_value(r, flat, error_out);
        r->p.depth++;
        if (inner) {
            result = east_variant_new("some", inner, type);
            east_value_release(inner);
        }
        break;
    }

    case EAST_TYPE_REF: {
        jp_skip_ws(&r->p);
        if (jp_peek(&r->p) != '[') {
            jr_fail_expected(r, error_out, "a Ref as a one-element array");
            break;
        }
        r->p.pos++;
        if (jp_peek(&r->p) == ']') {
            jr_fail(r, error_out, "expected a Ref to hold exactly one element");
            break;
        }
        EastValue *inner = jr_read_value(r, type->data.element, error_out);
        if (!inner) break;
        jp_skip_ws(&r->p);
        if (r->p.pos >= r->p.len) {
            east_value_release(inner);
            jr_fail(r, error_out, "unexpected end of document");
            break;
        }
        if (r->p.input[r->p.pos++] != ']') {
            east_value_release(inner);
            jr_fail(r, error_out, "expected a Ref to hold exactly one element");
            break;
        }
        result = east_ref_new(inner);
        east_value_release(inner);
        break;
    }

    case EAST_TYPE_VECTOR: {
        size_t esize = jr_elem_size(type->data.element);
        if (esize == 0) {
            jr_fail(r, error_out, "a Vector or Matrix element must be Float, Integer or Boolean");
            break;
        }
        JrTensor t = {.elem = type->data.element, .elem_size = esize};
        if (jr_each_element(r, jr_tensor_element, &t, error_out)) {
            result = east_vector_new(type->data.element, t.len);
            if (result && t.len > 0) memcpy(result->data.vector.data, t.data, t.len * esize);
        }
        free(t.data);
        break;
    }

    case EAST_TYPE_MATRIX: {
        size_t esize = jr_elem_size(type->data.element);
        if (esize == 0) {
            jr_fail(r, error_out, "a Vector or Matrix element must be Float, Integer or Boolean");
            break;
        }
        JrMatrix m = {0};
        m.flat.elem = type->data.element;
        m.flat.elem_size = esize;
        if (jr_each_element(r, jr_matrix_row, &m, error_out)) {
            if (m.ragged) {
                jr_fail(r, error_out, "Matrix row %zu has %zu columns, expected %zu", m.ragged_row,
                        m.ragged_cols, m.cols);
            } else {
                result = east_matrix_new(type->data.element, m.rows, m.cols);
                if (result && m.flat.len > 0)
                    memcpy(result->data.matrix.data, m.flat.data, m.flat.len * esize);
            }
        }
        free(m.flat.data);
        break;
    }

    case EAST_TYPE_RECURSIVE:
        /* The wrapper is transparent, as it is for the whole-document decode. */
        r->p.depth--;
        return jr_read_value(r, type->data.recursive.node, error_out);

    case EAST_TYPE_NEVER:
        jr_fail(r, error_out, "Never has no values, so no document satisfies it");
        break;

    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        jr_fail(r, error_out, "a function has no JSON form");
        break;
    }

    r->p.depth--;
    return result;
}

/* ---- navigation and the public surface ---- */

/* Positions the cursor on the value of `key`, skipping the members before it. */
static bool jr_enter_member(EastJsonReader *r, const char *key, char **error_out)
{
    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) == '}') {
        char *q = jr_quote(key, strlen(key));
        jr_fail(r, error_out, "no member %s", jr_text(q));
        free(q);
        return false;
    }
    for (;;) {
        size_t nlen;
        char *name = jr_read_name(r, "field", &nlen, error_out);
        if (!name) return false;
        if (!jr_expect_colon(r, "field", error_out)) {
            free(name);
            return false;
        }
        bool hit = jr_name_eq(name, nlen, key);
        free(name);
        if (hit) return true;
        if (!jr_skip_value(r, error_out)) return false;
        jp_skip_ws(&r->p);
        if (r->p.pos >= r->p.len) {
            jr_fail(r, error_out, "unexpected end of document");
            return false;
        }
        char sep = r->p.input[r->p.pos++];
        if (sep == '}') {
            char *q = jr_quote(key, strlen(key));
            jr_fail(r, error_out, "no member %s", jr_text(q));
            free(q);
            return false;
        }
        if (sep != ',') {
            jr_fail(r, error_out, "expected \",\" or \"}\" in object");
            return false;
        }
    }
}

static bool jr_enter_index(EastJsonReader *r, const char *segment, char **error_out)
{
    /* The same index spelling east-node and east-py accept: "0", or a digit
     * string with no leading zero. An empty segment and "007" are refused
     * rather than silently read as 0 and 7. */
    size_t seg_len = strlen(segment);
    bool well_formed = seg_len > 0 && (segment[0] != '0' || seg_len == 1);
    for (size_t i = 0; well_formed && i < seg_len; i++) {
        if (!jr_isdigit(segment[i])) well_formed = false;
    }
    if (!well_formed) {
        char *q = jr_quote(segment, seg_len);
        jr_fail(r, error_out, "expected an array index, got %s", jr_text(q));
        free(q);
        return false;
    }
    /* Compared as text, never as a number: an index past what a word holds is
     * simply never reached, and the message names what was asked for. */
    jp_skip_ws(&r->p);
    if (jp_peek(&r->p) == ']') {
        jr_fail(r, error_out, "no element %s", segment);
        return false;
    }
    char current[24];
    for (size_t i = 0;; i++) {
        snprintf(current, sizeof current, "%zu", i);
        if (strcmp(current, segment) == 0) return true;
        if (!jr_skip_value(r, error_out)) return false;
        jp_skip_ws(&r->p);
        if (r->p.pos >= r->p.len) {
            jr_fail(r, error_out, "unexpected end of document");
            return false;
        }
        char sep = r->p.input[r->p.pos++];
        if (sep == ']') {
            jr_fail(r, error_out, "no element %s", segment);
            return false;
        }
        if (sep != ',') {
            jr_fail(r, error_out, "expected \",\" or \"]\" in array");
            return false;
        }
    }
}

EastJsonReader *east_json_reader_open(const char *data, size_t len, const char *pointer, bool enter,
                                      char **error_out)
{
    if (error_out) *error_out = NULL;
    if (!data) return NULL;
    EastJsonReader *r = calloc(1, sizeof(EastJsonReader));
    if (!r) return NULL;
    r->p.input = data;
    r->p.pos = 0;
    r->p.len = len;
    r->p.depth = 0;

    const char *pt = pointer ? pointer : "";
    if (pt[0] != '\0' && pt[0] != '/') {
        char *q = jr_quote(pt, strlen(pt));
        jr_fail(r, error_out, "a JSON Pointer must be empty or start with \"/\", got %s", jr_text(q));
        free(q);
        east_json_reader_free(r);
        return NULL;
    }

    /* Walk the pointer one segment at a time, unescaping as RFC 6901 says. */
    const char *cur = pt;
    while (*cur == '/') {
        cur++;
        StrBuf seg = strbuf_new(32);
        while (*cur && *cur != '/') {
            if (cur[0] == '~' && cur[1] == '1') {
                strbuf_append_char(&seg, '/');
                cur += 2;
            } else if (cur[0] == '~' && cur[1] == '0') {
                strbuf_append_char(&seg, '~');
                cur += 2;
            } else {
                strbuf_append_char(&seg, *cur++);
            }
        }
        char *segment = strbuf_finish(&seg);
        if (!segment) {
            jr_fail(r, error_out, "out of memory");
            east_json_reader_free(r);
            return NULL;
        }

        char c = jp_peek(&r->p);
        bool ok;
        if (c == '{') {
            r->p.pos++;
            ok = jr_enter_member(r, segment, error_out);
        } else if (c == '[') {
            r->p.pos++;
            ok = jr_enter_index(r, segment, error_out);
        } else {
            char *got = jr_describe(r);
            char *q = jr_quote(segment, strlen(segment));
            jr_fail(r, error_out, "cannot descend into %s looking for %s", jr_text(got), jr_text(q));
            free(q);
            free(got);
            ok = false;
        }
        if (!ok) {
            free(segment);
            east_json_reader_free(r);
            return NULL;
        }
        jr_path_push(r, segment);
        free(segment);
    }

    if (!enter) return r;

    char c = jp_peek(&r->p);
    if (c != '[' && c != '{') {
        jr_fail_expected(r, error_out, "an array or object to iterate");
        east_json_reader_free(r);
        return NULL;
    }
    r->p.pos++;
    r->container = c;
    return r;
}

bool east_json_reader_more(EastJsonReader *r)
{
    if (!r || r->container == 0) return false;
    char close = r->container == '[' ? ']' : '}';
    if (jp_peek(&r->p) == close) {
        r->p.pos++;
        r->container = 0;
        return false;
    }
    return true;
}

EastValue *east_json_reader_next(EastJsonReader *r, EastType *type, char **error_out)
{
    if (error_out) *error_out = NULL;
    /* jr_fail dereferences the reader to build its pointer, so a NULL one
     * cannot go through it — and this is a published entry point in
     * east/serialization.h, where _read, _more and _free all guard. */
    if (!r) {
        if (error_out) *error_out = strdup("the reader is exhausted");
        return NULL;
    }
    if (r->container == 0) return jr_fail(r, error_out, "the reader is exhausted");

    /* An object's members arrive as {key, value} structs, which is what a
     * Dict output needs. The two fields may be declared in either order — the
     * struct is built in the type's own order — and the key must be a String.
     * The type is checked before anything is consumed, the separator included,
     * at the container's own pointer: no member has been named yet, and a
     * refused call leaves the reader where it was. */
    size_t key_at = SIZE_MAX, value_at = SIZE_MAX;
    if (r->container == '{') {
        if (type && type->kind == EAST_TYPE_STRUCT && type->data.struct_.num_fields == 2) {
            for (size_t i = 0; i < 2; i++) {
                const char *fname = type->data.struct_.fields[i].name;
                if (strcmp(fname, "key") == 0)
                    key_at = i;
                else if (strcmp(fname, "value") == 0)
                    value_at = i;
            }
        }
        if (key_at == SIZE_MAX || value_at == SIZE_MAX) {
            return jr_fail(r, error_out,
                           "iterating an object needs a Struct with exactly the fields key and "
                           "value");
        }
        if (type->data.struct_.fields[key_at].type->kind != EAST_TYPE_STRING) {
            return jr_fail(r, error_out, "iterating an object needs a String key");
        }
    }

    /* The separator belongs to the advance, not to the predicate, so reading
     * two elements in a row needs no `more` between them. */
    if (r->started) {
        char close = r->container == '[' ? ']' : '}';
        if (jp_peek(&r->p) == close) {
            r->p.pos++;
            r->container = 0;
            return jr_fail(r, error_out, "the reader is exhausted");
        }
        if (!jp_match(&r->p, ',')) {
            return jr_fail(r, error_out, "expected \",\" or \"%c\"", close);
        }
    }
    r->started = true;

    if (r->container == '{') {
        size_t nlen;
        char *name = jr_read_name(r, "member", &nlen, error_out);
        if (!name) return NULL;
        if (!jr_expect_colon(r, "member", error_out)) {
            free(name);
            return NULL;
        }
        r->index++;
        /* An error inside the member is located by its name, as RFC 6901
         * addresses an object's members. */
        jr_path_push_len(r, name, nlen);
        EastValue *value = jr_read_value(r, type->data.struct_.fields[value_at].type, error_out);
        jr_path_pop(r);
        if (!value) {
            free(name);
            return NULL;
        }
        EastValue *key = east_string_len(name, nlen);
        free(name);
        const char *names[2];
        EastValue *values[2];
        for (size_t i = 0; i < 2; i++) {
            names[i] = type->data.struct_.fields[i].name;
            values[i] = i == key_at ? key : value;
        }
        EastValue *result = east_struct_new(names, values, 2, type);
        east_value_release(key);
        east_value_release(value);
        return result;
    }

    jr_path_push_index(r, r->index);
    r->index++;
    EastValue *result = jr_read_value(r, type, error_out);
    jr_path_pop(r);
    return result;
}

EastValue *east_json_reader_read(EastJsonReader *r, EastType *type, char **error_out)
{
    if (error_out) *error_out = NULL;
    if (!r) return NULL;
    return jr_read_value(r, type, error_out);
}

void east_json_reader_free(EastJsonReader *r)
{
    if (!r) return;
    for (size_t i = 0; i < r->path_len; i++)
        free(r->path[i].text);
    free(r->path);
    free(r);
}
