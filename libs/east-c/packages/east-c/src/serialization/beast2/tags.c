/*
 * BEAST2 tag bytes, kind→tag mapping, and low-level shared helpers.
 *
 * These constants and helpers are shared across all beast2 .c source
 * files via beast2/internal.h.
 */

#include "internal.h"

#include <math.h>

/* Map EastTypeKind → tag byte */
const uint8_t BEAST2_TAG_FOR_KIND[] = {
    [EAST_TYPE_NEVER] = BEAST2_TAG_NEVER,
    [EAST_TYPE_NULL] = BEAST2_TAG_NULL,
    [EAST_TYPE_BOOLEAN] = BEAST2_TAG_BOOLEAN,
    [EAST_TYPE_INTEGER] = BEAST2_TAG_INTEGER,
    [EAST_TYPE_FLOAT] = BEAST2_TAG_FLOAT,
    [EAST_TYPE_STRING] = BEAST2_TAG_STRING,
    [EAST_TYPE_DATETIME] = BEAST2_TAG_DATETIME,
    [EAST_TYPE_BLOB] = BEAST2_TAG_BLOB,
    [EAST_TYPE_ARRAY] = BEAST2_TAG_ARRAY,
    [EAST_TYPE_SET] = BEAST2_TAG_SET,
    [EAST_TYPE_DICT] = BEAST2_TAG_DICT,
    [EAST_TYPE_STRUCT] = BEAST2_TAG_STRUCT,
    [EAST_TYPE_VARIANT] = BEAST2_TAG_VARIANT,
    [EAST_TYPE_REF] = BEAST2_TAG_REF,
    [EAST_TYPE_RECURSIVE] = BEAST2_TAG_RECURSIVE,
    [EAST_TYPE_FUNCTION] = BEAST2_TAG_FUNCTION,
    [EAST_TYPE_ASYNC_FUNCTION] = BEAST2_TAG_ASYNC_FN,
    [EAST_TYPE_VECTOR] = BEAST2_TAG_VECTOR,
    [EAST_TYPE_MATRIX] = BEAST2_TAG_MATRIX,
};

/* Magic bytes for beast2-full format */
const uint8_t BEAST2_MAGIC[8] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0x04};

/* v5 container magic (version byte 0x05) and v5 footer magic (0xF5) */
const uint8_t BEAST2_MAGIC_V5[8] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0x05};
const uint8_t BEAST2_FOOTER_MAGIC_V5[8] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0xF5};

/* ================================================================== */
/*  Zero-width types                                                   */
/* ================================================================== */

/* The structs b2_struct_is_zero_width has answered for, by pointer: every
 * constructed type is interned and lives until east_type_registry_clear,
 * which clears this with the type-section cache, so a pointer names one type
 * for as long as it is here. Open addressing at most half full; a slot's
 * `zero` is its answer, `type` NULL an empty slot. Single-thread contract
 * (east.h). */
typedef struct {
    const EastType *type;
    bool zero;
} B2ZeroWidthSlot;

static B2ZeroWidthSlot *g_zw_slots = NULL;
static size_t g_zw_mask = 0;
static size_t g_zw_count = 0;

void b2_zero_width_memo_clear(void)
{
    free(g_zw_slots);
    g_zw_slots = NULL;
    g_zw_mask = 0;
    g_zw_count = 0;
}

/* The slot of `type`: its own, or the empty one it would take. */
static B2ZeroWidthSlot *zw_slot(const EastType *type)
{
    size_t j = b2_hash_ptr((uintptr_t)type) & g_zw_mask;
    while (g_zw_slots[j].type && g_zw_slots[j].type != type)
        j = (j + 1) & g_zw_mask;
    return &g_zw_slots[j];
}

/* 1 when `type` is known zero-width, 0 when known not, -1 when unknown. */
static int zw_known(const EastType *type)
{
    if (!g_zw_slots) return -1;
    const B2ZeroWidthSlot *s = zw_slot(type);
    return s->type ? (int)s->zero : -1;
}

