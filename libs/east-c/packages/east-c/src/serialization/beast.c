/*
 * Beast v1 binary serialization for East types.
 *
 * Format: 8-byte magic header + type schema + value data.
 *
 * Uses "twiddled big-endian" encoding for integers and floats to enable
 * memcmp-based ordering of encoded values.
 *
 * Type schema encoding:
 *   Type bytes (single byte, NOT varint):
 *     0:Array  1:Blob  2:Boolean  3:DateTime  4:Dict  5:Float  6:Integer
 *     8:Null  9:Set  10:String  11:Struct  13:Variant
 *     (7 and 12 are reserved/unused)
 *
 * Value encoding:
 *   Null:     0 bytes
 *   Boolean:  1 byte (0x00 or 0x01)
 *   Integer:  twiddled big-endian int64 (XOR sign bit, big-endian)
 *   Float:    twiddled big-endian double (sign-dependent XOR, big-endian)
 *   String:   UTF-8 bytes + null terminator
 *   DateTime: twiddled big-endian int64 (same as Integer)
 *   Blob:     8-byte big-endian length + raw bytes
 *   Array:    continuation byte per element (0x01 + elem)* + 0x00
 *   Set:      continuation byte per element (0x01 + elem)* + 0x00
 *   Dict:     continuation byte per entry (0x01 + key + val)* + 0x00
 *   Struct:   fields in schema order, no separators
 *   Variant:  1-byte case index + case value
 *
 * A type beast v1 has no form for (Never, Ref, Vector, Matrix, Function,
 * AsyncFunction, Recursive) is refused, encoding and decoding, as TypeScript
 * refuses it. What is decoded is held to the format as TypeScript reads it:
 * a continuation byte is 0x01 or the 0x00 that ends its collection, a field
 * or case list ends in 0x00, and the value is the whole of the data.
 */

#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/serialization.h"
#include "east/types.h"
#include "east/values.h"
#include "beast2/internal.h" /* BEAST2_MAX_DEPTH */
#include "binary_utils.h"
#include "../cold_path.h"
#include "value_kind.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ================================================================== */
/*  Magic header                                                       */
/* ================================================================== */

static const uint8_t BEAST_MAGIC[8] = {0x45, 0x61, 0x73, 0x74, 0x00, 0xEA, 0x57, 0xFF};

/* ================================================================== */
/*  Beast v1 Type Schema Encoding                                      */
/* ================================================================== */

/*
 * Beast v1 type byte tags (single byte, NOT varint):
 *   0:Array  1:Blob  2:Boolean  3:DateTime  4:Dict  5:Float  6:Integer
 *   8:Null  9:Set  10:String  11:Struct  13:Variant
 */

#define BEAST_TYPE_ARRAY 0
#define BEAST_TYPE_BLOB 1
#define BEAST_TYPE_BOOLEAN 2
#define BEAST_TYPE_DATETIME 3
#define BEAST_TYPE_DICT 4
#define BEAST_TYPE_FLOAT 5
#define BEAST_TYPE_INTEGER 6
/* 7 is reserved */
#define BEAST_TYPE_NULL 8
#define BEAST_TYPE_SET 9
#define BEAST_TYPE_STRING 10
#define BEAST_TYPE_STRUCT 11
/* 12 is reserved */
#define BEAST_TYPE_VARIANT 13

/* The refusal of a type beast v1 has no form for, posted as TypeScript words
 * it; false. */
static bool beast_unsupported(EastTypeKind kind)
{
    switch (kind) {
    case EAST_TYPE_REF:
        east_builtin_error("Beast v1 format does not support ref types");
        break;
    case EAST_TYPE_VECTOR:
        east_builtin_error("Beast v1 format does not support Vector types");
        break;
    case EAST_TYPE_MATRIX:
        east_builtin_error("Beast v1 format does not support Matrix types");
        break;
    case EAST_TYPE_RECURSIVE:
        east_builtin_error("Beast v1 format does not support recursive types");
        break;
    case EAST_TYPE_FUNCTION:
        east_builtin_error("Functions cannot be serialized");
        break;
    case EAST_TYPE_ASYNC_FUNCTION:
        east_builtin_error("AsyncFunctions cannot be serialized");
        break;
    default:
        east_builtin_error("Unsupported type for Beast v1: Never");
        break;
    }
    return false;
}

