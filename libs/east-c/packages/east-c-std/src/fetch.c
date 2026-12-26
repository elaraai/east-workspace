/*
 * HTTP fetch platform functions for East.
 *
 * Provides HTTP request operations for East programs running in C, as the
 * Node platform's fetch makes them:
 *
 *   - a URL is read and written out as Node's URL does it (http_message.h),
 *     and fetched over http or https only: another scheme, or one with a user
 *     or a password in it, is refused before any request is made;
 *   - a redirect (301, 302, 303, 307, 308) is followed here, never by
 *     libcurl, at most 20 times and only to an http or https URL; a 303, or
 *     a 301 or 302 answering a POST, is followed with a GET and no body; and
 *     a redirect to another origin drops the Authorization,
 *     Proxy-Authorization, Cookie and Host headers;
 *   - header values are sent as Latin-1, refusing a name that is no HTTP token
 *     and a value holding NUL, CR, LF or a character past U+00FF, and read
 *     back as Latin-1; the response's own headers are the last response's;
 *   - the headers that say how a request is framed are not the program's to
 *     set: a Content-Length is held to the body and never sent as given, and
 *     Transfer-Encoding, Upgrade, Keep-Alive and Expect are refused;
 *   - a request says of itself what Node's does (its User-Agent, node), where
 *     the program does not;
 *   - GETs and HEADs keep their connections from one request to the next; any
 *     other method has one to itself, and is sent once;
 *   - the certificates NODE_EXTRA_CA_CERTS names are trusted beside the
 *     system's;
 *   - gzip and deflate are asked for and unpacked;
 *   - an answer may take as long as it does, but 300 seconds without a byte
 *     either way end the request;
 *   - a body is decoded as response.text() decodes it (a leading byte order
 *     mark dropped, ill-formed UTF-8 read as U+FFFD);
 *   - a failure is an error worded as Node words it ("Failed to fetch <url>:
 *     ...", "Failed to post to <url>: ...", "HTTP <status>: <statusText>").
 *
 * On Linux libcurl is opened by the first request (EAST_CURL_AT_FETCH), so a
 * program that makes none runs on a machine that has no libcurl. There, and in
 * a build without it (EAST_HAS_CURL unset), every request fails, after the
 * same checks of what it was asked.
 */

#include "east_std/east_std.h"
#include "std_internal.h"
#include "http_message.h"
#include <east/arena.h>
#include <east/checked.h>
#include <east/values.h>
#include <east/eval_result.h>
#include <east/types.h>
#include <stdlib.h>
#include <string.h>

#include <stdio.h>

#ifdef EAST_HAS_CURL
#define CURL_DISABLE_TYPECHECK
/* CURLOPT_PROTOCOLS, which every libcurl knows: the one this was built with
 * may be newer than the one it runs with. */
#define CURL_DISABLE_DEPRECATION
#include <curl/curl.h>
#ifndef _WIN32
#include <unistd.h>
#endif
#endif

#ifdef EAST_CURL_AT_FETCH

/* ========================================================================
 * libcurl, opened by the first request
 * ======================================================================== */

#include <dlfcn.h>
#include <pthread.h>

/* Every function of libcurl this file calls. */
#define CURL_FUNCTIONS(F)                                                                          \
    F(curl_easy_init)                                                                              \
    F(curl_easy_setopt)                                                                            \
    F(curl_easy_perform)                                                                           \
    F(curl_easy_getinfo)                                                                           \
    F(curl_easy_strerror)                                                                          \
    F(curl_easy_reset)                                                                             \
    F(curl_slist_append)                                                                           \
    F(curl_slist_free_all)                                                                         \
    F(curl_url)                                                                                    \
    F(curl_url_set)                                                                                \
    F(curl_url_get)                                                                                \
    F(curl_url_cleanup)                                                                            \
    F(curl_free)

static struct {
#define F(name) __typeof__(name) *name;
    CURL_FUNCTIONS(F)
#undef F
} libcurl;

static pthread_once_t curl_once = PTHREAD_ONCE_INIT;
static char curl_refusal[512]; /* why it did not open; empty when it did */