/* Records an answer; false when memory cannot be had for it. */
static bool zw_remember(const EastType *type, bool zero)
{
    if (!g_zw_slots || (g_zw_count + 1) * 2 > g_zw_mask + 1) {
        size_t cap = g_zw_slots ? (g_zw_mask + 1) * 2 : 64;
        B2ZeroWidthSlot *slots = calloc(cap, sizeof(*slots));
        if (!slots) return false;
        B2ZeroWidthSlot *old = g_zw_slots;
        size_t old_cap = old ? g_zw_mask + 1 : 0;
        g_zw_slots = slots;
        g_zw_mask = cap - 1;
        for (size_t i = 0; i < old_cap; i++)
            if (old[i].type) *zw_slot(old[i].type) = old[i];
        free(old);
    }
    B2ZeroWidthSlot *s = zw_slot(type);
    if (!s->type) {
        s->type = type;
        g_zw_count++;
    }
    s->zero = zero;
    return true;
}

/* A struct whose fields are all Null, Never or Struct: whether its nested
 * structs are all zero-width too. Each struct is looked at once — a type
 * table can share one struct as both fields of the next, 64 deep — and
 * remembered, and the walk keeps its own stack, so neither time nor the C
 * stack grows with how the structs nest. False when memory cannot be had,
 * which bounds such a container by its bytes: its decode then fails. */
static bool zw_struct(const EastType *root)
{
    int known = zw_known(root);
    if (known >= 0) return known == 1;

    typedef struct {
        const EastType *type;
        size_t next; /* the field looked at next */
    } Frame;
    Frame inline_frames[16];
    Frame *frames = inline_frames;
    size_t cap = 16, depth = 0;
    bool zero = true;
    frames[depth++] = (Frame){root, 0};
    while (depth > 0) {
        Frame *top = &frames[depth - 1];
        if (top->next == top->type->data.struct_.num_fields) {
            if (!zw_remember(top->type, true)) {
                zero = false;
                break;
            }
            depth--;
            continue;
        }
        const EastType *field = top->type->data.struct_.fields[top->next++].type;
        if (field && (field->kind == EAST_TYPE_NULL || field->kind == EAST_TYPE_NEVER)) continue;
        int answer = field && field->kind == EAST_TYPE_STRUCT ? zw_known(field) : 0;
        if (answer == 1) continue;
        if (answer == 0) {
            /* Every struct open on the stack holds the one above it. */
            zero = false;
            for (size_t i = 0; i < depth; i++)
                zw_remember(frames[i].type, false);
            break;
        }
        if (depth == cap) {
            size_t grown_cap = cap * 2;
            Frame *grown = malloc(grown_cap * sizeof(*grown));
            if (!grown) {
                zero = false;
                break;
            }
            memcpy(grown, frames, depth * sizeof(*grown));
            if (frames != inline_frames) free(frames);
            frames = grown;
            cap = grown_cap;
        }
        frames[depth++] = (Frame){field, 0};
    }
    if (frames != inline_frames) free(frames);
    return zero;
}

/* b2_type_is_zero_width's answer, out of line: the header answers every kind
 * but a Struct in place. */
bool b2_struct_is_zero_width(const EastType *type)
{
    if (!type) return false;
    switch (type->kind) {
    case EAST_TYPE_NULL:
    case EAST_TYPE_NEVER:
        return true;
    case EAST_TYPE_STRUCT: {
        /* A struct of zero-width fields is itself zero-width (an empty
         * struct trivially so). A field of another kind settles it at once,
         * as almost every struct's first field does; nested structs are
         * looked at once each (zw_struct). */
        bool nested = false;
        for (size_t i = 0; i < type->data.struct_.num_fields; i++) {
            const EastType *field = type->data.struct_.fields[i].type;
            if (!field) return false;
            if (field->kind == EAST_TYPE_NULL || field->kind == EAST_TYPE_NEVER) continue;
            if (field->kind != EAST_TYPE_STRUCT) return false;
            nested = true;
        }
        return !nested || zw_struct(type);
    }
    case EAST_TYPE_RECURSIVE:
        /* A recursive type always reaches a variant tag or a container
         * header, so it is never zero-width. */
        return false;
    default:
        return false;
    }
}

/* ================================================================== */
/*  A decoded function's IR                                            */
/* ================================================================== */

/* The Function node's fields and the Variable node's, by position (IRType,
 * libs/east/src/ir.ts): Function {type, loc_id, captures, parameters, body},
 * Variable {type, loc_id, name, mutable, captured}. */
#define B2_FUNCTION_CAPTURES 2
#define B2_FUNCTION_PARAMETERS 3
#define B2_VARIABLE_TYPE 0
#define B2_VARIABLE_NAME 2

