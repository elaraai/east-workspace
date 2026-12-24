/*
 * Case mapping by JavaScript's own answers (case_map.inc), the same on every
 * platform: towupper and towlower know the host's Unicode, map one code point
 * to one, and need the process's locale changed under whoever embeds east-c.
 */
#include "case_map.h"

#include "../text_buf.h"
#include "../utf8.h"
#include "east/builtins.h"

#include <stdint.h>
#include <string.h>

/* Every `step`th code point from `first` to `last` changes by `offset`. Of
 * step 0, `first` alone becomes the code points of SEVERAL[offset]. */
typedef struct {
    uint32_t first, last, step;
    int32_t offset;
} CaseRun;

/* Two or three code points, a 0 after two. */
typedef struct {
    uint32_t to[3];
} CaseSeveral;

typedef struct {
    uint32_t first, last;
} CaseRange;

#include "case_map.inc"

#define COUNT_OF(a) (sizeof(a) / sizeof((a)[0]))

/* The runs of one case, and where the last code point asked about stood among
 * them: a text's letters are mostly of one script, so the next stands there
 * too, or in the same gap. */
typedef struct {
    const CaseRun *runs;
    size_t count;
    size_t at;
} CaseMap;

/* The last run that starts at `cp` or before it, or NULL. */
static const CaseRun *run_before(CaseMap *m, uint32_t cp)
{
    size_t lo = m->at;
    if (m->runs[lo].first > cp || (lo + 1 < m->count && m->runs[lo + 1].first <= cp)) {
        size_t hi = m->count;
        lo = 0;
        while (hi - lo > 1) {
            size_t mid = lo + (hi - lo) / 2;
            if (m->runs[mid].first <= cp)
                lo = mid;
            else
                hi = mid;
        }
        m->at = lo;
    }
    return m->runs[lo].first <= cp ? &m->runs[lo] : NULL;
}

/* Writes `cp` in the map's case to `out`, which has room for three code
 * points; returns the bytes written. */
static size_t map_cp(CaseMap *m, uint32_t cp, char *out)
{
    const CaseRun *run = run_before(m, cp);
    if (!run || cp > run->last) return utf8_encode_cp(cp, out);
    if (run->step > 0) {
        bool changes = (cp - run->first) % run->step == 0;
        return utf8_encode_cp(changes ? (uint32_t)((int64_t)cp + run->offset) : cp, out);
    }
    size_t n = 0;
    const uint32_t *to = SEVERAL[run->offset].to;
    for (size_t i = 0; i < 3 && to[i] != 0; i++)
        n += utf8_encode_cp(to[i], out + n);
    return n;
}

static bool in_ranges(const CaseRange *ranges, size_t count, uint32_t cp)
{
    size_t lo = 0, hi = count;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        if (cp > ranges[mid].last)
            lo = mid + 1;
        else if (cp < ranges[mid].first)
            hi = mid;
        else
            return true;
    }
    return false;
}

/* Whether a letter stands before `at` (`forward` false) or from `at` on, past
 * what a case mapping looks through: marks, apostrophes and the like. */
static bool letter_beside(const unsigned char *s, const unsigned char *end, const unsigned char *at,
                          bool forward)
{
    while (forward ? at < end : at > s) {
        size_t advance = 0;
        if (!forward) {
            at--;
            while (at > s && (*at & 0xC0) == 0x80)
                at--;
        }
        uint32_t cp = utf8_decode_cp(at, end, &advance);
        if (!in_ranges(CASE_IGNORABLE, COUNT_OF(CASE_IGNORABLE), cp))
            return in_ranges(CASED, COUNT_OF(CASED), cp);
        if (forward) at += advance;
    }
    return false;
}

#define CAPITAL_SIGMA 0x03A3u
#define SMALL_SIGMA 0x03C3u
#define FINAL_SIGMA 0x03C2u

/* The small letter of the capital sigma of `size` bytes at `at`: the one that
 * ends a word, when a letter stands before it and none after. */
static uint32_t small_sigma(const unsigned char *s, const unsigned char *end,
                            const unsigned char *at, size_t size)
{
    bool ends = letter_beside(s, end, at, false) && !letter_beside(s, end, at + size, true);
    return ends ? FINAL_SIGMA : SMALL_SIGMA;
}

static inline char ascii_case(char c, bool lower)
{
    char first = lower ? 'A' : 'a';
    return (unsigned char)(c - first) < 26 ? (char)(c ^ 0x20) : c;
}

/* The bytes at the start of the `len` at `s` that are ASCII. */
static size_t ascii_run(const char *s, size_t len)
{
    size_t i = 0;
    for (uint64_t word; i + sizeof word <= len; i += sizeof word) {
        memcpy(&word, s + i, sizeof word);
        if (word & 0x8080808080808080u) break;
    }
    while (i < len && (unsigned char)s[i] < 0x80)
        i++;
    return i;
}

EastValue *east_string_map_case(const EastValue *text, bool lower)
{
    const char *s = text->data.string.data;
    size_t len = text->data.string.len;
    size_t ascii = ascii_run(s, len);
    if (ascii == len) {
        EastValue *same = east_string_len(NULL, len);
        if (!same) {
            east_builtin_error("out of memory");
            return NULL;
        }
        for (size_t i = 0; i < len; i++)
            same->data.string.data[i] = ascii_case(s[i], lower);
        return same;
    }

    CaseMap map = lower ? (CaseMap){.runs = LOWER, .count = COUNT_OF(LOWER)}
                        : (CaseMap){.runs = UPPER, .count = COUNT_OF(UPPER)};
    TextBuf out = {0};
    char chunk[512];
    size_t n = 0;
    const unsigned char *start = (const unsigned char *)s;
    const unsigned char *end = start + len;
    bool ok = true;
    for (const unsigned char *p = start; ok && p < end;) {
        /* Room for the three code points one may become. */
        if (n + 12 > sizeof chunk) {
            ok = text_buf_append(&out, chunk, n);
            n = 0;
        }
        if (*p < 0x80) {
            chunk[n++] = ascii_case((char)*p++, lower);
            continue;
        }
        size_t advance;
        uint32_t cp = utf8_decode_cp(p, end, &advance);
        if (lower && cp == CAPITAL_SIGMA)
            n += utf8_encode_cp(small_sigma(start, end, p, advance), chunk + n);
        else
            n += map_cp(&map, cp, chunk + n);
        p += advance;
    }
    EastValue *result =
        ok && text_buf_append(&out, chunk, n) ? east_string_len(out.data, out.len) : NULL;
    text_buf_free(&out);
    if (!result) east_builtin_error("out of memory");
    return result;
}
