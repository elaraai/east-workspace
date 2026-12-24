/*
 * String builtin functions.
 *
 * All string operations use Unicode codepoint semantics to match JavaScript:
 * - StringLength returns codepoint count, not byte count
 * - StringIndexOf returns codepoint index, not byte offset
 * - StringSubstring takes codepoint indices
 * - StringSplit with empty delimiter splits into codepoints
 */
#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/values.h"
#include "east/serialization.h"
#include "../js_space.h"
#include "../utf8.h"
#include "case_map.h"
#include "errors.h"
#include "type_params.h"
#include <stdlib.h>
#include <string.h>

/* Length-aware forward substring search. East strings carry their length and
 * may legitimately contain NUL bytes, so strstr — which stops scanning at the
 * first NUL — must never see a subject (#480). An empty needle matches at the
 * start, like strstr. (memmem is not in C11/MSVC, hence hand-rolled.) */
static const char *mem_find(const char *hay, size_t hay_len, const char *needle, size_t needle_len)
{
    if (needle_len == 0) return hay;
    if (needle_len > hay_len) return NULL;
    const char *p = hay;
    const char *last = hay + (hay_len - needle_len);
    while (p <= last) {
        p = memchr(p, needle[0], (size_t)(last - p) + 1);
        if (!p) return NULL;
        if (memcmp(p, needle, needle_len) == 0) return p;
        p++;
    }
    return NULL;
}

/* JavaScript's error for a string longer than it can hold, which the
 * reference's repeat, replaceAll and join raise. */
static const char INVALID_STRING_LENGTH[] = "Invalid string length";

/* A String of `len` bytes, terminated, its contents the caller's to write;
 * NULL, with the error posted, when no string that long can be had. */
static EastValue *string_uninit(size_t len)
{
    size_t with_nul;
    if (!east_size_add(len, 1, &with_nul)) {
        east_builtin_error(INVALID_STRING_LENGTH);
        return NULL;
    }
    EastValue *v = east_string_len(NULL, len);
    if (!v) east_builtin_error("out of memory");
    return v;
}

/* ------------------------------------------------------------------ */
/*  Basic string operations                                            */
/* ------------------------------------------------------------------ */

static EastValue *string_concat(EastValue **args, size_t n)
{
    (void)n;
    const char *a = args[0]->data.string.data;
    size_t alen = args[0]->data.string.len;
    const char *b = args[1]->data.string.data;
    size_t blen = args[1]->data.string.len;
    /* Both are held, so their lengths sum below their bytes; a result that
     * cannot be had fails rather than reading as the empty string. */
    EastValue *result = string_uninit(alen + blen);
    if (!result) return NULL;
    memcpy(result->data.string.data, a, alen);
    memcpy(result->data.string.data + alen, b, blen);
    return result;
}

static EastValue *string_repeat(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t slen = args[0]->data.string.len;
    int64_t count = args[1]->data.integer;
    if (count <= 0 || slen == 0) return east_string("");
    /* A length no size can say fails as JavaScript's repeat fails. */
    size_t total;
    if ((uint64_t)count > SIZE_MAX || !east_size_mul(slen, (size_t)count, &total)) {
        east_builtin_error(INVALID_STRING_LENGTH);
        return NULL;
    }
    EastValue *result = string_uninit(total);
    if (!result) return NULL;
    char *dst = result->data.string.data;
    for (int64_t i = 0; i < count; i++) {
        memcpy(dst, s, slen);
        dst += slen;
    }
    return result;
}

/* StringLength — returns Unicode codepoint count (like JS for...of) */
static EastValue *string_length(EastValue **args, size_t n)
{
    (void)n;
    size_t cp_count = utf8_codepoint_count(args[0]->data.string.data, args[0]->data.string.len);
    return east_integer((int64_t)cp_count);
}

/* StringSubstring — takes codepoint indices (like JS) */
static EastValue *string_substring(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t byte_len = args[0]->data.string.len;
    int64_t from = args[1]->data.integer;
    int64_t to = args[2]->data.integer;

    /* Forgiving semantics like JS */
    if (from < 0) from = 0;
    if (to < 0) to = 0;
    if (from > to) to = from;

    size_t total_cp = utf8_codepoint_count(s, byte_len);
    if ((size_t)from >= total_cp) return east_string("");
    if ((size_t)to > total_cp) to = (int64_t)total_cp;

    size_t byte_from = utf8_cp_to_byte(s, byte_len, (size_t)from);
    size_t byte_to = utf8_cp_to_byte(s, byte_len, (size_t)to);
    return east_string_len(s + byte_from, byte_to - byte_from);
}

