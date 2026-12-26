/*
 * Fetch gate, against an HTTP server the test runs on the loopback address.
 *
 * Holds east-c's fetch to what the Node platform's fetch does:
 *
 *   - a body is decoded as response.text() decodes it, and the response's
 *     headers are read as Latin-1, a repeated one's values joined;
 *   - a non-2xx answer fails fetch_get and fetch_post with "HTTP <status>:
 *     <statusText>", and is returned by fetch_request;
 *   - redirects are followed at most 20 times (counted at the server), and
 *     only to http or https;
 *   - a redirect to another origin drops Authorization and Cookie and keeps
 *     the other headers; one to the same origin keeps them all;
 *   - a 303, or a 301 answering a POST, is followed with a GET, no body and
 *     no Content-Type; a 307 keeps the method and the body;
 *   - a body sent with no Content-Type goes as text/plain;charset=UTF-8, and
 *     a request with no body names no type;
 *   - gzip is asked for and unpacked;
 *   - a Content-Length is held to the body, and the other headers that say
 *     how a request is framed are refused;
 *   - a request says of itself what Node's does, where the program does not;
 *   - GETs and HEADs share a kept connection, one the server has closed is
 *     replaced, and a forked worker opens its own; any other method has a
 *     connection to itself, so it is sent once whatever becomes of it;
 *   - a server the system's certificates do not vouch for is refused, and
 *     fetched from where NODE_EXTRA_CA_CERTS names a certificate that does
 *     (where the machine has the openssl command, which plays that server);
 *   - a server that takes a request and never answers is given up on.
 *
 * Built where east-c-std has libcurl, on POSIX. Run under ASan/LSan for what
 * each request allocates.
 */
#define _GNU_SOURCE /* strcasestr */
#include <east/east.h>
#include <east/type_of_type.h>
#include <east_std/east_std.h>

#include "../src/std_internal.h"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static int failures = 0;

#define CHECK(cond, ...)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__);                                   \
            fprintf(stderr, __VA_ARGS__);                                                          \
            fprintf(stderr, "\n");                                                                 \
            failures++;                                                                            \
        }                                                                                          \
    } while (0)

/* ------------------------------------------------------------------ */
/*  The server                                                         */
/* ------------------------------------------------------------------ */

static int g_listener = -1;
static int g_port = 0;
static volatile int g_stop = 0;
static pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;
static int g_loop_requests = 0;
static int g_connections = 0; /* taken so far */
static int g_dropped = 0;     /* requests to /drop, which are never answered */
/* What the last request to /echo was: its method, header block and body. */
static char g_echo_method[16];
static char g_echo_headers[8192];
static char g_echo_body[1024];

static void send_all(int fd, const char *data, size_t len)
{
    while (len > 0) {
        ssize_t n = send(fd, data, len, 0);
        if (n <= 0) return;
        data += n;
        len -= (size_t)n;
    }
}

static void respond(int fd, const char *status, const char *headers, const char *body,
                    size_t body_len)
{
    char head[4096];
    int n = snprintf(head, sizeof head,
                     "HTTP/1.1 %s\r\n%sContent-Length: %zu\r\nConnection: close\r\n\r\n", status,
                     headers, body_len);
    send_all(fd, head, (size_t)n);
    send_all(fd, body, body_len);
}

/* Reads one request: its method, path, header block and body. */
static bool read_request(int fd, char *method, char *path, char *headers, size_t headers_cap,
                         char *body, size_t body_cap)
{
    char buf[16384];
    size_t len = 0;
    char *end = NULL;
    while (!end) {
        if (len + 1 >= sizeof buf) return false;
        ssize_t n = recv(fd, buf + len, sizeof buf - 1 - len, 0);
        if (n <= 0) return false;
        len += (size_t)n;
        buf[len] = '\0';
        end = strstr(buf, "\r\n\r\n");
    }
    if (sscanf(buf, "%15s %511s", method, path) != 2) return false;
    char *line_end = strstr(buf, "\r\n");
    size_t head_len = (size_t)(end - (line_end + 2));
    if (head_len >= headers_cap) head_len = headers_cap - 1;
    memcpy(headers, line_end + 2, head_len);
    headers[head_len] = '\0';

    size_t content_length = 0;
    for (char *p = buf; p < end; p++) {
        if (strncasecmp(p, "\r\ncontent-length:", 17) == 0) {
            content_length = (size_t)strtoul(p + 17, NULL, 10);
            break;
        }
    }
    size_t have = len - (size_t)(end + 4 - buf);
    if (content_length >= body_cap) return false;
    memcpy(body, end + 4, have < content_length ? have : content_length);
    while (have < content_length) {
        ssize_t n = recv(fd, body + have, content_length - have, 0);
        if (n <= 0) return false;
        have += (size_t)n;
    }
    body[content_length] = '\0';
    return true;
}

