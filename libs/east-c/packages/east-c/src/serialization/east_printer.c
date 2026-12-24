/*
 * Printer for East text format.
 *
 * Type-driven printing: the type guides how values are printed.
 *
 * east_print_value(value, type) -> char*  (allocated string; NULL when the
 *                                          value cannot be printed whole)
 * east_print_type(type) -> char*          (allocated string)
 */

#include "east/arena.h"
#include "east/checked.h"
#include "east/eval_result.h"
#include "east/serialization.h"
#include "east/types.h"
#include "east/values.h"
#include "east_text.h"
#include "nesting.h"
#include "value_kind.h"

#include <ctype.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ================================================================== */
/*  String builder                                                     */
/* ================================================================== */

typedef struct {
    char *data;
    size_t len;
    size_t cap;  /* 0 once the builder has failed */
    bool failed; /* a grow failed: the text cannot be had whole */
} PBuf;

static PBuf pbuf_new(size_t initial_cap)
{
    PBuf sb;
    size_t want = (initial_cap > 0) ? initial_cap : 256;
    sb.data = malloc(want);
    sb.len = 0;
    sb.cap = sb.data ? want : 0;
    sb.failed = !sb.data;
    if (sb.data)
        sb.data[0] = '\0';
    else
        east_memory_refuse();
    return sb;
}

/* Grows the buffer to take `needed` more bytes and the terminator. One that
 * cannot grow has failed for good: its capacity drops to 0, which sends every
 * later append here to be refused, so the text never goes on past a hole in
 * it. The printer reads the failure once, at the end; that it was memory is
 * noted (east/arena.h), for whoever tells of it. */
static bool pbuf_grow(PBuf *sb, size_t needed)
{
    size_t required, new_cap;
    if (sb->failed || !east_size_add(sb->len, needed, &required) ||
        !east_size_add(required, 1, &required))
        goto failed;
    if (!east_size_mul(sb->cap, 2, &new_cap)) new_cap = required;
    if (new_cap < required) new_cap = required;
    char *nd = realloc(sb->data, new_cap);
    if (!nd) goto failed;
    sb->data = nd;
    sb->cap = new_cap;
    return true;
failed:
    if (!sb->failed) east_memory_refuse();
    sb->failed = true;
    sb->cap = 0;
    return false;
}

/* Room for `needed` more bytes and the terminator; false, nothing to be
 * written, once the buffer has failed. */
static inline bool pbuf_ensure(PBuf *sb, size_t needed)
{
    return sb->len + needed < sb->cap || pbuf_grow(sb, needed);
}

static void pbuf_append(PBuf *sb, const char *str, size_t len)
{
    if (len == 0) return;
    if (!pbuf_ensure(sb, len)) return;
    memcpy(sb->data + sb->len, str, len);
    sb->len += len;
    sb->data[sb->len] = '\0';
}

static void pbuf_append_str(PBuf *sb, const char *str)
{
    pbuf_append(sb, str, strlen(str));
}

static void pbuf_append_char(PBuf *sb, char c)
{
    if (!pbuf_ensure(sb, 1)) return;
    sb->data[sb->len++] = c;
    sb->data[sb->len] = '\0';
}

/* The text built when `ok` and the buffer never failed; otherwise NULL, the
 * buffer freed. */
static char *pbuf_finish(PBuf *sb, bool ok)
{
    if (ok && !sb->failed) return sb->data;
    free(sb->data);
    sb->data = NULL;
    return NULL;
}

/* ================================================================== */
/*  Identifier escaping                                                */
/* ================================================================== */

static bool needs_escaping(const char *id)
{
    if (!id || !id[0]) return true;
    if (!isalpha((unsigned char)id[0]) && id[0] != '_') return true;
    for (size_t i = 1; id[i]; i++) {
        if (!isalnum((unsigned char)id[i]) && id[i] != '_') return true;
    }
    return false;
}

/* An identifier that is no plain one is quoted in backticks, each `\` and
 * backtick in it escaped: the only escapes the grammar reads, as the
 * TypeScript printer writes them. */
static void pbuf_append_identifier(PBuf *sb, const char *id)
{
    if (needs_escaping(id)) {
        pbuf_append_char(sb, '`');
        for (size_t i = 0; id[i]; i++) {
            if (id[i] == '\\' || id[i] == '`') pbuf_append_char(sb, '\\');
            pbuf_append_char(sb, id[i]);
        }
        pbuf_append_char(sb, '`');
    } else {
        pbuf_append_str(sb, id);
    }
}