static void open_curl_once(void)
{
    void *lib = dlopen("libcurl.so.4", RTLD_NOW | RTLD_LOCAL);
    bool found = lib != NULL;
    /* dlsym answers an object pointer; through uintptr_t is the conversion C
     * allows. */
#define F(name)                                                                                    \
    if (found) libcurl.name = (__typeof__(name) *)(uintptr_t)dlsym(lib, #name);                    \
    found = found && libcurl.name;
    CURL_FUNCTIONS(F)
#undef F
    if (found) return;
    const char *reason = dlerror();
    snprintf(curl_refusal, sizeof curl_refusal,
             "a request needs libcurl, which did not open (%s). On Debian and Ubuntu: "
             "apt install libcurl4 ca-certificates",
             reason ? reason : "no reason given");
}

/* Opens libcurl, the first time: why it cannot be called, or NULL when it can. */
static const char *open_curl(void)
{
    pthread_once(&curl_once, open_curl_once);
    return curl_refusal[0] ? curl_refusal : NULL;
}

/* From here on a call of one is a call through what was opened. */
#undef curl_easy_setopt
#undef curl_easy_getinfo
#define curl_easy_init libcurl.curl_easy_init
#define curl_easy_setopt libcurl.curl_easy_setopt
#define curl_easy_perform libcurl.curl_easy_perform
#define curl_easy_getinfo libcurl.curl_easy_getinfo
#define curl_easy_strerror libcurl.curl_easy_strerror
#define curl_easy_reset libcurl.curl_easy_reset
#define curl_slist_append libcurl.curl_slist_append
#define curl_slist_free_all libcurl.curl_slist_free_all
#define curl_url libcurl.curl_url
#define curl_url_set libcurl.curl_url_set
#define curl_url_get libcurl.curl_url_get
#define curl_url_cleanup libcurl.curl_url_cleanup
#define curl_free libcurl.curl_free

#elif defined(EAST_HAS_CURL)

/* Linked: there is nothing to open. */
static const char *open_curl(void)
{
    return NULL;
}

#endif /* EAST_CURL_AT_FETCH */

/* ========================================================================
 * What a request is
 * ======================================================================== */

typedef struct {
    const char *name; /* an HTTP token, so ASCII */
    size_t name_len;
    char *value; /* Latin-1 bytes, as they are sent */
    size_t value_len;
    bool dropped; /* left off after a redirect */
} FetchHeader;

typedef struct {
    char *url;          /* the URL asked for, as every message names it; owned */
    const char *action; /* "Failed to fetch" or "Failed to post to" */
    char *current_url;  /* where the next request goes; owned */
    char method[16];
    const char *body; /* NULL for none */
    size_t body_len;
    FetchHeader *headers;
    size_t num_headers;
} FetchRequest;

typedef struct {
    long status;
    EastValue *status_text;
    EastValue *headers; /* Dict<String, String> */
    HttpBuf body;
} FetchResponse;

static void fetch_request_free(FetchRequest *rq)
{
    for (size_t i = 0; i < rq->num_headers; i++)
        east_free(rq->headers[i].value);
    east_free(rq->headers);
    east_free(rq->current_url);
    free(rq->url);
}

static void fetch_response_free(FetchResponse *rs)
{
    if (rs->status_text) east_value_release(rs->status_text);
    if (rs->headers) east_value_release(rs->headers);
    http_buf_free(&rs->body);
    rs->status_text = rs->headers = NULL;
}

/* A failure of the request, worded as Node words it. */
static EvalResult fetch_failed(const FetchRequest *rq, const char *detail)
{
    return east_std_errorf("%s %s: %s", rq->action, rq->url ? rq->url : "", detail);
}

/* An HTTP token character (RFC 9110): what a header name is made of. */
static bool token_char(unsigned char c)
{
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return true;
    return c != 0 && strchr("!#$%&'*+-.^_`|~", c) != NULL;
}

static bool http_whitespace(char c)
{
    return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

/* The number a Content-Length header gives, as JavaScript's parseInt reads
 * it — digits after any white space and a sign, up to the first thing that is
 * none — or -1 when it gives none. */
static int64_t given_length(const char *v, size_t len)
{
    size_t i = 0;
    while (i < len && http_whitespace(v[i]))
        i++;
    if (i < len && v[i] == '+') i++;
    if (i == len || v[i] < '0' || v[i] > '9') return -1;
    int64_t n = 0;
    for (; i < len && v[i] >= '0' && v[i] <= '9'; i++) {
        if (n > (INT64_MAX - 9) / 10) return INT64_MAX;
        n = n * 10 + (v[i] - '0');
    }
    return n;
}

/* Why the request cannot carry the header `h`, one of those that say how it
 * is framed, or NULL when it can. */
static const char *framing_refusal(const FetchHeader *h)
{
    static const struct {
        const char *name, *refusal;
    } never[] = {
        {"transfer-encoding", "invalid transfer-encoding header"},
        {"upgrade", "invalid upgrade header"},
        {"keep-alive", "invalid keep-alive header"},
        {"expect", "expect header not supported"},
    };
    for (size_t i = 0; i < sizeof never / sizeof never[0]; i++)
        if (http_same_text(h->name, h->name_len, never[i].name)) return never[i].refusal;
    if (http_same_text(h->name, h->name_len, "connection") &&
        !http_same_text(h->value, h->value_len, "close") &&
        !http_same_text(h->value, h->value_len, "keep-alive"))
        return "invalid connection header";
    return NULL;
}

/* Holds the request's framing to its body, as Node's fetch does, before
 * anything is sent: the reason it is refused, or NULL. A Content-Length that
 * is the body's own is left to libcurl, which sends that. */
static const char *check_framing(FetchRequest *rq)
{
    for (size_t i = 0; i < rq->num_headers; i++) {
        FetchHeader *h = &rq->headers[i];
        const char *refusal = framing_refusal(h);
        if (refusal) return refusal;
        if (!http_same_text(h->name, h->name_len, "content-length")) continue;
        int64_t length = given_length(h->value, h->value_len);
        if (length < 0) return "invalid content-length header";
        if (rq->body && (uint64_t)length != rq->body_len)
            return "Request body length does not match content-length header";
        h->dropped = true;
    }
    return NULL;
}

/* Adds header `name: value` (UTF-8, `n_len` and `value_len` bytes) to the
 * request as Node's Headers takes it: the value without its leading and
 * trailing HTTP whitespace, each character one Latin-1 byte. The request
 * borrows `name`, which must outlive it. False with the refusal in *refusal
 * when the name is no token or the value holds NUL, CR, LF or a character
 * past U+00FF, or memory cannot be had. */
static bool add_header(FetchRequest *rq, size_t *cap, const char *n, size_t n_len,
                       const char *value, size_t value_len, char **refusal)
{
    bool name_ok = n_len > 0;
    for (size_t i = 0; name_ok && i < n_len; i++)
        name_ok = token_char((unsigned char)n[i]);
    if (!name_ok) {
        *refusal =
            east_strfmt("Headers.append: \"%.*s\" is an invalid header name.", (int)n_len, n);
        return false;
    }
    const unsigned char *v = (const unsigned char *)value;
    size_t v_len = value_len;
    while (v_len > 0 && http_whitespace((char)v[0])) {
        v++;
        v_len--;
    }
    while (v_len > 0 && http_whitespace((char)v[v_len - 1]))
        v_len--;
    char *bytes = east_alloc(v_len + 1);
    if (!bytes) {
        *refusal = NULL;
        return false;
    }
    size_t at = 0;
    for (size_t i = 0; i < v_len; i++) {
        unsigned code;
        if (v[i] < 0x80) {
            code = v[i];
        } else if ((v[i] == 0xC2 || v[i] == 0xC3) && i + 1 < v_len) {
            code = ((unsigned)(v[i] & 0x1F) << 6) | (v[i + 1] & 0x3F);
            i++;
        } else {
            east_free(bytes);
            *refusal = east_strfmt("Headers.append: the value of \"%.*s\" holds a character "
                                   "past U+00FF, which a header cannot carry.",
                                   (int)n_len, n);
            return false;
        }
        if (code == 0 || code == '\r' || code == '\n') {
            east_free(bytes);
            *refusal = east_strfmt("Headers.append: \"%.*s\" is an invalid header value.",
                                   (int)value_len, value);
            return false;
        }
        bytes[at++] = (char)code;
    }
    bytes[at] = '\0';
    void *grown = rq->headers;
    if (!east_grow(&grown, cap, rq->num_headers + 1, sizeof(FetchHeader))) {
        east_free(bytes);
        *refusal = NULL;
        return false;
    }
    rq->headers = grown;
    rq->headers[rq->num_headers++] = (FetchHeader){n, n_len, bytes, at, false};
    return true;
}

long east_std_fetch_idle_seconds = 300;

#ifdef EAST_HAS_CURL

/* ========================================================================
 * One request, and the redirects it is answered with
 * ======================================================================== */

/* Whether the request names a header, in any case. */
static bool has_header(const FetchRequest *rq, const char *name)
{
    for (size_t i = 0; i < rq->num_headers; i++)
        if (!rq->headers[i].dropped &&
            http_same_text(rq->headers[i].name, rq->headers[i].name_len, name))
            return true;
    return false;
}

static void drop_header(FetchRequest *rq, const char *name)
{
    for (size_t i = 0; i < rq->num_headers; i++)
        if (http_same_text(rq->headers[i].name, rq->headers[i].name_len, name))
            rq->headers[i].dropped = true;
}

/* What Node's fetch asks for over http; http_unpack knows both. */
#define ACCEPTED_CODINGS "Accept-Encoding: gzip, deflate"

/* Node's fetch follows at most this many redirects (undici: "redirect count
 * exceeded"). */
#define FETCH_MAX_REDIRECTS 20

typedef struct {
    FetchResponse *rs;
    bool location; /* the current response names a Location */
    bool failed;   /* memory could not be had */
} FetchHeaderSink;

/* A response header line: a status line starts the response's headers over
 * (an interim 1xx response comes before the last); a `name: value` line is
 * added as Node's fetch adds it, its name lowercased, its value read as
 * Latin-1 without its surrounding whitespace, a repeated name's values joined
 * with ", " (set-cookie's last one kept, as a Dict of Node's forEach holds
 * it). */
static size_t fetch_header_cb(char *buffer, size_t size, size_t nitems, void *userdata)
{
    FetchHeaderSink *sink = userdata;
    size_t total = size * nitems;
    if (sink->failed) return 0;

    if (total >= 5 && memcmp(buffer, "HTTP/", 5) == 0) {
        /* "HTTP/1.1 404 Not Found": the reason follows the second space. */
        const char *sp = memchr(buffer, ' ', total);
        const char *reason = sp ? memchr(sp + 1, ' ', total - (size_t)(sp + 1 - buffer)) : NULL;
        size_t reason_len = reason ? total - (size_t)(reason + 1 - buffer) : 0;
        if (reason) reason++;
        while (reason_len > 0 && http_whitespace(reason[reason_len - 1]))
            reason_len--;
        EastValue *text = east_std_text(reason ? reason : "", reason_len, false);
        EastValue *headers = east_dict_new(&east_string_type, &east_string_type);
        if (!text || !headers) {
            if (text) east_value_release(text);
            if (headers) east_value_release(headers);
            sink->failed = true;
            return 0;
        }
        if (sink->rs->status_text) east_value_release(sink->rs->status_text);
        if (sink->rs->headers) east_value_release(sink->rs->headers);
        sink->rs->status_text = text;
        sink->rs->headers = headers;
        sink->location = false;
        return total;
    }
    if (!sink->rs->headers || total == 0 || buffer[0] == ' ' || buffer[0] == '\t') return total;
    const char *colon = memchr(buffer, ':', total);
    if (!colon || colon == buffer) return total;

    size_t key_len = (size_t)(colon - buffer);
    const char *val = colon + 1;
    size_t val_len = total - key_len - 1;
    while (val_len > 0 && http_whitespace(val[0])) {
        val++;
        val_len--;
    }
    while (val_len > 0 && http_whitespace(val[val_len - 1]))
        val_len--;

    char *lower = east_alloc(key_len + 1);
    if (!lower) {
        sink->failed = true;
        return 0;
    }
    for (size_t i = 0; i < key_len; i++)
        lower[i] = (buffer[i] >= 'A' && buffer[i] <= 'Z') ? (char)(buffer[i] + 32) : buffer[i];
    lower[key_len] = '\0';
    if (key_len == 8 && memcmp(lower, "location", 8) == 0) sink->location = true;

    EastValue *k = east_std_latin1(lower, key_len);
    EastValue *v = east_std_latin1(val, val_len);
    EastValue *prior = k ? east_dict_get(sink->rs->headers, k) : NULL; /* borrowed */
    if (v && prior && !(key_len == 10 && memcmp(lower, "set-cookie", 10) == 0)) {
        size_t a = prior->data.string.len, b = v->data.string.len, n;
        char *joined = east_size_add(a, 2, &n) && east_size_add(n, b, &n) ? east_alloc(n) : NULL;
        EastValue *both = NULL;
        if (joined) {
            memcpy(joined, prior->data.string.data, a);
            memcpy(joined + a, ", ", 2);
            memcpy(joined + a + 2, v->data.string.data, b);
            both = east_string_len(joined, n);
            east_free(joined);
        }
        east_value_release(v);
        v = both;
    }
    east_free(lower);
    if (!k || !v) {
        if (k) east_value_release(k);
        if (v) east_value_release(v);
        sink->failed = true;
        return 0;
    }
    east_dict_set(sink->rs->headers, k, v);
    east_value_release(k);
    east_value_release(v);
    return total;
}

static size_t fetch_body_cb(void *ptr, size_t size, size_t nmemb, void *userdata)
{
    HttpBuf *body = userdata;
    size_t total = size * nmemb;
    return http_buf_append(body, ptr, total) ? total : 0;
}

/* `line` added to `lines`; NULL, `lines` freed, when memory cannot be had. */
static struct curl_slist *add_line(struct curl_slist *lines, const char *line)
{
    struct curl_slist *more = lines && line ? curl_slist_append(lines, line) : NULL;
    if (!more) curl_slist_free_all(lines);
    return more;
}

/* The header a request says its mode with, which Node's fetch sends as its own
 * whatever the program gives. */
#define FETCH_MODE "sec-fetch-mode"

/* The request's header lines, as libcurl takes them: an empty value as
 * `name;`, and no Expect: 100-continue, which Node's fetch never sends. What
 * Node's says of itself goes where the program says nothing: some servers
 * refuse a request that names no agent. A body with no Content-Type of its own
 * goes as Node's Request sends a string, and a request with no body names none,
 * where libcurl would call it a form. NULL when memory cannot be had. */
static struct curl_slist *fetch_header_lines(const FetchRequest *rq)
{
    struct curl_slist *lines = curl_slist_append(NULL, "Expect:");
    lines = add_line(lines, FETCH_MODE ": cors");
    if (!has_header(rq, "user-agent")) lines = add_line(lines, "User-Agent: node");
    if (!has_header(rq, "accept-language")) lines = add_line(lines, "Accept-Language: *");
    if (!has_header(rq, "accept-encoding")) lines = add_line(lines, ACCEPTED_CODINGS);
    if (!has_header(rq, "content-type"))
        lines =
            add_line(lines, rq->body ? "Content-Type: text/plain;charset=UTF-8" : "Content-Type:");
    for (size_t i = 0; lines && i < rq->num_headers; i++) {
        const FetchHeader *h = &rq->headers[i];
        if (h->dropped || http_same_text(h->name, h->name_len, FETCH_MODE)) continue;
        char *line = h->value_len ? east_strfmt("%.*s: %s", (int)h->name_len, h->name, h->value)
                                  : east_strfmt("%.*s;", (int)h->name_len, h->name);
        lines = add_line(lines, line);
        east_free(line);
    }
    return lines;
}

/* Whether two URLs have one origin: scheme, host and port. Either failing to
 * parse counts as another origin. */
static bool same_origin(const char *a, const char *b)
{
    CURLU *ua = curl_url(), *ub = curl_url();
    bool same = false;
    if (ua && ub && curl_url_set(ua, CURLUPART_URL, a, 0) == CURLUE_OK &&
        curl_url_set(ub, CURLUPART_URL, b, 0) == CURLUE_OK) {
        static const CURLUPart parts[3] = {CURLUPART_SCHEME, CURLUPART_HOST, CURLUPART_PORT};
        same = true;
        for (size_t i = 0; same && i < 3; i++) {
            char *pa = NULL, *pb = NULL;
            CURLUcode ca = curl_url_get(ua, parts[i], &pa, CURLU_DEFAULT_PORT);
            CURLUcode cb = curl_url_get(ub, parts[i], &pb, CURLU_DEFAULT_PORT);
            same = ca == CURLUE_OK && cb == CURLUE_OK && http_same_text(pa, strlen(pa), pb);
            curl_free(pa);
            curl_free(pb);
        }
    }
    curl_url_cleanup(ua);
    curl_url_cleanup(ub);
    return same;
}

/* What a thread's requests share, for as long as the process runs. */
static _Thread_local struct {
    CURL *curl; /* holds the connections kept, and nothing of any request */
    long pid;   /* the process that opened them */
    bool extra; /* the extra certificates are what vouched for the last server */
} client;

static long this_process(void)
{
#ifdef _WIN32
    return 0; /* no process is forked there */
#else
    return (long)getpid();
#endif
}

/* The thread's handle, or NULL when memory cannot be had. A forked worker
 * (src/parallel.c) inherits its parent's, whose connections the parent goes on
 * using: it leaves that one alone, and opens its own. */
static CURL *client_handle(void)
{
    if (!client.curl || client.pid != this_process()) {
        client.curl = curl_easy_init();
        client.pid = this_process();
    }
    return client.curl;
}

/* One request to rq->current_url, its answer in *rs. CURLE_OK when it was
 * answered; *redirect_url then holds where a redirect points (the caller's,
 * freed with east_free) or NULL, and *location whether it named a Location
 * at all. A server is vouched for by the certificates in `extra` where it is
 * given, and otherwise by the system's. */
static CURLcode fetch_once(const FetchRequest *rq, FetchResponse *rs, const HttpBuf *extra,
                           char *errbuf, char **redirect_url, bool *location, bool *no_memory)
{
    *redirect_url = NULL;
    *location = false;
    *no_memory = false;
    errbuf[0] = '\0';
    CURL *curl = client_handle();
    struct curl_slist *lines = curl ? fetch_header_lines(rq) : NULL;
    if (!lines) {
        *no_memory = true;
        return CURLE_OUT_OF_MEMORY;
    }
    bool has_body = rq->body != NULL;

    if (extra) {
        struct curl_blob certificates = {extra->data, extra->len, CURL_BLOB_COPY};
        CURLcode taken = curl_easy_setopt(curl, CURLOPT_CAINFO_BLOB, &certificates);
        if (taken != CURLE_OK) {
            snprintf(errbuf, CURL_ERROR_SIZE,
                     "this machine's libcurl cannot take the certificates NODE_EXTRA_CA_CERTS "
                     "names (one of 7.77 or newer can)");
            curl_slist_free_all(lines);
            curl_easy_reset(curl);
            return taken;
        }
    }
    curl_easy_setopt(curl, CURLOPT_ERRORBUFFER, errbuf);
    curl_easy_setopt(curl, CURLOPT_URL, rq->current_url);
    curl_easy_setopt(curl, CURLOPT_PATH_AS_IS, 1L); /* http_url resolved it */
    /* CURLOPT_NOSIGNAL stays off: libcurl then has SIGPIPE ignored while it
     * works, which a server that closed a kept connection may cause. */
    /* Less than a byte a second for this long: nothing comes or goes. */
    curl_easy_setopt(curl, CURLOPT_LOW_SPEED_LIMIT, 1L);
    curl_easy_setopt(curl, CURLOPT_LOW_SPEED_TIME, east_std_fetch_idle_seconds);
    curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 0L);
    curl_easy_setopt(curl, CURLOPT_PROTOCOLS, (long)(CURLPROTO_HTTP | CURLPROTO_HTTPS));
    curl_easy_setopt(curl, CURLOPT_REDIR_PROTOCOLS, (long)(CURLPROTO_HTTP | CURLPROTO_HTTPS));
    /* HTTP/1.1, as Node's fetch speaks it: its responses carry a reason. */
    curl_easy_setopt(curl, CURLOPT_HTTP_VERSION, (long)CURL_HTTP_VERSION_1_1);

    if (strcmp(rq->method, "GET") == 0) {
        curl_easy_setopt(curl, CURLOPT_HTTPGET, 1L);
    } else if (strcmp(rq->method, "HEAD") == 0) {
        curl_easy_setopt(curl, CURLOPT_NOBODY, 1L);
    } else {
        /* A connection of its own: on a kept one that closes unanswered
         * libcurl sends a request again, which a GET can bear and an order
         * cannot. */
        curl_easy_setopt(curl, CURLOPT_FRESH_CONNECT, 1L);
        curl_easy_setopt(curl, CURLOPT_FORBID_REUSE, 1L);
        bool post = strcmp(rq->method, "POST") == 0;
        if (post)
            curl_easy_setopt(curl, CURLOPT_POST, 1L);
        else
            curl_easy_setopt(curl, CURLOPT_CUSTOMREQUEST, rq->method);
        /* A POST, PUT or PATCH with no body still says Content-Length: 0. */
        if (has_body || post || strcmp(rq->method, "PUT") == 0 ||
            strcmp(rq->method, "PATCH") == 0) {
            curl_easy_setopt(curl, CURLOPT_POSTFIELDS, has_body ? rq->body : "");
            curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE_LARGE,
                             (curl_off_t)(has_body ? rq->body_len : 0));
        }
    }
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, lines);

    FetchHeaderSink sink = {rs, false, false};
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, fetch_body_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &rs->body);
    curl_easy_setopt(curl, CURLOPT_HEADERFUNCTION, fetch_header_cb);
    curl_easy_setopt(curl, CURLOPT_HEADERDATA, &sink);

    CURLcode res = curl_easy_perform(curl);
    if (res == CURLE_OK) {
        curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &rs->status);
        char *where = NULL;
        if (curl_easy_getinfo(curl, CURLINFO_REDIRECT_URL, &where) == CURLE_OK && where) {
            size_t n = strlen(where);
            *redirect_url = east_alloc(n + 1);
            if (*redirect_url)
                memcpy(*redirect_url, where, n + 1);
            else
                *no_memory = true;
        }
        *location = sink.location;
        if (!rs->headers || !rs->status_text) *no_memory = true;
    } else if (sink.failed || res == CURLE_WRITE_ERROR) {
        *no_memory = true;
    }
    /* The handle outlives this call, and keeps nothing of it: `errbuf`, `lines`
     * and the sinks do not. */
    curl_easy_reset(curl);
    curl_slist_free_all(lines);
    return res;
}