/* Answers one request; false when the connection is then to be closed, which
 * every path but /kept ends with. */
static bool serve(int fd)
{
    char method[16], path[512], headers[8192], body[1024], extra[512];
    if (!read_request(fd, method, path, headers, sizeof headers, body, sizeof body)) return false;

    if (strcmp(path, "/kept") == 0 || strcmp(path, "/kept-once") == 0) {
        static const char kept[] = "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n";
        send_all(fd, kept, sizeof kept - 1);
        return path[5] == '\0'; /* /kept-once closes without having said it would */
    }
    if (strcmp(path, "/drop") == 0) {
        pthread_mutex_lock(&g_lock);
        g_dropped++;
        pthread_mutex_unlock(&g_lock);
        return false;
    }
    if (strcmp(path, "/text") == 0) {
        static const char text[] = "\xEF\xBB\xBFhi\xFF";
        respond(fd, "200 OK",
                "X-A: 1\r\nX-A:  2 \r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\nX-Latin: \xE9\r\n",
                text, sizeof text - 1);
    } else if (strcmp(path, "/bytes") == 0) {
        static const char bytes[] = "\x00\x01\xFE\xFF";
        respond(fd, "200 OK", "", bytes, 4);
    } else if (strcmp(path, "/gzip") == 0) {
        static const char packed[] = "\037\213\010\000\000\000\000\000\000\377\313H\315\311\311W"
                                     "\310@\220\000\200\210\371\345\021\000\000\000";
        bool asked = strcasestr(headers, "accept-encoding: gzip, deflate") != NULL;
        respond(fd, asked ? "200 OK" : "406 Not Acceptable", "Content-Encoding: gzip\r\n", packed,
                sizeof packed - 1);
    } else if (strcmp(path, "/stall") == 0) {
        char byte;
        while (recv(fd, &byte, 1, 0) > 0) {} /* until the client gives up */
    } else if (strcmp(path, "/missing") == 0) {
        respond(fd, "404 Not Found", "", "nope", 4);
    } else if (strcmp(path, "/loop") == 0) {
        pthread_mutex_lock(&g_lock);
        g_loop_requests++;
        pthread_mutex_unlock(&g_lock);
        respond(fd, "302 Found", "Location: /loop\r\n", "", 0);
    } else if (strcmp(path, "/to-ftp") == 0) {
        snprintf(extra, sizeof extra, "Location: ftp://127.0.0.1:%d/x\r\n", g_port);
        respond(fd, "302 Found", extra, "", 0);
    } else if (strcmp(path, "/to-file") == 0) {
        respond(fd, "302 Found", "Location: file:///etc/passwd\r\n", "", 0);
    } else if (strcmp(path, "/cross") == 0) {
        snprintf(extra, sizeof extra, "Location: http://localhost:%d/echo\r\n", g_port);
        respond(fd, "307 Temporary Redirect", extra, "", 0);
    } else if (strcmp(path, "/same") == 0) {
        respond(fd, "307 Temporary Redirect", "Location: /echo\r\n", "", 0);
    } else if (strcmp(path, "/see-other") == 0) {
        respond(fd, "303 See Other", "Location: /echo\r\n", "", 0);
    } else if (strcmp(path, "/moved") == 0) {
        respond(fd, "301 Moved Permanently", "Location: /echo\r\n", "", 0);
    } else if (strcmp(path, "/echo") == 0) {
        pthread_mutex_lock(&g_lock);
        snprintf(g_echo_method, sizeof g_echo_method, "%s", method);
        snprintf(g_echo_headers, sizeof g_echo_headers, "%s", headers);
        snprintf(g_echo_body, sizeof g_echo_body, "%s", body);
        pthread_mutex_unlock(&g_lock);
        respond(fd, "200 OK", "", "echoed", 6);
    } else {
        respond(fd, "500 Internal Server Error", "", "", 0);
    }
    return false;
}