/* Whether each item of `items` is a Variable node with its name a String. */
static bool b2_all_variables(EastValue *items, const char *what)
{
    for (size_t i = 0; i < items->data.array.len; i++) {
        EastValue *item = items->data.array.items[i];
        EastValue *fields =
            item && item->kind == EAST_VAL_VARIANT ? item->data.variant.value : NULL;
        EastValue *name = east_struct_get_field_idx(fields, B2_VARIABLE_NAME);
        if (strcmp(east_variant_case_name(item), "Variable") != 0 || !name ||
            name->kind != EAST_VAL_STRING || !east_struct_get_field_idx(fields, B2_VARIABLE_TYPE)) {
            char msg[160];
            snprintf(msg, sizeof msg, "beast2: a function's %s %zu is a %s node, not a Variable",
                     what, i,
                     item && item->kind == EAST_VAL_VARIANT ? east_variant_case_name(item)
                                                            : "non-IR");
            east_builtin_error(msg);
            return false;
        }
    }
    return true;
}

bool b2_function_ir_parts(EastValue *ir_value, bool async, EastValue **captures,
                          EastValue **parameters)
{
    *captures = NULL;
    *parameters = NULL;
    /* The words TypeScript's decoder refuses a function's IR with. */
    const char *want = async ? "AsyncFunction" : "Function";
    const char *got = ir_value && ir_value->kind == EAST_VAL_VARIANT
                          ? east_variant_case_name(ir_value)
                          : "a value that is no IR";
    if (strcmp(got, want) != 0) {
        char msg[160];
        snprintf(msg, sizeof msg, "Expected %s IR, got %s", want, got);
        east_builtin_error(msg);
        return false;
    }
    EastValue *fields = ir_value->data.variant.value;
    EastValue *caps = east_struct_get_field_idx(fields, B2_FUNCTION_CAPTURES);
    EastValue *params = east_struct_get_field_idx(fields, B2_FUNCTION_PARAMETERS);
    if (!caps || caps->kind != EAST_VAL_ARRAY || !params || params->kind != EAST_VAL_ARRAY) {
        east_builtin_error("beast2: a function's IR holds no captures or parameters");
        return false;
    }
    if (!b2_all_variables(caps, "capture") || !b2_all_variables(params, "parameter")) return false;
    *captures = caps;
    *parameters = params;
    return true;
}

const char *b2_variable_name(EastValue *variable)
{
    return east_struct_get_field_idx(variable->data.variant.value, B2_VARIABLE_NAME)
        ->data.string.data;
}

EastValue *b2_variable_type(EastValue *variable)
{
    return east_struct_get_field_idx(variable->data.variant.value, B2_VARIABLE_TYPE);
}

