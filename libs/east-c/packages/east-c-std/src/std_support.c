/*
 * What every east-c-std module shares — see std_internal.h.
 */
#include "std_internal.h"

#include <east/arena.h>
#include <east/checked.h>

#include <stdarg.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

void east_std_add(PlatformRegistry *reg, const char *name, PlatformFn fn, bool is_async,
                  EastType *const *inputs, size_t num_inputs, EastType *output)
{
    if (!output) return;
    for (size_t i = 0; i < num_inputs; i++)
        if (!inputs[i]) return;
    platform_registry_add_typed(reg, name, fn, is_async, (EastType **)inputs, num_inputs, output);
}

EastType *east_std_option_type(EastType *t)
{
    const char *names[2] = {"none", "some"};
    EastType *types[2] = {&east_null_type, t};
    return t ? east_variant_type(names, types, 2) : NULL;
}

/* The length of the well-formed UTF-8 sequence at s[0..n) — 1 to 4 — or 0
 * when the bytes there are ill-formed, with *bad then the length of the
 * maximal subpart the WHATWG decoder replaces by one U+FFFD: the lead byte and
 * the continuation bytes that were in range before the one that was not, or
 * the end. */
static size_t utf8_sequence(const uint8_t *s, size_t n, size_t *bad)
{
    uint8_t b = s[0];
    if (b < 0x80) return 1;
    size_t need;
    uint8_t lo = 0x80, hi = 0xBF;
    if (b >= 0xC2 && b <= 0xDF) {
        need = 1;
    } else if (b >= 0xE0 && b <= 0xEF) {
        need = 2;
        if (b == 0xE0)
            lo = 0xA0; /* no overlong three-byte form */
        else if (b == 0xED)
            hi = 0x9F; /* no surrogate */
    } else if (b >= 0xF0 && b <= 0xF4) {
        need = 3;
        if (b == 0xF0)
            lo = 0x90; /* no overlong four-byte form */
        else if (b == 0xF4)
            hi = 0x8F; /* nothing past U+10FFFF */
    } else {
        *bad = 1;
        return 0;
    }
    for (size_t i = 1; i <= need; i++) {
        if (i >= n || s[i] < lo || s[i] > hi) {
            *bad = i;
            return 0;
        }
        lo = 0x80;
        hi = 0xBF;
    }
    return need + 1;
}

/* Where the first ill-formed byte of s[0..n) is, or n when there is none. */
static size_t utf8_valid_prefix(const uint8_t *s, size_t n)
{
    size_t i = 0;
    while (i < n) {
        /* Eight ASCII bytes at a time: the common text. */
        while (n - i >= 8) {
            uint64_t word;
            memcpy(&word, s + i, 8);
            if (word & UINT64_C(0x8080808080808080)) break;
            i += 8;
        }
        if (i >= n) break;
        size_t bad = 0;
        size_t k = utf8_sequence(s + i, n - i, &bad);
        if (k == 0) return i;
        i += k;
    }
    return n;
}

EastValue *east_std_text(const char *bytes, size_t len, bool strip_bom)
{
    const uint8_t *s = (const uint8_t *)bytes;
    if (strip_bom && len >= 3 && s[0] == 0xEF && s[1] == 0xBB && s[2] == 0xBF) {
        s += 3;
        len -= 3;
    }
    size_t valid = utf8_valid_prefix(s, len);
    if (valid == len) return east_string_len((const char *)s, len);

    /* The decoded length: the valid prefix, then each sequence as it is and
     * each maximal ill-formed subpart as the three bytes of U+FFFD. */
    size_t out_len = valid;
    for (size_t i = valid; i < len;) {
        size_t bad = 0;
        size_t k = utf8_sequence(s + i, len - i, &bad);
        if (!east_size_add(out_len, k ? k : 3, &out_len)) return NULL;
        i += k ? k : bad;
    }
    char *out = east_alloc(out_len ? out_len : 1);
    if (!out) return NULL;
    memcpy(out, s, valid);
    size_t at = valid;
    for (size_t i = valid; i < len;) {
        size_t bad = 0;
        size_t k = utf8_sequence(s + i, len - i, &bad);
        if (k) {
            memcpy(out + at, s + i, k);
            at += k;
            i += k;
        } else {
            out[at++] = (char)0xEF;
            out[at++] = (char)0xBF;
            out[at++] = (char)0xBD;
            i += bad;
        }
    }
    EastValue *v = east_string_len(out, at);
    east_free(out);
    return v;
}

EastValue *east_std_latin1(const char *bytes, size_t len)
{
    const uint8_t *s = (const uint8_t *)bytes;
    size_t high = 0;
    for (size_t i = 0; i < len; i++)
        high += s[i] >> 7;
    if (high == 0) return east_string_len(bytes, len);
    size_t out_len;
    if (!east_size_add(len, high, &out_len)) return NULL;
    char *out = east_alloc(out_len);
    if (!out) return NULL;
    size_t at = 0;
    for (size_t i = 0; i < len; i++) {
        if (s[i] < 0x80) {
            out[at++] = (char)s[i];
        } else {
            out[at++] = (char)(0xC0 | (s[i] >> 6));
            out[at++] = (char)(0x80 | (s[i] & 0x3F));
        }
    }
    EastValue *v = east_string_len(out, at);
    east_free(out);
    return v;
}

EvalResult east_std_errorf(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    char *msg = east_vstrfmt(fmt, ap);
    va_end(ap);
    EvalResult r = eval_error(msg ? msg : "out of memory");
    east_free(msg);
    return r;
}

EvalResult east_std_ok(EastValue *v)
{
    return v ? eval_ok(v) : eval_error("out of memory");
}

bool east_std_strings(EastValue *const *args, size_t num_args, size_t n)
{
    if (num_args != n || (n > 0 && !args)) return false;
    for (size_t i = 0; i < n; i++)
        if (!args[i] || args[i]->kind != EAST_VAL_STRING) return false;
    return true;
}
