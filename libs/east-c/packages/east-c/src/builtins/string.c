/*
 * String builtin functions.
 *
 * All string operations use Unicode codepoint semantics to match JavaScript:
 * - StringLength returns codepoint count, not byte count
 * - StringIndexOf returns codepoint index, not byte offset
 * - StringSubstring takes codepoint indices
 * - StringSplit with empty delimiter splits into codepoints
 * - Regex uses PCRE2 for JavaScript-compatible pattern matching
 */
#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/values.h"
#include "east/serialization.h"
#include "type_params.h"
#include <locale.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wctype.h>
#include <pcre2.h>

/* ------------------------------------------------------------------ */
/*  UTF-8 helpers                                                      */
/* ------------------------------------------------------------------ */

/* Return the byte length of a UTF-8 character starting at *p. */
static inline size_t utf8_char_len(const unsigned char *p)
{
    if (*p < 0x80) return 1;
    if ((*p & 0xE0) == 0xC0) return 2;
    if ((*p & 0xF0) == 0xE0) return 3;
    if ((*p & 0xF8) == 0xF0) return 4;
    return 1; /* invalid byte — advance 1 */
}

/* utf8_char_len of the character at p in a string ending at `end` (p <
 * end). A string's bytes can be anything, so a sequence its lead byte says
 * is longer than what is left is cut short by the end: it is one invalid
 * byte, as a byte that starts no sequence is. An ASCII byte is answered
 * before the bound is looked at. */
static inline size_t utf8_char_len_in(const unsigned char *p, const unsigned char *end)
{
    if (*p < 0x80) return 1;
    size_t cl = utf8_char_len(p);
    return cl <= (size_t)(end - p) ? cl : 1;
}

/* Count the number of Unicode codepoints in a UTF-8 string. */
static size_t utf8_codepoint_count(const char *s, size_t byte_len)
{
    size_t count = 0;
    const unsigned char *p = (const unsigned char *)s;
    const unsigned char *end = p + byte_len;
    while (p < end) {
        p += utf8_char_len_in(p, end);
        count++;
    }
    return count;
}

/* Convert a codepoint index to a byte offset, never past byte_len.
 * Returns byte_len if cp_index >= total codepoints. */
static size_t utf8_cp_to_byte(const char *s, size_t byte_len, size_t cp_index)
{
    const unsigned char *p = (const unsigned char *)s;
    const unsigned char *end = p + byte_len;
    size_t cp = 0;
    while (p < end && cp < cp_index) {
        p += utf8_char_len_in(p, end);
        cp++;
    }
    return (size_t)(p - (const unsigned char *)s);
}

/* Convert a byte offset (at most byte_len) to a codepoint index. */
static size_t utf8_byte_to_cp(const char *s, size_t byte_len, size_t byte_offset)
{
    const unsigned char *p = (const unsigned char *)s;
    const unsigned char *end = p + byte_len;
    const unsigned char *target = p + byte_offset;
    size_t cp = 0;
    while (p < target) {
        p += utf8_char_len_in(p, end);
        cp++;
    }
    return cp;
}

/* Decode one UTF-8 codepoint of a string ending at `end` (p < end), returning
 * the codepoint and setting *advance. A sequence cut short by the end is one
 * invalid byte, U+FFFD, as a byte that starts no sequence is. */
static uint32_t utf8_decode_cp(const unsigned char *p, const unsigned char *end, size_t *advance)
{
    if (*p < 0x80) {
        *advance = 1;
        return *p;
    }
    if (utf8_char_len(p) > (size_t)(end - p)) {
        *advance = 1;
        return 0xFFFD;
    }
    if ((*p & 0xE0) == 0xC0) {
        *advance = 2;
        return ((uint32_t)(p[0] & 0x1F) << 6) | (p[1] & 0x3F);
    }
    if ((*p & 0xF0) == 0xE0) {
        *advance = 3;
        return ((uint32_t)(p[0] & 0x0F) << 12) | ((uint32_t)(p[1] & 0x3F) << 6) | (p[2] & 0x3F);
    }
    if ((*p & 0xF8) == 0xF0) {
        *advance = 4;
        return ((uint32_t)(p[0] & 0x07) << 18) | ((uint32_t)(p[1] & 0x3F) << 12) |
               ((uint32_t)(p[2] & 0x3F) << 6) | (p[3] & 0x3F);
    }
    *advance = 1;
    return 0xFFFD;
}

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