/* The certificates in the file at `path`; false when it cannot be read. */
static bool read_certificates(const char *path, HttpBuf *certificates)
{
    FILE *f = fopen(path, "rb");
    if (!f) return false;
    char chunk[8192];
    size_t n;
    bool ok = true;
    while (ok && (n = fread(chunk, 1, sizeof chunk, f)) > 0)
        ok = http_buf_append(certificates, chunk, n);
    ok = ok && !ferror(f);
    fclose(f);
    return ok;
}

/* fetch_once, for a server vouched for by the system's certificates or by those
 * NODE_EXTRA_CA_CERTS names: one of the two is asked, and where it does not
 * vouch for the server, before anything of the request is sent, the other.
 * What vouched last is asked first, since a connection is kept under the
 * certificates it was made with. */
static CURLcode fetch_trusting(const FetchRequest *rq, FetchResponse *rs, char *errbuf,
                               char **redirect_url, bool *location, bool *no_memory)
{
    const char *path = getenv("NODE_EXTRA_CA_CERTS");
    if (!path || !*path || strncmp(rq->current_url, "https:", 6) != 0)
        return fetch_once(rq, rs, NULL, errbuf, redirect_url, location, no_memory);
    HttpBuf extra = {0};
    bool readable = read_certificates(path, &extra);
    client.extra = client.extra && readable;
    CURLcode res =
        fetch_once(rq, rs, client.extra ? &extra : NULL, errbuf, redirect_url, location, no_memory);
    if (res == CURLE_PEER_FAILED_VERIFICATION && readable) {
        client.extra = !client.extra;
        res = fetch_once(rq, rs, client.extra ? &extra : NULL, errbuf, redirect_url, location,
                         no_memory);
        /* A file of no certificates vouches for nothing, and is not asked first */
        client.extra = client.extra && res == CURLE_OK;
    } else if (res == CURLE_PEER_FAILED_VERIFICATION) {
        size_t said = strlen(errbuf);
        snprintf(errbuf + said, CURL_ERROR_SIZE - said,
                 "%sthe certificates NODE_EXTRA_CA_CERTS names cannot be read: %s",
                 said ? "; " : "", path);
    }
    http_buf_free(&extra);
    return res;
}