/* StringIndexOf — returns codepoint index (like JS) */
static EastValue *string_index_of(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t slen = args[0]->data.string.len;
    const char *sub = args[1]->data.string.data;
    size_t sublen = args[1]->data.string.len;
    const char *found = mem_find(s, slen, sub, sublen);
    if (!found) return east_integer(-1);
    /* Convert byte offset to codepoint index */
    size_t byte_offset = (size_t)(found - s);
    size_t cp_index = utf8_byte_to_cp(s, slen, byte_offset);
    return east_integer((int64_t)cp_index);
}

/* StringSplit — splits into codepoints when delimiter is empty */
static EastValue *string_split(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t slen = args[0]->data.string.len;
    const char *delim = args[1]->data.string.data;
    size_t dlen = args[1]->data.string.len;

    EastValue *arr = east_array_new(&east_string_type);

    if (dlen == 0) {
        /* Split into individual codepoints (like JS [...str]) */
        if (slen == 0) {
            EastValue *empty = east_string("");
            east_array_push(arr, empty);
            east_value_release(empty);
        } else {
            const unsigned char *p = (const unsigned char *)s;
            const unsigned char *end = p + slen;
            while (p < end) {
                size_t cl = utf8_char_len_in(p, end);
                EastValue *ch = east_string_len((const char *)p, cl);
                east_array_push(arr, ch);
                east_value_release(ch);
                p += cl;
            }
        }
    } else {
        const char *pos = s;
        const char *end = s + slen;
        while (pos <= end) {
            const char *found = mem_find(pos, (size_t)(end - pos), delim, dlen);
            if (!found) {
                EastValue *part = east_string_len(pos, (size_t)(end - pos));
                east_array_push(arr, part);
                east_value_release(part);
                break;
            }
            EastValue *part = east_string_len(pos, (size_t)(found - pos));
            east_array_push(arr, part);
            east_value_release(part);
            pos = found + dlen;
        }
    }
    return arr;
}

/* The byte length of the whitespace code point ending at s[end], or 0. */
static size_t js_space_before(const char *s, size_t start, size_t end)
{
    const unsigned char *u = (const unsigned char *)s;
    size_t i = end - 1;
    while (i > start && (u[i] & 0xC0) == 0x80)
        i--;
    return js_space_len(s + i, end - i) == end - i ? end - i : 0;
}

static EastValue *string_trim(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t len = args[0]->data.string.len;
    size_t start = 0, cl;
    while ((cl = js_space_len(s + start, len - start)) > 0)
        start += cl;
    size_t end = len;
    while (end > start && (cl = js_space_before(s, start, end)) > 0)
        end -= cl;
    return east_string_len(s + start, end - start);
}

static EastValue *string_trim_start(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t len = args[0]->data.string.len;
    size_t start = 0, cl;
    while ((cl = js_space_len(s + start, len - start)) > 0)
        start += cl;
    return east_string_len(s + start, len - start);
}

static EastValue *string_trim_end(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t len = args[0]->data.string.len;
    size_t cl;
    while (len > 0 && (cl = js_space_before(s, 0, len)) > 0)
        len -= cl;
    return east_string_len(s, len);
}

static EastValue *string_lower_case(EastValue **args, size_t n)
{
    (void)n;
    return east_string_map_case(args[0], true);
}

static EastValue *string_upper_case(EastValue **args, size_t n)
{
    (void)n;
    return east_string_map_case(args[0], false);
}

/* StringReplace — replaces all occurrences (like JS replaceAll with string) */
static EastValue *string_replace(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t slen = args[0]->data.string.len;
    const char *old_str = args[1]->data.string.data;
    size_t old_len = args[1]->data.string.len;
    const char *new_str = args[2]->data.string.data;
    size_t new_len = args[2]->data.string.len;

    if (old_len == 0) {
        /* JS replaceAll("", x) inserts x before each char and at the end:
         * the code points counted and copied alike, a sequence cut short by
         * the end one byte (utf8_char_len_in), so nothing is read past the
         * subject or written past the result. */
        size_t cp_count = utf8_codepoint_count(s, slen);
        size_t inserted, result_len;
        if (!east_size_mul(new_len, cp_count + 1, &inserted) ||
            !east_size_add(slen, inserted, &result_len)) {
            east_builtin_error(INVALID_STRING_LENGTH);
            return NULL;
        }
        EastValue *result = string_uninit(result_len);
        if (!result) return NULL;
        char *dst = result->data.string.data;
        const unsigned char *p = (const unsigned char *)s;
        const unsigned char *end = p + slen;
        /* Insert replacement before each codepoint */
        while (p < end) {
            memcpy(dst, new_str, new_len);
            dst += new_len;
            size_t cl = utf8_char_len_in(p, end);
            memcpy(dst, p, cl);
            dst += cl;
            p += cl;
        }
        /* Insert replacement at end */
        memcpy(dst, new_str, new_len);
        return result;
    }

    /* Count occurrences */
    size_t count = 0;
    const char *p = s;
    while ((p = mem_find(p, slen - (size_t)(p - s), old_str, old_len)) != NULL) {
        count++;
        p += old_len;
    }
    if (count == 0) return east_string_len(s, slen);

    /* Each occurrence is old_len bytes of the subject, so the subject less
     * them cannot wrap; what is put in their place can be any size. */
    size_t inserted, result_len;
    if (!east_size_mul(count, new_len, &inserted) ||
        !east_size_add(slen - count * old_len, inserted, &result_len)) {
        east_builtin_error(INVALID_STRING_LENGTH);
        return NULL;
    }
    EastValue *result = string_uninit(result_len);
    if (!result) return NULL;

    char *dst = result->data.string.data;
    const char *src = s;
    while ((p = mem_find(src, slen - (size_t)(src - s), old_str, old_len)) != NULL) {
        size_t prefix = (size_t)(p - src);
        memcpy(dst, src, prefix);
        dst += prefix;
        memcpy(dst, new_str, new_len);
        dst += new_len;
        src = p + old_len;
    }
    size_t remaining = slen - (size_t)(src - s);
    memcpy(dst, src, remaining);
    return result;
}

