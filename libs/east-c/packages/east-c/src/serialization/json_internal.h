/*
 * What the JSON codec and the JSON Schema emitter share (json.c,
 * json_schema.c): the text builder, a JSON string's escaping, and the one rule
 * for how an Option is written. Private to east-c.
 */
#ifndef EAST_JSON_INTERNAL_H
#define EAST_JSON_INTERNAL_H

#include "east/checked.h"
#include "east/types.h"

#include <stdbool.h>
#include <stddef.h>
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

static inline StrBuf strbuf_new(size_t initial_cap)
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

static inline void strbuf_fail(StrBuf *sb)
{
    sb->failed = true;
    sb->len = 0;
    sb->cap = 0;
}

/* Room for `needed` more bytes and the terminator, growing through east_grow;
 * false, the builder failed, when it cannot be had. */
static inline bool strbuf_grow(StrBuf *sb, size_t needed)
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

static inline void strbuf_append(StrBuf *sb, const char *str, size_t len)
{
    if (len == 0 || !strbuf_room(sb, len)) return;
    memcpy(sb->data + sb->len, str, len);
    sb->len += len;
    sb->data[sb->len] = '\0';
}

static inline void strbuf_append_str(StrBuf *sb, const char *str)
{
    strbuf_append(sb, str, strlen(str));
}

static inline void strbuf_append_char(StrBuf *sb, char c)
{
    if (!strbuf_room(sb, 1)) return;
    sb->data[sb->len++] = c;
    sb->data[sb->len] = '\0';
}

/* The text built, which the caller owns — or NULL, the buffer freed, when the
 * builder failed. */
static inline char *strbuf_finish(StrBuf *sb)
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
static inline void strbuf_append_json_string(StrBuf *sb, const char *str, size_t len)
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
/*  Option: the one type-directed choice of form                       */
/* ================================================================== */

/* Whether `type` is the exact Option shape — Variant { none: Null, some: T }.
 * Cases are sorted, so none is at 0 and some at 1; a `none` carrying anything
 * but Null could not be written as a bare null, so its type is checked too. */
static inline bool json_is_option_type(const EastType *type)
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
static inline EastType *json_flat_option_payload(EastType *type)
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

#endif /* EAST_JSON_INTERNAL_H */
