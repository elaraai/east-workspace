/*
 * What an HTTP request and its answer are made of, apart from sending them:
 * the URL as the Node platform's fetch reads one, and a body unpacked from
 * the codings it was sent in. Nothing here needs libcurl, so every build has
 * the same.
 */
#ifndef EAST_STD_HTTP_MESSAGE_H
#define EAST_STD_HTTP_MESSAGE_H

#include <stdbool.h>
#include <stddef.h>

/* Growable bytes, freed with http_buf_free. */
typedef struct {
    char *data;
    size_t len;
    size_t cap;
} HttpBuf;

/* Appends n bytes; false, the buffer as it was, when memory cannot be had. */
bool http_buf_append(HttpBuf *b, const void *p, size_t n);
void http_buf_free(HttpBuf *b);

/* The http or https URL that `text` names, written out as Node's URL does it
 * (the WHATWG rules for these two schemes): white space around it and line
 * breaks inside it left out, any number of slashes of either kind before the
 * host, the host in lower case, `.` and `..` resolved, what a path or a query
 * cannot hold escaped, and no fragment. C text for east_free.
 *
 * NULL when it is refused, the reason in *refusal (for east_free; NULL when
 * memory cannot be had): it is no URL, its scheme is another, or it holds a
 * user or a password. `shown` is the URL as a message names it. */
char *http_url(const char *text, size_t len, const char *shown, char **refusal);

/* Whether the `len` bytes at `a` are the ASCII text `b`, in any case. */
bool http_same_text(const char *a, size_t len, const char *b);

/* Unpacks `body` from `codings`, a Content-Encoding header's value: gzip and
 * deflate, in the order they were put on. With a coding neither Node nor this
 * knows the body stays as it came, as Node leaves it. False when it cannot be
 * unpacked, the reason in *refusal as above. */
bool http_unpack(HttpBuf *body, const char *codings, size_t len, char **refusal);

#endif /* EAST_STD_HTTP_MESSAGE_H */