static bool is_redirect(long status)
{
    return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
}

/* The answer's body unpacked from the codings it was sent in. */
static EvalResult unpack_body(const FetchRequest *rq, FetchResponse *rs)
{
    EastValue *name = east_string("content-encoding");
    if (!name) return fetch_failed(rq, "out of memory");
    EastValue *codings = east_dict_get(rs->headers, name); /* borrowed */
    east_value_release(name);
    char *refusal = NULL;
    if (!codings ||
        http_unpack(&rs->body, codings->data.string.data, codings->data.string.len, &refusal))
        return eval_ok(east_null());
    EvalResult r = fetch_failed(rq, refusal ? refusal : "out of memory");
    east_free(refusal);
    return r;
}

/* Makes the request, following its redirects as Node's fetch follows them,
 * the last answer in *rs. An error result when it cannot be answered. */
static EvalResult fetch_perform(FetchRequest *rq, FetchResponse *rs)
{
    const char *unopened = open_curl();
    if (unopened) return fetch_failed(rq, unopened);
    char errbuf[CURL_ERROR_SIZE];
    for (int redirects = 0;; redirects++) {
        fetch_response_free(rs);
        rs->status = 0;
        char *next = NULL;
        bool location = false, no_memory = false;
        CURLcode res = fetch_trusting(rq, rs, errbuf, &next, &location, &no_memory);
        if (no_memory) {
            east_free(next);
            return fetch_failed(rq, "out of memory");
        }
        if (res != CURLE_OK) return fetch_failed(rq, errbuf[0] ? errbuf : curl_easy_strerror(res));
        if (!is_redirect(rs->status) || !location) {
            east_free(next);
            return unpack_body(rq, rs);
        }
        if (!next) return fetch_failed(rq, "the redirect's location cannot be read as a URL");

        char *refusal = NULL;
        char *target = http_url(next, strlen(next), next, &refusal);
        if (!target) {
            EvalResult r = refusal ? east_std_errorf("%s %s: redirected to %s, and %s", rq->action,
                                                     rq->url, next, refusal)
                                   : fetch_failed(rq, "out of memory");
            east_free(refusal);
            east_free(next);
            return r;
        }
        east_free(next);
        next = target;
        if (redirects == FETCH_MAX_REDIRECTS) {
            east_free(next);
            return fetch_failed(rq, "redirect count exceeded");
        }
        /* A 303, or a 301 or 302 answering a POST, is followed with a GET and
         * no body, and the headers that described the body go with it. */
        bool get_or_head = strcmp(rq->method, "GET") == 0 || strcmp(rq->method, "HEAD") == 0;
        if (((rs->status == 301 || rs->status == 302) && strcmp(rq->method, "POST") == 0) ||
            (rs->status == 303 && !get_or_head)) {
            snprintf(rq->method, sizeof rq->method, "GET");
            rq->body = NULL;
            rq->body_len = 0;
            static const char *const body_headers[4] = {"content-encoding", "content-language",
                                                        "content-location", "content-type"};
            for (size_t i = 0; i < 4; i++)
                drop_header(rq, body_headers[i]);
        }
        /* Credentials stay with their origin. */
        if (!same_origin(rq->current_url, next)) {
            static const char *const credentials[4] = {"authorization", "proxy-authorization",
                                                       "cookie", "host"};
            for (size_t i = 0; i < 4; i++)
                drop_header(rq, credentials[i]);
        }
        east_free(rq->current_url);
        rq->current_url = next;
    }
}