/* Posts why data does not decode, as TypeScript words it: `what` that ends
 * before it is whole, read from `at`. NULL. */
static EAST_COLD_PATH EastValue *beast_underflow(const char *what, size_t at)
{
    char msg[128];
    snprintf(msg, sizeof msg, "Buffer underflow reading %s at offset %zu", what, at);
    east_builtin_error(msg);
    return NULL;
}

/* The same of a byte that is not one `what` may be. */
static EAST_COLD_PATH EastValue *beast_invalid(const char *what, uint8_t byte, size_t at)
{
    char msg[128];
    snprintf(msg, sizeof msg, "Invalid %s %u at offset %zu", what, (unsigned)byte, at);
    east_builtin_error(msg);
    return NULL;
}

/* The type's schema; false for a type beast v1 has no form for. The type is
 * the program's, so its depth is the program's too. */
static bool beast_encode_type(ByteBuffer *buf, EastType *type)
{
    if (!type) return false;

    switch (type->kind) {
    case EAST_TYPE_NULL:
        byte_buffer_write_u8(buf, BEAST_TYPE_NULL);
        return true;

    case EAST_TYPE_BOOLEAN:
        byte_buffer_write_u8(buf, BEAST_TYPE_BOOLEAN);
        return true;

    case EAST_TYPE_INTEGER:
        byte_buffer_write_u8(buf, BEAST_TYPE_INTEGER);
        return true;

    case EAST_TYPE_FLOAT:
        byte_buffer_write_u8(buf, BEAST_TYPE_FLOAT);
        return true;

    case EAST_TYPE_STRING:
        byte_buffer_write_u8(buf, BEAST_TYPE_STRING);
        return true;

    case EAST_TYPE_DATETIME:
        byte_buffer_write_u8(buf, BEAST_TYPE_DATETIME);
        return true;

    case EAST_TYPE_BLOB:
        byte_buffer_write_u8(buf, BEAST_TYPE_BLOB);
        return true;

    case EAST_TYPE_ARRAY:
        byte_buffer_write_u8(buf, BEAST_TYPE_ARRAY);
        return beast_encode_type(buf, type->data.element);

    case EAST_TYPE_SET:
        byte_buffer_write_u8(buf, BEAST_TYPE_SET);
        return beast_encode_type(buf, type->data.element);

    case EAST_TYPE_DICT:
        byte_buffer_write_u8(buf, BEAST_TYPE_DICT);
        return beast_encode_type(buf, type->data.dict.key) &&
               beast_encode_type(buf, type->data.dict.value);

    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT: {
        bool is_struct = type->kind == EAST_TYPE_STRUCT;
        byte_buffer_write_u8(buf, is_struct ? BEAST_TYPE_STRUCT : BEAST_TYPE_VARIANT);
        size_t n = is_struct ? type->data.struct_.num_fields : type->data.variant.num_cases;
        EastTypeField *fields = is_struct ? type->data.struct_.fields : type->data.variant.cases;
        for (size_t i = 0; i < n; i++) {
            /* Entry: 0x01 + null-terminated name + its type */
            byte_buffer_write_u8(buf, 0x01);
            const char *name = fields[i].name;
            byte_buffer_write_bytes(buf, (const uint8_t *)name, strlen(name));
            byte_buffer_write_u8(buf, 0x00); /* null terminator for name */
            if (!beast_encode_type(buf, fields[i].type)) return false;
        }
        /* Terminator byte */
        byte_buffer_write_u8(buf, 0x00);
        return true;
    }

    case EAST_TYPE_NEVER:
    case EAST_TYPE_REF:
    case EAST_TYPE_VECTOR:
    case EAST_TYPE_MATRIX:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
    case EAST_TYPE_RECURSIVE:
        return beast_unsupported(type->kind);
    }
    return false;
}

