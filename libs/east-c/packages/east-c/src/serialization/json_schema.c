/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */

/*
 * JSON Schema emission for East types — the C implementation shared by east-c,
 * east-c-std, east-c-datascience, and east-py (via Cython), twin of TypeScript's
 * `jsonSchemaFor` (`libs/east/src/serialization/json_schema.ts`).
 *
 * Emits compact deterministic JSON byte-for-byte identical to TypeScript across
 * all supported drafts ("2020-12", "draft-07", "openapi-3.0"):
 * - Struct fields are walked in declared order (so recursive definitions receive
 *   identical Recursive1, Recursive2, ... names) while `"properties"` lists
 *   ECMA-262 array-index keys first in ascending numeric order, matching JS
 *   object key enumeration; `"required"` retains declared struct order.
 * - Option<T> flattens to `oneOf: [<null>, <T>]` with `"x-east-type":"Option"`
 *   whenever T cannot itself encode as null (i.e. anything except Null and
 *   another Option, looking through Recursive wrappers).
 * - Integer uses the exact bounded decimal i64 regex (no leading zeros, no -0).
 */

#include "east/compat.h"
#include "east/json.h"
#include "east/types.h"
#include "json_internal.h"

#include <limits.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef enum {
    DRAFT_2020_12,
    DRAFT_07,
    DRAFT_OPENAPI_3_0,
} SchemaDraft;

typedef EastJsonStrBuf StrBuf;
#define sb_free east_jsb_free
#define sb_append_n east_jsb_append
#define sb_append east_jsb_append_str
#define sb_append_ch east_jsb_append_char
#define sb_append_json_str east_jsb_append_json_string

static void sb_init(StrBuf *sb, size_t cap)
{
    *sb = east_jsb_new(cap);
}

static void sb_append_json_cstr(StrBuf *sb, const char *s)
{
    east_jsb_append_json_string(sb, s, strlen(s));
}

static void set_error(char **error_out, const char *msg)
{
    if (error_out && !*error_out) {
        *error_out = strdup(msg);
    }
}

/* ================================================================== */
/*  Bounded i64 regex pattern (matches boundedDigitPattern in TS/Py)   */
/* ================================================================== */

static void append_bounded_digit_pattern(StrBuf *sb, const char *max_digits)
{
    size_t k = strlen(max_digits);
    bool first = true;

    if (k >= 2) {
        if (k == 2) {
            sb_append(sb, "[1-9]");
        } else {
            char buf[48];
            snprintf(buf, sizeof buf, "[1-9][0-9]{0,%zu}", k - 2);
            sb_append(sb, buf);
        }
        first = false;
    }

    for (size_t i = 0; i < k; i++) {
        int digit = max_digits[i] - '0';
        int lo = (i == 0) ? 1 : 0;
        if (digit > lo) {
            if (!first) sb_append_ch(sb, '|');
            first = false;
            sb_append_n(sb, max_digits, i);
            char cls[16];
            if (digit - 1 == lo) {
                snprintf(cls, sizeof cls, "%d", lo);
            } else {
                snprintf(cls, sizeof cls, "[%d-%d]", lo, digit - 1);
            }
            sb_append(sb, cls);
            size_t rest = k - i - 1;
            if (rest == 1) {
                sb_append(sb, "[0-9]");
            } else if (rest > 1) {
                char tail[32];
                snprintf(tail, sizeof tail, "[0-9]{%zu}", rest);
                sb_append(sb, tail);
            }
        }
    }

    if (!first) sb_append_ch(sb, '|');
    sb_append(sb, max_digits);
}

/* Exact bounded i64 pattern cached once in static storage (immortal, zero leak). */
static char g_integer_pattern[2048];

static void init_integer_pattern(void)
{
    StrBuf pat;
    sb_init(&pat, 1024);
    sb_append(&pat, "^(?:0|(?:");
    append_bounded_digit_pattern(&pat, "9223372036854775807");
    sb_append(&pat, ")|-(?:");
    append_bounded_digit_pattern(&pat, "9223372036854775808");
    sb_append(&pat, "))$");
    if (!pat.oom && pat.len < sizeof g_integer_pattern) {
        memcpy(g_integer_pattern, pat.data, pat.len + 1);
    }
    sb_free(&pat);
}

