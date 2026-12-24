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
#include "hex_digit.h"
#include "nesting.h"
#include "value_kind.h"

#include <ctype.h>
#include <errno.h>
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

/* `str` as a JSON string. A run of bytes that need no escape is copied in
 * one append. */
static void strbuf_append_json_string(StrBuf *sb, const char *str, size_t len)
{
    strbuf_append_char(sb, '"');
    size_t run = 0; /* where the bytes not yet written start */
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)str[i];
        if (c >= 0x20 && c != '"' && c != '\\') continue;
        strbuf_append(sb, str + run, i - run);
        run = i + 1;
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
        default: {
            char esc[8];
            snprintf(esc, sizeof(esc), "\\u%04x", c);
            strbuf_append_str(sb, esc);
            break;
        }
        }
    }
    strbuf_append(sb, str + run, len - run);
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
/*  JSON's grammar                                                     */
/* ================================================================== */

static inline bool json_is_digit(char c)
{
    return c >= '0' && c <= '9';
}

/* Passes over the number at *pos, a '-' or a digit, held to JSON's grammar.
 * NULL, or what is wrong with it, *pos where. */
static const char *json_number_fault(const char *s, size_t len, size_t *pos)
{
    size_t p = *pos;
    const char *why = NULL;
    if (s[p] == '-') {
        p++;
        if (p >= len || !json_is_digit(s[p])) {
            why = "expected a digit after \"-\"";
            goto done;
        }
    }
    if (s[p] == '0') {
        p++; /* a leading zero stands alone */
    } else {
        while (p < len && json_is_digit(s[p]))
            p++;
    }
    if (p < len && s[p] == '.') {
        p++;
        if (p >= len || !json_is_digit(s[p])) {
            why = "expected a digit after the decimal point";
            goto done;
        }
        while (p < len && json_is_digit(s[p]))
            p++;
    }
    if (p < len && (s[p] == 'e' || s[p] == 'E')) {
        p++;
        if (p < len && (s[p] == '+' || s[p] == '-')) p++;
        if (p >= len || !json_is_digit(s[p])) {
            why = "expected a digit in the exponent";
            goto done;
        }
        while (p < len && json_is_digit(s[p]))
            p++;
    }
done:
    *pos = p;
    return why;
}

/* The value of the `n` characters of a number at `s`, however many. False when
 * memory cannot be had. */
static bool json_number_value(const char *s, size_t n, double *out)
{
    char held[64]; /* the conversion reads to a NUL, which the text has not */
    char *text = n < sizeof held ? held : malloc(n + 1);
    if (!text) return false;
    memcpy(text, s, n);
    text[n] = '\0';
    *out = east_strtod_c(text, NULL);
    if (text != held) free(text);
    return true;
}

/* The four hex digits of a \u escape at s, as a code unit; false unless all
 * four are hex digits, as JSON.parse requires. */
static bool jp_hex4(const char *s, unsigned int *out)
{
    unsigned int value = 0;
    for (int i = 0; i < 4; i++) {
        int digit = east_hex_digit(s[i]);
        if (digit < 0) return false;
        value = value << 4 | (unsigned int)digit;
    }
    *out = value;
    return true;
}

/* The code point of the \u escape whose four digits are at *pos, passed over
 * with an escaped low surrogate that follows a high one: the two are ONE code
 * point, as JSON.parse and python's json join them (#477). A surrogate with no
 * partner is no character, and reads as U+FFFD, so a String always holds
 * valid UTF-8 (#2107). False when they are not four hex digits. */
static bool json_unicode_escape(const char *s, size_t len, size_t *pos, unsigned int *out)
{
    unsigned int cp, low;
    size_t p = *pos;
    if (len - p < 4 || !jp_hex4(s + p, &cp)) return false;
    p += 4;
    if (cp >= 0xD800 && cp <= 0xDBFF && len - p >= 6 && s[p] == '\\' && s[p + 1] == 'u' &&
        jp_hex4(s + p + 2, &low) && low >= 0xDC00 && low <= 0xDFFF) {
        p += 6;
        cp = 0x10000 + ((cp - 0xD800) << 10) + (low - 0xDC00);
    } else if (cp >= 0xD800 && cp <= 0xDFFF) {
        cp = 0xFFFD;
    }
    *pos = p;
    *out = cp;
    return true;
}

/* What a one-letter escape stands for, or 0 when JSON has no such escape. */
static char json_escaped(char c)
{
    switch (c) {
    case '"':
    case '\\':
    case '/':
        return c;
    case 'b':
        return '\b';
    case 'f':
        return '\f';
    case 'n':
        return '\n';
    case 'r':
        return '\r';
    case 't':
        return '\t';
    default:
        return 0;
    }
}

/* Whether a byte of a string stands for itself and is one character: ASCII,
 * but a control character, a quote or a backslash. */
static inline bool json_is_plain(char c)
{
    return (signed char)c >= 0x20 && c != '"' && c != '\\';
}

/* Where the run of such bytes from `p` ends. Eight are looked at together: a
 * byte below 0x20 or past 0x7F, a quote and a backslash each set the top bit
 * of their own, and what stopped the eight is found a byte at a time. */
static inline size_t json_plain_run(const char *s, size_t len, size_t p)
{
    const uint64_t each = UINT64_C(0x0101010101010101);
    while (len - p >= 8) {
        uint64_t w;
        memcpy(&w, s + p, 8);
        uint64_t quote = w ^ (each * '"');
        uint64_t slash = w ^ (each * '\\');
        uint64_t stop =
            w | (w - each * 0x20) | ((quote - each) & ~quote) | ((slash - each) & ~slash);
        if (stop & (each * 0x80)) break;
        p += 8;
    }
    while (p < len && json_is_plain(s[p]))
        p++;
    return p;
}

/* Passes over the string whose opening quote is at *pos. NULL, or what is
 * wrong with it, *pos where. Its bytes may be ill-formed UTF-8, which is read
 * as U+FFFD (jp_parse_string), as TypeScript's TextDecoder reads them. */
static const char *json_string_fault(const char *s, size_t len, size_t *pos)
{
    size_t p = *pos + 1;
    const char *why = "unexpected end of document";
    for (;;) {
        p = json_plain_run(s, len, p);
        if (p >= len) break;
        char c = s[p];
        if ((signed char)c < 0) {
            p++;
        } else if (c == '"') {
            p++;
            why = NULL;
            break;
        } else if (c != '\\') {
            why = "unescaped control character in string";
            break;
        } else if (p + 1 < len && s[p + 1] == 'u') {
            unsigned int cp;
            if (len - p < 6 || !jp_hex4(s + p + 2, &cp)) {
                why = "invalid \\u escape in string";
                break;
            }
            p += 6;
        } else if (p + 1 < len) {
            if (!json_escaped(s[p + 1])) {
                why = "invalid escape in string";
                break;
            }
            p += 2;
        } else {
            p++;
        }
    }
    *pos = p;
    return why;
}

static inline size_t json_skip_space(const char *s, size_t len, size_t p)
{
    while (p < len && (s[p] == ' ' || s[p] == '\t' || s[p] == '\n' || s[p] == '\r'))
        p++;
    return p;
}

/* Whether the text is one JSON document with nothing but white space round it,
 * as JSON.parse says: NULL, or what is wrong with it, *at where. A document is
 * held to this before it is read as a type, so what the decoder below passes
 * over is held to it too, and the decoder never meets a text that is not JSON.
 * Nothing recurses: what is open is kept a bit a level, on the heap past the
 * first 512, so any nesting is JSON — how much of it is read is the
 * decoder's bound. */
static const char *json_text_fault(const char *s, size_t len, size_t *at)
{
    uint8_t held[64];
    uint8_t *open = held; /* a bit a level: set for an object */
    size_t cap = sizeof held;
    size_t depth = 0;
    const char *why = NULL;
    size_t p = 0;
    bool named = false; /* a member's name is due, not a value */

    for (;;) {
        p = json_skip_space(s, len, p);
        if (p >= len) {
            why = "unexpected end of document";
            break;
        }
        char c = s[p];
        if (named) {
            if (c != '"') {
                why = "expected a field name";
                break;
            }
            why = json_string_fault(s, len, &p);
            if (why) break;
            p = json_skip_space(s, len, p);
            if (p >= len || s[p] != ':') {
                why = "expected \":\" after a field name";
                break;
            }
            p++;
            named = false;
            continue;
        }
        if (c == '"') {
            why = json_string_fault(s, len, &p);
        } else if (c == '-' || json_is_digit(c)) {
            why = json_number_fault(s, len, &p);
        } else if (c == '[' || c == '{') {
            size_t first = json_skip_space(s, len, p + 1);
            if (first < len && s[first] == (c == '[' ? ']' : '}')) {
                p = first + 1; /* empty: a complete value */
            } else {
                if (depth == cap * 8) {
                    void *grown = open == held ? malloc(cap * 2) : open;
                    if (grown && open == held) {
                        memcpy(grown, held, cap);
                        cap *= 2;
                    } else if (grown && !east_grow(&grown, &cap, cap + 1, 1)) {
                        grown = NULL;
                    }
                    if (!grown) {
                        why = "out of memory";
                        break;
                    }
                    open = grown;
                }
                uint8_t bit = (uint8_t)(1u << (depth % 8));
                if (c == '{')
                    open[depth / 8] |= bit;
                else
                    open[depth / 8] &= (uint8_t)~bit;
                depth++;
                named = c == '{';
                p = first;
                continue; /* its first element is due */
            }
        } else if (len - p >= 4 &&
                   (memcmp(s + p, "true", 4) == 0 || memcmp(s + p, "null", 4) == 0)) {
            p += 4;
        } else if (len - p >= 5 && memcmp(s + p, "false", 5) == 0) {
            p += 5;
        } else {
            why = "unexpected character";
        }
        if (why) break;

        /* A value is complete: a separator follows, or what holds it ends, and
         * so may what holds that. */
        while (depth > 0) {
            bool object = open[(depth - 1) / 8] >> ((depth - 1) % 8) & 1;
            p = json_skip_space(s, len, p);
            if (p >= len) {
                why = "unexpected end of document";
            } else if (s[p] == ',') {
                p++;
                named = object;
                break;
            } else if (s[p] == (object ? '}' : ']')) {
                p++;
                depth--;
                continue;
            } else {
                why = object ? "expected \",\" or \"}\" in object"
                             : "expected \",\" or \"]\" in array";
            }
            break;
        }
        if (why) break;
        if (depth > 0) continue; /* the next element is due */
        p = json_skip_space(s, len, p);
        if (p < len) why = "unexpected text after the document";
        break;
    }
    if (open != held) free(open);
    *at = p;
    return why;
}

/* Appends a code point as UTF-8. */
static void strbuf_append_utf8(StrBuf *sb, unsigned int cp)
{
    char utf8[4];
    size_t n;
    if (cp < 0x80) {
        utf8[0] = (char)cp;
        n = 1;
    } else if (cp < 0x800) {
        utf8[0] = (char)(0xC0 | (cp >> 6));
        utf8[1] = (char)(0x80 | (cp & 0x3F));
        n = 2;
    } else if (cp < 0x10000) {
        utf8[0] = (char)(0xE0 | (cp >> 12));
        utf8[1] = (char)(0x80 | ((cp >> 6) & 0x3F));
        utf8[2] = (char)(0x80 | (cp & 0x3F));
        n = 3;
    } else {
        utf8[0] = (char)(0xF0 | (cp >> 18));
        utf8[1] = (char)(0x80 | ((cp >> 12) & 0x3F));
        utf8[2] = (char)(0x80 | ((cp >> 6) & 0x3F));
        utf8[3] = (char)(0x80 | (cp & 0x3F));
        n = 4;
    }
    strbuf_append(sb, utf8, n);
}

/* ================================================================== */
/*  Minimal JSON Parser                                                */
/* ================================================================== */

/* Reads a text json_text_fault has found to be JSON. */

/* Where each object and array a skip has passed over ends, by where it
 * starts: slots hold start + 1 (0 is empty) and the end, in pairs. */
typedef struct {
    size_t *slots;
    size_t cap; /* pairs: a power of two, or 0 */
    size_t count;
} JSkipMemo;

typedef struct {
    const char *input;
    size_t pos;
    size_t len;
    int depth;       /* current jp_decode recursion depth (untrusted-input guard) */
    JSkipMemo *memo; /* the decoder's, once a skip has noted anything; else NULL */
} JsonParser;

/* Maximum JSON nesting depth, the one bound every reader and the writer here
 * share (and east-node's reader: json_reader.ts MAX_DEPTH), defined once for
 * JSON and East text in nesting.h. JSON is an untrusted-input boundary; a
 * deeply nested document must fail cleanly rather than exhaust the C stack,
 * and no value is written deeper than it can be read back. */
#define JSON_MAX_DEPTH EAST_TEXT_MAX_DEPTH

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

static size_t jp_memo_hash(size_t start)
{
    uint64_t h = (uint64_t)start * UINT64_C(0x9E3779B97F4A7C15);
    return (size_t)(h ^ (h >> 32));
}