/* Frees the first `count` names and both arrays of a field or case list */
static void beast_fields_free(void *names, void *types, size_t count)
{
    for (size_t i = 0; i < count; i++)
        free(((char **)names)[i]);
    free(names);
    free(types);
}

/* The type of the schema at data[*offset], `depth` levels below the root.
 * The schema is untrusted bytes, recursed into once per level: past
 * BEAST2_MAX_DEPTH, the bound beast2's decoders hold their own recursion to,
 * or past what the thread's stack holds, as they are (stack_guard.h), it is
 * refused. NULL for anything that is no schema. */
static EastType *beast_decode_type(const uint8_t *data, size_t len, size_t *offset, size_t depth)
{
    if (depth >= BEAST2_MAX_DEPTH || east_stack_exhausted() || *offset >= len) return NULL;

    uint8_t tag = data[(*offset)++];

    switch (tag) {
    case BEAST_TYPE_NULL:
        return &east_null_type;

    case BEAST_TYPE_BOOLEAN:
        return &east_boolean_type;

    case BEAST_TYPE_INTEGER:
        return &east_integer_type;

    case BEAST_TYPE_FLOAT:
        return &east_float_type;

    case BEAST_TYPE_STRING:
        return &east_string_type;

    case BEAST_TYPE_DATETIME:
        return &east_datetime_type;

    case BEAST_TYPE_BLOB:
        return &east_blob_type;

    case BEAST_TYPE_ARRAY:
        return east_array_type(beast_decode_type(data, len, offset, depth + 1));

    case BEAST_TYPE_SET:
        return east_set_type(beast_decode_type(data, len, offset, depth + 1));

    case BEAST_TYPE_DICT: {
        EastType *key = beast_decode_type(data, len, offset, depth + 1);
        if (!key) return NULL;
        return east_dict_type(key, beast_decode_type(data, len, offset, depth + 1));
    }

    case BEAST_TYPE_STRUCT:
    case BEAST_TYPE_VARIANT: {
        /* Entries until the 0x00 that ends them, as TypeScript reads them:
         * any other byte there is no schema */
        void *names = NULL, *types = NULL;
        size_t count = 0, names_cap = 0, types_cap = 0;
        EastType *t = NULL;
        while (*offset < len && data[*offset] == 0x01) {
            (*offset)++; /* consume 0x01 */

            /* Read null-terminated name */
            const uint8_t *start = data + *offset;
            const uint8_t *end = memchr(start, 0x00, len - *offset);
            if (!end) goto done; /* Unterminated name */
            size_t name_len = (size_t)(end - start);
            *offset += name_len + 1;

            if (!east_grow(&names, &names_cap, count + 1, sizeof(char *)) ||
                !east_grow(&types, &types_cap, count + 1, sizeof(EastType *)))
                goto done;
            char *name = malloc(name_len + 1);
            if (!name) goto done;
            memcpy(name, start, name_len);
            name[name_len] = '\0';
            ((char **)names)[count] = name;

            /* Decode the entry's type */
            EastType *ftype = beast_decode_type(data, len, offset, depth + 1);
            if (!ftype) {
                free(name);
                goto done;
            }
            ((EastType **)types)[count++] = ftype;
        }
        if (*offset >= len || data[*offset] != 0x00) goto done;
        (*offset)++;
        t = tag == BEAST_TYPE_STRUCT
                ? east_struct_type((const char **)names, (EastType **)types, count)
                : east_variant_type((const char **)names, (EastType **)types, count);
    done:
        beast_fields_free(names, types, count);
        return t;
    }

    default:
        return NULL;
    }
}

/* ================================================================== */
/*  Twiddled Big-Endian Helpers                                        */
/* ================================================================== */

/*
 * Write a twiddled big-endian int64:
 *   1. XOR with 0x8000000000000000 (flip sign bit)
 *   2. Write 8 bytes in big-endian order
 */
