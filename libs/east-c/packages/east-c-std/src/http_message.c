/*
 * URLs and content codings — see http_message.h.
 */
#include "http_message.h"

#include <east/arena.h>
#include <east/checked.h>
#include <stdint.h>
#include <string.h>

#include "miniz.h"

bool http_buf_append(HttpBuf *b, const void *p, size_t n)
{
    size_t need;
    if (!east_size_add(b->len, n, &need)) return false;
    if (n == 0) return true;
    void *block = b->data;
    size_t cap = b->cap;
    if (!east_grow(&block, &cap, need, 1)) return false;
    b->data = block;
    b->cap = cap;
    memcpy(b->data + b->len, p, n);
    b->len = need;
    return true;
}

void http_buf_free(HttpBuf *b)
{
    east_free(b->data);
    b->data = NULL;
    b->len = b->cap = 0;
}

static char lower(char c)
{
    return c >= 'A' && c <= 'Z' ? (char)(c + 32) : c;
}

static bool letter(char c)
{
    return lower(c) >= 'a' && lower(c) <= 'z';
}

bool http_same_text(const char *a, size_t len, const char *b)
{
    if (len != strlen(b)) return false;
    for (size_t i = 0; i < len; i++)
        if (lower(a[i]) != lower(b[i])) return false;
    return true;
}

/* ---- the URL ---- */

/* Whether `c` is one of `set`, a NUL never. */
static bool one_of(char c, const char *set)
{
    return c != '\0' && strchr(set, c) != NULL;
}

/* Appends the bytes with each that a URL cannot hold there — a control, a
 * space, one past ASCII, or one of `set` — as %XX. */
static bool append_escaped(HttpBuf *out, const char *p, size_t n, const char *set)
{
    static const char hex[] = "0123456789ABCDEF";
    size_t plain = 0;
    for (size_t i = 0; i < n; i++) {
        unsigned char c = (unsigned char)p[i];
        if (c > 0x20 && c < 0x7F && !one_of((char)c, set)) continue;
        char escaped[3] = {'%', hex[c >> 4], hex[c & 15]};
        if (!http_buf_append(out, p + plain, i - plain) || !http_buf_append(out, escaped, 3))
            return false;
        plain = i + 1;
    }
    return http_buf_append(out, p + plain, n - plain);
}

/* How many dots a segment of only dots has, one written %2e counted too: 1
 * for this segment, 2 for the one above it. 0 for any other segment. */
static int dots(const char *p, size_t n)
{
    int count = 0;
    for (size_t i = 0; i < n; count++) {
        if (p[i] == '.')
            i++;
        else if (n - i >= 3 && http_same_text(p + i, 3, "%2e"))
            i += 3;
        else
            return 0;
    }
    return count <= 2 ? count : 0;
}

/* Appends the path at `p`, which starts with a slash of either kind or is
 * empty, with its dot segments resolved. */
static bool append_path(HttpBuf *out, const char *p, size_t n)
{
    size_t root = out->len;
    if (n == 0) return http_buf_append(out, "/", 1);
    for (size_t i = 0; i < n;) {
        size_t start = ++i; /* past the slash */
        while (i < n && p[i] != '/' && p[i] != '\\')
            i++;
        int up = dots(p + start, i - start);
        if (up == 2 && out->len > root) {
            while (out->data[out->len - 1] != '/')
                out->len--;
            out->len--;
        }
        /* A dot segment at the end leaves the slash it followed. */
        if (up != 0 && i < n) continue;
        if (!http_buf_append(out, "/", 1)) return false;
        if (up == 0 && !append_escaped(out, p + start, i - start, "\"#<>?`{}")) return false;
    }
    return true;
}

/* Writes the URL in `p`, which holds no white space around it and no line
 * break, to `out`. False with the refusal, or with none for want of memory. */