/* Where the object or array starting at `start` ends, if a skip noted it. */
static bool jp_memo_get(const JSkipMemo *memo, size_t start, size_t *end)
{
    if (!memo || !memo->cap) return false;
    size_t mask = memo->cap - 1;
    for (size_t h = jp_memo_hash(start) & mask; memo->slots[2 * h]; h = (h + 1) & mask) {
        if (memo->slots[2 * h] == start + 1) {
            *end = memo->slots[2 * h + 1];
            return true;
        }
    }
    return false;
}

/* Notes where the object or array starting at `start` ends. Without memory
 * for it the note is not kept, which only costs a later skip its scan. */
static void jp_memo_put(JSkipMemo *memo, size_t start, size_t end)
{
    if ((memo->count + 1) * 2 > memo->cap) {
        size_t cap = 64;
        if (memo->cap && !east_size_mul(memo->cap, 2, &cap)) return;
        size_t bytes_per_pair = 2 * sizeof(size_t);
        size_t *slots = east_calloc_array(cap, bytes_per_pair);
        if (!slots) return;
        for (size_t i = 0; i < memo->cap; i++) {
            if (!memo->slots[2 * i]) continue;
            size_t h = jp_memo_hash(memo->slots[2 * i] - 1) & (cap - 1);
            while (slots[2 * h])
                h = (h + 1) & (cap - 1);
            slots[2 * h] = memo->slots[2 * i];
            slots[2 * h + 1] = memo->slots[2 * i + 1];
        }
        free(memo->slots);
        memo->slots = slots;
        memo->cap = cap;
    }
    size_t mask = memo->cap - 1;
    size_t h = jp_memo_hash(start) & mask;
    while (memo->slots[2 * h])
        h = (h + 1) & mask;
    memo->slots[2 * h] = start + 1;
    memo->slots[2 * h + 1] = end;
    memo->count++;
}

static void jp_memo_free(JSkipMemo *memo)
{
    if (!memo) return;
    free(memo->slots);
    free(memo);
}

/* Skip a JSON value of any type (for skipping unknown struct fields) */
static void jp_skip_json_value(JsonParser *p)
{
    jp_skip_ws(p);
    if (p->pos >= p->len) return;
    size_t noted_end;
    if (jp_memo_get(p->memo, p->pos, &noted_end)) {
        p->pos = noted_end; /* passed over before, and its end noted */
        return;
    }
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

/* Passes over the value at the cursor as jp_skip_json_value does, noting
 * where each object and array in it ends — for a value that is read after it
 * has been passed over (a variant's value written before its type). Reading
 * it, and anything in it passed over the same way, then finds each of their
 * ends noted, so however such values nest nothing is scanned more than twice.
 * Without memory for the notes it passes over plainly: only slower. */
static void jp_skip_noting(JsonParser *p)
{
    jp_skip_ws(p);
    size_t start = p->pos;
    if (start >= p->len || (p->input[start] != '{' && p->input[start] != '[')) {
        jp_skip_json_value(p);
        return;
    }
    if (!p->memo) p->memo = calloc(1, sizeof(JSkipMemo));
    if (!p->memo) {
        jp_skip_json_value(p);
        return;
    }
    size_t *open = NULL; /* where each object or array still open starts */
    size_t cap = 0;
    size_t depth = 0;
    while (p->pos < p->len) {
        char c = p->input[p->pos];
        if (c == '"') {
            p->pos++;
            while (p->pos < p->len) {
                char sc = p->input[p->pos++];
                if (sc == '\\' && p->pos < p->len)
                    p->pos++;
                else if (sc == '"')
                    break;
            }
        } else if (c == '{' || c == '[') {
            size_t end;
            if (jp_memo_get(p->memo, p->pos, &end)) {
                p->pos = end;
                if (depth == 0) break;
                continue;
            }
            void *grown = open;
            if (!east_grow(&grown, &cap, depth + 1, sizeof(size_t))) {
                free(open);
                p->pos = start;
                jp_skip_json_value(p);
                return;
            }
            open = grown;
            open[depth++] = p->pos++;
        } else if (c == '}' || c == ']') {
            p->pos++;
            jp_memo_put(p->memo, open[--depth], p->pos);
            if (depth == 0) break;
        } else {
            p->pos++;
        }
    }
    free(open);
}

/* Parse a JSON string, returning a newly allocated C string.
 * Sets *out_len to the string length (excluding null terminator).
 *
 * Its raw bytes are read as TypeScript reads a document's (TextDecoder, before
 * JSON.parse): well-formed UTF-8 is kept, and each maximal part of a sequence
 * that is not is replaced by U+FFFD, so a decoded string is always UTF-8. */
static char *jp_parse_string(JsonParser *p, size_t *out_len)
{
    jp_skip_ws(p);
    if (p->pos >= p->len || p->input[p->pos] != '"') return NULL;
    p->pos++; /* skip opening quote */

    StrBuf sb = strbuf_new(64);
    /* A multi-byte sequence under way: the continuation bytes still due, the
     * range the next must fall in, and where in `sb` the sequence starts. */
    int need = 0;
    unsigned char lo = 0x80, hi = 0xBF;
    size_t seq_start = 0;
    while (p->pos < p->len) {
        unsigned char b = (unsigned char)p->input[p->pos];
        if (need > 0) {
            if (b >= lo && b <= hi) {
                strbuf_append_char(&sb, (char)b);
                p->pos++;
                need--;
                lo = 0x80;
                hi = 0xBF;
                continue;
            }
            /* Ill-formed: what came of the sequence becomes U+FFFD, and this
             * byte is read afresh. */
            if (!sb.failed) {
                sb.len = seq_start;
                sb.data[sb.len] = '\0';
            }
            strbuf_append(&sb, "\xEF\xBF\xBD", 3);
            need = 0;
            lo = 0x80;
            hi = 0xBF;
        }
        /* Most of a string stands for itself, and is copied in one append. */
        size_t run = p->pos;
        p->pos = json_plain_run(p->input, p->len, run);
        if (p->pos > run) {
            strbuf_append(&sb, p->input + run, p->pos - run);
            continue;
        }
        p->pos++;
        if (b == '"') {
            if (out_len) *out_len = sb.len;
            return strbuf_finish(&sb);
        }
        if (b >= 0x80) {
            if (b >= 0xC2 && b <= 0xDF) {
                need = 1;
            } else if (b >= 0xE0 && b <= 0xEF) {
                need = 2;
                if (b == 0xE0) lo = 0xA0;
                if (b == 0xED) hi = 0x9F;
            } else if (b >= 0xF0 && b <= 0xF4) {
                need = 3;
                if (b == 0xF0) lo = 0x90;
                if (b == 0xF4) hi = 0x8F;
            } else {
                strbuf_append(&sb, "\xEF\xBF\xBD", 3); /* no sequence starts so */
                continue;
            }
            seq_start = sb.len;
            strbuf_append_char(&sb, (char)b);
            continue;
        }
        /* An escape: the grammar lets nothing else through. */
        char esc = p->pos < p->len ? p->input[p->pos++] : '\0';
        unsigned int cp;
        if (esc == 'u' && json_unicode_escape(p->input, p->len, &p->pos, &cp))
            strbuf_append_utf8(&sb, cp);
        else if (json_escaped(esc))
            strbuf_append_char(&sb, json_escaped(esc));
        else
            break;
    }
    free(sb.data);
    return NULL;
}

/* A string of the document: where it is written when every byte of it stands
 * for itself, as in most, and else as jp_parse_string reads it. Not
 * terminated: a quote or a NUL follows it. */
typedef struct {
    const char *s;
    size_t len;
    char *held; /* what jp_parse_string allocated, or NULL */
} JText;

/* The string at the cursor, passed over: false, nothing held, when there is
 * none or memory for it cannot be had. */
static bool jp_text(JsonParser *p, JText *out)
{
    *out = (JText){NULL, 0, NULL};
    jp_skip_ws(p);
    if (p->pos >= p->len || p->input[p->pos] != '"') return false;
    size_t start = p->pos + 1;
    size_t end = json_plain_run(p->input, p->len, start);
    if (end < p->len && p->input[end] == '"') {
        p->pos = end + 1;
        *out = (JText){p->input + start, end - start, NULL};
        return true;
    }
    out->held = jp_parse_string(p, &out->len);
    out->s = out->held;
    return out->held != NULL;
}

/* A copy of it to print, terminated; NULL when memory cannot be had. */
static char *jtext_copy(const JText *text)
{
    char *copy = malloc(text->len + 1);
    if (!copy) return NULL;
    memcpy(copy, text->s, text->len);
    copy[text->len] = '\0';
    return copy;
}

/* The number at the cursor, passed over; false when memory for a long one
 * cannot be had. */
static bool jp_parse_number(JsonParser *p, double *out)
{
    size_t start = p->pos;
    if (json_number_fault(p->input, p->len, &p->pos)) return false;
    return json_number_value(p->input + start, p->pos - start, out);
}

/* ================================================================== */
/*  Paths: where a value stands in a document                          */
/* ================================================================== */

/*
 * A document may write a container it has written before as
 * {"$ref": "N#a/b"}: climb N steps from where the reference stands, then go
 * down a, then b. The steps are TypeScript's (json.ts): an element of an
 * Array or Set is its position, a Dict entry's value is its position and then
 * "value" (and its key the position and "key"), a struct field is its name, a
 * variant's value is its case's name, and — written, not read — a Ref's value
 * is "0". A flat Option's payload, a Ref's value as it is read, and a Vector or
 * Matrix element take no step.
 *
 * The path walked is a stack of steps, each naming its step without copying
 * it: a position, or a name the type owns (or a literal). A step is given a
 * node — a place that outlives the walk past it — only when a container is
 * recorded at or below it, so a walk that records nothing allocates nothing,
 * and a node holds its own step alone, sharing its parent's: what the places
 * cost is proportional to the document, however deeply it nests, never to
 * containers times depth.
 */
typedef struct JPathNode JPathNode;
struct JPathNode {
    JPathNode *parent; /* NULL at the root */
    const char *name;  /* the step's name, or NULL for a position */
    size_t index;      /* the position, when there is no name */
    size_t depth;      /* steps from the root */
    EastValue *value;  /* reading: the container read here (a reference held), or NULL */
    EastType *type;    /* reading: the type it was read as */
};

typedef struct {
    const char *name; /* borrowed, or NULL for a position */
    size_t index;
    JPathNode *node; /* the step's node, once it has one */
} JPathStep;

/* Nodes are carved from blocks, so a node never moves. */
#define JPATH_BLOCK_NODES 128

typedef struct JPathBlock {
    struct JPathBlock *next;
    size_t used;
    JPathNode nodes[JPATH_BLOCK_NODES];
} JPathBlock;

typedef struct {
    JPathStep *steps; /* the path walked to where the walk stands */
    size_t depth;
    size_t cap;
    JPathNode root;
    JPathBlock *blocks;
    /* Reading: every node by its parent and its step as text, so a reference
     * finds the place it names. A later node for one place replaces an
     * earlier one, as a later entry replaces an earlier one in TypeScript's
     * map of paths. */
    bool indexed;
    JPathNode **index;
    size_t index_cap; /* a power of two, or 0 */
    size_t index_count;
} JPath;

static void jpath_init(JPath *path, bool indexed)
{
    memset(path, 0, sizeof *path);
    path->indexed = indexed;
}

static void jpath_free(JPath *path)
{
    east_value_release(path->root.value);
    JPathBlock *b = path->blocks;
    while (b) {
        JPathBlock *next = b->next;
        for (size_t i = 0; i < b->used; i++)
            east_value_release(b->nodes[i].value);
        free(b);
        b = next;
    }
    free(path->steps);
    free(path->index);
}

/* One step down; false, nothing pushed, when the stack cannot grow. */
static bool jpath_push(JPath *path, const char *name, size_t index)
{
    if (path->depth == path->cap) {
        void *grown = path->steps;
        size_t cap = path->cap;
        if (!east_grow(&grown, &cap, path->depth < 16 ? 16 : path->depth + 1, sizeof(JPathStep)))
            return false;
        path->steps = grown;
        path->cap = cap;
    }
    path->steps[path->depth++] = (JPathStep){name, index, NULL};
    return true;
}

static void jpath_pop(JPath *path)
{
    path->depth--;
}

/* A step as TypeScript spells it: its name, or its position in decimal. */
static const char *jpath_text(const char *name, size_t index, char buf[24], size_t *len)
{
    if (name) {
        *len = strlen(name);
        return name;
    }
    *len = (size_t)snprintf(buf, 24, "%zu", index);
    return buf;
}

static size_t jpath_hash(const JPathNode *parent, const char *text, size_t len)
{
    uint64_t h = UINT64_C(14695981039346656037) ^ (uint64_t)(uintptr_t)parent;
    h *= UINT64_C(1099511628211);
    for (size_t i = 0; i < len; i++) {
        h ^= (unsigned char)text[i];
        h *= UINT64_C(1099511628211);
    }
    return (size_t)(h ^ (h >> 29));
}

/* Whether `node` is the step `text` down from `parent`. */
static bool jpath_node_is(const JPathNode *node, const JPathNode *parent, const char *text,
                          size_t len)
{
    if (node->parent != parent) return false;
    char buf[24];
    size_t node_len;
    const char *node_text = jpath_text(node->name, node->index, buf, &node_len);
    return node_len == len && memcmp(node_text, text, len) == 0;
}

static bool jpath_index_grow(JPath *path)
{
    size_t cap = 64;
    if (path->index_cap && !east_size_mul(path->index_cap, 2, &cap)) return false;
    JPathNode **table = east_calloc_array(cap, sizeof(JPathNode *));
    if (!table) return false;
    for (size_t i = 0; i < path->index_cap; i++) {
        JPathNode *node = path->index[i];
        if (!node) continue;
        char buf[24];
        size_t len;
        const char *text = jpath_text(node->name, node->index, buf, &len);
        size_t h = jpath_hash(node->parent, text, len) & (cap - 1);
        while (table[h])
            h = (h + 1) & (cap - 1);
        table[h] = node;
    }
    free(path->index);
    path->index = table;
    path->index_cap = cap;
    return true;
}

/* Files `node` under its parent and step, in place of one filed there before. */
static bool jpath_index_put(JPath *path, JPathNode *node)
{
    if ((path->index_count + 1) * 2 > path->index_cap && !jpath_index_grow(path)) return false;
    char buf[24];
    size_t len;
    const char *text = jpath_text(node->name, node->index, buf, &len);
    size_t mask = path->index_cap - 1;
    for (size_t h = jpath_hash(node->parent, text, len) & mask;; h = (h + 1) & mask) {
        if (!path->index[h]) {
            path->index[h] = node;
            path->index_count++;
            return true;
        }
        if (jpath_node_is(path->index[h], node->parent, text, len)) {
            path->index[h] = node;
            return true;
        }
    }
}

/* The node one step `text` down from `parent`, or NULL when there is none. */
static JPathNode *jpath_find(const JPath *path, const JPathNode *parent, const char *text,
                             size_t len)
{
    if (!path->index_cap) return NULL;
    size_t mask = path->index_cap - 1;
    for (size_t h = jpath_hash(parent, text, len) & mask; path->index[h]; h = (h + 1) & mask) {
        if (jpath_node_is(path->index[h], parent, text, len)) return path->index[h];
    }
    return NULL;
}

static JPathNode *jpath_new_node(JPath *path, JPathNode *parent, const JPathStep *step)
{
    JPathBlock *b = path->blocks;
    if (!b || b->used == JPATH_BLOCK_NODES) {
        b = malloc(sizeof(JPathBlock));
        if (!b) return NULL;
        b->next = path->blocks;
        b->used = 0;
        path->blocks = b;
    }
    JPathNode *node = &b->nodes[b->used];
    *node = (JPathNode){parent, step->name, step->index, parent->depth + 1, NULL, NULL};
    if (path->indexed && !jpath_index_put(path, node)) return NULL;
    b->used++;
    return node;
}

/* The node of the path's first `depth` steps — the root for none — giving
 * each of those steps that has none its node. NULL when memory cannot be
 * had. The steps with nodes are always the path's first ones. */
static JPathNode *jpath_node(JPath *path, size_t depth)
{
    size_t i = depth;
    while (i > 0 && !path->steps[i - 1].node)
        i--;
    JPathNode *node = i > 0 ? path->steps[i - 1].node : &path->root;
    for (; i < depth; i++) {
        node = jpath_new_node(path, node, &path->steps[i]);
        if (!node) return NULL;
        path->steps[i].node = node;
    }
    return node;
}

/* Records `value`, read as `type`, as the container where the walk stands,
 * in place of one recorded there before: a Ref and a container read as its
 * value stand in one place, and the later takes it, as in TypeScript. */
static bool jpath_record(JPath *path, EastValue *value, EastType *type)
{
    JPathNode *node = jpath_node(path, path->depth);
    if (!node) return false;
    east_value_retain(value);
    EastValue *old = node->value;
    node->value = value;
    node->type = type;
    east_value_release(old);
    return true;
}

/* ================================================================== */
/*  Vector and Matrix elements                                         */
/* ================================================================== */

#define JSON_TENSOR_ELEMENT_MSG "a Vector or Matrix element must be Float, Integer or Boolean"

/* The bytes one element of a Vector or Matrix of `elem` takes; 0 for an
 * element type no Vector or Matrix has (Float, Integer and Boolean are all
 * there are, as TypeScript's VectorType and MatrixType say). */
static size_t json_tensor_elem_size(const EastType *elem)
{
    if (!elem) return 0;
    switch (elem->kind) {
    case EAST_TYPE_FLOAT:
        return sizeof(double);
    case EAST_TYPE_INTEGER:
        return sizeof(int64_t);
    case EAST_TYPE_BOOLEAN:
        return sizeof(bool);
    default:
        return 0;
    }
}

/* Stores a decoded element at position `i` of a buffer of `kind` elements. */
static void json_tensor_store(void *buf, size_t i, EastTypeKind kind, const EastValue *elem)
{
    if (kind == EAST_TYPE_FLOAT)
        ((double *)buf)[i] = elem->data.float64;
    else if (kind == EAST_TYPE_INTEGER)
        ((int64_t *)buf)[i] = elem->data.integer;
    else
        ((bool *)buf)[i] = elem->data.boolean;
}

/* ================================================================== */
/*  Type-driven JSON decoder                                           */
/* ================================================================== */

/*
 * One decoder reads a whole document for both east_json_decode and
 * east_json_decode_with_error: the second only says why it refuses. Between
 * them they accept what TypeScript's decodeJSONFor accepts and refuse what it
 * refuses, with its words. A refusal never depends on whether a message is
 * wanted.
 */

/* Why a decode fails: TypeScript's message, and the path to the value it is
 * about ("[1].value"), each level prefixing its step as the failure rises; or,
 * for a text that is no JSON, what is wrong and the line and column where. A
 * value read as its type is said to be at line 1, column 1, as TypeScript
 * says it. */
typedef struct {
    char *message;
    char *path;
    size_t line;
    size_t column;
} JDecodeErr;

typedef struct {
    JsonParser p;
    JPath refs;      /* where each container read stands, for $ref */
    JDecodeErr *err; /* NULL when no message is wanted */
} JDecoder;

/* Takes `msg` as why the decode fails, with no path yet. */
static void jd_say(JDecoder *d, char *msg)
{
    if (!d->err) {
        free(msg);
        return;
    }
    free(d->err->message);
    free(d->err->path);
    d->err->message = msg;
    d->err->path = NULL;
}

/* The document from `start` to the cursor, as a message quotes it. */
static char *jp_raw_since(const JsonParser *p, size_t start)
{
    size_t n = p->pos > start ? p->pos - start : 0;
    char *raw = malloc(n + 1);
    if (!raw) return NULL;
    memcpy(raw, p->input + start, n);
    raw[n] = '\0';
    return raw;
}

/* The value at the cursor as written, passing over it; "null" where none is. */
static char *jp_extract_raw_value(JsonParser *p)
{
    jp_skip_ws(p);
    size_t start = p->pos;
    jp_skip_json_value(p);
    if (p->pos <= start) return strdup("null");
    return jp_raw_since(p, start);
}

/* Fails with "reason, got VALUE", VALUE the value at the cursor as written. */
static void jd_fail_got(JDecoder *d, const char *reason)
{
    if (!d->err) return;
    char *raw = jp_extract_raw_value(&d->p);
    if (!raw) return;
    jd_say(d, east_strfmt("%s, got %s", reason, raw));
    free(raw);
}

/* Fails with `fmt` taking first `arg` and then the document from `start` to
 * the cursor — "unexpected field \"x\" in Struct, got {...}". */
static void jd_fail_since(JDecoder *d, size_t start, const char *fmt, const char *arg)
    EAST_PRINTF_FMT(3, 0);
static void jd_fail_since(JDecoder *d, size_t start, const char *fmt, const char *arg)
{
    if (!d->err) return;
    char *raw = jp_raw_since(&d->p, start);
    if (!raw) return;
#if defined(__GNUC__) || defined(__clang__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wformat-nonliteral"
#endif
    jd_say(d, arg ? east_strfmt(fmt, arg, raw) : east_strfmt(fmt, raw));
#if defined(__GNUC__) || defined(__clang__)
#pragma GCC diagnostic pop
#endif
    free(raw);
}

/* Puts a step in front of the failure's path, as each level the failure
 * rises through does. */
static void jd_prefix(JDecoder *d, const char *fmt, ...) EAST_PRINTF_FMT(2, 3);
static void jd_prefix(JDecoder *d, const char *fmt, ...)
{
    if (!d->err || !d->err->message) return;
    va_list ap;
    va_start(ap, fmt);
    char *step = east_vstrfmt(fmt, ap);
    va_end(ap);
    if (!step) return;
    char *path = d->err->path ? east_strfmt("%s%s", step, d->err->path) : step;
    if (path != step) free(step);
    if (!path) return;
    free(d->err->path);
    d->err->path = path;
}

/* Whether `name`, read with its length — a JSON name may hold an escaped NUL
 * — is `want`. strcmp alone would let a name whose first NUL falls where
 * `want` ends stand for `want`. */
static bool jp_name_is(const char *name, size_t len, const char *want)
{
    size_t n = strlen(want);
    return n == len && memcmp(name, want, n) == 0;
}

static EastValue *jd_value(JDecoder *d, EastType *type, bool refs);
static EastValue *jd_inner(JDecoder *d, EastType *type, bool refs);

/* ---- $ref ---- */

typedef enum { JREF_NONE, JREF_FOUND, JREF_FAILED } JRefResult;

/* The steps "N#rest" climbs, N read as JavaScript's parseInt reads it —
 * TypeScript's decoder does: white space, a sign, then decimal digits, or hex
 * digits after 0x, as far as they go. False when it is below zero or climbs
 * past `depth`. *from_root when there is no digit at all, which TypeScript
 * resolves from the document's root. */
static bool jref_climb(const char *s, size_t len, size_t depth, size_t *up, bool *from_root)
{
    size_t i = 0;
    while (i < len && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r' ||
                       s[i] == '\v' || s[i] == '\f'))
        i++;
    bool negative = false;
    if (i < len && (s[i] == '+' || s[i] == '-')) negative = s[i++] == '-';
    size_t base = 10;
    if (i + 1 < len && s[i] == '0' && (s[i + 1] == 'x' || s[i + 1] == 'X')) {
        base = 16;
        i += 2;
    }
    size_t value = 0;
    size_t digits = 0;
    for (; i < len; i++, digits++) {
        int digit = east_hex_digit(s[i]);
        if (digit < 0 || (size_t)digit >= base) break;
        /* Past `depth` the count only matters for being past it. */
        if (value <= depth) value = value * base + (size_t)digit;
    }
    *from_root = digits == 0;
    *up = 0;
    if (digits == 0) return true;
    if ((negative && value != 0) || value > depth) return false;
    *up = value;
    return true;
}