#define MAX_CONNECTIONS 32

/* Takes connections, and a request at a time from whichever has one, until it
 * is stopped. */
static void *server_main(void *arg)
{
    (void)arg;
    struct pollfd fds[1 + MAX_CONNECTIONS] = {{g_listener, POLLIN, 0}};
    nfds_t count = 1;
    while (!g_stop && poll(fds, count, -1) > 0) {
        for (nfds_t i = count; i-- > 1;) {
            if (!fds[i].revents || serve(fds[i].fd)) continue;
            close(fds[i].fd);
            fds[i] = fds[--count];
        }
        if (!fds[0].revents) continue;
        int fd = accept(g_listener, NULL, NULL);
        if (fd < 0) break;
        pthread_mutex_lock(&g_lock);
        g_connections++;
        pthread_mutex_unlock(&g_lock);
        if (count > MAX_CONNECTIONS)
            close(fd);
        else
            fds[count++] = (struct pollfd){fd, POLLIN, 0};
    }
    while (count > 1)
        close(fds[--count].fd);
    return NULL;
}

/* How many of `counter` the server has counted. */
static int counted(const int *counter)
{
    pthread_mutex_lock(&g_lock);
    int n = *counter;
    pthread_mutex_unlock(&g_lock);
    return n;
}

/* Stops the server: the flag, then one connection to wake its accept. */
static void stop_server(pthread_t thread)
{
    g_stop = 1;
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof addr);
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons((uint16_t)g_port);
    if (fd >= 0) {
        if (connect(fd, (struct sockaddr *)&addr, sizeof addr) != 0)
            fprintf(stderr, "the server's accept is not woken: the test ends at its timeout\n");
        close(fd);
    }
    pthread_join(thread, NULL);
    close(g_listener);
}

static bool start_server(pthread_t *thread)
{
    g_listener = socket(AF_INET, SOCK_STREAM, 0);
    if (g_listener < 0) return false;
    int on = 1;
    setsockopt(g_listener, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof addr);
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = 0;
    socklen_t addr_len = sizeof addr;
    if (bind(g_listener, (struct sockaddr *)&addr, sizeof addr) != 0 ||
        listen(g_listener, 16) != 0 ||
        getsockname(g_listener, (struct sockaddr *)&addr, &addr_len) != 0)
        return false;
    g_port = ntohs(addr.sin_port);
    return pthread_create(thread, NULL, server_main, NULL) == 0;
}

/* ------------------------------------------------------------------ */
/*  The client                                                         */
/* ------------------------------------------------------------------ */

static PlatformRegistry *g_platform;

static EvalResult call(const char *name, EastValue **args, size_t num_args)
{
    PlatformFunction *pf = platform_registry_lookup(g_platform, name);
    EvalResult r = pf->fn(args, num_args, pf->input_types, num_args, pf->output_type);
    for (size_t i = 0; i < num_args; i++)
        east_value_release(args[i]);
    return r;
}

static EastValue *url(const char *path)
{
    char text[256];
    snprintf(text, sizeof text, "http://127.0.0.1:%d%s", g_port, path);
    return east_string(text);
}

static bool string_is(EastValue *v, const char *bytes, size_t len)
{
    return v && v->kind == EAST_VAL_STRING && v->data.string.len == len &&
           memcmp(v->data.string.data, bytes, len) == 0;
}

static bool refused_with(EvalResult r, const char *text)
{
    bool ok = r.status == EVAL_ERROR && r.error_message && strstr(r.error_message, text);
    if (!ok)
        fprintf(stderr, "expected an error holding \"%s\", got status %d: %s\n", text,
                (int)r.status, r.error_message ? r.error_message : "");
    if (r.status == EVAL_OK && r.value) east_value_release(r.value);
    eval_result_free(&r);
    return ok;
}