static bool write_url(HttpBuf *out, const char *p, size_t n, const char *shown, char **refusal)
{
    size_t at = 0;
    while (at < n &&
           (letter(p[at]) || (at > 0 && ((p[at] >= '0' && p[at] <= '9') || one_of(p[at], "+-.")))))
        at++;
    if (at == 0 || at == n || p[at] != ':') {
        *refusal = east_strfmt("Failed to parse URL from %s", shown);
        return false;
    }
    bool secure = http_same_text(p, at, "https");
    if (!secure && !http_same_text(p, at, "http")) {
        *refusal = east_strfmt("only http and https URLs are fetched, not %.*s",
                               at > 64 ? 64 : (int)at, p);
        return false;
    }
    at++;
    while (at < n && (p[at] == '/' || p[at] == '\\'))
        at++;
    size_t host = at;
    while (at < n && !one_of(p[at], "/\\?#"))
        at++;
    size_t host_end = at;
    for (size_t i = host_end; i > host; i--) {
        if (p[i - 1] != '@') continue;
        bool none = i - 1 == host || (i - 2 == host && p[host] == ':');
        if (!none) {
            *refusal = east_strfmt(
                "Request cannot be constructed from a URL that includes credentials: %s", shown);
            return false;
        }
        host = i;
        break;
    }
    bool host_ok = host < host_end;
    for (size_t i = host; host_ok && i < host_end; i++)
        host_ok = (unsigned char)p[i] > 0x20 && p[i] != 0x7F;
    if (!host_ok) {
        *refusal = east_strfmt("Failed to parse URL from %s", shown);
        return false;
    }
    if (!http_buf_append(out, secure ? "https://" : "http://", secure ? 8 : 7)) return false;
    for (size_t i = host; i < host_end; i++) {
        char c = lower(p[i]);
        if (!http_buf_append(out, &c, 1)) return false;
    }
    while (at < n && p[at] != '?' && p[at] != '#')
        at++;
    if (!append_path(out, p + host_end, at - host_end)) return false;
    if (at < n && p[at] == '?') {
        size_t query = ++at;
        while (at < n && p[at] != '#')
            at++;
        if (at > query &&
            (!http_buf_append(out, "?", 1) || !append_escaped(out, p + query, at - query, "\"<>'")))
            return false;
    }
    return http_buf_append(out, "", 1);
}

char *http_url(const char *text, size_t len, const char *shown, char **refusal)
{
    *refusal = NULL;
    while (len > 0 && (unsigned char)text[0] <= 0x20) {
        text++;
        len--;
    }
    while (len > 0 && (unsigned char)text[len - 1] <= 0x20)
        len--;
    char *plain = east_alloc(len + 1);
    if (!plain) return NULL;
    size_t n = 0;
    for (size_t i = 0; i < len; i++)
        if (!one_of(text[i], "\t\n\r")) plain[n++] = text[i];
    HttpBuf out = {0};
    bool ok = write_url(&out, plain, n, shown, refusal);
    east_free(plain);
    if (ok) return out.data;
    http_buf_free(&out);
    return NULL;
}

/* ---- content codings ---- */

/* Appends what the deflate stream at `in` holds, *used the bytes it took.
 * False when it is damaged or cut short, or *no_memory. */
static bool inflate_stream(const char *in, size_t len, bool zlib, HttpBuf *out, size_t *used,
                           bool *no_memory)
{
    tinfl_decompressor *d = east_alloc(sizeof *d);
    if (!d) {
        *no_memory = true;
        return false;
    }
    tinfl_init(d);
    const mz_uint32 flags =
        TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF | (zlib ? TINFL_FLAG_PARSE_ZLIB_HEADER : 0);
    size_t start = out->len;
    size_t at = 0;
    tinfl_status status = TINFL_STATUS_HAS_MORE_OUTPUT;
    while (status == TINFL_STATUS_HAS_MORE_OUTPUT) {
        void *block = out->data;
        size_t need;
        if (!east_size_add(out->len, 65536, &need) || !east_grow(&block, &out->cap, need, 1)) {
            *no_memory = true;
            break;
        }
        out->data = block;
        size_t taken = len - at;
        size_t made = out->cap - out->len;
        status =
            tinfl_decompress(d, (const mz_uint8 *)in + at, &taken, (mz_uint8 *)out->data + start,
                             (mz_uint8 *)out->data + out->len, &made, flags);
        at += taken;
        out->len += made;
    }
    east_free(d);
    *used = at;
    return status == TINFL_STATUS_DONE;
}

static uint32_t little_u32(const char *p)
{
    const unsigned char *b = (const unsigned char *)p;
    return (uint32_t)b[0] | ((uint32_t)b[1] << 8) | ((uint32_t)b[2] << 16) | ((uint32_t)b[3] << 24);
}