/* A component of a reference's path as TypeScript reads it: every "~1" made
 * "/", then every "~0" made "~". Written to `out`, which holds `len` bytes;
 * returns its length. */
static size_t jref_unescape(const char *s, size_t len, char *out)
{
    size_t n = 0;
    for (size_t i = 0; i < len; i++) {
        if (s[i] == '~' && i + 1 < len && s[i + 1] == '1') {
            out[n++] = '/';
            i++;
        } else {
            out[n++] = s[i];
        }
    }
    size_t m = 0;
    for (size_t i = 0; i < n; i++) {
        if (out[i] == '~' && i + 1 < n && out[i + 1] == '0') {
            out[m++] = '~';
            i++;
        } else {
            out[m++] = out[i];
        }
    }
    return m;
}

/* The container `ref` names, where it was read as `type` — the type the
 * position the reference stands in reads — or a failure, TypeScript's
 * "invalid reference" or "undefined reference". TypeScript returns whatever
 * the path names; a container read as another type is refused here, so no
 * reference puts a value where its kind cannot stand. */
static JRefResult jd_resolve(JDecoder *d, const char *ref, size_t len, EastType *type,
                             EastValue **out)
{
    const char *why;
    const char *hash = memchr(ref, '#', len);
    size_t up;
    bool from_root;
    if (!hash || !jref_climb(ref, (size_t)(hash - ref), d->refs.depth, &up, &from_root)) {
        why = "invalid reference %s";
    } else {
        JPathNode *node = jpath_node(&d->refs, from_root ? 0 : d->refs.depth - up);
        if (!node) return JREF_FAILED;
        const char *rest = hash + 1;
        size_t rest_len = len - (size_t)(rest - ref);
        if (rest_len > 0) {
            char *component = malloc(rest_len);
            if (!component) return JREF_FAILED;
            for (size_t at = 0;;) {
                const char *slash = memchr(rest + at, '/', rest_len - at);
                size_t n = slash ? (size_t)(slash - (rest + at)) : rest_len - at;
                node =
                    jpath_find(&d->refs, node, component, jref_unescape(rest + at, n, component));
                if (!node || !slash) break;
                at += n + 1;
            }
            free(component);
        }
        if (!node || !node->value) {
            why = "undefined reference %s";
        } else if (!east_type_equal(node->type, type)) {
            why = "reference %s names a value of another type";
        } else {
            east_value_retain(node->value);
            *out = node->value;
            return JREF_FOUND;
        }
    }
    if (d->err) {
#if defined(__GNUC__) || defined(__clang__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wformat-nonliteral"
#endif
        jd_say(d, east_strfmt(why, ref));
#if defined(__GNUC__) || defined(__clang__)
#pragma GCC diagnostic pop
#endif
    }
    return JREF_FAILED;
}