/* A FetchRequestConfig of `method` to `path`, with up to three headers
 * (name, value pairs, NULL-ended) and a body when one is given. */
static EastValue *request(const char *method, const char *path, const char *const *headers,
                          const char *body)
{
    PlatformFunction *pf = platform_registry_lookup(g_platform, "fetch_request");
    EastType *config_type = pf->input_types[0];
    EastType *method_type = config_type->data.struct_.fields[1].type;
    EastType *body_type = config_type->data.struct_.fields[3].type;
    EastValue *dict = east_dict_new(&east_string_type, &east_string_type);
    for (size_t i = 0; headers && headers[i]; i += 2) {
        EastValue *k = east_string(headers[i]), *v = east_string(headers[i + 1]);
        east_dict_set(dict, k, v);
        east_value_release(k);
        east_value_release(v);
    }
    EastValue *b = body ? east_string(body) : NULL;
    EastValue *fields[4] = {url(path), east_variant_new(method, east_null(), method_type), dict,
                            b ? east_variant_new("some", b, body_type)
                              : east_variant_new("none", east_null(), body_type)};
    if (b) east_value_release(b);
    static const char *names[4] = {"url", "method", "headers", "body"};
    return east_struct_new_owned(names, fields, 4, config_type);
}

/* The response field `name`. */
static EastValue *field(EastValue *response, const char *name)
{
    return east_struct_get_field(response, name);
}

/* The response's header `name`, or NULL. */
static EastValue *header(EastValue *response, const char *name)
{
    EastValue *key = east_string(name);
    EastValue *v = east_dict_get(field(response, "headers"), key);
    east_value_release(key);
    return v;
}

/* Whether the last request /echo saw holds header line `line` (any case). */
static bool echo_saw(const char *line)
{
    pthread_mutex_lock(&g_lock);
    bool saw = strcasestr(g_echo_headers, line) != NULL;
    pthread_mutex_unlock(&g_lock);
    return saw;
}

static void test_text_and_headers(void)
{
    EvalResult r = call("fetch_get", (EastValue *[]){url("/text")}, 1);
    CHECK(r.status == EVAL_OK && string_is(r.value, "hi\xEF\xBF\xBD", 5),
          "fetch_get decodes its body otherwise: %s", r.error_message ? r.error_message : "");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);

    r = call("fetch_get_bytes", (EastValue *[]){url("/bytes")}, 1);
    CHECK(r.status == EVAL_OK && r.value->data.blob.len == 4 &&
              memcmp(r.value->data.blob.data, "\x00\x01\xFE\xFF", 4) == 0,
          "fetch_get_bytes returns other bytes");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);

    r = call("fetch_request", (EastValue *[]){request("GET", "/text", NULL, NULL)}, 1);
    CHECK(r.status == EVAL_OK, "fetch_request /text: %s", r.error_message ? r.error_message : "");
    if (r.status == EVAL_OK) {
        EastValue *resp = r.value;
        CHECK(field(resp, "status")->data.integer == 200, "status");
        CHECK(string_is(field(resp, "statusText"), "OK", 2), "statusText");
        CHECK(field(resp, "ok")->data.boolean, "ok");
        CHECK(string_is(field(resp, "body"), "hi\xEF\xBF\xBD", 5), "body");
        CHECK(string_is(header(resp, "x-a"), "1, 2", 4), "a repeated header's values joined");
        CHECK(string_is(header(resp, "set-cookie"), "b=2", 3), "set-cookie keeps its last value");
        CHECK(string_is(header(resp, "x-latin"), "\xC3\xA9", 2), "a header read as Latin-1");
        east_value_release(resp);
    }
    eval_result_free(&r);
}