static void write_twiddled_int64(ByteBuffer *buf, int64_t val)
{
    uint64_t u = (uint64_t)val ^ UINT64_C(0x8000000000000000);
    uint8_t bytes[8];
    bytes[0] = (uint8_t)(u >> 56);
    bytes[1] = (uint8_t)(u >> 48);
    bytes[2] = (uint8_t)(u >> 40);
    bytes[3] = (uint8_t)(u >> 32);
    bytes[4] = (uint8_t)(u >> 24);
    bytes[5] = (uint8_t)(u >> 16);
    bytes[6] = (uint8_t)(u >> 8);
    bytes[7] = (uint8_t)(u);
    byte_buffer_write_bytes(buf, bytes, 8);
}

/*
 * Read a twiddled big-endian int64:
 *   1. Read 8 bytes big-endian as uint64
 *   2. XOR with 0x8000000000000000
 */
static int64_t read_twiddled_int64(const uint8_t *data, size_t *offset)
{
    uint64_t u = 0;
    u |= (uint64_t)data[*offset + 0] << 56;
    u |= (uint64_t)data[*offset + 1] << 48;
    u |= (uint64_t)data[*offset + 2] << 40;
    u |= (uint64_t)data[*offset + 3] << 32;
    u |= (uint64_t)data[*offset + 4] << 24;
    u |= (uint64_t)data[*offset + 5] << 16;
    u |= (uint64_t)data[*offset + 6] << 8;
    u |= (uint64_t)data[*offset + 7];
    *offset += 8;
    return (int64_t)(u ^ UINT64_C(0x8000000000000000));
}

/*
 * Write a twiddled big-endian double:
 *   1. Interpret IEEE 754 bits as uint64
 *   2. If sign bit 0 (positive/+0): XOR with 0x8000000000000000
 *   3. If sign bit 1 (negative/-0): flip ALL bits
 *   4. Write 8 bytes big-endian
 */
static void write_twiddled_float64(ByteBuffer *buf, double val)
{
    uint64_t u;
    memcpy(&u, &val, sizeof(u));

    if (u & UINT64_C(0x8000000000000000)) {
        /* Sign bit is set (negative) -- flip all bits */
        u = ~u;
    } else {
        /* Sign bit is clear (positive) -- flip sign bit only */
        u ^= UINT64_C(0x8000000000000000);
    }

    uint8_t bytes[8];
    bytes[0] = (uint8_t)(u >> 56);
    bytes[1] = (uint8_t)(u >> 48);
    bytes[2] = (uint8_t)(u >> 40);
    bytes[3] = (uint8_t)(u >> 32);
    bytes[4] = (uint8_t)(u >> 24);
    bytes[5] = (uint8_t)(u >> 16);
    bytes[6] = (uint8_t)(u >> 8);
    bytes[7] = (uint8_t)(u);
    byte_buffer_write_bytes(buf, bytes, 8);
}

/*
 * Read a twiddled big-endian double:
 *   1. Read 8 bytes big-endian as uint64
 *   2. If bit 63 is set (>= 0x8000000000000000): XOR with 0x8000000000000000
 *   3. Otherwise: flip ALL bits
 *   4. Interpret as double
 */
static double read_twiddled_float64(const uint8_t *data, size_t *offset)
{
    uint64_t u = 0;
    u |= (uint64_t)data[*offset + 0] << 56;
    u |= (uint64_t)data[*offset + 1] << 48;
    u |= (uint64_t)data[*offset + 2] << 40;
    u |= (uint64_t)data[*offset + 3] << 32;
    u |= (uint64_t)data[*offset + 4] << 24;
    u |= (uint64_t)data[*offset + 5] << 16;
    u |= (uint64_t)data[*offset + 6] << 8;
    u |= (uint64_t)data[*offset + 7];
    *offset += 8;

    if (u & UINT64_C(0x8000000000000000)) {
        /* Bit 63 is set: XOR with 0x8000000000000000 */
        u ^= UINT64_C(0x8000000000000000);
    } else {
        /* Bit 63 is clear: flip all bits */
        u = ~u;
    }

    double val;
    memcpy(&val, &u, sizeof(val));
    return val;
}

/*
 * Write a big-endian uint64 (for blob length).
 */