/* Whether the value at the cursor is a reference — {"$ref": "N#path"}, which
 * TypeScript reads where an Array, Set, Dict or Ref stands. JREF_NONE leaves
 * the cursor where it was; JREF_FOUND passes the object, *out the container
 * it names (a reference held); JREF_FAILED says why it names none. */
static JRefResult jd_ref(JDecoder *d, EastType *type, EastValue **out)
{
    JsonParser *p = &d->p;
    jp_skip_ws(p);
    size_t save = p->pos;
    if (p->pos >= p->len || p->input[p->pos] != '{') return JREF_NONE;
    p->pos++;
    jp_skip_ws(p);
    if (p->len - p->pos < 6 || memcmp(p->input + p->pos, "\"$ref\"", 6) != 0) {
        p->pos = save;
        return JREF_NONE;
    }
    p->pos += 6;
    if (!jp_match(p, ':') || jp_peek(p) != '"') {
        p->pos = save;
        return JREF_NONE;
    }
    size_t len;
    char *ref = jp_parse_string(p, &len);
    if (!ref || !jp_match(p, '}')) {
        free(ref);
        p->pos = save;
        return JREF_NONE;
    }
    JRefResult result = jd_resolve(d, ref, len, type, out);
    free(ref);
    return result;
}

/* ---- scalars ---- */

static EastValue *jd_integer(JDecoder *d)
{
    JsonParser *p = &d->p;
    jp_skip_ws(p);
    size_t save = p->pos;
    const char *reason = "expected string representing integer";
    JText text;
    if (jp_text(p, &text)) {
        /* A spelling the encoder never writes — "007", "+7", "-0", "0x10",
         * surrounding space — is malformed, not out of range: the form is
         * checked first so the two faults report as themselves. */
        bool formed = east_json_integer_form(text.s, text.len);
        errno = 0;
        /* It reads digits, to the quote or the NUL after them. */
        long long value = formed ? strtoll(text.s, NULL, 10) : 0;
        bool fits = errno != ERANGE;
        free(text.held);
        if (formed && fits) return east_integer((int64_t)value);
        if (formed) reason = "integer out of range (must be 64-bit signed)";
    }
    p->pos = save;
    jd_fail_got(d, reason);
    return NULL;
}

static EastValue *jd_float(JDecoder *d)
{
    JsonParser *p = &d->p;
    char c = jp_peek(p);
    if (c == '"') {
        size_t save = p->pos;
        JText text;
        bool known = jp_text(p, &text);
        double value = 0.0;
        if (known) {
            if (jp_name_is(text.s, text.len, "NaN"))
                value = NAN;
            else if (jp_name_is(text.s, text.len, "Infinity"))
                value = INFINITY;
            else if (jp_name_is(text.s, text.len, "-Infinity"))
                value = -INFINITY;
            else if (jp_name_is(text.s, text.len, "-0.0"))
                value = -0.0;
            else
                known = false;
        }
        free(text.held);
        if (known) return east_float(value);
        p->pos = save;
    } else if (c == '-' || (c >= '0' && c <= '9')) {
        double value;
        return jp_parse_number(p, &value) ? east_float(value) : NULL;
    }
    jd_fail_got(d, "expected number or string representing special float value");
    return NULL;
}

static EastValue *jd_string(JDecoder *d)
{
    JsonParser *p = &d->p;
    jp_skip_ws(p);
    if (p->pos < p->len && p->input[p->pos] == '"') {
        JText text;
        if (!jp_text(p, &text)) return NULL;
        EastValue *value = east_string_len(text.s, text.len);
        free(text.held);
        return value;
    }
    jd_fail_got(d, "expected string");
    return NULL;
}

static EastValue *jd_datetime(JDecoder *d)
{
    JsonParser *p = &d->p;
    jp_skip_ws(p);
    size_t save = p->pos;
    const char *reason = "expected string for DateTime";
    if (p->pos < p->len && p->input[p->pos] == '"') {
        JText text;
        if (jp_text(p, &text)) {
            /* Any RFC 3339 date-time, through the parser the strict reader
             * shares — the words are the TypeScript decoder's. A day its month
             * does not have is refused rather than rolled forward, which the
             * civil-from-days arithmetic would otherwise do silently. */
            int64_t epoch_ms = 0;
            int fault = json_parse_datetime(text.s, text.len, &epoch_ms);
            free(text.held);
            if (fault == JSON_DATETIME_OK) return east_datetime(epoch_ms);
            reason = fault == JSON_DATETIME_SHAPE
                         ? "expected RFC 3339 date-time string (e.g. "
                           "\"2022-06-29T13:43:00.123Z\" or \"2022-06-29T13:43:00.123+05:00\")"
                     : fault == JSON_DATETIME_RANGE
                         ? "date outside DateTime's range 0001-01-01T00:00:00.000Z to "
                           "9999-12-31T23:59:59.999Z"
                         : "invalid date string";
        }
        p->pos = save;
    }
    jd_fail_got(d, reason);
    return NULL;
}

static EastValue *jd_blob(JDecoder *d)
{
    JsonParser *p = &d->p;
    jp_skip_ws(p);
    size_t save = p->pos;
    const char *reason = "expected hex string starting with 0x";
    if (p->pos < p->len && p->input[p->pos] == '"') {
        JText text;
        if (jp_text(p, &text) && text.len >= 2 && text.s[0] == '0' && text.s[1] == 'x') {
            /* An even count of hex digits, either case, as TypeScript reads. */
            const char *hex = text.s + 2;
            size_t hex_len = text.len - 2;
            bool valid = hex_len % 2 == 0;
            for (size_t i = 0; valid && i < hex_len; i++)
                valid = east_hex_digit(hex[i]) >= 0;
            if (valid) {
                size_t n = hex_len / 2;
                uint8_t *bytes = n ? malloc(n) : NULL;
                EastValue *value = NULL;
                if (bytes || n == 0) {
                    for (size_t i = 0; i < n; i++)
                        bytes[i] = (uint8_t)(east_hex_digit(hex[2 * i]) << 4 |
                                             east_hex_digit(hex[2 * i + 1]));
                    value = east_blob(bytes, n);
                }
                free(bytes);
                free(text.held);
                return value;
            }
            reason = "invalid hex string";
        }
        free(text.held);
        p->pos = save;
    }
    jd_fail_got(d, reason);
    return NULL;
}

/* ---- collections ---- */

/* Adds a decoded element to an array or set; false when it could not be
 * had (out of memory) — a set that already held it holds it once. */
static bool jd_add(EastValue *coll, EastValue *elem)
{
    if (coll->kind == EAST_VAL_ARRAY) {
        size_t n = coll->data.array.len;
        east_array_push(coll, elem);
        return coll->data.array.len > n;
    }
    return east_codec_set_insert(coll, elem);
}

/* Sets a decoded entry; false when it could not be had. A key written twice
 * keeps its last value, as TypeScript's map does. */
static bool jd_put(EastValue *dict, EastValue *key, EastValue *value)
{
    return east_codec_dict_set(dict, key, value);
}

/* A reference standing where a container of `type` may: what it names, a
 * reference held, or NULL with *failed when it names nothing it may. */
static EastValue *jd_referenced(JDecoder *d, EastType *type, bool refs, bool *failed)
{
    *failed = false;
    if (!refs) return NULL;
    EastValue *found = NULL;
    JRefResult r = jd_ref(d, type, &found);
    *failed = r == JREF_FAILED;
    return r == JREF_FOUND ? found : NULL;
}

/* An Array or Set. The elements of a Set are its keys, and they are read
 * where no reference can stand: no key type holds an Array, Set, Dict or Ref,
 * so TypeScript reads none there either, and so no reference can make a key
 * a container something else changes. */
static EastValue *jd_collection(JDecoder *d, EastType *type, bool refs)
{
    JsonParser *p = &d->p;
    bool is_set = type->kind == EAST_TYPE_SET;
    EastType *elem = type->data.element;
    bool failed;
    EastValue *found = jd_referenced(d, type, refs, &failed);
    if (found || failed) return found;

    jp_skip_ws(p);
    if (p->pos >= p->len || p->input[p->pos] != '[') {
        jd_fail_got(d, is_set ? "expected array for Set" : "expected array");
        return NULL;
    }
    EastValue *coll = is_set ? east_set_new(elem) : east_array_new(elem);
    if (!coll) return NULL;
    /* Recorded before its elements, so one of them may name it. */
    if (refs && !jpath_record(&d->refs, coll, type)) goto fail;
    p->pos++;
    if (jp_peek(p) != ']') {
        for (size_t i = 0;; i++) {
            EastValue *el;
            if (is_set) {
                el = jd_value(d, elem, false);
            } else {
                if (refs && !jpath_push(&d->refs, NULL, i)) goto fail;
                el = jd_value(d, elem, refs);
                if (refs) jpath_pop(&d->refs);
            }
            if (!el) {
                jd_prefix(d, "[%zu]", i);
                goto fail;
            }
            bool added = jd_add(coll, el);
            east_value_release(el);
            if (!added) goto fail;
            if (!jp_match(p, ',')) break;
        }
    }
    if (!jp_match(p, ']')) goto fail;
    return coll;
fail:
    east_value_release(coll);
    return NULL;
}

/* One {"key": ..., "value": ...} entry of a Dict, set in `dict`. Its key is
 * read where no reference can stand, as a Set's elements are. */
static bool jd_dict_entry(JDecoder *d, EastValue *dict, EastType *key_type, EastType *val_type,
                          size_t i, bool refs)
{
    JsonParser *p = &d->p;
    jp_skip_ws(p);
    size_t start = p->pos;
    if (p->pos >= p->len || p->input[p->pos] != '{') {
        jd_fail_got(d, "expected object with key and value for Dict entry");
        jd_prefix(d, "[%zu]", i);
        return false;
    }
    p->pos++;
    EastValue *key = NULL;
    EastValue *val = NULL;
    char *extra = NULL; /* the first field that is neither, for the message */
    bool unexpected = false;
    bool ok = false;
    if (jp_peek(p) != '}') {
        for (;;) {
            JText name;
            if (!jp_text(p, &name) || !jp_match(p, ':')) {
                free(name.held);
                goto done;
            }
            bool is_key = jp_name_is(name.s, name.len, "key");
            bool is_value = !is_key && jp_name_is(name.s, name.len, "value");
            if (!is_key && !is_value && !extra) extra = jtext_copy(&name);
            free(name.held);
            if (is_key) {
                EastValue *k = jd_value(d, key_type, false);
                if (!k) {
                    jd_prefix(d, "[%zu].key", i);
                    goto done;
                }
                east_value_release(key); /* written twice: the last stands */
                key = k;
            } else if (is_value) {
                if (refs && !jpath_push(&d->refs, NULL, i)) goto done;
                if (refs && !jpath_push(&d->refs, "value", 0)) {
                    jpath_pop(&d->refs);
                    goto done;
                }
                EastValue *v = jd_value(d, val_type, refs);
                if (refs) {
                    jpath_pop(&d->refs);
                    jpath_pop(&d->refs);
                }
                if (!v) {
                    jd_prefix(d, "[%zu].value", i);
                    goto done;
                }
                east_value_release(val);
                val = v;
            } else {
                unexpected = true;
                jp_skip_json_value(p);
            }
            if (!jp_match(p, ',')) break;
        }
    }
    if (!jp_match(p, '}')) goto done;
    /* TypeScript asks for both fields before it looks for others. */
    if (!key || !val) {
        jd_fail_since(d, start, "expected object with key and value for Dict entry, got %s", NULL);
        jd_prefix(d, "[%zu]", i);
        goto done;
    }
    if (unexpected) {
        jd_fail_since(d, start, "unexpected field \"%s\" in Dict entry, got %s",
                      extra ? extra : "");
        jd_prefix(d, "[%zu]", i);
        goto done;
    }
    ok = jd_put(dict, key, val);
done:
    east_value_release(key);
    east_value_release(val);
    free(extra);
    return ok;
}