#else /* !EAST_HAS_CURL */

static EvalResult fetch_perform(FetchRequest *rq, FetchResponse *rs)
{
    (void)rs;
    return fetch_failed(rq, "this build of east-c has no HTTP client (libcurl)");
}

#endif /* EAST_HAS_CURL */

/* ========================================================================
 * The platform functions
 * ======================================================================== */

/* Starts a request for `url` as `action` words its failures; false with the
 * error when the URL is refused before any request. */
static bool fetch_begin(FetchRequest *rq, const char *action, EastValue *url, const char *method,
                        EvalResult *refused)
{
    memset(rq, 0, sizeof *rq);
    const char *text = url->data.string.data;
    size_t len = url->data.string.len;
    rq->url = east_error_message(text, len);
    rq->action = action;
    snprintf(rq->method, sizeof rq->method, "%s", method);
    char *refusal = NULL;
    if (rq->url) rq->current_url = http_url(text, len, rq->url, &refusal);
    if (rq->current_url) return true;
    *refused = fetch_failed(rq, refusal ? refusal : "out of memory");
    east_free(refusal);
    return false;
}

/* A response fetch_get and fetch_post accept: a 2xx; anything else is the
 * error Node gives. */
static bool fetch_answered_ok(const FetchResponse *rs, EvalResult *failure)
{
    if (rs->status >= 200 && rs->status < 300) return true;
    *failure = east_std_errorf("HTTP %ld: %s", rs->status,
                               rs->status_text ? rs->status_text->data.string.data : "");
    return false;
}