static void test_statuses(void)
{
    CHECK(
        refused_with(call("fetch_get", (EastValue *[]){url("/missing")}, 1), "HTTP 404: Not Found"),
        "fetch_get of a 404");
    CHECK(refused_with(call("fetch_post", (EastValue *[]){url("/missing"), east_string("x")}, 2),
                       "HTTP 404: Not Found"),
          "fetch_post of a 404");
    EvalResult r =
        call("fetch_request", (EastValue *[]){request("GET", "/missing", NULL, NULL)}, 1);
    CHECK(r.status == EVAL_OK, "fetch_request of a 404 is returned");
    if (r.status == EVAL_OK) {
        CHECK(field(r.value, "status")->data.integer == 404, "status 404");
        CHECK(string_is(field(r.value, "statusText"), "Not Found", 9), "statusText Not Found");
        CHECK(!field(r.value, "ok")->data.boolean, "not ok");
        CHECK(string_is(field(r.value, "body"), "nope", 4), "the 404's body");
        east_value_release(r.value);
    }
    eval_result_free(&r);
}

static void test_redirect_bounds(void)
{
    pthread_mutex_lock(&g_lock);
    g_loop_requests = 0;
    pthread_mutex_unlock(&g_lock);
    CHECK(refused_with(call("fetch_get", (EastValue *[]){url("/loop")}, 1),
                       "redirect count exceeded"),
          "a redirect loop");
    pthread_mutex_lock(&g_lock);
    int loops = g_loop_requests;
    pthread_mutex_unlock(&g_lock);
    CHECK(loops == 21, "a redirect loop was requested %d times, not 1 + 20", loops);

    CHECK(refused_with(call("fetch_get", (EastValue *[]){url("/to-ftp")}, 1),
                       "and only http and https URLs are fetched, not ftp"),
          "a redirect to ftp:");
    CHECK(refused_with(
              call("fetch_request", (EastValue *[]){request("GET", "/to-file", NULL, NULL)}, 1),
              "and only http and https URLs are fetched, not file"),
          "a redirect to file:");
}

static void test_redirect_headers(void)
{
    static const char *const credentials[] = {
        "Authorization", "Bearer secret", "Cookie", "session=1", "X-Custom", "kept", NULL};
    EvalResult r =
        call("fetch_request", (EastValue *[]){request("GET", "/cross", credentials, NULL)}, 1);
    CHECK(r.status == EVAL_OK, "a redirect to another origin: %s",
          r.error_message ? r.error_message : "");
    CHECK(!echo_saw("authorization:"), "Authorization went to another origin");
    CHECK(!echo_saw("cookie:"), "Cookie went to another origin");
    CHECK(echo_saw("x-custom: kept"), "X-Custom was dropped");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);

    r = call("fetch_request", (EastValue *[]){request("GET", "/same", credentials, NULL)}, 1);
    CHECK(r.status == EVAL_OK, "a redirect to the same origin");
    CHECK(echo_saw("authorization: Bearer secret"), "Authorization dropped within an origin");
    CHECK(echo_saw("cookie: session=1"), "Cookie dropped within an origin");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
}

static void test_redirect_methods(void)
{
    static const char *const typed[] = {"Content-Type", "application/json", NULL};
    EvalResult r =
        call("fetch_request", (EastValue *[]){request("POST", "/see-other", typed, "{}")}, 1);
    CHECK(r.status == EVAL_OK, "a 303 after a POST");
    CHECK(strcmp(g_echo_method, "GET") == 0, "a 303 was followed with %s", g_echo_method);
    CHECK(g_echo_body[0] == '\0' && !echo_saw("content-type:"),
          "a 303 was followed with the body or its type");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);

    r = call("fetch_post", (EastValue *[]){url("/moved"), east_string("payload")}, 2);
    CHECK(r.status == EVAL_OK && strcmp(g_echo_method, "GET") == 0,
          "a 301 after a POST was followed with %s", g_echo_method);
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);

    r = call("fetch_request", (EastValue *[]){request("PUT", "/same", NULL, "payload")}, 1);
    CHECK(r.status == EVAL_OK && strcmp(g_echo_method, "PUT") == 0 &&
              strcmp(g_echo_body, "payload") == 0,
          "a 307 was followed with %s and body \"%s\"", g_echo_method, g_echo_body);
    CHECK(echo_saw("content-type: text/plain;charset=UTF-8"),
          "a body with no type of its own went as another type");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
}