static void write_be_uint64(ByteBuffer *buf, uint64_t val)
{
    uint8_t bytes[8];
    bytes[0] = (uint8_t)(val >> 56);
    bytes[1] = (uint8_t)(val >> 48);
    bytes[2] = (uint8_t)(val >> 40);
    bytes[3] = (uint8_t)(val >> 32);
    bytes[4] = (uint8_t)(val >> 24);
    bytes[5] = (uint8_t)(val >> 16);
    bytes[6] = (uint8_t)(val >> 8);
    bytes[7] = (uint8_t)(val);
    byte_buffer_write_bytes(buf, bytes, 8);
}

/*
 * Read a big-endian uint64.
 */
static uint64_t read_be_uint64(const uint8_t *data, size_t *offset)
{
    uint64_t val = 0;
    val |= (uint64_t)data[*offset + 0] << 56;
    val |= (uint64_t)data[*offset + 1] << 48;
    val |= (uint64_t)data[*offset + 2] << 40;
    val |= (uint64_t)data[*offset + 3] << 32;
    val |= (uint64_t)data[*offset + 4] << 24;
    val |= (uint64_t)data[*offset + 5] << 16;
    val |= (uint64_t)data[*offset + 6] << 8;
    val |= (uint64_t)data[*offset + 7];
    *offset += 8;
    return val;
}

/* ================================================================== */
/*  Beast v1 Value Encoding                                            */
/* ================================================================== */

/* Writes `value` as `type`, a type beast_encode_type has written the schema
 * of. A container is read as the kind its type names only once its kind is
 * checked — once per container — and a paged collection is read whole first;
 * a variant's case is found by its name in `type`. A scalar is read through
 * the arm its type names: the type is the program's, which East's compilers
 * type. False for a value that cannot be written. */