EastValue *b2_decode_closure(EastValue *ir_value, bool async, const uint8_t *data, size_t len,
                             size_t *offset, B2CaptureReader read, void *ctx, bool frozen,
                             EastSourceMap *sm, const char *bind_failed)
{
    /* The captures and parameters straight from the IR value (the IRNode is
     * built at the first east_call), checked before any part of it is used. */
    EastValue *caps_arr, *params_arr;
    if (!b2_function_ir_parts(ir_value, async, &caps_arr, &params_arr)) {
        east_value_release(ir_value);
        return NULL;
    }
    size_t ncaps_ir = caps_arr->data.array.len;
    size_t nparams = params_arr->data.array.len;

    uint64_t ncaps;
    if (!read_varint_checked(data, len, offset, &ncaps)) {
        east_value_release(ir_value);
        return NULL;
    }
    if (ncaps != ncaps_ir) {
        char msg[128];
        snprintf(msg, sizeof msg, "Capture count mismatch: IR has %zu, data has %llu", ncaps_ir,
                 (unsigned long long)ncaps);
        east_builtin_error(msg);
        east_value_release(ir_value);
        return NULL;
    }

    /* Each capture's value, read as its variable's type. */
    Environment *captures_env = env_new(NULL);
    if (!captures_env) {
        east_value_release(ir_value);
        return NULL;
    }
    for (uint64_t i = 0; i < ncaps; i++) {
        EastValue *cap_var = caps_arr->data.array.items[i];
        EastType *cap_type = east_type_from_value(b2_variable_type(cap_var));
        EastValue *cap_val = read(data, len, offset, cap_type, ctx);
        if (cap_type) east_type_release(cap_type);
        if (!cap_val) {
            env_release(captures_env);
            east_value_release(ir_value);
            return NULL;
        }
        /* env_set has no result: a binding it could not make for want of
         * memory reads back as something else, and fails the decode rather
         * than leave the closure a capture short. */
        const char *cap_name = b2_variable_name(cap_var);
        env_set(captures_env, cap_name, cap_val);
        bool bound = env_get(captures_env, cap_name) == cap_val;
        east_value_release(cap_val);
        if (!bound) {
            east_builtin_error(bind_failed);
            env_release(captures_env);
            east_value_release(ir_value);
            return NULL;
        }
    }

    captures_env->frozen = frozen;

    /* The compiled function (its IR body set lazily on the first east_call)
     * owns everything put in it, so one free releases all of it. */
    EastCompiledFn *fn = calloc(1, sizeof(EastCompiledFn));
    if (!fn) {
        env_release(captures_env);
        east_value_release(ir_value);
        return NULL;
    }
    fn->ir = NULL; /* lazy — converted from source_ir on first call */
    fn->captures = captures_env;
    fn->source_ir = ir_value;
    fn->platform = NULL; /* what is read has none, whoever reads it */
    fn->builtins = NULL; /* the language's own */
    /* The decode's source map, shared: the closure takes its own reference
     * (released with the function), so it still resolves — and re-encodes —
     * its loc_ids after the decode, reader or pager that read the map has
     * been torn down. */
    fn->source_map = sm;
    east_source_map_retain(sm);

    fn->param_names = calloc(nparams ? nparams : 1, sizeof(char *));
    if (!fn->param_names) {
        east_compiled_fn_free(fn);
        return NULL;
    }
    fn->num_params = nparams;
    for (size_t i = 0; i < nparams; i++) {
        fn->param_names[i] = strdup(b2_variable_name(params_arr->data.array.items[i]));
        if (!fn->param_names[i]) {
            east_compiled_fn_free(fn);
            return NULL;
        }
    }

    EastValue *result = east_function_value(fn);
    if (!result) east_compiled_fn_free(fn);
    return result;
}

/* ================================================================== */
/*  Helpers for little-endian float writing/reading                    */
/* ================================================================== */

void b2_write_float64_le(ByteBuffer *buf, double val)
{
    /* A NaN is written as the one NaN every runtime writes,
     * 0x7FF8000000000000: the bits a NaN happens to carry — x86's default NaN
     * has its sign set — are not part of the value. */
    static const uint8_t canonical_nan[8] = {0, 0, 0, 0, 0, 0, 0xf8, 0x7f};
    if (isnan(val)) {
        byte_buffer_write_bytes(buf, canonical_nan, 8);
        return;
    }
    uint8_t bytes[8];
    memcpy(bytes, &val, 8);
    /* On big-endian systems this would need byte-swapping.
     * Assuming little-endian (x86, ARM LE) for simplicity. */
    byte_buffer_write_bytes(buf, bytes, 8);
}

double b2_read_float64_le(const uint8_t *data, size_t *offset)
{
    double val;
    memcpy(&val, data + *offset, 8);
    *offset += 8;
    return val;
}

const uint8_t *b2_read_string_view(const uint8_t *data, size_t len, size_t *offset, size_t *out_len)
{
    uint64_t slen;
    if (!read_varint_checked(data, len, offset, &slen)) {
        *out_len = 0;
        return NULL;
    }
    /* Overflow-safe bounds check: *offset <= len here, so len - *offset
     * cannot underflow, and a huge slen cannot wrap the comparison. */
    if (slen > len - *offset) {
        *out_len = 0;
        return NULL;
    }
    const uint8_t *bytes = data + *offset;
    *offset += (size_t)slen;
    *out_len = (size_t)slen;
    return bytes;
}

/* Read a varint-prefixed string, returning malloc'd string and setting *out_len */
char *b2_read_string_varint(const uint8_t *data, size_t len, size_t *offset, size_t *out_len)
{
    size_t slen;
    const uint8_t *bytes = b2_read_string_view(data, len, offset, &slen);
    if (!bytes) {
        *out_len = 0;
        return NULL;
    }
    char *str = malloc(slen + 1);
    if (!str) {
        *out_len = 0;
        return NULL;
    }
    memcpy(str, bytes, slen);
    str[slen] = '\0';
    *out_len = slen;
    return str;
}