/* fetch_get and fetch_get_bytes: GET `url`; the body as text or as bytes. */
static EvalResult fetch_simple(EastValue *url, const char *action, const char *method,
                               EastValue *body, bool as_text)
{
    FetchRequest rq;
    EvalResult r;
    if (!fetch_begin(&rq, action, url, method, &r)) {
        fetch_request_free(&rq);
        return r;
    }
    if (body) {
        /* As Node's fetch_post sends it: its body, typed text/plain. */
        rq.body = body->data.string.data;
        rq.body_len = body->data.string.len;
        size_t cap = 0;
        char *refusal = NULL;
        bool added = add_header(&rq, &cap, "Content-Type", 12, "text/plain", 10, &refusal);
        east_free(refusal);
        if (!added) {
            r = fetch_failed(&rq, "out of memory");
            fetch_request_free(&rq);
            return r;
        }
    }
    FetchResponse rs = {0};
    r = fetch_perform(&rq, &rs);
    if (r.status == EVAL_OK && fetch_answered_ok(&rs, &r)) {
        EastValue *v = as_text ? east_std_text(rs.body.data, rs.body.len, true)
                               : east_blob((const uint8_t *)rs.body.data, rs.body.len);
        r = east_std_ok(v);
    }
    fetch_response_free(&rs);
    fetch_request_free(&rq);
    return r;
}