static void test_codings(void)
{
    EvalResult r = call("fetch_get", (EastValue *[]){url("/gzip")}, 1);
    CHECK(r.status == EVAL_OK && string_is(r.value, "hello hello hello", 17), "a gzip body: %s",
          r.error_message ? r.error_message : "not unpacked");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
}

/* What says how a request is framed: sent as the body has it, or refused
 * before anything is sent. */
static void test_framing(void)
{
    static const struct {
        const char *name, *value, *body, *says;
    } refused[] = {
        {"Content-Length", "1", "long", "does not match content-length header"},
        {"Content-Length", "9", "long", "does not match content-length header"},
        {"Content-Length", "-1", "long", "invalid content-length header"},
        {"Content-Length", "x", "long", "invalid content-length header"},
        {"Content-Length", "", "long", "invalid content-length header"},
        {"Transfer-Encoding", "chunked", "long", "invalid transfer-encoding header"},
        {"Upgrade", "h2c", NULL, "invalid upgrade header"},
        {"Keep-Alive", "5", NULL, "invalid keep-alive header"},
        {"Connection", "x-a", NULL, "invalid connection header"},
        {"Expect", "100-continue", "long", "expect header not supported"},
    };
    for (size_t i = 0; i < sizeof refused / sizeof refused[0]; i++) {
        const char *const headers[] = {refused[i].name, refused[i].value, NULL};
        CHECK(refused_with(call("fetch_request",
                                (EastValue *[]){request("POST", "/echo", headers, refused[i].body)},
                                1),
                           refused[i].says),
              "%s: %s", refused[i].name, refused[i].value);
    }
    static const char *const given[] = {"Content-Length", "04", NULL};
    EvalResult r =
        call("fetch_request", (EastValue *[]){request("POST", "/echo", given, "long")}, 1);
    CHECK(r.status == EVAL_OK && strcmp(g_echo_body, "long") == 0 &&
              echo_saw("content-length: 4") && !echo_saw("content-length: 04"),
          "the body's own Content-Length: %s", r.error_message ? r.error_message : g_echo_headers);
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);

    static const char *const methods[] = {"POST", "PUT", "PATCH"};
    for (size_t i = 0; i < 3; i++) {
        r = call("fetch_request", (EastValue *[]){request(methods[i], "/echo", NULL, NULL)}, 1);
        CHECK(r.status == EVAL_OK && echo_saw("content-length: 0") && !echo_saw("content-type"),
              "a %s with no body: %s", methods[i],
              r.error_message ? r.error_message : g_echo_headers);
        if (r.status == EVAL_OK) east_value_release(r.value);
        eval_result_free(&r);
    }
}

/* Whether the last request /echo saw holds header line `line` alone: once, and
 * whole. */
static bool echo_saw_line(const char *line)
{
    pthread_mutex_lock(&g_lock);
    size_t len = strlen(line);
    int saw = 0;
    for (const char *at = g_echo_headers; (at = strcasestr(at, line)) != NULL; at += len)
        if ((at == g_echo_headers || at[-1] == '\n') && (at[len] == '\r' || at[len] == '\0')) saw++;
    pthread_mutex_unlock(&g_lock);
    return saw == 1;
}

/* Makes the request, which must be answered with a 200. */
static void fetched(const char *method, const char *path, const char *const *headers)
{
    EvalResult r = call("fetch_request", (EastValue *[]){request(method, path, headers, NULL)}, 1);
    CHECK(r.status == EVAL_OK && field(r.value, "status")->data.integer == 200, "%s %s: %s", method,
          path, r.error_message ? r.error_message : "not a 200");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
}

/* What Node's fetch says of itself, read off its wire: the first four where the
 * program gives none, the last whatever it gives. */