static bool beast_encode_value(ByteBuffer *buf, EastValue *value, EastType *type)
{
    if (!type || !value) return false;

    switch (type->kind) {
    case EAST_TYPE_NULL:
        /* Null encodes as 0 bytes */
        return true;

    case EAST_TYPE_BOOLEAN:
        byte_buffer_write_u8(buf, value->data.boolean ? 0x01 : 0x00);
        return true;

    case EAST_TYPE_INTEGER:
        write_twiddled_int64(buf, value->data.integer);
        return true;

    case EAST_TYPE_FLOAT:
        write_twiddled_float64(buf, value->data.float64);
        return true;

    case EAST_TYPE_STRING: {
        /* UTF-8 bytes followed by null terminator */
        size_t slen = value->data.string.len;
        byte_buffer_write_bytes(buf, (const uint8_t *)value->data.string.data, slen);
        byte_buffer_write_u8(buf, 0x00);
        return true;
    }

    case EAST_TYPE_DATETIME:
        /* Same as integer: twiddled big-endian int64 (epoch millis) */
        write_twiddled_int64(buf, value->data.datetime);
        return true;

    case EAST_TYPE_BLOB: {
        /* 8-byte big-endian length + raw bytes */
        size_t blen = value->data.blob.len;
        write_be_uint64(buf, (uint64_t)blen);
        byte_buffer_write_bytes(buf, value->data.blob.data, blen);
        return true;
    }

    case EAST_TYPE_ARRAY: {
        /* Continuation byte pattern: (0x01 + elem)* + 0x00 */
        if (!east_codec_as_kind(&value, EAST_VAL_ARRAY)) return false;
        EastType *elem_type = type->data.element;
        size_t count = value->data.array.len;
        for (size_t i = 0; i < count; i++) {
            byte_buffer_write_u8(buf, 0x01);
            if (!beast_encode_value(buf, value->data.array.items[i], elem_type)) return false;
        }
        byte_buffer_write_u8(buf, 0x00);
        return true;
    }

    case EAST_TYPE_SET: {
        /* Continuation byte pattern: (0x01 + elem)* + 0x00; in order once,
         * so each element below is read without a sync */
        if (!east_codec_as_kind(&value, EAST_VAL_SET) || !east_set_sync(value)) return false;
        EastType *elem_type = type->data.element;
        size_t count = value->data.set.len;
        for (size_t i = 0; i < count; i++) {
            byte_buffer_write_u8(buf, 0x01);
            if (!beast_encode_value(buf, east_set_at(value, i), elem_type)) return false;
        }
        byte_buffer_write_u8(buf, 0x00);
        return true;
    }

    case EAST_TYPE_DICT: {
        /* Continuation byte pattern: (0x01 + key + val)* + 0x00 */
        if (!east_codec_as_kind(&value, EAST_VAL_DICT) || !east_dict_sync(value)) return false;
        EastType *key_type = type->data.dict.key;
        EastType *val_type = type->data.dict.value;
        size_t count = value->data.dict.len;
        for (size_t i = 0; i < count; i++) {
            byte_buffer_write_u8(buf, 0x01);
            if (!beast_encode_value(buf, east_dict_key_at(value, i), key_type) ||
                !beast_encode_value(buf, east_dict_val_at(value, i), val_type))
                return false;
        }
        byte_buffer_write_u8(buf, 0x00);
        return true;
    }

    case EAST_TYPE_STRUCT: {
        /* Fields encoded sequentially in schema order: a struct of the
         * type's fields, in its order */
        size_t nf = type->data.struct_.num_fields;
        if (value->kind != EAST_VAL_STRUCT || value->data.struct_.num_fields != nf) return false;
        for (size_t i = 0; i < nf; i++) {
            if (!beast_encode_value(buf, value->data.struct_.field_values[i],
                                    type->data.struct_.fields[i].type))
                return false;
        }
        return true;
    }

    case EAST_TYPE_VARIANT: {
        /* 1 byte: the case's index in `type` (0-based), then its value. The
         * byte holds the index as TypeScript's writeUint8 holds it. */
        if (value->kind != EAST_VAL_VARIANT) return false;
        size_t ci = east_codec_variant_case(type, value);
        if (ci == SIZE_MAX) return false;
        byte_buffer_write_u8(buf, (uint8_t)ci);
        return beast_encode_value(buf, value->data.variant.value,
                                  type->data.variant.cases[ci].type);
    }

    /* Unsupported types: refused by beast_encode_type before any value */
    case EAST_TYPE_NEVER:
    case EAST_TYPE_REF:
    case EAST_TYPE_VECTOR:
    case EAST_TYPE_MATRIX:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
    case EAST_TYPE_RECURSIVE:
        return false;
    }
    return false;
}

/* ================================================================== */
/*  Beast v1 Value Decoding                                            */
/* ================================================================== */

/* The continuation byte before a collection's next element: 1 for another,
 * 0 at its end, as TypeScript reads one; -1, with the reason posted, for the
 * end of the data — `what` names the byte then — or any other byte. */
static int beast_next(const uint8_t *data, size_t len, size_t *offset, const char *what)
{
    if (*offset >= len) {
        beast_underflow(what, *offset);
        return -1;
    }
    uint8_t byte = data[(*offset)++];
    if (byte <= 0x01) return byte;
    beast_invalid("continuation byte", byte, *offset - 1);
    return -1;
}

/* The value at data[*offset] of `type`, the caller's: its depth is the
 * type's, as a beast v1 type holds no Recursive. NULL for bytes that are not
 * one, and for want of memory. */