/* The length of the gzip member header at `p` (RFC 1952), or 0 when it is
 * none. */
static size_t gzip_header(const char *p, size_t n)
{
    if (n < 10 || memcmp(p, "\x1f\x8b\x08", 3) != 0) return 0;
    unsigned flags = (unsigned char)p[3];
    size_t at = 10;
    if (flags & 4) { /* extra fields */
        if (n - at < 2) return 0;
        size_t extra = (unsigned char)p[at] | ((size_t)(unsigned char)p[at + 1] << 8);
        at += 2;
        if (n - at < extra) return 0;
        at += extra;
    }
    for (unsigned text = 8; text <= 16; text *= 2) { /* a name, and a comment */
        if (!(flags & text)) continue;
        const char *end = memchr(p + at, '\0', n - at);
        if (!end) return 0;
        at = (size_t)(end - p) + 1;
    }
    if (flags & 2) at += 2; /* the header's checksum */
    return at <= n ? at : 0;
}

/* A gzip file's members one after another, each held to its checksum and its
 * length. What follows the last is no part of it, as zlib takes it. */
static bool gunzip(const char *in, size_t len, HttpBuf *out, bool *no_memory)
{
    size_t at = 0;
    do {
        size_t header = gzip_header(in + at, len - at);
        if (header == 0) return false;
        at += header;
        size_t start = out->len, used = 0;
        if (!inflate_stream(in + at, len - at, false, out, &used, no_memory)) return false;
        at += used;
        if (len - at < 8) return false;
        size_t made = out->len - start;
        uint32_t crc =
            (uint32_t)mz_crc32(MZ_CRC32_INIT, (const unsigned char *)out->data + start, made);
        if (little_u32(in + at) != crc || little_u32(in + at + 4) != (uint32_t)made) return false;
        at += 8;
    } while (len - at >= 2 && memcmp(in + at, "\x1f\x8b", 2) == 0);
    return true;
}

typedef enum { CODING_GZIP, CODING_DEFLATE, CODING_REFUSED, CODING_UNKNOWN } Coding;

/* The last coding named in the first *len bytes of `codings`, which end
 * before it afterwards. */
static Coding last_coding(const char *codings, size_t *len, const char **name, size_t *name_len)
{
    size_t end = *len;
    size_t start = end;
    while (start > 0 && codings[start - 1] != ',')
        start--;
    *len = start > 0 ? start - 1 : 0;
    while (start < end && one_of(codings[start], " \t"))
        start++;
    while (end > start && one_of(codings[end - 1], " \t"))
        end--;
    *name = codings + start;
    *name_len = end - start;
    if (http_same_text(*name, *name_len, "gzip") || http_same_text(*name, *name_len, "x-gzip"))
        return CODING_GZIP;
    if (http_same_text(*name, *name_len, "deflate")) return CODING_DEFLATE;
    if (http_same_text(*name, *name_len, "br") || http_same_text(*name, *name_len, "zstd"))
        return CODING_REFUSED;
    return CODING_UNKNOWN;
}

bool http_unpack(HttpBuf *body, const char *codings, size_t len, char **refusal)
{
    *refusal = NULL;
    if (body->len == 0) return true;
    const char *name;
    size_t name_len;
    for (size_t left = len; left > 0;) {
        Coding coding = last_coding(codings, &left, &name, &name_len);
        if (coding == CODING_UNKNOWN) return true;
        if (coding == CODING_REFUSED) {
            *refusal = east_strfmt("the body was sent in the coding %.*s, which was not asked for "
                                   "and is not known here",
                                   (int)name_len, name);
            return false;
        }
    }
    while (len > 0) {
        Coding coding = last_coding(codings, &len, &name, &name_len);
        HttpBuf out = {0};
        size_t used = 0;
        bool no_memory = false;
        /* deflate is a zlib stream, though some servers send the bare one */
        bool ok = coding == CODING_GZIP
                      ? gunzip(body->data, body->len, &out, &no_memory)
                      : inflate_stream(body->data, body->len, (body->data[0] & 0x0F) == 8, &out,
                                       &used, &no_memory);
        if (!ok) {
            http_buf_free(&out);
            if (!no_memory)
                *refusal = east_strfmt("the body is no whole %.*s stream", (int)name_len, name);
            return false;
        }
        http_buf_free(body);
        *body = out;
    }
    return true;
}