static EastValue *jd_dict(JDecoder *d, EastType *type, bool refs)
{
    JsonParser *p = &d->p;
    bool failed;
    EastValue *found = jd_referenced(d, type, refs, &failed);
    if (found || failed) return found;

    jp_skip_ws(p);
    if (p->pos >= p->len || p->input[p->pos] != '[') {
        jd_fail_got(d, "expected array for Dict");
        return NULL;
    }
    EastValue *dict = east_dict_new(type->data.dict.key, type->data.dict.value);
    if (!dict) return NULL;
    if (refs && !jpath_record(&d->refs, dict, type)) goto fail;
    p->pos++;
    if (jp_peek(p) != ']') {
        for (size_t i = 0;; i++) {
            if (!jd_dict_entry(d, dict, type->data.dict.key, type->data.dict.value, i, refs))
                goto fail;
            if (!jp_match(p, ',')) break;
        }
    }
    if (!jp_match(p, ']')) goto fail;
    return dict;
fail:
    east_value_release(dict);
    return NULL;
}

/* A Struct. Every field the type has, none it lacks, as TypeScript decodes
 * one; a field written twice keeps its last value, as JSON.parse keeps it. A
 * struct is never named by a reference (TypeScript reads none here), so
 * {"$ref": ...} is an object with a field the type lacks. */
static EastValue *jd_struct(JDecoder *d, EastType *type, bool refs)
{
    JsonParser *p = &d->p;
    jp_skip_ws(p);
    size_t start = p->pos;
    if (p->pos >= p->len || p->input[p->pos] != '{') {
        jd_fail_got(d, "expected object for Struct");
        return NULL;
    }
    p->pos++;
    size_t nf = type->data.struct_.num_fields;
    const EastTypeField *fields = type->data.struct_.fields;
    EastValue **values = east_calloc_array(nf, sizeof(EastValue *));
    if (!values) return NULL;
    char *extra = NULL; /* the first field the type lacks, for the message */
    bool unexpected = false;
    size_t due = 0; /* the field after the last, which most often comes next */
    if (jp_peek(p) != '}') {
        for (;;) {
            JText name;
            if (!jp_text(p, &name) || !jp_match(p, ':')) {
                free(name.held);
                goto fail;
            }
            size_t at = due;
            if (at >= nf || !jp_name_is(name.s, name.len, fields[at].name)) {
                at = 0;
                while (at < nf && !jp_name_is(name.s, name.len, fields[at].name))
                    at++;
            }
            due = at + 1;
            if (at == nf && !extra) extra = jtext_copy(&name);
            free(name.held);
            if (at < nf) {
                if (refs && !jpath_push(&d->refs, fields[at].name, 0)) goto fail;
                EastValue *v = jd_value(d, fields[at].type, refs);
                if (refs) jpath_pop(&d->refs);
                if (!v) {
                    jd_prefix(d, ".%s", fields[at].name);
                    goto fail;
                }
                east_value_release(values[at]);
                values[at] = v;
            } else {
                unexpected = true;
                jp_skip_json_value(p);
            }
            if (!jp_match(p, ',')) break;
        }
    }
    if (!jp_match(p, '}')) goto fail;
    if (unexpected) {
        jd_fail_since(d, start, "unexpected field \"%s\" in Struct, got %s", extra ? extra : "");
        goto fail;
    }
    for (size_t i = 0; i < nf; i++) {
        if (!values[i]) {
            jd_fail_since(d, start, "missing field \"%s\" in Struct, got %s", fields[i].name);
            goto fail;
        }
    }
    {
        const char **names = east_alloc_array(nf, sizeof(char *));
        EastValue *result = NULL;
        if (names) {
            for (size_t i = 0; i < nf; i++)
                names[i] = fields[i].name;
            result = east_struct_new_owned(names, values, nf, type);
            free(names);
        }
        if (result) {
            free(values);
            free(extra);
            return result;
        }
    }
fail:
    for (size_t i = 0; i < nf; i++)
        east_value_release(values[i]);
    free(values);
    free(extra);
    return NULL;
}

/* A variant's value read as case `ci`, one step down named by the case. */
static EastValue *jd_case(JDecoder *d, EastType *type, size_t ci, bool refs)
{
    const char *name = type->data.variant.cases[ci].name;
    if (refs && !jpath_push(&d->refs, name, 0)) return NULL;
    EastValue *value = jd_value(d, type->data.variant.cases[ci].type, refs);
    if (refs) jpath_pop(&d->refs);
    if (!value) jd_prefix(d, ".%s", name);
    return value;
}

/* A Variant: {"type": case, "value": ...}, the two in either order and other
 * fields passed over, as TypeScript reads one. A value before its type is
 * passed over and read once the type is known, noting its containers' ends
 * as it is passed, so nothing in it is scanned more than twice however such
 * values nest. */
static EastValue *jd_variant(JDecoder *d, EastType *type, bool refs)
{
    JsonParser *p = &d->p;
    EastType *flat = json_flat_option_payload(type);
    if (flat) {
        /* null is none; anything else is the payload, read where the Option
         * stands — the same document value, so the same depth and no step. A
         * tagged object here is refused by the payload's own decoder, as the
         * type says it must be. */
        if (jp_match_str(p, "null")) return east_variant_new("none", east_null(), type);
        EastValue *inner = jd_inner(d, flat, refs);
        if (!inner) return NULL;
        EastValue *result = east_variant_new("some", inner, type);
        east_value_release(inner);
        return result;
    }

    jp_skip_ws(p);
    size_t start = p->pos;
    if (p->pos >= p->len || p->input[p->pos] != '{') {
        jd_fail_got(d, "expected object with type and value for Variant");
        return NULL;
    }
    p->pos++;
    bool has_type = false;
    bool has_value = false;
    bool tagged = false;  /* whether "type" is a string */
    size_t tag_start = 0; /* where "type"'s value is written */
    size_t tag_end = 0;
    size_t ci = SIZE_MAX;    /* the case it names, when the type has it */
    size_t value_start = 0;  /* where "value"'s value is written */
    EastValue *value = NULL; /* the value, once read as case ci */
    EastValue *result = NULL;
    if (jp_peek(p) != '}') {
        for (;;) {
            JText name;
            if (!jp_text(p, &name) || !jp_match(p, ':')) {
                free(name.held);
                goto done;
            }
            bool is_type = jp_name_is(name.s, name.len, "type");
            bool is_value = !is_type && jp_name_is(name.s, name.len, "value");
            free(name.held);
            if (is_type) {
                has_type = true;
                jp_skip_ws(p);
                tag_start = p->pos;
                ci = SIZE_MAX;
                JText tag;
                tagged = jp_text(p, &tag);
                for (size_t i = 0; tagged && i < type->data.variant.num_cases; i++) {
                    if (!jp_name_is(tag.s, tag.len, type->data.variant.cases[i].name)) continue;
                    ci = i;
                    break;
                }
                free(tag.held);
                if (!tagged) {
                    p->pos = tag_start;
                    jp_skip_json_value(p);
                }
                tag_end = p->pos;
                /* A value read under an earlier "type" no longer stands. */
                east_value_release(value);
                value = NULL;
            } else if (is_value) {
                has_value = true;
                jp_skip_ws(p);
                value_start = p->pos;
                east_value_release(value);
                value = NULL;
                if (ci != SIZE_MAX) {
                    value = jd_case(d, type, ci, refs);
                    if (!value) goto done;
                } else {
                    jp_skip_noting(p); /* its case is not known yet */
                }
            } else {
                jp_skip_json_value(p);
            }
            if (!jp_match(p, ',')) break;
        }
    }
    if (!jp_match(p, '}')) goto done;
    if (!has_type || !has_value) {
        jd_fail_since(d, start, "expected object with type and value for Variant, got %s", NULL);
        goto done;
    }
    if (ci == SIZE_MAX) {
        if (d->err) {
            /* The case as read, or a tag that is no string as written, as
             * TypeScript names the value it coerces. */
            JsonParser at = d->p;
            at.pos = tag_start;
            size_t len;
            char *named = NULL;
            if (tagged)
                named = jp_parse_string(&at, &len);
            else
                named = jtext_copy(&(JText){p->input + tag_start, tag_end - tag_start, NULL});
            if (named) jd_fail_since(d, start, "unknown variant type \"%s\", got %s", named);
            free(named);
        }
        goto done;
    }
    if (!value) {
        /* The value came before its type: read it now, where it is written. */
        size_t end = p->pos;
        p->pos = value_start;
        value = jd_case(d, type, ci, refs);
        p->pos = end;
        if (!value) goto done;
    }
    result = east_variant_new(type->data.variant.cases[ci].name, value, type);
done:
    east_value_release(value);
    return result;
}

/* A Ref: a one-entry array. The Ref is recorded before its value is read,
 * so the value may name it; the value is read where the Ref stands, as
 * TypeScript reads it, so a container read as the value takes the place over
 * from the Ref. */
static EastValue *jd_ref_value(JDecoder *d, EastType *type, bool refs)
{
    JsonParser *p = &d->p;
    bool failed;
    EastValue *found = jd_referenced(d, type, refs, &failed);
    if (found || failed) return found;

    jp_skip_ws(p);
    size_t start = p->pos;
    if (p->pos < p->len && p->input[p->pos] == '[') {
        p->pos++;
        if (jp_peek(p) != ']') {
            EastValue *ref = east_ref_new(east_null());
            if (!ref) return NULL;
            if (refs && !jpath_record(&d->refs, ref, type)) {
                east_value_release(ref);
                return NULL;
            }
            EastValue *inner = jd_value(d, type->data.element, refs);
            if (!inner) {
                east_value_release(ref);
                return NULL;
            }
            east_ref_set(ref, inner);
            east_value_release(inner);
            if (jp_match(p, ']')) return ref;
            east_value_release(ref);
        }
    }
    p->pos = start;
    jd_fail_got(d, "expected array with 1 entry");
    return NULL;
}

/* A Vector: its elements read as the scalars they are, with no step. */
static EastValue *jd_vector(JDecoder *d, EastType *type)
{
    JsonParser *p = &d->p;
    EastType *elem = type->data.element;
    size_t esize = json_tensor_elem_size(elem);
    if (esize == 0) {
        /* Refused before anything is read or allocated. */
        if (d->err) jd_say(d, strdup(JSON_TENSOR_ELEMENT_MSG));
        return NULL;
    }
    jp_skip_ws(p);
    if (p->pos >= p->len || p->input[p->pos] != '[') {
        jd_fail_got(d, "expected array for Vector");
        return NULL;
    }
    p->pos++;
    void *buf = NULL;
    size_t cap = 0;
    size_t len = 0;
    if (jp_peek(p) != ']') {
        for (;;) {
            EastValue *el = jd_value(d, elem, false);
            if (!el) {
                jd_prefix(d, "[%zu]", len);
                goto fail;
            }
            bool room = east_grow(&buf, &cap, len + 1, esize);
            if (room) json_tensor_store(buf, len, elem->kind, el);
            east_value_release(el);
            if (!room) goto fail;
            len++;
            if (!jp_match(p, ',')) break;
        }
    }
    if (!jp_match(p, ']')) goto fail;
    {
        EastValue *vec = east_vector_new_uninit(elem, len);
        /* Copied as the vector holds it: its own length, which is `len`. */
        if (vec && vec->data.vector.len > 0)
            memcpy(vec->data.vector.data, buf, vec->data.vector.len * esize);
        free(buf);
        return vec;
    }
fail:
    free(buf);
    return NULL;
}

/* Refuses row `r` of a matrix for having `n` columns where the first has
 * `cols`, as TypeScript does. */
static void jd_ragged(JDecoder *d, size_t r, size_t n, size_t cols)
{
    if (!d->err) return;
    jd_say(d, east_strfmt("matrix row %zu has %zu columns, expected %zu", r, n, cols));
    jd_prefix(d, "[%zu]", r);
}

/* A Matrix: an array of rows, every one as wide as the first. A row that is
 * not is refused when it is read, so the elements gathered are always rows
 * times columns, which is what the matrix allocated holds. */
static EastValue *jd_matrix(JDecoder *d, EastType *type)
{
    JsonParser *p = &d->p;
    EastType *elem = type->data.element;
    size_t esize = json_tensor_elem_size(elem);
    if (esize == 0) {
        if (d->err) jd_say(d, strdup(JSON_TENSOR_ELEMENT_MSG));
        return NULL;
    }
    jp_skip_ws(p);
    if (p->pos >= p->len || p->input[p->pos] != '[') {
        jd_fail_got(d, "expected array for Matrix");
        return NULL;
    }
    p->pos++;
    void *buf = NULL;
    size_t cap = 0;
    size_t len = 0;
    size_t rows = 0;
    size_t cols = 0;
    if (jp_peek(p) != ']') {
        for (size_t r = 0;; r++) {
            jp_skip_ws(p);
            if (p->pos >= p->len || p->input[p->pos] != '[') {
                jd_fail_got(d, "expected array for Matrix row");
                jd_prefix(d, "[%zu]", r);
                goto fail;
            }
            p->pos++;
            size_t c = 0;
            if (jp_peek(p) != ']') {
                for (;;) {
                    if (r > 0 && c == cols) {
                        /* Wider than the first row: counted to its end, for
                         * the message, and nothing more of it is read. */
                        size_t n = c;
                        do {
                            jp_skip_json_value(p);
                            n++;
                        } while (jp_match(p, ','));
                        jd_ragged(d, r, n, cols);
                        goto fail;
                    }
                    EastValue *el = jd_value(d, elem, false);
                    if (!el) {
                        jd_prefix(d, "[%zu][%zu]", r, c);
                        goto fail;
                    }
                    bool room = east_grow(&buf, &cap, len + 1, esize);
                    if (room) json_tensor_store(buf, len, elem->kind, el);
                    east_value_release(el);
                    if (!room) goto fail;
                    len++;
                    c++;
                    if (!jp_match(p, ',')) break;
                }
            }
            if (!jp_match(p, ']')) goto fail;
            if (r == 0) {
                cols = c;
            } else if (c != cols) {
                jd_ragged(d, r, c, cols);
                goto fail;
            }
            rows++;
            if (!jp_match(p, ',')) break;
        }
    }
    if (!jp_match(p, ']')) goto fail;
    {
        EastValue *mat = east_matrix_new_uninit(elem, rows, cols);
        /* Copied as the matrix holds it: rows times columns, the product its
         * constructor checked, and what the rows above gathered. */
        size_t count = mat ? mat->data.matrix.rows * mat->data.matrix.cols : 0;
        if (count > 0) memcpy(mat->data.matrix.data, buf, count * esize);
        free(buf);
        return mat;
    }
fail:
    free(buf);
    return NULL;
}

