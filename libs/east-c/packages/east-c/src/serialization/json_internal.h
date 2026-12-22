/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* Internal helpers shared between json.c and json_schema.c:
 * - Dynamic string buffer with JSON string escaping
 * - East JSON Option flattening rule (Option<T> flat unless T can encode as null)
 */
#ifndef EAST_SERIALIZATION_JSON_INTERNAL_H
#define EAST_SERIALIZATION_JSON_INTERNAL_H

#include "east/types.h"

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    char *data;
    size_t len;
    size_t cap;
    bool oom;
} EastJsonStrBuf;

static inline EastJsonStrBuf east_jsb_new(size_t initial_cap)
{
    EastJsonStrBuf sb;
    sb.cap = (initial_cap > 0) ? initial_cap : 256;
    sb.data = (char *)malloc(sb.cap);
    sb.len = 0;
    sb.oom = (sb.data == NULL);
    if (sb.data) sb.data[0] = '\0';
    return sb;
}

static inline void east_jsb_free(EastJsonStrBuf *sb)
{
    free(sb->data);
    sb->data = NULL;
    sb->len = 0;
    sb->cap = 0;
}

static inline bool east_jsb_ensure(EastJsonStrBuf *sb, size_t needed)
{
    if (sb->oom) return false;
    if (needed > SIZE_MAX - sb->len - 1) {
        sb->oom = true;
        return false;
    }
    size_t required = sb->len + needed + 1;
    if (required <= sb->cap) return true;
    size_t new_cap = sb->cap ? sb->cap * 2 : 256;
    while (new_cap < required) {
        if (new_cap > SIZE_MAX / 2) {
            new_cap = required;
            break;
        }
        new_cap *= 2;
    }
    char *nd = (char *)realloc(sb->data, new_cap);
    if (!nd) {
        sb->oom = true;
        return false;
    }
    sb->data = nd;
    sb->cap = new_cap;
    return true;
}

static inline void east_jsb_append(EastJsonStrBuf *sb, const char *str, size_t len)
{
    if (len == 0 || !east_jsb_ensure(sb, len)) return;
    memcpy(sb->data + sb->len, str, len);
    sb->len += len;
    sb->data[sb->len] = '\0';
}

static inline void east_jsb_append_str(EastJsonStrBuf *sb, const char *str)
{
    east_jsb_append(sb, str, strlen(str));
}

static inline void east_jsb_append_char(EastJsonStrBuf *sb, char c)
{
    if (!east_jsb_ensure(sb, 1)) return;
    sb->data[sb->len++] = c;
    sb->data[sb->len] = '\0';
}

static inline void east_jsb_append_json_string(EastJsonStrBuf *sb, const char *str, size_t len)
{
    east_jsb_append_char(sb, '"');
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)str[i];
        switch (c) {
        case '"':
            east_jsb_append_str(sb, "\\\"");
            break;
        case '\\':
            east_jsb_append_str(sb, "\\\\");
            break;
        case '\b':
            east_jsb_append_str(sb, "\\b");
            break;
        case '\f':
            east_jsb_append_str(sb, "\\f");
            break;
        case '\n':
            east_jsb_append_str(sb, "\\n");
            break;
        case '\r':
            east_jsb_append_str(sb, "\\r");
            break;
        case '\t':
            east_jsb_append_str(sb, "\\t");
            break;
        default:
            if (c < 0x20) {
                char esc[8];
                snprintf(esc, sizeof(esc), "\\u%04x", c);
                east_jsb_append_str(sb, esc);
            } else {
                east_jsb_append_char(sb, (char)c);
            }
            break;
        }
    }
    east_jsb_append_char(sb, '"');
}

/* Whether `type` is Option<T> = Variant { none: Null, some: T }. */
static inline bool east_json_is_option_type(const EastType *type)
{
    if (!type || type->kind != EAST_TYPE_VARIANT || type->data.variant.num_cases != 2) return false;
    const EastTypeField *cases = type->data.variant.cases;
    return strcmp(cases[0].name, "none") == 0 && cases[0].type &&
           cases[0].type->kind == EAST_TYPE_NULL && strcmp(cases[1].name, "some") == 0;
}

/* Payload type of a flat-encoded Option, or NULL when kept tagged (Option<Null>,
 * Option<Option<T>>). */
static inline EastType *east_json_flat_option_payload(EastType *type)
{
    if (!east_json_is_option_type(type)) return NULL;
    EastType *payload = type->data.variant.cases[1].type;
    EastType *inner = payload;
    for (int hops = 0; inner && inner->kind == EAST_TYPE_RECURSIVE && hops < 64; hops++) {
        if (!inner->data.recursive.node) return NULL;
        inner = inner->data.recursive.node;
    }
    if (!inner || inner->kind == EAST_TYPE_NULL || east_json_is_option_type(inner)) return NULL;
    return payload;
}

#endif