static void test_what_a_request_says(void)
{
    fetched("GET", "/echo", NULL);
    CHECK(echo_saw_line("user-agent: node") && echo_saw_line("accept: */*") &&
              echo_saw_line("accept-language: *") &&
              echo_saw_line("accept-encoding: gzip, deflate") &&
              echo_saw_line("sec-fetch-mode: cors"),
          "a request that names no header went with\n%s", g_echo_headers);

    static const char *const given[] = {"User-Agent", "mine",           "Accept-Language",
                                        "fr",         "Sec-Fetch-Mode", "navigate",
                                        "Accept",     "text/csv",       NULL};
    fetched("GET", "/echo", given);
    CHECK(echo_saw_line("user-agent: mine") && echo_saw_line("accept: text/csv") &&
              echo_saw_line("accept-language: fr") && echo_saw_line("sec-fetch-mode: cors") &&
              !echo_saw("node") && !echo_saw("navigate"),
          "a request that names them went with\n%s", g_echo_headers);
}

static void test_connections(void)
{
    fetched("GET", "/kept", NULL);
    int before = counted(&g_connections);
    for (int i = 0; i < 5; i++)
        fetched(i % 2 ? "HEAD" : "GET", "/kept", NULL);
    CHECK(counted(&g_connections) == before, "5 requests more to one server opened %d connections",
          counted(&g_connections) - before);

    /* One the server closed without a word is not what the next one fails by. */
    fetched("GET", "/kept-once", NULL);
    fetched("GET", "/kept", NULL);

    static const char *const methods[] = {"POST", "PUT", "PATCH", "DELETE", "OPTIONS"};
    before = counted(&g_connections);
    for (size_t i = 0; i < 5; i++)
        fetched(methods[i], "/kept", NULL);
    CHECK(counted(&g_connections) == before + 5, "5 requests that are no GET opened %d connections",
          counted(&g_connections) - before);

    /* libcurl sends a request again when a kept connection closes unanswered:
     * an order would be placed twice. */
    fetched("GET", "/kept", NULL);
    CHECK(refused_with(call("fetch_post", (EastValue *[]){url("/drop"), east_string("order")}, 2),
                       "Failed to post to"),
          "a POST that is never answered");
    CHECK(counted(&g_dropped) == 1, "a POST that is never answered was sent %d times",
          counted(&g_dropped));

    /* A worker (parallel.c forks them) shares no connection with what forked
     * it, or each would read the other's answers. */
    fetched("GET", "/kept", NULL);
    before = counted(&g_connections);
    pid_t pid = fork();
    if (pid == 0) {
        failures = 0;
        fetched("GET", "/kept", NULL);
        _exit(failures ? 1 : 0);
    }
    int status = 0;
    CHECK(pid > 0 && waitpid(pid, &status, 0) == pid && WIFEXITED(status) &&
              WEXITSTATUS(status) == 0,
          "a forked worker's request");
    CHECK(counted(&g_connections) == before + 1, "a forked worker opened %d connections",
          counted(&g_connections) - before);
    fetched("GET", "/kept", NULL);
    CHECK(counted(&g_connections) == before + 1, "a worker took its parent's connection with it");
}

/* A port of the loopback address no one listens on. */
static int free_port(void)
{
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof addr);
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    socklen_t len = sizeof addr;
    int port = 0;
    if (bind(fd, (struct sockaddr *)&addr, sizeof addr) == 0 &&
        getsockname(fd, (struct sockaddr *)&addr, &len) == 0)
        port = ntohs(addr.sin_port);
    close(fd);
    return port;
}

/* Whether something takes connections on `port`, waited for up to 5 seconds. */
static bool listening(int port)
{
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof addr);
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons((uint16_t)port);
    for (int tick = 0; tick < 500; tick++) {
        int fd = socket(AF_INET, SOCK_STREAM, 0);
        bool up = connect(fd, (struct sockaddr *)&addr, sizeof addr) == 0;
        close(fd);
        if (up) return true;
        struct timespec pause = {0, 10 * 1000 * 1000};
        nanosleep(&pause, NULL);
    }
    return false;
}