/* ---- dispatch ---- */

/* The value at the cursor read as `type`. `refs` says whether the place it
 * stands is one a reference may stand in, and its containers be recorded. */
static EastValue *jd_value(JDecoder *d, EastType *type, bool refs)
{
    if (!type) return NULL;
    if (d->p.depth >= JSON_MAX_DEPTH) {
        jd_fail_got(d, "maximum nesting depth exceeded");
        return NULL;
    }
    d->p.depth++;
    EastValue *result = jd_inner(d, type, refs);
    d->p.depth--;
    return result;
}

static EastValue *jd_inner(JDecoder *d, EastType *type, bool refs)
{
    JsonParser *p = &d->p;
    switch (type->kind) {
    case EAST_TYPE_NULL:
        if (jp_match_str(p, "null")) return east_null();
        jd_fail_got(d, "expected null");
        return NULL;

    case EAST_TYPE_BOOLEAN:
        if (jp_match_str(p, "true")) return east_boolean(true);
        if (jp_match_str(p, "false")) return east_boolean(false);
        jd_fail_got(d, "expected boolean");
        return NULL;

    case EAST_TYPE_INTEGER:
        return jd_integer(d);
    case EAST_TYPE_FLOAT:
        return jd_float(d);
    case EAST_TYPE_STRING:
        return jd_string(d);
    case EAST_TYPE_DATETIME:
        return jd_datetime(d);
    case EAST_TYPE_BLOB:
        return jd_blob(d);
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
        return jd_collection(d, type, refs);
    case EAST_TYPE_DICT:
        return jd_dict(d, type, refs);
    case EAST_TYPE_STRUCT:
        return jd_struct(d, type, refs);
    case EAST_TYPE_VARIANT:
        return jd_variant(d, type, refs);
    case EAST_TYPE_REF:
        return jd_ref_value(d, type, refs);
    case EAST_TYPE_VECTOR:
        return jd_vector(d, type);
    case EAST_TYPE_MATRIX:
        return jd_matrix(d, type);

    case EAST_TYPE_RECURSIVE:
        /* Transparent: the value read as the type it wraps. */
        return type->data.recursive.node ? jd_value(d, type->data.recursive.node, refs) : NULL;

    case EAST_TYPE_NEVER:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return NULL;
    }
    return NULL;
}

/* The line and column of byte `at` of a text, counted as JavaScript counts a
 * string: a column for each UTF-16 unit. */
static void json_place(const char *s, size_t at, size_t *line, size_t *column)
{
    *line = 1;
    *column = 1;
    for (size_t i = 0; i < at; i++) {
        unsigned char b = (unsigned char)s[i];
        if (b == '\n') {
            (*line)++;
            *column = 1;
        } else if ((b & 0xC0) != 0x80) {
            *column += b >= 0xF0 ? 2 : 1;
        }
    }
}

/* A whole document read as `type`, for every entry point. */
static EastValue *json_decode_document(const char *json, size_t len, EastType *type,
                                       JDecodeErr *err)
{
    size_t at;
    const char *why = json_text_fault(json, len, &at);
    if (why) {
        if (err) {
            err->message = strdup(why);
            json_place(json, at, &err->line, &err->column);
        }
        return NULL;
    }
    JDecoder d;
    memset(&d, 0, sizeof d);
    d.p.input = json;
    d.p.len = len;
    d.err = err;
    jpath_init(&d.refs, true);
    EastValue *result = jd_value(&d, type, true);
    jpath_free(&d.refs);
    jp_memo_free(d.p.memo);
    return result;
}

EastValue *east_json_decode_len(const char *json, size_t len, EastType *type, char **error_out)
{
    if (error_out) *error_out = NULL;
    if (!json || !type) return NULL;

    JDecodeErr err = {NULL, NULL, 1, 1};
    EastValue *result = json_decode_document(json, len, type, error_out ? &err : NULL);
    if (!result && error_out && err.message) {
        char *type_str = east_print_type(type);
        bool placed = err.path && err.path[0];
        *error_out = east_strfmt("Error occurred because %s%s%s (line %zu, col %zu) while parsing "
                                 "value of type \"%s\"",
                                 err.message, placed ? " at " : "", placed ? err.path : "",
                                 err.line, err.column, type_str ? type_str : "?");
        free(type_str);
    }
    free(err.message);
    free(err.path);
    return result;
}

EastValue *east_json_decode_bytes(const uint8_t *data, size_t len, EastType *type, char **error_out)
{
    const char *json = (const char *)data;
    size_t mark = len >= 3 && memcmp(json, "\xEF\xBB\xBF", 3) == 0 ? 3 : 0;
    return east_json_decode_len(json + mark, len - mark, type, error_out);
}

EastValue *east_json_decode(const char *json, EastType *type)
{
    return json ? east_json_decode_len(json, strlen(json), type, NULL) : NULL;
}

EastValue *east_json_decode_with_error(const char *json, EastType *type, char **error_out)
{
    if (error_out) *error_out = NULL;
    return json ? east_json_decode_len(json, strlen(json), type, error_out) : NULL;
}

/* ================================================================== */
/*  JSON Encoder (type-driven)                                         */
/* ================================================================== */

/*
 * The type says how each value is written. A container written before —
 * the same Array, Set, Dict or Ref, by identity — is written as a reference to
 * where it was, {"$ref": "N#a/b"}, exactly as TypeScript's toJSONFor writes it,
 * so a value that holds itself is written once and referred to, never walked
 * for ever. A container reached only once — held by nothing but the one place
 * the walk reaches it from — cannot be written twice. A value in which every
 * container is so, the usual case, is written by a walk that builds no path
 * and remembers nothing; a value in which one is not is written again, whole,
 * by the walk that does, which still neither looks for nor remembers a
 * container reached once, and whose path to where it stands is the chain of
 * its callers' frames, given nodes only when a place is remembered: what the
 * references cost is paid only where something is shared.
 *
 * Each value is written as the kind its type says, checked once per container
 * (never per scalar). A variant's case is found by its name in the type it is
 * written as, so a value built as a narrower variant is written under its own
 * case. Nesting is bounded as the decoders bound it (JSON_MAX_DEPTH, a level
 * per value and per Recursive wrapper, none for a flat Option's payload), so
 * nothing written here is deeper than they read. Any failure fails the encode.
 */

/* Containers written so far, by identity, with where each was written. */
typedef struct {
    const EastValue *value; /* NULL: empty */
    JPathNode *place;
} JSeenSlot;

/* Where the value being written stands: a step down from the place above
 * it, held in the frame of the call writing it, so walking down costs a
 * store per element. A place is given its node only when something written
 * at or below it is remembered. */
typedef struct JFrame JFrame;
struct JFrame {
    JFrame *up;       /* NULL at the root */
    const char *name; /* the step's name, or NULL for a position */
    size_t index;
    size_t depth;    /* steps from the root */
    JPathNode *node; /* this place's node, once it has one */
};

typedef struct {
    StrBuf sb;
    int depth;
    bool shared;     /* the fast walk met a value held more than once */
    JPath places;    /* the nodes of places remembered (unindexed) */
    JSeenSlot *seen; /* open addressing; a power of two slots, or none */
    size_t seen_cap;
    size_t seen_count;
    JPathNode **chain; /* a reference's target, its steps root first */
    size_t chain_cap;
    JFrame **frames; /* where a reference is written, its steps root first */
    size_t frames_cap;
} JsonEncoder;

/* The node of the place `f` is, made — and its parents' — if it has none. */
static JPathNode *je_place(JsonEncoder *e, JFrame *f)
{
    if (f->node) return f->node;
    JPathNode *parent = je_place(e, f->up); /* the root's node is set from the start */
    if (!parent) return NULL;
    JPathStep step = {f->name, f->index, NULL};
    f->node = jpath_new_node(&e->places, parent, &step);
    return f->node;
}

static size_t je_hash(const EastValue *value)
{
    uint64_t h = (uint64_t)(uintptr_t)value;
    h ^= h >> 33;
    h *= UINT64_C(0xff51afd7ed558ccd);
    h ^= h >> 33;
    return (size_t)h;
}

static JPathNode *je_seen_get(const JsonEncoder *e, const EastValue *value)
{
    if (!e->seen_cap) return NULL;
    size_t mask = e->seen_cap - 1;
    for (size_t h = je_hash(value) & mask; e->seen[h].value; h = (h + 1) & mask) {
        if (e->seen[h].value == value) return e->seen[h].place;
    }
    return NULL;
}

static bool je_seen_put(JsonEncoder *e, const EastValue *value, JPathNode *place)
{
    if ((e->seen_count + 1) * 2 > e->seen_cap) {
        size_t cap = 64;
        if (e->seen_cap && !east_size_mul(e->seen_cap, 2, &cap)) return false;
        JSeenSlot *table = east_calloc_array(cap, sizeof(JSeenSlot));
        if (!table) return false;
        for (size_t i = 0; i < e->seen_cap; i++) {
            if (!e->seen[i].value) continue;
            size_t h = je_hash(e->seen[i].value) & (cap - 1);
            while (table[h].value)
                h = (h + 1) & (cap - 1);
            table[h] = e->seen[i];
        }
        free(e->seen);
        e->seen = table;
        e->seen_cap = cap;
    }
    size_t mask = e->seen_cap - 1;
    size_t h = je_hash(value) & mask;
    while (e->seen[h].value)
        h = (h + 1) & mask;
    e->seen[h] = (JSeenSlot){value, place};
    e->seen_count++;
    return true;
}

/* Writes {"$ref": "N#a/b"} at `at`, naming `target`: N the steps up to the
 * place the two share, then the target's steps below it, each escaped as RFC
 * 6901 says — TypeScript's encodeRelativeRef. */
static bool je_write_ref(JsonEncoder *e, JFrame *at, JPathNode *target)
{
    size_t n = target->depth;
    size_t depth = at->depth;
    void *grown = e->chain;
    if (!east_grow(&grown, &e->chain_cap, n ? n : 1, sizeof(JPathNode *))) return false;
    e->chain = grown;
    grown = e->frames;
    if (!east_grow(&grown, &e->frames_cap, depth ? depth : 1, sizeof(JFrame *))) return false;
    e->frames = grown;
    for (JPathNode *t = target; t->parent; t = t->parent)
        e->chain[t->depth - 1] = t;
    for (JFrame *f = at; f->up; f = f->up)
        e->frames[f->depth - 1] = f;
    /* A place shared with the target is one it was written under, so the
     * frame there still holds the node the target's own path holds. */
    size_t common = 0;
    while (common < depth && common < n && e->frames[common]->node == e->chain[common])
        common++;

    StrBuf ref = strbuf_new(32);
    char head[32];
    snprintf(head, sizeof head, "%zu#", depth - common);
    strbuf_append_str(&ref, head);
    for (size_t i = common; i < n; i++) {
        if (i > common) strbuf_append_char(&ref, '/');
        char buf[24];
        size_t len;
        const char *text = jpath_text(e->chain[i]->name, e->chain[i]->index, buf, &len);
        for (size_t k = 0; k < len; k++) {
            if (text[k] == '~')
                strbuf_append_str(&ref, "~0");
            else if (text[k] == '/')
                strbuf_append_str(&ref, "~1");
            else
                strbuf_append_char(&ref, text[k]);
        }
    }
    size_t ref_len = ref.len;
    char *ref_text = strbuf_finish(&ref);
    if (!ref_text) return false;
    strbuf_append_str(&e->sb, "{\"$ref\":");
    strbuf_append_json_string(&e->sb, ref_text, ref_len);
    strbuf_append_char(&e->sb, '}');
    free(ref_text);
    return !e->sb.failed;
}

/* Inlined where it is called, so the walk's body is compiled once for each
 * walk with what the walk does not do left out, and a value is written in
 * its container's own loop when it holds no other. */