#ifdef _WIN32
static INIT_ONCE g_integer_pattern_once = INIT_ONCE_STATIC_INIT;
static BOOL CALLBACK init_integer_pattern_win(PINIT_ONCE once, PVOID param, PVOID *ctx)
{
    (void)once;
    (void)param;
    (void)ctx;
    init_integer_pattern();
    return TRUE;
}
#else
static pthread_once_t g_integer_pattern_once = PTHREAD_ONCE_INIT;
#endif

const char *east_json_integer_pattern(void)
{
#ifdef _WIN32
    InitOnceExecuteOnce(&g_integer_pattern_once, init_integer_pattern_win, NULL, NULL);
#else
    pthread_once(&g_integer_pattern_once, init_integer_pattern);
#endif
    return g_integer_pattern;
}

static void append_integer_pattern_json_string(StrBuf *sb)
{
    sb_append_json_cstr(sb, east_json_integer_pattern());
}

/* Option flattening rule shared via json_internal.h */
#define schema_flat_option_payload east_json_flat_option_payload

/* ================================================================== */
/*  ECMA-262 array-index check for deterministic Struct key ordering   */
/* ================================================================== */

static bool parse_js_array_index(const char *name, uint32_t *out)
{
    if (!name || name[0] == '\0') return false;
    if (name[0] == '0') {
        if (name[1] != '\0') return false;
        *out = 0;
        return true;
    }
    if (name[0] < '1' || name[0] > '9') return false;
    uint64_t val = 0;
    size_t len = 0;
    for (const char *p = name; *p != '\0'; p++, len++) {
        if (len >= 10 || *p < '0' || *p > '9') return false;
        val = val * 10 + (uint64_t)(*p - '0');
    }
    if (val > 4294967294ULL) return false;
    *out = (uint32_t)val;
    return true;
}

typedef struct {
    size_t field_idx;
    uint32_t array_idx;
} IndexedField;

static int compare_indexed_field(const void *a, const void *b)
{
    const IndexedField *fa = (const IndexedField *)a;
    const IndexedField *fb = (const IndexedField *)b;
    if (fa->array_idx < fb->array_idx) return -1;
    if (fa->array_idx > fb->array_idx) return 1;
    return 0;
}

/* ================================================================== */
/*  Schema walk context                                                */
/* ================================================================== */

typedef struct {
    EastType *rec;
    char *name;
    char *schema;
} DefEntry;

typedef struct {
    SchemaDraft draft;
    DefEntry *defs;
    size_t num_defs;
    size_t cap_defs;
    char **error_out;
    bool failed;
} SchemaCtx;

static void ctx_free(SchemaCtx *ctx)
{
    for (size_t i = 0; i < ctx->num_defs; i++) {
        free(ctx->defs[i].name);
        free(ctx->defs[i].schema);
    }
    free(ctx->defs);
    ctx->defs = NULL;
    ctx->num_defs = 0;
    ctx->cap_defs = 0;
}

static const char *defs_keyword(SchemaDraft draft)
{
    return draft == DRAFT_2020_12 ? "$defs" : "definitions";
}

static void append_null_schema(StrBuf *sb, SchemaDraft draft)
{
    if (draft == DRAFT_OPENAPI_3_0) {
        sb_append(sb, "{\"nullable\":true,\"enum\":[null]}");
    } else {
        sb_append(sb, "{\"type\":\"null\"}");
    }
}

static bool append_schema_of(StrBuf *sb, EastType *t, SchemaCtx *ctx);