/* ================================================================== */
/*  Path components (east_text.h)                                      */
/* ================================================================== */

size_t east_text_name_len(const char *name)
{
    size_t n = strlen(name);
    if (!needs_escaping(name)) return 1 + n;
    size_t len = 3 + n; /* the `.` and the two backticks */
    for (size_t i = 0; i < n; i++)
        if (name[i] == '\\' || name[i] == '`') len++;
    return len;
}

void east_text_name_write(char *out, const char *name)
{
    /* Spelled as pbuf_append_identifier spells a field or case name */
    *out++ = '.';
    if (!needs_escaping(name)) {
        size_t n = strlen(name);
        memcpy(out, name, n + 1);
        return;
    }
    *out++ = '`';
    for (; *name; name++) {
        if (*name == '\\' || *name == '`') *out++ = '\\';
        *out++ = *name;
    }
    *out++ = '`';
    *out = '\0';
}

/* A node of `len` bytes of text below `parent`, its text to be written by the
 * caller. */
static EastPathNode *path_new(EastPathNode *parent, size_t len)
{
    size_t bytes;
    if (!east_size_add(sizeof(EastPathNode) + 1, len, &bytes)) return NULL;
    EastPathNode *node = malloc(bytes);
    if (!node) {
        east_memory_refuse();
        return NULL;
    }
    node->parent = parent;
    east_path_retain(parent);
    node->refs = 1;
    node->depth = parent ? parent->depth + 1 : 1;
    node->len = len;
    node->text[len] = '\0';
    return node;
}

EastPathNode *east_path_index(EastPathNode *parent, size_t index)
{
    char buf[24];
    int n = snprintf(buf, sizeof(buf), "[%zu]", index);
    EastPathNode *node = path_new(parent, (size_t)n);
    if (node) memcpy(node->text, buf, (size_t)n);
    return node;
}

EastPathNode *east_path_name(EastPathNode *parent, const char *name)
{
    EastPathNode *node = path_new(parent, east_text_name_len(name));
    if (node) east_text_name_write(node->text, name);
    return node;
}

EastPathNode *east_path_key(EastPathNode *parent, const char *key, size_t len)
{
    size_t total;
    if (!east_size_add(len, 2, &total)) return NULL;
    EastPathNode *node = path_new(parent, total);
    if (node) {
        node->text[0] = '[';
        if (len > 0) memcpy(node->text + 1, key, len);
        node->text[len + 1] = ']';
    }
    return node;
}

EastPathNode *east_path_ref(EastPathNode *parent)
{
    EastPathNode *node = path_new(parent, 2);
    if (node) memcpy(node->text, "[]", 2);
    return node;
}

void east_path_release(EastPathNode *node)
{
    while (node && --node->refs == 0) {
        EastPathNode *parent = node->parent;
        free(node);
        node = parent;
    }
}

/* ================================================================== */
/*  Alias tracking context                                             */
/* ================================================================== */

typedef struct {
    EastValue *ptr;     /* the container, by identity */
    EastPathNode *path; /* where it was printed: a reference held; NULL the root */
} RefEntry;

/* Hash map for O(1) container lookup: pointer -> index in refs array */
typedef struct {
    uintptr_t key; /* 0 = empty */
    size_t index;
} PrintRefSlot;

typedef struct {
    RefEntry *refs;
    size_t ref_count;
    size_t ref_cap;
    PrintRefSlot *map; /* hash map slots; NULL until the first container */
    size_t map_cap;    /* a power of two, or 0 */
    EastPathNode *top; /* the current path's last step; NULL at the root */
} PrintContext;

/* Steps the current path down to `node`, made one step below it; false for
 * a node there was no memory for. */
static bool ctx_push(PrintContext *ctx, EastPathNode *node)
{
    if (!node) return false;
    ctx->top = node;
    return true;
}

static void ctx_pop(PrintContext *ctx)
{
    EastPathNode *node = ctx->top;
    ctx->top = node->parent;
    east_path_release(node);
}

static inline size_t print_hash_ptr(uintptr_t p)
{
    uint64_t x = (uint64_t)p;
    x ^= x >> 33;
    x *= 0xff51afd7ed558ccdULL;
    x ^= x >> 33;
    return (size_t)x;
}

/* Doubles the map, or makes its first 32 slots; false when out of memory,
 * the map as it was. */