#if defined(__GNUC__) || defined(__clang__)
#define JE_INLINE __attribute__((always_inline)) inline
#elif defined(_MSC_VER)
#define JE_INLINE __forceinline
#else
#define JE_INLINE inline
#endif

/* Before a container is written: its kind checked against the type's, a
 * paged one read whole, and — unless it is reached only once — the
 * containers written so far searched for it. 1: write it, *value what to
 * read; 0: it was written before, and a reference to there is written; -1:
 * fail. `once` says the place it is reached from is written once, so a
 * container held by nothing else is reached once. The fast walk writes only
 * such containers, and stops at any other (e->shared). */
static JE_INLINE int je_container(JsonEncoder *e, EastValue **value, EastValueKind kind, bool once,
                                  JFrame *at, const bool tracking)
{
    EastValue *self = *value;
    if (self->kind != kind) {
        if (self->kind != EAST_VAL_PAGED || kind == EAST_VAL_REF) return -1;
        EastValue *v = east_paged_hydrated(self);
        if (!v || v->kind != kind) return -1;
        *value = v;
    }
    if (once && self->ref_count == 1) return 1;
    if (!tracking) {
        e->shared = true;
        return -1;
    }
    JPathNode *place = je_seen_get(e, self);
    if (place) return je_write_ref(e, at, place) ? 0 : -1;
    place = je_place(e, at);
    if (!place || !je_seen_put(e, self, place)) return -1;
    return 1;
}

static void json_write_float(StrBuf *sb, double f)
{
    if (f != f) {
        strbuf_append_str(sb, "\"NaN\"");
    } else if (isinf(f)) {
        strbuf_append_str(sb, f > 0 ? "\"Infinity\"" : "\"-Infinity\"");
    } else if (f == 0.0 && signbit(f)) {
        strbuf_append_str(sb, "\"-0.0\"");
    } else {
        char numbuf[64];
        /* An integer a double holds exactly is written as one. The range is
         * tested before the conversion, which is undefined outside it. */
        if (f >= -9007199254740992.0 && f <= 9007199254740992.0 && f == (double)(long long)f)
            snprintf(numbuf, sizeof(numbuf), "%lld", (long long)f);
        else
            east_fmt_double(numbuf, sizeof(numbuf), f);
        strbuf_append_str(sb, numbuf);
    }
}

static void json_write_integer(StrBuf *sb, int64_t n)
{
    /* As a string, to keep all 64 bits */
    char numbuf[32];
    snprintf(numbuf, sizeof(numbuf), "\"%lld\"", (long long)n);
    strbuf_append_str(sb, numbuf);
}

static void json_write_datetime(StrBuf *sb, int64_t millis)
{
    /* ISO 8601 with milliseconds and +00:00 timezone */
    int64_t secs = millis / 1000;
    int64_t ms = millis % 1000;
    if (ms < 0) {
        ms += 1000;
        secs--;
    }

    /* Days from epoch */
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

    char datebuf[64];
    snprintf(datebuf, sizeof(datebuf), "\"%04d-%02d-%02dT%02d:%02d:%02d.%03d+00:00\"", (int)y,
             (int)m, (int)d, hour, min, sec, (int)ms);
    strbuf_append_str(sb, datebuf);
}

/* The kind of element a vector's or matrix's buffer holds: Integer, Boolean,
 * or Float for any other element type (values.c sizes it so). */
static EastTypeKind json_buffer_kind(const EastType *elem_type)
{
    if (elem_type && (elem_type->kind == EAST_TYPE_INTEGER || elem_type->kind == EAST_TYPE_BOOLEAN))
        return elem_type->kind;
    return EAST_TYPE_FLOAT;
}

/* Element `i` of a buffer of `kind` elements, as its scalar is written. */
static void json_write_element(StrBuf *sb, const void *data, size_t i, EastTypeKind kind)
{
    if (kind == EAST_TYPE_FLOAT)
        json_write_float(sb, ((const double *)data)[i]);
    else if (kind == EAST_TYPE_INTEGER)
        json_write_integer(sb, ((const int64_t *)data)[i]);
    else
        strbuf_append_str(sb, ((const unsigned char *)data)[i] ? "true" : "false");
}

static void json_write_blob(StrBuf *sb, const uint8_t *data, size_t len)
{
    /* Encode as hex string "0x..." (matches TypeScript East JSON format) */
    strbuf_append_str(sb, "\"0x");
    for (size_t i = 0; i < len; i++) {
        char hex[3];
        snprintf(hex, sizeof(hex), "%02x", data[i]);
        strbuf_append_str(sb, hex);
    }
    strbuf_append_char(sb, '"');
}

/* A value whose type holds no other value, written; false, nothing written,
 * for one whose type does. Most of what a document holds is such values, so
 * each container writes them in its own loop (je_write), with no call. A
 * value of no type, or of a type with no JSON form, is null. */
static JE_INLINE bool je_scalar(StrBuf *sb, const EastValue *value, const EastType *type)
{
    if (!value || !type) {
        strbuf_append(sb, "null", 4);
        return true;
    }
    switch (type->kind) {
    case EAST_TYPE_NEVER:
    case EAST_TYPE_NULL:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        strbuf_append(sb, "null", 4);
        return true;
    case EAST_TYPE_BOOLEAN:
        if (value->data.boolean)
            strbuf_append(sb, "true", 4);
        else
            strbuf_append(sb, "false", 5);
        return true;
    case EAST_TYPE_INTEGER:
        json_write_integer(sb, value->data.integer);
        return true;
    case EAST_TYPE_FLOAT:
        json_write_float(sb, value->data.float64);
        return true;
    case EAST_TYPE_STRING:
        strbuf_append_json_string(sb, value->data.string.data, value->data.string.len);
        return true;
    case EAST_TYPE_DATETIME:
        json_write_datetime(sb, value->data.datetime);
        return true;
    case EAST_TYPE_BLOB:
        json_write_blob(sb, value->data.blob.data, value->data.blob.len);
        return true;
    default:
        return false;
    }
}

/* One level down, into a value's children, counted as the decoders count
 * levels: false when the children would lie deeper than JSON_MAX_DEPTH, which
 * no decoder reads. Only a value with children goes down, so a scalar costs
 * no count; e->depth is the level of the value being written, less one. */
static inline bool je_descend(JsonEncoder *e)
{
    if (!east_text_may_nest((size_t)e->depth + 1)) return false;
    e->depth++;
    return true;
}

static bool je_fast(JsonEncoder *e, EastValue *value, EastType *type);
static bool je_track(JsonEncoder *e, EastValue *value, EastType *type, bool once, JFrame *at);

/* Whether a type's values may hold others: what je_scalar does not write. */
static JE_INLINE bool je_holds_others(EastTypeKind kind)
{
    switch (kind) {
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_DICT:
    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT:
    case EAST_TYPE_REF:
    case EAST_TYPE_VECTOR:
    case EAST_TYPE_MATRIX:
    case EAST_TYPE_RECURSIVE:
        return true;
    default:
        return false;
    }
}

/* Writes `value` as `type` where `at` stands. `once`: that place is written
 * once, so a container nothing else holds is reached once. False for a value
 * that cannot be written, or that the fast walk stops at; the buffer's own
 * failure is read once, at the end, since a failed buffer takes nothing
 * more. */
static JE_INLINE bool je_write(JsonEncoder *e, EastValue *value, EastType *type, bool once,
                               JFrame *at, const bool tracking)
{
    if (!value || !type || !je_holds_others(type->kind)) return je_scalar(&e->sb, value, type);
    if (tracking) return je_track(e, value, type, once, at);
    if (!once) {
        /* Held twice, it may hold a container reached twice. */
        e->shared = true;
        return false;
    }
    return je_fast(e, value, type);
}

/* je_write for a value that holds others, the body of both walks. The fast
 * walk (tracking false) builds no path and remembers nothing: it writes a
 * value in which every container, and every struct or variant holding one,
 * is held once — so nothing in it can be reached twice — and stops at the
 * first that is not, for the tracking walk to write the value whole. */