static EastValue *string_starts_with(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t slen = args[0]->data.string.len;
    const char *prefix = args[1]->data.string.data;
    size_t plen = args[1]->data.string.len;
    if (plen > slen) return east_boolean(false);
    return east_boolean(memcmp(s, prefix, plen) == 0);
}

static EastValue *string_ends_with(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t slen = args[0]->data.string.len;
    const char *suffix = args[1]->data.string.data;
    size_t sflen = args[1]->data.string.len;
    if (sflen > slen) return east_boolean(false);
    return east_boolean(memcmp(s + slen - sflen, suffix, sflen) == 0);
}

static EastValue *string_contains(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t slen = args[0]->data.string.len;
    const char *sub = args[1]->data.string.data;
    size_t sublen = args[1]->data.string.len;
    return east_boolean(mem_find(s, slen, sub, sublen) != NULL);
}

/* ------------------------------------------------------------------ */
/*  Print / Parse / JSON / Error builtins                              */
/* ------------------------------------------------------------------ */

/* Print: value -> East text format string (type-parameterized). The text is
 * taken at its length: a string's NUL is written as itself. */
static _Thread_local EastType *s_print_east_type = NULL;
static EastValue *string_print_east_impl(EastValue **args, size_t n)
{
    (void)n;
    size_t len = 0;
    free(east_builtin_get_error()); /* a reason given is this print's own */
    char *text = east_print_value_len(args[0], s_print_east_type, &len);
    if (!text) {
        east_builtin_error_why("Failed to print value");
        return NULL;
    }
    EastValue *result = east_string_len(text, len);
    free(text);
    if (!result) east_builtin_error("out of memory");
    return result;
}

/* Parse: East text format string -> value (type-parameterized), read at the
 * string's length, NUL and all */
static _Thread_local EastType *s_parse_east_type = NULL;
static EastValue *string_parse_east_impl(EastValue **args, size_t n)
{
    (void)n;
    char *error_msg = NULL;
    EastValue *result = east_parse_value_len(args[0]->data.string.data, args[0]->data.string.len,
                                             s_parse_east_type, &error_msg);
    if (!result) {
        char *msg = error_msg ? east_strfmt("Failed to parse: %s", error_msg) : NULL;
        east_builtin_error(msg ? msg : "Failed to parse value");
        east_free(msg);
        free(error_msg);
        return NULL;
    }
    return result;
}

/* StringPrintJSON: value -> JSON string */
static _Thread_local EastType *s_print_json_type = NULL;
static EastValue *string_print_json_impl(EastValue **args, size_t n)
{
    (void)n;
    /* The encoder gives nothing for a value it cannot write: one whose kind
     * is not its type's, one nested past the shared depth bound (posted),
     * memory it could not have. */
    free(east_builtin_get_error());
    char *json = east_json_encode(args[0], s_print_json_type);
    if (!json) {
        east_builtin_error_why("Failed to print JSON");
        return NULL;
    }
    EastValue *result = east_string(json);
    free(json);
    if (!result) east_builtin_error("out of memory");
    return result;
}

/* StringParseJSON: JSON string -> value, read at the string's length */
static _Thread_local EastType *s_parse_json_type = NULL;
static EastValue *string_parse_json_impl(EastValue **args, size_t n)
{
    (void)n;
    char *error_msg = NULL;
    EastValue *result = east_json_decode_len(args[0]->data.string.data, args[0]->data.string.len,
                                             s_parse_json_type, &error_msg);
    if (!result) {
        east_builtin_error(error_msg ? error_msg : "Failed to parse JSON");
        free(error_msg);
        return NULL;
    }
    return result;
}