/* Whether cp is ECMAScript WhiteSpace or a LineTerminator: the code points JS's
 * trim, trimStart and trimEnd remove, which the TS reference uses. isspace is
 * ASCII-only and locale-dependent, so it would keep U+00A0, U+3000, U+FEFF… */
static int js_whitespace(uint32_t cp)
{
    if (cp <= 0x20) return cp == 0x20 || (cp >= 0x09 && cp <= 0x0D);
    return cp == 0xA0 || cp == 0x1680 || (cp >= 0x2000 && cp <= 0x200A) || cp == 0x2028 ||
           cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF;
}

/* The byte length of the whitespace code point at s[i], or 0 if it is not one. */
static size_t js_space_at(const char *s, size_t i, size_t len)
{
    const unsigned char *p = (const unsigned char *)s + i;
    size_t cl = utf8_char_len(p);
    if (i + cl > len) return 0;
    size_t advance;
    return js_whitespace(utf8_decode_cp(p, (const unsigned char *)s + len, &advance)) ? cl : 0;
}

/* The byte length of the whitespace code point ending at s[end], or 0. */
static size_t js_space_before(const char *s, size_t start, size_t end)
{
    const unsigned char *u = (const unsigned char *)s;
    size_t i = end - 1;
    while (i > start && (u[i] & 0xC0) == 0x80)
        i--;
    if (i + utf8_char_len(u + i) != end) return 0;
    size_t advance;
    return js_whitespace(utf8_decode_cp(u + i, u + end, &advance)) ? end - i : 0;
}