static EvalResult fetch_get(EastValue **args, size_t num_args, EastType **input_types,
                            size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    return fetch_simple(args[0], "Failed to fetch", "GET", NULL, true);
}

static EvalResult fetch_get_bytes(EastValue **args, size_t num_args, EastType **input_types,
                                  size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    return fetch_simple(args[0], "Failed to fetch", "GET", NULL, false);
}

static EvalResult fetch_post(EastValue **args, size_t num_args, EastType **input_types,
                             size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    return fetch_simple(args[0], "Failed to post to", "POST", args[1], true);
}

/* fetch_request(config) -> FetchResponse: any method, the program's headers
 * and an optional body; a non-2xx answer is returned, not refused. */
static EvalResult fetch_request(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    EastValue *config = args[0];
    EastValue *url_val = east_struct_get_field(config, "url");
    EastValue *method_val = east_struct_get_field(config, "method");
    EastValue *headers_val = east_struct_get_field(config, "headers");
    EastValue *body_val = east_struct_get_field(config, "body");

    FetchRequest rq;
    EvalResult r;
    if (!fetch_begin(&rq, "Failed to fetch", url_val, east_variant_case_name(method_val), &r)) {
        fetch_request_free(&rq);
        return r;
    }
    size_t cap = 0;
    size_t count = east_dict_len(headers_val);
    if (count > 0 && !east_dict_sync(headers_val)) {
        r = fetch_failed(&rq, "out of memory");
        fetch_request_free(&rq);
        return r;
    }
    for (size_t i = 0; i < count; i++) {
        /* The names are the config's own strings, alive for the whole call. */
        EastValue *name = east_dict_key_at(headers_val, i);
        EastValue *value = east_dict_val_at(headers_val, i);
        char *refusal = NULL;
        if (!add_header(&rq, &cap, name->data.string.data, name->data.string.len,
                        value->data.string.data, value->data.string.len, &refusal)) {
            r = fetch_failed(&rq, refusal ? refusal : "out of memory");
            east_free(refusal);
            fetch_request_free(&rq);
            return r;
        }
    }
    if (strcmp(east_variant_case_name(body_val), "some") == 0) {
        EastValue *body = body_val->data.variant.value;
        if (strcmp(rq.method, "GET") == 0 || strcmp(rq.method, "HEAD") == 0) {
            r = fetch_failed(&rq, "Request with GET/HEAD method cannot have body.");
            fetch_request_free(&rq);
            return r;
        }
        rq.body = body->data.string.data;
        rq.body_len = body->data.string.len;
    }
    const char *framing = check_framing(&rq);
    if (framing) {
        r = fetch_failed(&rq, framing);
        fetch_request_free(&rq);
        return r;
    }

    FetchResponse rs = {0};
    r = fetch_perform(&rq, &rs);
    if (r.status == EVAL_OK) {
        const char *field_names[] = {"status", "statusText", "headers", "body", "ok"};
        EastValue *field_values[5] = {east_integer((int64_t)rs.status), rs.status_text, rs.headers,
                                      east_std_text(rs.body.data, rs.body.len, true),
                                      east_boolean(rs.status >= 200 && rs.status < 300)};
        EastValue *response = NULL;
        bool whole = true;
        for (size_t i = 0; i < 5; i++)
            whole = whole && field_values[i] != NULL;
        if (whole) response = east_struct_new(field_names, field_values, 5, output_type);
        /* The struct holds its own references to its fields. */
        east_value_release(field_values[0]);
        east_value_release(field_values[3]);
        east_value_release(field_values[4]);
        r = east_std_ok(response);
    }
    fetch_response_free(&rs);
    fetch_request_free(&rq);
    return r;
}

