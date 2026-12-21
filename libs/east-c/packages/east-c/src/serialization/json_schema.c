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

#include "east/checked.h"
#include "east/json.h"
#include "east/types.h"
#include "json_internal.h"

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

static void strbuf_append_json_text(StrBuf *sb, const char *s)
{
    strbuf_append_json_string(sb, s, strlen(s));
}

static void set_error(char **error_out, const char *msg)
{
    if (error_out && !*error_out) {
        *error_out = strdup(msg);
    }
}

/* ================================================================== */
/*  The Integer pattern                                                */
/* ================================================================== */

/* What TypeScript's boundedDigitPattern makes of i64's two bounds
 * (json_schema.ts), written out: each prefix of a bound in turn, the digit
 * after it below the bound's own. The shared digest of every type's schema
 * (test_json_schema, and its twins) holds the two to one text. */
static const char INTEGER_PATTERN[] =
    "^(?:0|(?:[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[0-1][0-9]{17}|92[0-1][0-9]{16}|"
    "922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[0-1][0-9]{12}|"
    "92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|"
    "92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|"
    "92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|"
    "9223372036854775[0-7][0-9]{2}|922337203685477580[0-6]|9223372036854775807)|"
    "-(?:[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[0-1][0-9]{17}|92[0-1][0-9]{16}|"
    "922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[0-1][0-9]{12}|"
    "92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|"
    "92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|"
    "92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|"
    "9223372036854775[0-7][0-9]{2}|922337203685477580[0-7]|9223372036854775808))$";

const char *east_json_integer_pattern(void)
{
    return INTEGER_PATTERN;
}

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
        strbuf_append_str(sb, "{\"nullable\":true,\"enum\":[null]}");
    } else {
        strbuf_append_str(sb, "{\"type\":\"null\"}");
    }
}

static bool append_schema_of(StrBuf *sb, EastType *t, SchemaCtx *ctx);