static EastValue *beast_decode_value(const uint8_t *data, size_t len, size_t *offset,
                                     EastType *type)
{
    if (!type) return NULL;

    switch (type->kind) {
    case EAST_TYPE_NULL:
        /* 0 bytes */
        return east_null();

    case EAST_TYPE_BOOLEAN: {
        if (*offset >= len) return beast_underflow("boolean", *offset);
        bool val = data[(*offset)++] != 0;
        return east_boolean(val);
    }

    case EAST_TYPE_INTEGER: {
        if (len - *offset < 8) return beast_underflow("int64", *offset);
        int64_t val = read_twiddled_int64(data, offset);
        return east_integer(val);
    }

    case EAST_TYPE_FLOAT: {
        if (len - *offset < 8) return beast_underflow("float64", *offset);
        double val = read_twiddled_float64(data, offset);
        return east_float(val);
    }

    case EAST_TYPE_STRING: {
        /* Read UTF-8 bytes until null terminator */
        const uint8_t *start = data + *offset;
        const uint8_t *end = *offset < len ? memchr(start, 0x00, len - *offset) : NULL;
        if (!end) {
            char msg[96];
            snprintf(msg, sizeof msg, "No null terminator found for string at offset %zu", *offset);
            east_builtin_error(msg);
            return NULL;
        }
        size_t slen = (size_t)(end - start);
        *offset += slen + 1; /* and the null terminator */
        return east_string_decode_utf8((const char *)start, slen);
    }

    case EAST_TYPE_DATETIME: {
        if (len - *offset < 8) return beast_underflow("int64", *offset);
        int64_t millis = read_twiddled_int64(data, offset);
        return east_datetime(millis);
    }

    case EAST_TYPE_BLOB: {
        if (len - *offset < 8) return beast_underflow("blob length", *offset);
        uint64_t blen = read_be_uint64(data, offset);
        /* Against what is left, never a sum that could wrap */
        if (blen > len - *offset) return beast_underflow("blob data", *offset);
        EastValue *val = east_blob(data + *offset, (size_t)blen);
        *offset += (size_t)blen;
        return val;
    }

    case EAST_TYPE_ARRAY: {
        /* Continuation byte pattern: (0x01 + elem)* + 0x00 */
        EastType *elem_type = type->data.element;
        EastValue *arr = east_array_new(elem_type);
        if (!arr) return NULL;
        int more;
        while ((more = beast_next(data, len, offset, "array continuation byte")) == 1) {
            EastValue *elem = beast_decode_value(data, len, offset, elem_type);
            size_t before = arr->data.array.len;
            if (elem) east_array_push(arr, elem);
            east_value_release(elem);
            if (!elem || arr->data.array.len == before) break;
        }
        if (more != 0) {
            east_value_release(arr);
            return NULL;
        }
        return arr;
    }

    case EAST_TYPE_SET: {
        /* Continuation byte pattern: (0x01 + elem)* + 0x00 */
        EastType *elem_type = type->data.element;
        EastValue *set = east_set_new(elem_type);
        if (!set) return NULL;
        int more;
        while ((more = beast_next(data, len, offset, "set continuation byte")) == 1) {
            EastValue *elem = beast_decode_value(data, len, offset, elem_type);
            if (!elem) break;
            bool kept = east_codec_set_insert(set, elem);
            east_value_release(elem);
            if (!kept) break;
        }
        if (more != 0) {
            east_value_release(set);
            return NULL;
        }
        return set;
    }

    case EAST_TYPE_DICT: {
        /* Continuation byte pattern: (0x01 + key + val)* + 0x00 */
        EastType *key_type = type->data.dict.key;
        EastType *val_type = type->data.dict.value;
        EastValue *dict = east_dict_new(key_type, val_type);
        if (!dict) return NULL;
        int more;
        while ((more = beast_next(data, len, offset, "dict continuation byte")) == 1) {
            EastValue *k = beast_decode_value(data, len, offset, key_type);
            EastValue *v = k ? beast_decode_value(data, len, offset, val_type) : NULL;
            bool kept = v && east_codec_dict_set(dict, k, v);
            east_value_release(k);
            east_value_release(v);
            if (!kept) break;
        }
        if (more != 0) {
            east_value_release(dict);
            return NULL;
        }
        return dict;
    }

    case EAST_TYPE_STRUCT: {
        /* Fields decoded sequentially in schema order */
        size_t nf = type->data.struct_.num_fields;
        const char **names = east_alloc_array(nf, sizeof(char *));
        EastValue **values = east_alloc_array(nf, sizeof(EastValue *));
        EastValue *result = NULL;
        size_t decoded = 0;
        if (names && values) {
            for (; decoded < nf; decoded++) {
                names[decoded] = type->data.struct_.fields[decoded].name;
                values[decoded] =
                    beast_decode_value(data, len, offset, type->data.struct_.fields[decoded].type);
                if (!values[decoded]) break;
            }
            /* The struct takes the reference to each value */
            if (decoded == nf) result = east_struct_new_owned(names, values, nf, type);
        }
        if (!result)
            for (size_t j = 0; j < decoded; j++)
                east_value_release(values[j]);
        free(names);
        free(values);
        return result;
    }

    case EAST_TYPE_VARIANT: {
        /* 1 byte: case index, then case value */
        if (*offset >= len) return beast_underflow("variant tag", *offset);
        uint8_t case_idx = data[(*offset)++];
        if (case_idx >= type->data.variant.num_cases)
            return beast_invalid("variant tag", case_idx, *offset - 1);

        /* case_idx already numeric from the byte */
        EastType *case_type = type->data.variant.cases[case_idx].type;

        EastValue *case_value = beast_decode_value(data, len, offset, case_type);
        if (!case_value) return NULL;

        EastValue *result = east_variant_new_idx(case_idx, case_value, type);
        east_value_release(case_value);
        return result;
    }

    /* Types beast v1 has no form for, as TypeScript refuses them */
    case EAST_TYPE_NEVER:
    case EAST_TYPE_REF:
    case EAST_TYPE_VECTOR:
    case EAST_TYPE_MATRIX:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
    case EAST_TYPE_RECURSIVE:
        return NULL;
    }

    return NULL;
}