static bool append_schema_of(StrBuf *sb, EastType *t, SchemaCtx *ctx)
{
    if (ctx->failed || sb->oom) return false;
    if (!t) {
        set_error(ctx->error_out, "jsonSchemaFor: null EastType");
        ctx->failed = true;
        return false;
    }

    switch (t->kind) {
    case EAST_TYPE_NEVER:
        set_error(ctx->error_out, "jsonSchemaFor cannot describe Never — it has no values, so no "
                                  "JSON document satisfies it");
        ctx->failed = true;
        return false;

    case EAST_TYPE_FUNCTION:
        set_error(ctx->error_out,
                  "jsonSchemaFor cannot describe Function — JSON has no function form");
        ctx->failed = true;
        return false;

    case EAST_TYPE_ASYNC_FUNCTION:
        set_error(ctx->error_out,
                  "jsonSchemaFor cannot describe AsyncFunction — JSON has no function form");
        ctx->failed = true;
        return false;

    case EAST_TYPE_NULL:
        append_null_schema(sb, ctx->draft);
        return !sb->oom;

    case EAST_TYPE_BOOLEAN:
        sb_append(sb, "{\"type\":\"boolean\"}");
        return !sb->oom;

    case EAST_TYPE_STRING:
        sb_append(sb, "{\"type\":\"string\"}");
        return !sb->oom;

    case EAST_TYPE_INTEGER:
        sb_append(sb, "{\"type\":\"string\",\"pattern\":");
        append_integer_pattern_json_string(sb);
        sb_append(sb, ",\"x-east-type\":\"Integer\"}");
        return !sb->oom;

    case EAST_TYPE_FLOAT:
        sb_append(sb, "{\"oneOf\":[{\"type\":\"number\"},{\"type\":\"string\",\"enum\":[\"-0.0\","
                      "\"-Infinity\",\"Infinity\",\"NaN\"]}],\"x-east-type\":\"Float\"}");
        return !sb->oom;

    case EAST_TYPE_DATETIME:
        sb_append(sb,
                  "{\"type\":\"string\",\"format\":\"date-time\",\"x-east-type\":\"DateTime\"}");
        return !sb->oom;

    case EAST_TYPE_BLOB:
        sb_append(
            sb,
            "{\"type\":\"string\",\"pattern\":\"^0x(?:[0-9a-f]{2})*$\",\"x-east-type\":\"Blob\"}");
        return !sb->oom;

    case EAST_TYPE_ARRAY:
        sb_append(sb, "{\"type\":\"array\",\"items\":");
        if (!append_schema_of(sb, t->data.element, ctx)) return false;
        sb_append_ch(sb, '}');
        return !sb->oom;

    case EAST_TYPE_SET:
        sb_append(sb, "{\"type\":\"array\",\"items\":");
        if (!append_schema_of(sb, t->data.element, ctx)) return false;
        sb_append(sb, ",\"uniqueItems\":true,\"x-east-type\":\"Set\"}");
        return !sb->oom;

    case EAST_TYPE_VECTOR:
        sb_append(sb, "{\"type\":\"array\",\"items\":");
        if (!append_schema_of(sb, t->data.element, ctx)) return false;
        sb_append(sb, ",\"x-east-type\":\"Vector\"}");
        return !sb->oom;

    case EAST_TYPE_MATRIX:
        sb_append(sb, "{\"type\":\"array\",\"items\":{\"type\":\"array\",\"items\":");
        if (!append_schema_of(sb, t->data.element, ctx)) return false;
        sb_append(sb, "},\"x-east-type\":\"Matrix\"}");
        return !sb->oom;

    case EAST_TYPE_REF:
        sb_append(sb, "{\"type\":\"array\",\"items\":");
        if (!append_schema_of(sb, t->data.element, ctx)) return false;
        sb_append(sb, ",\"minItems\":1,\"maxItems\":1,\"x-east-type\":\"Ref\"}");
        return !sb->oom;

    case EAST_TYPE_DICT:
        sb_append(sb,
                  "{\"type\":\"array\",\"items\":{\"type\":\"object\",\"properties\":{\"key\":");
        if (!append_schema_of(sb, t->data.dict.key, ctx)) return false;
        sb_append(sb, ",\"value\":");
        if (!append_schema_of(sb, t->data.dict.value, ctx)) return false;
        sb_append(sb, "},\"required\":[\"key\",\"value\"],\"additionalProperties\":false},"
                      "\"uniqueItems\":true,\"x-east-type\":\"Dict\"}");
        return !sb->oom;

    case EAST_TYPE_STRUCT: {
        size_t n = t->data.struct_.num_fields;
        const EastTypeField *fields = t->data.struct_.fields;
        char **field_schemas = NULL;
        IndexedField *idx_fields = NULL;
        size_t num_idx = 0;

        if (n > 0) {
            field_schemas = calloc(n, sizeof(char *));
            idx_fields = calloc(n, sizeof(IndexedField));
            if (!field_schemas || !idx_fields) {
                free(field_schemas);
                free(idx_fields);
                sb->oom = true;
                return false;
            }
            /* Walk fields in declared struct order first so recursive defs get
             * encounter-order names identical to TypeScript and Python. */
            for (size_t i = 0; i < n; i++) {
                StrBuf fs;
                sb_init(&fs, 128);
                if (!append_schema_of(&fs, fields[i].type, ctx) || fs.oom) {
                    if (fs.oom) sb->oom = true;
                    sb_free(&fs);
                    for (size_t j = 0; j < i; j++)
                        free(field_schemas[j]);
                    free(field_schemas);
                    free(idx_fields);
                    return false;
                }
                field_schemas[i] = fs.data;
                uint32_t arr_idx = 0;
                if (parse_js_array_index(fields[i].name, &arr_idx)) {
                    idx_fields[num_idx].field_idx = i;
                    idx_fields[num_idx].array_idx = arr_idx;
                    num_idx++;
                }
            }
            if (num_idx > 1) {
                qsort(idx_fields, num_idx, sizeof(IndexedField), compare_indexed_field);
            }
        }

        sb_append(sb, "{\"type\":\"object\",\"properties\":{");
        bool first = true;
        /* Emit ECMA-262 array-index properties first in ascending numeric order. */
        for (size_t k = 0; k < num_idx; k++) {
            size_t i = idx_fields[k].field_idx;
            if (!first) sb_append_ch(sb, ',');
            first = false;
            sb_append_json_cstr(sb, fields[i].name);
            sb_append_ch(sb, ':');
            sb_append(sb, field_schemas[i]);
        }
        /* Emit remaining properties in declared struct order. */
        for (size_t i = 0; i < n; i++) {
            uint32_t dummy = 0;
            if (parse_js_array_index(fields[i].name, &dummy)) continue;
            if (!first) sb_append_ch(sb, ',');
            first = false;
            sb_append_json_cstr(sb, fields[i].name);
            sb_append_ch(sb, ':');
            sb_append(sb, field_schemas[i]);
        }
        sb_append(sb, "},\"required\":[");
        for (size_t i = 0; i < n; i++) {
            if (i > 0) sb_append_ch(sb, ',');
            sb_append_json_cstr(sb, fields[i].name);
        }
        sb_append(sb, "],\"additionalProperties\":false}");

        for (size_t i = 0; i < n; i++)
            free(field_schemas[i]);
        free(field_schemas);
        free(idx_fields);
        return !sb->oom;
    }

    case EAST_TYPE_VARIANT: {
        EastType *flat = schema_flat_option_payload(t);
        if (flat != NULL) {
            sb_append(sb, "{\"oneOf\":[");
            append_null_schema(sb, ctx->draft);
            sb_append_ch(sb, ',');
            if (!append_schema_of(sb, flat, ctx)) return false;
            sb_append(sb, "],\"x-east-type\":\"Option\"}");
            return !sb->oom;
        }
        size_t n = t->data.variant.num_cases;
        const EastTypeField *cases = t->data.variant.cases;
        sb_append(sb, "{\"oneOf\":[");
        for (size_t i = 0; i < n; i++) {
            if (i > 0) sb_append_ch(sb, ',');
            sb_append(sb, "{\"type\":\"object\",\"properties\":{\"type\":");
            if (ctx->draft == DRAFT_OPENAPI_3_0) {
                sb_append(sb, "{\"enum\":[");
                sb_append_json_cstr(sb, cases[i].name);
                sb_append(sb, "]}");
            } else {
                sb_append(sb, "{\"const\":");
                sb_append_json_cstr(sb, cases[i].name);
                sb_append_ch(sb, '}');
            }
            sb_append(sb, ",\"value\":");
            if (!append_schema_of(sb, cases[i].type, ctx)) return false;
            sb_append(sb, "},\"required\":[\"type\",\"value\"],\"additionalProperties\":false}");
        }
        sb_append(sb, "]}");
        return !sb->oom;
    }

    case EAST_TYPE_RECURSIVE: {
        if (!t->data.recursive.node) {
            set_error(ctx->error_out, "jsonSchemaFor: unresolved recursive wrapper");
            ctx->failed = true;
            return false;
        }
        /* Already visited? Emit a $ref to its reserved def name. */
        for (size_t i = 0; i < ctx->num_defs; i++) {
            if (ctx->defs[i].rec == t) {
                sb_append(sb, "{\"$ref\":\"#/");
                sb_append(sb, defs_keyword(ctx->draft));
                sb_append_ch(sb, '/');
                sb_append(sb, ctx->defs[i].name);
                sb_append(sb, "\"}");
                return !sb->oom;
            }
        }
        /* Reserve slot in encounter order before recursing. */
        if (ctx->num_defs == ctx->cap_defs) {
            size_t next = ctx->cap_defs ? ctx->cap_defs * 2 : 8;
            DefEntry *nd = realloc(ctx->defs, next * sizeof(DefEntry));
            if (!nd) {
                sb->oom = true;
                return false;
            }
            ctx->defs = nd;
            ctx->cap_defs = next;
        }
        size_t slot = ctx->num_defs++;
        char name_buf[32];
        snprintf(name_buf, sizeof name_buf, "Recursive%zu", slot + 1);
        ctx->defs[slot].rec = t;
        ctx->defs[slot].name = strdup(name_buf);
        ctx->defs[slot].schema = NULL;
        if (!ctx->defs[slot].name) {
            sb->oom = true;
            return false;
        }

        StrBuf def_sb;
        sb_init(&def_sb, 256);
        if (!append_schema_of(&def_sb, t->data.recursive.node, ctx) || def_sb.oom) {
            if (def_sb.oom) sb->oom = true;
            sb_free(&def_sb);
            return false;
        }
        ctx->defs[slot].schema = def_sb.data;

        sb_append(sb, "{\"$ref\":\"#/");
        sb_append(sb, defs_keyword(ctx->draft));
        sb_append_ch(sb, '/');
        sb_append(sb, ctx->defs[slot].name);
        sb_append(sb, "\"}");
        return !sb->oom;
    }
    }

    set_error(ctx->error_out, "jsonSchemaFor: unhandled type");
    ctx->failed = true;
    return false;
}