static bool append_schema_of(StrBuf *sb, EastType *t, SchemaCtx *ctx)
{
    if (ctx->failed || sb->failed) return false;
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
        return !sb->failed;

    case EAST_TYPE_BOOLEAN:
        strbuf_append_str(sb, "{\"type\":\"boolean\"}");
        return !sb->failed;

    case EAST_TYPE_STRING:
        strbuf_append_str(sb, "{\"type\":\"string\"}");
        return !sb->failed;

    case EAST_TYPE_INTEGER:
        strbuf_append_str(sb, "{\"type\":\"string\",\"pattern\":");
        strbuf_append_json_text(sb, INTEGER_PATTERN);
        strbuf_append_str(sb, ",\"x-east-type\":\"Integer\"}");
        return !sb->failed;

    case EAST_TYPE_FLOAT:
        strbuf_append_str(
            sb, "{\"oneOf\":[{\"type\":\"number\"},{\"type\":\"string\",\"enum\":[\"-0.0\","
                "\"-Infinity\",\"Infinity\",\"NaN\"]}],\"x-east-type\":\"Float\"}");
        return !sb->failed;

    case EAST_TYPE_DATETIME:
        strbuf_append_str(
            sb, "{\"type\":\"string\",\"format\":\"date-time\",\"x-east-type\":\"DateTime\"}");
        return !sb->failed;

    case EAST_TYPE_BLOB:
        strbuf_append_str(
            sb,
            "{\"type\":\"string\",\"pattern\":\"^0x(?:[0-9a-f]{2})*$\",\"x-east-type\":\"Blob\"}");
        return !sb->failed;

    case EAST_TYPE_ARRAY:
        strbuf_append_str(sb, "{\"type\":\"array\",\"items\":");
        if (!append_schema_of(sb, t->data.element, ctx)) return false;
        strbuf_append_char(sb, '}');
        return !sb->failed;

    case EAST_TYPE_SET:
        strbuf_append_str(sb, "{\"type\":\"array\",\"items\":");
        if (!append_schema_of(sb, t->data.element, ctx)) return false;
        strbuf_append_str(sb, ",\"uniqueItems\":true,\"x-east-type\":\"Set\"}");
        return !sb->failed;

    case EAST_TYPE_VECTOR:
        strbuf_append_str(sb, "{\"type\":\"array\",\"items\":");
        if (!append_schema_of(sb, t->data.element, ctx)) return false;
        strbuf_append_str(sb, ",\"x-east-type\":\"Vector\"}");
        return !sb->failed;

    case EAST_TYPE_MATRIX:
        strbuf_append_str(sb, "{\"type\":\"array\",\"items\":{\"type\":\"array\",\"items\":");
        if (!append_schema_of(sb, t->data.element, ctx)) return false;
        strbuf_append_str(sb, "},\"x-east-type\":\"Matrix\"}");
        return !sb->failed;

    case EAST_TYPE_REF:
        strbuf_append_str(sb, "{\"type\":\"array\",\"items\":");
        if (!append_schema_of(sb, t->data.element, ctx)) return false;
        strbuf_append_str(sb, ",\"minItems\":1,\"maxItems\":1,\"x-east-type\":\"Ref\"}");
        return !sb->failed;

    case EAST_TYPE_DICT:
        strbuf_append_str(
            sb, "{\"type\":\"array\",\"items\":{\"type\":\"object\",\"properties\":{\"key\":");
        if (!append_schema_of(sb, t->data.dict.key, ctx)) return false;
        strbuf_append_str(sb, ",\"value\":");
        if (!append_schema_of(sb, t->data.dict.value, ctx)) return false;
        strbuf_append_str(sb, "},\"required\":[\"key\",\"value\"],\"additionalProperties\":false},"
                              "\"uniqueItems\":true,\"x-east-type\":\"Dict\"}");
        return !sb->failed;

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
                strbuf_fail(sb);
                return false;
            }
            /* Walk fields in declared struct order first so recursive defs get
             * encounter-order names identical to TypeScript and Python. */
            for (size_t i = 0; i < n; i++) {
                StrBuf fs = strbuf_new(128);
                if (!append_schema_of(&fs, fields[i].type, ctx) || fs.failed) {
                    if (fs.failed) strbuf_fail(sb);
                    free(fs.data);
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

        strbuf_append_str(sb, "{\"type\":\"object\",\"properties\":{");
        bool first = true;
        /* Emit ECMA-262 array-index properties first in ascending numeric order. */
        for (size_t k = 0; k < num_idx; k++) {
            size_t i = idx_fields[k].field_idx;
            if (!first) strbuf_append_char(sb, ',');
            first = false;
            strbuf_append_json_text(sb, fields[i].name);
            strbuf_append_char(sb, ':');
            strbuf_append_str(sb, field_schemas[i]);
        }
        /* Emit remaining properties in declared struct order. */
        for (size_t i = 0; i < n; i++) {
            uint32_t dummy = 0;
            if (parse_js_array_index(fields[i].name, &dummy)) continue;
            if (!first) strbuf_append_char(sb, ',');
            first = false;
            strbuf_append_json_text(sb, fields[i].name);
            strbuf_append_char(sb, ':');
            strbuf_append_str(sb, field_schemas[i]);
        }
        strbuf_append_str(sb, "},\"required\":[");
        for (size_t i = 0; i < n; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            strbuf_append_json_text(sb, fields[i].name);
        }
        strbuf_append_str(sb, "],\"additionalProperties\":false}");

        for (size_t i = 0; i < n; i++)
            free(field_schemas[i]);
        free(field_schemas);
        free(idx_fields);
        return !sb->failed;
    }

    case EAST_TYPE_VARIANT: {
        EastType *flat = json_flat_option_payload(t);
        if (flat != NULL) {
            strbuf_append_str(sb, "{\"oneOf\":[");
            append_null_schema(sb, ctx->draft);
            strbuf_append_char(sb, ',');
            if (!append_schema_of(sb, flat, ctx)) return false;
            strbuf_append_str(sb, "],\"x-east-type\":\"Option\"}");
            return !sb->failed;
        }
        size_t n = t->data.variant.num_cases;
        const EastTypeField *cases = t->data.variant.cases;
        strbuf_append_str(sb, "{\"oneOf\":[");
        for (size_t i = 0; i < n; i++) {
            if (i > 0) strbuf_append_char(sb, ',');
            strbuf_append_str(sb, "{\"type\":\"object\",\"properties\":{\"type\":");
            if (ctx->draft == DRAFT_OPENAPI_3_0) {
                strbuf_append_str(sb, "{\"enum\":[");
                strbuf_append_json_text(sb, cases[i].name);
                strbuf_append_str(sb, "]}");
            } else {
                strbuf_append_str(sb, "{\"const\":");
                strbuf_append_json_text(sb, cases[i].name);
                strbuf_append_char(sb, '}');
            }
            strbuf_append_str(sb, ",\"value\":");
            if (!append_schema_of(sb, cases[i].type, ctx)) return false;
            strbuf_append_str(
                sb, "},\"required\":[\"type\",\"value\"],\"additionalProperties\":false}");
        }
        strbuf_append_str(sb, "]}");
        return !sb->failed;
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
                strbuf_append_str(sb, "{\"$ref\":\"#/");
                strbuf_append_str(sb, defs_keyword(ctx->draft));
                strbuf_append_char(sb, '/');
                strbuf_append_str(sb, ctx->defs[i].name);
                strbuf_append_str(sb, "\"}");
                return !sb->failed;
            }
        }
        /* Reserve slot in encounter order before recursing. */
        if (ctx->num_defs == ctx->cap_defs) {
            size_t next = ctx->cap_defs ? ctx->cap_defs * 2 : 8;
            DefEntry *nd = realloc(ctx->defs, next * sizeof(DefEntry));
            if (!nd) {
                strbuf_fail(sb);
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
            strbuf_fail(sb);
            return false;
        }

        StrBuf def_sb = strbuf_new(256);
        if (!append_schema_of(&def_sb, t->data.recursive.node, ctx) || def_sb.failed) {
            if (def_sb.failed) strbuf_fail(sb);
            free(def_sb.data);
            return false;
        }
        ctx->defs[slot].schema = def_sb.data;

        strbuf_append_str(sb, "{\"$ref\":\"#/");
        strbuf_append_str(sb, defs_keyword(ctx->draft));
        strbuf_append_char(sb, '/');
        strbuf_append_str(sb, ctx->defs[slot].name);
        strbuf_append_str(sb, "\"}");
        return !sb->failed;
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
        if (error_out)
            *error_out = east_strfmt("unsupported draft \"%s\"; expected \"2020-12\", "
                                     "\"draft-07\", or \"openapi-3.0\"",
                                     draft_str);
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

    StrBuf body = strbuf_new(256);
    if (!append_schema_of(&body, type, &ctx) || body.failed) {
        if (body.failed) set_error(error_out, "jsonSchemaFor: out of memory");
        free(body.data);
        ctx_free(&ctx);
        return NULL;
    }

    StrBuf out = strbuf_new(body.len + 128);
    strbuf_append_char(&out, '{');
    bool has_prop = false;
    if (schema_uri != NULL) {
        strbuf_append_str(&out, "\"$schema\":");
        strbuf_append_json_text(&out, schema_uri);
        has_prop = true;
    }
    /* Splice the inner properties of `body` (strip outer '{' and '}'). */
    if (body.len >= 2 && body.data[0] == '{' && body.data[body.len - 1] == '}') {
        size_t inner_len = body.len - 2;
        if (inner_len > 0) {
            if (has_prop) strbuf_append_char(&out, ',');
            strbuf_append(&out, body.data + 1, inner_len);
            has_prop = true;
        }
    }
    if (ctx.num_defs > 0) {
        if (has_prop) strbuf_append_char(&out, ',');
        strbuf_append_json_text(&out, defs_keyword(draft));
        strbuf_append_str(&out, ":{");
        for (size_t i = 0; i < ctx.num_defs; i++) {
            if (i > 0) strbuf_append_char(&out, ',');
            strbuf_append_json_text(&out, ctx.defs[i].name);
            strbuf_append_char(&out, ':');
            strbuf_append_str(&out, ctx.defs[i].schema);
        }
        strbuf_append_char(&out, '}');
    }
    strbuf_append_char(&out, '}');

    free(body.data);
    ctx_free(&ctx);
    if (out.failed) {
        free(out.data);
        set_error(error_out, "jsonSchemaFor: out of memory");
        return NULL;
    }
    return out.data;
}