/* StringPrintError (message, stack) -> "Error: <message>". Not in TypeScript's
 * table, so no compile checks what it is handed: it checks its two arguments
 * itself. The message is taken at its length, a NUL in it and all, and a
 * text that cannot be had fails the builtin rather than reading as another. */
static EastValue *string_print_error(EastValue **args, size_t n)
{
    if (!east_builtin_arg_count("StringPrintError", n, 2)) return NULL;
    static const char prefix[] = "Error: ";
    size_t prefix_len = sizeof prefix - 1;
    size_t msg_len = args[0]->data.string.len;
    size_t total;
    if (!east_size_add(prefix_len, msg_len, &total)) {
        east_builtin_error(INVALID_STRING_LENGTH);
        return NULL;
    }
    EastValue *result = string_uninit(total);
    if (!result) return NULL;
    memcpy(result->data.string.data, prefix, prefix_len);
    memcpy(result->data.string.data + prefix_len, args[0]->data.string.data, msg_len);
    return result;
}

/* ------------------------------------------------------------------ */
/*  Factory functions                                                  */
/* ------------------------------------------------------------------ */

static BuiltinImpl string_concat_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_concat;
}
static BuiltinImpl string_repeat_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_repeat;
}
static BuiltinImpl string_length_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_length;
}
static BuiltinImpl string_substring_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_substring;
}
static BuiltinImpl string_index_of_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_index_of;
}
static BuiltinImpl string_split_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_split;
}
static BuiltinImpl string_trim_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_trim;
}
static BuiltinImpl string_trim_start_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_trim_start;
}
static BuiltinImpl string_trim_end_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_trim_end;
}
static BuiltinImpl string_lower_case_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_lower_case;
}
static BuiltinImpl string_upper_case_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_upper_case;
}
static BuiltinImpl string_replace_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_replace;
}
static BuiltinImpl string_starts_with_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_starts_with;
}
static BuiltinImpl string_ends_with_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_ends_with;
}
static BuiltinImpl string_contains_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_contains;
}
static BuiltinImpl print_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    if (!tp[0]) return NULL;
    s_print_east_type = tp[0];
    return string_print_east_impl;
}
static BuiltinImpl parse_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    if (!tp[0]) return NULL;
    s_parse_east_type = tp[0];
    return string_parse_east_impl;
}
static BuiltinImpl string_print_json_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    if (!tp[0]) return NULL;
    s_print_json_type = tp[0];
    return string_print_json_impl;
}
static BuiltinImpl string_parse_json_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    if (!tp[0]) return NULL;
    s_parse_json_type = tp[0];
    return string_parse_json_impl;
}
static BuiltinImpl string_print_error_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return string_print_error;
}

/* ------------------------------------------------------------------ */
/*  Registration                                                       */
/* ------------------------------------------------------------------ */

void east_register_string_builtins(BuiltinRegistry *reg)
{
    east_register_regex_builtins(reg);
    builtin_registry_register(reg, "StringConcat", string_concat_factory);
    builtin_registry_register(reg, "StringRepeat", string_repeat_factory);
    builtin_registry_register(reg, "StringLength", string_length_factory);
    builtin_registry_register(reg, "StringSubstring", string_substring_factory);
    builtin_registry_register(reg, "StringIndexOf", string_index_of_factory);
    builtin_registry_register(reg, "StringSplit", string_split_factory);
    builtin_registry_register(reg, "StringTrim", string_trim_factory);
    builtin_registry_register(reg, "StringTrimStart", string_trim_start_factory);
    builtin_registry_register(reg, "StringTrimEnd", string_trim_end_factory);
    builtin_registry_register(reg, "StringLowerCase", string_lower_case_factory);
    builtin_registry_register(reg, "StringUpperCase", string_upper_case_factory);
    builtin_registry_register(reg, "StringReplace", string_replace_factory);
    builtin_registry_register(reg, "StringStartsWith", string_starts_with_factory);
    builtin_registry_register(reg, "StringEndsWith", string_ends_with_factory);
    builtin_registry_register(reg, "StringContains", string_contains_factory);
    builtin_registry_register(reg, "Print", print_factory);
    builtin_registry_register(reg, "Parse", parse_factory);
    builtin_registry_register(reg, "StringPrintJSON", string_print_json_factory);
    builtin_registry_register(reg, "StringParseJSON", string_parse_json_factory);
    builtin_registry_register(reg, "StringPrintError", string_print_error_factory);
}
