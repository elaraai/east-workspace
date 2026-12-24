/*
 * Text that grows as it is written, always terminated. Private to east-c.
 */
#ifndef EAST_TEXT_BUF_H
#define EAST_TEXT_BUF_H

#include "east/arena.h"
#include "east/checked.h"

#include <stdbool.h>
#include <stddef.h>
#include <string.h>

/* Zeroed, it is empty. */
typedef struct {
    char *data; /* NULL until something is written */
    size_t len;
    size_t cap;
} TextBuf;

/* Appends `n` bytes; false, the text as it was, when it cannot grow. */
static inline bool text_buf_append(TextBuf *b, const char *s, size_t n)
{
    size_t need;
    if (!east_size_add(b->len, n, &need) || !east_size_add(need, 1, &need)) return false;
    if (need > b->cap) {
        void *grown = b->data;
        if (!east_grow(&grown, &b->cap, need < 256 ? 256 : need, 1)) return false;
        b->data = grown;
    }
    if (n > 0) memcpy(b->data + b->len, s, n);
    b->len += n;
    b->data[b->len] = '\0';
    return true;
}

/* Cuts it to its first `len` bytes. */
static inline void text_buf_cut(TextBuf *b, size_t len)
{
    b->len = len;
    if (b->data) b->data[len] = '\0';
}

static inline void text_buf_free(TextBuf *b)
{
    east_free(b->data);
    b->data = NULL;
    b->len = 0;
    b->cap = 0;
}

#endif /* EAST_TEXT_BUF_H */