/* FetchRequestConfig and FetchResponse, as the Node platform declares them.
 * NULL when memory cannot be had. */
static EastType *fetch_method_type(void)
{
    const char *names[7] = {"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"};
    EastType *types[7] = {&east_null_type, &east_null_type, &east_null_type, &east_null_type,
                          &east_null_type, &east_null_type, &east_null_type};
    return east_variant_type(names, types, 7);
}

static EastType *fetch_request_config_type(void)
{
    const char *names[4] = {"url", "method", "headers", "body"};
    EastType *types[4] = {&east_string_type, fetch_method_type(),
                          east_dict_type(&east_string_type, &east_string_type),
                          east_std_option_type(&east_string_type)};
    return east_struct_type(names, types, 4);
}

static EastType *fetch_response_type(void)
{
    const char *names[5] = {"status", "statusText", "headers", "body", "ok"};
    EastType *types[5] = {&east_integer_type, &east_string_type,
                          east_dict_type(&east_string_type, &east_string_type), &east_string_type,
                          &east_boolean_type};
    return east_struct_type(names, types, 5);
}

void east_std_register_fetch(PlatformRegistry *reg)
{
    EastType *url[] = {&east_string_type};
    EastType *url_body[] = {&east_string_type, &east_string_type};
    EastType *config[] = {fetch_request_config_type()};
    east_std_add(reg, "fetch_get", fetch_get, true, url, 1, &east_string_type);
    east_std_add(reg, "fetch_get_bytes", fetch_get_bytes, true, url, 1, &east_blob_type);
    east_std_add(reg, "fetch_post", fetch_post, true, url_body, 2, &east_string_type);
    east_std_add(reg, "fetch_request", fetch_request, true, config, 1, fetch_response_type());
}