static EastValue *string_trim(EastValue **args, size_t n)
{
    (void)n;
    const char *s = args[0]->data.string.data;
    size_t len = args[0]->data.string.len;
    size_t start = 0, cl;
    while (start < len && (cl = js_space_at(s, start, len)) > 0)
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
    while (start < len && (cl = js_space_at(s, start, len)) > 0)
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

/* Encode one codepoint as UTF-8, return bytes written. */
static size_t utf8_encode_cp(uint32_t cp, char *buf)
{
    if (cp < 0x80) {
        buf[0] = (char)cp;
        return 1;
    }
    if (cp < 0x800) {
        buf[0] = (char)(0xC0 | (cp >> 6));
        buf[1] = (char)(0x80 | (cp & 0x3F));
        return 2;
    }
    if (cp < 0x10000) {
        buf[0] = (char)(0xE0 | (cp >> 12));
        buf[1] = (char)(0x80 | ((cp >> 6) & 0x3F));
        buf[2] = (char)(0x80 | (cp & 0x3F));
        return 3;
    }
    buf[0] = (char)(0xF0 | (cp >> 18));
    buf[1] = (char)(0x80 | ((cp >> 12) & 0x3F));
    buf[2] = (char)(0x80 | ((cp >> 6) & 0x3F));
    buf[3] = (char)(0x80 | (cp & 0x3F));
    return 4;
}

static int locale_init_done = 0;
static void ensure_utf8_locale(void)
{
    if (!locale_init_done) {
        /* Whichever UTF-8 locale spelling the platform accepts makes the
         * towupper/towlower fallback below Unicode-aware. "C.UTF-8" exists on
         * glibc but not macOS/Windows, so try the other spellings too. */
        if (!setlocale(LC_CTYPE, "C.UTF-8") && !setlocale(LC_CTYPE, "en_US.UTF-8") &&
            !setlocale(LC_CTYPE, "UTF-8") && !setlocale(LC_CTYPE, ".UTF-8")) {
            setlocale(LC_CTYPE, "");
        }
        locale_init_done = 1;
    }
}

/* The letters past U+FFFF that have case, as runs of capitals, each run's small
 * letters a fixed offset above it: Unicode 17's, as JavaScript's toLowerCase and
 * toUpperCase map them (the reference). A table rather than towlower/towupper:
 * Windows' wint_t is 16 bits, so a code point past U+FFFF was cut short there
 * (U+1D11E came back as U+D11E), and each libc knows another Unicode. */
static const struct {
    uint32_t first, last, offset;
} east_case_runs[] = {
    {0x10400, 0x10427, 0x28}, /* Deseret */
    {0x104B0, 0x104D3, 0x28}, /* Osage */
    {0x10570, 0x1057A, 0x27}, /* Vithkuqi, in four runs */
    {0x1057C, 0x1058A, 0x27}, /* Vithkuqi */
    {0x1058C, 0x10592, 0x27}, /* Vithkuqi */
    {0x10594, 0x10595, 0x27}, /* Vithkuqi */
    {0x10C80, 0x10CB2, 0x40}, /* Old Hungarian */
    {0x10D50, 0x10D65, 0x20}, /* Garay */
    {0x118A0, 0x118BF, 0x20}, /* Warang Citi */
    {0x16E40, 0x16E5F, 0x20}, /* Medefaidrin */
    {0x16EA0, 0x16EB8, 0x1B}, /* Beria Erfe */
    {0x1E900, 0x1E921, 0x22}, /* Adlam */
};

/* A code point past U+FFFF in the other case: lower-cased when `lower`, else
 * upper-cased; itself when it has no case. */
static uint32_t east_cp_case_astral(uint32_t cp, int lower)
{
    for (size_t i = 0; i < sizeof(east_case_runs) / sizeof(east_case_runs[0]); i++) {
        uint32_t first = east_case_runs[i].first;
        uint32_t last = east_case_runs[i].last;
        uint32_t offset = east_case_runs[i].offset;
        if (lower && cp >= first && cp <= last) return cp + offset;
        if (!lower && cp >= first + offset && cp <= last + offset) return cp - offset;
    }
    return cp;
}

/* ASCII and the Latin-1 Supplement (e.g. é<->É) are mapped locale-independently
 * so the result is identical on every platform — the "C.UTF-8" locale that
 * makes towupper/towlower handle them isn't available on macOS or Windows.
 * Code points past U+FFFF are mapped by the table above; the rest of the Basic
 * Multilingual Plane falls through to towupper/towlower (locale-dependent). */
static uint32_t east_cp_toupper(uint32_t cp)
{
    if (cp < 0x80) return (cp >= 'a' && cp <= 'z') ? cp - 0x20u : cp;
    if (cp >= 0x00E0 && cp <= 0x00FE && cp != 0x00F7) return cp - 0x20u; /* à-þ -> À-Þ */
    if (cp == 0x00FF) return 0x0178;                                     /* ÿ -> Ÿ */
    if (cp > 0xFFFF) return east_cp_case_astral(cp, 0);
    return (uint32_t)towupper((wint_t)cp);
}
static uint32_t east_cp_tolower(uint32_t cp)
{
    if (cp < 0x80) return (cp >= 'A' && cp <= 'Z') ? cp + 0x20u : cp;
    if (cp >= 0x00C0 && cp <= 0x00DE && cp != 0x00D7) return cp + 0x20u; /* À-Þ -> à-þ */
    if (cp == 0x0178) return 0x00FF;                                     /* Ÿ -> ÿ */
    if (cp > 0xFFFF) return east_cp_case_astral(cp, 1);
    return (uint32_t)towlower((wint_t)cp);
}

/* StringLowerCase / StringUpperCase — per-code-point case mapping, into a
 * buffer of four bytes per input byte: the most one code point's bytes map
 * to (an invalid byte becomes U+FFFD's three). */
static EastValue *string_map_case(EastValue **args, uint32_t (*map)(uint32_t))
{
    ensure_utf8_locale();
    const unsigned char *s = (const unsigned char *)args[0]->data.string.data;
    size_t len = args[0]->data.string.len;
    size_t cap;
    if (!east_size_mul(len, 4, &cap) || !east_size_add(cap, 1, &cap)) {
        east_builtin_error(INVALID_STRING_LENGTH);
        return NULL;
    }
    char *buf = east_alloc(cap);
    if (!buf) {
        east_builtin_error("out of memory");
        return NULL;
    }
    size_t out = 0;
    const unsigned char *end = s + len;
    while (s < end) {
        size_t advance;
        uint32_t cp = utf8_decode_cp(s, end, &advance);
        out += utf8_encode_cp(map(cp), buf + out);
        s += advance;
    }
    buf[out] = '\0';
    EastValue *result = east_string_len(buf, out);
    east_free(buf);
    if (!result) east_builtin_error("out of memory");
    return result;
}

static EastValue *string_lower_case(EastValue **args, size_t n)
{
    (void)n;
    return string_map_case(args, east_cp_tolower);
}

static EastValue *string_upper_case(EastValue **args, size_t n)
{
    (void)n;
    return string_map_case(args, east_cp_toupper);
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
/*  PCRE2 regex operations (JavaScript-compatible)                     */
/* ------------------------------------------------------------------ */

/* Convert JS flags string to PCRE2 options */
static uint32_t js_flags_to_pcre2(const char *flags)
{
    uint32_t options = PCRE2_UTF | PCRE2_UCP;
    for (const char *p = flags; *p; p++) {
        switch (*p) {
        case 'i':
            options |= PCRE2_CASELESS;
            break;
        case 'm':
            options |= PCRE2_MULTILINE;
            break;
        case 's':
            options |= PCRE2_DOTALL;
            break;
        case 'g':
            break; /* handled separately */
        default:
            break;
        }
    }
    return options;
}

/* Compile a PCRE2 regex from pattern and flags. The pattern is read at its
 * length, as JavaScript reads it: a NUL in it is a character to match, not
 * its end. Returns NULL on error. */
static pcre2_code *compile_regex(const char *pattern, size_t pattern_len, const char *flags)
{
    int errorcode;
    PCRE2_SIZE erroroffset;
    uint32_t options = js_flags_to_pcre2(flags);

    pcre2_code *re =
        pcre2_compile((PCRE2_SPTR)pattern, pattern_len, options, &errorcode, &erroroffset, NULL);

    if (!re) {
        PCRE2_UCHAR errbuf[256];
        pcre2_get_error_message(errorcode, errbuf, sizeof(errbuf));
        char msg[512];
        snprintf(msg, sizeof(msg), "Invalid regular expression: %s", (char *)errbuf);
        east_builtin_error(msg);
    }
    return re;
}

/* Matches `re` against text from `offset`: true for a match, false for none;
 * false with *failed set, and an error naming PCRE2's reason posted, when it
 * could not answer — a match, depth or heap limit, text that is not UTF-8,
 * no memory — which is never read as no match. */
static bool regex_match(pcre2_code *re, const char *text, size_t text_len, size_t offset,
                        pcre2_match_data *md, bool *failed)
{
    int rc = md ? pcre2_match(re, (PCRE2_SPTR)text, text_len, offset, 0, md, NULL)
                : PCRE2_ERROR_NOMEMORY;
    if (rc >= 0) return true;
    if (rc == PCRE2_ERROR_NOMATCH) return false;
    PCRE2_UCHAR errbuf[256];
    if (pcre2_get_error_message(rc, errbuf, sizeof(errbuf)) < 0) errbuf[0] = 0;
    char msg[512];
    snprintf(msg, sizeof(msg), "Regular expression match failed: %s", (char *)errbuf);
    east_builtin_error(msg);
    *failed = true;
    return false;
}

/* RegexContains — like JS regex.test(text) */
static EastValue *regex_contains(EastValue **args, size_t n)
{
    (void)n;
    const char *text = args[0]->data.string.data;
    size_t text_len = args[0]->data.string.len;
    const char *flags = args[2]->data.string.data;

    pcre2_code *re = compile_regex(args[1]->data.string.data, args[1]->data.string.len, flags);
    if (!re) return NULL;

    pcre2_match_data *md = pcre2_match_data_create_from_pattern(re, NULL);
    bool failed = false;
    bool found = regex_match(re, text, text_len, 0, md, &failed);
    pcre2_match_data_free(md);
    pcre2_code_free(re);

    return failed ? NULL : east_boolean(found);
}

/* RegexIndexOf — returns codepoint index of first match, -1 if none */
static EastValue *regex_index_of(EastValue **args, size_t n)
{
    (void)n;
    const char *text = args[0]->data.string.data;
    size_t text_len = args[0]->data.string.len;
    const char *flags = args[2]->data.string.data;

    pcre2_code *re = compile_regex(args[1]->data.string.data, args[1]->data.string.len, flags);
    if (!re) return NULL;

    pcre2_match_data *md = pcre2_match_data_create_from_pattern(re, NULL);
    bool failed = false;
    int64_t result = -1;
    if (regex_match(re, text, text_len, 0, md, &failed)) {
        PCRE2_SIZE *ovector = pcre2_get_ovector_pointer(md);
        size_t byte_offset = ovector[0];
        /* Convert byte offset to codepoint index */
        result = (int64_t)utf8_byte_to_cp(text, text_len, byte_offset);
    }

    pcre2_match_data_free(md);
    pcre2_code_free(re);
    return failed ? NULL : east_integer(result);
}

/* Dynamic string buffer for regex replace */
typedef struct {
    char *data;
    size_t len;
    size_t cap;
} DynBuf;

static void dynbuf_init(DynBuf *b)
{
    b->data = NULL;
    b->len = 0;
    b->cap = 0;
}

/* Appends n bytes, kept terminated; false, the buffer as it was, when it
 * cannot grow. */
static bool dynbuf_append(DynBuf *b, const char *s, size_t n)
{
    size_t need;
    if (!east_size_add(b->len, n, &need) || !east_size_add(need, 1, &need)) return false;
    void *grown = b->data;
    size_t cap = b->cap;
    if (!east_grow(&grown, &cap, need < 256 ? 256 : need, 1)) return false;
    b->data = grown;
    b->cap = cap;
    memcpy(b->data + b->len, s, n);
    b->len += n;
    b->data[b->len] = '\0';
    return true;
}

/* Process replacement string with $-substitutions (JS semantics).
 * md is the match data, text is the subject string. False when the buffer
 * cannot grow. */
static bool apply_replacement(DynBuf *buf, const char *replacement, size_t rlen, const char *text,
                              pcre2_match_data *md, pcre2_code *re)
{
    PCRE2_SIZE *ovector = pcre2_get_ovector_pointer(md);
    uint32_t capture_count;
    pcre2_pattern_info(re, PCRE2_INFO_CAPTURECOUNT, &capture_count);

    size_t i = 0;
    bool ok = true;
    while (ok && i < rlen) {
        if (replacement[i] == '$' && i + 1 < rlen) {
            char next = replacement[i + 1];
            if (next == '$') {
                /* $$ -> literal $ */
                ok = dynbuf_append(buf, "$", 1);
                i += 2;
            } else if (next >= '1' && next <= '9') {
                /* $N or $NN - numbered capture group */
                i += 1;
                int group = 0;
                while (i < rlen && replacement[i] >= '0' && replacement[i] <= '9') {
                    int new_group = group * 10 + (replacement[i] - '0');
                    /* Only consume if the group number is valid */
                    if ((uint32_t)new_group > capture_count) break;
                    group = new_group;
                    i++;
                }
                if (group > 0 && (uint32_t)group <= capture_count) {
                    PCRE2_SIZE start = ovector[2 * group];
                    PCRE2_SIZE end = ovector[2 * group + 1];
                    if (start != PCRE2_UNSET) {
                        ok = dynbuf_append(buf, text + start, end - start);
                    }
                } else {
                    /* Invalid group reference - output literally */
                    ok = dynbuf_append(buf, "$", 1);
                }
            } else if (next == '<') {
                /* $<name> - named capture group */
                i += 2; /* skip $< */
                const char *name_start = replacement + i;
                while (i < rlen && replacement[i] != '>')
                    i++;
                if (i < rlen) {
                    size_t name_len = (size_t)(replacement + i - name_start);
                    char *name = east_strndup(name_start, name_len);
                    if (!name) return false;
                    int group_num = pcre2_substring_number_from_name(re, (PCRE2_SPTR)name);
                    if (group_num > 0 && (uint32_t)group_num <= capture_count) {
                        PCRE2_SIZE start = ovector[2 * group_num];
                        PCRE2_SIZE end = ovector[2 * group_num + 1];
                        if (start != PCRE2_UNSET) {
                            ok = dynbuf_append(buf, text + start, end - start);
                        }
                    }
                    east_free(name);
                    i++; /* skip > */
                }
            } else {
                /* Unsupported $ sequence - output literally */
                ok = dynbuf_append(buf, "$", 1);
                i++;
            }
        } else {
            ok = dynbuf_append(buf, replacement + i, 1);
            i++;
        }
    }
    return ok;
}

/* RegexReplace — replaces all matches (like JS replaceAll with regex) */
static EastValue *regex_replace(EastValue **args, size_t n)
{
    (void)n;
    const char *text = args[0]->data.string.data;
    size_t text_len = args[0]->data.string.len;
    const char *pattern = args[1]->data.string.data;
    const char *flags = args[2]->data.string.data;
    const char *replacement = args[3]->data.string.data;
    size_t rlen = args[3]->data.string.len;

    /* Validate replacement string (match JS's strict validation) */
    for (size_t i = 0; i < rlen; i++) {
        if (replacement[i] == '$') {
            i++;
            if (i >= rlen) {
                east_builtin_error(
                    "invalid regex replacement string: unescaped $ at end of string");
                return NULL;
            }
            char c = replacement[i];
            if (c == '$') {
                /* OK - escaped dollar */
            } else if (c >= '1' && c <= '9') {
                /* OK - consume additional digits */
                while (i + 1 < rlen && replacement[i + 1] >= '0' && replacement[i + 1] <= '9')
                    i++;
            } else if (c == '<') {
                /* Scan for closing > */
                i++;
                size_t name_start = i;
                while (i < rlen && replacement[i] != '>') {
                    char ch = replacement[i];
                    if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'z') ||
                          (ch >= 'A' && ch <= 'Z') || ch == '_')) {
                        char msg[256];
                        snprintf(msg, sizeof(msg),
                                 "invalid regex replacement string: invalid character \"%c\" in "
                                 "group name in $<...>",
                                 ch);
                        east_builtin_error(msg);
                        return NULL;
                    }
                    i++;
                }
                if (i >= rlen) {
                    east_builtin_error(
                        "invalid regex replacement string: unterminated group name in $<...>");
                    return NULL;
                }
                if (i == name_start) {
                    east_builtin_error("invalid regex replacement string: empty group name in $<>");
                    return NULL;
                }
            } else {
                char msg[256];
                snprintf(msg, sizeof(msg), "invalid regex replacement string: unescaped $ at $%c",
                         c);
                east_builtin_error(msg);
                return NULL;
            }
        }
    }

    pcre2_code *re = compile_regex(pattern, args[1]->data.string.len, flags);
    if (!re) return NULL;

    pcre2_match_data *md = pcre2_match_data_create_from_pattern(re, NULL);
    DynBuf buf;
    dynbuf_init(&buf);
    /* A match that fails (failed) or a buffer that cannot grow (!ok) fails
     * the replace: a result replaced only up to that point is never given. */
    bool failed = false;
    bool ok = true;

    PCRE2_SIZE offset = 0;
    while (ok && offset <= text_len) {
        if (!regex_match(re, text, text_len, offset, md, &failed)) break;

        PCRE2_SIZE *ovector = pcre2_get_ovector_pointer(md);
        PCRE2_SIZE match_start = ovector[0];
        PCRE2_SIZE match_end = ovector[1];

        /* Append text before match */
        if (match_start > offset) {
            ok = dynbuf_append(&buf, text + offset, match_start - offset);
        }

        /* Apply replacement with $-substitutions */
        ok = ok && apply_replacement(&buf, replacement, rlen, text, md, re);

        /* Advance past match; handle zero-length matches */
        if (match_end == match_start) {
            if (match_start < text_len) {
                size_t cl = utf8_char_len_in((const unsigned char *)(text + match_start),
                                             (const unsigned char *)(text + text_len));
                ok = ok && dynbuf_append(&buf, text + match_start, cl);
                offset = match_start + cl;
            } else {
                offset = text_len; /* no remaining text to append */
                break;
            }
        } else {
            offset = match_end;
        }
    }

    /* Append remaining text */
    if (ok && !failed && offset < text_len) {
        ok = dynbuf_append(&buf, text + offset, text_len - offset);
    }

    pcre2_match_data_free(md);
    pcre2_code_free(re);

    EastValue *result = NULL;
    if (!failed && ok) {
        result = buf.data ? east_string_len(buf.data, buf.len) : east_string("");
        if (!result) east_builtin_error("out of memory");
    } else if (!failed) {
        east_builtin_error("out of memory");
    }
    east_free(buf.data);
    return result;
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
    /* A printer that gives nothing fails the print: it is never the empty
     * text. */
    char *text = east_print_value_len(args[0], s_print_east_type, &len);
    if (!text) {
        east_builtin_error("Failed to print value");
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
        if (error_msg) {
            char buf[1024];
            snprintf(buf, sizeof(buf), "Failed to parse: %s", error_msg);
            east_builtin_error(buf);
            free(error_msg);
        } else {
            east_builtin_error("Failed to parse value");
        }
        return NULL;
    }
    return result;
}