/* A server whose certificate no system trusts, made for the test. */
static void test_certificates(void)
{
    static const char config[] = "[req]\nprompt = no\ndistinguished_name = name\n"
                                 "x509_extensions = of\n[name]\nCN = localhost\n[of]\n"
                                 "subjectAltName = DNS:localhost\n"
                                 "basicConstraints = critical, CA:true\n";
    if (system("openssl version > /dev/null 2>&1") != 0) {
        printf("test_fetch: certificates are not held: this machine has no openssl command\n");
        return;
    }
    char dir[] = "fetch_tls_XXXXXX", cnf[64], key[64], cert[64], none[64], cmd[512];
    CHECK(mkdtemp(dir) != NULL, "a scratch directory");
    snprintf(cnf, sizeof cnf, "%s/req.cnf", dir);
    snprintf(key, sizeof key, "%s/key.pem", dir);
    snprintf(cert, sizeof cert, "%s/cert.pem", dir);
    snprintf(none, sizeof none, "%s/none.pem", dir);
    FILE *f = east_fopen_write(cnf, "w");
    CHECK(f && fputs(config, f) >= 0 && fclose(f) == 0, "the certificate's request");
    snprintf(cmd, sizeof cmd,
             "openssl req -x509 -newkey rsa:2048 -nodes -days 2 -config %s -keyout %s -out %s "
             "> /dev/null 2>&1",
             cnf, key, cert);
    CHECK(system(cmd) == 0, "a certificate cannot be made: %s", cmd);

    int port = free_port();
    char accept_at[16];
    snprintf(accept_at, sizeof accept_at, "%d", port);
    pid_t pid = fork();
    if (pid == 0) {
        if (!freopen("/dev/null", "w", stdout) || !freopen("/dev/null", "w", stderr)) _exit(126);
        execlp("openssl", "openssl", "s_server", "-accept", accept_at, "-cert", cert, "-key", key,
               "-www", (char *)NULL);
        _exit(127);
    }
    CHECK(pid > 0 && listening(port), "the server with a certificate does not start");

    char where[64];
    snprintf(where, sizeof where, "https://localhost:%d/", port);
    CHECK(refused_with(call("fetch_get", (EastValue *[]){east_string(where)}, 1), "certificate"),
          "a server no certificate vouches for");
    setenv("NODE_EXTRA_CA_CERTS", none, 1);
    CHECK(refused_with(call("fetch_get", (EastValue *[]){east_string(where)}, 1), none),
          "certificates that are not there");
    setenv("NODE_EXTRA_CA_CERTS", cert, 1);
    for (int i = 0; i < 2; i++) {
        EvalResult r = call("fetch_get", (EastValue *[]){east_string(where)}, 1);
        CHECK(r.status == EVAL_OK, "a server the extra certificates vouch for: %s",
              r.error_message ? r.error_message : "");
        if (r.status == EVAL_OK) east_value_release(r.value);
        eval_result_free(&r);
    }
    unsetenv("NODE_EXTRA_CA_CERTS");
    CHECK(refused_with(call("fetch_get", (EastValue *[]){east_string(where)}, 1), "certificate"),
          "the extra certificates outlived their variable");

    if (pid > 0) {
        kill(pid, SIGKILL);
        waitpid(pid, NULL, 0);
    }
    remove(cnf);
    remove(key);
    remove(cert);
    rmdir(dir);
}

static void test_a_silent_server(void)
{
    CHECK(east_std_fetch_idle_seconds == 300, "a request is given %ld seconds of silence",
          east_std_fetch_idle_seconds);
    east_std_fetch_idle_seconds = 1;
    CHECK(refused_with(call("fetch_get", (EastValue *[]){url("/stall")}, 1), "Failed to fetch"),
          "a server that never answers");
    east_std_fetch_idle_seconds = 300;
}

int main(void)
{
    east_type_of_type_init();
    pthread_t server;
    if (!start_server(&server)) {
        fprintf(stderr, "the server cannot be started\n");
        return 1;
    }
    g_platform = platform_registry_new();
    east_std_register_all(g_platform);

    test_text_and_headers();
    test_statuses();
    test_redirect_bounds();
    test_redirect_headers();
    test_redirect_methods();
    test_codings();
    test_framing();
    test_what_a_request_says();
    test_connections();
    test_certificates();
    test_a_silent_server();

    platform_registry_release(g_platform);
    stop_server(server);
    east_type_registry_clear();
    if (failures) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("test_fetch: OK\n");
    return 0;
}