char *east_json_schema_for(EastType *type, const char *draft_str, char **error_out)
{
    if (error_out) *error_out = NULL;
    if (!draft_str || draft_str[0] == '\0') draft_str = "2020-12";

    SchemaDraft draft;
    const char *schema_uri = NULL;
    if (strcmp(draft_str, "2020-12") == 0) {
        draft = DRAFT_2020_12;
        schema_uri = "https://json-schema.org/draft/2020-12/schema";
    } else if (strcmp(draft_str, "draft-07") == 0) {
        draft = DRAFT_07;
        schema_uri = "http://json-schema.org/draft-07/schema#";
    } else if (strcmp(draft_str, "openapi-3.0") == 0) {
        draft = DRAFT_OPENAPI_3_0;
        schema_uri = NULL;
    } else {
        StrBuf err;
        sb_init(&err, 128);
        sb_append(&err, "unsupported draft \"");
        sb_append(&err, draft_str);
        sb_append(&err, "\"; expected \"2020-12\", \"draft-07\", or \"openapi-3.0\"");
        if (error_out)
            *error_out = err.data;
        else
            sb_free(&err);
        return NULL;
    }

    SchemaCtx ctx = {
        .draft = draft,
        .defs = NULL,
        .num_defs = 0,
        .cap_defs = 0,
        .error_out = error_out,
        .failed = false,
    };

    StrBuf body;
    sb_init(&body, 256);
    if (!append_schema_of(&body, type, &ctx) || body.oom) {
        if (body.oom) set_error(error_out, "jsonSchemaFor: out of memory");
        sb_free(&body);
        ctx_free(&ctx);
        return NULL;
    }

    StrBuf out;
    sb_init(&out, body.len + 128);
    sb_append_ch(&out, '{');
    bool has_prop = false;
    if (schema_uri != NULL) {
        sb_append(&out, "\"$schema\":");
        sb_append_json_cstr(&out, schema_uri);
        has_prop = true;
    }
    /* Splice the inner properties of `body` (strip outer '{' and '}'). */
    if (body.len >= 2 && body.data[0] == '{' && body.data[body.len - 1] == '}') {
        size_t inner_len = body.len - 2;
        if (inner_len > 0) {
            if (has_prop) sb_append_ch(&out, ',');
            sb_append_n(&out, body.data + 1, inner_len);
            has_prop = true;
        }
    }
    if (ctx.num_defs > 0) {
        if (has_prop) sb_append_ch(&out, ',');
        sb_append_json_cstr(&out, defs_keyword(draft));
        sb_append(&out, ":{");
        for (size_t i = 0; i < ctx.num_defs; i++) {
            if (i > 0) sb_append_ch(&out, ',');
            sb_append_json_cstr(&out, ctx.defs[i].name);
            sb_append_ch(&out, ':');
            sb_append(&out, ctx.defs[i].schema);
        }
        sb_append_ch(&out, '}');
    }
    sb_append_ch(&out, '}');

    sb_free(&body);
    ctx_free(&ctx);
    if (out.oom) {
        sb_free(&out);
        set_error(error_out, "jsonSchemaFor: out of memory");
        return NULL;
    }
    return out.data;
}