static bool ctx_map_grow(PrintContext *ctx)
{
    size_t new_cap = 32;
    if (ctx->map && !east_size_mul(ctx->map_cap, 2, &new_cap)) return false;
    PrintRefSlot *map = east_calloc_array(new_cap, sizeof(PrintRefSlot));
    if (!map) return false;
    size_t mask = new_cap - 1;
    for (size_t i = 0; ctx->map && i < ctx->map_cap; i++) {
        if (ctx->map[i].key == 0) continue;
        size_t h = print_hash_ptr(ctx->map[i].key) & mask;
        while (map[h].key != 0)
            h = (h + 1) & mask;
        map[h] = ctx->map[i];
    }
    free(ctx->map);
    ctx->map = map;
    ctx->map_cap = new_cap;
    return true;
}

/* Registers a container as printed at the current path; false when out of
 * memory. The map is kept at most 70% full, so a probe always ends. */
static bool ctx_register(PrintContext *ctx, EastValue *ptr)
{
    if (ctx->ref_count == ctx->ref_cap) {
        void *grown = ctx->refs;
        if (!east_grow(&grown, &ctx->ref_cap, ctx->ref_count + 1, sizeof(RefEntry))) return false;
        ctx->refs = grown;
    }
    if ((ctx->ref_count + 1) * 10 > ctx->map_cap * 7 && !ctx_map_grow(ctx)) return false;
    size_t idx = ctx->ref_count++;
    ctx->refs[idx].ptr = ptr;
    ctx->refs[idx].path = ctx->top;
    east_path_retain(ctx->top);
    size_t mask = ctx->map_cap - 1;
    size_t h = print_hash_ptr((uintptr_t)ptr) & mask;
    while (ctx->map[h].key != 0)
        h = (h + 1) & mask;
    ctx->map[h].key = (uintptr_t)ptr;
    ctx->map[h].index = idx;
    return true;
}

/* Check if a container was already seen. Returns the entry or NULL. */
static RefEntry *ctx_find(PrintContext *ctx, EastValue *ptr)
{
    if (!ctx->map) return NULL;
    uintptr_t key = (uintptr_t)ptr;
    size_t mask = ctx->map_cap - 1;
    size_t h = print_hash_ptr(key) & mask;
    for (;;) {
        if (ctx->map[h].key == key) return &ctx->refs[ctx->map[h].index];
        if (ctx->map[h].key == 0) return NULL;
        h = (h + 1) & mask;
    }
}

/* Emit a relative backreference, upLevels#remainingPath: up from the current
 * path to where it and the target's agree, component by component, as
 * TypeScript's _encodeRelativeRef counts, then down the target's own. */
static void emit_backref(PBuf *sb, PrintContext *ctx, EastPathNode *target)
{
    size_t cur_len = ctx->top ? ctx->top->depth : 0;
    size_t tgt_len = target ? target->depth : 0;
    size_t common = cur_len < tgt_len ? cur_len : tgt_len;
    EastPathNode *a = target;
    EastPathNode *b = ctx->top;
    while (a && a->depth > common)
        a = a->parent;
    while (b && b->depth > common)
        b = b->parent;
    /* Up the two together: a node both share holds everything above it, and
     * the common prefix ends below the highest step that differs. */
    while (a != b) {
        if (!east_path_component_equal(a, b)) common = a->depth - 1;
        a = a->parent;
        b = b->parent;
    }
    char numbuf[32];
    snprintf(numbuf, sizeof(numbuf), "%zu#", cur_len - common);
    pbuf_append_str(sb, numbuf);
    /* The target's steps below the common prefix, written from the last
     * back, into room made for them all */
    size_t bytes = 0;
    for (EastPathNode *n = target; n && n->depth > common; n = n->parent)
        bytes += n->len;
    if (bytes == 0 || !pbuf_ensure(sb, bytes)) return;
    char *end = sb->data + sb->len + bytes;
    for (EastPathNode *n = target; n && n->depth > common; n = n->parent) {
        end -= n->len;
        memcpy(end, n->text, n->len);
    }
    sb->len += bytes;
    sb->data[sb->len] = '\0';
}

/* For a container about to be printed: 1 when it is met first, and is now
 * registered where it stands; 0 when it was printed before, and a reference
 * to there has been written instead; -1 when there is no memory to
 * remember it. */