static JE_INLINE bool je_body(JsonEncoder *e, EastValue *value, EastType *type, bool once,
                              JFrame *at, const bool tracking)
{
    StrBuf *sb = &e->sb;
    switch (type->kind) {
    case EAST_TYPE_NEVER:
    case EAST_TYPE_NULL:
    case EAST_TYPE_BOOLEAN:
    case EAST_TYPE_INTEGER:
    case EAST_TYPE_FLOAT:
    case EAST_TYPE_STRING:
    case EAST_TYPE_DATETIME:
    case EAST_TYPE_BLOB:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return je_scalar(sb, value, type);

    case EAST_TYPE_ARRAY: {
        int r = je_container(e, &value, EAST_VAL_ARRAY, once, at, tracking);
        if (r <= 0) return r == 0;
        EastType *elem_type = type->data.element;
        size_t len = value->data.array.len;
        if (len > 0 && !je_descend(e)) return false;
        JFrame elem;
        if (tracking) elem = (JFrame){at, NULL, 0, at->depth + 1, NULL};
        strbuf_append_char(sb, '[');
        for (size_t i = 0; i < len; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            if (tracking) {
                elem.index = i;
                elem.node = NULL;
            }
            if (!je_write(e, value->data.array.items[i], elem_type, true, &elem, tracking))
                return false;
        }
        strbuf_append_char(sb, ']');
        if (len > 0) e->depth--;
        break;
    }

    case EAST_TYPE_SET: {
        int r = je_container(e, &value, EAST_VAL_SET, once, at, tracking);
        if (r <= 0) return r == 0;
        /* In order once, so each element below is read without a sync. */
        if (!east_set_sync(value)) return false;
        EastType *elem_type = type->data.element;
        size_t len = value->data.set.len;
        if (len > 0 && !je_descend(e)) return false;
        JFrame elem;
        if (tracking) elem = (JFrame){at, NULL, 0, at->depth + 1, NULL};
        strbuf_append_char(sb, '[');
        for (size_t i = 0; i < len; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            if (tracking) {
                elem.index = i;
                elem.node = NULL;
            }
            if (!je_write(e, east_set_at(value, i), elem_type, true, &elem, tracking)) return false;
        }
        strbuf_append_char(sb, ']');
        if (len > 0) e->depth--;
        break;
    }

    case EAST_TYPE_DICT: {
        int r = je_container(e, &value, EAST_VAL_DICT, once, at, tracking);
        if (r <= 0) return r == 0;
        if (!east_dict_sync(value)) return false;
        EastType *key_type = type->data.dict.key;
        EastType *val_type = type->data.dict.value;
        size_t len = value->data.dict.len;
        if (len > 0 && !je_descend(e)) return false;
        JFrame entry, key, val;
        if (tracking) {
            entry = (JFrame){at, NULL, 0, at->depth + 1, NULL};
            key = (JFrame){&entry, "key", 0, at->depth + 2, NULL};
            val = (JFrame){&entry, "value", 0, at->depth + 2, NULL};
        }
        strbuf_append_char(sb, '[');
        for (size_t i = 0; i < len; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            if (tracking) {
                entry.index = i;
                entry.node = key.node = val.node = NULL;
            }
            strbuf_append_str(sb, "{\"key\":");
            if (!je_write(e, east_dict_key_at(value, i), key_type, true, &key, tracking))
                return false;
            strbuf_append_str(sb, ",\"value\":");
            if (!je_write(e, east_dict_val_at(value, i), val_type, true, &val, tracking))
                return false;
            strbuf_append_char(sb, '}');
        }
        strbuf_append_char(sb, ']');
        if (len > 0) e->depth--;
        break;
    }

    case EAST_TYPE_STRUCT: {
        size_t nf = type->data.struct_.num_fields;
        /* Struct values always have fields in type schema order */
        if (value->kind != EAST_VAL_STRUCT || value->data.struct_.num_fields != nf) return false;
        bool fields_once = once && value->ref_count == 1;
        if (nf > 0 && !je_descend(e)) return false;
        JFrame field;
        if (tracking) field = (JFrame){at, NULL, 0, at->depth + 1, NULL};
        strbuf_append_char(sb, '{');
        for (size_t i = 0; i < nf; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            const char *fname = type->data.struct_.fields[i].name;
            strbuf_append_json_string(sb, fname, strlen(fname));
            strbuf_append_char(sb, ':');
            if (tracking) {
                field.name = fname;
                field.node = NULL;
            }
            if (!je_write(e, value->data.struct_.field_values[i], type->data.struct_.fields[i].type,
                          fields_once, &field, tracking))
                return false;
        }
        strbuf_append_char(sb, '}');
        if (nf > 0) e->depth--;
        break;
    }

    case EAST_TYPE_VARIANT: {
        if (value->kind != EAST_VAL_VARIANT) return false;
        bool value_once = once && value->ref_count == 1;
        EastType *flat = json_flat_option_payload(type);
        if (flat) {
            /* An Option whose payload never encodes as null: none is null and
             * some is the payload itself, at the Option's own position. */
            if (strcmp(east_variant_case_name(value), "none") == 0) {
                strbuf_append_str(sb, "null");
                break;
            }
            return je_write(e, value->data.variant.value, flat, value_once, at, tracking);
        }
        /* The case by its name in this type: the value's own index counts the
         * cases of the type it was made as, which may be a narrower one. The
         * index stands when this type's case there is the value's own tag —
         * a typed variant's tag is its type's copy of the name — and is
         * looked up by name otherwise. */
        size_t ci = value->data.variant.case_idx;
        if (ci >= type->data.variant.num_cases ||
            type->data.variant.cases[ci].name != value->data.variant.case_tag)
            ci = east_variant_type_case_idx(type, east_variant_case_name(value));
        if (ci == SIZE_MAX) return false;
        const char *case_name = type->data.variant.cases[ci].name;
        strbuf_append_str(sb, "{\"type\":");
        strbuf_append_json_string(sb, case_name, strlen(case_name));
        strbuf_append_str(sb, ",\"value\":");
        if (!je_descend(e)) return false;
        JFrame payload;
        if (tracking) payload = (JFrame){at, case_name, 0, at->depth + 1, NULL};
        if (!je_write(e, value->data.variant.value, type->data.variant.cases[ci].type, value_once,
                      &payload, tracking))
            return false;
        e->depth--;
        strbuf_append_char(sb, '}');
        break;
    }

    case EAST_TYPE_REF: {
        int r = je_container(e, &value, EAST_VAL_REF, once, at, tracking);
        if (r <= 0) return r == 0;
        /* Encode as single-element JSON array [value] — one step down, "0",
         * as TypeScript writes it. */
        if (!je_descend(e)) return false;
        JFrame held;
        if (tracking) held = (JFrame){at, "0", 0, at->depth + 1, NULL};
        strbuf_append_char(sb, '[');
        if (!je_write(e, value->data.ref.value, type->data.element, true, &held, tracking))
            return false;
        strbuf_append_char(sb, ']');
        e->depth--;
        break;
    }

    case EAST_TYPE_VECTOR: {
        /* Read as the buffer the vector holds, which must be the type's. */
        EastTypeKind kind = type->data.element ? type->data.element->kind : EAST_TYPE_NEVER;
        if (value->kind != EAST_VAL_VECTOR || !json_tensor_elem_size(type->data.element) ||
            json_buffer_kind(value->data.vector.elem_type) != kind)
            return false;
        strbuf_append_char(sb, '[');
        for (size_t i = 0; i < value->data.vector.len; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            json_write_element(sb, value->data.vector.data, i, kind);
        }
        strbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_MATRIX: {
        EastTypeKind kind = type->data.element ? type->data.element->kind : EAST_TYPE_NEVER;
        if (value->kind != EAST_VAL_MATRIX || !json_tensor_elem_size(type->data.element) ||
            json_buffer_kind(value->data.matrix.elem_type) != kind)
            return false;
        size_t rows = value->data.matrix.rows;
        size_t cols = value->data.matrix.cols;
        strbuf_append_char(sb, '[');
        for (size_t r = 0; r < rows; r++) {
            if (r > 0) strbuf_append_char(sb, ',');
            strbuf_append_char(sb, '[');
            for (size_t c = 0; c < cols; c++) {
                if (c > 0) strbuf_append_char(sb, ',');
                json_write_element(sb, value->data.matrix.data, r * cols + c, kind);
            }
            strbuf_append_char(sb, ']');
        }
        strbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_RECURSIVE: {
        /* Unwrap: encode via the inner node type, a level down as the
         * decoders count a wrapper */
        if (!type->data.recursive.node) {
            strbuf_append_str(sb, "null");
            break;
        }
        if (!je_descend(e)) return false;
        bool ok = je_write(e, value, type->data.recursive.node, once, at, tracking);
        e->depth--;
        return ok;
    }
    }
    return true;
}

static bool je_fast(JsonEncoder *e, EastValue *value, EastType *type)
{
    return je_body(e, value, type, true, NULL, false);
}

static bool je_track(JsonEncoder *e, EastValue *value, EastType *type, bool once, JFrame *at)
{
    return je_body(e, value, type, once, at, true);
}

char *east_json_encode(EastValue *value, EastType *type)
{
    JsonEncoder e;
    memset(&e, 0, sizeof e);
    e.sb = strbuf_new(256);
    jpath_init(&e.places, false);
    bool ok = je_write(&e, value, type, true, NULL, false);
    if (!ok && e.shared && !e.sb.failed) {
        /* Something in it is held more than once: written again, whole, by
         * the walk that remembers where each such container is written. */
        e.sb.len = 0;
        e.sb.data[0] = '\0';
        e.depth = 0;
        JFrame root = {NULL, NULL, 0, 0, &e.places.root};
        ok = je_write(&e, value, type, true, &root, true);
    }
    jpath_free(&e.places);
    free(e.seen);
    free(e.chain);
    free(e.frames);
    if (!ok) {
        free(e.sb.data);
        return NULL;
    }
    return strbuf_finish(&e.sb);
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
    /* Each count is set once its stack is held, and the stack count once both
     * tables are, so a map released part-built frees exactly what it holds. */
    sm->stacks = east_calloc_array(ns, sizeof(EastLocation *));
    sm->stack_counts = east_calloc_array(ns, sizeof(size_t));
    if (!sm->stacks || !sm->stack_counts) goto fail;
    sm->num_stacks = ns;

    for (size_t i = 0; i < ns; i++) {
        EastValue *stack = stacks_val->data.array.items[i];
        if (!stack || stack->kind != EAST_VAL_ARRAY) continue;
        size_t nf = stack->data.array.len;
        if (nf == 0) continue;
        sm->stacks[i] = east_calloc_array(nf, sizeof(EastLocation));
        if (!sm->stacks[i]) goto fail;
        sm->stack_counts[i] = nf;
        for (size_t j = 0; j < nf; j++) {
            EastValue *frame = stack->data.array.items[j];
            if (!frame || frame->kind != EAST_VAL_STRUCT) continue;
            /* Field order matches type creation: filename=0, line=1, column=2 */
            EastValue *fn_v = east_struct_get_field_idx(frame, 0);
            EastValue *ln_v = east_struct_get_field_idx(frame, 1);
            EastValue *col_v = east_struct_get_field_idx(frame, 2);
            if (fn_v && fn_v->kind == EAST_VAL_STRING) {
                sm->stacks[i][j].filename = strdup(fn_v->data.string.data);
                if (!sm->stacks[i][j].filename) goto fail;
            }
            if (ln_v && ln_v->kind == EAST_VAL_INTEGER) sm->stacks[i][j].line = ln_v->data.integer;
            if (col_v && col_v->kind == EAST_VAL_INTEGER)
                sm->stacks[i][j].column = col_v->data.integer;
        }
    }
    return sm;

fail:
    east_source_map_release(sm);
    return NULL;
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
    if (!wrapper_type) return NULL; /* its parts could not be had */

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
 * It shares JSON's grammar of numbers and escapes with the whole-document
 * decoder above, and is stricter than it: every scalar form is CHECKED rather
 * than coerced, every string is validated as UTF-8, and a value that is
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
    void *grown = r->path;
    if (!east_grow(&grown, &r->path_cap, r->path_len < 16 ? 16 : r->path_len + 1,
                   sizeof(JrSegment)))
        return;
    r->path = grown;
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

/* A value quoted for a message, as JSON.stringify spells it, clipped to
 * JR_QUOTE_MAX code points with an ellipsis. */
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
    if (b == '-' || json_is_digit((char)b)) return strdup("a number");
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
        if (esc == 'u') {
            unsigned int cp;
            if (p->len - p->pos < 4) {
                jr_fail(r, error_out, "unexpected end of document");
                return false;
            }
            if (!json_unicode_escape(p->input, p->len, &p->pos, &cp)) {
                jr_fail(r, error_out, "invalid \\u escape \"\\u%.4s\"", p->input + p->pos);
                return false;
            }
            if (sb) strbuf_append_utf8(sb, cp);
        } else if (json_escaped(esc)) {
            if (sb) strbuf_append_char(sb, json_escaped(esc));
        } else {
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

/* The number at the cursor, a '-' or a digit, held to JSON's grammar; its
 * value in *value_out when that is not NULL. */
static bool jr_scan_number(EastJsonReader *r, double *value_out, char **error_out)
{
    JsonParser *p = &r->p;
    size_t start = p->pos;
    const char *why = json_number_fault(p->input, p->len, &p->pos);
    if (!why && value_out && !json_number_value(p->input + start, p->pos - start, value_out))
        why = "out of memory";
    if (why) jr_fail(r, error_out, "%s", why);
    return !why;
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
        } else if (b == '-' || json_is_digit(b)) {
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
    if (c->is_set && east_set_has(c->out, elem)) {
        east_value_release(elem);
        jr_fail(r, error_out, "duplicate element in Set");
        jr_path_pop(r);
        return false;
    }
    /* No duplicate gets here, so an add that leaves the length as it was
     * could not be had. */
    bool added = jd_add(c->out, elem);
    east_value_release(elem);
    if (!added) jr_fail(r, error_out, "out of memory");
    jr_path_pop(r);
    return added;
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
                if (jp_name_is(fname, fname_len, names[i])) {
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
        if (jp_name_is(fname, fname_len, "type")) {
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
                if (jp_name_is(tag, tag_len, type->data.variant.cases[i].name)) {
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
        } else if (jp_name_is(fname, fname_len, "value")) {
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
                if (jp_name_is(tag, tag_len, type->data.variant.cases[i].name)) {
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
        if (jp_name_is(fname, fname_len, "key")) {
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
        } else if (jp_name_is(fname, fname_len, "value")) {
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
    if (!jd_put(d->dict, key, val)) {
        jr_fail(r, error_out, "out of memory");
        goto entry_fail;
    }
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
    if (!east_grow(&t->data, &t->cap, t->len < 16 ? 16 : t->len + 1, t->elem_size)) {
        east_value_release(elem);
        jr_fail(r, error_out, "out of memory");
        return false;
    }
    json_tensor_store(t->data, t->len, t->elem->kind, elem);
    t->len++;
    east_value_release(elem);
    return true;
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
                jr_fail(r, error_out, "%s is not one of the non-finite float spellings",
                        jr_text(q));
                free(q);
                free(s);
                break;
            }
            free(s);
            result = east_float(v);
        } else if (c == '-' || json_is_digit(c)) {
            double value;
            if (jr_scan_number(r, &value, error_out)) result = east_float(value);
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
            jr_fail(r, error_out, "%s is not East JSON's 0x-prefixed lowercase hex form",
                    jr_text(q));
            free(q);
            free(s);
            break;
        }
        size_t blob_len = (slen - 2) / 2;
        uint8_t *bytes = malloc(blob_len ? blob_len : 1);
        if (bytes) {
            /* jr_blob_form has held every digit to lowercase hex. */
            for (size_t i = 0; i < blob_len; i++)
                bytes[i] =
                    (uint8_t)(east_hex_digit(s[2 + i * 2]) << 4 | east_hex_digit(s[3 + i * 2]));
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
        size_t esize = json_tensor_elem_size(type->data.element);
        if (esize == 0) {
            jr_fail(r, error_out, JSON_TENSOR_ELEMENT_MSG);
            break;
        }
        JrTensor t = {.elem = type->data.element, .elem_size = esize};
        if (jr_each_element(r, jr_tensor_element, &t, error_out)) {
            /* Copied as the vector holds it: its own length, which is t.len. */
            result = east_vector_new(type->data.element, t.len);
            if (result && result->data.vector.len > 0)
                memcpy(result->data.vector.data, t.data, result->data.vector.len * esize);
        }
        free(t.data);
        break;
    }

    case EAST_TYPE_MATRIX: {
        size_t esize = json_tensor_elem_size(type->data.element);
        if (esize == 0) {
            jr_fail(r, error_out, JSON_TENSOR_ELEMENT_MSG);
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
                /* Copied as the matrix holds it: rows times columns, which
                 * is every element gathered once no row is ragged. */
                result = east_matrix_new(type->data.element, m.rows, m.cols);
                size_t count = result ? result->data.matrix.rows * result->data.matrix.cols : 0;
                if (count > 0) memcpy(result->data.matrix.data, m.flat.data, count * esize);
            }
        }
        free(m.flat.data);
        break;
    }

    case EAST_TYPE_RECURSIVE:
        /* The wrapper is transparent, as it is for the whole-document decode:
         * the value is read as the type its chain of wrappers stands for, at
         * the wrapper's own depth. A chain that is not closed, or that comes
         * back round to a wrapper on it, stands for no type (NULL), and is
         * refused rather than followed for ever. */
        r->p.depth--;
        return jr_read_value(r, east_type_unwrap_recursive(type), error_out);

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
        bool hit = jp_name_is(name, nlen, key);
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
        if (!json_is_digit(segment[i])) well_formed = false;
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
        jr_fail(r, error_out, "a JSON Pointer must be empty or start with \"/\", got %s",
                jr_text(q));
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
            jr_fail(r, error_out, "cannot descend into %s looking for %s", jr_text(got),
                    jr_text(q));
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
        if (!key) {
            east_value_release(value);
            return jr_fail(r, error_out, "out of memory");
        }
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