/* ================================================================== */
/*  Public API                                                         */
/* ================================================================== */

ByteBuffer *east_beast_encode(EastValue *value, EastType *type)
{
    if (!value || !type) return NULL;

    ByteBuffer *buf = byte_buffer_new(256);
    if (!buf) return NULL;

    /* 1. Write magic header */
    byte_buffer_write_bytes(buf, BEAST_MAGIC, 8);

    /* 2. Write type schema, 3. write value data: the encoding is had whole,
     * or not at all */
    if (!beast_encode_type(buf, type) || !beast_encode_value(buf, value, type) ||
        byte_buffer_failed(buf)) {
        byte_buffer_free(buf);
        return NULL;
    }
    return buf;
}

/* Posts `msg`, which it takes, or the want of memory when it is NULL; NULL. */
static EastValue *beast_refuse(char *msg)
{
    east_builtin_error(msg ? msg : "out of memory");
    east_free(msg);
    return NULL;
}

EastValue *east_beast_decode(const uint8_t *data, size_t len, EastType *type)
{
    if (!type) return NULL;
    if (!data || len < 8)
        return beast_refuse(east_strfmt("Data too short for Beast format: %zu bytes", len));

    /* 1. Verify magic header */
    for (size_t i = 0; i < 8; i++)
        if (data[i] != BEAST_MAGIC[i])
            return beast_refuse(
                east_strfmt("Invalid Beast magic bytes at offset %zu: expected 0x%x, got 0x%x", i,
                            (unsigned)BEAST_MAGIC[i], (unsigned)data[i]));

    size_t offset = 8;

    /* 2. Decode type schema and verify it matches the expected type */
    EastType *decoded_type = beast_decode_type(data, len, &offset, 0);
    if (!decoded_type)
        return beast_refuse(east_strfmt("The type at the start of the data is cut short or no "
                                        "type, at offset %zu",
                                        offset));
    bool types_match = east_type_equal(decoded_type, type);
    if (!types_match) {
        char *want = east_print_type(type);
        char *got = east_print_type(decoded_type);
        beast_refuse(
            east_strfmt("Type mismatch: expected %s, got %s", want ? want : "?", got ? got : "?"));
        free(want);
        free(got);
    }
    east_type_release(decoded_type);
    if (!types_match) return NULL;

    /* 3. Decode value using the provided type: the whole of what is left,
     * as TypeScript refuses data after the value */
    EastValue *value = beast_decode_value(data, len, &offset, type);
    if (value && offset != len) {
        east_value_release(value);
        return beast_refuse(east_strfmt("Unexpected data after Beast value at offset %zu (%zu "
                                        "bytes remaining)",
                                        offset, len - offset));
    }
    return value;
}