static int ctx_seen(PBuf *sb, PrintContext *ctx, EastValue *self)
{
    RefEntry *e = ctx_find(ctx, self);
    if (e) {
        emit_backref(sb, ctx, e->path);
        return 0;
    }
    return ctx_register(ctx, self) ? 1 : -1;
}

static void ctx_free(PrintContext *ctx)
{
    for (size_t i = 0; i < ctx->ref_count; i++)
        east_path_release(ctx->refs[i].path);
    free(ctx->refs);
    free(ctx->map);
    while (ctx->top)
        ctx_pop(ctx);
}

/* ================================================================== */
/*  Value printer                                                      */
/* ================================================================== */

/* Whether a value of `type` may hold a container a back-reference names:
 * the path is kept down to such a value only, never to a scalar. */
static inline bool may_hold_container(const EastType *type)
{
    switch (type ? type->kind : EAST_TYPE_NEVER) {
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_DICT:
    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT:
    case EAST_TYPE_REF:
    case EAST_TYPE_RECURSIVE:
        return true;
    default:
        return false;
    }
}

/* The kind of element a Vector or Matrix of `elem` holds: Float, Integer or
 * Boolean, as TypeScript's VectorType and MatrixType allow, or Never for any
 * other. */
static inline EastTypeKind tensor_kind(const EastType *elem)
{
    EastTypeKind kind = elem ? elem->kind : EAST_TYPE_NEVER;
    return kind == EAST_TYPE_FLOAT || kind == EAST_TYPE_INTEGER || kind == EAST_TYPE_BOOLEAN
               ? kind
               : EAST_TYPE_NEVER;
}

/* The kind of element a vector's or matrix's own buffer holds, as values.c
 * sizes it: Integer, Boolean, or Float for any other. */
static inline EastTypeKind buffer_kind(const EastType *elem_type)
{
    if (elem_type && (elem_type->kind == EAST_TYPE_INTEGER || elem_type->kind == EAST_TYPE_BOOLEAN))
        return elem_type->kind;
    return EAST_TYPE_FLOAT;
}

static void print_integer(PBuf *sb, int64_t n)
{
    char numbuf[32];
    snprintf(numbuf, sizeof(numbuf), "%lld", (long long)n);
    pbuf_append_str(sb, numbuf);
}

/* A Float as TypeScript prints one: -0.0, NaN, Infinity, and `.0` after an
 * integer, so it reads back as a Float. */
static void print_float(PBuf *sb, double f)
{
    if (f != f) {
        pbuf_append_str(sb, "NaN");
    } else if (isinf(f)) {
        pbuf_append_str(sb, f > 0 ? "Infinity" : "-Infinity");
    } else if (f == 0.0 && signbit(f)) {
        pbuf_append_str(sb, "-0.0");
    } else {
        char numbuf[64];
        east_fmt_double(numbuf, sizeof(numbuf), f);
        /* Ensure there's a decimal point for float distinction */
        if (!strchr(numbuf, '.') && !strchr(numbuf, 'e') && !strchr(numbuf, 'E')) {
            size_t nlen = strlen(numbuf);
            numbuf[nlen] = '.';
            numbuf[nlen + 1] = '0';
            numbuf[nlen + 2] = '\0';
        }
        pbuf_append_str(sb, numbuf);
    }
}

/* Element `i` of a vector's or matrix's buffer of `kind` elements, printed
 * as its scalar is. */
static void print_element(PBuf *sb, const void *data, size_t i, EastTypeKind kind)
{
    if (kind == EAST_TYPE_FLOAT)
        print_float(sb, ((const double *)data)[i]);
    else if (kind == EAST_TYPE_INTEGER)
        print_integer(sb, ((const int64_t *)data)[i]);
    else
        pbuf_append_str(sb, ((const unsigned char *)data)[i] ? "true" : "false");
}

/* Prints `value` as `type`, at `depth` levels deep (the root is 1). False
 * when it cannot be printed: a value that is not of the kind its type says,
 * a paged one that cannot be read, a variant whose case the type does not
 * have, children deeper than EAST_TEXT_MAX_DEPTH — which no parser would
 * read back, and which is posted — or no memory. A failure of the buffer itself is read once, at
 * the end. `ctx` NULL prints with no alias tracking, as TypeScript prints a
 * Set's elements and a Dict's keys, each in a context of its own: their
 * types hold no container. */