/* StringPrintJSON: value -> JSON string */
static _Thread_local EastType *s_print_json_type = NULL;
static EastValue *string_print_json_impl(EastValue **args, size_t n)
{
    (void)n;
    /* The encoder gives nothing for a value it cannot write — one whose kind
     * is not its type's, one nested past the shared depth bound, memory it
     * could not have — and posts no reason: the print fails, never reading
     * as the text "null". */
    char *json = east_json_encode(args[0], s_print_json_type);
    if (!json) {
        east_builtin_error("Failed to print JSON");
        return NULL;
    }
    EastValue *result = east_string(json);
    free(json);
    if (!result) east_builtin_error("out of memory");
    return result;
}

/* StringParseJSON: JSON string -> value */
static _Thread_local EastType *s_parse_json_type = NULL;
static EastValue *string_parse_json_impl(EastValue **args, size_t n)
{
    (void)n;
    const char *json_str = args[0]->data.string.data;
    char *error_msg = NULL;
    EastValue *result = east_json_decode_with_error(json_str, s_parse_json_type, &error_msg);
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
static BuiltinImpl regex_contains_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return regex_contains;
}
static BuiltinImpl regex_index_of_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return regex_index_of;
}
static BuiltinImpl regex_replace_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return regex_replace;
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
    builtin_registry_register(reg, "RegexContains", regex_contains_factory);
    builtin_registry_register(reg, "RegexIndexOf", regex_index_of_factory);
    builtin_registry_register(reg, "RegexReplace", regex_replace_factory);
    builtin_registry_register(reg, "StringStartsWith", string_starts_with_factory);
    builtin_registry_register(reg, "StringEndsWith", string_ends_with_factory);
    builtin_registry_register(reg, "StringContains", string_contains_factory);
    builtin_registry_register(reg, "Print", print_factory);
    builtin_registry_register(reg, "Parse", parse_factory);
    builtin_registry_register(reg, "StringPrintJSON", string_print_json_factory);
    builtin_registry_register(reg, "StringParseJSON", string_parse_json_factory);
    builtin_registry_register(reg, "StringPrintError", string_print_error_factory);
}