static bool print_val(PBuf *sb, EastValue *value, EastType *type, PrintContext *ctx, size_t depth)
{
    if (type && type->kind == EAST_TYPE_RECURSIVE) type = east_type_unwrap_recursive(type);
    if (!type || !value) {
        pbuf_append_str(sb, "null");
        return true;
    }

    switch (type->kind) {
    case EAST_TYPE_NEVER:
    case EAST_TYPE_NULL:
        pbuf_append_str(sb, "null");
        break;

    case EAST_TYPE_BOOLEAN:
        pbuf_append_str(sb, value->data.boolean ? "true" : "false");
        break;

    case EAST_TYPE_INTEGER:
        print_integer(sb, value->data.integer);
        break;

    case EAST_TYPE_FLOAT:
        print_float(sb, value->data.float64);
        break;

    case EAST_TYPE_STRING: {
        /* East text format: only escape \\ and \" */
        pbuf_append_char(sb, '"');
        for (size_t i = 0; i < value->data.string.len; i++) {
            char c = value->data.string.data[i];
            if (c == '\\') {
                pbuf_append_str(sb, "\\\\");
            } else if (c == '"') {
                pbuf_append_str(sb, "\\\"");
            } else {
                pbuf_append_char(sb, c);
            }
        }
        pbuf_append_char(sb, '"');
        break;
    }

    case EAST_TYPE_DATETIME: {
        /* ISO 8601 with milliseconds, no timezone suffix: JavaScript's
         * toISOString() but for its `Z`, so a year past 9999, or before 0, is
         * a sign and six digits */
        int64_t millis = value->data.datetime;
        int64_t secs = millis / 1000;
        int64_t ms = millis % 1000;
        if (ms < 0) {
            ms += 1000;
            secs--;
        }

        int64_t days = secs / 86400;
        int64_t rem = secs % 86400;
        if (rem < 0) {
            rem += 86400;
            days--;
        }

        int hour = (int)(rem / 3600);
        rem %= 3600;
        int min = (int)(rem / 60);
        int sec = (int)(rem % 60);

        /* Days to y/m/d */
        int64_t z = days + 719468;
        int64_t era = (z >= 0 ? z : z - 146096) / 146097;
        int64_t doe = z - era * 146097;
        int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        int64_t y = yoe + era * 400;
        int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        int64_t mp = (5 * doy + 2) / 153;
        int64_t d = doy - (153 * mp + 2) / 5 + 1;
        int64_t m = mp + (mp < 10 ? 3 : -9);
        y += (m <= 2) ? 1 : 0;

        char datebuf[64];
        int at = snprintf(datebuf, sizeof(datebuf), y >= 0 && y <= 9999 ? "%04lld" : "%+07lld",
                          (long long)y);
        snprintf(datebuf + at, sizeof(datebuf) - (size_t)at, "-%02d-%02dT%02d:%02d:%02d.%03d",
                 (int)m, (int)d, hour, min, sec, (int)ms);
        pbuf_append_str(sb, datebuf);
        break;
    }

    case EAST_TYPE_BLOB: {
        pbuf_append_str(sb, "0x");
        for (size_t i = 0; i < value->data.blob.len; i++) {
            char hex[3];
            snprintf(hex, sizeof(hex), "%02x", value->data.blob.data[i]);
            pbuf_append_str(sb, hex);
        }
        break;
    }

    case EAST_TYPE_ARRAY: {
        EastValue *self = value;
        if (!east_codec_as_kind(&value, EAST_VAL_ARRAY)) return false;
        if (ctx) {
            int seen = ctx_seen(sb, ctx, self);
            if (seen <= 0) return seen == 0;
        }
        EastType *elem_type = type->data.element;
        size_t count = value->data.array.len;
        if (count == 0) {
            pbuf_append_str(sb, "[]");
            break;
        }
        if (!east_text_may_nest(depth)) return false;
        bool paths = ctx && may_hold_container(elem_type);
        pbuf_append_char(sb, '[');
        for (size_t i = 0; i < count; i++) {
            if (i > 0) pbuf_append_str(sb, ", ");
            if (paths && !ctx_push(ctx, east_path_index(ctx->top, i))) return false;
            bool ok = print_val(sb, value->data.array.items[i], elem_type, ctx, depth + 1);
            if (paths) ctx_pop(ctx);
            if (!ok) return false;
        }
        pbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_SET: {
        EastValue *self = value;
        if (!east_codec_as_kind(&value, EAST_VAL_SET)) return false;
        if (ctx) {
            int seen = ctx_seen(sb, ctx, self);
            if (seen <= 0) return seen == 0;
        }
        EastType *elem_type = type->data.element;
        size_t count = value->data.set.len;
        if (count == 0) {
            pbuf_append_str(sb, "{}");
            break;
        }
        /* In order once, so each element below is read without a sync */
        if (!east_text_may_nest(depth) || !east_set_sync(value)) return false;
        pbuf_append_char(sb, '{');
        for (size_t i = 0; i < count; i++) {
            if (i > 0) pbuf_append_char(sb, ',');
            if (!print_val(sb, east_set_at(value, i), elem_type, NULL, depth + 1)) return false;
        }
        pbuf_append_char(sb, '}');
        break;
    }

    case EAST_TYPE_DICT: {
        EastValue *self = value;
        if (!east_codec_as_kind(&value, EAST_VAL_DICT)) return false;
        if (ctx) {
            int seen = ctx_seen(sb, ctx, self);
            if (seen <= 0) return seen == 0;
        }
        EastType *key_type = type->data.dict.key;
        EastType *val_type = type->data.dict.value;
        size_t count = value->data.dict.len;
        if (count == 0) {
            pbuf_append_str(sb, "{:}");
            break;
        }
        if (!east_text_may_nest(depth) || !east_dict_sync(value)) return false;
        bool paths = ctx && may_hold_container(val_type);
        pbuf_append_char(sb, '{');
        for (size_t i = 0; i < count; i++) {
            if (i > 0) pbuf_append_char(sb, ',');
            size_t key_at = sb->len;
            if (!print_val(sb, east_dict_key_at(value, i), key_type, NULL, depth + 1)) return false;
            /* The value's path component: `[`, the key's text as just
             * written, `]` */
            if (paths && (sb->failed || !ctx_push(ctx, east_path_key(ctx->top, sb->data + key_at,
                                                                     sb->len - key_at))))
                return false;
            pbuf_append_char(sb, ':');
            bool ok = print_val(sb, east_dict_val_at(value, i), val_type, ctx, depth + 1);
            if (paths) ctx_pop(ctx);
            if (!ok) return false;
        }
        pbuf_append_char(sb, '}');
        break;
    }

    case EAST_TYPE_STRUCT: {
        if (value->kind != EAST_VAL_STRUCT) return false;
        size_t nf = type->data.struct_.num_fields;
        if (nf == 0) {
            pbuf_append_str(sb, "()");
            break;
        }
        if (!east_text_may_nest(depth)) return false;
        pbuf_append_char(sb, '(');
        for (size_t i = 0; i < nf; i++) {
            if (i > 0) pbuf_append_str(sb, ", ");
            const char *fname = type->data.struct_.fields[i].name;
            EastType *ftype = type->data.struct_.fields[i].type;

            pbuf_append_identifier(sb, fname);
            pbuf_append_char(sb, '=');

            /* Struct values always have fields in type schema order */
            EastValue *fval =
                i < value->data.struct_.num_fields ? value->data.struct_.field_values[i] : NULL;
            /* The field's path component: `.` and the name as the text
             * spells it */
            bool path = ctx && may_hold_container(ftype);
            if (path && !ctx_push(ctx, east_path_name(ctx->top, fname))) return false;
            bool ok = print_val(sb, fval, ftype, ctx, depth + 1);
            if (path) ctx_pop(ctx);
            if (!ok) return false;
        }
        pbuf_append_char(sb, ')');
        break;
    }

    case EAST_TYPE_VARIANT: {
        if (value->kind != EAST_VAL_VARIANT) return false;
        /* The case by its name in this type, never by the index the value
         * has in the type it was made as */
        size_t ci = east_codec_variant_case(type, value);
        if (ci == SIZE_MAX) return false;
        const char *case_name = type->data.variant.cases[ci].name;
        EastType *case_type = type->data.variant.cases[ci].type;

        /* A case name is an identifier, quoted as a field name is */
        pbuf_append_char(sb, '.');
        pbuf_append_identifier(sb, case_name);

        /* The payload, unless the case is of Null, as TypeScript prints it */
        if (case_type && case_type->kind != EAST_TYPE_NULL) {
            if (!east_text_may_nest(depth)) return false;
            pbuf_append_char(sb, ' ');
            /* The case's path component names it as the text spells it */
            bool path = ctx && may_hold_container(case_type);
            if (path && !ctx_push(ctx, east_path_name(ctx->top, case_name))) return false;
            bool ok = print_val(sb, value->data.variant.value, case_type, ctx, depth + 1);
            if (path) ctx_pop(ctx);
            if (!ok) return false;
        }
        break;
    }

    case EAST_TYPE_REF: {
        if (value->kind != EAST_VAL_REF) return false;
        if (ctx) {
            int seen = ctx_seen(sb, ctx, value);
            if (seen <= 0) return seen == 0;
        }
        if (!east_text_may_nest(depth)) return false;
        pbuf_append_char(sb, '&');
        /* A Ref's content is a step down from it, `[]` */
        bool path = ctx && may_hold_container(type->data.element);
        if (path && !ctx_push(ctx, east_path_ref(ctx->top))) return false;
        bool ok = print_val(sb, value->data.ref.value, type->data.element, ctx, depth + 1);
        if (path) ctx_pop(ctx);
        if (!ok) return false;
        break;
    }

    case EAST_TYPE_VECTOR: {
        /* Read as the buffer the vector holds, which must be the type's */
        EastTypeKind kind = tensor_kind(type->data.element);
        if (value->kind != EAST_VAL_VECTOR || kind == EAST_TYPE_NEVER ||
            buffer_kind(value->data.vector.elem_type) != kind)
            return false;
        size_t vlen = value->data.vector.len;
        if (vlen == 0) {
            pbuf_append_str(sb, "vec[]");
            break;
        }
        if (!east_text_may_nest(depth)) return false;
        pbuf_append_str(sb, "vec[");
        for (size_t i = 0; i < vlen; i++) {
            if (i > 0) pbuf_append_str(sb, ", ");
            print_element(sb, value->data.vector.data, i, kind);
        }
        pbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_MATRIX: {
        EastTypeKind kind = tensor_kind(type->data.element);
        if (value->kind != EAST_VAL_MATRIX || kind == EAST_TYPE_NEVER ||
            buffer_kind(value->data.matrix.elem_type) != kind)
            return false;
        size_t rows = value->data.matrix.rows;
        size_t cols = value->data.matrix.cols;

        /* One `[…]` per row, an empty one for a row of no columns — the
         * TypeScript reference prints `mat[[], [], []]` for 3x0, so the row
         * count survives print → parse; `mat[]` is only the row-less matrix
         * (#774). A row is no level; its elements are one below the
         * matrix. */
        if (rows == 0) {
            pbuf_append_str(sb, "mat[]");
            break;
        }
        if (cols > 0 && !east_text_may_nest(depth)) return false;
        pbuf_append_str(sb, "mat[");
        for (size_t r = 0; r < rows; r++) {
            if (r > 0) pbuf_append_str(sb, ", ");
            pbuf_append_char(sb, '[');
            for (size_t c = 0; c < cols; c++) {
                if (c > 0) pbuf_append_str(sb, ", ");
                print_element(sb, value->data.matrix.data, r * cols + c, kind);
            }
            pbuf_append_char(sb, ']');
        }
        pbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_RECURSIVE:
        /* Unwrapped above: a wrapper whose chain ends nowhere */
        pbuf_append_str(sb, "null");
        break;

    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        /* Lambda symbol (UTF-8 for U+03BB) */
        pbuf_append_str(sb, "\xCE\xBB");
        break;
    }
    return true;
}

char *east_print_value_len(EastValue *value, EastType *type, size_t *len_out)
{
    PBuf sb = pbuf_new(256);
    PrintContext ctx = {0};
    bool ok = !sb.failed && print_val(&sb, value, type, &ctx, 1);
    ctx_free(&ctx);
    char *text = pbuf_finish(&sb, ok);
    if (len_out) *len_out = text ? sb.len : 0;
    return text;
}

char *east_print_value(EastValue *value, EastType *type)
{
    size_t len = 0;
    char *text = east_print_value_len(value, type, &len);
    if (!text || !memchr(text, '\0', len)) return text;
    char *whole = east_error_message(text, len);
    free(text);
    return whole;
}

/* ================================================================== */
/*  Type printer                                                       */
/* ================================================================== */

static void print_type_internal(PBuf *sb, EastType *type);

static void print_type_internal(PBuf *sb, EastType *type)
{
    if (!type) {
        pbuf_append_str(sb, "(null)");
        return;
    }

    switch (type->kind) {
    case EAST_TYPE_NEVER:
        pbuf_append_str(sb, ".Never");
        break;
    case EAST_TYPE_NULL:
        pbuf_append_str(sb, ".Null");
        break;
    case EAST_TYPE_BOOLEAN:
        pbuf_append_str(sb, ".Boolean");
        break;
    case EAST_TYPE_INTEGER:
        pbuf_append_str(sb, ".Integer");
        break;
    case EAST_TYPE_FLOAT:
        pbuf_append_str(sb, ".Float");
        break;
    case EAST_TYPE_STRING:
        pbuf_append_str(sb, ".String");
        break;
    case EAST_TYPE_DATETIME:
        pbuf_append_str(sb, ".DateTime");
        break;
    case EAST_TYPE_BLOB:
        pbuf_append_str(sb, ".Blob");
        break;

    case EAST_TYPE_ARRAY:
        pbuf_append_str(sb, ".Array ");
        print_type_internal(sb, type->data.element);
        break;

    case EAST_TYPE_SET:
        pbuf_append_str(sb, ".Set ");
        print_type_internal(sb, type->data.element);
        break;

    case EAST_TYPE_VECTOR:
        pbuf_append_str(sb, ".Vector ");
        print_type_internal(sb, type->data.element);
        break;

    case EAST_TYPE_MATRIX:
        pbuf_append_str(sb, ".Matrix ");
        print_type_internal(sb, type->data.element);
        break;

    case EAST_TYPE_REF:
        pbuf_append_str(sb, ".Ref ");
        print_type_internal(sb, type->data.element);
        break;

    case EAST_TYPE_DICT:
        pbuf_append_str(sb, ".Dict (key=");
        print_type_internal(sb, type->data.dict.key);
        pbuf_append_str(sb, ", value=");
        print_type_internal(sb, type->data.dict.value);
        pbuf_append_char(sb, ')');
        break;

    case EAST_TYPE_STRUCT: {
        pbuf_append_str(sb, ".Struct [");
        for (size_t i = 0; i < type->data.struct_.num_fields; i++) {
            if (i > 0) pbuf_append_str(sb, ", ");
            pbuf_append_str(sb, "(name=");
            /* Print field name as JSON string */
            pbuf_append_char(sb, '"');
            const char *name = type->data.struct_.fields[i].name;
            for (size_t j = 0; name[j]; j++) {
                if (name[j] == '"')
                    pbuf_append_str(sb, "\\\"");
                else if (name[j] == '\\')
                    pbuf_append_str(sb, "\\\\");
                else
                    pbuf_append_char(sb, name[j]);
            }
            pbuf_append_char(sb, '"');
            pbuf_append_str(sb, ", type=");
            print_type_internal(sb, type->data.struct_.fields[i].type);
            pbuf_append_char(sb, ')');
        }
        pbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_VARIANT: {
        pbuf_append_str(sb, ".Variant [");
        for (size_t i = 0; i < type->data.variant.num_cases; i++) {
            if (i > 0) pbuf_append_str(sb, ", ");
            pbuf_append_str(sb, "(name=");
            pbuf_append_char(sb, '"');
            const char *name = type->data.variant.cases[i].name;
            for (size_t j = 0; name[j]; j++) {
                if (name[j] == '"')
                    pbuf_append_str(sb, "\\\"");
                else if (name[j] == '\\')
                    pbuf_append_str(sb, "\\\\");
                else
                    pbuf_append_char(sb, name[j]);
            }
            pbuf_append_char(sb, '"');
            pbuf_append_str(sb, ", type=");
            print_type_internal(sb, type->data.variant.cases[i].type);
            pbuf_append_char(sb, ')');
        }
        pbuf_append_char(sb, ']');
        break;
    }

    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION: {
        const char *prefix =
            (type->kind == EAST_TYPE_ASYNC_FUNCTION) ? ".AsyncFunction" : ".Function";
        pbuf_append_str(sb, prefix);
        pbuf_append_str(sb, " (inputs=[");
        for (size_t i = 0; i < type->data.function.num_inputs; i++) {
            if (i > 0) pbuf_append_str(sb, ", ");
            print_type_internal(sb, type->data.function.inputs[i]);
        }
        pbuf_append_str(sb, "], output=");
        print_type_internal(sb, type->data.function.output);
        pbuf_append_char(sb, ')');
        break;
    }

    case EAST_TYPE_RECURSIVE: {
        pbuf_append_str(sb, ".Recursive (...)");
        break;
    }
    }
}

char *east_print_type(EastType *type)
{
    PBuf sb = pbuf_new(256);
    print_type_internal(&sb, type);
    return pbuf_finish(&sb, true);
}
